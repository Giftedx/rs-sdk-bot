import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEGACY_STATUS_MAX_AGE_MS, liveStatusDir } from '../../core/src/practice-paths';
import { liveHelperStatuses } from '../../planner/src/supply-bill';
import { readSyncStatuses } from '../src/fleet-sync';

const SERVER = 'rs-sdk-demo.fly.dev';
let root = '';
const write = (file: string, data: unknown) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, JSON.stringify(data)); };

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'status-legacy-'));
    const now = Date.now();
    write(join(liveStatusDir(root), 'LiveBot.json'), { name: 'LiveBot', server: SERVER, at: now - 60_000 });
    // Legacy rows: an older copy of LiveBot and an account seen only there.
    write(join(root, '.practice', 'status', 'LiveBot.json'), { name: 'LiveBot', server: SERVER, at: now - 3_600_000 });
    write(join(root, '.practice', 'status', 'OldBot.json'), { name: 'OldBot', server: SERVER, at: now - 3_600_000 });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const ageLegacy = () => {
    const old = (Date.now() - LEGACY_STATUS_MAX_AGE_MS - 60_000) / 1000, legacy = join(root, '.practice', 'status');
    for (const f of readdirSync(legacy)) utimesSync(join(legacy, f), old, old);
    utimesSync(legacy, old, old);
};
const names = (rows: readonly any[]) => rows.map(r => String(r.name)).sort();

test('readers that go through statusReadDirs ignore a stale legacy status directory', () => {
    // A legacy directory a writer used in the last day is still read.
    expect(names(readSyncStatuses(root))).toEqual(['LiveBot', 'LiveBot', 'OldBot']);
    ageLegacy();
    expect(names(readSyncStatuses(root))).toEqual(['LiveBot']);
    expect(names(liveHelperStatuses(root, join(root, 'fleet', 'snapshots'), 'local'))).toEqual(['LiveBot']);
});
