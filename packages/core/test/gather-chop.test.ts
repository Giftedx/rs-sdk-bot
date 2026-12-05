import { expect, test } from 'bun:test';
import { CHOP_SOURCES, LOGS, USE_SOURCES, chopSplit, gatherPlan } from '../src/gather';

// The three log spawns beside Tree Gnome Village (maps m38_49) and two far ones.
const logSpawns = [{ x: 2464, z: 3191, level: 0 }, { x: 2462, z: 3187, level: 0 }, { x: 2458, z: 3191, level: 0 }, { x: 3089, z: 3265, level: 0 }, { x: 3089, z: 3266, level: 0 }];
const bank = { x: 2615, z: 3332, level: 0 };
const skills = (wc: number) => (name: string) => name === 'Woodcutting' ? wc : 99;

test('six logs from three spawns: three are taken and three chopped with an owned axe', () => {
    const split = chopSplit([{ id: LOGS, count: 6, how: 'spawn' }], bank, [{ id: 1351, count: 1 }], skills(1), () => logSpawns);
    expect(split).toEqual({
        gathers: [{ id: LOGS, count: 3, how: 'spawn' }, { id: LOGS, count: 3, how: 'chop' }],
        tool: { id: 1351, count: 1 },
        chopped: [{ id: LOGS, count: 3 }],
    });
    expect(CHOP_SOURCES[LOGS]!.locs).toContain(1276);
});

test('no axe, or enough spawns, leaves the gathers as they are', () => {
    expect(chopSplit([{ id: LOGS, count: 6, how: 'spawn' }], bank, [{ id: 1265, count: 1 }], skills(1), () => logSpawns)).toBeNull();
    expect(chopSplit([{ id: LOGS, count: 3, how: 'spawn' }], bank, [{ id: 1351, count: 1 }], skills(1), () => logSpawns)).toBeNull();
    expect(chopSplit([{ id: 1925, count: 6, how: 'spawn' }], bank, [{ id: 1351, count: 1 }], skills(1), () => logSpawns)).toBeNull();
});

test('the best owned axe is the tool', () => {
    const split = chopSplit([{ id: LOGS, count: 6, how: 'spawn' }], bank, [{ id: 1351, count: 1 }, { id: 1355, count: 1 }], skills(1), () => logSpawns);
    expect(split?.tool).toEqual({ id: 1355, count: 1 });
});

test('a redberry pie spare is dough and redberries: the burnt pie gives the dish back', () => {
    const palace = { x: 3222, z: 3480, level: 0 };
    const seller = (id: number) => (id === 1933 || id === 1951 ? 280 : Infinity);
    const spawns = (id: number) => (id === 2313 ? [{ x: 3222, z: 3494, level: 0 }, { x: 2820, z: 3455, level: 0 }] : id === 1925 ? [{ x: 3220, z: 3490, level: 0 }, { x: 3221, z: 3491, level: 0 }] : []);
    const plan = gatherPlan([{ id: 2325, count: 1 }], palace, spawns, seller, () => [], 99, 1, () => []);
    expect(plan.gathers).toEqual([
        { id: 1925, count: 2, how: 'spawn' }, { id: 1929, count: 2, how: 'use' }, { id: 1953, count: 2, how: 'combine' }, { id: 2313, count: 1, how: 'spawn' },
        { id: 2315, count: 1, how: 'combine' }, { id: 2321, count: 1, how: 'combine' }, { id: 2325, count: 1, how: 'use' },
    ]);
    expect(plan.still).toEqual([{ id: 1933, count: 2 }, { id: 1951, count: 2 }]);
    expect(USE_SOURCES[2325]!.refill).toEqual({ burnt: 2329, back: 2313, remake: [2315, 2321] });
});
