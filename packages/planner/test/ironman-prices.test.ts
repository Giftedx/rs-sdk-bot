import { expect, test } from 'bun:test';
import { routePrices, type ChainRow } from '../../../tools/ironman-calibrate';
import practice from '../../../scripts/ironman-live-run/practice-ticks.json';
import { SCORED_QUEST_POINTS, ironmanTarget, lateQuestPoints, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanActivities, loadIronmanNextCuts, loadIronmanNextOrder, simulateIronmanSchedule, trySimulate, validateIronmanActivities, withQuestMoves } from '../src/ironman-schedule';
import { priceAge } from '../src/ironman-cli';
import { optimizeIronmanSchedule } from '../src/ironman-model';
import { loadIronmanPrices, movedRows, newerRuns, placedRows, pricedIronmanRows, wholeRoutes } from '../src/ironman-prices';

const prices = loadIronmanPrices(), order = Object.keys(prices.rows), noRanks = { takenAt: 'none', boards: new Map() };
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const total = (rows: Record<string, number[]>) => Object.values(rows).reduce((sum, xs) => sum + mean(xs), 0);

test('the order of the whole route costs what the route measured', () => {
    const plan = simulateIronmanSchedule(order, pricedIronmanRows(order, prices.cuts, {}, { ...prices, newer: [] }), noRanks, 'realistic');
    expect(Math.abs(plan.endTick / total(prices.rows) - 1)).toBeLessThan(0.01);
    expect(plan.unfinishedBoards).toBe(0);
});

test('the prices of one route hold on the order of another account', () => {
    const run = practice.WeeHaggis.ticks as Record<string, number>, other = Object.keys(run).filter(row => row !== 'start');
    const plan = simulateIronmanSchedule(other, pricedIronmanRows(other, loadIronmanAccountCuts('HardRockCafe'), {}, { ...prices, newer: [] }), noRanks, 'realistic');
    const played = Object.values(run).reduce((a, b) => a + b, 0);
    expect(Math.abs(plan.endTick / played - 1)).toBeLessThan(0.05);
});

test('no stored whole route is newer than the prices', () => {
    expect(newerRuns(prices, Object.values(practice).map(p => p.run))).toEqual([]);
    expect(newerRuns({ run: '9' }, ['10', '8'])).toEqual(['10']);
});

test('only a green whole route counts, not a probe of some rows', () => {
    const title = 'Rehearsal CI route=ironman-plan-stages seeds=7,8,9 args=';
    expect(wholeRoutes([
        { databaseId: 4, displayTitle: `${title}--no-cache`, conclusion: 'success' },
        { databaseId: 3, displayTitle: `${title}--probe legends-quest`, conclusion: 'success' },
        { databaseId: 2, displayTitle: `${title}--no-cache`, conclusion: 'failure' },
        { databaseId: 1, displayTitle: 'CI', conclusion: 'success' },
    ])).toEqual(['4']);
});

test('live prices give the ticks of the live rows', () => {
    const at = (luck: 'mean' | 'live') => simulateIronmanSchedule(order, pricedIronmanRows(order, prices.cuts, { luck }, { ...prices, newer: [] }), noRanks, 'realistic').endTick;
    const rows = Object.keys(prices.live), pace = rows.reduce((n, r) => n + prices.live[r]!, 0) / rows.reduce((n, r) => n + mean(prices.rows[r]!), 0);
    expect(pace).toBeGreaterThan(1);
    expect(at('live') / at('mean')).toBeCloseTo(pace, 2);
});

test('the planner says when a whole route passed after the prices', () => {
    const list = JSON.stringify([{ databaseId: Number(prices.run) + 1, displayTitle: 'Rehearsal CI route=ironman-plan-stages seeds=7 args=', conclusion: 'success' }]);
    expect(priceAge(prices.run, list)).toContain(`WARNING: the row prices are from run ${prices.run}`);
    expect(priceAge(prices.run, '[]')).toContain('the last whole route that passed');
    expect(priceAge(prices.run, null)).toContain('not excluded');
});

test('a new whole route replaces the prices and the single rows that are older', () => {
    const chain = (seed: number, cached = false): ChainRow[] => ['start', 'a', 'b'].map((row, i) => ({ seed, row, ticks: seed * 10 + i, logins: 0, cached }));
    const old = { ...prices, newer: [{ row: 'a', run: '5', source: 'x' }, { row: 'b', run: '20', source: 'y' }] };
    const now = routePrices(old, '10', ['camp-99'], new Map([[8, chain(8)], [7, chain(7)], [9, chain(9, true)]]), ['a', 'b']);
    expect(now).toEqual({ run: '10', cuts: ['camp-99'], seeds: [7, 8], rows: { a: [71, 81], b: [72, 82] }, live: prices.live, needs: prices.needs, fights: prices.fights, newer: [{ row: 'b', run: '20', source: 'y' }] });
    expect(() => routePrices(old, '10', [], new Map([[7, chain(7, true)]]), ['a', 'b'])).toThrow(/no seed/);
    // A run that stopped after row b, and one that ran another order.
    expect(() => routePrices(old, '10', [], new Map([[7, chain(7)]]), ['a', 'b', 'c'])).toThrow('ran 2 of 3 rows: nothing in the place of c');
    expect(() => routePrices(old, '10', [], new Map([[7, chain(7)]]), ['b', 'a'])).toThrow('a in the place of b');
});

test('a late quest brings its own needs to the row that it ends', () => {
    const next = loadIronmanNextOrder()!, cuts = loadIronmanNextCuts(), moved = ['qp-free-late', 'fishing-contest'];
    const early = next.filter(id => !moved.includes(id));
    early.splice(early.indexOf('regicide'), 0, ...moved);
    const run = (names: readonly string[]) => trySimulate(early, new Map(withQuestMoves(next, loadIronmanActivities(), names).map(row => [row.id, row])), noRanks, 'realistic', false);
    expect(run(cuts.filter(cut => cut !== 'roving-elves'))).toMatchObject({ ok: true });
    expect(run(cuts)).toMatchObject({ ok: false, reason: 'fishing-contest requires regicide first' });
});

test('more random starts never end above one, and the points of the late quests stand apart from the target', () => {
    const next = loadIronmanNextOrder()!, rows = pricedIronmanRows(next, loadIronmanNextCuts());
    const search = (options: object) => optimizeIronmanSchedule(rows, noRanks, 'realistic', [next], undefined, options);
    const log: number[] = [], one = search({ kicks: 4 }), many = search({ kicks: 4, starts: 2, kickSeeds: [12345, 7], slack: 5_000, kickLog: (_: number, __: number, ___: number, sum: number) => log.push(sum) });
    expect(many.boardTickSum).toBeLessThanOrEqual(one.boardTickSum);
    expect(log.length).toBeGreaterThanOrEqual(2);
    // The points of the late quests stand apart: the target stays, and a double count of a planner quest is still refused.
    expect(ironmanTarget(new Map(rows.map(row => [row.id, row]))).maxQp).toBe(SCORED_QUEST_POINTS);
    expect(rows.reduce((sum, row) => sum + (row.extraQp ?? 0), 0)).toBe(lateQuestPoints(loadIronmanNextCuts()));
    expect(() => validateIronmanActivities(rows.map(row => row.id === 'waterfall' ? { ...row, qp: row.qp! + 1 } : row), 'double')).toThrow(/148 does not equal 147/);
});

test('a newer price needs its cut, and the high seed costs more than the mean', () => {
    const next = loadIronmanNextOrder()!, cuts = loadIronmanNextCuts();
    const rate = (c: readonly string[], options = {}) => pricedIronmanRows(next, c, options).find(row => row.id === 'slayer-99')!.train!.xpPerTick.realistic;
    const newer = prices.newer.map(n => ({ ...n, ...(n.cut ? { cut: 'river-fish' } : {}) }));
    const rows = (n: typeof newer) => pricedIronmanRows(next, cuts, {}, { ...prices, newer: n }).find(row => row.id === 'slayer-99')!.train!.xpPerTick.realistic;
    expect(rows(newer)).toBeCloseTo(998_458 / 74_641, 6);
    expect(rows([])).not.toBeCloseTo(998_458 / 74_641, 1);
    expect(rate(cuts, { slayerXpPerTick: 12.5 })).toBe(12.5);
    const waterfall = (luck: 'mean' | 'high') => pricedIronmanRows(next, cuts, { luck }).find(row => row.id === 'waterfall')!.ticks!.realistic;
    expect(waterfall('high')).toBeGreaterThan(waterfall('mean'));
});

test('an order that plays the quests of no open skill late is valid', () => {
    expect(() => validateIronmanActivities(withQuestMoves(order, loadIronmanActivities(), prices.cuts), 'late order')).not.toThrow();
});

test('a search keeps each row behind the rows that supply it, and the played orders pass', () => {
    const run = (list: readonly string[], cuts: readonly string[], from = list) => trySimulate(list, new Map(placedRows(pricedIronmanRows(list, cuts), from).map(row => [row.id, row])), noRanks, 'realistic', false);
    for (const account of ['Haggisnt', 'HardRockCafe']) expect({ account, ...run(loadIronmanAccountOrder(account)!, loadIronmanAccountCuts(account)) }).toMatchObject({ account, ok: true });
    const smith = 'smith-superheat-shop-99', rest = order.filter(row => row !== smith), place = (after: string) => rest.toSpliced(rest.indexOf(after) + 1, 0, smith);
    // The row used 271 ore of mine-zoo-iron, and most of its Smithing XP came from the quests before it.
    expect(run(place('monkey-madness'), prices.cuts, order)).toMatchObject({ ok: false, reason: `${smith} requires mine-zoo-iron first` });
    expect(run(place('mine-zoo-iron'), prices.cuts, order)).toMatchObject({ ok: false, reason: expect.stringContaining(`${smith} requires smithing`) });
    expect(movedRows(order, prices.cuts)).toEqual([]);
    expect(movedRows(place('monkey-madness'), prices.cuts)[0]).toEqual({ row: smith, behind: 'monkey-madness', was: 'fletch-willow', run: prices.run });
    // Ranged 30 comes before Big Chompy Bird Hunting without the cut that moves that quest, so its own need gives way.
    const next = loadIronmanNextOrder()!, needs = (cuts: readonly string[]) => placedRows(pricedIronmanRows(next, cuts), next).find(row => row.id === 'ranged-30-unlock')!.requires ?? [];
    expect(needs(loadIronmanNextCuts())).not.toContain('qp-frem-ikov-misc');
    expect(needs(['chompy-late'])).toContain('qp-frem-ikov-misc');
});
