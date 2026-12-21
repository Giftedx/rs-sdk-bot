import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache, type LegCache } from '../src/leg-cache';
import { loadPathfinding } from '../src/pathcache';
import { loadTransports, rsPathLength, type PathLength, type Tile } from '../src/world';

// Split from route-flood.test.ts so interaction-walk flood verification runs in its own file well under the 12 s CI budget.
let dir: string, stores: LegCache[] = [], flood: PathLength, plain: PathLength;
beforeAll(async () => {
    await loadPathfinding();
    dir = mkdtempSync(join(tmpdir(), 'route-flood-interaction-'));
    stores = ['a', 'b'].map(n => legCache(join(dir, `${n}.sqlite`), `route-flood-interaction-${n}`));
    flood = await rsPathLength({ legs: stores[0] });
    plain = await rsPathLength({ legs: stores[1] });
}, 120_000);
afterAll(() => { for (const s of stores) s.close(); rmSync(dir, { recursive: true, force: true }); });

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
