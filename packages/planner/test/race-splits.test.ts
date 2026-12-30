import { describe, expect, test } from 'bun:test';
import { boardIdOf, boardMax, ironmanBoards, type IronSnapshot } from '../src/ironman-hiscores';
import { bestRun, blockPasses, BOARD_COUNT, costWithoutLuck, finishedRun, goldPasses, goldSplits, lostRows, overallRival, overallTarget, overallWords, raceRun, rowTicksLeft, rowTitle, usualMiss, type DropHunt, type PlannedRow, type RowPass, type RunInput } from '../src/race-splits';

const ids = ironmanBoards().map(b => boardIdOf(b.category)!);
/** A snapshot where `done` maps an account to its finished boards by id. An account in `others` is not on the Iron Man boards. */
function snapshot(done: Record<string, Record<string, number>>, others: Record<string, number> = {}): IronSnapshot {
    return {
        base: '', takenAt: '2026-01-01T00:00:00Z', points: {},
        boards: ironmanBoards().map(({ board, category }) => {
            const id = boardIdOf(category)!;
            const rows = Object.entries(done).flatMap(([name, times]) => times[id] === undefined ? [] : [{ name, level: boardMax(category), ticks: times[id]! }])
                .sort((a, b) => a.ticks - b.ticks).map((r, i) => ({ ...r, rank: i + 1 }));
            return { board, category, total: rows.length, rows } as IronSnapshot['boards'][number];
        }),
        others: Object.entries(others).map(([name, ticks]) => ({
            name, ironman: false, reason: 'legacy',
            boards: ironmanBoards().map(({ category }) => ({ category, rank: 1, level: boardMax(category), ticks })),
        })),
    };
}
const all = (ticks: number) => Object.fromEntries(ids.map(id => [id, ticks]));
const skills = ids.filter(id => id !== 'overall' && id !== 'questpoints');
const [first, second, ...rest] = skills as [string, string, ...string[]];
const order: PlannedRow[] = [
    { id: 'a', label: 'Row A', ticks: 100, boards: [first] },
    { id: 'b', label: 'Row B', ticks: 200, boards: [second] },
    { id: 'c', label: 'Row C', ticks: 300, boards: [...rest, 'questpoints'] },
];
const input = (over: Partial<RunInput> = {}): RunInput =>
    ({ account: 'Runner', state: 'playing', note: null, clock: 150, order, passed: new Set(['a']), current: { row: 'b', ticks: 50, idlePct: 4 }, settled: {}, ...over });
const split = (run: ReturnType<typeof raceRun>, id: string) => run.splits.find(s => s.id === id)!;

describe('race splits', () => {
    test('a finished run needs all 22 boards, on the Iron Man boards or in the other accounts', () => {
        const s = snapshot({ winner: all(10), half: { [first]: 5 } }, { Legacy: 20 });
        s.others![0]!.name = 'legacy';
        expect(BOARD_COUNT).toBe(22);
        expect(finishedRun(s, 'Winner')).toMatchObject({ score: 220, rank: 1 });
        expect(finishedRun(s, 'half')).toBeNull();
        expect(finishedRun(s, 'Legacy')).toMatchObject({ score: 440, rank: null });
        expect(finishedRun(null, 'Winner')).toBeNull();
        expect(bestRun([finishedRun(s, 'Legacy')!, finishedRun(s, 'Winner')!])?.account).toBe('Winner');
        expect(bestRun([])).toBeNull();
    });

    test('a done board keeps its hiscore time, a later board gets the clock plus the plan ticks before it', () => {
        const s = snapshot({ winner: all(400), runner: { [first]: 90 } });
        const run = raceRun(input(), s, finishedRun(s, 'winner'));
        expect(split(run, first)).toMatchObject({ state: 'done', ticks: 90, delta: -310, rank: 1 });
        expect(split(run, second)).toMatchObject({ state: 'next', ticks: 300, delta: -100, rank: null });
        expect(split(run, 'questpoints')).toMatchObject({ state: 'open', ticks: 600, delta: 200 });
        // Overall completes with the last skill.
        expect(split(run, 'overall')).toMatchObject({ ticks: 600, delta: 200 });
        expect(run.splits.map(x => x.ticks)).toEqual(run.splits.map(x => x.ticks).toSorted((a, b) => a! - b!));
        expect(run).toMatchObject({ done: 1, open: 21, score: 90 + 300 + 20 * 600, state: 'playing' });
        expect(run.delta).toBe(run.score! - 22 * 400);
        expect(run.stage).toMatchObject({ row: 'b', place: 2, of: 3, ticks: 50, planned: 200 });
        expect(run.next).toEqual(['Row C']);
    });

    test('the Overall finish is set against rank 1 only when rank 1 has finished', () => {
        expect(raceRun(input(), snapshot({ winner: all(400) }), null).toBeat).toBe(200);
        const s = snapshot({ winner: all(700) });
        expect(raceRun(input(), s, null).toBeat).toBe(-100);
        expect(overallTarget(s)).toEqual({ name: 'winner', ticks: 700 });
        s.boards.find(b => b.board === 'Overall')!.rows[0]!.level = 1500;
        expect(raceRun(input(), s, null).toBeat).toBeNull();
    });

    test('the run that holds rank 1 itself is set against rank 2', () => {
        const s = snapshot({ runner: all(500), next: all(700) }), race = { target: overallTarget(s), second: overallTarget(s, 2) };
        expect(race).toEqual({ target: { name: 'runner', ticks: 500 }, second: { name: 'next', ticks: 700 } });
        expect(raceRun(input({ account: 'Runner' }), s, null).toBeat).toBe(-200);
        expect(raceRun(input({ account: 'Next' }), s, null).toBeat).toBe(200);
        expect(overallRival(race, 'Runner')).toEqual({ rank: 2, rival: race.second });
        expect(overallRival(race, 'Other')).toEqual({ rank: 1, rival: race.target });
        expect(overallWords(race, 'Runner', 500)).toBe('rank 1, 200 ticks ahead of rank 2 next (700)');
        expect(overallWords(race, 'Next', 700)).toBe('200 ticks behind rank 1 runner (500)');
        expect(overallWords(race, 'Other', 520, 30)).toBe('level with rank 1 runner (500)');
        // Nobody else has finished: there is no time to name.
        const alone = snapshot({ runner: all(500) });
        expect(raceRun(input({ account: 'Runner' }), alone, null).toBeat).toBeNull();
        expect(overallWords({ target: overallTarget(alone), second: overallTarget(alone, 2) }, 'Runner', 500)).toBe('rank 1');
        expect(overallWords({ target: null, second: null }, 'Runner', 500)).toBe('');
    });

    test('a board whose row passed without it gets a finish: the last quest row, or the end of the run', () => {
        const rows: PlannedRow[] = [{ id: 'a', label: 'A', ticks: 100, boards: [first, 'questpoints'] }, { id: 'q', label: 'Q', ticks: 50, boards: [], quests: true }, { id: 'c', label: 'C', ticks: 300, boards: [second, ...rest] }];
        const run = raceRun(input({ order: rows, current: null }), snapshot({}), null);
        expect(split(run, 'questpoints')).toMatchObject({ state: 'next', ticks: 200 });
        expect(split(run, first)).toMatchObject({ state: 'open', ticks: 500 });
    });

    test('the place of a stage counts the rows that passed, also when a row before it waits', () => {
        const run = (passed: string[], row: string) => raceRun(input({ passed: new Set(passed), current: { row, ticks: 0, idlePct: null } }), snapshot({}), null).stage;
        expect(run(['a'], 'c')).toMatchObject({ place: 2, of: 3 });
        expect(run(['a', 'c'], 'b')).toMatchObject({ place: 3, of: 3 });
        // A row that plays again counts once.
        expect(run(['a', 'b'], 'b')).toMatchObject({ place: 2, of: 3 });
    });

    test('Overall is finished when the 20 skills are, before the hiscores show it and with Quest Points open', () => {
        const settled: Record<string, number> = Object.fromEntries(skills.map((id, i) => [id, 100 + i]));
        const run = raceRun(input({ settled }), snapshot({ winner: all(400) }), null);
        expect(split(run, 'overall')).toMatchObject({ state: 'done', ticks: 119 });
        expect(run).toMatchObject({ done: 21, open: 1, miss: null, toBeat: -281 });
        const { [first]: _, ...without } = settled;
        expect(split(raceRun(input({ settled: without }), snapshot({}), null), 'overall').state).not.toBe('done');
    });

    test('a forecast has the usual miss of its part of the run', () => {
        const misses = [0, 0.49, 0.5, 0.74, 0.75, 1, 1.2].map(share => usualMiss(share * 1_000, 1_000));
        expect(misses).toEqual(misses.toSorted((a, b) => b - a));
        expect(new Set(misses).size).toBe(3);
        expect(raceRun(input(), snapshot({}), null).miss).toBe(usualMiss(150, 600));
        // A plan that does not finish every skill gives no Overall forecast.
        expect(raceRun(input({ order: order.slice(0, 2) }), snapshot({}), null).miss).toBeNull();
    });

    test('a run names the source of its ticks and the rows that wait', () => {
        expect(raceRun(input(), snapshot({}), null)).toMatchObject({ source: null, waiting: [] });
        expect(raceRun(input({ source: 'practice run 7', waiting: ['A waits.'] }), snapshot({}), null)).toMatchObject({ source: 'practice run 7', waiting: ['A waits.'] });
    });

    test('a stage over its plan adds no negative time, and a row played early leaves the rows before it to play', () => {
        const over = raceRun(input({ current: { row: 'b', ticks: 900, idlePct: null } }), snapshot({}), null);
        expect(split(over, second).ticks).toBe(150);
        const early = raceRun(input({ passed: new Set(['b']), settled: { [second]: 140 }, current: { row: 'c', ticks: 0, idlePct: null } }), snapshot({}), null);
        expect(split(early, 'questpoints').ticks).toBe(450);
        expect(split(early, first).ticks).toBe(550);
        expect(split(early, 'overall').ticks).toBe(550);
    });

    test('with its XP share known, a slow row keeps that share of its planned ticks', () => {
        // Half of the 200 planned ticks are left, whatever the row has played: 150 + 100.
        for (const ticks of [50, 120, 900]) expect(split(raceRun(input({ current: { row: 'b', ticks, idlePct: null, xpLeft: 0.5 } }), snapshot({}), null), second).ticks).toBe(250);
        const last = raceRun(input({ current: { row: 'b', ticks: 900, idlePct: null, xpLeft: 0 } }), snapshot({}), null);
        expect(split(last, second).ticks).toBe(150);
        expect(split(last, 'questpoints').ticks).toBe(450);
    });

    test('the own pace of the run moves the ticks that are left, the more the longer it has played', () => {
        const left = (ticks: number, share: number) => rowTicksLeft(60_000, { ticks: 0, xpLeft: 0.5, own: { ticks, share } });
        expect(left(0, 0)).toBeCloseTo(30_000);
        // On the planned pace, then at half the pace for a tenth and for a half of the XP.
        expect(left(6_000, 0.1)).toBeCloseTo(30_000);
        expect(Math.round(left(12_000, 0.1))).toBe(32_093);
        expect(Math.round(left(60_000, 0.5))).toBe(38_182);
        const stage = raceRun(input({ current: { row: 'b', ticks: 120, idlePct: null, xpLeft: 0.5 } }), snapshot({}), null).stage!;
        expect(stage.forecast).toBe(220);
        expect(raceRun(input({ current: { row: 'b', ticks: 120, idlePct: null } }), snapshot({}), null).stage!.forecast).toBeNull();
    });

    test('a board of a passed row counts as done before the hiscores show it, then the hiscore time wins', () => {
        const waiting = raceRun(input({ settled: { [first]: 120 } }), snapshot({}), null);
        expect(split(waiting, first)).toMatchObject({ state: 'done', ticks: 120, rank: null });
        expect(waiting.score).not.toBeNull();
        expect(split(raceRun(input({ settled: { [first]: 120 } }), snapshot({ runner: { [first]: 90 } }), null), first).ticks).toBe(90);
        // With no such time the board is open to the end of the run.
        expect(split(raceRun(input(), snapshot({}), null), first)).toMatchObject({ state: 'open', ticks: 600 });
    });

    test('a run with all boards is done, and a run between two stages has no stage', () => {
        const run = raceRun(input({ passed: new Set(['a', 'b', 'c']), current: null }), snapshot({ runner: all(7) }), null);
        expect(run).toMatchObject({ state: 'done', done: 22, open: 0, stage: null, next: [], score: 154 });
    });

    test('row titles are short names', () => {
        expect(rowTitle('wc-3t-draynor', 'Woodcutting to 99 with 3-tick willows')).toBe('Woodcutting: 3-tick Draynor');
        expect(rowTitle('fletch-10-unlock', '')).toBe('Fletching to 10');
        expect(rowTitle('witchs-house', "Witch's House (Hitpoints)")).toBe("Witch's House");
        expect(rowTitle('rune-axe', 'Mine and smith a rune axe > bank > next: a long plan')).toBe('Rune axe');
    });
});

describe('where the ticks went', () => {
    const pass = (account: string, row: string, ticks: number, over: Partial<RowPass> = {}): RowPass =>
        ({ account, row, ticks, at: 0, open: 20, clean: true, work: { qp: 1, xp: {} }, ...over });
    const xp = (skills: Record<string, number>, qp = 1) => ({ work: { qp, xp: skills } });
    const best = (plan: string[], passes: RowPass[]) => goldSplits(goldPasses(plan, passes));

    test('the best pass of a row is the least clean one with the work that most runs did', () => {
        const passes = [pass('A', 'a', 100), pass('B', 'a', 95), pass('C', 'a', 40, { clean: false }), pass('D', 'a', 30, xp({}, 3)), pass('E', 'a', 20, { work: null }), pass('A', 'gone', 5)];
        expect(best(['a', 'b'], passes)).toEqual({ ticks: 95, rows: { a: { ticks: 95, account: 'B' } } });
        expect(best(['a'], [passes[2]!, passes[4]!])).toBeNull();
        // The XP can differ by a tenth, or by 25,000 when that is more.
        const like = (a: number, b: number) => best(['a'], [pass('A', 'a', 100, xp({ mining: a })), pass('B', 'a', 95, xp({ mining: b })), pass('C', 'a', 99, xp({ mining: a }))])!.rows.a!.account;
        expect([like(500_000, 455_000), like(500_000, 440_000), like(0, 24_000), like(0, 26_000)]).toEqual(['B', 'C', 'B', 'C']);
    });

    test('a run that skipped a row shows no pace for it', () => {
        const skipped = pass('Skips', 'a', 0);
        expect(best(['a'], [skipped, pass('Best', 'a', 100), pass('Me', 'a', 140)])).toEqual({ ticks: 100, rows: { a: { ticks: 100, account: 'Best' } } });
        // Only this run played the row, so no pass tells how much of its time was waste.
        expect(lostRows([pass('Me', 'a', 1_567)], goldPasses(['a'], [skipped]))).toEqual([]);
    });

    test('rows that share work compare as one block, and the best block is one pass, not the sum of the row minimums', () => {
        const runs = [
            [pass('A', 'holy-grail', 1_000, xp({ defence: 0 })), pass('A', 'dragon-slayer', 3_000, { ...xp({ defence: 400_000 }), open: 12 })],
            [pass('B', 'holy-grail', 3_100, xp({ defence: 400_000 })), pass('B', 'dragon-slayer', 1_200, { ...xp({ defence: 0 }), open: 11 })],
        ].map(blockPasses);
        expect(runs[1]).toEqual([{ ...pass('B', 'holy-grail+dragon-slayer', 4_300, xp({ defence: 400_000 }, 2)), open: 11 }]);
        expect(best(['dragon-slayer', 'holy-grail'], runs.flat())).toEqual({ ticks: 4_000, rows: { 'holy-grail+dragon-slayer': { ticks: 4_000, account: 'A' } } });
        expect(lostRows(runs[1]!, goldPasses(['holy-grail'], runs.flat()))).toEqual([
            { row: 'holy-grail+dragon-slayer', title: 'Holy Grail and Dragon Slayer', ticks: 4_300, best: 4_000, bestBy: 'A', open: 11, cost: 3_300 },
        ]);
        // One part that is not clean, or that has no receipt, spoils the block. A part that still runs hides it.
        const [grail, slayer] = [pass('C', 'holy-grail', 1), pass('C', 'dragon-slayer', 1)];
        expect(blockPasses([grail, { ...slayer, clean: false }])).toMatchObject([{ clean: false }]);
        expect(blockPasses([grail, { ...slayer, work: null }])).toMatchObject([{ work: null }]);
        expect(blockPasses([grail, { ...slayer, running: true }])).toEqual([]);
    });

    test('the rows that cost a run the most board ticks come first, at most eight', () => {
        const rows = Array.from({ length: 10 }, (_, i) => `row-${i}`), gold = goldPasses(rows, rows.map(row => pass('Best', row, 100)));
        // Row 0 is even with the best and row 1 is faster. Row 9 did other work.
        const mine = rows.map((row, i) => pass('Me', row, i === 1 ? 90 : 100 + i, { open: 22 - i, ...i === 9 ? xp({}, 5) : {} }));
        const lost = lostRows(mine, gold, new Map([['row-8', 'Row eight']]));
        expect(lost.map(l => l.cost)).toEqual([8 * 14, 7 * 15, 6 * 16, 5 * 17, 4 * 18, 3 * 19, 2 * 20]);
        expect(lost[0]).toEqual({ row: 'row-8', title: 'Row eight', ticks: 108, best: 100, bestBy: 'Best', open: 14, cost: 112 });
        const many = Array.from({ length: 12 }, (_, i) => `many-${i}`);
        expect(lostRows(many.map(row => pass('Me', row, 101)), goldPasses(many, many.map(row => pass('Best', row, 100))))).toHaveLength(8);
    });

    test('drop luck is a part of the lost ticks: the kills above those of the best pass for as many drops, at its pace', () => {
        const hunt = (kills: number, ticks: number, drops = 3, item = 288) => ({ item, kills, drops, ticks });
        const lost = (ticks: number, mine: DropHunt[], theirs: DropHunt[]) => lostRows([pass('Me', 'a', ticks, { hunts: mine })], goldPasses(['a'], [pass('Best', 'a', 1_696, { hunts: theirs })]))[0]!;
        // 48 kills more take 637 ticks at the pace of the best pass, and the hunt took 543 ticks more.
        const early = lost(2_307, [hunt(66, 782)], [hunt(18, 239)]);
        expect(early).toEqual({ row: 'a', title: 'A', ticks: 2_307, best: 1_696, bestBy: 'Best', open: 20, cost: 611 * 20, luck: 543 });
        expect(costWithoutLuck(early)).toBe(68 * 20);
        // A slow hunt with as many kills is no luck. A hunt for more drops needs more kills.
        expect(lost(2_307, [hunt(18, 782)], [hunt(18, 239)])).not.toHaveProperty('luck');
        expect(lost(2_307, [hunt(36, 478, 6)], [hunt(18, 239)])).not.toHaveProperty('luck');
        // Luck is no more than the lost ticks, and a drop that the best pass did not hunt tells nothing.
        expect(lost(1_700, [hunt(66, 782)], [hunt(18, 239)]).luck).toBe(4);
        expect(lost(2_307, [hunt(66, 782)], [hunt(18, 239, 3, 526)])).not.toHaveProperty('luck');
        // A block has the hunts of its rows.
        expect(blockPasses([pass('Me', 'holy-grail', 1, { hunts: [hunt(1, 2)] }), pass('Me', 'dragon-slayer', 1)])[0]!.hunts).toEqual([hunt(1, 2)]);
    });

    test('a row that is costly without its luck stays in the list, after the first eight by cost', () => {
        const rows = Array.from({ length: 9 }, (_, i) => `row-${i}`), hunt = (kills: number, ticks: number) => [{ item: 1, kills, drops: 1, ticks }];
        const gold = goldPasses(rows, rows.map(row => pass('Best', row, 100, { hunts: hunt(1, 10) })));
        const mine = rows.map((row, i) => i < 8 ? pass('Me', row, 300 + i, { hunts: hunt(20, 200) }) : pass('Me', row, 150));
        const lost = lostRows(mine, gold);
        expect(lost.map(l => l.row)).toEqual(['row-7', 'row-6', 'row-5', 'row-4', 'row-3', 'row-2', 'row-1', 'row-0', 'row-8']);
        expect(lost.toSorted((a, b) => costWithoutLuck(b) - costWithoutLuck(a))[0]!.row).toBe('row-8');
    });

    test('the row that runs counts as soon as it is over the best, when the plan gives it the same work', () => {
        // Its side XP is not known yet, so only the skills that the plan closes in it compare.
        const gold = goldPasses(['a'], [pass('Best', 'a', 100, xp({ mining: 600_000, attack: 90_000 }))]);
        const now = (ticks: number, work: RowPass['work']) => lostRows([pass('Me', 'a', ticks, { running: true, clean: false, work })], gold).length;
        expect([now(100, { qp: 1, xp: { mining: 590_000 } }), now(101, { qp: 1, xp: { mining: 590_000 } }), now(101, { qp: 1, xp: { mining: 300_000 } }), now(101, { qp: 2, xp: {} })]).toEqual([0, 1, 0, 0]);
    });

    test('a run without passes has lost no ticks', () => {
        expect(raceRun(input(), snapshot({}), null).lost).toEqual([]);
        expect(goldSplits(new Map())).toBeNull();
    });
});
