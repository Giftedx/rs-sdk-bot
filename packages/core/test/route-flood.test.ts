import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache, type LegCache } from '../src/leg-cache';
import { loadPathfinding } from '../src/pathcache';
import { withDanger } from '../src/danger';
import { withDoorPolicy } from '../src/door-policy';
import { createWorld, doorBlock, getKnownDoorFacts, loadTransports, rsPathLength, type PathLength, type Tile } from '../src/world';
import { canTravelDirect, DIRECT_COLLISION_MASKS, fillCollisionBox, resolveDirectCollisionGrid } from '../src/wasm-grid';

// Two path measures with empty leg stores: one measures with its flood (pathfinding.ts floodLength), one with
// findLongPath only (ROUTE_FLOOD=0 while it measures).
let dir: string, stores: LegCache[] = [], flood: PathLength, plain: PathLength;
const LUMBRIDGE: Tile = { x: 3222, z: 3218, level: 0 };
beforeAll(async () => {
    await loadPathfinding();
    dir = mkdtempSync(join(tmpdir(), 'route-flood-'));
    stores = ['a', 'b'].map(n => legCache(join(dir, `${n}.sqlite`), `route-flood-test-${n}`));
    flood = await rsPathLength({ legs: stores[0] });
    plain = await rsPathLength({ legs: stores[1] });
}, 120_000);
afterAll(() => { for (const s of stores) s.close(); rmSync(dir, { recursive: true, force: true }); });

test('walks from one start read from its flood have the findLongPath lengths and cost less', () => {
    // Walkable tiles 60 to 300 tiles from Lumbridge, in the same map area: the route graph tiles of this test.
    const targets: Tile[] = [], area = flood.areaOf!(LUMBRIDGE);
    for (let x = LUMBRIDGE.x - 300; x <= LUMBRIDGE.x + 300 && targets.length < 120; x += 23) for (let z = LUMBRIDGE.z - 300; z <= LUMBRIDGE.z + 300 && targets.length < 120; z += 29) {
        const t = { x, z, level: 0 }, c = Math.max(Math.abs(x - LUMBRIDGE.x), Math.abs(z - LUMBRIDGE.z));
        if (c >= 60 && flood.walkable!(t) && flood.areaOf!(t) === area) targets.push(t);
    }
    expect(targets.length).toBeGreaterThan(60);
    flood.addTargets!([LUMBRIDGE, ...targets]);
    // findLongPath first: its walks load the collision zones of the box, which the flood then finds loaded.
    const saved = process.env.ROUTE_FLOOD;
    process.env.ROUTE_FLOOD = '0';
    let pathMs: number, withPath: (number | null)[];
    try { const t1 = performance.now(); withPath = targets.map(t => plain(LUMBRIDGE, t, [], 0)); pathMs = performance.now() - t1; }
    finally { if (saved === undefined) delete process.env.ROUTE_FLOOD; else process.env.ROUTE_FLOOD = saved; }
    const t0 = performance.now(), withFlood = targets.map(t => flood(LUMBRIDGE, t, [], 0));
    const floodMs = performance.now() - t0;
    console.log(`${targets.length} walks: flood ${Math.round(floodMs)} ms, findLongPath ${Math.round(pathMs)} ms, ${withPath.filter(v => v !== null).length} with a path`);
    expect(withFlood).toEqual(withPath);
    expect(floodMs).toBeLessThan(pathMs);
}, 120_000);

// A walk with a tolerance of 1: findLongPath walks to the goal itself when it reaches it (its moveNear picks a near
// tile only when the goal is out of reach), so the flood's distance to the goal is the findLongPath length. A goal the
// flood does not reach (a blocked tile beside open ground here) goes to findLongPath, which ends beside it.
test('tolerant walks, to open and to blocked goals, have the findLongPath lengths', () => {
    const goals: Tile[] = [];
    for (let x = LUMBRIDGE.x - 200; x <= LUMBRIDGE.x + 200 && goals.length < 80; x += 17) for (let z = LUMBRIDGE.z - 200; z <= LUMBRIDGE.z + 200 && goals.length < 80; z += 19) {
        const t = { x, z, level: 0 }, beside = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => flood.walkable!({ x: x + dx!, z: z + dz!, level: 0 }));
        if (flood.walkable!(t) || beside) goals.push(t);
    }
    expect(goals.filter(t => !flood.walkable!(t)).length).toBeGreaterThan(5);
    // A start with no flood yet, so its flood holds these goals.
    const START: Tile = { x: 3226, z: 3219, level: 0 }, floodsBefore = flood.floodCount!();
    flood.addTargets!(goals);
    const saved = process.env.ROUTE_FLOOD;
    process.env.ROUTE_FLOOD = '0';
    let withPath: (number | null)[];
    try { withPath = goals.map(t => plain(START, t, [], 1)); } finally { if (saved === undefined) delete process.env.ROUTE_FLOOD; else process.env.ROUTE_FLOOD = saved; }
    expect(goals.map(t => flood(START, t, [], 1))).toEqual(withPath);
    expect(flood.floodCount!()).toBeGreaterThan(floodsBefore);
}, 120_000);

const require = createRequire(import.meta.url);
function collisionGrid() {
    // Trigger grid zone loading via plain path query, then inspect rsmod-pathfinder grid directly.
    plain(LUMBRIDGE, { x: 3212, z: 3428, level: 0 }, [], 0);
    return require('../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') as {
        CollisionType: { NORMAL: number };
        canTravel(level: number, x: number, z: number, dx: number, dz: number, size: number, extraFlag: number, type: number): boolean;
        changeFloor(x: number, z: number, level: number, add: boolean): void;
        isFlagged(x: number, z: number, level: number, mask: number): boolean;
        isZoneAllocated(x: number, z: number, level: number): boolean;
        set(x: number, z: number, level: number, flag: number): void;
    };
}

test('wasm-grid matches grid.canTravel across >= 50,000 tile-directions including upper levels and box boundaries', () => {
    const grid = collisionGrid();
    const direct = resolveDirectCollisionGrid(grid);
    expect(direct).not.toBeNull();
    const norm = grid.CollisionType.NORMAL;

    // Warm upper-level zones in Lumbridge castle and Varrock palace too.
    plain({ x: 3209, z: 3218, level: 1 }, { x: 3205, z: 3209, level: 1 }, [], 0);
    plain({ x: 3209, z: 3218, level: 2 }, { x: 3205, z: 3209, level: 2 }, [], 0);
    plain({ x: 3212, z: 3473, level: 1 }, { x: 3219, z: 3476, level: 1 }, [], 0);

    const patches: [number, number, number, number][] = [
        [0, 3200, 3200, 18], // Lumbridge ground
        [0, 3200, 3420, 18], // Varrock ground
        [0, 2955, 3370, 16], // Falador ground
        [0, 2652, 3295, 16], // Ardougne ground
        [0, 3095, 3240, 14], // Draynor ground
        [1, 3200, 3204, 10], // Lumbridge level 1
        [2, 3200, 3204, 10], // Lumbridge level 2
        [1, 3204, 3466, 10], // Varrock palace level 1
        [0, 100, 100, 6],    // Unallocated sparse zone
    ];

    let checked = 0;
    let mismatches = 0;
    for (const [lvl, x0, z0, r] of patches) {
        for (let x = x0 - r; x <= x0 + r; x++) {
            for (let z = z0 - r; z <= z0 + r; z++) {
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dz = -1; dz <= 1; dz++) {
                        if (!dx && !dz) continue;
                        checked++;
                        const got = canTravelDirect(direct!, lvl, x, z, dx, dz);
                        const exp = grid.canTravel(lvl, x, z, dx, dz, 1, 0, norm);
                        if (got !== exp) mismatches++;
                    }
                }
            }
        }
    }
    expect(checked).toBeGreaterThanOrEqual(50_000);
    expect(mismatches).toBe(0);

    // Boundary check: verify padded fillCollisionBox masks match grid.canTravel along all 4 perimeter edges.
    const boxR = 40, innerSide = 2 * boxR + 1, padSide = innerSide + 2;
    const bx0 = LUMBRIDGE.x - boxR, bz0 = LUMBRIDGE.z - boxR;
    const fBuf = new Int32Array(padSide * padSide);
    fillCollisionBox(direct!, 0, bx0 - 1, bz0 - 1, padSide, fBuf);
    const { BLOCK_WEST, BLOCK_EAST, BLOCK_SOUTH, BLOCK_NORTH, BLOCK_SOUTH_WEST, BLOCK_SOUTH_EAST, BLOCK_NORTH_WEST, BLOCK_NORTH_EAST } = DIRECT_COLLISION_MASKS;
    const checkBoxStep = (rx: number, rz: number, dx: number, dz: number): boolean => {
        const fIdx = (rx + 1) * padSide + (rz + 1);
        const wOk = (fBuf[fIdx - padSide]! & BLOCK_WEST) === 0;
        const eOk = (fBuf[fIdx + padSide]! & BLOCK_EAST) === 0;
        const sOk = (fBuf[fIdx - 1]! & BLOCK_SOUTH) === 0;
        const nOk = (fBuf[fIdx + 1]! & BLOCK_NORTH) === 0;
        if (dx === -1 && dz === 0) return wOk;
        if (dx === 1 && dz === 0) return eOk;
        if (dx === 0 && dz === -1) return sOk;
        if (dx === 0 && dz === 1) return nOk;
        if (dx === -1 && dz === -1) return wOk && sOk && (fBuf[fIdx - padSide - 1]! & BLOCK_SOUTH_WEST) === 0;
        if (dx === 1 && dz === -1) return eOk && sOk && (fBuf[fIdx + padSide - 1]! & BLOCK_SOUTH_EAST) === 0;
        if (dx === -1 && dz === 1) return wOk && nOk && (fBuf[fIdx - padSide + 1]! & BLOCK_NORTH_WEST) === 0;
        return eOk && nOk && (fBuf[fIdx + padSide + 1]! & BLOCK_NORTH_EAST) === 0;
    };
    let edgeChecks = 0, edgeMismatches = 0;
    for (let rx = 0; rx < innerSide; rx++) {
        for (let rz = 0; rz < innerSide; rz++) {
            if (rx !== 0 && rx !== innerSide - 1 && rz !== 0 && rz !== innerSide - 1) continue;
            for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                if (!dx && !dz) continue;
                edgeChecks++;
                if (checkBoxStep(rx, rz, dx, dz) !== grid.canTravel(0, bx0 + rx, bz0 + rz, dx, dz, 1, 0, norm)) {
                    edgeMismatches++;
                }
            }
        }
    }
    expect(edgeChecks).toBeGreaterThan(2500);
    expect(edgeMismatches).toBe(0);
});

test('resolveDirectCollisionGrid falls back cleanly on mock grids and tracks live collision mutations', () => {
    expect(resolveDirectCollisionGrid(null)).toBeNull();
    expect(resolveDirectCollisionGrid({})).toBeNull();
    expect(resolveDirectCollisionGrid({ canTravel() { return true; } })).toBeNull();

    const grid = collisionGrid();
    const direct = resolveDirectCollisionGrid(grid);
    expect(direct).not.toBeNull();

    const startOpen: Tile = { x: 3223, z: 3219, level: 0 };
    const startClosed: Tile = { x: 3224, z: 3219, level: 0 };
    const mid: Tile = { x: 3228, z: 3219, level: 0 };
    const probe: Tile = { x: 3233, z: 3219, level: 0 };
    const ring: [number, number][] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) ring.push([probe.x + dx, probe.z + dz]);

    expect(canTravelDirect(direct!, 0, probe.x - 1, probe.z, 1, 0)).toBe(true);
    flood.addTargets!([startOpen, startClosed, mid, probe]);
    // Trigger flood cache build for startOpen before mutation.
    expect(flood(startOpen, mid, [], 0)).not.toBeNull();
    expect(flood(startOpen, probe, [], 0)).not.toBeNull();

    for (const [rx, rz] of ring) grid.changeFloor(rx, rz, 0, true);
    try {
        // Direct WASM read immediately observes blocked tiles without restart.
        expect(canTravelDirect(direct!, 0, probe.x - 1, probe.z, 1, 0)).toBe(false);
        // Distinct start builds a fresh flood while ring is closed and observes impassable target.
        expect(flood(startClosed, mid, [], 0)).not.toBeNull();
        expect(flood(startClosed, probe, [], 0)).toBeNull();
        expect(flood(startClosed, probe, [], 0)).toBeNull();
    } finally {
        for (const [rx, rz] of ring) grid.changeFloor(rx, rz, 0, false);
    }
    expect(canTravelDirect(direct!, 0, probe.x - 1, probe.z, 1, 0)).toBe(true);
    expect(flood(startOpen, probe, [], 0)).not.toBeNull();
});

test('interaction walks served by floodInteractionLength match findLongPath across real transports', () => {
    const transports = loadTransports();
    const hubs: Tile[] = [
        { x: 3221, z: 3218, level: 0 }, // near Lumbridge
        { x: 3254, z: 3421, level: 0 }, // near Varrock
    ];
    const perim: Tile[] = [...hubs];
    const cases: { hub: Tile; to: Tile; q: NonNullable<typeof transports[number]['interaction']> }[] = [];
    for (const hub of hubs) {
        const near = transports.filter(t =>
            !t.entry && t.interaction && t.from.level === 0
            && Math.max(Math.abs(t.from.x - hub.x), Math.abs(t.from.z - hub.z)) <= 320,
        );
        for (const t of near) {
            const q = t.interaction!;
            const span = Math.max(q.width, q.height);
            if (span < 1 || span > 8) continue;
            if (Math.max(Math.abs(t.from.x - hub.x), Math.abs(t.from.z - hub.z)) + span + 1 > 340) continue;
            for (let dx = -1; dx <= span; dx++) {
                for (let dz = -1; dz <= span; dz++) {
                    perim.push({ level: 0, x: t.from.x + dx, z: t.from.z + dz });
                }
            }
            cases.push({ hub, to: t.from, q });
        }
    }
    expect(cases.length).toBeGreaterThan(20);
    flood.addTargets!(perim);

    // Warm each hub with 2 interaction queries so its Flood is built before measuring the batch.
    for (const hub of hubs) {
        const pair = cases.filter(c => c.hub === hub).slice(0, 2);
        for (const c of pair) flood(c.hub, c.to, [], 0, c.q);
    }
    const floodsBefore = flood.floodCount!();
    const saved = process.env.ROUTE_FLOOD;
    process.env.ROUTE_FLOOD = '0';
    let expected: (number | null)[];
    try {
        expected = cases.map(c => plain(c.hub, c.to, [], 0, c.q));
    } finally {
        if (saved === undefined) delete process.env.ROUTE_FLOOD;
        else process.env.ROUTE_FLOOD = saved;
    }

    // Use fresh PathLength with empty legCache + pre-warmed hub floods via second-pass queries on same targets.
    const got = cases.map(c => flood(c.hub, c.to, [], 0, c.q));
    expect(got).toEqual(expected);
    expect(expected.some(v => v === null)).toBe(true);
    expect(expected.some(v => v !== null && v > 0)).toBe(true);
    expect(flood.floodCount!()).toBeGreaterThanOrEqual(floodsBefore);
}, 120_000);

test('reverse floods match findLongPath across 100+ starts on plain, interaction, and asymmetric one-way door walks', async () => {
    const revStore = legCache(join(dir, 'rev.sqlite'), 'route-flood-rev');
    const revPlainStore = legCache(join(dir, 'rev-plain.sqlite'), 'route-flood-rev-plain');
    try {
        const revFlood = await rsPathLength({ legs: revStore });
        const revPlain = await rsPathLength({ legs: revPlainStore });
        const GOAL: Tile = { x: 3185, z: 3440, level: 0 }; // Varrock West Bank
        const starts: Tile[] = [];
        for (let x = GOAL.x - 320; x <= GOAL.x + 320 && starts.length < 115; x += 27) {
            for (let z = GOAL.z - 320; z <= GOAL.z + 320 && starts.length < 115; z += 31) {
                const t = { x, z, level: 0 };
                if ((x !== GOAL.x || z !== GOAL.z) && revFlood.walkable!(t)) starts.push(t);
            }
        }
        expect(starts.length).toBeGreaterThanOrEqual(105);

        const transports = loadTransports();
        const bankStair = transports.find(t =>
            !t.entry && t.interaction && t.from.level === 0
            && Math.max(Math.abs(t.from.x - GOAL.x), Math.abs(t.from.z - GOAL.z)) <= 60,
        )!;
        expect(bankStair).toBeDefined();

        const oneWayDoors = getKnownDoorFacts().filter(d => d.level === 0 && d.need?.whenAxis !== undefined);
        expect(oneWayDoors.length).toBeGreaterThan(0);
        const asymmetricBlocked = oneWayDoors.map(doorBlock);
        const firstDoor = oneWayDoors[0]!;
        const doorCenter: Tile = { x: firstDoor.x, z: firstDoor.z, level: 0 };
        const asymStarts: Tile[] = [];
        for (let dx = -24; dx <= 24 && asymStarts.length < 105; dx += 3) {
            for (let dz = -24; dz <= 24 && asymStarts.length < 105; dz += 3) {
                const t = { x: doorCenter.x + dx, z: doorCenter.z + dz, level: 0 };
                if (revFlood.walkable!(t)) asymStarts.push(t);
            }
        }
        expect(asymStarts.length).toBeGreaterThanOrEqual(40);
        // Find a walkable tile adjacent to the one-way door as target, so entering vs exiting tests asymmetry.
        let asymGoal: Tile | undefined;
        for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const cand = { x: doorCenter.x + dx, z: doorCenter.z + dz, level: 0 };
            if (revFlood.walkable!(cand)) { asymGoal = cand; break; }
        }
        expect(asymGoal).toBeDefined();

        revFlood.addTargets!([GOAL, bankStair.from, asymGoal!, ...starts, ...asymStarts]);

        const saved = process.env.ROUTE_FLOOD;
        process.env.ROUTE_FLOOD = '0';
        let expPlain: (number | null)[];
        let expInter: (number | null)[];
        let expAsym: (number | null)[];
        try {
            expPlain = starts.map(s => revPlain(s, GOAL, [], 0));
            expInter = starts.map(s => revPlain(s, bankStair.from, [], 0, bankStair.interaction));
            expAsym = asymStarts.map(s => revPlain(s, asymGoal!, asymmetricBlocked, 0));
        } finally {
            if (saved === undefined) delete process.env.ROUTE_FLOOD;
            else process.env.ROUTE_FLOOD = saved;
        }

        const floodsStart = revFlood.floodCount!();
        // Each unique start is queried once per goal -> revFloods serves >= 100 walks after FLOOD_AFTER=2 misses.
        const gotPlain = starts.map(s => revFlood(s, GOAL, [], 0));
        const gotInter = starts.map(s => revFlood(s, bankStair.from, [], 0, bankStair.interaction));
        const gotAsym = asymStarts.map(s => revFlood(s, asymGoal!, asymmetricBlocked, 0));

        expect(gotPlain).toEqual(expPlain);
        expect(gotInter).toEqual(expInter);
        expect(gotAsym).toEqual(expAsym);
        expect(revFlood.floodCount!() - floodsStart).toBe(3);
    } finally {
        revStore.close();
        revPlainStore.close();
    }
}, 120_000);

test('flood cache reuses identical content scopes across fresh blocked/DangerScope objects and isolates differing/anonymous scopes', async () => {
    const grid = collisionGrid();
    const storeA = legCache(join(dir, 'scope-reuse.sqlite'), 'route-flood-scope-reuse');
    const storeB = legCache(join(dir, 'scope-reuse-plain.sqlite'), 'route-flood-scope-reuse-plain');
    try {
        const pl = await rsPathLength({ legs: storeA, scopeLabelDir: null });
        const plPlain = await rsPathLength({ legs: storeB, scopeLabelDir: null });
        const start: Tile = { x: 3222, z: 3218, level: 0 };
        const targets: Tile[] = [
            { x: 3226, z: 3218, level: 0 },
            { x: 3230, z: 3218, level: 0 },
            { x: 3234, z: 3218, level: 0 },
            { x: 3238, z: 3218, level: 0 },
        ];
        pl.addTargets!([start, ...targets]);

        const doors = getKnownDoorFacts().filter(d => d.level === 0 && d.need?.whenAxis !== undefined).slice(0, 5);
        const blocked1 = doors.map(doorBlock);
        const blocked2 = doors.map(doorBlock); // distinct Array reference with identical contents

        const f0 = pl.floodCount!();
        // Search 1: builds 1 forward flood for `start` under fresh `blocked1` + fresh `DangerScope(key='none')`.
        withDanger(grid, [], [], () => {
            expect(pl(start, targets[0]!, blocked1, 0)).not.toBeNull();
            expect(pl(start, targets[1]!, blocked1, 0)).not.toBeNull();
        }, 'none');
        expect(pl.floodCount!() - f0).toBe(1);

        // Search 2: distinct `blocked2` array + distinct `DangerScope(key='none')` + distinct target -> must reuse the cached flood (0 new floods).
        const f1 = pl.floodCount!();
        withDanger(grid, [], [], () => {
            expect(pl(start, targets[2]!, blocked2, 0)).not.toBeNull();
            expect(pl(start, targets[3]!, blocked2, 0)).not.toBeNull();
        }, 'none');
        expect(pl.floodCount!()).toBe(f1);

        // Anonymous withDanger (default key='?') must never alias across distinct blocked tile sets.
        const probe: Tile = { x: 3222, z: 3230, level: 0 };
        const ring: Tile[] = [];
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            if (dx || dz) ring.push({ x: probe.x + dx, z: probe.z + dz, level: 0 });
        }
        pl.addTargets!([probe]);
        const openAnon = withDanger(grid, [], [], () => pl(start, probe, [], 0));
        expect(openAnon).not.toBeNull();
        const closedAnon = withDanger(grid, ring, [], () => pl(start, probe, [], 0));
        expect(closedAnon).toBeNull();

        // Named scope with differing `kept` tiles must never alias: enclosing `probe` vs keeping an entry tile open.
        const keepEntry: Tile = { x: probe.x, z: probe.z - 1, level: 0 };
        const closedNamed = withDanger(grid, ring, [], () => pl(start, probe, [], 0), 'ring-test');
        const openNamed = withDanger(grid, ring, [keepEntry], () => pl(start, probe, [], 0), 'ring-test');
        expect(closedNamed).toBeNull();
        expect(openNamed).not.toBeNull();

        // Complete reverse flood bounding-box exclusion: once `probe` is enclosed in a named scope and reverse-flooded,
        // a brand-new dynamic start outside the box returns null with 0 new floods even when `startTid >= rf.targets`.
        const sA: Tile = { x: 3218, z: 3218, level: 0 };
        const sB: Tile = { x: 3219, z: 3218, level: 0 };
        const sDyn: Tile = { x: 3215, z: 3218, level: 0 };
        pl.addTargets!([sA, sB]);
        withDanger(grid, ring, [], () => {
            expect(pl(sA, probe, [], 0)).toBeNull();
            expect(pl(sB, probe, [], 0)).toBeNull();
        }, 'ring-bbox-test');
        // Register sDyn AFTER the complete reverse flood of `probe` was built (`startTid >= rf.targets`).
        pl.addTargets!([sDyn]);
        const fBeforeDyn = pl.floodCount!();
        const saved = process.env.ROUTE_FLOOD;
        process.env.ROUTE_FLOOD = '0';
        let expectedDyn: number | null;
        try { expectedDyn = withDanger(grid, ring, [], () => plPlain(sDyn, probe, [], 0), 'ring-bbox-test'); }
        finally { if (saved === undefined) delete process.env.ROUTE_FLOOD; else process.env.ROUTE_FLOOD = saved; }
        const gotDyn = withDanger(grid, ring, [], () => pl(sDyn, probe, [], 0), 'ring-bbox-test');
        expect(gotDyn).toBeNull();
        expect(gotDyn).toEqual(expectedDyn);
        expect(pl.floodCount!()).toBe(fBeforeDyn);
    } finally {
        storeA.close();
        storeB.close();
    }
}, 120_000);

test('withDoorPolicy direct WASM flag read preserves exact 32-bit collision flags on real rsmod grid', () => {
    const grid = collisionGrid() as any;
    const direct = resolveDirectCollisionGrid(grid);
    expect(direct).not.toBeNull();
    const pf = require('../../../vendor/rs-sdk/sdk/pathfinding.ts');
    pf.initPathfinding();
    const sampleDoors = getKnownDoorFacts()
        .filter(d => d.level === 0)
        .slice(0, 30)
        .map(d => {
            const b = doorBlock(d);
            return b.whenAxis === undefined ? { ...b, ...pf.getDoorAt(b.level, b.x, b.z) } : b;
        });
    const readSlow = (x: number, z: number, l: number) => {
        let mask = 0;
        for (let bit = 0; bit < 32; bit++) if (grid.isFlagged(x, z, l, 1 << bit)) mask |= 1 << bit;
        return mask;
    };
    const tiles: [number, number, number][] = [];
    for (const d of sampleDoors) {
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const x = d.x + dx, z = d.z + dz;
            if (grid.isZoneAllocated(x, z, d.level)) tiles.push([x, z, d.level]);
        }
    }
    const before = tiles.map(([x, z, l]) => readSlow(x, z, l));
    let changedInside = 0;
    withDoorPolicy(grid, sampleDoors, () => {
        for (let i = 0; i < tiles.length; i++) {
            const [x, z, l] = tiles[i]!;
            if (readSlow(x, z, l) !== before[i]) changedInside++;
        }
    });
    expect(changedInside).toBeGreaterThan(0);
    const after = tiles.map(([x, z, l]) => readSlow(x, z, l));
    expect(after).toEqual(before);
});

test('measurePrecheckedOrBound defers and prunes suboptimal detours in routeOnGraph while settling winning refined legs exactly', () => {
    const start: Tile = { x: 0, z: 0, level: 0 };
    const mid: Tile = { x: 20, z: 0, level: 0 };
    const goal: Tile = { x: 40, z: 0, level: 0 };
    const viaMid: Tile = { x: 20, z: 20, level: 0 };
    const mkWorld = (detourExact: number, detourBound: number, altCost: number) => {
        const exactCalls: string[] = [];
        const boundCalls: string[] = [];
        const edgeCost = (a: Tile, b: Tile): number | null => {
            if (a.x === start.x && b.x === mid.x && b.z === mid.z) return detourExact;
            if (a.x === mid.x && a.z === mid.z && b.x === goal.x) return 10;
            if (a.x === start.x && b.x === viaMid.x && b.z === viaMid.z) return altCost;
            if (a.x === viaMid.x && a.z === viaMid.z && b.x === goal.x) return 10;
            return null;
        };
        const pl: PathLength = (a, b) => {
            exactCalls.push(`${a.x},${a.z}->${b.x},${b.z}`);
            return edgeCost(a, b);
        };
        pl.areaOf = () => 1;
        pl.walkable = () => true;
        pl.measurePrechecked = (a, b) => {
            exactCalls.push(`${a.x},${a.z}->${b.x},${b.z}`);
            return edgeCost(a, b);
        };
        pl.measurePrecheckedOrBound = (a, b) => {
            const k = `${a.x},${a.z}->${b.x},${b.z}`;
            boundCalls.push(k);
            if (a.x === start.x && b.x === mid.x && b.z === mid.z) return { minCost: detourBound };
            return edgeCost(a, b);
        };
        const transports = [
            { locName: 'a', option: 'Go', from: mid, to: mid, exact: true },
            { locName: 'b', option: 'Go', from: viaMid, to: viaMid, exact: true },
        ] as any;
        const w = createWorld({ transports, doors: [], travel: [], pathLength: pl });
        return { w, exactCalls, boundCalls };
    };
    const acct = { skills: {}, varps: {}, items: [] };
    // Case 1: detour bound (100) exceeds cheaper alternative (50 + 10 = 60) -> exact fallback is never invoked on start->mid.
    const pruned = mkWorld(140, 100, 50);
    const r1 = pruned.w.route(start, goal, acct);
    expect(r1.ok && r1.cost).toBe(60);
    expect(pruned.boundCalls).toContain('0,0->20,0');
    expect(pruned.exactCalls).not.toContain('0,0->20,0');

    // Case 2: detour bound (45) and exact cost (55) still beat alternative (80 + 10 = 90) -> refined leg settles via exact measurement.
    const refined = mkWorld(55, 45, 80);
    const r2 = refined.w.route(start, goal, acct);
    expect(r2.ok && r2.cost).toBe(65);
    expect(refined.exactCalls).toContain('0,0->20,0');
});

test('rsPathLength measurePrecheckedOrBound returns admissible flood boxBound without polluting legCache', async () => {
    const store = legCache(join(dir, 'bound-check.sqlite'), 'route-flood-bound-check');
    let sets = 0;
    const counted: LegCache = { ...store, set: (k, v) => { sets++; store.set(k, v); } };
    try {
        const pl = await rsPathLength({ legs: counted, scopeLabelDir: null });
        const from: Tile = { x: 2946, z: 3378, level: 0 };
        const near1: Tile = { x: 2950, z: 3378, level: 0 };
        const near2: Tile = { x: 2954, z: 3378, level: 0 };
        const farDetour: Tile = { x: 2683, z: 3271, level: 0 };
        pl.addTargets!([from, near1, near2, farDetour]);
        const weak = { combatLevel: 15, skills: { hitpoints: 18, prayer: 1 }, varps: {}, items: [] };
        pl.withDanger!(weak, from, farDetour, () => {
            // Two short legs trigger and cache forward flood from `from`.
            expect(pl.measurePrechecked!(from, near1, [], 0)).not.toBeNull();
            expect(pl.measurePrechecked!(from, near2, [], 0)).not.toBeNull();
            const setsBefore = sets;
            const boundRes = pl.measurePrecheckedOrBound!(from, farDetour, [], 0);
            expect(typeof boundRes).toBe('object');
            expect(boundRes).not.toBeNull();
            const minCost = (boundRes as { minCost: number }).minCost;
            const expectedBoxBound = 2 * (420 + 1) - Math.max(Math.abs(from.x - farDetour.x), Math.abs(from.z - farDetour.z));
            expect(minCost).toBe(expectedBoxBound);
            // Deferred lower bound must not write to legCache.
            expect(sets).toBe(setsBefore);
            // Admissibility: exact length is either null or >= minCost.
            const exact = pl.measurePrechecked!(from, farDetour, [], 0);
            if (exact !== null) expect(exact).toBeGreaterThanOrEqual(minCost);
        });
    } finally {
        store.close();
    }
}, 120_000);
