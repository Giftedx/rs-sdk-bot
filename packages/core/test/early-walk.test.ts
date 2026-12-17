import { describe, expect, test } from 'bun:test';
import { EARLY_WALK_GRACE_MS, settle, spliceWorth, SPLICE_MARGIN, unwrap, walkWhilePlanning } from '../src/walk/early-walk';

// A plan promise that the test resolves by hand.
function later<T>() {
    let resolve!: (v: T) => void, reject!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
}
const tick = () => new Promise<void>(r => setTimeout(r, 0));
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
    });
});

test('unwrap returns the value or throws the error', () => {
    expect(unwrap({ ok: true, value: 3 })).toBe(3);
    expect(() => unwrap({ ok: false, error: new Error('x') })).toThrow('x');
});
