import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Subprocess } from 'bun';
import { Database } from 'bun:sqlite';
import { practiceDir, rsSdkRoot } from './paths';
import { canBind, portInUse } from './ports';
import { killTree, safeKill } from '../../core/src/proc';
import { isReady, type Service } from './ready';
import { DROP_EVERY_ENV, dropEvery, ENGINE_DROP_ENV } from './drop-actions';
import { CROWD_ENV, crowdOn, ENGINE_CROWD_ENV } from './live-crowd';
import { ENGINE_LATE_ENV, LATE_ENV, LATE_LIVE, lateShare } from './late-clicks';
import { DOORS_ENV, doorOdds, ENGINE_DOORS_ENV } from './live-doors';
import { EVENTS_ENV } from './world-events';
import { ENGINE_SHELVES_ENV, SHELVES_ENV, shelvesOn } from './live-shelves';

export interface Stack {
    stop(): Promise<void>;
    logs: Record<'engine' | 'gateway', string>;
}

// Proof tick. Measured on scripts/generated/thieveguards.ts, 3 runs each: 150 ms gives the same tries
// (114-121 vs 118-124) and XP range as 300 ms, in 68 s instead of 108 s per run. 50 ms does not: every run read
// the same 46209 XP, so the bot loses ticks at that speed.
export const PROOF_TICK_MS = 150;

// The engine reads NODE_RANDOM_EVENTS. RANDOM_EVENTS controls only the worker watcher.
export const PRACTICE_RANDOM_EVENTS = 'false';

export interface StackOptions {
    tickMs?: number;
    xpRate?: number;
    // Lockstep engine (patches/rs-sdk.md item 10): no wall clock, a tick runs when every bot has answered the last one.
    // `seed` makes the world's random rolls repeat, counted from the login of an account that matches `anchor`.
    lockstep?: { seed?: number; anchor?: string; ackMs?: number; traceFile?: string; actionFile?: string };
    ports?: { engine: number; gateway: number };
    // Extra engine environment for a stack on its own ports (WEB_MANAGEMENT_PORT, NODE_PORT, GE_DATABASE).
    engineEnv?: Record<string, string>;
    // false starts no gateway: in-process bots log in to the engine directly.
    gateway?: boolean;
    readyTimeoutMs?: number;
    // Practice diagnostics only: `bun --preload <module>` for the engine process. Default launches have none.
    enginePreload?: { module: string; env: Record<string, string> };
    // A second stack beside the shared one: its own pids-<instance>.json, <service>-<instance>.log and stop.
    instance?: string;
    // How long a busy port may take to come free before the start fails (default 0: fail at once). A bench slot starts
    // its next case as soon as the last engine's process ended, and the port can stay bound a moment longer.
    portWaitMs?: number;
    // Keep an isolated GE_DATABASE file across stopStack() when the caller restarts the same instance mid-proof.
    preserveDb?: boolean;
}

const OVERRIDABLE_DEFAULTS = new Set(['BUILD_LIVE_RELOAD', 'BUILD_STARTUP', 'WEB_TRANSPORT_WORKER']);

// The engine command line keeps MARKERS.engine, so safeKill still identifies the server.
export function engineCommand(
    opts: StackOptions,
    port: number,
    platform: string = process.platform,
    fine: string | undefined = process.env.SIM_FINE_TIMERS,
    actionTrace: boolean = process.env.PRACTICE_ACTION_TRACE === '1',
    drops: string | undefined = process.env[DROP_EVERY_ENV],
    shelves: string | undefined = process.env[SHELVES_ENV],
    crowd: string | undefined = process.env[CROWD_ENV],
    late: string | undefined = process.env[LATE_ENV],
    doors: string | undefined = process.env[DOORS_ENV],
): { cmd: string[]; env: Record<string, string> } {
    const env: Record<string, string> = {
        NODE_TICKRATE: String(opts.tickMs ?? PROOF_TICK_MS),
        NODE_XPRATE: String(opts.xpRate ?? 25),
        NODE_RANDOM_EVENTS: PRACTICE_RANDOM_EVENTS,
        WEB_PORT: String(port),
        BUILD_LIVE_RELOAD: 'false',
        BUILD_STARTUP: 'false',
        ...(actionTrace ? { ACTION_TRACE_FILE: join(practiceDir(), 'action-trace.log') } : {}),
    };
    if (opts.lockstep) {
        Object.assign(env, { SIM_LOCKSTEP: '1', SIM_DET: '1', SIM_ACK_MS: String(opts.lockstep.ackMs ?? 10_000), SIM_LOGIN_MS: '5000', SIM_STAT_FILE: simStatFile(opts.instance), WEB_TRANSPORT_WORKER: 'false' });
        if (opts.lockstep.seed !== undefined) env.SIM_SEED = String(opts.lockstep.seed);
        if (opts.lockstep.anchor) env.SIM_SEED_ANCHOR = opts.lockstep.anchor;
        if (opts.lockstep.traceFile) env.SIM_TRACE_FILE = opts.lockstep.traceFile;
        if (opts.lockstep.actionFile) env.SIM_ACTION_FILE = opts.lockstep.actionFile;
    }
    // Windows resolves child environment keys case-insensitively.
    const pinned = (key: string) => (key in env || (platform === 'win32' && key.toUpperCase() in env)) && !OVERRIDABLE_DEFAULTS.has(key);
    for (const [key, value] of Object.entries(opts.engineEnv ?? {})) {
        if (pinned(key)) throw new Error(`engineEnv cannot replace ${key}`);
        env[key] = value;
    }
    // On Windows lockstep, fine timers preload by default so 1 ms polls do not quantize to 15.6 ms;
    // set SIM_FINE_TIMERS=0 to opt out (packages/core/src/timer-resolution.ts).
    const timers = opts.lockstep && platform === 'win32' && fine !== '0' ? ['--preload', FINE_TIMERS] : [];
    // SIM_DROP_EVERY=<ticks>: the lockstep engine drops skill actions as the live server does (drop-actions.ts).
    if (opts.lockstep && drops) {
        timers.push('--preload', DROP_ACTIONS);
        env[ENGINE_DROP_ENV] = String(dropEvery(drops));
    }
    // SIM_LIVE_SHELVES=1: other players buy from the shop shelves, as on the live server (live-shelves.ts). A bench case
    // that holds a shelf at a count names it in its engineEnv.
    const held = opts.engineEnv?.[SHELVES_ENV] ?? shelves;
    if (opts.lockstep && shelvesOn(held)) {
        timers.push('--preload', LIVE_SHELVES);
        env[ENGINE_SHELVES_ENV] = held!;
    }
    // SIM_LIVE_CROWD=1: other players fight the monsters and use the obstacles, as on the live server (live-crowd.ts).
    // A bench case names it in its engineEnv.
    if (opts.lockstep && crowdOn(opts.engineEnv?.[CROWD_ENV] ?? crowd)) {
        timers.push('--preload', LIVE_CROWD);
        env[ENGINE_CROWD_ENV] = '1';
    }
    // SIM_LATE_CLICKS=1: some ticks of clicks reach the server one tick late, as on the live line (late-clicks.ts).
    // A bench case names it in its engineEnv.
    const lateSet = opts.engineEnv?.[LATE_ENV] ?? late, lateOdds = lateSet === LATE_LIVE ? LATE_LIVE : lateShare(lateSet);
    if (opts.lockstep && lateOdds) {
        timers.push('--preload', LATE_CLICKS);
        env[ENGINE_LATE_ENV] = String(lateOdds);
    }
    // SIM_LIVE_DOORS=1: other players open and close the doors in view, as on the live server (live-doors.ts).
    if (opts.lockstep && doors && doorOdds(doors)) {
        timers.push('--preload', LIVE_DOORS);
        env[ENGINE_DOORS_ENV] = doors;
    }
    // The engine counts what these switches do, and the bench names one that did nothing (world-events.ts).
    if (Object.keys(env).some(key => key.startsWith('SIM_ENGINE_'))) env[EVENTS_ENV] = eventFile(opts.instance);
    const pre = opts.enginePreload;
    if (!pre) return { cmd: ['bun', ...timers, MARKERS.engine], env };
    if (!isAbsolute(pre.module) || !existsSync(pre.module)) throw new Error(`engine preload not found: ${pre.module}`);
    for (const key of Object.keys(pre.env)) if (pinned(key)) throw new Error(`engine preload cannot replace ${key}`);
    return { cmd: ['bun', ...timers, '--preload', pre.module, MARKERS.engine], env: { ...env, ...pre.env } };
}
const FINE_TIMERS = resolve(import.meta.dir, '..', '..', 'core', 'src', 'timer-resolution.ts');
const DROP_ACTIONS = resolve(import.meta.dir, 'drop-actions.ts');
const LIVE_SHELVES = resolve(import.meta.dir, 'live-shelves.ts');
const LIVE_CROWD = resolve(import.meta.dir, 'live-crowd.ts');
const LATE_CLICKS = resolve(import.meta.dir, 'late-clicks.ts');
const LIVE_DOORS = resolve(import.meta.dir, 'live-doors.ts');

const DEFAULT_PORTS = { engine: 8888, gateway: 7780 };

function tail(file: string, lines = 20): string {
    if (!existsSync(file)) return '';
    return readFileSync(file, 'utf8').split(/\r?\n/).slice(-lines - 1).join('\n');
}

// Resolves when the log shows the service's ready line. Rejects if the child exits first or the timeout passes.
export async function waitReady(proc: Subprocess, service: Service, logFile: string, timeoutMs: number): Promise<void> {
    const started = Date.now();
    const deadline = started + timeoutMs;
    let scannedBytes = 0;
    let carry = '';
    while (Date.now() < deadline) {
        const st = statSync(logFile, { throwIfNoEntry: false });
        if (st) {
            if (st.size < scannedBytes) { scannedBytes = 0; carry = ''; }
            if (st.size > scannedBytes) {
                const len = st.size - scannedBytes;
                const buf = Buffer.allocUnsafe(len);
                const fd = openSync(logFile, 'r');
                let read = 0;
                try { read = readSync(fd, buf, 0, len, scannedBytes); }
                finally { closeSync(fd); }
                scannedBytes += read;
                const chunk = carry + buf.subarray(0, read).toString('utf8');
                const lines = chunk.split(/\r?\n/);
                carry = lines.pop()!;
                if (lines.some(l => isReady(service, l)) || isReady(service, carry)) return;
            }
        }
        if (proc.exitCode !== null) {
            throw new Error(`${service} exited with code ${proc.exitCode}\n${tail(logFile)}`);
        }
        const pollMs = Date.now() - started < 500 ? 25 : 100;
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([proc.exited, new Promise<void>(r => { timer = setTimeout(r, pollMs); })]).finally(() => clearTimeout(timer));
    }
    throw new Error(`${service} not ready after ${timeoutMs} ms\n${tail(logFile)}`);
}

// Engine startup prints "World ready" before startWeb() binds the HTTP transport worker thread.
// Wait for /crc to serve HTTP 200 on loopback so callers never hit ConnectionRefused on startup.
export async function waitHttpReady(proc: Subprocess, url: string, logFile: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let lastError = '';
    while (Date.now() < deadline) {
        if (proc.exitCode !== null) {
            throw new Error(`engine exited with code ${proc.exitCode}\n${tail(logFile)}`);
        }
        try {
            const perTry = Math.max(100, Math.min(2000, deadline - Date.now()));
            const res = await fetch(url, { signal: AbortSignal.timeout(perTry) });
            await res.arrayBuffer();
            if (res.ok) return;
            lastError = `HTTP ${res.status}`;
        } catch (err) {
            lastError = String(err);
        }
        if (proc.exitCode !== null) {
            throw new Error(`engine exited with code ${proc.exitCode}\n${tail(logFile)}`);
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([proc.exited, new Promise<void>(r => { timer = setTimeout(r, 50); })]).finally(() => clearTimeout(timer));
    }
    throw new Error(`http not ready at ${url} after ${timeoutMs} ms${lastError ? `: ${lastError}` : ''}\n${tail(logFile)}`);
}

export { killTree } from '../../core/src/proc';

// Saved with each PID so a stale pids.json never kills an unrelated process (Windows reuses PIDs).
export const MARKERS = { engine: 'src/app.ts', gateway: 'gateway.ts' } as const;
type Saved = Record<string, { pid: number; marker: string }>;

// The engine's lockstep stat file of a stack instance (SIM_STAT_FILE): aio-practice-bench --profile reads it.
export function simStatFile(instance?: string): string {
    return join(practiceDir(), 'logs', `sim-stat${suffix(instance)}.log`);
}

/** The counts of the world switches of a stack instance (world-events.ts). */
export const eventFile = (instance?: string): string => join(practiceDir(), 'logs', `sim-events${suffix(instance)}.json`);

function suffix(instance?: string): string {
    if (instance === undefined) return '';
    if (!/^[a-z0-9-]{1,32}$/.test(instance)) throw new Error(`invalid stack instance ${instance}`);
    return `-${instance}`;
}

export function pidsFile(instance?: string): string {
    return join(practiceDir(), `pids${suffix(instance)}.json`);
}

function isolatedDbSidecar(instance?: string): string {
    return join(practiceDir(), `db${suffix(instance)}.txt`);
}

export function cleanupMarketDb(dbPath?: string): void {
    if (!dbPath || dbPath === ':memory:') return;
    for (const ext of ['', '-wal', '-shm']) {
        try {
            rmSync(`${dbPath}${ext}`, { force: true, maxRetries: 5, retryDelay: 25 });
        } catch (err) {
            const code = (err as { code?: string } | null)?.code;
            if (code !== 'EBUSY' && code !== 'EPERM') throw err;
        }
    }
}

function resolveIsolatedGeDb(engineCwd: string, rawDb: string | undefined, instance: string | undefined): string | undefined {
    if (!instance || !rawDb || rawDb === ':memory:' || rawDb === 'data/market.sqlite') return undefined;
    return resolve(engineCwd, rawDb);
}

function resolveIsolatedAppDb(engineCwd: string, rawDb: string | undefined, instance: string | undefined): string | undefined {
    if (!instance) return undefined;
    if (rawDb) return rawDb === ':memory:' || rawDb === 'db.sqlite' ? undefined : resolve(engineCwd, rawDb);
    return join(practiceDir(), 'db', `db-${instance}.sqlite`);
}

function prepareIsolatedAppDb(engineCwd: string, dbPath: string): void {
    cleanupMarketDb(dbPath);
    mkdirSync(dirname(dbPath), { recursive: true });
    const migrations = join(engineCwd, 'prisma', 'singleworld', 'migrations');
    if (existsSync(migrations)) {
        const db = new Database(dbPath);
        try {
            for (const name of readdirSync(migrations).sort()) {
                const sqlFile = join(migrations, name, 'migration.sql');
                if (existsSync(sqlFile)) db.exec(readFileSync(sqlFile, 'utf8'));
            }
        } finally {
            db.close();
        }
        return;
    }
    const seed = join(engineCwd, 'db.sqlite');
    if (existsSync(seed)) copyFileSync(seed, dbPath);
}

// Starts a child with stdout and stderr both going to a fresh `log` through one append descriptor, so the two
// streams interleave. Two separate opens would each write from offset 0 and overwrite each other's bytes.
export function spawnLogged(cwd: string, cmd: string[], env: Record<string, string>, log: string): Subprocess {
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, '');
    const fd = openSync(log, 'a');
    try {
        return Bun.spawn(cmd, { cwd, env: { ...process.env, ...env }, stdout: fd, stderr: fd, windowsHide: true });
    } finally {
        closeSync(fd);
    }
}

export async function startStack(opts: StackOptions = {}): Promise<Stack> {
    const ports = opts.ports ?? DEFAULT_PORTS;
    for (const port of opts.gateway === false ? [ports.engine] : [ports.engine, ports.gateway]) {
        let free = canBind(port);
        for (let waited = 0; !free && waited < (opts.portWaitMs ?? 0); waited += 100) {
            await Bun.sleep(100);
            free = canBind(port);
        }
        if (!free) throw new Error(`port ${port} in use`);
    }
    const root = rsSdkRoot();
    const tag = suffix(opts.instance);
    const logs = {
        engine: join(practiceDir(), 'logs', `engine${tag}.log`),
        gateway: join(practiceDir(), 'logs', `gateway${tag}.log`),
    };
    const timeout = opts.readyTimeoutMs ?? 180_000;

    // Spawn the server files directly (package.json `quickstart` and `gateway` are plain `bun run <file>`),
    // so the saved PID is the server itself, not a wrapper whose child could outlive it.
    const engineCwd = join(root, 'server', 'engine');
    const launch = engineCommand(opts, ports.engine);
    const isolatedDb = resolveIsolatedGeDb(engineCwd, launch.env.GE_DATABASE ?? process.env.GE_DATABASE, opts.instance);
    const explicitAppDb = launch.env.DB_SQLITE_PATH ?? process.env.DB_SQLITE_PATH;
    const isolatedAppDb = resolveIsolatedAppDb(engineCwd, explicitAppDb, opts.instance);
    if (isolatedAppDb) {
        launch.env.DB_SQLITE_PATH = isolatedAppDb;
        if (!opts.preserveDb || !existsSync(isolatedAppDb)) prepareIsolatedAppDb(engineCwd, isolatedAppDb);
    }
    const sidecarPaths = [isolatedDb, isolatedAppDb].filter((p): p is string => Boolean(p));
    const dbSidecar = isolatedDbSidecar(opts.instance);
    if (sidecarPaths.length > 0 && !opts.preserveDb) {
        mkdirSync(dirname(dbSidecar), { recursive: true });
        writeFileSync(dbSidecar, sidecarPaths.join('\n'));
    } else if (existsSync(dbSidecar)) {
        rmSync(dbSidecar, { force: true });
    }
    const engine = spawnLogged(engineCwd, launch.cmd, launch.env, logs.engine);
    const saved: Saved = { engine: { pid: engine.pid, marker: MARKERS.engine } };
    const pidFile = pidsFile(opts.instance);
    mkdirSync(dirname(pidFile), { recursive: true });
    writeFileSync(pidFile, JSON.stringify(saved));
    try {
        const readyDeadline = Date.now() + timeout;
        await waitReady(engine, 'engine', logs.engine, timeout);
        await waitHttpReady(engine, `http://127.0.0.1:${ports.engine}/crc`, logs.engine, Math.max(1000, readyDeadline - Date.now()));
    } catch (e) {
        await killTree(engine.pid);
        rmSync(pidFile, { force: true });
        rmSync(dbSidecar, { force: true });
        for (const p of sidecarPaths) cleanupMarketDb(p);
        throw e;
    }

    if (opts.gateway === false) return { logs, stop: () => stopStack(opts.instance) };

    const gatewayEnv: Record<string, string> = {
        GATEWAY_HOSTNAME: '127.0.0.1',
        AGENT_PORT: String(ports.gateway),
    };
    if (launch.env.WEB_MANAGEMENT_PORT) gatewayEnv.WEB_MANAGEMENT_PORT = launch.env.WEB_MANAGEMENT_PORT;
    if (launch.env.ENGINE_MANAGEMENT_URL) gatewayEnv.ENGINE_MANAGEMENT_URL = launch.env.ENGINE_MANAGEMENT_URL;
    const gateway = spawnLogged(join(root, 'server', 'gateway'), ['bun', MARKERS.gateway], gatewayEnv, logs.gateway);
    saved.gateway = { pid: gateway.pid, marker: MARKERS.gateway };
    writeFileSync(pidFile, JSON.stringify(saved));
    try {
        await waitReady(gateway, 'gateway', logs.gateway, timeout);
    } catch (e) {
        await killTree(gateway.pid);
        await killTree(engine.pid);
        rmSync(pidFile, { force: true });
        rmSync(dbSidecar, { force: true });
        for (const p of sidecarPaths) cleanupMarketDb(p);
        throw e;
    }

    return { logs, stop: () => stopStack(opts.instance) };
}

export async function stopStack(instance?: string): Promise<void> {
    const file = pidsFile(instance);
    const dbSidecar = isolatedDbSidecar(instance);
    const isolatedDbs = existsSync(dbSidecar) ? readFileSync(dbSidecar, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
    if (existsSync(file)) {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as Saved;
        await Promise.all(Object.entries(saved).map(async ([name, p]) => {
            if (!(await safeKill(p.pid, p.marker))) console.warn(`stop: ${name} pid ${p.pid} is not running ${p.marker}; left alone`);
        }));
        rmSync(file, { force: true });
    }
    if (existsSync(dbSidecar)) rmSync(dbSidecar, { force: true });
    for (const dbPath of isolatedDbs) cleanupMarketDb(dbPath);
}
