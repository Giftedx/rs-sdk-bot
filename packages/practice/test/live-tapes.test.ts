import { expect, test } from 'bun:test';
import { sample, tapesOf, withSquare } from '../../../tools/live-tapes';
import { ONLINE } from '../src/live-crowd';
import { shelfRandom } from '../src/live-shelves';
import { clearSite, readTapes, tapeTicks, TAPE_TICKS, type Tape, type TapeWorld } from '../src/live-tapes';

const player = (index: number, x: number, z: number, name = 'someone') => `{"kind":"player","index":${index},"name":"${name}","combatLevel":90,"x":1,"z":1,"worldX":${x},"worldZ":${z},"distance":3}`;
const dragon = (index: number, target: number) => `{"kind":"npc","id":55,"index":${index},"name":"Blue dragon","combatLevel":111,"x":2904,"z":9810,"tileX":2903,"tileZ":9809,"size":4,"distance":5,"hp":null,"targetIndex":${target},"inCombat":true}`;
const line = (t: number, parts: string) => `{"k":"s","t":${t},"d":{"tick":${t},${parts}}}`;
const us = '"player":{"name":"Us","combatLevel":3,"worldX":2904,"worldZ":9808,"level":0}';

test('a live record becomes a tape with the steps, the fight and its end', () => {
    const tapes = tapesOf([
        line(1, `${us},"nearbyNpcs":[${dragon(1, 32768 + 7)}],"nearbyPlayers":[${player(7, 2905, 9810)},${player(9, 2904, 9808, 'us')}]`),
        line(3, `"nearbyPlayers":[${player(7, 2906, 9811)}]`),
        ...Array.from({ length: 4 }, (_, i) => line(5 + 2 * i, `"nearbyNpcs":[${dragon(1, 32768 + 7)}]`)),
        line(12, '"nearbyNpcs":[]'),
        line(14, '"nearbyPlayers":[]'),
        ...Array.from({ length: 5 }, (_, i) => line(17 + 3 * i, '"tickOnly":1')),
    ]);
    expect(tapes).toHaveLength(1);
    // Our own account is no other player. The other one stood 13 ticks in view, took one step and won its fight.
    expect(tapes[0]).toEqual({ x: 2904, z: 9808, l: 0, n: 28, p: [[90, 0, 1, 2, 2, 1, 1, 11, 0, 0]], f: [[0, 10, 55, 0, 2, 1, 0]] });
});

const stage = () => {
    const shown = new Map<number, [number, number]>(), fights: number[][] = [];
    const world: TapeWorld = {
        show(id, _combat, x, z) { expect(shown.has(id)).toBe(false); shown.set(id, [x, z]); },
        move(id, x, z) { expect(shown.has(id)).toBe(true); shown.set(id, [x, z]); },
        hide(id) { expect(shown.delete(id)).toBe(true); },
        fight(id, npc, x, z, _level, ticks) { fights.push([id, npc, x, z, ticks]); },
    };
    return { shown, fights, world };
};
const AT = { x: 2904, z: 9808, level: 0 };
const one: Tape = { x: 2904, z: 9808, l: 0, n: 30, p: [[90, 0, 1, 2, 2, 1, 1, 11, 0, 0]], f: [[2, 10, 55, 0, 2, 1, 0]] };

test('a tape plays its steps and its fight on their ticks', () => {
    const s = stage(), play = tapeTicks([one], s.world, () => 0), seen: unknown[] = [];
    for (let t = 0; t <= 14; t++) { expect(play([AT])).toEqual([]); seen.push([...s.shown.values()][0]); }
    expect(seen.slice(0, 4)).toEqual([[2905, 9810], [2905, 9810], [2906, 9811], [2906, 9811]]);
    expect(seen[13]).toBeUndefined();
    expect(s.fights).toEqual([[1, 55, 2904, 9810, 8]]);
});

test('an account that arrives in the middle of a tape meets its players and its fight', () => {
    // The first draw is the moment: tick 6 of 30.
    const s = stage(), play = tapeTicks([one], s.world, () => 6 / 30);
    play([AT]);
    expect([...s.shown.values()]).toEqual([[2906, 9811]]);
    expect(s.fights).toEqual([[1, 55, 2904, 9810, 4]]);
});

test('no account in reach clears the players, and a place with no tape is given back', () => {
    const s = stage(), play = tapeTicks([one], s.world, () => 0), away = { x: 3200, z: 3200, level: 0 };
    play([AT]);
    expect(s.shown.size).toBe(1);
    expect(play([away])).toEqual([away]);
    expect(s.shown.size).toBe(0);
    play([AT]);
    play([]);
    expect(s.shown.size).toBe(0);
});

test('over time a place shows as many players as its tapes, the empty ones too', () => {
    const full: Tape = { ...one, n: 100, p: [[90, 0, 1, 1, 100, 0, 0], [90, 0, 2, 2, 100, 0, 0], [90, 0, 3, 3, 100, 0, 0]], f: [] }, none: Tape = { ...full, n: 300, p: [] };
    const s = stage(), play = tapeTicks([full, none], s.world, shelfRandom('b'));
    let sum = 0;
    for (let t = 0; t < 60_000; t++) { play([AT]); sum += s.shown.size; }
    // 3 players in 100 of 400 ticks: the long empty tape counts 3 times, not 9 times.
    expect(sum / 60_000).toBeWithin(0.65, 0.85);
});

test('a cleared site shows no player for the length of a tape, and other places keep theirs', () => {
    const other: Tape = { ...one, x: 3200, z: 3200 }, there = { x: 3200, z: 3200, level: 0 };
    const s = stage(), play = tapeTicks([one, other], s.world, () => 0);
    clearSite([2890, 2920, 9800, 9820]);
    expect(play([AT])).toEqual([AT]);
    expect(play([there])).toEqual([]);
    for (let t = 2; t < TAPE_TICKS; t++) { play([AT]); expect(s.shown.size).toBe(0); }
    play([AT]);
    expect(s.shown.size).toBe(1);
});

test('the sample keeps whole tapes of each place up to the limit', () => {
    const tapes = Array.from({ length: 50 }, () => ({ ...one, n: 100 }));
    expect(sample([...tapes, { ...one, x: 3200, z: 3200 }], 1_000, shelfRandom('c'))).toHaveLength(11);
});

test('the sample is as busy as all tapes of the place, whatever the draw', () => {
    // 40 tapes of one place, 30 with a player who stays: 75% of the live ticks.
    const empty = { x: 2904, z: 9808, l: 0, n: 400, p: [], f: [] }, busy = { ...empty, p: [[90, 0, 0, 0, 400, 0, 0]] };
    const live = Array.from({ length: 40 }, (_, i) => (i % 4 ? busy : empty));
    for (let seed = 0; seed < 20; seed++) {
        const kept = sample(live, 1_600, shelfRandom(`draw ${seed}`));
        expect(kept).toHaveLength(4);
        expect(kept.filter(t => t.p.length)).toHaveLength(3);
    }
});

test('a fit of one map square leaves the tapes of the other squares', () => {
    const other = { ...one, x: 3200, z: 3200 }, old = { ...one, n: 50 }, fresh = { ...one, n: 60 };
    expect(withSquare([old, other], '45_153', [fresh, { ...other, n: 70 }])).toEqual([other, fresh]);
});

test('the tracked tapes hold numbers alone, and each player keeps to its tape', () => {
    const tapes = readTapes();
    expect(tapes.length).toBeGreaterThan(1_000);
    expect(JSON.stringify(tapes).match(/"[^"]*"/g)!.every(k => /^"[xzlnpfh]"$/.test(k))).toBe(true);
    for (const t of tapes) {
        expect(t.n).toBeWithin(1, TAPE_TICKS + 6);
        for (const p of t.p) {
            let end = p[1]!;
            for (let i = 4; i < p.length; i += 3) end += p[i]!;
            if (end > t.n || (p.length - 4) % 3) throw Error(`a player leaves its tape at ${t.x} ${t.z}: ${end} of ${t.n}`);
        }
        for (const f of t.f) if (f[1] > t.n || f[6] >= t.p.length) throw Error(`a fight leaves its tape at ${t.x} ${t.z}`);
    }
    expect(ONLINE).toBeWithin(1, 2_001);
});
