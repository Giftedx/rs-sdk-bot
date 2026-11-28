// The bot side of route-worker.ts: one worker per process, shared by every bot in it (host mode included).
// Requests queue in the worker, so two bots planning at once wait their turn without blocking either game loop.
import type { BankStock, TripPlan } from './trip';
import type { Account, Tile } from './world-types';
import {
    WORKER_IDLE_MS, discoverRouteService, isHostedPool, isServiceUnavailableError, isTimeoutError,
    markRouteServiceFailed, noteHostedPoolNoLocalWasm, offThreadRouteWanted, pendingLocalRouteWork,
    pendingRemoteRouteWork, postToRouteWorker, queryRouteOffThread, queryRouteService, serviceWanted,
    trackRemoteRouteWork,
} from './route-query';
import type { ServiceInfo } from './route-service-client';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';

export { WORKER_IDLE_MS, offThreadRouteWanted, queryRouteOffThread, queryRouteService, serviceWanted };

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

type ServicePlanOutcome =
    | { kind: 'ok'; plan: TripPlan | null }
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
    let out: { plan?: TripPlan | null; error?: string };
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
    return { kind: 'ok', plan: out.plan ?? null };
}

export function planTripOffThread(
    from: Tile,
    to: Tile,
    acct: Account,
    stock?: BankStock,
    budgetMs?: number,
    tol = 0,
    opts: { timeoutMs?: number; priority?: 'normal' | 'low' } = {},
): Promise<TripPlan | null> {
    const signal = executionContext.getStore()?.signal;
    if (signal?.aborted) return Promise.reject(signal.reason);
    const maxTol = Math.max(0, tol);
    if (from.level === to.level && Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) <= maxTol) {
        return Promise.resolve({ cost: 0, legs: [] });
    }
    // The search counts as pending route work from the service lookup on (a lookup can wait for a new service), until
    // the service answers or the plan goes to this process's own worker, which counts it from then.
    if (serviceWanted()) return (async () => {
        const timeoutMs = opts.timeoutMs ?? planClientTimeoutMs(budgetMs);
        const body = opts.priority === 'low'
            ? { from, to, acct, stock, budgetMs, priority: 'low' as const }
            : { from, to, acct, stock, budgetMs };
        const outcome = await trackRemoteRouteWork(async (): Promise<ServicePlanOutcome> => {
            const info = await discoverRouteService();
            if (signal?.aborted) throw signal.reason;
            return info ? await planByService(info, body, signal, timeoutMs) : { kind: 'unavailable' };
        });
        if (outcome.kind === 'ok') return outcome.plan;
        if (outcome.kind === 'timeout') return null;
        if (isHostedPool()) {
            noteHostedPoolNoLocalWasm('plan', 'plan fallback blocked in hosted pool');
            return null;
        }
        return planLocally(from, to, acct, stock, budgetMs, signal);
    })();
    return planLocally(from, to, acct, stock, budgetMs, signal);
}

function planLocally(from: Tile, to: Tile, acct: Account, stock: BankStock | undefined, budgetMs: number | undefined, signal: AbortSignal | undefined): Promise<TripPlan | null> {
    return postToRouteWorker<TripPlan | null>((id, sharedAreas) => ({
        id, from, to, acct: JSON.parse(JSON.stringify(acct)), stock, budgetMs, ...(sharedAreas ? { sharedAreas } : {}),
    }), signal, true);
}
