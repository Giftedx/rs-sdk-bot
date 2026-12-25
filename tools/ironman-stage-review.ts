// The stage review of one plan row: what each Iron Man account that played the row spent on it, beside practice. The first
// lines have the cost of each run: ticks, open boards, board ticks and what the ticks went to. Then the practice ticks.
// It reads the main checkout's run data (a worktree has its own empty .practice folder):
//   - stage logs .practice/ironman-live-run/logs/<account>/<stage>.log and the shared logs/<stage>.log of earlier runs,
//                joined into the clock of the race (scripts/ironman-live-run/stage-clock.ts): ticks, logins and ledger split of
//                each attempt
//   - receipts   .practice/ironman-live-run/receipts/<account>/<stage>-<time>.json (live-runner.ts writeReceipt): the
//                start, finish and pass of each attempt
//   - practice   the row in scripts/ironman-live-run/practice-ticks.json, the hosted route-chain reports in
//                .practice/route-runs/ (tools/route-runs.ts) and the local bench rows of
//                .practice/sim/aio-bench/last.json for extra:route:ironman-plan-stages:<nn>-<row>
//   - tick records .practice/ticks/<script>/<account>-<startedAt>.ticks.ndjson.gz (packages/core/src/tick-record.ts) with
//                ticks of an attempt, cut at their row marks: commands, commands per tick, refused commands and the
//                longest waits of the row alone
//   - model      the realistic ticks of the row in the account's own order (plan-stages.ts planRowTicks), an estimate
// It prints the practice bench command that records the row's packet counts (BENCH_PACKET_COUNTS=1 with --profile) and,
// with --packets <dir>, sums the packets-*.jsonl files of such a run. A route-chain trace folder holds a whole segment,
// which can carry several rows in several sessions: the sum then counts only the drains of the row's ticks, cut at the
// session ends and row checkpoints of the segment log (segmentRowPieces).
//
// With --measure it also prints the row measure (tools/ironman-row-measure.ts) of each attempt: the live tick records of
// each account, and the bench tick records of the traced hosted route-chain runs in .practice/route-runs/ (route-chain.ts
// --trace writes them to trace/<segment>/ticks/) or the folders given with --trace. Per attempt: the board cost, the
// phases with ticks, commands, idle split and packets, the floor of each phase, the waste above it, and bench against live.
//
// The ready rule has two checks (READY_CHECK and READY_ROW lines, tools/ironman-row-measure.ts codeCheck).
//   code    each phase of each attempt passes when its ticks that code can cut (bot waits, refused commands, commands
//           with no effect) are within max(10%, 20 t) of its floor. Ticks above the floor that code cannot cut (server
//           chance timers, combat hit rolls, walks above the path floor) do not fail it: the line names them.
//   method  the reviewer records in ready-rows.json ("method") the evidence that the method is the best measured option
//           for the uncuttable ticks (tool, gear, site, order). scripts/ironman-live-run/ready-gate.ts refuses a row
//           with no method.
// READY_ROW prints the board cost of each attempt and their spread, so luck does not read as waste.
//
// Units. Every tick count comes from a tick record, a stage log or a practice report, never from wall time (a live tick
// is 400 ms, LIVE_TICK_MS in packages/core/src/websocket-proxy.ts, and a lockstep bench tick has no fixed length). The
// one wall time the tool prints is the offline gap between the sessions of an attempt, in seconds, which costs no
// board tick.
//
// With --shared (no row) it adds up the waste of every row of the plan order by part of the shared code (the walker,
// shop buying, quest steps, banking, combat, gather), over the live tick records of the Iron Man run accounts and the
// bench records of the traced runs, ranked by board-ticks (ironman-row-measure.ts sharedReport). It also counts the
// causes that the stage logs and the route-chain segment logs name: route-service timeouts, no route, quest step
// retries, shops at stock 0, depleted spawns, contested spots and waits offline.
//
// Usage: bun tools/ironman-stage-review.ts <row> [<account>...] [--root <checkout>] [--packets <dir>]
//          [--measure] [--trace <dir>]...
//        bun tools/ironman-stage-review.ts --shared [<account>...] [--root <checkout>] [--trace <dir>]...
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { constants as zlibConstants, createGunzip } from 'node:zlib';
import { freeGB, mainCheckout } from '../packages/core/src/heavy-admission';
import { oneName, Refusal, runTool, toolArgs, unknownName, type ToolArgs } from '../packages/core/src/known-name';
import { stageRowId } from '../scripts/ironman-live-run/ready-gate';
import { PROTECTED_IRONMAN_ACCOUNTS } from '../packages/core/src/ironman-ground-gate';
import { RELOG_PENALTY_TICKS } from '../packages/core/src/relog-cost';
import { playedStages, sumParts, type JoinedLogs, type StagePart, type TickSplit } from '../scripts/ironman-live-run/stage-clock';
import { listStageLogFiles, stageLogsFor } from '../scripts/ironman-live-run/stage-logs';
import { ironmanAccounts } from './live-rows';
import { openBoardsAt, PRACTICE_TICKS_FILE, TICK_MS, type PracticeTicks } from './race-read';
import { measureReport, measureSpan, opcodeName, rowSpans, sharedReport, stateFolder, type Attempt as MeasureAttempt, type LogCause, type PathSteps, type RowMeasure, type Span } from './ironman-row-measure';

export interface Receipt { stage: string; account: string; startedAt: string; finishedAt: string; pass: boolean; exitCode?: number | null }

/** One attempt of a stage in a stage log: the lines from its `=== [time] START <stage> account=<a>` header to the next header. */
export interface Attempt { stage: string; account: string; startedAt: string; text: string }

const HEADER = /^=== \[([^\]]+)\] START (\S+) account=(\S+)/;

/** The attempts of `account` at the stages of `row` in a stage log's text, in log order. */
export function logAttempts(text: string, row: string, account: string): Attempt[] {
    const out: Attempt[] = [];
    let cur: Attempt | null = null;
    const want = account.toLowerCase();
    for (const line of text.split(/\r?\n/)) {
        const h = HEADER.exec(line);
        if (h) {
            cur = stageRowId(h[2]!) === row && h[3]!.toLowerCase() === want ? { stage: h[2]!, account: h[3]!, startedAt: h[1]!, text: line } : null;
            if (cur) out.push(cur);
            continue;
        }
        if (cur) cur.text += `\n${line}`;
    }
    return out;
}

/**
 * The longest idle stretches of the sessions that an account opened and closed in an attempt, longest first:
 * `<ticks>@t<session tick>(<x>,<z>)`. The LEDGER line of a session from the stage before tells of that stage too.
 */
export function longestIdles(text: string, account: string): string[] {
    const want = account.toLowerCase(), out: { ticks: number; text: string }[] = [];
    let fresh = false;
    for (const l of text.split(/\r?\n/)) {
        if (/^START -?\d+ -?\d+ \d+\s*$/.test(l)) { fresh = true; continue; }
        if (!/^LEDGER ticks=\d+/.test(l) || (/ bot=(\S+)/.exec(l)?.[1]?.toLowerCase() ?? want) !== want) continue;
        // longestIdle=16@t2(3222,3222),1@t1(3094,3106): the commas inside a tile are not separators.
        if (fresh) out.push(...[...(/ longestIdle=(\S+)/.exec(l)?.[1] ?? '').matchAll(/(\d+)@t\d+(?:\(-?\d+,-?\d+\))?/g)].map(m => ({ ticks: Number(m[1]), text: m[0] })));
        fresh = false;
    }
    return out.sort((a, b) => b.ticks - a.ticks).map(i => i.text);
}

export interface RecordView {
    file: string; script: string; ticks: number; commands: number; perTick: number;
    refused: { count: number; top: [string, number][] };
    noResult: number;
    /** The same command sent again within 2 ticks of itself: the first one had no effect the worker saw. */
    repeats: { count: number; top: [string, number][] };
    /** The longest stretches with no command, longest first: ticks, from tick, to tick, the command after. */
    waits: { ticks: number; from: number; to: number; next: string }[];
    cut: boolean; complete: boolean;
}

/**
 * Calls `fn` with each line of a tick record in order. It reads the gzip file in chunks and holds one partial line, never
 * the whole text: a chain segment's record can hold hundreds of MB of JSON. A record still being written ends at its last
 * whole line, and it is not complete.
 */
export async function forEachRecordLine(file: string, fn: (line: any) => void): Promise<{ complete: boolean }> {
    const decoder = new TextDecoder();
    let rest = '', complete = false, stopped = false, cut = false;
    const take = (text: string, last: boolean) => {
        const parts = (rest + text).split('\n');
        rest = last ? '' : parts.pop()!;
        for (const l of parts) {
            if (!l) continue;
            let line: any;
            try { line = JSON.parse(l); } catch { stopped = true; return; }
            if (line?.k === 'end') complete = true;
            if (line?.k === 'cut') cut = true;
            fn(line);
        }
    };
    const input = createReadStream(file);
    try {
        for await (const chunk of input.pipe(createGunzip({ finishFlush: zlibConstants.Z_SYNC_FLUSH }))) {
            take(decoder.decode(chunk as Uint8Array, { stream: true }), false);
            if (stopped) break;
        }
    } catch {
        // A record still being written has no gzip end: its whole lines are read.
    } finally {
        input.destroy();
    }
    if (!stopped) take(decoder.decode(), true);
    return { complete: complete && !cut && !stopped };
}

/** The free memory under which a measure refuses to start: live runs stop below 4.5 GB, and a measure can use several. */
export const MEASURE_FREE_GB = 8;

/** The refusal of a measure when free memory is under MEASURE_FREE_GB, or null. */
export function measureMemoryRefusal(free = freeGB()): string | null {
    return free < MEASURE_FREE_GB
        ? `MEASURE refused: ${free.toFixed(1)} GB of memory is free, and a measure starts only with ${MEASURE_FREE_GB} GB free (live runs stop below 4.5 GB). Stop other heavy jobs and run it again.`
        : null;
}

const commandName = (a: any): string => String(a?.type ?? 'unknown');

/** Commands, refusals, repeats and waits of one tick record (tick-record.ts lines: meta, s, p, a, r, cut, end), or of its ticks from `span.from` to `span.to`. */
export function recordView(file: string, lines: readonly any[], complete: boolean, topN = 5, span?: { from: number; to: number }): RecordView {
    const meta = lines.find(l => l.k === 'meta');
    const actions = lines.filter(l => l.k === 'a' && (!span || l.t >= span.from && l.t < span.to));
    const results = new Map<number, any>(lines.filter(l => l.k === 'r').map(l => [l.i, l.r]));
    const end = lines.find(l => l.k === 'end');
    const lastTick = Math.max(0, ...lines.map(l => (typeof l.t === 'number' ? l.t : 0)));
    const from = span?.from ?? 0, to = span?.to ?? (typeof end?.ticks === 'number' ? end.ticks : lastTick), ticks = to - from;
    const count = (keys: string[]) => {
        const m = new Map<string, number>();
        for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
        return [...m].sort((a, b) => b[1] - a[1]).slice(0, topN);
    };
    const refusedKeys: string[] = [];
    let noResult = 0;
    for (const a of actions) {
        const r = results.get(a.i);
        if (r === undefined) { noResult++; continue; }
        if (r?.success === false) refusedKeys.push(`${commandName(a.a)}: ${String(r.message ?? '').slice(0, 80)}${r.phase ? ` [${r.phase}]` : ''}`);
    }
    const repeatKeys: string[] = [];
    const lastSeen = new Map<string, number>();
    for (const a of actions) {
        const { reason: _reason, ...body } = (a.a ?? {}) as Record<string, unknown>;
        const key = JSON.stringify(body);
        const prev = lastSeen.get(key);
        if (prev !== undefined && a.t - prev <= 2) repeatKeys.push(commandName(a.a));
        lastSeen.set(key, a.t);
    }
    const waits: RecordView['waits'] = [];
    let prevTick = from;
    for (const a of actions) {
        if (a.t - prevTick > 1) waits.push({ ticks: a.t - prevTick, from: prevTick, to: a.t, next: commandName(a.a) });
        prevTick = a.t;
    }
    if (to - prevTick > 1) waits.push({ ticks: to - prevTick, from: prevTick, to, next: to < lastTick ? 'the end of the row' : end ? `end (${end.reason})` : 'record end' });
    waits.sort((a, b) => b.ticks - a.ticks);
    return {
        file, script: String(meta?.script ?? '?'), ticks, commands: actions.length, perTick: ticks > 0 ? actions.length / ticks : 0,
        refused: { count: refusedKeys.length, top: count(refusedKeys) }, noResult,
        repeats: { count: repeatKeys.length, top: count(repeatKeys) },
        waits: waits.slice(0, topN), cut: lines.some(l => l.k === 'cut'), complete,
    };
}

const KEPT_LINES = new Set(['meta', 'm', 'a', 'r', 'cut', 'end']);

/**
 * The stretches of `row` in a tick record, each with its own commands and waits. The marks of the record cut it: a session
 * goes on over the end of a stage. A record with no row mark is all of the row when `whole`, and else none of it.
 */
export async function rowRecordViews(file: string, name: string, row: string, whole: boolean): Promise<{ from: number; to: number; view: RecordView }[]> {
    const lines: any[] = [];
    let first: number | undefined, last = 0;
    const { complete } = await forEachRecordLine(file, l => {
        if (typeof l.t === 'number') last = Math.max(last, l.t);
        if (l.k === 's' || l.k === 'p') first ??= l.t;
        else if (KEPT_LINES.has(l.k)) lines.push(l);
    });
    lines.push(...first === undefined ? [] : [{ k: 's', t: first }], { k: 'last', t: last });
    const spans = rowSpans(lines), marked = spans.some(s => s.row !== null);
    return spans.filter(s => marked ? s.row === row : whole).map(s => ({ from: s.from, to: s.to, view: recordView(name, lines, complete, 5, s) }));
}

/** The tick records of an account with ticks from `fromMs` to `toMs`: the name holds the start (tick-record.ts), and the last write is the end. */
export function recordsIn(ticksRoot: string, account: string, fromMs: number, toMs: number): string[] {
    if (!existsSync(ticksRoot)) return [];
    const prefix = `${account.toLowerCase()}-`;
    const out: { file: string; at: number }[] = [];
    for (const dir of readdirSync(ticksRoot)) {
        const full = join(ticksRoot, dir);
        if (!statSync(full).isDirectory()) continue;
        for (const f of readdirSync(full)) {
            if (!f.startsWith(prefix) || !f.endsWith('.ticks.ndjson.gz')) continue;
            const at = Number(f.slice(prefix.length, -'.ticks.ndjson.gz'.length));
            if (Number.isFinite(at) && at <= toMs && statSync(join(full, f)).mtimeMs >= fromMs) out.push({ file: join(full, f), at });
        }
    }
    return out.sort((a, b) => a.at - b.at).map(r => r.file);
}

/** A practice time of a row. `at` is when it was played, in epoch ms; null when nothing tells it. */
export interface PracticeRow { source: string; at: number | null; ok: boolean; ticks: number | null; idle?: number; ledgerTicks?: number; cached?: boolean }

/** When the segment of a report row was played: the newest session end in its log. A cached row keeps the log of the run that played it. */
function segmentPlayedAt(seedDir: string, key: string | undefined): number | null {
    const log = join(seedDir, `${key?.split(':').at(-1)}.log`);
    const ends = existsSync(log) ? [...readFileSync(log, 'utf8').matchAll(/^LEDGER .*\bat=(\d{12,})/gm)].map(m => Number(m[1])) : [];
    return ends.length ? Math.max(...ends) : null;
}

/** The rows of a plan row in the `most` newest of the downloaded hosted route-chain runs (route-runs/<run>/<artifact>/seed-<n>/report.json). */
export function hostedPracticeRows(runsDir: string, row: string, most = 9): PracticeRow[] {
    if (!existsSync(runsDir)) return [];
    const out: { run: number; seedDir: string; key?: string; r: Omit<PracticeRow, 'at'> }[] = [];
    for (const run of readdirSync(runsDir).filter(d => /^\d+$/.test(d))) {
        for (const art of readdirSync(join(runsDir, run)).filter(d => d.startsWith('route-chain-ironman-plan-stages-'))) {
            const sha = /-([0-9a-f]{40})$/.exec(art)?.[1]?.slice(0, 10) ?? '?';
            const artDir = join(runsDir, run, art);
            if (!statSync(artDir).isDirectory()) continue;
            for (const seedDir of readdirSync(artDir).filter(d => /^seed-\d+$/.test(d))) {
                const file = join(artDir, seedDir, 'report.json');
                if (!existsSync(file)) continue;
                let report: { rows?: { id: string; key?: string; ok: boolean; ticks: number | null; cached?: boolean; ledger?: { ticks: number; idle: number } }[] };
                try { report = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
                for (const r of report.rows ?? []) {
                    if (r.id !== row) continue;
                    out.push({ run: Number(run), seedDir: join(artDir, seedDir), ...r.key ? { key: r.key } : {}, r: {
                        source: `hosted run ${run} ${seedDir} ${sha}`, ok: r.ok, ticks: r.ticks,
                        ...(r.ledger ? { idle: r.ledger.idle, ledgerTicks: r.ledger.ticks } : {}), ...(r.cached ? { cached: true } : {}),
                    } });
                }
            }
        }
    }
    return out.sort((a, b) => b.run - a.run).slice(0, most).map(o => ({ ...o.r, at: segmentPlayedAt(o.seedDir, o.key) }));
}

/** The local bench rows of the row's route case in a bench output file (aio-bench last.json). */
export function localBenchRows(lastJson: string, row: string): PracticeRow[] {
    if (!existsSync(lastJson)) return [];
    let doc: { rows?: { case?: string; ok: boolean; savedTicks?: number | null; ledgerTicks?: number[] }[] };
    try { doc = JSON.parse(readFileSync(lastJson, 'utf8')); } catch { return []; }
    const re = new RegExp(`^extra:route:ironman-plan-stages:\\d+-${row.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    return (doc.rows ?? []).filter(r => re.test(r.case ?? '')).map(r => ({
        source: `local bench ${relative(process.cwd(), lastJson).replace(/\\/g, '/')} ${r.case}`, at: statSync(lastJson).mtimeMs, ok: r.ok, ticks: r.savedTicks ?? null,
        ...(r.ledgerTicks ? { ledgerTicks: r.ledgerTicks.reduce((n, t) => n + t, 0) } : {}),
    }));
}

export interface PacketSum { files: number; drains: number; encoded: number; keepalives: number; ambiguous: number; opcodes: [number, number][] }

/** The packets-*.jsonl files of one actor in a folder, in the order their sessions started (the `at` of the start line). */
export function packetFiles(dir: string, actor = 'main'): string[] {
    if (!existsSync(dir)) return [];
    const prefix = actor === 'main' ? 'packets-' : `${actor}-packets-`;
    const at = (f: string) => { try { return Number(JSON.parse(readFileSync(f, 'utf8').split('\n', 1)[0]!).at) || 0; } catch { return 0; } };
    return readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith('.jsonl')).map(f => join(dir, f))
        .map(f => ({ f, at: at(f) })).sort((x, y) => x.at - y.at).map(x => x.f);
}

/**
 * The sums of the packets-*.jsonl files of a --profile bench run (packages/core/src/inprocess/packet-counts.ts). With
 * `pieces`, only the drains of each piece: the session (the index of its file in start order) and its ticks (from, to].
 */
export function packetSum(dir: string, actor = 'main', pieces?: readonly RowPiece[]): PacketSum {
    const sum: PacketSum = { files: 0, drains: 0, encoded: 0, keepalives: 0, ambiguous: 0, opcodes: [] };
    const ops = new Map<number, number>();
    for (const [session, file] of packetFiles(dir, actor).entries()) {
        const mine = pieces?.filter(p => p.session === session);
        if (mine && !mine.length) continue;
        sum.files++;
        for (const line of readFileSync(file, 'utf8').split('\n')) {
            if (!line) continue;
            let r: any;
            try { r = JSON.parse(line); } catch { continue; }
            if (r.kind !== 'drain' && r.kind !== 'end') continue;
            if (mine && !mine.some(p => r.outputTick > p.from && r.outputTick <= p.to)) continue;
            sum.drains++;
            sum.encoded += r.encoded ?? 0;
            sum.keepalives += r.keepalives ?? 0;
            if (r.ambiguous) sum.ambiguous++;
            for (const op of r.opcodes ?? []) ops.set(op, (ops.get(op) ?? 0) + 1);
        }
    }
    sum.opcodes = [...ops].sort((a, b) => b[1] - a[1]);
    return sum;
}

/** Ticks (from, to] of one session of a route-chain segment: the session is the index of its packets file in start order. */
export interface RowPiece { session: number; from: number; to: number }

/**
 * The ticks of each row in a route-chain segment log (route-chain.ts writes <seed>/<nn>-<segment>.log). A segment can
 * carry several rows over several sessions: a LEDGER line ends a session (its ticks= is the session's last tick), and the
 * next session counts from 0. A row runs from the end of the row before it (its SESSION_CHECKPOINT tick, or 0 in a new
 * session) to its own SESSION_CHECKPOINT tick; a row with no checkpoint runs to the end of its last session, or to the
 * end of the log when the log stops inside a session. The tick records of the same run mark each row start at these
 * ticks (tick-record.ts markRecords).
 */
export function segmentRowPieces(logText: string): { sessions: number; rows: Map<string, RowPiece[]> } {
    const rows = new Map<string, RowPiece[]>();
    let session = 0, tick = 0, row: string | null = null, afterLedger = false;
    const piece = (to: number) => { if (row && to > tick) rows.set(row, [...(rows.get(row) ?? []), { session, from: tick, to }]); };
    for (const line of logText.split(/\r?\n/)) {
        let m = /^PLAN_ROW_START (\{.*\})/.exec(line);
        if (m) { afterLedger = false; try { row = String(JSON.parse(m[1]!).row); } catch { row = null; } continue; }
        m = /^LEDGER ticks=(\d+)/.exec(line);
        if (m) { piece(Number(m[1])); session++; tick = 0; afterLedger = true; continue; }
        m = /^SESSION_CHECKPOINT \{.*?"tick":(\d+)/.exec(line);
        if (m) { afterLedger = false; piece(Number(m[1])); tick = Number(m[1]); row = null; }
    }
    if (!afterLedger) piece(Infinity);
    return { sessions: session, rows };
}

/** The opcodes of a packet sum with their names: NO_TIMEOUT(181) 3281. */
export const opcodeList = (s: PacketSum, n = 8) => s.opcodes.slice(0, n).map(([op, c]) => `${opcodeName(op)}(${op}) ${c}`).join(' ') || 'none';

/** The PACKETS lines of --packets: the drains of the row's ticks when the folder is a route-chain segment, else the whole folder. */
export function packetReport(dir: string, row: string): string[] {
    const out: string[] = [];
    const files = packetFiles(dir);
    const all = packetSum(dir);
    // A route-chain trace folder <seed>/trace/<nn>-<segment> has its segment log at <seed>/<nn>-<segment>.log.
    const log = basename(dirname(dir)) === 'trace' ? join(dirname(dirname(dir)), `${basename(dir)}.log`) : '';
    const seg = log && existsSync(log) ? segmentRowPieces(readFileSync(log, 'utf8')) : null;
    const line = (label: string, s: PacketSum, ticks: number) =>
        `${label}: ${s.files} file(s), ${s.drains} tick drains, ${s.encoded} client packets (${s.keepalives} keepalives), ${ticks ? (s.encoded / ticks).toFixed(2) : '?'} a tick, ${s.ambiguous} ambiguous drains; top opcodes ${opcodeList(s)}`;
    if (!seg) {
        out.push(line(`PACKETS ${dir} (the whole folder: no segment log, so not cut to ${row})`, all, all.drains));
        return out;
    }
    const sessions = files.map((f, i) => `session ${i + 1} ${basename(f)} ${(packetSum(dir, 'main', [{ session: i, from: -1, to: Infinity }])).drains} drains`);
    out.push(`PACKETS segment ${basename(dir)}: rows ${[...seg.rows.keys()].join(', ')} in ${files.length} session(s), one packets file each (${sessions.join('; ')})`);
    out.push(line('  the whole segment', all, all.drains));
    if (files.length !== Math.max(seg.sessions, 1) && files.length !== seg.sessions + 1) {
        out.push(`  NOT CUT: the log has ${seg.sessions} ended session(s) and the folder ${files.length} packets file(s)`);
        return out;
    }
    const pieces = seg.rows.get(row);
    if (!pieces) { out.push(`  ${row} is not in this segment`); return out; }
    const rowSum = packetSum(dir, 'main', pieces);
    out.push(line(`PACKETS ${row} (${pieces.map(p => `session ${p.session + 1} t${p.from}-${Number.isFinite(p.to) ? p.to : 'end'}`).join(', ')})`, rowSum, rowSum.drains));
    return out;
}

/** The practice bench command that records the packet counts of a route case (aio-practice-bench.ts --profile). */
export function packetCommand(caseKey: string, outDir: string, seed = 7): string {
    const pattern = `^${caseKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    return `bun scripts/measure/aio-practice-bench.ts '${pattern}' --seed ${seed} --parallel 1 --profile --set BENCH_PACKET_COUNTS=1 --set BENCH_CACHE=0 --set BENCH_PROFILE_DIR=${outDir}`;
}

const pct = (n: number, d: number) => (d > 0 ? `${((100 * n) / d).toFixed(0)}%` : '?');
const num = (v: number) => v.toLocaleString('en-US');
const count = (n: number, word: string) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;

/** What some ticks went to, with the ticks that the ledger lines cover when they do not cover them all. */
export function splitText(split: TickSplit | null, ticks: number): string {
    if (!split?.ticks) return 'no ledger line tells what they went to';
    const top = Object.entries(split.idleBy).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([why, n]) => `${why} ${num(n)}`).join(', ');
    const part = (name: string, n: number) => `${name} ${num(n)} (${pct(n, split.ticks)})`;
    return `${split.ticks < ticks - 20 ? `of the ${num(split.ticks)} ticks that the ledger covers: ` : ''}${part('idle', split.idle)}, ${part('move', split.move)}${split.standStill === undefined ? '' : `, ${part('standing still', split.standStill)}`}${top ? `; idle by ${top}` : ''}`;
}

/** The cost of a row in one run: its ticks on the clock of the race, the boards that were open, and the ticks that it put on them all. */
export function costText(parts: readonly StagePart[], open: number, sure: boolean): string {
    const { ticks, relogs, split } = sumParts(parts);
    return `${sure ? '' : 'about '}${num(ticks)} ticks${relogs ? ` + ${RELOG_PENALTY_TICKS} x ${count(relogs, 'relog')}` : ''}, ${open} boards open = ${num((ticks + RELOG_PENALTY_TICKS * relogs) * open)} board ticks; ${splitText(split, ticks)}`;
}

/** The account names and the one row that the words of the command line give. A row can have its stage number: `plan-34-qp-early-xp`. */
export function reviewNames(words: readonly string[], accounts: readonly string[], rows: readonly string[]): { row: string | undefined; accounts: string[] } {
    const isAccount = (w: string) => accounts.some(a => a.toLowerCase() === w.toLowerCase());
    const rest = words.filter(w => !isAccount(w)).map(stageRowId), unknown = rest.filter(w => !rows.includes(w));
    if (unknown.length) throw new Refusal(unknownName('row or account', unknown.join(' '), [...rows, ...accounts]));
    return { row: oneName('row', rest, rows), accounts: words.filter(isAccount).map(w => oneName('account', [w], accounts)!) };
}

/** Prints the attempts of one account at the row: ticks, ledger split, and the commands and waits of its tick records. */
async function reviewAccount(root: string, account: string, row: string, log: JoinedLogs, receipts: readonly Receipt[], measured: MeasureAttempt[] | null): Promise<void> {
    const parts = log.parts.filter(p => stageRowId(p.stage) === row), attempts = [...Map.groupBy(parts, p => p.at)];
    const stages = [...new Set([...parts, ...receipts].map(p => p.stage))], passes = receipts.filter(r => r.pass).length;
    const { planRowTicks, usePlanAccount } = await import('../scripts/ironman-live-run/plan-stages');
    usePlanAccount(account);
    let model: number | undefined;
    try { model = planRowTicks(row); } catch { /* the order of the account has no such row */ }
    console.log(`\n== ${account}: ${count(receipts.length, 'receipt')} (passed ${passes}, failed ${receipts.length - passes}); stage ${stages.join(',')}${model ? `; the model of the planner, not a measured time, gives ${num(model)} ticks` : ''}`);
    const texts = stages.flatMap(stage => stageLogsFor(join(root, '.practice', 'ironman-live-run'), account, stage).flatMap(f => logAttempts(readFileSync(f, 'utf8'), row, account)));
    const starts = [...new Set(log.parts.map(p => p.at))];
    const endOf = (at: number) => Date.parse(receipts.find(r => Date.parse(r.startedAt) === at)?.finishedAt ?? '') || starts.find(s => s > at) || Date.now();
    // The records with ticks of an attempt at the row. A record can go on over the attempts of other rows.
    const views = new Map<number, string[]>(), measuredSpans = new Map<number, Span[]>();
    // The attempt that holds the middle of a stretch of a record.
    const attemptOf = (started: number, s: { from: number; to: number }) => attempts.findLast(([at]) => at <= started + (s.from + s.to) / 2 * TICK_MS)?.[0] ?? attempts[0]![0];
    const ticksRoot = join(root, '.practice', 'ticks');
    for (const file of new Set(attempts.flatMap(([at]) => recordsIn(ticksRoot, account, at, endOf(at))))) {
        const name = relative(root, file).replace(/\\/g, '/'), started = Number(/-(\d+)\.ticks/.exec(file)![1]), ended = statSync(file).mtimeMs;
        const whole = new Set(log.parts.filter(p => p.at <= ended && endOf(p.at) > started).map(p => stageRowId(p.stage))).size === 1;
        let spans: Awaited<ReturnType<typeof rowRecordViews>>;
        try { spans = await rowRecordViews(file, name, row, whole); } catch (e) { console.log(`TICK_RECORD ${name}: unreadable (${String(e)})`); continue; }
        for (const { from, to, view: v } of spans) {
            const at = attemptOf(started, { from, to });
            const top = (list: [string, number][], text: (k: string, n: number) => string) => list.length ? ` (${list.map(([k, n]) => text(k, n)).join('; ')})` : '';
            views.set(at, [...views.get(at) ?? [],
                `  TICK_RECORD ${name} t${from} to t${to} (${v.script}${v.complete ? '' : ', still open'}${v.cut ? ', cut at the size cap' : ''}): ${num(v.commands)} commands in ${num(v.ticks)} t, ${v.perTick.toFixed(2)} a tick; refused ${v.refused.count}${top(v.refused.top, (k, n) => `${n}x ${k}`)}; no result ${v.noResult}; repeats within 2 t ${v.repeats.count}${top(v.repeats.top, (k, n) => `${k} ${n}`)}`,
                `    longest waits with no command: ${v.waits.map(w => `${w.ticks} t (t${w.from} to t${w.to}, then ${w.next})`).join('; ') || 'none'}`]);
        }
        if (measured) for (const span of await recordRowSpans(file, row, name, account, whole)) {
            const at = attemptOf(started, span);
            measuredSpans.set(at, [...measuredSpans.get(at) ?? [], span]);
        }
    }
    for (const [n, [at, list]] of attempts.entries()) {
        const sum = sumParts(list), r = receipts.find(x => Date.parse(x.startedAt) === at), text = texts.find(a => Date.parse(a.startedAt) === at)?.text ?? '';
        console.log(`ATTEMPT ${n + 1} ${new Date(at).toISOString()} -> ${r ? `${r.pass ? 'pass' : 'FAIL'} ${r.finishedAt}` : 'no receipt'}: ${num(sum.ticks)} t, ${count(sum.logins, 'login')}, ${count(sum.relogs, 'relog')}${sum.logins ? '' : ' (on the session of the stage before)'}`);
        if (sum.ticks) console.log(`  LEDGER ${splitText(sum.split, sum.ticks)}`);
        const idles = longestIdles(text, account).slice(0, 5);
        if (idles.length) console.log(`  longest idles ${idles.join(' ')}`);
        if (measuredSpans.has(at)) measured!.push({ label: `live ${account} attempt ${n + 1}`, kind: 'live', spans: measuredSpans.get(at)! });
        for (const line of views.get(at) ?? ['  TICK_RECORD none has ticks of this attempt (live records need TICK_RECORD=1; tick-record.ts keeps 3 days)']) console.log(line);
    }
    for (const r of receipts.filter(r => !attempts.some(([at]) => at === Date.parse(r.startedAt)))) {
        console.log(`RECEIPT ${r.stage} ${r.startedAt} -> ${r.pass ? 'pass' : 'FAIL'} ${r.finishedAt}: no stage log section (the log was overwritten or removed)`);
    }
}

async function main(args: ToolArgs): Promise<void> {
    const root = resolve(args.value('--root') ?? mainCheckout(resolve(import.meta.dir, '..')));
    const packetsDir = args.value('--packets'), traceDirs = args.list('--trace').map(d => resolve(d)), measure = args.has('--measure');
    for (const dir of traceDirs) if (!existsSync(dir)) throw new Refusal(`--trace: ${dir} does not exist`);
    if (packetsDir && !packetFiles(resolve(packetsDir)).length) throw new Refusal(`--packets: ${resolve(packetsDir)} has no packets-*.jsonl file`);
    const known = ironmanAccounts(root);
    const flagged = [...args.list('--accounts'), ...args.list('--account')].flatMap(a => a.split(',')).map(a => oneName('account', [a], known)!);
    if (measure || args.has('--shared')) {
        const refusal = measureMemoryRefusal();
        if (refusal) throw new Refusal(refusal);
    }
    if (args.has('--shared')) {
        const named = [...flagged, ...args.names.map(a => oneName('account', [a], known)!)];
        return shared(root, traceDirs, named.length ? named : undefined);
    }
    const receiptsOf = (account: string): Receipt[] => {
        const dir = join(root, '.practice', 'ironman-live-run', 'receipts', account);
        return !existsSync(dir) ? [] : readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => {
            try { return [JSON.parse(readFileSync(join(dir, f), 'utf8')) as Receipt]; } catch { return []; }
        }).filter(r => typeof r.stage === 'string' && typeof r.startedAt === 'string').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    };
    const receipts = new Map(known.map(a => [a, receiptsOf(a)]));
    const { planOrder } = await import('../scripts/ironman-live-run/plan-stages');
    const rows = [...new Set([...planOrder(), ...[...receipts.values()].flat().map(r => stageRowId(r.stage))])];
    const names = reviewNames(args.names, known, rows), { row } = names;
    if (!row) throw new Refusal(USAGE);
    // The accounts that passed the row, unless named.
    const asked = [...new Set([...flagged, ...names.accounts])], accounts = asked.length ? asked : known.filter(a => receipts.get(a)!.some(r => r.pass && stageRowId(r.stage) === row));
    const measured: MeasureAttempt[] = [], liveDir = join(root, '.practice', 'ironman-live-run');

    console.log(`REVIEW ${row}${accounts.length ? '' : ': no run has passed it'}`);
    const played = accounts.map(account => {
        const log = playedStages(liveDir, account), parts = log.parts.filter(p => stageRowId(p.stage) === row);
        return { account, log, parts, sure: parts.every(p => log.stages.get(p.stage)!.sure) };
    });
    for (const { account, parts, sure } of played) console.log(`${account}: ${parts.length ? costText(parts, openBoardsAt(liveDir, account, row), sure) : `no stage log of ${row}`}`);
    const practiceTicks = Object.entries(JSON.parse(readFileSync(PRACTICE_TICKS_FILE, 'utf8')) as PracticeTicks).flatMap(([order, p]) => p?.ticks[row] === undefined ? [] : [`${num(p.ticks[row])} ticks in the order of ${order} (hosted run ${p.run})`]);
    console.log(`Practice: ${practiceTicks.join('; ') || 'practice-ticks.json has no such row'}`);
    for (const { account, log, parts } of played) {
        const own = receipts.get(account)!.filter(r => stageRowId(r.stage) === row);
        if (parts.length || own.length) await reviewAccount(root, account, row, log, own, measure ? measured : null);
    }

    console.log('\n== practice runs, the newest first');
    const practice = [...localBenchRows(join(root, '.practice', 'sim', 'aio-bench', 'last.json'), row), ...hostedPracticeRows(join(root, '.practice', 'route-runs'), row)].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    if (!practice.length) console.log(`PRACTICE none: no hosted route-chain report or local bench row names ${row}`);
    for (const p of practice) console.log(`PRACTICE ${p.at === null ? 'date not known' : new Date(p.at).toISOString().slice(0, 10)} ${p.source}: ${p.ok ? 'ok' : 'FAIL'} ${p.ticks ?? '?'} t${p.ledgerTicks !== undefined ? `, ledger ${p.ledgerTicks} t` : ''}${p.idle !== undefined ? `, idle ${p.idle} (${pct(p.idle, p.ledgerTicks ?? 0)})` : ''}${p.cached ? ', from the cache' : ''}`);

    // The route case of the row in the default order: a row inside a carried session runs in its group's segment.
    const { planRouteSegments } = await import('../scripts/measure/ironman-plan-route');
    delete process.env.IRONMAN_PLAN_ACCOUNT;
    const segments = planRouteSegments();
    const at = segments.findIndex(s => s.rows.includes(row));
    const out = `.practice/stage-review/packets/${row}`;
    if (at < 0) console.log(`PACKETS ${row} is in no segment of ironman-plan-stages before its first gap row`);
    else {
        const key = `extra:route:ironman-plan-stages:${String(at).padStart(2, '0')}-${segments[at]!.id}`;
        console.log(`PACKETS case ${key}${segments[at]!.id === row ? '' : ` (the row runs in one session with ${segments[at]!.rows.length - 1} other rows)`}; it starts from its preset, not the chain's save. Record with:`);
        console.log(`  ${packetCommand(key, out)}`);
        console.log(`  then: bun tools/ironman-stage-review.ts ${row} --packets ${out}`);
    }
    if (packetsDir) {
        for (const line of packetReport(resolve(packetsDir), row)) console.log(line);
    }
    if (measure) {
        measured.push(...await benchAttempts([...traceDirs, ...tracedRuns(join(root, '.practice', 'route-runs'))], row, root));
        if (!measured.length) console.log(`MEASURE none: no tick record of ${row} (live: TICK_RECORD=1; bench: a route-chain run with --trace from this tool's commit on)`);
        else measureReport(row, measured, console.log, await pathSteps());
    }
}

/** The shortest path steps of the route data (the WASM pathfinder of the SDK, about 400 MB), or none when it fails to load. */
async function pathSteps(): Promise<PathSteps | undefined> {
    try {
        const { loadPathfinding } = await import('../packages/core/src/pathcache');
        await loadPathfinding();
        const pf = await import('../vendor/rs-sdk/sdk/pathfinding');
        const { expandPath } = await import('../packages/core/src/walk/path');
        return (level, a, b) => {
            const corners = pf.findLongPath(level, a.x, a.z, b.x, b.z, 500);
            const end = corners.at(-1);
            return end && end.x === b.x && end.z === b.z ? expandPath(a, corners).length : null;
        };
    } catch (e) {
        console.log(`MEASURE the route data did not load (${String(e).slice(0, 120)}): travel floors use the straight line`);
        return undefined;
    }
}

/** The spans of `row` in a record. A record with no row mark is one stage process: all of it is the row when `whole`. */
export async function recordRowSpans(file: string, row: string, source: string, account: string, whole: boolean): Promise<Span[]> {
    return (await recordSpansByRow(file, source, account, whole ? row : null, row)).get(row) ?? [];
}

/**
 * The measured spans of a record by row: its row marks, or all of it as `wholeRow` when it has none; only `only` when set.
 * A full audit folds the state while reading the marks. A single-row query finds
 * the marks first, then stores snapshots only for ticks inside the wanted spans.
 */
export async function recordSpansByRow(file: string, source: string, account: string, wholeRow: string | null, only?: string): Promise<Map<string, Span[]>> {
    let meta: any = {}, end: any, first = Infinity, last = 0;
    const marks: any[] = [];
    let cutAt: number | undefined;
    const all = only === undefined;
    const lines: any[] = [];
    const folder = stateFolder(t => all || inSpan(t));
    await forEachRecordLine(file, l => {
        if (l.k === 'cut') cutAt = l.t;
        if (all) {
            folder.add(l);
            if (l.k === 'a' || l.k === 'r' || l.k === 'n') lines.push(l);
        }
        if (l.k === 'meta') meta = l;
        else if (l.k === 'end') end = l;
        else if (l.k === 'm') marks.push(l);
        if (typeof l.t === 'number') {
            last = Math.max(last, l.t);
            if (l.k === 's' || l.k === 'p') first = Math.min(first, l.t);
        }
    });
    // rowSpans reads only these: the meta, the end, the marks, the first state tick and the last tick of any line.
    const spans = rowSpans([meta, ...(end ? [end] : []), ...marks, ...(Number.isFinite(first) ? [{ k: 's', t: first }] : []), { k: 'last', t: last }]);
    const marked = spans.some(s => s.row !== null);
    const wanted = spans.map(s => ({ s, row: s.row ?? (marked ? null : wholeRow) })).filter((w): w is { s: typeof w.s; row: string } => !!w.row && (only === undefined || w.row === only));
    const out = new Map<string, Span[]>();
    if (cutAt !== undefined && (all || wanted.length)) throw Error(`Incomplete tick record ${file} cut at tick ${cutAt}`);
    if (!wanted.length) return out;
    const inSpan = (t: number) => wanted.some(w => t >= w.s.from && t <= w.s.to);
    const sent = new Set<number>();
    if (!all) await forEachRecordLine(file, l => {
        folder.add(l);
        if (l.k === 's' || l.k === 'p') return;
        if (l.k === 'r') { if (sent.has(l.i)) lines.push(l); return; }
        if (typeof l.t === 'number' && inSpan(l.t)) {
            lines.push(l);
            if (l.k === 'a') sent.add(l.i);
        }
    });
    const startedAt = Number(meta.startedAt ?? 0);
    for (const { s, row } of wanted) out.set(row, [...(out.get(row) ?? []), measureSpanOf(lines, s, row)]);
    return out;

    function measureSpanOf(lines: any[], s: ReturnType<typeof rowSpans>[number], row: string): Span {
        return measureSpan(lines, s.from, s.to, {
        source: source.replace(/\\/g, '/'), account: String(meta.account ?? account), row, file, login: s.login, startedAt, ...(s.steps ? { steps: s.steps } : {}),
        // The last write of the file is the wall time the session ended; ticks never give a wall time.
        ...(end ? { endedAt: statSync(file).mtimeMs } : {}),
        }, folder.states);
    }
}

/** The seed folders of the downloaded hosted route-chain runs that hold tick records (route-chain.ts --trace). */
export function tracedRuns(runsDir: string): string[] {
    if (!existsSync(runsDir)) return [];
    const out: string[] = [];
    for (const run of readdirSync(runsDir).filter(d => /^\d+$/.test(d))) {
        for (const f of readdirSync(join(runsDir, run), { recursive: true }) as string[]) {
            const parts = f.replace(/\\/g, '/').split('/');
            const at = parts.indexOf('trace');
            if (at > 0 && parts[at + 2] === 'ticks' && parts.length === at + 3 && /^seed-\d+$/.test(parts[at - 1]!)) out.push(join(runsDir, run, ...parts.slice(0, at)));
        }
    }
    return [...new Set(out)];
}

/**
 * One bench attempt per bench account (a seed of a run): the spans of `row` in its tick records under each folder. It
 * reads one record at a time and keeps only the row's ticks (recordSpansByRow).
 */
export async function benchAttempts(seedDirs: readonly string[], row: string, root: string): Promise<MeasureAttempt[]> {
    const out: MeasureAttempt[] = [];
    for (const dir of seedDirs) {
        if (!existsSync(dir)) continue;
        const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).map(f => join(dir, f)).sort();
        const spans: Span[] = [];
        for (const f of files) spans.push(...await recordRowSpans(f, row, relative(root, f), '?', false));
        if (!spans.length) continue;
        // A partner is the main account's name with a suffix (ironman-plan-route.ts PARTNER_SUFFIXES).
        const names = new Set(spans.map(s => s.account));
        const partner = (a: string) => [...names].some(n => n !== a && a.startsWith(n));
        const label = relative(root, dir).replace(/\\/g, '/');
        for (const account of [...names].filter(a => !partner(a)).sort()) {
            out.push({ label: `bench ${label} ${account}`, kind: 'bench', spans: spans.filter(s => s.account === account).sort((a, b) => a.startedAt - b.startedAt || a.from - b.from) });
        }
    }
    return out;
}

/** A cause that a log line names for the shared sum. `key` merges the lines of one event that a run prints more than once. */
export function logLineCauses(line: string): { cause: string; n: number; key?: string }[] {
    // A PLAN_ROW_STEP line repeats the RESULT line of its step.
    if (line.startsWith('PLAN_ROW_STEP ')) return [];
    if (line.startsWith('WALK_ROUTE_INFRA ')) return [{ cause: /"reason":"timeout"/.test(line) ? 'route-service timeout' : 'route service unavailable', n: 1 }];
    // Route queries that do not walk (the altar pick, the quest corridor). QUEST_SWEEP_WALK_FAIL and QUEST_SWEEP_BANK_WALK
    // repeat the WALK_ROUTE_INFRA line of their walk.
    if (/^(ALTAR_PICK_NONE|QUEST_CORRIDOR_ROUTE) /.test(line)) {
        const n = [...line.matchAll(/"(?:status|reason)":"timeout"/g)].length;
        return n ? [{ cause: 'route-service timeout', n }] : [];
    }
    if (line.startsWith('WALK_NO_ROUTE ')) return [{ cause: 'walker: no route', n: 1 }];
    if (line.startsWith('PLAN_ROW_WAIT_OFFLINE ')) return [{ cause: 'wait offline (a relog)', n: 1 }];
    const out: { cause: string; n: number; key?: string }[] = [];
    const shop = /short on (.+?) \(want \d+, stock 0\)/.exec(line);
    if (shop) out.push({ cause: 'shop at stock 0', n: 1, key: shop[0] });
    if (/\bcontested\b/.test(line)) out.push({ cause: 'contested spot', n: 1, key: line.replace(/\s+xp=.*$/, '').slice(-80) });
    else if (/\bdepleted\b/.test(line)) out.push({ cause: 'spawn depleted', n: 1, key: line.replace(/\s+xp=.*$/, '').slice(-80) });
    const retries = /^RESULT (?:ok|fail)\b.*\bretries=(\d+)/.exec(line);
    if (retries && Number(retries[1]) > 0) out.push({ cause: 'quest step retries', n: Number(retries[1]) });
    return out;
}

/** The log causes of one run's text, cut into rows by `rowOf` (null keeps the current row): one count per row and cause. */
export function logCauses(text: string, run: string, rowOf: (line: string) => string | null | undefined, scale = 1): LogCause[] {
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    let row: string | null = null;
    for (const line of text.split(/\r?\n/)) {
        const next = rowOf(line);
        if (next !== undefined) { row = next; seen.clear(); continue; }
        if (!row) continue;
        for (const c of logLineCauses(line)) {
            if (c.key) { if (seen.has(`${c.cause}|${c.key}`)) continue; seen.add(`${c.cause}|${c.key}`); }
            const k = `${row}\t${c.cause}`;
            counts.set(k, (counts.get(k) ?? 0) + c.n * scale);
        }
    }
    return [...counts].map(([k, count]) => { const [r, cause] = k.split('\t') as [string, string]; return { cause, row: r, run, count }; });
}

/** The shared sum over the plan order (the header): record waste by code part, then the causes of the logs. */
async function shared(root: string, traceDirs: readonly string[], accounts?: readonly string[]): Promise<void> {
    const { planSchedule } = await import('../scripts/ironman-live-run/plan-stages');
    delete process.env.IRONMAN_PLAN_ACCOUNT;
    const schedule = planSchedule();
    const order = schedule.order.map(st => ({ row: st.id, openBoards: schedule.boards.filter(b => b.finish === null || b.finish > st.start).length }));
    const want = new Set((accounts ?? [...PROTECTED_IRONMAN_ACCOUNTS]).map(a => a.toLowerCase()));
    console.log(`SHARED order: the default plan order (${order.length} rows); accounts ${[...want].join(',')}`);

    // Live: each record of an account, cut at its row marks, or all of it as the one row whose stage overlaps it. A stage
    // runs from its START header in the stage logs to the next START header of the account (a running stage has no
    // receipt yet).
    const logFiles = listStageLogFiles(join(root, '.practice', 'ironman-live-run', 'logs'));
    const starts = new Map<string, { stage: string; from: number }[]>();
    for (const f of logFiles) {
        for (const m of readFileSync(f.path, 'utf8').matchAll(/^=== \[([^\]]+)\] START (\S+) account=(\S+)/gm)) {
            const list = starts.get(m[3]!) ?? [];
            list.push({ stage: m[2]!, from: Date.parse(m[1]!) });
            starts.set(m[3]!, list);
        }
    }
    const stageSpans: { account: string; stage: string; from: number; to: number }[] = [];
    for (const [account, list] of starts) {
        list.sort((a, b) => a.from - b.from);
        list.forEach((s, i) => stageSpans.push({ account, stage: s.stage, from: s.from, to: list[i + 1]?.from ?? Infinity }));
    }
    const attempts = new Map<string, MeasureAttempt[]>();
    const add = (row: string, a: MeasureAttempt) => attempts.set(row, [...(attempts.get(row) ?? []), a]);
    const ticksRoot = join(root, '.practice', 'ticks');
    const liveSpans = new Map<string, Span[]>();
    for (const dir of existsSync(ticksRoot) ? readdirSync(ticksRoot) : []) {
        if (!statSync(join(ticksRoot, dir)).isDirectory()) continue;
        for (const f of readdirSync(join(ticksRoot, dir)).filter(f => f.endsWith('.ticks.ndjson.gz'))) {
            const m = /^(.+)-(\d+)\.ticks\.ndjson\.gz$/.exec(f);
            if (!m || !want.has(m[1]!)) continue;
            const file = join(ticksRoot, dir, f), start = Number(m[2]), end = statSync(file).mtimeMs;
            const over = stageSpans.filter(r => r.account.toLowerCase() === m[1] && r.from <= end && r.to > start);
            const name = over[0]?.account ?? m[1]!;
            const rows = [...new Set(over.map(r => stageRowId(r.stage)))];
            const byRow = await recordSpansByRow(file, relative(root, file), name, rows.length === 1 ? rows[0]! : null);
            if (!byRow.size) console.log(`SHARED live record ${relative(root, file).replace(/\\/g, '/')} not added: no row marks, and it spans ${rows.length ? `${rows.length} rows (${rows.join(', ')})` : 'no stage of the logs'}`);
            for (const [row, spans] of byRow) {
                const k = `${name}\t${row}`;
                liveSpans.set(k, [...(liveSpans.get(k) ?? []), ...spans]);
            }
        }
    }
    for (const [k, spans] of liveSpans) {
        const [account, row] = k.split('\t') as [string, string];
        add(row, { label: `live ${account}`, kind: 'live', run: `live ${account}`, spans: spans.sort((a, b) => a.startedAt - b.startedAt || a.from - b.from) });
    }
    // Bench: one attempt per seed folder, row and main account.
    const seedDirs = [...new Set([...traceDirs, ...tracedRuns(join(root, '.practice', 'route-runs'))])];
    for (const dir of seedDirs) {
        if (!existsSync(dir)) continue;
        const byRow = new Map<string, Span[]>();
        for (const f of (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).sort()) {
            for (const [row, spans] of await recordSpansByRow(join(dir, f), relative(root, join(dir, f)), '?', null)) byRow.set(row, [...(byRow.get(row) ?? []), ...spans]);
        }
        const names = new Set([...byRow.values()].flat().map(s => s.account));
        const partner = (a: string) => [...names].some(n => n !== a && a.startsWith(n));
        const label = relative(root, dir).replace(/\\/g, '/');
        for (const [row, spans] of byRow) {
            for (const account of [...new Set(spans.map(s => s.account))].filter(a => !partner(a))) {
                add(row, { label: `bench ${label} ${account}`, kind: 'bench', run: 'bench', spans: spans.filter(s => s.account === account).sort((a, b) => a.startedAt - b.startedAt || a.from - b.from) });
            }
        }
    }
    const path = await pathSteps();
    const rows: RowMeasure[] = order.map(o => ({ ...o, reports: attempts.has(o.row) ? measureReport(o.row, attempts.get(o.row)!, () => {}, path) : [] }));
    const outside = [...attempts.keys()].filter(r => !order.some(o => o.row === r));
    if (outside.length) console.log(`SHARED rows with records outside the order (not added): ${outside.join(', ')}`);

    // Log causes: the live stage logs (each attempt header names its stage and account) and the bench segment logs.
    const causes: LogCause[] = [];
    for (const f of logFiles) {
        const text = readFileSync(f.path, 'utf8');
        const runs = new Set([...text.matchAll(/^=== \[[^\]]+\] START \S+ account=(\S+)/gm)].map(m => m[1]!));
        for (const account of runs) {
            if (!want.has(account.toLowerCase())) continue;
            causes.push(...logCauses(text, `live ${account}`, line => {
                const h = HEADER.exec(line);
                return h ? (h[3]!.toLowerCase() === account.toLowerCase() ? stageRowId(h[2]!) : null) : undefined;
            }));
        }
    }
    // A segment log sits in its seed folder: seed-<n>/<nn>-<segment>.log (route-chain.ts), not under output/ or trace/.
    const benchLogs = seedDirs.flatMap(d => (existsSync(d) ? (readdirSync(d, { recursive: true }) as string[]) : [])
        .map(f => f.replace(/\\/g, '/')).filter(f => /(^|\/)seed-\d+\/\d+-[^/]+\.log$/.test(`seed-0/${f}`) && !f.endsWith('.bench.log') && !/(^|\/)(output|trace)\//.test(f))
        .map(f => join(d, f)));
    for (const f of benchLogs) {
        causes.push(...logCauses(readFileSync(f, 'utf8'), 'bench', line => {
            const m = /^PLAN_ROW_START (\{.*\})/.exec(line);
            if (!m) return undefined;
            try { return String(JSON.parse(m[1]!).row); } catch { return undefined; }
        }, 1 / Math.max(1, seedDirs.length)));
    }
    sharedReport(rows, causes);
}

const USAGE = `Shows where the ticks of one plan row went, in each run that passed it. --shared adds up the waste of all rows.
Usage: bun tools/ironman-stage-review.ts <row> [<account>...] [--root <checkout>] [--packets <dir>] [--measure] [--trace <dir>]...
       bun tools/ironman-stage-review.ts --shared [<account>...] [--root <checkout>] [--trace <dir>]...`;

if (import.meta.main) {
    await runTool(async () => {
        const args = toolArgs({ values: ['--accounts', '--account', '--root', '--packets', '--trace'], switches: ['--measure', '--shared', '--help'] });
        if (args.has('--help')) return console.log(USAGE);
        await main(args);
    });
}
