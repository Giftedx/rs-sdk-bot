// The tiles a player stands on to operate a loc. The rules are the engine's reach rules for a player of size 1
// (server/engine/src/engine/routefinder/ReachStrategy.ts, RectangleBoundary.ts and Rotation.ts). The flags are the
// static collision that the SDK exports from the engine's map load (sdk/collision-data.json), so a bridged tile is
// on its engine level. Map floors (jm2.ts mapTiles) tell open air above level 0 from floor.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tileKey } from './jm2';
import { contentRoot } from './paths';

export type ReachTile = { x: number; z: number; level: number };
export interface Collision { at(x: number, z: number, level: number): number; floor(x: number, z: number, level: number): boolean }
export interface ReachLoc extends ReachTile { shape: number; angle: number; width: number; length: number; forceapproach: number }

const NULL = 0x7fffffff; // a tile in a zone the engine did not allocate
const WALL_N = 0x2, WALL_E = 0x8, WALL_S = 0x20, WALL_W = 0x80;
const WALK_BLOCKED = 0x240100; // LOC | FLOOR_DECORATION | FLOOR
const BLOCK_W = 0x240108, BLOCK_E = 0x240180, BLOCK_S = 0x240102, BLOCK_N = 0x240120;
const ACCESS_N = 0x1, ACCESS_E = 0x2, ACCESS_S = 0x4, ACCESS_W = 0x8;

interface CollisionGrid {
    planes: (Int32Array | undefined)[];
    overflow?: Map<number, number>;
    overflowZones?: Set<number>;
}

const PLANE_SLOTS = 4 * 65536;
const getSquare = (planes: (Int32Array | undefined)[], sqKey: number): Int32Array => {
    let sq = planes[sqKey];
    if (!sq) {
        sq = new Int32Array(4096);
        sq.fill(NULL);
        planes[sqKey] = sq;
    }
    return sq;
};

const markZone = (grid: CollisionGrid, level: number, x: number, z: number): void => {
    if (level >= 0 && level <= 3 && x >= 0 && x < 16384 && z >= 0 && z < 16384) {
        const zx = x & ~7, zz = z & ~7;
        const sq = getSquare(grid.planes, (level << 16) | ((zx >> 6) << 8) | (zz >> 6));
        const lx = zx & 63, lz = zz & 63;
        for (let dz = 0; dz < 8; dz++) {
            const row = ((lz + dz) << 6) | lx;
            sq[row] = 0; sq[row + 1] = 0; sq[row + 2] = 0; sq[row + 3] = 0;
            sq[row + 4] = 0; sq[row + 5] = 0; sq[row + 6] = 0; sq[row + 7] = 0;
        }
        return;
    }
    (grid.overflowZones ??= new Set()).add(tileKey(x & ~7, z & ~7, level));
};

const setTile = (grid: CollisionGrid, level: number, x: number, z: number, flags: number): void => {
    if (level >= 0 && level <= 3 && x >= 0 && x < 16384 && z >= 0 && z < 16384 && (flags | 0) === flags) {
        const sq = getSquare(grid.planes, (level << 16) | ((x >> 6) << 8) | (z >> 6));
        sq[((z & 63) << 6) | (x & 63)] = flags;
        return;
    }
    (grid.overflow ??= new Map()).set(tileKey(x, z, level), flags);
};

const wrapCollisionGrid = (grid: CollisionGrid, floors?: ReadonlySet<number>): Collision => {
    const { planes, overflow, overflowZones } = grid;
    return {
        at: (x, z, level) => {
            if (level >= 0 && level <= 3 && x >= 0 && x < 16384 && z >= 0 && z < 16384) {
                if (overflow) {
                    const ov = overflow.get(tileKey(x, z, level));
                    if (ov !== undefined) return ov;
                }
                const sq = planes[(level << 16) | ((x >> 6) << 8) | (z >> 6)];
                return sq ? sq[((z & 63) << 6) | (x & 63)]! : NULL;
            }
            return overflow?.get(tileKey(x, z, level)) ?? (overflowZones?.has(tileKey(x & ~7, z & ~7, level)) ? 0 : NULL);
        },
        floor: (x, z, level) => level === 0 || !floors || floors.has(tileKey(x, z, level)),
    };
};

// Tiles hold their flags. A tile with no row is open when its zone is allocated. Without floors every tile has floor.
export function collisionFrom(data: { tiles: [number, number, number, number][]; zones: [number, number, number][] }, floors?: ReadonlySet<number>): Collision {
    const grid: CollisionGrid = { planes: new Array<Int32Array | undefined>(PLANE_SLOTS) };
    // Zones first so tile flags overwrite the open-zone zero sentinel.
    for (let i = 0; i < data.zones.length; i++) {
        const row = data.zones[i]!;
        markZone(grid, row[0], row[1], row[2]);
    }
    for (let i = 0; i < data.tiles.length; i++) {
        const row = data.tiles[i]!;
        setTile(grid, row[0], row[1], row[2], row[3]);
    }
    return wrapCollisionGrid(grid, floors);
}

const ZONES_KEY = Buffer.from('"zones":');
const TILES_KEY = Buffer.from('"tiles":');

function findJsonArrayStart(buf: Buffer, key: Buffer): number {
    let idx = buf.indexOf(key);
    while (idx >= 0) {
        let prev = idx - 1;
        while (prev >= 0 && buf[prev]! <= 32) prev--;
        if (prev >= 0 && (buf[prev] === 123 /* '{' */ || buf[prev] === 44 /* ',' */)) {
            let p = idx + key.length;
            while (p < buf.length && buf[p]! <= 32) p++;
            if (p < buf.length && buf[p] === 91 /* '[' */) return p + 1;
        }
        idx = buf.indexOf(key, idx + key.length);
    }
    return -1;
}

// Fast ASCII scanner for sdk/collision-data.json ("zones":[[l,x,z],...], "tiles":[[l,x,z,f],...]).
// Returns null on any unexpected token so loadCollision cleanly falls back to JSON.parse.
function parseCollisionBuffer(buf: Buffer): CollisionGrid | null {
    const zonesPos = findJsonArrayStart(buf, ZONES_KEY);
    const tilesPos = findJsonArrayStart(buf, TILES_KEY);
    if (zonesPos < 0 || tilesPos < 0) return null;

    const len = buf.length;
    const planes = new Array<Int32Array | undefined>(PLANE_SLOTS);
    const grid: CollisionGrid = { planes };

    const scanSection = (start: number, arity: 3 | 4): boolean => {
        let p = start;
        while (p < len && buf[p]! <= 32) p++;
        if (p < len && buf[p] === 93 /* ']' */) return true;
        let lastSqKey = -1;
        let lastSq: Int32Array | undefined;
        while (p < len) {
            if (buf[p] !== 91 /* '[' */) return false;
            p++;
            // v0 (level)
            while (p < len && buf[p]! <= 32) p++;
            if (p >= len) return false;
            let neg = false;
            if (buf[p] === 45) { neg = true; p++; }
            if (p >= len) return false;
            let d = buf[p]! - 48;
            if (d < 0 || d > 9) return false;
            let v0 = d;
            for (p++; p < len; p++) { d = buf[p]! - 48; if (d < 0 || d > 9) break; v0 = v0 * 10 + d; }
            if (neg) v0 = -v0;
            while (p < len && buf[p]! <= 32) p++;
            if (p >= len || buf[p] !== 44) return false;
            p++;

            // v1 (x)
            while (p < len && buf[p]! <= 32) p++;
            if (p >= len) return false;
            neg = false;
            if (buf[p] === 45) { neg = true; p++; }
            if (p >= len) return false;
            d = buf[p]! - 48;
            if (d < 0 || d > 9) return false;
            let v1 = d;
            for (p++; p < len; p++) { d = buf[p]! - 48; if (d < 0 || d > 9) break; v1 = v1 * 10 + d; }
            if (neg) v1 = -v1;
            while (p < len && buf[p]! <= 32) p++;
            if (p >= len || buf[p] !== 44) return false;
            p++;

            // v2 (z)
            while (p < len && buf[p]! <= 32) p++;
            if (p >= len) return false;
            neg = false;
            if (buf[p] === 45) { neg = true; p++; }
            if (p >= len) return false;
            d = buf[p]! - 48;
            if (d < 0 || d > 9) return false;
            let v2 = d;
            for (p++; p < len; p++) { d = buf[p]! - 48; if (d < 0 || d > 9) break; v2 = v2 * 10 + d; }
            if (neg) v2 = -v2;
            while (p < len && buf[p]! <= 32) p++;

            if (arity === 3) {
                if (p >= len || buf[p] !== 93) return false;
                p++;
                if (v0 >= 0 && v0 <= 3 && v1 >= 0 && v1 < 16384 && v2 >= 0 && v2 < 16384) {
                    const zx = v1 & ~7, zz = v2 & ~7;
                    const sqKey = (v0 << 16) | ((zx >> 6) << 8) | (zz >> 6);
                    let sq = sqKey === lastSqKey ? lastSq : undefined;
                    if (!sq) { sq = getSquare(planes, sqKey); lastSqKey = sqKey; lastSq = sq; }
                    const lx = zx & 63, lz = zz & 63;
                    for (let dz = 0; dz < 8; dz++) {
                        const row = ((lz + dz) << 6) | lx;
                        sq[row] = 0; sq[row + 1] = 0; sq[row + 2] = 0; sq[row + 3] = 0;
                        sq[row + 4] = 0; sq[row + 5] = 0; sq[row + 6] = 0; sq[row + 7] = 0;
                    }
                } else {
                    markZone(grid, v0, v1, v2);
                }
            } else {
                if (p >= len || buf[p] !== 44) return false;
                p++;
                while (p < len && buf[p]! <= 32) p++;
                if (p >= len) return false;
                neg = false;
                if (buf[p] === 45) { neg = true; p++; }
                if (p >= len) return false;
                d = buf[p]! - 48;
                if (d < 0 || d > 9) return false;
                let v3 = d;
                for (p++; p < len; p++) { d = buf[p]! - 48; if (d < 0 || d > 9) break; v3 = v3 * 10 + d; }
                if (neg) v3 = -v3;
                while (p < len && buf[p]! <= 32) p++;
                if (p >= len || buf[p] !== 93) return false;
                p++;
                if (v0 >= 0 && v0 <= 3 && v1 >= 0 && v1 < 16384 && v2 >= 0 && v2 < 16384 && (v3 | 0) === v3) {
                    const sqKey = (v0 << 16) | ((v1 >> 6) << 8) | (v2 >> 6);
                    let sq = sqKey === lastSqKey ? lastSq : undefined;
                    if (!sq) { sq = getSquare(planes, sqKey); lastSqKey = sqKey; lastSq = sq; }
                    sq[((v2 & 63) << 6) | (v1 & 63)] = v3;
                } else {
                    setTile(grid, v0, v1, v2, v3);
                }
            }

            while (p < len && buf[p]! <= 32) p++;
            if (p >= len) return false;
            const sep = buf[p]!;
            if (sep === 44 /* ',' */) {
                p++;
                while (p < len && buf[p]! <= 32) p++;
                continue;
            }
            if (sep === 93 /* ']' */) return true;
            return false;
        }
        return false;
    };

    if (!scanSection(zonesPos, 3)) return null;
    if (!scanSection(tilesPos, 4)) return null;
    return grid;
}

let cachedCollisionFile: { path: string; mtimeMs: number; size: number; grid: CollisionGrid } | undefined;

export function loadCollision(floors?: ReadonlySet<number>, file = join(contentRoot(), '..', '..', 'sdk', 'collision-data.json')): Collision | undefined {
    if (!existsSync(file)) return undefined;
    const abs = resolve(file);
    const st = statSync(abs);
    if (cachedCollisionFile && cachedCollisionFile.path === abs && cachedCollisionFile.mtimeMs === st.mtimeMs && cachedCollisionFile.size === st.size) {
        return wrapCollisionGrid(cachedCollisionFile.grid, floors);
    }
    const buf = readFileSync(abs);
    const grid = parseCollisionBuffer(buf);
    if (!grid) return collisionFrom(JSON.parse(buf.toString('utf8')), floors);
    cachedCollisionFile = { path: abs, mtimeMs: st.mtimeMs, size: st.size, grid };
    return wrapCollisionGrid(grid, floors);
}

// forceapproach=<side> in a .loc config: the side the player must stand on (tools/pack/config/LocConfig.ts).
export function forceApproachFlags(side: string | undefined): number {
    const open = { north: ACCESS_N, east: ACCESS_E, south: ACCESS_S, west: ACCESS_W }[side ?? ''];
    return open === undefined ? 0 : 0b1111 & ~open;
}

const rotateAccess = (angle: number, flags: number) => angle === 0 ? flags : (((flags << angle) & 0xf) | (flags >>> (4 - angle))) >>> 0;

function reachWall(f: number, sx: number, sz: number, dx: number, dz: number, shape: number, angle: number): boolean {
    const w = sx === dx - 1 && sz === dz, e = sx === dx + 1 && sz === dz, n = sx === dx && sz === dz + 1, s = sx === dx && sz === dz - 1;
    const open = (mask: number) => (f & mask) === 0;
    if (shape === 0) {
        if (angle === 0) return w || (n && open(BLOCK_N)) || (s && open(BLOCK_S));
        if (angle === 1) return n || (w && open(BLOCK_W)) || (e && open(BLOCK_E));
        if (angle === 2) return e || (n && open(BLOCK_N)) || (s && open(BLOCK_S));
        return s || (w && open(BLOCK_W)) || (e && open(BLOCK_E));
    }
    if (shape === 2) {
        if (angle === 0) return w || n || (e && open(BLOCK_E)) || (s && open(BLOCK_S));
        if (angle === 1) return (w && open(BLOCK_W)) || n || e || (s && open(BLOCK_S));
        if (angle === 2) return (w && open(BLOCK_W)) || (n && open(BLOCK_N)) || e || s;
        return w || (n && open(BLOCK_N)) || (e && open(BLOCK_E)) || s;
    }
    if (shape === 9) return (n && open(WALL_S)) || (s && open(WALL_N)) || (w && open(WALL_E)) || (e && open(WALL_W));
    return false;
}

function reachWallDecor(f: number, sx: number, sz: number, dx: number, dz: number, shape: number, angle: number): boolean {
    const w = sx === dx - 1 && sz === dz, e = sx === dx + 1 && sz === dz, n = sx === dx && sz === dz + 1, s = sx === dx && sz === dz - 1;
    const open = (mask: number) => (f & mask) === 0;
    if (shape === 6 || shape === 7) {
        const rot = shape === 7 ? (angle + 2) & 0x3 : angle;
        if (rot === 0) return (e && open(WALL_W)) || (s && open(WALL_N));
        if (rot === 1) return (w && open(WALL_E)) || (s && open(WALL_N));
        if (rot === 2) return (w && open(WALL_E)) || (n && open(WALL_S));
        return (e && open(WALL_W)) || (n && open(WALL_S));
    }
    if (shape === 8) return (n && open(WALL_S)) || (s && open(WALL_N)) || (w && open(WALL_E)) || (e && open(WALL_W));
    return false;
}

// ReachStrategy.reached for srcSize 1.
export function reaches(c: Collision, sx: number, sz: number, loc: ReachLoc): boolean {
    const { x: dx, z: dz, level, shape, angle } = loc;
    const f = c.at(sx, sz, level);
    if ((shape >= 0 && shape <= 3) || shape === 9) return (sx === dx && sz === dz) || reachWall(f, sx, sz, dx, dz, shape, angle);
    if (shape < 9) return (sx === dx && sz === dz) || reachWallDecor(f, sx, sz, dx, dz, shape, angle);
    if (shape !== 10 && shape !== 11 && shape !== 22) return false;
    const w = angle & 1 ? loc.length : loc.width, l = angle & 1 ? loc.width : loc.length;
    const east = dx + w - 1, north = dz + l - 1, access = rotateAccess(angle, loc.forceapproach);
    if (sx >= dx && sx <= east && sz >= dz && sz <= north) return true;
    if (sx === dx - 1 && sz >= dz && sz <= north && (f & WALL_E) === 0 && (access & ACCESS_W) === 0) return true;
    if (sx === east + 1 && sz >= dz && sz <= north && (f & WALL_W) === 0 && (access & ACCESS_E) === 0) return true;
    if (sz + 1 === dz && sx >= dx && sx <= east && (f & WALL_N) === 0 && (access & ACCESS_S) === 0) return true;
    return sz === north + 1 && sx >= dx && sx <= east && (f & WALL_S) === 0 && (access & ACCESS_N) === 0;
}

const standable = (c: Collision, x: number, z: number, level: number) => (c.at(x, z, level) & WALK_BLOCKED) === 0 && c.floor(x, z, level);
const step = (c: Collision, x: number, z: number, level: number, block: number) => (c.at(x, z, level) & block) === 0 && c.floor(x, z, level);

// The standable tiles, within one tile of the loc, from which the engine lets the player operate it.
export function approachTiles(c: Collision, loc: ReachLoc): ReachTile[] {
    const w = loc.angle & 1 ? loc.length : loc.width, l = loc.angle & 1 ? loc.width : loc.length;
    const out: ReachTile[] = [];
    for (let z = loc.z - 1; z <= loc.z + l; z++) for (let x = loc.x - 1; x <= loc.x + w; x++) {
        if (standable(c, x, z, loc.level) && reaches(c, x, z, loc)) out.push({ x, z, level: loc.level });
    }
    return out;
}

// The tiles (tileKey) a walk from t can reach when they are at most `limit`, or null for a larger region. Such a
// closed pocket is the open middle of a log (the Karamja river log, the coal trucks log): no walk ends there.
export function smallRegion(c: Collision, t: ReachTile, limit = 4): number[] | null {
    const seen = new Set<number>([tileKey(t.x, t.z, t.level)]), todo: ReachTile[] = [t];
    while (todo.length) {
        const { x, z, level } = todo.pop()!;
        for (const [nx, nz, block] of [[x - 1, z, BLOCK_W], [x + 1, z, BLOCK_E], [x, z - 1, BLOCK_S], [x, z + 1, BLOCK_N]] as const) {
            const k = tileKey(nx, nz, level);
            if (seen.has(k) || !step(c, nx, nz, level, block)) continue;
            seen.add(k);
            if (seen.size > limit) return null;
            todo.push({ x: nx, z: nz, level });
        }
    }
    return [...seen];
}
