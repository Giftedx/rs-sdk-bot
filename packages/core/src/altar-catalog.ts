import { inWilderness } from './danger/catalog';
import { loadTravel, travelAllowed, type TravelNeed } from './travel';
import { planTripOutcome, type BankStock, type TripPlan } from './trip';
import type { Account, RouteOptions, Tile, World } from './world';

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
export const PASSING_ALTAR_LOC_IDS: ReadonlySet<number> = new Set([61, 409, 410, 411, 2640, 3521, 4859]);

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
}

export interface PickedAltar {
    altar: PrayerAltar;
    plan: TripPlan;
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
    const pool = (opts.altars ?? PRAYER_ALTARS).filter(a => altarAllowed(a, acct, { allowUnsafe: opts.allowUnsafe }));
    if (pool.length === 0) return null;

    let anywhereTeles: readonly { cost: number; to: Tile }[] = [];
    try {
        anywhereTeles = loadTravel()
            .filter(t => t.from === null && travelAllowed(t, acct))
            .map(t => ({ cost: t.cost, to: t.to }));
    } catch {
        anywhereTeles = [];
    }

    const estimateCost = (altar: PrayerAltar): number => {
        const directEst = from.level === altar.stand.level ? cheb(from, altar.stand) : cheb(from, altar.stand) + 12;
        let bestEst = directEst;
        for (const t of anywhereTeles) {
            const d = t.cost + cheb(t.to, altar.stand) + (t.to.level === altar.stand.level ? 0 : 12);
            if (d < bestEst) bestEst = d;
        }
        return bestEst;
    };

    const ranked = [...pool].sort((a, b) => estimateCost(a) - estimateCost(b));
    let best: PickedAltar | null = null;
    let bestCost = opts.maxCost ?? Infinity;

    for (const altar of ranked) {
        if (opts.routeOpts?.deadline !== undefined && performance.now() >= opts.routeOpts.deadline) break;
        const est = estimateCost(altar);
        if (best && est >= bestCost) break;

        const maxCost = Number.isFinite(bestCost) ? bestCost : undefined;
        const r = world.route(from, altar.stand, acct, { ...opts.routeOpts, ...(maxCost !== undefined ? { maxCost } : {}) });
        if (r.ok && r.cost < bestCost) {
            bestCost = r.cost;
            best = { altar, plan: { cost: r.cost, legs: r.legs } };
        }
    }

    if (!best && opts.stock) {
        for (const altar of ranked.slice(0, 6)) {
            if (opts.routeOpts?.deadline !== undefined && performance.now() >= opts.routeOpts.deadline) break;
            const maxCost = Number.isFinite(bestCost) ? bestCost : undefined;
            const out = planTripOutcome(world as World, from, altar.stand, acct, opts.stock, undefined, 2, {
                ...opts.routeOpts,
                ...(maxCost !== undefined ? { maxCost } : {}),
            });
            if (out.plan && out.plan.cost < bestCost) {
                bestCost = out.plan.cost;
                best = { altar, plan: out.plan };
            }
        }
    }

    return best;
}
