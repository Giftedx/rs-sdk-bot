import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { AXES } from './fm-unlock';
import { PICKAXES } from './smith-unlock';
import { IRON_ORE_XP, KNIFE, ORE_SLOTS, kitNeeds, oresFor, zooSlotsNeeded } from './zoo-iron';

test('the ore count lifts the Mining XP to the level, and none past it', () => {
    expect(oresFor(xpForLevel(99))).toBe(0);
    expect(oresFor(xpForLevel(99) + 1)).toBe(0);
    expect(oresFor(xpForLevel(99) - 1)).toBe(1);
    expect(oresFor(xpForLevel(99) - IRON_ORE_XP - 1)).toBe(2);
    // Mining 64 to 99 is the bench's 1,041 ores (extra:mining-zoo-knife-99).
    expect(oresFor(xpForLevel(64))).toBeGreaterThanOrEqual(1000);
});

test('the kit takes only what the account lacks; a held log needs no axe', () => {
    const owned = (have: number[]) => (ids: readonly number[]) => ids.some(id => have.includes(id));
    expect(kitNeeds(owned([1265, KNIFE, 1351]), 0)).toEqual([]);
    expect(kitNeeds(owned([1265, KNIFE]), 1)).toEqual([]);
    expect(kitNeeds(owned([]), 0)).toEqual([PICKAXES, [KNIFE], [...AXES].reverse()]);
    expect(kitNeeds(owned([KNIFE]), 1)).toEqual([PICKAXES]);
});

test('the free slots cover each withdrawal, the log and the ore, even with the whole kit held', () => {
    expect(zooSlotsNeeded(0, true)).toBe(ORE_SLOTS);
    expect(zooSlotsNeeded(0, false)).toBe(ORE_SLOTS + 1);
    expect(zooSlotsNeeded(3, false)).toBe(ORE_SLOTS + 4);
});
