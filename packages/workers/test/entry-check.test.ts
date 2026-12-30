import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { eatFirst, entryCheck, firstMeals, mealSlots, POISON_MEAL_HP, spareRows } from '../src/quest/entry-check';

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

test('a kit that fills the pack makes the account eat first, from the pack or with meals of the bank', () => {
    // Eadgar's Ruse: 9 slots free, 13 more after the deposits, 22 for the kit.
    const pack = [...Array.from({ length: 11 }, () => ({ id: SALMON, count: 1 })), { id: 3097, count: 1 }, { id: 1458, count: 1 }, ...Array.from({ length: 6 }, (_, i) => ({ id: 9000 + i, count: 1 }))];
    const deposits = [{ id: 3097, count: -1 }, { id: SALMON, count: 11 }, { id: 1458, count: -1 }];
    expect(mealSlots({ pack, deposits, required: 22 })).toBe(0);
    expect(mealSlots({ pack, deposits, required: 20 })).toBe(2);
    expect(mealSlots({ pack, deposits: [{ id: SALMON, count: 4 }], required: 13 })).toBe(0);
    const first = (over: Partial<Parameters<typeof eatFirst>[0]> = {}) => eatFirst({ quest: 'eadgar', hp: 57, maxHp: 99, slots: 0, below: 0.9, ...over });
    expect(first()).toBe(90);
    // One salmon lifts 57 to 66, two to 75.
    expect(first({ slots: 1 })).toBe(90);
    expect(first({ slots: 2 })).toBeNull();
    expect(first({ hp: 66, slots: 1 })).toBeNull();
    expect(first({ hp: 90 })).toBeNull();
    expect(first({ hp: 80, below: 0.75 })).toBeNull();
    expect(first({ quest: 'sheep' })).toBeNull();
    expect(firstMeals([{ id: SALMON, count: 10 }], 57, 90, 22)).toEqual([{ id: SALMON, count: 4 }]);
    expect(firstMeals([{ id: 1891, count: 12 }, { id: SALMON, count: 1 }], 57, 90, 22)).toEqual([{ id: SALMON, count: 1 }, { id: 1891, count: 2 }]);
    expect(firstMeals([{ id: 995, count: 9 }], 57, 90, 22)).toEqual([]);
    // The meals end before the bank opens, because an eat closes it.
    const sweep = readFileSync(new URL('../src/quest/sweep.ts', import.meta.url), 'utf8');
    const set = sweep.indexOf('entryEatTo = slotsForMeals === null'), wait = sweep.indexOf('await waitUntil(s, fed,', set);
    expect(set).toBeGreaterThan(0);
    expect(set).toBeLessThan(sweep.indexOf('let walked = await findBank();'));
    expect(wait).toBeLessThan(sweep.indexOf('await openBankOrChest(s);', set));
});

test('a food that the quest hands in is no meal: the eater leaves it, so it would fill the slots of the kit', () => {
    // Death Plateau hands in ten bread and ten trout. The pack holds them, and four slots are free for three rune stacks.
    const TROUT = 333, BREAD = 2309, PIZZA = 2293, LAW = 563, DOSE = 175;
    const need = new Map([[BREAD, 10], [TROUT, 10], [LAW, 2], [DOSE, 1]]);
    const bank = [{ id: TROUT, count: 29 }, { id: PIZZA, count: 1 }, { id: SALMON, count: 6 }, { id: LAW, count: 97 }, { id: DOSE, count: 2 }];
    const left = spareRows(bank, [{ id: LAW, count: 2 }], need);
    expect(left).toEqual([{ id: PIZZA, count: 1 }, { id: SALMON, count: 6 }, { id: LAW, count: 95 }, { id: DOSE, count: 2 }]);
    expect(firstMeals(left, 54, 90, 4).map(m => m.id)).toEqual([PIZZA, SALMON]);
    expect(firstMeals(spareRows([{ id: TROUT, count: 29 }], [], need), 54, 90, 4)).toEqual([]);
    const sweep = readFileSync(new URL('../src/quest/sweep.ts', import.meta.url), 'utf8');
    expect(sweep).toContain('const left = spareRows(rows(), p.withdraw, need);');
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

test('a pie and a pizza of the bank are meals', () => {
    const PIE = 2327, PIZZA = 2293;
    expect(at({ hp: 50, bank: [{ id: PIE, count: 1 }, { id: PIZZA, count: 1 }] }).take).toEqual([{ id: PIZZA, count: 1 }, { id: PIE, count: 1 }]);
    expect(at({ hp: 50, pack: [{ id: PIE, count: 1 }, { id: PIZZA, count: 1 }, { id: PIZZA, count: 1 }] })).toEqual({ eatTo: 75, take: [], bankTrip: false });
});

test('the account goes to a bank for the meals only when it is low and the bank can hold some', () => {
    expect(at({ hp: 65 }).bankTrip).toBe(false);
    expect(at({ hp: 65, poisoned: true }).bankTrip).toBe(true);
    expect(at({ bank: null }).bankTrip).toBe(true);
    expect(at({ bank: [{ id: 995, count: 50 }] }).bankTrip).toBe(false);
});
