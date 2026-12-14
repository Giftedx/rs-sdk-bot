import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { junitSuites, predictParts, processCosts, readTimes, timingDownload } from './test-times';

test('one gh invocation preserves per-part paths for a single artifact and a whole matrix', () => {
  const prefix = ['run', 'download', '12', '--repo', 'owner/repo', '--dir'];
  const a = 'test-times-Linux-2', b = 'test-times-Windows-5';
  expect(timingDownload('12', 'owner/repo', [a], 'out')).toEqual([...prefix, join('out', a), '--name', a]);
  expect(timingDownload('12', 'owner/repo', [a, b], 'out')).toEqual([...prefix, 'out', '--name', a, '--name', b]);
  expect(() => timingDownload('12', 'owner/repo', [], 'out')).toThrow('no test times');
});

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'test-times-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const xml = (suites: [string, number][]) => `<?xml version="1.0"?><testsuites>${suites.map(([f, t]) => `<testsuite name="${f}" file="${f}" tests="1" time="${t}" hostname=""><testcase name="x" time="${t}" /></testsuite>`).join('')}</testsuites>`;

test('junitSuites reads the time of each file and normalizes Windows paths', () => {
  expect(junitSuites(xml([['tools\\a.test.ts', 0.5], ['tools/b.test.ts', 1.25]]))).toEqual({ 'tools/a.test.ts': 0.5, 'tools/b.test.ts': 1.25 });
});

test('processCosts spreads the time JUnit leaves out evenly over the files of the process', () => {
  expect(processCosts(['a', 'b'], 5000, { a: 1, b: 2 })).toEqual({ a: 2, b: 3 });
  expect(processCosts(['a'], 3000, {})).toEqual({ a: 3 });
  expect(processCosts(['a', 'b'], 1000, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
});

test('readTimes pairs each process record with its JUnit file and keeps the larger cost of a retried file', () => {
  mkdirSync(join(dir, 'part'));
  writeFileSync(join(dir, 'part', 'junit-1-1.json'), JSON.stringify({ files: ['a.test.ts', 'b.test.ts'], wallMs: 4000 }));
  writeFileSync(join(dir, 'part', 'junit-1-1.xml'), xml([['a.test.ts', 1], ['b.test.ts', 1]]));
  writeFileSync(join(dir, 'part', 'junit-1-2.json'), JSON.stringify({ files: ['a.test.ts'], wallMs: 6000 }));
  writeFileSync(join(dir, 'part', 'torn.json'), '{');
  expect(readTimes(dir)).toEqual({ 'a.test.ts': 6, 'b.test.ts': 2 });
});

test('predictParts measures a split made from one set of times with the real costs', () => {
  const actual = { a: 10, b: 1, c: 1, d: 1 };
  // With no times every file counts 1 s: a and b share a part by name order.
  expect(predictParts(['a', 'b', 'c', 'd'], 2, {}, actual)).toEqual([11, 2]);
  expect(predictParts(['a', 'b', 'c', 'd'], 2, actual, actual)).toEqual([10, 3]);
});
