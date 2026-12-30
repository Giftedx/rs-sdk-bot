import { emptyShelfOf, noteShelf } from '../src/shop-seen';
import { describe, expect, test } from 'bun:test';
import { installShopBuyBatch, installShopBuyRecord, installShopTradeResend, REACH_RETRIES, SHOP_LOST_TICKS, tickPackets, TRADE_DROPPED_TICKS, tradeClickDropped } from '../src/shop-open';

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

const TRADE = [{ text: 'Talk-to', opIndex: 1 }, { text: 'Trade', opIndex: 3 }];
/** The Varrock general store of route run 52806509281 seed 79 at tick 50, with a server that reaches `reach` only. */
function varrock(opts: { reach: (click: number, npc: number) => boolean; assistant?: Record<string, unknown> | null; keeper?: Record<string, unknown>; doors?: boolean; reason?: string; message?: string }) {
    const clicks: number[] = [], doors: string[] = [];
    const state = {
        player: { worldX: 3214, worldZ: 3415, level: 0 }, shop: { isOpen: false }, dialog: { isOpen: false },
        nearbyNpcs: [
            { index: 3087, name: 'Shop keeper', x: 3214, z: 3414, distance: 1, reachable: true, optionsWithIndex: TRADE, ...opts.keeper },
            ...(opts.assistant === null ? [] : [{ index: 3086, name: 'Shop assistant', x: 3218, z: 3413, distance: 4, reachable: true, optionsWithIndex: TRADE, ...opts.assistant }]),
        ],
        nearbyLocs: opts.doors ? [{ id: 1534, name: 'Door', x: 3214, z: 3415, distance: 0, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }] : [],
    };
    const sdk = { getState: () => state, async sendInteractNpc(npc: number, _option = 1) { clicks.push(npc); return { success: true, message: '' }; } };
    const bot = {
        async openShop(target: RegExp | { index: number; name: string }) {
            const npc = target instanceof RegExp ? state.nearbyNpcs.find(n => target.test(n.name))! : target;
            await sdk.sendInteractNpc(npc.index, 3);
            state.shop.isOpen = opts.reach(clicks.length, npc.index);
            return state.shop.isOpen ? { success: true, message: '' } : { success: false, message: opts.message ?? `Cannot reach ${npc.name}`, reason: opts.reason ?? 'cant_reach' };
        },
        async openDoor(d: { x: number; z: number }) { doors.push(`${d.x},${d.z}`); return { success: true, message: '' }; },
    };
    installShopTradeResend({ sdk, bot, tick: () => 50, onTick: () => () => {} } as never);
    return { open: () => bot.openShop(/^Shop (?:keeper|assistant)$/i), clicks, doors };
}

describe('a seller that the server cannot reach (route run 52806509281 seed 79)', () => {
    test('the same keeper gets a second click', async () => {
        const run = varrock({ reach: click => click === 2 });
        expect((await run.open()).success).toBe(true);
        expect(run.clicks).toEqual([3087, 3087]);
    });

    test('a keeper that stays out of reach gives way to the shop assistant', async () => {
        const run = varrock({ reach: (_, npc) => npc === 3086 });
        expect((await run.open()).success).toBe(true);
        expect(run.clicks).toEqual([3087, 3087, 3086]);
    });

    test('a shop that nobody can reach fails after the bound, with the reason', async () => {
        const run = varrock({ reach: () => false });
        expect(await run.open()).toMatchObject({ success: false, reason: 'cant_reach' });
        expect(run.clicks).toHaveLength(1 + REACH_RETRIES);
    });

    test('a far seller, or one behind a wall, is not the second seller', async () => {
        for (const assistant of [{ distance: 12 }, { reachable: false }, { optionsWithIndex: TRADE.slice(0, 1) }]) {
            const run = varrock({ reach: () => false, assistant });
            await run.open();
            expect(new Set(run.clicks)).toEqual(new Set([3087]));
        }
    });

    test('a keeper behind a shut door gets the door opened, and without a door the visit ends at once', async () => {
        const shut = varrock({ reach: click => click === 2, assistant: null, keeper: { reachable: false }, doors: true });
        expect((await shut.open()).success).toBe(true);
        expect(shut.doors).toEqual(['3214,3415']);
        // The client finds no route and sends nothing: ActionExecutor.wrapClientAction gives this message.
        const refused = varrock({ reach: click => click === 2, assistant: null, keeper: { reachable: false }, doors: true, message: 'Failed to interact with NPC: cant_reach' });
        expect((await refused.open()).success).toBe(true);
        expect(refused.doors).toEqual(['3214,3415']);
        const wall = varrock({ reach: () => false, assistant: null, keeper: { reachable: false } });
        expect((await wall.open()).success).toBe(false);
        expect(wall.clicks).toHaveLength(1);
    });

    test('another failure gets no second visit', async () => {
        const run = varrock({ reach: () => false, reason: 'timeout' });
        await run.open();
        expect(run.clicks).toHaveLength(1);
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
