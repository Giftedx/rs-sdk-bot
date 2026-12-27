import { afterEach, beforeEach, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scoreboardView } from '../../dashboard/fleet-view';
import { KITS, kitItems } from '../../core/src/pk-kits/kits';
import { buildOwnerGoals, buildScoreboard, questTargetNames, refreshScoreboard, scoreboardFile, scoreboardFleetDir, writeScoreboard } from '../src/scoreboard';

const NOW = 1_800_000_000_000;
const SERVER = 'rs-sdk-demo.fly.dev';
let root = '';
let savedSide: string | undefined, savedPlan: string | undefined, savedFleetDir: string | undefined;
const write = (file: string, data: unknown) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };
const combat = (level: number) => ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic', 'Prayer', 'Hitpoints'].map(name => ({ name, level }));

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scoreboard-'));
    savedSide = process.env.FLEET_SIDE; savedPlan = process.env.SWARM_PLAN; savedFleetDir = process.env.FLEET_DIR;
    delete process.env.FLEET_SIDE; delete process.env.SWARM_PLAN; delete process.env.FLEET_DIR;
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    if (savedSide === undefined) delete process.env.FLEET_SIDE; else process.env.FLEET_SIDE = savedSide;
    if (savedPlan === undefined) delete process.env.SWARM_PLAN; else process.env.SWARM_PLAN = savedPlan;
    if (savedFleetDir === undefined) delete process.env.FLEET_DIR; else process.env.FLEET_DIR = savedFleetDir;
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

test('the public plan prices Slayer and a legacy activity file keeps provisional supplies without a finish', () => {
    const path = join(root, 'packages/planner/src');
    mkdirSync(path, { recursive: true });
    for (const name of ['haggis-boards.json', 'haggis-travel.json']) {
        copyFileSync(join(import.meta.dir, '../../planner/src', name), join(path, name));
    }
    write(join(root, 'research/hiscores-live.json'), { base: 'https://' + SERVER, tickMs: 400, takenAt: new Date(NOW).toISOString(),
        boards: [{ board: 'Overall', rows: [{ rank: 1, name: 'Leader', level: 1980, ticks: 100_000 }] }] });
    const { main, collection } = buildOwnerGoals({ root, now: NOW, statuses: [], questNames: [] });
    expect(main.modelTicks).toBeGreaterThan(62881);
    expect(main.gapTicks).toBe(Math.max(0, main.modelTicks! - 98_000));
    expect(main.evidence.some(e => /^0 of [1-9]\d* .*unmeasured/.test(e.gap ?? ''))).toBe(true);
    expect(collection.missing.some(m => m.consumer === 'main Overall')).toBe(true);
    const file = join(path, 'haggis-boards.json');
    const pack = JSON.parse(readFileSync(file, 'utf8'));
    const provisional = structuredClone(pack);
    provisional.activities.find((a: { id: string }) => a.id === 'fletch').evidence = 'ESTIMATE';
    write(file, provisional);
    const changed = buildOwnerGoals({ root, now: NOW, statuses: [], questNames: [] });
    expect(changed.main.evidence.some(e => /^1 of [1-9]\d* .*unmeasured/.test(e.gap ?? ''))).toBe(true);
    pack.activities = pack.activities.filter((a: { publicOnly?: boolean }) => !a.publicOnly);
    write(file, pack);
    const { main: partial, collection: staged } = buildOwnerGoals({ root, now: NOW, statuses: [], questNames: [] });
    expect(staged.missing.some(m => m.consumer === 'main Overall')).toBe(true);
    expect(partial.modelTicks).toBeNull();
    expect(partial.gapTicks).toBeNull();
    expect(partial.evidence.some(e => e.gap?.includes('Slayer'))).toBe(true);
});

test('an old Overall finish cannot set the public launch margin', () => {
    for (const level of [1881, 1980]) {
        write(join(root, 'research', 'hiscores-live.json'), { base: 'https://' + SERVER, tickMs: 400, takenAt: new Date(NOW).toISOString(),
            boards: [{ board: 'Overall', rows: [{ rank: 1, name: 'Leader', level, ticks: 26889 }] }] });
        const { main } = buildOwnerGoals({ root, now: NOW, statuses: [], questNames: [] });
        expect(main.recordTicks).toBe(level === 1980 ? 26889 : null);
        expect(main.gapTicks).toBeNull();
        expect(main.launchTargetTicks).toBe(level === 1980 ? 26351 : null);
    }
});

test('the record comes from the board file that the fleet refreshes, not from the older committed one', () => {
    const board = (ticks: number) => ({ base: 'https://' + SERVER, tickMs: 400, takenAt: new Date(NOW).toISOString(), boards: [{ board: 'Overall', rows: [{ rank: 1, name: 'Leader', level: 1980, ticks }] }] });
    write(join(root, 'research', 'hiscores-live.json'), { ...board(140_000), takenAt: new Date(NOW - 22 * 864e5).toISOString() });
    const main = () => buildOwnerGoals({ root, now: NOW, statuses: [], questNames: [] }).main;
    expect(main()).toMatchObject({ recordTicks: 140_000, evidence: [{ source: 'research/hiscores-live.json', gap: 'Record snapshot is stale; refresh before a scored launch' }, {}, {}] });
    const live = '.practice/live/specialist-launch/hiscores.json';
    write(join(root, ...live.split('/')), board(117_250));
    expect(main()).toMatchObject({ recordTicks: 117_250, launchTargetTicks: 114_905 });
    expect(main().evidence[0]).toEqual({ source: live, at: NOW, ageMs: 0 });
    // A file without the Overall board gives no record, so the committed one stays in use.
    write(join(root, ...live.split('/')), { ...board(1), boards: [] });
    expect(main().recordTicks).toBe(140_000);
});

test('the public scoreboard tracks Slayer and cannot finish on the 68-quest practice journal', () => {
    const names = questTargetNames(join(import.meta.dir, '../../..'));
    expect(names).toHaveLength(69);
    expect(questTargetNames(root)).toEqual([]);
    const title = 'Creature of Fenkenstrain';
    const row = { name: 'Helper', server: SERVER, at: NOW, skills: [{ name: 'Slayer', level: 73 }],
        ranks: [{ board: 'Slayer', rank: 1, at: NOW }], quests: names.filter(n => n !== title) };
    const goals = buildOwnerGoals({ root, now: NOW, statuses: [row], questNames: names });
    expect(goals.quests).toMatchObject({ complete: 68, total: 69, remaining: [title] });
    expect(goals.specialists.rank1s.map(r => r.board)).toEqual(['Slayer']);
    expect(goals.metrics['specialists.rank1:helper:Slayer']).toBe(1);
    write(join(root, '.practice', 'live', 'status', 'Helper.json'), row);
    const board = buildScoreboard(root, NOW);
    expect(board.skills).toHaveLength(20);
    expect(board.skills.find(s => s.skill === 'Slayer')?.bestLive).toBe(73);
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

test('the scoreboard reads the fleet directory the controllers use: FLEET_DIR, the fleet-data worktree, else the seed', () => {
    const seed = join(root, 'fleet'), worktree = join(root, '.practice', 'live', 'fleet-data', 'fleet'), override = join(root, 'elsewhere');
    expect(scoreboardFleetDir(root)).toBe(seed);
    write(join(worktree, 'owners.json'), { accounts: {} });
    expect(scoreboardFleetDir(root)).toBe(worktree);
    process.env.FLEET_DIR = override;
    expect(scoreboardFleetDir(root)).toBe(override);
    // Another side's snapshot in the FLEET_DIR folder reaches the board.
    write(join(override, 'owners.json'), { accounts: { Cook: { side: 'cloud', server: SERVER } } });
    write(join(override, 'snapshots', 'cloud.json'), { side: 'cloud', at: NOW - 60_000, accounts: [{ name: 'Cook', server: SERVER, at: NOW - 60_000, skills: [{ name: 'Cooking', level: 77 }] }] });
    const board = buildScoreboard(root, NOW);
    expect(board.skills.find(s => s.skill === 'Cooking')!.bestLive).toBe(77);
});

test('worn items that status.ts could not confirm (equipmentObserved: false) are not supply stock', () => {
    const build = Object.keys(KITS)[0]!, item = kitItems(build).equipment[0]!;
    mkdirSync(join(root, 'knowledge'), { recursive: true });
    copyFileSync(join(import.meta.dir, '..', '..', '..', 'knowledge', 'items.json'), join(root, 'knowledge', 'items.json'));
    write(join(root, 'swarm.json'), { army: [{ account: 'Pker', build }], jobs: [] });
    const row = (observed: boolean) => ({ name: 'Pker', server: SERVER, at: NOW - 1_000, skills: combat(99), inventory: [], equipment: [{ id: item.id, count: item.count }], equipmentObserved: observed });
    const collection = (observed: boolean) => buildOwnerGoals({ root, now: NOW, statuses: [row(observed)], questNames: [] }).collection;
    expect(collection(true).held).toBe(collection(false).held + 1);
    expect(collection(false).missing.length).toBe(collection(true).missing.length + 1);
});

test('a failed rename leaves no temporary scoreboard file', () => {
    // A directory with a file in it where the scoreboard goes: the rename fails on every platform.
    const file = join(root, 'out', 'scoreboard.json');
    write(join(file, 'keep'), {});
    expect(() => writeScoreboard(buildScoreboard(root, NOW), file)).toThrow();
    expect(readdirSync(join(root, 'out'))).toEqual(['scoreboard.json']);
});
