import { expect, test } from 'bun:test';
import { brainStatsLine, LIFT_RECHECK_MS, liftReleaseOf, refreshScoreboardAfterCycle } from '../src/brain-cycle-worker';
import { phaseTimer } from '../src/brain-runtime';

test('a phase timer adds the time since the last mark to each named phase; with no record it does nothing', () => {
    const into: Record<string, number> = {};
    const mark = phaseTimer(into);
    Bun.sleepSync(5);
    mark('a');
    mark('b');
    Bun.sleepSync(5);
    mark('a');
    expect(Object.keys(into).sort()).toEqual(['a', 'b']);
    expect(into.a!).toBeGreaterThanOrEqual(9);
    expect(into.b!).toBeLessThan(5);
    expect(() => phaseTimer()('a')).not.toThrow();
});

test('the brain stats line gives the spread of cycle times and the mean time of each phase', () => {
    const samples = [100, 200, 300, 400].map((totalMs, i) => ({ totalMs, phaseMs: { world: 10 * (i + 1), schedule: 50 } }));
    expect(brainStatsLine(samples)).toBe('SWARM brain stats n=4 p50=300ms p95=400ms max=400ms mean world=25 schedule=50; slowest world=40 schedule=50');
});

test('the hold lift skips a full release check while a recent one matches, and checks again before it lifts', () => {
    const calls: number[] = [];
    let release = 'rel-a';
    const releaseOf = liftReleaseOf(new Map(), (_entries, ttlMs) => { calls.push(ttlMs); return release; });
    // The recent check matches the hold: one call that a recent check may answer, no fresh check.
    expect(releaseOf(['scripts/w.ts'], 'rel-a')).toBe('rel-a');
    expect(calls).toEqual([LIFT_RECHECK_MS]);
    // A different release gets a fresh check before the lift sees it.
    calls.length = 0; release = 'rel-b';
    expect(releaseOf(['scripts/w.ts'], 'rel-a')).toBe('rel-b');
    expect(calls).toEqual([LIFT_RECHECK_MS, 5_000]);
    // No hold release, or a prewarmed release, keeps the old behavior.
    calls.length = 0;
    expect(releaseOf(['scripts/w.ts'])).toBe('rel-b');
    expect(calls).toEqual([5_000]);
    calls.length = 0;
    expect(liftReleaseOf(new Map([['scripts/w.ts', 'rel-p']]), () => { calls.push(0); return 'x'; })(['scripts/w.ts'], 'rel-a')).toBe('rel-p');
    expect(calls).toEqual([]);
});

test('the brain worker refreshes the scoreboard for the live server only and survives a failed build', () => {
    const calls: [string, number][] = [];
    const refresh = (root: string, now: number) => { calls.push([root, now]); return true; };
    refreshScoreboardAfterCycle({ root: 'R', server: 'localhost:43594', now: 1 }, refresh);
    refreshScoreboardAfterCycle({ root: 'R', server: 'rs-sdk-demo.fly.dev', now: 2 }, refresh);
    expect(calls).toEqual([['R', 2]]);
    const log = console.log, lines: string[] = [];
    console.log = (line: string) => { lines.push(line); };
    try {
        const fail = () => { throw Error('disk full'); };
        refreshScoreboardAfterCycle({ root: 'R', server: 'rs-sdk-demo.fly.dev', now: 3 }, fail);
        refreshScoreboardAfterCycle({ root: 'R', server: 'rs-sdk-demo.fly.dev', now: 4 }, fail);
    } finally { console.log = log; }
    expect(lines).toEqual(['brain worker: scoreboard not written: disk full']);
});
