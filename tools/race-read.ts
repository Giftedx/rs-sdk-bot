// The live Iron Man runs as speedrun splits: one clock for each run and the 22 boards against our best finished run.
// It reads files of the main checkout and makes no request: swarm.json, the runner state, the stage logs, the status
// files, and the Iron Man hiscore snapshot that the swarm refreshes. tools/race.ts and tools/now.ts print the result and
// the dashboard's Race panel draws it. The file lies in tools/, which no worker release holds: an edit restarts no run.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { liveRoot } from '../packages/core/src/practice-paths';
import { prayerBonesTarget, QUEST_PRAYER_XP } from '../packages/core/src/prayer-bones';
import { allFoodIds } from '../packages/core/src/sustain';
import { parseSiteToken, type ResourceSite } from '../packages/core/src/site-census';
import { boardIdOf, IRONMAN_HISCORES_FILE, ironmanBoards, LIVE_MAX_QP, QP_CATEGORY, type IronSnapshot } from '../packages/planner/src/ironman-hiscores';
import { ironmanOrderName, loadIronmanAccountOrder } from '../packages/planner/src/ironman-schedule';
import {
    bestRun, blockPasses, BOARD_COUNT, completeBoards, finishedRun, goldPasses, goldSplits, lostRows, overallTarget, raceRun, rowTitle,
    type OwnRate, type PlannedRow, type Race, type RightNow, type RowPass, type RowWork, type TaskPace,
} from '../packages/planner/src/race-splits';
import { deferTarget, hardNeedsMet, holdsRow, readSiteWait } from '../scripts/ironman-live-run/contested-defer';
import { accountPlanSchedule } from '../scripts/ironman-live-run/plan-stages';
import { accountLogs, boardTicks, failedTries, type JoinedLogs, type SlayerCount } from '../scripts/ironman-live-run/stage-clock';
import { XP_99, type StageState } from '../scripts/ironman-live-run/stage-receipt';
import { readIronmanRows, type IronmanRow } from './live-rows';

/** The length of a server tick. A status file does not tell it: its session starts before the login, and a login can take 21 s. */
export const TICK_MS = 400;
/** The passes of a row, newest first, that set its usual ticks. */
const USUAL_PASSES = 3;
/** A row that ran in more than one attempt starts earlier than its end less its ticks, by about this much. */
const ROW_START_SLACK = 1_000;
const SKILLS = new Set(ironmanBoards().map(b => b.board.toLowerCase()).filter(b => b !== 'overall' && b !== 'quest points'));
const QUESTS = boardIdOf(QP_CATEGORY)!;
/** The plan row of a stage id. The number is the place of the row, so a row can have two stage ids after a change of the order. */
const rowOf = (stage: string): string => stage.replace(/^plan-\d+-/, '');
/** A row of this many practice ticks or more is one long grind. Its ticks come from its own XP rate, so the pace of the short rows does not tell them. */
const LONG_ROW_TICKS = 10_000;

/** The last session of a status file: its start, its tick, and the time of that tick. */
interface Session { started: number; tick: number; at: number }
/**
 * The most that the logged clock can show at time `at`. A stage attempt adds at most one tick for each tick length after
 * its start, and at most the ticks up to the next attempt.
 */
export function loggedAt(starts: JoinedLogs['starts'], at: number, now: number): number {
    const i = starts.findLastIndex(s => s.at <= at);
    return i < 0 ? 0 : Math.min(starts[i + 1]?.clock ?? now, starts[i]!.clock + (at - starts[i]!.at) / TICK_MS);
}

/**
 * The ticks that the logs miss, one number for each complete board: its hiscore time less the end of the row that the
 * plan gives it. A board can also complete in a later row than the plan says, and then its number is too large. A later
 * board shows that: the missed ticks are never more than its hiscore time less the start of its own row.
 */
export function missedTicks(boards: readonly { time: number; end: number; ticks: number }[]): number[] {
    return boards.filter(b => !boards.some(later => {
        const most = later.time - (later.end - later.ticks);
        return later.end > b.end && most >= 0 && b.time - b.end > most + ROW_START_SLACK;
    })).map(b => b.time - b.end);
}

/** The ticks by which a hiscore time and the clock of the logs can differ with no tick missing. */
const CLOCK_SLACK = 150;
/**
 * The rows whose ticks the hiscores confirm. `rows` are the rows of one run in the order played: the logged clock at the
 * end of each one, and the hiscore times of the skills that it closed. Such a time is not later than the end of its row,
 * so a later time shows ticks that the logs miss. They are missing in one of the rows since the last board that agreed.
 * A row can go on long after its board, and then its time tells nothing. No time confirms the rows after the last board.
 */
export function confirmedRows(rows: readonly { end: number; times: readonly number[] }[]): boolean[] {
    const out = rows.map(() => false);
    let missed = 0, from = 0;
    for (const [i, { end, times }] of rows.entries()) {
        const seen = Math.max(-Infinity, ...times) - end;
        if (!(seen >= missed - CLOCK_SLACK)) continue;
        if (seen <= missed + CLOCK_SLACK) out.fill(true, from, i + 1);
        missed = Math.max(missed, seen);
        from = i + 1;
    }
    return out;
}

/** What the hiscores say of one account: the times of its complete skill boards, its newest time, and when they were read. */
interface Observed { complete: ReadonlyMap<string, number>; newest: number; at: number }

/**
 * The practice run of one account's own order (tools/ironman-calibrate.ts --practice): the ticks of each row, and the row
 * that closed each board. The ticks lie in scripts/, where a worker release holds them. The closing rows lie in tools/.
 */
export const PRACTICE_TICKS_FILE = join(import.meta.dir, '..', 'scripts', 'ironman-live-run', 'practice-ticks.json');
export const PRACTICE_CLOSES_FILE = join(import.meta.dir, 'ironman-practice-closes.json');
export type PracticeTicks = Readonly<Record<string, { run: string; ticks: Readonly<Record<string, number>> } | undefined>>;
export type PracticeCloses = Readonly<Record<string, { run: string; closes: Readonly<Record<string, string>> } | undefined>>;

/** The short rows that a run passed: their ticks in the run, and in the practice of its own order. */
export function shortRowTicks(practice: Readonly<Record<string, number>>, passes: readonly { row: string; ticks: number }[]): { live: number; planned: number } {
    const short = passes.filter(p => practice[p.row] !== undefined && practice[p.row]! < LONG_ROW_TICKS);
    return { live: short.reduce((n, p) => n + p.ticks, 0), planned: short.reduce((n, p) => n + practice[p.row]!, 0) };
}

/**
 * The practice ticks of short rows after which the pace of a run itself counts as much as the pace that it starts with.
 * The first rows tell little: `start` takes 3 ticks in practice and 6 live, which is no sign that a quest takes double.
 */
const PACE_TICKS = 20_000;

/**
 * The ticks to expect of each row in the order of one account: its practice ticks, and for a short row times the pace of
 * this run against practice. The pace starts at `usual`, that of our finished runs against their own practice, and the
 * short rows that the run passed move it. The row ticks of the other runs do not tell this. They play the same row
 * at another place: Herblore takes them 22,000 ticks or more before Slayer and 5 ticks after it, because the Slayer kills
 * drop the herbs, and a quest that moves to another row takes its ticks along.
 */
export function ownOrderTicks(practice: Readonly<Record<string, number>>, passes: readonly { row: string; ticks: number }[], usual = 1): Map<string, number> {
    const { live, planned } = shortRowTicks(practice, passes), pace = (live + PACE_TICKS * usual) / (planned + PACE_TICKS);
    return new Map(Object.entries(practice).map(([row, ticks]) => [row, ticks < LONG_ROW_TICKS ? Math.round(ticks * pace) : ticks]));
}

/** Why the forecast of a run with its own order is not from practice, in plain words. Null when the practice run has the rows of the order. */
export function practiceFault(account: string, order: readonly string[], practice: PracticeTicks[string]): string | null {
    if (!practice) return `${account} plays its own order, and no practice run of it is stored. Its forecast takes the ticks of our last three runs, which play the rows at other places (tools/ironman-calibrate.ts --practice stores a run).`;
    const rows = Object.keys(practice.ticks).filter(row => row !== 'start');
    const only = (a: readonly string[], b: readonly string[]) => a.filter(row => !b.includes(row)).join(', ') || 'none';
    const missing = only(order, rows), extra = only(rows, order);
    return missing === 'none' && extra === 'none' ? null
        : `The practice run ${practice.run} of ${account} has other rows than its order (not in practice: ${missing}; not in the order: ${extra}), so the forecast of those rows is not from practice.`;
}

/** The rows with the boards that each one closes: a board moves from the plan's row to the row that closed it in practice, while that row is still to play. */
export function withPracticeRows<T extends { readonly id: string; readonly boards: readonly string[] }>(order: readonly T[], closes: Readonly<Record<string, string>>, passed: ReadonlySet<string>): (T & { boards: string[] })[] {
    const moved = Object.entries(closes).filter(([, row]) => !passed.has(row) && order.some(r => r.id === row));
    return order.map(r => ({ ...r, boards: [...r.boards.filter(b => !moved.some(([board]) => board === b)), ...moved.filter(([, row]) => row === r.id).map(([board]) => board)] }));
}

/**
 * The rows left in the order that the runner plays them while no other player holds a site: a row that waits for a later
 * place (contested-defer.ts HOLD_ROWS) lets the next row go first until its place comes.
 */
export function orderOfPlay<T extends { readonly id: string }>(left: readonly T[]): T[] {
    const rows = [...left], out: T[] = [];
    while (rows.length) {
        const ids = rows.map(r => r.id), target = deferTarget(ids, 0, hardNeedsMet);
        out.push(...rows.splice(holdsRow(ids, 0, target) ? target : 0, 1));
    }
    return out;
}

/** The usual ticks of each row: the middle one of its last three passes. A row that passed at once took none. */
export function usualTicks(passes: readonly Pick<RowPass, 'row' | 'ticks' | 'at'>[]): Map<string, number> {
    const byRow = Map.groupBy(passes, p => p.row);
    return new Map([...byRow].map(([row, list]) => {
        const last = list.toSorted((a, b) => b.at - a.at).slice(0, USUAL_PASSES).map(p => p.ticks).sort((a, b) => a - b);
        return [row, last[Math.floor(last.length / 2)]!];
    }));
}

/** The earlier one first. A time that is not known is Infinity. */
const inTime = (a: { at: number }, b: { at: number }): number => a.at < b.at ? -1 : Number(a.at > b.at);

/** The files of one run: its joined stage logs, its passed rows, and its passes in the order that it played them. */
interface RunFiles { log: JoinedLogs; rows: Map<string, PassedRow>; passes: RowPass[] }

function readRunFiles(liveDir: string, account: string, times: ReadonlyMap<string, number>): RunFiles {
    const log = accountLogs(liveDir, account), rows = passedRows(liveDir, account);
    return { log, rows, passes: runPasses(account, log, rows, times) };
}

/** A row starts at once after the row before it. The runner is offline, or an attempt has no log, when the row starts later than this. */
const ROW_GAP_MS = 5 * 60_000;
const lower = (counts: Record<string, number>) => Object.fromEntries(Object.entries(counts).map(([name, n]) => [name.toLowerCase(), n]));
/** Only the two blocks that use stock need to read the item names of a receipt. */
function stock(items: Receipt['items']) {
    if (!items || typeof items !== 'object' || Array.isArray(items) || !Object.values(items).every(n => Number.isSafeInteger(n) && n >= 0)) return;
    return lower(items);
}

/** What a row gave: the difference of the receipts after and before it. */
function workOf(row: string, before: Receipt | null, after: Receipt | null): RowWork | null {
    if (!before || !after) return null;
    const xp: Record<string, number> = {};
    for (const [skill, now] of Object.entries(after.skills)) {
        const got = Math.min(now, XP_99) - Math.min(before.skills[skill] ?? 0, XP_99);
        if (got > 0) xp[skill] = got;
    }
    const work: RowWork = { qp: after.qp - before.qp, xp };
    const items = row === 'mine-zoo-iron' ? stock(after.items) : row === 'legends-quest' ? stock(before.items) : undefined;
    if (row === 'mine-zoo-iron' && items) {
        const axe = ['rune axe', 'adamant axe', 'mithril axe', 'black axe', 'steel axe', 'iron axe', 'bronze axe'].find(name => (items[name] ?? 0) > 0);
        work.supplies = { iron: items['iron ore'] ?? 0, axe };
    }
    if (row === 'legends-quest' && items && before.skills.prayer !== undefined) {
        const reserve = Array.isArray(before.quests) && before.quests.some(q => typeof q === 'string' && q.toLowerCase() === 'watch tower') ? 0 : 1;
        const owned = Math.max(0, (items['dragon bones'] ?? 0) - reserve);
        const target = prayerBonesTarget({ prayerXp: before.skills.prayer, pendingXp: QUEST_PRAYER_XP['Legends Quest']!, bigBones: items['big bones'] ?? 0 });
        work.supplies = { dragonBonesShort: Math.max(0, target - owned) };
    }
    return work;
}
/** The number of boards that are open once `closed` are complete. Overall closes with the last skill. */
const openBoards = (closed: ReadonlySet<string>): number => BOARD_COUNT - closed.size - Number([...SKILLS].every(skill => closed.has(skill)));
/** The number of boards that were open when an account played `row`: no row that passed before it had closed them. */
export function openBoardsAt(liveDir: string, account: string, row: string): number {
    const passed = [...passedRows(liveDir, account)], at = passed.find(([id]) => id === row)?.[1].at ?? Infinity;
    return openBoards(new Set(closedBoards([], new Map(passed.filter(([id, p]) => id !== row && p.at <= at))).keys()));
}

/**
 * The passes of one run, in the order played. A pass counts each attempt under each stage id of its row. It is clean when
 * no tick of it can be missing: its log starts with the row, each session has its end, and the hiscores confirm the clock.
 */
function runPasses(account: string, log: JoinedLogs, rows: ReadonlyMap<string, PassedRow>, times: ReadonlyMap<string, number>): RowPass[] {
    const played = [...rows].map(([row, pass]) => ({ row, ...pass })).sort(inTime);
    const stages = Map.groupBy(log.stages, ([id]) => rowOf(id)), closes = Map.groupBy(closedBoards([], rows), ([, stage]) => stage);
    const boardsOf = (stage: string) => (closes.get(stage) ?? []).map(([board]) => board);
    const confirmed = confirmedRows(played.map(p => ({ end: log.stages.get(p.stage)?.end ?? NaN, times: boardsOf(p.stage).filter(b => SKILLS.has(b)).flatMap(b => times.get(b) ?? []) })));
    const closed = new Set<string>();
    return played.flatMap(({ row, stage, at, state }, i) => {
        const open = openBoards(closed), before = played[i - 1], parts = (stages.get(row) ?? []).map(([, s]) => s).sort((a, b) => a.from - b.from);
        for (const board of boardsOf(stage)) closed.add(board);
        const first = parts[0];
        // A row with no log here has no ticks to show.
        if (!first) return [];
        const hunts = parts.flatMap(s => s.hunts), whole = first.from > 0 && (!before || first.from <= before.at + ROW_GAP_MS || first.fresh);
        return [{
            account, row, at, open, ticks: boardTicks(parts), clean: whole && confirmed[i]! && parts.every(s => s.sure),
            work: workOf(row, before ? before.state : { qp: 0, skills: {} }, state), ...hunts.length ? { hunts } : {},
        }];
    });
}

/** The clock of a run, the board ticks of its current row, and the clock at the end of each stage. `closed` has the stage that closed each board. */
function readClock(log: JoinedLogs, row: string | undefined, status: Session | null, closed: ReadonlyMap<string, string>, seen: Observed): { clock: number; stageTicks: number; endOf: (stage: string) => number | undefined } {
    // After a new login the status file still holds the session before it for a moment.
    const session = status && status.started >= log.loginAt ? status : null;
    // The status file is newer than the last tick line.
    const unlogged = session && log.last !== undefined ? Math.max(0, session.tick - log.last) : 0;
    const logged = log.clock + unlogged;
    // A session that breaks off has no total, so the logs can miss ticks but never add one. A hiscore time shows them:
    // a complete board has a time no later than the end of the row that completed it, and the newest time is no later
    // than the snapshot.
    const missed = missedTicks([...closed].flatMap(([board, by]) => {
        const time = seen.complete.get(board), stage = log.stages.get(by);
        return time === undefined || !stage ? [] : [{ time, end: stage.end, ticks: stage.ticks }];
    }));
    if (seen.newest > 0 && seen.at > 0) {
        const since = session ? Math.max(0, Math.min(session.tick, (session.at - seen.at) / TICK_MS)) : 0;
        missed.push(seen.newest - Math.min(logged - since, loggedAt(log.starts, seen.at, logged)));
    }
    const ahead = Math.round(Math.max(0, ...missed));
    return {
        clock: logged + ahead,
        stageTicks: boardTicks([...log.stages].flatMap(([id, s]) => rowOf(id) === row ? [s] : [])) + unlogged,
        endOf: id => { const end = log.stages.get(id)?.end; return end === undefined ? undefined : end + ahead; },
    };
}

/** What a receipt shows: the Quest Points, and the XP of each skill by its board id. */
type Receipt = Pick<StageState, 'qp' | 'skills' | 'items' | 'quests'>;
/** A passed plan row: its stage id, the time at which it passed, and its receipt. The receipt is null when the state file holds none. */
export interface PassedRow { stage: string; at: number; state: Receipt | null }

/**
 * The stage that closed each board. The receipts say it: the first one that shows the skill at 99, or all Quest Points.
 * The plan can name another row, because it guesses the XP: it gives Herblore to herb-druids, and Legends' Quest closes
 * it. A row after the newest receipt takes the word of the plan, and Quest Points then need every quest row.
 */
export function closedBoards(order: readonly PlannedRow[], passed: ReadonlyMap<string, PassedRow>): Map<string, string> {
    const out = new Map<string, string>(), close = (board: string, stage: string) => { if (!out.has(board)) out.set(board, stage); };
    let receiptAt = -Infinity;
    for (const { stage, at, state } of [...passed.values()].sort(inTime)) {
        if (!state) continue;
        receiptAt = at;
        if (state.qp >= LIVE_MAX_QP) close(QUESTS, stage);
        for (const [skill, xp] of Object.entries(state.skills)) if (xp >= XP_99) close(skill, stage);
    }
    const questsLeft = order.some(row => row.quests && !passed.has(row.id));
    for (const row of order) {
        const pass = passed.get(row.id);
        if (pass && pass.at > receiptAt) for (const board of row.boards) if (board !== QUESTS || !questsLeft) close(board, pass.stage);
    }
    return out;
}

/** The rows of the account's own order, each with the boards it completes and its expected ticks, else the ticks of the plan. */
function plannedRows(account: string, expected: ReadonlyMap<string, number>): PlannedRow[] {
    return accountPlanSchedule(account).order.map(r => ({
        id: r.id, label: r.label, ticks: expected.get(r.id) ?? r.end - r.start, quests: r.qpGained > 0,
        boards: [...r.skillsCompletedHere, ...(r.completedQpHere ? ['questpoints'] : [])],
    }));
}

/** A JSON file that holds an object. The error names the file, without its folder. */
function readJson(file: string): object {
    const text = readFileSync(file, 'utf8');
    let value: unknown;
    try { value = JSON.parse(text); } catch (e) { throw Error(`${basename(file)} is not valid JSON: ${(e as Error).message}`); }
    if (typeof value !== 'object' || value === null) throw Error(`${basename(file)} holds no object`);
    return value;
}

function readSnapshot(main: string, faults: string[]): IronSnapshot | null {
    const file = join(main, '.practice', 'live', 'specialist-launch', IRONMAN_HISCORES_FILE);
    if (!existsSync(file)) return null;
    try {
        const snapshot = readJson(file) as Partial<IronSnapshot>;
        if (!Array.isArray(snapshot.boards) || !snapshot.boards.every(b => Array.isArray(b?.rows))) throw Error(`${basename(file)} holds no boards`);
        // The race reads only the board rows. Older snapshots can lack the all-player rows and history.
        const validTime = (r: { level: number; ticks: number }) =>
            Number.isSafeInteger(r?.level) && r.level >= 0 && Number.isSafeInteger(r.ticks) && r.ticks >= 0;
        if (!snapshot.boards.every(b => Number.isSafeInteger(b.category) &&
            b.rows.every(r => typeof r?.name === 'string' && validTime(r))) ||
            (snapshot.others != null && (!Array.isArray(snapshot.others) || !snapshot.others.every(o =>
                typeof o?.name === 'string' && Array.isArray(o.boards) &&
                o.boards.every(b => Number.isSafeInteger(b?.category) && validTime(b)))))) {
            throw Error(`${basename(file)} has an invalid board row`);
        }
        return snapshot as IronSnapshot;
    } catch (e) {
        faults.push(`No hiscore times: ${(e as Error).message}. Finished runs show as offline until the next hiscore read.`);
        return null;
    }
}

/** The passed plan rows of an account by row id. */
function passedRows(liveDir: string, account: string): Map<string, PassedRow> {
    const out = new Map<string, PassedRow>();
    for (const f of existsSync(liveDir) ? readdirSync(liveDir) : []) {
        if (!f.startsWith(`state-${account}-`) || !f.endsWith('.json')) continue;
        const stages = (readJson(join(liveDir, f)) as { stages?: Record<string, { status?: string; finishedAt?: string; receipt?: { state?: Partial<Receipt> | null } | null } | null> }).stages ?? {};
        for (const [id, s] of Object.entries(stages)) if (s?.status === 'passed') {
            const state = s.receipt?.state;
            out.set(rowOf(id), { stage: id, at: Date.parse(s.finishedAt ?? '') || Infinity, state: state?.skills ? {
                qp: state.qp ?? 0, skills: lower(state.skills), items: state.items, quests: state.quests,
            } : null });
        }
    }
    return out;
}

const DEFERRED = '[live-runner] ROW_DEFERRED ';
/**
 * The rows that wait because other players hold their place, in words. The runner writes a ROW_DEFERRED line at each stage
 * edge where a row waits, so only the last one counts, and only while that row has not started. A row that waits for a
 * later place in the order (`hold`) does not wait for a player.
 */
function waitingRows(main: string, account: string, order: readonly PlannedRow[], started: (row: string) => boolean): string[] {
    const file = join(main, '.practice', 'swarm-logs', `${account}.log`);
    const log = existsSync(file) ? readFileSync(file) : Buffer.alloc(0), at = log.lastIndexOf(DEFERRED);
    if (at < 0) return [];
    const end = log.indexOf('\n', at);
    let line: { stage?: string; site?: string; crowded?: boolean; lostRace?: boolean };
    try { line = JSON.parse(log.toString('utf8', at + DEFERRED.length, end < 0 ? log.length : end)); } catch { return []; /* the line is not complete yet */ }
    const row = order.find(r => r.id === rowOf(line.stage ?? ''));
    if (!row || started(row.id) || !line.crowded && !line.lostRace) return [];
    return [`${rowTitle(row.id, row.label)} waits: other players hold ${line.site === 'heroes-runite' ? 'the rocks' : 'its place'}.`];
}

/** What a run waits for at each contested place. */
const SITE_WANTS: Readonly<Record<ResourceSite, string>> = {
    'heroes-runite': 'runite ore', 'shilo-gems': 'the gem rocks of Shilo Village', 'yanille-druids': 'the chaos druids at Yanille',
    'taverley-druids': 'the chaos druids at Taverley', 'ardougne-druids': 'the chaos druids at Ardougne',
    'blue-dragons': 'room at the blue dragons of Taverley Dungeon', 'wild-course': 'an empty Wilderness Agility course', 'wild-laps': 'an empty Wilderness Agility course', 'bone-yard': 'an empty Wilderness bone yard',
};
/** Why a logged-out run is no fault: its stage rests until a contested place is ready again (contested-defer.ts SiteWait). */
function restingStage(main: string, account: string, stage: string | undefined, now: number): string[] {
    const wait = stage ? readSiteWait(account, stage, liveRoot(main)) : null;
    if (!wait || wait.untilMs <= now) return [];
    return [`Logged out on purpose until ${new Date(wait.untilMs).toISOString().slice(11, 16)} UTC. It waits for ${SITE_WANTS[parseSiteToken(wait.result)!]}, and the clock stands.`];
}

/** The skills that make XP at a steady rate in their row, so the XP left tells the ticks left. Other rows gather first and train last. */
const STEADY_SKILLS = new Set(['slayer']);
/** The share of the XP of a row that its live status still lacks, or undefined for a row with quests, more skills or no steady rate. */
export function xpLeftOf(row: { qpGained: number; skillsCompletedHere: readonly string[] } | undefined, start: Readonly<Record<string, number>> | undefined, live: readonly { name: string; xp: number }[]): number | undefined {
    const [skill, ...more] = row?.skillsCompletedHere ?? [];
    if (!row || !skill || more.length || row.qpGained > 0 || !STEADY_SKILLS.has(skill)) return undefined;
    const now = live.find(s => s.name.toLowerCase() === skill)?.xp, total = XP_99 - (start?.[skill] ?? 0);
    return now === undefined || total <= 0 ? undefined : Math.min(1, Math.max(0, XP_99 - now) / total);
}

/** The parts of a status file (packages/core/src/status.ts) that the race reads. */
interface Status { tick?: number; at?: number; started?: number; skills?: { name: string; xp: number }[]; inventory?: { id: number; count: number }[]; progressionCrowding?: number }
function readStatus(main: string, account: string): Status {
    try { return JSON.parse(readFileSync(join(main, '.practice', 'live', 'status', `${account}.json`), 'utf8')) as Status; } catch { return {}; }
}
const sessionOf = (s: Status): Session | null => s.tick! > 0 && s.at! > s.started! ? { started: s.started!, tick: s.tick!, at: s.at! } : null;

type Paces = Readonly<Record<string, { xp: number; kill: number; way: number }>>;
/** The measured pace of each Slayer task. The worker takes 0.2 s to load, so only a run on a Slayer row loads it. */
const taskPaces = (): Paces => (require('../packages/workers/src/combat/slayer-training') as typeof import('../packages/workers/src/combat/slayer-training')).TASK_PACE;
/** The usual ticks of a task: the way to the master and to the camp, and its kills. */
const usualTask = (paces: Paces, task: string, kills: number): number | null => Object.hasOwn(paces, task) ? Math.round(paces[task]!.way + kills * paces[task]!.kill) : null;
/** The counted ticks of the last log of a row, when `ticks` is the time of the whole row: its earlier logs and the relogs of the last one do not count. */
export function lastLogTicks(parts: Parameters<typeof boardTicks>[0], ticks: number): number {
    const last = parts.at(-1);
    return Math.max(0, ticks - boardTicks(parts) + (last?.ticks ?? 0));
}
/**
 * The Slayer task that runs and the one before it, each against its usual ticks. `ticks` are the counted ticks of its log now, and
 * `xp` is the live Slayer XP. The XP since the start of the task tells the kills: the log has a line only at the end of the task.
 */
export function taskPace(slayer: SlayerCount, ticks: number, xp: number | undefined, paces: Paces): { task: RightNow['task']; last: TaskPace | null } {
    const { open, done } = slayer, last = done.at(-1), each = open && Object.hasOwn(paces, open.task) ? paces[open.task]!.xp : 0;
    const kills = open && open.xp !== null && xp !== undefined && each ? Math.max(0, Math.round((xp - open.xp) / each)) : null;
    return {
        task: open && { name: open.task, ticks: Math.max(0, ticks - open.from), usual: usualTask(paces, open.task, open.left), left: kills === null ? null : Math.max(0, open.left - kills), of: open.left },
        last: last ? { name: last.task, ticks: last.ticks, usual: usualTask(paces, last.task, last.kills) } : null,
    };
}
/** The own rate of a row from its finished tasks. `total` is the XP that the row makes. */
export const ownRate = (slayer: SlayerCount, total: number): OwnRate =>
    ({ share: Math.min(1, slayer.done.reduce((n, t) => n + t.xp, 0) / total), ticks: slayer.done.reduce((n, t) => n + t.ticks, 0) });

const stateOf = (r: IronmanRow) => r.online ? 'playing' as const : r.hold ? 'held' as const : 'offline' as const;

/** Every run with a live runner job: the runs in play first, then the finished runs, best score first. */
export function readRace(main: string, now: number): Race {
    const faults: string[] = [];
    const snapshot = readSnapshot(main, faults);
    let rows: IronmanRow[] = [];
    try { rows = readIronmanRows(main, null, now, null); } catch (e) { faults.push(`No run is shown: the jobs in swarm.json cannot be read (${(e as Error).message}).`); }
    const finished = rows.flatMap(r => finishedRun(snapshot, r.account) ?? []).sort((a, b) => a.score - b.score);
    const best = bestRun(finished);
    const takenAt = snapshot ? Date.parse(snapshot.takenAt) : NaN;
    const done = new Set(finished.map(f => f.account));
    const liveDir = join(main, '.practice', 'ironman-live-run');
    // A run whose files cannot be read gives no pass. If it is in play, readRun names the fault.
    const readFiles = (account: string): RunFiles | Error => { try { return readRunFiles(liveDir, account, completeBoards(snapshot, account)); } catch (e) { return e as Error; } };
    const files = new Map(rows.map(r => [r.account, readFiles(r.account)]));
    const passesOf = (account: string): RowPass[] => { const f = files.get(account); return !f || f instanceof Error ? [] : f.passes; };
    const usual = usualTicks(rows.flatMap(r => passesOf(r.account)));
    // The plan is that of the runs in play. With none in play it is that of any run.
    const inPlay = rows.filter(r => !done.has(r.account));
    const labels = new Map((inPlay.length ? inPlay : rows.slice(0, 1)).flatMap(r => accountPlanSchedule(r.account).order.map(row => [row.id, row.label] as const)));
    const blocks = rows.flatMap(r => blockPasses(passesOf(r.account)));
    const gold = goldPasses([...labels.keys()], blocks);
    const peers = Map.groupBy(blocks.filter(p => p.clean && p.ticks > 0 && gold.has(p.row)).sort((a, b) => a.ticks - b.ticks), p => p.row);
    const practice = readJson(PRACTICE_TICKS_FILE) as PracticeTicks, practiceCloses = readJson(PRACTICE_CLOSES_FILE) as PracticeCloses;
    const paces = [...done].flatMap(account => practice[account] ? [shortRowTicks(practice[account]!.ticks, passesOf(account))] : []);
    const sum = (of: 'live' | 'planned') => paces.reduce((n, p) => n + p[of], 0), usualPace = sum('live') > 0 && sum('planned') > 0 ? sum('live') / sum('planned') : 1;
    const readRun = (r: IronmanRow) => {
        const file = files.get(r.account)!;
        if (file instanceof Error) throw file;
        const me = r.account.toLowerCase();
        const seen: Observed = {
            complete: new Map([...completeBoards(snapshot, r.account)].filter(([board]) => SKILLS.has(board))),
            newest: Math.max(0, ...(snapshot?.boards ?? []).flatMap(b => b.rows.filter(x => x.name === me).map(x => x.ticks))), at: takenAt,
        };
        const status = readStatus(main, r.account), session = sessionOf(status), skills = Array.isArray(status.skills) ? status.skills : [];
        const current = r.stage && r.stage.status !== 'passed' ? rowOf(r.stage.stage) : undefined;
        // A practice run has the name of the account or of the order that the account plays.
        const practiceName = practice[r.account] ? r.account : ironmanOrderName(r.account);
        const own = practice[practiceName], ownOrder = loadIronmanAccountOrder(r.account);
        const expected = own ? new Map([...usual, ...ownOrderTicks(own.ticks, file.passes, usualPace)]) : usual;
        const planned = plannedRows(r.account, expected), passed = new Set(file.rows.keys());
        const closed = closedBoards(planned, file.rows);
        const { clock, stageTicks, endOf } = readClock(file.log, current, session, closed, seen);
        // The rows to play come last, in the order of play. The place of a passed row changes no number.
        const started = (row: string) => passed.has(row) || row === current;
        const order = withPracticeRows([...planned.filter(row => started(row.id)), ...orderOfPlay(planned.filter(row => !started(row.id)))], practiceCloses[practiceName]?.closes ?? {}, passed);
        const fault = ownOrder?.some(row => !passed.has(row)) ? practiceFault(r.account, ownOrder, own) : null;
        if (fault) faults.push(fault);
        const row = accountPlanSchedule(r.account).order.find(x => x.id === current), receipt = [...file.rows.values()].sort(inTime).at(-1)?.state ?? null;
        const hunts = [...file.log.stages].flatMap(([id, s]) => row && rowOf(id) === row.id ? s.hunts : []);
        const running: RowPass[] = row ? [{
            account: r.account, row: row.id, ticks: stageTicks, at: now, open: openBoards(new Set(closed.keys())), clean: false, running: true,
            work: { qp: row.qpGained, xp: Object.fromEntries(row.skillsCompletedHere.map(skill => [skill, Math.max(0, XP_99 - (receipt?.skills[skill] ?? 0))])) },
            ...hunts.length ? { hunts } : {},
        }] : [];
        const xpLeft = xpLeftOf(row, receipt?.skills, skills);
        const parts = [...file.log.stages].flatMap(([id, s]) => rowOf(id) === current ? [s] : []).sort((a, b) => a.from - b.from), slayer = parts.at(-1)?.slayer;
        const steady = xpLeft !== undefined && slayer ? slayer : null, tasks = steady ? taskPace(steady, lastLogTicks(parts, stageTicks), skills.find(s => s.name === 'Slayer')?.xp, taskPaces()) : { task: null, last: null };
        const pack = Array.isArray(status.inventory) ? status.inventory : [];
        const right: RightNow | null = r.online && session ? { ...tasks, others: status.progressionCrowding ?? 0, food: pack.reduce((n, i) => n + (allFoodIds().has(i?.id) ? i.count : 0), 0) } : null;
        return raceRun({
            account: r.account, state: stateOf(r), note: r.hold, clock, order, passed,
            settled: Object.fromEntries([...closed].map(([board, stage]) => [board, endOf(stage) ?? clock])),
            current: current ? { row: current, ticks: stageTicks, idlePct: r.tail?.idlePct ?? null, tries: failedTries(parts.flatMap(s => s.tries)), now: right, ...xpLeft === undefined ? {} : { xpLeft }, ...steady ? { own: ownRate(steady, XP_99 - (receipt?.skills.slayer ?? 0)) } : {} } : null,
            source: own ? `practice run ${own.run}` : usual.size ? 'our last three runs' : 'the plan',
            waiting: [...r.online || r.hold ? [] : restingStage(main, r.account, r.stage?.stage, now), ...waitingRows(main, r.account, planned, started)],
            lost: lostRows(blockPasses([...file.passes.filter(p => p.row !== current), ...running]), gold, labels, peers),
        }, snapshot, best);
    };
    // A damaged file of one run hides that run only, and the page says so: a clock with rows missing would be false.
    const runs = inPlay.flatMap(r => {
        try { return [readRun(r)]; } catch (e) { faults.push(`${r.account} is not shown: ${(e as Error).message}.`); return []; }
    });
    runs.sort((a, b) => Number(b.state === 'playing') - Number(a.state === 'playing') || b.clock - a.clock);
    return {
        at: now, snapshotAt: Number.isFinite(takenAt) ? takenAt : null, target: overallTarget(snapshot), second: overallTarget(snapshot, 2), best, gold: goldSplits(gold),
        finished: finished.map(f => ({ ...f, lost: lostRows(blockPasses(passesOf(f.account)), gold, labels, peers) })), runs, faults,
    };
}
