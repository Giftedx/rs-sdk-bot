import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addRecord, crowdOf, crowdSums } from '../../../tools/live-crowd';
import { CROWD_FILE, crowdKey, crowdOn, crowdTicks, LOCKS, stockTicks, takeChance, withShares, type Crowd, type CrowdNpc } from '../src/live-crowd';
import { shelfRandom } from '../src/live-shelves';
import { engineCommand } from '../src/stack';

const DRAGON = 55, HERE = { x: 2904, z: 9808, level: 0 };
type Npc = { -readonly [K in keyof CrowdNpc]: CrowdNpc[K] } & { back: number };

/** Dragons at the spot that respawn after 30 ticks. `ours` are the ones that our account fights. */
const world = (crowd: Crowd, seed = 'a', count = 40) => {
    const npcs: Npc[] = Array.from({ length: count }, (_, i) => ({ type: DRAGON, startX: 2900 + i % 8, startZ: 9804 + i % 5, x: 2900 + i % 8, z: 9804 + i % 5, level: 0, isActive: true, back: 0 }));
    const held = new Set<Npc>(), ours = new Set<Npc>(), deaths: Npc[] = [], locks: { name: string; tick: number }[] = [];
    const step = crowdTicks<Npc>(crowd, npcs, {
        busy: n => ours.has(n) && (held.delete(n), true),
        hold: n => { held.add(n); },
        free: n => { held.delete(n); },
        kill: n => { held.delete(n); n.isActive = false; n.back = 30; deaths.push(n); },
        lock: (name, tick) => { locks.push({ name, tick }); },
    }, shelfRandom(seed));
    let tick = 0;
    const run = (ticks: number, at = HERE) => Array.from({ length: ticks }, () => {
        for (const n of npcs) if (!n.isActive && --n.back <= 0) n.isActive = true;
        step([at], ++tick);
        return held.size / Math.max(1, npcs.filter(n => n.isActive).length);
    });
    return { npcs, held, ours, deaths, locks, run };
};
const dragons = (share: number, hold: number, dies = 1): Crowd => ({ npcs: { [crowdKey(DRAGON, HERE.x, HERE.z)]: { share, hold, dies } }, locks: {}, stock: {} });
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

test('the crowd holds the live share of the monsters, from the first tick on, and kills them', () => {
    const w = world(dragons(0.25, 50));
    expect(w.run(1)[0]).toBeWithin(0.08, 0.45);
    expect(mean(w.run(20_000))).toBeWithin(0.21, 0.29);
    expect(w.deaths.length).toBeGreaterThan(100);
});

test('a monster whose live fights end with no death stays in the world', () => {
    const w = world(dragons(0.4, 15, 0));
    expect(mean(w.run(5_000))).toBeWithin(0.33, 0.47);
    expect(w.deaths).toEqual([]);
});

test('a monster that our account fights is never taken, and nothing is taken far from an account', () => {
    const w = world(dragons(0.6, 50));
    w.npcs.slice(0, 5).forEach(n => w.ours.add(n));
    w.run(500);
    expect(w.npcs.slice(0, 5).some(n => w.held.has(n) || w.deaths.includes(n))).toBe(false);
    const away = world(dragons(0.6, 50));
    away.run(500, { x: 3200, z: 3200, level: 0 });
    expect(away.held.size + away.deaths.length).toBe(0);
});

test('other players enter each pipe at the live gap, and only while an account is near', () => {
    const name = 'gnome_obstacle_pipe_used', w = world({ npcs: {}, locks: { [name]: 6 }, stock: {} });
    w.run(18_000, { x: 2484, z: 3428, level: 0 });
    // One entry each 12 + 6 ticks, locked for 12.
    expect(w.locks.length).toBeWithin(900, 1_100);
    const before = w.locks.length;
    w.run(500, HERE);
    expect(w.locks.length).toBe(before);
});

test('a repeat of a seed meets the same crowd, and another seed another one', () => {
    expect(world(dragons(0.25, 50)).run(500)).toEqual(world(dragons(0.25, 50)).run(500));
    expect(world(dragons(0.25, 50), 'b').run(500)).not.toEqual(world(dragons(0.25, 50)).run(500));
    expect(takeChance({ share: 0.5, hold: 50 })).toBeCloseTo(0.02);
});

test('the lockstep engine alone gets the crowd', () => {
    const start = (crowd: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, undefined, undefined, crowd);
    expect(start('1').cmd.join(' ')).toMatch(/--preload \S*live-crowd\.ts/);
    expect(start('1').env).toMatchObject({ SIM_ENGINE_LIVE_CROWD: '1' });
    expect(start(undefined).cmd.join(' ')).not.toContain('live-crowd');
    expect(start('1', false).cmd.join(' ')).not.toContain('live-crowd');
    expect(() => crowdOn('50')).toThrow('SIM_LIVE_CROWD');
});

test('the tool reads fights, deaths and pipe entries from a live record', () => {
    const npc = (index: number, target: number, distance = 5) => `{"kind":"npc","id":55,"index":${index},"name":"Blue dragon","combatLevel":111,"x":2904,"z":9810,"tileX":2903,"tileZ":9809,"size":4,"distance":${distance},"hp":null,"targetIndex":${target},"inCombat":true}`;
    const player = (index: number, x: number, z: number) => `{"kind":"player","index":${index},"name":"someone","combatLevel":90,"x":1,"z":1,"worldX":${x},"worldZ":${z},"distance":3}`;
    const line = (t: number, parts: string) => `{"k":"s","t":${t},"d":{"tick":${t},${parts}}}`;
    const sums = crowdSums();
    addRecord([
        line(1, `"player":{"name":"us","worldX":2904,"worldZ":9808},"nearbyNpcs":[${npc(1, 32768 + 7)},${npc(2, 32768 + 9)}],"nearbyPlayers":[${player(7, 2905, 9810)}]`),
        ...Array.from({ length: 10 }, (_, i) => line(2 + i, `"nearbyNpcs":[${npc(1, 32768 + 7)},${npc(2, 32768 + 9)}]`)),
        // The dragon of the other player is dead. The one that faces our own slot 9 is no fight of another player.
        line(12, `"nearbyNpcs":[${npc(2, 32768 + 9)}]`),
        line(13, `"player":{"name":"us","worldX":2484,"worldZ":3428},"nearbyNpcs":[],"nearbyPlayers":[]`),
        line(14, `"nearbyPlayers":[${player(7, 2484, 3433)}]`),
        line(16, `"nearbyPlayers":[${player(7, 2484, 3437)}]`),
        line(40, `"nearbyPlayers":[${player(7, 2484, 3431)}]`),
    ], sums);
    expect(sums.npcs.get('55 45_153')).toMatchObject({ fights: 1, deaths: 1, ticks: 10 });
    expect(sums.locks.get('gnome_obstacle_pipe_used')!.entries).toBe(2);
    expect(crowdOf(sums, 1).npcs['55 45_153']).toMatchObject({ hold: 10, dies: 1 });
});

test('the tracked file holds monsters that stand in their map square, and obstacles of the server', () => {
    const crowd = JSON.parse(readFileSync(CROWD_FILE, 'utf8')) as Crowd, rows = Object.entries(crowd.npcs);
    const npcs = new Set((JSON.parse(readFileSync(resolve(import.meta.dir, '../../../knowledge/npcs.json'), 'utf8')) as { id: number }[]).map(n => n.id));
    expect(rows.length).toBeGreaterThan(40);
    for (const [key, f] of rows) {
        expect(key).toMatch(/^\d+ \d+_\d+$/);
        expect(npcs.has(parseInt(key))).toBe(true);
        // A place that a watch of the feed found empty keeps its row at 0.
        expect(f.share).toBeWithin(0, 0.95);
        expect(f.hold).toBeGreaterThanOrEqual(1);
        expect(f.dies).toBeWithin(0, 1.01);
    }
    expect(Object.keys(crowd.locks).every(name => LOCKS[name])).toBe(true);
});

const rock = (id: number, x: number, distance: number) => `{"id":${id},"name":"${id === 450 ? 'Rocks' : 'Rocks iron ore'}","x":${x},"z":9800,"level":0,"distance":${distance},"options":[]}`;
test('the tool counts how often other players empty a rock and how long, and leaves out what stands beside our account', () => {
    const line = (t: number, parts: string) => `{"k":"s","t":${t},"d":{"tick":${t},${parts}}}`, locs = (far: number, near: number) => `"nearbyLocs":[${rock(far, 2910, 6)},${rock(near, 2905, 1)}]`;
    const sums = crowdSums(), rounds = 40;
    addRecord(Array.from({ length: rounds }, (_, r) => [
        line(1 + 100 * r, `"player":{"name":"Us","combatLevel":3,"worldX":2904,"worldZ":9800,"level":0},${locs(2092, 2092)}`),
        ...Array.from({ length: 22 }, (_, i) => line(5 + 100 * r + 4 * i, i === 2 ? locs(450, 450) : i === 7 ? locs(2092, 2092) : '"tickOnly":1')),
    ]).flat(), sums);
    // Each round is 100 ticks long, and a gap of more than 5 ticks ends the look. The far rock is empty for 20 of them.
    expect(sums.stock.get('2910 9800 0')).toMatchObject({ full: 2092, empty: 450, takes: rounds, emptyTicks: 20 * rounds });
    expect(sums.stock.get('2905 9800 0')).toMatchObject({ takes: 0, emptyTicks: 0, fullTicks: 0 });
    const { stock } = crowdOf(sums, 1);
    expect(stock['2910 9800 0']!.slice(0, 2)).toEqual([2092, 450]);
    expect(stock['2910 9800 0']![3]).toBe(20);
});

test('a rock is empty for the live share of the time, and only near an account', () => {
    const stock = { '2910 9800 0': [2092, 450, 1_000, 25] as const, '3300 9800 0': [2092, 450, 50_000, 25] as const };
    let until = -1, now = 0, away = 0, gone = 0;
    const step = stockTicks(stock, (x, _z, _level, full, empty, ticks) => {
        expect([full, empty]).toEqual([2092, 450]);
        if (x !== 2910) away++; else if (now >= until) until = now + ticks;
    }, shelfRandom('rocks'));
    for (; now < 100_000; now++) { step([{ x: 2904, z: 9800, level: 0 }], now); if (now < until) gone++; }
    // 1 chance in 100 for each full tick and 25 empty ticks: 20% of the time.
    expect(gone / now).toBeWithin(0.17, 0.23);
    expect(away).toBe(0);
});

test('a feed watch replaces the share of a place, and an unknown place is refused', () => {
    const file = JSON.parse(readFileSync(CROWD_FILE, 'utf8')) as Crowd;
    const now = withShares(file, '55 45_153=0.62,52 45_152=0.13');
    expect(now.crowd.npcs['55 45_153']).toEqual({ ...file.npcs['55 45_153']!, share: 0.62 });
    expect([...now.squares]).toEqual(['45_153', '45_152']);
    expect(withShares(file, undefined).crowd.npcs).toEqual(file.npcs);
    for (const bad of ['55 45_153=1.2', '99999 45_153=0.5', '55=0.5']) expect(() => withShares(file, bad)).toThrow();
});

test('a bench case turns the crowd on by its engine settings', () => {
    const cmd = (engineEnv?: Record<string, string>) => engineCommand({ instance: 'x', lockstep: {}, ...(engineEnv ? { engineEnv } : {}) } as Parameters<typeof engineCommand>[0], 1).cmd.join(' ');
    expect(cmd()).not.toContain('live-crowd');
    expect(cmd({ SIM_LIVE_CROWD: '1' })).toContain('live-crowd');
});

test('an account that comes back after a short wait finds the rocks as empty as one that stayed', () => {
    const random = shelfRandom('back');
    let gone = 0;
    for (let i = 0; i < 2_000; i++) {
        let taken = false;
        const step = stockTicks({ '2910 9800 0': [2092, 450, 2_300, 284] }, () => { taken = true; }, random), at = [{ x: 2904, z: 9800, level: 0 }];
        step(at, 0);
        taken = false;
        step(at, 62);
        if (taken) gone++;
    }
    // 87% in the long run, and 80% of that after 62 ticks.
    expect(gone / 2_000).toBeWithin(0.65, 0.75);
});
