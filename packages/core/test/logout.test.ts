import { test, expect } from 'bun:test';
import { componentId, logout, logoutQuiet } from '../src/logout';

test('the no-damage sentinel does not cost a combat window on a short session', () => {
    expect(logoutQuiet(2, -1, false)).toBe(true);
    expect(logoutQuiet(2, -1, true)).toBe(false);
    expect(logoutQuiet(16, 0, false)).toBe(false);
    expect(logoutQuiet(17, 0, false)).toBe(true);
});

test('componentId reads the id from the interface pack by name', () => {
    expect(componentId('logout:try_logout')).toBe(2458);
});

test('logout clicks the logout button and waits for the server to end the session', async () => {
    let clicked = -1;
    let end!: (v: { reason: string }) => void;
    const s = { sdk: { sendClickComponent: async (id: number) => { clicked = id; setTimeout(() => end({ reason: 'logged-out' }), 5); return { success: true }; } }, ended: new Promise<{ reason: string }>(r => { end = r; }) };
    expect(await logout(s as any, 2000)).toBe('logged-out');
    expect(clicked).toBe(2458);
});

test('logout reports a timeout when the server never ends the session (e.g. in combat)', async () => {
    const s = { sdk: { sendClickComponent: async () => ({ success: true }) }, ended: new Promise<{ reason: string }>(() => {}) };
    expect(await logout(s as any, 50)).toBe('timeout');
});

test('logout keeps clicking until the server accepts it (the first clicks fall in the combat window)', async () => {
    let clicks = 0;
    let end!: (v: { reason: string }) => void;
    const s = { sdk: { sendClickComponent: async () => { clicks++; if (clicks === 3) setTimeout(() => end({ reason: 'logged-out' }), 1); return { success: true }; } }, ended: new Promise<{ reason: string }>(r => { end = r; }) };
    expect(await logout(s as any, 2000, { retryMs: 10 })).toBe('logged-out');
    expect(clicks).toBe(3);
});

test('logout clicks again within one tick by default (a skilling delay drops clicks that land in it)', async () => {
    let clicks = 0;
    const s = { sdk: { sendClickComponent: async () => { clicks++; return { success: true }; } }, ended: new Promise<{ reason: string }>(() => {}) };
    expect(await logout(s as any, 1300)).toBe('timeout');
    // 300 ms ticks: 1300 ms must give at least 4 clicks, not the 1 a 1500 ms retry gives.
    expect(clicks).toBeGreaterThanOrEqual(4);
});

// Seen (bankx8v0r3): the engine logged the player out (P_LOGOUT, removePlayer, LOGOUT packet), but
// the socket closed before the lite session read that packet, so the session ended as 'disconnected'.
test('a disconnect after a logout click remains unconfirmed', async () => {
    let end!: (v: { reason: string }) => void;
    const s = { sdk: { sendClickComponent: async () => { setTimeout(() => end({ reason: 'disconnected' }), 5); return { success: true }; } }, ended: new Promise<{ reason: string }>(r => { end = r; }) };
    expect(await logout(s as any, 2000)).toBe('disconnected');
});

test('a disconnect before any logout click is still reported as disconnected', async () => {
    const s = { sdk: { sendClickComponent: async () => ({ success: true }) }, ended: Promise.resolve({ reason: 'disconnected' }) };
    expect(await logout(s as any, 2000)).toBe('disconnected');
});

test('a click that never resolves cannot hang logout past its deadline', async () => {
    const s = { sdk: { sendClickComponent: () => new Promise(() => {}) }, ended: new Promise<{ reason: string }>(() => {}) };
    const t0 = Date.now();
    expect(await logout(s as any, 100, { retryMs: 20 })).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(1000);
});

test('logout closes an open bank/side modal before clicking logout:try_logout (Rev 289 ModalState.SIDE)', async () => {
    let bankOpen = true;
    const ops: string[] = [];
    let end!: (v: { reason: string }) => void;
    const s = {
        sdk: {
            getState: () => ({ modalOpen: bankOpen, bank: { isOpen: bankOpen } }),
            sendCloseModal: async () => { ops.push('closeModal'); bankOpen = false; return { success: true }; },
            sendClickComponent: async (id: number) => {
                ops.push(`click:${id}:${bankOpen ? 'blocked' : 'ok'}`);
                if (!bankOpen) setTimeout(() => end({ reason: 'logged-out' }), 1);
                return { success: true };
            },
        },
        ended: new Promise<{ reason: string }>(r => { end = r; }),
    };
    expect(await logout(s as any, 2000, { retryMs: 10 })).toBe('logged-out');
    expect(ops).toEqual(['closeModal', 'click:2458:ok']);
});

test('lockstep logout sends at most one click per game tick even when a tick stalls past retryMs', async () => {
    const clicksAtTick: number[] = [];
    let currentTick = 5;
    const tickCbs = new Set<() => void>();
    let end!: (v: { reason: string }) => void;
    const s = {
        sdk: {
            sendClickComponent: async (id: number) => {
                expect(id).toBe(2458);
                clicksAtTick.push(currentTick);
                return { success: true };
            },
        },
        onTick: (cb: () => void) => {
            tickCbs.add(cb);
            return () => { tickCbs.delete(cb); };
        },
        ended: new Promise<{ reason: string }>(r => { end = r; }),
    };

    const done = logout(s as any, 2000, { retryMs: 25, lockstep: true });
    // Stall longer than 3x retryMs on tick 5 before tick 6 arrives: must NOT emit a duplicate click on tick 5.
    await new Promise(r => setTimeout(r, 90));
    expect(clicksAtTick).toEqual([5]);

    // Advancing to tick 6 allows the single tick-6 retry; stalling again before s.ended still sends only one click on tick 6.
    currentTick = 6;
    for (const cb of [...tickCbs]) cb();
    await new Promise(r => setTimeout(r, 90));
    expect(clicksAtTick).toEqual([5, 6]);

    end({ reason: 'logged-out' });
    expect(await done).toBe('logged-out');
    expect(clicksAtTick).toEqual([5, 6]);
});

test('lockstep logout honors its wall-clock deadline without sending a duplicate click if no tick ever arrives', async () => {
    let clicks = 0;
    const s = {
        sdk: { sendClickComponent: async () => { clicks++; return { success: true }; } },
        onTick: () => () => {},
        ended: new Promise<{ reason: string }>(() => {}),
    };
    const t0 = Date.now();
    expect(await logout(s as any, 80, { retryMs: 15, lockstep: true })).toBe('timeout');
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(clicks).toBe(1);
});
