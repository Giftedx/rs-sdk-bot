import { HERB_CLEAN_SPECS } from './herblore-recipes';

// Chaos druid site choice from the contention a trip sees. Other players at a druid site take the free druids: the
// game refuses an attack on a druid in combat with another player ("Someone else is fighting that."), and the herbs a
// tick fall. A trip counts that from the state of each tick (attachDruidContestMeter) and the Herblore run moves to the
// next site of its list when the measured rate is worse than the next site's rate (chooseContestAwareSite).

export type ContestSite = 'yanille' | 'ardougne' | 'taverley';
export const CONTEST_SITES: readonly ContestSite[] = ['yanille', 'taverley', 'ardougne'];

// Trip ticks a herb at an empty site, bank trips included, at maxed melee. Yanille and Taverley: hosted lockstep
// 2,000-tick runs, seeds 7, 8, 9 (research/combat-measure.md, Herb sources): 38.1-39.5 and 57.5-59.1. Ardougne is an
// estimate, not a measurement: 4 chaos druids against Yanille's 7 at the Yanille rate.
export const UNCONTESTED_TICKS_PER_HERB: Readonly<Record<ContestSite, number>> = {
    yanille: 39,
    taverley: 58,
    ardougne: 70,
};

// The druid area of each site. Yanille: the room behind the lockpick door (runFastDruidRoomLoop roomBounds).
// Taverley: 8 tiles around the taverley_druid spot 2933,9849 (packages/workers/src/combat/melee-gather.ts). Ardougne:
// the tower floor west of its door at 2565,3356 (gatherArdyDruidsTrip).
export const DRUID_SITE_BOUNDS: Readonly<Record<ContestSite, { minX: number; maxX: number; minZ: number; maxZ: number }>> = {
    yanille: { minX: 2607, maxX: 2618, minZ: 9481, maxZ: 9490 },
    taverley: { minX: 2925, maxX: 2941, minZ: 9841, maxZ: 9857 },
    ardougne: { minX: 2556, maxX: 2564, minZ: 3350, maxZ: 3362 },
};

// A switch needs contention, not only a slow sample: refusals at or above this count a 100 site ticks. The live crowded
// Yanille room (6.4 other players a tick) gave 24.7; a site with no other player gives none.
export const CONTESTED_REFUSALS_PER_100 = 8;
// The earliest switch inside a trip comes after this many ticks at the site (about 8 herbs at an empty Yanille).
export const CONTEST_SAMPLE_SITE_TICKS = 300;
// A whole trip with fewer ticks at the site than this is too short to call the site contested.
export const TRIP_END_MIN_SITE_TICKS = 150;
// A site must beat the measured rate by this factor, so one unlucky sample does not move the run.
export const SITE_SWITCH_MARGIN = 1.15;
// Trips for which a contested site keeps its measured rate; after that the run counts it as empty again and goes back.
export const CONTESTED_MEMORY_TRIPS = 3;

const HERB_IDS: ReadonlySet<number> = new Set(HERB_CLEAN_SPECS.flatMap(h => [h.dirty, h.clean]));
const REFUSAL_RE = /someone else is fighting|already under attack/i;

export type DruidContestSummary = {
    site: ContestSite;
    tripTicks: number;
    siteTicks: number;
    refusals: number;
    noFreeTicks: number;
    herbs: number;
    refusalsPer100: number;
    noFreeShare: number;
    ticksPerHerb: number;
};

export type DruidContestTick = {
    tick: number;
    player: { worldX: number; worldZ: number; combatTargetIndex?: number } | null | undefined;
    selfRef: number;
    npcs: readonly { name: string; index: number; x: number; z: number; targetIndex?: number; inCombat?: boolean; hp?: number | null }[];
    messages: readonly { text?: string; observationId?: number; tick?: number }[];
    inventory: readonly { id: number; count: number }[];
};

/**
 * Trip ticks a herb. A trip with no herb yet is at least as slow as its ticks so far and as 4 times the empty site's
 * rate; the switch check and the trip memory both read this one value.
 */
export function zeroYieldAware(site: ContestSite, tripTicks: number, herbs: number): number {
    if (herbs > 0) return tripTicks / herbs;
    return tripTicks > 0 ? Math.max(tripTicks, 4 * UNCONTESTED_TICKS_PER_HERB[site]) : 0;
}

export function createDruidContestCounter(site: ContestSite, startTick: number) {
    const bounds = DRUID_SITE_BOUNDS[site];
    let lastTick = startTick, siteTicks = 0, refusals = 0, noFreeTicks = 0, herbs = 0;
    let prevHerbs: number | null = null;
    let msgCursor = -Infinity;
    let primed = false;
    const inBounds = (x: number, z: number) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
    const observe = (t: DruidContestTick): void => {
        lastTick = Math.max(lastTick, t.tick);
        // Messages before the trip are not the trip's refusals.
        let newest = msgCursor;
        const fresh: string[] = [];
        for (const m of t.messages) {
            const c = m.observationId ?? m.tick ?? -1;
            if (c > msgCursor) {
                if (primed) fresh.push(m.text ?? '');
                if (c > newest) newest = c;
            }
        }
        msgCursor = newest;
        primed = true;
        const p = t.player;
        const here = !!p && inBounds(p.worldX, p.worldZ);
        const held = t.inventory.reduce((n, i) => n + (HERB_IDS.has(i.id) ? Math.max(0, i.count) : 0), 0);
        // A herb is a rise of the herbs held at the site; a drop of junk herbs or a deposit lowers it and counts nothing.
        if (here && prevHerbs !== null && held > prevHerbs) herbs += held - prevHerbs;
        prevHerbs = held;
        if (!here) return;
        siteTicks++;
        refusals += fresh.filter(text => REFUSAL_RE.test(text)).length;
        const free = t.npcs.some(n =>
            /^chaos druid$/i.test(n.name)
            && inBounds(n.x, n.z)
            && n.hp !== 0
            && (n.targetIndex === t.selfRef
                || p!.combatTargetIndex === n.index
                || ((n.targetIndex === undefined || n.targetIndex < 0) && !n.inCombat)),
        );
        if (!free) noFreeTicks++;
    };
    const summary = (): DruidContestSummary => {
        const tripTicks = Math.max(0, lastTick - startTick);
        return {
            site,
            tripTicks,
            siteTicks,
            refusals,
            noFreeTicks,
            herbs,
            refusalsPer100: siteTicks > 0 ? (100 * refusals) / siteTicks : 0,
            noFreeShare: siteTicks > 0 ? noFreeTicks / siteTicks : 0,
            ticksPerHerb: zeroYieldAware(site, tripTicks, herbs),
        };
    };
    return { observe, summary };
}

export type DruidContestCounter = ReturnType<typeof createDruidContestCounter>;

/**
 * The summary of a site that practice counts as crowded (DRUID_CONTEST_FORCE): a refusal in each site tick and at
 * least 4 times the empty site's ticks a herb. A bench has no other players, so this runs the switch path there.
 */
export function forceContested(sum: DruidContestSummary): DruidContestSummary {
    const slow = UNCONTESTED_TICKS_PER_HERB[sum.site] * 4;
    return {
        ...sum,
        refusals: sum.siteTicks,
        refusalsPer100: sum.siteTicks > 0 ? 100 : 0,
        ticksPerHerb: Math.max(sum.ticksPerHerb, slow),
    };
}

/** True when the summary shows other players taking the site's druids. */
export function isSiteContested(sum: Pick<DruidContestSummary, 'siteTicks' | 'refusalsPer100'>, minSiteTicks = CONTEST_SAMPLE_SITE_TICKS): boolean {
    return sum.siteTicks >= minSiteTicks && sum.refusalsPer100 >= CONTESTED_REFUSALS_PER_100;
}

export type SiteMemory = Partial<Record<ContestSite, { ticksPerHerb: number; untilTrip: number }>>;

/** The expected trip ticks a herb at `site` for trip `trip`: its measured rate while remembered, else the empty rate. */
export function expectedTicksPerHerb(site: ContestSite, memory: SiteMemory, trip: number): number {
    const m = memory[site];
    return m && trip < m.untilTrip ? m.ticksPerHerb : UNCONTESTED_TICKS_PER_HERB[site];
}

/** Records a finished or cut trip: a contested site keeps its measured rate for CONTESTED_MEMORY_TRIPS trips. */
export function rememberSiteTrip(memory: SiteMemory, sum: DruidContestSummary, trip: number, minSiteTicks = TRIP_END_MIN_SITE_TICKS): SiteMemory {
    const next = { ...memory };
    if (isSiteContested(sum, minSiteTicks)) {
        const measured = sum.ticksPerHerb > 0 ? sum.ticksPerHerb : UNCONTESTED_TICKS_PER_HERB[sum.site];
        next[sum.site] = { ticksPerHerb: Math.max(measured, UNCONTESTED_TICKS_PER_HERB[sum.site]), untilTrip: trip + CONTESTED_MEMORY_TRIPS };
    } else if (sum.siteTicks > 0) {
        delete next[sum.site];
    }
    return next;
}

/**
 * The first eligible site of the list that is not remembered as contested. When every eligible site is contested, the
 * one with the fewest measured ticks a herb.
 */
export function chooseContestAwareSite(o: {
    order: readonly ContestSite[];
    eligible: (site: ContestSite) => boolean;
    memory: SiteMemory;
    trip: number;
}): ContestSite | undefined {
    const eligible = o.order.filter(site => o.eligible(site));
    const open = eligible.find(site => !((o.memory[site]?.untilTrip ?? -Infinity) > o.trip));
    if (open) return open;
    let best: ContestSite | undefined;
    let bestTicks = Infinity;
    for (const site of eligible) {
        const t = expectedTicksPerHerb(site, o.memory, o.trip);
        if (t < bestTicks) {
            best = site;
            bestTicks = t;
        }
    }
    return best;
}

/**
 * True when a trip in progress should end now: the site is contested after the sample, and another eligible site of
 * the list is expected to beat the measured rate by SITE_SWITCH_MARGIN.
 */
export function shouldLeaveContestedSite(o: {
    sum: DruidContestSummary;
    order: readonly ContestSite[];
    eligible: (site: ContestSite) => boolean;
    memory: SiteMemory;
    trip: number;
}): { leave: boolean; to?: ContestSite; altTicksPerHerb?: number } {
    if (!isSiteContested(o.sum)) return { leave: false };
    const measured = o.sum.ticksPerHerb;
    let to: ContestSite | undefined;
    let altTicks = Infinity;
    for (const site of o.order) {
        if (site === o.sum.site || !o.eligible(site)) continue;
        const t = expectedTicksPerHerb(site, o.memory, o.trip);
        if (t < altTicks) {
            to = site;
            altTicks = t;
        }
    }
    if (!to || !(measured > altTicks * SITE_SWITCH_MARGIN)) return { leave: false };
    return { leave: true, to, altTicksPerHerb: altTicks };
}

/** Parses DRUID_SITE: one site, an ordered comma list, or `auto` (every site, fastest empty rate first). */
export function parseDruidSiteList(raw: string | undefined): ContestSite[] | undefined {
    const text = raw?.trim().toLowerCase();
    if (!text) return undefined;
    if (text === 'auto') return [...CONTEST_SITES];
    const parts = text.split(',').map(p => p.trim()).filter(Boolean);
    const out: ContestSite[] = [];
    for (const p of parts) {
        if (!(CONTEST_SITES as readonly string[]).includes(p)) throw Error(`invalid druid site ${p} (yanille|taverley|ardougne|auto)`);
        if (!out.includes(p as ContestSite)) out.push(p as ContestSite);
    }
    return out.length ? out : undefined;
}

type MeterSession = {
    tick(): number;
    onTick(cb: () => void): () => void;
    client?: unknown;
    sdk: { getState(): any; getInventory(): readonly { id: number; count: number }[] };
};

/** Counts the contention of one trip at `site` from the state of each tick until stop(). */
export function attachDruidContestMeter(s: MeterSession, site: ContestSite) {
    const counter = createDruidContestCounter(site, s.tick());
    const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const selfRef = selfSlot !== undefined && Number.isSafeInteger(selfSlot) ? 32768 + selfSlot : -1;
    const read = () => {
        const st = s.sdk.getState();
        const p = st?.player;
        counter.observe({
            tick: s.tick(),
            player: p ? { worldX: p.worldX, worldZ: p.worldZ, combatTargetIndex: p.combat?.targetType === 'npc' ? p.combat.targetIndex : undefined } : null,
            selfRef,
            npcs: st?.nearbyNpcs ?? [],
            messages: st?.gameMessages ?? [],
            inventory: s.sdk.getInventory() ?? [],
        });
    };
    read();
    const off = s.onTick(read);
    return {
        summary: counter.summary,
        stop: () => {
            off();
            return counter.summary();
        },
    };
}

/** The DRUID_SITE_SWITCH log line of one site decision. */
export function formatSiteSwitch(o: {
    reason: 'early' | 'trip-end' | 'choose';
    from?: ContestSite;
    to: ContestSite;
    sum?: DruidContestSummary;
    expected: number;
    tick: number;
}): string {
    const sum = o.sum;
    return 'DRUID_SITE_SWITCH ' + JSON.stringify({
        reason: o.reason,
        from: o.from ?? null,
        to: o.to,
        tick: o.tick,
        expectedTicksPerHerb: Math.round(o.expected * 10) / 10,
        ...(sum ? {
            tripTicks: sum.tripTicks,
            siteTicks: sum.siteTicks,
            herbs: sum.herbs,
            refusals: sum.refusals,
            refusalsPer100: Math.round(sum.refusalsPer100 * 10) / 10,
            noFreeShare: Math.round(sum.noFreeShare * 100) / 100,
            ticksPerHerb: Number.isFinite(sum.ticksPerHerb) ? Math.round(sum.ticksPerHerb * 10) / 10 : null,
        } : {}),
    });
}
