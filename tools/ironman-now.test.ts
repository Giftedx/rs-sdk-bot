import { expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ironmanLines, ironmanReport, OVERRUN_FACTOR } from './ironman-now';
import { currentStage, holdText, ironmanJobs, readIronmanRows, RUNNER_SCRIPT, stageTail, STATUS_FRESH_MS, type IronmanRow } from './live-rows';
import { raceText } from './race';
import { readRace } from './race-read';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { boardIdOf, boardMax, IRONMAN_HISCORES_FILE, ironmanBoards, LIVE_MAX_QP } from '../packages/planner/src/ironman-hiscores';
import type { Race } from '../packages/planner/src/race-splits';
import { STAGE_OVERRUN_FACTOR } from '../scripts/ironman-live-run/live-runner';

const NOW = 1_800_000_000_000;
const header = (stage: string, account: string) => `=== [2026-12-17T06:48:43.245Z] START ${stage} account=${account} release=abc freeGB=8.04 ===`;
const health = (stage: string, tick: number, idle: number) => `[live-runner][${stage}] [LIVE_HEALTH] tick=${tick} pos=3083,3239,0 hp=55/99 inv=9/28 idle=${idle}% combos=[none:74]`;
const planRow = (stage: string, row: string) => `PLAN_ROW_START ${JSON.stringify({ stage, row, evidence: 'x', steps: 1 })}`;

test('the overrun factor is the live runner one', () => {
    expect(OVERRUN_FACTOR).toBe(STAGE_OVERRUN_FACTOR);
});

test('ironmanJobs keeps the enabled live runner jobs with the account, the partner and the last stage', () => {
    const swarm = { jobs: [
        { account: 'IronKilt', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'IronKilt', '--alt', 'Mightyrod', '--arrav-alt', 'Kiltlifter', '--resume', '--to', 'plan-70-rc'] },
        { account: 'HaggisIron', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'HaggisIron', '--plan', 'optimized'] },
        { account: 'IrnBru', script: RUNNER_SCRIPT, enabled: false },
        { account: 'Mightyrod', script: '', enabled: false },
        { account: 'Other', script: 'scripts/aio-skiller.ts', enabled: true, args: ['--account', 'Other'] },
        { account: 'Bad', script: RUNNER_SCRIPT, enabled: 'yes' },
    ] };
    expect(ironmanJobs(swarm)).toEqual([
        { account: 'IronKilt', alt: 'Mightyrod', to: 'plan-70-rc' },
        { account: 'HaggisIron', alt: 'Mightyrod', to: null },
    ]);
    // A flag with no value, or a flag as the value, is not read.
    expect(ironmanJobs({ jobs: [{ account: 'A', script: RUNNER_SCRIPT, enabled: true, args: ['--alt', '--to'] }] })).toEqual([{ account: 'A', alt: 'Mightyrod', to: null }]);
    expect(ironmanJobs({ jobs: [{ account: 'A', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'B', '--alt', 'C'] }] })).toEqual([{ account: 'B', alt: 'C', to: null }]);
    expect(ironmanJobs(null)).toEqual([]);
    expect(ironmanJobs({ jobs: {} })).toEqual([]);
});

test('currentStage takes the running stage, or else the stage that started last', () => {
    expect(currentStage({ stages: {
        'plan-01-a': { status: 'passed', startedAt: '2026-12-17T01:00:00.000Z' },
        'plan-03-c': { status: 'passed', startedAt: '2026-12-17T03:00:00.000Z' },
        'plan-02-b': { status: 'failed', startedAt: '2026-12-17T02:00:00.000Z' },
    } })).toEqual({ stage: 'plan-03-c', status: 'passed', startedAt: Date.parse('2026-12-17T03:00:00.000Z') });
    expect(currentStage({ stages: {
        'plan-01-a': { status: 'running', startedAt: '2026-12-17T01:00:00.000Z' },
        'plan-03-c': { status: 'passed', startedAt: '2026-12-17T03:00:00.000Z' },
    } })?.stage).toBe('plan-01-a');
    expect(currentStage({ stages: { 'plan-01-a': { startedAt: 'not a time' } } })).toEqual({ stage: 'plan-01-a', status: 'unknown', startedAt: null });
    expect(currentStage({ stages: {} })).toBeNull();
    expect(currentStage(null)).toBeNull();
});

test('stageTail counts the ticks of the account\'s last attempt from a login, across a relog', () => {
    const s = 'plan-24-wc';
    const text = [
        header(s, 'IronKilt'), 'START 1 1 0', health(s, 900, 50), 'LOGOUT logged-out',
        header(s, 'HaggisIron'), planRow(s, 'wc'), 'START 3083 3239 0',
        health(s, 126, 30.2), health(s, 270, 27.4),
        // A relog: the tick falls, so the new session counts in full.
        health(s, 100, 26), health(s, 250, 25.5),
    ].join('\n');
    expect(stageTail(text, 'HaggisIron')).toEqual({ stage: s, row: 'wc', ticks: 270 + 250, partial: false, idlePct: 25.5, session: 'in' });
    expect(stageTail(text, 'haggisiron').ticks).toBe(520);
    // The section of another account ends at the next header.
    expect(stageTail(text, 'IronKilt')).toEqual({ stage: s, row: null, ticks: 900, partial: false, idlePct: 50, session: 'out' });
});

test('stageTail marks a carried session as a lower bound and a logout as offline', () => {
    const s = 'plan-25-x';
    const carried = [header(s, 'A'), health(s, 5000, 10), health(s, 5150, 11), 'LOGOUT logged-out'].join('\r\n');
    expect(stageTail(carried, 'A')).toEqual({ stage: s, row: null, ticks: 150, partial: true, idlePct: 11, session: 'out' });
    // After a logout, LIVE_HEALTH with no login is not counted from zero.
    const after = [header(s, 'A'), 'START 1 1 0', health(s, 100, 1), 'LOGOUT', health(s, 40, 2)].join('\n');
    expect(stageTail(after, 'A')).toMatchObject({ ticks: 100, partial: true, session: 'out' });
});

test('stageTail with no header for the account counts the whole tail as partial', () => {
    const s = 'plan-26-y';
    expect(stageTail([health(s, 10, 1), health(s, 60, 2), planRow(s, 'y')].join('\n'), 'A'))
        .toEqual({ stage: null, row: 'y', ticks: 50, partial: true, idlePct: 2, session: null });
    // The idle ticks of a fight are mostly the weapon's own cooldown, so the share of ticks in which nothing ran comes first.
    expect(stageTail(health(s, 10, 40.2).replace('% combos', '% still=1.8% combos'), 'A').idlePct).toBe(1.8);
    expect(stageTail('', 'A')).toEqual({ stage: null, row: null, ticks: 0, partial: true, idlePct: null, session: null });
    // A cut PLAN_ROW_START line keeps the row before it.
    expect(stageTail([header(s, 'A'), planRow(s, 'y'), 'PLAN_ROW_START {"stage":'].join('\n'), 'A').row).toBe('y');
});

test('holdText names a stop file by its short path and first line', () => {
    const file = 'F:\\repo\\.practice\\stop-IronKilt';
    expect(holdText(`stop file present at ${file}`, f => (f === file ? 'owner hold: priced' : null))).toBe('stop file .practice/stop-IronKilt: "owner hold: priced"');
    expect(holdText(`stop file present at ${file}`, () => null)).toBe('stop file .practice/stop-IronKilt');
    expect(holdText(`stop file present at ${file}`, () => 'x'.repeat(200))).toBe(`stop file .practice/stop-IronKilt: "${'x'.repeat(120)}"`);
    expect(holdText('IronKilt held: cannot read the live assignment in swarm.json', () => 'no')).toBe('IronKilt held: cannot read the live assignment in swarm.json');
    expect(holdText(null, () => 'no')).toBeNull();
});

const row = (over: Partial<IronmanRow> = {}): IronmanRow => ({
    account: 'HaggisIron', runner: true, hold: null, online: true, seenAgoMs: 2000,
    stage: { stage: 'plan-24-wc', status: 'running', startedAt: NOW - 60_000 },
    done: false,
    tail: { stage: 'plan-24-wc', row: 'wc', ticks: 4171, partial: false, idlePct: 27.4, session: 'in' },
    planned: 7603,
    ...over,
});

test('ironmanLines prints one line a run and no alert for a run that is online and on plan', () => {
    expect(ironmanLines([row()])).toEqual({
        lines: ['ironman HaggisIron online, runner up, plan-24-wc running, 4171 of 7603 plan ticks (0.5x), idle 27.4%'],
        alerts: [],
    });
});

test('ironmanLines alerts for an account offline with no runner and no hold', () => {
    const off = row({ account: 'IronKilt', online: false, runner: false, seenAgoMs: 29 * 60_000 });
    const out = ironmanLines([off]);
    expect(out.lines).toEqual(['ironman IronKilt OFFLINE 29 min, no runner, plan-24-wc running, 4171 of 7603 plan ticks (0.5x), idle 27.4%']);
    expect(out.alerts).toEqual(['ironman offline with no runner and no stop file (IronKilt)']);
    // A hold, a finished run, a runner or an unknown process scan clears the alert.
    expect(ironmanLines([{ ...off, hold: 'stop file .practice/stop-IronKilt: "owner"' }]).alerts).toEqual([]);
    expect(ironmanLines([{ ...off, done: true }]).alerts).toEqual([]);
    expect(ironmanLines([{ ...off, runner: true }]).alerts).toEqual([]);
    expect(ironmanLines([{ ...off, runner: null }]).alerts).toEqual([]);
    expect(ironmanLines([{ ...off, online: true }]).alerts).toEqual([]);
    expect(ironmanLines([{ ...off, hold: 'stop file x', done: true }]).lines[0]).toEndWith(', run done, held: stop file x');
    expect(ironmanLines([{ ...off, seenAgoMs: null, runner: null }]).lines[0]).toStartWith('ironman IronKilt OFFLINE (no status file), runner not known,');
});

test('a finished run is one line with its Overall time and rank, and it raises no alert', () => {
    const times = Object.fromEntries(ironmanBoards().map(b => [boardIdOf(b.category)!, b.board === 'Overall' ? 290_610 : 100]));
    const race = (over: Partial<Race>): Race => ({ at: 0, snapshotAt: 0, target: null, second: null, best: null, gold: null, finished: [], runs: [], faults: [], ...over });
    // The same row alerts twice without the race: offline with no hold, and a stage over its plan.
    const over = row({ online: false, runner: false, tail: { ...row().tail!, ticks: 3 * 7603 } });
    expect(ironmanLines([over]).alerts).toHaveLength(2);
    const finished = (rank: number | null) => ironmanLines([over], race({ finished: [{ account: 'HaggisIron', score: 1, times, rank }] }));
    expect(finished(3)).toEqual({ lines: ['ironman HaggisIron finished 290,610, rank 3'], alerts: [] });
    expect(finished(null).lines).toEqual(['ironman HaggisIron finished 290,610, not on the Iron Man boards']);
});

test('the receipts finish a run before the hiscores show it, and a run in play brings its splits', () => {
    const root = mkdtempSync(join(tmpdir(), 'ironman-now-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), hiscores = join(root, '.practice', 'live', 'specialist-launch');
        mkdirSync(join(live, 'logs', 'Done'), { recursive: true });
        mkdirSync(hiscores, { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: ['Done', 'Runs', 'Old'].map(account => ({ account, script: RUNNER_SCRIPT, enabled: true, args: ['--account', account] })) }));
        const skills = Object.fromEntries(ironmanBoards().filter(b => b.category !== 0 && b.category !== 100).map(b => [b.board, xpForLevel(99)]));
        writeFileSync(join(live, 'state-Done-Mightyrod.json'), JSON.stringify({ stages: { 'plan-79-last': { status: 'passed', startedAt: '2026-12-17T06:00:00.000Z', finishedAt: '2026-12-17T07:00:00.000Z', receipt: { state: { qp: LIVE_MAX_QP, skills } } } } }));
        writeFileSync(join(live, 'logs', 'Done', 'plan-79-last.log'), `${header('plan-79-last', 'Done')}\nSTART 1 1 0\n${health('plan-79-last', 300, 1)}\n`);
        writeFileSync(join(live, 'state-Runs-Mightyrod.json'), JSON.stringify({ stages: { 'plan-01-cooks-assistant': { status: 'running', startedAt: '2026-12-17T06:00:00.000Z' } } }));
        writeFileSync(join(hiscores, IRONMAN_HISCORES_FILE), JSON.stringify({ base: 'b', takenAt: new Date(NOW).toISOString(), points: {}, boards: ironmanBoards().map(b => ({ board: b.board, category: b.category, total: 1, rows: [{ rank: 4, name: 'old', level: boardMax(b.category), ticks: 500 }] })) }));
        const race = readRace(root, NOW), report = ironmanReport(root, new Set(), NOW), text = report.ironman!.lines.join('\n');
        expect(report.ironman!.lines.slice(0, 3)).toEqual(['ironman Done finished 300, rank not known yet', expect.stringMatching(/^ironman Runs OFFLINE .*plan-01-cooks-assistant running/), 'ironman Old finished 500, rank 4']);
        expect([...report.finished].sort()).toEqual(['Done', 'Old']);
        // The run in play has the same words here and in tools/race.ts.
        const runs = { ...race, finished: [], runs: race.runs.filter(r => r.account === 'Runs') };
        expect(runs.runs).toHaveLength(1);
        expect(text).toEndWith(raceText(runs));
        expect(report.ironman!.lines.filter(l => /^(ironman )?(Done|Old)\b/.test(l))).toHaveLength(2);
        expect(report.ironman!.alerts).toEqual(['ironman offline with no runner and no stop file (Runs)']);
        expect(report.ironmanBoards!.lines.filter(l => /Done|Old/.test(l))).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('ironmanLines takes the usual ticks of the race for the stage in play, not the budget of the planner', () => {
    const stage = { row: 'wc', title: 'Woodcutting', detail: '', place: 25, of: 79, ticks: 4171, planned: 2854, idlePct: null, forecast: null, tries: null, now: null };
    const run = { account: 'HaggisIron', state: 'playing' as const, note: null, clock: 1, stage, next: [], nextRows: [], splits: [{ id: 'overall', label: 'Overall', state: 'open' as const, ticks: null, delta: null, rank: null, leader: null }], done: 0, open: 22, toBeat: null, miss: null, source: null, waiting: [], lost: [], score: null, delta: null };
    const race: Race = { at: 0, snapshotAt: 0, target: null, second: null, best: null, gold: null, finished: [], runs: [run], faults: [] };
    expect(ironmanLines([row()], race).lines[0]).toBe('ironman HaggisIron online, runner up, plan-24-wc running, 4171 of 2854 expected ticks (1.5x), idle 27.4%');
});

test('ironmanLines alerts for a stage past twice its plan ticks, and not at twice', () => {
    expect(ironmanLines([row({ tail: { ...row().tail!, ticks: 2 * 7603 } })]).alerts).toEqual([]);
    const over = ironmanLines([row({ tail: { ...row().tail!, ticks: 2 * 7603 + 1, partial: true } })]);
    expect(over.lines[0]).toContain('>=15207 of 7603 plan ticks (2.0x)');
    expect(over.alerts).toEqual(['ironman stage over 2x plan (HaggisIron plan-24-wc 2.0x)']);
});

test('ironmanLines prints what it knows when the plan ticks, the tail or the stage are missing', () => {
    expect(ironmanLines([row({ planned: null })]).lines[0]).toBe('ironman HaggisIron online, runner up, plan-24-wc running, 4171 ticks (no plan ticks for the row), idle 27.4%');
    expect(ironmanLines([row({ tail: { ...row().tail!, idlePct: null } })]).lines[0]).toEndWith('(0.5x)');
    // A tail of another stage gives no ticks.
    expect(ironmanLines([row({ tail: { ...row().tail!, stage: 'plan-23-x' } })]).lines[0]).toEndWith('plan-24-wc running');
    expect(ironmanLines([row({ tail: null })]).lines[0]).toEndWith('plan-24-wc running');
    expect(ironmanLines([row({ stage: null, tail: null })]).lines[0]).toBe('ironman HaggisIron online, runner up, no stage started');
    expect(ironmanLines([])).toEqual({ lines: [], alerts: [] });
});

test('readIronmanRows reads the status, the state file, the stage log tail and the stop files of a checkout', () => {
    const root = mkdtempSync(join(tmpdir(), 'ironman-now-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run');
        mkdirSync(join(live, 'logs'), { recursive: true });
        mkdirSync(join(root, '.practice', 'live', 'status'), { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [
            { account: 'HaggisIron', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'HaggisIron', '--alt', 'Mightyrod'] },
            { account: 'Ghost', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'Ghost'] },
            { account: 'Held', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'Held', '--to', 'plan-02-b'] },
        ] }));
        writeFileSync(join(root, '.practice', 'live', 'status', 'HaggisIron.json'), JSON.stringify({ at: NOW - 3000, result: '' }));
        writeFileSync(join(root, '.practice', 'live', 'status', 'Held.json'), JSON.stringify({ at: NOW - STATUS_FRESH_MS, result: '' }));
        writeFileSync(join(live, 'state-HaggisIron-Mightyrod.json'), JSON.stringify({ stages: { 'plan-24-wc-3t-draynor': { status: 'running', startedAt: '2026-12-17T06:48:43.245Z' } } }));
        writeFileSync(join(live, 'state-Held-Mightyrod.json'), JSON.stringify({ stages: { 'plan-02-b': { status: 'passed', startedAt: '2026-12-17T06:48:43.245Z' } } }));
        const s = 'plan-24-wc-3t-draynor';
        // The shared log of earlier runs holds an old attempt; the account's own log (live-runner.ts writes it) wins.
        writeFileSync(join(live, 'logs', `${s}.log`), [header(s, 'HaggisIron'), planRow(s, 'wc-3t-draynor'), 'START 3083 3239 0', health(s, 40, 9)].join('\n'));
        mkdirSync(join(live, 'logs', 'HaggisIron'), { recursive: true });
        writeFileSync(join(live, 'logs', 'HaggisIron', `${s}.log`), [header(s, 'HaggisIron'), planRow(s, 'wc-3t-draynor'), 'START 3083 3239 0', health(s, 126, 30.2)].join('\n'));
        writeFileSync(join(root, '.practice', 'stop-Held'), 'owner hold: wait\nsecond line\n');
        const rows = readIronmanRows(root, new Set(['haggisiron']), NOW);
        expect(rows.map(r => [r.account, r.online, r.runner, r.stage?.stage ?? null, r.tail?.ticks ?? null, r.done, r.hold])).toEqual([
            ['HaggisIron', true, true, s, 126, false, null],
            ['Ghost', false, false, null, null, false, null],
            ['Held', false, false, 'plan-02-b', null, true, 'stop file .practice/stop-Held: "owner hold: wait"'],
        ]);
        expect(rows[0]!.planned).toBeGreaterThan(0);
        // The next stage plays on with the RESULT line of the passed stage still in the status file: the account is online.
        const status = join(root, '.practice', 'live', 'status', 'HaggisIron.json');
        writeFileSync(status, JSON.stringify({ at: NOW - 3000, result: 'RESULT ok' }));
        // A second attempt: the tail counts it alone, the stage ticks and the line count both.
        appendFileSync(join(live, 'logs', 'HaggisIron', `${s}.log`), ['', header(s, 'HaggisIron'), planRow(s, 'wc-3t-draynor'), 'START 3083 3239 0', health(s, 50, 5), ''].join('\n'));
        const again = readIronmanRows(root, null, NOW)[0]!;
        expect([again.online, again.tail?.ticks, again.stageTicks]).toEqual([true, 50, 176]);
        expect(ironmanLines([again]).lines.join(' ')).toContain('176 of');
        // After the stage passed, the same result ends the session.
        writeFileSync(join(live, 'state-HaggisIron-Mightyrod.json'), JSON.stringify({ stages: { [s]: { status: 'passed', startedAt: '2026-12-17T06:48:43.245Z' } } }));
        expect(readIronmanRows(root, null, NOW)[0]!.online).toBe(false);
        expect(rows[1]!.seenAgoMs).toBeNull();
        expect(readIronmanRows(root, null, NOW).map(r => r.runner)).toEqual([null, null, null]);
        expect(readIronmanRows(join(root, 'none'), null, NOW)).toEqual([]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('readIronmanRows: a LOGOUT, or a RESULT with no running stage, is offline, a --to stage that runs is not done, and the row comes from PLAN_ROW_START', () => {
    const root = mkdtempSync(join(tmpdir(), 'ironman-now-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run');
        const status = join(root, '.practice', 'live', 'status');
        mkdirSync(join(live, 'logs'), { recursive: true });
        mkdirSync(status, { recursive: true });
        const s = 'plan-24-renamed';
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: ['Out', 'Ended', 'Runs'].map(a => (
            { account: a, script: RUNNER_SCRIPT, enabled: true, args: ['--account', a, '--to', s] })) }));
        for (const a of ['Out', 'Ended', 'Runs']) {
            writeFileSync(join(status, `${a}.json`), JSON.stringify({ at: NOW - 1000, result: a === 'Ended' ? 'ok' : '' }));
            writeFileSync(join(live, `state-${a}-Mightyrod.json`), JSON.stringify({ stages: { [s]: { status: a === 'Ended' ? 'failed' : 'running', startedAt: '2026-12-17T06:48:43.245Z' } } }));
        }
        writeFileSync(join(live, 'logs', `${s}.log`), [
            header(s, 'Out'), 'START 1 1 0', health(s, 50, 1), 'LOGOUT logged-out',
            header(s, 'Ended'), 'START 1 1 0', health(s, 50, 1),
            header(s, 'Runs'), planRow(s, 'wc-3t-draynor'), 'START 1 1 0', health(s, 50, 1),
        ].join('\n'));
        const rows = readIronmanRows(root, new Set(), NOW);
        expect(rows.map(r => [r.account, r.online, r.done])).toEqual([['Out', false, false], ['Ended', false, false], ['Runs', true, false]]);
        // The planner knows the row of the PLAN_ROW_START line, not the renamed stage id.
        expect(rows[2]!.planned).toBeGreaterThan(0);
        expect(rows[0]!.planned).toBeNull();
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('readIronmanRows: an owner hold in the hand-off path (stop-<account>.held) holds the run, so no offline alert', () => {
    const root = mkdtempSync(join(tmpdir(), 'ironman-now-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run');
        mkdirSync(join(live, 'logs'), { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ account: 'Held', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'Held'] }] }));
        writeFileSync(join(live, 'stop-Held.held'), 'owner hold: waits for a fix\n');
        const rows = readIronmanRows(root, new Set(), NOW);
        expect(rows[0]!.hold).toBe('stop file .practice/ironman-live-run/stop-Held.held: "owner hold: waits for a fix"');
        expect(ironmanLines(rows).alerts).toEqual([]);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
