import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { folderDigest } from './cache-stamp';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cache-stamp-')); mkdirSync(join(dir, 'c', 'sub'), { recursive: true }); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test('folderDigest changes with a new file or new bytes, and not with a SQLite -shm file', () => {
  const c = join(dir, 'c');
  writeFileSync(join(c, 'legs.sqlite'), 'a');
  const first = folderDigest(c);
  writeFileSync(join(c, 'legs.sqlite-shm'), 'x');
  expect(folderDigest(c)).toBe(first);
  writeFileSync(join(c, 'sub', 'tables.json'), '{}');
  const second = folderDigest(c);
  expect(second).not.toBe(first);
  writeFileSync(join(c, 'legs.sqlite'), 'b');
  expect(folderDigest(c)).not.toBe(second);
  expect(folderDigest(join(dir, 'missing'))).toBe(folderDigest(join(dir, 'missing2')));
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

test('--save on a runner with no cache: the folder and the stamp folder do not exist yet', () => {
  const c = join(dir, 'none', 'cache'), stamp = join(dir, 'none', 'stamp.txt');
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'cache-stamp.ts'), c, ...args], { env: { ...process.env, GITHUB_OUTPUT: '' }, windowsHide: true });
  expect(run('--save', stamp).exitCode).toBe(0);
  mkdirSync(c, { recursive: true });
  writeFileSync(join(c, 'legs.sqlite'), 'a');
  expect(run('--compare', stamp).stdout.toString().trim()).toBe('changed=true');
});

test('ci.yml: each test part saves its caches under a new key when its tests changed them, and CI runs on master', () => {
  const yml = readFileSync(resolve(import.meta.dir, '../.github/workflows/ci.yml'), 'utf8');
  expect(yml).toMatch(/^on:\n  pull_request:\n  push:\n    branches: \[master\]\n/m);
  for (const name of ['linux', 'windows']) {
    const job = new RegExp(`\\n  ${name}:[\\s\\S]*?(?=\\n  \\w[\\w-]*:)`).exec(yml)?.[0] ?? '';
    expect(job).toMatch(/\n    if: github\.event_name == 'push' \|\| /);
    const restore = /- name: Restore the content-keyed caches[\s\S]*?uses: actions\/cache\/restore@[\s\S]*?key: (.*)/.exec(job);
    const save = /- name: Save the content-keyed caches\s+if: \$\{\{ !cancelled\(\) && steps\.cache-changed\.outputs\.changed == 'true' \}\}[\s\S]*?uses: actions\/cache\/save@[\s\S]*?key: (.*)/.exec(job);
    expect(restore?.[1]).toContain('${{ github.run_id }}');
    expect(save?.[1]?.trim()).toBe(restore?.[1]?.trim());
    const at = (s: string) => job.indexOf(s);
    expect(at('cache-stamp.ts .practice/cache --save')).toBeGreaterThan(at('Restore the content-keyed caches'));
    expect(at('cache-stamp.ts .practice/cache --compare')).toBeGreaterThan(at(name === 'linux' ? 'bun tools/test-shards.ts --part' : 'bun tools/ci-gate.ts --full'));
    expect(at('Save the content-keyed caches')).toBeGreaterThan(at('cache-stamp.ts .practice/cache --compare'));
  }
});
