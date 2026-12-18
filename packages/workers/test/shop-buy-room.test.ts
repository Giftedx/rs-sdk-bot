import { expect, test } from 'bun:test';
import { buyFromNpcShop, shopBuySlots, shopRoomDrops, type QuestPrepHandle } from '../src/quest/prep-utils';

const COINS = 995, ANTIPOISON = 175, MACKEREL = 353, SEAWEED = 401, COD = 341, OYSTER = 407, SALMON = 329;
const stackable = (id: number) => id === COINS;

test('shopBuySlots counts one slot for each unstackable unit and one for a new stack', () => {
    const pack = [{ id: COINS }, { id: SALMON }];
    expect(shopBuySlots(pack, [{ id: ANTIPOISON, need: 2 }], stackable)).toBe(2);
    expect(shopBuySlots(pack, [{ id: COINS, need: 500 }], stackable)).toBe(0);
    expect(shopBuySlots([], [{ id: COINS, need: 500 }, { id: ANTIPOISON, need: 1 }], stackable)).toBe(2);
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
