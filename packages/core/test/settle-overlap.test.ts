import { expect, test } from 'bun:test';
import { settle } from '../src/bot';
import type { Session } from '../src/inprocess';
import { tickWaits } from '../src/tick-stream';

test('an old settled session cannot hide a new owned session or its prior failure', async () => {
    const closed: string[] = [], lines: string[] = [];
    const session = (name: string) => ({ name, ended: Promise.resolve({ reason: 'logged-out' }), close: async () => { closed.push(name); } }) as unknown as Session;
    const first = session('first'), next = session('next');
    expect(await settle([first], false, 'first failed', { log: line => lines.push(line) })).toBe(false);
    expect(await settle([first, next], true, 'both ended', { log: line => lines.push(line) })).toBe(false);
    expect(closed).toEqual(['first', 'next']);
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
