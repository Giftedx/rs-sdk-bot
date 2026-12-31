import { expect, test } from 'bun:test';
import { Areas, bestWeapon, CRAB_EDGE, eatLine, inField, otherSide, pickCrab, wakeTile, type CrabNpc } from './iron-crabs-lib';

const npc = (index: number, name: string, x: number, z: number, distance: number, hp: number | null = null): CrabNpc => ({
    index, name, x, z, distance, hp, targetIndex: -1, inCombat: false, optionsWithIndex: name === 'Rock Crab' ? [{ text: 'Attack', opIndex: 2 }] : [],
});

test('the nearest awake crab goes first, and a dead one never', () => {
    expect(pickCrab([npc(1, 'Rock Crab', 2676, 3720, 3), npc(2, 'Rock Crab', 2674, 3720, 1, 0), npc(3, 'Rock Crab', 2675, 3720, 2)])?.index).toBe(3);
    expect(pickCrab([npc(4, 'Rocks', 2674, 3720, 1)])).toBeUndefined();
});

test('a sleeping rock wakes from the next tile on the side of the player', () => {
    expect(wakeTile([npc(1, 'Rocks', 2677, 3717, 5), npc(2, 'Rocks', 2700, 3718, 28)], { x: 2672, z: 3717 })).toEqual({ x: 2676, z: 3717 });
    expect(wakeTile([], { x: 2672, z: 3717 })).toBeUndefined();
});

test('the meal comes before the crabs in reach can take the last hitpoint', () => {
    for (let near = 0; near < 8; near++) expect(eatLine(near)).toBeGreaterThan(2 * near);
    // Two thirds of the first ten hitpoints: a bite of a cake gives 4.
    expect(eatLine(6, 10)).toBe(7);
});

test('the walk to the other half of the field always comes into a new area', () => {
    const areas = new Areas();
    let me = { x: 2675, z: 3720 }, tick = 0;
    expect(areas.age(me, tick)).toBe(0);
    for (let move = 0; move < 6; move++) {
        tick += 900;
        expect(areas.age(me, tick)).toBeGreaterThanOrEqual(900);
        const to = otherSide(me);
        while (me.x !== to.x) { me = { x: me.x + Math.sign(to.x - me.x), z: me.z }; areas.age(me, ++tick); }
        expect(areas.age(me, tick)).toBeLessThan(30);
    }
});

test('the mithril scimitar beats Excalibur and the starter sword, and the walk ends in the field', () => {
    expect(bestWeapon([1277, 35, 995])).toBe(35);
    expect(bestWeapon([1277, 35, 1329])).toBe(1329);
    expect(bestWeapon([995])).toBeUndefined();
    expect(inField(CRAB_EDGE)).toBe(true);
});
