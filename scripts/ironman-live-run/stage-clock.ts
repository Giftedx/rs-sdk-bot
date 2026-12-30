// The clock of one Iron Man run from its stage logs: which stage attempt took which ticks and relogs, and what the ticks
// went to. The stage table, tools/race-read.ts and the stage reports read the logs here only. `countLog` reads one log
// line by line, and `joinLogs` joins the logs of an account in the order played. No worker imports this module.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomicFile } from '../../packages/core/src/atomic-file';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import type { DropHunt, FailedTries } from '../../packages/planner/src/race-splits';
import { stageLogDir, stageLogsRoot } from './stage-logs';

/**
 * What the ticks of a session, or of the part of it that one stage held, went to. `idle` has the ticks between two swings
 * of a fight too, and `standStill` leaves them out. A STAGE_LEDGER line of an older release has no `standStill`.
 */
export interface TickSplit { ticks: number; idle: number; move: number; standStill?: number; idleBy: Record<string, number> }

/** The sum of some splits. It has no `standStill` when one of them has none. */
export function sumSplits(splits: readonly TickSplit[]): TickSplit {
    const sum = (of: (s: TickSplit) => number) => splits.reduce((n, s) => n + of(s), 0), idleBy: Record<string, number> = {};
    for (const s of splits) for (const [why, n] of Object.entries(s.idleBy)) idleBy[why] = (idleBy[why] ?? 0) + n;
    return {
        ticks: sum(s => s.ticks), idle: sum(s => s.idle), move: sum(s => s.move), idleBy,
        ...splits.every(s => s.standStill !== undefined) ? { standStill: sum(s => s.standStill!) } : {},
    };
}

/** The rest of a session after the parts of it that other stages held. */
export function restOfSplit(session: TickSplit, held: TickSplit): TickSplit {
    const less = Object.entries(session.idleBy).map(([why, n]) => [why, n - (held.idleBy[why] ?? 0)] as const).filter(([, n]) => n > 0);
    return {
        ticks: session.ticks - held.ticks, idle: session.idle - held.idle, move: session.move - held.move, idleBy: Object.fromEntries(less),
        ...session.standStill === undefined || held.standStill === undefined ? {} : { standStill: session.standStill - held.standStill },
    };
}

/**
 * A STAGE_LEDGER line (packages/core/src/ledger.ts stageLedgerLine): the ticks that a stage added to the last session that
 * it held, and what they went to. Null for each other line. This is the one reader of the line.
 */
export function stageLedger(line: string): { stage: string; bot: string; ticks: number; split: TickSplit | null } | null {
    if (!line.startsWith('STAGE_LEDGER {')) return null;
    let j: { stage?: string; bot?: string; ticks?: number; idle?: number; standStill?: number; counts?: Record<string, number>; idleBy?: Record<string, number> };
    try { j = JSON.parse(line.slice('STAGE_LEDGER '.length)); } catch { return null; /* the line is cut */ }
    const { stage, bot, ticks, idle, standStill, counts, idleBy = {} } = j;
    if (!stage || !bot || typeof ticks !== 'number') return null;
    const split = counts && idle !== undefined ? { ticks, idle, move: counts.move ?? 0, ...standStill === undefined ? {} : { standStill }, idleBy } : null;
    return { stage, bot, ticks, split };
}

/** What the ticks of a whole session went to, from its LEDGER line (packages/core/src/ledger.ts formatLedger). */
export function sessionLedger(line: string): TickSplit {
    const field = (name: string) => Number(new RegExp(`\\s${name}=(\\d+)`).exec(line)?.[1] ?? 0), still = /\sstandStill=(\d+)/.exec(line)?.[1];
    const idleBy: Record<string, number> = {};
    // A reason can hold a colon itself: `after:walkTo:57`.
    for (const part of (/\sidleBy=(\S+)/.exec(line)?.[1] ?? '').split(',')) {
        const i = part.lastIndexOf(':');
        if (i > 0) idleBy[part.slice(0, i)] = Number(part.slice(i + 1));
    }
    return { ticks: field('ticks'), idle: field('idle'), move: field('move'), ...still === undefined ? {} : { standStill: Number(still) }, idleBy };
}

/**
 * A part of a stage log in one login session: the first and the last session tick that its lines gave. `relogs` is set
 * when the part holds more sessions than one: the logins after its first login. `own` is the number of ticks that the
 * stage added to this session (its STAGE_LEDGER line). It tells the tick at which a stage hands its session on. `part`
 * tells what those ticks went to, and `session` what all ticks of the session went to (its LEDGER line).
 */
export interface LogSpan { at: number; login: boolean; first: number | undefined; last: number; closed: boolean; relogs?: number; own?: number; part?: TickSplit; session?: TickSplit; points?: QuestPoints[] }
/** The Quest Points from this session tick on (packages/core/src/bot/monitors.ts QUEST_POINTS). */
export interface QuestPoints { tick: number; qp: number }
/**
 * One attempt of a stage. The ticks are those of `countedTicks`: at its start, at the end of the last step or Slayer task
 * that it finished (`done`), and at its end. `ok` has the steps that it finished. `reason` tells why it failed, and `step`
 * which step failed; both are null while it plays, and after an end with no failure line.
 */
export interface StageTry { at: number; release: string | null; from: number; done: number; end: number; ok: string[]; tasks: number; step: string | null; reason: string | null }
/** One finished Slayer task (the MILESTONE and SLAYER_TASK_TICKS lines of slayer-training.ts). `ticks` start at the end of the task before. */
export interface SlayerTask { task: string; kills: number; xp: number; ticks: number }
/**
 * The Slayer tasks of a stage. `xp` is the Slayer XP that the lines tell at this point, null when none did. `open` is the
 * task that runs: its kills to do, and the counted ticks and the XP at its start. `from` is the end of the task before.
 */
export interface SlayerCount { done: SlayerTask[]; xp: number | null; from: number; open: { task: string; left: number; from: number; xp: number | null } | null }
/**
 * The spans of one stage log, read line by line, so a later read takes only the new bytes. `size` and `time` are those of
 * the file at the last read. `step` holds the spans at the start of the plan step that runs. `hunts` has the drops that
 * the stage hunted. With `only`, the sections of the other accounts in a shared log do not count.
 */
export interface LogCount { size: number; time: number; rest: string; account: string | undefined; spans: LogSpan[]; hunts: DropHunt[]; step: { spans: number; last: LogSpan | undefined }; tries: StageTry[]; slayer: SlayerCount; only?: string }
export const emptyCount = (): LogCount => ({ size: 0, time: 0, rest: '', account: undefined, spans: [], hunts: [], step: { spans: 0, last: undefined }, tries: [], slayer: { done: [], xp: null, from: 0, open: null } });

/** The line of a worker at its login. */
export const LOGIN = /^START -?\d+ -?\d+ -?\d+$/;
const HEALTH = /\[LIVE_HEALTH\] tick=(\d+)\b/;
// The last line of a session: its ticks from the login to the logout.
const LEDGER = /^LEDGER ticks=(\d+)\b(?:.*\bbot=(\S+))?/;
const POINTS = /^QUEST_POINTS \{"bot":"([^"]+)","before":\d+,"qp":(\d+),"tick":(\d+)\}/;
const ATTEMPT = /^=== \[([^\]]+)\] START (?:.*?\baccount=(\S+))?(?:.*\brelease=(\w+))?/;
const FAILED = /^\[run-module\] Stage failed: (?:PLAN_ROW_STEP_FAILED \S+: (.+?): RESULT fail )?(.*)/;
// scripts/route/retry-safe-stop.ts writes this line after each run of its worker. The worker logs in again and again, and
// most of its sessions leave no line in the log.
const WRAPPED = /^RETRY_SAFE_STOP attempt=\d+ RESULT .*?\bticks=(\d+)\b(?:.*?\brelogs=(\d+)\b)?/;
// packages/workers/src/combat/melee-gather.ts ends a fight that waits for an item (UNTIL_ITEM) with this line.
const FIGHTER_HUNT = /^RESULT \w+ ticks=(\d+) kills=(\d+) .*?\bwalkTicks=(\d+) .*?\buntil=(.+?) held=(true|false)\b/;
// A new session has a health line well before this tick.
const FIRST_LINE_TICKS = 400;
// A health line can come this many ticks late: after the LEDGER line of its own session.
const LATE_LINE_TICKS = 20;
/** The reason of a failure without the counters that a worker adds to it. A report of counters names it in its `failure` field. */
function reasonOf(text: string): string {
    const told = /"failure":"([^"]+)"/.exec(text)?.[1] ?? / failure=(.+?)(?= died=|$)/.exec(text)?.[1];
    return told ?? text.replace(/ +(?:xp=|at=-?\d|ticks=\d).*$/, '').replace(/^(?:Slayer )?Error: /, '').trim();
}
/** Reads the lines that tell what an attempt finished: its steps, its failure and its Slayer tasks. */
function countPlay(count: LogCount, line: string): void {
    const { slayer } = count, now = count.tries.at(-1);
    if (line.startsWith('PLAN_ROW_STEP {')) {
        slayer.from = countedTicks(count);
        slayer.open = null;
        const quoted = /"step":("(?:[^"\\]|\\.)*")/.exec(line)?.[1], step = quoted && JSON.parse(quoted) as string;
        if (now && step && line.includes('"result":"RESULT ok')) { now.ok.push(step); now.done = slayer.from; }
        // The lamps of a quest give Slayer XP too.
        const got = /\bxp=\S*\bslayer=(\d+)/.exec(line)?.[1];
        if (got && slayer.xp !== null) slayer.xp += Number(got);
        return;
    }
    const failed = FAILED.exec(line);
    if (failed) {
        if (now) { now.step = failed[1] ?? null; now.reason = reasonOf(failed[2]!); }
        slayer.open = null;
        return;
    }
    const seen = line.startsWith('PLAN_ROW_SKIP ') ? /"Slayer (\d+) XP /.exec(line)?.[1] : undefined;
    if (seen) { slayer.xp = Number(seen); return; }
    const end = /^MILESTONE slayer task=(.+) credited=(\d+) xp=(\d+)/.exec(line);
    if (end) {
        slayer.done.push({ task: end[1]!, kills: Number(end[2]), xp: Number(end[3]), ticks: countedTicks(count) - slayer.from });
        if (slayer.xp !== null) slayer.xp += Number(end[3]);
        slayer.open = null;
        slayer.from = countedTicks(count);
        if (now) { now.tasks++; now.done = slayer.from; }
        return;
    }
    try {
        if (line.startsWith('SLAYER_TASK_TICKS {')) {
            const { task, ticks } = JSON.parse(line.slice('SLAYER_TASK_TICKS '.length)) as { task: string; ticks: number }, last = slayer.done.at(-1);
            if (last?.task === task) last.ticks = ticks;
        } else if (line.startsWith('SLAYER_TASK_START {')) {
            const { task, left } = JSON.parse(line.slice('SLAYER_TASK_START '.length)) as { task: string; left: number };
            slayer.open = { task, left, from: slayer.from, xp: slayer.xp };
        }
    } catch { /* the line is cut */ }
}

/**
 * The attempts of a stage that failed: each one but the last, and the last one when it tells a failure. `ticks` are those
 * after the last step or Slayer task that each of them finished: the work before that stays. `open` is set until a later
 * attempt gets past the step that failed last. Null when none failed.
 */
export function failedTries(tries: readonly StageTry[]): FailedTries | null {
    const failed = tries.filter((t, i) => i < tries.length - 1 || t.reason !== null), last = failed.at(-1);
    if (!last) return null;
    const why = failed.findLast(t => t.reason !== null), later = tries.slice(tries.indexOf(last) + 1);
    return {
        tries: failed.length, ticks: failed.reduce((n, t) => n + Math.max(0, t.end - t.done), 0), reason: why?.reason ?? null,
        open: !later.some(t => t.tasks > 0 || (last.step ? t.ok.includes(last.step) : t.ok.length > 0)),
    };
}

/**
 * Adds `text` to the count. An attempt header starts a span. So does a login after the account's own LEDGER line, and a
 * tick that falls (a relog with no LEDGER line). A helper bot writes in the same log: its LEDGER line names it, and its
 * login line comes while the session of the account is open. A RETRY_SAFE_STOP line has the ticks and the relogs of all
 * sessions since its step started, so it takes the place of the lines that those sessions left.
 */
export function countLog(count: LogCount, text: string): void {
    const lines = (count.rest + text).split('\n');
    count.rest = lines.pop()!;
    const { spans } = count;
    const open = (at: number, login: boolean) => spans.push({ at, login, first: undefined, last: 0, closed: false });
    const startStep = () => { const last = spans.at(-1); count.step = { spans: spans.length, last: last && { ...last } }; };
    for (const raw of lines) {
        const line = raw.trim();
        const attempt = ATTEMPT.exec(line);
        if (attempt) {
            count.account = attempt[2] ?? count.account;
            if (count.only && count.account?.toLowerCase() !== count.only.toLowerCase()) continue;
            const ticks = countedTicks(count), before = count.tries.at(-1);
            if (before) before.end = ticks;
            open(Date.parse(attempt[1]!) || (spans.at(-1)?.at ?? 0), false);
            startStep();
            count.tries.push({ at: spans.at(-1)!.at, release: attempt[3] ?? null, from: ticks, done: ticks, end: ticks, ok: [], tasks: 0, step: null, reason: null });
            count.slayer.from = ticks;
            count.slayer.open = null;
            continue;
        }
        if (count.only && count.account?.toLowerCase() !== count.only.toLowerCase()) continue;
        countPlay(count, line);
        if (line.startsWith('PLAN_ROW_STEP ')) { startStep(); continue; }
        const wrapped = WRAPPED.exec(line);
        if (wrapped) {
            const { step } = count;
            spans.length = step.spans;
            if (step.last) spans[step.spans - 1] = step.last;
            spans.push({ at: step.last?.at ?? 0, login: true, first: 0, last: Number(wrapped[1]), closed: true, relogs: Number(wrapped[2] ?? 0) });
            startStep();
            continue;
        }
        if (LOGIN.test(line)) {
            const span = spans.at(-1);
            if (!span || span.closed) open(span?.at ?? 0, true);
            else if (span.first === undefined) span.login = true;
            continue;
        }
        // packages/core/src/gather/execute.ts writes this line when a quest sweep has its drop, or gives up.
        if (line.startsWith('QUEST_SWEEP_KILLS {')) {
            try {
                const { item, kills, drops, ticks } = JSON.parse(line.slice('QUEST_SWEEP_KILLS '.length)) as DropHunt;
                count.hunts.push({ item, kills, drops, ticks });
            } catch { /* the line is cut */ }
            continue;
        }
        const fight = FIGHTER_HUNT.exec(line);
        if (fight) {
            const [ticks, kills, walk] = fight.slice(1, 4).map(Number) as [number, number, number];
            count.hunts.push({ item: fight[4]!, kills, drops: Number(fight[5] === 'true'), ticks: ticks - walk });
            continue;
        }
        const total = stageLedger(line);
        if (total) {
            if (count.account && total.bot !== count.account) continue;
            if (!spans.length) open(0, false);
            const span = spans.at(-1)!;
            if (!span.closed) span.own = total.ticks;
            // After the end of its last session the line tells of the session that the stage took over.
            const held = span.closed ? spans.find(s => s.at === span.at)! : span;
            if (total.split && !(span.closed && held.login)) held.part = total.split;
            continue;
        }
        const ledger = LEDGER.exec(line), points = POINTS.exec(line);
        const bot = ledger?.[2] ?? points?.[1];
        if (bot && count.account && bot !== count.account) continue;
        const tick = ledger?.[1] ?? points?.[3] ?? HEALTH.exec(line)?.[1];
        if (tick === undefined) continue;
        const t = Number(tick);
        if (!spans.length) open(0, false);
        const before = spans.at(-1)!;
        if (t < before.last) {
            if (!ledger && before.closed && before.last - t <= LATE_LINE_TICKS) continue;
            open(before.at, true);
        }
        const span = spans.at(-1)!;
        if (span.first === undefined) {
            span.first = t;
            // The login line was the helper's: this session came from the stage before.
            if (t > FIRST_LINE_TICKS) span.login = false;
        }
        span.last = t;
        if (points) (span.points ??= []).push({ tick: t, qp: Number(points[2]) });
        if (ledger) {
            span.closed = true;
            span.session = sessionLedger(line);
            // The session of the step before can end after the line that starts the step.
            if (spans.length === count.step.spans && count.step.last?.first !== undefined) startStep();
        }
    }
    // The last lines of a session can come after the line that tells its failure.
    const now = count.tries.at(-1);
    if (now) now.end = countedTicks(count);
}

/** The ticks that the lines of one log cover. */
export const countedTicks = (count: LogCount): number => count.spans.reduce((n, s) => n + s.last - (s.login ? 0 : s.first ?? s.last), 0);

const counts = new Map<string, LogCount>();
/** The counts that a run of the tool before this one left. */
let kept: Readonly<Record<string, LogCount | undefined>> = {};
/** The count of a stage log, with only the bytes read that a call before did not read. */
export function countFile(file: string): LogCount {
    const { size, mtimeMs: time } = statSync(file), old = kept[file];
    let count = counts.get(file) ?? (old?.size === size && old.time === time ? old : undefined);
    if (!count || size < count.size) count = emptyCount();
    counts.set(file, count);
    count.time = time;
    if (size === count.size) return count;
    const fd = openSync(file, 'r');
    try {
        const buf = Buffer.alloc(size - count.size);
        const read = readSync(fd, buf, 0, buf.length, count.size);
        // Stage logs are written a line at a time; a cut inside a character can only hit text that no count reads.
        countLog(count, buf.toString('utf8', 0, read));
        count.size += read;
    } finally { closeSync(fd); }
    return count;
}

/** A log with no new line for this long is finished. */
const FINISHED_MS = 10 * 60_000;
/**
 * Runs `use` with the log counts that the run of the tool before this one left in `file`, and leaves the counts of the
 * finished logs there for the next run. A reader counts more than 500 logs, and only that of the current stage grows. A
 * log counts again when its size or its time is not the same, and all logs count again after an edit of this source file.
 */
export function withKeptCounts<T>(file: string, now: number, use: () => T): T {
    const source = Bun.hash(readFileSync(import.meta.path)).toString(36);
    let before: Record<string, LogCount> = {};
    try {
        const old = JSON.parse(readFileSync(file, 'utf8')) as { source?: string; counts: Record<string, LogCount> };
        if (old.source === source) before = old.counts;
    } catch { /* the first run, or a damaged file: each log counts again */ }
    kept = before;
    counts.clear();
    const out = use();
    const next = Object.fromEntries([...counts].filter(([, count]) => now - count.time > FINISHED_MS)), names = Object.keys(next);
    if (names.length !== Object.keys(before).length || names.some(name => next[name] !== before[name])) {
        try { writeAtomicFile(file, JSON.stringify({ source, counts: next }), { ensureDir: true, maxRetries: 0 }); } catch { /* the next run counts them again */ }
    }
    return out;
}

/**
 * A stage in the joined logs: its ticks, its relogs, the board clock at its end, and the time of its first attempt.
 * `fresh` is set when no session was open at that time. `sure` is false when a session of the stage broke off with no
 * end line, or when only a health line tells where the stage took over its session or handed it on. A health line can be
 * 150 ticks away from that place.
 */
interface StageCount { ticks: number; relogs: number; end: number; from: number; fresh: boolean; sure: boolean; hunts: DropHunt[]; tries: StageTry[]; slayer: SlayerCount | null }
/** What one stage attempt did in one login session. `split` tells what the ticks went to; it is null when no line of the logs does. */
export interface StagePart { stage: string; at: number; ticks: number; logins: number; relogs: number; split: TickSplit | null }
/** The ticks that some stages add to each open board. */
export const boardTicks = (stages: readonly StageCount[]): number => stages.reduce((n, s) => n + s.ticks + RELOG_PENALTY_TICKS * s.relogs, 0);

/**
 * The logs of one account as one clock. `starts` has the clock at the start of each stage attempt, `loginAt` the attempt of
 * the last login, and `points` the clock of each change of the Quest Points.
 */
export interface JoinedLogs { clock: number; last: number | undefined; loginAt: number; starts: { at: number; clock: number }[]; stages: Map<string, StageCount>; parts: StagePart[]; points: { qp: number; clock: number; stage: string }[] }

/**
 * Joins the stage logs of one account in time order. A stage that takes over the session of the stage before it goes on
 * from that stage's last tick, so the ticks between the two logs count too. `last` is the newest session tick.
 */
export function joinLogs(logs: readonly { stage: string; count: LogCount }[]): JoinedLogs {
    const spans = logs.flatMap(l => l.count.spans.map(s => ({ ...s, stage: l.stage }))).sort((a, b) => a.at - b.at);
    const stages = new Map<string, StageCount>(), parts: StagePart[] = [], points: JoinedLogs['points'] = [];
    const starts: JoinedLogs['starts'] = [];
    let ticks = 0, logins = 0, loginAt = 0, last: number | undefined, closed = false;
    // What the ticks of the open session went to so far; null when a part of it is not known.
    let told: TickSplit | null = null;
    // The part of the open session before this one: its stage, its attempt, and whether its last tick is the end of its stage.
    let open: { stage: StageCount; at: number; known: boolean } | undefined;
    const clock = () => ticks + RELOG_PENALTY_TICKS * Math.max(0, logins - 1);
    for (const s of spans) {
        if (s.at !== starts.at(-1)?.at) starts.push({ at: s.at, clock: clock() });
        // A login line proves a new session only after the end of the session before it: a helper logs in too. A tick
        // that falls always proves one, and so does a stage total with no session open.
        const login: boolean = last === undefined ? s.login : closed && (s.login || s.first === undefined && !!s.own) || s.first !== undefined && s.first < last;
        let stage = stages.get(s.stage);
        if (!stage) stages.set(s.stage, stage = { ticks: 0, relogs: 0, end: 0, from: s.at, fresh: closed, sure: true, hunts: [], tries: [], slayer: null });
        // The open session broke off: a login follows it, or its stage starts again.
        if (open && (login || open.stage === stage && open.at !== s.at)) open.stage.sure = false;
        else if (open && open.stage !== stage && !open.known) open.stage.sure = stage.sure = false;
        const part: StagePart = { stage: s.stage, at: s.at, ticks: 0, logins: 0, relogs: 0, split: null };
        parts.push(part);
        if (login) {
            part.logins = 1 + (s.relogs ?? 0);
            part.relogs = part.logins - (logins ? 0 : 1);
            stage.relogs += part.relogs;
            logins += part.logins;
            last = 0; loginAt = s.at; closed = false;
            told = sumSplits([]);
        }
        const from = last ?? s.first, counted = from !== undefined && (s.first !== undefined || s.own !== undefined);
        if (counted) {
            const seen = s.first === undefined ? from : s.last;
            const to = s.closed || last === undefined ? seen : Math.max(seen, from + (s.own ?? 0));
            points.push(...(s.points ?? []).map(p => ({ qp: p.qp, clock: clock() + p.tick - from, stage: s.stage })));
            ticks += to - from;
            stage.ticks += part.ticks = to - from;
            last = to;
            closed = s.closed;
            part.split = s.part ?? (s.session && told ? restOfSplit(s.session, told) : null);
            told = part.split && told ? sumSplits([told, part.split]) : null;
        }
        // An attempt with no login and no tick, while no session is open, opens none.
        if (closed) open = undefined;
        else if (open || login || counted) open = { stage, at: s.at, known: s.own !== undefined };
        stage.end = clock();
    }
    if (open && !open.known) open.stage.sure = false;
    for (const l of logs) {
        const stage = stages.get(l.stage);
        if (!stage) continue;
        stage.hunts.push(...l.count.hunts);
        stage.tries.push(...l.count.tries);
        stage.slayer = l.count.slayer;
    }
    return { clock: clock(), last, loginAt, starts, stages, parts, points };
}

/** Some parts as one: a stage, a row, or one attempt. `split.ticks` tells how many of the ticks the split covers. */
export function sumParts(parts: readonly StagePart[]): { ticks: number; logins: number; relogs: number; attempts: number; split: TickSplit | null } {
    const sum = (of: 'ticks' | 'logins' | 'relogs') => parts.reduce((n, p) => n + p[of], 0), splits = parts.flatMap(p => p.split ?? []);
    return { ticks: sum('ticks'), logins: sum('logins'), relogs: sum('relogs'), attempts: new Set(parts.map(p => p.at)).size, split: splits.length ? sumSplits(splits) : null };
}

/** The stage logs of a folder in plan order: a folder can list its files in any order, and a log can have no start time. */
export const stageLogNames = (names: readonly string[]): string[] =>
    names.filter(f => /^plan-\d+-.*\.log$/.test(f) && !f.endsWith('.partner-prestage.log')).sort();

type StageLog = { stage: string; count: LogCount };
const stageOf = (file: string): string => file.slice(0, -'.log'.length);
function ownLogs(liveDir: string, account: string): StageLog[] {
    const dir = stageLogDir(liveDir, account);
    let files: string[] = [];
    try { files = stageLogNames(readdirSync(dir)); } catch { /* no log yet */ }
    return files.map(f => ({ stage: stageOf(f), count: countFile(join(dir, f)) }));
}
/** The logs of the account's own folder on one clock. */
export const accountLogs = (liveDir: string, account: string): JoinedLogs => joinLogs(ownLogs(liveDir, account));

/** The count of a log that is read as text. With `only`, a shared log gives the sections of that account. */
export function countText(text: string, only?: string): LogCount {
    const count: LogCount = { ...emptyCount(), ...only ? { only } : {} };
    countLog(count, `${text}\n`);
    return count;
}

/**
 * Every stage attempt of one account on one clock, from the logs of its own folder and from its sections of the shared
 * logs, which the runs before the account folders left.
 */
export function playedStages(liveDir: string, account: string): JoinedLogs {
    const root = stageLogsRoot(liveDir), shared = existsSync(root) ? stageLogNames(readdirSync(root)) : [];
    const old = shared.map(f => ({ stage: stageOf(f), count: countText(readFileSync(join(root, f), 'utf8'), account) })).filter(l => l.count.spans.length);
    return joinLogs([...old, ...ownLogs(liveDir, account)]);
}
