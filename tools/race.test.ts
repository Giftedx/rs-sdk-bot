import { expect, test } from 'bun:test';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countedTicks, countLog, emptyCount, RUNNER_SCRIPT } from '../scripts/ironman-live-run/live-rows';
import { boardIdOf, IRONMAN_HISCORES_FILE, ironmanBoards } from '../packages/planner/src/ironman-hiscores';
import type { Race } from '../packages/planner/src/race-splits';
import { joinLogs, loggedAt, missedTicks, ownOrderTicks, readRace, settledBoards, stageLogNames, usualTicks } from '../scripts/ironman-live-run/race-read';
import { accountPlanSchedule } from '../scripts/ironman-live-run/plan-stages';
import { raceText } from './race';

const read = (text: string) => { const c = emptyCount(); countLog(c, text); return c; };
const head = (time: string, stage: string) => `=== [2026-12-17T${time}.000Z] START ${stage} account=Runner release=abc ===`;
const health = (tick: number) => `[LIVE_HEALTH] tick=${tick} x`;

test('the log count adds every attempt, a relog, and lines cut between two reads', () => {
    const log = [head('01:00:00', 'plan-02'), 'START 3222 3222 0', health(100), health(250), head('02:00:00', 'plan-02'), 'START 3000 3000 0', health(40), health(20), 'note [LIVE_HEALTH] nothing'].join('\r\n') + '\r\n';
    expect(countedTicks(read(log))).toBe(250 + 40 + 20);
    for (const cut of [5, 30, 90, 130, 180]) {
        const parts = read(log.slice(0, cut));
        countLog(parts, log.slice(cut));
        expect(parts).toEqual(read(log));
    }
});

test('a session total counts the ticks after the last health line', () => {
    const lines = [head('01:00:00', 'plan-02'), 'START 1 1 0', health(300), 'LOGOUT logged-out', 'LEDGER ticks=412 xp=1', 'START 1 1 0', health(90), 'LEDGER ticks=60 xp=1', health(60), ''];
    expect(countedTicks(read(lines.join('\n')))).toBe(412 + 90 + 60);
});

test('a health line that comes late, after the session total, starts no session', () => {
    const log = [head('01:00:00', 'plan-02'), 'START 1 1 0', health(100), health(12_006), 'LEDGER ticks=12018 xp=1', health(12_016), ''].join('\n');
    expect(countedTicks(read(log))).toBe(12_018);
});

test('a board that a later row completed adds no missed ticks to the clock', () => {
    const boards = [{ time: 78_000, end: 77_000, ticks: 7_000 }, { time: 179_000, end: 105_000, ticks: 3_000 }, { time: 120_100, end: 119_000, ticks: 5_000 }];
    expect(missedTicks(boards)).toEqual([1_000, 1_100]);
});

test('Quest Points stay open while a quest row is left, and a skill while the hiscores show it under 99', () => {
    const order = [{ id: 'legends', label: '', ticks: 1, boards: [], quests: true }, { id: 'last', label: '', ticks: 1, boards: ['questpoints', 'magic', 'agility'], quests: true }];
    const settled = (...rows: string[]) => settledBoards(order, new Map(rows.map(r => [r, `plan-${r}`])), 900, () => 800, board => board === 'magic');
    expect(settled('last')).toEqual({ agility: 800 });
    expect(settled('last', 'legends')).toEqual({ questpoints: 800, agility: 800 });
});

test('the usual ticks of a row are the middle one of its last three passes', () => {
    const pass = (row: string, ticks: number, at: number) => ({ row, ticks, at });
    expect(usualTicks([pass('a', 9_000, 1), pass('a', 500, 2), pass('a', 700, 4), pass('a', 600, 3), pass('b', 0, 1)])).toEqual(new Map([['a', 600], ['b', 0]]));
});

test('a run with its own practice expects the practice ticks at its own pace', () => {
    const practice = { quests: 1_000, slayer: 60_000, herbs: 5 };
    // This run took 10% more ticks than practice. Its row `other` has no practice ticks, so it sets no pace.
    expect(ownOrderTicks(practice, [{ row: 'quests', ticks: 1_100 }, { row: 'other', ticks: 9_000 }])).toEqual(new Map([['quests', 1_100], ['slayer', 66_000], ['herbs', 6]]));
    expect(ownOrderTicks(practice, [])).toEqual(new Map(Object.entries(practice)));
});

test('a helper bot in the same log starts no session of the account', () => {
    const helper = ['START 9 9 0', 'LEDGER ticks=136 xp=1 bot=Helper', ''];
    const fresh = read([head('01:00:00', 'plan-02'), 'START 1 1 0', health(150), health(300), ...helper, health(450), 'LEDGER ticks=500 xp=1 bot=Runner', ''].join('\n'));
    expect(countedTicks(fresh)).toBe(500);
    // The session came from the stage before, so the only login line in this log is the helper's.
    const carried = read([head('02:00:00', 'plan-03'), ...helper, health(1500), health(1700), ''].join('\n'));
    expect(countedTicks(carried)).toBe(200);
    const before = read([head('01:00:00', 'plan-02'), 'START 1 1 0', health(100), health(1400), ''].join('\n'));
    expect(joinLogs([{ stage: 'plan-02', count: before }, { stage: 'plan-03', count: carried }]).clock).toBe(1700);
});

test('the clock at an earlier time is never above the ticks that can have passed', () => {
    const starts = [{ at: 1000, clock: 0 }, { at: 101_000, clock: 200 }];
    expect(loggedAt(starts, 500, 400, 900)).toBe(0);
    expect(loggedAt(starts, 41_000, 400, 900)).toBe(100);
    expect(loggedAt(starts, 99_000, 400, 900)).toBe(200);
    expect(loggedAt(starts, 141_000, 400, 900)).toBe(300);
    expect(loggedAt(starts, 9_000_000, 400, 900)).toBe(900);
});

test('stages that share a session lose no ticks between their logs, in the order they were played', () => {
    // plan-09 was played before plan-03, in one session, and a later login played plan-04.
    const joined = joinLogs([
        { stage: 'plan-03', count: read([head('02:00:00', 'plan-03'), health(500), health(700), ''].join('\n')) },
        { stage: 'plan-04', count: read([head('03:00:00', 'plan-04'), 'START 1 1 0', health(90), ''].join('\n')) },
        { stage: 'plan-09', count: read([head('01:00:00', 'plan-09'), 'START 1 1 0', health(400), ''].join('\n')) },
    ]);
    expect(joined.stages.get('plan-09')).toEqual({ ticks: 400, end: 400 });
    expect(joined.stages.get('plan-03')).toEqual({ ticks: 300, end: 700 });
    // The second login costs 6.
    expect(joined.stages.get('plan-04')).toEqual({ ticks: 90, end: 796 });
    expect(joined).toMatchObject({ clock: 796, last: 90 });
});

test('the text names each run, and says so when there is none', () => {
    const race: Race = { at: 0, snapshotAt: null, target: null, best: null, finished: [], runs: [], faults: [] };
    expect(raceText(race)).toBe('No run is in play.');
    expect(raceText(race, 'Nobody')).toBe('No run has the name Nobody. Live: none. Finished: none.');
});

test('a finished run shows its board times in the order it completed them, against our best run and rank 1', () => {
    const run = (account: string, overall: number) => ({ account, score: overall + 21 * 100, times: Object.fromEntries(ironmanBoards().map(b => [boardIdOf(b.category)!, b.board === 'Overall' ? overall : 100])) });
    const best = run('Best', 900), slow = run('Slow', 1_200);
    const race: Race = { at: 0, snapshotAt: null, target: { name: 'rival', ticks: 1_000 }, best, finished: [best, slow], runs: [], faults: [] };
    const lines = raceText(race, 'slow').split('\n');
    expect(lines.slice(0, 2)).toEqual(['Slow  finished  score 3,300 (+300 against Best)', '  Overall at 1,200: 200 ticks behind rank 1 rival (1,000)']);
    expect(lines).toHaveLength(2 + 22);
    expect(lines.at(-1)).toMatch(/x Overall +1,200 +\+300$/);
    expect(raceText(race, 'Best')).toContain('(our best)\n  Overall at 900: 100 ticks ahead of rank 1 rival (1,000)');
});

test('the stage logs come in plan order and without the logs of a helper', () => {
    expect(stageLogNames(['plan-14-witchs-house.log', 'notes.txt', 'plan-19-qp-free-early.partner-prestage.log', 'plan-01-cooks-assistant.log']))
        .toEqual(['plan-01-cooks-assistant.log', 'plan-14-witchs-house.log']);
});

test('readRace joins the job, the passed rows, the logs of all stages and the relogs into one clock', () => {
    const root = mkdtempSync(join(tmpdir(), 'race-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), logs = join(live, 'logs', 'RaceTest');
        mkdirSync(logs, { recursive: true });
        mkdirSync(join(root, '.practice', 'live', 'status'), { recursive: true });
        const now = 1_800_000_000_000;
        // With no job and no hiscore snapshot there is no run, and nothing fails.
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [] }));
        expect(readRace(root, now)).toMatchObject({ runs: [], finished: [], best: null, snapshotAt: null });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ account: 'RaceTest', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'RaceTest'] }] }));
        writeFileSync(join(live, 'state-RaceTest-Mightyrod.json'), JSON.stringify({ stages: {
            'plan-01-cooks-assistant': { status: 'passed', startedAt: '2026-12-17T01:00:00.000Z' },
            'plan-14-witchs-house': { status: 'running', startedAt: '2026-12-17T02:00:00.000Z' },
        } }));
        writeFileSync(join(logs, 'plan-01-cooks-assistant.log'), 'START 1 1 0\n[LIVE_HEALTH] tick=300 x\n');
        writeFileSync(join(logs, 'plan-14-witchs-house.log'), 'START 1 1 0\n[LIVE_HEALTH] tick=100 x\n');
        writeFileSync(join(root, '.practice', 'live', 'status', 'RaceTest.json'), JSON.stringify({ at: now, started: now - 48_000, tick: 120, result: '' }));
        const [run] = readRace(root, now).runs;
        // 300 + 100 logged ticks, 20 since the last health line, and one relog of 6.
        expect(run).toMatchObject({ account: 'RaceTest', state: 'playing', clock: 426, done: 0 });
        expect(run!.stage).toMatchObject({ row: 'witchs-house', title: "Witch's House", ticks: 120 });
        expect(run!.splits).toHaveLength(22);
        // Offline, the run keeps the clock of its last status.
        expect(readRace(root, now + 3_600_000).runs[0]).toMatchObject({ state: 'offline', clock: 426 });
        appendFileSync(join(logs, 'plan-14-witchs-house.log'), 'LEDGER ticks=120 bot=RaceTest\n');
        // A new login does not add the ticks of the session before it, which the status file still holds.
        const next = new Date(now + 1000).toISOString();
        writeFileSync(join(logs, 'plan-15-druidic-ritual.log'), `=== [${next}] START plan-15-druidic-ritual account=RaceTest ===\nSTART 1 1 0\n`);
        expect(readRace(root, now + 2000).runs[0]!.clock).toBe(300 + 120 + 12);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a level under 99 opens the board of a passed row only when the hiscores saved it after the row', () => {
    const root = mkdtempSync(join(tmpdir(), 'race-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), logs = join(live, 'logs', 'RaceTest'), hiscores = join(root, '.practice', 'live', 'specialist-launch');
        mkdirSync(logs, { recursive: true });
        mkdirSync(hiscores, { recursive: true });
        const now = 1_800_000_000_000, at = (ago: number) => new Date(now - ago).toISOString();
        const skillRow = accountPlanSchedule('RaceTest').order.find(r => r.skillsCompletedHere.length > 0)!, board = skillRow.skillsCompletedHere[0]!;
        const stage = `plan-01-${skillRow.id}`;
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ account: 'RaceTest', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'RaceTest'] }] }));
        writeFileSync(join(live, 'state-RaceTest-Mightyrod.json'), JSON.stringify({ stages: { [stage]: { status: 'passed', finishedAt: at(900_000) } } }));
        writeFileSync(join(logs, `${stage}.log`), `${head(at(1_100_000).slice(11, 19), stage)}\nSTART 1 1 0\n${health(300)}\n`);
        writeFileSync(join(logs, 'plan-02-later.log'), `${head(at(800_000).slice(11, 19), 'plan-02-later')}\n${health(300)}\n${health(700)}\n`);
        const open = (saved: number) => {
            const boards = ironmanBoards().map(b => ({ board: b.board, category: b.category, rows: b.board.toLowerCase() === board ? [{ name: 'racetest', rank: 1, level: 97, ticks: saved }] : [] }));
            writeFileSync(join(hiscores, IRONMAN_HISCORES_FILE), JSON.stringify({ takenAt: at(10_000), boards }));
            return readRace(root, now).runs[0]!.splits.find(s => s.id === board)!.state !== 'done';
        };
        expect(open(250)).toBe(false);
        expect(open(600)).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a damaged file hides only its own run and is named; damaged hiscores hide no run', () => {
    const root = mkdtempSync(join(tmpdir(), 'race-'));
    try {
        const live = join(root, '.practice', 'ironman-live-run'), hiscores = join(root, '.practice', 'live', 'specialist-launch');
        mkdirSync(live, { recursive: true });
        mkdirSync(hiscores, { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: ['Good', 'Bad'].map(account => ({ account, script: RUNNER_SCRIPT, enabled: true, args: ['--account', account] })) }));
        writeFileSync(join(live, 'state-Good-Mightyrod.json'), JSON.stringify({ stages: { 'plan-01-cooks-assistant': { status: 'passed' }, 'plan-02-x': null } }));
        for (const damaged of ['', 'null', '{"stages":{"plan-01']) {
            writeFileSync(join(live, 'state-Bad-Mightyrod.json'), damaged);
            const race = readRace(root, 1_800_000_000_000);
            expect(race.runs.map(r => r.account)).toEqual(['Good']);
            expect(race.faults).toEqual([expect.stringMatching(/^Bad is not shown: state-Bad-Mightyrod\.json /)]);
            expect(raceText(race)).toContain('WARN Bad is not shown');
        }
        writeFileSync(join(live, 'state-Bad-Mightyrod.json'), '{}');
        expect(readRace(root, 1_800_000_000_000)).toMatchObject({ faults: [], runs: [{}, {}] });
        for (const damaged of ['', 'null', '{"takenAt":"2026-10-01T00:00:00Z"}', '{"boards":[null]}']) {
            writeFileSync(join(hiscores, IRONMAN_HISCORES_FILE), damaged);
            const race = readRace(root, 1_800_000_000_000);
            expect(race.runs).toHaveLength(2);
            expect(race.faults).toEqual([expect.stringMatching(/^No hiscore times: /)]);
        }
        rmSync(join(hiscores, IRONMAN_HISCORES_FILE));
        writeFileSync(join(root, 'swarm.json'), '{"jobs":[{"acc');
        expect(readRace(root, 1_800_000_000_000)).toMatchObject({ runs: [], faults: [expect.stringMatching(/^No run is shown: the jobs in swarm\.json /)] });
    } finally { rmSync(root, { recursive: true, force: true }); }
});
