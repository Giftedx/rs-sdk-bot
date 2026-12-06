// Fails when a test file ran longer than its time budget, so slow tests cannot come back unnoticed.
//
// The slowest test file sets the wall time of a CI test part, and every agent waits for the slowest part. Each file
// gets DEFAULT_S seconds on each OS. tools/test-budget.json lists the files that need more today, with a cap per OS.
// A cap only goes down: make the file faster or split it. Never raise a cap to pass.
//
// Usage: bun tools/test-budget.ts <junit dir> [--os linux|windows]
//          check the test times of one CI test part (TEST_SHARDS_JUNIT, tools/test-shards.ts); exit 1 on a file over
//        bun tools/test-budget.ts --write <artifacts dir> <artifacts dir> <artifacts dir> [...]
//          lower the caps from the downloaded test-times-<OS>-<part> artifacts of at least 3 CI runs (gh run download
//          <id> --pattern 'test-times-*' --dir <dir>): a file's time is its slowest of those runs, since one run's time
//          swings with the runner and the caches. A cap never goes up, and a file inside the default loses its entry
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTimes } from './test-times';

export const DEFAULT_S = 12;
// A cap is this many times the measured time: CI runners vary by up to about a third between runs of one commit.
export const MARGIN = 1.5;
const BUDGET_FILE = join(import.meta.dir, 'test-budget.json');

export type Os = 'linux' | 'windows';
export type Budget = Record<string, Partial<Record<Os, number>>>;
export type Over = { file: string; s: number; cap: number };

// Files whose time depends on the route leg cache (.practice/cache/route-legs-v3.sqlite): with it warm they take
// 1-20 s, cold 60-100 s. A change to the collision data or knowledge/npcs.json, or a move of the file to another test
// part (each part keeps its own cache), leaves it cold for one run. --write keeps their caps at the cold time.
export const CACHE_BOUND = new Set(['packages/core/test/pocket-exits.test.ts', 'packages/core/test/world-golden.test.ts', 'packages/core/test/world.data.test.ts']);

export const capOf = (budget: Budget, file: string, os: Os) => budget[file]?.[os] ?? DEFAULT_S;

// The files of `times` that ran longer than their cap, slowest first.
export function overBudget(times: Readonly<Record<string, number>>, os: Os, budget: Budget): Over[] {
  return Object.entries(times).map(([file, s]) => ({ file, s, cap: capOf(budget, file, os) })).filter(o => o.s > o.cap).sort((a, b) => b.s - a.s);
}

// New caps from measured times per OS: ceil(MARGIN x time), never above the old cap, and no entry for a file that
// fits in DEFAULT_S.
export function lowerCaps(old: Budget, measured: Readonly<Record<Os, Readonly<Record<string, number>>>>): Budget {
  const out: Budget = {};
  const files = new Set([...Object.keys(old), ...Object.values(measured).flatMap(m => Object.keys(m))]);
  for (const file of [...files].sort()) {
    for (const os of ['linux', 'windows'] as const) {
      const prev = old[file]?.[os];
      const s = CACHE_BOUND.has(file) && prev !== undefined ? undefined : measured[os][file];
      const want = s === undefined ? prev : Math.ceil(s * MARGIN);
      const cap = prev === undefined ? want : want === undefined ? prev : Math.min(prev, want);
      if (cap !== undefined && cap > DEFAULT_S) (out[file] ??= {})[os] = cap;
    }
  }
  return out;
}

export const readBudget = (path = BUDGET_FILE): Budget => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};

export function formatOver(over: readonly Over[], os: Os): string {
  if (!over.length) return `test-budget: every file is inside its ${os} budget`;
  return [`test-budget: ${over.length} file(s) ran longer than the ${os} budget (tools/test-budget.json, default ${DEFAULT_S} s).`,
    ...over.map(o => `  ${o.file}: ${o.s.toFixed(1)} s, cap ${o.cap} s`),
    'Make the file faster (cut waits, share fixtures, mock the slow path) or split it. Do not raise a cap.'].join('\n');
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const w = argv.indexOf('--write');
  if (w >= 0) {
    const dirs = argv.slice(w + 1).filter(a => !a.startsWith('--'));
    if (dirs.length < 3) throw new Error('usage: --write <artifacts dir> x3 or more: one run is too few to set a cap');
    const measured: Record<Os, Record<string, number>> = { linux: {}, windows: {} };
    for (const dir of dirs) {
      const seen = new Set<Os>();
      for (const a of readdirSync(dir)) {
        const m = /^test-times-(Linux|Windows)-\d+$/.exec(a);
        if (!m) continue;
        const os = m[1] === 'Windows' ? 'windows' : 'linux';
        seen.add(os);
        for (const [f, s] of Object.entries(readTimes(join(dir, a)))) measured[os][f] = Math.max(measured[os][f] ?? 0, s);
      }
      if (seen.size < 2) throw new Error(`${dir} holds no test-times-Linux-* and test-times-Windows-* artifacts`);
    }
    const next = lowerCaps(readBudget(), measured);
    writeFileSync(BUDGET_FILE, JSON.stringify(next, null, 1) + '\n');
    console.log(`test-budget: ${Object.keys(next).length} file(s) need more than ${DEFAULT_S} s`);
    process.exit(0);
  }
  const o = argv.indexOf('--os');
  const os: Os = o >= 0 ? argv[o + 1] as Os : process.platform === 'win32' ? 'windows' : 'linux';
  const dir = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--os');
  if (!dir) throw new Error('usage: bun tools/test-budget.ts <junit dir> [--os linux|windows]');
  const times = readTimes(dir);
  if (!Object.keys(times).length) { console.log(`test-budget: no test times under ${dir}: the check would pass with nothing checked`); process.exit(1); }
  const over = overBudget(times, os, readBudget());
  console.log(formatOver(over, os));
  process.exit(over.length ? 1 : 0);
}
