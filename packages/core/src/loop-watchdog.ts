// A blocked event loop cannot time itself: a synchronous search or flood that never returns stops every timer, the
// status heartbeat too, and the supervisor sees the stall only after 15 minutes with no output (Swordinhand's
// aio-fighter run, pid 27940: alive at 75% of one core, no heartbeat from 12:30:29). The main loop stores the time and
// its last log line in shared memory each second; a dedicated watchdog thread monitors them. On Windows x64 a native
// 64 KiB OS thread (loop-watchdog-native.c via bun:ffi cc) avoids committing a ~26-31 MB second JSC Worker VM per
// process, invoking loop-watchdog-worker.ts --report only if a stall actually occurs. Other platforms or fallback
// runs use the Worker thread.
import { mkdirSync } from 'node:fs';
import { appendFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loopLagFile } from './practice-paths';

const PHASE_BYTES = 1024;
const FILES_BYTES = 8192;
const CMD_BYTES = 4096;
const DUMP_PATH_BYTES = 1024;
const STATE_BYTES = 48 + PHASE_BYTES + FILES_BYTES + CMD_BYTES + DUMP_PATH_BYTES;
const OFF_BEAT_MS = 0;
const OFF_STOP = 8;
const OFF_REPORTED = 12;
const OFF_STALL_MS = 16;
const OFF_POLL_MS = 20;
const OFF_PID = 24;
const OFF_EXIT = 28;
const OFF_SEQ = 32;
const OFF_PHASE_LEN = 36;
const OFF_FILES_LEN = 40;
const OFF_PHASE = 48;
const OFF_FILES = OFF_PHASE + PHASE_BYTES;
const OFF_CMD = OFF_FILES + FILES_BYTES;
const OFF_DUMP_PATH = OFF_CMD + CMD_BYTES;

export const DEFAULT_LOOP_STALL_MS = 60_000;
export const DEFAULT_LOOP_LAG_SAMPLE_MS = 200;
export const LOOP_LAG_WARN_MS = 500;
export const LOOP_LAG_SEVERE_MS = 2_000;
export const LOOP_LAG_CRITICAL_MS = 10_000;
export const BREADCRUMB_SEPARATOR = '\x1e';
const MAX_BREADCRUMBS = 16;
const WARN_COOLDOWN_MS = 1_000;

export const loopStallMs = () => { const v = Number(process.env.LOOP_STALL_MS ?? DEFAULT_LOOP_STALL_MS); return Number.isFinite(v) ? v : DEFAULT_LOOP_STALL_MS; };
export const loopLagSampleMs = () => {
    const raw = process.env.LOOP_LAG_SAMPLE_MS;
    if (raw === undefined || raw === '') return DEFAULT_LOOP_LAG_SAMPLE_MS;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : DEFAULT_LOOP_LAG_SAMPLE_MS;
};

export interface LoopLagReport {
    pid: number;
    lagMs: number;
    tier: 'warn' | 'severe' | 'critical';
    rssMb: number;
    heapMb: number;
    lastPhase: string;
    breadcrumbs: string[];
    activeBot?: string;
    botPhases?: Record<string, string>;
}

export type WatchdogOptions = {
    stallMs?: number;
    // How often the main loop beats and the worker looks (ms).
    beatMs?: number;
    // End the process on a stall (default true). A test may keep it to read the outputs.
    exit?: boolean;
    // Event-loop lag sampler interval in ms (default 200; 0 disables).
    lagSampleMs?: number;
    // Optional sink for LOOP_LAG telemetry (defaults to writing LOOP_LAG JSON to stdout).
    onLag?: (report: LoopLagReport) => void;
};

type WorkerShared = { beat: Float64Array; phaseLength: Int32Array; phase: Uint8Array };
type NativeLib = {
    symbols: {
        wd_now_ms(): bigint | number;
        wd_start(statePtr: unknown): unknown;
        wd_stop(handle: unknown, statePtr: unknown): void;
    };
};

type RunningState = {
    kind: 'native';
    timer: ReturnType<typeof setInterval>;
    lagTimer: ReturnType<typeof setInterval> | null;
    files: Set<string>;
    lib: NativeLib;
    handle: unknown;
    stateBuf: Uint8Array;
    stateView: DataView;
    statePtr: unknown;
    lastEncodedPhase: string;
} | {
    kind: 'worker';
    worker: Worker;
    timer: ReturnType<typeof setInterval>;
    lagTimer: ReturnType<typeof setInterval> | null;
    shared: WorkerShared;
    files: Set<string>;
};

let running: RunningState | null = null;
let nativeLib: NativeLib | null | undefined;
let lastLine = '';
let activeBot = '';
const breadcrumbs: string[] = [];
const botPhases = new Map<string, { name: string; lastLine: string; breadcrumbs: string[]; at: number }>();
const MAX_BOT_PHASES = 32;
const MAX_BOT_BREADCRUMBS = 4;
const encoder = new TextEncoder();

function sanitizePhase(label: string, maxLen = 160): string {
    return label.replace(/[\r\n\x1e]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/** Records a phase breadcrumb in the bounded ring buffer for LOOP_LAG and LOOP_STALL attribution. */
export function recordLoopPhase(label: string): void {
    const clean = sanitizePhase(label);
    if (!clean) return;
    if (breadcrumbs.length > 0 && breadcrumbs[breadcrumbs.length - 1] === clean) return;
    if (breadcrumbs.length >= MAX_BREADCRUMBS) breadcrumbs.shift();
    breadcrumbs.push(clean);
}

/** Returns the most recent phase breadcrumbs (oldest to newest). */
export function recentLoopBreadcrumbs(limit = 8): string[] {
    if (limit <= 0 || breadcrumbs.length === 0) return [];
    return breadcrumbs.slice(-limit);
}

/** Clears recorded loop phase and breadcrumbs (for isolated tests). */
export function resetLoopBreadcrumbs(): void {
    lastLine = '';
    activeBot = '';
    breadcrumbs.length = 0;
    botPhases.clear();
}

export function clearLoopBotPhase(bot: string): void {
    botPhases.delete(bot.toLowerCase());
}

// The last log line of the process: the phase a stall report names.
export function noteLoopPhase(line: string, bot?: string): void {
    lastLine = line;
    recordLoopPhase(line);
    const tagged = bot ?? /^\[([A-Za-z0-9_ -]{1,12})\]\s/.exec(line)?.[1];
    if (!tagged) return;
    const key = tagged.toLowerCase();
    activeBot = tagged;
    let entry = botPhases.get(key);
    if (!entry) {
        if (botPhases.size >= MAX_BOT_PHASES) {
            const oldest = botPhases.keys().next().value;
            if (oldest !== undefined) botPhases.delete(oldest);
        }
        entry = { name: tagged, lastLine: '', breadcrumbs: [], at: 0 };
        botPhases.set(key, entry);
    }
    entry.name = tagged;
    entry.lastLine = line;
    entry.at = Date.now();
    const clean = sanitizePhase(line, 120);
    if (clean && entry.breadcrumbs[entry.breadcrumbs.length - 1] !== clean) {
        if (entry.breadcrumbs.length >= MAX_BOT_BREADCRUMBS) entry.breadcrumbs.shift();
        entry.breadcrumbs.push(clean);
    }
}

function encodePhasePayload(): string {
    const cleanPhase = sanitizePhase(lastLine, 240);
    const crumbs = recentLoopBreadcrumbs(6);
    if (crumbs.length === 0 && botPhases.size === 0) return cleanPhase;
    if (botPhases.size > 0) {
        const ordered = [...botPhases.values()].sort((a, b) => b.at - a.at);
        for (let limit = ordered.length; limit >= 1; limit--) {
            const bots: Record<string, { p: string; b?: string[] }> = {};
            for (let i = 0; i < limit; i++) {
                const entry = ordered[i]!;
                bots[entry.name.toLowerCase()] = i === 0
                    ? { p: sanitizePhase(entry.lastLine, 140), b: entry.breadcrumbs.slice(-3) }
                    : { p: sanitizePhase(entry.lastLine, 100) };
            }
            const candidate = `${cleanPhase}${BREADCRUMB_SEPARATOR}${JSON.stringify({
                b: crumbs.slice(-4),
                ...(activeBot ? { active: activeBot } : {}),
                bots,
            })}`;
            if (encoder.encode(candidate).length <= PHASE_BYTES) return candidate;
        }
    }
    // Keep the phase text intact and pack recent breadcrumbs after ASCII RS (0x1e) within PHASE_BYTES.
    let kept = crumbs;
    while (kept.length > 0) {
        const candidate = `${cleanPhase}${BREADCRUMB_SEPARATOR}${JSON.stringify(kept)}`;
        if (encoder.encode(candidate).length <= PHASE_BYTES) return candidate;
        kept = kept.slice(1);
    }
    return cleanPhase;
}

export const LOOP_LAG_MAX_BYTES = 2_000_000;
const lagWriteQueues = new Map<string, Promise<void>>();

/** Appends a LOOP_LAG record asynchronously into a bounded JSONL file, rotating at `maxBytes`. */
export function appendLoopLagRecord(
    report: LoopLagReport & { at?: number; server?: string },
    file = loopLagFile(),
    maxBytes = LOOP_LAG_MAX_BYTES,
): Promise<void> {
    const key = file.toLowerCase();
    const prev = lagWriteQueues.get(key) ?? Promise.resolve();
    const next = prev.then(async () => {
        mkdirSync(dirname(file), { recursive: true });
        try {
            const st = await stat(file);
            if (st.size >= maxBytes) {
                await rm(`${file}.1`, { force: true }).catch(() => {});
                await rename(file, `${file}.1`).catch(() => {});
            }
        } catch { /* file does not exist yet */ }
        const line = JSON.stringify({ at: report.at ?? Date.now(), ...report }) + '\n';
        await appendFile(file, line);
    }).catch(() => { /* lag log is best-effort */ });
    lagWriteQueues.set(key, next);
    void next.finally(() => { if (lagWriteQueues.get(key) === next) lagWriteQueues.delete(key); });
    return next;
}

/** Builds an `onLag` sink that prints LOOP_LAG to stdout and persists severe/critical lags to `.practice/live/loop-lag.jsonl`. */
export function createLiveLagSink(opts: { file?: string; maxBytes?: number; server?: string } = {}): (report: LoopLagReport) => void {
    return (report: LoopLagReport) => {
        try { process.stdout.write(`LOOP_LAG ${JSON.stringify(report)}\n`); } catch { /* stdout closed */ }
        if (report.tier === 'severe' || report.tier === 'critical') {
            void appendLoopLagRecord(
                opts.server ? { ...report, server: opts.server } : report,
                opts.file,
                opts.maxBytes,
            );
        }
    };
}

function startLagSampler(sampleMs: number, onLag?: (report: LoopLagReport) => void): ReturnType<typeof setInterval> | null {
    if (sampleMs <= 0) return null;
    const emit = onLag ?? ((report: LoopLagReport) => {
        try { process.stdout.write(`LOOP_LAG ${JSON.stringify(report)}\n`); } catch { /* stdout closed */ }
    });
    let expected = performance.now() + sampleMs;
    let lastWarnAt = -Infinity;
    const timer = setInterval(() => {
        const now = performance.now();
        const lagMs = Math.max(0, Math.round(now - expected));
        expected = now + sampleMs;
        if (lagMs < LOOP_LAG_WARN_MS) return;
        const tier: LoopLagReport['tier'] = lagMs >= LOOP_LAG_CRITICAL_MS
            ? 'critical'
            : lagMs >= LOOP_LAG_SEVERE_MS
                ? 'severe'
                : 'warn';
        if (tier === 'warn' && now - lastWarnAt < WARN_COOLDOWN_MS) return;
        lastWarnAt = now;
        const mem = process.memoryUsage();
        const perBot = botPhases.size > 0
            ? Object.fromEntries([...botPhases.values()].map(b => [b.name, sanitizePhase(b.lastLine, 120)]))
            : undefined;
        emit({
            pid: process.pid,
            lagMs,
            tier,
            rssMb: Math.round(mem.rss / 1_048_576),
            heapMb: Math.round(mem.heapUsed / 1_048_576),
            lastPhase: sanitizePhase(lastLine, 240),
            breadcrumbs: recentLoopBreadcrumbs(8),
            ...(activeBot ? { activeBot } : {}),
            ...(perBot ? { botPhases: perBot } : {}),
        });
    }, sampleMs);
    (timer as { unref?(): void }).unref?.();
    return timer;
}

function loadNativeLib(): NativeLib | null {
    if (nativeLib !== undefined) return nativeLib;
    if (process.platform !== 'win32' || process.arch !== 'x64' || process.env.LOOP_WATCHDOG_MODE === 'worker') {
        nativeLib = null;
        return null;
    }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const ffi = require('bun:ffi') as { cc: (opts: unknown) => NativeLib };
        const source = fileURLToPath(new URL('./loop-watchdog-native.c', import.meta.url));
        nativeLib = ffi.cc({
            source,
            library: ['kernel32'],
            symbols: {
                wd_now_ms: { args: [], returns: 'u64' },
                wd_start: { args: ['ptr'], returns: 'ptr' },
                wd_stop: { args: ['ptr', 'ptr'], returns: 'void' },
            },
        });
        return nativeLib;
    } catch {
        nativeLib = null;
        return null;
    }
}

function writeNativeCString(buf: Uint8Array, offset: number, maxBytes: number, value: string): void {
    const encoded = encoder.encode(value);
    const len = Math.min(encoded.length, maxBytes - 1);
    buf.set(encoded.subarray(0, len), offset);
    buf[offset + len] = 0;
}

function updateNativeBuffers(r: Extract<RunningState, { kind: 'native' }>, writePhase: boolean, writeFiles: boolean): void {
    const seq = r.stateView.getUint32(OFF_SEQ, true);
    r.stateView.setUint32(OFF_SEQ, (seq + 1) >>> 0, true);
    if (writePhase) {
        const encodedPayload = encodePhasePayload();
        const bytes = encoder.encode(encodedPayload);
        const n = Math.min(bytes.length, PHASE_BYTES);
        r.stateBuf.set(bytes.subarray(0, n), OFF_PHASE);
        r.stateView.setUint32(OFF_PHASE_LEN, n, true);
        r.lastEncodedPhase = encodedPayload;
    }
    if (writeFiles) {
        const joined = [...r.files].join('\n');
        const bytes = encoder.encode(joined);
        const n = Math.min(bytes.length, FILES_BYTES);
        r.stateBuf.set(bytes.subarray(0, n), OFF_FILES);
        r.stateView.setUint32(OFF_FILES_LEN, n, true);
    }
    r.stateView.setUint32(OFF_SEQ, (seq + 2) >>> 0, true);
}

function beatNative(r: Extract<RunningState, { kind: 'native' }>): void {
    const now = BigInt(r.lib.symbols.wd_now_ms());
    r.stateView.setBigUint64(OFF_BEAT_MS, now, true);
    const payload = encodePhasePayload();
    if (payload !== r.lastEncodedPhase) updateNativeBuffers(r, true, false);
}

function beatWorker(shared: WorkerShared): void {
    shared.beat[0] = Date.now();
    const bytes = encoder.encode(encodePhasePayload());
    const n = Math.min(bytes.length, PHASE_BYTES);
    shared.phase.set(bytes.subarray(0, n));
    Atomics.store(shared.phaseLength, 0, n);
}

function startNativeWatchdog(
    stallMs: number,
    beatMs: number,
    exit: boolean,
    lagTimer: ReturnType<typeof setInterval> | null,
): Extract<RunningState, { kind: 'native' }> | null {
    const lib = loadNativeLib();
    if (!lib) return null;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const ffi = require('bun:ffi') as { ptr: (buf: Uint8Array) => unknown };
        const stateBuf = new Uint8Array(STATE_BYTES);
        const stateView = new DataView(stateBuf.buffer, stateBuf.byteOffset, stateBuf.byteLength);
        const pollMs = Math.max(50, Math.min(beatMs, 1000));
        const dumpPath = join(tmpdir(), `rs-wd-${process.pid}-${Date.now().toString(36)}.tmp`);
        const workerPath = fileURLToPath(new URL('./loop-watchdog-worker.ts', import.meta.url));
        const cmd = `"${process.execPath}" --smol "${workerPath}" --report "${dumpPath}"`;

        stateView.setBigUint64(OFF_BEAT_MS, BigInt(lib.symbols.wd_now_ms()), true);
        stateView.setUint32(OFF_STOP, 0, true);
        stateView.setUint32(OFF_REPORTED, 0, true);
        stateView.setUint32(OFF_STALL_MS, Math.max(1, Math.round(stallMs)), true);
        stateView.setUint32(OFF_POLL_MS, Math.round(pollMs), true);
        stateView.setUint32(OFF_PID, process.pid >>> 0, true);
        stateView.setUint32(OFF_EXIT, exit ? 1 : 0, true);
        stateView.setUint32(OFF_SEQ, 0, true);
        stateView.setUint32(OFF_PHASE_LEN, 0, true);
        stateView.setUint32(OFF_FILES_LEN, 0, true);
        writeNativeCString(stateBuf, OFF_CMD, CMD_BYTES, cmd);
        writeNativeCString(stateBuf, OFF_DUMP_PATH, DUMP_PATH_BYTES, dumpPath);

        const statePtr = ffi.ptr(stateBuf);
        const r: Extract<RunningState, { kind: 'native' }> = {
            kind: 'native',
            timer: null as unknown as ReturnType<typeof setInterval>,
            lagTimer,
            files: new Set(),
            lib,
            handle: null,
            stateBuf,
            stateView,
            statePtr,
            lastEncodedPhase: '\0',
        };
        updateNativeBuffers(r, true, true);
        const handle = lib.symbols.wd_start(statePtr);
        if (!handle) return null;
        r.handle = handle;
        const timer = setInterval(() => beatNative(r), beatMs);
        (timer as { unref?(): void }).unref?.();
        r.timer = timer;
        return r;
    } catch {
        return null;
    }
}

/** Returns true when a process-wide loop watchdog is currently running. */
export function isLoopWatchdogRunning(): boolean {
    return running !== null;
}

/** Starts the one watchdog of this process (a no-op when one runs or LOOP_STALL_MS is 0). */
export function startLoopWatchdog(o: WatchdogOptions = {}): void {
    const stallMs = o.stallMs ?? loopStallMs();
    if (running || stallMs <= 0) return;
    const beatMs = o.beatMs ?? 1000;
    const exit = o.exit ?? true;
    const lagSample = o.lagSampleMs ?? loopLagSampleMs();
    const lagTimer = startLagSampler(lagSample, o.onLag);

    const native = startNativeWatchdog(stallMs, beatMs, exit, lagTimer);
    if (native) {
        running = native;
        return;
    }

    const shared: WorkerShared = {
        beat: new Float64Array(new SharedArrayBuffer(8)),
        phaseLength: new Int32Array(new SharedArrayBuffer(4)),
        phase: new Uint8Array(new SharedArrayBuffer(PHASE_BYTES)),
    };
    beatWorker(shared);
    const worker = new Worker(new URL('./loop-watchdog-worker.ts', import.meta.url).href) as Worker & { unref?(): void };
    worker.postMessage({ kind: 'start', beat: shared.beat, phaseLength: shared.phaseLength, phase: shared.phase, stallMs, beatMs, exit, pid: process.pid });
    worker.unref?.();
    const timer = setInterval(() => beatWorker(shared), beatMs);
    (timer as { unref?(): void }).unref?.();
    running = { kind: 'worker', worker, timer, lagTimer, shared, files: new Set() };
}

// A status file that the watchdog marks as stalled (status.ts startStatus adds its file and removes it on stop).
export function watchStatusFile(file: string): () => void {
    if (!running) return () => {};
    const r = running;
    r.files.add(file);
    if (r.kind === 'native') updateNativeBuffers(r, false, true);
    else r.worker.postMessage({ kind: 'files', files: [...r.files] });
    return () => {
        if (running !== r) return;
        r.files.delete(file);
        if (r.kind === 'native') updateNativeBuffers(r, false, true);
        else r.worker.postMessage({ kind: 'files', files: [...r.files] });
    };
}

export function stopLoopWatchdog(): void {
    if (!running) return;
    const r = running;
    running = null;
    clearInterval(r.timer);
    if (r.lagTimer) clearInterval(r.lagTimer);
    if (r.kind === 'native') {
        r.lib.symbols.wd_stop(r.handle, r.statePtr);
    } else {
        void r.worker.terminate();
    }
}
