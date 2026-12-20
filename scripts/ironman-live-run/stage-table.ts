// The per-stage tick table of a strict Ironman live run: logged-in ticks, XP and board-ticks for each stage, from
// every output form of the run in .practice/ironman-live-run/logs: the runner's stage logs (<account>/plan-*.log and the shared plan-*.log of earlier runs, a
// `=== [time] START <stage> ... ===` header for each attempt) and the outputs of manual and resume runs
// (manual-*.out, resume-*.out, finish-*.out), which have no header; there each PLAN_ROW_START line starts a stage, and
// a file with none counts for its own name. A LEDGER line closes each logged-in session (packages/core/src/ledger.ts
// formatLedger) and holds its ticks from login. A session that live-runner.ts carries across stages has one LEDGER
// line, in the stage that settles it; stageTable divides it among those stages by their RESULT ticks. A session that
// ends with no LEDGER line counts its RESULT ticks (column "of them RESULT-only"): a lower bound, because a RESULT
// holds only its worker's ticks.
// Board-ticks of a stage = its ticks x the boards open before it (AGENTS.md: the multi-hiscore speedrun), from the
// last STAGE_RECEIPT before the stage. A receipt listing Slayer identifies the expanded public hiscores.
// The ticks that take a board to 99 count for that board.
// Usage: bun scripts/ironman-live-run/stage-table.ts [--account IronHaggis] [--logs <dir>]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listStageLogFiles } from './stage-logs';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { MAX_QP, SKILLS } from '../../packages/planner/src/haggis/model';
import hiscores from '../../packages/planner/src/public-hiscores.json';

export const XP_99 = xpForLevel(99);
const publicSkills = hiscores.categoriesAfterOverall.filter((s): s is string => s !== null);
export const BOARD_COUNT = publicSkills.length + 2;

export interface StageReceiptPoint {
    account: string | null;
    stage: string;
    finishedAt: number;
    skills: Record<string, number>;
    qp: number;
}

/** The boards open for an account state: skills below 99, Overall until every skill is 99, Quest Points below MAX_QP. */
export function openBoards(state: { skills: Readonly<Record<string, number>>; qp: number } | undefined, maxQp?: number,
    expanded = !state || Object.hasOwn(state.skills, 'Slayer')): number {
    const count = expanded ? publicSkills.length : SKILLS.length;
    if (!state) return count + 2;
    const done = expanded ? publicSkills.filter(k => (state.skills[k] ?? 0) >= XP_99).length
        : Object.values(state.skills).filter(xp => xp >= XP_99).length;
    const cap = maxQp ?? (expanded ? hiscores.maxQuestPoints : MAX_QP);
    return Math.max(0, count - done) + Number(done < count) + Number(state.qp < cap);
}

const ledgerNumber = (line: string, key: string): number => {
    const m = new RegExp(`(?:^|\\s)${key}=(-?\\d+)`).exec(line);
    return m ? Number(m[1]) : 0;
};

/** The stage name a log file gives itself: `plan-23-smith-iron-furnace.log` (or `<account>/plan-23-...`) -> `plan-23-smith-iron-furnace`. */
export const fileStage = (file: string): string => file.replace(/^.*[\\/]/, '').replace(/\.(?:log|out)$/, '');

/** One stage's stretch of a log file: a runner attempt (header block) or, in an output, the lines of one stage. */
export interface StageSegment {
    file: string;
    stage: string;
    /** The header's account, or null. */
    account: string | null;
    /** Epoch ms of the header, or of the first LEDGER less its ticks (400 ms a tick); null when the file gives none. */
    time: number | null;
    events: SegmentEvent[];
}

export type SegmentEvent =
    | { kind: 'login' }
    | { kind: 'result'; ticks: number }
    | { kind: 'ledger'; ticks: number; xpGain: number; idle: number; bot: string | null }
    | { kind: 'receipt'; point: StageReceiptPoint };

const LIVE_TICK_MS = 400;

/**
 * The stage segments of one log or output file. A `START <x> <z> <level>` line is a login (packages/core/src/bot/open.ts);
 * a stage with no login line ran on a session carried from the stage before it (live-runner.ts), whose LEDGER line the
 * stage that settles the session prints. RESULT lines count once each (a runner repeats some).
 */
export function parseStageFile(file: string, text: string): StageSegment[] {
    const segments: StageSegment[] = [];
    let cur: StageSegment | null = null;
    let seen = new Set<string>();
    const open = (stage: string, account: string | null, time: number | null) => {
        cur = { file, stage, account, time, events: [] };
        segments.push(cur);
        seen = new Set();
        return cur;
    };
    const segment = (): StageSegment => cur ?? open(fileStage(file), null, null);
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const header = /^=== \[([^\]]+)\] START (\S+)(.*)$/.exec(line);
        if (header) {
            const at = Date.parse(header[1]!);
            const account = /\saccount=(\S+)/.exec(header[3] ?? '');
            open(header[2]!, account ? account[1]! : null, Number.isFinite(at) ? at : null);
            continue;
        }
        const row = /^PLAN_ROW_START (\{.*\})$/.exec(line);
        if (row) {
            let stage: string | undefined;
            try { stage = (JSON.parse(row[1]!) as { stage?: string }).stage; } catch { /* a cut line keeps the segment */ }
            const s = segment();
            // In a runner log the header named the stage already; in an output each new stage starts a segment.
            if (stage && stage !== s.stage) {
                if (s.events.length === 0 && s.time === null) s.stage = stage;
                else open(stage, s.account, null);
            }
            continue;
        }
        if (/^START -?\d+ -?\d+ -?\d+$/.test(line)) { segment().events.push({ kind: 'login' }); continue; }
        if (/^RESULT (?:ok|fail)\b/.test(line)) {
            const s = segment();
            if (seen.has(line)) continue;
            seen.add(line);
            const t = /"ticks":(\d+)|\sticks=(\d+)/.exec(line);
            if (t) s.events.push({ kind: 'result', ticks: Number(t[1] ?? t[2]) });
            continue;
        }
        if (line.startsWith('LEDGER ')) {
            const s = segment();
            const at = /\sat=(\d{12,})/.exec(line);
            const bot = /\sbot=(\S+)/.exec(line);
            const ticks = ledgerNumber(line, 'ticks');
            if (s.time === null && at) s.time = Number(at[1]) - ticks * LIVE_TICK_MS;
            s.events.push({ kind: 'ledger', ticks, xpGain: ledgerNumber(line, 'xpGain'), idle: ledgerNumber(line, 'idle'), bot: bot ? bot[1]! : null });
            continue;
        }
        const rec = /^STAGE_RECEIPT (\{.*\})$/.exec(line);
        if (rec) {
            try {
                const j = JSON.parse(rec[1]!) as { stage?: string; account?: string; finishedAt?: string; state?: { skills?: Record<string, number>; qp?: number } };
                const finishedAt = j.finishedAt ? Date.parse(j.finishedAt) : NaN;
                if (j.stage && Number.isFinite(finishedAt) && j.state?.skills) {
                    segment().events.push({ kind: 'receipt', point: { stage: j.stage, account: j.account ?? null, finishedAt, skills: j.state.skills, qp: j.state.qp ?? 0 } });
                }
            } catch { /* a cut receipt line is skipped */ }
        }
    }
    return segments;
}

export interface StageRow {
    stage: string;
    /** Logged-in sessions that the stage had a part of. */
    sessions: number;
    ticks: number;
    xpGain: number;
    idle: number;
    boardTicks: number;
    /** Boards open when the stage first started, using the previous receipt for XP and quest points. */
    openBefore: number;
    /** Ticks from sessions that ended with no LEDGER line, counted from RESULT ticks (a lower bound). */
    resultTicks: number;
    files: string[];
}

/**
 * One row a stage, in the order of each stage's first segment. Segments run in time order (a file with no time keeps
 * its place after the file before it). A session's LEDGER ticks, XP and idle ticks go to the stages it ran, by each
 * stage's RESULT ticks in that session (all to the last stage when no RESULT has ticks), so a session carried across
 * stages counts once. A session that ends at a new login with no LEDGER line counts each stage's RESULT ticks.
 * Board-ticks of a stage's part = its ticks x the boards open before that stage, so the ticks that take a board to 99
 * count for that board. With `account`, only that account's segments and LEDGER lines count. A stage with no counted
 * session has no row.
 */
export function stageTable(files: readonly { file: string; text: string }[], opts: { account?: string; maxQp?: number } = {}): StageRow[] {
    const segments: StageSegment[] = [];
    let lastTime = Number.NEGATIVE_INFINITY;
    const order: { s: StageSegment; t: number; i: number }[] = [];
    for (const f of files) {
        for (const s of parseStageFile(f.file, f.text)) {
            if (opts.account && s.account !== null && s.account !== opts.account) continue;
            const t = s.time ?? lastTime;
            lastTime = t;
            order.push({ s, t, i: order.length });
        }
    }
    order.sort((a, b) => a.t - b.t || a.i - b.i);
    for (const o of order) segments.push(o.s);

    const rows = new Map<string, StageRow>();
    let lastReceipt: StageReceiptPoint | undefined;
    const matches = (point: StageReceiptPoint) => !opts.account || point.account === null || point.account === opts.account;
    // A stage's own receipt identifies its board rules, never its starting progress.
    const sets = segments.map(s => {
        for (const e of s.events) if (e.kind === 'receipt' && matches(e.point)) return Object.hasOwn(e.point.skills, 'Slayer');
        return undefined;
    });
    let expanded = sets.find(x => x !== undefined) ?? true;
    const remaining = () => openBoards(lastReceipt, opts.maxQp, expanded);
    const rowOf = (s: StageSegment) => {
        let row = rows.get(s.stage);
        if (!row) {
            row = { stage: s.stage, sessions: 0, ticks: 0, xpGain: 0, idle: 0, boardTicks: 0, openBefore: remaining(), resultTicks: 0, files: [] };
            rows.set(s.stage, row);
        }
        if (!row.files.includes(s.file)) row.files.push(s.file);
        return row;
    };
    // The open session: its parts, one a stage segment, each with its RESULT ticks and the boards open before it.
    type Part = { row: StageRow; results: number; open: number };
    let parts: Part[] = [];
    const flushResultOnly = () => {
        for (const p of parts) {
            if (p.results <= 0) continue;
            p.row.sessions++;
            p.row.ticks += p.results;
            p.row.resultTicks += p.results;
            p.row.boardTicks += p.results * p.open;
        }
        parts = [];
    };
    for (const [index, s] of segments.entries()) {
        expanded = sets[index] ?? expanded;
        const row = rowOf(s);
        let part: Part = { row, results: 0, open: remaining() };
        parts.push(part);
        // After a LEDGER line the session is settled: the RESULT lines that follow it in the segment report that session.
        let settled = false;
        for (const e of s.events) {
            if (e.kind === 'login') {
                parts.pop();
                flushResultOnly();
                part = { row, results: 0, open: part.open };
                parts.push(part);
                settled = false;
            } else if (e.kind === 'result') {
                if (!settled) part.results += e.ticks;
            } else if (e.kind === 'receipt') {
                if (matches(e.point)) lastReceipt = e.point;
            } else if (e.kind === 'ledger') {
                settled = true;
                if (opts.account && e.bot !== null && e.bot !== opts.account) {
                    // Another account's session ended here: its RESULT ticks are not this account's.
                    parts = [];
                    part = { row, results: 0, open: remaining() };
                    parts.push(part);
                    continue;
                }
                const weight = parts.reduce((n, p) => n + p.results, 0);
                const shares = parts.map(p => (weight > 0 ? p.results / weight : p === part ? 1 : 0));
                const counted = new Set<StageRow>();
                parts.forEach((p, i) => {
                    const share = shares[i]!;
                    if (share <= 0) return;
                    const ticks = Math.round(e.ticks * share);
                    p.row.ticks += ticks;
                    p.row.xpGain += Math.round(e.xpGain * share);
                    p.row.idle += Math.round(e.idle * share);
                    p.row.boardTicks += ticks * p.open;
                    if (!counted.has(p.row)) { counted.add(p.row); p.row.sessions++; }
                });
                parts = [];
                part = { row, results: 0, open: remaining() };
                parts.push(part);
            }
        }
    }
    flushResultOnly();
    return [...rows.values()].filter(r => r.sessions > 0);
}

/**
 * The log and output files of a live-run logs folder (the .err files hold no LEDGER lines): the shared files of earlier
 * runs and each account folder's stage logs (stage-logs.ts), named `<account>/<file>`. `accounts` limits the folders.
 */
export function readStageFiles(dir: string, accounts?: readonly string[]): { file: string; text: string }[] {
    return listStageLogFiles(dir, { match: f => /\.(?:log|out)$/.test(f), ...(accounts ? { accounts } : {}) })
        .map(f => ({ file: f.name, text: readFileSync(f.path, 'utf8') }));
}

export function formatStageTable(rows: readonly StageRow[]): string {
    const out = ['| stage | sessions | ticks | of them RESULT-only | xpGain | idle | open boards before | board-ticks | files |', '|---|---:|---:|---:|---:|---:|---:|---:|---|'];
    let ticks = 0, boardTicks = 0;
    for (const r of rows) {
        ticks += r.ticks;
        boardTicks += r.boardTicks;
        out.push(`| ${r.stage} | ${r.sessions} | ${r.ticks} | ${r.resultTicks} | ${r.xpGain} | ${r.idle} | ${r.openBefore} | ${r.boardTicks} | ${r.files.join(' ')} |`);
    }
    out.push(`| **total** | | ${ticks} | | | | | ${boardTicks} | |`);
    return out.join('\n');
}

if (import.meta.main) {
    const argValue = (flag: string) => {
        const i = process.argv.indexOf(flag);
        return i >= 0 ? process.argv[i + 1] : undefined;
    };
    const dir = argValue('--logs') ?? resolve(import.meta.dir, '..', '..', '.practice', 'ironman-live-run', 'logs');
    const account = argValue('--account');
    console.log(formatStageTable(stageTable(readStageFiles(dir, account ? [account] : undefined), account ? { account } : {})));
}
