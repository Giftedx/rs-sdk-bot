import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bunzipLoad } from '../src/bunzip-cache';
import { lazyLoad, lazyPathfindingDoorsSource } from '../src/collision-lazy';
import { assertVendorRewritesApplied, clearVendorRewriteMisses, vendorRewriteMisses } from '../src/vendor-rewrite';

let dir = '';
const quiet = console.warn;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vendor-rewrite-'));
    clearVendorRewriteMisses();
    console.warn = () => {};
});
afterEach(() => {
    console.warn = quiet;
    clearVendorRewriteMisses();
    rmSync(dir, { recursive: true, force: true });
});
const unrelated = (name: string) => {
    const file = join(dir, name);
    writeFileSync(file, 'export const unrelated = 1;\n');
    return file;
};

test('a bunfig preload rewrite miss refuses a live login: collision-lazy pattern, bunzip-cache source and read fault', () => {
    const pathfinding = unrelated('pathfinding.ts');
    expect(lazyLoad(pathfinding, lazyPathfindingDoorsSource)).toBe('export const unrelated = 1;\n');
    const bzip = unrelated('BZip2.js');
    expect(bunzipLoad(bzip, join(dir, 'cache'))?.contents).toBe('export const unrelated = 1;\n');
    expect(bunzipLoad(join(dir, 'absent', 'BZip2.js'), join(dir, 'cache'))).toBeUndefined();
    expect(vendorRewriteMisses().map(m => m.rewrite).sort()).toEqual(['bunzip-cache', 'bunzip-cache', 'collision-lazy']);
    expect(() => assertVendorRewritesApplied(true)).toThrow(/pathfinding\.ts \(collision-lazy: pattern not found: DOOR_KEY_RE, FIND_DOORS_RE, GET_DOOR_RE\).*BZip2\.js \(bunzip-cache/);
});

test('a practice login warns once per set of misses and does not throw', () => {
    lazyLoad(unrelated('pathfinding.ts'), lazyPathfindingDoorsSource);
    const warns: string[] = [];
    assertVendorRewritesApplied(false, w => warns.push(w));
    assertVendorRewritesApplied(false, w => warns.push(w));
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain('VENDOR_REWRITE_MISS');
    expect(warns[0]).toContain('pathfinding.ts');
});

test('a partial collision-lazy doors miss (one of its three patterns gone) serves the vendor file and is recorded', () => {
    const vendorFile = join(import.meta.dir, '..', '..', '..', 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts');
    const whole = readFileSync(vendorFile, 'utf8');
    expect(lazyLoad(vendorFile, lazyPathfindingDoorsSource)).not.toBe(whole);
    expect(vendorRewriteMisses()).toEqual([]);
    const partial = whole.replace('export function getDoorAt(', 'export function getDoorAtRenamed(');
    expect(partial).not.toBe(whole);
    const file = join(dir, 'pathfinding.ts');
    writeFileSync(file, partial);
    expect(lazyLoad(file, lazyPathfindingDoorsSource)).toBe(partial);
    expect(vendorRewriteMisses().map(m => m.detail)).toEqual(['pattern not found: GET_DOOR_RE']);
    expect(() => assertVendorRewritesApplied(true)).toThrow(/pathfinding\.ts \(collision-lazy: pattern not found: GET_DOOR_RE\)/);
});
