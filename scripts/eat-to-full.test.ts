import { expect, test } from 'bun:test';
import { bankMeals, MEALS_BY_HEAL, nextMeal } from './eat-to-full';

test('the meal heals come from the content (consume_normal.dbrow heal_7, 9, 10, 12, 13, 14, 20)', () => {
    expect(MEALS_BY_HEAL).toEqual([
        { id: 333, heal: 7 }, { id: 329, heal: 9 }, { id: 361, heal: 10 }, { id: 379, heal: 12 }, { id: 365, heal: 13 }, { id: 373, heal: 14 }, { id: 385, heal: 20 },
    ]);
});

test('the next meal is the cheapest that does not waste half its heal, else the cheapest held', () => {
    const pack = [{ id: 385 }, { id: 333 }];
    // 90 missing: a trout (7) wastes nothing and is cheapest.
    expect(nextMeal(pack, 90)).toBe(333);
    // Only sharks held: a shark, whatever is missing.
    expect(nextMeal([{ id: 385 }], 90)).toBe(385);
    expect(nextMeal([{ id: 385 }], 3)).toBe(385);
    expect(nextMeal([{ id: 1 }], 10)).toBeUndefined();
});

test('AT comes from an argument, else from the environment, and must be a level', async () => {
    const { parseAt } = await import('./eat-to-full');
    expect(parseAt(['AT=50'], undefined)).toBe(50);
    expect(parseAt([], '60')).toBe(60);
    expect(parseAt(['AT=50'], '60')).toBe(50);
    expect(parseAt([], undefined)).toBeUndefined();
    expect(() => parseAt([], '0')).toThrow('not a level');
});

test('the bank gives the meals that the pack lacks', () => {
    // Live WeeHaggis after a death by a player: 1 of 99 hitpoints, an empty pack, 14 trout and 16 salmon in the bank.
    const bank = [{ id: 333, count: 14 }, { id: 329, count: 16 }];
    expect(bankMeals(bank, [], 1, 50)).toEqual([{ id: 333, amount: 7 }]);
    expect(bankMeals([{ id: 333, count: 2 }, { id: 329, count: 16 }], [], 1, 50)).toEqual([{ id: 333, amount: 2 }, { id: 329, amount: 4 }]);
    expect(bankMeals(bank, [{ id: 385 }, { id: 385 }], 1, 50)).toEqual([{ id: 333, amount: 2 }]);
    expect(bankMeals(bank, [{ id: 385 }], 40, 50)).toEqual([]);
    expect(bankMeals([], [], 1, 50)).toEqual([]);
    // Each meal that the bank gives is one that the eater knows.
    expect(nextMeal(bankMeals([{ id: 365, count: 9 }], [], 1, 50), 49)).toBe(365);
});

test('the gnome meals of Monkey Madness in the pack need no bank', () => {
    // The dungeon of Ape Atoll at 18 of 75 hitpoints with 10 gnome meals: the row asked for a bank with no route to it.
    const pack = Array.from({ length: 10 }, (_, i) => ({ id: i < 5 ? 2229 : 2235 }));
    expect(bankMeals([{ id: 333, count: 28 }], pack, 18, 38)).toEqual([]);
    expect(nextMeal(pack, 20)).toBe(2235);
});
