import { expect, test } from 'bun:test';
import { LIVE_PLAN_WAIT_MS, livePlanWaitMs } from '../src/route-plan';

const t = (x: number, z: number) => ({ x, z, level: 0 });

test('a long live walk waits longer for its plan, up to the search budget', () => {
    // Live IronKilt plan-50: 3297,3289 -> 2616,3333 (681 tiles) timed out at 2 s and walked 610 ticks on foot. The
    // service finished the plan in 11,354 ms.
    expect(livePlanWaitMs(t(3297, 3289), t(2616, 3333), 15_000)).toBe(15_000);
    expect(livePlanWaitMs(t(3297, 3289), t(2616, 3333), 15_000)).toBeGreaterThan(11_354);
    // 240 tiles: 9.6 s, a fifth of the 120-tick run on foot.
    expect(livePlanWaitMs(t(3013, 3260), t(3253, 3402), 15_000)).toBe(9_600);
    // A short walk keeps the five-tick wait.
    expect(livePlanWaitMs(t(3222, 3218), t(3262, 3228), 15_000)).toBe(LIVE_PLAN_WAIT_MS);
    // A smaller search budget caps the wait, never under five ticks.
    expect(livePlanWaitMs(t(3297, 3289), t(2616, 3333), 6_000)).toBe(6_000);
    expect(livePlanWaitMs(t(3297, 3289), t(2616, 3333), 1_000)).toBe(LIVE_PLAN_WAIT_MS);
    expect(livePlanWaitMs(t(3297, 3289), t(2616, 3333))).toBe(15_000);
});
