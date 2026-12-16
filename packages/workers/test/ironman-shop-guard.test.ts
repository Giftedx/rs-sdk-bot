import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shopUnitPrice } from '../src/market/shop-price';
import {
    judgeIronmanShopBuy,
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
