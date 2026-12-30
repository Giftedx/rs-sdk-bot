import { emptyShelfOf, noteShelf } from '../src/shop-seen';
import { describe, expect, test } from 'bun:test';
import { installShopBuyBatch, installShopBuyRecord, installShopTradeResend, SHOP_LOST_TICKS, tickPackets, TRADE_DROPPED_TICKS, tradeClickDropped } from '../src/shop-open';

function shop(opts: { opensOnClick: number; dialog?: boolean; keeperGone?: boolean }) {
    let tick = 100;
    const clicks: number[] = [];
    const listeners = new Set<() => void>();
    const state = {
        player: { worldX: 3013, worldZ: 3204, level: 0 },
        shop: { isOpen: false },
        dialog: { isOpen: opts.dialog === true },
        nearbyNpcs: opts.keeperGone ? [] : [{ index: 436, name: 'Wydin', x: 3012, z: 3206, reachable: true }],
    };
    class Sdk {
        getState() { return state; }
        async sendInteractNpc(npc: number, _option = 1) {
            clicks.push(npc);
            if (clicks.length >= opts.opensOnClick) state.shop.isOpen = true;
            return { success: true, message: '' };
        }
    }
    const sdk = new Sdk();
    const step = () => { tick++; for (const cb of [...listeners]) cb(); };
    const bot = {
        async openShop() {
            await sdk.sendInteractNpc(436, 3);
            for (let i = 0; i < 25 && !state.shop.isOpen; i++) { step(); await Promise.resolve(); }
            return { success: state.shop.isOpen, message: '' };
        },
    };
    const s = { sdk, bot, tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); } };
    installShopTradeResend(s as never);
    return { s, sdk, clicks, listeners, ticks: () => tick - 100 };
}

describe('a dropped Trade click is sent again (route chain 51583938254 seed 12)', () => {
    test('the shop opens on the second click after a few still ticks', async () => {
        const run = shop({ opensOnClick: 2 });
        expect((await run.s.bot.openShop()).success).toBe(true);
        expect(run.clicks).toEqual([436, 436]);
        expect(run.ticks()).toBeLessThanOrEqual(TRADE_DROPPED_TICKS + 1);
        expect(run.listeners.size).toBe(0);
        expect(Object.hasOwn(run.sdk, 'sendInteractNpc')).toBe(false);
    });

    test('a shop that opens at once gets one click', async () => {
        const run = shop({ opensOnClick: 1 });
        await run.s.bot.openShop();
        expect(run.clicks).toEqual([436]);
    });

    test('an open dialog or a keeper out of view gets no second click', async () => {
        for (const opts of [{ opensOnClick: 9, dialog: true }, { opensOnClick: 9, keeperGone: true }]) {
            const run = shop(opts);
            expect((await run.s.bot.openShop()).success).toBe(false);
            expect(run.clicks).toEqual([436]);
        }
    });

    test('a walking player waits, and the resends have an end', () => {
        expect(tradeClickDropped(110, { sentAt: 100, movedAt: 109, resent: 0 }, false)).toBe(false);
        expect(tradeClickDropped(113, { sentAt: 100, movedAt: 109, resent: 0 }, false)).toBe(true);
        expect(tradeClickDropped(200, { sentAt: 100, movedAt: 109, resent: 4 }, false)).toBe(false);
    });
});

/** A server that handles five Buy clicks a tick, and gives what the shelf, the coins and the pack allow. */
function shelf(opts: { count?: number; coins?: number; refuse?: boolean; items?: number; /** another player takes this many before the first click */ rival?: number } = {}) {
    let tick = 100, coins = opts.coins ?? 1e6, held = 0;
    const row = { id: 884, name: 'Iron arrow', slot: 1, count: opts.count ?? 1500 };
    const state = { shop: { isOpen: true, shopItems: [row, { id: 1, name: 'Iron arrowtips', slot: 2, count: 5 }] } };
    const clicks: [number, number][] = [], queue: number[] = [];
    let singles = 0;
    const step = () => {
        tick++;
        if (tick === 101) row.count -= opts.rival ?? 0;
        for (const n of queue.splice(0, 5)) {
            const got = Math.min(n, row.count, coins);
            row.count -= got; coins -= got; held += got;
        }
    };
    const sdk = {
        getState: () => state,
        getInventory: () => [...Array(opts.items ?? 0).fill({ id: 2, name: 'Coal', count: 1 }), ...(held ? [{ id: 884, name: 'Iron arrow', count: held }] : [])],
        async sendShopBuy(slot: number, n: number) {
            if (opts.refuse) return { success: false, message: 'Iron Man shop guard: no' };
            clicks.push([slot, n]); queue.push(n);
            return { success: true, message: '' };
        },
        async waitForCondition(done: () => boolean) {
            for (let i = 0; i < 12; i++) { step(); if (done()) return state; }
            throw Error('timeout');
        },
    };
    const bot = { async buyFromShop() { singles++; return { success: true, message: 'sdk' }; } };
    const s = { sdk, bot, tick: () => tick };
    installShopBuyBatch(s as never);
    return { buy: (bot.buyFromShop as unknown as (t: unknown, n?: number) => Promise<any>), clicks, singles: () => singles, ticks: () => tick - 100 };
}

describe('the Buy clicks of one tick go together', () => {
    test('859 arrows take 18 ticks and 90 clicks, not 90 ticks', async () => {
        const run = shelf();
        expect(await run.buy(/^iron arrow$/i, 859)).toMatchObject({ success: true, amountBought: 859, message: 'Bought Iron arrow x859' });
        expect(run.clicks).toHaveLength(85 + 1 + 4);
        expect(run.clicks.every(([slot]) => slot === 1)).toBe(true);
        expect(run.ticks()).toBe(18);
        expect(run.singles()).toBe(0);
    });

    test('a shelf, a purse or a pack that ends gives a partial buy, with no wait for the rest', async () => {
        for (const opts of [{ count: 73 }, { coins: 73 }]) {
            const run = shelf(opts);
            expect(await run.buy('Iron arrow', 500)).toMatchObject({ success: false, partial: true, amountBought: 73, reason: 'partial_fill' });
            expect(run.ticks()).toBeLessThanOrEqual(5);
        }
    });

    test('a shelf that another player empties in the tick of the clicks ends the wait', async () => {
        // Replay 52697655284, seed 8, tick 2545: Betty showed 129 Mind runes and had 1 left when the clicks arrived.
        const run = shelf({ count: 129, rival: 129 });
        expect(await run.buy('Iron arrow', 80)).toMatchObject({ success: false, amountBought: 0 });
        expect(run.clicks).toHaveLength(5);
        expect(run.ticks()).toBe(SHOP_LOST_TICKS);
    });

    test('a refused click buys nothing and says why', async () => {
        expect(await shelf({ refuse: true }).buy('Iron arrow', 50)).toMatchObject({ success: false, amountBought: 0, message: 'Iron Man shop guard: no' });
    });

    test('one click, an unknown item, a full pack and a bad amount go to the SDK', async () => {
        const run = shelf();
        for (const [t, n] of [['Iron arrow', 10], ['Iron arrow', undefined], ['Rune arrow', 50], ['Iron arrow', -3], ['Iron arrow', 5000]] as const) await run.buy(t, n);
        expect(run.singles()).toBe(5);
        const full = shelf({ items: 28 });
        await full.buy('Iron arrow', 50);
        expect(full.singles()).toBe(1);
        expect([...run.clicks, ...full.clicks]).toEqual([]);
    });

    test('the clicks of one tick', () => {
        expect(tickPackets(300)).toEqual([10, 10, 10, 10, 10]);
        expect(tickPackets(28)).toEqual([10, 10, 5, 1, 1]);
        expect(tickPackets(0)).toEqual([]);
    });
});

test('each purchase prints its shelf, and the units that did not come stay known for the restock wait', async () => {
    const inventory = [{ id: 995, name: 'Coins', count: 100, slot: 0 }], state = { shop: { isOpen: true, title: "Jiminua's Jungle Store.", shopItems: [{ slot: 0, id: 175, name: 'Antipoison(3)', count: 1 }] } };
    const bot = { buyFromShop: async () => { inventory.push({ id: 175, name: 'Antipoison(3)', count: 1, slot: 1 }); state.shop.shopItems[0]!.count = 0; return { success: false, message: '', amountBought: 1 }; } };
    const lines: string[] = [], s = { name: 'BuyRecord', bot, sdk: { getState: () => state, getInventory: () => inventory } };
    installShopBuyRecord(s as never, line => lines.push(line));
    noteShelf('BuyRecord', state.shop, 1_000);
    await (s.bot.buyFromShop as unknown as (t: RegExp, n: number) => Promise<unknown>)(/^antipoison/i, 3);
    expect(lines).toEqual(['SHOP_BUY {"shop":"jiminuas-jungle-store","id":175,"name":"Antipoison(3)","want":3,"got":1,"stock":1}']);
    expect(emptyShelfOf('BuyRecord', 'sold 2 antipoison too few', 900)).toEqual({ shop: 'jiminuas-jungle-store', id: 175, name: 'Antipoison(3)', missing: 2 });
});
