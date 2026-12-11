import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scoreboardView } from '../../dashboard/fleet-view';
import { buildOwnerGoals, refreshScoreboard, scoreboardFile } from '../src/scoreboard';

const NOW = 1_800_000_000_000;
const SERVER = 'rs-sdk-demo.fly.dev';
let root = '';
let savedSide: string | undefined, savedPlan: string | undefined;
const write = (file: string, data: unknown) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };
const combat = (level: number) => ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic', 'Prayer', 'Hitpoints'].map(name => ({ name, level }));

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scoreboard-'));
    savedSide = process.env.FLEET_SIDE; savedPlan = process.env.SWARM_PLAN;
    delete process.env.FLEET_SIDE; delete process.env.SWARM_PLAN;
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    if (savedSide === undefined) delete process.env.FLEET_SIDE; else process.env.FLEET_SIDE = savedSide;
    if (savedPlan === undefined) delete process.env.SWARM_PLAN; else process.env.SWARM_PLAN = savedPlan;
});

test('owner goals count completed quests, the declared army and fresh ranks from live statuses only', () => {
    write(join(root, 'swarm.json'), { army: ['Pker'], jobs: [] });
    const statuses = [
        { name: 'Pker', server: SERVER, at: NOW - 60_000, skills: combat(99), quests: [{ name: "Cook's Assistant", state: 'complete' }],
            ranks: [{ board: 'Attack', rank: 1, at: NOW - 60_000 }] },
        { name: 'Helper', server: SERVER, at: NOW - 60_000, skills: combat(50), quests: [{ name: 'Rune Mysteries', state: 'started' }] },
        // A practice row and a row of another server prove nothing.
        { name: 'Practice', server: SERVER, at: NOW - 60_000, practice: true, quests: [{ name: 'Rune Mysteries', state: 'complete' }] },
        { name: 'Local', server: 'localhost:43594', at: NOW - 60_000, quests: [{ name: 'Rune Mysteries', state: 'complete' }] },
    ];
    const g = buildOwnerGoals({ root, now: NOW, statuses, questNames: ["Cook's Assistant", 'Rune Mysteries'] });
    expect(g.version).toBe(1);
    expect(g.quests).toMatchObject({ complete: 1, total: 2, remaining: ['Rune Mysteries'], observedAccounts: 2 });
    expect(g.army.roster).toEqual(['pker']);
    expect(g.army.maxed).toBe(1);
    expect(g.specialists.rank1s.map(r => [r.account, r.board])).toEqual([['pker', 'Attack']]);
    // No 400 ms record snapshot: the main gap stays unknown, never a guess.
    expect(g.main).toMatchObject({ modelTicks: null, recordTicks: null, gapTicks: null, rank: null });
    expect(g.remaining[0]).toBe('Overall rank 1 unknown; model gap unknown');
});

test('refreshScoreboard writes a file the dashboard and now.ts read, and skips a fresh file', () => {
    write(join(root, '.practice', 'live', 'status', 'Pker.json'), { name: 'Pker', server: SERVER, at: NOW - 60_000, skills: [...combat(99), { name: 'Cooking', level: 40 }] });
    const file = scoreboardFile(root);
    expect(file).toBe(join(root, '.practice', 'live', 'scoreboard.json'));
    expect(refreshScoreboard(root, NOW)).toBe(true);
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    expect(raw.goals.version).toBe(1);
    const view = scoreboardView(raw) as any;
    expect(view.available).toBe(true);
    expect(view.at).toBe(NOW);
    expect(view.skills99).toBe(7);
    expect(view.skills.find((s: any) => s.skill === 'Cooking').bestLive).toBe(40);
    const mtime = statSync(file).mtimeMs;
    expect(refreshScoreboard(root, mtime + 1_000)).toBe(false);
    expect(refreshScoreboard(root, mtime + 700_000)).toBe(true);
});
