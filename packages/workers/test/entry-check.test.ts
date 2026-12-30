import { expect, test } from 'bun:test';
import { entryCheck, POISON_MEAL_HP } from '../src/quest/entry-check';

const SALMON = 329;
const at = (over: Partial<Parameters<typeof entryCheck>[0]> = {}) =>
    entryCheck({ quest: 'chompybird', hp: 55, maxHp: 99, poisoned: false, pack: [], bank: [{ id: SALMON, count: 36 }], free: 20, ...over });

test('a hurt account takes meals to three quarters of its hitpoints at the bank of a quest with danger', () => {
    expect(at()).toEqual({ eatTo: 75, take: [{ id: SALMON, count: 3 }], bankTrip: true });
    // The meals of the pack count, so the sweep does not draw them again.
    expect(at({ pack: [{ id: SALMON, count: 3 }] })).toEqual({ eatTo: 75, take: [], bankTrip: false });
    expect(at({ free: 2 }).take).toEqual([{ id: SALMON, count: 2 }]);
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
