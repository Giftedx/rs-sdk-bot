import { expect, test } from 'bun:test';
import { crabStep, type CrabSeen } from '../src/combat/rock-crabs';

const seen = (o: Partial<CrabSeen>) => crabStep({ me: { x: 10, z: 10 }, crabs: [], rocks: [], piles: [], sinceShot: 99, dead: new Set(), ...o });
const crab = { index: 1, x: 11, z: 10 }, rock = { index: 2, x: 14, z: 10 }, pile = { id: 884, x: 11, z: 10, count: 3 };

test('the archer takes the arrows beside him only in the tick of a shot while his crab lives', () => {
    expect(seen({ crabs: [crab], target: 1, piles: [pile], sinceShot: 0 })).toEqual({ do: 'take', x: 11, z: 10, id: 884 });
    expect(seen({ crabs: [crab], target: 1, piles: [pile], sinceShot: 1 })).toEqual({ do: 'shoot', index: 1 });
    expect(seen({ crabs: [crab], target: 1, piles: [{ ...pile, x: 13 }], sinceShot: 0 })).toEqual({ do: 'shoot', index: 1 });
});

test('after a kill the archer takes the arrows, shoots a crab that is awake, then wakes the nearest rock', () => {
    expect(seen({ crabs: [crab], rocks: [rock], piles: [pile] }).do).toBe('take');
    expect(seen({ crabs: [crab], rocks: [rock] })).toEqual({ do: 'shoot', index: 1 });
    expect(seen({ rocks: [rock, { index: 3, x: 20, z: 10 }] })).toEqual({ do: 'wake', index: 2, x: 14, z: 10 });
    expect(seen({ rocks: [rock], dead: new Set([2]) })).toEqual({ do: 'wait' });
});
