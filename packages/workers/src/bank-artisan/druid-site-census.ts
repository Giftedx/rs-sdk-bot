import { RosterFeed, type RosterRow } from '../../../core/src/roster-feed';
import { gameDialAddress, installGameWebSocketProxy, LIVE_SERVER } from '../../../core/src/websocket-proxy';
import { CONTEST_SITES, type ContestSite } from './druid-site-contest';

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
    yanille: { minX: 2607, maxX: 2618, minZ: 9481, maxZ: 9490, level: 0, druids: 7 },
    'yanille-north': { minX: 2574, maxX: 2618, minZ: 9495, maxZ: 9527, level: 0, druids: 13 },
    taverley: { minX: 2925, maxX: 2941, minZ: 9841, maxZ: 9857, level: 0, druids: 6 },
    ardougne: { minX: 2556, maxX: 2564, minZ: 3350, maxZ: 3362, level: 0, druids: 4 },
    edgeville: { minX: 3102, maxX: 3117, minZ: 9923, maxZ: 9945, level: 0, druids: 11 },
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
    const out = Object.fromEntries(CENSUS_SITES.map(site => [site, [] as string[]])) as DruidCensus;
    for (const [, name, x, z, level] of rows) {
        if (exclude.has(String(name).toLowerCase())) continue;
        for (const site of CENSUS_SITES) {
            const b = DRUID_CENSUS_SITES[site];
            if (level === b.level && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) out[site].push(String(name));
        }
    }
    for (const site of CENSUS_SITES) out[site].sort();
    return out;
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
 * `order` with the sites of fewest other players first; sites with equal counts keep their order. A new account has
 * no site memory, so the druid worker starts at the first site of its list: on the live server every site holds a
 * bot farm around the clock (census of 115 samples in 4 hours: Yanille median 6 others, Edgeville 3, Taverley 11).
 */
export function orderSitesByCensus<S extends CensusSite>(order: readonly S[], census: DruidCensus): S[] {
    return order.map((site, i) => ({ site, i, n: census[site].length })).sort((a, b) => a.n - b.n || a.i - b.i).map(e => e.site);
}

/** One full roster of the live world feed. It needs no login. Throws after `timeoutMs`. */
export function readWorldRoster(timeoutMs = 15_000): Promise<RosterRow[]> {
    installGameWebSocketProxy();
    return new Promise((resolve, reject) => {
        const feed = new RosterFeed();
        const ws = new WebSocket(gameDialAddress(`wss://${LIVE_SERVER}/worldfeed`));
        const done = (f: () => void) => { clearTimeout(timer); try { ws.close(); } catch { /* closed */ } f(); };
        const timer = setTimeout(() => done(() => reject(Error('world feed: no roster'))), timeoutMs);
        ws.onopen = () => ws.send(JSON.stringify({ t: 'roster', on: true }));
        ws.onmessage = e => {
            const m = feed.expand(JSON.parse(String(e.data))) as { t?: string; p?: RosterRow[] };
            if (m.t === 'roster' && Array.isArray(m.p)) done(() => resolve(m.p as RosterRow[]));
        };
        ws.onerror = () => done(() => reject(Error('world feed: socket error')));
    });
}

/**
 * The druid worker's site list for a run on the live server, ordered by a census taken before the login: a census
 * costs no logged-in tick. A practice server, a single site or a feed failure keeps `sites` as given.
 */
export async function liveCensusSiteOrder<S extends CensusSite>(
    account: string,
    sites: readonly S[],
    server: string | undefined,
    read: () => Promise<RosterRow[]> = () => readWorldRoster(),
    log: (line: string) => void = l => console.log(l),
): Promise<S[]> {
    if (sites.length < 2 || server !== LIVE_SERVER) return [...sites];
    try {
        const census = censusDruidSites(await read(), new Set([account.toLowerCase()]));
        const order = orderSitesByCensus(sites, census);
        log('DRUID_SITE_CENSUS ' + JSON.stringify({ order, others: Object.fromEntries(sites.map(s => [s, census[s].length])) }));
        return order;
    } catch (e) {
        log('DRUID_SITE_CENSUS ' + JSON.stringify({ order: sites, error: String(e) }));
        return [...sites];
    }
}
