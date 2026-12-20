// Fails when a test file ran longer than its time budget, so slow tests cannot come back unnoticed.
//
// The slowest test file sets the wall time of a CI test part, and every agent waits for the slowest part. Each file
// gets DEFAULT_S seconds on each OS. tools/test-budget.json lists the files that need more today, with a cap per OS.
// A cap only goes down: make the file faster or split it. Never raise a cap to pass.
//
// Usage: bun tools/test-budget.ts <junit dir> [--os linux|windows]
//          check the test times of one CI test part (TEST_SHARDS_JUNIT, tools/test-shards.ts); a file over its cap runs
//          once more alone (confirmOver), and exit 1 when it is over in both runs
//        bun tools/test-budget.ts --write <artifacts dir> <artifacts dir> <artifacts dir> [...]
//          lower the caps from the downloaded test-times-<OS>-<part> artifacts of at least 3 CI runs (gh run download
//          <id> --pattern 'test-times-*' --dir <dir>): a file's time is its slowest of those runs, since one run's time
//          swings with the runner and the caches. A cap never goes up, and a file inside the default loses its entry
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cpuCapacity, floorGB, freeGB } from './heavy-admission';
import { shardCount, windowsDirectGitEnv, windowsPoolPart } from './test-shards';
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

// The files of `over` that are over their cap again when they run once more alone, each with the lower of its two
// times. One run's time swings with the runner and with the files that run beside it: in 10 CI runs one Windows file
// took 2.6 to 24.3 s. A slow file is slow in both runs. `rerun` gives the time of the second run, or null when that
// run failed (the test step reports the failure): then the first time counts.
export function confirmOver(over: readonly Over[], rerun: (file: string) => number | null): Over[] {
  return over.map(o => { const s = rerun(o.file); return s === null ? o : { ...o, s: Math.min(o.s, s) }; }).filter(o => o.s > o.cap);
}

// Windows claim pools run with all admitted runner slots and direct mingw64 git during test-shards.ts; give
// alone-reruns the same env so confirmOver does not halve concurrency to floor(cpus/2) and false-fail on noisy runners.
export function rerunAloneEnv(
  file: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  slots?: number,
  gitLauncher: string | null = platform === 'win32' && process.arch === 'x64' ? Bun.which('git') : null,
  installed?: (path: string) => boolean,
): NodeJS.ProcessEnv {
  let env = platform === 'win32' && gitLauncher ? windowsDirectGitEnv(baseEnv, gitLauncher, installed) : baseEnv;
  if (platform === 'win32' && windowsPoolPart([file]) && !env.FLEET_CLAIM_SLOTS) {
    const admitted = slots ?? shardCount(12, freeGB(), floorGB(resolve(import.meta.dir, '..')), cpuCapacity());
    env = { ...env, FLEET_CLAIM_SLOTS: String(admitted) };
  }
  return env;
}

// One `bun test` process for the file alone: its whole wall time, as tools/test-times.ts counts a Windows file.
function rerunAlone(file: string): number | null {
  const t0 = performance.now();
  const runtime = process.env.WINDOWS_HEADLESS_TESTS === 'true' ? ['--no-install'] : [];
  const r = Bun.spawnSync(['bun', ...runtime, 'test', '--timeout', '20000', `./${file}`], {
    cwd: resolve(import.meta.dir, '..'),
    env: rerunAloneEnv(file),
    stdout: 'ignore',
    stderr: 'ignore',
    windowsHide: true,
  });
  return r.exitCode === 0 ? (performance.now() - t0) / 1000 : null;
}

// New caps from measured times per OS: ceil(MARGIN x time), never above the old cap (DEFAULT_S for a file with no
// entry, so a file that got slow is never given one), and no entry for a file that fits in DEFAULT_S.
export function lowerCaps(old: Budget, measured: Readonly<Record<Os, Readonly<Record<string, number>>>>): Budget {
  const out: Budget = {};
  const files = new Set([...Object.keys(old), ...Object.values(measured).flatMap(m => Object.keys(m))]);
  for (const file of [...files].sort()) {
    for (const os of ['linux', 'windows'] as const) {
      const prev = capOf(old, file, os);
      const s = CACHE_BOUND.has(file) ? undefined : measured[os][file];
      const cap = s === undefined ? prev : Math.min(prev, Math.ceil(s * MARGIN));
      if (cap > DEFAULT_S) (out[file] ??= {})[os] = cap;
    }
  }
  return out;
}

export const readBudget = (path = BUDGET_FILE): Budget => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};

export function formatOver(over: readonly Over[], os: Os): string {
  if (!over.length) return `test-budget: every file is inside its ${os} budget`;
  return [`test-budget: ${over.length} file(s) ran longer than the ${os} budget (tools/test-budget.json, default ${DEFAULT_S} s) in the part and alone.`,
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
  const first = overBudget(times, os, readBudget()), second = new Map<string, number | null>();
  const over = confirmOver(first, file => { const s = rerunAlone(file); second.set(file, s); return s; });
  for (const o of first) console.log(`test-budget: ${o.file}: ${o.s.toFixed(1)} s in the part, ${second.get(o.file)?.toFixed(1) ?? 'failed'} s alone, cap ${o.cap} s`);
  console.log(formatOver(over, os));
  process.exit(over.length ? 1 : 0);
}
