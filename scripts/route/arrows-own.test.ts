import { expect, test } from 'bun:test';
import { DRAYNOR_JAIL_GUARD, LUMBRIDGE_CHICKENS, VARROCK_EAST_BANK, VARROCK_WEST_BANK, arrowAssemblyClicks, arrowsOwnFinalBank, freeIronBars, isSafeDraynorTree, planArrowsOwn, postLoweBank, shaftChopMode, shaftLogsStillNeeded } from './arrows-own';
import { nativeArrowProfile } from '../../packages/workers/src/bank-artisan/fletching';
import { parsePen } from '../../packages/workers/src/gather';

test('arrow assembly uses only the batches present while walking and standing', () => {
    const { units } = nativeArrowProfile('iron');
    expect(units).toBe(15);
    for (const cap of [4, 5]) {
        for (let pairs = 0; pairs <= 106 * units; pairs++) {
            const n = cap === 5 ? arrowAssemblyClicks(pairs) : arrowAssemblyClicks(pairs, cap);
            expect(n).toBeLessThanOrEqual(cap);
            expect(n * units).toBeGreaterThanOrEqual(Math.min(pairs, cap * units));
            expect((n - 1) * units).toBeLessThan(pairs);
        }
    }
});

test('the Varrock tree at 3145,3403 uses the server approach from 3139,3410 before knife resets', () => {
    expect(shaftChopMode(7, true)).toBe('chop');
    expect(shaftChopMode(4, true)).toBe('reset');
    expect(shaftChopMode(1, false)).toBe('chop');
});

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

test('the arrowtips take only the iron bars that no later row needs', () => {
    // Seed 14 of hosted run 52716122013: 563 arrows and tips for 105 of the 132 still short, with 4 bars that four quests take.
    const stock = { targetArrows: 695, ironArrows: 563, ironTips: 105, headlessArrows: 0, feathers: 24, arrowShafts: 0, normalLogs: 0 };
    expect(planArrowsOwn(stock)).toMatchObject({ barsToSmith: 2, targetTotalArrows: 698 });
    expect(freeIronBars(4, 4)).toBe(0);
    expect(planArrowsOwn({ ...stock, freeBars: freeIronBars(4, 4) })).toMatchObject({ barsToSmith: 0, targetTotalArrows: 668, headlessTargetTotal: 105 });
    // One bar more than the quests take, then a stock that covers the need.
    expect(planArrowsOwn({ ...stock, freeBars: freeIronBars(5, 4) })).toMatchObject({ barsToSmith: 1, targetTotalArrows: 683 });
    expect(planArrowsOwn({ ...stock, freeBars: freeIronBars(20, 4) })).toMatchObject({ barsToSmith: 2, targetTotalArrows: 698 });
    // Without a tip and a free bar the plan makes nothing.
    expect(planArrowsOwn({ ...stock, ironTips: 0, freeBars: freeIronBars(2, 4) })).toMatchObject({ barsToSmith: 0, targetTotalArrows: 563, logsToCut: 0, needsFeatherSupplies: false });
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
    expect(done.needsFeatherSupplies).toBe(false);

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

test('a partial last batch made from owned parts needs no chicken or logging trip', () => {
    const stock = { targetArrows: 1578, ironArrows: 1500, ironTips: 1590, headlessArrows: 0, feathers: 78, arrowShafts: 90, normalLogs: 0 };
    expect(planArrowsOwn(stock)).toMatchObject({ targetTotalArrows: 1578, feathersTotalTarget: 78, logsToCut: 0 });
    expect(planArrowsOwn({ ...stock, targetArrows: 1542, ironArrows: 1510, feathers: 32 }))
        .toMatchObject({ targetTotalArrows: 1542, feathersTotalTarget: 32, logsToCut: 0 });
    expect(planArrowsOwn({ ...stock, arrowShafts: 78 })).toMatchObject({ targetTotalArrows: 1578, logsToCut: 0 });
    expect(planArrowsOwn({ ...stock, headlessArrows: 78, feathers: 0, arrowShafts: 0 })).toMatchObject({ feathersTotalTarget: 0, logsToCut: 0 });
    expect(planArrowsOwn({ ...stock, feathers: 77 }).feathersTotalTarget).toBeGreaterThan(77);
    expect(planArrowsOwn({ ...stock, arrowShafts: 77 }).logsToCut).toBe(1);
});

test('the feather supply trip counts finished and headless arrows only once', () => {
    const stock = { targetArrows: 1809, ironArrows: 1510, ironTips: 1590, headlessArrows: 0, feathers: 39, arrowShafts: 540, normalLogs: 0 };
    expect(planArrowsOwn(stock)).toMatchObject({ feathersTotalTarget: 300, needsFeatherSupplies: true });
    expect(planArrowsOwn({ ...stock, headlessArrows: 200 })).toMatchObject({ feathersTotalTarget: 100, needsFeatherSupplies: true });
    expect(planArrowsOwn({ ...stock, headlessArrows: 260 })).toMatchObject({ feathersTotalTarget: 39, needsFeatherSupplies: false });
    expect(planArrowsOwn({ ...stock, feathers: 299 })).toMatchObject({ feathersTotalTarget: 299, needsFeatherSupplies: false });
});

test('planArrowsOwn plans one batch for the arrows that Lowe left short, not the spare tips', () => {
    // Live HaggisIron after the Lowe buy with every coin: 1,576 arrows, 1,230 tips, 225 shafts, no feathers.
    const left = planArrowsOwn({ targetArrows: 1578, ironArrows: 1576, ironTips: 1230, headlessArrows: 0, feathers: 0, arrowShafts: 225, normalLogs: 0 });
    expect(left.targetTotalArrows).toBe(1591);
    expect(left.feathersTotalTarget).toBe(15);
    expect(left.barsToSmith).toBe(0);
    expect(left.logsToCut).toBe(0);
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

test("the shop call of runFeathers (no pen) gathers at arrows-own's Lumbridge pen when the shop is skipped", () => {
    expect(parsePen(undefined)).toEqual({ x: LUMBRIDGE_CHICKENS.x, z: LUMBRIDGE_CHICKENS.z });
});

test('postLoweBank and arrowsOwnFinalBank keep in-place assembly at Varrock East Bank instead of Ardougne/West detours', () => {
    const ardySouth = { x: 2655, z: 3283, level: 0 };
    expect(postLoweBank(ardySouth, true)).toEqual(VARROCK_EAST_BANK);
    expect(postLoweBank(ardySouth, false)).toEqual(ardySouth);
    expect(postLoweBank(VARROCK_WEST_BANK, true)).toEqual(VARROCK_WEST_BANK);

    expect(arrowsOwnFinalBank(VARROCK_EAST_BANK, { barsToSmith: 0, logsToCut: 0, needsFeatherSupplies: false })).toEqual(VARROCK_EAST_BANK);
    expect(arrowsOwnFinalBank(VARROCK_EAST_BANK, { barsToSmith: 0, logsToCut: 1, needsFeatherSupplies: false })).toEqual(VARROCK_WEST_BANK);
    expect(arrowsOwnFinalBank(VARROCK_EAST_BANK, { barsToSmith: 0, logsToCut: 0, needsFeatherSupplies: true })).toEqual(VARROCK_WEST_BANK);
    expect(arrowsOwnFinalBank(VARROCK_EAST_BANK, { barsToSmith: 1, logsToCut: 0, needsFeatherSupplies: false })).toEqual(VARROCK_WEST_BANK);
});
