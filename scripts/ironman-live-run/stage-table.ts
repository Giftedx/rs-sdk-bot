// The per-stage tick table of a strict Ironman live run: logged-in ticks, XP and board-ticks for each stage, from
// every output form of the run in .practice/ironman-live-run/logs: the runner's stage logs (plan-*.log, a
// `=== [time] START <stage> ... ===` header for each attempt) and the outputs of manual and resume runs
// (manual-*.out, resume-*.out, finish-*.out), which have no header. A LEDGER line closes each logged-in session
// (packages/core/src/ledger.ts formatLedger); the session counts for the stage that the last header or
// PLAN_ROW_START line named, or for the file's own name when none did. A runner attempt with no LEDGER line counts
// the ticks of its distinct RESULT lines (column "of them RESULT-only"): a lower bound, because a RESULT holds only
// its worker's ticks.
// Board-ticks of a session = its ticks x the boards open at its end (AGENTS.md: the multi-hiscore speedrun). The open
// boards come from the last STAGE_RECEIPT that finished before the session's LEDGER: 19 skills open below 99, Overall
// open until all 19 are 99, Quest Points open below MAX_QP.
// Usage: bun scripts/ironman-live-run/stage-table.ts [--account IronHaggis] [--logs <dir>]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { MAX_QP } from '../../packages/planner/src/haggis/model';

export const XP_99 = xpForLevel(99);
export const BOARD_COUNT = 21;
const SKILL_COUNT = 19;

export interface StageSession {
    file: string;
    stage: string;
    ticks: number;
    xpGain: number;
    idle: number;
    /** Epoch ms of the LEDGER line (`at=`), or null. */
    at: number | null;
    /** The account of the LEDGER line (`bot=`), or null. */
    bot: string | null;
    /**
     * `ledger`: a LEDGER line. `result`: a runner attempt with no LEDGER line, counted from its RESULT ticks (a lower
     * bound: the RESULT counts only the worker's own ticks).
     */
    source: 'ledger' | 'result';
}

export interface StageReceiptPoint {
    account: string | null;
    stage: string;
    finishedAt: number;
    skills: Record<string, number>;
    qp: number;
}

/** The boards open for an account state: skills below 99, Overall until every skill is 99, Quest Points below MAX_QP. */
export function openBoards(state: { skills: Readonly<Record<string, number>>; qp: number } | undefined, maxQp = MAX_QP): number {
    if (!state) return BOARD_COUNT;
    const done = Object.values(state.skills).filter(xp => xp >= XP_99).length;
    const overallDone = done >= SKILL_COUNT ? 1 : 0;
    const qpDone = state.qp >= maxQp ? 1 : 0;
    return Math.max(0, BOARD_COUNT - done - overallDone - qpDone);
}

const ledgerNumber = (line: string, key: string): number => {
    const m = new RegExp(`(?:^|\\s)${key}=(-?\\d+)`).exec(line);
    return m ? Number(m[1]) : 0;
};

/** The stage name a log file gives itself: `plan-23-smith-iron-furnace.log` -> `plan-23-smith-iron-furnace`. */
export const fileStage = (file: string): string => file.replace(/\.(?:log|out)$/, '');

/** The logged-in sessions and stage receipts of one log or output file. */
export function parseStageFile(file: string, text: string): { sessions: StageSession[]; receipts: StageReceiptPoint[] } {
    const sessions: StageSession[] = [];
    const receipts: StageReceiptPoint[] = [];
    let stage = fileStage(file);
    // The open runner attempt (a header block): its LEDGER count and its distinct RESULT ticks.
    let attempt: { at: number | null; bot: string | null; ledgers: number; results: Set<string>; ticks: number; stage: string } | null = null;
    const closeAttempt = () => {
        if (attempt && attempt.ledgers === 0 && attempt.ticks > 0) {
            sessions.push({ file, stage: attempt.stage, ticks: attempt.ticks, xpGain: 0, idle: 0, at: attempt.at, bot: attempt.bot, source: 'result' });
        }
        attempt = null;
    };
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        const header = /^=== \[([^\]]+)\] START (\S+)(.*)$/.exec(line);
        if (header) {
            closeAttempt();
            stage = header[2]!;
            const at = Date.parse(header[1]!);
            const bot = /\saccount=(\S+)/.exec(header[3] ?? '');
            attempt = { at: Number.isFinite(at) ? at : null, bot: bot ? bot[1]! : null, ledgers: 0, results: new Set(), ticks: 0, stage };
            continue;
        }
        if (attempt && /^RESULT (?:ok|fail)\b/.test(line) && !attempt.results.has(line)) {
            attempt.results.add(line);
            const t = /"ticks":(\d+)|\sticks=(\d+)/.exec(line);
            if (t) attempt.ticks += Number(t[1] ?? t[2]);
        }
        const row = /^PLAN_ROW_START (\{.*\})$/.exec(line);
        if (row) {
            try { stage = (JSON.parse(row[1]!) as { stage?: string }).stage ?? stage; } catch { /* a cut line keeps the stage */ }
            continue;
        }
        if (line.startsWith('LEDGER ')) {
            const at = /\sat=(\d{12,})/.exec(line);
            const bot = /\sbot=(\S+)/.exec(line);
            if (attempt) attempt.ledgers++;
            sessions.push({ source: 'ledger',
                file, stage, ticks: ledgerNumber(line, 'ticks'), xpGain: ledgerNumber(line, 'xpGain'), idle: ledgerNumber(line, 'idle'),
                at: at ? Number(at[1]) : null, bot: bot ? bot[1]! : null,
            });
            continue;
        }
        const rec = /^STAGE_RECEIPT (\{.*\})$/.exec(line);
        if (rec) {
            try {
                const j = JSON.parse(rec[1]!) as { stage?: string; account?: string; finishedAt?: string; state?: { skills?: Record<string, number>; qp?: number } };
                const finishedAt = j.finishedAt ? Date.parse(j.finishedAt) : NaN;
                if (j.stage && Number.isFinite(finishedAt) && j.state?.skills) {
                    receipts.push({ stage: j.stage, account: j.account ?? null, finishedAt, skills: j.state.skills, qp: j.state.qp ?? 0 });
                }
            } catch { /* a cut receipt line is skipped */ }
        }
    }
    closeAttempt();
    return { sessions, receipts };
}

export interface StageRow {
    stage: string;
    sessions: number;
    ticks: number;
    xpGain: number;
    idle: number;
    boardTicks: number;
    /** Open boards at the stage's first session. */
    openAtStart: number;
    /** Ticks from runner attempts with no LEDGER line (StageSession source `result`). */
    resultTicks: number;
    files: string[];
}

/**
 * One row a stage, in the order of each stage's first session; sessions with no time keep their file order. With
 * `account`, only that account's sessions count (LEDGER `bot=`).
 */
export function stageTable(files: readonly { file: string; text: string }[], opts: { account?: string; maxQp?: number } = {}): StageRow[] {
    const maxQp = opts.maxQp ?? MAX_QP;
    const sessions: StageSession[] = [];
    const receipts: StageReceiptPoint[] = [];
    for (const f of files) {
        const r = parseStageFile(f.file, f.text);
        // A session with no bot= field counts for any account (an older LEDGER line).
        sessions.push(...r.sessions.filter(x => !opts.account || x.bot === null || x.bot === opts.account));
        receipts.push(...r.receipts.filter(x => !opts.account || x.account === null || x.account === opts.account));
    }
    receipts.sort((a, b) => a.finishedAt - b.finishedAt);
    const stateAt = (at: number | null) => {
        if (at === null) return undefined;
        let last: StageReceiptPoint | undefined;
        for (const r of receipts) {
            if (r.finishedAt > at) break;
            last = r;
        }
        return last;
    };
    const timed = sessions.map((s, i) => ({ s, i })).sort((a, b) => (a.s.at ?? Number.MAX_SAFE_INTEGER) - (b.s.at ?? Number.MAX_SAFE_INTEGER) || a.i - b.i);
    const rows = new Map<string, StageRow>();
    for (const { s } of timed) {
        const open = openBoards(stateAt(s.at), maxQp);
        let row = rows.get(s.stage);
        if (!row) {
            row = { stage: s.stage, sessions: 0, ticks: 0, xpGain: 0, idle: 0, boardTicks: 0, openAtStart: open, resultTicks: 0, files: [] };
            rows.set(s.stage, row);
        }
        row.sessions++;
        row.ticks += s.ticks;
        if (s.source === 'result') row.resultTicks += s.ticks;
        row.xpGain += s.xpGain;
        row.idle += s.idle;
        row.boardTicks += s.ticks * open;
        if (!row.files.includes(s.file)) row.files.push(s.file);
    }
    return [...rows.values()];
}

/** The log and output files of a live-run logs folder (the .err files hold no LEDGER lines). */
export function readStageFiles(dir: string): { file: string; text: string }[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
        .filter(f => /\.(?:log|out)$/.test(f))
        .sort()
        .map(file => ({ file, text: readFileSync(join(dir, file), 'utf8') }));
}

export function formatStageTable(rows: readonly StageRow[]): string {
    const out = ['| stage | sessions | ticks | of them RESULT-only | xpGain | idle | open boards | board-ticks | files |', '|---|---:|---:|---:|---:|---:|---:|---:|---|'];
    let ticks = 0, boardTicks = 0;
    for (const r of rows) {
        ticks += r.ticks;
        boardTicks += r.boardTicks;
        out.push(`| ${r.stage} | ${r.sessions} | ${r.ticks} | ${r.resultTicks} | ${r.xpGain} | ${r.idle} | ${r.openAtStart} | ${r.boardTicks} | ${r.files.join(' ')} |`);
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
    console.log(formatStageTable(stageTable(readStageFiles(dir), account ? { account } : {})));
}
