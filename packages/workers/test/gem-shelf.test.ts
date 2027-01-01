import { describe, expect, test } from 'bun:test';
import { xpForLevel } from '../../core/src/xp-curve';
import { buyerPlan, type BuyerView, EMERALD, gemsLeft, helperPlan, SHELF_MAX, UNCUT_EMERALD, UNCUT_SAPPHIRE } from '../src/gather/gem-shelf';
import { overstockAdvantage } from '../src/market/ironman-shop-guard';

const view = (o: Partial<BuyerView>): BuyerView => ({ open: true, shelf: {}, held: {}, free: 20, coins: 500, level: 30, xp: 100_000, coming: 0, ...o });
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
    test('the buyer takes what the shelf shows, closes the shop for the cuts, and opens it with the last packet', () => {
        const shelf = { [UNCUT_EMERALD]: 3 };
        expect(buyerPlan(view({ shelf, held: { [UNCUT_EMERALD]: 2 } })).map(a => a.do)).toEqual(['buy', 'buy', 'buy', 'trader', 'cut']);
        expect(buyerPlan(view({ shelf, coming: 2 })).map(a => a.do)).toEqual(['buy']);
        expect(buyerPlan(view({ open: false, held: { [UNCUT_EMERALD]: 3 } })).map(a => a.do)).toEqual(['cut', 'cut', 'trader']);
        expect(buyerPlan(view({ open: false, held: { [UNCUT_EMERALD]: 9 } })).map(a => a.do)).toEqual(['cut', 'cut', 'cut', 'cut', 'trader']);
        expect(buyerPlan(view({ shelf: {} }))).toEqual([]);
        expect(buyerPlan(view({ shelf: {}, held: { [UNCUT_EMERALD]: 3 } })).map(a => a.do)).toEqual(['trader', 'cut', 'cut']);
        expect(buyerPlan(view({ shelf: {}, held: { [UNCUT_EMERALD]: 1 } }))).toEqual([]);
    });
    test('a sale waits until no buy is on its way, and no buy goes out with it', () => {
        const full = { shelf: { [UNCUT_EMERALD]: 3 }, held: { [EMERALD]: 24, [UNCUT_EMERALD]: 1 }, free: 1 };
        expect(buyerPlan(view(full)).map(a => a.do)).toEqual(['sell', 'sell', 'sell']);
        expect(buyerPlan(view(full)).map(a => a.do === 'sell' && [a.amount, a.nth])).toEqual([[10, 0], [10, 10], [5, 20]]);
        expect(buyerPlan(view({ ...full, coming: 1 })).some(a => a.do === 'sell')).toBe(false);
    });
    test('at a low level the pack is filled first and cut in one go', () => {
        const low = { xp: 10_000, shelf: { [UNCUT_EMERALD]: 3 }, held: { [UNCUT_EMERALD]: 6 } };
        expect(buyerPlan(view(low)).map(a => a.do)).toEqual(['buy', 'buy', 'buy']);
        expect(buyerPlan(view({ ...low, shelf: {} }))).toEqual([]);
        expect(buyerPlan(view({ ...low, coins: 20 })).map(a => a.do)).toEqual(['trader', 'cut', 'cut', 'cut', 'cut']);
        expect(buyerPlan(view({ ...low, open: false })).map(a => a.do)).toEqual(['cut', 'cut', 'cut', 'cut', 'cut']);
    });
    test('the last emerald ends the run, and a low level starts with sapphires', () => {
        const goal = xpForLevel(99);
        expect(gemsLeft({ level: 98, xp: goal - 1700 })).toBe(2);
        expect(buyerPlan(view({ xp: goal }))).toEqual([]);
        expect(buyerPlan(view({ level: 25, xp: 5_000, shelf: { [UNCUT_SAPPHIRE]: 1 } }))[0]).toEqual({ do: 'buy', id: UNCUT_SAPPHIRE, amount: 1 });
    });
});
