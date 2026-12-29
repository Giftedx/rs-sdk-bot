import type { RosterRow } from '../../../core/src/roster-feed';
import { playersIn, readWorldRoster } from '../../../core/src/site-census';
import { isLiveWorld } from '../../../core/src/websocket-proxy';
import { censusTicksPerHerb, CONTEST_SITES, DRUID_SPAWNS, type ContestSite, type SiteCensus } from './druid-site-contest';

// The players at each chaos druid spawn group, read from the public world feed (`/worldfeed` roster rows: slot, name,
// x, z, level, combat). The feed needs no login, so a census costs no logged-in tick of any account: an account waits
// offline until a site is free, then logs in to it.

export type CensusSite = ContestSite | 'yanille-north' | 'edgeville';

// Every chaos druid (npc 181) and chaos druid warrior (npc 193) spawn of the server (`maps/*.jm2` NPC sections), with
// 2 tiles of margin. yanille: 7 druids in the lockpick room (m40_148). yanille-north: 4 druids at 2613-2616,9521-9525
// and 9 warriors at 2576-2598,9497-9508 past the agility obstacles (m40_148; warriors respawnrate 100, hitpoints 40,
// yanille.npc). taverley: 6 druids (m45_153). ardougne: 4 druids on the tower ground floor (m40_52). edgeville: 11
// druids past the Wilderness gate at 3104-3115,9925-9943 (m48_155), Wilderness level 1 to 3.
export const DRUID_CENSUS_SITES: Readonly<Record<CensusSite, { minX: number; maxX: number; minZ: number; maxZ: number; level: number; druids: number }>> = {
    yanille: { minX: 2607, maxX: 2618, minZ: 9481, maxZ: 9490, level: 0, druids: DRUID_SPAWNS.yanille },
    'yanille-north': { minX: 2574, maxX: 2618, minZ: 9495, maxZ: 9527, level: 0, druids: 13 },
    taverley: { minX: 2925, maxX: 2941, minZ: 9841, maxZ: 9857, level: 0, druids: DRUID_SPAWNS.taverley },
    ardougne: { minX: 2556, maxX: 2564, minZ: 3350, maxZ: 3362, level: 0, druids: DRUID_SPAWNS.ardougne },
    edgeville: { minX: 3102, maxX: 3117, minZ: 9923, maxZ: 9945, level: 0, druids: DRUID_SPAWNS.edgeville },
};
export const CENSUS_SITES = Object.keys(DRUID_CENSUS_SITES) as CensusSite[];

// A site counts as free with at most this many other players. Hosted lockstep, 2,000 ticks, two maxed accounts at one
// site (extra:druid-contest-*, run 47434170262): 192-201 kills together at Yanille and 140-143 at Taverley, about 15
// percent fewer kills each than alone. The live crowds of 3.4 to 14.3 other players gave 80 to 501 ticks a herb.
export const FREE_MAX_OTHERS = 1;
// Samples in a row that must show a site free before an account logs in: a player who walks through counts once.
export const FREE_CONSECUTIVE_SAMPLES = 2;

export type DruidCensus = Record<CensusSite, string[]>;

/** The names of the players at each druid site. `exclude` holds lower-case names that do not count (own accounts). */
export function censusDruidSites(rows: readonly RosterRow[], exclude: ReadonlySet<string> = new Set()): DruidCensus {
    return Object.fromEntries(CENSUS_SITES.map(site => [site, playersIn(rows, DRUID_CENSUS_SITES[site], exclude)])) as DruidCensus;
}

/** The sites of `order` with at most `maxOthers` players in every one of the last `consecutive` censuses. */
export function freeSites<S extends CensusSite>(
    history: readonly DruidCensus[],
    order: readonly S[],
    maxOthers = FREE_MAX_OTHERS,
    consecutive = FREE_CONSECUTIVE_SAMPLES,
): S[] {
    if (consecutive < 1 || history.length < consecutive) return [];
    const last = history.slice(-consecutive);
    return order.filter(site => last.every(c => c[site].length <= maxOthers));
}

/** Parses a comma list of census sites; `all` gives every site, `worker` the sites the druid worker can train at. */
export function parseCensusSites(raw: string | undefined): CensusSite[] {
    const text = raw?.trim().toLowerCase();
    if (!text || text === 'worker') return [...CONTEST_SITES];
    if (text === 'all') return [...CENSUS_SITES];
    const out: CensusSite[] = [];
    for (const p of text.split(',').map(s => s.trim()).filter(Boolean)) {
        if (!(CENSUS_SITES as readonly string[]).includes(p)) throw Error(`invalid census site ${p} (${CENSUS_SITES.join('|')}|all|worker)`);
        if (!out.includes(p as CensusSite)) out.push(p as CensusSite);
    }
    return out;
}

/**
 * `order` with the sites of fewest expected trip ticks a herb first: the empty rate grown by the other players a druid
 * spawn (censusTicksPerHerb), so a small site with a few players ranks below a large site with a few more. Equal rates
 * keep the list order. On the live server every site holds a bot farm around the clock (census of 115 samples in 4
 * hours: Yanille median 6 others, Edgeville 3, Taverley 11).
 */
export function orderSitesByCensus<S extends ContestSite>(order: readonly S[], census: DruidCensus): S[] {
    return order
        .map((site, i) => ({ site, i, t: censusTicksPerHerb(site, census[site].length) }))
        .sort((a, b) => a.t - b.t || a.i - b.i)
        .map(e => e.site);
}

/** One full roster of the live world feed (core/src/site-census.ts). */
export { readWorldRoster };

/**
 * The druid worker's site list for a run on the live server, ordered by a census taken before the login (a census
 * costs no logged-in tick), and the other players of each site. A practice server, a single site or a feed failure
 * keeps `sites` as given and returns no census.
 */
export async function liveDruidSiteCensus<S extends ContestSite>(
    account: string,
    sites: readonly S[],
    server: string | undefined,
    read: () => Promise<RosterRow[]> = () => readWorldRoster(),
    log: (line: string) => void = l => console.log(l),
): Promise<{ order: S[]; others?: SiteCensus['others'] }> {
    if (sites.length < 2 || !isLiveWorld(server)) return { order: [...sites] };
    try {
        const census = censusDruidSites(await read(), new Set([account.toLowerCase()]));
        const order = orderSitesByCensus(sites, census);
        const others = Object.fromEntries(sites.map(s => [s, census[s].length])) as SiteCensus['others'];
        const expected = Object.fromEntries(sites.map(s => [s, Math.round(censusTicksPerHerb(s, census[s].length) * 10) / 10]));
        log('DRUID_SITE_CENSUS ' + JSON.stringify({ order, others, expectedTicksPerHerb: expected }));
        return { order, others };
    } catch (e) {
        log('DRUID_SITE_CENSUS ' + JSON.stringify({ order: sites, error: String(e) }));
        return { order: [...sites] };
    }
}

/** The other players at the druid sites, for a run that picks a site while it plays: the last census and what it saw itself. */
export interface DruidCrowdWatch<S extends ContestSite> {
    /** Starts a census and returns at once. */
    refresh(): void;
    pending(): boolean;
    /** The account stands at `site` and counts the others there. A census that is under way does not replace the count. */
    seen(site: S, others: number): void;
    others(): Partial<Record<S, number>>;
}
export function druidCrowdWatch<S extends ContestSite>(census: () => Promise<{ others?: SiteCensus['others'] }>): DruidCrowdWatch<S> {
    let others: Partial<Record<S, number>> = {}, seen: Partial<Record<S, number>> = {}, running = 0;
    return {
        refresh() {
            if (running) return;
            running++;
            seen = {};
            void census().then(r => { if (r.others) others = { ...r.others as Partial<Record<S, number>>, ...seen }; }, () => {}).finally(() => { running--; });
        },
        pending: () => running > 0,
        seen(site, n) { seen[site] = n; others = { ...others, [site]: n }; },
        others: () => others,
    };
}
