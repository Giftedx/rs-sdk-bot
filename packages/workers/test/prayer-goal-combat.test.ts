import { describe, expect, test } from 'bun:test';
import { prayerGoalFromEnv, prayerGoalMet } from '../src/combat/melee-gather';

const at = (level: number) => ({ sdk: { getSkill: (n: string) => (n === 'Prayer' ? { baseLevel: level } : null) } });

describe('PRAYER_TARGET', () => {
    test('reads a level and refuses one out of range', () => {
        expect(prayerGoalFromEnv({})).toBeUndefined();
        expect(prayerGoalFromEnv({ PRAYER_TARGET: '99' })).toBe(99);
        expect(() => prayerGoalFromEnv({ PRAYER_TARGET: '100' })).toThrow('PRAYER_TARGET must be 2..99');
        expect(() => prayerGoalFromEnv({ PRAYER_TARGET: 'x' })).toThrow('PRAYER_TARGET must be 2..99');
    });
    test('is met at or above the goal, never without one', () => {
        expect(prayerGoalMet(at(99), 99)).toBe(true);
        expect(prayerGoalMet(at(98), 99)).toBe(false);
        expect(prayerGoalMet(at(99), undefined)).toBe(false);
    });
});
