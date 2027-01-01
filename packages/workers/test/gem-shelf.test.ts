import { describe, expect, test } from 'bun:test';
import { xpForLevel } from '../../core/src/xp-curve';
import { buyerPlan, type BuyerView, EMERALD, gemsLeft, helperPlan, SHELF_MAX, UNCUT_EMERALD, UNCUT_SAPPHIRE } from '../src/gather/gem-shelf';
import { overstockAdvantage } from '../src/market/ironman-shop-guard';

const view = (o: Partial<BuyerView>): BuyerView => ({ open: true, shelf: {}, held: {}, free: 20, coins: 500, level: 30, xp: 10_000, dry: 0, ...o });
const TRADER = { sell: 1000, delta: 30 };

describe('the gem shelf', () => {
    test('no emerald or sapphire of a full helper shelf counts as a shop saving, and the next unit does', () => {
        expect(overstockAdvantage(50, TRADER, 1, SHELF_MAX, 5)).toBe(0);
        expect(overstockAdvantage(25, TRADER, 1, SHELF_MAX, 5)).toBe(0);
        expect(overstockAdvantage(50, TRADER, 1, SHELF_MAX + 1, 1)).toBeGreaterThan(0);
    });
    test('the helper fills the shelf to the limit, counts clicks on their way, and waits without the buyer', () => {
        const v = { open: true, shelf: { [UNCUT_EMERALD]: 1, [UNCUT_SAPPHIRE]: 1 }, stock: { [UNCUT_EMERALD]: 100, [UNCUT_SAPPHIRE]: 3 }, pending: {}, buyer: true };
        expect(helperPlan(v)).toHaveLength(SHELF_MAX - 1);
        expect(helperPlan({ ...v, pending: { [UNCUT_EMERALD]: 1 } })).toHaveLength(SHELF_MAX - 2);
        expect(helperPlan({ ...v, buyer: false })).toEqual([]);
        expect(helperPlan({ ...v, open: false })).toEqual([{ do: 'trader' }]);
    });
    test('the helper takes the units of another player off the shelf, and the buyer waits for that', () => {
        const shelf = { [UNCUT_EMERALD]: SHELF_MAX + 2, [UNCUT_SAPPHIRE]: 1 };
        expect(helperPlan({ open: true, shelf, stock: { [UNCUT_EMERALD]: 9 }, pending: {}, buyer: true })).toEqual([{ do: 'buy', id: UNCUT_EMERALD, amount: 1 }]);
        expect(buyerPlan(view({ shelf })).some(a => a.do === 'buy')).toBe(false);
    });
    test('the buyer sells and buys with the shop open, closes it for the cuts, and opens it with the last packet', () => {
        expect(buyerPlan(view({ held: { [EMERALD]: 27 }, free: 0 })).map(a => a.do)).toEqual(['sell', 'sell', 'sell', 'buy']);
        expect(buyerPlan(view({ held: { [UNCUT_EMERALD]: 26 }, free: 0 })).map(a => a.do)).toEqual(['trader', 'cut', 'cut', 'cut', 'cut']);
        expect(buyerPlan(view({ open: false, held: { [UNCUT_EMERALD]: 9 } })).map(a => a.do)).toEqual(['cut', 'cut', 'cut', 'cut', 'cut']);
        expect(buyerPlan(view({ open: false, held: { [UNCUT_EMERALD]: 2 } })).map(a => a.do)).toEqual(['cut', 'cut', 'trader']);
    });
    test('the last emerald ends the run, and a low level starts with sapphires', () => {
        const goal = xpForLevel(99);
        expect(gemsLeft({ level: 98, xp: goal - 1700 })).toBe(2);
        expect(buyerPlan(view({ xp: goal }))).toEqual([]);
        expect(buyerPlan(view({ level: 25, xp: 5_000 })).at(-1)).toEqual({ do: 'buy', id: UNCUT_SAPPHIRE, amount: 1 });
    });
});
