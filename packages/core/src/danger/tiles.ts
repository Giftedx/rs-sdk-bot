// Packed tile encoding and synchronous floor-grid danger scope management.
import type { Tile } from '../world-types';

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
export function withDanger<T>(grid: FloorGrid, tiles: readonly Tile[] | Int32Array, keep: readonly Tile[], query: () => T, key = '?'): T {
    const kept = new Set<string>(), open = new Set<number>(), outer = active;
    for (let i = 0; i < keep.length; i++) { const t = keep[i]!; open.add(pack(t.level, t.x, t.z)); }
    const packed = tiles instanceof Int32Array ? tiles : Int32Array.from(tiles, t => pack(t.level, t.x, t.z));
    const added = new Int32Array(packed.length);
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
    let n = 0;
    const scope: DangerScope = { key, kept, closed: added.subarray(0, 0), outer };
    active = scope;
    try {
        for (let i = 0; i < packed.length; i++) {
            const k = packed[i]!;
            const x = (k >>> 14) & 0x3fff, z = k & 0x3fff, level = k >>> 28;
            if (!allocated(x, z, level)) continue;
            if (open.has(k)) kept.add(`${level},${x},${z}`);
            else if (!grid.isFlagged(x, z, level, FLOOR)) { grid.changeFloor(x, z, level, true); added[n++] = k; }
        }
        scope.closed = added.subarray(0, n);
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
export function withOpened<T>(grid: FloorGrid, open: Int32Array, tag: string, query: () => T): T {
    const outer = active;
    if (!outer || !open.length) return query();
    let opened = open;
    if (typeof grid.isZoneAllocated === 'function') {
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
    let byTag = openedScopes.get(outer);
    if (!byTag) openedScopes.set(outer, byTag = new Map());
    let top = byTag.get(tag);
    if (!top) {
        const kept = new Set(outer.kept);
        for (let i = 0; i < opened.length; i++) { const k = opened[i]!; kept.add(`${k >>> 28},${(k >>> 14) & 0x3fff},${k & 0x3fff}`); }
        byTag.set(tag, top = { key: `${outer.key}|open:${tag}`, kept, closed: new Int32Array(0), outer, opened });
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

// The packed tiles of `squares` that the active scopes closed (empty when none, or no scope is active).
const closedSets = new WeakMap<DangerScope, Set<number>>();
export function closedOf(squares: readonly Tile[]): Int32Array {
    if (!active || !squares.length) return new Int32Array(0);
    const out = new Set<number>();
    for (let s: DangerScope | null = active; s; s = s.outer) {
        if (!s.closed.length) continue;
        let set = closedSets.get(s);
        if (!set) closedSets.set(s, set = new Set(s.closed));
        for (const t of squares) { const k = pack(t.level, t.x, t.z); if (set.has(k)) out.add(k); }
    }
    return Int32Array.from(out);
}
