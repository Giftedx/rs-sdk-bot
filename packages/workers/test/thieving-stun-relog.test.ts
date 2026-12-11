import { describe, expect, test } from 'bun:test';
import { planStunGuest, shouldStunRelog, stunRelogMode } from '../src/gather/thieving';

const item = (id: number, slot: number, count = 1, options: string[] = []) =>
    ({ id, slot, count, optionsWithIndex: options.map((text, i) => ({ text, opIndex: i + 1 })) });

describe('knight stun relog', () => {
    test('STUN_RELOG reads 0, 1 and auto; unset is auto', () => {
        expect(stunRelogMode(undefined)).toBe('auto');
        expect(stunRelogMode('')).toBe('auto');
        expect(stunRelogMode('auto')).toBe('auto');
        expect(stunRelogMode('0')).toBe('off');
        expect(stunRelogMode('1')).toBe('always');
        expect(() => stunRelogMode('2')).toThrow(/STUN_RELOG/);
    });

    test('auto relogs only a stun with no XP action; off never; a session with no relog never', () => {
        expect(shouldStunRelog({ mode: 'auto', canRelog: true, guestWork: false })).toBe(true);
        expect(shouldStunRelog({ mode: 'auto', canRelog: true, guestWork: true })).toBe(false);
        expect(shouldStunRelog({ mode: 'always', canRelog: true, guestWork: true })).toBe(true);
        expect(shouldStunRelog({ mode: 'off', canRelog: true, guestWork: false })).toBe(false);
        expect(shouldStunRelog({ mode: 'always', canRelog: false, guestWork: false })).toBe(false);
    });
});

describe('planStunGuest', () => {
    const base = { eq: [], magic: 1, fletch: 1, alchIds: new Set<number>(), remaining: 8 };

    test('food, coins and runes alone give no stun action, so the knight farm relogs', () => {
        const inv = [item(379, 0, 1, ['Eat']), item(995, 1, 5000), item(563, 2, 2), item(555, 3, 2)];
        expect(planStunGuest({ ...base, inv })).toBeUndefined();
    });

    test('feathers and arrow shafts make headless arrows inside the stun', () => {
        const inv = [item(314, 4, 300), item(52, 5, 300)];
        expect(planStunGuest({ ...base, inv })).toEqual({ kind: 'fletch', source: 4, target: 5, count: 5 });
    });

    test('bones are buried when 2 ticks of stun are left, not with 1', () => {
        const inv = [item(526, 7, 1, ['Bury'])];
        expect(planStunGuest({ ...base, inv, remaining: 2 })).toEqual({ kind: 'bury', slot: 7, opIndex: 1 });
        expect(planStunGuest({ ...base, inv, remaining: 1 })).toBeUndefined();
    });

    test('high alchemy needs Magic 55, the runes and 5 ticks of stun', () => {
        const inv = [item(561, 0, 10), item(554, 1, 50), item(1127, 2)];
        const alchIds = new Set([1127]);
        expect(planStunGuest({ ...base, inv, alchIds, magic: 55 })).toEqual({ kind: 'alch', slot: 2 });
        expect(planStunGuest({ ...base, inv, alchIds, magic: 54 })).toBeUndefined();
        expect(planStunGuest({ ...base, inv, alchIds, magic: 55, remaining: 4 })).toBeUndefined();
    });
});
