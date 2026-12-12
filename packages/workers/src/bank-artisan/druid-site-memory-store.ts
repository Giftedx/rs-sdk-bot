import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { accountDir, domainOf } from '../../../core/src/session-lifecycle';
import { CONTEST_SITES, CONTESTED_MEMORY_ALL_TICKS, CONTESTED_MEMORY_TRIPS, type ContestSite, type SiteMemory } from './druid-site-contest';

// The druid site memory of an account on disk, so a new Herblore run does not measure the crowded sites again
// (druid-site-contest.ts keeps it in process memory). One file per account in the account's session-lifecycle folder
// (session-lifecycle.ts accountDir): the folder is keyed by server and domain, so a practice or bench run never reads
// the live file.

export const DRUID_SITE_MEMORY_FILE = 'druid-sites.json';
const MS_PER_TICK = 600;
// A stored site measurement is used for this many wall-clock ms. It is the CONTESTED_MEMORY_ALL_TICKS window in clock
// time: one druid farm held the Yanille room in two IronHaggis tick records 55 minutes apart, so a crowd measured less
// than an hour ago is probably still there. Logged-out time counts too, because a crowd can leave while the account is
// offline; a measurement from an earlier day is never used.
export const SITE_MEMORY_MAX_AGE_MS = CONTESTED_MEMORY_ALL_TICKS * MS_PER_TICK;

/** One site's last measurement. `sessionTick` is the session tick of the measurement in the session that made it. */
export type StoredSite = { ticksPerHerb: number; contested: boolean; atMs: number; sessionTick?: number };
export type StoredSiteMemory = { version: 1; sites: Partial<Record<ContestSite, StoredSite>> };

/** The memory file of `account` on `server`, or undefined for a practice server or an invalid identity. */
export function liveSiteMemoryFile(account: string | undefined, server: string | undefined): string | undefined {
    if (!account || !server || domainOf(server) !== 'live') return undefined;
    try {
        return join(accountDir(account, server), DRUID_SITE_MEMORY_FILE);
    } catch {
        return undefined;
    }
}

function validSite(v: unknown): v is StoredSite {
    const e = v as StoredSite;
    return !!e && typeof e === 'object'
        && typeof e.contested === 'boolean'
        && typeof e.ticksPerHerb === 'number' && Number.isFinite(e.ticksPerHerb) && (e.contested ? e.ticksPerHerb > 0 : e.ticksPerHerb >= 0)
        && typeof e.atMs === 'number' && Number.isFinite(e.atMs);
}

/** The stored measurements; a missing, unreadable or malformed file, or a malformed entry, reads as no measurement. */
export function readStoredSites(path: string): StoredSiteMemory {
    const out: StoredSiteMemory = { version: 1, sites: {} };
    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return out;
    }
    const sites = (raw as { sites?: unknown } | null)?.sites;
    if (!sites || typeof sites !== 'object') return out;
    for (const site of CONTEST_SITES) {
        const e = (sites as Record<string, unknown>)[site];
        if (validSite(e)) out.sites[site] = e;
    }
    return out;
}

/**
 * The SiteMemory of a run that starts at session tick `tick` and trip `trip`: each contested site measured less than
 * SITE_MEMORY_MAX_AGE_MS ago, with its age in ticks behind `tick` and a full CONTESTED_MEMORY_TRIPS from `trip`.
 */
export function loadSiteMemory(path: string, o: { nowMs: number; tick: number; trip: number }): SiteMemory {
    const memory: SiteMemory = {};
    const stored = readStoredSites(path);
    for (const site of CONTEST_SITES) {
        const e = stored.sites[site];
        if (!e?.contested) continue;
        const ageMs = Math.max(0, o.nowMs - e.atMs);
        if (ageMs >= SITE_MEMORY_MAX_AGE_MS) continue;
        memory[site] = {
            ticksPerHerb: e.ticksPerHerb,
            untilTrip: o.trip + CONTESTED_MEMORY_TRIPS,
            tick: o.tick - Math.round(ageMs / MS_PER_TICK),
        };
    }
    return memory;
}

/**
 * Writes the measurement of one finished or cut trip. A contested trip stores its remembered rate; a trip at an empty
 * site stores contested: false, which a later load skips. A write failure leaves the file as it was.
 */
export function storeSiteTrip(
    path: string,
    m: { site: ContestSite; ticksPerHerb: number; contested: boolean },
    o: { nowMs: number; tick?: number },
): boolean {
    const stored = readStoredSites(path);
    for (const site of CONTEST_SITES) {
        const e = stored.sites[site];
        if (e && o.nowMs - e.atMs >= SITE_MEMORY_MAX_AGE_MS) delete stored.sites[site];
    }
    const ticksPerHerb = Number.isFinite(m.ticksPerHerb) ? Math.max(0, m.ticksPerHerb) : 0;
    if (m.contested && ticksPerHerb <= 0) return false;
    stored.sites[m.site] = {
        ticksPerHerb,
        contested: m.contested,
        atMs: o.nowMs,
        ...(o.tick !== undefined ? { sessionTick: o.tick } : {}),
    };
    const temporary = `${path}.tmp-${process.pid}`;
    try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(temporary, JSON.stringify(stored, null, 2) + '\n');
        renameSync(temporary, path);
        return true;
    } catch {
        try { rmSync(temporary, { force: true }); } catch { /* the write failed already */ }
        return false;
    }
}
