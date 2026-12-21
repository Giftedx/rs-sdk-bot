import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { HAMMER } from '../../packages/workers/src/bank-artisan/smithing';
import { bronzeBarBankPlan, buyHammerAtStore, HAMMER_BUY_COINS, needsHammerBuy, wireSite } from './bronze-wire';

test('Sea Slug handoff and bank resume use the same local wire loop', () => {
    const site = wireSite({worldX:2716, worldZ:3302, level:0});
    expect(site.bank).toEqual({x:2612, z:3093, level:0});
    expect(site.stand).toEqual({x:2613, z:3082, level:0});
    expect(site.hammerShop).toEqual({x:2641, z:3171, level:0});
    expect(wireSite({worldX:site.bank.x, worldZ:site.bank.z, level:0})).toEqual(site);
    const varrock = wireSite({worldX:3185, worldZ:3436, level:0});
    expect(varrock.town).toBe('Varrock');
    expect(varrock.hammerShop).toEqual({x:3218, z:3415, level:0});
});

test('bronzeBarBankPlan withdraws all needed banked bronze bars in one batch instead of capping at 1', () => {
    expect(bronzeBarBankPlan(4, 0, 0, 11)).toEqual({ barsLeft: 4, takeBars: 4, needBars: 0 });
    expect(bronzeBarBankPlan(4, 1, 1, 11)).toEqual({ barsLeft: 2, takeBars: 2, needBars: 0 });
    expect(bronzeBarBankPlan(4, 0, 0, 2)).toEqual({ barsLeft: 4, takeBars: 2, needBars: 2 });
    expect(bronzeBarBankPlan(4, 0, 0, 0)).toEqual({ barsLeft: 4, takeBars: 0, needBars: 4 });
    expect(bronzeBarBankPlan(4, 4, 0, 11)).toEqual({ barsLeft: 0, takeBars: 0, needBars: 0 });
});

test('needsHammerBuy triggers only when Hammer is absent from pack, bank, and equipment', () => {
    expect(needsHammerBuy(0, 0, false)).toBe(true);
    expect(needsHammerBuy(1, 0, false)).toBe(false);
    expect(needsHammerBuy(0, 1, false)).toBe(false);
    expect(needsHammerBuy(0, 0, true)).toBe(false);
});

test('buyHammerAtStore skips shop when Hammer is held, buys 1 from general store when missing, and refuses empty stock', async () => {
    const inv: { id: number; count: number }[] = [{ id: 995, count: HAMMER_BUY_COINS }];
    const walked: string[] = [];
    let closed = 0, bought = 0;
    let stock = 5;
    let tick = 0;
    const subs = new Set<() => void>();
    const s = {
        tick: () => tick,
        onTick(cb: () => void) { subs.add(cb); return () => subs.delete(cb); },
        sdk: {
            getInventory: () => inv,
            getState: () => ({ shop: { shopItems: stock > 0 ? [{ id: HAMMER, count: stock, buyPrice: 1 }] : [] } }),
        },
        bot: {
            openShop: async (re: RegExp) => ({ success: re.test('Shop keeper') && re.test('Shop assistant') }),
            buyFromShop: async (item: { id: number; buyPrice: number }, amount: number) => {
                bought += amount;
                inv[0]!.count -= item.buyPrice * amount;
                inv.push({ id: item.id, count: amount });
                return { success: true };
            },
            closeShop: async () => { closed++; },
        },
    } as unknown as Session;
    const walkFn = async (_s: Session, _to: { x: number; z: number; level: number }, what: string) => { walked.push(what); };

    // Missing hammer: walks to Varrock General Store, buys 1, closes shop cleanly.
    expect(await buyHammerAtStore(s, { x: 3218, z: 3415, level: 0 }, 'Varrock general store', walkFn)).toBe(true);
    expect(walked).toEqual(['Varrock general store']);
    expect(bought).toBe(1);
    expect(closed).toBe(1);
    expect(inv.some(i => i.id === HAMMER && i.count === 1)).toBe(true);

    // Hammer already held: skips walk and shop completely (0 extra ticks/packets).
    expect(await buyHammerAtStore(s, { x: 3218, z: 3415, level: 0 }, 'Varrock general store', walkFn)).toBe(false);
    expect(walked).toEqual(['Varrock general store']);
    expect(bought).toBe(1);

    // Out of stock: fails clearly and still closes shop.
    inv.splice(1, 1);
    stock = 0;
    await expect(buyHammerAtStore(s, { x: 3218, z: 3415, level: 0 }, 'Varrock general store', walkFn)).rejects.toThrow('no hammer in stock');
    expect(closed).toBe(2);
});
