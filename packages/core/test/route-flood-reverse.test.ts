import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache } from '../src/leg-cache';
import { loadPathfinding } from '../src/pathcache';
import { doorBlock, getKnownDoorFacts, loadTransports, rsPathLength, type Tile } from '../src/world';

// Split from route-flood.test.ts so reverse-flood verification runs in its own file well under the 12 s CI budget.
let dir: string;
beforeAll(async () => {
    await loadPathfinding();
    dir = mkdtempSync(join(tmpdir(), 'route-flood-reverse-'));
}, 120_000);
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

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
