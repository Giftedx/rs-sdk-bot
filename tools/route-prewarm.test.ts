import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PLACE_HUBS } from './ironman-travel';
import type { Tile } from '../packages/core/src/world';
import { stageRow,
    IRONMAN_SEED_BOT,
    IRONMAN_SEED_HUBS,
    collectPrewarmWalks,
    dropNearStarts,
    firstWalk,
    logRuns,
    defaultIronmanSeedAccount,
    ironmanSeedWalks,
    newestLogMs,
    prewarmCurrent,
    resolvePrewarmAccount,
    shouldYieldToLiveTraffic,
    slowWalks,
    statusAccount,
    statusPos,
    waitForRouteServiceIdle,
} from './route-prewarm';

test('the account of a status row keeps its levels, pack, quest stages, varps and unlocks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-'));
    try {
        writeFileSync(join(dir, 'Fixture.json'), JSON.stringify({
            skills: [{ name: 'Attack', level: 70, currentLevel: 68, xp: 1 }, { name: 'Hitpoints', level: 54, currentLevel: 54, xp: 1 }],
            inventory: [{ id: 995, name: 'Coins', count: 3 }],
            guildFacts: { questStages: { legendsquest: 2 }, varps: { 101: 5 }, unlocks: ['fairy_rings'] },
        }));
        const acct = await statusAccount('Fixture', [join(dir, 'missing'), dir]);
        expect(acct).toMatchObject({ skills: { attack: 68, hitpoints: 54 }, coins: 3, questStages: { legendsquest: 2 }, varps: { 101: 5 }, unlocks: ['fairy_rings'] });
        expect(await statusAccount('Nobody', [dir])).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a prewarm plans under the same route-service plan key as the live walk of the same account', async () => {
    // A status row written from a live session (status.ts: skills, combat, quests, guildFacts) gives the account that
    // door-policy.ts accountForSdk gives that session, so a prewarmed plan is the one the live walk asks for.
    const [{ accountForSdk, registerRouteActor }, { setEquipmentObserved }, { guildActorFacts }, { questDefinitions, questFlags }, { planCacheKey, routeItemNames }, { getKnownDoorFacts, loadNavigationGraph }] = await Promise.all([
        import('../packages/core/src/door-policy'), import('../packages/core/src/container-observation'), import('../packages/core/src/guild-facts'),
        import('../packages/core/src/quest-status'), import('../packages/core/src/plan-cache'), import('../packages/core/src/world'),
    ]);
    const state = {
        player: { worldX: 3092, worldZ: 3243, level: 0, combatLevel: 126 },
        skills: [{ name: 'Magic', level: 98, baseLevel: 98, experience: 1 }, { name: 'Hitpoints', level: 99, baseLevel: 99, experience: 1 }, { name: 'Attack', level: 99, baseLevel: 99, experience: 1 }],
        inventory: [{ id: 995, name: 'Coins', count: 1000 }, { id: 563, name: 'Law rune', count: 1 }],
        equipment: [{ id: 1381, name: 'Staff of air', count: 1, slot: 3 }],
    };
    const client = { ingame: true, ifType: () => ({ colour: 0x00f800 }) };
    const sdk = { getState: () => state };
    registerRouteActor(sdk, client);
    setEquipmentObserved(client, true);
    const live = accountForSdk(sdk);
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-'));
    try {
        writeFileSync(join(dir, 'Live.json'), JSON.stringify({
            combat: state.player.combatLevel,
            skills: state.skills.map(k => ({ name: k.name, level: k.baseLevel, currentLevel: k.level, xp: k.experience })),
            inventory: state.inventory, equipment: state.equipment, equipmentObserved: true,
            quests: questFlags(client), guildFacts: guildActorFacts(client, state),
        }));
        const prewarm = await statusAccount('Live', [dir]);
        expect(prewarm).not.toBeNull();
        // Every quest is complete: the live account holds a completion unlock for each, and so does the prewarm.
        expect(live.unlocks?.length ?? 0).toBeGreaterThan(questDefinitions().length / 2);
        expect([...prewarm!.unlocks].sort()).toEqual([...live.unlocks ?? []].sort());
        expect(prewarm!.combatLevel).toBe(126);
        const nav = loadNavigationGraph();
        const graph = { travel: nav.travel, transports: nav.transports as Parameters<typeof planCacheKey>[0]['transports'], doors: getKnownDoorFacts() };
        const items = routeItemNames(graph);
        const req = { from: { x: 3092, z: 3243, level: 0 }, to: { x: 2664, z: 3339, level: 0 }, stock: { coins: 5000, items: { airrune: 175, lawrune: 3 } } };
        expect(planCacheKey(graph, items, { ...req, acct: prewarm! })).toBe(planCacheKey(graph, items, { ...req, acct: live }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('slow walks are the planned and unplanned walks over the bound, one row for each start and goal, slowest first', () => {
    const log = [
        'START shop-buyer Abracadickra profile=archeryshop2 coins=3',
        'WALK_NO_ROUTE {"from":{"x":3221,"z":3220,"level":0},"to":{"x":2809,"z":3441,"level":0},"ms":45866,"budgetMs":45000,"bank":true,"coins":3}',
        'WALK_NO_ROUTE {"from":{"x":3221,"z":3220,"level":0},"to":{"x":2809,"z":3441,"level":0},"ms":45463,"budgetMs":45000,"bank":true,"coins":3}',
        '  | WALK_PLAN_SLOW {"from":{"x":3185,"z":3436,"level":0},"to":{"x":2655,"z":3283,"level":0},"ms":12000,"budgetMs":45000,"cost":700,"bank":false}',
        'WALK_NO_ROUTE {"from":{"x":3222,"z":3218,"level":0},"to":{"x":3225,"z":3218,"level":0},"ms":51,"budgetMs":45000,"bank":true,"coins":3}',
        'WALK_NO_ROUTE {"from":{"x":1,"z":2},"to":{"x":3,"z":4,"level":0},"ms":60000}',
        'WALK_NO_ROUTE not json',
    ].join('\n');
    expect(slowWalks(log, 'Abracadickra', 5000)).toEqual([
        { bot: 'Abracadickra', from: { x: 3221, z: 3220, level: 0 }, to: { x: 2809, z: 3441, level: 0 }, ms: 45866 },
        { bot: 'Abracadickra', from: { x: 3185, z: 3436, level: 0 }, to: { x: 2655, z: 3283, level: 0 }, ms: 12000 },
    ]);
});

test('shouldYieldToLiveTraffic and waitForRouteServiceIdle back off while live bots use route-service', async () => {
    expect(shouldYieldToLiveTraffic(null)).toBe(false);
    expect(shouldYieldToLiveTraffic({ liveInFlight: 0, liveQueueDepth: 0, planInFlight: 1, queueDepth: 2 })).toBe(false);
    expect(shouldYieldToLiveTraffic({ liveInFlight: 1, liveQueueDepth: 0 })).toBe(true);
    expect(shouldYieldToLiveTraffic({ liveInFlight: 0, liveQueueDepth: 1 })).toBe(true);
    // Fallback when talking to a service without liveInFlight fields.
    expect(shouldYieldToLiveTraffic({ planInFlight: 1, queryInFlight: 0, queueDepth: 0 })).toBe(true);
    expect(shouldYieldToLiveTraffic({ planInFlight: 0, queryInFlight: 0, queueDepth: 0 })).toBe(false);

    let clock = 10_000;
    let poll = 0;
    const sleeps: number[] = [];
    const res = await waitForRouteServiceIdle(
        async () => (++poll <= 2 ? { liveInFlight: 1, liveQueueDepth: 0 } : { liveInFlight: 0, liveQueueDepth: 0 }),
        {
            deadlineMs: 30_000,
            baseBackoffMs: 100,
            maxBackoffMs: 500,
            now: () => clock,
            sleep: async ms => { sleeps.push(ms); clock += ms; },
        },
    );
    expect(res).toEqual({ ready: true, yields: 2 });
    expect(sleeps).toEqual([100, 200]);

    // Stops cleanly when deadline expires while live bots remain busy.
    let clock2 = 10_000;
    const sleeps2: number[] = [];
    const expired = await waitForRouteServiceIdle(
        async () => ({ liveInFlight: 2, liveQueueDepth: 1 }),
        {
            deadlineMs: 10_250,
            baseBackoffMs: 100,
            maxBackoffMs: 500,
            now: () => clock2,
            sleep: async ms => { sleeps2.push(ms); clock2 += ms; },
        },
    );
    expect(expired).toEqual({ ready: false, yields: 2 });
    expect(sleeps2).toEqual([100, 150]);
});

test('ironmanSeedWalks derives hub and slow-leg seed walks from PLACE_HUBS and landmarks', () => {
    const seeds = ironmanSeedWalks();
    expect(seeds.length).toBeGreaterThan(20);
    const keys = new Set(seeds.map(w => `${w.from.x},${w.from.z}>${w.to.x},${w.to.z}`));
    expect(keys.size).toBe(seeds.length);
    const pair = (a: string, b: string) =>
        `${IRONMAN_SEED_HUBS[a]!.x},${IRONMAN_SEED_HUBS[a]!.z}>${IRONMAN_SEED_HUBS[b]!.x},${IRONMAN_SEED_HUBS[b]!.z}`;

    expect(IRONMAN_SEED_HUBS.ardougne).toEqual(PLACE_HUBS.ardougne!);
    expect(IRONMAN_SEED_HUBS.falador).toEqual(PLACE_HUBS.falador!);
    expect(keys.has(pair('ardougne', 'falador'))).toBe(true);
    expect(keys.has(pair('falador', 'ardougne'))).toBe(true);
    expect(keys.has(pair('falador', 'lumbridge'))).toBe(true);
    expect(keys.has(pair('wizards-tower', 'ardougne'))).toBe(true);
    expect(keys.has(pair('gnome-stronghold', 'ardougne'))).toBe(true);
    expect(keys.has(pair('draynor', 'varrock'))).toBe(true);
    expect(keys.has(pair('draynor', 'falador'))).toBe(true);
    expect(keys.has(pair('draynor', 'catherby'))).toBe(true);
    expect(keys.has(pair('lighthouse-bridge', 'seers'))).toBe(true);
    expect(keys.has(pair('port-sarim', 'yanille'))).toBe(true);
    expect(keys.has(pair('taverley', 'falador'))).toBe(true);
});

test('collectPrewarmWalks seeds Ironman legs on empty/missing logs and with --ironman, without duplicating log walks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-seed-'));
    try {
        const missingLogs = join(dir, 'missing');
        const emptySeed = collectPrewarmWalks({ logsDir: missingLogs, hours: 24, minMs: 5000 });
        expect(emptySeed.length).toBe(ironmanSeedWalks().length);

        const logsDir = join(dir, 'logs');
        const ard = PLACE_HUBS.ardougne!;
        const fal = PLACE_HUBS.falador!;
        mkdirSync(logsDir, { recursive: true });
        writeFileSync(join(logsDir, 'sample.log'), [
            `WALK_PLAN_SLOW ${JSON.stringify({ from: ard, to: fal, ms: 22_000 })}`,
            'WALK_NO_ROUTE {"from":{"x":3222,"z":3218,"level":0},"to":{"x":3225,"z":3218,"level":0},"ms":100}',
        ].join('\n'));

        const withoutFlag = collectPrewarmWalks({ logsDir, hours: 24, minMs: 5000, ironman: false });
        expect(withoutFlag).toEqual([{ bot: 'sample', from: ard, to: fal, ms: 22_000 }]);

        const withFlag = collectPrewarmWalks({ logsDir, hours: 24, minMs: 5000, ironman: true });
        expect(withFlag[0]).toEqual({ bot: 'sample', from: ard, to: fal, ms: 22_000 });
        expect(withFlag.length).toBe(ironmanSeedWalks().length);

        const fallbackAcct = await resolvePrewarmAccount(IRONMAN_SEED_BOT, [join(dir, 'no-status')]);
        expect(fallbackAcct).toEqual(defaultIronmanSeedAccount());
        expect(await resolvePrewarmAccount('MissingBot', [join(dir, 'no-status')])).toBeNull();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('collectPrewarmWalks reads Ironman stage logs and names the walk by the START line account', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-stage-'));
    try {
        const fleet = join(dir, 'swarm-logs');
        const stages = join(dir, 'stage-logs');
        mkdirSync(fleet, { recursive: true });
        mkdirSync(stages, { recursive: true });
        const from = { x: 2556, z: 3334, level: 0 }, to = { x: 2946, z: 3368, level: 0 };
        writeFileSync(join(stages, 'plan-53-regicide.log'), [
            '=== [2026-12-11T13:52:52.117Z] START plan-53-regicide account=IronHaggis release=759872dc5aaa freeGB=14.33 ===',
            `WALK_PLAN_SLOW ${JSON.stringify({ from, to, ms: 15164, budgetMs: 15000, cost: 380, bank: false })}`,
        ].join('\n'));
        expect(collectPrewarmWalks({ logsDir: [fleet, stages], hours: 24, minMs: 5000 })).toEqual([{ bot: 'IronHaggis', from, to, ms: 15164 }]);
        // A live login prewarms only its own walks, by account name in any case.
        expect(collectPrewarmWalks({ logsDir: [fleet, stages], hours: 24, minMs: 5000, bots: ['ironhaggis'] })).toEqual([{ bot: 'IronHaggis', from, to, ms: 15164 }]);
        expect(collectPrewarmWalks({ logsDir: [fleet, stages], hours: 24, minMs: 5000, bots: ['IronKilt'] })).toEqual(ironmanSeedWalks());
        // Another account's walk in a row this account runs next counts at any age, planned for this account.
        expect(collectPrewarmWalks({ logsDir: [fleet, stages], hours: 24, minMs: 5000, bots: ['IronKilt'], rows: ['regicide'], as: 'IronKilt' }))
            .toEqual([{ bot: 'IronKilt', from, to, ms: 15164, row: 0 }]);
        expect(collectPrewarmWalks({ logsDir: [fleet, stages], hours: 24, minMs: 5000, bots: ['IronKilt'], rows: ['dragon-slayer'], as: 'IronKilt' })).toEqual(ironmanSeedWalks());
        expect(stageRow('plan-53-regicide')).toBe('regicide');
        expect(stageRow('manual-69b-body-talisman')).toBe('body-talisman');
        expect(logRuns('no header', 'Abracadickra.log')).toEqual([{ account: 'Abracadickra', text: 'no header' }]);
        // A later run of the same stage by another account: each walk takes the account of its own run.
        const other = { x: 3029, z: 3217, level: 0 };
        writeFileSync(join(stages, 'plan-53-regicide.log'), [
            '=== [2026-12-10T10:00:00.000Z] START plan-53-regicide account=IrnBru release=aaaaaaaaaaaa freeGB=14 ===',
            `WALK_PLAN_SLOW ${JSON.stringify({ from: other, to, ms: 9000 })}`,
            '=== [2026-12-11T13:52:52.117Z] START plan-53-regicide account=IronHaggis release=759872dc5aaa freeGB=14.33 ===',
            `WALK_PLAN_SLOW ${JSON.stringify({ from, to, ms: 15164 })}`,
        ].join('\n'));
        expect(collectPrewarmWalks({ logsDir: [stages], hours: 24, minMs: 5000 })).toEqual([
            { bot: 'IronHaggis', from, to, ms: 15164 },
            { bot: 'IrnBru', from: other, to, ms: 9000 },
        ]);
        // live-runner.ts writes each account's stage logs to its own folder (stage-logs.ts); the shared logs stay readable.
        const third = { x: 3100, z: 3100, level: 0 };
        mkdirSync(join(stages, 'IronKilt'), { recursive: true });
        writeFileSync(join(stages, 'IronKilt', 'plan-53-regicide.log'), [
            '=== [2026-12-12T10:00:00.000Z] START plan-53-regicide account=IronKilt release=bbbbbbbbbbbb freeGB=14 ===',
            `WALK_PLAN_SLOW ${JSON.stringify({ from: third, to, ms: 12000 })}`,
        ].join('\n'));
        expect(collectPrewarmWalks({ logsDir: [stages], hours: 24, minMs: 5000 })).toEqual([
            { bot: 'IronHaggis', from, to, ms: 15164 },
            { bot: 'IronKilt', from: third, to, ms: 12000 },
            { bot: 'IrnBru', from: other, to, ms: 9000 },
        ]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('with next rows, a prewarm takes no walk of a stage row the account has passed, and plans the first row first', () => {
    // HaggisIron before plan-24: 25 of its 31 prewarm walks came from its own Dragon Slayer, Dig Site and Knight's Sword
    // runs, and the last Shilo Village walk got no budget.
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-rows-'));
    try {
        const t = (x: number, z: number) => ({ x, z, level: 0 });
        const slow = (from: Tile, to: Tile, ms: number) => `WALK_PLAN_SLOW ${JSON.stringify({ from, to, ms, budgetMs: 15000, reason: 'live wait limit' })}`;
        writeFileSync(join(dir, 'plan-22-dragon-slayer.log'), [
            '=== [2026-12-16T10:00:00.000Z] START plan-22-dragon-slayer account=HaggisIron release=aaaaaaaaaaaa freeGB=14 ===',
            slow(t(2823, 3449), t(3087, 3409), 10560),
        ].join('\n'));
        writeFileSync(join(dir, 'plan-28-shilo-village.log'), [
            '=== [2026-12-15T10:00:00.000Z] START plan-28-shilo-village account=IronKilt release=aaaaaaaaaaaa freeGB=14 ===',
            slow(t(2574, 3331), t(2598, 3211), 9000),
        ].join('\n'));
        writeFileSync(join(dir, 'plan-27-sea-slug.log'), [
            '=== [2026-12-15T09:00:00.000Z] START plan-27-sea-slug account=IronKilt release=aaaaaaaaaaaa freeGB=14 ===',
            slow(t(2639, 3172), t(2717, 3302), 5000),
        ].join('\n'));
        writeFileSync(join(dir, 'plan-24-wc-3t-draynor.log'), [
            '=== [2026-12-16T11:00:00.000Z] START plan-24-wc-3t-draynor account=HaggisIron release=aaaaaaaaaaaa freeGB=14 ===',
            slow(t(3092, 3244), t(3080, 3237), 2500),
        ].join('\n'));
        const walks = collectPrewarmWalks({ logsDir: dir, hours: 24, minMs: 2000, bots: ['HaggisIron'], rows: ['wc-3t-draynor', 'sea-slug', 'shilo-village'], as: 'HaggisIron' });
        expect(walks.map(w => [w.from.x, w.row])).toEqual([[3092, 0], [2639, 1], [2574, 2]]);
        // With no rows, the account's own recent walks count as before.
        expect(collectPrewarmWalks({ logsDir: dir, hours: 24, minMs: 2000, bots: ['HaggisIron'] }).map(w => w.from.x).sort()).toEqual([2823, 3092]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the sea-slug start walk after Draynor is a sweep search with no bank stock, as live HaggisIron waited for it', () => {
    // HaggisIron.log:7281 prewarmed this walk with the bank stock (25,087 ms, ok), and the live sweep then searched it
    // with none (HaggisIron.log:7434-7435), so the plan cache had no plan under the sweep's key and the account stood 15 s.
    const live = [
        'WALK_PLAN_SLOW {"from":{"x":3092,"z":3244,"level":0},"to":{"x":2641,"z":3171,"level":0,"src":"maps/m41_49.jm2:6554"},"ms":15000,"budgetMs":15000,"reason":"live wait limit"}',
        'QUEST_SWEEP_SPELL {"from":{"x":3092,"z":3244,"level":0},"to":{"x":2641,"z":3171,"level":0,"src":"maps/m41_49.jm2:6554"},"planned":false,"travel":false}',
    ];
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-seaslug-'));
    try {
        writeFileSync(join(dir, 'plan-27-sea-slug.log'), ['=== [2026-12-17T05:00:00.000Z] START plan-27-sea-slug account=HaggisIron release=aaaaaaaaaaaa freeGB=14 ===', ...live].join('\n'));
        const walks = collectPrewarmWalks({ logsDir: dir, hours: 24, minMs: 2000, bots: ['HaggisIron'], rows: ['wc-3t-draynor', 'sea-slug'], as: 'HaggisIron' });
        expect(walks).toEqual([{
            bot: 'HaggisIron', from: { x: 3092, z: 3244, level: 0 }, to: { x: 2641, z: 3171, level: 0, src: 'maps/m41_49.jm2:6554' } as Tile,
            ms: 15000, stock: false, row: 1,
        }]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the first walk of a stage run is its first walk line, with no bank stock for a sweep search', () => {
    const from = { x: 2945, z: 3368, level: 0 }, to = { x: 3046, z: 3236, level: 0 };
    const line = (kind: string, extra: object = {}) => `${kind} ${JSON.stringify({ from, to, ...extra })}`;
    expect(firstWalk(['START 2945 3368 0', line('COMBAT_END'), line('QUEST_SWEEP_SPELL', { planned: true }), line('WALK_PLAN_SLOW', { to: from })].join('\n')))
        .toEqual({ to, stock: false });
    expect(firstWalk(['WALK_FARE_FLOAT {"coins":30}', line('QUEST_SWEEP_BANK')].join('\n'))).toEqual({ to });
    expect(firstWalk(line('WALK_PLAN_SLOW', { ms: 2001, reason: 'live wait limit', stock: false }))).toEqual({ to, stock: false });
    expect(firstWalk([line('WALK_PLAN_SLOW', { ms: 2001, reason: 'live wait limit' }), line('QUEST_WALK_MULTIMODAL_SKIP')].join('\n'))).toEqual({ to, stock: false });
    expect(firstWalk('[live-runner][plan-51-legends-quest] ' + line('QUEST_TELEPORT_WALK'))).toEqual({ to });
    expect(firstWalk(['START 2945 3368 0', 'MILESTONE level15 25'].join('\n'))).toBeNull();
});

test('a prewarm plans the walk from the logout tile to the first goal of each past run of the next row, before every other walk', () => {
    // Stage runs that started with a login waited for their first plan in 45 of 85 runs: the start tile of that search
    // is the logout tile, which no logged walk had.
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-login-'));
    try {
        const t = (x: number, z: number) => ({ x, z, level: 0 });
        const logout = t(2860, 3492);
        const start = (stage: string, account: string) => `=== [2026-12-16T10:00:00.000Z] START ${stage} account=${account} release=aaaaaaaaaaaa freeGB=14 ===`;
        writeFileSync(join(dir, 'plan-51-legends-quest.log'), [
            start('plan-51-legends-quest', 'IronKilt'), 'START 2945 3368 0',
            `QUEST_SWEEP_SPELL ${JSON.stringify({ from: t(2945, 3368), to: t(3046, 3236), planned: true })}`,
            `WALK_PLAN_SLOW ${JSON.stringify({ from: t(3046, 3236), to: t(2879, 2951), ms: 9000, budgetMs: 15000, reason: 'live wait limit' })}`,
            start('plan-51-legends-quest', 'HaggisIron'), 'START 2613 3091 0',
            `QUEST_SWEEP_BANK ${JSON.stringify({ from: t(2613, 3091), to: t(2612, 3093) })}`,
            start('plan-51-legends-quest', 'HaggisIron'), 'START 2860 3492 0',
            `QUEST_SWEEP_BANK ${JSON.stringify({ from: logout, to: logout })}`,
        ].join('\n'));
        writeFileSync(join(dir, 'plan-52-pray-finish.log'), [
            start('plan-52-pray-finish', 'HaggisIron'),
            `WALK_PLAN_SLOW ${JSON.stringify({ from: t(3214, 3424), to: t(3097, 3468), ms: 4000, budgetMs: 15000, reason: 'live wait limit' })}`,
        ].join('\n'));
        const opts = { logsDir: dir, hours: 24, minMs: 2000, bots: ['HaggisIron'], rows: ['legends-quest', 'pray-finish'], as: 'HaggisIron' };
        const walks = collectPrewarmWalks({ ...opts, from: logout });
        expect(walks.slice(0, 2)).toEqual([
            { bot: 'HaggisIron', from: logout, to: t(3046, 3236), ms: 0, row: -1, stock: false },
            { bot: 'HaggisIron', from: logout, to: t(2612, 3093), ms: 0, row: -1 },
        ]);
        // Only the next row gives a login walk, and a goal on the logout tile is no walk.
        expect(walks.filter(w => w.row === -1)).toHaveLength(2);
        expect(walks.slice(2).map(w => [w.from.x, w.row])).toEqual([[3046, 0], [3214, 1]]);
        expect(collectPrewarmWalks(opts).some(w => w.row === -1)).toBe(false);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the logout tile is the position of the account status row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-pos-'));
    try {
        writeFileSync(join(dir, 'HaggisIron.json'), JSON.stringify({ name: 'HaggisIron', pos: { x: 3058, z: 3278, level: 0 } }));
        writeFileSync(join(dir, 'NoPos.json'), JSON.stringify({ name: 'NoPos' }));
        expect(statusPos('HaggisIron', [join(dir, 'missing'), dir])).toEqual({ x: 3058, z: 3278, level: 0 });
        expect(statusPos('NoPos', [dir])).toBeNull();
        expect(statusPos('Nobody', [dir])).toBeNull();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a live wait for a quest-sweep search is a search with no bank stock, and the prewarm plans it so', () => {
    const from = { x: 2823, z: 3449, level: 0 }, to = { x: 3087, z: 3409, level: 0 };
    const wait = (extra: object = {}) => `WALK_PLAN_SLOW ${JSON.stringify({ from, to, ms: 10560, budgetMs: 15000, reason: 'live wait limit', ...extra })}`;
    const sweep = `QUEST_SWEEP_SPELL ${JSON.stringify({ from, to, planned: false, travel: false })}`;
    expect(slowWalks([wait(), sweep].join('\n'), 'HaggisIron', 2000)).toEqual([{ bot: 'HaggisIron', from, to, ms: 10560, stock: false }]);
    expect(slowWalks(wait({ stock: false }), 'HaggisIron', 2000)).toEqual([{ bot: 'HaggisIron', from, to, ms: 10560, stock: false }]);
    expect(slowWalks([wait({ stock: true }), sweep].join('\n'), 'HaggisIron', 2000)).toEqual([{ bot: 'HaggisIron', from, to, ms: 10560 }]);
    // A goTo wait (WALK_ROUTE_INFRA after it) keeps the bank stock.
    expect(slowWalks([wait(), `WALK_ROUTE_INFRA ${JSON.stringify({ reason: 'timeout', from, to })}`].join('\n'), 'HaggisIron', 2000))
        .toEqual([{ bot: 'HaggisIron', from, to, ms: 10560 }]);
    // A sweep line for another goal says nothing about this wait.
    expect(slowWalks([wait(), sweep.replace('3087', '3088')].join('\n'), 'HaggisIron', 2000)).toEqual([{ bot: 'HaggisIron', from, to, ms: 10560 }]);
});

test('route-prewarm CLI --dry --ironman with empty logs never emits PREWARM walks=0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-cli-'));
    try {
        const proc = Bun.spawn(
            [process.execPath, 'tools/route-prewarm.ts', '--logs', dir, '--ironman', '--force', '--dry'],
            { cwd: resolve(import.meta.dir, '..'), stdout: 'pipe', stderr: 'pipe', windowsHide: true },
        );
        const [code, stdout, stderr] = await Promise.all([
            proc.exited,
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
        ]);
        expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
        expect(stdout).not.toContain('PREWARM walks=0');
        expect(stdout).toMatch(/PREWARM walks=\d+/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the window of a log folder ends at its newest log, so an account offline for days keeps its last run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-window-'));
    try {
        const from = { x: 3092, z: 3243, level: 0 }, to = { x: 2664, z: 3339, level: 0 }, early = { x: 2618, z: 3332, level: 0 };
        const day = 86_400;
        const now = Date.now() / 1000;
        writeFileSync(join(dir, 'plan-66-magic-curse-99.log'), [
            '=== [2026-12-11T19:58:53.551Z] START plan-66-magic-curse-99 account=IronHaggis release=52ea24378d66 freeGB=8.83 ===',
            `WALK_NO_ROUTE ${JSON.stringify({ from, to, ms: 6036, budgetMs: 6000, bank: true, coins: 1000, why: 'budget' })}`,
            `WALK_PLAN_SLOW ${JSON.stringify({ from: early, to: from, ms: 2598 })}`,
        ].join('\n'));
        writeFileSync(join(dir, 'plan-40-old.log'), [
            '=== [2026-12-01T10:00:00.000Z] START plan-40-old account=IronHaggis release=aaaaaaaaaaaa freeGB=14 ===',
            `WALK_PLAN_SLOW ${JSON.stringify({ from: early, to, ms: 9000 })}`,
        ].join('\n'));
        utimesSync(join(dir, 'plan-66-magic-curse-99.log'), now - 3 * day, now - 3 * day);
        utimesSync(join(dir, 'plan-40-old.log'), now - 5 * day, now - 5 * day);
        expect(collectPrewarmWalks({ logsDir: dir, hours: 24, minMs: 2000 })).toEqual([
            { bot: 'IronHaggis', from, to, ms: 6036 },
            { bot: 'IronHaggis', from: early, to: from, ms: 2598 },
        ]);
        expect(Math.round(newestLogMs([dir, join(dir, 'missing')]) / 1000)).toBe(Math.round(now - 3 * day));
        expect(newestLogMs([join(dir, 'missing')])).toBe(0);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a prewarm on this HEAD is current only when it ran after the newest log', () => {
    expect(prewarmCurrent({ head: 'h1', at: 2000 }, 'h1', 1000)).toBe(true);
    expect(prewarmCurrent({ head: 'h1', at: 2000 }, 'h1', 3000)).toBe(false);
    expect(prewarmCurrent({ head: 'h0', at: 2000 }, 'h1', 1000)).toBe(false);
    expect(prewarmCurrent({ head: 'h1' }, 'h1', 0)).toBe(false);
    expect(prewarmCurrent(null, 'h1', 0)).toBe(false);
});

test('a prewarm drops a walk whose plan an earlier walk gives: the same account, goal and stock from a start 4 tiles away', () => {
    const t = (x: number, z: number, level = 0): Tile => ({ x, z, level });
    const goal = t(3263, 3405);
    const walks = [
        { bot: 'IronKilt', from: t(2934, 3219), to: goal, ms: 13160, stock: false as const },
        { bot: 'IronKilt', from: t(2938, 3215), to: goal, ms: 9000, stock: false as const },
        { bot: 'IronKilt', from: t(2939, 3219), to: goal, ms: 8000, stock: false as const },
        { bot: 'IronKilt', from: t(2934, 3219, 1), to: goal, ms: 7000, stock: false as const },
        { bot: 'IronKilt', from: t(2935, 3219), to: goal, ms: 6000 },
        { bot: 'IronKilt', from: t(2935, 3219), to: t(3263, 3406), ms: 5000, stock: false as const },
        { bot: 'HaggisIron', from: t(2935, 3219), to: goal, ms: 4000, stock: false as const },
    ];
    expect(dropNearStarts(walks).map(w => w.ms)).toEqual([13160, 8000, 7000, 6000, 5000, 4000]);
});

test('collectPrewarmWalks plans one walk for starts at most 4 tiles apart to one goal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'route-prewarm-near-'));
    try {
        const t = (x: number, z: number): Tile => ({ x, z, level: 0 });
        writeFileSync(join(dir, 'IronKilt.log'), [
            `WALK_PLAN_SLOW ${JSON.stringify({ from: t(2934, 3219), to: t(3263, 3405), ms: 13_160 })}`,
            `WALK_PLAN_SLOW ${JSON.stringify({ from: t(2936, 3222), to: t(3263, 3405), ms: 9_000 })}`,
            `WALK_PLAN_SLOW ${JSON.stringify({ from: t(2940, 3219), to: t(3263, 3405), ms: 8_000 })}`,
        ].join('\n'));
        const walks = collectPrewarmWalks({ logsDir: dir, hours: 24, minMs: 5000, ironman: false });
        expect(walks.map(w => w.ms)).toEqual([13_160, 8_000]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
