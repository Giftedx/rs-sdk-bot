import { expect, test } from 'bun:test';
import { craftingEdgeKitName, resolveSupplierKitPlan } from '../packages/workers/src/logistics/specialist-supply';
import { CRAFTING_EDGE_KITS, craftingStones, type CraftingStones } from '../packages/core/src/specialist-boards';
import { edgeGems, edgeGive, EDGE_GIVE, EDGE_GEMS, FIRST_LOAD, opalCuts, planEdgeCuts } from './crafting-edge-route';
import { goalXp, levelForXp, xpForLevel } from './fast-skills-lib';

const ladder = EDGE_GEMS.flatMap(g => Array.from({ length: g.count }, () => g.xp));

const KITS = Object.keys(CRAFTING_EDGE_KITS) as CraftingStones[];

test('the supplier hands over the kit that the route expects', () => {
    for (const stones of KITS) {
        expect(resolveSupplierKitPlan(craftingEdgeKitName(stones)).legs[0]!.kit.map(k => ({ id: k.id, count: k.count }))).toEqual([...edgeGive(edgeGems(stones))]);
    }
    expect(EDGE_GIVE).toEqual(edgeGive(edgeGems('222')));
    expect(craftingStones(undefined)).toBe('222');
    expect(() => craftingStones('205')).toThrow(/no kit of the Crafting run/);
});

test('each gem tier is unlocked by the tiers before it, and the ladder passes level 99 with a stone to spare', () => {
    for (const stones of KITS) {
        const gems = edgeGems(stones);
        let xp = xpForLevel(15);
        for (const g of gems) {
            expect(levelForXp(xp)).toBeGreaterThanOrEqual(g.level);
            xp += g.xp * g.count;
        }
        // One lost dragonstone must not end the run below 99.
        expect(xp - gems.at(-1)!.xp).toBeGreaterThanOrEqual(goalXp());
    }
});

test('the bank click goes only on a tick that leaves no level message in the queue', () => {
    const at90 = 536_412;
    const gems = Array.from({ length: 60 }, () => 3437.5);
    expect(planEdgeCuts(at90, goalXp() * 2, gems, 0, 1).bank).toBe(false);
    let xp = xpForLevel(15) + 2 * 812.5 + 2 * 1250, i = 4, held = 26, boxes = 0, ticks = 0, banks = 0;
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
    expect(ticks).toBeLessThanOrEqual(98);
});

test('opals are cut only below level 15, and never more than can be needed', () => {
    expect(opalCuts(1860, 9, 5)).toBe(0);
    expect(opalCuts(1700, 9, 5)).toBe(1);
    expect(opalCuts(1200, 9, 5)).toBe(2);
    expect(opalCuts(0, 13, 3)).toBe(3);
});

test('the kit fits in the pack that is free after four drops and nine offers, and the first load in the pack', () => {
    const slots = EDGE_GIVE.reduce((n, g) => n + (EDGE_GEMS.some(e => e.certId === g.id) ? 1 : g.count), 0);
    expect(slots).toBe(23);
    // The helper offers five types, then four with its accept.
    expect(EDGE_GIVE.length).toBeLessThanOrEqual(9);
    // The withdrawals, the walk that closes the bank and one cut share the five packets of a tick.
    expect(FIRST_LOAD.length).toBe(3);
    // The emeralds and rubies must all fit, and the diamonds fill the rest of the pack.
    const load = EDGE_GEMS.filter(g => FIRST_LOAD.includes(g.id) && g.level < 43);
    expect(2 + load.reduce((n, g) => n + g.count, 0)).toBeLessThan(28);
});
