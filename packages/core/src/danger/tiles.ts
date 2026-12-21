// Packed tile encoding and synchronous floor-grid danger scope management.
import type { Tile } from '../world-types';
import { resolveDirectCollisionGrid, type DirectCollisionGrid } from '../wasm-grid';

// A tile packed into one number (level in bits 28-29, x in 14-27, z in 0-13). The whole-world danger set holds
// about 390,000 tiles for a weak account; as {x,z,level} objects with string keys it cost 320 MB per process.
export const pack = (level: number, x: number, z: number) => (level << 28) | (x << 14) | z;
export const unpack = (k: number): Tile => ({ x: (k >>> 14) & 0x3fff, z: k & 0x3fff, level: k >>> 28 });

// Compact 64x64 chunk bitset for deduplicating packed tiles without allocating a multi-hundred-thousand JS Set.
export class PackedTileSet {
    private chunks = new Map<number, Uint32Array>();
    private extra: Set<number> | null = null;
    private count = 0;

    add(level: number, x: number, z: number): void {
        if (level >= 0 && level <= 3 && x >= 0 && x <= 0x3fff && z >= 0 && z <= 0x3fff) {
            const ck = (level << 16) | ((x >>> 6) << 8) | (z >>> 6);
            let bits = this.chunks.get(ck);
            if (!bits) this.chunks.set(ck, bits = new Uint32Array(128));
            const idx = ((x & 63) << 6) | (z & 63);
            const word = idx >>> 5, mask = 1 << (idx & 31);
            if ((bits[word]! & mask) === 0) {
                bits[word] = bits[word]! | mask;
                this.count++;
            }
            return;
        }
        const k = pack(level, x, z);
        if (!this.extra) this.extra = new Set();
        if (!this.extra.has(k)) { this.extra.add(k); this.count++; }
    }

    toInt32Array(): Int32Array {
        const out = new Int32Array(this.count);
        let pos = 0;
        const keys = [...this.chunks.keys()].sort((a, b) => a - b);
        for (let ki = 0; ki < keys.length; ki++) {
            const ck = keys[ki]!, bits = this.chunks.get(ck)!;
            const level = ck >>> 16, bx = ((ck >>> 8) & 0xff) << 6, bz = (ck & 0xff) << 6;
            for (let w = 0; w < 128; w++) {
                let v = bits[w]!;
                while (v) {
                    const bit = 31 - Math.clz32(v & -v);
                    const idx = (w << 5) | bit;
                    out[pos++] = pack(level, bx + (idx >>> 6), bz + (idx & 63));
                    v &= v - 1;
                }
            }
        }
        if (this.extra) for (const k of this.extra) out[pos++] = k;
        this.chunks.clear();
        this.extra?.clear();
        return out;
    }
}

export type FloorGrid = {
    isFlagged(x: number, z: number, level: number, mask: number): boolean;
    changeFloor(x: number, z: number, level: number, add: boolean): void;
    isZoneAllocated?(x: number, z: number, level: number): boolean;
};
const FLOOR = 2097152; // CollisionFlag.FLOOR
const INV_FLOOR = ~FLOOR;
// Runs a synchronous path query with the danger tiles blocked, then opens exactly the tiles it blocked.
// The start and end tiles stay open, so a walk that starts or ends inside an area can still leave or arrive.
// The danger scope a path query runs in: `key` names the closed set, `kept` the tiles of that set left open
// (level,x,z). A keep tile outside the closed set changes no tile of the grid, so it is not in `kept`: the two name
// the closed ground exactly. `closed` holds the packed tiles this scope closed (not kept, and not closed before), and
// `outer` the scope it runs inside: together they are every tile the danger rule changed in the grid
// (world/leg-key.ts keys a saved walk length by the changed tiles near the walk).
export type DangerScope = { key: string; kept: ReadonlySet<string>; closed: Int32Array; outer: DangerScope | null; opened?: Int32Array };
let active: DangerScope | null = null;
export const activeDanger = () => active;
// Scopes whose `closed` Int32Array is strictly ascending: closedOf binary-searches them with zero Set allocation.
const sortedClosedScopes = new WeakSet<DangerScope>();
// Immutable cached danger Int32Arrays (e.g., guardRoute's routeTiles) whose WASM word indices can be compiled once.
// The compiled words belong to one WASM grid instance (resolveDirectCollisionGrid returns one object per instance).
const staticDangerTiles = new WeakSet<Int32Array>();
type CompiledDangerWords = {
    direct: DirectCollisionGrid;
    livePacked: Int32Array;
    liveWords: Uint32Array;
    unallocZones: Int32Array;
    sorted: boolean;
};
const compiledDangerWords = new WeakMap<Int32Array, CompiledDangerWords>();
export function markStaticDangerTiles(tiles: Int32Array): Int32Array {
    staticDangerTiles.add(tiles);
    return tiles;
}
// Immutable cached Tile lists (e.g., guard.ts escapeTiles) safe to memoize per DangerScope in closedOf.
const staticTileLists = new WeakSet<readonly Tile[]>();
export function markStaticTileList<T extends readonly Tile[]>(tiles: T): T {
    staticTileLists.add(tiles);
    return tiles;
}
const EMPTY_CLOSED = new Int32Array(0);

function compileDangerWords(direct: DirectCollisionGrid, packed: Int32Array): CompiledDangerWords {
    const len = packed.length;
    const mem = direct.mem();
    const baseWord = direct.baseWord;
    const livePackedBuf = new Int32Array(len);
    const liveWordsBuf = new Uint32Array(len);
    let liveLen = 0, lastZone = -1, lastZpWord = 0, cSorted = true, cPrev = -2147483649;
    let lastUnallocZone = -1;
    let unallocSet: Set<number> | null = null;
    for (let i = 0; i < len; i++) {
        const k = packed[i]!;
        if (cSorted && k <= cPrev) cSorted = false;
        cPrev = k;
        const level = k >>> 28;
        if (level > 3) continue;
        const x = (k >>> 14) & 0x3fff, z = k & 0x3fff;
        const zk = (level << 22) | ((z >>> 3) << 11) | (x >>> 3);
        if (zk !== lastZone) { lastZone = zk; lastZpWord = mem[baseWord + zk]! >>> 2; }
        if (lastZpWord !== 0) {
            livePackedBuf[liveLen] = k;
            liveWordsBuf[liveLen++] = lastZpWord + ((x & 7) | ((z & 7) << 3));
        } else if (zk !== lastUnallocZone) {
            lastUnallocZone = zk;
            if (!unallocSet) unallocSet = new Set();
            unallocSet.add(zk);
        }
    }
    return {
        direct,
        livePacked: livePackedBuf.slice(0, liveLen),
        liveWords: liveWordsBuf.slice(0, liveLen),
        unallocZones: unallocSet ? Int32Array.from(unallocSet) : EMPTY_CLOSED,
        sorted: cSorted,
    };
}
// Reusable word-index scratch buffer for top-level (non-nested) direct-memory withDanger restores.
let scratchWords = new Uint32Array(0);
function ensureScratchWords(len: number): Uint32Array {
    if (scratchWords.length < len) scratchWords = new Uint32Array(len);
    return scratchWords;
}

export function withDanger<T>(grid: FloorGrid, tiles: readonly Tile[] | Int32Array, keep: readonly Tile[], query: () => T, key = '?'): T {
    const kept = new Set<string>(), outer = active;
    const keepLen = keep.length;
    const k0 = keepLen > 0 ? pack(keep[0]!.level, keep[0]!.x, keep[0]!.z) : -1;
    const k1 = keepLen > 1 ? pack(keep[1]!.level, keep[1]!.x, keep[1]!.z) : -1;
    let open: Set<number> | null = null;
    if (keepLen > 2) {
        open = new Set<number>();
        for (let i = 0; i < keepLen; i++) { const t = keep[i]!; open.add(pack(t.level, t.x, t.z)); }
    }
    const packed = tiles instanceof Int32Array ? tiles : Int32Array.from(tiles, t => pack(t.level, t.x, t.z));
    const len = packed.length;
    let n = 0, sorted = true, prevK = -2147483649;
    const scope: DangerScope = { key, kept, closed: EMPTY_CLOSED, outer };
    active = scope;
    const direct = resolveDirectCollisionGrid(grid);
    if (direct) {
        const mem = direct.mem();
        const baseWord = direct.baseWord;
        const isStatic = tiles instanceof Int32Array && staticDangerTiles.has(tiles);
        let compiled = isStatic ? compiledDangerWords.get(packed) : undefined;
        if (isStatic && compiled) {
            let stale = compiled.direct !== direct;
            if (!stale) {
                const uz = compiled.unallocZones;
                for (let i = 0; i < uz.length; i++) {
                    if (mem[baseWord + uz[i]!] !== 0) { stale = true; break; }
                }
            }
            if (stale) compiled = undefined;
        }
        if (isStatic && !compiled) {
            compiled = compileDangerWords(direct, packed);
            compiledDangerWords.set(packed, compiled);
        }
        const capLen = compiled ? compiled.liveWords.length : len;
        const added = new Int32Array(capLen);
        const addedWords = outer === null ? ensureScratchWords(capLen) : new Uint32Array(capLen);
        try {
            if (compiled) {
                const liveWords = compiled.liveWords;
                const livePacked = compiled.livePacked;
                const liveLen = liveWords.length;
                if (open !== null) {
                    for (let i = 0; i < liveLen; i++) {
                        const k = livePacked[i]!;
                        if (open.has(k)) {
                            kept.add(`${k >>> 28},${(k >>> 14) & 0x3fff},${k & 0x3fff}`);
                            continue;
                        }
                        const wordIdx = liveWords[i]!;
                        const flags = mem[wordIdx]!;
                        if ((flags & FLOOR) === 0) {
                            mem[wordIdx] = flags | FLOOR;
                            added[n] = k;
                            addedWords[n++] = wordIdx;
                        }
                    }
                } else if (keepLen > 0) {
                    for (let i = 0; i < liveLen; i++) {
                        const k = livePacked[i]!;
                        if (k === k0 || k === k1) {
                            kept.add(`${k >>> 28},${(k >>> 14) & 0x3fff},${k & 0x3fff}`);
                            continue;
                        }
                        const wordIdx = liveWords[i]!;
                        const flags = mem[wordIdx]!;
                        if ((flags & FLOOR) === 0) {
                            mem[wordIdx] = flags | FLOOR;
                            added[n] = k;
                            addedWords[n++] = wordIdx;
                        }
                    }
                } else {
                    for (let i = 0; i < liveLen; i++) {
                        const wordIdx = liveWords[i]!;
                        const flags = mem[wordIdx]!;
                        if ((flags & FLOOR) === 0) {
                            mem[wordIdx] = flags | FLOOR;
                            added[n] = livePacked[i]!;
                            addedWords[n++] = wordIdx;
                        }
                    }
                }
                sorted = compiled.sorted;
            } else {
                let lastZone = -1, lastZpWord = 0;
                for (let i = 0; i < len; i++) {
                    const k = packed[i]!;
                    const level = k >>> 28;
                    if (level > 3) continue;
                    const x = (k >>> 14) & 0x3fff, z = k & 0x3fff;
                    const zk = (level << 22) | ((z >>> 3) << 11) | (x >>> 3);
                    if (zk !== lastZone) { lastZone = zk; lastZpWord = mem[baseWord + zk]! >>> 2; }
                    if (lastZpWord === 0) continue;
                    if (open !== null ? open.has(k) : (keepLen > 0 && (k === k0 || k === k1))) {
                        kept.add(`${level},${x},${z}`);
                        continue;
                    }
                    const wordIdx = lastZpWord + ((x & 7) | ((z & 7) << 3));
                    const flags = mem[wordIdx]!;
                    if ((flags & FLOOR) === 0) {
                        mem[wordIdx] = flags | FLOOR;
                        if (sorted && k <= prevK) sorted = false;
                        prevK = k;
                        added[n] = k;
                        addedWords[n++] = wordIdx;
                    }
                }
            }
            scope.closed = added.subarray(0, n);
            if (sorted) sortedClosedScopes.add(scope);
            const result = query();
            if (result && typeof (result as any).then === 'function') throw Error('Danger queries must be synchronous');
            return result;
        } finally {
            const restoreMem = direct.mem();
            for (let i = 0; i < n; i++) {
                const wordIdx = addedWords[i]!;
                restoreMem[wordIdx] = restoreMem[wordIdx]! & INV_FLOOR;
            }
            active = outer;
        }
    }
    const added = new Int32Array(len);
    const hasAlloc = typeof grid.isZoneAllocated === 'function';
    // rsmod.changeFloor calls allocateIfAbsent, which permanently turns an unallocated void zone
    // into open walkable ground once the finally block clears FLOOR. Unallocated zones are already
    // impassable, so never mutate them. Cache the last 8x8 zone across contiguous packed tiles.
    let lastZone = -1, lastAlloc = true;
    const allocated = (x: number, z: number, level: number): boolean => {
        if (!hasAlloc) return true;
        const zk = (level << 22) | ((x >>> 3) << 11) | (z >>> 3);
        if (zk !== lastZone) { lastZone = zk; lastAlloc = grid.isZoneAllocated!(x, z, level); }
        return lastAlloc;
    };
    try {
        for (let i = 0; i < len; i++) {
            const k = packed[i]!;
            const x = (k >>> 14) & 0x3fff, z = k & 0x3fff, level = k >>> 28;
            if (!allocated(x, z, level)) continue;
            if (open !== null ? open.has(k) : (keepLen > 0 && (k === k0 || k === k1))) kept.add(`${level},${x},${z}`);
            else if (!grid.isFlagged(x, z, level, FLOOR)) {
                grid.changeFloor(x, z, level, true);
                if (sorted && k <= prevK) sorted = false;
                prevK = k;
                added[n++] = k;
            }
        }
        scope.closed = added.subarray(0, n);
        if (sorted) sortedClosedScopes.add(scope);
        const result = query();
        if (result && typeof (result as any).then === 'function') throw Error('Danger queries must be synchronous');
        return result;
    } finally {
        for (let i = 0; i < n; i++) { const k = added[i]!; grid.changeFloor((k >>> 14) & 0x3fff, k & 0x3fff, k >>> 28, false); }
        active = outer;
    }
}

// Runs a path query with `open` (packed tiles that the active scopes closed, closedOf) open again: a walk that starts
// on a route landing inside closed ground leaves it as a walk from the route start does (guard.ts escapeTiles). The
// query sees one more scope over the active one, with no closed tiles of its own and `opened` naming the tiles it
// opened: the closed lists of the chain are shared, not copied, and the leg keys (world/pathfinding.ts dangerChanges)
// count the opened tiles, so a length measured with them open is never read back with them shut. The scope is built
// once for each active scope and tag.
const openedScopes = new WeakMap<DangerScope, Map<string, DangerScope>>();
const openedWordsCache = new WeakMap<DangerScope, Map<string, { open: Int32Array; direct: DirectCollisionGrid; words: Uint32Array }>>();
export function withOpened<T>(grid: FloorGrid, open: Int32Array, tag: string, query: () => T): T {
    const outer = active;
    if (!outer || !open.length) return query();
    const direct = resolveDirectCollisionGrid(grid);
    let byTag = openedScopes.get(outer);
    if (!byTag) openedScopes.set(outer, byTag = new Map());
    let top = byTag.get(tag);
    if (direct && top) {
        const cached = openedWordsCache.get(outer)?.get(tag);
        if (cached && cached.open === open && cached.direct === direct) {
            const words = cached.words;
            if (words.length === 0) return query();
            const mem = direct.mem();
            for (let i = 0; i < words.length; i++) {
                const wordIdx = words[i]!;
                mem[wordIdx] = mem[wordIdx]! & INV_FLOOR;
            }
            active = top;
            try {
                const result = query();
                if (result && typeof (result as any).then === 'function') throw Error('Danger queries must be synchronous');
                return result;
            } finally {
                const restoreMem = direct.mem();
                for (let i = 0; i < words.length; i++) {
                    const wordIdx = words[i]!;
                    restoreMem[wordIdx] = restoreMem[wordIdx]! | FLOOR;
                }
                active = outer;
            }
        }
    }
    let opened = open;
    let openedWords: Uint32Array | null = null;
    if (direct) {
        const mem = direct.mem(), baseWord = direct.baseWord;
        const words = new Uint32Array(open.length);
        let keptCount = 0;
        let filtered: number[] | null = null;
        for (let i = 0; i < open.length; i++) {
            const k = open[i]!;
            const level = k >>> 28, x = (k >>> 14) & 0x3fff, z = k & 0x3fff;
            const zp = level <= 3 ? mem[baseWord + ((level << 22) | ((z >>> 3) << 11) | (x >>> 3))]! : 0;
            if (!zp) {
                if (!filtered) { filtered = []; for (let j = 0; j < i; j++) filtered.push(open[j]!); }
            } else {
                if (filtered) filtered.push(k);
                words[keptCount++] = (zp >>> 2) + ((x & 7) | ((z & 7) << 3));
            }
        }
        if (keptCount === 0) return query();
        if (filtered) opened = Int32Array.from(filtered);
        openedWords = words.subarray(0, keptCount);
    } else if (typeof grid.isZoneAllocated === 'function') {
        let filtered: number[] | null = null;
        for (let i = 0; i < open.length; i++) {
            const k = open[i]!;
            if (!grid.isZoneAllocated((k >>> 14) & 0x3fff, k & 0x3fff, k >>> 28)) {
                if (!filtered) { filtered = []; for (let j = 0; j < i; j++) filtered.push(open[j]!); }
            } else if (filtered) filtered.push(k);
        }
        if (filtered) {
            if (!filtered.length) return query();
            opened = Int32Array.from(filtered);
        }
    }
    if (!top) {
        const kept = new Set(outer.kept);
        for (let i = 0; i < opened.length; i++) { const k = opened[i]!; kept.add(`${k >>> 28},${(k >>> 14) & 0x3fff},${k & 0x3fff}`); }
        byTag.set(tag, top = { key: `${outer.key}|open:${tag}`, kept, closed: EMPTY_CLOSED, outer, opened });
    }
    if (direct && openedWords) {
        let byWords = openedWordsCache.get(outer);
        if (!byWords) openedWordsCache.set(outer, byWords = new Map());
        byWords.set(tag, { open, direct, words: openedWords });
        const mem = direct.mem();
        for (let i = 0; i < openedWords.length; i++) {
            const wordIdx = openedWords[i]!;
            mem[wordIdx] = mem[wordIdx]! & INV_FLOOR;
        }
        active = top;
        try {
            const result = query();
            if (result && typeof (result as any).then === 'function') throw Error('Danger queries must be synchronous');
            return result;
        } finally {
            const restoreMem = direct.mem();
            for (let i = 0; i < openedWords.length; i++) {
                const wordIdx = openedWords[i]!;
                restoreMem[wordIdx] = restoreMem[wordIdx]! | FLOOR;
            }
            active = outer;
        }
    }
    for (let i = 0; i < opened.length; i++) { const k = opened[i]!; grid.changeFloor((k >>> 14) & 0x3fff, k & 0x3fff, k >>> 28, false); }
    active = top;
    try {
        const result = query();
        if (result && typeof (result as any).then === 'function') throw Error('Danger queries must be synchronous');
        return result;
    } finally {
        for (let i = 0; i < opened.length; i++) { const k = opened[i]!; grid.changeFloor((k >>> 14) & 0x3fff, k & 0x3fff, k >>> 28, true); }
        active = outer;
    }
}

function binaryHas(arr: Int32Array, target: number): boolean {
    let lo = 0, hi = arr.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const v = arr[mid]!;
        if (v === target) return true;
        if (v < target) lo = mid + 1;
        else hi = mid - 1;
    }
    return false;
}

// The packed tiles of `squares` that the active scopes closed (empty when none, or no scope is active).
const closedSets = new WeakMap<DangerScope, Set<number>>();
const closedScopeMemo = new WeakMap<DangerScope, WeakMap<readonly Tile[], Int32Array>>();
export function closedOf(squares: readonly Tile[]): Int32Array {
    if (!active || !squares.length) return EMPTY_CLOSED;
    const isStatic = staticTileLists.has(squares);
    if (isStatic) {
        const hit = closedScopeMemo.get(active)?.get(squares);
        if (hit !== undefined) return hit;
    }
    let out: Set<number> | null = null;
    for (let s: DangerScope | null = active; s; s = s.outer) {
        if (!s.closed.length) continue;
        if (sortedClosedScopes.has(s)) {
            const arr = s.closed;
            for (let i = 0; i < squares.length; i++) {
                const t = squares[i]!, k = pack(t.level, t.x, t.z);
                if (binaryHas(arr, k)) {
                    if (!out) out = new Set<number>();
                    out.add(k);
                }
            }
            continue;
        }
        let set = closedSets.get(s);
        if (!set) closedSets.set(s, set = new Set(s.closed));
        for (let i = 0; i < squares.length; i++) {
            const t = squares[i]!, k = pack(t.level, t.x, t.z);
            if (set.has(k)) {
                if (!out) out = new Set<number>();
                out.add(k);
            }
        }
    }
    const result = out ? Int32Array.from(out) : EMPTY_CLOSED;
    if (isStatic) {
        let bySquares = closedScopeMemo.get(active);
        if (!bySquares) closedScopeMemo.set(active, bySquares = new WeakMap());
        bySquares.set(squares, result);
    }
    return result;
}
