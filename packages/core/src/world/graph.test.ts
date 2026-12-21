import { expect, test } from 'bun:test';
import { canTravelDirect, DIRECT_COLLISION_MASKS, type DirectCollisionGrid } from '../wasm-grid';
import type { Tile } from '../world-types';
// A test beside the world submodules may import one of them; other files use the facade (world-structure.test.ts).
import { attachLandmarks, attachNodeAreas, buildLowerBoundGraph, buildNodeAreas, solveLowerBounds, type LowerBoundFilter } from './graph';
import { buildLandmarks, buildLandmarksDirect, landmarkBound, landmarkRange, type Landmarks } from './landmarks';
import { GOAL_TOL, PORTAL_TOL, TRANSPORT_COST, tileKey, type Transport } from './model';
import { createWorld } from './search';
import { planTripOutcome } from '../trip';

test('solveLowerBounds block pruning and hoisted landmarks match unpruned Dijkstra bit-for-bit', () => {
    // Synthetic multi-level graph with surface, underground (z >= 6400), upper level, wide-radius portals, and landmarks.
    const waypoints: Tile[] = [];
    for (let i = 0; i < 60; i++) waypoints.push({ x: 100 + (i % 15) * 4, z: 100 + Math.floor(i / 15) * 5, level: 0 });
    for (let i = 0; i < 20; i++) waypoints.push({ x: 100 + i * 3, z: 6500 + (i % 4) * 4, level: 0 });
    for (let i = 0; i < 15; i++) waypoints.push({ x: 100 + i * 4, z: 100 + (i % 3) * 4, level: 1 });
    const wpIdx = new Map<string, number>();
    waypoints.forEach((w, i) => wpIdx.set(tileKey(w), i));
    const transports: any[] = [
        { locName: 'dung', option: 'op1', exact: true, from: waypoints[5]!, to: waypoints[60]!, src: 'a', toSrc: 'a', handler: 'a', interaction: { id: 1, shape: 10, angle: 0, width: 3, height: 3, blockAccessFlags: 0, src: 'a', configSrc: 'a' } },
        { locName: 'dung2', option: 'op1', exact: true, from: waypoints[75]!, to: waypoints[50]!, src: 'b', toSrc: 'b', handler: 'b' },
        { locName: 'up', option: 'op1', exact: true, from: waypoints[10]!, to: waypoints[80]!, src: 'c', toSrc: 'c', handler: 'c' },
        { locName: 'down', option: 'op1', exact: true, from: waypoints[90]!, to: waypoints[45]!, src: 'd', toSrc: 'd', handler: 'd' },
    ];
    const lm = buildLandmarks(
        (x, z, dx, dz) => {
            const nx = x + dx, nz = z + dz;
            if (nx < 95 || nx > 170 || nz < 95 || nz > 130) return false;
            // Wall across x = 126 with a single gap at z = 115 so landmark bounds beat Chebyshev.
            if ((x <= 126 && nx > 126 || x > 126 && nx <= 126) && z !== 115 && nz !== 115) return false;
            return true;
        },
        { level: 0, x0: 95, z0: 95, sx: 80, sz: 40 },
        { x: 100, z: 100, level: 0 },
        4,
    )!;
    expect(lm).not.toBeNull();
    const radius = 4;
    // Settles by a linear scan and scans every peer of the plane with the full landmark bound: no pruning at all.
    const refSolve = (graph: ReturnType<typeof buildLowerBoundGraph>, goalIdx: number, goalTile: Tile): Float32Array => {
        const baseN = graph.nodeCount, totalN = goalIdx < baseN ? baseN : baseN + 1;
        const best = new Float32Array(totalN).fill(Infinity), settled = new Uint8Array(totalN), byEdge = new Uint8Array(totalN);
        best[goalIdx] = 0; byEdge[goalIdx] = 1;
        const alt = graph.landmarks;
        const goalLo = alt && goalIdx >= baseN ? new Uint16Array(alt.count) : undefined;
        const goalHi = alt && goalIdx >= baseN ? new Uint16Array(alt.count) : undefined;
        if (alt && goalLo && goalHi) for (let k = 0; k < alt.count; k++) landmarkRange(alt.lm, k, goalTile, GOAL_TOL, goalLo, goalHi, k);
        const baseMinTol = Math.max(radius, PORTAL_TOL);
        for (;;) {
            let u = -1, uCost = Infinity;
            for (let i = 0; i < totalN; i++) if (!settled[i] && best[i]! < uCost) { uCost = best[i]!; u = i; }
            if (u < 0) break;
            settled[u] = 1;
            const isGoal = u === goalIdx;
            const tx = u < baseN ? graph.xs[u]! : goalTile.x, tz = u < baseN ? graph.zs[u]! : goalTile.z, tLvl = u < baseN ? graph.levels[u]! : goalTile.level;
            const tol = isGoal ? GOAL_TOL : Math.max(radius, u < baseN ? graph.radii[u]! : PORTAL_TOL);
            if (byEdge[u] === 1 || tol > baseMinTol) {
                const peers = graph.levelNodes[tLvl]!, pXs = graph.levelXs[tLvl]!, pZs = graph.levelZs[tLvl]!;
                const rLo = alt ? (u < baseN ? alt.lo : goalLo) : undefined, rHi = alt ? (u < baseN ? alt.hi : goalHi) : undefined;
                const rAt = u < baseN ? u : 0, rN = u < baseN ? baseN : 1;
                for (let k = 0; k < peers.length; k++) {
                    const i = peers[k]!;
                    if (settled[i] || best[i]! <= uCost) continue;
                    let d = Math.max(Math.abs(pXs[k]! - tx), Math.abs(pZs[k]! - tz)) - tol;
                    if (rLo) d = Math.max(d, landmarkBound(alt!.point, i, baseN, rLo, rHi!, rAt, rN, alt!.count));
                    const nc = uCost + (d > 0 ? d : 0);
                    if (nc < best[i]!) { best[i] = nc; byEdge[i] = 0; }
                }
            }
            if (u < baseN) {
                for (let k = graph.incomingOffsets[u]!; k < graph.incomingOffsets[u + 1]!; k++) {
                    const idx = graph.incomingNodes[k]!;
                    if (uCost + TRANSPORT_COST < best[idx]!) { best[idx] = uCost + TRANSPORT_COST; byEdge[idx] = 1; }
                }
            }
        }
        return best;
    };
    for (const backward of [false, true]) {
        const g = buildLowerBoundGraph(waypoints, wpIdx, transports, [], backward);
        attachLandmarks(g, lm, radius);
        for (const goal of [{ x: 150, z: 112, level: 0 }, { x: 115, z: 6506, level: 0 }, { x: 120, z: 104, level: 1 }]) {
            g.cachedByGoal?.clear();
            const got = solveLowerBounds(g, waypoints.length, goal, radius);
            const expected = refSolve(g, waypoints.length, goal);
            expect(Array.from(got)).toEqual(Array.from(expected));
        }
    }
});

test('solveLowerBounds filters forbidden edges, uses fixedTravel cost, seeds anywhere teleports, and isolates cache by filter key', () => {
    const waypoints: Tile[] = [
        { x: 100, z: 100, level: 0 }, // 0: start side
        { x: 110, z: 100, level: 0 }, // 1: locked transport entry / paid boat dock
        { x: 250, z: 100, level: 0 }, // 2: far side landing
        { x: 260, z: 100, level: 0 }, // 3: goal side
    ];
    const wpIdx = new Map<string, number>();
    waypoints.forEach((w, i) => wpIdx.set(tileKey(w), i));
    const transports: any[] = [
        { locName: 'shortcut', option: 'op1', exact: true, from: waypoints[1]!, to: waypoints[2]!, src: 'a', toSrc: 'a', handler: 'a' },
    ];
    const fixedTravel: any[] = [
        { name: 'boat', from: waypoints[1]!, to: waypoints[2]!, cost: 25, coins: 30, runes: [], needs: [], run: { how: 'npc' } },
    ];
    const fwd = buildLowerBoundGraph(waypoints, wpIdx, transports, fixedTravel, false);
    const goal = waypoints[3]!;

    // 1. Only fixedTravel allowed (transport forbidden): must use travel cost 25, not TRANSPORT_COST (1).
    const boatOnly: LowerBoundFilter = { edgeAllowed: new Uint8Array([0, 1]), key: '01' };
    const lbBoat = solveLowerBounds(fwd, 3, goal, PORTAL_TOL, boatOnly);
    // From node 1 -> boat (25) -> node 2 -> walk to goal (10 - GOAL_TOL=9): 25 + 9 = 34 (walk from 1->3 is 150-1=149).
    expect(lbBoat[1]).toBe(25 + (10 - GOAL_TOL));
    expect(lbBoat[0]).toBeLessThan(50);

    // 2. Neither transport nor boat allowed (same goal tile): must NOT return cached boatOnly bounds!
    const walkOnly: LowerBoundFilter = { edgeAllowed: new Uint8Array([0, 0]), key: '00' };
    const lbWalk = solveLowerBounds(fwd, 3, goal, PORTAL_TOL, walkOnly);
    expect(lbWalk[0]).toBe(160 - GOAL_TOL);
    expect(lbWalk[1]).toBe(150 - GOAL_TOL);

    // 3. Transport allowed: uses TRANSPORT_COST (1), strictly cheaper than boatOnly.
    const shortcutOk: LowerBoundFilter = { edgeAllowed: new Uint8Array([1, 0]), key: '10' };
    const lbShort = solveLowerBounds(fwd, 3, goal, PORTAL_TOL, shortcutOk);
    expect(lbShort[1]).toBe(TRANSPORT_COST + (10 - GOAL_TOL));

    // 4. Backward graph with extraSeeds (anywhere teleport landing at node 2 with cost 12).
    const bwd = buildLowerBoundGraph(waypoints, wpIdx, transports, fixedTravel, true);
    const bwdNoTele: LowerBoundFilter = { edgeAllowed: new Uint8Array([0, 0]), key: '00' };
    const bwdWithTele: LowerBoundFilter = { edgeAllowed: new Uint8Array([0, 0]), key: '00|a,0', extraSeeds: [{ nodeIdx: 2, cost: 12 }] };
    const lbBwdNoTele = solveLowerBounds(bwd, 0, waypoints[0]!, PORTAL_TOL, bwdNoTele);
    const lbBwdTele = solveLowerBounds(bwd, 0, waypoints[0]!, PORTAL_TOL, bwdWithTele);
    expect(lbBwdNoTele[3]).toBe(160 - GOAL_TOL);
    expect(lbBwdTele[2]).toBe(12);
    expect(lbBwdTele[3]).toBe(12 + (10 - PORTAL_TOL));
});

test('account-filtered lowerBounds prune far banks blocked by unavailable travel while preserving optimal teleport and funded routes', () => {
    const start: Tile = { x: 100, z: 100, level: 0 };
    const goal: Tile = { x: 350, z: 100, level: 0 };
    const nearBank: Tile = { x: 110, z: 100, level: 0 };
    const farBank: Tile = { x: 600, z: 100, level: 0 };
    const measuredToFarBank: Tile[] = [];
    const pathLength = (from: Tile, to: Tile) => {
        if (to.x === farBank.x && to.z === farBank.z) measuredToFarBank.push(to);
        return Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z));
    };
    const travel: any[] = [
        // Paid boat from nearBank -> goal (cost 20, 30 coins) — unavailable to 0-coin acct, available to richer.
        { name: 'boat', from: nearBank, to: goal, cost: 20, coins: 30, runes: [], needs: [], run: { how: 'npc' } },
        // Quest-locked glider from start -> farBank (unavailable to both acct and richer).
        { name: 'locked-glider', from: start, to: farBank, cost: 5, coins: 0, runes: [], needs: [{ quest: 'grand_tree', stage: 100 }], run: { how: 'npc' } },
    ];
    const world = createWorld({ pathLength, transports: [], travel, doors: [], routeCache: false });
    const acct = { skills: {}, varps: {}, items: [], coins: 0 };
    const stock = { coins: 100 };

    // lb.fromStart(farBank) must ignore the locked glider and reflect the true 500-tile distance.
    const lb = world.lowerBounds!(start, goal, acct, { ...acct, coins: 100 });
    expect(lb.fromStart(farBank)).toBeGreaterThanOrEqual(490);
    expect(lb.toGoal(nearBank)).toBe(20);

    // planTripOutcome finds nearBank + boat (10 + 10 + 20 = 40) and never searches farBank.
    const out = planTripOutcome(world, start, goal, acct, stock, [nearBank, farBank]);
    expect(out.plan?.cost).toBe(40);
    expect(out.plan?.bank?.at).toEqual(nearBank);
    expect(measuredToFarBank.length).toBe(0);

    // Anywhere teleport: backward search with extraSeeds still returns the exact optimal teleport cost.
    const teleTravel: any[] = [
        { name: 'varrock-tele', from: null, to: { x: 340, z: 100, level: 0 }, cost: 12, coins: 0, runes: [], needs: [], run: { how: 'spell' } },
    ];
    const teleWorld = createWorld({ pathLength, transports: [], travel: teleTravel, doors: [], routeCache: false });
    const teleRes = teleWorld.route(start, goal, acct);
    expect(teleRes.ok).toBe(true);
    if (teleRes.ok) expect(teleRes.cost).toBe(22); // 12 (tele) + 10 (walk 340->350)
});

test('buildLandmarksDirect matches buildLandmarks bit-for-bit on walls, diagonal clips, ties, and box escapes', () => {
    // Build a synthetic WASM CollisionFlagMap layout (zone table at baseWord + 64-word zones after it).
    const baseWord = 0;
    const zoneTableWords = 32 * 2048; // covers level 0 z = 0..255 (max slot <= 32767)
    const mem = new Uint32Array(zoneTableWords + 64 * 64);
    let nextZoneWord = zoneTableWords;
    const setFlag = (level: number, x: number, z: number, flag: number) => {
        const slot = baseWord + ((level << 22) | ((z >> 3) << 11) | (x >> 3));
        let zp = mem[slot]!;
        if (!zp) {
            zp = nextZoneWord << 2;
            mem[slot] = zp;
            nextZoneWord += 64;
        }
        mem[(zp >>> 2) + ((x & 7) | ((z & 7) << 3))] = flag >>> 0;
    };
    // Open 16x16 room at (64..79, 64..79) surrounded by unallocated zones (flags = -1), with an interior wall
    // at x = 71 leaving a 1-tile doorway at z = 72 and a diagonal corner block at (70, 71).
    for (let x = 64; x < 80; x++) {
        for (let z = 64; z < 80; z++) {
            const blocked = (x === 71 && z !== 72) || (x === 70 && z === 71);
            setFlag(0, x, z, blocked ? DIRECT_COLLISION_MASKS.WALK_BLOCKED : 0);
        }
    }
    const direct: DirectCollisionGrid = { baseWord, mem: () => mem };
    const box = { level: 0, x0: 62, z0: 62, sx: 20, sz: 20 };
    const seed: Tile = { x: 66, z: 66, level: 0 };
    const expected = buildLandmarks((x, z, dx, dz) => canTravelDirect(direct, 0, x, z, dx, dz), box, seed, 6);
    const got = buildLandmarksDirect(direct, box, seed, 6);
    expect(got).not.toBeNull();
    expect({ level: got!.level, x0: got!.x0, z0: got!.z0, sx: got!.sx, sz: got!.sz, count: got!.dists.length }).toEqual({
        level: expected!.level, x0: expected!.x0, z0: expected!.z0, sx: expected!.sx, sz: expected!.sz, count: expected!.dists.length,
    });
    for (let k = 0; k < expected!.dists.length; k++) {
        expect(Array.from(got!.dists[k]!)).toEqual(Array.from(expected!.dists[k]!));
    }

    // Box escape returns null (shrink box so open tiles touch x = 79 and step onto x = 80 when open).
    setFlag(0, 80, 72, 0);
    const tightBox = { level: 0, x0: 64, z0: 64, sx: 16, sz: 16 };
    expect(buildLandmarksDirect(direct, tightBox, seed, 4)).toBeNull();
    expect(buildLandmarks((x, z, dx, dz) => canTravelDirect(direct, 0, x, z, dx, dz), tightBox, seed, 4)).toBeNull();

    // Out-of-box or isolated seed returns null.
    expect(buildLandmarksDirect(direct, box, { x: 50, z: 50, level: 0 }, 4)).toBeNull();
    setFlag(0, 120, 120, 0);
    expect(buildLandmarksDirect(direct, { level: 0, x0: 118, z0: 118, sx: 5, sz: 5 }, { x: 120, z: 120, level: 0 }, 4)).toBeNull();
});

test('solveLowerBounds enforces static map areas and interval-to-interval landmark bounds for blocked waypoints', () => {
    // Disjoint areas on level 0: area 1 (x < 200), area 2 (x >= 200), and unknown (-2) at x >= 500.
    // A real transport connects (150, 100) in area 1 to (250, 100) in area 2; a phantom cross-area walk from
    // (190, 100) to (210, 100) (cheb 20) must be pruned when no transport links them.
    const waypoints: Tile[] = [
        { x: 100, z: 100, level: 0 }, // 0: start in area 1
        { x: 190, z: 100, level: 0 }, // 1: east edge of area 1 (no transport to area 2)
        { x: 210, z: 100, level: 0 }, // 2: west edge of area 2
        { x: 50, z: 100, level: 0 },  // 3: transport entry far west in area 1
        { x: 250, z: 100, level: 0 }, // 4: transport landing in area 2
        { x: 520, z: 100, level: 0 }, // 5: wildcard (-2) outside loaded map
    ];
    const wpIdx = new Map(waypoints.map((w, i) => [tileKey(w), i]));
    const transports: Transport[] = [
        { from: waypoints[3]!, to: waypoints[4]!, locName: 'bridge', option: 'Cross', exact: true, src: 'test', toSrc: 'test', handler: 'test' },
    ];
    const areaOf = (t: Tile) => (t.x >= 500 ? -2 : t.x < 200 ? 1 : 2);
    const goal: Tile = { x: 260, z: 100, level: 0 };

    const gNoAreas = buildLowerBoundGraph(waypoints, wpIdx, transports, [], false);
    const lbUnconstrained = solveLowerBounds(gNoAreas, waypoints.length, goal, PORTAL_TOL);
    // Without areas, node 1 walks across the wall to goal in 70 - GOAL_TOL = 69 (shorter than detour via x=50).
    expect(lbUnconstrained[1]).toBe(70 - GOAL_TOL);

    const gWithAreas = buildLowerBoundGraph(waypoints, wpIdx, transports, [], false);
    attachNodeAreas(gWithAreas, buildNodeAreas(areaOf, waypoints, [], GOAL_TOL));
    const lbArea = solveLowerBounds(gWithAreas, waypoints.length, goal, PORTAL_TOL);
    // With areas, node 1 cannot cross x=200 and must backtrack 140 tiles to node 3, take the transport, then walk 10 to goal.
    expect(lbArea[4]).toBe(10 - GOAL_TOL);
    expect(lbArea[3]).toBe(TRANSPORT_COST + (10 - GOAL_TOL));
    expect(lbArea[0]).toBe((50 - PORTAL_TOL) + TRANSPORT_COST + (10 - GOAL_TOL));
    expect(lbArea[1]).toBe((140 - PORTAL_TOL) + TRANSPORT_COST + (10 - GOAL_TOL));
    expect(lbArea[1]!).toBeGreaterThan(lbUnconstrained[1]!);
    // With transport disallowed, area 1 cannot reach area 2 unless bridged by wildcard (-2) node 5.
    const noTrans: LowerBoundFilter = { edgeAllowed: new Uint8Array([0]), key: '0' };
    const lbNoTrans = solveLowerBounds(gWithAreas, waypoints.length, goal, PORTAL_TOL, noTrans);
    // Node 5 is wildcard (-2): goal->node5 = 260-1 = 259, node5->node1 = 330-2 = 328 -> 587 (never 69!).
    expect(lbNoTrans[1]!).toBeGreaterThan(500);

    // Interval-to-interval landmark bound for a blocked waypoint (point === 0, non-empty [lo, hi]).
    // U-shaped wall between x=10 and x=30 forcing a 100-tile detour; waypoint 0 sits on a blocked tile (12, 10)
    // adjacent to open tiles (11, 10) & (13, 10) with landmark distance ~10, while goal (30, 10) has landmark ~110.
    const sx = 40, sz = 40;
    const dist = new Uint16Array(sx * sz);
    for (let x = 0; x < sx; x++) {
        for (let z = 0; z < sz; z++) {
            const isBlockedWp = x === 12 && z === 10;
            if (isBlockedWp) continue; // point === 0 at (12, 10)
            // Left side (x < 20) at landmark dist 10..20; right side (x >= 20) at landmark dist 110..120.
            dist[x * sz + z] = x < 20 ? 15 : 115;
        }
    }
    const lm: Landmarks = { level: 0, x0: 0, z0: 0, sx, sz, dists: [dist] };
    const wps: Tile[] = [
        { x: 12, z: 10, level: 0 }, // blocked waypoint in mainArea (1): point=0, lo=15, hi=15
        { x: 30, z: 10, level: 0 }, // goal-side waypoint in mainArea (1): point=115, lo=115, hi=115
    ];
    const mainAreaOf = (t: Tile) => (t.x === 12 && t.z === 10 ? -1 : 1);
    const gLm = buildLowerBoundGraph(wps, new Map(wps.map((w, i) => [tileKey(w), i])), [], [], false);
    attachLandmarks(gLm, lm, PORTAL_TOL);
    attachNodeAreas(gLm, buildNodeAreas(mainAreaOf, wps, [], GOAL_TOL));
    expect(gLm.landmarks!.lmArea).toBe(1);
    expect(gLm.landmarks!.point[0]).toBe(0);
    expect(gLm.landmarks!.lo[0]).toBe(15);
    const lbLm = solveLowerBounds(gLm, 1, wps[1]!, PORTAL_TOL);
    // Chebyshev is only 18 - 1 = 17, but interval landmark bound gives |15 - 115| = 100 inside lmArea!
    expect(lbLm[0]).toBe(100);

    // Non-mainland counterexample (a): area 2 sits right beside mainArea (area 1, the only component flooded by lm),
    // so area-2 waypoints have point === 0 while their ±PORTAL_TOL boxes peek into area 1's landmark gradient.
    // solveLowerBounds MUST NOT apply interval-to-interval landmark bounds to non-lmArea nodes.
    const distSplit = new Uint16Array(sx * sz);
    for (let x = 0; x < sx; x++) {
        for (let z = 0; z < sz; z++) {
            if (x < 20) continue; // area 2 (unflooded by mainland landmarks -> d === 0)
            distSplit[x * sz + z] = z < 15 ? 10 : 120; // steep gradient in area 1 right beside the fence
        }
    }
    const lmSplit: Landmarks = { level: 0, x0: 0, z0: 0, sx, sz, dists: [distSplit] };
    const splitAreaOf = (t: Tile) => (t.x < 0 || t.x >= sx || t.z < 0 || t.z >= sz ? -1 : t.x < 20 ? 2 : 1);
    const area2Wps: Tile[] = [
        { x: 19, z: 14, level: 0 }, // area 2, 1 tile west of area 1
        { x: 19, z: 12, level: 0 }, // area 2, ±2 box peeks into area 1 at z<=14 (lo=10, hi=10)
        { x: 19, z: 17, level: 0 }, // area 2, ±2 box peeks into area 1 at z>=15 (lo=120, hi=120); real walk from (19,12) is 5!
    ];
    const gSplit = buildLowerBoundGraph(area2Wps, new Map(area2Wps.map((w, i) => [tileKey(w), i])), [], [], false);
    attachLandmarks(gSplit, lmSplit, PORTAL_TOL);
    attachNodeAreas(gSplit, buildNodeAreas(splitAreaOf, area2Wps, [], GOAL_TOL));
    expect(gSplit.landmarks!.lmArea).toBe(1);
    expect(gSplit.landmarks!.point[1]).toBe(0);
    expect(gSplit.landmarks!.lo[1]).toBe(10);
    expect(gSplit.landmarks!.lo[2]).toBe(120);
    const lbArea2 = solveLowerBounds(gSplit, 2, area2Wps[2]!, PORTAL_TOL);
    // Real walk (19,12) -> (19,17) in area 2 is 5 (<= 4 with GOAL_TOL=1); MUST NOT get |10-120| = 110!
    expect(lbArea2[1]!).toBeLessThanOrEqual(5);

    // Multi-area singleton intersection: [1, 2] ∩ [1, 3] === { 1 } (only lmArea) MUST keep the interval landmark bound,
    // while [1, 2] ∩ [1, 2] (shares non-lmArea 2) MUST NOT use interval landmark bounds.
    const multiWps: Tile[] = [
        { x: 19, z: 12, level: 0 }, // 0: multi [1, 2]
        { x: 19, z: 17, level: 0 }, // 1: multi [1, 3] (intersects node 0 ONLY on lmArea=1!)
        { x: 19, z: 18, level: 0 }, // 2: multi [1, 2] (shares area 2 with node 0 -> real walk in area 2 is 6!)
    ];
    const gMulti = buildLowerBoundGraph(multiWps, new Map(multiWps.map((w, i) => [tileKey(w), i])), [], [], false);
    attachLandmarks(gMulti, lmSplit, PORTAL_TOL);
    attachNodeAreas(gMulti, {
        areaOf: splitAreaOf,
        goalTol: GOAL_TOL,
        single: new Int32Array([-2, -2, -2]),
        multi: [[1, 2], [1, 3], [1, 2]],
    });
    // Goal at node 1 ([1, 3], goalSingle=-2, goalMulti=[1, 3]): node 0 ([1, 2]) can only reach node 1 via lmArea=1 -> |10-120|=110!
    // (Use a goal tile whose ±1 box is [1, 3] by overriding areaOf for the goal.)
    const gMultiOnly1 = buildLowerBoundGraph(multiWps.slice(0, 2), new Map(multiWps.slice(0, 2).map((w, i) => [tileKey(w), i])), [], [], false);
    const multiAreaOf = (t: Tile) => (t.x >= 20 ? 1 : t.z >= 16 ? 3 : 2);
    attachLandmarks(gMultiOnly1, lmSplit, PORTAL_TOL);
    attachNodeAreas(gMultiOnly1, {
        areaOf: multiAreaOf,
        goalTol: GOAL_TOL,
        single: new Int32Array([-2, -2]),
        multi: [[1, 2], [1, 3]],
    });
    const lbSingletonLm = solveLowerBounds(gMultiOnly1, 1, multiWps[1]!, PORTAL_TOL);
    expect(lbSingletonLm[0]).toBe(110);
    // Goal at node 2 ([1, 2]): node 0 ([1, 2]) shares non-lmArea 2 -> MUST stay <= real walk 6!
    const lbSharedNonLm = solveLowerBounds(gMulti, 2, multiWps[2]!, PORTAL_TOL);
    expect(lbSharedNonLm[0]!).toBeLessThanOrEqual(6);

    // Non-mainland counterexample (b): estimateLowerBoundFromTile on area-2 tiles within gTol=1 of area 1.
    const measureSplit = (a: Tile, b: Tile) =>
        splitAreaOf(a) === splitAreaOf(b) && splitAreaOf(a) >= 0
            ? Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - GOAL_TOL)
            : null;
    const worldSplit = createWorld({
        pathLength: Object.assign(measureSplit, { areaOf: splitAreaOf, landmarks: () => lmSplit }),
        transports: [],
        travel: [],
        doors: [],
    });
    const splitBounds = worldSplit.lowerBounds!({ x: 19, z: 13, level: 0 }, { x: 19, z: 16, level: 0 }, { skills: {}, varps: {}, items: [] });
    // Real walk (19,13) -> (19,16) in area 2 is 3 (2 with GOAL_TOL=1); ±1 boxes peek into area 1 (d=10 vs d=120)!
    expect(splitBounds.fromStart({ x: 19, z: 16, level: 0 })).toBeLessThanOrEqual(3);
    expect(splitBounds.toGoal({ x: 19, z: 13, level: 0 })).toBeLessThanOrEqual(3);

    // Edge case (c): tile === goalTile with areaOf === -1 (empty ±tol area) must return 0, never Infinity.
    const blockedTile: Tile = { x: 250, z: 250, level: 0 };
    const blockedBounds = worldSplit.lowerBounds!(blockedTile, blockedTile, { skills: {}, varps: {}, items: [] });
    expect(blockedBounds.fromStart(blockedTile)).toBe(0);
    expect(blockedBounds.toGoal(blockedTile)).toBe(0);

    // world.lowerBounds() (estimateLowerBoundFromTile) enforces areaOf and landmarks for non-waypoint tiles
    // while keeping GOAL_TOL-admissible bounds on walkable tiles.
    const measureArea = (a: Tile, b: Tile) =>
        areaOf(a) === areaOf(b) ? Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - GOAL_TOL) : null;
    const pathLen = Object.assign(measureArea, { areaOf });
    const worldAreas = createWorld({ pathLength: pathLen, transports, travel: [], doors: [] });
    const bounds = worldAreas.lowerBounds!({ x: 185, z: 100, level: 0 }, { x: 265, z: 100, level: 0 }, { skills: {}, varps: {}, items: [] });
    // Non-waypoint tile (255, 100) in area 2 cannot walk across x=200 from start (185, 100) in area 1:
    // must detour via bridge (50, 100) -> (250, 100) instead of phantom Chebyshev 70 - 1 = 69.
    expect(bounds.fromStart({ x: 255, z: 100, level: 0 })).toBeGreaterThan(100);
    // Non-waypoint tile (192, 100) in area 1 cannot walk across x=200 to goal (265, 100) in area 2.
    expect(bounds.toGoal({ x: 192, z: 100, level: 0 })).toBeGreaterThan(100);
    // Admissible on a nearby walkable tile in the same area (real GOAL_TOL walk 185->189 is 3).
    expect(bounds.fromStart({ x: 189, z: 100, level: 0 })).toBeLessThanOrEqual(3);
});

test('solveLowerBounds area-partitioned block pruning, landmark envelopes, and scratch reuse match unpruned Dijkstra bit-for-bit', () => {
    // Multi-area synthetic graph on level 0 (surface + underground z >= 6400) and level 1:
    // - Area 1 (lmArea): 40 surface waypoints split by a wall at x=126 with a gap at z=115, plus blocked tile (112,105)
    // - Area 2: 20 surface waypoints east of x=200 (separate component, unflooded by lm)
    // - Area 3: 15 underground waypoints (z >= 6500)
    // - Blocked (-1) waypoint at (180, 180)
    // - Multi-area [1, 2] and wildcard (-2, null) bridge waypoints
    const waypoints: Tile[] = [];
    for (let i = 0; i < 40; i++) waypoints.push({ x: 100 + (i % 10) * 5, z: 100 + Math.floor(i / 10) * 5, level: 0 });
    for (let i = 0; i < 20; i++) waypoints.push({ x: 210 + (i % 5) * 6, z: 100 + Math.floor(i / 5) * 6, level: 0 });
    for (let i = 0; i < 15; i++) waypoints.push({ x: 100 + i * 4, z: 6500 + (i % 3) * 5, level: 0 });
    for (let i = 0; i < 10; i++) waypoints.push({ x: 100 + i * 5, z: 100 + (i % 2) * 5, level: 1 });
    waypoints.push({ x: 180, z: 180, level: 0 }); // 85: blocked (-1)
    waypoints.push({ x: 199, z: 110, level: 0 }); // 86: multi [1, 2]
    waypoints.push({ x: 520, z: 100, level: 0 }); // 87: wildcard (-2, null)
    const wpIdx = new Map(waypoints.map((w, i) => [tileKey(w), i]));
    const transports: any[] = [
        { locName: 'bridge', option: 'op1', exact: true, from: waypoints[4]!, to: waypoints[42]!, src: 'a', toSrc: 'a', handler: 'a' },
        { locName: 'cave', option: 'op1', exact: true, from: waypoints[10]!, to: waypoints[60]!, src: 'b', toSrc: 'b', handler: 'b' },
        { locName: 'caveOut', option: 'op1', exact: true, from: waypoints[70]!, to: waypoints[50]!, src: 'c', toSrc: 'c', handler: 'c' },
        { locName: 'stairs', option: 'op1', exact: true, from: waypoints[8]!, to: waypoints[76]!, src: 'd', toSrc: 'd', handler: 'd' },
    ];
    const fixedTravel: any[] = [
        { name: 'boat', from: waypoints[15]!, to: waypoints[55]!, cost: 18, coins: 0, runes: [], needs: [], run: { how: 'npc' } },
    ];
    const lm = buildLandmarks(
        (x, z, dx, dz) => {
            const nx = x + dx, nz = z + dz;
            if (nx < 95 || nx > 165 || nz < 95 || nz > 130) return false;
            if ((x === 112 && z === 105) || (nx === 112 && nz === 105)) return false; // blocked tile inside area 1
            if ((x <= 126 && nx > 126 || x > 126 && nx <= 126) && z !== 128 && nz !== 128) return false;
            return true;
        },
        { level: 0, x0: 95, z0: 95, sx: 75, sz: 40 },
        { x: 100, z: 100, level: 0 },
        10, // > 8 landmarks to exercise scratch buffer growth
    )!;
    expect(lm).not.toBeNull();
    expect(lm.dists.length).toBeGreaterThan(8);

    const areaOf = (t: Tile) => {
        if (t.x >= 500) return -2;
        if (t.x === 180 && t.z === 180) return -1;
        if (t.level === 1) return 4;
        if (t.z >= 6400) return 3;
        if (t.x >= 200) return 2;
        return 1;
    };
    const nodeAreas = buildNodeAreas(areaOf, waypoints, [], GOAL_TOL);
    // Force explicit multi-area [1, 2] on node 86 and blocked (-1) on node 85.
    nodeAreas.single[85] = -1;
    nodeAreas.single[86] = -2;
    nodeAreas.multi[86] = [1, 2];
    nodeAreas.single[87] = -2;
    nodeAreas.multi[87] = null;

    const radius = 4;
    const refSolveAreas = (
        graph: ReturnType<typeof buildLowerBoundGraph>,
        goalIdx: number,
        goalTile: Tile,
        relaxedRadius: number,
        filter?: LowerBoundFilter,
    ): Float32Array => {
        const baseN = graph.nodeCount, totalN = goalIdx < baseN ? baseN : baseN + 1;
        const best = new Float32Array(totalN).fill(Infinity), settled = new Uint8Array(totalN), byEdge = new Uint8Array(totalN);
        best[goalIdx] = 0; byEdge[goalIdx] = 1;
        if (filter?.extraSeeds) {
            for (const s of filter.extraSeeds) {
                const c = s.cost > 0 ? s.cost : 0;
                if (s.nodeIdx < totalN && c < best[s.nodeIdx]!) { best[s.nodeIdx] = c; byEdge[s.nodeIdx] = 1; }
            }
        }
        const areas = graph.nodeAreas!;
        const alt = graph.landmarks && graph.landmarks.radius === relaxedRadius ? graph.landmarks : undefined;
        const lmArea = alt ? alt.lmArea : -1;
        const gTol = Math.max(areas.goalTol, GOAL_TOL);
        const goalLo = alt && goalIdx >= baseN ? new Uint16Array(alt.count) : undefined;
        const goalHi = alt && goalIdx >= baseN ? new Uint16Array(alt.count) : undefined;
        if (alt && goalLo && goalHi) for (let k = 0; k < alt.count; k++) landmarkRange(alt.lm, k, goalTile, gTol, goalLo, goalHi, k);
        // Compute goal area identically to solveLowerBounds.
        const boxAreas = (tile: Tile, r: number): number[] | null => {
            const out: number[] = [];
            for (let x = tile.x - r; x <= tile.x + r; x++) {
                for (let z = tile.z - r; z <= tile.z + r; z++) {
                    const v = areas.areaOf({ x, z, level: tile.level });
                    if (v === -2) return null;
                    if (v >= 0 && !out.includes(v)) out.push(v);
                }
            }
            return out;
        };
        let gList = boxAreas(goalTile, Math.max(areas.goalTol, 1));
        if (goalIdx < baseN) {
            const ws = areas.single[goalIdx]!;
            const wl = ws >= 0 ? [ws] : ws === -1 ? [] : (areas.multi[goalIdx] ?? null);
            if (gList === null || wl === null) gList = null;
            else { gList = gList.slice(); for (const v of wl) if (!gList.includes(v)) gList.push(v); }
        }
        const goalSingle = gList === null ? -2 : gList.length === 0 ? -1 : gList.length === 1 ? gList[0]! : -2;
        const goalMulti = gList !== null && gList.length > 1 ? gList : null;
        const baseMinTol = Math.max(relaxedRadius, PORTAL_TOL);
        for (;;) {
            let u = -1, uCost = Infinity;
            for (let i = 0; i < totalN; i++) if (!settled[i] && best[i]! < uCost) { uCost = best[i]!; u = i; }
            if (u < 0) break;
            settled[u] = 1;
            const isGoal = u === goalIdx;
            const tx = u < baseN ? graph.xs[u]! : goalTile.x, tz = u < baseN ? graph.zs[u]! : goalTile.z, tLvl = u < baseN ? graph.levels[u]! : goalTile.level;
            const tol = isGoal ? gTol : Math.max(relaxedRadius, u < baseN ? graph.radii[u]! : PORTAL_TOL);
            const uSingle = isGoal ? goalSingle : areas.single[u]!;
            const uMulti = uSingle === -2 ? (isGoal ? goalMulti : areas.multi[u] ?? null) : null;
            if (tLvl >= 0 && tLvl < 4 && uSingle !== -1 && (byEdge[u] === 1 || tol > baseMinTol || uSingle === -2)) {
                const peers = graph.levelNodes[tLvl]!, pXs = graph.levelXs[tLvl]!, pZs = graph.levelZs[tLvl]!;
                const rLo = alt ? (u < baseN ? alt.lo : goalLo) : undefined, rHi = alt ? (u < baseN ? alt.hi : goalHi) : undefined;
                const rAt = u < baseN ? u : 0, rN = u < baseN ? baseN : 1;
                for (let k = 0; k < peers.length; k++) {
                    const i = peers[k]!;
                    if (settled[i] || best[i]! <= uCost) continue;
                    const iSingle = areas.single[i]!;
                    let areaOk = true, onlyLmArea = false;
                    if (iSingle === -1) areaOk = false;
                    else if (uSingle >= 0) {
                        areaOk = iSingle >= 0 ? iSingle === uSingle : (areas.multi[i] == null || areas.multi[i]!.includes(uSingle));
                        onlyLmArea = areaOk && lmArea >= 0 && uSingle === lmArea;
                    } else if (uMulti !== null) {
                        if (iSingle >= 0) { areaOk = uMulti.includes(iSingle); onlyLmArea = areaOk && lmArea >= 0 && iSingle === lmArea; }
                        else if (areas.multi[i] != null) {
                            areaOk = false; let hasOther = false;
                            for (const aid of uMulti) if (areas.multi[i]!.includes(aid)) { areaOk = true; if (aid !== lmArea) { hasOther = true; break; } }
                            onlyLmArea = areaOk && lmArea >= 0 && !hasOther;
                        }
                    } else {
                        onlyLmArea = lmArea >= 0 && iSingle === lmArea;
                    }
                    if (!areaOk) continue;
                    let d = Math.max(Math.abs(pXs[k]! - tx), Math.abs(pZs[k]! - tz)) - tol;
                    if (d < 0) d = 0;
                    if (rLo) {
                        for (let m = 0; m < alt!.count; m++) {
                            const l = rLo[m * rN + rAt]!, h = rHi![m * rN + rAt]!;
                            if (l === 0xffff) continue;
                            const mIdx = m * baseN + i, p = alt!.point[mIdx]!;
                            let v = 0;
                            if (p !== 0) v = p > h ? p - h : l > p ? l - p : 0;
                            else if (onlyLmArea) { const il = alt!.lo[mIdx]!; if (il !== 0xffff) { const ih = alt!.hi[mIdx]!; v = il > h ? il - h : l > ih ? l - ih : 0; } }
                            if (v > d) d = v;
                        }
                    }
                    const nc = uCost + d;
                    if (nc < best[i]!) { best[i] = nc; byEdge[i] = 0; }
                }
            }
            if (u < baseN) {
                for (let k = graph.incomingOffsets[u]!; k < graph.incomingOffsets[u + 1]!; k++) {
                    if (filter?.edgeAllowed && filter.edgeAllowed[graph.incomingEdgeIds[k]!] === 0) continue;
                    const idx = graph.incomingNodes[k]!, nc = uCost + graph.incomingCosts[k]!;
                    if (nc < best[idx]!) { best[idx] = nc; byEdge[idx] = 1; }
                }
            }
        }
        return best;
    };

    const filters: (LowerBoundFilter | undefined)[] = [
        undefined,
        { edgeAllowed: new Uint8Array([0, 1, 1, 1, 1]), key: 'no-bridge' },
        { edgeAllowed: new Uint8Array([1, 0, 1, 1, 1]), key: 'seeds', extraSeeds: [{ nodeIdx: 45, cost: 12 }, { nodeIdx: 65, cost: 25 }] },
    ];
    const goals: { idx: number; tile: Tile }[] = [
        { idx: waypoints.length, tile: { x: 142, z: 100, level: 0 } }, // dynamic in area 1 (lmArea) behind wall
        { idx: waypoints.length, tile: { x: 222, z: 108, level: 0 } }, // dynamic in area 2
        { idx: waypoints.length, tile: { x: 114, z: 6504, level: 0 } }, // dynamic underground area 3
        { idx: 86, tile: waypoints[86]! }, // waypoint multi-area [1, 2]
        { idx: 87, tile: waypoints[87]! }, // waypoint wildcard (-2)
    ];

    for (const backward of [false, true]) {
        const g = buildLowerBoundGraph(waypoints, wpIdx, transports, fixedTravel, backward);
        // Solve once with areas only, then attach landmarks to verify areaPartition invalidation rebuilds blkLmLo/blkLmHi.
        attachNodeAreas(g, nodeAreas);
        const beforeLm = solveLowerBounds(g, waypoints.length, goals[0]!.tile, radius);
        expect(g.areaPartition).toBeDefined();
        expect(g.areaPartition!.levels[0]!.byArea.get(1)!.blkLmLo).toBeUndefined();

        attachLandmarks(g, lm, radius);
        expect(g.areaPartition).toBeUndefined();
        for (const r of [radius, PORTAL_TOL]) {
            for (const f of filters) {
                for (const goal of goals) {
                    g.cachedByGoal?.clear();
                    const got = solveLowerBounds(g, goal.idx, goal.tile, r, f);
                    const expected = refSolveAreas(g, goal.idx, goal.tile, r, f);
                    expect(Array.from(got)).toEqual(Array.from(expected));
                }
            }
        }
        expect(g.areaPartition!.levels[0]!.byArea.get(1)!.blkLmLo).toBeDefined();
        // Landmark wall bound beats pure Chebyshev on at least one node behind the wall.
        g.cachedByGoal?.clear();
        const afterLm = solveLowerBounds(g, waypoints.length, goals[0]!.tile, radius);
        expect(afterLm[0]!).toBeGreaterThan(beforeLm[0]!);
        // Re-attaching nodeAreas clears areaPartition so updated areas take effect immediately.
        attachNodeAreas(g, nodeAreas);
        expect(g.areaPartition).toBeUndefined();
    }
});
