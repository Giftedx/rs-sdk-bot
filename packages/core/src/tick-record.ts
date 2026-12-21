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
//   {k:'cut',t,rawBytes}  size limit reached; only the session footer follows
//   {k:'end',t,reason,ticks,rawBytes,cpuMs}
import { close as fsClose, existsSync, mkdirSync, openSync, readdirSync, readFileSync, write as fsWrite } from 'node:fs';
import { readdir, readFile, rmdir, stat, unlink } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { gunzipSync, gzip, gzipSync } from 'node:zlib';
import { PROTECTED_IRONMAN_ACCOUNTS } from './ironman-ground-gate';
import { isLocalServer } from './localserver';

export const RECORD_VERSION = 1;

// Shared cache-version registry for immutable/memoized top-level BotState snapshots (set by headless-slim.ts).
// A recorder skips JSON.stringify for a key only when its WeakMap token matches the token already serialized for
// that key in the same recorder; any miss, key removal, or non-tagged object falls through to JSON.stringify.
const STATE_CACHE_TOKENS_KEY = Symbol.for('rs-sdk-bot.stateCacheTokens');
export const stateCacheTokens: WeakMap<object, number> =
    ((globalThis as Record<symbol, unknown>)[STATE_CACHE_TOKENS_KEY] as WeakMap<object, number> | undefined) ??
    (((globalThis as Record<symbol, unknown>)[STATE_CACHE_TOKENS_KEY] = new WeakMap<object, number>()) as WeakMap<object, number>);
export function tagStateCache<T extends object>(value: T, token: number): T {
    stateCacheTokens.set(value, token);
    return value;
}

// Optional exact-JSON serializer for freshly-built BotState snapshots (set by headless-slim.ts).
// Callers MUST produce output character-for-character identical to JSON.stringify(value).
const STATE_FAST_JSON_KEY = Symbol.for('rs-sdk-bot.stateFastJson');
export const stateFastJson: WeakMap<object, () => string> =
    ((globalThis as Record<symbol, unknown>)[STATE_FAST_JSON_KEY] as WeakMap<object, () => string> | undefined) ??
    (((globalThis as Record<symbol, unknown>)[STATE_FAST_JSON_KEY] = new WeakMap<object, () => string>()) as WeakMap<object, () => string>);
export function tagStateFastJson<T extends object>(value: T, serialize: () => string): T {
    stateFastJson.set(value, serialize);
    return value;
}

// Fast-schema record hook for BotStateCollector -> tickRecorder when shim.ts invokes
// collectBotState() immediately before recorder.publish() with zero intervening user code.
// Allows unchanged lazy getters to be skipped by cache token without materializing or cloning them.
export const FAST_STATE_RECORD_KEY = Symbol.for('rs-sdk-bot.fastStateRecord');
export interface FastStateRecord {
    readonly keys: readonly string[];
    readonly tokens: Int32Array;
    isCurrent(state: object): boolean;
    /** Optional direct exact-JSON serializer by key index, bypassing lazy getter materialization on cache misses. */
    serialize?(index: number): string | undefined;
}
// A synthetic skilling run (tick-record-measure.ts) writes about 84 MB of raw JSON and 2.2-2.4 MB of gzip per
// 6,000 ticks, at 0.23-0.25 ms of process CPU per tick. The cap bounds one record to about 36,000 such ticks.
export const RECORD_MAX_RAW_BYTES = 512 * 2 ** 20;
// Records kept per script. Replay reads the newest few; older ones are deleted when a new record starts.
export const RECORD_KEEP = 24;
export const RECORD_GLOBAL_MAX_BYTES = 256 * 2 ** 20;
export const RECORD_MAX_AGE_MS = 3 * 24 * 3600_000;
// The records of the Iron Man run accounts (ironman-ground-gate.ts PROTECTED_IRONMAN_ACCOUNTS) are the evidence of the
// row reviews (tools/ironman-stage-review.ts --measure). They skip RECORD_KEEP, RECORD_MAX_AGE_MS and the global cap,
// and stay until MoreHaggis passes every row that they hold (ironmanRecordHeld). Past this cap the oldest go first. A
// live record takes about 630 bytes a tick (9.3 MB for IronKilt's 14,800-tick fire Runecraft record), so the cap holds
// about 3.4 million ticks: 15 days of one account logged in at 400 ms a tick.
export const RECORD_IRONMAN_MAX_BYTES = 2 * 2 ** 30;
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

interface DeltaKeySlot {
    readonly key: string;
    readonly encodedKey: string;
    text: string;
    hasText: boolean;
    tok: number;
    hasTok: boolean;
    prim: unknown;
    hasPrim: boolean;
    seenGen: number;
}

interface DeltaTracker {
    slots: Map<string, DeltaKeySlot>;
    activeCount: number;
    gen: number;
    fastKeys: readonly string[] | null;
    fastSlots: DeltaKeySlot[];
}

function createDeltaTracker(): DeltaTracker {
    return { slots: new Map(), activeCount: 0, gen: 0, fastKeys: null, fastSlots: [] };
}

function getDeltaSlot(tracker: DeltaTracker, key: string): DeltaKeySlot {
    let slot = tracker.slots.get(key);
    if (slot === undefined) {
        slot = {
            key,
            encodedKey: JSON.stringify(key) + ':',
            text: '',
            hasText: false,
            tok: 0,
            hasTok: false,
            prim: undefined,
            hasPrim: false,
            seenGen: 0,
        };
        tracker.slots.set(key, slot);
    }
    return slot;
}

function serializeStateDeltaLine(
    tracker: DeltaTracker,
    kind: 's' | 'p',
    tick: number,
    state: unknown,
): string {
    const obj = (state && typeof state === 'object' ? state : {}) as Record<string, unknown>;
    const gen = ++tracker.gen;
    const prevSize = tracker.activeCount;
    let dBody = '';
    let existing = 0;
    let skippedNonJson = false;

    const fast = (obj as Record<symbol, FastStateRecord | undefined>)[FAST_STATE_RECORD_KEY];
    if (fast !== undefined && fast.isCurrent(obj)) {
        const keys = fast.keys;
        if (tracker.fastKeys !== keys) {
            const resolved = new Array<DeltaKeySlot>(keys.length);
            for (let i = 0; i < keys.length; i++) resolved[i] = getDeltaSlot(tracker, keys[i]!);
            tracker.fastKeys = keys;
            tracker.fastSlots = resolved;
        }
        const fastSlots = tracker.fastSlots;
        const tokens = fast.tokens;
        const fastSerialize = fast.serialize;
        const len = fastSlots.length;
        for (let i = 0; i < len; i++) {
            const slot = fastSlots[i]!;
            const fastTok = tokens[i]!;
            if (fastTok !== 0 && slot.hasTok && slot.tok === fastTok && slot.hasText) {
                slot.seenGen = gen;
                existing++;
                continue;
            }
            if (fastSerialize !== undefined) {
                const directText = fastSerialize(i);
                if (directText !== undefined) {
                    const tokAfter = tokens[i]!;
                    const hadText = slot.hasText;
                    if (hadText) existing++;
                    else { slot.hasText = true; tracker.activeCount++; }
                    slot.seenGen = gen;
                    slot.hasPrim = false;
                    if (tokAfter !== 0) { slot.tok = tokAfter; slot.hasTok = true; }
                    else slot.hasTok = false;
                    if (!hadText || slot.text !== directText) {
                        slot.text = directText;
                        dBody += (dBody ? ',' : '') + slot.encodedKey + directText;
                    }
                    continue;
                }
            }
            const value = obj[slot.key];
            if (value === undefined) continue;
            const type = typeof value;
            if (value === null || type === 'boolean' || type === 'number' || type === 'string') {
                if (slot.hasPrim && slot.prim === value) {
                    slot.seenGen = gen;
                    existing++;
                    continue;
                }
                const text = value === null ? 'null'
                    : type === 'boolean' ? (value ? 'true' : 'false')
                    : type === 'number' ? (Number.isFinite(value as number) ? '' + (value as number) : 'null')
                    : JSON.stringify(value as string)!;
                const hadText = slot.hasText;
                if (hadText) existing++;
                else { slot.hasText = true; tracker.activeCount++; }
                slot.seenGen = gen;
                slot.hasTok = false;
                slot.prim = value;
                slot.hasPrim = true;
                if (!hadText || slot.text !== text) {
                    slot.text = text;
                    dBody += (dBody ? ',' : '') + slot.encodedKey + text;
                }
                continue;
            }
            const tok = fastTok !== 0 ? fastTok : (type === 'object' ? stateCacheTokens.get(value as object) : undefined);
            if (tok !== undefined && slot.hasTok && slot.tok === tok && slot.hasText) {
                slot.seenGen = gen;
                existing++;
                continue;
            }
            const fastJson = type === 'object' ? stateFastJson.get(value as object) : undefined;
            const text = fastJson ? fastJson() : JSON.stringify(value);
            if (text === undefined) { skippedNonJson = true; continue; }
            const hadText = slot.hasText;
            if (hadText) existing++;
            else { slot.hasText = true; tracker.activeCount++; }
            slot.seenGen = gen;
            slot.hasPrim = false;
            if (tok !== undefined) { slot.tok = tok; slot.hasTok = true; }
            else slot.hasTok = false;
            if (!hadText || slot.text !== text) {
                slot.text = text;
                dBody += (dBody ? ',' : '') + slot.encodedKey + text;
            }
        }
    } else {
        const keys = Object.keys(obj);
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i]!;
            const value = obj[key];
            if (value === undefined) continue;
            const type = typeof value;
            if (value === null || type === 'boolean' || type === 'number' || type === 'string') {
                const slot = getDeltaSlot(tracker, key);
                if (slot.hasPrim && slot.prim === value) {
                    slot.seenGen = gen;
                    existing++;
                    continue;
                }
                const text = value === null ? 'null'
                    : type === 'boolean' ? (value ? 'true' : 'false')
                    : type === 'number' ? (Number.isFinite(value as number) ? '' + (value as number) : 'null')
                    : JSON.stringify(value as string)!;
                const hadText = slot.hasText;
                if (hadText) existing++;
                else { slot.hasText = true; tracker.activeCount++; }
                slot.seenGen = gen;
                slot.hasTok = false;
                slot.prim = value;
                slot.hasPrim = true;
                if (!hadText || slot.text !== text) {
                    slot.text = text;
                    dBody += (dBody ? ',' : '') + slot.encodedKey + text;
                }
                continue;
            }
            const tok = type === 'object' ? stateCacheTokens.get(value as object) : undefined;
            const slot = getDeltaSlot(tracker, key);
            if (tok !== undefined && slot.hasTok && slot.tok === tok && slot.hasText) {
                slot.seenGen = gen;
                existing++;
                continue;
            }
            const fastJson = type === 'object' ? stateFastJson.get(value as object) : undefined;
            const text = fastJson ? fastJson() : JSON.stringify(value);
            if (text === undefined) { skippedNonJson = true; continue; }
            const hadText = slot.hasText;
            if (hadText) existing++;
            else { slot.hasText = true; tracker.activeCount++; }
            slot.seenGen = gen;
            slot.hasPrim = false;
            if (tok !== undefined) { slot.tok = tok; slot.hasTok = true; }
            else slot.hasTok = false;
            if (!hadText || slot.text !== text) {
                slot.text = text;
                dBody += (dBody ? ',' : '') + slot.encodedKey + text;
            }
        }
    }
    let removedSuffix = '';
    if (existing < prevSize) {
        const x: string[] = [];
        for (const [k, slot] of tracker.slots) {
            if (!slot.hasText || slot.seenGen === gen) continue;
            const v = obj[k];
            if (!Object.hasOwn(obj, k) || v === undefined || (skippedNonJson && JSON.stringify(v) === undefined)) {
                x.push(k);
            }
        }
        if (x.length) {
            for (const k of x) {
                tracker.slots.delete(k);
                tracker.activeCount--;
            }
            tracker.fastKeys = null;
            removedSuffix = `,"x":${JSON.stringify(x)}`;
        }
    }
    const tickJson = Number.isFinite(tick) ? tick : 'null';
    return '{"k":"' + kind + '","t":' + tickJson + ',"d":{' + dBody + '}' + removedSuffix + '}\n';
}

export function applyDelta(state: Record<string, unknown>, line: { d?: Record<string, unknown>; x?: string[] }): Record<string, unknown> {
    const next = { ...state, ...structuredClone(line.d ?? {}) };
    for (const k of line.x ?? []) delete next[k];
    return next;
}

// `sink` receives each line; createTickRecorder wires it to a gzip file. Tests pass an array sink.
export function tickRecorder(meta: RecordMeta, sink: { write(line: string, bytes: number): void; close(): void; retainedBytes?(): number }, opts: { maxRawBytes?: number; now?: () => number } = {}): TickRecorder {
    const max = opts.maxRawBytes ?? RECORD_MAX_RAW_BYTES;
    const clock = opts.now ?? (() => performance.now());
    const tracker = createDeltaTracker();
    let rawBytes = 0, cpuMs = 0, ticks = 0, cut = false, ended = false, lastTick = 0;
    const writeLine = (line: string, tick: number) => {
        if (cut || ended) return;
        const retained = sink.retainedBytes ? sink.retainedBytes() : rawBytes;
        // Every UTF-16 code unit encodes to <= 3 UTF-8 bytes; only scan exact UTF-8 byte length when near max.
        const bytes = sink.retainedBytes
            ? (retained + line.length * 3 <= max ? line.length : Buffer.byteLength(line))
            : line.length;
        if (retained + bytes > max) {
            cut = true;
            const mark = JSON.stringify({ k: 'cut', t: tick, rawBytes }) + '\n';
            rawBytes += mark.length;
            sink.write(mark, mark.length);
            return;
        }
        rawBytes += line.length;
        sink.write(line, bytes);
    };
    const write = (row: object, tick: number) => {
        if (cut || ended) return;
        writeLine(JSON.stringify(row) + '\n', tick);
    };
    const timed = (f: () => void) => { const start = clock(); try { f(); } catch { /* a record must never stop the worker */ } cpuMs += clock() - start; };
    write({ k: 'meta', v: RECORD_VERSION, ...meta }, 0);
    const self: TickRecorder = {
        publish(tick, state, kind) { timed(() => { if (Number.isFinite(tick)) lastTick = tick; if (kind === 's') ticks++; if (!cut && !ended) writeLine(serializeStateDeltaLine(tracker, kind, tick, state), tick); }); },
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
                sink.write(line, sink.retainedBytes ? Buffer.byteLength(line) : line.length);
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
export function createTickRecorder(meta: RecordMeta, opts: { root?: string; env?: Record<string, string | undefined>; maxBytes?: number } = {}): (TickRecorder & { file: string; flushed: Promise<void> }) | null {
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
            .then(async () => {
                const held = await ironmanHeldIn(opts.root ?? repoRoot);
                await pruneRecords(dir, RECORD_KEEP - 1, sessionFiles, held);
                await pruneRecordTree(ticksRoot, { preserve: sessionFiles, held });
            })
            .catch(() => {});
        const fd = openSync(file, 'w');
        let resolveFlushed!: () => void;
        const flushed = new Promise<void>(done => { resolveFlushed = done; });
        // A repo-relative script, so a replay in a build workspace runs that workspace's copy.
        const rel = relative(opts.root ?? repoRoot, meta.script);
        const script = isAbsolute(meta.script) && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replace(/\\/g, '/') : meta.script;
        // Long local route traces use the streaming reader. Count compressed output
        // and outstanding input against the same limit. Regular replay and live
        // records must still fit in memory as one uncompressed document.
        const trace = !!env.BENCH_TRACE && !!env.TICK_RECORD_DIR && isLocalServer(meta.server);
        const maxRaw = Math.min(RECORD_MAX_RAW_BYTES, opts.maxBytes ?? RECORD_MAX_RAW_BYTES);
        // Batch into 256 KB independent RFC 1952 gzip members compressed off-thread via zlib.gzip
        // (capped concurrency to keep RSS flat) and written directly to fd in strict FIFO order.
        const flushThreshold = Math.min(256 * 1024, Math.max(64 * 1024, Math.floor(maxRaw / 4)));
        const MAX_INFLIGHT = 4;
        const MAX_QUEUED = 32;
        let pending: string[] = [], pendingBytes = 0, buffered = 0, compressed = 0;
        let nextSeq = 0, nextWrite = 0, inflight = 0, writing = false, closing = false, fdClosed = false, failed = false;
        const waitQueue: { seq: number; buf: Buffer }[] = [];
        const ready = new Map<number, Buffer>();
        const finishFd = () => {
            if (fdClosed) return;
            fdClosed = true;
            fsClose(fd, () => resolveFlushed());
        };
        const writeBuf = (buf: Buffer, offset: number) => {
            fsWrite(fd, buf, offset, buf.length - offset, null, (err, written) => {
                if (err) {
                    failed = true;
                    writing = false;
                    ready.clear();
                    waitQueue.length = 0;
                    finishFd();
                    return;
                }
                const nextOff = offset + written;
                if (nextOff < buf.length) {
                    writeBuf(buf, nextOff);
                    return;
                }
                writing = false;
                drainReady();
            });
        };
        const drainReady = () => {
            if (writing || failed) return;
            const gz = ready.get(nextWrite);
            if (gz !== undefined) {
                ready.delete(nextWrite++);
                writing = true;
                writeBuf(gz, 0);
                return;
            }
            if (closing && nextWrite === nextSeq && inflight === 0 && waitQueue.length === 0) {
                finishFd();
            }
        };
        const pumpGzip = () => {
            while (!failed && inflight < MAX_INFLIGHT && waitQueue.length > 0) {
                const job = waitQueue.shift()!;
                const rawLen = job.buf.length;
                inflight++;
                gzip(job.buf, { level: 1 }, (err, gz) => {
                    inflight--;
                    if (trace) {
                        buffered -= rawLen;
                        if (!err && gz) compressed += gz.length;
                    }
                    if (err || !gz) {
                        failed = true;
                        ready.clear();
                        waitQueue.length = 0;
                        if (!writing) finishFd();
                        return;
                    }
                    ready.set(job.seq, gz);
                    drainReady();
                    pumpGzip();
                });
            }
        };
        const flush = () => {
            if (pending.length === 0 || failed) return;
            const buf = Buffer.from(pending.join(''), 'utf8');
            pending = [];
            pendingBytes = 0;
            const seq = nextSeq++;
            if (waitQueue.length >= MAX_QUEUED) {
                try {
                    const gz = gzipSync(buf, { level: 1 });
                    if (trace) compressed += gz.length;
                    ready.set(seq, gz);
                    drainReady();
                } catch {
                    failed = true;
                    ready.clear();
                    waitQueue.length = 0;
                    if (!writing) finishFd();
                }
                return;
            }
            if (trace) buffered += buf.length;
            waitQueue.push({ seq, buf });
            pumpGzip();
        };
        const recorder = tickRecorder({ ...meta, script, ...(currentRow && !meta.row ? { row: currentRow } : {}) }, {
            retainedBytes: trace ? () => compressed + buffered + pendingBytes : undefined,
            write(line, bytes) {
                pending.push(line);
                pendingBytes += bytes;
                if (pendingBytes >= flushThreshold) flush();
            },
            close() {
                flush();
                closing = true;
                drainReady();
            },
        }, { maxRawBytes: maxRaw });
        return { file, flushed, ...recorder };
    } catch {
        return null;
    }
}

/** The plan row of a stage id: plan-04-waterfall -> waterfall (plan-stages.ts names each stage plan-NN-<row>). */
export const stageRowId = (stageId: string): string => stageId.replace(/^(?:plan|manual)-\d+[a-z]?-/, '');

/** The receipts of the Iron Man run stages: live-runner.ts writeReceipt appends each one to this file. */
export const ironmanReceiptsFile = (root = repoRoot) => join(root, '.practice', 'ironman-live-run', 'receipts', 'receipts.jsonl');

/** Whether a record stays outside the age and count limits (ironmanRecordHeld). */
export type RecordHeld = (file: string, mtimeMs: number) => boolean;

// A receipt is written after its session ends, so its finish is later than the last write of the session's record.
const RECEIPT_SLACK_MS = 60_000;

/**
 * Which records of the Iron Man run accounts stay, from the receipts text (ironmanReceiptsFile). The rows of a record
 * are the stages of its account's receipts that overlap it, from the start time in its file name to its last write. A
 * record stays while MoreHaggis has not passed one of its rows, or when part of it has no receipt yet (a stage that
 * still runs, or a record from before the receipts).
 */
export function ironmanRecordHeld(receiptsText: string): RecordHeld {
    const passed = new Set<string>();
    const stages = new Map<string, { from: number; to: number; row: string }[]>();
    for (const line of receiptsText.split('\n')) {
        if (!line.trim()) continue;
        let r: { stage?: unknown; account?: unknown; startedAt?: unknown; finishedAt?: unknown; pass?: unknown };
        try { r = JSON.parse(line); } catch { continue; }
        if (typeof r.stage !== 'string' || typeof r.account !== 'string') continue;
        const account = r.account.toLowerCase(), row = stageRowId(r.stage);
        if (account === 'morehaggis' && r.pass === true) passed.add(row);
        const from = Date.parse(String(r.startedAt)), to = Date.parse(String(r.finishedAt));
        if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
        const list = stages.get(account) ?? [];
        list.push({ from, to, row });
        stages.set(account, list);
    }
    return (file, mtimeMs) => {
        const m = /^(.+)-(\d+)\.ticks\.ndjson\.gz$/.exec(basename(file));
        if (!m || !PROTECTED_IRONMAN_ACCOUNTS.has(m[1]!)) return false;
        const start = Number(m[2]);
        const over = (stages.get(m[1]!) ?? []).filter(s => s.from <= mtimeMs && s.to >= start);
        if (!over.length || Math.max(...over.map(s => s.to)) + RECEIPT_SLACK_MS < mtimeMs) return true;
        return over.some(s => !passed.has(s.row));
    };
}

/** ironmanRecordHeld of the receipts in `root`; with no receipts file every record of an Iron Man run account stays. */
export async function ironmanHeldIn(root = repoRoot): Promise<RecordHeld> {
    let text = '';
    try { text = await readFile(ironmanReceiptsFile(root), 'utf8'); } catch { /* no receipts yet */ }
    return ironmanRecordHeld(text);
}

export async function pruneRecords(dir: string, keep: number, preserve?: ReadonlySet<string>, held?: RecordHeld): Promise<void> {
    let entries: string[];
    try { entries = await readdir(dir); }
    catch { return; }
    const files: { file: string; at: number }[] = [];
    for (const f of entries) {
        const full = join(dir, f);
        if (!f.endsWith('.ticks.ndjson.gz') || preserve?.has(full)) continue;
        let at: number;
        try { at = (await stat(full)).mtimeMs; } catch { continue; /* removed concurrently */ }
        if (held?.(full, at)) continue;
        files.push({ file: full, at });
    }
    files.sort((a, b) => b.at - a.at);
    for (const { file } of files.slice(keep)) {
        try { await unlink(file); } catch { /* in use or gone */ }
    }
}

export async function pruneRecordTree(
    rootDir: string,
    opts: { maxBytes?: number; maxAgeMs?: number; preserve?: ReadonlySet<string>; now?: number; held?: RecordHeld; heldMaxBytes?: number } = {},
): Promise<number> {
    const maxBytes = opts.maxBytes ?? RECORD_GLOBAL_MAX_BYTES;
    const heldMaxBytes = opts.heldMaxBytes ?? RECORD_IRONMAN_MAX_BYTES;
    const heldFiles: { file: string; mtimeMs: number; size: number }[] = [];
    let heldBytes = 0;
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
            if (opts.held?.(file, st.mtimeMs)) {
                remainingInDir++;
                heldBytes += st.size;
                heldFiles.push({ file, mtimeMs: st.mtimeMs, size: st.size });
                continue;
            }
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
    if (heldBytes > heldMaxBytes) {
        heldFiles.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const item of heldFiles) {
            if (heldBytes <= heldMaxBytes) break;
            try {
                await unlink(item.file);
                heldBytes -= item.size;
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
