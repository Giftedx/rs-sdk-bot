import { expect, spyOn, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    claimLaunch, DEFAULT_RECYCLE_COOLDOWN_MS, DEFAULT_RECYCLE_MIN_REQUESTS, DEFAULT_RECYCLE_RSS_BYTES, DEFAULT_WORKERS,
    LAUNCH_LOCK_MS, launchService, planResponse, readServiceInfo, routeServiceEnv, serveRoutes, usableService, workerPool,
    type ServiceInfo,
} from '../src/route-service';
import { serviceWanted } from '../src/route-plan';

test('one launcher at a time holds the launch lock; a stale lock is taken again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-launch-')), lock = join(dir, 'route-service.json.lock');
    try {
        expect(claimLaunch(lock, 1_000_000)).toBe(true);
        expect(claimLaunch(lock, 1_000_000 + LAUNCH_LOCK_MS - 1)).toBe(false);
        expect(claimLaunch(lock, 1_000_000 + LAUNCH_LOCK_MS)).toBe(true);
        writeFileSync(lock, 'damaged');
        expect(claimLaunch(lock, 1_000_000_000)).toBe(true);
        expect(existsSync(lock)).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

class FakeWorker {
    static made: FakeWorker[] = [];
    requests: any[] = []; terminated = false;
    onmessage: ((e: { data: unknown }) => void) | null = null; onerror: ((e: { message: string }) => void) | null = null; onmessageerror: (() => void) | null = null;
    constructor() { FakeWorker.made.push(this); }
    postMessage(r: any) { this.requests.push(r); }
    terminate() { this.terminated = true; }
    reply(id: number, data: object) { this.onmessage!({ data: { id, ...data } }); }
}
const make = () => new FakeWorker() as unknown as Worker;
const req = { from: { x: 1, z: 1, level: 0 }, to: { x: 2, z: 2, level: 0 }, acct: {} as any };

test('the service is used only with the same commit and route data and a live pid', () => {
    const info: ServiceInfo = { pid: 7, port: 1, rev: 'abc', dataKey: 'k', workers: 2, started: 0 };
    expect(usableService(info, 'abc', 'k', () => true)).toBe(info);
    expect(usableService(info, 'def', 'k', () => true)).toBeNull();
    expect(usableService(info, 'abc', 'other', () => true)).toBeNull();
    expect(usableService(info, 'abc', 'k', () => false)).toBeNull();
    expect(usableService(info, '', 'k', () => true)).toBeNull();
    expect(usableService(null, 'abc', 'k', () => true)).toBeNull();
});

test('live swarm workers use the service unless ROUTE_SERVICE=0, and hosted pool contexts stay off-thread', async () => {
    const { offThreadRouteWanted } = await import('../src/route-query');
    const { executionContext } = await import('../../../vendor/rs-sdk/sdk/execution-context');
    expect(serviceWanted({})).toBe(false);
    expect(serviceWanted({ SWARM_LEASE_HOLDER: 'h' })).toBe(true);
    expect(serviceWanted({ SWARM_LEASE_HOLDER: 'h', ROUTE_SERVICE: '0' })).toBe(false);
    expect(serviceWanted({ ROUTE_SERVICE: '1' })).toBe(true);
    expect(offThreadRouteWanted({ ROUTE_SERVICE: '0' })).toBe(false);
    expect(executionContext.run({ signal: new AbortController().signal, log: () => {} }, () => offThreadRouteWanted({ ROUTE_SERVICE: '0' }))).toBe(true);
});

test('the pool sends a request to the worker with fewer in flight and replaces a failed worker', async () => {
    FakeWorker.made = [];
    const pool = workerPool(2, make);
    const a = pool.plan(req), b = pool.plan(req);
    const [w0, w1] = FakeWorker.made as [FakeWorker, FakeWorker];
    expect(FakeWorker.made.length).toBe(2);
    expect(w0.requests.length).toBe(1);
    expect(w1.requests.length).toBe(1);
    w0.reply(w0.requests[0].id, { plan: { cost: 3, legs: [] } });
    expect(await a).toEqual({ plan: { cost: 3, legs: [] } });
    w1.onerror!({ message: 'boom' });
    expect(await b).toEqual({ error: 'route worker failed: boom' });
    expect(w1.terminated).toBe(true);
    const c = pool.plan(req), d = pool.plan(req);
    expect(FakeWorker.made.length).toBe(3);
    expect(pool.inFlight()).toBe(2);
    for (const w of FakeWorker.made.slice(0)) for (const r of w.requests) if (!w.terminated) w.reply(r.id, { error: 'no data' });
    expect(await c).toEqual({ error: 'no data' });
    expect(await d).toEqual({ error: 'no data' });
    pool.stop();
});

test('the service answers plans over HTTP and removes its own record when it stops', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-')), file = join(dir, 'route-service.json');
    let stopped = 0;
    const s = serveRoutes({ workers: 1, file, makeWorker: make, onStop: () => stopped++ });
    try {
        expect(readServiceInfo(file)).toEqual(s.info);
        const base = `http://127.0.0.1:${s.info.port}`;
        expect((await fetch(`${base}/plan`, { method: 'POST', body: '{' })).status).toBe(400);
        const answer = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(req) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        const w = FakeWorker.made[0]!;
        expect(w.requests[0]).toMatchObject(req);
        w.reply(w.requests[0].id, { plan: null });
        expect(await answer).toEqual({ plan: null });
        expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ pid: process.pid, served: 1, inFlight: 0 });
    } finally {
        s.stop('test');
        s.stop('test again');
        expect(stopped).toBe(1);
        expect(readServiceInfo(file)).toBeNull();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a web page cannot ask the service, and only the fields of a plan reach a worker', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-door-')), file = join(dir, 'route-service.json');
    const s = serveRoutes({ workers: 1, file, makeWorker: make });
    try {
        const base = `http://127.0.0.1:${s.info.port}`, body = JSON.stringify(req);
        // A browser sends the Origin of the page with each form and script, and the name in the address as the Host.
        for (const headers of [{ origin: 'https://example.com' }, { origin: 'null' }, { host: 'example.com' }, { host: `example.com:${s.info.port}` }] as Record<string, string>[]) {
            expect((await fetch(`${base}/plan`, { method: 'POST', headers, body })).status).toBe(403);
            expect((await fetch(`${base}/health`, { headers })).status).toBe(403);
        }
        expect(FakeWorker.made).toHaveLength(0);
        // `warm` is a message of the pool: its answer names no request, so the slot would wait for ever.
        const answer = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify({ ...req, kind: 'warm', id: 99, sharedAreas: 'x', budgetMs: 5 }) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        const w = FakeWorker.made[0]!, sent = w.requests[0];
        expect(sent).toEqual({ ...req, budgetMs: 5, id: sent.id });
        expect(sent.id).not.toBe(99);
        w.reply(sent.id, { plan: null });
        expect(await answer).toEqual({ plan: null });
    } finally { s.stop('test'); rmSync(dir, { recursive: true, force: true }); }
});

test('a worker that never answers is replaced, and the next request gets an answer', async () => {
    FakeWorker.made = [];
    const pool = workerPool(1, make, { silentMs: 30 });
    try {
        const lost = pool.plan(req), waiting = pool.plan(req);
        expect(await lost).toEqual({ error: 'route worker gave no answer in 0 s' });
        expect(FakeWorker.made).toHaveLength(2);
        const [silent, next] = FakeWorker.made as [FakeWorker, FakeWorker];
        expect(silent.terminated).toBe(true);
        next.reply(next.requests[0].id, { plan: null });
        expect(await waiting).toEqual({ plan: null });
        // An answer in time keeps its worker.
        await Bun.sleep(60);
        expect(next.terminated).toBe(false);
        expect(pool.inFlight()).toBe(0);
    } finally { pool.stop(); }
});

test('overflow workers terminate after overflowIdleMs while slot 0 stays warm, and sharedAreas transfer once per worker', async () => {
    FakeWorker.made = [];
    const fakeShared = { areas: 1, tiles: 64, bits: 4, isUint16: true } as any;
    const pool = workerPool(2, make, { overflowIdleMs: 30, sharedAreas: () => fakeShared });
    try {
        const a = pool.plan(req), b = pool.plan(req);
        expect(pool.activeWorkers()).toBe(2);
        const [w0, w1] = FakeWorker.made as [FakeWorker, FakeWorker];
        expect(w0.requests[0].sharedAreas).toBe(fakeShared);
        expect(w1.requests[0].sharedAreas).toBe(fakeShared);
        w0.reply(w0.requests[0].id, { plan: { cost: 1, legs: [] } });
        w1.reply(w1.requests[0].id, { plan: { cost: 2, legs: [] } });
        await Promise.all([a, b]);
        await Bun.sleep(60);
        expect(w0.terminated).toBe(false);
        expect(w1.terminated).toBe(true);
        expect(pool.activeWorkers()).toBe(1);
        const c = pool.plan(req);
        expect(w0.requests[1].sharedAreas).toBeUndefined();
        w0.reply(w0.requests[1].id, { plan: null });
        await c;
    } finally { pool.stop(); }
});

test('routeServiceEnv keeps DFG JIT enabled, enables concurrent GC without MiniVM, and clears low bot RAM cap and host pool flags', () => {
    const env = routeServiceEnv({
        // The watchdog task's environment holds LEAN_BUN_ENV, so the service is started with a 2 MiB JIT reservation.
        BUN_JSC_jitMemoryReservationSize: '2097152',
        BUN_JSC_useDFGJIT: '0',
        BUN_JSC_useConcurrentGC: '0',
        BUN_JSC_forceMiniVMMode: '1',
        BUN_JSC_numberOfGCMarkers: '1',
        UV_THREADPOOL_SIZE: '1',
        BUN_JSC_forceRAMSize: '268435456',
        RS_HOST_POOL: '1',
        HOST_POOL: '1',
        RELEASE_PIN: 'pin.json',
        PATH: 'x',
    });
    expect(env.BUN_JSC_useDFGJIT).toBe('1');
    expect(env.BUN_JSC_jitMemoryReservationSize).toBe('16777216');
    expect(routeServiceEnv({}).BUN_JSC_jitMemoryReservationSize).toBe('16777216');
    expect(env.BUN_JSC_useConcurrentGC).toBe('1');
    expect(env.BUN_JSC_forceMiniVMMode).toBe('0');
    expect(env.BUN_JSC_numberOfGCMarkers).toBe('2');
    expect(env.UV_THREADPOOL_SIZE).toBe('4');
    expect(env.BUN_JSC_forceRAMSize).toBeUndefined();
    expect(env.RS_HOST_POOL).toBeUndefined();
    expect(env.HOST_POOL).toBeUndefined();
    // The shared service runs the checkout, not the pinned release of the live run that started it.
    expect(env.RELEASE_PIN).toBeUndefined();
    expect(env.BUN_JSC_numberOfWasmCompilerThreads).toBe('1');
    expect(DEFAULT_WORKERS).toBe(3);
});

test('serveRoutes answers POST /query for single-plane path queries and rejects unknown kinds', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-q-')), file = join(dir, 'route-service.json');
    const s = serveRoutes({ workers: 1, file, makeWorker: make });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        expect((await fetch(`${base}/query`, { method: 'POST', body: JSON.stringify({ kind: 'bogus' }) })).status).toBe(400);
        const q = { kind: 'sdk-find-path' as const, from: { x: 3222, z: 3218, level: 0 }, to: { x: 3240, z: 3225 } };
        const pending = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        const w = FakeWorker.made[0]!;
        expect(w.requests[0]).toMatchObject(q);
        w.reply(w.requests[0].id, { result: { success: true, waypoints: [{ x: 3240, z: 3225, level: 0 }], reachedDestination: true } });
        expect(await pending).toEqual({ result: { success: true, waypoints: [{ x: 3240, z: 3225, level: 0 }], reachedDestination: true } });
    } finally {
        s.stop('test');
        rmSync(dir, { recursive: true, force: true });
    }
});

test('workerPool delays overflow worker creation for short bursts, spawns on slow searches, sleeps primary when idle, and recycles idle worker above RSS threshold', async () => {
    FakeWorker.made = [];
    let fakeRss = 100 * 1024 * 1024;
    const pool = workerPool(2, make, {
        overflowDelayMs: 60,
        overflowIdleMs: 30,
        primaryIdleMs: 50,
        recycleRssBytes: 300 * 1024 * 1024,
        rssBytes: () => fakeRss,
    });
    try {
        // Short burst: second request queues and runs on slot 0 once first replies, never opening slot 1.
        const a = pool.plan(req), b = pool.plan(req);
        expect(pool.activeWorkers()).toBe(1);
        expect(pool.inFlight()).toBe(2);
        const w0 = FakeWorker.made[0]!;
        expect(w0.requests.length).toBe(1);
        w0.reply(w0.requests[0].id, { plan: { cost: 1, legs: [] } });
        expect(await a).toEqual({ plan: { cost: 1, legs: [] } });
        expect(pool.activeWorkers()).toBe(1);
        expect(w0.requests.length).toBe(2);
        w0.reply(w0.requests[1].id, { plan: { cost: 2, legs: [] } });
        expect(await b).toEqual({ plan: { cost: 2, legs: [] } });
        expect(FakeWorker.made.length).toBe(1);

        // Slow request exceeding overflowDelayMs opens slot 1 so the second request proceeds.
        const c = pool.plan(req), d = pool.plan(req);
        expect(pool.activeWorkers()).toBe(1);
        await Bun.sleep(90);
        expect(pool.activeWorkers()).toBe(2);
        const w1 = FakeWorker.made[1]!;
        expect(w1.requests.length).toBe(1);
        // Set RSS high while both are in flight: neither worker terminates until it finishes its in-flight request.
        fakeRss = 600 * 1024 * 1024;
        w0.reply(w0.requests[2].id, { plan: { cost: 3, legs: [] } });
        expect(await c).toEqual({ plan: { cost: 3, legs: [] } });
        expect(w0.terminated).toBe(true);
        expect(w1.terminated).toBe(false);
        w1.reply(w1.requests[0].id, { plan: { cost: 4, legs: [] } });
        expect(await d).toEqual({ plan: { cost: 4, legs: [] } });
        expect(w1.terminated).toBe(true);
        expect(pool.activeWorkers()).toBe(0);

        // Primary idle sleep: after RSS drops below threshold, slot 0 opens for a new request then sleeps when idle.
        fakeRss = 100 * 1024 * 1024;
        const e = pool.plan(req);
        expect(pool.activeWorkers()).toBe(1);
        const w2 = FakeWorker.made[2]!;
        w2.reply(w2.requests[0].id, { plan: { cost: 5, legs: [] } });
        expect(await e).toEqual({ plan: { cost: 5, legs: [] } });
        expect(w2.terminated).toBe(false);
        await Bun.sleep(80);
        expect(w2.terminated).toBe(true);
        expect(pool.activeWorkers()).toBe(0);
    } finally { pool.stop(); }
});

test('serveRoutes isolates /query onto its own worker pool so slow /plan searches never head-of-line block queries', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-iso-')), file = join(dir, 'route-service.json');
    const s = serveRoutes({ workers: 2, queryWorkers: 1, file, makeWorker: make });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        // Saturate both /plan workers with slow searches that have not replied yet.
        const p1 = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(req) }).then(r => r.json());
        const p2 = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(req) }).then(r => r.json());
        while (FakeWorker.made.length < 2 || !FakeWorker.made[0]?.requests.length || !FakeWorker.made[1]?.requests.length) await Bun.sleep(5);

        // Concurrent /query must dispatch immediately to its dedicated query worker without waiting for p1 or p2.
        const q = { kind: 'walk-plan' as const, level: 0, from: { x: 2628, z: 9859 }, to: { x: 2659, z: 9892 }, blocks: [], acct: {} as any, profile: {} as any };
        const qPending = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (FakeWorker.made.length < 3 || !FakeWorker.made[2]?.requests.length) await Bun.sleep(5);
        const qw = FakeWorker.made[2]!;
        expect(qw.requests[0].kind).toBe('walk-plan');
        qw.reply(qw.requests[0].id, { result: [{ x: 2659, z: 9892 }] });
        expect(await qPending).toEqual({ result: [{ x: 2659, z: 9892 }] });

        // Plans are still in flight until their workers finish.
        const health = await (await fetch(`${base}/health`)).json() as { planInFlight: number; queryInFlight: number };
        expect(health.planInFlight).toBe(2);
        expect(health.queryInFlight).toBe(0);

        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { plan: { cost: 10, legs: [] } });
        FakeWorker.made[1]!.reply(FakeWorker.made[1]!.requests[0].id, { plan: { cost: 20, legs: [] } });
        expect(await p1).toEqual({ plan: { cost: 10, legs: [] } });
        expect(await p2).toEqual({ plan: { cost: 20, legs: [] } });
    } finally {
        s.stop('test');
        expect(FakeWorker.made.every(w => w.terminated)).toBe(true);
        rmSync(dir, { recursive: true, force: true });
    }
});

test('serveRoutes reuses an idle plan worker for steady-state /query and closes queryPool after queryIdleMs', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-reuse-')), file = join(dir, 'route-service.json');
    let allClosed = 0;
    const s = serveRoutes({ workers: 1, queryWorkers: 1, queryIdleMs: 40, file, makeWorker: make });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        const q = { kind: 'walk-plan' as const, level: 0, from: { x: 3222, z: 3218 }, to: { x: 3240, z: 3225 }, blocks: [], acct: {} as any, profile: {} as any };

        // Cold query opens slot 0 on pool; subsequent plan reuses that exact same worker (1 worker total, not 2).
        const q1 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        expect(FakeWorker.made.length).toBe(1);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { result: [{ x: 3240, z: 3225 }] });
        expect(await q1).toEqual({ result: [{ x: 3240, z: 3225 }] });

        const p1 = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(req) }).then(r => r.json());
        while (FakeWorker.made[0]!.requests.length < 2) await Bun.sleep(5);
        expect(FakeWorker.made.length).toBe(1);

        // Query arriving while slot 0 is busy on p1 immediately dispatches to queryPool without waiting for p1.
        const q2 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (FakeWorker.made.length < 2 || !FakeWorker.made[1]?.requests.length) await Bun.sleep(5);
        const qw = FakeWorker.made[1]!;
        qw.reply(qw.requests[0].id, { result: [{ x: 3240, z: 3225 }] });
        expect(await q2).toEqual({ result: [{ x: 3240, z: 3225 }] });

        // Finish p1; subsequent steady-state query reuses idle pool slot 0, so queryPool goes idle and terminates.
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[1].id, { plan: { cost: 5, legs: [] } });
        expect(await p1).toEqual({ plan: { cost: 5, legs: [] } });
        const q3 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (FakeWorker.made[0]!.requests.length < 3) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[2].id, { result: [{ x: 3240, z: 3225 }] });
        expect(await q3).toEqual({ result: [{ x: 3240, z: 3225 }] });

        await Bun.sleep(70);
        expect(qw.terminated).toBe(true);
        expect(s.pool.activeWorkers()).toBe(1);
        expect(s.queryPool.activeWorkers()).toBe(0);

        const pool2 = workerPool(1, make, { primaryIdleMs: 25, onAllClosed: () => allClosed++ });
        const p2 = pool2.plan(req);
        FakeWorker.made[FakeWorker.made.length - 1]!.reply(FakeWorker.made[FakeWorker.made.length - 1]!.requests[0].id, { plan: null });
        await p2;
        await Bun.sleep(50);
        expect(allClosed).toBe(1);
        pool2.stop();
    } finally {
        s.stop('test');
        rmSync(dir, { recursive: true, force: true });
    }
});

test('planTrip passes admissible maxCost bounds and projects underground z>=6400 starts when ranking surface banks', async () => {
    const { planTrip } = await import('../src/trip');
    const seen: { to: { x: number; z: number }; maxCost?: number }[] = [];
    const world: any = {
        routeGain: () => true,
        route(from: { x: number; z: number; level: number }, to: { x: number; z: number; level: number }, _acct: any, opts?: { maxCost?: number }) {
            seen.push({ to: { x: to.x, z: to.z }, maxCost: opts?.maxCost });
            if (from.x === 2628 && from.z === 9859 && to.x === 2619 && to.z === 3332) {
                return { ok: true, cost: 283, legs: [{ kind: 'walk', to }] };
            }
            return { ok: false, reason: 'no_route' };
        },
    };
    const banks = [
        { x: 2539, z: 4716, level: 0 }, // Mage Arena (highest surface z, far in projected distance)
        { x: 2725, z: 3493, level: 0 }, // Seers (nearest to projected 2628,3459)
        { x: 2619, z: 3332, level: 0 }, // Ardougne North
    ];
    const plan = planTrip(
        world,
        { x: 2628, z: 9859, level: 0 },
        { x: 2619, z: 3332, level: 0 },
        { skills: {}, varps: {}, items: ['ikov_shinykey'], coins: 0 },
        { coins: 50000, items: {} },
        banks,
        2,
    );
    expect(plan).toMatchObject({ cost: 283 });
    expect(plan?.bank).toBeUndefined();
    // Seers bank (2725,3493) is ranked ahead of Mage Arena (2539,4716). The first-ranked bank is searched before the
    // direct route with no cap; it finds no route, so the direct search has no cap, and every later bank probe receives
    // maxCost = 283 - 10.
    expect(seen[1]).toEqual({ to: { x: 2725, z: 3493 }, maxCost: undefined });
    expect(seen[2]).toEqual({ to: { x: 2619, z: 3332 }, maxCost: undefined });
    expect(seen[3]).toEqual({ to: { x: 2619, z: 3332 }, maxCost: 273 });
    expect(seen[4]).toEqual({ to: { x: 2539, z: 4716 }, maxCost: 273 });
});

test('workerPool enforces recycleMinRequests and recycleCooldownMs so high RSS never thrashes workers on every request', async () => {
    expect(DEFAULT_RECYCLE_RSS_BYTES).toBeGreaterThanOrEqual(1280 * 1024 * 1024);
    expect(DEFAULT_RECYCLE_MIN_REQUESTS).toBeGreaterThanOrEqual(50);
    expect(DEFAULT_RECYCLE_COOLDOWN_MS).toBeGreaterThanOrEqual(5 * 60_000);
    FakeWorker.made = [];
    let clock = 1_000_000;
    const pool = workerPool(2, make, {
        recycleRssBytes: 300 * 1024 * 1024,
        recycleMinRequests: 3,
        recycleCooldownMs: 60_000,
        rssBytes: () => 600 * 1024 * 1024,
        now: () => clock,
    });
    try {
        // First 2 requests stay below recycleMinRequests: worker 0 must stay warm.
        for (let i = 0; i < 2; i++) {
            const p = pool.plan(req);
            const w0 = FakeWorker.made[0]!;
            w0.reply(w0.requests[i].id, { plan: { cost: i, legs: [] } });
            await p;
            expect(w0.terminated).toBe(false);
            expect(pool.recycleCount()).toBe(0);
        }
        // 3rd request hits floor with RSS above threshold: recycles once.
        const p3 = pool.plan(req);
        const w0 = FakeWorker.made[0]!;
        w0.reply(w0.requests[2].id, { plan: { cost: 2, legs: [] } });
        await p3;
        expect(w0.terminated).toBe(true);
        expect(pool.recycleCount()).toBe(1);

        // New worker serves 3 requests inside the 60s cooldown window: must NOT recycle again.
        clock += 10_000;
        for (let i = 0; i < 3; i++) {
            const p = pool.plan(req);
            const w1 = FakeWorker.made[1]!;
            w1.reply(w1.requests[i].id, { plan: { cost: i, legs: [] } });
            await p;
            expect(w1.terminated).toBe(false);
            expect(pool.recycleCount()).toBe(1);
        }

        // Once cooldown elapses, the next reply recycles w1 cleanly.
        clock += 60_000;
        const p7 = pool.plan(req);
        const w1 = FakeWorker.made[1]!;
        w1.reply(w1.requests[3].id, { plan: { cost: 7, legs: [] } });
        await p7;
        expect(w1.terminated).toBe(true);
        expect(pool.recycleCount()).toBe(2);
    } finally { pool.stop(); }
});

test('serveRoutes /health exposes latency percentiles, recycles, queueDepth, sqliteBusyErrors, and rssMb', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-metrics-')), file = join(dir, 'route-service.json');
    const s = serveRoutes({
        workers: 1,
        queryWorkers: 1,
        file,
        makeWorker: make,
        recycleRssBytes: 100 * 1024 * 1024,
        recycleMinRequests: 2,
        recycleCooldownMs: 0,
        rssBytes: () => 256 * 1024 * 1024,
    });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        const p1 = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(req) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        await Bun.sleep(15);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { plan: { cost: 4, legs: [] }, sqliteBusyErrors: 2 });
        expect(await p1).toEqual({ plan: { cost: 4, legs: [] } });

        const q = { kind: 'walk-plan' as const, level: 0, from: { x: 3222, z: 3218 }, to: { x: 3240, z: 3225 }, blocks: [], acct: {} as any, profile: {} as any };
        const q1 = fetch(`${base}/query`, { method: 'POST', body: JSON.stringify(q) }).then(r => r.json());
        while (FakeWorker.made[0]!.requests.length < 2) await Bun.sleep(5);
        FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[1].id, { result: [{ x: 3240, z: 3225 }] });
        expect(await q1).toEqual({ result: [{ x: 3240, z: 3225 }] });

        const health = await (await fetch(`${base}/health`)).json() as Record<string, any>;
        expect(health.planCount).toBe(1);
        expect(health.queryCount).toBe(1);
        expect(health.served).toBe(2);
        expect(health.workerRecycles).toBe(1);
        expect(health.queueDepth).toBe(0);
        expect(health.rssMb).toBe(256);
        expect(health.sqliteBusyErrors).toBeGreaterThanOrEqual(2);
        expect(health.planLatencyMs.max).toBeGreaterThanOrEqual(health.planLatencyMs.p50);
        expect(health.queryLatencyMs.max).toBeGreaterThanOrEqual(0);
    } finally {
        s.stop('test');
        rmSync(dir, { recursive: true, force: true });
    }
});

test('workerPool prioritizes live normal /plan requests over low-priority prewarm and never opens overflow for prewarm', async () => {
    FakeWorker.made = [];
    // Case 1: single worker queue ordering — normal jumps ahead of queued low requests.
    const pool1 = workerPool(1, make);
    try {
        const active = pool1.plan(req);
        const low1 = pool1.plan({ ...req, to: { x: 10, z: 10, level: 0 }, priority: 'low' });
        const low2 = pool1.plan({ ...req, to: { x: 11, z: 11, level: 0 }, priority: 'low' });
        const live = pool1.plan({ ...req, to: { x: 20, z: 20, level: 0 } });
        expect(pool1.liveQueueDepth()).toBe(1);
        expect(pool1.lowQueueDepth()).toBe(2);
        const w0 = FakeWorker.made[0]!;
        expect(w0.requests.length).toBe(1);
        // Finishing active must dispatch live (x=20) before low1 (x=10) and low2 (x=11).
        w0.reply(w0.requests[0].id, { plan: { cost: 1, legs: [] } });
        await active;
        expect(w0.requests[1].to.x).toBe(20);
        expect(w0.requests[1].priority).toBeUndefined();
        w0.reply(w0.requests[1].id, { plan: { cost: 2, legs: [] } });
        await live;
        // Now low1 and low2 proceed in FIFO order with priority stripped.
        expect(w0.requests[2].to.x).toBe(10);
        expect(w0.requests[2].priority).toBeUndefined();
        w0.reply(w0.requests[2].id, { plan: { cost: 3, legs: [] } });
        await low1;
        expect(w0.requests[3].to.x).toBe(11);
        w0.reply(w0.requests[3].id, { plan: { cost: 4, legs: [] } });
        await low2;
    } finally { pool1.stop(); }

    // Case 2: 2 workers with long overflowDelayMs — low never opens overflow, but normal immediately opens overflow when slot 0 runs low.
    FakeWorker.made = [];
    const pool2 = workerPool(2, make, { overflowDelayMs: 5_000, overflowIdleMs: 5_000 });
    try {
        const lowA = pool2.plan({ ...req, to: { x: 30, z: 30, level: 0 }, priority: 'low' });
        const lowB = pool2.plan({ ...req, to: { x: 31, z: 31, level: 0 }, priority: 'low' });
        expect(pool2.activeWorkers()).toBe(1);
        expect(pool2.lowQueueDepth()).toBe(1);
        expect(pool2.liveInFlight()).toBe(0);

        // Live request arrives while slot 0 runs lowA: opens overflow slot 1 immediately without waiting 5s.
        const liveA = pool2.plan({ ...req, to: { x: 40, z: 40, level: 0 } });
        expect(pool2.activeWorkers()).toBe(2);
        expect(pool2.liveInFlight()).toBe(1);
        const [w0, w1] = FakeWorker.made as [FakeWorker, FakeWorker];
        expect(w0.requests[0].to.x).toBe(30);
        expect(w1.requests[0].to.x).toBe(40);

        // Even when lowA finishes on slot 0, lowB waits until liveA finishes on slot 1 so slot 0 stays ready for live traffic.
        w0.reply(w0.requests[0].id, { plan: { cost: 10, legs: [] } });
        await lowA;
        expect(w0.requests.length).toBe(1);
        expect(pool2.lowQueueDepth()).toBe(1);

        // Once liveA finishes, lowB automatically dispatches to idle slot 0.
        w1.reply(w1.requests[0].id, { plan: { cost: 20, legs: [] } });
        await liveA;
        expect(w0.requests.length).toBe(2);
        expect(w0.requests[1].to.x).toBe(31);
        w0.reply(w0.requests[1].id, { plan: { cost: 30, legs: [] } });
        await lowB;
    } finally { pool2.stop(); }
});

test('serveRoutes /plan honors priority=low and /health reports liveInFlight, liveQueueDepth, and lowQueueDepth', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-prio-')), file = join(dir, 'route-service.json');
    const s = serveRoutes({ workers: 1, queryWorkers: 1, file, makeWorker: make });
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        const pLow1 = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify({ ...req, to: { x: 50, z: 50, level: 0 }, priority: 'low' }) }).then(r => r.json());
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        const pLow2 = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify({ ...req, to: { x: 51, z: 51, level: 0 }, priority: 'low' }) }).then(r => r.json());
        const pLive = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify({ ...req, to: { x: 60, z: 60, level: 0 } }) }).then(r => r.json());
        while (s.pool.queueDepth() < 2) await Bun.sleep(5);

        const health = await (await fetch(`${base}/health`)).json() as Record<string, any>;
        expect(health.liveInFlight).toBe(1);
        expect(health.liveQueueDepth).toBe(1);
        expect(health.lowQueueDepth).toBe(1);

        const w0 = FakeWorker.made[0]!;
        w0.reply(w0.requests[0].id, { plan: { cost: 1, legs: [] } });
        await pLow1;
        while (w0.requests.length < 2) await Bun.sleep(5);
        expect(w0.requests[1].to.x).toBe(60);
        w0.reply(w0.requests[1].id, { plan: { cost: 2, legs: [] } });
        await pLive;
        while (w0.requests.length < 3) await Bun.sleep(5);
        expect(w0.requests[2].to.x).toBe(51);
        w0.reply(w0.requests[2].id, { plan: { cost: 3, legs: [] } });
        await pLow2;
    } finally {
        s.stop('test');
        rmSync(dir, { recursive: true, force: true });
    }
});

test('routeServiceEnv strips FLEET_VAULT_KEY, FLEET_SEED, and token/secret/key vars while keeping non-secret runtime vars', () => {
    const out = routeServiceEnv({
        PATH: '/bin',
        FLEET_VAULT_KEY: 'secret-vault-key',
        FLEET_SEED: 'seed-phrase',
        GITHUB_TOKEN: 'tok',
        BOT_API_SECRET: 'sec',
        CUSTOM_ACCESS_KEY: 'k',
        WORKER_ENTRY: 'scripts/foo.ts',
        TICKS: '100',
    });
    expect(out.FLEET_VAULT_KEY).toBeUndefined();
    expect(out.FLEET_SEED).toBeUndefined();
    expect(out.GITHUB_TOKEN).toBeUndefined();
    expect(out.BOT_API_SECRET).toBeUndefined();
    expect(out.CUSTOM_ACCESS_KEY).toBeUndefined();
    expect(out.WORKER_ENTRY).toBe('scripts/foo.ts');
    expect(out.TICKS).toBe('100');
});

test('the service child gets no secret of the .env in its folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'route-service-env-')), src = join(root, 'packages', 'core', 'src'), seen = join(root, 'seen.json');
    try {
        mkdirSync(src, { recursive: true });
        writeFileSync(join(root, '.env'), 'FLEET_VAULT_KEY=dummy-key\nCLAUDE_ROUTINE_TOKEN=dummy-token\n');
        // The child leaves the folder first: Windows does not delete the working folder of a running program.
        writeFileSync(join(src, 'route-service.ts'), `process.chdir(${JSON.stringify(tmpdir())}); require('node:fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify({
            args: process.argv.slice(2), secrets: ['FLEET_VAULT_KEY', 'CLAUDE_ROUTINE_TOKEN'].filter(k => process.env[k]?.startsWith('dummy')) }));`);
        launchService(root);
        let text = '';
        for (let i = 0; i < 100 && !text; i++) { await Bun.sleep(50); if (existsSync(seen)) text = readFileSync(seen, 'utf8'); }
        expect(JSON.parse(text)).toEqual({ args: ['--launch'], secrets: [] });
    } finally { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
});

test('sessionWalker planAsync and dangerAsync delegate when plan or danger is overridden, without breaking detached calls', async () => {
    const { sessionWalker } = await import('../src/walk');
    const state = {
        tick: 1,
        player: { worldX: 3222, worldZ: 3218, level: 0, runEnergy: 10000 },
        skills: [],
        inventory: [],
        equipment: [],
        nearbyLocs: [],
        nearbyNpcs: [],
    };
    const sdk = { getState: () => state, temporaryDoorBlocks: { active: () => [] } };
    const deps = await sessionWalker({ sdk, onTick: () => () => {}, direct: async () => ({}) }, { noFareFloat: true });

    let customPlanCalls = 0;
    const customPlan = () => { customPlanCalls++; return [{ x: 3229, z: 3218 }]; };
    const detachedPlanAsync = deps.planAsync!;

    deps.plan = customPlan;
    expect(await deps.planAsync!(0, { x: 3222, z: 3218 }, { x: 3225, z: 3218 })).toEqual([{ x: 3229, z: 3218 }]);
    expect(customPlanCalls).toBe(1);

    const spreadDeps = { ...deps, plan: () => { customPlanCalls++; return [{ x: 3230, z: 3218 }]; } };
    expect(await spreadDeps.planAsync!(0, { x: 3222, z: 3218 }, { x: 3225, z: 3218 })).toEqual([{ x: 3230, z: 3218 }]);
    expect(customPlanCalls).toBe(2);

    // Detached reference calls the default local planner even though deps.plan was replaced.
    const detachedRes = await detachedPlanAsync(0, { x: 3222, z: 3218 }, { x: 3225, z: 3218 });
    expect(detachedRes.map(t => ({ x: t.x, z: t.z }))).toEqual([{ x: 3225, z: 3218 }]);
    expect(customPlanCalls).toBe(2);

    const customDangerSummary = { zone: 'custom', damage: 0, need: 0, needHeal: 0 };
    deps.danger = () => ({ verdict: 'eat', start: true, summary: customDangerSummary });
    expect(await deps.dangerAsync!(0, [{ x: 3222, z: 3218 }])).toEqual({ verdict: 'eat', start: true, summary: customDangerSummary });

    deps.danger = undefined;
    expect((await deps.dangerAsync!(0, [{ x: 3222, z: 3218 }])).verdict).toBe('clear');
});

test('routeWorkerIdleMs reads valid ROUTE_WORKER_IDLE_MS overrides and falls back to WORKER_IDLE_MS', async () => {
    const { WORKER_IDLE_MS, routeWorkerIdleMs } = await import('../src/route-query');
    expect(routeWorkerIdleMs({})).toBe(WORKER_IDLE_MS);
    expect(routeWorkerIdleMs({ ROUTE_WORKER_IDLE_MS: '600000' })).toBe(600_000);
    expect(routeWorkerIdleMs({ ROUTE_WORKER_IDLE_MS: '999' })).toBe(WORKER_IDLE_MS);
    expect(routeWorkerIdleMs({ ROUTE_WORKER_IDLE_MS: 'bogus' })).toBe(WORKER_IDLE_MS);
});

test('the service answers a repeated trip from its plan cache, and reports where a plan spent its time', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-')), file = join(dir, 'route-service.json');
    const s = serveRoutes({ workers: 1, file, makeWorker: make, planCache: true });
    const trip = { from: { x: 3253, z: 3420, level: 0 }, to: { x: 2946, z: 3368, level: 0 }, acct: { skills: {}, varps: {}, items: ['bones'], counts: { bones: 1 }, coins: 0 } };
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        const post = (body: object) => fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
        const first = post(trip);
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        const w = FakeWorker.made[0]!;
        const plan = { cost: 332, legs: [{ kind: 'walk', to: trip.to }] };
        const preparing = post({ priority: 'low', to: trip.to, from: trip.from, acct: { coins: 0, ...Object.fromEntries(Object.entries(trip.acct).reverse()) } });
        for (let i = 0; i < 100; i++) {
            const health = await (await fetch(`${base}/health`)).json() as { planJoins: number };
            if (health.planJoins === 1) break;
            await Bun.sleep(5);
        }
        w.reply(w.requests[0].id, { plan, timing: { worldMs: 0, searchMs: 8000 } });
        expect(await first).toMatchObject({ plan, timing: { worldMs: 0, searchMs: 8000 } });
        expect(w.requests.length).toBe(1);
        expect(await preparing).toMatchObject({ plan, timing: { worldMs: 0, searchMs: 8000, joined: true } });
        // The same trip with an item that no route reads: no new search.
        expect(await post({ ...trip, acct: { ...trip.acct, counts: { bones: 5 } } })).toEqual({ plan, timing: { cached: true } });
        expect(w.requests.length).toBe(1);
        // Another goal is a new search.
        const other = post({ ...trip, to: { x: 2947, z: 3368, level: 0 } });
        while (w.requests.length < 2) await Bun.sleep(5);
        w.reply(w.requests[1].id, { plan: null, reason: 'budget' });
        expect(await other).toEqual({ plan: null, reason: 'budget' });
        // A search over budget is not kept.
        const again = post({ ...trip, to: { x: 2947, z: 3368, level: 0 } });
        while (w.requests.length < 3) await Bun.sleep(5);
        w.reply(w.requests[2].id, { plan: null });
        expect(await again).toEqual({ plan: null });
        expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ planCacheHits: 1 });
    } finally {
        s.stop('test');
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a warm pool asks slot 0 to build its world before the first plan, and only slot 0', () => {
    FakeWorker.made = [];
    const pool = workerPool(3, make, { warmWorkers: 2 });
    pool.warm();
    expect(FakeWorker.made.map(w => w.requests)).toEqual([[{ kind: 'warm' }], []]);
    pool.stop();
    FakeWorker.made = [];
    const cold = workerPool(1, make);
    void cold.plan(req);
    expect(FakeWorker.made[0]!.requests.some(r => r.kind === 'warm')).toBe(false);
    cold.stop();
});

// Live IronKilt plan-60: a cost-4 plan went to an open slot that had never planned and waited 7973 ms for its world.
test('a warm pool builds one idle spare world ahead of demand, and no more', async () => {
    FakeWorker.made = [];
    const pool = workerPool(3, make, { warmWorkers: 3 });
    try {
        pool.warm();
        const kinds = () => FakeWorker.made.map(w => w.requests.map(r => r.kind ?? 'plan'));
        expect(kinds()).toEqual([['warm'], [], []]);
        // Slot 0 takes a prewarm plan: slot 1 builds its world now, before a live plan needs it.
        const low = pool.plan({ ...req, priority: 'low' });
        expect(kinds()).toEqual([['warm', 'plan'], ['warm'], []]);
        // The live plan goes to warm slot 1; slot 2 becomes the spare.
        const live = pool.plan(req);
        expect(kinds()).toEqual([['warm', 'plan'], ['warm', 'plan'], ['warm']]);
        const [w0, w1] = FakeWorker.made;
        w0!.reply(w0!.requests[1].id, { plan: null });
        w1!.reply(w1!.requests[1].id, { plan: null });
        await Promise.all([low, live]);
        // Idle warm workers exist: another plan warms nothing more.
        void pool.plan(req);
        expect(kinds().flat().filter(k => k === 'warm').length).toBe(3);
    } finally {
        pool.stop();
    }
    // A pool with no warm workers opens and builds workers only on demand.
    FakeWorker.made = [];
    const cold = workerPool(3, make);
    try {
        void cold.plan(req);
        void cold.plan(req);
        expect(FakeWorker.made.flatMap(w => w.requests).some(r => r.kind === 'warm')).toBe(false);
    } finally {
        cold.stop();
    }
});

test('a slow live plan logs ROUTE_PLAN_SLOW with its timing and the pool it met; a slow low plan does not', async () => {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-slow-')), file = join(dir, 'route-service.json');
    const slowDir = join(dir, 'slow');
    const s = serveRoutes({ workers: 1, queryWorkers: 1, file, makeWorker: make, slowPlanMs: 10, slowDir });
    const log = spyOn(console, 'log').mockImplementation(() => {});
    try {
        const base = `http://127.0.0.1:${s.info.port}`;
        const answer = async (body: object, n: number) => {
            const p = fetch(`${base}/plan`, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json());
            while ((FakeWorker.made[0]?.requests.length ?? 0) < n) await Bun.sleep(5);
            await Bun.sleep(20);
            FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[n - 1].id, { plan: { cost: 4, legs: [] }, timing: { worldMs: 0, searchMs: 20, legsMeasured: 7, measureMs: 15, labelBuilds: 1, labelMs: 3 } });
            return p;
        };
        await answer({ ...req, budgetMs: 45_000 }, 1);
        await answer({ ...req, to: { x: 3, z: 3, level: 0 }, priority: 'low' }, 2);
        const slow = log.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('ROUTE_PLAN_SLOW '));
        expect(slow.length).toBe(1);
        const row = JSON.parse(slow[0]!.slice('ROUTE_PLAN_SLOW '.length));
        expect(row).toMatchObject({ from: req.from, to: req.to, budgetMs: 45_000, liveAhead: 0, workersOpen: 0, lowQueued: 0, worldMs: 0, searchMs: 20, legsMeasured: 7, measureMs: 15, labelBuilds: 1, labelMs: 3 });
        expect(row.ms).toBeGreaterThanOrEqual(10);
        expect(typeof row.queueMs).toBe('number');
        // The slow live plan keeps its whole request for a practice replay; the low plan keeps none.
        expect(readdirSync(slowDir)).toEqual(['slow-0.json']);
        const kept = JSON.parse(readFileSync(join(slowDir, 'slow-0.json'), 'utf8'));
        expect(kept).toMatchObject({ from: req.from, to: req.to, searchMs: 20, request: { ...req, budgetMs: 45_000 } });
    } finally {
        log.mockRestore();
        s.stop('test');
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a slow plan answer sends spaces until the plan, and still reads as JSON', async () => {
    const res = planResponse(Bun.sleep(160).then(() => ({ plan: { cost: 3 } })), 20);
    const text = await res.text();
    expect(text).toMatch(/^ {2,}\{/);
    expect(JSON.parse(text)).toEqual({ plan: { cost: 3 } });
    expect(await planResponse(Promise.reject(Error('boom')), 20).json()).toEqual({ error: 'Error: boom' });
});

// Independent child-process probes and pure in-memory trip test: run concurrently after FakeWorker tests finish
// so main-thread path planning overlaps with isolated OS subprocesses without perturbing short main-thread timers.

// A probe process: planTripOffThread with a service that does not answer plans with the process's own worker, and
// a service that answers returns its plan without starting a worker.
test.concurrent('planTripOffThread plans by the service and falls back to its own worker when the service fails', async () => {
    const probe = `
  import assert from 'node:assert/strict';
  import {mock} from 'bun:test';
  import {resolve} from 'node:path';
  const workers=[];
  globalThis.Worker=class { constructor(){workers.push(this);this.requests=[];} ref(){} unref(){} postMessage(r){this.requests.push(r);queueMicrotask(()=>this.onmessage({data:{id:r.id,plan:{cost:1,legs:[],by:'worker'}}}));} terminate(){} };
  let port=0;
  const server=Bun.serve({hostname:'127.0.0.1',port:0,fetch:async req=>Response.json({plan:{cost:2,legs:[],by:'service',to:(await req.json()).to}})});
  mock.module(resolve('packages/core/src/route-service-client.ts'),()=>({
   checkoutRev:()=>'rev',readServiceInfo:()=>({pid:process.pid,port,rev:'rev',dataKey:'k',workers:1,started:0}),
   usableService:(i)=>i,pidAlive:()=>true,launchService:()=>{throw Error('no launch in a test');},
  }));
  mock.module(resolve('packages/core/src/pathcache.ts'),()=>({pathfindingDataKey:()=>'k'}));
  process.env.ROUTE_SERVICE='1';
  const {planTripOffThread,pendingRouteWork}=await import('./packages/core/src/route-plan');
  const tile={x:1,z:1,level:0};
  port=server.port;
  const viaService=planTripOffThread(tile,{x:5,z:5,level:0},{});
  assert.equal(pendingRouteWork(),1);
  assert.equal((await viaService).by,'service');
  assert.deepEqual((await viaService).to,{x:5,z:5,level:0});
  assert.equal(workers.length,0);
  assert.equal(pendingRouteWork(),0);
  server.stop(true);
  const fallback=await planTripOffThread(tile,{x:6,z:6,level:0},{});
  assert.equal(fallback.by,'worker');
  assert.equal(workers.length,1);
  process.exit(0);
 `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).toBe('');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
});

test.concurrent('remote sendFindPath, sessionWalker, interactionApproach and routeHarm use route-service without initializing local WASM', async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const seen = [];
        let policy;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async req => {
                const body = await req.json();
                seen.push(body.kind);
                if (body.kind === 'sdk-find-path') policy = body.policy;
                if (body.kind === 'sdk-find-path') return Response.json({ result: { success: true, waypoints: [{ x: body.to.x, z: body.to.z, level: 0 }], reachedDestination: true } });
                if (body.kind === 'walk-plan') return Response.json({ result: [{ x: body.to.x, z: body.to.z }] });
                if (body.kind === 'walk-danger') return Response.json({ result: { verdict: 'clear', start: false, summary: { zone: '-', damage: 0, need: 0, needHeal: 0, eatFirst: 0, floorLine: 0, tiles: 0, zones: [] } } });
                if (body.kind === 'approach') return Response.json({ result: { x: 3062, z: 3376, level: 0 } });
                if (body.kind === 'route-exposure') return Response.json({ result: { tiles: 0, damage: 0, maxHit: 0, burst: 0, zones: [] } });
                return new Response('bad', { status: 400 });
            },
        });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => { throw Error('no launch in test'); },
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({
            pathfindingDataKey: () => 'k',
            openDiagonalDoors: () => 0,
        }));
        process.env.ROUTE_SERVICE = '1';
        const rsmod = await import('./vendor/rs-sdk/server/vendor/rsmod-pathfinder');
        const { installRemoteSendFindPath, interactionApproach } = await import('./packages/core/src/world/pathfinding');
        const { sessionWalker, routeHarm, walkRoute } = await import('./packages/core/src/walk');
        const state = {
            player: { worldX: 3222, worldZ: 3218, level: 0, runEnergy: 100, runWeight: 0, hp: 10, maxHp: 10 },
            skills: [{ name: 'Hitpoints', level: 10 }],
            inventory: [],
            equipment: [],
            nearbyLocs: [{ id: 1733, x: 3059, z: 3376, level: 0 }],
            nearbyNpcs: [],
        };
        let localCalls = 0;
        const sdk = {
            getState: () => state,
            findPath: () => { localCalls++; return { success: true, waypoints: [{ x: 3224, z: 3218, level: 0 }], reachedDestination: true }; },
            async sendFindPath(x, z, m) { return this.findPath(x, z, m); },
            temporaryDoorBlocks: { active: () => [] },
        };
        installRemoteSendFindPath(sdk);
        const path = await sdk.sendFindPath(3240, 3225, 500);
        assert.equal(path.success, true);
        assert.equal(path.waypoints[0].x, 3240);
        assert.equal(localCalls, 0);

        // No goTo or sessionWalker has run on this fresh SDK. Even a short first leg must carry the actor's danger profile.
        let tick;
        const probeLeg = await walkRoute({
            sdk, tick: () => 0, onTick(cb) { tick = cb; return () => {}; },
            bot: { async walkTo(x, z) { await sdk.sendFindPath(x, z, 500); state.player.worldX = x; tick(); } },
        }, [{ kind: 'walk', to: { x: 3224, z: 3218, level: 0 } }], { maxRetriesPerLeg: 1 });
        assert.equal(probeLeg.ok, true);
        state.player.worldX = 3222;
        assert.equal(policy.profile.hp, 10);
        assert.equal(localCalls, 0);

        const deps = await sessionWalker({ sdk, onTick: () => () => {}, direct: async () => ({}) }, { noFareFloat: true });
        const corners = await deps.planAsync(0, { x: 3222, z: 3218 }, { x: 3235, z: 3220 });
        assert.deepEqual(corners, [{ x: 3235, z: 3220 }]);
        const danger = await deps.dangerAsync(0, [{ x: 2840, z: 3497 }]);
        assert.equal(danger.verdict, 'clear');

        const approach = await interactionApproach(sdk, { x: 3059, z: 3376, level: 0 }, { id: 1733, shape: 10, angle: 1, width: 2, height: 3, blockAccessFlags: 14 });
        assert.deepEqual(approach, { x: 3062, z: 3376, level: 0 });

        const harm = await routeHarm({ sdk, tick: () => 0, onTick: () => () => {}, bot: { walkTo: async () => ({}), interactLoc: async () => ({}) } },
            { x: 2809, z: 3436, level: 0 }, { x: 2895, z: 3445, level: 0 },
            { skills: { hitpoints: 10 }, varps: {}, items: [] },
            { cost: 50, legs: [{ kind: 'walk', to: { x: 2895, z: 3445, level: 0 } }] },
            async () => null);
        assert.equal(harm.action, 'clear');
        assert.deepEqual(seen, ['sdk-find-path', 'sdk-find-path', 'walk-plan', 'walk-danger', 'approach', 'route-exposure']);
        assert.equal(rsmod.__wasm, undefined, 'remote queries must never initialize local rsmod WASM');

        // Fallback when service goes down: ROUTE_SERVICE=1 must fall back to off-thread route-worker.ts, never sync local WASM.
        const workers = [];
        globalThis.Worker = class {
            constructor() { workers.push(this); this.requests = []; }
            ref() {} unref() {} terminate() {}
            postMessage(r) {
                this.requests.push(r);
                let result = null;
                if (r.kind === 'sdk-find-path') result = { success: true, waypoints: [{ x: r.to.x, z: r.to.z, level: 0 }], reachedDestination: true };
                else if (r.kind === 'walk-plan') result = [{ x: r.to.x, z: r.to.z }];
                else if (r.kind === 'walk-danger') result = { verdict: 'clear', start: false, summary: { zone: '-', damage: 0, need: 0, needHeal: 0, eatFirst: 0, floorLine: 0, tiles: 0, zones: [] } };
                else if (r.kind === 'approach') result = { x: 3062, z: 3376, level: 0 };
                else if (r.kind === 'route-exposure') result = { tiles: 0, damage: 0, maxHit: 0, burst: 0, zones: [] };
                queueMicrotask(() => this.onmessage({ data: { id: r.id, result } }));
            }
        };
        server.stop(true);
        const fallback = await sdk.sendFindPath(3224, 3218, 500);
        assert.equal(localCalls, 0, 'serviceWanted fallback must never invoke synchronous local findPath');
        assert.equal(fallback.waypoints[0].x, 3224);
        assert.deepEqual(await deps.planAsync(0, { x: 3222, z: 3218 }, { x: 3236, z: 3221 }), [{ x: 3236, z: 3221 }]);
        assert.equal((await deps.dangerAsync(0, [{ x: 2840, z: 3497 }])).verdict, 'clear');
        assert.deepEqual(await interactionApproach(sdk, { x: 3059, z: 3376, level: 0 }, { id: 1733, shape: 10, angle: 1, width: 2, height: 3, blockAccessFlags: 14 }), { x: 3062, z: 3376, level: 0 });
        assert.equal((await routeHarm({ sdk, tick: () => 0, onTick: () => () => {}, bot: { walkTo: async () => ({}), interactLoc: async () => ({}) } },
            { x: 2809, z: 3436, level: 0 }, { x: 2895, z: 3445, level: 0 },
            { skills: { hitpoints: 10 }, varps: {}, items: [] },
            { cost: 50, legs: [{ kind: 'walk', to: { x: 2895, z: 3445, level: 0 } }] },
            async () => null)).action, 'clear');
        assert.equal(workers.length, 1);
        assert.deepEqual(workers[0].requests.map(r => r.kind), ['sdk-find-path', 'walk-plan', 'walk-danger', 'approach', 'route-exposure']);
        assert.equal(rsmod.__wasm, undefined, 'off-thread fallback must never initialize local rsmod WASM on main thread');
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], {
        cwd: resolve(import.meta.dir, '../../..'),
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    const deadline = setTimeout(() => child.kill(), 30_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).toBe('');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
}, 35_000);

test.concurrent('single /query timeout does not trip service circuit breaker, and hosted pools never spawn local WASM workers', async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let workerStarts = 0;
        globalThis.Worker = class { constructor() { workerStarts++; } };
        let calls = 0;
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async () => {
                const n = ++calls;
                if (n === 1) await Bun.sleep(200);
                return Response.json({ result: [{ x: 3240, z: 3225 }] });
            },
        });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => { throw Error('no launch'); },
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        process.env.ROUTE_SERVICE = '1';
        process.env.RS_HOST_POOL = '1';
        process.env.ROUTE_SERVICE_WAIT_MS = '0';
        const { queryRouteService, queryRouteOffThread, SERVICE_RETRY_MS, isHostedPool } = await import('./packages/core/src/route-query');
        const { planTripOffThread } = await import('./packages/core/src/route-plan');
        assert.equal(isHostedPool(), true);
        assert.ok(SERVICE_RETRY_MS >= 3000 && SERVICE_RETRY_MS <= 5000);
        const body = { kind: 'walk-plan', level: 0, from: { x: 3222, z: 3218 }, to: { x: 3240, z: 3225 }, blocks: [], acct: {}, profile: {} };
        const timedOut = await queryRouteService(body, { timeoutMs: 50 });
        assert.equal(timedOut, undefined);
        // Service is still healthy for the very next query (circuit breaker did NOT trip on timeout).
        const ok = await queryRouteService(body, { timeoutMs: 1000 });
        assert.deepEqual(ok, [{ x: 3240, z: 3225 }]);
        assert.equal(calls, 2);

        // When route-service actually stops, hosted pools refuse to spawn a local WASM worker.
        server.stop(true);
        const planResult = await planTripOffThread({ x: 3222, z: 3218, level: 0 }, { x: 3240, z: 3225, level: 0 }, {});
        assert.equal(planResult, null);
        await assert.rejects(queryRouteOffThread(body, { timeoutMs: 500 }), /route-service unavailable/);
        assert.equal(workerStarts, 0);
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).toContain('ROUTE_SERVICE_POOL_NO_LOCAL_WASM');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
});

test.concurrent('sync sdk.findPath logs SYNC_WASM_PATHFINDING_IN_POOL warning with stack when triggered in a hosted pool', async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const warns = [];
        console.warn = (...a) => warns.push(a.join(' '));
        let inits = 0;
        mock.module(resolve('vendor/rs-sdk/sdk/pathfinding.ts'), () => ({
            initPathfinding: () => { inits++; },
            findLongPath: () => [{ x: 3224, z: 3218, level: 0 }],
            getDoorAt: () => null,
        }));
        mock.module(resolve('vendor/rs-sdk/server/vendor/rsmod-pathfinder'), () => ({
            CollisionType: { NORMAL: 0 },
            canTravel: () => true,
            isFlagged: () => false,
            changeWall: () => {},
            changeLoc: () => {},
            changeFloor: () => {},
        }));
        process.env.RS_HOST_POOL = '1';
        process.env.ROUTE_SERVICE = '1';
        const { installDoorPolicy } = await import('./packages/core/src/world/pathfinding');
        const sdk = {
            getState: () => ({ player: { worldX: 3222, worldZ: 3218, level: 0, hp: 99, maxHp: 99 }, skills: [{ name: 'Hitpoints', level: 99 }], inventory: [], equipment: [], nearbyNpcs: [] }),
            findPath: () => ({ success: true, waypoints: [{ x: 3224, z: 3218, level: 0 }], reachedDestination: true }),
            sendFindPath: async () => ({ success: true, waypoints: [], reachedDestination: true }),
        };
        await installDoorPolicy(sdk);
        sdk.findPath(3224, 3218);
        assert.equal(inits, 1);
        assert.ok(warns.some(w => w.includes('SYNC_WASM_PATHFINDING_IN_POOL') && w.includes('sdk.findPath')), 'expected pool sync WASM warning, got: ' + JSON.stringify(warns));
        process.exit(0);
    `;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
        expect(stderr).toBe('');
        expect(code).toBe(0);
    } finally { clearTimeout(deadline); }
});

test.concurrent('Ikov cellar 2628,9859 -> Ardougne bank 2619,3332 with bank stock plans fast without 45s budget stall', async () => {
    const { createHash } = await import('node:crypto');
    const { loadPathfinding } = await import('../src/pathcache');
    const { createWorld, rsPathLength } = await import('../src/world');
    const { planTrip } = await import('../src/trip');
    await loadPathfinding();
    const mem = new Map<string, number | null>();
    const pathLength = await rsPathLength({
        legs: {
            has: k => mem.has(k),
            get: k => mem.get(k),
            set: (k, v) => { mem.set(k, v); },
            save: () => {},
            close: () => {},
            hash: v => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 12),
        },
    });
    const world = createWorld({ pathLength });
    const started = performance.now();
    const plan = planTrip(
        world,
        { x: 2628, z: 9859, level: 0 },
        { x: 2619, z: 3332, level: 0 },
        { skills: { hitpoints: 80, attack: 70, strength: 70, defence: 70 }, varps: {}, items: ['ikov_shinykey'], counts: { ikov_shinykey: 1 }, coins: 0 },
        { coins: 50000, items: {} },
        undefined,
        undefined,
        { deadline: started + 20_000 },
    );
    const elapsedMs = performance.now() - started;
    expect(plan).not.toBeNull();
    expect(plan!.cost).toBe(283);
    expect(plan!.bank).toBeUndefined();
    expect(elapsedMs).toBeLessThan(15_000);
}, 30_000);
