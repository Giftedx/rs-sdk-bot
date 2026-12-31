import { expect, test } from 'bun:test';
import { quickTrade } from './sell-goods';

const betty = { keep: { 556: 6, 558: 0, 559: 0 }, buy: { id: 557, name: 'Earth rune', to: 6 } }, shelf = [{ id: 555, slot: 1, count: 1000 }, { id: 557, slot: 3, count: 900 }];
test('the quick trade sells the largest lots first and keeps places for the runes that the quest needs', () => {
    const pack = [{ id: 556, slot: 13, count: 25 }, { id: 555, slot: 15, count: 6 }, { id: 557, slot: 16, count: 4 }];
    expect(quickTrade(pack, shelf, betty)).toEqual([
        { type: 'shopSell', slot: 13, amount: 10 }, { type: 'shopSell', slot: 13, amount: 5 }, { type: 'shopSell', slot: 13, amount: 1 },
        { type: 'shopBuy', slot: 3, amount: 1 }, { type: 'shopBuy', slot: 3, amount: 1 },
    ]);
});
test('the quick trade buys nothing from an empty shelf, and sells nothing that the quest needs', () => {
    expect(quickTrade([{ id: 556, slot: 0, count: 6 }], [{ id: 557, slot: 3, count: 0 }], betty)).toEqual([]);
});
