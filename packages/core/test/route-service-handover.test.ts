import { expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { serveRoutes } from '../src/route-service';
import { runRestartProbe } from './route-restart-probe';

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
const trip = { from: { x: 3253, z: 3420, level: 0 }, to: { x: 2946, z: 3368, level: 0 }, acct: { skills: {}, varps: {}, items: [], counts: {}, coins: 0 } };
const plan = { cost: 332, legs: [{ kind: 'walk', to: trip.to }] };

async function handover(t: { takeover: boolean; drainMs?: number; answer: boolean }) {
    FakeWorker.made = [];
    const dir = mkdtempSync(join(tmpdir(), 'route-service-handover-')), file = join(dir, 'route-service.json');
    const log = spyOn(console, 'log').mockImplementation(() => {});
    let launches = 0, stoppedAt = 0, rev = '';
    const s = serveRoutes({ workers: 1, file, makeWorker: make, idleMs: 40, drainMs: t.drainMs, currentRev: () => rev, launchNext: () => launches++, onStop: () => { stoppedAt = performance.now(); } });
    rev = s.info.rev;
    try {
        const asked = fetch(`http://127.0.0.1:${s.info.port}/plan`, { method: 'POST', body: JSON.stringify(trip) }).then(r => r.json(), e => ({ error: String(e) }));
        while (!FakeWorker.made[0]?.requests.length) await Bun.sleep(5);
        // The hand-over: another service writes the record, or the route code changes.
        if (t.takeover) writeFileSync(file, JSON.stringify({ ...s.info, pid: s.info.pid + 1 }));
        else rev = 'new route code';
        const drainLine = () => log.mock.calls.map(c => String(c[0])).find(l => l.startsWith('ROUTE_SERVICE_DRAIN {'));
        for (let i = 0; i < 300 && !drainLine(); i++) await Bun.sleep(10);
        await Bun.sleep(150);
        const stoppedBeforeAnswer = stoppedAt > 0;
        const answeredAt = performance.now();
        if (t.answer) FakeWorker.made[0]!.reply(FakeWorker.made[0]!.requests[0].id, { plan });
        const answer = await asked;
        for (let i = 0; i < 300 && !stoppedAt; i++) await Bun.sleep(10);
        const stopLine = log.mock.calls.map(c => String(c[0])).find(l => l.startsWith('ROUTE_SERVICE_STOP '));
        return { answer, launches, stoppedBeforeAnswer, stopAfterAnswerMs: stoppedAt - answeredAt, drain: JSON.parse(drainLine()!.slice('ROUTE_SERVICE_DRAIN '.length)), stop: JSON.parse(stopLine!.slice('ROUTE_SERVICE_STOP '.length)).why };
    } finally {
        s.stop('test');
        log.mockRestore();
        rmSync(dir, { recursive: true, force: true });
    }
}

test('a service whose record another service took answers its plan in flight, then stops', async () => {
    const r = await handover({ takeover: true, answer: true });
    expect(r.stoppedBeforeAnswer).toBe(false);
    expect(r.answer).toMatchObject({ plan });
    expect(r.drain).toMatchObject({ why: 'another service owns the record', inFlight: 1, launch: false });
    expect(r.stop).toBe('another service owns the record');
    expect(r.stopAfterAnswerMs).toBeLessThan(500);
    expect(r.launches).toBe(0);
});

test('a service whose route code changed starts the new service, answers its plan in flight, then stops', async () => {
    const r = await handover({ takeover: false, answer: true });
    expect(r.stoppedBeforeAnswer).toBe(false);
    expect(r.answer).toMatchObject({ plan });
    expect(r.drain).toMatchObject({ why: 'route worker compatibility revision changed', inFlight: 1, launch: true });
    expect(r.stop).toBe('route worker compatibility revision changed');
    expect(r.launches).toBe(1);
});

test('a draining service stops after drainMs even when a plan never comes back', async () => {
    const r = await handover({ takeover: true, drainMs: 100, answer: false });
    expect(r.stoppedBeforeAnswer).toBe(true);
    expect(r.stop).toBe('another service owns the record');
});

// A client that finds a live service of older route code starts the new service at once instead of waiting for the old
// one's 30 s poll. The launcher here writes the new service's record.
test('a client that finds a live service of older route code starts the new one and uses it', async () => {
    const probe = `
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let launches = 0;
        let record = { pid: process.pid, port: 1, rev: 'old-code', dataKey: 'k', workers: 1, started: 1 };
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'new-code',
            routeServiceRevAsync: async () => 'new-code',
            clearCheckoutRevMemo: () => {},
            readServiceInfo: () => record,
            usableService: (i, rev, key) => (i && i.rev === rev && i.dataKey === key ? i : null),
            pidAlive: () => true,
            launchService: () => { launches++; setTimeout(() => { record = { ...record, port: 2, rev: 'new-code', started: 2 }; }, 150); },
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        const logs = [];
        const log = console.log;
        console.log = (...x) => { logs.push(x.join(' ')); };
        const { discoverRouteService } = await import('./packages/core/src/route-query');
        const found = await discoverRouteService({ launch: true });
        const noLaunch = await discoverRouteService({ launch: false });
        console.log = log;
        log(JSON.stringify({ found: found && found.port, launches, again: noLaunch && noLaunch.port, handover: logs.filter(l => l.startsWith('ROUTE_SERVICE_HANDOVER ')).map(l => JSON.parse(l.slice(23))) }));
        process.exit(0);
    `;
    const env: Record<string, string | undefined> = { ...process.env, ROUTE_SERVICE: '1' };
    delete env.NODE_ENV;
    delete env.BUN_ENV;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), env, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        expect({ code, stderr: stderr.trim() }).toEqual({ code: 0, stderr: '' });
        expect(JSON.parse(stdout.trim().split('\n').pop()!)).toEqual({
            found: 2, launches: 1, again: 2, handover: [{ from: { pid: expect.any(Number), rev: 'old-code' }, rev: 'new-code' }],
        });
    } finally {
        clearTimeout(deadline);
    }
});

test('a live plan whose route service does not come back times out after the live wait and the restart wait', async () => {
    const r = await runRestartProbe(0, null, 300);
    expect(r.out).toEqual({ status: 'timeout', plan: null });
    expect(r.ms).toBeGreaterThanOrEqual(2_250);
    expect(r.ms).toBeLessThan(4_000);
    expect(r.logs).toEqual(['ROUTE_SERVICE_SKIP', 'WALK_PLAN_RESTART_WAIT', 'WALK_PLAN_SLOW']);
});
