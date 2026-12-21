import type { InteractionTarget } from '../../../knowledge/src/transports';
import { crossingTravel, KARAMJA_STONES_TRAVEL, loadCrossings, loadTravel, RIVER_LOG_TRAVEL, TOBAN_PLATEAU_TRAVEL, WATERFALL_ISLAND_TRAVEL, type Travel } from '../travel';
import { normalizeTransports } from './filters';
import { landmarkRange, landmarkValue, NO_RANGE, type Landmarks } from './landmarks';
import { entryOf, GOAL_TOL, loadKnowledgeJson, PORTAL_TOL, tileKey, TRANSPORT_COST, type Door, type Leg, type Tile, type Transport, type WorldOptions } from './model';

export type LevelBuckets = {
    ids: Int32Array[];
    xs: Int32Array[];
    zs: Int32Array[];
};

/** Groups nodes by plane and sorts each plane by x then z for bounded range scans. */
export function bucketByLevel<T>(items: readonly T[], getTile: (item: T) => Tile, getId: (item: T, index: number) => number): LevelBuckets {
    const lists: { id: number; x: number; z: number }[][] = [[], [], [], []];
    for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const t = getTile(item);
        const lvl = t.level;
        if (lvl >= 0 && lvl < 4) lists[lvl]!.push({ id: getId(item, i), x: t.x, z: t.z });
    }
    const ids: Int32Array[] = [], xs: Int32Array[] = [], zs: Int32Array[] = [];
    for (let lvl = 0; lvl < 4; lvl++) {
        const list = lists[lvl]!;
        list.sort((a, b) => a.x - b.x || a.z - b.z);
        const iArr = new Int32Array(list.length), xArr = new Int32Array(list.length), zArr = new Int32Array(list.length);
        for (let k = 0; k < list.length; k++) {
            const e = list[k]!;
            iArr[k] = e.id; xArr[k] = e.x; zArr[k] = e.z;
        }
        ids.push(iArr); xs.push(xArr); zs.push(zArr);
    }
    return { ids, xs, zs };
}

export function lowerBoundX(xs: Int32Array, target: number): number {
    let lo = 0, hi = xs.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (xs[mid]! < target) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

export function upperBoundX(xs: Int32Array, target: number): number {
    let lo = 0, hi = xs.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (xs[mid]! <= target) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

export const LOWER_BOUND_CACHE_LIMIT = 64;

export type LevelBlocks = {
    count: number;
    starts: Int32Array;
    ends: Int32Array;
    minX: Int32Array;
    maxX: Int32Array;
    minZ: Int32Array;
    maxZ: Int32Array;
};

export type LowerBoundFilter = {
    edgeAllowed: Uint8Array;
    key: string;
    extraSeeds?: ReadonlyArray<{ nodeIdx: number; cost: number }>;
};

export type NodeAreas = {
    areaOf: (t: Tile) => number;
    goalTol: number;
    // Per waypoint: >= 0 unique map area id; -1 no walkable area; -2 wildcard (null) or multi-area (see multi[i]).
    single: Int32Array;
    multi: (number[] | null | undefined)[];
};

export type AreaBlockGroup = {
    areaId: number;
    upperOffset: number;
    nodes: Int32Array;
    xs: Int32Array;
    zs: Int32Array;
    starts: Int32Array;
    ends: Int32Array;
    minX: Int32Array;
    maxX: Int32Array;
    minZ: Int32Array;
    maxZ: Int32Array;
    blockCount: number;
    blkLmLo?: Uint16Array;
    blkLmHi?: Uint16Array;
};

export type AreaPartition = {
    levels: {
        byArea: Map<number, AreaBlockGroup>;
        wild: AreaBlockGroup | null;
        allGroups: AreaBlockGroup[];
    }[];
    totalBlocks: number;
};

type SolveScratch = {
    settled: Uint8Array;
    improvedByEdge: Uint8Array;
    heapIdx: Int32Array;
    heapCost: Float32Array;
    heapPos: Int32Array;
    blkUpper: Float32Array;
    uLmOff: Int32Array;
    uLmIdx: Int32Array;
    uLmLo: Uint16Array;
    uLmHi: Uint16Array;
    goalLo: Uint16Array;
    goalHi: Uint16Array;
};

export type LowerBoundGraph = {
    nodeCount: number;
    transportCount: number;
    xs: Int32Array;
    zs: Int32Array;
    levels: Int8Array;
    radii: Float32Array;
    incomingOffsets: Int32Array;
    incomingNodes: Int32Array;
    incomingEdgeIds: Int32Array;
    incomingCosts: Float32Array;
    levelNodes: Int32Array[];
    levelXs: Int32Array[];
    levelZs: Int32Array[];
    levelBlocks?: LevelBlocks[];
    areaPartition?: AreaPartition;
    solveScratch?: SolveScratch;
    cachedRadius?: number;
    cachedByGoal?: Map<string, Float32Array>;
    // Landmark walk distances at each node (attachLandmarks), for walk costs that see walls.
    landmarks?: NodeLandmarks;
    // Static map connected-component areas (all doors open, zero danger closed) for admissible cross-area pruning.
    nodeAreas?: NodeAreas;
};

// Partitions each level's x-sorted peer array into contiguous order-preserving bounding boxes (splitting across
// surface/underground and wide z gaps). Preserving exact k order keeps Dijkstra heap tie-breaking bit-identical
// while letting solveLowerBounds prune entire blocks via lazy per-block upper bounds.
function buildLevelBlocks(levelXs: Int32Array[], levelZs: Int32Array[]): LevelBlocks[] {
    const MAX_BLOCK = 32, MAX_Z_SPAN = 512, UNDERGROUND_Z = 6400;
    const out: LevelBlocks[] = [];
    for (let lvl = 0; lvl < 4; lvl++) {
        const pXs = levelXs[lvl]!, pZs = levelZs[lvl]!, len = pXs.length;
        const starts: number[] = [], ends: number[] = [];
        const minX: number[] = [], maxX: number[] = [], minZ: number[] = [], maxZ: number[] = [];
        let k = 0;
        while (k < len) {
            const s = k;
            const z0 = pZs[k]!;
            const under0 = z0 >= UNDERGROUND_Z;
            let loX = pXs[k]!, hiX = loX, loZ = z0, hiZ = z0;
            k++;
            while (k < len && k - s < MAX_BLOCK) {
                const x = pXs[k]!, z = pZs[k]!;
                const nextLoZ = z < loZ ? z : loZ, nextHiZ = z > hiZ ? z : hiZ;
                if ((z >= UNDERGROUND_Z) !== under0 || nextHiZ - nextLoZ > MAX_Z_SPAN) break;
                if (x < loX) loX = x;
                if (x > hiX) hiX = x;
                loZ = nextLoZ;
                hiZ = nextHiZ;
                k++;
            }
            starts.push(s); ends.push(k);
            minX.push(loX); maxX.push(hiX); minZ.push(loZ); maxZ.push(hiZ);
        }
        out.push({
            count: starts.length,
            starts: new Int32Array(starts),
            ends: new Int32Array(ends),
            minX: new Int32Array(minX),
            maxX: new Int32Array(maxX),
            minZ: new Int32Array(minZ),
            maxZ: new Int32Array(maxZ),
        });
    }
    return out;
}

// Partitions each level's peers by static map area while preserving each bucket's exact relative order from
// levelNodes. Separating single-area peers eliminates cross-area scanning and prevents unreachable other-area
// nodes from holding a shared block's upper bound at Infinity.
function buildAreaBlockGroup(
    areaId: number,
    ids: number[],
    xs: Int32Array,
    zs: Int32Array,
    upperOffset: number,
    alt?: NodeLandmarks,
): AreaBlockGroup {
    const MAX_BLOCK = 32, MAX_SPAN = 512, UNDERGROUND_Z = 6400;
    const n = ids.length;
    const nodes = new Int32Array(n), gxs = new Int32Array(n), gzs = new Int32Array(n);
    for (let i = 0; i < n; i++) {
        const u = ids[i]!;
        nodes[i] = u; gxs[i] = xs[u]!; gzs[i] = zs[u]!;
    }
    const startsArr: number[] = [], endsArr: number[] = [];
    const minXArr: number[] = [], maxXArr: number[] = [], minZArr: number[] = [], maxZArr: number[] = [];
    for (let s = 0; s < n;) {
        let e = s + 1;
        let x0 = gxs[s]!, x1 = x0, z0 = gzs[s]!, z1 = z0;
        const under0 = z0 >= UNDERGROUND_Z;
        while (e < n && e - s < MAX_BLOCK) {
            const x = gxs[e]!, z = gzs[e]!;
            const nx0 = x < x0 ? x : x0, nx1 = x > x1 ? x : x1;
            const nz0 = z < z0 ? z : z0, nz1 = z > z1 ? z : z1;
            if ((z >= UNDERGROUND_Z) !== under0 || nx1 - nx0 > MAX_SPAN || nz1 - nz0 > MAX_SPAN) break;
            x0 = nx0; x1 = nx1; z0 = nz0; z1 = nz1;
            e++;
        }
        startsArr.push(s); endsArr.push(e);
        minXArr.push(x0); maxXArr.push(x1); minZArr.push(z0); maxZArr.push(z1);
        s = e;
    }
    const blockCount = startsArr.length;
    let blkLmLo: Uint16Array | undefined, blkLmHi: Uint16Array | undefined;
    if (alt && areaId >= 0 && areaId === alt.lmArea && blockCount > 0) {
        const cnt = alt.count, baseN = xs.length;
        blkLmLo = new Uint16Array(cnt * blockCount);
        blkLmHi = new Uint16Array(cnt * blockCount);
        for (let m = 0; m < cnt; m++) {
            const off = m * baseN;
            for (let b = 0; b < blockCount; b++) {
                let lo = 65535, hi = 0, ok = true;
                for (let k = startsArr[b]!; k < endsArr[b]!; k++) {
                    const u = nodes[k]!;
                    const p = alt.point[off + u]!;
                    if (p !== 0) {
                        if (p < lo) lo = p;
                        if (p > hi) hi = p;
                    } else {
                        const il = alt.lo[off + u]!;
                        if (il === NO_RANGE) { ok = false; break; }
                        const ih = alt.hi[off + u]!;
                        if (il < lo) lo = il;
                        if (ih > hi) hi = ih;
                    }
                }
                if (!ok || lo > hi) {
                    blkLmLo[m * blockCount + b] = NO_RANGE;
                    blkLmHi[m * blockCount + b] = 0;
                } else {
                    blkLmLo[m * blockCount + b] = lo;
                    blkLmHi[m * blockCount + b] = hi;
                }
            }
        }
    }
    return {
        areaId,
        upperOffset,
        nodes,
        xs: gxs,
        zs: gzs,
        starts: new Int32Array(startsArr),
        ends: new Int32Array(endsArr),
        minX: new Int32Array(minXArr),
        maxX: new Int32Array(maxXArr),
        minZ: new Int32Array(minZArr),
        maxZ: new Int32Array(maxZArr),
        blockCount,
        blkLmLo,
        blkLmHi,
    };
}

function buildAreaPartition(graph: LowerBoundGraph): AreaPartition {
    const areas = graph.nodeAreas!;
    const levels: AreaPartition['levels'] = [];
    let totalBlocks = 0;
    for (let lvl = 0; lvl < 4; lvl++) {
        const peers = graph.levelNodes[lvl]!;
        const byAreaIds = new Map<number, number[]>();
        const wildIds: number[] = [];
        for (let k = 0; k < peers.length; k++) {
            const i = peers[k]!;
            const s = areas.single[i]!;
            if (s === -1) continue;
            if (s >= 0) {
                let arr = byAreaIds.get(s);
                if (!arr) byAreaIds.set(s, arr = []);
                arr.push(i);
            } else {
                wildIds.push(i);
            }
        }
        const byArea = new Map<number, AreaBlockGroup>();
        const allGroups: AreaBlockGroup[] = [];
        for (const [aid, ids] of byAreaIds) {
            const grp = buildAreaBlockGroup(aid, ids, graph.xs, graph.zs, totalBlocks, graph.landmarks);
            totalBlocks += grp.blockCount;
            byArea.set(aid, grp);
            allGroups.push(grp);
        }
        const wild = wildIds.length > 0 ? buildAreaBlockGroup(-2, wildIds, graph.xs, graph.zs, totalBlocks, undefined) : null;
        if (wild) {
            totalBlocks += wild.blockCount;
            allGroups.push(wild);
        }
        levels.push({ byArea, wild, allGroups });
    }
    return { levels, totalBlocks };
}

function ensureSolveScratch(graph: LowerBoundGraph, totalN: number, totalBlocks: number, lmCount: number): SolveScratch {
    let sc = graph.solveScratch;
    const minN = Math.max(totalN, graph.nodeCount + 1);
    const minLm = Math.max(lmCount, 8);
    if (!sc) {
        sc = {
            settled: new Uint8Array(minN),
            improvedByEdge: new Uint8Array(minN),
            heapIdx: new Int32Array(minN),
            heapCost: new Float32Array(minN),
            heapPos: new Int32Array(minN),
            blkUpper: new Float32Array(Math.max(totalBlocks, 1)),
            uLmOff: new Int32Array(minLm),
            uLmIdx: new Int32Array(minLm),
            uLmLo: new Uint16Array(minLm),
            uLmHi: new Uint16Array(minLm),
            goalLo: new Uint16Array(minLm),
            goalHi: new Uint16Array(minLm),
        };
        graph.solveScratch = sc;
        return sc;
    }
    if (sc.settled.length < totalN) {
        sc.settled = new Uint8Array(totalN);
        sc.improvedByEdge = new Uint8Array(totalN);
        sc.heapIdx = new Int32Array(totalN);
        sc.heapCost = new Float32Array(totalN);
        sc.heapPos = new Int32Array(totalN);
    }
    if (sc.blkUpper.length < totalBlocks) sc.blkUpper = new Float32Array(totalBlocks);
    if (sc.uLmOff.length < lmCount) {
        sc.uLmOff = new Int32Array(lmCount);
        sc.uLmIdx = new Int32Array(lmCount);
        sc.uLmLo = new Uint16Array(lmCount);
        sc.uLmHi = new Uint16Array(lmCount);
        sc.goalLo = new Uint16Array(lmCount);
        sc.goalHi = new Uint16Array(lmCount);
    }
    return sc;
}

export type NodeLandmarks = {
    lm: Landmarks;
    count: number;
    // The radius the ranges were taken with: max(radius, radii[node]) around each node.
    radius: number;
    // Static map area id flooded by `lm` (>= 0 when nodeAreas is attached, -1 otherwise).
    // Interval-to-interval landmark bounds on blocked (point === 0) nodes are only sound inside this area.
    lmArea: number;
    // count x nodeCount: the landmark value of the node's tile (0 unknown), and the range of its box (landmarkRange).
    point: Uint16Array;
    lo: Uint16Array;
    hi: Uint16Array;
};

function resolveLandmarkArea(lm: Landmarks, areaOf: (t: Tile) => number): number {
    const d0 = lm.dists[0];
    if (!d0) return -1;
    const { level, x0, z0, sx, sz } = lm;
    const probe: Tile = { x: 0, z: 0, level };
    for (let x = 0; x < sx; x++) {
        const base = x * sz;
        probe.x = x0 + x;
        for (let z = 0; z < sz; z++) {
            if (d0[base + z] !== 0) {
                probe.z = z0 + z;
                const a = areaOf(probe);
                return a >= 0 ? a : -1;
            }
        }
    }
    return -1;
}

export function attachLandmarks(graph: LowerBoundGraph, lm: Landmarks, radius: number): void {
    const n = graph.nodeCount, count = lm.dists.length;
    const point = new Uint16Array(count * n), lo = new Uint16Array(count * n), hi = new Uint16Array(count * n);
    for (let i = 0; i < n; i++) {
        const t = { x: graph.xs[i]!, z: graph.zs[i]!, level: graph.levels[i]! };
        const tol = Math.max(radius, graph.radii[i]!);
        for (let k = 0; k < count; k++) {
            point[k * n + i] = landmarkValue(lm, k, t.x, t.z, t.level);
            landmarkRange(lm, k, t, tol, lo, hi, k * n + i);
        }
    }
    const lmArea = graph.nodeAreas ? resolveLandmarkArea(lm, graph.nodeAreas.areaOf) : -1;
    graph.landmarks = { lm, count, radius, lmArea, point, lo, hi };
    graph.areaPartition = undefined;
    graph.cachedByGoal = undefined;
    graph.cachedRadius = undefined;
}

function boxAreaList(areaOf: (t: Tile) => number, tile: Tile, r: number, w = 1, h = 1): number[] | null {
    const out: number[] = [];
    const x1 = tile.x + w - 1 + r, z1 = tile.z + h - 1 + r;
    const probe: Tile = { level: tile.level, x: 0, z: 0 };
    for (let x = tile.x - r; x <= x1; x++) {
        probe.x = x;
        for (let z = tile.z - r; z <= z1; z++) {
            probe.z = z;
            const v = areaOf(probe);
            if (v === -2) return null;
            if (v >= 0 && !out.includes(v)) out.push(v);
        }
    }
    return out;
}

export function tileAreaList(areaOf: (t: Tile) => number, tile: Tile, tol: number): number[] | null {
    if (tol > 0) return boxAreaList(areaOf, tile, tol);
    const own = areaOf(tile);
    if (own === -2) return null;
    if (own >= 0) return [own];
    return boxAreaList(areaOf, tile, 1);
}

function mergeAreaLists(a: number[] | null, b: number[] | null): number[] | null {
    if (a === null || b === null) return null;
    if (a.length === 0) return b;
    if (b.length === 0) return a;
    const out = a.slice();
    for (let i = 0; i < b.length; i++) {
        const v = b[i]!;
        if (!out.includes(v)) out.push(v);
    }
    return out;
}

export function buildNodeAreas(
    areaOf: (t: Tile) => number,
    waypoints: readonly Tile[],
    approaches: readonly ApproachTransport[] = [],
    goalTol = GOAL_TOL,
    plainScope?: { step(t: Tile): number[] | null; reach(to: Tile, tol: number, q: InteractionTarget): number[] | null } | null,
): NodeAreas {
    const n = waypoints.length;
    const raw: (number[] | null)[] = new Array(n);
    for (let i = 0; i < n; i++) {
        const w = waypoints[i]!;
        const own = areaOf(w);
        if (own === -2) raw[i] = null;
        else if (own >= 0) raw[i] = [own];
        else raw[i] = plainScope ? plainScope.step(w) : boxAreaList(areaOf, w, 1);
    }
    for (let i = 0; i < approaches.length; i++) {
        const app = approaches[i]!;
        const box = plainScope
            ? plainScope.reach(app.t.from, app.tol, app.q)
            : boxAreaList(areaOf, app.t.from, Math.max(app.tol, 1), app.q.width, app.q.height);
        raw[app.fromIdx] = mergeAreaLists(raw[app.fromIdx]!, box);
    }
    const single = new Int32Array(n);
    const multi: (number[] | null | undefined)[] = new Array(n);
    for (let i = 0; i < n; i++) {
        const list = raw[i]!;
        if (list === null) {
            single[i] = -2;
            multi[i] = null;
        } else if (list.length === 0) {
            single[i] = -1;
        } else if (list.length === 1) {
            single[i] = list[0]!;
        } else {
            single[i] = -2;
            multi[i] = list;
        }
    }
    return { areaOf, goalTol, single, multi };
}

export function attachNodeAreas(graph: LowerBoundGraph, nodeAreas: NodeAreas): void {
    graph.nodeAreas = nodeAreas;
    if (graph.landmarks) graph.landmarks.lmArea = resolveLandmarkArea(graph.landmarks.lm, nodeAreas.areaOf);
    graph.areaPartition = undefined;
    graph.cachedByGoal = undefined;
    graph.cachedRadius = undefined;
}

export function areaMatchesNode(tileSingle: number, tileMulti: number[] | null, nodeAreas: NodeAreas, nodeIdx: number): boolean {
    const nSingle = nodeAreas.single[nodeIdx]!;
    if (nSingle === -1 || tileSingle === -1) return false;
    if (tileSingle >= 0) {
        if (nSingle >= 0) return nSingle === tileSingle;
        const nMulti = nodeAreas.multi[nodeIdx];
        return nMulti === null || nMulti === undefined || nMulti.includes(tileSingle);
    }
    if (tileMulti === null) return true;
    if (nSingle >= 0) return tileMulti.includes(nSingle);
    const nMulti = nodeAreas.multi[nodeIdx];
    if (nMulti === null || nMulti === undefined) return true;
    for (let i = 0; i < tileMulti.length; i++) if (nMulti.includes(tileMulti[i]!)) return true;
    return false;
}

export function buildLowerBoundGraph(
    waypoints: readonly Tile[],
    waypointIndex: Map<string, number>,
    transports: readonly Transport[],
    fixedTravel: readonly Travel[] = [],
    backward = false,
): LowerBoundGraph {
    const n = waypoints.length;
    const xs = new Int32Array(n), zs = new Int32Array(n), levels = new Int8Array(n);
    const radii = new Float32Array(n).fill(PORTAL_TOL);
    const byLvl: number[][] = [[], [], [], []];
    for (let i = 0; i < n; i++) {
        const w = waypoints[i]!;
        xs[i] = w.x; zs[i] = w.z; levels[i] = w.level;
        if (w.level >= 0 && w.level < 4) byLvl[w.level]!.push(i);
    }
    const edgeCount = transports.length + fixedTravel.length;
    const edgeFrom = new Int32Array(edgeCount);
    const edgeTo = new Int32Array(edgeCount);
    const edgeCost = new Float32Array(edgeCount);
    const counts = new Int32Array(n);
    let e = 0;
    for (let i = 0; i < transports.length; i++) {
        const t = transports[i]!;
        const eIdx = waypointIndex.get(tileKey(entryOf(t)))!, tIdx = waypointIndex.get(tileKey(t.to))!;
        const from = backward ? tIdx : eIdx;
        const to = backward ? eIdx : tIdx;
        edgeFrom[e] = from;
        edgeTo[e] = to;
        edgeCost[e] = TRANSPORT_COST;
        counts[to] = counts[to]! + 1;
        e++;
        if (!backward) radii[from] = Math.max(radii[from]!, t.interaction?.width ?? 1, t.interaction?.height ?? 1);
    }
    for (let i = 0; i < fixedTravel.length; i++) {
        const t = fixedTravel[i]!;
        const fIdx = waypointIndex.get(tileKey(t.from!))!, tIdx = waypointIndex.get(tileKey(t.to))!;
        const from = backward ? tIdx : fIdx;
        const to = backward ? fIdx : tIdx;
        edgeFrom[e] = from;
        edgeTo[e] = to;
        edgeCost[e] = t.cost > 0 ? t.cost : 0;
        counts[to] = counts[to]! + 1;
        e++;
    }
    const incomingOffsets = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) incomingOffsets[i + 1] = incomingOffsets[i]! + counts[i]!;
    const incomingNodes = new Int32Array(edgeCount);
    const incomingEdgeIds = new Int32Array(edgeCount);
    const incomingCosts = new Float32Array(edgeCount);
    const cursor = incomingOffsets.slice(0, n);
    for (let i = 0; i < edgeCount; i++) {
        const to = edgeTo[i]!;
        const pos = cursor[to]!;
        incomingNodes[pos] = edgeFrom[i]!;
        incomingEdgeIds[pos] = i;
        incomingCosts[pos] = edgeCost[i]!;
        cursor[to] = pos + 1;
    }
    const levelNodes = byLvl.map(l => {
        l.sort((a, b) => xs[a]! - xs[b]! || zs[a]! - zs[b]!);
        return new Int32Array(l);
    });
    const levelXs = byLvl.map(l => {
        const arr = new Int32Array(l.length);
        for (let k = 0; k < l.length; k++) arr[k] = xs[l[k]!]!;
        return arr;
    });
    const levelZs = byLvl.map(l => {
        const arr = new Int32Array(l.length);
        for (let k = 0; k < l.length; k++) arr[k] = zs[l[k]!]!;
        return arr;
    });
    return {
        nodeCount: n,
        transportCount: transports.length,
        xs,
        zs,
        levels,
        radii,
        incomingOffsets,
        incomingNodes,
        incomingEdgeIds,
        incomingCosts,
        levelNodes,
        levelXs,
        levelZs,
        levelBlocks: buildLevelBlocks(levelXs, levelZs),
    };
}

function scanFlatBlocks(
    blks: LevelBlocks,
    peers: Int32Array,
    pXs: Int32Array,
    pZs: Int32Array,
    flatUpper: Float32Array,
    lvlOff: number,
    uCost: number,
    tx: number,
    tz: number,
    tolerance: number,
    lmCount: number,
    pt: Uint16Array | undefined,
    uLmOff: Int32Array,
    uLmLo: Uint16Array,
    uLmHi: Uint16Array,
    settled: Uint8Array,
    best: Float32Array,
    improvedByEdge: Uint8Array,
    pushOrDecrease: (node: number, cost: number) => void,
): void {
    const bCount = blks.count;
    const { starts, ends, minX, maxX, minZ, maxZ } = blks;
    for (let b = 0; b < bCount; b++) {
        const bUp = flatUpper[lvlOff + b]!;
        if (bUp <= uCost) continue;
        const xLo = minX[b]!, xHi = maxX[b]!, zLo = minZ[b]!, zHi = maxZ[b]!;
        const bdx = tx < xLo ? xLo - tx : tx > xHi ? tx - xHi : 0;
        const bdz = tz < zLo ? zLo - tz : tz > zHi ? tz - zHi : 0;
        let bd = (bdx > bdz ? bdx : bdz) - tolerance;
        if (bd < 0) bd = 0;
        if (uCost + bd >= bUp) continue;
        let newUpper = -1;
        const kEnd = ends[b]!;
        for (let k = starts[b]!; k < kEnd; k++) {
            const i = peers[k]!;
            if (settled[i]) continue;
            let curBest = best[i]!;
            if (curBest > uCost) {
                const dx = pXs[k]! - tx, dz = pZs[k]! - tz;
                const adx = dx < 0 ? -dx : dx, adz = dz < 0 ? -dz : dz;
                let d = (adx > adz ? adx : adz) - tolerance;
                if (d < 0) d = 0;
                if (uCost + d < curBest) {
                    let pruned = false;
                    for (let m = 0; m < lmCount; m++) {
                        const mIdx = uLmOff[m]! + i;
                        const p = pt![mIdx]!;
                        if (p === 0) continue;
                        const h = uLmHi[m]!, l = uLmLo[m]!;
                        const v = p > h ? p - h : l > p ? l - p : 0;
                        if (v > d) {
                            d = v;
                            if (uCost + d >= curBest) { pruned = true; break; }
                        }
                    }
                    if (!pruned) {
                        const nc = uCost + d;
                        if (nc < curBest) {
                            best[i] = nc;
                            curBest = best[i]!;
                            improvedByEdge[i] = 0;
                            pushOrDecrease(i, nc);
                        }
                    }
                }
            }
            if (curBest > newUpper) newUpper = curBest;
        }
        flatUpper[lvlOff + b] = newUpper;
    }
}

// A direct-distance goal heuristic is not a lower bound when a transport can
// jump toward the goal. Settle a relaxed portal graph by accumulated cost
// (OlZe PathfinderDijkstra). Collision-free walk costs only underestimate the
// real walks, retaining lazy path measurements without pruning cheap detours.
export function solveLowerBounds(
    graph: LowerBoundGraph,
    goalBoundIdx: number,
    goalTile: Tile,
    relaxedRadius: number,
    filter?: LowerBoundFilter,
): Float32Array {
    const baseN = graph.nodeCount;
    if (graph.cachedRadius !== relaxedRadius) {
        graph.cachedRadius = relaxedRadius;
        graph.cachedByGoal = new Map();
    }
    const cache = graph.cachedByGoal!;
    const goalKey = tileKey(goalTile);
    const cacheKey = filter ? `${filter.key}|${goalKey}` : goalKey;
    const hit = cache.get(cacheKey);
    if (hit) {
        // Refresh LRU position.
        cache.delete(cacheKey);
        cache.set(cacheKey, hit);
        if (goalBoundIdx < baseN || hit.length > baseN) return hit;
        const extended = new Float32Array(baseN + 1);
        extended.set(hit);
        extended[baseN] = 0;
        return extended;
    }
    const totalN = goalBoundIdx < baseN ? baseN : baseN + 1;
    const areas = graph.nodeAreas;
    const alt = graph.landmarks && graph.landmarks.radius === relaxedRadius ? graph.landmarks : undefined;
    const { xs, zs, levels, radii, incomingOffsets, incomingNodes, incomingEdgeIds, incomingCosts, levelNodes, levelXs, levelZs } = graph;
    let part: AreaPartition | undefined;
    let blocksByLevel: LevelBlocks[] | undefined;
    let totalBlocks = 0;
    if (areas) {
        part = graph.areaPartition ?? (graph.areaPartition = buildAreaPartition(graph));
        totalBlocks = part.totalBlocks;
    } else {
        blocksByLevel = graph.levelBlocks ?? (graph.levelBlocks = buildLevelBlocks(levelXs, levelZs));
        totalBlocks = blocksByLevel[0]!.count + blocksByLevel[1]!.count + blocksByLevel[2]!.count + blocksByLevel[3]!.count;
    }
    const sc = ensureSolveScratch(graph, totalN, totalBlocks, alt ? alt.count : 0);
    const best = new Float32Array(totalN).fill(Infinity);
    best[goalBoundIdx] = 0;
    const settled = sc.settled;
    settled.fill(0, 0, totalN);
    // Only the goal and nodes improved by an incoming transport/travel edge (or larger portal radius)
    // need to scan same-plane peers; walk-relaxed nodes cannot tighten same-plane lower bounds.
    const improvedByEdge = sc.improvedByEdge;
    improvedByEdge.fill(0, 0, totalN);
    improvedByEdge[goalBoundIdx] = 1;
    const heapIdx = sc.heapIdx;
    const heapCost = sc.heapCost;
    const heapPos = sc.heapPos;
    heapPos.fill(-1, 0, totalN);
    let heapSize = 1;
    heapIdx[0] = goalBoundIdx;
    heapCost[0] = 0;
    heapPos[goalBoundIdx] = 0;

    const pushOrDecrease = (node: number, cost: number) => {
        let pos = heapPos[node]!;
        if (pos < 0) pos = heapSize++;
        while (pos > 0) {
            const parentPos = (pos - 1) >> 1;
            const parentCost = heapCost[parentPos]!;
            if (parentCost <= cost) break;
            const parentNode = heapIdx[parentPos]!;
            heapIdx[pos] = parentNode;
            heapCost[pos] = parentCost;
            heapPos[parentNode] = pos;
            pos = parentPos;
        }
        heapIdx[pos] = node;
        heapCost[pos] = cost;
        heapPos[node] = pos;
    };

    const edgeAllowed = filter?.edgeAllowed;
    if (filter?.extraSeeds) {
        for (let i = 0; i < filter.extraSeeds.length; i++) {
            const s = filter.extraSeeds[i]!;
            const c = s.cost > 0 ? s.cost : 0;
            if (s.nodeIdx < totalN && c < best[s.nodeIdx]!) {
                best[s.nodeIdx] = c;
                improvedByEdge[s.nodeIdx] = 1;
                pushOrDecrease(s.nodeIdx, c);
            }
        }
    }
    // Valid upper bound on max_{unsettled i in block b} best[i]: initialized to Infinity, tightened on every block scan.
    // Because best[i] only decreases and settled[i] only flips 0->1, an upper bound never goes stale.
    const flatUpper = sc.blkUpper;
    flatUpper.fill(Infinity, 0, totalBlocks);
    let flatLevelOff0 = 0, flatLevelOff1 = 0, flatLevelOff2 = 0, flatLevelOff3 = 0;
    if (blocksByLevel) {
        flatLevelOff1 = blocksByLevel[0]!.count;
        flatLevelOff2 = flatLevelOff1 + blocksByLevel[1]!.count;
        flatLevelOff3 = flatLevelOff2 + blocksByLevel[2]!.count;
    }
    const baseMinTol = Math.max(relaxedRadius, PORTAL_TOL);
    // Static map connected-component areas (all doors open, no danger closed): walks never cross disjoint components.
    let goalSingle = -2;
    let goalMulti: number[] | null = null;
    if (areas) {
        let gList = tileAreaList(areas.areaOf, goalTile, Math.max(areas.goalTol, 1));
        if (goalBoundIdx < baseN) {
            const wSingle = areas.single[goalBoundIdx]!;
            const wList = wSingle >= 0 ? [wSingle] : wSingle === -1 ? [] : (areas.multi[goalBoundIdx] ?? null);
            gList = mergeAreaLists(gList, wList);
        }
        if (gList === null) { goalSingle = -2; goalMulti = null; }
        else if (gList.length === 0) { goalSingle = -1; goalMulti = null; }
        else if (gList.length === 1) { goalSingle = gList[0]!; goalMulti = null; }
        else { goalSingle = -2; goalMulti = gList; }
    }
    // Landmark walk costs, when the node ranges were taken with this radius. The goal's own range uses goalTol.
    const gTol = areas ? Math.max(areas.goalTol, GOAL_TOL) : GOAL_TOL;
    const uLmOff = sc.uLmOff, uLmIdx = sc.uLmIdx, uLmLo = sc.uLmLo, uLmHi = sc.uLmHi;
    const goalLo = sc.goalLo, goalHi = sc.goalHi;
    if (alt && goalBoundIdx >= baseN) {
        for (let k = 0; k < alt.count; k++) landmarkRange(alt.lm, k, goalTile, gTol, goalLo, goalHi, k);
    }
    const lmArea = alt && areas ? alt.lmArea : -1;
    const aMulti = areas?.multi;

    const scanAreaGroup = (
        grp: AreaBlockGroup, uCost: number, tx: number, tz: number, tolerance: number,
        uSingle: number, uMulti: number[] | null,
        lmCount: number, pt: Uint16Array | undefined, pLo: Uint16Array | undefined, pHi: Uint16Array | undefined,
    ) => {
        const uOff = grp.upperOffset;
        const { nodes, xs: pXs, zs: pZs, starts, ends, minX, maxX, minZ, maxZ, blockCount, blkLmLo, blkLmHi } = grp;
        const grpArea = grp.areaId;
        const isSingleGrp = grpArea >= 0;
        const grpOnlyLm = isSingleGrp && lmArea >= 0 && grpArea === lmArea
            && (uSingle === lmArea || (uSingle === -2 && (uMulti === null || uMulti.includes(lmArea))));
        const useBlkLm = grpOnlyLm && blkLmLo !== undefined && lmCount > 0;
        for (let b = 0; b < blockCount; b++) {
            const bUp = flatUpper[uOff + b]!;
            if (bUp <= uCost) continue;
            const xLo = minX[b]!, xHi = maxX[b]!, zLo = minZ[b]!, zHi = maxZ[b]!;
            const bdx = tx < xLo ? xLo - tx : tx > xHi ? tx - xHi : 0;
            const bdz = tz < zLo ? zLo - tz : tz > zHi ? tz - zHi : 0;
            let bd = (bdx > bdz ? bdx : bdz) - tolerance;
            if (bd < 0) bd = 0;
            if (uCost + bd >= bUp) continue;
            if (useBlkLm) {
                let bPruned = false;
                for (let m = 0; m < lmCount; m++) {
                    const bmIdx = uLmIdx[m]! * blockCount + b;
                    const blo = blkLmLo![bmIdx]!;
                    if (blo === NO_RANGE) continue;
                    const bhi = blkLmHi![bmIdx]!;
                    const l = uLmLo[m]!, h = uLmHi[m]!;
                    const v = blo > h ? blo - h : l > bhi ? l - bhi : 0;
                    if (v > bd) {
                        bd = v;
                        if (uCost + bd >= bUp) { bPruned = true; break; }
                    }
                }
                if (bPruned) continue;
            }
            let newUpper = -1;
            const kEnd = ends[b]!;
            if (isSingleGrp) {
                for (let k = starts[b]!; k < kEnd; k++) {
                    const i = nodes[k]!;
                    if (settled[i]) continue;
                    let curBest = best[i]!;
                    if (curBest > uCost) {
                        const dx = pXs[k]! - tx, dz = pZs[k]! - tz;
                        const adx = dx < 0 ? -dx : dx, adz = dz < 0 ? -dz : dz;
                        let d = (adx > adz ? adx : adz) - tolerance;
                        if (d < 0) d = 0;
                        if (uCost + d < curBest) {
                            let pruned = false;
                            for (let m = 0; m < lmCount; m++) {
                                const mIdx = uLmOff[m]! + i;
                                const p = pt![mIdx]!;
                                const h = uLmHi[m]!, l = uLmLo[m]!;
                                let v: number;
                                if (p !== 0) {
                                    v = p > h ? p - h : l > p ? l - p : 0;
                                } else if (grpOnlyLm) {
                                    const il = pLo![mIdx]!;
                                    if (il === NO_RANGE) continue;
                                    const ih = pHi![mIdx]!;
                                    v = il > h ? il - h : l > ih ? l - ih : 0;
                                } else {
                                    continue;
                                }
                                if (v > d) {
                                    d = v;
                                    if (uCost + d >= curBest) { pruned = true; break; }
                                }
                            }
                            if (!pruned) {
                                const nc = uCost + d;
                                if (nc < curBest) {
                                    best[i] = nc;
                                    curBest = best[i]!;
                                    improvedByEdge[i] = 0;
                                    pushOrDecrease(i, nc);
                                }
                            }
                        }
                    }
                    if (curBest > newUpper) newUpper = curBest;
                }
            } else {
                for (let k = starts[b]!; k < kEnd; k++) {
                    const i = nodes[k]!;
                    if (settled[i]) continue;
                    let curBest = best[i]!;
                    if (curBest > uCost) {
                        let areaOk = true;
                        let onlyLmArea = false;
                        const im = aMulti![i];
                        if (uSingle >= 0) {
                            areaOk = im === null || im === undefined || im.includes(uSingle);
                            onlyLmArea = areaOk && lmArea >= 0 && uSingle === lmArea;
                        } else if (uMulti !== null && im !== null && im !== undefined) {
                            areaOk = false;
                            let hasOtherArea = false;
                            for (let a = 0; a < uMulti.length; a++) {
                                const aid = uMulti[a]!;
                                if (im.includes(aid)) {
                                    areaOk = true;
                                    if (aid !== lmArea) { hasOtherArea = true; break; }
                                }
                            }
                            onlyLmArea = areaOk && lmArea >= 0 && !hasOtherArea;
                        }
                        if (areaOk) {
                            const dx = pXs[k]! - tx, dz = pZs[k]! - tz;
                            const adx = dx < 0 ? -dx : dx, adz = dz < 0 ? -dz : dz;
                            let d = (adx > adz ? adx : adz) - tolerance;
                            if (d < 0) d = 0;
                            if (uCost + d < curBest) {
                                let pruned = false;
                                for (let m = 0; m < lmCount; m++) {
                                    const mIdx = uLmOff[m]! + i;
                                    const p = pt![mIdx]!;
                                    const h = uLmHi[m]!, l = uLmLo[m]!;
                                    let v: number;
                                    if (p !== 0) {
                                        v = p > h ? p - h : l > p ? l - p : 0;
                                    } else if (onlyLmArea) {
                                        const il = pLo![mIdx]!;
                                        if (il === NO_RANGE) continue;
                                        const ih = pHi![mIdx]!;
                                        v = il > h ? il - h : l > ih ? l - ih : 0;
                                    } else {
                                        continue;
                                    }
                                    if (v > d) {
                                        d = v;
                                        if (uCost + d >= curBest) { pruned = true; break; }
                                    }
                                }
                                if (!pruned) {
                                    const nc = uCost + d;
                                    if (nc < curBest) {
                                        best[i] = nc;
                                        curBest = best[i]!;
                                        improvedByEdge[i] = 0;
                                        pushOrDecrease(i, nc);
                                    }
                                }
                            }
                        }
                    }
                    if (curBest > newUpper) newUpper = curBest;
                }
            }
            flatUpper[uOff + b] = newUpper;
        }
    };

    while (heapSize > 0) {
        const u = heapIdx[0]!;
        const uCost = heapCost[0]!;
        heapPos[u] = -1;
        const n = --heapSize;
        if (n > 0) {
            const lastNode = heapIdx[n]!, lastCost = heapCost[n]!;
            let i = 0;
            for (;;) {
                const l = 2 * i + 1;
                if (l >= n) break;
                const r = l + 1;
                const c = r < n && heapCost[r]! < heapCost[l]! ? r : l;
                if (lastCost <= heapCost[c]!) break;
                const childNode = heapIdx[c]!;
                heapIdx[i] = childNode;
                heapCost[i] = heapCost[c]!;
                heapPos[childNode] = i;
                i = c;
            }
            heapIdx[i] = lastNode;
            heapCost[i] = lastCost;
            heapPos[lastNode] = i;
        }
        settled[u] = 1;
        const isGoal = u === goalBoundIdx;
        const tx = u < baseN ? xs[u]! : goalTile.x;
        const tz = u < baseN ? zs[u]! : goalTile.z;
        const tLvl = u < baseN ? levels[u]! : goalTile.level;
        const tolerance = isGoal ? gTol : Math.max(relaxedRadius, u < baseN ? radii[u]! : PORTAL_TOL);
        const uSingle = areas ? (isGoal ? goalSingle : areas.single[u]!) : -2;
        const uMulti = uSingle === -2 ? (areas ? (isGoal ? goalMulti : areas.multi[u] ?? null) : null) : null;
        const canBridgeAreas = areas !== undefined && uSingle === -2;
        if (tLvl >= 0 && tLvl < 4 && uSingle !== -1 && (improvedByEdge[u] === 1 || tolerance > baseMinTol || canBridgeAreas)) {
            // The walk from a peer ends in the box around u: its landmark range is u's node range, or the goal's.
            // Hoist active landmarks for u once across the plane scan and skip landmark lookups once Chebyshev or any
            // landmark already proves the peer cannot improve best[i].
            const rLo = alt ? (u < baseN ? alt.lo : goalLo) : undefined, rHi = alt ? (u < baseN ? alt.hi : goalHi) : undefined;
            let lmCount = 0;
            let pt: Uint16Array | undefined, pLo: Uint16Array | undefined, pHi: Uint16Array | undefined;
            if (rLo) {
                pt = alt!.point;
                pLo = alt!.lo;
                pHi = alt!.hi;
                const rAt = u < baseN ? u : 0, rN = u < baseN ? baseN : 1, count = alt!.count;
                for (let m = 0; m < count; m++) {
                    const idx = m * rN + rAt;
                    const l = rLo[idx]!;
                    if (l === NO_RANGE) continue;
                    uLmOff[lmCount] = m * baseN;
                    uLmIdx[lmCount] = m;
                    uLmLo[lmCount] = l;
                    uLmHi[lmCount] = rHi![idx]!;
                    lmCount++;
                }
            }
            if (part) {
                const plvl = part.levels[tLvl]!;
                if (uSingle >= 0) {
                    const grp = plvl.byArea.get(uSingle);
                    if (grp) scanAreaGroup(grp, uCost, tx, tz, tolerance, uSingle, uMulti, lmCount, pt, pLo, pHi);
                    if (plvl.wild) scanAreaGroup(plvl.wild, uCost, tx, tz, tolerance, uSingle, uMulti, lmCount, pt, pLo, pHi);
                } else if (uMulti !== null) {
                    for (let a = 0; a < uMulti.length; a++) {
                        const grp = plvl.byArea.get(uMulti[a]!);
                        if (grp) scanAreaGroup(grp, uCost, tx, tz, tolerance, uSingle, uMulti, lmCount, pt, pLo, pHi);
                    }
                    if (plvl.wild) scanAreaGroup(plvl.wild, uCost, tx, tz, tolerance, uSingle, uMulti, lmCount, pt, pLo, pHi);
                } else {
                    const all = plvl.allGroups;
                    for (let a = 0; a < all.length; a++) {
                        scanAreaGroup(all[a]!, uCost, tx, tz, tolerance, uSingle, uMulti, lmCount, pt, pLo, pHi);
                    }
                }
            } else {
                const lvlOff = tLvl === 0 ? flatLevelOff0 : tLvl === 1 ? flatLevelOff1 : tLvl === 2 ? flatLevelOff2 : flatLevelOff3;
                scanFlatBlocks(
                    blocksByLevel![tLvl]!, levelNodes[tLvl]!, levelXs[tLvl]!, levelZs[tLvl]!,
                    flatUpper, lvlOff, uCost, tx, tz, tolerance, lmCount, pt, uLmOff, uLmLo, uLmHi,
                    settled, best, improvedByEdge, pushOrDecrease,
                );
            }
            if (goalBoundIdx >= baseN && goalTile.level === tLvl && !settled[goalBoundIdx]) {
                const dx = goalTile.x - tx, dz = goalTile.z - tz;
                const adx = dx < 0 ? -dx : dx, adz = dz < 0 ? -dz : dz;
                const d = (adx > adz ? adx : adz) - tolerance;
                const nc = uCost + (d > 0 ? d : 0);
                if (nc < best[goalBoundIdx]!) {
                    best[goalBoundIdx] = nc;
                    improvedByEdge[goalBoundIdx] = 0;
                    pushOrDecrease(goalBoundIdx, nc);
                }
            }
        }
        if (u < baseN) {
            const start = incomingOffsets[u]!, end = incomingOffsets[u + 1]!;
            for (let k = start; k < end; k++) {
                if (edgeAllowed && edgeAllowed[incomingEdgeIds[k]!] === 0) continue;
                const nextCost = uCost + incomingCosts[k]!;
                const idx = incomingNodes[k]!;
                if (nextCost < best[idx]!) {
                    best[idx] = nextCost;
                    improvedByEdge[idx] = 1;
                    pushOrDecrease(idx, nextCost);
                }
            }
        }
    }
    if (cache.size >= LOWER_BOUND_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, best);
    return best;
}

export type OutEdge = { t: Transport; index: number; toIdx: number; leg: Leg };
export type InEdge = { t: Transport; index: number; fromIdx: number; leg: Leg; entryTile: Tile; fromTile: Tile };
export type FwdTravel = { t: Travel; toIdx: number };
export type BwdTravel = { t: Travel; fromIdx: number };
export type ApproachTransport = {
    t: Transport;
    index: number;
    fromIdx: number;
    toIdx: number;
    tol: number;
    q: InteractionTarget;
    leg: Leg;
    endAreas?: number[] | null;
};

export type RouteAreaScope = {
    startAreasOf(idx: number): number[] | null;
    endAreasOf(idx: number, tol: number, q?: InteractionTarget, app?: ApproachTransport): number[] | null;
};

/** Returns whether two cached area label lists share no connected region. */
export function areasDisjoint(a: number[] | null, b: number[] | null): boolean {
    if (!a || !b || a.length === 0 || b.length === 0) return false;
    if (a.length === 1 && b.length === 1) return a[0] !== b[0];
    for (let i = 0; i < a.length; i++) if (b.includes(a[i]!)) return false;
    return true;
}

export interface WorldGraph {
    transports: Transport[];
    doors: Door[];
    travel: Travel[];
    fixedTravel: Travel[];
    anywhere: Travel[];
    waypoints: Tile[];
    waypointIndex: Map<string, number>;
    legByTransport: Leg[];
    outgoingByIdx: OutEdge[][];
    incomingByIdx: InEdge[][];
    transportFromIdx: Int32Array;
    transportToIdx: Int32Array;
    strictMask: Uint8Array;
    travelFromByIdx: FwdTravel[][];
    travelToByIdx: BwdTravel[][];
    anywhereIndexed: FwdTravel[];
    levelNodes: LevelBuckets;
    walkableMask: Uint8Array;
    walkableLevelNodes: LevelBuckets;
    approachesByLevel: ApproachTransport[][];
    approachByIndex: (ApproachTransport | undefined)[];
    approachLevelXs: Int32Array[];
    radius: number;
    forwardLBGraph: LowerBoundGraph;
    backwardLBGraph: LowerBoundGraph;
    hasAreaOf: boolean;
    routeAreas(dynTiles: readonly Tile[]): RouteAreaScope;
}

function createAreaScopeFactory(
    areaOf: ((t: Tile) => number) | undefined,
    waypoints: readonly Tile[],
): (dynTiles: readonly Tile[]) => RouteAreaScope {
    const W = waypoints.length;
    const baseStartAreas: (number[] | null | undefined)[] | null = areaOf ? new Array(W) : null;
    const baseEnd0Areas: (number[] | null | undefined)[] | null = areaOf ? new Array(W) : null;
    const baseEnd1Areas: (number[] | null | undefined)[] | null = areaOf ? new Array(W) : null;

    const computeBoxAreas = (tile: Tile, r: number, w = 1, h = 1): number[] | null => {
        if (!areaOf) return null;
        const out: number[] = [];
        const x1 = tile.x + w - 1 + r, z1 = tile.z + h - 1 + r;
        const probe: Tile = { level: tile.level, x: 0, z: 0 };
        for (let x = tile.x - r; x <= x1; x++) {
            probe.x = x;
            for (let z = tile.z - r; z <= z1; z++) {
                probe.z = z;
                const v = areaOf(probe);
                if (v === -2) return null;
                if (v >= 0 && !out.includes(v)) out.push(v);
            }
        }
        return out;
    };
    const computeStartAreas = (tile: Tile): number[] | null => {
        if (!areaOf) return null;
        const own = areaOf(tile);
        if (own === -2) return null;
        if (own >= 0) return [own];
        return computeBoxAreas(tile, 1);
    };

    return (dynTiles: readonly Tile[]): RouteAreaScope => {
        const dynStartAreas: (number[] | null | undefined)[] = [];
        const dynEnd0Areas: (number[] | null | undefined)[] = [];
        const dynEnd1Areas: (number[] | null | undefined)[] = [];
        const nodeTile = (idx: number): Tile => idx < W ? waypoints[idx]! : dynTiles[idx - W]!;

        return {
            startAreasOf(idx: number): number[] | null {
                if (!areaOf) return null;
                if (idx < W) {
                    let cached = baseStartAreas![idx];
                    if (cached === undefined) cached = baseStartAreas![idx] = computeStartAreas(waypoints[idx]!);
                    return cached;
                }
                const d = idx - W;
                let cached = dynStartAreas[d];
                if (cached === undefined) cached = dynStartAreas[d] = computeStartAreas(dynTiles[d]!);
                return cached;
            },
            endAreasOf(idx: number, tol: number, q?: InteractionTarget, app?: ApproachTransport): number[] | null {
                if (!areaOf) return null;
                if (q) {
                    if (app) {
                        if (app.endAreas === undefined) {
                            app.endAreas = computeBoxAreas(app.t.from, Math.max(tol, 1), q.width, q.height);
                        }
                        return app.endAreas;
                    }
                    return computeBoxAreas(nodeTile(idx), Math.max(tol, 1), q.width, q.height);
                }
                if (tol === 0) {
                    if (idx < W) {
                        let cached = baseEnd0Areas![idx];
                        if (cached === undefined) {
                            const v = areaOf(waypoints[idx]!);
                            cached = baseEnd0Areas![idx] = v === -2 ? null : v >= 0 ? [v] : [];
                        }
                        return cached;
                    }
                    const d = idx - W;
                    let cached = dynEnd0Areas[d];
                    if (cached === undefined) {
                        const v = areaOf(dynTiles[d]!);
                        cached = dynEnd0Areas[d] = v === -2 ? null : v >= 0 ? [v] : [];
                    }
                    return cached;
                }
                if (tol === 1) {
                    if (idx < W) {
                        let cached = baseEnd1Areas![idx];
                        if (cached === undefined) cached = baseEnd1Areas![idx] = computeBoxAreas(waypoints[idx]!, 1);
                        return cached;
                    }
                    const d = idx - W;
                    let cached = dynEnd1Areas[d];
                    if (cached === undefined) cached = dynEnd1Areas[d] = computeBoxAreas(dynTiles[d]!, 1);
                    return cached;
                }
                return null;
            },
        };
    };
}

/** Builds dense waypoint tables, spatial indices, area caches, and lower-bound graphs for route search. */
export function buildWorldGraph(opts: WorldOptions): WorldGraph {
    const raw = opts.transports ?? loadKnowledgeJson<Transport[]>('transports.json');
    const transports = normalizeTransports(raw);
    const doors = opts.doors ?? loadKnowledgeJson<Door[]>('doors.json');
    // Travel with a start tile is an edge between two nodes; travel from anywhere (a teleport) leaves the route start.
    // An NPC's spawn or a computed shore tile can sit on a blocked tile; use the nearest walkable one within 3.
    const snap = (t: Tile): Tile => {
        const ok = opts.pathLength.walkable;
        if (!ok || ok(t)) return t;
        for (let r = 1; r <= 3; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dz = -r; dz <= r; dz++) {
                    if (Math.max(Math.abs(dx), Math.abs(dz)) === r && ok({ ...t, x: t.x + dx, z: t.z + dz })) {
                        return { ...t, x: t.x + dx, z: t.z + dz };
                    }
                }
            }
        }
        return t;
    };
    // A world given its own transports (a test) gets no default travel; the real world loads all of it.
    const real = !opts.travel && !opts.transports && opts.pathLength.areaOf;
    const travel = (opts.travel ?? (opts.transports ? [] : [...loadTravel(), ...(real ? [...crossingTravel(loadCrossings(), opts.pathLength.areaOf!), ...RIVER_LOG_TRAVEL, ...WATERFALL_ISLAND_TRAVEL, ...TOBAN_PLATEAU_TRAVEL, ...KARAMJA_STONES_TRAVEL] : [])]))
        .map(t => ({ ...t, from: t.from && snap(t.from), to: snap(t.to) }));
    const fixed = travel.filter(t => t.from);
    const anywhere = travel.filter(t => !t.from);

    // Dense waypoint table indexed once per world to eliminate per-route graph and key allocations.
    const waypointIndex = new Map<string, number>();
    const waypoints: Tile[] = [];
    const addWaypoint = (t: Tile): number => {
        const k = tileKey(t);
        const existing = waypointIndex.get(k);
        if (existing !== undefined) return existing;
        const idx = waypoints.length;
        waypointIndex.set(k, idx);
        waypoints.push(t);
        return idx;
    };
    for (const t of transports) { addWaypoint(entryOf(t)); addWaypoint(t.to); }
    for (const t of travel) { if (t.from) addWaypoint(t.from); addWaypoint(t.to); }
    const W = waypoints.length;

    const legByTransport: Leg[] = transports.map(t => ({
        kind: 'transport', loc: t.locName, option: t.option, at: t.from, to: t.to,
        exact: t.exact, requires: t.requires, entry: t.entry, landing: t.landing,
        requireSrc: t.requireSrc, interaction: t.interaction,
    }));

    const emptyOut: OutEdge[] = [];
    const emptyIn: InEdge[] = [];
    const emptyFwd: FwdTravel[] = [];
    const emptyBwd: BwdTravel[] = [];
    const outgoingByIdx: OutEdge[][] = new Array(W).fill(emptyOut);
    const incomingByIdx: InEdge[][] = new Array(W).fill(emptyIn);
    const transportFromIdx = new Int32Array(transports.length);
    const transportToIdx = new Int32Array(transports.length);
    const strictMask = new Uint8Array(W);
    for (let index = 0; index < transports.length; index++) {
        const t = transports[index]!;
        const entryTile = entryOf(t);
        const entryIdx = waypointIndex.get(tileKey(entryTile))!;
        const rawFromIdx = waypointIndex.get(tileKey(t.from)) ?? entryIdx;
        const toIdx = waypointIndex.get(tileKey(t.to))!;
        const leg = legByTransport[index]!;
        transportFromIdx[index] = rawFromIdx;
        transportToIdx[index] = toIdx;
        const outList = outgoingByIdx[entryIdx] === emptyOut ? (outgoingByIdx[entryIdx] = []) : outgoingByIdx[entryIdx]!;
        outList.push({ t, index, toIdx, leg });
        const inList = incomingByIdx[toIdx] === emptyIn ? (incomingByIdx[toIdx] = []) : incomingByIdx[toIdx]!;
        inList.push({ t, index, fromIdx: entryIdx, leg, entryTile, fromTile: t.from });
        if (t.entry) strictMask[waypointIndex.get(tileKey(t.entry))!] = 1;
    }

    const travelFromByIdx: FwdTravel[][] = new Array(W).fill(emptyFwd);
    const travelToByIdx: BwdTravel[][] = new Array(W).fill(emptyBwd);
    const anywhereIndexed: FwdTravel[] = [];
    for (let i = 0; i < fixed.length; i++) {
        const t = fixed[i]!;
        const fromIdx = waypointIndex.get(tileKey(t.from!))!;
        const toIdx = waypointIndex.get(tileKey(t.to))!;
        const fList = travelFromByIdx[fromIdx] === emptyFwd ? (travelFromByIdx[fromIdx] = []) : travelFromByIdx[fromIdx]!;
        fList.push({ t, toIdx });
        const bList = travelToByIdx[toIdx] === emptyBwd ? (travelToByIdx[toIdx] = []) : travelToByIdx[toIdx]!;
        bList.push({ t, fromIdx });
    }
    for (const t of anywhere) {
        const toIdx = waypointIndex.get(tileKey(t.to))!;
        anywhereIndexed.push({ t, toIdx });
        const bList = travelToByIdx[toIdx] === emptyBwd ? (travelToByIdx[toIdx] = []) : travelToByIdx[toIdx]!;
        bList.push({ t, fromIdx: -1 });
    }

    const walkableFn = opts.pathLength.walkable;
    const walkableMask = new Uint8Array(W);
    const walkableIdx: number[] = [];
    for (let idx = 0; idx < W; idx++) {
        const ok = !walkableFn || walkableFn(waypoints[idx]!);
        walkableMask[idx] = ok ? 1 : 0;
        if (ok) walkableIdx.push(idx);
    }
    const levelNodes = bucketByLevel(waypoints, t => t, (_t, i) => i);
    const walkableLevelNodes = bucketByLevel(walkableIdx, idx => waypoints[idx]!, idx => idx);
    const approachTransports: ApproachTransport[] = [];
    const approachByIndex: (ApproachTransport | undefined)[] = new Array(transports.length);
    for (let index = 0; index < transports.length; index++) {
        const t = transports[index]!;
        if (!t.entry && t.interaction) {
            const q = t.interaction;
            const app: ApproachTransport = {
                t, index,
                fromIdx: transportFromIdx[index]!,
                toIdx: transportToIdx[index]!,
                tol: Math.max(PORTAL_TOL, q.width, q.height),
                q, leg: legByTransport[index]!,
            };
            approachTransports.push(app);
            approachByIndex[index] = app;
        }
    }
    const approachesByLevel: ApproachTransport[][] = [[], [], [], []];
    for (const a of approachTransports) {
        const lvl = a.t.from.level;
        if (lvl >= 0 && lvl < 4) approachesByLevel[lvl]!.push(a);
    }
    const approachLevelXs: Int32Array[] = [];
    for (let lvl = 0; lvl < 4; lvl++) {
        const list = approachesByLevel[lvl]!;
        list.sort((a, b) => a.t.from.x - b.t.from.x || a.t.from.z - b.t.from.z);
        const xs = new Int32Array(list.length);
        for (let k = 0; k < list.length; k++) xs[k] = list[k]!.t.from.x;
        approachLevelXs.push(xs);
    }

    let radius = PORTAL_TOL;
    for (let i = 0; i < transports.length; i++) {
        const q = transports[i]!.interaction;
        if (q) {
            if (q.width > radius) radius = q.width;
            if (q.height > radius) radius = q.height;
        }
    }
    const forwardLBGraph = buildLowerBoundGraph(waypoints, waypointIndex, transports, fixed, false);
    const backwardLBGraph = buildLowerBoundGraph(waypoints, waypointIndex, transports, fixed, true);
    const landmarks = opts.pathLength.landmarks?.();
    if (landmarks) {
        attachLandmarks(forwardLBGraph, landmarks, radius);
        attachLandmarks(backwardLBGraph, landmarks, radius);
    }

    const areaOf = opts.pathLength.areaOf;
    if (areaOf) {
        const plainScope = opts.pathLength.scopeAreas?.([]) ?? null;
        const nodeAreas = buildNodeAreas(areaOf, waypoints, approachTransports, opts.goalTolerance ?? GOAL_TOL, plainScope);
        attachNodeAreas(forwardLBGraph, nodeAreas);
        attachNodeAreas(backwardLBGraph, nodeAreas);
    }
    return {
        transports,
        doors,
        travel,
        fixedTravel: fixed,
        anywhere,
        waypoints,
        waypointIndex,
        legByTransport,
        outgoingByIdx,
        incomingByIdx,
        transportFromIdx,
        transportToIdx,
        strictMask,
        travelFromByIdx,
        travelToByIdx,
        anywhereIndexed,
        levelNodes,
        walkableMask,
        walkableLevelNodes,
        approachesByLevel,
        approachByIndex,
        approachLevelXs,
        radius,
        forwardLBGraph,
        backwardLBGraph,
        hasAreaOf: Boolean(areaOf),
        routeAreas: createAreaScopeFactory(areaOf, waypoints),
    };
}
