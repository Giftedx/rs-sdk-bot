// A result cache keyed on the files a run loaded, not on every file it could import.
//
// A deterministic run (lockstep bench, fixed seed, fixed start save) that loads the same files with the same bytes
// takes the same path and gives the same result. So a stored result carries the list of files its run loaded
// (record-modules.ts) with a digest of each, and a lookup hits when every listed file still has that digest. The
// static import closure of a quest segment holds about 800 files, every quest worker among them, because shared code
// imports the dispatchers lazily; the loaded list holds about 360. A change to one quest then reruns the segments that
// ran that quest, not every segment of every route.
//
// The loaded list is complete only when every process of the run was recorded. The check: every entry script of the
// case (bench-exec.ts resolveCaseEntries) is in the list. A run that fails the check stores its static closure
// instead, which is the key the cache used before. Code that runs in a shared background process (the route service)
// is added in full when the run loaded its client.
//
// Layout: <entry dir>/<variant>/deps.json, where <entry dir> comes from the case settings and the start save, and
// <variant> from the digests. One entry dir can hold several variants: one per set of loaded files.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type Deps = Record<string, string>;
export type DepSource = 'loaded' | 'static';

// Bumped whenever cache dependency tracking, harness exclusion, or fingerprint semantics change so older cache entries
// and artifacts are never reused across incompatible rules.
export const DEP_CACHE_VERSION = 2;

const digestMemo = new Map<string, { sig: string; digest: string }>();

// The sha256 of a file's bytes, or '-' for a missing file: a file that appears later changes the digest.
export function fileDigest(root: string, rel: string): string {
  const abs = resolve(root, rel);
  let sig: string;
  try { const st = statSync(abs); sig = `${st.mtimeMs}:${st.size}`; } catch { return '-'; }
  const memo = digestMemo.get(abs);
  if (memo && memo.sig === sig) return memo.digest;
  const digest = createHash('sha256').update(readFileSync(abs)).digest('hex');
  digestMemo.set(abs, { sig, digest });
  return digest;
}

export function digestFiles(root: string, files: Iterable<string>): Deps {
  const out: Deps = {};
  for (const f of [...new Set(files)].sort()) out[f] = fileDigest(root, f);
  return out;
}

export function depsMatch(root: string, deps: Deps): boolean {
  for (const [f, d] of Object.entries(deps)) if (fileDigest(root, f) !== d) return false;
  return true;
}

// Joins the per-process lists of record-modules.ts into one sorted list at `out`, with the list already there (a case
// with partner accounts runs its worker once per account), and removes the parts. Fails closed (returns null and drops
// `out`) when any process wrote a torn part or an error marker, so callers fall back to the static closure.
export function mergeModuleParts(out: string): string[] | null {
  const dir = `${out}.parts`;
  if (!existsSync(dir)) return null;
  const files = new Set<string>();
  try { for (const f of JSON.parse(readFileSync(out, 'utf8')) as string[]) files.add(f); } catch { /* no list yet */ }
  let parts = 0;
  let failed = false;
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.err') || name.endsWith('.tmp')) { failed = true; continue; }
    if (!name.endsWith('.json')) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (!Array.isArray(parsed)) { failed = true; continue; }
      for (const f of parsed as string[]) files.add(f);
      parts++;
    } catch {
      failed = true;
    }
  }
  rmSync(dir, { recursive: true, force: true });
  if (failed || !parts) {
    rmSync(out, { force: true });
    return null;
  }
  const list = [...files].sort();
  writeFileSync(out, JSON.stringify(list));
  return list;
}

export const ROUTE_SERVICE_CLIENT = 'packages/core/src/route-service-client.ts';
export const ROUTE_QUERY_MODULE = 'packages/core/src/route-query.ts';

// Modules that spawn Bun Worker threads whose own imports are not visible in the parent's require.cache.
export const WORKER_SPAWNERS: Readonly<Record<string, readonly string[]>> = {
  'packages/core/src/loop-watchdog.ts': ['packages/core/src/loop-watchdog-worker.ts', 'packages/core/src/atomic-file.ts'],
  'packages/core/src/worker-release/revision.ts': ['packages/core/src/worker-release/compute-worker.ts'],
};

// Non-JSON/WASM content files read via readFileSync that worker-release's releaseFile regex does not enumerate.
export const EXTRA_DATA_DEPS_BY_MODULE: Readonly<Record<string, readonly string[]>> = {
  'packages/core/src/obj-pack.ts': ['vendor/rs-sdk/server/content/pack/obj.pack'],
  'packages/workers/src/combat/trip-kit.ts': [
    'vendor/rs-sdk/server/content/scripts/levelrequire/scripts/tier1.rs2',
    'vendor/rs-sdk/server/content/scripts/levelrequire/scripts/tier40.rs2',
    'vendor/rs-sdk/server/content/scripts/levelrequire/scripts/tier50.rs2',
  ],
  'packages/workers/src/combat/survivability.ts': [
    'vendor/rs-sdk/server/content/scripts/skill_prayer/scripts/prayer.rs2',
    'vendor/rs-sdk/server/content/scripts/skill_prayer/configs/prayers.enum',
  ],
  'packages/workers/src/pvp/special-swap.ts': [
    'vendor/rs-sdk/server/content/scripts/skill_combat/scripts/player/player_attackstyles.rs2',
    'vendor/rs-sdk/server/content/scripts/skill_combat/scripts/player/player_special_attack.rs2',
    'vendor/rs-sdk/server/content/scripts/skill_combat/configs/combat.param',
  ],
  'packages/workers/src/pvp/fight.ts': ['vendor/rs-sdk/server/content/maps/multiway.csv'],
};

const CODE_FILE = /\.[cm]?[jt]sx?$/;

function addImplicitDeps(
  files: Set<string>,
  serviceClosure: () => readonly string[],
  extraClosure?: (entries: readonly string[]) => readonly string[],
): void {
  if (files.has(ROUTE_SERVICE_CLIENT) || files.has(ROUTE_QUERY_MODULE)) {
    for (const f of serviceClosure()) files.add(f);
  }
  const workerEntries: string[] = [];
  for (const [spawner, targets] of Object.entries(WORKER_SPAWNERS)) {
    if (!files.has(spawner)) continue;
    for (const t of targets) {
      files.add(t);
      workerEntries.push(t);
    }
  }
  if (workerEntries.length && extraClosure) {
    for (const f of extraClosure(workerEntries)) files.add(f);
  }
  for (const [mod, dataFiles] of Object.entries(EXTRA_DATA_DEPS_BY_MODULE)) {
    if (!files.has(mod)) continue;
    for (const d of dataFiles) files.add(d);
  }
}

// The files a stored result depends on. The recorder sees modules only, not the data files a module reads itself
// (quest-lib.ts reads scripts/generated/talk-plans.json with readFileSync) or Worker thread closures, so a recorded
// set also takes every data file of the static closure, the route service / worker closures when their spawners ran,
// and non-JSON content pack/script data files read by loaded modules.
export function segmentDeps(
  recorded: readonly string[] | null,
  entries: readonly string[],
  staticClosure: () => readonly string[],
  serviceClosure: () => readonly string[],
  extraClosure?: (entries: readonly string[]) => readonly string[],
): { files: string[]; source: DepSource } {
  const loaded = recorded ? new Set(recorded) : null;
  if (!loaded || !entries.length || entries.some(e => !loaded.has(e))) {
    const all = new Set(staticClosure());
    addImplicitDeps(all, serviceClosure, extraClosure);
    return { files: [...all].sort(), source: 'static' };
  }
  for (const f of staticClosure()) if (!CODE_FILE.test(f)) loaded.add(f);
  addImplicitDeps(loaded, serviceClosure, extraClosure);
  return { files: [...loaded].sort(), source: 'loaded' };
}

export function variantName(deps: Deps): string {
  return createHash('sha256').update(JSON.stringify(deps)).digest('hex').slice(0, 24);
}

// The newest stored variant under `entryDir`, whether or not its files still match: a guess of the result, never a hit.
export function newestVariant(entryDir: string, required: readonly string[] = ['deps.json']): string | undefined {
  if (!existsSync(entryDir)) return undefined;
  return readdirSync(entryDir)
    .map(name => join(entryDir, name))
    .filter(dir => ['deps.json', ...required].every(f => existsSync(join(dir, f))))
    .map(dir => ({ dir, t: statSync(join(dir, 'deps.json')).mtimeMs }))
    .sort((a, b) => b.t - a.t)[0]?.dir;
}

// The stored variant under `entryDir` whose files all still match, newest first. A hit refreshes its time, so pruning
// by age keeps the variants in use.
export function findVariant(root: string, entryDir: string, required: readonly string[] = ['deps.json']): string | undefined {
  if (!existsSync(entryDir)) return undefined;
  const variants = readdirSync(entryDir)
    .map(name => join(entryDir, name))
    .filter(dir => ['deps.json', ...required].every(f => existsSync(join(dir, f))))
    .map(dir => ({ dir, t: statSync(join(dir, 'deps.json')).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { dir } of variants) {
    let deps: Deps;
    try { deps = JSON.parse(readFileSync(join(dir, 'deps.json'), 'utf8')) as Deps; } catch { continue; }
    if (depsMatch(root, deps)) {
      const now = new Date();
      try { utimesSync(join(dir, 'deps.json'), now, now); } catch { /* read-only cache */ }
      return dir;
    }
  }
  return undefined;
}

// A new variant directory for `deps`, with deps.json written last so a torn store is never found.
export function storeVariant(entryDir: string, deps: Deps, source: DepSource, write: (dir: string) => void): string {
  const dir = join(entryDir, variantName(deps));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  write(dir);
  writeFileSync(join(dir, 'source.txt'), source);
  writeFileSync(join(dir, 'deps.json'), JSON.stringify(deps));
  return dir;
}

// Removes variants not used for `maxAgeMs`, then entry dirs left empty.
export function pruneCache(cacheDir: string, maxAgeMs: number, now = Date.now()): number {
  if (!existsSync(cacheDir)) return 0;
  let removed = 0;
  for (const entry of readdirSync(cacheDir)) {
    const entryDir = join(cacheDir, entry);
    if (!statSync(entryDir).isDirectory()) continue;
    for (const v of readdirSync(entryDir)) {
      const dir = join(entryDir, v), deps = join(dir, 'deps.json');
      const t = existsSync(deps) ? statSync(deps).mtimeMs : 0;
      if (now - t > maxAgeMs) { rmSync(dir, { recursive: true, force: true }); removed++; }
    }
    if (!readdirSync(entryDir).length) rmSync(entryDir, { recursive: true, force: true });
  }
  return removed;
}
