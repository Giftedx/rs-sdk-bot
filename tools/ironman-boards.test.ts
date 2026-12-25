import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ironmanAccounts, ironmanHiscoresPath, readIronmanBoards, RUNNER_SCRIPT } from './ironman-boards';
import { readRace } from './race-read';
import { boardMax, ironmanBoards } from '../packages/planner/src/ironman-hiscores';

test('ironmanAccounts takes each enabled live-runner job once, its --account before its account field', () => {
    expect(ironmanAccounts({ jobs: [
        { account: 'A', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'HaggisIron', '--alt', 'Mightyrod'] },
        { account: 'IronKilt', script: RUNNER_SCRIPT, enabled: true, args: ['--account', '--to'] },
        { account: 'Off', script: RUNNER_SCRIPT, enabled: false, args: [] },
        { account: 'Truthy', script: RUNNER_SCRIPT, enabled: 'yes', args: [] },
        { account: 'Other', script: 'scripts/aio.ts', enabled: true, args: [] },
        { account: 'HaggisIron', script: RUNNER_SCRIPT, enabled: true },
        { script: RUNNER_SCRIPT, enabled: true, args: [] },
    ] })).toEqual(['HaggisIron', 'IronKilt']);
    expect(ironmanAccounts({})).toEqual([]);
    expect(ironmanAccounts(null)).toEqual([]);
});

test('a finished run gives no line and no alert, and the Overall of a run in play is the one of the race', () => {
    const root = mkdtempSync(join(tmpdir(), 'ironman-boards-'));
    try {
        const file = ironmanHiscoresPath(root), takenAt = '2026-12-17T07:00:00.000Z', now = Date.parse(takenAt) + 60_000;
        mkdirSync(join(file, '..'), { recursive: true });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: ['Finished', 'Runner'].map(account => ({ account, script: RUNNER_SCRIPT, enabled: true, args: ['--account', account] })) }));
        // A rival is first on each board. `Finished` has every board, and `Runner` has some levels.
        const boards = ironmanBoards().map(b => ({ board: b.board, category: b.category, total: 3, rows: [['rival', 100, boardMax(b.category)], ['finished', 200, boardMax(b.category)], ['runner', 10, 5]].map(([name, ticks, level], i) => ({ rank: i + 1, name, level, ticks })) }));
        writeFileSync(file, JSON.stringify({ base: 'b', takenAt, points: {}, boards }));
        const out = readIronmanBoards(root, now)!, overall = readRace(root, now).runs.find(r => r.account === 'Runner')!.splits.find(s => s.id === 'overall')!;
        expect(out.lines.length).toBeGreaterThan(0);
        expect([...out.lines, ...out.alerts].filter(l => l.includes('Finished'))).toEqual([]);
        expect(out.alerts).toEqual([expect.stringContaining('(Runner: ')]);
        expect(out.lines.join('\n')).toContain(`Overall rival done at 100 vs ${overall.ticks!.toLocaleString('en-US')},`);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('readIronmanBoards reads swarm.json and the snapshot of the main checkout, and makes no request', () => {
    const root = mkdtempSync(join(tmpdir(), 'ironman-boards-'));
    try {
        expect(readIronmanBoards(root, 0)).toBeNull();
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [] }));
        expect(readIronmanBoards(root, 0)).toEqual({ lines: [], alerts: [] });
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'Us'] }] }));
        expect(readIronmanBoards(root, 0)!.lines).toEqual(['ironman-boards no Iron Man hiscore snapshot yet: the swarm hiscore refresh writes it']);
        const file = ironmanHiscoresPath(root);
        expect(file).toBe(join(root, '.practice', 'live', 'specialist-launch', 'ironman-hiscores.json'));
        mkdirSync(join(file, '..'), { recursive: true });
        const takenAt = '2026-12-17T07:00:00.000Z';
        writeFileSync(file, JSON.stringify({ base: 'b', takenAt, points: {}, boards: [{ board: 'Cooking', category: 8, total: 1, rows: [{ rank: 1, name: 'us', level: 40, ticks: 100 }] }] }));
        expect(readIronmanBoards(root, Date.parse(takenAt) + 3 * 60_000)!.lines).toEqual(['ironman-boards Us rank 1 on 1 of 1, maxed 0 (snapshot 3 min old)']);
        writeFileSync(file, JSON.stringify({ takenAt: 'never', points: {}, boards: [] }));
        expect(readIronmanBoards(root, 0)!.lines).toEqual(['ironman-boards Us on no Iron Man board (snapshot age not known)']);
        // The race forecasts a finite Slayer and Quest Points (147 QP) finish rather than "no plan finish".
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ account: 'MoreHaggis', script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'MoreHaggis'] }] }));
        writeFileSync(file, JSON.stringify({
            base: 'b', takenAt, points: {},
            boards: [
                { board: 'Cooking', category: 8, total: 1, rows: [{ rank: 1, name: 'morehaggis', level: 40, ticks: 100 }] },
                { board: 'Slayer', category: 19, total: 1, rows: [{ rank: 1, name: 'rival_slay', level: 99, ticks: 100_000 }] },
                { board: 'Quest Points', category: 100, total: 1, rows: [{ rank: 1, name: 'rival_qp', level: 147, ticks: 100_000 }] },
            ],
        }));
        const proj = readIronmanBoards(root, Date.parse(takenAt) + 60_000)!.lines.join('\n');
        expect(proj).toMatch(/Slayer rival_slay .* vs [\d,]+/);
        expect(proj).toMatch(/Quest Points rival_qp .* vs [\d,]+/);
        expect(proj).not.toContain('no plan finish');
        writeFileSync(file, '{');
        expect(readIronmanBoards(root, 0)).toBeNull();
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
