import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countedTicks, countLog, emptyCount, RUNNER_SCRIPT } from '../scripts/ironman-live-run/live-rows';
import type { Race } from '../packages/planner/src/race-splits';
import { joinLogs, readRace } from '../scripts/ironman-live-run/race-read';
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
    const race: Race = { at: 0, snapshotAt: null, best: null, finished: [], runs: [] };
    expect(raceText(race)).toBe('No run is in play.');
    expect(raceText(race, 'Nobody')).toBe('No live run has the name Nobody. Runs: none.');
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
    } finally { rmSync(root, { recursive: true, force: true }); }
});
