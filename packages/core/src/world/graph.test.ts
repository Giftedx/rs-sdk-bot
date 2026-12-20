import { expect, test } from 'bun:test';
import type { Tile } from '../world-types';
// A test beside the world submodules may import one of them; other files use the facade (world-structure.test.ts).
import { attachLandmarks, buildLowerBoundGraph, solveLowerBounds } from './graph';
import { buildLandmarks, landmarkBound, landmarkRange } from './landmarks';
import { GOAL_TOL, PORTAL_TOL, TRANSPORT_COST, tileKey } from './model';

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
