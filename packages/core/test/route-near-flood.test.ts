import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache, type LegCache } from '../src/leg-cache';
import { loadPathfinding } from '../src/pathcache';
import { rsPathLength, type Tile } from '../src/world';

// Walks with a tolerance of 1 or 2 from many starts to goals they cannot stand on (pathfinding.ts NEAR_RINGS):
// findLongPath ends on the nearest tile of the first ring beside the goal that it reaches, and the rings' reverse
// floods give that length for every start. One path measure reads its floods; the other measures with findLongPath
// only (ROUTE_FLOOD=0 while it measures). The leg keys show the same "reached the goal" result: a walk that ends
// beside its goal is saved under its window key.
let dir: string;
const LUMBRIDGE: Tile = { x: 3222, z: 3218, level: 0 };
beforeAll(async () => {
    await loadPathfinding();
    dir = mkdtempSync(join(tmpdir(), 'route-near-flood-'));
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('tolerant walks from many starts to blocked goals read the findLongPath lengths from ring floods', async () => {
    const keyed = (name: string) => {
        const store = legCache(join(dir, `${name}.sqlite`), `route-near-flood-${name}`), keys: string[] = [];
        return { store, keys, legs: { ...store, set: (k: string, v: number | null) => { keys.push(k); store.set(k, v); } } as LegCache };
    };
    const a = keyed('flood'), b = keyed('plain');
    try {
        const near = await rsPathLength({ legs: a.legs }), plain = await rsPathLength({ legs: b.legs });
        const area = near.areaOf!(LUMBRIDGE);
        const open = (x: number, z: number) => { const t = { x, z, level: 0 }; return near.walkable!(t) && near.areaOf!(t) === area; };
        // Blocked tiles with open ground of the same area within 2 tiles.
        const goals: Tile[] = [];
        for (let x = 3120; x <= 3300 && goals.length < 10; x += 7) for (let z = 3130; z <= 3310 && goals.length < 10; z += 5) {
            if (near.walkable!({ x, z, level: 0 })) continue;
            let beside = false;
            for (let dx = -2; dx <= 2 && !beside; dx++) for (let dz = -2; dz <= 2 && !beside; dz++) beside = open(x + dx, z + dz);
            if (beside) goals.push({ x, z, level: 0 });
        }
        expect(goals.length).toBe(10);
        const starts: Tile[] = [];
        for (let x = 3080; x <= 3360 && starts.length < 8; x += 53) for (let z = 3090; z <= 3350 && starts.length < 8; z += 47) {
            if (open(x, z)) starts.push({ x, z, level: 0 });
        }
        expect(starts.length).toBe(8);
        // The starts only: a goal outside the flood targets has no forward flood, so only the ring floods can serve it.
        near.addTargets!(starts);
        const legs: [Tile, Tile, number][] = [];
        for (const tol of [1, 2]) for (const g of goals) for (const st of starts) legs.push([st, g, tol]);
        const saved = process.env.ROUTE_FLOOD;
        process.env.ROUTE_FLOOD = '0';
        let want: (number | null)[];
        try { want = legs.map(([st, g, tol]) => plain(st, g, [], tol)); } finally { if (saved === undefined) delete process.env.ROUTE_FLOOD; else process.env.ROUTE_FLOOD = saved; }
        const floodsBefore = near.floodCount!();
        expect(legs.map(([st, g, tol]) => near(st, g, [], tol))).toEqual(want);
        expect(a.keys).toEqual(b.keys);
        // Each goal: its own flood and up to 5 rings, each built once and read by the later starts.
        const built = near.floodCount!() - floodsBefore;
        console.log(`${legs.length} walks to ${goals.length} blocked goals: ${built} floods, ${want.filter(v => v !== null).length} with a length`);
        expect(built).toBeGreaterThanOrEqual(goals.length);
        expect(built).toBeLessThanOrEqual(goals.length * 6);
        expect(want.filter(v => v !== null).length).toBeGreaterThan(legs.length / 2);
    } finally {
        a.store.close();
        b.store.close();
    }
}, 120_000);
