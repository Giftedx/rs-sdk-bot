import { expect, test } from 'bun:test';
import { cheaperPlace, crowdOf, KILL_SOURCES, killChanceAt, openTiles, readCrowd, seriesSpawns, seriesTicks } from '../src/gather';

const RANARR = 207;
const t = (x: number, z: number) => ({ x, z, level: 0 });
const TOWER = t(2563, 3355), SEERS = t(2694, 3497), CAMELOT = t(2757, 3478);
const inTower = (p: { x: number; z: number }) => p.x >= 2560 && p.x <= 2564 && p.z >= 3354 && p.z <= 3359;
const row = (name: string, x: number, z: number, level = 0): any => [1, name, x, z, level, 100];
const camped = (n: number) => crowdOf(Array.from({ length: n }, (_, i) => row(`rival${i}`, 2562, 3356)), 'Runner');

test('crowdOf counts the other players within 10 tiles on the same floor', () => {
    const crowd = crowdOf([row('Runner', 2562, 3356), row('a', 2563, 3357), row('b', 2562, 3356, 1), row('c', 2600, 3356)], 'runner');
    expect(crowd(TOWER)).toBe(1);
    expect(crowd(SEERS)).toBe(0);
});

test('readCrowd reads only the live world and gives nothing on a feed fault', async () => {
    let reads = 0;
    const read = async () => { reads++; return [row('a', 2563, 3357)]; };
    expect(await readCrowd('Runner', 'localhost', read)).toBeUndefined();
    expect(reads).toBe(0);
    expect((await readCrowd('Runner', 'rs-sdk.maxbittker.com', read))?.(TOWER)).toBe(1);
    expect(await readCrowd('Runner', 'rs-sdk.maxbittker.com', async () => { throw Error('down'); })).toBeUndefined();
});

test('a ranarr comes from a druid at 57 of 128 herbs and from a man at 23 of 128', () => {
    expect(killChanceAt(RANARR, TOWER)).toBeCloseTo((57 / 128) * (11 / 128), 6);
    expect(killChanceAt(RANARR, SEERS)).toBeCloseTo((23 / 128) * (11 / 128), 6);
    expect(1 - (1 - KILL_SOURCES[RANARR]!.chance) ** KILL_SOURCES[RANARR]!.minAttempts!).toBeGreaterThan(0.98);
});

test('the ranarr hunt takes the empty druid tower, and the men of Seers while four players hold the tower', () => {
    expect(inTower(seriesSpawns(RANARR, 1, CAMELOT)[0]!)).toBe(true);
    const first = seriesSpawns(RANARR, 1, CAMELOT, undefined, camped(4))[0]!;
    expect(Math.abs(first.x - SEERS.x) + Math.abs(first.z - SEERS.z)).toBeLessThan(25);
    expect(seriesTicks(RANARR, 1, TOWER, camped(4))).toBeGreaterThan(2.5 * seriesTicks(RANARR, 1, TOWER));
});

test('a running hunt moves only when another place is much cheaper', () => {
    const g = { id: RANARR, count: 1, how: 'kill' as const }, skill = () => 99;
    expect(cheaperPlace(g, TOWER, openTiles, camped(0), skill)).toBeUndefined();
    expect(cheaperPlace(g, TOWER, openTiles, camped(1), skill)).toBeUndefined();
    const to = cheaperPlace(g, TOWER, openTiles, camped(5), skill)!;
    expect(inTower(to)).toBe(false);
});
