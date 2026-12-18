import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SpotRecord } from '../src/gather/respawn-race';
import { relogBeatsWait } from '../src/relog-cost';
import {
    holdForSpot,
    readSpotRecord,
    SPOT_FRESH_MS,
    SPOT_LOGIN_LEAD_TICKS,
    SPOT_SITES,
    spotSitePath,
    spotterAccountRefusal,
    spotVerdict,
} from '../src/spot-hold';

const T = 400;
const rec = (o: Partial<SpotRecord> = {}): SpotRecord => ({ at: 0, tickMs: T, by: 'IrnBru', respawnTicks: 200, rocks: [], ...o });
const verdict = (spot: SpotRecord | null, nowMs = 0, account = 'IronKilt') => spotVerdict(spot, { nowMs, account, respawnTicks: 200 });

test('the spot sites keep the record paths the workers read', () => {
    expect(spotSitePath('heroes-runite', 'X').replace(/\\/g, '/')).toBe('X/.practice/live/runite-spot.json');
    expect(spotSitePath('shilo-gems', 'X').replace(/\\/g, '/')).toBe('X/.practice/live/shilo-gem-spot.json');
    expect(SPOT_SITES['heroes-runite'].respawnTicks).toBe(2400);
    expect(SPOT_SITES['shilo-gems'].respawnTicks).toBe(200);
});

test('a record counts only when it is fresh and a spotter other than the account wrote it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spot-hold-'));
    const path = join(dir, 'spot.json');
    expect(readSpotRecord(path, 0)).toBeNull();
    writeFileSync(path, JSON.stringify(rec({ at: 1_000 })));
    expect(readSpotRecord(path, 1_000 + SPOT_FRESH_MS)).not.toBeNull();
    expect(readSpotRecord(path, 1_001 + SPOT_FRESH_MS)).toBeNull();
    writeFileSync(path, '{"at":');
    expect(readSpotRecord(path, 1_000)).toBeNull();
    expect(verdict(null).kind).toBe('none');
    expect(verdict(rec({ by: undefined, rocks: [{ x: 1, z: 1, up: false, depletedAtMs: 0 }] }))).toEqual({ kind: 'none', why: 'record has no spotter' });
    expect(verdict(rec({ by: 'ironkilt', rocks: [{ x: 1, z: 1, up: false, depletedAtMs: 0 }] })).kind).toBe('none');
});

test('a unit up or due within the login lead is ready; a later one holds; no timed unit gives no verdict', () => {
    expect(verdict(rec({ rocks: [{ x: 1, z: 1, up: true }] }))).toEqual({ kind: 'ready', dueTicks: 0, x: 1, z: 1 });
    const dueIn = (ticks: number) => rec({ rocks: [{ x: 2, z: 2, up: false, depletedAtMs: (ticks - 200) * T }] });
    expect(verdict(dueIn(SPOT_LOGIN_LEAD_TICKS)).kind).toBe('ready');
    expect(verdict(dueIn(SPOT_LOGIN_LEAD_TICKS + 1))).toEqual({ kind: 'hold', dueTicks: SPOT_LOGIN_LEAD_TICKS + 1, x: 2, z: 2, known: true });
    // A rock first seen down is back one respawn after that look at the latest.
    expect(verdict(rec({ rocks: [{ x: 3, z: 3, up: false, downSinceMs: -100 * T }] }))).toEqual({ kind: 'hold', dueTicks: 100, x: 3, z: 3, known: false });
    expect(verdict(rec({ rocks: [{ x: 4, z: 4, up: null }] })).kind).toBe('none');
});

function clock() {
    let t = 0;
    const slept: number[] = [];
    return { now: () => t, sleep: async (ms: number) => { slept.push(ms); t += ms; }, slept };
}

test('with no live spotter the hold ends at once, so the row runs as it does today', async () => {
    const c = clock();
    const r = await holdForSpot({ site: 'shilo-gems', account: 'IronKilt', read: () => null, ...c });
    expect(r).toEqual({ end: 'no-spotter', samples: 1, waitedMs: 0, why: 'no fresh record' });
    expect(c.slept).toEqual([]);
});

test('a spotter that goes stale during the hold ends it with spotter-lost', async () => {
    const c = clock();
    const r = await holdForSpot({
        site: 'shilo-gems', account: 'IronKilt', ...c,
        read: nowMs => (nowMs < 3_000 ? rec({ at: nowMs, rocks: [{ x: 1, z: 1, up: false, depletedAtMs: nowMs }] }) : null),
    });
    expect(r.end).toBe('spotter-lost');
    expect(r.by).toBe('IrnBru');
    expect(r.waitedMs).toBe(3_000);
});

test('a rival that takes each respawn keeps the account logged out until maxMs', async () => {
    const c = clock();
    const r = await holdForSpot({
        site: 'shilo-gems', account: 'IronKilt', maxMs: 10_000, ...c,
        read: nowMs => rec({ at: nowMs, rocks: [{ x: 1, z: 1, up: false, depletedAtMs: nowMs }] }),
    });
    expect(r.end).toBe('timeout');
    expect(r.samples).toBe(11);
});

test('a stop ends the hold before the next read', async () => {
    let reads = 0;
    const r = await holdForSpot({ site: 'heroes-runite', account: 'IronKilt', read: () => { reads++; return null; }, stop: () => true, ...clock() });
    expect(r.end).toBe('stopped');
    expect(reads).toBe(0);
});

test('a spotter is never the main account, a reserved specialist, an Iron Man run or the account it serves', () => {
    expect(spotterAccountRefusal('Haggis')).toMatch(/main account/);
    for (const n of ['MoreHaggis', 'HaggisIron', 'IronKilt']) expect(spotterAccountRefusal(n)).toMatch(/Iron Man run/);
    expect(spotterAccountRefusal('Helper', 'helper')).toMatch(/serves/);
    expect(spotterAccountRefusal('IrnBru', 'IronKilt')).toBeNull();
    expect(spotterAccountRefusal(' ')).toBe('no spotter account');
});

test('a hold pays only for a wait longer than a relog: the worker asks for no offline wait below it', () => {
    // The hold runs only on a rerun the worker already sent offline (wait-offline.ts offlineRespawnAsk), which it does
    // only when relogBeatsWait holds. The login lead is longer than a relog, so a ready verdict never asks for one.
    expect(relogBeatsWait(SPOT_LOGIN_LEAD_TICKS)).toBe(true);
    expect(relogBeatsWait(9)).toBe(false);
});
