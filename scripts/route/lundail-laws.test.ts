import { expect, test } from 'bun:test';
import PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { lundailHeldShort, lundailNaturesShort, lundailTripRunes, lundailRunesShort, mergeRuneShort, parseLundailLawArgs, parseNaturesToLevel, parseRunesHeld } from './lundail-laws';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { lundailCoinTake } from '../../packages/workers/src/quest/legends-prep';
import { lundailLawTrip } from './regicide-prep';

test('lundail-laws takes an account and a law count of 1 to 250 (the Lundail shelf)', () => {
    expect(parseLundailLawArgs(['Acct', '10'])).toEqual({ account: 'Acct', want: 10 });
    expect(() => parseLundailLawArgs(['Acct'])).toThrow();
    expect(() => parseLundailLawArgs(['Acct', '0'])).toThrow();
    expect(() => parseLundailLawArgs(['Acct', '251'])).toThrow();
});

test('the trip buys only the laws short of the count, with a slash item and coins banked', () => {
    const knife = 946, coins = 995, law = 563;
    expect(lundailLawTrip({ [knife]: 1, [coins]: 2116 }, 10)).toBe(10);
    expect(lundailLawTrip({ [knife]: 1, [coins]: 2116, [law]: 3 }, 10)).toBe(7);
    expect(lundailLawTrip({ [knife]: 1, [coins]: 2116, [law]: 10 }, 10)).toBe(0);
    expect(lundailLawTrip({ [coins]: 2116 }, 10)).toBe(0);
});

test('the trip also buys the Family Crest and Biohazard runes the bank lacks that Lundail stocks', () => {
    const knife = 946, death = 560, fire = 554, water = 555;
    // Live IronKilt: 0 death runes after crest-prep, the other crest runes banked.
    const bank = { [knife]: 1, [fire]: 109, 556: 100, [water]: 16, 557: 15 };
    expect(lundailRunesShort(bank, PRESETS as any).map((r) => [r.id, r.short])).toEqual([[death, 24]]);
    expect(lundailRunesShort({ ...bank, [death]: 24 }, PRESETS as any)).toEqual([]);
    expect(lundailRunesShort({ ...bank, [death]: 20, [water]: 10 }, PRESETS as any).map((r) => [r.id, r.short]).sort((a, b) => a[0]! - b[0]!)).toEqual([[water, 6], [death, 4]]);
    // No slash item: no web passage, no trip.
    expect(lundailRunesShort({ [fire]: 0 }, PRESETS as any)).toEqual([]);
});

test('NATURES_TO_LEVEL buys the natures for High Alchemy casts to the level, at most the 250 of the shelf', () => {
    const axe = 1359, nature = 561;
    // Live IronKilt after Watch Tower: Magic 660,297 XP, 0 natures, a rune axe banked: 209 casts of 1,625 XP to 99.
    expect(lundailNaturesShort({ [axe]: 1 }, 660_297, 99).map((r) => [r.id, r.short])).toEqual([[nature, Math.ceil((xpForLevel(99) - 660_297) / 1625)]]);
    expect(Math.ceil((xpForLevel(99) - 660_297) / 1625)).toBe(209);
    expect(lundailNaturesShort({ [axe]: 1, [nature]: 200 }, 660_297, 99).map((r) => r.short)).toEqual([9]);
    expect(lundailNaturesShort({ [axe]: 1, [nature]: 209 }, 660_297, 99)).toEqual([]);
    // Magic 99,500: more casts than the shelf holds.
    expect(lundailNaturesShort({ [axe]: 1 }, 99_500, 99).map((r) => r.short)).toEqual([250]);
    expect(lundailNaturesShort({ [axe]: 1 }, xpForLevel(99), 99)).toEqual([]);
    // No level or no slash item: no natures.
    expect(lundailNaturesShort({ [axe]: 1 }, 660_297, undefined)).toEqual([]);
    expect(lundailNaturesShort({}, 660_297, 99)).toEqual([]);
    expect(parseNaturesToLevel(undefined)).toBeUndefined();
    expect(parseNaturesToLevel('99')).toBe(99);
    expect(() => parseNaturesToLevel('40')).toThrow();
});

test('the nature buy takes every banked coin: IronKilt banks 14,456 of 19,682 for 209 natures (16,630 coins)', () => {
    // 1,500 + 100 x 209 = 22,400 asks for more than the bank holds, so the trip withdraws the whole stack. The 5,226 pack
    // coins stay in the pack (openBankChecked deposits nothing), so the trip carries all 19,682.
    expect(lundailCoinTake(14_456, [{ short: 209 }])).toBe(14_456);
    expect(lundailCoinTake(14_456, [{ short: 209 }]) + 5_226).toBe(19_682);
    expect(lundailCoinTake(50_000, [{ short: 209 }])).toBe(22_400);
    expect(lundailCoinTake(50_000, [])).toBe(1_500);
    expect(lundailCoinTake(0, [{ short: 209 }])).toBe(0);
});

test('RUNES_HELD buys the teleport runes the bank lacks on the same trip, one stock line for each rune', () => {
    const knife = 946, air = 556, fire = 554, water = 555, earth = 557;
    expect(parseRunesHeld(undefined)).toEqual({});
    expect(parseRunesHeld('556:107,554:9')).toEqual({ [air]: 107, [fire]: 9 });
    expect(() => parseRunesHeld('563:5')).toThrow('RUNES_HELD');
    expect(() => parseRunesHeld('556:0')).toThrow('RUNES_HELD');
    expect(() => parseRunesHeld('556')).toThrow('RUNES_HELD');
    // HaggisIron's bank: 24 air, 5 fire, 3 water, 10 earth and a knife.
    const bank = { [knife]: 1, [air]: 24, [fire]: 5, [water]: 3, [earth]: 10 };
    const held = { [air]: 107, [fire]: 9, [water]: 7, [earth]: 3 };
    expect(lundailHeldShort(bank, held).map((r) => [r.id, r.short])).toEqual([[fire, 4], [water, 4], [air, 83]]);
    expect(lundailHeldShort({ ...bank, [knife]: 0 }, held)).toEqual([]);
    const merged = mergeRuneShort(lundailHeldShort(bank, held), [{ id: water, pattern: /^water rune$/i, short: 6 }]);
    expect(merged.map((r) => [r.id, r.short]).sort((a, b) => a[0]! - b[0]!)).toEqual([[fire, 4], [water, 6], [air, 83]]);
});

test('with RUNES_HELD the trip buys that list and not the preset runes; without it, the presets as before', () => {
    const knife = 946, air = 556, fire = 554, water = 555, earth = 557, death = 560;
    // HaggisIron's bank: no death runes, which the Family Crest preset wants.
    const bank = { [knife]: 1, [air]: 24, [fire]: 5, [water]: 3, [earth]: 10 };
    const held = { [air]: 107, [fire]: 9, [water]: 7, [earth]: 3 };
    const ids = (rs: { id: number; short: number }[]) => rs.map((r) => [r.id, r.short]).sort((a, b) => a[0]! - b[0]!);
    expect(ids(lundailTripRunes(bank, PRESETS as any, 0, undefined, held))).toEqual([[fire, 4], [water, 4], [air, 83]]);
    expect(ids(lundailTripRunes(bank, PRESETS as any, 0, undefined, {})).some(([id]) => id === death)).toBe(true);
});

test('a Lundail trip with no cosmic carries twice the value of the runes it buys, laws included', () => {
    // 24 laws (value 40) and 7 air (value 4), no cosmic: 1,920 + 56, not 1,500 + 700.
    expect(lundailCoinTake(50_000, [{ id: 556, short: 7 }], 24, 0)).toBe(1_976);
    // The cosmic budget stays when cosmic runes are bought.
    expect(lundailCoinTake(50_000, [], 2, 4)).toBe(1_660);
});
