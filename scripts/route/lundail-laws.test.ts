import { expect, test } from 'bun:test';
import { parseLundailLawArgs } from './lundail-laws';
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
