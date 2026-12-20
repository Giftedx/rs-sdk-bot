// Danger tile region generation and route/walk collision guarding.
import type { Account, Tile } from '../world-types';
import { npcAttackStyles } from '../../../knowledge/src/npc-attack-styles';
import { accountCombatLevel, inWilderness, loadHunters, type Hunter } from './catalog';
import { harmThreats, npcReachMask, routeHarmKeep, routeHarmSet, type NpcReachMask, type WalkThreat } from './exposure';
import { hasProtectMelee, isDeadlyWithCombat, meleeOnly } from './threat';
import { activeDanger, markStaticDangerTiles, markStaticTileList, pack, PackedTileSet, unpack, withDanger, type FloorGrid } from './tiles';

// A square at least this wide (reach + 1) closes only the tiles its monster can walk to or hit (exposure.ts npcReach):
// the King black dragon (wanderrange 30, huntrange 20) at 2716,9817 has a square of 51 tiles each way, which covers the
// Temple of Ikov dungeon on the other side of the lair walls and closed the only way out of the pocket below the Ikov
// dark stairs (packages/core/test/world.data.test.ts). A narrower square closes all its tiles: its floods would cost
// more than they open.
export const WIDE_DANGER_SQUARE = 10, DISTANT_HIT_RANGE = 10;
let doorAt: ((level: number, x: number, z: number) => { angle: number; shape: number; blockrange?: boolean } | undefined) | undefined;
// The door shapes for the floods (rs-sdk pathfinding getDoorAt): world/pathfinding.ts registers them when it loads.
export const setDangerDoorAt = (f: NonNullable<typeof doorAt>) => { doorAt = f; };
const SPAWN_THREATS_LIMIT = 2048;
const spawnThreats = new Map<string, WalkThreat>();

function spawnThreatFor(h: Hunter, s: Tile, r: number, hitRange: number): WalkThreat {
    const key = `${h.id ?? h.name}|${s.level},${s.x},${s.z}`;
    let t = spawnThreats.get(key);
    if (!t) {
        if (spawnThreats.size >= SPAWN_THREATS_LIMIT) {
            const oldest = spawnThreats.keys().next().value;
            if (oldest !== undefined) spawnThreats.delete(oldest);
        }
        t = { id: h.id ?? -1, name: h.name, x: s.x, z: s.z, level: s.level, r, vislevel: h.combat, tooStrong: h.tooStrong ?? true, distant: false, hitRange, maxHit: 0, attackRoll: 0, attackRate: 4 };
        spawnThreats.set(key, t);
    }
    return t;
}

// The flood mask of a wide square on `grid`, or null (every tile counts) when the grid cannot flood or a danger scope
// is active (its closed floor would cut the flood short).
function spawnReachMask(grid: FloorGrid | undefined): NpcReachMask | null {
    if (!grid || typeof (grid as { canTravel?: unknown }).canTravel !== 'function' || activeDanger()) return null;
    return npcReachMask(grid as Parameters<typeof npcReachMask>[0], (l, x, z) => doorAt?.(l, x, z));
}

const WALK_COMBAT_SKILLS = ['attack', 'strength', 'defence', 'hitpoints', 'prayer', 'ranged', 'magic'] as const;

// Minimal Account projection containing only the fields read by guardWalk (dangerSet + escapeTiles).
// Avoids cloning visibleLocs/items/varps over HTTP and keeps walk query cache keys stable across inventory/non-combat changes.
export function walkDangerAccount(acct: Account): Account {
    const pickSkills = (src: Record<string, number> | undefined): Record<string, number> => {
        const out: Record<string, number> = {};
        if (!src) return out;
        for (let i = 0; i < WALK_COMBAT_SKILLS.length; i++) {
            const k = WALK_COMBAT_SKILLS[i]!;
            const v = src[k];
            if (v !== undefined) out[k] = v;
        }
        return out;
    };
    return {
        skills: pickSkills(acct.skills),
        ...(acct.baseSkills ? { baseSkills: pickSkills(acct.baseSkills) } : {}),
        ...(acct.combatLevel !== undefined ? { combatLevel: acct.combatLevel } : {}),
        varps: {},
        items: [],
    };
}

// Danger tiles (deadly hunters) for this account inside a box, one margin tile past each monster's reach, packed.
// With `grid` a wide square keeps only the tiles its monster reaches (spawnReachMask).
export function dangerSet(acct: Account, level: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }, list?: readonly Hunter[], grid?: FloorGrid): Int32Array {
    const defaultList = loadHunters();
    const useDefault = list === undefined || list === defaultList;
    if (useDefault && level >= 0 && level < 4) {
        const lvl = deadlySpawnsForDefault(acct)[level];
        if (!lvl) return EMPTY_TILES;
        const { xs, zs, rs, hitRanges, hunters, maxR } = lvl;
        const minSearchX = box.minX - maxR, maxSearchX = box.maxX + maxR;
        let lo = 0, hi = xs.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (xs[mid]! < minSearchX) lo = mid + 1;
            else hi = mid;
        }
        let out: PackedTileSet | null = null;
        let maskFor: NpcReachMask | null | undefined;
        for (let i = lo; i < xs.length; i++) {
            const sx = xs[i]!;
            if (sx > maxSearchX) break;
            const r = rs[i]!;
            if (sx + r < box.minX || sx - r > box.maxX) continue;
            const sz = zs[i]!;
            if (sz + r < box.minZ || sz - r > box.maxZ) continue;
            if (!out) out = new PackedTileSet();
            if (maskFor === undefined) maskFor = spawnReachMask(grid);
            const isWide = maskFor !== null && r >= WIDE_DANGER_SQUARE;
            const mask = isWide ? maskFor!(spawnThreatFor(hunters[i]!, { x: sx, z: sz, level }, r, hitRanges[i]!)) : null;
            const xLo = Math.max(0, sx - r), xHi = sx + r;
            const zLo = Math.max(0, sz - r), zHi = sz + r;
            if (!mask) {
                for (let x = xLo; x <= xHi; x++) for (let z = zLo; z <= zHi; z++) out.add(level, x, z);
            } else {
                const side = 2 * r + 1, ox = r - sx, oz = r - sz;
                for (let x = xLo; x <= xHi; x++) {
                    const rowBase = (x + ox) * side;
                    for (let z = zLo; z <= zHi; z++) {
                        const bitIdx = rowBase + z + oz;
                        if ((mask[bitIdx >>> 3]! & (1 << (bitIdx & 7))) !== 0) out.add(level, x, z);
                    }
                }
            }
        }
        return out ? out.toInt32Array() : EMPTY_TILES;
    }
    const styles = npcAttackStyles(), out = new PackedTileSet(), maskFor = spawnReachMask(grid);
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    for (const h of list ?? defaultList) {
        if (!isDeadlyWithCombat(h, combat, hitpoints, prayerProtected, styles)) continue;
        const r = h.reach + 1;
        const isWide = maskFor !== null && r >= WIDE_DANGER_SQUARE;
        const hitRange = isWide ? (meleeOnly(h, styles) ? 1 : DISTANT_HIT_RANGE) : 1;
        const side = 2 * r + 1;
        for (const s of h.spawns) {
            if (s.level !== level || s.x + r < box.minX || s.x - r > box.maxX || s.z + r < box.minZ || s.z - r > box.maxZ) continue;
            const mask = isWide ? maskFor(spawnThreatFor(h, s, r, hitRange)) : null;
            const xLo = Math.max(0, s.x - r), xHi = s.x + r;
            const zLo = Math.max(0, s.z - r), zHi = s.z + r;
            if (!mask) {
                for (let x = xLo; x <= xHi; x++) for (let z = zLo; z <= zHi; z++) out.add(level, x, z);
            } else {
                const ox = r - s.x, oz = r - s.z;
                for (let x = xLo; x <= xHi; x++) {
                    const rowBase = (x + ox) * side;
                    for (let z = zLo; z <= zHi; z++) {
                        const bitIdx = rowBase + z + oz;
                        if ((mask[bitIdx >>> 3]! & (1 << (bitIdx & 7))) !== 0) out.add(level, x, z);
                    }
                }
            }
        }
    }
    return out.toInt32Array();
}
export const dangerTiles = (acct: Account, level: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }, list = loadHunters()): Tile[] =>
    Array.from(dangerSet(acct, level, box, list), unpack);

// Names the account's deadly hunters; accounts with the same key get the same closed tiles.
const DANGER_KEY_CACHE_LIMIT = 128;
let defaultHuntersRef: readonly Hunter[] | null = null;
const dangerKeyMemo = new Map<string, string>();
type LevelDeadlySpawns = { xs: Int32Array; zs: Int32Array; rs: Uint16Array; hitRanges: Uint8Array; hunters: (Hunter | null)[]; maxR: number; escapeCache: Map<number, Tile[]> };
const DEADLY_SPAWN_CACHE_LIMIT = 16;
const ESCAPE_TILE_CACHE_LIMIT = 2048;
const EMPTY_ESCAPE_TILES: Tile[] = markStaticTileList(Object.freeze([]) as unknown as Tile[]);
const deadlySpawnsByKey = new Map<string, (LevelDeadlySpawns | null)[]>();

function dangerKey(acct: Account, list?: readonly Hunter[]): string {
    const defaultList = loadHunters();
    const useDefault = list === undefined || list === defaultList;
    if (useDefault && defaultHuntersRef !== defaultList) {
        defaultHuntersRef = defaultList;
        dangerKeyMemo.clear();
        deadlySpawnsByKey.clear();
    }
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    const memoKey = useDefault ? `${combat}:${hitpoints}:${prayerProtected ? 1 : 0}` : '';
    if (useDefault) {
        const hit = dangerKeyMemo.get(memoKey);
        if (hit !== undefined) return hit;
    }
    const activeList = useDefault ? defaultList : list!;
    const styles = npcAttackStyles();
    const indices: number[] = [];
    for (let i = 0; i < activeList.length; i++) if (isDeadlyWithCombat(activeList[i]!, combat, hitpoints, prayerProtected, styles)) indices.push(i);
    const out = indices.length ? indices.join('.') : 'none';
    if (useDefault) {
        if (dangerKeyMemo.size >= DANGER_KEY_CACHE_LIMIT) dangerKeyMemo.delete(dangerKeyMemo.keys().next().value!);
        dangerKeyMemo.set(memoKey, out);
    }
    return out;
}

function deadlySpawnsForDefault(acct: Account): (LevelDeadlySpawns | null)[] {
    const key = dangerKey(acct);
    let levels = deadlySpawnsByKey.get(key);
    if (levels) {
        deadlySpawnsByKey.delete(key);
        deadlySpawnsByKey.set(key, levels);
        return levels;
    }
    const list = loadHunters(), styles = npcAttackStyles();
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    const buckets: { x: number; z: number; r: number; hitRange: number; hunter: Hunter | null }[][] = [[], [], [], []];
    for (let i = 0; i < list.length; i++) {
        const h = list[i]!;
        if (!isDeadlyWithCombat(h, combat, hitpoints, prayerProtected, styles)) continue;
        const r = h.reach + 1;
        const isWide = r >= WIDE_DANGER_SQUARE;
        const hitRange = isWide ? (meleeOnly(h, styles) ? 1 : DISTANT_HIT_RANGE) : 1;
        const hunter = isWide ? h : null;
        for (let j = 0; j < h.spawns.length; j++) {
            const s = h.spawns[j]!;
            if (s.level >= 0 && s.level < 4) buckets[s.level]!.push({ x: s.x, z: s.z, r, hitRange, hunter });
        }
    }
    levels = buckets.map(arr => {
        if (!arr.length) return null;
        arr.sort((a, b) => a.x - b.x || a.z - b.z);
        const xs = new Int32Array(arr.length), zs = new Int32Array(arr.length), rs = new Uint16Array(arr.length), hitRanges = new Uint8Array(arr.length);
        const hunters: (Hunter | null)[] = new Array(arr.length);
        let maxR = 0;
        for (let i = 0; i < arr.length; i++) {
            const e = arr[i]!;
            xs[i] = e.x; zs[i] = e.z; rs[i] = e.r; hitRanges[i] = e.hitRange; hunters[i] = e.hunter;
            if (e.r > maxR) maxR = e.r;
        }
        return { xs, zs, rs, hitRanges, hunters, maxR, escapeCache: new Map() };
    });
    if (deadlySpawnsByKey.size >= DEADLY_SPAWN_CACHE_LIMIT) deadlySpawnsByKey.delete(deadlySpawnsByKey.keys().next().value!);
    deadlySpawnsByKey.set(key, levels);
    return levels;
}

// The account fields that guardRoute and escapeTiles read, as one key: two accounts with the same key get the same
// closed ground for every route search.
export function routeDangerAccountKey(acct: Account): string {
    const deadly = dangerKey(acct);
    return acct.avoidHarm ? `${deadly}|harm:${accountCombatLevel(acct)}:${harmThreats(acct.avoidHarm).key}` : deadly;
}

// The deadly ground around `at`: every danger square that holds it. An account that already stands there may walk
// out through it (a hunter spawn inside Catherby otherwise closes every walk from the beach).
export function escapeTiles(acct: Account, at: Tile, list?: readonly Hunter[]): Tile[] {
    const defaultList = loadHunters();
    if ((list === undefined || list === defaultList) && at.level >= 0 && at.level < 4) {
        const lvl = deadlySpawnsForDefault(acct)[at.level];
        if (!lvl) return EMPTY_ESCAPE_TILES;
        const canCache = at.x >= 0 && at.x <= 0x3fff && at.z >= 0 && at.z <= 0x3fff;
        const pk = canCache ? pack(at.level, at.x, at.z) : -1;
        if (canCache) {
            const cached = lvl.escapeCache.get(pk);
            if (cached !== undefined) return cached;
        }
        const { xs, zs, rs, maxR } = lvl;
        const minX = at.x - maxR, maxX = at.x + maxR;
        let lo = 0, hi = xs.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (xs[mid]! < minX) lo = mid + 1;
            else hi = mid;
        }
        let out: Map<number, Tile> | null = null;
        for (let i = lo; i < xs.length; i++) {
            const sx = xs[i]!;
            if (sx > maxX) break;
            const r = rs[i]!;
            if (Math.abs(sx - at.x) > r) continue;
            const sz = zs[i]!;
            if (Math.abs(sz - at.z) > r) continue;
            if (!out) out = new Map<number, Tile>();
            for (let x = sx - r; x <= sx + r; x++) for (let z = sz - r; z <= sz + r; z++) {
                const k = pack(at.level, x, z);
                if (!out.has(k)) out.set(k, { x, z, level: at.level });
            }
        }
        const result = out ? markStaticTileList(Object.freeze([...out.values()]) as unknown as Tile[]) : EMPTY_ESCAPE_TILES;
        if (canCache) {
            if (lvl.escapeCache.size >= ESCAPE_TILE_CACHE_LIMIT) {
                const oldest = lvl.escapeCache.keys().next().value;
                if (oldest !== undefined) lvl.escapeCache.delete(oldest);
            }
            lvl.escapeCache.set(pk, result);
        }
        return result;
    }
    const activeList = list ?? defaultList;
    const styles = npcAttackStyles(), out = new Map<number, Tile>();
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    for (const h of activeList) {
        if (!isDeadlyWithCombat(h, combat, hitpoints, prayerProtected, styles)) continue;
        const r = h.reach + 1;
        for (const s of h.spawns) {
            if (s.level !== at.level || Math.abs(s.x - at.x) > r || Math.abs(s.z - at.z) > r) continue;
            for (let x = s.x - r; x <= s.x + r; x++) for (let z = s.z - r; z <= s.z + r; z++) {
                const k = pack(at.level, x, z);
                if (!out.has(k)) out.set(k, { x, z, level: at.level });
            }
        }
    }
    return [...out.values()];
}

const WORLD = { minX: 0, maxX: 16383, minZ: 0, maxZ: 16383 };
const ROUTE_TILES_LIMIT = 8;
const routeTiles = new Map<string, Int32Array>();
// Closes the account's deadly ground on every level for a whole route search. The tile set does not depend
// on the route, so measured legs stay valid for every route with the same key.
export function guardRoute<T>(grid: FloorGrid, acct: Account, keep: readonly Tile[], query: () => T): T {
    const key = dangerKey(acct);
    let tiles = routeTiles.get(key);
    if (tiles) {
        routeTiles.delete(key);
        routeTiles.set(key, tiles);
    } else {
        const parts = [0, 1, 2, 3].map(l => dangerSet(acct, l, WORLD, undefined, grid)), all = new Int32Array(parts.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const p of parts) { all.set(p, at); at += p.length; }
        // Sort in ascending packed (level, x, z) order once so withDanger keeps zone cache locality and closedOf
        // binary-searches s.closed directly without allocating a 390k-entry Set on every search.
        all.sort();
        markStaticDangerTiles(all);
        if (routeTiles.size >= ROUTE_TILES_LIMIT) {
            const oldest = routeTiles.keys().next().value;
            if (oldest !== undefined) routeTiles.delete(oldest);
        }
        routeTiles.set(key, tiles = all);
    }
    // The start (keep[0]) may leave the zone it stands in. Those legs get their own cache key.
    const start = keep[0], out = start ? escapeTiles(acct, start) : [];
    const deadlyKey = out.length ? `${key}|from:${start!.level},${start!.x},${start!.z}` : key;
    if (!acct.avoidHarm) return withDanger(grid, tiles, [...keep, ...out], query, deadlyKey);
    // A route search for an account that avoids harm (walk/harm.ts, a walk whose verdict is not clear) also closes the
    // square of each hunter it names (exposure.ts harmThreats, routeHarmSet); the squares of its start and goal stay open.
    // The harm scope is the inner one: the route labels and scope keys (world/pathfinding.ts) read the inner key.
    const combat = accountCombatLevel(acct), named = harmThreats(acct.avoidHarm), harm = routeHarmKeep(combat, keep, named.list);
    return withDanger(grid, tiles, [...keep, ...out], () => withDanger(grid, routeHarmSet(combat, named.list), [...keep, ...out, ...harm.tiles], query, `${deadlyKey}|harm:${combat}:${named.key}|${harm.key}`), deadlyKey);
}

const EMPTY_TILES = new Int32Array(0);
const WILD_X_MIN = 2944, WILD_X_MAX = 3391, WILD_MARGIN = 128;
const WILD_SURF_Z_MIN = 3520, WILD_SURF_Z_MAX = 4000, WILD_SURF_Z_END = 6400;
const WILD_UNDER_Z_MIN = 9920, WILD_UNDER_Z_MAX = 10400, WILD_UNDER_Z_END = 12800;
const wildBorders = new Map<number, Int32Array>();

function cachedWildernessBorder(level: number, zMin: number, zMax: number): Int32Array {
    const key = (level << 1) | (zMin >= WILD_SURF_Z_END ? 1 : 0);
    let tiles = wildBorders.get(key);
    if (tiles) return tiles;
    const out = new PackedTileSet();
    for (let x = WILD_X_MIN; x <= WILD_X_MAX; x++) out.add(level, x, zMin);
    for (let z = zMin + 1; z <= zMax; z++) {
        out.add(level, WILD_X_MIN, z);
        out.add(level, WILD_X_MAX, z);
    }
    tiles = out.toInt32Array();
    wildBorders.set(key, tiles);
    return tiles;
}

// Closes the Wilderness perimeter for any single-plane walk whose start and destination are both outside
// the Wilderness (matching catalog.ts wildernessLevel), so overland walks near Edgeville/Ice Mountain/Burthorpe
// never take shortcuts through Level 1 Wilderness while intentional entry/exit walks remain unobstructed.
function wildernessBorder(from: Tile, to: Tile, box: { minX: number; maxX: number; minZ: number; maxZ: number }): Int32Array {
    if (from.level !== to.level || inWilderness(from.x, from.z) || inWilderness(to.x, to.z)) return EMPTY_TILES;
    if (box.maxX + WILD_MARGIN < WILD_X_MIN || box.minX - WILD_MARGIN > WILD_X_MAX) return EMPTY_TILES;
    if (from.z < WILD_SURF_Z_END && to.z < WILD_SURF_Z_END && box.maxZ + WILD_MARGIN >= WILD_SURF_Z_MIN) {
        return cachedWildernessBorder(from.level, WILD_SURF_Z_MIN, WILD_SURF_Z_MAX);
    }
    if (from.z >= WILD_SURF_Z_END && to.z >= WILD_SURF_Z_END && box.maxZ + WILD_MARGIN >= WILD_UNDER_Z_MIN && box.minZ < WILD_UNDER_Z_END) {
        return cachedWildernessBorder(from.level, WILD_UNDER_Z_MIN, WILD_UNDER_Z_MAX);
    }
    return EMPTY_TILES;
}

// The danger tiles for a walk from `from` to `to` on one level: the box around both ends plus `pad` tiles.
export function guardWalk<T>(grid: FloorGrid, acct: Account, from: Tile, to: Tile, pad: number, query: () => T): T {
    const box = { minX: Math.min(from.x, to.x) - pad, maxX: Math.max(from.x, to.x) + pad, minZ: Math.min(from.z, to.z) - pad, maxZ: Math.max(from.z, to.z) + pad };
    // Compute dangerSet before entering any withDanger scope so spawnReachMask sees activeDanger() === null.
    const danger = from.level === to.level ? dangerSet(acct, from.level, box, undefined, grid) : EMPTY_TILES;
    const border = wildernessBorder(from, to, box);
    const run = () => withDanger(grid, danger, [from, to, ...escapeTiles(acct, from)], query);
    return border.length ? withDanger(grid, border, [from, to], run, 'wilderness-border') : run();
}
