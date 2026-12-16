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
