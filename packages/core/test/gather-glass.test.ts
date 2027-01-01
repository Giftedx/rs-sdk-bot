import { expect, test } from 'bun:test';
import { USE_SOURCES, gatherPlan, openTiles } from '../src/gather';

const GLASS = 1775, SODA_ASH = 1781, SAND = 1783, SEAWEED = 401;
const observatory = { x: 2440, z: 3170, level: 0 };
const entranaWeed = { x: 2810, z: 3387, level: 0 }, karamjaWeed = { x: 2753, z: 3119, level: 0 }, sandSpawn = { x: 2461, z: 3178, level: 0 };
const spawns = (id: number) => id === SEAWEED ? [entranaWeed, karamjaWeed] : id === SAND ? [sandSpawn] : [];

test('a nearby sand pit takes an empty bucket before the glass trip, without relying on the Fremennik furnace', () => {
    const pits = [{ x: 2542, z: 3103, level: 0 }, { x: 2667, z: 3707, level: 0 }];
    for (const pit of pits) {
        const at = { ...pit, x: pit.x + 4 };
        const plan = gatherPlan([{ id: SAND, count: 2 }], at, id => id === 1925 ? [at] : spawns(id));
        expect(plan.gathers).toEqual([{ id: 1925, count: 2, how: 'spawn' }, { id: SAND, count: 2, how: 'use' }]);
        expect(plan.still).toEqual([]);
        expect(USE_SOURCES[SAND]!.tiles).toContainEqual(pit);
    }
    expect(USE_SOURCES[GLASS]!.tiles).not.toContainEqual({ x: 2616, z: 3666, level: 0 });
});

test('a shop bucket does not replace the free sand errand', () => {
    const at = { x: 2546, z: 3103, level: 0 };
    const plan = gatherPlan([{ id: SAND, count: 1 }], at, spawns, id => id === 1925 ? 1 : Infinity);
    expect(plan.gathers).toEqual([{ id: SAND, count: 1, how: 'spawn' }]);
    expect(plan.still).toEqual([]);
});

test('a filled bucket spawn still wins when the nearest empty bucket is farther away', () => {
    const at = { x: 2546, z: 3103, level: 0 };
    for (const buckets of [[], [{ x: 3100, z: 3500, level: 0 }]]) {
        const plan = gatherPlan([{ id: SAND, count: 1 }], at, id => id === 1925 ? buckets : spawns(id));
        expect(plan.gathers).toEqual([{ id: SAND, count: 1, how: 'spawn' }]);
        expect(plan.still).toEqual([]);
    }
});

test('molten glass with no seller: sand and seaweed spawns, soda ash at a range, glass at a furnace', () => {
    const plan = gatherPlan([{ id: GLASS, count: 1 }], observatory, spawns);
    expect(plan.gathers).toEqual([
        { id: SAND, count: 1, how: 'spawn' },
        { id: SEAWEED, count: 1, how: 'spawn' },
        { id: SODA_ASH, count: 1, how: 'use' },
        { id: GLASS, count: 1, how: 'use' },
    ]);
    expect(plan.still).toEqual([]);
    expect(USE_SOURCES[GLASS]!.uses).toEqual([SAND, SODA_ASH]);
});

test('an Entrana tile is never a gather source; Shilo and Entrana furnaces are not listed', () => {
    expect(openTiles([entranaWeed, karamjaWeed])).toEqual([karamjaWeed]);
    const furnaces = USE_SOURCES[GLASS]!.tiles;
    expect(furnaces).not.toContainEqual({ x: 2856, z: 2966, level: 0 });
    expect(furnaces).not.toContainEqual({ x: 2833, z: 3351, level: 0 });
    expect(furnaces).toContainEqual({ x: 2601, z: 3310, level: 0 });
});

test('a bowl of water has no open spawn: the one in the Desert Mining Camp is behind a gate without a route', () => {
    expect(gatherPlan([{ id: 1921, count: 1 }], { x: 3185, z: 3436, level: 0 }, undefined, () => 300)).toMatchObject({ gathers: [], still: [{ id: 1921, count: 1 }] });
});
