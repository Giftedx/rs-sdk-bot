import { expect, test } from 'bun:test';
import { resolveSupplierKitPlan } from '../packages/workers/src/logistics/specialist-supply';
import { EDGE_GIVE, EDGE_GEMS, EDGE_RESERVE_OPALS, opalCuts, planEdgeCuts } from './crafting-edge-route';
import { goalXp, levelForXp } from './fast-skills-lib';

const ladder = EDGE_GEMS.flatMap(g => Array.from({ length: g.count }, () => g.xp));

test('the supplier hands over the kit that the route expects', () => {
    expect(resolveSupplierKitPlan('crafting-edge').legs[0]!.kit.map(k => ({ id: k.id, count: k.count }))).toEqual([...EDGE_GIVE]);
});

test('each gem tier is unlocked by the tiers before it, and the ladder passes level 99', () => {
    let xp = 3105;
    for (const g of EDGE_GEMS) {
        expect(levelForXp(xp)).toBeGreaterThanOrEqual(g.level);
        xp += g.xp * g.count;
    }
    expect(xp).toBeGreaterThanOrEqual(goalXp());
});

test('the bank click goes only on a tick that leaves no level message in the queue', () => {
    const at90 = 536_412;
    const gems = Array.from({ length: 60 }, () => 3437.5);
    expect(planEdgeCuts(at90, goalXp() * 2, gems, 0, 1).bank).toBe(false);
    let xp = 3105 + 3 * 1250 + 1687.5, i = 4, held = 27, boxes = 0, ticks = 0, banks = 0;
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
            // The bank tick: two cuts, only of gems that were in the pack.
            const first = Math.min(2, held);
            let up = 0;
            for (const gain of ladder.slice(i, i + first)) {
                if (levelForXp(xp + gain) > levelForXp(xp)) up++;
                xp += gain;
            }
            i += first;
            held = Math.min(27, ladder.length - i + first) - first;
            boxes = Math.max(0, up - 1);
            ticks++;
            continue;
        }
        expect(xp).toBeGreaterThanOrEqual(before);
        boxes = Math.max(0, boxes + gained - 1);
    }
    expect(banks).toBeGreaterThanOrEqual(10);
    expect(ticks).toBeLessThanOrEqual(97);
});

test('opals are cut only below level 20', () => {
    expect(opalCuts(3105, 9, 5)).toBe(0);
    expect(opalCuts(2900, 9, 5)).toBe(1);
    expect(opalCuts(0, 18, 3)).toBe(3);
});

test('the first bank load fits in the pack when the reserve opals are in it', () => {
    const noted = EDGE_GEMS.filter(g => g.certId !== undefined && g.level < 55).reduce((n, g) => n + g.count, 0);
    const unnoted = EDGE_GEMS.filter(g => g.certId === undefined).reduce((n, g) => n + g.count, 0);
    expect(1 + EDGE_RESERVE_OPALS + noted + unnoted).toBeLessThanOrEqual(28);
});
