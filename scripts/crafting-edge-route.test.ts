import { expect, test } from 'bun:test';
import { resolveSupplierKitPlan } from '../packages/workers/src/logistics/specialist-supply';
import { EDGE_GIVE, EDGE_NOTED_GEMS, opalCuts, planEdgeCuts } from './crafting-edge-route';
import { goalXp, levelForXp } from './fast-skills-lib';

const ladder = EDGE_NOTED_GEMS.flatMap(g => Array.from({ length: g.count }, () => g.xp));

test('the supplier hands over the kit that the route expects', () => {
    expect(resolveSupplierKitPlan('crafting-edge').legs[0]!.kit.map(k => ({ id: k.id, count: k.count }))).toEqual([...EDGE_GIVE]);
});

test('each gem tier is unlocked by the tiers before it, and the ladder passes level 99', () => {
    let xp = 3105;
    for (const g of EDGE_NOTED_GEMS) {
        expect(levelForXp(xp)).toBeGreaterThanOrEqual(g.level);
        xp += g.xp * g.count;
    }
    expect(xp).toBeGreaterThanOrEqual(goalXp());
});

test('the bank click goes only on a tick that leaves no level message in the queue', () => {
    const at90 = 536_412;
    const gems = Array.from({ length: 60 }, () => 3437.5);
    expect(planEdgeCuts(at90, goalXp() * 2, gems, 0, 1).bank).toBe(false);
    let xp = 3105, i = 0, held = 27, boxes = 0, ticks = 0, banks = 0;
    for (; ticks < 200; ticks++) {
        const plan = planEdgeCuts(xp, goalXp(), ladder.slice(i), held, boxes);
        const before = xp;
        let gained = 0;
        for (const gain of ladder.slice(i, i + plan.cuts)) {
            if (levelForXp(xp + gain) > levelForXp(xp)) gained++;
            xp += gain;
        }
        i += plan.cuts;
        held -= plan.cuts;
        if (xp >= goalXp()) break;
        if (plan.bank) {
            expect(boxes + gained).toBe(0);
            expect(plan.cuts).toBeLessThanOrEqual(4);
            banks++;
            held = 27;
        }
        expect(xp).toBeGreaterThanOrEqual(before);
        boxes = Math.max(0, boxes + gained - 1);
    }
    expect(banks).toBeGreaterThanOrEqual(10);
    expect(ticks).toBeLessThanOrEqual(105);
});

test('opals are cut only below level 20', () => {
    expect(opalCuts(3105, 9, 5)).toBe(0);
    expect(opalCuts(2900, 9, 5)).toBe(1);
    expect(opalCuts(0, 18, 3)).toBe(3);
});
