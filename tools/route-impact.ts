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
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { ghRunWaits, isRouteRun, routeRunTitle, waitForRuns } from './hosted-route';

export { routeRunTitle };
import { diffSaves, fetchRun, formatDiff, gh, outcomeChanged, parseArtifactName, readSave, repo, ROOT, segmentModules, type SaveDiff, type SeedRun, type SegmentFiles } from './route-runs';

const git = (args: string[]) => {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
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

// ---------------------------------------------------------------------------------------------------------------------
// The mapping (pure, tested): changed files + closures + route tables -> affected segments.

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;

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
}): Impact {
  const changed = [...input.changed].sort();
  const harness = changed.filter(f => input.harness.has(f));
  const hits = (key: string, set = input.closures.get(key)) => harness.length ? harness : changed.filter(f => set?.has(f));
  const routes = input.routes.map(r => {
    let first: number | null = null;
    const segments = r.segments.map((s, i) => {
      const recorded = input.runtime?.get(s.key), closure = input.closures.get(s.key);
      // A record lists loaded code only; data files the code reads (talk-plans.json through readFileSync) stay from the
      // static closure.
      const set = recorded ? new Set([...recorded, ...[...(closure ?? [])].filter(f => !CODE_FILE.test(f))]) : closure;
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

// A segment's route-table entry, as a comparable string. A change here reruns the segment even with no code change.
export const segmentSignature = (s: { script: string; args: string[]; pass: unknown; checkSaves?: unknown; timeoutMs?: number; preset?: string }) =>
  JSON.stringify({ script: s.script, args: s.args, pass: String(s.pass), checkSaves: s.checkSaves ? String(s.checkSaves) : null, timeoutMs: s.timeoutMs ?? null, preset: s.preset ?? null });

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

const REL_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
const SIBLING_JSON = /['"]((?:\.{1,2}\/)*[\w.-]+(?:\/[\w.-]+)*\.json)['"]/g;

// The route table at another revision: its relative import closure, read with `git show`, under .practice so the
// signatures can be imported without a second checkout.
export function materializeAt(rev: string, entry: string): string {
  const sha = git(['rev-parse', rev]).trim();
  const dir = join(ROOT, '.practice', 'route-impact', sha);
  const queue = [entry], seen = new Set<string>();
  while (queue.length) {
    const rel = queue.shift()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    let text: string;
    try { text = git(['show', `${sha}:${rel}`]); } catch { continue; }
    const out = join(dir, rel);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    for (const m of text.matchAll(REL_IMPORT)) {
      const base = posix.normalize(posix.join(posix.dirname(rel), m[1]!)).replace(/\.(?:jsx?|tsx?)$/, '');
      for (const cand of [`${base}.ts`, `${base}/index.ts`]) queue.push(cand);
    }
    // A data file that the code reads beside itself (join(import.meta.dir, 'x.json')) is not an import.
    if (rel.endsWith('.ts')) for (const m of text.matchAll(SIBLING_JSON)) queue.push(posix.normalize(posix.join(posix.dirname(rel), m[1]!)));
  }
  return join(dir, entry);
}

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

// The newest successful route runs on a branch whose artifacts hold module records, one per route (searched among the
// branch's recent workflow_dispatch runs).
export function findModuleRuns(branch: string, routeNames: readonly string[], limit = 30): Map<string, string> {
  const slug = repo();
  const runs = (JSON.parse(gh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&status=success&per_page=${limit}`])) as { workflow_runs: { id: number }[] }).workflow_runs;
  const found = new Map<string, string>();
  for (const r of runs) {
    if (found.size === routeNames.length) break;
    const names = (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${r.id}/artifacts?per_page=100`])) as { artifacts: { name: string }[] }).artifacts.map(a => a.name);
    for (const route of routeNames) {
      if (found.has(route) || !names.some(n => n.startsWith(`route-chain-${route}-s`))) continue;
      if (segmentModules(fetchRun(String(r.id), { route }), route).size) found.set(route, String(r.id));
    }
  }
  return found;
}

export async function computeImpact(base: string, head?: string, moduleRuns: ReadonlyMap<string, string> = new Map()): Promise<Impact> {
  const changed = changedFiles(base, head);
  const [{ resolveCaseEntries, benchHarnessFiles, sdkAndPatchesFiles }, { releaseFiles }, { benchCases }] = await Promise.all([
    import('../scripts/measure/bench-exec'),
    import('../packages/core/src/worker-release'),
    import('../scripts/measure/aio-bench-cases'),
  ]);
  const memo = new Map();
  const rel = (p: string) => posix.normalize(p.replace(/\\/g, '/').replace(ROOT.replace(/\\/g, '/') + '/', ''));
  const unreadable: string[] = [];
  const closureOf = (label: string, entries: string[]) => {
    try { return new Set(releaseFiles(entries, ROOT, memo).map(rel)); }
    catch (e) { unreadable.push(`${label}: ${String(e).slice(0, 160)}`); return null; }
  };
  const closures = new Map<string, Set<string>>();
  for (const c of benchCases()) { const cl = closureOf(c.key, resolveCaseEntries(c)); if (cl) closures.set(c.key, cl); }
  const harness = new Set([...benchHarnessFiles(), ...sdkAndPatchesFiles()].map(rel));
  const { routes, segmentKey } = await headRoutes();
  // With --head, the route table is read at that revision; segments it does not have are left out. Closures and module
  // records still come from the working tree and the recorded runs.
  const headSig = head ? signaturesAt(head) : routeSignatures(routes as never, segmentKey as never);
  const shapes = Object.values(routes)
    .map(r => ({ name: r.name, segments: r.segments.map((s, i) => ({ id: s.id, key: segmentKey(r, i) })).filter(s => s.key in headSig) }))
    .filter(r => r.segments.length);
  const routeKeys = new Set(shapes.flatMap(r => r.segments.map(s => s.key)));
  const defs = changed.includes('scripts/measure/route-cases.ts') ? definitionChanges(signaturesAt(base), headSig) : new Set<string>();
  const entries = new Map<string, Set<string>>();
  const caseEntries = new Set([...benchCases()].flatMap(c => resolveCaseEntries(c).map(rel)));
  for (const e of entryScripts()) {
    if (caseEntries.has(e)) continue;
    const cl = closureOf(e, [e]);
    if (cl) entries.set(e, cl);
  }
  const runtime = new Map<string, Set<string>>();
  for (const r of shapes) {
    const run = moduleRuns.get(r.name);
    if (!run) continue;
    const mods = segmentModules(fetchRun(run, { route: r.name }), r.name);
    r.segments.forEach((s, i) => { const m = mods.get(`${String(i).padStart(2, '0')}-${s.id}`); if (m) runtime.set(s.key, m); });
  }
  return { ...analyze({ changed, routes: shapes, closures, harness, definitionChanged: defs, otherCases: [...closures.keys()].filter(k => !routeKeys.has(k)), entries, runtime }), unreadable };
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
  if (affected.length) out.push('', 'next: push the branch, then `bun tools/route-impact.ts --run` (both sides on GitHub, paired seeds)');
  return out.join('\n');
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

// ---------------------------------------------------------------------------------------------------------------------

type RunInfo = { id: number; status: string; conclusion: string | null; display_title: string };

type ArtifactInfo = { name: string; expired: boolean };

// A base run to reuse: a plain run of `route` on exactly `seeds` at commit `sha` that passed or still runs. Every PR
// checked against one master commit compares with the same base, so one run serves them all instead of one per PR.
// A finished run must still hold an unexpired artifact for each seed (ci.yml keeps them 7 days); a run without them
// gives no base evidence, so a new base run is started instead.
export function pickBaseRun(runs: readonly RunInfo[], jobsOf: (id: number) => string[], route: string, seeds: string,
  artifactsOf: (id: number) => ArtifactInfo[]): string | undefined {
  const seedNos = seeds.split(',').map(Number);
  for (const r of runs) {
    if (r.status === 'completed' && r.conclusion !== 'success') continue;
    if (r.display_title.trim() !== routeRunTitle(route, seeds).trim()) continue;
    if (!isRouteRun(jobsOf(r.id), route, seedNos)) continue;
    if (r.status === 'completed') {
      const held = new Set(artifactsOf(r.id).filter(a => !a.expired).map(a => parseArtifactName(a.name)).filter(m => m?.route === route).map(m => m!.seed));
      if (!seedNos.every(s => held.has(s))) continue;
    }
    return String(r.id);
  }
  return undefined;
}

// The head runs the branch and the base runs the base tip, so a branch without some base commits shows their changes
// as its own (a master logout change read as a PR's tick change in all 9 routes).
export function behindRefusal(behind: number, branch: string, base: string): string | null {
  return behind > 0 ? `rebase ${branch} onto origin/${base} first: it lacks ${behind} commit(s) of ${base}, whose changes would show as its own` : null;
}

function findBaseRun(route: string, branch: string, sha: string, seeds: string): string | undefined {
  const slug = repo();
  const runs = (JSON.parse(gh(['api', `repos/${slug}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&head_sha=${sha}&per_page=50`])) as { workflow_runs: RunInfo[] }).workflow_runs;
  const jobsOf = (id: number) => (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${id}/jobs?per_page=100`])) as { jobs: { name: string }[] }).jobs.map(j => j.name);
  const artifactsOf = (id: number) => (JSON.parse(gh(['api', `repos/${slug}/actions/runs/${id}/artifacts?per_page=100`])) as { artifacts: ArtifactInfo[] }).artifacts;
  return pickBaseRun(runs, jobsOf, route, seeds, artifactsOf);
}

function dispatch(route: string, ref: string, seeds: string): string {
  const r = spawnSync('bun', ['tools/hosted-route.ts', route, '--seeds', seeds, '--ref', ref, '--no-wait'], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  const m = /hosted-route: run (\d+)/.exec(r.stdout);
  if (!m) throw new Error(`dispatch ${route} on ${ref} failed: ${(r.stderr || r.stdout).trim().slice(-300)}`);
  return m[1]!;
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
  const route = value('--route'), seedsArg = value('--seeds'), seeds = seedsArg ?? '7,8,9';
  const baseArg = value('--base'), head = value('--head');
  if (compare) {
    const [b, h] = argv;
    if (!b || !h) throw new Error('usage: --compare <base run> <head run>');
    const expected = seedsArg?.split(',').map(Number);
    const pair = compareRuns(b, h, route, expected);
    const res = formatCompare(pair.rows, pair.missing);
    console.log(res.text);
    process.exit(res.failed || (res.outcome && !allow) ? 1 : 0);
  }
  const base = baseArg ?? 'origin/master';
  const modulesRun = value('--modules-run'), noRuntime = has('--no-runtime');
  const { ROUTES } = await import('../scripts/measure/route-cases');
  const routeNames = Object.keys(ROUTES);
  let moduleRuns = new Map<string, string>();
  if (modulesRun) {
    for (const id of modulesRun.split(',')) {
      const seen = new Set(fetchRun(id).map(r => r.route));
      for (const n of routeNames) if (seen.has(n) && !moduleRuns.has(n)) moduleRuns.set(n, id);
    }
  } else if (!noRuntime) {
    try { moduleRuns = findModuleRuns(base.replace(/^origin\//, ''), routeNames, 15); }
    catch (e) { console.error(`route-impact: no module records found (${String(e).slice(0, 160)}); the static closure is used`); }
  }
  for (const [r, id] of moduleRuns) console.error(`route-impact: ${r} uses the module records of run ${id}`);
  const impact = await computeImpact(base, head, moduleRuns);
  if (json) console.log(JSON.stringify(impact, null, 1));
  else console.log(formatImpact(impact));
  if (!run) process.exit(0);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  const upstream = spawnSync('git', ['rev-parse', '@{u}'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  if (!upstream || upstream !== git(['rev-parse', 'HEAD']).trim()) throw new Error(`push ${branch} first: the hosted runs check out the pushed branch`);
  const baseBranch = (baseArg ?? 'master').replace(/^origin\//, '');
  const routes = impact.routes.filter(r => r.first !== null && (!route || r.name === route)).map(r => r.name);
  if (!routes.length) { console.log('no affected route to run'); process.exit(0); }
  git(['fetch', '-q', 'origin', baseBranch]);
  const baseSha = git(['rev-parse', `origin/${baseBranch}`]).trim();
  const refusal = behindRefusal(Number(git(['rev-list', '--count', `HEAD..${baseSha}`]).trim()), branch, baseBranch);
  if (refusal) throw new Error(refusal);
  const pairs = routes.map(r => {
    const reused = findBaseRun(r, baseBranch, baseSha, seeds);
    return { route: r, reused: !!reused, base: reused ?? dispatch(r, baseBranch, seeds), head: dispatch(r, branch, seeds) };
  });
  for (const p of pairs) console.log(`route-impact: ${p.route} base run ${p.base} (${baseBranch} ${baseSha.slice(0, 10)}${p.reused ? ', reused' : ''}), head run ${p.head} (${branch})`);
  await waitForRuns(pairs.flatMap(p => [p.base, p.head]), ghRunWaits(repo(), gh));
  let bad = false;
  for (const p of pairs) {
    const pair = compareRuns(p.base, p.head, p.route, seeds.split(',').map(Number));
    const res = formatCompare(pair.rows, pair.missing);
    console.log(res.text);
    bad ||= res.failed || (res.outcome && !allow);
  }
  process.exit(bad ? 1 : 0);
}
