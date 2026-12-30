import { expect, test } from 'bun:test';
import { canReachLocal, canStepLocal, clientBlocked, clientReach, clientSteps } from '../src/reach';

// A 10x10 open scene with a wall on the east side of column x=4 (blocks moves between x=4 and x=5).
const W_E = 0x8, W_W = 0x80, SOLID = 0x200000;
function scene(gapZ: number | null, solid: [number, number][] = []) {
    const f = new Int32Array(104 * 104);
    for (let z = 0; z < 10; z++) if (z !== gapZ) { f[4 * 104 + z]! |= W_E; f[5 * 104 + z]! |= W_W; }
    for (const [x, z] of solid) f[x * 104 + z]! |= SOLID;
    return (lx: number, lz: number) => lx >= 0 && lz >= 0 && lx < 10 && lz < 10 ? f[lx * 104 + lz]! : null;
}

test('a wall stops the search; a gap lets it through', () => {
    expect(canStepLocal(scene(null), 4, 2, 1, 0)).toBe(false);
    expect(canReachLocal(scene(null), { lx: 1, lz: 1 }, { lx: 8, lz: 1 })).toBe(false);
    expect(canReachLocal(scene(7), { lx: 1, lz: 1 }, { lx: 8, lz: 1 })).toBe(true);
});

test('a solid target is reached from a neighbour only with adjacentOk', () => {
    const s = scene(7, [[2, 2]]);
    expect(canReachLocal(s, { lx: 0, lz: 0 }, { lx: 2, lz: 2 })).toBe(false);
    expect(canReachLocal(s, { lx: 0, lz: 0 }, { lx: 2, lz: 2 }, { adjacentOk: true })).toBe(true);
});

test('a step limit counts the steps of the walk, not the tiles that the search looks at', () => {
    // The Observatory start: a table on the goal tile, two steps away on open floor.
    const table = scene(7, [[2, 6]]), from = { lx: 4, lz: 4 }, goal = { lx: 2, lz: 6 };
    expect(canReachLocal(table, from, goal, { adjacentOk: true, maxSteps: 12 })).toBe(true);
    expect(canReachLocal(table, from, goal, { adjacentOk: true, maxSteps: 1 })).toBe(false);
    // The goal behind the wall is 1 tile away and 12 steps through the gap.
    const round = scene(9), near = { lx: 4, lz: 4 }, behind = { lx: 5, lz: 4 };
    expect(canReachLocal(round, near, behind, { maxSteps: 10 })).toBe(false);
    expect(canReachLocal(round, near, behind, { maxSteps: 11 })).toBe(true);
    expect(canReachLocal(round, near, behind, { maxTiles: 20 })).toBe(false);
    expect(canReachLocal(scene(null), near, behind, { maxSteps: 400 })).toBe(false);
});

test('the client probe reads the scene at the build base and refuses tiles outside it', () => {
    const flags = new Int32Array(104 * 104);
    for (let z = 0; z < 104; z++) { flags[4 * 104 + z] = W_E; flags[5 * 104 + z] = W_W; }
    const client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: 3000, mapBuildBaseZ: 3000, ensureCollision() {} };
    const reach = clientReach(client, () => ({ x: 3001, z: 3001, level: 0 }))!;
    expect(reach({ x: 3003, z: 3050, level: 0 })).toBe(true);
    expect(reach({ x: 3008, z: 3001, level: 0 })).toBe(false);
    expect(reach({ x: 3200, z: 3001, level: 0 })).toBeNull();
    expect(reach({ x: 3003, z: 3001, level: 1 })).toBeNull();
    expect(clientReach({}, () => null)).toBeNull();
});

test('the step count of a scene goes round a wall, and names no tile behind a closed one', () => {
    const flags = new Int32Array(104 * 104);
    for (let z = 0; z < 104; z++) if (z !== 9) { flags[4 * 104 + z] = W_E; flags[5 * 104 + z] = W_W; }
    const client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: 3000, mapBuildBaseZ: 3000 }, from = { x: 3004, z: 3004, level: 0 };
    const steps = clientSteps(client, from, 40)!;
    expect([steps(from), steps({ x: 3001, z: 3002 }), steps({ x: 3005, z: 3004 })]).toEqual([0, 3, 11]);
    expect(steps({ x: 3200, z: 3004 })).toBeNull();
    expect(clientSteps(client, from, 5)!({ x: 3005, z: 3004 })).toBeNull();
    expect(clientSteps({}, from, 40)).toBeNull();
});

test('stamp-reused BFS and out-of-scene slow fallback match exact reachability across repeated queries', () => {
    const blocked = scene(null);
    const open = scene(7);
    for (let i = 0; i < 5; i++) {
        expect(canReachLocal(blocked, { lx: 1, lz: 1 }, { lx: 8, lz: 1 })).toBe(false);
        expect(canReachLocal(open, { lx: 1, lz: 1 }, { lx: 8, lz: 1 })).toBe(true);
    }
    const wide = (lx: number, lz: number) => (lx >= -4 && lx <= 108 && lz >= -4 && lz <= 108 ? 0 : null);
    expect(canReachLocal(wide, { lx: -2, lz: 2 }, { lx: 3, lz: 2 })).toBe(true);
    expect(canReachLocal(wide, { lx: 1, lz: 2 }, { lx: -2, lz: 2 })).toBe(true);
    expect(canReachLocal(wide, { lx: 0, lz: 2 }, { lx: 105, lz: 2 }, { maxSteps: 20 })).toBe(false);
});

test('a tile that a loc fills is blocked, a tile behind a wall is not, and a tile outside the scene is unknown', () => {
    const flags = new Int32Array(104 * 104);
    flags[4 * 104 + 2] = W_E;
    flags[5 * 104 + 2] = W_W | 0x100;
    const client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: 3000, mapBuildBaseZ: 3000, ensureCollision() {} };
    const at = (x: number, z: number) => clientBlocked(client, { x, z, level: 0 });
    expect([at(3004, 3002), at(3005, 3002), at(3006, 3002)]).toEqual([false, true, false]);
    expect([at(2999, 3002), at(3104, 3002)]).toEqual([null, null]);
    expect(clientBlocked({}, { x: 3004, z: 3002, level: 0 })).toBeNull();
});
