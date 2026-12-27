import { expect, test } from 'bun:test';

// The hold of a later row (WALK_RESERVE_COUNTS) is bank stock. A login that has not seen the bank takes it off the pack.
// The route plan is mocked in a child process (as in goto-no-ground-wait.test.ts): it finds a route only with a law rune.
function probe(reserve: string): { ok: boolean; detail?: string; calls: { laws: number }[]; logs: string[] } {
    const trip = { from: { x: 3200, z: 3200, level: 0 }, goal: { x: 3230, z: 3200, level: 0 } };
    const code = `
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        delete process.env.IRONMAN_LIVE_STAGE;
        process.env.WALK_RESERVE_COUNTS = '${reserve}';
        const logs = [];
        const log = console.log;
        console.log = (...a) => { logs.push(a.join(' ')); };
        const calls = [];
        const goal = ${JSON.stringify(trip.goal)};
        const actualRoutePlan = await import('./packages/core/src/route-plan');
        mock.module(resolve('packages/core/src/route-plan.ts'), () => ({
            ...actualRoutePlan,
            queryRouteOffThread: async () => null,
            planTripOffThreadOutcome: async (from, to, acct, stock, budgetMs, tol, opts) => {
                const laws = acct.counts?.lawrune ?? 0;
                calls.push({ laws });
                if (!laws) return { status: 'no-route', plan: null };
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
                    nearbyNpcs: [], nearbyLocs: [], inventory: [{ id: 563, slot: 0, name: 'Law rune', count: 1 }], equipment: [], messages: [],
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
        const acct = { skills: { hitpoints: 50 }, varps: {}, items: ['lawrune'], counts: { lawrune: 1 } };
        let out;
        try {
            const r = await goTo(session, world, goal, acct, { noHarmCheck: true, noFoodStage: true });
            out = { ok: r.ok, reason: r.reason, detail: r.detail, pos: { ...pos }, calls, logs: logs.filter(l => /^WALK_(RESERVE_LIFT|NO_ROUTE) /.test(l)) };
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

test('a walk with no route spends the held rune of its pack', () => {
    const r = probe('lawrune:8');
    expect(r.ok).toBe(true);
    expect(r.calls.map(c => c.laws)).toEqual([0, 1]);
    expect(r.logs.map(l => l.split(' ')[0])).toEqual(['WALK_RESERVE_LIFT']);
});

test('a hold on another item changes nothing', () => {
    const r = probe('naturerune:8');
    expect(r.calls.map(c => c.laws)).toEqual([1]);
    expect(r.logs).toEqual([]);
});
