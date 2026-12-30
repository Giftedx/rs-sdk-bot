import { expect, test } from 'bun:test';
import { attachLedger, closeWithin, loggedOutBySettle, setSessionLog, settle } from '../src/bot';
import { startLedger } from '../src/ledger';
import type { Session } from '../src/inprocess';
import { holdSessionStop } from '../src/stop-hold';
import { tickWaits } from '../src/tick-stream';

test('an old settled session cannot hide a new owned session or its prior failure', async () => {
    const closed: string[] = [], lines: string[] = [];
    const session = (name: string) => ({ name, ended: Promise.resolve({ reason: 'logged-out' }), close: async () => { closed.push(name); } }) as unknown as Session;
    const first = session('first'), next = session('next');
    expect(await settle([first], false, 'first failed', { log: line => lines.push(line) })).toBe(false);
    expect(await settle([first, next], true, 'both ended', { log: line => lines.push(line) })).toBe(false);
    expect(closed).toEqual(['first', 'next']);
    expect([first, next].map(loggedOutBySettle)).toEqual([true, true]);
    expect(lines.filter(line => line.startsWith('RESULT')).at(-1)).toBe('RESULT fail both ended');
});

test('settle restores tickWaits.active on both normal completion and logout error', async () => {
    const before = tickWaits.active;
    const okSession = { name: 'okbot', ended: Promise.resolve({ reason: 'logged-out' }), close: async () => {} } as unknown as Session;
    expect(await settle([okSession], true, 'done', { log: () => {}, logout: async () => 'logged-out' })).toBe(true);
    expect(tickWaits.active).toBe(before);

    const errSession = { name: 'errbot', ended: Promise.resolve({ reason: 'disconnected' }), close: async () => {} } as unknown as Session;
    await expect(settle([errSession], true, 'boom', {
        log: () => {},
        logout: async () => { throw Error('logout exploded'); },
    })).rejects.toThrow('logout exploded');
    expect(tickWaits.active).toBe(before);
    expect([okSession, errSession].map(loggedOutBySettle)).toEqual([true, false]);
});

test('settle leaves combat with guards active before logout, and retries leaveCombat once after logout timeout', async () => {
    const prevLockstep = process.env.SIM_LOCKSTEP;
    process.env.SIM_LOCKSTEP = '1';
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
        let tick = 0;
        let inCombat = true;
        let lastDamageTick = 0;
        let logoutClicks = 0;
        let firstTimeoutAtTick = Infinity;
        const listeners = new Set<() => void>();
        let resolveEnd!: (v: { reason: string }) => void;
        const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });

        const s = {
            name: 'combatSettleBot',
            tick: () => tick,
            onTick: (cb: () => void) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            },
            sdk: {
                getState: () => ({
                    tick,
                    player: {
                        index: 1,
                        worldX: 3222,
                        worldZ: 3218,
                        level: 0,
                        combat: { inCombat, lastDamageTick },
                    },
                    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50 }],
                    inventory: [],
                    nearbyNpcs: [],
                    nearbyPlayers: [],
                }),
            },
            direct: async (a: { type: string; componentId?: number }) => {
                if (a.type === 'clickComponent') {
                    logoutClicks++;
                    // First logout window (50 ticks in lockstep) times out while still in combat;
                    // retry leaveCombat quiets combat and second logout succeeds.
                    if (logoutClicks <= 50) {
                        inCombat = true;
                        lastDamageTick = tick;
                        if (logoutClicks === 50) firstTimeoutAtTick = tick;
                    } else if (!inCombat) {
                        resolveEnd({ reason: 'logged-out' });
                    }
                }
                return { success: true };
            },
            ended,
            close: async () => {},
        } as unknown as Session;

        timer = setInterval(() => {
            tick++;
            // Clear combat once initial leaveCombat waits, and again 2 ticks after first logout times out.
            if (tick === 2 || tick >= firstTimeoutAtTick + 2) {
                inCombat = false;
                lastDamageTick = -100;
            }
            for (const cb of [...listeners]) cb();
        }, 1);

        const lines: string[] = [];
        const ok = await settle([s], true, 'combat end', { log: line => lines.push(line) });
        expect(ok).toBe(true);
        expect(lines.filter(l => l.startsWith('SETTLE_LEAVE phase=initial '))).toHaveLength(1);
        expect(lines.filter(l => l.startsWith('SETTLE_LEAVE phase=retry '))).toHaveLength(1);
        expect(lines.some(l => l === 'LOGOUT logged-out')).toBe(true);
    } finally {
        if (timer) clearInterval(timer);
        if (prevLockstep === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = prevLockstep;
    }
});

test('settle uses client.selfSlot so NPCs targeting out-of-view players do not trigger combat leave', async () => {
    const lines: string[] = [];
    const s = {
        name: 'calmClientSlotBot',
        client: { selfSlot: 42 },
        sdk: {
            getState: () => ({
                tick: 10,
                player: { worldX: 2664, worldZ: 3280, level: 0, combat: { inCombat: false, lastDamageTick: -100 } },
                nearbyPlayers: [],
                nearbyNpcs: [{ index: 23, hp: 50, targetIndex: 32768 + 99 }],
            }),
        },
        ended: Promise.resolve({ reason: 'logged-out' }),
        close: async () => {},
    } as unknown as Session;
    expect(await settle([s], true, 'done', { log: l => lines.push(l) })).toBe(true);
    expect(lines.some(l => l.startsWith('SETTLE_LEAVE'))).toBe(false);
});

test('a script that gave way to the stop at a safe place gets no combat walk before the logout', async () => {
    const lines: string[] = [];
    const s = {
        name: 'gaveWayBot',
        tick: () => 10,
        onTick: () => () => {},
        direct: async () => ({ success: true }),
        sdk: { getState: () => ({ tick: 10, player: { worldX: 2598, worldZ: 3160, level: 0, combat: { inCombat: false, lastDamageTick: 8 } }, nearbyNpcs: [], nearbyPlayers: [] }) },
        ended: new Promise(resolve => setTimeout(() => resolve({ reason: 'logged-out' }), 20)),
        close: async () => {},
    } as unknown as Session;
    holdSessionStop(s.sdk).release({ stay: true });
    expect(await settle([s], false, 'stop file', { log: l => lines.push(l) })).toBe(false);
    expect(lines.some(l => l.startsWith('SETTLE_LEAVE') || l.startsWith('WARN settle leaveCombat'))).toBe(false);
    expect(lines).toContain('LOGOUT logged-out');
});

test('settle prints the LEDGER line after LOGOUT, with the logout ticks in its post segment', async () => {
    let tick = 1;
    const listeners = new Set<() => void>();
    const state: any = { tick: 1, player: { worldX: 3222, worldZ: 3218, level: 0, animId: -1, combat: { inCombat: false, lastDamageTick: -100 } }, skills: [], inventory: [], nearbyNpcs: [], nearbyPlayers: [] };
    const step = () => { tick++; state.tick = tick; for (const cb of [...listeners]) cb(); };
    const s = {
        name: 'ledgerSettleBot',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: { getState: () => state },
        ended: Promise.resolve({ reason: 'logged-out' }),
        close: async () => {},
    } as unknown as Session;
    const led = startLedger(s as any, () => null, 50, { fromLogin: true });
    attachLedger(s, led);
    step(); step();
    const lines: string[] = [];
    // The logout takes two ticks: the click tick and the tick the server ends the session.
    expect(await settle([s], true, 'done', { log: l => lines.push(l), logout: async () => { step(); step(); return 'logged-out'; } })).toBe(true);
    const logoutAt = lines.indexOf('LOGOUT logged-out');
    const ledgerAt = lines.findIndex(l => l.startsWith('LEDGER '));
    expect(logoutAt).toBeGreaterThanOrEqual(0);
    expect(ledgerAt).toBeGreaterThan(logoutAt);
    expect(ledgerAt).toBeLessThan(lines.findIndex(l => l.startsWith('RESULT ')));
    expect(lines[ledgerAt]).toMatch(/^LEDGER ticks=5 .* pre=1 post=2 at=\d+ bot=ledgerSettleBot$/);
    // The settlement removed the ledger: a later close prints no second LEDGER line.
    setSessionLog(s, l => lines.push(l));
    await closeWithin([s], 1000);
    expect(lines.filter(l => l.startsWith('LEDGER '))).toHaveLength(1);
});

test('a session closed outside the settlement prints its ledger to the session log', async () => {
    let tick = 3;
    const cbs = new Set<() => void>();
    const state: any = { tick: 3, player: { worldX: 1, worldZ: 1, level: 0, animId: -1 }, skills: [] };
    const s = { name: 'closedBot', tick: () => tick, onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); }, sdk: { getState: () => state }, close: async () => {} } as unknown as Session;
    attachLedger(s, startLedger(s as any, () => null, 50, { fromLogin: true }));
    const lines: string[] = [];
    setSessionLog(s, l => lines.push(l));
    tick++; for (const cb of [...cbs]) cb();
    await closeWithin([s], 1000);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^LEDGER ticks=4 .* pre=3 post=0 at=\d+ bot=closedBot$/);
    await closeWithin([s], 1000);
    expect(lines).toHaveLength(1);
});

test('settle stops hpFloor before logout when the session is out of combat', async () => {
    const events: string[] = [];
    const s = {
        name: 'plannedLowSettleBot',
        [Symbol.for('rs-sdk.hpFloor')]: {
            stop: () => events.push('hpFloor.stop'),
        },
        sdk: {
            getState: () => ({
                tick: 10,
                player: { index: 1, worldX: 2653, worldZ: 3302, level: 0, combat: { inCombat: false, lastDamageTick: -1 } },
                nearbyNpcs: [],
                nearbyPlayers: [],
            }),
        },
        ended: Promise.resolve({ reason: 'logged-out' }),
        close: async () => {},
    } as unknown as Session;

    expect(await settle([s], true, 'done', {
        log: () => {},
        logout: async () => {
            events.push('logout');
            return 'logged-out';
        },
    })).toBe(true);
    expect(events[0]).toBe('hpFloor.stop');
    expect(events).toContain('logout');
    expect(events.indexOf('hpFloor.stop')).toBeLessThan(events.indexOf('logout'));
});

test('settle does NOT stop real hpFloor when settling a borrowed session proxy', async () => {
    const events: string[] = [];
    const real = {
        name: 'pooledRealBot',
        [Symbol.for('rs-sdk.hpFloor')]: {
            stop: () => events.push('real.hpFloor.stop'),
        },
        sdk: {
            getState: () => ({
                tick: 10,
                player: { index: 1, worldX: 2945, worldZ: 3368, level: 0, combat: { inCombat: false, lastDamageTick: -1 } },
                nearbyNpcs: [],
                nearbyPlayers: [],
            }),
        },
        ended: Promise.resolve({ reason: 'logged-out' }),
        close: async () => {},
    } as unknown as Session;
    const borrowed = new Proxy(real as unknown as Record<PropertyKey, unknown>, {
        get(target, prop) {
            if (prop === Symbol.for('rsbot.borrowedFrom')) return real;
            const v = Reflect.get(target, prop, target);
            return typeof v === 'function' ? v.bind(target) : v;
        },
    }) as unknown as Session;

    expect(await settle([borrowed], true, 'borrowed step done', {
        log: () => {},
        logout: async () => {
            events.push('borrowed.logout');
            return 'logged-out';
        },
    })).toBe(true);
    expect(events).toEqual(['borrowed.logout']);

    expect(await settle([real], true, 'real done', {
        log: () => {},
        logout: async () => {
            events.push('real.logout');
            return 'logged-out';
        },
    })).toBe(true);
    expect(events).toEqual(['borrowed.logout', 'real.hpFloor.stop', 'real.logout', 'real.hpFloor.stop']);
});
