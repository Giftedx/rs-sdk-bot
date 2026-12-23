import { describe, expect, test } from 'bun:test';
import { boardIdOf, boardMax, ironmanBoards, type IronSnapshot } from '../src/ironman-hiscores';
import { bestRun, BOARD_COUNT, finishedRun, raceRun, rowTitle, type PlannedRow, type RunInput } from '../src/race-splits';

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
        expect(finishedRun(s, 'Winner')?.score).toBe(220);
        expect(finishedRun(s, 'half')).toBeNull();
        expect(finishedRun(s, 'Legacy')?.score).toBe(440);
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

    test('a stage over its plan adds no negative time, and a row played early leaves the rows before it to play', () => {
        const over = raceRun(input({ current: { row: 'b', ticks: 900, idlePct: null } }), snapshot({}), null);
        expect(split(over, second).ticks).toBe(150);
        const early = raceRun(input({ passed: new Set(['b']), settled: { [second]: 140 }, current: { row: 'c', ticks: 0, idlePct: null } }), snapshot({}), null);
        expect(split(early, 'questpoints').ticks).toBe(450);
        expect(split(early, first).ticks).toBe(550);
        expect(split(early, 'overall').ticks).toBe(550);
    });

    test('a board of a passed row counts as done before the hiscores show it, then the hiscore time wins', () => {
        const waiting = raceRun(input({ settled: { [first]: 120 } }), snapshot({}), null);
        expect(split(waiting, first)).toMatchObject({ state: 'done', ticks: 120, rank: null });
        expect(waiting.score).not.toBeNull();
        expect(split(raceRun(input({ settled: { [first]: 120 } }), snapshot({ runner: { [first]: 90 } }), null), first).ticks).toBe(90);
        // With no such time the board has no value, and the run has no score.
        expect(raceRun(input(), snapshot({}), null).score).toBeNull();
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
