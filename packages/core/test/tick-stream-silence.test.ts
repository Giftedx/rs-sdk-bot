// The silence limit of a live line (tick-stream.ts): the limit itself, the time a blocked loop takes, practice.
import { expect, test } from 'bun:test';
import { DEFAULT_TICK_IDLE_MS, LIVE_TICK_IDLE_MS, quietClock, tickIdleFor, watchTickStream } from '../src/tick-stream';
import { lateRuns } from '../../../tools/measure/tick-gaps';
import { LIVE_TICK_STALL_MS, startTickStallWatch } from '../src/tick-stall';

/** The longest known interval between two ticks of the public server, from the load record of the vendor tree. */
const LONGEST_SERVER_TICK_MS = 8_177;

test('the live limit is well above the longest server tick and below the practice limit; the session watch leaves time to log out', () => {
    expect(LIVE_TICK_IDLE_MS).toBeGreaterThan(LONGEST_SERVER_TICK_MS + 3_000);
    expect(LIVE_TICK_IDLE_MS).toBeLessThan(DEFAULT_TICK_IDLE_MS);
    expect(LIVE_TICK_STALL_MS - LIVE_TICK_IDLE_MS).toBeGreaterThanOrEqual(10_000);
    expect(tickIdleFor('localhost:8888')).toBeUndefined();
    expect(tickIdleFor('rs-sdk.maxbittker.com')).toBe(LIVE_TICK_IDLE_MS);
});

test('a step that the loop could not run on time counts as one step', () => {
    let now = 0;
    const c = quietClock(1_000, () => now);
    now += 900; expect(c.passed()).toBe(900);
    now += 16_295; expect(c.passed()).toBe(1_900);      // the longest loop block of a live worker
    now += 1_000; expect(c.passed()).toBe(2_900);
    c.reset(); now += 400; expect(c.passed()).toBe(400);
});

test('a wait takes its limit from the session, and an explicit limit wins', async () => {
    const run = (tickIdleMs: number | undefined, idleMs?: number) => new Promise<string>(done => {
        const at = performance.now();
        watchTickStream({ onTick: () => () => {}, tickIdleMs }, () => {}, e => done(`${e.message} ${performance.now() - at < 600}`), idleMs);
    });
    expect(await run(40)).toBe('tick stream stalled: no new game tick for 40ms true');
    expect(await run(5_000, 60)).toBe('tick stream stalled: no new game tick for 60ms true');
});

test('the session watch does not end a session for the time that its own loop was blocked', () => {
    let now = 0, cb = () => {};
    const stalls: string[] = [];
    startTickStallWatch({ onTick: () => () => {} }, d => stalls.push(d), { ms: 20_000, every: 5_000, now: () => now,
        setInterval: ((f: () => void) => { cb = f; return 1; }) as any, clearInterval: (() => {}) as any });
    now += 5 * 3_600_000; cb(); expect(stalls).toEqual([]);   // the PC slept
    for (let i = 0; i < 2; i++) { now += 5_000; cb(); }
    expect(stalls).toEqual([]);
    now += 5_000; cb(); expect(stalls).toEqual(['tick stream stalled: 20 s without a game tick']);
});

test('the gap tool counts ticks that came at once, not the ticks of quiet play', () => {
    const still = (t: number) => `{"k":"s","t":${t},"d":{"tick":${t},"revision":${t}}}`, moved = `{"k":"s","t":1,"d":{"tick":1,"revision":1,"player":{}}}`;
    const c = lateRuns();
    for (const l of [moved, still(2), still(3), still(4), moved, ...[6, 7, 8, 9, 10].map(still), '{"k":"a","t":10,"i":1,"a":{}}', still(11)]) c.line(l);
    expect(c.done()).toEqual({ ticks: 11, runs: [5] });
});
