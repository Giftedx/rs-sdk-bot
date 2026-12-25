import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    SNIPE_LEAD_TICKS,
    SNIPE_ONLINE_MAX_TICKS,
    SPOT_FRESH_MS,
    SPOT_RESPAWN_TICKS,
    nextSnipe,
    readRuniteSpot,
    runiteSpotter,
    snipeStep,
    writeRuniteSpot,
} from '../src/gather/runite-spot';

const TICK = 400;
const A = { x: 2937, z: 9882 };
const B = { x: 2941, z: 9884 };
const mine = [{ text: 'Mine' }];
const up = (r: { x: number; z: number }) => ({ id: 2106, x: r.x, z: r.z, level: 0, optionsWithIndex: mine });
const gone = (r: { x: number; z: number }) => ({ id: 450, x: r.x, z: r.z, level: 0, optionsWithIndex: [] });

test('the spotter times a rock only after it sees it go from up to mined out', () => {
    const sp = runiteSpotter(TICK);
    sp.observe([gone(A), gone(B)], 0);
    let spot = sp.snapshot(0);
    expect(nextSnipe(spot, 0)).toBeNull();
    sp.observe([up(A), gone(B)], 1_000);
    expect(nextSnipe(sp.snapshot(1_000), 1_000)).toEqual({ ...A, dueTicks: 0 });
    sp.observe([gone(A), gone(B)], 2_000);
    spot = sp.snapshot(2_000);
    expect(spot.rocks.find(r => r.x === A.x)!.depletedAtMs).toBe(2_000);
    expect(nextSnipe(spot, 2_000)).toEqual({ ...A, dueTicks: SPOT_RESPAWN_TICKS });
});

test('the miner logs out until the lead before the respawn, and waits online once it is close', () => {
    const sp = runiteSpotter(TICK);
    sp.observe([up(A), gone(B)], 0);
    sp.observe([gone(A), gone(B)], 0);
    const far = snipeStep(nextSnipe(sp.snapshot(0), 0));
    expect(far).toEqual({ action: 'leave', waitTicks: SPOT_RESPAWN_TICKS - SNIPE_LEAD_TICKS });
    const nearMs = (SPOT_RESPAWN_TICKS - SNIPE_ONLINE_MAX_TICKS) * TICK;
    const near = snipeStep(nextSnipe(sp.snapshot(nearMs), nearMs));
    expect(near).toEqual({ action: 'wait', stand: { x: 2937, z: 9883, level: 0 } });
});

test('a lost race moves the miner to the next rock due back', () => {
    const sp = runiteSpotter(TICK);
    // B went at 0, A went 1000 ticks later.
    sp.observe([up(A), up(B)], 0);
    sp.observe([up(A), gone(B)], 0);
    sp.observe([gone(A), gone(B)], 1_000 * TICK);
    // B respawns at 2400 and another player mines it at once.
    const t = SPOT_RESPAWN_TICKS * TICK;
    sp.observe([gone(A), up(B)], t);
    sp.observe([gone(A), gone(B)], t + TICK);
    const next = nextSnipe(sp.snapshot(t + TICK), t + TICK);
    expect(next).toEqual({ ...A, dueTicks: 1_000 - 1 });
    expect(snipeStep(next)).toEqual({ action: 'leave', waitTicks: 1_000 - 1 - SNIPE_LEAD_TICKS });
});

test('a timed respawn far in the past is stale and gives no target', () => {
    const sp = runiteSpotter(TICK);
    sp.observe([up(A), gone(B)], 0);
    sp.observe([gone(A), gone(B)], 0);
    const late = (SPOT_RESPAWN_TICKS + 50) * TICK;
    expect(nextSnipe(sp.snapshot(late), late)).toBeNull();
});

test('a respawn longer than the last measured one keeps its time, is measured, and the miner waits for it', () => {
    // Live IrnBru: the delay stayed at 1611 for a day while the rocks took 1645 to 1703, so HaggisBTW left 60 ticks early.
    const sp = runiteSpotter(TICK, 1_640);
    sp.observe([up(A), gone(B)], 0);
    for (let t = 0; t <= 1_671; t++) sp.observe([t < 1_671 ? gone(A) : up(A), gone(B)], t * TICK);
    expect(sp.snapshot(1_671 * TICK).respawnTicks).toBe(1_671);
    const late = runiteSpotter(TICK, 1_640);
    late.observe([up(A), up(B)], 0);
    for (let t = 0; t <= 1_670; t++) late.observe([gone(A), up(B)], t * TICK);
    const nowMs = 1_670 * TICK;
    const only = { ...late.snapshot(nowMs), rocks: late.snapshot(nowMs).rocks.filter(r => r.x === A.x) };
    expect(nextSnipe(only, nowMs)).toEqual({ x: A.x, z: A.z, dueTicks: -30 });
    expect(snipeStep(nextSnipe(only, nowMs))?.action).toBe('wait');
});

test('the miner ignores a missing or old spotter record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runite-spot-'));
    const path = join(dir, 'spot.json');
    try {
        expect(readRuniteSpot(0, path)).toBeNull();
        writeRuniteSpot({ at: 1_000, tickMs: TICK, rocks: [] }, path);
        expect(readRuniteSpot(1_000 + SPOT_FRESH_MS, path)).not.toBeNull();
        expect(readRuniteSpot(1_001 + SPOT_FRESH_MS, path)).toBeNull();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the miner primes the knife every 3 ticks while it waits: knife, close, idle', async () => {
    const { primeAction } = await import('../src/gather/runite-spot');
    expect([100, 101, 102, 103, 104, 105].map(t => primeAction(t, 100))).toEqual(['knife', 'close', 'idle', 'knife', 'close', 'idle']);
    expect(primeAction(99, 100)).toBe('idle');
});

test('the prime sends its close one tick after each cut, with no look at the menu, so it keeps its log', async () => {
    const { sendPrime } = await import('../src/gather/runite-spot');
    const cut = [{ type: 'useItemOnItem', sourceSlot: 1, targetSlot: 2 }, { type: 'clickComponent', componentId: 7 }] as const;
    // The server's weak queue (cut_logs.rs2): the cut runs 2 ticks after "Make 1" and takes the log, unless a close clears it.
    let logs = 1, due = -1;
    for (let tick = 100; tick < 130; tick++) {
        if (tick === due) { logs--; due = -1; }
        await sendPrime(async a => {
            if (a.type === 'clickComponent') due = tick + 2;
            if (a.type === 'closeModal') due = -1;
        }, tick, 100, logs ? cut : undefined);
    }
    expect(logs).toBe(1);
    const sent: string[] = [];
    expect(await sendPrime(async a => { sent.push(a.type); }, 100, 100, undefined)).toBe('idle');
    expect(sent).toEqual([]);
});

test('a logged-out miner wakes when the spotter sees a rock up or due back within the lead', async () => {
    const { spotterWake, writeRuniteSpot, SNIPE_LEAD_TICKS, SPOT_RESPAWN_TICKS } = await import('../src/gather/runite-spot');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'spot-wake-'));
    const path = join(dir, 'spot.json');
    try {
        expect(spotterWake(0, path)).toBe(false);
        const now = 1_000_000;
        // Live miss at 17:44: rock 2937,9882 up for 37 ticks while the miner slept a blind 2402-tick wait.
        writeRuniteSpot({ at: now, tickMs: 400, rocks: [{ x: 2937, z: 9882, up: true }, { x: 2941, z: 9884, up: false }] }, path);
        expect(spotterWake(now, path)).toBe(true);
        const due = (ticks: number) => now - (SPOT_RESPAWN_TICKS - ticks) * 400;
        writeRuniteSpot({ at: now, tickMs: 400, rocks: [{ x: 2937, z: 9882, up: false, depletedAtMs: due(SNIPE_LEAD_TICKS) }] }, path);
        expect(spotterWake(now, path)).toBe(true);
        writeRuniteSpot({ at: now, tickMs: 400, rocks: [{ x: 2937, z: 9882, up: false, depletedAtMs: due(SNIPE_LEAD_TICKS + 1) }] }, path);
        expect(spotterWake(now, path)).toBe(false);
        // The early ask of the fleet claim: 90 s are 225 ticks.
        writeRuniteSpot({ at: now, tickMs: 400, rocks: [{ x: 2937, z: 9882, up: false, depletedAtMs: due(SNIPE_LEAD_TICKS + 225) }] }, path);
        expect([spotterWake(now, path), spotterWake(now, path, 90_000), spotterWake(now, path, 89_000)]).toEqual([false, true, false]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('an old done file does not end a new spotter; a new one, the hours or the served rune axe do', async () => {
    const { spotterEnd, spotDoneMtime, ownsRuneAxe } = await import('../src/gather/runite-spot');
    const { mkdtempSync, rmSync, writeFileSync, utimesSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    // Live: the done file of IronKilt's rune axe stays on disk, so a spotter started for another miner sees an old one.
    const doneAt = 1797444800000;
    const startedAtMs = doneAt + 60_000;
    const base = { startedAtMs, nowMs: startedAtMs + 1_000, endAtMs: startedAtMs + 3_600_000 };
    expect(spotterEnd({ ...base, doneMtimeMs: doneAt })).toBeNull();
    expect(spotterEnd({ ...base, doneMtimeMs: null })).toBeNull();
    expect(spotterEnd({ ...base, doneMtimeMs: startedAtMs })).toBe('done');
    expect(spotterEnd({ ...base, nowMs: base.endAtMs, doneMtimeMs: null })).toBe('hours');
    const axe = { id: 1359, count: 1 };
    expect(spotterEnd({ ...base, doneMtimeMs: null, servedRow: { inventory: [{ id: 995, count: 88 }], bank: [{ id: 1351, count: 1 }] } })).toBeNull();
    expect(spotterEnd({ ...base, doneMtimeMs: null, servedRow: { bank: [axe] } })).toBe('axe');
    expect(ownsRuneAxe({ inventory: [axe] })).toBe(true);
    expect(ownsRuneAxe({ equipment: [{ slot: 3, id: 1359 }] })).toBe(true);
    expect(ownsRuneAxe({ bank: [{ id: 1359, count: 0 }] })).toBe(false);
    expect(ownsRuneAxe(undefined)).toBe(false);
    const dir = mkdtempSync(join(tmpdir(), 'spot-done-'));
    try {
        const path = join(dir, 'runite-spot.done');
        expect(spotDoneMtime(path)).toBeNull();
        writeFileSync(path, '');
        utimesSync(path, doneAt / 1000, doneAt / 1000);
        expect(spotDoneMtime(path)).toBe(doneAt);
        expect(spotterEnd({ ...base, doneMtimeMs: spotDoneMtime(path) })).toBeNull();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the spotter measures the respawn delay, which the server scales by the player count', async () => {
    const { runiteSpotter, nextSnipe, measuredRespawn } = await import('../src/gather/runite-spot');
    const rock = (id: number, x: number, z: number) => ({ id, x, z, level: 0, name: 'Rocks', optionsWithIndex: id === 2107 || id === 2106 ? [{ text: 'Mine', opIndex: 1 }] : [] });
    const spotter = runiteSpotter(400);
    // Live: rock 2941,9884 mined out at 1797442619531 and up again at 1797443324206, a 1762-tick respawn (about 1060 players).
    spotter.observe([rock(2106, 2941, 9884)] as any, 1797442610000);
    spotter.observe([rock(450, 2941, 9884)] as any, 1797442619531);
    expect(spotter.snapshot(1797442619531).respawnTicks).toBeUndefined();
    spotter.observe([rock(2106, 2941, 9884)] as any, 1797443324206);
    expect(spotter.snapshot(1797443324206).respawnTicks).toBe(1762);
    spotter.observe([rock(450, 2941, 9884)] as any, 1797443328603);
    const spot = spotter.snapshot(1797443328603);
    expect(nextSnipe(spot, 1797443328603)).toEqual({ x: 2941, z: 9884, dueTicks: 1762 });
    // A spotter that missed a respawn sees a gap longer than the server's longest delay: not a measurement.
    expect(measuredRespawn(0, 2500 * 400, 400)).toBeNull();
    expect(runiteSpotter(400, 1700).snapshot(0).respawnTicks).toBe(1700);
});

test('a restarted spotter keeps the depletion time of a rock still down, and the miner keeps its timed wait', async () => {
    const { readSpotSeed, snipeTarget } = await import('../src/gather/runite-spot');
    // Live HaggisIron plan-40-rune-axe: the spotter logged A mined out at 1797532796857, restarted at a release move,
    // logged both rocks down with no times, and the miner left on a blind 600-tick wait.
    const depletedAtMs = 1797532796857;
    const nowMs = depletedAtMs + 1_000 * TICK;
    const dir = mkdtempSync(join(tmpdir(), 'spot-seed-'));
    const path = join(dir, 'spot.json');
    try {
        writeRuniteSpot({ at: nowMs - 60_000, tickMs: TICK, rocks: [{ ...A, up: false, depletedAtMs }, { ...B, up: null }] }, path);
        const seed = readSpotSeed(nowMs, path);
        expect(seed).not.toBeNull();
        const sp = runiteSpotter(TICK, undefined, seed);
        sp.observe([gone(A), gone(B)], nowMs);
        const spot = sp.snapshot(nowMs);
        expect(spot.rocks.find(r => r.x === A.x)).toEqual({ ...A, up: false, depletedAtMs });
        expect(nextSnipe(spot, nowMs)).toEqual({ ...A, dueTicks: SPOT_RESPAWN_TICKS - 1_000 });
        expect(snipeTarget(spot, nowMs)).toEqual({ ...A, dueTicks: SPOT_RESPAWN_TICKS - 1_000, known: true });
        expect(snipeStep(snipeTarget(spot, nowMs))).toEqual({ action: 'leave', waitTicks: SPOT_RESPAWN_TICKS - 1_000 - SNIPE_LEAD_TICKS });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('a seed time one respawn old is dropped: a whole record at the file read, a rock time at the first look', async () => {
    const { readSpotSeed } = await import('../src/gather/runite-spot');
    const respawnMs = SPOT_RESPAWN_TICKS * TICK;
    const nowMs = 1797532796857;
    const dir = mkdtempSync(join(tmpdir(), 'spot-seed-old-'));
    const path = join(dir, 'spot.json');
    try {
        writeRuniteSpot({ at: nowMs - respawnMs, tickMs: TICK, rocks: [{ ...A, up: false, depletedAtMs: nowMs - respawnMs }] }, path);
        expect(readSpotSeed(nowMs, path)).not.toBeNull();
        writeRuniteSpot({ at: nowMs - respawnMs - 1, tickMs: TICK, rocks: [{ ...A, up: false, depletedAtMs: nowMs - respawnMs - 1 }] }, path);
        expect(readSpotSeed(nowMs, path)).toBeNull();
        // A measured respawn shortens the age limit.
        writeRuniteSpot({ at: nowMs - 1_800 * TICK, tickMs: TICK, rocks: [], respawnTicks: 1_762 }, path);
        expect(readSpotSeed(nowMs, path)).toBeNull();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    // A fresh record with a rock time one respawn old: the rock came back and went down again unseen.
    const sp = runiteSpotter(TICK, undefined, { at: nowMs - 10_000, tickMs: TICK, rocks: [{ ...A, up: false, depletedAtMs: nowMs - respawnMs - TICK }] });
    sp.observe([gone(A), gone(B)], nowMs);
    const a = sp.snapshot(nowMs).rocks.find(r => r.x === A.x)!;
    expect(a.depletedAtMs).toBeUndefined();
    expect(a.downSinceMs).toBe(nowMs);
});

test('a rock first seen down gets a latest return, which bounds the miner\'s logged-out wait', async () => {
    const { respawnBound, snipeTarget } = await import('../src/gather/runite-spot');
    // The live record after the restart: both rocks down, no times, so the miner had no target.
    expect(snipeTarget({ at: 0, tickMs: TICK, rocks: [{ ...A, up: false }, { ...B, up: false }] }, 0)).toBeNull();
    const sp = runiteSpotter(TICK);
    sp.observe([gone(A), gone(B)], 0);
    const later = 400 * TICK;
    const spot = sp.snapshot(later);
    expect(spot.rocks.find(r => r.x === A.x)!.downSinceMs).toBe(0);
    expect(nextSnipe(spot, later)).toBeNull();
    expect(respawnBound(spot, later)).toEqual({ ...A, dueTicks: SPOT_RESPAWN_TICKS - 400 });
    const target = snipeTarget(spot, later);
    expect(target).toEqual({ ...A, dueTicks: SPOT_RESPAWN_TICKS - 400, known: false });
    expect(snipeStep(target)).toEqual({ action: 'leave', waitTicks: SPOT_RESPAWN_TICKS - 400 - SNIPE_LEAD_TICKS });
    // A bound earlier than the timed respawn ends the wait first.
    const mixed = { at: later, tickMs: TICK, rocks: [{ ...A, up: false, downSinceMs: 0 }, { ...B, up: false, depletedAtMs: 200 * TICK }] };
    expect(snipeTarget(mixed, later)).toEqual({ ...A, dueTicks: SPOT_RESPAWN_TICKS - 400, known: false });
    const timedFirst = { ...mixed, rocks: [{ ...A, up: false, downSinceMs: 300 * TICK }, { ...B, up: false, depletedAtMs: 200 * TICK }] };
    expect(snipeTarget(timedFirst, later)).toEqual({ ...B, dueTicks: SPOT_RESPAWN_TICKS - 200, known: true });
});

test('the Shilo spotter ends when the account it serves completes Family Crest, and watches all 7 gem rocks', async () => {
    const { SITE_WATCH, spotterEnd } = await import('../src/gather/runite-spot');
    const base = { startedAtMs: 0, nowMs: 1, endAtMs: 10, doneMtimeMs: null, site: 'shilo-gems' as const };
    expect(spotterEnd({ ...base, servedRow: { quests: [{ name: 'Family Crest', state: 'started' }] } })).toBeNull();
    expect(spotterEnd({ ...base, servedRow: { quests: [{ name: 'Family Crest', state: 'complete' }] } })).toBe('quest');
    // A rune axe ends only the runite spotter.
    expect(spotterEnd({ ...base, servedRow: { bank: [{ id: 1359, count: 1 }] } })).toBeNull();
    expect(spotterEnd({ ...base, site: 'heroes-runite', servedRow: { bank: [{ id: 1359, count: 1 }] } })).toBe('axe');
    expect(SITE_WATCH['shilo-gems'].rocks).toHaveLength(7);
    const gem = { id: 2111, x: 2820, z: 2998, level: 0, optionsWithIndex: mine };
    expect(SITE_WATCH['shilo-gems'].isUp([gem], { x: 2820, z: 2998, level: 0 })).toBe(true);
    expect(SITE_WATCH['shilo-gems'].isUp([{ ...gem, id: 452, optionsWithIndex: [] }], { x: 2820, z: 2998, level: 0 })).toBe(false);
});

test('the spotter goes to the first site row within reach of the served account, and leaves it once the account is past it', async () => {
    const { nextSpotStop, rowPassed, siteOfStep } = await import('../src/gather/runite-spot');
    expect(siteOfStep('scripts/route/crest-prep.ts')).toBe('shilo-gems');
    expect(siteOfStep('scripts/route/rune-axe.ts CAP=5000')).toBe('heroes-runite');
    expect(siteOfStep('scripts/aio-quester.ts sweep crest')).toBeNull();
    const order = [
        { row: 'a', steps: ['scripts/aio-quester.ts sweep a'] },
        { row: 'b', steps: [] },
        { row: 'rune-axe', steps: ['scripts/route/rune-axe.ts CAP=5000'] },
        { row: 'c', steps: [] },
        { row: 'family-crest', steps: ['scripts/aio-skiller.ts foraging', 'scripts/route/crest-prep.ts'] },
    ];
    expect(nextSpotStop(order, 'a', 1)).toBeNull();
    expect(nextSpotStop(order, 'a', 2)).toEqual({ site: 'heroes-runite', row: 'rune-axe', rowsAway: 2 });
    expect(nextSpotStop(order, 'rune-axe', 0)).toEqual({ site: 'heroes-runite', row: 'rune-axe', rowsAway: 0 });
    expect(nextSpotStop(order, 'c', 3)).toEqual({ site: 'shilo-gems', row: 'family-crest', rowsAway: 1 });
    // An account whose row is not in the order: no guess.
    expect(nextSpotStop(order, 'gone', 9)).toBeNull();
    expect(nextSpotStop(order, null, 9)).toBeNull();
    expect(rowPassed(order, 'c', 'rune-axe')).toBe(true);
    expect(rowPassed(order, 'rune-axe', 'rune-axe')).toBe(false);
    expect(rowPassed(order, 'gone', 'rune-axe')).toBe(false);
});
