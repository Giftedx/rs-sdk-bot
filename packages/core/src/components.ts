// Connected walkable areas, labelled once per process from the loaded map collision (doors open, as the SDK
// pathfinder masks them). A route search asks "same area?" before it runs findLongPath: a leg between two areas
// cannot be walked, and searching it scans the whole 2048x2048 grid. Ardougne to Varrock took 180 s of search that
// way. Labelling the map takes about 5 s for 7.7M tiles in 20,763 areas.
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { renameRetry } from './atomic-file';
import { openDiagonalDoors, pathfindingDataKey } from './pathcache';
import { DIRECT_COLLISION_MASKS, resolveDirectCollisionGrid, type DirectCollisionGrid } from './wasm-grid';

// Labels hold one flat array of 64 labels for each zone (cells, in the order of zoneKeys; 0xffff in a Uint16Array, or -1 in an
// Int32Array, for a tile that is not walkable) and an open-addressing table from a zone key to the place of its labels.
// The array is a Uint16Array while the map has under 65,535 areas. zones offers size and keys() over zoneKeys.
export type Labels = { area(level: number, x: number, z: number): number; areas: number; tiles: number; zones: { size: number; keys(): IterableIterator<number> }; cells: Uint16Array | Int32Array; zoneKeys: Int32Array };
const zoneKey = (l: number, x: number, z: number) => (l << 28) | ((x >> 3) << 14) | (z >> 3);
const cell = (x: number, z: number) => ((x & 7) << 3) | (z & 7);
type ZoneIndex = {
    n: number;
    keys: Int32Array;
    bits: number;
    slotKey: Int32Array;
    slotAt: Int32Array;
    adj: Int32Array;
    lookupZone: (l: number, x: number, z: number) => number;
};

const cachedPlainZoneIndex = new WeakMap<Int32Array, ZoneIndex>();

function makeZoneIndexFromKeys(keys: Int32Array, shared: boolean): ZoneIndex {
    const allocInt32 = (len: number) => shared ? makeInt32(len) : new Int32Array(len);
    const n = keys.length;
    const bits = Math.max(4, 32 - Math.clz32(Math.max(1, n) * 2 - 1)), shift = 32 - bits, mask = (1 << bits) - 1;
    const slotKey = allocInt32(1 << bits), slotAt = allocInt32(1 << bits).fill(-1);
    for (let i = 0; i < n; i++) {
        const k = keys[i]!;
        let s = Math.imul(k, 0x9e3779b1) >>> shift;
        while (slotAt[s]! >= 0) s = (s + 1) & mask;
        slotKey[s] = k;
        slotAt[s] = i;
    }
    const lookupZone = (l: number, x: number, z: number): number => {
        const k = zoneKey(l, x, z);
        let s = Math.imul(k, 0x9e3779b1) >>> shift;
        for (;;) {
            const at = slotAt[s]!;
            if (at < 0) return -1;
            if (slotKey[s] === k) return at;
            s = (s + 1) & mask;
        }
    };
    // Precompute the 4 cardinal neighbor zone indices (E, W, N, S) once per zone instead of hashing per tile step.
    const adj = new Int32Array(n * 4);
    for (let zi = 0; zi < n; zi++) {
        const key = keys[zi]!;
        const l = key >>> 28, zx = ((key >>> 14) & 0x3fff) << 3, zz = (key & 0x3fff) << 3;
        const base = zi << 2;
        adj[base] = lookupZone(l, zx + 8, zz);
        adj[base + 1] = zx >= 8 ? lookupZone(l, zx - 8, zz) : -1;
        adj[base + 2] = lookupZone(l, zx, zz + 8);
        adj[base + 3] = zz >= 8 ? lookupZone(l, zx, zz - 8) : -1;
    }
    return { n, keys, bits, slotKey, slotAt, adj, lookupZone };
}

function buildZoneIndex(zones: Int32Array | Iterable<[number, number, number]>, shared: boolean) {
    const allocInt32 = (len: number) => shared ? makeInt32(len) : new Int32Array(len);
    const allocUint16 = (len: number) => shared ? makeUint16(len) : new Uint16Array(len);
    if (zones instanceof Int32Array) {
        if (!shared) {
            let cached = cachedPlainZoneIndex.get(zones);
            if (!cached) {
                const copy = new Int32Array(zones.length);
                copy.set(zones);
                cached = makeZoneIndexFromKeys(copy, false);
                cachedPlainZoneIndex.set(zones, cached);
            }
            return { ...cached, allocInt32, allocUint16 };
        }
        const copy = allocInt32(zones.length);
        copy.set(zones);
        return { ...makeZoneIndexFromKeys(copy, true), allocInt32, allocUint16 };
    }
    const uniqueKeys: number[] = [];
    const seenZone = new Set<number>();
    for (const [l, zx, zz] of zones) {
        const k = zoneKey(l, zx, zz);
        if (!seenZone.has(k)) { seenZone.add(k); uniqueKeys.push(k); }
    }
    seenZone.clear();
    const keys = allocInt32(uniqueKeys.length);
    for (let i = 0; i < uniqueKeys.length; i++) keys[i] = uniqueKeys[i]!;
    return { ...makeZoneIndexFromKeys(keys, shared), allocInt32, allocUint16 };
}

// area(): >= 0 an area id; -1 not walkable or not labelled; -2 outside the loaded map.
// zones: [level, origin x, origin z] of each 8x8 zone, in tiles.
// Allocates cells directly as Uint16Array (promoting to Int32Array only if areas reach 0xffff) to avoid a 35 MB
// temporary Int32Array peak during scope labelling.
export function labelAreas(zones: Iterable<[number, number, number]>, walkable: (l: number, x: number, z: number) => boolean,
    canStep: (l: number, x: number, z: number, dx: number, dz: number) => boolean, opts: { shared?: boolean } = {}): Labels {
    const shared = opts.shared !== false;
    const { n, keys, bits, slotKey, slotAt, adj, allocInt32, allocUint16 } = buildZoneIndex(zones, shared);
    let cells: Uint16Array | Int32Array = allocUint16(n * 64).fill(0xffff);
    let none = 0xffff;
    const promoteCells = () => {
        const wide = allocInt32(n * 64);
        for (let i = 0; i < cells.length; i++) {
            const v = cells[i]!;
            wide[i] = v === 0xffff ? -1 : v;
        }
        cells = wide;
        none = -1;
    };
    let stack = new Int32Array(Math.max(256, Math.min(65536, n * 4)));
    const push = (sp: number, idx: number): number => {
        if (sp >= stack.length) {
            const next = new Int32Array(stack.length * 2);
            next.set(stack);
            stack = next;
        }
        stack[sp] = idx;
        return sp + 1;
    };
    let areas = 0, tiles = 0;
    for (let zi = 0; zi < n; zi++) {
        const key = keys[zi]!;
        const l = key >>> 28, zx = ((key >>> 14) & 0x3fff) << 3, zz = (key & 0x3fff) << 3;
        const zoneBase = zi << 6;
        for (let dx = 0; dx < 8; dx++) for (let dz = 0; dz < 8; dz++) {
            const c0 = (dx << 3) | dz;
            const idx0 = zoneBase | c0;
            if (cells[idx0] !== none || !walkable(l, zx + dx, zz + dz)) continue;
            if (areas === 0xffff && none === 0xffff) promoteCells();
            const id = areas++;
            cells[idx0] = id;
            let sp = 1;
            stack[0] = idx0;
            while (sp > 0) {
                const cIdx = stack[--sp]!;
                tiles++;
                const czi = cIdx >>> 6, c = cIdx & 63, lx = c >>> 3, lz = c & 7;
                const ck = keys[czi]!;
                const cx = (((ck >>> 14) & 0x3fff) << 3) + lx, cz = ((ck & 0x3fff) << 3) + lz;
                const adjBase = czi << 2;
                const ezi = lx < 7 ? czi : adj[adjBase]!;
                if (ezi >= 0) {
                    const eIdx = (ezi << 6) | (lx < 7 ? c + 8 : lz);
                    if (cells[eIdx] === none && canStep(l, cx, cz, 1, 0)) { cells[eIdx] = id; sp = push(sp, eIdx); }
                }
                const wzi = lx > 0 ? czi : adj[adjBase + 1]!;
                if (wzi >= 0) {
                    const wIdx = (wzi << 6) | (lx > 0 ? c - 8 : 56 | lz);
                    if (cells[wIdx] === none && canStep(l, cx, cz, -1, 0)) { cells[wIdx] = id; sp = push(sp, wIdx); }
                }
                const nzi = lz < 7 ? czi : adj[adjBase + 2]!;
                if (nzi >= 0) {
                    const nIdx = (nzi << 6) | (lz < 7 ? c + 1 : lx << 3);
                    if (cells[nIdx] === none && canStep(l, cx, cz, 0, 1)) { cells[nIdx] = id; sp = push(sp, nIdx); }
                }
                const szi = lz > 0 ? czi : adj[adjBase + 3]!;
                if (szi >= 0) {
                    const sIdx = (szi << 6) | (lz > 0 ? c - 1 : (lx << 3) | 7);
                    if (cells[sIdx] === none && canStep(l, cx, cz, 0, -1)) { cells[sIdx] = id; sp = push(sp, sIdx); }
                }
            }
        }
    }
    return buildLookup(keys, cells, slotKey, slotAt, bits, areas, tiles);
}

const OW_BIT = 0x40000000;
const WORD_MASK = 0x3fffffff;

function floodDirectPlain(
    n: number,
    adj: Int32Array,
    zoneWord: Int32Array,
    mem: Uint32Array,
    cells: Uint16Array | Int32Array,
    none: number,
    startZi: number,
    startAreas: number,
    startTiles: number,
    canPromote: boolean,
): { areas: number; tiles: number; stoppedAt: number } {
    const { WALK_BLOCKED, BLOCK_EAST, BLOCK_WEST, BLOCK_NORTH, BLOCK_SOUTH } = DIRECT_COLLISION_MASKS;
    let stack = new Int32Array(Math.max(256, Math.min(65536, n * 4)));
    let areas = startAreas, tiles = startTiles;
    for (let zi = startZi; zi < n; zi++) {
        const zw = zoneWord[zi]!;
        const zoneBase = zi << 6;
        for (let dx = 0; dx < 8; dx++) for (let dz = 0; dz < 8; dz++) {
            const idx0 = zoneBase | (dx << 3) | dz;
            if (cells[idx0] !== none) continue;
            if (zw !== 0 && (mem[zw + (dx | (dz << 3))]! & WALK_BLOCKED) !== 0) continue;
            if (canPromote && areas === 0xffff) return { areas, tiles, stoppedAt: zi };
            const id = areas++;
            cells[idx0] = id;
            let sp = 1;
            stack[0] = idx0;
            while (sp > 0) {
                const cIdx = stack[--sp]!;
                tiles++;
                const czi = cIdx >>> 6, c = cIdx & 63, lx = c >>> 3, lz = c & 7;
                const czw = zoneWord[czi]!;
                const adjBase = czi << 2;

                const ezi = lx < 7 ? czi : adj[adjBase]!;
                if (ezi >= 0) {
                    const elx = lx < 7 ? lx + 1 : 0;
                    const eIdx = (ezi << 6) | (elx << 3) | lz;
                    if (cells[eIdx] === none) {
                        const ezw = ezi === czi ? czw : zoneWord[ezi]!;
                        if (ezw !== 0 && (mem[ezw + (elx | (lz << 3))]! & BLOCK_EAST) === 0) {
                            cells[eIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = eIdx;
                        }
                    }
                }

                const wzi = lx > 0 ? czi : adj[adjBase + 1]!;
                if (wzi >= 0) {
                    const wlx = lx > 0 ? lx - 1 : 7;
                    const wIdx = (wzi << 6) | (wlx << 3) | lz;
                    if (cells[wIdx] === none) {
                        const wzw = wzi === czi ? czw : zoneWord[wzi]!;
                        if (wzw !== 0 && (mem[wzw + (wlx | (lz << 3))]! & BLOCK_WEST) === 0) {
                            cells[wIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = wIdx;
                        }
                    }
                }

                const nzi = lz < 7 ? czi : adj[adjBase + 2]!;
                if (nzi >= 0) {
                    const nlz = lz < 7 ? lz + 1 : 0;
                    const nIdx = (nzi << 6) | (lx << 3) | nlz;
                    if (cells[nIdx] === none) {
                        const nzw = nzi === czi ? czw : zoneWord[nzi]!;
                        if (nzw !== 0 && (mem[nzw + (lx | (nlz << 3))]! & BLOCK_NORTH) === 0) {
                            cells[nIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = nIdx;
                        }
                    }
                }

                const szi = lz > 0 ? czi : adj[adjBase + 3]!;
                if (szi >= 0) {
                    const slz = lz > 0 ? lz - 1 : 7;
                    const sIdx = (szi << 6) | (lx << 3) | slz;
                    if (cells[sIdx] === none) {
                        const szw = szi === czi ? czw : zoneWord[szi]!;
                        if (szw !== 0 && (mem[szw + (lx | (slz << 3))]! & BLOCK_SOUTH) === 0) {
                            cells[sIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = sIdx;
                        }
                    }
                }
            }
        }
    }
    return { areas, tiles, stoppedAt: n };
}

function floodDirectOneWay(
    n: number,
    adj: Int32Array,
    zoneWord: Int32Array,
    mem: Uint32Array,
    cells: Uint16Array | Int32Array,
    none: number,
    oneWayCells: ReadonlySet<number>,
    startZi: number,
    startAreas: number,
    startTiles: number,
    canPromote: boolean,
): { areas: number; tiles: number; stoppedAt: number } {
    const { WALK_BLOCKED, BLOCK_EAST, BLOCK_WEST, BLOCK_NORTH, BLOCK_SOUTH } = DIRECT_COLLISION_MASKS;
    let stack = new Int32Array(Math.max(256, Math.min(65536, n * 4)));
    let areas = startAreas, tiles = startTiles;
    for (let zi = startZi; zi < n; zi++) {
        const zw = zoneWord[zi]! & WORD_MASK;
        const zoneBase = zi << 6;
        for (let dx = 0; dx < 8; dx++) for (let dz = 0; dz < 8; dz++) {
            const idx0 = zoneBase | (dx << 3) | dz;
            if (cells[idx0] !== none) continue;
            if (zw !== 0 && (mem[zw + (dx | (dz << 3))]! & WALK_BLOCKED) !== 0) continue;
            if (canPromote && areas === 0xffff) return { areas, tiles, stoppedAt: zi };
            const id = areas++;
            cells[idx0] = id;
            let sp = 1;
            stack[0] = idx0;
            while (sp > 0) {
                const cIdx = stack[--sp]!;
                tiles++;
                const czi = cIdx >>> 6, c = cIdx & 63, lx = c >>> 3, lz = c & 7;
                const cRaw = zoneWord[czi]!, czw = cRaw & WORD_MASK;
                const adjBase = czi << 2;

                const ezi = lx < 7 ? czi : adj[adjBase]!;
                if (ezi >= 0) {
                    const elx = lx < 7 ? lx + 1 : 0;
                    const eIdx = (ezi << 6) | (elx << 3) | lz;
                    if (cells[eIdx] === none) {
                        const eRaw = ezi === czi ? cRaw : zoneWord[ezi]!, ezw = eRaw & WORD_MASK;
                        const dstFlag = ezw !== 0 ? mem[ezw + (elx | (lz << 3))]! : -1;
                        let ok = ezw !== 0 && (dstFlag & BLOCK_EAST) === 0;
                        if (!ok && ((cRaw | eRaw) & OW_BIT) !== 0 && (oneWayCells.has(cIdx) || oneWayCells.has(eIdx))) {
                            ok = (ezw === 0 || (dstFlag & WALK_BLOCKED) === 0) && czw !== 0 && (mem[czw + (lx | (lz << 3))]! & BLOCK_WEST) === 0;
                        }
                        if (ok) {
                            cells[eIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = eIdx;
                        }
                    }
                }

                const wzi = lx > 0 ? czi : adj[adjBase + 1]!;
                if (wzi >= 0) {
                    const wlx = lx > 0 ? lx - 1 : 7;
                    const wIdx = (wzi << 6) | (wlx << 3) | lz;
                    if (cells[wIdx] === none) {
                        const wRaw = wzi === czi ? cRaw : zoneWord[wzi]!, wzw = wRaw & WORD_MASK;
                        const dstFlag = wzw !== 0 ? mem[wzw + (wlx | (lz << 3))]! : -1;
                        let ok = wzw !== 0 && (dstFlag & BLOCK_WEST) === 0;
                        if (!ok && ((cRaw | wRaw) & OW_BIT) !== 0 && (oneWayCells.has(cIdx) || oneWayCells.has(wIdx))) {
                            ok = (wzw === 0 || (dstFlag & WALK_BLOCKED) === 0) && czw !== 0 && (mem[czw + (lx | (lz << 3))]! & BLOCK_EAST) === 0;
                        }
                        if (ok) {
                            cells[wIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = wIdx;
                        }
                    }
                }

                const nzi = lz < 7 ? czi : adj[adjBase + 2]!;
                if (nzi >= 0) {
                    const nlz = lz < 7 ? lz + 1 : 0;
                    const nIdx = (nzi << 6) | (lx << 3) | nlz;
                    if (cells[nIdx] === none) {
                        const nRaw = nzi === czi ? cRaw : zoneWord[nzi]!, nzw = nRaw & WORD_MASK;
                        const dstFlag = nzw !== 0 ? mem[nzw + (lx | (nlz << 3))]! : -1;
                        let ok = nzw !== 0 && (dstFlag & BLOCK_NORTH) === 0;
                        if (!ok && ((cRaw | nRaw) & OW_BIT) !== 0 && (oneWayCells.has(cIdx) || oneWayCells.has(nIdx))) {
                            ok = (nzw === 0 || (dstFlag & WALK_BLOCKED) === 0) && czw !== 0 && (mem[czw + (lx | (lz << 3))]! & BLOCK_SOUTH) === 0;
                        }
                        if (ok) {
                            cells[nIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = nIdx;
                        }
                    }
                }

                const szi = lz > 0 ? czi : adj[adjBase + 3]!;
                if (szi >= 0) {
                    const slz = lz > 0 ? lz - 1 : 7;
                    const sIdx = (szi << 6) | (lx << 3) | slz;
                    if (cells[sIdx] === none) {
                        const sRaw = szi === czi ? cRaw : zoneWord[szi]!, szw = sRaw & WORD_MASK;
                        const dstFlag = szw !== 0 ? mem[szw + (lx | (slz << 3))]! : -1;
                        let ok = szw !== 0 && (dstFlag & BLOCK_SOUTH) === 0;
                        if (!ok && ((cRaw | sRaw) & OW_BIT) !== 0 && (oneWayCells.has(cIdx) || oneWayCells.has(sIdx))) {
                            ok = (szw === 0 || (dstFlag & WALK_BLOCKED) === 0) && czw !== 0 && (mem[czw + (lx | (lz << 3))]! & BLOCK_NORTH) === 0;
                        }
                        if (ok) {
                            cells[sIdx] = id;
                            if (sp >= stack.length) { const next = new Int32Array(stack.length * 2); next.set(stack); stack = next; }
                            stack[sp++] = sIdx;
                        }
                    }
                }
            }
        }
    }
    return { areas, tiles, stoppedAt: n };
}

/**
 * Direct WASM-memory fast path for `labelAreas`, reading `CollisionFlagMap` flags directly without per-tile
 * JS<->WASM calls or zone hash lookups. Produces bit-identical `zoneKeys`, `cells`, `areas`, and `tiles`.
 */
export function labelAreasDirect(
    zones: Int32Array | Iterable<[number, number, number]>,
    direct: DirectCollisionGrid,
    opts: { shared?: boolean; oneWay?: Iterable<{ level: number; x: number; z: number }> } = {},
): Labels {
    const shared = opts.shared !== false;
    const { n, keys, bits, slotKey, slotAt, adj, lookupZone, allocInt32, allocUint16 } = buildZoneIndex(zones, shared);
    const mem = direct.mem(), baseWord = direct.baseWord;
    const zoneWord = new Int32Array(n);
    for (let zi = 0; zi < n; zi++) {
        const k = keys[zi]!;
        const l = k >>> 28, zxc = (k >>> 14) & 0x3fff, zzc = k & 0x3fff;
        const zp = l <= 3 && zxc < 2048 && zzc < 2048 ? mem[baseWord + ((l << 22) | (zzc << 11) | zxc)]! : 0;
        zoneWord[zi] = zp >>> 2;
    }
    let oneWayCells: Set<number> | null = null;
    if (opts.oneWay) {
        for (const t of opts.oneWay) {
            const zi = lookupZone(t.level, t.x, t.z);
            if (zi < 0) continue;
            if (!oneWayCells) oneWayCells = new Set<number>();
            zoneWord[zi] = zoneWord[zi]! | OW_BIT;
            oneWayCells.add((zi << 6) | cell(t.x, t.z));
        }
    }
    const u16 = allocUint16(n * 64).fill(0xffff);
    const first = oneWayCells
        ? floodDirectOneWay(n, adj, zoneWord, mem, u16, 0xffff, oneWayCells, 0, 0, 0, true)
        : floodDirectPlain(n, adj, zoneWord, mem, u16, 0xffff, 0, 0, 0, true);
    if (first.stoppedAt >= n) {
        return buildLookup(keys, u16, slotKey, slotAt, bits, first.areas, first.tiles);
    }
    const wide = allocInt32(n * 64);
    for (let i = 0; i < u16.length; i++) {
        const v = u16[i]!;
        wide[i] = v === 0xffff ? -1 : v;
    }
    const rest = oneWayCells
        ? floodDirectOneWay(n, adj, zoneWord, mem, wide, -1, oneWayCells, first.stoppedAt, first.areas, first.tiles, false)
        : floodDirectPlain(n, adj, zoneWord, mem, wide, -1, first.stoppedAt, first.areas, first.tiles, false);
    return buildLookup(keys, wide, slotKey, slotAt, bits, rest.areas, rest.tiles);
}

const useSab = typeof SharedArrayBuffer !== 'undefined';
const makeInt32 = (n: number): Int32Array => useSab ? new Int32Array(new SharedArrayBuffer(n * 4)) : new Int32Array(n);
const makeUint16 = (n: number): Uint16Array => useSab ? new Uint16Array(new SharedArrayBuffer(n * 2)) : new Uint16Array(n);

export type SharedLabels = {
    zoneKeys: SharedArrayBuffer;
    cells: SharedArrayBuffer;
    slotKey: SharedArrayBuffer;
    slotAt: SharedArrayBuffer;
    areas: number;
    tiles: number;
    bits: number;
    isUint16: boolean;
};
const sharedByLabels = new WeakMap<Labels, SharedLabels>();
export const shareLabels = (l: Labels): SharedLabels | null => sharedByLabels.get(l) ?? null;

function buildLookup(
    keys: Int32Array,
    cells: Uint16Array | Int32Array,
    slotKey: Int32Array,
    slotAt: Int32Array,
    bits: number,
    areas: number,
    tiles: number,
): Labels {
    const shift = 32 - bits, mask = (1 << bits) - 1;
    const none = cells instanceof Uint16Array ? 0xffff : -1;
    const area = (l: number, x: number, z: number): number => {
        const k = zoneKey(l, x, z);
        let s = Math.imul(k, 0x9e3779b1) >>> shift;
        for (;;) {
            const at = slotAt[s]!;
            if (at < 0) return -2;
            if (slotKey[s] === k) { const v = cells[at * 64 + cell(x, z)]!; return v === none ? -1 : v; }
            s = (s + 1) & mask;
        }
    };
    const out: Labels = { area, areas, tiles, zones: { size: keys.length, keys: () => keys.values() }, cells, zoneKeys: keys };
    if (useSab && keys.buffer instanceof SharedArrayBuffer && cells.buffer instanceof SharedArrayBuffer
        && slotKey.buffer instanceof SharedArrayBuffer && slotAt.buffer instanceof SharedArrayBuffer) {
        sharedByLabels.set(out, {
            zoneKeys: keys.buffer, cells: cells.buffer,
            slotKey: slotKey.buffer, slotAt: slotAt.buffer,
            areas, tiles, bits, isUint16: cells instanceof Uint16Array,
        });
    }
    return out;
}

export function attachSharedLabels(s: SharedLabels): Labels {
    const keys = new Int32Array(s.zoneKeys);
    const cells = s.isUint16 ? new Uint16Array(s.cells) : new Int32Array(s.cells);
    const slotKey = new Int32Array(s.slotKey);
    const slotAt = new Int32Array(s.slotAt);
    const l = buildLookup(keys, cells, slotKey, slotAt, s.bits, s.areas, s.tiles);
    built = l;
    (globalThis as { __rsGetSharedLabels?: () => SharedLabels | null }).__rsGetSharedLabels = () => built ? shareLabels(built) : null;
    return l;
}

export const getBuiltAreas = (): Labels | undefined => built;
// Puts back the labels a caller took with getBuiltAreas; undefined leaves none, so the next mapAreas reads the map.
// A test that attaches labels of its own restores the map labels, which later tests in the same process use.
export const restoreBuiltAreas = (l: Labels | undefined): void => { built = l; };

// The labels over one flat array. null when two zones have one key. The table holds at least twice as many slots as zones.
function flat(keys: Int32Array, cells: Uint16Array | Int32Array, areas: number, tiles: number): Labels | null {
    const bits = Math.max(4, 32 - Math.clz32(Math.max(1, keys.length) * 2 - 1)), shift = 32 - bits, mask = (1 << bits) - 1;
    const slotKey = makeInt32(1 << bits), slotAt = makeInt32(1 << bits).fill(-1);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i]!;
        let s = Math.imul(k, 0x9e3779b1) >>> shift;
        while (slotAt[s]! >= 0) { if (slotKey[s] === k) return null; s = (s + 1) & mask; }
        slotKey[s] = k; slotAt[s] = i;
    }
    return buildLookup(keys, cells, slotKey, slotAt, bits, areas, tiles);
}

// File: u32 header length, JSON header {source, areas, tiles, n, sha256}, n Int32 zone keys, n*64 Uint16 labels
// (0xffff = not walkable). Labels fit in 16 bits while the map has under 65,535 areas.
export function writeLabels(file: string, source: string, l: Labels): void {
    const keys = l.zoneKeys, ids = l.cells instanceof Uint16Array ? l.cells : Uint16Array.from(l.cells, v => v < 0 ? 0xffff : v);
    const keyBytes = Buffer.from(keys.buffer, keys.byteOffset, keys.byteLength), idBytes = Buffer.from(ids.buffer, ids.byteOffset, ids.byteLength);
    const sha256 = createHash('sha256').update(keyBytes).update(idBytes).digest('hex');
    const header = Buffer.from(JSON.stringify({ source, areas: l.areas, tiles: l.tiles, n: keys.length, sha256 }));
    const len = Buffer.alloc(4); len.writeUInt32LE(header.length);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, Buffer.concat([len, header, keyBytes, idBytes]));
    try {
        renameRetry(tmp, file);
    } catch (error) {
        try { unlinkSync(tmp); } catch { /* retain original error */ }
        throw error;
    }
}
export function readLabels(file: string, source: string): Labels | null {
    let fd: number | undefined;
    try {
        // The zone keys and the labels are read into their own arrays: no buffer of the whole file is held.
        fd = openSync(file, 'r');
        const size = fstatSync(fd).size, head = Buffer.alloc(4);
        if (size < 4 || !readExact(fd, head, 0)) return null;
        const hl = head.readUInt32LE(0);
        if (hl > size - 4) return null;
        const headerBytes = Buffer.alloc(hl);
        if (!readExact(fd, headerBytes, 4)) return null;
        const h = JSON.parse(headerBytes.toString()) as { source: string; areas: number; tiles: number; n: number; sha256: string };
        const at = 4 + hl;
        if (!h || h.source !== source || !Number.isSafeInteger(h.n) || h.n < 0
            || !Number.isSafeInteger(h.areas) || h.areas < 0 || h.areas >= 0xffff
            || !Number.isSafeInteger(h.tiles) || h.tiles < 0 || h.tiles > h.n * 64
            || size - at !== h.n * 132) return null;
        const keys = makeInt32(h.n), ids = makeUint16(h.n * 64);
        if (!readExact(fd, new Uint8Array(keys.buffer), at) || !readExact(fd, new Uint8Array(ids.buffer), at + h.n * 4)) return null;
        if (typeof h.sha256 !== 'string' || createHash('sha256').update(new Uint8Array(keys.buffer)).update(new Uint8Array(ids.buffer)).digest('hex') !== h.sha256) return null;
        const seen = new Uint8Array(h.areas);
        let tiles = 0, areas = 0;
        for (let i = 0; i < ids.length; i++) {
            const v = ids[i]!;
            if (v === 0xffff) continue;
            if (v >= h.areas) return null;
            tiles++;
            if (!seen[v]) { seen[v] = 1; areas++; }
        }
        if (tiles !== h.tiles || areas !== h.areas) return null;
        return flat(keys, ids, h.areas, h.tiles);
    } catch { return null; } finally { if (fd !== undefined) closeSync(fd); }
}
// Fills `into` from `position`. false when the file ends before it is full.
function readExact(fd: number, into: Uint8Array, position: number): boolean {
    let done = 0;
    while (done < into.length) {
        const got = readSync(fd, into, done, into.length - done, position + done);
        if (got <= 0) return false;
        done += got;
    }
    return true;
}

// A step test that joins two tiles when a step between them is allowed in either direction. The flood of labelAreas
// takes each tile once, so with a one-way step (a door policy `whenAxis` block, door-policy.ts directionalMasks) it
// would label the two sides apart when it reaches the refused side first, and a walk out through the door would be
// refused. The step back is tried only where `oneWay` holds for either tile (default: every tile), so the rest of the
// map keeps the plain step of mapAreas. It needs a walkable tile to start from: the grid allows a step off a closed
// tile (danger ground, danger/tiles.ts) onto open ground, and without the check the flood would cross closed ground.
export const eitherWay = (
    walkable: (l: number, x: number, z: number) => boolean,
    canStep: (l: number, x: number, z: number, dx: number, dz: number) => boolean,
    oneWay: (l: number, x: number, z: number) => boolean = () => true,
) => (l: number, x: number, z: number, dx: number, dz: number): boolean =>
    canStep(l, x, z, dx, dz)
    || ((oneWay(l, x, z) || oneWay(l, x + dx, z + dz)) && walkable(l, x + dx, z + dz) && canStep(l, x + dx, z + dz, -dx, -dz));

// True when no walk can join `from` to `to`: the areas at the start share none with the areas at the end.
// An unwalkable start (a stair or ladder tile) counts its neighbours. An end with `size` (a loc to operate)
// counts the ring around its box, kept to tiles `reaches` accepts; a plain end counts the tiles within tol.
// Unknown labels never refuse.
export function separated(labels: Labels, from: { level: number; x: number; z: number }, to: { level: number; x: number; z: number }, tol: number,
    size?: { width: number; height: number }, reaches?: (x: number, z: number) => boolean): boolean {
    if (from.level !== to.level) return false;
    const lvl = from.level;
    const own = labels.area(lvl, from.x, from.z);
    const r = size ? Math.max(tol, 1) : tol;
    const x0 = to.x - r, z0 = to.z - r;
    const x1 = to.x + (size ? size.width - 1 : 0) + r;
    const z1 = to.z + (size ? size.height - 1 : 0) + r;
    const check = size ? reaches : undefined;
    if (own >= 0) {
        let any = false, match = false;
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
            if (check && !check(x, z)) continue;
            const v = labels.area(lvl, x, z);
            if (v === -2) return false;
            if (v >= 0) { any = true; if (v === own) match = true; }
        }
        return any && !match;
    }
    const starts: number[] = [];
    for (let x = from.x - 1; x <= from.x + 1; x++) for (let z = from.z - 1; z <= from.z + 1; z++) {
        const v = labels.area(lvl, x, z);
        if (v === -2) return false;
        if (v >= 0 && !starts.includes(v)) starts.push(v);
    }
    if (starts.length === 0) return false;
    let any = false, match = false;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        if (check && !check(x, z)) continue;
        const v = labels.area(lvl, x, z);
        if (v === -2) return false;
        if (v >= 0) { any = true; if (starts.includes(v)) match = true; }
    }
    return any && !match;
}

function readCollisionZones(file: string): [number, number, number][] {
    const bytes = readFileSync(file);
    const marker = bytes.indexOf('"zones":');
    if (marker >= 0) {
        const start = bytes.indexOf(91, marker + 8);
        if (start >= 0) {
            let depth = 0, end = -1;
            for (let i = start; i < bytes.length; i++) {
                const c = bytes[i]!;
                if (c === 91) depth++;
                else if (c === 93 && --depth === 0) { end = i + 1; break; }
            }
            if (end > start) {
                try { return JSON.parse(bytes.subarray(start, end).toString('utf8')) as [number, number, number][]; }
                catch { /* fall back to full JSON parse */ }
            }
        }
    }
    return (JSON.parse(bytes.toString('utf8')) as { zones: [number, number, number][] }).zones;
}

let built: Labels | undefined;
const publishBuiltAreas = (l: Labels): Labels => {
    built = l;
    (globalThis as { __rsGetSharedLabels?: () => SharedLabels | null }).__rsGetSharedLabels = () => built ? shareLabels(built) : null;
    return l;
};
// The labels' cache key: the pathfinding data key and the label build version. Version 2 labels the map with the
// diagonal doors open; files of the earlier build carry no version and are built again.
export const MAP_LABELS_VERSION = 2;
export function mapLabelSource(): string {
    return JSON.stringify({ ...JSON.parse(pathfindingDataKey()) as object, labels: MAP_LABELS_VERSION });
}
// Cached labels for the SDK map without initializing pathfinding; null when the cache file is absent or stale.
export function cachedMapAreas(repoRoot: string): Labels | null {
    if (built) return built;
    const cached = readLabels(join(repoRoot, '.practice', 'cache', 'route-areas.bin'), mapLabelSource());
    return cached ? publishBuiltAreas(cached) : null;
}
// Labels for the SDK map, built on first use; pf and grid must be the modules the route search uses.
export function mapAreas(pf: any, grid: any, repoRoot: string): Labels {
    if (built) return built;
    const file = join(repoRoot, '.practice', 'cache', 'route-areas.bin'), source = mapLabelSource();
    const cached = readLabels(file, source);
    if (cached) return publishBuiltAreas(cached);
    pf.initPathfinding();
    // A cold process builds the labels before pathcache.ts loadPathfinding opens the diagonal doors (that load runs
    // in a microtask after the first initPathfinding), so the labels sealed every building behind a shape-9 door: the
    // Wizards' Tower ladder room (3105,3162) and the essence mine exit to Sedridor had "no route" out.
    openDiagonalDoors(grid);
    const rawZones = readCollisionZones(join(repoRoot, 'vendor/rs-sdk/sdk/collision-data.json'));
    // Zones are given by their origin tile, as pathfinding.ts allocates them; the same mainland fill follows.
    const zones: [number, number, number][] = [...rawZones];
    for (let x = 2304; x <= 3392; x += 8) for (let z = 2944; z <= 3584; z += 8) zones.push([0, x, z]);
    const direct = resolveDirectCollisionGrid(grid);
    const labels = direct
        ? labelAreasDirect(zones, direct)
        : labelAreas(zones, (l, x, z) => pf.isTileWalkable(l, x, z),
            (l, x, z, dx, dz) => grid.canTravel(l, x, z, dx, dz, 1, 0, grid.CollisionType.NORMAL));
    if (labels.areas < 0xffff) {
        try { writeLabels(file, source, labels); } catch { /* optional cache */ }
    }
    return publishBuiltAreas(labels);
}
