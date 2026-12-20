import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache, type LegCache } from '../leg-cache';
import { loadPathfinding } from '../pathcache';
import { createWorld, rsPathLength, type Account, type DoorBlock, type PathLength, type Tile, type World } from '../world';
// A test beside the world submodules may import one of them; other files use the facade (world-structure.test.ts).
import { boxKey, changeBuilder, CHUNK_SHIFT, hintLengths, legKey, PATH_MARGIN, withHint, type ChangeTable } from './leg-key';

test('a box key names the changes in the chunks the box touches, in any order, over several tables', () => {
    const one = changeBuilder(), other = changeBuilder();
    one.add(0, 3200, 3200, 2); one.add(0, 3300, 3300, 0, 1, 0, 0); one.add(1, 3200, 3200, 2);
    other.add(1, 3200, 3200, 2); other.add(0, 3300, 3300, 0, 1, 0, 0); other.add(0, 3200, 3200, 2);
    const a = one.build(), b = other.build(), empty = changeBuilder().build();
    expect(boxKey([a], 0, 3190, 3190, 3210, 3210)).toBe(boxKey([b], 0, 3190, 3190, 3210, 3210));
    // The change at 3300,3300 is out of the box; the one at 3200,3200 is in it.
    expect(boxKey([a], 0, 3190, 3190, 3210, 3210)).not.toBe(boxKey([empty], 0, 3190, 3190, 3210, 3210));
    expect(boxKey([a], 0, 3100, 3100, 3150, 3150)).toBe(boxKey([empty], 0, 3100, 3100, 3150, 3150));
    // Another level, another kind or another identity is another change.
    expect(boxKey([a], 1, 3190, 3190, 3210, 3210)).not.toBe(boxKey([empty], 1, 3190, 3190, 3210, 3210));
    const angle = changeBuilder(); angle.add(0, 3300, 3300, 0, 2, 0, 0);
    expect(boxKey([angle.build()], 0, 3290, 3290, 3310, 3310)).not.toBe(boxKey([a], 0, 3290, 3290, 3310, 3310));
    // Two tables sum: doors in one and danger in the other give the key of one table that holds both.
    const doors = changeBuilder(), danger = changeBuilder(), both = changeBuilder();
    doors.add(0, 3300, 3300, 0, 1, 0, 0); danger.add(0, 3200, 3200, 2);
    both.add(0, 3300, 3300, 0, 1, 0, 0); both.add(0, 3200, 3200, 2);
    expect(boxKey([doors.build(), danger.build()], 0, 3000, 3000, 3400, 3400)).toBe(boxKey([both.build()], 0, 3000, 3000, 3400, 3400));
    // A leg key covers the tiles between the ends: a change beside the straight walk counts, one behind its start
    // (as far from the start, but the walk's length again from the goal) does not.
    const from = { x: 3200, z: 3200, level: 0 }, to = { x: 3300, z: 3200, level: 0 };
    const beside = changeBuilder(); beside.add(0, 3250, 3230, 2);
    const behind = changeBuilder(); behind.add(0, 3100, 3200, 2);
    expect(legKey([beside.build()], from, to, 100, 1)).not.toBe(legKey([empty], from, to, 100, 1));
    expect(legKey([behind.build()], from, to, 100, 1)).toBe(legKey([empty], from, to, 100, 1));
    // A longer walk (a detour of 100 tiles) reaches further aside. The test is per 32x32 chunk, so a change counts from
    // the nearest tile of its chunk: (3250,3300) is 200 by tiles, and its chunk 191.
    const aside = changeBuilder(); aside.add(0, 3250, 3300, 2);
    expect(legKey([aside.build()], from, to, 100, 1)).toBe(legKey([empty], from, to, 100, 1));
    expect(legKey([aside.build()], from, to, 200, 1)).not.toBe(legKey([empty], from, to, 200, 1));
    // The key sums the same chunks as a box key when the region covers the box.
    expect(legKey([a], { x: 3200, z: 3200, level: 0 }, { x: 3200, z: 3200, level: 0 }, 400, 1)).toBe(boxKey([a], 0, 2700, 2700, 3700, 3700));
});

test('the hint of a leg keeps its newest two exact lengths', () => {
    let h = withHint(undefined, 12);
    expect(hintLengths(h)).toEqual([12]);
    expect(withHint(h, 12)).toBe(h);
    h = withHint(h, 30);
    expect(hintLengths(h)).toEqual([30, 12]);
    h = withHint(h, 7);
    expect(hintLengths(h)).toEqual([7, 30]);
    expect(hintLengths(withHint(undefined, 0))).toEqual([0]);
});

test('closed-form legKey matches brute-force chunk scan bit-for-bit across random and edge cases', () => {
    const CHUNK = 1 << CHUNK_SHIFT;
    const refLegKey = (tables: readonly ChangeTable[], from: Tile, to: Tile, len: number, span: number): string => {
        let hasLevel = false;
        for (let t = 0; t < tables.length; t++) if (tables[t]!.levels[from.level]) { hasLevel = true; break; }
        if (!hasLevel) return '0.0';
        const c = len + span + PATH_MARGIN;
        const gx0 = to.x - 1, gx1 = to.x + span, gz0 = to.z - 1, gz1 = to.z + span;
        const cx0 = (from.x - c) >> CHUNK_SHIFT, cx1 = (from.x + c) >> CHUNK_SHIFT, cz0 = (from.z - c) >> CHUNK_SHIFT, cz1 = (from.z + c) >> CHUNK_SHIFT;
        let a = 0, b = 0;
        for (let t = 0; t < tables.length; t++) {
            const l = tables[t]!.levels[from.level];
            if (!l) continue;
            const s = l.h + 1, j0 = Math.max(cz0, l.cz), j1 = Math.min(cz1, l.cz + l.h - 1);
            for (let j = j0; j <= j1; j++) {
                const qz0 = j * CHUNK, qz1 = qz0 + CHUNK - 1;
                const dzFrom = Math.max(qz0 - from.z, 0, from.z - qz1), dzGoal = Math.max(gz0 - qz1, 0, qz0 - gz1);
                if (dzFrom + dzGoal > c) continue;
                const i0 = Math.max(cx0, l.cx), i1 = Math.min(cx1, l.cx + l.w - 1);
                for (let i = i0; i <= i1; i++) {
                    const qx0 = i * CHUNK, qx1 = qx0 + CHUNK - 1;
                    if (Math.max(qx0 - from.x, 0, from.x - qx1, dzFrom) + Math.max(gx0 - qx1, 0, qx0 - gx1, dzGoal) > c) continue;
                    const ii = i - l.cx, jj = j - l.cz;
                    a += l.a[(ii + 1) * s + jj + 1]! - l.a[ii * s + jj + 1]! - l.a[(ii + 1) * s + jj]! + l.a[ii * s + jj]!;
                    b += l.b[(ii + 1) * s + jj + 1]! - l.b[ii * s + jj + 1]! - l.b[(ii + 1) * s + jj]! + l.b[ii * s + jj]!;
                }
            }
        }
        return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
    };
    const b1 = changeBuilder(), b2 = changeBuilder(), b3 = changeBuilder();
    let seed = 0x12345678;
    const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
    for (let i = 0; i < 400; i++) {
        b1.add(0, 2400 + (rng() % 1200), 2800 + (rng() % 1000), 2);
        b2.add(0, 2600 + (rng() % 800), 3000 + (rng() % 600), 0, rng() % 4, rng() % 22, rng() & 1);
        b3.add(0, (rng() % 300) - 50, (rng() % 300) - 50, 3);
    }
    const t1 = b1.build(), t2 = b2.build(), t3 = b3.build(), empty = changeBuilder().build();
    const sets = [[t1], [t1, t2], [empty, t1, t2], [t3]];
    // Edge cases: len=0, len < dist, from===to, negative coords, chunk boundaries, spans 1..8
    const cases: [readonly ChangeTable[], Tile, Tile, number, number][] = [
        [[t1], { x: 2600, z: 3100, level: 0 }, { x: 2900, z: 3100, level: 0 }, 0, 1],
        [[t1, t2], { x: 2600, z: 3100, level: 0 }, { x: 2900, z: 3100, level: 0 }, 50, 1],
        [[t1, t2], { x: 2900, z: 3100, level: 0 }, { x: 2600, z: 3100, level: 0 }, 50, 4],
        [[t1, t2], { x: 2800, z: 3200, level: 0 }, { x: 2800, z: 3200, level: 0 }, 0, 1],
        [[t3], { x: -10, z: -10, level: 0 }, { x: 40, z: 50, level: 0 }, 80, 2],
        [[t3], { x: 31, z: 32, level: 0 }, { x: 64, z: 63, level: 0 }, 40, 8],
    ];
    for (let k = 0; k < 2000; k++) {
        const set = sets[k % sets.length]!;
        const base = set[0] === t3 ? -40 : 2500;
        const from = { x: base + (rng() % 900), z: (set[0] === t3 ? -40 : 2900) + (rng() % 800), level: 0 };
        const dx = (rng() % 401) - 200, dz = (rng() % 401) - 200;
        const to = { x: from.x + dx, z: from.z + dz, level: 0 };
        const dist = Math.max(Math.abs(dx), Math.abs(dz));
        const len = k % 10 === 0 ? Math.max(0, dist - 20) : dist + (rng() % 120);
        const span = 1 + (rng() % 8);
        cases.push([set, from, to, len, span]);
    }
    for (const [tables, from, to, len, span] of cases) {
        expect(legKey(tables, from, to, len, span)).toBe(refLegKey(tables, from, to, len, span));
    }
});

// Real map: two door policies share a leg far from the doors they differ in, and measure again a leg next to one.
const weak: Account = { skills: { attack: 1, strength: 1, defence: 1, hitpoints: 10, ranged: 1, magic: 1, prayer: 1 }, varps: {}, items: [] };
let dir: string, legs: LegCache, pl: PathLength, w: World, measured = 0;
beforeAll(async () => {
    await loadPathfinding();
    dir = mkdtempSync(join(tmpdir(), 'leg-key-'));
    legs = legCache(join(dir, 'legs.sqlite'), 'leg-key-test');
    const counted: LegCache = { ...legs, set: (k, v) => { if (!k.endsWith('|h')) measured++; legs.set(k, v); } };
    pl = await rsPathLength({ legs: counted });
    w = createWorld({ pathLength: pl });
}, 120_000);
afterAll(() => { legs?.close(); rmSync(dir, { recursive: true, force: true }); });

test('two door policies share the length of a leg far from their doors, and measure a leg next to a door again', async () => {
    const shut = w.blockedDoors(weak).filter(d => d.level === 0), open: DoorBlock[] = [];
    expect(shut.length).toBeGreaterThan(0);
    // A walk on open ground: the policy with every door of a weak account shut has no door within 60 tiles of it.
    const from: Tile = { x: 3200, z: 3260, level: 0 }, to: Tile = { x: 3210, z: 3266, level: 0 };
    expect(shut.every(d => Math.max(Math.abs(d.x - from.x), Math.abs(d.z - from.z)) > 60)).toBe(true);
    const len = pl.withPolicy!(open, () => pl(from, to, open, 0));
    expect(len).not.toBeNull();
    expect(len!).toBeLessThan(20);
    const after = measured;
    expect(pl.withPolicy!(shut, () => pl(from, to, shut, 0))).toBe(len);
    expect(measured).toBe(after);
    // A leg that starts two tiles from a shut door: the door is in its box, so the other policy measures it.
    const door = shut[0]!;
    let a: Tile | undefined, b: Tile | undefined;
    for (let dx = -4; dx <= 4 && !b; dx++) for (let dz = -4; dz <= 4 && !b; dz++) {
        const t = { x: door.x + dx, z: door.z + dz, level: 0 };
        // Both ends in one map area, so the map labels do not refuse the leg before it is measured.
        if (Math.max(Math.abs(dx), Math.abs(dz)) < 2 || !pl.walkable!(t) || pl.areaOf!(t) < 0) continue;
        if (!a) a = t; else if (pl.areaOf!(t) === pl.areaOf!(a)) b = t;
    }
    expect(b).toBeDefined();
    const openLen = pl.withPolicy!(open, () => pl(a!, b!, open, 0));
    const before = measured;
    const shutLen = pl.withPolicy!(shut, () => pl(a!, b!, shut, 0));
    expect(measured).toBe(before + 1);
    // Each result equals the result of a store that holds nothing.
    const fresh = legCache(join(dir, 'fresh.sqlite'), 'leg-key-fresh'), cold = await rsPathLength({ legs: fresh });
    try {
        expect(cold.withPolicy!(open, () => cold(a!, b!, open, 0))).toBe(openLen);
        expect(cold.withPolicy!(shut, () => cold(a!, b!, shut, 0))).toBe(shutLen);
        expect(cold.withPolicy!(shut, () => cold(from, to, shut, 0))).toBe(len);
    } finally { fresh.close(); }
}, 120_000);
