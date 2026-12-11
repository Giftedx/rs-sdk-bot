import { describe, expect, test } from 'bun:test';
import type { Session } from '../inprocess';
import { ledgers, settling } from './monitors';
import { RELOG_LOGOUT, RELOG_REOPEN, canRelog, isRelogEnded, latestSession, relogLogout, relogSession, setRelogHook } from './relog';

const fake = (name = 'Relogger', ticks = 40): Session => ({
    name,
    tick: () => ticks,
    ended: Promise.resolve({ reason: 'logged-out' }),
    close: async () => {},
}) as unknown as Session;

describe('relogSession', () => {
    test('a session with no reopen hook cannot relog', async () => {
        const s = fake();
        expect(canRelog(s)).toBe(false);
        await expect(relogSession(s)).rejects.toThrow(/no reopen hook/);
    });

    test('runs the session logout hook, then the reopen hook, and links the new session', async () => {
        const s = fake('A');
        const next = fake('A');
        const calls: string[] = [];
        setRelogHook(s, RELOG_LOGOUT, async () => { calls.push('logout'); });
        setRelogHook(s, RELOG_REOPEN, async () => { calls.push('reopen'); return next; });
        expect(canRelog(s)).toBe(true);
        expect(await relogSession(s)).toBe(next);
        expect(calls).toEqual(['logout', 'reopen']);
        expect(latestSession(s)).toBe(next);
        const third = fake('A');
        setRelogHook(next, RELOG_LOGOUT, async () => {});
        setRelogHook(next, RELOG_REOPEN, async () => third);
        await relogSession(next);
        expect(latestSession(s)).toBe(third);
    });

    test('retries a login the server refuses while it still holds the old player', async () => {
        const s = fake('B');
        const next = fake('B');
        let tries = 0;
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => {
            if (++tries < 3) throw new Error('login refused: already logged in');
            return next;
        });
        expect(await relogSession(s, { sleep: async () => {} })).toBe(next);
        expect(tries).toBe(3);
    });

    test('a login error that waiting does not clear is thrown at once', async () => {
        const s = fake('C');
        let tries = 0;
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => { tries++; throw new Error('invalid password'); });
        await expect(relogSession(s, { sleep: async () => {} })).rejects.toThrow(/invalid password/);
        expect(tries).toBe(1);
    });
});

describe('relogLogout', () => {
    test('logs out with the end callbacks held back, then prints the LEDGER line of the session', async () => {
        const s = fake('D');
        const lines: string[] = [];
        let settlingDuringLogout = false;
        ledgers.set(s, {
            stop: () => ({
                ticks: 40, xpGain: 2107, idlePct: 0, standStill: 0, standStillPct: 0, longestIdle: [], idleBy: [],
                counts: { xp: 20, inventory: 0, move: 0, anim: 20, dialog: 0, stun: 0, idle: 0 },
            }),
        } as any);
        await relogLogout(s, {
            log: l => lines.push(l),
            logout: async x => { settlingDuringLogout = settling.has(x); return 'logged-out'; },
        });
        expect(settlingDuringLogout).toBe(true);
        expect(lines.length).toBe(1);
        expect(lines[0]).toStartWith('LEDGER ');
        expect(lines[0]).toContain('bot=D');
        expect(ledgers.has(s)).toBe(false);
        expect(isRelogEnded(s)).toBe(true);
    });

    test('a refused logout keeps the session and its end callbacks', async () => {
        const s = fake('E');
        await expect(relogLogout(s, { log: () => {}, logout: async () => 'timeout' })).rejects.toThrow(/relog logout: timeout/);
        expect(settling.has(s)).toBe(false);
        expect(isRelogEnded(s)).toBe(false);
    });
});
