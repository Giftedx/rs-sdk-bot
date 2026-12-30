import { describe, expect, test } from 'bun:test';
import { stopStep } from '../src/bot/rules';
import { BORROWED_FROM } from '../src/relog-chain';
import { workerExecution } from '../src/worker-execution';
import { PLANNED_STOP, STOP_HOLD_TICKS, awaitStopHold, holdSessionStop, scriptStopHolds, stopAsked, stopMayWait, stopStays, stopWaits } from '../src/stop-hold';

const STOP = 'stop file';
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
function session() {
    let tick = 0;
    const listeners = new Set<() => void>();
    // The Hitpoints floor of the session (hp-floor.ts), which tells if the account is safe.
    const account = { safe: true };
    let end!: (v: { reason: string }) => void;
    const s = {
        sdk: { getState: () => ({ tick }) },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        ended: new Promise<{ reason: string }>(r => { end = r; }),
        [Symbol.for('rs-sdk.hpFloor')]: { safe: () => account.safe },
    };
    const run = async (n: number) => { for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); await flush(); } };
    return { s: s as any, run, account, end };
}

/** The tick on which each stop went on. */
function stops(f: ReturnType<typeof session>) {
    const at: Record<string, number> = {};
    return { at, ask: (reason = STOP) => void awaitStopHold(f.s, reason).then(() => { at[reason] = f.s.tick(); }) };
}

describe('the reason of a stop', () => {
    // The callers of safeSettleSessions and the stop check of openBot, with the texts that they give.
    test.each([
        STOP, 'fleet controller lease unavailable', `LIVE_ANOMALY_ABORT: ${PLANNED_STOP} practice cut at tick 300`,
    ])('waits for a fight: %s', reason => expect(stopMayWait(reason)).toBe(true));
    test.each([
        'stop=hp-floor hp=4/50 floor=10 maxHit=5 food=0 by=ogre#1 escape=walk at=2600,3160,0 ticks=20',
        'died', 'no progress: 900 ticks without xp, items, a new dialog or a journey', 'session ended: disconnected',
        'LIVE_ANOMALY_ABORT: [LIVE_ANOMALY] HP_EMERGENCY(hp=9/50) :: tick=300', 'LIVE_ANOMALY_ABORT: [LIVE_ANOMALY] STALL_HIGH_IDLE(idle=50/60t xp=0) :: tick=300',
        'LIVE_ANOMALY_ABORT: IRONMAN_NO_GROUND_GATE: Iron Man session a has no ground gate', 'LIVE_ANOMALY_ABORT: graceful abort flag present',
        'graceful abort', 'script ended without finish', 'script threw: Error', 'live runner settle', 'stage plan-06-fight-arena failed',
        'process shutdown: SIGINT', 'process shutdown: SIGTERM', 'process shutdown: uncaughtException', `process shutdown: LIVE_ANOMALY_ABORT: ${PLANNED_STOP} x`,
        'the owner logs the session out', '',
    ])('does not wait: %s', reason => expect(stopMayWait(reason)).toBe(false));
});

describe('a script holds the stop of its session', () => {
    test('a stop with no hold goes on at once, and a later part sees that it was asked', () => {
        const { s } = session();
        expect(stopAsked(s)).toBe(false);
        expect(stopWaits(s, STOP)).toBe(false);
        expect(stopAsked(s)).toBe(true);
    });

    test('a stop waits for the hold, and stays where the script ends it at a safe place', async () => {
        const f = session(), { at, ask } = stops(f), hold = holdSessionStop(f.s.sdk);
        ask();
        await f.run(40);
        expect(at).toEqual({});
        expect(stopAsked(f.s)).toBe(true);
        hold.release({ stay: true });
        await flush();
        expect(at[STOP]).toBe(40);
        expect(stopStays(f.s.sdk)).toBe(true);
    });

    test('a hold that ends with no safe place gives the stop its escape', async () => {
        const f = session(), { at, ask } = stops(f), hold = holdSessionStop(f.s.sdk);
        ask();
        await f.run(3);
        hold.release();
        await flush();
        expect(at[STOP]).toBe(3);
        expect(stopStays(f.s.sdk)).toBe(false);
    });

    test('two holds end with the last release, and a second release of one hold does nothing', () => {
        const { s } = session();
        const a = holdSessionStop(s.sdk), b = holdSessionStop(s.sdk);
        a.release(); a.release();
        expect(stopWaits(s, STOP)).toBe(true);
        b.release({ stay: true });
        a.release();
        expect(stopWaits(s, STOP)).toBe(false);
        expect(stopStays(s.sdk)).toBe(true);
    });

    test('a danger reason does not wait, and it ends the wait of an earlier stop with no tick between', async () => {
        const f = session(), { at, ask } = stops(f), hold = holdSessionStop(f.s.sdk);
        ask();
        await f.run(5);
        expect(at).toEqual({});
        expect(stopWaits(f.s, 'stop=hp-floor hp=4/50')).toBe(false);
        await flush();
        expect(at[STOP]).toBe(5);
        // The first end is final: the same stop asks again and goes on, and a late release promises no safe place.
        expect(stopWaits(f.s, STOP)).toBe(false);
        expect(stopStays(f.s.sdk)).toBe(false);
        hold.release();
    });

    test('an account in danger ends the hold on that tick, for good', async () => {
        const f = session(), { at, ask } = stops(f);
        holdSessionStop(f.s.sdk);
        ask();
        await f.run(5);
        f.account.safe = false;
        await f.run(1);
        expect(at[STOP]).toBe(6);
        f.account.safe = true;
        expect(stopWaits(f.s, STOP)).toBe(false);
    });

    test('a calm hold needs no food, and a danger reason still ends it', async () => {
        const f = session(), { at, ask } = stops(f);
        f.account.safe = false;
        const talk = holdSessionStop(f.s.sdk, { calm: true });
        ask();
        await f.run(5);
        expect(at[STOP]).toBeUndefined();
        talk.release({ stay: true });
        await f.run(1);
        expect(at[STOP]).toBeDefined();
        expect(stopStays(f.s.sdk)).toBe(true);
        const g = session();
        holdSessionStop(g.s.sdk, { calm: true });
        expect(stopWaits(g.s, 'died')).toBe(false);
    });

    test('a hold of a closed room asks the Hitpoints floor for the limit of such a room', () => {
        const f = session(), asked: unknown[] = [];
        f.s[Symbol.for('rs-sdk.hpFloor')] = { safe: (o?: { closed?: boolean }) => { asked.push(o?.closed); return o?.closed === true; } };
        const fight = holdSessionStop(f.s.sdk, { closed: true });
        expect(stopWaits(f.s, STOP)).toBe(true);
        expect(asked).toEqual([true]);
        fight.release();
        const g = session();
        g.s[Symbol.for('rs-sdk.hpFloor')] = f.s[Symbol.for('rs-sdk.hpFloor')];
        holdSessionStop(g.s.sdk);
        expect(stopWaits(g.s, STOP)).toBe(false);
    });

    test('a session with no Hitpoints floor, no tick clock or a loan does not wait', () => {
        const { s } = session();
        holdSessionStop(s.sdk);
        expect(stopWaits({ ...s, [BORROWED_FROM]: s }, STOP)).toBe(false);
        expect(stopWaits(s, STOP)).toBe(true);
        expect(stopWaits({ sdk: {} } as any, STOP)).toBe(false);
        const bare = session().s;
        delete bare[Symbol.for('rs-sdk.hpFloor')];
        holdSessionStop(bare.sdk);
        expect(stopWaits(bare, STOP)).toBe(false);
    });

    test('a step that was ended holds nothing', () => {
        const { s } = session(), step = workerExecution(() => {});
        void step.run(async () => { holdSessionStop(s.sdk); });
        expect(stopWaits(s, STOP)).toBe(true);
        step.stop(new Error('worker finished'));
        expect(stopWaits(s, STOP)).toBe(false);
    });

    test('a stop does not wait for longer than its limit, counted from its first request', async () => {
        const f = session(), { at, ask } = stops(f);
        holdSessionStop(f.s.sdk);
        ask();
        await f.run(STOP_HOLD_TICKS - 1);
        expect(at).toEqual({});
        await f.run(1);
        expect(at[STOP]).toBe(STOP_HOLD_TICKS);
    });

    test('a stop that somebody takes back does not end the script, and the next one has the whole limit', async () => {
        const { s, run } = session();
        holdSessionStop(s.sdk);
        expect(stopWaits(s, STOP)).toBe(true);
        await run(3);
        expect(stopAsked(s)).toBe(false);
        await run(STOP_HOLD_TICKS);
        expect(stopWaits(s, STOP)).toBe(true);
    });
});

describe('the script side of a hold', () => {
    const script = () => {
        const f = session(), log: string[] = [];
        const holds = scriptStopHolds(f.s, async () => { log.push('ended'); throw Error('stopped'); });
        return { ...f, ...stops(f), log, holds };
    };

    test('with no stop the script goes on past its safe places and keeps the hold', async () => {
        const { s, holds, log } = script();
        const hold = await holds.start();
        await hold.safePoint();
        await hold.safePoint();
        expect(stopWaits(s, STOP)).toBe(true);
        hold.release();
        expect(stopWaits(s, STOP)).toBe(false);
        expect(log).toEqual([]);
    });

    test('a stop in a fight goes on at the next safe place, and the script ends when the session does', async () => {
        const { s, run, end, holds, log, at, ask } = script();
        const hold = await holds.start();
        ask();
        await run(20);
        log.push('fight over');
        const parked = hold.safePoint().catch(e => log.push(String(e.message)));
        await flush();
        expect(at[STOP]).toBe(20);
        expect(stopStays(s.sdk)).toBe(true);
        expect(log).toEqual(['fight over']);
        end({ reason: 'logged-out' });
        await parked;
        expect(log).toEqual(['fight over', 'ended', 'stopped']);
    });

    test('a stop that was asked before the fight ends the script before it', async () => {
        const { s, end, holds, log } = script();
        stopWaits(s, STOP);
        const start = holds.start().catch(e => log.push(String(e.message)));
        end({ reason: 'logged-out' });
        await start;
        expect(log).toEqual(['ended', 'stopped']);
        expect(stopWaits(s, STOP)).toBe(false);
    });

    test('a failed fight frees its hold, and the stop gets its escape', async () => {
        const { s, holds } = script();
        await holds.start();
        holds.releaseAll();
        expect(stopWaits(s, STOP)).toBe(false);
        expect(stopStays(s.sdk)).toBe(false);
    });
});

describe('the stop check of a tick', () => {
    const base = { died: false, stopTicks: 25, stopFile: () => true, leaseLost: () => false, stalled: () => false, stallTicks: 900 };
    test('a held stop is checked again on the next tick', () => {
        expect(stopStep({ ...base, held: () => true })).toEqual({ reason: null, stopTicks: 24 });
        expect(stopStep({ ...base, held: () => false })).toEqual({ reason: 'stop file', stopTicks: 25 });
    });
    test('the hold gets the reason: the owner stop and the lost lease can wait, and a stall cannot', () => {
        const waits = (o: Partial<typeof base>) => stopStep({ ...base, stopTicks: 50, ...o, held: stopMayWait }).reason;
        expect(waits({})).toBeNull();
        expect(waits({ stopFile: () => false, leaseLost: () => true })).toBeNull();
        expect(waits({ stopFile: () => false, stalled: () => true })).toStartWith('no progress');
    });
    test('a death is no stop that a script can hold, and a check with no stop asks for no hold', () => {
        let asked = 0;
        const held = () => { asked++; return true; };
        expect(stopStep({ ...base, died: true, held })).toEqual({ reason: 'died', stopTicks: 25 });
        expect(stopStep({ ...base, stopFile: () => false, held })).toEqual({ reason: null, stopTicks: 25 });
        expect(asked).toBe(0);
    });
});
