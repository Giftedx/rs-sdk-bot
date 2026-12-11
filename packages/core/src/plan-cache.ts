// Trip plans kept by the route service (route-service.ts /plan), apart from its workers. The service runs up to 3 plan
// workers, and it closes a worker when the process passes DEFAULT_RECYCLE_RSS_BYTES or the worker stands idle; each
// worker has its own route caches. So a repeated trip found a cold worker: IronHaggis planned 3253,3420 to
// 2946,3368 four times in one stage, about 8 s each, the same cost 332 (plan-32 WALK_PLAN_SLOW), and the service log
// shows up to 17 worker recycles in one service. A walk stands still while its plan runs.
//
// The key holds what trip.ts planTripOutcome reads: the start and goal, the bank snapshot, the held coins, the free
// pack slots when there is a bank, the worn items, the held route items (travel runes and needs, rub items, staffs, key-door items, banner
// items), and the route rights of the account and of the account with the bank's items (world/route-cache.ts
// routeRightsKey). A plan that ran out of budget is not kept.
import { routeDangerAccountKey } from './danger';
import { BANK_ITEM_CAP, TRIP_COINS, type BankStock, type TripPlan } from './trip';
import type { Travel } from './travel';
import { getKnownDoorFacts } from './world/filters';
import { routeRightsKey, type RouteRightsGraph } from './world/route-cache';
import { loadNavigationGraph } from './world/search';
import type { Account, Tile } from './world-types';

export const PLAN_CACHE_LIMIT = 256;
export const PLAN_CACHE_TTL_MS = 10 * 60_000;

export type PlanCacheRequest = { from: Tile; to: Tile; acct: Account; stock?: BankStock };
export type PlanCacheValue = { plan: TripPlan | null; reason?: 'no_route' | 'budget' };

export function routeItemNames(graph: RouteRightsGraph): Set<string> {
    const out = new Set<string>();
    for (const t of graph.travel as readonly Travel[]) {
        for (const r of t.runes) out.add(r.item);
        for (const n of t.needs) {
            if ('held' in n) out.add(n.held);
            else if ('worn' in n) out.add(n.worn);
        }
        if (t.run.how === 'rub') for (const i of t.run.items) out.add(i);
    }
    for (const d of graph.doors) {
        if (d.need?.item) out.add(d.need.item);
        if (d.need?.worn) out.add(d.need.worn);
    }
    for (const t of graph.transports) if (t.requires?.notOwnBanner) out.add(t.requires.notOwnBanner.item);
    return out;
}

const sortedEntries = (r: Readonly<Record<string, number>> | undefined, keep: (k: string) => boolean) =>
    Object.entries(r ?? {}).filter(([k, n]) => keep(k) && n !== 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

export function planCacheKey(graph: RouteRightsGraph, items: ReadonlySet<string>, req: PlanCacheRequest): string {
    const { from, to, acct, stock } = req;
    // Staffs cover runes (travel.ts staffCovers, findCoveringStaff): any staff in the pack or worn counts.
    const routeItem = (k: string) => items.has(k) || k.includes('staff');
    const banked = sortedEntries(stock?.items, () => true).filter(([, n]) => n > 0);
    // The account with the bank's items, as trip.ts planTripOutcome builds it.
    const held = acct.coins ?? 0, take = Math.min(stock?.coins ?? 0, Math.max(0, TRIP_COINS - held));
    const counts: Record<string, number> = { ...acct.counts };
    for (const [i, n] of banked) counts[i] = (counts[i] ?? 0) + Math.min(n, BANK_ITEM_CAP);
    const richer: Account = { ...acct, coins: held + take, counts, items: [...new Set([...acct.items, ...banked.map(([i]) => i)])] };
    return JSON.stringify([
        from, to,
        stock ? [stock.coins ?? 0, banked] : null,
        acct.coins ?? 0,
        // The free pack slots bound a bank stop's items (trip.ts bankStopSlotsNeeded); with no bank there is no stop.
        stock ? acct.packSlots ?? acct.items.length : null,
        [...(acct.worn ?? [])].sort(),
        acct.items.filter(routeItem).sort(),
        sortedEntries(acct.counts, routeItem),
        routeRightsKey(graph, acct, routeDangerAccountKey(acct)),
        stock ? routeRightsKey(graph, richer, routeDangerAccountKey(richer)) : null,
    ]);
}

export type PlanCache = {
    get(req: PlanCacheRequest): PlanCacheValue | undefined;
    put(req: PlanCacheRequest, value: PlanCacheValue): void;
    size(): number;
    hits(): number;
};

export function createPlanCache(opts: { graph?: RouteRightsGraph; limit?: number; ttlMs?: number; now?: () => number } = {}): PlanCache {
    const limit = opts.limit ?? PLAN_CACHE_LIMIT, ttlMs = opts.ttlMs ?? PLAN_CACHE_TTL_MS, now = opts.now ?? Date.now;
    let graph = opts.graph, items: Set<string> | undefined;
    const keyOf = (req: PlanCacheRequest): string => {
        graph ??= (() => {
            const nav = loadNavigationGraph();
            return { travel: nav.travel, transports: nav.transports as RouteRightsGraph['transports'], doors: getKnownDoorFacts() };
        })();
        items ??= routeItemNames(graph);
        return planCacheKey(graph, items, req);
    };
    const entries = new Map<string, { at: number; value: PlanCacheValue }>();
    let hits = 0;
    return {
        get(req) {
            const key = keyOf(req), e = entries.get(key);
            if (!e) return undefined;
            if (now() - e.at >= ttlMs) { entries.delete(key); return undefined; }
            entries.delete(key);
            entries.set(key, e);
            hits++;
            return structuredClone(e.value);
        },
        put(req, value) {
            if (!value.plan && value.reason === 'budget') return;
            const key = keyOf(req);
            entries.delete(key);
            if (entries.size >= limit) {
                const oldest = entries.keys().next().value;
                if (oldest !== undefined) entries.delete(oldest);
            }
            entries.set(key, { at: now(), value: structuredClone(value) });
        },
        size: () => entries.size,
        hits: () => hits,
    };
}
