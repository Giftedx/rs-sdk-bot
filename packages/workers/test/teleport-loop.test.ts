import { describe, expect, test } from 'bun:test';
import { xpForLevel } from '../../core/src/xp-curve';
import { lawBatchEssence, loopAltar, loopLaws } from '../src/runecraft/teleport-loop';

const goal = xpForLevel(99);

describe('Runecraft teleport loop', () => {
    test('the trips are Air below 20 and Body from 20', () => {
        expect([1, 19, 20, 99].map(l => loopAltar(l).name)).toEqual(['air', 'air', 'body', 'body']);
    });
    test('three laws pay a trip of 4,500 XP', () => {
        expect(loopLaws(goal - 4_500, goal)).toBe(3);
        expect(loopLaws(goal - 4_501, goal)).toBe(6);
        expect(loopLaws(goal, goal)).toBe(0);
    });
    test('a law batch pays every later trip, and none runs below 54 or with enough laws', () => {
        expect(lawBatchEssence(xpForLevel(54) - 1, 0)).toBe(0);
        expect(lawBatchEssence(goal - 9_000, 6)).toBe(0);
        for (const xp of [xpForLevel(54), 400_000, 900_000, goal - 9_000]) for (const laws of [0, 2, 40]) {
            const essence = lawBatchEssence(xp, laws);
            if (laws >= loopLaws(xp, goal)) { expect(essence).toBe(0); continue; }
            expect(essence % 25).toBe(0);
            expect(laws + essence * 24 / 25).toBeGreaterThanOrEqual(loopLaws(xp + essence * 237.5, goal));
        }
        expect(lawBatchEssence(xpForLevel(54), 0)).toBe(575);
        // The laws that a row buys to reach the Law altar.
        expect(loopLaws(0, xpForLevel(54))).toBe(30);
    });
});
