import { expect, test } from 'bun:test';
import { Areas, bestWeapon, CRAB_EDGE, eatLine, inField, pickCrab, wakeTile, type CrabNpc, burstPays, maxHit } from './iron-crabs-lib';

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

test('Burst of Strength is on only where it lifts the highest hit of the scimitar', () => {
    expect(maxHit(84, 20)).toBe(12);
    expect(maxHit(85, 20)).toBe(13);
    expect(Array.from({ length: 16 }, (_, i) => 83 + i).filter(level => burstPays(level, 20))).toEqual([83, 84, 88, 89, 90, 91, 96, 97, 98]);
});

test('the mithril scimitar beats Excalibur and the starter sword, and the walk ends in the field', () => {
    expect(bestWeapon([1277, 35, 995])).toBe(35);
    expect(bestWeapon([1277, 35, 1329])).toBe(1329);
    expect(bestWeapon([995])).toBeUndefined();
    expect(inField(CRAB_EDGE)).toBe(true);
});
