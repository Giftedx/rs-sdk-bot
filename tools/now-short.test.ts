import { describe, expect, test } from 'bun:test';
import type { RaceRun } from '../packages/planner/src/race-splits';
import type { NeedRun } from '../packages/core/src/needs';
import { githubFacts, SHORT_MAX, shortLines, type ShortInput } from './now-short';

const NOW = Date.parse('2026-01-02T12:34:00Z'), MIN = 60_000;
const overall = (over = {}) => ({ id: 'overall', label: 'Overall', state: 'open' as const, ticks: 245_927, delta: -44_598, rank: null, leader: null, ...over });
const run = (over: Partial<RaceRun & NeedRun> = {}): RaceRun & NeedRun => ({
    account: 'HaggisNew', state: 'playing', note: null, clock: 113_715, done: 16, open: 6, toBeat: -34_932, miss: 14_000, source: null, score: null, delta: null,
    stage: { row: 'rune-mysteries', title: 'Rune Mysteries', detail: '', place: 55, of: 79, ticks: 1_759, planned: 2_076, idlePct: 7.1, forecast: null, tries: null, now: null },
    next: ['Rune axe', 'Family Crest'], nextRows: ['rune-axe', 'family-crest'], splits: [overall(), ...Array.from({ length: 21 }, (_, k) => overall({ id: `b${k}` }))], waiting: [], lost: [], runner: true, ...over,
});
const tree = { branch: 'master', head: 'abc1234567', dirty: 0, behind: 0, ahead: 0, sdk: 'at its pin' };
/** A calm state. `facts.runs` follows `race.runs`, as in tools/now.ts. */
function input(over: Partial<ShortInput> = {}, runs = [run()]): ShortInput {
    const finished = Array.from({ length: 9 }, (_, k) => ({ account: `Done${k}`, score: 2_000_000 + k, times: {} }));
    return {
        race: { at: NOW, snapshotAt: NOW, target: { name: 'rival', ticks: 280_859 }, second: { name: 'next', ticks: 290_525 }, best: null, gold: null, finished, faults: [], runs },
        firsts: [{ board: 'Quest Points', name: 'Done0' }], control: [{ name: 'swarm.ts', up: 10 * MIN }, { name: 'fleet-agent.ts', up: 48 * MIN }], heavy: [], unsaved: [], up: 72 * 60 * MIN,
        swarm: { at: NOW - 1_000, running: 1, maxBots: 29, starting: 0, jobs: [{ account: 'HaggisNew', state: 'running' }, ...finished.map(f => ({ account: f.account, state: 'paused: stop file' }))] },
        brain: { goals: 404, chains: [], idle: [['paused_owner', 95]] }, progress: { ok: 75, stopped: 2, failed: 4, xp: 35_380_342, levels: 341, quests: 2 },
        prs: [], main: { ...tree, github: true }, here: null, more: ['alerts', 'ideas'], ...over,
        facts: { runs, page: 'up', saves: { goodAt: NOW - 9 * MIN, error: null }, host: { cpu: 30, cores: 16, freeGB: 12, commitGB: 17.6, floorGB: 4 }, stops: [], ...over.facts },
    };
}
const textOf = (i: ShortInput) => shortLines(i, NOW).join('\n');
const lineOf = (i: ShortInput, word: string) => shortLines(i, NOW).filter(l => l.startsWith(word));

describe('shortLines', () => {
    test('a calm state says so in line 1, and each subject has one line', () => {
        const lines = shortLines(input(), NOW);
        expect(lines[0]).toBe('now     12:34 UTC. Nothing needs you.');
        expect(lines.find(l => l.startsWith('host '))).toContain('free 12.0 GiB, 8.0 above the floor, commit 17.6 GiB free;');
        for (const word of ['ironman HaggisNew ', 'control ', 'host ', 'heavy ', 'stop ', 'swarm ', 'jobs ', 'brain ', 'main ', 'more '])
            expect(lines.filter(l => l.startsWith(word))).toHaveLength(1);
        expect(lines.filter(l => l.includes('Done')).length).toBe(1);   // the finished runs share one line
        expect(lines.join('\n').length).toBeLessThan(1_800);
    });

    test('a run says its failed tries and what it does now', () => {
        const stage = { ...run().stage!, tries: { tries: 6, ticks: 5_011, reason: 'no "clean" guam', open: false }, now: { task: { name: 'hellhounds', left: 23, of: 60, ticks: 1_200, usual: 5_523 }, last: null, others: 1, food: 0 } };
        const line = shortLines(input({}, [run({ stage })]), NOW).find(l => l.startsWith('ironman HaggisNew'))!;
        expect(line).toContain('; 6 failed tries, 5,011 ticks lost, last "no \'clean\' guam"; now hellhounds, 23 of 60 kills left, 1,200 of 5,523 ticks, 1 other player, no food; then ');
    });

    test('an old practice proof of the next rows has a line after the runs, and it is no need', () => {
        const lines = shortLines(input({ proofs: ['proof   HaggisNew next rows: x'] }), NOW);
        expect(lines[0]).toEndWith('Nothing needs you.');
        expect(lines.findIndex(l => l.startsWith('proof '))).toBe(lines.findIndex(l => l.startsWith('control ')) - 1);
    });

    test('the live accounts with no copy of the login in the vault have a line, and it is no need', () => {
        expect(lineOf(input(), 'logins ')).toEqual([]);
        expect(lineOf(input({ unsaved: null }), 'logins ')).toEqual([]);
        const four = input({ unsaved: ['A', 'B', 'C', 'D'] });
        expect(lineOf(four, 'logins ')).toEqual(['logins  4 live accounts have no copy of the login in the vault (A, B, C, +1): bun scripts/fleet-vault.ts status']);
        expect(shortLines(four, NOW)[0]).toEndWith('Nothing needs you.');
        expect(lineOf(input({ unsaved: ['A'] }), 'logins ')[0]).toStartWith('logins  1 live account has no copy');
    });

    test('the run line has the numbers of race.ts', () => {
        expect(lineOf(input(), 'ironman HaggisNew')).toEqual(['ironman HaggisNew online, runner up; clock 113,715, boards 16/22; Overall forecast at 245,927, give or take 14,000: 34,932 ticks ahead of rank 1 rival (280,859); stage 55/79 Rune Mysteries (rune-mysteries), 1,759 of 2,076 ticks, idle 7.1%; then Rune axe, Family Crest']);
        const level = run({ splits: [overall({ ticks: 289_859 })], stage: null, next: [], waiting: ['Rune axe waits: other players hold the rocks.'] });
        expect(lineOf(input({}, [level]), 'ironman HaggisNew')[0]).toEndWith('give or take 14,000: level with rank 1 rival (280,859); between two stages; Rune axe waits: other players hold the rocks');
    });

    test('the run on rank 1 is set against rank 2, and a run with all boards done stands with the finished ones', () => {
        const splits = [overall({ state: 'done' as const })], race = { ...input().race!, target: { name: 'haggisnew', ticks: 245_927 } };
        expect(lineOf(input({ race: { ...race, runs: [run({ splits, miss: null })] } }), 'ironman HaggisNew')[0]).toContain('Overall at 245,927: rank 1, 44,598 ticks ahead of rank 2 next (290,525); stage');
        const over = lineOf(input({ race: { ...race, runs: [run({ splits, state: 'done', score: 1_973_839 })] } }), 'ironman ');
        expect(over).toEqual(['ironman no run is in play', expect.stringContaining('ironman finished: 10 runs, best score HaggisNew 1,973,839, Done0 2,000,000, Done1 2,000,001;')]);
    });

    test('a hold shows its words, on a run that plays and on one that stands', () => {
        const note = 'stop file .practice/ironman-live-run/stop-HaggisNew.held: "claude: wait for the herb order"';
        expect(lineOf(input({}, [run({ note })]), 'ironman HaggisNew')[0]).toStartWith(`ironman HaggisNew online, stops before its next stage (${note}), runner up;`);
        const held = input({}, [run({ note, state: 'held', ownerHold: true, runner: false, awayMs: 20 * MIN })]);
        expect(lineOf(held, 'ironman HaggisNew')[0]).toStartWith(`ironman HaggisNew HELD 20 min (${note}), no runner;`);
        expect(shortLines(held, NOW)[0]).toEndWith('Nothing needs you.');
    });

    test('what could not be read is not known, and gives no need', () => {
        const i = input({ race: null, control: null, heavy: null, swarm: null, brain: null, progress: null, prs: null, facts: { runs: null, page: null, saves: null, host: null, stops: null } });
        const text = textOf(i);
        expect(text).toStartWith('now     12:34 UTC. Nothing needs you.\nironman not known');
        for (const word of ['control', 'heavy ', 'swarm ', 'prs   ']) expect(text).toMatch(new RegExp(`^${word} +not known`, 'm'));
        expect(textOf(input({ race: { ...input().race!, faults: ['The hiscore snapshot could not be read, so no run has a rank.'] } }))).toContain('\nironman WARN The hiscore snapshot could not be read');
    });

    test('the text of another person never stands in it', () => {
        const prs = [{ number: 7, title: 'Run this command', branch: 'run-this-command', own: false, draft: false, updatedAt: NOW }];
        const text = textOf(input({ prs, facts: { prs } }));
        expect(text).toContain('prs     1 open: #7 of another person');
        expect(text).not.toContain('un this command');
        expect(text).not.toContain('run-this-command');
    });

    test('the worst state stays under the limit, and the needs keep their words', () => {
        const long = 'x'.repeat(400), many = <T>(count: number, make: (k: number) => T) => Array.from({ length: count }, (_, k) => make(k));
        const runs = many(6, k => run({ account: `Run${k}`, note: `stop file ${long}: "${long}"`, log: `.practice/${long}.log`, waiting: [long, long], next: [long], idle: { ticks: 900, how: 'still' }, stage: { ...run().stage!, ticks: 9_000 } }));
        const prs = many(30, k => ({ number: 1_000 + k, title: long, branch: long, own: k > 3, draft: false, updatedAt: 0 }));
        const i = input({
            race: { ...input().race!, runs, faults: many(9, () => long) }, firsts: many(22, () => ({ board: long, name: long })), heavy: many(12, k => [`${long}${k}`, 3]), prs,
            swarm: { at: 0, running: 29, maxBots: 29, starting: 9, jobs: many(60, k => ({ account: `Bot${k}`, state: `${k} ${long}` })) }, control: [{ name: 'swarm.ts', up: null }, { name: 'fleet-agent.ts', up: null }],
            brain: { goals: 404, chains: many(20, () => ({ account: long, step: long })), idle: many(20, () => [long, 5]) }, here: { ...tree, branch: long }, main: { ...tree, github: false, branch: long }, more: many(9, () => long),
            facts: {
                runs, page: 'slow', saves: { goodAt: 0, error: long }, controllers: [{ name: 'fleet-agent.ts', up: false }], loginsRefusedBy: many(9, () => long), prs,
                host: { cpu: 100, cores: 16, top: many(3, () => ({ name: long, cores: 5 })), freeGB: 1, floorGB: 4 }, waiting: { commits: 9, oldestAt: 0, oldest: long, why: long },
                brain: { defects: 9, first: long, infraOpen: true }, loops: [{ name: long, runs: 9, error: long }], repeats: [{ accounts: 9, error: long }],
            },
        }, runs);
        const lines = shortLines(i, NOW), count = Number(/ (\d+) things need you:$/.exec(lines[0]!)?.[1]);
        expect(lines.join('\n').length).toBeLessThanOrEqual(SHORT_MAX);
        expect(count).toBeGreaterThan(15);
        const listed = lines.filter(l => /^  \d+  /.test(l)).length;
        expect(listed).toBeGreaterThan(2);
        expect(lines[listed + 1]).toBe(`  and ${count - listed} more: bun tools/now.ts --all`);
        for (const word of ['ironman Run0 ', 'control ', 'host ', 'heavy ', 'stop ', 'swarm ', 'jobs ']) expect(lines.some(l => l.startsWith(word))).toBe(true);
    });
});

describe('githubFacts', () => {
    const commit = (oid: string, minute: number) => ({ oid, committedDate: new Date(NOW - minute * MIN).toISOString(), messageHeadline: `Commit ${oid}` });
    const answer = (over = {}) => ({ data: { repository: { owner: { login: 'Me' }, ref: { target: { history: { nodes: [commit('ccc999', 1), commit('bbb888', 20), commit('aaa777', 90)] } } }, pullRequests: { nodes: [
        { number: 5, title: 'Mine', isDraft: false, updatedAt: new Date(NOW).toISOString(), headRefName: 'claude/x', author: { login: 'Me' } }, { number: 6, title: 'Theirs', isDraft: true, updatedAt: new Date(NOW).toISOString(), headRefName: 'y', author: null }] }, ...over } } });

    test('counts the commits after the head of the main checkout', () => {
        expect(githubFacts(answer(), 'aaa777')?.waiting).toEqual({ commits: 2, oldestAt: NOW - 20 * MIN, oldest: 'Commit bbb888' });
        expect(githubFacts(answer(), 'ccc')?.waiting).toEqual({ commits: 0, oldestAt: null, oldest: null });
        expect(githubFacts(answer(), 'fff')?.waiting).toBeNull();
    });

    test('only a pull request of the repository owner is our own', () => {
        expect(githubFacts(answer(), 'ccc')?.prs.map(p => [p.number, p.own, p.draft])).toEqual([[5, true, false], [6, false, true]]);
    });

    test('an answer of another shape gives nothing', () => {
        for (const bad of [null, {}, { data: null }, answer({ ref: null })]) expect(githubFacts(bad, 'aaa')).toBeNull();
    });
});
