import { expect, test } from 'bun:test';
import PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { lundailRunesShort, parseLundailLawArgs } from './lundail-laws';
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
