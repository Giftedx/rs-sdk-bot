// End-to-end impact of a change on the routes (scripts/measure/route-cases.ts) and bench cases: which segments run the
// changed code, which later segments start from a state the change may alter, and what the change did to each
// segment's ticks and outcome. Run it before merging any change to a worker, a route or the bench.
//
// Usage:
//   bun tools/route-impact.ts [--base <ref>] [--head <ref>] [--modules-run <run>[,<run>...] | --no-runtime] [--json]
//     The changed files are `git diff base...head` (default origin/master...HEAD) plus, without --head, the uncommitted
//     and untracked files. Prints, per route, the segments that load a changed file, the segments whose route-table
//     entry changed, and every later segment of those routes. A segment's loaded files come from the module records of
//     a route run (route-chain.ts writes <segment>.modules.json): --modules-run names the run, otherwise the newest
//     recorded run on the base branch is used. A segment with no record falls back to its import closure (bench case
//     hash files, worker-release closure.ts releaseFiles), shown as `static`, which follows every lazy import of the
//     dispatchers and marks more segments than run the code. Also prints the other bench cases whose closure holds
//     changed code, and the entry scripts that run it with no bench case or route segment at all.
//   bun tools/route-impact.ts --run [--base <branch>] [--seeds 7,8,9]
//     Starts the affected routes on GitHub (tools/hosted-route.ts) for the current pushed branch and for the base branch
//     (default master), waits, then compares them as --compare does. A base run of the same route and seeds at the base
//     branch's current commit that passed or still runs is reused instead of starting another.
//   bun tools/route-impact.ts --compare <base run> <head run> [--route <name>] [--allow-outcome]
//     Pairs two route runs by route, seed and segment: ticks, failures and the end-save outcome difference (skills,
//     items per container, vars without clock vars; position is shown but is not an outcome). Exits 1 on a failed
//     head segment or an outcome change (unless --allow-outcome).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { EXTRA_DATA_DEPS_BY_MODULE, ROUTE_QUERY_MODULE, ROUTE_SERVICE_CLIENT, WORKER_SPAWNERS } from '../scripts/measure/dep-cache';
import { manifestMatches, segmentSignature, type RouteManifest } from '../scripts/measure/route-manifest';
import { ghRunWaits, isRouteRun, routeRunTitle, waitForRuns } from './hosted-route';

export { routeRunTitle, segmentSignature };
import {
  diffSaves, fetchRun, fetchRunAsync, fetchRunsParallel, formatDiff, gh, ghAsync, outcomeChanged, parseArtifactName,
  readCachedRun, readSave, repo, ROOT, runFetchKey, RUNS_DIR, segmentModules, type SaveDiff, type SeedRun, type SegmentFiles,
} from './route-runs';
import { materializeAt } from './route-table-at';
export { materializeAt };

const git = (args: string[], cwd = ROOT) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return r.stdout;
};
const lines = (s: string) => s.split('\n').map(l => l.trim().replace(/\\/g, '/')).filter(Boolean);

export function changedFiles(base: string, head?: string): string[] {
  const out = new Set(lines(git(['diff', '--name-only', `${base}...${head ?? 'HEAD'}`])));
  if (!head) {
    for (const f of lines(git(['diff', '--name-only', 'HEAD']))) out.add(f);
    for (const f of lines(git(['ls-files', '--others', '--exclude-standard']))) out.add(f);
  }
  return [...out].sort();
}

export function changedFilesBetween(shaA: string, shaB: string, cwd = ROOT): string[] | null {
  const r = spawnSync('git', ['diff', '--name-only', shaA, shaB], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) return null;
  return lines(r.stdout);
}

const blobDigestMemo = new Map<string, string>();

// Batched sha256 lookup for many paths at `sha` in one `git cat-file --batch` subprocess (~15 ms for 500 files vs ~1.8 s
// spawning `git show` per file). Populates the same memo table as `gitBlobDigestAt`.
export function prefetchGitBlobDigestsAt(sha: string, relPaths: readonly string[], cwd = ROOT): void {
  const missing = [...new Set(relPaths)].filter(p => !blobDigestMemo.has(`${cwd}\0${sha}\0${p}`));
  if (!missing.length) return;
  const input = missing.map(p => `${sha}:${p}\n`).join('');
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd, input, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0 || !r.stdout) return;
  const buf = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(r.stdout);
  let pos = 0;
  for (const relPath of missing) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = buf.subarray(pos, nl).toString('utf8');
    pos = nl + 1;
    const key = `${cwd}\0${sha}\0${relPath}`;
    if (header.endsWith(' missing')) {
      blobDigestMemo.set(key, '-');
      continue;
    }
    const parts = header.split(' ');
    const size = Number(parts[2]);
    if (!Number.isFinite(size) || size < 0 || pos + size > buf.length) break;
    const content = buf.subarray(pos, pos + size);
    pos += size + 1; // trailing newline
    blobDigestMemo.set(key, parts[1] === 'blob' ? createHash('sha256').update(content).digest('hex') : '-');
  }
}

// Content sha256 of `relPath` at git commit `sha`, or '-' when absent at `sha`.
export function gitBlobDigestAt(sha: string, relPath: string, cwd = ROOT): string {
  const key = `${cwd}\0${sha}\0${relPath}`;
  const hit = blobDigestMemo.get(key);
  if (hit !== undefined) return hit;
  const r = spawnSync('git', ['show', `${sha}:${relPath}`], { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  const digest = r.status === 0 ? createHash('sha256').update(r.stdout).digest('hex') : '-';
  blobDigestMemo.set(key, digest);
  return digest;
}

// Git tree entry (mode + object SHA, including submodule gitlink commits) for `relPath` at `sha`.
export function gitTreeEntry(sha: string, relPath: string, cwd = ROOT): string {
  const r = spawnSync('git', ['ls-tree', sha, '--', relPath], { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : '';
}

// SDK pin + patch file list at commit `sha` (matches bench-exec.ts sdkAndPatchesFiles() without using HEAD's working tree).
export function gitSdkPatchFilesAt(sha: string, cwd = ROOT): string[] {
  const r = spawnSync('git', ['ls-tree', '-r', '--name-only', sha, '--', 'rs-sdk.pin', 'patches'], { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return [];
  return lines(r.stdout).filter(f => f === 'rs-sdk.pin' || (f.startsWith('patches/') && f.endsWith('.patch'))).sort();
}

// ---------------------------------------------------------------------------------------------------------------------
// The mapping (pure, tested): changed files + closures + route tables -> affected segments.

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const DEFAULT_SERVICE_FILES: ReadonlySet<string> = new Set([
  'packages/core/src/route-service.ts',
  'packages/core/src/route-worker.ts',
  'packages/core/src/collision-lazy.ts',
]);

export function expandRecordedSegmentDeps(
  recorded: ReadonlySet<string>,
  closure?: ReadonlySet<string>,
  serviceClosure: ReadonlySet<string> = DEFAULT_SERVICE_FILES,
): Set<string> {
  const set = new Set<string>(recorded);
  set.add('bunfig.toml');
  if (closure) for (const f of closure) if (!CODE_FILE.test(f)) set.add(f);
  if (set.has(ROUTE_SERVICE_CLIENT) || set.has(ROUTE_QUERY_MODULE)) {
    for (const f of serviceClosure) set.add(f);
  }
  for (const [spawner, targets] of Object.entries(WORKER_SPAWNERS)) {
    if (!set.has(spawner)) continue;
    for (const t of targets) set.add(t);
  }
  for (const [mod, dataFiles] of Object.entries(EXTRA_DATA_DEPS_BY_MODULE)) {
    if (!set.has(mod)) continue;
    for (const d of dataFiles) set.add(d);
  }
  return set;
}

export type RouteShape = { name: string; segments: { id: string; key: string }[] };
// source: 'runtime' when the hit test used the modules a recorded run loaded; 'static' when it used the import closure,
// which follows every lazy import() of a dispatcher and so marks more segments than run the code.
export type SegmentImpact = { i: number; id: string; key: string; files: string[]; definition: boolean; downstream: boolean; source: 'runtime' | 'static' };
export type RouteImpact = { name: string; first: number | null; segments: SegmentImpact[] };
export type Impact = {
  changed: string[];
  harness: string[];
  routes: RouteImpact[];
  cases: { key: string; files: string[] }[];
  uncovered: { entry: string; files: string[] }[];
  // Cases and entry scripts whose import closure could not be resolved (an import of a missing vendored repo).
  unreadable?: string[];
};

export function analyze(input: {
  changed: readonly string[];
  routes: readonly RouteShape[];
  closures: ReadonlyMap<string, ReadonlySet<string>>;
  harness: ReadonlySet<string>;
  definitionChanged: ReadonlySet<string>;
  otherCases: readonly string[];
  entries?: ReadonlyMap<string, ReadonlySet<string>>;
  // Segment key -> modules a recorded run of that segment loaded.
  runtime?: ReadonlyMap<string, ReadonlySet<string>>;
  serviceClosure?: ReadonlySet<string>;
}): Impact {
  const changed = [...input.changed].sort();
  const harness = changed.filter(f => input.harness.has(f));
  const hits = (key: string, set = input.closures.get(key)) => harness.length ? harness : changed.filter(f => set?.has(f));
  const routes = input.routes.map(r => {
    let first: number | null = null;
    const segments = r.segments.map((s, i) => {
      const recorded = input.runtime?.get(s.key), closure = input.closures.get(s.key);
      // A record lists loaded code only; expand it with Worker thread closures, content pack/script data files,
      // bunfig.toml, and non-code files from the static closure so recorded-dep filtering stays sound.
      const set = recorded ? expandRecordedSegmentDeps(recorded, closure, input.serviceClosure) : closure;
      const files = hits(s.key, set), definition = input.definitionChanged.has(s.key);
      if ((files.length || definition) && first === null) first = i;
      return { i, id: s.id, key: s.key, files, definition, downstream: first !== null && first < i, source: recorded ? 'runtime' as const : 'static' as const };
    });
    return { name: r.name, first, segments };
  });
  const cases = input.otherCases.flatMap(key => { const files = hits(key); return files.length ? [{ key, files }] : []; });
  const covered = new Set([...input.closures.keys()]);
  const uncovered = [...(input.entries ?? new Map()).entries()].flatMap(([entry, closure]) => {
    if (covered.has(entry)) return [];
    const files = changed.filter(f => closure.has(f));
    return files.length ? [{ entry, files }] : [];
  });
  return { changed, harness, routes, cases, uncovered };
}

export function routeSignatures(routes: Record<string, { name: string; segments: Parameters<typeof segmentSignature>[0][] & { id: string }[] }>, keyOf: (route: never, i: number) => string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of Object.values(routes)) r.segments.forEach((s, i) => { out[keyOf(r as never, i)] = segmentSignature(s); });
  return out;
}

export function definitionChanges(base: Record<string, string>, head: Record<string, string>): Set<string> {
  return new Set(Object.keys(head).filter(k => base[k] !== head[k]));
}

// ---------------------------------------------------------------------------------------------------------------------
// Inputs from the repository.


async function headRoutes() {
  const mod = await import('../scripts/measure/route-cases');
  return { routes: mod.ROUTES, segmentKey: mod.segmentKey };
}

function signaturesAt(rev: string): Record<string, string> {
  const file = materializeAt(rev, 'scripts/measure/route-cases.ts');
  const r = spawnSync('bun', [import.meta.path, '--signatures', file], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) {
    console.error(`route-impact: route table at ${rev} unreadable (${(r.stderr || r.stdout).trim().slice(0, 200)}); every segment counts as changed`);
    return {};
  }
  return JSON.parse(r.stdout) as Record<string, string>;
}

// Entry scripts with no bench case: top-level scripts/*.ts files that run on their own.
function entryScripts(): string[] {
  return readdirSync(join(ROOT, 'scripts')).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map(f => `scripts/${f}`).filter(f => readFileSync(join(ROOT, f), 'utf8').includes('import.meta.main'));
}

const PLAIN_ROUTE_TITLE_RE = /^CI route=([a-z0-9-]+) seeds=[0-9,]+ args=\s+ref=\s*$/;
const MODULE_RUNS_INDEX_FILE = join(RUNS_DIR, 'module-runs-index.json');
const CLOSURE_CACHE_FILE = join(RUNS_DIR, 'closure-cache-v1.json');

type ModuleRunsIndex = {
  version: 1;
  branches: Record<string, {
    latestRunId: number;
    totalCount?: number;
    routes: Record<string, { runId: string; headSha: string; segments: number }>;
  }>;
};

function writeJsonAtomic(dest: string, value: unknown): void {
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(tmp, JSON.stringify(value, null, 1));
  renameSync(tmp, dest);
}

function readModuleRunsIndex(indexFile: string): ModuleRunsIndex {
  if (!existsSync(indexFile)) return { version: 1, branches: {} };
  try {
    const raw = JSON.parse(readFileSync(indexFile, 'utf8')) as Partial<ModuleRunsIndex>;
    if (raw?.version === 1 && raw.branches && typeof raw.branches === 'object') return raw as ModuleRunsIndex;
  } catch { /* ignore corrupt cache */ }
  return { version: 1, branches: {} };
}

// The newest plain successful route runs on a branch whose artifacts hold full segment module records, one per route.
export function findModuleRuns(
  branch: string,
  routeNames: readonly string[],
  limit = 100,
  expectedSegments?: ReadonlyMap<string, number>,
): Map<string, string> {
  const slug = repo();
  const runs = (JSON.parse(gh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&status=success&per_page=${limit}`])) as {
    workflow_runs: { id: number; head_sha: string; display_title: string }[];
  }).workflow_runs;
  const found = new Map<string, string>();
  for (const r of runs) {
    if (found.size === routeNames.length) break;
    const titleMatch = PLAIN_ROUTE_TITLE_RE.exec(r.display_title.trim());
    if (!titleMatch) continue;
    const route = titleMatch[1]!;
    if (!routeNames.includes(route) || found.has(route)) continue;
    const arts = (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${r.id}/artifacts?per_page=100`])) as { artifacts: { name: string; expired: boolean }[] }).artifacts;
    const hasMatch = arts.some(a => {
      if (a.expired) return false;
      const m = parseArtifactName(a.name);
      return m?.route === route && m.sha === r.head_sha;
    });
    if (!hasMatch) continue;
    const mods = segmentModules(fetchRun(String(r.id), { route }), route);
    const minSegs = expectedSegments?.get(route) ?? 1;
    if (mods.size >= minSegs) found.set(route, String(r.id));
  }
  return found;
}

// Async + indexed version of findModuleRuns: performs 1 list API call; when the newest run ID on `branch` matches
// `module-runs-index.json` and local artifacts exist on disk, returns immediately with 0 extra API calls. New or
// missing routes are resolved in parallel across all routes.
export async function findModuleRunsAsync(
  branch: string,
  routeNames: readonly string[],
  limit = 100,
  expectedSegments?: ReadonlyMap<string, number>,
  deps?: {
    slug?: string;
    indexFile?: string;
    runsDir?: string;
    runGh?: (args: string[]) => Promise<string>;
  },
): Promise<Map<string, string>> {
  const slug = deps?.slug ?? repo();
  const callGh = deps?.runGh ?? ghAsync;
  const indexFile = deps?.indexFile ?? MODULE_RUNS_INDEX_FILE;
  const runsDir = deps?.runsDir ?? RUNS_DIR;
  const index = readModuleRunsIndex(indexFile);
  const cachedBranch = index.branches[branch];

  // Fast path: when every requested route already has a complete cached entry on disk, a 14 KB `per_page=1` check
  // (~400 ms) verifies BOTH newest run ID AND total_count (catching slower runs created earlier that completed after
  // a faster run!) instead of downloading a 1.35 MB `per_page=100` page.
  const allCachedLocally = !!cachedBranch && cachedBranch.latestRunId > 0 && typeof cachedBranch.totalCount === 'number' && routeNames.every(route => {
    const minSegs = expectedSegments?.get(route) ?? 1;
    const entry = cachedBranch.routes[route];
    return !!entry && entry.segments >= minSegs && !!readCachedRun(entry.runId, { route, runsDir });
  });
  if (allCachedLocally && cachedBranch) {
    const headResp = JSON.parse(await callGh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&status=success&per_page=1`])) as {
      total_count?: number;
      workflow_runs: { id: number }[];
    };
    if (
      headResp.workflow_runs[0]?.id === cachedBranch.latestRunId
      && typeof headResp.total_count === 'number'
      && headResp.total_count === cachedBranch.totalCount
    ) {
      const fast = new Map<string, string>();
      for (const route of routeNames) fast.set(route, cachedBranch.routes[route]!.runId);
      return fast;
    }
  }

  const listResp = JSON.parse(await callGh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&status=success&per_page=${limit}`])) as {
    total_count?: number;
    workflow_runs: { id: number; head_sha: string; display_title: string }[];
  };
  const runs = listResp.workflow_runs;
  const totalCount = typeof listResp.total_count === 'number' ? listResp.total_count : runs.length;

  const latestRunId = runs[0]?.id ?? 0;

  // Candidate passing plain runs grouped per route, newest first.
  const candidatesByRoute = new Map<string, { id: number; head_sha: string }[]>();
  for (const r of runs) {
    const titleMatch = PLAIN_ROUTE_TITLE_RE.exec(r.display_title.trim());
    if (!titleMatch) continue;
    const route = titleMatch[1]!;
    if (!routeNames.includes(route)) continue;
    const list = candidatesByRoute.get(route) ?? [];
    list.push({ id: r.id, head_sha: r.head_sha });
    candidatesByRoute.set(route, list);
  }

  const found = new Map<string, string>();
  const nextRoutes: Record<string, { runId: string; headSha: string; segments: number }> = { ...(cachedBranch?.routes ?? {}) };
  const toResolve: string[] = [];

  for (const route of routeNames) {
    const minSegs = expectedSegments?.get(route) ?? 1;
    const cachedEntry = cachedBranch?.routes[route];
    const cands = candidatesByRoute.get(route) ?? [];
    const newestCand = cands[0];
    const inWindow = !!cachedEntry && cands.some(c => String(c.id) === cachedEntry.runId);
    // Reuse cached entry when it is still in the live run window, no newer candidate exists (or both head run ID and
    // totalCount are unchanged), the cached segment count satisfies minSegs, and local artifacts exist on disk.
    const upToDate = !!cachedEntry
      && cachedEntry.segments >= minSegs
      && inWindow
      && ((cachedBranch?.latestRunId === latestRunId && cachedBranch?.totalCount === totalCount) || String(newestCand?.id) === cachedEntry.runId);
    if (upToDate && readCachedRun(cachedEntry.runId, { route, runsDir })) {
      found.set(route, cachedEntry.runId);
    } else if (cands.length) {
      toResolve.push(route);
    }
  }

  if (toResolve.length) {
    await Promise.all(toResolve.map(async route => {
      const minSegs = expectedSegments?.get(route) ?? 1;
      for (const cand of candidatesByRoute.get(route) ?? []) {
        const arts = (JSON.parse(await callGh(['api', `repos/${slug}/actions/runs/${cand.id}/artifacts?per_page=100`])) as {
          artifacts: { name: string; expired: boolean }[];
        }).artifacts;
        const hasMatch = arts.some(a => {
          if (a.expired) return false;
          const m = parseArtifactName(a.name);
          return m?.route === route && m.sha === cand.head_sha;
        });
        if (!hasMatch) continue;
        // The run list asked for status=success, so each candidate has completed.
        const fetched = await fetchRunAsync(String(cand.id), { route, artifacts: arts, runsDir, slug, runGh: callGh, runStatus: 'completed' });
        const mods = segmentModules(fetched, route);
        if (mods.size >= minSegs) {
          found.set(route, String(cand.id));
          nextRoutes[route] = { runId: String(cand.id), headSha: cand.head_sha, segments: mods.size };
          break;
        }
      }
    }));
  }

  if (latestRunId > 0 && (cachedBranch?.latestRunId !== latestRunId || cachedBranch?.totalCount !== totalCount || toResolve.length > 0)) {
    index.branches[branch] = { latestRunId, totalCount, routes: nextRoutes };
    try { writeJsonAtomic(indexFile, index); } catch { /* cache write is best-effort */ }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// Sound local closure index cache (keyed by HEAD SHA + vendor/rs-sdk gitlink + clean/dirty git status).

export type ClosureCacheSnapshot = {
  version: 1;
  headSha: string;
  vendorGitlink: string;
  closures: Record<string, string[]>;
  entries: Record<string, string[]>;
  caseEntries: string[];
  harness: string[];
  harnessFiles: string[];
  sdkPatchFiles: string[];
  routeTableDeps: string[];
  benchCaseLoaderDeps: string[];
  serviceClosure: string[];
};

const STRUCTURAL_CLOSURE_FILES = new Set([
  'bunfig.toml',
  'package.json',
  'bun.lock',
  'rs-sdk.pin',
  'scripts/measure/aio-bench-cases.ts',
  'scripts/measure/route-cases.ts',
  'scripts/measure/bench-exec.ts',
]);

// Classifies `git status --porcelain` lines into pure in-place edits (`modified`) vs structural changes
// (untracked, added, deleted, renamed, copied, or unmerged) that can alter module resolution or entry discovery.
export function classifyGitStatus(porcelain: string): { modified: string[]; structural: string[] } {
  const modified: string[] = [];
  const structural: string[] = [];
  for (const rawLine of porcelain.split('\n')) {
    if (!rawLine || rawLine.length < 4) continue;
    const xy = rawLine.slice(0, 2);
    const path = rawLine.slice(3).trim().replace(/\\/g, '/');
    if (!path) continue;
    // Pure in-place modification in worktree and/or index: ' M', 'M ', 'MM'.
    if (xy === ' M' || xy === 'M ' || xy === 'MM') {
      modified.push(path);
    } else {
      structural.push(path);
    }
  }
  return { modified: [...new Set(modified)].sort(), structural: [...new Set(structural)].sort() };
}

export type ClosureReusePlan =
  | { mode: 'full-hit' }
  | { mode: 'partial'; staleCases: Set<string>; staleEntries: Set<string>; recomputeService: boolean }
  | { mode: 'miss'; reason: string };

// Decides whether a cached ClosureCacheSnapshot at `headSha` is 100% sound to reuse (fully or partially) given
// the current working tree state. Fails closed on HEAD change, submodule change, dirty submodule, any added/deleted/
// renamed/untracked file, or any edit to structural harness/route-table/bench-case-loader/top-level-entry files.
export function planClosureReuse(
  cached: ClosureCacheSnapshot | null,
  state: { headSha: string; vendorGitlink: string; vendorDirty: string; modified: readonly string[]; structural: readonly string[] },
): ClosureReusePlan {
  if (!cached || cached.version !== 1) return { mode: 'miss', reason: 'no valid cache' };
  if (!state.headSha || cached.headSha !== state.headSha) return { mode: 'miss', reason: 'headSha changed' };
  if (!state.vendorGitlink || cached.vendorGitlink !== state.vendorGitlink) return { mode: 'miss', reason: 'vendor gitlink changed' };
  if (state.vendorDirty.trim().length > 0) return { mode: 'miss', reason: 'vendor working tree dirty' };
  if (state.structural.length > 0) return { mode: 'miss', reason: 'structural working tree change' };
  if (state.modified.length === 0) return { mode: 'full-hit' };

  const structuralSet = new Set<string>([
    ...STRUCTURAL_CLOSURE_FILES,
    ...cached.harness,
    ...cached.routeTableDeps,
    ...cached.benchCaseLoaderDeps,
  ]);
  const caseEntrySet = new Set<string>(cached.caseEntries);
  const TOP_LEVEL_SCRIPT_RE = /^scripts\/[^/]+\.ts$/;
  for (const f of state.modified) {
    if (
      f.startsWith('patches/')
      || f === 'vendor/rs-sdk'
      || f.startsWith('vendor/rs-sdk/')
      || f.startsWith('packages/core/src/worker-release')
      || structuralSet.has(f)
      || (TOP_LEVEL_SCRIPT_RE.test(f) && !f.endsWith('.test.ts') && !caseEntrySet.has(f) && !(f in cached.entries))
    ) {
      return { mode: 'miss', reason: `structural file modified: ${f}` };
    }
  }
  const modSet = new Set(state.modified);
  const staleCases = new Set<string>();
  for (const [k, files] of Object.entries(cached.closures)) {
    if (files.some(f => modSet.has(f))) staleCases.add(k);
  }
  const staleEntries = new Set<string>();
  for (const [e, files] of Object.entries(cached.entries)) {
    if (files.some(f => modSet.has(f))) staleEntries.add(e);
  }
  const recomputeService = cached.serviceClosure.some(f => modSet.has(f));
  return { mode: 'partial', staleCases, staleEntries, recomputeService };
}

function readClosureCache(cacheFile = CLOSURE_CACHE_FILE): ClosureCacheSnapshot | null {
  if (!existsSync(cacheFile)) return null;
  try {
    const raw = JSON.parse(readFileSync(cacheFile, 'utf8')) as Partial<ClosureCacheSnapshot>;
    if (raw?.version !== 1 || typeof raw.headSha !== 'string' || !raw.closures || !raw.entries) return null;
    return raw as ClosureCacheSnapshot;
  } catch {
    return null;
  }
}

function gitWorkingTreeState(cwd = ROOT): { headSha: string; vendorGitlink: string; vendorDirty: string; modified: string[]; structural: string[] } {
  const headSha = git(['rev-parse', 'HEAD'], cwd).trim();
  const vendorGitlink = gitTreeEntry(headSha, 'vendor/rs-sdk', cwd);
  const status = classifyGitStatus(git(['status', '--porcelain'], cwd));
  const vendorDir = join(cwd, 'vendor', 'rs-sdk');
  let vendorDirty = '';
  if (existsSync(vendorDir)) {
    const vr = spawnSync('git', ['status', '--porcelain'], { cwd: vendorDir, encoding: 'utf8', windowsHide: true });
    vendorDirty = vr.status === 0 ? vr.stdout.trim() : 'unreadable';
  }
  return { headSha, vendorGitlink, vendorDirty, modified: status.modified, structural: status.structural };
}

type LoadedClosures = {
  closures: Map<string, Set<string>>;
  entries: Map<string, Set<string>>;
  harness: Set<string>;
  harnessFiles: string[];
  sdkPatchFiles: string[];
  routeTableDeps: Set<string>;
  serviceClosure: Set<string>;
  unreadable: string[];
  cacheMode: ClosureReusePlan['mode'];
};

async function loadClosureData(cacheFile = CLOSURE_CACHE_FILE): Promise<LoadedClosures> {
  const state = gitWorkingTreeState(ROOT);
  const cached = readClosureCache(cacheFile);
  const plan = planClosureReuse(cached, state);

  if (plan.mode === 'full-hit' && cached) {
    return {
      closures: new Map(Object.entries(cached.closures).map(([k, v]) => [k, new Set(v)])),
      entries: new Map(Object.entries(cached.entries).map(([k, v]) => [k, new Set(v)])),
      harness: new Set(cached.harness),
      harnessFiles: cached.harnessFiles,
      sdkPatchFiles: cached.sdkPatchFiles,
      routeTableDeps: new Set(cached.routeTableDeps),
      serviceClosure: new Set(cached.serviceClosure),
      unreadable: [],
      cacheMode: 'full-hit',
    };
  }

  const [{ resolveCaseEntries, benchHarnessFiles, entryClosureFiles, sdkAndPatchesFiles }, { releaseFiles }, { benchCases }] = await Promise.all([
    import('../scripts/measure/bench-exec'),
    import('../packages/core/src/worker-release'),
    import('../scripts/measure/aio-bench-cases'),
  ]);
  const memo = new Map();
  const rel = (p: string) => posix.normalize(p.replace(/\\/g, '/').replace(ROOT.replace(/\\/g, '/') + '/', ''));
  const unreadable: string[] = [];
  const closureOf = (label: string, entryList: string[]) => {
    try { return new Set(releaseFiles(entryList, ROOT, memo).map(rel)); }
    catch (e) { unreadable.push(`${label}: ${String(e).slice(0, 160)}`); return null; }
  };

  if (plan.mode === 'partial' && cached) {
    const closures = new Map(Object.entries(cached.closures).map(([k, v]) => [k, new Set(v)]));
    if (plan.staleCases.size > 0) {
      const byKey = new Map(benchCases().map(c => [c.key, c]));
      for (const k of plan.staleCases) {
        const c = byKey.get(k);
        if (!c) continue;
        const cl = closureOf(k, resolveCaseEntries(c));
        if (cl) closures.set(k, cl);
      }
    }
    const entries = new Map(Object.entries(cached.entries).map(([k, v]) => [k, new Set(v)]));
    for (const e of plan.staleEntries) {
      const cl = closureOf(e, [e]);
      if (cl) entries.set(e, cl);
    }
    const serviceClosure = plan.recomputeService
      ? new Set(entryClosureFiles(['packages/core/src/route-service.ts', 'packages/core/src/route-worker.ts']).map(rel))
      : new Set(cached.serviceClosure);
    return {
      closures,
      entries,
      harness: new Set(cached.harness),
      harnessFiles: cached.harnessFiles,
      sdkPatchFiles: cached.sdkPatchFiles,
      routeTableDeps: new Set(cached.routeTableDeps),
      serviceClosure,
      unreadable,
      cacheMode: 'partial',
    };
  }

  const allCases = benchCases();
  const closures = new Map<string, Set<string>>();
  for (const c of allCases) { const cl = closureOf(c.key, resolveCaseEntries(c)); if (cl) closures.set(c.key, cl); }
  const harnessFiles = benchHarnessFiles().map(rel);
  const sdkPatchFiles = sdkAndPatchesFiles().map(rel);
  const harness = new Set([...harnessFiles, ...sdkPatchFiles]);
  const serviceClosure = new Set(entryClosureFiles(['packages/core/src/route-service.ts', 'packages/core/src/route-worker.ts']).map(rel));
  const routeTableDeps = new Set(releaseFiles(['scripts/measure/route-cases.ts'], ROOT, memo).map(rel));
  const benchCaseLoaderDeps = new Set(releaseFiles(['scripts/measure/aio-bench-cases.ts'], ROOT, memo).map(rel));
  const entries = new Map<string, Set<string>>();
  const caseEntries = new Set(allCases.flatMap(c => resolveCaseEntries(c).map(rel)));
  for (const e of entryScripts()) {
    if (caseEntries.has(e)) continue;
    const cl = closureOf(e, [e]);
    if (cl) entries.set(e, cl);
  }

  // Only persist the baseline cache on a strictly clean working tree with zero unreadable closures.
  if (state.modified.length === 0 && state.structural.length === 0 && state.vendorDirty.length === 0 && unreadable.length === 0) {
    const snapshot: ClosureCacheSnapshot = {
      version: 1,
      headSha: state.headSha,
      vendorGitlink: state.vendorGitlink,
      closures: Object.fromEntries([...closures.entries()].map(([k, s]) => [k, [...s]])),
      entries: Object.fromEntries([...entries.entries()].map(([k, s]) => [k, [...s]])),
      caseEntries: [...caseEntries],
      harness: [...harness],
      harnessFiles,
      sdkPatchFiles,
      routeTableDeps: [...routeTableDeps],
      benchCaseLoaderDeps: [...benchCaseLoaderDeps],
      serviceClosure: [...serviceClosure],
    };
    try { writeJsonAtomic(cacheFile, snapshot); } catch { /* cache write is best-effort */ }
  }
  return { closures, entries, harness, harnessFiles, sdkPatchFiles, routeTableDeps, serviceClosure, unreadable, cacheMode: 'miss' };
}

export async function computeImpact(
  base: string,
  head?: string,
  moduleRuns: ReadonlyMap<string, string> = new Map(),
  preloaded?: LoadedClosures,
): Promise<Impact> {
  const changed = changedFiles(base, head);
  const loaded = preloaded ?? await loadClosureData();
  const { routes, segmentKey } = await headRoutes();
  // With --head, the route table is read at that revision; segments it does not have are left out. Closures and module
  // records still come from the working tree and the recorded runs.
  const headSig = head ? signaturesAt(head) : routeSignatures(routes as never, segmentKey as never);
  const shapes = Object.values(routes)
    .map(r => ({ name: r.name, segments: r.segments.map((s, i) => ({ id: s.id, key: segmentKey(r, i) })).filter(s => s.key in headSig) }))
    .filter(r => r.segments.length);
  const routeKeys = new Set(shapes.flatMap(r => r.segments.map(s => s.key)));
  const defs = changed.some(f => loaded.routeTableDeps.has(f)) ? definitionChanges(signaturesAt(base), headSig) : new Set<string>();
  const runtime = new Map<string, Set<string>>();
  const runRequests = shapes
    .map(r => ({ name: r.name, run: moduleRuns.get(r.name) }))
    .filter((x): x is { name: string; run: string } => !!x.run);
  if (runRequests.length) {
    const fetched = await fetchRunsParallel(runRequests.map(x => ({ run: x.run, route: x.name })));
    for (const r of shapes) {
      const run = moduleRuns.get(r.name);
      if (!run) continue;
      const seeds = fetched.get(runFetchKey(run, r.name)) ?? [];
      const mods = segmentModules(seeds, r.name);
      r.segments.forEach((s, i) => { const m = mods.get(`${String(i).padStart(2, '0')}-${s.id}`); if (m) runtime.set(s.key, m); });
    }
  }
  return {
    ...analyze({
      changed,
      routes: shapes,
      closures: loaded.closures,
      harness: loaded.harness,
      definitionChanged: defs,
      otherCases: [...loaded.closures.keys()].filter(k => !routeKeys.has(k)),
      entries: loaded.entries,
      runtime,
      serviceClosure: loaded.serviceClosure,
    }),
    unreadable: loaded.unreadable,
  };
}

export function formatImpact(x: Impact): string {
  const out: string[] = [`changed files: ${x.changed.length}`];
  if (x.harness.length) out.push(`bench harness or SDK changed (${x.harness.join(', ')}): every segment and case is affected`);
  const affected = x.routes.filter(r => r.first !== null);
  out.push('', `routes affected: ${affected.length} of ${x.routes.length}`);
  for (const r of x.routes) {
    if (r.first === null) { out.push(`  ${r.name}: not affected`); continue; }
    out.push(`  ${r.name}: from segment ${String(r.first).padStart(2, '0')}-${r.segments[r.first]!.id}`);
    for (const s of r.segments) {
      const why = s.files.length ? `runs ${s.files.join(', ')} (${s.source})` : s.definition ? 'route-table entry changed' : s.downstream ? 'later segment: start state may change' : '';
      if (why) out.push(`    ${String(s.i).padStart(2, '0')}-${s.id}  ${why}${s.files.length && s.definition ? '; route-table entry changed' : ''}`);
    }
  }
  if (x.routes.some(r => r.segments.some(s => s.files.length && s.source === 'static'))) {
    out.push('  (static = import closure, which follows every lazy import of the quest and skill dispatchers; a run with module records narrows it: --modules-run <run>)');
  }
  out.push('', `other bench cases whose import closure holds changed code: ${x.cases.length}`);
  // A shared dispatcher puts a file in hundreds of closures; past this many the list says little (--json has it).
  if (x.cases.length <= 25) for (const c of x.cases) out.push(`  ${c.key}  (${c.files.slice(0, 3).join(', ')}${c.files.length > 3 ? ', ...' : ''})`);
  else out.push('  (a shared dispatcher puts the file in most closures; pick cases by the worker you changed, or read --json)');
  out.push('', `entry scripts running changed code with no bench case or route segment: ${x.uncovered.length}`);
  for (const u of x.uncovered.slice(0, 40)) out.push(`  ${u.entry}  (${u.files.slice(0, 3).join(', ')}${u.files.length > 3 ? ', ...' : ''})`);
  if (x.unreadable?.length) {
    out.push('', `closures not resolved (not checked): ${x.unreadable.length}`);
    for (const u of x.unreadable.slice(0, 10)) out.push(`  ${u}`);
  }
  if (affected.length) {
    const refusal = staticFullChainRefusal(x, false);
    out.push('', refusal ?? 'next: push the branch, then `bun tools/route-impact.ts --run` (both sides on GitHub, paired seeds)');
  }
  return out.join('\n');
}

/**
 * Blocks accidental cold 2x3-seed full-chain runs when static fallback hits segment 00 or >=15 segments.
 * Fast verification uses local lockstep, targeted hosted-bench patterns, `--args '--from <seg>'`, or explicit `--full-chain`.
 */
export function staticFullChainRefusal(impact: Impact, fullChain: boolean): string | null {
  if (fullChain) return null;
  const broad = impact.routes.filter(r =>
    r.first !== null && (
      (r.first === 0 && r.segments.some(s => s.files.length > 0 && s.source === 'static'))
      || r.segments.filter(s => s.source === 'static').length >= 15
    ));
  if (!broad.length) return null;
  const names = broad.map(r => r.name).join(', ');
  return `route-impact: static import closure spans ${names} from segment 00; skipping slow full-chain run (pass --full-chain if you intentionally want a full 71-stage A/B replay).\n`
    + `fast checks instead:\n`
    + `  - bun test <changed test files> && bun tools/typecheck-narrow.ts\n`
    + `  - bun run bench <case> --parallel 1   (or bun tools/hosted-bench.ts '<pattern>' --seeds 7,8,9 --ref <branch>)\n`
    + `  - bun tools/hosted-route.ts ${broad[0]!.name} --seeds 7 --ref <branch> --args '--from <segment>'`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Comparing two runs.

// baseAbsent / headAbsent: the segment is not in that side's route (a segment the change adds or removes).
// baseSegment: the base `NN-id` name when the segment moved to another index (matched by its bare id).
export type SegmentCompare = { route: string; seed: number; segment: string; baseSegment?: string; baseTicks: number | null; headTicks: number | null; baseOk: boolean; headOk: boolean; diff: SaveDiff | null; baseAbsent?: boolean; headAbsent?: boolean };

const rowTicks = (r: Record<string, unknown> | null) => (typeof r?.ticks === 'number' ? r.ticks : null);
const rowOk = (r: Record<string, unknown> | null) => r?.ok === true;

// A segment pairs with the base segment of the same `NN-id` name, else with an unpaired base segment of the same bare
// id: a segment put into or taken out of the route moves the index of every later one. Rows keep the head order; a
// base-only segment comes after the head row of the base segment before it.
export function compareSeeds(base: SeedRun, head: SeedRun): SegmentCompare[] {
  const byI = (a: SegmentFiles, b: SegmentFiles) => a.i - b.i;
  const bs = [...base.segments].sort(byI), hs = [...head.segments].sort(byI);
  const pair = new Map<SegmentFiles, SegmentFiles>(), used = new Set<SegmentFiles>();
  for (const h of hs) {
    const b = bs.find(s => s.name === h.name && !used.has(s));
    if (b) { pair.set(h, b); used.add(b); }
  }
  for (const h of hs) {
    if (pair.has(h)) continue;
    const b = bs.find(s => s.id === h.id && !used.has(s));
    if (b) { pair.set(h, b); used.add(b); }
  }
  const row = (b: SegmentFiles | null, h: SegmentFiles | null): SegmentCompare => {
    const diff = b?.save && h?.save && rowOk(b.row) && rowOk(h.row) ? diffSaves(readSave(b.save), readSave(h.save)) : null;
    return {
      route: head.route, seed: head.seed, segment: (h ?? b)!.name, ...(b && h && b.name !== h.name ? { baseSegment: b.name } : {}),
      baseTicks: rowTicks(b?.row ?? null), headTicks: rowTicks(h?.row ?? null),
      baseOk: rowOk(b?.row ?? null), headOk: rowOk(h?.row ?? null), diff, baseAbsent: !b, headAbsent: !h,
    };
  };
  const out: SegmentCompare[] = [], done = new Set<SegmentFiles>();
  const removedBefore = (end: number) => {
    for (const b of bs.slice(0, end)) if (!used.has(b) && !done.has(b)) { done.add(b); out.push(row(b, null)); }
  };
  for (const h of hs) {
    const b = pair.get(h) ?? null;
    if (b) removedBefore(bs.indexOf(b));
    out.push(row(b, h));
  }
  removedBefore(bs.length);
  return out;
}

// missing: expected route and seed runs with no artifact on one side (a job that failed before it saved one). Missing
// evidence, or no rows at all, fails the comparison.
export function formatCompare(rows: SegmentCompare[], missing: readonly string[] = []): { text: string; failed: boolean; outcome: boolean } {
  const out: string[] = [];
  let failed = missing.length > 0 || rows.length === 0, outcome = false;
  for (const m of missing) out.push(`MISSING ${m}`);
  if (!rows.length) out.push('MISSING no segment was compared');
  const byRoute = new Map<string, SegmentCompare[]>();
  for (const r of rows) byRoute.set(r.route, [...(byRoute.get(r.route) ?? []), r]);
  for (const [route, rs] of byRoute) {
    out.push(`${route}`);
    const seeds = [...new Set(rs.map(r => r.seed))].sort((a, b) => a - b);
    // compareSeeds gives the rows in route order.
    const segs = [...new Set(rs.map(r => r.segment))];
    const cell = (r?: SegmentCompare) => {
      if (!r) return '-';
      if (r.headAbsent) return `${r.baseTicks ?? 'FAIL'}->removed`;
      if (!r.headOk) return r.baseOk ? `${r.baseTicks}->FAIL` : r.baseAbsent ? 'new FAIL' : 'FAIL both';
      if (r.baseAbsent) return `new ${r.headTicks}`;
      if (!r.baseOk) return `FAIL->${r.headTicks}`;
      const d = (r.headTicks ?? 0) - (r.baseTicks ?? 0);
      return `${r.baseTicks}->${r.headTicks} ${d > 0 ? '+' : ''}${d}${r.diff && outcomeChanged(r.diff) ? ' !' : ''}`;
    };
    const total = (seed: number, side: 'baseTicks' | 'headTicks') => rs.filter(r => r.seed === seed).reduce((n, r) => n + (r[side] ?? 0), 0);
    const table = [
      ['segment', ...seeds.map(s => `seed ${s}`)],
      ...segs.map(s => [s, ...seeds.map(seed => cell(rs.find(r => r.seed === seed && r.segment === s)))]),
      ['total', ...seeds.map(seed => { const b = total(seed, 'baseTicks'), h = total(seed, 'headTicks'); return `${b}->${h} ${h - b > 0 ? '+' : ''}${h - b}`; })],
    ];
    const w = table[0]!.map((_, c) => Math.max(c ? 18 : 14, ...table.map(t => t[c]!.length + 2)));
    for (const t of table) out.push(t.map((x, c) => (c ? x.padStart(w[c]!) : x.padEnd(w[c]!))).join(''));
    const moved = [...new Map(rs.filter(r => r.baseSegment).map(r => [r.segment, r.baseSegment!])).entries()];
    if (moved.length) out.push(`moved (base -> head): ${moved.map(([h, b]) => `${b} -> ${h}`).join(', ')}`);
    for (const r of rs) {
      // A segment the change removes or adds is a route change: an outcome change, not a head failure.
      if (!r.headOk && !r.headAbsent) failed = true;
      if ((r.diff && outcomeChanged(r.diff)) || r.headAbsent || r.baseAbsent) outcome = true;
      const d = r.diff ? formatDiff(r.diff) : [];
      if (d.length) out.push(`  seed ${r.seed} ${r.segment}: ${d.join('; ')}`);
    }
    out.push('');
  }
  out.push('! = the end save differs in skills, items or vars; position alone is listed but is not an outcome change');
  out.push(failed ? `RESULT ${missing.length || !rows.length ? 'evidence missing' : 'a head segment failed'}` : outcome ? 'RESULT outcome changed: read every listed difference before merging' : 'RESULT ok: no failure and no outcome change');
  return { text: out.join('\n'), failed, outcome };
}

// Pairs the seeds of two runs. Each expected seed (default: every seed either run has) must exist on both sides for
// every route either run has; a missing side is listed, not skipped.
export function pairRuns(base: readonly SeedRun[], head: readonly SeedRun[], expected?: readonly number[]): { rows: SegmentCompare[]; missing: string[] } {
  const rows: SegmentCompare[] = [], missing: string[] = [];
  const routes = [...new Set([...base, ...head].map(r => r.route))].sort();
  for (const route of routes) {
    const seeds = expected ?? [...new Set([...base, ...head].filter(r => r.route === route).map(r => r.seed))].sort((a, b) => a - b);
    for (const seed of seeds) {
      const b = base.find(x => x.route === route && x.seed === seed), h = head.find(x => x.route === route && x.seed === seed);
      if (!h) missing.push(`head ${route} seed ${seed}: no artifact`);
      if (!b) missing.push(`base ${route} seed ${seed}: no artifact`);
      if (b && h) rows.push(...compareSeeds(b, h));
    }
  }
  return { rows, missing };
}

export function compareRuns(baseRun: string, headRun: string, route?: string, expected?: readonly number[]) {
  return pairRuns(fetchRun(baseRun, { route }), fetchRun(headRun, { route }), expected);
}

export async function compareRunsAsync(baseRun: string, headRun: string, route?: string, expected?: readonly number[]) {
  const fetched = await fetchRunsParallel([{ run: baseRun, route }, { run: headRun, route }]);
  return pairRuns(
    fetched.get(runFetchKey(baseRun, route)) ?? [],
    fetched.get(runFetchKey(headRun, route)) ?? [],
    expected,
  );
}

// ---------------------------------------------------------------------------------------------------------------------

type RunInfo = { id: number; status: string; conclusion: string | null; display_title: string; head_sha?: string; head_branch?: string };

type ArtifactInfo = { name: string; expired: boolean };

// A base run to reuse: a plain run of `route` on exactly `seeds` at commit `sha` that passed or still runs. Every PR
// checked against one master commit compares with the same base, so one run serves them all instead of one per PR.
// A finished run must still hold an unexpired artifact for each seed (ci.yml keeps them 7 days); a run without them
// gives no base evidence, so a new base run is started instead. Queued runs with no jobs materialized yet still match
// via their exact workflow title so back-to-back callers do not double-dispatch.
export function pickBaseRun(
  runs: readonly RunInfo[],
  jobsOf: (id: number) => string[],
  route: string,
  seeds: string,
  artifactsOf: (id: number) => ArtifactInfo[],
  expectedSha?: string,
): string | undefined {
  const seedNos = seeds.split(',').map(Number);
  for (const r of runs) {
    if (r.status === 'completed' && r.conclusion !== 'success') continue;
    if (r.display_title.trim() !== routeRunTitle(route, seeds).trim()) continue;
    const jobs = jobsOf(r.id);
    if (r.status !== 'queued' || jobs.length > 0) {
      if (!isRouteRun(jobs, route, seedNos)) continue;
    }
    if (r.status === 'completed') {
      const wantSha = expectedSha ?? r.head_sha;
      const held = new Set(
        artifactsOf(r.id)
          .filter(a => !a.expired)
          .map(a => parseArtifactName(a.name))
          .filter(m => m?.route === route && (!wantSha || m.sha === wantSha))
          .map(m => m!.seed),
      );
      if (!seedNos.every(s => held.has(s))) continue;
    }
    return String(r.id);
  }
  return undefined;
}

export type ReusableRunMatch = {
  id: string;
  sha: string;
  branch?: string;
  mode: 'exact' | 'manifest' | 'zero-diff';
};

const TEST_FILE_RE = /\.test\.[cm]?[jt]sx?$/;
const RUNTIME_OR_DATA_PATH_RE = /^(?:packages\/|scripts\/|knowledge\/|patches\/|vendor\/|rs-sdk\.pin$|bunfig\.toml$|package\.json$|bun\.lock$)/;
const isPatchOrVendorPath = (f: string) =>
  f === 'rs-sdk.pin' || f.startsWith('patches/') || f === 'vendor/rs-sdk' || f.startsWith('vendor/rs-sdk/');
const isNonTestRuntimePath = (f: string) => RUNTIME_OR_DATA_PATH_RE.test(f) && !TEST_FILE_RE.test(f);

// Content-addressed cross-commit and cross-branch run reuse: finds an existing passing or in-progress plain run of
// `route` on `seeds` whose inputs are provably identical to `targetSha`:
//   1. `exact`: candidate head_sha === targetSha.
//   2. `zero-diff`: in-progress/queued run or pre-manifest completed run whose symmetric git diff against `targetSha`
//      touches zero files in the conservative static union closure (when `allowCodeZeroDiff` is true, i.e., `targetSha`
//      is HEAD where `conservativeClosure` was built) OR zero non-test runtime/data paths (when `allowCodeZeroDiff` is
//      false, e.g., `baseSha` whose closure could contain an import that HEAD removed), and keeps identical vendor/patch
//      state.
//   3. `manifest`: completed passing run whose per-seed route-manifest.json matches `targetSha` via manifestMatches()
//      (matching DEP_CACHE_VERSION, SAVE_FINGERPRINT_VERSION, harness/SDK/patch sets, vendor submodule gitlink, zero
//      patch/vendor diff between candSha and targetSha, segment signatures, env, and every loaded/Worker/data file sha256
//      at `targetSha`).
export function pickContentAddressedRun(input: {
  runs: readonly RunInfo[];
  route: string;
  seeds: string;
  targetSha: string;
  segmentSignatures: readonly { key: string; signature: string }[];
  harnessFiles: readonly string[];
  sdkPatchFiles: readonly string[];
  conservativeClosure: ReadonlySet<string>;
  // True only when `conservativeClosure` was computed at `targetSha` itself (HEAD). When false (e.g., `baseSha`),
  // zero-diff only skips non-runtime diffs (docs/tools/tests) and falls through to manifest verification for code edits.
  allowCodeZeroDiff?: boolean;
  jobsOf: (id: number) => string[];
  artifactsOf: (id: number) => ArtifactInfo[];
  manifestsOf: (id: number, seedNos: readonly number[]) => Map<number, RouteManifest> | null;
  diffBetween: (shaA: string, shaB: string) => string[] | null;
  treeEntryAt: (sha: string, relPath: string) => string;
  digestAt: (sha: string, relPath: string) => string;
  prefetchAt?: (sha: string, relPaths: readonly string[]) => void;
  env?: readonly [string, string][];
}): ReusableRunMatch | undefined {
  const seedNos = input.seeds.split(',').map(Number);
  const [titleHead, titleTail] = routeRunTitle(input.route, input.seeds, '\0').split('\0') as [string, string];
  const targetVendor = input.treeEntryAt(input.targetSha, 'vendor/rs-sdk');
  const allowCodeZeroDiff = input.allowCodeZeroDiff ?? true;
  // A head run dispatched with only `--hydrate-run <id>` reuses that run's matching segments and runs the rest, so it
  // gives the same evidence as a plain run. Any other argument changes what runs.
  const reusableTitle = (title: string): boolean => {
    const t = title.trim();
    if (t === `${titleHead}${titleTail}`.trim()) return true;
    if (!t.startsWith(titleHead) || !t.endsWith(titleTail)) return false;
    return /^--hydrate-run \d{1,12}$/.test(t.slice(titleHead.length, t.length - titleTail.length));
  };

  const eligible = (r: RunInfo): boolean => {
    if (r.status === 'completed' && r.conclusion !== 'success') return false;
    if (!reusableTitle(r.display_title)) return false;
    const jobs = input.jobsOf(r.id);
    if (r.status !== 'queued' || jobs.length > 0) {
      if (!isRouteRun(jobs, input.route, seedNos)) return false;
    }
    if (r.status === 'completed') {
      const held = new Set(
        input.artifactsOf(r.id)
          .filter(a => !a.expired)
          .map(a => parseArtifactName(a.name))
          .filter(m => m?.route === input.route && (!r.head_sha || m.sha === r.head_sha))
          .map(m => m!.seed),
      );
      if (!seedNos.every(s => held.has(s))) return false;
    }
    return true;
  };

  // Pass 1: exact targetSha match (prefers exact commit before scanning cross-commit candidates).
  for (const r of input.runs) {
    if (r.head_sha !== input.targetSha) continue;
    if (eligible(r)) return { id: String(r.id), sha: r.head_sha, branch: r.head_branch, mode: 'exact' };
  }

  // Pass 2: cross-commit / cross-branch content-addressed reuse.
  for (const r of input.runs) {
    const candSha = r.head_sha;
    if (!candSha || candSha === input.targetSha) continue;
    if (!eligible(r)) continue;
    // Submodule gitlink must match (any vendor/rs-sdk commit bump forces miss).
    const candVendor = input.treeEntryAt(candSha, 'vendor/rs-sdk');
    if (!targetVendor || candVendor !== targetVendor) continue;

    // Symmetric diff between candSha and targetSha. Required fail-closed for both zero-diff and vendorMatched.
    const diff = input.diffBetween(candSha, input.targetSha);
    const touchesPatch = diff === null || diff.some(isPatchOrVendorPath);

    // Fast path: symmetric diff touches zero relevant files (works for both completed and in-progress runs without
    // downloading any artifact!).
    if (diff !== null && !touchesPatch) {
      const safe = allowCodeZeroDiff
        ? diff.every(f => !input.conservativeClosure.has(f))
        : diff.every(f => !isNonTestRuntimePath(f));
      if (safe) {
        return { id: String(r.id), sha: candSha, branch: r.head_branch, mode: 'zero-diff' };
      }
    }

    // Manifest path (completed passing runs): proves input identity against the segment's exact recorded deps even
    // when an unrelated static-closure branch changed or HEAD removed an import that candSha/baseSha still used.
    if (r.status === 'completed' && !touchesPatch) {
      const manifests = input.manifestsOf(r.id, seedNos);
      if (!manifests || !seedNos.every(s => manifests.has(s))) continue;
      // Ensure every sdkPatchFile at targetSha also existed identically at candSha (so clean-runner vendorTreeDigest matches).
      input.prefetchAt?.(candSha, input.sdkPatchFiles);
      input.prefetchAt?.(input.targetSha, input.sdkPatchFiles);
      const sdkSame = input.sdkPatchFiles.every(f => input.digestAt(candSha, f) === input.digestAt(input.targetSha, f));
      if (!sdkSame) continue;
      if (input.prefetchAt) {
        const toFetch = new Set<string>();
        for (const seed of seedNos) {
          for (const rel of Object.keys(manifests.get(seed)!.allDeps)) toFetch.add(rel);
        }
        input.prefetchAt(input.targetSha, [...toFetch]);
      }
      const allSeedsMatch = seedNos.every(seed => {
        const m = manifests.get(seed)!;
        return manifestMatches(m, {
          route: input.route,
          seed,
          args: '',
          sets: [],
          env: input.env ?? [],
          segmentSignatures: input.segmentSignatures,
          harnessFiles: input.harnessFiles,
          sdkPatchFiles: input.sdkPatchFiles,
          vendorMatched: true,
          digestOf: rel => input.digestAt(input.targetSha, rel),
        }).ok;
      });
      if (allSeedsMatch) {
        return { id: String(r.id), sha: candSha, branch: r.head_branch, mode: 'manifest' };
      }
    }
  }
  return undefined;
}

// The head runs the branch and the base runs the base tip, so a branch without some base commits shows their changes
// as its own (a master logout change read as a PR's tick change in all 9 routes).
export function behindRefusal(behind: number, branch: string, base: string): string | null {
  return behind > 0 ? `rebase ${branch} onto origin/${base} first: it lacks ${behind} commit(s) of ${base}, whose changes would show as its own` : null;
}

export const DIRTY_TREE_STATUS_ARGS = ['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=dirty'] as const;

export function dirtyTreeRefusal(porcelain: string): string | null {
  // Lowercase ` m` marks dirty submodule working-tree content with an unchanged submodule commit (`worktree-setup.ts`).
  const tracked = porcelain
    .split(/\r?\n/)
    .filter(line => line.trim().length > 0 && !/^ m /.test(line));
  return tracked.length > 0 ? 'commit and push local tracked changes first: hosted runs test only the pushed commit' : null;
}

function buildConservativeRouteClosure(
  routeKeys: readonly string[],
  closures: ReadonlyMap<string, ReadonlySet<string>>,
  harness: ReadonlySet<string>,
  routeTableDeps: ReadonlySet<string>,
  serviceClosure: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>([...harness, ...routeTableDeps, 'scripts/measure/route-chain.ts', 'bunfig.toml']);
  for (const k of routeKeys) {
    const cl = closures.get(k);
    if (!cl) continue;
    for (const f of expandRecordedSegmentDeps(cl, cl, serviceClosure)) out.add(f);
  }
  return out;
}

// Approximate uncached hosted wall seconds per route so long poles enter GitHub's runner queue ahead of short routes.
export const ROUTE_WALL_WEIGHT_SEC: Readonly<Record<string, number>> = {
  'ironman-board-order': 710,
  'ironman-plan-stages': 670,
  'ironman-qp-free-early': 150,
  'ironman-guide': 50,
  'ironman-strict': 45,
  'ironman-three-quest-opening': 45,
  'ironman-sweep1-prefix': 35,
  'ironman-ghost-fresh': 30,
  'ironman-duke-start': 15,
};

export function orderRoutesLongestFirst(routeNames: readonly string[], segmentCounts?: ReadonlyMap<string, number>): string[] {
  const weight = (r: string) => ROUTE_WALL_WEIGHT_SEC[r] ?? ((segmentCounts?.get(r) ?? 1) * 30);
  return [...routeNames].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
}

export function parseDispatchedRunId(stdout: string): string | undefined {
  return /\/actions\/runs\/(\d+)/.exec(stdout)?.[1] ?? /hosted-route: run (\d+)/.exec(stdout)?.[1];
}

export type DispatchRequest = { route: string; ref: string; seeds: string; args?: string };
export type DispatchedRunRow = { id: number; display_title: string; head_branch?: string; created_at: string };

const DISPATCH_POLL_MS = [1500, 1500, 2000, 3000, 3000, 4000, 5000, 5000, 5000, 5000, 5000, 5000] as const;

// Launches all workflow_dispatch route runs in parallel (preserving longest-first launch order, bounded concurrency),
// parses inline run IDs directly from `gh workflow run` output when available, and resolves any remaining run IDs
// in a single batched `workflow_dispatch` list poll instead of sleeping serially per dispatch.
export async function dispatchBatch(
  items: readonly DispatchRequest[],
  deps?: {
    slug?: string;
    concurrency?: number;
    excludeIds?: ReadonlySet<string>;
    now?: () => number;
    sleep?: (ms: number) => Promise<unknown>;
    runGh?: (args: string[]) => Promise<string>;
    listRuns?: () => Promise<DispatchedRunRow[]>;
  },
): Promise<string[]> {
  if (!items.length) return [];
  const callGh = deps?.runGh ?? ghAsync;
  const slug = deps?.slug ?? repo();
  const now = deps?.now ?? (() => Date.now());
  const sleep = deps?.sleep ?? ((ms: number) => Bun.sleep(ms));
  const sinceMs = now() - 10_000;
  const ids = new Array<string | undefined>(items.length);
  const claimed = new Set<string>(deps?.excludeIds ?? []);
  const concurrency = Math.max(1, Math.min(deps?.concurrency ?? 6, items.length));

  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < items.length) {
      const i = next++;
      const item = items[i]!;
      const args = [
        'workflow', 'run', 'ci.yml', '--repo', slug, '--ref', item.ref,
        '-f', `route_chain=${item.route}`, '-f', `bench_seeds=${item.seeds}`,
      ];
      if (item.args) args.push('-f', `route_args=${item.args}`);
      const out = await callGh(args);
      const parsed = parseDispatchedRunId(out);
      if (parsed) {
        ids[i] = parsed;
        claimed.add(parsed);
      }
    }
  }));

  const unresolved = items.map((_, i) => i).filter(i => !ids[i]);
  if (unresolved.length) {
    const listRuns = deps?.listRuns ?? (async () =>
      (JSON.parse(await callGh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&per_page=100`])) as {
        workflow_runs: DispatchedRunRow[];
      }).workflow_runs
    );
    const remaining = new Set(unresolved);
    for (const delay of DISPATCH_POLL_MS) {
      await sleep(delay);
      const rows = (await listRuns())
        .filter(r => Date.parse(r.created_at) >= sinceMs)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
      for (const i of [...remaining]) {
        const item = items[i]!;
        const wantTitle = routeRunTitle(item.route, item.seeds, item.args ?? '').trim();
        const hit = rows.find(r =>
          !claimed.has(String(r.id))
          && r.display_title.trim() === wantTitle
          && (!r.head_branch || r.head_branch === item.ref)
        );
        if (hit) {
          const id = String(hit.id);
          ids[i] = id;
          claimed.add(id);
          remaining.delete(i);
        }
      }
      if (!remaining.size) break;
    }
    if (remaining.size) {
      const missing = [...remaining].map(i => `${items[i]!.route}@${items[i]!.ref}`).join(', ');
      throw new Error(`dispatchBatch: could not resolve run ID(s) for ${missing}`);
    }
  }
  return ids as string[];
}


if (import.meta.main) {
  const argv = process.argv.slice(2);
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
  const sigFile = value('--signatures');
  if (sigFile) {
    const mod = await import(resolve(sigFile));
    console.log(JSON.stringify(routeSignatures(mod.ROUTES, mod.segmentKey)));
    process.exit(0);
  }
  const compare = has('--compare'), run = has('--run'), json = has('--json'), allow = has('--allow-outcome');
  const allowUnreadable = has('--allow-unreadable'), fullChain = has('--full-chain');
  const route = value('--route'), seedsArg = value('--seeds'), seeds = seedsArg ?? '7,8,9';
  const baseArg = value('--base'), head = value('--head');
  if (compare) {
    const [b, h] = argv;
    if (!b || !h) throw new Error('usage: --compare <base run> <head run>');
    const expected = seedsArg?.split(',').map(Number);
    const pair = await compareRunsAsync(b, h, route, expected);
    const res = formatCompare(pair.rows, pair.missing);
    console.log(res.text);
    process.exit(res.failed || (res.outcome && !allow) ? 1 : 0);
  }
  const base = baseArg ?? 'origin/master';
  const modulesRun = value('--modules-run'), noRuntime = has('--no-runtime');
  const { ROUTES, segmentKey } = await import('../scripts/measure/route-cases');
  const routeNames = Object.keys(ROUTES);
  const expectedSegments = new Map(Object.values(ROUTES).map(r => [r.name, r.segments.length] as const));
  let moduleRuns = new Map<string, string>();
  const closuresPromise = loadClosureData();
  if (modulesRun) {
    const ids = modulesRun.split(',');
    const fetched = await fetchRunsParallel(ids.map(id => ({ run: id })));
    for (const id of ids) {
      const seen = new Set((fetched.get(runFetchKey(id)) ?? []).map(r => r.route));
      for (const n of routeNames) if (seen.has(n) && !moduleRuns.has(n)) moduleRuns.set(n, id);
    }
  } else if (!noRuntime) {
    try { moduleRuns = await findModuleRunsAsync(base.replace(/^origin\//, ''), routeNames, 100, expectedSegments); }
    catch (e) { console.error(`route-impact: no module records found (${String(e).slice(0, 160)}); the static closure is used`); }
  }
  for (const [r, id] of moduleRuns) console.error(`route-impact: ${r} uses the module records of run ${id}`);
  const loadedClosures = await closuresPromise;
  const impact = await computeImpact(base, head, moduleRuns, loadedClosures);
  if (json) console.log(JSON.stringify(impact, null, 1));
  else console.log(formatImpact(impact));
  if (impact.unreadable?.length && (!allowUnreadable || run)) {
    console.error(`route-impact: refusing incomplete impact check (${impact.unreadable.length} unreadable closure(s))`);
    process.exit(1);
  }
  if (!run) process.exit(0);
  const fullChainRefusal = staticFullChainRefusal(impact, fullChain);
  if (fullChainRefusal) {
    console.error(fullChainRefusal);
    process.exit(2);
  }
  const dirty = dirtyTreeRefusal(git([...DIRTY_TREE_STATUS_ARGS]));
  if (dirty) throw new Error(dirty);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  const headSha = git(['rev-parse', 'HEAD']).trim();
  const upstream = spawnSync('git', ['rev-parse', '@{u}'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  if (!upstream || upstream !== headSha) throw new Error(`push ${branch} first: the hosted runs check out the pushed branch`);
  const baseBranch = (baseArg ?? 'master').replace(/^origin\//, '');
  const routes = orderRoutesLongestFirst(
    impact.routes.filter(r => r.first !== null && (!route || r.name === route)).map(r => r.name),
    expectedSegments,
  );
  if (!routes.length) { console.log('no affected route to run'); process.exit(0); }
  git(['fetch', '-q', 'origin', baseBranch]);
  const baseSha = git(['rev-parse', `origin/${baseBranch}`]).trim();
  const refusal = behindRefusal(Number(git(['rev-list', '--count', `HEAD..${baseSha}`]).trim()), branch, baseBranch);
  if (refusal) throw new Error(refusal);

  // Fetch recent workflow_dispatch runs once across ALL branches for content-addressed reuse on both base and head.
  const slug = repo();
  const recentRuns = (JSON.parse(await ghAsync(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&per_page=100`])) as { workflow_runs: RunInfo[] }).workflow_runs;
  const jobsCache = new Map<number, string[]>();
  const artifactsCache = new Map<number, ArtifactInfo[]>();
  const jobsOf = (id: number) => {
    let v = jobsCache.get(id);
    if (!v) {
      v = (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${id}/jobs?per_page=100`])) as { jobs: { name: string }[] }).jobs.map(j => j.name);
      jobsCache.set(id, v);
    }
    return v;
  };
  const artifactsOf = (id: number) => {
    let v = artifactsCache.get(id);
    if (!v) {
      v = (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${id}/artifacts?per_page=100`])) as { artifacts: ArtifactInfo[] }).artifacts;
      artifactsCache.set(id, v);
    }
    return v;
  };
  const baseSdkPatchList = gitSdkPatchFilesAt(baseSha, ROOT);
  const harnessSet = new Set([...loadedClosures.harnessFiles, ...loadedClosures.sdkPatchFiles, ...baseSdkPatchList]);
  const baseSigMap = signaturesAt(baseSha);
  const headSigMap = routeSignatures(ROUTES as never, segmentKey as never);

  const findReusable = (routeName: string, targetSha: string, sigMap: Record<string, string>, isHead: boolean) => {
    const r = ROUTES[routeName]!;
    const prefix = `extra:route:${routeName}:`;
    const segKeys = isHead
      ? r.segments.map((_, i) => segmentKey(r, i))
      : Object.keys(sigMap).filter(k => k.startsWith(prefix)).sort();
    const conservativeClosure = buildConservativeRouteClosure(
      segKeys, loadedClosures.closures, harnessSet, loadedClosures.routeTableDeps, loadedClosures.serviceClosure,
    );
    const segmentSignatures = segKeys.map(k => ({ key: k, signature: sigMap[k] ?? '' }));
    const targetSdkPatches = isHead ? loadedClosures.sdkPatchFiles : baseSdkPatchList;
    return pickContentAddressedRun({
      runs: recentRuns,
      route: routeName,
      seeds,
      targetSha,
      segmentSignatures,
      harnessFiles: loadedClosures.harnessFiles,
      sdkPatchFiles: targetSdkPatches,
      conservativeClosure,
      allowCodeZeroDiff: isHead,
      jobsOf,
      artifactsOf,
      manifestsOf: (id, seedNos) => {
        try {
          const fetched = fetchRun(String(id), { route: routeName });
          const m = new Map<number, RouteManifest>();
          for (const s of fetched) if (seedNos.includes(s.seed) && s.manifest) m.set(s.seed, s.manifest);
          return m;
        } catch { return null; }
      },
      diffBetween: (a, b) => changedFilesBetween(a, b, ROOT),
      treeEntryAt: (sha, p) => gitTreeEntry(sha, p, ROOT),
      digestAt: (sha, p) => gitBlobDigestAt(sha, p, ROOT),
      prefetchAt: (sha, paths) => prefetchGitBlobDigestsAt(sha, paths, ROOT),
    });
  };

  // Resolve reusable runs for every affected route (longest-first), then batch-dispatch all misses in parallel.
  const planned = routes.map(r => ({
    route: r,
    baseMatch: findReusable(r, baseSha, baseSigMap, false),
    headMatch: findReusable(r, headSha, headSigMap, true),
  }));
  const dispatches: { idx: number; side: 'base' | 'head'; req: DispatchRequest }[] = [];
  planned.forEach((p, idx) => {
    if (!p.baseMatch) dispatches.push({ idx, side: 'base', req: { route: p.route, ref: baseBranch, seeds } });
    if (!p.headMatch) {
      const baseCompleted = p.baseMatch
        && recentRuns.find(r => String(r.id) === p.baseMatch!.id)?.status === 'completed';
      const headArgs = baseCompleted ? `--hydrate-run ${p.baseMatch!.id}` : undefined;
      dispatches.push({ idx, side: 'head', req: { route: p.route, ref: branch, seeds, ...(headArgs ? { args: headArgs } : {}) } });
    }
  });
  const preExistingRunIds = new Set(recentRuns.map(r => String(r.id)));
  const dispatchedIds = await dispatchBatch(dispatches.map(d => d.req), { slug, excludeIds: preExistingRunIds });
  const dispatchedBase = new Map<number, string>();
  const dispatchedHead = new Map<number, string>();
  dispatches.forEach((d, k) => {
    if (d.side === 'base') dispatchedBase.set(d.idx, dispatchedIds[k]!);
    else dispatchedHead.set(d.idx, dispatchedIds[k]!);
  });

  const pairs = planned.map((p, idx) => ({
    route: p.route,
    baseMatch: p.baseMatch,
    headMatch: p.headMatch,
    base: p.baseMatch?.id ?? dispatchedBase.get(idx)!,
    head: p.headMatch?.id ?? dispatchedHead.get(idx)!,
  }));
  for (const p of pairs) {
    const bTag = p.baseMatch ? `, reused ${p.baseMatch.mode} ${p.baseMatch.sha.slice(0, 10)}${p.baseMatch.branch ? ` on ${p.baseMatch.branch}` : ''}` : '';
    const hTag = p.headMatch ? `, reused ${p.headMatch.mode} ${p.headMatch.sha.slice(0, 10)}` : '';
    console.log(`route-impact: ${p.route} base run ${p.base} (${baseBranch} ${baseSha.slice(0, 10)}${bTag}), head run ${p.head} (${branch}${hTag})`);
  }
  await waitForRuns(pairs.flatMap(p => [p.base, p.head]), ghRunWaits(slug, gh));
  // Download all base & head seed artifacts across all affected routes in parallel before comparing.
  const allFetched = await fetchRunsParallel(
    pairs.flatMap(p => [{ run: p.base, route: p.route }, { run: p.head, route: p.route }]),
    { slug },
  );
  const expectedSeedNos = seeds.split(',').map(Number);
  let bad = false;
  for (const p of pairs) {
    const pair = pairRuns(
      allFetched.get(runFetchKey(p.base, p.route)) ?? [],
      allFetched.get(runFetchKey(p.head, p.route)) ?? [],
      expectedSeedNos,
    );
    const res = formatCompare(pair.rows, pair.missing);
    console.log(res.text);
    bad ||= res.failed || (res.outcome && !allow);
  }
  process.exit(bad ? 1 : 0);
}
