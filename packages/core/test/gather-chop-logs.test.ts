import { describe, expect, test } from 'bun:test';
import { LOGS, gatherPlan, gatherTourTiles } from '../src/gather';

const BRONZE_AXE = 1351;
const ARDY_SOUTH_BANK = { x: 2655, z: 3283, level: 0 };
const TGV_START = { x: 2505, z: 3191, level: 0 };
const TGV_LOG_SPAWNS = [
    { x: 2464, z: 3191, level: 0 },
    { x: 2462, z: 3187, level: 0 },
    { x: 2458, z: 3191, level: 0 },
];

describe('gatherPlan normal log chopping (Tree Gnome Village)', () => {
    test('multi-log gather (6 logs from Ardougne South Bank) chops nearby normal trees instead of sparse distant spawns', () => {
        const p = gatherPlan([{ id: LOGS, count: 6 }], ARDY_SOUTH_BANK, (id) => (id === LOGS ? TGV_LOG_SPAWNS : []));
        expect(p.gathers).toEqual([{ id: LOGS, count: 6, how: 'chop' }]);
        expect(p.tools).toEqual([{ id: BRONZE_AXE, count: 1 }]);
        expect(p.still).toEqual([]);
    });

    test('1-2 log gathers keep ground spawns so tight 28-slot quest packs (eadgar, hero) carry no extra axe', () => {
        for (const count of [1, 2]) {
            const p = gatherPlan([{ id: LOGS, count }], ARDY_SOUTH_BANK, (id) => (id === LOGS ? TGV_LOG_SPAWNS : []));
            expect(p.gathers).toEqual([{ id: LOGS, count, how: 'spawn' }]);
            expect(p.tools).toEqual([]);
        }
    });

    test('multi-log gather standing right at enough spawns still uses spawns over farther trees', () => {
        const atSpawns = { x: 2464, z: 3191, level: 0 };
        const p = gatherPlan([{ id: LOGS, count: 3 }], atSpawns, (id) => (id === LOGS ? TGV_LOG_SPAWNS : []));
        expect(p.gathers).toEqual([{ id: LOGS, count: 3, how: 'spawn' }]);
        expect(p.tools).toEqual([]);
    });

    test('multi-log gather on upper level with no ground-floor trees falls back safely without NaN', () => {
        const upstairs = { x: 2655, z: 3283, level: 1 };
        const upperSpawns = [{ x: 2656, z: 3283, level: 1 }];
        const p = gatherPlan([{ id: LOGS, count: 6 }], upstairs, (id) => (id === LOGS ? upperSpawns : []));
        expect(p.gathers).toEqual([{ id: LOGS, count: 6, how: 'spawn' }]);
        expect(p.tools).toEqual([]);
    });

    test('normal log chop tour from Ardougne South Bank to Tree Gnome Village finds on-route groves', () => {
        const tiles = gatherTourTiles({ id: LOGS, count: 6, how: 'chop' }, [ARDY_SOUTH_BANK, TGV_START]);
        expect(tiles).not.toBeNull();
        expect(tiles!.some((t) => t.x === 2594 && t.z === 3224 && t.level === 0)).toBe(true);
        expect(tiles!.some((t) => t.x === 2629 && t.z === 3257 && t.level === 0)).toBe(true);
    });
});
