import { describe, expect, test } from 'bun:test';
import { STUN_FAIL_SKIP_TICKS, STUN_HIT_SKIP_TICKS, planStunGuest, shouldStunRelog, stunIronCasts, stunRelogMode } from '../src/gather/thieving';
import type { Session } from '../../core/src/inprocess';
import { RELOG_LOGOUT, RELOG_REOPEN, relogSession, setRelogHook } from '../../core/src/bot';
import { watchWorkerStop } from '../src/stop';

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

    test('auto relogs only when the stand it skips is longer than the relog price (6 + the login ticks)', () => {
        // "You fail to pick": the hit and the stun are 10 ticks away; a relog costs 6 + 2.
        expect(shouldStunRelog({ mode: 'auto', canRelog: true, guestWork: false, skipTicks: STUN_FAIL_SKIP_TICKS })).toBe(true);
        // At the hit only the 8-tick stun is left: a relog skips 8 and costs 8, so the account waits.
        expect(shouldStunRelog({ mode: 'auto', canRelog: true, guestWork: false, skipTicks: STUN_HIT_SKIP_TICKS })).toBe(false);
        expect(shouldStunRelog({ mode: 'auto', canRelog: true, guestWork: false, skipTicks: 3 })).toBe(false);
        expect(shouldStunRelog({ mode: 'always', canRelog: true, guestWork: false, skipTicks: 3 })).toBe(true);
    });
});

describe('planStunGuest', () => {
    test('Fight Arena combat XP reduces the banked iron needed for Magic 80', () => {
        expect(stunIronCasts('49', 202317)).toBe(49);
        expect(stunIronCasts('to80', 202317)).toBe(49);
        expect(stunIronCasts('to80', 267168)).toBe(1);
        expect(stunIronCasts('to80', 267169)).toBe(0);
        expect(stunIronCasts('to80', 202317, 10)).toBe(123);
        expect(() => stunIronCasts('to80', 202317, 0)).toThrow();
        expect(() => stunIronCasts('to80', NaN)).toThrow();
        expect(stunIronCasts(undefined, 202317)).toBe(0);
        for (const bad of ['-2', 'to0', 'to100', '42.5']) expect(() => stunIronCasts(bad, 202317)).toThrow();
    });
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

    test('iron is reserved unless requested and a three-tick Superheat can make iron', () => {
        const inv = [item(561, 0, 49), item(440, 1)];
        const ready = { ...base, inv, eq: [item(1387, 3)], magic: 43, smithing: 15, superheatIron: true, remaining: 3 };
        expect(planStunGuest(ready)).toEqual({ kind: 'superheat', slot: 1 });
        for (const change of [{ superheatIron: false }, { remaining: 2 }, { magic: 42 }, { smithing: 14 },
            { eq: [] }, { inv: [item(440, 1)] }, { inv: [...inv, item(453, 2, 2)], smithing: 99 }]) {
            expect(planStunGuest({ ...ready, ...change })).toBeUndefined();
        }
    });
});

describe('worker stop watch across a relog', () => {
    const session = (name: string) => {
        let end!: (v: { reason: string }) => void;
        const s = { name: `ZzStopRelog${name}`, tick: () => 0, ended: new Promise<{ reason: string }>(r => { end = r; }), close: async () => {} } as unknown as Session;
        return { s, end: () => end({ reason: 'logged-out' }) };
    };

    test('a relog does not stop the worker; the end of the new session does', async () => {
        const a = session('A');
        const b = session('A');
        let release!: () => void;
        const loggedOut = new Promise<void>(r => { release = r; });
        setRelogHook(a.s, RELOG_LOGOUT, async () => { a.end(); release(); await Bun.sleep(0); });
        setRelogHook(a.s, RELOG_REOPEN, async () => b.s);
        const watch = watchWorkerStop(a.s);
        const relog = relogSession(a.s);
        await loggedOut;
        await Bun.sleep(0);
        expect(watch.isStopped()).toBe(false);
        await relog;
        await Bun.sleep(0);
        expect(watch.isStopped()).toBe(false);
        b.end();
        await Bun.sleep(0);
        expect(watch.isStopped()).toBe(true);
        expect(watch.hasEnded()).toBe(true);
    });

    test('a failed relog login stops the worker', async () => {
        const a = session('B');
        setRelogHook(a.s, RELOG_LOGOUT, async () => { a.end(); });
        setRelogHook(a.s, RELOG_REOPEN, async () => { throw new Error('banned'); });
        const watch = watchWorkerStop(a.s);
        await expect(relogSession(a.s)).rejects.toThrow(/banned/);
        await Bun.sleep(0);
        expect(watch.isStopped()).toBe(true);
    });

    test('a session end with no relog still stops the worker', async () => {
        const a = session('C');
        const watch = watchWorkerStop(a.s);
        a.end();
        await Bun.sleep(0);
        expect(watch.isStopped()).toBe(true);
    });
});
