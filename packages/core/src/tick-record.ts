// Per-tick run record: every state publication and every command a worker sends, one gzip NDJSON file per
// session (`.practice/ticks/<script>/<account>-<startedAt>.ticks.ndjson.gz`). packages/core/src/replay.ts runs
// changed worker code against a record and reports the first different command. The file name follows UberMouse
// conductor `tools/replay.ts` (`*.ticks.ndjson.gz`, MIT); no code is copied.
//
// Lines, in the order they happened:
//   {k:'meta',v,account,server,script,argv,startedAt}
//   {k:'s',t,d,x?}  tick publication: d holds the top-level state keys whose JSON changed, x the removed keys
//   {k:'p',t,d,x?}  publication after an action result, same tick
//   {k:'a',t,i,a,direct?}  command i sent (queued sdk_action, or a direct click such as logout)
//   {k:'r',t,i,r}   result of command i
//   {k:'n',t,ops}   the client packet opcodes encoded in tick t, in send order (inprocess/packet-counts.ts opcodeTap)
//   {k:'m',t,row,step?}  a plan row, or a step of it, starts at tick t (markRecords); meta.row names the row open when
//                   the record starts
//   {k:'cut',t,rawBytes}  raw size limit reached; nothing after this line
//   {k:'end',t,reason,ticks,rawBytes,cpuMs}
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { readdir, rmdir, stat, unlink } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { createGzip, gunzipSync } from 'node:zlib';
import { isLocalServer } from './localserver';

export const RECORD_VERSION = 1;
// A synthetic skilling run (tick-record-measure.ts) writes about 84 MB of raw JSON and 2.2-2.4 MB of gzip per
// 6,000 ticks, at 0.23-0.25 ms of process CPU per tick. The cap bounds one record to about 36,000 such ticks.
export const RECORD_MAX_RAW_BYTES = 512 * 2 ** 20;
// Records kept per script. Replay reads the newest few; older ones are deleted when a new record starts.
export const RECORD_KEEP = 24;
export const RECORD_GLOBAL_MAX_BYTES = 256 * 2 ** 20;
export const RECORD_MAX_AGE_MS = 3 * 24 * 3600_000;
const SESSION_KEEP_MAX = 2_000;
const sessionFiles = new Set<string>();
const repoRoot = resolve(import.meta.dir, '..', '..', '..');
export const recordRoot = (root = repoRoot) => join(root, '.practice', 'ticks');
let pruneChain: Promise<unknown> = Promise.resolve();

export interface RecordMeta { account: string; server: string; script: string; argv: string[]; startedAt: number; row?: string }
export interface TickRecorder {
    publish(tick: number, state: unknown, kind: 's' | 'p'): void;
    action(tick: number, index: number, action: unknown, direct: boolean): void;
    result(tick: number, index: number, result: unknown): void;
    /** The client packet opcodes encoded in `tick`. */
    packets(tick: number, ops: readonly number[]): void;
    /** A plan row, or a step of it, starts at the last published tick. */
    mark(row: string, step?: string): void;
    end(tick: number, reason: string): void;
    stats(): { ticks: number; rawBytes: number; cpuMs: number; cut: boolean };
}

// The plan row that runs now (plan-row-live.ts sets it at each PLAN_ROW_START) and the records that are open. A record
// that starts later names the row in its meta line; an open record gets an `m` line. The stage review cuts a session
// that carries several rows at these marks (tools/ironman-stage-review.ts).
let currentRow: string | undefined;
const openRecorders = new Set<TickRecorder>();
export function markRecords(row: string, step?: string): void {
    currentRow = row;
    for (const r of openRecorders) r.mark(row, step);
}

// Shallow delta against the previous publication: the JSON of each top-level key, compared as text.
export function stateDelta(previous: Map<string, string>, state: unknown): { d: Record<string, unknown>; x?: string[] } {
    const d: Record<string, unknown> = {};
    const obj = (state && typeof state === 'object' ? state : {}) as Record<string, unknown>;
    let existing = 0;
    let skippedNonJson = false;
    for (const key of Object.keys(obj)) {
        const value = obj[key];
        if (value === undefined) continue;
        const text = JSON.stringify(value);
        if (text === undefined) { skippedNonJson = true; continue; }
        const prev = previous.get(key);
        if (prev !== undefined) existing++;
        if (prev !== text) { previous.set(key, text); d[key] = value; }
    }
    if (existing < previous.size) {
        const x: string[] = [];
        for (const k of previous.keys()) {
            const v = obj[k];
            if (!Object.hasOwn(obj, k) || v === undefined || (skippedNonJson && JSON.stringify(v) === undefined)) {
                x.push(k);
            }
        }
        if (x.length) {
            for (const k of x) previous.delete(k);
            return { d, x };
        }
    }
    return { d };
}

function serializeStateDeltaLine(previous: Map<string, string>, kind: 's' | 'p', tick: number, state: unknown): string {
    const obj = (state && typeof state === 'object' ? state : {}) as Record<string, unknown>;
    const changed: string[] = [];
    let existing = 0;
    let skippedNonJson = false;
    for (const key of Object.keys(obj)) {
        const value = obj[key];
        if (value === undefined) continue;
        const text = JSON.stringify(value);
        if (text === undefined) { skippedNonJson = true; continue; }
        const prev = previous.get(key);
        if (prev !== undefined) existing++;
        if (prev !== text) {
            previous.set(key, text);
            changed.push(`${JSON.stringify(key)}:${text}`);
        }
    }
    let removedSuffix = '';
    if (existing < previous.size) {
        const x: string[] = [];
        for (const k of previous.keys()) {
            const v = obj[k];
            if (!Object.hasOwn(obj, k) || v === undefined || (skippedNonJson && JSON.stringify(v) === undefined)) {
                x.push(k);
            }
        }
        if (x.length) {
            for (const k of x) previous.delete(k);
            removedSuffix = `,"x":${JSON.stringify(x)}`;
        }
    }
    const tickJson = Number.isFinite(tick) ? tick : 'null';
    return `{"k":"${kind}","t":${tickJson},"d":{${changed.join(',')}}${removedSuffix}}\n`;
}

export function applyDelta(state: Record<string, unknown>, line: { d?: Record<string, unknown>; x?: string[] }): Record<string, unknown> {
    const next = { ...state, ...structuredClone(line.d ?? {}) };
    for (const k of line.x ?? []) delete next[k];
    return next;
}

// `sink` receives each line; createTickRecorder wires it to a gzip file. Tests pass an array sink.
export function tickRecorder(meta: RecordMeta, sink: { write(line: string): void; close(): void }, opts: { maxRawBytes?: number; now?: () => number } = {}): TickRecorder {
    const max = opts.maxRawBytes ?? RECORD_MAX_RAW_BYTES;
    const clock = opts.now ?? (() => performance.now());
    const previous = new Map<string, string>();
    let rawBytes = 0, cpuMs = 0, ticks = 0, cut = false, ended = false, lastTick = 0;
    const writeLine = (line: string, tick: number) => {
        if (cut || ended) return;
        if (rawBytes + line.length > max) {
            cut = true;
            const mark = JSON.stringify({ k: 'cut', t: tick, rawBytes }) + '\n';
            rawBytes += mark.length;
            sink.write(mark);
            return;
        }
        rawBytes += line.length;
        sink.write(line);
    };
    const write = (row: object, tick: number) => {
        if (cut || ended) return;
        writeLine(JSON.stringify(row) + '\n', tick);
    };
    const timed = (f: () => void) => { const start = clock(); try { f(); } catch { /* a record must never stop the worker */ } cpuMs += clock() - start; };
    write({ k: 'meta', v: RECORD_VERSION, ...meta }, 0);
    const self: TickRecorder = {
        publish(tick, state, kind) { timed(() => { if (Number.isFinite(tick)) lastTick = tick; if (kind === 's') ticks++; if (!cut && !ended) writeLine(serializeStateDeltaLine(previous, kind, tick, state), tick); }); },
        action(tick, index, action, direct) { timed(() => write(direct ? { k: 'a', t: tick, i: index, a: action, direct: true } : { k: 'a', t: tick, i: index, a: action }, tick)); },
        result(tick, index, result) { timed(() => write({ k: 'r', t: tick, i: index, r: result ?? null }, tick)); },
        packets(tick, ops) { if (ops.length) timed(() => write({ k: 'n', t: tick, ops }, tick)); },
        mark(row, step) { timed(() => write(step ? { k: 'm', t: lastTick, row, step } : { k: 'm', t: lastTick, row }, lastTick)); },
        end(tick, reason) {
            openRecorders.delete(self);
            if (ended) return;
            timed(() => {
                const line = JSON.stringify({ k: 'end', t: tick, reason, ticks, rawBytes, cpuMs: Math.round(cpuMs * 10) / 10 }) + '\n';
                rawBytes += line.length;
                sink.write(line);
            });
            ended = true;
            sink.close();
        },
        stats: () => ({ ticks, rawBytes, cpuMs, cut }),
    };
    openRecorders.add(self);
    return self;
}

export const scriptKey = (script: string) => basename(script).replace(/\.[cm]?[jt]s$/, '');

// One record per session. Local/sim sessions record unless TICK_RECORD=0; live sessions stay off unless TICK_RECORD=1.
// Returns null when disabled or when the folder cannot be written.
// `flushed` resolves when the file is complete after end(); a process that exits before it loses the gzip trailer.
export function createTickRecorder(meta: RecordMeta, opts: { root?: string; env?: Record<string, string | undefined> } = {}): (TickRecorder & { file: string; flushed: Promise<void> }) | null {
    const env = opts.env ?? process.env;
    if (env.TICK_RECORD === '0') return null;
    if (!isLocalServer(meta.server) && env.TICK_RECORD !== '1') return null;
    try {
        // TICK_RECORD_DIR puts the records of a traced route-chain stage in its uploaded trace folder (route-chain.ts).
        const ticksRoot = env.TICK_RECORD_DIR ? resolve(env.TICK_RECORD_DIR) : recordRoot(opts.root);
        const dir = join(ticksRoot, scriptKey(meta.script));
        mkdirSync(dir, { recursive: true });
        let stamp = meta.startedAt;
        let file = join(dir, `${meta.account.toLowerCase()}-${stamp}.ticks.ndjson.gz`);
        while (existsSync(file)) {
            stamp++;
            file = join(dir, `${meta.account.toLowerCase()}-${stamp}.ticks.ndjson.gz`);
        }
        if (sessionFiles.size >= SESSION_KEEP_MAX) {
            const oldest = sessionFiles.values().next().value;
            if (oldest !== undefined) sessionFiles.delete(oldest);
        }
        sessionFiles.add(file);
        pruneChain = pruneChain
            .then(() => pruneRecords(dir, RECORD_KEEP - 1, sessionFiles))
            .then(() => pruneRecordTree(ticksRoot, { preserve: sessionFiles }))
            .catch(() => {});
        const gzip = createGzip({ level: 1 });
        const out = createWriteStream(file);
        gzip.pipe(out);
        const flushed = new Promise<void>(done => { out.on('close', () => done()); out.on('error', () => done()); gzip.on('error', () => done()); });
        // A repo-relative script, so a replay in a build workspace runs that workspace's copy.
        const rel = relative(opts.root ?? repoRoot, meta.script);
        const script = isAbsolute(meta.script) && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replace(/\\/g, '/') : meta.script;
        const recorder = tickRecorder({ ...meta, script, ...(currentRow && !meta.row ? { row: currentRow } : {}) }, { write: l => { gzip.write(l); }, close: () => { gzip.end(); } });
        return { file, flushed, ...recorder };
    } catch {
        return null;
    }
}

export async function pruneRecords(dir: string, keep: number, preserve?: ReadonlySet<string>): Promise<void> {
    let entries: string[];
    try { entries = await readdir(dir); }
    catch { return; }
    const files: { file: string; at: number }[] = [];
    for (const f of entries) {
        const full = join(dir, f);
        if (!f.endsWith('.ticks.ndjson.gz') || preserve?.has(full)) continue;
        try { files.push({ file: full, at: (await stat(full)).mtimeMs }); } catch { /* removed concurrently */ }
    }
    files.sort((a, b) => b.at - a.at);
    for (const { file } of files.slice(keep)) {
        try { await unlink(file); } catch { /* in use or gone */ }
    }
}

export async function pruneRecordTree(
    rootDir: string,
    opts: { maxBytes?: number; maxAgeMs?: number; preserve?: ReadonlySet<string>; now?: number } = {},
): Promise<number> {
    const maxBytes = opts.maxBytes ?? RECORD_GLOBAL_MAX_BYTES;
    const maxAgeMs = opts.maxAgeMs ?? RECORD_MAX_AGE_MS;
    const now = opts.now ?? Date.now();
    let subdirs: string[];
    try { subdirs = await readdir(rootDir); }
    catch { return 0; }
    const kept: { file: string; dir: string; mtimeMs: number; size: number }[] = [];
    let removed = 0;
    let totalBytes = 0;
    for (const sub of subdirs) {
        const dir = join(rootDir, sub);
        let entries: string[];
        try { entries = await readdir(dir); }
        catch { continue; }
        let remainingInDir = 0;
        for (const name of entries) {
            const file = join(dir, name);
            if (!name.endsWith('.ticks.ndjson.gz')) { remainingInDir++; continue; }
            if (opts.preserve?.has(file)) { remainingInDir++; continue; }
            let st;
            try { st = await stat(file); } catch { continue; }
            if (maxAgeMs > 0 && now - st.mtimeMs >= maxAgeMs) {
                try { await unlink(file); removed++; } catch { remainingInDir++; }
                continue;
            }
            remainingInDir++;
            totalBytes += st.size;
            kept.push({ file, dir, mtimeMs: st.mtimeMs, size: st.size });
        }
        if (remainingInDir === 0) {
            try { await rmdir(dir); } catch { /* non-empty or gone */ }
        }
    }
    if (totalBytes > maxBytes) {
        kept.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const item of kept) {
            if (totalBytes <= maxBytes) break;
            try {
                await unlink(item.file);
                totalBytes -= item.size;
                removed++;
            } catch { /* in use or gone */ }
        }
    }
    return removed;
}

export function readRecord(file: string): any[] {
    return gunzipSync(readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

// The newest `count` complete records of a script that started before `before` (a build's own qualification
// records start after its build task, so they never vouch for it).
export function recentRecords(script: string, before: number, count: number, root = repoRoot): string[] {
    const dir = join(recordRoot(root), scriptKey(script));
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter(f => f.endsWith('.ticks.ndjson.gz'))
        .map(f => ({ file: join(dir, f), at: Number(f.match(/-(\d+)\.ticks\.ndjson\.gz$/)?.[1] ?? NaN) }))
        .filter(r => Number.isFinite(r.at) && r.at < before)
        .sort((a, b) => b.at - a.at).slice(0, count).map(r => r.file);
}
