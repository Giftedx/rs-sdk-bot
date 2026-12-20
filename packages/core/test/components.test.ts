import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { eitherWay, labelAreas, labelAreasDirect, readLabels, separated, writeLabels } from '../src/components';
import { canTravelDirect, DIRECT_COLLISION_MASKS, isTileWalkableDirect, type DirectCollisionGrid } from '../src/wasm-grid';

const directory = mkdtempSync(join(tmpdir(), 'areas-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

// Two rooms on one zone, split by a wall at x=4; a gap at z=7 joins them when open.
const grid = (gap: boolean) => labelAreas([[0, 0, 0]], () => true,
    (_l, x, z, dx) => !(dx !== 0 && Math.min(x, x + dx) === 3 && !(gap && z === 7)));

test('a wall makes two areas and the leg across it is refused', () => {
    const g = grid(false);
    expect(g.areas).toBe(2);
    expect(g.tiles).toBe(64);
    expect(separated(g, { level: 0, x: 1, z: 1 }, { level: 0, x: 6, z: 1 }, 0)).toBe(true);
    expect(separated(g, { level: 0, x: 1, z: 1 }, { level: 0, x: 2, z: 5 }, 0)).toBe(false);
});

test('a gap joins the areas', () => {
    expect(grid(true).areas).toBe(1);
    expect(separated(grid(true), { level: 0, x: 1, z: 1 }, { level: 0, x: 6, z: 1 }, 0)).toBe(false);
});

test('a one-way gap joins the areas when labelled either way', () => {
    // The gap at z=7 lets a step west (dx -1) through and refuses a step east, as a one-way door does.
    const oneWay = (_l: number, x: number, z: number, dx: number) => !(dx !== 0 && Math.min(x, x + dx) === 3 && !(z === 7 && dx < 0));
    const east = { level: 0, x: 6, z: 7 }, west = { level: 0, x: 1, z: 7 };
    // The flood starts on the west side (zone order): it cannot step east, so the plain labels split the rooms.
    expect(labelAreas([[0, 0, 0]], () => true, oneWay).areas).toBe(2);
    const g = labelAreas([[0, 0, 0]], () => true, eitherWay(() => true, oneWay));
    expect(g.areas).toBe(1);
    expect(separated(g, east, west, 0)).toBe(false);
    expect(separated(g, west, east, 0)).toBe(false);
    // With the step back only at the gap's tiles, the gap still joins the rooms; a one-way step elsewhere does not.
    expect(labelAreas([[0, 0, 0]], () => true, eitherWay(() => true, oneWay, (_l, x, z) => z === 7 && (x === 3 || x === 4))).areas).toBe(1);
    expect(labelAreas([[0, 0, 0]], () => true, eitherWay(() => true, oneWay, (_l, _x, z) => z === 0)).areas).toBe(2);
});

test('a step back is taken only from a walkable tile', () => {
    // Column x=4 is closed ground; the grid allows a step off it but not onto it.
    const closed = (_l: number, x: number) => x !== 4;
    const step = (_l: number, x: number, _z: number, dx: number) => x + dx !== 4;
    const g = labelAreas([[0, 0, 0]], closed, eitherWay(closed, step));
    expect(g.areas).toBe(2);
    expect(separated(g, { level: 0, x: 1, z: 1 }, { level: 0, x: 6, z: 1 }, 0)).toBe(true);
});

test('a target near the map edge or on another level is never refused', () => {
    const g = grid(false);
    expect(separated(g, { level: 0, x: 1, z: 1 }, { level: 0, x: 7, z: 1 }, 1)).toBe(false);
    expect(separated(g, { level: 0, x: 1, z: 1 }, { level: 1, x: 6, z: 1 }, 0)).toBe(false);
});

test('labels read back from disk give the same areas', () => {
    const file = join(directory, 'round-trip.bin'), g = grid(false);
    writeLabels(file, 'src1', g);
    expect(readLabels(file, 'other')).toBeNull();
    const back = readLabels(file, 'src1')!;
    expect([back.areas, back.tiles]).toEqual([g.areas, g.tiles]);
    for (let x = -1; x < 9; x++) for (let z = 0; z < 8; z++) expect(back.area(0, x, z)).toBe(g.area(0, x, z));
});

test('a truncated final label cannot invent a disconnected tile in a connected room', () => {
    const file = join(directory, 'truncated.bin'), g = grid(false);
    const from = { level: 0, x: 6, z: 7 }, to = { level: 0, x: 7, z: 7 };
    expect(separated(g, from, to, 0)).toBe(false);
    writeLabels(file, 'src1', g);
    const bytes = readFileSync(file);
    writeFileSync(file, bytes.subarray(0, bytes.length - 2));
    expect(readLabels(file, 'src1')).toBeNull();
});

test('same-range payload corruption cannot invent a disconnected tile', () => {
    const file = join(directory, 'checksum.bin'), g = grid(false);
    writeLabels(file, 'src1', g);
    const bytes = readFileSync(file), ids = 4 + bytes.readUInt32LE(0) + g.zones.size * 4;
    // Both area IDs remain in use and all counts stay valid after this bit flip.
    bytes.writeUInt16LE(0, ids + 63 * 2);
    writeFileSync(file, bytes);
    expect(readLabels(file, 'src1')).toBeNull();
});

test('malformed cache headers and incomplete or extra payloads are cache misses', () => {
    const file = join(directory, 'header.bin');
    writeLabels(file, 'src1', grid(false));
    const bytes = readFileSync(file), length = bytes.readUInt32LE(0);
    const header = JSON.parse(bytes.subarray(4, 4 + length).toString()), payload = bytes.subarray(4 + length);
    for (const change of [
        { n: -1 }, { n: 1.5 }, { n: null }, { n: Number.MAX_SAFE_INTEGER },
        { areas: -1 }, { areas: 1.5 }, { areas: 0xffff }, { areas: null },
        { tiles: -1 }, { tiles: 1.5 }, { tiles: 65 }, { tiles: null }, { sha256: undefined },
    ]) {
        const json = Buffer.from(JSON.stringify({ ...header, ...change })), prefix = Buffer.alloc(4);
        prefix.writeUInt32LE(json.length);
        writeFileSync(file, Buffer.concat([prefix, json, payload]));
        expect(readLabels(file, 'src1')).toBeNull();
    }
    for (const bad of [bytes.subarray(0, 3), bytes.subarray(0, 4 + length - 1),
        bytes.subarray(0, bytes.length - 128), Buffer.concat([bytes, Buffer.alloc(2)])]) {
        writeFileSync(file, bad);
        expect(readLabels(file, 'src1')).toBeNull();
    }
});

test('invalid label ids, duplicate zones and inconsistent area counts cannot affect routing', () => {
    const file = join(directory, 'labels.bin');
    const g = labelAreas([[0, 0, 0], [0, 8, 0]], () => true,
        (_l, x, _z, dx) => !(dx !== 0 && Math.min(x, x + dx) === 7));
    writeLabels(file, 'src1', g);
    const bytes = readFileSync(file), at = 4 + bytes.readUInt32LE(0), ids = at + g.zones.size * 4;
    const invalid = Buffer.from(bytes); invalid.writeUInt16LE(g.areas, ids);
    const missing = Buffer.from(bytes); missing.writeUInt16LE(0xffff, ids);
    const duplicate = Buffer.from(bytes); duplicate.writeInt32LE(duplicate.readInt32LE(at), at + 4);
    const unused = Buffer.from(bytes); unused.fill(0, ids);
    for (const bad of [invalid, missing, duplicate, unused]) {
        // Keep a matching checksum so the semantic validation is exercised independently.
        const payload = bad.subarray(at), header = JSON.parse(bad.subarray(4, at).toString());
        header.sha256 = createHash('sha256').update(payload).digest('hex');
        const json = Buffer.from(JSON.stringify(header)), prefix = Buffer.alloc(4); prefix.writeUInt32LE(json.length);
        writeFileSync(file, Buffer.concat([prefix, json, payload]));
        expect(readLabels(file, 'src1')).toBeNull();
    }
});

test('the flat labels answer like a map of zones, for zones, gaps and tiles that no zone holds', () => {
    // Zones at three levels and far apart, so the hash table has to place keys that share slots; one zone is all wall.
    const origins: [number, number, number][] = [[0, 0, 0], [0, 8, 0], [1, 8, 8], [2, 3000, 3200], [3, 16384 - 8, 16384 - 8]];
    const open = (l: number, x: number) => !(l === 1 && x < 12);
    const g = labelAreas(origins, (l, x) => open(l, x), (l, x, _z, dx) => open(l, x + dx));
    expect(g.zones.size).toBe(5);
    expect([...g.zones.keys()].length).toBe(5);
    expect(g.area(0, 3, 3)).toBeGreaterThanOrEqual(0);
    expect(g.area(1, 9, 9)).toBe(-1);                 // in a zone, not walkable
    expect(g.area(1, 13, 13)).toBeGreaterThanOrEqual(0);
    expect(g.area(2, 3001, 3201)).toBeGreaterThanOrEqual(0);
    for (const [l, x, z] of [[0, -1, -1], [0, 16, 0], [1, 0, 0], [3, 100, 100], [0, 5000, 5000], [2, -9, 3200]] as const) expect(g.area(l, x, z)).toBe(-2);
    const file = join(directory, 'flat.bin');
    writeLabels(file, 'flat', g);
    const back = readLabels(file, 'flat')!;
    expect(back.zones.size).toBe(5);
    for (const [l, x, z] of [[0, 3, 3], [1, 9, 9], [1, 13, 13], [2, 3001, 3201], [0, -1, -1], [0, 16, 0], [3, 16380, 16380]] as const) expect(back.area(l, x, z)).toBe(g.area(l, x, z));
});

test('the flat labels give the answers of a Map of zone arrays for 20,000 sampled tiles, on a table with many shared slots', () => {
    // 3,000 zones of three levels: the table holds 8,192 slots, so keys share slots and the probe loop runs often.
    const origins: [number, number, number][] = [];
    for (let l = 0; l < 3; l++) for (let i = 0; i < 1000; i++) origins.push([l, 8 * (i % 40), 8 * ((i / 40) | 0) + 1600 * l]);
    const open = (x: number, z: number) => ((x * 31 + z * 17) & 7) !== 0;
    const g = labelAreas(origins, (_l, x, z) => open(x, z), (_l, x, z, dx, dz) => open(x + dx, z + dz));
    const file = join(directory, 'sampled.bin');
    writeLabels(file, 'sampled', g);
    const back = readLabels(file, 'sampled')!;
    // The reference is the structure that the labels replace: a Map from the zone key to its own array of 64 labels.
    const key = (l: number, x: number, z: number) => (l << 28) | ((x >> 3) << 14) | (z >> 3);
    const reference = new Map<number, number[]>();
    [...g.zones.keys()].forEach((k, i) => reference.set(k, Array.from(g.cells.subarray(i * 64, i * 64 + 64), v => (v === 0xffff || v < 0 ? -1 : v))));
    const expected = (l: number, x: number, z: number) => { const zone = reference.get(key(l, x, z)); return zone ? zone[((x & 7) << 3) | (z & 7)]! : -2; };
    let seed = 12345, inMap = 0, outside = 0;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0);
    for (let n = 0; n < 20000; n++) {
        // Half of the samples fall inside a zone of the map (a tile of it, or one tile beside it), half anywhere.
        const [zl, zx, zz] = origins[next() % origins.length]!;
        const near = n % 2 === 0, l = near ? zl : next() % 4, x = near ? zx + (next() % 10) - 1 : (next() % 400) - 20, z = near ? zz + (next() % 10) - 1 : (next() % 3600) - 20;
        const want = expected(l, x, z);
        expect(back.area(l, x, z)).toBe(want);
        expect(g.area(l, x, z)).toBe(want);
        if (want === -2) outside++; else inMap++;
    }
    expect(inMap).toBeGreaterThan(1000);
    expect(outside).toBeGreaterThan(1000);
    expect(g.zones.size).toBe(3000);
    expect(back.zones.size).toBe(3000);
});

test('SharedArrayBuffer-backed labels preserve area and separated checks across attachSharedLabels', async () => {
    const { attachSharedLabels, getBuiltAreas, restoreBuiltAreas, shareLabels } = await import('../src/components');
    const g = grid(false);
    const shared = shareLabels(g);
    expect(shared).not.toBeNull();
    // attachSharedLabels publishes these test labels to mapAreas; the map labels come back at the end of the test.
    const prior = getBuiltAreas();
    try { checkAttached(attachSharedLabels(shared!), g); } finally { restoreBuiltAreas(prior); }
});

function checkAttached(attached: ReturnType<typeof labelAreas>, g: ReturnType<typeof labelAreas>) {
    expect(attached.areas).toBe(g.areas);
    expect(attached.tiles).toBe(g.tiles);
    expect(attached.zones.size).toBe(g.zones.size);
    for (let x = -1; x < 9; x++) for (let z = 0; z < 8; z++) expect(attached.area(0, x, z)).toBe(g.area(0, x, z));
    expect(separated(attached, { level: 0, x: 1, z: 1 }, { level: 0, x: 6, z: 1 }, 0)).toBe(true);
    expect(separated(attached, { level: 0, x: 1, z: 1 }, { level: 0, x: 2, z: 5 }, 0)).toBe(false);
    // Unwalkable start tile (returns -1) counts walkable neighbours cleanly without Set allocations.
    const walled = labelAreas([[0, 0, 0]], (_l, x, z) => !(x === 0 && z === 0),
        (_l, x, z, dx) => !(x === 0 && z === 0) && !(x + dx === 0 && z === 0) && !(dx !== 0 && Math.min(x, x + dx) === 3));
    expect(separated(walled, { level: 0, x: 0, z: 0 }, { level: 0, x: 2, z: 2 }, 0)).toBe(false);
    expect(separated(walled, { level: 0, x: 0, z: 0 }, { level: 0, x: 6, z: 2 }, 0)).toBe(true);
}

test('writeLabels cleans up temporary files if rename fails', async () => {
    const fs = await import('node:fs');
    const g = grid(false);
    const file = join(directory, 'blocked.bin');
    fs.mkdirSync(file);
    expect(() => writeLabels(file, 'src1', g)).toThrow();
    expect(fs.readdirSync(directory).filter(n => n.startsWith('blocked.bin.') && n.endsWith('.tmp'))).toEqual([]);
});

test('mapAreas and cachedMapAreas read route-areas.bin without calling pf.initPathfinding()', async () => {
    const { cachedMapAreas, getBuiltAreas, mapAreas, mapLabelSource, restoreBuiltAreas } = await import('../src/components');
    const root = mkdtempSync(join(tmpdir(), 'areas-cache-'));
    const prior = getBuiltAreas();
    try {
        const g = grid(false);
        writeLabels(join(root, '.practice', 'cache', 'route-areas.bin'), mapLabelSource(), g);
        restoreBuiltAreas(undefined);
        let initCalls = 0;
        const fakePf = { initPathfinding: () => { initCalls++; } };
        const loaded = mapAreas(fakePf, {}, root);
        expect(initCalls).toBe(0);
        expect(loaded.areas).toBe(g.areas);
        expect(loaded.tiles).toBe(g.tiles);
        restoreBuiltAreas(undefined);
        const cached = cachedMapAreas(root);
        expect(cached?.areas).toBe(g.areas);
    } finally {
        restoreBuiltAreas(prior);
        rmSync(root, { recursive: true, force: true });
    }
});

test('labelAreas with shared:false omits SharedArrayBuffer backing and preserves exact area ids', async () => {
    const { shareLabels } = await import('../src/components');
    const shared = labelAreas([[0, 0, 0]], () => true, (_l, x, _z, dx) => !(dx !== 0 && Math.min(x, x + dx) === 3));
    const local = labelAreas([[0, 0, 0]], () => true, (_l, x, _z, dx) => !(dx !== 0 && Math.min(x, x + dx) === 3), { shared: false });
    expect(shareLabels(shared)).not.toBeNull();
    expect(shareLabels(local)).toBeNull();
    expect(local.areas).toBe(shared.areas);
    expect(local.tiles).toBe(shared.tiles);
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) expect(local.area(0, x, z)).toBe(shared.area(0, x, z));
});

function syntheticDirectGrid(zoneCoords: readonly [number, number, number][], fill: (l: number, x: number, z: number) => number | null): DirectCollisionGrid {
    const slotOf = (l: number, zx: number, zz: number) => (l << 22) | ((zz >> 3) << 11) | (zx >> 3);
    let maxSlot = 0;
    for (const [l, zx, zz] of zoneCoords) maxSlot = Math.max(maxSlot, slotOf(l, zx, zz));
    const allocated = zoneCoords.filter(([l, zx, zz]) => fill(l, zx, zz) !== null);
    const dataBase = maxSlot + 64; // > 0 so byte pointer > 0
    const mem = new Uint32Array(dataBase + allocated.length * 64);
    let nextWord = dataBase;
    for (const [l, zx, zz] of allocated) {
        const zpWord = nextWord;
        nextWord += 64;
        mem[slotOf(l, zx, zz)] = zpWord << 2;
        for (let dx = 0; dx < 8; dx++) for (let dz = 0; dz < 8; dz++) {
            mem[zpWord + (dx | (dz << 3))] = (fill(l, zx + dx, zz + dz) ?? 0) >>> 0;
        }
    }
    return { baseWord: 0, mem: () => mem };
}

test('labelAreasDirect matches callback labelAreas bit-for-bit across walls, zone edges, unallocated zones, and one-way doors', async () => {
    const { shareLabels } = await import('../src/components');
    const { WALK_BLOCKED, BLOCK_EAST, BLOCK_WEST, BLOCK_NORTH, BLOCK_SOUTH } = DIRECT_COLLISION_MASKS;
    const zones: [number, number, number][] = [[0, 0, 0], [0, 8, 0], [0, 0, 8], [0, 16, 0]];
    const direct = syntheticDirectGrid(zones, (_l, x, z) => {
        if (x >= 16) return null; // unallocated zone (zp === 0)
        // Wall between x=3 and x=4 across both z=0..7 and z=8..15, with one-way door at z=7 (east blocked, west open) and closed ground at (4,2).
        if (x === 4 && z === 2) return WALK_BLOCKED;
        if (x === 4 && z === 7) return BLOCK_EAST & ~WALK_BLOCKED; // only east-entry wall flag (blocks step east into (4,7), allows step west out)
        if (x === 4) return BLOCK_EAST & ~WALK_BLOCKED;
        if (x === 3 && z !== 7) return BLOCK_WEST & ~WALK_BLOCKED;
        // Horizontal wall between z=7 and z=8 except gap at x=2 (west side only).
        if (z === 8 && x !== 2) return BLOCK_NORTH & ~WALK_BLOCKED;
        if (z === 7 && x !== 2) return BLOCK_SOUTH & ~WALK_BLOCKED;
        return 0;
    });
    const walkable = (l: number, x: number, z: number) => isTileWalkableDirect(direct, l, x, z);
    const step = (l: number, x: number, z: number, dx: number, dz: number) => canTravelDirect(direct, l, x, z, dx, dz);

    // 1. Plain (no one-way doors).
    const refPlain = labelAreas(zones, walkable, step, { shared: false });
    const fastPlain = labelAreasDirect(zones, direct, { shared: false });
    expect(shareLabels(fastPlain)).toBeNull();
    expect([fastPlain.areas, fastPlain.tiles]).toEqual([refPlain.areas, refPlain.tiles]);
    expect(Array.from(fastPlain.zoneKeys)).toEqual(Array.from(refPlain.zoneKeys));
    expect(Array.from(fastPlain.cells)).toEqual(Array.from(refPlain.cells));

    // 2. One-way door at (3,7)/(4,7) + closed ground at (4,2) marked one-way (must NOT cross closed ground).
    const oneWayTiles = [{ level: 0, x: 3, z: 7 }, { level: 0, x: 4, z: 7 }, { level: 0, x: 4, z: 2 }];
    const owKeys = new Set(oneWayTiles.map(t => `${t.level},${t.x},${t.z}`));
    const refOW = labelAreas(zones, walkable, eitherWay(walkable, step, (l, x, z) => owKeys.has(`${l},${x},${z}`)), { shared: false });
    const fastOW = labelAreasDirect(refPlain.zoneKeys, direct, { shared: false, oneWay: oneWayTiles });
    expect(shareLabels(fastOW)).toBeNull();
    expect(fastOW.areas).toBeLessThan(fastPlain.areas); // one-way door actually merged areas
    expect(fastOW.area(0, 4, 2)).toBe(-1); // closed ground stayed unwalkable
    expect([fastOW.areas, fastOW.tiles]).toEqual([refOW.areas, refOW.tiles]);
    expect(Array.from(fastOW.zoneKeys)).toEqual(Array.from(refOW.zoneKeys));
    expect(Array.from(fastOW.cells)).toEqual(Array.from(refOW.cells));
});

test('labelAreasDirect promotes cells from Uint16Array to Int32Array cleanly past 65,535 areas', () => {
    const { WALK_BLOCKED } = DIRECT_COLLISION_MASKS;
    const zones: [number, number, number][] = [];
    for (let i = 0; i < 2050; i++) zones.push([0, (i % 100) * 8, Math.floor(i / 100) * 8]);
    // Checkerboard gives 32 isolated 1-tile areas per zone -> 65,600 areas (> 0xffff).
    const direct = syntheticDirectGrid(zones, (_l, x, z) => ((x + z) & 1) === 0 ? 0 : WALK_BLOCKED);
    const fast = labelAreasDirect(zones, direct, { shared: false });
    expect(fast.cells).toBeInstanceOf(Int32Array);
    expect(fast.areas).toBe(65_600);
    expect(fast.tiles).toBe(65_600);
    // Verify exact area IDs across the 0xfffe -> 0xffff -> 0x10000 promotion boundary.
    const ref = labelAreas(zones, (l, x, z) => isTileWalkableDirect(direct, l, x, z),
        (l, x, z, dx, dz) => canTravelDirect(direct, l, x, z, dx, dz), { shared: false });
    expect(Array.from(fast.cells)).toEqual(Array.from(ref.cells));
});
