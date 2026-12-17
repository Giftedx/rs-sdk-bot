import { HERB_CLEAN_SPECS } from './herblore-recipes';

// Chaos druid site choice from the contention a trip sees. Other players at a druid site take the free druids: the
// game refuses an attack on a druid in combat with another player ("Someone else is fighting that."), and the herbs a
// tick fall. A trip counts that from the state of each tick (attachDruidContestMeter) and the Herblore run moves to the
// next site of its list when the measured rate is worse than the next site's rate (chooseContestAwareSite).

export type ContestSite = 'yanille' | 'ardougne' | 'taverley' | 'edgeville';
export const CONTEST_SITES: readonly ContestSite[] = ['yanille', 'edgeville', 'taverley', 'ardougne'];

// Trip ticks a herb at an empty site, bank trips included, at maxed melee. Yanille and Taverley: hosted lockstep
// 2,000-tick runs, seeds 7, 8, 9 (research/combat-measure.md, Herb sources): 38.1-39.5 and 57.5-59.1. Edgeville: two
// whole trips of this worker from the Edgeville bank, hosted lockstep seeds 7, 8, 9 (extra:herb-druids-edgeville, run
// 48937140341): 51.8, 36.4 and 45.3. Ardougne is an estimate, not a measurement: 4 chaos druids against Yanille's 7 at the Yanille
// rate.
export const UNCONTESTED_TICKS_PER_HERB: Readonly<Record<ContestSite, number>> = {
    yanille: 39,
    taverley: 58,
    edgeville: 45,
    ardougne: 70,
};

// Chaos druid (npc 181) spawns of each site, from the server maps' NPC sections: Yanille 7 (m40_148, the lockpick
// room), Taverley 6 (m45_153), Ardougne 4 (m40_52), Edgeville 11 (m48_155).
export const DRUID_SPAWNS: Readonly<Record<ContestSite, number>> = {
    yanille: 7,
    taverley: 6,
    ardougne: 4,
    edgeville: 11,
};

// A census of other players makes a site's trip ticks a herb grow by this fraction of the empty rate for each other
// player a druid spawn. Least-squares fit through 0 of (live ticks a herb / empty rate - 1) against (other players /
// spawns) over 36 live IronKilt plan-72-herb-druids trips (.practice/swarm-logs/IronKilt.log DRUID_TRIP: Yanille 143.3
// ticks a herb, Edgeville 85.8, Taverley 131.2, Ardougne 324.1): 1.6 with the census medians of 115 samples
// (research/ironman-run-lessons.md: Yanille 6, Edgeville 3, Taverley 11, Ardougne 4), 1.2 with the census of the next
// restart (Yanille 7, Edgeville 5, Taverley 14, Ardougne 3). Taverley is the outlier of the fit: more players a druid
// than Yanille, fewer ticks a herb.
export const CENSUS_COST_PER_PLAYER_PER_DRUID = 1.4;

/** Other players at each site from one world-feed census taken at game tick `tick` (druid-site-census.ts). */
export type SiteCensus = { others: Partial<Record<ContestSite, number>>; tick?: number };

/** Trip ticks a herb at `site` with `others` other players there: the empty rate when no count is known. */
export function censusTicksPerHerb(site: ContestSite, others: number | undefined): number {
    const empty = UNCONTESTED_TICKS_PER_HERB[site];
    if (others === undefined || !(others > 0)) return empty;
    return empty * (1 + CENSUS_COST_PER_PLAYER_PER_DRUID * others / DRUID_SPAWNS[site]);
}

// The druid area of each site. Yanille: the room behind the lockpick door (runFastDruidRoomLoop roomBounds).
// Taverley: 8 tiles around the taverley_druid spot 2933,9849 (packages/workers/src/combat/melee-gather.ts). Ardougne:
// the tower floor west of its door at 2565,3356 (gatherArdyDruidsTrip). Edgeville: the 11 druids at 3104-3115,9925-9943
// past the Edgeville dungeon's Wilderness gate (maps/m48_155.jm2) with 2 tiles of margin, the census bounds of the site
// (druid-site-census.ts).
export const DRUID_SITE_BOUNDS: Readonly<Record<ContestSite, { minX: number; maxX: number; minZ: number; maxZ: number }>> = {
    yanille: { minX: 2607, maxX: 2618, minZ: 9481, maxZ: 9490 },
    taverley: { minX: 2925, maxX: 2941, minZ: 9841, maxZ: 9857 },
    ardougne: { minX: 2556, maxX: 2564, minZ: 3350, maxZ: 3362 },
    edgeville: { minX: 3102, maxX: 3117, minZ: 9923, maxZ: 9945 },
};

// A switch needs contention, not only a slow sample: "Someone else is fighting that." refusals at or above this count a
// 100 site ticks. A site with no other player gives 0: hosted bench extra:herb-druids-edgeville seeds 7, 8, 9 (run
// 49089913650), 12 trips. The live trip counts held both refusal messages; the account's own "already under attack"
// window alone gave 2.7 to 6.4 a 100 site ticks on the bench with no other players (run 48937140341), so the crowded
// live Yanille (18.7 to 34.3), Taverley (29.0, 30.7) and Ardougne (14.8, 19.5) trips hold at least 8.4 of the other
// refusal. 4 keeps those above the line by about 2 times and lets a site with a stray refusal or two stay.
export const CONTESTED_REFUSALS_PER_100 = 4;
// The earliest switch inside a trip comes after this many ticks at the site (about 8 herbs at an empty Yanille).
export const CONTEST_SAMPLE_SITE_TICKS = 300;
// A whole trip with fewer ticks at the site than this is too short to call the site contested.
export const TRIP_END_MIN_SITE_TICKS = 150;
// A site must beat the measured rate by this factor, so one unlucky sample does not move the run.
export const SITE_SWITCH_MARGIN = 1.15;
// Trips for which a contested site keeps its measured rate while another eligible site is not known as contested; after
// that the run counts it as empty again and can go back.
export const CONTESTED_MEMORY_TRIPS = 3;
// When every eligible site was measured contested within this many ticks, each keeps its measured rate and the run
// stays at the best of them: memory expiry alone does not move it back to an empty-site guess. The same druid farm
// (Bennettsw*, Steve0*, Yew063) held the Yanille room in two IronHaggis tick records 55 minutes (about 5,500 ticks)
// apart; 6,000 ticks re-probes a crowded site about once an hour, which costs one walk (SITE_SWITCH_TRAVEL_TICKS) and
// one sample (CONTEST_SAMPLE_SITE_TICKS), about 8 percent of the hour.
export const CONTESTED_MEMORY_ALL_TICKS = 6000;
// Extra ticks a site switch walks against a trip back to the same site. IronHaggis live tick record: Yanille bank to the
// Taverley druids 202 ticks and Falador west bank to the Ardougne druids 234 ticks, against 26 from the Yanille bank to
// the Yanille room.
export const SITE_SWITCH_TRAVEL_TICKS = 200;
// Trip tick cap at each site (runHerbloreDruids): the ticks a switch's walk is spread over.
export const SITE_TRIP_TICKS: Readonly<Record<ContestSite, number>> = {
    yanille: 3500,
    taverley: 2200,
    edgeville: 2200,
    ardougne: 1500,
};

const HERB_IDS: ReadonlySet<number> = new Set(HERB_CLEAN_SPECS.flatMap(h => [h.dirty, h.clean]));
// Another player on the clicked druid. "I'm already under attack!" is the account's own combat window (an NPC hit it in
// the last 8 ticks, druid-loop-steps.ts), so it does not measure the site's crowd.
const REFUSAL_RE = /someone else is fighting/i;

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

// `tick` is the game tick of the measurement; an entry without one never ages out by ticks.
export type SiteMemory = Partial<Record<ContestSite, { ticksPerHerb: number; untilTrip: number; tick?: number }>>;

/**
 * The eligible sites and the game tick of a decision: needed to see whether every site is known as contested. `census`
 * gives the rate of a site with no measured rate.
 */
export type SiteScope = { sites: readonly ContestSite[]; tick?: number; census?: SiteCensus };

function recentEntry(m: SiteMemory[ContestSite], tick: number | undefined): boolean {
    return !!m && (tick === undefined || m.tick === undefined || tick - m.tick < CONTESTED_MEMORY_ALL_TICKS);
}

/** The census of the scope while it is younger than CONTESTED_MEMORY_ALL_TICKS: a crowd changes in about an hour. */
function freshCensus(scope: SiteScope | undefined): SiteCensus | undefined {
    const c = scope?.census;
    if (!c) return undefined;
    return scope!.tick === undefined || c.tick === undefined || scope!.tick - c.tick < CONTESTED_MEMORY_ALL_TICKS ? c : undefined;
}

/** The rate of a site with no measured rate: from a fresh census, else the empty rate. */
function priorTicksPerHerb(site: ContestSite, scope: SiteScope | undefined): number {
    return censusTicksPerHerb(site, freshCensus(scope)?.others[site]);
}

/** True when each site of the scope was measured contested within CONTESTED_MEMORY_ALL_TICKS. */
export function everySiteContested(memory: SiteMemory, scope: SiteScope): boolean {
    return scope.sites.length > 0 && scope.sites.every(site => recentEntry(memory[site], scope.tick));
}

/**
 * The expected trip ticks a herb at `site` for trip `trip`: its measured rate while remembered, else the rate of the
 * scope's census (censusTicksPerHerb), else the empty rate. With a scope in which every site is contested, each site
 * keeps its measured rate past CONTESTED_MEMORY_TRIPS.
 */
export function expectedTicksPerHerb(site: ContestSite, memory: SiteMemory, trip: number, scope?: SiteScope): number {
    const m = memory[site];
    if (!m) return priorTicksPerHerb(site, scope);
    if (scope && everySiteContested(memory, scope)) return m.ticksPerHerb;
    return trip < m.untilTrip && recentEntry(m, scope?.tick) ? m.ticksPerHerb : priorTicksPerHerb(site, scope);
}

/**
 * Trip ticks a herb at `to` with the walk of a switch from `from` spread over one trip there: a trip of H ticks at
 * rate r brings H / r herbs for H + W ticks.
 */
export function withSwitchTravel(ticksPerHerb: number, from: ContestSite | undefined, to: ContestSite, herbsLeft?: number): number {
    if (!from || from === to) return ticksPerHerb;
    const tripTicks = herbsLeft === undefined ? SITE_TRIP_TICKS[to] : Math.min(SITE_TRIP_TICKS[to], Math.max(1, herbsLeft) * ticksPerHerb);
    return ticksPerHerb * (1 + SITE_SWITCH_TRAVEL_TICKS / tripTicks);
}

/**
 * Records a finished or cut trip at game tick `tick`: a contested site keeps its measured rate for
 * CONTESTED_MEMORY_TRIPS trips, or longer while every site is contested (expectedTicksPerHerb).
 */
export function rememberSiteTrip(
    memory: SiteMemory,
    sum: DruidContestSummary,
    trip: number,
    minSiteTicks = TRIP_END_MIN_SITE_TICKS,
    tick?: number,
): SiteMemory {
    const next = { ...memory };
    if (isSiteContested(sum, minSiteTicks)) {
        const measured = sum.ticksPerHerb > 0 ? sum.ticksPerHerb : UNCONTESTED_TICKS_PER_HERB[sum.site];
        next[sum.site] = {
            ticksPerHerb: Math.max(measured, UNCONTESTED_TICKS_PER_HERB[sum.site]),
            untilTrip: trip + CONTESTED_MEMORY_TRIPS,
            ...(tick !== undefined ? { tick } : {}),
        };
    } else if (sum.siteTicks > 0) {
        delete next[sum.site];
    }
    return next;
}

/**
 * Records a trip that a player who could attack the account ended at game tick `tick`: the site counts as contested at
 * 4 times its empty rate for CONTESTED_MEMORY_TRIPS trips, so the next trip goes to another eligible site if one exists.
 */
export function rememberSiteDanger(memory: SiteMemory, site: ContestSite, trip: number, tick?: number): SiteMemory {
    const prev = memory[site]?.ticksPerHerb ?? 0;
    return {
        ...memory,
        [site]: {
            ticksPerHerb: Math.max(prev, 4 * UNCONTESTED_TICKS_PER_HERB[site]),
            untilTrip: trip + CONTESTED_MEMORY_TRIPS,
            ...(tick !== undefined ? { tick } : {}),
        },
    };
}

/**
 * The census after a trip: a whole trip that measured its site not contested (isSiteContested over at least
 * TRIP_END_MIN_SITE_TICKS) sets that site's count to 0, so the empty rate replaces the crowd the census saw.
 */
export function censusAfterTrip(census: SiteCensus | undefined, sum: DruidContestSummary): SiteCensus | undefined {
    if (!census || sum.siteTicks < TRIP_END_MIN_SITE_TICKS || isSiteContested(sum, TRIP_END_MIN_SITE_TICKS)) return census;
    return { ...census, others: { ...census.others, [sum.site]: 0 } };
}

/**
 * The site of the next trip. With no site before (`from` unset), no fresh census and an eligible site not known as
 * contested: the first such site of the list. Else the eligible site with the fewest expected ticks a herb, the walk of
 * a switch from `from` included; the list order breaks a tie. While every eligible site is contested the run stays at
 * the best measured one.
 */
export function chooseContestAwareSite(o: {
    order: readonly ContestSite[];
    eligible: (site: ContestSite) => boolean;
    memory: SiteMemory;
    trip: number;
    tick?: number;
    from?: ContestSite;
    herbsLeft?: number;
    census?: SiteCensus;
}): ContestSite | undefined {
    const sites = o.order.filter(site => o.eligible(site));
    const scope: SiteScope = { sites, tick: o.tick, census: o.census };
    const expected = (site: ContestSite) => expectedTicksPerHerb(site, o.memory, o.trip, scope);
    if (!o.from && !freshCensus(scope) && !everySiteContested(o.memory, scope)) {
        const open = sites.find(site => {
            const m = o.memory[site];
            return !(m && o.trip < m.untilTrip && recentEntry(m, o.tick));
        });
        if (open) return open;
    }
    let best: ContestSite | undefined;
    let bestTicks = Infinity;
    for (const site of sites) {
        // Charge the full walk to the remaining herbs of a short finishing trip.
        // Keep the usual switch decision after any dangerous or contested trip.
        const t = withSwitchTravel(expected(site), o.from, site, o.from && !o.memory[o.from] ? o.herbsLeft : undefined);
        if (t < bestTicks) {
            best = site;
            bestTicks = t;
        }
    }
    return best;
}

/**
 * True when a trip in progress should end now: the site is contested after the sample, and another eligible site of
 * the list, with the walk there spread over one trip, is expected to beat the measured rate by SITE_SWITCH_MARGIN.
 * `altTicksPerHerb` is that site's expected rate without the walk.
 */
export function shouldLeaveContestedSite(o: {
    sum: DruidContestSummary;
    order: readonly ContestSite[];
    eligible: (site: ContestSite) => boolean;
    memory: SiteMemory;
    trip: number;
    tick?: number;
    census?: SiteCensus;
}): { leave: boolean; to?: ContestSite; altTicksPerHerb?: number } {
    if (!isSiteContested(o.sum)) return { leave: false };
    const measured = o.sum.ticksPerHerb;
    // The site in progress counts as contested at its measured rate in this decision.
    const memory: SiteMemory = { ...o.memory, [o.sum.site]: { ticksPerHerb: measured, untilTrip: o.trip + 1, ...(o.tick !== undefined ? { tick: o.tick } : {}) } };
    const scope: SiteScope = { sites: o.order.filter(site => o.eligible(site)), tick: o.tick, census: o.census };
    let to: ContestSite | undefined;
    let altTicks = Infinity;
    let altCost = Infinity;
    for (const site of scope.sites) {
        if (site === o.sum.site) continue;
        const t = expectedTicksPerHerb(site, memory, o.trip, scope);
        const cost = withSwitchTravel(t, o.sum.site, site);
        if (cost < altCost) {
            to = site;
            altTicks = t;
            altCost = cost;
        }
    }
    if (!to || !(measured > altCost * SITE_SWITCH_MARGIN)) return { leave: false };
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
        if (!(CONTEST_SITES as readonly string[]).includes(p)) throw Error(`invalid druid site ${p} (${CONTEST_SITES.join('|')}|auto)`);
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

/** The DRUID_TRIP log line of one trip: its site, ticks, herbs and the danger that ended it. */
export function formatDruidTrip(sum: DruidContestSummary, trip: number, danger: string | null = null): string {
    return 'DRUID_TRIP ' + JSON.stringify({
        site: sum.site,
        trip,
        tripTicks: sum.tripTicks,
        siteTicks: sum.siteTicks,
        herbs: sum.herbs,
        ticksPerHerb: sum.herbs > 0 ? Math.round((sum.tripTicks / sum.herbs) * 10) / 10 : null,
        refusals: sum.refusals,
        danger,
    });
}
