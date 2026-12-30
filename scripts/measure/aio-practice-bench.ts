// AIO practice-server benchmark & optimization harness.
// Starts the native 150 ms / 25x practice stack in-process, runs each AIO dispatcher route
// through proveInProcess (START-matched preset + RESULT ok + outcome tail), compares wall time
// against the equivalent direct worker, and verifies save outcomes (XP / items / quest flags).
//
// Usage (from repo root):
//   bun scripts/measure/aio-practice-bench.ts
// Cases come from aio-bench-cases.ts, one per AIO catalog route. AIO_BENCH_COVERAGE lists the routes with no case.
// Prints AIO_BENCH_RESULT JSON lines per case + AIO_BENCH_SUMMARY, and writes the rows to BENCH_OUT. Exit 0 iff every case passes.
// A pattern that no case matches starts nothing and ends with exit code 2.
// Env: BENCH_RUNS (per-case runs, default 1), BENCH_TIMEOUT_MS (per-run timeout, default 600000),
// BENCH_ONLY (regex on the case key), BENCH_CONCURRENCY (cases at once, default 1; above 1 the cases share NPCs
// and rocks, so use it to find which cases pass, not to compare ticks), BENCH_COVERAGE_ONLY (print coverage and stop).
//
// Only openBot (in-process) routes run here: proveInProcess runs workers via
// realInProcessDeps with cwd = repo root (see prove.ts REPO_ROOT), which is the
// cwd the swarm supervisor and chain.ts use. Lite-runner scripts (runScript,
// e.g. wc-loop.ts) need the lite harness (prove(), cwd vendor/rs-sdk for
// join(cwd, 'bots', ...) in vendor runner.ts) and are deliberately excluded.
// Woodcut-supply and similar library-only workers (no import.meta.main) are
// benched via aio-skiller bank-job JSON profiles, which is their supported
// process boundary (direct in-process runBankJob).
//
// Shop cases are excluded: Hickton's shop stock is shared engine state across
// sequential bench cases, so a direct-vs-AIO comparison is confounded by
// restock waits (idle 38-66% in both workers). Quest and bank-trip cases use
// per-account bank/pack/equipment and are comparable on a shared stack.
// Boss/pvp/market/logistics readiness is benched offline (planner timing)
// because their live setups (kits, duel targets, GE intents, coop accounts)
// need multi-account fixtures the single-account bench cannot stage.
//
// localhost quirk: in this Windows sandbox `localhost` resolves to ::1 first
// while the practice engine listens on IPv4 only, so fetch('http://localhost:8888/crc')
// resets. Bench bots are therefore pinned to 127.0.0.1 after createBot.
import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';
import {readFileSync, writeFileSync, rmSync, mkdirSync, existsSync, watch} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join, resolve} from 'node:path';
import {Refusal} from '../../packages/core/src/known-name';
import {FREE_FLOOR_GB} from '../../packages/core/src/memory';
import {simBenchDir} from '../../packages/core/src/practice-paths';
import {killTree} from '../../packages/core/src/proc';
import {fleet, freeGB, unitsThatFit} from '../../packages/core/src/heavy-admission';
import {BENCH_CASE_GB, FLEET_STOP_EXIT, LIVE_MAX_ENGINES, START_REFUSED_EXIT, admitStart, fleetStop, liveBotProcs, readFleetFacts} from './bench-start-check';
import {BUDGET_EXIT, BUDGET_MIN, budgetRefusal, estimateRun, parseAckStats, parseSimStat, readElapsed, readSince, recordElapsed} from './bench-budget';
import {benchHarnessHash, computeCaseHashWith, resolveCaseEntries, runBenchCase} from './bench-exec';
import type { BenchCase } from './aio-bench-cases';
import { needsSavePort } from './bench-case-types';

export { benchHarnessHash, resolveCaseEntries };

const require = createRequire(import.meta.url);
const lazy = <T>(id: string): T => require(id) as T;
const getBenchCasesMod = () => lazy<typeof import('./aio-bench-cases')>('./aio-bench-cases');
const getPresetsMod = () => lazy<typeof import('../../packages/practice/src/presets')>('../../packages/practice/src/presets');
const getAioMod = () => lazy<typeof import('../aio')>('../aio');

const root = resolve(import.meta.dir, '..', '..');

// Ends the program for a command line that names nothing to run.
function refuse(e: unknown): never {
  if (!(e instanceof Refusal)) throw e;
  console.error(`bench: ${e.message}`);
  process.exit(2);
}

// The cases that the command line and the environment name.
function chosenCases(): BenchCase[] {
  const { allBenchCases, selectCases } = getBenchCasesMod();
  try {
    return selectCases(allBenchCases(), { pattern: process.env.BENCH_ONLY, smoke: process.env.BENCH_SMOKE === '1', all: process.env.BENCH_ALL === '1' });
  } catch (e) { return refuse(e); }
}

// Multi-seed children keep separate evidence even when only one engine fits.
export function seedArtifacts(seed: number, job: number, jobs: number, env: Record<string, string | undefined>): {out: string; stdout: string; env: Record<string, string | undefined>} {
  const out = join(env.BENCH_SEED_OUT ?? '.practice/sim/aio-bench', `seed-${seed}.json`);
  return {out, stdout: join(dirname(out), `seed-${seed}.log`), env: {
    ...env, BENCH_OUT: out,
    BENCH_OUTPUT_DIR: env.BENCH_OUTPUT_DIR ? join(env.BENCH_OUTPUT_DIR, `seed-${seed}`) : `.practice/sim/aio-bench/output-seed-${seed}`,
    BENCH_PROFILE_DIR: join(env.BENCH_PROFILE_DIR ?? join(dirname(out), 'profile'), `seed-${seed}`),
    ...(env.BENCH_TRACE ? {BENCH_TRACE: join(env.BENCH_TRACE, `seed-${seed}`)} : {}),
    ...(jobs > 1 ? {BENCH_SLOT_BASE: String(job * 8), BENCH_PARALLEL: '1'} : {}),
  }};
}

// Command line: `bun run bench [pattern] [--smoke] [--all] [--seed n] [--parallel n] [--set KEY=value]... [--save-baseline]
// [--no-keep] [--wall-clock] [--wait minutes] [--force]`. A pattern is a regular expression on the case key ("cook", "^quester:quest:").
// `bun run bench --list [word ...]` prints one line for each case that holds the words, and starts no engine.
// The defaults give comparable numbers with nothing to remember: the lockstep engine, a fresh engine per case, seed 7,
// kept results, and one engine per 1.5 GiB of free memory above the 4 GiB reserve (at most 6).
// --set changes one environment setting for the workers (an A/B run); the table at the end shows each case against
// the stored baseline. --wall-clock runs the 150 ms engine with one shared world instead.
// Before its first engine the run does the start check (bench-start-check.ts): it stops with one line and exit code 2
// beside another heavy job, on a used engine port, or with too little free memory. --wait <minutes> waits for a safe
// start for that long at most, and --force skips the check. Beside a live fleet the memory rule holds with --force
// too, a run has 4 engines at most, and a run that would take the fleet's memory stops itself (exit code 4).
// Time budget (scripts/measure/bench-budget.ts): a run is at most --budget <minutes> (default 10). The run estimates
// its wall time from the last time of each case, refuses a selection over the budget before its first engine (exit
// code 3, with the heaviest cases), and starts no case after the deadline. --over-budget runs it anyway. --seeds gives
// each seed an equal share. --profile runs one engine with no kept results and prints AIO_BENCH_PROFILE for each case: engine start,
// startup and game wait of the engine, ticks the client held, ticks capped at SIM_BUSY_MS, and client time.
const SET_KEYS: string[] = [];
if (import.meta.main) {
  const argv = process.argv.slice(2), env = process.env;
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
  for (let set = value('--set'); set !== undefined; set = value('--set')) {
    const at = set.indexOf('=');
    if (at < 1) throw new Error(`--set needs KEY=value, got ${set}`);
    env[set.slice(0, at)] = set.slice(at + 1);
    SET_KEYS.push(set.slice(0, at));
  }
  // The start check reads these in each run, and a run that --watch or --seeds starts gets them with the environment.
  if (argv.includes('--wait')) {
    const wait = value('--wait');
    if (!(Number(wait) >= 0)) throw new Error(`--wait needs minutes, got ${wait}`);
    env.BENCH_WAIT_MIN = wait;
  }
  if (has('--force')) env.BENCH_FORCE = '1';
  if (argv.includes('--budget')) {
    const budget = value('--budget');
    if (!(Number(budget) > 0)) throw new Error(`--budget needs minutes, got ${budget}`);
    env.BENCH_BUDGET_MIN = budget;
  }
  if (has('--over-budget')) env.BENCH_OVER_BUDGET = '1';
  const parallel = value('--parallel');
  // A kept result runs nothing, so a profile reads no kept result.
  if (has('--profile')) { env.BENCH_PROFILE = '1'; env.BENCH_PARALLEL = parallel ?? '1'; env.BENCH_CACHE = '0'; }
  // --watch runs the selection, then runs it again each time a file under scripts/ or packages/ changes.
  if (has('--watch')) {
    const run = () => Bun.spawnSync(['bun', import.meta.path, ...process.argv.slice(2).filter(a => a !== '--watch')], { cwd: root, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
    for (;;) {
      run();
      console.log('\nwatching scripts/ and packages/ for a change (Ctrl+C ends)');
      await new Promise<void>(done => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const watchers = ['scripts', 'packages'].map(dir => watch(resolve(root, dir), { recursive: true }, (_event, file) => {
          if (!file || !/\.(ts|json)$/.test(String(file)) || /node_modules/.test(String(file))) return;
          clearTimeout(timer);
          timer = setTimeout(() => { for (const w of watchers) w.close(); done(); }, 400);
        }));
      });
    }
  }
  // --seeds 7,8,9 runs the same selection once for each seed and prints one row per case: how many seeds pass and the
  // tick count at each. A case that passes at some seeds and fails at others depends on a random roll it cannot recover from.
  // Each child gets every --set again: the setting is part of the key of a kept result, so a child with no --set
  // would print the kept result of the run without the setting.
  // --seed-jobs n runs n seeds at once, each child on its own slots (BENCH_SLOT_BASE), ports and output folder
  // (.practice/aio-bench/output-seed-<n>), one engine each. A lockstep run waits on its bots, not on the CPU (a gang
  // case leaves 4 cores over 90% idle), so the seeds of one selection end in about the time of one.
  // BENCH_SEED_OUT=<dir> keeps the row file of each seed there as seed-<n>.json (default .practice/aio-bench).
  const seeds = value('--seeds'), seedJobs = Math.max(1, Number(value('--seed-jobs') ?? 1)), seedArgs = [...argv];
  const seed = value('--seed'), listOnly = has('--list');
  if (has('--smoke')) env.BENCH_SMOKE = '1';
  if (has('--all')) env.BENCH_ALL = '1';
  if (has('--save-baseline')) env.BENCH_SAVE_BASELINE = '1';
  if (has('--no-keep')) env.BENCH_CACHE = '0';
  if (has('--warm-reuse')) env.BENCH_WARM_REUSE = '1';
  if (env.RANGED_PROGRESSION_ENTRY) env.BENCH_CACHE = '0';
  if (has('--coverage')) env.BENCH_COVERAGE_ONLY = '1';
  const wallClock = has('--wall-clock') || env.BENCH_LOCKSTEP === '0';
  if (argv.length > 1 && !listOnly || argv.some(a => a.startsWith('--'))) refuse(new Refusal(`unknown arguments: ${argv.join(' ')}`));
  if (listOnly) {
    const { allBenchCases, caseLines } = getBenchCasesMod();
    try { console.log(caseLines(allBenchCases(), argv, env.BENCH_SMOKE === '1').join('\n')); } catch (e) { refuse(e); }
    process.exit(0);
  }
  if (argv[0]) env.BENCH_ONLY = argv[0];
  if (seeds) {
    chosenCases();
    const list = seeds.split(',').map(Number);
    if (!list.length || list.some(n => !Number.isSafeInteger(n))) throw new Error(`--seeds needs integers, got ${seeds}`);
    const table = new Map<string, string[]>();
    // Each round of seeds at once gets an equal share of the budget.
    env.BENCH_BUDGET_MIN = String(Number(env.BENCH_BUDGET_MIN ?? BUDGET_MIN) / Math.ceil(list.length / seedJobs));
    const seedEnv = env.BENCH_OUT && !env.BENCH_SEED_OUT ? { ...env, BENCH_SEED_OUT: dirname(env.BENCH_OUT) } : env;
    const outOf = (one: number) => seedArtifacts(one, 0, seedJobs, seedEnv).out;
    let overBudget = false;
    const runSeed = async (one: number, job: number) => {
      const artifacts = seedArtifacts(one, job, seedJobs, seedEnv);
      mkdirSync(dirname(resolve(root, artifacts.out)), { recursive: true });
      const childArgs = [...seedArgs, '--seed', String(one), ...(parallel && seedJobs === 1 ? ['--parallel', parallel] : []), ...SET_KEYS.flatMap(k => ['--set', `${k}=${artifacts.env[k]}`])];
      const child = Bun.spawn(['bun', import.meta.path, ...childArgs], { cwd: root, env: artifacts.env, stdout: Bun.file(resolve(root, artifacts.stdout)), stderr: 'inherit', windowsHide: true });
      const code = await child.exited;
      if (code === BUDGET_EXIT) { overBudget = true; return; }
      if (code !== 0 && code !== 1) throw new Error(`seed ${one}: bench exited with code ${code}`);
    };
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(seedJobs, list.length) }, async (_, job) => { while (next < list.length && !overBudget) await runSeed(list[next++]!, job); }));
    if (overBudget) process.exit(BUDGET_EXIT);
    let coverage: unknown;
    const allRows: Record<string, unknown>[] = [];
    for (const one of list) {
      const seedData = JSON.parse(readFileSync(resolve(root, outOf(one)), 'utf8')) as { coverage?: unknown; rows: ({ case: string; ok: boolean; ledgerTicks: number[] } & Record<string, unknown>)[] };
      coverage ??= seedData.coverage;
      for (const r of seedData.rows) {
        table.set(r.case, [...(table.get(r.case) ?? []), r.ok ? String(r.ledgerTicks.at(-1) ?? '?') : 'FAIL']);
        allRows.push({ ...r, seed: one });
        // The table shows only FAIL; the reason goes to stdout so a hosted job log names it without the artifact.
        if (!r.ok) console.log(`AIO_BENCH_FAIL ${JSON.stringify({ seed: one, case: r.case, result: r.result })}`);
      }
      if (env.BENCH_PROFILE === '1') {
        const logFile = resolve(root, seedArtifacts(one, 0, seedJobs, seedEnv).stdout);
        if (existsSync(logFile)) {
          for (const m of readFileSync(logFile, 'utf8').matchAll(/^AIO_BENCH_PROFILE (\{.*\})$/gm)) {
            try { console.log(`AIO_BENCH_PROFILE ${JSON.stringify({ ...JSON.parse(m[1]!), seed: one })}`); } catch { /* cut line */ }
          }
        }
      }
    }
    if (env.BENCH_OUT) {
      mkdirSync(dirname(resolve(root, env.BENCH_OUT)), { recursive: true });
      writeFileSync(resolve(root, env.BENCH_OUT), JSON.stringify({ coverage, concurrency: seedJobs, runs: 1, seeds: list, rows: allRows }, null, 2));
    }
    const rows = [...table].sort(([a], [b]) => a.localeCompare(b)).map(([key, cells]) => [key, `${cells.filter(c => c !== 'FAIL').length}/${list.length}`, ...cells]);
    const head = ['case', 'pass', ...list.map(n => `seed ${n}`)];
    const width = head.map((h, i) => Math.max(h.length, ...rows.map(r => (r[i] ?? '').length)));
    const line = (cells: string[]) => cells.map((c, i) => (i === 0 ? c.padEnd(width[i]!) : c.padStart(width[i]!))).join('  ');
    console.log([line(head), line(width.map(w => '-'.repeat(w))), ...rows.map(line)].join('\n'));
    const weak = rows.filter(r => r[1] !== `${list.length}/${list.length}`).map(r => `${r[0]} ${r[1]}`);
    console.log(weak.length ? `\nnot passing at every seed: ${weak.join(', ')}` : `\nevery case passes at every seed`);
    process.exit(weak.length ? 1 : 0);
  }
  if (wallClock) { env.BENCH_LOCKSTEP = '0'; env.BENCH_FRESH ??= '0'; }
  else {
    env.BENCH_LOCKSTEP = '1';
    env.BENCH_FRESH ??= '1';
    env.BENCH_SEED = seed ?? env.BENCH_SEED ?? '7';
    // Beside a live fleet: LIVE_MAX_ENGINES at most, above the floor and the swarm's reserve for its bot starts.
    const live = fleet(root);
    if (env.BENCH_FRESH === '1') env.BENCH_PARALLEL = parallel ?? env.BENCH_PARALLEL ?? String(unitsThatFit(live ? LIVE_MAX_ENGINES : 6, BENCH_CASE_GB, freeGB(), FREE_FLOOR_GB + (live?.reserveGB ?? 0)));
  }
}

const RUNS = Number(process.env.BENCH_RUNS ?? 1);
const TIMEOUT = Number(process.env.BENCH_TIMEOUT_MS ?? 600_000);
const CONCURRENCY = Math.max(1, Number(process.env.BENCH_CONCURRENCY ?? 1));
const OUT = process.env.BENCH_OUT ?? '.practice/sim/aio-bench/last.json';
// BENCH_LOCKSTEP=1 runs the lockstep engine; BENCH_SEED (default 1) seeds its random rolls from each bench login.
const LOCKSTEP = process.env.BENCH_LOCKSTEP === '1';
const SEED = Number(process.env.BENCH_SEED ?? 1);
// BENCH_FRESH=1 starts a new engine for each case, so one case cannot change the world the next case meets.
// BENCH_TRACE=<dir> writes two lockstep engine files for each case there (needs BENCH_FRESH=1): <case>.trace, the
// per-tick world hash, and <case>.actions, what the engine did with each message from a bot.
const FRESH = process.env.BENCH_FRESH === '1';
// BENCH_PARALLEL=<n> (with BENCH_FRESH=1) runs n cases at once, each on its own engine and ports. One case uses
// about 1.5 GB; the cases share no world, so their ticks stay the same as in a serial run.
const PARALLEL = Math.max(1, Number(process.env.BENCH_PARALLEL ?? 1));
const SLOT_PORT = Number(process.env.BENCH_PORT_BASE ?? 21000);
// BENCH_SLOT_BASE moves the slots of this process, so a second bench process beside the first takes its own ports,
// engine instance and market database (`--seeds ... --seed-jobs n` sets it for each child).
const SLOT_BASE = Math.max(0, Number(process.env.BENCH_SLOT_BASE ?? 0));
// BENCH_OUTPUT_DIR: the folder of the whole output of each case (one folder for each child of `--seed-jobs`).
const OUTPUT_DIR = process.env.BENCH_OUTPUT_DIR ?? '.practice/sim/aio-bench/output';
// BENCH_PACKET_COUNTS=1 plus --profile records each main and companion opcode stream beside .ack. Use fresh
// --trace --no-cache route segments. Socket returns are batches, never proof of engine acceptance.
const TRACE_DIR = process.env.BENCH_TRACE;

// Kept results: a lockstep case on a fresh engine with one seed gives the same row each time, so the row is stored
// under a hash of the seed, the fixtures, engine rules, job files, acceptance rules, Q_* environment, the SDK,
// and the relative import closures of the bench and worker. The bench closure includes helpers and captured
// constants used by pass predicates; a function's text alone does not describe its closure. A data file a worker
// reads at run time (knowledge/, vendor content) is not in the hash: use BENCH_CACHE=0 after such a change.
// A chain segment (scripts/measure/route-chain.ts) starts from a save file and keeps its end save: the chain caches
// its own segments, and a cached bench result would keep no end save.
const START_SAVE = process.env.BENCH_START_SAVE || undefined;
const END_SAVE = process.env.BENCH_END_SAVE || undefined;
const CACHE = FRESH && LOCKSTEP && process.env.BENCH_CACHE !== '0' && !START_SAVE && !END_SAVE;
const CACHE_DIR = '.practice/sim/aio-bench/cache';
const WARM_REUSE = FRESH && LOCKSTEP && process.env.BENCH_WARM_REUSE !== '0';

// The start check and the run both ask for the hash of a case, so one run computes it once.
const caseHashes = new Map<string, string>();
function caseHash(c: BenchCase): string {
  let hash = caseHashes.get(c.key);
  if (!hash) caseHashes.set(c.key, hash = computeCaseHash(c));
  return hash;
}
export function computeCaseHash(c: BenchCase, envOverride?: Readonly<Record<string, string | undefined>>, opts: { closure?: boolean } = {}): string {
  const { PRESETS } = getPresetsMod();
  const { BENCH_JOB_FILES } = getBenchCasesMod();
  return computeCaseHashWith(c, {
    seed: SEED,
    runs: RUNS,
    timeout: TIMEOUT,
    setKeys: SET_KEYS,
    presets: PRESETS,
    sharedJobFiles: BENCH_JOB_FILES,
    env: envOverride,
  }, opts);
}

function benchPlanners() {
  const {
    discoverBankedProduction,
    planProgressiveSkiller,
    planAutoFighterBand,
    assessBossReadiness,
    pvpCombatBracket,
    assessTribridReadiness,
    assessQuestReadiness,
    prioritizeQuestsForAccount,
    planGeRestockOrders,
    planFleetDistribution,
  } = getAioMod();
  const rows: unknown[] = [];
  const time = (label: string, fn: () => unknown) => {
    const t0 = performance.now();
    const out = fn();
    const ms = performance.now() - t0;
    rows.push({ label, ms: Number(ms.toFixed(2)), ok: true });
    return out;
  };

  const bank = { 383: 100, 2357: 10, 1607: 10, 1592: 1, 436: 15, 438: 15, 1593: 20, 1609: 20 };
  time('discoverBankedProduction', () => discoverBankedProduction({ Cooking: 80, Crafting: 50, Fletching: 60, Smithing: 40 }, bank, { reserve: 5 }));
  for (const skill of ['firemaking', 'woodcutting', 'fishing', 'cooking', 'agility', 'thieving', 'prayer', 'runecraft']) {
    time(`planProgressiveSkiller:${skill}`, () => planProgressiveSkiller(skill, 1, 99));
  }
  time('planAutoFighterBand:chicken', () => planAutoFighterBand({ Attack: 1, Strength: 1, Defence: 1, Hitpoints: 10 }));
  time('planAutoFighterBand:cow', () => planAutoFighterBand({ Attack: 20, Strength: 20, Defence: 20, Hitpoints: 25 }));
  time('planAutoFighterBand:giant', () => planAutoFighterBand({ Attack: 40, Strength: 40, Defence: 40, Hitpoints: 42 }));
  time('assessBossReadiness:kbd', () => assessBossReadiness('kbd', { skills: { Attack: 99, Defence: 40 }, ownedItems: { 1333: 1 } }));
  time('assessBossReadiness:trawler', () => assessBossReadiness('trawler', { skills: { Fishing: 20 }, ownedItems: { 954: 1, 1941: 30, 583: 1 } }));
  time('pvpCombatBracket:126@20', () => pvpCombatBracket({ Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Ranged: 99, Magic: 99 }, 20));
  time('assessTribridReadiness:empty', () => assessTribridReadiness({}));
  time('assessQuestReadiness:cook', () => assessQuestReadiness('cook', { 1944: 1, 1927: 1, 1933: 1 }));
  time('prioritizeQuestsForAccount:73quests', () => prioritizeQuestsForAccount({ 1944: 1, 1927: 1, 1933: 1 }, new Set()));
  time('planGeRestockOrders', () => planGeRestockOrders({
    actor: 'OreElse', server: LIVE_SERVER, goalPrefix: 'pvp-restock',
    shortfalls: { 385: { quantity: 20, limitPrice: 1200 }, 1333: { quantity: 1, limitPrice: 30000 } },
    coinsAvailable: 30000, coinReserve: 1000,
  }));
  time('planFleetDistribution', () => planFleetDistribution(
    [{ account: 'Moneyshot', held: 100000, reserve: 10000 }],
    [{ account: 'OreElse', held: 5000, target: 45000 }, { account: 'Shaftmaker', held: 0, target: 60000 }],
  ));
  console.log(`AIO_BENCH_PLANNERS ${JSON.stringify({ rows })}`);
  return rows;
}

// The stored baseline: the tick count of each case at one seed, written by --save-baseline. A run prints each case
// beside it, so a change shows as a tick difference with no file to compare by hand.
const baselineFile = () => join(simBenchDir(root), `baseline-seed${SEED}.json`);
type Row = { case: string; ok: boolean; ledgerTicks: number[]; rivalTicks: number | null; output?: number | null; xp?: number | null; result: string | null };
function report(rows: Row[]) {
  const baseline: Record<string, { ok: boolean; ticks: number | null; output?: number | null; xp?: number | null }> = existsSync(baselineFile()) ? JSON.parse(readFileSync(baselineFile(), 'utf8')) : {};
  const ticks = (r: Row) => r.ledgerTicks.at(-1) ?? null;
  const lines = [...rows].sort((a, b) => a.case.localeCompare(b.case)).map(r => {
    const now = ticks(r), base = baseline[r.case];
    const delta = !r.ok ? 'FAIL' : !base ? 'new' : !base.ok ? 'was failing' : now === null || base.ticks === null ? '' : now === base.ticks ? '=' : `${now < base.ticks ? '' : '+'}${now - base.ticks} (${(((now - base.ticks) / base.ticks) * 100).toFixed(1)}%)`;
    // Amount for each 1,000 ticks, and its change against the baseline: the speed of a case that ends at its cap.
    const per = (amount: number | null | undefined, t: number | null | undefined) => (amount != null && t ? (amount * 1000) / t : null);
    const rate = per(r.output, now), baseRate = per(base?.output, base?.ticks);
    const rateCell = rate === null ? '-' : `${rate.toFixed(1)}${baseRate ? ` (${rate >= baseRate ? '+' : ''}${(((rate - baseRate) / baseRate) * 100).toFixed(1)}%)` : ''}`;
    // XP over all skills for each 1,000 ticks: one speed number for every case, with no pattern for each case.
    const xpRate = per(r.xp || null, now), baseXpRate = per(base?.xp || null, base?.ticks);
    const xpCell = xpRate === null ? '-' : `${Math.round(xpRate)}${baseXpRate ? ` (${xpRate >= baseXpRate ? '+' : ''}${(((xpRate - baseXpRate) / baseXpRate) * 100).toFixed(1)}%)` : ''}`;
    return [r.case, r.ok ? 'pass' : 'FAIL', now ?? '-', base?.ticks ?? '-', delta, rateCell, xpCell, r.rivalTicks ?? '-'].map(String);
  });
  const head = ['case', 'result', 'ticks', 'baseline', 'change', 'per 1k ticks', 'xp per 1k', 'rival'];
  const width = head.map((h, i) => Math.max(h.length, ...lines.map(l => l[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === 0 ? c.padEnd(width[i]!) : c.padStart(width[i]!))).join('  ');
  console.log(['', line(head), line(width.map(w => '-'.repeat(w))), ...lines.map(line)].join('\n'));
  const both = rows.filter(r => r.ok && baseline[r.case]?.ok && ticks(r) !== null && baseline[r.case]!.ticks !== null);
  if (both.length) {
    const now = both.reduce((n, r) => n + ticks(r)!, 0), base = both.reduce((n, r) => n + baseline[r.case]!.ticks!, 0);
    console.log(`\n${both.length} cases pass in both: ${now} ticks against baseline ${base} (${now <= base ? '' : '+'}${now - base}, ${(((now - base) / base) * 100).toFixed(2)}%)${SET_KEYS.length ? ` with ${SET_KEYS.map(k => `${k}=${process.env[k]}`).join(' ')}` : ''}`);
  }
  const broke = rows.filter(r => !r.ok && baseline[r.case]?.ok).map(r => r.case);
  if (broke.length) console.log(`BROKEN against baseline: ${broke.join(', ')}`);
  if (process.env.BENCH_SAVE_BASELINE === '1') {
    for (const r of rows) baseline[r.case] = { ok: r.ok, ticks: ticks(r), ...(r.output != null ? { output: r.output } : {}), ...(r.xp != null ? { xp: r.xp } : {}) };
    mkdirSync(dirname(baselineFile()), { recursive: true });
    writeFileSync(baselineFile(), JSON.stringify(Object.fromEntries(Object.entries(baseline).sort()), null, 1));
    console.log(`baseline saved: ${rows.length} cases in ${baselineFile()}`);
  }
}

// Where the wall time of a case went, per runBenchCase invocation for AIO_BENCH_TIMING.
async function runCase(
  c: BenchCase,
  bot: string,
  enginePort = 8888,
  ackFile?: string,
  tracker?: ReturnType<typeof import('./bench-stop').runTracker>,
  rivalTicks?: (key: string) => number | undefined,
) {
  const { PRESETS } = getPresetsMod();
  return runBenchCase(c, bot, { enginePort, ackFile, tracker, rivalTicks, runs: RUNS, timeout: TIMEOUT, outputDir: OUTPUT_DIR, presets: PRESETS, startSave: START_SAVE, endSave: END_SAVE });
}

async function main() {
  const [
    { startStack, stopStack, simStatFile, eventFile },
    { runTracker },
    { benchCoverage, rivalTicks, BENCH_JOB_FILES },
    { watchEvents },
  ] = await Promise.all([
    import('../../packages/practice/src/stack'),
    import('./bench-stop'),
    import('./aio-bench-cases'),
    import('../../packages/practice/src/world-events'),
  ]);
  const tracker = runTracker(proc => { void killTree(proc.pid); });
  const prevRandom = process.env.RANDOM_EVENTS, prevLoot = process.env.LOOT_WATCH, prevDeath = process.env.DEATH_RECOVERY, prevGuard = process.env.VALUE_GUARD, prevFlee = process.env.FLEE_GUARD;
  process.env.RANDOM_EVENTS = '0';
  // A ground-item pickup, a run back after a death, a refused drop or a flight would move a case's ticks: off unless the
  // run sets LOOT_WATCH=1, DEATH_RECOVERY=1, VALUE_GUARD=1 or FLEE_GUARD=1 (packages/core/src/loot.ts,
  // packages/core/src/death-recovery.ts).
  process.env.LOOT_WATCH = prevLoot === '1' ? '1' : '0';
  process.env.DEATH_RECOVERY = prevDeath === '1' ? '1' : '0';
  process.env.VALUE_GUARD = prevGuard === '1' ? '1' : '0';
  process.env.FLEE_GUARD = prevFlee === '1' ? '1' : '0';
  process.env.DEMO_OK = '';

  // BENCH_SMOKE=1 runs the short smoke set. BENCH_ALL=1 also runs the cases marked `known` (they cannot pass today).
  const cases = process.env.BENCH_COVERAGE_ONLY ? [] : chosenCases();
  const coverage = benchCoverage();
  console.log(`AIO_BENCH_COVERAGE ${JSON.stringify(coverage)}`);
  if (process.env.BENCH_COVERAGE_ONLY) return;

  mkdirSync(dirname(OUT), { recursive: true });
  for (const [path, job] of Object.entries(BENCH_JOB_FILES)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(job, null, 2));
  }
  if (process.env.BENCH_SKIP_PLANNERS !== '1') benchPlanners();

  if ((START_SAVE || END_SAVE) && (cases.length !== 1 || RUNS !== 1)) throw new Error(`BENCH_START_SAVE/BENCH_END_SAVE need exactly one case and one run; the pattern matched ${cases.length}`);
  console.log(`AIO_BENCH start cases=${cases.length} runs=${RUNS} concurrency=${CONCURRENCY} timeoutMs=${TIMEOUT} ${LOCKSTEP ? `lockstep seed=${SEED}` : 'tickMs=150'} xpRate=25`);
  if (LOCKSTEP) process.env.SIM_LOCKSTEP = '1'; // bench bots inherit it and acknowledge each tick
  // A fresh-engine slot owns ports SLOT_PORT+10k .. +3 (and +4 when warm-reuse preload is enabled) and its own market database.
  const slotPort = (slot: number) => SLOT_PORT + slot * 10, instanceOf = (slot: number) => `aiobench-${slot}`;
  const saveEndpointPath = resolve(root, 'packages/practice/src/save-endpoint.ts');
  const start = (label?: string, slot?: number, caseEnv: Record<string, string> = {}, warmSavePort?: number) => startStack({ tickMs: Number(process.env.BENCH_TICK_MS ?? 150), xpRate: 25, readyTimeoutMs: 120_000,
    ...(slot === undefined ? {} : { instance: instanceOf(slot), gateway: false as const, portWaitMs: 10_000, ports: { engine: slotPort(slot), gateway: slotPort(slot) + 1 },
      engineEnv: { WEB_MANAGEMENT_PORT: String(slotPort(slot) + 2), NODE_PORT: String(slotPort(slot) + 3), GE_DATABASE: join(simBenchDir(root), 'market', `market-aiobench-${slot}.sqlite`), ...caseEnv },
      ...(warmSavePort !== undefined ? { enginePreload: { module: saveEndpointPath, env: { PRACTICE_SAVE_PORT: String(warmSavePort) } } } : {}) }),
    // ackMs: the engine waits this long for a bot that holds its tick. A route search holds it up to SIM_ROUTE_MS (180 s).
    ...(LOCKSTEP ? { lockstep: { seed: SEED, anchor: '^aiob', ackMs: 190_000, ...(TRACE_DIR && label ? { traceFile: resolve(TRACE_DIR, `${label.replace(/[^a-z0-9-]/gi, '_')}.trace`), actionFile: resolve(TRACE_DIR, `${label.replace(/[^a-z0-9-]/gi, '_')}.actions`) } : {}) } } : {}) });
  if (TRACE_DIR) mkdirSync(TRACE_DIR, { recursive: true });
  if (FRESH && CONCURRENCY !== 1) throw new Error('BENCH_FRESH=1 uses BENCH_PARALLEL, not BENCH_CONCURRENCY');
  if (!FRESH && PARALLEL !== 1) throw new Error('BENCH_PARALLEL needs BENCH_FRESH=1');
  // The start check (bench-start-check.ts), before the first engine. A case with a kept result starts no engine, so
  // a run of kept results only has no check. The shared stack of a --wall-clock run checks its own two ports at its start.
  const toRun = cases.filter(c => !(CACHE && existsSync(join(CACHE_DIR, `${caseHash(c)}.json`)))).length;
  const engines = FRESH ? Math.min(PARALLEL, toRun) : Math.min(1, toRun);
  // The live bot supervisors of the start check: the watch below keeps the fleet's floor for them when the swarm state is stale.
  let liveBots = 0;
  if (engines > 0) {
    // --force skips the check for another job and for the ports. The memory rule beside a live fleet stays.
    const refusal = await admitStart({ root, engines, ports: FRESH ? Array.from({ length: engines }, (_, slot) => slotPort(SLOT_BASE + slot)) : [] }, Number(process.env.BENCH_WAIT_MIN ?? 0) * 60_000, { memoryOnly: process.env.BENCH_FORCE === '1', seen: facts => { liveBots = liveBotProcs(facts.procs); } });
    if (refusal) { console.error(refusal); process.exit(START_REFUSED_EXIT); }
  }
  // The time budget: refuse a selection over it before the first engine, and start no case after the deadline.
  const budgetMin = Number(process.env.BENCH_BUDGET_MIN ?? BUDGET_MIN), overBudget = process.env.BENCH_OVER_BUDGET === '1';
  const estimate = estimateRun(cases.filter(c => !(CACHE && existsSync(join(CACHE_DIR, `${caseHash(c)}.json`)))).map(c => c.key), readElapsed(), Math.max(1, engines));
  console.log(`AIO_BENCH_BUDGET ${JSON.stringify({ toRun: estimate.each.length, engines, estimateMin: +(estimate.ms / 60_000).toFixed(1), budgetMin, noRecord: estimate.unknown, over: overBudget })}`);
  const refusedBudget = budgetRefusal(estimate, budgetMin, Math.max(1, engines));
  if (refusedBudget && !overBudget) { console.error(refusedBudget); process.exit(BUDGET_EXIT); }
  const deadline = Date.now() + budgetMin * 60_000;
  const profile = process.env.BENCH_PROFILE === '1';
  // A fresh-engine slot's engine writes its own stat file (stack instance aiobench-<slot>); the shared stack has none.
  const statFileOf = (slot: number) => simStatFile(FRESH ? instanceOf(slot) : undefined);
  const profileDir = process.env.BENCH_PROFILE_DIR ?? join(dirname(OUT), 'profile');
  if (profile) mkdirSync(profileDir, { recursive: true });
  let stack = FRESH ? null : await start();

  const rows: Awaited<ReturnType<typeof runCase>>['row'][] = [];
  let interrupted = false;
  const onSignal = (sig: NodeJS.Signals) => {
    if (interrupted) return;
    interrupted = true;
    void (async () => {
      try { await tracker.stop(); } catch { /* ignore */ }
      try { await stack?.stop(); } catch { /* ignore */ }
      process.exit(sig === 'SIGINT' ? 130 : 143);
    })();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  // Beside a live fleet the bench reads the free memory each 5 s. Under the floor and the swarm's reserve it ends its
  // workers and engines and exits: the memory goes back to the fleet within one read.
  const watch = setInterval(() => {
    const reason = tracker.stopping ? null : fleetStop(readFleetFacts(root, liveBots));
    if (!reason) return;
    console.error(reason);
    void (async () => {
      // Workers first, then every engine: a ready one by its handle, a starting one by its instance name at once.
      await tracker.stop();
      await stack?.stop();
      try { writeFileSync(OUT, JSON.stringify({ coverage, concurrency: CONCURRENCY, runs: RUNS, rows, stopped: reason }, null, 2)); } catch { /* the log holds the rows of the cases that ended */ }
      process.exit(FLEET_STOP_EXIT);
    })();
  }, 5000);
  (watch as { unref?(): void }).unref?.();
  try {
    let next = 0;
    const worker = async (slot: number) => {
      let warm: { engine: NonNullable<Awaited<ReturnType<typeof start>>>; envKey: string; savePort: number } | null = null;
      const releaseWarm = async () => {
        if (!warm) return;
        const cur = warm.engine;
        warm = null;
        await tracker.release(cur).catch(() => {});
      };
      try {
      for (;;) {
        const i = next++;
        const c = cases[i];
        if (!c || tracker.stopping) return; // no new case, and so no new engine, after the stop for the fleet
        let own: Awaited<ReturnType<typeof start>> | null = null;
        const kept = CACHE ? join(CACHE_DIR, `${caseHash(c)}.json`) : null;
        try {
          if (kept && existsSync(kept)) {
            const row = { ...JSON.parse(readFileSync(kept, 'utf8')), kept: true };
            // A kept row gives the case a time record when it has none yet.
            if (!(c.key in readElapsed()) && row.elapsedMs > 0) recordElapsed(c.key, row.elapsedMs);
            console.log(`AIO_BENCH_RESULT ${JSON.stringify(row)}`);
            rows.push(row);
          } else if (!overBudget && Date.now() > deadline) {
            const row = { case: c.key, ok: false, passes: 0, runs: RUNS, elapsedMs: 0, ledgerTicks: [], rivalTicks: null, output: null, xp: null, result: `skipped: past the ${budgetMin}-minute budget` };
            console.log(`AIO_BENCH_RESULT ${JSON.stringify(row)}`);
            rows.push(row);
          } else {
            const engineAt = Date.now();
            if (FRESH) {
              const envKey = JSON.stringify(c.engineEnv ?? {});
              const canWarm = WARM_REUSE && !TRACE_DIR && toRun > 1;
              if (canWarm && warm && warm.envKey === envKey) {
                const resetOk = await fetch(`http://127.0.0.1:${warm.savePort}/reset`, { method: 'POST', signal: AbortSignal.timeout(10_000) })
                  .then(r => r.ok)
                  .catch(() => false);
                if (resetOk) own = warm.engine;
                else await releaseWarm();
              } else if (warm) {
                await releaseWarm();
              }
              if (!own) {
                const savePort = canWarm || (LOCKSTEP && needsSavePort(c)) ? slotPort(slot) + 4 : undefined;
                own = await tracker.engine(() => start(c.key, slot, c.engineEnv, savePort), () => stopStack(instanceOf(slot)));
                if (!own) return; // the run stopped for the fleet while this engine started: the engine is ended, no account is made and no worker starts
                if (canWarm && savePort !== undefined) warm = { engine: own, envKey, savePort };
              }
            }
            if (tracker.stopping) return;
            const engineStartMs = Date.now() - engineAt;
            // --profile: the bots of this case write their ACK_STAT lines here; the engine's wait lines are read from
            // the bytes its stat file gains during the case.
            const ackFile = profile ? resolve(profileDir, `${c.key.replace(/[^a-z0-9-]/gi, '_')}.ack`) : '';
            if (profile) rmSync(ackFile, { force: true });
            const statFile = statFileOf(slot), statFrom = profile && existsSync(statFile) ? readFileSync(statFile).length : 0;
            // A run name is the base, `x` and 5 characters (runBotName), and a companion adds its suffix: at most 12 in all.
            const room = Math.max(1, ...(c.companions ?? []).map(k => k.suffix.length));
            const base = (FRESH ? 'aiobf' : `aiob${i}`).slice(0, Math.max(4, 6 - room));
            const events = watchEvents(c.key, eventFile(FRESH ? instanceOf(slot) : undefined));
            const { row, phase } = await runCase(c, base, FRESH ? slotPort(slot) : 8888, profile ? ackFile : undefined, tracker, rivalTicks);
            if (profile) {
              const ack = parseAckStats(readSince(ackFile, 0)), sim = parseSimStat(readSince(statFile, statFrom));
              console.log(`AIO_BENCH_PROFILE ${JSON.stringify({ case: c.key, wallMs: row.elapsedMs, engineStartMs, ...phase, engine: sim, client: ack, cappedCostMs: ack.cappedMs })}`);
            }
            for (const line of events()) console.log(line);
            recordElapsed(c.key, Date.now() - engineAt);
            // One line for each case that ran: the time to start the engine, to write the account, to run the worker
            // script (login to logout) and to delete the account; `otherMs` is the rest of the case.
            if (PARALLEL === 1) console.log(`AIO_BENCH_TIMING ${JSON.stringify({ case: c.key, engineStartMs, ...phase, otherMs: row.elapsedMs - phase.prepareMs - phase.scriptMs - phase.cleanupMs })}`);
            if (kept && row.ok) { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(kept, JSON.stringify(row)); } // a failure is run again each time
            rows.push(row);
          }
        }
        catch (e) { await releaseWarm(); const row = { case: c.key, ok: false, passes: 0, runs: RUNS, elapsedMs: 0, ledgerTicks: [], rivalTicks: null, output: null, xp: null, result: `bench error ${String((e as Error)?.message ?? e).slice(0, 300)}` }; console.log(`AIO_BENCH_RESULT ${JSON.stringify(row)}`); rows.push(row); }
        if (own && (!warm || own !== warm.engine)) await tracker.release(own);
        writeFileSync(OUT, JSON.stringify({ coverage, concurrency: CONCURRENCY, runs: RUNS, rows }, null, 2));
      }
      } finally {
        await releaseWarm();
      }
    };
    await Promise.all(Array.from({ length: FRESH ? PARALLEL : CONCURRENCY }, (_, slot) => worker(FRESH ? SLOT_BASE + slot : slot)));
  } finally {
    clearInterval(watch);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await tracker.stop();
    await stack?.stop();
    for (const path of Object.keys(BENCH_JOB_FILES)) rmSync(path, { force: true });
    if (prevRandom === undefined) delete process.env.RANDOM_EVENTS;
    else process.env.RANDOM_EVENTS = prevRandom;
    if (prevLoot === undefined) delete process.env.LOOT_WATCH;
    else process.env.LOOT_WATCH = prevLoot;
    if (prevDeath === undefined) delete process.env.DEATH_RECOVERY;
    else process.env.DEATH_RECOVERY = prevDeath;
    if (prevGuard === undefined) delete process.env.VALUE_GUARD;
    else process.env.VALUE_GUARD = prevGuard;
    if (prevFlee === undefined) delete process.env.FLEE_GUARD;
    else process.env.FLEE_GUARD = prevFlee;
  }
  const passed = rows.filter(r => r.ok).length;
  console.log(`AIO_BENCH_SUMMARY ${JSON.stringify({ ok: passed === rows.length, cases: rows.length, passed, failed: rows.filter(r => !r.ok).map(r => r.case), routes: coverage.routes, covered: coverage.covered })}`);
  report(rows as Row[]);
  process.exit(passed === rows.length ? 0 : 1);
}

if (import.meta.main) {
  main().catch(e => {
    console.error(`AIO_BENCH_ERROR ${String(e?.stack ?? e)}`);
    process.exit(1);
  });
}
