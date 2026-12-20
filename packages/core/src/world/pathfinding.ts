import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readSync, statSync, unlinkSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import type { InteractionTarget } from '../../../knowledge/src/transports';
import { accountForSdk, directionalMasks, registerRouteActor, withDoorPolicy } from '../door-policy';
import { eitherWay, labelAreas, labelAreasDirect, mapAreas, mapLabelSource, readLabels, separated, writeLabels, type Labels } from '../components';
import { accountCombatLevel, activeDanger, closedOf, escapeTiles, harmThreats, routeDangerAccountKey, routeHarmKeep, guardRoute, guardWalk, withOpened, npcReach, pack, planAroundHarm, setDangerDoorAt, stateWalkProfile, type DangerScope, type NpcReach } from '../danger';
import { legCache, routeDangerHash, type LegCache } from '../leg-cache';
import { isHostedPool, offThreadRouteWanted, queryRouteOffThread, type SdkFindPathResult } from '../route-query';
import { blockedDoorsNear, doorBlock, doorBlocks, getKnownDoorFacts } from './filters';
import { npcBlockTiles, withNpcBlocks } from './npc-blocks';
import { HINT_MOD, NO_CHANGES, WAYPOINT_LIMIT, changeBuilder, legKey, tileTable, windowKey, withHint, type ChangeTable } from './leg-key';
import { cheb, tileKey, worldRepoRoot, type DoorBlock, type PathLength, type Tile } from './model';
import { canTravelDirect, DIRECT_COLLISION_MASKS, resolveDirectCollisionGrid } from '../wasm-grid';
import { buildLandmarks, LUMBRIDGE, MAINLAND_BOX, type Landmarks } from './landmarks';
import { unwrapGuarded } from '../worker-execution';

let rsPath: { findLongPath: Function; getDoorAt: Function } | null = null;
let rsGrid: any = null;
let activePathPolicy: { owner: object; blocked: DoorBlock[] } | null = null;
// Scope labels (rsPathLength labelScope): measured nulls in one scope before it is labelled, scopes kept labelled, and
// scopes whose nulls are counted. One scope holds about 20 MB. A trip with a bank stop searches two scopes (the account,
// and the account with the bank's items), so a cap of 1 built both again for each leg search between them: IronKilt's
// 29 slowest live trips took 27.2 s with 1 and 6.2 s with 4 kept, at a lower peak RSS (1,130 MB against 851 MB).
const SCOPE_LABEL_NULLS = 64, SCOPE_LABEL_KEEP = 4, SCOPE_NULL_KEYS = 256;
const DYNAMIC_TARGET_LIMIT = 512;
// The work of every rsPathLength in this thread: legs measured with the pathfinder and their milliseconds, and scope
// label builds and their milliseconds. The route worker reports the share of each plan (route-worker.ts).
export const pathWork = { measured: 0, measureMs: 0, labelBuilds: 0, labelMs: 0, labelLoads: 0 };
// Built scope labels are kept on disk under their scope key and the map data (mapLabelSource), so another worker, a
// restarted route service or a later process loads them (about 18 MB each) in place of a build: a cold live worker
// built IronKilt's scope in 10.8 s on its first plan, once in each of the 3 workers. SCOPE_LABEL_FILES files are kept;
// the oldest goes first. SCOPE_LABELS_VERSION changes when the scope labelling code changes.
export const SCOPE_LABELS_VERSION = 1, SCOPE_LABEL_FILES = 16;
export const scopeLabelSource = (prefix: string): string => JSON.stringify({ map: mapLabelSource(), scope: prefix, v: SCOPE_LABELS_VERSION });
export const scopeLabelFile = (dir: string, prefix: string): string => join(dir, `${createHash('sha1').update(prefix).digest('hex').slice(0, 16)}.bin`);
// The scope key in the header of a saved scope labels file, or null. Loading it (readLabels) checks the map and version.
export function scopeOfLabelFile(file: string): string | null {
    let fd: number | undefined;
    try {
        fd = openSync(file, 'r');
        const head = Buffer.alloc(4);
        if (readSync(fd, head, 0, 4, 0) !== 4) return null;
        const n = head.readUInt32LE(0);
        if (n > 1 << 16) return null;
        const bytes = Buffer.alloc(n);
        if (readSync(fd, bytes, 0, n, 4) !== n) return null;
        const scope = (JSON.parse(JSON.parse(bytes.toString()).source) as { scope?: unknown }).scope;
        return typeof scope === 'string' ? scope : null;
    } catch {
        return null;
    } finally {
        if (fd !== undefined) closeSync(fd);
    }
}
export function pruneScopeLabelFiles(dir: string, keep = SCOPE_LABEL_FILES): void {
    try {
        const files = readdirSync(dir).filter(n => n.endsWith('.bin')).map(n => ({ n, t: statSync(join(dir, n)).mtimeMs }));
        files.sort((a, b) => b.t - a.t);
        for (const { n } of files.slice(keep)) { try { unlinkSync(join(dir, n)); } catch { /* another process took it */ } }
    } catch { /* no folder */ }
}
function* areaZones(keys: Iterable<number>): Generator<[number, number, number]> {
    const entry: [number, number, number] = [0, 0, 0];
    for (const k of keys) {
        entry[0] = k >>> 28;
        entry[1] = ((k >>> 14) & 0x3fff) << 3;
        entry[2] = (k & 0x3fff) << 3;
        yield entry;
    }
}
const policySdks = new WeakSet<object>();
const remoteSendSdks = new WeakSet<object>();
const warnedPoolInitSites = new Set<string>();

function initPathfindingGuarded(pf: { initPathfinding?: () => unknown }, site: string): void {
    if (isHostedPool()) {
        const stack = (new Error(`sync initPathfinding in hosted pool (${site})`).stack ?? '')
            .split('\n')
            .slice(1, 8)
            .map(l => l.trim())
            .join(' <- ');
        const key = `${site}|${stack}`;
        if (!warnedPoolInitSites.has(key)) {
            warnedPoolInitSites.add(key);
            console.warn(`SYNC_WASM_PATHFINDING_IN_POOL ${JSON.stringify({ site, stack })}`);
        }
    }
    pf.initPathfinding?.();
}

function ensureRsPathSync() {
    if (!rsPath) {
        rsPath = require(join(worldRepoRoot, 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts'));
        setDangerDoorAt(rsPath!.getDoorAt as Parameters<typeof setDangerDoorAt>[0]);
    }
    return rsPath!;
}

function ensureRsGridSync() {
    if (!rsGrid) rsGrid = require(join(worldRepoRoot, 'vendor', 'rs-sdk', 'server', 'vendor', 'rsmod-pathfinder'));
    return rsGrid;
}

async function loadPathfinding() {
    if (!rsPath) { rsPath = await import(join(worldRepoRoot, 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts')); setDangerDoorAt(rsPath!.getDoorAt as Parameters<typeof setDangerDoorAt>[0]); }
    return rsPath!;
}

async function loadGrid() {
    if (!rsGrid) rsGrid = await import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    return rsGrid;
}

/** Routes async sdk.sendFindPath (used by BotActions.walkTo) through route-service.ts when enabled, avoiding local WASM init. */
export function installRemoteSendFindPath(sdk: any): void {
    const raw = unwrapGuarded(sdk);
    if (typeof raw?.sendFindPath !== 'function' || remoteSendSdks.has(raw)) return;
    const originalSend = raw.sendFindPath;
    raw.sendFindPath = async function(destX: number, destZ: number, maxWaypoints: number = 500) {
        if (!offThreadRouteWanted()) return originalSend.call(raw, destX, destZ, maxWaypoints);
        const state = raw.getState?.(), p = state?.player;
        if (!p) return { success: false, waypoints: [], error: 'No player state available' };
        const from: Tile = { x: p.worldX, z: p.worldZ, level: p.level };
        const tempDoors = raw.temporaryDoorBlocks?.active?.() ?? [];
        let policy: { acct: ReturnType<typeof accountForSdk>; profile: ReturnType<typeof stateWalkProfile>; blocks: DoorBlock[]; npcTiles: Tile[] } | undefined;
        if (policySdks.has(raw)) {
            const acct = accountForSdk(raw);
            policy = {
                acct: JSON.parse(JSON.stringify(acct)),
                profile: stateWalkProfile(acct, p, state?.prayers),
                blocks: blockedDoorsNear(from, { x: destX, z: destZ, level: p.level }, acct),
                npcTiles: npcBlockTiles(Array.isArray(state.nearbyNpcs) ? state.nearbyNpcs : [], from, { x: destX, z: destZ, level: p.level }),
            };
        }
        try {
            return await queryRouteOffThread<SdkFindPathResult>({
                kind: 'sdk-find-path',
                from,
                to: { x: destX, z: destZ },
                maxWaypoints,
                tempDoors,
                ...(policy ? { policy } : {}),
            });
        } catch (error) {
            if (isHostedPool()) {
                return { success: false, waypoints: [], error: String((error as Error)?.message ?? error) };
            }
            throw error;
        }
    };
    remoteSendSdks.add(raw);
}

/** Installs per-account door policy and danger guards on an SDK instance's findPath and sendFindPath methods. */
export async function installDoorPolicy(sdk: any, client?: unknown): Promise<void> {
    const raw = unwrapGuarded(sdk);
    registerRouteActor(raw, client);
    installRemoteSendFindPath(raw);
    if (typeof raw?.findPath !== 'function' || policySdks.has(raw)) return;
    let pf: { findLongPath: Function; getDoorAt: Function } | null = null;
    let grid: any = null;
    if (!offThreadRouteWanted()) {
        [pf, grid] = await Promise.all([loadPathfinding(), loadGrid()]);
    }
    if (policySdks.has(raw)) return;
    const original = raw.findPath;
    let reach: NpcReach | undefined;
    raw.findPath = function(x: number, z: number, ...args: unknown[]) {
        const state = raw.getState(), p = state?.player;
        if (!p) return original.call(raw, x, z, ...args);
        const pfNow = pf ?? (pf = ensureRsPathSync());
        const gridNow = grid ?? (grid = ensureRsGridSync());
        initPathfindingGuarded(pfNow as any, 'sdk.findPath');
        const from = { x: p.worldX, z: p.worldZ, level: p.level };
        const blocks = blockedDoorsNear(from, { x, z, level: p.level }, accountForSdk(raw))
            .map(b => b.whenAxis === undefined ? { ...b, ...pfNow.getDoorAt(b.level, b.x, b.z) } : b);
        const npcTiles = npcBlockTiles(Array.isArray(state.nearbyNpcs) ? state.nearbyNpcs : [], from, { x, z, level: p.level });
        const acct = accountForSdk(raw);
        const find = () => guardWalk(gridNow, acct, from, { x, z, level: p.level }, 32, () => withDoorPolicy(gridNow, blocks, () => withNpcBlocks(gridNow, npcTiles, () => original.call(raw, x, z, ...args))));
        // Harm ground (danger/exposure.ts): a path that hunters of this account can attack goes round them when the way
        // round is inside its bound. Outermost, so the NPC floods read the plain grid.
        return planAroundHarm(gridNow, stateWalkProfile(acct, p, state?.prayers), p.level, from, { x, z }, 32, find, { reach: reach ??= npcReach(gridNow, pfNow.getDoorAt as any) });
    };
    policySdks.add(raw);
}

// Default walk cost: rs-sdk findLongPath turn points, summed as Chebyshev steps. Null if the path stops short.
// `opts.legs`: the store of measured walk lengths (default the shared file, leg-cache.ts); a test passes an empty one.
// `opts.lazyLabels`: build the map labels at the first query that reads them, not now. Built now, they are shared with
// this process's route worker (route-plan.ts), which then builds none of its own.
// `opts.scopeLabelDir`: the folder of saved scope labels (default .practice/cache/scope-labels); null keeps none.
export async function rsPathLength(opts: { legs?: LegCache; lazyLabels?: boolean; scopeLabelDir?: string | null } = {}): Promise<PathLength> {
    const scopeLabelDir = opts.scopeLabelDir === undefined ? join(worldRepoRoot, '.practice', 'cache', 'scope-labels') : opts.scopeLabelDir;
    let pfMod: { findLongPath: Function; getDoorAt: Function } | null = null;
    let gridMod: any = null;
    if (!opts.lazyLabels) {
        [pfMod, gridMod] = await Promise.all([loadPathfinding(), loadGrid()]);
    }
    const getPf = () => pfMod ?? (pfMod = ensureRsPathSync());
    const getGrid = () => gridMod ?? (gridMod = ensureRsGridSync());
    const owner = {};
    const resolvedCache = new WeakMap<DoorBlock[], DoorBlock[]>();
    const resolved = (blocked: DoorBlock[]): DoorBlock[] => {
        let out = resolvedCache.get(blocked);
        if (out) return out;
        const pf = getPf();
        out = blocked.map(b => b.whenAxis === undefined ? { ...b, ...pf.getDoorAt(b.level, b.x, b.z) } : b);
        resolvedCache.set(blocked, out);
        return out;
    };
    const scoped = <T>(blocked: DoorBlock[], query: () => T): T => {
        if (activePathPolicy?.owner === owner && activePathPolicy.blocked === blocked) return query();
        if (activePathPolicy) throw Error('A different route policy cannot nest inside an active query');
        const pf = getPf(), grid = getGrid();
        initPathfindingGuarded(pf as any, 'rsPathLength.scoped');
        const policy = resolved(blocked);
        return withDoorPolicy(grid, policy, () => {
            activePathPolicy = { owner, blocked };
            try { return query(); } finally { activePathPolicy = null; }
        });
    };
    // Searched legs are kept on disk (leg-cache.ts) under the changes of the scope that the leg's search could read
    // (leg-key.ts), so accounts and quest steps with other doors or danger far from a leg share its length. A leg the
    // cheap checks refuse is not stored: refusing it again costs less than reading it back.
    // When lazyLabels is set (route-service mode), defer opening SQLite until a local query actually runs.
    let cache: LegCache | undefined = opts.legs ?? (opts.lazyLabels ? undefined : legCache());
    const getCache = (): LegCache => cache ??= legCache();
    const policyKeys = new WeakMap<DoorBlock[], string>(), dangerKeys = new WeakMap<object, string>(), interactionKeys = new WeakMap<object, string>();
    // With lazyLabels, a process whose plans go to the route service (route-plan.ts) and that never asks this world
    // for a length holds no map labels.
    let mapLabels: Labels | null = null;
    const areasOf = (): Labels => mapLabels ??= mapAreas(getPf(), getGrid(), worldRepoRoot);
    if (!opts.lazyLabels) areasOf();
    // The map labels (`areasOf`) join tiles with every door open and no danger ground closed. A scope (the doors an
    // account keeps shut and the ground of monsters that would kill it) can split one map area in two: for a 10 HP
    // account White Wolf Mountain closes, and Burthorpe and Ardougne stay in one map area. Each leg between the two
    // parts then measures null only after a findLongPath flood of up to 524,288 tiles (5 to 8 ms): a cold search from
    // Burthorpe to Ardougne made 20,040 such floods, 106 s of its 126 s. After SCOPE_LABEL_NULLS measured nulls in one
    // scope, the scope gets its own labels (about 1 s for every level) and a leg between two of its areas is null at
    // once. A search with fewer nulls pays nothing.
    const scopeLabels = new Map<string, Labels>(), scopeNulls = new Map<string, number>();
    const plainScope = (blocked: DoorBlock[]) => { const d = activeDanger(); return blocked.length === 0 && (!d || d.key === 'none'); };
    const labelScope = (prefix: string, blocked: DoorBlock[]) => {
        if (scopeLabels.has(prefix)) return;
        if (plainScope(blocked) || activeDanger()?.opened) return; // the map labels already hold for this scope, and opened escapes are transient
        // The first null of a scope loads its saved labels, when another process built them.
        if (!scopeNulls.has(prefix) && loadScopeLabels(prefix)) return;
        const n = (scopeNulls.get(prefix) ?? 0) + 1;
        if (n < SCOPE_LABEL_NULLS) {
            if (!scopeNulls.has(prefix) && scopeNulls.size >= SCOPE_NULL_KEYS) scopeNulls.delete(scopeNulls.keys().next().value!);
            scopeNulls.set(prefix, n);
            return;
        }
        buildScopeLabels(prefix, blocked);
    };
    const buildScopeLabels = (prefix: string, blocked: DoorBlock[]) => {
        const started = performance.now();
        try { buildScopeLabelsNow(prefix, blocked); } finally { pathWork.labelBuilds++; pathWork.labelMs += performance.now() - started; }
    };
    const loadScopeLabels = (prefix: string): boolean => {
        if (scopeLabelDir === null) return false;
        const started = performance.now();
        const file = scopeLabelFile(scopeLabelDir, prefix), saved = readLabels(file, scopeLabelSource(prefix));
        pathWork.labelMs += performance.now() - started;
        if (!saved) return false;
        pathWork.labelLoads++;
        // A file in use stays among the newest SCOPE_LABEL_FILES.
        try { const now = new Date(); utimesSync(file, now, now); } catch { /* read only */ }
        keepScopeLabels(prefix, saved);
        return true;
    };
    // The newest saved scope labels (at most SCOPE_LABEL_KEEP), loaded before the first plan: a worker that starts
    // then has the labels of the scopes in use, so no live plan waits for the first null of its scope.
    const preloadScopeLabels = (): number => {
        if (scopeLabelDir === null) return 0;
        let names: string[];
        try {
            names = readdirSync(scopeLabelDir).filter(n => n.endsWith('.bin'))
                .map(n => ({ n, t: statSync(join(scopeLabelDir, n)).mtimeMs })).sort((a, b) => b.t - a.t).map(f => f.n);
        } catch { return 0; }
        let loaded = 0;
        for (const name of names) {
            if (loaded >= SCOPE_LABEL_KEEP) break;
            const prefix = scopeOfLabelFile(join(scopeLabelDir, name));
            if (prefix === null || scopeLabels.has(prefix)) continue;
            if (loadScopeLabels(prefix)) loaded++;
        }
        return loaded;
    };
    const keepScopeLabels = (prefix: string, labels: Labels) => {
        if (scopeLabels.size >= SCOPE_LABEL_KEEP) scopeLabels.delete(scopeLabels.keys().next().value!);
        scopeLabels.set(prefix, labels);
    };
    const buildScopeLabelsNow = (prefix: string, blocked: DoorBlock[]) => {
        scopeNulls.delete(prefix);
        const pf = getPf(), grid = getGrid();
        // eitherWay: a one-way door of the policy joins its two sides, so a walk out through it is never refused.
        const oneWayList = directionalMasks(blocked);
        const labels = scoped(blocked, () => {
            const direct = resolveDirectCollisionGrid(grid);
            if (direct) return labelAreasDirect(areasOf().zoneKeys, direct, { shared: false, oneWay: oneWayList });
            const walkable = (l: number, x: number, z: number): boolean => (pf as any).isTileWalkable(l, x, z);
            const oneWay = new Set(oneWayList.map(m => pack(m.level, m.x, m.z)));
            return labelAreas(areaZones(areasOf().zones.keys()), walkable,
                eitherWay(walkable, (l, x, z, dx, dz) => grid.canTravel(l, x, z, dx, dz, 1, 0, grid.CollisionType.NORMAL),
                    (l, x, z) => oneWay.has(pack(l, x, z))), { shared: false });
        });
        keepScopeLabels(prefix, labels);
        if (scopeLabelDir !== null && labels.areas < 0xffff) {
            try {
                writeLabels(scopeLabelFile(scopeLabelDir, prefix), scopeLabelSource(prefix), labels);
                pruneScopeLabelFiles(scopeLabelDir);
            } catch { /* optional cache */ }
        }
    };
    let lastBlocked: DoorBlock[] | undefined, lastShut = '', lastDanger: object | null | undefined, lastDk = '-';
    let interactionAreasScope = '';
    const interactionAreasCache = new Map<string, number[] | null>();
    const reachedTilesCache = new Map<string, Int32Array>();
    const scopePrefix = (blocked: DoorBlock[]): string => {
        const d = activeDanger();
        let changed = false;
        if (blocked !== lastBlocked) {
            lastBlocked = blocked;
            let shut = policyKeys.get(blocked);
            if (shut === undefined) { shut = getCache().hash(blocked); policyKeys.set(blocked, shut); }
            if (shut !== lastShut) { lastShut = shut; changed = true; }
        }
        if (d !== lastDanger) {
            lastDanger = d;
            let dk = '-';
            if (d) {
                const cached = dangerKeys.get(d);
                if (cached !== undefined) dk = cached;
                else { dk = routeDangerHash(d, getCache()); dangerKeys.set(d, dk); }
            }
            if (dk !== lastDk) { lastDk = dk; changed = true; }
        }
        if (changed) {
            interactionAreasScope = `kept:${lastShut}${lastDk}`;
            interactionAreasCache.clear();
            reachedTilesCache.clear();
        }
        return interactionAreasScope || (interactionAreasScope = `kept:${lastShut}${lastDk}`);
    };
    // The changes of a scope as tables (leg-key.ts): the walls of its shut doors and the tiles its danger rule closed.
    const doorTables = new WeakMap<DoorBlock[], ChangeTable>(), dangerTables = new WeakMap<DangerScope, ChangeTable>(), openedTables = new WeakMap<DangerScope, ChangeTable>();
    let tablesBlocked: DoorBlock[] | undefined, tablesDanger: DangerScope | null | undefined, tables: ChangeTable[] = [NO_CHANGES, NO_CHANGES];
    const doorChanges = (blocked: DoorBlock[]): ChangeTable => {
        initPathfindingGuarded(getPf() as any, 'rsPathLength.doorChanges');
        const policy = resolved(blocked), changes = changeBuilder();
        // The two kinds of change withDoorPolicy makes.
        for (const b of policy) if (b.whenAxis === undefined && Number.isInteger(b.angle) && Number.isInteger(b.shape)) changes.add(b.level, b.x, b.z, 0, b.angle!, b.shape!, b.blockrange ? 1 : 0);
        for (const m of directionalMasks(policy)) changes.add(m.level, m.x, m.z, 1, m.mask);
        return changes.build();
    };
    // A danger scope is new for each search, but the tiles it closed are the same for each search of an account whose
    // ends stand outside closed ground: the newest tables are kept with the tile lists they were built from (a weak
    // account's 389,378 tiles: 28 to 41 ms to build, 1 to 3 ms to compare).
    const recentDanger: { lists: Int32Array[]; table: ChangeTable }[] = [];
    const sameTiles = (a: Int32Array[], b: Int32Array[]): boolean => {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            const x = a[i]!, y = b[i]!;
            if (x.length !== y.length) return false;
            for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false;
        }
        return true;
    };
    const dangerChanges = (d: DangerScope): ChangeTable => {
        const lists: Int32Array[] = [];
        for (let s: DangerScope | null = d; s; s = s.outer) lists.push(s.closed);
        const seen = recentDanger.find(r => sameTiles(r.lists, lists));
        if (seen) return seen.table;
        const table = tileTable(lists, 2);
        if (recentDanger.length >= 2) recentDanger.shift();
        recentDanger.push({ lists, table });
        return table;
    };
    const scopeTables = (blocked: DoorBlock[]): ChangeTable[] => {
        const d = activeDanger();
        if (blocked === tablesBlocked && d === tablesDanger) return tables;
        let doors = doorTables.get(blocked);
        if (!doors) { doors = blocked.length ? doorChanges(blocked) : NO_CHANGES; doorTables.set(blocked, doors); }
        // A scope that opened tiles for a walk from a landing (danger/tiles.ts withOpened) shares the table of the scope
        // under it and adds a table of the tiles it opened, so keys differ from both the shut and the plain grid.
        const base = d?.opened ? d.outer : d;
        let danger = NO_CHANGES;
        if (base) { danger = dangerTables.get(base) ?? dangerChanges(base); dangerTables.set(base, danger); }
        tablesBlocked = blocked; tablesDanger = d; tables = [doors, danger];
        if (d?.opened) { let o = openedTables.get(d); if (!o) openedTables.set(d, o = tileTable([d.opened], 3)); tables = [doors, danger, o]; }
        return tables;
    };
    const interactionKey = (q: InteractionTarget): string => {
        let cachedIk = interactionKeys.get(q);
        if (cachedIk === undefined) { cachedIk = getCache().hash(q); interactionKeys.set(q, cachedIk); }
        return cachedIk;
    };
    // The areas of the tiles that reach loc `q` at `to` (within max(tol, 1)); null when one is outside the loaded map.
    const reachAreas = (to: Tile, tol: number, q: InteractionTarget, labels: Labels): number[] | null => {
        const grid = getGrid();
        const r = Math.max(tol, 1), list: number[] = [];
        for (let x = to.x - r; x <= to.x + q.width - 1 + r; x++) for (let z = to.z - r; z <= to.z + q.height - 1 + r; z++) {
            if (!grid.reached(to.level, x, z, to.x, to.z, q.width, q.height, 1, q.angle, q.shape, q.blockAccessFlags)) continue;
            const v = labels.area(to.level, x, z);
            if (v === -2) return null;
            if (v >= 0 && !list.includes(v)) list.push(v);
        }
        return list;
    };
    const separatedInteraction = (from: Tile, to: Tile, blocked: DoorBlock[], tol: number, q: InteractionTarget, labels: Labels = areasOf()): boolean => {
        if (from.level !== to.level) return false;
        const lvl = from.level;
        const own = labels.area(lvl, from.x, from.z);
        if (own === -2) return false;
        let starts: number[] | null = null;
        if (own < 0) {
            starts = [];
            for (let x = from.x - 1; x <= from.x + 1; x++) for (let z = from.z - 1; z <= from.z + 1; z++) {
                const v = labels.area(lvl, x, z);
                if (v === -2) return false;
                if (v >= 0 && !starts.includes(v)) starts.push(v);
            }
            if (starts.length === 0) return false;
        }
        scopePrefix(blocked);
        const key = `${labels === mapLabels ? 'm' : 's'}:${to.x},${to.z},${lvl}:${tol}:${interactionKey(q)}`;
        let targetAreas = interactionAreasCache.get(key);
        if (targetAreas === undefined) interactionAreasCache.set(key, targetAreas = reachAreas(to, tol, q, labels));
        if (!targetAreas || targetAreas.length === 0) return false;
        if (own >= 0) return !targetAreas.includes(own);
        for (let i = 0; i < starts!.length; i++) if (targetAreas.includes(starts![i]!)) return false;
        return true;
    };
    // measureNow sets `reachedGoal` when the flood took the goal from its queue: the length then depends only on the
    // tiles near the walk (leg-key.ts legKey), and any other result on the whole findLongPath grid (windowKey).
    let reachedGoal = false;
    // One flood from a walk's start serves every later walk from that start in the same scope (doors and danger). A
    // cold search from Varrock to Ardougne measured 9,472 walks from 516 starts. The flood is a breadth-first search
    // over grid.canTravel steps (the moves findLongPath takes) inside a box of FLOOD_R tiles: from Lumbridge it settles
    // 113,368 tiles in 25 ms, where one findLongPath leg of 150 to 300 tiles costs 3.75 ms; its distances equalled the
    // findLongPath lengths on 4,773 of 4,773 walks of a search. It keeps only the distances to the route graph's tiles
    // (addTargets), so a few hundred floods stay in memory. A start gets its flood on its second measured walk.
    const FLOOD_R = 420, FLOOD_SIDE = 2 * FLOOD_R + 1, FLOOD_KEEP = 512, FLOOD_AFTER = 2;
    // A walk with a tolerance of 1 or 2 to a goal it cannot stand on: findLongPath (shape -1 reaches only the goal
    // tile) then ends on the visited tile with the smallest squared distance to the goal, and of those on the nearest
    // (rsmod-pathfinder pathfinder.rs find_closest_approach_point). Every tile within 2 of the goal has a smaller squared
    // distance than every tile farther out, so the walk ends in the first of these rings, ordered by squared distance,
    // that it can reach, and its length is the distance to the nearest tile of that ring: one reverse flood seeded on
    // the ring gives it for every start. NEAR_RING_COUNT[tol] rings lie within tol of the goal.
    const NEAR_RINGS: readonly (readonly [number, number][])[] = (() => {
        const byD2 = new Map<number, [number, number][]>();
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
            const d2 = dx * dx + dz * dz, ring = byD2.get(d2);
            if (ring) ring.push([dx, dz]); else byD2.set(d2, [[dx, dz]]);
        }
        return [...byD2.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]);
    })();
    const NEAR_RING_COUNT = [1, 3, 6];
    // Set when floodLength read a walk's length from a ring beside its goal: the walk does not end on its goal.
    let floodNear = false;
    type Flood = { keys: Int32Array; dists: Uint16Array; complete: boolean; targets: number };
    const floods = new Map<string, Flood>(), floodMisses = new Map<string, number>();
    const revFloods = new Map<string, Flood>(), revFloodMisses = new Map<string, number>();
    let floodsBuilt = 0;
    const reachedTilesOf = (to: Tile, blocked: DoorBlock[], q: InteractionTarget): Int32Array => {
        scopePrefix(blocked);
        const k = `${to.level},${to.x},${to.z}:${interactionKey(q)}`;
        let hit = reachedTilesCache.get(k);
        if (hit) return hit;
        const grid = getGrid();
        const span = Math.max(q.width, q.height);
        const list: number[] = [];
        scoped(blocked, () => {
            for (let ex = to.x - 1; ex <= to.x + span; ex++) {
                if (ex < 0 || ex >= 16384) continue;
                for (let ez = to.z - 1; ez <= to.z + span; ez++) {
                    if (ez < 0 || ez >= 16384) continue;
                    if (grid.reached(to.level, ex, ez, to.x, to.z, q.width, q.height, 1, q.angle, q.shape, q.blockAccessFlags)) {
                        list.push(pack(to.level, ex, ez));
                    }
                }
            }
        });
        hit = Int32Array.from(list);
        reachedTilesCache.set(k, hit);
        return hit;
    };
    const scopeIds = new WeakMap<object, number>(), noDanger = {};
    let nextScopeId = 0;
    const idOf = (o: object) => { let id = scopeIds.get(o); if (id === undefined) scopeIds.set(o, id = ++nextScopeId); return id; };
    // The tiles a flood keeps: route graph tiles in 64-tile buckets. Static graph waypoints are always kept;
    // dynamic per-route endpoints are bounded so long-lived workers do not grow targetSet/floods unboundedly.
    const targetSet = new Map<number, number>(), targetBuckets = new Map<number, number[]>();
    let staticTargetCount = -1;
    const bucketOf = (level: number, x: number, z: number) => (level << 16) | ((x >> 6) << 8) | (z >> 6);
    const addTargets = (tiles: readonly Tile[]) => {
        const isStatic = staticTargetCount < 0;
        for (const t of tiles) {
            const k = pack(t.level, t.x, t.z);
            if (targetSet.has(k)) continue;
            if (!isStatic && targetSet.size - staticTargetCount >= DYNAMIC_TARGET_LIMIT) break;
            targetSet.set(k, targetSet.size);
            const b = bucketOf(t.level, t.x, t.z), list = targetBuckets.get(b);
            if (list) list.push(k); else targetBuckets.set(b, [k]);
        }
        if (isStatic && tiles.length > 0) staticTargetCount = targetSet.size;
    };
    const lookupFloodDist = (f: Flood, goal: number): number | undefined => {
        const keys = f.keys;
        let lo = 0, hi = keys.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const k = keys[mid]!;
            if (k === goal) return f.dists[mid]!;
            if (k < goal) lo = mid + 1;
            else hi = mid - 1;
        }
        return undefined;
    };
    let seen: Uint16Array | null = null, qx: Uint16Array | null = null, qz: Uint16Array | null = null;
    const { BLOCK_WEST, BLOCK_EAST, BLOCK_SOUTH, BLOCK_NORTH, BLOCK_SOUTH_WEST, BLOCK_SOUTH_EAST, BLOCK_NORTH_WEST, BLOCK_NORTH_EAST } = DIRECT_COLLISION_MASKS;
    const floodFrom = (from: Tile): Flood => {
        const grid = getGrid();
        const direct = resolveDirectCollisionGrid(grid);
        const sBuf = seen ??= new Uint16Array(FLOOD_SIDE * FLOOD_SIDE);
        const xBuf = qx ??= new Uint16Array(FLOOD_SIDE * FLOOD_SIDE);
        const zBuf = qz ??= new Uint16Array(FLOOD_SIDE * FLOOD_SIDE);
        const x0 = from.x - FLOOD_R, z0 = from.z - FLOOD_R, lvl = from.level;
        let head = 0, tail = 0, complete = true;
        xBuf[tail] = FLOOD_R; zBuf[tail++] = FLOOD_R; sBuf[FLOOD_R * FLOOD_SIDE + FLOOD_R] = 1;
        if (direct) {
            const mem = direct.mem(), validLvl = lvl >= 0 && lvl <= 3, lvlBase = direct.baseWord + (lvl << 22);
            const rf = (x: number, z: number): number => {
                if (!validLvl || (x | z) < 0 || x >= 16384 || z >= 16384) return -1;
                const zp = mem[lvlBase + ((z >> 3) << 11) + (x >> 3)]!;
                return zp ? (mem[(zp >>> 2) + ((x & 7) | ((z & 7) << 3))]! | 0) : -1;
            };
            while (head < tail) {
                const rx = xBuf[head]!, rz = zBuf[head++]!;
                const si = rx * FLOOD_SIDE + rz, d = sBuf[si]! + 1;
                const x = x0 + rx, z = z0 + rz;
                const wOk = (rf(x - 1, z) & BLOCK_WEST) === 0;
                const eOk = (rf(x + 1, z) & BLOCK_EAST) === 0;
                const sOk = (rf(x, z - 1) & BLOCK_SOUTH) === 0;
                const nOk = (rf(x, z + 1) & BLOCK_NORTH) === 0;
                if (rx > 0 && rx < FLOOD_SIDE - 1 && rz > 0 && rz < FLOOD_SIDE - 1) {
                    if (wOk) {
                        const i = si - FLOOD_SIDE;
                        if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz; }
                        if (sOk && !sBuf[i - 1] && (rf(x - 1, z - 1) & BLOCK_SOUTH_WEST) === 0) { sBuf[i - 1] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz - 1; }
                        if (nOk && !sBuf[i + 1] && (rf(x - 1, z + 1) & BLOCK_NORTH_WEST) === 0) { sBuf[i + 1] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz + 1; }
                    }
                    if (eOk) {
                        const i = si + FLOOD_SIDE;
                        if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz; }
                        if (sOk && !sBuf[i - 1] && (rf(x + 1, z - 1) & BLOCK_SOUTH_EAST) === 0) { sBuf[i - 1] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz - 1; }
                        if (nOk && !sBuf[i + 1] && (rf(x + 1, z + 1) & BLOCK_NORTH_EAST) === 0) { sBuf[i + 1] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz + 1; }
                    }
                    if (sOk && !sBuf[si - 1]) { sBuf[si - 1] = d; xBuf[tail] = rx; zBuf[tail++] = rz - 1; }
                    if (nOk && !sBuf[si + 1]) { sBuf[si + 1] = d; xBuf[tail] = rx; zBuf[tail++] = rz + 1; }
                } else {
                    if (wOk) {
                        if (rx === 0) { complete = false; }
                        else { const i = si - FLOOD_SIDE; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz; } }
                        if (sOk && (rf(x - 1, z - 1) & BLOCK_SOUTH_WEST) === 0) {
                            if (rx === 0 || rz === 0) { complete = false; }
                            else { const i2 = si - FLOOD_SIDE - 1; if (!sBuf[i2]) { sBuf[i2] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz - 1; } }
                        }
                        if (nOk && (rf(x - 1, z + 1) & BLOCK_NORTH_WEST) === 0) {
                            if (rx === 0 || rz === FLOOD_SIDE - 1) { complete = false; }
                            else { const i2 = si - FLOOD_SIDE + 1; if (!sBuf[i2]) { sBuf[i2] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz + 1; } }
                        }
                    }
                    if (eOk) {
                        if (rx === FLOOD_SIDE - 1) { complete = false; }
                        else { const i = si + FLOOD_SIDE; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz; } }
                        if (sOk && (rf(x + 1, z - 1) & BLOCK_SOUTH_EAST) === 0) {
                            if (rx === FLOOD_SIDE - 1 || rz === 0) { complete = false; }
                            else { const i2 = si + FLOOD_SIDE - 1; if (!sBuf[i2]) { sBuf[i2] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz - 1; } }
                        }
                        if (nOk && (rf(x + 1, z + 1) & BLOCK_NORTH_EAST) === 0) {
                            if (rx === FLOOD_SIDE - 1 || rz === FLOOD_SIDE - 1) { complete = false; }
                            else { const i2 = si + FLOOD_SIDE + 1; if (!sBuf[i2]) { sBuf[i2] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz + 1; } }
                        }
                    }
                    if (sOk) {
                        if (rz === 0) { complete = false; }
                        else { const i = si - 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx; zBuf[tail++] = rz - 1; } }
                    }
                    if (nOk) {
                        if (rz === FLOOD_SIDE - 1) { complete = false; }
                        else { const i = si + 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx; zBuf[tail++] = rz + 1; } }
                    }
                }
            }
        } else {
            while (head < tail) {
                const rx = xBuf[head]!, rz = zBuf[head++]!;
                const x = x0 + rx, z = z0 + rz, d = sBuf[rx * FLOOD_SIDE + rz]! + 1;
                for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                    if (!dx && !dz) continue;
                    const nrx = rx + dx, nrz = rz + dz;
                    if (nrx < 0 || nrz < 0 || nrx >= FLOOD_SIDE || nrz >= FLOOD_SIDE) { if (complete && grid.canTravel(lvl, x, z, dx, dz, 1, 0, grid.CollisionType.NORMAL)) complete = false; continue; }
                    const i = nrx * FLOOD_SIDE + nrz;
                    if (sBuf[i] || !grid.canTravel(lvl, x, z, dx, dz, 1, 0, grid.CollisionType.NORMAL)) continue;
                    sBuf[i] = d; xBuf[tail] = nrx; zBuf[tail++] = nrz;
                }
            }
        }
        return extractFlood(x0, z0, lvl, sBuf, xBuf, zBuf, tail, complete);
    };
    const extractFlood = (x0: number, z0: number, lvl: number, sBuf: Uint16Array, xBuf: Uint16Array, zBuf: Uint16Array, tail: number, complete: boolean): Flood => {
        const pairs: [number, number][] = [];
        for (let bx = x0 >> 6; bx <= (x0 + FLOOD_SIDE - 1) >> 6; bx++) for (let bz = z0 >> 6; bz <= (z0 + FLOOD_SIDE - 1) >> 6; bz++) {
            for (const k of targetBuckets.get(bucketOf(lvl, bx << 6, bz << 6)) ?? []) {
                const x = (k >>> 14) & 0x3fff, z = k & 0x3fff;
                if (x < x0 || z < z0 || x >= x0 + FLOOD_SIDE || z >= z0 + FLOOD_SIDE) continue;
                const d = sBuf[(x - x0) * FLOOD_SIDE + (z - z0)]!;
                if (d) pairs.push([k, d - 1]);
            }
        }
        for (let i = 0; i < tail; i++) sBuf[xBuf[i]! * FLOOD_SIDE + zBuf[i]!] = 0;
        pairs.sort((a, b) => a[0] - b[0]);
        const keys = new Int32Array(pairs.length), dists = new Uint16Array(pairs.length);
        for (let i = 0; i < pairs.length; i++) {
            const pair = pairs[i]!;
            keys[i] = pair[0];
            dists[i] = pair[1];
        }
        return { keys, dists, complete, targets: targetSet.size };
    };
    const reverseFloodFrom = (center: Tile, seeds: readonly [number, number][]): Flood => {
        const grid = getGrid();
        const direct = resolveDirectCollisionGrid(grid);
        const sBuf = seen ??= new Uint16Array(FLOOD_SIDE * FLOOD_SIDE);
        const xBuf = qx ??= new Uint16Array(FLOOD_SIDE * FLOOD_SIDE);
        const zBuf = qz ??= new Uint16Array(FLOOD_SIDE * FLOOD_SIDE);
        const x0 = center.x - FLOOD_R, z0 = center.z - FLOOD_R, lvl = center.level;
        let head = 0, tail = 0, complete = true;
        for (let i = 0; i < seeds.length; i++) {
            const [sx, sz] = seeds[i]!;
            if (sx < 0 || sz < 0 || sx >= 16384 || sz >= 16384) continue;
            const rx = sx - x0, rz = sz - z0;
            if (rx < 0 || rz < 0 || rx >= FLOOD_SIDE || rz >= FLOOD_SIDE) continue;
            const si = rx * FLOOD_SIDE + rz;
            if (sBuf[si]) continue;
            sBuf[si] = 1;
            xBuf[tail] = rx;
            zBuf[tail++] = rz;
        }
        if (direct) {
            const mem = direct.mem(), validLvl = lvl >= 0 && lvl <= 3, lvlBase = direct.baseWord + (lvl << 22);
            const rf = (x: number, z: number): number => {
                if (!validLvl || (x | z) < 0 || x >= 16384 || z >= 16384) return -1;
                const zp = mem[lvlBase + ((z >> 3) << 11) + (x >> 3)]!;
                return zp ? (mem[(zp >>> 2) + ((x & 7) | ((z & 7) << 3))]! | 0) : -1;
            };
            while (head < tail) {
                const rx = xBuf[head]!, rz = zBuf[head++]!;
                const si = rx * FLOOD_SIDE + rz, d = sBuf[si]! + 1;
                const x = x0 + rx, z = z0 + rz;
                const cur = rf(x, z);
                const fromWOk = (cur & BLOCK_EAST) === 0;
                const fromEOk = (cur & BLOCK_WEST) === 0;
                const fromSOk = (cur & BLOCK_NORTH) === 0;
                const fromNOk = (cur & BLOCK_SOUTH) === 0;
                if (rx > 0 && rx < FLOOD_SIDE - 1 && rz > 0 && rz < FLOOD_SIDE - 1 && x > 0 && x < 16383 && z > 0 && z < 16383) {
                    if (fromWOk && !sBuf[si - FLOOD_SIDE]) { sBuf[si - FLOOD_SIDE] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz; }
                    if (fromEOk && !sBuf[si + FLOOD_SIDE]) { sBuf[si + FLOOD_SIDE] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz; }
                    if (fromSOk && !sBuf[si - 1]) { sBuf[si - 1] = d; xBuf[tail] = rx; zBuf[tail++] = rz - 1; }
                    if (fromNOk && !sBuf[si + 1]) { sBuf[si + 1] = d; xBuf[tail] = rx; zBuf[tail++] = rz + 1; }
                    if ((cur & BLOCK_NORTH_EAST) === 0 && !sBuf[si - FLOOD_SIDE - 1] && (rf(x, z - 1) & BLOCK_EAST) === 0 && (rf(x - 1, z) & BLOCK_NORTH) === 0) {
                        sBuf[si - FLOOD_SIDE - 1] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz - 1;
                    }
                    if ((cur & BLOCK_NORTH_WEST) === 0 && !sBuf[si + FLOOD_SIDE - 1] && (rf(x, z - 1) & BLOCK_WEST) === 0 && (rf(x + 1, z) & BLOCK_NORTH) === 0) {
                        sBuf[si + FLOOD_SIDE - 1] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz - 1;
                    }
                    if ((cur & BLOCK_SOUTH_EAST) === 0 && !sBuf[si - FLOOD_SIDE + 1] && (rf(x, z + 1) & BLOCK_EAST) === 0 && (rf(x - 1, z) & BLOCK_SOUTH) === 0) {
                        sBuf[si - FLOOD_SIDE + 1] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz + 1;
                    }
                    if ((cur & BLOCK_SOUTH_WEST) === 0 && !sBuf[si + FLOOD_SIDE + 1] && (rf(x, z + 1) & BLOCK_WEST) === 0 && (rf(x + 1, z) & BLOCK_SOUTH) === 0) {
                        sBuf[si + FLOOD_SIDE + 1] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz + 1;
                    }
                } else {
                    if (x > 0 && fromWOk) {
                        if (rx === 0) { complete = false; }
                        else { const i = si - FLOOD_SIDE; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz; } }
                    }
                    if (x < 16383 && fromEOk) {
                        if (rx === FLOOD_SIDE - 1) { complete = false; }
                        else { const i = si + FLOOD_SIDE; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz; } }
                    }
                    if (z > 0 && fromSOk) {
                        if (rz === 0) { complete = false; }
                        else { const i = si - 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx; zBuf[tail++] = rz - 1; } }
                    }
                    if (z < 16383 && fromNOk) {
                        if (rz === FLOOD_SIDE - 1) { complete = false; }
                        else { const i = si + 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx; zBuf[tail++] = rz + 1; } }
                    }
                    if (x > 0 && z > 0 && (cur & BLOCK_NORTH_EAST) === 0 && (rf(x, z - 1) & BLOCK_EAST) === 0 && (rf(x - 1, z) & BLOCK_NORTH) === 0) {
                        if (rx === 0 || rz === 0) { complete = false; }
                        else { const i = si - FLOOD_SIDE - 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz - 1; } }
                    }
                    if (x < 16383 && z > 0 && (cur & BLOCK_NORTH_WEST) === 0 && (rf(x, z - 1) & BLOCK_WEST) === 0 && (rf(x + 1, z) & BLOCK_NORTH) === 0) {
                        if (rx === FLOOD_SIDE - 1 || rz === 0) { complete = false; }
                        else { const i = si + FLOOD_SIDE - 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz - 1; } }
                    }
                    if (x > 0 && z < 16383 && (cur & BLOCK_SOUTH_EAST) === 0 && (rf(x, z + 1) & BLOCK_EAST) === 0 && (rf(x - 1, z) & BLOCK_SOUTH) === 0) {
                        if (rx === 0 || rz === FLOOD_SIDE - 1) { complete = false; }
                        else { const i = si - FLOOD_SIDE + 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx - 1; zBuf[tail++] = rz + 1; } }
                    }
                    if (x < 16383 && z < 16383 && (cur & BLOCK_SOUTH_WEST) === 0 && (rf(x, z + 1) & BLOCK_WEST) === 0 && (rf(x + 1, z) & BLOCK_SOUTH) === 0) {
                        if (rx === FLOOD_SIDE - 1 || rz === FLOOD_SIDE - 1) { complete = false; }
                        else { const i = si + FLOOD_SIDE + 1; if (!sBuf[i]) { sBuf[i] = d; xBuf[tail] = rx + 1; zBuf[tail++] = rz + 1; } }
                    }
                }
            }
        } else {
            while (head < tail) {
                const rx = xBuf[head]!, rz = zBuf[head++]!;
                const x = x0 + rx, z = z0 + rz, d = sBuf[rx * FLOOD_SIDE + rz]! + 1;
                for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                    if (!dx && !dz) continue;
                    const nx = x + dx, nz = z + dz;
                    if (nx < 0 || nz < 0 || nx >= 16384 || nz >= 16384) continue;
                    const nrx = rx + dx, nrz = rz + dz;
                    if (nrx < 0 || nrz < 0 || nrx >= FLOOD_SIDE || nrz >= FLOOD_SIDE) {
                        if (complete && grid.canTravel(lvl, nx, nz, -dx, -dz, 1, 0, grid.CollisionType.NORMAL)) complete = false;
                        continue;
                    }
                    const i = nrx * FLOOD_SIDE + nrz;
                    if (sBuf[i] || !grid.canTravel(lvl, nx, nz, -dx, -dz, 1, 0, grid.CollisionType.NORMAL)) continue;
                    sBuf[i] = d; xBuf[tail] = nrx; zBuf[tail++] = nrz;
                }
            }
        }
        return extractFlood(x0, z0, lvl, sBuf, xBuf, zBuf, tail, complete);
    };
    // The length of a walk read from the flood of its start (or reverse flood of its goal), null when the walk has no
    // path, or undefined when the flood does not decide it (the walk then goes to findLongPath). A path that leaves the
    // box is at least 2 * (FLOOD_R + 1) - cheb(start, goal) long, so a shorter distance inside the box is the shortest path.
    const cacheFloodPut = (map: Map<string, Flood>, key: string, f: Flood) => {
        if (map.size >= FLOOD_KEEP) map.delete(map.keys().next().value!);
        map.set(key, f);
    };
    const cacheFloodHit = (map: Map<string, Flood>, key: string, f: Flood) => {
        map.delete(key);
        map.set(key, f);
    };
    const noteMiss = (map: Map<string, number>, key: string): boolean => {
        const n = (map.get(key) ?? 0) + 1;
        if (n < FLOOD_AFTER) {
            if (map.size >= 2048) map.delete(map.keys().next().value!);
            map.set(key, n);
            return false;
        }
        map.delete(key);
        return true;
    };
    const floodLength = (from: Tile, to: Tile, blocked: DoorBlock[], tol: number): number | null | undefined => {
        if (from.level !== to.level) return undefined;
        const c = cheb(from, to);
        if (c > FLOOD_R) return undefined;
        const goal = pack(to.level, to.x, to.z), startKey = pack(from.level, from.x, from.z);
        const goalTid = targetSet.get(goal), startTid = tol < NEAR_RING_COUNT.length ? targetSet.get(startKey) : undefined;
        if (goalTid === undefined && startTid === undefined) return undefined;
        const scopeId = `${blocked.length ? idOf(blocked) : 0}:${idOf(activeDanger() ?? noDanger)}`;
        const fKey = `${scopeId}:${from.level},${from.x},${from.z}`;
        const rKey = `${scopeId}:0:${to.level},${to.x},${to.z}`;
        const readFwd = (f: Flood): number | null | undefined => {
            if (goalTid === undefined || goalTid >= f.targets) return undefined;
            const d = lookupFloodDist(f, goal);
            if (d !== undefined) return d <= 2 * (FLOOD_R + 1) - c ? d : undefined;
            return tol === 0 && f.complete ? null : undefined;
        };
        const readRev = (rf: Flood): number | null | undefined => {
            if (startTid === undefined || startTid >= rf.targets) return undefined;
            const d = lookupFloodDist(rf, startKey);
            if (d !== undefined) return d <= 2 * (FLOOD_R + 1) - c ? d : undefined;
            return rf.complete ? null : undefined;
        };
        // The rings beside the goal, nearest first (NEAR_RINGS). The goal's own flood (ring 0, the flood of a walk with
        // no tolerance) waits for its second miss like every flood; the rings of a goal that has it are built at once.
        const nearLength = (): number | null | undefined => {
            for (let g = 0; g < NEAR_RING_COUNT[tol]!; g++) {
                const key = g === 0 ? rKey : `${scopeId}:n${g}:${to.level},${to.x},${to.z}`;
                let rf = revFloods.get(key);
                if (rf && startTid! < rf.targets) cacheFloodHit(revFloods, key, rf);
                else {
                    if (g === 0 && !noteMiss(revFloodMisses, key)) return undefined;
                    const seeds = NEAR_RINGS[g]!.map(([dx, dz]) => [to.x + dx, to.z + dz] as [number, number]);
                    rf = scoped(blocked, () => reverseFloodFrom(to, seeds));
                    floodsBuilt++;
                    cacheFloodPut(revFloods, key, rf);
                }
                const d = lookupFloodDist(rf, startKey);
                if (d !== undefined) {
                    // A path that leaves the box is at least 2 * (FLOOD_R + 1) - c - tol long to a ring tile.
                    if (d > 2 * (FLOOD_R + 1) - c - tol || d >= WAYPOINT_LIMIT) return undefined;
                    floodNear = g > 0;
                    return d;
                }
                if (!rf.complete) return undefined;
            }
            return null;
        };
        let fwdRead = false;
        if (goalTid !== undefined) {
            const f = floods.get(fKey);
            if (f && goalTid < f.targets) {
                cacheFloodHit(floods, fKey, f);
                const v = readFwd(f);
                if (v !== undefined || tol === 0) return v;
                fwdRead = true;
            }
        }
        if (tol === 0 && startTid !== undefined) {
            const rf = revFloods.get(rKey);
            if (rf && startTid < rf.targets) { cacheFloodHit(revFloods, rKey, rf); return readRev(rf); }
        }
        if (tol > 0 && startTid !== undefined) {
            const v = nearLength();
            if (v !== undefined) return v;
        }
        if (!fwdRead && goalTid !== undefined && noteMiss(floodMisses, fKey)) {
            const f = scoped(blocked, () => floodFrom(from));
            floodsBuilt++;
            cacheFloodPut(floods, fKey, f);
            return readFwd(f);
        }
        if (tol === 0 && startTid !== undefined && noteMiss(revFloodMisses, rKey)) {
            const rf = scoped(blocked, () => reverseFloodFrom(to, [[to.x, to.z]]));
            floodsBuilt++;
            cacheFloodPut(revFloods, rKey, rf);
            return readRev(rf);
        }
        return undefined;
    };
    const floodInteractionLength = (from: Tile, to: Tile, blocked: DoorBlock[], q: InteractionTarget): number | null | undefined => {
        if (from.level !== to.level) return undefined;
        const span = Math.max(q.width, q.height);
        if (span < 1 || span > 8) return undefined;
        const maxC = cheb(from, to) + span + 1;
        if (maxC > FLOOD_R) return undefined;
        const reached = reachedTilesOf(to, blocked, q);
        if (reached.length === 0) return null;
        const startKey = pack(from.level, from.x, from.z);
        if (cheb(from, to) <= span && reached.includes(startKey)) return 0;
        const startTid = targetSet.get(startKey);
        const scopeId = `${blocked.length ? idOf(blocked) : 0}:${idOf(activeDanger() ?? noDanger)}`;
        const fKey = `${scopeId}:${from.level},${from.x},${from.z}`;
        const rKey = `${scopeId}:1:${to.level},${to.x},${to.z}:${interactionKey(q)}`;
        const readFwd = (f: Flood): number | null | undefined => {
            let minD = Infinity;
            for (let i = 0; i < reached.length; i++) {
                const gk = reached[i]!;
                const tid = targetSet.get(gk);
                if (tid === undefined || tid >= f.targets) return undefined;
                const d = lookupFloodDist(f, gk);
                if (d !== undefined && d < minD) minD = d;
            }
            if (minD < Infinity) return minD <= 2 * (FLOOD_R + 1) - maxC && minD < WAYPOINT_LIMIT ? minD : undefined;
            return f.complete ? null : undefined;
        };
        const readRev = (rf: Flood): number | null | undefined => {
            if (startTid === undefined || startTid >= rf.targets) return undefined;
            const d = lookupFloodDist(rf, startKey);
            if (d !== undefined) return d <= 2 * (FLOOD_R + 1) - maxC && d < WAYPOINT_LIMIT ? d : undefined;
            return rf.complete ? null : undefined;
        };
        if (startTid !== undefined) {
            const rf = revFloods.get(rKey);
            if (rf && startTid < rf.targets) { cacheFloodHit(revFloods, rKey, rf); return readRev(rf); }
        }
        const f = floods.get(fKey);
        if (f) {
            const v = readFwd(f);
            if (v !== undefined) { cacheFloodHit(floods, fKey, f); return v; }
        }
        if (startTid !== undefined && noteMiss(revFloodMisses, rKey)) {
            const seeds: [number, number][] = new Array(reached.length);
            for (let i = 0; i < reached.length; i++) {
                const k = reached[i]!;
                seeds[i] = [(k >>> 14) & 0x3fff, k & 0x3fff];
            }
            const rf = scoped(blocked, () => reverseFloodFrom(to, seeds));
            floodsBuilt++;
            cacheFloodPut(revFloods, rKey, rf);
            return readRev(rf);
        }
        let allReachedTargeted = true;
        for (let i = 0; i < reached.length; i++) {
            if (!targetSet.has(reached[i]!)) { allReachedTargeted = false; break; }
        }
        if (allReachedTargeted && noteMiss(floodMisses, fKey)) {
            const f = scoped(blocked, () => floodFrom(from));
            floodsBuilt++;
            cacheFloodPut(floods, fKey, f);
            return readFwd(f);
        }
        return undefined;
    };
    const measureNow = (from: Tile, to: Tile, blocked: DoorBlock[], tol: number, interaction?: InteractionTarget): number | null => {
        const started = performance.now();
        try { return measureLegNow(from, to, blocked, tol, interaction); } finally { pathWork.measured++; pathWork.measureMs += performance.now() - started; }
    };
    const measureLegNow = (from: Tile, to: Tile, blocked: DoorBlock[], tol: number, interaction?: InteractionTarget): number | null => {
        reachedGoal = false;
        const same = from.x === to.x && from.z === to.z;
        if (!interaction && !same && process.env.ROUTE_FLOOD !== '0') {
            floodNear = false;
            const v = floodLength(from, to, blocked, tol);
            if (v !== undefined) { reachedGoal = v !== null && !floodNear; return v; }
        }
        if (interaction && process.env.ROUTE_FLOOD !== '0') {
            const v = floodInteractionLength(from, to, blocked, interaction);
            if (v !== undefined) { reachedGoal = v !== null; return v; }
        }
        if (!interaction) {
            const pf = getPf(), grid = getGrid();
            // A leg that must end on its goal asks for no closest approach (moveNear false): a goal the flood does not
            // reach then returns no path at once, where moveNear scans the 2048x2048 grid for the nearest tile first
            // (8.3 ms against 6.8 ms a null leg, the same lengths on 3,776 legs of a weak account's search).
            if (tol === 0) return scoped(blocked, () => {
                const raw: Uint32Array = grid.findLongPath(from.level, from.x, from.z, to.x, to.z, 1, 1, 1, 0, -1, false, 0, WAYPOINT_LIMIT, grid.CollisionType.NORMAL);
                if (!raw.length) { reachedGoal = same; return same ? 0 : null; }
                const lastPacked = raw[raw.length - 1]!;
                if (((lastPacked >>> 14) & 0x3fff) !== to.x || (lastPacked & 0x3fff) !== to.z) return null;
                // A cut path drops the goal end first (pathfinder.rs pop_back), so a path that ends on the goal is whole.
                reachedGoal = true;
                let len = 0, px = from.x, pz = from.z;
                for (let i = 0; i < raw.length; i++) {
                    const p = raw[i]!, nx = (p >>> 14) & 0x3fff, nz = p & 0x3fff;
                    const dx = nx - px, dz = nz - pz;
                    const adx = dx < 0 ? -dx : dx, adz = dz < 0 ? -dz : dz;
                    len += adx > adz ? adx : adz;
                    px = nx; pz = nz;
                }
                return len;
            });
            const pts: Tile[] | null = scoped(blocked, () => pf.findLongPath(from.level, from.x, from.z, to.x, to.z, WAYPOINT_LIMIT));
            if (pts === null) return null;
            if (pts.length === 0) { reachedGoal = same; return cheb(from, to) <= tol ? 0 : null; }
            const last = pts[pts.length - 1]!;
            if (cheb(last, to) > tol) return null;
            reachedGoal = last.x === to.x && last.z === to.z;
            let len = 0, prev = from;
            for (let i = 0; i < pts.length; i++) { const p = pts[i]!; len += cheb(prev, p); prev = p; }
            return len;
        }
        const q = interaction, grid = getGrid();
        return scoped(blocked, () => {
            if (grid.reached(from.level, from.x, from.z, to.x, to.z, q.width, q.height, 1, q.angle, q.shape, q.blockAccessFlags)) { reachedGoal = true; return 0; }
            const raw: Uint32Array = grid.findLongPath(from.level, from.x, from.z, to.x, to.z, 1, q.width, q.height, q.angle, q.shape, false, q.blockAccessFlags, WAYPOINT_LIMIT, grid.CollisionType.NORMAL);
            if (!raw.length) return null;
            const lastPacked = raw[raw.length - 1]!;
            const endX = (lastPacked >>> 14) & 0x3fff, endZ = lastPacked & 0x3fff;
            if (!grid.reached(from.level, endX, endZ, to.x, to.z, q.width, q.height, 1, q.angle, q.shape, q.blockAccessFlags)) return null;
            // A path at the waypoint limit may be cut short of the tile the flood reached the loc from.
            reachedGoal = raw.length < WAYPOINT_LIMIT;
            let len = 0, px = from.x, pz = from.z;
            for (let i = 0; i < raw.length; i++) {
                const p = raw[i]!, nx = (p >>> 14) & 0x3fff, nz = p & 0x3fff;
                const dx = nx - px, dz = nz - pz;
                const adx = dx < 0 ? -dx : dx, adz = dz < 0 ? -dz : dz;
                len += adx > adz ? adx : adz;
                px = nx; pz = nz;
            }
            return len;
        });
    };
    // Rows of one leg (leg-key.ts): `<leg>|h` the newest exact lengths; `<leg>|<len>|<changes near the walk>` an exact
    // length; `<leg>|w|<changes in the grid>` any other result. A row of the prior store (leg-cache.ts) is read with
    // the whole-scope key it was written with and copied into the rows of the current scope.
    const lookupOrMeasure = (from: Tile, to: Tile, blocked: DoorBlock[], tol: number, interaction?: InteractionTarget): number | null => {
        const leg = interaction
            ? `${from.x},${from.z},${from.level}>${to.x},${to.z},${to.level}:${tol}:${interactionKey(interaction)}`
            : `${from.x},${from.z},${from.level}>${to.x},${to.z},${to.level}:${tol}`;
        const changes = scopeTables(blocked), span = interaction ? Math.max(interaction.width, interaction.height) : 1;
        const store = getCache();
        const hint = store.get(`${leg}|h`);
        if (typeof hint === 'number') {
            const newest = hint % HINT_MOD;
            const v1 = store.get(`${leg}|${newest}|${legKey(changes, from, to, newest, span)}`);
            if (v1 !== undefined) return v1;
            const older = Math.floor(hint / HINT_MOD) - 1;
            if (older >= 0 && older !== newest) {
                const v2 = store.get(`${leg}|${older}|${legKey(changes, from, to, older, span)}`);
                if (v2 !== undefined) return v2;
            }
        }
        const gridKey = `${leg}|w|${windowKey(changes, from)}`;
        const flooded = store.get(gridKey);
        if (flooded !== undefined) {
            if (flooded === null && !activeDanger()?.opened) labelScope(scopePrefix(blocked), blocked);
            return flooded;
        }
        let prefix: string | undefined;
        let v = store.prior?.(`${prefix ??= scopePrefix(blocked)}${leg}`), exact: boolean;
        // A prior length that ends on its goal: a non-null length of a leg with no tolerance or of a loc approach
        // under the waypoint limit (measureNow).
        if (v !== undefined) exact = v !== null && (tol === 0 && !interaction || !!interaction && v < WAYPOINT_LIMIT);
        else { v = measureNow(from, to, blocked, tol, interaction); exact = reachedGoal; }
        if (exact && v !== null) {
            store.set(`${leg}|${v}|${legKey(changes, from, to, v, span)}`, v);
            const next = withHint(hint, v);
            if (next !== hint) store.set(`${leg}|h`, next);
        } else store.set(gridKey, v);
        if (v === null) labelScope(prefix ??= scopePrefix(blocked), blocked);
        return v;
    };
    // True when the labels of the active scope (labelScope) put the two ends in areas no walk joins.
    const scopeSeparated = (from: Tile, to: Tile, blocked: DoorBlock[], tol: number, interaction?: InteractionTarget): boolean => {
        if (scopeLabels.size === 0) return false;
        const labels = scopeLabels.get(scopePrefix(blocked));
        if (!labels) return false;
        return interaction ? separatedInteraction(from, to, blocked, tol, interaction, labels) : separated(labels, from, to, tol);
    };
    const measure: PathLength = (from, to, blocked, tol, interaction) => {
        if (from.level !== to.level) return null;
        if (!interaction && tol === 0 && (from.x !== to.x || from.z !== to.z) && !(getPf() as any).isTileWalkable(to.level, to.x, to.z)) return null;
        // Different connected areas: no walk exists, and the search would scan the whole grid (components.ts).
        if (interaction ? separatedInteraction(from, to, blocked, tol, interaction) : separated(areasOf(), from, to, tol)) return null;
        if (scopeSeparated(from, to, blocked, tol, interaction)) return null;
        return lookupOrMeasure(from, to, blocked, tol, interaction);
    };
    measure.measurePrechecked = (from, to, blocked, tol, interaction) => {
        if (from.level !== to.level) return null;
        if (interaction) {
            if (separatedInteraction(from, to, blocked, tol, interaction)) return null;
        } else if (tol === 0 && (from.x !== to.x || from.z !== to.z) && !(getPf() as any).isTileWalkable(to.level, to.x, to.z)) {
            return null;
        }
        if (scopeSeparated(from, to, blocked, tol, interaction)) return null;
        return lookupOrMeasure(from, to, blocked, tol, interaction);
    };
    measure.withPolicy = scoped;
    measure.walkable = t => { const pf = getPf(); (pf as any).initPathfinding(); return (pf as any).isTileWalkable(t.level, t.x, t.z); };
    measure.areaOf = t => areasOf().area(t.level, t.x, t.z);
    measure.addTargets = addTargets;
    measure.floodCount = () => floodsBuilt;
    measure.preloadScopeLabels = preloadScopeLabels;
    // Labels that exist: the map labels of a plain scope, or the labels that SCOPE_LABEL_NULLS measured nulls built.
    // None are built here, so a search that can still finish does not pay a label flood inside its budget.
    measure.scopeAreas = blocked => {
        const labels = plainScope(blocked) ? areasOf() : scopeLabels.get(scopePrefix(blocked));
        if (!labels) return null;
        const grid = getGrid();
        return {
            area: (l, x, z) => labels.area(l, x, z),
            reach: (to, tol, q) => reachAreas(to, tol, q, labels),
            // A walk from a tile that is not walkable leaves it by one step to a neighbour (findLongPath's first step).
            step: t => {
                const out: number[] = [];
                for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                    if ((dx || dz) && grid.canTravel(t.level, t.x, t.z, dx, dz, 1, 0, grid.CollisionType.NORMAL)) {
                        const v = labels.area(t.level, t.x + dx, t.z + dz);
                        if (v === -2) return null;
                        if (v >= 0 && !out.includes(v)) out.push(v);
                    }
                }
                return out;
            },
            // The areas a walk from `at` reaches with `open` open again: a flood from `at` through the opened tiles,
            // which stops at the first labelled tile past them.
            escape: (at, open) => {
                const inside = new Set<number>(open), out: number[] = [];
                return withOpened(grid, open, `${at.level},${at.x},${at.z}`, () => {
                    const seen = new Set<number>([pack(at.level, at.x, at.z)]), qx = [at.x], qz = [at.z];
                    for (let i = 0; i < qx.length; i++) {
                        const x = qx[i]!, z = qz[i]!;
                        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                            if (!(dx || dz) || !grid.canTravel(at.level, x, z, dx, dz, 1, 0, grid.CollisionType.NORMAL)) continue;
                            const k = pack(at.level, x + dx, z + dz);
                            if (seen.has(k)) continue;
                            seen.add(k);
                            if (inside.has(k)) { qx.push(x + dx); qz.push(z + dz); continue; }
                            const v = labels.area(at.level, x + dx, z + dz);
                            if (v >= 0 && !out.includes(v)) out.push(v);
                        }
                    }
                    return out;
                });
            },
        };
    };
    // Ground of monsters that would kill this account is closed for the whole search (danger.ts).
    // Labels first: built under closed danger tiles they would carry one account's danger to every account.
    let dangerDepth = 0;
    measure.withDanger = (acct, from, to, query) => {
        dangerDepth++;
        try {
            return guardRoute(getGrid(), acct, [from, to], query);
        } finally {
            interactionAreasCache.clear();
            reachedTilesCache.clear();
            cache?.save();
            if (--dangerDepth === 0) {
                lastBlocked = undefined;
                lastShut = '';
                lastDanger = undefined;
                lastDk = '-';
                interactionAreasScope = '';
                tablesBlocked = undefined;
                tablesDanger = undefined;
                tables = [NO_CHANGES, NO_CHANGES];
                seen = null;
                qx = null;
                qz = null;
            }
        }
    };
    // A route landing inside the account's closed ground: the closed tiles of the squares that hold it (escapeTiles),
    // which a walk from that landing may cross as a walk from the route start does.
    // An account that avoids harm (guard.ts guardRoute) also has the harm squares holding the landing closed (exposure.ts routeHarmKeep).
    measure.escapeAt = (acct, at) => closedOf(acct.avoidHarm ? [...escapeTiles(acct, at), ...routeHarmKeep(accountCombatLevel(acct), [at], harmThreats(acct.avoidHarm).list).tiles] : escapeTiles(acct, at));
    measure.accountKey = routeDangerAccountKey;
    measure.withOpened = (open, at, query) => withOpened(getGrid(), open, `${at.level},${at.x},${at.z}`, query);
    // Built once on the grid with every door open and no danger ground closed (about 0.3 s for 8 landmarks). Not inside
    // a door or danger scope: the shut doors and closed ground of one account would raise every account's bound.
    // ROUTE_LANDMARKS=0 builds none: the search then uses straight-line bounds only.
    let landmarkTable: Landmarks | null | undefined;
    measure.landmarks = () => {
        if (landmarkTable !== undefined) return landmarkTable;
        if (process.env.ROUTE_LANDMARKS === '0') return landmarkTable = null;
        if (activePathPolicy || dangerDepth > 0 || activeDanger()) return null;
        initPathfindingGuarded(getPf() as any, 'rsPathLength.landmarks');
        const direct = resolveDirectCollisionGrid(getGrid());
        if (!direct) return landmarkTable = null;
        const level = MAINLAND_BOX.level;
        return landmarkTable = buildLandmarks((x, z, dx, dz) => canTravelDirect(direct, level, x, z, dx, dz), MAINLAND_BOX, LUMBRIDGE);
    };
    return measure;
}

// Finds the operable face of the exact placed transport, with the same native
// reach semantics and current account policy as its route cost. No grid mask
// stays active while the caller awaits movement.
export async function interactionApproach(sdk: any, at: Tile, q: InteractionTarget): Promise<Tile | null> {
    const state = sdk.getState(), p = state?.player;
    if (!p || p.level !== at.level || !state.nearbyLocs?.some((l: any) => l.id === q.id && l.x === at.x && l.z === at.z && l.level === at.level)) return null;
    const from: Tile = { x: p.worldX, z: p.worldZ, level: p.level };
    const acct = accountForSdk(sdk);
    if (offThreadRouteWanted()) {
        return queryRouteOffThread<Tile | null>({ kind: 'approach', from, at, q, acct: JSON.parse(JSON.stringify(acct)) });
    }
    const pf = await loadPathfinding(), grid = await import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    initPathfindingGuarded(pf as any, 'interactionApproach');
    const facts = getKnownDoorFacts();
    const blocked = facts.filter(d => doorBlocks(d, acct)).map(doorBlock).map(b => b.whenAxis === undefined ? { ...b, ...pf.getDoorAt(b.level, b.x, b.z) } : b);
    return withDoorPolicy(grid, blocked, () => {
        const reached = (t: Tile) => grid.reached(t.level, t.x, t.z, at.x, at.z, q.width, q.height, 1, q.angle, q.shape, q.blockAccessFlags);
        if (reached(from)) return from;
        const path = grid.findLongPath(from.level, from.x, from.z, at.x, at.z, 1, q.width, q.height, q.angle, q.shape, false, q.blockAccessFlags, 500, grid.CollisionType.NORMAL);
        if (!path.length) return null;
        const packed = path[path.length - 1]!, end = { x: (packed >>> 14) & 0x3fff, z: packed & 0x3fff, level: (packed >>> 28) & 3 };
        return reached(end) ? end : null;
    });
}
