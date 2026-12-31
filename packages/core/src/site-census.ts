// The players at a resource site, read from the public world feed (`/worldfeed` roster rows: slot, name, x, z, level,
// combat). The feed needs no login, so a census costs no logged-in tick of any account.
// A worker that lost a shared resource to another player names the site in its RESULT line (`site=<key>`, siteToken).
// Before the rerun's login, the runner (scripts/ironman-live-run/plan-row-live.ts) reads the census and stays logged
// out while another player stands at the site (waitSiteClear): a login that finds the rock camped costs a relog and a
// scan, and the logged-out wait costs no board tick. Live census of 3 samples 20 s apart, 1,064 players online: 1 other
// player at the Shilo gem rocks in each sample (combat 126), 0 at the Heroes' Guild runite rocks.
import { loadOwners } from './fleet';
import type { SpotRecord } from './gather';
import { followWorldRoster, readWorldRoster, type RosterRow } from './roster-feed';
import { holdForSpot, isSpotSite, readSpotRecord, spotSitePath, type SpotHoldResult } from './spot-hold';
import { isLiveWorld, LIVE_SERVER, LIVE_TICK_MS } from './websocket-proxy';

export { readWorldRoster, type RosterRow };

export type SiteBox = { /** Players in this part of the box do not count: they need longer to the site than a safe logout takes. */ readonly far?: Omit<SiteBox, 'far' | 'all' | 'minCombat' | 'maxCombat' | 'neighbours'>; readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number; readonly level: number; /** Players below this combat level do not count. */ readonly minCombat?: number; /** Players above it do not count. */ readonly maxCombat?: number; /** Lower-case names that count only in `all`. */ readonly neighbours?: ReadonlySet<string>; /** The other players that leave room for one more: the site counts as free with them. 0 where not named. */ readonly room?: number; /** The deepest Wilderness level of the site: siteBox takes minCombat and maxCombat from it. */ readonly wildLevel?: number; /** In here each player counts. */ readonly all?: Omit<SiteBox, 'minCombat' | 'maxCombat' | 'neighbours' | 'all'> };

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
    // The three blue dragons that the north safespot of Taverley Dungeon shoots (workers/src/combat/ranged-dragons.ts
    // BLUE_DRAGON_MULTI_SAFE 2904,9808), with the tiles from which other players hit them. The camp is single combat, so a
    // dragon belongs to the player that hit it last (player_combat.rs2 player_in_combat_check): one dragon for each of three.
    'blue-dragons': { minX: 2886, maxX: 2916, minZ: 9786, maxZ: 9814, level: 0, room: 2 },
    // The Wilderness Agility course, the way from it to Lundail and the lever, and 110 tiles of land around the course: a
    // running player takes 55 ticks for them, and a safe logout takes about 30. A player at combat 126 killed an Iron Man
    // with 94 Hitpoints there in 10 s, twice.
    'wild-course': { minX: 2880, maxX: 3250, minZ: 3820, maxZ: 3990, level: 0, minCombat: 70, wildLevel: 56 },
    // The same land for the laps. From the rune rocks south of the ridge a player walks 61 ticks or more to the first tile from
    // which a spell reaches the course. One who teleports to Ghorrock needs 48, so a player there is no nearer than any other.
    'wild-laps': {
        minX: 2880, maxX: 3250, minZ: 3820, maxZ: 3990, level: 0, minCombat: 70, wildLevel: 56,
        far: { minX: 3010, maxX: 3250, minZ: 3820, maxZ: 3902, level: 0 },
    },
    // The Wilderness bone yard (workers/src/gather/bone-yard.ts BONE_YARD) and about 110 tiles of land around it, for the
    // same 55 ticks. The west side ends before 3078,3640, where the killers stand between two hunts. In the yard each
    // player counts: a bone that a player drops ends Iron Man status.
    'bone-yard': {
        minX: 3082, maxX: 3396, minZ: 3560, maxZ: 3866, level: 0, wildLevel: 30,
        all: { minX: 3184, maxX: 3301, minZ: 3704, maxZ: 3771, level: 0 },
    },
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

/** The RESULT-line token with the combat level of the account that waits for a Wilderness site. */
export const combatToken = (combat: number): string => `combat=${combat}`;
const parseCombatToken = (result: string): number | undefined => {
    const m = result.match(/(?:^|\s)combat=(\d+)(?=\s|$)/);
    return m ? Number(m[1]) : undefined;
};

/** Players who train beside a site with an `all` part, by name with commas. They count only inside that part. A look at the
 *  recorded feed must show first that they stay outside it. */
export const SITE_NEIGHBOURS_ENV = 'SITE_NEIGHBOURS';

/** The box of a site for an account of level `combat`. A Wilderness level of L permits a fight between two players at
 *  most L combat levels apart, so a weaker or a stronger player does not count. With no known level each player counts. */
export function siteBox(site: ResourceSite, combat?: number): SiteBox {
    const box: SiteBox = RESOURCE_SITES[site];
    const neighbours = (process.env[SITE_NEIGHBOURS_ENV] ?? '').toLowerCase().split(',').map(n => n.trim()).filter(Boolean);
    const near = box.all && neighbours.length ? { ...box, neighbours: new Set(neighbours) } : box;
    return box.wildLevel === undefined || combat === undefined ? near : { ...near, minCombat: combat - box.wildLevel, maxCombat: combat + box.wildLevel };
}

const inBox = (box: Omit<SiteBox, 'minCombat' | 'all'>, x: number, z: number, level: number): boolean =>
    level === box.level && x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ;

/** The names of the players in `box`, in name order. `exclude` holds lower-case names that do not count (own accounts). */
export function playersIn(rows: readonly RosterRow[], box: SiteBox, exclude: ReadonlySet<string> = new Set()): string[] {
    const out: string[] = [];
    for (const [, name, x, z, level, combat] of rows) {
        if (exclude.has(String(name).toLowerCase())) continue;
        if (box.far && inBox(box.far, x, z, level)) continue;
        const attacks = (box.minCombat === undefined || combat >= box.minCombat) && (box.maxCombat === undefined || combat <= box.maxCombat)
            && !box.neighbours?.has(String(name).toLowerCase());
        if (attacks ? inBox(box, x, z, level) : box.all && inBox(box.all, x, z, level)) out.push(String(name));
    }
    return out.sort();
}

/** The players that the game shows the account now, as rows of the feed. The feed can lag, and a practice world has none. */
export const playersInView = (st: { player?: { level?: number } | null; nearbyPlayers?: readonly { name: string; x: number; z: number; combatLevel: number }[] } | null): RosterRow[] =>
    (st?.nearbyPlayers ?? []).map(p => [0, p.name, p.x, p.z, st?.player?.level ?? 0, p.combatLevel]);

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

/** A player on the feed. `vx` and `vz` are his tiles a tick between two looks; without them his heading is not known. */
export interface Mover { readonly x: number; readonly z: number; readonly vx?: number; readonly vz?: number }
type Tile = { readonly x: number; readonly z: number };
export const tileGap = (a: Tile, b: Tile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
/** The tiles from which a spell or an arrow reaches the player. */
export const HUNTER_REACH = 10;
/** A hunter this near counts whatever his heading is: he turns in one tick and needs 40 ticks for these tiles. */
const HUNTER_TURNS_WITHIN = 90;
/** A hunter this near counts while he comes nearer. */
const HUNTER_COMES_WITHIN = 130;
/** Is `h` a danger for an account that starts on `way` now? One who stands, fights or runs away at a distance is not. */
export function hunterComes(h: Mover, way: readonly Tile[]): boolean {
    const near = (at: Tile) => Math.min(...way.map(p => tileGap(at, p))), now = near(h);
    if (now <= HUNTER_TURNS_WITHIN || now > HUNTER_COMES_WITHIN) return now <= HUNTER_TURNS_WITHIN;
    if (h.vx === undefined || h.vz === undefined) return true;
    // Half a tile a tick nearer, over the 10 ticks of one feed frame.
    return near({ x: h.x + 10 * h.vx, z: h.z + 10 * h.vz }) < now - 5;
}
/** The ticks for the click on the logout, its answer and one late frame of the game. */
const HUNTER_LOGOUT_TICKS = 8;
/** Can `h` hit an account at `at` before its logout is done? `age` is the age of his tile in ticks, and `busy` the ticks that an
 *  obstacle can hold the account. Both sides of the gap close at most 2 tiles a tick for him; the account is seen again each tick. */
export const hunterTooNear = (h: Mover, at: Tile, age: number, busy = 0): boolean =>
    tileGap(h, at) <= HUNTER_REACH + 2 * (age + HUNTER_LOGOUT_TICKS + busy);
/** The word of a RESULT line of a trip that only walks the way between the levers of the course. A trip with laps does not say it. */
export const LUNDAIL_WAY_WORD = 'lundail-way';
/** That way, from the Deserted Keep lever over the two corners to Lundail's hut (workers/src/quest/legends-prep.ts onLundailWay). */
const LUNDAIL_WAY_TILES: readonly Tile[] = [{ x: 3154, z: 3924 }, { x: 3158, z: 3951 }, { x: 3129, z: 3957 }, { x: 3090, z: 3956 }];
export const lundailWayOf = (result: string): readonly Tile[] | undefined =>
    result.split(/\s+/).includes(LUNDAIL_WAY_WORD) ? LUNDAIL_WAY_TILES : undefined;
/** The levers that end on the way, and the side of the end where nobody else comes from. The one of Ardougne ends at the Deserted
 *  Keep (content wilderness_lever.rs2), the one of Lundail's cellar in his hut. A hunter runs through the cellar to teleport out:
 *  nobody can attack or stop him there. A lever moves a player 7 ticks after the click. */
const WAY_LEVERS = [
    { from: { x: 2561, z: 3311 }, within: HUNTER_COMES_WITHIN, to: LUNDAIL_WAY_TILES[0]!, side: 1 },
    { from: { x: 2539, z: 4712 }, within: 30, to: LUNDAIL_WAY_TILES.at(-1)!, side: -1 },
] as const;
const LEVER_TICKS = 7;
/** The players who hunt in the Wilderness and count at these levers too. Many strong players use Ardougne's bank or Lundail's shop, and
 *  they hunt nobody. */
export const LEVER_HUNTERS: ReadonlySet<string> = new Set(['goondelf', 'ligma', 'sugma', 'goondalt']);
/** The tile of `h` for the Lundail way: a hunter near a lever stands as many tiles beside its end as he must run to pull it. */
export function throughLever(name: string, h: Mover): Mover {
    const lever = LEVER_HUNTERS.has(name.toLowerCase()) ? WAY_LEVERS.find(l => tileGap(h, l.from) <= l.within) : undefined;
    if (!lever) return h;
    const x = (at: Tile) => lever.to.x + lever.side * (tileGap(at, lever.from) + 2 * LEVER_TICKS), { vx, vz } = h;
    const tile = { x: x(h), z: lever.to.z };
    return vx === undefined || vz === undefined ? tile : { ...tile, vx: (x({ x: h.x + 10 * vx, z: h.z + 10 * vz }) - tile.x) / 10, vz: 0 };
}
/** The looks at the hunters of a way: this many in a row with none who comes, this far apart. Two looks give a heading. */
const WAY_LOOKS = 3;
const WAY_LOOK_MS = 15_000;

/** The longest logged-out wait for a camped site to clear. After it the rerun logs in as before. */
export const SITE_GATE_MAX_MS = 30 * 60_000;
/**
 * The sites where the other players kill. A login beside them can end the run, and the wait costs no board tick, so the
 * gate holds longer there, and one failed census does not open it. A live census had five players at combat 123 to 126 on
 * the way out of the Wilderness course while an Iron Man waited.
 */
const KILLER_SITES: ReadonlySet<ResourceSite> = new Set<ResourceSite>(['wild-course', 'wild-laps', 'bone-yard']);
export const KILLER_GATE_MAX_MS = 6 * 60 * 60_000;
/** The failed censuses in a row that open the gate of a killer site: the feed is down, and no later look tells more. */
export const KILLER_FEED_ERRORS = 20;
/** The time between two censuses of a camped site. */
export const SITE_GATE_INTERVAL_MS = 30_000;

/**
 * The empty censuses in a row that clear a site; 1 where not named. The Shilo bank is about 30 tiles from the gem rocks, so
 * a camper that banks is away for one census: live HaggisAgain logged in after one empty look, found the camper back and
 * lost 97 ticks. Four looks 30 seconds apart cost no board tick. The laps take 853 ticks, and a stop costs about 55: in 2.3 hours
 * of rosters a start after 2 quiet minutes had 0.8 stops, and one after 8 minutes 0.05.
 */
export const SITE_CLEAR_LOOKS: Readonly<Partial<Record<ResourceSite, number>>> = { 'shilo-gems': 4, 'wild-course': 4, 'wild-laps': 17, 'bone-yard': 4, 'blue-dragons': 2 };
/** Names the site that the census found empty just before this login. The runner sets it, and the worker of the site reads it. */
export const SITE_CLEARED_ENV = 'SITE_CLEARED';

export type SiteGateEnd = 'clear' | 'timeout' | 'feed-error' | 'stopped';
export type SiteGateResult = { end: SiteGateEnd; samples: number; waitedMs: number; others: string[]; error?: string; /** The players of the box at the last look, with tile and tiles a tick, when a `way` was watched. */ seen?: string[] };

export interface SiteGateOptions {
    site: ResourceSite;
    exclude: ReadonlySet<string>;
    /** The combat level of the account that waits (siteBox). */
    combat?: number;
    read?: () => Promise<RosterRow[]>;
    /** Waits `ms` logged out; it returns early when `stop` is true. */
    sleep: (ms: number) => Promise<void>;
    /** Only a player who comes to this way holds the login (hunterComes), not each one in the box of the site. */
    way?: readonly { readonly x: number; readonly z: number }[];
    now?: () => number;
    maxMs?: number;
    intervalMs?: number;
    /** True ends the gate at once: an abort, or a spotter that sees the resource up. */
    stop?: () => boolean;
}

/**
 * Waits logged out until no more other players than its `room` stand at `site`: SITE_CLEAR_LOOKS such censuses in a row
 * end the gate. A feed failure ends the gate, so the rerun logs
 * in as it did with no census. At a killer site it takes KILLER_FEED_ERRORS failures in a row. At most `maxMs`.
 */
export async function waitSiteClear(o: SiteGateOptions): Promise<SiteGateResult> {
    const read = o.read ?? (() => readWorldRoster());
    const now = o.now ?? Date.now;
    const killers = KILLER_SITES.has(o.site), maxErrors = killers ? KILLER_FEED_ERRORS : 1;
    const maxMs = o.maxMs ?? (killers ? KILLER_GATE_MAX_MS : SITE_GATE_MAX_MS);
    const intervalMs = Math.max(1, o.intervalMs ?? (o.way ? WAY_LOOK_MS : SITE_GATE_INTERVAL_MS));
    const looks = o.way ? WAY_LOOKS : SITE_CLEAR_LOOKS[o.site] ?? 1;
    const start = now();
    let before = new Map<string, { x: number; z: number; at: number }>(), seen: string[] | undefined;
    /** The players of `names` who come to the way, by their tiles now and at the look before. */
    const comers = (rows: readonly RosterRow[], names: readonly string[], way: readonly Tile[]): string[] => {
        const at = now(), movers = new Map(rows.map(([, name, x, z]): [string, Mover] => {
            const old = before.get(name), ticks = old ? (at - old.at) / LIVE_TICK_MS : 0;
            return [String(name), ticks > 0 && ticks <= 60 ? { x, z, vx: (x - old!.x) / ticks, vz: (z - old!.z) / ticks } : { x, z }];
        }));
        before = new Map(rows.map(([, name, x, z]) => [String(name), { x, z, at }]));
        seen = names.map(n => { const m = movers.get(n)!; return `${n} ${m.x},${m.z}${m.vx === undefined ? '' : ` ${m.vx.toFixed(1)},${m.vz!.toFixed(1)}`}`; });
        return names.filter(n => hunterComes(movers.get(n)!, way));
    };
    let samples = 0;
    let others: string[] = [], empty = 0, errors = 0;
    for (;;) {
        if (o.stop?.()) return { end: 'stopped', samples, waitedMs: now() - start, others };
        try {
            let rows = await read();
            if (o.way) rows = rows.map(([slot, name, x, z, level, combat]): RosterRow => {
                const at = level === 0 ? throughLever(String(name), { x, z }) : { x, z };
                return [slot, name, at.x, at.z, level, combat];
            });
            others = playersIn(rows, siteBox(o.site, o.combat), o.exclude);
            if (o.way) others = comers(rows, others, o.way);
            errors = 0;
        } catch (e) {
            // An unread site is not an empty one.
            empty = 0;
            if (++errors < maxErrors && now() - start + intervalMs <= maxMs) {
                await o.sleep(intervalMs);
                continue;
            }
            return { end: 'feed-error', samples, waitedMs: now() - start, others, error: String(e instanceof Error ? e.message : e) };
        }
        samples++;
        empty = others.length > (siteBox(o.site).room ?? 0) ? 0 : empty + 1;
        const told = seen ? { seen } : {};
        if (empty >= looks) return { end: 'clear', samples, waitedMs: now() - start, others, ...told };
        if (now() - start + intervalMs > maxMs) return { end: 'timeout', samples, waitedMs: now() - start, others, ...told };
        await o.sleep(intervalMs);
    }
}

/** The ticks without another player that open a site: as long as its looks before a login take (SITE_CLEAR_LOOKS). */
export const siteQuietTicks = (site: ResourceSite): number => ((SITE_CLEAR_LOOKS[site] ?? 1) - 1) * SITE_GATE_INTERVAL_MS / LIVE_TICK_MS;
/**
 * How long a site was empty, from the rosters that a worker sees on its way there. `cleared`: the census found the site empty just
 * before the login (SITE_CLEARED_ENV), which counts until a player is seen.
 */
export class SiteQuiet {
    private since: number | undefined;
    private last = -Infinity;
    constructor(private ticks: number, private cleared = false) {}
    /** A roster of server tick `tick` with `others` players at the site. A gap in the feed starts the count again. */
    see(tick: number, others: number): void {
        if (others > 0) { this.since = undefined; this.cleared = false; }
        else if (this.since === undefined || tick - this.last > 30) this.since = tick;
        this.last = tick;
    }
    open(): boolean { return this.cleared || (this.since !== undefined && this.last - this.since >= this.ticks); }
}

/** A roster older than this says nothing about the site. */
const WATCH_FRESH_MS = 15_000;
/**
 * The other players at `site` while the account plays there: `others()` is the last roster of the world feed, and empty
 * when the feed gives none. The feed is read beside the game, so a look takes no tick.
 */
export function watchSite(o: {
    site: ResourceSite; exclude: ReadonlySet<string>; now?: () => number; follow?: (accept: (rows: RosterRow[]) => void) => () => void;
}): { others: () => string[]; stop: () => void } {
    const now = o.now ?? Date.now;
    let last: string[] = [], at = -Infinity;
    const stop = (o.follow ?? followWorldRoster)(rows => { last = playersIn(rows, RESOURCE_SITES[o.site], o.exclude); at = now(); });
    return { others: () => (now() - at <= WATCH_FRESH_MS ? last : []), stop };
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
    const way = site === 'wild-course' ? lundailWayOf(o.result) : undefined;
    const gate = await waitSiteClear({
        site, exclude, sleep: o.sleep, combat: parseCombatToken(o.result), ...(way ? { way } : {}),
        ...(o.stop ? { stop: o.stop } : {}), ...(o.read ? { read: o.read } : {}), ...(o.now ? { now: o.now } : {}),
    });
    if (gate.end === 'stopped' || !isSpotSite(site)) return { site, ...gate };
    const spot = await holdForSpot({
        site, account: o.account, sleep: o.sleep,
        ...(o.stop ? { stop: o.stop } : {}), ...(o.readSpot ? { read: o.readSpot } : {}), ...(o.now ? { now: o.now } : {}),
    });
    return { site, ...gate, spot };
}
