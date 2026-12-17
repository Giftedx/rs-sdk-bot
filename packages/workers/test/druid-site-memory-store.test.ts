import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    CONTEST_SAMPLE_SITE_TICKS,
    CONTESTED_MEMORY_TRIPS,
    TRIP_END_MIN_SITE_TICKS,
    chooseContestAwareSite,
    rememberSiteTrip,
    shouldLeaveContestedSite,
    type ContestSite,
    type DruidContestSummary,
} from '../src/bank-artisan/druid-site-contest';
import {
    DRUID_SITE_MEMORY_FILE,
    SITE_MEMORY_MAX_AGE_MS,
    liveSiteMemoryFile,
    loadSiteMemory,
    readStoredSites,
    storeSiteTrip,
} from '../src/bank-artisan/druid-site-memory-store';

const live = (site: ContestSite, ticksPerHerb: number, siteTicks = CONTEST_SAMPLE_SITE_TICKS): DruidContestSummary => ({
    site, tripTicks: siteTicks + 25, siteTicks, refusals: Math.round(siteTicks / 5), noFreeTicks: 0, herbs: 2,
    refusalsPer100: 20, noFreeShare: 0, ticksPerHerb,
});

let dir: string;
let file: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'druid-sites-'));
    file = join(dir, 'acct', DRUID_SITE_MEMORY_FILE);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('druid site memory store', () => {
    test('save and load round trip', () => {
        const t0 = 1_000_000_000_000;
        expect(storeSiteTrip(file, { site: 'yanille', ticksPerHerb: 162.5, contested: true }, { nowMs: t0, tick: 532 })).toBe(true);
        expect(storeSiteTrip(file, { site: 'taverley', ticksPerHerb: 45, contested: false }, { nowMs: t0 + 1000, tick: 1061 })).toBe(true);
        expect(readStoredSites(file).sites).toEqual({
            yanille: { ticksPerHerb: 162.5, contested: true, atMs: t0, sessionTick: 532 },
            taverley: { ticksPerHerb: 45, contested: false, atMs: t0 + 1000, sessionTick: 1061 },
        });
        // 60 s later in a new session at tick 20, trip 0: the uncontested Taverley entry gives no memory.
        const memory = loadSiteMemory(file, { nowMs: t0 + 60_000, tick: 20, trip: 0 });
        expect(memory).toEqual({ yanille: { ticksPerHerb: 162.5, untilTrip: CONTESTED_MEMORY_TRIPS, tick: 20 - 100 } });
    });

    test('a later empty measurement replaces a contested one', () => {
        const t0 = 1_000_000_000_000;
        storeSiteTrip(file, { site: 'yanille', ticksPerHerb: 162.5, contested: true }, { nowMs: t0 });
        storeSiteTrip(file, { site: 'yanille', ticksPerHerb: 40, contested: false }, { nowMs: t0 + 1000 });
        expect(loadSiteMemory(file, { nowMs: t0 + 2000, tick: 0, trip: 0 })).toEqual({});
    });

    test('stale entries are dropped on load and on write', () => {
        const t0 = 1_000_000_000_000;
        storeSiteTrip(file, { site: 'yanille', ticksPerHerb: 162.5, contested: true }, { nowMs: t0 });
        storeSiteTrip(file, { site: 'ardougne', ticksPerHerb: 254.5, contested: true }, { nowMs: t0 + 10 * 60_000 });
        const at = t0 + SITE_MEMORY_MAX_AGE_MS;
        expect(Object.keys(loadSiteMemory(file, { nowMs: at, tick: 0, trip: 0 }))).toEqual(['ardougne']);
        storeSiteTrip(file, { site: 'taverley', ticksPerHerb: 501, contested: true }, { nowMs: at });
        expect(Object.keys(readStoredSites(file).sites).sort()).toEqual(['ardougne', 'taverley']);
    });

    test('a missing, corrupt or malformed file is an empty memory', () => {
        expect(loadSiteMemory(file, { nowMs: Date.now(), tick: 0, trip: 0 })).toEqual({});
        storeSiteTrip(file, { site: 'yanille', ticksPerHerb: 100, contested: true }, { nowMs: 1 });
        writeFileSync(file, '{"sites":{"yanille":');
        expect(loadSiteMemory(file, { nowMs: 2, tick: 0, trip: 0 })).toEqual({});
        writeFileSync(file, JSON.stringify({ sites: { yanille: { ticksPerHerb: 'x', contested: true, atMs: 1 }, taverley: null, ardougne: { ticksPerHerb: 200, contested: true, atMs: 1 } } }));
        expect(Object.keys(loadSiteMemory(file, { nowMs: 2, tick: 0, trip: 0 }))).toEqual(['ardougne']);
        writeFileSync(file, 'null');
        expect(readStoredSites(file).sites).toEqual({});
        // A corrupt file is replaced by the next write.
        writeFileSync(file, 'garbage');
        expect(storeSiteTrip(file, { site: 'taverley', ticksPerHerb: 501, contested: true }, { nowMs: 3 })).toBe(true);
        expect(JSON.parse(readFileSync(file, 'utf8')).sites.taverley.ticksPerHerb).toBe(501);
    });

    test('only a live server has a file; practice servers and invalid names have none', () => {
        expect(liveSiteMemoryFile('IronHaggis', 'localhost:8888')).toBeUndefined();
        expect(liveSiteMemoryFile('IronHaggis', '127.0.0.1')).toBeUndefined();
        expect(liveSiteMemoryFile(undefined, 'rs-sdk-demo.fly.dev')).toBeUndefined();
        expect(liveSiteMemoryFile('bad/name', 'rs-sdk-demo.fly.dev')).toBeUndefined();
        const path = liveSiteMemoryFile('IronHaggis', 'rs-sdk-demo.fly.dev')!;
        expect(path.replace(/\\/g, '/')).toMatch(/\.practice\/live\/session-lifecycle\/live\/rs-sdk-demo\.fly\.dev\/ironhaggis\/druid-sites\.json$/);
    });

    test('live sequence: every site crowded 10 minutes ago, a new run at Yanille measuring 80.5 stays', () => {
        const order: ContestSite[] = ['yanille', 'taverley', 'ardougne'];
        const eligible = () => true;
        const saved = 1_000_000_000_000;
        // The earlier run: Yanille 162.5, Taverley 501, Ardougne 254.5, each contested, stored as it measured them.
        let prior = rememberSiteTrip({}, live('yanille', 162.5), 0, TRIP_END_MIN_SITE_TICKS, 532);
        prior = rememberSiteTrip(prior, live('taverley', 501), 1, TRIP_END_MIN_SITE_TICKS, 1061);
        prior = rememberSiteTrip(prior, live('ardougne', 254.5, 215), 2, TRIP_END_MIN_SITE_TICKS, 1727);
        const at: Partial<Record<ContestSite, number>> = { yanille: saved - 20 * 60_000, taverley: saved - 15 * 60_000, ardougne: saved };
        for (const site of order) {
            storeSiteTrip(file, { site, ticksPerHerb: prior[site]!.ticksPerHerb, contested: true }, { nowMs: at[site]!, tick: prior[site]!.tick });
        }
        // The new run starts 10 minutes after the last store, at session tick 10 and trip 0.
        const memory = loadSiteMemory(file, { nowMs: saved + 10 * 60_000, tick: 10, trip: 0 });
        expect(memory.yanille?.ticksPerHerb).toBe(162.5);
        expect(chooseContestAwareSite({ order, eligible, memory, trip: 0, tick: 10 })).toBe('yanille');
        // Yanille measures 80.5 after the sample: Taverley 501 and Ardougne 254.5 do not beat it.
        expect(shouldLeaveContestedSite({ sum: live('yanille', 80.5), order, eligible, memory, trip: 1, tick: 532 })).toEqual({ leave: false });
        const after = rememberSiteTrip(memory, live('yanille', 80.5), 1, TRIP_END_MIN_SITE_TICKS, 3500);
        expect(chooseContestAwareSite({ order, eligible, memory: after, trip: 1, tick: 3500, from: 'yanille' })).toBe('yanille');
        // Without the stored memory the same measurement leaves for Taverley: the live fault.
        expect(shouldLeaveContestedSite({ sum: live('yanille', 80.5), order, eligible, memory: {}, trip: 1, tick: 532 })).toMatchObject({ leave: true, to: 'taverley' });
    });

    test('live IronKilt plan-72 restart: the stored trips beat a census that lists Ardougne first', () => {
        // DRUID_SITE_CENSUS {"order":["ardougne","edgeville","yanille","taverley"]} at the restart. The run before it
        // measured every site contested: Yanille 145.2 (trip 9), Ardougne 444 (trip 8), Edgeville 548, Taverley 615.
        const census: ContestSite[] = ['ardougne', 'edgeville', 'yanille', 'taverley'];
        const end = 1_000_000_000_000;
        const trips: [ContestSite, number, number][] = [['taverley', 615, 30], ['edgeville', 548, 20], ['ardougne', 444, 8], ['yanille', 145.2, 0]];
        for (const [site, ticksPerHerb, minutesAgo] of trips) {
            storeSiteTrip(file, { site, ticksPerHerb, contested: true }, { nowMs: end - minutesAgo * 60_000 });
        }
        const memory = loadSiteMemory(file, { nowMs: end + 2 * 60_000, tick: 0, trip: 0 });
        expect(chooseContestAwareSite({ order: census, eligible: () => true, memory, trip: 0, tick: 0 })).toBe('yanille');
        // No stored trips and no census counts: the list order picks Ardougne (278 ticks a herb on the live trip after the restart).
        expect(chooseContestAwareSite({ order: census, eligible: () => true, memory: {}, trip: 0, tick: 0 })).toBe('ardougne');
    });
});
