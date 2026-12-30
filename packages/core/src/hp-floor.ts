// HP floor: the last guard against a death, in every session.
//
// startInProcessSession (inprocess/connect.ts) installs one floor in each session it opens, so no script can run
// without it; openBot (bot/open.ts) only gives it the session's log, stop and quest reserve. The guards above it (the
// eat guard, the flee guard, the script's own eater) act first at their own lines. The floor acts when they did not:
//
// - The floor line is FLOOR_HITS hits of the largest hit in reach: the larger of the largest Hitpoints drop of one
//   tick in the last HIT_WINDOW ticks and the summed max-hit estimate of the attackers in view (npcMaxHitEstimate for
//   an NPC, playerMaxHitEstimate for a player). It is never a fixed number.
// - At or under the line, while damage arrives (a drop in the last ATTACK_TICKS ticks, or an attacker in view), the
//   floor eats any held food that is not reserved. It does not wait for a script attack, and a hold or a yield of the
//   eat guard does not stop it. It eats at most once in EAT_TICKS ticks, and never in the EAT_TICKS ticks after any
//   eat of the session.
// - Some food (gnome battas, crunchies and bowls, karambwan) runs p_delay on the server: the player stands still for 4
//   ticks (consume_effects.rs2). Many attackers in view can give a line above the maximum Hitpoints, and an eat every 4
//   ticks at such a line pins the player among them until the food is gone. The floor takes other food first, takes this
//   food only at the freezeLine, and leaves FREEZE_RUN_TICKS ticks to move after it.
// - With no food (or REFUSED_EATS eats in a row that removed no food and no jump between them), the floor escapes. It refuses each script input
//   that moves the player or starts an interaction, casts a free-to-play teleport when the runes and the Magic level
//   are held outside deep Wilderness, and walks away from the attackers: first to a tile of its own trail from the
//   last TRAIL_TICKS ticks (the client walked there, so it has a client route), then along eight rays. A tile that the
//   client refuses, or that the player does not move toward, is never picked again. While the flee guard's job moves
//   the player, the floor lets it walk; when that job stands still, the floor stops it and walks itself.
// - Once no damage arrived for CALM_TICKS ticks and no attacker is in view, or ESCAPE_BUDGET ticks after the escape
//   began, the floor ends the run with `stop=hp-floor ...`: openBot then prints `RESULT fail stop=hp-floor ...` and
//   logs the account out (the server allows a logout 16 ticks after combat; the logout retries for 15 s). The floor
//   keeps walking under the logout while damage still arrives.
// - A script that gets food itself (`resumes`) goes on after a teleport or a calm camp. An escape on foot still ends the run.
// - Each eat, the escape start and the stop write one `HP_FLOOR <kind> ...` line.
//
// A death ends the escape at once: death recovery (death-recovery.ts) owns the session after it.
// Only a local practice server runs a session with no floor (hpFloorOff): with SESSION_HP_FLOOR=0
// (scripts/measure/death-probe.ts dies on purpose), and for a PvP worker, whose spar benches fight to a death.

// The floor imports no session module (inprocess, bot, randomevents): inprocess/connect.ts imports it, and those
// modules import inprocess.
import { npcAttackStyles, type AttackStyle } from '../../knowledge/src/npc-attack-styles';
import { npcThreats, type NpcThreat } from '../../knowledge/src/npc-threat';
import { onEntrana, wildernessLevel } from './danger';
import { hasPlainFood, PLAIN_FOOD } from './eat-guard';
import { completedQuestUnlocks } from './guild-facts';
import { logout, LOGOUT_QUIET_TICKS, logoutQuiet } from './logout';
import { clientHasNpcMatch, hasLazyOwnGetter, splatReader } from './own-hitsplats';
import { CHROMATIC_DRAGON_IDS, meleeGap, PROTECT, protectSessionPrayer, pulseCoversMelee, wearsDragonShield } from './prayer-guard';
import { allFoodIds, consumeInputDelayMap, noteSessionPoison, selectQuestFood } from './sustain';

// Named Ape Atoll patrol captains (aa_monkey_guard.rs2:35-36) knock out to jail with zero Hitpoints damage.
const KNOCKOUT_ONLY_GUARDS = new Set([1442, 1443, 1444, 1445, 1446]);
// Fire-breathing dragons from npc.pack: dragon.rs2 (chromatic), metal_dragon.rs2, king_black_dragon.rs2, quest_dragon.rs2 (Elvarg 742).
// Unshielded dragonfire hits up to 50 (dragon.rs2:110-122); metal/KBD/Elvarg ignore Protect from Magic (metal_dragon.rs2:28).
const UNBLOCKABLE_DRAGONFIRE_IDS = new Set([50, 742, 1590, 1591, 1592]); // KBD, Elvarg, bronze, iron, steel

/**
 * An estimate of an NPC's max hit from its combat level, for the flee line (randomevents/combat.ts) and the floor:
 * level 9 (Wizard) 3, level 15 (Unicorn) 3, level 25 (Wolf) 5, level 33 (Black Knight) 6. An unknown level gives 4.
 */
export function npcMaxHitEstimate(combatLevel: number | null | undefined): number {
    if (typeof combatLevel !== 'number' || !(combatLevel > 0)) return 4;
    return Math.max(2, Math.ceil(combatLevel / 8) + 1);
}

// A level estimate can exceed the actual max hit on a low Hitpoints account. Credit
// active protection only for confirmed melee-only damage, keeping estimates for unknowns.
export function fleeHit(n: { id?: number; combatLevel?: number }, protectedMelee: boolean): number {
    const estimate = npcMaxHitEstimate(n.combatLevel);
    if (n.id === undefined) return estimate;
    try {
        const hit = npcThreats().get(n.id);
        if (!hit || !hit.meleeMaxHit || hit.magicMaxHit || hit.rangedMaxHit ||
            npcAttackStyles().get(n.id)?.some(style => style !== 'melee')) return Math.max(estimate, hit?.maxHit ?? 0);
        return protectedMelee ? 0 : hit.maxHit;
    } catch { return estimate; }
}

// The same rules as randomevents/model.ts targetsMe and tileOf: prefer exact selfSlot when present, falling back to
// checking that no other nearby player holds the target slot.
const targetsMe = (st: any, n: any, selfSlot?: unknown) => {
    if (typeof n?.targetIndex !== 'number' || n.targetIndex < 32768) return false;
    const slot = n.targetIndex - 32768;
    const resolved = typeof selfSlot === 'number' && selfSlot >= 0 ? selfSlot : st?.player?.index;
    return typeof resolved === 'number' && resolved >= 0
        ? slot === resolved
        : !(st?.nearbyPlayers ?? []).some((p: any) => p.index === slot);
};
const tileOf = (n: any): { x: number; z: number } => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });

export interface HpFloorSession {
    name?: string;
    sdk: { getState(): any };
    tick(): number;
    onTick(cb: () => void): () => void;
    direct(action: { type: string; [k: string]: unknown }): Promise<unknown>;
    client?: unknown;
    ended?: Promise<unknown>;
}

export interface HpFloorConfig {
    // Receives each HP_FLOOR line. Default console.log.
    log?: (line: string) => void;
    // Ends the run with this reason (openBot: RESULT fail <reason>, then the logout). Default: the floor prints
    // `RESULT fail <reason>` and logs the account out itself.
    // false: the run already ends for another reason (a flee stop), and its RESULT keeps that reason.
    stop?: (reason: string) => boolean | void;
    // For each item id, the count the floor never eats (quest-sweep questReserved).
    reserved?: () => Readonly<Record<number, number>>;
    // True while another guard's flee walk holds the session (the random event watcher's flee job).
    fleeActive?: () => boolean;
    // Stops the other movers (the watcher and its flee job) before the floor walks itself.
    takeOver?: () => void;
    // True during intentional low-HP quest steps (e.g. Koschei 4th form); skips eating and escaping on that tick.
    plannedLowHp?: () => boolean;
    // A quest session: true while the pack holds a meal that the quest eats, cakes and bread too.
    questFood?: () => boolean;
    // True when the script goes on after an escape by teleport: it gets food itself. The escape then ends at the landing and
    // the run does not. An escape on foot, or one that took the session from another mover, still ends the run.
    resumes?: () => boolean;
}

export const FLOOR_HITS = 2;
export const HIT_WINDOW = 300;
export const ATTACK_TICKS = 16;
// A jump of this many tiles leaves every attacker behind (NPCs give up within their wander range).
const LEFT_BEHIND = 64;
export const CALM_TICKS = LOGOUT_QUIET_TICKS;
/** A protection prayer that let no hit through for this long stands in for food (`safe`). */
export const COVERED_TICKS = 100;
// Without a visible pursuer, stop running after eight ticks but wait for the logout window.
const RETREAT_TICKS = 8;
export const ESCAPE_BUDGET = 60;
export const EAT_TICKS = 3;
export const FREEZE_RUN_TICKS = 4;
export const REFUSED_EATS = 3;
export const TRAIL_TICKS = 400;
export const ESCAPE_DIST = 10;
// Standard teleports cannot be cast above this Wilderness level.
export const TELEPORT_WILD_MAX = 20;
const TELEPORT_CASTS = 3;
const RAY_DISTANCES = [6, 10, 14, 20];
const STUCK_TICKS = 3;
const RESEND_TICKS = 3;
// The client routes inside its build area; a farther trail tile only gives a walk to the scene edge.
const TRAIL_REACH = 40;
/** An attacker beside the player can stand this much nearer to a trail tile. */
const PASS_MARGIN = 2;

// A shared Bun test process can keep another file's name in argv[1].
// A PvP test filename cannot opt unrelated sessions out of their guards.
export function isPvpWorkerScript(script: string): boolean {
    const file = script.split(/[\\/]/).at(-1) ?? '';
    return !/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(file) && /pk|pvp|spar|gang/i.test(file);
}

/**
 * True when a session gets no floor. Only on a local practice server: with SESSION_HP_FLOOR=0, and for a PvP worker
 * (the file-name rule of the flee guard in bot/open.ts), whose benches measure fights to a death. A live session always
 * gets the floor.
 */
export const hpFloorOff = (env: Readonly<Record<string, string | undefined>>, local: boolean, script: string): boolean =>
    local && (env.SESSION_HP_FLOOR === '0' || isPvpWorkerScript(script));

/** An estimate of a player's max hit from its combat level: level 100 hits up to 26. */
export const playerMaxHitEstimate = (combatLevel: number | null | undefined): number =>
    typeof combatLevel === 'number' && combatLevel > 0 ? Math.max(4, Math.ceil(combatLevel / 4) + 1) : 10;

/**
 * True when Hitpoints are below `start`. A job that ends on any hit asks this and does not compare for equality: a natural
 * point comes back at any tick (stat.rs2 stat_regen), and so does a Hitpoints level.
 */
export const healthFell = (now: number | undefined, start: number | undefined): boolean => (now ?? 0) < (start ?? 0);

/** True when Hitpoints are at `expected`, or one natural point above it: that point can come back in the tick of the hit. */
export const healthAt = (now: number, expected: number): boolean => now === expected || now === expected + 1;

/** The Hitpoints at or under which the floor acts: FLOOR_HITS hits of the largest hit in reach. 0 with no hit known. */
export const floorLine = (maxHit: number): number => maxHit > 0 ? FLOOR_HITS * maxHit : 0;

/**
 * The Hitpoints at or under which the floor eats food that freezes the player: half the maximum, or FLOOR_HITS of the
 * largest drop seen, never above the floor line. A drop is a fact; the summed estimate of a crowd is not a reason to stand in it.
 */
export const freezeLine = (floor: number, biggestDrop: number, maxHp: number): number =>
    Math.min(floor, Math.max(floorLine(biggestDrop), Math.floor(maxHp / 2)));

// quest_dragon.rs2 checks this rectangle on completion. The west gate is the
// only walk out. Breath still hits up to 10 through melee protection and shield.
export const ELVARG_GATE = { x: 2847, z: 9636 } as const;
// m44_150 has skeletons on both sides of the approach. The Crandor rope returns to the surface
// without the quest completion or unlocked secret wall that the southern exit can require.
const CRANDOR_ROPE = { x: 2833, z: 9657, id: 2610 } as const;
// Shared with the random-event flee guard. Both guards must agree when to yield the fight.
export const FLEE_HP = 0.3;
/**
 * The floor in the lair with no food. On foot it allows the approach from the far wall, the gate delay and another breath
 * after crossing. A teleport lands in 3 ticks and took 3 Hitpoints (hosted run 52699455071 seed 12): 35 keeps three hits
 * of 10, one of them for a cast that the server drops, and stays above the retreat line of a quest (quest-lib.ts RETREAT_AT).
 * With only cakes left and a teleport ready, the account leaves at 20: two breaths of 10, each with the shield on.
 */
export const LAIR_FLOOR = 60, LAIR_TELEPORT_FLOOR = 35, LAIR_CAKE_FLOOR = 20;
const insideLair = (p: Tile) => p.level === 0 && p.x >= ELVARG_GATE.x && p.x <= 2863 && p.z >= 9628 && p.z <= 9646;

type Tile = { x: number; z: number; level: number };
type Action = { type: string; [k: string]: unknown };

const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const key = (t: { x: number; z: number }) => `${t.x},${t.z}`;

// Script inputs that move the player or start an interaction. During an escape the floor refuses them; eats, prayers,
// interface clicks (the logout) and dialog inputs pass.
const MOVES = new Set([
    'walkTo', 'interactNpc', 'interactPlayer', 'interactLoc', 'talkToNpc', 'pickupItem', 'interactGroundItem',
    'spellOnNpc', 'spellOnPlayer', 'spellOnGroundItem', 'useItemOnLoc', 'useItemOnNpc', 'bankDeposit', 'bankWithdraw',
    'shopBuy', 'shopSell',
]);

type Teleport = { name: string; componentId: number; level: number; members: boolean; runes: Record<number, number>; to: { x: number; z: number; level: number } };
type TeleportTable = { list: Teleport[]; runeCost(runeId: number, qty: number, worn: readonly { id: number; slot: number }[], members?: boolean): number };
const STANDARD_TELEPORTS = ['varrock', 'lumbridge', 'falador', 'camelot', 'ardougne', 'watchtower', 'trollheim'] as const;
const TELEPORT_QUEST_GATE: Record<string, { varp: string; complete: number }> = {
    ardougne: { varp: 'elenaquest', complete: 29 },
    watchtower: { varp: 'itwatchtower', complete: 13 },
    trollheim: { varp: 'eadgar_quest', complete: 110 },
};

// The standard teleports (F2P first, members fallback), read from the content once per process. Null when missing.
let teleports: TeleportTable | null | undefined;
async function loadTeleports(): Promise<TeleportTable | null> {
    if (teleports !== undefined) return teleports;
    try {
        const [{ nativeTeleport, elementalRuneCost }, { componentId }] = await Promise.all([import('./magic-data'), import('./logout')]);
        const list = STANDARD_TELEPORTS.map(n => nativeTeleport(n))
            .map(t => ({ name: t.name, componentId: componentId(t.component), level: t.level, members: t.members, runes: t.runes, to: t.to }));
        teleports = { list, runeCost: (id, qty, worn, members = true) => elementalRuneCost(id, qty, worn, members) };
    } catch { teleports = null; }
    return teleports;
}

export interface HpFloorStats { eats: number; refused: number; escapes: number; walks: number; refusedTiles: number; blocked: number; teleports: number; stopped: boolean }

export interface HpFloor {
    configure(cfg: HpFloorConfig): void;
    // Moves the floor's tick callback to the end of the session listener list so prayer toggles execute first.
    reattach(): void;
    stats(): HpFloorStats;
    // The current floor line and the largest hit in reach, for tests and reports.
    line(): { floor: number; maxHit: number };
    escaping(): boolean;
    /** Who attacked when the running escape began, as `Name#id` or `player:Name`, or `unseen`. Null with no escape. */
    escapedFrom(): string | null;
    /**
     * True while the account is in no danger, for a part of a script that a stop waits for (stop-hold.ts): Hitpoints above
     * half of the maximum and above FLOOR_HITS of the largest hit that landed, no escape, and food above its reserve in the
     * pack. Without food, a protection prayer with points must be on, and no Hitpoints were lost for COVERED_TICKS ticks.
     * `closed`: a fight in a room with no way out, where an escape takes more hits than the end of the fight. Hitpoints
     * above FLOOR_HITS of that hit are then enough.
     */
    safe(o?: { closed?: boolean }): boolean;
    /** True while the floor will eat from this pack: food above its reserve, and the server takes the eats. */
    feeds(): boolean;
    /** True until the floor's inventory request settles and its input cooldown expires. */
    mealInFlight(): boolean;
    isPlannedLowHp(): boolean;
    /** True while a quest session holds a meal: the floor eats it, so the flee guard has no reason to end the run. */
    holdsQuestFood(): boolean;
    /** True while the last loss of Hitpoints came from poison and not from a hit. */
    poisonHit(): boolean;
    /** The last tick with a hit of an attacker, -Infinity for none. Undefined after the floor stopped. */
    attackerHitAt(): number | undefined;
    stop(): void;
}

const HP_FLOOR_SYMBOL = Symbol.for('rs-sdk.hpFloor');
const floors = new WeakMap<object, HpFloor>();
const activeFloors = new Set<HpFloor>();
/** True when any active session currently plans low Hitpoints (e.g. Koschei Form 4 or Thieving). */
export const anyPlannedLowHp = (): boolean => {
    for (const floor of activeFloors) if (floor.isPlannedLowHp()) return true;
    return false;
};
/** The HP floor of a session, or undefined when none was installed. */
export const hpFloorOf = (s: object): HpFloor | undefined =>
    floors.get(s) ?? (s as Record<symbol, HpFloor | undefined>)[HP_FLOOR_SYMBOL];

/**
 * True while a guard of the session eats from the pack, so no other guard runs from the fight. The floor eats each food, cake
 * among them. A session without a floor has only the eat guard, which eats plain food.
 */
export const sessionFeeds = (s: object, inventory: Parameters<typeof hasPlainFood>[0]): boolean =>
    hpFloorOf(s)?.feeds() ?? hasPlainFood(inventory);

/** Installs the HP floor in `s` once; a second call returns the first floor. */
export function installHpFloor(s: HpFloorSession, cfg: HpFloorConfig = {}): HpFloor {
    const existing = hpFloorOf(s);
    if (existing) { existing.configure(cfg); return existing; }
    const floor = startHpFloor(s, cfg);
    floors.set(s, floor);
    try {
        Object.defineProperty(s, HP_FLOOR_SYMBOL, { value: floor, configurable: true, enumerable: false });
    } catch { /* non-extensible session mock */ }
    return floor;
}

export function startHpFloor(s: HpFloorSession, initial: HpFloorConfig = {}): HpFloor {
    let cfg: HpFloorConfig = { ...initial };
    // The send path at install time: the random event gate wraps s.direct later and holds inputs during its jobs; the
    // floor's own inputs must never wait in that queue.
    const send = s.direct.bind(s);
    let edible: ReadonlySet<number>;
    try { edible = new Set([...PLAIN_FOOD, ...allFoodIds()]); } catch { edible = new Set(PLAIN_FOOD); }
    const freezeTicks = consumeInputDelayMap();
    const foodList = [...edible].filter(id => !freezeTicks.has(id));
    const freezeList = [...edible].filter(id => freezeTicks.has(id));
    // The first tick at which the floor may take freezing food again: the freeze of the last one, then ticks to move.
    let freezeAgainAt = -Infinity;
    const edibleBits = new Uint8Array(8192);
    for (const id of edible) if (id >= 0 && id < 8192) edibleBits[id] = 1;
    let attackStylesCache: ReadonlyMap<number, readonly AttackStyle[]> | null | undefined;
    let npcThreatsCache: ReadonlyMap<number, NpcThreat> | null | undefined;
    const getAttackStyles = () => {
        if (attackStylesCache !== undefined) return attackStylesCache;
        try { attackStylesCache = npcAttackStyles(); } catch { attackStylesCache = null; }
        return attackStylesCache;
    };
    const getNpcThreats = () => {
        if (npcThreatsCache !== undefined) return npcThreatsCache;
        try { npcThreatsCache = npcThreats(); } catch { npcThreatsCache = null; }
        return npcThreatsCache;
    };
    void loadTeleports();
    const own = new WeakSet<object>();
    const stats: HpFloorStats = { eats: 0, refused: 0, escapes: 0, walks: 0, refusedTiles: 0, blocked: 0, teleports: 0, stopped: false };
    const log = (line: string) => (cfg.log ?? ((l: string) => console.log(l)))(line);

    let stopped = false, hpIdx = -1, lastHp: number | undefined, lastLife: unknown;
    const drops: { tick: number; damage: number }[] = [];
    let lastDropTick = -Infinity;
    // A drop whose new splats are all poison splats (own-hitsplats.ts): no attacker hit it, and no walk ends it. Route
    // chain 50382762132 seed 7 stopped Scorpion Catcher in the Edgeville monastery on a 4-damage poison tick, with a
    // 27-damage blue dragon hit still in the window (floor 54) and no food.
    let lastPoisonTick = -Infinity;
    let readsSplats = false;
    // The last tick with a splat that is not poison, a blocked hit too: each hit starts the logout window again.
    let lastHitTick: number = s.sdk.getState()?.player?.combat?.lastDamageTick ?? -Infinity;
    const splats = splatReader();
    let foodCount = 0, consumedAt = -Infinity;
    let pendingEat: { id: number; before: number; at: number } | null = null;
    let floorMealAt = -Infinity;
    let refusedStreak = 0;
    const trail: (Tile & { tick: number })[] = [];
    let trailHead = 0;
    let curFloor = 0, curMaxHit = 0;
    let escapeCover: { release(): void } | undefined;

    // The escape, from its start to the end of the session or a death.
    let escape: {
        at: number; from: Tile; dest: Tile | null; sentAt: number; sentFrom: string; refused: Set<string>;
        teleport: 'none' | 'equipping' | 'sent' | 'done'; teleportAt: number; casts: number; staffId?: number; staffTried?: boolean;
        took: boolean; stopSent: boolean; how: string; by: string; lair: boolean;
        lastMoveAt: number; lastPos: string; hp: number; max: number;
    } | null = null;

    const ownSend = (a: Action) => {
        own.add(a);
        try { return Promise.resolve(send(a)).catch(() => ({ success: false })); }
        catch { return Promise.resolve({ success: false }); }
    };

    const client = s.client as { executeBotAction?: (action: unknown) => unknown; selfSlot?: unknown } | undefined;
    const original = client?.executeBotAction;
    const blocker = typeof original === 'function' ? function (this: unknown, action: unknown) {
        const a = action as Action | null;
        // Until the floor takes over, the watcher's flee walks (gate.ts send, reason 'random-event') pass: the floor
        // lets that job walk while it moves the player.
        const delegated = escape && !escape.took && a?.reason === 'random-event';
        if (escape && !stopped && a && typeof a === 'object' && !own.has(a) && MOVES.has(a.type) && !delegated) {
            stats.blocked++;
            return { success: false, phase: 'validation', reason: 'hp_floor', message: 'hp floor: the session escapes at low Hitpoints' };
        }
        return original.call(this, action);
    } : undefined;
    if (client && blocker) client.executeBotAction = blocker;

    const hpScratch = { hp: 0, max: 0 };
    const hpOf = (st: any): { hp: number; max: number } | null => {
        if (hasLazyOwnGetter(st, 'skills') && st?.player) {
            const pHp = st.player.hp, pMax = st.player.maxHp;
            if (Number.isFinite(pHp) && Number.isFinite(pMax) && pMax > 0) {
                hpScratch.hp = pHp;
                hpScratch.max = pMax;
                return hpScratch;
            }
        }
        const skills = st?.skills;
        let skill = hpIdx >= 0 && skills?.[hpIdx]?.name === 'Hitpoints' ? skills[hpIdx] : undefined;
        if (!skill && skills) for (let i = 0; i < skills.length; i++) if (skills[i]?.name === 'Hitpoints') { hpIdx = i; skill = skills[i]; break; }
        const hp = skill?.level ?? st?.player?.hp, max = skill?.baseLevel ?? st?.player?.maxHp;
        if (!Number.isFinite(hp) || !Number.isFinite(max) || max <= 0) return null;
        hpScratch.hp = hp;
        hpScratch.max = max;
        return hpScratch;
    };
    let lastEdibleInvVer = -1;
    let lastEdibleCount = 0;
    const edibleCount = (st: any): number => {
        const invVer = typeof (client as { invVersion?: unknown } | undefined)?.invVersion === 'number'
            ? (client as { invVersion: number }).invVersion
            : -1;
        if (invVer >= 0 && invVer === lastEdibleInvVer) return lastEdibleCount;
        const inv = st?.inventory;
        if (!inv) { lastEdibleInvVer = -1; return 0; }
        let n = 0;
        for (let i = 0; i < inv.length; i++) {
            const item = inv[i];
            if (!item) continue;
            const id = item.id;
            if ((id >= 0 && id < 8192) ? edibleBits[id] === 1 : edible.has(id)) n += item.count ?? 1;
        }
        if (invVer >= 0) { lastEdibleInvVer = invVer; lastEdibleCount = n; }
        return n;
    };
    const countOf = (st: any, id: number): number => {
        const inv = st?.inventory;
        if (!inv) return 0;
        let n = 0;
        for (let i = 0; i < inv.length; i++) {
            const item = inv[i];
            if (item?.id === id) n += item.count ?? 1;
        }
        return n;
    };
    const attNpcsScratch: any[] = [];
    const attPlayersScratch: any[] = [];
    const attScratch = { npcs: attNpcsScratch, players: attPlayersScratch };
    const attackersOf = (st: any) => {
        attNpcsScratch.length = 0;
        attPlayersScratch.length = 0;
        const clientSlot = client?.selfSlot;
        const selfSlot = typeof clientSlot === 'number' && clientSlot >= 0 ? clientSlot : st?.player?.index;
        const resolvedSelf = typeof selfSlot === 'number' && selfSlot >= 0 ? selfSlot : -1;
        const npcs = clientHasNpcMatch(client, st, resolvedSelf) ? st?.nearbyNpcs : undefined;
        if (npcs && npcs.length > 0) {
            for (let i = 0; i < npcs.length; i++) {
                const n = npcs[i];
                if (!n || typeof n.targetIndex !== 'number' || n.targetIndex < 32768 || !targetsMe(st, n, selfSlot)) continue;
                const ops = n.optionsWithIndex;
                if (Array.isArray(ops)) {
                    let canAtk = false;
                    for (let k = 0; k < ops.length; k++) { const txt = ops[k].text; if (txt === 'Attack' || /^Attack$/i.test(txt)) { canAtk = true; break; } }
                    if (!canAtk) continue;
                }
                attNpcsScratch.push(n);
            }
        }
        const others = st?.nearbyPlayers;
        if (others && others.length > 0) {
            const hasSelf = typeof selfSlot === 'number' && selfSlot >= 0;
            for (let i = 0; i < others.length; i++) {
                const q = others[i];
                if (!q || q.combatTargetType !== 'player' || typeof q.combatTargetIndex !== 'number' || q.combatTargetIndex < 0) continue;
                if (hasSelf) {
                    if (q.combatTargetIndex !== selfSlot) continue;
                } else {
                    let targetsOther = false;
                    for (let k = 0; k < others.length; k++) if (others[k]?.index === q.combatTargetIndex) { targetsOther = true; break; }
                    if (targetsOther) continue;
                }
                attPlayersScratch.push(q);
            }
        }
        return attScratch;
    };
    const describe = (att: ReturnType<typeof attackersOf>) => {
        const names = [...att.npcs.map((n: any) => `${String(n.name ?? 'npc').replace(/\s+/g, '_')}#${n.id}`), ...att.players.map((q: any) => `player:${q.name ?? q.index}`)];
        return names.length ? names.join(',') : 'unseen';
    };

    const foodChoice = (st: any, line: number, hp: number, maxHp: number, biggestDrop: number, now: number) => {
        const reserved = cfg.reserved?.();
        const free = selectQuestFood(st, { food: foodList, eatAt: line, reserved });
        if (free || hp > freezeLine(line, biggestDrop, maxHp) || (now < freezeAgainAt && hp > biggestDrop)) return free;
        return selectQuestFood(st, { food: freezeList, eatAt: line, reserved });
    };
    // True while the pack holds food with an Eat or Drink option above its reserve, at any Hitpoints.
    const holdsFood = (st: any): boolean => {
        const reserved = cfg.reserved?.() ?? {};
        for (const i of st?.inventory ?? []) {
            if (!i || !edible.has(i.id) || countOf(st, i.id) <= (reserved[i.id] ?? 0)) continue;
            if ((i.optionsWithIndex ?? []).some((o: any) => /^(eat|drink)$/i.test(o.text ?? ''))) return true;
        }
        return false;
    };

    const feeds = (st: any): boolean => holdsFood(st) && refusedStreak < REFUSED_EATS;

    const pickDest = (me: Tile, danger: { x: number; z: number }, refused: ReadonlySet<string>): Tile | null => {
        const here = cheb(me, danger);
        // The newest trail tile far enough from the danger: the shortest walk back the way the player came.
        let best: Tile | null = null, bestFar: Tile | null = null, bestFarD = here + 2;
        for (let i = trail.length - 1; i >= trailHead; i--) {
            const t = trail[i]!;
            if (t.level !== me.level || refused.has(key(t)) || cheb(t, me) > TRAIL_REACH || cheb(t, me) <= 1) continue;
            const d = cheb(t, danger);
            // A pursuer comes along the trail behind the player: a tile that is nearer to him leads back through him.
            if (d + PASS_MARGIN < cheb(t, me)) continue;
            if (d >= ESCAPE_DIST && d > here) { best = t; break; }
            if (d > bestFarD) { bestFar = t; bestFarD = d; }
        }
        if (best ?? bestFar) return { x: (best ?? bestFar)!.x, z: (best ?? bestFar)!.z, level: me.level };
        // Eight rays, the one straight away from the danger first.
        const sx = Math.sign(me.x - danger.x) || 1, sz = Math.sign(me.z - danger.z);
        const dirs: [number, number][] = [];
        for (let ux = -1; ux <= 1; ux++) for (let uz = -1; uz <= 1; uz++) if ((ux || uz) && !(ux === sx && uz === sz)) dirs.push([ux, uz]);
        dirs.sort((a, b) => (b[0] * sx + b[1] * sz) - (a[0] * sx + a[1] * sz));
        dirs.unshift([sx, sz]);
        for (const dist of RAY_DISTANCES) for (const [ux, uz] of dirs) {
            const t = { x: me.x + ux * dist, z: me.z + uz * dist, level: me.level };
            if (!refused.has(key(t))) return t;
        }
        return null;
    };

    const teleportFor = (st: any, me: Tile, allowStaffEquip = true): { teleport: Teleport; equip?: { id: number; slot: number; opIndex: number } } | null => {
        if (!teleports || wildernessLevel(me.x, me.z) > TELEPORT_WILD_MAX) return null;
        const members = st?.members !== false && (s as { members?: boolean }).members !== false;
        const magic = (st?.skills ?? []).find((k: any) => k?.name === 'Magic')?.level ?? 0;
        const worn = (st?.equipment ?? []).filter(Boolean).map((i: any) => ({ id: i.id, slot: i.slot }));
        const unlocks = completedQuestUnlocks((s as { client?: unknown }).client);
        const questCompleted = (varp: string, complete: number): boolean => {
            const v = st?.questStages?.[varp] ?? st?.varps?.[varp];
            if (typeof v === 'number') return v >= complete;
            const qMap = st?.quests;
            if (qMap && !Array.isArray(qMap) && typeof qMap === 'object') {
                const qVal = (qMap as Record<string, unknown>)[varp];
                if (typeof qVal === 'number') return qVal >= complete;
                if (typeof qVal === 'boolean') return qVal;
                if (typeof qVal === 'string') return qVal === 'complete';
            }
            return unlocks.includes(`complete:${varp}`);
        };
        const canCast = (t: Teleport, eq: readonly { id: number; slot: number }[]) => {
            const gate = TELEPORT_QUEST_GATE[t.name];
            if (gate && !questCompleted(gate.varp, gate.complete)) return false;
            return (!t.members || members) && magic >= t.level
                && Object.entries(t.runes).every(([id, qty]) => countOf(st, Number(id)) >= teleports!.runeCost(Number(id), qty, eq, members));
        };
        for (const t of teleports.list) {
            if (canCast(t, worn)) return { teleport: t };
        }
        if (!allowStaffEquip || onEntrana(me)) return null;
        for (const item of st?.inventory ?? []) {
            if (!item || (item.count ?? 1) <= 0 || !Number.isInteger(item.id) || !Number.isInteger(item.slot)) continue;
            const opts = Array.isArray(item.optionsWithIndex) ? item.optionsWithIndex : undefined;
            const wield = opts ? opts.find((o: any) => /^(wield|wear|equip)$/i.test(o?.text ?? '')) : { opIndex: 2 };
            if (!wield || !Number.isInteger(wield.opIndex)) continue;
            const simWorn = [...worn.filter((e: { id: number; slot: number }) => e.slot !== 3), { id: item.id, slot: 3 }];
            for (const t of teleports.list) {
                if (canCast(t, simWorn)) return { teleport: t, equip: { id: item.id, slot: item.slot, opIndex: wield.opIndex } };
            }
        }
        return null;
    };

    const endRun = (reason: string) => {
        if (stats.stopped) return;
        stats.stopped = true;
        const bot = s.name ? ` bot=${s.name}` : '';
        if (cfg.stop) { const took = cfg.stop(reason); log(`HP_FLOOR stop ${reason}${took === false ? ' run=already-ending' : ''}${bot}`); return; }
        log(`HP_FLOOR stop ${reason}${bot}`);
        // A session opened without openBot: print the result and log out (the logout retries through the combat window).
        console.log(`RESULT fail ${reason}`);
        if (s.ended) void logout({ sdk: { sendClickComponent: id => ownSend({ type: 'clickComponent', componentId: id, reason: 'hp-floor' }) }, ended: s.ended as Promise<{ reason: string }> }, 15_000).catch(() => {});
    };

    const meScratch: Tile = { x: 0, z: 0, level: 0 };
    const onTick = () => {
        if (stopped) return;
        const st = s.sdk.getState(), p = st?.player, now = s.tick();
        if (!p) return;
        const life = p.lifeId ?? p.respawnCount;
        if (p.isDead || (lastLife !== undefined && life !== undefined && life !== lastLife)) {
            // A death: the floor failed, death recovery owns the session. A new life starts with a clean record.
            escapeCover?.release();
            escapeCover = undefined;
            if (escape) log(`HP_FLOOR dead hp=${lastHp ?? '?'} floor=${curFloor} escapeTicks=${now - escape.at}${s.name ? ` bot=${s.name}` : ''}`);
            escape = null; pendingEat = null; floorMealAt = -Infinity; refusedStreak = 0; lastHp = undefined; drops.length = 0; lastDropTick = -Infinity; lastPoisonTick = -Infinity; trail.length = 0; trailHead = 0;
            if (!p.isDead) lastLife = life;
            return;
        }
        if (life !== undefined) lastLife = life;
        const h = hpOf(st);
        if (!h || h.hp <= 0) return;
        meScratch.x = p.worldX;
        meScratch.z = p.worldZ;
        meScratch.level = p.level ?? 0;
        const me = meScratch;

        const seenSplats = splats.fresh(s.client), fell = lastHp === undefined ? 0 : lastHp - h.hp;
        readsSplats = !!seenSplats;
        // Poison is no hit of an attacker. A boost that ends takes 1 point with no splat, and that is no hit either.
        const attackerHit = !!seenSplats?.splats.length || fell > 1 || (fell === 1 && h.hp < h.max);
        const poisonOnly = seenSplats?.poisonOnly === true;
        if (attackerHit && !poisonOnly) lastHitTick = now;
        if (lastHp !== undefined && h.hp < lastHp) {
            if (poisonOnly) { lastPoisonTick = now; noteSessionPoison(s.sdk, now); }
            else { drops.push({ tick: now, damage: lastHp - h.hp }); lastDropTick = now; }
        }
        lastHp = h.hp;
        while (drops.length && now - drops[0]!.tick > HIT_WINDOW) drops.shift();
        const food = edibleCount(st);
        if (food < foodCount) consumedAt = now;
        foodCount = food;
        const last = trail.length > trailHead ? trail[trail.length - 1] : undefined;
        // A jump across a locked door (or a teleport) breaks the walkable trail.
        const jumped = !!last && (last.level !== me.level || cheb(last, me) > 2 * (now - last.tick));
        if (jumped) { trail.length = 0; trailHead = 0; }
        // No attacker follows a teleport or a dungeon ladder, so a hit from before it is no reason to escape after it.
        if (jumped && !escape && cheb(last!, me) >= LEFT_BEHIND) { drops.length = 0; lastDropTick = -Infinity; }
        const curLast = trail.length > trailHead ? trail[trail.length - 1] : undefined;
        if (!curLast || curLast.x !== me.x || curLast.z !== me.z || curLast.level !== me.level) trail.push({ x: me.x, z: me.z, level: me.level, tick: now });
        else curLast.tick = now;
        while (trailHead < trail.length && now - trail[trailHead]!.tick > TRAIL_TICKS) trailHead++;
        if (trailHead >= 64) { trail.splice(0, trailHead); trailHead = 0; }

        const att = attackersOf(st);
        let biggest = 0;
        for (const d of drops) biggest = Math.max(biggest, d.damage);
        let estimate = 0;
        let activeNpcAttackers = 0;
        if (att.npcs.length > 0) {
            const prayers = st?.prayers;
            const hasPrayerPts = (prayers?.prayerPoints ?? 0) > 0;
            const activePrayers: readonly boolean[] | undefined = prayers?.activePrayers;
            const styleProtected = (style: AttackStyle): boolean =>
                hasPrayerPts && (
                    (style === 'melee' && (activePrayers?.[14] === true || pulseCoversMelee(s.sdk)))
                    || (style === 'ranged' && activePrayers?.[13] === true)
                    || (style === 'magic' && activePrayers?.[12] === true)
                );
            const stylesMap = getAttackStyles();
            const threatsMap = getNpcThreats();
            const hasAntiDragon = wearsDragonShield(st);
            for (const n of att.npcs) {
                const id = typeof n.id === 'number' ? n.id : undefined;
                if (id !== undefined && KNOCKOUT_ONLY_GUARDS.has(id)) continue;
                const isChromatic = id !== undefined && CHROMATIC_DRAGON_IDS.has(id);
                const isUnblockableBreath = id !== undefined && UNBLOCKABLE_DRAGONFIRE_IDS.has(id);
                const isDragonfire = isChromatic || isUnblockableBreath;
                const threat = id !== undefined ? threatsMap?.get(id) : undefined;
                const npcStyles = id !== undefined ? stylesMap?.get(id) : undefined;
                const effectiveStyles: readonly AttackStyle[] | undefined = npcStyles
                    ?? (threat && threat.meleeMaxHit > 0 && threat.rangedMaxHit === 0 && threat.magicMaxHit === 0 ? ['melee'] : undefined);
                // Chromatic dragons (dragon.rs2:17-20) only breathe fire in melee range (ai_opplayer2);
                // metal dragons and KBD use far breath (ai_applayer2).
                const canReachBreath = isUnblockableBreath || (n.reachable !== false && meleeGap(n, st) <= 1);
                const meleeOnly = !isUnblockableBreath && (isChromatic || !effectiveStyles || (effectiveStyles.length === 1 && effectiveStyles[0] === 'melee'));
                if (meleeOnly && (n.reachable === false || meleeGap(n, st) > 2)) continue;
                if (!isDragonfire && effectiveStyles?.length === 1 && styleProtected(effectiveStyles[0]!)) continue;
                activeNpcAttackers++;
                const baseEst = threat && threat.maxHit > 0
                    ? threat.maxHit
                    : npcMaxHitEstimate(typeof n.combatLevel === 'number' ? n.combatLevel : null);
                const breathEst = isDragonfire && !hasAntiDragon && canReachBreath
                    ? (isChromatic && styleProtected('magic') ? 10 : 50)
                    : 0;
                estimate += Math.max(baseEst, breathEst);
            }
        }
        for (const q of att.players) estimate += playerMaxHitEstimate(q.combatLevel);
        curMaxHit = Math.max(biggest, estimate);
        const elvarg = insideLair(me) && att.npcs.find((n: any) => n.id === 742);
        const lair = !!elvarg;
        curFloor = Math.max(floorLine(curMaxHit), lair && !food ? (teleportFor(st, me, false) ? LAIR_TELEPORT_FLOOR : LAIR_FLOOR) : 0);
        // Poison still lets the floor eat; only an attacker's hit starts an escape (hitLanded below).
        const attacked = now - lastDropTick <= ATTACK_TICKS || now - lastPoisonTick <= ATTACK_TICKS || activeNpcAttackers > 0 || att.players.length > 0;

        if (pendingEat) {
            if (countOf(st, pendingEat.id) < pendingEat.before) { stats.eats++; refusedStreak = 0; pendingEat = null; }
            else if (now - pendingEat.at >= EAT_TICKS) { stats.refused++; refusedStreak++; pendingEat = null; }
        }
        // A server script that moves the player also held it, and the server drops each eat of a held player. The guards of
        // Ape Atoll knock the player out and carry it to the jail (aa_monkey_guard.rs2 aa_guard_knockout): three dropped
        // eats there ended Monkey Madness with 7 meals in the pack (hosted run 52313530465 seed 10).
        if (jumped) refusedStreak = 0;
        if (cfg.plannedLowHp?.()) {
            // The worker plans this fight at low Hitpoints. An escape from before its plan, as in the first ticks of a login,
            // would refuse each attack of the worker.
            if (escape && !escape.stopSent) {
                log(`HP_FLOOR planned hp=${h.hp}/${h.max} escapeTicks=${now - escape.at}${s.name ? ` bot=${s.name}` : ''}`);
                escape = null;
                escapeCover?.release();
                escapeCover = undefined;
            }
            return;
        }

        // The eat: at or under the floor while damage arrives, with no eat of the session in the last EAT_TICKS ticks.
        if (h.hp <= curFloor && attacked && !pendingEat && now - consumedAt >= EAT_TICKS) {
            const choice = foodChoice(st, curFloor, h.hp, h.max, biggest, now);
            if (choice) {
                const before = countOf(st, choice.item.id);
                void ownSend({ type: 'useInventoryItem', slot: choice.item.slot, optionIndex: choice.opIndex, reason: 'hp-floor' });
                pendingEat = { id: choice.item.id, before, at: now };
                floorMealAt = now;
                const freeze = freezeTicks.get(choice.item.id) ?? 0;
                if (freeze) freezeAgainAt = now + freeze + FREEZE_RUN_TICKS;
                log(`HP_FLOOR eat hp=${h.hp}/${h.max} floor=${curFloor} maxHit=${curMaxHit} food=${choice.item.id} left=${food - 1} by=${describe(att)}${s.name ? ` bot=${s.name}` : ''}`);
            }
        }

        // An escape needs a hit that landed: aggressive NPCs that target the player without damage give a floor from
        // estimates alone, which can reach full Hitpoints while the player walks past them.
        const hitLanded = now - lastDropTick <= ATTACK_TICKS;
        // With only cakes and other emergency food, a bite heals less than a hit takes. The fight goes on down to
        // LAIR_CAKE_FLOOR when a teleport is ready, and to the flee line on foot, where the gate is far.
        // The emergency eat above can still use that food during the retreat.
        const lairRetreat = !escape && hitLanded && lair && food > 0 && !hasPlainFood(st.inventory ?? []) &&
            h.hp <= (teleportFor(st, me, false) ? LAIR_CAKE_FLOOR : Math.max(h.max * FLEE_HP, floorLine(fleeHit(elvarg, false))));
        if (!escape && hitLanded && (lairRetreat || (h.hp <= curFloor && !feeds(st)))) {
            stats.escapes++;
            escape = {
                at: now, from: { x: me.x, z: me.z, level: me.level }, lair, dest: null, sentAt: -Infinity, sentFrom: '', refused: new Set(), teleport: 'none', teleportAt: -Infinity, casts: 0,
                took: false, stopSent: false, how: 'none', by: describe(att), lastMoveAt: now, lastPos: key(me), hp: h.hp, max: h.max,
            };
            log(`HP_FLOOR escape hp=${h.hp}/${h.max} floor=${curFloor} maxHit=${curMaxHit} food=${food} refusedEats=${refusedStreak} by=${escape.by} at=${me.x},${me.z},${me.level} wild=${wildernessLevel(me.x, me.z)}${s.name ? ` bot=${s.name}` : ''}`);
        }
        if (!escape) return;

        const e = escape;
        const pos = key(me);
        if (pos !== e.lastPos) { e.lastPos = pos; e.lastMoveAt = now; }
        const reason = () => `stop=hp-floor hp=${e.hp}/${e.max} floor=${curFloor} maxHit=${curMaxHit} food=${food} by=${e.by} escape=${e.how} at=${me.x},${me.z},${me.level} ticks=${now - e.at}`;
        // Protection changes the damage estimate, never the pursuit or the server's logout lock.
        const pursuers = att.npcs.filter((n: any) => n.hp !== 0 && !KNOCKOUT_ONLY_GUARDS.has(n.id));
        if (att.players.length || pursuers.some((n: any) => fleeHit(n, true) !== 0)) {
            escapeCover?.release();
            escapeCover = undefined;
        } else if (pursuers.length && st.prayers?.prayerLevel >= 43 && st.prayers.prayerPoints > 0) {
            escapeCover ??= protectSessionPrayer(s.sdk, PROTECT.melee, 'steady');
        }
        const pursuing = pursuers.length > 0 || att.players.length > 0;
        const lastHit = Math.max(lastDropTick, p.combat?.lastDamageTick ?? -Infinity);
        const calm = !pursuing && logoutQuiet(now, lastHit, !!p.combat?.inCombat);
        // A lingering target can outlive the combat lock. Try logout at the first
        // explicit quiet window, keeping the escape active until the server confirms.
        const canPress = pursuing && p.combat?.inCombat === false && activeNpcAttackers === 0 &&
            att.players.length === 0 && logoutQuiet(now, lastHit, false);
        const resume = () => {
            log(`HP_FLOOR resume hp=${h.hp}/${h.max} at=${me.x},${me.z},${me.level} ticks=${now - e.at}${s.name ? ` bot=${s.name}` : ''}`);
            escapeCover?.release();
            escapeCover = undefined;
            // The hits of the escape say nothing about what comes next.
            escape = null; pendingEat = null; refusedStreak = 0; drops.length = 0; lastDropTick = -Infinity;
        };
        const resumes = !e.took && !e.stopSent && !!cfg.resumes?.();
        // The server can hold a cast back for many ticks, so the landing counts at any time after it.
        if (e.teleportAt > -Infinity && e.how !== 'teleport' && jumped && (cheb(me, e.from) > 30 || me.level !== e.from.level)) {
            e.teleport = 'done'; e.how = 'teleport'; stats.teleports++;
            if (resumes && !pursuing) resume();
            return;
        }
        if (resumes && calm) { resume(); return; }
        if (!e.stopSent && (calm || canPress || now - e.at >= ESCAPE_BUDGET)) {
            e.stopSent = true;
            if (!calm && !canPress) e.how = `${e.how}-timeout`;
            endRun(reason());
        }
        if (calm || (!pursuing && now - lastDropTick >= RETREAT_TICKS)) return;

        // A teleport that landed ends the walk.
        if (e.teleport === 'sent') {
            if (now - e.teleportAt < 5) return;
            // The server drops a cast without a message, for example under a level-up page (extra:slayer-fire-giants-dry seed 8).
            e.casts++;
            e.teleport = e.casts < TELEPORT_CASTS ? 'none' : 'done';
        }
        if (e.teleport === 'equipping') {
            const equipped = (st?.equipment ?? []).some((i: any) => i && i.slot === 3 && i.id === e.staffId);
            if (equipped) {
                const choice = teleportFor(st, me, false);
                if (choice) {
                    e.teleport = 'sent'; e.teleportAt = now; e.how = 'teleport-sent';
                    void ownSend({ type: 'clickComponent', componentId: choice.teleport.componentId, reason: 'hp-floor' });
                    return;
                }
                e.teleport = 'done';
            } else if (now - e.teleportAt < 3) {
                return;
            } else {
                e.teleport = 'done';
            }
        }
        if (e.teleport === 'done' && e.how === 'teleport') return;
        if (e.teleport === 'none') {
            const choice = teleportFor(st, me, !e.staffTried);
            if (choice) {
                // The take-over ends the random event watcher of the session, so a run that goes on keeps it.
                if (cfg.fleeActive?.() || !cfg.resumes?.()) { cfg.takeOver?.(); e.took = true; }
                if (choice.equip) {
                    e.staffTried = true; e.staffId = choice.equip.id;
                    e.teleport = 'equipping'; e.teleportAt = now; e.how = 'teleport-staff';
                    void ownSend({ type: 'useInventoryItem', slot: choice.equip.slot, optionIndex: choice.equip.opIndex, reason: 'hp-floor' });
                } else {
                    e.teleport = 'sent'; e.teleportAt = now; e.how = 'teleport-sent';
                    void ownSend({ type: 'clickComponent', componentId: choice.teleport.componentId, reason: 'hp-floor' });
                }
                return;
            }
            e.teleport = 'done';
        }

        if (e.lair && me.level === 0 && me.z > 9600 && me.z < 9670) {
            if (!e.took) { cfg.takeOver?.(); e.took = true; }
            const outside = me.x < ELVARG_GATE.x;
            if (outside) {
                const rope = st.nearbyLocs?.find((l: any) =>
                    l.id === CRANDOR_ROPE.id && l.x === CRANDOR_ROPE.x && l.z === CRANDOR_ROPE.z);
                const how = rope ? 'lair-rope' : 'lair-exit';
                if (e.how === how && (now - e.sentAt < RESEND_TICKS || now - e.lastMoveAt < STUCK_TICKS)) return;
                e.sentAt = now;
                e.how = how;
                if (rope) {
                    void ownSend({ type: 'interactLoc', x: rope.x, z: rope.z, locId: rope.id, optionIndex: 1, reason: 'hp-floor' });
                } else {
                    stats.walks++;
                    void ownSend({ type: 'walkTo', x: CRANDOR_ROPE.x, z: CRANDOR_ROPE.z + 1, running: true, reason: 'hp-floor' });
                }
                return;
            }
            if (now - e.sentAt < RESEND_TICKS) return;
            e.sentAt = now;
            const gate = st.nearbyLocs?.find((l: any) =>
                l.x === ELVARG_GATE.x && (l.z === ELVARG_GATE.z || l.z === ELVARG_GATE.z + 1) &&
                (l.id === 2607 || l.id === 2608));
            if (gate) {
                e.how = 'lair-gate';
                void ownSend({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: 1, reason: 'hp-floor' });
            } else {
                e.how = 'lair-approach';
                stats.walks++;
                void ownSend({ type: 'walkTo', x: ELVARG_GATE.x + 1, z: ELVARG_GATE.z, running: true, reason: 'hp-floor' });
            }
            return;
        }
        if (e.how === 'lair-rope' && me.level === 0 && me.x === CRANDOR_ROPE.x && me.z === CRANDOR_ROPE.z - 6400 && !pursuing) return;
        // The flee guard's walk goes first while it moves the player.
        if (!e.took && cfg.fleeActive?.() && now - e.lastMoveAt < STUCK_TICKS) { e.how = 'flee-guard'; return; }
        if (!e.took) { cfg.takeOver?.(); e.took = true; }

        if (e.dest) {
            const reached = cheb(me, e.dest) <= 1;
            const stuck = now - e.sentAt >= STUCK_TICKS && now - e.lastMoveAt >= STUCK_TICKS;
            if (reached || stuck) { e.refused.add(key(e.dest)); stats.refusedTiles++; e.dest = null; }
        }
        const att0 = [...att.npcs, ...att.players].map((a: any) => tileOf(a)).filter(t => Number.isFinite(t.x) && Number.isFinite(t.z));
        const danger = att0.length
            ? { x: Math.round(att0.reduce((n, a) => n + a.x, 0) / att0.length), z: Math.round(att0.reduce((n, a) => n + a.z, 0) / att0.length) }
            : e.from;
        if (!e.dest) {
            e.dest = pickDest(me, danger, e.refused);
            if (!e.dest) { e.refused.clear(); e.dest = pickDest(me, danger, e.refused); }
            e.sentAt = -Infinity;
        }
        if (e.dest && now - e.sentAt >= RESEND_TICKS) {
            // A client-rejected walk sent no packet. Try another direction this tick,
            // stopping on the first dispatch or an uncertain response.
            const walk = async (to: Tile, remaining: number): Promise<void> => {
                e.sentAt = now; e.how = 'walk'; stats.walks++;
                const r: any = await ownSend({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'hp-floor' });
                if (r?.success !== false || stopped || escape !== e || e.dest !== to) return;
                e.refused.add(key(to)); stats.refusedTiles++; e.dest = null;
                if (r.reason !== 'client_rejected' || !remaining || s.tick() !== now) return;
                e.dest = pickDest(me, danger, e.refused);
                if (e.dest) await walk(e.dest, remaining - 1);
            };
            void walk(e.dest, 3);
        }
    };
    let off = s.onTick(onTick);

    const stop = () => {
        if (stopped) return;
        stopped = true;
        activeFloors.delete(handle);
        escapeCover?.release();
        escapeCover = undefined;
        off();
        if (client && blocker && client.executeBotAction === blocker) client.executeBotAction = original;
    };
    const handle: HpFloor = {
        configure(next: HpFloorConfig) { cfg = { ...cfg, ...next }; },
        reattach() { if (!stopped) { off(); off = s.onTick(onTick); } },
        stats: () => ({ ...stats }),
        line: () => ({ floor: curFloor, maxHit: curMaxHit }),
        escaping: () => escape !== null,
        escapedFrom: () => escape?.by ?? null,
        safe: o => {
            const st = s.sdk.getState(), h = hpOf(st);
            if (stopped || cfg.plannedLowHp?.() || escape || !h || st.player.isDead) return false;
            // A hit of this tick that onTick has not read yet.
            const fresh = lastHp === undefined ? 0 : lastHp - h.hp;
            const biggest = drops.reduce((most, d) => Math.max(most, d.damage), fresh);
            const covered = (): boolean => fresh <= 0 && s.tick() - Math.max(lastDropTick, lastPoisonTick) >= COVERED_TICKS
                && (st.prayers?.prayerPoints ?? 0) > 0 && (pulseCoversMelee(s.sdk) || Object.values(PROTECT).some(i => st.prayers.activePrayers?.[i] === true));
            if (o?.closed) return h.hp > floorLine(biggest);
            return h.hp > Math.max(floorLine(biggest), h.max / 2) && (holdsFood(st) || covered());
        },
        feeds: () => !stopped && feeds(s.sdk.getState()),
        mealInFlight: () => pendingEat !== null || s.tick() - floorMealAt < EAT_TICKS,
        isPlannedLowHp: () => Boolean(cfg.plannedLowHp?.()),
        holdsQuestFood: () => !stopped && Boolean(cfg.questFood?.()),
        poisonHit: () => lastPoisonTick > lastDropTick,
        attackerHitAt: () => stopped || !readsSplats ? undefined : lastHitTick,
        stop,
    };
    activeFloors.add(handle);
    void s.ended?.then(stop, stop);
    return handle;
}
