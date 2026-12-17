import { expect, test } from 'bun:test';
import { canReachLocal, canStepLocal, clientReach, clientStand } from '../src/reach';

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

test('the stand probe refuses a tile with a blocking loc and tiles outside the scene', () => {
    const flags = new Int32Array(104 * 104);
    flags[7 * 104 + 59] = 0x100;   // a blocking loc: the diagonal wall 3107,3159
    const client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: 3100, mapBuildBaseZ: 3100, ensureCollision() {} };
    const stand = clientStand(client, () => ({ x: 3107, z: 3160, level: 0 }))!;
    expect(stand({ x: 3107, z: 3159, level: 0 })).toBe(false);
    expect(stand({ x: 3107, z: 3160, level: 0 })).toBe(true);
    expect(stand({ x: 3300, z: 3160, level: 0 })).toBeNull();
    expect(stand({ x: 3107, z: 3159, level: 1 })).toBeNull();
    expect(clientStand({}, () => null)).toBeNull();
});
