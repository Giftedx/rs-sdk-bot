import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import {
    hasLiveUsableRouteService,
    markRouteServiceFailed,
    offThreadRouteWanted,
    onRouteWorkDone,
    resetRouteServiceState,
    serviceWanted,
    trackRemoteRouteWork,
} from '../src/route-query';
import type { ServiceInfo } from '../src/route-service-client';

const sampleInfo: ServiceInfo = {
    pid: process.pid,
    port: 49152,
    rev: 'rev-1',
    dataKey: 'key-1',
    workers: 2,
    started: 1,
};

test('offThreadRouteWanted and serviceWanted auto-use a live healthy route-service outside test/sim/opt-out modes', () => {
    resetRouteServiceState();
    const deps = {
        serviceFile: '/tmp/route-service.json',
        exists: () => true,
        readInfo: () => sampleInfo,
        rev: () => 'rev-1',
        dataKey: () => 'key-1',
        usable: (info: ServiceInfo | null, rev: string, key: string) =>
            info && info.rev === rev && info.dataKey === key ? info : null,
        now: () => 10_000,
    };

    // Standalone CLI env (explicitly clear inherited test env) uses the usable service.
    const cliEnv = { NODE_ENV: undefined, BUN_ENV: undefined };
    expect(hasLiveUsableRouteService(cliEnv, deps)).toBe(true);
    expect(serviceWanted(cliEnv, deps)).toBe(true);
    expect(offThreadRouteWanted(cliEnv, deps)).toBe(true);

    // Explicit opt-outs and local test/sim modes never auto-attach.
    expect(offThreadRouteWanted({ ...cliEnv, ROUTE_SERVICE: '0' }, deps)).toBe(false);
    expect(offThreadRouteWanted({ ...cliEnv, SIM_LOCKSTEP: '1' }, deps)).toBe(false);
    expect(offThreadRouteWanted({ ...cliEnv, SIM_DET: '1' }, deps)).toBe(false);
    expect(offThreadRouteWanted({ ...cliEnv, SIM_STAT_FILE: '/tmp/sim.json' }, deps)).toBe(false);
    expect(offThreadRouteWanted({ ...cliEnv, NODE_ENV: 'test' }, deps)).toBe(false);
    expect(offThreadRouteWanted({ ...cliEnv, BUN_ENV: 'test' }, deps)).toBe(false);
    expect(offThreadRouteWanted({}, deps)).toBe(false);

    // Unusable or missing service info falls back to local.
    expect(offThreadRouteWanted(cliEnv, { ...deps, exists: () => false })).toBe(false);
    expect(offThreadRouteWanted(cliEnv, { ...deps, rev: () => 'other-rev' })).toBe(false);
    expect(offThreadRouteWanted(cliEnv, { ...deps, readInfo: () => null })).toBe(false);

    // Circuit-broken service does not auto-attach until cooldown expires.
    markRouteServiceFailed(sampleInfo);
    expect(hasLiveUsableRouteService(cliEnv, { ...deps, now: () => 1_000 })).toBe(false);
    resetRouteServiceState();
    expect(hasLiveUsableRouteService(cliEnv, { ...deps, now: () => 10_000 })).toBe(true);
});

test('standalone CLI queryRouteOffThread auto-uses live route-service without local Worker init', async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
        import { tmpdir } from 'node:os';
        import { join, resolve } from 'node:path';

        let workerStarts = 0;
        globalThis.Worker = class { constructor() { workerStarts++; } };
        const dir = mkdtempSync(join(tmpdir(), 'route-query-cli-'));
        const file = join(dir, 'route-service.json');
        const server = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch: async req => {
                const body = await req.json();
                return Response.json({ result: [{ x: body.to.x, z: body.to.z }] });
            },
        });
        try {
            const info = { pid: process.pid, port: server.port, rev: 'rev-cli', dataKey: 'key-cli', workers: 1, started: 1 };
            writeFileSync(file, JSON.stringify(info));
            mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
                SERVICE_FILE: file,
                checkoutRev: () => 'rev-cli',
                routeServiceRev: () => 'rev-cli',
                routeServiceRevAsync: async () => 'rev-cli',
                readServiceInfo: (p = file) => {
                    try { return JSON.parse(require('node:fs').readFileSync(p, 'utf8')); } catch { return null; }
                },
                usableService: (i, rev, key) => (i && i.rev === rev && i.dataKey === key ? i : null),
                pidAlive: () => true,
                launchService: () => { throw Error('standalone auto-use must not launch'); },
            }));
            mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'key-cli' }));

            const { offThreadRouteWanted, queryRouteOffThread } = await import('./packages/core/src/route-query');
            assert.equal(offThreadRouteWanted(), true);
            const res = await queryRouteOffThread({
                kind: 'walk-plan',
                level: 0,
                from: { x: 3222, z: 3218 },
                to: { x: 3225, z: 3220 },
                blocks: [],
                acct: {},
                profile: {},
            });
            assert.deepEqual(res, [{ x: 3225, z: 3220 }]);
            assert.equal(workerStarts, 0);
        } finally {
            server.stop(true);
            rmSync(dir, { recursive: true, force: true });
        }
    `;
    const env = { ...process.env };
    delete env.NODE_ENV;
    delete env.BUN_ENV;
    delete env.ROUTE_SERVICE;
    delete env.SWARM_LEASE_HOLDER;
    delete env.SIM_LOCKSTEP;
    delete env.SIM_DET;
    delete env.SIM_STAT_FILE;
    const child = Bun.spawn([process.execPath, '-e', probe], {
        cwd: resolve(import.meta.dir, '../../..'),
        env,
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
        ]);
        expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: '', stderr: '' });
    } finally {
        clearTimeout(deadline);
    }
});

// A hosted pool whose route-service answers 503 (the old service of a reload) and then names a new service (mode
// "restart"), or stays down (mode "down"), within ROUTE_SERVICE_WAIT_MS.
async function runHostedPoolProbe(mode: 'restart' | 'down', waitMs: number) {
    const probe = `
        import { mock } from 'bun:test';
        import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
        import { tmpdir } from 'node:os';
        import { join, resolve } from 'node:path';

        let workerStarts = 0, launches = 0;
        globalThis.Worker = class { constructor() { workerStarts++; } };
        const dir = mkdtempSync(join(tmpdir(), 'route-query-pool-'));
        const file = join(dir, 'route-service.json');
        const record = (port, started) => writeFileSync(file, JSON.stringify({ pid: process.pid, port, rev: 'rev-pool', dataKey: 'key-pool', workers: 1, started }));
        const up = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async req => {
            const body = await req.json();
            return Response.json({ result: [{ x: body.to.x, z: body.to.z }] });
        } });
        let restartQueued = false;
        const old = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => {
            if (${JSON.stringify(mode)} === 'restart' && !restartQueued) {
                restartQueued = true;
                setTimeout(() => record(up.port, 2), 200);
            }
            return new Response('stopping', { status: 503 });
        } });
        const logs = [];
        const log = console.log;
        console.log = (...a) => { logs.push(a.join(' ')); };
        const started = performance.now();
        let answer = null, error = null;
        try {
            record(old.port, 1);
            mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
                SERVICE_FILE: file,
                checkoutRev: () => 'rev-pool',
                routeServiceRev: () => 'rev-pool',
                routeServiceRevAsync: async () => 'rev-pool',
                readServiceInfo: (p = file) => {
                    try { return JSON.parse(require('node:fs').readFileSync(p, 'utf8')); } catch { return null; }
                },
                usableService: (i, rev, key) => (i && i.rev === rev && i.dataKey === key ? i : null),
                pidAlive: () => true,
                launchService: () => { launches++; },
            }));
            mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'key-pool' }));
            const { queryRouteOffThread } = await import('./packages/core/src/route-query');
            try {
                answer = await queryRouteOffThread({ kind: 'walk-plan', level: 0, from: { x: 3212, z: 3424 }, to: { x: 3202, z: 3434 }, blocks: [], acct: {}, profile: {} });
            } catch (e) { error = String(e?.message ?? e); }
        } finally {
            console.log = log;
            up.stop(true);
            old.stop(true);
            rmSync(dir, { recursive: true, force: true });
        }
        const wait = logs.find(l => l.startsWith('ROUTE_SERVICE_WAIT '));
        log(JSON.stringify({ answer, error, ms: Math.round(performance.now() - started), workerStarts, wait: wait ? JSON.parse(wait.slice('ROUTE_SERVICE_WAIT '.length)) : null }));
    `;
    const env: Record<string, string | undefined> = { ...process.env, RS_HOST_POOL: '1', ROUTE_SERVICE: '1', ROUTE_SERVICE_WAIT_MS: String(waitMs) };
    delete env.NODE_ENV;
    delete env.BUN_ENV;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), env, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        expect({ code, stderr: stderr.split('\n').filter(l => l && !l.startsWith('ROUTE_SERVICE_POOL_NO_LOCAL_WASM')) }).toEqual({ code: 0, stderr: [] });
        return JSON.parse(stdout.trim().split('\n').pop()!) as {
            answer: unknown; error: string | null; ms: number; workerStarts: number; wait: { op: string; waitedMs: number; ok: boolean } | null;
        };
    } finally {
        clearTimeout(deadline);
    }
}

test('a hosted pool waits for a restarted route-service inside the wait window and gets the answer', async () => {
    const r = await runHostedPoolProbe('restart', 5_000);
    expect(r.error).toBeNull();
    expect(r.answer).toEqual([{ x: 3202, z: 3434 }]);
    expect(r.workerStarts).toBe(0);
    expect(r.wait?.op).toBe('walk-plan');
    expect(r.wait?.ok).toBe(true);
    // The 4 s cooldown of the failed service does not hold the new one.
    expect(r.ms).toBeLessThan(3_000);
});

test('a hosted pool whose route-service stays down still throws after the wait window', async () => {
    const r = await runHostedPoolProbe('down', 1_500);
    expect(r.answer).toBeNull();
    expect(r.error).toContain('route-service unavailable for walk-plan in hosted pool');
    expect(r.workerStarts).toBe(0);
    expect(r.wait?.ok).toBe(false);
    expect(r.wait!.waitedMs).toBeGreaterThanOrEqual(1_400);
    expect(r.ms).toBeLessThan(4_000);
});

test('onRouteWorkDone fires only when all tracked route work completes and unsubscribes cleanly', async () => {
    let calls = 0;
    const off = onRouteWorkDone(() => { calls++; });
    let resolveA!: () => void, resolveB!: () => void;
    const a = trackRemoteRouteWork(() => new Promise<void>(r => { resolveA = r; }));
    const b = trackRemoteRouteWork(() => new Promise<void>(r => { resolveB = r; }));
    resolveA();
    await a;
    expect(calls).toBe(0);
    resolveB();
    await b;
    expect(calls).toBe(1);
    // Rejecting route work still notifies listeners.
    await expect(trackRemoteRouteWork(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(calls).toBe(2);
    off();
    await trackRemoteRouteWork(async () => {});
    expect(calls).toBe(2);
});

test('discoverRouteService memoizes a healthy service within TTL and invalidates on markRouteServiceFailed/resetRouteServiceState', async () => {
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let reads = 0;
        let port = 50001;
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev-memo',
            routeServiceRevAsync: async () => 'rev-memo',
            readServiceInfo: () => { reads++; return { pid: process.pid, port, rev: 'rev-memo', dataKey: 'key-memo', workers: 1, started: port }; },
            usableService: (i, rev, key) => (i && i.rev === rev && i.dataKey === key ? i : null),
            pidAlive: () => true,
            launchService: () => { throw Error('must not launch'); },
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'key-memo' }));
        const { discoverRouteService, markRouteServiceFailed, resetRouteServiceState } = await import('./packages/core/src/route-query');
        const first = await discoverRouteService({ launch: false });
        const second = await discoverRouteService({ launch: false });
        const third = await discoverRouteService({ launch: false });
        assert.equal(first?.port, 50001);
        assert.equal(second?.port, 50001);
        assert.equal(third?.port, 50001);
        assert.equal(reads, 1);
        // markRouteServiceFailed clears memo immediately and adopts restarted port.
        port = 50002;
        markRouteServiceFailed(first);
        const fourth = await discoverRouteService({ launch: false });
        assert.equal(fourth?.port, 50002);
        assert.ok(reads >= 2);
        // resetRouteServiceState clears memo immediately.
        const readsBeforeReset = reads;
        port = 50003;
        resetRouteServiceState();
        const fifth = await discoverRouteService({ launch: false });
        assert.equal(fifth?.port, 50003);
        assert.ok(reads > readsBeforeReset);
        process.exit(0);
    `;
    const env: Record<string, string | undefined> = { ...process.env, ROUTE_SERVICE: '1' };
    delete env.NODE_ENV;
    delete env.BUN_ENV;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), env, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: '', stderr: '' });
    } finally {
        clearTimeout(deadline);
    }
});
