// Walk while the route plan searches. A live Ironman walk stood still while its plan searched: 275 WALK_PLAN_SLOW
// "live wait limit" lines in the HaggisIron and IronKilt logs (597 s, about 995 ticks), most of them long quest-sweep
// walks that then walked their ground hops anyway. A plan that does not come within EARLY_WALK_GRACE_MS lets the
// account start the ground walk, and the plan stops that walk only when it is worth more than the walk it replaces.

/** A plan that comes in this time is taken as before: most plans take under 100 ms. Two game ticks. */
export const EARLY_WALK_GRACE_MS = 1_200;
/**
 * The grace that a walk gives its plan. On the lockstep practice engine (SIM_LOCKSTEP=1) a route search holds the game
 * tick (inprocess/lockstep.ts), so the account loses no tick while it waits for the plan. There a grace on the wall
 * clock made the choice of plan or walk follow the host's speed, and the same case gave different ticks on a fast and
 * a slow runner. So the lockstep walk waits for its plan (no end), and a live walk keeps EARLY_WALK_GRACE_MS.
 */
export function earlyWalkGraceMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
    return env.SIM_LOCKSTEP === '1' ? Number.POSITIVE_INFINITY : EARLY_WALK_GRACE_MS;
}
/** A plan must be this many tiles cheaper than the ground walk to stop that walk part way. */
export const SPLICE_MARGIN = 20;
/** A plan made from a tile this near the account's tile is walked from where the account stands. */
export const SPLICE_NEAR_TILES = 64;

export type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

export function settle<T>(p: Promise<T>): Promise<Settled<T>> {
    return p.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
}

export function unwrap<T>(s: Settled<T>): T {
    if (!s.ok) throw s.error;
    return s.value;
}

export type EarlyWalk<P, W> =
    /** The plan came within the grace, or no walk could start: the caller goes on with the plan. */
    | { kind: 'plan'; plan: Settled<P> }
    /** The walk ended before a wanted plan came: when it is ok, the account is at the goal. */
    | { kind: 'walked'; walked: W }
    /** A wanted plan came while the account walked: the walk stopped, and the caller walks the plan from here. */
    | { kind: 'splice'; plan: P };

/**
 * Waits `graceMs` for `planned` (with no end when it is not finite). When it has not come, starts `walk` (which returns null when no walk can start) and
 * stops it through its signal when `planned` brings a plan that `wants` accepts. `planned` must be the settled plan
 * promise (settle), so a search that fails while the account walks is no unhandled rejection.
 */
export async function walkWhilePlanning<P, W extends { ok: boolean }>(opts: {
    planned: Promise<Settled<P>>;
    graceMs: number;
    walk: (signal: AbortSignal) => Promise<W | null>;
    wants: (plan: P) => boolean;
    sleep?: (ms: number) => Promise<void>;
}): Promise<EarlyWalk<P, W>> {
    if (!Number.isFinite(opts.graceMs)) return { kind: 'plan', plan: await opts.planned };
    const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
    const first = await Promise.race([opts.planned, sleep(opts.graceMs).then(() => null)]);
    if (first) return { kind: 'plan', plan: first };
    const stop = new AbortController();
    let taken: { plan: P } | null = null;
    void opts.planned.then(s => {
        if (!stop.signal.aborted && s.ok && opts.wants(s.value)) {
            taken = { plan: s.value };
            stop.abort('a cheaper plan came');
        }
    });
    const walked = await opts.walk(stop.signal);
    if (!walked) return { kind: 'plan', plan: await opts.planned };
    // A walk that reached the goal wins over a plan that came in the same moment.
    const spliced = taken as { plan: P } | null;
    if (!walked.ok && spliced) return { kind: 'splice', plan: spliced.plan };
    stop.abort('the walk ended');
    return { kind: 'walked', walked };
}

type Spot = { x: number; z: number; level: number };
type FirstLeg = { kind: 'walk'; to: Spot } | { kind: 'transport' | 'travel'; at: Spot | null };
const cheb = (a: Spot, b: Spot) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/**
 * Whether a plan that came part way through a ground walk of `groundCost` tiles is worth stopping that walk. The plan
 * was made from `start`; the account stands at `here`. The rest of the ground walk is shorter by the tiles walked, and
 * the plan's first leg now starts from `here`: a walk to a farther tile (a Spirit tree behind the account) costs more,
 * a spell cast from anywhere costs the same. A hosted probe with plans held back 2.5 s (run 50005966708) spliced a
 * Spirit tree plan 150-250 tiles from its start.
 */
export function spliceWorth(
    plan: { cost: number; legs?: readonly FirstLeg[] } | null,
    groundCost: number,
    start?: Spot,
    here?: Spot,
): boolean {
    if (!plan) return false;
    if (!start || !here || start.level !== here.level) return plan.cost + SPLICE_MARGIN < groundCost;
    const first = plan.legs?.[0];
    const need = first ? (first.kind === 'walk' ? first.to : first.at) : null;
    const shift = need && need.level === here.level ? cheb(here, need) - cheb(start, need) : 0;
    return plan.cost + shift + SPLICE_MARGIN < groundCost - cheb(start, here);
}

/** Whether a tile is near enough to a plan's start for goTo to walk that plan from it (precomputedPlan `near`). */
export function nearPlanStart(at: { x: number; z: number; level: number }, start: { x: number; z: number; level: number }): boolean {
    return at.level === start.level && Math.max(Math.abs(at.x - start.x), Math.abs(at.z - start.z)) <= SPLICE_NEAR_TILES;
}
