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
// with --packets <dir>, sums the packets-*.jsonl files of such a run.
//
// With --measure it also prints the row measure (tools/ironman-row-measure.ts) of each attempt: the live tick records of
// each account, and the bench tick records of the traced hosted route-chain runs in .practice/route-runs/ (route-chain.ts
// --trace writes them to trace/<segment>/ticks/) or the folders given with --trace. Per attempt: the board cost, the
// phases with ticks, commands, idle split and packets, the floor of each phase, the waste above it, and bench against live.
//
// The ready rule. A row is ready when every phase of its live attempts is within max(10%, 20 t) of its floor, or the
// excess has a named cause that no code change can cut: a server timer, other players at the spot, shop stock, or a
// random event. A phase whose floor is "best seen" passes only when the best attempt names the cause of its ticks.
// Bot waits, refused commands and commands with no effect are causes that code can cut.
//
// Units. Every tick count comes from a tick record, a LEDGER line or a RESULT line, never from wall time (a live tick
// is 400 ms, LIVE_TICK_MS in packages/core/src/websocket-proxy.ts, and a lockstep bench tick has no fixed length). The
// one wall time the tool prints is the offline gap between the sessions of an attempt, in seconds, which costs no
// board tick.
//
// Usage: bun tools/ironman-stage-review.ts <row> [--accounts HaggisIron,IronKilt] [--root <checkout>] [--packets <dir>]
//          [--measure] [--trace <dir>]...
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { constants as zlibConstants, gunzipSync } from 'node:zlib';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { parseLedgers } from '../scripts/measure/route-chain';
import { stageLogsFor } from '../scripts/ironman-live-run/stage-logs';
import { stageRowId } from '../scripts/ironman-live-run/ready-gate';
import { parseStageLog } from './ironman-stage-audit';
import { measureReport, measureSpan, rowSpans, type Attempt as MeasureAttempt, type PathSteps, type Span } from './ironman-row-measure';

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
    return { lines, complete: lines.some(l => l.k === 'end') };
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

/** The sums of the packets-*.jsonl files of a --profile bench run (packages/core/src/inprocess/packet-counts.ts). */
export function packetSum(dir: string, actor = 'main'): PacketSum {
    const sum: PacketSum = { files: 0, drains: 0, encoded: 0, keepalives: 0, ambiguous: 0, opcodes: [] };
    if (!existsSync(dir)) return sum;
    const prefix = actor === 'main' ? 'packets-' : `${actor}-packets-`;
    const ops = new Map<number, number>();
    for (const f of readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith('.jsonl'))) {
        sum.files++;
        for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
            if (!line) continue;
            let r: any;
            try { r = JSON.parse(line); } catch { continue; }
            if (r.kind !== 'drain' && r.kind !== 'end') continue;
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
            if (measure && files.length) measured.push({ label: `live ${account} attempt ${n + 1}`, kind: 'live', spans: files.flatMap(f => recordRowSpans(f, row, relative(root, f), account, true)) });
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
        const s = packetSum(resolve(packetsDir));
        console.log(`PACKETS ${packetsDir}: ${s.files} file(s), ${s.drains} tick drains, ${s.encoded} client packets (${s.keepalives} keepalives), ${s.ambiguous} ambiguous drains; top opcodes ${s.opcodes.slice(0, 8).map(([op, c]) => `${op}:${c}`).join(' ') || 'none'}`);
    }
    if (measure) {
        measured.push(...benchAttempts([...traceDirs, ...tracedRuns(join(root, '.practice', 'route-runs'))], row, root));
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
export function recordRowSpans(file: string, row: string, source: string, account: string, whole: boolean): Span[] {
    const { lines } = readRecordLines(readFileSync(file));
    const meta = lines.find(l => l.k === 'meta') ?? {};
    const end = lines.find(l => l.k === 'end');
    const spans = rowSpans(lines);
    const marked = spans.some(s => s.row !== null);
    const mine = spans.filter(s => s.row === row || (!marked && whole));
    const startedAt = Number(meta.startedAt ?? 0);
    return mine.map(s => measureSpan(lines, s.from, s.to, {
        source: source.replace(/\\/g, '/'), account: String(meta.account ?? account), row, file, login: s.login, startedAt, ...(s.steps ? { steps: s.steps } : {}),
        // The last write of the file is the wall time the session ended; ticks never give a wall time.
        ...(end ? { endedAt: statSync(file).mtimeMs } : {}),
    }));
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

/** One bench attempt per bench account (a seed of a run): the spans of `row` in its tick records under each folder. */
export function benchAttempts(seedDirs: readonly string[], row: string, root: string): MeasureAttempt[] {
    const out: MeasureAttempt[] = [];
    for (const dir of seedDirs) {
        if (!existsSync(dir)) continue;
        const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).map(f => join(dir, f)).sort();
        const spans = files.flatMap(f => recordRowSpans(f, row, relative(root, f), '?', false));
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

if (import.meta.main) {
    if (process.argv.includes('--help')) {
        console.log('Usage: bun tools/ironman-stage-review.ts <row> [--accounts HaggisIron,IronKilt] [--root <checkout>] [--packets <dir>] [--measure] [--trace <dir>]...');
        process.exit(0);
    }
    await main(process.argv.slice(2));
}
