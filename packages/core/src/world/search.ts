import type { InteractionTarget } from '../../../knowledge/src/transports';
import { KARAMJA_STONES_TRAVEL, loadTravel, RIVER_LOG_TRAVEL, TOBAN_PLATEAU_TRAVEL, travelAllowed, WATERFALL_ISLAND_TRAVEL, type Travel } from '../travel';
import { doorBlock, doorBlocks, normalizeTransports, transportAllowed } from './filters';
import { createRouteCache } from './route-cache';
import { areaMatchesNode, areasDisjoint, buildWorldGraph, lowerBoundX, solveLowerBounds, tileAreaList, upperBoundX, type ApproachTransport, type LowerBoundFilter, type LowerBoundGraph, type WorldGraph } from './graph';
import { landmarkBound, landmarkRange, landmarkValue, NO_RANGE } from './landmarks';
import { GOAL_TOL, loadKnowledgeJson, MAX_LEG, PORTAL_TOL, routeFares, tileKey, TRANSPORT_COST, type Account, type Door, type Leg, type RouteOptions, type ScopeAreas, type Tile, type Transport, type World, type WorldOptions } from './model';

class MinHeap<T extends { f: number }> {
    private a: T[] = [];
    get size() { return this.a.length; }
    clear() { this.a = []; }
    push(t: T) {
        const a = this.a;
        const f = t.f;
        let i = a.length;
        a.push(t);
        while (i > 0) {
            const p = (i - 1) >> 1;
            const parent = a[p]!;
            if (parent.f <= f) break;
            a[i] = parent;
            i = p;
        }
        a[i] = t;
    }
    pop(): T | undefined {
        const a = this.a;
        const top = a[0];
        const last = a.pop();
        const len = a.length;
        if (len > 0 && last !== undefined) {
            const lf = last.f;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1;
                if (l >= len) break;
                const r = l + 1;
                let m = l;
                let best = a[l]!;
                if (r < len && a[r]!.f < best.f) { m = r; best = a[r]!; }
                if (lf <= best.f) break;
                a[i] = best;
                i = m;
            }
            a[i] = last;
        }
        return top;
    }
}

type SearchEntry = {
    nodeIdx: number;
    stateBase: number;
    id: number;
    fare: number;
    tile: Tile;
    g: number;
    f: number;
    prev: number;
    leg: Leg | null;
    walkFromIdx?: number;
    walkFromTile?: Tile;
    walkToIdx?: number;
    walkToTile?: Tile;
    tol?: number;
    interaction?: InteractionTarget;
    qId?: number;
    approach?: Transport;
    approachIdx?: number;
    floodRefined?: boolean;
};

// A search still running after this long checks whether any chain of walks, transports and travel can join its start
// to its goal (goalReachable). Without one it ends with no_route at once: the lazy search proves no route only after
// it has measured every walk on the start's side of the map. For a 10 HP account from Lumbridge to Catherby (White Wolf
// Mountain closed) that took 48 s with a cold leg cache, past the 45 s route budget.
export const AREA_CHECK_AFTER_MS = 1000;

/**
 * Whether a chain of the search's own legs can join `from` to `to`, on the area labels of the active scope: a walk
 * joins two ends in one area at most MAX_LEG apart (plus the reach of their boxes), and each allowed transport or
 * travel joins its start to its landings. Each join is the same or wider than a leg the search can make, so a false
 * result proves that the search has no route.
 */
export function goalReachable(
    scope: ScopeAreas,
    from: Tile, to: Tile, goalTol: number,
    transports: readonly Transport[], allowedT: Uint8Array, travel: readonly Travel[], travelOk: (t: Travel) => boolean,
    // Areas a walk from a landing reaches past the closed squares that hold it (search.ts escapeOf), if any.
    escaped: (t: Tile) => readonly number[] = () => [],
): boolean {
    const area = scope.area;
    // A box past the loaded map gets the map square node (< 0), which joins every area of that square.
    const squares = new Map<number, number[]>();
    const square = (t: Tile): number => {
        const id = -1 - ((t.level << 16) | ((t.x >> 6) << 8) | (t.z >> 6));
        if (!squares.has(id)) {
            const x0 = t.x & ~63, z0 = t.z & ~63, seen: number[] = [];
            for (let x = x0; x < x0 + 64; x++) for (let z = z0; z < z0 + 64; z++) { const v = area(t.level, x, z); if (v >= 0 && !seen.includes(v)) seen.push(v); }
            squares.set(id, seen);
        }
        return id;
    };
    // The areas within r of a tile. A tile in the loaded map with no walkable tile in reach gets a node of its own
    // (< 0): no walk reaches it, and a transport that lands on it joins the transports that leave from it.
    const lone = new Map<string, number>();
    const near = (t: Tile, r: number, w = 1, h = 1): number[] => {
        const found: number[] = [];
        for (let x = t.x - r; x <= t.x + w - 1 + r; x++) for (let z = t.z - r; z <= t.z + h - 1 + r; z++) {
            const v = area(t.level, x, z);
            if (v === -2) return [square(t)];
            if (v >= 0 && !found.includes(v)) found.push(v);
        }
        if (found.length) return found;
        const k = `${t.level},${t.x},${t.z}`;
        let id = lone.get(k);
        if (id === undefined) lone.set(k, id = -(1 << 30) - lone.size);
        return [id];
    };
    // A walk with no tolerance ends on its tile, so a walkable tile is in its own area only, and a walk from a tile that
    // is not walkable starts with one step (ScopeAreas.step). A box would reach over a wall: the open air of an upper
    // floor is one walkable area across the whole map, and a box round the Lumbridge windmill top joined it.
    const own = (t: Tile): number[] => {
        const v = area(t.level, t.x, t.z);
        if (v >= 0) return [v];
        const s = v === -2 ? null : scope.step(t);
        return s === null ? [square(t)] : s.length ? s : near(t, 0);
    };
    const landed = (t: Tile): number[] => { const e = escaped(t); return e.length ? [...new Set([...own(t), ...e])] : own(t); };

    // Ends: the tiles where a walk starts or stops, with their areas and box reach.
    type End = { t: Tile; areas: number[]; r: number };
    const ends: End[] = [], out: number[][] = [];
    const end = (t: Tile, areas: number[], r = 1): number => { ends.push({ t, areas, r }); out.push([]); return ends.length - 1; };
    // A goal is reached by a walk that ends within goalTol of it, or by a landing on it.
    const startEnd = end(from, own(from)), goalEnd = end(to, goalTol > 0 ? [...new Set([...near(to, goalTol), ...own(to)])] : own(to), goalTol);
    const first = [startEnd];
    for (let i = 0; i < transports.length; i++) {
        if (!allowedT[i]) continue;
        // A transport with an interaction and no entry tile is used from any tile that reaches its loc (approach legs).
        const t = transports[i]!, q = t.interaction, at = t.entry ?? t.from;
        const r = q && !t.entry ? Math.max(PORTAL_TOL, q.width, q.height) : 1;
        const reach = q && !t.entry ? scope.reach(at, r, q) : null;
        const src = end(at, q && !t.entry ? reach === null ? [square(at)] : reach.length ? reach : near(at, 0) : own(at), r + Math.max(q?.width ?? 1, q?.height ?? 1));
        out[src]!.push(end(t.to, landed(t.to)));
    }
    for (const t of travel) {
        if (!travelOk(t)) continue;
        const lands = [t.to, ...(t.lands ?? [])].map(l => end(l, landed(l)));
        // A teleport leaves from the route start.
        if (t.from) out[end(t.from, own(t.from))]!.push(...lands); else first.push(...lands);
    }

    // Walks: union the ends that share an area (a map square node stands for each area of its square) and lie within
    // MAX_LEG of each other, by buckets of MAX_LEG tiles.
    const parent = Int32Array.from(ends.keys());
    const findRoot = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
    const unite = (a: number, b: number) => { const x = findRoot(a), y = findRoot(b); if (x !== y) parent[x] = y; };
    const byArea = new Map<number, number[]>();
    for (let i = 0; i < ends.length; i++) {
        const seen = new Set<number>();
        for (const a of ends[i]!.areas) {
            if (!seen.has(a)) {
                seen.add(a);
                const list = byArea.get(a); if (list) list.push(i); else byArea.set(a, [i]);
            }
            const sq = squares.get(a);
            if (sq) for (let s = 0; s < sq.length; s++) {
                const v = sq[s]!;
                if (seen.has(v)) continue;
                seen.add(v);
                const list = byArea.get(v); if (list) list.push(i); else byArea.set(v, [i]);
            }
        }
    }
    const bucketKey = (lvl: number, bx: number, bz: number) => (lvl * 65536 + (bx + 32768)) * 65536 + (bz + 32768);
    for (const list of byArea.values()) {
        const buckets = new Map<number, number[]>();
        for (let idx = 0; idx < list.length; idx++) {
            const i = list[idx]!;
            const { t } = ends[i]!, k = bucketKey(t.level, Math.floor(t.x / MAX_LEG), Math.floor(t.z / MAX_LEG));
            const b = buckets.get(k); if (b) b.push(i); else buckets.set(k, [i]);
        }
        // Two ends of one bucket are under MAX_LEG apart; one close pair joins two neighbouring buckets.
        for (const b of buckets.values()) for (let n = 1; n < b.length; n++) unite(b[0]!, b[n]!);
        for (const b of buckets.values()) {
            const bt = ends[b[0]!]!.t;
            const lvl = bt.level, bx = Math.floor(bt.x / MAX_LEG), bz = Math.floor(bt.z / MAX_LEG);
            for (const [dx, dz] of [[1, -1], [1, 0], [1, 1], [0, 1]] as const) {
                const other = buckets.get(bucketKey(lvl, bx + dx, bz + dz));
                if (!other || findRoot(b[0]!) === findRoot(other[0]!)) continue;
                pair: for (let bi = 0; bi < b.length; bi++) {
                    const i = b[bi]!, ti = ends[i]!;
                    for (let oi = 0; oi < other.length; oi++) {
                        const j = other[oi]!, tj = ends[j]!;
                        if (Math.max(Math.abs(ti.t.x - tj.t.x), Math.abs(ti.t.z - tj.t.z)) <= MAX_LEG + ti.r + tj.r) { unite(i, j); break pair; }
                    }
                }
            }
        }
    }
    const members = new Map<number, number[]>();
    for (let i = 0; i < ends.length; i++) { const root = findRoot(i), m = members.get(root); if (m) m.push(i); else members.set(root, [i]); }
    const goalRoot = findRoot(goalEnd), done = new Set<number>(), queue: number[] = [];
    const visit = (i: number) => { const root = findRoot(i); if (!done.has(root)) { done.add(root); queue.push(root); } };
    for (const i of first) visit(i);
    while (queue.length) {
        const root = queue.pop()!;
        if (root === goalRoot) return true;
        for (const i of members.get(root)!) for (const j of out[i]!) visit(j);
    }
    return false;
}

// Graphs whose tiles the path measure keeps flood distances to (PathLength.addTargets).
const targetedGraphsByMeasure = new WeakMap<object, WeakSet<WorldGraph>>();
const graphStaticTargets = new WeakMap<WorldGraph, Tile[]>();

function staticTargetsOf(graph: WorldGraph): Tile[] {
    let list = graphStaticTargets.get(graph);
    if (list) return list;
    list = [...graph.waypoints];
    for (let i = 0; i < graph.transports.length; i++) {
        const t = graph.transports[i]!, q = t.interaction;
        if (!q || t.entry) continue;
        const span = Math.max(q.width, q.height);
        if (span < 1 || span > 8) continue;
        for (let dx = -1; dx <= span; dx++) {
            for (let dz = -1; dz <= span; dz++) {
                list.push({ level: t.from.level, x: t.from.x + dx, z: t.from.z + dz });
            }
        }
    }
    graphStaticTargets.set(graph, list);
    return list;
}

// Lossless compact key for an allowed-edge byte mask (14 bits/char in 0x0020..0x401f: zero surrogates, zero collisions).
function encodeBitMask(mask: Uint8Array): string {
    const len = mask.length;
    const chunks = Math.ceil(len / 14);
    const codes = new Array<number>(chunks);
    for (let c = 0, i = 0; c < chunks; c++) {
        let bits = 0;
        for (let b = 0; b < 14 && i < len; b++, i++) if (mask[i]) bits |= 1 << b;
        codes[c] = 0x20 + bits;
    }
    return String.fromCharCode(...codes);
}

function buildLowerBoundFilter(
    allowedT: Uint8Array,
    fixedTravel: readonly Travel[],
    travelOk: (t: Travel) => boolean,
    anywhereIndexed?: readonly { t: Travel; toIdx: number }[],
): LowerBoundFilter {
    const T = allowedT.length;
    const F = fixedTravel.length;
    const edgeAllowed = new Uint8Array(T + F);
    edgeAllowed.set(allowedT, 0);
    for (let j = 0; j < F; j++) edgeAllowed[T + j] = travelOk(fixedTravel[j]!) ? 1 : 0;
    let key = encodeBitMask(edgeAllowed);
    if (!anywhereIndexed) return { edgeAllowed, key };
    const extraSeeds: { nodeIdx: number; cost: number }[] = [];
    let anyTag = '';
    for (let i = 0; i < anywhereIndexed.length; i++) {
        const tr = anywhereIndexed[i]!;
        if (!travelOk(tr.t)) continue;
        extraSeeds.push({ nodeIdx: tr.toIdx, cost: tr.t.cost > 0 ? tr.t.cost : 0 });
        anyTag += `,${i}`;
    }
    if (extraSeeds.length === 0) return { edgeAllowed, key };
    return { edgeAllowed, key: `${key}|a${anyTag}`, extraSeeds };
}

/** Executes bidirectional lazy A* over a built world graph under an account's door, danger, and coin budgets. */
export function routeOnGraph(
    graph: WorldGraph,
    opts: WorldOptions,
    from: Tile,
    to: Tile,
    acct: Account,
    routeOpts?: RouteOptions,
): ReturnType<World['route']> {
    const {
        transports, doors, travel, fixedTravel, waypoints, waypointIndex, legByTransport,
        outgoingByIdx, incomingByIdx, transportFromIdx, transportToIdx, strictMask,
        travelFromByIdx, travelToByIdx, anywhereIndexed, levelNodes,
        walkableMask, walkableLevelNodes, approachesByLevel, approachByIndex,
        approachLevelXs, radius, forwardLBGraph, backwardLBGraph, hasAreaOf,
    } = graph;
    const W = waypoints.length;
    const deadline = routeOpts?.deadline ?? Infinity;
    const maxCost = routeOpts?.maxCost ?? Infinity;
    const fromKey = tileKey(from), toKey = tileKey(to);
    const fromExisting = waypointIndex.get(fromKey);
    const toExisting = waypointIndex.get(toKey);
    const dynTiles: Tile[] = [];
    let fromIdx: number;
    if (fromExisting !== undefined) fromIdx = fromExisting;
    else { fromIdx = W + dynTiles.length; dynTiles.push(from); }
    let toIdx: number;
    if (toKey === fromKey) toIdx = fromIdx;
    else if (toExisting !== undefined) toIdx = toExisting;
    else { toIdx = W + dynTiles.length; dynTiles.push(to); }

    const totalNodes = W + dynTiles.length;
    const approachOffset = totalNodes;
    const totalStates = totalNodes + transports.length;
    const strictTo = toIdx < W ? strictMask[toIdx] === 1 : false;
    const walkableFn = opts.pathLength.walkable;
    const dynWalkable = new Uint8Array(dynTiles.length);
    for (let d = 0; d < dynTiles.length; d++) dynWalkable[d] = !walkableFn || walkableFn(dynTiles[d]!) ? 1 : 0;
    const isWalkable = (idx: number): boolean => idx < W ? walkableMask[idx] === 1 : dynWalkable[idx - W] === 1;
    const { startAreasOf, endAreasOf } = graph.routeAreas(dynTiles);
    if (opts.pathLength.addTargets) {
        let targeted = targetedGraphsByMeasure.get(opts.pathLength);
        if (!targeted) targetedGraphsByMeasure.set(opts.pathLength, targeted = new WeakSet());
        if (!targeted.has(graph)) { targeted.add(graph); opts.pathLength.addTargets(staticTargetsOf(graph)); }
        opts.pathLength.addTargets(dynTiles);
    }

    const allowedT = new Uint8Array(transports.length);
    for (let i = 0; i < transports.length; i++) allowedT[i] = transportAllowed(transports[i]!, acct) ? 1 : 0;
    const travelZeroOk = new Map<Travel, boolean>();
    for (const t of travel) travelZeroOk.set(t, travelAllowed(t, acct));
    const hasAnywhere = anywhereIndexed.some(tr => travelZeroOk.get(tr.t));
    const fwdLBFilter = buildLowerBoundFilter(allowedT, fixedTravel, t => travelZeroOk.get(t)!);
    const bwdLBFilter = hasAnywhere
        ? buildLowerBoundFilter(allowedT, fixedTravel, t => travelZeroOk.get(t)!, anywhereIndexed)
        : fwdLBFilter;
    // A walk leg's estimate before it is measured: the landmark floor (landmarks.ts) where it beats the straight line,
    // so a leg behind a wall is not measured while the search can still finish without it. Node ranges cover the
    // radius box, which holds every leg end (tol <= radius); the route ends take their own values.
    const lmk = forwardLBGraph.landmarks?.radius === radius ? forwardLBGraph.landmarks : undefined;
    const D = dynTiles.length, lmCount = lmk?.count ?? 0;
    const dynPoint = new Uint16Array(lmCount * D), dynLo = new Uint16Array(lmCount * D), dynHi = new Uint16Array(lmCount * D);
    if (lmk) for (let d = 0; d < D; d++) for (let k = 0; k < lmCount; k++) {
        const t = dynTiles[d]!;
        dynPoint[k * D + d] = landmarkValue(lmk.lm, k, t.x, t.z, t.level);
        landmarkRange(lmk.lm, k, t, GOAL_TOL, dynLo, dynHi, k * D + d);
    }
    const walkFloor = (a: number, b: number): number => {
        const aDyn = a >= W, bDyn = b >= W;
        return landmarkBound(aDyn ? dynPoint : lmk!.point, aDyn ? a - W : a, aDyn ? D : W,
            bDyn ? dynLo : lmk!.lo, bDyn ? dynHi : lmk!.hi, bDyn ? b - W : b, bDyn ? D : W, lmCount);
    };
    const blocked = doors.filter(d => doorBlocks(d, acct)).map(doorBlock);
    // A walk from a transport or travel landing inside the account's closed ground may cross the squares that hold the
    // landing, as a walk from the route start may (danger/guard.ts escapeTiles). Without it a route whose halves both
    // plan (a ladder that lands in a hunter's square, then the walk out) does not plan as one route.
    const landing = new Uint8Array(totalNodes);
    for (let i = 0; i < transports.length; i++) if (allowedT[i]) landing[transportToIdx[i]!] = 1;
    for (let n = 0; n < W; n++) if (travelToByIdx[n]!.length) landing[n] = 1;
    const escapes = new Map<number, Int32Array>();
    const escapeOf = (idx: number, tile: Tile): Int32Array | null => {
        if (!landing[idx] || !opts.pathLength.escapeAt || !opts.pathLength.withOpened) return null;
        let e = escapes.get(idx);
        if (!e) escapes.set(idx, e = opts.pathLength.escapeAt(acct, tile));
        return e.length ? e : null;
    };
    const searchStart = performance.now();
    let areaChecked = !opts.pathLength.scopeAreas;
    // Inside the danger and door scope of the search, so the labels close what the walks cannot pass. A scope with no
    // labels yet is checked again later: its measured nulls build them (pathfinding.ts SCOPE_LABEL_NULLS), and a
    // search with no route measures many nulls.
    const unreachable = (): boolean => {
        const scope = opts.pathLength.scopeAreas!(blocked);
        if (!scope) return false;
        areaChecked = true;
        const goalTol = strictTo ? 0 : opts.goalTolerance ?? GOAL_TOL;
        // The areas a walk from a landing reaches through its opened escape tiles (escapeOf).
        const escaped = (t: Tile): number[] => { const e = opts.pathLength.escapeAt?.(acct, t); return e?.length ? scope.escape(t, e) : []; };
        return !goalReachable(scope, from, to, goalTol, transports, allowedT, travel, t => travelZeroOk.get(t)!, escaped);
    };

    const search = (trackFares: boolean): ReturnType<World['route']> => {
        const numCache = new Map<number, number | null>();
        const strCache = new Map<string, number | null>();
        const fastWalkKeyOk = totalNodes < 16384 && transports.length < 16384;
        const walkFn = (hasAreaOf && opts.pathLength.measurePrechecked) ? opts.pathLength.measurePrechecked : opts.pathLength;
        const boundFn = hasAreaOf ? opts.pathLength.measurePrecheckedOrBound : undefined;
        const measureLeg = (aIdx: number, aTile: Tile, bTile: Tile, tol: number, interaction?: InteractionTarget) => {
            const fn = tol <= 1 || interaction ? walkFn : opts.pathLength;
            const open = escapeOf(aIdx, aTile);
            if (!open) return fn(aTile, bTile, blocked, tol, interaction);
            return opts.pathLength.withOpened!(open, aTile, () => fn(aTile, bTile, blocked, tol, interaction));
        };
        const measureLegOrBound = (aIdx: number, aTile: Tile, bTile: Tile, tol: number, interaction?: InteractionTarget): number | null | { minCost: number } => {
            if (!boundFn || !(tol === 0 || interaction)) return measureLeg(aIdx, aTile, bTile, tol, interaction);
            const open = escapeOf(aIdx, aTile);
            if (!open) return boundFn(aTile, bTile, blocked, tol, interaction);
            return opts.pathLength.withOpened!(open, aTile, () => boundFn(aTile, bTile, blocked, tol, interaction));
        };
        const walk = (aIdx: number, aTile: Tile, bIdx: number, bTile: Tile, tol: number, interaction?: InteractionTarget, qId = -1, allowBound = false): number | null | { minCost: number } => {
            if (fastWalkKeyOk && tol >= 0 && tol < 64 && qId >= -1 && qId < 16383) {
                const k = ((aIdx * 16384 + bIdx) * 64 + tol) * 16384 + (qId + 1);
                const cached = numCache.get(k);
                if (cached !== undefined) return cached;
                const v = allowBound ? measureLegOrBound(aIdx, aTile, bTile, tol, interaction) : measureLeg(aIdx, aTile, bTile, tol, interaction);
                if (typeof v !== 'object' || v === null) numCache.set(k, v);
                return v;
            }
            const k = `${aIdx}>${bIdx}:${tol}:${qId >= 0 ? qId : interaction ? JSON.stringify(interaction) : ''}`;
            const cached = strCache.get(k);
            if (cached !== undefined) return cached;
            const v = allowBound ? measureLegOrBound(aIdx, aTile, bTile, tol, interaction) : measureLeg(aIdx, aTile, bTile, tol, interaction);
            if (typeof v !== 'object' || v === null) strCache.set(k, v);
            return v;
        };

        // Each orientation is a complete lazy A* over the same directed graph.
        // Interleave path measurements; return only a settled goal or an empty
        // frontier, never the first meeting of two unfinished searches.
        function* run(backward: boolean): Generator<void, ReturnType<World['route']>, void> {
            const startTile = backward ? to : from, finishTile = backward ? from : to;
            const rootIdx = backward ? toIdx : fromIdx, goalIdx = backward ? fromIdx : toIdx;
            const goalBoundIdx = goalIdx < W ? goalIdx : W;
            const lower = solveLowerBounds(backward ? backwardLBGraph : forwardLBGraph, goalBoundIdx, finishTile, radius, backward ? bwdLBFilter : fwdLBFilter);
            const h = (idx: number) => idx === goalIdx ? 0 : idx < W ? lower[idx]! : 0;

            const heap = new MinHeap<SearchEntry>();
            // Fast flat arrays when trackFares is false (only fare=0 exists), numeric state ids when fares vary.
            const doneFast = trackFares ? null : new Uint8Array(totalStates);
            const bestFast = trackFares ? null : new Float64Array(totalStates);
            const bestResolvedFast = trackFares ? null : new Float64Array(totalStates).fill(Infinity);
            const prevFast = trackFares ? null : new Int32Array(totalStates).fill(-1);
            const legFast = trackFares ? null : new Array<Leg | null>(totalStates).fill(null);
            const doneMap = trackFares ? new Set<number>() : null;
            const bestMap = trackFares ? new Map<number, number>() : null;
            const viaMap = trackFares ? new Map<number, { prev: number; leg: Leg }>() : null;
            const settledMap = trackFares ? new Map<number, { fare: number; cost: number }[]>() : null;

            const isDone = (id: number): boolean => trackFares ? doneMap!.has(id) : doneFast![id] === 1;
            const dominated = (stateBase: number, fare: number, cost: number): boolean => {
                if (!trackFares) return false;
                const list = settledMap!.get(stateBase);
                if (!list) return false;
                for (let i = 0; i < list.length; i++) {
                    const s = list[i]!;
                    if (s.fare <= fare && s.cost <= cost) return true;
                }
                return false;
            };
            const makeId = (stateBase: number, fare: number): number => trackFares ? fare * totalStates + stateBase : stateBase;

            const rootId = makeId(rootIdx, 0);
            if (!trackFares) bestResolvedFast![rootId] = 0;
            // Forward lower bounds are exact for every non-root state (anywhere teleports leave only from rootIdx);
            // backward lower bounds are exact whenever no anywhere teleport is available for this account.
            const fAdmissible = !backward || !hasAnywhere;
            const entryPool: SearchEntry[] = [];
            const releaseEntry = (entry: SearchEntry) => {
                entry.leg = null;
                entry.walkFromTile = undefined;
                entry.walkToTile = undefined;
                entry.interaction = undefined;
                entry.approach = undefined;
                entry.floodRefined = undefined;
                entryPool.push(entry);
            };
            const pushEntry = (
                nodeIdx: number, stateBase: number, id: number, fare: number, tile: Tile,
                g: number, f: number, prev: number, leg: Leg | null,
                walkFromIdx?: number, walkFromTile?: Tile, walkToIdx?: number, walkToTile?: Tile,
                tol?: number, interaction?: InteractionTarget, qId?: number,
                approach?: Transport, approachIdx?: number,
            ) => {
                let entry = entryPool.pop();
                if (entry) {
                    entry.nodeIdx = nodeIdx; entry.stateBase = stateBase; entry.id = id; entry.fare = fare;
                    entry.tile = tile; entry.g = g; entry.f = f; entry.prev = prev; entry.leg = leg;
                    entry.walkFromIdx = walkFromIdx; entry.walkFromTile = walkFromTile;
                    entry.walkToIdx = walkToIdx; entry.walkToTile = walkToTile;
                    entry.tol = tol; entry.interaction = interaction; entry.qId = qId;
                    entry.approach = approach; entry.approachIdx = approachIdx; entry.floodRefined = undefined;
                } else {
                    entry = {
                        nodeIdx, stateBase, id, fare, tile, g, f, prev, leg,
                        walkFromIdx, walkFromTile, walkToIdx, walkToTile,
                        tol, interaction, qId, approach, approachIdx, floodRefined: undefined,
                    };
                }
                heap.push(entry);
            };
            pushEntry(rootIdx, rootIdx, rootId, 0, startTile, 0, h(rootIdx), -1, null);
            const goalTol = opts.goalTolerance ?? GOAL_TOL;
            const enqueueTransport = (e: SearchEntry, nextNodeIdx: number, nextStateBase: number, nextTile: Tile, leg: Leg, approach?: Transport, approachIdx?: number) => {
                const id = makeId(nextStateBase, e.fare);
                if (isDone(id)) return;
                const g = e.g + TRANSPORT_COST;
                const f = g + h(nextNodeIdx);
                if (g >= maxCost || (fAdmissible && f >= maxCost)) return;
                if (!trackFares) {
                    if (g >= bestResolvedFast![id]!) return;
                    bestResolvedFast![id] = g;
                }
                pushEntry(nextNodeIdx, nextStateBase, id, e.fare, nextTile, g, f, e.id, leg, undefined, undefined, undefined, undefined, undefined, undefined, undefined, approach, approachIdx);
            };
            const enqueueWalk = (
                e: SearchEntry,
                nextNodeIdx: number, nextStateBase: number, nextTile: Tile,
                targetIdx: number, targetTile: Tile, tol: number,
                interaction?: InteractionTarget, qId = -1, appObj?: ApproachTransport, approach?: Transport,
                preStartA?: number[] | null, preEndA?: number[] | null,
            ) => {
                if (nextStateBase === e.stateBase) return;
                const wFromIdx = backward ? nextNodeIdx : e.nodeIdx;
                const wFromTile = backward ? nextTile : e.tile;
                if (wFromTile.level !== targetTile.level) return;
                const dx = Math.abs(wFromTile.x - targetTile.x), dz = Math.abs(wFromTile.z - targetTile.z);
                const dist = dx > dz ? dx : dz;
                if (dist > MAX_LEG) return;
                const id = makeId(nextStateBase, e.fare);
                if (isDone(id)) return;
                const rem = dist - tol;
                let est = rem > 0 ? rem : 0;
                if (lmk) {
                    const a = walkFloor(wFromIdx, targetIdx);
                    if (a > est) est = a;
                }
                const g = e.g + est;
                const f = g + h(nextNodeIdx);
                if (g >= maxCost || (fAdmissible && f >= maxCost)) return;
                if (!trackFares && g >= bestResolvedFast![id]!) return;
                if (hasAreaOf) {
                    const sA = preStartA !== undefined ? preStartA : startAreasOf(wFromIdx);
                    const eA = preEndA !== undefined ? preEndA : endAreasOf(targetIdx, tol, interaction, appObj);
                    if (areasDisjoint(sA, eA)) return;
                }
                pushEntry(
                    nextNodeIdx, nextStateBase, id, e.fare, nextTile, g, f, e.id, null,
                    wFromIdx, wFromTile, targetIdx, targetTile, tol, interaction, qId,
                    approach, approach ? qId : undefined,
                );
            };
            const enqueueTravel = (e: SearchEntry, t: Travel, nextIdx: number, nextTile: Tile) => {
                const fare = e.fare + (trackFares ? t.coins : 0);
                const id = makeId(nextIdx, fare);
                if (isDone(id)) return;
                const g = e.g + t.cost;
                const f = g + h(nextIdx);
                if (g >= maxCost || (fAdmissible && f >= maxCost)) return;
                if (!trackFares && g >= bestResolvedFast![id]!) return;
                const allowed = e.fare ? travelAllowed(t, { ...acct, coins: (acct.coins ?? 0) - e.fare }) : travelZeroOk.get(t)!;
                if (!allowed) return;
                if (!trackFares) bestResolvedFast![id] = g;
                pushEntry(nextIdx, nextIdx, id, fare, nextTile, g, f, e.id, { kind: 'travel', travel: t, at: t.from, to: t.to });
            };
            try {
                while (heap.size) {
                    const e = heap.pop()!;
                    if (e.g >= maxCost) { releaseEntry(e); continue; }
                    if (fAdmissible && e.stateBase !== rootIdx && e.f >= maxCost) { releaseEntry(e); return { ok: false, reason: 'no_route' }; }
                    if (isDone(e.id) || dominated(e.stateBase, e.fare, e.g)) { releaseEntry(e); continue; }
                    if (e.walkToTile) {
                        if (!trackFares && e.g >= bestResolvedFast![e.id]!) { releaseEntry(e); continue; }
                        // Both orientations measure the original FORWARD edge,
                        // under the same synchronous policy and shared cache.
                        let res = walk(e.walkFromIdx!, e.walkFromTile!, e.walkToIdx!, e.walkToTile, e.tol!, e.interaction, e.qId, !e.floodRefined);
                        if (typeof res === 'object' && res !== null) {
                            const prevBest = trackFares ? bestMap!.get(e.prev)! : bestFast![e.prev]!;
                            const ng = prevBest + res.minCost;
                            if (ng > e.g) {
                                const nf = ng + h(e.nodeIdx);
                                if (ng >= maxCost || (fAdmissible && nf >= maxCost) || (!trackFares && ng >= bestResolvedFast![e.id]!)) {
                                    releaseEntry(e); yield; continue;
                                }
                                e.g = ng;
                                e.f = nf;
                                e.floodRefined = true;
                                heap.push(e);
                                yield;
                                continue;
                            }
                            e.floodRefined = true;
                            res = walk(e.walkFromIdx!, e.walkFromTile!, e.walkToIdx!, e.walkToTile, e.tol!, e.interaction, e.qId, false);
                        }
                        const c = res as number | null;
                        if (c !== null) {
                            const prevBest = trackFares ? bestMap!.get(e.prev)! : bestFast![e.prev]!;
                            const g = prevBest + c;
                            const f = g + h(e.nodeIdx);
                            if (g >= maxCost || (fAdmissible && f >= maxCost)) { releaseEntry(e); yield; continue; }
                            if (!trackFares) {
                                if (g >= bestResolvedFast![e.id]!) { releaseEntry(e); yield; continue; }
                                bestResolvedFast![e.id] = g;
                            }
                            e.leg = { kind: 'walk', to: e.walkToTile, tolerance: e.tol };
                            e.walkToTile = undefined;
                            e.g = g;
                            e.f = f;
                            heap.push(e);
                        } else {
                            releaseEntry(e);
                        }
                        yield;
                        continue;
                    }
                    if (trackFares) {
                        doneMap!.add(e.id);
                        bestMap!.set(e.id, e.g);
                        const prevList = settledMap!.get(e.stateBase);
                        const filtered = prevList ? prevList.filter(s => s.fare < e.fare || s.cost < e.g) : [];
                        filtered.push({ fare: e.fare, cost: e.g });
                        settledMap!.set(e.stateBase, filtered);
                        if (e.prev >= 0) viaMap!.set(e.id, { prev: e.prev, leg: e.leg! });
                    } else {
                        doneFast![e.id] = 1;
                        bestFast![e.id] = e.g;
                        prevFast![e.id] = e.prev;
                        legFast![e.id] = e.leg;
                    }
                    if (e.stateBase === goalIdx) {
                        const legs: Leg[] = [];
                        if (trackFares) {
                            for (let k = e.id; k !== rootId;) { const v = viaMap!.get(k)!; legs.push(v.leg); k = v.prev; }
                        } else {
                            for (let k = e.id; k !== rootId;) { legs.push(legFast![k]!); k = prevFast![k]!; }
                        }
                        if (!backward) legs.reverse();
                        const cost = e.g;
                        releaseEntry(e);
                        return { ok: true, legs, cost };
                    }

                    if (!e.approach) {
                        if (!backward) {
                            if (e.nodeIdx < W) {
                                const trList = travelFromByIdx[e.nodeIdx]!;
                                for (let i = 0; i < trList.length; i++) {
                                    const tr = trList[i]!;
                                    enqueueTravel(e, tr.t, tr.toIdx, tr.t.to);
                                }
                            }
                            if (e.stateBase === rootIdx) {
                                for (let i = 0; i < anywhereIndexed.length; i++) {
                                    const tr = anywhereIndexed[i]!;
                                    enqueueTravel(e, tr.t, tr.toIdx, tr.t.to);
                                }
                            }
                        } else if (e.nodeIdx < W) {
                            // Backward, a teleport's arrival leads back to the route start, where it is cast.
                            const trList = travelToByIdx[e.nodeIdx]!;
                            for (let i = 0; i < trList.length; i++) {
                                const tr = trList[i]!;
                                const destIdx = tr.fromIdx >= 0 ? tr.fromIdx : goalIdx;
                                enqueueTravel(e, tr.t, destIdx, tr.t.from ?? finishTile);
                            }
                        }
                    }

                    const eLvl = e.tile.level;
                    if (backward) {
                        if (!e.approach && e.nodeIdx < W) {
                            const inc = incomingByIdx[e.nodeIdx]!;
                            for (let i = 0; i < inc.length; i++) {
                                const edge = inc[i]!;
                                if (!allowedT[edge.index]) continue;
                                enqueueTransport(e, edge.fromIdx, edge.fromIdx, edge.entryTile, edge.leg);
                                if (!edge.t.entry && edge.t.interaction) {
                                    enqueueTransport(e, transportFromIdx[edge.index]!, approachOffset + edge.index, edge.fromTile, edge.leg, edge.t, edge.index);
                                }
                            }
                        }
                        const targetTile = e.approach?.from ?? e.tile;
                        const targetIdx = e.approach ? transportFromIdx[e.approachIdx!]! : e.nodeIdx;
                        const q = e.approach?.interaction;
                        const qId = q ? e.approachIdx! : -1;
                        const tol = q ? Math.max(PORTAL_TOL, q.width, q.height) : e.stateBase === toIdx && !strictTo ? goalTol : 0;
                        if (q || tol > 0 || isWalkable(targetIdx)) {
                            const appObj = e.approachIdx !== undefined ? approachByIndex[e.approachIdx] : undefined;
                            const curEndA = hasAreaOf ? endAreasOf(targetIdx, tol, q, appObj) : undefined;
                            if (eLvl >= 0 && eLvl < 4) {
                                const xs = levelNodes.xs[eLvl]!, zs = levelNodes.zs[eLvl]!, ids = levelNodes.ids[eLvl]!;
                                const lo = lowerBoundX(xs, targetTile.x - MAX_LEG), hi = upperBoundX(xs, targetTile.x + MAX_LEG);
                                for (let k = lo; k < hi; k++) {
                                    if (Math.abs(zs[k]! - targetTile.z) > MAX_LEG) continue;
                                    const pIdx = ids[k]!;
                                    enqueueWalk(e, pIdx, pIdx, waypoints[pIdx]!, targetIdx, targetTile, tol, q, qId, appObj, undefined, undefined, curEndA);
                                }
                            }
                            for (let d = 0; d < dynTiles.length; d++) {
                                const pIdx = W + d;
                                enqueueWalk(e, pIdx, pIdx, dynTiles[d]!, targetIdx, targetTile, tol, q, qId, appObj, undefined, undefined, curEndA);
                            }
                        }
                    } else {
                        if (e.approach) {
                            const appIdx = e.approachIdx!;
                            enqueueTransport(e, transportToIdx[appIdx]!, transportToIdx[appIdx]!, e.approach.to, legByTransport[appIdx]!);
                            releaseEntry(e);
                            continue;
                        }
                        if (e.nodeIdx < W) {
                            const out = outgoingByIdx[e.nodeIdx]!;
                            for (let i = 0; i < out.length; i++) {
                                const edge = out[i]!;
                                if (allowedT[edge.index]) enqueueTransport(e, edge.toIdx, edge.toIdx, edge.t.to, edge.leg);
                            }
                        }
                        const curStartA = hasAreaOf ? startAreasOf(e.nodeIdx) : undefined;
                        if (eLvl >= 0 && eLvl < 4) {
                            const xs = walkableLevelNodes.xs[eLvl]!, zs = walkableLevelNodes.zs[eLvl]!, ids = walkableLevelNodes.ids[eLvl]!;
                            const lo = lowerBoundX(xs, e.tile.x - MAX_LEG), hi = upperBoundX(xs, e.tile.x + MAX_LEG);
                            for (let k = lo; k < hi; k++) {
                                if (Math.abs(zs[k]! - e.tile.z) > MAX_LEG) continue;
                                const tIdx = ids[k]!;
                                const tol = tIdx === toIdx && !strictTo ? goalTol : 0;
                                enqueueWalk(e, tIdx, tIdx, waypoints[tIdx]!, tIdx, waypoints[tIdx]!, tol, undefined, -1, undefined, undefined, curStartA);
                            }
                            if (toIdx < W && !strictTo && goalTol > 0 && walkableMask[toIdx] === 0 && waypoints[toIdx]!.level === eLvl) {
                                const tTile = waypoints[toIdx]!;
                                enqueueWalk(e, toIdx, toIdx, tTile, toIdx, tTile, goalTol, undefined, -1, undefined, undefined, curStartA);
                            }
                            const appList = approachesByLevel[eLvl]!, appXs = approachLevelXs[eLvl]!;
                            const aLo = lowerBoundX(appXs, e.tile.x - MAX_LEG), aHi = upperBoundX(appXs, e.tile.x + MAX_LEG);
                            for (let k = aLo; k < aHi; k++) {
                                const app = appList[k]!;
                                if (!allowedT[app.index] || Math.abs(app.t.from.z - e.tile.z) > MAX_LEG) continue;
                                enqueueWalk(e, app.fromIdx, approachOffset + app.index, app.t.from, app.fromIdx, app.t.from, app.tol, app.q, app.index, app, app.t, curStartA);
                            }
                        }
                        for (let d = 0; d < dynTiles.length; d++) {
                            const tIdx = W + d, tTile = dynTiles[d]!;
                            const tol = tIdx === toIdx && !strictTo ? goalTol : 0;
                            if (tol === 0 && !isWalkable(tIdx)) continue;
                            enqueueWalk(e, tIdx, tIdx, tTile, tIdx, tTile, tol, undefined, -1, undefined, undefined, curStartA);
                        }
                    }
                    releaseEntry(e);
                }
                return { ok: false, reason: 'no_route' };
            } finally {
                heap.clear();
                entryPool.length = 0;
                doneMap?.clear();
                viaMap?.clear();
                bestMap?.clear();
                settledMap?.clear();
            }
        }

        const forward = run(false), backward = run(true);
        let steps = 0;
        try {
            for (;;) {
                if ((steps++ & 31) === 0) {
                    const now = performance.now();
                    if (now > deadline) return { ok: false, reason: 'budget' };
                    if (!areaChecked && now - searchStart >= AREA_CHECK_AFTER_MS && unreachable()) return { ok: false, reason: 'no_route' };
                }
                const a = forward.next();
                if (a.done) return a.value;
                const b = backward.next();
                if (b.done) return b.value;
            }
        } finally {
            forward.return({ ok: false, reason: 'no_route' });
            backward.return({ ok: false, reason: 'no_route' });
            numCache.clear();
            strCache.clear();
        }
    };

    // An affordable unconstrained optimum is also the affordable optimum.
    // Keep one state per tile in that common case; only an unfunded result
    // needs the cost/fare frontier. Both passes share the route's deadline.
    const funded = () => {
        const r = search(false);
        return !r.ok || routeFares(r.legs) <= (acct.coins ?? 0) ? r : search(true);
    };
    const policed = () => opts.pathLength.withPolicy ? opts.pathLength.withPolicy(blocked, funded) : funded();
    return opts.pathLength.withDanger ? opts.pathLength.withDanger(acct, from, to, policed) : policed();
}

function estimateLowerBoundFromTile(
    lb: Float32Array,
    lbGraph: LowerBoundGraph,
    waypointIndex: Map<string, number>,
    tile: Tile,
    goalTile: Tile,
    maxCost = Infinity,
): number {
    if (tile.level === goalTile.level && tile.x === goalTile.x && tile.z === goalTile.z) return 0;
    const idx = waypointIndex.get(tileKey(tile));
    if (idx !== undefined) return lb[idx]!;
    const areas = lbGraph.nodeAreas;
    let tileSingle = -2;
    let tileMulti: number[] | null = null;
    let directAreaOk = true;
    if (areas) {
        const tol = Math.max(areas.goalTol, 1);
        const tList = tileAreaList(areas.areaOf, tile, tol);
        if (tList === null) { tileSingle = -2; tileMulti = null; }
        else if (tList.length === 0) { tileSingle = -1; tileMulti = null; }
        else if (tList.length === 1) { tileSingle = tList[0]!; tileMulti = null; }
        else { tileSingle = -2; tileMulti = tList; }
        if (tile.level === goalTile.level) {
            const gList = tileAreaList(areas.areaOf, goalTile, tol);
            if (tList !== null && gList !== null) {
                directAreaOk = !areasDisjoint(tList, gList) && tList.length > 0 && gList.length > 0;
            }
        }
    }
    const gTol = areas ? Math.max(areas.goalTol, GOAL_TOL) : GOAL_TOL;
    const alt = lbGraph.landmarks;
    const lmArea = alt && areas ? alt.lmArea : -1;
    let tLo: Uint16Array | undefined, tHi: Uint16Array | undefined;
    let tLmCount = 0;
    if (alt && lmArea >= 0 && tileSingle === lmArea && tile.level === alt.lm.level) {
        tLmCount = alt.count;
        tLo = new Uint16Array(tLmCount);
        tHi = new Uint16Array(tLmCount);
        for (let k = 0; k < tLmCount; k++) landmarkRange(alt.lm, k, tile, gTol, tLo, tHi, k);
    }
    let best = Infinity;
    if (tile.level === goalTile.level && directAreaOk) {
        let d = Math.max(0, Math.max(Math.abs(tile.x - goalTile.x), Math.abs(tile.z - goalTile.z)) - gTol);
        if (tLmCount > 0 && alt) {
            const gLo = new Uint16Array(tLmCount), gHi = new Uint16Array(tLmCount);
            for (let k = 0; k < tLmCount; k++) {
                const tl = tLo![k]!;
                if (tl === NO_RANGE) continue;
                landmarkRange(alt.lm, k, goalTile, gTol, gLo, gHi, k);
                const gl = gLo[k]!;
                if (gl === NO_RANGE) continue;
                const th = tHi![k]!, gh = gHi[k]!;
                const v = tl > gh ? tl - gh : gl > th ? gl - th : 0;
                if (v > d) d = v;
            }
        }
        best = d;
    }
    if (tile.level >= 0 && tile.level < 4 && tileSingle !== -1) {
        const peers = lbGraph.levelNodes[tile.level]!;
        const pXs = lbGraph.levelXs[tile.level]!;
        const pZs = lbGraph.levelZs[tile.level]!;
        const cap = Math.min(best, maxCost);
        let kStart = 0;
        let kEnd = peers.length;
        if (Number.isFinite(cap)) {
            const reach = Math.ceil(cap) + PORTAL_TOL;
            kStart = lowerBoundX(pXs, tile.x - reach);
            kEnd = upperBoundX(pXs, tile.x + reach);
        }
        const baseN = lbGraph.nodeCount;
        const pLo = tLmCount > 0 ? alt!.lo : undefined;
        const pHi = tLmCount > 0 ? alt!.hi : undefined;
        for (let k = kStart; k < kEnd; k++) {
            const w = peers[k]!;
            const wCost = lb[w]!;
            if (!Number.isFinite(wCost) || wCost >= best) continue;
            if (areas && !areaMatchesNode(tileSingle, tileMulti, areas, w)) continue;
            const dx = pXs[k]! - tile.x, dz = pZs[k]! - tile.z;
            let d = Math.max(dx < 0 ? -dx : dx, dz < 0 ? -dz : dz) - PORTAL_TOL;
            if (d < 0) d = 0;
            if (wCost + d >= best) continue;
            if (tLmCount > 0) {
                let pruned = false;
                for (let m = 0; m < tLmCount; m++) {
                    const tl = tLo![m]!;
                    if (tl === NO_RANGE) continue;
                    const mIdx = m * baseN + w;
                    const wl = pLo![mIdx]!;
                    if (wl === NO_RANGE) continue;
                    const th = tHi![m]!, wh = pHi![mIdx]!;
                    const v = tl > wh ? tl - wh : wl > th ? wl - th : 0;
                    if (v > d) {
                        d = v;
                        if (wCost + d >= best) { pruned = true; break; }
                    }
                }
                if (pruned) continue;
            }
            const total = wCost + d;
            if (total < best) best = total;
        }
    }
    return best;
}

function buildWorld(opts: WorldOptions): World {
    const graph = buildWorldGraph(opts);
    const { transports, travel, fixedTravel, doors, waypointIndex, waypoints, anywhere, anywhereIndexed, forwardLBGraph, backwardLBGraph, radius } = graph;
    const W = waypoints.length;
    const cache = opts.routeCache === false ? null : createRouteCache(graph, opts.pathLength);
    const filterFor = (a: Account, withAnywhere: boolean): LowerBoundFilter => {
        const allowedT = new Uint8Array(transports.length);
        for (let i = 0; i < transports.length; i++) allowedT[i] = transportAllowed(transports[i]!, a) ? 1 : 0;
        return buildLowerBoundFilter(allowedT, fixedTravel, t => travelAllowed(t, a), withAnywhere ? anywhereIndexed : undefined);
    };
    return {
        navigationGraph: () => ({ transports, travel }),
        blockedDoors: acct => doors.filter(d => doorBlocks(d, acct)).map(doorBlock),
        routeGain: (a, b) => travel.some(t => travelAllowed(t, b) && !travelAllowed(t, a)) || doors.some(d => doorBlocks(d, a) && !doorBlocks(d, b)),
        route: cache
            ? (from, to, acct, routeOpts) => cache.route(from, to, acct, routeOpts?.maxCost, () => routeOnGraph(graph, opts, from, to, acct, routeOpts))
            : (from, to, acct, routeOpts) => routeOnGraph(graph, opts, from, to, acct, routeOpts),
        lowerBounds(from, to, acct, richer) {
            const toIdx = waypointIndex.get(tileKey(to));
            const fromIdx = waypointIndex.get(tileKey(from));
            const goalAcct = richer ?? acct;
            const toFilter = filterFor(goalAcct, false);
            const fromFilter = filterFor(acct, true);
            const toLB = solveLowerBounds(forwardLBGraph, toIdx !== undefined ? toIdx : W, to, radius, toFilter);
            const fromLB = solveLowerBounds(backwardLBGraph, fromIdx !== undefined ? fromIdx : W, from, radius, fromFilter);
            let bestAnywhereToGoal = Infinity;
            for (const t of anywhere) {
                if (!travelAllowed(t, goalAcct)) continue;
                const wIdx = waypointIndex.get(tileKey(t.to));
                const rem = wIdx !== undefined ? toLB[wIdx]! : Infinity;
                const c = t.cost + rem;
                if (c < bestAnywhereToGoal) bestAnywhereToGoal = c;
            }
            const fromStart = (tile: Tile, maxCost?: number) => estimateLowerBoundFromTile(fromLB, backwardLBGraph, waypointIndex, tile, from, maxCost);
            const toGoal = (tile: Tile, maxCost?: number) => {
                const direct = estimateLowerBoundFromTile(toLB, forwardLBGraph, waypointIndex, tile, to, maxCost);
                return bestAnywhereToGoal < direct ? bestAnywhereToGoal : direct;
            };
            // The first gained travel or door of a route splits it: the part before it is a route `acct` may take
            // (fromStart), the part after it one `richer` may take (toGoal). A fixed travel is an edge of the bound
            // graphs, so its two ends bound it exactly. The bound graphs walk through walls, so a door adds no cost;
            // its route passes within one tile of it, and each bound may differ by PORTAL_TOL + 1 there.
            const gain = () => {
                if (!richer) return Infinity;
                let best = Infinity;
                for (const t of travel) {
                    if (!travelAllowed(t, richer) || travelAllowed(t, acct)) continue;
                    const before = t.from ? fromStart(t.from) : 0;
                    if (!(before + t.cost < best)) continue;
                    const c = before + t.cost + toGoal(t.to);
                    if (c < best) best = c;
                }
                for (const d of doors) {
                    if (!doorBlocks(d, acct) || doorBlocks(d, richer)) continue;
                    const at = { x: d.x, z: d.z, level: d.level };
                    const c = Math.max(0, fromStart(at) + toGoal(at) - 2 * (PORTAL_TOL + 1));
                    if (c < best) best = c;
                }
                return best;
            };
            // Lower bound of the post-bank leg (`bank -> to`) for any route that uses a travel or door gained at the
            // bank (or a fare/rune/jewellery/held-item travel whose consumable stock the bank increases). Because the
            // prefix `bank -> travel.from` costs >= 0, `t.cost + toGoal(t.to)` holds for every bank regardless of
            // transports or teleports, preventing banks beside `to` (`toGoal ~ 0`) from outranking departure banks.
            const gainToGoal = () => {
                if (!richer) return Infinity;
                const extraCoins = (richer.coins ?? 0) > (acct.coins ?? 0);
                const heldCoins = (acct.coins ?? 0) > 0;
                let best = Infinity;
                for (const t of travel) {
                    if (!travelAllowed(t, richer)) continue;
                    const bankFunded = !travelAllowed(t, acct)
                        || (extraCoins && heldCoins && t.coins > 0)
                        || (t.runes.length > 0 && t.runes.some(r => (richer.counts?.[r.item] ?? 0) > (acct.counts?.[r.item] ?? 0)))
                        || (t.run.how === 'rub' && t.run.items.some(i => (richer.counts?.[i] ?? 0) > (acct.counts?.[i] ?? 0)))
                        || t.needs.some(n => 'held' in n && (richer.counts?.[n.held] ?? 0) > (acct.counts?.[n.held] ?? 0));
                    if (!bankFunded) continue;
                    if (!(t.cost < best)) continue;
                    const c = t.cost + toGoal(t.to, best - t.cost);
                    if (c < best) best = c;
                }
                for (const d of doors) {
                    if (!doorBlocks(d, acct) || doorBlocks(d, richer)) continue;
                    const at = { x: d.x, z: d.z, level: d.level };
                    const c = Math.max(0, toGoal(at, best + PORTAL_TOL + 1) - (PORTAL_TOL + 1));
                    if (c < best) best = c;
                }
                return best;
            };
            return { fromStart, toGoal, gain, gainToGoal };
        },
    };
}

let cachedTransports: Transport[] | undefined;

/** Loads and normalizes static transports from `knowledge/transports.json` without building the route graph. */
export function loadTransports(): readonly Transport[] {
    return cachedTransports ??= normalizeTransports(loadKnowledgeJson<Transport[]>('transports.json'));
}

/** Lightweight metadata reader returning transports and travel edges without constructing the 405 MB route graph. */
export function loadNavigationGraph(): { transports: readonly Transport[]; travel: readonly Travel[] } {
    return { transports: loadTransports(), travel: [...loadTravel(), ...RIVER_LOG_TRAVEL, ...WATERFALL_ISLAND_TRAVEL, ...TOBAN_PLATEAU_TRAVEL, ...KARAMJA_STONES_TRAVEL] };
}

// The route graph (waypoint tables, lower-bound graphs, approach tables: about 405 MB of RSS and 3.19 million objects, with the collision grid that its travel snap makes the SDK build) builds on the
// first route() call (or navigationGraph()/routeGain() when custom transports/travel are supplied). A process that plans its trips off the main thread
// (bot.ts getWorld: offThread) and only asks for doors or static travel/transport metadata never builds it.
export function createWorld(opts: WorldOptions): World {
    let doors: Door[] | undefined = opts.doors, full: World | undefined;
    const doorList = () => doors ??= loadKnowledgeJson<Door[]>('doors.json');
    const built = () => full ??= buildWorld({ ...opts, doors: doorList() });
    const staticJsonGraph = opts.transports === undefined && opts.travel === undefined;
    return {
        navigationGraph: () => full ? full.navigationGraph!() : (staticJsonGraph ? loadNavigationGraph() : built().navigationGraph!()),
        blockedDoors: acct => doorList().filter(d => doorBlocks(d, acct)).map(doorBlock),
        routeGain: (a, b) => full
            ? full.routeGain!(a, b)
            : staticJsonGraph
                ? (loadTravel().some(t => travelAllowed(t, b) && !travelAllowed(t, a)) || doorList().some(d => doorBlocks(d, a) && !doorBlocks(d, b)))
                : built().routeGain!(a, b),
        route: (from, to, acct, routeOpts) => built().route(from, to, acct, routeOpts),
        lowerBounds: (from, to, acct, richer) => built().lowerBounds!(from, to, acct, richer),
    };
}
