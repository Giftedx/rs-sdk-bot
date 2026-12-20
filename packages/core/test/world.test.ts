import { test, expect } from 'bun:test';
import { createWorld, blockedDoorsNear, type Door, type Tile, type Account } from '../src/world';

const acct = (skills: Record<string, number> = {}): Account => ({ skills, varps: {}, items: [] });
// Flat world: walking costs Chebyshev distance on the same level, never across levels.
const flat = (from: Tile, to: Tile) => (from.level === to.level ? Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) : null);

const stairA = { locName: 'stairs', option: 'op1', from: { x: 10, z: 0, level: 0 }, to: { x: 10, z: 2, level: 1 }, exact: true, src: 'a', toSrc: 'a', handler: 'a',interaction:{id:1,shape:10,angle:0,width:2,height:2,blockAccessFlags:0,src:'a',configSrc:'a'} };
const stairB = { locName: 'stairs', option: 'op1', from: { x: 50, z: 0, level: 0 }, to: { x: 50, z: 2, level: 1 }, exact: true, src: 'b', toSrc: 'b', handler: 'b' };

test('a goal on another level is reached through the stair edge', () => {
    const w = createWorld({ transports: [stairA], doors: [], pathLength: flat });
    const r = w.route({ x: 0, z: 0, level: 0 }, { x: 12, z: 5, level: 1 }, acct());
    expect(r.ok).toBe(true);
    if (r.ok) {
        expect(r.legs.map(l => l.kind)).toEqual(['walk', 'transport', 'walk']);
        expect(r.legs[1]).toMatchObject({ kind: 'transport', loc: 'stairs', at: { x: 10, z: 0, level: 0 }, to: { x: 10, z: 2, level: 1 } });
    }
});

test('the cheaper of two stairs wins', () => {
    const w = createWorld({ transports: [stairA, stairB], doors: [], pathLength: flat });
    const r = w.route({ x: 48, z: 0, level: 0 }, { x: 49, z: 4, level: 1 }, acct());
    expect(r.ok && r.legs[1]!.kind === 'transport' && (r.legs[1] as any).at.x).toBe(50);
});

test('a stair behind a skill door the account fails gives no_route', () => {
    // The door blocks the only walk from the start to the stair; pathLength sees blocked doors.
    const door = { id: 1, loc: 'guilddoor', x: 5, z: 0, level: 0, kind: 'skill', need: { skill: 'mining', level: 60 }, trigger: 't', src: 's' };
    const gated = (from: Tile, to: Tile, blocked: Tile[]) => {
        const crosses = blocked.some(b => b.level === from.level && Math.min(from.x, to.x) < b.x && b.x < Math.max(from.x, to.x));
        return crosses ? null : flat(from, to);
    };
    const w = createWorld({ transports: [stairA], doors: [door as any], pathLength: gated });
    expect(w.route({ x: 0, z: 0, level: 0 }, { x: 10, z: 2, level: 1 }, acct({ mining: 10 }))).toEqual({ ok: false, reason: 'no_route' });
    expect(w.route({ x: 0, z: 0, level: 0 }, { x: 10, z: 2, level: 1 }, acct({ mining: 60 })).ok).toBe(true);
});

test('blocked doors: open passes, skill and key follow the account, locked and unknown never pass', async () => {
    const { doorBlocks } = await import('../src/world');
    const d = (kind: string, need?: object) => ({ id: 1, loc: 'd', x: 1, z: 1, level: 0, kind, need, trigger: '', src: '' }) as any;
    const a: Account = { skills: { magic: 70 }, varps: {}, items: ['brass_key'] };
    expect(doorBlocks(d('open'), a)).toBe(false);
    expect(doorBlocks(d('skill', { skill: 'magic', level: 66 }), a)).toBe(false);
    expect(doorBlocks(d('skill', { skill: 'magic', level: 80 }), a)).toBe(true);
    expect(doorBlocks(d('key', { item: 'brass_key' }), a)).toBe(false);
    expect(doorBlocks(d('key', { item: 'other_key' }), a)).toBe(true);
    expect(doorBlocks(d('locked'), a)).toBe(true);
    expect(doorBlocks(d('unknown'), a)).toBe(true);
});

test('a stair tile that cannot be stood on is reached from next to it', () => {
    // Walking may end at most `tol` tiles from the target; the stair tile itself is never walkable.
    const nearOnly = (from: Tile, to: Tile, _b: Tile[], tol: number) => {
        if (from.level !== to.level) return null;
        const unwalkable = to.x === 10 && to.z === 0;
        if (unwalkable && !(tol >= 1)) return null;
        return Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z));
    };
    const w = createWorld({ transports: [stairA], doors: [], pathLength: nearOnly });
    expect(w.route({ x: 0, z: 0, level: 0 }, { x: 10, z: 2, level: 1 }, acct()).ok).toBe(true);
});

test('a short route does not measure every far-away stair (lazy search)', () => {
    let calls = 0;
    const counted = (from: Tile, to: Tile, b: Tile[], tol: number) => { calls++; return flat(from, to); };
    const many = Array.from({ length: 200 }, (_, i) => ({ ...stairA, from: { x: 100 + i, z: 100 + (i % 50), level: 0 }, to: { x: 100 + i, z: 102, level: 1 }, src: `s${i}` }));
    const w = createWorld({ transports: many, doors: [], pathLength: counted });
    const r = w.route({ x: 0, z: 0, level: 0 }, { x: 5, z: 5, level: 0 }, acct());
    expect(r.ok).toBe(true);
    expect(calls).toBeLessThanOrEqual(10);
});

test('a menu op1 is dropped when the same stair has direct op2/op3 links', () => {
    const mid = { x: 10, z: 0, level: 1 };
    const t = [
        { ...stairA },
        { locName: 'mid', option: 'op1', from: mid, to: { x: 10, z: 2, level: 2 }, exact: true, src: 'm1', toSrc: 'm1', handler: 'm' },
        { locName: 'mid', option: 'op2', from: mid, to: { x: 10, z: 6, level: 2 }, exact: true, src: 'm2', toSrc: 'm2', handler: 'm' },
    ];
    const w = createWorld({ transports: t, doors: [], pathLength: flat });
    const r = w.route({ x: 0, z: 0, level: 0 }, { x: 10, z: 2, level: 2 }, acct());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.legs.filter(l => l.kind === 'transport').map(l => (l as any).option)).toEqual(['op1', 'op2']);
    // the first op1 is stairA (no op2 sibling), the second climb must be op2, never mid's op1 menu
});

test('dungeon tiles (z + 6400) do not mislead the search into a far exit', () => {
    // Optimal: walk 60 in the dungeon to exit A, land 5 tiles from the goal. Exit B is a shorter dungeon walk
    // but lands 250 tiles away (inside the 300-tile walk limit). With a raw Chebyshev bound, B's dungeon tile looks closer to the surface goal.
    const exitA = { locName: 'ladderA', option: 'op1', from: { x: 100, z: 6560, level: 0 }, to: { x: 100, z: 105, level: 0 }, exact: true, src: 'a', toSrc: 'a', handler: 'a' };
    const exitB = { locName: 'ladderB', option: 'op1', from: { x: 100, z: 6450, level: 0 }, to: { x: 350, z: 100, level: 0 }, exact: true, src: 'b', toSrc: 'b', handler: 'b' };
    const w = createWorld({ transports: [exitA, exitB], doors: [], pathLength: (a, b) => (Math.abs(a.z - b.z) > 3200 ? null : flat(a, b)) });
    const r = w.route({ x: 100, z: 6500, level: 0 }, { x: 100, z: 100, level: 0 }, acct());
    expect(r.ok).toBe(true);
    if (r.ok) {
        expect(r.legs.find(l => l.kind === 'transport')).toMatchObject({ loc: 'ladderA' });
        expect(r.cost).toBeLessThan(100);
    }
});


test('near-leg blocked doors share account policy and exclude other floors/far tiles', () => {
    const make = (x: number, kind: string, need?: Door['need'], level = 0): Door => ({ id: x, loc: 'door', x, z: 10, level, kind, need, trigger: '', src: '' });
    const doors = [make(5, 'open'), make(6, 'locked'), make(7, 'one_way'), make(8, 'conditional'), make(9, 'unknown'),
        make(10, 'skill', { skill: 'crafting', level: 10 }), make(11, 'key', { item: 'brass_key' }), make(12, 'quest', { varp: 'quest', minimum:1 }),
        make(5000, 'locked'), make(13, 'locked', undefined, 1)];
    const account = { skills: { crafting: 10 }, varps: {}, items: ['brass_key'] };
    const from = { x: 0, z: 0, level: 0 }, to = { x: 20, z: 20, level: 0 };
    expect(blockedDoorsNear(from, to, account, doors).map(d => d.x)).toEqual([6, 7, 8, 9, 12]);
    expect(blockedDoorsNear(from, to, { ...account, varps: { quest: 1 } }, doors).map(d => d.x)).toEqual([6, 7, 8, 9]);
    expect(blockedDoorsNear(from, { ...to, level: 1 }, account, doors)).toEqual([]);
});

// Each door of the pair refuses Open from its own tile (locked_door.rs2, no lock_inversed): the building between them
// lets a player in and not out, so the Catherby leg cannot pass through it.
test('generated Ardougne side-locked pair blocks the Catherby leg before the building is entered', () => {
    const blocked = blockedDoorsNear({ x: 2654, z: 3283, level: 0 }, { x: 2809, z: 3441, level: 0 }, acct());
    expect(blocked).toContainEqual({ x: 2674, z: 3304, level: 0, whenAxis: true, angle: 3 });
    expect(blocked).toContainEqual({ x: 2674, z: 3305, level: 0, whenAxis: true, angle: 1 });
});

test('a route search past its deadline stops with reason budget; without a deadline it finds the route', () => {
    const w = createWorld({ transports: [stairA], doors: [], pathLength: flat });
    const from = { x: 0, z: 0, level: 0 }, to = { x: 12, z: 5, level: 1 };
    expect(w.route(from, to, acct(), { deadline: performance.now() - 1 })).toEqual({ ok: false, reason: 'budget' });
    expect(w.route(from, to, acct(), { deadline: performance.now() + 60_000 }).ok).toBe(true);
    expect(w.route(from, to, acct()).ok).toBe(true);
});

test('areaOf prunes disjoint same-level walks without calling pathLength while keeping -2 unknown labels eligible', () => {
    const from = { x: 0, z: 0, level: 0 }, mid = { x: 10, z: 0, level: 0 }, unk = { x: 20, z: 0, level: 0 }, to = { x: 30, z: 0, level: 0 };
    const linkMid = { locName: 'gate', option: 'op1', exact: false, from: mid, to: { x: 11, z: 0, level: 0 }, src: 't', toSrc: 't', handler: 't' };
    const linkUnk = { locName: 'gate2', option: 'op1', exact: false, from: unk, to: { x: 21, z: 0, level: 0 }, src: 't', toSrc: 't', handler: 't' };
    const seenPairs: string[] = [];
    const path = Object.assign(
        (a: Tile, b: Tile) => {
            seenPairs.push(`${a.x}->${b.x}`);
            if (a.x === 0 && b.x === 20) return 20;
            if (a.x === 21 && b.x === 30) return 9;
            return null;
        },
        {
            areaOf: (t: Tile) => t.x === 0 ? 1 : t.x === 10 ? 2 : t.x === 30 ? 3 : -2,
        },
    );
    const w = createWorld({ transports: [linkMid, linkUnk], doors: [], goalTolerance: 0, pathLength: path });
    const res = w.route(from, to, acct());
    expect(res.ok).toBe(true);
    expect(seenPairs).not.toContain('0->10');
    expect(seenPairs).not.toContain('0->30');
    expect(seenPairs).toContain('0->20');
});

test('walkable skips unwalkable tol=0 waypoints while preserving goalTol>0 goals and interaction approaches', () => {
    const blockedWp = { x: 15, z: 0, level: 0 };
    const stairTile = { x: 20, z: 0, level: 0 };
    const stair: any = {
        locName: 'stairs', option: 'op1', from: stairTile, to: { x: 20, z: 2, level: 1 },
        exact: true, src: 's', toSrc: 's', handler: 's',
        interaction: { id: 1, shape: 10, angle: 0, width: 2, height: 2, blockAccessFlags: 0, src: 's', configSrc: 's' },
    };
    const deadLink: any = { locName: 'dead', option: 'op1', from: blockedWp, to: { x: 15, z: 2, level: 2 }, exact: true, src: 'd', toSrc: 'd', handler: 'd' };
    const unwalkableGoal = { x: 25, z: 2, level: 1 };
    const seenTol0ToBlocked: string[] = [];
    const walkable = (t: Tile) => !(t.x === blockedWp.x && t.z === blockedWp.z && t.level === 0)
        && !(t.x === stairTile.x && t.z === stairTile.z && t.level === 0)
        && !(t.x === unwalkableGoal.x && t.z === unwalkableGoal.z && t.level === 1);
    const path = Object.assign(
        (a: Tile, b: Tile, _blk: unknown[], tol: number) => {
            if (a.level !== b.level) return null;
            if (tol === 0 && !walkable(b)) {
                seenTol0ToBlocked.push(`${a.x},${a.z}->${b.x},${b.z}`);
                return null;
            }
            return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
        },
        { walkable },
    );
    const w = createWorld({ transports: [stair, deadLink], doors: [], goalTolerance: 1, pathLength: path });
    const r = w.route({ x: 0, z: 0, level: 0 }, unwalkableGoal, acct());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.cost).toBe(28);
    expect(seenTol0ToBlocked).toEqual([]);
});

test('multi-path pruning keeps optimal cost when a direct walk beats an indirect transport chain', () => {
    const tA: any = { locName: 'a', option: 'op1', from: { x: 10, z: 0, level: 0 }, to: { x: 10, z: 2, level: 1 }, exact: true, src: 'a', toSrc: 'a', handler: 'a' };
    const tB: any = { locName: 'b', option: 'op1', from: { x: 30, z: 0, level: 0 }, to: { x: 30, z: 2, level: 1 }, exact: true, src: 'b', toSrc: 'b', handler: 'b' };
    const bridge: any = { locName: 'c', option: 'op1', from: { x: 10, z: 2, level: 1 }, to: { x: 30, z: 2, level: 1 }, exact: true, src: 'c', toSrc: 'c', handler: 'c' };
    // Via tA + bridge + walk: 10 + 3 + 3 + 20 = 36; via tB direct: 30 + 3 + 20 = 53; blocked wall on level 0 forces detour unless tA+bridge wins.
    const w = createWorld({ transports: [tA, tB, bridge], doors: [], pathLength: flat });
    const r = w.route({ x: 0, z: 0, level: 0 }, { x: 50, z: 2, level: 1 }, acct());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.cost).toBe(36);
});

import { attachLandmarks, buildLowerBoundGraph, solveLowerBounds } from '../src/world/graph';
import { buildLandmarks, landmarkBound, landmarkRange } from '../src/world/landmarks';
import { GOAL_TOL, PORTAL_TOL, TRANSPORT_COST, tileKey } from '../src/world/model';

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
