// Direct Uint32 WASM memory reader for rsmod's CollisionFlagMap, replacing per-tile JS<->WASM calls in flood searches.

// Native rsmod CollisionFlag bitmasks (vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js).
const WALK_BLOCKED = 2359552;
const BLOCK_WEST = 2359560;
const BLOCK_EAST = 2359680;
const BLOCK_SOUTH = 2359554;
const BLOCK_NORTH = 2359584;
const BLOCK_SOUTH_WEST = 2359566;
const BLOCK_SOUTH_EAST = 2359683;
const BLOCK_NORTH_WEST = 2359608;
const BLOCK_NORTH_EAST = 2359776;

const MAP_ZONES = 4 * 2048 * 2048; // 16,777,216 zone slots (level << 22 | zz << 11 | zx)
const MAX_COORD = 16384;
const PROBE_SCAN_WORDS = 1024 * 1024;

export interface DirectCollisionGrid {
    readonly baseWord: number;
    mem(): Uint32Array;
}

type GridLike = {
    __wasm?: { memory?: WebAssembly.Memory };
    __ensureWasm?: () => { memory?: WebAssembly.Memory };
    CollisionFlag?: Record<string, number>;
    CollisionType?: { NORMAL?: number };
    isFlagged?: (x: number, z: number, level: number, mask: number) => boolean;
    canTravel?: (level: number, x: number, z: number, dx: number, dz: number, size: number, extraFlag: number, collision: number) => boolean;
};

const resolvedByWasm = new WeakMap<object, DirectCollisionGrid | null>();

function readRawFlag(mem: Uint32Array, baseWord: number, level: number, x: number, z: number): number {
    if (level < 0 || level > 3 || x < 0 || x >= MAX_COORD || z < 0 || z >= MAX_COORD) return -1;
    const zp = mem[baseWord + ((level << 22) | ((z >> 3) << 11) | (x >> 3))]!;
    if (!zp) return -1;
    return mem[(zp >>> 2) + ((x & 7) | ((z & 7) << 3))]! | 0;
}

function verifyCandidate(grid: GridLike, mem: Uint32Array, baseWord: number): boolean {
    if (typeof grid.isFlagged !== 'function' || typeof grid.canTravel !== 'function') return false;
    const normal = grid.CollisionType?.NORMAL ?? 0;
    const cf = grid.CollisionFlag;
    if (cf && (
        cf.WALK_BLOCKED !== WALK_BLOCKED ||
        cf.BLOCK_WEST !== BLOCK_WEST || cf.BLOCK_EAST !== BLOCK_EAST ||
        cf.BLOCK_SOUTH !== BLOCK_SOUTH || cf.BLOCK_NORTH !== BLOCK_NORTH ||
        cf.BLOCK_SOUTH_WEST !== BLOCK_SOUTH_WEST || cf.BLOCK_SOUTH_EAST !== BLOCK_SOUTH_EAST ||
        cf.BLOCK_NORTH_WEST !== BLOCK_NORTH_WEST || cf.BLOCK_NORTH_EAST !== BLOCK_NORTH_EAST
    )) {
        return false;
    }

    // Require at least one allocated zone among standard world hubs so uninitialized instances fall back safely.
    const probes: [number, number, number][] = [
        [0, 3222, 3218],
        [0, 3253, 3421],
        [0, 2965, 3379],
        [0, 3093, 3244],
        [0, 0, 0],
    ];
    let allocatedSeen = 0;
    const bitMasks = [1, 2, 4, 8, 16, 32, 64, 128, 256, 2097152, WALK_BLOCKED];
    for (const [l, x, z] of probes) {
        const zp = mem[baseWord + ((l << 22) | ((z >> 3) << 11) | (x >> 3))]!;
        if (zp !== 0) allocatedSeen++;
        const raw = readRawFlag(mem, baseWord, l, x, z);
        if (zp === 0) {
            if (grid.isFlagged(x, z, l, -1 >>> 0)) return false;
        } else {
            for (const bit of bitMasks) {
                if (((raw & bit) !== 0) !== grid.isFlagged(x, z, l, bit)) return false;
            }
        }
        for (let dx = -1; dx <= 1; dx++) {
            for (let dz = -1; dz <= 1; dz++) {
                if (!dx && !dz) continue;
                const directOk = canTravelMem(mem, baseWord, l, x, z, dx, dz);
                if (directOk !== grid.canTravel(l, x, z, dx, dz, 1, 0, normal)) return false;
            }
        }
    }
    return allocatedSeen > 0;
}

function canTravelMem(mem: Uint32Array, baseWord: number, level: number, x: number, z: number, dx: number, dz: number): boolean {
    const nx = x + dx;
    const nz = z + dz;
    const dst = readRawFlag(mem, baseWord, level, nx, nz);
    if (dx === -1 && dz === 0) return (dst & BLOCK_WEST) === 0;
    if (dx === 1 && dz === 0) return (dst & BLOCK_EAST) === 0;
    if (dx === 0 && dz === -1) return (dst & BLOCK_SOUTH) === 0;
    if (dx === 0 && dz === 1) return (dst & BLOCK_NORTH) === 0;
    if (dx === -1 && dz === -1) {
        return (dst & BLOCK_SOUTH_WEST) === 0
            && (readRawFlag(mem, baseWord, level, x - 1, z) & BLOCK_WEST) === 0
            && (readRawFlag(mem, baseWord, level, x, z - 1) & BLOCK_SOUTH) === 0;
    }
    if (dx === 1 && dz === -1) {
        return (dst & BLOCK_SOUTH_EAST) === 0
            && (readRawFlag(mem, baseWord, level, x + 1, z) & BLOCK_EAST) === 0
            && (readRawFlag(mem, baseWord, level, x, z - 1) & BLOCK_SOUTH) === 0;
    }
    if (dx === -1 && dz === 1) {
        return (dst & BLOCK_NORTH_WEST) === 0
            && (readRawFlag(mem, baseWord, level, x - 1, z) & BLOCK_WEST) === 0
            && (readRawFlag(mem, baseWord, level, x, z + 1) & BLOCK_NORTH) === 0;
    }
    if (dx === 1 && dz === 1) {
        return (dst & BLOCK_NORTH_EAST) === 0
            && (readRawFlag(mem, baseWord, level, x + 1, z) & BLOCK_EAST) === 0
            && (readRawFlag(mem, baseWord, level, x, z + 1) & BLOCK_NORTH) === 0;
    }
    return false;
}

/** Resolves direct WASM memory access for an rsmod grid, or returns null when unsupported or unverified. */
export function resolveDirectCollisionGrid(grid: unknown): DirectCollisionGrid | null {
    const g = grid as GridLike | null | undefined;
    if (!g || typeof g !== 'object') return null;
    const wasm = g.__wasm ?? (typeof g.__ensureWasm === 'function' ? g.__ensureWasm() : undefined);
    const memory = wasm?.memory;
    if (!wasm || !memory || !(memory.buffer instanceof ArrayBuffer)) return null;

    const cached = resolvedByWasm.get(wasm);
    if (cached !== undefined) return cached;

    let view = new Uint32Array(memory.buffer);
    const limit = Math.min(view.length - 2, PROBE_SCAN_WORDS);
    let foundBase = -1;
    for (let i = 0; i < limit; i++) {
        if (view[i] !== MAP_ZONES || view[i + 2] !== MAP_ZONES) continue;
        const ptr = view[i + 1]!;
        if (ptr === 0 || (ptr & 3) !== 0 || ptr + MAP_ZONES * 4 > memory.buffer.byteLength) continue;
        const candidateBase = ptr >>> 2;
        if (verifyCandidate(g, view, candidateBase)) {
            foundBase = candidateBase;
            break;
        }
    }

    if (foundBase < 0) {
        // Do not permanently cache null if the grid just has no zones allocated yet.
        return null;
    }

    const direct: DirectCollisionGrid = {
        baseWord: foundBase,
        mem() {
            if (view.byteLength === 0) {
                view = new Uint32Array(memory.buffer);
            }
            return view;
        },
    };
    resolvedByWasm.set(wasm, direct);
    return direct;
}

/** Reads the raw 32-bit rsmod collision flag at `(level, x, z)` or `-1` when unallocated or out of bounds. */
export function readCollisionFlagDirect(direct: DirectCollisionGrid, level: number, x: number, z: number): number {
    return readRawFlag(direct.mem(), direct.baseWord, level, x, z);
}

/** Matches `!grid.isFlagged(x, z, level, CollisionFlag.WALK_BLOCKED)` directly against WASM memory. */
export function isTileWalkableDirect(direct: DirectCollisionGrid, level: number, x: number, z: number): boolean {
    if (level < 0 || level > 3 || x < 0 || x >= MAX_COORD || z < 0 || z >= MAX_COORD) return true;
    const mem = direct.mem();
    const zp = mem[direct.baseWord + ((level << 22) | ((z >> 3) << 11) | (x >> 3))]!;
    if (!zp) return true;
    return (mem[(zp >>> 2) + ((x & 7) | ((z & 7) << 3))]! & WALK_BLOCKED) === 0;
}

/** Matches `grid.canTravel(level, x, z, dx, dz, 1, 0, CollisionType.NORMAL)` directly against WASM memory. */
export function canTravelDirect(direct: DirectCollisionGrid, level: number, x: number, z: number, dx: number, dz: number): boolean {
    return canTravelMem(direct.mem(), direct.baseWord, level, x, z, dx, dz);
}

/** Copies a `(side x side)` square of raw collision flags into `dst` (column-major: `(x - minX) * side + (z - minZ)`). */
export function fillCollisionBox(
    direct: DirectCollisionGrid,
    level: number,
    minX: number,
    minZ: number,
    side: number,
    dst: Int32Array,
): void {
    dst.fill(-1, 0, side * side);
    if (level < 0 || level > 3) return;
    const xStart = minX < 0 ? 0 : minX;
    const xEnd = minX + side - 1 >= MAX_COORD ? MAX_COORD - 1 : minX + side - 1;
    const zStart = minZ < 0 ? 0 : minZ;
    const zEnd = minZ + side - 1 >= MAX_COORD ? MAX_COORD - 1 : minZ + side - 1;
    if (xStart > xEnd || zStart > zEnd) return;

    const mem = direct.mem();
    const baseWord = direct.baseWord;
    const lvlBase = baseWord + (level << 22);
    const zx0 = xStart >> 3;
    const zx1 = xEnd >> 3;
    const zz0 = zStart >> 3;
    const zz1 = zEnd >> 3;

    for (let zz = zz0; zz <= zz1; zz++) {
        const zBase = zz << 3;
        const dz0 = zBase < zStart ? zStart - zBase : 0;
        const dz1 = zBase + 7 > zEnd ? zEnd - zBase : 7;
        const rowBase = lvlBase + (zz << 11);
        const zDstBase = zBase - minZ;
        for (let zx = zx0; zx <= zx1; zx++) {
            const zp = mem[rowBase + zx]!;
            if (!zp) continue;
            const zw = zp >>> 2;
            const xBase = zx << 3;
            const dx0 = xBase < xStart ? xStart - xBase : 0;
            const dx1 = xBase + 7 > xEnd ? xEnd - xBase : 7;
            if (dx0 === 0 && dx1 === 7 && dz0 === 0 && dz1 === 7) {
                let dstCol = (xBase - minX) * side + zDstBase;
                for (let dx = 0; dx < 8; dx++) {
                    const srcCol = zw + dx;
                    dst[dstCol] = mem[srcCol]! | 0;
                    dst[dstCol + 1] = mem[srcCol + 8]! | 0;
                    dst[dstCol + 2] = mem[srcCol + 16]! | 0;
                    dst[dstCol + 3] = mem[srcCol + 24]! | 0;
                    dst[dstCol + 4] = mem[srcCol + 32]! | 0;
                    dst[dstCol + 5] = mem[srcCol + 40]! | 0;
                    dst[dstCol + 6] = mem[srcCol + 48]! | 0;
                    dst[dstCol + 7] = mem[srcCol + 56]! | 0;
                    dstCol += side;
                }
            } else {
                for (let dx = dx0; dx <= dx1; dx++) {
                    const dstCol = (xBase + dx - minX) * side + zDstBase;
                    for (let dz = dz0; dz <= dz1; dz++) {
                        dst[dstCol + dz] = mem[zw + (dx | (dz << 3))]! | 0;
                    }
                }
            }
        }
    }
}

export const DIRECT_COLLISION_MASKS = {
    WALK_BLOCKED,
    BLOCK_WEST,
    BLOCK_EAST,
    BLOCK_SOUTH,
    BLOCK_NORTH,
    BLOCK_SOUTH_WEST,
    BLOCK_SOUTH_EAST,
    BLOCK_NORTH_WEST,
    BLOCK_NORTH_EAST,
} as const;
