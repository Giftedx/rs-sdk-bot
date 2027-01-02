import { expect, test } from 'bun:test';
import { routePrices, type ChainRow } from '../../../tools/ironman-calibrate';
import practice from '../../../scripts/ironman-live-run/practice-ticks.json';
import { LATE_QUESTS, SCORED_QUEST_POINTS, ironmanTarget, lateQuestPoints, lateQuestRow, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanActivities, loadIronmanNextCuts, loadIronmanNextOrder, simulateIronmanSchedule, trySimulate, validateIronmanActivities, withQuestMoves } from '../src/ironman-schedule';
import { priceAge, publicQuestBoard } from '../src/ironman-cli';
import { fitIronmanSeed, optimizeIronmanSchedule } from '../src/ironman-model';
import { loadIronmanPrices, movedRows, newerRuns, placedRows, pricedIronmanRows, wholeRoutes } from '../src/ironman-prices';

const prices = loadIronmanPrices(), order = Object.keys(prices.rows), noRanks = { takenAt: 'none', boards: new Map() };
const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const total = (rows: Record<string, number[]>) => Object.values(rows).reduce((sum, xs) => sum + mean(xs), 0);

test('the order of the whole route costs what the route measured', () => {
    const plan = simulateIronmanSchedule(order, pricedIronmanRows(order, prices.cuts, { fullShelf: true }, { ...prices, newer: [] }), noRanks, 'realistic');
    expect(Math.abs(plan.endTick / total(prices.rows) - 1)).toBeLessThan(0.01);
    expect(plan.unfinishedBoards).toBe(0);
    // Row by row too, so that errors which cancel in the sum do not pass. Six ticks for each relog come on top. A row whose
    // travel and coin farm in the plan are already longer than the run's row cannot be made shorter by its work.
    let end = 0;
    const late: string[] = [], beside: string[] = [];
    for (const step of plan.order) {
        const ran = mean(prices.rows[step.id]!), off = step.end - end - ran - step.relogs * 6;
        end = step.end;
        if (off > 5) (step.travelTicks + step.coinFarmTicks > ran ? beside : late).push(step.id);
    }
    expect(late).toEqual([]);
    expect(beside).toEqual(['arrows-own', 'rune-pickaxe', 'curse-kit', 'water-talisman']);
    // Another row made its Fletching 10 on this route, so it costs next to nothing.
    const free = plan.order.find(step => step.id === 'fletch-10-unlock')!;
    expect(free.workTicks).toBeLessThanOrEqual(5);
});

test('an order without the cut for the law shelf pays its share of the quest legs that a short shelf made live runs walk', () => {
    // A cut that changes no row of the plan stands for the one of the price file.
    const { share, rows } = prices.shortLaws, cut = 'first-quests-carry', stand = { ...prices, shortLaws: { ...prices.shortLaws, cut } };
    const ticks = (cuts: readonly string[], options = {}) =>
        simulateIronmanSchedule(order, pricedIronmanRows(order, cuts, options, stand), noRanks, 'realistic').order.find(step => step.id === 'heroes-quest')!.workTicks;
    const without = prices.cuts.filter(c => c !== cut), loss = share * rows['heroes-quest']!;
    expect(prices.cuts).toContain(cut);
    expect(ticks(without) - ticks(without, { fullShelf: true })).toBeCloseTo(loss, -1);
    expect(ticks(prices.cuts)).toBe(ticks(without, { fullShelf: true }));
    // The live ticks hold the whole loss. The cut takes it off once.
    expect(ticks(without, { luck: 'live' }) - ticks(prices.cuts, { luck: 'live' })).toBeCloseTo(loss, -1);
    const heroes = simulateIronmanSchedule(order, pricedIronmanRows(order, prices.cuts, { luck: 'live' }, stand), noRanks, 'realistic').order.find(step => step.id === 'heroes-quest')!;
    expect(heroes.workTicks + heroes.travelTicks + heroes.coinFarmTicks).toBeLessThan(prices.live['heroes-quest']! - rows['heroes-quest']! + 200);
});

test('the score closes Quest Points at the tick of the 147 points, and the public list at the last point', () => {
    const plan = (scored?: { row: string; after: number[] }) => simulateIronmanSchedule(order, pricedIronmanRows(order, prices.cuts, {}, { ...prices, scored }), noRanks, 'realistic');
    const after = [5_400, 5_600], exact = plan({ row: 'qp-fenkenstrain', after }), end = exact.order.find(step => step.id === 'qp-fenkenstrain')!.end;
    expect(end - exact.qpFinish!).toBe(mean(after));
    // The later quests still delay the rows behind them, and no other board moves.
    const rowEnd = plan();
    expect(exact.endTick).toBe(rowEnd.endTick);
    expect(exact.boardTickSum - rowEnd.boardTickSum).toBe(exact.qpFinish! - rowEnd.qpFinish!);
    const listed = publicQuestBoard(exact);
    expect(listed).toEqual({ qp: SCORED_QUEST_POINTS + lateQuestPoints(prices.cuts), finish: end, boardTickSum: exact.boardTickSum + mean(after) });
    expect(publicQuestBoard({ ...exact, qpFinish: null }).finish).toBeNull();
    // An order that starts the row with other points does not close the board at that place.
    const other = loadIronmanAccountOrder('NextQuests')!, cuts = loadIronmanAccountCuts('NextQuests');
    const rows = (scored?: { row: string; after: number[] }) => pricedIronmanRows(other, cuts, {}, { ...prices, scored }).find(row => row.id === 'qp-fenkenstrain')!.lateTicks;
    expect(rows({ row: 'qp-fenkenstrain', after })).toBe(rows());
});

test('the prices of one route hold on the order of another account', () => {
    const run = practice.NextQuests.ticks as Record<string, number>, other = Object.keys(run).filter(row => row !== 'start');
    // The route of NextQuests wielded the dagger in the Slayer row.
    const cuts = prices.cuts.filter(cut => cut !== 'slayer-scimitar');
    const plan = simulateIronmanSchedule(other, pricedIronmanRows(other, cuts, { fullShelf: true }, { ...prices, newer: [] }), noRanks, 'realistic');
    const played = Object.values(run).reduce((a, b) => a + b, 0);
    expect(Math.abs(plan.endTick / played - 1)).toBeLessThan(0.02);
});

test('no stored whole route is newer than the prices', () => {
    expect(newerRuns(prices, Object.values(practice).map(p => p.run))).toEqual([]);
    expect(newerRuns({ run: '9' }, ['10', '8'])).toEqual(['10']);
    expect(newerRuns({ run: '9', also: '10' }, ['10', '11'])).toEqual(['11']);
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

test('a row that an earlier one can supply costs its measured ticks behind any row', () => {
    const talisman = pricedIronmanRows(order, prices.cuts, {}, { ...prices, newer: [] }).find(row => row.id === 'body-talisman')!;
    expect(talisman.suppliedBy).toBeUndefined();
    expect(talisman.ticks!.realistic).toBeLessThanOrEqual(mean(prices.rows['body-talisman']!));
});

test('live prices give the ticks of the live rows', () => {
    const at = (luck: 'mean' | 'live') => simulateIronmanSchedule(order, pricedIronmanRows(order, prices.cuts, { luck, fullShelf: luck === 'mean' }, { ...prices, newer: [] }), noRanks, 'realistic').endTick;
    const rows = Object.keys(prices.live), { share, rows: lost } = prices.shortLaws;
    // Haggisnt's short shelf is one of nine trips, so a forecast takes the mean trip.
    const pace = rows.reduce((n, r) => n + prices.live[r]! - (1 - share) * (lost[r] ?? 0), 0) / rows.reduce((n, r) => n + mean(prices.rows[r]!), 0);
    expect(pace).toBeGreaterThan(1);
    expect(at('live') / at('mean')).toBeCloseTo(pace, 2);
});

test('the planner says when a whole route passed after the prices', () => {
    const list = JSON.stringify([{ databaseId: Number(prices.run) + 1_000_000, displayTitle: 'Rehearsal CI route=ironman-plan-stages seeds=7 args=', conclusion: 'success' }]);
    expect(priceAge(prices, list)).toContain(`WARNING: the row prices are from run ${prices.run}`);
    expect(priceAge(prices, '[]')).toContain('the last whole route that passed');
    expect(priceAge(prices, null)).toContain('not excluded');
});

test('a new whole route replaces the prices and the single rows that are older', () => {
    const chain = (seed: number, cached = false): ChainRow[] => ['start', 'a', 'b'].map((row, i) => ({ seed, row, ticks: seed * 10 + i, logins: 0, cached }));
    const old = { ...prices, newer: [{ row: 'a', run: '5', source: 'x' }, { row: 'b', run: '20', source: 'y' }] };
    const now = routePrices(old, '10', ['camp-99'], new Map([[8, chain(8)], [7, chain(7)], [9, chain(9, true)]]), ['a', 'b']);
    expect(now).toEqual({ run: '10', cuts: ['camp-99'], seeds: [7, 8], rows: { a: [71, 81], b: [72, 82] }, live: prices.live, liveGaps: prices.liveGaps, needs: prices.needs, fights: prices.fights, shortLaws: prices.shortLaws, newer: [{ row: 'b', run: '20', source: 'y' }] });
    expect(() => routePrices(old, '10', [], new Map([[7, chain(7, true)]]), ['a', 'b'])).toThrow(/no seed/);
    // The price of a cut that the route did not have stays, and the live ticks keep what live took above its own route.
    const cut = { row: 'a', cut: 'river-fish', run: '5', saves: 9, source: 'x' };
    const more = routePrices({ ...old, rows: { a: [70, 72], b: [20_000] }, live: { a: 91, b: 22_000 }, newer: [cut] }, '10', ['camp-99'], new Map([[7, chain(7)]]), ['a', 'b']);
    expect([more.newer, more.live]).toEqual([[cut], { a: 91, b: 79 }]);
    // A trip of 832 ticks took 288 live. On a route where it takes 71 ticks, the 544 ticks less would leave none.
    const faster = routePrices({ ...old, rows: { a: [832], b: [80] }, live: { a: 288, b: 80 } }, '10', ['camp-99'], new Map([[7, chain(7)]]), ['a', 'b']);
    expect(faster.live).toEqual({ a: 25, b: 72 });
    // A measured gap goes before the gap of the last live run, and it stays for the next route.
    const liveGaps = [{ row: 'a', ticks: 9, source: 'probe' }, { row: 'b', share: 0.5, source: 'probe' }];
    const gaps = routePrices({ ...old, rows: { a: [70], b: [80] }, live: { a: 170, b: 80 }, liveGaps }, '10', ['camp-99'], new Map([[7, chain(7)]]), ['a', 'b']);
    expect([gaps.live, gaps.liveGaps]).toEqual([{ a: 80, b: 108 }, liveGaps]);
    // Another route adds its seeds to the rows in front of the first place where the orders differ.
    const other = new Map([[8, [...chain(8).slice(0, 2), { ...chain(8)[2]!, row: 'c' }]], [9, chain(9)]]);
    expect(routePrices(old, '10', [], new Map([[7, chain(7)]]), ['a', 'b'], { run: '9', rows: other })).toMatchObject({ also: '9', rows: { a: [71, 81, 91], b: [72, 92] } });
    // A run that stopped after row b, and one that ran another order.
    expect(() => routePrices(old, '10', [], new Map([[7, chain(7)]]), ['a', 'b', 'c'])).toThrow('ran 2 of 3 rows: nothing in the place of c');
    expect(() => routePrices(old, '10', [], new Map([[7, chain(7)]]), ['b', 'a'])).toThrow('a in the place of b');
});

test('a late quest brings its own needs to the row that it ends', () => {
    const next = loadIronmanNextOrder()!, cuts = loadIronmanNextCuts(), rows = loadIronmanActivities(), plain = cuts.filter(cut => cut !== 'roving-elves');
    const end = lateQuestRow(next, withQuestMoves(next, rows, cuts.filter(cut => !Object.hasOwn(LATE_QUESTS, cut))))!;
    const needs = (own: readonly string[]) => withQuestMoves(next, rows, own).find(row => row.id === end)!;
    expect(needs(plain).requires ?? []).not.toContain('regicide');
    expect(needs(cuts).requires).toContain('regicide');
    expect(needs(cuts).minLevel!.agility).toBeGreaterThanOrEqual(56);
    const bare = cuts.filter(cut => !Object.hasOwn(LATE_QUESTS, cut));
    const combined = needs([...bare, 'roving-elves', 'the-feud']);
    expect(combined.minLevel).toMatchObject({ agility: 56, thieving: 30 });
    expect(combined.requires).toContain('regicide');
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
    const newer = [{ row: 'slayer-99', cut: 'river-fish', run: '99999999999', ticks: 74_641, source: 'x' }];
    const rows = (n: typeof newer) => pricedIronmanRows(next, cuts, {}, { ...prices, newer: n }).find(row => row.id === 'slayer-99')!.train!.xpPerTick.realistic;
    expect(rows(newer)).toBeCloseTo(998_458 / 74_641, 6);
    expect(rows([])).not.toBeCloseTo(998_458 / 74_641, 1);
    expect(rate(cuts, { slayerXpPerTick: 12.5 })).toBe(12.5);
    const waterfall = (luck: 'mean' | 'high') => pricedIronmanRows(next, cuts, { luck }).find(row => row.id === 'waterfall')!.ticks!.realistic;
    expect(waterfall('high')).toBeGreaterThan(waterfall('mean'));
});

test('a row that trains and leaves goods keeps the XP of later rows behind it, and the search still has its start orders', () => {
    const cuts = loadIronmanAccountCuts('NextSafe'), rows = placedRows(pricedIronmanRows(order, cuts), order), needs = (id: string) => rows.find(row => row.id === id)!.requires ?? [];
    // Temple of Ikov gives Fletching XP, and Plague City Mining XP: the bows and the ore would be short.
    expect(needs('qp-frem-ikov-misc')).toContain('fletch-willow');
    expect(needs('plague-city')).toContain('mine-zoo-iron');
    // The Magic row buys its runes, so more Magic XP takes no goods away.
    expect(needs('watchtower')).not.toContain('magic-alch-lundail');
    for (const account of ['NextSafe', 'NextQuests', 'Haggisnt']) {
        const own = loadIronmanAccountOrder(account)!, placed = placedRows(pricedIronmanRows(own, loadIronmanAccountCuts(account)), own);
        expect({ account, fits: fitIronmanSeed(own, placed, new Map(placed.map(row => [row.id, row])), 'realistic') !== null }).toEqual({ account, fits: true });
    }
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
