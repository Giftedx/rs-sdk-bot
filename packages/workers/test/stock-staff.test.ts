import { expect, test } from 'bun:test';
import { BOW_FLOOR_COINS, CAMP_BOWS_KEPT, bowsForCoins, nextSale, runStockStaff, runStockStaffCli, staffDetail, salePlan, spareBows, stockStaffWanted } from '../src/market/stock-staff';
import { shopUnitPrice } from '../src/market/shop-price';
import { loadItems } from '../../knowledge/src/runtime-catalog';

const own = (o: Record<number, number>) => (id: number) => o[id] ?? 0;
const VARROCK = { x: 3188, z: 3427, level: 0 };

test('live FastHaggis pays the staff and its first natures from bows and platebodies', () => {
    const plan = salePlan(own({ 995: 465, 1115: 10, 847: 354 }), 2_121 - 465)!;
    const coins = Object.entries(plan).reduce((sum, [id, n]) => {
        for (let k = 0; k < n; k++) sum += shopUnitPrice(id === '847' ? 320 : 560, 400, 30, k, 0);
        return sum;
    }, 0);
    expect(coins).toBeGreaterThanOrEqual(1_656);
    expect(plan[847]).toBeGreaterThan(plan[1115]!);
    expect(plan[1115]).toBeLessThanOrEqual(10);
});

test('the item costs of the sale match the catalog', () => {
    const cost = new Map(loadItems().map(i => [i.id, i.cost]));
    expect([cost.get(847), cost.get(1115), cost.get(1387)]).toEqual([320, 560, 1500]);
});

test('a shelf full of other players bows sends the platebodies first', () => {
    expect(nextSale(own({ 847: 10, 1115: 10 }), own({}))).toBe(847);
    expect(nextSale(own({ 847: 10, 1115: 10 }), own({ 847: 8781 }))).toBe(1115);
    expect(nextSale(own({}), own({}))).toBeUndefined();
});

test('the visit runs only in Varrock, without a staff, and when the stock reaches the coins', () => {
    const stock = { 995: 465, 1115: 10, 847: 354 };
    expect(stockStaffWanted({ pos: VARROCK, own: own(stock), coins: 2_121 })).toBe(true);
    expect(stockStaffWanted({ pos: VARROCK, own: own({ 995: 9_000 }), coins: 2_121 })).toBe(true);
    expect(stockStaffWanted({ pos: { x: 2618, z: 3332, level: 0 }, own: own(stock), coins: 2_121 })).toBe(false);
    expect(stockStaffWanted({ pos: VARROCK, own: own({ ...stock, 1387: 1 }), coins: 2_121 })).toBe(false);
    expect(stockStaffWanted({ pos: VARROCK, own: own({ 995: 465, 847: 3 }), coins: 2_121 })).toBe(false);
    expect(stockStaffWanted({ own: own(stock), coins: 2_121 })).toBe(false);
});

test('the entry script passes its own arguments: a live row runs it in process', async () => {
    const entry = await Bun.file(new URL('../../../scripts/route/stock-staff.ts', import.meta.url)).text();
    expect(entry).toContain('runStockStaffCli(process.argv.slice(2))');
    await expect(runStockStaffCli(['Solo', 'plan-46-magic-alch-lundail'])).rejects.toThrow('Usage');
});

test('a play with the staff in the pack ends with no walk and no sale', async () => {
    const s = { tick: () => 5, onTick: () => () => {}, sdk: { getInventory: () => [{ id: 1387, count: 1 }], getState: () => ({ player: { worldX: 3203, worldZ: 3433, level: 0 } }) } };
    expect(await runStockStaff(s as never, 2_121)).toEqual({ ok: true, sold: {}, coins: 0, ticks: 0 });
});

test('an empty shelf is named without the purse, and a lack of coins is not taken for one', () => {
    expect(staffDetail({ ok: false, sold: { 847: 17 }, coins: 2_132, ticks: 68, empty: true })).toBe('no Staff of fire at Zaff after 68 ticks');
    expect(staffDetail({ ok: false, sold: {}, coins: 900, ticks: 40 })).toContain('"coins":900');
    expect(staffDetail({ ok: true, sold: {}, coins: 632, ticks: 67 })).toContain('"ok":true');
});

test('the longbows for a coin shortage are priced at the store floor and stop at the stock', () => {
    expect(BOW_FLOOR_COINS).toBe(shopUnitPrice(320, 400, 30, 11, 0));
    expect(bowsForCoins(1_000, 324)).toBe(32);
    expect(bowsForCoins(50_000, 324)).toBe(324);
    expect(bowsForCoins(-5, 324)).toBe(0);
    expect(spareBows(209)).toBe(209 - CAMP_BOWS_KEPT);
    expect(spareBows(5)).toBe(0);
    // At the arrow shop the three quest rewards are still ahead. 145 casts, 57 spare platebodies.
    const alch = { magicXp: 256_562, plates: 58, done: () => false };
    expect(spareBows(346, alch)).toBe(346 - CAMP_BOWS_KEPT - 88);
    // Horror after the Magic finish leaves 217 casts, with 57 spare platebodies.
    expect(spareBows(346, { ...alch, late: new Set(['Horror from the Deep']) })).toBe(346 - CAMP_BOWS_KEPT - 160);
    expect(spareBows(346, { ...alch, magicXp: 779_137, done: () => true })).toBe(346 - CAMP_BOWS_KEPT - 78);
    expect(spareBows(89 + CAMP_BOWS_KEPT, { ...alch, magicXp: 774_675, done: () => true })).toBe(8);
    expect(spareBows(140 + CAMP_BOWS_KEPT, { ...alch, plates: 0, magicXp: 774_675, done: () => true })).toBe(2);
    expect(spareBows(346, { ...alch, plates: 200 })).toBe(346 - CAMP_BOWS_KEPT);
    expect(spareBows(25, alch)).toBe(0);
});
