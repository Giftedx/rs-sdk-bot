// One row for each live strict Ironman run, from the files of the main checkout: tools/now.ts prints them and
// race-read.ts joins them into the race. A live run is an enabled swarm.json job whose script is live-runner.ts.
// A row shows whether the account is logged in, its current plan stage, the stage's logged-in ticks against the
// planner's ticks for the row (plan-stages.ts planRowTicks), the idle share of its last LIVE_HEALTH line, and the hold
// that stops it (owner-hold.ts liveHold).
// The file lies in tools/, which no worker release holds (packages/core/src/worker-release.ts): an edit restarts no run.
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomicFile } from '../packages/core/src/atomic-file';
import { RUNNER_SCRIPT } from '../packages/planner/src/ironman-hiscores';
import { liveHold, stopped } from '../scripts/ironman-live-run/owner-hold';
import { planRowTicks } from '../scripts/ironman-live-run/plan-stages';
import { currentStage, stateFileFor, type CurrentStage as StageState } from '../scripts/ironman-live-run/stage-receipt';
import { stageLogPath, stageLogsFor } from '../scripts/ironman-live-run/stage-logs';

export { RUNNER_SCRIPT };
// A status file written less than this long ago belongs to a logged-in session.
export const STATUS_FRESH_MS = 60_000;
// The stage log bytes that a row reads from the end of the file.
export const LOG_TAIL_BYTES = 262_144;

export type IronmanJob = { account: string; alt: string; to: string | null };
export { currentStage, type StageState };
export type StageTail = {
    stage: string | null;
    row: string | null;
    /** Logged-in ticks of the stage from its LIVE_HEALTH lines; a lower bound when `partial`. */
    ticks: number;
    /** True when the stage's ticks before the first LIVE_HEALTH line of the section are not known. */
    partial: boolean;
    idlePct: number | null;
    /** The last session line of the section: a login (`START x z level`) or a `LOGOUT`. */
    session: 'in' | 'out' | null;
};
export type IronmanRow = {
    account: string;
    /** True or false from the process scan; null when the scan failed. */
    runner: boolean | null;
    hold: string | null;
    online: boolean;
    /** Milliseconds since the status file was written; null with no status file. */
    seenAgoMs: number | null;
    stage: StageState | null;
    done: boolean;
    tail: StageTail | null;
    planned: number | null;
    /** The stage's logged-in ticks over all of its attempts; the tail counts the last attempt only. */
    stageTicks?: number | null;
};

const flag = (args: readonly unknown[], name: string): string | null => {
    const i = args.indexOf(name);
    const v = i >= 0 ? args[i + 1] : undefined;
    return typeof v === 'string' && v && !v.startsWith('--') ? v : null;
};

/** The enabled live runner jobs of a swarm.json: the account, its partner (`--alt`, default Mightyrod as in owner-hold.ts livePair) and the last stage (`--to`). */
export function ironmanJobs(swarm: unknown): IronmanJob[] {
    const jobs = (swarm as { jobs?: unknown } | null)?.jobs;
    if (!Array.isArray(jobs)) return [];
    const out: IronmanJob[] = [];
    for (const j of jobs as { account?: unknown; script?: unknown; enabled?: unknown; args?: unknown }[]) {
        if (!j || j.script !== RUNNER_SCRIPT || j.enabled !== true || typeof j.account !== 'string' || !j.account) continue;
        const args = Array.isArray(j.args) ? j.args : [];
        out.push({ account: flag(args, '--account') ?? j.account, alt: flag(args, '--alt') ?? 'Mightyrod', to: flag(args, '--to') });
    }
    return out;
}


const HEADER = /^=== \[[^\]]+\] START (\S+)(.*)$/;
const LOGIN = /^START -?\d+ -?\d+ -?\d+$/;
const LIVE_HEALTH = /\[LIVE_HEALTH\] tick=(\d+)\b.*?\bidle=([\d.]+)%(?: still=([\d.]+)%)?/;

/**
 * The last attempt of the account in a stage log tail: the lines after its last `=== [time] START <stage> account=<name>`
 * header, up to the next header. The ticks add the rise of the LIVE_HEALTH tick from one line to the next; a fall is a
 * new session, so its whole tick counts. After a login line the first LIVE_HEALTH tick counts in full. With no login
 * line before it, the session came from the stage before, and its ticks before the first LIVE_HEALTH line are not known.
 * A tail with no header for the account counts all its lines in the same way, as `partial`.
 */
export function stageTail(text: string, account: string): StageTail {
    const lines = text.split(/\r?\n/);
    const want = account.toLowerCase();
    let start = -1, stage: string | null = null;
    for (let i = lines.length - 1; i >= 0; i--) {
        const h = HEADER.exec(lines[i]!.trim());
        if (h && /\saccount=(\S+)/.exec(h[2] ?? '')?.[1]?.toLowerCase() === want) { start = i; stage = h[1]!; break; }
    }
    let row: string | null = null, ticks = 0, last: number | undefined, partial = false, idlePct: number | null = null;
    let session: 'in' | 'out' | null = null;
    for (const raw of lines.slice(start + 1)) {
        const line = raw.trim();
        if (start >= 0 && HEADER.test(line)) break;
        const planRow = /^PLAN_ROW_START (\{.*\})$/.exec(line);
        if (planRow) {
            try { row = (JSON.parse(planRow[1]!) as { row?: string }).row ?? row; } catch { /* a cut line keeps the row */ }
            continue;
        }
        if (LOGIN.test(line)) { session = 'in'; last = 0; continue; }
        if (/^LOGOUT\b/.test(line)) { session = 'out'; last = undefined; continue; }
        const h = LIVE_HEALTH.exec(line);
        if (!h) continue;
        const tick = Number(h[1]);
        if (last === undefined) partial = true;
        else ticks += tick >= last ? tick - last : tick;
        last = tick;
        idlePct = Number(h[3] ?? h[2]);
    }
    return { stage, row, ticks, partial: partial || start < 0, idlePct, session };
}

const shortPath = (p: string) => p.replaceAll('\\', '/').replace(/^.*?(\.practice\/)/, '$1');

/** A liveHold reason for a row: a stop file as its short path and the first line of its text; other reasons as they are. */
export function holdText(hold: string | null, firstLine: (file: string) => string | null): string | null {
    if (!hold) return null;
    const stop = /^stop file present at (.+)$/.exec(hold);
    if (!stop) return hold;
    const text = firstLine(stop[1]!);
    return `stop file ${shortPath(stop[1]!)}${text ? `: "${text.slice(0, 120)}"` : ''}`;
}

/**
 * A part of a stage log in one login session: the first and the last session tick that its lines gave. `relogs` is set
 * when the part holds more sessions than one: the logins after its first login. `own` is the number of ticks that the
 * stage added to this session (its STAGE_LEDGER line). It tells the tick at which a stage hands its session on.
 */
export interface LogSpan { at: number; login: boolean; first: number | undefined; last: number; closed: boolean; relogs?: number; own?: number }
/**
 * The spans of one stage log, read line by line, so a later read takes only the new bytes. `size` and `time` are those of
 * the file at the last read. `step` holds the spans at the start of the plan step that runs.
 */
export interface LogCount { size: number; time: number; rest: string; account: string | undefined; spans: LogSpan[]; step: { spans: number; last: LogSpan | undefined } }
export const emptyCount = (): LogCount => ({ size: 0, time: 0, rest: '', account: undefined, spans: [], step: { spans: 0, last: undefined } });

const HEALTH = /\[LIVE_HEALTH\] tick=(\d+)\b/;
// The last line of a session: its ticks from the login to the logout.
const LEDGER = /^LEDGER ticks=(\d+)\b(?:.*\bbot=(\S+))?/;
const ATTEMPT = /^=== \[([^\]]+)\] START (?:.*\baccount=(\S+))?/;
// scripts/route/retry-safe-stop.ts writes this line after each run of its worker. The worker logs in again and again, and
// most of its sessions leave no line in the log.
const WRAPPED = /^RETRY_SAFE_STOP attempt=\d+ RESULT .*?\bticks=(\d+)\b(?:.*?\brelogs=(\d+)\b)?/;
// packages/core/src/ledger.ts stageLedgerLine writes this line when a stage ends.
const STAGE_TOTAL = /^STAGE_LEDGER \{"stage":"[^"]*","bot":"([^"]*)","ticks":(\d+)\b/;
// A new session has a health line well before this tick.
const FIRST_LINE_TICKS = 400;
// A health line can come this many ticks late: after the LEDGER line of its own session.
const LATE_LINE_TICKS = 20;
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
            open(Date.parse(attempt[1]!) || (spans.at(-1)?.at ?? 0), false);
            startStep();
            continue;
        }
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
        const total = STAGE_TOTAL.exec(line);
        if (total) {
            if (count.account && total[1] !== count.account) continue;
            if (!spans.length) open(0, false);
            // After the end of its last session the line tells of the session that the stage took over.
            const span = spans.at(-1)!;
            if (!span.closed) span.own = Number(total[2]);
            continue;
        }
        const ledger = LEDGER.exec(line);
        if (ledger?.[2] && count.account && ledger[2] !== count.account) continue;
        const tick = ledger?.[1] ?? HEALTH.exec(line)?.[1];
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
        if (ledger) {
            span.closed = true;
            // The session of the step before can end after the line that starts the step.
            if (spans.length === count.step.spans && count.step.last?.first !== undefined) startStep();
        }
    }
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

function readTail(file: string, bytes: number): string {
    const fd = openSync(file, 'r');
    try {
        const size = fstatSync(fd).size;
        const len = Math.min(size, bytes);
        const buf = Buffer.alloc(len);
        readSync(fd, buf, 0, len, size - len);
        return buf.toString('utf8');
    } finally { closeSync(fd); }
}

/**
 * The rows of the live Ironman runs of the main checkout. `runnerAccounts` holds the `--account` of each live runner
 * process, lower case; null when the process scan failed. `planTicks` gives the planner's ticks of a row. It simulates the
 * order of the account, so a reader that does not need `planned` passes null.
 */
export function readIronmanRows(main: string, runnerAccounts: ReadonlySet<string> | null, now: number, planTicks: typeof planRowTicks | null = planRowTicks): IronmanRow[] {
    const swarmFile = join(main, 'swarm.json');
    if (!existsSync(swarmFile)) return [];
    const swarmText = readFileSync(swarmFile, 'utf8');
    const liveDir = join(main, '.practice', 'ironman-live-run');
    return ironmanJobs(JSON.parse(swarmText)).map(job => {
        let status: { at?: unknown; result?: unknown } | null = null;
        try { status = JSON.parse(readFileSync(join(main, '.practice', 'live', 'status', `${job.account}.json`), 'utf8')); } catch { /* no status file */ }
        const at = typeof status?.at === 'number' ? status.at : null;
        let state: unknown = null;
        try { state = JSON.parse(readFileSync(stateFileFor(liveDir, job.account, job.alt), 'utf8')); } catch { /* no run yet */ }
        const stage = currentStage(state);
        let tail: StageTail | null = null, stageTicks: number | null = null;
        if (stage) {
            // The account's own stage log, or the shared log of the runs before per-account logs (stage-logs.ts).
            try {
                const log = stageLogsFor(liveDir, job.account, stage.stage).at(-1);
                if (log) tail = stageTail(readTail(log, LOG_TAIL_BYTES), job.account);
                // Only the account's own log holds no other account's attempts.
                if (log === stageLogPath(liveDir, job.account, stage.stage)) stageTicks = countedTicks(countFile(log));
            } catch { /* unreadable log */ }
        }
        const row = tail?.row ?? stage?.stage.replace(/^plan-\d+-/, '') ?? null;
        let planned: number | null = null;
        try { planned = row ? planTicks?.(row, job.account) ?? null : null; } catch { /* the planner did not load */ }
        const hold = holdText(liveHold(job.account, undefined, () => swarmText, f => stopped(f, main)), file => {
            try { return readFileSync(file, 'utf8').split(/\r?\n/)[0]!.trim() || null; } catch { return null; }
        });
        // The status file keeps the RESULT line of a passed stage while the next stage plays on in the same session, so a
        // result ends the session only when no stage runs.
        const ended = !!status?.result && stage?.status !== 'running';
        const online = at !== null && now - at < STATUS_FRESH_MS && !ended && tail?.session !== 'out';
        return {
            account: job.account,
            runner: runnerAccounts === null ? null : runnerAccounts.has(job.account.toLowerCase()),
            hold,
            online,
            seenAgoMs: at === null ? null : now - at,
            stage,
            done: !!job.to && !!stage && stage.stage === job.to && stage.status === 'passed',
            tail,
            planned,
            stageTicks,
        };
    });
}
