import { expect, test } from 'bun:test';
import { mealIds } from '../../core/src/meals';
import { BREAD, dropSpareMeals, fightMeals, fightMealsShort, needs, presetFor, withJungleChainBread } from '../src/quest/sweep-plan';

const HEAL: Record<number, number> = { [BREAD]: 4, 385: 20, 1891: 12 };
const heal = (id: number) => HEAL[id] ?? 0;
const ROPE = new Map([[954, 1]]);

// Route chain 50291468678 seed 7: the bank held 2 bread, and the zombiequeen sweep stopped at 30 of 99 Hitpoints.
test('the jungle potion sweep chained to Shilo Village needs bread to the zombiequeen heal', () => {
    const need = withJungleChainBread(ROPE, 'junglepotion', 'zombiequeen', 99, [], [{ id: BREAD, count: 2 }], heal);
    // 89 damage less 49 is 40 Hitpoints: 2 bread banked heal 8, so 8 more are bought; the need holds all 10.
    expect(need.get(BREAD)).toBe(10);
    expect(need.get(954)).toBe(1);
});

test('meals in the pack or the bank that heal enough need no bread', () => {
    expect(withJungleChainBread(ROPE, 'junglepotion', 'zombiequeen,legends', 99, [{ id: 385, count: 2 }], [], heal).has(BREAD)).toBe(false);
    expect(withJungleChainBread(ROPE, 'junglepotion', 'zombiequeen', 99, [], [{ id: 1891, count: 4 }], heal).has(BREAD)).toBe(false);
});

test('a quest item that is a meal heals nothing for the falls', () => {
    const need = withJungleChainBread(new Map([[1891, 4]]), 'junglepotion', 'zombiequeen', 99, [], [{ id: 1891, count: 4 }], heal);
    expect(need.get(BREAD)).toBe(10);
});

test('no bread without the Shilo chain', () => {
    expect(withJungleChainBread(ROPE, 'junglepotion', undefined, 99, [], [], heal).has(BREAD)).toBe(false);
    expect(withJungleChainBread(ROPE, 'zombiequeen', undefined, 99, [], [], heal).has(BREAD)).toBe(false);
});

test('Shilo leaves the three dolmen slots free when the bank has a full load of salmon', async () => {
    const { jungleChainNeeds, mealPlan } = await import('../src/quest/sweep-plan');
    const crossing = jungleChainNeeds('junglepotion', 'zombiequeen')!;
    const bank = [{ id: 329, count: 29 }];
    const food = new Map(crossing.food);
    expect(mealPlan(food, [], bank)).toEqual([{ id: 329, count: 14 }]);
    dropSpareMeals(food, 'zombiequeen', 99);
    expect(mealPlan(food, [], bank)).toEqual([{ id: 329, count: 10 }]);
    expect(mealPlan(food, [], [{ id: BREAD, count: 14 }])).toEqual([{ id: BREAD, count: 10 }]);
    expect(fightMealsShort(fightMeals('zombiequeen', 99), [], mealPlan(food, [], bank))).toBe(0);
    const lower = new Map(crossing.food);
    dropSpareMeals(lower, 'zombiequeen', 60);
    expect(lower).toEqual(crossing.food);
});

test('the zombiequeen sweep counts the 10 bread as its fight meals', () => {
    expect(fightMeals('zombiequeen', 99)).toBe(4);
    expect(fightMealsShort(fightMeals('zombiequeen', 99), [{ id: BREAD, count: 10 }], [])).toBe(0);
    expect(fightMealsShort(fightMeals('zombiequeen', 99), [{ id: BREAD, count: 2 }], [])).toBe(2);
});

test('Nature Spirit and In Search of the Myreque take no meal into the swamp at high Hitpoints, because its ghasts rot them', () => {
    const plan = (quest: string, hitpoints: number) => { const food = needs(presetFor(quest), true, quest); dropSpareMeals(food, quest, hitpoints); return mealIds().reduce((n, id) => n + (food.get(id) ?? 0), 0); };
    expect(plan('druidspirit', 50)).toBe(4);
    expect(plan('druidspirit', 99)).toBe(0);
    expect(plan('routequest', 50)).toBeGreaterThan(0);
    expect(plan('routequest', 99)).toBe(0);
    // The mine keeps its meals.
    expect(plan('hauntedmine', 99)).toBeGreaterThan(0);
});
