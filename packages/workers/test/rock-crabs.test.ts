import { expect, test } from 'bun:test';
import { crabStep, crabStyle, type CrabSeen } from '../src/combat/rock-crabs';

const seen = (o: Partial<CrabSeen>) => crabStep({ me: { x: 10, z: 10 }, crabs: [], rocks: [], piles: [], sinceShot: 99, dead: new Set(), ...o });
const crab = { index: 1, x: 11, z: 10 }, rock = { index: 2, x: 14, z: 10 }, pile = { id: 884, x: 11, z: 10, count: 3 };

test('the archer leaves the arrows on the ground while his crab lives, and one far arrow also after it', () => {
    expect(seen({ crabs: [crab], target: 1, piles: [pile] })).toEqual({ do: 'shoot', index: 1 });
    expect(seen({ crabs: [crab], piles: [{ ...pile, x: 13, count: 1 }] })).toEqual({ do: 'shoot', index: 1 });
});

test('between two shots the archer takes old arrows, and goes to the next rock when his crab is nearly dead', () => {
    const old = { ...pile, x: 9, z: 12 }, weak = { ...crab, hp: 9 };
    expect(seen({ crabs: [crab], target: 1, piles: [pile, old], sinceShot: 0 })).toEqual({ do: 'take', x: 9, z: 12, id: 884 });
    expect(seen({ crabs: [crab], target: 1, piles: [old], sinceShot: 2 }).do).toBe('shoot');
    expect(seen({ crabs: [weak], target: 1, rocks: [rock], sinceShot: 0 })).toEqual({ do: 'wake', index: 2, x: 14, z: 10 });
    expect(seen({ crabs: [{ ...crab, hp: 40 }], target: 1, rocks: [rock], sinceShot: 0 }).do).toBe('shoot');
    expect(seen({ crabs: [weak, { index: 4, x: 12, z: 12 }], target: 1, rocks: [rock], sinceShot: 0 }).do).toBe('shoot');
});

test('after a kill the archer shoots a crab that is awake, or takes the arrows, then wakes the nearest rock', () => {
    expect(seen({ crabs: [crab], rocks: [rock], piles: [pile] }).do).toBe('shoot');
    expect(seen({ rocks: [rock], piles: [pile] }).do).toBe('take');
    expect(seen({ crabs: [crab], rocks: [rock] })).toEqual({ do: 'shoot', index: 1 });
    expect(seen({ rocks: [rock, { index: 3, x: 20, z: 10 }] })).toEqual({ do: 'wake', index: 2, x: 14, z: 10 });
    expect(seen({ rocks: [rock], dead: new Set([2]) })).toEqual({ do: 'wait' });
});

test('Longrange trains Defence from its Ranged level on, and Rapid does the rest', () => {
    const d = { from: 30, to: 20 };
    expect([crabStyle({ ranged: 29, defence: 1 }, d), crabStyle({ ranged: 30, defence: 19 }, d), crabStyle({ ranged: 40, defence: 20 }, d), crabStyle({ ranged: 40, defence: 1 })]).toEqual([1, 2, 1, 1]);
});
