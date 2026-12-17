// Live IronKilt plan-59 on #2539: a fresh login logged `LOGIN_TRIGGER {..."action":"relog","realLogin":false,...}`,
// because the step host lends the session (borrowSession) with a getState that hides the messages from before the loan,
// "Welcome to RuneScape." too. The tracker must read the login as real through that open path.
import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { loginTriggerArmed, loginTriggerState, trackLoginTriggers } from '../../packages/core/src/login-triggers';
import { questDefinitions } from '../../packages/core/src/quest-status';
import { borrowSession } from './plan-row-live';

const GREEN = 0x00f800, RED = 0xf80000;

function liveReal(messages: { text: string; tick: number }[]) {
    let t = 1;
    const listeners = new Set<() => void>();
    const names = new Map(questDefinitions().map(q => [q.id, q.name]));
    const colours: Record<string, number> = { 'Underground Pass': GREEN, Regicide: RED, 'Monkey Madness': GREEN, 'The Grand Tree': GREEN };
    const state = { tick: 1, gameMessages: messages, recentDialogs: [] as unknown[] };
    const real = {
        name: 'IronKilt',
        ended: new Promise(() => {}),
        sdk: { getState: () => state },
        client: { ingame: true, ifType: (id: number) => ({ colour: colours[names.get(id) ?? ''] ?? 0 }) },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        tick: () => t,
        direct: async () => ({ success: true, message: 'ok' }),
        close: async () => {},
    } as unknown as Session;
    const step = () => { t++; state.tick = t; for (const l of [...listeners]) l(); };
    return { real, step };
}

test('a fresh login lent to a step reads as real: the welcome from before the loan still counts', () => {
    const { real, step } = liveReal([{ text: 'Welcome to RuneScape.', tick: 1 }]);
    // openBot (open.ts) starts the tracker, then plan-row-live.ts pooledOpen lends the session at once.
    trackLoginTriggers(real);
    const handle = borrowSession(real, { logoutComponentId: 2458 });
    // The loan hides the welcome from the step: the cause.
    expect((handle.session.sdk.getState() as any).gameMessages).toEqual([]);
    step();
    expect(loginTriggerState(handle.session)?.realLogin).toBe(true);
    expect(loginTriggerArmed(handle.session, 'regicide-messenger')).toBe(true);
    handle.cleanup();
});

test('a takeover lent to a step still reads as no login script', () => {
    const { real, step } = liveReal([]);
    trackLoginTriggers(real);
    const handle = borrowSession(real, { logoutComponentId: 2458 });
    step();
    expect(loginTriggerState(handle.session)?.realLogin).toBe(false);
    expect(loginTriggerArmed(handle.session, 'regicide-messenger')).toBe(false);
    handle.cleanup();
});
