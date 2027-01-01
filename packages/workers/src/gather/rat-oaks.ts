// The oaks south of Falador with one rat that sets the timer of the rolls. One account plays it alone.
//
// Server rules (code-read, vendor/rs-sdk/server/content/scripts):
// - skill_combat/scripts/player/auto_retaliate.rs2: a hit of a monster on a player with auto-retaliate on, no open interaction and no
//   path sets %action_delay to the next tick for a shortbow on rapid, also when the hit does no damage. A click on the tree then rolls
//   2 ticks after the last roll. The knife (cut_logs.rs2) gives a roll 3 ticks after the last one.
// - The maximum hit of a rat is 0 (strengthbonus -53), so it takes no Hitpoints. It swings each 4 ticks. A step of the player that
//   costs the rat one tick makes that 5 ticks: 2 rolls in 5 ticks. Without the step it is 3 rolls in 8 ticks.
// - A rat fights back after one shot, walks 1 tile a tick straight at the player, and stays while the player is within 18 tiles of its spawn.
import { isFlagged } from '../../../../vendor/rs-sdk/sdk/pathfinding';

export type Tile = readonly [x: number, z: number];
const X0 = 2990, X1 = 3045, Z0 = 3262, Z1 = 3322, W = X1 - X0 + 1, H = Z1 - Z0 + 1, N = W * H;
export const idOf = (x: number, z: number): number => (z - Z0) * W + x - X0;
export const tileOf = (i: number): Tile => [i % W + X0, Math.floor(i / W) + Z0];
export const inMap = (x: number, z: number): boolean => x >= X0 && x <= X1 && z >= Z0 && z <= Z1;

/** The rat of the farm south of Falador whose range reaches the oaks. */
export const RAT_SPAWN: Tile = [3019, 3296];
export const RAT_SWING = 4;
const RAT_RANGE = 18;
export const LURE_GOAL: Tile = [3003, 3312];
/** The doors on the way from the road through the house to the pen and out to the field, and the gate to the oaks. */
export const PEN_DOORS: readonly Tile[] = [[3026, 3287], [3024, 3291]], FIELD_DOOR: Tile = [3022, 3296], RAT_DOOR: Tile = [3020, 3293];
export const FIELD_GATE: readonly Tile[] = [[3031, 3313], [3032, 3313]];
/** The open gate stands on the west side of these tiles and closes the way to the oaks (gates.rs2), so the player shuts it behind the rat. */
export const OPEN_LEAVES: readonly Tile[] = [[3031, 3314], [3031, 3315]];
export type Gate = 'open' | 'shut';
export const SHOT_STAND: Tile = [3021, 3293];

export interface FarmTree { readonly x: number; readonly z: number; readonly size: number; readonly oak: boolean }
export const FARM_TREES: readonly FarmTree[] = [
    ...([[2999, 3305], [3002, 3309], [3002, 3313]] as const).map(([x, z]) => ({ x, z, size: 3, oak: true })),
    ...([[3000, 3311], [3000, 3309], [3002, 3307], [3002, 3316], [3010, 3308], [3008, 3304], [3013, 3306], [3008, 3315]] as const).map(([x, z]) => ({ x, z, size: 2, oak: false })),
];

interface Farm { readonly flags: Int32Array; readonly near: number[][]; readonly run: number[][]; readonly toOaks: Int16Array; readonly beside: number[][] }
const farms = new Map<Gate, Farm>();
const flagAt = (f: Int32Array, x: number, z: number) => f[idOf(x, z)]!;

function canStep(f: Int32Array, x: number, z: number, dx: number, dz: number): boolean {
    const nx = x + dx, nz = z + dz;
    if (!inMap(nx, nz)) return false;
    const open = (px: number, pz: number, ex: number, ez: number) => (flagAt(f, px, pz) & (0x100 | (ex > 0 ? 0x80 : ex < 0 ? 0x8 : 0) | (ez > 0 ? 0x20 : ez < 0 ? 0x2 : 0))) === 0;
    if (!dx || !dz) return open(nx, nz, dx, dz);
    const corner = dx > 0 ? (dz > 0 ? 0x40 : 0x1) : dz > 0 ? 0x10 : 0x4;
    return (flagAt(f, nx, nz) & corner) === 0 && open(nx, nz, dx, dz) && open(nx, z, dx, 0) && open(x, nz, 0, dz);
}

/** Read the collision map once. initPathfinding() must run first; the map counts each door as open and holds no open leaf. */
function theFarm(gate: Gate = 'shut'): Farm {
    const old = farms.get(gate);
    if (old) return old;
    const flags = new Int32Array(N), near: number[][] = [], beside: number[][] = [];
    for (let i = 0; i < N; i++) {
        const [x, z] = tileOf(i);
        for (const m of [1, 2, 4, 8, 16, 32, 64, 128]) if (isFlagged(x, z, 0, m)) flags[i]! |= m;
        if (isFlagged(x, z, 0, 0x100 | 0x40000 | 0x200000)) flags[i]! |= 0x100;
    }
    const wall = (x: number, z: number, side: number) => { flags[idOf(x, z)]! |= side; };
    if (gate === 'open') for (const [x, z] of OPEN_LEAVES) { wall(x, z, 0x80); wall(x - 1, z, 0x8); }
    else for (const [x, z] of FIELD_GATE) { wall(x, z, 0x2); wall(x, z + 1, 0x20); }
    for (let i = 0; i < N; i++) {
        const [x, z] = tileOf(i), to: number[] = [];
        const solid = (flags[i]! & 0x100) !== 0;
        if (!solid) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if ((dx || dz) && canStep(flags, x, z, dx, dz)) to.push(idOf(x + dx, z + dz));
        near.push(to);
        beside.push(solid ? [] : FARM_TREES.flatMap((t, k) => (((x === t.x - 1 || x === t.x + t.size) && z >= t.z && z < t.z + t.size) || ((z === t.z - 1 || z === t.z + t.size) && x >= t.x && x < t.x + t.size) ? [k] : [])));
    }
    const run = near.map((n, i) => [...new Set([i, ...n, ...n.flatMap(q => near[q]!)])]);
    const toOaks = new Int16Array(N).fill(9999), queue = [idOf(...(gate === 'open' ? OPEN_LEAVES[0]! : LURE_GOAL))];
    toOaks[queue[0]!] = 0;
    for (const at of queue) for (const n of near[at]!) if (toOaks[n] === 9999) { toOaks[n] = toOaks[at]! + 1; queue.push(n); }
    const made = { flags, near, run, toOaks, beside };
    farms.set(gate, made);
    return made;
}

/** The next tile of the rat, as PathingEntity.pathToTarget and the naive step of the server give it. */
/** One step of the rat. A tile of `busy` holds another monster: it stops the rat, and it stops a step round its corner too (PathingEntity.validateAndAdvanceStep). */
export function ratStep(rat: number, me: number, gate: Gate = 'shut', busy?: ReadonlySet<number>): number {
    const { flags } = theFarm(gate);
    const x = rat % W + X0, z = ((rat / W) | 0) + Z0, a = me % W + X0, b = ((me / W) | 0) + Z0;
    const dx = x - a, dz = z - b;
    if (Math.abs(dx) + Math.abs(dz) <= 1) return rat;
    const sum = dx + dz, diff = dx - dz;
    let wx = a, wz = b;
    if (diff < 0 && sum < 0) wx--; else if (sum >= 0 && diff <= 0) wz++; else if (diff > 0 && sum > 0) wx++; else wz--;
    const sx = wx > x ? 1 : wx < x ? -1 : 0, sz = wz > z ? 1 : wz < z ? -1 : 0;
    if (!busy) {
        if (sx && sz && canStep(flags, x, z, sx, sz)) return (z + sz - Z0) * W + (x + sx - X0);
        if (sx && canStep(flags, x, z, sx, 0)) return (z - Z0) * W + (x + sx - X0);
        if (sz && canStep(flags, x, z, 0, sz)) return (z + sz - Z0) * W + (x - X0);
        return rat;
    }
    const free = (ox: number, oz: number) => !busy.has((z + oz - Z0) * W + (x + ox - X0));
    if (sx && sz && free(sx, sz) && free(sx, 0) && free(0, sz) && canStep(flags, x, z, sx, sz)) return (z + sz - Z0) * W + (x + sx - X0);
    if (sx && free(sx, 0) && canStep(flags, x, z, sx, 0)) return (z - Z0) * W + (x + sx - X0);
    if (sz && free(0, sz) && canStep(flags, x, z, 0, sz)) return (z + sz - Z0) * W + (x - X0);
    return rat;
}

const next = (rat: number, me: number): boolean => {
    const x = rat % W + X0, z = ((rat / W) | 0) + Z0, a = me % W + X0, b = ((me / W) | 0) + Z0;
    return Math.abs(x - a) + Math.abs(z - b) === 1;
};
/** One walked step brings the player there. A corner of a tree can put a tile beside the player 2 steps away, which needs a run. */
export const oneStep = (from: number, to: number): boolean => theFarm().near[from]!.includes(to);
export function keepsRat(x: number, z: number): boolean {
    const dx = Math.abs(x - RAT_SPAWN[0]), dz = Math.abs(z - RAT_SPAWN[1]);
    return Math.max(dx, dz) <= RAT_RANGE && !(dx === RAT_RANGE && dz === RAT_RANGE);
}

/**
 * The tiles of the player, tick by tick, that bring the rat through the open gate, and with the gate shut again to the oaks.
 * `busy` holds the tiles of the other monsters: they count for the first steps, because they walk on. Undefined when no way is left.
 */
const BUSY_STEPS = 6;
export function planLure(me: Tile, rat: Tile, gate: Gate, runs = false, busy?: ReadonlySet<number>): Tile[] | undefined {
    const { run, near, toOaks } = theFarm(gate), goal = idOf(...(gate === 'open' ? OPEN_LEAVES[0]! : LURE_GOAL));
    const there = (r: number) => (gate === 'open' ? tileOf(r)[1] >= OPEN_LEAVES[0]![1] : toOaks[r]! <= 2);
    const start = idOf(...me) * N + idOf(...rat), cost = new Map<number, number>([[start, 0]]), from = new Map<number, number>(), done = new Set<number>();
    const weight = 1.3, buckets: number[][] = [];
    const push = (p: number, k: number) => { (buckets[p] ??= []).push(k); };
    push(Math.round(weight * toOaks[start % N]!), start);
    for (let p = 0; p < buckets.length; p++) for (let bucket = buckets[p]; bucket?.length;) {
        const key = bucket.pop()!;
        if (done.has(key)) continue;
        done.add(key);
        if (done.size > 60_000) return undefined;
        const m = Math.floor(key / N), r = key % N, spent = cost.get(key)!;
        if (m === goal && there(r)) {
            const path: Tile[] = [];
            for (let k: number | undefined = key; k !== undefined; k = from.get(k)) path.unshift(tileOf(Math.floor(k / N)));
            return path;
        }
        const moved = ratStep(r, m, gate, spent < BUSY_STEPS ? busy : undefined), [rx, rz] = tileOf(moved), [mx, mz] = tileOf(m);
        for (const n of runs ? run[m]! : [m, ...near[m]!]) {
            const [x, z] = tileOf(n);
            // A rat that an animal held can be farther away at the start: then no step away from it counts.
            const gap = Math.max(Math.abs(rx - x), Math.abs(rz - z));
            if (!keepsRat(x, z) || (gap > 9 && gap > Math.max(Math.abs(rx - mx), Math.abs(rz - mz)))) continue;
            const k = n * N + moved;
            if ((cost.get(k) ?? 1e9) <= spent + 1) continue;
            cost.set(k, spent + 1);
            from.set(k, key);
            done.delete(k);
            push(Math.max(p, Math.round(spent + 1 + weight * toOaks[moved]!)), k);
        }
    }
    return undefined;
}

/** `delay` is %action_delay minus the tick to play, below 0 when it passed. `due` is the ticks until the rat can swing. `cut` is the ticks left on a queued oak bow cut (`weakqueue*(fletch_logs, ...)`), or -1 when none. */
export interface RatBeat { readonly me: number; readonly rat: number; readonly due: number; readonly delay: number; readonly chop: number; readonly cut?: number }
export interface RatInput { readonly knife?: boolean; readonly bow?: boolean; readonly click?: number; readonly clear?: boolean; readonly move?: number }
/** Value of one oak bow cut in the same units as `worth`, and the oak logs available to cut. */
export interface BowPlan { readonly worth: number; readonly logs: number }
export const NO_RAT = 99;

/** The rat that `index` names, or else the one that faces the player (`face`): a rat that the player left on the way can still follow and hit him. */
export function ownRat<T extends { readonly npc: { readonly index: number; readonly targetIndex: number } }>(rats: readonly T[], index: number, face: number | undefined): T | undefined {
    return rats.find(r => r.npc.index === index) ?? (face === undefined ? undefined : rats.find(r => r.npc.targetIndex === face));
}

/** The rat had to step or to swing in the last tick and did neither: another animal stands in its way, so no hit comes. */
export function ratHeld(was: RatBeat, now: { readonly me: number; readonly rat: number; readonly hit: boolean }): boolean {
    if (was.due === NO_RAT || now.hit || now.rat !== was.rat) return false;
    const step = ratStep(was.rat, was.me);
    return step !== was.rat || (was.due <= 0 && next(step, was.me));
}

/** Play one tick as the server does: the input, the rat, the hit, the queued bow cut, then the step or the roll of the player. */
export function ratTick(s: RatBeat, i: RatInput): RatBeat & { roll: boolean; hit: boolean; bow: boolean; cut: number } {
    const known = s.due !== NO_RAT, rat = known ? ratStep(s.rat, s.me) : s.rat, hit = known && s.due <= 0 && next(rat, s.me);
    return { me: i.move ?? s.me, rat, due: known ? (hit ? RAT_SWING - 1 : Math.max(0, s.due - 1)) : NO_RAT, ...timerTick(s, i, hit), hit };
}

/**
 * Exact server tick model for `%action_delay`, woodcutting interaction (`chop`), and oak bow `weakQueue` (`cut`):
 * - processClientsIn(): `bow` runs MoveClick (if `move`) then OpHeldU + IfButton(make10), clearing `chop` and old `weakQueue` while keeping waypoints (`Player.clearPendingAction`), setting `%action_delay = t + 2` if `< t`, and queuing `weakqueue*(fletch_logs, %action_delay - t)` (`cut_logs.rs2:81-84`). Any other action (`clear`/`move`/`click`/`knife`) calls `clearPendingAction` -> `weakQueue.clear()` (`Player.ts:942,1152`).
 * - processNpcs(): a rat hit calls `if_close` (`npc_combat_melee.rs2:36`) and `strongqueue(combat_damage_player)` (`npc_combat_melee.rs2:47`), clearing `weakQueue` before `processWeakQueue` (`Player.ts:1064,1068`).
 * - processPlayers() -> processQueues(): `playerhit_n_retaliate` sets `%action_delay = t + 1` if `busy2 = false` and `%action_delay < t` (`auto_retaliate.rs2:8-26`). Then `processWeakQueue` post-decrements `cut`: if `0`, cuts 1 bow, sets `%action_delay = t + 2`, and appends `weakqueue*(fletch_logs, 2)` which is not decremented until the next tick (`cut_logs.rs2:106-107`, `LinkList.ts:34-41`).
 * - processPlayers() -> processInteraction(): `woodcut.rs2` rolls if `chop >= 0 && delay === 0`, or sets `%action_delay = t + 3` if `delay < 0`. A roll and a bow cut can never fire in the same tick (`chop` and `cut` are mutually exclusive).
 */
function timerTick(
    s: { readonly delay: number; readonly chop: number; readonly cut?: number },
    i: RatInput,
    hit: boolean,
): { delay: number; chop: number; cut: number; roll: boolean; bow: boolean } {
    let delay = s.delay, chop = s.chop, cut = s.cut ?? -1;
    if (i.bow) {
        chop = -1;
        if (delay < 0) delay = 2;
        cut = delay;
    } else {
        if (i.clear || i.move !== undefined || i.click !== undefined || i.knife) cut = -1;
        chop = i.clear || i.move !== undefined ? -1 : i.click ?? chop;
        if (i.knife && delay < 0) delay = 2;
    }
    if (hit) cut = -1;
    if (hit && chop < 0 && i.move === undefined) {
        if (delay < 0) delay = 1;
        // auto_retaliate.rs2:26 queues p_opnpc(2); when %action_delay === map_clock, player_ranged.rs2:6,20-29 runs no-ammo and sets t + 3.
        else if (delay === 0) delay = 3;
    }
    let bow = false;
    if (cut >= 0) {
        const d = cut;
        cut = d - 1;
        if (d <= 0) {
            bow = true;
            delay = 2;
            cut = 2;
        }
    }
    const roll = chop >= 0 && delay === 0;
    if (chop >= 0 && delay < 0) delay = 3;
    return { delay: Math.max(-1, delay - 1), chop, cut, roll, bow };
}

/**
 * One way in which the last ticks can have gone. On the live server a few ticks of clicks arrive one tick late (docs/script-contract.md).
 * `held` is the input that has not arrived, `fresh` a click whose first message has not come, `p` the chance of this way.
 */
export interface Guess { readonly delay: number; readonly chop: number; readonly cut?: number; readonly fresh: boolean; readonly held?: RatInput; readonly p: number }
export interface Seen { readonly me: number; readonly hit: boolean; readonly swing: boolean; readonly log: boolean; readonly up: readonly boolean[]; readonly bow?: boolean }
export const LATE_SHARE = 0.008;
export const firstGuess = (): Guess[] => [{ delay: -1, chop: -1, fresh: false, p: 1 }];
const empty = (i: RatInput): boolean => !i.knife && !i.bow && !i.clear && i.click === undefined && i.move === undefined;
function join(a: RatInput | undefined, b: RatInput): RatInput {
    if (!a) return b;
    if (empty(b)) return a;
    if (b.bow) return { bow: true, ...(b.move !== undefined ? { move: b.move } : a.move !== undefined ? { move: a.move } : {}) };
    const last = b.click !== undefined || b.move !== undefined || b.clear ? b : a;
    const knife = a.knife || a.bow || b.knife;
    return { ...(knife ? { knife: true } : {}), ...(last.click === undefined ? {} : { click: last.click }), ...(last.move === undefined ? {} : { move: last.move }), ...(last.clear ? { clear: true } : {}) };
}
/** The ways that fit what the server showed after one tick, the best first, each with the roll and bow cut that it holds. `chance` is the chance of a log at each tree. */
export function follow(guesses: readonly Guess[], from: number, sent: RatInput, seen: Seen, chance: readonly number[]): (Guess & { roll: number; bow?: boolean })[] {
    const out = new Map<string, Guess & { roll: number; bow?: boolean }>();
    const trackBow = seen.bow !== undefined;
    const add = (g: Guess, i: RatInput, p: number, held?: RatInput) => {
        const n = timerTick(g, i, seen.hit), fresh = n.chop >= 0 && (i.click !== undefined || g.fresh);
        // attempt_cut_tree: a chop that finds the timer in the past comes back in the next tick, and only then swings.
        const swing = fresh && !(g.delay < 0 && !i.knife && !i.bow), roll = n.roll ? n.chop : -1;
        let fit = p * ((i.move ?? from) === seen.me ? 1 : 1e-3) * (swing === seen.swing ? 1 : 0.02);
        fit *= roll >= 0 ? (seen.log ? chance[roll]! : 1 - chance[roll]!) : seen.log ? 1e-5 : 1;
        if (trackBow) fit *= n.bow === seen.bow ? 1 : 1e-4;
        const chop = n.chop >= 0 && !seen.up[n.chop] ? -1 : n.chop;
        const next: Guess & { roll: number; bow?: boolean } = {
            delay: n.delay, chop, ...(trackBow || n.cut >= 0 ? { cut: n.cut } : {}), fresh: fresh && !swing && chop >= 0,
            ...(held ? { held } : {}), p: fit, roll, ...(trackBow ? { bow: n.bow } : {}),
        };
        const key = JSON.stringify([next.delay, chop, next.cut ?? -1, next.fresh, held]), old = out.get(key);
        out.set(key, old ? { ...(old.p >= fit ? old : next), p: old.p + fit } : next);
    };
    for (const g of guesses) {
        const late = empty(sent) || g.held ? 0 : LATE_SHARE;
        add(g, join(g.held, sent), g.p * (1 - late));
        if (late) add(g, {}, g.p * late, sent);
    }
    const best = [...out.values()].sort((a, b) => b.p - a.p).slice(0, 8), sum = best.reduce((a, g) => a + g.p, 0);
    return sum > 0 ? best.map(g => ({ ...g, p: g.p / sum })) : [{ ...firstGuess()[0]!, roll: -1 }];
}

const PHASES = 5, DECAY = 0.99;
const phases = new Map<boolean, Float64Array>();
const bowPhases = new Map<string, Float64Array>();
/**
 * The rolls that a phase of the beat is worth above the worst phase, on a stand beside a tree that never falls.
 * `gap` is the steps that the rat needs to stand beside the player: a run of 2 tiles makes it 2, a walk 1.
 */
function phaseWorth(runs: boolean): Float64Array {
    const old = phases.get(runs);
    if (old) return old;
    const at = (gap: number, due: number, delay: number, chop: number) => (((gap * PHASES + due) * PHASES + delay + 1) * 2) + chop;
    let v = new Float64Array(PHASES * PHASES * PHASES * 2);
    for (let round = 0; round < 700; round++) {
        const to = new Float64Array(v.length);
        for (let gap = 0; gap < PHASES; gap++) for (let due = 0; due < PHASES; due++) for (let delay = -1; delay < PHASES - 1; delay++) for (let chop = 0; chop < 2; chop++) {
            const closer = Math.max(0, gap - 1), hit = gap <= 1 && due === 0, dueNext = hit ? RAT_SWING - 1 : Math.max(0, due - 1);
            let top = 0;
            const play = (on: boolean, wait: number, gapNext: number, moves: boolean) => {
                let d = wait;
                if (hit && !on && !moves && d < 0) d = 1;
                const roll = on && d === 0 ? 1 : 0;
                if (on && d < 0) d = 3;
                top = Math.max(top, roll + DECAY * v[at(gapNext, dueNext, Math.max(-1, d - 1), on ? 1 : 0)]!);
            };
            for (const on of [true, false]) play(on, delay, closer, false);
            if (delay < 0) for (const on of [true, false]) play(on, 2, closer, false);
            for (const step of runs ? [1, 2] : [1]) { play(false, delay, Math.min(PHASES - 1, closer + step), true); if (delay < 0) play(false, 2, Math.min(PHASES - 1, closer + step), true); }
            to[at(gap, due, delay, chop)] = top;
        }
        v = to;
    }
    const low = Math.min(...v);
    phases.set(runs, v = v.map(q => q - low));
    return v;
}

/**
 * Infinite-horizon phase value when bow cutting is active.
 * `act` encodes the mutually exclusive interaction/weakQueue state: 0=none, 1=chop, 2=cut0, 3=cut1, 4=cut2.
 * When `hasTree` is true, 1 roll has reward 1 and 1 bow has reward `bowRatio`; otherwise 1 bow has reward 1.
 */
function bowPhaseWorth(runs: boolean, bowRatio: number, hasTree: boolean): Float64Array {
    const q = Math.round(bowRatio * 50) / 50;
    const key = `${runs ? 1 : 0}:${hasTree ? 1 : 0}:${q}`;
    const old = bowPhases.get(key);
    if (old) return old;
    const at = (gap: number, due: number, delay: number, act: number) => (((gap * PHASES + due) * PHASES + delay + 1) * 5) + act;
    let v = new Float64Array(PHASES * PHASES * PHASES * 5);
    const rollR = hasTree ? 1 : 0, bowR = hasTree ? q : 1;
    for (let round = 0; round < 500; round++) {
        const to = new Float64Array(v.length);
        for (let gap = 0; gap < PHASES; gap++) for (let due = 0; due < PHASES; due++) for (let delay = -1; delay < PHASES - 1; delay++) for (let act = 0; act < 5; act++) {
            const closer = Math.max(0, gap - 1), hit = gap <= 1 && due === 0, dueNext = hit ? RAT_SWING - 1 : Math.max(0, due - 1);
            const chopIn = act === 1 ? 0 : -1, cutIn = act >= 2 ? act - 2 : -1;
            let top = 0;
            const evalAct = (i: RatInput, gapNext: number) => {
                const n = timerTick({ delay, chop: chopIn, cut: cutIn }, i, hit);
                const actNext = n.chop >= 0 ? 1 : n.cut >= 0 ? n.cut + 2 : 0;
                const r = (n.roll ? rollR : 0) + (n.bow ? bowR : 0);
                top = Math.max(top, r + DECAY * v[at(gapNext, dueNext, n.delay, actNext)]!);
            };
            evalAct({}, closer);
            if (chopIn >= 0) evalAct({ clear: true }, closer);
            if (hasTree) {
                if (chopIn < 0) evalAct({ click: 0 }, closer);
                if (delay < 0) { evalAct({ knife: true, click: 0 }, closer); evalAct({ knife: true }, closer); }
            }
            if (delay <= 0) evalAct({ bow: true }, closer);
            for (const step of runs ? [1, 2] : [1]) {
                const gn = Math.min(PHASES - 1, closer + step);
                evalAct({ move: 1 }, gn);
                if (hasTree && delay < 0) evalAct({ move: 1, knife: true }, gn);
                if (delay <= 0) evalAct({ move: 1, bow: true }, gn);
            }
            to[at(gap, due, delay, act)] = top;
        }
        v = to;
    }
    const low = Math.min(...v);
    bowPhases.set(key, v = v.map(x => x - low));
    return v;
}

/**
 * Chooses the bow cut value and log budget for Fletching mode.
 * Keeps a buffer of oak logs to fill oak-respawn waits and tree walks with 2-tick cuts, drains to 0 before the last log so every bow interleaves at 1.5 ticks/bow,
 * and prefers 0-energy 4-tick `(Hit, Bow, -, Roll)` cycles whenever the buffer is above target or run energy is low.
 */
export function bowPlanFor(oakWorth: number, logs: number, needLogs: number, chance: number, energyPct: number): BowPlan {
    if (logs <= 0) return { worth: 0, logs: 0 };
    if (needLogs <= 0) return { worth: Math.max(1, oakWorth), logs };
    const remRolls = needLogs / Math.max(0.2, chance);
    const target = Math.min(10, Math.max(0, Math.floor(remRolls * 0.7) - 1));
    const drain = logs > target || energyPct < 20;
    // Marginal value of 1 bow vs 1 roll is 1.5 / 2.5 = 0.60: 0.72 decisively picks 4-tick (Hit, Bow, -, Roll) over 5-tick 2-roll (0.43 > 0.40 > 0.36 pure-bow),
    // while 0.54 builds buffer with 5-tick 2-roll cycles (0.40 > 0.385) and still cuts on waits, walks, and low run energy.
    return { worth: oakWorth * (drain ? 0.72 : 0.54), logs };
}

/** The input that gives the most XP in the next `depth` ticks and leaves the best phase of the beat. `worth` is the mean XP of a roll at each tree of FARM_TREES, 0 when it is down. `eta` is the ticks until a fallen tree is back. */
export function planRatBeat(s: RatBeat, worth: readonly number[], runs: boolean, depth = 8, eta: readonly number[] = [], bow?: BowPlan): RatInput {
    const useBow = !!bow && bow.worth > 0 && bow.logs > 0;
    const { near, run, beside } = theFarm(), maxTree = Math.max(0, ...worth), hasTree = maxTree > 0;
    const top = Math.max(1, maxTree, useBow ? bow.worth : 0);
    if (!useBow) {
        const phase = phaseWorth(runs), T = FARM_TREES.length + 1;
        const best = (i: number, d: number): number => beside[i]!.reduce((b, k) => ((eta[k] ?? 0) <= d && worth[k]! > (b < 0 ? 0 : worth[b]!) ? k : b), -1);
        const stand = (i: number) => best(i, depth) >= 0 && keepsRat(...tileOf(i));
        const memo: Map<number, number>[] = Array.from({ length: depth }, () => new Map()), moves = new Map<number, number[]>();
        const movesOf = (i: number): number[] => {
            let to = moves.get(i);
            if (!to) moves.set(i, to = (runs ? run[i]! : near[i]!).filter(n => n !== i && stand(n)));
            return to;
        };
        const options = (b: RatBeat, d: number): RatInput[] => {
            const out: RatInput[] = [{}], at = best(b.me, d), late = b.delay < 0;
            if (b.chop >= 0) out.push({ clear: true });
            if (at >= 0 && b.chop !== at) out.push({ click: at });
            if (late) out.push(at >= 0 ? { knife: true, click: at } : { knife: true });
            for (const move of movesOf(b.me)) { out.push({ move }); if (late) out.push({ move, knife: true }); }
            return out;
        };
        const value = (b: RatBeat, d: number): number => {
            if (d >= depth) {
                const at = best(b.me, depth);
                let gap = 0;
                if (b.due === NO_RAT) gap = PHASES - 1;
                else for (let r = b.rat; gap < PHASES - 1 && !next(r, b.me); gap++) r = ratStep(r, b.me);
                return (at < 0 ? -0.4 * top : worth[at]! * phase[((gap * PHASES + Math.min(PHASES - 1, b.due)) * PHASES + b.delay + 1) * 2 + (b.chop >= 0 ? 1 : 0)]!);
            }
            const key = (((b.me * N + b.rat) * 5 + Math.min(4, b.due)) * 5 + b.delay + 1) * T + b.chop + 1, old = memo[d]!.get(key);
            if (old !== undefined) return old;
            let v = -1e9;
            for (const o of options(b, d)) v = Math.max(v, gain(b, o, d));
            memo[d]!.set(key, v);
            return v;
        };
        const gain = (b: RatBeat, o: RatInput, d: number): number => {
            const n = ratTick(b, o);
            // The small costs keep the run energy and the early rolls when two plans give the same rolls.
            const cost = o.move === undefined ? 0 : near[b.me]!.includes(o.move) ? top * 0.004 : top * 0.012;
            return (n.roll ? worth[n.chop]! * (1 - d * 0.004) : 0) - cost + value(n, d + 1);
        };
        let pick: RatInput = {}, most = -1e9;
        for (const o of options(s, 0)) { const v = gain(s, o, 0); if (v > most) { most = v; pick = o; } }
        return pick;
    }

    const bowW = bow.worth, startAvail = Math.min(4, bow.logs);
    const phase = bowPhaseWorth(runs, hasTree ? bowW / maxTree : 1, hasTree);
    const A = FARM_TREES.length + 4;
    const best = (i: number, d: number): number => {
        let bk = -1, bw = 0;
        const bs = beside[i]!;
        for (let j = 0; j < bs.length; j++) {
            const k = bs[j]!;
            if ((eta[k] ?? 0) <= d && worth[k]! > bw) { bw = worth[k]!; bk = k; }
        }
        return bk;
    };
    const stand = (i: number) => (hasTree ? best(i, depth) >= 0 : i === s.me) && keepsRat(i % W + X0, ((i / W) | 0) + Z0);
    const memo: Map<number, number>[] = Array.from({ length: depth }, () => new Map()), moves = new Map<number, number[]>();
    const movesOf = (i: number): number[] => {
        let to = moves.get(i);
        if (!to) {
            to = [];
            if (hasTree) {
                const list = runs ? run[i]! : near[i]!;
                for (let j = 0; j < list.length; j++) {
                    const n = list[j]!;
                    if (n !== i && stand(n)) to.push(n);
                }
            }
            moves.set(i, to);
        }
        return to;
    };
    const stepVal = (
        me: number, rat: number, due: number, delay: number, chop: number, cut: number, d: number, avail: number,
        move: number, click: number, clear: boolean, knife: boolean, useB: boolean,
    ): number => {
        const known = due !== NO_RAT;
        const ratN = known ? ratStep(rat, me) : rat;
        const hit = known && due <= 0 && next(ratN, me);
        const dueN = known ? (hit ? RAT_SWING - 1 : due > 0 ? due - 1 : 0) : NO_RAT;
        let dl = delay, ch = chop, ct = cut;
        if (useB) {
            ch = -1;
            if (dl < 0) dl = 2;
            ct = dl;
        } else {
            if (clear || move >= 0 || click >= 0 || knife) ct = -1;
            ch = clear || move >= 0 ? -1 : click >= 0 ? click : ch;
            if (knife && dl < 0) dl = 2;
        }
        if (hit) ct = -1;
        if (hit && ch < 0 && move < 0) {
            if (dl < 0) dl = 1;
            else if (dl === 0) dl = 3;
        }
        let didBow = false;
        if (ct >= 0) {
            const cd = ct;
            ct = cd - 1;
            if (cd <= 0) {
                didBow = avail > 0;
                dl = 2;
                ct = 2;
            }
        }
        const roll = ch >= 0 && dl === 0;
        if (ch >= 0 && dl < 0) dl = 3;
        const dlN = dl > 0 ? dl - 1 : -1;
        const meN = move >= 0 ? move : me;
        const nextAvail = avail >= 4 ? 4 : didBow ? avail - 1 : avail;
        const cost = move < 0 ? 0 : near[me]!.includes(move) ? top * 0.004 : top * 0.012;
        const reward = (roll ? worth[ch]! : 0) + (didBow ? bowW : 0);
        return reward * (1 - d * 0.004) - cost + value(meN, ratN, dueN, dlN, ch, ct, d + 1, nextAvail);
    };
    const value = (me: number, rat: number, due: number, delay: number, chop: number, cut: number, d: number, avail: number): number => {
        if (d >= depth) {
            const at = hasTree ? best(me, depth) : -1;
            let gap = 0;
            if (due === NO_RAT) gap = PHASES - 1;
            else for (let r = rat; gap < PHASES - 1 && !next(r, me); gap++) r = ratStep(r, me);
            const act = chop >= 0 ? 1 : cut >= 0 ? cut + 2 : 0;
            if (hasTree && at < 0) return -0.4 * top;
            const scale = hasTree ? worth[at]! : bowW;
            return scale * phase[(((gap * PHASES + (due < PHASES ? due : PHASES - 1)) * PHASES + delay + 1) * 5) + act]!;
        }
        const act = chop >= 0 ? chop + 4 : cut + 1;
        const key = (((((me * N + rat) * 5 + (due < 4 ? due : 4)) * 5 + delay + 1) * A + act) * 5) + avail;
        const m = memo[d]!;
        const old = m.get(key);
        if (old !== undefined) return old;
        const at = hasTree ? best(me, d) : -1, late = delay < 0;
        let v = stepVal(me, rat, due, delay, chop, cut, d, avail, -1, -1, false, false, false);
        let q: number;
        if (chop >= 0 && (q = stepVal(me, rat, due, delay, chop, cut, d, avail, -1, -1, true, false, false)) > v) v = q;
        if (at >= 0 && chop !== at && (q = stepVal(me, rat, due, delay, chop, cut, d, avail, -1, at, false, false, false)) > v) v = q;
        if (late && hasTree && (q = stepVal(me, rat, due, delay, chop, cut, d, avail, -1, at, false, true, false)) > v) v = q;
        if (avail > 0 && delay <= 0 && (q = stepVal(me, rat, due, delay, chop, cut, d, avail, -1, -1, false, false, true)) > v) v = q;
        const ms = movesOf(me);
        for (let j = 0; j < ms.length; j++) {
            const mv = ms[j]!;
            if ((q = stepVal(me, rat, due, delay, chop, cut, d, avail, mv, -1, false, false, false)) > v) v = q;
            if (late && (q = stepVal(me, rat, due, delay, chop, cut, d, avail, mv, -1, false, true, false)) > v) v = q;
            if (avail > 0 && delay <= 0 && (q = stepVal(me, rat, due, delay, chop, cut, d, avail, mv, -1, false, false, true)) > v) v = q;
        }
        m.set(key, v);
        return v;
    };
    const cut0 = s.cut ?? -1, at0 = hasTree ? best(s.me, 0) : -1, late0 = s.delay < 0;
    let pick: RatInput = {}, most = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, -1, -1, false, false, false), q: number;
    if (s.chop >= 0 && (q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, -1, -1, true, false, false)) > most) { most = q; pick = { clear: true }; }
    if (at0 >= 0 && s.chop !== at0 && (q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, -1, at0, false, false, false)) > most) { most = q; pick = { click: at0 }; }
    if (late0 && hasTree && (q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, -1, at0, false, true, false)) > most) { most = q; pick = at0 >= 0 ? { knife: true, click: at0 } : { knife: true }; }
    if (startAvail > 0 && s.delay <= 0 && (q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, -1, -1, false, false, true)) > most) { most = q; pick = { bow: true }; }
    for (const mv of movesOf(s.me)) {
        if ((q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, mv, -1, false, false, false)) > most) { most = q; pick = { move: mv }; }
        if (late0 && (q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, mv, -1, false, true, false)) > most) { most = q; pick = { move: mv, knife: true }; }
        if (startAvail > 0 && s.delay <= 0 && (q = stepVal(s.me, s.rat, s.due, s.delay, s.chop, cut0, 0, startAvail, mv, -1, false, false, true)) > most) { most = q; pick = { move: mv, bow: true }; }
    }
    return pick;
}

/**
 * The way to the next tree for a player who can reach none in one step. The knife is cut 2 ticks before the first chop there:
 * a cut at the start of a walk of 3 steps is over too soon, and a second one costs 3 ticks more.
 * With `bow` active, cuts oak bows while walking and waiting for an oak respawn, pausing 1 tick for a ready rat hit when it saves a tick.
 */
export function planWalk(s: RatBeat, worth: readonly number[], runs: boolean, eta: readonly number[] = [], bow?: BowPlan): RatInput | undefined {
    const { near, beside } = theFarm(), speed = runs ? 2 : 1, dist = new Map<number, number>([[s.me, 0]]), from = new Map<number, number>(), queue = [s.me];
    let goal = -1, wait = 0, least = 1e9;
    for (const at of queue) {
        const steps = Math.ceil(dist.get(at)! / speed);
        if (steps < least && keepsRat(...tileOf(at))) for (const k of beside[at]!) {
            const ready = Math.max(steps, eta[k] ?? 0), cost = ready + steps * 0.01 + (FARM_TREES[k]!.oak ? 0 : LONE_TREE);
            if (worth[k]! > 0 && cost < least) { least = cost; goal = at; wait = ready; }
        }
        if (dist.get(at)! < 24) for (const n of near[at]!) if (!dist.has(n)) { dist.set(n, dist.get(at)! + 1); from.set(n, at); queue.push(n); }
    }
    const useBow = !!bow && bow.worth > 0 && bow.logs > 0;
    if (goal < 0) {
        if (!useBow) return undefined;
        return planRatBeat(s, worth, runs, 6, eta, bow);
    }
    const path: number[] = [];
    for (let k = goal; k !== s.me; k = from.get(k)!) path.unshift(k);
    const move = path.length ? path[Math.min(speed, path.length) - 1]! : undefined;
    if (!useBow) {
        return { ...(s.delay < 0 && wait <= 2 ? { knife: true } : {}), ...(move !== undefined ? { move } : {}) };
    }
    const hitNow = s.due !== NO_RAT && s.due <= 0 && next(ratStep(s.rat, s.me), s.me);
    if (s.delay === 0 && !hitNow) return { ...(move !== undefined ? { move } : {}), bow: true };
    if (s.delay < 0) {
        // Taking a ready rat hit sets delay = 0 next tick so a bow + move fires 1 tick sooner.
        if (hitNow && wait >= 2) return s.chop >= 0 ? { clear: true } : {};
        if (wait >= 2) return { ...(move !== undefined ? { move } : {}), bow: true };
        return { ...(move !== undefined ? { move } : {}), knife: true };
    }
    return move !== undefined ? { move } : {};
}
/** A normal tree falls with its first log, so an oak that is this many ticks farther is as good. */
const LONE_TREE = 2;
/** Beside the player, or one step away, is a tree that is up or back `soon`. Else planWalk finds the way. */
export function nearTree(me: number, worth: readonly number[], runs: boolean, eta: readonly number[] = [], soon = 4): boolean {
    const { near, run, beside } = theFarm();
    return [me, ...(runs ? run[me]! : near[me]!)].some(n => keepsRat(...tileOf(n)) && beside[n]!.some(k => worth[k]! > 0 && (eta[k] ?? 0) <= soon));
}

const curve = (level: number, low: number, high: number): number => Math.min(1, (Math.floor(low * (99 - level) / 98) + Math.floor(high * (level - 1) / 98) + 1) / 256);
/** The mean XP of one roll with a steel axe (woodcut.dbrow, XP rate 25). A normal tree falls with its first log, so a roll there is worth less. */
export function steelWorth(oak: boolean, level: number): number {
    if (oak) return level < 15 ? 0 : 937.5 * curve(level, 64, 200);
    return 625 * curve(level, 128, 400) * 0.85;
}
export const steelChance = (oak: boolean, level: number): number => (oak ? curve(level, 64, 200) : curve(level, 128, 400));
