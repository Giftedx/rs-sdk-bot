// The live Iron Man runs as speedrun splits: one clock for each run and the 22 boards against our best finished run.
// It reads files of the main checkout and makes no request: swarm.json, the runner state, the stage logs, the status
// files, and the Iron Man hiscore snapshot that the swarm refreshes. tools/race.ts prints the result and the
// dashboard's Race panel draws it. No worker imports this file.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { IRONMAN_HISCORES_FILE, ironmanBoards, type IronSnapshot } from '../../packages/planner/src/ironman-hiscores';
import { bestRun, finishedRun, overallTarget, raceRun, type PlannedRow, type Race } from '../../packages/planner/src/race-splits';
import { countFile, readIronmanRows, type IronmanRow, type LogCount } from './live-rows';
import { accountPlanSchedule } from './plan-stages';
import { stageLogDir } from './stage-logs';

const RELOG_TICKS = 6;
const DEFAULT_TICK_MS = 400;
/** The passes of a row, newest first, that set its usual ticks. */
const USUAL_PASSES = 3;
/** A row that ran in more than one attempt starts earlier than its end less its ticks, by about this much. */
const ROW_START_SLACK = 1_000;
const SKILLS = new Set(ironmanBoards().map(b => b.board.toLowerCase()).filter(b => b !== 'overall' && b !== 'quest points'));

/** The last session of a status file: its start, its tick, the time of that tick, and the measured length of a tick. */
interface Session { started: number; tick: number; at: number; tickMs: number }
/** A stage in the joined logs: its ticks, and the board clock at its last tick line. */
interface StageCount { ticks: number; end: number }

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
        if (login) { logins++; last = 0; loginAt = s.at; closed = false; }
        if (s.first === undefined) continue;
        const add = s.last - (last ?? s.first);
        ticks += add;
        last = s.last;
        closed = s.closed;
        stages.set(s.stage, { ticks: (stages.get(s.stage)?.ticks ?? 0) + add, end: clock() });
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

/** The practice ticks of each row in one account's own order (tools/ironman-calibrate.ts --practice). */
export const PRACTICE_TICKS_FILE = join(import.meta.dir, 'practice-ticks.json');
export type PracticeTicks = Readonly<Record<string, { run: string; ticks: Readonly<Record<string, number>> } | undefined>>;

/**
 * The ticks to expect of each row in the order of one account: its practice ticks, times the pace of this run against
 * practice over the rows that it passed. The other runs do not tell this. They play the same row at another place:
 * Herblore takes them 22,000 ticks or more before Slayer and 5 ticks after it, because the Slayer kills drop the herbs,
 * and a quest that moves to another row takes its ticks along.
 */
export function ownOrderTicks(practice: Readonly<Record<string, number>>, passes: readonly { row: string; ticks: number }[]): Map<string, number> {
    const both = passes.filter(p => practice[p.row] !== undefined);
    const live = both.reduce((n, p) => n + p.ticks, 0), planned = both.reduce((n, p) => n + practice[p.row]!, 0);
    const pace = live > 0 && planned > 0 ? live / planned : 1;
    return new Map(Object.entries(practice).map(([row, ticks]) => [row, Math.round(ticks * pace)]));
}

/** One pass of a row by one of our runs: the logged-in ticks it took, and when it passed. */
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
    const { passed, endedAt } = passedRows(liveDir, account), log = accountLogs(liveDir, account);
    return [...passed].map(([row, stage]) => ({ row, ticks: log.stages.get(stage)?.ticks ?? 0, at: endedAt.get(stage)! }));
}

function readClock(liveDir: string, account: string, stage: string | null, status: Session | null, order: readonly PlannedRow[], passed: ReadonlyMap<string, string>, seen: Observed): { clock: number; stageTicks: number; endOf: (stage: string) => number | undefined } {
    const log = accountLogs(liveDir, account);
    // After a new login the status file still holds the session before it for a moment.
    const session = status && status.started >= log.loginAt ? status : null;
    // The status file is newer than the last tick line.
    const unlogged = session && log.last !== undefined ? Math.max(0, session.tick - log.last) : 0;
    const logged = log.clock + unlogged;
    // A session that breaks off has no total, so the logs can miss ticks but never add one. A hiscore time shows them:
    // a complete board has a time no later than the end of the row that completed it, and the newest time is no later
    // than the snapshot.
    const missed = missedTicks(order.flatMap(row => row.boards.flatMap(board => {
        const time = seen.complete.get(board), stage = log.stages.get(passed.get(row.id) ?? '');
        return time === undefined || !stage ? [] : [{ time, end: stage.end, ticks: stage.ticks }];
    })));
    if (seen.newest > 0 && seen.at > 0) {
        const tickMs = status?.tickMs ?? DEFAULT_TICK_MS;
        const since = session ? Math.max(0, Math.min(session.tick, (session.at - seen.at) / tickMs)) : 0;
        missed.push(seen.newest - Math.min(logged - since, loggedAt(log.starts, seen.at, tickMs, logged)));
    }
    const ahead = Math.round(Math.max(0, ...missed));
    return {
        clock: logged + ahead,
        stageTicks: (stage ? log.stages.get(stage)?.ticks ?? 0 : 0) + unlogged,
        endOf: id => { const end = log.stages.get(id)?.end; return end === undefined ? undefined : end + ahead; },
    };
}

/**
 * The clock at which each passed row completed its boards: the end of its stage log, else the clock now. The plan can
 * name the wrong row. So Quest Points stay open while a quest row is left, and a skill stays open when `below` has it:
 * the hiscores showed it under 99 after the row ended.
 */
export function settledBoards(order: readonly PlannedRow[], passed: ReadonlyMap<string, string>, clock: number, endOf: (stage: string) => number | undefined, below: (board: string, stage: string) => boolean): Record<string, number> {
    const questsLeft = order.some(row => row.quests && !passed.has(row.id));
    return Object.fromEntries(order.flatMap(row => {
        const stage = passed.get(row.id);
        if (stage === undefined) return [];
        return row.boards.filter(board => board === 'questpoints' ? !questsLeft : !below(board, stage)).map(board => [board, endOf(stage) ?? clock]);
    }));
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

/** The passed plan rows, each with its stage id, and the time at which each stage passed. */
function passedRows(liveDir: string, account: string): { passed: Map<string, string>; endedAt: Map<string, number> } {
    const out = new Map<string, string>(), endedAt = new Map<string, number>();
    for (const f of readdirSync(liveDir)) {
        if (!f.startsWith(`state-${account}-`) || !f.endsWith('.json')) continue;
        const stages = (readJson(join(liveDir, f)) as { stages?: Record<string, { status?: string; finishedAt?: string } | null> }).stages ?? {};
        for (const [id, s] of Object.entries(stages)) if (s?.status === 'passed') {
            out.set(id.replace(/^plan-\d+-/, ''), id);
            endedAt.set(id, Date.parse(s.finishedAt ?? '') || Infinity);
        }
    }
    return { passed: out, endedAt };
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
    try { rows = readIronmanRows(main, null, now); } catch (e) { faults.push(`No run is shown: the jobs in swarm.json cannot be read (${(e as Error).message}).`); }
    const finished = rows.flatMap(r => finishedRun(snapshot, r.account) ?? []).sort((a, b) => a.score - b.score);
    const best = bestRun(finished);
    const takenAt = snapshot ? Date.parse(snapshot.takenAt) : NaN;
    const done = new Set(finished.map(f => f.account));
    const liveDir = join(main, '.practice', 'ironman-live-run');
    // A run whose files cannot be read gives no pass. If it is in play, readRun names the fault.
    const passesOf = (account: string): RowPass[] => { try { return rowPasses(liveDir, account); } catch { return []; } };
    const passes = new Map(rows.map(r => [r.account, passesOf(r.account)]));
    const usual = usualTicks([...passes.values()].flat());
    const practice = readJson(PRACTICE_TICKS_FILE) as PracticeTicks;
    const readRun = (r: IronmanRow) => {
        const me = r.account.toLowerCase();
        const times = (snapshot?.boards ?? []).flatMap(b => b.rows.filter(x => x.name === me).map(x => ({ skill: b.board.toLowerCase(), level: x.level, ticks: x.ticks })));
        const seen: Observed = { complete: new Map(times.filter(t => t.level === 99 && SKILLS.has(t.skill)).map(t => [t.skill, t.ticks])), newest: Math.max(0, ...times.map(t => t.ticks)), at: takenAt };
        const session = readSession(main, r.account);
        const running = r.stage && r.stage.status !== 'passed' ? r.stage.stage : null;
        const own = practice[r.account];
        const expected = own ? new Map([...usual, ...ownOrderTicks(own.ticks, passes.get(r.account)!)]) : usual;
        const order = plannedRows(r.account, expected), { passed, endedAt } = passedRows(liveDir, r.account);
        const { clock, stageTicks, endOf } = readClock(liveDir, r.account, running, session, order, passed, seen);
        // The hiscores take new levels only at a save of the account. So a level counts only when a time of the account is
        // past the end of the row.
        const below = (board: string, stage: string) => takenAt > endedAt.get(stage)! && seen.newest > (endOf(stage) ?? 0)
            && times.some(t => t.skill === board && t.level < 99);
        return raceRun({
            account: r.account, state: stateOf(r), note: r.hold, clock, order, passed: new Set(passed.keys()), settled: settledBoards(order, passed, clock, endOf, below),
            current: running ? { row: running.replace(/^plan-\d+-/, ''), ticks: stageTicks, idlePct: r.tail?.idlePct ?? null } : null,
        }, snapshot, best);
    };
    // A damaged file of one run hides that run only, and the page says so: a clock with rows missing would be false.
    const runs = rows.filter(r => !done.has(r.account)).flatMap(r => {
        try { return [readRun(r)]; } catch (e) { faults.push(`${r.account} is not shown: ${(e as Error).message}.`); return []; }
    });
    runs.sort((a, b) => Number(b.state === 'playing') - Number(a.state === 'playing') || b.clock - a.clock);
    return { at: now, snapshotAt: Number.isFinite(takenAt) ? takenAt : null, target: overallTarget(snapshot), best, finished, runs, faults };
}
