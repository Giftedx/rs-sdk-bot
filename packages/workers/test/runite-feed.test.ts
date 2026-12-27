import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RosterRow } from '../../core/src/roster-feed';
import { FEED_LOST_MS, FEED_SPOTTER, FEED_STEP_MS, runiteFeedWatch, scaledRespawn, startRuniteFeed } from '../src/gather/runite-feed';
import { nextSnipe, readRuniteSpot, spotterWake, writeRuniteSpot } from '../src/gather/runite-spot';

const WEST = { x: 2937, z: 9883 }, EAST = { x: 2940, z: 9884 }, STAIRS = { x: 2925, z: 9910 };
const T0 = 1_000_000;
const row = (name: string, p: { x: number; z: number }, level = 0): RosterRow => [name.length, name, p.x, p.z, level, 126];
const crowd = (n: number) => Array.from({ length: n }, (_, i): RosterRow => [2000 + i, `p${i}`, 3200, 3200, 0, 3]);

test('the respawn follows the player count of the server, with at most 2000 players counted', () => {
    expect([scaledRespawn(0), scaledRespawn(1227), scaledRespawn(2000), scaledRespawn(3000)]).toEqual([2400, 1663, 1200, 1200]);
});

const at = (k: number) => T0 + k * FEED_STEP_MS;
type Tiles = Record<string, { x: number; z: number }>;
/** One feed frame for each index from `from` to `to`; returns the rocks that the last one shows mined. */
const play = (w: ReturnType<typeof runiteFeedWatch>, from: number, to: number, tiles: Tiles, others: RosterRow[] = []) => {
    let mined: { x: number; z: number }[] = [];
    for (let k = from; k <= to; k++) {
        mined = w.observe([...Object.entries(tiles).map(([n, p]) => row(n, p)), ...others], at(k));
        if (k < to) expect(mined).toEqual([]);
    }
    return mined;
};

test('a miner that runs from its wait to the other rock and leaves it times that rock', () => {
    const w = runiteFeedWatch(), others = crowd(1224);
    expect(play(w, 0, 10, { jam: EAST, bas: EAST, tree: WEST }, others)).toEqual([]);
    // The west rock is up: one frame of the run is between the rocks.
    expect(play(w, 11, 11, { jam: { x: 2938, z: 9885 }, bas: EAST, tree: WEST }, others)).toEqual([]);
    expect(play(w, 12, 14, { jam: WEST, bas: EAST, tree: WEST }, others)).toEqual([]);
    expect(play(w, 15, 15, { jam: STAIRS, bas: EAST, tree: WEST }, others)).toMatchObject([{ x: 2937, z: 9882 }]);
    const spot = w.snapshot(at(15));
    expect([spot.by, spot.respawnTicks]).toEqual([FEED_SPOTTER, 1663]);
    expect(nextSnipe(spot, at(14))).toEqual({ x: 2937, z: 9882, dueTicks: 1663 });
    // The west rock is down now: a second run to it before it is due gives no time.
    expect(play(w, 16, 18, { jam: STAIRS, bas: WEST, tree: WEST }, others)).toEqual([]);
    expect(play(w, 19, 19, { jam: STAIRS, bas: EAST, tree: WEST }, others)).toEqual([]);
});

test('a miner that walks out of the basement from its wait gives no time', () => {
    const w = runiteFeedWatch();
    play(w, 0, 20, { tree: WEST });
    expect(play(w, 21, 21, { tree: STAIRS })).toEqual([]);
    expect(w.snapshot(at(21)).rocks.map(r => r.up)).toEqual([null, null]);
});

test('a logout, a feed gap and an own account give no time', () => {
    const w = runiteFeedWatch({ ignore: new Set(['mine']) });
    play(w, 0, 10, { jam: EAST, mine: EAST, gap: EAST });
    play(w, 11, 11, { jam: WEST, mine: WEST, gap: WEST });
    expect(play(w, 12, 12, { mine: STAIRS, gap: WEST })).toEqual([]);
    expect(w.live(at(12) + FEED_LOST_MS)).toBe(true);
    expect(w.live(at(12) + FEED_LOST_MS + 1)).toBe(false);
    expect(play(w, 30, 30, { gap: STAIRS })).toEqual([]);
});

test('the feed watch writes the record that the runner and the miner read, and leaves a spotter account\'s record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runite-feed-')), path = join(dir, 'spot.json');
    let accept: (rows: RosterRow[]) => void = () => {}, open = 0;
    const lines: string[] = [];
    const follow = (f: (rows: RosterRow[]) => void) => { accept = f; open++; return () => { open--; }; };
    try {
        const end = startRuniteFeed({ path, follow, line: l => lines.push(l) });
        const real = Date.now;
        try {
            for (const [k, p] of [[0, WEST], [4, WEST], [8, WEST], [9, EAST], [10, EAST], [11, STAIRS]] as const) {
                Date.now = () => real() - (11 - k) * FEED_STEP_MS;
                accept([row('jam', p)]);
            }
        } finally { Date.now = real; }
        const spot = readRuniteSpot(Date.now(), path)!;
        expect(spot.rocks.find(r => r.x === 2941)!.up).toBe(false);
        expect(lines.length).toBe(1);
        expect(spotterWake(Date.now(), path)).toBe(false);
        end();
        expect(open).toBe(0);
        writeRuniteSpot({ at: Date.now(), tickMs: 400, rocks: [], by: 'IrnBru' }, path);
        const end2 = startRuniteFeed({ path, follow });
        accept([row('jam', WEST)]);
        accept([row('jam', STAIRS)]);
        end2();
        expect(readRuniteSpot(Date.now(), path)!.by).toBe('IrnBru');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
