import { describe, expect, test } from 'bun:test';
import { EARLY_WALK_GRACE_MS, nearPlanStart, settle, spliceWorth, SPLICE_MARGIN, SPLICE_NEAR_TILES, unwrap, walkWhilePlanning } from '../src/walk';

// A plan promise that the test resolves by hand.
function later<T>() {
    let resolve!: (v: T) => void, reject!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
}
const tick = () => new Promise<void>(r => setTimeout(r, 0));

test('lockstep waits for the route without a wall timer except in an explicit latency probe', async () => {
    const old = { SIM_LOCKSTEP: process.env.SIM_LOCKSTEP, ROUTE_PLAN_DELAY_MS: process.env.ROUTE_PLAN_DELAY_MS };
    try {
        process.env.SIM_LOCKSTEP = '1';
        for (const delay of ['0', '2500']) {
            process.env.ROUTE_PLAN_DELAY_MS = delay;
            const p = later<number>();
            let timers = 0;
            const pending = walkWhilePlanning({
                planned: settle(p.promise), graceMs: EARLY_WALK_GRACE_MS, wants: () => false,
                sleep: async () => { timers++; }, walk: async () => ({ ok: true }),
            });
            await tick();
            p.resolve(42);
            const result = await pending;
            expect(timers).toBe(delay === '0' ? 0 : 1);
            expect(result.kind).toBe(delay === '0' ? 'plan' : 'walked');
        }
    } finally {
        for (const [key, value] of Object.entries(old)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});
// A walk that ends only when its signal stops it, or when the test ends it.
function walker() {
    const done = later<{ ok: boolean; reason?: string }>();
    let started = 0, signal: AbortSignal | null = null;
    return {
        started: () => started,
        end: done.resolve,
        walk: async (s: AbortSignal) => {
            started++;
            signal = s;
            s.addEventListener('abort', () => done.resolve({ ok: false, reason: 'aborted' }));
            return done.promise;
        },
        signal: () => signal,
    };
}

describe('walkWhilePlanning', () => {
    test('a plan inside the grace is taken and no walk starts', async () => {
        const w = walker();
        const out = await walkWhilePlanning({
            planned: settle(Promise.resolve({ cost: 50 })), graceMs: 50, walk: w.walk, wants: () => true,
            sleep: () => new Promise(() => {}),
        });
        expect(out).toEqual({ kind: 'plan', plan: { ok: true, value: { cost: 50 } } });
        expect(w.started()).toBe(0);
    });

    test('a late plan does not hold the walk: the walk starts after the grace and reaches the goal', async () => {
        const plan = later<{ cost: number }>(), w = walker();
        const waits: number[] = [];
        const run = walkWhilePlanning({
            planned: settle(plan.promise), graceMs: EARLY_WALK_GRACE_MS, walk: w.walk, wants: p => p.cost < 10,
            sleep: async ms => { waits.push(ms); },
        });
        await tick();
        expect(EARLY_WALK_GRACE_MS).toBe(1_200);
        expect(waits).toEqual([EARLY_WALK_GRACE_MS]);
        expect(w.started()).toBe(1);
        w.end({ ok: true });
        expect(await run).toEqual({ kind: 'walked', walked: { ok: true } });
    });

    test('a wanted plan that comes mid-walk stops the walk and is spliced', async () => {
        const plan = later<{ cost: number }>(), w = walker();
        const run = walkWhilePlanning({ planned: settle(plan.promise), graceMs: 1, walk: w.walk, wants: p => p.cost < 10, sleep: async () => {} });
        await tick();
        plan.resolve({ cost: 5 });
        expect(await run).toEqual({ kind: 'splice', plan: { cost: 5 } });
        expect(w.signal()?.aborted).toBe(true);
    });

    test('an unwanted plan leaves the walk going', async () => {
        const plan = later<{ cost: number }>(), w = walker();
        const run = walkWhilePlanning({ planned: settle(plan.promise), graceMs: 1, walk: w.walk, wants: p => p.cost < 10, sleep: async () => {} });
        await tick();
        plan.resolve({ cost: 500 });
        await tick();
        expect(w.signal()?.aborted).toBe(false);
        w.end({ ok: true });
        expect((await run).kind).toBe('walked');
    });

    test('a failed search during the walk is no unhandled rejection and leaves the walk going', async () => {
        const plan = later<{ cost: number }>(), w = walker();
        const run = walkWhilePlanning({ planned: settle(plan.promise), graceMs: 1, walk: w.walk, wants: () => true, sleep: async () => {} });
        await tick();
        plan.reject(new Error('route-service timeout'));
        await tick();
        expect(w.signal()?.aborted).toBe(false);
        w.end({ ok: false, reason: 'rejected' });
        expect(await run).toEqual({ kind: 'walked', walked: { ok: false, reason: 'rejected' } });
    });

    test('no walk to start: the caller waits for the plan as before', async () => {
        const plan = later<{ cost: number }>();
        const run = walkWhilePlanning({ planned: settle(plan.promise), graceMs: 1, walk: async () => null, wants: () => true, sleep: async () => {} });
        await tick();
        plan.resolve({ cost: 7 });
        expect(await run).toEqual({ kind: 'plan', plan: { ok: true, value: { cost: 7 } } });
    });

    test('a walk that reaches the goal as the plan comes wins', async () => {
        const plan = later<{ cost: number }>();
        const run = walkWhilePlanning({
            planned: settle(plan.promise), graceMs: 1, wants: () => true, sleep: async () => {},
            walk: async () => { plan.resolve({ cost: 1 }); await tick(); return { ok: true }; },
        });
        expect(await run).toEqual({ kind: 'walked', walked: { ok: true } });
    });
});

describe('spliceWorth', () => {
    test('only a plan more than the margin cheaper than the ground walk', () => {
        expect(spliceWorth({ cost: 100 }, 100 + SPLICE_MARGIN + 1)).toBe(true);
        expect(spliceWorth({ cost: 100 }, 100 + SPLICE_MARGIN)).toBe(false);
        expect(spliceWorth(null, 1000)).toBe(false);
        const start = { x: 3092, z: 3245, level: 0 }, here = { x: 2945, z: 3370, level: 0 };
        // Seed 8 of hosted probe run 50005966708: 147 tiles into a 451-tile walk, a 493-cost Spirit tree plan (its tree
        // 3184,3508 is no nearer from here) is no splice.
        const tree = { cost: 493, legs: [{ kind: 'walk' as const, to: { x: 3184, z: 3508, level: 0 } }] };
        expect(spliceWorth(tree, 451, start, here)).toBe(false);
        // A teleport casts from anywhere: only the tiles walked count. 451 - 147 = 304 tiles of walk left.
        const spell = (cost: number) => ({ cost, legs: [{ kind: 'travel' as const, at: null }] });
        expect(spliceWorth(spell(304 - SPLICE_MARGIN - 1), 451, start, here)).toBe(true);
        expect(spliceWorth(spell(304 - SPLICE_MARGIN), 451, start, here)).toBe(false);
        // A first walk leg that is nearer from here costs less: 3092,3245 -> 2900,3245 is 192, from here 125.
        const west = { cost: 250, legs: [{ kind: 'walk' as const, to: { x: 2900, z: 3245, level: 0 } }] };
        expect(spliceWorth({ ...west, cost: 350 }, 451, start, here)).toBe(true);
        expect(spliceWorth({ ...west, cost: 351 }, 451, start, here)).toBe(false);
        // A travel leg that starts at a tile (a Spirit tree, a boat) counts that tile like a walk leg.
        const boat = { cost: 350, legs: [{ kind: 'travel' as const, at: { x: 2900, z: 3245, level: 0 } }] };
        expect(spliceWorth(boat, 451, start, here)).toBe(true);
        expect(spliceWorth({ ...boat, legs: [{ kind: 'travel' as const, at: { x: 3184, z: 3508, level: 0 } }] }, 451, start, here)).toBe(false);
    });
});

test('unwrap returns the value or throws the error', () => {
    expect(unwrap({ ok: true, value: 3 })).toBe(3);
    expect(() => unwrap({ ok: false, error: new Error('x') })).toThrow('x');
});

test('nearPlanStart: a plan is walked from a tile within SPLICE_NEAR_TILES of its start, on the same level', () => {
    const start = { x: 3092, z: 3245, level: 0 };
    expect(nearPlanStart({ x: 3092 - SPLICE_NEAR_TILES, z: 3245, level: 0 }, start)).toBe(true);
    expect(nearPlanStart({ x: 3092, z: 3245 + SPLICE_NEAR_TILES + 1, level: 0 }, start)).toBe(false);
    expect(nearPlanStart({ x: 3092, z: 3245, level: 1 }, start)).toBe(false);
    // The seed-8 splice tile of hosted probe run 50005966708.
    expect(nearPlanStart({ x: 2945, z: 3370, level: 0 }, start)).toBe(false);
});
