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
    const { flags } = theFarm(gate), [x, z] = tileOf(rat), [a, b] = tileOf(me), dx = x - a, dz = z - b;
    if (Math.abs(dx) + Math.abs(dz) <= 1) return rat;
    const sum = dx + dz, diff = dx - dz;
    let wx = a, wz = b;
    if (diff < 0 && sum < 0) wx--; else if (sum >= 0 && diff <= 0) wz++; else if (diff > 0 && sum > 0) wx++; else wz--;
    const sx = Math.sign(wx - x), sz = Math.sign(wz - z), free = (dx: number, dz: number) => !busy?.has(idOf(x + dx, z + dz));
    if (sx && sz && free(sx, sz) && free(sx, 0) && free(0, sz) && canStep(flags, x, z, sx, sz)) return idOf(x + sx, z + sz);
    if (sx && free(sx, 0) && canStep(flags, x, z, sx, 0)) return idOf(x + sx, z);
    if (sz && free(0, sz) && canStep(flags, x, z, 0, sz)) return idOf(x, z + sz);
    return rat;
}

const next = (rat: number, me: number): boolean => { const [x, z] = tileOf(rat), [a, b] = tileOf(me); return Math.abs(x - a) + Math.abs(z - b) === 1; };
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
        const moved = ratStep(r, m, gate, spent < BUSY_STEPS ? busy : undefined), [rx, rz] = tileOf(moved);
        for (const n of runs ? run[m]! : [m, ...near[m]!]) {
            const [x, z] = tileOf(n);
            if (!keepsRat(x, z) || Math.max(Math.abs(rx - x), Math.abs(rz - z)) > 9) continue;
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

/** `delay` is %action_delay minus the tick to play, below 0 when it passed. `due` is the ticks until the rat can swing. */
export interface RatBeat { readonly me: number; readonly rat: number; readonly due: number; readonly delay: number; readonly chop: number }
export interface RatInput { readonly knife?: boolean; readonly click?: number; readonly clear?: boolean; readonly move?: number }
export const NO_RAT = 99;

/** The rat had to step or to swing in the last tick and did neither: another animal stands in its way, so no hit comes. */
export function ratHeld(was: RatBeat, now: { readonly me: number; readonly rat: number; readonly hit: boolean }): boolean {
    if (was.due === NO_RAT || now.hit || now.rat !== was.rat) return false;
    const step = ratStep(was.rat, was.me);
    return step !== was.rat || (was.due <= 0 && next(step, was.me));
}

/** Play one tick as the server does: the input, the rat, the hit, then the step or the roll of the player. */
export function ratTick(s: RatBeat, i: RatInput): RatBeat & { roll: boolean; hit: boolean } {
    const known = s.due !== NO_RAT, rat = known ? ratStep(s.rat, s.me) : s.rat, hit = known && s.due <= 0 && next(rat, s.me);
    return { me: i.move ?? s.me, rat, due: known ? (hit ? RAT_SWING - 1 : Math.max(0, s.due - 1)) : NO_RAT, ...timerTick(s, i, hit), hit };
}

/** The timer of the rolls (woodcut.rs2, cut_logs.rs2, auto_retaliate.rs2). A chop that finds the timer in the past sets it 3 ticks ahead. */
function timerTick(s: { readonly delay: number; readonly chop: number }, i: RatInput, hit: boolean): { delay: number; chop: number; roll: boolean } {
    const chop = i.clear || i.move !== undefined ? -1 : i.click ?? s.chop;
    let delay = i.knife && s.delay < 0 ? 2 : s.delay;
    if (hit && chop < 0 && i.move === undefined && delay < 0) delay = 1;
    const roll = chop >= 0 && delay === 0;
    if (chop >= 0 && delay < 0) delay = 3;
    return { delay: Math.max(-1, delay - 1), chop, roll };
}

/**
 * One way in which the last ticks can have gone. On the live server a few ticks of clicks arrive one tick late (docs/script-contract.md).
 * `held` is the input that has not arrived, `fresh` a click whose first message has not come, `p` the chance of this way.
 */
export interface Guess { readonly delay: number; readonly chop: number; readonly fresh: boolean; readonly held?: RatInput; readonly p: number }
export interface Seen { readonly me: number; readonly hit: boolean; readonly swing: boolean; readonly log: boolean; readonly up: readonly boolean[] }
export const LATE_SHARE = 0.008;
export const firstGuess = (): Guess[] => [{ delay: -1, chop: -1, fresh: false, p: 1 }];
const empty = (i: RatInput): boolean => !i.knife && !i.clear && i.click === undefined && i.move === undefined;
function join(a: RatInput | undefined, b: RatInput): RatInput {
    if (!a) return b;
    const last = b.click !== undefined || b.move !== undefined || b.clear ? b : a;
    return { ...(a.knife || b.knife ? { knife: true } : {}), ...(last.click === undefined ? {} : { click: last.click }), ...(last.move === undefined ? {} : { move: last.move }), ...(last.clear ? { clear: true } : {}) };
}
/** The ways that fit what the server showed after one tick, the best first, each with the roll that it holds. `chance` is the chance of a log at each tree. */
export function follow(guesses: readonly Guess[], from: number, sent: RatInput, seen: Seen, chance: readonly number[]): (Guess & { roll: number })[] {
    const out = new Map<string, Guess & { roll: number }>();
    const add = (g: Guess, i: RatInput, p: number, held?: RatInput) => {
        const n = timerTick(g, i, seen.hit), fresh = n.chop >= 0 && (i.click !== undefined || g.fresh);
        // attempt_cut_tree: a chop that finds the timer in the past comes back in the next tick, and only then swings.
        const swing = fresh && !(g.delay < 0 && !i.knife), roll = n.roll ? n.chop : -1;
        let fit = p * ((i.move ?? from) === seen.me ? 1 : 1e-3) * (swing === seen.swing ? 1 : 0.02);
        fit *= roll >= 0 ? (seen.log ? chance[roll]! : 1 - chance[roll]!) : seen.log ? 1e-5 : 1;
        const chop = n.chop >= 0 && !seen.up[n.chop] ? -1 : n.chop, next = { delay: n.delay, chop, fresh: fresh && !swing && chop >= 0, ...(held ? { held } : {}), p: fit, roll };
        const key = JSON.stringify([next.delay, chop, next.fresh, held]), old = out.get(key);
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

/** The input that gives the most XP in the next `depth` ticks and leaves the best phase of the beat. `worth` is the mean XP of a roll at each tree of FARM_TREES, 0 when it is down. `eta` is the ticks until a fallen tree is back. */
export function planRatBeat(s: RatBeat, worth: readonly number[], runs: boolean, depth = 8, eta: readonly number[] = []): RatInput {
    const phase = phaseWorth(runs), { near, run, beside } = theFarm(), top = Math.max(1, ...worth), T = FARM_TREES.length + 1;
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

/**
 * The way to the next tree for a player who can reach none in one step. The knife is cut 2 ticks before the first chop there:
 * a cut at the start of a walk of 3 steps is over too soon, and a second one costs 3 ticks more.
 */
export function planWalk(s: RatBeat, worth: readonly number[], runs: boolean, eta: readonly number[] = []): RatInput | undefined {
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
    if (goal < 0) return undefined;
    const path: number[] = [];
    for (let k = goal; k !== s.me; k = from.get(k)!) path.unshift(k);
    return { ...(s.delay < 0 && wait <= 2 ? { knife: true } : {}), ...(path.length ? { move: path[Math.min(speed, path.length) - 1]! } : {}) };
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
