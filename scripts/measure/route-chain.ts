// Run a route (scripts/measure/route-cases.ts) as a chain of lockstep bench segments on one account. Each segment
// starts from the exact logout save of the segment before it (BENCH_START_SAVE) and leaves its own (BENCH_END_SAVE).
// The route's time is the server's logged-in clock: Player.playtime in the save goes up by one each tick the account
// is online, so a segment's ticks are its end playtime minus its start playtime, and the last save's playtime is the
// whole chain.
//
// A segment's result is cached under its bench case hash (script, arguments, seed, harness and the worker's import
// closure) plus the fingerprint of its start save (player-save.ts saveFingerprint). A change to segment k reruns k; a
// later segment reruns only when k ends in a different state. --verify reruns every segment and checks it ends in
// the cached state.
//
// One independent stage from a traced session: --probe smith-15-unlock --hydrate-from <seed directory> --seed 9
// The same stage stopped at logged-in tick n and entered again: --cut-tick <n> [--cut-crash] [--cut-tasks <k>] (cut-row.ts)
// The same stage with the failed tries of a live account: --cut-live <account>[@<percent>] (cut-row.ts)
// The same stage from a given save, which can hold the row half done: --start-save <file> (secondStart)
// The same stage with the goods of a live account: --goods <id>, and the goods in ROUTE_GOODS (live-goods.ts)
// Usage: bun scripts/measure/route-chain.ts [route] [--seed n | --seeds 7,8,9 [--seed-jobs n]] [--from <id>] [--to <id>]
//          [--no-cache] [--verify] [--trace] [--no-speculate] [--fast-sim] [--guess-slice i/n] [--set KEY=value]...
// --from reruns from that segment on and takes the segments before it from the cache (they must be there); --trace
// keeps the engine's per-tick world hash and action log of each segment it runs (trace-diff.ts compares two).
// A session rehearsal that stops plays the failed row once more from the save of its last logout and prints
// ROUTE_CHAIN_SECOND_START. The verdict stays "stopped".
// A segment of the Ironman plan route plays the rows of one live-runner login in one session (ironman-plan-route.ts);
// --to and --from bound that span as they bound a live-runner invocation.
// Prints ROUTE_CHAIN_SEGMENT, ROUTE_CHAIN_ROW (the ticks of each plan row) and ROUTE_CHAIN_RESULT lines, which hosted
// job logs keep, and writes .practice/route-chain/<route>/seed-<n>/report.json.
// ROUTE_CHAIN_SPECULATE=n (one seed at a time, with the cache) first runs the segments the cache misses n at a time,
// each from the start state the cache guesses for it (speculate below), then walks the chain as above. Engines side by
// side can change a result: a route plan with a wall-clock budget can give up under the load, so CI runs one engine a
// runner instead. --guess-slice i/n runs only slice i of n of those segments, one at a time, writes the variant folders
// it stored to seed-<n>/guess-stored.txt and exits; CI's route-chain-guess jobs run the slices on n runners and the
// route-chain job adds their folders to its cache before the chain walk.
import { watchEvents } from '../../packages/practice/src/world-events';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { ironmanOfSave, parsePracticeSave, saveClock, saveFingerprint, withIronmanBlock, withSavePlaytime } from '../../packages/core/src/player-save';
import { floorGB, freeGB, unitsThatFit } from '../../packages/core/src/heavy-admission';
import { LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { writePracticeShops, type PracticeShops } from '../../packages/core/src/shop-memory';
import { killTree } from '../../packages/core/src/proc';
import { BENCH_CASE_GB } from './bench-start-check';
import { liveStopLine, liveStops, type LiveStop } from './live-entries';
import { decodeGoods, goodsOfSave, goodsWithout, questsOfSave, withGoods, writeSeenGoods } from './live-goods';
import { probeSetsOk } from './route-probe';
export { PROBE_SETS, probeSetsOk } from './route-probe';
import { digestFiles, fileDigest, findVariant, newestVariant, pruneCache, segmentDeps, storeVariant, type Deps, type DepSource } from './dep-cache';
import { planStages } from '../ironman-live-run/plan-stages';
import { chainRoute, ROUTES, routeCases, segmentKey, segmentOfRow, type Route } from './route-cases';
import { buildRouteManifest, canHydrateSegment, normalizeSets, ROUTE_MANIFEST_FILE, segmentSignature, type RouteManifest, type SegmentManifest } from './route-manifest';

const root = resolve(import.meta.dir, '..', '..');
const OUT_ROOT = process.env.ROUTE_CHAIN_OUT ?? '.practice/route-chain';
const CACHE_ROOT = process.env.ROUTE_CHAIN_CACHE ?? join(OUT_ROOT, 'cache');
// Entries keyed on the files each segment loaded (dep-cache.ts). Other folders under CACHE_ROOT hold the older
// whole-closure entries, which no key reaches any more.
const CACHE_DIR = join(CACHE_ROOT, 'loaded');
const CACHE_MAX_AGE_MS = 14 * 24 * 3600_000;
// The code of the shared route service runs outside the worker's processes (dep-cache.ts segmentDeps).
const ROUTE_SERVICE_ENTRIES = ['packages/core/src/route-service.ts', 'packages/core/src/route-worker.ts'];

function pruneRouteCache(): void {
  try {
    if (!existsSync(CACHE_ROOT)) return;
    for (const name of readdirSync(CACHE_ROOT)) if (name !== 'loaded') rmSync(join(CACHE_ROOT, name), { recursive: true, force: true });
    pruneCache(CACHE_DIR, CACHE_MAX_AGE_MS);
  } catch { /* a seed beside this one pruned the same folder */ }
}

// The per-tick kinds of a LEDGER line (packages/core/src/ledger.ts formatLedger).
const KINDS = ['xp', 'inventory', 'move', 'anim', 'dialog', 'stun', 'idle', 'standStill'] as const;
type Ledger = Record<(typeof KINDS)[number], number> & { ticks: number; idleBy: Record<string, number> };

export type SegmentRow = {
  i: number; id: string; key: string; ok: boolean; cached: boolean;
  ticks: number | null; startPlaytime: number; endPlaytime: number | null;
  startFingerprint: string; endFingerprint: string | null;
  ledger: Ledger | null; wallMs: number; result: string | null; caseHash: string;
  // Not ok, but each row ended after an escape or a death (RouteSegment.finished): the chain goes on from its save.
  escaped?: boolean;
  // The files the cached result depends on: the files the run loaded, or the static closure when the record was
  // incomplete (dep-cache.ts segmentDeps).
  deps?: { source: DepSource; files: number };
  // The logged-in ticks of each plan row the segment played (sessionRowTicks).
  rows?: RowTicks[];
};

/** The class of a chain run. Only `green` is a proof: `escaped` played each row, but left a fight for its life or died. */
export function routeVerdict(rows: readonly Pick<SegmentRow, 'ok' | 'escaped'>[], count: number): 'green' | 'escaped' | 'stopped' {
  if (!rows.length || rows.length !== count || rows.some(r => !r.ok && !r.escaped)) return 'stopped';
  return rows.every(r => r.ok) ? 'green' : 'escaped';
}

/** The row of a stopped session played once more (secondStart). It is a number beside the verdict and changes no verdict. */
export type SecondStart = { row: string; goesOn: boolean; escaped: boolean; ticks: number | null; result: string | null };

/** The row in which a session stopped: the first one with no checkpoint. */
export const stoppedRow = (log: string, rows: readonly string[], start: number): string | undefined => {
  const progress = failedSessionProgress(log, rows, start);
  return progress?.active ?? rows[progress?.checkpoints ?? 0];
};

/** What the probe of a second start printed. A row that ended after an escape goes on too. */
export function secondStartOf(row: string, out: string): SecondStart {
  const line = /^AUDIT_STAGE (\{.*\})\r?$/m.exec(out)?.[1];
  const r = line ? JSON.parse(line) as SegmentRow : null;
  return { row, goesOn: !!r && (r.ok || !!r.escaped), escaped: !!r?.escaped, ticks: r?.ticks ?? null, result: (r?.result ?? out.trim().split('\n').at(-1) ?? '').slice(0, 300) || null };
}

export type RowTicks = { row: string; ticks: number; carried: boolean; logins: number };

/**
 * The logged-in ticks of each row of a passed segment. A segment that plays several rows in one login prints a
 * SESSION_CHECKPOINT line at each row receipt (run-module.ts practiceSession) with the engine's playtime: a row runs
 * from the checkpoint before it (the segment start for the first row) to its own, and the last row to the segment's
 * end save, past its logout. Null when a row has no checkpoint.
 */
export function sessionRowTicks(log: string, rows: readonly string[], startPlaytime: number, endPlaytime: number): RowTicks[] | null {
  if (rows.length === 1) return [{ row: rows[0]!, ticks: endPlaytime - startPlaytime, carried: false, logins: 1 }];
  const marks = new Map<string, { playtime: number; carried: boolean; logins: number }>();
  for (const m of log.matchAll(/^SESSION_CHECKPOINT (\{.*\})\r?$/gm)) {
    const c = JSON.parse(m[1]!) as { stage?: string; playtime?: number; carried?: boolean; logins?: number };
    if (c.stage && typeof c.playtime === 'number') marks.set(c.stage.replace(/^plan-\d+-/, ''), { playtime: c.playtime, carried: c.carried === true, logins: c.logins ?? 0 });
  }
  const out: RowTicks[] = [];
  let at = startPlaytime;
  for (const [i, row] of rows.entries()) {
    const mark = marks.get(row);
    if (!mark) return null;
    const end = i === rows.length - 1 ? endPlaytime : mark.playtime;
    out.push({ row, ticks: end - at, carried: mark.carried, logins: mark.logins });
    at = end;
  }
  return out;
}

// Diagnostics only. A failed multi-row session has no end save and cannot contribute route ticks.
export function failedSessionProgress(log: string, rows: readonly string[], start: number) {
  let index = 0, clock = start, active: string | null = null, receipt = false;
  let tasks = 0, kills = 0, xp = 0;
  for (const line of log.split(/\r?\n/)) {
    const milestone = active === 'slayer-99' && /^MILESTONE slayer task=.+ credited=(\d+) xp=(\d+)$/.exec(line);
    if (milestone) {
      tasks++;
      kills += Number(milestone[1]);
      xp += Number(milestone[2]);
      continue;
    }
    const m = /^(PLAN_ROW_START|STAGE_RECEIPT|SESSION_CHECKPOINT) (.*)$/.exec(line);
    if (!m) continue;
    let data;
    try { data = JSON.parse(m[2]!); } catch { break; }
    const row = rows[index];
    if (!row || typeof data?.stage !== 'string' || data.stage.replace(/^plan-\d+-/, '') !== row) break;
    if (m[1] === 'PLAN_ROW_START') {
      if (active) break;
      active = row;
    } else if (m[1] === 'STAGE_RECEIPT') {
      if (!active || receipt || data.pass !== true) break;
      receipt = true;
    } else {
      if (!receipt || !Number.isSafeInteger(data.playtime) || data.playtime < clock) break;
      clock = data.playtime;
      index++;
      active = null;
      receipt = false;
    }
  }
  return index || active ? {
    complete: false, checkpoints: index, last: rows[index - 1] ?? null,
    checkpointPlaytime: index ? clock : null, active,
    ...(tasks ? { slayerMilestones: { tasks, kills, xp } } : {}),
  } : null;
}

// Sum every LEDGER line of a worker log: a worker that logs in more than once prints one per session.
export function parseLedgers(log: string): Ledger | null {
  const lines = [...log.matchAll(/^LEDGER (ticks=\d+.*)$/gm)].map(m => m[1]!);
  if (!lines.length) return null;
  const sum: Ledger = { ticks: 0, xp: 0, inventory: 0, move: 0, anim: 0, dialog: 0, stun: 0, idle: 0, standStill: 0, idleBy: {} };
  for (const line of lines) {
    const field = (k: string) => Number(new RegExp(`(?:^| )${k}=(\\d+)`).exec(line)?.[1] ?? 0);
    sum.ticks += field('ticks');
    for (const k of KINDS) sum[k] += field(k);
    for (const [, why, n] of (/ idleBy=(\S*)/.exec(line)?.[1] ?? '').matchAll(/([^,:]+):(\d+)/g)) sum.idleBy[why!] = (sum.idleBy[why!] ?? 0) + Number(n);
  }
  return sum;
}

// The ROUTE_CHAIN_VERIFY line of a --verify rerun: the cached row against the rerun's.
export function verifyLine(seed: number, segment: string, before: Pick<SegmentRow, 'ticks' | 'endFingerprint'>, now: Pick<SegmentRow, 'ticks' | 'endFingerprint'>) {
  const same = before.endFingerprint === now.endFingerprint && before.ticks === now.ticks;
  return { seed, segment, same, cached: { ticks: before.ticks, end: before.endFingerprint }, now: { ticks: now.ticks, end: now.endFingerprint } };
}

// The --set values are part of the key: the bench case hash sees them only when the bench itself parses --set.
// A key set twice takes its last value, as the environment does.
export function cacheKey(caseHash: string, startFingerprint: string, sets: readonly string[] = []): string {
  const effective = new Map(sets.map(kv => [kv.split('=')[0]!, kv] as const));
  return createHash('sha256').update(`${caseHash}\0${startFingerprint}\0${[...effective.values()].sort().join('\0')}`).digest('hex').slice(0, 32);
}

const fingerprintOf = (path: string) => {
  const bytes = readFileSync(path);
  if (bytes.length < 2) return { fingerprint: 'new-account', playtime: 0 };
  const clock = saveClock(bytes);
  return { fingerprint: saveFingerprint(parsePracticeSave(bytes), clock.energy), playtime: clock.playtime };
};

// Hydrates segment variants from an earlier run's seed artifact directory (which can come from another branch,
// bypassing GitHub Actions' branch-scoped cache) into `cacheDir`, gated on matching DEP_CACHE_VERSION,
// SAVE_FINGERPRINT_VERSION, caseHash, startFingerprint, and every segment dependency file digest.
export function hydrateCacheFromManifestDir(
  manifestDir: string,
  route: Route,
  opts: {
    cacheDir?: string;
    sets?: readonly string[];
    caseHashOf: (key: string) => string | undefined;
    rootDir?: string;
  },
): number {
  const manifestPath = join(manifestDir, ROUTE_MANIFEST_FILE);
  if (!existsSync(manifestPath)) return 0;
  let manifest: RouteManifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as RouteManifest; } catch { return 0; }
  // caseHash leaves out --set keys outside the hashed env allowlist, but the cache key below names every --set.
  if (JSON.stringify(manifest.sets ?? []) !== JSON.stringify(normalizeSets(opts.sets ?? []))) return 0;
  const reportPath = join(manifestDir, 'report.json');
  const reportRows: SegmentRow[] = existsSync(reportPath)
    ? ((JSON.parse(readFileSync(reportPath, 'utf8')) as { rows?: SegmentRow[] }).rows ?? [])
    : [];
  const rootDir = opts.rootDir ?? root;
  const cacheDir = opts.cacheDir ?? CACHE_DIR;
  const sets = opts.sets ?? [];
  const digestOf = (rel: string) => fileDigest(rootDir, rel);
  let hydrated = 0;
  let startFingerprint = 'new-account';
  for (let i = 0; i < route.segments.length; i++) {
    const seg = route.segments[i]!, key = segmentKey(route, i);
    const caseHash = opts.caseHashOf(key);
    if (!caseHash) break;
    const matched = canHydrateSegment(manifest, key, caseHash, startFingerprint, digestOf);
    if (!matched || !matched.endFingerprint) break;
    const name = `${String(i).padStart(2, '0')}-${seg.id}`;
    const savPath = join(manifestDir, `${name}.sav`);
    if (!existsSync(savPath)) break;
    const entryDir = join(cacheDir, cacheKey(caseHash, startFingerprint, sets));
    if (!findVariant(rootDir, entryDir, ['row.json', 'end.sav'])) {
      const rowFromReport = reportRows.find(r => r.i === i && r.key === key);
      const row: SegmentRow = rowFromReport ?? {
        i, id: seg.id, key, ok: true, cached: false, ticks: matched.ticks, startPlaytime: 0, endPlaytime: matched.ticks,
        startFingerprint: matched.startFingerprint, endFingerprint: matched.endFingerprint, ledger: null, wallMs: 0,
        result: null, caseHash, deps: { source: matched.depSource, files: Object.keys(matched.deps).length },
      };
      const logPath = join(manifestDir, `${name}.log`);
      const modPath = join(manifestDir, `${name}.modules.json`);
      storeVariant(entryDir, matched.deps, matched.depSource, dir => {
        copyFileSync(savPath, join(dir, 'end.sav'));
        writeFileSync(join(dir, 'worker.log'), existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
        if (existsSync(modPath)) copyFileSync(modPath, join(dir, 'modules.json'));
        writeFileSync(join(dir, 'row.json'), JSON.stringify(row, null, 1));
      });
      hydrated++;
    }
    startFingerprint = matched.endFingerprint;
  }
  return hydrated;
}

type ChainOpts = { from?: string; to?: string; cache: boolean; verify: boolean; trace: boolean; sets: string[]; hydrateFrom?: string; parallelCheckpoints?: boolean; probeFile?: string; secondStart?: boolean; deadline?: number };
type BenchResult = { ok: boolean; savedTicks?: number; endPlaytime?: number; endFingerprint?: string; endSettled?: boolean; result: string | null };

// The bench environment of a chain, and the bench modules it reads, loaded once.
export async function chainTools(seed: number, sets: readonly string[]) {
  if (process.env.IRONMAN_PUBLIC_PLAN === '') delete process.env.IRONMAN_PUBLIC_PLAN;
  if (process.env.IRONMAN_PLAN_ACCOUNT === '') delete process.env.IRONMAN_PLAN_ACCOUNT;
  process.env.BENCH_SEED = randomSeed(seed);
  process.env.BENCH_LOCKSTEP = '1';
  process.env.BENCH_ALL = '1';
  const setKeys = sets.map(kv => kv.split('=')[0]!);
  for (const kv of sets) { const [k, ...v] = kv.split('='); process.env[k!] = v.join('='); }
  // The warm pool (createWarmSegmentPool) sets bench variables such as RANDOM_EVENTS and SIM_LOCKSTEP in this process
  // when its first segment runs. Hash every segment on the environment as it stands here, so a segment keys the same
  // before and after the pool starts, and the same as in a fresh run.
  const hashEnv: Readonly<Record<string, string | undefined>> = { ...process.env };
  const { computeCaseHash } = await import('./aio-practice-bench');
  const {
    benchHarnessFiles, caseClosureFiles, entryClosureFiles, isHashableEnvKey, resolveCaseEntries,
    vendorWorkingTreeDigest,
  } = await import('./bench-exec');
  // The route catalogue is the same source the bench appends to its full suite.
  const cases = new Map(routeCases().map(c => [c.key, c]));
  type Case = BenchCase;
  const computeDeps = (c: Case, modules: string): { deps: Deps; depSource: DepSource } => {
    const recorded = existsSync(modules) ? JSON.parse(readFileSync(modules, 'utf8')) as string[] : null;
    const d = segmentDeps(
      recorded,
      resolveCaseEntries(c),
      () => caseClosureFiles(c),
      () => entryClosureFiles(ROUTE_SERVICE_ENTRIES),
      entries => entryClosureFiles(entries),
    );
    return { deps: digestFiles(root, d.files), depSource: d.source };
  };
  // The files a stored result depends on (dep-cache.ts segmentDeps), and the store of one passed result.
  const store = (entryDir: string, c: Case, endSave: string, text: string, modules: string, row: SegmentRow): { variantDir: string; deps: Deps; depSource: DepSource } => {
    const { deps, depSource } = computeDeps(c, modules);
    row.deps = { source: depSource, files: Object.keys(deps).length };
    const variantDir = storeVariant(entryDir, deps, depSource, dir => {
      copyFileSync(endSave, join(dir, 'end.sav'));
      writeFileSync(join(dir, 'worker.log'), text);
      if (existsSync(modules)) copyFileSync(modules, join(dir, 'modules.json'));
      writeFileSync(join(dir, 'row.json'), JSON.stringify(row, null, 1));
    });
    return { variantDir, deps, depSource };
  };
  return {
    cases,
    computeDeps,
    store,
    caseHashOf: (c: Case) => computeCaseHash(c, hashEnv, { closure: false }),
    manifestMeta: () => ({
      harness: digestFiles(root, benchHarnessFiles()),
      vendorTreeDigest: vendorWorkingTreeDigest(),
      env: Object.entries(hashEnv)
        .filter((e): e is [string, string] => e[1] !== undefined && isHashableEnvKey(e[0], setKeys))
        .sort(([a], [b]) => a.localeCompare(b)),
    }),
  };
}

// Resets an idle warm practice engine via POST /reset, retrying HTTP 409 (world busy while a companion finishes logout)
// briefly before failing closed so the caller cleanly falls back to a cold engine restart.
export async function resetWarmEngine(
  savePort: number,
  opts?: {
    maxAttempts?: number;
    retryMs?: number;
    timeoutMs?: number;
    fetchFn?: (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json?: () => Promise<unknown> }>;
    sleep?: (ms: number) => Promise<unknown>;
  },
): Promise<{ ok: boolean; resetMs?: number; attempts: number }> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 20);
  const retryMs = opts?.retryMs ?? 50;
  const timeoutMs = opts?.timeoutMs ?? 10_000;
  const fetchFn = opts?.fetchFn ?? ((url, init) => fetch(url, init));
  const sleep = opts?.sleep ?? ((ms: number) => Bun.sleep(ms));
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchFn(`http://127.0.0.1:${savePort}/reset`, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        let resetMs: number | undefined;
        try {
          const body = await res.json?.() as { resetMs?: number } | undefined;
          if (typeof body?.resetMs === 'number') resetMs = body.resetMs;
        } catch { /* optional body */ }
        return { ok: true, resetMs, attempts: attempt };
      }
      if (res.status === 409 && attempt < maxAttempts) {
        await sleep(retryMs);
        continue;
      }
      return { ok: false, attempts: attempt };
    } catch {
      return { ok: false, attempts: attempt };
    }
  }
  return { ok: false, attempts: maxAttempts };
}

export const shouldUseWarmSegments = (traceDir: string | null, env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
  !traceDir && env.ROUTE_CHAIN_WARM_REUSE !== '0';

export function pinProbeSettings(sets: string[], span: boolean): void {
  sets.push(span ? 'IRONMAN_SESSION_CHAIN=1' : 'IRONMAN_AUDIT_SAVES=1', 'ROUTE_SERVICE=1', ...['BENCH_TICK_MS', 'SIM_TICK_MS', 'SIM_WAIT_TICK_MS'].map(k => k + '=' + LIVE_TICK_MS));
  if (span && !sets.includes('IRONMAN_ELIGIBLE=1')) sets.push('IRONMAN_ELIGIBLE=1');
  sets.push('BENCH_PACKET_COUNTS=1', 'RANDOM_EVENTS=0');
}

// Bound the whole independent replay. The case's own (possibly shorter) timer still applies.
/** `long`: a cut, live goods, a start save or a whole row with another random seed, which all play a row to its end. */
export function probeDeadline(start: number, limit = '90000', long = false): number {
  if (long) return start + CUT_PROBE_MS;
  const ms = Number(limit);
  if (!Number.isSafeInteger(ms) || ms <= 0) throw Error('Invalid probe BENCH_TIMEOUT_MS');
  return start + Math.min(ms, 90_000);
}

/** The random seed of the world: that of the start save, or another one for a second play from the same save (cut-sweep.ts --random). */
const randomSeed = (seed: number): string => process.env.ROUTE_RNG_SEED ?? String(seed);

/** The shop state of a `.shops.json` file. Full shops and a new clock without one. */
const savedShops = (file?: string): PracticeShops => (file ? JSON.parse(readFileSync(file, 'utf8')) : { remaining: {} });

/** A copy of the start save of a probe with the goods of a live account, which the ROUTE_GOODS word holds. */
function goodsStart(save: string, seed: number, id: string): string {
  const dir = join(OUT_ROOT, 'probes', `seed-${seed}`), copy = join(dir, `goods-${id}.sav`);
  mkdirSync(dir, { recursive: true });
  const goods = decodeGoods(process.env.ROUTE_GOODS ?? '', id);
  const raw = readFileSync(save);
  writeFileSync(copy, withGoods(raw, goods));
  // As in seenStart: an account with an empty bank has seen none.
  if (goods.bank.length) writeSeenGoods(copy, { quests: questsOfSave(raw), ...goods });
  // The empty shops belong to the exact save (shop-memory.ts). A saved run without them starts with full shops.
  const shops = save + '.shops.json';
  writePracticeShops(copy, savedShops(existsSync(shops) ? shops : undefined));
  return copy;
}

/** The start save of a span probe. A session reads the empty shops beside its save, and the row saves of a whole route have
 *  none, so a copy starts with full shops. */
export function spanStart(save: string, seed: number, out = join(OUT_ROOT, 'probes', `seed-${seed}`)): string {
  if (existsSync(save + '.shops.json')) return save;
  const copy = join(out, basename(save));
  mkdirSync(out, { recursive: true });
  writeFileSync(copy, readFileSync(save));
  writePracticeShops(copy, savedShops());
  return copy;
}

/** The start save of a probe with the goods beside it that its account owns. The stage before the row has seen the bank,
 *  and a row with no bank view plans other coin and shop steps. The save of a new account is empty. */
export function seenStart(save: string, seed: number, out = join(OUT_ROOT, 'probes', `seed-${seed}`)): string {
  const raw = readFileSync(save), goods = raw.length ? goodsOfSave(raw) : null, shops = save + '.shops.json';
  if (!goods?.bank.length) return save;
  const copy = join(out, 'seen-' + basename(save));
  mkdirSync(out, { recursive: true });
  writeFileSync(copy, raw);
  writeSeenGoods(copy, { ...goods, quests: questsOfSave(raw) });
  if (existsSync(shops)) writeFileSync(copy + '.shops.json', readFileSync(shops));
  return copy;
}

// A cut stage plays its first entry, the logout and the whole second entry: slayer-99 at 60% is 72,000 ticks. A probe
// with live goods plays the rest of the plan.
const CUT_PROBE_MS = 12 * 60_000;

export async function withinProbeDeadline<T>(deadline: number, run: () => Promise<T>, stop: () => Promise<void>) {
  const left = deadline - Date.now();
  if (left <= 0) throw Error('Probe deadline expired during setup');
  let stopping: Promise<void> | undefined;
  const timer = setTimeout(() => { stopping = stop(); }, left);
  try {
    const result = await run();
    if (stopping || Date.now() >= deadline) throw Error('Probe deadline expired during replay: a probe plays for 90 s, and for 12 minutes with --live-goods. Play a longer row with --live-goods or in the whole route');
    return result;
  } finally {
    clearTimeout(timer);
    await stopping;
  }
}

// Runs the bench case of one segment in a child aio-practice-bench process (used for --trace or ROUTE_CHAIN_WARM_REUSE=0).
// A traced stage keeps its profile, its packet counts and its tick records in its trace folder, which the hosted run
// uploads: tools/ironman-stage-review.ts --measure reads the records (tick-record.ts) of each row from there.
export const traceEnv = (dir: string): Record<string, string> =>
  ({ BENCH_TRACE: dir, BENCH_PROFILE_DIR: dir, TICK_RECORD: '1', TICK_RECORD_DIR: join(dir, 'ticks') });

/** The lines of a bench that belong in the log of the hosted job: where the wall time went, and what the world switches did. */
export const benchLines = (out: string): string[] => out.match(/^(?:AIO_BENCH_(?:PROFILE|TIMING)|WORLD_EVENTS(?:_GAP)?) .*$/gm) ?? [];

async function benchSegmentSubprocess(o: { deadline?: number; key: string; seed: number; sets: readonly string[]; traceDir: string | null; start: string; endSave: string; modules: string; outDir: string; benchOut: string; benchLog: string; force?: boolean; env?: Record<string, string> }) {
  let pid: number | undefined;
  const read = async () => {
    const proc = Bun.spawn(['bun', 'scripts/measure/aio-practice-bench.ts', `^${o.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, '--seed', randomSeed(o.seed), '--parallel', '1', ...(o.traceDir ? ['--profile'] : []), ...(o.force ? ['--force'] : []), ...o.sets.flatMap(s => ['--set', s])], {
      cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true,
      env: { ...process.env, ...o.env, BENCH_START_SAVE: resolve(root, o.start), BENCH_END_SAVE: resolve(root, o.endSave), BENCH_MODULES_OUT: resolve(root, o.modules), BENCH_OUTPUT_DIR: o.outDir, BENCH_OUT: o.benchOut, BENCH_ALL: '1', ...(o.traceDir ? traceEnv(resolve(root, o.traceDir)) : {}) },
    });
    pid = proc.pid;
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    await proc.exited;
    pid = undefined;
    writeFileSync(o.benchLog, out + err);
    return { out, err };
  };
  const { out, err } = o.deadline === undefined ? await read() :
    await withinProbeDeadline(o.deadline, read, async () => { if (pid !== undefined) await killTree(pid); });
  // The bench's own lines (phase times, AIO_BENCH_PROFILE under --trace) say where the segment's wall time went.
  const res = /^AIO_BENCH_RESULT (\{.*\})$/m.exec(out);
  const r = res ? JSON.parse(res[1]!) as BenchResult : undefined;
  const workerLog = join(o.outDir, `${o.key.replace(/[^a-z0-9-]/gi, '_')}.log`);
  const text = existsSync(workerLog) ? readFileSync(workerLog, 'utf8') : out + err;
  return { out, err, r, text, failure: r?.result ?? (res ? null : `bench printed no result: ${(err || out).slice(-400)}`) };
}

type BenchCase = import('./aio-bench-cases').BenchCase;

// Persistent warm-engine segment pool: starts one lockstep engine per slot with save-endpoint.ts preloaded and
// reuses it across sequential segments via POST /reset (~220 ms vs ~2.5 s cold aio-practice-bench + startStack).
// Lazy: starts nothing and performs zero setup when every segment hits the cache.
function createWarmSegmentPool(seed: number, opts: { force?: boolean; slots?: number[] } = {}) {
  const slotPort = (slot: number) => Number(process.env.BENCH_PORT_BASE ?? 21000) + slot * 10;
  const instanceOf = (slot: number) => `aiobench-${slot}`;
  const saveEndpointPath = resolve(root, 'packages/practice/src/save-endpoint.ts');
  const warmBySlot = new Map<number, { engine: Awaited<ReturnType<typeof import('../../packages/practice/src/stack').startStack>>; envKey: string; savePort: number }>();

  let initialized = false;
  let initPromise: Promise<void> | null = null;
  let tracker: ReturnType<typeof import('./bench-stop').runTracker> | null = null;
  let startStackFn: typeof import('../../packages/practice/src/stack').startStack | null = null;
  let stopStackFn: typeof import('../../packages/practice/src/stack').stopStack | null = null;
  let eventFileFn: typeof import('../../packages/practice/src/stack').eventFile | null = null;
  let runBenchCaseFn: typeof import('./bench-exec').runBenchCase | null = null;
  let presets: Record<string, import('../../packages/practice/src/presets').SaveConfig> | null = null;
  let simBenchDirFn: typeof import('../../packages/core/src/practice-paths').simBenchDir | null = null;
  let jobFilesWritten: string[] = [];
  let savedEnv: Record<string, string | undefined> | null = null;
  let fleetWatch: ReturnType<typeof setInterval> | null = null;
  let onSignal: ((sig: NodeJS.Signals) => void) | null = null;

  const ensureInit = async (initialSlot: number) => {
    if (initialized) return;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      const [
        { startStack, stopStack, eventFile },
        { runTracker },
        { runBenchCase },
        { PRESETS },
        { BENCH_JOB_FILES },
        { simBenchDir },
        { killTree },
        { admitStart, START_REFUSED_EXIT, FLEET_STOP_EXIT, fleetStop, liveBotProcs, readFleetFacts },
      ] = await Promise.all([
        import('../../packages/practice/src/stack'),
        import('./bench-stop'),
        import('./bench-exec'),
        import('../../packages/practice/src/presets'),
        import('./aio-bench-cases'),
        import('../../packages/core/src/practice-paths'),
        import('../../packages/core/src/proc'),
        import('./bench-start-check'),
      ]);
      const checkSlots = opts.slots?.length ? opts.slots : [initialSlot];
      let liveBots = 0;
      const refusal = await admitStart(
        { root, engines: checkSlots.length, ports: checkSlots.map(slotPort) },
        Number(process.env.BENCH_WAIT_MIN ?? 0) * 60_000,
        { memoryOnly: opts.force || process.env.BENCH_FORCE === '1', seen: facts => { liveBots = liveBotProcs(facts.procs); } },
      );
      if (refusal) {
        console.error(refusal);
        process.exit(START_REFUSED_EXIT);
      }
      // Beside a live fleet the pool reads the free memory each 5 s, as aio-practice-bench.ts does. Under the floor and
      // the swarm's reserve it ends its workers and engines and exits, so the memory goes back to the fleet.
      let fleetStopping = false;
      fleetWatch = setInterval(() => {
        if (fleetStopping) return;
        const reason = fleetStop(readFleetFacts(root, liveBots));
        if (!reason) return;
        fleetStopping = true;
        console.error(reason);
        void (async () => {
          try { await stop(); } catch { /* ignore */ }
          process.exit(FLEET_STOP_EXIT);
        })();
      }, 5000);
      (fleetWatch as { unref?(): void }).unref?.();
      savedEnv = {
        RANDOM_EVENTS: process.env.RANDOM_EVENTS,
        LOOT_WATCH: process.env.LOOT_WATCH,
        DEATH_RECOVERY: process.env.DEATH_RECOVERY,
        VALUE_GUARD: process.env.VALUE_GUARD,
        FLEE_GUARD: process.env.FLEE_GUARD,
        DEMO_OK: process.env.DEMO_OK,
        SIM_LOCKSTEP: process.env.SIM_LOCKSTEP,
        ROUTE_WORKER_IDLE_MS: process.env.ROUTE_WORKER_IDLE_MS,
      };
      process.env.RANDOM_EVENTS = '0';
      process.env.LOOT_WATCH = savedEnv.LOOT_WATCH === '1' ? '1' : '0';
      process.env.DEATH_RECOVERY = savedEnv.DEATH_RECOVERY === '1' ? '1' : '0';
      process.env.VALUE_GUARD = savedEnv.VALUE_GUARD === '1' ? '1' : '0';
      process.env.FLEE_GUARD = savedEnv.FLEE_GUARD === '1' ? '1' : '0';
      process.env.DEMO_OK = '';
      process.env.SIM_LOCKSTEP = '1';
      process.env.ROUTE_WORKER_IDLE_MS = savedEnv.ROUTE_WORKER_IDLE_MS ?? '600000';

      for (const [path, job] of Object.entries(BENCH_JOB_FILES)) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(job, null, 2));
        jobFilesWritten.push(path);
      }

      tracker = runTracker(proc => { void killTree(proc.pid); });
      startStackFn = startStack;
      stopStackFn = stopStack;
      eventFileFn = eventFile;
      runBenchCaseFn = runBenchCase;
      // runBenchCase registers start:<case> here, and proveInProcess checks the START line against PRESETS in prove.ts:
      // both must be the same object.
      presets = PRESETS;
      simBenchDirFn = simBenchDir;

      let interrupted = false;
      onSignal = (sig: NodeJS.Signals) => {
        if (interrupted) return;
        interrupted = true;
        void (async () => {
          try { await stop(); } catch { /* ignore */ }
          process.exit(sig === 'SIGINT' ? 130 : 143);
        })();
      };
      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);
      initialized = true;
    })();
    return initPromise;
  };

  const releaseSlot = async (slot: number) => {
    const cur = warmBySlot.get(slot);
    if (!cur) return;
    warmBySlot.delete(slot);
    await tracker?.release(cur.engine).catch(() => {});
  };

  const runSegment = async (o: {
    c: BenchCase; key: string; sets: readonly string[]; traceDir: string | null;
    start: string; endSave: string; modules: string; outDir: string; benchOut: string; benchLog: string;
    slot: number; force?: boolean; deadline?: number;
  }) => {
    if (!shouldUseWarmSegments(o.traceDir)) {
      return benchSegmentSubprocess({
        key: o.key, seed, sets: o.sets, traceDir: o.traceDir, start: o.start, endSave: o.endSave,
        modules: o.modules, outDir: o.outDir, benchOut: o.benchOut, benchLog: o.benchLog,
        force: o.force, deadline: o.deadline, env: { BENCH_SLOT_BASE: String(o.slot) },
      });
    }
    await ensureInit(o.slot);
    const envKey = JSON.stringify(o.c.engineEnv ?? {});
    const engineAt = Date.now();
    let warmReset = false;
    let warm = warmBySlot.get(o.slot);
    if (warm && warm.envKey === envKey) {
      const reset = await resetWarmEngine(warm.savePort);
      if (reset.ok) warmReset = true;
      else { await releaseSlot(o.slot); warm = undefined; }
    } else if (warm) {
      await releaseSlot(o.slot);
      warm = undefined;
    }
    if (!warm) {
      const savePort = slotPort(o.slot) + 4;
      const engine = await tracker!.engine(
        () => startStackFn!({
          tickMs: Number(process.env.BENCH_TICK_MS ?? 150),
          xpRate: 25,
          readyTimeoutMs: 120_000,
          instance: instanceOf(o.slot),
          gateway: false as const,
          portWaitMs: 10_000,
          ports: { engine: slotPort(o.slot), gateway: slotPort(o.slot) + 1 },
          engineEnv: {
            WEB_MANAGEMENT_PORT: String(slotPort(o.slot) + 2),
            NODE_PORT: String(slotPort(o.slot) + 3),
            GE_DATABASE: join(simBenchDirFn!(root), 'market', `market-aiobench-${o.slot}.sqlite`),
            ...o.c.engineEnv,
          },
          enginePreload: { module: saveEndpointPath, env: { PRACTICE_SAVE_PORT: String(savePort) } },
          lockstep: { seed, anchor: '^aiob', ackMs: 190_000 },
        }),
        () => stopStackFn!(instanceOf(o.slot)),
      );
      if (!engine) throw new Error('warm segment engine stopped before start');
      warm = { engine, envKey, savePort };
      warmBySlot.set(o.slot, warm);
    }
    const engineStartMs = Date.now() - engineAt;
    const room = Math.max(1, ...(o.c.companions ?? []).map(k => k.suffix.length));
    const base = 'aiobf'.slice(0, Math.max(4, 6 - room));
    const events = watchEvents(o.key, eventFileFn!(instanceOf(o.slot)));
    try {
      const { row, phase } = await runBenchCaseFn!(o.c, base, {
        enginePort: slotPort(o.slot),
        tracker: tracker!,
        runs: 1,
        timeout: Number(process.env.BENCH_TIMEOUT_MS ?? 600_000),
        outputDir: o.outDir,
        presets: presets!,
        startSave: resolve(root, o.start),
        endSave: resolve(root, o.endSave),
        modulesOut: resolve(root, o.modules),
      });
      const timingLine = `AIO_BENCH_TIMING ${JSON.stringify({ case: o.key, engineStartMs, warmReset, ...phase, otherMs: row.elapsedMs - phase.prepareMs - phase.scriptMs - phase.cleanupMs })}`;
      const resultLine = `AIO_BENCH_RESULT ${JSON.stringify(row)}`;
      const out = [timingLine, ...events(), resultLine, ''].join('\n');
      mkdirSync(dirname(o.benchLog), { recursive: true });
      writeFileSync(o.benchLog, out);
      mkdirSync(dirname(o.benchOut), { recursive: true });
      writeFileSync(o.benchOut, JSON.stringify({ concurrency: 1, runs: 1, rows: [row] }, null, 2));
      const workerLog = join(o.outDir, `${o.key.replace(/[^a-z0-9-]/gi, '_')}.log`);
      const text = existsSync(workerLog) ? readFileSync(workerLog, 'utf8') : out;
      if (!row.ok) await releaseSlot(o.slot);
      return { out, err: '', r: row as BenchResult, text, failure: row.result ?? null };
    } catch (e) {
      await releaseSlot(o.slot);
      const msg = `bench error ${String((e as Error)?.message ?? e).slice(0, 300)}`;
      mkdirSync(dirname(o.benchLog), { recursive: true });
      writeFileSync(o.benchLog, msg + '\n');
      return { out: '', err: msg, r: undefined, text: msg, failure: msg };
    }
  };

  const stop = async () => {
    if (fleetWatch) {
      clearInterval(fleetWatch);
      fleetWatch = null;
    }
    if (onSignal) {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      onSignal = null;
    }
    await Promise.all([...warmBySlot.keys()].map(releaseSlot));
    await tracker?.stop().catch(() => {});
    for (const file of jobFilesWritten) rmSync(file, { force: true });
    jobFilesWritten = [];
    if (savedEnv) {
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      savedEnv = null;
    }
    initialized = false;
    initPromise = null;
  };

  return { runSegment, stop };
}

// The segment's own check of its start and end saves (route-cases.ts checkSaves).
function checkSegmentSaves(seg: Route['segments'][number], name: string, start: string, endSave: string, ok: boolean, stdout: string): boolean {
  if (ok && !checkSegmentIronman(name, start, endSave)) return false;
  if (!ok || !seg.checkSaves) return ok;
  try {
    seg.checkSaves(parsePracticeSave(readFileSync(start)), parsePracticeSave(readFileSync(endSave)), stdout);
    return true;
  } catch (err) {
    console.log(`ROUTE_CHAIN_SAVE_CHECK_FAIL ${name} ${String(err)}`);
    return false;
  }
}

// ROUTE_IRONMAN=1: each segment starts as an Iron Man (ironmanStart) and must end as one. The server writes the status
// into every save it makes, so the end save shows whether the segment lost it, and why.
export function checkSegmentIronman(name: string, start: string, endSave: string, env: Record<string, string | undefined> = process.env): boolean {
  if (env.ROUTE_IRONMAN !== '1') return true;
  const raw = (path: string) => (existsSync(path) ? readFileSync(path) : new Uint8Array());
  const before = raw(start).length ? ironmanOfSave(raw(start)) : { eligible: true, reason: 'new account', pvpXp: 0, shopAdvantageGp: 0 };
  const after = raw(endSave).length ? ironmanOfSave(raw(endSave)) : null;
  console.log(`ROUTE_IRONMAN ${JSON.stringify({ segment: name, start: before, end: after })}`);
  if (before?.eligible && !after?.eligible) {
    console.log(`ROUTE_IRONMAN_LOST ${name} ${after ? after.reason : 'no Iron Man block in the end save'}`);
    return false;
  }
  return true;
}

// ROUTE_IRONMAN=1: a start save the server would load as legacy (an old checkpoint, no Iron Man block) runs from a copy
// stamped as an untouched Iron Man. An empty start is a new account, which the server makes an Iron Man by itself.
export function ironmanStart(start: string, copy: string, env: Record<string, string | undefined> = process.env): string {
  if (env.ROUTE_IRONMAN !== '1' || !existsSync(start)) return start;
  const raw = readFileSync(start);
  if (!raw.length || ironmanOfSave(raw)) return start;
  writeFileSync(copy, withIronmanBlock(raw));
  return copy;
}

// --parallel-checkpoints runs only the segments the cache misses, each from a cached start state. --no-cache gives it
// no cache, so it would run nothing and pass.
export const PARALLEL_CHECKPOINTS_NO_CACHE = '--parallel-checkpoints runs cache-missed segments from cached start states, so with --no-cache it runs nothing; use the chained mode for a --no-cache run';

// Pass 1 of a chain with ROUTE_CHAIN_SPECULATE=n: every segment the cache misses runs at once, up to n at a time,
// from the start state the cache gives it: the end save of the segment before, from a valid entry or from the newest
// stale one. A result is stored under its own start state, so it is true whatever chain reaches that state. The
// chain walk after this pass (runChain) takes each result whose start state the chain reaches, and runs the rest one
// after another. A segment with no entry at all ends the guesses: the segments after it have no start state to try.
export function speculationPlan(steps: readonly { valid: string | undefined; stale: string | undefined }[]): number[] {
  const run: number[] = [];
  for (const [i, s] of steps.entries()) {
    if (s.valid) continue;
    run.push(i);
    if (!s.stale) break;
  }
  return run;
}

// `--guess-slice i/n` (CI route-chain-guess, one runner per slice): the segments of slice i of n, by their last wall
// time, longest first into the slice with the least time so far. Every slice job computes the same split from the
// same cache. Each slice keeps chain order.
export type Slice = { index: number; count: number };
export function guessSlices(weights: readonly number[], count: number): number[][] {
  const out = Array.from({ length: Math.max(1, count) }, () => ({ items: [] as number[], total: 0 }));
  const order = weights.map((w, i) => ({ w, i })).sort((a, b) => b.w - a.w || a.i - b.i);
  for (const { w, i } of order) {
    const least = out.reduce((best, s) => (s.total < best.total ? s : best));
    least.items.push(i);
    least.total += w;
  }
  return out.map(s => s.items.sort((a, b) => a - b));
}

export function parseSlice(text: string): Slice {
  const m = /^(\d+)\/(\d+)$/.exec(text), index = Number(m?.[1]), count = Number(m?.[2]);
  if (!m || count < 1 || index < 1 || index > count) throw new Error(`--guess-slice needs i/n with 1 <= i <= n, not ${text}`);
  return { index, count };
}

// The last wall time of a segment's baseline row, falling back to tick-scaled time when cached (wallMs < 500ms).
export function segmentWeightMs(row: { wallMs?: number | null; ticks?: number | null } | null | undefined, fallback = 60_000): number {
  if (row && typeof row.wallMs === 'number' && Number.isFinite(row.wallMs) && row.wallMs >= 500) {
    return row.wallMs;
  }
  if (row && typeof row.ticks === 'number' && Number.isFinite(row.ticks) && row.ticks > 0) {
    return Math.max(2_000, Math.round(row.ticks * 8));
  }
  return fallback;
}

// Worker concurrency inside one `--guess-slice` job, clamped to 1..4 isolated engines per runner.
export function guessSliceJobs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = Number(env.ROUTE_CHAIN_GUESS_JOBS);
  return Number.isFinite(raw) && raw >= 1 ? Math.min(4, Math.max(1, Math.trunc(raw))) : 1;
}

// The last wall time of a step's stale entry, or `fallback` without one.
const staleWallMs = (stale: string | undefined, fallback: number): number => {
  try { return stale ? segmentWeightMs(JSON.parse(readFileSync(join(stale, 'row.json'), 'utf8')) as SegmentRow, fallback) : fallback; } catch { return fallback; }
};

// Runs pass 1 and returns the variant folders it stored, relative to CACHE_ROOT. With `slice`, it runs only that slice
// of the missed segments, even one alone, and the chain walk runs in another job.
export function orderSpeculationPlan<T extends { i: number; stale: string | undefined }>(
  plan: readonly T[],
  jobs: number,
  defaultWallMs = 60_000,
): T[] {
  if (jobs <= 1 || plan.length < 2) return [...plan];
  return [...plan].sort((a, b) => staleWallMs(b.stale, defaultWallMs) - staleWallMs(a.stale, defaultWallMs) || a.i - b.i);
}

async function speculate(route: Route, seed: number, opts: ChainOpts, jobs: number, slice?: Slice): Promise<{ stored: string[]; failed: number }> {
  const tools = await chainTools(seed, opts.sets);
  pruneRouteCache();
  if (opts.hydrateFrom) {
    hydrateCacheFromManifestDir(opts.hydrateFrom, route, {
      sets: opts.sets,
      caseHashOf: k => { const c = tools.cases.get(k); return c ? tools.caseHashOf(c) : undefined; },
    });
  }
  const dir = join(OUT_ROOT, route.name, `seed-${seed}`, 'speculate');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const first = opts.from ? segmentOfRow(route, opts.from, true) : 0;
  const last = opts.to ? segmentOfRow(route, opts.to) : route.segments.length - 1;
  let start = join(dir, 'start.sav');
  writeFileSync(start, new Uint8Array());
  type Step = { i: number; start: string; entryDir: string; caseHash: string; valid: string | undefined; stale: string | undefined };
  const steps: Step[] = [];
  for (let i = 0; i <= last; i++) {
    const c = tools.cases.get(segmentKey(route, i));
    if (!c) break;
    const caseHash = tools.caseHashOf(c);
    const entryDir = join(CACHE_DIR, cacheKey(caseHash, fingerprintOf(start).fingerprint, opts.sets));
    const valid = findVariant(root, entryDir, ['row.json', 'end.sav']);
    const stale = valid ? undefined : newestVariant(entryDir, ['row.json', 'end.sav']);
    steps.push({ i, start, entryDir, caseHash, valid, stale });
    const next = valid ?? stale;
    if (!next) break;
    start = join(next, 'end.sav');
  }
  const missed = speculationPlan(steps).filter(i => steps[i]!.i >= first && steps[i]!.i <= last).map(i => steps[i]!);
  const DEFAULT_WALL_MS = 60_000;
  const rawPlan = slice ? guessSlices(missed.map(s => staleWallMs(s.stale, DEFAULT_WALL_MS)), slice.count)[slice.index - 1]!.map(k => missed[k]!) : missed;
  const plan = orderSpeculationPlan(rawPlan, jobs, DEFAULT_WALL_MS);
  const stored: string[] = [];
  // One segment to run is the chain walk's own first run: nothing runs beside it.
  if (!slice && !opts.parallelCheckpoints && plan.length < 2) return { stored, failed: 0 };
  const t0 = Date.now();
  let next = 0, passed = 0, failed = 0;
  const slotBase = Number(process.env.BENCH_SLOT_BASE ?? 0);
  const workerCount = Math.min(jobs, plan.length);
  const pool = createWarmSegmentPool(seed, {
    force: true,
    slots: Array.from({ length: workerCount }, (_, job) => slotBase + job * 8),
  });
  try {
    await Promise.all(Array.from({ length: workerCount }, async (_, job) => {
      const slot = slotBase + job * 8;
      while (next < plan.length) {
        const step = plan[next++]!, seg = route.segments[step.i]!, key = segmentKey(route, step.i);
        const name = `${String(step.i).padStart(2, '0')}-${seg.id}`;
        // A private copy: the guessed start lives in the cache, which a store or a prune can change.
        const startCopy = join(dir, `${name}.start.sav`), endSave = join(dir, `${name}.sav`), modules = join(dir, `${name}.modules.json`);
        copyFileSync(step.start, startCopy);
        const from = fingerprintOf(startCopy);
        const s0 = Date.now();
        const run = await pool.runSegment({
          c: tools.cases.get(key)!, key, sets: opts.sets, traceDir: null, start: startCopy, endSave, modules,
          outDir: join(dir, `out-${name}`), benchOut: join(dir, `${name}.json`), benchLog: join(dir, `${name}.bench.log`),
          force: true, slot,
        });
        const ok = checkSegmentSaves(seg, name, startCopy, endSave, !!run.r?.ok && run.r.endSettled === true && existsSync(endSave), run.text);
        if (ok) {
          passed++;
          const row: SegmentRow = {
            i: step.i, id: seg.id, key, ok, cached: false, ticks: run.r!.savedTicks ?? null, startPlaytime: from.playtime,
            endPlaytime: run.r!.endPlaytime ?? null, startFingerprint: from.fingerprint, endFingerprint: run.r!.endFingerprint ?? null,
            ledger: parseLedgers(run.text), wallMs: Date.now() - s0, result: run.failure, caseHash: step.caseHash,
          };
          const saved = tools.store(step.entryDir, tools.cases.get(key)!, endSave, run.text, modules, row);
          stored.push(relative(CACHE_ROOT, saved.variantDir).replaceAll('\\', '/'));
        } else {
          failed++;
          if (opts.parallelCheckpoints) {
            const benchLog = join(dir, `${name}.bench.log`);
            if (existsSync(benchLog)) {
              console.log(`ROUTE_CHAIN_FAIL ${name}\n${readFileSync(benchLog, 'utf8').split('\n').filter(l => !/^AIO_BENCH_(COVERAGE|PLANNERS)/.test(l)).slice(-40).join('\n')}`);
            } else {
              console.log(`ROUTE_CHAIN_FAIL ${name} ${run.failure ?? 'failed'}`);
            }
          }
        }
        console.log(`ROUTE_CHAIN_SPECULATE ${JSON.stringify({ seed, i: step.i, id: seg.id, ok, guessed: !!steps[step.i - 1]?.stale, ticks: run.r?.savedTicks ?? null, wallMs: Date.now() - s0 })}`);
      }
    }));
  } finally {
    await pool.stop();
  }
  console.log(`ROUTE_CHAIN_SPECULATE_DONE ${JSON.stringify({ seed, ran: plan.length, missed: missed.length, ...(slice ? { slice: `${slice.index}/${slice.count}` } : {}), ok: passed, failed, jobs: workerCount, wallMs: Date.now() - t0 })}`);
  return { stored, failed };
}

// How many segments pass 1 may run at once: ROUTE_CHAIN_SPECULATE, cut to the engines that fit in free memory.
function speculateJobs(): number {
  const wanted = Math.max(0, Math.floor(Number(process.env.ROUTE_CHAIN_SPECULATE ?? 0)));
  return wanted > 1 ? unitsThatFit(wanted, BENCH_CASE_GB, freeGB(), floorGB(root)) : 0;
}

// Reads a stored variant's flat deps.json (Record<relPath, sha256>) and source.txt ('loaded' | 'static').
export function readStoredVariantDeps(entryDir: string): { deps: Deps; depSource: DepSource } | undefined {
  const depsPath = join(entryDir, 'deps.json');
  if (!existsSync(depsPath)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(depsPath, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const deps: Deps = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v !== 'string') return undefined;
      deps[k] = v;
    }
    const sourcePath = join(entryDir, 'source.txt');
    const src = existsSync(sourcePath) ? readFileSync(sourcePath, 'utf8').trim() : 'loaded';
    const depSource: DepSource = src === 'static' ? 'static' : 'loaded';
    return { deps, depSource };
  } catch {
    return undefined;
  }
}

// Independent stage diagnostics are not a route. Verify every input against the original server save,
// never publish a chain total or manifest, and continue to the next independent input after a failure.
export function auditStart(dir: string, route: Route, seed: number, i: number): string {
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  const prev = route.segments[i - 1];
  if (!report.ok || report.seed !== seed || report.route !== route.name || report.rows.length !== route.segments.length ||
      report.rows[i]?.id !== route.segments[i]?.id || (prev && report.rows[i - 1]?.id !== prev.id)) throw Error('Invalid audit baseline');
  const file = join(dir, prev ? `${String(i - 1).padStart(2, '0')}-${prev.id}.sav` : 'start.sav');
  const {fingerprint, playtime} = fingerprintOf(file);
  if (fingerprint !== report.rows[i].startFingerprint || playtime !== report.rows[i].startPlaytime) throw Error('Audit input mismatch');
  return file;
}

// A range reuses the live session grouping and its intermediate save checks.
// It must fit one login. Never seed the next login with the same checkpoint.
export function assertProbeSpan(route: Route, from: string, to: string) {
  const first = segmentOfRow(route, from, true);
  const rows = route.segments[first]?.rows;
  if (route.name !== 'ironman-plan-stages' || !rows || rows.length < 2 || rows.at(-1) !== to)
    throw Error('Probe range must cover consecutive rows within one Ironman session');
}

/** The save at the end of row `id` in a traced rehearsal: the start of the next row, or the last end save. */
export function rowEnd(dir: string, seed: number, id: string): string {
  const stages = chainRoute(ROUTES['ironman-plan-stages']!, {}, { IRONMAN_AUDIT_SAVES: '1' }).segments.map(s => s.id), next = stages[stages.indexOf(id) + 1];
  if (next) return probeStart(dir, seed, next);
  const last = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).rows.at(-1) as { i: number; id: string };
  return join(dir, `${String(last.i).padStart(2, '0')}-${last.id}.sav`);
}

// A probe starts from one verified save, even from an interrupted rehearsal. It never contributes a chain row.
export function probeStart(dir: string, seed: number, id: string): string {
  const base = ROUTES['ironman-plan-stages']!;
  const stages = chainRoute(base, {}, { IRONMAN_AUDIT_SAVES: '1' }).segments.map(s => s.id);
  const index = stages.indexOf(id);
  if (index < 0) throw Error('Unknown practice stage: ' + id);
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  // The logins of the traced session rehearsal (IRONMAN_SESSION_CHAIN=1) over the whole plan.
  const groups = chainRoute(base, {}, { IRONMAN_SESSION_CHAIN: '1' }).segments;
  const g = groups.findLastIndex(s => stages.indexOf(s.id) <= index);
  const row = report.rows?.[g];
  if (report.route !== base.name || report.seed !== seed || report.of !== groups.length ||
      !row || row.i !== g || row.id !== groups[g]!.id || row.cached) throw Error(`Probe needs a matching traced session: the saved run holds ${
    report.of} logins of seed ${report.seed}, and the ${process.env.IRONMAN_PLAN_ACCOUNT ? 'order of ' + process.env.IRONMAN_PLAN_ACCOUNT : 'shared order'} holds ${
    groups.length} of seed ${seed}. hosted-route.ts --account names the account of the saved run`);
  const name = (j: number) => String(j).padStart(2, '0') + '-' + groups[j]!.id;
  if (row.id === id) {
    const file = join(dir, g ? name(g - 1) + '.sav' : 'start.sav');
    const prev = report.rows[g - 1];
    const { fingerprint, playtime } = fingerprintOf(file);
    if ((g && (!prev?.ok || prev.id !== groups[g - 1]!.id || prev.endFingerprint !== fingerprint || prev.endPlaytime !== playtime)) ||
        row.startFingerprint !== fingerprint || row.startPlaytime !== playtime) throw Error('Probe input mismatch');
    return file;
  }

  const stage = planStages()[index - 1]!.id;
  const log = readFileSync(join(dir, name(g) + '.log'), 'utf8');
  const markers = (key: string) => [...log.matchAll(new RegExp('^' + key + ' (\\{.*\\})$', 'gm'))]
    .map(m => JSON.parse(m[1]!)).filter(r => r.stage === stage);
  const checkpoints = markers('SESSION_CHECKPOINT'), receipts = markers('STAGE_RECEIPT');
  if (receipts.length !== 1 || receipts[0].pass !== true || checkpoints.length !== 1 || !checkpoints[0].sha256)
    throw Error('Missing verified trace checkpoint for ' + stage);
  const file = join(dir, 'trace', name(g), stage + '.sav');
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== checkpoints[0].sha256 ||
      saveClock(bytes).playtime !== checkpoints[0].playtime) throw Error('Probe checkpoint mismatch');
  return file;
}

// The independent trace never reads or writes a cache entry. Start its child before the
// parent hashes the SDK. Drain the child even if hashing fails so the engine can shut down.
export async function joinProbeHash<T>(child: Promise<T>, hash: () => string) {
  const [result, digest] = await Promise.allSettled([child, Promise.resolve().then(hash)]);
  if (result.status === 'rejected') throw result.reason;
  if (digest.status === 'rejected') throw digest.reason;
  return { run: result.value, caseHash: digest.value };
}

/**
 * Plays the row of a stopped session once more, from the save that its last logout left, as after a restart by hand. The
 * shops are as empty as at the last checkpoint. The probe plays in its own process, because it plays the plan row by row.
 */
async function secondStart(o: { dir: string; name: string; seed: number; row: string; start: string; endSave: string; sets: readonly string[] }): Promise<SecondStart> {
  const save = join(o.dir, `${o.name}.second.sav`);
  copyFileSync(o.endSave, save);
  const stages = planStages(), stage = stages[stages.findIndex(s => s.args?.[1] === o.row) - 1]?.id;
  const shops = [...(stage ? [join(o.dir, 'trace', o.name, `${stage}.sav.shops.json`)] : []), `${o.start}.shops.json`].find(f => existsSync(f));
  writePracticeShops(save, savedShops(shops));
  const env: Record<string, string | undefined> = { ...process.env };
  for (const key of ['IRONMAN_SESSION_CHAIN', 'ROUTE_CHAIN_FROM', 'ROUTE_CHAIN_TO']) delete env[key];
  const proc = Bun.spawn(['bun', import.meta.path, 'ironman-plan-stages', '--seed', String(o.seed), '--probe', o.row, '--start-save', save, '--hydrate-from', o.dir,
    ...o.sets.filter(kv => probeSetsOk([kv])).flatMap(kv => ['--set', kv])], { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  writeFileSync(join(o.dir, `${o.name}.second.log`), out + err);
  return secondStartOf(o.row, out + err);
}

export async function runChain(route: Route, seed: number, opts: ChainOpts) {
  const spanProbe = !!opts.probeFile && opts.from !== opts.to;
  if (spanProbe) assertProbeSpan(route, opts.from!, opts.to!);
  const audit = spanProbe || opts.sets.includes('IRONMAN_AUDIT_SAVES=1');
  if (audit && (opts.cache || !opts.trace || !opts.hydrateFrom || route.name !== 'ironman-plan-stages' ||
      opts.sets.includes('IRONMAN_SESSION_CHAIN=1') !== spanProbe || !opts.sets.includes('ROUTE_SERVICE=1'))) throw Error('Independent audit requires a traced uncached stage run and matching practice saves');
  const tools = await chainTools(seed, opts.sets);
  const cases = tools.cases;
  if (opts.cache) pruneRouteCache();
  if (opts.cache && opts.hydrateFrom) {
    const n = hydrateCacheFromManifestDir(opts.hydrateFrom, route, {
      sets: opts.sets,
      caseHashOf: k => { const c = cases.get(k); return c ? tools.caseHashOf(c) : undefined; },
    });
    if (n > 0) console.log(`ROUTE_CHAIN_HYDRATE ${JSON.stringify({ seed, from: opts.hydrateFrom, hydrated: n })}`);
  }
  // --set IRONMAN_ELIGIBLE=1 plays the segments under the Iron Man guards and checks each end save for the status.
  if (opts.sets.includes('IRONMAN_ELIGIBLE=1')) process.env.ROUTE_IRONMAN = '1';
  const dir = opts.probeFile ? join(OUT_ROOT, 'probes', `seed-${seed}`, opts.from!, String(Date.now())) : join(OUT_ROOT, route.name, `seed-${seed}`);
  mkdirSync(dir, { recursive: true });
  let start = join(dir, 'start.sav');
  writeFileSync(start, new Uint8Array());
  const rows: SegmentRow[] = [];
  const segManifests: SegmentManifest[] = [];
  const stops: LiveStop[] = [];
  let stopped: { name: string; row: string; start: string; endSave: string } | undefined;
  const last = opts.to ? segmentOfRow(route, opts.to) : route.segments.length - 1;
  if (last < 0) throw new Error(`route ${route.name} has no segment ${opts.to}`);
  const first = opts.from ? segmentOfRow(route, opts.from, true) : 0;
  if (first < 0) throw new Error(`route ${route.name} has no segment that starts at ${opts.from}`);
  const chainSlot = Number(process.env.BENCH_SLOT_BASE ?? 0);
  const pool = createWarmSegmentPool(seed, { slots: [chainSlot] });
  try {
    for (let i = audit ? first : 0; i <= last; i++) {
      if (audit) start = opts.probeFile ?? auditStart(opts.hydrateFrom!, route, seed, i);
      const seg = route.segments[i]!, key = segmentKey(route, i);
      start = ironmanStart(start, join(dir, `${String(i).padStart(2, '0')}-${seg.id}.iron-start.sav`));
      const c = cases.get(key);
      if (!c) throw new Error(`no bench case ${key}`);
      const from = fingerprintOf(start);
      // The case settings without its import closure: the stored variant's file digests stand in for the closure.
      const precomputed = audit ? null : tools.caseHashOf(c);
      const entryDir = precomputed === null ? null : join(CACHE_DIR, cacheKey(precomputed, from.fingerprint, opts.sets));
      const entry = entryDir === null ? null : findVariant(root, entryDir, ['row.json', 'end.sav']);
      const name = `${String(i).padStart(2, '0')}-${seg.id}`;
      const endSave = join(dir, `${name}.sav`), log = join(dir, `${name}.log`), modules = join(dir, `${name}.modules.json`);
      const t0 = Date.now();
      const checkSaves = (ok: boolean, stdout: string) => checkSegmentSaves(seg, name, start, endSave, ok, stdout);
      let row: SegmentRow;
      let segDeps: { deps: Deps; depSource: DepSource } | undefined;
      rmSync(modules, { force: true });
      if (i < first && !entry) throw new Error(`--from ${opts.from}: segment ${name} is not cached for this start state; run the chain without --from first`);
      if (entry && (i < first || (opts.cache && !opts.verify && !opts.from))) {
        const cached = JSON.parse(readFileSync(join(entry, 'row.json'), 'utf8')) as SegmentRow;
        segDeps = readStoredVariantDeps(entry);
        // The entry may come from a chain that reached this start state at another playtime: the copy keeps the
        // segment's ticks on this chain's clock, so the last save's playtime stays the route's logged-in ticks.
        writeFileSync(endSave, withSavePlaytime(readFileSync(join(entry, 'end.sav')), from.playtime + (cached.ticks ?? 0)));
        const text = existsSync(join(entry, 'worker.log')) ? readFileSync(join(entry, 'worker.log'), 'utf8') : '';
        writeFileSync(log, text);
        if (existsSync(join(entry, 'modules.json'))) copyFileSync(join(entry, 'modules.json'), modules);
        const ok = checkSaves(cached.ok, text);
        row = {
          ...cached, i, ok, cached: true, startPlaytime: from.playtime, ticks: ok ? cached.ticks : null,
          endPlaytime: ok ? from.playtime + (cached.ticks ?? 0) : null,
          endFingerprint: ok ? cached.endFingerprint : null, wallMs: Date.now() - t0,
        };
      } else {
        const pending = pool.runSegment({
          c, key, sets: opts.sets, traceDir: opts.trace ? join(dir, 'trace', name) : null, start, endSave, modules,
          outDir: join(dir, 'output'), benchOut: join(dir, `${name}.json`), benchLog: join(dir, `${name}.bench.log`),
          slot: chainSlot, deadline: opts.deadline,
        });
        const { run, caseHash } = precomputed === null
          ? await joinProbeHash(pending, () => tools.caseHashOf(c))
          : { run: await pending, caseHash: precomputed };
        for (const line of benchLines(run.out)) console.log(line);
        const { r, text } = run;
        writeFileSync(log, text);
        const settled = r?.endSettled === true && existsSync(endSave);
        const ok = checkSaves(!!r?.ok && settled, text);
        const escaped = !ok && (!audit || !!opts.secondStart) && !r?.ok && settled && !!seg.finished?.(text) && checkSaves(true, text);
        const ended = ok || escaped;
        row = {
          i, id: seg.id, key, ok, ...(escaped ? { escaped } : {}), cached: false, ticks: ended ? r!.savedTicks ?? null : null, startPlaytime: from.playtime,
          endPlaytime: ended ? r!.endPlaytime ?? null : null, startFingerprint: from.fingerprint, endFingerprint: ended ? r!.endFingerprint ?? null : null,
          ledger: parseLedgers(text), wallMs: Date.now() - t0, result: run.failure, caseHash,
        };
        const failedRow = ended || audit || !settled || !seg.rows || !opts.sets.includes('IRONMAN_SESSION_CHAIN=1') ? undefined : stoppedRow(text, seg.rows, from.playtime);
        if (failedRow) stopped = { name, row: failedRow, start, endSave };
        const rowTicks = ended && row.endPlaytime !== null ? sessionRowTicks(text, seg.rows ?? [seg.id], from.playtime, row.endPlaytime) : null;
        if (rowTicks) row.rows = rowTicks;
        if (spanProbe) {
          row.id = opts.from + '..' + opts.to;
          if (ok && (!rowTicks || rowTicks.some(r => !Number.isSafeInteger(r.ticks) || r.ticks < 0) ||
              rowTicks.reduce((n, r) => n + r.ticks, 0) !== row.ticks)) {
            row.ok = false;
            row.result = 'Missing or inconsistent probe checkpoint ticks';
          }
        }
        // Read before the store: a rerun with the same file digests replaces this very variant.
        const before = opts.verify && ok && entry ? JSON.parse(readFileSync(join(entry, 'row.json'), 'utf8')) as SegmentRow : null;
        if (ok && opts.cache && entryDir !== null) {
          const stored = tools.store(entryDir, c, endSave, text, modules, row);
          segDeps = { deps: stored.deps, depSource: stored.depSource };
        }
        if (before) console.log(`ROUTE_CHAIN_VERIFY ${JSON.stringify(verifyLine(seed, name, before, row))}`);
      }
      stops.push(...liveStops(readFileSync(log, 'utf8')));
      if (!audit) {
        segDeps ??= tools.computeDeps(c, modules);
        segManifests.push({
          i,
          id: seg.id,
          key,
          signature: segmentSignature(seg),
          caseHash: row.caseHash,
          startFingerprint: from.fingerprint,
          endFingerprint: row.endFingerprint,
          ticks: row.ticks,
          ok: row.ok,
          depSource: segDeps.depSource,
          deps: segDeps.deps,
        });
      }
      // A hosted job log keeps stdout only: the reason of a failed segment goes there.
      if (row.escaped) {
        console.log(`ROUTE_CHAIN_ESCAPE ${name}\n${readFileSync(log, 'utf8').split('\n').filter(l => /^(?:HP_FLOOR (?:escape|dead|stop)|EVENT flee_guard flee|DEATH) /.test(l)).slice(0, 20).join('\n')}`);
      } else if (!row.ok) {
        const text = readFileSync(log, 'utf8');
        const partial = seg.rows && failedSessionProgress(text, seg.rows, from.playtime);
        if (partial) console.log(`ROUTE_CHAIN_PARTIAL ${JSON.stringify({ seed, segment: name, ...partial })}`);
        console.log(`ROUTE_CHAIN_FAIL ${name}\n${text.split('\n').filter(l => !/^AIO_BENCH_(COVERAGE|PLANNERS)/.test(l)).slice(-40).join('\n')}`);
      }
      rows.push(row);
      console.log(`${audit ? 'AUDIT_STAGE' : 'ROUTE_CHAIN_SEGMENT'} ${JSON.stringify({ seed, ...row, result: row.result?.slice(0, 300) ?? null })}`);
      for (const r of row.ok || row.escaped ? row.rows ?? [] : []) console.log(`${spanProbe ? 'AUDIT_ROW' : 'ROUTE_CHAIN_ROW'} ${JSON.stringify({ seed, segment: name, cached: row.cached, ...r })}`);
      if (!row.ok && !row.escaped && !audit) break;
      start = endSave;
    }
  } finally {
    await pool.stop();
  }
  const done = rows.length > 0 && rows.length === last + 1 - (audit ? first : 0) && rows.every(r => r.ok);
  if (audit) {
    const summary = {route: route.name, seed, ok: done, independent: true, ticks: null, failed: rows.find(r => !r.ok)?.key ?? null};
    writeFileSync(join(dir, 'audit.json'), JSON.stringify({ ...summary, rows }, null, 1));
    const stages = spanProbe ? rows[0]?.rows?.length ?? 0 : rows.length;
    console.log(`AUDIT_RESULT ${JSON.stringify({seed, stages, failed: rows.filter(r => !r.ok).map(r => r.id), ...(opts.probeFile && {dir})})}`);
    return { summary, rows };
  }
  for (const stop of stops) console.log(liveStopLine(seed, stop));
  const second = stopped && await secondStart({ dir, seed, sets: opts.sets, ...stopped });
  if (second) console.log(`ROUTE_CHAIN_SECOND_START ${JSON.stringify({ seed, ...second })}`);
  const total = rows.reduce((n, r) => n + (r.ticks ?? 0), 0);
  const verdict = routeVerdict(rows, last + 1);
  const summary = { route: route.name, seed, account: process.env.IRONMAN_PLAN_ACCOUNT ?? null, ok: done, verdict, segments: rows.length, of: route.segments.length, ticks: verdict === 'stopped' ? null : total, partialTicks: total, cached: rows.filter(r => r.cached).length, wallMs: rows.reduce((n, r) => n + r.wallMs, 0), failed: rows.find(r => !r.ok)?.key ?? null, ...(stops.length ? { liveStops: stops } : {}), ...(second ? { secondStart: second } : {}) };
  writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...summary, rows }, null, 1));
  if (!opts.from && !opts.to) {
    const meta = tools.manifestMeta();
    const manifest = buildRouteManifest({
      route: route.name,
      seed,
      args: '',
      sets: opts.sets,
      harness: meta.harness,
      vendorTreeDigest: meta.vendorTreeDigest,
      env: meta.env,
      segments: segManifests,
    });
    writeFileSync(join(dir, ROUTE_MANIFEST_FILE), JSON.stringify(manifest, null, 1));
  }
  console.log(`ROUTE_CHAIN_RESULT ${JSON.stringify(summary)}`);
  return { summary, rows };
}

function table(rows: SegmentRow[]): string {
  const head = ['segment', 'ok', 'ticks', 'cum', 'move', 'anim', 'dialog', 'idle', 'xp', 'cached', 'wall s'];
  let cum = 0;
  const body = rows.map(r => {
    cum += r.ticks ?? 0;
    const l = r.ledger;
    return [`${String(r.i).padStart(2, '0')}-${r.id}`, r.ok ? 'ok' : r.escaped ? 'ESC' : 'FAIL', String(r.ticks ?? '-'), String(cum), String(l?.move ?? '-'), String(l?.anim ?? '-'), String(l?.dialog ?? '-'), String(l?.idle ?? '-'), String(l?.xp ?? '-'), r.cached ? 'yes' : '', (r.wallMs / 1000).toFixed(1)];
  });
  const w = head.map((h, i) => Math.max(h.length, ...body.map(b => b[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === 0 ? c.padEnd(w[i]!) : c.padStart(w[i]!))).join('  ');
  return [line(head), line(w.map(n => '-'.repeat(n))), ...body.map(line)].join('\n');
}

// Accelerate wall time only. The engine, lite client and SDK waits must agree on the duration of a game tick.
export function pinIronmanClock(
  sets: string[],
  publicPlan = process.env.IRONMAN_PUBLIC_PLAN,
  planAccount = process.env.IRONMAN_PLAN_ACCOUNT,
): void {
  if (!sets.includes('IRONMAN_SESSION_CHAIN=1')) return;
  if (publicPlan && planAccount) throw Error('Cannot combine IRONMAN_PUBLIC_PLAN with IRONMAN_PLAN_ACCOUNT');
  if (publicPlan || planAccount) {
    // A manifest stores only the last value. Reject conflicting inputs before normalization.
    const values = new Map<string, string>();
    for (const setting of sets) {
      const key = setting.split('=')[0]!;
      if (values.has(key) && values.get(key) !== setting) throw Error('Conflicting public setting: ' + key);
      values.set(key, setting);
    }
    if (values.has('RANDOM_EVENTS') && values.get('RANDOM_EVENTS') !== 'RANDOM_EVENTS=0')
      throw Error('Public rehearsal requires RANDOM_EVENTS=0');
    if (sets.some(s => s.startsWith('IRONMAN_ELIGIBLE=') && s !== 'IRONMAN_ELIGIBLE=1')) throw Error('Public rehearsal requires IRONMAN_ELIGIBLE=1');
    if (!sets.includes('IRONMAN_ELIGIBLE=1')) sets.push('IRONMAN_ELIGIBLE=1');
  }
  for (const key of ['BENCH_TICK_MS', 'SIM_TICK_MS', 'SIM_WAIT_TICK_MS']) {
    const expected = key + '=' + LIVE_TICK_MS;
    if (sets.some(s => s.startsWith(key + '=') && s !== expected)) throw Error('Ironman sessions require ' + expected);
    if (!sets.includes(expected)) sets.push(expected);
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
  const sets: string[] = [];
  for (let i = argv.indexOf('--set'); i >= 0; i = argv.indexOf('--set')) sets.push(argv.splice(i, 2)[1]!);
  const seeds = value('--seeds'), seedJobs = Math.max(1, Number(value('--seed-jobs') ?? 1)), seed = Number(value('--seed') ?? 7), guessSlice = value('--guess-slice');
  if (guessSlice && seeds) throw new Error('--guess-slice runs one seed: give --seed');
  const from = value('--from'), to = value('--to'), hydrateFrom = value('--hydrate-from') ?? process.env.ROUTE_CHAIN_HYDRATE_FROM;
  const trace = has('--trace'), noCache = has('--no-cache'), verify = has('--verify'), noSpeculate = has('--no-speculate'), parallelCheckpoints = has('--parallel-checkpoints'), fastSim = has('--fast-sim');
  const requestedProbe = argv.includes('--probe');
  const probe = value('--probe');
  const [probeFrom, probeTo] = probe?.split('..') ?? [];
  const startSave = value('--start-save');
  if (startSave && (!probeFrom || probeTo)) throw Error('--start-save needs --probe <stage>');
  const cutTick = value('--cut-tick'), cutTasks = value('--cut-tasks'), cutCrash = has('--cut-crash'), cutDie = has('--cut-die'), dieHow = value('--die-how'), cutLive = value('--cut-live'), goods = value('--goods');
  const deadline = !probe ? undefined : probeDeadline(Date.now(), process.env.BENCH_TIMEOUT_MS, !!(cutTick || goods || startSave || process.env.ROUTE_RNG_SEED || argv.some(a => a.startsWith('PROOF_LAWS=')) || sets.some(s => s.startsWith('PROOF_LAWS='))));
  if (requestedProbe) {
    // A probe takes two case settings: IRONMAN_ELIGIBLE=1 (the Iron Man guards and the end-save status check) and
    // ROUTE_PLAN_DELAY_MS=<n> (live route-service plan latency, route-plan.ts planDelayMs).
    if (!probe || !hydrateFrom || seeds || from || to || !probeSetsOk(sets) || verify || guessSlice || parallelCheckpoints || fastSim ||
        process.env.IRONMAN_SESSION_CHAIN === '1') throw Error('Use --probe <stage> --hydrate-from <seed directory> --seed <n> [--set IRONMAN_ELIGIBLE=1] [--set ROUTE_PLAN_DELAY_MS=<n>] alone');
    process.env.BENCH_SKIP_PLANNERS = '1';
    if (!/^[a-z0-9-]+(?:\.\.[a-z0-9-]+)?$/.test(probe) || probeFrom === probeTo || process.env.IRONMAN_AUDIT_SAVES === '1' && probeTo)
      throw Error('Expected --probe <stage> or --probe <first>..<last>');
    if (cutTick) {
      if (probeTo) throw Error('A cut needs one stage: --probe <stage> --cut-tick <n>');
      process.env.PRACTICE_CUT_TICK = cutTick;
      process.env.PRACTICE_CUT_TASKS = cutTasks ?? '';
      process.env.PRACTICE_CUT_CRASH = cutCrash ? '1' : '';
      process.env.PRACTICE_CUT_DIE = cutDie ? dieHow ?? '1' : '';
    } else if (cutCrash || cutDie) throw Error('--cut-crash and --cut-die need --cut-tick <n>');
    if (cutLive) {
      if (probeTo || cutTick || !/^\w{1,12}(?:@\d{1,3})?$/.test(cutLive)) throw Error('Live tries need one stage and no --cut-tick: --probe <stage> --cut-live <live account>[@<percent>]');
      process.env.PRACTICE_CUT_LIVE = cutLive;
    }
    pinProbeSettings(sets, !!probeTo);
  } else if (cutTick || cutTasks || cutCrash || cutDie || cutLive || goods) throw Error('--cut-tick, --cut-live and --goods need --probe <stage>');
  if (parallelCheckpoints && noCache) throw new Error(PARALLEL_CHECKPOINTS_NO_CACHE);
  if (fastSim && !sets.some(s => s.startsWith('SIM_NPC_NEAR='))) sets.push('SIM_NPC_NEAR=96');
  const name = argv.shift() ?? 'ironman-plan-stages';
  if (argv.length) throw new Error(`unknown arguments: ${argv.join(' ')}`);
  const base = ROUTES[name];
  if (!base) throw new Error(`unknown route ${name}; routes: ${Object.keys(ROUTES).join(', ')}`);
  const carry = sets.includes('IRONMAN_SESSION_CHAIN=1');
  pinIronmanClock(sets);
  if (carry && ((!probeTo && (!trace || !noCache)) || !sets.includes('ROUTE_SERVICE=1'))) throw Error('Ironman sessions need --trace --no-cache --set ROUTE_SERVICE=1');
  // The bench children build the same span route (route-cases.ts routeCases): a --to row in a live session group ends
  // that session there, as live-runner.ts --to does, and a --from row starts a new login.
  const span = probeTo ? { from: probeFrom, to: probeTo } : { from, to };
  if (span.from) process.env.ROUTE_CHAIN_FROM = span.from;
  if (span.to) process.env.ROUTE_CHAIN_TO = span.to;
  const setEnv = Object.fromEntries(sets.map(kv => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));
  const route = chainRoute(base, span, { ...process.env, ...setEnv });
  if (probeTo) assertProbeSpan(route, probeFrom!, probeTo);
  if (seeds) {
    // One child per seed; children that run at once take separate engine slots (ports and market database).
    const list = seeds.split(',').map(Number);
    let next = 0;
    const results: { seed: number; code: number }[] = [];
    await Promise.all(Array.from({ length: Math.min(seedJobs, list.length) }, async (_, job) => {
      while (next < list.length) {
        const one = list[next++]!;
        const child = Bun.spawn(['bun', import.meta.path, name, '--seed', String(one), ...(from ? ['--from', from] : []), ...(to ? ['--to', to] : []), ...(hydrateFrom ? ['--hydrate-from', hydrateFrom] : []), ...(trace ? ['--trace'] : []), ...(noCache ? ['--no-cache'] : []), ...(verify ? ['--verify'] : []), ...(noSpeculate ? ['--no-speculate'] : []), ...sets.flatMap(s => ['--set', s])], {
          cwd: root, stdout: 'inherit', stderr: 'inherit', windowsHide: true,
          // Seeds side by side take the engine slots that speculation would use, so it runs only with one seed job.
          env: { ...process.env, ...(seedJobs > 1 ? { BENCH_SLOT_BASE: String(job * 8), BENCH_PARALLEL: '1', ROUTE_CHAIN_SPECULATE: '0' } : {}) },
        });
        results.push({ seed: one, code: await child.exited });
      }
    }));
    const reports = list.map(one => {
      const p = join(OUT_ROOT, route.name, `seed-${one}`, 'report.json');
      return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) as { ok: boolean; ticks: number | null; partialTicks: number; failed: string | null } : null;
    });
    const ticks = reports.map(r => r?.ok ? r.ticks! : null);
    const okTicks = ticks.filter((t): t is number => t !== null).sort((a, b) => a - b);
    console.log(`ROUTE_CHAIN_SEEDS ${JSON.stringify({ route: route.name, seeds: list, ticks, failed: reports.map(r => r?.failed ?? null), median: okTicks.length ? okTicks[Math.floor((okTicks.length - 1) / 2)] : null })}`);
    process.exit(ticks.every(t => t !== null) ? 0 : 1);
  }
  // Proof only: PROOF_LAWS=<n> starts the span with exactly n law runes, all in the bank.
  const proofLaws = sets.find(s => s.startsWith('PROOF_LAWS='))?.slice(11);
  const lawStart = (save: string): string => {
    if (proofLaws === undefined) return save;
    const raw = readFileSync(save), own = goodsOfSave(raw), before = [...own.pack, ...own.worn, ...own.bank].filter(i => i[1] === 563).reduce((n, i) => n + i[2], 0);
    const less = goodsWithout(own, new Set([563])) ?? own, copy = join(OUT_ROOT, 'probes', `seed-${seed}`, `laws-${proofLaws}.sav`);
    const bank = Number(proofLaws) ? [...less.bank, [less.bank.length, 563, Number(proofLaws)] as (typeof less.bank)[number]] : less.bank;
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, withGoods(raw, { ...less, bank }));
    if (existsSync(save + '.shops.json')) writeFileSync(copy + '.shops.json', readFileSync(save + '.shops.json'));
    console.log(`PROOF_LAWS ${JSON.stringify({ before, now: goodsOfSave(readFileSync(copy)).bank.find(i => i[1] === 563)?.[2] ?? 0 })}`);
    return copy;
  };
  const probeSave = (save: string) => goods ? goodsStart(save, seed, goods) : seenStart(probeTo ? spanStart(lawStart(save), seed) : lawStart(save), seed);
  const opts: ChainOpts = probe
    ? { from: probeFrom, to: probeTo ?? probeFrom, cache: false, verify: false, trace: true, sets, hydrateFrom, deadline, secondStart: !!startSave, probeFile: probeSave(startSave ?? probeStart(hydrateFrom!, seed, probeFrom!)) }
    : { from, to, cache: !noCache, verify, trace, sets, hydrateFrom, parallelCheckpoints };
  const guesses = opts.cache && !verify && !from && !trace && !noSpeculate;
  if (parallelCheckpoints && !guessSlice) {
    const out = opts.cache && !noCache ? await speculate(route, seed, opts, speculateJobs()) : { stored: [], failed: 0 };
    process.exit(out.failed > 0 ? 1 : 0);
  }
  if (guessSlice) {
    // The chain walk runs in its own job: this job only runs its slice and lists what it stored for that job.
    const manifest = join(OUT_ROOT, route.name, `seed-${seed}`, 'guess-stored.txt');
    mkdirSync(join(OUT_ROOT, route.name, `seed-${seed}`), { recursive: true });
    const runGuesses = parallelCheckpoints ? opts.cache && !noCache : guesses;
    const res = runGuesses ? await speculate(route, seed, opts, guessSliceJobs(), parseSlice(guessSlice)) : { stored: [], failed: 0 };
    writeFileSync(manifest, res.stored.map(s => `${s}\n`).join(''));
    process.exit(parallelCheckpoints && res.failed > 0 ? 1 : 0);
  }
  const jobs = guesses ? speculateJobs() : 0;
  let owned: { stop(why: string): void } | undefined;
  const execute = async () => {
    if (route.name === 'ironman-plan-stages' && sets.includes('ROUTE_SERVICE=1')) {
      const { prepareIronmanRoutes } = await import('../ironman-live-run/live-runner');
      const env = { ...process.env, ROUTE_SERVICE: '1' };
      if (deadline !== undefined) {
        // A probe borrows a healthy service or owns a temporary one. Leave a borrowed service alone.
        const { claimLaunch, serveRoutes } = await import('../../packages/core/src/route-service');
        await prepareIronmanRoutes({
          deadline,
          env: { ...env, ROUTE_PREWARM: '0' }, waitServiceMs: Math.max(0, Math.min(10_000, deadline - Date.now())),
          deps: { launchService: () => { if (Date.now() < deadline && claimLaunch()) owned = serveRoutes(); } },
        });
      } else await prepareIronmanRoutes({ env });
    }
    if (jobs > 1) await speculate(route, seed, opts, jobs);
    return runChain(route, seed, opts);
  };
  const { summary, rows } = await execute().finally(() => owned?.stop('probe complete'));
  if ('independent' in summary) process.exit(summary.ok ? 0 : 1);
  console.log(`\n${route.name} seed ${seed} (${route.rules})\n${table(rows)}\n${summary.ok ? `route ${summary.ticks} ticks` : 'verdict' in summary && summary.verdict === 'escaped' ? `not green: finished with an escape after ${summary.ticks} ticks, first in ${summary.failed}` : `stopped at ${summary.failed}`}${'secondStart' in summary && summary.secondStart ? `; ${summary.secondStart.row} ${summary.secondStart.goesOn ? 'goes on' : 'fails again'} at a second start` : ''}`);
  process.exit(summary.ok ? 0 : 1);
}
