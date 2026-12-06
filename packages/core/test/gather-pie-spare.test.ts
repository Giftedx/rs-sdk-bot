import { expect, test } from 'bun:test';
import { USE_SOURCES, gatherPlan } from '../src/gather';

test('a redberry pie has two spares of dough and redberries: the burnt pie gives the dish back', () => {
    const palace = { x: 3222, z: 3480, level: 0 };
    const seller = (id: number) => (id === 1933 || id === 1951 ? 280 : Infinity);
    const spawns = (id: number) => (id === 2313 ? [{ x: 3222, z: 3494, level: 0 }, { x: 2820, z: 3455, level: 0 }] : id === 1925 ? [{ x: 3220, z: 3490, level: 0 }, { x: 3221, z: 3491, level: 0 }] : []);
    const plan = gatherPlan([{ id: 2325, count: 1 }], palace, spawns, seller, () => [], 99, 1, () => []);
    expect(plan.gathers).toEqual([
        { id: 1925, count: 3, how: 'spawn' }, { id: 1929, count: 3, how: 'use' }, { id: 1953, count: 3, how: 'combine' }, { id: 2313, count: 1, how: 'spawn' },
        { id: 2315, count: 1, how: 'combine' }, { id: 2321, count: 1, how: 'combine' }, { id: 2325, count: 1, how: 'use' },
    ]);
    expect(plan.still).toEqual([{ id: 1933, count: 3 }, { id: 1951, count: 3 }]);
    expect(USE_SOURCES[2325]!.refill).toEqual({ burnt: 2329, back: 2313, remake: [2315, 2321] });
});
