// Route results kept per world, so a search for the same trip by an account with the same route rights runs once.
// A trip plan (trip.ts planTripOutcome) runs up to 18 searches (the direct route and two per bank), and a walk that is
// planned again (an off-plan landing, a retry, the next run of a script) repeats them all. In one process a repeated
// plan with a bank takes 2 ms with the cache against 65 to 395 ms without it (tools/measure/route-plan-repeat.ts).
// The route service also keeps whole plans (plan-cache.ts).
//
// The key holds what a route search reads from the account (routeRightsKey). A search that ran out of budget is not
// kept.
import { travelAllowed, type Travel } from '../travel';
import { doorBlocks, transportAllowed } from './filters';
import { tileKey, type Account, type Door, type Leg, type PathLength, type Tile, type Transport } from './model';

export const ROUTE_CACHE_LIMIT = 512;
export const ROUTE_CACHE_TTL_MS = 10 * 60_000;

type RouteResult = { ok: true; legs: Leg[]; cost: number } | { ok: false; reason: 'no_route' | 'budget' };
// ok: the optimum, `cost` under `cap`. no_route: no route under `cap` (Infinity when the search had no cap).
type Entry = { at: number; result: { ok: true; legs: Leg[]; cost: number } | null; cap: number };

const bitsOf = (n: number, test: (i: number) => boolean): string => {
    let out = '';
    for (let i = 0; i < n; i += 4) {
        let nibble = 0;
        for (let b = 0; b < 4 && i + b < n; b++) if (test(i + b)) nibble |= 1 << b;
        out += nibble.toString(16);
    }
    return out;
};

export type RouteRightsGraph = { travel: readonly Travel[]; transports: readonly Transport[]; doors: readonly Door[] };

const fareSums = new WeakMap<object, number>();
// What a route search reads from the account, as one key: the travel, transport and door verdicts, the coins up to the
// sum of every fare (no route pays more), and the danger key of the measure (PathLength.accountKey).
export function routeRightsKey(graph: RouteRightsGraph, acct: Account, dangerKey = ''): string {
    let fareSum = fareSums.get(graph.travel);
    if (fareSum === undefined) fareSums.set(graph.travel, fareSum = graph.travel.reduce((n, t) => n + Math.max(0, t.coins), 0));
    return [
        Math.min(acct.coins ?? 0, fareSum),
        bitsOf(graph.travel.length, i => travelAllowed(graph.travel[i]!, acct)),
        bitsOf(graph.transports.length, i => transportAllowed(graph.transports[i]!, acct)),
        bitsOf(graph.doors.length, i => doorBlocks(graph.doors[i]!, acct)),
        dangerKey,
    ].join('|');
}

export type RouteCache = {
    route(from: Tile, to: Tile, acct: Account, maxCost: number | undefined, search: () => RouteResult): RouteResult;
    size(): number;
    hits(): number;
};

export function createRouteCache(
    graph: RouteRightsGraph,
    measure: Pick<PathLength, 'withDanger' | 'escapeAt' | 'accountKey'>,
    opts: { limit?: number; ttlMs?: number; now?: () => number } = {},
): RouteCache | null {
    // A measure that reads the account with no key for it: the cache cannot tell two accounts apart.
    if ((measure.withDanger || measure.escapeAt) && !measure.accountKey) return null;
    const limit = opts.limit ?? ROUTE_CACHE_LIMIT, ttlMs = opts.ttlMs ?? ROUTE_CACHE_TTL_MS, now = opts.now ?? Date.now;
    const entries = new Map<string, Entry>();
    let hits = 0;
    const accountKey = (acct: Account): string => routeRightsKey(graph, acct, measure.accountKey?.(acct) ?? '');
    // Legs are plain data (they cross the route worker's postMessage), so a deep copy keeps a caller's edit out of the cache.
    const copy = (r: { ok: true; legs: Leg[]; cost: number }): RouteResult => ({ ok: true, legs: structuredClone(r.legs), cost: r.cost });
    return {
        route(from, to, acct, maxCost, search) {
            const cap = maxCost ?? Infinity;
            const key = `${tileKey(from)}>${tileKey(to)}#${accountKey(acct)}`;
            const e = entries.get(key);
            if (e && now() - e.at < ttlMs) {
                // An optimum under the query cap is the answer, and an optimum over it means no route under the cap.
                // An empty search under a smaller cap than the query's says nothing, and the search runs.
                if (e.result && (e.result.cost < cap || cap === Infinity)) { hits++; return copy(e.result); }
                if (e.result && e.result.cost > cap) { hits++; return { ok: false, reason: 'no_route' }; }
                if (!e.result && cap <= e.cap) { hits++; return { ok: false, reason: 'no_route' }; }
            } else if (e) entries.delete(key);
            const r = search();
            const keepOptimum = !r.ok && e?.result && now() - e.at < ttlMs;
            if ((r.ok || r.reason === 'no_route') && !keepOptimum) {
                entries.delete(key);
                if (entries.size >= limit) {
                    const oldest = entries.keys().next().value;
                    if (oldest !== undefined) entries.delete(oldest);
                }
                entries.set(key, { at: now(), result: r.ok ? { ok: true, legs: structuredClone(r.legs), cost: r.cost } : null, cap });
            }
            return r.ok ? copy(r) : r;
        },
        size: () => entries.size,
        hits: () => hits,
    };
}
