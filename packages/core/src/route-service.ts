// One route and pathfinding service for every bot process of this checkout. Each bot process otherwise loads its own
// rsmod WASM collision grid (250-350 MB private) and starts its own route worker (470 MB private). This process holds
// one warm worker (plus overflow workers on demand, reaped when idle) and answers trip plans (/plan) and lightweight
// single-plane walk/SDK/harm/approach queries (/query) over HTTP on 127.0.0.1. A bot process finds it by SERVICE_FILE;
// with no live service of the same commit and route data it falls back locally.
// Usage: bun packages/core/src/route-service.ts [--workers N] [--idle-ms N]   (run in the foreground)
//        bun packages/core/src/route-service.ts --launch                       (start one detached service, then exit)
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants as osConstants, getPriority, setPriority } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { renameRetry } from './atomic-file';
import { cachedMapAreas, restoreBuiltAreas, shareLabels, type SharedLabels } from './components';
import { legCacheStats } from './leg-cache';
import { pathfindingDataKey } from './pathcache';
import { createPlanCache, type PlanCache } from './plan-cache';
import { ownerPlanPath } from './plan-lock';
import { ensureLiveProcessPriority } from './process-priority';
import { cachedClosureRevision } from './worker-release';
import { routeRequestKey } from './route-request-key';
import type { TripPlan } from './trip';
import {
    NO_ENV_FILE, SERVICE_FILE, checkoutRev, clearCheckoutRevMemo, launchService, pidAlive, readServiceInfo, routeServiceEnv,
    routeServiceRev, spawnService, usableService, type ServiceInfo,
} from './route-service-client';
import type { PlanRequest, PlanWork, RouteQuery } from './route-worker';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
export { NO_ENV_FILE, SERVICE_FILE, checkoutRev, launchService, pidAlive, readServiceInfo, routeServiceEnv, routeServiceRev, usableService, type ServiceInfo };
export const SERVICE_LOG = join(repoRoot, '.practice', 'route-service', 'service.log');
// The requests of slow live plans (serveRoutes slowDir), at most SLOW_PLAN_KEEP files.
export const SLOW_PLAN_DIR = join(repoRoot, '.practice', 'route-service', 'slow');
// The plan cache as the service saves it on stop and at each poll after a change, and loads it on start. A service
// that stopped empty-handed lost every kept plan: service.log held 190 services, 69 of them stopped idle, and 3,105
// of their 18,650 plans came from the cache (tools/route-service-report.ts).
export const PLAN_CACHE_FILE = join(repoRoot, '.practice', 'route-service', 'plan-cache.json');
// The live runner of an Ironman run (scripts/ironman-live-run/live-runner.ts; planner ironman-hiscores.ts RUNNER_SCRIPT).
// A regular expression, not a path string: the release closure reads a path string as an input
// (worker-release/closure.ts literalPaths), and the live runner would join the release of every worker that imports
// this file.
const IRONMAN_RUNNER_SCRIPT = /(^|\/)scripts\/ironman-live-run\/live-runner\.ts$/;

/**
 * The account of an enabled swarm.json job that runs the Ironman live runner, or null. A live run walks after a wait
 * with no route request (a logged-out wait, a long skill block), so the service holds on past its idle time while such
 * a job is enabled: its plan cache is kept, and its workers still close on their own idle times.
 */
export function liveIronmanJob(swarm: unknown): string | null {
    const jobs = (swarm as { jobs?: unknown } | null)?.jobs;
    if (!Array.isArray(jobs)) return null;
    for (const j of jobs as { account?: unknown; script?: unknown; enabled?: unknown }[]) {
        if (j?.enabled === true && typeof j.script === 'string' && IRONMAN_RUNNER_SCRIPT.test(j.script.replace(/\\/g, '/'))) return typeof j.account === 'string' ? j.account : '?';
    }
    return null;
}

function swarmLiveJob(): string | null {
    try { return liveIronmanJob(JSON.parse(readFileSync(ownerPlanPath(repoRoot), 'utf8'))); } catch { return null; }
}

// The code whose change can change a saved plan: the route worker, the plan cache and every file they name, with the
// knowledge files of the travel rules. The route service client is hashed, but not the files it names: they are the
// session, login and release code of a client process (bot/, host.ts, worker-release/), which no plan runs. With them,
// most merges changed the key and a restarted service loaded no plans.
export const PLAN_CODE_ENTRIES = ['packages/core/src/route-worker.ts', 'packages/core/src/plan-cache.ts'];
export const PLAN_CODE_STOPS = ['packages/core/src/route-service-client.ts'];

/** What a saved plan cache depends on: the plan code (PLAN_CODE_ENTRIES) and the route data. */
export function planCacheFileKey(dataKey: string, base = repoRoot): string {
    let code: string;
    try { code = cachedClosureRevision(PLAN_CODE_ENTRIES, PLAN_CODE_STOPS, base); } catch { code = routeServiceRev(); }
    return JSON.stringify({ v: 2, code, dataKey });
}

/** Writes the cache's plans under `key`; false when the write failed. */
export function savePlanCache(plans: PlanCache, file: string, key: string): boolean {
    try {
        mkdirSync(dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify({ key, saved: Date.now(), entries: plans.dump() }));
        renameRetry(tmp, file);
        return true;
    } catch { return false; }
}

/** Loads the plans saved under `key` into the cache; the number kept (0 for another key, no file or a bad file). */
export function loadPlanCache(plans: PlanCache, file: string, key: string): number {
    try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as { key?: unknown; entries?: unknown };
        return saved?.key === key ? plans.load(saved.entries) : 0;
    } catch { return 0; }
}
export const SLOW_PLAN_KEEP = 32;
// Two workers: one cold search (up to about a minute) does not hold every other bot's plan or walk query.
// Overflow workers (slot >= 1) open only when work waits past DEFAULT_OVERFLOW_DELAY_MS and close after
// OVERFLOW_WORKER_IDLE_MS idle. Slot 0 also closes after PRIMARY_WORKER_IDLE_MS idle or when idle above
// DEFAULT_RECYCLE_RSS_BYTES so long-lived services drop accumulated native/WASM/danger memory without dropping requests.
export const DEFAULT_WORKERS = 3;
export const OVERFLOW_WORKER_IDLE_MS = 3 * 60_000;
export const DEFAULT_OVERFLOW_DELAY_MS = 250;
export const PRIMARY_WORKER_IDLE_MS = 5 * 60_000;
export const DEFAULT_RECYCLE_RSS_BYTES = 1280 * 1024 * 1024;
export const DEFAULT_RECYCLE_MIN_REQUESTS = 50;
export const DEFAULT_RECYCLE_COOLDOWN_MS = 5 * 60_000;
// The service stops this long after its last request, so a host with no walking bots holds no route workers.
export const DEFAULT_IDLE_MS = 15 * 60_000;
const REV_POLL_MS = 30_000;
// A service that hands over (another service took its record, or its route code or data changed) answers its requests
// in flight for up to this long, then stops: a live plan has a 15 s search budget (route-plan.ts
// DEFAULT_LIVE_PLAN_BUDGET_MS).
export const DRAIN_MAX_MS = 20_000;
const DRAIN_POLL_MS = 50;
// A live ('normal') plan this slow writes ROUTE_PLAN_SLOW: a live walk waits at most 2 s (route-plan.ts LIVE_PLAN_WAIT_MS).
export const SLOW_LIVE_PLAN_MS = 1_000;
const LATENCY_WINDOW = 256;
const QUERY_KINDS = new Set(['sdk-find-path', 'walk-plan', 'walk-danger', 'route-exposure', 'approach']);

export type LatencyStats = { p50: number; p95: number; max: number };

function recordLatency(ring: number[], ms: number): void {
    if (ring.length >= LATENCY_WINDOW) ring.shift();
    ring.push(Math.max(0, ms));
}

export function latencyStats(samples: readonly number[]): LatencyStats {
    if (!samples.length) return { p50: 0, p95: 0, max: 0 };
    const sorted = [...samples].sort((a, b) => a - b);
    const pick = (q: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))]!);
    return { p50: pick(0.5), p95: pick(0.95), max: Math.round(sorted[sorted.length - 1]!) };
}

export type PlanPriority = 'normal' | 'low';
export type ServicePlan = Omit<PlanRequest, 'id' | 'sharedAreas'> & { priority?: PlanPriority };
export type ServiceQuery = RouteQuery;
// One launch at a time for each checkout: the launcher creates the lock with the exclusive flag, and the service it
// starts removes it once its record is written. A lock older than LAUNCH_LOCK_MS (a service that died while it
// started) is removed and taken again. Bots that ask together therefore start one service, not one each.
export const LAUNCH_LOCK_MS = 60_000;
export function claimLaunch(lock = `${SERVICE_FILE}.lock`, now = Date.now()): boolean {
    mkdirSync(dirname(lock), { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const fd = openSync(lock, 'wx');
            try { writeFileSync(fd, JSON.stringify({ pid: process.pid, at: now })); } finally { closeSync(fd); }
            return true;
        } catch (e) {
            if ((e as NodeJS.ErrnoException)?.code !== 'EEXIST') return false;
            let seen = '', at = now;
            try { seen = readFileSync(lock, 'utf8'); at = (JSON.parse(seen) as { at: number }).at; } catch { at = 0; }
            if (now - at < LAUNCH_LOCK_MS) return false;
            // Only the stale lock that was read is removed, never a newer launcher's.
            try { if (readFileSync(lock, 'utf8') === seen) unlinkSync(lock); } catch { /* gone */ }
        }
    }
    return false;
}

// os.getPriority: a lower value is a higher priority. PRIORITY_ABOVE_NORMAL (-7) is ABOVE_NORMAL_PRIORITY_CLASS on
// Windows. Live runners (normal class) wait on its plans, so under full CPU a normal class service timed out live walk
// plans (route-service timeout, WALK_PLAN_SLOW at its 15 s budget). Its plan workers are threads of this process.
export const ROUTE_SERVICE_CPU_PRIORITY = osConstants.priority.PRIORITY_ABOVE_NORMAL;

/** Raises this process's CPU priority to target where it is lower; never lowers it. */
export function raiseCpuPriority(
    target: number,
    read: () => number | null = () => { try { return getPriority(); } catch { return null; } },
    write: (value: number) => boolean = v => { try { setPriority(v); return true; } catch { return false; } },
): { before: number | null; after: number | null; raised: boolean } {
    const before = read();
    if (before === null || before <= target) return { before, after: before, raised: false };
    const raised = write(target);
    return { before, after: read(), raised };
}

function launchDetached(): void {
    mkdirSync(dirname(SERVICE_LOG), { recursive: true });
    const out = openSync(SERVICE_LOG, 'a');
    try { spawnService(repoRoot, [], ['ignore', out, out]); }
    finally { closeSync(out); }
}

// Where a plan's time went: waiting in the pool's queue, building the worker's world, and searching (route-worker.ts).
// cached: the service answered from its plan cache (plan-cache.ts).
// legsMeasured, measureMs, labelBuilds, labelMs, labelLoads: the pathfinder work of the search (route-worker.ts workOf).
export type PlanTiming = { queueMs?: number; worldMs?: number; searchMs?: number; cached?: boolean; joined?: boolean; cpuMs?: number; faults?: number } & Partial<PlanWork>;
type WorkerReply = { id?: number; kind?: 'warmed'; plan?: unknown; reason?: string; truncated?: boolean; result?: unknown; error?: string; sqliteBusyErrors?: number; timing?: PlanTiming };
type PoolReply = { plan?: unknown; reason?: string; truncated?: boolean; result?: unknown; error?: string; timing?: PlanTiming };
type QueuedRequest = { msg: object; attachAreas: boolean; priority: PlanPriority; queuedAt?: number; resolve(m: PoolReply): void };
type Slot = {
    w: Worker;
    // Closes the slot and answers each of its requests with the reason.
    fail(reason: string): void;
    pending: Map<number, { priority: PlanPriority; queueMs?: number; resolve(m: PoolReply): void }>;
    sentAreas: boolean;
    served: number;
    idleTimer: ReturnType<typeof setTimeout> | null;
    // A request or a warm message went to the worker, so it builds or holds its world.
    warmed: boolean;
    // True while a background `{ kind: 'warm' }` world build is in flight on this worker; tryIdleQuery skips warming
    // slots so single-plane /query calls never stall behind a ~1s world build.
    warming: boolean;
};

export type WorkerPoolOptions = {
    warmWorkers?: number;
    overflowIdleMs?: number;
    overflowDelayMs?: number;
    primaryIdleMs?: number;
    recycleRssBytes?: number;
    recycleMinRequests?: number;
    recycleCooldownMs?: number;
    // How long a worker can hold a request with no answer before its slot is replaced (default WORKER_SILENT_MS).
    silentMs?: number;
    now?: () => number;
    rssBytes?: () => number;
    sharedAreas?: () => SharedLabels | null;
    onAllClosed?: () => void;
    onBusyErrors?: (count: number) => void;
};

// Longer than any search: the longest measured prewarm plan takes 112 s. A slot whose worker never answers would stay busy
// until the service restarts, and the idle stop waits for it too.
export const WORKER_SILENT_MS = 10 * 60_000;

const defaultRssBytes = (): number => {
    const m = process.memoryUsage();
    return Math.max(m.rss, m.heapUsed);
};

// The pool: steady-state load stays on slot 0. Live ('normal') requests always preempt background ('low', e.g.
// route-prewarm) requests: low-priority work runs only on slot 0 when no live work is active or queued and never opens
// an overflow worker. If slot 0 is busy with a low-priority search when a live request arrives, an available overflow
// slot opens immediately so live bots never wait behind prewarm. Overflow workers terminate after `overflowIdleMs`
// idle; slot 0 terminates after `primaryIdleMs` idle or when idle above `recycleRssBytes` past request/cooldown floors.
export function workerPool(
    size: number,
    make: () => Worker = () => new Worker(new URL('./route-worker.ts', import.meta.url).href, { preload: [new URL('./collision-lazy.ts', import.meta.url).href] } as WorkerOptions),
    opts: WorkerPoolOptions = {},
) {
    const warmWorkers = Math.max(0, Math.min(size, Math.floor(opts.warmWorkers ?? 0)));
    const overflowIdleMs = opts.overflowIdleMs ?? OVERFLOW_WORKER_IDLE_MS;
    const overflowDelayMs = Math.max(0, opts.overflowDelayMs ?? 0);
    const primaryIdleMs = Math.max(0, opts.primaryIdleMs ?? 0);
    const recycleRssBytes = Math.max(0, opts.recycleRssBytes ?? 0);
    const recycleMinRequests = Math.max(0, Math.floor(opts.recycleMinRequests ?? 0));
    const recycleCooldownMs = Math.max(0, opts.recycleCooldownMs ?? 0);
    const silentMs = opts.silentMs ?? WORKER_SILENT_MS;
    const now = opts.now ?? Date.now;
    const readRss = opts.rssBytes ?? defaultRssBytes;
    const getSharedAreas = opts.sharedAreas;
    const slots: (Slot | null)[] = Array.from({ length: size }, () => null);
    const normalQueue: QueuedRequest[] = [];
    const lowQueue: QueuedRequest[] = [];
    let overflowTimer: ReturnType<typeof setTimeout> | null = null;
    let stopping = false;
    let next = 0;
    let lastRecycleAt = -Infinity;
    let recycles = 0;
    const clearOverflowTimer = () => {
        if (overflowTimer) { clearTimeout(overflowTimer); overflowTimer = null; }
    };
    const clearIdle = (slot: Slot) => {
        if (slot.idleTimer) { clearTimeout(slot.idleTimer); slot.idleTimer = null; }
    };
    const slotHasPriority = (slot: Slot | null, priority: PlanPriority): boolean => {
        if (!slot) return false;
        for (const p of slot.pending.values()) if (p.priority === priority) return true;
        return false;
    };
    const normalRunning = (): number => {
        let n = 0;
        for (const s of slots) {
            if (!s) continue;
            for (const p of s.pending.values()) if (p.priority === 'normal') n++;
        }
        return n;
    };
    const normalInFlight = (): number => normalRunning() + normalQueue.length;
    const reclaimAfterTerminate = () => {
        const gc = (globalThis as { Bun?: { gc?: (sync?: boolean) => void } }).Bun?.gc;
        if (!gc) return;
        const t = setTimeout(() => { gc(false); }, 50);
        (t as { unref?(): void }).unref?.();
    };
    const closeSlot = (i: number, slot: Slot, reopenWarm = false) => {
        if (slots[i] !== slot) return;
        clearIdle(slot);
        slots[i] = null;
        void slot.w.terminate();
        if (slots.every(s => s === null)) opts.onAllClosed?.();
        reclaimAfterTerminate();
        if (reopenWarm && !stopping && i < warmWorkers) open(i);
    };
    const scheduleIdle = (i: number, slot: Slot) => {
        if (i < warmWorkers) return;
        const delay = i === 0 ? primaryIdleMs : overflowIdleMs;
        if (delay <= 0 || slot.pending.size > 0) return;
        clearIdle(slot);
        slot.idleTimer = setTimeout(() => {
            if (slots[i] === slot && slot.pending.size === 0) closeSlot(i, slot);
        }, delay);
        (slot.idleTimer as { unref?(): void }).unref?.();
    };
    const sendToSlot = (i: number, slot: Slot, req: QueuedRequest) => {
        const id = ++next;
        clearIdle(slot);
        const sharedAreas = req.attachAreas && !slot.sentAreas ? getSharedAreas?.() ?? undefined : undefined;
        const silent = setTimeout(() => slot.fail(`route worker gave no answer in ${Math.round(silentMs / 1000)} s`), silentMs);
        (silent as { unref?(): void }).unref?.();
        const resolve = (reply: PoolReply) => { clearTimeout(silent); req.resolve(reply); };
        slot.pending.set(id, { priority: req.priority, ...(req.queuedAt !== undefined ? { queueMs: Math.round(performance.now() - req.queuedAt) } : {}), resolve });
        try {
            slot.w.postMessage(sharedAreas ? { ...req.msg, id, sharedAreas } : { ...req.msg, id });
            if (sharedAreas) slot.sentAreas = true;
            slot.warmed = true;
            warmSpare();
        } catch (error) {
            slot.pending.delete(id);
            scheduleIdle(i, slot);
            resolve({ error: String(error) });
        }
    };
    // A warm pool keeps one idle worker with a built world ahead of demand. pool.warm() opens every warm slot, and only
    // slot 0 builds its world then; slots 1 and 2 stayed open and cold until their first plan, which waited for the
    // build. Live IronKilt plan-60 waited 7973 ms for a cost-4 plan (2897,3427,1 to 2897,3428,0) in a slot whose
    // pathfinding started with that plan (service.log ROUTE_PLAN_SLOW legsMeasured 1, labelMs 0); 10 short slow plans
    // of that kind in service.log took 107.6 s. When a request goes to a worker and no idle worker holds a world, the
    // first idle cold worker gets a warm message. Each warmed worker is one that the next concurrent plan would build.
    const postWarm = (slot: Slot) => {
        const sharedAreas = !slot.sentAreas ? getSharedAreas?.() ?? undefined : undefined;
        slot.warmed = true;
        slot.warming = true;
        try {
            slot.w.postMessage(sharedAreas ? { kind: 'warm', sharedAreas } : { kind: 'warm' });
            if (sharedAreas) slot.sentAreas = true;
        } catch {
            slot.warming = false;
            /* the next plan builds the world */
        }
    };
    const warmSpare = () => {
        if (warmWorkers <= 0 || stopping) return;
        let spare = -1;
        for (let i = 0; i < size; i++) {
            const slot = slots[i];
            if (!slot || slot.pending.size > 0) continue;
            if (slot.warmed) return;
            if (spare < 0) spare = i;
        }
        if (spare < 0) return;
        postWarm(slots[spare]!);
    };
    const armOverflowTimer = () => {
        if (overflowTimer || overflowDelayMs <= 0 || normalQueue.length === 0) return;
        const closedIdx = slots.findIndex((s, i) => i > 0 && s === null);
        if (closedIdx < 0) return;
        overflowTimer = setTimeout(() => {
            overflowTimer = null;
            drain(true);
        }, overflowDelayMs);
        (overflowTimer as { unref?(): void }).unref?.();
    };
    const pickSlotForNormal = (allowOverflowOpen: boolean): number => {
        // Keep at most one in-flight request per worker so live ('normal') requests in normalQueue always preempt
        // low-priority work and never sit hidden in a worker's internal message queue.
        // Prefer an already-warmed idle slot over a warming slot, then an idle/cold slot 0, then an open idle
        // overflow slot, then opening a closed overflow slot when allowed (or when slot 0 runs background 'low' work).
        for (let i = 0; i < size; i++) {
            const s = slots[i];
            if (s && s.pending.size === 0 && s.warmed && !s.warming) return i;
        }
        if (slots[0] === null || slots[0].pending.size === 0) return 0;
        for (let i = 1; i < size; i++) if (slots[i] && slots[i]!.pending.size === 0) return i;
        const lowOnPrimary = size > 1 && slotHasPriority(slots[0], 'low');
        if (allowOverflowOpen || lowOnPrimary) {
            for (let i = 1; i < size; i++) if (slots[i] === null) return i;
        }
        return -1;
    };
    const pickSlotForLow = (): number => {
        if (normalInFlight() > 0) return -1;
        if (slots[0] === null || slots[0].pending.size === 0) return 0;
        return -1;
    };
    const drain = (allowOverflowOpen: boolean) => {
        while (normalQueue.length > 0) {
            const idx = pickSlotForNormal(allowOverflowOpen);
            if (idx < 0) {
                armOverflowTimer();
                return;
            }
            const req = normalQueue.shift()!;
            const slot = slots[idx] ?? open(idx);
            sendToSlot(idx, slot, req);
            // Open at most one overflow worker per timer firing; re-arm if more closed slots remain.
            allowOverflowOpen = overflowDelayMs === 0;
        }
        clearOverflowTimer();
        while (lowQueue.length > 0) {
            const idx = pickSlotForLow();
            if (idx < 0) return;
            const req = lowQueue.shift()!;
            const slot = slots[idx] ?? open(idx);
            sendToSlot(idx, slot, req);
        }
    };
    const open = (i: number): Slot => {
        const slot: Slot = { w: make(), fail: reason => fail(reason), pending: new Map(), sentAreas: false, served: 0, idleTimer: null, warmed: false, warming: false };
        const fail = (reason: string) => {
            if (slots[i] !== slot) return;
            clearIdle(slot);
            slots[i] = null;
            for (const p of slot.pending.values()) p.resolve({ error: reason });
            slot.pending.clear();
            void slot.w.terminate();
            reclaimAfterTerminate();
            if (normalQueue.length > 0 || lowQueue.length > 0) drain(overflowDelayMs === 0);
        };
        slot.w.onmessage = (e: MessageEvent<WorkerReply>) => {
            if (e.data.kind === 'warmed') {
                slot.warming = false;
                if (normalQueue.length > 0 || lowQueue.length > 0) drain(overflowDelayMs === 0);
                return;
            }
            slot.warming = false;
            const p = e.data.id !== undefined ? slot.pending.get(e.data.id) : undefined;
            if (!p) return;
            slot.pending.delete(e.data.id!);
            slot.served++;
            if (e.data.sqliteBusyErrors && e.data.sqliteBusyErrors > 0) opts.onBusyErrors?.(e.data.sqliteBusyErrors);
            if (e.data.error) p.resolve({ error: e.data.error });
            else if ('result' in e.data) p.resolve({ result: e.data.result });
            else p.resolve({ plan: e.data.plan ?? null, ...(e.data.reason ? { reason: e.data.reason } : {}), ...(e.data.truncated ? { truncated: true } : {}), ...(e.data.timing ? { timing: { ...e.data.timing, ...(p.queueMs !== undefined ? { queueMs: p.queueMs } : {}) } } : {}) });
            if (normalQueue.length > 0 || lowQueue.length > 0) {
                drain(overflowDelayMs === 0);
                if (slot.pending.size > 0) return;
            }
            if (
                slot.pending.size === 0
                && recycleRssBytes > 0
                && slot.served >= recycleMinRequests
                && now() - lastRecycleAt >= recycleCooldownMs
                && readRss() > recycleRssBytes
            ) {
                lastRecycleAt = now();
                recycles++;
                closeSlot(i, slot, true);
                return;
            }
            scheduleIdle(i, slot);
        };
        slot.w.onerror = (e: ErrorEvent) => fail(`route worker failed: ${e.message}`);
        slot.w.onmessageerror = () => fail('route worker message unreadable');
        // Slot 0 of a warm pool builds its world now, not at the first live plan (route-worker.ts warmWorld).
        if (i === 0 && warmWorkers > 0) postWarm(slot);
        return slots[i] = slot;
    };
    const dispatch = (msg: object, attachAreas: boolean, priority: PlanPriority = 'normal'): Promise<PoolReply> => {
        return new Promise(resolve => {
            const req: QueuedRequest = { msg, attachAreas, priority, queuedAt: performance.now(), resolve };
            if (priority === 'low') {
                const idx = pickSlotForLow();
                if (idx >= 0) {
                    sendToSlot(idx, slots[idx] ?? open(idx), req);
                    return;
                }
                lowQueue.push(req);
                return;
            }
            const idx = pickSlotForNormal(overflowDelayMs === 0);
            if (idx >= 0) {
                sendToSlot(idx, slots[idx] ?? open(idx), req);
                return;
            }
            normalQueue.push(req);
            armOverflowTimer();
        });
    };
    return {
        plan(req: ServicePlan): Promise<PoolReply> {
            const priority: PlanPriority = req.priority === 'low' ? 'low' : 'normal';
            const { priority: _priority, ...workerMsg } = req;
            return dispatch(workerMsg, true, priority);
        },
        query(req: ServiceQuery): Promise<{ result?: unknown; error?: string }> {
            return dispatch(req, false, 'normal');
        },
        // Runs a query on an already-open idle (and non-warming) slot (or opens slot 0 when cold if `openIfCold` is
        // true and slot 0 is not immediately warming) without queuing behind busy or warming slots. Returns null when
        // every open slot is busy or warming so the caller routes immediately to queryPool.
        tryIdleQuery(req: ServiceQuery, openIfCold = false): Promise<{ result?: unknown; error?: string }> | null {
            if (normalQueue.length > 0) return null;
            for (let i = 0; i < size; i++) {
                const slot = slots[i];
                if (slot && slot.pending.size === 0 && !slot.warming) {
                    return new Promise(resolve => { sendToSlot(i, slot, { msg: req, attachAreas: false, priority: 'normal', resolve }); });
                }
            }
            if (openIfCold && slots[0] === null) {
                const slot = open(0);
                if (slot.warming) return null;
                return new Promise(resolve => { sendToSlot(0, slot, { msg: req, attachAreas: false, priority: 'normal', resolve }); });
            }
            return null;
        },
        warm: () => {
            for (let i = 0; i < warmWorkers; i++) if (!slots[i]) open(i);
        },
        inFlight: () => slots.reduce((n, s) => n + (s?.pending.size ?? 0), 0) + normalQueue.length + lowQueue.length,
        liveInFlight: () => normalInFlight(),
        queueDepth: () => normalQueue.length + lowQueue.length,
        liveQueueDepth: () => normalQueue.length,
        lowQueueDepth: () => lowQueue.length,
        activeWorkers: () => slots.reduce((n, s) => n + (s ? 1 : 0), 0),
        recycleCount: () => recycles,
        stop: () => {
            stopping = true;
            clearOverflowTimer();
            while (normalQueue.length > 0) normalQueue.shift()!.resolve({ error: 'route service stopped' });
            while (lowQueue.length > 0) lowQueue.shift()!.resolve({ error: 'route service stopped' });
            for (let i = 0; i < slots.length; i++) if (slots[i]) closeSlot(i, slots[i]!);
        },
    };
}

// Bun.serve (1.4.5, Windows) closes a connection that receives no byte for 30 s, with idleTimeout 0 or 255, and a
// cold plan can search for longer. The client then saw ECONNRESET and planned again with its own route worker (about
// 700 MB more and the whole search again: 112 s for one prewarm walk). The answer starts at once, and a space goes out
// every HEARTBEAT_MS until the plan is there. JSON.parse skips the leading spaces.
export const HEARTBEAT_MS = 10_000;
export function planResponse(plan: Promise<unknown>, heartbeatMs = HEARTBEAT_MS): Response {
    const space = new Uint8Array([0x20]);
    return new Response(new ReadableStream<Uint8Array>({
        async start(c) {
            const beat = setInterval(() => { try { c.enqueue(space); } catch { /* the client left */ } }, heartbeatMs);
            let text: string;
            try { text = JSON.stringify(await plan); } catch (error) { text = JSON.stringify({ error: String(error) }); } finally { clearInterval(beat); }
            try { c.enqueue(new TextEncoder().encode(text)); c.close(); } catch { /* the client left */ }
        },
    }), { headers: { 'content-type': 'application/json' } });
}

// A web page can send a form to a port of this PC, or point its own name at 127.0.0.1. The browser then sends the page's
// Origin, or a Host that is not this service. The clients of the service are programs, and they send neither.
export function foreignCaller(req: Request, port: number): boolean {
    return req.headers.has('origin') || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.get('host') ?? '');
}

// Only the fields of a plan go to a worker: a body with `kind: 'warm'` makes it build its world and answer no plan.
const planOf = ({ from, to, acct, stock, budgetMs }: ServicePlan): ServicePlan =>
    ({ from, to, acct, ...(stock === undefined ? {} : { stock }), ...(budgetMs === undefined ? {} : { budgetMs }) });

export const DEFAULT_QUERY_WORKERS = 1;
export const DEFAULT_QUERY_OVERFLOW_DELAY_MS = 500;
export const QUERY_WORKER_IDLE_MS = 30_000;

export function serveRoutes(opts: {
    workers?: number;
    warmWorkers?: number;
    queryWorkers?: number;
    idleMs?: number;
    overflowIdleMs?: number;
    overflowDelayMs?: number;
    primaryIdleMs?: number;
    queryIdleMs?: number;
    recycleRssBytes?: number;
    recycleMinRequests?: number;
    recycleCooldownMs?: number;
    rssBytes?: () => number;
    now?: () => number;
    file?: string;
    onStop?: () => void;
    makeWorker?: () => Worker;
    // Keep trip plans in the service (plan-cache.ts); on by default with real workers.
    planCache?: boolean;
    // Keep pure single-plane /query answers in an in-memory LRU cache; on by default with real workers.
    queryCache?: boolean;
    slowPlanMs?: number;
    // Where a slow live plan also writes its whole request, to replay it on practice (default with real workers:
    // SLOW_PLAN_DIR). The last SLOW_PLAN_KEEP requests are kept.
    slowDir?: string;
    // Where the plan cache is saved and loaded (default with real workers: PLAN_CACHE_FILE), and under what key
    // (default: planCacheFileKey).
    planCacheFile?: string;
    planCacheKey?: string;
    // Why the service holds on past its idle time, or null to stop (default with real workers: liveIronmanJob of swarm.json).
    holdIdle?: () => string | null;
    // Starts the service of the new route code or data on a hand-over (default with real workers: launchService).
    launchNext?: () => void;
    // The current route revision (default: routeServiceRev, refreshed), and the longest drain (default DRAIN_MAX_MS).
    currentRev?: () => string;
    drainMs?: number;
} = {}) {
    const workers = opts.workers ?? DEFAULT_WORKERS, idleMs = opts.idleMs ?? DEFAULT_IDLE_MS, file = opts.file ?? SERVICE_FILE;
    const slowPlanMs = opts.slowPlanMs ?? SLOW_LIVE_PLAN_MS;
    const slowDir = opts.slowDir ?? (opts.makeWorker ? undefined : SLOW_PLAN_DIR);
    let slowWritten = 0;
    const keepSlow = (row: object, body: ServicePlan) => {
        if (!slowDir) return;
        try {
            mkdirSync(slowDir, { recursive: true });
            writeFileSync(join(slowDir, `slow-${slowWritten++ % SLOW_PLAN_KEEP}.json`), JSON.stringify({ ...row, request: body }));
        } catch { /* a full disk loses only the copy */ }
    };
    const warmWorkers = opts.warmWorkers ?? (opts.makeWorker ? 0 : Math.min(workers, DEFAULT_WORKERS));
    const queryWorkers = opts.queryWorkers ?? Math.min(DEFAULT_QUERY_WORKERS, Math.max(1, workers));
    const sharedAreas = opts.makeWorker ? undefined : () => {
        const labels = cachedMapAreas(repoRoot);
        return labels ? shareLabels(labels) : null;
    };
    let workerSqliteBusyErrors = 0;
    const onBusyErrors = (count: number) => { workerSqliteBusyErrors += count; };
    const defaultRecycleMinRequests = opts.recycleMinRequests ?? (opts.makeWorker ? 0 : DEFAULT_RECYCLE_MIN_REQUESTS);
    const defaultRecycleCooldownMs = opts.recycleCooldownMs ?? (opts.makeWorker ? 0 : DEFAULT_RECYCLE_COOLDOWN_MS);
    // Keep cachedMapAreas warm across worker recycles so new workers attach shared labels instead of rebuilding them.
    const pool = workerPool(workers, opts.makeWorker, {
        warmWorkers,
        overflowIdleMs: opts.overflowIdleMs,
        overflowDelayMs: opts.overflowDelayMs ?? (opts.makeWorker ? 0 : DEFAULT_OVERFLOW_DELAY_MS),
        primaryIdleMs: opts.primaryIdleMs ?? (opts.makeWorker ? 0 : PRIMARY_WORKER_IDLE_MS),
        recycleRssBytes: opts.recycleRssBytes ?? (opts.makeWorker ? 0 : DEFAULT_RECYCLE_RSS_BYTES),
        recycleMinRequests: defaultRecycleMinRequests,
        recycleCooldownMs: defaultRecycleCooldownMs,
        rssBytes: opts.rssBytes,
        now: opts.now,
        sharedAreas,
        onBusyErrors,
    });
    if (warmWorkers > 0) pool.warm();
    // Isolated query pool for single-plane /query requests when all /plan workers are busy, so fast queries never
    // head-of-line block behind slow multi-plane /plan searches. In steady state when a /plan worker is idle, /query
    // reuses it directly so the service holds one WASM instance instead of two; queryPool closes after queryIdleMs.
    const defaultQueryIdleMs = opts.makeWorker
        ? 0
        : Math.min(opts.overflowIdleMs ?? QUERY_WORKER_IDLE_MS, opts.primaryIdleMs ?? QUERY_WORKER_IDLE_MS);
    const queryPool = workerPool(queryWorkers, opts.makeWorker, {
        overflowIdleMs: opts.overflowIdleMs,
        overflowDelayMs: opts.makeWorker ? 0 : DEFAULT_QUERY_OVERFLOW_DELAY_MS,
        primaryIdleMs: opts.queryIdleMs ?? defaultQueryIdleMs,
        recycleRssBytes: opts.recycleRssBytes ?? (opts.makeWorker ? 0 : DEFAULT_RECYCLE_RSS_BYTES),
        recycleMinRequests: defaultRecycleMinRequests,
        recycleCooldownMs: defaultRecycleCooldownMs,
        rssBytes: opts.rssBytes,
        now: opts.now,
        onBusyErrors,
    });
    let last = Date.now(), served = 0, planCount = 0, queryCount = 0, queryCacheHits = 0;
    let planCacheLoaded = 0;
    const plans = (opts.planCache ?? !opts.makeWorker) ? createPlanCache() : null;
    const QUERY_CACHE_LIMIT = 2048;
    const queryCache = (opts.queryCache ?? !opts.makeWorker) ? new Map<string, string>() : null;
    // A client's two-second deadline does not stop the worker. Share that search with an
    // identical retry, but never let a queued prewarm hold up a foreground request.
    const searching = new Map<string, Promise<PoolReply>>();
    let planJoins = 0;
    let lastLoggedServed = 0, lastLoggedRecycles = 0;
    const planLatencies: number[] = [];
    const queryLatencies: number[] = [];
    const metrics = () => ({
        inFlight: pool.inFlight() + queryPool.inFlight(),
        liveInFlight: pool.liveInFlight() + queryPool.inFlight(),
        planInFlight: pool.inFlight(),
        queryInFlight: queryPool.inFlight(),
        queueDepth: pool.queueDepth() + queryPool.queueDepth(),
        liveQueueDepth: pool.liveQueueDepth() + queryPool.queueDepth(),
        lowQueueDepth: pool.lowQueueDepth(),
        activeWorkers: pool.activeWorkers() + queryPool.activeWorkers(),
        served,
        workerRecycles: pool.recycleCount() + queryPool.recycleCount(),
        planCount,
        planCacheHits: plans?.hits() ?? 0,
        planCacheNearHits: plans?.nearHits() ?? 0,
        planCacheLoaded,
        planJoins,
        queryCount,
        queryCacheHits,
        planLatencyMs: latencyStats(planLatencies),
        queryLatencyMs: latencyStats(queryLatencies),
        sqliteBusyErrors: workerSqliteBusyErrors + legCacheStats().busyErrors,
        rssMb: Math.round((opts.rssBytes ?? defaultRssBytes)() / (1024 * 1024)),
    });
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        idleTimeout: 0,
        async fetch(req, server) {
            if (foreignCaller(req, server.port!)) return new Response('only programs of this PC can ask', { status: 403 });
            const url = new URL(req.url);
            if (req.method === 'GET' && url.pathname === '/health') {
                return Response.json({
                    ...info,
                    ...metrics(),
                });
            }
            if (req.method === 'POST' && url.pathname === '/plan') {
                let body: ServicePlan;
                try { body = await req.json() as ServicePlan; } catch { return new Response('bad request', { status: 400 }); }
                if (!body?.from || !body?.to || !body?.acct) return new Response('bad request', { status: 400 });
                const priority: PlanPriority = body.priority === 'low' || url.searchParams.get('priority') === 'low' ? 'low' : 'normal';
                body = planOf(body);
                last = Date.now();
                const startedAt = performance.now();
                let kept: ReturnType<NonNullable<typeof plans>['get']>;
                try { kept = plans?.get(body); } catch { kept = undefined; }
                if (kept) {
                    served++;
                    planCount++;
                    return Response.json({ ...kept, timing: { cached: true } });
                }
                const identity = routeRequestKey(body);
                const key = (p: PlanPriority) => p + identity;
                const pendingKey = key(priority);
                const pending = searching.get(pendingKey) ?? (priority === 'low' ? searching.get(key('normal')) : undefined);
                if (pending) {
                    planJoins++;
                    return planResponse(pending.then(out => ({ ...out, timing: { ...out.timing, joined: true } })));
                }
                // A live plan this slow logs where its time went and what the pool held when it came: live plans in
                // flight before it, and the open workers.
                const liveAhead = pool.liveInFlight(), workersOpen = pool.activeWorkers();
                const search = pool.plan({ ...body, priority }).then(out => {
                    const ms = Math.round(performance.now() - startedAt);
                    recordLatency(planLatencies, ms);
                    if (priority === 'normal' && ms >= slowPlanMs) {
                        const row = { pid: process.pid, from: body.from, to: body.to, ms, budgetMs: body.budgetMs, liveAhead, workersOpen, lowQueued: pool.lowQueueDepth(), ...out.timing, ...(out.reason ? { reason: out.reason } : {}), ...(out.truncated ? { truncated: true } : {}) };
                        console.log(`ROUTE_PLAN_SLOW ${JSON.stringify(row)}`);
                        keepSlow({ at: new Date().toISOString(), ...row }, body);
                    }
                    last = Date.now();
                    served++;
                    planCount++;
                    if (plans && !out.error && 'plan' in out) {
                        try { plans.put(body, { plan: (out.plan ?? null) as TripPlan | null, ...(out.reason === 'no_route' || out.reason === 'budget' ? { reason: out.reason } : {}), ...(out.truncated ? { truncated: true } : {}) }); } catch { /* a key that does not build keeps no plan */ }
                    }
                    return out;
                }).finally(() => searching.delete(pendingKey));
                if (plans) searching.set(pendingKey, search);
                return planResponse(search);
            }
            if (req.method === 'POST' && url.pathname === '/query') {
                const rawText = await req.text();
                if (queryCache) {
                    const cached = queryCache.get(rawText);
                    if (cached !== undefined) {
                        queryCache.delete(rawText);
                        queryCache.set(rawText, cached);
                        last = Date.now();
                        served++;
                        queryCount++;
                        queryCacheHits++;
                        return new Response(cached, { headers: { 'content-type': 'application/json' } });
                    }
                }
                let body: ServiceQuery;
                try { body = JSON.parse(rawText) as ServiceQuery; } catch { return new Response('bad request', { status: 400 }); }
                if (!body?.kind || !QUERY_KINDS.has(body.kind)) return new Response('bad request', { status: 400 });
                last = Date.now();
                const startedAt = performance.now();
                // Prefer an idle plan worker (or cold slot 0 when queryPool is also cold) to avoid committing a second
                // ~190 MB WASM worker; when plan workers are busy, dispatch immediately to isolated queryPool.
                const reused = pool.tryIdleQuery(body, queryPool.activeWorkers() === 0);
                const out = await (reused ?? queryPool.query(body));
                recordLatency(queryLatencies, performance.now() - startedAt);
                last = Date.now();
                served++;
                queryCount++;
                const serialized = JSON.stringify(out);
                if (queryCache && out && !out.error && 'result' in out) {
                    if (queryCache.size >= QUERY_CACHE_LIMIT) queryCache.delete(queryCache.keys().next().value!);
                    queryCache.set(rawText, serialized);
                }
                return new Response(serialized, { headers: { 'content-type': 'application/json' } });
            }
            return new Response('not found', { status: 404 });
        },
    });
    const info: ServiceInfo = { pid: process.pid, port: server.port!, rev: routeServiceRev(), dataKey: pathfindingDataKey(), workers, started: Date.now() };
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(info));
    renameRetry(tmp, file);
    // The record is there: the next launcher finds this service, so the launch lock is released.
    try { unlinkSync(`${file}.lock`); } catch { /* none */ }
    console.log(`ROUTE_SERVICE_START ${JSON.stringify(info)}`);
    const cacheFile = opts.planCacheFile ?? (opts.makeWorker ? undefined : PLAN_CACHE_FILE);
    const cacheKey = plans && cacheFile ? opts.planCacheKey ?? planCacheFileKey(info.dataKey) : '';
    if (plans && cacheFile) {
        planCacheLoaded = loadPlanCache(plans, cacheFile, cacheKey);
        console.log(`ROUTE_PLAN_CACHE_LOAD ${JSON.stringify({ pid: process.pid, loaded: planCacheLoaded })}`);
    }
    let savedChanges = plans?.changes() ?? 0;
    const save = () => {
        if (!plans || !cacheFile || plans.changes() === savedChanges) return;
        if (savePlanCache(plans, cacheFile, cacheKey)) savedChanges = plans.changes();
    };
    const holdIdle = opts.holdIdle ?? (opts.makeWorker ? () => null : swarmLiveJob);
    let held: string | null = null;
    let stopped = false, draining: ReturnType<typeof setInterval> | undefined;
    const stop = (why: string) => {
        if (stopped) return;
        stopped = true;
        console.log(`ROUTE_SERVICE_STOP ${JSON.stringify({ pid: process.pid, why, ...metrics() })}`);
        clearInterval(timer);
        clearInterval(draining);
        // A service whose code or data changed, or that another service took over from, leaves the file to the newer one.
        if (why === 'idle' || why === 'signal') save();
        pool.stop();
        queryPool.stop();
        if (!opts.makeWorker) restoreBuiltAreas(undefined);
        server.stop(true);
        // Only this service's own record is removed: a newer service may have written the file.
        if (readServiceInfo(file)?.pid === process.pid) try { unlinkSync(file); } catch { /* gone */ }
        opts.onStop?.();
    };
    // A hand-over: the new service takes new requests (clients read its record), and this one stops once its requests
    // in flight are answered, or after drainMs. Stopping at once dropped them.
    const launchNext = opts.launchNext ?? (opts.makeWorker ? () => {} : () => launchService());
    const drainMs = opts.drainMs ?? DRAIN_MAX_MS;
    const drain = (why: string, launch: boolean) => {
        if (draining || stopped) return;
        clearInterval(timer);
        const inFlight = () => pool.inFlight() + queryPool.inFlight();
        console.log(`ROUTE_SERVICE_DRAIN ${JSON.stringify({ pid: process.pid, why, inFlight: inFlight(), launch })}`);
        if (launch) try { launchNext(); } catch (e) { console.log(`ROUTE_SERVICE_DRAIN_LAUNCH_FAIL ${JSON.stringify({ pid: process.pid, error: String(e) })}`); }
        const end = Date.now() + drainMs;
        draining = setInterval(() => { if (inFlight() === 0 || Date.now() >= end) stop(why); }, DRAIN_POLL_MS);
    };
    const currentRev = opts.currentRev ?? (() => { clearCheckoutRevMemo(); return routeServiceRev(undefined, { refresh: true }); });
    const timer = setInterval(() => {
        if (readServiceInfo(file)?.pid !== process.pid) return drain('another service owns the record', false);
        if (pool.inFlight() === 0 && queryPool.inFlight() === 0 && Date.now() - last > idleMs) {
            const why = holdIdle();
            if (!why) return stop('idle');
            if (why !== held) console.log(`ROUTE_SERVICE_IDLE_HOLD ${JSON.stringify({ pid: process.pid, liveJob: why })}`);
            held = why;
        } else held = null;
        const snap = metrics();
        if (snap.served > lastLoggedServed || snap.workerRecycles > lastLoggedRecycles) {
            lastLoggedServed = snap.served;
            lastLoggedRecycles = snap.workerRecycles;
            console.log(`ROUTE_SERVICE_STATS ${JSON.stringify({ pid: process.pid, ...snap })}`);
        }
        if (currentRev() !== info.rev) return drain('route worker compatibility revision changed', true);
        if (pathfindingDataKey() !== info.dataKey) return drain('pathfinding data changed', true);
        // A kill or a power cut skips stop(): each poll after a change saves the cache.
        save();
    }, Math.min(REV_POLL_MS, idleMs));
    return { info, stop, pool, queryPool };
}

if (import.meta.main) {
    const args = process.argv.slice(2), arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : undefined; };
    if (args.includes('--launch')) {
        // One service for each checkout: a live one of this commit and route data that answers is kept. A record of a
        // killed service whose pid another process has now does not answer.
        const found = usableService(readServiceInfo(), routeServiceRev(), pathfindingDataKey());
        const answers = found ? await fetch(`http://127.0.0.1:${found.port}/health`, { signal: AbortSignal.timeout(2_000) }).then(r => r.ok, () => false) : false;
        if (!answers && claimLaunch()) launchDetached();
        process.exit(0);
    }
    // A service started from the watchdog task tree starts below normal (watchdog-install.ts): normal memory and I/O
    // priority, then CPU above normal.
    ensureLiveProcessPriority();
    if (process.platform === 'win32') {
        const cpu = raiseCpuPriority(ROUTE_SERVICE_CPU_PRIORITY);
        if (cpu.raised) console.log(`ROUTE_SERVICE_PRIORITY ${JSON.stringify(cpu)}`);
    }
    const recycleMb = arg('--recycle-rss-mb');
    const s = serveRoutes({
        workers: arg('--workers'),
        idleMs: arg('--idle-ms'),
        overflowIdleMs: arg('--overflow-idle-ms'),
        overflowDelayMs: arg('--overflow-delay-ms'),
        primaryIdleMs: arg('--primary-idle-ms'),
        recycleRssBytes: recycleMb !== undefined ? recycleMb * 1024 * 1024 : undefined,
        onStop: () => process.exit(0),
    });
    const end = () => s.stop('signal');
    process.on('SIGINT', end);
    process.on('SIGTERM', end);
}
