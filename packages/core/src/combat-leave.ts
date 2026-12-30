// Safe combat exit primitives: leave monster aggro ground and wait for the logout quiet window.
// Split from combat-end.ts so bot/settle.ts can call leaveCombat without forming a cycle back into ./bot.
import type { Session } from './inprocess';
import type { DoorBlock, PathLength, Tile } from './world';
import { rsPathLength } from './world';
import { combatLevel, loadHunters, loadRoamers, hunts, type Hunter, type Roamer } from './danger';
import { defaultEatAt, holdSessionEater, questFoodDefinitions, selectQuestFood, type FoodItem } from './sustain';
import { waitTicks, waitUntil, type TickSource } from './ticks';
import { applyKnownDoorBlocks, sessionWalker, walkPath } from './walk';

import { hpFloorOf } from './hp-floor';
import { LOGOUT_QUIET_TICKS, logoutQuiet } from './logout';
import { splatReader } from './own-hitsplats';
import { rivalPlayer } from './prayer-guard';
import { inWilderness, RETALIATE_OFF, RETALIATE_ON } from './retaliate';

export { inWilderness, RETALIATE_OFF, RETALIATE_ON };
export { LOGOUT_QUIET_TICKS, logoutQuiet };

// Before logout: the retreat walk ends the player's own attack, then the wait runs until no hit lands for the
// logout window. `between` runs before each tick of the wait (scripts/magic-order.ts eats there). The result is
// observed, never assumed.
export async function awaitLogoutQuiet(s: TickSource, o: { lastHit: () => number; retreat: () => Promise<void>; between: () => Promise<unknown>; timeoutTicks: number; targeted?: () => boolean; inCombat?: () => boolean; stop?: () => boolean }) {
    let ended = false; void s.ended?.then(() => { ended = true; });
    const start = s.tick(), quiet = () => logoutQuiet(s.tick(), o.lastHit(), (o.inCombat ? o.inCombat() : !!s.sdk.getState()?.player?.combat?.inCombat) || !!o.targeted?.());
    if (quiet()) return { quiet: true, retreated: false, ticks: 0 };
    await o.retreat();
    while (!ended && !quiet() && !o.stop?.() && s.tick() - start < o.timeoutTicks) { await o.between(); await waitTicks(s, 1); }
    return { quiet: quiet(), retreated: true, ticks: s.tick() - start };
}

type SeenNpc = { id: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; hp?: number | null; inCombat?: boolean; combatTargetType?: string };
// A square that the account leaves: `r` tiles in each direction from a spawn.
export type Square = { x: number; z: number; r: number; name: string };
const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
export const outside = (t: { x: number; z: number }, squares: readonly Square[]) => squares.every(q => cheb(t, q) > q.r);

// The ground to leave at `at`: for each kind of monster in view that fights a player, the square on which that kind
// keeps a target, around each of its spawns in `look` tiles; and the square of each monster that hunts this account.
// `margin` tiles more on each side, because a monster stands on a tile of its own size.
export function combatSquares(at: Tile, npcs: readonly SeenNpc[], skills: Record<string, number>,
    data: { roamers?: ReadonlyMap<number, Roamer>; hunters?: readonly Hunter[] } = {}, margin = 2, look = 64): Square[] {
    const roamers = data.roamers ?? loadRoamers(), hunters = data.hunters ?? loadHunters(), combat = combatLevel(skills), out = new Map<string, Square>();
    const add = (name: string, spawns: readonly Tile[], r: number) => {
        for (const sp of spawns) {
            if (sp.level !== at.level || cheb(sp, at) > look + r) continue;
            const key = `${sp.x},${sp.z}`, old = out.get(key);
            if (!old || old.r < r) out.set(key, { x: sp.x, z: sp.z, r, name });
        }
    };
    const fighting = new Set<number>();
    for (let i = 0; i < npcs.length; i++) {
        const n = npcs[i]!;
        if (n.hp !== 0 && (n.combatTargetType === 'player' || n.inCombat)) fighting.add(n.id);
    }
    for (const id of fighting) { const kind = roamers.get(id); if (kind) add(kind.name, kind.spawns, kind.keep + margin); }
    for (const h of hunters) if (hunts(h, combat)) add(h.name, h.spawns, Math.max(h.reach, h.id === undefined ? 0 : roamers.get(h.id)?.keep ?? 0) + margin);
    return [...out.values()];
}

const RING_COS = Array.from({ length: 16 }, (_, i) => Math.cos(i * Math.PI / 8));
const RING_SIN = Array.from({ length: 16 }, (_, i) => Math.sin(i * Math.PI / 8));


// Safe-tile retreats never cross into Wilderness from non-Wilderness and never walk deeper north inside Wilderness.
export function crossesWildernessCeiling(from: { x: number; z: number }, to: { x: number; z: number }): boolean {
    if (!inWilderness(to)) return false;
    return !inWilderness(from) || to.z > from.z;
}

const MAX_RING = 96;
// Tiles outside every square, the nearest ring first: 16 directions on each ring around `at`, out to `maxRing` tiles.
export function safeCandidates(at: Tile, squares: readonly Square[], maxRing = MAX_RING, skipSelf = false): Tile[] {
    if (!skipSelf && outside(at, squares)) return [at];
    const out: Tile[] = [], seen = new Set<number>();
    for (let r = 2; r <= maxRing; r += 2) {
        for (let i = 0; i < 16; i++) {
            const x = at.x + Math.round(RING_COS[i]! * r), z = at.z + Math.round(RING_SIN[i]! * r);
            const key = (x + 131072) * 262144 + (z + 131072);
            if (seen.has(key)) continue;
            const t = { x, z, level: at.level };
            if (!outside(t, squares) || crossesWildernessCeiling(at, t)) continue;
            seen.add(key); out.push(t);
        }
    }
    return out;
}

// The safe tile with the shortest walk among the first `tries` candidates that a walk reaches, or null.
export function nearestSafeTile(at: Tile, squares: readonly Square[], length: (from: Tile, to: Tile) => number | null, tries = 24): Tile | null {
    const skipSelf = length(at, at) === null;
    let best: Tile | null = null, bestLength = Infinity, checked = 0;
    for (const t of safeCandidates(at, squares, MAX_RING, skipSelf)) {
        if (best && cheb(t, at) > bestLength) break; // no later ring can give a shorter walk
        if (checked++ >= tries && best) break;
        const n = t.x === at.x && t.z === at.z ? 0 : length(at, t);
        if (n !== null && n < bestLength) { best = t; bestLength = n; }
        if (checked >= tries * 4) break;
    }
    return best;
}

// `tiles`: the distance from the start tile to the end tile. `eats`: the eat inputs of the step.
export type CombatLeave = { underAttack: boolean; left: boolean; quiet: boolean; ticks: number; from?: Tile; to?: Tile; moves: number; tiles: number; eats: number; detail?: string };
export type EatPolicy = {
    // Item ids the step can eat. Default: each food of the content (sustain.ts questFoodDefinitions).
    food?: readonly number[];
    // Eat at this Hitpoints level or below. Default: sustain.ts defaultEatAt.
    eatAt?: number | ((maxHp: number) => number);
};
export type LeaveDeps = EatPolicy & {
    // Receives the eater of the step when the account is under attack, and the step then leaves it running: the caller
    // stops it (finishCombat stops it after the logout). Without it the step stops its eater when it returns.
    keepEater?: (eater: EndEater) => void;
    // Walks to the tile and says if the account stands within 2 tiles of it. The default is the session walker.
    walk?: (to: Tile) => Promise<boolean>;
    pathLength?: (from: Tile, to: Tile) => number | null;
    /** Runs from a player who attacks, until `stop`. */
    run?: (to: Tile, stop: () => boolean) => Promise<void>;
    data?: Parameters<typeof combatSquares>[3];
    // A second monster can be following the account before its first hit reaches player.combat.
    targeted?: () => boolean;
    /** The last tick with a hit of an attacker. The default is the hitpoint floor of the session. */
    attackerHitAt?: () => number | undefined;
    log?: (line: string) => void;
    walkTicks?: number; quietTicks?: number; moves?: number;
};

// The eater of the end step. The eat guard of the session stops for the rest of the session after the worker ate by
// its own input (eat-guard.ts `yielded`), and a combat worker eats by its own input. So the step eats by itself, on
// each tick of its walk and of its wait: when the Hitpoints are at or below the eat level, the pack holds a food with
// an Eat option, and the food delay of the last eat (3 ticks) is over. It holds the eat guard while it runs, so one
// tick never gets two eats.
const EAT_TICKS = 3;
/** A hunter turns away between two attacks. */
const HUNT_TICKS = 25, HUNT_REACH = 10;
/** The ticks of all walks of one run: 219 from the Wilderness course, and the holds of the hunter. */
const HUNT_RUN_TICKS = 350;
const MAX_RUNS = 2;
/** A run that moves fewer tiles than this has no way out. */
const RUN_PROGRESS = 10;
/** The tile behind the south edge of the Wilderness that `at` is in: the surface, or the gate of the Edgeville Dungeon. */
export const wildernessExit = (at: Tile): Tile => at.z >= 6400 ? { x: 3132, z: 9912, level: 0 } : { x: at.x, z: 3514, level: 0 };
export type EndEater = { eats(): number; stop(): void };
export function startEndEater(s: Pick<Session, 'sdk' | 'tick' | 'onTick' | 'direct'> & { ended?: Promise<unknown> }, o: EatPolicy & { hunted?: () => boolean } = {}): EndEater {
    const food = o.food ?? [...questFoodDefinitions().keys()], held = holdSessionEater(s.sdk);
    const eatOption = (i: FoodItem) => i.optionsWithIndex?.find(v => /^eat$/i.test(v.text));
    let stopped = false, sentAt = held.ateAt, eats = 0;
    const off = s.onTick(() => {
        if (stopped || s.tick() - sentAt < EAT_TICKS) return;
        const st = s.sdk.getState();
        if (!st?.player || st.player.isDead) return;
        // Two hits of a player can come from above the eat level, so a meal goes in as soon as all of it heals.
        const hunted = o.hunted?.() === true, max = st.skills?.find((k: { name: string }) => k.name === 'Hitpoints')?.baseLevel ?? 0;
        const usual = o.eatAt ?? defaultEatAt, line = typeof usual === 'function' ? usual(max) : usual;
        const choice = selectQuestFood({ ...st, inventory: ((st.inventory ?? []) as FoodItem[]).filter(i => eatOption(i)) }, { food, eatAt: hunted ? max : usual });
        if (!choice || hunted && choice.hp > line && choice.definition.heal > max - choice.hp) return;
        sentAt = s.tick(); eats++;
        try { void Promise.resolve(s.direct({ type: 'useInventoryItem', slot: choice.item.slot, optionIndex: eatOption(choice.item)!.opIndex, reason: 'SDK' })).catch(() => {}); } catch { /* the session ended */ }
    });
    const eater = { eats: () => eats, stop() { if (stopped) return; stopped = true; off(); held.release(); } };
    void s.ended?.then(() => eater.stop());
    return eater;
}

// Takes an account that is under attack off the monsters' ground and waits until the logout window is open. An account
// that is not under attack is left where it stands. The state of auto-retaliate is put back as it was.
export async function leaveCombat(s: Session, deps: LeaveDeps = {}): Promise<CombatLeave> {
    const log = deps.log ?? ((l: string) => console.log(l)), start = s.tick();
    const st = () => s.sdk.getState(), me = (): Tile | null => { const p = st()?.player; return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null; };
    let ended = false; void s.ended?.then(() => { ended = true; });
    const self = () => (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    let huntedAt = -Infinity;
    // Under attack, a player in the Wilderness who can attack counts at once: a hunter turns away between two hits.
    const rivalGround = () => { const at = me(); return !!at && at.level === 0 && inWilderness(at); };
    const rival = () => rivalGround() ? rivalPlayer(st(), st()!.player, self(), {}) : null;
    const hunted = () => { const by = rival(); if (by && (by.attacks || by.player.distance <= HUNT_REACH)) huntedAt = s.tick(); return s.tick() - huntedAt <= HUNT_TICKS; };
    // The last hit: the state's own tick of the last damage, and each fall of the hitpoints that this step sees. Only a
    // hit of an attacker closes the logout window (logout.rs2 combat_preventlogout). Poison (poison.rs2) and a boost that
    // ends do not. The state has no hit type, so the splats of the client tell poison from a hit (own-hitsplats.ts).
    const hitpoints = () => st()?.skills?.find((k: { name: string }) => k.name === 'Hitpoints') as { level: number; baseLevel?: number } | undefined;
    const splats = splatReader(), attackerHitAt = (deps.attackerHitAt ?? hpFloorOf(s)?.attackerHitAt)?.();
    splats.fresh(s.client);
    let damageAt: number = st()?.player?.combat?.lastDamageTick ?? -Infinity, lastHit = attackerHitAt ?? damageAt, hp = hitpoints()?.level ?? 0;
    const off = s.onTick(() => {
        const now = hitpoints()?.level ?? hp, poison = splats.fresh(s.client)?.poisonOnly === true;
        const seen = st()?.player?.combat?.lastDamageTick, damaged = typeof seen === 'number' && seen > damageAt;
        if (damaged) damageAt = seen;
        const boostEnds = !damaged && hp - now === 1 && hp > (hitpoints()?.baseLevel ?? Infinity);
        if (!poison && now < hp && !boostEnds) lastHit = s.tick();
        if (!poison && damaged) lastHit = Math.max(lastHit, seen);
        hp = now;
    });
    // The client's combat flag stays on for 400 cycles after any damage, poison too.
    const inCombat = () => { const c = st()?.player?.combat; return !!c?.inCombat && !(c.targetType === 'none' && damageAt > lastHit); };
    const quiet = () => logoutQuiet(s.tick(), lastHit, inCombat() || !!deps.targeted?.());
    try {
        if (quiet() || !me()) return { underAttack: false, left: false, quiet: quiet(), ticks: 0, moves: 0, tiles: 0, eats: 0 };
        const from = me()!, retaliated = st()?.autoRetaliateEnabled;
        const retaliate = async (on: boolean) => {
            if (st()?.autoRetaliateEnabled === on || st()?.autoRetaliateEnabled === undefined) return;
            await s.direct({ type: 'clickComponent', componentId: on ? RETALIATE_ON : RETALIATE_OFF, reason: `combat end auto-retaliate ${on ? 'on' : 'off'}` });
            await waitUntil(s, () => st()?.autoRetaliateEnabled === on, { timeoutTicks: 5 });
        };
        const measure: PathLength | undefined = deps.pathLength ? undefined : await rsPathLength();
        // The doors that this account cannot open: a tile behind one is no way out.
        let shut: DoorBlock[] = [];
        const length = deps.pathLength ?? ((a: Tile, b: Tile) => measure!(a, b, shut, 1));
        const walk = deps.walk ?? (async (to: Tile) => {
            await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 1 }], { maxTicks: deps.walkTicks ?? 120, stop: () => ended });
            const p = me(); return !!p && cheb(p, to) <= 2;
        });
        let to: Tile | undefined, left = false, moves = 0, detail: string | undefined;
        // A tile that a walk of this step did not reach is not chosen again.
        const failed: Tile[] = [], untried = (a: Tile, b: Tile) => failed.some(f => f.x === b.x && f.z === b.z) ? null : length(a, b);
        const run = deps.run ?? (async (to: Tile, stop: () => boolean) => {
            // An obstacle that still moves the account ends the first walk early.
            const until = s.tick() + HUNT_RUN_TICKS;
            for (let tries = 0; tries < 5 && !stop() && s.tick() < until; tries++) {
                const walked = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 5 }], { maxTicks: until - s.tick(), noPassingAltar: true, stop });
                if (walked.ok) return;
                if (!stop()) { log(`COMBAT_END run-again ${JSON.stringify({ tick: s.tick(), detail: walked.detail ?? '' })}`); await waitTicks(s, 2); }
            }
        });
        // Hunted inside the Wilderness, until a run finds no way: then the safe tiles are what is left.
        let noWay = false, runs = 0;
        const chased = () => !noWay && runs < MAX_RUNS && hunted() && rivalGround();
        const eater = startEndEater(s, { ...deps, hunted });
        deps.keepEater?.(eater);
        try {
            await retaliate(false);
            // A second walk if a hit lands after the first: a different kind of monster was in reach of the first tile.
            for (; moves < (deps.moves ?? 2) && !ended && !quiet(); moves++) {
                const at = me(); if (!at) break;
                // A player follows to each safe tile and hits an account that stands. South of the Wilderness the attack ends.
                if (chased()) {
                    const out = wildernessExit(at);
                    log(`COMBAT_END run ${JSON.stringify({ tick: s.tick(), at, to: out })}`);
                    runs++;
                    try { await run(out, () => ended || quiet() || !hunted()); }
                    catch (error) { detail = `no way south: ${String(error).slice(0, 80)}`; }
                    const now = me();
                    noWay = !now || cheb(at, now) < RUN_PROGRESS;
                    if (!noWay) { to = now!; left = true; }
                    // A run is no walk to a safe tile, and an account that is still hunted runs again.
                    moves--;
                    continue;
                }
                const squares = combatSquares(at, st()?.nearbyNpcs ?? [], Object.fromEntries((st()?.skills ?? []).map((k: { name: string; baseLevel?: number; level: number }) => [k.name.toLowerCase(), k.baseLevel ?? k.level])), deps.data);
                if (measure) shut = applyKnownDoorBlocks(s.sdk, at.level, { x: at.x - MAX_RING, z: at.z - MAX_RING }, { x: at.x + MAX_RING, z: at.z + MAX_RING });
                const target = nearestSafeTile(at, squares, untried);
                log(`COMBAT_END leave ${JSON.stringify({ tick: s.tick(), at, squares: squares.length, to: target })}`);
                if (!target) { detail = 'no safe tile in reach'; break; }
                to = target;
                if (cheb(at, target) > 0 && !await walk(target)) { failed.push(target); detail = 'walk to the safe tile did not arrive'; continue; }
                left = true; detail = undefined;
                // The eater of the step runs on each tick, so the wait has nothing more to do between two ticks.
                const waited = await awaitLogoutQuiet(s, { lastHit: () => lastHit, inCombat, targeted: deps.targeted, retreat: async () => {}, between: async () => {}, stop: chased, timeoutTicks: deps.quietTicks ?? 60 });
                if (waited.quiet) break;
                // Mark the tile that failed to quiet as tried so the next move picks a different tile instead of
                // repeating another quiet window in place.
                failed.push(to);
                const nowAt = me();
                if (nowAt && (nowAt.x !== to.x || nowAt.z !== to.z)) failed.push(nowAt);
                detail = 'safe tile did not quiet before logout';
            }
        } finally { if (!deps.keepEater) eater.stop(); if (retaliated !== undefined) await retaliate(retaliated).catch(() => {}); }
        return { underAttack: true, left, quiet: quiet(), ticks: s.tick() - start, from, ...(to ? { to } : {}), moves, tiles: cheb(from, me() ?? from), eats: eater.eats(), ...(detail ? { detail } : {}) };
    } finally { off(); }
}
