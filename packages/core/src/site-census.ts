// The players at a resource site, read from the public world feed (`/worldfeed` roster rows: slot, name, x, z, level,
// combat). The feed needs no login, so a census costs no logged-in tick of any account.
// A worker that lost a shared resource to another player names the site in its RESULT line (`site=<key>`, siteToken).
// Before the rerun's login, the runner (scripts/ironman-live-run/plan-row-live.ts) reads the census and stays logged
// out while another player stands at the site (waitSiteClear): a login that finds the rock camped costs a relog and a
// scan, and the logged-out wait costs no board tick. Live census of 3 samples 20 s apart, 1,064 players online: 1 other
// player at the Shilo gem rocks in each sample (combat 126), 0 at the Heroes' Guild runite rocks.
import { loadOwners } from './fleet';
import type { SpotRecord } from './gather';
import { RosterFeed, type RosterRow } from './roster-feed';
import { holdForSpot, isSpotSite, readSpotRecord, spotSitePath, type SpotHoldResult } from './spot-hold';
import { gameDialAddress, installGameWebSocketProxy, isLiveWorld, LIVE_SERVER } from './websocket-proxy';

export type { RosterRow };

export type SiteBox = { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number; readonly level: number };

// Each box holds the resource tiles with 3 tiles of margin: a player close enough to take the resource on its respawn.
// heroes-runite: HEROES_RUNITE_ROCKS 2937,9882 and 2941,9884 (workers/src/gather/mining.ts). shilo-gems: the gem rocks
// at 2820-2825,2998-3003 (scripts/route/crest-prep.ts SHILO_GEM_EMPTY rocks). The chaos druid sites of the Legends
// ranarr farm (workers/src/quest/legends-prep.ts LEGENDS_DRUID_RESOURCE_SITE) use the census boxes of the druid worker
// (workers/src/bank-artisan/druid-site-census.ts DRUID_CENSUS_SITES).
export const RESOURCE_SITES = {
    'heroes-runite': { minX: 2934, maxX: 2944, minZ: 9879, maxZ: 9887, level: 0 },
    'shilo-gems': { minX: 2817, maxX: 2828, minZ: 2995, maxZ: 3006, level: 0 },
    'yanille-druids': { minX: 2607, maxX: 2618, minZ: 9481, maxZ: 9490, level: 0 },
    'taverley-druids': { minX: 2925, maxX: 2941, minZ: 9841, maxZ: 9857, level: 0 },
    'ardougne-druids': { minX: 2556, maxX: 2564, minZ: 3350, maxZ: 3362, level: 0 },
} as const satisfies Record<string, SiteBox>;
export type ResourceSite = keyof typeof RESOURCE_SITES;

const isSite = (key: string): key is ResourceSite => Object.prototype.hasOwnProperty.call(RESOURCE_SITES, key);

/** The RESULT-line token that names a contested site. */
export const siteToken = (site: ResourceSite): string => `site=${site}`;

/** The known site a RESULT line names, or null. */
export function parseSiteToken(result: string): ResourceSite | null {
    const m = result.match(/(?:^|[\s(\[])site=([a-z0-9-]+)(?=$|[\s)\],;.])/);
    return m && isSite(m[1]!) ? m[1]! : null;
}

/** The site whose census gates a rerun's login: a live-world RESULT line (either name, isLiveWorld) with a known site
 * token. */
export const gateSiteOf = (result: string, server: string | undefined): ResourceSite | null =>
    isLiveWorld(server) ? parseSiteToken(result) : null;

/** The names of the players in `box`, in name order. `exclude` holds lower-case names that do not count (own accounts). */
export function playersIn(rows: readonly RosterRow[], box: SiteBox, exclude: ReadonlySet<string> = new Set()): string[] {
    const out: string[] = [];
    for (const [, name, x, z, level] of rows) {
        if (exclude.has(String(name).toLowerCase())) continue;
        if (level === box.level && x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) out.push(String(name));
    }
    return out.sort();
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
 * The other players at each site of a job, from one read of the live world feed, or null on a practice server or a feed
 * fault. The farm of the limpwurt roots and the Slayer camps choose a site with it (cheapestSite).
 */
export async function siteCrowd<K extends string>(
    boxes: Readonly<Record<K, SiteBox>>, account: string, server: string | undefined, read: () => Promise<RosterRow[]> = () => readWorldRoster(),
): Promise<Record<K, number> | null> {
    if (!isLiveWorld(server)) return null;
    try {
        const rows = await read(), own = new Set([account.toLowerCase()]);
        return Object.fromEntries(Object.entries<SiteBox>(boxes).map(([k, box]) => [k, playersIn(rows, box, own).length])) as Record<K, number>;
    } catch {
        return null;
    }
}

/** The site with the lowest price in ticks. Another site than the first must be 10% cheaper: one look counts the players. */
export function cheapestSite<K extends string>(ticks: Readonly<Record<K, number>>, first: K): K {
    let best = first;
    for (const k of Object.keys(ticks) as K[]) if (ticks[k] < 0.9 * ticks[first] && ticks[k] < ticks[best]) best = k;
    return best;
}

/** The longest logged-out wait for a camped site to clear. After it the rerun logs in as before. */
export const SITE_GATE_MAX_MS = 30 * 60_000;
/** The time between two censuses of a camped site. */
export const SITE_GATE_INTERVAL_MS = 30_000;

export type SiteGateEnd = 'clear' | 'timeout' | 'feed-error' | 'stopped';
export type SiteGateResult = { end: SiteGateEnd; samples: number; waitedMs: number; others: string[]; error?: string };

export interface SiteGateOptions {
    site: ResourceSite;
    exclude: ReadonlySet<string>;
    read?: () => Promise<RosterRow[]>;
    /** Waits `ms` logged out; it returns early when `stop` is true. */
    sleep: (ms: number) => Promise<void>;
    now?: () => number;
    maxMs?: number;
    intervalMs?: number;
    /** True ends the gate at once: an abort, or a spotter that sees the resource up. */
    stop?: () => boolean;
}

/**
 * Waits logged out until no other player stands at `site`. The first census with no other player ends the gate: a
 * camper that steps away to bank leaves the resource to the next login. A feed failure ends the gate, so the rerun logs
 * in as it did with no census. At most `maxMs`.
 */
export async function waitSiteClear(o: SiteGateOptions): Promise<SiteGateResult> {
    const read = o.read ?? (() => readWorldRoster());
    const now = o.now ?? Date.now;
    const maxMs = o.maxMs ?? SITE_GATE_MAX_MS;
    const intervalMs = Math.max(1, o.intervalMs ?? SITE_GATE_INTERVAL_MS);
    const start = now();
    let samples = 0;
    let others: string[] = [];
    for (;;) {
        if (o.stop?.()) return { end: 'stopped', samples, waitedMs: now() - start, others };
        try {
            others = playersIn(await read(), RESOURCE_SITES[o.site], o.exclude);
        } catch (e) {
            return { end: 'feed-error', samples, waitedMs: now() - start, others, error: String(e instanceof Error ? e.message : e) };
        }
        samples++;
        if (others.length === 0) return { end: 'clear', samples, waitedMs: now() - start, others };
        if (now() - start + intervalMs > maxMs) return { end: 'timeout', samples, waitedMs: now() - start, others };
        await o.sleep(intervalMs);
    }
}

/**
 * The names the census of `site` does not count: the fleet's own accounts on this machine (`owned`, tradeguard.ts
 * ownedAccounts), every account of each fleet side (fleet/owners.json), the spotter named in the site's fresh spot
 * record, and the account itself. An own spotter at the rocks must not keep the Iron Man logged out.
 */
export function censusExclude(o: {
    site: ResourceSite;
    account: string;
    owned: Iterable<string>;
    sides?: () => Iterable<string>;
    spotter?: () => string | undefined;
}): Set<string> {
    const exclude = new Set([...o.owned].map(n => n.toLowerCase()));
    try {
        for (const n of (o.sides ?? (() => loadOwners().keys()))()) exclude.add(n.toLowerCase());
    } catch { /* an unreadable owners file: the machine's own accounts still count as own */ }
    const by = (o.spotter ?? (() => isSpotSite(o.site) ? readSpotRecord(spotSitePath(o.site), Date.now())?.by : undefined))();
    if (by) exclude.add(by.toLowerCase());
    exclude.add(o.account.toLowerCase());
    return exclude;
}

/**
 * The census gate of a rerun's login: null when the RESULT line names no site or the server is not live. Another
 * player at the site holds the login (waitSiteClear). Then, at a site with a spotter, the spotter's record holds it
 * while every unit is down and none is due within the login lead (spot-hold.ts holdForSpot). With no live spotter the
 * second hold ends at once.
 */
export async function gateRerunLogin(o: {
    result: string;
    account: string;
    server: string | undefined;
    owned: (server: string) => Iterable<string>;
    sleep: (ms: number) => Promise<void>;
    stop?: () => boolean;
    read?: () => Promise<RosterRow[]>;
    now?: () => number;
    sides?: () => Iterable<string>;
    readSpot?: (nowMs: number) => SpotRecord | null;
}): Promise<(SiteGateResult & { site: ResourceSite; spot?: SpotHoldResult }) | null> {
    const site = gateSiteOf(o.result, o.server);
    if (!site) return null;
    const now = o.now ?? Date.now;
    const exclude = censusExclude({
        // Own accounts under either name of the live world.
        site, account: o.account, owned: new Set([...o.owned(o.server!), ...o.owned(LIVE_SERVER)]),
        ...(o.sides ? { sides: o.sides } : {}),
        ...(o.readSpot ? { spotter: () => o.readSpot!(now())?.by } : {}),
    });
    const gate = await waitSiteClear({
        site, exclude, sleep: o.sleep,
        ...(o.stop ? { stop: o.stop } : {}), ...(o.read ? { read: o.read } : {}), ...(o.now ? { now: o.now } : {}),
    });
    if (gate.end === 'stopped' || !isSpotSite(site)) return { site, ...gate };
    const spot = await holdForSpot({
        site, account: o.account, sleep: o.sleep,
        ...(o.stop ? { stop: o.stop } : {}), ...(o.readSpot ? { read: o.readSpot } : {}), ...(o.now ? { now: o.now } : {}),
    });
    return { site, ...gate, spot };
}
