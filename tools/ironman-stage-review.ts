// The stage review of one plan row: what each Iron Man account that played the row spent on it, beside the planner and
// practice. It reads the main checkout's run data (a worktree has its own empty .practice folder):
//   - receipts   .practice/ironman-live-run/receipts/<account>/<stage>-<time>.json (live-runner.ts writeReceipt): the
//                start, finish and pass of each attempt
//   - stage logs .practice/ironman-live-run/logs/<account>/<stage>.log and the shared logs/<stage>.log of earlier runs
//                (scripts/ironman-live-run/stage-logs.ts): logged-in ticks, logins and LEDGER lines of each attempt
//   - planner    the realistic ticks of the row in the account's own order (plan-stages.ts planRowTicks)
//   - practice   the hosted route-chain reports in .practice/route-runs/ (tools/route-runs.ts) and the local bench
//                rows of .practice/sim/aio-bench/last.json for extra:route:ironman-plan-stages:<nn>-<row>
//   - tick records .practice/ticks/<script>/<account>-<startedAt>.ticks.ndjson.gz (packages/core/src/tick-record.ts) that
//                started inside an attempt: commands, commands per tick, refused commands and the longest waits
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
// Units. Every tick count comes from a tick record, a LEDGER line or a RESULT line, never from wall time (a live tick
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
// Usage: bun tools/ironman-stage-review.ts <row> [--accounts HaggisIron,IronKilt] [--root <checkout>] [--packets <dir>]
//          [--measure] [--trace <dir>]...
//        bun tools/ironman-stage-review.ts --shared [--accounts HaggisIron,IronKilt] [--root <checkout>] [--trace <dir>]...
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { constants as zlibConstants, createGunzip, gunzipSync } from 'node:zlib';
import { freeGB, mainCheckout } from '../packages/core/src/heavy-admission';
import { parseLedgers } from '../scripts/measure/route-chain';
import { stageLogsFor } from '../scripts/ironman-live-run/stage-logs';
import { stageRowId } from '../scripts/ironman-live-run/ready-gate';
import { parseStageLog } from './ironman-stage-audit';
import { PROTECTED_IRONMAN_ACCOUNTS } from '../packages/core/src/ironman-ground-gate';
import { listStageLogFiles } from '../scripts/ironman-live-run/stage-logs';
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

export interface LedgerView {
    ticks: number; idle: number; move: number; standStill: number;
    idleBy: Record<string, number>;
    /** The longest idle stretches of the LEDGER lines: `<ticks>@t<tick>(<x>,<z>)`, longest first. */
    longestIdles: { ticks: number; at: string }[];
    /** LEDGER ticks of sessions that logged in before this attempt (carried in): they also count earlier stages. */
    carriedTicks: number;
}

/**
 * The LEDGER lines of an account in an attempt's text whose session logged in there (a `START x z level` line before
 * them): their counters summed and their longest idle stretches. A session carried in from an earlier stage ends with a
 * LEDGER line that also counts those stages: it goes to `carriedTicks` only.
 */
export function ledgerView(text: string, account: string): LedgerView | null {
    const want = account.toLowerCase();
    const lines: string[] = [];
    let fresh = false, carriedTicks = 0;
    for (const l of text.split(/\r?\n/)) {
        if (/^START -?\d+ -?\d+ \d+\s*$/.test(l)) { fresh = true; continue; }
        if (!/^LEDGER ticks=\d+/.test(l) || (/ bot=(\S+)/.exec(l)?.[1]?.toLowerCase() ?? want) !== want) continue;
        if (fresh) lines.push(l);
        else carriedTicks += Number(/^LEDGER ticks=(\d+)/.exec(l)![1]);
        fresh = false;
    }
    const sum = parseLedgers(lines.join('\n'));
    if (!sum) return carriedTicks ? { ticks: 0, idle: 0, move: 0, standStill: 0, idleBy: {}, longestIdles: [], carriedTicks } : null;
    // longestIdle=16@t2(3222,3222),1@t1(3094,3106): the commas inside a tile are not separators.
    const longestIdles = lines.flatMap(l => [...(/ longestIdle=(\S+)/.exec(l)?.[1] ?? '').matchAll(/(\d+)@(t\d+(?:\(-?\d+,-?\d+\))?)/g)]
        .map(m => ({ ticks: Number(m[1]), at: m[2]! }))).sort((a, b) => b.ticks - a.ticks);
    return { ticks: sum.ticks, idle: sum.idle, move: sum.move, standStill: sum.standStill, idleBy: sum.idleBy, longestIdles, carriedTicks };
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

/** The lines of a tick record. A record still being written has no gzip end: its whole lines are read. */
export function readRecordLines(bytes: Uint8Array): { lines: any[]; complete: boolean } {
    const text = gunzipSync(bytes, { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString('utf8');
    const lines: any[] = [];
    for (const l of text.split('\n')) {
        if (!l) continue;
        try { lines.push(JSON.parse(l)); } catch { break; }
    }
    return { lines, complete: lines.some(l => l.k === 'end') && !lines.some(l => l.k === 'cut') };
}

/**
 * Calls `fn` with each line of a tick record in order. It reads the gzip file in chunks and holds one partial line, never
 * the whole text: a chain segment's record can hold hundreds of MB of JSON. A record still being written ends at its last
 * whole line, as in readRecordLines.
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

/** Commands, refusals, repeats and waits of one tick record (tick-record.ts lines: meta, s, p, a, r, cut, end). */
export function recordView(file: string, lines: readonly any[], complete: boolean, topN = 5): RecordView {
    const meta = lines.find(l => l.k === 'meta');
    const actions = lines.filter(l => l.k === 'a');
    const results = new Map<number, any>(lines.filter(l => l.k === 'r').map(l => [l.i, l.r]));
    const end = lines.find(l => l.k === 'end');
    const lastTick = Math.max(0, ...lines.map(l => (typeof l.t === 'number' ? l.t : 0)));
    const ticks = typeof end?.ticks === 'number' ? end.ticks : lastTick;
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
    let prevTick = 0;
    for (const a of actions) {
        if (a.t - prevTick > 1) waits.push({ ticks: a.t - prevTick, from: prevTick, to: a.t, next: commandName(a.a) });
        prevTick = a.t;
    }
    if (ticks - prevTick > 1) waits.push({ ticks: ticks - prevTick, from: prevTick, to: ticks, next: end ? `end (${end.reason})` : 'record end' });
    waits.sort((a, b) => b.ticks - a.ticks);
    return {
        file, script: String(meta?.script ?? '?'), ticks, commands: actions.length, perTick: ticks > 0 ? actions.length / ticks : 0,
        refused: { count: refusedKeys.length, top: count(refusedKeys) }, noResult,
        repeats: { count: repeatKeys.length, top: count(repeatKeys) },
        waits: waits.slice(0, topN), cut: lines.some(l => l.k === 'cut'), complete,
    };
}

/** The tick records of an account that started from `fromMs` to `toMs` (the record name holds its start, tick-record.ts). */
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
            if (Number.isFinite(at) && at >= fromMs && at <= toMs) out.push({ file: join(full, f), at });
        }
    }
    return out.sort((a, b) => a.at - b.at).map(r => r.file);
}

export interface PracticeRow { source: string; ok: boolean; ticks: number | null; idle?: number; ledgerTicks?: number; cached?: boolean }

/** The hosted route-chain rows of a plan row in the downloaded runs (route-runs/<run>/<artifact>/seed-<n>/report.json), newest run first. */
export function hostedPracticeRows(runsDir: string, row: string): PracticeRow[] {
    if (!existsSync(runsDir)) return [];
    const out: { run: number; r: PracticeRow }[] = [];
    for (const run of readdirSync(runsDir).filter(d => /^\d+$/.test(d))) {
        for (const art of readdirSync(join(runsDir, run)).filter(d => d.startsWith('route-chain-ironman-plan-stages-'))) {
            const sha = /-([0-9a-f]{40})$/.exec(art)?.[1]?.slice(0, 10) ?? '?';
            const artDir = join(runsDir, run, art);
            if (!statSync(artDir).isDirectory()) continue;
            for (const seedDir of readdirSync(artDir).filter(d => /^seed-\d+$/.test(d))) {
                const file = join(artDir, seedDir, 'report.json');
                if (!existsSync(file)) continue;
                let report: { rows?: { id: string; ok: boolean; ticks: number | null; cached?: boolean; ledger?: { ticks: number; idle: number } }[] };
                try { report = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
                for (const r of report.rows ?? []) {
                    if (r.id !== row) continue;
                    out.push({ run: Number(run), r: {
                        source: `hosted run ${run} ${seedDir} ${sha}`, ok: r.ok, ticks: r.ticks,
                        ...(r.ledger ? { idle: r.ledger.idle, ledgerTicks: r.ledger.ticks } : {}), ...(r.cached ? { cached: true } : {}),
                    } });
                }
            }
        }
    }
    return out.sort((a, b) => b.run - a.run).map(o => o.r);
}

/** The local bench rows of the row's route case in a bench output file (aio-bench last.json). */
export function localBenchRows(lastJson: string, row: string): PracticeRow[] {
    if (!existsSync(lastJson)) return [];
    let doc: { rows?: { case?: string; ok: boolean; savedTicks?: number | null; ledgerTicks?: number[] }[] };
    try { doc = JSON.parse(readFileSync(lastJson, 'utf8')); } catch { return []; }
    const re = new RegExp(`^extra:route:ironman-plan-stages:\\d+-${row.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    return (doc.rows ?? []).filter(r => re.test(r.case ?? '')).map(r => ({
        source: `local bench ${relative(process.cwd(), lastJson).replace(/\\/g, '/')} ${r.case}`, ok: r.ok, ticks: r.savedTicks ?? null,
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

const pct = (n: number, d: number) => (d > 0 ? `${((100 * n) / d).toFixed(1)}%` : '?');

async function main(argv: string[]): Promise<void> {
    const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
    const root = resolve(value('--root') ?? mainCheckout(resolve(import.meta.dir, '..')));
    const accountsArg = value('--accounts');
    const packetsDir = value('--packets');
    const traceDirs: string[] = [];
    for (let t = value('--trace'); t; t = value('--trace')) traceDirs.push(resolve(t));
    const measure = argv.includes('--measure');
    const measured: MeasureAttempt[] = [];
    const refusal = measure || argv.includes('--shared') ? measureMemoryRefusal() : null;
    if (refusal) {
        console.error(refusal);
        process.exit(2);
    }
    if (argv.includes('--shared')) return shared(root, traceDirs, accountsArg?.split(','));
    const row = argv.find(a => !a.startsWith('--'));
    if (!row) throw Error('Usage: bun tools/ironman-stage-review.ts <row> [--accounts A,B] [--root <checkout>] [--packets <dir>]');
    const liveDir = join(root, '.practice', 'ironman-live-run');
    const receiptRoot = join(liveDir, 'receipts');
    const accountDirs = existsSync(receiptRoot) ? readdirSync(receiptRoot).filter(d => statSync(join(receiptRoot, d)).isDirectory()) : [];
    const readReceipts = (account: string): Receipt[] => {
        const dir = join(receiptRoot, account);
        if (!existsSync(dir)) return [];
        return readdirSync(dir).filter(f => f.endsWith('.json')).flatMap(f => {
            try { return [JSON.parse(readFileSync(join(dir, f), 'utf8')) as Receipt]; } catch { return []; }
        }).filter(r => typeof r.stage === 'string' && typeof r.startedAt === 'string');
    };
    // The accounts that passed the row, unless named.
    const accounts = accountsArg ? accountsArg.split(',') : accountDirs.filter(a => readReceipts(a).some(r => r.pass && stageRowId(r.stage) === row));
    const { planRowTicks, usePlanAccount } = await import('../scripts/ironman-live-run/plan-stages');
    console.log(`REVIEW ${row} root=${root} accounts=${accounts.join(',') || 'none'}`);

    for (const account of accounts) {
        const all = readReceipts(account);
        const firstLogin = all.map(r => r.startedAt).sort()[0];
        const receipts = all.filter(r => stageRowId(r.stage) === row).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
        usePlanAccount(account);
        let planned: number | undefined;
        try { planned = planRowTicks(row); } catch { planned = undefined; }
        const stages = [...new Set(receipts.map(r => r.stage))];
        const attempts = stages.flatMap(stage => stageLogsFor(liveDir, account, stage).flatMap(f => logAttempts(readFileSync(f, 'utf8'), row, account)));
        const byStart = new Map(receipts.map(r => [r.startedAt, r]));
        const failed = receipts.filter(r => !r.pass).length;
        const passes = receipts.filter(r => r.pass).length;
        console.log(`\n== ${account}: planner ${planned ?? '?'} t (its own order); receipts ${receipts.length} (passed ${passes}, failed ${failed}); stage ${stages.join(',') || 'none'}`);
        let total = 0;
        for (const [n, a] of attempts.entries()) {
            const r = byStart.get(a.startedAt);
            const live = parseStageLog(a.stage, a.text, account, { ledgers: parseLedgers });
            const ticks = live?.ticks ?? 0, logins = live?.logins ?? 0;
            total += ticks;
            const relogs = a.startedAt === firstLogin ? Math.max(0, logins - 1) : logins;
            const end = r ? `${r.pass ? 'pass' : 'FAIL'} ${r.finishedAt}` : 'no receipt';
            console.log(`ATTEMPT ${n + 1} ${a.startedAt} -> ${end}: logged-in ${ticks} t, logins ${logins}, relogs ${relogs} (${relogs * 6} t on each open board)`);
            const led = ledgerView(a.text, account);
            // No login line: the stage ran on a session carried in from the stage before it, whose login and LEDGER line
            // belong to the stage that opened or settles it (live-runner.ts carriedSession).
            if (!logins && ticks) console.log('  a session carried in from the stage before: its login and LEDGER line are in another stage log');
            if (led?.carriedTicks) console.log(`  LEDGER of a session carried in: ${led.carriedTicks} t from its login in an earlier stage (not this stage's share)`);
            if (led?.ticks) {
                const top = Object.entries(led.idleBy).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]) => `${k}:${v}`).join(',');
                console.log(`  LEDGER ${led.ticks} t: idle ${led.idle} (${pct(led.idle, led.ticks)}), move ${led.move}, standing still ${led.standStill}; idle by ${top || 'none'}; longest idles ${led.longestIdles.slice(0, 5).map(i => `${i.ticks}@${i.at}`).join(' ') || 'none'}`);
            }
            const toMs = Date.parse(r?.finishedAt ?? '') || Date.parse(a.startedAt) + 24 * 3600_000;
            const files = recordsIn(join(root, '.practice', 'ticks'), account, Date.parse(a.startedAt), toMs);
            if (!files.length) console.log('  TICK_RECORD none started in this attempt (live records need TICK_RECORD=1; tick-record.ts keeps 3 days)');
            if (measure && files.length) {
                const spans: Span[] = [];
                for (const f of files) spans.push(...await recordRowSpans(f, row, relative(root, f), account, true));
                measured.push({ label: `live ${account} attempt ${n + 1}`, kind: 'live', spans });
            }
            for (const f of files) {
                let v: RecordView;
                try { const { lines, complete } = readRecordLines(readFileSync(f)); v = recordView(relative(root, f).replace(/\\/g, '/'), lines, complete); } catch (e) { console.log(`  TICK_RECORD ${f}: unreadable (${String(e)})`); continue; }
                console.log(`  TICK_RECORD ${v.file} (${v.script}${v.complete ? '' : ', still open'}${v.cut ? ', cut at the size cap' : ''}): ${v.commands} commands in ${v.ticks} t, ${v.perTick.toFixed(2)} a tick; refused ${v.refused.count}${v.refused.top.length ? ` (${v.refused.top.map(([k, c]) => `${c}x ${k}`).join('; ')})` : ''}; no result ${v.noResult}; repeats within 2 t ${v.repeats.count}${v.repeats.top.length ? ` (${v.repeats.top.map(([k, c]) => `${k}:${c}`).join(',')})` : ''}`);
                console.log(`    longest waits with no command: ${v.waits.map(w => `${w.ticks} t (t${w.from}->t${w.to}, then ${w.next})`).join('; ') || 'none'}`);
            }
        }
        const unlogged = receipts.filter(r => !attempts.some(a => a.startedAt === r.startedAt));
        for (const r of unlogged) console.log(`RECEIPT ${r.stage} ${r.startedAt} -> ${r.pass ? 'pass' : 'FAIL'} ${r.finishedAt}: no stage log section (the log was overwritten or removed)`);
        console.log(`TOTAL ${account} ${row}: ${attempts.length} attempt(s), logged-in ${total} t against planner ${planned ?? '?'} t${planned ? ` (${(total / planned).toFixed(2)}x)` : ''}`);
    }

    console.log('\n== practice');
    const practice = [...localBenchRows(join(root, '.practice', 'sim', 'aio-bench', 'last.json'), row), ...hostedPracticeRows(join(root, '.practice', 'route-runs'), row).slice(0, 9)];
    if (!practice.length) console.log(`PRACTICE none: no hosted route-chain report or local bench row names ${row}`);
    for (const p of practice) console.log(`PRACTICE ${p.source}: ${p.ok ? 'ok' : 'FAIL'} ${p.ticks ?? '?'} t${p.ledgerTicks !== undefined ? `, ledger ${p.ledgerTicks} t` : ''}${p.idle !== undefined ? `, idle ${p.idle} (${pct(p.idle, p.ledgerTicks ?? 0)})` : ''}${p.cached ? ', cached' : ''}`);

    // The route case of the row in the default order: a row inside a carried session runs in its group's segment.
    const { planRouteSegments } = await import('../scripts/measure/ironman-plan-route');
    delete process.env.IRONMAN_PLAN_ACCOUNT;
    const segments = planRouteSegments();
    const at = segments.findIndex(s => s.rows.includes(row));
    const out = `.practice/stage-review/packets/${row}`;
    if (at < 0) console.log(`PACKETS ${row} is in no segment of ironman-plan-stages before its first gap row`);
    else {
        const key = `extra:route:ironman-plan-stages:${String(at).padStart(2, '0')}-${segments[at]!.id}`;
        console.log(`PACKETS case ${key}${segments[at]!.id === row ? '' : ` (the row runs in the session of ${segments[at]!.rows.join(',')})`}; it starts from its preset, not the chain's save. Record with:`);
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
    console.log(`SHARED order: the default plan order (${order.length} rows; MoreHaggis has no order of its own in ironman-seeds.json); accounts ${[...want].join(',')}`);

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

if (import.meta.main) {
    if (process.argv.includes('--help')) {
        console.log('Usage: bun tools/ironman-stage-review.ts <row> [--accounts HaggisIron,IronKilt] [--root <checkout>] [--packets <dir>] [--measure] [--trace <dir>]...');
        console.log('       bun tools/ironman-stage-review.ts --shared [--accounts HaggisIron,IronKilt] [--root <checkout>] [--trace <dir>]...');
        process.exit(0);
    }
    await main(process.argv.slice(2));
}
