import { describe, expect, test } from 'bun:test';
import { tutabAffordable } from '../../packages/workers/src/quest/mm-helpers';
import { tutabOrder } from './tutab-runes';

describe('Tutab rune trip', () => {
    const own = (bank: Record<number, number>) => (id: number) => bank[id] ?? 0;
    const order = { laws: 107, held: { 554: 70, 555: 100, 562: 50 } };

    test('buys the laws first, the runes that the shop sells and the teleport home', () => {
        expect(tutabOrder(own({ 563: 20, 555: 100 }), order)).toEqual([{ id: 563, count: 88 }, { id: 554, count: 70 }]);
        expect(tutabOrder(own({ 563: 107 }), order)).toEqual([]);
        // The teleport home spends 5 of the 200 air runes that the bank already holds.
        expect(tutabOrder(own({ 556: 200 }), { laws: 10, held: { 556: 200 } })).toEqual([{ id: 563, count: 11 }, { id: 556, count: 5 }]);
    });

    test('the coins and the shelf cap the buy', () => {
        expect(tutabAffordable(563, 107, 1000, 40, 12_000)).toBe(107);
        expect(tutabAffordable(563, 107, 30, 40, 12_000)).toBe(30);
        expect(tutabAffordable(563, 107, 1000, 40, 81)).toBe(2);
        expect(tutabAffordable(563, 107, 1000, 40, 80)).toBe(1);
        expect(tutabAffordable(563, 107, 0, 0, 80)).toBe(0);
    });
});
