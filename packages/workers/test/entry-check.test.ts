import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { eatBeforeBank, entryCheck, POISON_MEAL_HP } from '../src/quest/entry-check';

const SALMON = 329;
const at = (over: Partial<Parameters<typeof entryCheck>[0]> = {}) =>
    entryCheck({ quest: 'chompybird', hp: 55, maxHp: 99, poisoned: false, pack: [], bank: [{ id: SALMON, count: 36 }], free: 20, ...over });

test('a hurt account takes meals to three quarters of its hitpoints at the bank of a quest with danger', () => {
    expect(at()).toEqual({ eatTo: 75, take: [{ id: SALMON, count: 3 }], bankTrip: true });
    // The meals of the pack count, so the sweep does not draw them again.
    expect(at({ pack: [{ id: SALMON, count: 3 }] })).toEqual({ eatTo: 75, take: [], bankTrip: false });
    expect(at({ free: 2 }).take).toEqual([{ id: SALMON, count: 2 }]);
});

test('the target holds with no bank trip: a stocked account at 65 of 99 eats to 75 on its way', () => {
    expect(at({ hp: 65, pack: [{ id: SALMON, count: 10 }], bank: null, free: 0 })).toEqual({ eatTo: 75, take: [], bankTrip: false });
    // The sweep sets it after the bank pass, which it can skip, and before the walk to the start.
    const sweep = readFileSync(new URL('../src/quest/sweep.ts', import.meta.url), 'utf8');
    const set = sweep.indexOf('entryEatTo = entry(null, 0).eatTo;');
    expect(set).toBeGreaterThan(sweep.indexOf('entryEatTo = entryCheckDone.eatTo;'));
    expect(set).toBeLessThan(sweep.indexOf('await reachStart(s, world, start, quest,'));
});

test('a quest with no slot for a meal eats from the pack before the bank takes the food, and no other quest does', () => {
    const before = (over: Partial<Parameters<typeof eatBeforeBank>[0]> = {}) =>
        eatBeforeBank({ quest: 'eadgar', hp: 57, maxHp: 99, pack: [{ id: SALMON, count: 11 }], reserved: {}, ...over });
    expect(before()).toBe(90);
    expect(before({ pack: [{ id: 1891, count: 12 }] })).toBe(90);
    expect(before({ hp: 90 })).toBeNull();
    expect(before({ pack: [] })).toBeNull();
    expect(before({ reserved: { [SALMON]: 11 } })).toBeNull();
    expect(before({ quest: 'trolllove' })).toBeNull();
    // The meals end before the bank opens, because an eat closes it.
    const sweep = readFileSync(new URL('../src/quest/sweep.ts', import.meta.url), 'utf8');
    const set = sweep.indexOf('entryEatTo = eatBeforeBank('), wait = sweep.indexOf('await waitUntil(s, fed,', set);
    expect(set).toBeGreaterThan(0);
    expect(set).toBeLessThan(sweep.indexOf('let walked = await findBank();'));
    expect(wait).toBeLessThan(sweep.indexOf('await openBankOrChest(s);', set));
});

test('a healthy account and a quest with no fight need nothing', () => {
    const nothing = { eatTo: null, take: [], bankTrip: false };
    expect(at({ hp: 75 })).toEqual(nothing);
    expect(at({ quest: 'sheep' })).toEqual(nothing);
});

test('a poisoned account takes an owned dose, and with none the meals for the poison that is left', () => {
    const cured = at({ hp: 80, poisoned: true, bank: [{ id: SALMON, count: 36 }, { id: 177, count: 1 }] });
    expect(cured).toEqual({ eatTo: null, take: [{ id: 177, count: 1 }], bankTrip: false });
    const bare = at({ hp: 80, poisoned: true });
    expect(bare.take).toEqual([{ id: SALMON, count: Math.ceil((75 + POISON_MEAL_HP - 80) / 9) }]);
    expect(at({ hp: 80, poisoned: true, pack: [{ id: 179, count: 1 }] }).take).toEqual([]);
});

test('the account goes to a bank for the meals only when it is low and the bank can hold some', () => {
    expect(at({ hp: 65 }).bankTrip).toBe(false);
    expect(at({ hp: 65, poisoned: true }).bankTrip).toBe(true);
    expect(at({ bank: null }).bankTrip).toBe(true);
    expect(at({ bank: [{ id: 995, count: 50 }] }).bankTrip).toBe(false);
});
