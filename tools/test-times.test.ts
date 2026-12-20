import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { junitSuites, predictParts, processCosts, readTimes, timingDownload, timingRuns, windowsMedian, windowsParts } from './test-times';
import { WINDOWS_BATCH } from './windows-test-batch';

test('isolated Windows files each bear the full process wall time in both readers', () => {
  const save = (files: string[]) => writeFileSync(join(dir, 'batch.json'), JSON.stringify({ files, isolated: true, wallMs: 13001 }));
  save(WINDOWS_BATCH);
  const expected = Object.fromEntries(WINDOWS_BATCH.map(f => [f, 13.001]));
  expect(readTimes(dir)).toEqual(expected);
  expect(readTimes(dir, 'windows-wall')).toEqual(expected);
  save(WINDOWS_BATCH.slice(1));
  expect(() => readTimes(dir)).toThrow('invalid isolated');
  expect(() => readTimes(dir, 'windows-wall')).toThrow('invalid isolated');
});

test('single-run mode stays distinct from five independent Windows samples', () => {
  expect(timingRuns([])).toEqual([]);
  expect(timingRuns(['--run', '7', '--write'])).toEqual(['7']);
  const ids = ['7', '5', '8', '4', '6'];
  expect(timingRuns(ids.flatMap(id => ['--run', id]))).toEqual(ids);
  expect(() => timingRuns(['--run', '7', '--run', '7'])).toThrow('distinct');
  expect(() => timingRuns(['--run', '1', '--run', '2'])).toThrow('five');
  expect(() => timingRuns(['--run', '--write'])).toThrow('run ID');
});

test('Windows timing runs require all sixteen populated, disjoint parts', () => {
  const parts = Array.from({ length: 16 }, (_, i) => ({ [`case-${i}`]: i }));
  expect(Object.keys(windowsParts(parts))).toHaveLength(16);
  expect(() => windowsParts(parts.slice(1))).toThrow('16');
  expect(() => windowsParts([{}, ...parts.slice(1)])).toThrow('empty');
  expect(() => windowsParts([parts[1]!, ...parts.slice(1)])).toThrow('case-1');
});

test('Windows weights round the median, ignore deleted files and retain a missing weight', () => {
  const runs = [11, 1, 3.28, 4, 0].map(n => ({ a: n, retired: 7 }));
  const samples = [{ ...runs[0]!, b: 0, fresh: 1 }, { ...runs[1]!, b: 3 }, ...runs.slice(2)];
  const old = { a: 25, retained: 6, retired: 5 };
  expect(windowsMedian(samples, ['a', 'b', 'fresh', 'retained', 'unseen'], old))
    .toEqual({ a: 3.3, b: 1.5, fresh: 1, retained: 6 });
});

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

test('nested Bun describe durations do not charge the same file twice', () => {
  const tree = '<testsuite file="a.test.ts" time="6.665"><testsuite file="a.test.ts" time="0.027"/>' +
    '<testsuite file="a.test.ts" time="5.409"><testsuite file="a.test.ts" time="1"/></testsuite></testsuite>';
  expect(junitSuites(tree)).toEqual({ 'a.test.ts': 6.665 });
  expect(processCosts(['a.test.ts'], 6750, junitSuites(tree))).toEqual({ 'a.test.ts': 6.75 });
  const rest = '<testsuite file="a.test.ts"><testsuite file="a.test.ts" time="2"/>' +
    '<testsuite file="b.test.ts" time="3"/></testsuite><testsuite file="a.test.ts" time="4"/>';
  expect(junitSuites(rest)).toEqual({ 'a.test.ts': 6, 'b.test.ts': 3 });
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

test('a Windows sample uses process wall time when concurrent suites overlap', () => {
  const save = (n: number, files: string[], wallMs: number) =>
    writeFileSync(join(dir, `junit-${n}.json`), JSON.stringify({ files, wallMs }));
  save(1, ['x.test.ts'], 2500);
  save(2, ['x.test.ts'], 2000);
  writeFileSync(join(dir, 'junit-1.xml'), xml([['x.test.ts', 4.5]]));
  expect(readTimes(dir)).toEqual({ 'x.test.ts': 4.5 });
  expect(readTimes(dir, 'windows-wall')).toEqual({ 'x.test.ts': 2.5 });
  save(3, ['x.test.ts', 'y.test.ts'], 2000);
  expect(() => readTimes(dir, 'windows-wall')).toThrow('single-file');
});

test('predictParts measures a split made from one set of times with the real costs', () => {
  const actual = { a: 10, b: 1, c: 1, d: 1 };
  // With no times every file counts 1 s: a and b share a part by name order.
  expect(predictParts(['a', 'b', 'c', 'd'], 2, {}, actual)).toEqual([11, 2]);
  expect(predictParts(['a', 'b', 'c', 'd'], 2, actual, actual)).toEqual([10, 3]);
});
