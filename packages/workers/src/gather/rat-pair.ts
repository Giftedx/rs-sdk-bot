// The oaks south of Falador with two rats that set the timer of the rolls. rat-oaks.ts has the rules for one rat.
//
// Server rules (code-read, vendor/rs-sdk/server/content): the tiles x <= 3007, z >= 3304 are a multi-combat zone (maps/multiway.csv), and
// npc_combat.rs2 npc_check_notcombat asks only for the zone of the monster. So two rats swing at one player there, each 4 ticks. Swings that
// are 2 ticks apart give a roll each 2 ticks. East of the zone the second rat gives up when it stands beside a player whom the first one hit
// in the last 8 ticks. A rat does not walk onto the tile of the other rat.
import { type Farm, FARM_TREES, type Gate, idOf, keepsRat, LURE_GOAL, next, OPEN_LEAVES, RAT_SWING, type RatInput, ratStep, theFarm, type Tile, tileOf } from './rat-oaks';

export const inMulti = (i: number): boolean => { const [x, z] = tileOf(i); return x <= 3007 && z >= 3304; };
export type Pair = readonly [number, number];

/** The step of both rats. The server moves the lower index first. */
export function pairStep(rats: Pair, me: number, gate: Gate = 'shut'): Pair {
    const a = ratStep(rats[0], me, gate, rats[1]);
    return [a, ratStep(rats[1], me, gate, a)];
}

/** A longer way than this is no plan: the runner then tries it with the other rat as the one that hits. */
const LURE_LONGEST = 90;
export const apart = (a: number, b: number) => { const [x, z] = tileOf(a), [u, v] = tileOf(b); return Math.max(Math.abs(x - u), Math.abs(z - v)); };
/** Outside the zone only the rat `hitter` may stand beside the player. The other one gives up when it gets there within 8 ticks of a hit. */
const lureKeeps = (rats: Pair, me: number, hitter: 0 | 1) => rats.every((r, k) => apart(r, me) <= 9 && (k === hitter || inMulti(r) || !(r === me || next(r, me))));

/** The tiles of the player, tick by tick, that bring both rats through the open gate, and with the gate shut again into the zone of the oaks. */
export function planPairLure(me: Tile, rats: Pair, gate: Gate, hitter: 0 | 1): Tile[] | undefined {
    const farm: Farm = theFarm(gate), N = farm.near.length, goal = idOf(...(gate === 'open' ? OPEN_LEAVES[0]! : LURE_GOAL));
    // The player stands still for the click that shuts the gate, so the other rat needs 3 tiles of room.
    const there = (r: number, m: number, k: 0 | 1) => (gate === 'open' ? tileOf(r)[1] >= OPEN_LEAVES[0]![1] && (k === hitter || apart(r, m) >= 3) : inMulti(r));
    const keyOf = (m: number, r: Pair) => (m * N + r[0]) * N + r[1], start = keyOf(idOf(...me), rats);
    const cost = new Map<number, number>([[start, 0]]), from = new Map<number, number>(), done = new Set<number>(), weight = 1.5;
    const guess = (r: Pair) => weight * Math.max(farm.toOaks[r[0]]!, farm.toOaks[r[1]]!) + 0.5 * Math.min(farm.toOaks[r[0]]!, farm.toOaks[r[1]]!), buckets: number[][] = [];
    (buckets[Math.round(guess(rats))] ??= []).push(start);
    for (let p = 0; p < buckets.length; p++) for (let bucket = buckets[p]; bucket?.length;) {
        const key = bucket.pop()!;
        if (done.has(key)) continue;
        done.add(key);
        if (done.size > 60_000) return undefined;
        const b = key % N, a = Math.floor(key / N) % N, m = Math.floor(key / N / N), spent = cost.get(key)!;
        if (m === goal && there(a, m, 0) && there(b, m, 1)) {
            const path: Tile[] = [];
            for (let k: number | undefined = key; k !== undefined; k = from.get(k)) path.unshift(tileOf(Math.floor(k / N / N)));
            return path;
        }
        if (spent >= LURE_LONGEST) continue;
        const moved = pairStep([a, b], m, gate);
        for (const n of farm.run[m]!) {
            if (!keepsRat(...tileOf(n)) || !lureKeeps(moved, n, hitter)) continue;
            const k = keyOf(n, moved);
            if ((cost.get(k) ?? 1e9) <= spent + 1) continue;
            cost.set(k, spent + 1);
            from.set(k, key);
            done.delete(k);
            (buckets[Math.max(p, Math.round(spent + 1 + guess(moved)))] ??= []).push(k);
        }
    }
    return undefined;
}

/** As RatBeat of rat-oaks.ts, with a tile and a swing for each rat. A `due` of NO_SWING is a rat that does not fight. */
export interface PairBeat { readonly me: number; readonly rats: Pair; readonly due: readonly [number, number]; readonly delay: number; readonly chop: number }
export const NO_SWING = 99;
export function pairTick(s: PairBeat, i: RatInput): PairBeat & { roll: boolean; hits: readonly [boolean, boolean] } {
    const rats = pairStep(s.rats, s.me), swings = (k: 0 | 1) => s.due[k] <= 0 && next(rats[k], s.me) && inMulti(rats[k]);
    const hits = [swings(0), swings(1)] as const, hit = hits[0] || hits[1];
    let chop = i.clear || i.move !== undefined ? -1 : i.click ?? s.chop, delay = i.knife && s.delay < 0 ? 2 : s.delay;
    if (hit && chop < 0 && i.move === undefined && delay < 0) delay = 1;
    const roll = chop >= 0 && delay === 0;
    if (chop >= 0 && delay < 0) delay = 3;
    const due = (k: 0 | 1) => (s.due[k] === NO_SWING ? NO_SWING : hits[k] ? RAT_SWING - 1 : Math.max(0, s.due[k] - 1));
    return { me: i.move ?? s.me, rats, due: [due(0), due(1)], delay: Math.max(-1, delay - 1), chop, roll, hits };
}

const GAPS = 3, DUES = 4, WAITS = 5, DECAY = 0.985;
const phaseAt = (ga: number, da: number, gb: number, db: number, delay: number, chop: number) =>
    ((((Math.min(GAPS - 1, ga) * DUES + Math.min(DUES - 1, da)) * GAPS + Math.min(GAPS - 1, gb)) * DUES + Math.min(DUES - 1, db)) * WAITS + Math.min(WAITS - 2, delay) + 1) * 2 + chop;
let phases: Float64Array | undefined;
/** The rolls that a phase of the beat is worth above the worst one, beside a tree that never falls. A gap is the steps of a rat to the player. */
export function pairPhases(): Float64Array {
    if (phases) return phases;
    let v = new Float64Array(GAPS * DUES * GAPS * DUES * WAITS * 2);
    for (let round = 0; round < 500; round++) {
        const to = new Float64Array(v.length);
        for (let ga = 0; ga < GAPS; ga++) for (let da = 0; da < DUES; da++) for (let gb = 0; gb < GAPS; gb++) for (let db = 0; db < DUES; db++) {
            const near = (g: number) => Math.max(0, g - 1), hitA = ga <= 1 && da === 0, hitB = gb <= 1 && db === 0;
            const na = hitA ? RAT_SWING - 1 : Math.max(0, da - 1), nb = hitB ? RAT_SWING - 1 : Math.max(0, db - 1);
            for (let delay = -1; delay < WAITS - 1; delay++) for (let chop = 0; chop < 2; chop++) {
                let top = 0;
                const play = (on: boolean, wait: number, step: number) => {
                    let d = wait;
                    if ((hitA || hitB) && !on && !step && d < 0) d = 1;
                    const roll = on && d === 0 ? 1 : 0;
                    if (on && d < 0) d = 3;
                    top = Math.max(top, roll + DECAY * v[phaseAt(near(ga) + step, na, near(gb) + step, nb, Math.max(-1, d - 1), on ? 1 : 0)]!);
                };
                for (const wait of delay < 0 ? [delay, 2] : [delay]) { play(true, wait, 0); play(false, wait, 0); play(false, wait, 1); }
                to[phaseAt(ga, da, gb, db, delay, chop)] = top;
            }
        }
        v = to;
    }
    const low = Math.min(...v);
    return phases = v.map(q => q - low);
}

/** The input that gives the most XP in the next `depth` ticks and leaves the best phase. `worth` is as in planRatBeat. */
export function planPairBeat(s: PairBeat, worth: readonly number[], runs: boolean, depth = 8): RatInput {
    const phase = pairPhases(), { near, run, beside } = theFarm(), N = near.length, top = Math.max(1, ...worth), T = FARM_TREES.length + 1;
    const best = (i: number): number => beside[i]!.reduce((b, k) => (worth[k]! > (b < 0 ? 0 : worth[b]!) ? k : b), -1);
    const memo: Map<number, number>[] = Array.from({ length: depth }, () => new Map()), moves = new Map<number, number[]>();
    const movesOf = (i: number): number[] => {
        let to = moves.get(i);
        if (!to) moves.set(i, to = (runs ? run[i]! : near[i]!).filter(n => n !== i && best(n) >= 0 && inMulti(n)));
        return to;
    };
    const options = (b: PairBeat): RatInput[] => {
        const out: RatInput[] = [{}], at = best(b.me), late = b.delay < 0;
        if (b.chop >= 0) out.push({ clear: true });
        if (at >= 0 && b.chop !== at) out.push({ click: at });
        if (late) out.push(at >= 0 ? { knife: true, click: at } : { knife: true });
        for (const move of movesOf(b.me)) { out.push({ move }); if (late) out.push({ move, knife: true }); }
        return out;
    };
    const value = (b: PairBeat, d: number): number => {
        if (d >= depth) {
            const at = best(b.me);
            if (at < 0) return -0.4 * top;
            const gaps = [0, 0];
            for (let r = b.rats, i = 0; i < GAPS - 1; i++, r = pairStep(r, b.me)) for (const k of [0, 1] as const) if (gaps[k] === i && !next(r[k], b.me)) gaps[k]!++;
            return worth[at]! * phase[phaseAt(b.due[0] === NO_SWING ? 2 : gaps[0]!, b.due[0], b.due[1] === NO_SWING ? 2 : gaps[1]!, b.due[1], b.delay, b.chop >= 0 ? 1 : 0)]!;
        }
        const key = (((((b.me * N + b.rats[0]) * N + b.rats[1]) * 5 + Math.min(4, b.due[0])) * 5 + Math.min(4, b.due[1])) * 6 + b.delay + 1) * T + b.chop + 1, old = memo[d]!.get(key);
        if (old !== undefined) return old;
        let v = -1e9;
        for (const o of options(b)) v = Math.max(v, gain(b, o, d));
        memo[d]!.set(key, v);
        return v;
    };
    const gain = (b: PairBeat, o: RatInput, d: number): number => {
        const n = pairTick(b, o), cost = o.move === undefined ? 0 : near[b.me]!.includes(o.move) ? top * 0.004 : top * 0.012;
        return (n.roll ? worth[n.chop]! * (1 - d * 0.004) : 0) - cost + value(n, d + 1);
    };
    let pick: RatInput = {}, most = -1e9;
    for (const o of options(s)) { const v = gain(s, o, 0); if (v > most) { most = v; pick = o; } }
    return pick;
}
