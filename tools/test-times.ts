// Builds tools/test-shards.times.json from the test-times-<os>-<part> artifacts of a CI run, so tools/test-shards.ts
// splits the test files into parts that end close together.
//
// Each test process of a CI test part writes a JUnit file and a JSON file with its files and wall time
// (test-shards.ts runShard, TEST_SHARDS_JUNIT). A file's cost is its JUnit time plus an equal share of the process time
// that JUnit leaves out (process start and imports). Windows charges each member
// of the isolated batch its entire process wall time as a conservative bound.
//
// Usage: bun tools/test-times.ts [--run <id>] [--write]
//   --run    the CI run to read (default: the newest successful run that kept test times)
//            Repeat --run with five distinct successful CI runs for Windows-only median weights.
//   --write  write tools/test-shards.times.json; without it, print the predicted part times only
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { testParts, timesFor } from './test-shards';
import { WINDOWS_BATCH } from './windows-test-batch';

const root = resolve(import.meta.dir, '..');
const TIMES_FILE = join(import.meta.dir, 'test-shards.times.json');
// Part 1 checks each platform (plus Linux part 10 for non-typecheck checks). The other parts run the tests.
export const CI_PARTS = { linux: 8, windows: 20 } as const;
type Os = keyof typeof CI_PARTS;

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '');

// The JUnit time of each file (testsuite file= and time=).
export function junitSuites(xml: string): Record<string, number> {
  const out: Record<string, number> = {};
  // Bun includes each nested describe in its file suite's elapsed time.
  // Count sibling suites separately and keep child timings if no timed parent covers that file.
  const parents: (string | undefined)[] = [];
  for (const m of xml.matchAll(/<\/?testsuite\b([^>]*)>/g)) {
    if (m[0].startsWith('</')) { parents.pop(); continue; }
    const attrs = m[1]!;
    const file = /\bfile="([^"]*)"/.exec(attrs)?.[1] ?? /\bname="([^"]*)"/.exec(attrs)?.[1];
    const time = Number(/\btime="([^"]*)"/.exec(attrs)?.[1]);
    const key = file && Number.isFinite(time) ? norm(file) : undefined;
    if (key && !parents.includes(key)) out[key] = (out[key] ?? 0) + time;
    if (!attrs.trimEnd().endsWith('/')) parents.push(key);
  }
  return out;
}

// The cost of each file of one test process.
export function processCosts(files: readonly string[], wallMs: number, suites: Readonly<Record<string, number>>): Record<string, number> {
  const list = files.map(norm);
  const inTests = list.reduce((n, f) => n + (suites[f] ?? 0), 0);
  const share = list.length ? Math.max(0, wallMs / 1000 - inTests) / list.length : 0;
  return Object.fromEntries(list.map(f => [f, (suites[f] ?? 0) + share]));
}

// Every process record (<name>.json beside <name>.xml) under `dir`; a file run twice (the retry of a failure) keeps
// its larger cost.
export function readTimes(dir: string, mode: 'junit' | 'windows-wall' = 'junit'): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      let rec: { files: string[]; wallMs: number; isolated?: boolean };
      try { rec = JSON.parse(readFileSync(p, 'utf8')); } catch (error) {
        if (mode === 'windows-wall') throw error;
        continue;
      }
      if (rec?.isolated === true) {
        if (JSON.stringify(rec.files) !== JSON.stringify(WINDOWS_BATCH) || !Number.isFinite(rec.wallMs) || rec.wallMs < 0)
          throw new Error(`invalid isolated Windows timing record in ${p}`);
        for (const file of rec.files) out[file] = Math.max(out[file] ?? 0, rec.wallMs / 1000);
        continue;
      }
      // Concurrent suites can sum to more than their process wall time.
      if (mode === 'windows-wall') {
        if (!Array.isArray(rec?.files) || rec.files.length !== 1 || !rec.files[0] || !Number.isFinite(rec.wallMs) || rec.wallMs < 0)
          throw new Error(`expected a single-file Windows timing record in ${p}`);
        const file = norm(rec.files[0]);
        out[file] = Math.max(out[file] ?? 0, rec.wallMs / 1000);
        continue;
      }
      if (!Array.isArray(rec.files) || !(rec.wallMs >= 0)) continue;
      const xml = p.replace(/\.json$/, '.xml');
      const suites = existsSync(xml) ? junitSuites(readFileSync(xml, 'utf8')) : {};
      for (const [f, s] of Object.entries(processCosts(rec.files, rec.wallMs, suites))) out[f] = Math.max(out[f] ?? 0, s);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

// The predicted seconds of each part for `files` split `count` ways with `seconds` (unknown files cost 1 s, as in
// test-shards.ts), measured with the `actual` costs.
export function predictParts(files: readonly string[], count: number, seconds: Readonly<Record<string, number>>, actual: Readonly<Record<string, number>>, os: Os = 'linux'): number[] {
  return testParts(files, count, seconds, os === 'windows' ? 'win32' : 'linux').map(part => +part.reduce((n, f) => n + (actual[f] ?? 1), 0).toFixed(1));
}

const round = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Math.round(v * 10) / 10]));

type Times = Record<string, number>;

export function timingRuns(argv: string[]): string[] {
  const ids = argv.flatMap((arg, i) => arg === '--run' ? [argv[i + 1] ?? ''] : []);
  if (ids.some(id => !/^[1-9]\d*$/.test(id))) throw new Error('expected a numeric run ID after --run');
  if (new Set(ids).size !== ids.length) throw new Error('use distinct CI runs');
  if (ids.length > 1 && ids.length !== 5) throw new Error('provide one run or five Windows runs');
  return ids;
}

export function windowsParts(parts: Times[]): Times {
  if (parts.length !== CI_PARTS.windows) throw new Error(`expected ${CI_PARTS.windows} Windows parts`);
  const times: Times = {};
  for (const part of parts) {
    if (!Object.keys(part).length) throw new Error('empty Windows timing part');
    for (const [file, cost] of Object.entries(part)) {
      if (Object.hasOwn(times, file)) throw new Error(`duplicate Windows timing part for ${file}`);
      times[file] = cost;
    }
  }
  return times;
}

// Each run contributes at most one sample per file. Missing observations are not zeroes.
export function windowsMedian(runs: Times[], files: string[], prior: Times): Times {
  const next: Times = {};
  for (const file of files) {
    const values = runs.flatMap(run => run[file] === undefined ? [] : [run[file]]).sort((a, b) => a - b);
    if (values.length) {
      const mid = Math.floor(values.length / 2);
      next[file] = values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
    } else if (prior[file] !== undefined) next[file] = prior[file];
  }
  return round(next);
}

// gh extracts one named artifact directly into --dir and multiple artifacts into named children.
export function timingDownload(run: string, slug: string, names: string[], dir: string): string[] {
  if (!names.length) throw new Error(`no test times for run ${run}`);
  const target = names.length === 1 ? join(dir, names[0]!) : dir;
  return ['run', 'download', run, '--repo', slug, '--dir', target, ...names.flatMap(n => ['--name', n])];
}

function gh(args: string[]): string {
  const r = spawnSync('gh', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return r.stdout;
}

const execute = promisify(execFile);
async function windowsSample(slug: string, id: string): Promise<Times> {
  const options = { cwd: root, windowsHide: true, timeout: 30_000 };
  const { stdout } = await execute('gh', ['api', `repos/${slug}/actions/runs/${id}`], options);
  const run = JSON.parse(stdout);
  if (run.path !== '.github/workflows/ci.yml' || run.conclusion !== 'success') throw new Error(`expected successful CI run ${id}`);
  const parent = join(root, '.practice', 'test-times');
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, `run-${id}-`));
  const names = Array.from({ length: CI_PARTS.windows }, (_, i) => `test-times-Windows-${i + 2}`);
  try {
    await execute('gh', timingDownload(id, slug, names, dir), options);
    return windowsParts(names.map(name => readTimes(join(dir, name), 'windows-wall')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const ids = timingRuns(argv);
  const write = argv.includes('--write');
  const slug = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  const old = existsSync(TIMES_FILE) ? JSON.parse(readFileSync(TIMES_FILE, 'utf8')) : {};
  if (ids.length > 1) {
    const runs = await Promise.all(ids.map(id => windowsSample(slug, id)));
    const files = (await execute('git', ['ls-files', '-z', '--', 'scripts', 'packages', 'tools'], { cwd: root, windowsHide: true }))
      .stdout.split('\0').filter(f => /\.test\.tsx?$/.test(f));
    if (!files.length) throw new Error('no tracked test files');
    const windows = windowsMedian(runs, files, timesFor(old, 'win32'));
    console.log(`test-times: Windows median from ${ids.join(', ')} for ${Object.keys(windows).length}/${files.length} tracked files`);
    if (write) writeFileSync(TIMES_FILE, JSON.stringify({ linux: timesFor(old, 'linux'), windows }, null, 1) + '\n');
    process.exit(0);
  }
  const artifactsOf = (id: string) => (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${id}/artifacts?per_page=100`])) as { artifacts: { name: string }[] }).artifacts.map(a => a.name).filter(n => /^test-times-(Linux|Windows)-\d+$/.test(n));
  let run: string | undefined = ids[0];
  if (!run) {
    const runs = (JSON.parse(gh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?status=success&per_page=30`])) as { workflow_runs: { id: number }[] }).workflow_runs;
    run = runs.map(r => String(r.id)).find(id => artifactsOf(id).length);
    if (!run) throw new Error('no recent successful CI run kept test times');
  }
  const names = artifactsOf(run);
  const dir = join(root, '.practice', 'test-times', `run-${run}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  gh(timingDownload(run, slug, names, dir));
  const next: Record<Os, Record<string, number>> = { linux: {}, windows: {} };
  for (const os of ['linux', 'windows'] as Os[]) {
    const tag = os === 'linux' ? 'Linux' : 'Windows';
    for (const n of names.filter(x => x.startsWith(`test-times-${tag}-`))) Object.assign(next[os], readTimes(join(dir, n)));
    const files = Object.keys(next[os]).sort();
    if (!files.length) { next[os] = timesFor(old, os === 'linux' ? 'linux' : 'win32'); console.log(`test-times: ${os}: no records in run ${run}; the old times stay`); continue; }
    const total = files.reduce((n, f) => n + next[os][f]!, 0);
    const before = predictParts(files, CI_PARTS[os], timesFor(old, os === 'linux' ? 'linux' : 'win32'), next[os], os);
    const after = predictParts(files, CI_PARTS[os], next[os], next[os], os);
    console.log(`test-times: ${os}: ${files.length} files, ${total.toFixed(0)} s in all; ${CI_PARTS[os]} parts with the old times ${before.join(' / ')} s, with these ${after.join(' / ')} s`);
  }
  if (write) {
    writeFileSync(TIMES_FILE, JSON.stringify({ linux: round(next.linux), windows: round(next.windows) }, null, 1) + '\n');
    console.log(`test-times: wrote ${TIMES_FILE}`);
  }
}
