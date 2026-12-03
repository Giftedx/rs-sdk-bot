import { expect, test } from 'bun:test';
import { brainStatsLine } from '../src/brain-cycle-worker';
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
    expect(brainStatsLine(samples)).toBe('SWARM brain stats n=4 p50=300ms p95=400ms max=400ms mean world=25 schedule=50');
});
