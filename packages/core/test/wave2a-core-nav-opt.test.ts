import { expect, test } from 'bun:test';
import { expandPath, surfaceRecovery } from '../src/walk';

test('a late trip search can use a guarded path to a mine but cannot use a partial path, a floor change or a wilderness detour', () => {
    const from = { x: 2946, z: 3368, level: 0 }, to = { x: 2907, z: 3361, level: 0 };
    const path = Array.from({ length: 38 }, (_, i) => ({x: from.x - i - 1, z: Math.max(from.z - i - 1, to.z)}));
    expect(surfaceRecovery(from, to, path)).toEqual({cost: 38, legs: [{ kind: 'walk', to }]});
    expect(surfaceRecovery(from, to, path.slice(0, -1))).toBeNull();
    expect(surfaceRecovery(from, { ...to, level: 1 }, path)).toBeNull();
    expect(surfaceRecovery(from, to, [{x: 2945, z: 3520}, ...path])).toBeNull();
    expect(surfaceRecovery(from, to, [...path, ...path, ...path])).toBeNull();
});

test('a guarded walk around the Falador wall uses one continuous pair of bounded legs', () => {
    const mine = { x: 2904, z: 3353, level: 0 }, furnace = { x: 2974, z: 3369, level: 0 };
    const path = expandPath(mine, [{ x: 2904, z: 3380 }, { x: 2935, z: 3450 }, { x: 2974, z: 3379 }, furnace]);
    expect(path.length).toBeGreaterThan(70 * 2 + 16);
    const pivot = { ...path[Math.floor(path.length / 2)]!, level: 0 };
    expect(surfaceRecovery(mine, furnace, path)).toEqual({
        cost: path.length, legs: [{ kind: 'walk', to: pivot }, { kind: 'walk', to: furnace }],
    });
    expect(surfaceRecovery(furnace, mine, [mine, ...path.slice(0, -1)].reverse())?.legs).toHaveLength(2);
    expect(surfaceRecovery(mine, furnace, path.slice(0, -2))).toBeNull();
    expect(surfaceRecovery(mine, furnace, [mine, ...path])).toBeNull();
    expect(surfaceRecovery(mine, furnace, path.slice(4))).toBeNull();
    expect(surfaceRecovery(mine, furnace, expandPath(mine, [{ x: 2935, z: 3470 }, furnace]))).toBeNull();
});

test('long manor exit detours must have two bounded legs and no repeated tiles', () => {
    const manor = { x: 3123, z: 3361, level: 0 }, bank = { x: 3253, z: 3420, level: 0 };
    const path = expandPath(manor, [
        { x: 3127, z: 3353 }, { x: 3109, z: 3345 }, { x: 3104, z: 3328 }, { x: 3084, z: 3327 },
        { x: 3076, z: 3367 }, { x: 3077, z: 3387 }, { x: 3103, z: 3420 }, bank,
    ]);
    expect(path.length).toBeGreaterThan(276);
    const back = [manor, ...path.slice(0, -1)].reverse();
    expect(surfaceRecovery(manor, bank, path)?.legs).toHaveLength(2);
    expect(surfaceRecovery(bank, manor, back)?.legs).toHaveLength(2);
    expect(surfaceRecovery(manor, bank, path.slice(1))).toBeNull();
    expect(surfaceRecovery(manor, bank, [path[0]!, manor, ...path])).toBeNull();
    expect(surfaceRecovery(manor, bank, path.slice(0, -2))).toBeNull();
});

import { pickBestAltar, pickBestAltarAsync, PRAYER_ALTARS } from '../src/altar-catalog';
import { warmStaticBotTables } from '../src/bot';
import { workerPool } from '../src/route-service';
import { checkoutRevAsync, clearCheckoutRevMemo } from '../src/route-service-client';
import { loadTravel, travelAllowed, type Travel } from '../src/travel';
import { itemsFor, planTripOutcome, takeItems } from '../src/trip';
import { clearRouteHarmCache, fareFloatNeed, goTo, travelLeg, walkPath, type PathDeps, type PathLoc } from '../src/walk';
import { createWorld, loadNavigationGraph, loadTransports, type Account, type Tile } from '../src/world';

class FakeWorker {
    static made: FakeWorker[] = [];
    requests: any[] = [];
    terminated = false;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: { message: string }) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    constructor() { FakeWorker.made.push(this); }
    postMessage(r: any) { this.requests.push(r); }
    terminate() { this.terminated = true; }
    reply(id: number, data: object) { this.onmessage?.({ data: { id, ...data } }); }
}

test('OPT-001: checkoutRevAsync and warmStaticBotTables resolve cleanly without sync git stalls', async () => {
    clearCheckoutRevMemo();
    const [r1, r2] = await Promise.all([checkoutRevAsync(), checkoutRevAsync()]);
    expect(r1).toMatch(/^[0-9a-f]{40}$/);
    expect(r2).toBe(r1);
    await warmStaticBotTables();
    await warmStaticBotTables();
});

test('OPT-002: loadTransports and loadNavigationGraph avoid eager pathLength/graph builds on default world', () => {
    const transports = loadTransports();
    expect(transports.length).toBeGreaterThan(500);

    let pathLengthCalls = 0;
    const world = createWorld({
        pathLength: () => {
            pathLengthCalls++;
            return 1;
        },
    });
    const navGraph = world.navigationGraph!();
    expect(navGraph.transports.length).toBeGreaterThan(500);
    expect(navGraph.travel.length).toBeGreaterThan(100);
    expect(pathLengthCalls).toBe(0);
    expect(loadNavigationGraph()).toEqual(navGraph);
});

test('OPT-002: pickBestAltarAsync respects offThread worlds; a budget result gives way to the next altar', async () => {
    const lum = PRAYER_ALTARS.find(a => a.name === 'Lumbridge Church Altar')!;
    const calls: string[] = [];
    const syncWorld = createWorld({
        transports: [],
        doors: [],
        travel: [],
        pathLength: () => 5,
    });
    const baseRoute = syncWorld.route;
    const budgetWorld = {
        ...syncWorld,
        route: (...args: Parameters<typeof baseRoute>) => {
            calls.push('route');
            return { ok: false as const, reason: 'budget' as const };
        },
    };
    const pickedBudget = pickBestAltar(budgetWorld, { x: 3200, z: 3200, level: 0 }, { skills: {}, varps: {}, items: [] });
    // Each altar's search has a share of the budget: one that spends it gives way to the next altar, one route each.
    expect(pickedBudget).toBeNull();
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.length).toBeLessThanOrEqual(PRAYER_ALTARS.length);

    const localPicked = await pickBestAltarAsync(syncWorld, lum.stand, { skills: {}, varps: {}, items: [] }, { altars: [lum] });
    expect(localPicked?.altar.name).toBe(lum.name);
});

test('OPT-003: workerPool keeps warmWorkers active across idle while terminating overflow workers', async () => {
    FakeWorker.made = [];
    const req = { from: { x: 3222, z: 3218, level: 0 }, to: { x: 3225, z: 3218, level: 0 }, acct: {} as any };
    const pool = workerPool(3, () => new FakeWorker() as unknown as Worker, {
        warmWorkers: 2,
        overflowDelayMs: 0,
        primaryIdleMs: 25,
        overflowIdleMs: 25,
    });
    pool.warm();
    expect(pool.activeWorkers()).toBe(2);
    expect(FakeWorker.made).toHaveLength(2);

    const p0 = pool.plan(req);
    const p1 = pool.plan(req);
    const p2 = pool.plan(req);
    expect(pool.activeWorkers()).toBe(3);
    for (const w of FakeWorker.made) {
        for (const r of w.requests) w.reply(r.id, { plan: null });
    }
    await Promise.all([p0, p1, p2]);
    await Bun.sleep(60);
    expect(pool.activeWorkers()).toBe(2);
    expect(FakeWorker.made[0]!.terminated).toBe(false);
    expect(FakeWorker.made[1]!.terminated).toBe(false);
    expect(FakeWorker.made[2]!.terminated).toBe(true);
    pool.stop();
});

test('OPT-003: goTo bypasses full route planning on <40-tile local reach and caches repeated routeHarm refusals', async () => {
    let ticks = 0;
    const listeners = new Set<() => void>();
    const pos = { worldX: 3222, worldZ: 3218, level: 0 };
    const grid = new Int32Array(104 * 104);
    const worldCalls: string[] = [];
    const mockWorld = createWorld({
        transports: [],
        doors: [],
        travel: [],
        pathLength: () => 5,
    });
    const origRoute = mockWorld.route;
    mockWorld.route = (from, to, acct, opts) => {
        worldCalls.push(`${from.x},${from.z}>${to.x},${to.z}`);
        return origRoute(from, to, acct, opts);
    };

    const session: any = {
        tick: () => ticks,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        client: {
            collision: [{ flags: grid }],
            minusedlevel: 0,
            mapBuildBaseX: 3170,
            mapBuildBaseZ: 3170,
        },
        direct: async (a: any) => {
            if (a.type === 'walkTo') {
                pos.worldX = a.x;
                pos.worldZ = a.z;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                inGame: true,
                player: { ...pos, hp: 50, maxHp: 50, runEnergy: 100, combat: { inCombat: false } },
                skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50 }],
                prayers: { activePrayers: [], prayerPoints: 0 },
                nearbyNpcs: [],
                nearbyLocs: [],
                inventory: [],
                equipment: [],
                messages: [],
            }),
            getDialog: () => null,
            findNearbyLoc: () => null,
        },
        bot: {
            walkTo: async (x: number, z: number) => {
                pos.worldX = x;
                pos.worldZ = z;
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => { ticks++; for (const l of [...listeners]) l(); }, 5);
    try {
        // Short 10-tile open single-plane walk should bypass world.route via local clientReach BFS.
        const acct = { skills: {}, varps: {}, items: [] };
        const fast = await goTo(session, mockWorld, { x: 3232, z: 3218, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
        expect(fast.ok).toBe(true);
        expect(worldCalls).toHaveLength(0);

        // Long route across Dark Wizards stone circle at 5 HP: routeHarm refuses and caches the refusal until HP changes.
        clearRouteHarmCache(session);
        let routeCalls = 0;
        const harmWorld = createWorld({
            transports: [],
            doors: [],
            travel: [],
            pathLength: (a, b, _bl, tol) => (a.level === b.level ? Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - tol) : null),
        });
        const harmRouteOrig = harmWorld.route;
        harmWorld.route = (from, to, a, opts) => {
            routeCalls++;
            return harmRouteOrig(from, to, a, opts);
        };
        let currentHp = 5;
        session.sdk.getState = () => ({
            inGame: true,
            player: { worldX: 3228, worldZ: 3369, level: 0, hp: currentHp, maxHp: 10, combatLevel: 3, runEnergy: 100, combat: { inCombat: false } },
            skills: [{ name: 'Hitpoints', level: currentHp, baseLevel: 10 }],
            prayers: { activePrayers: [], prayerPoints: 0 },
            nearbyNpcs: [],
            nearbyLocs: [],
            inventory: [],
            equipment: [],
            messages: [],
        });
        const lowAcct = { skills: { hitpoints: currentHp, defence: 1, attack: 1, strength: 1 }, varps: {}, items: [] };
        const r1 = await goTo(session, harmWorld, { x: 3228, z: 3420, level: 0 }, lowAcct, { noFoodStage: true, signal: AbortSignal.timeout(400) });
        const callsAfterR1 = routeCalls;
        const r2 = await goTo(session, harmWorld, { x: 3228, z: 3420, level: 0 }, lowAcct, { noFoodStage: true, signal: AbortSignal.timeout(400) });
        expect(r1.ok).toBe(false);
        if (!r1.ok) expect(r1.reason).toBe('precondition');
        expect(r2).toEqual(r1);
        expect(callsAfterR1).toBeGreaterThan(0);
        expect(routeCalls).toBe(callsAfterR1);
        // Changing HP invalidates the cache key and triggers a fresh route check.
        currentHp = 99;
        const highAcct = { skills: { hitpoints: 99, defence: 99, attack: 99, strength: 99 }, varps: {}, items: [] };
        await goTo(session, harmWorld, { x: 3228, z: 3420, level: 0 }, highAcct, { noFoodStage: true, signal: AbortSignal.timeout(150) });
        expect(routeCalls).toBeGreaterThan(callsAfterR1);
    } finally {
        clearInterval(timer);
        clearRouteHarmCache(session);
    }
});

test('OPT-003: tryShortSinglePlaneBypass enforces avoidHarm, tight detour bounds, <=20t local reach, and walk-plan profile/length limits', async () => {
    let ticks = 0;
    const listeners = new Set<() => void>();
    const pos = { worldX: 3222, worldZ: 3218, level: 0 };
    const grid = new Int32Array(104 * 104);
    let baseX = 3170;
    let baseZ = 3170;
    let hp = 50;
    let maxHp = 50;
    const worldCalls: Array<{ from: Tile; to: Tile; avoidHarm?: Account['avoidHarm'] }> = [];
    const mockWorld = createWorld({
        transports: [],
        doors: [],
        travel: [],
        pathLength: (a, b, _bl, tol) => (a.level === b.level ? Math.max(0, Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) - tol) : null),
    });
    const origRoute = mockWorld.route;
    mockWorld.route = (from, to, acct, opts) => {
        worldCalls.push({ from, to, avoidHarm: acct.avoidHarm });
        return origRoute(from, to, acct, opts);
    };

    const session: any = {
        tick: () => ticks,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        client: {
            collision: [{ flags: grid }],
            minusedlevel: 0,
            get mapBuildBaseX() { return baseX; },
            get mapBuildBaseZ() { return baseZ; },
        },
        direct: async (a: any) => {
            if (a.type === 'walkTo') {
                pos.worldX = a.x;
                pos.worldZ = a.z;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                inGame: true,
                player: { ...pos, hp, maxHp, combatLevel: 3, runEnergy: 100, combat: { inCombat: false } },
                skills: [{ name: 'Hitpoints', level: hp, baseLevel: maxHp }],
                prayers: { activePrayers: [], prayerPoints: 0 },
                nearbyNpcs: [],
                nearbyLocs: [],
                inventory: [],
                equipment: [],
                messages: [],
            }),
            getDialog: () => null,
            findNearbyLoc: () => null,
        },
        bot: {
            walkTo: async (x: number, z: number) => {
                pos.worldX = x;
                pos.worldZ = z;
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => { ticks++; for (const l of [...listeners]) l(); }, 5);
    try {
        const acct = { skills: {}, varps: {}, items: [] };

        // 1) Genuine 20-tile open walk bypasses world.route cleanly (keep x <= 3235 so Al Kharid toll gate is outside +-32t).
        pos.worldX = 3222; pos.worldZ = 3218;
        const clear20 = await goTo(session, mockWorld, { x: 3232, z: 3238, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
        expect(clear20.ok).toBe(true);
        expect(worldCalls).toHaveLength(0);

        // 2) 25-tile walk (> 20t local reach cap) falls through to world.route when no off-thread walk-plan is available.
        pos.worldX = 3222; pos.worldZ = 3218;
        const walk25 = await goTo(session, mockWorld, { x: 3232, z: 3243, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
        expect(walk25.ok).toBe(true);
        expect(worldCalls).toHaveLength(1);

        // 3) 10-tile straight walk blocked by a fence forcing a ~42-tile detour (> straightDist + 16, < 2500 BFS steps)
        // must NOT take the local bypass and must fall through to world.route.
        worldCalls.length = 0;
        pos.worldX = 3222; pos.worldZ = 3218;
        for (let lz = 28; lz <= 68; lz++) grid[57 * 104 + lz] = 0x100;
        const detoured = await goTo(session, mockWorld, { x: 3232, z: 3218, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
        expect(detoured.ok).toBe(true);
        expect(worldCalls).toHaveLength(1);
        grid.fill(0);

        // 4) avoidHarm: true without noHarmCheck must never bypass via local reach or skip world.route.
        worldCalls.length = 0;
        pos.worldX = 3222; pos.worldZ = 3218;
        const avoidWalk = await goTo(session, mockWorld, { x: 3232, z: 3218, level: 0 }, { ...acct, avoidHarm: true }, { noFoodStage: true });
        expect(avoidWalk.ok).toBe(true);
        expect(worldCalls).toHaveLength(1);
        expect(worldCalls[0]!.avoidHarm).toBe(true);

        // 5) Short 16-tile walk through Dark Wizards at 5 HP without noHarmCheck still runs routeHarm and refuses.
        clearRouteHarmCache(session);
        worldCalls.length = 0;
        baseX = 3176; baseZ = 3328;
        pos.worldX = 3228; pos.worldZ = 3369;
        hp = 5; maxHp = 10;
        const lowAcct = { skills: { hitpoints: 5, defence: 1, attack: 1, strength: 1 }, varps: {}, items: [] };
        const dangerShort = await goTo(session, mockWorld, { x: 3228, z: 3385, level: 0 }, lowAcct, { noFoodStage: true, signal: AbortSignal.timeout(400) });
        expect(dangerShort.ok).toBe(false);
        if (!dangerShort.ok) {
            expect(dangerShort.reason).toBe('precondition');
            expect(dangerShort.detail).toContain('walk danger');
        }
        expect(worldCalls.length).toBeGreaterThan(0);
    } finally {
        clearInterval(timer);
        clearRouteHarmCache(session);
    }

    // 6) Verify off-thread walk-plan branch sends profile and rejects detours exceeding straightDist + 16.
    const probe = `
        import assert from 'node:assert/strict';
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        const seenQueries = [];
        let planCalls = 0;
        const actualRoutePlan = await import('./packages/core/src/route-plan');
        mock.module(resolve('packages/core/src/route-plan.ts'), () => ({
            ...actualRoutePlan,
            queryRouteOffThread: async (q) => {
                seenQueries.push(q);
                // straightDist is 15; return a 32-tile detour (> 15 + 16 = 31, <= 48) on first call, and a 16-tile clear path on second.
                if (seenQueries.length === 1) return [{ x: q.from.x, z: q.from.z + 16 }, { x: q.to.x, z: q.to.z }];
                return [{ x: q.to.x, z: q.to.z }];
            },
            planTripOffThreadOutcome: async (_from, to) => {
                planCalls++;
                return { status: 'ok', plan: { cost: 18, legs: [{ kind: 'walk', to }] } };
            },
            planTripOffThread: async (_from, to) => {
                planCalls++;
                return { cost: 18, legs: [{ kind: 'walk', to }] };
            },
        }));
        const { goTo } = await import('./packages/core/src/walk');
        const { createWorld } = await import('./packages/core/src/world');
        let ticks = 0;
        const listeners = new Set();
        const pos = { worldX: 3222, worldZ: 3218, level: 0 };
        const session = {
            tick: () => ticks,
            onTick: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a) => { if (a.type === 'walkTo') { pos.worldX = a.x; pos.worldZ = a.z; } return { success: true }; },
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
            bot: { walkTo: async (x, z) => { pos.worldX = x; pos.worldZ = z; return { success: true }; } },
        };
        const timer = setInterval(() => { ticks++; for (const l of [...listeners]) l(); }, 5);
        try {
            const world = { ...createWorld({ transports: [], doors: [], travel: [], pathLength: () => 5 }), offThread: true };
            const acct = { skills: { hitpoints: 50, defence: 40 }, varps: {}, items: [] };
            const r1 = await goTo(session, world, { x: 3237, z: 3218, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
            assert.equal(r1.ok, true);
            assert.equal(planCalls, 1);
            assert.equal(seenQueries[0].profile.defence, 40);

            pos.worldX = 3222; pos.worldZ = 3218;
            const r2 = await goTo(session, world, { x: 3237, z: 3218, level: 0 }, acct, { noHarmCheck: true, noFoodStage: true });
            assert.equal(r2.ok, true);
            assert.equal(planCalls, 1);
        } finally {
            clearInterval(timer);
        }
    `;
    const sub = Bun.spawnSync(['bun', '-e', probe], {
        cwd: process.cwd(),
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
        timeout: 20_000,
    });
    if (sub.exitCode !== 0) throw new Error(sub.stderr.toString() + sub.stdout.toString());
});

test('OPT-004: fareFloatNeed relaxes bank search to 40t when detour > 2x bank walk, and planTripOutcome prefers lowerBounds', () => {
    const toll: Travel = {
        id: 'gate:toll', kind: 'gate', name: 'Toll', from: { x: 3050, z: 3200, level: 0 }, to: { x: 3052, z: 3200, level: 0 },
        coins: 10, needs: [], runes: [], run: { how: 'gate', loc: 'gate', action: 'Open', at: { x: 3051, z: 3200, level: 0 }, choices: [] }, cost: 8,
    };
    const bank30 = { x: 3030, z: 3200, level: 0 };
    // Start at (3000, 3200), bank at (3030, 3200) is 30t away (> 12t FLOAT_BANK_TILES, <= 40t RELAXED_FLOAT_BANK_TILES).
    const relaxed = fareFloatNeed({
        from: { x: 3000, z: 3200, level: 0 },
        to: { x: 3080, z: 3200, level: 0 },
        held: 0,
        bankCoins: 1000,
        coinSlot: true,
        travel: [toll],
        crossings: [],
        banks: [bank30],
        detourTiles: 180,
    });
    expect(relaxed?.bank).toEqual(bank30);
    expect(relaxed?.fare).toBe(10);

    // Without large detour (> 2 * 30 = 60), bank at 30t is NOT relaxed.
    const strict = fareFloatNeed({
        from: { x: 3000, z: 3200, level: 0 },
        to: { x: 3080, z: 3200, level: 0 },
        held: 0,
        bankCoins: 1000,
        coinSlot: true,
        travel: [toll],
        crossings: [],
        banks: [bank30],
        detourTiles: 50,
    });
    expect(strict).toBeNull();

    // lowerBounds overrides raw Chebyshev river-crossing ranking.
    const start: Tile = { x: 3200, z: 3200, level: 0 };
    const goal: Tile = { x: 3210, z: 3200, level: 0 };
    const closeAcrossRiver: Tile = { x: 3202, z: 3200, level: 0 };
    const sameSideBridgeBank: Tile = { x: 3230, z: 3200, level: 0 };
    const searched: Tile[] = [];
    const fakeWorld: any = {
        lowerBounds: () => ({
            fromStart: (b: Tile) => (b.x === closeAcrossRiver.x ? 250 : 30),
            toGoal: (b: Tile) => (b.x === closeAcrossRiver.x ? 250 : 20),
        }),
        route: (from: Tile, to: Tile) => {
            searched.push(to);
            if (from.x === start.x && to.x === goal.x) return { ok: true, cost: 120, legs: [{ kind: 'walk', to }] };
            if (to.x === closeAcrossRiver.x) return { ok: false, reason: 'no_route' };
            return { ok: true, cost: 20, legs: [{ kind: 'walk', to }] };
        },
    };
    const out = planTripOutcome(
        fakeWorld,
        start,
        goal,
        { skills: {}, varps: {}, items: [], coins: 0 },
        { coins: 1000, items: {} },
        [closeAcrossRiver, sameSideBridgeBank],
        1,
    );
    expect(out.plan?.bank?.at).toEqual(sameSideBridgeBank);
    expect(searched.find(t => t.x !== goal.x)).toEqual(sameSideBridgeBank);
});

test('OPT-004: takeItems falls back to bot.withdrawItem on unresolved bankWithdraw, and travelLeg re-dispatches wandering boat NPC', async () => {
    let ticks = 0;
    const listeners = new Set<() => void>();
    let withdrawCalls = 0;
    let invCount = 0;
    let bankCount = 10;
    let bankGen = 1;
    const bankerSession: any = {
        tick: () => ticks,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => ({ generation: bankGen, items: bankCount > 0 ? [{ id: 995, count: bankCount }] : [] }),
        direct: async () => ({ success: false }),
        sdk: {
            getState: () => ({
                inGame: true,
                inventory: invCount > 0 ? [{ id: 995, count: invCount, slot: 0 }] : [],
                bank: { isOpen: true, items: [{ id: 995, slot: 0, count: bankCount }] },
            }),
        },
        bot: {
            openBank: async () => ({ success: true }),
            withdrawItem: async (_row: any, count: number) => {
                withdrawCalls++;
                bankCount -= count;
                invCount += count;
                bankGen++;
                return { success: true };
            },
            closeBank: async () => ({ success: true }),
        },
    };
    const timer = setInterval(() => { ticks++; for (const l of [...listeners]) l(); }, 5);
    try {
        const res = await takeItems(bankerSession, 10, {}, async n => {
            const end = ticks + n;
            while (ticks < end) await Bun.sleep(5);
        });
        expect(res.ok).toBe(true);
        expect(withdrawCalls).toBe(1);
        expect(invCount).toBe(10);

        // Boat NPC re-dispatch + safe d.options[0]?.index ?? 0 fallback.
        let pos = { worldX: 3047, worldZ: 3234, level: 0 };
        let npcClicks = 0;
        let dialogPicked = -1;
        let dialogOpen = false;
        const boatSession: any = {
            tick: () => ticks,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => {
                if (a.type === 'interactNpc') {
                    npcClicks++;
                    if (npcClicks >= 2) dialogOpen = true;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    inGame: true,
                    player: { ...pos },
                    nearbyNpcs: [{ index: 1, id: 380, name: 'Captain Barnaby', x: 3047, z: 3235, distance: 1, reachable: true }],
                    inventory: [{ id: 995, count: 30 }],
                }),
                getDialog: () => dialogOpen
                    ? { isOpen: true, isWaiting: false, options: [{ index: 0, text: 'Click here to continue' }] }
                    : null,
                sendClickDialog: async (idx: number) => {
                    dialogPicked = idx;
                    dialogOpen = false;
                    pos = { worldX: 2683, worldZ: 3271, level: 0 };
                    return { success: true };
                },
            },
        };
        const boatTravel: Travel = {
            id: 'npc:captain_barnaby',
            kind: 'boat',
            name: 'Captain Barnaby to Ardougne',
            from: { x: 3047, z: 3234, level: 0 },
            to: { x: 2683, z: 3271, level: 0 },
            coins: 30,
            needs: [],
            runes: [],
            run: { how: 'npc', npc: 'Captain Barnaby', npcId: 380, op: 1, options: [] },
            cost: 40,
        };
        const legRes = await travelLeg(boatSession, {
            kind: 'travel',
            travel: boatTravel,
            at: boatTravel.from,
            to: boatTravel.to,
        }, {});
        expect(legRes.ok).toBe(true);
        expect(npcClicks).toBeGreaterThanOrEqual(2);
        expect(dialogPicked).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('OPT-005: loadTravel enables magic_strung_lyre, preserves games_necklace, and unlocks item/failure shortcuts', () => {
    const travel = loadTravel('');
    const lyre = travel.find(t => t.id.startsWith('item:magic_strung_lyre'));
    expect(lyre).toBeDefined();
    expect(lyre!.run).toEqual({ how: 'rub', items: ['magic_strung_lyre'], option: 'Rellekka', op: 1 });
    expect(lyre!.to).toEqual({ x: 2662, z: 3644, level: 0 });
    expect(travelAllowed(lyre!, { skills: {}, varps: { viking: 10 }, items: ['magic_strung_lyre'] })).toBe(true);
    expect(travelAllowed(lyre!, { skills: {}, varps: { viking: 0 }, items: ['magic_strung_lyre'] })).toBe(false);

    const games = travel.find(t => t.id.startsWith('jewellery:games_necklace'));
    expect(games).toBeDefined();

    const hero = travel.find(t => t.id.startsWith('loc:herorockslide'));
    expect(hero).toBeDefined();
    expect(hero!.needs.some(n => 'held' in n && n.orWorn === true)).toBe(true);
    expect(travelAllowed(hero!, { skills: { mining: 50 }, varps: {}, items: [], worn: ['bronze_pickaxe'] })).toBe(true);
    expect(travelAllowed(hero!, { skills: { mining: 50 }, varps: {}, items: [] })).toBe(false);
    expect(itemsFor([{ kind: 'travel', travel: hero!, at: hero!.from, to: hero!.to }], { bronze_pickaxe: 1 }, ['bronze_pickaxe'], [])).toEqual({});

    const paramaya = travel.find(t => t.id.startsWith('loc:paramayaladderup'));
    expect(paramaya).toBeDefined();
    expect(paramaya!.needs).toContainEqual({ held: 'paramayaticket', count: 1 });

    const ledge = travel.find(t => t.id.startsWith('loc:balancing_ledge3'));
    expect(ledge?.slipDamage).toEqual({ percent: 20, plus: 0 });
    expect(ledge?.lands).toEqual([{ x: 2578, z: 9580, level: 0 }]);

    const zqLogsInTravel = travel.filter(t => t.id.startsWith('loc:zq_logbalance@'));
    expect(zqLogsInTravel).toHaveLength(0);
    const zqLogsInGraph = loadNavigationGraph().travel.filter(t => t.id.startsWith('loc:zq_logbalance@'));
    expect(zqLogsInGraph).toHaveLength(2);
});

test('OPT-006: walkPath recharges at passing altar up to 14t with non-empty clear squares when prayer <= 65% and skips square-blocked altars', async () => {
    // 1) Non-empty squares that do not block the path to an altar 12t away still allow recharge at <= 65% prayer.
    let x = 3236, z = 3206, clickX = 3236, clickZ = 3206, prayerPoints = 20;
    const listeners = new Set<() => void>();
    const prayed: string[] = [];
    const altarLoc: PathLoc = { id: 409, x: 3248, z: 3205, name: 'Altar', optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] };
    const safeSquareDeps: PathDeps = {
        pos: () => ({ x, z, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: (tx, tz) => { clickX = tx; clickZ = tz; },
        interactLoc: (l) => {
            clickX = l.x - 1;
            clickZ = l.z;
            prayed.push(`${l.x},${l.z}`);
        },
        locs: () => [altarLoc],
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
        hunters: () => [{ x: 3255, z: 3220, r: 2 }],
        prayer: () => ({ points: prayerPoints, max: 80 }),
        inCombat: () => false,
        inWilderness: () => false,
    };
    const p = walkPath(safeSquareDeps, [{ x: 3260, z: 3206, tol: 1 }]);
    for (let i = 0; i < 60; i++) {
        const done = await Promise.race([p, Promise.resolve(null)]);
        if (done) {
            expect(done.ok).toBe(true);
            expect(prayerPoints).toBe(80);
            expect(prayed).toEqual(['3248,3205']);
            break;
        }
        x += Math.sign(clickX - x);
        z += Math.sign(clickZ - z);
        if (Math.max(Math.abs(x - altarLoc.x), Math.abs(z - altarLoc.z)) <= 1 && prayed.length > 0) prayerPoints = 80;
        for (const l of [...listeners]) l();
        if (i === 59) throw new Error('walkPath did not finish');
    }

    // 2) A hunter square covering the straight path to the altar prevents entering the altar tile.
    let bx = 3240, bz = 3206, bClickX = 3240;
    const blockedPrayed: string[] = [];
    const blockedListeners = new Set<() => void>();
    const blockedDeps: PathDeps = {
        pos: () => ({ x: bx, z: bz, level: 0 }),
        onTick: cb => { blockedListeners.add(cb); return () => blockedListeners.delete(cb); },
        walk: (tx) => { bClickX = tx; },
        interactLoc: (l) => { blockedPrayed.push(`${l.x},${l.z}`); },
        locs: () => [{ id: 409, x: 3244, z: 3214, name: 'Altar', optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }],
        plan: (_l, _f, to) => [{ x: to.x, z: to.z }],
        hunters: () => [{ x: 3242, z: 3210, r: 2 }],
        prayer: () => ({ points: 10, max: 80 }),
        inCombat: () => false,
        inWilderness: () => false,
    };
    const p2 = walkPath(blockedDeps, [{ x: 3250, z: 3206, tol: 1 }]);
    for (let i = 0; i < 30; i++) {
        const done = await Promise.race([p2, Promise.resolve(null)]);
        if (done) {
            expect(done.ok).toBe(true);
            expect(blockedPrayed).toHaveLength(0);
            return;
        }
        bx += Math.sign(bClickX - bx);
        for (const l of [...blockedListeners]) l();
    }
    throw new Error('blocked altar walk did not finish');
});
