// The per-stage tick table of a strict Ironman live run: logged-in ticks, relogs, XP and board-ticks for each stage, from
// the logs in .practice/ironman-live-run/logs.
//   - The logs of the account's own folder (<account>/plan-*.log) join into one clock, the clock of the race
//     (stage-clock.ts joinLogs): the STAGE_LEDGER and LEDGER lines give each tick to the stage that took it.
//   - The shared plan-*.log of earlier runs and the outputs of manual and resume runs (manual-*.out, resume-*.out,
//     finish-*.out) have no such lines. There a LEDGER line closes each logged-in session, and stageTable divides its
//     ticks among the stages of the session by their RESULT ticks. A session with no LEDGER line counts its RESULT ticks,
//     a lower bound. The table marks each row that has such ticks as an estimate.
// In a shared log a `=== [time] START <stage> ... ===` header starts each attempt. An output has no header: there each
// PLAN_ROW_START line starts a stage, and a file with none counts for its own name.
// Board-ticks of a stage = its ticks, plus 6 for each relog, x the boards open before it, from the last STAGE_RECEIPT
// before the stage. A receipt listing Slayer identifies the expanded public hiscores. The ticks that take a board to 99
// count for that board.
// Usage: bun scripts/ironman-live-run/stage-table.ts <account> [--logs <dir>]
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { countText, joinLogs, stageLogNames, sumParts } from './stage-clock';
import { oneName, Refusal, runTool, toolArgs } from '../../packages/core/src/known-name';
import { mainCheckout } from '../../packages/core/src/heavy-admission';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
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
// A stage plays some ticks before its ledger starts and after its STAGE_LEDGER line.
const LEDGER_SLACK = 20;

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
    /** The logins of the stage after the first login of the run; null for a file that does not show them. */
    relogs: number | null;
    /** The XP between the receipt before the stage and its own; null without both. */
    xpGain: number | null;
    /** The idle ticks that the ledger lines of the stage tell; null when no line does. */
    idle: number | null;
    /** The ticks that these lines cover, when that is less than the ticks of the stage. */
    idleOf?: number;
    boardTicks: number;
    /** Boards open when the stage first started, using the previous receipt for XP and quest points. */
    openBefore: number;
    /** Ticks from sessions that ended with no LEDGER line, counted from RESULT ticks (a lower bound). */
    resultTicks: number;
    files: string[];
    /** Why the ticks are an estimate; undefined when the lines of the logs give them. */
    estimate?: string;
}

/** The stage of a log in the folder of its account, or null. The sessions of such a log are those of one account. */
const ownLog = (file: string): { folder: string; stage: string } | null => {
    const m = /^([^/]+)\/([^/]+)$/.exec(file);
    return m && stageLogNames([m[2]!]).length ? { folder: m[1]!, stage: fileStage(file) } : null;
};

/** The rows of one account folder, on the clock of the race. `receipts` are in the order of their time. */
function joinedRows(files: readonly { file: string; text: string }[], receipts: readonly StageReceiptPoint[], maxQp?: number): (StageRow & { at: number })[] {
    const log = joinLogs(files.map(f => ({ stage: fileStage(f.file), count: countText(f.text) })));
    return [...Map.groupBy(log.parts, p => p.stage)].map(([stage, parts]) => {
        const { ticks, logins, relogs, split } = sumParts(parts), at = Math.min(...parts.map(p => p.at));
        const mine = receipts.findLastIndex(r => r.stage === stage), own = receipts[mine], before = receipts[mine - 1];
        const openBefore = openBoards(receipts.findLast(r => r.finishedAt <= at), maxQp, Object.hasOwn((own ?? receipts[0])?.skills ?? { Slayer: 0 }, 'Slayer'));
        const xp = (r: StageReceiptPoint) => Object.values(r.skills).reduce((n, x) => n + x, 0);
        return {
            stage, at, ticks, relogs, openBefore, resultTicks: 0, sessions: logins + parts.filter(p => !p.logins && p.ticks > 0).length,
            xpGain: own && before ? xp(own) - xp(before) : null, idle: split?.idle ?? null, boardTicks: (ticks + RELOG_PENALTY_TICKS * relogs) * openBefore,
            files: files.filter(f => fileStage(f.file) === stage).map(f => f.file),
            ...split && split.ticks < ticks - LEDGER_SLACK ? { idleOf: split.ticks } : {},
            ...log.stages.get(stage)!.sure ? {} : { estimate: 'a session has no end line' },
        };
    });
}

/**
 * One row a stage, in the order played. The logs of an account folder give the ticks of the race clock (joinedRows); each
 * other file gives an estimate (sharedRows). A stage with files of both kinds has one row with the sum, as an estimate.
 */
export function stageTable(files: readonly { file: string; text: string }[], opts: { account?: string; maxQp?: number } = {}): StageRow[] {
    const mine = (folder: string) => !opts.account || folder.toLowerCase() === opts.account.toLowerCase();
    const own = files.filter(f => { const log = ownLog(f.file); return log && mine(log.folder); }), rest = files.filter(f => !f.file.includes('/'));
    const receipts = files.flatMap(f => parseStageFile(f.file, f.text)).flatMap(s => s.events.flatMap(e => e.kind === 'receipt' ? [e.point] : []))
        .filter(r => !opts.account || r.account === null || r.account === opts.account).sort((a, b) => a.finishedAt - b.finishedAt);
    const rows: (StageRow & { at: number })[] = [...Map.groupBy(own, f => ownLog(f.file)!.folder).values()].flatMap(list => joinedRows(list, receipts, opts.maxQp));
    for (const old of sharedRows(rest, opts)) {
        const row = rows.find(r => r.stage === old.stage);
        if (!row) { rows.push(old); continue; }
        for (const k of ['sessions', 'ticks', 'boardTicks', 'resultTicks'] as const) row[k] += old[k];
        Object.assign(row, { at: Math.min(row.at, old.at), openBefore: old.openBefore, idle: (row.idle ?? 0) + (old.idle ?? 0), estimate: old.estimate, files: [...old.files, ...row.files] });
    }
    return rows.sort((a, b) => a.at - b.at).filter(r => r.sessions > 0).map(({ at: _, ...row }) => row);
}

/**
 * The rows of the logs that hold no STAGE_LEDGER line. Segments run in time order (a file with no time keeps
 * its place after the file before it). A session's LEDGER ticks, XP and idle ticks go to the stages it ran, by each
 * stage's RESULT ticks in that session (all to the last stage when no RESULT has ticks), so a session carried across
 * stages counts once. A session that ends at a new login with no LEDGER line counts each stage's RESULT ticks.
 * Board-ticks of a stage's part = its ticks x the boards open before that stage, so the ticks that take a board to 99
 * count for that board. With `account`, only that account's segments and LEDGER lines count. A stage with no counted
 * session has no row.
 */
function sharedRows(files: readonly { file: string; text: string }[], opts: { account?: string; maxQp?: number }): (StageRow & { at: number })[] {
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

    type Row = StageRow & { at: number; xpGain: number; idle: number };
    const rows = new Map<string, Row>();
    let lastReceipt: StageReceiptPoint | undefined;
    const matches = (point: StageReceiptPoint) => !opts.account || point.account === null || point.account === opts.account;
    // A stage's own receipt identifies its board rules, never its starting progress.
    const sets = segments.map(s => {
        for (const e of s.events) if (e.kind === 'receipt' && matches(e.point)) return Object.hasOwn(e.point.skills, 'Slayer');
        return undefined;
    });
    let expanded = sets.find(x => x !== undefined) ?? true;
    const remaining = () => openBoards(lastReceipt, opts.maxQp, expanded);
    const rowOf = (s: StageSegment, at: number) => {
        let row = rows.get(s.stage);
        if (!row) {
            row = { stage: s.stage, at, sessions: 0, ticks: 0, relogs: null, xpGain: 0, idle: 0, boardTicks: 0, openBefore: remaining(), resultTicks: 0, files: [], estimate: 'the RESULT lines divide its sessions' };
            rows.set(s.stage, row);
        }
        if (!row.files.includes(s.file)) row.files.push(s.file);
        return row;
    };
    // The open session: its parts, one a stage segment, each with its RESULT ticks and the boards open before it.
    type Part = { row: Row; results: number; open: number };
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
        const row = rowOf(s, order[index]!.t);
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

/** The board clock of some Quest Points. `exact` is false when only the end of `stage` tells it, and then it is no later than `clock`. */
export interface QuestFinish { qp: number; clock: number; exact: boolean; stage: string }
/**
 * The two times of the Quest Points board from the logs of an account folder: the tick that reached the 147 points of our
 * score, and the last point, which the public list shows. A QUEST_POINTS line tells the tick. A log without one tells only the points at the
 * end of a stage.
 */
export function questFinishes(files: readonly { file: string; text: string }[], account: string, scored: number = hiscores.maxQuestPoints): { scored: QuestFinish | null; last: QuestFinish | null } {
    const own = files.filter(f => ownLog(f.file)?.folder.toLowerCase() === account.toLowerCase());
    const log = joinLogs(own.map(f => ({ stage: fileStage(f.file), count: countText(f.text) })));
    const ends = own.flatMap(f => parseStageFile(f.file, f.text)).flatMap(s => s.events.flatMap(e => e.kind === 'receipt' ? [e.point] : [])).sort((a, b) => a.finishedAt - b.finishedAt)
        .flatMap(r => { const stage = log.stages.get(r.stage); return stage ? [{ qp: r.qp, clock: stage.end, stage: r.stage }] : []; });
    const at = (qp: number): QuestFinish | null => {
        const end = ends.find(e => e.qp >= qp), line = log.points.find(p => p.qp >= qp);
        if (line && (!end || line.clock <= end.clock)) return { qp, clock: line.clock, exact: true, stage: line.stage };
        return end ? { qp, clock: end.clock, exact: false, stage: end.stage } : null;
    };
    const most = Math.max(0, ...ends.map(e => e.qp), ...log.points.map(p => p.qp));
    return { scored: at(scored), last: most ? at(most) : null };
}
/** The two times of `questFinishes` as one line. */
export function formatQuestFinishes({ scored, last }: ReturnType<typeof questFinishes>): string {
    const text = (f: QuestFinish) => f.exact ? `at ${f.clock} in ${f.stage}` : `no later than ${f.clock}, the end of ${f.stage}`;
    const ours = `Quest Points on our score (${hiscores.maxQuestPoints}): ${scored ? text(scored) : 'open'}`;
    return `${ours}. On the public list: ${last ? `${last.qp} points ${text(last)}` : 'no point yet'}.`;
}

/** The table, with the clock of the run in its first line. */
export function formatStageTable(rows: readonly StageRow[]): string {
    const sum = (of: 'ticks' | 'relogs' | 'boardTicks') => rows.reduce((n, r) => n + (r[of] ?? 0), 0), ticks = sum('ticks'), relogs = sum('relogs'), guess = rows.filter(r => r.estimate).length;
    return [
        `${rows.length} stage${rows.length === 1 ? '' : 's'}, ${ticks} ticks + ${RELOG_PENALTY_TICKS} x ${relogs} relog${relogs === 1 ? '' : 's'} = ${ticks + RELOG_PENALTY_TICKS * relogs} on the board clock${guess ? `. ${guess} ${guess === 1 ? 'row is an estimate' : 'rows are estimates'}, so the clock is one too` : ''}`,
        '',
        '| stage | ticks | relogs | open boards before | board-ticks | xpGain | idle | estimate |', '|---|---:|---:|---:|---:|---:|---:|---|',
        ...rows.map(r => `| ${r.stage} | ${r.ticks} | ${r.relogs ?? '-'} | ${r.openBefore} | ${r.boardTicks} | ${r.xpGain ?? '-'} | ${r.idle === null ? '-' : r.idleOf ? `${r.idle} of ${r.idleOf}` : r.idle} | ${r.estimate ? `${r.estimate}: ${r.files.join(' ')}` : ''} |`),
        `| **total** | ${ticks} | ${relogs} | | ${sum('boardTicks')} | | | |`,
    ].join('\n');
}

if (import.meta.main) {
    await runTool(() => {
        const args = toolArgs({ values: ['--account', '--logs'], switches: ['--help'] });
        const dir = args.value('--logs') ?? join(mainCheckout(resolve(import.meta.dir, '..', '..')), '.practice', 'ironman-live-run', 'logs');
        if (args.has('--help')) return console.log('Shows the ticks, the relogs and the board-ticks of each stage of one run.\nUsage: bun scripts/ironman-live-run/stage-table.ts <account> [--logs <dir>]');
        const files = readStageFiles(dir);
        const known = [...new Set(files.flatMap(f => ownLog(f.file)?.folder ?? parseStageFile(f.file, f.text).flatMap(s => s.account ?? [])))].sort();
        const account = oneName('account', [...args.list('--account'), ...args.names], known) ?? (known.length === 1 ? known[0] : undefined);
        if (!account) throw new Refusal(`Give an account: ${known.join(', ') || `${dir} has no stage log`}`);
        console.log(`${account}: ${formatStageTable(stageTable(files, { account }))}\n\n${formatQuestFinishes(questFinishes(files, account))}`);
    });
}
