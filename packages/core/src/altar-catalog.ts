import { inWilderness } from './danger';
import { offThreadRouteWanted, planTripOffThreadOutcome, rememberColdTrip } from './route-plan';
import { loadTravel, travelAllowed, type TravelNeed } from './travel';
import { planTripOutcome, type BankStock, type TripPlan } from './trip';
import type { Account, RouteOptions, Tile, World } from './world';
import { inZanaris, surfaceTile } from './zanaris';

export interface PrayerAltar {
    id: number;
    name: string;
    x: number;
    z: number;
    level: number;
    stand: Tile;
    boost?: number;
    safe: boolean;
    wilderness?: boolean;
    requires?: readonly TravelNeed[];
}

export const PRAYER_ALTARS: readonly PrayerAltar[] = [
    { id: 409, name: 'Lumbridge Church Altar', x: 3243, z: 3205, level: 0, stand: { x: 3243, z: 3206, level: 0 }, safe: true },
    { id: 409, name: 'Varrock East Church Altar', x: 3253, z: 3486, level: 0, stand: { x: 3253, z: 3487, level: 0 }, safe: true },
    { id: 409, name: 'Varrock Palace Chapel Altar', x: 3208, z: 3494, level: 1, stand: { x: 3208, z: 3493, level: 1 }, safe: true },
    { id: 411, name: 'Varrock South-East Chaos Altar', x: 3259, z: 3381, level: 0, stand: { x: 3259, z: 3382, level: 0 }, safe: true },
    {
        id: 2640,
        name: 'Edgeville Monastery Prayer Guild Altar',
        x: 3051,
        z: 3498,
        level: 1,
        stand: { x: 3051, z: 3497, level: 1 },
        boost: 2,
        safe: true,
        requires: [{ skill: 'prayer', level: 31 }],
    },
    { id: 410, name: "Taverley Druids' Circle Altar of Guthix", x: 2925, z: 3483, level: 0, stand: { x: 2925, z: 3482, level: 0 }, safe: true },
    { id: 411, name: 'Burthorpe Chaos Altar', x: 2932, z: 3513, level: 0, stand: { x: 2932, z: 3514, level: 0 }, safe: true },
    { id: 409, name: 'Burthorpe Castle Chapel Altar', x: 2889, z: 3510, level: 1, stand: { x: 2889, z: 3509, level: 1 }, safe: true },
    { id: 409, name: 'Port Sarim Church Altar', x: 2991, z: 3177, level: 0, stand: { x: 2992, z: 3177, level: 0 }, safe: true },
    { id: 409, name: 'Duel Arena Altar', x: 3376, z: 3285, level: 0, stand: { x: 3376, z: 3284, level: 0 }, safe: true },
    { id: 409, name: 'Paterdomus Temple Altar', x: 3416, z: 3488, level: 0, stand: { x: 3415, z: 3488, level: 0 }, safe: true },
    { id: 409, name: "Seers' Village Church Altar", x: 2694, z: 3462, level: 0, stand: { x: 2694, z: 3461, level: 0 }, safe: true },
    { id: 409, name: 'Camelot Castle Chapel Altar', x: 2749, z: 3496, level: 1, stand: { x: 2749, z: 3497, level: 1 }, safe: true },
    { id: 409, name: 'East Ardougne Church Altar', x: 2617, z: 3309, level: 0, stand: { x: 2617, z: 3308, level: 0 }, safe: true },
    { id: 409, name: 'Ardougne Monastery West Altar', x: 2604, z: 3208, level: 0, stand: { x: 2604, z: 3209, level: 0 }, safe: true },
    { id: 409, name: 'Ardougne Monastery East Altar', x: 2607, z: 3208, level: 0, stand: { x: 2607, z: 3209, level: 0 }, safe: true },
    {
        id: 409,
        name: 'West Ardougne Church Altar',
        x: 2529,
        z: 3286,
        level: 0,
        stand: { x: 2529, z: 3285, level: 0 },
        safe: true,
        requires: [{ varp: 'plaguecity', op: '>=', value: 29 }],
    },
    {
        id: 3521,
        name: 'Nature Grotto Altar of Nature',
        x: 3441,
        z: 9740,
        level: 1,
        stand: { x: 3441, z: 9739, level: 1 },
        boost: 2,
        safe: true,
        requires: [{ varp: 'druidspirit', op: '>=', value: 75 }],
    },
    // Unsafe / restricted for generic remote routing (Entrana forbids weapons/armour; Gorilla Temple & Clock Tower need special prep).
    { id: 409, name: 'Entrana Church Altar', x: 2853, z: 3348, level: 0, stand: { x: 2853, z: 3347, level: 0 }, safe: false },
    { id: 4859, name: 'Ape Atoll Gorilla Temple Altar', x: 2797, z: 2794, level: 0, stand: { x: 2797, z: 2796, level: 0 }, safe: false },
    { id: 411, name: 'West Yanille Chaos Altar', x: 2454, z: 3231, level: 0, stand: { x: 2454, z: 3232, level: 0 }, safe: false },
];

/** Loc IDs in Rev-289 that safely recharge prayer when interacted with via `Pray-at` / `Pray at`. */
export const PASSING_ALTAR_LOC_IDS: ReadonlySet<number> = new Set([61, ...PRAYER_ALTARS.map(a => a.id)]);

export interface PassingAltarLoc {
    id: number;
    x: number;
    z: number;
    name?: string;
    options?: readonly string[];
    optionsWithIndex?: readonly { text: string; opIndex: number }[];
}

const PRAY_OPT_RE = /^pray(?:[\s-]at)?$/i;

/** Returns the 1-based Pray option index if `loc` is a safe passing prayer altar, or `null` otherwise. */
export function passingAltarPrayOp(loc: PassingAltarLoc, level: number): number | null {
    if (!PASSING_ALTAR_LOC_IDS.has(loc.id)) return null;
    if (level !== 0 && loc.id !== 2640 && loc.id !== 3521 && loc.id !== 409 && loc.id !== 4859) return null;
    if (inWilderness(loc.x, loc.z)) return null;
    if (loc.optionsWithIndex?.length) {
        const hit = loc.optionsWithIndex.find(o => PRAY_OPT_RE.test((o.text ?? '').trim()));
        return hit ? hit.opIndex : null;
    }
    if (loc.options?.length) {
        const idx = loc.options.findIndex(o => PRAY_OPT_RE.test((o ?? '').trim()));
        return idx >= 0 ? idx + 1 : null;
    }
    return 1;
}

export function isSafePassingAltarLoc(loc: PassingAltarLoc, level: number): boolean {
    return passingAltarPrayOp(loc, level) !== null;
}

const compareNeed = (have: number, op: string, want: number) =>
    op === '>=' ? have >= want : op === '>' ? have > want : op === '=' ? have === want : op === '<' ? have < want : op === '<=' ? have <= want : false;

export function altarAllowed(altar: PrayerAltar, acct: Account, opts: { allowUnsafe?: boolean } = {}): boolean {
    if (altar.wilderness || inWilderness(altar.x, altar.z)) return false;
    if (!opts.allowUnsafe && !altar.safe) return false;
    const skills = acct.baseSkills ?? acct.skills;
    for (const need of altar.requires ?? []) {
        if ('skill' in need) {
            if ((skills[need.skill] ?? 1) < need.level) return false;
        } else if ('varp' in need) {
            const v = acct.questStages?.[need.varp] ?? acct.varps?.[need.varp];
            if (v !== undefined) {
                if (!compareNeed(v, need.op, need.value)) return false;
            } else {
                const done = acct.unlocks?.includes(`complete:${need.varp}`) === true;
                if (!done) return false;
            }
        }
    }
    return true;
}

const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export interface PickBestAltarOptions {
    altars?: readonly PrayerAltar[];
    stock?: BankStock;
    routeOpts?: RouteOptions;
    allowUnsafe?: boolean;
    maxCost?: number;
    /** Optional next destination after praying: scores each altar by `reachCost + destEst(altar.stand, destination)`. */
    destination?: Tile;
}

export interface PickedAltar {
    altar: PrayerAltar;
    plan: TripPlan;
}

// Each altar's search gets a third of the time left, at least ALTAR_MIN_MS, and a search that spends its share
// ("budget") gives way to the next altar. The ranking counts teleports from anywhere, so a far altar can rank first:
// from 2458,3191 Lumbridge Church took the whole 15 s and 30 s budgets and Ardougne Monastery (0.5 s, cost 193) was
// never tried (hosted run 47494621737, tree-gnome-village).
export const ALTAR_MIN_MS = 2_000;
export const altarShareMs = (remainingMs: number) => Math.min(remainingMs, Math.max(ALTAR_MIN_MS, remainingMs / 3));

export function rankAltarCandidates(
    from: Tile,
    acct: Account,
    opts: PickBestAltarOptions,
): { ranked: { altar: PrayerAltar; est: number; lb: number; destCost: number }[]; suffixMinLb: number[] } | null {
    const pool = (opts.altars ?? PRAYER_ALTARS).filter(a => altarAllowed(a, acct, { allowUnsafe: opts.allowUnsafe }));
    if (pool.length === 0) return null;

    let anywhereTeles: readonly { cost: number; to: Tile }[] = [];
    let fixedTravels: readonly { from: Tile; to: Tile; cost: number }[] = [];
    try {
        const allowed = loadTravel().filter(t => travelAllowed(t, acct));
        anywhereTeles = allowed
            .filter(t => t.from === null)
            .map(t => ({ cost: t.cost, to: t.to }));
        fixedTravels = allowed
            .filter((t): t is typeof t & { from: Tile } => t.from !== null)
            .map(t => ({ from: t.from, to: t.to, cost: t.cost }));
    } catch {
        anywhereTeles = [];
        fixedTravels = [];
    }

    const plane = (t: Tile) => inZanaris(t) ? 2 : t.z >= 6400 ? 1 : 0;
    const planeLb = (a: Tile, b: Tile) =>
        plane(a) === plane(b) ? Math.max(0, cheb(a, b) - 1) : 0;
    // The estimate of a walk between the planes counts an underground tile (z 6400 and up) at its surface z. The lower
    // bound (planeLb) counts it 0, and as the reach of a fixed travel's start it ranked the Kalphite burrow exit
    // (3483,9509 to 3226,3108) as a free way to Lumbridge: from 2527,3413 Lumbridge Church (est 103, route cost 760,
    // 19 to 45 s to search) went before East Ardougne Church (est 105, cost 164, 0.1 s), and the 5 s live pick ended on
    // it (route chains 50054769635 and 50051113099, plan-05-fight-arena).
    const planeEst = (a: Tile, b: Tile) => plane(a) === 2 && plane(b) === 2 ? cheb(a, b) : cheb(surfaceTile(a), surfaceTile(b));
    const dest = opts.destination;
    const entryEst = (p: Tile): number => {
        let best = planeEst(from, p);
        for (const t of anywhereTeles) {
            const d = t.cost + planeEst(t.to, p);
            if (d < best) best = d;
        }
        return best;
    };

    const entryLb = (p: Tile): number => {
        let best = planeLb(from, p);
        for (const t of anywhereTeles) {
            const d = t.cost + planeLb(t.to, p);
            if (d < best) best = d;
        }
        return best;
    };

    let minFixedEntry = Infinity;
    const fixedEntryLbs = fixedTravels.map(ft => {
        const e = entryLb(ft.from);
        if (e + ft.cost < minFixedEntry) minFixedEntry = e + ft.cost;
        return e;
    });
    const fixedEntryEsts = fixedTravels.map(ft => entryEst(ft.from));

    const ranked = pool.map(altar => {
        // The direct walk is counted at its surface distance too. By its raw z, an altar from the Ardougne sewers
        // (2632,9694) was nearer through any quest exit than by the sewer ladder: the Hazeel cult stairs ranked the
        // Monastery (route cost 98) before East Ardougne Church (route cost 30).
        let reachEst = planeEst(from, altar.stand) + (from.level === altar.stand.level ? 0 : 3);
        let reachLb = planeLb(from, altar.stand);
        for (const t of anywhereTeles) {
            const c = t.cost + cheb(t.to, altar.stand) + (t.to.level === altar.stand.level ? 0 : 3);
            if (c < reachEst) reachEst = c;
            const l = t.cost + planeLb(t.to, altar.stand);
            if (l < reachLb) reachLb = l;
        }
        for (let i = 0; i < fixedTravels.length; i++) {
            const ft = fixedTravels[i]!;
            const reach = fixedEntryLbs[i]!;
            const c = fixedEntryEsts[i]! + ft.cost + cheb(ft.to, altar.stand) + (ft.to.level === altar.stand.level ? 0 : 3);
            if (c < reachEst) reachEst = c;
            const l = Math.min(reach, minFixedEntry) + ft.cost + planeLb(ft.to, altar.stand);
            if (l < reachLb) reachLb = l;
        }
        const destCost = dest ? planeEst(altar.stand, dest) + (altar.stand.level === dest.level ? 0 : 3) : 0;
        return { altar, est: reachEst + destCost, lb: reachLb + destCost, destCost };
    }).sort((a, b) => a.est - b.est || a.lb - b.lb);

    const suffixMinLb = new Array<number>(ranked.length);
    for (let i = ranked.length - 1; i >= 0; i--) {
        suffixMinLb[i] = i === ranked.length - 1 ? ranked[i]!.lb : Math.min(ranked[i]!.lb, suffixMinLb[i + 1]!);
    }
    return { ranked, suffixMinLb };
}

/**
 * Evaluates all reachable safe prayer altars via `world.route` (direct, teleports, jewellery,
 * gliders, spirit trees, shortcuts, stairs) with branch-and-bound pruning and returns the
 * lowest-tick-cost `{ altar, plan }` or `null` if none are reachable.
 */
export function pickBestAltar(
    world: Pick<World, 'route'>,
    from: Tile,
    acct: Account,
    opts: PickBestAltarOptions = {},
): PickedAltar | null {
    const prep = rankAltarCandidates(from, acct, opts);
    if (!prep) return null;
    const { ranked, suffixMinLb } = prep;

    const deadline = opts.routeOpts?.deadline ?? performance.now() + 10_000;
    const routeOpts: RouteOptions = { ...opts.routeOpts, deadline };

    let best: PickedAltar | null = null;
    let bestScore = Infinity;
    const reachCap = opts.maxCost ?? Infinity;

    for (let i = 0; i < ranked.length; i++) {
        if (performance.now() >= deadline) break;
        if (best && suffixMinLb[i]! >= bestScore) break;
        const { altar, lb, destCost } = ranked[i]!;
        if (best && lb >= bestScore) continue;
        const bound = Math.min(reachCap, Number.isFinite(bestScore) ? bestScore - destCost : Infinity);
        if (best && bound <= 0) continue;

        const maxCost = Number.isFinite(bound) ? bound : undefined;
        const share = performance.now() + altarShareMs(deadline - performance.now());
        const r = world.route(from, altar.stand, acct, { ...routeOpts, deadline: share, ...(maxCost !== undefined ? { maxCost } : {}) });
        if (r.ok && r.cost <= reachCap && r.cost + destCost < bestScore) {
            bestScore = r.cost + destCost;
            best = { altar, plan: { cost: r.cost, legs: r.legs } };
        }
    }

    if (!best && opts.stock) {
        for (const { altar, destCost } of ranked.slice(0, 6)) {
            if (performance.now() >= deadline) break;
            const bound = Math.min(reachCap, Number.isFinite(bestScore) ? bestScore - destCost : Infinity);
            if (bound <= 0) continue;
            const maxCost = Number.isFinite(bound) ? bound : undefined;
            const out = planTripOutcome(world as World, from, altar.stand, acct, opts.stock, undefined, 2, {
                ...routeOpts,
                ...(maxCost !== undefined ? { maxCost } : {}),
            });
            if (out.plan && out.plan.cost <= reachCap && out.plan.cost + destCost < bestScore) {
                bestScore = out.plan.cost + destCost;
                best = { altar, plan: out.plan };
            } else if (!out.plan && out.reason === 'budget') {
                break;
            }
        }
    }

    return best;
}

/**
 * Off-thread-friendly sibling of `pickBestAltar`: routes altar evaluations through `route-service` /
 * `route-worker` when `world.offThread` or `offThreadRouteWanted()` is enabled, avoiding main-thread
 * 405 MB `buildWorldGraph` construction on live/pooled bots.
 */
export async function pickBestAltarAsync(
    world: Pick<World, 'route'> & { offThread?: boolean },
    from: Tile,
    acct: Account,
    opts: PickBestAltarOptions = {},
): Promise<PickedAltar | null> {
    if (!world.offThread && !offThreadRouteWanted()) {
        return pickBestAltar(world, from, acct, opts);
    }
    const prep = rankAltarCandidates(from, acct, opts);
    if (!prep) return null;
    const { ranked, suffixMinLb } = prep;

    const deadline = opts.routeOpts?.deadline ?? performance.now() + 10_000;
    let best: PickedAltar | null = null;
    let bestScore = Infinity;
    const reachCap = opts.maxCost ?? Infinity;

    // Each search's status and time, printed when no altar is found.
    const tries: { altar: string; status: string; ms: number; cost?: number }[] = [];
    let cold: { stand: Tile; stock?: BankStock } | undefined;
    let compareUntil: number | undefined;
    for (let i = 0; i < ranked.length; i++) {
        const remainingMs = deadline - performance.now();
        if (remainingMs <= 0) break;
        if (best && suffixMinLb[i]! >= bestScore) break;
        const { altar, lb, est, destCost } = ranked[i]!;
        if (best && lb >= bestScore) continue;

        const t0 = performance.now();
        // Once a safe plan beats the remaining estimates, spend at most a quarter tick
        // comparing cached alternatives. Searching for the first route keeps its full budget.
        if (best && est >= bestScore && process.env.IRONMAN_LIVE_STAGE === '1') compareUntil ??= t0 + 100;
        const timeoutMs = compareUntil === undefined ? undefined : Math.floor(compareUntil - t0);
        if (timeoutMs !== undefined && timeoutMs <= 0) break;
        const out = await planTripOffThreadOutcome(from, altar.stand, acct, undefined, altarShareMs(remainingMs), 0, { timeoutMs });
        tries.push({
            altar: altar.name,
            status: out.status,
            ms: Math.round(performance.now() - t0),
            ...(out.status === 'ok' ? { cost: out.plan.cost } : {}),
        });
        if (out.status === 'ok' && out.plan.cost <= reachCap && out.plan.cost + destCost < bestScore) {
            bestScore = out.plan.cost + destCost;
            best = { altar, plan: out.plan };
        } else if (out.status === 'timeout') {
            // A live wait that runs out gives way to the next altar while the pick has time: from 2527,3413 Lumbridge
            // Church took the whole 5 s wait and East Ardougne Church (0.1 s) was never tried (route chain 50055993284).
            // The first altar that timed out is the one handed to the runner when no altar is found.
            cold ??= { stand: altar.stand };
        } else if (out.status === 'unavailable') {
            break;
        }
    }

    if (!best && opts.stock) {
        for (const { altar, destCost } of ranked.slice(0, 6)) {
            const remainingMs = deadline - performance.now();
            if (remainingMs <= 0) break;
            const out = await planTripOffThreadOutcome(from, altar.stand, acct, opts.stock, remainingMs);
            if (out.status === 'ok' && out.plan.cost <= reachCap && out.plan.cost + destCost < bestScore) {
                bestScore = out.plan.cost + destCost;
                best = { altar, plan: out.plan };
            } else if (out.status === 'timeout' || out.status === 'unavailable' || out.status === 'budget') {
                if (out.status === 'timeout') cold = { stand: altar.stand, stock: opts.stock };
                break;
            }
        }
    }

    // A slow comparison cannot invalidate an already usable altar. Hand
    // only an unresolved search to the runner for preparation after logout.
    if (!best && cold) rememberColdTrip(from, cold.stand, acct, cold.stock);
    if (!best) console.log(`ALTAR_PICK_NONE ${JSON.stringify({ from, ...(Number.isFinite(reachCap) ? { maxCost: reachCap } : {}), tries })}`);
    return best;
}
