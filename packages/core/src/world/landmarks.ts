import { DIRECT_COLLISION_MASKS, fillCollisionBox, type DirectCollisionGrid } from '../wasm-grid';
import type { Tile } from '../world-types';

// Walk distances from a few landmark tiles over the whole mainland, for a lower bound that sees walls (landmark A*,
// "ALT": Goldberg and Harrelson 2005). For walk moves that are the same both ways, |d(L, a) - d(L, b)| <= walk(a, b).
// The floods read the grid with every door open (vendor/rs-sdk/sdk/pathfinding.ts removes door walls at load) and no
// danger ground closed, so an account's shut doors and danger ground only make its walks longer than the bound.
// On the level 0 mainland the flood from a landmark and the flood toward it give the same distance on each of the
// 381,474 tiles both reach. Straight-line bounds ignore walls: from the Crafting Guild field (2909,3287) to the Seers
// bank (2727,3492) the straight-line bound is 202 tiles and the walk 518 tiles (around White Wolf Mountain); 8
// landmarks bound it at 497. A search then measures the walks near the real path, not most of the map. The 8 floods
// take about 0.3 s and keep 17 MB (1,059 x 1,022 tiles).

export type Landmarks = {
    level: number;
    x0: number;
    z0: number;
    sx: number;
    sz: number;
    // One array per landmark, index (x - x0) * sz + (z - z0): the walk distance + 1, or 0 for a tile the flood did not reach.
    dists: Uint16Array[];
};

// can(x, z, dx, dz): one walk step from (x, z) to (x + dx, z + dz) on `level` is open.
export type StepTest = (x: number, z: number, dx: number, dz: number) => boolean;

export const LANDMARK_COUNT = 8;
// The level 0 mainland and the Wilderness, with a margin: a flood that steps out of this box is not exact, and then
// no landmarks are built.
export const MAINLAND_BOX = { level: 0, x0: 2176, z0: 2624, sx: 1408, sz: 1408 } as const;
export const LUMBRIDGE: Tile = { x: 3222, z: 3218, level: 0 };

// A breadth-first flood away from (lx, lz) inside the box. Returns null when an open step leaves the box.
function floodBox(can: StepTest, box: { x0: number; z0: number; sx: number; sz: number }, lx: number, lz: number, d: Uint16Array, q: Int32Array): number | null {
    const { x0, z0, sx, sz } = box;
    d.fill(0);
    const s = (lx - x0) * sz + (lz - z0);
    d[s] = 1;
    q[0] = s;
    let head = 0, tail = 1;
    while (head < tail) {
        const i = q[head++]!, rx = (i / sz) | 0, rz = i - rx * sz, x = x0 + rx, z = z0 + rz, nd = d[i]! + 1;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            if (!dx && !dz) continue;
            const nrx = rx + dx, nrz = rz + dz;
            if (nrx < 0 || nrz < 0 || nrx >= sx || nrz >= sz) {
                if (can(x, z, dx, dz)) return null;
                continue;
            }
            const j = nrx * sz + nrz;
            if (d[j] || !can(x, z, dx, dz)) continue;
            d[j] = nd;
            q[tail++] = j;
        }
    }
    return tail;
}

const { BLOCK_WEST, BLOCK_EAST, BLOCK_SOUTH, BLOCK_NORTH, BLOCK_SOUTH_WEST, BLOCK_SOUTH_EAST, BLOCK_NORTH_WEST, BLOCK_NORTH_EAST } = DIRECT_COLLISION_MASKS;

function cropDist(d: Uint16Array, sz: number, minX: number, minZ: number, csx: number, csz: number): Uint16Array {
    const out = new Uint16Array(csx * csz);
    for (let rx = 0; rx < csx; rx++) out.set(d.subarray((rx + minX) * sz + minZ, (rx + minX) * sz + minZ + csz), rx * csz);
    return out;
}

// Floods from `seed`, then from the tile farthest from every landmark so far, `count` times. The arrays are cut to the
// box of the tiles the seed reaches. Null when the seed is outside the box or blocked, or a flood leaves the box.
export function buildLandmarks(can: StepTest, box: { level: number; x0: number; z0: number; sx: number; sz: number }, seed: Tile, count = LANDMARK_COUNT): Landmarks | null {
    const { x0, z0, sx, sz } = box;
    if (count < 1 || seed.level !== box.level || seed.x < x0 || seed.z < z0 || seed.x >= x0 + sx || seed.z >= z0 + sz) return null;
    const n = sx * sz, q = new Int32Array(n), nearest = new Uint16Array(n), dists: Uint16Array[] = [];
    const d = new Uint16Array(n);
    let lx = seed.x, lz = seed.z;
    let minX = sx, maxX = -1, minZ = sz, maxZ = -1, csx = 0, csz = 0;
    for (let k = 0; k < count; k++) {
        const reached = floodBox(can, box, lx, lz, d, q);
        if (reached === null) return null;
        if (k === 0) {
            if (reached < 2) return null;
            for (let t = 0; t < reached; t++) {
                const i = q[t]!, rx = (i / sz) | 0, rz = i - rx * sz;
                if (rx < minX) minX = rx;
                if (rx > maxX) maxX = rx;
                if (rz < minZ) minZ = rz;
                if (rz > maxZ) maxZ = rz;
            }
            csx = maxX - minX + 1;
            csz = maxZ - minZ + 1;
        }
        dists.push(cropDist(d, sz, minX, minZ, csx, csz));
        if (k + 1 >= count) break;
        // The next landmark: the reached tile whose nearest landmark is farthest away (ties broken by smallest index).
        let far = -1, farD = 0;
        for (let t = 0; t < reached; t++) {
            const i = q[t]!, v = d[i]!;
            const prev = nearest[i]!;
            const m = k === 0 || v < prev ? v : prev;
            nearest[i] = m;
            if (m > farD || (m > 0 && m === farD && i < far)) { farD = m; far = i; }
        }
        if (farD <= 1) break;
        lx = x0 + ((far / sz) | 0);
        lz = z0 + (far % sz);
    }
    return { level: box.level, x0: x0 + minX, z0: z0 + minZ, sx: csx, sz: csz, dists };
}

// Fast bit-exact landmark builder reading rsmod's WASM CollisionFlagMap once via fillCollisionBox, caching each
// reachable tile's 8-direction open-edge bitmask in flood 0, and running floods 1..count-1 directly in the cropped
// [minX..maxX] x [minZ..maxZ] component (since every edge out of flood 0's reachable set stays inside it).
export function buildLandmarksDirect(
    direct: DirectCollisionGrid,
    box: { level: number; x0: number; z0: number; sx: number; sz: number },
    seed: Tile,
    count = LANDMARK_COUNT,
): Landmarks | null {
    const { x0, z0, sx, sz } = box;
    if (count < 1 || seed.level !== box.level || seed.x < x0 || seed.z < z0 || seed.x >= x0 + sx || seed.z >= z0 + sz) return null;
    const side = (sx > sz ? sx : sz) + 2;
    const flags = new Int32Array(side * side);
    fillCollisionBox(direct, box.level, x0 - 1, z0 - 1, side, flags);

    const n = sx * sz;
    const q = new Int32Array(n);
    const edges = new Uint8Array(n);
    const first = new Uint16Array(n);
    const stepW0 = -sz, stepE0 = sz, stepSW0 = -sz - 1, stepSE0 = sz - 1, stepNW0 = -sz + 1, stepNE0 = sz + 1;

    const s0 = (seed.x - x0) * sz + (seed.z - z0);
    first[s0] = 1;
    q[0] = s0;
    let head = 0, tail = 1;
    let minX = sx, maxX = -1, minZ = sz, maxZ = -1;

    while (head < tail) {
        const i = q[head++]!;
        const rx = (i / sz) | 0, rz = i - rx * sz;
        if (rx < minX) minX = rx;
        if (rx > maxX) maxX = rx;
        if (rz < minZ) minZ = rz;
        if (rz > maxZ) maxZ = rz;
        const f = (rx + 1) * side + (rz + 1);
        const canW = (flags[f - side]! & BLOCK_WEST) === 0;
        const canE = (flags[f + side]! & BLOCK_EAST) === 0;
        const canS = (flags[f - 1]! & BLOCK_SOUTH) === 0;
        const canN = (flags[f + 1]! & BLOCK_NORTH) === 0;
        if ((rx === 0 && canW) || (rx === sx - 1 && canE) || (rz === 0 && canS) || (rz === sz - 1 && canN)) return null;
        let m = 0;
        const nd = first[i]! + 1;
        if (canW) {
            m |= 1;
            const j = i + stepW0;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canE) {
            m |= 2;
            const j = i + stepE0;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canS) {
            m |= 4;
            const j = i - 1;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canN) {
            m |= 8;
            const j = i + 1;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canW && canS && (flags[f - side - 1]! & BLOCK_SOUTH_WEST) === 0) {
            m |= 16;
            const j = i + stepSW0;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canE && canS && (flags[f + side - 1]! & BLOCK_SOUTH_EAST) === 0) {
            m |= 32;
            const j = i + stepSE0;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canW && canN && (flags[f - side + 1]! & BLOCK_NORTH_WEST) === 0) {
            m |= 64;
            const j = i + stepNW0;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        if (canE && canN && (flags[f + side + 1]! & BLOCK_NORTH_EAST) === 0) {
            m |= 128;
            const j = i + stepNE0;
            if (!first[j]) { first[j] = nd; q[tail++] = j; }
        }
        edges[i] = m;
    }
    if (tail < 2) return null;

    const csx = maxX - minX + 1, csz = maxZ - minZ + 1, cn = csx * csz;
    const dist0 = cropDist(first, sz, minX, minZ, csx, csz);
    const dists: Uint16Array[] = [dist0];
    if (count === 1) return { level: box.level, x0: x0 + minX, z0: z0 + minZ, sx: csx, sz: csz, dists };

    // Find the farthest tile from flood 0 (tie-broken by smallest index, preserving lexicographic (rx, rz) order).
    let far0 = -1, farD0 = 0;
    for (let t = 0; t < tail; t++) {
        const i = q[t]!, v = first[i]!;
        if (v > farD0 || (v === farD0 && i < far0)) { farD0 = v; far0 = i; }
    }
    if (farD0 <= 1) return { level: box.level, x0: x0 + minX, z0: z0 + minZ, sx: csx, sz: csz, dists };

    const cEdges = new Uint8Array(cn);
    for (let rx = 0; rx < csx; rx++) {
        cEdges.set(edges.subarray((rx + minX) * sz + minZ, (rx + minX) * sz + minZ + csz), rx * csz);
    }
    const nearest = new Uint16Array(dist0);
    const stepW = -csz, stepE = csz, stepSW = -csz - 1, stepSE = csz - 1, stepNW = -csz + 1, stepNE = csz + 1;
    let startC = (((far0 / sz) | 0) - minX) * csz + ((far0 % sz) - minZ);

    for (let k = 1; k < count; k++) {
        const d = new Uint16Array(cn);
        d[startC] = 1;
        q[0] = startC;
        head = 0;
        tail = 1;
        while (head < tail) {
            const ci = q[head++]!;
            const m = cEdges[ci]!;
            const nd = d[ci]! + 1;
            if (m & 1) { const j = ci + stepW; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 2) { const j = ci + stepE; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 4) { const j = ci - 1; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 8) { const j = ci + 1; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 16) { const j = ci + stepSW; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 32) { const j = ci + stepSE; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 64) { const j = ci + stepNW; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
            if (m & 128) { const j = ci + stepNE; if (!d[j]) { d[j] = nd; q[tail++] = j; } }
        }
        dists.push(d);
        if (k + 1 >= count) break;
        let far = -1, farD = 0;
        for (let t = 0; t < tail; t++) {
            const ci = q[t]!, v = d[ci]!;
            const prev = nearest[ci]!;
            const m = v < prev ? v : prev;
            nearest[ci] = m;
            if (m > farD || (m > 0 && m === farD && ci < far)) { farD = m; far = ci; }
        }
        if (farD <= 1) break;
        startC = far;
    }
    return { level: box.level, x0: x0 + minX, z0: z0 + minZ, sx: csx, sz: csz, dists };
}

// The walk distance + 1 from landmark k to the tile, or 0 when it is unknown.
export function landmarkValue(lm: Landmarks, k: number, x: number, z: number, level: number): number {
    if (level !== lm.level) return 0;
    const rx = x - lm.x0, rz = z - lm.z0;
    if (rx < 0 || rz < 0 || rx >= lm.sx || rz >= lm.sz) return 0;
    return lm.dists[k]![rx * lm.sz + rz]!;
}

export const NO_RANGE = 0xffff;

// The least and greatest landmark distance + 1 of the reached tiles within `tol` (Chebyshev) of the tile, written at
// `at` of lo and hi. lo = NO_RANGE when no tile of the box is reached.
export function landmarkRange(lm: Landmarks, k: number, t: Tile, tol: number, lo: Uint16Array, hi: Uint16Array, at: number): void {
    let l = NO_RANGE, h = 0;
    if (t.level === lm.level) {
        const d = lm.dists[k]!;
        const xa = Math.max(0, t.x - tol - lm.x0), xb = Math.min(lm.sx - 1, t.x + tol - lm.x0);
        const za = Math.max(0, t.z - tol - lm.z0), zb = Math.min(lm.sz - 1, t.z + tol - lm.z0);
        for (let rx = xa; rx <= xb; rx++) for (let rz = za; rz <= zb; rz++) {
            const v = d[rx * lm.sz + rz]!;
            if (!v) continue;
            if (v < l) l = v;
            if (v > h) h = v;
        }
    }
    lo[at] = l;
    hi[at] = h;
}

// A lower bound on the walk from a tile with landmark values `point` (0 unknown) to any reached tile of a box with
// ranges lo/hi: for each landmark, max(point - hi, lo - point). Arrays hold one value per landmark at stride `n`.
export function landmarkBound(point: Uint16Array, pAt: number, pN: number, lo: Uint16Array, hi: Uint16Array, rAt: number, rN: number, count: number): number {
    let best = 0;
    for (let k = 0; k < count; k++) {
        const p = point[k * pN + pAt]!;
        if (!p) continue;
        const l = lo[k * rN + rAt]!;
        if (l === NO_RANGE) continue;
        const h = hi[k * rN + rAt]!;
        const v = p > h ? p - h : l > p ? l - p : 0;
        if (v > best) best = v;
    }
    return best;
}
