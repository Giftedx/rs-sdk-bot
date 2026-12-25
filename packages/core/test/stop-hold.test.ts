import { describe, expect, test } from 'bun:test';
import { STOP_HOLD_TICKS, awaitStopHold, holdSessionStop, scriptStopHolds, stopAsked, stopStays, stopWaits } from '../src/stop-hold';
import { stopStep } from '../src/bot/rules';

function session() {
    let tick = 0;
    const listeners = new Set<() => void>();
    const player = { isDead: false };
    let end!: (v: { reason: string }) => void;
    const s = {
        sdk: { getState: () => ({ tick, player }) },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        ended: new Promise<{ reason: string }>(r => { end = r; }),
    };
    const run = async (n: number) => { for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); await Promise.resolve(); await Promise.resolve(); } };
    return { s: s as any, run, player, end };
}

const settled = async <T>(p: Promise<T>): Promise<T | 'pending'> => {
    await new Promise(r => setTimeout(r, 0));
    return Promise.race([p, Promise.resolve('pending' as const)]);
};

describe('a script holds the stop of its session', () => {
    test('a stop with no hold goes on at once, and a later part sees that it was asked', async () => {
        const { s } = session();
        expect(stopAsked(s.sdk)).toBe(false);
        expect(await awaitStopHold(s)).toEqual({ stay: false, ticks: 0 });
        expect(stopAsked(s.sdk)).toBe(true);
    });

    test('a stop waits for the hold, and stays where the script ends it at a safe place', async () => {
        const { s, run } = session();
        const hold = holdSessionStop(s.sdk);
        const stop = awaitStopHold(s);
        await run(40);
        expect(await settled(stop)).toBe('pending');
        expect(stopAsked(s.sdk)).toBe(true);
        hold.release({ stay: true });
        await run(1);
        expect(await stop).toEqual({ stay: true, ticks: 41 });
        expect(stopStays(s.sdk)).toBe(true);
    });

    test('a hold that ends with no safe place gives the stop its escape', async () => {
        const { s, run } = session();
        const hold = holdSessionStop(s.sdk);
        const stop = awaitStopHold(s);
        await run(3);
        hold.release();
        await run(1);
        expect(await stop).toEqual({ stay: false, ticks: 4 });
        // A new hold ends the promise of the old one.
        const next = holdSessionStop(s.sdk);
        next.release({ stay: true });
        expect(stopStays(s.sdk)).toBe(true);
        holdSessionStop(s.sdk);
        expect(stopStays(s.sdk)).toBe(false);
    });

    test('two holds end with the last release, and a second release of one hold does nothing', async () => {
        const { s } = session();
        const a = holdSessionStop(s.sdk), b = holdSessionStop(s.sdk);
        a.release(); a.release();
        expect(stopWaits(s)).toBe(true);
        b.release({ stay: true });
        a.release();
        expect(stopWaits(s)).toBe(false);
        expect(stopStays(s.sdk)).toBe(true);
    });

    test('a stop does not wait for longer than its limit, counted from its first request', async () => {
        const { s, run } = session();
        holdSessionStop(s.sdk);
        expect(stopWaits(s)).toBe(true);
        await run(STOP_HOLD_TICKS - 10);
        const stop = awaitStopHold(s);
        await run(9);
        expect(await settled(stop)).toBe('pending');
        await run(1);
        expect(await stop).toEqual({ stay: false, ticks: 10 });
        const other = session();
        holdSessionStop(other.s.sdk);
        const short = awaitStopHold(other.s, 60);
        await other.run(60);
        expect(await short).toEqual({ stay: false, ticks: 60 });
    });

    test('a death ends the wait', async () => {
        const { s, run, player } = session();
        holdSessionStop(s.sdk);
        const stop = awaitStopHold(s);
        await run(5);
        player.isDead = true;
        await run(1);
        expect((await stop).stay).toBe(false);
    });

    test('a session with no tick clock or no state does not wait', async () => {
        const bare = { sdk: {} } as any;
        expect(await awaitStopHold(bare)).toEqual({ stay: false, ticks: 0 });
        expect(await awaitStopHold({} as any)).toEqual({ stay: false, ticks: 0 });
    });
});

describe('the script side of a hold', () => {
    const script = () => {
        const f = session(), log: string[] = [];
        const holds = scriptStopHolds(f.s, async () => { log.push('ended'); throw Error('stopped'); });
        return { ...f, log, holds };
    };

    test('with no stop the script goes on past its safe places and keeps the hold', async () => {
        const { s, holds, log } = script();
        const hold = await holds.start();
        await hold.safePoint();
        await hold.safePoint();
        expect(stopWaits(s)).toBe(true);
        hold.release();
        expect(stopWaits(s)).toBe(false);
        expect(log).toEqual([]);
    });

    test('a stop in a fight goes on at the next safe place, and the script ends when the session does', async () => {
        const { s, run, end, holds, log } = script();
        const hold = await holds.start();
        const stop = awaitStopHold(s);
        await run(20);
        log.push('fight over');
        const parked = hold.safePoint().catch(e => log.push(String(e.message)));
        await run(1);
        expect(await stop).toEqual({ stay: true, ticks: 21 });
        expect(log).toEqual(['fight over']);
        end({ reason: 'logged-out' });
        await parked;
        expect(log).toEqual(['fight over', 'ended', 'stopped']);
    });

    test('a stop that was asked before the fight ends the script before it', async () => {
        const { s, end, holds, log } = script();
        await awaitStopHold(s);
        const start = holds.start().catch(e => log.push(String(e.message)));
        end({ reason: 'logged-out' });
        await start;
        expect(log).toEqual(['ended', 'stopped']);
        expect(stopWaits(s)).toBe(false);
    });

    test('a failed fight frees its hold, and the stop gets its escape', async () => {
        const { s, holds } = script();
        await holds.start();
        holds.releaseAll();
        expect(stopWaits(s)).toBe(false);
        expect(stopStays(s.sdk)).toBe(false);
    });
});

describe('the stop check of a tick', () => {
    const base = { died: false, stopTicks: 25, stopFile: () => true, leaseLost: () => false, stalled: () => false, stallTicks: 900 };
    test('a held stop is checked again on the next tick', () => {
        expect(stopStep({ ...base, held: () => true })).toEqual({ reason: null, stopTicks: 24 });
        expect(stopStep({ ...base, held: () => false })).toEqual({ reason: 'stop file', stopTicks: 25 });
    });
    test('a death is no stop that a script can hold, and a check with no stop asks for no hold', () => {
        let asked = 0;
        const held = () => { asked++; return true; };
        expect(stopStep({ ...base, died: true, held })).toEqual({ reason: 'died', stopTicks: 25 });
        expect(stopStep({ ...base, stopFile: () => false, held })).toEqual({ reason: null, stopTicks: 25 });
        expect(asked).toBe(0);
    });
});
