// Execution and cache-fingerprinting helpers for aio-practice-bench.ts.
// Kept separate from aio-bench-cases.ts, presets*.ts, bench-start-check.ts, and bench-budget.ts so
// benchHarnessHash() only invalidates cached bench rows when execution code changes.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import type TS from 'typescript';
import { parseStep } from '../../packages/core/src/chain-step';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { parsePracticeSave, type PracticeSave, SAVE_FINGERPRINT_VERSION, saveClock, saveFingerprint, waitPracticeSave } from '../../packages/core/src/player-save';
import { simBenchDir, simBotsDir, simStatusDir } from '../../packages/core/src/practice-paths';
import { killTree } from '../../packages/core/src/proc';
import { writePracticeShops } from '../../packages/core/src/shop-memory';
import { releaseFiles, workerEntries, type ReleaseMemo } from '../../packages/core/src/worker-release';
import { createBot } from '../../packages/practice/src/bots';
import { applyPreset, type SaveConfig } from '../../packages/practice/src/presets';
import { proveInProcess } from '../../packages/practice/src/prove';
import { playerSavePath } from '../../packages/practice/src/save-library';
import { goodsStatusRow, readSeenGoods } from './live-goods';
import { itemsById } from '../../packages/knowledge/src/catalog-items';
import { resolveQuestScript } from '../../packages/workers/src/quest/modes';
import { needsSavePort, soloEnv, type BenchCase } from './bench-case-types';
import { DEP_CACHE_VERSION, mergeModuleParts } from './dep-cache';

const require = createRequire(import.meta.url);
const lazy = <T>(id: string): T => require(id) as T;

const root = resolve(import.meta.dir, '..', '..');

// Path helpers kept local: the worker-release facade exports no path internals.
const codeFile = /\.(?:ts|tsx|js|mjs|cjs)$/;
const SKIPPED_DIRS = new Set(['node_modules', '.git', '.practice']);
const posix = (p: string) => p.replaceAll('\\', '/');
function repoPath(base: string, abs: string): string | undefined {
  const p = posix(relative(resolve(base), abs));
  return !p || p === '..' || p.startsWith('../') || /^[a-zA-Z]:/.test(p) || p.split('/').some(s => SKIPPED_DIRS.has(s)) ? undefined : p;
}
function kind(base: string, p: string): 'file' | 'dir' | undefined {
  try { const s = statSync(join(base, p)); return s.isFile() ? 'file' : s.isDirectory() ? 'dir' : undefined; } catch { return undefined; }
}
// The TypeScript parser loads on first use only.
let tsLoaded: typeof TS | undefined;
const tsLib = (): typeof TS => (tsLoaded ??= lazy<typeof TS>('typescript'));

export const FORWARDED_HASH_ENV_KEYS = [
  'SIM_BUSY_MS',
  'LOOT_WATCH',
  'DEATH_RECOVERY',
  'VALUE_GUARD',
  'FLEE_GUARD',
  'BENCH_TICK_MS',
  'SIM_ROUTE_MS',
  'SIM_SCRIPT_MS',
  'SIM_TICK_MS',
] as const;

// Output/orchestration variables that do not alter simulation outcomes and must not split cache keys across runners.
const EPHEMERAL_HASH_ENV_KEYS = new Set([
  'SIM_ACK_FILE',
  'SIM_PROFILE_DIR',
  'ROUTE_ARGS',
  'ROUTE_MODE',
  'ROUTE_WORKER_IDLE_MS',
  'ROUTE_CHAIN_GUESS_JOBS',
  'ROUTE_CHAIN_OUT',
  'ROUTE_CHAIN_CACHE',
  'ROUTE_CHAIN_SPECULATE',
  'ROUTE_CHAIN_HYDRATE_FROM',
]);

const BEHAVIORAL_ENV_KEYS = new Set<string>([
  'IRONMAN_PUBLIC_PLAN', 'IRONMAN_PLAN_ACCOUNT', 'NODE_SLAYER_XPRATE',
  ...FORWARDED_HASH_ENV_KEYS,
  'CAP',
  'TICKS',
  'TARGET',
  'TARGET_LEVEL',
  'ATTEMPTS',
  'STALL_TICKS',
  'TOOL_BUDGET',
  'LOG',
  'ALLOW_WILDERNESS',
  'BODY_XP_RATE',
  'SESSION_HP_FLOOR',
  'PRODUCTION_FAST_MENU',
  'SMELT_MAKEX',
  'NODE_MEMBERS',
]);

const BEHAVIORAL_ENV_PREFIXES = [
  'Q_',
  'QUEST_',
  'SIM_',
  'ROUTE_',
  'COOK_ROUTE_',
  'HETTY_ROUTE_',
  'WC_',
  'FLETCH_',
  'STRICT_IMP_',
  'RANGED_',
  'PRAYER_',
  'EAT_',
  'HP_',
  'RANDOM_EVENTS',
  'NODE_XP',
  'SPAR_',
  'PK_',
  'THIEVING_',
  'MINING_',
  'AGI_',
  'FM_',
  'MM_',
  'WF_',
  'SQUAD_',
] as const;

export function isHashableEnvKey(key: string, setKeys: readonly string[] = []): boolean {
  if (setKeys.includes(key)) return true;
  if (EPHEMERAL_HASH_ENV_KEYS.has(key) || key.startsWith('ROUTE_CHAIN_')) return false;
  if (BEHAVIORAL_ENV_KEYS.has(key)) return true;
  return BEHAVIORAL_ENV_PREFIXES.some(prefix => key.startsWith(prefix));
}

const fileDigestCache = new Map<string, { sig: string; bytes: Buffer }>();
const releaseMemo: ReleaseMemo = new Map();
let harnessHashCache: { sigs: [string, string][]; digest: string } | undefined;
let sdkDigestCache: { pin: string | null; digest: string } | undefined;
const closureDigestCache = new Map<string, { sigs: [string, string][]; digest: string }>();

export function resetBenchHashCaches(): void {
  fileDigestCache.clear();
  releaseMemo.clear();
  harnessHashCache = undefined;
  sdkDigestCache = undefined;
  closureDigestCache.clear();
}

export function statSig(absPath: string): string | null {
  try {
    const st = statSync(absPath);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

function fileBytes(absFile: string): Buffer {
  const sig = statSig(absFile) ?? '';
  const cached = fileDigestCache.get(absFile);
  if (cached && cached.sig === sig) return cached.bytes;
  const bytes = readFileSync(absFile);
  fileDigestCache.set(absFile, { sig, bytes });
  return bytes;
}

function isHarnessExcluded(relPath: string): boolean {
  const p = posix(relPath);
  if (p === 'scripts/measure/bench-start-check.ts' || p === 'scripts/measure/bench-budget.ts') return true;
  if (p === 'scripts/measure/aio-bench-cases.ts' || /^scripts\/measure\/.*-cases\.ts$/.test(p)) return true;
  // Cache/recording/manifest plumbing is governed by DEP_CACHE_VERSION rather than busting gameplay results on edits.
  if (p === 'scripts/measure/dep-cache.ts' || p === 'scripts/measure/record-modules.ts' || p === 'scripts/measure/route-manifest.ts') return true;
  if (p === 'packages/practice/src/presets.ts' || /^packages\/practice\/src\/presets-.*\.ts$/.test(p)) return true;
  if (p.startsWith('packages/practice/src/presets/') && p !== 'packages/practice/src/presets/apply.ts') return true;
  return false;
}

function practiceScriptClosure(entryRel: string): string[] {
  const start = resolve(root, entryRel);
  if (!existsSync(start)) return [];
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const cur = stack.pop()!;
    if (seen.has(cur) || !existsSync(cur)) continue;
    seen.add(cur);
    const text = readFileSync(cur, 'utf8');
    const info = tsLib().preProcessFile(text, true, true);
    for (const imp of info.importedFiles) {
      if (!imp.fileName.startsWith('.')) continue;
      const base = resolve(dirname(cur), imp.fileName);
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) {
          stack.push(candidate);
          break;
        }
      }
    }
  }
  return [...seen].map(abs => posix(abs.slice(root.length + 1)));
}

export function resolveWorkerScript(category: string, scriptArgs: readonly string[]): string | undefined {
  try {
    if (category === 'skiller') return lazy<typeof import('../aio-skiller')>('../aio-skiller').resolveSkillerStep(scriptArgs[0]!, scriptArgs[1], scriptArgs.slice(2)).script;
    if (category === 'fighter') return lazy<typeof import('../aio-fighter')>('../aio-fighter').resolveFighterStep(scriptArgs[0]!, scriptArgs.slice(1)).script;
    if (category === 'boss') return lazy<typeof import('../aio-boss')>('../aio-boss').resolveBossStep(scriptArgs[0]!, scriptArgs.slice(1)).script;
    if (category === 'pvp') return lazy<typeof import('../aio-pvp')>('../aio-pvp').resolvePvpStep(scriptArgs[0]!, scriptArgs.slice(1)).script;
    if (category === 'quester') return lazy<typeof import('../aio-quester')>('../aio-quester').resolveQuesterStep(scriptArgs[0]!, scriptArgs.slice(1)).script;
    if (category === 'market') return lazy<typeof import('../aio-market')>('../aio-market').resolveMarketStep(scriptArgs[0]!, scriptArgs.slice(1)).script;
    if (category === 'logistics') return lazy<typeof import('../aio-logistics')>('../aio-logistics').resolveLogisticsStep(scriptArgs[0]!, scriptArgs.slice(1)).script;
    return lazy<typeof import('../aio')>('../aio').resolveAioStep(category, scriptArgs).script;
  } catch {
    return undefined;
  }
}

function addDispatcherTargets(script: string, args: readonly string[], out: Set<string>): void {
  const category = /aio-([a-z]+)\.ts$/.exec(script)?.[1];
  if (category && args.length) {
    const resolved = resolveWorkerScript(category, args);
    if (resolved) out.add(posix(resolved));
    if (category === 'quester' && args[0]?.toLowerCase() === 'sweep' && args[1]) {
      try { out.add(posix(resolveQuestScript(args[1], root))); } catch { /* unknown slug */ }
    }
    return;
  }
  if (posix(script) === 'scripts/aio.ts' && args.length >= 2) {
    const cat = args[0]!;
    const rest = args.slice(1);
    const resolved = resolveWorkerScript(cat, rest);
    if (resolved) out.add(posix(resolved));
    if (cat === 'quester' && rest[0]?.toLowerCase() === 'sweep' && rest[1]) {
      try { out.add(posix(resolveQuestScript(rest[1], root))); } catch { /* unknown slug */ }
    }
  }
}

function addStepTarget(raw: string, out: Set<string>, directDispatch = false): void {
  try {
    const step = parseStep(raw);
    const targets = new Set<string>();
    addDispatcherTargets(step.script, step.args, targets);
    for (const t of targets) out.add(t);
    // plan-row-live runs direct dispatcher targets (e.g. aio-quester.ts <quest>) in-process without loading the dispatcher.
    if ((!directDispatch || targets.size === 0) && codeFile.test(step.script) && kind(root, posix(step.script)) === 'file') {
      out.add(posix(step.script));
    }
  } catch { /* ignore non-step args */ }
}

/** Resolves all executable entry scripts for a bench case, including chain steps, retry wrappers, live stage modules, aio dispatchers, and sweep targets. */
export function resolveCaseEntries(c: Pick<BenchCase, 'script' | 'scriptArgs'>): string[] {
  const entries = new Set<string>(workerEntries(c.script, c.scriptArgs, root));
  const script = posix(c.script);
  addDispatcherTargets(c.script, c.scriptArgs, entries);
  if (script === 'scripts/chain.ts') {
    for (const raw of c.scriptArgs) addStepTarget(raw, entries);
  }
  if (script === 'scripts/route/retry-safe-stop.ts' && c.scriptArgs[0]) {
    addStepTarget(c.scriptArgs[0], entries);
  }
  if (script === 'scripts/ironman-live-run/run-module.ts') {
    const sIdx = c.scriptArgs.indexOf('--script');
    const targetScript = sIdx >= 0 ? c.scriptArgs[sIdx + 1] : undefined;
    if (targetScript && codeFile.test(targetScript) && kind(root, posix(targetScript)) === 'file') {
      entries.add(posix(targetScript));
    }
    const rIdx = c.scriptArgs.indexOf('--row');
    const rowId = rIdx >= 0 ? c.scriptArgs[rIdx + 1] : undefined;
    if (rowId) {
      try {
        const spec = lazy<typeof import('../ironman-live-run/plan-stages')>('../ironman-live-run/plan-stages').PLAN_ROWS[rowId];
        const directDispatch = posix(targetScript ?? '') === 'scripts/ironman-live-run/plan-row-live.ts';
        if (spec && 'steps' in spec) {
          for (const step of spec.steps) addStepTarget(step.text, entries, directDispatch);
        }
      } catch { /* unknown or unreadable row spec */ }
    }
  }
  if (script === 'scripts/measure/specialist-bench.ts' && c.scriptArgs[1]) {
    entries.add(posix(c.scriptArgs[1]));
  }
  return [...entries].sort();
}

export function benchHarnessFiles(): string[] {
  const closure = releaseFiles(
    [
      'packages/practice/src/stack.ts',
      'packages/practice/src/bots.ts',
      'packages/practice/src/presets/apply.ts',
      'packages/practice/src/prove.ts',
      'packages/practice/src/save-endpoint.ts',
      'scripts/measure/bench-stop.ts',
    ],
    root,
    releaseMemo,
  );
  const direct = [
    'scripts/measure/aio-practice-bench.ts',
    'scripts/measure/bench-exec.ts',
    'rs-sdk.pin',
    ...(existsSync(resolve(root, 'bunfig.toml')) ? ['bunfig.toml'] : []),
  ];
  return [...new Set([...closure, ...direct])].filter(f => !isHarnessExcluded(f)).sort();
}

export function harnessDigest(files: readonly string[], bytes: (path: string) => Buffer): string {
  const h = createHash('sha256');
  for (const rel of files) {
    h.update(rel + '\0');
    h.update(bytes(rel));
  }
  return h.digest('hex');
}

export function benchHarnessHash(statOf: (absPath: string) => string | null = statSig): string {
  if (harnessHashCache) {
    if (harnessHashCache.sigs.every(([f, s]) => statOf(f) === s)) return harnessHashCache.digest;
    releaseMemo.clear();
  }
  const files = benchHarnessFiles();
  const sigs: [string, string][] = [];
  const digest = harnessDigest(files, rel => {
    const abs = resolve(root, rel);
    sigs.push([abs, statOf(abs) ?? '']);
    return fileBytes(abs);
  });
  harnessHashCache = { sigs, digest };
  return digest;
}

const VENDOR_DIGEST_PATHS = [
  'sdk',
  'server/engine/src',
  'server/content',
  'server/webclient/src',
  'server/vendor',
] as const;

// Digest of the live vendor/rs-sdk working tree (submodule HEAD, tracked diff, and untracked source/content files),
// so a local edit under engine/content/sdk/webclient gives another digest than the commit.
export function vendorWorkingTreeDigest(vendorDir = resolve(root, 'vendor', 'rs-sdk')): string {
  if (!existsSync(join(vendorDir, '.git'))) return 'uninitialized';
  const head = spawnSync('git', ['-C', vendorDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true });
  if (head.status !== 0) return 'unreadable';
  const h = createHash('sha256');
  h.update('head\0' + head.stdout.trim() + '\0');
  // Full blob IDs keep the digest of an edit independent of clone depth and core.abbrev.
  const diff = spawnSync('git', ['-C', vendorDir, 'diff', '--full-index', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD', '--', ...VENDOR_DIGEST_PATHS], {
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (diff.status !== 0) return 'unreadable';
  h.update('diff\0');
  h.update(diff.stdout);
  const untracked = spawnSync('git', ['-C', vendorDir, 'ls-files', '--others', '--exclude-standard', '--', ...VENDOR_DIGEST_PATHS], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  });
  if (untracked.status === 0) {
    const files = untracked.stdout.split('\n').map(l => l.trim().replace(/\\/g, '/')).filter(Boolean).sort();
    for (const rel of files) {
      const abs = resolve(vendorDir, rel);
      if (!existsSync(abs)) continue;
      h.update('untracked\0' + rel + '\0');
      h.update(readFileSync(abs));
    }
  }
  return h.digest('hex');
}

// vendorWorkingTreeDigest for the key of each case. A new rs-sdk.pin makes it read the SDK again.
function sdkDigest(): string {
  const pin = statSig(resolve(root, 'rs-sdk.pin'));
  if (!sdkDigestCache || sdkDigestCache.pin !== pin) sdkDigestCache = { pin, digest: vendorWorkingTreeDigest() };
  return sdkDigestCache.digest;
}

export type CaseHashEnv = {
  seed: number;
  runs: number;
  timeout: number;
  setKeys: readonly string[];
  presets: Readonly<Record<string, SaveConfig>>;
  sharedJobFiles: Readonly<Record<string, unknown>>;
  env?: Readonly<Record<string, string | undefined>>;
};

// BUN_OPTIONS for a recorded worker: the recorder preload added to any options already set. Bun drops the
// backslashes of a Windows path in BUN_OPTIONS, so the path uses forward slashes. A path with a space cannot pass
// through BUN_OPTIONS; the run is then unrecorded and dep-cache.ts uses the static closure.
export function recorderOptions(existing: string | undefined): string {
  const preload = posix(resolve(root, 'scripts/measure/record-modules.ts'));
  return /\s/.test(preload) ? (existing ?? '') : [existing, `--preload ${preload}`].filter(Boolean).join(' ');
}

function caseClosureFilesForEntries(entries: readonly string[]): string[] {
  const repoEntries: string[] = [];
  const files = new Set<string>();
  for (const entry of entries) {
    if (repoPath(root, resolve(root, entry))) repoEntries.push(entry);
    else for (const f of practiceScriptClosure(entry)) files.add(f);
  }
  if (repoEntries.length) for (const rel of releaseFiles(repoEntries, root, releaseMemo)) files.add(rel);
  if (existsSync(resolve(root, 'bunfig.toml'))) files.add('bunfig.toml');
  return [...files].filter(rel => existsSync(resolve(root, rel))).sort();
}

// The relative import closure of the case's entry scripts: the files a run of the case can load.
export function caseClosureFiles(c: Pick<BenchCase, 'script' | 'scriptArgs'>): string[] {
  return caseClosureFilesForEntries(resolveCaseEntries(c));
}

function caseClosureDigest(c: Pick<BenchCase, 'script' | 'scriptArgs'>, statOf: (absPath: string) => string | null = statSig): string {
  const entries = resolveCaseEntries(c);
  const key = entries.join('\0');
  const cached = closureDigestCache.get(key);
  if (cached) {
    if (cached.sigs.every(([f, s]) => statOf(f) === s)) return cached.digest;
    // A file in the closure changed on disk: drop cached parse/import links so newly added imports are seen.
    releaseMemo.clear();
  }
  const files = caseClosureFilesForEntries(entries);
  const sigs: [string, string][] = [];
  const digest = harnessDigest(files, rel => {
    const abs = resolve(root, rel);
    sigs.push([abs, statOf(abs) ?? '']);
    return fileBytes(abs);
  });
  closureDigestCache.set(key, { sigs, digest });
  return digest;
}

// The closure of named entry files (route-chain.ts adds the route service's code this way).
export function entryClosureFiles(entries: readonly string[]): string[] {
  const files = new Set(releaseFiles([...entries], root, releaseMemo));
  if (existsSync(resolve(root, 'bunfig.toml'))) files.add('bunfig.toml');
  return [...files].filter(rel => existsSync(resolve(root, rel))).sort();
}

// closure: false leaves out the case's import closure; a caller that keys on the files a run loaded
// (route-chain.ts with dep-cache.ts) checks those itself.
export function computeCaseHashWith(c: BenchCase, ctx: CaseHashEnv, opts: { closure?: boolean } = {}): string {
  const stats = new Map<string, string | null>();
  const statOf = (absPath: string): string | null => {
    let sig = stats.get(absPath);
    if (sig === undefined) {
      sig = statSig(absPath);
      stats.set(absPath, sig);
    }
    return sig;
  };
  const h = caseHashPrefix(c, ctx, benchHarnessHash(statOf), sdkDigest());
  if (opts.closure !== false) {
    h.update(caseClosureDigest(c, statOf));
  }
  return h.digest('hex').slice(0, 32);
}

export function caseHashPrefix(c: BenchCase, ctx: CaseHashEnv, harness: string, sdk: string) {
  const envSrc = ctx.env ?? process.env;
  const forwardedEnv = Object.entries(envSrc)
    .filter(([k, v]) => v !== undefined && isHashableEnvKey(k, ctx.setKeys))
    .sort(([a], [b]) => a.localeCompare(b));
  const h = createHash('sha256');
  h.update(JSON.stringify({
    depCacheVersion: DEP_CACHE_VERSION,
    saveFingerprintVersion: SAVE_FINGERPRINT_VERSION,
    seed: ctx.seed,
    key: c.key,
    script: c.script,
    args: c.scriptArgs,
    preset: c.presetConfig ?? ctx.presets[c.preset],
    runs: ctx.runs,
    engineEnv: c.engineEnv,
    ...soloEnv(c, envSrc),
    companions: c.companions?.map(k => ({ suffix: k.suffix, preset: k.presetConfig ?? ctx.presets[k.preset] })),
    jobFiles: c.jobFiles,
    sharedJobFiles: ctx.sharedJobFiles,
    pass: c.pass.toString(),
    output: c.output?.toString(),
    timeoutMs: c.timeoutMs ?? ctx.timeout,
    env: forwardedEnv,
  }));
  return h.update(harness).update(sdk);
}

/**
 * The status row of a bench account that has seen its bank (BenchCase.bankSeen): the fields status.ts reads back as the
 * bank view of a later login on the same server. A row with no observed quests leaves the journal unknown.
 */
export function bankSeenRow(name: string, server: string, bank: readonly { id: number; count: number }[], at: number) {
  return { name, server, at, bankAt: at, bank: bank.filter(i => i.count > 0).map(i => ({ id: i.id, name: `item ${i.id}`, count: i.count })) };
}

/** bankSeen 'account': the row of a run that starts again, with the skills, the pack and the gear beside the bank. */
export function accountSeenRow(name: string, server: string, conf: NonNullable<BenchCase['presetConfig']>, at: number) {
  const named = (items: readonly { id: number; count: number }[] = []) => items.map(i => ({ id: i.id, name: `item ${i.id}`, count: i.count }));
  return { ...bankSeenRow(name, server, conf.bank ?? [], at), pos: conf.position, inventory: named(conf.inventory), equipment: named(conf.equipment),
    skills: Object.entries(conf.skills ?? {}).map(([skill, level]) => ({ name: skill, level, currentLevel: level, xp: xpForLevel(level!) })) };
}

function pinLoopbackToIpv4(envPath: string, enginePort = 8888) {
  const text = readFileSync(envPath, 'utf8');
  const next = text
    .replace(/^SERVER=.*$/gm, `SERVER=127.0.0.1:${enginePort}`)
    .replace(/^GATEWAY_URL=.*$/gm, 'GATEWAY_URL=ws://127.0.0.1:7780');
  if (next !== text) writeFileSync(envPath, next);
}

/** A plan row that skipped every step and passed its receipt: it logged nobody in, so it has no START line and its save stays as it was. */
export const passedOffline = (out: string): boolean =>
  /^PLAN_ROW_OFFLINE \{/m.test(out) && /^RESULT ok .* complete offline\r?$/m.test(out) && !/^(?:START|LOGOUT|LEDGER) /m.test(out);

const WORLD_EDITION = 1004;
/**
 * The start tile that a save must show at its login. The first login on a new map moves an account whose tile is blocked there, once
 * (world_edition.rs2 world_edition_login), so a save from before that login has no fixed start tile. The playtime of its end save
 * (keepEndSave) still proves that the server loaded it.
 */
export function startPreset(save?: Pick<PracticeSave, 'position' | 'vars'>): SaveConfig {
  return save?.vars[WORLD_EDITION] ? { position: save.position } : {};
}

export async function runBenchCase(
  c: BenchCase,
  bot: string,
  opts: {
    enginePort?: number;
    ackFile?: string;
    tracker?: ReturnType<typeof import('./bench-stop').runTracker>;
    rivalTicks?: (key: string) => number | undefined;
    runs: number;
    timeout: number;
    outputDir: string;
    presets: Record<string, SaveConfig>;
    // Start the main account from these exact save bytes instead of the case preset (a chain segment's start), and
    // copy its logout save to endSave once the engine has written it (the next segment's start).
    startSave?: string;
    endSave?: string;
    modulesOut?: string;
  },
) {
  const t0 = Date.now();
  const phase = { prepareMs: 0, scriptMs: 0, cleanupMs: 0 };
  const timed = async <T>(key: keyof typeof phase, work: () => Promise<T>): Promise<T> => {
    const t = Date.now();
    try { return await work(); } finally { phase[key] += Date.now() - t; }
  };
  const seenMains = new Set<string>();
  const enginePort = opts.enginePort ?? 8888;
  // proveInProcess checks the START line against the named preset's tile, so a case fixture is registered under its own name.
  const start = opts.startSave ? readFileSync(opts.startSave) : undefined;
  // An empty start file is a brand-new account: the engine makes one on Tutorial Island (PlayerLoading.load), with no
  // start tile to check and a logged-in clock at 0.
  const startState = start && start.length >= 2 ? parsePracticeSave(start) : undefined;
  const startPlaytime = start ? startState ? saveClock(start).playtime : 0 : PRESET_PLAYTIME;
  const presetName = start ? `start:${c.key}` : c.presetConfig ? `bench:${c.key}` : c.preset;
  if (start) opts.presets[presetName] = startPreset(startState);
  else if (c.presetConfig) opts.presets[presetName] = c.presetConfig;
  let saved: { playtime: number; fingerprint: string; settled: boolean } | undefined, offline = false;
  const r = await proveInProcess(
    {
      bot, script: c.script, runs: opts.runs, preset: presetName, startSlack: startState ? 1 : 0, scriptArgs: c.scriptArgs, pass: c.pass, timeoutMs: c.timeoutMs ?? opts.timeout,
      // Exercise the login/display boundary on every stage and its co-op partners.
      nameSeparator: c.key.startsWith('extra:route:ironman-plan-stages:') ? '_' : 'x',
      ...(c.companions ? { companions: c.companions.map(k => ({ suffix: k.suffix, preset: k.preset })) } : {}),
    },
    {
      prepare: (name, preset) => timed('prepareMs', async () => {
        const partner = c.companions?.find(k => name.endsWith(k.suffix) && preset === k.preset && seenMains.has(name.slice(0, -k.suffix.length)));
        if (!partner) seenMains.add(name);
        const conf = partner ? partner.presetConfig ?? opts.presets[partner.preset] : c.presetConfig ?? opts.presets[preset!];
        if (!conf) throw new Error(`unknown preset ${preset}`);
        const account = await createBot(name);
        // A clean checkout has no players directory until a preset save makes one.
        if (start && !partner) { mkdirSync(dirname(playerSavePath(name)), { recursive: true }); writeFileSync(playerSavePath(name), start); }
        else await applyPreset(name, conf);
        pinLoopbackToIpv4(account.envPath, enginePort);
        const seen = !partner && opts.startSave ? readSeenGoods(opts.startSave) : null;
        if (seen) {
          mkdirSync(simStatusDir(), { recursive: true });
          writeFileSync(join(simStatusDir(), `${name}.json`), JSON.stringify({ ...goodsStatusRow(seen, name, `127.0.0.1:${enginePort}`, Date.now(), id => itemsById().get(id)?.name), ...(startState ? { pos: startState.position } : {}) }));
        }
        if (c.bankSeen && !partner) {
          mkdirSync(simStatusDir(), { recursive: true });
          writeFileSync(join(simStatusDir(), `${name}.json`), JSON.stringify(c.bankSeen === 'account'
            ? accountSeenRow(name, `127.0.0.1:${enginePort}`, conf, Date.now()) : bankSeenRow(name, `127.0.0.1:${enginePort}`, conf.bank ?? [], Date.now())));
        }
      }),
      run: (script, name, timeoutMs, args = []) => timed('scriptMs', async () => {
        const fill = (text: string) => text
          .replaceAll('{bot}', name)
          .replace(/\{bot:(\w+)\}/g, (_all, suffix) => name + suffix)
          .replaceAll('{save}', `vendor/rs-sdk/server/engine/data/players/main/${name.toLowerCase()}.sav`);
        const caseJobFiles: string[] = [];
        for (const [path, value] of Object.entries(c.jobFiles ?? {})) {
          const target = fill(path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, fill(JSON.stringify(value, null, 1)));
          caseJobFiles.push(target);
        }
        try {
          // BENCH_MODULES_OUT (route-chain.ts) records the modules the worker and every Bun process it starts load
          // (record-modules.ts, dep-cache.ts, tools/route-impact.ts). BUN_OPTIONS reaches the child processes.
          const modulesOut = opts.modulesOut ?? process.env.BENCH_MODULES_OUT;
          if (modulesOut) rmSync(`${modulesOut}.parts`, { recursive: true, force: true });
          const proc = Bun.spawn(['bun', resolve(script), name, ...args.map(fill)], {
            cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true,
            env: {
              ...process.env,
              TICK_RECORD: process.env.TICK_RECORD ?? '0',
              ...soloEnv(c),
              ...(process.env.SIM_LOCKSTEP === '1' && needsSavePort(c) ? { BENCH_SNAPSHOT_PORT: String(enginePort + 4) } : {}),
              ...(opts.ackFile ? { SIM_ACK_FILE: opts.ackFile } : {}),
              ...(process.env.BENCH_PACKET_COUNTS === '1' && opts.ackFile && seenMains.has(name)
                ? { SIM_PACKET_MAIN: name, SIM_PACKET_PARTNERS: (c.companions ?? []).map(k => name + k.suffix).join(',') }
                : { SIM_PACKET_MAIN: undefined, SIM_PACKET_PARTNERS: undefined }),
              ...(modulesOut ? { BENCH_MODULES_OUT: modulesOut, BUN_OPTIONS: recorderOptions(process.env.BUN_OPTIONS) } : {}),
            },
          });
          opts.tracker?.worker(proc);
          const timer = setTimeout(() => { void killTree(proc.pid); }, timeoutMs);
          const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
          const exitCode = await proc.exited;
          opts.tracker?.done(proc);
          clearTimeout(timer);
          if (modulesOut) mergeModuleParts(modulesOut);
          mkdirSync(opts.outputDir, { recursive: true });
          writeFileSync(join(opts.outputDir, `${c.key.replace(/[^a-z0-9-]/gi, '_')}.log`), out + err);
          if (opts.endSave && seenMains.has(name)) {
            offline = !!startState && opts.runs === 1 && exitCode === 0 && passedOffline(out) && c.pass(`${out}\nLOGOUT logged-out\n`);
            const minPlaytime = offline ? startPlaytime : exitCode === 0 ? minEndPlaytime(startPlaytime, out + err, name) : startPlaytime + 1;
            try { saved = await keepEndSave(name, opts.endSave, startPlaytime, minPlaytime); }
            catch (error) { console.log(`AIO_BENCH_END_SAVE none: ${String(error)}`); }
            if (exitCode === 0 && saved?.settled && c.key.startsWith('extra:route:ironman-plan-stages:') &&
                (process.env.IRONMAN_SESSION_CHAIN === '1' || process.env.IRONMAN_AUDIT_SAVES === '1')) {
              const shop = /^IRONMAN_SHOPS (\{.*\})\r?$/m.exec(out);
              if (!shop) throw Error('Missing practice shop checkpoint');
              writePracticeShops(opts.endSave, JSON.parse(shop[1]!));
            }
          }
          return { stdout: out + err, exitCode };
        } finally {
          for (const file of caseJobFiles) rmSync(file, { force: true });
        }
      }),
      cleanup: name => timed('cleanupMs', async () => {
        rmSync(join(simBotsDir(root), name), { recursive: true, force: true });
        rmSync(playerSavePath(name), { force: true });
      }),
    },
  );
  const elapsedMs = Date.now() - t0;
  const ok = r.passes === opts.runs || offline;
  const tail = r.results.map(x => x.tail).join('\n---\n');
  const ledgerTicks = [...tail.matchAll(/^LEDGER ticks=(\d+)/gm)].map(x => Number(x[1]));
  const xpGains = [...tail.matchAll(/^LEDGER .*? xpGain=(\d+)/gm)].map(x => Number(x[1]));
  // A run from the wrong tile fails with a worker that ends ok, so its result names the tile.
  const result = /^preset not loaded: .*$/m.exec(tail)?.[0] ?? tail.split(/\r?\n/).filter(l => /^RESULT /.test(l)).at(-1) ?? null;
  const amount = c.output && result ? Number(c.output.exec(result)?.[1] ?? NaN) : NaN;
  const row = { case: c.key, ok, passes: r.passes, runs: opts.runs, elapsedMs, ledgerTicks,
    ...(saved ? { savedTicks: saved.playtime - startPlaytime, endPlaytime: saved.playtime, endFingerprint: saved.fingerprint, endSettled: saved.settled } : {}), rivalTicks: opts.rivalTicks?.(c.key) ?? null, output: Number.isFinite(amount) ? amount : null, xp: xpGains.at(-1) ?? null, result: result?.slice(0, 400) ?? null };
  console.log(`AIO_BENCH_RESULT ${JSON.stringify(row)}`);
  if (!ok) console.log(`--- tail ${c.key} ---\n${tail.slice(-1500)}\n--- end tail ---`);
  return { row, phase };
}

// createSaveData writes playtime 1000 into every preset save (vendor sdk/test/utils/save-generator.ts).
const PRESET_PLAYTIME = 1000;

// Minimum playtime the final logout save must reach: a periodic autosave during a long segment
// already exceeds startPlaytime, so sum the main bot's LEDGER ticks to reject stale mid-run saves.
export function minEndPlaytime(startPlaytime: number, workerOutput: string, botName?: string): number {
  const want = botName?.toLowerCase();
  let ticks = 0;
  for (const line of workerOutput.split(/\r?\n/)) {
    const m = /^LEDGER ticks=(\d+)(?: |$)/.exec(line);
    if (!m) continue;
    if (want) {
      const b = /(?:^| )bot=([^\s]+)/.exec(line);
      if (b && b[1]!.toLowerCase() !== want) continue;
    }
    ticks += Number(m[1]);
  }
  return startPlaytime + Math.max(1, ticks);
}

// The engine writes the logout save after the worker's client has gone, so the file is read until its logged-in tick
// count covers the worker's logged-in ticks and two reads agree. A stale save is still copied and marked unsettled.
export async function keepEndSave(
  name: string,
  target: string,
  startPlaytime: number,
  minPlaytime = startPlaytime + 1,
  opts?: { path?: string; intervalMs?: number; timeoutMs?: number },
) {
  const path = opts?.path ?? playerSavePath(name);
  let last = -1, bytes: Uint8Array | undefined;
  const w = await waitPracticeSave(path, () => {
    const playtime = saveClock(bytes!).playtime;
    const same = playtime === last;
    last = playtime;
    return playtime >= minPlaytime && same;
  }, { timeoutMs: opts?.timeoutMs ?? 15_000, intervalMs: opts?.intervalMs ?? 100, read: () => { const raw = readFileSync(path); const save = parsePracticeSave(raw); bytes = raw; return save; } });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes!);
  const clock = saveClock(bytes!);
  return { playtime: clock.playtime, fingerprint: saveFingerprint(w.save, clock.energy), settled: w.matched };
}

export const benchSimDir = () => simBenchDir(root);
