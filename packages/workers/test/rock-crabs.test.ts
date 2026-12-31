import { expect, test } from 'bun:test';
import { CRAB_BEACH, CRAB_SPOTS, crabStep, crabStyle, IdleZones, inCrabField, type CrabSeen, roadAhead } from '../src/combat/rock-crabs';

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
    expect(seen({ rocks: [rock], dead: new Set([2]) })).toEqual({ do: 'back', x: CRAB_BEACH.x, z: CRAB_BEACH.z });
    expect(seen({ me: CRAB_BEACH })).toEqual({ do: 'wait' });
    expect(seen({ crabs: [{ index: 5, x: 19, z: 10 }] })).toEqual({ do: 'shoot', index: 5 });
    expect(seen({ home: { x: 20, z: 10 } })).toEqual({ do: 'back', x: 20, z: 10 });
    expect(CRAB_SPOTS.every(inCrabField)).toBe(true);
    expect(inCrabField({ x: 2687, z: 3724 })).toBe(false);
});

test('Longrange trains Defence from its Ranged level on, and Rapid does the rest', () => {
    const d = { from: 30, to: 20 };
    expect([crabStyle({ ranged: 29, defence: 1 }, d), crabStyle({ ranged: 30, defence: 19 }, d), crabStyle({ ranged: 40, defence: 20 }, d), crabStyle({ ranged: 40, defence: 1 })]).toEqual([1, 2, 1, 1]);
});

test('the idle zones are the last two squares, and a way out of them exists from each rock', () => {
    const z = new IdleZones();
    z.see(CRAB_BEACH);
    for (let i = 0; i < 20; i++) z.see({ x: CRAB_BEACH.x + 10, z: CRAB_BEACH.z });
    expect(z.ticks).toBe(20);
    z.see({ x: CRAB_BEACH.x + 11, z: CRAB_BEACH.z });
    expect(z.ticks).toBe(0);
    z.see(CRAB_BEACH);
    expect(z.ticks).toBe(1);
    for (const a of CRAB_SPOTS) for (const b of CRAB_SPOTS) {
        const two = new IdleZones();
        two.see(a); two.see(b);
        const out = two.way(b, CRAB_SPOTS);
        expect(out && !two.inside(out, 1)).toBe(true);
    }
});

test('the archer ends his crab before he leaves the idle zones, and leaves the arrows and the other crabs then', () => {
    const leave = { x: 30, z: 10 };
    expect(seen({ crabs: [crab], target: 1, leave }).do).toBe('shoot');
    expect(seen({ crabs: [crab], piles: [pile], rocks: [rock], leave })).toEqual({ do: 'back', ...leave });
});

test('the road to the crabs goes on from the part where the account stands', () => {
    expect(roadAhead({ x: 2816, z: 3440 }).map(p => p.z)).toEqual([3588, 3626, 3652, 3720]);
    expect(roadAhead({ x: 2662, z: 3598 }).map(p => p.z)).toEqual([3588, 3626, 3652, 3720]);
    expect(roadAhead({ x: 2656, z: 3588 }).map(p => p.z)).toEqual([3626, 3652, 3720]);
    expect(roadAhead({ x: 2670, z: 3625 }).map(p => p.z)).toEqual([3652, 3720]);
    expect(roadAhead({ x: 2694, z: 3660 }).map(p => p.z)).toEqual([3720]);
});
