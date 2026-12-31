import { expect, test } from 'bun:test';
import { bestWeapon, CRAB_EDGE, eatLine, inField, pickCrab, wakeTile, type CrabNpc } from './iron-crabs-lib';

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
    for (let near = 0; near < 8; near++) expect(eatLine(near)).toBeGreaterThan(near);
});

test('Excalibur beats the starter sword, and the walk ends in the field', () => {
    expect(bestWeapon([1277, 35, 995])).toBe(35);
    expect(bestWeapon([995])).toBeUndefined();
    expect(inField(CRAB_EDGE)).toBe(true);
});
