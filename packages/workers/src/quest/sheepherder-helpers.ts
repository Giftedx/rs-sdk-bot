export interface TileCoord {
    x: number;
    z: number;
}

export interface SheepCandidate {
    index: number;
    x: number;
    z: number;
    distance?: number;
}

export type CanStepFn = (x: number, z: number, dx: number, dz: number) => boolean;
export type IsOpenFn = (x: number, z: number) => boolean;

export const CARDINAL_DIRS: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const SHEEP_BATCH_ORDER: readonly number[] = [3, 2, 1, 4];

export const inPen = (x: number, z: number): boolean => x >= 2595 && x <= 2609 && z >= 3351 && z <= 3364;
export const inGateZone = (x: number, z: number): boolean => x >= 2592 && x <= 2594 && z >= 3360 && z <= 3363;
export const tileKey = (x: number, z: number): number => x * 10000 + z;

const cheb = (a: TileCoord, b: TileCoord): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/**
 * Compute the shortest cardinal push path for a diseased sheep into the pen gate zone.
 */
export function computePushPath(
    sx: number,
    sz: number,
    can: CanStepFn,
    open: IsOpenFn,
    occ: ReadonlySet<number>,
    strict = true,
): TileCoord[] | null {
    const startKey = tileKey(sx, sz);
    const prev = new Map<number, TileCoord | null>([[startKey, null]]);
    const queue: TileCoord[] = [{ x: sx, z: sz }];
    let head = 0;

    while (head < queue.length) {
        const cur = queue[head++]!;
        if (inGateZone(cur.x, cur.z)) {
            const path: TileCoord[] = [];
            let step: TileCoord | null = cur;
            while (step) {
                path.push(step);
                step = prev.get(tileKey(step.x, step.z)) ?? null;
            }
            return path.reverse();
        }
        for (const [dx, dz] of CARDINAL_DIRS) {
            const nx = cur.x + dx;
            const nz = cur.z + dz;
            const bx = cur.x - dx;
            const bz = cur.z - dz;
            const nk = tileKey(nx, nz);
            if (prev.has(nk) || inPen(nx, nz) || inPen(bx, bz)) continue;
            if (!can(cur.x, cur.z, dx, dz) || !can(bx, bz, dx, dz)) continue;
            if (strict && (!open(bx, bz) || !open(nx, nz))) continue;
            if (occ.has(nk) || occ.has(tileKey(bx, bz))) continue;
            prev.set(nk, cur);
            queue.push({ x: nx, z: nz });
        }
    }
    return null;
}

/**
 * Pick the unbanned sheep copy with the shortest valid push path (tie-breaking on player distance).
 */
export function selectBestSheepCopy<T extends SheepCandidate>(
    copies: readonly T[],
    playerPos: TileCoord,
    can: CanStepFn,
    open: IsOpenFn,
    occ: ReadonlySet<number>,
    banned: ReadonlySet<number>,
): { copy: T; path: TileCoord[] } | null {
    const emptyOcc = new Set<number>();
    let best: { copy: T; path: TileCoord[] } | null = null;
    for (const copy of copies) {
        if (banned.has(copy.index)) continue;
        const selfKey = tileKey(copy.x, copy.z);
        let filteredOcc = occ;
        if (occ.has(selfKey)) {
            const nextOcc = new Set(occ);
            nextOcc.delete(selfKey);
            filteredOcc = nextOcc;
        }
        const path =
            computePushPath(copy.x, copy.z, can, open, filteredOcc, true) ??
            computePushPath(copy.x, copy.z, can, open, emptyOcc, true);
        if (!path) continue;
        if (
            !best ||
            path.length < best.path.length ||
            (path.length === best.path.length && cheb(copy, playerPos) < cheb(best.copy, playerPos))
        ) {
            best = { copy, path };
        }
    }
    return best;
}

/**
 * Derive the current prod push tile and the immediate lookahead next-step tile from a push path.
 */
export function planHerdingStep(path: readonly TileCoord[]): {
    s0: TileCoord;
    s1: TileCoord;
    pushTile: TileCoord;
    nextPushTile: TileCoord;
} {
    if (path.length < 2) {
        throw new Error(`planHerdingStep requires path length >= 2 (got ${path.length})`);
    }
    const s0 = path[0]!;
    const s1 = path[1]!;
    const d1x = s1.x - s0.x;
    const d1z = s1.z - s0.z;
    const pushTile: TileCoord = { x: s0.x - d1x, z: s0.z - d1z };
    if (path.length >= 3) {
        const s2 = path[2]!;
        const d2x = s2.x - s1.x;
        const d2z = s2.z - s1.z;
        return { s0, s1, pushTile, nextPushTile: { x: s1.x - d2x, z: s1.z - d2z } };
    }
    return { s0, s1, pushTile, nextPushTile: { x: s0.x, z: s0.z } };
}

/**
 * Decide whether pen processing should run now based on batch size, remaining sheep, and 150-tick expiry margin.
 */
export function shouldFlushPen(
    penDeadlines: ReadonlyMap<number, number>,
    remainingCount: number,
    nowTick: number,
    maxBatch = 2,
    safetyMarginTicks = 30,
): boolean {
    if (penDeadlines.size === 0) return false;
    if (remainingCount === 0 || penDeadlines.size >= maxBatch) return true;
    const earliest = Math.min(...penDeadlines.values());
    return earliest - nowTick <= safetyMarginTicks;
}

/**
 * Pick the next sheep number in batch order.
 */
export function pickNextSheepNumber(left: ReadonlySet<number>): number | undefined {
    for (const n of SHEEP_BATCH_ORDER) {
        if (left.has(n)) return n;
    }
    return undefined;
}
