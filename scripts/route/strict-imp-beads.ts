// Imp Catcher's four beads for a strict solo account: wield the starter bronze sword and wooden shield, then kill imps
// until the pack holds one red, yellow, black and white bead (1470, 1472, 1474, 1476). Each kill rolls one of 128 with
// five faces for each colour (drop tables imp.rs2), so the four take about 53 kills on average. Nothing is bought or
// traded; the kills train Attack, Strength, Defence and Hitpoints. The quest hand-in is the next chain step
// (aio-quester sweep imp).
// Imps (_unpack/225/all.npc [imp]): 8 hitpoints, attack bonus -42, wander range 25, respawn 100 ticks. The dense imp
// clusters are on Karamja (the boat fare) and west of Ardougne (the walk crosses White Wolf Mountain, which the route
// danger check refuses at combat 3), so the account stays on the mainland, outside the Wilderness and Al Kharid's toll
// gate, and kills every free imp it sees (STRICT_IMP_MODE below picks where).
// Usage: bun scripts/route/strict-imp-beads.ts <account>   Env: CAP (default 24000 ticks: hosted run 47182186000 took 9,368 and 13,156 ticks at seeds 9 and 8, and seed 7 held 2 beads at 16,042).
// Ticks per kill of a change: bun tools/hosted-bench.ts 'extra:imp-pace' --seeds 1,2,3,4,5,6 --ref <branch>, against the base branch.
import { accountOf, finish, getWorld, openBot } from '../../packages/core/src/bot';
import { killSpawns, outsideWilderness } from '../../packages/core/src/gather';
import { clientSteps } from '../../packages/core/src/reach';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { XP_RATE } from '../../packages/core/src/content-facts';
import { goTo } from '../../packages/core/src/walk';
import { countById } from '../../packages/core/src/inventory-count';
import type { Session } from '../../packages/core/src/inprocess';
import { canFitGroundItem, canSessionLootGroundItem, guardGatedSession } from '../../packages/core/src/loot';
import { lootItemKey, selectCombatLootCandidate } from '../../packages/workers/src/combat/melee-gather';
import { aemadStop, routeHandle } from '../../packages/workers/src/quest/passing-stops';

const BEADS = [1470, 1472, 1474, 1476];
const IMP = 708;
// Bronze sword and wooden shield from the tutorial skip (strict-start.ts pack).
const WIELD = [1277, 1171];
const FOOD = [315, 2309];
const LOOP_SIZE = 4;
// STRICT_IMP_MODE=loop (default) walks the 4 spawns nearest the account (hosted run 47184380896: 9,522-21,658 ticks at
// Strength 1). camp waits at the densest mainland spawns within CAMP_REACH: three within 6 tiles south-west of Falador
// (3009-3015,3307-3314), the spot of the live Master Guide run (scripts/ironman-live-run sweep3-live.ts IMP_SPOTS).
const MODE = process.env.STRICT_IMP_MODE === 'camp' ? 'camp' : 'loop';
const CAMP_RADIUS = 15;
// The camp lies within this many tiles of the start: the imps west of Ardougne are 623 tiles away, past White Wolf Mountain.
const CAMP_REACH = 320;
// STRICT_IMP_CAMP=x,z: the camp is the mainland spawn nearest this tile, whatever the start (a route that reaches Imp
// Catcher from Ardougne is about 357 tiles from the Falador camp); in loop mode the loop is the spawns nearest it.
const CAMP_AT = /^(\d+),(\d+)$/.exec(process.env.STRICT_IMP_CAMP ?? '');
// East of x 3268 is Al Kharid (the gate costs 10 coins; a strict account starts with none).
const AL_KHARID_X = 3268;
const SEE = 20;
// The longest walk round the walls to an imp in sight.
const WALK_STEPS = 60;
// STRICT_IMP_ATTACK=<level>: the kills go on past the fourth bead until Attack reaches the level, so the Attack board
// stamps its level-up here and not at a later fight.
const ATTACK_TARGET = Number(process.env.STRICT_IMP_ATTACK ?? 0);

// Use the combat logout window to reach the next step's bank or the boats to Wizards' Tower. STRICT_IMP_AEMAD=1 goes there
// past Aemad's shop for the ropes and the wool of later quests (quest/passing-stops.ts aemadStop).
export function impExit(camp: { x: number; z: number }, target: number, coins: number, destination?: string) {
    if (target !== 99 || camp.x !== 2625 || camp.z !== 3217) return;
    return destination !== 'bank' && coins >= 60 ? { x: 2679, z: 3275, level: 0 } : { x: 2655, z: 3283, level: 0 };
}

/**
 * A needed bead within this distance comes before the next imp. With four colours open one more bead saves about 6 kills,
 * 100 ticks, and the walk back takes 10. The drop falls 4 to 5 ticks after the death, when the account is on its way.
 */
export const BEAD_REACH = 20;
/**
 * A lying bead at this distance ends the fight. The state lists a ground item to 15 tiles, and an own drop that leaves
 * the list after its drop window is no longer proved to be the account's own (ironman-ground.ts), so it stays there.
 */
export const BEAD_EDGE = 11;

/** Whether a lying bead comes before the imp under attack. A fight beside the account ends first, while the bead stays in view. */
export const beadFirst = (bead: { distance: number } | undefined, impDistance: number): boolean =>
    !!bead && (impDistance > 2 || bead.distance >= BEAD_EDGE);

export function nextBead(s: Session, needed: readonly number[], skipped: ReadonlyMap<string, number>) {
    if (!needed.length) return;
    const st = s.sdk.getState();
    return selectCombatLootCandidate(st?.groundItems, /bead/i, skipped, s.tick(), false, {
        includeGlobalLoot: false,
        canLoot: item => needed.includes(item.id) && item.distance <= BEAD_REACH
            && canFitGroundItem(st, item, false) && canSessionLootGroundItem(s, item),
    });
}

// Let the normal session guard check the exact tile again on dispatch. A failed
// pickup must not monopolize the loop while other imps or colours are in reach.
export async function takeBead(s: Session, bead: NonNullable<ReturnType<typeof nextBead>>, skipped: Map<string, number>, deadline: number) {
    const key = lootItemKey(bead);
    const held = () => countById(s.sdk.getInventory(), bead.id) > 0;
    if (held() || s.tick() >= deadline) return;
    await s.direct({ type: 'pickupItem', itemId: bead.id, x: bead.x, z: bead.z, reason: 'SDK' });
    const budget = Math.min(deadline - s.tick(), Math.ceil(bead.distance) + 3);
    if (budget > 0) {
        await waitUntil(s, st => held() || !st.groundItems?.some((g: typeof bead) => lootItemKey(g) === key), { timeoutTicks: budget });
    }
    if (!held()) skipped.set(key, s.tick() + 12);
}

/**
 * The attack on an imp as one interaction packet. The server paths to the imp and follows it when it walks or
 * teleports (imp.rs2 npc_imp_teleport). bot.attack first walks to the tile where the imp stood and only then attacks.
 */
export function impAttackAction(imp: { index: number; optionsWithIndex?: readonly { text: string; opIndex: number }[] }) {
    const op = (imp.optionsWithIndex ?? []).find(o => /^attack$/i.test(o.text));
    return op ? { type: 'interactNpc' as const, npcIndex: imp.index, optionIndex: op.opIndex, reason: 'SDK' as const } : undefined;
}

/** An imp at 0 hitpoints is dead: npc_death.rs2 plays its death animation and removes it some ticks later. */
export const impDown = (imp: { hp: number | null; maxHp: number | null }) => imp.hp === 0 && (imp.maxHp ?? 0) > 0;

// The ticks a dead imp can stay in the scene before its removal (npc_death.rs2: arrive delay, animation, delay 1).
export const IMP_DEATH_TICKS = 8;

/** Removes and counts the dead imps that left the scene, or that stayed past IMP_DEATH_TICKS. */
export function settleDeaths(dying: Map<number, number>, seen: ReadonlySet<number>, tick: number): number {
    let n = 0;
    for (const [index, at] of dying) {
        if (seen.has(index) && tick - at < IMP_DEATH_TICKS) continue;
        dying.delete(index);
        n++;
    }
    return n;
}

/** The Attack and Strength XP of one imp: 4 for each of its 8 hitpoints. A swing that completes it killed the imp. */
export const IMP_KILL_XP = 4 * 8 * XP_RATE;

/** The server keeps a fight for this many ticks after its last blow (player_combat.rs2). Until then it refuses an attack on another NPC. */
export const FIGHT_LOCK_TICKS = 8;
/** An imp that is nearer by this many ticks takes the place of the imp that the account walks to. */
export const SWITCH_TICKS = 2;
/** The most ticks that a lonely imp counts for the walk to the one after it. */
const NEXT_CAP = 9;
/** The way to the imp after this one counts half: it can walk or die before. */
const NEXT_WEIGHT = 0.5;

export interface ImpChoice {
    /** The imp that the account hit last and that still lives. */
    own?: number;
    /** The ticks for which the server refuses each other imp. */
    lock?: number;
    /** The walk to a tile in steps, or null when the search did not reach it. */
    steps?: ((to: { x: number; z: number }) => number | null) | null;
}

/**
 * The price of each free imp in ticks, the best one first: the walk round the walls, and half of the way from there to the
 * nearest other imp. The own imp that a hit teleported away comes back by itself (three tiles a tick with the account's
 * run) and has less than 8 hitpoints left, so it goes before a free imp at a like distance.
 */
export function rankImps<T extends { index: number; distance: number; inCombat?: boolean; x?: number; z?: number }>(imps: readonly T[], o: ImpChoice = {}): { imp: T; ticks: number }[] {
    const free = imps.filter(n => n.index === o.own || !n.inCombat);
    const placed = (n: T): n is T & { x: number; z: number } => n.x !== undefined && n.z !== undefined;
    const ticks = (n: T) => {
        const steps = (placed(n) ? o.steps?.(n) : undefined) ?? n.distance;
        if (n.index === o.own) return steps / 3 - 2;
        const next = Math.min(NEXT_CAP, ...free.filter(q => q !== n && placed(q) && placed(n)).map(q => tiles(q as Spot, n as Spot) / 2));
        return Math.max(steps / 2, o.lock ?? 0) + NEXT_WEIGHT * next;
    };
    return free.map(imp => ({ imp, ticks: ticks(imp) })).sort((a, b) => a.ticks - b.ticks);
}
export const chooseImp = <T extends { index: number; distance: number; inCombat?: boolean; x?: number; z?: number }>(imps: readonly T[], o: ImpChoice = {}): T | undefined => rankImps(imps, o)[0]?.imp;

// The bronze sword swings each 4 ticks. After a click that the server refused, the account stood 44 ticks beside an
// imp (hosted bench 52690724957).
export const SWING_LATE_TICKS = 6;
/**
 * Whether a standing account must click its imp again: the imp teleported away, or no swing came for `quiet` ticks. The first
 * swing at an imp comes in the tick of the arrival. Without it the server refused the attack: the last fight still holds the
 * account ("I'm already under attack!"), until its imp falls or for FIGHT_LOCK_TICKS. A new click each tick meets the end of that.
 */
export const fightStalled = (distance: number, quiet: number, ticks: number, struck = true): boolean =>
    (distance > 2 && ticks >= 1) || quiet >= (struck ? SWING_LATE_TICKS : 1);

/** The spawns beside `camp` that follow each other in one map file. The server gives their NPCs following indices. */
export function spawnRun<T extends { x: number; z: number; src?: string }>(all: readonly T[], camp: T, reach: number): T[] {
    const at = (t: T) => { const m = /^(.*):(\d+)$/.exec(t.src ?? ''); return { file: m?.[1], line: Number(m?.[2]) }; };
    const home = at(camp), byLine = new Map(all.filter(t => at(t).file === home.file && tiles(t, camp) <= reach).map(t => [at(t).line, t]));
    if (!home.file) return [];
    let from = home.line;
    while (byLine.has(from - 1)) from--;
    const run: T[] = [];
    for (let line = from; byLine.has(line); line++) run.push(byLine.get(line)!);
    return run;
}

type Spot = { x: number; z: number };
const tiles = (a: Spot, b: Spot) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
// An unseen imp is worth a walk that is longer by one tick for each LOST_TICKS ticks since its last sight: it walks
// (npc wander range 25) and teleports up to 20 tiles (imp.rs2).
export const LOST_TICKS = 6;
/** The ticks between the sight of a death and the next life in practice. The hunt learns the delay of its server: 69 live. */
export const IMP_BACK_TICKS = 99;

/**
 * Where the imps of a camp are that the account cannot see. The server numbers the NPCs in the order of the map file, so
 * once the lowest and the highest imp of the camp were in sight, each index has its spawn tile. A dead imp is back there
 * after a fixed delay.
 */
export class ImpMemory {
    backTicks = IMP_BACK_TICKS;
    private lo = Infinity;
    private hi = -Infinity;
    /** The last sight of each imp, or the tile and tick of its next life. */
    private readonly sights = new Map<number, Spot & { t: number }>();
    private readonly died = new Map<number, number>();
    private readonly looked: number[];

    /** `spawns`: the spawn tiles of the camp in the order of the map file. */
    constructor(private readonly spawns: readonly Spot[]) { this.looked = spawns.map(() => -Infinity); }

    spawnOf(index: number): Spot | undefined {
        return this.hi - this.lo === this.spawns.length - 1 ? this.spawns[index - this.lo] : undefined;
    }

    /** One tick: the imps in sight and the tile of the account. */
    look(t: number, me: Spot, imps: readonly (Spot & { index: number; dead: boolean; shut?: boolean })[]): void {
        const seen = new Set<number>();
        for (const n of imps) {
            seen.add(n.index);
            this.lo = Math.min(this.lo, n.index);
            this.hi = Math.max(this.hi, n.index);
            if (n.dead) { if (!this.died.has(n.index)) this.died.set(n.index, t); this.sights.delete(n.index); continue; }
            const at = this.died.get(n.index), home = this.spawnOf(n.index);
            if (at !== undefined && home && tiles(n, home) <= 1 && t - at < this.backTicks) this.backTicks = t - at;
            this.died.delete(n.index);
            // An imp behind a fence is no target.
            if (n.shut) this.sights.delete(n.index);
            else this.sights.set(n.index, { x: n.x, z: n.z, t });
        }
        for (const [index, at] of this.died) {
            const home = this.spawnOf(index);
            if (home) this.sights.set(index, { x: home.x, z: home.z, t: at + this.backTicks });
        }
        for (const [index, s] of this.sights) if (!seen.has(index) && t > s.t && tiles(s, me) <= IMP_LOOK) { this.sights.delete(index); this.died.delete(index); }
        this.spawns.forEach((s, i) => { if (tiles(s, me) <= IMP_LOOK) this.looked[i] = t; });
    }

    /** The tile that the account should walk to when it sees no imp. */
    next(t: number, me: Spot): Spot {
        let best = this.spawns[0]!, least = Infinity;
        const offer = (to: Spot, cost: number) => { if (cost < least) { least = cost; best = to; } };
        for (const s of this.sights.values()) {
            const walk = tiles(s, me) / 2;
            offer(s, Math.max(walk, s.t - t) + Math.max(0, t + walk - s.t) / LOST_TICKS);
        }
        this.spawns.forEach((s, i) => offer(s, tiles(s, me) / 2 + Math.max(0, IMP_BACK_TICKS - (t - this.looked[i]!)) / 2 + LOST_COST));
        return best;
    }
}
/** The server shows an NPC up to 15 tiles away; an imp that is not within this distance of its last tile walked off. */
const IMP_LOOK = 12;
// The price in ticks of a walk to a spawn whose imp was not seen, against a walk to an imp that was.
const LOST_COST = 8;
// The nine imps of the Ardougne camp spawn within this distance of its middle.
const RUN_REACH = 30;

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/strict-imp-beads.ts <account>'); process.exit(2); }
    const cap = Number(process.env.CAP ?? 24000);
    const s = await openBot(account);
    // The stage runner attaches the loot guard. In a process of its own, a solo account could take no bead without it.
    guardGatedSession(s);
    try {
        const t0 = s.tick();
        const COMBAT = ['Attack', 'Strength', 'Defence', 'Hitpoints'];
        const xp0 = COMBAT.map(k => s.sdk.getSkill(k)?.experience ?? 0);
        const st = () => s.sdk.getState() as any;
        const here = () => { const p = st()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 }; };
        const held = (id: number) => countById((s.sdk.getInventory() ?? []), id);
        const need = () => BEADS.filter(id => held(id) < 1);
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        for (const id of WIELD) {
            const item = (s.sdk.getInventory() ?? []).find((i: any) => i.id === id);
            if (!item || worn().includes(id)) continue;
            await s.bot.equipItem(item);
            await waitUntil(s, () => worn().includes(id), { timeoutTicks: 5 });
        }
        const world = await getWorld();
        const at = here(), dist = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z));
        const mainland = outsideWilderness(killSpawns(BEADS[0]!)).filter(t => t.x < AL_KHARID_X && t.level === at.level);
        // The camp: the spawn with the most other spawns within CAMP_RADIUS, nearest first on a tie.
        const near = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= CAMP_RADIUS;
        const campAt = CAMP_AT ? { x: Number(CAMP_AT[1]), z: Number(CAMP_AT[2]) } : undefined;
        const fromCampAt = (t: { x: number; z: number }) => Math.max(Math.abs(t.x - campAt!.x), Math.abs(t.z - campAt!.z));
        const camp = campAt ? [...mainland].sort((a, b) => fromCampAt(a) - fromCampAt(b))[0]! : mainland.filter(t => dist(t) <= CAMP_REACH).sort((a, b) => mainland.filter(t => near(t, b)).length - mainland.filter(t => near(t, a)).length || dist(a) - dist(b))[0]!;
        const campSpawns = mainland.filter(t => near(t, camp));
        // Order every camp spawn in nearest-neighbor tour order so loop mode sweeps the full cluster without skipping outer spawns.
        const orderSpawns = (pts: typeof campSpawns) => {
            const rem = [...pts].sort((a, b) => (campAt ? fromCampAt(a) - fromCampAt(b) : dist(a) - dist(b)));
            const out: typeof campSpawns = [];
            let cur = rem.shift();
            while (cur) {
                out.push(cur);
                if (!rem.length) break;
                rem.sort((a, b) => Math.max(Math.abs(a.x - cur!.x), Math.abs(a.z - cur!.z)) - Math.max(Math.abs(b.x - cur!.x), Math.abs(b.z - cur!.z)));
                cur = rem.shift();
            }
            return out;
        };
        const pool = campSpawns.length >= LOOP_SIZE ? orderSpawns(campSpawns) : [...mainland].sort((a, b) => (campAt ? fromCampAt(a) - fromCampAt(b) : dist(a) - dist(b))).slice(0, LOOP_SIZE);
        const loop = MODE === 'camp' ? [camp] : pool;
        console.log(`STRICT_IMP_LOOP ${JSON.stringify({ mode: MODE, stops: loop.map(t => [t.x, t.z]), campSpawns: campSpawns.map(t => [t.x, t.z]) })}`);
        const hp = () => s.sdk.getSkill('Hitpoints');
        let kills = 0, fights = 0, fightXp = 0, walks = 0, stop = 0, justKilled = false;
        const skipNpc = new Map<number, number>();
        const skipGround = new Map<string, number>();
        // The imps seen at 0 hitpoints. The hunt goes to its next imp at once; each counts as a kill when it leaves the
        // scene, and its drop lies on the tile (the bead check below takes it).
        const dying = new Map<number, number>();
        // The imp under attack that a hit teleported away, and the memory of the camp's imps for a loop over at least four spawns.
        let own: number | undefined, struck = false, swungAt = -Infinity;
        const run = MODE === 'loop' ? spawnRun(mainland, camp, RUN_REACH) : [];
        const memory = run.length >= LOOP_SIZE ? new ImpMemory(run) : undefined;
        const offDying = s.onTick(() => {
            memory?.look(s.tick(), here(), (st()?.nearbyNpcs ?? []).filter((n: any) => n.id === IMP).map((n: any) => ({ index: n.index, x: n.x, z: n.z, dead: impDown(n), shut: n.reachable === false })));
            if (dying.size) kills += settleDeaths(dying, new Set((st()?.nearbyNpcs ?? []).map((n: any) => n.index)), s.tick());
        });
        const lyingBead = () => nextBead(s, need(), skipGround);
        const ranked = (but?: number) => rankImps<any>((st()?.nearbyNpcs ?? [])
            .filter((n: any) => n.id === IMP && n.index !== but && !impDown(n) && n.reachable !== false && n.distance <= SEE && (skipNpc.get(n.index) ?? 0) <= s.tick()), {
            own: struck ? own : undefined,
            lock: struck && own !== undefined ? swungAt + FIGHT_LOCK_TICKS - s.tick() : 0,
            steps: clientSteps((s as { client?: unknown }).client, here(), WALK_STEPS),
        });
        const freeImp = (but?: number) => ranked(but)[0]?.imp;
        const meleeXp = () => (s.sdk.getSkill('Attack')?.experience ?? 0) + (s.sdk.getSkill('Strength')?.experience ?? 0);
        const attackLeft = () => (s.sdk.getSkill('Attack')?.baseLevel ?? ATTACK_TARGET) < ATTACK_TARGET;
        let aggressive = false;
        const ensureStrengthStyle = async () => {
            if (aggressive || attackLeft() || !worn().includes(1277)) return;
            aggressive = true;
            await s.sdk.sendSetCombatStyle(1);
        };
        await ensureStrengthStyle();
        while ((need().length || attackLeft()) && s.tick() - t0 < cap) {
            await ensureStrengthStyle();
            const bead = lyingBead();
            if (bead) {
                justKilled = false;
                await takeBead(s, bead, skipGround, t0 + cap);
                continue;
            }
            const h = hp();
            if (h && h.level <= Math.max(3, Math.floor(h.baseLevel / 3))) {
                const food = (s.sdk.getInventory() ?? []).find((i: any) => FOOD.includes(i.id));
                if (food) { await s.bot.eatFood(food); await waitTicks(s, 2); continue; }
            }
            const imp = freeImp();
            if (!imp) {
                // The drop comes some ticks after the death. The bead check above turns the walk around for a bead that is needed.
                if (justKilled && !memory) {
                    justKilled = false;
                    await waitTicks(s, 1);
                    continue;
                }
                // No free imp in sight. At the camp, wait for a respawn near its centre; on a loop, go to the next spawn.
                if (MODE === 'camp' && Math.max(Math.abs(here().x - camp.x), Math.abs(here().z - camp.z)) <= CAMP_RADIUS / 2) {
                    await waitUntil(s, () => !!freeImp() || !!lyingBead(), { timeoutTicks: 15 });
                    continue;
                }
                const target = memory?.next(s.tick(), here());
                if (target && tiles(here(), target) <= 2) {
                    await waitTicks(s, 1);
                    continue;
                }
                let to = target ? { ...camp, x: target.x, z: target.z } : loop[stop++ % loop.length]!;
                for (let tries = 0; !target && tries < loop.length && Math.max(Math.abs(here().x - to.x), Math.abs(here().z - to.z)) <= 4; tries++) {
                    to = loop[stop++ % loop.length]!;
                }
                const ac = new AbortController();
                const nearCamp = () => Math.max(Math.abs(here().x - camp.x), Math.abs(here().z - camp.z)) <= 35;
                const startTick = s.tick();
                const off = s.onTick(() => {
                    if (lyingBead() || (nearCamp() && freeImp())) ac.abort('target');
                    // The imp is not where the memory put it, or another one comes back sooner.
                    else if (target && memory && s.tick() - startTick >= 3 && tiles(memory.next(s.tick(), here()), target) > 3) ac.abort('target');
                });
                let r: { ok: boolean; detail?: string; reason?: string };
                try {
                    r = await goTo(s, world, to, accountOf(s), { legTimeoutTicks: 100, signal: ac.signal });
                } finally {
                    off();
                }
                walks++;
                if (!r.ok && !ac.signal.aborted) console.log(`STRICT_IMP_WALK ${JSON.stringify({ to: [to.x, to.z], detail: r.detail ?? r.reason })}`);
                if (s.tick() === startTick && !freeImp() && !lyingBead()) await waitTicks(s, 1);
                continue;
            }
            justKilled = false;
            const action = impAttackAction(imp);
            const r: any = action
                ? { success: ((await s.direct(action).catch(() => undefined)) as { success?: boolean } | undefined)?.success !== false }
                : await s.bot.attack(imp);
            if (!r?.success) {
                skipNpc.set(imp.index, s.tick() + 12);
                if (r?.reason !== 'cant_reach') await waitTicks(s, 1);
                continue;
            }
            if (own !== imp.index) { fights++; own = imp.index; fightXp = meleeXp(); struck = false; }
            let stood = here(), quietFrom = -1;
            const gone = () => !(st()?.nearbyNpcs ?? []).some((n: any) => n.index === imp.index);
            let brokenIdle = 0;
            for (let ft = 0; ft < 45; ft++) {
                await waitTicks(s, 1);
                const cur = (st()?.nearbyNpcs ?? []).find((n: any) => n.index === imp.index);
                // An imp that leaves the scene alive (a walk or a teleport out of sight) is no kill.
                if (!cur) {
                    justKilled = true;
                    break;
                }
                // The XP of the last hit comes one tick before the imp shows 0 hitpoints.
                const next = meleeXp() - fightXp >= IMP_KILL_XP ? freeImp(imp.index) : undefined;
                if (impDown(cur) || next) {
                    dying.set(imp.index, s.tick());
                    skipNpc.set(imp.index, s.tick() + 12);
                    own = undefined;
                    struck = false;
                    justKilled = true;
                    break;
                }
                // A hit teleported the imp away, and the account stands (imp.rs2: 1 hit in 10).
                const moved = tiles(stood, here()) > 0;
                if (beadFirst(lyingBead(), cur.distance)) break;
                stood = here();
                const swings = st()?.player?.animId !== -1;
                // The swing shows one tick before the health of the imp.
                if (swings && cur.distance <= 2) { struck = true; swungAt = s.tick(); }
                if (swings || moved) quietFrom = ft;
                if (!moved && fightStalled(cur.distance, ft - quietFrom, ft, struck)) break;
                if (!struck && cur.distance > 2) {
                    const best = ranked(), mine = best.find(b => b.imp.index === imp.index);
                    if (best[0] && mine && mine.ticks - best[0].ticks >= SWITCH_TICKS) break;
                }
                if (ft >= 2 && (cur.reachable === false || (!cur.inCombat && st()?.player?.targetIndex !== imp.index && cur.distance > 2))) {
                    if (++brokenIdle >= 2) break;
                } else {
                    brokenIdle = 0;
                }
            }
        }
        offDying();
        const have = BEADS.map(held);
        const skills = COMBAT.map((k, i) => `${k}=${s.sdk.getSkill(k)?.baseLevel ?? '?'}(+${Math.round((s.sdk.getSkill(k)?.experience ?? 0) - xp0[i]!)}xp)`).join(',');
        // A cap that ends the kills short of STRICT_IMP_ATTACK fails the step, so the runner stops before the hand-in.
        const ok = have.every(n => n >= 1) && !attackLeft();
        const exit = campAt && impExit(campAt, ATTACK_TARGET, held(995), process.env.STRICT_IMP_EXIT);
        if (ok && exit && t0 + cap - s.tick() >= 100) {
            if (process.env.STRICT_IMP_AEMAD === '1') await aemadStop(routeHandle(s));
            const leg = await goTo(s, world, exit, accountOf(s), { legTimeoutTicks: 100 });
            if (!leg.ok) console.log(`STRICT_IMP_EXIT ${leg.detail ?? leg.reason}`);
        }
        await finish([s], ok, `strict-imp-beads ticks=${s.tick() - t0} beads=${have.join('/')} kills=${kills} fights=${fights} walks=${walks} ${skills}`);
    } catch (e) { await finish([s], false, `strict-imp-beads ${String(e)}`); }
}
