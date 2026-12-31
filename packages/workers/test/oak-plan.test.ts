import { expect, test } from 'bun:test';
import { besideTree, chooseTree, facesTile, OAK_START, OAK_THROWER_POST, OAK_TREES, onOakGround, rollTicks, seesTile, stepsTo, throwerFault, throwPost } from '../src/gather/oak-plan';
import { OAK_THROWER_KIT, SPECIALIST_KITS, WOODCUTTING_OAK_KIT } from '../src/logistics/specialist-supply';

const seeded = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };

test('the helper stands only where both players see each other', () => {
    const helper = { x: 3013, z: 3531 }, stand = { x: 3009, z: 3534 };
    expect(seesTile(helper, stand)).toBe(true);
    expect(seesTile(stand, helper)).toBe(false);
    expect(facesTile(helper, stand)).toBe(false);
    const place = throwPost(stand, helper, 9, () => true)!;
    expect(facesTile(place, stand)).toBe(true);
    // With no time left the helper takes a tile that it reaches at once.
    const near = throwPost(stand, helper, 0, () => true)!;
    expect(stepsTo(helper, near)).toBeLessThanOrEqual(stepsTo(helper, place));
    expect(onOakGround(OAK_START)).toBe(true);
    expect(onOakGround(OAK_THROWER_POST)).toBe(true);
});

test('a roll on the same tile takes 2 ticks, and a walk takes the knife reset', () => {
    expect([0, 1, 4, 5, 6].map(rollTicks)).toEqual([2, 3, 3, 4, 4]);
});

test('the planner cuts normal trees below level 15 and stays at a standing oak above it', () => {
    const up = OAK_TREES.map(() => 0), beside = { x: 3010, z: 3533 };
    const low = chooseTree({ at: OAK_START, now: 100, level: 1, back: up }, { random: seeded(7) })!;
    expect(OAK_TREES[low.tree]!.oak).toBe(false);
    const high = chooseTree({ at: beside, now: 100, level: 80, back: up }, { random: seeded(7) })!;
    expect(OAK_TREES[high.tree]!.oak).toBe(true);
    expect(besideTree(high.stand, OAK_TREES[high.tree]!)).toBe(true);
    // The oak of this tile fell: no roll comes before it is back.
    const fallen = [...up];
    fallen[high.tree] = 118;
    const next = chooseTree({ at: high.stand, now: 100, level: 80, back: fallen }, { random: seeded(7) })!;
    if (next.tree === high.tree) expect(next.roll).toBeGreaterThan(118);
    else expect(next.steps).toBeGreaterThan(0);
});

test('a helper is ready only with Ranged 1, Prayer 40, its knives and its place', () => {
    const ready = { skills: { Ranged: 1, Prayer: 40 }, knives: 1_400, at: { x: 3010, z: 3533 } };
    expect(throwerFault(ready)).toBeUndefined();
    // Ranged 2 can do damage, and a hit gives the helper XP.
    expect(throwerFault({ ...ready, skills: { Ranged: 2, Prayer: 40 } })).toContain('Ranged');
    expect(throwerFault({ ...ready, skills: { Ranged: 1, Prayer: 43 } })).toContain('Prayer');
    expect(throwerFault({ ...ready, knives: 900 })).toContain('knives');
    expect(throwerFault({ ...ready, at: { x: 3222, z: 3222 } })).toContain('not beside');
});

test('each kit fits in one trade and beside the tutorial shortbow', () => {
    for (const kit of [WOODCUTTING_OAK_KIT, OAK_THROWER_KIT]) {
        expect(kit.reduce((n, i) => n + (i.stackable ? 1 : i.count), 0)).toBeLessThanOrEqual(27);
    }
    expect(SPECIALIST_KITS['woodcutting-oaks']).toBe(WOODCUTTING_OAK_KIT);
    expect(SPECIALIST_KITS['oak-thrower']).toBe(OAK_THROWER_KIT);
});
