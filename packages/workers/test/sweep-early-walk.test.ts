import { expect, test } from 'bun:test';

// A quest-sweep walk walks its ground hops while a slow plan searches (core/src/walk/early-walk.ts). The route-plan
// module is mocked in a child process, so the mock does not reach other test files. A walk click moves the account to
// its tile on the next 40 ms tick.
function probe(planBody: string, checks: string, goalX = 3300): string {
    return `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const logs = [];
        const log = console.log;
        console.log = (...a) => { logs.push(a.join(' ')); };
        let planCalls = 0;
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
        const { walkFar } = await import('./packages/workers/src/quest/sweep-travel');
        const { createWorld } = await import('./packages/core/src/world');
        let ticks = 0;
        const listeners = new Set();
        const pos = { worldX: 3200, worldZ: 3200, level: 0 };
        let target = { x: 3200, z: 3200 };
        const walkTo = (x, z) => { target = { x, z }; return { success: true }; };
        const session = {
            name: undefined,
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
        const t0 = performance.now();
        try {
            const r = await walkFar(session, world, { x: ${goalX}, z: 3200, level: 0 }, 150);
            const ms = performance.now() - t0;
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

test.concurrent('a sweep plan slower than the grace: the hops start and reach the goal before the plan comes', async () => {
    await run(probe(
        `await new Promise(r => setTimeout(r, 3000)); return { status: 'timeout', plan: null };`,
        `assert.equal(r.ok, true, JSON.stringify(r) + ' ' + logs.join(' | '));
         assert.ok(ms < 2500, 'walked without waiting for the plan: ' + ms);
         assert.ok(logs.some(l => l.startsWith('QUEST_SWEEP_EARLY_WALK ')), logs.join(' | '));
         assert.ok(logs.some(l => l.startsWith('QUEST_SWEEP_EARLY_END ') && l.includes('"ok":true')), logs.join(' | '));
         assert.ok(!logs.some(l => l.startsWith('QUEST_SWEEP_SPELL ')), logs.join(' | '));`,
    ));
}, 15_000);

test.concurrent('a sweep plan that proves no route mid-walk stops the hops and hands the goal to goTo', async () => {
    await run(probe(
        `if (planCalls === 1) while (pos.worldX === 3200) await new Promise(r => setTimeout(r, 5)); return { status: 'no_route', plan: null };`,
        `assert.equal(r.ok, false, JSON.stringify(r) + ' ' + logs.join(' | '));
         const spell = logs.find(l => l.startsWith('QUEST_SWEEP_SPELL '));
         assert.ok(spell && spell.includes('"noRoute":true') && spell.includes('"spliced"'), logs.join(' | '));
         assert.ok(pos.worldX < 3298, 'the hops stopped short of the goal: ' + pos.worldX);
         assert.ok(planCalls >= 2, 'goTo searched again: ' + planCalls);`,
    ));
}, 15_000);

test.concurrent('a sweep plan inside the grace decides the walk as before', async () => {
    await run(probe(
        `return { status: 'no_route', plan: null };`,
        `assert.ok(!logs.some(l => l.startsWith('QUEST_SWEEP_EARLY')), logs.join(' | '));
         assert.ok(logs.some(l => l.startsWith('QUEST_SWEEP_SPELL ') && l.includes('"noRoute":true') && !l.includes('spliced')), logs.join(' | '));
         assert.equal(pos.worldX, 3200);`,
    ));
}, 15_000);

test.concurrent('a shortcut plan that comes after the account walked past 64 tiles leaves the walk going: no second search', async () => {
    // Hosted probe run 50005966708: a Spirit tree plan came 150-250 tiles into the hops, stopped them, and goTo searched
    // again from there (WALK_PLAN_SLOW, then WALK_FAIL "route-service timeout" at seed 8).
    await run(probe(
        `if (planCalls === 1) while (Math.max(Math.abs(pos.worldX - 3200), Math.abs(pos.worldZ - 3200)) <= 80) await new Promise(r => setTimeout(r, 5));
         return { status: 'ok', plan: { cost: 10, legs: [] } };`,
        `assert.equal(r.ok, true, JSON.stringify(r) + ' ' + logs.join(' | '));
         assert.ok(logs.some(l => l.startsWith('QUEST_SWEEP_EARLY_END ') && l.includes('"ok":true')), logs.join(' | '));
         assert.ok(!logs.some(l => l.startsWith('QUEST_SWEEP_SPELL ')), logs.join(' | '));
         assert.equal(planCalls, 1, 'no second search');
         assert.equal(pos.worldX, 3600);`,
        3600,
    ));
}, 15_000);

test.concurrent('a planned spell longer than the straight line is cast when the ground path is much longer', async () => {
    // 3200,3200 to 3300,3200 is 100 tiles straight, and the shut toll gate makes the ground path far longer.
    await run(probe(
        `return { status: 'ok', plan: { cost: 120, legs: [{ kind: 'travel', at: null, to: { x: 3300, z: 3200, level: 0 }, travel: {
            id: 'spell:probe', kind: 'spell', name: 'Probe teleport', from: null, to: { x: 3300, z: 3200, level: 0 }, coins: 0, needs: [], runes: [], cost: 5,
            run: { how: 'spell', component: 'magic:falador_teleport' } } }] } };`,
        `const spell = logs.find(l => l.startsWith('QUEST_SWEEP_SPELL '));
         const line = spell && JSON.parse(spell.slice(18));
         assert.ok(line && line.cost === 120 && line.hopLength === 100 && line.ground > 140 && line.taken === true, logs.join(' | '));
         assert.ok(!logs.some(l => l.startsWith('QUEST_SWEEP_CORRIDOR ')), 'no ground walk: ' + logs.join(' | '));
         assert.match(String(r.detail), /Probe teleport/);`,
    ));
}, 15_000);
