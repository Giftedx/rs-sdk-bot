import { expect, test } from 'bun:test';

// goTo in a live Ironman stage to a goal with no ground path to fall back on (another floor): a plan that does not come
// in the live wait is waited for, at most the search budget, instead of failing the step. The route-plan module is
// mocked in a child process (as in early-walk-goto.test.ts). The first plan call times out; the second answers with
// `second` (a plan that walks to the goal, or a timeout). Goals: one floor up, or underground 100 tiles away.
const UP = { from: { x: 3200, z: 3200, level: 0 }, goal: { x: 3200, z: 3210, level: 1 } };
const UNDER = { from: { x: 3200, z: 9500, level: 0 }, goal: { x: 3200, z: 9600, level: 0 } };
function probe(second: 'plan' | 'timeout', live: boolean, trip = UNDER): { ok: boolean; reason?: string; calls: { liveWaitMs?: number }[]; logs: string[] } {
    const code = `
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        ${live ? "process.env.IRONMAN_LIVE_STAGE = '1';" : 'delete process.env.IRONMAN_LIVE_STAGE;'}
        const logs = [];
        const log = console.log;
        console.log = (...a) => { logs.push(a.join(' ')); };
        const calls = [];
        const goal = ${JSON.stringify(trip.goal)};
        const actualRoutePlan = await import('./packages/core/src/route-plan');
        mock.module(resolve('packages/core/src/route-plan.ts'), () => ({
            ...actualRoutePlan,
            queryRouteOffThread: async (q) => [{ x: q.to.x, z: q.to.z }],
            planTripOffThreadOutcome: async (from, to, acct, stock, budgetMs, tol, opts) => {
                calls.push({ liveWaitMs: opts?.liveWaitMs });
                if (calls.length === 1 || ${JSON.stringify(second)} === 'timeout') return { status: 'timeout', plan: null };
                return { status: 'ok', plan: { cost: 10, legs: [{ kind: 'walk', to: goal }] } };
            },
            planTripOffThread: async () => null,
        }));
        const { goTo } = await import('./packages/core/src/walk');
        const { createWorld } = await import('./packages/core/src/world');
        let ticks = 0;
        const listeners = new Set();
        const pos = { worldX: ${trip.from.x}, worldZ: ${trip.from.z}, level: ${trip.from.level} };
        let target = { x: ${trip.from.x}, z: ${trip.from.z} };
        const walkTo = (x, z) => { target = { x, z }; return { success: true }; };
        const session = {
            tick: () => ticks,
            onTick: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a) => (a.type === 'walkTo' ? walkTo(a.x, a.z) : { success: true }),
            sdk: {
                getState: () => ({
                    inGame: true,
                    player: { ...pos, hp: 50, maxHp: 50, runEnergy: 100, combat: { inCombat: false } },
                    skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50 }],
                    prayers: { activePrayers: [], prayerPoints: 0 },
                    nearbyNpcs: [], nearbyLocs: [], inventory: [], equipment: [], messages: [],
                }),
                getDialog: () => null,
                findNearbyLoc: () => null,
            },
            bot: { walkTo: async (x, z) => walkTo(x, z) },
        };
        const timer = setInterval(() => {
            pos.worldX = target.x; pos.worldZ = target.z;
            ticks++; for (const l of [...listeners]) l();
        }, 25);
        const world = { ...createWorld({ transports: [], doors: [], travel: [], pathLength: () => 5 }), offThread: true };
        const acct = { skills: { hitpoints: 50 }, varps: {}, items: [] };
        let out;
        try {
            const r = await goTo(session, world, goal, acct, { noHarmCheck: true, noFoodStage: true });
            out = { ok: r.ok, reason: r.reason, detail: r.detail, pos: { ...pos }, calls, logs: logs.filter(l => /^(WALK_PLAN_WAIT_NO_GROUND|WALK_ROUTE_INFRA|WALK_SURFACE_RECOVERY|WALK_EARLY) /.test(l)) };
        } finally {
            clearInterval(timer);
            console.log = log;
        }
        log('PROBE ' + JSON.stringify(out));
        process.exit(0);
    `;
    const sub = Bun.spawnSync(['bun', '-e', code], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', windowsHide: true, timeout: 20_000 });
    const line = sub.stdout.toString().split('\n').find(l => l.startsWith('PROBE '));
    if (sub.exitCode !== 0 || !line) throw new Error(sub.stderr.toString() + sub.stdout.toString());
    return JSON.parse(line.slice('PROBE '.length));
}

test('a live underground walk whose plan misses the live wait waits for the search and arrives', () => {
    const r = probe('plan', true);
    expect(r.ok).toBe(true);
    expect(r.calls.length).toBe(2);
    expect(r.calls[0]!.liveWaitMs).toBeUndefined();
    // The second plan waits the search budget, not the 2 s live wait.
    expect(r.calls[1]!.liveWaitMs).toBeGreaterThanOrEqual(10_000);
    expect(r.logs.map(l => l.split(' ')[0])).toEqual(['WALK_PLAN_WAIT_NO_GROUND']);
    expect(JSON.parse(r.logs[0]!.slice('WALK_PLAN_WAIT_NO_GROUND '.length))).toMatchObject({ ok: true, budgetMs: r.calls[1]!.liveWaitMs });
});

test('a live walk to another floor waits for the search; a search over the budget fails as a route timeout', () => {
    const r = probe('timeout', true, UP);
    expect(r).toMatchObject({ ok: false, reason: 'timeout' });
    expect(r.calls.length).toBe(2);
    expect(r.logs.map(l => l.split(' ')[0])).toEqual(['WALK_PLAN_WAIT_NO_GROUND', 'WALK_ROUTE_INFRA']);
    expect(JSON.parse(r.logs[0]!.slice('WALK_PLAN_WAIT_NO_GROUND '.length))).toMatchObject({ ok: false, why: 'timeout' });
});

test('outside a live stage the walk does not wait again', () => {
    const r = probe('plan', false);
    expect(r).toMatchObject({ ok: false, reason: 'timeout' });
    expect(r.calls.length).toBe(1);
});

test('a live plan with liveWaitMs waits past the 2 s live wait for a slow service answer', async () => {
    const code = `
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async () => { await Bun.sleep(2_500); return Response.json({ plan: { cost: 9, legs: [] } }); } });
        mock.module(resolve('packages/core/src/route-service-client.ts'), () => ({
            checkoutRev: () => 'rev',
            routeServiceRevAsync: async () => 'rev',
            readServiceInfo: () => ({ pid: process.pid, port: server.port, rev: 'rev', dataKey: 'k', workers: 1, started: 0 }),
            usableService: i => i,
            pidAlive: () => true,
            launchService: () => {},
        }));
        mock.module(resolve('packages/core/src/pathcache.ts'), () => ({ pathfindingDataKey: () => 'k' }));
        const log = console.log;
        console.log = () => {};
        const { planTripOffThreadOutcome } = await import('./packages/core/src/route-plan');
        const from = { x: 3200, z: 3200, level: 0 }, to = { x: 3210, z: 3200, level: 0 };
        const [waited, live] = await Promise.all([
            planTripOffThreadOutcome(from, to, { skills: {} }, undefined, 15_000, 0, { liveWaitMs: 5_000 }),
            planTripOffThreadOutcome(from, to, { skills: {} }, undefined, 15_000),
        ]);
        console.log = log;
        server.stop(true);
        log('PROBE ' + JSON.stringify({ waited: waited.status, live: live.status }));
        process.exit(0);
    `;
    const env: Record<string, string | undefined> = { ...process.env, IRONMAN_LIVE_STAGE: '1', ROUTE_SERVICE: '1', RS_HOST_POOL: '1', ROUTE_SERVICE_WAIT_MS: '0', ROUTE_PLAN_DELAY_MS: '0' };
    delete env.NODE_ENV;
    delete env.BUN_ENV;
    const sub = Bun.spawnSync(['bun', '-e', code], { cwd: process.cwd(), env, stdout: 'pipe', stderr: 'pipe', windowsHide: true, timeout: 20_000 });
    const line = sub.stdout.toString().split('\n').find(l => l.startsWith('PROBE '));
    if (sub.exitCode !== 0 || !line) throw new Error(sub.stderr.toString() + sub.stdout.toString());
    expect(JSON.parse(line.slice('PROBE '.length))).toEqual({ waited: 'ok', live: 'timeout' });
});
