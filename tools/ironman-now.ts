// The `ironman` lines of tools/now.ts: one row for each live strict Ironman run, from the files of the main checkout.
// A live run is an enabled swarm.json job whose script is the live runner (scripts/ironman-live-run/live-runner.ts).
// A row shows whether the account is logged in, its current plan stage, the stage's logged-in ticks against the
// planner's ticks for the row (plan-stages.ts planRowTicks), the idle share of its last LIVE_HEALTH line, and the hold
// that stops it (owner-hold.ts liveHold). It reads the runner state file and only the tail of the stage log.
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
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
// live-runner.ts STAGE_OVERRUN_FACTOR: a stage past this many times its planner ticks is an overrun.
export const OVERRUN_FACTOR = 2;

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
const LIVE_HEALTH = /\[LIVE_HEALTH\] tick=(\d+)\b.*?\bidle=([\d.]+)%/;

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
        idlePct = Number(h[2]);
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

/** One `ironman` line for each run, and the alerts: an account offline with no runner and no hold, and a stage overrun. */
export function ironmanLines(rows: readonly IronmanRow[]): { lines: string[]; alerts: string[] } {
    const lines: string[] = [];
    const offline: string[] = [], over: string[] = [];
    for (const r of rows) {
        const parts: string[] = [];
        parts.push(r.online ? 'online' : `OFFLINE${r.seenAgoMs === null ? ' (no status file)' : ` ${ageText(r.seenAgoMs)}`}`);
        parts.push(r.runner === null ? 'runner not known' : r.runner ? 'runner up' : 'no runner');
        if (r.stage) {
            const t = r.tail;
            let stage = `${r.stage.stage} ${r.stage.status}`;
            if (t && t.stage === r.stage.stage) {
                const ticks = Math.max(t.ticks, r.stageTicks ?? 0);
                stage += `, ${t.partial ? '>=' : ''}${ticks}`;
                if (r.planned) {
                    const ratio = ticks / r.planned;
                    stage += ` of ${r.planned} plan ticks (${ratio.toFixed(1)}x)`;
                    if (ratio > OVERRUN_FACTOR) over.push(`${r.account} ${r.stage.stage} ${ratio.toFixed(1)}x`);
                } else stage += ' ticks (no plan ticks for the row)';
                if (t.idlePct !== null) stage += `, idle ${t.idlePct}%`;
            }
            parts.push(stage);
        } else parts.push('no stage started');
        if (r.done) parts.push('run done');
        if (r.hold) parts.push(`held: ${r.hold}`);
        lines.push(`ironman ${r.account} ${parts.join(', ')}`);
        if (!r.online && r.runner === false && !r.hold && !r.done) offline.push(r.account);
    }
    const alerts: string[] = [];
    if (offline.length) alerts.push(`ironman offline with no runner and no stop file (${offline.join(', ')})`);
    if (over.length) alerts.push(`ironman stage over ${OVERRUN_FACTOR}x plan (${over.join(', ')})`);
    return { lines, alerts };
}

function ageText(ms: number): string {
    const s = Math.max(0, ms) / 1000;
    if (s < 90) return `${Math.round(s)} s`;
    if (s < 5400) return `${Math.round(s / 60)} min`;
    return `${(s / 3600).toFixed(1)} h`;
}

/** The logged-in ticks of one stage log, counted line by line, so a later read takes only the new bytes. */
export interface LogCount { size: number; rest: string; ticks: number; logins: number; last: number | undefined }
export const emptyCount = (): LogCount => ({ size: 0, rest: '', ticks: 0, logins: 0, last: undefined });

const HEALTH = /\[LIVE_HEALTH\] tick=(\d+)\b/;
/**
 * Adds `text` to the count. A login starts a session at tick 0. A health line adds the ticks since the line before it.
 * The first health line of a session that an earlier stage logged in has no line before it and adds nothing.
 */
export function countLog(count: LogCount, text: string): void {
    const lines = (count.rest + text).split('\n');
    count.rest = lines.pop()!;
    for (const raw of lines) {
        const line = raw.trim();
        if (LOGIN.test(line)) { count.logins++; count.last = 0; continue; }
        const tick = HEALTH.exec(line)?.[1];
        if (tick === undefined) continue;
        const t = Number(tick);
        if (count.last !== undefined) count.ticks += t >= count.last ? t - count.last : t;
        count.last = t;
    }
}

const counts = new Map<string, LogCount>();
/** The count of a stage log, with only the bytes read that a call before did not read. */
export function countFile(file: string): LogCount {
    const size = statSync(file).size;
    let count = counts.get(file);
    if (!count || size < count.size) counts.set(file, count = emptyCount());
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
 * process, lower case; null when the process scan failed.
 */
export function readIronmanRows(main: string, runnerAccounts: ReadonlySet<string> | null, now: number): IronmanRow[] {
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
                if (log === stageLogPath(liveDir, job.account, stage.stage)) stageTicks = countFile(log).ticks;
            } catch { /* unreadable log */ }
        }
        const row = tail?.row ?? stage?.stage.replace(/^plan-\d+-/, '') ?? null;
        let planned: number | null = null;
        try { planned = row ? planRowTicks(row, job.account) ?? null : null; } catch { /* the planner did not load */ }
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
