// Trip plans kept by the route service (route-service.ts /plan), apart from its workers. The service runs up to 3 plan
// workers, and it closes a worker when the process passes DEFAULT_RECYCLE_RSS_BYTES or the worker stands idle; each
// worker has its own route caches, so a repeated trip can reach a cold worker and pay the full search again. A walk
// stands still while its plan runs, so the service answers a repeated trip from this cache.
//
// The key holds what trip.ts planTripOutcome reads: the start and goal, the bank coins, the bank's route items (each
// count up to BANK_ITEM_CAP, the most a plan counts on) and whether the bank holds any item, the held coins, the free
// pack slots when there is a bank, the worn items, the held route items (travel runes and needs, rub items, staffs,
// key-door items, banner items), and the route rights of the account and of the account with the bank's items
// (world/route-cache.ts routeRightsKey). Other bank items (herbs, ores, essence) open no route: a deposit of them
// keeps the key. A search that ran out of budget is not kept: neither its empty answer nor a plan found before a
// cheaper bank stop was ruled out (`truncated`).
//
// A kept plan depends only on its key and on the service's data, which the service's rev and data key fix
// (route-service.ts). PLAN_CACHE_TTL_MS covers a stage loop that walks the same trip once a round: the IronHaggis Curse
// rounds walk Ardougne North to Yanille and Yanille to Edgeville once a round, 885 to 940 s apart.
//
// A trip with no plan under its own start takes a kept plan to the same goal, under the same key otherwise, from a start
// on the same level at most PLAN_CACHE_NEAR_TILES away: the walker walks the plan's first leg from where it stands, and
// the cost counts the tiles between the two starts. A quest walk starts from a new tile in each run, so a prewarm
// (tools/route-prewarm.ts) seldom plans its exact start: of the 286 live-wait plans in the IronKilt and HaggisIron
// swarm logs, an earlier plan of the same account had the exact start for 16 and a start at most 4 tiles away for 33.
// An empty answer is kept for its own start only: a start a few tiles off can be past the wall that closed the route.
import { routeDangerAccountKey } from './danger';
import { BANK_ITEM_CAP, FARE_FLOAT_AFFORD, FARE_FLOAT_RICH_AFFORD, TRIP_COINS, type BankStock, type TripPlan } from './trip';
import type { Travel } from './travel';
import { getKnownDoorFacts, loadNavigationGraph, routeRightsKey, type RouteRightsGraph } from './world';
import type { Account, Tile } from './world-types';

/** A lockstep practice world waits for each plan, so it keeps all plans that a specialist makes before its login. */
export const PLAN_CACHE_LIMIT = process.env.SIM_LOCKSTEP === '1' ? 4096 : 1024;
export const PLAN_CACHE_TTL_MS = 60 * 60_000;
export const PLAN_CACHE_NEAR_TILES = 4;

export type PlanCacheRequest = { from: Tile; to: Tile; acct: Account; stock?: BankStock };
// near: the start of the kept plan and its distance, when the plan was made from a start near the trip's own.
export type PlanCacheValue = { plan: TripPlan | null; reason?: 'no_route' | 'budget'; truncated?: boolean; near?: { from: Tile; tiles: number } };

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
    return JSON.stringify(planKeyParts(graph, items, req));
}

const fareSums = new WeakMap<readonly Travel[], number>();
function fareSumOf(graph: RouteRightsGraph): number {
    const travel = graph.travel as readonly Travel[];
    let sum = fareSums.get(travel);
    if (sum === undefined) {
        sum = 0;
        for (let i = 0; i < travel.length; i++) sum += Math.max(0, travel[i]!.coins);
        fareSums.set(travel, sum);
    }
    return sum;
}

// trip.ts only reads bank coins through take <= TRIP_COINS (1000) and fareFloatTake thresholds
// (FARE_FLOAT_AFFORD = 3000, FARE_FLOAT_RICH_AFFORD = 10000); values inside each tier yield identical plans.
export function canonicalBankCoins(coins: number): number {
    const c = Math.max(0, coins);
    if (c >= FARE_FLOAT_RICH_AFFORD) return FARE_FLOAT_RICH_AFFORD;
    if (c >= FARE_FLOAT_AFFORD) return FARE_FLOAT_AFFORD;
    return Math.min(c, TRIP_COINS);
}

// world/route-cache.ts caps coins at fareSum, and trip.ts caps bank coin withdrawal at TRIP_COINS.
export function canonicalHeldCoins(graph: RouteRightsGraph, coins: number): number {
    return Math.min(Math.max(0, coins), Math.max(TRIP_COINS, fareSumOf(graph)));
}

// Only the first field differs for nearby starts. Compute the account and bank rights once per lookup or insert.
function planKeyParts(graph: RouteRightsGraph, items: ReadonlySet<string>, req: PlanCacheRequest): unknown[] {
    const { from, to, acct, stock } = req;
    // Staffs cover runes (travel.ts staffCovers, findCoveringStaff): any staff in the pack or worn counts.
    const routeItem = (k: string) => items.has(k) || k.includes('staff');
    const banked = sortedEntries(stock?.items, () => true).filter(([, n]) => n > 0);
    const bankedRoute = banked.filter(([k]) => routeItem(k)).map(([k, n]) => [k, Math.min(n, BANK_ITEM_CAP)] as const);
    // The account with the bank's items, as trip.ts planTripOutcome builds it.
    const held = acct.coins ?? 0, take = Math.min(stock?.coins ?? 0, Math.max(0, TRIP_COINS - held));
    const counts: Record<string, number> = { ...acct.counts };
    for (const [i, n] of banked) counts[i] = (counts[i] ?? 0) + Math.min(n, BANK_ITEM_CAP);
    const richer: Account = { ...acct, coins: held + take, counts, items: [...new Set([...acct.items, ...banked.map(([i]) => i)])] };
    return [
        from, to,
        stock ? [canonicalBankCoins(stock.coins ?? 0), banked.length > 0, bankedRoute] : null,
        canonicalHeldCoins(graph, acct.coins ?? 0),
        // The free pack slots bound a bank stop's items (trip.ts bankStopSlotsNeeded); with no bank there is no stop.
        stock ? acct.packSlots ?? acct.items.length : null,
        (acct.worn ?? []).filter(routeItem).sort(),
        acct.items.filter(routeItem).sort(),
        sortedEntries(acct.counts, routeItem),
        routeRightsKey(graph, acct, routeDangerAccountKey(acct)),
        stock ? routeRightsKey(graph, richer, routeDangerAccountKey(richer)) : null,
    ];
}

// A kept plan as the route service saves it to disk (route-service.ts PLAN_CACHE_FILE): its key, its key without the
// start, its start, when it was kept and the answer.
export type PlanCacheEntry = { key: string; rest: string; from: Tile; at: number; value: PlanCacheValue };

export type PlanCache = {
    get(req: PlanCacheRequest): PlanCacheValue | undefined;
    put(req: PlanCacheRequest, value: PlanCacheValue): void;
    /** The kept plans, the least recently used first. */
    dump(): PlanCacheEntry[];
    /** Keeps the entries that are in their TTL and not kept already, up to the limit; the number kept. */
    load(entries: unknown): number;
    /** The number of plans kept since the cache was made: a save is due when it changes. */
    changes(): number;
    size(): number;
    hits(): number;
    /** The hits served by a plan from a near start (PLAN_CACHE_NEAR_TILES). */
    nearHits(): number;
};

const NO_START = { x: -1, z: -1, level: -1 };

export function createPlanCache(opts: { graph?: RouteRightsGraph; limit?: number; ttlMs?: number; now?: () => number; nearTiles?: number } = {}): PlanCache {
    const limit = opts.limit ?? PLAN_CACHE_LIMIT, ttlMs = opts.ttlMs ?? PLAN_CACHE_TTL_MS, now = opts.now ?? Date.now;
    const nearTiles = opts.nearTiles ?? PLAN_CACHE_NEAR_TILES;
    let graph = opts.graph, items: Set<string> | undefined;
    const partsOf = (req: PlanCacheRequest) => {
        graph ??= (() => {
            const nav = loadNavigationGraph();
            return { travel: nav.travel, transports: nav.transports as RouteRightsGraph['transports'], doors: getKnownDoorFacts() };
        })();
        items ??= routeItemNames(graph);
        return planKeyParts(graph, items, req);
    };
    type Entry = { at: number; value: PlanCacheValue; rest: string; from: Tile };
    const entries = new Map<string, Entry>();
    // The keys of the kept plans by their key without the start (`rest`), for a trip from a near start.
    const byRest = new Map<string, Set<string>>();
    const drop = (key: string): void => {
        const e = entries.get(key);
        if (!e) return;
        entries.delete(key);
        const group = byRest.get(e.rest);
        group?.delete(key);
        if (group?.size === 0) byRest.delete(e.rest);
    };
    const touch = (key: string, e: Entry): void => { entries.delete(key); entries.set(key, e); };
    let hits = 0, nearHits = 0, changes = 0;
    const tile = (t: unknown): t is Tile => !!t && typeof t === 'object' && ['x', 'z', 'level'].every(k => Number.isInteger((t as Record<string, unknown>)[k]));
    const answer = (v: unknown): v is PlanCacheValue => {
        if (!v || typeof v !== 'object') return false;
        const plan = (v as { plan?: unknown }).plan;
        return plan === null ? (v as { reason?: unknown }).reason === 'no_route'
            : !!plan && typeof plan === 'object' && typeof (plan as TripPlan).cost === 'number' && Array.isArray((plan as TripPlan).legs);
    };
    const keep = (key: string, e: Entry): void => {
        entries.set(key, e);
        (byRest.get(e.rest) ?? byRest.set(e.rest, new Set()).get(e.rest)!).add(key);
    };
    const room = (): void => {
        while (entries.size >= limit) {
            const oldest = entries.keys().next().value;
            if (oldest === undefined) return;
            drop(oldest);
        }
    };
    return {
        get(req) {
            const parts = partsOf(req), key = JSON.stringify(parts), e = entries.get(key);
            if (e && now() - e.at >= ttlMs) drop(key);
            else if (e) {
                touch(key, e);
                hits++;
                return structuredClone(e.value);
            }
            if (nearTiles <= 0) return undefined;
            const group = byRest.get(JSON.stringify(parts.with(0, NO_START)));
            let best: { key: string; e: Entry; tiles: number } | null = null;
            for (const k of [...(group ?? [])]) {
                const n = entries.get(k);
                if (!n) continue;
                if (now() - n.at >= ttlMs) { drop(k); continue; }
                if (!n.value.plan || n.from.level !== req.from.level) continue;
                const tiles = Math.max(Math.abs(n.from.x - req.from.x), Math.abs(n.from.z - req.from.z));
                if (tiles <= nearTiles && (!best || tiles < best.tiles)) best = { key: k, e: n, tiles };
            }
            if (!best) return undefined;
            touch(best.key, best.e);
            hits++;
            nearHits++;
            const value = structuredClone(best.e.value);
            value.plan!.cost += best.tiles;
            return { ...value, near: { from: { ...best.e.from }, tiles: best.tiles } };
        },
        put(req, value) {
            if (value.truncated || (!value.plan && value.reason === 'budget')) return;
            const parts = partsOf(req), key = JSON.stringify(parts), rest = JSON.stringify(parts.with(0, NO_START));
            drop(key);
            room();
            const { near: _near, ...kept } = value;
            keep(key, { at: now(), value: structuredClone(kept), rest, from: { x: req.from.x, z: req.from.z, level: req.from.level } });
            changes++;
        },
        dump: () => [...entries].map(([key, e]) => structuredClone({ key, rest: e.rest, from: e.from, at: e.at, value: e.value })),
        load(list) {
            if (!Array.isArray(list)) return 0;
            let kept = 0;
            for (const e of list as Partial<PlanCacheEntry>[]) {
                if (!e || typeof e.key !== 'string' || typeof e.rest !== 'string' || !tile(e.from) || typeof e.at !== 'number' || !answer(e.value)) continue;
                if (now() - e.at >= ttlMs || entries.has(e.key)) continue;
                room();
                const { near: _near, ...value } = e.value;
                keep(e.key, { at: e.at, value: structuredClone(value), rest: e.rest, from: { x: e.from.x, z: e.from.z, level: e.from.level } });
                kept++;
            }
            return kept;
        },
        changes: () => changes,
        size: () => entries.size,
        hits: () => hits,
        nearHits: () => nearHits,
    };
}
