import { expect, test } from 'bun:test';
import { workerExecution } from '../src/worker-execution';
import { logout } from '../src/logout';
import { logoutAdapter } from '../src/bot';
import { waitTicks, waitUntil } from '../src/ticks';
import { walkPath, walkRoute } from '../src/walk';
import { cancellable } from '../src/walk-leg';
import { fakeSession, at } from './fake';
import { executionContext, executionWait } from '../../../vendor/rs-sdk/sdk/execution-context';
import type { Session } from '../src/inprocess';

const flush = async () => { for (let n = 0; n < 8; n++) await Promise.resolve(); };
/** One full turn of the event loop. */
const turn = () => new Promise<void>(resolve => setImmediate(() => setImmediate(resolve)));

test('host work cancellation rejects pending local tick waits as well as SDK waits', async () => {
    const scope = workerExecution(() => {}), s = fakeSession([at(0, 0)]);
    let tickResult = '', untilResult = '';
    const tick = scope.run(() => waitTicks(s, 100)).then(() => { tickResult = 'completed'; }, () => { tickResult = 'cancelled'; });
    const until = scope.run(() => waitUntil(s, () => false, { timeoutTicks: 100 })).then(() => { untilResult = 'completed'; }, () => { untilResult = 'cancelled'; });
    scope.stop(new Error('worker ended'));
    await flush();
    expect(tickResult).toBe('cancelled');
    expect(untilResult).toBe('cancelled');
    await Promise.all([tick, until]);
});

test('cancelled work cannot dispatch again while cleanup and another worker can', async () => {
    const first = workerExecution(() => {}), second = workerExecution(() => {});
    let sends = 0;
    const session = first.bind({ sdk: { getState: () => ({}) }, bot: { work: async () => { sends++; } }, direct: async () => { sends++; }, onTick: () => () => {} } as unknown as Session);
    first.stop('done');
    let returned = false;
    void first.run(() => (session.bot as any).work()).then(() => { returned = true; });
    await flush();
    expect(sends).toBe(0);
    expect(returned).toBe(false);
    await first.cleanup(() => (session.bot as any).work());
    expect(sends).toBe(1);
    const other = second.bind({ sdk: {}, bot: { work: async () => { sends++; } }, direct: async () => {}, onTick: () => () => {} } as unknown as Session);
    await second.run(() => (other.bot as any).work());
    expect(sends).toBe(2);
});

test('cancelled work still reads the pack, and its actions and async reads park', async () => {
    const scope = workerExecution(() => {});
    let sends = 0, asked = false;
    const pack = [{ id: 995, count: 183 }];
    const session = scope.bind({
        sdk: { getInventory: () => pack, getMarketItem: async () => ({}), sendWalk: async () => { sends++; } },
        bot: {}, direct: async () => { sends++; }, onTick: () => () => {},
    } as unknown as Session);
    scope.stop('fled at low hitpoints');
    expect(scope.run(() => [...session.sdk.getInventory()] as unknown)).toEqual(pack);
    void scope.run(() => (session.sdk as any).getMarketItem(995)).then(() => { asked = true; });
    void scope.run(() => (session.sdk as any).sendWalk(1, 1));
    await flush();
    expect(asked).toBe(false);
    expect(sends).toBe(0);
});

test('a route leg keeps its owner cancellation and log context', async () => {
    const owner = new AbortController(), s = fakeSession([at(0, 0)]);
    let cancelled = false, settled = false, inheritedLog: unknown;
    const log = () => {};
    const walker = { ...s, bot: { interactLoc: async () => ({}), walkTo: async () => {
        inheritedLog = executionContext.getStore()?.log;
        return executionWait(() => () => { cancelled = true; });
    } } };
    const pending = executionContext.run({ signal: owner.signal, log }, () => walkRoute(walker, [{ kind: 'walk', to: { x: 10, z: 0, level: 0 } }]));
    void pending.then(() => { settled = true; });
    await flush();
    owner.abort('owner stopped');
    await turn();
    expect(settled).toBe(true);
    expect(cancelled).toBe(true);
    expect(inheritedLog).toBe(log);
    expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
});

test('a stopped leg gives its own answer, and one that cannot answer ends without a further input', async () => {
    const scope = workerExecution(() => {}), stop = new AbortController(), s = fakeSession([at(0, 0)]);
    let sends = 0;
    const session = scope.bind({ ...s, bot: {}, direct: async () => { sends++; return { success: true }; } } as unknown as Session);
    const own = scope.run(() => cancellable(s, { signal: stop.signal }, async (_send, signal) => {
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        for (let n = 0; n < 20; n++) await Promise.resolve();
        return { ok: false, reason: 'timeout', detail: 'the leg itself', ticks: 0 };
    }));
    // The stop comes in the tick of a click: the wait for its effect starts after it.
    let after = false;
    const hung = scope.run(() => cancellable(s, { signal: stop.signal }, async () => {
        await session.direct({ type: 'clickComponent', componentId: 1, reason: 'SDK' });
        stop.abort('flee owns movement');
        void session.direct({ type: 'walkTo', x: 1, z: 1, running: true, reason: 'late' });
        await waitTicks(s, 1);
        after = true;
        return { ok: true, ticks: 0 };
    }));
    expect(await own).toMatchObject({ detail: 'the leg itself' });
    expect(await hung).toMatchObject({ ok: false, reason: 'aborted', detail: 'flee owns movement' });
    await s.run(5);
    expect([sends, after]).toEqual([1, false]);
});

test('abort during transport retry backoff cannot open a door or send another walk', async () => {
    const state = { ...at(0, 0), nearbyLocs: [
        { x: 0, z: 0, level: 0, name: 'Staircase' },
        { x: 1, z: 0, level: 0, name: 'Door', options: ['Open'] },
    ] };
    const s = fakeSession([state as any]), abort = new AbortController();
    let recoveryInputs = 0;
    const walker = { ...s, bot: {
        interactLoc: async () => ({ success: false, message: "Can't reach" }),
        openDoor: async () => { recoveryInputs++; },
        walkTo: async () => { recoveryInputs++; },
    } };
    const pending = walkRoute(walker, [{ kind: 'transport', loc: 'stairs', option: 'op1', at: { x: 0, z: 0, level: 0 }, to: { x: 0, z: 0, level: 1 }, exact: true }], { signal: abort.signal });
    await flush();
    abort.abort('flee owns movement');
    await s.run(5);
    expect(await pending).toMatchObject({ ok: false, reason: 'aborted' });
    expect(recoveryInputs).toBe(0);
});

test('an aborted child scope cannot dispatch through Session.direct', async () => {
    const owner = workerExecution(() => {}), child = new AbortController();
    let sends = 0;
    const s = owner.bind({ sdk: {}, bot: {}, direct: async () => { sends++; }, onTick: () => () => {} } as unknown as Session);
    child.abort('leg ended');
    void executionContext.run({ signal: child.signal }, () => s.direct({ type: 'walkTo', x: 0, z: 0, reason: 'test' }));
    await flush();
    expect(sends).toBe(0);
    expect(owner.signal.aborted).toBe(false);
});

test('owner cancellation ends a direct walk promptly instead of waiting for a false transport stall', async () => {
    const owner = workerExecution(() => {}), source = fakeSession([at(0, 0)]);
    const s = owner.bind({ ...source, bot: {}, direct: async () => ({ success: true }) } as unknown as Session);
    let result: { ok: boolean; detail?: string } | undefined;
    const pending = owner.run(() => walkPath({ pos: () => ({ x: 0, z: 0, level: 0 }), onTick: s.onTick,
        walk: () => s.direct({ type: 'walkTo', x: 0, z: 0, reason: 'test' }), interactLoc: () => ({}), locs: () => [], plan: () => [{ x: 10, z: 0 }],
    }, [{ x: 10, z: 0 }], { idleMs: 30 })).then(value => { result = value; });
    owner.stop('worker finished');
    await flush();
    expect(result).toMatchObject({ ok: false, detail: 'stopped' });
    await pending;
});

test('guarded proxy caches method wrappers across accesses and refreshes if reassigned on target', () => {
    const owner = workerExecution(() => {});
    let calls = 0;
    const rawSdk: { getState: () => number } = { getState: () => ++calls };
    const s = owner.bind({ sdk: rawSdk, bot: {}, direct: async () => ({}), onTick: () => () => {} } as unknown as Session);
    const sdk = s.sdk as unknown as typeof rawSdk;
    const fn1 = sdk.getState;
    const fn2 = sdk.getState;
    expect(fn1).toBe(fn2);
    expect(fn1()).toBe(1);
    rawSdk.getState = () => 99;
    const fn3 = sdk.getState;
    expect(fn3).not.toBe(fn1);
    expect(fn3()).toBe(99);
});

test('cleanup onTick receives ticks after stop while cancelled work and post-stop uncontextualized listeners stay blocked', async () => {
    const scope = workerExecution(() => {});
    const listeners = new Set<() => void>();
    const emit = () => { for (const cb of [...listeners]) cb(); };
    const session = scope.bind({
        sdk: { getState: () => ({}) },
        bot: {},
        direct: async () => ({ success: true }),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
    } as unknown as Session);

    let preStopUnscoped = 0;
    session.onTick(() => { preStopUnscoped++; });
    emit();
    expect(preStopUnscoped).toBe(1);

    scope.stop('done');
    emit();
    expect(preStopUnscoped).toBe(1);

    let runTicks = 0, postStopUnscoped = 0, cleanupTicks = 0;
    scope.run(() => session.onTick(() => { runTicks++; }));
    session.onTick(() => { postStopUnscoped++; });
    const offCleanup = scope.cleanup(() => session.onTick(() => { cleanupTicks++; }));
    emit();
    expect(runTicks).toBe(0);
    expect(postStopUnscoped).toBe(0);
    expect(cleanupTicks).toBe(1);
    offCleanup();
    emit();
    expect(cleanupTicks).toBe(1);
});

test('lockstep logout inside execution.cleanup closes open bank then logs out on next tick', async () => {
    const scope = workerExecution(() => {});
    const listeners = new Set<() => void>();
    const emit = () => { for (const cb of [...listeners]) cb(); };
    let bankOpen = true;
    let endResolve!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { endResolve = r; });
    const actions: Array<{ type: string; componentId?: number; reason?: string }> = [];
    const session = scope.bind({
        sdk: { getState: () => ({ inGame: true, bank: { isOpen: bankOpen } }) },
        bot: {},
        ended,
        direct: async (a: { type: string; componentId?: number; reason?: string }) => {
            actions.push(a);
            if (a.type === 'closeModal') bankOpen = false;
            if (a.type === 'clickComponent' && !bankOpen) endResolve({ reason: 'logged-out' });
            return { success: true };
        },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
    } as unknown as Session);

    scope.stop('worker finished');
    const outPromise = scope.cleanup(async () => {
        await Promise.resolve(); // async boundary before settle/logout
        return logout(logoutAdapter(session), 5000, { lockstep: true });
    });
    await flush();
    expect(actions).toEqual([{ type: 'closeModal', reason: 'logout' }]);
    expect(listeners.size).toBe(1);
    emit();
    expect(await outPromise).toBe('logged-out');
    expect(actions).toEqual([
        { type: 'closeModal', reason: 'logout' },
        { type: 'clickComponent', componentId: 2458, reason: 'SDK' },
    ]);
    expect(listeners.size).toBe(0);
});
