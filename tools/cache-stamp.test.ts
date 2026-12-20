import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { folderDigest, folderSnapshot, shouldSaveCache } from './cache-stamp';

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

test('only small increases to existing portable release indexes can skip a test cache upload', () => {
  const c = join(dir, 'c'), release = join(c, 'release');
  mkdirSync(release);
  const links = join(release, 'links.json'), digests = join(release, 'digests.json');
  writeFileSync(links, 'a');
  writeFileSync(digests, 'b');
  const before = folderSnapshot(c);
  const save = () => shouldSaveCache(before, folderSnapshot(c), { batchRelease: true });
  writeFileSync(links, 'x');
  expect(save()).toBe(true);
  writeFileSync(links, 'a'.repeat(8193));
  writeFileSync(digests, 'b'.repeat(8192));
  expect(shouldSaveCache(before, folderSnapshot(c))).toBe(true);
  expect(save()).toBe(false);
  writeFileSync(digests, 'b'.repeat(8193));
  expect(save()).toBe(true);
  writeFileSync(digests, 'bb');
  writeFileSync(join(c, 'route-legs-v3.sqlite-wal'), 'frame');
  expect(save()).toBe(true);
  expect(shouldSaveCache(null, folderSnapshot(c), { batchRelease: true })).toBe(true);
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
});
