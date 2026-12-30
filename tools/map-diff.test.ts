import { describe, expect, test } from 'bun:test';
import { findHits, footprint, mapChanges, parseLocConfigs, parseSquare, tilesIn, type World } from './map-diff';

const CONFIGS = '[wheel]\nname=Wheel\nop2=Spin\n[table]\nwidth=2\n[rug]\nblockwalk=no\n';
const IDS = new Map([['wheel', 2644], ['table', 605], ['rug', 700]]);
/** Square 48,50 starts at tile 3072,3200. */
const world = (loc: string, obj: string): World => ({
    squares: [parseSquare(`==== MAP ====\n0 1 1: h10 f1\n==== LOC ====\n${loc}\n==== OBJ ====\n${obj}\n`, 48, 50)],
    configs: parseLocConfigs([CONFIGS], IDS),
    names: { LOC: new Map([[2644, 'wheel'], [605, 'table'], [700, 'rug']]), NPC: new Map(), OBJ: new Map([[1985, 'cheese']]) },
});
const BEFORE = world('0 20 20: 2644 10', '0 12 61: 1985 1'), AFTER = world('0 19 20: 2644 10\n0 13 61: 605 10\n0 30 30: 700 10', '0 11 60: 1985 1');

describe('map objects of two versions', () => {
    test('a table blocks its tiles, a rug does not', () => {
        const { configs } = AFTER, at = { kind: 'LOC' as const, x: 1, z: 1, level: 0, shape: 10, angle: 0 };
        expect(footprint({ ...at, id: 605 }, configs.get(605))).toEqual(['1,1,0', '2,1,0']);
        expect(footprint({ ...at, id: 605, angle: 1 }, configs.get(605))).toEqual(['1,1,0', '1,2,0']);
        expect(footprint({ ...at, id: 700 }, configs.get(700))).toEqual([]);
        expect(footprint({ ...at, id: 605, shape: 0 }, configs.get(605))).toEqual([]);
    });
    test('the changes name what moved and which tiles are blocked now', () => {
        const { removed, added, blockedNow } = mapChanges(BEFORE, AFTER);
        expect(removed.map(p => [p.id, p.x, p.z])).toEqual([[2644, 3092, 3220], [1985, 3084, 3261]]);
        expect(added.map(p => p.id)).toEqual([2644, 605, 700, 1985]);
        expect([...blockedNow].sort()).toEqual(['3085,3261,0', '3086,3261,0', '3091,3220,0']);
    });
    test('code that names a moved object or a blocked stand is a hit, other tiles are not', () => {
        const text = 'const WHEEL = { id: 2644, x: 3092, z: 3220 };\nconst STAND = { x: 3085, z: 3261 };\nconst CHEESE = [{ x: 3084, z: 3261 }];\nconst FREE = { x: 3080, z: 3210 };';
        const hits = findHits(BEFORE, AFTER, [{ file: 'a.ts', text }]);
        expect(hits.filter(h => h.line === 1)[0]).toMatchObject({ what: 'loc 2644 wheel left 3092,3220,0', now: 'nearest now 3091,3220,0' });
        expect(hits.filter(h => h.line === 2).map(h => h.what)).toEqual(['tile 3085,3261 is blocked now']);
        expect(hits.filter(h => h.line === 3).map(h => h.now)).toEqual(['nearest now 3083,3260,0']);
        expect(hits.some(h => h.line === 4)).toBe(false);
    });
    test('the three ways to write a tile are read', () => {
        expect(tilesIn("{ x: 3200, z: 3201 } [3202, 3203] '3204,3205' 12345,3000").map(t => [t.x, t.z])).toEqual([[3200, 3201], [3202, 3203], [3204, 3205]]);
    });
});
