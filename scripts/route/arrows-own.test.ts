import { expect, test } from 'bun:test';
import { DRAYNOR_JAIL_GUARD, featherPrice, featherShopBuy, isSafeDraynorTree, planArrowsOwn, shaftLogsStillNeeded } from './arrows-own';

test('shaftLogsStillNeeded counts shafts without feathers: the Varrock-first route chops before it gathers feathers', () => {
    const base = { targetTotalArrows: 150, ironArrows: 0, headless: 0 };
    expect(shaftLogsStillNeeded({ ...base, shafts: 150 })).toBe(0);
    expect(shaftLogsStillNeeded({ ...base, shafts: 135 })).toBe(1);
    expect(shaftLogsStillNeeded({ ...base, headless: 100, shafts: 40 })).toBe(1);
    expect(shaftLogsStillNeeded({ ...base, ironArrows: 50, headless: 100, shafts: 0 })).toBe(0);
});

test('planArrowsOwn requires 106 bars and 1,590 shafts/feathers for 1,578 iron arrows from scratch', () => {
    const plan = planArrowsOwn({
        targetArrows: 1578,
        ironArrows: 0,
        ironTips: 0,
        headlessArrows: 0,
        feathers: 0,
        arrowShafts: 0,
        normalLogs: 0,
    });
    expect(plan.barsToSmith).toBe(106);
    expect(plan.targetTotalArrows).toBe(1590);
    expect(plan.headlessTargetTotal).toBe(1590);
    expect(plan.feathersTotalTarget).toBe(1590);
    expect(plan.shaftsTotalTarget).toBe(1590);
    expect(plan.logsToCut).toBe(106);
});

test('planArrowsOwn accounts for partial supplies and exits cleanly when target is met', () => {
    const done = planArrowsOwn({
        targetArrows: 1578,
        ironArrows: 1578,
        ironTips: 0,
        headlessArrows: 0,
        feathers: 0,
        arrowShafts: 0,
        normalLogs: 0,
    });
    expect(done.barsToSmith).toBe(0);
    expect(done.logsToCut).toBe(0);

    const partial = planArrowsOwn({
        targetArrows: 1578,
        ironArrows: 78,
        ironTips: 1500,
        headlessArrows: 300,
        feathers: 500,
        arrowShafts: 150,
        normalLogs: 0,
    });
    expect(partial.barsToSmith).toBe(0);
    expect(partial.targetTotalArrows).toBe(1578);
    expect(partial.headlessTargetTotal).toBe(1200);
    expect(partial.feathersTotalTarget).toBe(1200);
    expect(partial.logsToCut).toBe(Math.ceil((1200 - 150) / 15));
});

test('isSafeDraynorTree accepts safe Draynor normal trees and rejects jail guard zone', () => {
    expect(isSafeDraynorTree({
        x: 3083,
        z: 3242,
        name: 'Tree',
        reachable: true,
        optionsWithIndex: [{ text: 'Chop down' }],
    })).toBe(true);

    expect(isSafeDraynorTree({
        x: DRAYNOR_JAIL_GUARD.x - 10,
        z: DRAYNOR_JAIL_GUARD.z,
        name: 'Tree',
        reachable: true,
        optionsWithIndex: [{ text: 'Chop down' }],
    })).toBe(false);

    expect(isSafeDraynorTree({
        x: 3085,
        z: 3235,
        name: 'Willow',
        reachable: true,
        optionsWithIndex: [{ text: 'Chop down' }],
    })).toBe(false);
});

test("featherPrice follows Gerrant's shelf: 2 gp at the base stock, 1 gp more each 50 below it, at most 12 gp", () => {
    expect(featherPrice(1000)).toBe(2);
    expect(featherPrice(951)).toBe(2);
    expect(featherPrice(950)).toBe(3);
    expect(featherPrice(500)).toBe(12);
    expect(featherPrice(0)).toBe(12);
    expect(featherPrice(1200)).toBe(2);
});

test('featherShopBuy buys up to the need, the shelf and the coin budget', () => {
    // 50 at 2 gp, then 50 at 3 gp.
    expect(featherShopBuy(1000, 100, 1_000_000)).toEqual({ count: 100, cost: 250 });
    expect(featherShopBuy(1000, 100, 101)).toEqual({ count: 50, cost: 100 });
    expect(featherShopBuy(30, 100, 1_000_000)).toEqual({ count: 30, cost: 360 });
    expect(featherShopBuy(0, 100, 1_000_000)).toEqual({ count: 0, cost: 0 });
    // The full 1,000 shelf costs 9,250 gp: 3,250 for the first 500, 12 gp each after.
    expect(featherShopBuy(1000, 1450, 1_000_000)).toEqual({ count: 1000, cost: 9250 });
});
