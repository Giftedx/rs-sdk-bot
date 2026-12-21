// Plans dynamic route-chain-guess fan-out, lean 100%-hit joins, and cross-branch artifact hydration for CI route-chain jobs.
//
// Usage:
//   bun tools/route-chain-plan.ts --plan <route> --seeds <7[,8,9]> [--args "<route-chain args>"] [--hydrate-dir <dir>] [--github-output]
//   bun tools/route-chain-plan.ts --check-cached <route> --seed <n> [--args "<route-chain args>"] [--hydrate-dir <dir>] [--github-output]
//   bun tools/route-chain-plan.ts --hydrate <route> --seed <n> --out <dir> [--branch master] [--github-output]
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePracticeSave, saveClock, saveFingerprint } from '../packages/core/src/player-save';
import { depsMatch, findVariant, newestVariant, storeVariant, type Deps } from '../scripts/measure/dep-cache';
import { chainRoute, ROUTES, segmentKey, segmentOfRow, type Route } from '../scripts/measure/route-cases';
import { cacheKey, hydrateCacheFromManifestDir, PARALLEL_CHECKPOINTS_NO_CACHE, segmentWeightMs, speculationPlan } from '../scripts/measure/route-chain';
import { parseArtifactName } from './route-runs';

const root = resolve(import.meta.dir, '..');
const DEFAULT_CACHE_DIR = join(root, '.practice', 'route-chain', 'cache', 'loaded');
const DEFAULT_MAX_TOTAL_RUNNERS = 20;
export const MAX_PARALLEL_CHECKPOINT_RUNNERS = 20;
const MAX_SLICES_PER_SEED = 20;
const MIN_MULTI_SEED_CAP = 4;
export const DEFAULT_MISS_WALL_MS = 60_000;
export const MIN_GUESS_WALL_MS = 240_000;

export interface ParsedRouteArgs {
  from?: string;
  to?: string;
  sets: string[];
  verify: boolean;
  trace: boolean;
  noCache: boolean;
  noSpeculate: boolean;
  forceSpeculate: boolean;
  hydrateRun?: string;
}

export interface GuessMatrixRow {
  seed: number;
  slice: number;
  count: number;
}

export interface RouteCachePlan {
  route: string;
  seed: number;
  expected: number;
  valid: number;
  prefixesValid: boolean;
  speculated: number;
  guessableCount: number;
  missedWallMs: number;
  guessableWallMs: number;
  hasUpstreamCodeMiss: boolean;
  allCached: boolean;
  needEngine: boolean;
}

/** Validates and parses comma-separated integer seeds. */
export function parseSeeds(raw: string | undefined): number[] {
  const parts = (raw?.trim() || '7').split(',').map(s => s.trim()).filter(Boolean);
  if (!parts.length) return [7];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const p of parts) {
    if (!/^\d{1,9}$/.test(p)) throw new Error(`invalid seed: ${p}`);
    const n = Number(p);
    if (!seen.has(n)) { seen.add(n); out.push(n); }
  }
  return out;
}

/** Validates CI route_args using the same strict allowlist enforced by ci.yml. */
export function parseRouteArgs(raw: string | undefined): ParsedRouteArgs {
  const tokens = (raw ?? '').trim().split(/\s+/).filter(Boolean);
  const out: ParsedRouteArgs = { sets: [], verify: false, trace: false, noCache: false, noSpeculate: false, forceSpeculate: false };
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i]!;
    if (a === '--from' || a === '--to') {
      const val = tokens[++i] ?? '';
      if (!/^[a-z0-9-]+$/.test(val)) throw new Error(`invalid ${a}`);
      if (a === '--from') out.from = val;
      else out.to = val;
    } else if (a === '--set') {
      const kv = tokens[++i] ?? '';
      if (!/^[A-Z][A-Z0-9_]*=[\w.,:+@/-]*$/.test(kv)) throw new Error('invalid --set');
      out.sets.push(kv);
    } else if (a === '--hydrate-run') {
      const val = tokens[++i] ?? '';
      if (!/^\d{1,12}$/.test(val)) throw new Error('invalid --hydrate-run');
      out.hydrateRun = val;
    } else if (a === '--verify') out.verify = true;
    else if (a === '--trace') out.trace = true;
    else if (a === '--no-cache') out.noCache = true;
    else if (a === '--no-speculate') out.noSpeculate = true;
    else if (a === '--force-speculate') out.forceSpeculate = true;
    else throw new Error(`argument not allowed: ${a}`);
  }
  return out;
}

/** Filters planner-only flags (`--force-speculate`, `--hydrate-run <id>`) out of `route_args` for `route-chain.ts`. */
export function forwardRouteArgs(raw: string | undefined): string[] {
  const parsed = parseRouteArgs(raw);
  const out: string[] = [];
  if (parsed.from) out.push('--from', parsed.from);
  if (parsed.to) out.push('--to', parsed.to);
  for (const s of parsed.sets) out.push('--set', s);
  if (parsed.verify) out.push('--verify');
  if (parsed.trace) out.push('--trace');
  if (parsed.noCache) out.push('--no-cache');
  if (parsed.noSpeculate) out.push('--no-speculate');
  return out;
}

/**
 * Computes dynamic guess runner slice count per seed:
 * - 0 when speculation is disabled, caching is off, or <= 1 segment can be speculated (skips route-chain-guess).
 * - Otherwise min(missedCount, perSeedCap) so single-seed runs fan out up to 16 runners and 3-seed runs fit inside
 *   one concurrent GitHub Actions wave (6 x 3 = 18 runners).
 */
export function chooseGuessSlices(opts: {
  missedCount: number;
  seedCount: number;
  noSpeculate: boolean;
  noCache: boolean;
  maxTotalRunners?: number;
  missedWallMs?: number;
  minGuessWallMs?: number;
}): number {
  if (opts.noSpeculate || opts.noCache || opts.missedCount <= 1) return 0;
  if (opts.minGuessWallMs !== undefined && opts.missedWallMs !== undefined && opts.missedWallMs < opts.minGuessWallMs) {
    return 0;
  }
  const maxTotal = Math.max(1, Math.trunc(opts.maxTotalRunners ?? DEFAULT_MAX_TOTAL_RUNNERS));
  const seeds = Math.max(1, Math.trunc(opts.seedCount));
  const perSeedCap = Math.max(MIN_MULTI_SEED_CAP, Math.min(MAX_SLICES_PER_SEED, Math.floor(maxTotal / seeds)));
  return Math.min(Math.trunc(opts.missedCount), perSeedCap);
}

/** Computes runner slices per seed for parallel-checkpoints mode (runs only missed segments across up to 20 runners). */
export function chooseParallelCheckpointSlices(opts: {
  missedCount: number;
  seedCount: number;
  noCache: boolean;
  maxTotalRunners?: number;
}): number {
  if (opts.noCache || opts.missedCount <= 0) return 0;
  const maxTotal = Math.max(1, Math.trunc(opts.maxTotalRunners ?? MAX_PARALLEL_CHECKPOINT_RUNNERS));
  const seeds = Math.max(1, Math.trunc(opts.seedCount));
  const perSeedCap = Math.max(1, Math.floor(maxTotal / seeds));
  return Math.min(Math.trunc(opts.missedCount), perSeedCap);
}

/**
 * Chooses dynamic runner slice count for `--plan` in chained or parallel-checkpoints mode. CI skips the sequential
 * route-chain job in parallel-checkpoints mode, so a zero-slice plan there runs nothing: it throws unless the cache
 * already holds every requested segment.
 */
export function planSlicesForMode(opts: {
  plan: Pick<RouteCachePlan, 'speculated' | 'guessableCount' | 'missedWallMs' | 'guessableWallMs' | 'valid' | 'expected' | 'prefixesValid'>;
  seedCount: number;
  args: Pick<ParsedRouteArgs, 'noSpeculate' | 'noCache' | 'forceSpeculate'>;
  parallelCheckpoints: boolean;
  minGuessWallMs?: number;
}): number {
  if (opts.parallelCheckpoints) {
    if (opts.args.noCache) throw new Error(PARALLEL_CHECKPOINTS_NO_CACHE);
    const slices = chooseParallelCheckpointSlices({
      missedCount: opts.plan.speculated,
      seedCount: opts.seedCount,
      noCache: opts.args.noCache,
    });
    if (slices === 0 && !(opts.plan.prefixesValid && opts.plan.valid === opts.plan.expected)) {
      throw new Error(`--parallel-checkpoints has no segment to run, but the cache holds ${opts.plan.valid} of ${opts.plan.expected} segments; use the chained mode`);
    }
    return slices;
  }
  if (opts.args.forceSpeculate) {
    return chooseGuessSlices({
      missedCount: opts.plan.speculated,
      seedCount: opts.seedCount,
      noSpeculate: opts.args.noSpeculate,
      noCache: opts.args.noCache,
      missedWallMs: opts.plan.missedWallMs,
      minGuessWallMs: 0,
    });
  }
  return chooseGuessSlices({
    missedCount: opts.plan.guessableCount,
    seedCount: opts.seedCount,
    noSpeculate: opts.args.noSpeculate,
    noCache: opts.args.noCache,
    missedWallMs: opts.plan.guessableWallMs,
    minGuessWallMs: opts.minGuessWallMs ?? MIN_GUESS_WALL_MS,
  });
}

/** Expands seeds x slicesPerSeed into a dynamic GitHub Actions strategy.matrix.include array. */
export function buildGuessMatrix(seeds: readonly number[], slicesPerSeed: number): GuessMatrixRow[] {
  if (slicesPerSeed <= 0) return [];
  const out: GuessMatrixRow[] = [];
  for (const seed of seeds) {
    for (let slice = 1; slice <= slicesPerSeed; slice++) {
      out.push({ seed, slice, count: slicesPerSeed });
    }
  }
  return out;
}

const fingerprintOf = (path: string): string => {
  const bytes = readFileSync(path);
  if (bytes.length < 2) return 'new-account';
  const clock = saveClock(bytes);
  return saveFingerprint(parsePracticeSave(bytes), clock.energy);
};

export function hasCachedVariants(cacheDir = DEFAULT_CACHE_DIR): boolean {
  if (!existsSync(cacheDir)) return false;
  try {
    return readdirSync(cacheDir).length > 0;
  } catch {
    return false;
  }
}

const GUESS_HINT_MARKER = '.guess-hint';
const GUESS_HINT_DEPS = { '__guess_hint__/never-exists': 'stale' } as const;

type IndexedPrevSave = {
  endSave: string;
  wallMs: number;
  mtimeMs: number;
  row: Record<string, unknown>;
  depsMatch: boolean;
};

type GuessHintMeta = {
  prevCaseHash?: string | null;
  prevDepsMatch?: boolean;
  exactStartMatch?: boolean;
};

function readDepsJson(variantDir: string): Deps | null {
  try {
    const raw = JSON.parse(readFileSync(join(variantDir, 'deps.json'), 'utf8')) as { deps?: Deps } | Deps;
    if (raw && typeof raw === 'object' && 'deps' in raw && raw.deps && typeof raw.deps === 'object') return raw.deps;
    return raw && typeof raw === 'object' ? (raw as Deps) : null;
  } catch {
    return null;
  }
}

function readWallMsFromVariant(variantDir: string | undefined, fallback = DEFAULT_MISS_WALL_MS): number {
  if (!variantDir) return fallback;
  try {
    const row = JSON.parse(readFileSync(join(variantDir, 'row.json'), 'utf8')) as { wallMs?: number; ticks?: number };
    return segmentWeightMs(row, fallback);
  } catch {
    return fallback;
  }
}

function readGuessHintMeta(variantDir: string): GuessHintMeta | null {
  try {
    const raw = readFileSync(join(variantDir, GUESS_HINT_MARKER), 'utf8').trim();
    if (!raw.startsWith('{')) return null;
    return JSON.parse(raw) as GuessHintMeta;
  } catch {
    return null;
  }
}

function isStepCodeChangeMiss(step: { stale: string | undefined; caseHash: string }, hasSetArgs: boolean): boolean {
  if (!step.stale) return true;
  const hintPath = join(step.stale, GUESS_HINT_MARKER);
  if (!existsSync(hintPath)) {
    // Non-hint stale variant means caseHash + startFingerprint matched and depsMatch failed (segment code changed).
    return true;
  }
  const meta = readGuessHintMeta(step.stale);
  if (!meta) return false;
  if (meta.prevDepsMatch === false) return true;
  if (!hasSetArgs && typeof meta.prevCaseHash === 'string' && meta.prevCaseHash.length > 0 && meta.prevCaseHash !== step.caseHash) {
    return true;
  }
  return false;
}

function indexPreviousSaves(cacheDir: string, repoRoot: string, hydrateDir?: string): {
  byKeyFp: Map<string, IndexedPrevSave>;
  byKey: Map<string, IndexedPrevSave>;
} {
  const byKeyFp = new Map<string, IndexedPrevSave>();
  const byKey = new Map<string, IndexedPrevSave>();
  const record = (segKey: string, startFp: string | undefined, item: IndexedPrevSave) => {
    if (startFp) {
      const k = `${segKey}\0${startFp}`;
      const prev = byKeyFp.get(k);
      if (!prev || item.mtimeMs > prev.mtimeMs) byKeyFp.set(k, item);
    }
    const prevK = byKey.get(segKey);
    if (!prevK || item.mtimeMs > prevK.mtimeMs) byKey.set(segKey, item);
  };

  if (existsSync(cacheDir)) {
    for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const entryPath = join(cacheDir, entry.name);
      for (const variant of readdirSync(entryPath, { withFileTypes: true })) {
        if (!variant.isDirectory()) continue;
        const vdir = join(entryPath, variant.name);
        if (existsSync(join(vdir, GUESS_HINT_MARKER))) continue;
        const rowPath = join(vdir, 'row.json');
        const endSave = join(vdir, 'end.sav');
        if (!existsSync(rowPath) || !existsSync(endSave)) continue;
        try {
          const row = JSON.parse(readFileSync(rowPath, 'utf8')) as {
            ok?: boolean; key?: string; startFingerprint?: string; wallMs?: number; ticks?: number;
          };
          if (!row?.ok || typeof row.key !== 'string') continue;
          const mtimeMs = statSync(rowPath).mtimeMs;
          const vDeps = readDepsJson(vdir);
          const vMatch = vDeps ? depsMatch(repoRoot, vDeps) : true;
          record(row.key, typeof row.startFingerprint === 'string' ? row.startFingerprint : undefined, {
            endSave,
            wallMs: segmentWeightMs(row, DEFAULT_MISS_WALL_MS),
            mtimeMs,
            row: row as Record<string, unknown>,
            depsMatch: vMatch,
          });
        } catch { /* ignore unreadable variant */ }
      }
    }
  }

  if (hydrateDir && existsSync(hydrateDir)) {
    const reportPath = join(hydrateDir, 'report.json');
    if (existsSync(reportPath)) {
      try {
        const report = JSON.parse(readFileSync(reportPath, 'utf8')) as {
          rows?: { i: number; id: string; key: string; ok?: boolean; startFingerprint?: string; wallMs?: number; ticks?: number; deps?: Deps }[];
        };
        const mtimeMs = statSync(reportPath).mtimeMs;
        for (const row of report.rows ?? []) {
          if (!row?.ok || typeof row.key !== 'string') continue;
          const endSave = join(hydrateDir, `${String(row.i).padStart(2, '0')}-${row.id}.sav`);
          if (!existsSync(endSave)) continue;
          const rMatch = row.deps ? depsMatch(repoRoot, row.deps) : true;
          record(row.key, typeof row.startFingerprint === 'string' ? row.startFingerprint : undefined, {
            endSave,
            wallMs: segmentWeightMs(row, DEFAULT_MISS_WALL_MS),
            mtimeMs,
            row: row as Record<string, unknown>,
            depsMatch: rMatch,
          });
        }
      } catch { /* ignore unreadable report */ }
    }
  }

  return { byKeyFp, byKey };
}

/** Removes any temporary `.guess-hint` variant directories written for cross-caseHash speculation. */
export function cleanGuessHints(cacheDir = DEFAULT_CACHE_DIR): number {
  let removed = 0;
  if (!existsSync(cacheDir)) return removed;
  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const entryPath = join(cacheDir, entry.name);
    for (const variant of readdirSync(entryPath, { withFileTypes: true })) {
      if (!variant.isDirectory()) continue;
      const vdir = join(entryPath, variant.name);
      if (existsSync(join(vdir, GUESS_HINT_MARKER))) {
        rmSync(vdir, { recursive: true, force: true });
        removed++;
      }
    }
  }
  return removed;
}

/**
 * Seeds deliberately-stale guess-hint variants under the current `caseHash` from previous passing runs' `end.sav`
 * files when an engine/patch/harness edit rotated `caseHash`. Because `deps.json` names `__guess_hint__/never-exists`,
 * `findVariant()` ALWAYS rejects these hints (zero false hits), while `newestVariant()` in `route-chain.ts --guess-slice`
 * uses their `end.sav` and `wallMs` to fan out all missed segments across parallel runners.
 */
export function seedStaleGuessEntries(opts: {
  route: Route;
  lastIdx: number;
  sets: readonly string[];
  cacheDir: string;
  repoRoot: string;
  emptySave: string;
  hashByKey: (key: string) => string | undefined;
  hydrateDir?: string;
}): number {
  const { byKeyFp, byKey } = indexPreviousSaves(opts.cacheDir, opts.repoRoot, opts.hydrateDir);
  if (!byKey.size) return 0;
  let start = opts.emptySave;
  let seeded = 0;
  for (let i = 0; i <= opts.lastIdx; i++) {
    const segKey = segmentKey(opts.route, i);
    const caseHash = opts.hashByKey(segKey);
    if (!caseHash) break;
    const fp = fingerprintOf(start);
    const entryDir = join(opts.cacheDir, cacheKey(caseHash, fp, opts.sets));
    const existing = findVariant(opts.repoRoot, entryDir, ['row.json', 'end.sav'])
      ?? newestVariant(entryDir, ['row.json', 'end.sav']);
    if (existing) {
      start = join(existing, 'end.sav');
      continue;
    }
    const exactMatch = byKeyFp.get(`${segKey}\0${fp}`);
    const prev = exactMatch ?? byKey.get(segKey);
    if (!prev || !existsSync(prev.endSave)) break;
    const hintMeta: GuessHintMeta = {
      prevCaseHash: typeof prev.row.caseHash === 'string' ? prev.row.caseHash : null,
      prevDepsMatch: prev.depsMatch,
      exactStartMatch: Boolean(exactMatch),
    };
    const vdir = storeVariant(entryDir, GUESS_HINT_DEPS, 'loaded', dir => {
      copyFileSync(prev.endSave, join(dir, 'end.sav'));
      writeFileSync(join(dir, 'row.json'), JSON.stringify({ ...prev.row, wallMs: prev.wallMs }, null, 1));
      writeFileSync(join(dir, GUESS_HINT_MARKER), JSON.stringify(hintMeta));
    });
    seeded++;
    start = join(vdir, 'end.sav');
  }
  return seeded;
}

/** Walks the segment cache identically to route-chain.ts to count exact hits and speculatable misses. */
export async function analyzeRouteCache(opts: {
  routeName: string;
  seed: number;
  args: ParsedRouteArgs;
  cacheDir?: string;
  hydrateDir?: string;
  repoRoot?: string;
  seedGuesses?: boolean;
  caseHashOf?: (key: string) => string | undefined;
}): Promise<RouteCachePlan & { seededGuesses: number }> {
  const base = ROUTES[opts.routeName] as Route | undefined;
  if (!base) throw new Error(`unknown route ${opts.routeName}`);
  // The span route that route-chain.ts plays for these arguments (route-cases.ts chainRoute).
  const setVars = Object.fromEntries(opts.args.sets.map(kv => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));
  const route = chainRoute(base, { from: opts.args.from, to: opts.args.to }, { ...process.env, ...setVars });
  const cacheDir = opts.cacheDir ?? DEFAULT_CACHE_DIR;
  const baseRoot = opts.repoRoot ?? root;
  const firstIdx = opts.args.from ? segmentOfRow(route, opts.args.from, true) : 0;
  const lastIdx = opts.args.to ? segmentOfRow(route, opts.args.to) : route.segments.length - 1;
  if (firstIdx < 0) throw new Error(`unknown --from segment ${opts.args.from}`);
  if (lastIdx < 0 || lastIdx < firstIdx) throw new Error(`invalid --to segment ${opts.args.to}`);
  const expected = lastIdx - firstIdx + 1;

  if (opts.args.noCache) {
    return {
      route: opts.routeName,
      seed: opts.seed,
      expected,
      valid: 0,
      prefixesValid: false,
      speculated: 0,
      guessableCount: 0,
      missedWallMs: 0,
      guessableWallMs: 0,
      hasUpstreamCodeMiss: false,
      allCached: false,
      needEngine: true,
      seededGuesses: 0,
    };
  }

  // Apply seed and --set env before computing bench case hashes, matching route-chain.ts chainTools().
  const prevEnv = new Map<string, string | undefined>();
  const setEnv = (k: string, v: string) => {
    if (!prevEnv.has(k)) prevEnv.set(k, process.env[k]);
    process.env[k] = v;
  };
  for (const k of ['IRONMAN_PUBLIC_PLAN', 'IRONMAN_PLAN_ACCOUNT']) {
    if (process.env[k] === '') {
      prevEnv.set(k, '');
      delete process.env[k];
    }
  }
  setEnv('BENCH_SEED', String(opts.seed));
  setEnv('BENCH_LOCKSTEP', '1');
  setEnv('BENCH_ALL', '1');
  // routeCases builds the same span route as route-chain.ts gives its bench children.
  if (opts.args.from) setEnv('ROUTE_CHAIN_FROM', opts.args.from);
  if (opts.args.to) setEnv('ROUTE_CHAIN_TO', opts.args.to);
  for (const kv of opts.args.sets) {
    const eq = kv.indexOf('=');
    setEnv(kv.slice(0, eq), kv.slice(eq + 1));
  }

  try {
    let hashByKey: (key: string) => string | undefined;
    if (opts.caseHashOf) {
      hashByKey = opts.caseHashOf;
    } else {
      const [{ computeCaseHashWith }, { benchCases, BENCH_JOB_FILES }, { PRESETS }] = await Promise.all([
        import('../scripts/measure/bench-exec'),
        import('../scripts/measure/aio-bench-cases'),
        import('../packages/practice/src/presets'),
      ]);
      const cases = new Map(benchCases().map(c => [c.key, c]));
      const caseHashEnv = {
        seed: opts.seed,
        runs: Number(process.env.BENCH_RUNS ?? 1),
        timeout: Number(process.env.BENCH_TIMEOUT_MS ?? 600_000),
        setKeys: [] as string[],
        presets: PRESETS,
        sharedJobFiles: BENCH_JOB_FILES,
      };
      // Exact same closure:false case hash computed by scripts/measure/route-chain.ts chainTools().
      hashByKey = key => {
        const c = cases.get(key);
        return c ? computeCaseHashWith(c, caseHashEnv, { closure: false }) : undefined;
      };
    }

    if (opts.hydrateDir && existsSync(opts.hydrateDir)) {
      hydrateCacheFromManifestDir(opts.hydrateDir, route, {
        rootDir: baseRoot,
        cacheDir,
        sets: opts.args.sets,
        caseHashOf: hashByKey,
      });
    }

    const emptySave = join(baseRoot, '.practice', 'route-chain', '.plan-empty.sav');
    mkdirSync(join(baseRoot, '.practice', 'route-chain'), { recursive: true });
    if (!existsSync(emptySave)) appendFileSync(emptySave, '');

    let seededGuesses = 0;
    if (opts.seedGuesses && !opts.args.noSpeculate) {
      seededGuesses = seedStaleGuessEntries({
        route,
        lastIdx,
        sets: opts.args.sets,
        cacheDir,
        repoRoot: baseRoot,
        emptySave,
        hashByKey,
        hydrateDir: opts.hydrateDir,
      });
    }

    let start = emptySave;
    const steps: { i: number; caseHash: string; valid: string | undefined; stale: string | undefined }[] = [];
    for (let i = 0; i <= lastIdx; i++) {
      const caseHash = hashByKey(segmentKey(route, i));
      if (!caseHash) break;
      const key = cacheKey(caseHash, fingerprintOf(start), opts.args.sets);
      const entryDir = join(cacheDir, key);
      const valid = findVariant(baseRoot, entryDir, ['row.json', 'end.sav']);
      const stale = valid ? undefined : newestVariant(entryDir, ['row.json', 'end.sav']);
      steps.push({ i, caseHash, valid, stale });
      const next = valid ?? stale;
      if (!next) break;
      start = join(next, 'end.sav');
    }

    const prefixesValid = steps.filter(s => s.i < firstIdx).length === firstIdx
      && steps.filter(s => s.i < firstIdx).every(s => Boolean(s.valid));
    const inRange = steps.filter(s => s.i >= firstIdx && s.i <= lastIdx);
    const validCount = inRange.filter(s => Boolean(s.valid)).length;
    const speculatedIndices = speculationPlan(steps).filter(idx => steps[idx]!.i >= firstIdx && steps[idx]!.i <= lastIdx);
    const hasSetArgs = opts.args.sets.length > 0;
    let seenCodeMiss = false;
    let missedWallMs = 0;
    let guessableCount = 0;
    let guessableWallMs = 0;
    for (const idx of speculatedIndices) {
      const step = steps[idx]!;
      const wall = readWallMsFromVariant(step.stale);
      missedWallMs += wall;
      if (!seenCodeMiss) {
        guessableCount++;
        guessableWallMs += wall;
      }
      if (isStepCodeChangeMiss(step, hasSetArgs)) {
        seenCodeMiss = true;
      }
    }
    // route-chain.ts runs every segment from --from on again, cached or not, so --from needs the engine like --verify.
    const allCached = !opts.args.verify && !opts.args.from && prefixesValid && validCount === expected && speculatedIndices.length === 0;
    return {
      route: opts.routeName,
      seed: opts.seed,
      expected,
      valid: validCount,
      prefixesValid,
      speculated: speculatedIndices.length,
      guessableCount,
      missedWallMs,
      guessableWallMs,
      hasUpstreamCodeMiss: seenCodeMiss,
      allCached,
      needEngine: !allCached,
      seededGuesses,
    };
  } finally {
    for (const [k, v] of prevEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export type GhRunner = (args: string[]) => { status: number | null; stdout: string };

/** Returns true when local cache is missing or has stale segments that can be hydrated from master's manifest. */
export function needsMasterHydration(
  plan: Pick<RouteCachePlan, 'prefixesValid' | 'valid' | 'expected'>,
  args: Pick<ParsedRouteArgs, 'noCache' | 'from'>,
): boolean {
  if (args.noCache) return false;
  if (!plan.prefixesValid) return true;
  return !args.from && plan.valid < plan.expected;
}

function tryDownloadRunArtifact(opts: {
  slug: string;
  runId: number | string;
  route: string;
  seed: number;
  outDir: string;
  gh: GhRunner;
}): string | null {
  const artRes = opts.gh(['api', `repos/${opts.slug}/actions/runs/${opts.runId}/artifacts?per_page=100`]);
  if (artRes.status !== 0) return null;
  let artifacts: { name: string; expired: boolean }[];
  try {
    artifacts = (JSON.parse(artRes.stdout) as { artifacts: { name: string; expired: boolean }[] }).artifacts ?? [];
  } catch {
    return null;
  }
  const match = artifacts.find(a => {
    if (a.expired) return false;
    const parsed = parseArtifactName(a.name);
    return parsed !== null && parsed.route === opts.route && parsed.seed === opts.seed;
  });
  if (!match) return null;
  rmSync(opts.outDir, { recursive: true, force: true });
  mkdirSync(opts.outDir, { recursive: true });
  const dl = opts.gh(['run', 'download', String(opts.runId), '--repo', opts.slug, '--name', match.name, '--dir', opts.outDir]);
  if (dl.status !== 0) {
    rmSync(opts.outDir, { recursive: true, force: true });
    return null;
  }
  const seedDir = join(opts.outDir, `seed-${opts.seed}`);
  return existsSync(seedDir) ? seedDir : opts.outDir;
}

function queryPassingDispatchRuns(slug: string, gh: GhRunner, branch?: string): { id: number; display_title: string }[] {
  const query = branch
    ? `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&status=success&per_page=40`
    : `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&status=success&per_page=40`;
  const runsRes = gh(['api', query]);
  if (runsRes.status !== 0) return [];
  try {
    return (JSON.parse(runsRes.stdout) as { workflow_runs: { id: number; display_title: string }[] }).workflow_runs ?? [];
  } catch {
    return [];
  }
}

/** Downloads an explicit `--hydrate-run` or the latest passing `master` (or any-branch fallback) artifact for `(route, seed)`. */
export function downloadMasterHydrationArtifact(opts: {
  route: string;
  seed: number;
  outDir: string;
  branch?: string;
  runId?: string;
  repo?: string;
  cacheDir?: string;
  gh?: GhRunner;
}): string | null {
  const slug = opts.repo ?? process.env.GITHUB_REPOSITORY;
  if (!slug || (!opts.gh && !process.env.GH_TOKEN && !process.env.GITHUB_TOKEN)) return null;
  const branch = opts.branch ?? 'master';
  const gh: GhRunner = opts.gh ?? (args => spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true }));
  if (opts.runId) {
    return tryDownloadRunArtifact({ slug, runId: opts.runId, route: opts.route, seed: opts.seed, outDir: opts.outDir, gh });
  }
  const titlePrefix = `CI route=${opts.route} `;
  const checked = new Set<number>();
  for (const runs of [queryPassingDispatchRuns(slug, gh, branch), queryPassingDispatchRuns(slug, gh)]) {
    for (const run of runs) {
      if (checked.has(run.id)) continue;
      checked.add(run.id);
      if (!run.display_title?.startsWith(titlePrefix)) continue;
      const downloaded = tryDownloadRunArtifact({ slug, runId: run.id, route: opts.route, seed: opts.seed, outDir: opts.outDir, gh });
      if (downloaded) return downloaded;
    }
  }
  return null;
}

function writeGhOutputs(pairs: Record<string, string>, emitGh: boolean): void {
  for (const [k, v] of Object.entries(pairs)) console.log(`${k}=${v}`);
  if (emitGh && process.env.GITHUB_OUTPUT) {
    const body = Object.entries(pairs).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
    appendFileSync(process.env.GITHUB_OUTPUT, body);
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const flagVal = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const hasFlag = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };

  const emitGh = hasFlag('--github-output');
  const planMode = hasFlag('--plan');
  const parallelCheckpoints = hasFlag('--parallel-checkpoints');
  const seedGuessesMode = hasFlag('--seed-guesses');
  const checkMode = hasFlag('--check-cached');
  const hydrateMode = hasFlag('--hydrate');
  const routeName = (argv.shift() ?? '').trim();
  if (!/^[a-z0-9-]+$/.test(routeName)) throw new Error(`route_chain must match ^[a-z0-9-]+$, got: ${routeName}`);

  if (hydrateMode) {
    const seed = Number(flagVal('--seed') ?? '7');
    const outDir = resolve(flagVal('--out') ?? join(root, '.practice', 'route-chain', `hydrate-s${seed}`));
    const branch = flagVal('--branch') ?? 'master';
    const rawArgs = flagVal('--args') ?? '';
    const args = parseRouteArgs(rawArgs);
    const plan = args.noCache ? null : await analyzeRouteCache({ routeName, seed, args, seedGuesses: false });
    const diagnostic = args.noCache && args.trace && args.hydrateRun && args.sets.includes('IRONMAN_AUDIT_SAVES=1');
    const hydrated = diagnostic || (plan && needsMasterHydration(plan, args))
      ? downloadMasterHydrationArtifact({ route: routeName, seed, outDir, branch, runId: args.hydrateRun })
      : null;
    writeGhOutputs({ hydrate_dir: hydrated ?? '' }, emitGh);
    process.exit(0);
  }

  const args = parseRouteArgs(flagVal('--args'));
  const hydrateDir = flagVal('--hydrate-dir') || undefined;

  if (planMode) {
    const seeds = parseSeeds(flagVal('--seeds'));
    const primarySeed = seeds[0]!;
    const plan = await analyzeRouteCache({ routeName, seed: primarySeed, args, hydrateDir, seedGuesses: true });
    const slices = planSlicesForMode({
      plan,
      seedCount: seeds.length,
      args,
      parallelCheckpoints,
    });
    const matrix = buildGuessMatrix(seeds, slices);
    writeGhOutputs({
      primary_seed: String(primarySeed),
      expected: String(plan.expected),
      valid: String(plan.valid),
      speculated: String(plan.speculated),
      guessable_count: String(plan.guessableCount),
      missed_wall_ms: String(plan.missedWallMs),
      guessable_wall_ms: String(plan.guessableWallMs),
      has_upstream_code_miss: plan.hasUpstreamCodeMiss ? 'true' : 'false',
      parallel_checkpoints: parallelCheckpoints ? 'true' : 'false',
      seeded_guesses: String(plan.seededGuesses),
      slices: String(slices),
      has_slices: slices > 0 ? 'true' : 'false',
      matrix: JSON.stringify(matrix),
    }, emitGh);
    process.exit(0);
  }

  if (seedGuessesMode) {
    const seed = Number(flagVal('--seed') ?? '7');
    const plan = await analyzeRouteCache({ routeName, seed, args, hydrateDir, seedGuesses: true });
    writeGhOutputs({
      expected: String(plan.expected),
      valid: String(plan.valid),
      speculated: String(plan.speculated),
      seeded_guesses: String(plan.seededGuesses),
    }, emitGh);
    process.exit(0);
  }

  if (checkMode) {
    const seed = Number(flagVal('--seed') ?? '7');
    const plan = await analyzeRouteCache({ routeName, seed, args, hydrateDir, seedGuesses: false });
    writeGhOutputs({
      expected: String(plan.expected),
      valid: String(plan.valid),
      speculated: String(plan.speculated),
      all_cached: plan.allCached ? 'true' : 'false',
      need_engine: plan.needEngine ? 'true' : 'false',
    }, emitGh);
    process.exit(0);
  }

  throw new Error('usage: bun tools/route-chain-plan.ts --plan|--seed-guesses|--check-cached|--hydrate <route> ...');
}
