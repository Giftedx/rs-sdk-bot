import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { loadIronmanActivities } from '../../packages/planner/src/ironman-schedule';
import { LIVE_SERVER, LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { afterLostRace, clearSiteWait, readSiteWait, writeSiteWait, CROWD_MEMORY_MS, DEFER_SITES, deferSiteOf, deferTarget, hardNeedsMet, HOLD_ROWS, holdsRow, isRowContested, leavesLostRace, judgeSite, lookAtSite, partWayStage, readSiteMemory, rowContestedError, siteDefers, siteRespawnMs, SPEED_ONLY_REQUIRES, WAITS_BEFORE_DEFER, waitsOutCrowd, withoutWaiting, writeSiteMemory } from './contested-defer';
import { rowDeferral } from './live-runner';
import { PLAN_ROWS, orderPlays, planOrderFor, planStages, usePlanAccount } from './plan-stages';

const rowsOf = (id: string) => { const spec = PLAN_ROWS[id]!; return 'steps' in spec ? spec.steps.map(s => s.text) : []; };

test('only the rune axe row defers', () => {
    expect([...DEFER_SITES]).toEqual(['heroes-runite']);
    expect(Object.keys(PLAN_ROWS).filter(id => deferSiteOf(rowsOf(id)))).toEqual(['rune-axe']);
});

test('the target is the first later row that can go first', () => {
    expect(deferTarget(['a', 'b', 'c', 'd'], 0, o => o.join('') !== 'bacd')).toBe(2);
    expect(deferTarget(['a', 'b'], 0, () => false)).toBe(-1);
    expect(deferTarget(['a'], 0, () => true)).toBe(-1);
    // Rows played before and rows after the run's cut stay around the changed part.
    const seen: string[] = [];
    deferTarget(['a', 'b', 'c'], 1, o => { seen.push(o.join('')); return true; }, { before: ['x'], after: ['y'] });
    expect(seen).toEqual(['xacby']);
});

describe('NotHaggis with both runite rocks held', () => {
    const order = planOrderFor('NotHaggis');
    const at = order.indexOf('rune-axe');
    const needs = new Map(loadIronmanActivities().map(a => [a.id, a.requires ?? []]));

    test('each deferral keeps an order that the planner accepts, and the rows that only cut faster with the axe go first', () => {
        const rows = [...order];
        const played: string[] = [];
        let i = at;
        for (; i < rows.length; i++) {
            const t = deferTarget(rows, i, o => orderPlays(o, SPEED_ONLY_REQUIRES));
            if (t < 0) break;
            const [row] = rows.splice(t, 1);
            rows.splice(i, 0, row!);
            played.push(row!);
            if (!SPEED_ONLY_REQUIRES[row!]) expect(needs.get(row!)).not.toContain('rune-axe');
        }
        expect(rows[i]).toBe('rune-axe');
        expect(played.slice(0, 3)).toEqual(['fletch-banked-willows', 'fletch-willow', 'craft-flax']);
        for (const user of Object.keys(SPEED_ONLY_REQUIRES)) {
            expect(needs.get(user)).toContain('rune-axe');
            expect(played).toContain(user);
        }
        // The planned order keeps the axe first: without the exception the same order does not play.
        expect(orderPlays(rows, SPEED_ONLY_REQUIRES)).toBe(true);
        expect(orderPlays(rows)).toBe(false);
        expect([...rows].sort()).toEqual([...order].sort());
    });

    test('the runner defers the stage on a resumed plan, also when its first stages passed and its last ones are cut', () => {
        const saved = process.env.IRONMAN_PLAN_ACCOUNT;
        try {
            usePlanAccount('NotHaggis');
            const stages = planStages();
            const first = stages.findIndex(s => s.id.endsWith('-rune-axe'));
            for (const plan of [stages.slice(first), stages.slice(first, first + 12)]) {
                const d = rowDeferral(plan, 0, stages);
                expect(d?.site).toBe('heroes-runite');
                expect(d!.target).toBeGreaterThan(0);
                expect(plan[d!.target]!.id).toMatch(/-fletch-banked-willows$/);
            }
            // With the rows that need no axe played, the next stage edge plays the willows, not a later quest row.
            const played = /-(fletch-banked-willows|craft-flax|smith-superheat-shop-99|smith-iron-furnace|qp-frem-ikov-misc)$/;
            const left = stages.slice(first).filter(s => !played.test(s.id));
            expect(left[rowDeferral(left, 0, stages)!.target]!.id).toMatch(/-fletch-willow$/);
            expect(rowDeferral(stages.slice(first), 1, stages)).toBeNull();
            // A restart goes on with the stage that it stopped in, before a nearer row and also at free rocks.
            const plan = stages.slice(first), flax = plan.findIndex(s => s.id.endsWith('-craft-flax'));
            expect(flax).toBeGreaterThan(1);
            expect(rowDeferral(plan, 0, stages, plan[flax]!.id)).toEqual({ site: 'heroes-runite', target: flax, hold: true, resume: true });
            // The willows need the banked bows first.
            expect(rowDeferral(plan, 0, stages, plan.find(s => s.id.endsWith('-fletch-willow'))!.id)).toMatchObject({ target: 1, resume: false });
            // The live restart: the willows stopped between their two steps.
            expect(rowDeferral(left, 0, stages, left[1]!.id)).toMatchObject({ target: 1, hold: true, resume: true });
            // Legends needs the axe, a passed stage is not in the plan, and the lost race of the axe row itself is no part-way stage.
            const legends = plan.find(s => s.id.endsWith('-legends-quest'))!.id;
            for (const id of [legends, stages[0]!.id, plan[0]!.id]) expect(rowDeferral(plan, 0, stages, id)).toMatchObject({ resume: false, target: 1 });
            expect(rowDeferral([stages[first]!], 0, stages)).toBeNull();
        } finally {
            if (saved === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT; else process.env.IRONMAN_PLAN_ACCOUNT = saved;
        }
    });

    test('with the willows cut the axe waits at a free site until family-crest is next, and never passes Legends', () => {
        const saved = process.env.IRONMAN_PLAN_ACCOUNT;
        try {
            usePlanAccount('NotHaggis');
            const stages = planStages(), rowOf = (id: string) => id.replace(/^plan-\d+-/, '');
            const first = stages.findIndex(s => s.id.endsWith('-rune-axe'));
            // The willows are still to cut: the axe goes first at a free site.
            expect(rowDeferral(stages.slice(first), 0, stages)!.hold).toBe(false);
            const cut = /-(fletch-banked-willows|fletch-willow|craft-flax|smith-superheat-shop-99|smith-iron-furnace)$/;
            const plan = stages.slice(first).filter(s => !cut.test(s.id));
            const held: string[] = [], contested: string[] = [];
            let i = 0;
            for (let d = rowDeferral(plan, i, stages); d; d = rowDeferral(plan, ++i, stages)) {
                const [next] = plan.splice(d.target, 1);
                plan.splice(i, 0, next!);
                (d.hold ? held : contested).push(rowOf(next!.id));
            }
            expect(held).toEqual(['magic-alch-lundail', 'arrows-own', 'qp-frem-ikov-misc', 'ranged-dragons', 'plague-city', 'watchtower',
                'biohazard', 'underground-pass', 'regicide', 'qp-troll-chain']);
            expect(contested.slice(0, 2)).toEqual(['family-crest', 'rune-mysteries']);
            expect(contested).not.toContain('legends-quest');
            expect(rowOf(plan[i]!.id)).toBe('rune-axe');
        } finally {
            if (saved === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT; else process.env.IRONMAN_PLAN_ACCOUNT = saved;
        }
    });

    test('with players at the rocks the axe goes behind the short rows, and waits there before a long grind', () => {
        const saved = process.env.IRONMAN_PLAN_ACCOUNT;
        try {
            for (const account of ['HaggisNew', 'HaggisAgain', 'NotHaggis']) {
                usePlanAccount(account);
                const stages = planStages(), rowOf = (id: string) => id.replace(/^plan-\d+-/, '');
                const plan = stages.slice(stages.findIndex(s => s.id.endsWith('-rune-axe')));
                const first: string[] = [];
                let i = 0;
                for (let d = rowDeferral(plan, i, stages); d; d = rowDeferral(plan, ++i, stages)) {
                    const [next] = plan.splice(d.target, 1);
                    plan.splice(i, 0, next!);
                    first.push(rowOf(next!.id));
                }
                expect(first).toContain('family-crest');
                for (const grind of ['slayer-99', 'rc-fire-yanille', 'legends-quest']) expect(first).not.toContain(grind);
            }
        } finally {
            if (saved === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT; else process.env.IRONMAN_PLAN_ACCOUNT = saved;
        }
        const { row, until } = HOLD_ROWS[0]!, ticks = (r: string) => ({ short: 900, long: 50_000 })[r];
        expect(waitsOutCrowd([row, 'long', until], 0, 1, ticks)).toBe(false);
        expect(waitsOutCrowd([row, 'short'], 0, 1, ticks)).toBe(false);
        expect(waitsOutCrowd([row, 'long'], 0, 1, ticks)).toBe(true);
        // A short row behind the row that needs the axe does not go first.
        expect(waitsOutCrowd([row, 'legends-quest', 'short'], 0, 2, ticks)).toBe(true);
        expect(waitsOutCrowd([row, 'unpriced'], 0, 1, ticks)).toBe(true);
        // A long row that stands before Legends does not move Legends.
        expect(waitsOutCrowd([row, 'long', 'legends-quest'], 0, 1, ticks)).toBe(false);
    });

    test('with players at the rocks the next account plays the Morytania quests first, and the axe waits right before Legends', () => {
        const saved = process.env.IRONMAN_PLAN_ACCOUNT;
        try {
            usePlanAccount('NextSafe');
            const stages = planStages(), rowOf = (id: string) => id.replace(/^plan-\d+-/, '');
            const plan = stages.slice(stages.findIndex(s => s.id.endsWith('-rune-axe')));
            const order = plan.slice(1).map(s => rowOf(s.id));
            let i = 0;
            for (let d = rowDeferral(plan, i, stages); d; d = rowDeferral(plan, ++i, stages)) {
                const [next] = plan.splice(d.target, 1);
                plan.splice(i, 0, next!);
            }
            // Each other row keeps its place.
            order.splice(order.indexOf('legends-quest'), 0, 'rune-axe');
            expect(plan.map(s => rowOf(s.id))).toEqual(order);
            expect(rowOf(plan[i - 1]!.id)).toBe('qp-morytania-chain');
        } finally {
            if (saved === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT; else process.env.IRONMAN_PLAN_ACCOUNT = saved;
        }
    });

    test('a plan cut before the hold row plays the axe, and Legends does not play without it', () => {
        const { row, until } = HOLD_ROWS[0]!;
        expect(holdsRow([row, 'arrows-own', until], 0, 1)).toBe(true);
        expect(holdsRow([row, 'arrows-own'], 0, 1)).toBe(false);
        expect(holdsRow([row, until], 0, 1)).toBe(false);
        expect(holdsRow([row, 'arrows-own', 'fletch-willow', until], 0, 1)).toBe(false);
        expect(hardNeedsMet(['legends-quest', 'rune-axe'])).toBe(false);
        expect(hardNeedsMet(order)).toBe(true);
    });

    test('a row that goes first does not ask for the 99s and quest points of the rows that wait', () => {
        const saved = process.env.IRONMAN_PLAN_ACCOUNT;
        try {
            usePlanAccount('NotHaggis');
            const stages = planStages(), stage = (row: string) => stages.find(s => s.args?.[1] === row)!;
            const flax = stage('craft-flax'), waiting = [stage('rune-axe'), stage('fletch-willow')];
            expect(flax.outputs.skillsAt99).toContain('Fletching');
            const first = withoutWaiting(flax, stages, waiting);
            expect(first.outputs.skillsAt99).toEqual(flax.outputs.skillsAt99!.filter(s => s !== 'Fletching'));
            expect(first.outputs.skillsAt99).toContain('Crafting');
            expect(first).toMatchObject({ id: flax.id, args: flax.args!, outputs: { qpAtLeast: flax.outputs.qpAtLeast! } });
            // Rows planned after it, and an order with no deferral, change nothing.
            expect(withoutWaiting(flax, stages, stages.slice(stages.indexOf(flax) + 1))).toBe(flax);
            // A waiting quest row takes its points out of a later row.
            const quest = stages.find((s, i) => i > 0 && (s.outputs.qpAtLeast ?? 0) > (stages[i - 1]!.outputs.qpAtLeast ?? 0))!;
            const gained = quest.outputs.qpAtLeast! - stages[stages.indexOf(quest) - 1]!.outputs.qpAtLeast!;
            expect(withoutWaiting(flax, stages, [quest]).outputs.qpAtLeast).toBe(flax.outputs.qpAtLeast! - gained);
        } finally {
            if (saved === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT; else process.env.IRONMAN_PLAN_ACCOUNT = saved;
        }
    });

    test('an order with the axe after a row that needs it does not play', () => {
        const bad = order.filter(r => r !== 'rune-axe');
        bad.splice(bad.indexOf('fletch-willow') + 1, 0, 'rune-axe');
        expect(orderPlays(bad)).toBe(false);
        expect(orderPlays(order)).toBe(true);
    });
});

test('the stage that a run stopped in is the last one it started, when it has not passed', () => {
    const cut = { status: 'failed', startedAt: '2030-01-01T06:32:20Z' }, axe = { status: 'failed', startedAt: '2030-01-01T04:00:00Z' };
    expect(partWayStage({ axe, cut, flax: { status: 'passed', startedAt: '2030-01-01T05:00:00Z' } })).toBe('cut');
    expect(partWayStage({ axe, cut: { ...cut, status: 'running' } })).toBe('cut');
    expect(partWayStage({ axe, cut: { ...cut, status: 'passed' } })).toBeNull();
    expect(partWayStage({ axe: { status: 'pending' } })).toBeNull();
});

const look = { site: 'heroes-runite' as const, account: 'NotHaggis', server: LIVE_SERVER, owned: () => ['helper'] };
const roster = async () => [[1, 'Treebeard', 2937, 9883, 0, 126], [2, 'Helper', 2940, 9884, 0, 3], [3, 'Away', 2935, 9890, 0, 126]] as never;
const elsewhere = async () => [[3, 'Away', 3200, 3200, 0, 126]] as never;
const down = async () => { throw Error('down'); };

test('a look gives the other players, or the reason why there is no roster', async () => {
    expect(await lookAtSite({ ...look, read: roster })).toEqual({ players: ['Treebeard'], rows: 3 });
    expect(await lookAtSite({ ...look, read: elsewhere })).toEqual({ players: [], rows: 1 });
    expect(await lookAtSite({ ...look, read: down })).toEqual({ error: 'down' });
    expect(await lookAtSite({ ...look, read: async () => [] })).toEqual({ error: 'empty roster' });
    expect(await lookAtSite({ ...look, server: 'localhost', read: roster })).toBeNull();
});

describe('the memory of a site', () => {
    const respawn = siteRespawnMs('heroes-runite'), empty = { players: [], rows: 900 }, crowd = { players: ['Jamesvale'], rows: 900 }, error = { error: 'down' };

    test('a site with no crowd before is free after one empty look, and after a feed fault', () => {
        expect(respawn).toBe(2400 * LIVE_TICK_MS);
        expect(judgeSite({}, empty, 0, respawn)).toEqual({ defer: false, why: 'free', memory: {} });
        expect(judgeSite({}, error, 0, respawn)).toMatchObject({ defer: false, why: 'feed-error-no-crowd' });
    });
    test('a site that was held is free only after one respawn of empty looks', () => {
        const held = judgeSite({}, crowd, 1000, respawn);
        expect(held).toEqual({ defer: true, why: 'players', memory: { heldAt: 1000, players: ['Jamesvale'] } });
        const first = judgeSite(held.memory, empty, 5000, respawn);
        expect(first).toMatchObject({ defer: true, why: 'held-before', memory: { emptySince: 5000 } });
        expect(judgeSite(first.memory, empty, 5000 + respawn - 1, respawn).defer).toBe(true);
        expect(judgeSite(first.memory, empty, 5000 + respawn, respawn)).toEqual({ defer: false, why: 'free', memory: {} });
        // A player seen between the two looks starts the time again.
        expect(judgeSite(first.memory, crowd, 9000, respawn).memory).toEqual({ heldAt: 9000, players: ['Jamesvale'] });
    });
    test('a feed fault beside a remembered crowd defers, and an old crowd does not', () => {
        expect(judgeSite({ heldAt: 0 }, error, 1000, respawn)).toMatchObject({ defer: true, why: 'feed-error' });
        expect(judgeSite({ heldAt: 0 }, error, CROWD_MEMORY_MS, respawn).defer).toBe(false);
        expect(judgeSite({ heldAt: 0 }, empty, CROWD_MEMORY_MS, respawn)).toMatchObject({ defer: false, why: 'free' });
    });
    test('a lost race keeps the wait of the worker', () => {
        const text = ['RUNITE_PLAYERS [{"name":"Based","x":2937,"z":9883},{"name":"Jamesvale","x":2940,"z":9884}]',
            'RESULT fail other wait_offline=5', 'RESULT fail Error: runite: depleted after 0t wait_offline=2402 contested site=heroes-runite'].join('\n');
        const lost = afterLostRace({ emptySince: 1 }, text, 'heroes-runite', 1000);
        expect(lost).toEqual({ heldAt: 1000, players: ['Based', 'Jamesvale'], waitUntil: 1000 + 2402 * LIVE_TICK_MS });
        expect(judgeSite(lost, empty, 2000, respawn)).toMatchObject({ defer: true, why: 'respawn' });
        expect(judgeSite(lost, error, 2000, respawn)).toMatchObject({ defer: true, why: 'respawn' });
        expect(afterLostRace({}, '', 'heroes-runite', 0).waitUntil).toBe(respawn);
    });
    test('the look reads and writes one file for all runs, logs each read, and reads again only before a login', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'site-memory-')), path = join(dir, 'sites.json'), lines: string[] = [];
        let t = 0, reads = 0;
        const run = (account: string, read: () => Promise<never>, extra = {}) =>
            siteDefers({ ...look, account, stage: 'plan-40-rune-axe', path, now: () => t, log: l => lines.push(l), read: () => { reads++; return read(); }, ...extra });
        try {
            expect(await run('NotHaggis', down as never)).toBe(false);
            expect(reads).toBe(2);
            expect(await run('NotHaggis', down as never, { readAgain: false })).toBe(false);
            expect(reads).toBe(3);
            expect(await run('NotHaggis', roster)).toBe(true);
            expect(readSiteMemory('heroes-runite', path)).toEqual({ heldAt: 0, players: ['Treebeard'] });
            t = 1000;
            // Another run, and a feed fault: the crowd of the first run holds the row with one read.
            expect(await run('FastHaggis', elsewhere)).toBe(true);
            expect(await run('FastHaggis', down as never)).toBe(true);
            expect(reads).toBe(6);
            t += respawn;
            expect(await run('HaggisAgain', elsewhere)).toBe(false);
            expect(lines[0]).toContain('"error":"down"');
            expect(lines[3]).toContain('"players":["Treebeard"],"rows":3,"defer":true,"why":"players"');
            writeFileSync(path, 'broken');
            expect(readSiteMemory('heroes-runite', path)).toEqual({});
            writeSiteMemory('heroes-runite', { heldAt: 5 }, path);
            expect(readSiteMemory('heroes-runite', path)).toEqual({ heldAt: 5 });
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

test('the stage failure names the contested row', () => {
    const e = rowContestedError('plan-40-rune-axe', 'heroes-runite');
    expect(isRowContested(`[run-module] Stage failed: ${e.message}`)).toBe(true);
    expect(isRowContested('RESULT fail Error: runite: depleted after 0t wait_offline=2402 contested site=heroes-runite')).toBe(false);
});

test('a new process reads the site wait of its own stage until the wait ends', () => {
    const root = mkdtempSync(join(tmpdir(), 'site-wait-'));
    try {
        const stage = 'plan-59-legends-quest';
        const wait = { stage, result: 'RESULT fail legends-prep shilo gem rocks taken by A wait_offline=3000 contested site=shilo-gems', untilMs: 1_200_000 };
        expect(readSiteWait('HaggisNew', stage, root)).toBeNull();
        writeSiteWait('HaggisNew', wait, root);
        expect(readSiteWait('haggisnew', stage, root)).toEqual(wait);
        // Another account and another stage have no wait.
        expect(readSiteWait('HaggisBTW', stage, root)).toBeNull();
        expect(readSiteWait('HaggisNew', 'plan-60-rune-pickaxe', root)).toBeNull();
        // A wait for a shop shelf names no site.
        writeSiteWait('HaggisBTW', { ...wait, result: 'RESULT fail wait_offline=3000 contested' }, root);
        expect(readSiteWait('HaggisBTW', stage, root)).toBeNull();
        clearSiteWait('HaggisNew', root);
        clearSiteWait('HaggisNew', root);
        expect(readSiteWait('HaggisNew', stage, root)).toBeNull();
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('a lost race waits at the site before its row is deferred', () => {
    const site = 'heroes-runite';
    expect([0, 1, WAITS_BEFORE_DEFER - 1].map(n => leavesLostRace(site, site, n))).toEqual([false, false, false]);
    expect(leavesLostRace(site, site, WAITS_BEFORE_DEFER)).toBe(true);
    // A row with no other row to play, or a result with no known site, waits on.
    expect(leavesLostRace(undefined, site, 99)).toBe(false);
    expect(leavesLostRace(site, null, 99)).toBe(false);
});
