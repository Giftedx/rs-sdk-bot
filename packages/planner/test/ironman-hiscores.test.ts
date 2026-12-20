import { expect, test } from 'bun:test';
import { xpForLevel } from '../src/curve';
import {
    accountsOffIronBoards, boardIdOf, boardMax, boardTimeNow, boardVerdicts, fetchIronmanBoard, fetchOtherAccount, ironmanBoardLines,
    ironmanBoards, mergePoints, offBoardNote, parseApiBoard, parsePlayerRank, progressOf, projectFinish, projectOverall, startLevel,
    LIVE_MAX_QP, type IronBoard, type IronSnapshot, type OtherAccount,
} from '../src/ironman-hiscores';
import { HISCORE_SKILLS, type BoardRow } from '../src/scout';

const row = (rank: number, name: string, level: number, ticks: number): BoardRow => ({ rank, name, level, ticks });
const board = (category: number, rows: BoardRow[]): IronBoard => ({ board: ironmanBoards().find(b => b.category === category)!.board, category, total: rows.length, rows });
const snap = (boards: IronBoard[], points: IronSnapshot['points'] = {}): IronSnapshot => ({ base: 'b', takenAt: '2026-12-17T07:00:00.000Z', boards, points });
const COOK = 8, WC = 9, QP = 100;

test('the 22 boards are Overall, the 20 skills with a board, and Quest Points, with the planner id of each', () => {
    const boards = ironmanBoards();
    expect(boards.length).toBe(22);
    expect(boards.map(b => b.category)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 100]);
    expect(boards[0]!.board).toBe('Overall');
    expect(boards[21]!.board).toBe('Quest Points');
    expect([boardIdOf(0), boardIdOf(4), boardIdOf(21), boardIdOf(100), boardIdOf(19), boardIdOf(20)]).toEqual(['overall', 'hitpoints', 'runecraft', 'questpoints', 'slayer', null]);
    expect(HISCORE_SKILLS.filter(Boolean).length).toBe(20);
});

test('board max, start level and the progress measure', () => {
    expect([boardMax(0), boardMax(COOK), boardMax(QP)]).toEqual([20 * 99, 99, 147]);
    expect([startLevel(0), startLevel(4), startLevel(COOK), startLevel(QP)]).toEqual([29, 10, 1, 0]);
    expect(projectFinish([[1881, 7000]], 0)).toBeNull();
    expect(projectFinish([[145, 7000]], QP)?.exact).toBe(false);
    expect(progressOf(COOK, 50)).toBe(xpForLevel(50));
    expect(progressOf(QP, 40)).toBe(40);
});

test('parseApiBoard reads the JSON API page and refuses another shape', () => {
    expect(parseApiBoard({ total: 32, rows: [{ rank: 1, username: 'HaggisIron', level: 1131, playtime: 39290 }] }))
        .toEqual({ total: 32, rows: [row(1, 'haggisiron', 1131, 39290)] });
    expect(() => parseApiBoard({ rows: [] })).toThrow('no total or rows');
    expect(() => parseApiBoard({ total: 1 })).toThrow('no total or rows');
    for (const bad of [{ username: 'a', level: 1, playtime: 1 }, { rank: 1, level: 1, playtime: 1 }, { rank: 1, username: 'a', playtime: 1 }, { rank: 1, username: 'a', level: 1 }]) {
        expect(() => parseApiBoard({ total: 1, rows: [bad] })).toThrow('not {rank, username, level, playtime}');
    }
});

test('fetchIronmanBoard pages through a board of more than 200 rows and refuses an HTTP error', async () => {
    const urls: string[] = [];
    const request = (async (url: string) => {
        urls.push(String(url));
        const offset = Number(new URL(String(url)).searchParams.get('offset'));
        const rows = Array.from({ length: Math.min(200, 250 - offset) }, (_, i) => ({ rank: offset + i + 1, username: `a${offset + i}`, level: 1, playtime: 1 }));
        return Response.json({ total: 250, rows });
    }) as typeof fetch;
    const got = await fetchIronmanBoard('https://x.test', 7, request);
    expect(got.total).toBe(250);
    expect(got.rows.length).toBe(250);
    expect(urls.map(u => new URL(u).search)).toEqual([
        '?category=7&profile=main&ironman=1&limit=200&offset=0', '?category=7&profile=main&ironman=1&limit=200&offset=200']);
    const empty = (async () => Response.json({ total: 5, rows: [] })) as unknown as typeof fetch;
    expect((await fetchIronmanBoard('https://x.test', 7, empty)).rows).toEqual([]);
    const fail = (async () => new Response('no', { status: 503 })) as unknown as typeof fetch;
    await expect(fetchIronmanBoard('https://x.test', 7, fail)).rejects.toThrow('HTTP 503');
});

test('mergePoints keeps one point per level, the last few of each account, and only the accounts still listed', () => {
    const first = mergePoints(undefined, [board(COOK, [row(1, 'a', 10, 100), row(2, 'b', 5, 50)])]);
    expect(first).toEqual({ [COOK]: { a: [[10, 100]], b: [[5, 50]] } });
    // Same level: no new point. A new level adds one. An account that left the board is dropped.
    const second = mergePoints(first, [board(COOK, [row(1, 'a', 12, 160), row(2, 'c', 3, 9)])]);
    expect(second).toEqual({ [COOK]: { a: [[10, 100], [12, 160]], c: [[3, 9]] } });
    expect(mergePoints(second, [board(COOK, [row(1, 'a', 12, 170)])])[COOK]!.a).toEqual([[10, 100], [12, 160]]);
    let kept = first;
    for (let level = 11; level < 20; level++) kept = mergePoints(kept, [board(COOK, [row(1, 'a', level, level * 10)])], 3);
    expect(kept[COOK]!.a).toEqual([[17, 170], [18, 180], [19, 190]]);
});

test('projectFinish: exact when done, a rate from the oldest point, a rate from tick 0 with one point, none without progress', () => {
    expect(projectFinish([[99, 5000]], COOK)).toEqual({ ticks: 5000, exact: true, fromStart: false });
    expect(projectFinish(undefined, COOK)).toBeNull();
    expect(projectFinish([], COOK)).toBeNull();
    const two = projectFinish([[50, 1000], [60, 2000]], COOK)!;
    const rate = (xpForLevel(60) - xpForLevel(50)) / 1000;
    expect(two).toEqual({ ticks: Math.round(2000 + (xpForLevel(99) - xpForLevel(60)) / rate), exact: false, fromStart: false });
    // Only the oldest and newest points count.
    expect(projectFinish([[50, 1000], [55, 1900], [60, 2000]], COOK)).toEqual(two);
    const one = projectFinish([[60, 2000]], COOK)!;
    expect(one).toEqual({ ticks: Math.round(2000 + (xpForLevel(99) - xpForLevel(60)) * 2000 / xpForLevel(60)), exact: false, fromStart: true });
    expect(projectFinish([[40, 1000]], QP)).toEqual({ ticks: Math.round(1000 + (LIVE_MAX_QP - 40) * 1000 / 40), exact: false, fromStart: true });
    expect(projectFinish([[10, 3000]], 4)).toBeNull();
    expect(projectFinish([[50, 1000], [50, 2000]], COOK)).toBeNull();
    expect(projectFinish([[50, 1000], [60, 1000]], COOK)).toBeNull();
    // Total level does not grow at a steady rate: Overall is projected from the skills.
    expect(projectFinish([[500, 1000], [600, 2000]], 0)).toBeNull();
    expect(projectFinish([[30, 1000], [60, 2000]], 0)).toBeNull();
    expect(projectFinish([[20 * 99, 9000]], 0)).toEqual({ ticks: 9000, exact: true, fromStart: false });
});

test('projectOverall is the last skill to 99, and none while a skill board misses the account', () => {
    const skills = ironmanBoards().filter(b => b.category !== 0 && b.category !== QP);
    const all = (level: (c: number) => number, ticks: number) => skills.map(b => board(b.category, [row(1, 'r', level(b.category), ticks)]));
    expect(projectOverall(snap([board(0, [row(1, 'r', 20 * 99, 7000)])]), 'r')).toEqual({ ticks: 7000, exact: true, fromStart: false });
    const done = snap(all(() => 99, 4000));
    expect(projectOverall(done, 'r')).toEqual({ ticks: 4000, exact: false, fromStart: false });
    const slow = snap(all(c => (c === COOK ? 60 : 99), 4000), { [COOK]: { r: [[50, 1000], [60, 2000]] } });
    expect(projectOverall(slow, 'r')).toEqual({ ...projectFinish([[50, 1000], [60, 2000]], COOK)!, exact: false });
    const one = snap(all(c => (c === COOK ? 60 : 99), 4000));
    expect(projectOverall(one, 'r')!.fromStart).toBe(true);
    // A one-snapshot skill marks the projection even when a skill with two points finishes last.
    const mixed = snap(all(c => (c === 1 ? 98 : c === COOK ? 60 : 99), 4000), { [COOK]: { r: [[50, 1000], [60, 2000]] } });
    expect(projectOverall(mixed, 'r')).toEqual({ ticks: projectFinish([[50, 1000], [60, 2000]], COOK)!.ticks, exact: false, fromStart: true });
    expect(projectOverall(snap(all(() => 99, 4000).filter(b => b.category !== WC)), 'r')).toBeNull();
    expect(projectOverall(snap(all(c => (c === 4 ? 10 : 99), 4000)), 'r')).toBeNull();
});

test('boardVerdicts: our finish, our accounts never rivals, rivals soonest first, and lost only when we passed their time', () => {
    const s = snap([
        board(COOK, [row(1, 'early', 99, 3000), row(2, 'late', 99, 50_000), row(3, 'us', 40, 20_000), row(4, 'kilt', 50, 100)]),
        board(WC, [row(1, 'us', 99, 25_000), row(2, 'slow', 99, 30_000)]),
        board(QP, [row(1, 'us', 40, 39_000)]),
    ]);
    const planned = new Map<number, number | null>([[COOK, 60_000], [WC, 70_000], [QP, null]]);
    const now = boardTimeNow(s, 'US');
    expect(now).toBe(39_000);
    const [cook, wc, qp] = boardVerdicts(s, 'US', new Set(['us', 'kilt']), planned, now);
    expect(cook!.ourFinish).toBe(60_000);
    expect(cook!.us).toEqual(row(3, 'us', 40, 20_000));
    expect(cook!.leader!.name).toBe('early');
    expect(cook!.rivals.map(r => [r.name, r.lost])).toEqual([['early', true], ['late', false]]);
    // Done: our exact time; a rival that finished later is no rival.
    expect(wc!.ourFinish).toBe(25_000);
    expect(wc!.rivals).toEqual([]);
    expect(qp!.ourFinish).toBeNull();
    // The plan is never earlier than the board time we hold now.
    expect(boardVerdicts(s, 'us', new Set(['us']), new Map([[COOK, 10_000]]), now)[0]!.ourFinish).toBe(39_000);
    // Without a plan finish, any projected rival counts.
    const noPlan = boardVerdicts(snap([board(COOK, [row(1, 'r', 50, 1000)])]), 'us', new Set(['us']), new Map(), 0)[0]!;
    expect(noPlan.us).toBeNull();
    expect(noPlan.ourFinish).toBeNull();
    expect(noPlan.rivals.map(r => r.name)).toEqual(['r']);
    // The stored points set the rate when there are more than one.
    const pts = snap([board(COOK, [row(1, 'r', 60, 2000)])], { [COOK]: { r: [[50, 1000], [60, 2000]] } });
    expect(boardVerdicts(pts, 'us', new Set(['us']), new Map(), 0)[0]!.rivals[0]!.finish).toEqual(projectFinish([[50, 1000], [60, 2000]], COOK)!);
    // Overall rivals come from their skills.
    const overall = boardVerdicts(snap([board(0, [row(1, 'r', 1500, 2000)])]), 'us', new Set(['us']), new Map([[0, 9000]]), 0)[0]!;
    expect(overall.rivals).toEqual([]);
    expect(boardTimeNow(s, 'nobody')).toBe(0);
    // A rival that finishes at our exact time is no rival. Rivals sort by finish, not by board rank.
    const tie = boardVerdicts(snap([board(COOK, [row(1, 'us', 99, 9000), row(2, 'same', 99, 9000)])]), 'us', new Set(['us']), new Map(), 9000)[0]!;
    expect(tie.rivals).toEqual([]);
    const order = boardVerdicts(snap([board(COOK, [row(1, 'high', 80, 40_000), row(2, 'quick', 70, 5_000)])]), 'us', new Set(['us']), new Map([[COOK, 10_000_000]]), 0)[0]!;
    expect(order.rivals.map(r => r.name)).toEqual(['quick', 'high']);
});

test('ironmanBoardLines: ranks, lost boards as a line, projected boards as a line and an alert', () => {
    expect(ironmanBoardLines(null, ['HaggisIron'], new Map(), null)).toEqual({ lines: ['ironman-boards no Iron Man hiscore snapshot yet: the swarm hiscore refresh writes it'], alerts: [] });
    const s = snap([
        board(COOK, [row(1, 'early', 99, 3000), row(2, 'us', 40, 20_000)]),
        board(WC, [row(1, 'us', 99, 25_000), row(2, 'fast', 60, 2_000)]),
        board(QP, [row(1, 'us', 40, 39_000)]),
    ]);
    const planned = new Map<number, number | null>([[COOK, 60_000], [WC, 70_000], [QP, 200_000]]);
    const got = ironmanBoardLines(s, ['US', 'Kilt'], planned, 5 * 60_000);
    expect(got.lines).toEqual([
        'ironman-boards US rank 1 on 2 of 3, behind on Cooking 2 (#1 early), maxed 1 (Woodcutting) (snapshot 5 min old)',
        'ironman-boards US rank 1 lost (a rival finished at a board time we passed): Cooking early 3,000 vs 60,000',
        'ironman-boards Kilt on no Iron Man board (snapshot 5 min old)',
    ]);
    expect(got.alerts).toEqual([]);
    const open = snap([board(COOK, [row(1, 'us', 40, 20_000), row(2, 'quick', 99, 45_000), row(3, 'slow', 10, 100)]), board(QP, [row(1, 'other', 1, 1)])]);
    const r = ironmanBoardLines(open, ['us'], new Map([[COOK, 60_000], [QP, null]]), null);
    expect(r.lines).toEqual([
        'ironman-boards us rank 1 on 1 of 2, maxed 0, not listed on 1 (snapshot age not known)',
        `ironman-boards us rival projected first: Cooking quick done at 45,000 vs 60,000, Quest Points other ~${(LIVE_MAX_QP).toLocaleString('en-US')} vs no plan finish (~: one snapshot, rate from tick 0)`,
    ]);
    expect(r.alerts).toEqual(['ironman rival projected first (us: Cooking, Quest Points)']);
});

test('accountsOffIronBoards names the tracked accounts that the Iron Man Overall board does not list', () => {
    const boards = [board(0, [row(1, 'haggisiron', 1131, 39290)]), board(COOK, [row(1, 'ironkilt', 99, 1)])];
    expect(accountsOffIronBoards(boards, ['HaggisIron', 'IronKilt'])).toEqual(['IronKilt']);
    expect(accountsOffIronBoards([], ['A'])).toEqual(['A']);
});

test('parsePlayerRank reads the player row, null when the board does not list it, and refuses another shape', () => {
    expect(parsePlayerRank({ player: { rank: 510, username: 'IronKilt', level: 1715, playtime: 168551 } })).toEqual(row(510, 'ironkilt', 1715, 168551));
    expect(parsePlayerRank({ player: null })).toBeNull();
    expect(() => parsePlayerRank({})).toThrow('no player row');
    expect(() => parsePlayerRank({ player: { rank: 1, username: 'a', level: 1 } })).toThrow('no player row');
});

test('fetchOtherAccount asks /api/ironman once and each all-players board once for the player row', async () => {
    const urls: string[] = [];
    const request = (async (url: string) => {
        const u = new URL(String(url));
        urls.push(u.pathname + u.search);
        if (u.pathname === '/api/ironman') return Response.json({ username: 'ironkilt', ironman: false, reason: 'legacy' });
        const c = Number(u.searchParams.get('category'));
        return Response.json({ player: c === 0 ? { rank: 510, username: 'ironkilt', level: 1715, playtime: 168551 } : c === COOK ? { rank: 241, username: 'ironkilt', level: 99, playtime: 900 } : null });
    }) as typeof fetch;
    let pauses = 0;
    const got = await fetchOtherAccount('https://x.test', 'IronKilt', request, async () => { pauses++; });
    expect(got).toEqual({ name: 'ironkilt', ironman: false, reason: 'legacy', boards: [{ category: 0, rank: 510, level: 1715, ticks: 168551 }, { category: COOK, rank: 241, level: 99, ticks: 900 }] });
    expect(urls[0]).toBe('/api/ironman?player=ironkilt');
    expect(urls.slice(1)).toEqual(ironmanBoards().map(b => `/api/hiscores?category=${b.category}&profile=main&limit=1&player=ironkilt`));
    expect(pauses).toBe(22);
    const down = (async (url: string) => new URL(String(url)).pathname === '/api/ironman' ? new Response('', { status: 502 }) : Response.json({ player: null })) as typeof fetch;
    expect(await fetchOtherAccount('https://x.test', 'a', down, async () => {})).toEqual({ name: 'a', ironman: null, reason: null, boards: [] });
    const fail = (async (url: string) => new URL(String(url)).pathname === '/api/ironman' ? Response.json({ ironman: true, reason: '' }) : new Response('', { status: 503 })) as typeof fetch;
    await expect(fetchOtherAccount('https://x.test', 'a', fail, async () => {})).rejects.toThrow('HTTP 503');
});

test('an account off the Iron Man boards prints its reason and its all-players ranks', () => {
    const other = (o: Partial<OtherAccount>): OtherAccount => ({ name: 'kilt', ironman: false, reason: 'legacy', boards: [], ...o });
    expect(offBoardNote(other({}))).toBe('legacy, not on Iron Man boards');
    expect(offBoardNote(other({ reason: 'pvp' }))).toBe('not an Iron Man (pvp), not on Iron Man boards');
    expect(offBoardNote(other({ reason: '' }))).toBe('not an Iron Man (no reason given), not on Iron Man boards');
    expect(offBoardNote(other({ ironman: true }))).toBe('an Iron Man that no Iron Man board lists');
    expect(offBoardNote(other({ ironman: null, reason: null }))).toBe('not on Iron Man boards (Iron Man status not known)');
    const s = { ...snap([board(COOK, [row(1, 'us', 40, 20_000)])]), others: [other({ boards: [{ category: 0, rank: 510, level: 1715, ticks: 1 }, { category: COOK, rank: 241, level: 99, ticks: 1 }] }), other({ name: 'empty' })] };
    expect(ironmanBoardLines(s, ['Kilt', 'Empty', 'Gone'], new Map(), 0).lines.slice(-3)).toEqual([
        'ironman-boards Kilt legacy, not on Iron Man boards; all players: Overall 510 (1715), Cooking 241 (99) (snapshot 0 min old)',
        'ironman-boards Empty legacy, not on Iron Man boards; all players: no row (snapshot 0 min old)',
        'ironman-boards Gone on no Iron Man board (snapshot 0 min old)',
    ]);
});

test('ironmanBoardLines reads each account its own plan finishes', () => {
    const s = snap([board(COOK, [row(1, 'early', 99, 3000), row(2, 'us', 40, 20_000), row(3, 'kilt', 40, 20_000)])]);
    const seen: string[] = [];
    const got = ironmanBoardLines(s, ['us', 'kilt'], account => { seen.push(account); return new Map([[COOK, account === 'us' ? 60_000 : 90_000]]); }, null);
    expect(seen).toEqual(['us', 'kilt']);
    expect(got.lines.filter(l => l.includes('lost'))).toEqual([
        'ironman-boards us rank 1 lost (a rival finished at a board time we passed): Cooking early 3,000 vs 60,000',
        'ironman-boards kilt rank 1 lost (a rival finished at a board time we passed): Cooking early 3,000 vs 90,000',
    ]);
});
