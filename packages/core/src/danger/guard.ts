// Danger tile region generation and route/walk collision guarding.
import type { Account, Tile } from '../world-types';
import { npcAttackStyles } from '../../../knowledge/src/npc-attack-styles';
import { accountCombatLevel, loadHunters, type Hunter } from './catalog';
import { harmThreats, npcReachMask, routeHarmKeep, routeHarmSet, type NpcReachMask, type WalkThreat } from './exposure';
import { hasProtectMelee, isDeadlyWithCombat, meleeOnly } from './threat';
import { activeDanger, pack, PackedTileSet, unpack, withDanger, type FloorGrid } from './tiles';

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

// Danger tiles (deadly hunters) for this account inside a box, one margin tile past each monster's reach, packed.
// With `grid` a wide square keeps only the tiles its monster reaches (spawnReachMask).
export function dangerSet(acct: Account, level: number, box: { minX: number; maxX: number; minZ: number; maxZ: number }, list = loadHunters(), grid?: FloorGrid): Int32Array {
    const styles = npcAttackStyles(), out = new PackedTileSet(), maskFor = spawnReachMask(grid);
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    for (const h of list) {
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
function dangerKey(acct: Account, list = loadHunters()): string {
    const styles = npcAttackStyles();
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    const indices: number[] = [];
    for (let i = 0; i < list.length; i++) if (isDeadlyWithCombat(list[i]!, combat, hitpoints, prayerProtected, styles)) indices.push(i);
    return indices.length ? indices.join('.') : 'none';
}

// The account fields that guardRoute and escapeTiles read, as one key: two accounts with the same key get the same
// closed ground for every route search.
export function routeDangerAccountKey(acct: Account): string {
    const deadly = dangerKey(acct);
    return acct.avoidHarm ? `${deadly}|harm:${accountCombatLevel(acct)}:${harmThreats(acct.avoidHarm).key}` : deadly;
}

// The deadly ground around `at`: every danger square that holds it. An account that already stands there may walk
// out through it (a hunter spawn inside Catherby otherwise closes every walk from the beach).
export function escapeTiles(acct: Account, at: Tile, list = loadHunters()): Tile[] {
    const styles = npcAttackStyles(), out = new Map<number, Tile>();
    const combat = accountCombatLevel(acct), hitpoints = acct.skills.hitpoints ?? 10;
    const prayerProtected = hasProtectMelee(acct);
    for (const h of list) {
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

// The danger tiles for a walk from `from` to `to` on one level: the box around both ends plus `pad` tiles.
export function guardWalk<T>(grid: FloorGrid, acct: Account, from: Tile, to: Tile, pad: number, query: () => T): T {
    const box = { minX: Math.min(from.x, to.x) - pad, maxX: Math.max(from.x, to.x) + pad, minZ: Math.min(from.z, to.z) - pad, maxZ: Math.max(from.z, to.z) + pad };
    return withDanger(grid, from.level === to.level ? dangerSet(acct, from.level, box, undefined, grid) : [], [from, to, ...escapeTiles(acct, from)], query);
}
