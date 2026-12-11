import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PLACE_HUBS } from './ironman-travel';
import {
    IRONMAN_SEED_BOT,
    IRONMAN_SEED_HUBS,
    collectPrewarmWalks,
    logRuns,
    defaultIronmanSeedAccount,
    ironmanSeedWalks,
    resolvePrewarmAccount,
    shouldYieldToLiveTraffic,
    slowWalks,
    statusAccount,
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
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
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
