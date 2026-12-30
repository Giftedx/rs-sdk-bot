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
    /** The ticks at which the row ends (`rowTicksLeft`). Null for a row with no steady XP rate. */
    forecast: number | null;
    tries: FailedTries | null;
    now: RightNow | null;
}

/** The failed attempts of a row: their number, their ticks after the last step that each one finished, and the last reason. `open`: no later attempt got past that step. */
export interface FailedTries { tries: number; ticks: number; reason: string | null; open: boolean }

/** A Slayer task against its usual ticks (TASK_PACE of slayer-training.ts). `usual` is null for a task with no measured pace. */
export interface TaskPace { name: string; ticks: number; usual: number | null }
/** What a run does at this moment. `task.left` of its `of` kills are left, null when the XP does not tell it. `others` are the players near it, `food` the pieces of food in its pack. */
export interface RightNow { task: (TaskPace & { left: number | null; of: number }) | null; last: TaskPace | null; others: number; food: number }

export interface RaceRun {
    account: string;
    state: RaceState;
    /** Why the run is held, in the words of its stop file or hold. */
    note: string | null;
    /** The board clock: logged-in ticks plus RELOG_TICKS for each relog. */
    clock: number;
    stage: RaceStage | null;
    next: string[];
    /** The ids of the rows that are left, in the order of play, without the current row. */
    nextRows: string[];
    splits: Split[];
    done: number;
    /** The boards that one more logged-in tick costs a point on. */
    open: number;
    /** The run's Overall finish against the time to beat (`overallRival`); negative is ahead. Null when either is not known. */
    toBeat: number | null;
    /** The usual miss of the Overall forecast at this point of the run, in ticks. Null when Overall is finished or has no forecast. */
    miss: number | null;
    /** Where the ticks of the rows to play come from, in plain words. */
    source: string | null;
    /** One plain sentence for each row that waits. */
    waiting: string[];
    /** The rows that cost the most board ticks against the best clean pass (`Race.gold`), the most expensive first. */
    lost: LostRow[];
    /** The sum of the 22 board times; null while a board has no time. */
    score: number | null;
    delta: number | null;
}

/**
 * A row, or a block of rows, that took a run more ticks than the best clean pass. `cost` is the lost ticks times the `open`
 * boards: each open board pays for them. `luck` has the lost ticks that drops took which came later than in the best pass.
 */
export interface LostRow { row: string; title: string; ticks: number; best: number; bestBy: string; open: number; cost: number; luck?: number }

/**
 * The best clean pass of each row of the plan, and the sum of them. The key of a block joins its row ids with `+`. A row
 * that no run has passed clean has no entry, and the sum does not hold it.
 */
export interface Gold { ticks: number; rows: Record<string, { ticks: number; account: string }> }

/**
 * Every run with a live job at the time `at`, the finished runs (best score first), and the hiscore snapshot's time.
 * `target` is rank 1 of the Overall board: the time to beat. `second` is rank 2: the time that the run on rank 1 is set
 * against. `faults` says in plain words which file could not be read and what is missing for that reason.
 */
export interface Race { at: number; snapshotAt: number | null; target: Target | null; second: Target | null; best: FinishedRun | null; gold: Gold | null; finished: FinishedRun[]; runs: RaceRun[]; faults: string[] }

/** The account that finished Overall first, and its board time. */
export interface Target { name: string; ticks: number }

/** `rank` is the place on the Iron Man Overall board; null for an account that is not on the Iron Man boards. `lost` is as in RaceRun. */
export interface FinishedRun { account: string; score: number; times: Record<string, number>; rank?: number | null; lost?: LostRow[] }

/** What the finished Slayer tasks of a row say of its pace: the share of the row's XP that they gave, and their ticks. */
export interface OwnRate { share: number; ticks: number }

export interface RunInput {
    account: string;
    state: Exclude<RaceState, 'done'>;
    note: string | null;
    clock: number;
    order: readonly PlannedRow[];
    /** The plan rows that passed. A row can pass before an earlier row (a deferred row), so this is a set. */
    passed: ReadonlySet<string>;
    /** `xpLeft` is the share of the row's XP that is still to make (0 to 1), for a row that makes its XP at a steady rate. */
    current: { row: string; ticks: number; idlePct: number | null; xpLeft?: number; own?: OwnRate; tries?: FailedTries | null; now?: RightNow | null } | null;
    /** The clock at which a passed row completed each board. It stands in until the hiscores show the board. */
    settled: Readonly<Record<string, number>>;
    source?: string | null;
    waiting?: string[];
    lost?: LostRow[];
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

/** Supplies passed between blocks. A receipt without stock gives no comparison with a counted pack. */
interface Supplies {
    iron?: number;
    axe?: string;
    dragonBonesShort?: number;
}
/** The Quest Points and the XP of each skill that a run got in a row. XP above 99 does not count. */
export interface RowWork { qp: number; xp: Readonly<Record<string, number>>; supplies?: Supplies }
/**
 * One pass of a plan row by one of our runs: its ticks plus 6 for each relog in it, the time at which it passed, the
 * boards that were open in it, and its work by the receipts. A pass is `clean` when its log misses no tick. The row that
 * a run plays now is `running`: its work is what the plan gives it, so far as the plan tells it.
 */
export interface RowPass { account: string; row: string; ticks: number; at: number; open: number; clean: boolean; work: RowWork | null; running?: boolean; hunts?: readonly DropHunt[] }

/** The kills and the ticks of one hunt for a drop. `item` is an id, or the name when the log gives only that. */
export interface DropHunt { item: number | string; kills: number; drops: number; ticks: number }

/**
 * Rows that share work: what one run does in the first row, another run does in the next one. Only a whole block compares.
 * The least ticks of each of its rows would add up to a run that does the shared work nowhere.
 */
const BLOCKS: readonly { title: string; rows: readonly string[] }[] = [
    { title: 'Thieving: knights', rows: ['knight-coins', 'thieve-knights'] },
    { title: "The Knight's Sword and Mining", rows: ['knights-sword', 'mine-zoo-iron'] },
    { title: 'Fishing and Cooking', rows: ['fish-3t-shilo', 'cook-catherby'] },
    { title: 'Holy Grail and Dragon Slayer', rows: ['holy-grail', 'dragon-slayer'] },
    { title: 'Fletching: willows', rows: ['fletch-40-unlock', 'fletch-banked-willows', 'fletch-willow'] },
    { title: 'Flax, alchemy and Watchtower', rows: ['craft-flax', 'magic-alch-lundail', 'watchtower'] },
    { title: 'Fremennik quests and Ranged', rows: ['qp-frem-ikov-misc', 'arrows-own', 'ranged-dragons'] },
    { title: "Legends' Quest, Prayer and Herblore", rows: ['legends-quest', 'pray-finish', 'herb-druids'] },
];
const blockKey = (rows: readonly string[]) => rows.join('+');
const blockOf = (row: string): string => blockKey(BLOCKS.find(b => b.rows.includes(row))?.rows ?? [row]);

/** The passes of one run, with the rows of a block as one pass. A block with a row that runs gives none. */
export function blockPasses(passes: readonly RowPass[]): RowPass[] {
    return [...Map.groupBy(passes, p => blockOf(p.row))].flatMap(([row, list]) => {
        if (list.every(p => p.row === row)) return list;
        if (list.some(p => p.running)) return [];
        const xp: Record<string, number> = {}, hunts = list.flatMap(p => p.hunts ?? []);
        for (const p of list) for (const [skill, n] of Object.entries(p.work?.xp ?? {})) xp[skill] = (xp[skill] ?? 0) + n;
        const supplies = list.flatMap(p => p.work?.supplies ?? []);
        const work = list.every(p => p.work) ? {
            qp: list.reduce((n, p) => n + p.work!.qp, 0), xp,
            ...supplies.length ? { supplies: Object.assign({}, ...supplies) } : {},
        } : null;
        return [{
            account: list[0]!.account, row, ticks: list.reduce((n, p) => n + p.ticks, 0), at: Math.max(...list.map(p => p.at)), open: Math.min(...list.map(p => p.open)),
            clean: list.every(p => p.clean), work, ...hunts.length ? { hunts } : {},
        }];
    });
}

/** The XP by which two passes with the same work can differ in a skill, when a tenth of the XP is less than this. */
const SAME_WORK_XP = 25_000;
const similarCount = (x?: number, y?: number) => x === y || (x !== undefined && y !== undefined && Math.abs(x - y) <= 0.1 * Math.max(x, y));
function sameWork(a: RowWork | null, b: RowWork | null, skills = Object.keys({ ...a?.xp, ...b?.xp })): boolean {
    const left = a?.supplies, right = b?.supplies;
    if (left?.axe !== right?.axe || !similarCount(left?.iron, right?.iron) || !similarCount(left?.dragonBonesShort, right?.dragonBonesShort)) return false;
    return !!a && !!b && a.qp === b.qp && skills.every(skill => {
        const x = a.xp[skill] ?? 0, y = b.xp[skill] ?? 0;
        return Math.abs(x - y) <= Math.max(SAME_WORK_XP, 0.1 * Math.max(x, y));
    });
}

/**
 * The best pass of each row or block of the plan: the least clean one with the work that most runs did in that row. A pass
 * of no ticks is a row that the run skipped, so it shows no pace. `passes` come from blockPasses.
 */
export function goldPasses(plan: readonly string[], passes: readonly RowPass[]): Map<string, RowPass> {
    const byRow = Map.groupBy(passes.filter(p => p.ticks > 0).sort((a, b) => a.ticks - b.ticks), p => p.row);
    return new Map([...new Set(plan.map(blockOf))].flatMap(row => {
        const list = byRow.get(row) ?? [];
        const usual = list.map(p => list.filter(q => sameWork(p.work, q.work))).reduce((most, l) => l.length > most.length ? l : most, []);
        const best = usual.find(p => p.clean);
        return best ? [[row, best] as const] : [];
    }));
}

export function goldSplits(gold: ReadonlyMap<string, RowPass>): Gold | null {
    const list = [...gold.values()];
    return list.length ? { ticks: list.reduce((n, p) => n + p.ticks, 0), rows: Object.fromEntries(list.map(p => [p.row, { ticks: p.ticks, account: p.account }])) } : null;
}

/**
 * The ticks that a pass took more than the best pass because its drops came later: the kills above those of the best pass
 * for as many drops, at the pace of the best pass. It counts only a drop that both passes hunted.
 */
function dropLuck(pass: RowPass, best: RowPass): number {
    const hunt = (p: RowPass, item: DropHunt['item']) => (p.hunts ?? []).filter(h => h.item === item)
        .reduce((sum, h) => ({ kills: sum.kills + h.kills, drops: sum.drops + h.drops, ticks: sum.ticks + h.ticks }), { kills: 0, drops: 0, ticks: 0 });
    let luck = 0;
    for (const item of new Set(pass.hunts?.map(h => h.item))) {
        const mine = hunt(pass, item), theirs = hunt(best, item);
        if (!theirs.kills || !theirs.drops) continue;
        const later = mine.kills - theirs.kills / theirs.drops * mine.drops;
        luck += Math.max(0, Math.min(later * theirs.ticks / theirs.kills, mine.ticks - theirs.ticks));
    }
    return Math.round(Math.min(luck, pass.ticks - best.ticks));
}

/** The number of rows in a list of the costliest rows. */
export const LOST_ROWS = 8;
/** The cost of a lost row without the ticks that drop luck took. Better play can win this part. */
export const costWithoutLuck = (l: LostRow): number => l.cost - (l.luck ?? 0) * l.open;
/**
 * The rows of one run that cost the most board ticks against the best clean pass of the same work: the first LOST_ROWS by
 * `cost`, and each row that is among the first by its cost without luck. `passes` come from blockPasses.
 */
export function lostRows(passes: readonly RowPass[], gold: ReadonlyMap<string, RowPass>, labels: ReadonlyMap<string, string> = new Map(),
    peers: ReadonlyMap<string, readonly RowPass[]> = new Map()): LostRow[] {
    const rows = passes.flatMap(p => {
        // The most common load sets the overall reference. A different load can have its own clean comparison.
        const reference = gold.get(p.row);
        const best = p.work?.supplies || reference?.work?.supplies
            ? peers.get(p.row)?.find(q => sameWork(p.work, q.work)) ?? reference
            : reference;
        const lost = best ? p.ticks - best.ticks : 0;
        if (!best || lost <= 0 || !p.open || !sameWork(p.work, best.work, p.running ? Object.keys(p.work?.xp ?? {}) : undefined)) return [];
        const title = BLOCKS.find(b => blockKey(b.rows) === p.row)?.title ?? rowTitle(p.row, labels.get(p.row) ?? '');
        const luck = dropLuck(p, best);
        return [{ row: p.row, title, ticks: p.ticks, best: best.ticks, bestBy: best.account, open: p.open, cost: lost * p.open, ...luck > 0 ? { luck } : {} }];
    });
    const first = (cost: (l: LostRow) => number) => rows.toSorted((a, b) => cost(b) - cost(a)).slice(0, LOST_ROWS);
    return [...new Set([...first(l => l.cost), ...first(costWithoutLuck)])];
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

/** The times of the boards that an account has completed, by board id. */
export function completeBoards(snapshot: IronSnapshot | null, account: string): Map<string, number> {
    const rows = rowsOf(snapshot, account);
    return new Map(ironmanBoards().flatMap(({ category }) => {
        const id = boardIdOf(category)!, row = rows.get(id);
        return row && row.level >= boardMax(category) ? [[id, row.ticks] as const] : [];
    }));
}

/** The board times of an account that has completed all boards; null for a run that has not. */
export function finishedRun(snapshot: IronSnapshot | null, account: string): FinishedRun | null {
    const times = completeBoards(snapshot, account);
    if (times.size < BOARD_COUNT) return null;
    const score = [...times.values()].reduce((n, ticks) => n + ticks, 0);
    return { account, score, times: Object.fromEntries(times), rank: rowsOf(snapshot, account).get(boardIdOf(OVERALL_CATEGORY)!)!.rank || null };
}

/** The boards of a finished run in the order that it completed them, each against another finished run. */
export function finishedSplits(run: FinishedRun, other: FinishedRun | null): Pick<Split, 'id' | 'label' | 'ticks' | 'delta'>[] {
    return ironmanBoards().map(({ board, category }) => {
        const id = boardIdOf(category)!, ticks = run.times[id]!;
        return { id, label: board, ticks, delta: other ? ticks - other.times[id]! : null };
    }).sort((a, b) => a.ticks - b.ticks);
}

/** Rank 1 of the Iron Man Overall board, or another `rank`, when that account has completed it. */
export function overallTarget(snapshot: IronSnapshot | null, rank = 1): Target | null {
    const top = snapshot?.boards.find(b => b.category === OVERALL_CATEGORY)?.rows[rank - 1];
    return top && top.level >= boardMax(OVERALL_CATEGORY) ? { name: top.name, ticks: top.ticks } : null;
}

/** The Overall time that an account is set against: rank 1, or rank 2 for the account that holds rank 1 itself. */
export function overallRival({ target, second }: Pick<Race, 'target' | 'second'>, account: string): { rank: 1 | 2; rival: Target | null } {
    return target?.name === account.toLowerCase() ? { rank: 2, rival: second } : { rank: 1, rival: target };
}

/** An Overall time against its rival, in words. A forecast is level with it while the difference is smaller than its usual miss. */
export function overallWords(race: Pick<Race, 'target' | 'second'>, account: string, ticks: number, miss = 0): string {
    const { rank, rival } = overallRival(race, account), n = (v: number) => v.toLocaleString('en-US'), first = rank === 2 ? ['rank 1'] : [];
    if (!rival) return first.join('');
    const diff = ticks - rival.ticks;
    return [...first, `${!diff || Math.abs(diff) < miss ? 'level with' : `${n(Math.abs(diff))} ticks ${diff < 0 ? 'ahead of' : 'behind'}`} rank ${rank} ${rival.name} (${n(rival.ticks)})`].join(', ');
}

/** The accounts with every board complete, on the hiscores or on their receipts. */
export const finishedAccounts = (race: Race): Set<string> =>
    new Set([...race.finished.map(f => f.account), ...race.runs.filter(r => r.state === 'done').map(r => r.account)]);

/** The finished run with the lowest score. */
export function bestRun(runs: readonly FinishedRun[]): FinishedRun | null {
    return runs.reduce<FinishedRun | null>((best, r) => !best || r.score < best.score ? r : best, null);
}

/** The planned pace of a row weighs as much as this many ticks of the run's own tasks. */
const PLAN_WEIGHT_TICKS = 80_000;
/**
 * The ticks that the running row still takes. With its XP share known, the ticks played say nothing about the rest: a slow
 * half leaves half of the planned ticks. The own pace of the run moves that rest a little, because the tasks of one row
 * differ by luck. Mean miss of the finish at 25%, 50% and 75% of the XP, with the planned pace alone and with the own pace:
 * 9,464, 6,772 and 3,958 ticks against 8,996, 5,758 and 2,939 on 11 live Slayer rows; 3,289, 2,788 and 2,489 against 3,159,
 * 2,558 and 2,359 on 18 practice rows. A smaller weight is better early in the row and worse late in the newest live rows.
 */
export function rowTicksLeft(planned: number, cur: { ticks: number; xpLeft?: number; own?: OwnRate }): number {
    if (cur.xpLeft === undefined) return Math.max(0, planned - cur.ticks);
    const left = Math.min(1, Math.max(0, cur.xpLeft)), { share, ticks } = cur.own ?? { share: 0, ticks: 0 };
    return planned > 0 ? left * (ticks + PLAN_WEIGHT_TICKS) / (share + PLAN_WEIGHT_TICKS / planned) : 0;
}

export function raceRun(input: RunInput, snapshot: IronSnapshot | null, best: FinishedRun | null): RaceRun {
    const rows = rowsOf(snapshot, input.account);
    const cur = input.current;
    const at = cur ? input.order.findIndex(r => r.id === cur.row) : -1;
    const planned = at >= 0 ? input.order[at]!.ticks : null;
    // The rows still to play: the current row first, then each row that has not passed, in plan order.
    const left = input.order.filter(r => !input.passed.has(r.id) && r.id !== cur?.row);
    const finish = new Map<string, number>();
    const rest = at >= 0 ? Math.round(rowTicksLeft(planned!, cur!)) : 0;
    let t = input.clock + rest;
    if (at >= 0) {
        for (const b of input.order[at]!.boards) finish.set(b, t);
    }
    for (const row of left) {
        t += row.ticks;
        for (const b of row.boards) finish.set(b, t);
    }
    // The plan's row for a board can have passed without it. Quest Points then complete with the last quest row left,
    // and a skill has no row of its own left: it counts to the end of the run.
    let quests = 0, end = input.clock + rest;
    if (at >= 0 && input.order[at]!.quests) quests = end;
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
    const { rival } = overallRival({ target: overallTarget(snapshot), second: overallTarget(snapshot, 2) }, input.account);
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
            ticks: cur.ticks, planned, idlePct: cur.idlePct, forecast: planned !== null && cur.xpLeft !== undefined ? cur.ticks + rest : null, tries: cur.tries ?? null, now: cur.now ?? null,
        } : null,
        next: left.slice(0, 3).map(r => rowTitle(r.id, r.label)),
        nextRows: left.map(r => r.id),
        splits, done, open: BOARD_COUNT - done, score,
        delta: score !== null && best ? score - best.score : null,
        toBeat: rival && overall.ticks !== null ? overall.ticks - rival.ticks : null,
        miss: overall.state !== 'done' && overall.ticks !== null ? usualMiss(input.clock, overall.ticks) : null,
        source: input.source ?? null,
        waiting: input.waiting ?? [],
        lost: input.lost ?? [],
    };
}
