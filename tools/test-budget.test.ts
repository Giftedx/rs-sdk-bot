import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CACHE_BOUND, DEFAULT_S, confirmOver, formatOver, lowerCaps, overBudget, readBudget, rerunAloneEnv, type Budget } from './test-budget';

const root = resolve(import.meta.dir, '..');

test('overBudget names each file over its OS cap, or over the default when it has no entry, slowest first', () => {
  const budget: Budget = { 'a.test.ts': { windows: 90 } };
  const times = { 'a.test.ts': 80, 'b.test.ts': DEFAULT_S + 1, 'c.test.ts': DEFAULT_S, 'd.test.ts': 40 };
  expect(overBudget(times, 'windows', budget).map(o => o.file)).toEqual(['d.test.ts', 'b.test.ts']);
  // The Windows cap does not cover Linux.
  expect(overBudget(times, 'linux', budget).map(o => [o.file, o.cap])).toEqual([['a.test.ts', DEFAULT_S], ['d.test.ts', DEFAULT_S], ['b.test.ts', DEFAULT_S]]);
  const text = formatOver(overBudget(times, 'windows', budget), 'windows');
  expect(text).toContain('d.test.ts: 40.0 s, cap 12 s');
  expect(text).toContain('Do not raise a cap.');
});

test('confirmOver keeps only the files that are over their cap again when run alone, at the lower time', () => {
  const over = [{ file: 'slow.test.ts', s: 30, cap: 12 }, { file: 'noisy.test.ts', s: 12.8, cap: 12 }, { file: 'broken.test.ts', s: 20, cap: 12 }];
  const alone: Record<string, number | null> = { 'slow.test.ts': 25, 'noisy.test.ts': 4.1, 'broken.test.ts': null };
  const asked: string[] = [];
  expect(confirmOver(over, f => { asked.push(f); return alone[f]!; })).toEqual([{ file: 'slow.test.ts', s: 25, cap: 12 }, { file: 'broken.test.ts', s: 20, cap: 12 }]);
  expect(asked).toEqual(['slow.test.ts', 'noisy.test.ts', 'broken.test.ts']);
  expect(confirmOver([], () => { throw new Error('no file to run'); })).toEqual([]);
});

test('lowerCaps never raises a cap, drops a file inside the default, and keeps a cap the run did not measure', () => {
  const old: Budget = { 'slow.test.ts': { linux: 30, windows: 100 }, 'gone.test.ts': { windows: 50 }, 'fixed.test.ts': { linux: 20 } };
  const next = lowerCaps(old, {
    linux: { 'slow.test.ts': 40, 'fixed.test.ts': 2, 'new.test.ts': 10 },
    windows: { 'slow.test.ts': 20, 'new.test.ts': 6 },
  });
  // new.test.ts would need 15 s (1.5 x 10 s): a file with no entry has the 12 s default as its cap, and --write never
  // raises a cap, so it gets no entry and CI keeps failing it until it is faster.
  expect(next).toEqual({
    'gone.test.ts': { windows: 50 },
    'slow.test.ts': { linux: 30, windows: 30 },
  });
});

test('lowerCaps keeps the cold cap of a file bound to the route leg cache', () => {
  const file = [...CACHE_BOUND][0]!;
  expect(lowerCaps({ [file]: { linux: 124 } }, { linux: { [file]: 3 }, windows: { [file]: 20 } })).toEqual({ [file]: { linux: 124 } });
});

test('tools/test-budget.json: every entry names a test file and is above the default', () => {
  const budget = readBudget();
  expect(Object.keys(budget).length).toBeGreaterThan(0);
  for (const [file, caps] of Object.entries(budget)) {
    expect(existsSync(resolve(root, file))).toBe(true);
    for (const cap of Object.values(caps)) expect(cap).toBeGreaterThan(DEFAULT_S);
  }
});

test('ci.yml checks the test budget after the tests on every Linux and Windows test part', () => {
  const yml = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8');
  const job = (name: string) => new RegExp(`\\n  ${name}:[\\s\\S]*?(?=\\n  \\w[\\w-]*:)`).exec(yml)?.[0] ?? '';
  const linux = job('linux'), windows = job('windows');
  const lTests = linux.indexOf('bun tools/test-shards.ts --part'), lBudget = linux.indexOf('bun tools/test-budget.ts .practice/test-times');
  expect(lTests).toBeGreaterThan(0);
  expect(lBudget).toBeGreaterThan(lTests);
  const wGate = windows.indexOf('bun tools/ci-gate.ts --full'), wBudget = windows.indexOf('bun tools/test-budget.ts .practice/test-times');
  expect(wGate).toBeGreaterThan(0);
  expect(wBudget).toBeGreaterThan(wGate);
  // test-shards.ts writes <TEST_SHARDS_JUNIT>-<pid>-<n>.xml: the budget reads the folder of that prefix.
  for (const section of [linux, windows]) {
    const prefix = /TEST_SHARDS_JUNIT: (\S+)/.exec(section)?.[1];
    expect(prefix && dirname(prefix)).toBe('.practice/test-times');
  }
  // The Windows --checks part runs no test, so it has no times to check.
  expect(windows).toMatch(/- name: Test time budget\s+if: \$\{\{ !cancelled\(\) && contains\(matrix\.gate, '--part'\) \}\}/);
});

test('rerunAloneEnv grants Windows claim-pool reruns the runner slot count and direct mingw64 git without altering Linux', () => {
  const pool = 'packages/core/test/fleet-trade-claim-2.test.ts';
  const base = { PATH: 'C:\\Windows\\System32' };
  const launcher = 'C:\\Program Files\\Git\\cmd\\git.exe';
  const hasMingw = (p: string) => p.toLowerCase() === 'c:\\program files\\git\\mingw64\\bin\\git.exe';
  expect(rerunAloneEnv(pool, base, 'win32', 4, launcher, hasMingw)).toEqual({
    PATH: 'C:\\Program Files\\Git\\mingw64\\bin;C:\\Windows\\System32',
    FLEET_CLAIM_SLOTS: '4',
  });
  expect(rerunAloneEnv(pool, { ...base, FLEET_CLAIM_SLOTS: '6' }, 'win32', 4, null)).toEqual({ ...base, FLEET_CLAIM_SLOTS: '6' });
  expect(rerunAloneEnv(pool, base, 'linux', 4, launcher, hasMingw)).toBe(base);
  expect(rerunAloneEnv('tools/test-budget.test.ts', base, 'win32', 4, null)).toBe(base);
});

test('test-budget.ts fails when the folder holds no test times, so a wrong path cannot pass', () => {
  const r = Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'test-budget.ts'), resolve(root, 'tools')], { cwd: root, windowsHide: true });
  expect(r.exitCode).toBe(1);
  expect(r.stdout.toString()).toContain('no test times under');
});
