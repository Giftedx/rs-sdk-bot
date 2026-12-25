import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { folderDigest, folderSnapshot, RELEASE_BATCH_BYTES, REV289_BATCH_FILES, rollingCacheGroup, selectSupersededCaches, shouldSaveCache, type ActionsCacheEntry } from './cache-stamp';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cache-stamp-')); mkdirSync(join(dir, 'c', 'sub'), { recursive: true }); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test('folderDigest changes with a new file or new bytes, and ignores SQLite -shm, empty -wal, and release/ mtime stamps', () => {
  const c = join(dir, 'c');
  writeFileSync(join(c, 'legs.sqlite'), 'a');
  const first = folderDigest(c);
  writeFileSync(join(c, 'legs.sqlite-shm'), 'x');
  writeFileSync(join(c, 'legs.sqlite-wal'), '');
  mkdirSync(join(c, 'release'), { recursive: true });
  writeFileSync(join(c, 'release', 'abc.json'), JSON.stringify({ stamp: 'runner-mtime-1' }));
  for (const vol of ['shop-sellers.json', 'danger-v1.json', 'travel-v8.json', 'obj-spawns.json', 'ci.tsbuildinfo']) {
    writeFileSync(join(c, vol), '{"mtime":123}');
  }
  expect(folderDigest(c)).toBe(first);
  // Non-empty uncheckpointed -wal MUST change the digest so WAL writes are never dropped.
  writeFileSync(join(c, 'legs.sqlite-wal'), 'pending-wal-frame');
  expect(folderDigest(c)).not.toBe(first);
  rmSync(join(c, 'legs.sqlite-wal'));
  writeFileSync(join(c, 'sub', 'tables.json'), '{}');
  const second = folderDigest(c);
  expect(second).not.toBe(first);
  writeFileSync(join(c, 'legs.sqlite'), 'b');
  expect(folderDigest(c)).not.toBe(second);
  expect(folderDigest(join(dir, 'missing'))).toBe(folderDigest(join(dir, 'missing2')));
});

test('only portable TypeScript digests and import records trigger a release cache save', () => {
  const c = join(dir, 'c'), release = join(c, 'release');
  mkdirSync(release);
  for (const name of ['digests', 'links', 'source-scan', 'local-stamp']) {
    writeFileSync(join(release, name + '.json'), '{}');
  }
  const before = folderSnapshot(c);
  expect(Object.keys(before.hashes ?? {}).sort()).toEqual(['release/digests.json', 'release/links.json']);
  writeFileSync(join(release, 'links.json'), '{"links":{}}');
  expect(folderSnapshot(c).digest).not.toBe(before.digest);
  expect(Object.keys(folderSnapshot(c, new Set(['legs.sqlite'])).hashes ?? {})).toEqual([]);
});

test('only small increases to existing portable release indexes and modest rev289 AST drift can skip a test cache upload', () => {
  const c = join(dir, 'c'), release = join(c, 'release');
  mkdirSync(release);
  const links = join(release, 'links.json'), digests = join(release, 'digests.json');
  writeFileSync(links, 'aa');
  writeFileSync(digests, 'bb');
  const before = folderSnapshot(c);
  const save = () => shouldSaveCache(before, folderSnapshot(c), { batchRelease: true });
  // Equal-size rewrite (e.g. key reordering) defers; shrinking forces a save.
  writeFileSync(links, 'xx');
  expect(save()).toBe(false);
  writeFileSync(links, 'x');
  expect(save()).toBe(true);
  const half = Math.floor(RELEASE_BATCH_BYTES / 2);
  writeFileSync(links, 'a'.repeat(2 + half));
  writeFileSync(digests, 'b'.repeat(2 + RELEASE_BATCH_BYTES - half - 1));
  expect(shouldSaveCache(before, folderSnapshot(c))).toBe(true);
  expect(save()).toBe(false);
  writeFileSync(digests, 'b'.repeat(2 + RELEASE_BATCH_BYTES - half));
  expect(save()).toBe(true);
  writeFileSync(digests, 'bbb');
  writeFileSync(join(c, 'route-legs-v3.sqlite-wal'), 'frame');
  expect(save()).toBe(true);
  expect(shouldSaveCache(null, folderSnapshot(c), { batchRelease: true })).toBe(true);
});

test('rev289-names-v1.json defers uploads below REV289_BATCH_FILES changed entries and saves on cold/corrupt/large drift', () => {
  const c = join(dir, 'c'), revFile = join(c, 'rev289-names-v1.json');
  const makeRev = (count: number, mut = 0) => JSON.stringify({
    version: 1,
    tsVersion: '5.9',
    files: Object.fromEntries(Array.from({ length: count }, (_, i) => [
      `src/f${i}.ts`,
      { sha256: (i < mut ? 'b' : 'a').repeat(64) },
    ])),
  });
  // Cold creation must save immediately.
  const cold = folderSnapshot(c);
  writeFileSync(revFile, makeRev(100, 0));
  expect(shouldSaveCache(cold, folderSnapshot(c), { batchRelease: true })).toBe(true);

  const warm = folderSnapshot(c);
  // Modest drift (< REV289_BATCH_FILES) defers upload.
  writeFileSync(revFile, makeRev(100, REV289_BATCH_FILES - 1));
  expect(shouldSaveCache(warm, folderSnapshot(c), { batchRelease: true })).toBe(false);
  // Reaching REV289_BATCH_FILES triggers a fresh upload.
  writeFileSync(revFile, makeRev(100, REV289_BATCH_FILES));
  expect(shouldSaveCache(warm, folderSnapshot(c), { batchRelease: true })).toBe(true);
  // TypeScript or schema version bump forces an immediate save even with 0 file drift.
  writeFileSync(revFile, JSON.stringify({ ...JSON.parse(makeRev(100, 0)), tsVersion: '6.0' }));
  expect(shouldSaveCache(warm, folderSnapshot(c), { batchRelease: true })).toBe(true);
  // Unparseable JSON falls back to saving.
  writeFileSync(revFile, '{broken');
  expect(shouldSaveCache(warm, folderSnapshot(c), { batchRelease: true })).toBe(true);
});

test('selectSupersededCaches prunes only old rolling entries while keeping newest copies and untouched non-rolling keys', () => {
  expect(rollingCacheGroup('practice-cache-v2-Linux-part2-a567aa-50650360857-1')).toBe('practice-cache-v2-Linux-part2');
  expect(rollingCacheGroup('practice-cache-v2-Windows-part11-f17550-50644403529-1')).toBe('practice-cache-v2-Windows-part11');
  expect(rollingCacheGroup('tsc-buildinfo-Linux-7e0f27-102b309da8')).toBe('tsc-buildinfo-Linux');
  expect(rollingCacheGroup('route-legs-v3-Linux-a76ece-50644421306-0')).toBe('route-legs-v3-Linux');
  expect(rollingCacheGroup('route-legs-v3-Linux-a76ece-50644421306-prep')).toBe('route-legs-v3-Linux');
  // Static and shared caches must never match a rolling group.
  for (const keep of ['bun-cache-Linux-3a489b', 'engine-pack-v4-Linux-cdeb9e', 'route-static-v1-Linux-a76ece', 'route-chain-ironman-plan-stages-s8-50068']) {
    expect(rollingCacheGroup(keep)).toBeNull();
  }
  const nowMs = Date.parse('2026-12-20T18:00:00Z');
  const mk = (id: number, key: string, minsAgo: number, ref = 'refs/heads/master'): ActionsCacheEntry => ({
    id, key, ref, size_in_bytes: 10_000_000, created_at: new Date(nowMs - minsAgo * 60_000).toISOString(),
  });
  const entries: ActionsCacheEntry[] = [
    mk(1, 'practice-cache-v2-Linux-part2-aaa-100-1', 120),
    mk(2, 'practice-cache-v2-Linux-part2-bbb-101-1', 60),
    mk(3, 'practice-cache-v2-Linux-part2-bbb-102-1', 20),
    mk(4, 'practice-cache-v2-Linux-part2-bbb-103-1', 5), // newest #2 on master (kept)
    mk(5, 'practice-cache-v2-Linux-part2-bbb-104-1', 3), // newest #1 on master (kept)
    mk(6, 'practice-cache-v2-Windows-part6-aaa-100-1', 10), // only 10m old (< 15m minAgeMs)
    mk(7, 'practice-cache-v2-Windows-part6-aaa-101-1', 4),
    mk(8, 'practice-cache-v2-Windows-part6-aaa-102-1', 2),
    mk(9, 'bun-cache-Linux-3a489b', 500),
    mk(10, 'engine-pack-v4-Linux-cdeb9e', 500),
    mk(11, 'tsc-buildinfo-Linux-7e0f-aaa', 90),
    mk(12, 'tsc-buildinfo-Linux-7e0f-bbb', 40),
    mk(13, 'tsc-buildinfo-Linux-7e0f-ccc', 20),
    // Newer feature-branch dispatch entries must never evict master's latest entries.
    mk(14, 'tsc-buildinfo-Linux-7e0f-ddd', 2, 'refs/heads/codex/feature'),
    mk(15, 'tsc-buildinfo-Linux-7e0f-eee', 1, 'refs/heads/codex/feature'),
  ];
  const victims = selectSupersededCaches(entries, { keep: 2, minAgeMs: 15 * 60_000, maxDeletes: 10, nowMs });
  // Part2 keeps ids 5 and 4, prunes 1, 2, 3 (all >=15m old). Part6 keeps 8,7 and skips 6 (<15m). tsc master keeps 13,12 and prunes 11.
  expect(victims.map(v => v.id)).toEqual([1, 11, 2, 3]);
  expect(selectSupersededCaches(entries, { keep: 2, minAgeMs: 15 * 60_000, maxDeletes: 2, nowMs }).map(v => v.id)).toEqual([1, 11]);
});

test('SQLite WAL checkpointing keeps read-only digests stable and detects real row writes', () => {
  const c = join(dir, 'c'), dbPath = join(c, 'route-legs-v3.sqlite');
  const db = new Database(dbPath);
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE legs (k TEXT PRIMARY KEY, v INT); INSERT INTO legs VALUES ("a", 1);');
  db.close();
  const snap1 = folderSnapshot(c);

  const reader = new Database(dbPath, { readonly: true });
  reader.query('SELECT * FROM legs').all();
  reader.close();
  expect(folderSnapshot(c).digest).toBe(snap1.digest);

  const writer = new Database(dbPath);
  writer.exec('INSERT INTO legs VALUES ("b", 2);');
  writer.close();
  const snap2 = folderSnapshot(c);
  expect(snap2.digest).not.toBe(snap1.digest);
  expect(snap2.sizes['route-legs-v3.sqlite']).toBeGreaterThanOrEqual(snap1.sizes['route-legs-v3.sqlite']!);
});

test('--compare prints and writes changed=false for the same folder and changed=true after a write', () => {
  const c = join(dir, 'c'), stamp = join(dir, 'stamp'), out = join(dir, 'gh-output');
  writeFileSync(join(c, 'legs.sqlite'), 'a');
  writeFileSync(out, '');
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'cache-stamp.ts'), c, ...args], { env: { ...process.env, GITHUB_OUTPUT: out }, windowsHide: true });
  expect(run('--save', stamp).exitCode).toBe(0);
  expect(run('--compare', stamp).stdout.toString().trim()).toBe('changed=false');
  writeFileSync(join(c, 'legs.sqlite'), 'ab');
  expect(run('--compare', stamp).stdout.toString().trim()).toBe('changed=true');
  expect(readFileSync(out, 'utf8')).toBe('changed=false\nchanged=true\n');
});

test('--no-shrink and --require-nonempty prevent empty or smaller SQLite files from shadowing a larger cache', () => {
  const c = join(dir, 'c'), stamp = join(dir, 'stamp');
  writeFileSync(join(c, 'route-legs-v3.sqlite'), 'x'.repeat(200));
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'cache-stamp.ts'), c, ...args], { env: { ...process.env, GITHUB_OUTPUT: '' }, windowsHide: true });
  expect(run('--save', stamp, '--only', 'route-legs-v3.sqlite').exitCode).toBe(0);
  // Shrinking to 10 bytes must refuse save.
  writeFileSync(join(c, 'route-legs-v3.sqlite'), 'x'.repeat(10));
  expect(run('--compare', stamp, '--only', 'route-legs-v3.sqlite', '--no-shrink', 'route-legs-v3.sqlite', '--require-nonempty', 'route-legs-v3.sqlite').stdout.toString().trim()).toBe('changed=false');
  // Empty file must refuse save.
  writeFileSync(join(c, 'route-legs-v3.sqlite'), '');
  expect(run('--compare', stamp, '--only', 'route-legs-v3.sqlite', '--require-nonempty', 'route-legs-v3.sqlite').stdout.toString().trim()).toBe('changed=false');
  // Growing to 250 bytes saves.
  writeFileSync(join(c, 'route-legs-v3.sqlite'), 'y'.repeat(250));
  expect(run('--compare', stamp, '--only', 'route-legs-v3.sqlite', '--no-shrink', 'route-legs-v3.sqlite', '--require-nonempty', 'route-legs-v3.sqlite').stdout.toString().trim()).toBe('changed=true');
  expect(shouldSaveCache({ digest: 'a', sizes: { 'f': 10 } }, { digest: 'b', sizes: { 'f': 5 } }, { noShrink: ['f'] })).toBe(false);
});

test('--save on a runner with no cache: the folder and the stamp folder do not exist yet', () => {
  const c = join(dir, 'none', 'cache'), stamp = join(dir, 'none', 'stamp.txt');
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'cache-stamp.ts'), c, ...args], { env: { ...process.env, GITHUB_OUTPUT: '' }, windowsHide: true });
  expect(run('--save', stamp).exitCode).toBe(0);
  mkdirSync(c, { recursive: true });
  writeFileSync(join(c, 'legs.sqlite'), 'a');
  expect(run('--compare', stamp).stdout.toString().trim()).toBe('changed=true');
});

test('ci.yml: test parts save caches only on master/dispatch when changed with matching restore/save path blocks, and CI runs on master', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  expect(yml).toMatch(/^on:\n  pull_request:\n  push:\n    branches: \[master\]\n/m);
  for (const name of ['linux', 'windows']) {
    const job = new RegExp(`\\n  ${name}:[\\s\\S]*?(?=\\n  \\w[\\w-]*:)`).exec(yml)?.[0] ?? '';
    expect(job).toContain("github.event_name == 'push'");
    expect(job).toContain('cache-stamp.ts .practice/cache --compare .practice/cache-stamp.txt --batch-release');
    const restore = /- name: Restore the content-keyed caches[\s\S]*?uses: actions\/cache\/restore@[\s\S]*?path:([\s\S]*?)key: (.*)/.exec(job);
    const save = /- name: Save the content-keyed caches\s+if: \$\{\{ !cancelled\(\) && steps\.cache-changed\.outputs\.changed == 'true' && \(github\.ref == 'refs\/heads\/master' \|\| github\.event_name == 'workflow_dispatch'\) \}\}[\s\S]*?uses: actions\/cache\/save@[\s\S]*?path:([\s\S]*?)key: (.*)/.exec(job);
    expect(restore?.[2]).toContain('${{ github.run_id }}');
    expect(save?.[2]?.trim()).toBe(restore?.[2]?.trim());
    // actions/cache hashes `path:` into the cache version: restore and save MUST share identical path blocks.
    expect(save?.[1]?.trim()).toBe(restore?.[1]?.trim());
    expect(save?.[1]).toContain('!.practice/cache/release');
    const paths = save![1]!.trim().split(/\s+/);
    expect(paths).toContain('.practice/cache/*');
    expect(paths).not.toContain('.practice/cache');
    expect(paths.filter(p => p.startsWith('.practice/cache/release'))).toEqual([
      '.practice/cache/release/digests.json', '.practice/cache/release/links.json',
    ]);
    expect(save?.[1]).toContain('!.practice/cache/knowledge/item-sources-static-*.json');
    const at = (s: string) => job.indexOf(s);
    expect(at('cache-stamp.ts .practice/cache --save')).toBeGreaterThan(at('Restore the content-keyed caches'));
    expect(at('cache-stamp.ts .practice/cache --compare')).toBeGreaterThan(at(name === 'linux' ? 'bun tools/test-shards.ts --part' : 'bun tools/ci-gate.ts --full'));
    expect(at('Save the content-keyed caches')).toBeGreaterThan(at('cache-stamp.ts .practice/cache --compare'));
  }
  const telemetry = /\n  feedback-telemetry:[\s\S]*$/.exec(yml)?.[0] ?? '';
  expect(telemetry).toContain("github.event_name == 'push'");
  expect(telemetry).toContain('actions: write');
  expect(telemetry).toContain('bun tools/cache-stamp.ts --prune-superseded');
  expect(telemetry).toContain('continue-on-error: true');
});
