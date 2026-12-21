import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ironmanAccounts, ironmanHiscoresPath, plannedFinishes, readIronmanBoards, RUNNER_SCRIPT } from './ironman-boards';
import { boardIdOf, ironmanBoards } from '../packages/planner/src/ironman-hiscores';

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

test('plannedFinishes maps each hiscore category to the planner board finish, null when the plan has none', () => {
    const p = plannedFinishes([{ id: 'overall', finish: 300 }, { id: 'cooking', finish: 50 }, { id: 'questpoints', finish: null }, { id: 'runecraft', finish: 7 }]);
    expect(p.size).toBe(22);
    expect([p.get(0), p.get(8), p.get(100), p.get(21), p.get(1)]).toEqual([null, 50, null, 7, null]);
    const complete = ironmanBoards().map(b => ({ id: boardIdOf(b.category)!, finish: 500 }));
    const previous = plannedFinishes(complete.filter(b => b.id !== 'slayer'), 145);
    expect([previous.get(0), previous.get(19), previous.get(21), previous.get(100)]).toEqual([null, null, 500, null]);
    const current = plannedFinishes(complete, 147);
    expect([current.get(0), current.get(19), current.get(100)]).toEqual([500, 500, 500]);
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
        // Production 22-board schedule projects finite Slayer and Quest Points (147 QP) finishes rather than "no plan finish".
        writeFileSync(join(root, 'swarm.json'), JSON.stringify({ jobs: [{ script: RUNNER_SCRIPT, enabled: true, args: ['--account', 'MoreHaggis'] }] }));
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
