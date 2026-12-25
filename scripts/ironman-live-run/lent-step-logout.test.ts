// An abort logs the row's session out while a step still plays on a loan of it. The next cast of the step must not reach
// the server before the logout click: a High Level Alchemy delays the player, and a delayed player gets no logout.
import { expect, test } from 'bun:test';
import { confirmedLogout } from '../../packages/core/src/combat-end';
import type { Session } from '../../packages/core/src/inprocess';
import { logout } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { workerExecution } from '../../packages/core/src/worker-execution';
import { borrowSession } from './plan-row-live';
import { safeSettleSessions } from './session-safety';

const LOGOUT = 2458;
const flush = async () => { for (let n = 0; n < 20; n++) await Promise.resolve(); };

/** Takes the packets of a tick in their order. A cast delays the player (alchemy.rs2, p_delay(3)): the next packet that counts comes 5 ticks later. */
function server() {
    const listeners = new Set<() => void>(), inbox: { type: string; componentId?: number }[] = [], casts: number[] = [];
    let tick = 0, freeAt = 0, end!: (e: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { end = r; });
    const player = { worldX: 2531, worldZ: 4717, level: 0, combat: { inCombat: false, lastDamageTick: -1 } };
    const real = {
        name: 'HaggisNew', ended, tick: () => tick, bot: {}, client: {}, close: async () => {},
        sdk: { getState: () => ({ tick, inGame: true, player, nearbyNpcs: [], gameMessages: [] }) },
        onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        direct: async (a: { type: string; componentId?: number }) => { inbox.push(a); return { success: true }; },
    } as unknown as Session;
    const step = async () => {
        tick++;
        for (const a of inbox.splice(0)) {
            if (tick < freeAt) continue;
            if (a.type === 'spellOnItem') { casts.push(tick); freeAt = tick + 5; }
            if (a.componentId === LOGOUT) end({ reason: 'logged-out' });
        }
        for (const l of [...listeners]) l();
        await flush();
    };
    return { real, step, casts, tick: () => tick };
}

test('an abort ends the cast loop of the step first, so the first free tick takes the logout', async () => {
    const world = server(), loan = borrowSession(world.real, { logoutComponentId: LOGOUT }), step = workerExecution(() => {});
    step.bind(loan.session);
    const played = step.run(async () => {
        for (;;) {
            await loan.session.direct({ type: 'spellOnItem' } as never);
            await waitTicks(loan.session, 5);
        }
    }).catch((e: Error) => e.message);
    for (let i = 0; i < 20; i++) await world.step();
    expect(world.casts).toEqual([1, 7, 12, 17]);

    let done: boolean | undefined;
    void safeSettleSessions([world.real], false, 'LIVE_ANOMALY_ABORT: lost link', {
        confirmLogout: (s, o) => confirmedLogout(s, { ...o, press: (adapter, ms, opts) => logout(adapter, ms, { ...opts, lockstep: true }) }),
        settleFn: async ([s], _, __, opts) => await opts!.logout!(s!) === 'logged-out',
    }).then(ok => { done = ok; });
    for (let i = 0; i < 300 && done === undefined; i++) await world.step();
    expect(done).toBe(true);
    // The last cast holds the player up to tick 22.
    expect(world.tick()).toBeLessThanOrEqual(23);
    expect(world.casts).toHaveLength(4);
    expect(await played).toContain('LIVE_ANOMALY_ABORT: lost link');
    loan.cleanup();
});

test('a step that hands its loan back, and a planned logout, stop no other work', async () => {
    const world = server(), first = borrowSession(world.real, { logoutComponentId: LOGOUT });
    workerExecution(() => {}).bind(first.session);
    first.cleanup();
    const second = borrowSession(world.real, { logoutComponentId: LOGOUT }), step = workerExecution(() => {});
    step.bind(second.session);
    await safeSettleSessions([first.session], false, 'script exit 1', { settleFn: async () => true });
    expect(step.signal.aborted).toBe(false);
    await safeSettleSessions([world.real], true, 'wait-offline logout', { settleFn: async () => true });
    expect(step.signal.aborted).toBe(false);
    second.cleanup();
});
