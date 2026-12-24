// The handoff from a spotter account to an Iron Man that waits logged out for a contested resource.
//
// A spotter (scripts/route/runite-spotter.ts SITE=<site>) is a finished account whose boards are all complete, so its
// logged-in ticks cost no board. It stands at a site that other players share and writes a spot record
// (gather/respawn-race.ts SpotRecord, with `by` set to its name) at least every SPOT_HEARTBEAT_MS. Before a rerun's
// login, the runner (site-census.ts gateRerunLogin, called by scripts/ironman-live-run/plan-row-live.ts) reads the
// world feed census and then holds the Iron Man logged out while the spotter's record shows no unit up and none due
// within the login lead (holdForSpot). A logged-out tick costs no board; a login that finds every unit taken costs a
// relog (relog-cost.ts) and the online ticks of the look.
//
// A spotter can only remove ticks: a record that is missing, older than SPOT_FRESH_MS, written by no spotter or by the
// account itself, or that gives no due unit ends the hold at once, and the rerun logs in as it does with no spotter.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dueTarget, type SpotRecord } from './gather';
import { PROTECTED_IRONMAN_ACCOUNTS } from './ironman-ground-gate';
import { liveRoot } from './practice-paths';
import { MAIN_ACCOUNT, RESERVED_ACCOUNTS } from './specialist-boards';
import { LIVE_TICK_MS } from './websocket-proxy';

/** A site that a spotter watches (a key of site-census.ts RESOURCE_SITES): its record file and done file under the live root, and its server respawn delay. */
export interface SpotSite { readonly file: string; readonly doneFile: string; readonly respawnTicks: number }

/**
 * The sites with a spotter. heroes-runite: mine.dbrow runite_rock_table rock_respawnrate 2400. shilo-gems: mine.dbrow
 * gem_rock rock_respawnrate 200. Both are scaled down by the player count (player_count.rs2 scale_by_playercount), so
 * the spotter writes the delay it measures (SpotRecord.respawnTicks) and this one is the ceiling.
 */
export const SPOT_SITES = {
    'heroes-runite': { file: 'runite-spot.json', doneFile: 'runite-spot.done', respawnTicks: 2400 },
    'shilo-gems': { file: 'shilo-gem-spot.json', doneFile: 'shilo-gem-spot.done', respawnTicks: 200 },
} as const satisfies Record<string, SpotSite>;
export type SpotSiteKey = keyof typeof SPOT_SITES;

export const isSpotSite = (site: string): site is SpotSiteKey => Object.prototype.hasOwnProperty.call(SPOT_SITES, site);
export const spotSitePath = (site: SpotSiteKey, base?: string): string => join(liveRoot(base), SPOT_SITES[site].file);
export const spotDonePath = (site: SpotSiteKey, base?: string): string => join(liveRoot(base), SPOT_SITES[site].doneFile);

/** A record older than this means the spotter is gone. The spotter writes at least every SPOT_HEARTBEAT_MS. */
export const SPOT_FRESH_MS = 20_000;
export const SPOT_HEARTBEAT_MS = 5_000;
/**
 * Ticks before a respawn that the logged-out wait ends: the login and the step to the unit. It is the lead of the
 * worker's own offline ask (gather/runite-spot.ts SNIPE_LEAD_TICKS), so a spotter hold never logs in later than the
 * worker would.
 */
export const SPOT_LOGIN_LEAD_TICKS = 25;
/**
 * Ticks after a timed respawn that a unit the spotter has not seen up still counts as due. The timed respawn uses the
 * last measured delay, and the player count moves the next one: 116 live runite respawns gave 1610 to 1703 ticks, and
 * up to 37 more than the one before. So the allowance is a 60th of the site's respawn (40 ticks for runite), at least 5.
 */
export const spotLateTicks = (respawnTicks: number): number => Math.max(5, Math.ceil(respawnTicks / 60));
/** The longest spotter hold. After it the rerun logs in as before. */
export const SPOT_HOLD_MAX_MS = 30 * 60_000;
/** The time between two reads of the spot record while the hold runs. */
export const SPOT_HOLD_POLL_MS = 1_000;

/** The record at `path`, or null when it is missing, unreadable or older than `freshMs`. */
export function readSpotRecord(path: string, nowMs: number, freshMs = SPOT_FRESH_MS): SpotRecord | null {
    if (!existsSync(path)) return null;
    try {
        const spot = JSON.parse(readFileSync(path, 'utf8')) as SpotRecord;
        if (!Number.isFinite(spot.at) || nowMs - spot.at > freshMs || !Array.isArray(spot.rocks)) return null;
        return spot;
    } catch {
        return null;
    }
}

export type SpotVerdict =
    // No live spotter: the caller acts as it does with no spotter.
    | { kind: 'none'; why: string }
    // A unit is up, or due back within the login lead: log in now.
    | { kind: 'ready'; dueTicks: number; x: number; z: number }
    // Every unit is down and the first is due later than the login lead: stay logged out.
    | { kind: 'hold'; dueTicks: number; x: number; z: number; known: boolean };

/**
 * What a logged-out account does with a spot record. Only a fresh record from another account counts: a worker's own
 * view stops at its logout, so it says nothing about the time after.
 */
export function spotVerdict(spot: SpotRecord | null, o: { nowMs: number; account: string; respawnTicks: number; leadTicks?: number }): SpotVerdict {
    if (!spot) return { kind: 'none', why: 'no fresh record' };
    const by = spot.by?.trim().toLowerCase();
    if (!by) return { kind: 'none', why: 'record has no spotter' };
    if (by === o.account.trim().toLowerCase()) return { kind: 'none', why: 'record is the account\'s own view' };
    const lead = o.leadTicks ?? SPOT_LOGIN_LEAD_TICKS;
    const target = dueTarget(spot, o.nowMs, o.respawnTicks, spotLateTicks(o.respawnTicks), LIVE_TICK_MS);
    if (!target) return { kind: 'none', why: 'no unit up or timed' };
    if (target.dueTicks <= lead) return { kind: 'ready', dueTicks: Math.max(0, target.dueTicks), x: target.x, z: target.z };
    return { kind: 'hold', dueTicks: target.dueTicks, x: target.x, z: target.z, known: target.known };
}

export type SpotHoldEnd = 'no-spotter' | 'ready' | 'spotter-lost' | 'timeout' | 'stopped';
export type SpotHoldResult = { end: SpotHoldEnd; samples: number; waitedMs: number; by?: string; dueTicks?: number; why?: string };

/**
 * Holds a logged-out account while the site's spotter shows every unit down and none due within the login lead. It
 * ends at once with 'no-spotter' when the first read finds no live spotter, and with 'spotter-lost' when the spotter's
 * record goes stale during the hold. At most `maxMs`.
 */
export async function holdForSpot(o: {
    site: SpotSiteKey;
    account: string;
    sleep: (ms: number) => Promise<void>;
    stop?: () => boolean;
    read?: (nowMs: number) => SpotRecord | null;
    now?: () => number;
    maxMs?: number;
    pollMs?: number;
    leadTicks?: number;
}): Promise<SpotHoldResult> {
    const path = spotSitePath(o.site);
    const read = o.read ?? ((nowMs: number) => readSpotRecord(path, nowMs));
    const now = o.now ?? Date.now;
    const maxMs = o.maxMs ?? SPOT_HOLD_MAX_MS;
    const pollMs = Math.max(1, o.pollMs ?? SPOT_HOLD_POLL_MS);
    const start = now();
    let samples = 0;
    let by: string | undefined;
    for (;;) {
        const waitedMs = now() - start;
        if (o.stop?.()) return { end: 'stopped', samples, waitedMs, ...(by ? { by } : {}) };
        const spot = read(now());
        const v = spotVerdict(spot, { nowMs: now(), account: o.account, respawnTicks: SPOT_SITES[o.site].respawnTicks, leadTicks: o.leadTicks });
        samples++;
        if (v.kind === 'none') return { end: samples === 1 ? 'no-spotter' : 'spotter-lost', samples, waitedMs, why: v.why, ...(by ? { by } : {}) };
        by = spot?.by;
        if (v.kind === 'ready') return { end: 'ready', samples, waitedMs, by, dueTicks: v.dueTicks };
        if (waitedMs + pollMs > maxMs) return { end: 'timeout', samples, waitedMs, by, dueTicks: v.dueTicks };
        await o.sleep(pollMs);
    }
}

/**
 * Why `account` may not be a spotter, or null. A spotter's logged-in ticks must cost no board of the runs: never the
 * main account, a specialist that waits for its launch, an Iron Man run, or the account it serves.
 */
export function spotterAccountRefusal(account: string, served?: string): string | null {
    const n = account.trim().toLowerCase();
    if (!n) return 'no spotter account';
    if (n === MAIN_ACCOUNT) return `${account} is the main account`;
    if (RESERVED_ACCOUNTS.map(a => a.toLowerCase()).includes(n)) return `${account} is a reserved account`;
    if (PROTECTED_IRONMAN_ACCOUNTS.has(n)) return `${account} is an Iron Man run`;
    if (served && served.trim().toLowerCase() === n) return `${account} is the account it serves`;
    return null;
}
