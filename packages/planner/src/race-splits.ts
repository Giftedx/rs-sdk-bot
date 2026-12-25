// The splits of one live Iron Man run, as a speedrun timer shows them: one clock, one line for each of the 22 boards,
// each against the best finished run. Pure: tools/race-read.ts reads the files, the dashboard's Race panel and
// `bun tools/race.ts` draw the result.
import { boardIdOf, boardMax, ironmanBoards, OVERALL_CATEGORY, QP_CATEGORY, type IronSnapshot } from './ironman-hiscores';

export type RaceState = 'playing' | 'offline' | 'held' | 'done';

/** One row of the run's planned order. `boards` are the board ids that the row completes; `quests` is set when it gives Quest Points. */
export interface PlannedRow { id: string; label: string; ticks: number; boards: string[]; quests?: boolean }

export interface Split {
    id: string;
    label: string;
    /** done: the hiscore time. next: the board that the plan finishes first. open: any later board. */
    state: 'done' | 'next' | 'open';
    /** The board time in logged-in ticks: exact when done, else projected; null when the plan does not finish it. */
    ticks: number | null;
    /** Ticks against the best finished run on this board; negative is faster. */
    delta: number | null;
    rank: number | null;
    leader: { name: string; ticks: number; done: boolean } | null;
}

export interface RaceStage {
    row: string;
    title: string;
    detail: string;
    /** The number of plan rows that passed plus 1, and the number of rows. */
    place: number;
    of: number;
    /** The board ticks of the stage: its logged-in ticks plus 6 for each relog in it. */
    ticks: number;
    planned: number | null;
    idlePct: number | null;
}

export interface RaceRun {
    account: string;
    state: RaceState;
    /** Why the run is held, in the words of its stop file or hold. */
    note: string | null;
    /** The board clock: logged-in ticks plus RELOG_TICKS for each relog. */
    clock: number;
    stage: RaceStage | null;
    next: string[];
    splits: Split[];
    done: number;
    /** The boards that one more logged-in tick costs a point on. */
    open: number;
    /** The run's Overall finish against the time to beat (`Race.target`); negative is ahead of rank 1. Null when either is not known. */
    toBeat: number | null;
    /** The usual miss of the Overall forecast at this point of the run, in ticks. Null when Overall is finished or has no forecast. */
    miss: number | null;
    /** Where the ticks of the rows to play come from, in plain words. */
    source: string | null;
    /** One plain sentence for each row that waits. */
    waiting: string[];
    /** The sum of the 22 board times; null while a board has no time. */
    score: number | null;
    delta: number | null;
}

/**
 * Every run with a live job at the time `at`, the finished runs (best score first), and the hiscore snapshot's time.
 * `target` is rank 1 of the Overall board: the time to beat. `faults` says in plain words which file could not be read
 * and what is missing for that reason.
 */
export interface Race { at: number; snapshotAt: number | null; target: Target | null; best: FinishedRun | null; finished: FinishedRun[]; runs: RaceRun[]; faults: string[] }

/** The account that finished Overall first, and its board time. */
export interface Target { name: string; ticks: number }

/** `rank` is the place on the Iron Man Overall board; null for an account that is not on the Iron Man boards. */
export interface FinishedRun { account: string; score: number; times: Record<string, number>; rank?: number | null }

export interface RunInput {
    account: string;
    state: Exclude<RaceState, 'done'>;
    note: string | null;
    clock: number;
    order: readonly PlannedRow[];
    /** The plan rows that passed. A row can pass before an earlier row (a deferred row), so this is a set. */
    passed: ReadonlySet<string>;
    current: { row: string; ticks: number; idlePct: number | null } | null;
    /** The clock at which a passed row completed each board. It stands in until the hiscores show the board. */
    settled: Readonly<Record<string, number>>;
    source?: string | null;
    waiting?: string[];
}

/** The number of boards of a run: Overall, 20 skills, Quest Points. */
export const BOARD_COUNT = ironmanBoards().length;

/**
 * The usual miss of the Overall forecast by the share of the forecast that is played. It is the mean miss over six
 * finished runs at 10%, 25%, 50% and 75% of their Overall time. Each run was forecast two ways, from the passes of the
 * other runs and from practice ticks, and the way that missed more sets the step.
 */
const USUAL_MISS: readonly { from: number; ticks: number }[] = [{ from: 0.75, ticks: 6_500 }, { from: 0.5, ticks: 8_000 }, { from: 0, ticks: 14_000 }];
/** The usual miss at clock `clock` of an Overall forecast of `overall` ticks. */
export const usualMiss = (clock: number, overall: number): number => USUAL_MISS.find(step => clock >= step.from * overall)!.ticks;

const SKILL_WORD: Readonly<Record<string, string>> = {
    wc: 'Woodcutting', fm: 'Firemaking', rc: 'Runecraft', herb: 'Herblore', smith: 'Smithing', fletch: 'Fletching', cook: 'Cooking',
    fish: 'Fishing', mine: 'Mining', craft: 'Crafting', magic: 'Magic', thieve: 'Thieving', agility: 'Agility', ranged: 'Ranged',
    prayer: 'Prayer', slayer: 'Slayer', qp: 'Quests',
};
const PLAIN_WORD: Readonly<Record<string, string>> = { '3t': '3-tick', alch: 'alchemy', xp: 'XP', rc: 'runes' };
const PLACES = new Set(['draynor', 'yanille', 'shilo', 'catherby', 'lundail', 'ardougne', 'morytania', 'ikov', 'edge']);

/** A short name of a plan row: the quest name, or the skill and the method from the row id. The long label is the detail. */
export function rowTitle(id: string, label: string): string {
    const [first = '', ...rest] = id.split('-');
    const skill = SKILL_WORD[first];
    const words = (list: string[]) => list.map(w => PLAIN_WORD[w] ?? (PLACES.has(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
    if (skill) {
        const level = rest.find(w => /^\d+$/.test(w));
        const method = words(rest.filter(w => w !== 'unlock' && w !== level));
        return `${skill}${method ? `: ${method}` : ''}${level ? ` to ${level}` : ''}`;
    }
    const quest = label.replace(/\s*\(.*$/, '').trim();
    if (quest && quest.length <= 32 && !/[:>]/.test(quest)) return quest;
    const text = words(id.split('-'));
    return text.charAt(0).toUpperCase() + text.slice(1);
}

type Row = { level: number; ticks: number; rank: number };
/** The hiscore rows of an account by board id: the Iron Man boards, else its all-players rows (`others`), with no rank. */
function rowsOf(snapshot: IronSnapshot | null, account: string): Map<string, Row> {
    const me = account.toLowerCase(), out = new Map<string, Row>();
    for (const b of snapshot?.boards ?? []) {
        const id = boardIdOf(b.category), row = b.rows.find(r => r.name === me);
        if (id && row) out.set(id, { level: row.level, ticks: row.ticks, rank: row.rank });
    }
    if (out.size) return out;
    for (const b of snapshot?.others?.find(o => o.name === me)?.boards ?? []) {
        const id = boardIdOf(b.category);
        if (id) out.set(id, { level: b.level, ticks: b.ticks, rank: 0 });
    }
    return out;
}

/** The board times of an account that has completed all boards; null for a run that has not. */
export function finishedRun(snapshot: IronSnapshot | null, account: string): FinishedRun | null {
    const rows = rowsOf(snapshot, account), times: Record<string, number> = {};
    let score = 0;
    for (const { category } of ironmanBoards()) {
        const id = boardIdOf(category)!, row = rows.get(id);
        if (!row || row.level < boardMax(category)) return null;
        times[id] = row.ticks;
        score += row.ticks;
    }
    return { account, score, times, rank: rows.get(boardIdOf(OVERALL_CATEGORY)!)!.rank || null };
}

/** The boards of a finished run in the order that it completed them, each against the best finished run. */
export function finishedSplits(run: FinishedRun, best: FinishedRun | null): Pick<Split, 'id' | 'label' | 'ticks' | 'delta'>[] {
    return ironmanBoards().map(({ board, category }) => {
        const id = boardIdOf(category)!, ticks = run.times[id]!;
        return { id, label: board, ticks, delta: best ? ticks - best.times[id]! : null };
    }).sort((a, b) => a.ticks - b.ticks);
}

/** Rank 1 of the Iron Man Overall board, when that account has completed it. */
export function overallTarget(snapshot: IronSnapshot | null): Target | null {
    const top = snapshot?.boards.find(b => b.category === OVERALL_CATEGORY)?.rows[0];
    return top && top.level >= boardMax(OVERALL_CATEGORY) ? { name: top.name, ticks: top.ticks } : null;
}

/** The accounts with every board complete, on the hiscores or on their receipts. */
export const finishedAccounts = (race: Race): Set<string> =>
    new Set([...race.finished.map(f => f.account), ...race.runs.filter(r => r.state === 'done').map(r => r.account)]);

/** The finished run with the lowest score. */
export function bestRun(runs: readonly FinishedRun[]): FinishedRun | null {
    return runs.reduce<FinishedRun | null>((best, r) => !best || r.score < best.score ? r : best, null);
}

export function raceRun(input: RunInput, snapshot: IronSnapshot | null, best: FinishedRun | null): RaceRun {
    const rows = rowsOf(snapshot, input.account);
    const cur = input.current;
    const at = cur ? input.order.findIndex(r => r.id === cur.row) : -1;
    const planned = at >= 0 ? input.order[at]!.ticks : null;
    // The rows still to play: the current row first, then each row that has not passed, in plan order.
    const left = input.order.filter(r => !input.passed.has(r.id) && r.id !== cur?.row);
    const finish = new Map<string, number>();
    let t = input.clock;
    if (at >= 0) {
        t += Math.max(0, planned! - cur!.ticks);
        for (const b of input.order[at]!.boards) finish.set(b, t);
    }
    for (const row of left) {
        t += row.ticks;
        for (const b of row.boards) finish.set(b, t);
    }
    // The plan's row for a board can have passed without it. Quest Points then complete with the last quest row left,
    // and a skill has no row of its own left: it counts to the end of the run.
    let quests = 0, end = input.clock;
    if (at >= 0) { end += Math.max(0, planned! - cur!.ticks); if (input.order[at]!.quests) quests = end; }
    for (const row of left) { end += row.ticks; if (row.quests) quests = end; }
    const passedBoards = input.order.filter(r => input.passed.has(r.id)).flatMap(r => r.boards);
    for (const b of passedBoards) if (!finish.has(b)) finish.set(b, b === boardIdOf(QP_CATEGORY) && quests ? quests : end);
    // A board that a deferred row finishes early: the last board to finish still sets Overall.
    const splits: Split[] = ironmanBoards().map(({ board, category }) => {
        const id = boardIdOf(category)!, row = rows.get(id);
        const listed = !!row && row.level >= boardMax(category);
        const done = listed || input.settled[id] !== undefined;
        const ticks = listed ? row.ticks : input.settled[id] ?? finish.get(id) ?? null;
        const top = snapshot?.boards.find(b => b.category === category)?.rows[0];
        const bestTicks = best?.times[id];
        return {
            id, label: board, state: done ? 'done' : 'open', ticks,
            delta: ticks !== null && bestTicks !== undefined ? ticks - bestTicks : null,
            rank: row?.rank || null,
            leader: top ? { name: top.name, ticks: top.ticks, done: top.level >= boardMax(category) } : null,
        };
    });
    // Overall completes with the last skill, also before the hiscores show it.
    const skills = splits.filter(s => s.id !== boardIdOf(OVERALL_CATEGORY) && s.id !== boardIdOf(QP_CATEGORY));
    const overall = splits.find(s => s.id === boardIdOf(OVERALL_CATEGORY))!;
    if (overall.state !== 'done' && skills.every(s => s.ticks !== null)) {
        overall.ticks = Math.max(...skills.map(s => s.ticks!));
        if (skills.every(s => s.state === 'done')) overall.state = 'done';
        if (best) overall.delta = overall.ticks - best.times[overall.id]!;
    }
    const target = overallTarget(snapshot);
    splits.sort((a, b) => (a.ticks ?? Infinity) - (b.ticks ?? Infinity));
    const next = splits.find(s => s.state !== 'done' && s.ticks !== null);
    if (next) next.state = 'next';
    const done = splits.filter(s => s.state === 'done').length;
    const score = splits.every(s => s.ticks !== null) ? splits.reduce((n, s) => n + s.ticks!, 0) : null;
    return {
        account: input.account,
        state: done === BOARD_COUNT ? 'done' : input.state,
        note: input.note,
        clock: input.clock,
        stage: cur ? {
            row: cur.row, title: rowTitle(cur.row, input.order[at]?.label ?? ''), detail: input.order[at]?.label ?? cur.row,
            place: input.order.filter(r => input.passed.has(r.id) && r.id !== cur.row).length + 1, of: input.order.length,
            ticks: cur.ticks, planned, idlePct: cur.idlePct,
        } : null,
        next: left.slice(0, 3).map(r => rowTitle(r.id, r.label)),
        splits, done, open: BOARD_COUNT - done, score,
        delta: score !== null && best ? score - best.score : null,
        toBeat: target && overall.ticks !== null ? overall.ticks - target.ticks : null,
        miss: overall.state !== 'done' && overall.ticks !== null ? usualMiss(input.clock, overall.ticks) : null,
        source: input.source ?? null,
        waiting: input.waiting ?? [],
    };
}
