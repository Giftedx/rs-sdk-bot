import { describe, expect, test } from 'bun:test';
import { fleetGitWindowAsync } from '../fleet-lease';
import { rejection } from '../../test/fixtures/rejection';
import type { Session } from '../inprocess';
import { ledgers, settling } from './monitors';
import { RELOG_GATE_PAUSE_MS, RELOG_GATE_WAIT_MS, RELOG_LOGOUT, RELOG_REOPEN, canRelog, chainTick, isRelogEnded, isRelogPending, latestSession, relogLogout, relogSession, setRelogHook, settleTargets } from './relog';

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
        expect(String(await rejection(relogSession(s)))).toMatch(/no reopen hook/);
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
        expect(String(await rejection(relogSession(s, { sleep: async () => {} })))).toMatch(/invalid password/);
        expect(tries).toBe(1);
    });

    test('retries transient claim-authority ref-lock rejections with 1s backoff', async () => {
        const s = fake('CL');
        const next = fake('CL');
        let tries = 0;
        const sleeps: number[] = [];
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => {
            if (++tries < 3) {
                throw new Error("fleet swarm claim authority unavailable or changed: ! [remote rejected] 340a3c96 -> fleet-trade-claim/nothaggis (cannot lock ref 'refs/heads/fleet-trade-claim/nothaggis')");
            }
            return next;
        });
        expect(await relogSession(s, { sleep: async ms => { sleeps.push(ms); } })).toBe(next);
        expect(tries).toBe(3);
        expect(sleeps).toEqual([1000, 2000]);
    });

    test('retries a claim whose Git time budget ended', async () => {
        const s = fake('CT');
        const next = fake('CT');
        let tries = 0;
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => {
            // The real text of a spent Git time budget; no Git command starts.
            if (++tries < 2) await fleetGitWindowAsync('.', 'fleet swarm claim authority', 0)(['version']);
            return next;
        });
        expect(await relogSession(s, { sleep: async () => {} })).toBe(next);
        expect(tries).toBe(2);
    });

    test('waits offline for a release gate that another process clears, and spends no login try on it', async () => {
        const s = fake('G');
        const next = fake('G');
        const refusals = [
            ...Array(8).fill('no worker progress: active legacy/different release; wait offline for coordinated rollout'),
            'no worker progress: release peer state unknown; verify offline before rollout',
            ...Array(4).fill('login refused: already logged in'),
        ];
        const sleeps: number[] = [];
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => {
            const refusal = refusals.shift();
            if (refusal) throw new Error(refusal);
            return next;
        });
        expect(await relogSession(s, { sleep: async ms => { sleeps.push(ms); } })).toBe(next);
        expect(sleeps.slice(0, 9)).toEqual(Array(9).fill(RELOG_GATE_PAUSE_MS));
    });

    test('the wait for the release gate has a bound', async () => {
        const s = fake('GB');
        let waited = 0;
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => { throw new Error('no worker progress: active legacy/different release; wait offline for coordinated rollout'); });
        expect(String(await rejection(relogSession(s, { sleep: async ms => { waited += ms; } })))).toMatch(/different release/);
        expect(waited).toBe(RELOG_GATE_WAIT_MS);
    });

    test.each([
        'no worker progress: release source changed; live starts paused',
        'no worker progress: release pin missing; live starts paused',
        'live admission paused by stop file',
        'fleet account claim held by swarm (a by pid 1 since 2026-01-01T00:00:00.000Z; logout unproved)',
        'fleet account claim held by swarm (a by pid 1 since 2026-01-01T00:00:00.000Z; logout held)',
    ])('fails at once on a refusal that no wait clears: %s', async refusal => {
        const s = fake('N');
        let tries = 0;
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => { tries++; throw new Error(refusal); });
        expect(String(await rejection(relogSession(s, { sleep: async () => {} })))).toContain(refusal);
        expect(tries).toBe(1);
    });

    test('does not retry a real held claim conflict', async () => {
        const s = fake('CH');
        let tries = 0;
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => {
            tries++;
            throw new Error('fleet swarm claim held by cloud');
        });
        expect(String(await rejection(relogSession(s, { sleep: async () => {} })))).toMatch(/fleet swarm claim held by cloud/);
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
        expect(String(await rejection(relogLogout(s, { log: () => {}, logout: async () => 'timeout' })))).toMatch(/relog logout: timeout/);
        expect(settling.has(s)).toBe(false);
        expect(isRelogEnded(s)).toBe(false);
    });
});

describe('relog chain', () => {
    test('the relog is pending from the logout until the new session returns, and after a failed login', async () => {
        const s = fake('P');
        const next = fake('P');
        const seen: boolean[] = [];
        setRelogHook(s, RELOG_LOGOUT, async () => { seen.push(isRelogPending(s)); });
        setRelogHook(s, RELOG_REOPEN, async () => { seen.push(isRelogPending(s)); return next; });
        await relogSession(s);
        expect(seen).toEqual([true, true]);
        expect(isRelogPending(s)).toBe(false);
        const dead = fake('P');
        setRelogHook(dead, RELOG_LOGOUT, async () => {});
        setRelogHook(dead, RELOG_REOPEN, async () => { throw new Error('banned'); });
        expect(String(await rejection(relogSession(dead)))).toMatch(/banned/);
        expect(isRelogPending(dead)).toBe(false);
    });

    test('chainTick adds the ticks of every replaced session to the latest one', async () => {
        const a = fake('C', 40);
        const b = fake('C', 25);
        const c = fake('C', 7);
        setRelogHook(a, RELOG_LOGOUT, async () => {});
        setRelogHook(a, RELOG_REOPEN, async () => b);
        setRelogHook(b, RELOG_LOGOUT, async () => {});
        setRelogHook(b, RELOG_REOPEN, async () => c);
        expect(chainTick(a)).toBe(40);
        await relogSession(a);
        await relogSession(b);
        expect(chainTick(a)).toBe(72);
        expect(chainTick(b)).toBe(32);
    });

    test('settle targets the latest session of a relog and drops a relogged-out session with no successor', async () => {
        const a = fake('T');
        const b = fake('T');
        setRelogHook(a, RELOG_LOGOUT, async () => {});
        setRelogHook(a, RELOG_REOPEN, async () => b);
        await relogSession(a);
        const other = fake('U');
        expect(settleTargets([a, b, other])).toEqual([b, other]);
        const lost = fake('V');
        await relogLogout(lost, { log: () => {}, logout: async () => 'logged-out' });
        expect(settleTargets([lost, other])).toEqual([other]);
    });
});
