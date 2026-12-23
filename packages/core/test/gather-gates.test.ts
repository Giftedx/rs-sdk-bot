import { expect, test } from 'bun:test';
import { MINE_SOURCES, gatherPlan, gateOpen, openTiles } from '../src/gather';
import { spawnsByDistance } from '../src/spawn-index';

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

test("the Cooks' Guild pie dish is skipped below Cooking 32 or without a worn chef's hat", () => {
    const cooking = (level: number) => (name: string) => name === 'Cooking' ? level : 99;
    const hat = (id: number) => id === 1949;
    const guildDish = { x: 3142, z: 3447, level: 1 }, palaceDish = { x: 3222, z: 3494, level: 0 }, door = { x: 3143, z: 3443, level: 0 };
    expect(openTiles([guildDish, palaceDish], cooking(30), hat)).toEqual([palaceDish]);
    expect(openTiles([guildDish, palaceDish], cooking(32))).toEqual([palaceDish]);
    expect(openTiles([guildDish, palaceDish], cooking(32), hat)).toEqual([guildDish, palaceDish]);
    expect(gateOpen(cooking(1))(door)).toBe(true);
});

// Live IronKilt plan-65 (Vampire Slayer) at Draynor bank (bench extra:sweep-vampire-hammer-draynor): the hammer gather ranked the Crafting Guild spawn first and
// logged WALK_NO_ROUTE 3092,3243 -> 2934,3286 after 7.4 s, then took the Falador hammer at 2975,3368,1.
test('the Crafting Guild hammer is skipped without Crafting 40 and a worn brown apron', () => {
    const HAMMER = 2347;
    const draynor = { x: 3092, z: 3243, level: 0 };
    const guildHammer = { x: 2934, z: 3286, level: 0 }, faladorHammer = { x: 2975, z: 3368, level: 1 };
    const crafting = (level: number) => (name: string) => name === 'Crafting' ? level : 99;
    const apron = (id: number) => id === 1757;
    expect(spawnsByDistance(HAMMER, draynor)[0]).toEqual(guildHammer);
    expect(openTiles(spawnsByDistance(HAMMER, draynor))[0]).not.toEqual(guildHammer);
    expect(openTiles([guildHammer, faladorHammer], crafting(99))).toEqual([faladorHammer]);
    expect(openTiles([guildHammer, faladorHammer], crafting(39), apron)).toEqual([faladorHammer]);
    expect(openTiles([guildHammer, faladorHammer], crafting(40), apron)).toEqual([guildHammer, faladorHammer]);
    // The tile north of the door is outside.
    expect(gateOpen(crafting(1))({ x: 2933, z: 3293, level: 0 })).toBe(true);
});

// Bench extra:sweep-routequest-planks-outpost: from Varrock the plank gather ranked Ape Atoll first and logged
// WALK_NO_ROUTE 3252,3420 -> 2704,2718.
test('Ape Atoll ground spawns are excluded: no walk reaches the island', () => {
    const PLANK = 960, varrock = { x: 3252, z: 3420, level: 0 };
    expect(openTiles(spawnsByDistance(PLANK, varrock))[0]).toEqual({ x: 2556, z: 3573, level: 0 });
});

test('Crandor ground spawns are excluded while mainland plank spawns remain available', () => {
    const crandorPlank = { x: 2856, z: 3236, level: 0 };
    const barbOutpostPlank = { x: 2556, z: 3573, level: 0 };
    expect(openTiles([crandorPlank, barbOutpostPlank])).toEqual([barbOutpostPlank]);
});
