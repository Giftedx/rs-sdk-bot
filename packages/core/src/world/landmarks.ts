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

// Floods from `seed`, then from the tile farthest from every landmark so far, `count` times. The arrays are cut to the
// box of the tiles the seed reaches. Null when the seed is outside the box or blocked, or a flood leaves the box.
export function buildLandmarks(can: StepTest, box: { level: number; x0: number; z0: number; sx: number; sz: number }, seed: Tile, count = LANDMARK_COUNT): Landmarks | null {
    const { x0, z0, sx, sz } = box;
    if (seed.level !== box.level || seed.x < x0 || seed.z < z0 || seed.x >= x0 + sx || seed.z >= z0 + sz) return null;
    const n = sx * sz, q = new Int32Array(n), full: Uint16Array[] = [];
    const nearest = new Uint16Array(n);
    let lx = seed.x, lz = seed.z;
    for (let k = 0; k < count; k++) {
        const d = new Uint16Array(n);
        const reached = floodBox(can, box, lx, lz, d, q);
        if (reached === null) return null;
        if (k === 0 && reached < 2) return null;
        full.push(d);
        // The next landmark: the reached tile whose nearest landmark is farthest away.
        let far = -1, farD = 0;
        for (let i = 0; i < n; i++) {
            const v = d[i]!;
            if (!v) continue;
            const m = k === 0 || v < nearest[i]! ? v : nearest[i]!;
            nearest[i] = m;
            if (m > farD) { farD = m; far = i; }
        }
        if (farD <= 1) break;
        lx = x0 + ((far / sz) | 0);
        lz = z0 + (far % sz);
    }
    let minX = sx, maxX = -1, minZ = sz, maxZ = -1;
    const first = full[0]!;
    for (let i = 0; i < n; i++) {
        if (!first[i]) continue;
        const rx = (i / sz) | 0, rz = i - rx * sz;
        if (rx < minX) minX = rx;
        if (rx > maxX) maxX = rx;
        if (rz < minZ) minZ = rz;
        if (rz > maxZ) maxZ = rz;
    }
    const csx = maxX - minX + 1, csz = maxZ - minZ + 1;
    const dists = full.map(d => {
        const out = new Uint16Array(csx * csz);
        for (let rx = 0; rx < csx; rx++) out.set(d.subarray((rx + minX) * sz + minZ, (rx + minX) * sz + minZ + csz), rx * csz);
        return out;
    });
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
