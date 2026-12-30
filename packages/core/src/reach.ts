// Client-side reachability over the loaded 104x104 scene: a breadth-first search on the client's own collision
// flags, so a closed door is a wall and an open one is not. The walker uses it to click only tiles the client can
// route to, and to tell "near the goal" from "near the goal but behind a closed door".
//
// canStepLocal, canReachAdjacentTile and canReachLocal are adapted from rs2b0t
// src/bot/event/webwalk/geometry/localReach.ts (commit ae56ccc9, MIT License, Copyright (c) 2026 N64Jive).
// research/walking.md "Long-route walker: source decision" records the source decision.
import type { Tile } from './world-types';

export type FlagsAt = (lx: number, lz: number) => number | null;
export type LocalPoint = { lx: number; lz: number };

// CollisionFlag values (vendor/rs-sdk/server/webclient/src/dash3d/CollisionFlag.ts).
const F = {
    W_NW: 0x1, W_N: 0x2, W_NE: 0x4, W_E: 0x8, W_SE: 0x10, W_S: 0x20, W_SW: 0x40, W_W: 0x80,
    PL_WALK_N: 0x280102, PL_WALK_E: 0x280108, PL_WALK_S: 0x280120, PL_WALK_W: 0x280180,
    PL_WALK_NE: 0x28010e, PL_WALK_NW: 0x280183, PL_WALK_SE: 0x280138, PL_WALK_SW: 0x2801e0,
} as const;

const open = (flags: FlagsAt, lx: number, lz: number, mask: number) => { const f = flags(lx, lz); return f !== null && (f & mask) === 0; };

export function canStepLocal(flags: FlagsAt, lx: number, lz: number, dx: number, dz: number): boolean {
    const nx = lx + dx, nz = lz + dz;
    if (dx === 0 && dz === 0) return false;
    if (dx === 0 || dz === 0) {
        if (dx === -1) return open(flags, nx, nz, F.PL_WALK_E);
        if (dx === 1) return open(flags, nx, nz, F.PL_WALK_W);
        if (dz === -1) return open(flags, nx, nz, F.PL_WALK_N);
        return open(flags, nx, nz, F.PL_WALK_S);
    }
    if (dx === -1 && dz === -1) return open(flags, nx, nz, F.PL_WALK_NE) && canStepLocal(flags, lx, lz, -1, 0) && canStepLocal(flags, lx, lz, 0, -1);
    if (dx === 1 && dz === -1) return open(flags, nx, nz, F.PL_WALK_NW) && canStepLocal(flags, lx, lz, 1, 0) && canStepLocal(flags, lx, lz, 0, -1);
    if (dx === -1 && dz === 1) return open(flags, nx, nz, F.PL_WALK_SE) && canStepLocal(flags, lx, lz, -1, 0) && canStepLocal(flags, lx, lz, 0, 1);
    return open(flags, nx, nz, F.PL_WALK_SW) && canStepLocal(flags, lx, lz, 1, 0) && canStepLocal(flags, lx, lz, 0, 1);
}

const DIRS: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

// Standing on a neighbour of an unwalkable target: only a wall on the target's facing side refuses it.
function canReachAdjacentTile(flags: FlagsAt, nx: number, nz: number, dx: number, dz: number): boolean {
    const f = flags(nx, nz);
    if (f === null) return false;
    const wall = dx === -1 && dz === 0 ? F.W_E : dx === 1 && dz === 0 ? F.W_W : dx === 0 && dz === -1 ? F.W_N : dx === 0 && dz === 1 ? F.W_S
        : dx === -1 && dz === -1 ? F.W_NE | F.W_N | F.W_E : dx === 1 && dz === -1 ? F.W_NW | F.W_N | F.W_W
        : dx === -1 && dz === 1 ? F.W_SE | F.W_S | F.W_E : F.W_SW | F.W_S | F.W_W;
    return (f & wall) === 0;
}

const SCENE_SIZE = 104;
const seenStamp = new Uint32Array(SCENE_SIZE * SCENE_SIZE);
const bfsQueue = new Int32Array(SCENE_SIZE * SCENE_SIZE);
let currentStamp = 0;

/**
 * `maxSteps` is the longest walk in steps. `maxTiles` is the number of tiles that the search may look at: 400 with no step
 * limit, since the walker asks each tick. A step limit alone looks at each tile within it: 12 steps in the open are
 * up to 625 tiles, so a tile count in its place calls a goal 2 steps away out of reach.
 */
export type ReachOptions = { maxSteps?: number; maxTiles?: number; adjacentOk?: boolean };
const DEFAULT_MAX_TILES = 400;

function canReachLocalSlow(flags: FlagsAt, from: LocalPoint, to: LocalPoint, maxSteps: number, maxTiles: number, adjacentOk: boolean): boolean {
    const key = (lx: number, lz: number) => lx * 256 + lz;
    const seen = new Set<number>([key(from.lx, from.lz)]), queue: LocalPoint[] = [from];
    let expansions = 0, steps = 0, ring = 1;
    for (let head = 0; head < queue.length; head++) {
        if (head === ring) { ring = queue.length; if (++steps > maxSteps) return false; }
        const cur = queue[head]!;
        if (cur.lx === to.lx && cur.lz === to.lz) return true;
        if (adjacentOk && Math.abs(cur.lx - to.lx) + Math.abs(cur.lz - to.lz) === 1 && canReachAdjacentTile(flags, to.lx, to.lz, to.lx - cur.lx, to.lz - cur.lz)) return true;
        if (++expansions > maxTiles) return false;
        for (const [dx, dz] of DIRS) {
            const nx = cur.lx + dx, nz = cur.lz + dz;
            const k = key(nx, nz);
            if (!seen.has(k) && canStepLocal(flags, cur.lx, cur.lz, dx, dz)) { seen.add(k); queue.push({ lx: nx, lz: nz }); }
        }
    }
    return false;
}

export function canReachLocal(flags: FlagsAt, from: LocalPoint, to: LocalPoint, opts: ReachOptions = {}): boolean {
    const maxSteps = opts.maxSteps ?? Infinity, adjacentOk = opts.adjacentOk ?? false;
    const maxTiles = opts.maxTiles ?? (opts.maxSteps === undefined ? DEFAULT_MAX_TILES : Infinity);
    if (flags(from.lx, from.lz) === null) return false;
    if (from.lx < 0 || from.lx >= SCENE_SIZE || from.lz < 0 || from.lz >= SCENE_SIZE
        || to.lx < 0 || to.lx >= SCENE_SIZE || to.lz < 0 || to.lz >= SCENE_SIZE) {
        return canReachLocalSlow(flags, from, to, maxSteps, maxTiles, adjacentOk);
    }
    if (currentStamp >= 0xffff_ffff) { seenStamp.fill(0); currentStamp = 0; }
    const stamp = ++currentStamp;
    seenStamp[from.lx * SCENE_SIZE + from.lz] = stamp;
    bfsQueue[0] = (from.lx << 7) | from.lz;
    let tail = 1, expansions = 0, steps = 0, ring = 1;
    for (let head = 0; head < tail; head++) {
        // The queue holds the tiles in the order of their distance: at the end of a ring all tiles one step farther are in it.
        if (head === ring) { ring = tail; if (++steps > maxSteps) return false; }
        const packed = bfsQueue[head]!, cx = packed >> 7, cz = packed & 127;
        if (cx === to.lx && cz === to.lz) return true;
        if (adjacentOk && Math.abs(cx - to.lx) + Math.abs(cz - to.lz) === 1 && canReachAdjacentTile(flags, to.lx, to.lz, to.lx - cx, to.lz - cz)) return true;
        if (++expansions > maxTiles) return false;
        for (let d = 0; d < 8; d++) {
            const dx = DIRS[d]![0], dz = DIRS[d]![1];
            const nx = cx + dx, nz = cz + dz;
            if (nx < 0 || nx >= SCENE_SIZE || nz < 0 || nz >= SCENE_SIZE) {
                if (canStepLocal(flags, cx, cz, dx, dz)) return canReachLocalSlow(flags, from, to, maxSteps, maxTiles, adjacentOk);
                continue;
            }
            const idx = nx * SCENE_SIZE + nz;
            if (seenStamp[idx] !== stamp && canStepLocal(flags, cx, cz, dx, dz)) {
                seenStamp[idx] = stamp;
                bfsQueue[tail++] = (nx << 7) | nz;
            }
        }
    }
    return false;
}

/** A tile that a player cannot stand on: ground that blocks walking, or a loc that blocks it (a table, a diagonal wall). */
export const SQ_BLOCKED = 0x280100;

const SIZE = 104;
type SceneClient = { ensureCollision?(): void; collision?: ({ flags: Int32Array } | null)[]; minusedlevel?: number; mapBuildBaseX?: number; mapBuildBaseZ?: number };

/**
 * A step probe on the client's loaded scene: true when a player can stand on `from` and step to its neighbour `to`
 * (no blocking loc on `from`, no wall between the two tiles). A melee stand beside an NPC must pass it. Null when the
 * client exposes no collision map, a tile is outside the scene or on another level, or the tiles are not neighbours.
 */
export function clientStep(client: unknown, me: () => Tile | null): ((from: Tile, to: Tile) => boolean | null) | null {
    const c = client as SceneClient | undefined;
    if (!c || !Array.isArray(c.collision) || typeof c.mapBuildBaseX !== 'number' || typeof c.mapBuildBaseZ !== 'number') return null;
    return (from, to) => {
        const p = me();
        const dx = to.x - from.x, dz = to.z - from.z;
        if (!p || p.level !== from.level || p.level !== to.level || Math.max(Math.abs(dx), Math.abs(dz)) !== 1) return null;
        c.ensureCollision?.();
        const map = c.collision![c.minusedlevel ?? 0];
        if (!map) return null;
        const lx = from.x - c.mapBuildBaseX!, lz = from.z - c.mapBuildBaseZ!;
        const inScene = (x: number, z: number) => x >= 0 && z >= 0 && x < SIZE && z < SIZE;
        if (!inScene(lx, lz) || !inScene(lx + dx, lz + dz)) return null;
        const flags: FlagsAt = (x, z) => inScene(x, z) ? map.flags[x * SIZE + z]! : null;
        return (flags(lx, lz)! & SQ_BLOCKED) === 0 && canStepLocal(flags, lx, lz, dx, dz);
    };
}
// A reach probe on the client's loaded scene, or null when the client exposes no collision map.
// The answer is null when either tile is outside the scene or on another level.
export function clientReach(client: unknown, me: () => Tile | null): ((to: Tile, opts?: ReachOptions) => boolean | null) | null {
    const c = client as SceneClient | undefined;
    if (!c || !Array.isArray(c.collision) || typeof c.mapBuildBaseX !== 'number' || typeof c.mapBuildBaseZ !== 'number') return null;
    return (to, opts) => {
        const p = me();
        if (!p || p.level !== to.level) return null;
        c.ensureCollision?.();
        const map = c.collision![c.minusedlevel ?? 0];
        if (!map) return null;
        const bx = c.mapBuildBaseX!, bz = c.mapBuildBaseZ!;
        const inScene = (lx: number, lz: number) => lx >= 0 && lz >= 0 && lx < SIZE && lz < SIZE;
        const from = { lx: p.x - bx, lz: p.z - bz }, dest = { lx: to.x - bx, lz: to.z - bz };
        if (!inScene(from.lx, from.lz) || !inScene(dest.lx, dest.lz)) return null;
        return canReachLocal((lx, lz) => inScene(lx, lz) ? map.flags[lx * SIZE + lz]! : null, from, dest, opts);
    };
}

/**
 * The walk in steps from `from` to each tile of the client's loaded scene, from one search of at most `maxSteps` steps. The
 * answer of a tile is null when the search did not reach it. Null when the client exposes no collision map.
 */
export function clientSteps(client: unknown, from: Tile, maxSteps: number): ((to: { x: number; z: number }) => number | null) | null {
    const c = client as SceneClient | undefined;
    if (!c || !Array.isArray(c.collision) || typeof c.mapBuildBaseX !== 'number' || typeof c.mapBuildBaseZ !== 'number') return null;
    c.ensureCollision?.();
    const map = c.collision[c.minusedlevel ?? 0], bx = c.mapBuildBaseX, bz = c.mapBuildBaseZ;
    const inScene = (lx: number, lz: number) => lx >= 0 && lz >= 0 && lx < SIZE && lz < SIZE;
    if (!map || !inScene(from.x - bx, from.z - bz)) return null;
    const flags: FlagsAt = (lx, lz) => inScene(lx, lz) ? map.flags[lx * SIZE + lz]! : null;
    const steps = new Int16Array(SIZE * SIZE).fill(-1), queue = [(from.x - bx) * SIZE + from.z - bz];
    steps[queue[0]!] = 0;
    for (let head = 0; head < queue.length; head++) {
        const at = queue[head]!, lx = Math.floor(at / SIZE), lz = at % SIZE;
        if (steps[at]! >= maxSteps) break;
        for (const [dx, dz] of DIRS) {
            const to = at + dx * SIZE + dz;
            if (!inScene(lx + dx, lz + dz) || steps[to] !== -1 || !canStepLocal(flags, lx, lz, dx, dz)) continue;
            steps[to] = steps[at]! + 1;
            queue.push(to);
        }
    }
    return to => {
        const lx = to.x - bx, lz = to.z - bz, n = inScene(lx, lz) ? steps[lx * SIZE + lz]! : -1;
        return n < 0 ? null : n;
    };
}

/** True when a loc or blocking ground fills `tile` of the player's level (SQ_BLOCKED). Null with no collision map for it. */
export function clientBlocked(client: unknown, tile: Tile): boolean | null {
    const c = client as SceneClient | undefined;
    if (!c || !Array.isArray(c.collision) || typeof c.mapBuildBaseX !== 'number' || typeof c.mapBuildBaseZ !== 'number') return null;
    c.ensureCollision?.();
    const lx = tile.x - c.mapBuildBaseX, lz = tile.z - c.mapBuildBaseZ;
    if (lx < 0 || lz < 0 || lx >= SIZE || lz >= SIZE) return null;
    const flag = c.collision[c.minusedlevel ?? 0]?.flags[lx * SIZE + lz];
    return flag === undefined ? null : (flag & SQ_BLOCKED) !== 0;
}
