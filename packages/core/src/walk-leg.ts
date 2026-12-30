import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import type { DoorInfo } from '../../../vendor/rs-sdk/sdk/pathfinding';
import { atTile, checked, type Outcome } from './act';
import type { TickSource } from './ticks';
import type { TripPlan } from './trip';
import { blockUncrossedStartDoors, releaseStartDoors } from './walk-start-doors';
import type { Account, Tile } from './world-types';

/** Subtract reserved item counts from a routing Account snapshot so planning/travel ignore reserved stock. */
export function withoutReserveCounts(a: Account, reserve: Readonly<Record<string, number>>): Account {
    const counts: Record<string, number> = { ...a.counts };
    for (const [name, want] of Object.entries(reserve)) {
        if (want <= 0 || counts[name] === undefined) continue;
        const left = counts[name]! - want;
        if (left > 0) counts[name] = left;
        else delete counts[name];
    }
    return { ...a, counts, items: a.items.filter(n => (counts[n] ?? 0) > 0) };
}

/**
 * The part of a walk's own reserve that the pack holds at its start. A reserve for more than that would also hold back
 * what the walk takes from a bank for its own cast (castAccount): the cast is refused and the rune fills a slot.
 */
export function heldReserve(reserve: Readonly<Record<string, number>>, counts: Readonly<Record<string, number>> = {}): Record<string, number> {
    return Object.fromEntries(Object.entries(reserve).map(([name, want]) => [name, Math.min(want, counts[name] ?? 0)] as const).filter(([, n]) => n > 0));
}

/**
 * WALK_RESERVE_COUNTS=<item name>:<count>,...: stock that a later row needs, which every walk in this process keeps
 * (plan-row-live.ts sets it, e.g. the Telekinetic Grab laws of the glass row). Added to the walk's own reserve.
 */
export function envReserveCounts(
    env: Readonly<Record<string, string | undefined>> = process.env,
    own?: Readonly<Record<string, number>>,
): Readonly<Record<string, number>> | undefined {
    const out: Record<string, number> = { ...own };
    for (const part of (env.WALK_RESERVE_COUNTS ?? '').split(',').filter(Boolean)) {
        const [name, count] = part.split(':');
        const n = Number(count);
        if (!name || !Number.isSafeInteger(n) || n < 0) throw Error(`WALK_RESERVE_COUNTS=${env.WALK_RESERVE_COUNTS}: expected <item name>:<count>,...`);
        out[name] = (out[name] ?? 0) + n;
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * Runs `trip` with `hold` (item name to count) added to WALK_RESERVE_COUNTS. A walk's own reserve covers the pack alone; this one
 * also covers the bank, for goods that a later step of the same worker needs and that lie in the bank meanwhile.
 */
export async function withWalkHold<T>(hold: Readonly<Record<string, number>>, trip: () => Promise<T>, env: Record<string, string | undefined> = process.env): Promise<T> {
    const before = env.WALK_RESERVE_COUNTS;
    env.WALK_RESERVE_COUNTS = [before, ...Object.entries(hold).map(([name, n]) => `${name}:${n}`)].filter(Boolean).join(',');
    try { return await trip(); } finally {
        if (before === undefined) delete env.WALK_RESERVE_COUNTS;
        else env.WALK_RESERVE_COUNTS = before;
    }
}

/** The bank items that a walk may take: what a later row needs (WALK_RESERVE_COUNTS) and the pack does not cover stays there. */
export function bankBeyondHold(
    items: Readonly<Record<string, number>>,
    pack: Readonly<Record<string, number>>,
    own: Readonly<Record<string, number>> = {},
    env: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, number> {
    const out = { ...items };
    for (const [name, held] of Object.entries(envReserveCounts(env) ?? {})) {
        const free = (out[name] ?? 0) - Math.max(0, held - Math.max(0, (pack[name] ?? 0) - (own[name] ?? 0)));
        if (free > 0) out[name] = free;
        else delete out[name];
    }
    return out;
}

/** Session surface needed to walk or interact along a single route leg. */
export interface Walker extends TickSource {
    client?:unknown;
    sdk: TickSource['sdk'] & { blockDoorTemporarily?(level: number, x: number, z: number, ttlMs?: number): boolean };
    bot: {
        walkTo(x: number, z: number, tolerance?: number): Promise<unknown>;
        interactLoc(target: unknown, option?: number | string | RegExp): Promise<unknown>;
        openDoor?(target?: unknown): Promise<unknown>;
        closeBank?(): Promise<unknown>;
    };
}

// planBudgetMs bounds the route search (world.ts ROUTE_BUDGET_MS when absent); a search over budget is 'no route (budget)'.
// noFareFloat: the walk takes no fare float at its start bank (walk/fare-float.ts), for a worker that counts its pack.
// noHarmCheck: goTo does not price the route against the hunters along it (walk/harm.ts). noFoodStage: a walk that the
// harm check refuses takes no food from a bank first.
export interface WalkOptions { maxRetriesPerLeg?: number; legTimeoutTicks?: number; signal?: AbortSignal; planBudgetMs?: number; noJewelry?: boolean; noSpells?: boolean; bankedAfterStaging?: Readonly<Record<string, number>>; reserveCounts?: Readonly<Record<string, number>>; noFareFloat?: boolean; noHarmCheck?: boolean; noFoodStage?: boolean; offPlanReplans?: number; precomputedPlan?: { from: Tile; to: Tile; plan: TripPlan; near?: boolean } }

// Only the freshly observed balance left after staging can cover a later row's hold.
// A walk's own reserve stays in the pack, even when the bank has the same items.
export function walkReserves(opts: WalkOptions, env: Readonly<Record<string, string | undefined>> = process.env) {
    const pack: Record<string, number> = { ...envReserveCounts(env, opts.reserveCounts) };
    const bank: Record<string, number> = {};
    for (const [name, balance] of Object.entries(opts.bankedAfterStaging ?? {})) {
        if (!Number.isSafeInteger(balance) || balance < 0 || !pack[name]) continue;
        const held = Math.min(balance, pack[name]! - (opts.reserveCounts?.[name] ?? 0));
        bank[name] = held;
        pack[name]! -= held;
    }
    return { pack, bank };
}

export const cheb = (a: Tile, b: { worldX: number; worldZ: number }) => Math.max(Math.abs(a.x - b.worldX), Math.abs(a.z - b.worldZ));

// Runs one leg's bot.* call inside its own SDK execution context (sdk/execution-context.ts). The context's
// signal fires when the leg's outcome is decided or the caller aborts (reflex), so a long bot.walkTo stops
// instead of fighting the flee walk.
// A wait that starts after the abort never ends (ticks.ts), so the leg can stay pending for good: an abort in the tick of a
// teleport click held a login online. The scope therefore ends with the abort, after the leg had its turn to answer.
export async function cancellable(s: Pick<TickSource, 'tick'>, opts: WalkOptions, leg: (send: (f: () => Promise<unknown>) => () => Promise<unknown>, signal: AbortSignal) => Promise<Outcome>): Promise<Outcome> {
    const ac = new AbortController(), start = s.tick();
    const parent = executionContext.getStore();
    const parents = [...new Set([opts.signal, parent?.signal].filter((s): s is AbortSignal => !!s))];
    const listeners = parents.map(signal => {
        const abort = () => ac.abort(signal.reason ?? 'aborted');
        if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
        return () => signal.removeEventListener('abort', abort);
    });
    const wrap = (f: () => Promise<unknown>) => () => executionContext.run({ ...parent, signal: ac.signal }, f).catch(e => ({ success: false, message: String(e) }));
    try {
        const run = executionContext.run({ ...parent, signal: ac.signal }, () => leg(wrap, ac.signal));
        const cut = new Promise<Outcome>(resolve => {
            const end = () => setImmediate(() => resolve({ ok: false, reason: 'aborted', detail: String(ac.signal.reason ?? 'aborted'), ticks: s.tick() - start }));
            if (ac.signal.aborted) end(); else ac.signal.addEventListener('abort', end, { once: true });
        });
        return await Promise.race([run, cut]);
    } finally {
        for (const off of listeners) off();
        if (!ac.signal.aborted) ac.abort('leg done');
    }
}

/** Walks one bounded single-plane leg inside its own cancellable execution context. */
export function walkLeg(s: Walker, to: Tile, opts: WalkOptions,tolerance:number): Promise<Outcome> {
    return cancellable(s, opts, (wrap, signal) => walkLegInner(s, to, { ...opts, signal }, wrap,tolerance));
}

function walkLegInner(s: Walker, to: Tile, opts: WalkOptions, wrap: (f: () => Promise<unknown>) => () => Promise<unknown>,tolerance:number): Promise<Outcome> {
    const p = s.sdk.getState()?.player;
    // A long walk keeps running inside walkTo, so the budget grows with distance.
    const budget = opts.legTimeoutTicks ?? (p ? cheb(to, p) * 2 + 30 : 60);
    // checked() decides the leg on the tile, not on walkTo: once it aborts the leg's context, walkTo can stay pending, so
    // its own finally is not enough. The leg's end ends the start door blocks, and a guard that returns after it too.
    let ended = false;
    const blocked: DoorInfo[] = [];
    return checked(s, {
        name: `walk to ${to.x},${to.z},${to.level}`,
        pre: st => (st?.player?.level === to.level ? null : `on level ${st?.player?.level}, leg is on level ${to.level}`),
        send: wrap(async () => {
            const doors = await blockUncrossedStartDoors(s.sdk, to, tolerance);
            blocked.push(...doors);
            if (ended) releaseStartDoors(s.sdk, doors);
            try { return await s.bot.walkTo(to.x, to.z, tolerance); }
            finally { releaseStartDoors(s.sdk, doors); }
        }),
        rejectOnFeedback: false,
        effect: atTile(to.x, to.z, to.level, tolerance),
        timeoutTicks: budget,
        signal: opts.signal,
    }).finally(() => { ended = true; releaseStartDoors(s.sdk, blocked); });
}
