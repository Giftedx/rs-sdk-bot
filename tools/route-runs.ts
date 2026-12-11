// Shared helpers for hosted route-chain runs (tools/hosted-route.ts starts them): download a run's artifacts, read each
// seed's report and segment saves, and diff two end saves by outcome (skills, items, vars, position).
// Used by tools/route-impact.ts and tools/route-ledger.ts.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { COSMETIC_VARPS, parsePracticeSave, saveClock, saveMetaOf, type PracticeSave } from '../packages/core/src/player-save';
import { ROUTE_MANIFEST_FILE, type RouteManifest } from '../scripts/measure/route-manifest';
import { repoSlug } from './hosted-route';

export const ROOT = resolve(import.meta.dir, '..');
export const RUNS_DIR = join(ROOT, '.practice', 'route-runs');

// Save skill order (engine stats; index 18 and 19 are unused in rev 289).
export const SKILLS = ['Attack', 'Defence', 'Strength', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching',
  'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'stat18', 'stat19', 'Runecraft'] as const;
export const CONTAINERS: Record<number, string> = { 93: 'pack', 94: 'worn', 95: 'bank' };

export function gh(args: string[]): string {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
  return r.stdout;
}

export async function ghAsync(args: string[]): Promise<string> {
  const p = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${(err || out).trim().slice(0, 400)}`);
  return out;
}

export const repo = () => repoSlug(spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', cwd: ROOT }).stdout);

// route-chain-<route>-s<seed>-<sha> (the CI route-chain job's artifact name).
export function parseArtifactName(name: string): { route: string; seed: number; sha: string } | null {
  const m = /^route-chain-([a-z0-9-]+)-s(\d+)-([0-9a-f]{40})$/.exec(name);
  return m ? { route: m[1]!, seed: Number(m[2]), sha: m[3]! } : null;
}

// modules: the files the segment's worker loaded (route-chain.ts BENCH_MODULES_OUT, scripts/measure/record-modules.ts).
export type SegmentFiles = { i: number; id: string; name: string; save: string | null; log: string | null; modules: string | null; row: Record<string, unknown> | null };
export type SeedRun = { route: string; seed: number; sha: string; dir: string; ok: boolean; ticks: number | null; segments: SegmentFiles[]; manifest?: RouteManifest | null };

// The seed directory of one downloaded artifact: report.json rows plus each segment's .sav and worker .log.
export function readSeedDir(dir: string, route: string, seed: number, sha: string): SeedRun {
  const reportPath = join(dir, 'report.json');
  const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) as { ok: boolean; ticks: number | null; rows: { i: number; id: string }[] } : null;
  const manifestPath = join(dir, ROUTE_MANIFEST_FILE);
  let manifest: RouteManifest | null = null;
  if (existsSync(manifestPath)) {
    try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as RouteManifest; } catch { manifest = null; }
  }
  const rows = report?.rows ?? [];
  // <name>.bench.log is the bench output of segment <name> (route-chain.ts), not a segment of its own.
  const names = new Set(readdirSync(dir).filter(f => /^\d\d-.+\.(sav|log)$/.test(f) && !f.endsWith('.bench.log')).map(f => f.replace(/\.(sav|log)$/, '')));
  for (const r of rows) names.add(`${String(r.i).padStart(2, '0')}-${r.id}`);
  const segments = [...names].sort().map(name => {
    const i = Number(name.slice(0, 2)), id = name.slice(3);
    const save = join(dir, `${name}.sav`), log = join(dir, `${name}.log`), modules = join(dir, `${name}.modules.json`);
    return {
      i, id, name, save: existsSync(save) ? save : null, log: existsSync(log) ? log : null, modules: existsSync(modules) ? modules : null,
      row: (rows.find(r => r.i === i) as Record<string, unknown> | undefined) ?? null,
    };
  });
  return { route, seed, sha, dir, ok: !!report?.ok, ticks: report?.ticks ?? null, segments, manifest };
}

// Downloads into a staging directory and renames on success so a failed download never leaves an empty cached folder.
export function downloadArtifactAtomic(dest: string, download: (stagingDir: string) => void): void {
  const parent = dirname(dest);
  mkdirSync(parent, { recursive: true });
  const staging = `${dest}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    download(staging);
    rmSync(dest, { recursive: true, force: true });
    renameSync(staging, dest);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

export async function downloadArtifactAtomicAsync(dest: string, download: (stagingDir: string) => Promise<void>): Promise<void> {
  const parent = dirname(dest);
  mkdirSync(parent, { recursive: true });
  const staging = `${dest}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    await download(staging);
    rmSync(dest, { recursive: true, force: true });
    renameSync(staging, dest);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

type RunArtifactsIndex = {
  version: 1;
  complete: boolean;
  routes: Record<string, string[]>;
};

const ARTIFACTS_INDEX_FILE = 'artifacts.json';

function readArtifactsIndex(base: string): RunArtifactsIndex | null {
  const p = join(base, ARTIFACTS_INDEX_FILE);
  if (!existsSync(p)) return null;
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<RunArtifactsIndex>;
    if (raw?.version !== 1 || typeof raw.complete !== 'boolean' || !raw.routes || typeof raw.routes !== 'object') return null;
    return raw as RunArtifactsIndex;
  } catch {
    return null;
  }
}

function writeArtifactsIndex(base: string, route: string | undefined, artifactNames: readonly string[]): void {
  mkdirSync(base, { recursive: true });
  const prev = readArtifactsIndex(base) ?? { version: 1 as const, complete: false, routes: {} };
  const next: RunArtifactsIndex = { version: 1, complete: prev.complete || !route, routes: { ...prev.routes } };
  if (route) {
    next.routes[route] = [...new Set(artifactNames)].sort();
  } else {
    const byRoute = new Map<string, string[]>();
    for (const name of artifactNames) {
      const m = parseArtifactName(name);
      if (!m) continue;
      byRoute.set(m.route, [...(byRoute.get(m.route) ?? []), name]);
    }
    for (const [r, list] of byRoute) next.routes[r] = [...new Set(list)].sort();
  }
  const dest = join(base, ARTIFACTS_INDEX_FILE);
  const tmp = `${dest}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(tmp, JSON.stringify(next, null, 1));
  renameSync(tmp, dest);
}

// Reads an already-downloaded run directly from `.practice/route-runs/<run>` with zero GitHub API calls when
// `artifacts.json` confirms all non-expired artifacts for the requested route (or full run) are present on disk.
export function readCachedRun(run: string, opts: { route?: string; runsDir?: string } = {}): SeedRun[] | null {
  const base = join(opts.runsDir ?? RUNS_DIR, run);
  const index = readArtifactsIndex(base);
  if (!index) return null;
  let names: string[];
  if (opts.route) {
    const list = index.routes[opts.route];
    if (!list?.length) return null;
    names = list;
  } else {
    if (!index.complete) return null;
    names = Object.values(index.routes).flat();
    if (!names.length) return null;
  }
  const out: SeedRun[] = [];
  for (const name of names) {
    const meta = parseArtifactName(name);
    if (!meta) continue;
    const seedDir = join(base, name, `seed-${meta.seed}`);
    if (!existsSync(join(seedDir, 'report.json'))) return null;
    out.push(readSeedDir(seedDir, meta.route, meta.seed, meta.sha));
  }
  return out.sort((x, y) => x.route.localeCompare(y.route) || x.seed - y.seed);
}

async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

// Downloads every route-chain artifact of a run once (kept under .practice/route-runs/<run>) and reads each seed.
export function fetchRun(run: string, opts: { route?: string; refresh?: boolean; runsDir?: string } = {}): SeedRun[] {
  if (!opts.refresh) {
    const cached = readCachedRun(run, opts);
    if (cached) return cached;
  }
  const base = join(opts.runsDir ?? RUNS_DIR, run);
  const slug = repo();
  const runStatus = (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${run}`])) as { status?: string }).status;
  const artifacts = (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${run}/artifacts?per_page=100`])) as { artifacts: { name: string; expired: boolean }[] }).artifacts;
  const matched: { name: string; meta: NonNullable<ReturnType<typeof parseArtifactName>> }[] = [];
  for (const a of artifacts) {
    const meta = parseArtifactName(a.name);
    if (!meta || (opts.route && meta.route !== opts.route) || a.expired) continue;
    matched.push({ name: a.name, meta });
  }
  const out: SeedRun[] = [];
  for (const { name, meta } of matched) {
    const dest = join(base, name);
    if (opts.refresh || !existsSync(dest)) {
      downloadArtifactAtomic(dest, dir => {
        gh(['run', 'download', run, '--repo', slug, '--name', name, '--dir', dir]);
      });
    }
    const seedDir = join(dest, `seed-${meta.seed}`);
    if (existsSync(seedDir)) out.push(readSeedDir(seedDir, meta.route, meta.seed, meta.sha));
  }
  if (runStatus === 'completed' && matched.length && out.length === matched.length) writeArtifactsIndex(base, opts.route, matched.map(m => m.name));
  return out.sort((x, y) => x.route.localeCompare(y.route) || x.seed - y.seed);
}

// Async version of fetchRun: reads immutable disk cache first, otherwise downloads all seed artifacts in parallel.
// A run that has not completed can still upload artifacts, so only a completed run's inventory goes into
// artifacts.json. The status is read before the artifact list, so a run that completes between the two reads keeps
// no partial list. `runStatus` skips that read when the caller already knows it.
export async function fetchRunAsync(
  run: string,
  opts: {
    route?: string;
    refresh?: boolean;
    concurrency?: number;
    artifacts?: readonly { name: string; expired: boolean }[];
    runsDir?: string;
    slug?: string;
    runGh?: (args: string[]) => Promise<string>;
    runStatus?: string;
  } = {},
): Promise<SeedRun[]> {
  if (!opts.refresh) {
    const cached = readCachedRun(run, opts);
    if (cached) return cached;
  }
  const base = join(opts.runsDir ?? RUNS_DIR, run);
  const slug = opts.slug ?? repo();
  const callGh = opts.runGh ?? ghAsync;
  const runStatus = opts.runStatus ?? (JSON.parse(await callGh(['api', `repos/${slug}/actions/runs/${run}`])) as { status?: string }).status;
  const artifacts = opts.artifacts ?? (JSON.parse(await callGh(['api', `repos/${slug}/actions/runs/${run}/artifacts?per_page=100`])) as {
    artifacts: { name: string; expired: boolean }[];
  }).artifacts;
  const matched: { name: string; meta: NonNullable<ReturnType<typeof parseArtifactName>> }[] = [];
  for (const a of artifacts) {
    const meta = parseArtifactName(a.name);
    if (!meta || (opts.route && meta.route !== opts.route) || a.expired) continue;
    matched.push({ name: a.name, meta });
  }
  const toDownload = matched.filter(({ name }) => opts.refresh || !existsSync(join(base, name)));
  if (toDownload.length) {
    await mapConcurrent(toDownload, opts.concurrency ?? 6, async ({ name }) => {
      const dest = join(base, name);
      await downloadArtifactAtomicAsync(dest, async dir => {
        await callGh(['run', 'download', run, '--repo', slug, '--name', name, '--dir', dir]);
      });
    });
  }
  const out: SeedRun[] = [];
  for (const { name, meta } of matched) {
    const seedDir = join(base, name, `seed-${meta.seed}`);
    if (existsSync(seedDir)) out.push(readSeedDir(seedDir, meta.route, meta.seed, meta.sha));
  }
  if (runStatus === 'completed' && matched.length && out.length === matched.length) writeArtifactsIndex(base, opts.route, matched.map(m => m.name));
  return out.sort((x, y) => x.route.localeCompare(y.route) || x.seed - y.seed);
}

export const runFetchKey = (run: string, route?: string) => `${run}\0${route ?? ''}`;

// Fetches multiple runs in parallel (deduplicating identical (run, route) pairs) with bounded concurrency.
export async function fetchRunsParallel(
  requests: readonly { run: string; route?: string; refresh?: boolean }[],
  opts: { concurrency?: number; runsDir?: string; slug?: string; runGh?: (args: string[]) => Promise<string> } = {},
): Promise<Map<string, SeedRun[]>> {
  const unique = new Map<string, { run: string; route?: string; refresh?: boolean }>();
  for (const r of requests) {
    const k = runFetchKey(r.run, r.route);
    if (!unique.has(k) || r.refresh) unique.set(k, r);
  }
  const entries = [...unique.entries()];
  const concurrency = opts.concurrency ?? 6;
  const results = await mapConcurrent(entries, concurrency, async ([k, req]) => {
    const seeds = await fetchRunAsync(req.run, { ...req, concurrency: Math.min(3, concurrency), runsDir: opts.runsDir, slug: opts.slug, runGh: opts.runGh });
    return [k, seeds] as const;
  });
  return new Map(results);
}

// The modules each segment of a route loaded, merged over the seeds of one or more runs, keyed by segment name.
export function segmentModules(runs: readonly SeedRun[], route: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const r of runs.filter(x => x.route === route)) {
    for (const s of r.segments) {
      if (!s.modules) continue;
      const set = out.get(s.name) ?? new Set<string>();
      for (const f of JSON.parse(readFileSync(s.modules, 'utf8')) as string[]) set.add(f);
      out.set(s.name, set);
    }
  }
  return out;
}

export type SaveState = PracticeSave & { energy: number; playtime: number };

export function readSave(path: string): SaveState {
  const bytes = readFileSync(path);
  const save = parsePracticeSave(bytes);
  const meta = saveMetaOf(save);
  return {
    ...save,
    ...(meta?.recoveryItems.length ? { recoveryItems: meta.recoveryItems } : {}),
    ...saveClock(bytes),
  };
}

export type SaveDiff = {
  skills: { skill: string; base: number; head: number; baseLevel?: number; headLevel?: number }[];
  items: { container: string; id: number; base: number; head: number }[];
  vars: { id: number; base: number; head: number }[];
  position: { base: string; head: string } | null;
};

const itemTotals = (save: PracticeSave) => {
  const m = new Map<string, number>();
  for (const [c, rows] of Object.entries(save.inventories)) {
    for (const r of rows) {
      const k = `${CONTAINERS[Number(c)] ?? `inv${c}`}:${r.id}`;
      m.set(k, (m.get(k) ?? 0) + r.count);
    }
  }
  for (const r of save.recoveryItems ?? saveMetaOf(save)?.recoveryItems ?? []) {
    const k = `recovery:${r.id}`;
    m.set(k, (m.get(k) ?? 0) + r.count);
  }
  return m;
};

// Outcome difference between two end saves of the same segment. Item counts are totals per container, so a slot move is
// not a change. `ignoreVars` drops clock-like and cosmetic vars (the caller chooses them; see DEFAULT_IGNORED_VARS).
export function diffSaves(base: PracticeSave, head: PracticeSave, ignoreVars: ReadonlySet<number> = DEFAULT_IGNORED_VARS): SaveDiff {
  const skills = base.skills.flatMap((s, i) => {
    const h = head.skills[i]!;
    if (s.rawExperience === h.rawExperience && s.level === h.level) return [];
    return [{
      skill: SKILLS[i] ?? `stat${i}`,
      base: s.rawExperience,
      head: h.rawExperience,
      ...(s.level !== h.level ? { baseLevel: s.level, headLevel: h.level } : {}),
    }];
  });
  const bi = itemTotals(base), hi = itemTotals(head);
  const items = [...new Set([...bi.keys(), ...hi.keys()])].sort().flatMap(k => {
    const b = bi.get(k) ?? 0, h = hi.get(k) ?? 0;
    const [container, id] = k.split(':');
    return b === h ? [] : [{ container: container!, id: Number(id), base: b, head: h }];
  });
  const vars = [...new Set([...Object.keys(base.vars), ...Object.keys(head.vars)].map(Number))].sort((a, b) => a - b).flatMap(id => {
    if (ignoreVars.has(id)) return [];
    const b = base.vars[id] ?? 0, h = head.vars[id] ?? 0;
    return b === h ? [] : [{ id, base: b, head: h }];
  });
  const pos = (s: PracticeSave) => `${s.position.x},${s.position.z},${s.position.level}`;
  return { skills, items, vars, position: pos(base) === pos(head) ? null : { base: pos(base), head: pos(head) } };
}

// Vars that reflect clock ticks or cosmetic music/UI state rather than gameplay outcomes: 134 last_logout, 300
// sa_energy (passive refill), musicmulti_1..9, and client UI option varps.
export const DEFAULT_IGNORED_VARS: ReadonlySet<number> = new Set<number>([134, 300, ...COSMETIC_VARPS]);

// id -> debug name from the engine content packs (vendor/rs-sdk/server/content/pack/<kind>.pack, lines `id=name`).
const packs = new Map<string, Map<number, string>>();
export function packName(kind: 'varp' | 'obj' | 'npc' | 'loc', id: number): string | undefined {
  if (!packs.has(kind)) {
    const m = new Map<number, string>();
    const file = join(ROOT, 'vendor', 'rs-sdk', 'server', 'content', 'pack', `${kind}.pack`);
    if (existsSync(file)) for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) { const [a, b] = line.split('='); if (a && b) m.set(Number(a), b.trim()); }
    packs.set(kind, m);
  }
  return packs.get(kind)!.get(id);
}

// An outcome change is a skill, item or var difference; a position change alone is reported but is not one.
export const outcomeChanged = (d: SaveDiff) => d.skills.length > 0 || d.items.length > 0 || d.vars.length > 0;

export function formatDiff(d: SaveDiff): string[] {
  return [
    ...d.skills.map(s => {
      const xpDiff = s.base !== s.head;
      const lvlDiff = s.baseLevel !== undefined && s.headLevel !== undefined && s.baseLevel !== s.headLevel;
      const parts: string[] = [];
      if (xpDiff || !lvlDiff) parts.push(`xp ${s.base / 10} -> ${s.head / 10} (${s.head >= s.base ? '+' : ''}${(s.head - s.base) / 10})`);
      if (lvlDiff) parts.push(`level ${s.baseLevel} -> ${s.headLevel}`);
      return `skill ${s.skill} ${parts.join(', ')}`;
    }),
    ...d.items.map(i => `item ${i.container} ${i.id}${packName('obj', i.id) ? ` ${packName('obj', i.id)}` : ''}: ${i.base} -> ${i.head}`),
    ...d.vars.map(v => `var ${v.id}${packName('varp', v.id) ? ` ${packName('varp', v.id)}` : ''}: ${v.base} -> ${v.head}`),
    ...(d.position ? [`position ${d.position.base} -> ${d.position.head}`] : []),
  ];
}
