import { expect, test } from 'bun:test';
import { planMorytaniaPrep, selectFallbackMealMethod } from './morytania-prep';

test('planMorytaniaPrep plans Varrock/Falador shop pre-buys, 4 logs for knife+Mortton, and skips sharks with banked salmon', () => {
    const bank = new Map<number, number>([
        [995, 16164],
        [560, 41],
        [556, 416],
        [590, 1],
        [946, 1],
        [329, 158],
    ]);
    const p = planMorytaniaPrep(id => bank.get(id) ?? 0, 79);
    expect(p.haveSickle).toBe(false);
    expect(p.needSickleMould).toBe(true);
    expect(p.needNails).toBe(true);
    expect(p.needFireStaff).toBe(true);
    expect(p.needChisel).toBe(true);
    expect(p.needTinder).toBe(1);
    expect(p.needLongsword).toBe(true);
    expect(p.needSwords).toBe(2);
    expect(p.needDagger).toBe(true);
    expect(p.needMace).toBe(true);
    expect(p.needWarhammer).toBe(true);
    expect(p.smithWarhammer).toBe(true);
    expect(p.needVials).toBe(2);
    expect(p.needAir).toBe(0);
    expect(p.deathBuyQty).toBe(29);
    expect(p.roadCoins).toBe(370);
    expect(p.logsToChop).toBe(4);
    expect(p.needFallbackSharks).toBe(false);
    // Downstream reserve (5800 + 250 + 50 = 6100) stays unwithdrawn in the bank.
    expect(p.coins - p.varrockWithdrawCoins).toBeGreaterThanOrEqual(1000);
});

test('planMorytaniaPrep requests fallback sharks only when both decent meals and high meals are low', () => {
    const lowFood = new Map<number, number>([[995, 10000], [560, 70], [556, 300], [592, 2], [1511, 2], [590, 1]]);
    const pLow = planMorytaniaPrep(id => lowFood.get(id) ?? 0, 79);
    expect(pLow.needFallbackSharks).toBe(true);
    expect(pLow.needTinder).toBe(0);
    expect(pLow.logsToChop).toBe(0);

    const sharkFood = new Map<number, number>([...lowFood, [385, 20]]);
    expect(planMorytaniaPrep(id => sharkFood.get(id) ?? 0, 79).needFallbackSharks).toBe(false);

    const lowSmith = planMorytaniaPrep(id => lowFood.get(id) ?? 0, 79, 30);
    expect(lowSmith.needWarhammer).toBe(true);
    expect(lowSmith.smithWarhammer).toBe(false);

    // Banked cakes (1891) count as neither QUEST_MEAL_IDS nor PLAIN_FOOD for edgeville_druid/hauntedmine.
    const cakeOnly = new Map<number, number>([...lowFood, [1891, 12], [253, 2]]);
    expect(planMorytaniaPrep(id => cakeOnly.get(id) ?? 0, 79).needFallbackSharks).toBe(true);

    // Even with 40 salmon if somehow PLAIN_FOOD < 5 while missing tarromin (guarded via PLAIN_FOOD sum).
    const needFoodOnlyForTarromin = new Map<number, number>([[995, 10000]]);
    expect(planMorytaniaPrep(id => needFoodOnlyForTarromin.get(id) ?? 0, 63).needFallbackSharks).toBe(true);
});

test('selectFallbackMealMethod selects sharks, lobsters, tuna, or net shrimp by Fishing/Cooking levels and tools', () => {
    const empty = () => 0;
    expect(selectFallbackMealMethod(76, 80, empty)?.kind).toBe('shark');
    expect(selectFallbackMealMethod(74, 55, empty)?.kind).toBe('lobster');
    expect(selectFallbackMealMethod(40, 40, empty)?.kind).toBe('lobster');
    expect(selectFallbackMealMethod(35, 30, empty)?.kind).toBe('tuna');
    expect(selectFallbackMealMethod(20, 15, empty)).toBeNull();
    expect(selectFallbackMealMethod(20, 15, id => (id === 303 ? 1 : 0))?.kind).toBe('shrimp');
});
