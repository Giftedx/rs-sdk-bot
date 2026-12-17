import { expect, test } from 'bun:test';
import { buildLandmarks, createWorld, landmarkBound, landmarkRange, landmarkValue, NO_RANGE, type Account, type StepTest, type Tile } from '../src/world';

// A 40 x 40 map on level 0 with a wall at x = 20 from z = 0 to 35: a walk from one side to the other goes round the
// wall's north end, so the straight-line distance is far below the walk.
const SIDE = 40;
const wall = (x: number, z: number) => x === 20 && z < 36;
const open = (x: number, z: number) => x >= 0 && z >= 0 && x < SIDE && z < SIDE && !wall(x, z);
const can: StepTest = (x, z, dx, dz) => open(x + dx, z + dz);
const box = { level: 0, x0: 0, z0: 0, sx: SIDE, sz: SIDE };

// Reference walk distances from one tile (8-way breadth-first), -1 where it is not reached.
function bfs(sx: number, sz: number): Int32Array {
    const d = new Int32Array(SIDE * SIDE).fill(-1), q: number[] = [sx * SIDE + sz];
    d[sx * SIDE + sz] = 0;
    for (let h = 0; h < q.length; h++) {
        const i = q[h]!, x = (i / SIDE) | 0, z = i % SIDE;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            if ((dx || dz) && can(x, z, dx, dz) && d[(x + dx) * SIDE + z + dz] === -1) {
                d[(x + dx) * SIDE + z + dz] = d[i]! + 1;
                q.push((x + dx) * SIDE + z + dz);
            }
        }
    }
    return d;
}

test('buildLandmarks keeps the walk distance + 1 from each landmark, starting at the seed and then the farthest tile', () => {
    const lm = buildLandmarks(can, box, { x: 2, z: 2, level: 0 }, 3)!;
    expect(lm).not.toBeNull();
    expect(lm.dists.length).toBe(3);
    const ref = bfs(2, 2);
    for (let x = 0; x < SIDE; x++) for (let z = 0; z < SIDE; z++) {
        const want = ref[x * SIDE + z]!;
        expect(landmarkValue(lm, 0, x, z, 0)).toBe(want < 0 ? 0 : want + 1);
    }
    // Every tile the seed reaches is reached: the second landmark is the tile farthest from the seed.
    let far = 0;
    for (const v of ref) if (v > far) far = v;
    const second = lm.dists[1]!;
    const atSecond = [...second.keys()].find(i => second[i] === 1)!;
    expect(ref[((atSecond / lm.sz) | 0) * SIDE + (atSecond % lm.sz)]).toBe(far);
    expect(landmarkValue(lm, 0, 5, 5, 1)).toBe(0);
});

test('the landmark bound never exceeds the walk, and across the wall it is far above the straight line', () => {
    const lm = buildLandmarks(can, box, { x: 2, z: 2, level: 0 })!;
    const count = lm.dists.length;
    const tiles: Tile[] = [];
    for (let x = 0; x < SIDE; x += 3) for (let z = 0; z < SIDE; z += 3) if (open(x, z)) tiles.push({ x, z, level: 0 });
    const point = new Uint16Array(count), lo = new Uint16Array(count), hi = new Uint16Array(count);
    for (const a of tiles) {
        const ref = bfs(a.x, a.z);
        for (let k = 0; k < count; k++) point[k] = landmarkValue(lm, k, a.x, a.z, 0);
        for (const b of tiles) {
            for (const tol of [0, 2]) {
                for (let k = 0; k < count; k++) landmarkRange(lm, k, b, tol, lo, hi, k);
                let walk = Infinity;
                for (let x = b.x - tol; x <= b.x + tol; x++) for (let z = b.z - tol; z <= b.z + tol; z++) {
                    if (open(x, z) && ref[x * SIDE + z]! >= 0) walk = Math.min(walk, ref[x * SIDE + z]!);
                }
                expect(landmarkBound(point, 0, 1, lo, hi, 0, 1, count)).toBeLessThanOrEqual(walk);
            }
        }
    }
    const a = { x: 18, z: 2, level: 0 }, b = { x: 22, z: 2, level: 0 };
    for (let k = 0; k < count; k++) { point[k] = landmarkValue(lm, k, a.x, a.z, 0); landmarkRange(lm, k, b, 0, lo, hi, k); }
    expect(landmarkBound(point, 0, 1, lo, hi, 0, 1, count)).toBeGreaterThan(40);
    expect(bfs(18, 2)[22 * SIDE + 2]).toBe(68);
});

test('buildLandmarks gives null when a flood leaves its box, and a box with no reached tile has no range', () => {
    const leaky: StepTest = (x, z, dx, dz) => !wall(x + dx, z + dz);
    expect(buildLandmarks(leaky, box, { x: 2, z: 2, level: 0 })).toBeNull();
    expect(buildLandmarks(can, box, { x: 50, z: 2, level: 0 })).toBeNull();
    const lm = buildLandmarks(can, box, { x: 2, z: 2, level: 0 })!;
    const lo = new Uint16Array(1), hi = new Uint16Array(1);
    landmarkRange(lm, 0, { x: 20, z: 5, level: 0 }, 0, lo, hi, 0);
    expect(lo[0]).toBe(NO_RANGE);
    landmarkRange(lm, 0, { x: 2, z: 2, level: 1 }, 2, lo, hi, 0);
    expect(lo[0]).toBe(NO_RANGE);
});

// Ladders to level 1 put route nodes on both sides of the wall. The walk measure is the breadth-first walk to the
// nearest tile within `tol`; it counts its calls.
const ladders = [[3, 30], [10, 10], [15, 25], [25, 25], [30, 10], [37, 30], [5, 15], [34, 18]].map(([x, z], i) => ({
    locName: 'ladder', option: 'climb-up', from: { x: x!, z: z!, level: 0 }, to: { x: x!, z: z!, level: 1 }, exact: true, src: `l${i}`, toSrc: `l${i}`, handler: 'h',
}));
function measured(withLandmarks: boolean) {
    let calls = 0;
    const path = ((from: Tile, to: Tile, _blocked: unknown, tol: number) => {
        calls++;
        if (from.level !== to.level) return null;
        if (from.level !== 0) return from.x === to.x && from.z === to.z ? 0 : null;
        const ref = bfs(from.x, from.z);
        let best = Infinity;
        for (let x = to.x - tol; x <= to.x + tol; x++) for (let z = to.z - tol; z <= to.z + tol; z++) {
            if (open(x, z) && ref[x * SIDE + z]! >= 0) best = Math.min(best, ref[x * SIDE + z]!);
        }
        return Number.isFinite(best) ? best : null;
    }) as never as Parameters<typeof createWorld>[0]['pathLength'];
    if (withLandmarks) path.landmarks = () => buildLandmarks(can, box, { x: 2, z: 2, level: 0 });
    const w = createWorld({ transports: ladders, travel: [], doors: [], goalTolerance: 0, pathLength: path, routeCache: false });
    const acct: Account = { skills: {}, varps: {}, items: [] };
    const r = w.route({ x: 18, z: 2, level: 0 }, { x: 22, z: 2, level: 0 }, acct);
    return { r, calls: () => calls };
}

test('a search with landmarks measures fewer walks behind a wall and finds the same route', () => {
    const plain = measured(false), lm = measured(true);
    expect(plain.r.ok && lm.r.ok).toBe(true);
    if (!plain.r.ok || !lm.r.ok) return;
    expect(lm.r.cost).toBe(68);
    expect(lm.r.cost).toBe(plain.r.cost);
    expect(lm.r.legs).toEqual(plain.r.legs);
    expect(lm.calls()).toBeLessThan(plain.calls());
});
