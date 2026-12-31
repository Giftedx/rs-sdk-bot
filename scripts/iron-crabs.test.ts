import { expect, test } from 'bun:test';
import { Areas, bestWeapon, cameIntoNewArea, CRAB_EDGE, eatLine, fieldRocks, inField, pickCrab, wakeTile, type CrabNpc, maxHit, swingPrayer } from './iron-crabs-lib';

const npc = (index: number, name: string, x: number, z: number, distance: number, hp: number | null = null): CrabNpc => ({
    index, name, x, z, distance, hp, targetIndex: -1, inCombat: false, optionsWithIndex: name === 'Rock Crab' ? [{ text: 'Attack', opIndex: 2 }] : [],
});

test('the nearest awake crab goes first, and a dead one never', () => {
    expect(pickCrab([npc(1, 'Rock Crab', 2706, 3720, 3), npc(2, 'Rock Crab', 2704, 3720, 1, 0), npc(3, 'Rock Crab', 2705, 3720, 2)])?.index).toBe(3);
    expect(pickCrab([npc(4, 'Rocks', 2704, 3720, 1)])).toBeUndefined();
});

test('a sleeping rock wakes from the next tile on the side of the player', () => {
    expect(wakeTile([npc(1, 'Rocks', 2707, 3717, 5), npc(2, 'Rocks', 2720, 3718, 18)], { x: 2702, z: 3717 })).toEqual({ x: 2706, z: 3717 });
    expect(wakeTile([], { x: 2672, z: 3717 })).toBeUndefined();
});

test('the meal comes before the crabs in reach can take the last hitpoint', () => {
    for (let near = 0; near < 8; near++) expect(eatLine(near)).toBeGreaterThan(2 * near);
    // Two thirds of the first ten hitpoints: a bite of a cake gives 4.
    expect(eatLine(6, 10)).toBe(7);
});

test('each short walk out of the field comes into a new area, and the way back does not need one', () => {
    const areas = new Areas(), home = { x: 2705, z: 3720 };
    let me = home, tick = 0;
    const go = (to: { x: number; z: number }) => { while (me.x !== to.x || me.z !== to.z) { me = { x: me.x + Math.sign(to.x - me.x), z: me.z + Math.sign(to.z - me.z) }; areas.age(me, ++tick); } };
    expect(areas.age(me, tick)).toBe(0);
    for (let move = 0; move < 8; move++) {
        tick += 900;
        expect(areas.age(me, tick)).toBeGreaterThanOrEqual(900);
        go(areas.fresh(me));
        expect(areas.age(me, tick)).toBeLessThan(25);
        go(home);
        expect(areas.age(me, tick)).toBeLessThan(60);
    }
});

test('the prayer points go first to the levels where a point adds the most damage', () => {
    expect(maxHit(84, 20)).toBe(12);
    expect(maxHit(85, 20)).toBe(13);
    const at = (points: number, prayerLevel = 47) => Array.from({ length: 16 }, (_, i) => 83 + i).filter(level => swingPrayer(level, 99, points, prayerLevel, 20) !== undefined);
    // Without a limit each level gets the prayer with the highest hit, and with Prayer 4 only Burst of Strength counts.
    expect(at(1_000)).toHaveLength(16);
    expect(swingPrayer(83, 99, 1_000, 47, 20)).toBe(10);
    expect(at(1_000, 4)).toEqual([83, 84, 88, 89, 90, 91, 96, 97, 98]);
    expect(at(0)).toEqual([]);
    // Few points buy the cheap prayer, and none at a level where that adds nothing.
    expect(swingPrayer(83, 99, 5, 47, 20)).toBe(1);
    expect(swingPrayer(85, 99, 5, 47, 20)).toBeUndefined();
});

test('the mithril scimitar beats Excalibur and the starter sword, and the walk ends in the field', () => {
    expect(bestWeapon([1277, 35, 995])).toBe(35);
    expect(bestWeapon([1277, 35, 1329])).toBe(1329);
    expect(bestWeapon([995])).toBeUndefined();
    expect(inField(CRAB_EDGE)).toBe(true);
});

test('a walk that ends two tiles early still comes into the new area, and a player who stands does not', async () => {
    // The live stop: the walk to (2706,3700) ended at (2708,3702), 891 ticks after the last new area.
    const field = { x: 2715, z: 3712 };
    let tick = 0, me = { ...field };
    const areas = new Areas();
    areas.age(me, tick);
    tick = 891; me = { x: 2708, z: 3702 };
    expect(areas.age(me, tick)).toBe(891);
    const run = async () => { tick++; me = { x: Math.max(2706, me.x - 2), z: Math.max(3700, me.z - 2) }; };
    expect(await cameIntoNewArea(areas, () => me, () => tick, run, 880)).toBe(true);
    const still = new Areas();
    still.age(field, 0); tick = 900;
    expect(await cameIntoNewArea(still, () => field, () => tick, async () => { tick++; }, 880)).toBe(false);
    expect(tick).toBe(906);
});

test('the count of the area is read without a look at a tile between two ticks', () => {
    const areas = new Areas();
    areas.age({ x: 2700, z: 3720 }, 0);
    // In tick 5 he runs over the border of the area and back. The picture shows the tile outside, and the server never had him there.
    expect(areas.ticks(5)).toBe(5);
    const looked = new Areas();
    looked.age({ x: 2700, z: 3720 }, 0);
    looked.age({ x: 2711, z: 3720 }, 5);
    expect([areas.ticks(900), looked.ticks(900)]).toEqual([900, 895]);
});

test('the rock west of the field is no goal from the south-west spot, and each rock of the field still is', () => {
    // Hosted run 52957630211, seed 7: the way to (2686,3713) ran to and fro south of the field for 20 ticks.
    const west = npc(7757, 'Rocks', 2686, 3713, 15), near = npc(7698, 'Rocks', 2700, 3718, 20), awake = npc(7, 'Rock Crab', 2686, 3713, 15);
    expect(wakeTile(fieldRocks([west]), { x: 2691, z: 3697 })).toBeUndefined();
    expect(wakeTile(fieldRocks([west, near]), { x: 2691, z: 3697 })).toEqual({ x: 2699, z: 3717 });
    expect(fieldRocks([west, awake])).toEqual([awake]);
});
