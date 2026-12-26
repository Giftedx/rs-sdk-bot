// An abort logs the row's session out while a step still plays on a loan of it. The next cast of the step must not reach
// the server before the logout click: a High Level Alchemy delays the player, and a delayed player gets no logout.
import { describe, expect, test } from 'bun:test';
import { confirmedLogout } from '../../packages/core/src/combat-end';
import { startEatGuard } from '../../packages/core/src/eat-guard';
import type { Session } from '../../packages/core/src/inprocess';
import { logoutAdapter } from '../../packages/core/src/bot/monitors';
import { logout } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { installHpFloor } from '../../packages/core/src/hp-floor';
import { PROTECT } from '../../packages/core/src/prayer-guard';
import { scriptStopHolds } from '../../packages/core/src/stop-hold';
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
    const player = { worldX: 2531, worldZ: 4717, level: 0, hp: 50, maxHp: 50, combat: { inCombat: false, lastDamageTick: -1 } };
    const inventory = [{ slot: 0, id: 379, count: 1, name: 'Lobster', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    const prayers = { prayerPoints: 0, activePrayers: Array(15).fill(false) as boolean[] };
    const real = {
        name: 'HaggisNew', ended, tick: () => tick, bot: {}, client: {}, close: async () => {},
        sdk: { getState: () => ({ tick, inGame: true, player, inventory, prayers, nearbyNpcs: [], gameMessages: [] }) },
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
    return { real, step, casts, player, inventory, prayers, tick: () => tick };
}
type World = ReturnType<typeof server>;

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

describe('a step that holds the stop for its fight', () => {
    /** A step on a loan casts four times in its fight, and gives way to a stop after it. */
    async function fight(reason: string, before: (w: World) => void = () => {}) {
        const world = server();
        before(world);
        const loan = borrowSession(world.real, { logoutComponentId: LOGOUT }), step = workerExecution(() => {});
        installHpFloor(world.real);
        step.bind(loan.session);
        const events: string[] = [];
        step.signal.addEventListener('abort', () => events.push(`step ends ${world.tick()}`));
        void step.run(async () => {
            const hold = await scriptStopHolds(loan.session, async () => {}).start();
            for (let n = 0; n < 4; n++) {
                await loan.session.direct({ type: 'spellOnItem' } as never);
                await waitTicks(loan.session, 5);
            }
            events.push(`fight over ${world.tick()}`);
            await hold.safePoint();
        }).catch(() => {});
        for (let i = 0; i < 3; i++) await world.step();
        let done: boolean | undefined;
        const stop = (why: string) => safeSettleSessions([world.real], false, why, {
            escape: async () => { events.push(`escape ${world.tick()}`); },
            confirmLogout: (s, o) => confirmedLogout(s, { ...o, press: (adapter, ms, opts) => logout(adapter, ms, { ...opts, lockstep: true }) }),
            settleFn: async ([s], _, __, opts) => { events.push(`logout ${world.tick()}`); return await opts!.logout!(s!) === 'logged-out'; },
        }).then(ok => { done = ok; });
        void stop(reason);
        await flush();
        const run = async (to = Infinity) => { while (world.tick() < to && done === undefined && world.tick() < 300) await world.step(); };
        return { world, events, stop, run, done: () => done, end: () => loan.cleanup() };
    }

    test('ends the fight first: then the step ends, then the logout goes out', async () => {
        const f = await fight('stop file');
        await f.run();
        expect(f.done()).toBe(true);
        expect(f.world.casts).toHaveLength(4);
        expect(f.events).toEqual(['fight over 21', 'step ends 21', 'logout 21']);
        f.end();
    });

    test('ends at once for a danger, also for one that comes while the stop waits', async () => {
        const low = await fight('LIVE_ANOMALY_ABORT: [LIVE_ANOMALY] HP_EMERGENCY(hp=9/50) :: tick=3');
        expect(low.events).toEqual(['step ends 3', 'escape 3', 'logout 3']);
        low.end();

        const later = await fight('stop file');
        await later.run(8);
        expect(later.events).toEqual([]);
        void later.stop('tick stall: no tick in 60 s');
        await flush();
        expect(later.events).toEqual(['step ends 8', 'escape 8', 'logout 8']);
        later.end();
    });

    /** Protect from Melee stands in for the food. */
    const prays = (w: World): void => { w.inventory.length = 0; w.prayers.prayerPoints = 20; w.prayers.activePrayers[PROTECT.melee] = true; };

    test('goes on to its end without food under a protection prayer', async () => {
        const f = await fight('stop file', prays);
        await f.run();
        expect(f.events).toEqual(['fight over 21', 'step ends 21', 'logout 21']);
        f.end();
    });

    test.each([
        ['the Hitpoints fall to half', undefined, (w: World) => { w.player.hp = 25; }],
        ['the last food is gone', undefined, (w: World) => { w.inventory.length = 0; }],
        ['a hit lands without food', prays, (w: World) => { w.player.hp--; }],
        ['the prayer points run out without food', prays, (w: World) => { w.prayers.prayerPoints = 0; }],
    ] as const)('ends on the tick on which %s', async (_, before, change) => {
        const f = await fight('stop file', before);
        await f.run(8);
        change(f.world);
        await f.run(9);
        expect(f.events).toEqual(['step ends 9', 'escape 9', 'logout 9']);
        f.end();
    });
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

// Hosted run 51775345786 seed 7, row slayer-99: the coin farm ate two bites. In the same login 5 to 6 dagannoths then hit
// the player down to 9 of 99 Hitpoints, with 11 salmon in the pack, and the hunt stopped.
test('a step of a row with no quest starts with the eat guard on, also after a step that ate by itself', () => {
    const world = server(), guard = startEatGuard(world.real as never);
    const farm = borrowSession(world.real, { restoreEater: true });
    guard.note({ type: 'useInventoryItem', slot: 0, optionIndex: 1, reason: 'SDK' });
    farm.cleanup();
    const quest = borrowSession(world.real);
    expect(guard.stats().yielded).toBe(true);
    quest.cleanup();
    const fight = borrowSession(world.real, { restoreEater: true });
    expect(guard.stats().yielded).toBe(false);
    fight.cleanup();
    guard.stop();
});

describe('a step that ends with its bank open', () => {
    /** Ends a step on a loan while the view shows the bank open for `shown` ticks after the first close. Gives the tick of the handover. */
    async function handover(shown: number) {
        const world = server(), closes: number[] = [];
        const state = world.real.sdk.getState, direct = world.real.direct;
        const open = () => !closes.length || world.tick() <= closes[0]! + shown;
        world.real.sdk.getState = (() => ({ ...state.call(world.real.sdk), bank: { isOpen: open(), items: [] } })) as unknown as typeof state;
        world.real.direct = ((a: { type: string }) => { if (a.type === 'closeModal') closes.push(world.tick()); return direct(a as never); }) as typeof direct;
        const loan = borrowSession(world.real, { logoutComponentId: LOGOUT });
        let ended: { tick: number; open: boolean } | undefined;
        void loan.session.ended.then(() => { ended = { tick: world.tick(), open: open() }; });
        void logout(logoutAdapter(loan.session), 15_000, { lockstep: true });
        await flush();
        for (let i = 0; i < 20 && !ended; i++) await world.step();
        loan.cleanup();
        return ended;
    }

    test('hands over after the view shows the bank closed', async () => {
        for (const shown of [0, 1, 2, 3]) expect(await handover(shown)).toEqual({ tick: shown + 1, open: false });
    });

    test('a window that never closes does not hold the run', async () => {
        const end = await handover(1000);
        expect(end?.open).toBe(true);
        expect(end!.tick).toBeLessThanOrEqual(8);
    });
});
