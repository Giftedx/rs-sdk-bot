import { expect, test } from 'bun:test';
import { gatherPlan } from '../src/gather/plan';
import { MINE_SOURCES, gateOpen, openTiles } from '../src/gather/sources';

const LOBSTER_POT = 301, COAL = 453;
const guildPot = [{ x: 2608, z: 3397, level: 0 }];
const levels = (fishing: number, mining = 1) => (name: string) => name === 'Fishing' ? fishing : name === 'Mining' ? mining : 99;

test('a Fishing Guild spawn is skipped below Fishing 68', () => {
    const at = { x: 2650, z: 3400, level: 0 };
    const low = gatherPlan([{ id: LOBSTER_POT, count: 1 }], at, () => guildPot, () => Infinity, () => [], 99, 1, () => [], 1, 99, levels(1));
    expect(low.gathers).toEqual([]);
    expect(low.still).toEqual([{ id: LOBSTER_POT, count: 1 }]);
    const high = gatherPlan([{ id: LOBSTER_POT, count: 1 }], at, () => guildPot, () => Infinity, () => [], 99, 1, () => [], 1, 99, levels(68));
    expect(high.gathers).toEqual([{ id: LOBSTER_POT, count: 1, how: 'spawn' }]);
});

test('Mining Guild coal rocks are skipped below Mining 60', () => {
    const coal = MINE_SOURCES[COAL]!.tiles;
    const inside = { x: 3032, z: 9737, level: 0 }, outside = { x: 3039, z: 9761, level: 0 };
    expect(coal).toContainEqual(inside);
    expect(coal).toContainEqual(outside);
    const low = openTiles(coal, levels(1, 56));
    expect(low).not.toContainEqual(inside);
    expect(low).toContainEqual(outside);
    expect(openTiles(coal, levels(1, 60))).toContainEqual(inside);
    expect(gateOpen(levels(1, 56))({ x: 3046, z: 9757, level: 0 })).toBe(true);
});
