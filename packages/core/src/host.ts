// Bot host: runs N bot scripts in ONE bun process, so the bots share one pathfinder (rsmod wasm memory and the
// collision data), one world graph, one webclient config cache and one loc index. A bot in its own process pays
// all of that again (research/bot-host.md).
//
// Usage (local practice server, same as a script run):
//   bun packages/core/src/host.ts <script> <bot1> [bot2 ...] [--stagger-ms N] [--mem-every-s N]
//       [--arg <value>]... [--args a,b] [--env <bot> KEY=value]...
// Each bot runs <script> as if started with `bun <script> <bot> <args>`. `--env` adds one variable to one bot's
// environment (repeat it per variable); every bot also sees the host's own environment. Output lines go to stdout
// as `[bot] line` and, without the prefix, to .practice/logs/host-<bot>.log. The host exits when every script has
// finished, with 0 when every script finished ok.
// When <script> is scripts/chain.ts, each `--arg` is a chain step ("scripts/x.ts arg KEY=value", see chain.ts) and
// every bot runs the steps in order inside this process: each step logs in and out like a chain child, ROUNDS in
// the bot's environment repeats the list, and the bot's last RESULT line is the chain's (`RESULT ok chain ...`).
//
// Scripts run unchanged. When the host loads a script it rewrites the source of that one file:
//   import.meta.main                         -> true (parser define on this entry only, never its helpers)
//   process.argv / process.env / process.exit  -> per-bot values (argv[2] is the bot name; env is a copy)
//   console.log / error / warn / info          -> per-bot log
//   the import of packages/core/src/bot        -> a per-bot copy of the module that re-exports bot.ts unchanged,
//                                                  except openBot (per-bot START log) and finish (no process.exit)
// Limits: only the script file itself is rewritten. A helper module that calls finish() or reads process.argv[2]
// for the bot name sees the host values, not the bot's. Scripts that call process.exit() directly stop there (the
// rest of that script does not run), as in a real exit.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { pinnedSource } from './release-pin-load';
import { dirname, join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { BASE_PROCESS_ENV, baseProcessEnv, stripSensitiveEnv } from './base-env';
import { RELOG_REOPEN, bindHostedScope, canRelog, currentHostedScope, openBot, setRelogHook, settle, warmStaticBotTables, withinStopLimit } from './bot';
import { parseStep, runChainSteps, type Step } from './chain-step';
import {
    BOT_CURRENT, BOT_LOAD_FILTER, BOT_MODULE, BOT_Q, botWrapper, hostedCallableSource,
    hostedEntrySource, rewriteScript, SCRIPT_FN_LOAD_FILTER, SCRIPT_FN_Q, SCRIPT_LOAD_FILTER, SCRIPT_Q,
} from './host-rewrite';
import type { Session } from './inprocess';
import { isLocalServer } from './localserver';
import { appendLog, noteWrite } from './log-rotate';
import { createLiveLagSink, startLoopWatchdog } from './loop-watchdog';
import { ensureLiveProcessPriority } from './process-priority';
import { hasStopFile } from './practice-paths';
import { clearStatusLine, noteStatusLine } from './status';
import { shareLocIndex } from './loc-index-share';
import { workerExecution } from './worker-execution';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';

export { baseProcessEnv, botWrapper, hostedCallableSource, hostedEntrySource, rewriteScript };

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
const BASE_ENV: Record<string, string | undefined> = BASE_PROCESS_ENV;

export interface HostedBot {
    name: string;
    script: string;
    args?: string[];
    env?: Record<string, string>;
    // Scripts in a row, as scripts/chain.ts runs them: each step logs in and out; env.ROUNDS repeats the list
    // (0: until a stop file or a round with no ok step). With steps, `script` and `args` are not run.
    steps?: Step[];
}

// The chain script path names the host's chain mode: its arguments are step texts, not script arguments.
export const isChainScript = (script: string): boolean => /(^|[\\/])scripts[\\/]chain\.ts$/.test(script);

export interface HostedResult {
    name: string;
    ok: boolean;
    code: number;
    result: string;
}

class HostExit extends Error {
    constructor(readonly code: number) { super(`host exit ${code}`); }
}

type OpenOptions = NonNullable<Parameters<typeof openBot>[1]>;
export function hostedOpenOptions(log: (line: string) => void, defaultStop: NonNullable<OpenOptions['onStop']>, opts: OpenOptions = {}): OpenOptions {
    // A custom callback cancels work/banks products before the worker calls its
    // own finish. Only scripts without that policy use the host's final stop.
    // The log is never undefined here: openBot (bot/open.ts) sends a call without a log back to the hosted bot.
    return { ...opts, log: opts.log ?? log, onStop: opts.onStop ?? defaultStop, onSessionEnd: opts.onSessionEnd ?? defaultStop };
}

/** Waits for the logins that a stopped worker still opens, inside the stop limit (bot/settle.ts). A login that comes later settles itself. */
export const openingsEnd = (pending: readonly Promise<unknown>[], ms?: number): Promise<unknown> =>
    pending.length ? withinStopLimit<unknown>([], 'login of a stopped worker', Promise.allSettled(pending), () => undefined, { ms }) : Promise.resolve();

const fmt = (args: unknown[]) => args.map(a => (typeof a === 'string' ? a : inspect(a, { depth: 4 }))).join(' ');

interface Instance {
    id: string;
    name: string;
    argv: string[];
    env: Record<string, string | undefined>;
    console: Record<'log' | 'error' | 'warn' | 'info', (...a: unknown[]) => void>;
    log(line: string): void;
    exit(code?: number): never;
    openBot(name: string, opts?: OpenOptions): Promise<Session>;
    finish(sessions: Session[], ok: boolean, detail: Parameters<typeof settle>[2]): Promise<never>;
    sessions: Session[];
    result: string;
    done: Promise<number>;
    execution: ReturnType<typeof workerExecution>;
    openings: Set<Promise<Session>>;
}

let installed = false;
let envProxyInstalled = false;
let staticTablesWarm: Promise<void> | null = null;
function ensureStaticTablesWarmed(): Promise<void> {
    return (staticTablesWarm ??= warmStaticBotTables().catch(() => {
        staticTablesWarm = null;
    }));
}
const registry = new Map<string, Instance>();
const instByLog = new WeakMap<(...args: any[]) => unknown, Instance>();

function currentHostInstance(): Instance | undefined {
    const log = executionContext.getStore()?.log;
    return log ? instByLog.get(log) : undefined;
}

// Transparent per-bot process.env isolation via executionContext AsyncLocalStorage.
// Reads, spreads, keys and mutations inside a hosted bot touch only that bot's env overlay.
function installEnvProxy(): void {
    if (envProxyInstalled) return;
    envProxyInstalled = true;
    const proxy = new Proxy(BASE_ENV, {
        get(target, prop, receiver) {
            if (typeof prop === 'string') {
                const inst = currentHostInstance();
                if (inst) return inst.env[prop];
            }
            return Reflect.get(target, prop, receiver);
        },
        has(target, prop) {
            if (typeof prop === 'string') {
                const inst = currentHostInstance();
                if (inst) return prop in inst.env;
            }
            return Reflect.has(target, prop);
        },
        ownKeys(target) {
            const inst = currentHostInstance();
            return inst ? Reflect.ownKeys(inst.env) : Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor(target, prop) {
            if (typeof prop === 'string') {
                const inst = currentHostInstance();
                if (inst) return Object.getOwnPropertyDescriptor(inst.env, prop);
            }
            return Reflect.getOwnPropertyDescriptor(target, prop);
        },
        set(target, prop, value, _receiver) {
            if (typeof prop === 'string') {
                const inst = currentHostInstance();
                if (inst) { inst.env[prop] = value === undefined ? undefined : String(value); return true; }
            }
            return Reflect.set(target, prop, value, target);
        },
        deleteProperty(target, prop) {
            if (typeof prop === 'string') {
                const inst = currentHostInstance();
                if (inst) { delete inst.env[prop]; return true; }
            }
            return Reflect.deleteProperty(target, prop);
        },
    });
    Object.defineProperty(process, 'env', { value: proxy, configurable: true, writable: true, enumerable: true });
}

function install(out: (line: string) => void, guard: boolean): void {
    // The globals mark this process as a host for status.ts, session-lifecycle.ts, route-query.ts and shop-shelf.ts.
    // They are set on every run, so a test file that removes them on exit leaves later runs in its process working.
    (globalThis as any).__rsBotHost = registry;
    (globalThis as any).__rsBotHostCurrent = currentHostInstance;
    if (installed) return;
    installed = true;
    installEnvProxy();
    Bun.plugin({
        name: 'rs-bot-host',
        setup(build) {
            // A script of a pinned process comes from its release pin (release-pin-load.ts), not from the checkout.
            build.onLoad({ filter: SCRIPT_FN_LOAD_FILTER }, args => {
                const [file] = args.path.split('?') as [string, string];
                return { contents: hostedCallableSource(pinnedSource(file), dirname(file)), loader: 'js' };
            });
            build.onLoad({ filter: SCRIPT_LOAD_FILTER }, args => {
                const [file, query] = args.path.split('?') as [string, string];
                const id = new URLSearchParams(query).get(SCRIPT_Q)!;
                return { contents: hostedEntrySource(pinnedSource(file), id, dirname(file)), loader: 'js' };
            });
            build.onLoad({ filter: BOT_LOAD_FILTER }, args => {
                const id = new URLSearchParams(args.path.split('?')[1]).get(BOT_Q)!;
                return { contents: botWrapper(id), loader: 'js' };
            });
        },
    });
    // Code the host does not rewrite (helper modules) prints and exits through the hosted bot that runs it, so its
    // RESULT and LEDGER lines carry the `[bot]` prefix and its exit ends that bot, not the host (bot/host-scope.ts).
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
        const original = console[level].bind(console);
        console[level] = (...a: unknown[]) => { const hosted = currentHostedScope(); if (hosted) hosted.log(fmt(a)); else original(...a); };
    }
    const exit = process.exit.bind(process);
    process.exit = ((code?: number) => { const hosted = currentHostedScope(); return hosted ? hosted.exit(code) : exit(code); }) as typeof process.exit;
    // One bot's stray error must not end the other bots' sessions. The two handlers write to stdout, which is the log file
    // of the host: a line that a full disk refuses raises an error event, and with no listener that event calls them again.
    if (guard) for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
    if (guard) process.on('unhandledRejection', e => { if (!(e instanceof HostExit)) out(`[host] unhandled rejection: ${fmt([e])}`); });
    if (guard) process.on('uncaughtException', e => { if (!(e instanceof HostExit)) out(`[host] uncaught exception: ${fmt([e])}`); });
}

export function memLine(tag = ''): string {
    const m = process.memoryUsage();
    const mb = (n: number) => Math.round(n / 2 ** 20);
    return `MEM${tag ? ' ' + tag : ''} rss=${mb(m.rss)} heapUsed=${mb(m.heapUsed)} external=${mb(m.external)} arrayBuffers=${mb(m.arrayBuffers)}`;
}

type Sink = (line: string) => void;

export interface BufferedLogWriter {
    write(line: string): void;
    flush(): Promise<void>;
    flushSync(): void;
    close(): void;
}

const logQueues = new Map<string, Promise<void>>();
function enqueueLogAppend(logPath: string, chunk: string): Promise<void> {
    const key = resolve(logPath).toLowerCase();
    const prev = logQueues.get(key) ?? Promise.resolve();
    const next = prev.then(() => appendFile(logPath, chunk)).then(() => { noteWrite(logPath); }, error => { noteWrite(logPath, error); });
    logQueues.set(key, next);
    void next.finally(() => { if (logQueues.get(key) === next) logQueues.delete(key); });
    return next;
}

const LOG_WRITER_MAX_LINES = 256;
const LOG_WRITER_MAX_CHARS = 65_536;

/** Buffers per-bot log lines and flushes asynchronously on a short interval, flushing synchronously on exit/close. */
export function createBufferedLogWriter(logPath: string, flushMs = 75): BufferedLogWriter {
    let buffer: string[] = [];
    let bufferedChars = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const drainAsync = (): Promise<void> => {
        if (timer) { clearTimeout(timer); timer = null; }
        if (buffer.length === 0) return logQueues.get(resolve(logPath).toLowerCase()) ?? Promise.resolve();
        const chunk = buffer.join('');
        buffer = [];
        bufferedChars = 0;
        return enqueueLogAppend(logPath, chunk);
    };

    const flushSync = () => {
        if (timer) { clearTimeout(timer); timer = null; }
        if (buffer.length === 0) return;
        const chunk = buffer.join('');
        buffer = [];
        bufferedChars = 0;
        appendLog(logPath, chunk);
    };

    const onExit = () => { flushSync(); };
    process.on('exit', onExit);

    return {
        write(line) {
            if (closed) return;
            const entry = line.endsWith('\n') ? line : line + '\n';
            buffer.push(entry);
            bufferedChars += entry.length;
            if (buffer.length >= LOG_WRITER_MAX_LINES || bufferedChars >= LOG_WRITER_MAX_CHARS) {
                void drainAsync();
                return;
            }
            if (!timer) {
                timer = setTimeout(() => { timer = null; void drainAsync(); }, flushMs);
                (timer as { unref?(): void }).unref?.();
            }
        },
        flush: drainAsync,
        flushSync,
        close() {
            if (closed) return;
            closed = true;
            flushSync();
            process.off('exit', onExit);
        },
    };
}

// One bot's output sink: the dashboard status line, optional log file and host stdout line.
function botSink(name: string, logFile: string | null, out: Sink, prefix = true): { sink: Sink; close: () => void } {
    const writer = logFile ? createBufferedLogWriter(logFile) : null;
    return {
        sink: line => {
            for (const l of line.split(/\r?\n/)) {
                noteStatusLine(name, l);
                writer?.write(l);
                out(prefix ? `[${name}] ${l}` : l);
            }
        },
        close: () => { writer?.close(); },
    };
}

// One script run for one bot: its own argv, env, console, exit and finish. A chain bot gets one per step.
function createInstance(name: string, id: string, script: string, args: string[], env: Record<string, string | undefined>, sink: Sink, open: typeof openBot): Instance {
    let resolveDone!: (code: number) => void;
    const done = new Promise<number>(r => { resolveDone = r; });
    let finished = false;
    const never = new Promise<never>(() => {});
    // One function per instance: it names this bot to process.env Proxy and code the host does not rewrite (bot/host-scope.ts).
    const execLog = (level: 'log' | 'warn' | 'error', a: unknown[]) => inst.console[level](...a);
    const execution = workerExecution(execLog);
    const inst: Instance = {
        id,
        name,
        argv: [process.argv[0]!, script, name, ...args],
        env,
        console: {
            log: (...a) => inst.log(fmt(a)),
            info: (...a) => inst.log(fmt(a)),
            warn: (...a) => inst.log(fmt(a)),
            error: (...a) => inst.log(fmt(a)),
        },
        log(line) {
            for (const l of line.split(/\r?\n/)) {
                if (l.startsWith('RESULT ')) inst.result = l;
                sink(l);
            }
        },
        exit(code = 0) {
            inst.execution.stop(new Error(`worker exited ${code}`));
            if (!finished) {
                finished = true;
                const pending = [...inst.openings];
                if (inst.sessions.length || pending.length) {
                    void inst.execution.cleanup(async () => {
                        await openingsEnd(pending);
                        return settle(inst.sessions, code === 0 && !pending.length, `script exit ${code}`, { log: l => inst.log(l) });
                    })
                        .then(ok => resolveDone(code || (ok ? 0 : 1)), e => { inst.log(`WARN exit cleanup failed: ${fmt([e])}`); resolveDone(code || 1); });
                } else resolveDone(code);
            }
            throw new HostExit(code);
        },
        async openBot(botName, o) {
            if (finished || inst.execution.signal.aborted || executionContext.getStore()?.signal.aborted) return never;
            const runOpen = async () => {
                const s = await open(botName, { record: { script, argv: inst.argv.slice(2), env: inst.env }, ...hostedOpenOptions(l => inst.log(l), (s, detail) => inst.finish([s], false, detail), o) });
                if (finished || inst.execution.signal.aborted) {
                    await inst.execution.cleanup(() => settle([s], false, 'session opened after worker stopped', { log: l => inst.log(l) }));
                    throw inst.execution.signal.reason ?? new Error('worker stopped during open');
                }
                inst.execution.bind(s);
                // A relog (bot/relog.ts) logs in again through this instance, so the new session is tracked, bound
                // and settled by a stop, and the old one leaves the sessions this instance settles.
                if (canRelog(s)) {
                    setRelogHook(s, RELOG_REOPEN, () => {
                        const i = inst.sessions.indexOf(s);
                        if (i >= 0) inst.sessions.splice(i, 1);
                        return inst.openBot(botName, o);
                    });
                }
                inst.sessions.push(s);
                return s;
            };
            const opening = executionContext.getStore()?.log === execLog ? runOpen() : inst.execution.run(runOpen);
            inst.openings.add(opening);
            try { return await opening; } finally { inst.openings.delete(opening); }
        },
        async finish(sessions, ok, detail) {
            if (finished) return never;
            finished = true;
            const pending = [...inst.openings];
            inst.execution.stop(new Error(`worker finished: ${detail}`));
            // Same steps as finish() in bot.ts, without the process exit: RESULT, ledgers, logout, close.
            const final = await inst.execution.cleanup(async () => {
                await openingsEnd(pending);
                return settle([...new Set([...sessions, ...inst.sessions])], ok && !pending.length, detail, { log: l => inst.log(l) });
            }).catch(e => { inst.log(`WARN settle failed: ${fmt([e])}`); return false; });
            resolveDone(final ? 0 : 1);
            // Like process.exit: nothing after finish() in the script runs.
            return never;
        },
        sessions: [],
        result: '',
        done,
        execution,
        openings: new Set(),
    };
    bindHostedScope(execLog, inst);
    instByLog.set(execLog, inst);
    return inst;
}

// Imports the script once as a reusable callable module (?hostfn=1) and runs one bot instance.
async function runInstance(inst: Instance): Promise<{ code: number; result: string }> {
    registry.set(inst.id, inst);
    const url = `${inst.argv[1]!.replace(/\\/g, '/')}?${SCRIPT_FN_Q}=1`;
    import(url).then(
        mod => (mod as { __runHost: (host: Instance) => Promise<void> }).__runHost(inst),
    ).then(
        // The script body ended without finish() or exit(): like a script process with nothing left to run.
        () => { void inst.finish(inst.sessions, false, 'script ended without finish'); },
        async e => {
            if (e instanceof HostExit) return;
            inst.log(`ERROR script threw: ${fmt([e])}`);
            // A script process that crashes drops its sessions; here they are logged out first.
            await inst.finish(inst.sessions, false, `script threw: ${String(e).slice(0, 200)}`);
        },
    );
    const code = await inst.done;
    registry.delete(inst.id);
    inst.sessions.length = 0;
    inst.openings.clear();
    inst.argv.length = 0;
    inst.env = {};
    return { code, result: inst.result };
}

export interface RunHostedBotOpts {
    out?: Sink;
    logFile?: string | null;
    logDir?: string;
    guard?: boolean;
    open?: typeof openBot;
    prefix?: boolean;
    root?: string;
    stallMs?: number;
    checkMs?: number;
    newestStatus?: (accounts: readonly string[], root?: string) => number;
    drained?: () => readonly string[];
    cancel?: AbortSignal;
    stamp?: string;
}

const STALL_PREFIX = 'no worker progress: stalled with no output and no status write';

// Runs one hosted bot (single script or in-process chain) with optional per-bot stall watch and cancel isolation.
export async function runHostedBot(bot: HostedBot, opts: RunHostedBotOpts = {}): Promise<HostedResult & { stalled: boolean }> {
    const out = opts.out ?? ((l: string) => process.stdout.write(l + '\n'));
    const root = opts.root ?? repoRoot;
    let logFile: string | null;
    if (opts.logFile === null) {
        logFile = null;
    } else if (opts.logFile !== undefined) {
        logFile = opts.logFile;
    } else {
        const logDir = opts.logDir ?? join(root, '.practice', 'logs');
        mkdirSync(logDir, { recursive: true });
        logFile = join(logDir, `host-${bot.name}.log`);
        writeFileSync(logFile, '');
    }
    install(out, opts.guard ?? true);
    await Promise.all([shareLocIndex(), ensureStaticTablesWarmed()]);
    const open = opts.open ?? openBot;
    const { sink: baseSink, close: closeLog } = botSink(bot.name, logFile, out, opts.prefix ?? true);
    const started = Date.now();
    let lastOutput = started;
    let stalled = false;
    let activeInst: Instance | null = null;
    const sink: Sink = line => {
        lastOutput = Date.now();
        baseSink(line);
    };
    const abortActive = (detail: string) => {
        const inst = activeInst;
        if (inst) void inst.finish(inst.sessions, false, detail);
    };
    const onCancel = () => {
        abortActive(typeof opts.cancel?.reason === 'string' && opts.cancel.reason ? opts.cancel.reason : 'stop file');
    };
    if (opts.cancel) {
        if (opts.cancel.aborted) onCancel();
        else opts.cancel.addEventListener('abort', onCancel, { once: true });
    }
    const stallMs = opts.stallMs ?? 0;
    const watch = stallMs > 0 ? setInterval(() => {
        if (stalled) return;
        const last = Math.max(started, lastOutput, opts.newestStatus?.([bot.name], root) ?? 0);
        if (Date.now() - last < stallMs) return;
        stalled = true;
        if (watch) clearInterval(watch);
        abortActive(`${STALL_PREFIX} for ${Math.round(stallMs / 60_000)} min`);
    }, opts.checkMs ?? 30_000) : null;

    const runTracked = async (inst: Instance) => {
        activeInst = inst;
        if (opts.cancel?.aborted) {
            void inst.finish(inst.sessions, false, typeof opts.cancel.reason === 'string' && opts.cancel.reason ? opts.cancel.reason : 'stop file');
        }
        try { return await runInstance(inst); }
        finally { if (activeInst === inst) activeInst = null; }
    };

    const env = { ...stripSensitiveEnv(BASE_ENV), ...(bot.env ?? {}) };
    if (env.SERVER && !isLocalServer(env.SERVER)) {
        ensureLiveProcessPriority();
        startLoopWatchdog({ onLag: createLiveLagSink({ server: env.SERVER }) });
    }
    const stamp = opts.stamp ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const steps = bot.steps ?? (isChainScript(bot.script) ? (bot.args ?? []).map(parseStep) : undefined);
    try {
        let end: { code: number; result: string };
        if (steps) {
            const rounds = Number(env.ROUNDS ?? 1);
            const stopped = () => !!opts.cancel?.aborted || stalled || hasStopFile(bot.name, root);
            const result = await runChainSteps(steps, rounds, {
                stopped,
                log: sink,
                ...(opts.drained ? { drained: opts.drained } : {}),
                run: async (st, round, k) => {
                    const inst = createInstance(bot.name, `${bot.name}-${stamp}-r${round}s${k}`, resolve(root, st.script), st.args, { ...env, ...st.env }, sink, open);
                    const r = await runTracked(inst);
                    const res = r.result || 'RESULT fail no result';
                    return r.code !== 0 && /^RESULT ok(?: |$)/.test(res) ? `RESULT fail child exit ${r.code}: ${res}` : res;
                },
            });
            sink(result);
            end = { code: /^RESULT ok(?: |$)/.test(result) ? 0 : 1, result };
        } else {
            const inst = createInstance(bot.name, `${bot.name}-${stamp}`, resolve(root, bot.script), bot.args ?? [], env, sink, open);
            end = await runTracked(inst);
        }
        return { name: bot.name, ok: end.code === 0 && !stalled, code: stalled ? (end.code || 1) : end.code, result: end.result, stalled };
    } finally {
        if (watch) clearInterval(watch);
        opts.cancel?.removeEventListener('abort', onCancel);
        closeLog();
        clearStatusLine(bot.name);
    }
}

export async function runHost(bots: HostedBot[], opts: { staggerMs?: number; out?: (line: string) => void; logDir?: string; guard?: boolean; open?: typeof openBot } = {}): Promise<HostedResult[]> {
    const out = opts.out ?? ((l: string) => process.stdout.write(l + '\n'));
    const logDir = opts.logDir ?? join(repoRoot, '.practice', 'logs');
    mkdirSync(logDir, { recursive: true });
    install(out, opts.guard ?? true);
    await Promise.all([shareLocIndex(), ensureStaticTablesWarmed()]);
    const names = new Set<string>();
    for (const b of bots) {
        if (names.has(b.name)) throw new Error(`bot ${b.name} listed twice`);
        names.add(b.name);
    }
    const runs: Promise<HostedResult>[] = [];
    for (const [i, b] of bots.entries()) {
        if (i > 0 && opts.staggerMs) await Bun.sleep(opts.staggerMs);
        runs.push(runHostedBot(b, {
            out,
            logDir,
            guard: opts.guard,
            open: opts.open,
            stamp: `${Date.now().toString(36)}-${i}`,
        }).then(({ name, ok, code, result }) => ({ name, ok, code, result })));
    }
    return await Promise.all(runs);
}

// jopt-simple's required argument + typed conversion boundary, rewritten for
// the host flags. Reject bad values before opening any worker sessions.
export function parseHostArgs(argv: string[]) {
    const positional: string[] = [], values = new Map<string, number>(), args: string[] = [], env: Record<string, Record<string, string>> = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (!arg.startsWith('--')) { positional.push(arg); continue; }
        // --args a,b or --arg a: script arguments for every bot, after its name (bun <script> <bot> a b).
        if (arg === '--args') { const raw = argv[++i]; if (raw === undefined) throw new Error('--args requires a value'); args.push(...raw.split(',').filter(Boolean)); continue; }
        if (arg === '--arg') { const raw = argv[++i]; if (raw === undefined) throw new Error('--arg requires a value'); args.push(raw); continue; }
        // --env <bot> KEY=value: one variable for one bot; repeat per variable.
        if (arg === '--env') {
            const name = argv[++i], pair = argv[++i];
            const m = pair?.match(/^([A-Z_][A-Z0-9_]*)=([^]*)$/);
            if (!name || name.startsWith('--') || !m) throw new Error('--env requires <bot> KEY=value');
            (env[name] ??= {})[m[1]!] = m[2]!;
            continue;
        }
        if (!['--stagger-ms', '--mem-every-s'].includes(arg)) throw new Error(`unknown option ${arg}`);
        if (values.has(arg)) throw new Error(`duplicate option ${arg}`);
        const raw = argv[++i];
        if (!raw?.trim() || raw.startsWith('--')) throw new Error(`${arg} requires a number`);
        const value = Number(raw);
        if (!Number.isFinite(value) || value < 0 || (arg === '--stagger-ms' && value > 2_147_483_647)) throw new Error(`${arg} is out of range`);
        if (arg === '--mem-every-s' && !Number.isSafeInteger(value)) throw new Error(`${arg} requires whole seconds`);
        values.set(arg, value);
    }
    const [script, ...names] = positional;
    for (const name of Object.keys(env)) if (!names.includes(name)) throw new Error(`--env names ${name}, which is not a hosted bot`);
    return { script, names, args, env, stagger: values.get('--stagger-ms') ?? 0, memEvery: values.get('--mem-every-s') ?? 0 };
}

// The bots a parsed command line runs: a chain script turns the arguments into every bot's steps.
export function hostedBots(parsed: Pick<ReturnType<typeof parseHostArgs>, 'script' | 'names' | 'args' | 'env'>): HostedBot[] {
    const script = parsed.script!;
    const steps = isChainScript(script) ? parsed.args.map(parseStep) : undefined;
    if (steps && steps.length === 0) throw new Error('a chain host needs at least one --arg step');
    return parsed.names.map(name => ({ name, script, args: parsed.args, env: parsed.env[name], ...(steps ? { steps } : {}) }));
}

if (import.meta.main) {
    let parsed: ReturnType<typeof parseHostArgs>, bots: HostedBot[];
    try {
        parsed = parseHostArgs(process.argv.slice(2));
        if (!parsed.script || parsed.names.length === 0) {
            console.log('usage: bun packages/core/src/host.ts <script> <bot1> [bot2 ...] [--stagger-ms N] [--mem-every-s N] [--arg v]... [--env <bot> KEY=value]...');
            process.exit(2);
        }
        bots = hostedBots(parsed);
    } catch (error) { console.error(`invalid host arguments: ${String(error)}`); process.exit(2); }
    const { script, names, stagger, memEvery } = parsed;
    const t0 = Date.now();
    console.log(`HOST start bots=${names.length} script=${script} pid=${process.pid} ${memLine()}`);
    let peak = 0;
    const timer = setInterval(() => {
        peak = Math.max(peak, process.memoryUsage().rss);
        if (memEvery > 0 && Math.round((Date.now() - t0) / 1000) % memEvery === 0) console.log(`HOST ${memLine(`t=${Math.round((Date.now() - t0) / 1000)}s`)}`);
    }, 1000);
    (timer as { unref?: () => void }).unref?.();
    const results = await runHost(bots, { staggerMs: stagger });
    clearInterval(timer);
    peak = Math.max(peak, process.memoryUsage().rss);
    const ok = results.every(r => r.ok);
    console.log(`HOST done ok=${results.filter(r => r.ok).length}/${results.length} seconds=${Math.round((Date.now() - t0) / 1000)} peakRssMB=${Math.round(peak / 2 ** 20)} ${memLine()}`);
    process.exit(ok ? 0 : 1);
}
