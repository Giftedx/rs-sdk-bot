import { expect, test } from 'bun:test';
import { buyFromShops, laterBuyCoins, leastShopPrice, lowShelfTake, outOfCoinsText } from '../src/quest/sweep-travel';

test('a unit costs at least a tenth of its value and at least 1 coin (shop.rs2 calc_shop_value)', () => {
    expect(leastShopPrice(4)).toBe(1);
    expect(leastShopPrice(30)).toBe(3);
    expect(leastShopPrice(40)).toBe(4);
    expect(leastShopPrice(0)).toBe(1);
});

test('the order fails for coins only when the coins held cannot pay the rest at the least price', () => {
    const fire = { count: 331, name: 'Fire rune', atLeast: 298 };
    // 128 more needed at 1 coin or more each.
    expect(outOfCoinsText(170, fire, 1, 6, 4)).toBe('bought 170 of 331 Fire rune from 1 sellers: out of coins (6 left), missing 995:3078');
    expect(outOfCoinsText(170, fire, 1, 128, 4)).toBeNull();
    expect(outOfCoinsText(298, fire, 1, 0, 4)).toBeNull();
    // 30 Death runes short at 3 coins or more each: 100 coins can still pay.
    expect(outOfCoinsText(30, { count: 60, name: 'Death rune' }, 1, 100, 30)).toBeNull();
    // Horror from the Deep stopped with 24 of 38 chaos runes and 85 coins at a shelf that asked 90 for each of its 56 runes.
    const chaos = { count: 38, name: 'Chaos rune' };
    expect(outOfCoinsText(24, chaos, 1, 85, 15, 56)).toBe('bought 24 of 38 Chaos rune from 1 sellers: out of coins (85 left), missing 995:1345');
    // An empty shelf is a stock wait, and coins for one more unit are no want of coins.
    expect(outOfCoinsText(24, chaos, 1, 85, 15, 0)).toBeNull();
    expect(outOfCoinsText(24, chaos, 1, 90, 15, 56)).toBeNull();
    expect(outOfCoinsText(30, { count: 60, name: 'Death rune' }, 1, 89, 30)).toBe('bought 30 of 60 Death rune from 1 sellers: out of coins (89 left), missing 995:5489');
});

test('the coins that an order lacks hold the purchases after it, at the prices of the open shelf', () => {
    // Betty after a death in Glarial's Tomb: 163 coins, 250 air and 237 earth runes of 1,000 at 24 coins each, a full shelf of water runes at 4.
    const earth = { id: 557, count: 6 }, water = { id: 555, count: 6 }, betty = { npcId: 583, sell: 1000, delta: 10 };
    const shelf = (n: number) => ({ ...betty, items: [{ id: 557, count: 237 }, { id: 555, count: n }] });
    expect(laterBuyCoins([earth, water], shelf(1000))).toBe(144 + 24);
    expect(laterBuyCoins([earth, water], shelf(200))).toBe(144 + 144);
    // A shop that is not open: the value of the item. A purchase that the order can leave out costs nothing.
    expect(laterBuyCoins([water], null)).toBe(24);
    expect(laterBuyCoins([{ ...water, atLeast: 0 }], null)).toBe(0);
    expect(outOfCoinsText(0, { count: 6, name: 'Earth rune' }, 1, 19, 4, 237, 24)).toBe('bought 0 of 6 Earth rune from 1 sellers: out of coins (19 left), missing 995:187');
});

// A shop with stock left sells part of the order for the last coins; the other sellers in range are not walked to.
test('buyFromShops walks to no other seller when the coins run out at a stocked shop', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    let shopOpen = false;
    let opens = 0;
    let buys = 0;
    let walks = 0;
    const inv: { id: number; count: number }[] = [{ id: 995, count: 1363 }, { id: 554, count: 31 }];
    const shopItems = [{ id: 554, count: 3000, name: 'Fire rune' }];
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const add = (id: number, delta: number) => {
        const cur = inv.find((x) => x.id === id);
        if (cur) cur.count += delta;
        else inv.push({ id, count: delta });
    };
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: 69, baseLevel: 69 }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: 2595, worldZ: 3087, level: 1 },
                skills: [],
                inventory: inv,
                nearbyNpcs: [{ id: 461, npcId: 461, name: 'Magic Store owner', x: 2595, z: 3087, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: shopOpen, shopItems },
            }),
        },
        bot: {
            openShop: async () => { opens++; shopOpen = true; return { success: true }; },
            closeShop: async () => { shopOpen = false; return { success: true }; },
            buyFromShop: async (row: { id: number; count: number }) => {
                buys++;
                row.count -= 170;
                add(995, -1357);
                add(554, 170);
                return { success: false, partial: true, amountBought: 170, reason: 'partial_fill' };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    const world: any = {
        route: (...args: unknown[]) => { if (/"x":(3012|3253)/.test(JSON.stringify(args))) walks++; return { ok: true, cost: 0, legs: [] }; },
        navigationGraph: () => ({ transports: [], travel: [] }),
    };
    try {
        const err = await buyFromShops(s, world, [{
            id: 554, name: 'Fire rune', count: 331, atLeast: 298, npc: 'Magic Store owner', npcId: 461, tile: { x: 2595, z: 3087, level: 1 },
            alts: [
                { npc: 'Betty', npcId: 583, tile: { x: 3012, z: 3259, level: 0 } },
                { npc: 'Aubury', npcId: 553, tile: { x: 3253, z: 3402, level: 0 } },
            ],
        }], false, undefined, undefined, { x: 3012, z: 3259, level: 0 });
        expect(err).toBe('bought 170 of 331 Fire rune from 1 sellers: out of coins (6 left), missing 995:3078');
        expect(opens).toBe(1);
        expect(buys).toBe(1);
        expect(walks).toBe(0);
        expect(shopOpen).toBe(false);
    } finally {
        clearInterval(timer);
    }
});

test('a shop trip takes the coins of a low shelf from the bank when the bank has them', () => {
    // 101 earth runes (value 4) at a shelf of 107: 24 coins each. The plan took 1,616 of 10,103 coins and got 67 runes.
    const earth = [{ count: 101, cost: 4 }];
    expect(lowShelfTake(earth, 1616, 0, 0, 10_103)).toBe(2424);
    // Never less than the plan, and never more than the bank holds beside the coins of the quest.
    expect(lowShelfTake(earth, 3000, 0, 0, 10_103)).toBe(3000);
    expect(lowShelfTake(earth, 1000, 0, 500, 2000)).toBe(1500);
    expect(lowShelfTake(earth, 1616, 0, 0, 2000)).toBe(2000);
    // Free coins in the pack pay a part. No shop trip takes nothing.
    expect(lowShelfTake(earth, 616, 1000, 0, 10_103)).toBe(1424);
    expect(lowShelfTake([], 0, 0, 0, 10_103)).toBe(0);
});
