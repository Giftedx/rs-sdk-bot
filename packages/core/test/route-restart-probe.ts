import { expect } from 'bun:test';
import { resolve } from 'node:path';

// A live plan (2 s live wait) across a route service restart. With killMs a number, service A (its own process) takes
// the request and the probe kills A killMs later; with killMs null no service is named at the start. Then no service
// is named for gapMs (the restart), and then service B. With gapMs null, B never comes.
export async function runRestartProbe(killMs: number | null, gapMs: number | null, restartWaitMs: number) {
    const probe = `
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const killMs = ${JSON.stringify(killMs)}, gapMs = ${JSON.stringify(gapMs)};
        const lines = [];
        let a = null;
        let aPort = 0;
        if (killMs !== null) {
            a = Bun.spawn([process.execPath, '-e', "const s = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async () => { console.log('GOT'); await new Promise(() => {}); } }); console.log('PORT ' + s.port);"],
                { stdout: 'pipe', stderr: 'ignore', windowsHide: true });
            (async () => {
                const dec = new TextDecoder();
                let buf = '';
                for await (const chunk of a.stdout) {
                    buf += dec.decode(chunk);
                    let i;
                    while ((i = buf.indexOf('\\n')) >= 0) { lines.push(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
                }
            })();
            while (!lines.some(l => l.startsWith('PORT '))) await Bun.sleep(10);
            aPort = Number(lines.find(l => l.startsWith('PORT ')).slice(5));
        }
        const b = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ plan: { cost: 41, legs: [] } }) });
        let record = killMs === null ? null : { pid: a.pid, port: aPort, rev: 'rev', dataKey: 'k', workers: 1, started: 1 };
        let killedAt = 0;
        const nameB = () => { if (gapMs !== null) setTimeout(() => { record = { pid: process.pid, port: b.port, rev: 'rev', dataKey: 'k', workers: 1, started: 2 }; }, gapMs); };
        if (killMs === null) nameB();
        else (async () => {
            while (!lines.includes('GOT')) await Bun.sleep(5);
            await Bun.sleep(killMs);
            a.kill();
            killedAt = performance.now();
            record = null;
            nameB();
        })();
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            routeServiceRevAsync: async () => 'rev',
            readServiceInfo: () => record,
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => {},
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        const logs = [];
        const log = console.log;
        console.log = (...x) => { logs.push(x.join(' ')); };
        const { planTripOffThreadOutcome } = await import('./packages/core/src/route-plan');
        const start = performance.now();
        const out = await planTripOffThreadOutcome({ x: 3200, z: 3200, level: 0 }, { x: 3210, z: 3200, level: 0 }, { skills: {} });
        const ms = Math.round(performance.now() - start);
        console.log = log;
        a?.kill();
        b.stop(true);
        log(JSON.stringify({ out, ms, killedMs: Math.round(killedAt - start), logs: logs.filter(l => /^(WALK_PLAN_|ROUTE_SERVICE_SKIP)/.test(l)).map(l => l.split(' ')[0]) }));
        process.exit(0);
    `;
    const env: Record<string, string | undefined> = {
        ...process.env, IRONMAN_LIVE_STAGE: '1', ROUTE_SERVICE: '1', RS_HOST_POOL: '1', ROUTE_SERVICE_WAIT_MS: '20000',
        ROUTE_RESTART_WAIT_MS: String(restartWaitMs), ROUTE_PLAN_DELAY_MS: '0',
    };
    delete env.NODE_ENV;
    delete env.BUN_ENV;
    const child = Bun.spawn([process.execPath, '-e', probe], { cwd: resolve(import.meta.dir, '../../..'), env, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => child.kill(), 10_000);
    try {
        const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        expect({ code, stderr: stderr.split('\n').filter(l => l && !l.startsWith('ROUTE_SERVICE_POOL_NO_LOCAL_WASM')) }).toEqual({ code: 0, stderr: [] });
        return JSON.parse(stdout.trim().split('\n').pop()!) as { out: unknown; ms: number; killedMs: number; logs: string[] };
    } finally {
        clearTimeout(deadline);
    }
}
