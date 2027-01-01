import { describe, expect, test } from 'bun:test';
import { coinsBeforeDaga, scimitarWaitTicks, tutabAffordable, waitsForScimitar } from '../../packages/workers/src/quest/mm-helpers';
import { atollResume, lookRefusal, scimitarOrder, tripOrder, tutabOrder } from './tutab-runes';

describe('Tutab rune trip', () => {
    const own = (bank: Record<number, number>) => (id: number) => bank[id] ?? 0;
    const order = { laws: 107, held: { 554: 70, 555: 100, 562: 50 } };

    test('buys the laws first, the runes that the shop sells and the teleport home', () => {
        expect(tutabOrder(own({ 563: 20, 555: 100 }), order)).toEqual([{ id: 563, count: 88 }, { id: 554, count: 70 }]);
        expect(tutabOrder(own({ 563: 107 }), order)).toEqual([]);
        // The teleport home spends 5 of the 200 air runes that the bank already holds.
        expect(tutabOrder(own({ 556: 200 }), { laws: 10, held: { 556: 200 } })).toEqual([{ id: 563, count: 11 }, { id: 556, count: 5 }]);
    });

    test('buys one dragon scimitar when the account owns none and holds its price', () => {
        expect(scimitarOrder(own({}), 102_000)).toEqual([{ id: 4587, count: 1 }]);
        expect(scimitarOrder(own({}), 101_999)).toEqual([]);
        expect(scimitarOrder(own({ 4587: 1 }), 200_000)).toEqual([]);
        // 17 laws cost 741 coins. The laws stay out when they could take the coins of the scimitar.
        const blade = [{ id: 4587, count: 1 }], laws = [{ id: 563, count: 17 }], trip = (coins: number, scimitar = blade) => tripOrder(own({ 563: 164 }), coins, { laws: 180, held: {} }, scimitar);
        expect(trip(102_000 + 741)).toEqual([...blade, ...laws]);
        expect(trip(101_999 + 741)).toEqual(blade);
        expect(trip(5_000, [])).toEqual(laws);
        // Each one that others took adds 2,000 coins, and an empty shelf sells none.
        expect([tutabAffordable(4587, 1, 4, 100_000, 100_000), tutabAffordable(4587, 1, 3, 102_000, 101_999), tutabAffordable(4587, 1, 0, 0, 200_000)]).toEqual([1, 0, 0]);
    });

    test('waits logged out for the scimitar, 30 times at most, and for no rune', () => {
        const blade = { id: 4587, count: 1 };
        expect([0, 29, 30].map(waits => waitsForScimitar(blade, 0, waits))).toEqual([true, true, false]);
        expect(waitsForScimitar(blade, 0, 6, 6)).toBe(false);
        expect([0, 3, 4, 29].map(scimitarWaitTicks)).toEqual([500, 500, 1_500, 1_500]);
        expect([waitsForScimitar(blade, 1, 0), waitsForScimitar({ id: 4587, count: 0 }, 0, 0), waitsForScimitar({ id: 563, count: 20 }, 0, 0)]).toEqual([false, false, false]);
    });

    test('the laws leave the coins of the scimitar, and no wait starts without them', () => {
        const blade = { id: 4587, count: 1 }, laws = { id: 563, count: 192 };
        // Live HaggisIronSl: 128,744 coins and a shelf of 705. It bought all 192 laws and stood at Daga with 91,150 coins.
        expect(tutabAffordable(563, 192, 705, 40, 128_744)).toBe(192);
        const purse = coinsBeforeDaga(128_744, [laws, blade]);
        expect(purse).toBe(26_744);
        expect(tutabAffordable(563, 192, 705, 40, purse)).toBe(143);
        expect([coinsBeforeDaga(128_744, [laws]), coinsBeforeDaga(90_000, [laws, blade])]).toEqual([128_744, 0]);
        expect([99_999, 100_000].map(coins => waitsForScimitar(blade, 0, 0, 30, coins))).toEqual([false, true]);
    });

    test('a new process on the atoll goes home, and buys the scimitar only when the pack can pay for it', () => {
        const daga = { x: 2759, z: 2775, level: 0 }, pack = (coins: number) => own({ 995: coins, 563: 200 });
        expect(atollResume(daga, pack(91_150), true)).toEqual([]);
        expect(atollResume(daga, pack(100_000), true)).toEqual([{ id: 4587, count: 1 }]);
        expect(atollResume(daga, pack(100_000), false)).toEqual([]);
        expect(atollResume({ x: 2655, z: 3283, level: 0 }, pack(100_000), true)).toBeNull();
    });

    test('a look names what the account lacks', () => {
        expect(lookRefusal(true, () => true)).toBeNull();
        expect(lookRefusal(false, () => true)).toBe('Monkey Madness is not complete');
        expect(lookRefusal(true, id => id === 4021)).toBe('the account holds no Monkey greegree (4031) in the pack, the bank or worn');
        expect(lookRefusal(true, () => false)).toContain("Monkey greegree (4031) and no M'speak amulet (4021)");
    });

    test('the coins and the shelf cap the buy', () => {
        expect(tutabAffordable(563, 107, 1000, 40, 12_000)).toBe(107);
        expect(tutabAffordable(563, 107, 30, 40, 12_000)).toBe(30);
        expect(tutabAffordable(563, 107, 1000, 40, 81)).toBe(2);
        expect(tutabAffordable(563, 107, 1000, 40, 80)).toBe(1);
        expect(tutabAffordable(563, 107, 0, 0, 80)).toBe(0);
        // The view shows 40 for each shelf. Hosted plays paid 3,182 coins for 17 laws of 639, and 21,600 for 90 of 286.
        expect(tutabAffordable(563, 132, 639, 40, 3_268)).toBe(17);
        expect(tutabAffordable(563, 198, 286, 40, 21_668)).toBe(90);
    });
});
