import { expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { liveIronmanJob, serveRoutes, workerPool } from '../src/route-service';
import { releaseFiles } from '../src/worker-release';

class FakeWorker {
    static made: FakeWorker[] = [];
    requests: any[] = [];
    onmessage: ((e: { data: unknown }) => void) | null = null; onerror: ((e: { message: string }) => void) | null = null; onmessageerror: (() => void) | null = null;
    constructor() { FakeWorker.made.push(this); }
    postMessage(r: any) { this.requests.push(r); }
    terminate() {}
    reply(id: number, data: object) { this.onmessage!({ data: { id, ...data } }); }
}
const make = () => new FakeWorker() as unknown as Worker;
const trip = { from: { x: 3253, z: 3420, level: 0 }, to: { x: 2946, z: 3368, level: 0 }, acct: { skills: {}, varps: {}, items: ['bones'], counts: { bones: 1 }, coins: 0 } };
const plan = { cost: 332, legs: [{ kind: 'walk', to: trip.to }] };
const post = (port: number, body: object) => fetch(`http://127.0.0.1:${port}/plan`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());

test('a live Ironman job is an enabled swarm job of the live runner', () => {
    const runner = 'scripts/ironman-live-run/live-runner.ts';
    expect(liveIronmanJob({ jobs: [{ account: 'Balls', script: 'scripts/aio.ts', enabled: true }, { account: 'IronKilt', script: runner, enabled: true }] })).toBe('IronKilt');
    expect(liveIronmanJob({ jobs: [{ account: 'IronKilt', script: runner.replaceAll('/', '\\'), enabled: true }] })).toBe('IronKilt');
    expect(liveIronmanJob({ jobs: [{ account: 'IronKilt', script: runner, enabled: false }, { account: 'IronKilt', script: runner }] })).toBeNull();
    expect(liveIronmanJob({ jobs: [null, { script: 'scripts/aio.ts', enabled: true }] })).toBeNull();
    expect(liveIronmanJob({ jobs: 'x' })).toBeNull();
    expect(liveIronmanJob(null)).toBeNull();
    // The runner path is a pattern, not a path string: the live runner stays out of the release of every worker
    // that imports the route service.
    expect(releaseFiles(['packages/core/src/route-service.ts'], resolve(import.meta.dir, '../../..'))).not.toContain(runner);
});

test('a service saves its plan cache when it stops and the next service of the same key loads it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-service-cache-'));
    const file = join(dir, 'route-service.json'), planCacheFile = join(dir, 'plan-cache.json');
    const log = spyOn(console, 'log').mockImplementation(() => {});
    const serve = (planCacheKey: string) => serveRoutes({ workers: 1, file, makeWorker: make, planCache: true, planCacheFile, planCacheKey });
    try {
        FakeWorker.made = [];
        const one = serve('k1');
        const first = post(one.info.port, trip);
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { plan });
        expect(await first).toMatchObject({ plan });
        one.stop('signal');
        expect(existsSync(planCacheFile)).toBe(true);

        // The same key: the trip and a start 3 tiles off come from the loaded cache, with no worker search.
        FakeWorker.made = [];
        const two = serve('k1');
        expect(await (await fetch(`http://127.0.0.1:${two.info.port}/health`)).json()).toMatchObject({ planCacheLoaded: 1 });
        expect(await post(two.info.port, trip)).toEqual({ plan, timing: { cached: true } });
        expect(await post(two.info.port, { ...trip, from: { x: 3256, z: 3420, level: 0 } })).toMatchObject({ plan: { cost: 335 }, near: { tiles: 3 } });
        expect(FakeWorker.made.every(w => w.requests.length === 0)).toBe(true);
        // A stop for a code change leaves the file as it is, with the plan it kept since: a newer service owns it.
        const other = post(two.info.port, { ...trip, to: { x: 2947, z: 3368, level: 0 } });
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { plan });
        await other;
        two.stop('route worker compatibility revision changed');
        expect(JSON.parse(readFileSync(planCacheFile, 'utf8')).entries.length).toBe(1);

        // Another key (new code or data): nothing loads, and the trip is searched again.
        FakeWorker.made = [];
        const three = serve('k2');
        expect(await (await fetch(`http://127.0.0.1:${three.info.port}/health`)).json()).toMatchObject({ planCacheLoaded: 0 });
        const again = post(three.info.port, trip);
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { plan: { cost: 1, legs: [] } });
        expect(await again).toMatchObject({ plan: { cost: 1 } });
        three.stop('idle');
        const four = serve('k2');
        expect(await post(four.info.port, trip)).toEqual({ plan: { cost: 1, legs: [] }, timing: { cached: true } });
        four.stop('signal');
        expect(log.mock.calls.some(c => String(c[0]).startsWith('ROUTE_PLAN_CACHE_LOAD {'))).toBe(true);
    } finally {
        log.mockRestore();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a service holds on past its idle time while a live Ironman job is enabled, and stops once it is not', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-service-hold-'));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    let live: string | null = 'IronKilt', stopped = 0;
    const s = serveRoutes({ workers: 1, file: join(dir, 'route-service.json'), makeWorker: make, idleMs: 40, holdIdle: () => live, onStop: () => stopped++ });
    try {
        const holds = () => log.mock.calls.filter(c => String(c[0]).startsWith('ROUTE_SERVICE_IDLE_HOLD {"pid"')).length;
        // A poll can take seconds on a cold checkout (the release hash): wait for the polls, not for a fixed time.
        for (let i = 0; i < 1000 && holds() === 0; i++) await Bun.sleep(10);
        const ticks = () => log.mock.calls.length;
        const before = ticks();
        await Bun.sleep(200);
        expect(stopped).toBe(0);
        expect(holds()).toBe(1);
        expect(ticks()).toBe(before);
        live = null;
        for (let i = 0; i < 1000 && !stopped; i++) await Bun.sleep(10);
        expect(stopped).toBe(1);
        expect(log.mock.calls.some(c => String(c[0]).startsWith('ROUTE_SERVICE_STOP') && String(c[0]).includes('"why":"idle"'))).toBe(true);
    } finally {
        s.stop('test');
        log.mockRestore();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('serveRoutes caches successful /query responses when queryCache is enabled and never caches errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-service-qcache-'));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    FakeWorker.made = [];
    const s = serveRoutes({ workers: 1, file: join(dir, 'route-service.json'), makeWorker: make, queryCache: true });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        const q = { kind: 'walk-plan' as const, level: 0, from: { x: 2655, z: 3283 }, to: { x: 2654, z: 3297 }, blocks: [], tempDoors: [], acct: { skills: { hitpoints: 65, prayer: 45 }, varps: {}, items: [] }, profile: { combat: 72, hp: 65 } };
        const p1 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { result: [{ x: 2654, z: 3297 }] });
        expect(await p1).toEqual({ result: [{ x: 2654, z: 3297 }] });

        // Identical query serves from cache without hitting the worker.
        const p2 = await fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        expect(p2).toEqual({ result: [{ x: 2654, z: 3297 }] });
        expect(FakeWorker.made[0]!.requests.length).toBe(1);
        expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ queryCount: 2, queryCacheHits: 1 });

        // Errors are never cached: a retry hits the worker again.
        const errQ = { ...q, to: { x: 2660, z: 3300 } };
        const e1 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(errQ) }).then(r => r.json());
        while (FakeWorker.made[0]!.requests.length < 2) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[1].id, { error: 'transient' });
        expect(await e1).toEqual({ error: 'transient' });

        const e2 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(errQ) }).then(r => r.json());
        while (FakeWorker.made[0]!.requests.length < 3) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[2].id, { result: [{ x: 2660, z: 3300 }] });
        expect(await e2).toEqual({ result: [{ x: 2660, z: 3300 }] });
    } finally {
        s.stop('test');
        log.mockRestore();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('tryIdleQuery routes around warming plan slots and reuses them after warmed ack', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-service-warmq-'));
    const log = spyOn(console, 'log').mockImplementation(() => {});
    FakeWorker.made = [];
    const s = serveRoutes({
        workers: 2,
        warmWorkers: 1,
        file: join(dir, 'route-service.json'),
        makeWorker: make,
        queryCache: false,
    });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        expect(FakeWorker.made.length).toBe(1);
        const planW = FakeWorker.made[0]!;
        expect(planW.requests).toEqual([{ kind: 'warm' }]);

        // While slot 0 is warming, POST /query must NOT queue behind warmWorld() on slot 0; it routes to queryPool.
        const q = { kind: 'walk-plan' as const, level: 0, from: { x: 3222, z: 3218 }, to: { x: 3230, z: 3218 }, blocks: [], acct: { skills: {}, varps: {}, items: [] }, profile: { combat: 3, hp: 10 } };
        const p1 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (FakeWorker.made.length < 2 || !FakeWorker.made[1]!.requests.length) await Bun.sleep(5);
        expect(planW.requests.length).toBe(1);
        const queryW = FakeWorker.made[1]!;
        queryW.reply(queryW.requests[0].id, { result: [{ x: 3230, z: 3218 }] });
        expect(await p1).toEqual({ result: [{ x: 3230, z: 3218 }] });

        // Once slot 0 acknowledges `{ kind: 'warmed' }`, steady-state /query reuses idle slot 0 without touching queryPool.
        planW.onmessage!({ data: { kind: 'warmed' } });
        const p2 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (planW.requests.length < 2) await Bun.sleep(5);
        expect(queryW.requests.length).toBe(1);
        planW.reply(planW.requests[1].id, { result: [{ x: 3230, z: 3218 }] });
        expect(await p2).toEqual({ result: [{ x: 3230, z: 3218 }] });
    } finally {
        s.stop('test');
        log.mockRestore();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('workerPool transfers sharedAreas once on warm and prefers already-warmed idle slots over warming slots', async () => {
    FakeWorker.made = [];
    let rss = 100;
    const fakeAreas = { magic: 1 } as any;
    const pool = workerPool(2, make, {
        warmWorkers: 1,
        overflowDelayMs: 0,
        recycleRssBytes: 200,
        recycleMinRequests: 1,
        recycleCooldownMs: 0,
        rssBytes: () => rss,
        sharedAreas: () => fakeAreas,
    });
    try {
        pool.warm();
        const w0 = FakeWorker.made[0]!;
        expect(w0.requests).toEqual([{ kind: 'warm', sharedAreas: fakeAreas }]);
        w0.onmessage!({ data: { kind: 'warmed' } });
        // Run 2 concurrent plans: w0 must NOT resend sharedAreas; w1 receives sharedAreas on its first plan.
        const a = pool.plan(trip);
        const b = pool.plan(trip);
        expect(w0.requests[1].sharedAreas).toBeUndefined();
        const w1 = FakeWorker.made[1]!;
        expect(w1.requests[0].sharedAreas).toBe(fakeAreas);
        w1.reply(w1.requests[0].id, { plan });
        await b;
        // Raise RSS so slot 0 recycles when plan `a` finishes, reopening slot 0 in `warming: true` state.
        rss = 300;
        w0.reply(w0.requests[1].id, { plan });
        await a;
        expect(FakeWorker.made.length).toBe(3);
        const w0New = FakeWorker.made[2]!;
        expect(w0New.requests).toEqual([{ kind: 'warm', sharedAreas: fakeAreas }]);
        // Next live plan must go to already-warmed idle slot 1 (w1), NOT warming slot 0 (w0New).
        const c = pool.plan(trip);
        expect(w0New.requests.length).toBe(1);
        expect(w1.requests.length).toBe(2);
        w1.reply(w1.requests[1].id, { plan });
        expect(await c).toEqual({ plan });
    } finally {
        pool.stop();
    }
});
