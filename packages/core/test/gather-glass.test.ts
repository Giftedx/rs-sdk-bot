import { expect, test } from 'bun:test';
import { USE_SOURCES, gatherPlan, openTiles } from '../src/gather';

const GLASS = 1775, SODA_ASH = 1781, SAND = 1783, SEAWEED = 401;
const observatory = { x: 2440, z: 3170, level: 0 };
const entranaWeed = { x: 2810, z: 3387, level: 0 }, karamjaWeed = { x: 2753, z: 3119, level: 0 }, sandSpawn = { x: 2461, z: 3178, level: 0 };
const spawns = (id: number) => id === SEAWEED ? [entranaWeed, karamjaWeed] : id === SAND ? [sandSpawn] : [];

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

test('a bowl of water is an empty bowl on a fountain, not the spawn in the desert', () => {
    const plan = gatherPlan([{ id: 1921, count: 1 }], { x: 3185, z: 3436, level: 0 });
    expect(plan.gathers.map(g => [g.id, g.how])).toEqual([[1923, 'spawn'], [1921, 'use']]);
    expect(plan.still).toEqual([]);
});
