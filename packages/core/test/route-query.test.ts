import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import {
    hasLiveUsableRouteService,
    markRouteServiceFailed,
    offThreadRouteWanted,
    resetRouteServiceState,
    serviceWanted,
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
