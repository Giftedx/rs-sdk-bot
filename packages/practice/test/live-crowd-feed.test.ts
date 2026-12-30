import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { addFeed, crowdOf, crowdSums, withFeed, ZOO_ROCKS } from '../../../tools/live-crowd';
import { feedWatch, passOf, regionsFor, SIDE, type FeedTick } from '../../../tools/live-crowd-feed';
import { feedTapes, withFeed as tapesWithFeed } from '../../../tools/live-tapes';
import crowdFile from '../src/live-crowd.json';
import type { Crowd } from '../src/live-crowd';
import type { Tape } from '../src/live-tapes';

const DRAGON = 55, PLACE = '55 45_153', ROCK = '2910 9800 0';
const play = (ticks: Partial<FeedTick>[], own: number[] = []) => {
    const watch = feedWatch({ x: 2880, z: 9728 }, new Map([[ROCK, 2092], ['3400 9800 0', 2092]]), new Set(own), id => id === DRAGON);
    ticks.forEach((m, k) => watch.tick({ t: 'tick', k: 100 + k, ...m }));
    return watch.close();
};
const quiet = (n: number): Partial<FeedTick>[] => Array.from({ length: n }, () => ({}));
const dragon = { i: 1, f: 1 as const, t: DRAGON, x: 2904, z: 9802, l: 0 };

test('a fight of another player counts from the turn of the monster to its death', () => {
    const { sums, ticks } = play([{ n: [dragon] }, ...quiet(9), { n: [{ i: 1, fe: 32768 + 7 }] }, ...quiet(19), { n: [{ i: 1, hm: [[9, 1]], hp: [0, 105] }] }, { rn: [1] }, ...quiet(8)]);
    expect(ticks).toBe(39);
    expect(sums.npcs.get(PLACE)).toEqual({ seen: 31, fights: 1, deaths: 1, ticks: 20 });
});

test('a pickpocket, a fight of our own account and a man of the town are no fights', () => {
    const turn = (slot: number, hm?: [number, number][]) => [{ n: [dragon] }, { n: [{ i: 1, fe: 32768 + slot, ...hm && { hm, hp: [90, 105] as const } }] }, ...quiet(30), { n: [{ i: 1, fe: -1 }] }];
    expect(play(turn(7)).sums.npcs.get(PLACE)!.fights).toBe(0);
    expect(play(turn(7, [[9, 1]]), [7]).sums.npcs.get(PLACE)!.fights).toBe(0);
    expect(play(turn(7, [[9, 1]])).sums.npcs.get(PLACE)).toMatchObject({ fights: 1, deaths: 0, ticks: 30 });
    expect(play([{ n: [{ ...dragon, t: 1 }] }, ...quiet(20)]).sums.npcs.size).toBe(0);
});

test('a fight goes on over a short turn away, and a long one ends it', () => {
    const hit = { n: [{ i: 1, hm: [[9, 1]], hp: [90, 105] as const }] };
    expect(play([{ n: [dragon] }, hit, ...quiet(7), hit, ...quiet(20)]).sums.npcs.get(PLACE)).toMatchObject({ fights: 1, ticks: 8 });
    expect(play([{ n: [dragon] }, hit, ...quiet(12), hit, ...quiet(20)]).sums.npcs.get(PLACE)).toMatchObject({ fights: 2, ticks: 0 });
});

test('a monster that walks to the next map square counts there', () => {
    const { sums } = play([{ n: [{ ...dragon, x: 2943 }] }, { n: [{ i: 1, m: [4] }] }, ...quiet(10)]);
    expect(sums.npcs.get('55 46_153')!.seen).toBe(10);
});

test('a rock counts its empty time and each time another player empties it', () => {
    const empty = { e: 'la', x: 2910, z: 9800, l: 0, id: 450 }, full = { ...empty, id: 2092 };
    // Empty at the start: no take. Then full, taken by another player, and full again.
    const { sums } = play([{ w: [empty] }, ...quiet(9), { w: [full] }, ...quiet(19), { w: [empty] }, ...quiet(14), { w: [full] }, ...quiet(5)]);
    expect(sums.stock.get(ROCK)).toEqual({ full: 2092, empty: 450, fullTicks: 25, emptyTicks: 25, takes: 1 });
    expect(sums.stock.has('3400 9800 0')).toBe(false);
    const ours = play([{ p: [{ i: 7, f: 1, x: 2909, z: 9800, l: 0 }] }, ...quiet(9), { w: [empty] }, ...quiet(9)], [7]);
    expect(ours.sums.stock.get(ROCK)).toMatchObject({ takes: 0, emptyTicks: 0, fullTicks: 10 });
});

test('a pass in which nobody came lowers the chance of a take', () => {
    const empty = { e: 'la', x: 2910, z: 9800, l: 0, id: 450 }, full = { ...empty, id: 2092 };
    const busy = passOf(play([...quiet(20), { w: [empty] }, ...quiet(9), { w: [full] }, ...quiet(20), { w: [empty] }, ...quiet(9), { w: [full] }, ...quiet(20), { w: [empty] }, ...quiet(9)]).sums), still = passOf(play(quiet(301)).sums);
    expect(still.stock).toEqual([[ROCK, { full: 2092, empty: 0, fullTicks: 300, emptyTicks: 0, takes: 0 }]]);
    const chance = (passes: (typeof busy)[]) => crowdOf(addFeed(passes)).stock[ROCK]![2];
    expect(chance([busy, still, still, still])).toBeLessThan(chance([busy]) / 5);
});

test('a rock of the Wilderness is unknown, for the feed never tells of it', () => {
    const watch = feedWatch({ x: 2944, z: 3456 }, new Map([['3020 3700 0', 2092], ['3020 3500 0', 2092]]), new Set(), () => false);
    for (let k = 0; k < 9; k++) watch.tick({ t: 'tick', k });
    expect([...watch.close().sums.stock.keys()]).toEqual(['3020 3500 0']);
});

test('a feed is read on a checkout that holds no tick record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'crowd-feed-'));
    try {
        const file = join(dir, 'feed.jsonl');
        writeFileSync(file, JSON.stringify({ at: '2026-12-30T22:10:00.000Z', npcs: [], stock: [], tapes: [] }) + '\n');
        for (const tool of ['live-crowd', 'live-tapes']) {
            const run = Bun.spawnSync([process.execPath, resolve(import.meta.dir, `../../../tools/${tool}.ts`), '--feed', file, '--base', dir], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
            expect({ tool, code: run.exitCode, error: run.stderr.toString() }).toEqual({ tool, code: 0, error: '' });
        }
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the feed replaces the places that it watched for long enough and keeps the others', () => {
    const old = { share: 0.2, hold: 30, dies: 1 }, stock = [2092, 450, 900, 20] as const;
    const base: Crowd = { npcs: { [PLACE]: old, '49 44_153': old, '122 45_51': old }, locks: { pipe: 6 }, stock: { [ROCK]: stock, '2911 9800 0': stock } };
    const pass = { npcs: [[PLACE, { seen: 1_000, fights: 10, deaths: 9, ticks: 300 }], ['49 44_153', { seen: 900, fights: 9, deaths: 9, ticks: 90 }], ['122 45_51', { seen: 4_000, fights: 0, deaths: 0, ticks: 0 }]] as [string, { seen: number; fights: number; deaths: number; ticks: number }][],
        stock: [[ROCK, { full: 2092, empty: 450, fullTicks: 500, emptyTicks: 500, takes: 20 }]] as [string, { full: number; empty: number; fullTicks: number; emptyTicks: number; takes: number }][] };
    const sums = addFeed([pass, pass]);
    const out = withFeed(base, sums);
    expect(out.npcs[PLACE]).toEqual({ share: 0.3, hold: 30, dies: 0.9 });
    // Two passes make 1,800 ticks. One alone is too short. A place with no other player keeps its row at a share of 0.
    expect(out.npcs['49 44_153']!.share).toBe(0.1);
    expect(withFeed(base, addFeed([pass])).npcs['49 44_153']).toEqual(old);
    expect(out.npcs['122 45_51']).toEqual({ ...old, share: 0 });
    expect(out.stock[ROCK]![3]).toBe(25);
    // Nobody came to the second rock of the kind in 5,000 ticks: it stays full for 50 times as long as the busy one.
    const idle = withFeed(base, addFeed([pass, pass, { npcs: [], stock: [['2905 9803 0', { full: 2092, empty: 450, fullTicks: 5_000, emptyTicks: 0, takes: 0 }]] }])).stock;
    expect(idle[ROCK]![2] / idle['2905 9803 0']![2]).toBeGreaterThan(50);
    expect(out.stock['2911 9800 0']).toEqual(stock);
    expect(out.locks).toEqual({ pipe: 6 });
    expect(crowdOf(crowdSums()).npcs).toEqual({});
});

test('the rocks where live accounts mined at the pace of a free rock get no row', () => {
    const key = ZOO_ROCKS[0]!, row = { full: 2092, empty: 450, fullTicks: 5_000, emptyTicks: 600, takes: 50 };
    const out = withFeed({ npcs: {}, locks: {}, stock: { [key]: [2092, 450, 7249, 12] } }, addFeed([{ npcs: [], stock: [[key, row], [ROCK, row]] }])).stock;
    expect(Object.keys(out)).toEqual([ROCK]);
    expect(ZOO_ROCKS.filter(k => k in crowdFile.stock)).toEqual([]);
});

test('few regions hold every place with room around it', () => {
    const tiles = [{ x: 2904, z: 9801 }, { x: 2858, z: 9846 }, { x: 2690, z: 3427 }, { x: 3044, z: 9769 }], regions = regionsFor(tiles);
    expect(regions.length).toBe(2);
    for (const t of tiles) expect(regions.some(r => t.x - r.x >= 24 && t.z - r.z >= 24 && t.x < r.x + SIDE - 20 && t.z < r.z + SIDE - 20)).toBe(true);
});

test('a place of the feed gives the tape that an account there would see, without our own accounts', () => {
    const at = { x: 2904, z: 9808, level: 0 }, slot = (i: number, x: number) => ({ i, f: 1 as const, x, z: 9809, l: 0 });
    const watch = feedWatch({ x: 2880, z: 9728 }, new Map(), new Set([9]), id => id === DRAGON, { places: [at, { x: 5000, z: 9808, level: 0 }], combat: new Map([[7, 90]]) });
    const ticks: Partial<FeedTick>[] = [{ n: [dragon], p: [slot(7, 2901), slot(9, 2902), slot(8, 2960)] }, ...quiet(9),
        { n: [{ i: 1, fe: 32768 + 7, hm: [[9, 1]], hp: [96, 105] }] }, ...quiet(19), { p: [{ i: 7, m: [4] }] }, ...quiet(9)];
    ticks.forEach((m, k) => watch.tick({ t: 'tick', k: 100 + k, ...m }));
    const { tapes } = watch.close();
    expect(tapes).toEqual([{ x: 2904, z: 9808, l: 0, n: 39, p: [[90, 0, -3, 1, 30, 1, 0, 9, 0, 0]], f: [[10, 39, DRAGON, 0, -6, 0, 0]] }]);
});

test('the tapes of a watched place replace the old ones in reach, and a short watch replaces none', () => {
    const tape = (x: number, n: number, z = 9808): Tape => ({ x, z, l: 0, n, p: [], f: [] });
    const file = [tape(2900, 400), tape(2917, 400), tape(2904, 400, 3295)];
    expect(tapesWithFeed(file, [tape(2904, 400), tape(2904, 400), tape(2904, 200)])).toEqual([tape(2917, 400), tape(2904, 400, 3295), tape(2904, 400), tape(2904, 400), tape(2904, 200)]);
    expect(tapesWithFeed(file, [tape(2904, 400), tape(2904, 400)])).toEqual(file);
    expect(feedTapes({ at: '2026-12-30T22:10:00.000Z', tapes: [tape(2904, 400)] })).toEqual([{ ...tape(2904, 400), h: 22 }]);
});
