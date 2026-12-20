import { expect, test } from 'bun:test';

// goTo in a live Ironman stage walks the ground path while a slow plan searches (walk/early-walk.ts). The route-plan
// module is mocked in a child process, as in wave2a-core-nav-opt.test.ts, so the mock does not reach other test files.
// A walk click moves the account to its tile on the next 25 ms tick.
function probe(planBody: string, checks: string): string {
    return `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        process.env.IRONMAN_LIVE_STAGE = '1';
        const logs = [];
        const log = console.log;
        console.log = (...a) => { logs.push(a.join(' ')); };
        let planCalls = 0;
        const targets = [];
        const actualEarlyWalk = await import('./packages/core/src/walk/early-walk');
        mock.module(resolve('packages/core/src/walk/early-walk.ts'), () => ({
            ...actualEarlyWalk,
            EARLY_WALK_GRACE_MS: 80,
        }));
        const actualRoutePlan = await import('./packages/core/src/route-plan');
        mock.module(resolve('packages/core/src/route-plan.ts'), () => ({
            ...actualRoutePlan,
            queryRouteOffThread: async (q) => [{ x: q.to.x, z: q.to.z }],
            planTripOffThreadOutcome: async (from, to) => { planCalls++; ${planBody} },
            planTripOffThread: async () => null,
        }));
        const { goTo } = await import('./packages/core/src/walk');
        const { createWorld } = await import('./packages/core/src/world');
        let ticks = 0;
        const listeners = new Set();
        const pos = { worldX: 3200, worldZ: 3200, level: 0 };
        let target = { x: 3200, z: 3200 };
        const walkTo = (x, z) => { target = { x, z }; targets.push({ x, z }); return { success: true }; };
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
        }, 15);
        const world = { ...createWorld({ transports: [], doors: [], travel: [], pathLength: () => 5 }), offThread: true };
        const acct = { skills: { hitpoints: 50 }, varps: {}, items: [] };
        const t0 = performance.now();
        try {
            const r = await goTo(session, world, { x: 3300, z: 3200, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
            const ms = performance.now() - t0;
            log('PROBE_MS ' + Math.round(ms));
            ${checks}
        } finally {
            clearInterval(timer);
            console.log = log;
        }
        process.exit(0);
    `;
}

async function run(code: string): Promise<void> {
    const sub = Bun.spawn(['bun', '-e', code], { cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const timer = setTimeout(() => sub.kill(), 20_000);
    try {
        const [exitCode, out, err] = await Promise.all([sub.exited, new Response(sub.stdout).text(), new Response(sub.stderr).text()]);
        if (exitCode !== 0) throw new Error(err + out);
    } finally {
        clearTimeout(timer);
    }
}

test.concurrent('a plan slower than the grace: the account walks the ground path and arrives before the plan comes', async () => {
    await run(probe(
        `await new Promise(r => setTimeout(r, 3000)); return { status: 'timeout', plan: null };`,
        `assert.equal(r.ok, true, JSON.stringify(r) + ' ' + logs.join(' | '));
         assert.equal(planCalls, 1);
         assert.ok(ms < 2500, 'walked without waiting for the plan: ' + ms);
         assert.ok(Math.abs(pos.worldX - 3300) <= 2, 'at the goal: ' + pos.worldX);
         assert.ok(logs.some(l => l.startsWith('WALK_EARLY ')), logs.join('\\n'));
         assert.ok(logs.some(l => l.startsWith('WALK_EARLY_END ') && l.includes('"end":"arrived"')), logs.join('\\n'));`,
    ));
}, 15_000);

test.concurrent('a much cheaper plan that comes mid-walk stops the ground walk and is walked from where the account stands', async () => {
    await run(probe(
        `while (targets.length === 0) await new Promise(r => setTimeout(r, 5));
         return { status: 'ok', plan: { cost: 10, legs: [{ kind: 'walk', to: { x: 3250, z: 3150, level: 0 } }, { kind: 'walk', to }] } };`,
        `assert.equal(r.ok, true, JSON.stringify(r) + ' ' + logs.join(' | '));
         assert.equal(planCalls, 1);
         assert.ok(logs.some(l => l.startsWith('WALK_EARLY_END ') && l.includes('"end":"splice"')), logs.join('\\n'));
         assert.ok(targets.some(t => t.z < 3200), 'walked the plan legs: ' + JSON.stringify(targets));
         assert.ok(Math.abs(pos.worldX - 3300) <= 2, 'at the goal: ' + pos.worldX);`,
    ));
}, 15_000);

test.concurrent('a plan that comes after the walk went 40 tiles, with its first leg back at the start, leaves the walk going', async () => {
    // 40 + 40 back + 20 margin is not under the 60 tiles left. Hosted probe run 50005966708 spliced such plans and
    // walked back.
    await run(probe(
        `while (Math.max(Math.abs(pos.worldX - 3200), Math.abs(pos.worldZ - 3200)) < 40) await new Promise(r => setTimeout(r, 5));
         return { status: 'ok', plan: { cost: 40, legs: [{ kind: 'walk', to: { x: 3200, z: 3200, level: 0 } }, { kind: 'walk', to }] } };`,
        `assert.equal(r.ok, true, JSON.stringify(r) + ' ' + logs.join(' | '));
         assert.equal(planCalls, 1);
         assert.ok(logs.some(l => l.startsWith('WALK_EARLY_END ') && l.includes('"end":"arrived"')), logs.join('\\n'));
         assert.ok(Math.abs(pos.worldX - 3300) <= 2, 'at the goal: ' + pos.worldX);`,
    ));
}, 15_000);

test.concurrent('a plan inside the grace is walked as before, with no early walk', async () => {
    await run(probe(
        `return { status: 'ok', plan: { cost: 100, legs: [{ kind: 'walk', to }] } };`,
        `assert.equal(r.ok, true, JSON.stringify(r) + ' ' + logs.join(' | '));
         assert.equal(planCalls, 1);
         assert.ok(!logs.some(l => l.startsWith('WALK_EARLY')), logs.join('\\n'));`,
    ));
}, 15_000);
