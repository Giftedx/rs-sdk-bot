// Which cases a bench command line names: selectCases and caseLines of aio-bench-cases.ts, and the exit code of the bench.
import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Refusal } from '../../packages/core/src/known-name';
import { allBenchCases, caseLines, selectCases, SMOKE_KEYS } from './aio-bench-cases';

const smokeKey = SMOKE_KEYS[0]!;
const cases = [
  { key: smokeKey, script: 'scripts/a.ts', scriptArgs: ['shark'] },
  { key: 'extra:shilo-boat-fishing', script: 'scripts/aio-skiller.ts', scriptArgs: ['fishing', 'staged', 'FISH_BANK=shilo'] },
  { key: 'extra:walk-altar', script: 'scripts/walk.ts', scriptArgs: [], known: 'the walker stops' },
];
const keys = (choice: Parameters<typeof selectCases>[1]) => selectCases(cases, choice).map(c => c.key);

test('a run takes the cases that the pattern, --smoke and --all name', () => {
  expect(keys({})).toEqual([smokeKey, 'extra:shilo-boat-fishing']);
  expect(keys({ pattern: 'shilo' })).toEqual(['extra:shilo-boat-fishing']);
  expect(keys({ smoke: true })).toEqual([smokeKey]);
  expect(keys({ pattern: 'walk', all: true })).toEqual(['extra:walk-altar']);
});

test('a choice of no case is refused, with the nearest keys or the cause', () => {
  expect(() => keys({ pattern: 'fishing at shilo' })).toThrow(/^no case matches fishing at shilo\. The nearest: extra:shilo-boat-fishing, .*--list/);
  expect(() => keys({ pattern: 'shilo', smoke: true })).toThrow(/^no case of the smoke set matches shilo\. Without --smoke it names 1: extra:shilo-boat-fishing$/);
  expect(() => keys({ pattern: 'walk' })).toThrow(/^walk names no case that can pass yet\. With --all it runs extra:walk-altar \(the walker stops\)$/);
  expect(() => keys({ pattern: '(' })).toThrow(Refusal);
});

test('--list gives the key, the script and the arguments, and marks a case that cannot pass', () => {
  expect(caseLines(cases, ['shilo']).slice(1)).toEqual(['extra:shilo-boat-fishing  scripts/aio-skiller.ts fishing staged FISH_BANK=shilo']);
  expect(caseLines(cases, ['walk'])[1]).toBe('extra:walk-altar  [cannot pass yet: --all runs it] scripts/walk.ts');
  expect(caseLines(cases, [], true)).toHaveLength(2);
  expect(caseLines(allBenchCases(), ['shilo', 'fishing']).some(l => /^\w+:fishing-shilo/.test(l))).toBe(true);
});

test('the bench ends with exit code 2 and starts nothing when no case matches', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'bench-choice-'));
  try {
    const r = Bun.spawnSync([process.execPath, resolve(import.meta.dir, 'aio-practice-bench.ts'), 'fishing at shilo', '--seeds', '7,8'], { cwd, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    expect([r.exitCode, r.stdout.toString()]).toEqual([2, '']);
    expect(r.stderr.toString()).toMatch(/^bench: no case matches fishing at shilo\. The nearest: \w+:fishing-shilo/);
    expect(readdirSync(cwd)).toEqual([]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 20_000);
