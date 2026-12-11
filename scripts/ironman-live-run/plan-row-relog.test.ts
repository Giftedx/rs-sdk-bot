import { describe, expect, test } from 'bun:test';
import { RELOG_REOPEN, canRelog, relogSession, setRelogHook } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { borrowSession, lendRelog } from './plan-row-live';

function fakeReal(name = 'IronHaggis') {
    let resolveEnd!: (e: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });
    const real = {
        name,
        ended,
        sdk: { getState: () => ({ gameMessages: [], recentDialogs: [] }) },
        client: {},
        onTick: () => () => {},
        tick: () => 1,
        direct: async () => ({ success: true, message: 'ok' }),
        close: async () => {},
    } as unknown as Session;
    // openBot (core/src/bot/open.ts) gives every real session a reopen hook.
    setRelogHook(real, RELOG_REOPEN, async () => fakeReal(name).real);
    return { real, resolveEnd };
}

describe('stun relog through a borrowed live session', () => {
    test('a borrowed session cannot relog by default: its logout is deferred', () => {
        const { real } = fakeReal();
        expect(canRelog(real)).toBe(true);
        const handle = borrowSession(real, { logoutComponentId: 2458 });
        expect(canRelog(handle.session)).toBe(false);
        handle.cleanup();
    });

    test('a lent relog logs the real session out, marks it ended, and the host reopen gives the next session', async () => {
        const { real, resolveEnd } = fakeReal();
        const handle = borrowSession(real, { logoutComponentId: 2458 });
        const events: string[] = [];
        let active = true;
        lendRelog(handle, real, {
            isActive: () => active,
            release: () => events.push('release'),
            onLoggedOut: () => { events.push('ended'); active = false; },
            logout: async s => { events.push(`logout ${s === real ? 'real' : 'proxy'}`); resolveEnd({ reason: 'logged-out' }); },
        });
        const next = fakeReal().real;
        // plan-row-live.ts runStepInProcess sets the reopen hook to the step host's openBot.
        setRelogHook(handle.session, RELOG_REOPEN, async () => { events.push('reopen'); return next; });
        expect(canRelog(handle.session)).toBe(true);
        expect(await relogSession(handle.session)).toBe(next);
        expect(events).toEqual(['release', 'logout real', 'ended', 'reopen']);
        expect(handle.realEnded()).toBe(true);
    });

    test('a borrow of a session that is no longer the active one refuses to relog', async () => {
        const { real } = fakeReal();
        const handle = borrowSession(real, { logoutComponentId: 2458 });
        let loggedOut = false;
        lendRelog(handle, real, { isActive: () => false, release: () => {}, onLoggedOut: () => {}, logout: async () => { loggedOut = true; } });
        setRelogHook(handle.session, RELOG_REOPEN, async () => fakeReal().real);
        await expect(relogSession(handle.session)).rejects.toThrow(/not the active session/);
        expect(loggedOut).toBe(false);
        handle.cleanup();
    });
});
