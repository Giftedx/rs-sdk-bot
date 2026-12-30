import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { AXES } from './fm-unlock';
import { PICKAXES } from './smith-unlock';
import { bankIronFromEnv, IRON_ORE_XP, KNIFE, LAST_LOAD, NORMAL_LOG, ORES_FOR_NEW_LOG, ORE_SLOTS, TICKS_PER_ORE_CAP, kitNeeds, oresFor, oresToBank, readyAtRocks, wantsNewLog, zooSlotsNeeded } from './zoo-iron';

test('the ore count lifts the Mining XP to the level, and none past it', () => {
    expect(oresFor(xpForLevel(99))).toBe(0);
    expect(oresFor(xpForLevel(99) + 1)).toBe(0);
    expect(oresFor(xpForLevel(99) - 1)).toBe(1);
    expect(oresFor(xpForLevel(99) - IRON_ORE_XP - 1)).toBe(2);
    // Mining 64 to 99 is the bench's 1,041 ores (extra:mining-zoo-knife-99).
    expect(oresFor(xpForLevel(64))).toBeGreaterThanOrEqual(1000);
});

test('the bank loads and the last load give the Smithing row its ore, and a restart banks only the rest', () => {
    expect(oresToBank(271, 0, 540)).toBe(271 - LAST_LOAD);
    expect(oresToBank(271, 100, 440)).toBe(171 - LAST_LOAD);
    // The bank loads are done: the drop phase keeps its last load.
    expect(oresToBank(271, 247, 290)).toBe(0);
    expect(oresToBank(271, 300, 290)).toBe(0);
    // Mining 99 needs fewer ores than the Smithing row.
    expect(oresToBank(271, 0, 60)).toBe(60 - LAST_LOAD);
    expect(oresToBank(271, 0, 10)).toBe(0);
});

test('a run without its log cuts a new one while the ores left pay the trip and an axe is owned', () => {
    expect(wantsNewLog(300, false, true)).toBe(true);
    expect(wantsNewLog(300, false, false)).toBe(false);
    expect(wantsNewLog(300, true, true)).toBe(false);
    expect(wantsNewLog(ORES_FOR_NEW_LOG - 1, false, true)).toBe(false);
});

test('BANK_IRON is off, every load, the last load, or a count', () => {
    expect([undefined, '0', '1', 'last', '271'].map(bankIronFromEnv)).toEqual([false, false, true, 'last', 271]);
    expect(() => bankIronFromEnv('all')).toThrow('BANK_IRON');
    expect(() => bankIronFromEnv('24')).toThrow('BANK_IRON');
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

test('the tick cap holds a run with three rivals at the rocks', () => {
    // Live NotHaggis plan-20: 559 of 639 ores in the 2,856 ticks of a cap of 4 ticks an ore.
    expect(639 * TICKS_PER_ORE_CAP + 300).toBeGreaterThan(1.3 * 639 * (2856 / 559));
});

test('a restart at the rocks with the kit in the pack skips the bank stop', () => {
    const pack = (...ids: number[]) => ids.map(id => ({ id }));
    const kit = [1265, KNIFE, 1353, NORMAL_LOG];
    expect(readyAtRocks(pack(...kit, 440, 440), 0)).toBe(true);
    expect(readyAtRocks(pack(...kit), 1)).toBe(false);
    expect(readyAtRocks(pack(1265, KNIFE, 1353), 0)).toBe(false);
    expect(readyAtRocks(pack(...kit, 995), 0)).toBe(false);
    expect(readyAtRocks(pack(...kit, ...Array(23).fill(440)), 0)).toBe(false);
});
