import { expect, test } from 'bun:test';
import { planSmithFurnaceLoop } from '../src/bank-artisan/smithing';
import { MINING_SITES, computeMineTripGoal } from '../src/gather/mining';
import { xpForLevel } from '../../core/src/xp-curve';

test('planSmithFurnaceLoop sizes iron bars and platebodies to reach 99 while reserving 119 bars', () => {
    const xp87 = xpForLevel(87);
    const plan = planSmithFurnaceLoop({
        xpNow: xp87,
        targetLevel: 99,
        barsHave: 0,
        oresHave: 0,
        reserveIronBars: 119,
        barType: 'iron',
    });
    expect(plan.platesToSmith).toBeGreaterThan(0);
    expect(plan.ironBarsToSmelt).toBe(119 + plan.platesToSmith * 5);
    expect(plan.ironOresNeeded).toBe(plan.ironBarsToSmelt * 2);
    expect(plan.coalNeeded).toBe(0);
    const gained = plan.ironBarsToSmelt * 312.5 + plan.platesToSmith * 3125;
    expect(xp87 + gained).toBeGreaterThanOrEqual(xpForLevel(99));
});

test('planSmithFurnaceLoop uses existing banked bars and ores and skips when already satisfied', () => {
    const done = planSmithFurnaceLoop({
        xpNow: xpForLevel(99),
        targetLevel: 99,
        barsHave: 119,
        oresHave: 0,
        reserveIronBars: 119,
        barType: 'iron',
    });
    expect(done.ironBarsToSmelt).toBe(0);
    expect(done.platesToSmith).toBe(0);
    expect(done.ironOresNeeded).toBe(0);

    const partial = planSmithFurnaceLoop({
        xpNow: xpForLevel(98),
        targetLevel: 99,
        barsHave: 139,
        oresHave: 40,
        reserveIronBars: 119,
        barType: 'iron',
    });
    expect(partial.ironBarsToSmelt + 139 - partial.platesToSmith * 5).toBeGreaterThanOrEqual(119);
    expect(partial.ironOresNeeded).toBe(Math.max(0, partial.ironBarsToSmelt * 2 - 40));
});

test('planSmithFurnaceLoop plans steel platebodies plus reserved iron bars cleanly', () => {
    const xp95 = xpForLevel(95);
    const plan = planSmithFurnaceLoop({
        xpNow: xp95,
        targetLevel: 99,
        barsHave: 0,
        ironBarsHave: 0,
        oresHave: 0,
        coalHave: 0,
        reserveIronBars: 119,
        barType: 'steel',
    });
    expect(plan.ironBarsToSmelt).toBe(119);
    expect(plan.steelBarsToSmelt).toBe(plan.platesToSmith * 5);
    expect(plan.coalNeeded).toBe(plan.steelBarsToSmelt * 2);
    expect(plan.ironOresNeeded).toBe(119 * 2 + plan.steelBarsToSmelt);
    const gained = plan.ironBarsToSmelt * 312.5 + plan.steelBarsToSmelt * 437.5 + plan.platesToSmith * 4687.5;
    expect(xp95 + gained).toBeGreaterThanOrEqual(xpForLevel(99));
});

test('computeMineTripGoal keeps a gem buffer slot on multi-ore trips and includes mining-guild-coal', () => {
    expect(computeMineTripGoal(25, 100)).toBe(24);
    expect(computeMineTripGoal(25, 1)).toBe(1);
    expect(computeMineTripGoal(1, 5)).toBe(1);
    expect(computeMineTripGoal(0, 5)).toBe(0);
    expect(MINING_SITES.some(s => s.key === 'mining-guild-coal')).toBe(true);
});
