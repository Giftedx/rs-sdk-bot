import { expect, test } from 'bun:test';
import { sellersByDistance } from '../../core/src/shop-index';
import { VIAL_OF_WATER_SHOPS, buyFromNpcShop, buyVialsOfWaterWithFallback, emptyVialsToFill, buyPassingJatix, digShopKitShort, shopBuySlots, shopRoomDrops, type QuestPrepHandle } from '../src/quest/prep-utils';

const COINS = 995, ANTIPOISON = 175, MACKEREL = 353, SEAWEED = 401, COD = 341, OYSTER = 407, SALMON = 329;
const stackable = (id: number) => id === COINS;

test('shopBuySlots counts one slot for each unstackable unit and one for a new stack', () => {
    const pack = [{ id: COINS }, { id: SALMON }];
    expect(shopBuySlots(pack, [{ id: ANTIPOISON, need: 2 }], stackable)).toBe(2);
    expect(shopBuySlots(pack, [{ id: COINS, need: 500 }], stackable)).toBe(0);
    expect(shopBuySlots([], [{ id: COINS, need: 500 }, { id: ANTIPOISON, need: 1 }], stackable)).toBe(2);
});

test('each shop of the vial of water list sells it, beside the tile of the list', () => {
    for (const { pattern, tile } of VIAL_OF_WATER_SHOPS) {
        const seller = sellersByDistance('vial_water', { ...tile, level: 0 }).find(s => pattern.test(s.npc));
        expect(seller, String(pattern)).toBeDefined();
        expect(Math.max(Math.abs(seller!.tile.x - tile.x), Math.abs(seller!.tile.z - tile.z))).toBeLessThan(10);
    }
});

test('an owned empty vial fills at water in reach with no shop trip, and a vial short goes to the shop', async () => {
    expect(emptyVialsToFill({ 229: 2 }, 1)).toEqual({ id: 229, amount: 1 });
    expect(emptyVialsToFill({}, 1)).toEqual({ id: 229, amount: 0 });
    // The south bank of East Ardougne, two vials wanted (live HaggisNew: 243 ticks by boat with two empty vials banked).
    const buy = async (pack: number[], at = { worldX: 2655, worldZ: 3283, level: 0 }) => {
        const trips: string[] = [], fills: number[] = [];
        const cnt = (id: number) => pack.filter(i => i === id).length;
        const q = {
            pos: () => at, cnt,
            travel: async (label: string) => { trips.push(label); throw Error('shop trip'); },
        } as unknown as QuestPrepHandle;
        const fill = async (_q: QuestPrepHandle, count: number) => {
            fills.push(count);
            for (let i = 0; i < count; i++) pack[pack.indexOf(229)] = 227;
            return null;
        };
        const held = await buyVialsOfWaterWithFallback(q, 2, undefined, fill).catch(() => cnt(227));
        return { held, trips, fills };
    };
    expect(await buy([229, 229, 229])).toEqual({ held: 2, trips: [], fills: [2] });
    expect(await buy([229])).toMatchObject({ held: 1, trips: ['to aemad vials'], fills: [1] });
    expect(await buy([])).toMatchObject({ held: 0, trips: ['to aemad vials'], fills: [] });
    // Karamja has no water in reach.
    expect(await buy([229, 229], { worldX: 2767, worldZ: 3122, level: 0 })).toMatchObject({ held: 0, fills: [] });
});

test('shopRoomDrops drops only junk, and only the slots the buy is short', () => {
    const pack = Array.from({ length: 27 }, (_, slot) => ({ id: slot < 4 ? MACKEREL : SALMON, slot }));
    expect(shopRoomDrops(pack, 2, new Set([MACKEREL]))).toEqual([0]);
    expect(shopRoomDrops(pack, 1, new Set([MACKEREL]))).toEqual([]);
    expect(shopRoomDrops(pack, 3, new Set([OYSTER]))).toEqual([]);
});

// crest-prep, route chain 50253846552 seed 8: 27 items at Jiminua, 9 of them big-net by-catch. The second
// Antipoison(3) had no room and the row failed.
test('buyFromNpcShop drops junk before the shop opens so every unit of the buy fits', async () => {
    let tick = 0, shopOpen = false;
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const put = (id: number, count = 1) => inv.push({ id, name: String(id), count, slot: inv.length });
    put(COINS, 9720);
    for (const id of [MACKEREL, MACKEREL, MACKEREL, MACKEREL, SEAWEED, SEAWEED, COD, COD, OYSTER]) put(id);
    while (inv.length < 27) put(SALMON);
    const order: string[] = [];
    const q = {
        s: {
            client: { objType: (id: number) => ({ stackable: stackable(id) }) },
            direct: async (a: { type: string; slot?: number; npcIndex?: number }) => {
                order.push(a.type);
                if (a.type === 'dropItem') { const i = inv.findIndex(x => x.slot === a.slot); if (i >= 0) inv.splice(i, 1); }
                if (a.type === 'interactNpc') shopOpen = true;
                return { success: true };
            },
            bot: {
                openShop: async () => { shopOpen = true; },
                buyFromShop: async (_p: RegExp, n: number) => {
                    order.push(`buy ${n}`);
                    for (let k = 0; k < n && inv.length < 28; k++) put(ANTIPOISON);
                },
                closeShop: async () => { shopOpen = false; },
            },
        },
        st: () => ({
            shop: { isOpen: shopOpen, shopItems: [{ id: ANTIPOISON, name: 'Antipoison(3)', count: 10 }] },
            nearbyNpcs: [{ index: 7, name: 'Jiminua', distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
        }),
        inv: () => inv,
        cnt: (id: number) => inv.filter(i => i.id === id).reduce((n, i) => n + i.count, 0),
        guard: async () => {},
        opIndex: (t: { optionsWithIndex?: { text: string; opIndex: number }[] }, re: RegExp) => t.optionsWithIndex?.find(o => re.test(o.text))?.opIndex ?? 0,
        talkTo: async () => {},
        dialogOpen: () => false,
        waitTicks: async (n = 1) => { tick += n; },
        waitUntil: async (pred: () => boolean) => pred(),
        fail: async (msg: string) => { throw Error(msg); },
    } as unknown as QuestPrepHandle;
    await buyFromNpcShop(q, /^jiminua$/i, [{ id: ANTIPOISON, pattern: /^antipoison\(3\)$/i, wantTotal: 2 }], { junk: new Set([MACKEREL, SEAWEED, COD, OYSTER]) });
    expect(q.cnt(ANTIPOISON)).toBe(2);
    expect(order.indexOf('dropItem')).toBeLessThan(order.indexOf('interactNpc'));
    expect(order.filter(a => a === 'dropItem').length).toBe(1);
    expect(tick).toBeLessThan(3);
});

// Lowe walked behind the shut door of his back room (route 52823730514 seed 85): the click found no route, so nothing was
// sent, and the row ended on 26 ticks of standing.
test('the shut door of a shop keeper is opened before the click', async () => {
    const order: string[] = [], open1 = [{ text: 'Open', opIndex: 1 }];
    // The far door has no route, and the other one is not the door of the keeper.
    const doors = [{ id: 1, name: 'Door', x: 3237, z: 3426, reachable: false, optionsWithIndex: open1 }, { id: 2, name: 'Door', x: 3230, z: 3421, reachable: true, optionsWithIndex: open1 },
        { id: 3, name: 'Door', x: 3234, z: 3426, reachable: true, optionsWithIndex: open1 }];
    const keeper = { index: 7, name: 'Lowe', distance: 2, x: 3236, z: 3426, reachable: false, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] };
    let open = false, bows = 0;
    const q = {
        s: {
            client: { objType: () => ({ stackable: false }) },
            direct: async (a: { type: string }) => { order.push(a.type); if (a.type === 'interactNpc' && keeper.reachable) open = true; return { success: keeper.reachable }; },
            bot: { openShop: async () => { order.push('openShop'); }, buyFromShop: async () => { bows++; }, closeShop: async () => { open = false; } },
        },
        st: () => ({ shop: { isOpen: open, shopItems: [{ id: 841, name: 'Shortbow', count: 4 }] }, nearbyNpcs: [keeper], nearbyLocs: doors }),
        inv: () => [], cnt: () => bows, guard: async () => {}, dialogOpen: () => false, talkTo: async () => {}, waitTicks: async () => {},
        opIndex: (l: { optionsWithIndex: { text: string; opIndex: number }[] }, re: RegExp) => l.optionsWithIndex.find(o => re.test(o.text))?.opIndex ?? 0, waitUntil: async (pred: () => boolean) => pred(),
        opLoc: async (l: { x: number; z: number }, op: number) => { order.push(`open ${l.x},${l.z},${op}`); if (l.x === 3234) keeper.reachable = true; },
        // A walk to a tile two tiles away counts as arrived where it starts, so it opens no door (quest-lib travel).
        travel: async () => { order.push('travel'); },
        fail: async (msg: string) => { throw Error(msg); },
    } as unknown as QuestPrepHandle;
    await buyFromNpcShop(q, /^lowe$/i, [{ id: 841, pattern: /^shortbow$/i, wantTotal: 1 }]);
    expect(order).toEqual(['open 3234,3426,1', 'interactNpc']);
    expect(bows).toBe(1);
});

test('the Digsite shop kit is bought only while it is missing and the pack coins cover it', () => {
    expect(digShopKitShort([], 60)).toEqual([229, 233]);
    expect(digShopKitShort([{ id: 233, count: 1 }], 60)).toEqual([229]);
    expect(digShopKitShort([{ id: 229, count: 1 }, { id: 233, count: 1 }], 60)).toEqual([]);
    expect(digShopKitShort([], 12)).toEqual([229]);
    expect(digShopKitShort([], 0)).toEqual([]);
});

test('a passing look at Jatix buys what the shelf holds and does not fail on an empty one', async () => {
    const run = async (vials: number, near = true) => {
        const pack: { id: number; count: number }[] = [], bought: string[] = [];
        let opens = 0;
        const shopItems = [{ id: 229, name: 'Vial', count: vials }, { id: 233, name: 'Pestle and mortar', count: 3 }];
        const q = {
            has: (id: number) => pack.some((i) => i.id === id),
            st: () => ({ nearbyNpcs: near ? [{ name: 'Jatix', index: 1, distance: 3 }] : [], shop: { isOpen: true, shopItems } }),
            waitUntil: async (done: () => boolean) => done(),
            fail: async (m: string) => { throw new Error(m); },
            s: { bot: {
                openShop: async () => { opens++; return { success: true }; },
                buyFromShop: async (p: RegExp) => { const row = shopItems.find((i) => p.test(i.name))!; bought.push(row.name); pack.push({ id: row.id, count: 1 }); },
                closeShop: async () => undefined,
            } },
        };
        await buyPassingJatix(q as never, [229, 233]);
        return { bought, opens };
    };
    expect(await run(1)).toEqual({ bought: ['Vial', 'Pestle and mortar'], opens: 1 });
    expect(await run(0)).toEqual({ bought: ['Pestle and mortar'], opens: 1 });
    expect(await run(1, false)).toEqual({ bought: [], opens: 0 });
});

// Route chain 51578887401 seed 7: the king's messenger talked to the bot at Lowe's counter, the talk shut the shop, and
// Regicide's preparation ended one Shortbow short.
test('buyFromNpcShop opens the shop again when a talk shut it, and does not when the shelf refuses the buy', async () => {
    const BOW = 841;
    const run = async (talkShutsShop: boolean) => {
        let shopOpen = false, opens = 0, buys = 0, bows = 0;
        const q = {
            s: {
                client: { objType: () => ({ stackable: false }) },
                direct: async (a: { type: string }) => { if (a.type === 'interactNpc') { shopOpen = true; opens++; } return { success: true }; },
                bot: {
                    openShop: async () => { shopOpen = true; opens++; },
                    buyFromShop: async () => {
                        buys++;
                        if (buys === 1) { if (talkShutsShop) shopOpen = false; return; }
                        bows++;
                    },
                    closeShop: async () => { shopOpen = false; },
                },
            },
            st: () => ({
                shop: { isOpen: shopOpen, shopItems: shopOpen ? [{ id: BOW, name: 'Shortbow', count: 4 }] : [] },
                nearbyNpcs: [{ index: 7, name: 'Lowe', distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
            }),
            inv: () => [],
            cnt: (id: number) => id === BOW ? bows : 0,
            guard: async () => {},
            opIndex: (t: { optionsWithIndex?: { text: string; opIndex: number }[] }, re: RegExp) => t.optionsWithIndex?.find(o => re.test(o.text))?.opIndex ?? 0,
            talkTo: async () => {},
            dialogOpen: () => false,
            waitTicks: async () => {},
            waitUntil: async (pred: () => boolean) => pred(),
            fail: async (msg: string) => { throw Error(msg); },
        } as unknown as QuestPrepHandle;
        await buyFromNpcShop(q, /^lowe$/i, [{ id: BOW, pattern: /^shortbow$/i, wantTotal: 1 }]);
        return { opens, buys, bows };
    };
    expect(await run(true)).toEqual({ opens: 2, buys: 2, bows: 1 });
    expect(await run(false)).toEqual({ opens: 1, buys: 1, bows: 0 });
});
