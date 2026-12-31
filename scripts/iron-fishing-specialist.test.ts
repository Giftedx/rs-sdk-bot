import { expect, test } from 'bun:test';
import { featherCost, feathersFor, feathersShort, saleValue, XP_PER_FEATHER } from './iron-fishing-specialist';
import { xpForLevel } from '../packages/core/src/xp-curve';

test('a feather gets dearer as the shelf empties, and coins buy what they pay for', () => {
    expect(featherCost(1, 1_500)).toBe(2);
    expect(featherCost(200, 1_500)).toBeGreaterThan(2 * featherCost(100, 1_500));
    expect(featherCost(10, 1_300)).toBeGreaterThan(featherCost(10, 1_500));
    for (const coins of [0, 1, 2, 500, 1_363]) {
        const n = feathersFor(coins, 1_500);
        expect(featherCost(n, 1_500)).toBeLessThanOrEqual(coins);
        expect(featherCost(n + 1, 1_500)).toBeGreaterThan(coins);
    }
    expect(feathersFor(1_000_000, 40)).toBe(40);
});

test('the shop pays 70% for the first fish and less for each one on the shelf', () => {
    expect(saleValue(1, 200)).toBe(140);
    expect(saleValue(2, 100)).toBe(139);
    expect(saleValue(3, 200, 5)).toBe(saleValue(8, 200) - saleValue(5, 200));
    expect(saleValue(1, 100, 90)).toBe(10);
});

test('the feathers short cover the way to 99 and never fall below zero', () => {
    const goal = xpForLevel(99);
    expect(feathersShort(goal - 100 * XP_PER_FEATHER, 0)).toBe(106);
    expect(feathersShort(goal - 100 * XP_PER_FEATHER, 106)).toBe(0);
    expect(feathersShort(goal, 50)).toBe(0);
});
