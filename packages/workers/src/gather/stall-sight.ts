// Stall recipes and line of sight for the stall thieves (thieving.ts, baker-tuck.ts). Rules: skill_thieving stealing.rs2
// stealing_check_for_guard and stealing_check_for_owner (5 tiles, line of sight), stealing.dbrow for the recipes.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Session } from '../../../core/src/inprocess';
import { objPackIds } from '../../../core/src/obj-pack';
import { parseConfigs } from '../../../knowledge/src/config';

const CONTENT = resolve(import.meta.dir, '../../../..', 'vendor/rs-sdk/server/content');
const GUARD = /^guard$/i;
type Tile = { x: number; z: number };

export type StallRecipe = { name: string; loc: number; level: number; respawn: number; loot: number[]; questGate: boolean; owners: number[]; guards: number[] };
let cachedStallRecipes: StallRecipe[] | undefined;

export function stallRecipes(): StallRecipe[] {
    if (cachedStallRecipes) return cachedStallRecipes;
    const pack = (file: string) =>
        new Map(
            readFileSync(resolve(CONTENT, 'pack', file), 'utf8')
                .split(/\r?\n/)
                .flatMap(l => {
                    const m = l.match(/^(\d+)=(.+)$/);
                    return m ? ([[m[2]!, Number(m[1])] as const]) : [];
                }),
        );
    const locs = pack('loc.pack');
    const objs = objPackIds();
    const npcs = pack('npc.pack');
    cachedStallRecipes = parseConfigs(readFileSync(resolve(CONTENT, 'scripts/skill_thieving/configs/stalls/stealing.dbrow'), 'utf8'), 'stealing.dbrow').map(
        b => {
            const fields = b.props.data ?? [];
            const one = (key: string) => fields.find(v => v.startsWith(key + ','))?.slice(key.length + 1);
            const locName = one('loc')!;
            const actors = (key: string) =>
                fields
                    .filter(v => v.startsWith(key + ','))
                    .map(v => {
                        const name = v.slice(key.length + 1);
                        const id = npcs.get(name);
                        if (id === undefined) throw Error('native stall actor unresolved ' + name);
                        return id;
                    });
            const r = {
                name: b.name,
                loc: locs.get(locName)!,
                level: Number(one('level')),
                respawn: Number(one('respawn_ticks')),
                loot: fields.filter(v => v.startsWith('loot,')).map(v => objs.get(v.split(',')[1]!)!),
                questGate: locName === 'viking_fish_market' || locName === 'viking_fur_market',
                owners: actors('owner'),
                guards: actors('guard'),
            };
            if (!Number.isSafeInteger(r.loc) || !Number.isSafeInteger(r.level) || !Number.isSafeInteger(r.respawn) || !r.loot.length || !r.loot.every(Number.isSafeInteger)) {
                throw Error('native stall recipe unresolved: ' + b.name);
            }
            return r;
        },
    );
    return cachedStallRecipes;
}

export function stallWatched(
    r: StallRecipe,
    p: { worldX: number; worldZ: number; level: number },
    npcs: readonly { id: number; x: number; z: number; inCombat: boolean }[],
    sight: (x: number, z: number, toX: number, toZ: number, level: number) => boolean,
) {
    return npcs.some(
        n =>
            (r.owners.includes(n.id) || (r.guards.includes(n.id) && !n.inCombat)) &&
            Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ)) <= 5 &&
            sight(n.x, n.z, p.worldX, p.worldZ, p.level),
    );
}

export function withStallSightBlocker<T>(
    grid: { isFlagged(x: number, z: number, level: number, mask: number): boolean; __set(x: number, z: number, level: number, mask: number): void },
    loc: { x: number; z: number; level: number; width: number; length: number },
    query: () => T,
): T {
    const saved: { x: number; z: number; mask: number }[] = [];
    for (let x = loc.x; x < loc.x + loc.width; x++) {
        for (let z = loc.z; z < loc.z + loc.length; z++) {
            let mask = 0;
            for (let bit = 0; bit < 32; bit++) if (grid.isFlagged(x, z, loc.level, 1 << bit)) mask |= 1 << bit;
            saved.push({ x, z, mask });
            grid.__set(x, z, loc.level, mask | 131072);
        }
    }
    try {
        return query();
    } finally {
        for (const t of saved) grid.__set(t.x, t.z, loc.level, t.mask);
    }
}

export function withStallSightBlockers<T>(
    grid: Parameters<typeof withStallSightBlocker>[0],
    locs: readonly Parameters<typeof withStallSightBlocker>[1][],
    query: () => T,
): T {
    return locs.reduce<() => T>((inner, loc) => () => withStallSightBlocker(grid, loc, inner), query)();
}

export type StallSight = (x: number, z: number, toX: number, toZ: number, level: number) => boolean;

/**
 * Line of sight between two tiles as the server draws it (rsmod LineValidator, both ends one tile): it goes tile by tile
 * along the longer axis, and each tile that it enters before the end tile must be free.
 */
export function geometricStallSight(
    x: number,
    z: number,
    toX: number,
    toZ: number,
    blockers: readonly { x: number; z: number; width: number; length: number }[],
): boolean {
    const blocked = (tx: number, tz: number) => blockers.some(b => tx >= b.x && tx < b.x + b.width && tz >= b.z && tz < b.z + b.length);
    const alongX = Math.abs(toX - x) > Math.abs(toZ - z);
    const long = alongX ? toX - x : toZ - z, short = alongX ? toZ - z : toX - x;
    const steps = Math.abs(long);
    if (steps === 0) return true;
    // The short axis is a 16-bit fixed point number that starts in the middle of the tile.
    const slope = Math.trunc((short * 65536) / steps);
    let side = (alongX ? z : x) * 65536 + 32768 - (short < 0 ? 1 : 0);
    for (let i = 1; i <= steps; i++) {
        const ahead = (alongX ? x : z) + Math.sign(long) * i, here = Math.floor(side / 65536);
        side += slope;
        for (const s of new Set([here, Math.floor(side / 65536)])) {
            const tx = alongX ? ahead : s, tz = alongX ? s : ahead;
            if ((tx !== toX || tz !== toZ) && blocked(tx, tz)) return false;
        }
    }
    return true;
}

export async function stallSight(s: Session, r: StallRecipe): Promise<StallSight | undefined> {
    if (!s.client) return undefined;
    const type = (s.client as { locTypeOf(id: number): { width: number; length: number; blockrange: boolean } }).locTypeOf(r.loc);
    return (x, z, toX, toZ, level) => {
        if (!type.blockrange) return true;
        const stalls = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => l.id === r.loc && l.level === level)
            .map(l => ({ x: l.x, z: l.z, width: type.width, length: type.length }));
        return geometricStallSight(x, z, toX, toZ, stalls);
    };
}

export const ownerSeesTile = (
    recipe: StallRecipe,
    tile: { x: number; z: number },
    level: number,
    npcs: readonly { id: number; x: number; z: number; inCombat: boolean }[],
    sight: StallSight,
) => stallWatched({ ...recipe, guards: [] }, { worldX: tile.x, worldZ: tile.z, level }, npcs, sight);

export type BakerNpc = { id: number; name: string; x: number; z: number; inCombat: boolean };

/** True if any guard or owner sees `tile` now or after taking one 1-tile step toward `tile`. */
export function tileWatchedNextTick(
    tile: { x: number; z: number },
    npcs: readonly BakerNpc[],
    recipe: StallRecipe,
    sight: StallSight,
    level = 0,
): boolean {
    const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    for (const n of npcs) {
        const isGuard = (GUARD.test(n.name) || recipe.guards.includes(n.id)) && !n.inCombat;
        const isOwner = recipe.owners.includes(n.id);
        if (!isGuard && !isOwner) continue;
        if (cheb(n, tile) > 6) continue;
        if (cheb(n, tile) <= 5 && sight(n.x, n.z, tile.x, tile.z, level)) return true;
        // Guard/owner can step 1 tile toward `tile` during the 1-tick interactLoc transit.
        const sx = n.x + Math.sign(tile.x - n.x);
        const sz = n.z + Math.sign(tile.z - n.z);
        if (cheb({ x: sx, z: sz }, tile) <= 5 && sight(sx, sz, tile.x, tile.z, level)) return true;
    }
    return false;
}
