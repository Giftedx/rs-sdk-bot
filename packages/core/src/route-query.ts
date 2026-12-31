// Lightweight HTTP query, discovery state, and shared off-thread route-worker transport for this checkout.
// Kept free of world/trip/danger/route-worker imports so world/pathfinding.ts and walk/* stay acyclic.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import type { ServiceInfo } from './route-service-client';

export type SdkFindPathResult = {
    success: boolean;
    waypoints: Array<{ x: number; z: number; level: number }>;
    reachedDestination?: boolean;
    error?: string;
};

export type RouteQueryBody = { kind: string; [key: string]: unknown };

const DEFAULT_SERVICE_FILE = join(resolve(import.meta.dir, '..', '..', '..'), '.practice', 'cache', 'route-service.json');

export type LiveRouteServiceCheckDeps = {
    serviceFile?: string;
    exists?: (file: string) => boolean;
    readInfo?: (file?: string) => ServiceInfo | null;
    rev?: () => string;
    dataKey?: () => string;
    usable?: (info: ServiceInfo | null, rev: string, dataKey: string) => ServiceInfo | null;
    now?: () => number;
};

export const explicitServiceWanted = (env: Record<string, string | undefined> = process.env): boolean =>
    env.ROUTE_SERVICE === '1' || (env.ROUTE_SERVICE !== '0' && !!env.SWARM_LEASE_HOLDER);

const isLocalTestOrSimMode = (env: Record<string, string | undefined> = process.env): boolean => {
    if (env.SIM_LOCKSTEP === '1' || env.SIM_DET === '1' || Boolean(env.SIM_STAT_FILE)) return true;
    const nodeEnv = 'NODE_ENV' in env ? env.NODE_ENV : process.env.NODE_ENV;
    const bunEnv = 'BUN_ENV' in env ? env.BUN_ENV : process.env.BUN_ENV;
    return nodeEnv === 'test' || bunEnv === 'test';
};

// Detects an already-running, compatible, healthy route-service for standalone CLI processes outside test/sim modes.
export function hasLiveUsableRouteService(
    env: Record<string, string | undefined> = process.env,
    deps: LiveRouteServiceCheckDeps = {},
): boolean {
    if (env.ROUTE_SERVICE === '0' || isLocalTestOrSimMode(env)) return false;
    const now = deps.now?.() ?? performance.now();
    if (now < serviceDownUntil) return false;
    try {
        const svc = deps.readInfo && deps.rev && deps.usable && deps.serviceFile
            ? null
            : (require('./route-service-client') as Partial<typeof import('./route-service-client')>);
        const file = deps.serviceFile ?? svc?.SERVICE_FILE ?? DEFAULT_SERVICE_FILE;
        const exists = deps.exists ?? existsSync;
        if (!exists(file)) return false;
        const info = (deps.readInfo ?? svc?.readServiceInfo)?.(file) ?? null;
        if (!info || serviceId(info) === failedService) return false;
        const rev = (deps.rev ?? (() => svc?.routeServiceRev ? svc.routeServiceRev() : svc?.checkoutRev?.() ?? ''))();
        if (!rev) return false;
        const key = (deps.dataKey ?? (() => (require('./pathcache') as typeof import('./pathcache')).pathfindingDataKey()))();
        if (!key) return false;
        if (deps.usable) return deps.usable(info, rev, key) !== null;
        return svc?.usableService ? svc.usableService(info, rev, key, svc.pidAlive) !== null : false;
    } catch {
        return false;
    }
}

// A live swarm worker (SWARM_LEASE_HOLDER) uses the host route service unless ROUTE_SERVICE=0; ROUTE_SERVICE=1 uses it
// anywhere; standalone CLI runs automatically reuse a live healthy route-service outside test/sim modes.
export const serviceWanted = (
    env: Record<string, string | undefined> = process.env,
    deps?: LiveRouteServiceCheckDeps,
): boolean => explicitServiceWanted(env) || hasLiveUsableRouteService(env, deps);

const hasActiveHost = (): boolean => {
    const reg = (globalThis as { __rsBotHost?: unknown }).__rsBotHost;
    return reg instanceof Map ? reg.size > 0 : Boolean(reg);
};

// Shared host pools and route-service clients must never run synchronous in-process WASM pathfinding on the main event loop.
export const isHostedPool = (env: Record<string, string | undefined> = process.env): boolean =>
    hasActiveHost()
    || env.RS_HOST_POOL === '1'
    || env.HOST_POOL === '1'
    || Boolean(executionContext.getStore()?.log);

export const offThreadRouteWanted = (
    env: Record<string, string | undefined> = process.env,
    deps?: LiveRouteServiceCheckDeps,
): boolean => serviceWanted(env, deps) || isHostedPool(env);

export const SERVICE_RETRY_MS = 4_000;
const SERVICE_START_WAIT_MS = 5_000, QUERY_TIMEOUT_MS = 15_000, POOL_NO_WASM_LOG_COOLDOWN_MS = 30_000;
const DISCOVERY_MEMO_MS = 1_000;
let serviceDownUntil = 0, lastLaunch = -Infinity, failedService = '', remoteSeq = 0, lastPoolNoWasmLog = 0;
let cachedService: { info: ServiceInfo; at: number } | null = null;
const remoteInFlight = new Map<number, number>();
const routeWorkDoneListeners = new Set<() => void>();

function notifyRouteWorkDone(): void {
    if (workerPending.size === 0 && remoteInFlight.size === 0 && routeWorkDoneListeners.size > 0) {
        for (const fn of [...routeWorkDoneListeners]) {
            try { fn(); } catch { /* listener error must not break route completion */ }
        }
    }
}

export function onRouteWorkDone(listener: () => void): () => void {
    routeWorkDoneListeners.add(listener);
    return () => { routeWorkDoneListeners.delete(listener); };
}

// A live update stops route-service when the route worker revision changes: the old service sees the change at its
// next 30 s revision poll (route-service.ts REV_POLL_MS), and a bot then starts the new one. A hosted pool cannot plan
// in process, so it waits this long for the new service before a walk fails.
export const SERVICE_WAIT_MS = 60_000;
const SERVICE_WAIT_STEP_MS = 500;

export function routeServiceWaitMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
    const raw = Number(env.ROUTE_SERVICE_WAIT_MS);
    return env.ROUTE_SERVICE_WAIT_MS !== undefined && Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : SERVICE_WAIT_MS;
}

// error: the service answered with a fault that a retry does not mend.
export type ServiceAttempt<T> = { kind: 'ok'; value: T } | { kind: 'timeout' } | { kind: 'unavailable' } | { kind: 'error' };

function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
        const onAbort = () => { clearTimeout(timer); reject(signal!.reason); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

// Runs one route-service attempt. In a hosted pool an unavailable service is tried again until routeServiceWaitMs()
// ends; a query timeout is not tried again (the service is up but slow). Each attempt reads the service record again.
export async function retryUnavailableInHostedPool<O extends { kind: string }>(
    op: string,
    attempt: () => Promise<O>,
    signal?: AbortSignal,
): Promise<O> {
    let out = await attempt();
    if (out.kind !== 'unavailable' || !isHostedPool()) return out;
    const started = performance.now(), end = started + routeServiceWaitMs();
    while (out.kind === 'unavailable' && performance.now() < end) {
        await sleepUnlessAborted(Math.max(1, Math.min(SERVICE_WAIT_STEP_MS, end - performance.now())), signal);
        out = await attempt();
    }
    console.log(`ROUTE_SERVICE_WAIT ${JSON.stringify({ op, waitedMs: Math.round(performance.now() - started), ok: out.kind !== 'unavailable' })}`);
    return out;
}

export function isTimeoutError(error: unknown, timeoutSignal?: AbortSignal): boolean {
    if (timeoutSignal?.aborted) return true;
    const err = error as { name?: string; code?: string; message?: string } | null | undefined;
    if (err?.name === 'TimeoutError' || err?.code === 'ETIMEDOUT') return true;
    return /\btimed?\s*out\b/i.test(String(err?.message ?? error ?? ''));
}

export function isServiceUnavailableError(error: unknown, status?: number): boolean {
    if (status !== undefined) return status >= 500;
    const err = error as { status?: number; code?: string; message?: string } | null | undefined;
    if (typeof err?.status === 'number') return err.status >= 500;
    if (err?.code && /^(ECONNREFUSED|ECONNRESET|EPIPE|EHOSTUNREACH|ENETUNREACH|ConnectionRefused)$/i.test(err.code)) return true;
    return /Unable to connect|ConnectionRefused|ECONNREFUSED|ECONNRESET|fetch failed|socket connection|failed to connect|HTTP 5\d\d/i.test(String(err?.message ?? error ?? ''));
}

export function noteHostedPoolNoLocalWasm(op: string, detail?: string): void {
    const now = Date.now();
    if (now - lastPoolNoWasmLog < POOL_NO_WASM_LOG_COOLDOWN_MS) return;
    lastPoolNoWasmLog = now;
    console.warn(`ROUTE_SERVICE_POOL_NO_LOCAL_WASM ${JSON.stringify({ op, ...(detail ? { detail } : {}) })}`);
}

export function resetRouteServiceState(): void {
    serviceDownUntil = 0;
    lastLaunch = -Infinity;
    failedService = '';
    cachedService = null;
}

// Bun workers have ref/unref: an idle worker does not keep the process alive.
type BunWorker = Worker & { ref(): void; unref(): void };
let worker: BunWorker | null = null, workerNext = 0, workerIdle: ReturnType<typeof setTimeout> | null = null, workerSentAreas = false;
// An idle worker holds a second pathfinder (about 800 MB per bot process); it closes this long after its last request.
export const WORKER_IDLE_MS = 30_000;

export function routeWorkerIdleMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
    const raw = Number(env.ROUTE_WORKER_IDLE_MS);
    return Number.isFinite(raw) && raw >= 1_000 ? Math.trunc(raw) : WORKER_IDLE_MS;
}

const workerPending = new Map<number, { started: number; withMeta?: boolean; resolve(v: any): void; reject(e: unknown): void }>();

export function pendingLocalRouteWork(youngerThanMs = Infinity): number {
    if (workerPending.size === 0 || youngerThanMs === Infinity) return workerPending.size;
    const now = performance.now();
    let count = 0;
    for (const p of workerPending.values()) if (now - p.started < youngerThanMs) count++;
    return count;
}

function stopWorker(w: BunWorker) {
    if (worker !== w) return;
    worker = null;
    workerSentAreas = false;
    if (workerIdle) clearTimeout(workerIdle);
    workerIdle = null;
    w.unref();
    void w.terminate();
}

function startWorker(): BunWorker {
    if (worker) return worker;
    // bunfig.toml preloads do not reach a Worker: it gets collision-lazy.ts itself (about 300 MB less heap).
    const w = new Worker(new URL('./route-worker.ts', import.meta.url).href, { preload: [new URL('./collision-lazy.ts', import.meta.url).href] } as WorkerOptions) as BunWorker;
    w.onmessage = (e: MessageEvent<{ id: number; plan?: unknown; reason?: string; result?: unknown; error?: string; timing?: object }>) => {
        if (worker !== w) return;
        const p = workerPending.get(e.data.id);
        if (!p) return;
        workerPending.delete(e.data.id);
        if (e.data.error) p.reject(Error(`route worker: ${e.data.error}`));
        else if ('result' in e.data) p.resolve(e.data.result);
        else if (p.withMeta) p.resolve({ plan: e.data.plan ?? null, ...(e.data.reason ? { reason: e.data.reason } : {}), ...(e.data.timing ? { timing: e.data.timing } : {}) });
        else p.resolve(e.data.plan ?? null);
        if (!workerPending.size) { w.unref(); workerIdle = setTimeout(() => { if (!workerPending.size) stopWorker(w); }, routeWorkerIdleMs()); (workerIdle as { unref?(): void }).unref?.(); }
        notifyRouteWorkDone();
    };
    const failAll = (reason: string) => {
        if (worker !== w) return;
        for (const p of workerPending.values()) p.reject(Error(reason));
        workerPending.clear();
        stopWorker(w);
        notifyRouteWorkDone();
    };
    w.onerror = (e: ErrorEvent) => failAll(`route worker failed: ${e.message}`);
    w.onmessageerror = () => failAll('route worker message unreadable');
    w.addEventListener?.('close', () => failAll('route worker closed unexpectedly'));
    return worker = w;
}

let warming = false;
/** True while warmRoutePlans runs: its slow plans cost no tick. */
export function setRouteWarming(on: boolean): void { warming = on; }

export function postToRouteWorker<T>(buildMsg: (id: number, sharedAreas: unknown) => object, signal: AbortSignal | undefined, attachSharedAreas = false, withMeta = false): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (workerIdle) { clearTimeout(workerIdle); workerIdle = null; }
    const w = startWorker(), id = ++workerNext;
    w.ref();
    return new Promise<T>((resolve, reject) => {
        const cleanup = () => signal?.removeEventListener('abort', abort);
        const fail = (error: unknown) => {
            if (!workerPending.delete(id)) return;
            cleanup();
            reject(error);
            if (!workerPending.size) stopWorker(w);
            notifyRouteWorkDone();
        };
        const abort = () => fail(signal?.reason);
        const started = performance.now();
        let asked: { from?: unknown; to?: unknown; acct?: { coins?: number; items?: unknown } } = {};
        workerPending.set(id, {
            started,
            withMeta,
            resolve: value => {
                cleanup();
                const ms = Math.round(performance.now() - started);
                // A walk plan holds the tick of a lockstep world, and a scored rehearsal allows 400 ms. warmRoutePlans can plan it before the login.
                if (ms > 200 && process.env.SIM_LOCKSTEP === '1' && !warming) console.log('ROUTE_SLOW ' + JSON.stringify({ ms, from: asked.from, to: asked.to, coins: asked.acct?.coins, items: asked.acct?.items, timing: (value as { timing?: unknown } | null)?.timing }));
                resolve(value as T);
            },
            reject: error => { cleanup(); reject(error); },
        });
        signal?.addEventListener('abort', abort, { once: true });
        const sharedAreas = attachSharedAreas && !workerSentAreas
            ? (globalThis as { __rsGetSharedLabels?: () => unknown }).__rsGetSharedLabels?.() ?? undefined
            : undefined;
        try {
            w.postMessage(asked = buildMsg(id, sharedAreas));
            if (sharedAreas) workerSentAreas = true;
        } catch (error) { fail(error); }
    });
}

export const serviceId = (i: ServiceInfo) => `${i.pid}:${i.port}:${i.started}`;

export function markRouteServiceFailed(info: ServiceInfo): void {
    serviceDownUntil = performance.now() + SERVICE_RETRY_MS;
    failedService = serviceId(info);
    cachedService = null;
}

export function trackRemoteRouteWork<T>(fn: () => Promise<T>): Promise<T> {
    const id = ++remoteSeq;
    remoteInFlight.set(id, performance.now());
    return fn().finally(() => {
        remoteInFlight.delete(id);
        notifyRouteWorkDone();
    });
}

export function pendingRemoteRouteWork(youngerThanMs = Infinity): number {
    if (remoteInFlight.size === 0 || youngerThanMs === Infinity) return remoteInFlight.size;
    const now = performance.now();
    let count = 0;
    for (const started of remoteInFlight.values()) if (now - started < youngerThanMs) count++;
    return count;
}

export async function discoverRouteService(opts: { launch?: boolean } = {}): Promise<ServiceInfo | null> {
    const now = performance.now();
    const cooling = now < serviceDownUntil;
    if (cooling && !failedService) return null;
    if (!cooling && cachedService && now - cachedService.at < DISCOVERY_MEMO_MS && serviceId(cachedService.info) !== failedService) {
        return cachedService.info;
    }
    const [svc, { pathfindingDataKey }] = await Promise.all([import('./route-service-client'), import('./pathcache')]);
    if (cooling) {
        // The cooldown holds only the failed service: a record of a new live service (a restart) is tried at once.
        const record = svc.readServiceInfo();
        if (!record || serviceId(record) === failedService || !svc.pidAlive(record.pid)) return null;
    } else failedService = '';
    const readRev = async (refresh = false) => svc.routeServiceRevAsync
        ? await svc.routeServiceRevAsync(undefined, { refresh })
        : svc.checkoutRev();
    let rev = await readRev(false);
    const key = pathfindingDataKey();
    const find = () => {
        const i = svc.usableService(svc.readServiceInfo(), rev, key);
        return i && serviceId(i) !== failedService ? i : null;
    };
    let info = find();
    if (info) { cachedService = { info, at: performance.now() }; return info; }
    if (!rev) return null;
    // A live service of another route-worker revision or dataKey may exist after live-update: refresh our memo once
    // before assuming incompatibility so long-lived host pools adopt compatible services immediately.
    const other = svc.readServiceInfo();
    if (other && serviceId(other) !== failedService && other.rev !== rev && svc.pidAlive(other.pid)) {
        svc.clearCheckoutRevMemo?.();
        rev = await readRev(true);
        info = find();
        if (info) { cachedService = { info, at: performance.now() }; return info; }
    }
    // A live service of another revision or dataKey after the refresh above is older than this checkout's files: a
    // client reads both from disk. Start the new service now (a hand-over): the old one sees the new record at its next
    // poll, answers its requests in flight and stops (route-service.ts drain). Waiting for the old service's own 30 s
    // poll left live walks with no service: a live plan waits 2 s (IronKilt Regicide, "route-service timeout (2002 ms)").
    // The launcher starts a service only when the record does not match the files, so a client whose own key is stale
    // starts nothing.
    const latestOther = svc.readServiceInfo();
    const older = !!latestOther && serviceId(latestOther) !== failedService && (latestOther.rev !== rev || latestOther.dataKey !== key) && svc.pidAlive(latestOther.pid);
    if (!(opts.launch ?? explicitServiceWanted())) return null;
    if (performance.now() - lastLaunch < SERVICE_RETRY_MS) return null;
    lastLaunch = performance.now();
    if (older) console.log(`ROUTE_SERVICE_HANDOVER ${JSON.stringify({ from: { pid: latestOther!.pid, rev: latestOther!.rev.slice(0, 12) }, rev: rev.slice(0, 12) })}`);
    svc.launchService();
    for (const end = performance.now() + SERVICE_START_WAIT_MS; !info && performance.now() < end;) {
        await Bun.sleep(100);
        info = find();
    }
    if (info) cachedService = { info, at: performance.now() };
    else serviceDownUntil = performance.now() + SERVICE_RETRY_MS;
    return info;
}

// Answers a single-plane path/harm/approach query through the host route service, or returns undefined when the
// service is disabled or unavailable so the caller falls back locally.
export async function queryRouteService<T>(body: RouteQueryBody, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T | undefined> {
    if (!serviceWanted()) return undefined;
    const out = await queryRouteServiceOutcome<T>(body, opts);
    return out.kind === 'ok' ? out.value : undefined;
}

// One route-service query attempt: its answer, or whether the service timed out or was unavailable.
export async function queryRouteServiceOutcome<T>(body: RouteQueryBody, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ServiceAttempt<T>> {
    const callerSignal = opts.signal ?? executionContext.getStore()?.signal;
    if (callerSignal?.aborted) throw callerSignal.reason;
    return trackRemoteRouteWork(async (): Promise<ServiceAttempt<T>> => {
        const info = await discoverRouteService();
        if (callerSignal?.aborted) throw callerSignal.reason;
        if (!info) return { kind: 'unavailable' };
        const timeout = AbortSignal.timeout(opts.timeoutMs ?? QUERY_TIMEOUT_MS);
        const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
        let out: { result?: T; error?: string };
        let httpStatus: number | undefined;
        try {
            const res = await fetch(`http://127.0.0.1:${info.port}/query`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
                signal,
            });
            if (!res.ok) {
                httpStatus = res.status;
                throw Object.assign(Error(`HTTP ${res.status}`), { status: res.status });
            }
            out = await res.json() as typeof out;
        } catch (error) {
            if (callerSignal?.aborted) throw callerSignal.reason;
            const timedOut = isTimeoutError(error, timeout);
            console.log(`ROUTE_SERVICE_SKIP ${JSON.stringify({ port: info.port, kind: body.kind, timedOut, error: String((error as Error)?.message ?? error) })}`);
            // A single slow query timeout does not mean route-service is down; keep the shared service active for other bots.
            if (timedOut) return { kind: 'timeout' };
            if (!isServiceUnavailableError(error, httpStatus)) return { kind: 'error' };
            markRouteServiceFailed(info);
            return { kind: 'unavailable' };
        }
        if (out.error) throw Error(`route worker: ${out.error}`);
        return { kind: 'ok', value: out.result as T };
    });
}

function sameTileQueryShortCircuit(body: RouteQueryBody): unknown {
    const from = body.from as { x?: number; z?: number } | undefined;
    const to = body.to as { x?: number; z?: number } | undefined;
    if (!from || !to || from.x !== to.x || from.z !== to.z) return undefined;
    if (body.kind === 'walk-plan') return [];
    if (body.kind === 'sdk-find-path') return { success: true, waypoints: [], reachedDestination: true };
    return undefined;
}

// Answers a single-plane path/harm/approach query through route-service when enabled, falling back to this process's
// off-thread route-worker.ts in standalone processes. Hosted bot pools never spawn a 300-470 MB in-process WASM worker.
export async function queryRouteOffThread<T>(body: RouteQueryBody, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
    const signal = opts.signal ?? executionContext.getStore()?.signal;
    if (signal?.aborted) throw signal.reason;
    const trivial = sameTileQueryShortCircuit(body);
    if (trivial !== undefined) return trivial as T;
    if (serviceWanted()) {
        const remote = await retryUnavailableInHostedPool(body.kind, () => queryRouteServiceOutcome<T>(body, opts), signal);
        if (remote.kind === 'ok' && remote.value !== undefined) return remote.value;
        if (isHostedPool()) {
            noteHostedPoolNoLocalWasm(body.kind, 'query fallback blocked in hosted pool');
            throw Error(`route-service unavailable for ${body.kind} in hosted pool`);
        }
    }
    return postToRouteWorker<T>(id => ({ ...body, id }), signal);
}
