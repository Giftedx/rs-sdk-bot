import { expect, test } from 'bun:test';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { expectedSwingsToKill, meleeHitChance, STAGE_XP } from './slayer-boost-model';

test('the full Slayer stage starts at the first XP of level 89', () => {
    expect(STAGE_XP).toBe(xpForLevel(99) - xpForLevel(89));
});

test('the hit chance counts strictly winning rolls on each side of equal defence', () => {
    for (let attack = 0; attack < 8; attack++) for (let defence = 0; defence < 8; defence++) {
        let wins = 0;
        for (let a = 0; a <= attack; a++) for (let d = 0; d <= defence; d++) if (a > d) wins++;
        expect(meleeHitChance(attack, defence)).toBeCloseTo(wins / ((attack + 1) * (defence + 1)), 10);
    }
});

test('swings include misses, zero damage and overkill', () => {
    expect(expectedSwingsToKill(0, 0, 0)).toBe(0);
    expect(expectedSwingsToKill(1, 0, 10)).toBe(Infinity);
    expect(expectedSwingsToKill(1, 0.5, 1)).toBe(4);
    expect(expectedSwingsToKill(2, 1, 2)).toBeCloseTo(2.25, 10);
});
