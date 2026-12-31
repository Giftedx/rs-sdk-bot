import { expect, test } from 'bun:test';
import { levelForXp } from '../../core/src/xp-curve';
import { smithRecipe } from '../src/bank-artisan';
import {
    barsAfterTrade, deliveryOf, FULL_SMITH_STOCK, helperTotals, parseSmithStock, productsToHandOver, RELAY_BARS, RELAY_HAMMER, relayTotals,
    SMITH_GIVERS, smithLoads, type SmithStock,
} from '../src/logistics/smithing-relay';

const XP: Record<number, number> = { [RELAY_BARS.bronze]: 312.5, [RELAY_BARS.iron]: 625, [RELAY_BARS.steel]: 937.5, [RELAY_BARS.mithril]: 1250, [RELAY_BARS.adamantite]: 1562.5 };
const FALLBACK: SmithStock = { steel: 200, mithril: 200, adamantite: 345 };

for (const [name, stock] of [['full', FULL_SMITH_STOCK], ['fallback', FALLBACK]] as const) {
    test(`${name} plan: each item has its level, each load fits, and the bars end at 99`, () => {
        const loads = smithLoads(stock);
        let xp = 0;
        for (const [li, load] of loads.entries()) {
            for (const r of load) {
                expect(levelForXp(xp)).toBeGreaterThanOrEqual(r.level);
                expect(smithRecipe(r.product)).toMatchObject({ bar: r.bar, bars: r.bars });
                // Make 5 stops early only when the bars run out, so 2 to 4 items need no bar of the same kind behind them.
                const barsOfKind = barsAfterTrade(loads, li).get(r.bar)!;
                if (r.count > 1 && r.count < 5) expect(barsOfKind - r.bars * r.count).toBeLessThan(r.bars);
                xp += XP[r.bar]! * r.bars * r.count;
            }
            const slots = 1 + [...barsAfterTrade(loads, li).values()].reduce((a, b) => a + b, 0);
            expect(slots).toBeLessThanOrEqual(28);
        }
        expect(levelForXp(xp)).toBe(99);
        const total = new Map(relayTotals(loads).map(t => [t.id, t.count]));
        expect(total.get(RELAY_HAMMER)).toBe(1);
        expect(total.get(RELAY_BARS.bronze)).toBe(15);
        expect(total.get(RELAY_BARS.iron)).toBe(39);
        expect(total.get(RELAY_BARS.steel)).toBeLessThanOrEqual(stock.steel);
        expect(total.get(RELAY_BARS.mithril)).toBeLessThanOrEqual(stock.mithril);
        expect(total.get(RELAY_BARS.adamantite)).toBeLessThanOrEqual(stock.adamantite);
        for (const [id, count] of total) {
            const split = Array.from({ length: SMITH_GIVERS }, (_, i) => helperTotals(loads, i).find(t => t.id === id)?.count ?? 0);
            expect(split.reduce((a, b) => a + b, 0)).toBe(count);
        }
    });
}

test('the smith holds one bar of the next load, so a delivery is one bar short of its own load', () => {
    const loads = smithLoads();
    expect(deliveryOf(loads, 0)).toEqual([{ id: RELAY_HAMMER, count: 1 }, { id: RELAY_BARS.bronze, count: 15 }, { id: RELAY_BARS.iron, count: 10 }]);
    expect(deliveryOf(loads, 1)).toEqual([{ id: RELAY_BARS.iron, count: 25 }]);
    expect(deliveryOf(loads, 2)).toEqual([{ id: RELAY_BARS.steel, count: 21 }, { id: RELAY_BARS.iron, count: 4 }].reverse());
});

test('a stock that cannot reach level 99 is refused', () => {
    expect(() => smithLoads({ steel: 95, mithril: 0, adamantite: 340 })).toThrow('cannot reach level 99');
    expect(parseSmithStock(undefined)).toEqual(FULL_SMITH_STOCK);
    expect(parseSmithStock('200,200,345')).toEqual(FALLBACK);
    expect(() => parseSmithStock('200,200')).toThrow('bad smithing stock');
});

test('the smith hands over only the kinds that must go, the largest first, and leaves one packet for the accept', () => {
    const inv = [RELAY_HAMMER, RELAY_BARS.iron, 1205, 1205, 1321, 1337, 1337, 1117, 1335, 1335, 1335].map(id => ({ id }));
    const keep = new Set<number>([RELAY_HAMMER, RELAY_BARS.iron]);
    expect(productsToHandOver(inv, keep, 25)).toEqual([1335, 1205, 1337, 1321]);
    expect(productsToHandOver([{ id: RELAY_HAMMER }], keep, 25)).toEqual([]);
});
