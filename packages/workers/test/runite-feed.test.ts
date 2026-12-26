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

test('a miner that leaves the basement gives the depletion of the rock it stood at', () => {
    const s = runiteFeedWatch();
    const others = crowd(1224);
    expect(s.observe([row('jam', EAST), row('bas', EAST), row('tree', WEST), ...others], T0)).toEqual([]);
    // A step to the other rock is no ore.
    expect(s.observe([row('jam', WEST), row('bas', WEST), row('tree', WEST), ...others], T0 + FEED_STEP_MS)).toEqual([]);
    const [mined] = s.observe([row('jam', STAIRS), row('bas', WEST), row('tree', EAST), ...others], T0 + 2 * FEED_STEP_MS);
    expect(mined).toMatchObject({ x: 2937, z: 9882 });
    const spot = s.snapshot(T0 + 2 * FEED_STEP_MS);
    expect([spot.by, spot.respawnTicks]).toEqual([FEED_SPOTTER, 1663]);
    expect(nextSnipe(spot, T0 + FEED_STEP_MS)).toEqual({ x: 2937, z: 9882, dueTicks: 1663 });
    // A player that leaves long before the rock is due took no ore from it.
    expect(s.observe([row('jam', STAIRS), row('bas', STAIRS), row('tree', EAST), ...others], T0 + 3 * FEED_STEP_MS)).toEqual([]);
});

test('a miner that waited at one rock and looked at the other times the rock where it waited', () => {
    const s = runiteFeedWatch(), at = (k: number) => T0 + k * FEED_STEP_MS;
    for (let k = 0; k <= 10; k++) s.observe([row('jam', EAST), row('tree', WEST)], at(k));
    for (let k = 11; k <= 14; k++) expect(s.observe([row('jam', WEST), row('tree', WEST)], at(k))).toEqual([]);
    expect(s.observe([row('jam', STAIRS), row('tree', WEST)], at(15))).toMatchObject([{ x: 2941, z: 9884 }]);
    expect(nextSnipe(s.snapshot(at(15)), at(10))).toEqual({ x: 2941, z: 9884, dueTicks: scaledRespawn(2) });
    // The other player waited at the west rock until it left.
    for (let k = 16; k <= 80; k++) s.observe([row('jam', STAIRS), row('tree', WEST)], at(k));
    expect(s.observe([row('jam', STAIRS), row('tree', STAIRS)], at(81))).toMatchObject([{ x: 2937, z: 9882 }]);
});

test('a logout, a feed gap and an own account give no depletion', () => {
    const s = runiteFeedWatch({ ignore: new Set(['mine']) });
    s.observe([row('jam', EAST), row('mine', WEST), row('gap', WEST)], T0);
    expect(s.observe([row('mine', STAIRS), row('gap', WEST)], T0 + FEED_STEP_MS)).toEqual([]);
    expect(s.live(T0 + FEED_STEP_MS + FEED_LOST_MS)).toBe(true);
    expect(s.live(T0 + FEED_STEP_MS + FEED_LOST_MS + 1)).toBe(false);
    expect(s.observe([row('gap', STAIRS)], T0 + 3 * FEED_LOST_MS)).toEqual([]);
});

test('the feed watch writes the record that the runner and the miner read, and leaves a spotter account\'s record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runite-feed-')), path = join(dir, 'spot.json');
    let accept: (rows: RosterRow[]) => void = () => {}, open = 0;
    const lines: string[] = [];
    const follow = (f: (rows: RosterRow[]) => void) => { accept = f; open++; return () => { open--; }; };
    try {
        const end = startRuniteFeed({ path, follow, line: l => lines.push(l) });
        accept([row('jam', EAST)]);
        accept([row('jam', STAIRS)]);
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
