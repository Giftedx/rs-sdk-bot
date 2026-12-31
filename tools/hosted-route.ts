// Run a route chain (scripts/measure/route-chain.ts) on GitHub-hosted runners, one runner per seed, and print each
// seed's segments and totals from the job logs (the ROUTE_CHAIN_* lines), so no artifact download is needed.
//
// Usage: bun tools/hosted-route.ts [route] [--seeds 7,8,9] [--ref <branch|sha>] [--args "<route-chain args>"]
//          [--account <name> [--live-goods]] [--fast-sim] [--run <id>] [--no-wait]
//   No arguments: print this text. The route name alone plays the whole route on seed 7.
//   --args "--probe <stage> --hydrate-run <id>" replays one stage. Use <first>..<last> for consecutive stages in one login.
//   --account plays the plan order of that live account (ironman-seeds.json), not the shared order. A probe takes the
//           account of the run that it hydrates from, and only the seeds that this run played. Exit code 2 when the
//           logins of that run are not the logins of the order: nothing was started.
//   --live-goods starts the probe with the bank, the pack, the worn items and the XP that the live account has now. With
//           --probe <present row>..<last row> it plays the rest of the run in minutes, hours before the account gets there.
//   --ref   the code the runners check out and the branch the workflow runs from (default: the current branch)
//   --run   collect an earlier run instead of starting one
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { encodeGoods, goodsId, goodsOf } from '../scripts/measure/live-goods';
import { liveStopLine, type LiveStop } from '../scripts/measure/live-entries';
import { parseHostedProbe, parseProbeArgs, unsavedSeeds, wrongOrder, type PlanLogins, type SavedRun } from '../scripts/measure/route-probe';
export { parseProbeArgs } from '../scripts/measure/route-probe';

type Segment = { seed: number; i: number; id: string; ok: boolean; escaped?: boolean; cached: boolean; ticks: number | null; ledger: { move: number; idle: number; dialog: number; anim: number } | null; result: string | null };
export type SpeculateSegment = { seed: number; i: number; id: string; ok: boolean; guessed: boolean; ticks?: number | null; wallMs: number };
type Result = { seed: number; ok: boolean; verdict?: 'green' | 'escaped' | 'stopped'; ticks: number | null; partialTicks: number; segments: number; of: number; cached: number; failed: string | null; secondStart?: { row: string; goesOn: boolean }; liveStops?: LiveStop[] };

function gh(args: string[]): string {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
  return r.stdout;
}

// The title ci.yml run-name gives a route chain run started with no bench_ref, as this tool starts it. A run with a
// bench_ref checks out other code than its commit, so its title must differ.
export const routeRunTitle = (route: string, seeds: string, args = '') => `CI route=${route} seeds=${seeds} args=${args} ref=`;
/** A run on the order of one account has another title, so a route measurement of the shared order never reads it. */
export const accountRunTitle = (route: string, seeds: string, args = '') => 'Rehearsal ' + routeRunTitle(route, seeds, args);

// The REST limit (5000 calls an hour) is shared by every agent and tool of one GitHub user. A wait asks for the status of
// the runs only, and all waits on this PC share the answers (ghRunWaits). So many waits cost little more than one.
export const MIN_POLL_MS = 15_000, MAX_POLL_MS = 60_000;
/** What a wait knows of a run. `expectedMs` is the usual time of such a run, when the list of runs shows one. */
export interface RunState { id: number; status: string; startedAt?: number; expectedMs?: number }
const clampPoll = (ms: number) => Math.min(MAX_POLL_MS, Math.max(MIN_POLL_MS, ms));
/**
 * The time to the next look at a run: 60 s while it is queued, an eighth of its age while it plays, and a shorter step
 * near its usual end. The answer is always 15 to 60 s.
 */
export function pollDelayMs(run: Pick<RunState, 'status' | 'startedAt' | 'expectedMs'>, now: number): number {
  if (/^(?:queued|waiting|pending|requested)$/.test(run.status)) return MAX_POLL_MS;
  const age = Math.max(0, now - (run.startedAt ?? now)), step = clampPoll(age / 8), end = run.expectedMs;
  if (!end || age > end * 1.1) return step;
  return age >= end * 0.9 ? Math.min(step, clampPoll(end / 60)) : Math.min(step, Math.max(MIN_POLL_MS, end * 0.9 - age));
}

/** What a failed look at the runs means: an exhausted API limit waits for its reset (`waitMs`), and three other failures in a row end the wait (null). */
export function afterFailedPoll(err: string, failures: number, resetMs: () => number = limitResetMs): { failures: number; waitMs: number } | null {
  if (/rate limit/i.test(err)) return { failures, waitMs: Math.max(MIN_POLL_MS, resetMs()) };
  return failures + 1 < 3 ? { failures: failures + 1, waitMs: 0 } : null;
}

export interface RunWaits {
  /** The state of each run. An answer that is younger than `maxAgeMs` needs no call. */
  states: (ids: readonly string[], maxAgeMs: number) => RunState[];
  sleep: (ms: number) => Promise<unknown>; resetMs?: () => number; now?: () => number;
}
/** Waits until each run is complete. With `limitMs`, a wait that takes longer is an error; the time in the queue and an exhausted API limit do not count. */
export async function waitForRuns(ids: readonly string[], deps: RunWaits, limitMs = Infinity): Promise<void> {
  const now = deps.now ?? Date.now;
  let open: readonly string[] = [...new Set(ids)], delay = MIN_POLL_MS, failures = 0, spent = 0;
  while (open.length) {
    let queued = false;
    try {
      const states = deps.states(open, delay / 2).filter(r => r.status !== 'completed');
      failures = 0;
      if (!states.length) return;
      open = states.map(r => String(r.id));
      delay = Math.min(...states.map(r => pollDelayMs(r, now())));
      queued = states.every(r => r.status === 'queued');
    } catch (e) {
      const next = afterFailedPoll(String(e), failures, () => deps.resetMs?.() ?? 0);
      if (!next) throw e;
      failures = next.failures;
      if (next.waitMs) {
        console.error(`GitHub API rate limit reached; next check in ${Math.round(next.waitMs / 1000)} s`);
        await deps.sleep(next.waitMs);
        continue;
      }
    }
    if (spent >= limitMs) throw Error(`run ${open.join(', ')} did not end in ${Math.round(limitMs / 60_000)} minutes`);
    await deps.sleep(delay);
    if (!queued) spent += delay;
  }
}

/** The time until the core limit of GitHub starts again. The rate_limit endpoint does not count against the limit. */
export function limitResetMs(call: (args: string[]) => string = gh): number {
  try { return Number(JSON.parse(call(['api', 'rate_limit'])).resources.core.reset) * 1000 - Date.now() + 5_000; } catch { return MIN_POLL_MS; }
}

interface ApiRun { id: number; status: string; conclusion?: string | null; display_title?: string; run_started_at?: string; updated_at?: string }
/** The last answer for a run. `off` marks a run that the list page does not hold, so only a call of its own finds it. */
type SeenRun = RunState & { at: number; off?: boolean };
/** Runs of one kind take a similar time: a bench, a full route, a row probe or a cut sweep. */
const runKind = (title = '') => `${/\broute=(\S+)/.exec(title)?.[1] ?? ''} ${/--probe(?:-cuts)?\b/.exec(title)?.[0] ?? ''}`;
/** The usual time of each kind: the median of the complete runs. */
function usualTimes(runs: readonly ApiRun[]): Map<string, number> {
  const all = new Map<string, number[]>();
  for (const r of runs) {
    const ms = Date.parse(r.updated_at ?? '') - Date.parse(r.run_started_at ?? '');
    if (r.status === 'completed' && r.conclusion !== 'cancelled' && ms > 0) all.set(runKind(r.display_title), [...all.get(runKind(r.display_title)) ?? [], ms]);
  }
  return new Map([...all].map(([kind, times]) => [kind, times.sort((a, b) => a - b)[times.length >> 1]!]));
}

/** A new run can be missing on the list for some seconds, so only an older one counts as off the list. */
const NEW_RUN_MS = 10 * 60_000, KEEP_RUN_MS = 6 * 3600_000;
/** The file where the waits of all worktrees on this PC share their answers for one repository. */
export const sharedRunsFile = (repo: string) => join(mainCheckout(resolve(import.meta.dir, '..')), '.practice', 'hosted-bench', `runs-${repo.replace('/', '-')}.json`);
/**
 * The waits of waitForRuns through gh. One call lists the newest 100 dispatched runs, so it answers for every wait on this
 * PC at once: the answers go to `file`, and a wait asks GitHub only when the answer there is too old for it. That
 * holds for a complete run too, because a rerun keeps its id. A run that is not on the list page costs a call of its own.
 */
export function ghRunWaits(repo: string, call: (args: string[]) => string = gh, file = sharedRunsFile(repo), now: () => number = Date.now) {
  const load = (): Record<string, SeenRun> => { try { return JSON.parse(readFileSync(file, 'utf8')) as Record<string, SeenRun>; } catch { return {}; } };
  const states = (ids: readonly string[], maxAgeMs: number): RunState[] => {
    const seen = load();
    const old = () => ids.filter(id => !seen[id] || now() - seen[id].at >= maxAgeMs);
    const keep = (runs: readonly ApiRun[], usual: Map<string, number>, alone: boolean) => {
      for (const r of runs) {
        const startedAt = Date.parse(r.run_started_at ?? ''), expectedMs = usual.get(runKind(r.display_title)) ?? seen[r.id]?.expectedMs;
        const off = alone && now() - startedAt > NEW_RUN_MS;
        seen[r.id] = { id: r.id, status: r.status, at: now(), ...(startedAt ? { startedAt } : {}), ...(expectedMs ? { expectedMs } : {}), ...(off ? { off } : {}) };
      }
    };
    if (!old().length) return ids.map(id => seen[id]!);
    if (old().some(id => !seen[id]?.off)) {
      const { workflow_runs: runs } = JSON.parse(call(['api', `repos/${repo}/actions/workflows/ci.yml/runs?event=workflow_dispatch&exclude_pull_requests=true&per_page=100`])) as { workflow_runs: ApiRun[] };
      keep(runs, usualTimes(runs), false);
    }
    for (const id of old()) keep([JSON.parse(call(['api', `repos/${repo}/actions/runs/${id}?exclude_pull_requests=true`])) as ApiRun], new Map(), true);
    // Another wait can have written since the load, so the newer answer of each run stays. Old answers leave the file.
    for (const [id, r] of Object.entries(load())) if (!seen[id] || seen[id].at < r.at) seen[id] = r;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const part = `${file}.${process.pid}.part`;
      writeFileSync(part, JSON.stringify(Object.fromEntries(Object.entries(seen).filter(([, r]) => now() - r.at < KEEP_RUN_MS))));
      renameSync(part, file);
    } catch { /* another wait holds the file: this answer is not shared */ }
    return ids.map(id => seen[id]!);
  };
  return { states, sleep: (ms: number) => Bun.sleep(ms), resetMs: () => limitResetMs(call) };
}

export function repoSlug(remote: string): string {
  const m = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/.exec(remote.trim()) ?? /\/git\/([^/]+\/[^/]+?)(?:\.git)?$/.exec(remote.trim());
  if (!m) throw new Error(`no GitHub repository in remote ${remote}`);
  return m[1]!;
}

// A run dispatched for this route has route-chain jobs named for the route and a seed.
function routeJobSeed(name: string, route: string): number | undefined {
  const prefix = `route-chain ${route} s`;
  if (!name.startsWith(prefix)) return undefined;
  const seed = name.slice(prefix.length);
  return /^\d+$/.test(seed) ? Number(seed) : undefined;
}

export function routeGuessJobSeed(name: string, route: string): { seed: number; slice: string } | undefined {
  const prefix = `route-chain-guess ${route} s`;
  if (!name.startsWith(prefix)) return undefined;
  const m = /^(\d+) (\d+\/\d+)$/.exec(name.slice(prefix.length));
  return m ? { seed: Number(m[1]), slice: m[2]! } : undefined;
}

export function formatGuessSlices(rows: readonly { name: string; seed: number; slice: string; conclusion: string | null }[]): string {
  const head = ['seed', 'slice', 'conclusion'];
  const sorted = [...rows].sort((a, b) => a.seed - b.seed || a.slice.localeCompare(b.slice, undefined, { numeric: true }));
  const body = sorted.map(r => [String(r.seed), r.slice, r.conclusion ?? '?']);
  const w = head.map((h, i) => Math.max(h.length, ...body.map(b => b[i]!.length)));
  const line = (c: string[]) => c.map((x, i) => (i === 0 ? x.padStart(w[i]!) : x.padEnd(w[i]!))).join('  ');
  return [line(head), line(w.map(n => '-'.repeat(n))), ...body.map(line)].join('\n');
}

// With seeds, the run's route-chain jobs are exactly those seeds: route chain runs do not cancel each other (ci.yml
// concurrency), so another session's run of the same route on the same ref can start in the same seconds.
export function isRouteRun(jobNames: string[], route: string, seeds?: readonly number[]): boolean {
  const found = jobNames.map(name => routeJobSeed(name, route)).filter((s): s is number => s !== undefined);
  if (!found.length) return false;
  if (!seeds) return true;
  const want = [...new Set(seeds)].sort((x, y) => x - y), have = [...new Set(found)].sort((x, y) => x - y);
  return want.length === have.length && want.every((s, i) => s === have[i]);
}

// Separate log markers keep an independent replay out of chain totals and route-impact comparisons.
export function probeResults(log: string, seed: number) {
  const entries = (tag: string) => [...log.matchAll(new RegExp(tag + ' (\\{.+\\})\\s*$', 'gm'))].map(m => JSON.parse(m[1]!));
  const rows = entries('AUDIT_STAGE'), reports = entries('AUDIT_RESULT');
  const row = rows[0] as (Segment & { rows?: { row: string; ticks: number }[] }) | undefined;
  const span = row?.id?.includes('..');
  const stages = span && Array.isArray(row?.rows) ? row.rows : [];
  if (rows.length !== 1 || !row || row.seed !== seed || row.ok !== true || row.cached !== false || !row.id ||
      !Number.isSafeInteger(row.ticks) || row.ticks! < 0 || reports.length !== 1 || reports[0].seed !== seed ||
      reports[0].stages !== (span ? stages.length : 1) || !Array.isArray(reports[0].failed) || reports[0].failed.length ||
      (span && (stages.length < 2 || stages[0]?.row + '..' + stages.at(-1)?.row !== row.id ||
        stages.some(s => !s?.row || !Number.isSafeInteger(s.ticks) || s.ticks < 0) ||
        new Set(stages.map(s => s.row)).size !== stages.length || stages.reduce((sum, s) => sum + s.ticks, 0) !== row.ticks)))
    throw Error('missing or failed stage probe for seed ' + seed);
  return row;
}

/** One line for each row of the probes, one column for each seed. */
export function formatProbeRows(rows: readonly { seed: number; id: string; ticks: number | null; rows?: readonly { row: string; ticks: number }[] }[]): string {
  const ids = [...new Set(rows.flatMap(r => (r.rows ?? []).map(x => x.row)))];
  const table = [['row', ...rows.map(r => `seed ${r.seed}`)], ...ids.map(id => [id, ...rows.map(r => String(r.rows?.find(x => x.row === id)?.ticks ?? '-'))]), ['total', ...rows.map(r => String(r.ticks))]];
  const w = table[0]!.map((_, i) => Math.max(...table.map(line => line[i]!.length)));
  return table.map(line => line.map((x, i) => (i ? x.padStart(w[i]!) : x.padEnd(w[i]!))).join('  ')).join('\n');
}

// Lines of a worker that say nothing about its failure, and the longest part of a line that a reader needs.
const LOG_NOISE = /^(STAGE_STATE|STAGE_RECEIPT|PRAYER_GUARD|EAT_GUARD|EVENTS|NOTE|LEDGER|LOGOUT) /, LOG_WIDTH = 300;

/** The rows that a failed probe finished, and the last lines of its worker. */
export function probeFailure(log: string): string {
  const lines = log.split('\n').map(l => l.replace(/^[^\t]*\t[^\t]*\t\S+Z /, '').trimEnd());
  const partial = lines.find(l => l.startsWith('ROUTE_CHAIN_PARTIAL ')), at = lines.findIndex(l => l.startsWith('ROUTE_CHAIN_FAIL '));
  const end = lines.findIndex((l, i) => i > at && l.startsWith('AUDIT_STAGE '));
  return [partial, ...(at < 0 ? lines.filter(l => /error/i.test(l)).slice(-5) : lines.slice(at, end < 0 ? undefined : end).filter(l => !LOG_NOISE.test(l)).slice(-25))].filter(Boolean).map(l => l!.slice(0, LOG_WIDTH)).join('\n');
}

// A dispatch with a route name or a --from/--to segment that route-chain.ts refuses costs a runner and a red check. The
// route must be a ROUTES key, and --from/--to take a bare segment id of that route (route-chain matches `s.id`).
export function routeArgsError(route: string, args: string, routes: Readonly<Record<string, { segments: readonly { id: string }[] }>>): string | null {
  const names = Object.keys(routes);
  const r = routes[route];
  if (!r) {
    const near = names.filter(n => n.includes(route) || route.includes(n));
    return `unknown route ${route}${near.length ? ` (did you mean ${near.join(' or ')}?)` : ''}; routes: ${names.join(', ')}`;
  }
  const ids = r.segments.map(s => s.id);
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  if (args.includes('--probe')) {
    const { id } = parseHostedProbe(args);
    const [first, last] = id.split('..');
    const rows = r.segments.flatMap(s => (s as { rows?: string[] }).rows ?? [s.id]);
    if (route !== 'ironman-plan-stages' || !rows.includes(first!) ||
        (last && rows.indexOf(last) <= rows.indexOf(first!))) return 'unknown or reversed Ironman stage ' + id;
  }
  for (const t of tokens) if (/^--(from|to)=/.test(t)) return `${t}: route-chain.ts reads ${t.split('=')[0]} <id>, with a space`;
  for (const flag of ['--from', '--to']) {
    const i = tokens.indexOf(flag);
    if (i < 0) continue;
    const v = tokens[i + 1];
    if (!v || v.startsWith('--')) return `${flag} needs a segment id; segments of ${route}: ${ids.join(', ')}`;
    // A login of the Ironman plan route holds many rows, and route-chain.ts bounds the span by a row (ironman-plan-route.ts).
    if (ids.includes(v) || r.segments.some(seg => (seg as { rows?: string[] }).rows?.includes(v))) continue;
    const bare = /^\d+-(.+)$/.exec(v)?.[1];
    if (bare && ids.includes(bare)) return `${flag} ${v}: give the bare segment id ${bare}, with no NN- prefix`;
    return `route ${route} has no segment ${v}; segments: ${ids.join(', ')}`;
  }
  return null;
}

// The commit the runners check out for --ref, as this checkout knows it: the remote-tracking branch first (a push moves
// it, unpushed local commits do not reach the runners), then a local branch, tag or commit id. undefined: unknown here.
export function refCommit(ref: string, revParse: (rev: string) => string | undefined): string | undefined {
  return revParse(`origin/${ref}`) ?? revParse(ref);
}

export const gitCommit = (rev: string) => {
  const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : undefined;
};

// The route table the runners use: route-cases.ts at the --ref commit, read with git show (no GitHub API call).
type RouteCases = Pick<typeof import('../scripts/measure/route-cases'), 'ROUTES' | 'chainRoute'>;
/** The rows and the logins of the plan order, as probeStart in route-chain.ts reads them. */
export function planLogins(cases: RouteCases): PlanLogins {
  const ids = (env: Record<string, string>) => cases.chainRoute(cases.ROUTES['ironman-plan-stages']!, {}, env).segments.map(s => s.id);
  return { stages: ids({ IRONMAN_AUDIT_SAVES: '1' }), logins: ids({ IRONMAN_SESSION_CHAIN: '1' }) };
}

/** report.json of a saved run, or null when the run has no small artifact with it. */
export function savedRun(repo: string, run: string, seed: string, artifacts: readonly { name: string; expired: boolean }[]): SavedRun | null {
  const name = artifacts.find(a => !a.expired && a.name.startsWith(`probe-inputs-ironman-plan-stages-s${seed}-`))?.name;
  if (!name) return null;
  const dir = join(resolve(import.meta.dir, '..'), '.practice', 'saved-run', `${run}-s${seed}`);
  const report = () => existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: 'utf8' }).find(f => /(?:^|[\\/])report\.json$/.test(f)) : undefined;
  if (!report()) gh(['run', 'download', run, '--repo', repo, '--name', name, '--dir', dir]);
  const file = report();
  return file ? JSON.parse(readFileSync(join(dir, file), 'utf8')) as SavedRun : null;
}

async function routesAt(ref: string): Promise<{ sha: string; routes: Readonly<Record<string, { segments: readonly { id: string }[] }>>; logins?: PlanLogins } | string> {
  const sha = refCommit(ref, gitCommit);
  if (!sha) return `${ref} is not known in this checkout (git fetch makes it known)`;
  try {
    const { materializeAt } = await import('./route-table-at');
    const at = await import(materializeAt(sha, 'scripts/measure/route-cases.ts'));
    return { sha, routes: at.ROUTES, logins: planLogins(at) };
  } catch (e) {
    return `the route table at ${sha.slice(0, 10)} did not load: ${String(e).slice(0, 200)}`;
  }
}

// The ROUTE_CHAIN lines follow the job, step and timestamp prefixes in the GitHub CLI log.
export function parseRouteLog(log: string): { segments: Segment[]; result?: Result } {
  const segments: Segment[] = [];
  let result: Result | undefined;
  for (const line of log.split('\n')) {
    const m = /ROUTE_CHAIN_(SEGMENT|RESULT) (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    try {
      const v = JSON.parse(m[2]!);
      if (m[1] === 'SEGMENT') segments.push(v as Segment);
      else result = v as Result;
    } catch { /* a cut line */ }
  }
  return { segments, result };
}

export function readRouteLog(repo: string, run: string, job: number, runGh = gh): ReturnType<typeof parseRouteLog> {
  // The raw API response can contain terminal escapes that gh api refuses to print.
  return parseRouteLog(runGh(['run', 'view', run, '--repo', repo, '--job', String(job), '--log']));
}

async function ghAsync(args: string[]): Promise<string> {
  const proc = Bun.spawn(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${(err || out).trim().slice(0, 400)}`);
  return out;
}

export async function readRouteLogAsync(
  repo: string,
  run: string,
  job: number,
  runGh: (args: string[]) => Promise<string> = ghAsync,
): Promise<ReturnType<typeof parseRouteLog>> {
  return parseRouteLog(await runGh(['run', 'view', run, '--repo', repo, '--job', String(job), '--log']));
}

/** Reads one log for each job. The first read runs alone: gh stores the logs of the whole run then, and a second gh that
 * opens this file too early ends with `opening cache entry: EOF`. */
export async function readEach<J, L>(jobs: readonly J[], read: (job: J) => Promise<L>): Promise<L[]> {
  const first = await Promise.all(jobs.slice(0, 1).map(read));
  return [...first, ...await Promise.all(jobs.slice(1).map(read))];
}

/** GitHub cuts a run title to 512 characters, and the last three of them are dots. */
const shownTitle = (title: string): string => (title.length > 512 ? title.slice(0, 509) + '...' : title);

/** Picks the newest workflow_dispatch run matching `title` created at or after `sinceMs` (descending timestamp/id). */
export function pickDispatchedRun(
  runs: readonly { id: number; created_at: string; display_title: string }[],
  sinceMs: number,
  title: string,
): string | undefined {
  const want = shownTitle(title.trim());
  const mine = runs
    .filter(x => Date.parse(x.created_at) >= sinceMs && x.display_title.trim() === want)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
  return mine.length ? String(mine[0]!.id) : undefined;
}

export function parseSpeculateLog(log: string): SpeculateSegment[] {
  const rows: SpeculateSegment[] = [];
  for (const line of log.split('\n')) {
    const m = /ROUTE_CHAIN_SPECULATE (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    try {
      const v = JSON.parse(m[1]!) as Partial<SpeculateSegment>;
      if (typeof v.seed === 'number' && typeof v.i === 'number' && typeof v.id === 'string' && typeof v.ok === 'boolean') {
        rows.push({
          seed: v.seed,
          i: v.i,
          id: v.id,
          ok: v.ok,
          guessed: Boolean(v.guessed),
          ticks: typeof v.ticks === 'number' ? v.ticks : null,
          wallMs: typeof v.wallMs === 'number' ? v.wallMs : 0,
        });
      }
    } catch { /* a cut line */ }
  }
  return rows;
}

export async function readSpeculateLogAsync(
  repo: string,
  run: string,
  job: number,
  runGh: (args: string[]) => Promise<string> = ghAsync,
): Promise<SpeculateSegment[]> {
  return parseSpeculateLog(await runGh(['run', 'view', run, '--repo', repo, '--job', String(job), '--log']));
}

export function formatParallelSegments(segments: readonly SpeculateSegment[], seeds?: readonly number[]): string {
  const seedList = (seeds?.length ? [...new Set(seeds)] : [...new Set(segments.map(s => s.seed))]).sort((a, b) => a - b);
  const segKeys = new Map<number, string>();
  for (const s of segments) segKeys.set(s.i, `${String(s.i).padStart(2, '0')}-${s.id}`);
  const ordered = [...segKeys.entries()].sort((a, b) => a[0] - b[0]);
  const bySeedIdx = new Map<string, SpeculateSegment>();
  for (const s of segments) bySeedIdx.set(`${s.seed}:${s.i}`, s);
  const head = ['segment', ...seedList.map(seed => `seed ${seed}`)];
  const body = ordered.map(([i, label]) => [
    label,
    ...seedList.map(seed => {
      const s = bySeedIdx.get(`${seed}:${i}`);
      if (!s) return '-';
      const wall = `${(s.wallMs / 1000).toFixed(1)}s`;
      return s.ok ? `${s.ticks != null ? `${s.ticks}t` : 'ok'} (${wall})` : `FAIL (${wall})`;
    }),
  ]);
  body.push([
    'passed',
    ...seedList.map(seed => {
      const list = segments.filter(s => s.seed === seed);
      return `${list.filter(s => s.ok).length}/${list.length}`;
    }),
  ]);
  body.push([
    'wall',
    ...seedList.map(seed => {
      const ms = segments.filter(s => s.seed === seed).reduce((sum, s) => sum + s.wallMs, 0);
      return `${(ms / 1000).toFixed(1)}s`;
    }),
  ]);
  const w = head.map((h, i) => Math.max(h.length, ...body.map(b => b[i]!.length)));
  const line = (c: string[]) => c.map((x, i) => (i === 0 ? x.padEnd(w[i]!) : x.padStart(w[i]!))).join('  ');
  return [line(head), line(w.map(n => '-'.repeat(n))), ...body.map(line)].join('\n');
}

/** How the failed row of a stopped route ended when it played once more, as after a restart by hand. */
const secondWord = (r: Result): string => (r.secondStart ? r.secondStart.goesOn ? ', 2nd goes on' : ', 2nd fails' : '');

export function formatSeeds(rows: { seed: number; segments: Segment[]; result?: Result; conclusion: string }[]): string {
  const ids = [...new Set(rows.flatMap(r => r.segments.map(s => `${String(s.i).padStart(2, '0')}-${s.id}`)))].sort();
  const head = ['segment', ...rows.map(r => `seed ${r.seed}`)];
  const body = ids.map(id => [id, ...rows.map(r => {
    const s = r.segments.find(x => `${String(x.i).padStart(2, '0')}-${x.id}` === id);
    return !s ? '-' : s.ok ? `${s.ticks}${s.cached ? '*' : ''}` : s.escaped ? `${s.ticks}!` : 'FAIL';
  })]);
  body.push(['total', ...rows.map(r => r.result?.ok ? String(r.result.ticks) : r.result?.verdict === 'escaped' ? `escape ${r.result.ticks}` : r.result ? `stop ${r.result.partialTicks}${secondWord(r.result)}` : r.conclusion)]);
  const w = head.map((h, i) => Math.max(h.length, ...body.map(b => b[i]!.length)));
  const line = (c: string[]) => c.map((x, i) => (i === 0 ? x.padEnd(w[i]!) : x.padStart(w[i]!))).join('  ');
  return [line(head), line(w.map(n => '-'.repeat(n))), ...body.map(line)].join('\n') + '\n(* = segment taken from the cache, ! = each row ended, but with an escape or a death: not green)';
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  // A whole route costs a runner for each seed, so a call with no arguments starts none.
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    const head = readFileSync(import.meta.path, 'utf8').split(/\r?\n/), from = head.findIndex(l => l.startsWith('// Usage:'));
    console.log(head.slice(from, head.findIndex(l => l.startsWith('import '))).map(l => l.slice(3)).join('\n'));
    process.exit(argv.length ? 0 : 2);
  }
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
  const seeds = value('--seeds') ?? '7', args = value('--args') ?? '', runArg = value('--run'), noWait = has('--no-wait');
  const parallelCheckpoints = has('--parallel-checkpoints'), fastSim = has('--fast-sim');
  let account = value('--account');
  const liveGoods = has('--live-goods');
  if (liveGoods && (!account || !args.includes('--probe'))) throw Error('--live-goods needs --account <name> and --args "--probe <present row>..<last row> --hydrate-run <run id>"');
  const goods = liveGoods && !runArg ? encodeGoods(goodsOf(JSON.parse(readFileSync(join(mainCheckout(resolve(import.meta.dir, '..')), '.practice/live/status', `${account}.json`), 'utf8')))) : '';
  const effectiveArgs = [args.trim(), fastSim && !/\bSIM_NPC_NEAR=/.test(args) ? '--set SIM_NPC_NEAR=96' : '', goods && `--goods ${goodsId(goods)}`].filter(Boolean).join(' ');
  const ref = value('--ref') ?? spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  const route = argv.shift() ?? 'ironman-plan-stages';
  const repo = repoSlug(spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout);
  let run = runArg;
  if (!run) {
    if (argv.length) throw Error('unexpected arguments: ' + argv.join(' '));
    if (account !== undefined && (route !== 'ironman-plan-stages' || !/^[A-Za-z0-9]{1,12}$/.test(account)))
      throw Error('--account needs the name of a live account and the route ironman-plan-stages');
    let saved: { run: string; report: SavedRun } | undefined;
    if (effectiveArgs.includes('--probe')) {
      if (parallelCheckpoints || fastSim || route !== 'ironman-plan-stages') throw Error('a stage probe requires the Ironman route alone');
      const from = parseHostedProbe(effectiveArgs).run;
      const { artifacts } = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${from}/artifacts?per_page=100`]));
      const unsaved = unsavedSeeds(from, seeds, artifacts);
      if (unsaved) {
        console.error(`hosted-route: ${unsaved}`);
        process.exit(2);
      }
      const report = savedRun(repo, from, seeds.split(',')[0]!, artifacts);
      if (!report) console.error(`hosted-route: order check skipped: run ${from} has no small artifact with its report`);
      else {
        saved = { run: from, report };
        if (account === undefined && report.account) {
          account = report.account;
          console.log(`hosted-route: --account ${account}, from run ${from}`);
        }
      }
    }
    // The route table builds the order of this account when it loads (plan-stages.ts).
    if (account) process.env.IRONMAN_PLAN_ACCOUNT = account;
    const table = await routesAt(ref);
    if (typeof table === 'string') console.error(`hosted-route: route check skipped: ${table}`);
    else {
      const refused = routeArgsError(route, args, table.routes)
        ?? (saved && table.logins && wrongOrder(saved.run, saved.report, table.logins, [parseHostedProbe(effectiveArgs).id.split('..')[0]!], account));
      if (refused) {
        console.error(`hosted-route: ${refused} (route table at ${ref} ${table.sha.slice(0, 10)})`);
        process.exit(2);
      }
    }
    const since = Date.now() - 5_000;
    const dispatchArgs = ['api', '-X', 'POST', `repos/${repo}/actions/workflows/ci.yml/dispatches`, '-f', `ref=${ref}`, '-f', `inputs[route_chain]=${route}`, '-f', `inputs[bench_seeds]=${seeds}`, '-f', `inputs[route_args]=${effectiveArgs}`];
    if (parallelCheckpoints) dispatchArgs.push('-f', 'inputs[route_mode]=parallel-checkpoints');
    if (account) dispatchArgs.push('-f', `inputs[plan_account]=${account}`);
    if (goods) dispatchArgs.push('-f', `inputs[route_goods]=${goods}`);
    gh(dispatchArgs);
    // Another dispatch on the same branch (a CI run) can start in the same seconds: the run is the newest one whose
    // title (ci.yml run-name) names this route, these seeds and these arguments.
    const title = (account ? accountRunTitle : routeRunTitle)(route, seeds, effectiveArgs).trim();
    const discoverDelays = [1_500, 1_500, 2_000, 3_000];
    for (let i = 0; !run && i < 20; i++) {
      await Bun.sleep(discoverDelays[Math.min(i, discoverDelays.length - 1)]!);
      const runs = JSON.parse(gh(['api', `repos/${repo}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(ref)}&per_page=10`])) as { workflow_runs: { id: number; created_at: string; display_title: string }[] };
      run = pickDispatchedRun(runs.workflow_runs, since, title);
    }
    if (!run) throw new Error('the dispatched run did not appear');
    console.log(`hosted-route: run ${run} (${route}, seeds ${seeds}, ref ${ref})`);
    const { branchOverlap } = await import('./branch-overlap');
    const row = effectiveArgs.startsWith('--probe ') ? parseProbeArgs(effectiveArgs).id.split('..')[0] : undefined;
    for (const line of await branchOverlap({ ref: refCommit(ref, gitCommit) ?? ref, branch: ref, ...(row ? { row } : {}) })) console.log(line);
    if (noWait) process.exit(0);
  }
  await waitForRuns([run], ghRunWaits(repo));
  const allJobs = (JSON.parse(gh(['api', `repos/${repo}/actions/runs/${run}/jobs?per_page=100`])) as { jobs: { id: number; name: string; conclusion: string | null }[] }).jobs;
  const probes = allJobs.filter(j => /^route-probe s\d+$/.test(j.name));
  if (probes.length) {
    const logs = await readEach(probes, job => ghAsync(['run', 'view', run!, '--repo', repo, '--job', String(job.id), '--log']));
    const failed = probes.filter(job => job.conclusion !== 'success');
    for (const job of failed) console.log(`${job.name} ${job.conclusion}\n${probeFailure(logs[probes.indexOf(job)]!)}\n`);
    const rows = probes.flatMap((job, i) => (failed.includes(job) ? [] : [probeResults(logs[i]!, Number(job.name.slice(13)))])).sort((a, b) => a.seed - b.seed);
    if (rows.some(r => r.rows)) console.log(formatProbeRows(rows));
    if (failed.length) process.exit(1);
    if (!runArg && (rows.some(r => r.id !== parseProbeArgs(args).id) ||
        rows.map(r => r.seed).sort().join() !== seeds.split(',').sort().join())) throw Error('probe stage or seeds differ');
    console.log('HOSTED_PROBE ' + JSON.stringify({ run, scope: 'independent practice only', rows }));
    process.exit(0);
  }
  const jobs = allJobs
    .flatMap(job => {
      const seed = routeJobSeed(job.name, route);
      return seed === undefined ? [] : [{ ...job, seed }];
    });
  if (!jobs.length) {
    const guessJobs = allJobs
      .flatMap(job => {
        const g = routeGuessJobSeed(job.name, route);
        return g ? [{ ...job, ...g }] : [];
      });
    if (guessJobs.length) {
      console.log(formatGuessSlices(guessJobs));
      const logs = await readEach(guessJobs, async j => {
        try { return await readSpeculateLogAsync(repo, run, j.id); }
        catch (e) {
          console.error(`hosted-route: could not read ${j.name}: ${String(e)}`);
          return [] as SpeculateSegment[];
        }
      });
      const segments = logs.flat();
      const seedsFound = [...new Set(guessJobs.map(j => j.seed))].sort((a, b) => a - b);
      if (segments.length) console.log(formatParallelSegments(segments, seedsFound));
      const failed = segments.filter(s => !s.ok).length;
      const passed = segments.filter(s => s.ok).length;
      const ok = guessJobs.every(j => j.conclusion === 'success') && failed === 0;
      console.log(`HOSTED_ROUTE_PARALLEL ${JSON.stringify({ run, route, seeds: seedsFound, slices: guessJobs.length, segments: segments.length, passed, failed, ok })}`);
      process.exit(ok ? 0 : 1);
    }
    const planJob = allJobs.find(j => j.name === 'route-chain-plan');
    if (parallelCheckpoints && planJob?.conclusion === 'success') {
      console.log(`HOSTED_ROUTE_PARALLEL ${JSON.stringify({ run, route, seeds: [], slices: 0, segments: 0, passed: 0, failed: 0, ok: true })}`);
      process.exit(0);
    }
    throw new Error(`run ${run} has no jobs for route ${route}`);
  }
  const rows = (await readEach(jobs, async j => {
    const row = { seed: j.seed, conclusion: j.conclusion ?? '?' };
    try { return { ...row, ...(await readRouteLogAsync(repo, run, j.id)) }; }
    catch (e) {
      console.error(`hosted-route: could not read ${j.name}: ${String(e)}`);
      return { ...row, segments: [], result: undefined };
    }
  })).sort((a, b) => a.seed - b.seed);
  console.log(formatSeeds(rows));
  for (const r of rows) for (const stop of r.result?.liveStops ?? []) console.log(liveStopLine(r.seed, stop));
  const totals = rows.map(r => r.result?.ok ? r.result.ticks! : null);
  const ok = totals.filter((t): t is number => t !== null).sort((a, b) => a - b);
  console.log(`HOSTED_ROUTE ${JSON.stringify({ run, route, seeds: rows.map(r => r.seed), totals, verdicts: rows.map(r => r.result?.verdict ?? null), secondStarts: rows.map(r => r.result?.secondStart ?? null), median: ok.length ? ok[Math.floor((ok.length - 1) / 2)] : null })}`);
  process.exit(totals.every(t => t !== null) && totals.length ? 0 : 1);
}
