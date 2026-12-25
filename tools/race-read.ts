// The live Iron Man runs as speedrun splits: one clock for each run and the 22 boards against our best finished run.
// It reads files of the main checkout and makes no request: swarm.json, the runner state, the stage logs, the status
// files, and the Iron Man hiscore snapshot that the swarm refreshes. tools/race.ts and tools/now.ts print the result and
// the dashboard's Race panel draws it. The file lies in tools/, which no worker release holds: an edit restarts no run.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { boardIdOf, IRONMAN_HISCORES_FILE, ironmanBoards, LIVE_MAX_QP, QP_CATEGORY, type IronSnapshot } from '../packages/planner/src/ironman-hiscores';
import { loadIronmanAccountOrder } from '../packages/planner/src/ironman-schedule';
import { bestRun, finishedRun, overallTarget, raceRun, rowTitle, type PlannedRow, type Race } from '../packages/planner/src/race-splits';
import { deferTarget, hardNeedsMet, holdsRow } from '../scripts/ironman-live-run/contested-defer';
import { accountPlanSchedule } from '../scripts/ironman-live-run/plan-stages';
import { stageLogDir } from '../scripts/ironman-live-run/stage-logs';
import { XP_99 } from '../scripts/ironman-live-run/stage-receipt';
import { countFile, readIronmanRows, type IronmanRow, type LogCount } from './live-rows';

const RELOG_TICKS = 6;
const DEFAULT_TICK_MS = 400;
/** The passes of a row, newest first, that set its usual ticks. */
const USUAL_PASSES = 3;
/** A row that ran in more than one attempt starts earlier than its end less its ticks, by about this much. */
const ROW_START_SLACK = 1_000;
const SKILLS = new Set(ironmanBoards().map(b => b.board.toLowerCase()).filter(b => b !== 'overall' && b !== 'quest points'));
const QUESTS = boardIdOf(QP_CATEGORY)!;
/** A row of this many practice ticks or more is one long grind. Its ticks come from its own XP rate, so the pace of the short rows does not tell them. */
const LONG_ROW_TICKS = 10_000;

/** The last session of a status file: its start, its tick, the time of that tick, and the measured length of a tick. */
interface Session { started: number; tick: number; at: number; tickMs: number }
/** A stage in the joined logs: its ticks, its relogs, and the board clock at its last tick line. */
interface StageCount { ticks: number; relogs: number; end: number }
/** The ticks that a stage adds to each open board. */
const boardTicks = (s: StageCount | undefined): number => s ? s.ticks + RELOG_TICKS * s.relogs : 0;

/** The logs of one account as one clock. `starts` has the clock at the start of each stage attempt, `loginAt` the attempt of the last login. */
interface JoinedLogs { clock: number; last: number | undefined; loginAt: number; starts: { at: number; clock: number }[]; stages: Map<string, StageCount> }

/**
 * Joins the stage logs of one account in time order. A stage that takes over the session of the stage before it goes on
 * from that stage's last tick, so the ticks between the two logs count too. `last` is the newest session tick.
 */
export function joinLogs(logs: readonly { stage: string; count: LogCount }[]): JoinedLogs {
    const spans = logs.flatMap(l => l.count.spans.map(s => ({ ...s, stage: l.stage }))).sort((a, b) => a.at - b.at);
    const stages = new Map<string, StageCount>();
    const starts: JoinedLogs['starts'] = [];
    let ticks = 0, logins = 0, loginAt = 0, last: number | undefined, closed = false;
    const clock = () => ticks + RELOG_TICKS * Math.max(0, logins - 1);
    for (const s of spans) {
        if (s.at !== starts.at(-1)?.at) starts.push({ at: s.at, clock: clock() });
        // A login line proves a new session only after the end of the session before it: a helper logs in too. A tick
        // that falls always proves one.
        const login: boolean = last === undefined ? s.login : closed && s.login || s.first !== undefined && s.first < last;
        let stage = stages.get(s.stage);
        if (!stage) stages.set(s.stage, stage = { ticks: 0, relogs: 0, end: 0 });
        if (login) {
            stage.relogs += (logins ? 1 : 0) + (s.relogs ?? 0);
            logins += 1 + (s.relogs ?? 0);
            last = 0; loginAt = s.at; closed = false;
        }
        if (s.first !== undefined) {
            const add = s.last - (last ?? s.first);
            ticks += add;
            stage.ticks += add;
            last = s.last;
            closed = s.closed;
        }
        stage.end = clock();
    }
    return { clock: clock(), last, loginAt, starts, stages };
}

/**
 * The most that the logged clock can show at time `at`. A stage attempt adds at most one tick for each tick length after
 * its start, and at most the ticks up to the next attempt.
 */
export function loggedAt(starts: JoinedLogs['starts'], at: number, tickMs: number, now: number): number {
    const i = starts.findLastIndex(s => s.at <= at);
    return i < 0 ? 0 : Math.min(starts[i + 1]?.clock ?? now, starts[i]!.clock + (at - starts[i]!.at) / tickMs);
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

/** What the hiscores say of one account: the times of its complete skill boards, its newest time, and when they were read. */
interface Observed { complete: ReadonlyMap<string, number>; newest: number; at: number }

/** The stage logs of a folder in plan order: a folder can list its files in any order, and a log can have no start time. */
export const stageLogNames = (names: readonly string[]): string[] =>
    names.filter(f => /^plan-\d+-.*\.log$/.test(f) && !f.endsWith('.partner-prestage.log')).sort();

function accountLogs(liveDir: string, account: string): JoinedLogs {
    const dir = stageLogDir(liveDir, account);
    let files: string[] = [];
    try { files = stageLogNames(readdirSync(dir)); } catch { /* no log yet */ }
    return joinLogs(files.map(f => ({ stage: f.slice(0, -'.log'.length), count: countFile(join(dir, f)) })));
}

/**
 * The practice run of one account's own order (tools/ironman-calibrate.ts --practice): the ticks of each row, and the row
 * that closed each board. The ticks lie in scripts/, where a worker release holds them. The closing rows lie in tools/.
 */
export const PRACTICE_TICKS_FILE = join(import.meta.dir, '..', 'scripts', 'ironman-live-run', 'practice-ticks.json');
export const PRACTICE_CLOSES_FILE = join(import.meta.dir, 'ironman-practice-closes.json');
export type PracticeTicks = Readonly<Record<string, { run: string; ticks: Readonly<Record<string, number>> } | undefined>>;
export type PracticeCloses = Readonly<Record<string, { run: string; closes: Readonly<Record<string, string>> } | undefined>>;

/**
 * The ticks to expect of each row in the order of one account: its practice ticks, and for a short row times the pace of
 * this run against practice over the short rows that it passed. The other runs do not tell this. They play the same row
 * at another place: Herblore takes them 22,000 ticks or more before Slayer and 5 ticks after it, because the Slayer kills
 * drop the herbs, and a quest that moves to another row takes its ticks along.
 */
export function ownOrderTicks(practice: Readonly<Record<string, number>>, passes: readonly { row: string; ticks: number }[]): Map<string, number> {
    const short = passes.filter(p => practice[p.row] !== undefined && practice[p.row]! < LONG_ROW_TICKS);
    const live = short.reduce((n, p) => n + p.ticks, 0), planned = short.reduce((n, p) => n + practice[p.row]!, 0);
    const pace = live > 0 && planned > 0 ? live / planned : 1;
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

/** One pass of a row by one of our runs: the board ticks it took (6 for each relog in it), and when it passed. */
export interface RowPass { row: string; ticks: number; at: number }

/** The usual ticks of each row: the middle one of its last three passes. A row that passed at once took none. */
export function usualTicks(passes: readonly RowPass[]): Map<string, number> {
    const byRow = Map.groupBy(passes, p => p.row);
    return new Map([...byRow].map(([row, list]) => {
        const last = list.toSorted((a, b) => b.at - a.at).slice(0, USUAL_PASSES).map(p => p.ticks).sort((a, b) => a - b);
        return [row, last[Math.floor(last.length / 2)]!];
    }));
}

function rowPasses(liveDir: string, account: string): RowPass[] {
    const log = accountLogs(liveDir, account);
    return [...passedRows(liveDir, account)].map(([row, p]) => ({ row, ticks: boardTicks(log.stages.get(p.stage)), at: p.at }));
}

/** The clock of a run, the board ticks of its stage, and the clock at the end of each stage. `closed` has the stage that closed each board. */
function readClock(liveDir: string, account: string, stage: string | null, status: Session | null, closed: ReadonlyMap<string, string>, seen: Observed): { clock: number; stageTicks: number; endOf: (stage: string) => number | undefined } {
    const log = accountLogs(liveDir, account);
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
        const tickMs = status?.tickMs ?? DEFAULT_TICK_MS;
        const since = session ? Math.max(0, Math.min(session.tick, (session.at - seen.at) / tickMs)) : 0;
        missed.push(seen.newest - Math.min(logged - since, loggedAt(log.starts, seen.at, tickMs, logged)));
    }
    const ahead = Math.round(Math.max(0, ...missed));
    return {
        clock: logged + ahead,
        stageTicks: boardTicks(log.stages.get(stage ?? '')) + unlogged,
        endOf: id => { const end = log.stages.get(id)?.end; return end === undefined ? undefined : end + ahead; },
    };
}

/** What a receipt shows: the Quest Points, and the XP of each skill by its name. */
interface Receipt { qp: number; skills: Readonly<Record<string, number>> }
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
    for (const { stage, at, state } of [...passed.values()].sort((a, b) => a.at < b.at ? -1 : Number(a.at > b.at))) {
        if (!state) continue;
        receiptAt = at;
        if (state.qp >= LIVE_MAX_QP) close(QUESTS, stage);
        for (const [skill, xp] of Object.entries(state.skills)) if (xp >= XP_99) close(skill.toLowerCase(), stage);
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
            out.set(id.replace(/^plan-\d+-/, ''), { stage: id, at: Date.parse(s.finishedAt ?? '') || Infinity, state: state?.skills ? { qp: state.qp ?? 0, skills: state.skills } : null });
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
    const row = order.find(r => r.id === line.stage?.replace(/^plan-\d+-/, ''));
    if (!row || started(row.id) || !line.crowded && !line.lostRace) return [];
    return [`${rowTitle(row.id, row.label)} waits: other players hold ${line.site === 'heroes-runite' ? 'the rocks' : 'its place'}.`];
}

function readSession(main: string, account: string): Session | null {
    try {
        const s = JSON.parse(readFileSync(join(main, '.practice', 'live', 'status', `${account}.json`), 'utf8')) as { tick?: number; at?: number; started?: number };
        return s.tick! > 0 && s.at! > s.started! ? { started: s.started!, tick: s.tick!, at: s.at!, tickMs: (s.at! - s.started!) / s.tick! } : null;
    } catch { return null; }
}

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
    const passesOf = (account: string): RowPass[] => { try { return rowPasses(liveDir, account); } catch { return []; } };
    const passes = new Map(rows.map(r => [r.account, passesOf(r.account)]));
    const usual = usualTicks([...passes.values()].flat());
    const practice = readJson(PRACTICE_TICKS_FILE) as PracticeTicks, practiceCloses = readJson(PRACTICE_CLOSES_FILE) as PracticeCloses;
    const readRun = (r: IronmanRow) => {
        const me = r.account.toLowerCase();
        const times = (snapshot?.boards ?? []).flatMap(b => b.rows.filter(x => x.name === me).map(x => ({ skill: b.board.toLowerCase(), level: x.level, ticks: x.ticks })));
        const seen: Observed = { complete: new Map(times.filter(t => t.level === 99 && SKILLS.has(t.skill)).map(t => [t.skill, t.ticks])), newest: Math.max(0, ...times.map(t => t.ticks)), at: takenAt };
        const session = readSession(main, r.account);
        const running = r.stage && r.stage.status !== 'passed' ? r.stage.stage : null;
        const current = running?.replace(/^plan-\d+-/, '');
        const own = practice[r.account], ownOrder = loadIronmanAccountOrder(r.account);
        const expected = own ? new Map([...usual, ...ownOrderTicks(own.ticks, passes.get(r.account)!)]) : usual;
        const planned = plannedRows(r.account, expected), rowsPassed = passedRows(liveDir, r.account), passed = new Set(rowsPassed.keys());
        const closed = closedBoards(planned, rowsPassed);
        const { clock, stageTicks, endOf } = readClock(liveDir, r.account, running, session, closed, seen);
        // The rows to play come last, in the order of play. The place of a passed row changes no number.
        const started = (row: string) => passed.has(row) || row === current;
        const order = withPracticeRows([...planned.filter(row => started(row.id)), ...orderOfPlay(planned.filter(row => !started(row.id)))], practiceCloses[r.account]?.closes ?? {}, passed);
        const fault = ownOrder?.some(row => !passed.has(row)) ? practiceFault(r.account, ownOrder, own) : null;
        if (fault) faults.push(fault);
        return raceRun({
            account: r.account, state: stateOf(r), note: r.hold, clock, order, passed,
            settled: Object.fromEntries([...closed].map(([board, stage]) => [board, endOf(stage) ?? clock])),
            current: current ? { row: current, ticks: stageTicks, idlePct: r.tail?.idlePct ?? null } : null,
            source: own ? `practice run ${own.run}` : usual.size ? 'our last three runs' : 'the plan',
            waiting: waitingRows(main, r.account, planned, started),
        }, snapshot, best);
    };
    // A damaged file of one run hides that run only, and the page says so: a clock with rows missing would be false.
    const runs = rows.filter(r => !done.has(r.account)).flatMap(r => {
        try { return [readRun(r)]; } catch (e) { faults.push(`${r.account} is not shown: ${(e as Error).message}.`); return []; }
    });
    runs.sort((a, b) => Number(b.state === 'playing') - Number(a.state === 'playing') || b.clock - a.clock);
    return { at: now, snapshotAt: Number.isFinite(takenAt) ? takenAt : null, target: overallTarget(snapshot), best, finished, runs, faults };
}
