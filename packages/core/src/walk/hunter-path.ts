// A run past wandering NPCs that hunt only the tiles next to them, such as the Shadow spiders of the Waterfall Quest.
//
// Server rules (vendor/rs-sdk/server/engine/src/engine):
// - NPCs take their turn before players move (World.ts processNpcs, then processPlayers). A hunt sees the tile where the
//   player ended the tick before, so the tiles that a run passes in a tick do not count.
// - An NPC with no target picks a new goal in 1 of 8 ticks, up to its wander range from its spawn, and walks one tile a
//   tick (Npc.ts wanderMode, wander).
// - A player whom an NPC attacked is no goal of another NPC for 8 ticks outside a multi-combat zone (check_notcombat).

export interface Tile { x: number; z: number }
export type CanStep = (x: number, z: number, dx: number, dz: number) => boolean;
export interface PathHunter extends Tile {
    /** The step of the last tick. */
    dx?: number; dz?: number;
    /** The player is its target. */
    chasing?: boolean;
    /** The first tick from now on whose end tile it can use for an attack. */
    from?: number;
}

const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const key = (x: number, z: number): number => x * 16384 + z;
/** The ticks that the walks of the NPCs are sampled for, and the samples of each NPC. */
const AHEAD = 16, SAMPLES = 48, MAX_TICKS = 24;
/** A chase of one tile a tick: how likely the NPC is beside a player that stays in its reach. */
const CHASE = 0.6;
/** The ticks that one attack is worth. In the simulation of the falls 30 and 120 were both slower than 60. */
const HIT_TICKS = 60;

/** The tiles of an area, the end tiles of one tick of running from each, and the least ticks to the goal (tile 0). */
export interface RunField { tiles: Tile[]; index: Map<number, number>; ends: Int32Array[]; togo: Float64Array }

export function runField(goal: Tile, canStep: CanStep, inside: (x: number, z: number) => boolean): RunField {
    const index = new Map([[key(goal.x, goal.z), 0]]), tiles = [goal], steps: number[][] = [], dist = [0];
    for (let i = 0; i < tiles.length; i++) {
        const at = tiles[i]!;
        steps[i] = [];
        for (const [dx, dz] of DIRS) {
            const x = at.x + dx, z = at.z + dz;
            if (!inside(x, z) || !canStep(at.x, at.z, dx, dz)) continue;
            let j = index.get(key(x, z));
            if (j === undefined) { j = tiles.length; index.set(key(x, z), j); tiles.push({ x, z }); dist[j] = dist[i]! + 1; }
            steps[i]!.push(j);
        }
    }
    const ends = tiles.map((_, i) => Int32Array.from(new Set([i, ...steps[i]!, ...steps[i]!.flatMap(j => steps[j]!)])));
    return { tiles, index, ends, togo: Float64Array.from(dist, d => Math.ceil(d / 2)) };
}

/** A small random source, so that the same state gives the same path. */
const randomFrom = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** For each tick from now and each tile of the field, the chance that no hunter stands beside it. */
export function safeTiles(f: RunField, hunters: readonly PathHunter[], nest: Tile, range: number, canStep: CanStep, seed = 1): Float64Array[] {
    const random = randomFrom(seed), count = f.tiles.length;
    const safe = Array.from({ length: AHEAD + 1 }, () => new Float64Array(count).fill(1));
    const goal = (): Tile => ({ x: nest.x + Math.round((random() * 2 - 1) * range), z: nest.z + Math.round((random() * 2 - 1) * range) });
    for (const h of hunters) {
        const beside = Array.from({ length: AHEAD + 1 }, () => new Float64Array(count));
        for (let n = 0; n < SAMPLES; n++) {
            let { x, z } = h, to: Tile | null = null;
            if (h.dx || h.dz) for (let i = 0; i < 12 && !to; i++) {
                const g = goal();
                if (Math.sign(g.x - x) === (h.dx ?? 0) && Math.sign(g.z - z) === (h.dz ?? 0)) to = g;
            }
            for (let k = 1; k <= AHEAD; k++) {
                if (random() < 0.125) to = goal();
                if (to) {
                    const dx = Math.sign(to.x - x), dz = Math.sign(to.z - z);
                    if (!dx && !dz) to = null;
                    else if (canStep(x, z, dx, dz)) { x += dx; z += dz; }
                    else if (dx && canStep(x, z, dx, 0)) x += dx;
                    else if (dz && canStep(x, z, 0, dz)) z += dz;
                }
                if (k < (h.from ?? 0)) continue;
                for (let ax = -1; ax <= 1; ax++) for (let az = -1; az <= 1; az++) {
                    const i = f.index.get(key(x + ax, z + az));
                    if (i !== undefined) beside[k]![i]! += 1 / SAMPLES;
                }
            }
        }
        for (let k = 1; k <= AHEAD; k++) for (let i = 0; i < count; i++) {
            const t = f.tiles[i]!, chased = h.chasing && k >= (h.from ?? 0) && Math.max(Math.abs(t.x - h.x), Math.abs(t.z - h.z)) <= 1 + k;
            safe[k]![i]! *= 1 - Math.max(beside[k]![i]!, chased ? CHASE : 0);
        }
    }
    return safe;
}

/** The run to the goal of the field that costs the fewest ticks, with each attack counted as ticks: one end tile for each tick, `from` first. Null when there is none. */
export function planRun(f: RunField, from: Tile, safe: readonly Float64Array[]): Tile[] | null {
    const count = f.tiles.length, start = f.index.get(key(from.x, from.z));
    if (start === undefined) return null;
    if (start === 0) return [f.tiles[0]!];
    const came: Int32Array[] = [];
    let cost = new Float64Array(count).fill(Infinity), live = [start], best = Infinity, bestTicks = 0;
    cost[start] = 0;
    for (let k = 1; k <= MAX_TICKS && live.length; k++) {
        const next = new Float64Array(count).fill(Infinity), back = new Int32Array(count).fill(-1), now = safe[Math.min(k, safe.length - 1)]!, out: number[] = [];
        for (const i of live) for (const e of f.ends[i]!) {
            const c = cost[i]! + 1 + HIT_TICKS * (1 - now[e]!);
            if (c + f.togo[e]! >= best || c >= next[e]!) continue;
            if (next[e] === Infinity) out.push(e);
            next[e] = c;
            back[e] = i;
        }
        came.push(back);
        if (next[0]! < best) { best = next[0]!; bestTicks = k; }
        cost = next;
        live = out.filter(e => e !== 0);
    }
    if (!bestTicks) return null;
    const path = [f.tiles[0]!];
    for (let k = bestTicks, i = 0; k > 0; k--) { i = came[k - 1]![i]!; path.unshift(f.tiles[i]!); }
    return path;
}
