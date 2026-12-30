import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { installIronmanLossGate, SHOP_SHELF_INV } from '../../core/src/ironman-loss-gate';
import { loadItems } from '../../knowledge/src/runtime-catalog';
import { keeperUnitPrice, shopRules, shopUnitPrice } from '../src/market/shop-price';
import {
    attachIronmanShopGuard,
    judgeIronmanShopBuy,
    openShopRules,
    overstockAdvantage,
    readIronmanShopSaving,
    writeIronmanShopSaving,
    type ItemCost,
} from '../src/market/ironman-shop-guard';
import type { ShopRule } from '../src/market/types';

const FEATHER = 314;
const items = new Map<number, ItemCost>([
    [FEATHER, { debugname: 'feather', cost: 2 }],
    [3424, { debugname: 'oliveoil3', cost: 20 }],
    [3422, { debugname: 'oliveoil4', cost: 22 }],
    [554, { debugname: 'fireroune', cost: 4 }],
]);
const rule = (inv: string, stock: Record<string, number>, sell = 100, delta = 10): ShopRule =>
    ({ inv, npc: 'keeper', sell, delta, stock: new Map(Object.entries(stock)), src: 'test' }) as ShopRule;

describe('Iron Man shop buys', () => {
    test('the saving matches the server rule: only units at 90% of the normal price or less count', () => {
        const r = rule('fishingshop', { feather: 1000 }, 1000, 3);
        const normal = shopUnitPrice(2000, r.sell, r.delta, 1000, 1000);
        expect(overstockAdvantage(2000, r, 1000, 1000, 5)).toBe(0);
        const cheap = shopUnitPrice(2000, r.sell, r.delta, 1100, 1000);
        expect(cheap).toBeLessThanOrEqual(normal * 0.9);
        expect(overstockAdvantage(2000, r, 1000, 1100, 1)).toBe(normal - cheap);
    });

    test('an item the shop does not stock by default is refused', () => {
        const v = judgeIronmanShopBuy([rule('generalstore', { oliveoil3: 5 })], [{ id: 3424, count: 5 }, { id: 3422, count: 3 }], { id: 3422, count: 3 }, 1, 0, items);
        expect(v).toMatchObject({ ok: false, why: 'unstocked' });
    });

    test('a default-stock item at normal price is allowed with no saving', () => {
        const v = judgeIronmanShopBuy([rule('generalstore', { oliveoil3: 5 })], [{ id: 3424, count: 5 }], { id: 3424, count: 5 }, 1, 0, items);
        expect(v).toEqual({ ok: true, inv: 'generalstore', saving: 0 });
    });

    test('a buy whose saving passes the budget is refused', () => {
        const r = rule('fishingshop', { feather: 100 }, 1000, 30);
        const big = new Map(items).set(FEATHER, { debugname: 'feather', cost: 500 });
        const v = judgeIronmanShopBuy([r], [{ id: FEATHER, count: 400 }], { id: FEATHER, count: 400 }, 10, 0, big, 600);
        expect(v).toMatchObject({ ok: false, why: 'saving-budget' });
    });

    test('the open shop is the nearby shop that stocks the shown shelf', () => {
        const runes = rule('runeshop', { fireroune: 1000 });
        const fish = rule('fishingshop', { feather: 1000 });
        expect(judgeIronmanShopBuy([runes, fish], [{ id: FEATHER, count: 900 }], { id: FEATHER, count: 900 }, 1, 0, items)).toMatchObject({ ok: true, inv: 'fishingshop' });
        expect(judgeIronmanShopBuy([runes], [{ id: FEATHER, count: 900 }], { id: FEATHER, count: 900 }, 1, 0, items)).toMatchObject({ ok: false, why: 'unknown-shop' });
    });

    // Hosted run 52661987857: the guard read Daga's shelf before the quest and refused the scimitar that his other shelf stocks.
    test('Daga sells the dragon scimitar from the shelf that Monkey Madness opens, and only after the quest', () => {
        const rules = shopRules(/^daga$/i, { x: 2759, z: 2775 }), after = openShopRules(rules, quest => quest === 'Monkey Madness');
        expect(openShopRules(rules, () => false).map(r => r.inv)).toEqual(['mm_scimitar_shop']);
        expect(after.map(r => r.inv)).toEqual(['mm_scimitar_shop2']);
        const all = new Map((loadItems() as readonly { id: number; debugname: string; cost?: number }[]).map(i => [i.id, { debugname: i.debugname, cost: i.cost ?? 0 }]));
        const shelf = [[1321, 10], [1323, 10], [1325, 8], [1329, 6], [4587, 4]].map(([id, count]) => ({ id: id!, count: count! }));
        const judge = (open: typeof rules) => judgeIronmanShopBuy(open, shelf, shelf[4]!, 1, 0, all);
        expect(judge(after)).toEqual({ ok: true, inv: 'mm_scimitar_shop2', saving: 0 });
        // Another player can sell a scimitar to the shelf before the quest, which does not stock it.
        expect(judge(openShopRules(rules, () => false))).toMatchObject({ ok: false, why: 'unstocked' });
        expect(keeperUnitPrice('Daga', { x: 2759, z: 2775 }, 'dragon_scimitar', 100_000)).toBe(100_000);
    });

    test('the ledger keeps the larger saving, so a server count can only raise it', () => {
        const root = mkdtempSync(join(tmpdir(), 'iron-shop-'));
        try {
            expect(readIronmanShopSaving('Kilt', root)).toBe(0);
            expect(writeIronmanShopSaving('Kilt', 120, root)).toBe(120);
            expect(writeIronmanShopSaving('Kilt', 40, root)).toBe(120);
            expect(readIronmanShopSaving('kilt', root)).toBe(120);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

test('the shop guard approves its buy at the loss gate, and the gate refuses a buy the guard never saw', () => {
    const at = { worldX: 3212, worldZ: 3247, level: 0 };
    const [stocked] = [...shopRules(/./, { x: at.worldX, z: at.worldZ })[0]!.stock];
    const id = (loadItems() as readonly { id: number; debugname: string }[]).find(i => i.debugname === stocked![0])!.id;
    const written: number[] = [];
    const payload: number[] = [];
    const client: any = {
        writeOpcode(op: number) { written.push(op); },
        out: { p2(v: number) { payload.push(v); } },
        executeBotAction(a: any) {
            this.writeOpcode(ClientProt.INV_BUTTON2); this.out.p2(id); this.out.p2(a.slot); this.out.p2(SHOP_SHELF_INV);
            return { success: true };
        },
    };
    installIronmanLossGate(client, { account: 'LossGateShopTest', log: () => {} });
    const shelf = [{ slot: 0, id, count: stocked![1] }];
    attachIronmanShopGuard({ sdk: { getState: () => ({ player: at, shop: { shopItems: shelf } }) } as any, client }, { account: 'LossGateShopTest', log: () => {} });
    const attached = client.executeBotAction;
    const release = attachIronmanShopGuard({ sdk: {} as any, client }, { account: 'LossGateShopTest' });
    expect(client.executeBotAction).toBe(attached);
    release();
    expect(client.executeBotAction({ type: 'shopBuy', slot: 0, amount: 1 })).toEqual({ success: true });
    expect(() => client.writeOpcode(ClientProt.INV_BUTTON2) ?? client.out.p2(id) ?? client.out.p2(0) ?? client.out.p2(SHOP_SHELF_INV)).toThrow('IRONMAN_LOSS_GATE');
    expect(written).toEqual([ClientProt.INV_BUTTON2]);
    expect(payload).toEqual([id, 0, SHOP_SHELF_INV]);
});
