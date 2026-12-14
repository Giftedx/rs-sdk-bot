// Builds tools/test-shards.times.json from the test-times-<os>-<part> artifacts of a CI run, so tools/test-shards.ts
// splits the test files into parts that end close together.
//
// Each test process of a CI test part writes a JUnit file and a JSON file with its files and wall time
// (test-shards.ts runShard, TEST_SHARDS_JUNIT). A file's cost is its JUnit time plus an equal share of the process time
// that JUnit leaves out (process start and imports). A Windows process runs one file, so there the cost is the file's
// whole wall time.
//
// Usage: bun tools/test-times.ts [--run <id>] [--write]
//   --run    the CI run to read (default: the newest successful run that kept test times)
//   --write  write tools/test-shards.times.json; without it, print the predicted part times only
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { shard, timesFor } from './test-shards';

const root = resolve(import.meta.dir, '..');
const TIMES_FILE = join(import.meta.dir, 'test-shards.times.json');
// The parts ci.yml runs: linux parts 2-4 split the files in 3, Windows parts 2-9 in 8.
export const CI_PARTS = { linux: 3, windows: 8 } as const;
type Os = keyof typeof CI_PARTS;

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '');

// The JUnit time of each file (testsuite file= and time=).
export function junitSuites(xml: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of xml.matchAll(/<testsuite\b([^>]*)>/g)) {
    const attrs = m[1]!;
    const file = /\bfile="([^"]*)"/.exec(attrs)?.[1] ?? /\bname="([^"]*)"/.exec(attrs)?.[1];
    const time = Number(/\btime="([^"]*)"/.exec(attrs)?.[1]);
    if (file && Number.isFinite(time)) out[norm(file)] = (out[norm(file)] ?? 0) + time;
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
export function readTimes(dir: string): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      let rec: { files: string[]; wallMs: number };
      try { rec = JSON.parse(readFileSync(p, 'utf8')); } catch { continue; }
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
export function predictParts(files: readonly string[], count: number, seconds: Readonly<Record<string, number>>, actual: Readonly<Record<string, number>>): number[] {
  return shard(files, count, seconds).map(part => +part.reduce((n, f) => n + (actual[f] ?? 1), 0).toFixed(1));
}

const round = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Math.round(v * 10) / 10]));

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

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--run');
  const write = argv.includes('--write');
  const slug = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  const artifactsOf = (id: string) => (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${id}/artifacts?per_page=100`])) as { artifacts: { name: string }[] }).artifacts.map(a => a.name).filter(n => /^test-times-(Linux|Windows)-\d+$/.test(n));
  let run = at >= 0 ? argv[at + 1] : undefined;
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
  const old = existsSync(TIMES_FILE) ? JSON.parse(readFileSync(TIMES_FILE, 'utf8')) : {};
  const next: Record<Os, Record<string, number>> = { linux: {}, windows: {} };
  for (const os of ['linux', 'windows'] as Os[]) {
    const tag = os === 'linux' ? 'Linux' : 'Windows';
    for (const n of names.filter(x => x.startsWith(`test-times-${tag}-`))) Object.assign(next[os], readTimes(join(dir, n)));
    const files = Object.keys(next[os]).sort();
    if (!files.length) { next[os] = timesFor(old, os === 'linux' ? 'linux' : 'win32'); console.log(`test-times: ${os}: no records in run ${run}; the old times stay`); continue; }
    const total = files.reduce((n, f) => n + next[os][f]!, 0);
    const before = predictParts(files, CI_PARTS[os], timesFor(old, os === 'linux' ? 'linux' : 'win32'), next[os]);
    const after = predictParts(files, CI_PARTS[os], next[os], next[os]);
    console.log(`test-times: ${os}: ${files.length} files, ${total.toFixed(0)} s in all; ${CI_PARTS[os]} parts with the old times ${before.join(' / ')} s, with these ${after.join(' / ')} s`);
  }
  if (write) {
    writeFileSync(TIMES_FILE, JSON.stringify({ linux: round(next.linux), windows: round(next.windows) }, null, 1) + '\n');
    console.log(`test-times: wrote ${TIMES_FILE}`);
  }
}
