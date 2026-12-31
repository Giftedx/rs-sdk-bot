// The bot side of route-worker.ts: one worker per process, shared by every bot in it (host mode included).
// Requests queue in the worker, so two bots planning at once wait their turn without blocking either game loop.
import type { BankStock, TripPlan } from './trip';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Account, Tile } from './world-types';
import { routeRequestKey } from './route-request-key';
import {
    WORKER_IDLE_MS, discoverRouteService, isHostedPool, isServiceUnavailableError, isTimeoutError,
    markRouteServiceFailed, setRouteWarming, noteHostedPoolNoLocalWasm, offThreadRouteWanted, onRouteWorkDone, pendingLocalRouteWork,
    pendingRemoteRouteWork, postToRouteWorker, queryRouteOffThread, queryRouteService, retryUnavailableInHostedPool,
    serviceWanted, trackRemoteRouteWork,
} from './route-query';
import type { ServiceInfo } from './route-service-client';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';

export { WORKER_IDLE_MS, offThreadRouteWanted, onRouteWorkDone, queryRouteOffThread, queryRouteService, serviceWanted };

export const DEFAULT_PLAN_BUDGET_MS = 45_000;
export const PLAN_TIMEOUT_OVERHEAD_MS = 10_000;
export const MAX_PLAN_TIMEOUT_MS = 120_000;

export function planClientTimeoutMs(budgetMs?: number): number {
    const base = budgetMs !== undefined && Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : DEFAULT_PLAN_BUDGET_MS;
    return Math.min(MAX_PLAN_TIMEOUT_MS, Math.round(base) + PLAN_TIMEOUT_OVERHEAD_MS);
}

// The searches in flight that started under `youngerThanMs` ago. A lockstep bot holds its tick for these only: a
// search past the bound is hung and holds no tick, so one hung search costs a case one bound and not one bound for
// each later tick.
export const pendingRouteWork = (youngerThanMs = Infinity): number =>
    pendingLocalRouteWork(youngerThanMs) + pendingRemoteRouteWork(youngerThanMs);

export type PlanTripStatus = 'ok' | 'no_route' | 'budget' | 'unavailable' | 'timeout';
// Where the plan's time went (route-service.ts PlanTiming): the pool queue, the worker's world build, the search, or
// the service's plan cache.
export type PlanTiming = import('./route-service').PlanTiming;
export type PlanTripOutcome =
    | { status: 'ok'; plan: TripPlan; timing?: PlanTiming }
    | { status: Exclude<PlanTripStatus, 'ok'>; plan: null; timing?: PlanTiming };

type ServicePlanOutcome =
    | { kind: 'ok'; plan: TripPlan | null; reason?: 'no_route' | 'budget'; timing?: PlanTiming }
    | { kind: 'timeout' }
    | { kind: 'unavailable' };

// The plan from the service, or timeout/unavailable status. A hard wall-clock client timeout ensures 10 s heartbeat
// spaces cannot keep a wedged /plan stream alive forever.
async function planByService(
    info: ServiceInfo,
    body: object,
    signal: AbortSignal | undefined,
    timeoutMs: number,
): Promise<ServicePlanOutcome> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const fetchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let out: { plan?: TripPlan | null; reason?: 'no_route' | 'budget'; error?: string; timing?: PlanTiming };
    let httpStatus: number | undefined;
    try {
        const res = await fetch(`http://127.0.0.1:${info.port}/plan`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: fetchSignal,
        });
        if (!res.ok) {
            httpStatus = res.status;
            throw Object.assign(Error(`HTTP ${res.status}`), { status: res.status });
        }
        out = await res.json() as typeof out;
    } catch (error) {
        if (signal?.aborted) throw signal.reason;
        const timedOut = isTimeoutError(error, timeout);
        console.log(`ROUTE_SERVICE_SKIP ${JSON.stringify({ port: info.port, timedOut, timeoutMs, error: String((error as Error)?.message ?? error) })}`);
        if (timedOut) return { kind: 'timeout' };
        if (isServiceUnavailableError(error, httpStatus)) markRouteServiceFailed(info);
        return { kind: 'unavailable' };
    }
    if (out.error) throw Error(`route worker: ${out.error}`);
    return { kind: 'ok', plan: out.plan ?? null, ...(out.reason ? { reason: out.reason } : {}), ...(out.timing ? { timing: out.timing } : {}) };
}

// A live Ironman trip waits at least five 400 ms ticks for its plan. A long walk waits longer, up to the search budget:
// the fallback walks on foot from bank to bank. Live IronKilt plan-50 timed out at 2 s on 3297,3289 -> 2616,3333 (681
// tiles), walked 610 ticks on foot, and the service finished that plan in 11,354 ms (route-service ROUTE_PLAN_SLOW:
// 36 of 55 slow plans in 15 s or less, median 11,354 ms). The wait is at most a fifth of the shortest run on foot
// (2 tiles a tick): 40 ms a tile. The service keeps its full search budget either way, and a plan it finishes after the
// wait goes into its cache.
export const LIVE_PLAN_WAIT_MS = 2_000;
export const LIVE_PLAN_WAIT_MS_PER_TILE = 40;
export const DEFAULT_LIVE_PLAN_BUDGET_MS = 15_000;

// A live plan whose wait ends while no service holds it (a restart: the old service stopped or lost the request, and
// the new one starts) waits up to this long more for the new service and its plan.
// A failed live walk costs a relog and a rerun: IronKilt Regicide failed with "route-service timeout (2002 ms)" while
// the route service restarted after a merge. A service starts in about 2 to 5 s (route-query.ts SERVICE_START_WAIT_MS).
export const ROUTE_RESTART_WAIT_MS = 15_000;

export function routeRestartWaitMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
    const v = env.ROUTE_RESTART_WAIT_MS;
    const n = v === undefined || v === '' ? ROUTE_RESTART_WAIT_MS : Number(v);
    return Number.isSafeInteger(n) && n >= 0 && n <= 60_000 ? n : ROUTE_RESTART_WAIT_MS;
}

// Whether a plan request waits for a service: a lookup, a launch, or a retry after a lost one.
type ServiceWatch = { waiting: boolean };
export function livePlanWaitMs(from: Tile, to: Tile, budgetMs = DEFAULT_LIVE_PLAN_BUDGET_MS): number {
    const tiles = Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z));
    return Math.max(LIVE_PLAN_WAIT_MS, Math.min(budgetMs, tiles * LIVE_PLAN_WAIT_MS_PER_TILE));
}
export interface ColdTrip {
    key: string;
    gatherAlternatives?: boolean;
    gatherMiss?: { item: number; origin: Tile; source: Tile };
    preferOtherSource?: boolean;
    prepare: () => Promise<PlanTripStatus>;
    take?: (from: Tile, to: Tile, acct: Account, stock?: BankStock) => TripPlan | undefined;
}
// Hand a completed search directly to the retry. A service worker can recycle or decline
// to cache its answer. Match supplies and safety inputs, independent of map key
// order. Only visible objects required by the selected transport legs affect
// their admission. Other scenery can change after a new login.
export function preparedLeg(from: Tile, to: Tile, acct: Account, stock: BankStock | undefined, plan: TripPlan): ColdTrip['take'] {
    const witnesses = [...plan.legs, ...(plan.bank?.then ?? [])].flatMap(l =>
        l.kind === 'transport' && l.requires?.visibleLoc ? [l.requires.visibleLoc] : []);
    const key = (from: Tile, to: Tile, actor: Account, stock?: BankStock) => {
        const { visibleLocs, ...acct } = actor;
        const visible = witnesses.map(w => !!visibleLocs?.some(l => l.id === w.id && l.x === w.x && l.z === w.z && l.level === w.level));
        return routeRequestKey({from,to,acct,stock,visible});
    };
    const request = key(from,to,acct,stock);
    let used = false;
    return (a,b,c,d) => {
        if (used || key(a,b,c,d) !== request) return undefined;
        used = true;
        return plan;
    };
}
// Record only a required trip that actually failed. Optional comparisons and successful surface walks
// must not cause a logout. The caller owns settlement and may prepare this exact query only offline.
export const coldTripScope = new AsyncLocalStorage<{ trip?: ColdTrip; prepared?: ColdTrip; unsafe?: boolean }>();
// Only after settlement. Bank comparisons can exhaust the search without
// returning a leg. Give a carried-only itinerary its own bounded search.
export async function prepareOfflineLeg(stock: BankStock | undefined, search: (stock?: BankStock) => Promise<PlanTripOutcome>) {
    const first = await search(stock);
    if (!stock || first.status !== 'budget') return first;
    return search(undefined);
}

export function rememberColdTrip(from: Tile, to: Tile, acct: Account, stock?: BankStock): void {
    const scope = coldTripScope.getStore();
    if (!scope || !serviceWanted()) return;
    const args = structuredClone({from,to,acct,stock});
    const trip: ColdTrip = {
        key: [from.x,from.z,from.level,to.x,to.z,to.level].join(','),
        // A background request can queue behind foreground work. Allow queue time only
        // after settlement, keeping the search budget and the online deadline unchanged.
        prepare: async () => {
            const result = await prepareOfflineLeg(args.stock, async inventory => {
                const start = performance.now();
                const out = await planTripOffThreadOutcome(args.from, args.to, args.acct, inventory,
                    DEFAULT_PLAN_BUDGET_MS, 0, { priority: 'low', timeoutMs: MAX_PLAN_TIMEOUT_MS });
                console.log('PLAN_ROW_OFFLINE_SEARCH ' + JSON.stringify({ key: trip.key, bank: !!inventory,
                    status: out.status, elapsedMs: Math.round(performance.now() - start), ...out.timing }));
                return out;
            });
            if (result.status === 'ok') trip.take = preparedLeg(args.from, args.to, args.acct, args.stock, result.plan);
            return result.status;
        },
    };
    scope.trip = trip;
}
// liveWaitMs: how long a live plan waits for its answer (default livePlanWaitMs). A walk with no ground path to fall
// back on waits for the search itself (walk/goto.ts WALK_PLAN_WAIT_NO_GROUND).
type PlanOptions = { timeoutMs?: number; priority?: 'normal' | 'low'; recordTimeout?: boolean; liveWaitMs?: number };

export async function planTripOffThreadOutcome(
    from: Tile,
    to: Tile,
    acct: Account,
    stock?: BankStock,
    budgetMs?: number,
    tol = 0,
    opts: PlanOptions = {},
): Promise<PlanTripOutcome> {
    const signal = executionContext.getStore()?.signal;
    if (signal?.aborted) throw signal.reason;
    const maxTol = Math.max(0, tol);
    if (from.level === to.level && Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) <= maxTol) {
        return { status: 'ok', plan: { cost: 0, legs: [] } };
    }
    if (process.env.IRONMAN_LIVE_STAGE !== '1' || opts.priority === 'low') {
        return requestPlan(from, to, acct, stock, budgetMs, opts, signal);
    }
    const retry = coldTripScope.getStore()?.prepared;
    if (retry?.take) {
        const start = performance.now();
        const prepared = retry.take(from, to, acct, stock);
        if (prepared) {
            console.log('PLAN_ROW_PREPARED ' + JSON.stringify({ key: retry.key, consumeMs: performance.now() - start }));
            return { status: 'ok', plan: prepared, timing: { cached: true } };
        }
    }
    const limit = new AbortController();
    const waitMs = opts.liveWaitMs ?? Math.min(livePlanWaitMs(from, to, budgetMs), opts.timeoutMs ?? Infinity);
    const bounded = signal ? AbortSignal.any([signal, limit.signal]) : limit.signal;
    const watch: ServiceWatch = { waiting: false };
    let timer: ReturnType<typeof setTimeout> | undefined, restart = false;
    const deadline = new Promise<PlanTripOutcome>(resolve => {
        const fail = () => {
            // stock: the prewarm plans the same search (tools/route-prewarm.ts slowWalks).
            console.log(`WALK_PLAN_SLOW ${JSON.stringify({ from, to, ms: waitMs, budgetMs, reason: 'live wait limit', stock: !!stock, ...(restart ? { restart } : {}) })}`);
            resolve({ status: 'timeout', plan: null });
            limit.abort();
        };
        timer = setTimeout(() => {
            const restartMs = routeRestartWaitMs();
            if (!watch.waiting || restartMs === 0) return fail();
            restart = true;
            console.log(`WALK_PLAN_RESTART_WAIT ${JSON.stringify({ from, to, waitedMs: waitMs, restartMs })}`);
            timer = setTimeout(fail, restartMs);
        }, waitMs);
    });
    try {
        const result = await Promise.race([requestPlan(from, to, acct, stock, budgetMs, opts, bounded, watch), deadline]);
        if (signal?.aborted) throw signal.reason;
        return result;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * ROUTE_PLAN_DELAY_MS holds each walk plan back this long before it asks for the plan, as a live route service with a
 * queue does (live plans wait up to 15 s; hosted CI plans take about 1 s). A route probe sets it to exercise the early
 * walk (walk/early-walk.ts). Low-priority plans (the prewarm) are not held back.
 */
export function planDelayMs(env: Record<string, string | undefined> = process.env): number {
    const v = env.ROUTE_PLAN_DELAY_MS;
    if (v === undefined || v === '') return 0;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 0 || n > 30_000) throw Error(`ROUTE_PLAN_DELAY_MS=${v}: expected 0..30000`);
    return n;
}

async function requestPlan(from: Tile, to: Tile, acct: Account, stock: BankStock | undefined,
    budgetMs: number | undefined, opts: PlanOptions, signal: AbortSignal | undefined, watch?: ServiceWatch): Promise<PlanTripOutcome> {
    const delay = opts.priority === 'low' ? 0 : planDelayMs();
    if (delay > 0) {
        await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, delay);
            signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
        });
    }
    // The search counts as pending route work from the service lookup on (a lookup can wait for a new service), until
    // the service answers or the plan goes to this process's own worker, which counts it from then.
    if (serviceWanted()) {
        const timeoutMs = opts.timeoutMs ?? planClientTimeoutMs(budgetMs);
        const body = opts.priority === 'low'
            ? { from, to, acct, stock, budgetMs, priority: 'low' as const }
            : { from, to, acct, stock, budgetMs };
        const outcome = await retryUnavailableInHostedPool('plan', () => trackRemoteRouteWork(async (): Promise<ServicePlanOutcome> => {
            if (watch) watch.waiting = true;
            const info = await discoverRouteService();
            if (signal?.aborted) throw signal.reason;
            if (!info) return { kind: 'unavailable' };
            if (watch) watch.waiting = false;
            const out = await planByService(info, body, signal, timeoutMs);
            // A lost connection (the service stopped) leaves the plan with no service until the next lookup.
            if (watch && out.kind === 'unavailable') watch.waiting = true;
            return out;
        }), signal);
        if (watch) watch.waiting = false;
        if (outcome.kind === 'ok') {
            const timing = outcome.timing ? { timing: outcome.timing } : {};
            return outcome.plan
                ? { status: 'ok', plan: outcome.plan, ...timing }
                : { status: outcome.reason === 'budget' ? 'budget' : 'no_route', plan: null, ...timing };
        }
        if (outcome.kind === 'timeout') return { status: 'timeout', plan: null };
        if (isHostedPool()) {
            noteHostedPoolNoLocalWasm('plan', 'plan fallback blocked in hosted pool');
            return { status: 'unavailable', plan: null };
        }
        return planLocallyOutcome(from, to, acct, stock, budgetMs, signal);
    }
    return planLocallyOutcome(from, to, acct, stock, budgetMs, signal);
}

export function planTripOffThread(
    from: Tile,
    to: Tile,
    acct: Account,
    stock?: BankStock,
    budgetMs?: number,
    tol = 0,
    opts: PlanOptions = {},
): Promise<TripPlan | null> {
    return planTripOffThreadOutcome(from, to, acct, stock, budgetMs, tol, opts).then(r => {
        if (opts.recordTimeout && r.status === 'timeout') rememberColdTrip(from, to, acct, stock);
        return r.plan;
    });
}

/** Towns and dungeon mouths of a long run. The altar of Lumbridge, Falador, Camelot and Edgeville are the hubs. */
export const WARM_HUBS: readonly Tile[] = [{ x: 3243, z: 3208, level: 0 }, { x: 2945, z: 3368, level: 0 }, { x: 2757, z: 3477, level: 0 }, { x: 3094, z: 3491, level: 0 }];
const WARM_PLACES: readonly Tile[] = [...WARM_HUBS, { x: 3201, z: 3169, level: 0 }, { x: 2884, z: 3398, level: 0 }, { x: 3046, z: 3237, level: 0 }, { x: 3092, z: 3243, level: 0 },
    { x: 3213, z: 3424, level: 0 }, { x: 2662, z: 3305, level: 0 }, { x: 2796, z: 3615, level: 0 }, { x: 2924, z: 3178, level: 0 }, { x: 3378, z: 3269, level: 0 }];
const WARM_TRIPS: readonly (readonly [Tile, Tile])[] = WARM_HUBS.flatMap(to => WARM_PLACES.filter(from => from !== to).map(from => [from, to] as const));

/**
 * Plans walks before the login, while no clock runs. The first plan of a process starts the route finder and measures each
 * leg on the ground. That takes 0.4 to 1.6 s, up to 4 ticks. The finder keeps the measured legs, so a later plan takes about
 * 0.05 s. `items`: teleport items in the pack, which open other legs, as fewer coins for the fares do. `who`: the planner
 * closes the ground of the monsters that can kill the account, so each group of levels has other legs. It also stays for the breaks of a long run (WORKER_IDLE_MS is 30 s).
 */
export async function warmRoutePlans(trips: readonly (readonly [Tile, Tile])[] = WARM_TRIPS, items: readonly string[] = [], who: { hitpoints?: number; combatLevel?: number; coins?: number; prayer?: number; skills?: Record<string, number> } = {}): Promise<void> {
    process.env.ROUTE_WORKER_IDLE_MS ??= '600000';
    const { hitpoints = 90, combatLevel = 120, coins = 60_000, prayer = 90 } = who;
    const acct: Account = { skills: { magic: 60, ...who.skills, prayer, hitpoints }, baseSkills: { prayer: 90 }, combatLevel, varps: {}, items: [...items], coins };
    const started = performance.now();
    setRouteWarming(true);
    try {
        for (const [from, to] of trips) await planTripOffThreadOutcome(from, to, acct);
        console.log(`ROUTE_WARM trips=${trips.length} ms=${Math.round(performance.now() - started)}`);
    } catch (e) { console.log('ROUTE_WARM failed: ' + String(e).slice(0, 160)); } finally { setRouteWarming(false); }
}

async function planLocallyOutcome(
    from: Tile,
    to: Tile,
    acct: Account,
    stock: BankStock | undefined,
    budgetMs: number | undefined,
    signal: AbortSignal | undefined,
): Promise<PlanTripOutcome> {
    const res = await postToRouteWorker<{ plan: TripPlan | null; reason?: 'no_route' | 'budget'; timing?: PlanTiming } | TripPlan | null>((id, sharedAreas) => ({
        id, from, to, acct: JSON.parse(JSON.stringify(acct)), stock, budgetMs, ...(sharedAreas ? { sharedAreas } : {}),
    }), signal, true, true);
    if (res && typeof res === 'object' && 'plan' in res) {
        const timing = res.timing ? { timing: res.timing } : {};
        return res.plan
            ? { status: 'ok', plan: res.plan, ...timing }
            : { status: res.reason === 'budget' ? 'budget' : 'no_route', plan: null, ...timing };
    }
    return res ? { status: 'ok', plan: res } : { status: 'no_route', plan: null };
}
