import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { legCache, type LegCache } from '../src/leg-cache';
import { loadPathfinding } from '../src/pathcache';
import { mapLabelSource } from '../src/components';
import { createWorld, pathWork, pruneScopeLabelFiles, scopeLabelFile, scopeOfLabelFile, rsPathLength, SCOPE_LABEL_FILES, SCOPE_LABELS_VERSION, scopeLabelSource, type Account, type PathLength, type Tile, type World } from '../src/world';

// A 10 HP account: the danger rule closes White Wolf Mountain, so Burthorpe and Ardougne share one map area
// (components.ts) but no walk joins them.
const weak: Account = { skills: { attack: 1, strength: 1, defence: 1, hitpoints: 10, ranged: 1, magic: 1, prayer: 1 }, varps: {}, items: [] };
// BURTHORPE_EAST is on the open side of Tenzing's house: his doors shut the garden west of it before Death Plateau.
const BURTHORPE: Tile = { x: 2821, z: 3552, level: 0 }, BURTHORPE_EAST: Tile = { x: 2826, z: 3552, level: 0 }, ARDOUGNE: Tile = { x: 2619, z: 3332, level: 0 };
let dir: string, legs: LegCache, pl: PathLength, w: World, measured = 0;
beforeAll(async () => {
    await loadPathfinding();
    dir = mkdtempSync(join(tmpdir(), 'scope-labels-'));
    // An empty store: every leg is measured, so the nulls that label the scope happen in this run. Each measured leg
    // is stored once (and a length that ends on its goal names itself in the leg's `|h` row); a leg the labels refuse
    // is not measured and not stored.
    legs = legCache(join(dir, 'legs.sqlite'), 'scope-label-test');
    const counted: LegCache = { ...legs, set: (k, v) => { if (!k.endsWith('|h')) measured++; legs.set(k, v); } };
    // A full label folder: the first build saves its labels and drops the oldest file.
    mkdirSync(join(dir, 'scope'), { recursive: true });
    for (let i = 0; i < SCOPE_LABEL_FILES; i++) {
        const f = join(dir, 'scope', `old${String(i).padStart(2, '0')}.bin`), at = new Date(1_600_000_000_000 + i * 60_000);
        writeFileSync(f, 'x');
        utimesSync(f, at, at);
    }
    pl = await rsPathLength({ legs: counted, scopeLabelDir: join(dir, 'scope') });
    w = createWorld({ pathLength: pl });
}, 120_000);
afterAll(() => { legs?.close(); rmSync(dir, { recursive: true, force: true }); });

test('after 64 measured nulls a scope is labelled, and legs between its areas are null without a flood', () => {
    const blocked = w.blockedDoors(weak);
    // Ardougne tiles in the map area of the start: each leg to one passes the map label check and is measured.
    const area = pl.areaOf!(BURTHORPE), ardougne: Tile[] = [];
    expect(area).toBeGreaterThanOrEqual(0); // the map labels, not labels a test attached (components.test.ts)
    for (let x = 2600; x < 2640 && ardougne.length < 96; x++) for (let z = 3318; z < 3340 && ardougne.length < 96; z += 2) {
        const t = { x, z, level: 0 };
        if (pl.walkable!(t) && pl.areaOf!(t) === area) ardougne.push(t);
    }
    expect(ardougne.length).toBe(96);
    pl.withDanger!(weak, BURTHORPE, ARDOUGNE, () => pl.withPolicy!(blocked, () => {
        const home = pl(BURTHORPE, BURTHORPE_EAST, blocked, 1);
        expect(home).not.toBeNull();
        // The first 64 legs each flood the grid before they measure null; the 64th labels the scope.
        for (const t of ardougne.slice(0, 64)) expect(pl(BURTHORPE, t, blocked, 1)).toBeNull();
        expect(measured).toBe(65);
        // The scope labels refuse the next 32 legs: none is measured (without the labels, each floods 5 to 8 ms).
        for (const t of ardougne.slice(64)) expect(pl(BURTHORPE, t, blocked, 1)).toBeNull();
        expect(measured).toBe(65);
        // A leg inside one area of the scope is still measured.
        expect(pl(BURTHORPE, BURTHORPE_EAST, blocked, 1)).toBe(home);
    }));
}, 120_000);

// Another worker, or a restarted route service, with the same saved scope labels: the first null of the scope loads them,
// and the legs after it are refused without a measure. A cold live worker built IronKilt's scope in 10.8 s.
test('a second pathfinder loads the saved labels of a scope at its first null in place of 64 floods and a build', async () => {
    const files = readdirSync(join(dir, 'scope')).filter(n => n.endsWith('.bin')), saved = files.filter(n => !n.startsWith('old'));
    expect(saved.length).toBe(1);
    expect(files.length).toBe(SCOPE_LABEL_FILES);
    expect(files).not.toContain('old00.bin');
    const old = new Date(1_700_000_000_000);
    utimesSync(join(dir, 'scope', saved[0]!), old, old);
    const fresh = legCache(join(dir, 'legs2.sqlite'), 'scope-label-test-2');
    let measured2 = 0;
    const counted: LegCache = { ...fresh, set: (k, v) => { if (!k.endsWith('|h')) measured2++; fresh.set(k, v); } };
    const pl2 = await rsPathLength({ legs: counted, scopeLabelDir: join(dir, 'scope') });
    const blocked = w.blockedDoors(weak), area = pl2.areaOf!(BURTHORPE), ardougne: Tile[] = [];
    for (let x = 2600; x < 2640 && ardougne.length < 96; x++) for (let z = 3318; z < 3340 && ardougne.length < 96; z += 2) {
        const t = { x, z, level: 0 };
        if (pl2.walkable!(t) && pl2.areaOf!(t) === area) ardougne.push(t);
    }
    const before = { ...pathWork };
    try {
        pl2.withDanger!(weak, BURTHORPE, ARDOUGNE, () => pl2.withPolicy!(blocked, () => {
            for (const t of ardougne) expect(pl2(BURTHORPE, t, blocked, 1)).toBeNull();
        }));
        // The first leg floods and measures null; that null loads the labels, which refuse the other 95.
        expect(measured2).toBe(1);
        expect(pathWork.labelLoads - before.labelLoads).toBe(1);
        expect(pathWork.labelBuilds - before.labelBuilds).toBe(0);
        // A load marks the file as in use, so pruning keeps it.
        expect(statSync(join(dir, 'scope', saved[0]!)).mtimeMs).toBeGreaterThan(old.getTime());
    } finally { fresh.close(); }
}, 120_000);

// A worker that starts loads the newest saved scope labels with its world: the first leg of the scope is refused without
// a measure, so no live plan waits for a build or a load (cold live workers built a scope for 9 to 15 s).
test('a pathfinder preloads the newest saved scope labels before its first leg', async () => {
    const saved = readdirSync(join(dir, 'scope')).filter(n => n.endsWith('.bin') && !n.startsWith('old'));
    expect(saved.length).toBe(1);
    expect(typeof scopeOfLabelFile(join(dir, 'scope', saved[0]!))).toBe('string');
    // The 15 files of junk ('x') that are still there have no scope key and are not loaded.
    expect(scopeOfLabelFile(join(dir, 'scope', 'old15.bin'))).toBeNull();
    const fresh = legCache(join(dir, 'legs3.sqlite'), 'scope-label-test-3');
    let measured3 = 0;
    const counted: LegCache = { ...fresh, set: (k, v) => { if (!k.endsWith('|h')) measured3++; fresh.set(k, v); } };
    const pl3 = await rsPathLength({ legs: counted, scopeLabelDir: join(dir, 'scope') });
    const before = { ...pathWork };
    try {
        expect(pl3.preloadScopeLabels!()).toBe(1);
        expect(pathWork.labelLoads - before.labelLoads).toBe(1);
        // A second call finds the scope already kept.
        expect(pl3.preloadScopeLabels!()).toBe(0);
        const blocked = w.blockedDoors(weak), area = pl3.areaOf!(BURTHORPE), ardougne: Tile[] = [];
        for (let x = 2600; x < 2640 && ardougne.length < 8; x++) for (let z = 3318; z < 3340 && ardougne.length < 8; z += 2) {
            const t = { x, z, level: 0 };
            if (pl3.walkable!(t) && pl3.areaOf!(t) === area) ardougne.push(t);
        }
        pl3.withDanger!(weak, BURTHORPE, ARDOUGNE, () => pl3.withPolicy!(blocked, () => {
            for (const t of ardougne) expect(pl3(BURTHORPE, t, blocked, 1)).toBeNull();
        }));
        expect(measured3).toBe(0);
        expect(pathWork.labelLoads - before.labelLoads).toBe(1);
        expect(pathWork.labelBuilds - before.labelBuilds).toBe(0);
    } finally { fresh.close(); }
    // No folder: nothing to load.
    expect((await rsPathLength({ legs: fresh, scopeLabelDir: null })).preloadScopeLabels!()).toBe(0);
    // A copy under another name, and a copy of another labelling version, are not loaded. Of 6 scopes, the newest 4 load.
    const other = join(dir, 'scope-other'), bytes = readFileSync(join(dir, 'scope', saved[0]!));
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, 'renamed.bin'), bytes);
    const n = bytes.readUInt32LE(0), header = JSON.parse(bytes.subarray(4, 4 + n).toString());
    const source = JSON.parse(header.source);
    const oldHeader = Buffer.from(JSON.stringify({ ...header, source: JSON.stringify({ ...source, v: SCOPE_LABELS_VERSION + 1 }) })), len = Buffer.alloc(4);
    len.writeUInt32LE(oldHeader.length);
    writeFileSync(join(other, saved[0]!), Buffer.concat([len, oldHeader, bytes.subarray(4 + n)]));
    expect((await rsPathLength({ legs: fresh, scopeLabelDir: other })).preloadScopeLabels!()).toBe(0);
    const many = join(dir, 'scope-many');
    mkdirSync(many, { recursive: true });
    for (let i = 0; i < 6; i++) {
        const scope = `test-scope-${i}`, h = Buffer.from(JSON.stringify({ ...header, source: scopeLabelSource(scope) })), l = Buffer.alloc(4);
        l.writeUInt32LE(h.length);
        const file = scopeLabelFile(many, scope), at = new Date(1_700_000_000_000 + i * 60_000);
        writeFileSync(file, Buffer.concat([l, h, bytes.subarray(4 + n)]));
        utimesSync(file, at, at);
    }
    const loads = pathWork.labelLoads;
    expect((await rsPathLength({ legs: fresh, scopeLabelDir: many })).preloadScopeLabels!()).toBe(4);
    expect(pathWork.labelLoads - loads).toBe(4);
    // The newest 4 loaded (a load refreshes the file's time); the oldest 2 did not.
    const loadedNow = [0, 1, 2, 3, 4, 5].map(i => statSync(scopeLabelFile(many, `test-scope-${i}`)).mtimeMs > 1_750_000_000_000);
    expect(loadedNow).toEqual([false, false, true, true, true, true]);
}, 120_000);

test('saved scope labels are keyed on the map data, the scope and the labelling version', () => {
    const one = JSON.parse(scopeLabelSource('kept:a-'));
    expect(one).toEqual({ map: mapLabelSource(), scope: 'kept:a-', v: SCOPE_LABELS_VERSION });
    expect(scopeLabelSource('kept:b-')).not.toBe(scopeLabelSource('kept:a-'));
});

test('the newest SCOPE_LABEL_FILES saved scope labels are kept', () => {
    const d = join(dir, 'prune');
    const names = Array.from({ length: SCOPE_LABEL_FILES + 3 }, (_, i) => `f${String(i).padStart(2, '0')}.bin`);
    mkdirSync(d, { recursive: true });
    names.forEach((n, i) => { writeFileSync(join(d, n), 'x'); const t = new Date(1_700_000_000_000 + i * 60_000); utimesSync(join(d, n), t, t); });
    writeFileSync(join(d, 'note.txt'), 'kept');
    pruneScopeLabelFiles(d);
    const left = readdirSync(d).sort();
    expect(left).toEqual([...names.slice(3), 'note.txt'].sort());
    expect(left.every(n => statSync(join(d, n)).isFile())).toBe(true);
});

// A trip with a bank stop searches two scopes in turn: the account, and the account with the bank's items (other shut
// doors). The labels of the first scope stay after the second is labelled, so a leg back in the first is refused without
// a measure. With one scope kept, each turn built both labels again (IronKilt's slow trips: 27.2 s against 6.2 s).
test('labels of two scopes searched in turn are both kept', () => {
    const blocked = w.blockedDoors(weak), other = blocked.slice(1);
    const area = pl.areaOf!(BURTHORPE), tiles: Tile[] = [];
    for (let x = 2560; x < 2660 && tiles.length < 160; x++) for (let z = 3300; z < 3360 && tiles.length < 160; z += 2) {
        const t = { x, z, level: 0 };
        if (pl.walkable!(t) && pl.areaOf!(t) === area) tiles.push(t);
    }
    expect(tiles.length).toBe(160);
    const nulls = (b: typeof blocked, from: number, to: number) => pl.withDanger!(weak, BURTHORPE, ARDOUGNE, () => pl.withPolicy!(b, () => {
        for (const t of tiles.slice(from, to)) expect(pl(BURTHORPE, t, b, 1)).toBeNull();
    }));
    nulls(blocked, 0, 64);
    nulls(other, 64, 128);
    const before = measured;
    nulls(blocked, 128, 160);
    expect(measured).toBe(before);
}, 120_000);
