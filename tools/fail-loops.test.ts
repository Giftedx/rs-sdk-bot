import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { crossAccountFaults, crossAccountLines, errorKey, failLoops, fixState, closeCalls, ledgerRows, loopLines, readRecentResults, seedLogs, type LiveTry, type ResultRow } from './fail-loops';

const now = 1_800_000_000_000;
const run = (name: string, endAgo: number, secs: number, text: string, ok = false, goal = 'headless arrows'): ResultRow =>
    ({ name, goal, ok, text, at: now - endAgo, started: now - endAgo - secs * 1000 });

test('errorKey drops the fail prefix and reads numbers as #', () => {
    expect(errorKey('fail Error: headless BANK_PACK: bank did not open')).toBe('Error: headless BANK_PACK: bank did not open');
    expect(errorKey('RESULT fail {"loots":0,"ticks":6}')).toBe('{"loots":#,"ticks":#}');
});

test('three short failed runs with one error on one account are a loop; long, old, passed or mixed runs are not', () => {
    const bank = 'fail Error: headless BANK_PACK: bank did not open';
    const rows = [run('Shaftmaker', 60_000, 3, bank), run('Shaftmaker', 120_000, 5, bank), run('Shaftmaker', 180_000, 3, bank),
        // A long run, an old run, a passed run and another account do not count.
        run('BowBeforeMe', 60_000, 300, bank), run('BowBeforeMe', 3 * 3600_000, 3, bank), run('BowBeforeMe', 90_000, 3, 'RESULT ok', true),
        run('BowBeforeMe', 100_000, 3, bank), run('BowBeforeMe', 110_000, 3, bank)];
    const loops = failLoops(rows, now);
    expect(loops).toEqual([{ name: 'Shaftmaker', goal: 'headless arrows', error: 'Error: headless BANK_PACK: bank did not open', runs: 3, medianSec: 3, lastAt: now - 60_000 }]);
    expect(loopLines(loops)).toEqual(['Shaftmaker 3x 3 s: headless arrows | Error: headless BANK_PACK: bank did not open']);
    // Two errors on one account are two groups, each under the run count.
    expect(failLoops([run('A', 1, 3, 'fail x'), run('A', 2, 3, 'fail y'), run('A', 3, 3, 'fail x')], now)).toEqual([]);
    // A row with no start time proves no run length.
    expect(failLoops([{ name: 'A', ok: false, text: 'fail x', at: now }, { name: 'A', ok: false, text: 'fail x', at: now }, { name: 'A', ok: false, text: 'fail x', at: now }], now)).toEqual([]);
});

test('readRecentResults reads the tail and skips a cut first line and bad lines', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fail-loops-')), file = join(dir, 'results.jsonl');
    writeFileSync(file, [JSON.stringify({ name: 'Old', text: 'x'.repeat(200) }), 'not json', JSON.stringify({ name: 'New', ok: false }), ''].join('\n'));
    expect(readRecentResults(file).map(r => r.name)).toEqual(['Old', 'New']);
    expect(readRecentResults(file, 40).map(r => r.name)).toEqual(['New']);
    expect(readRecentResults(join(dir, 'missing.jsonl'))).toEqual([]);
});

test('an error that ends short runs of three accounts in 24 h is a cross-account fault, whatever the goal', () => {
    const tree = 'fail quest-sweep tree missing 2434:2 (unsold; others in shops)';
    const rows = [run('Fatstack', 60_000, 20, tree, false, 'goal:quest_board:tree'), run('Fingerblastr', 7200_000, 7, tree, false, 'goal:quest_board:tree'),
        run('Earlyshooter', 20 * 3600_000, 22, tree.replace('2434:2', '2434:3'), false, 'goal:quest_board:arena'),
        // A long run, a run older than 24 h and a passed run do not count; two accounts are not enough.
        run('Billionaire', 60_000, 300, tree), run('Billionaire', 25 * 3600_000, 5, tree), run('Billionaire', 90_000, 5, 'RESULT ok', true),
        run('A', 1, 3, 'fail x'), run('B', 2, 3, 'fail x')];
    const faults = crossAccountFaults(rows, now);
    expect(faults).toEqual([{ error: 'quest-sweep tree missing #:# (unsold; others in shops)', runs: 3, accounts: 3, goals: 2, lostSec: 49, lastAt: now - 60_000 }]);
    expect(crossAccountLines(faults)).toEqual(['3x on 3 accounts, 2 goals, 49 s in runs: quest-sweep tree missing #:# (unsold; others in shops)']);
});

const REASON = 'Slayer assignment not observed', TRAIN = 'scripts/route/slayer-training.ts 99';
const played = (place: number, over: Partial<LiveTry> = {}): LiveTry =>
    ({ at: -place, release: 'r', from: 0, done: 0, end: 0, ok: [], tasks: 0, step: null, reason: null, stage: 'Haggis plan-64-slayer-99', place, ...over });
const failedAt = (place: number, over: Partial<LiveTry> = {}) => played(place, { step: TRAIN, reason: REASON, ...over });

test('the state of a fix comes from the tries on a release that holds it', () => {
    const state = (failure: string | null, ...tries: LiveTry[]) => fixState({ place: 5 }, failure, tries).state;
    expect(state(REASON, failedAt(6))).toBe('not live yet');
    expect(state(REASON, failedAt(6), played(5))).toBe('pending');
    expect(state(REASON, failedAt(6), played(5, { ok: [TRAIN] }))).toBe('confirmed live');
    expect(state(REASON, failedAt(6), played(4, { tasks: 1 }))).toBe('confirmed live');
    expect(state(REASON, failedAt(6), played(4, { ok: ['scripts/generated/quest-favour.ts'] }))).toBe('pending');
    expect(fixState({ place: 5 }, REASON, [failedAt(6), played(5, { ok: [TRAIN] }), failedAt(3)])).toEqual({ state: 'back again', by: 'Haggis plan-64-slayer-99' });
    // Neither a fault with no live failure nor a failure outside a step shows its case again when the code plays.
    expect(state(null, failedAt(6), played(5, { ok: [TRAIN] }))).toBe('pending');
    expect(state(REASON, failedAt(6, { step: null }), played(5, { ok: [TRAIN] }))).toBe('pending');
});

test('each row of the catch ledger is read, and each test file that it names exists', () => {
    const text = readFileSync(join(import.meta.dir, '..', 'research', 'catch-ledger.md'), 'utf8'), rows = ledgerRows(text);
    expect(rows).toHaveLength(text.split('\n').filter(l => /^\| [#`]/.test(l)).length);
    // The check of a change that is not merged comes with its merge.
    const merged = ledgerRows(text.split('## Not merged')[0]!).length;
    expect(ledgerRows('| #12 | A fault. | live | `it failed` | none |')).toEqual([{ pr: '#12', fault: 'A fault.', foundBy: 'live', failure: 'it failed', check: null }]);
    const files = new Set([...new Bun.Glob('{packages,scripts,tools}/**/*.test.ts').scanSync({ cwd: join(import.meta.dir, '..') })].map(f => basename(f)));
    expect(ledgerRows('| `claude/x` | A fault. | review | none | `x.test.ts` |')[0]).toMatchObject({ pr: 'claude/x', failure: null });
    for (const [i, r] of rows.entries()) {
        expect(['live', 'practice', 'review']).toContain(r.foundBy);
        if (i < merged) for (const [, name] of r.check?.matchAll(/`([^`]+\.test\.ts)`/g) ?? []) expect(files).toContain(name!);
        if (r.check) expect(r.check).toMatch(/^`[^`]+\.test\.ts`$|^bench `[^`]+`$/);
    }
});

const row = (name: string, ...lines: string[]) => [`PLAN_ROW_START {"stage":"plan-1-${name}","row":"${name}"}`, ...lines, `PLAN_ROW_DONE {"stage":"plan-1-${name}"}`];
const step = (command: string) => `PLAN_ROW_STEP {"step":"scripts/${command}","result":"RESULT ok"}`;
const state = (items: Record<string, number>, hitpoints = 13_034_431) => `STAGE_STATE ${JSON.stringify({ skills: { Hitpoints: hitpoints }, items })}`;
const closeRows = (...lines: string[]) => closeCalls(lines.join('\n'), 'log', 99).calls.map(c => [c.row, c.left === null ? null : Math.round(c.left * 100), c.signs]);

test('a green row with Hitpoints under a quarter of the level is a close call, and Koschei is none', () => {
    const low = 'RESULT ok qp=2  ticks=603 hpMin=12 eats=0';
    expect(closeRows(...row('misc', low, step('aio-quester.ts sweep horror')))).toEqual([['misc', 12, ['12 of 99 Hitpoints']]]);
    expect(closeRows(...row('misc', 'RESULT ok hpMin=1', step('aio-quester.ts sweep viking')))).toEqual([]);
    expect(closeRows(...row('misc', 'RESULT ok hpMin=25', step('aio-quester.ts sweep horror')))).toEqual([]);
    // 10 of 10 Hitpoints is no danger. The level is that of the row start.
    expect(closeCalls(row('ghost', 'RESULT ok hpMin=10', step('quest-priest.ts')).join('\n'), 'log').calls).toEqual([]);
    // A row that did not finish is a failure, not a close call.
    expect(closeRows(...row('misc', low, step('aio-quester.ts sweep horror')).slice(0, -1))).toEqual([]);
});

test('hits with no prayer point, the last food, a flight and a third repeat are signs, with the lowest Hitpoints of their step', () => {
    const hit = (damage: number, reason: string, name: string) => `PRAYER_DAMAGE {"damage":${damage},"candidate":{"name":"${name}"},"points":0,"reason":"${reason}"} bot=x`;
    expect(closeRows(...row('mm', hit(20, 'protectable', 'Skeleton'), hit(9, 'protectable', 'Spider'), 'RESULT ok hpMin=40', step('aio-quester.ts mm')))).toEqual([['mm', 40, ['0 prayer points at 2 hits for 29 by Skeleton, Spider (lowest Hitpoints 40%)']]]);
    expect(closeRows(...row('mm', hit(90, 'koschei-drain', 'Koschei the deathless'), hit(9, 'protectable', 'Spider'), 'RESULT ok hpMin=40', step('aio-quester.ts mm')))).toEqual([]);
    expect(closeRows(...row('mm', 'HP_FLOOR eat hp=36/75 floor=38 maxHit=19 food=2227 left=0 by=x', 'HP_FLOOR escape hp=34/75 floor=38 maxHit=19 food=0 by=x', step('aio-quester.ts mm')))).toEqual([['mm', 45, ['a flight at 34 of 75 Hitpoints', 'the last food eaten at 36 of 75 Hitpoints']]]);
    const again = (n: number) => `QUEST_RETRY {"label":"door","attempt":${n}}`;
    expect(closeRows(...row('late', again(1), again(2), again(3), again(4), step('aio-quester.ts x')))).toEqual([['late', null, ['repeat 4 of door']]]);
    expect(closeRows(...row('late', again(1), again(2), step('aio-quester.ts x')))).toEqual([]);
});

test('a row that passed after a failed try is a close call, and a planned offline wait is none', () => {
    const start = row('alch')[0]!;
    expect(closeRows(start, 'RESULT fail Error: STEP lundail: RESULT fail no laws  xp=magic=1', ...row('alch', 'RESULT ok'))).toEqual([['alch', null, ['an earlier try failed: no laws']]]);
    expect(closeRows(start, 'RESULT fail bakery depleted wait_offline=2400 ticks=9', ...row('alch', 'RESULT ok'))).toEqual([]);
});

test('laws or coins that a row uses up are a close call', () => {
    expect(closeRows(state({ 'Law rune': 7, Coins: 50 }), ...row('ends', step('x.ts')), state({ Coins: 9 }))).toEqual([['ends', null, ['7 law runes at the start, 0 at the end']]]);
});

test('one session of several steps gives its lowest Hitpoints to no step, and a log with no plan row is one row', () => {
    const eat = 'EAT_GUARD {"eats":0,"hp":[99,5,60]} bot=x';
    expect(closeRows(...row('one', eat, step('x.ts')))).toEqual([['one', 5, ['5 of 99 Hitpoints']]]);
    expect(closeRows(...row('many', step('x.ts'), step('y.ts'), eat, step('z.ts')))).toEqual([]);
    expect(closeRows('START 1 2 3', '[bench] RESULT ok hpMin=9')).toEqual([['log', 9, ['9 of 99 Hitpoints']]]);
    expect(closeRows('RESULT fail hpMin=9')).toEqual([]);
});

test('the logs of a hosted run come by seed, each log once', () => {
    const route = 'route-chain-x-s8-abc\\seed-8\\';
    expect(seedLogs([`${route}02-b.log`, `${route}00-a.log`, `${route}00-a.bench.log`, `${route}report.json`, `${route}output\\extra_route_x_00-a.log`, 'probe-inputs-x-s8-abc\\seed-8\\00-a.log']))
        .toEqual([{ where: 'seed-8', files: ['probe-inputs-x-s8-abc\\seed-8\\00-a.log', `${route}02-b.log`] }]);
    expect(seedLogs(['bench-s7-abc/output/horror.log', 'bench-s9-abc/output/horror.log']).map(s => [s.where, s.files.length])).toEqual([['seed-7', 1], ['seed-9', 1]]);
});
