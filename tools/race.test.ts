import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countLog, emptyCount, RUNNER_SCRIPT } from '../scripts/ironman-live-run/live-rows';
import { readRace, type Race } from '../scripts/ironman-live-run/race-read';
import { raceText } from './race';

test('the log count adds every attempt, a new login, and lines cut between two reads', () => {
    const log = [
        'START 3222 3222 0', '[LIVE_HEALTH] tick=100 x', '[LIVE_HEALTH] tick=250 x',
        '=== START plan-02 account=Runner ===', 'START 3000 3000 0', '[LIVE_HEALTH] tick=40 x', 'note [LIVE_HEALTH] nothing',
    ].join('\r\n') + '\r\n';
    const whole = emptyCount();
    countLog(whole, log);
    expect(whole).toMatchObject({ ticks: 290, logins: 2, last: 40 });
    for (const cut of [5, 30, 47, 90]) {
        const parts = emptyCount();
        countLog(parts, log.slice(0, cut));
        countLog(parts, log.slice(cut));
        expect(parts).toMatchObject({ ticks: 290, logins: 2, last: 40 });
    }
});

test('a stage that keeps the session of the stage before it counts from its first health line', () => {
    const c = emptyCount();
    countLog(c, '[LIVE_HEALTH] tick=5000 a\n[LIVE_HEALTH] tick=5025 a\n');
    expect(c).toMatchObject({ ticks: 25, logins: 0 });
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
    } finally { rmSync(root, { recursive: true, force: true }); }
});
