// Enforces hard CI check and feedback-loop latency budgets, verifies every workflow check declares a budget, and records per-commit CI telemetry.
//
// Usage:
//   bun tools/feedback-budget.ts --declare-check [--workflow <path>] [--budget <path>] [--base <git-ref> | --base-budget <path>]
//     Verifies every job and check command in .github/workflows/ci.yml has a budget in tools/feedback-budget.json and
//     fails when any budget cap increased relative to --base or --base-budget (ratchet-only).
//   bun tools/feedback-budget.ts --run-check <id> [--os linux|windows] [--strict] [--out <jsonl>] -- <cmd...>
//     Runs a check command, appends JSONL telemetry, and exits 1 when the command fails or exceeds its OS cap.
//   bun tools/feedback-budget.ts --audit-run <run-id> [--budget <path>] [--workflow <ci.yml>] [--summary <md>] [--json <out>] [--no-cache-check]
//     Fetches a GitHub Actions run's jobs and cache quota via gh api, checks every loop and every check step (the
//     fastest instance of a matrix step against the sum of its checks' caps, fatal when the previous run of the branch
//     breached the same step too, else a warning) against tools/feedback-budget.json,
//     writes JSON telemetry and a Markdown step summary, and exits 1 on any budget breach.
//   bun tools/feedback-budget.ts --telemetry-snapshot [--limit <n>] [--out <json>]
//     Collects recent completed CI runs and emits per-loop latency statistics and cache quota health.
//   bun tools/feedback-budget.ts --ratchet <telemetry.json...> [--write] [--budget <path>]
//     Lowers loop and check caps from at least 3 telemetry files using ceil(p95 * 1.35); caps never increase.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export type Os = 'linux' | 'windows';

export interface CheckBudget {
  command_match: string;
  linux?: number;
  windows?: number;
  floor_sec: number;
}

export interface LoopBudget {
  wall_cap_sec: number;
  boot_cap_sec: number;
  floor_sec: number;
}

export interface FeedbackBudgetConfig {
  version: number;
  default_check_cap_sec: number;
  default_loop_cap_sec: number;
  cache_usage_cap_pct: number;
  checks: Record<string, CheckBudget>;
  loops: Record<string, LoopBudget>;
}

export interface WorkflowCheck {
  job: string;
  name: string;
  run: string;
  /** The step's name in the run's job telemetry: its `name:`, else `Run ` and the first line of its script. */
  step: string;
}

export interface CapRaise {
  scope: 'check' | 'loop' | 'cache' | 'default';
  key: string;
  field: string;
  before: number;
  after: number;
}

export interface RawWorkflowStep {
  name: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface RawWorkflowJob {
  id?: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  steps?: RawWorkflowStep[];
}

export interface RawWorkflowRun {
  id: number;
  head_sha: string;
  head_branch: string;
  event: string;
  display_title?: string;
  created_at: string;
  updated_at?: string;
  status: string;
  conclusion: string | null;
}

export interface JobTelemetry {
  run_id: number;
  sha: string;
  branch: string;
  job_name: string;
  loop: string;
  conclusion: string;
  queue_sec: number;
  runner_boot_sec: number;
  compute_sec: number;
  teardown_sec: number;
  exec_sec: number;
  wall_sec: number;
  steps: Record<string, number>;
}

export interface CheckTelemetry {
  sha: string;
  branch: string;
  os: Os;
  check: string;
  elapsed_sec: number;
  cap_sec: number;
  floor_sec: number;
  ok: boolean;
}

type TimeBreach = 'loop_wall' | 'loop_boot' | 'check';

export interface BudgetBreach {
  /** A time over its cap in this run and in the previous one. With `_unconfirmed`: in this run only (a warning). */
  kind: TimeBreach | `${TimeBreach}_unconfirmed` | 'cache_quota';
  target: string;
  /** For a time: the loop, or the check ids, job and step. The same in every run. */
  key?: string;
  actual: number;
  cap: number;
  unit: 's' | '%';
}

export interface CheckBreach {
  check: string;
  os: Os;
  elapsed_sec: number;
  cap_sec: number;
}

export interface CacheUsage {
  bytes: number;
  count: number;
  limitBytes?: number;
}

export const GITHUB_CACHE_LIMIT_BYTES = 10 * 1024 * 1024 * 1024;
export const DEFAULT_RATCHET_MARGIN = 1.35;
export const DEFAULT_MIN_RATCHET_RUNS = 3;

const DEFAULT_BUDGET_PATH = join(import.meta.dir, 'feedback-budget.json');
const DEFAULT_WORKFLOW_PATH = resolve(import.meta.dir, '..', '.github', 'workflows', 'ci.yml');

const BOOT_STEP_RE = /^(?:Set up job|Run actions\/checkout|Run oven-sh\/setup-bun|Restore |Apply checked-in|Install dependencies|Run bun install|Stamp |Run \.\/\.github\/actions\/setup-practice|Prepare |Compute |Pack |Save packed)/;
const TEARDOWN_STEP_RE = /^(?:Check whether|Save |Retain |Post |Complete job)/;
const CHECK_CMD_RE = /\b(?:bun\s+(?:run\s+(?!build\b)\S+|test\s+\S+|(?:tools|scripts|packages)\/[^\s'"]+\.ts\b)|node\s+(?:tools|scripts|packages)\/[^\s'"]+\.[cm]?js\b)/;
const SETUP_CMD_RE = /\b(?:worktree-setup\.ts|cache-stamp\.ts|bun\s+install)\b/;

export function readFeedbackBudget(path = DEFAULT_BUDGET_PATH): FeedbackBudgetConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as FeedbackBudgetConfig;
}

export function validateBudgetConfig(budget: unknown): string[] {
  const errs: string[] = [];
  if (!budget || typeof budget !== 'object') return ['budget config must be a JSON object'];
  const b = budget as Partial<FeedbackBudgetConfig>;
  if (b.version !== 1) errs.push(`version must be 1, got ${String(b.version)}`);
  if (typeof b.default_check_cap_sec !== 'number' || !Number.isFinite(b.default_check_cap_sec) || b.default_check_cap_sec <= 0) {
    errs.push(`default_check_cap_sec must be a finite positive number`);
  }
  if (typeof b.default_loop_cap_sec !== 'number' || !Number.isFinite(b.default_loop_cap_sec) || b.default_loop_cap_sec <= 0) {
    errs.push(`default_loop_cap_sec must be a finite positive number`);
  }
  if (typeof b.cache_usage_cap_pct !== 'number' || !Number.isFinite(b.cache_usage_cap_pct) || b.cache_usage_cap_pct <= 0 || b.cache_usage_cap_pct > 100) {
    errs.push(`cache_usage_cap_pct must be in (0, 100]`);
  }
  if (!b.checks || typeof b.checks !== 'object' || !Object.keys(b.checks).length) {
    errs.push('checks map must be non-empty');
  } else {
    for (const [id, c] of Object.entries(b.checks)) {
      if (!c.command_match || typeof c.command_match !== 'string') errs.push(`check ${id}: missing command_match`);
      if (typeof c.floor_sec !== 'number' || !Number.isFinite(c.floor_sec) || c.floor_sec < 0) errs.push(`check ${id}: invalid floor_sec`);
      if (c.linux === undefined && c.windows === undefined) errs.push(`check ${id}: must declare at least one OS cap`);
      for (const os of ['linux', 'windows'] as const) {
        const cap = c[os];
        if (cap === undefined) continue;
        if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) errs.push(`check ${id}.${os}: must be positive finite number`);
        else if (typeof c.floor_sec === 'number' && cap < c.floor_sec) errs.push(`check ${id}.${os}: cap ${cap} < floor_sec ${c.floor_sec}`);
      }
    }
  }
  if (!b.loops || typeof b.loops !== 'object' || !Object.keys(b.loops).length) {
    errs.push('loops map must be non-empty');
  } else {
    for (const [id, l] of Object.entries(b.loops)) {
      if (typeof l.wall_cap_sec !== 'number' || !Number.isFinite(l.wall_cap_sec) || l.wall_cap_sec <= 0) errs.push(`loop ${id}: invalid wall_cap_sec`);
      if (typeof l.boot_cap_sec !== 'number' || !Number.isFinite(l.boot_cap_sec) || l.boot_cap_sec < 0) errs.push(`loop ${id}: invalid boot_cap_sec`);
      if (typeof l.floor_sec !== 'number' || !Number.isFinite(l.floor_sec) || l.floor_sec < 0) errs.push(`loop ${id}: invalid floor_sec`);
      if (typeof l.wall_cap_sec === 'number' && typeof l.floor_sec === 'number' && l.wall_cap_sec < l.floor_sec) {
        errs.push(`loop ${id}: wall_cap_sec ${l.wall_cap_sec} < floor_sec ${l.floor_sec}`);
      }
    }
  }
  return errs;
}

/** Splits a workflow shell script into quote-aware individual command segments so multi-line/compound blocks cannot mask undeclared checks. */
export function splitShellCommands(script: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;
  let escape = false;
  const flush = () => {
    const t = cur.replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
    cur = '';
  };

  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!;
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      if (script[i + 1] === '\n') {
        i++;
        cur += ' ';
        continue;
      }
      cur += ch;
      escape = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '#' && (cur.length === 0 || /\s$/.test(cur))) {
      while (i < script.length && script[i] !== '\n') i++;
      flush();
      continue;
    }
    if (ch === '\n' || ch === ';') {
      flush();
      continue;
    }
    if ((ch === '&' && script[i + 1] === '&') || (ch === '|' && script[i + 1] === '|')) {
      flush();
      i++;
      continue;
    }
    cur += ch;
  }
  flush();
  return out;
}

/** Extracts top-level job IDs and verification check commands from a GitHub Actions workflow YAML file. */
export function parseWorkflowJobsAndChecks(yml: string): { jobs: string[]; checks: WorkflowCheck[] } {
  const lines = yml.split(/\r?\n/);
  const jobsStart = lines.findIndex(l => /^jobs:\s*(?:#.*)?$/.test(l));
  if (jobsStart < 0) return { jobs: [], checks: [] };

  const jobs: string[] = [];
  const checks: WorkflowCheck[] = [];
  let currentJob: string | null = null;
  let inSteps = false;
  let stepName = '';

  for (let i = jobsStart + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (/^[A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(raw)) break;
    const jobMatch = /^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$/.exec(raw);
    if (jobMatch) {
      currentJob = jobMatch[1]!;
      jobs.push(currentJob);
      inSteps = false;
      stepName = '';
      continue;
    }
    if (!currentJob) continue;
    if (/^    steps:\s*(?:#.*)?$/.test(raw)) {
      inSteps = true;
      stepName = '';
      continue;
    }
    if (/^    [A-Za-z0-9_-]+:/.test(raw)) {
      inSteps = false;
      continue;
    }
    if (!inSteps) continue;

    if (/^      -\s+/.test(raw)) stepName = '';
    const nameMatch = /^\s*(?:-\s+)?name:\s*(.+?)\s*$/.exec(raw);
    if (nameMatch) {
      stepName = nameMatch[1]!.replace(/^['"]|['"]$/g, '');
      continue;
    }
    const runMatch = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(raw);
    if (!runMatch) continue;
    const baseIndent = runMatch[1]!.length + (raw.trimStart().startsWith('-') ? 2 : 0);
    const val = runMatch[2]!.trim();
    let script = '';
    if (val === '|' || val === '|-' || val === '>' || val === '>-') {
      const body: string[] = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const next = lines[j]!;
        if (next.trim() === '') {
          body.push('');
          continue;
        }
        const indent = next.length - next.trimStart().length;
        if (indent <= baseIndent) break;
        body.push(next.trim());
      }
      i = j - 1;
      script = body.join('\n');
    } else {
      script = val;
    }

    const step = stepName || `Run ${script.split('\n')[0]!.trim()}`;
    for (const seg of splitShellCommands(script)) {
      if (CHECK_CMD_RE.test(seg) && !SETUP_CMD_RE.test(seg)) {
        checks.push({ job: currentJob, name: stepName || seg.slice(0, 80), run: seg, step });
      }
    }
  }
  return { jobs, checks };
}

/** Returns every workflow job or check command that lacks an explicit entry in tools/feedback-budget.json. */
export function findUndeclaredWorkflowItems(yml: string, budget: FeedbackBudgetConfig): {
  undeclaredJobs: string[];
  undeclaredChecks: WorkflowCheck[];
} {
  const { jobs, checks } = parseWorkflowJobsAndChecks(yml);
  const undeclaredJobs = jobs.filter(j => !(j in budget.loops));
  const matchers = Object.values(budget.checks).map(c => c.command_match);
  const undeclaredChecks = checks.filter(c => !matchers.some(m => c.run.includes(m)));
  return { undeclaredJobs, undeclaredChecks };
}

/** Detects any budget cap increase from base to head, including raised defaults or loosened caps via deletion. */
export function findRaisedCaps(base: FeedbackBudgetConfig, head: FeedbackBudgetConfig): CapRaise[] {
  const raises: CapRaise[] = [];
  if (head.default_check_cap_sec > base.default_check_cap_sec) {
    raises.push({ scope: 'default', key: 'default_check_cap_sec', field: 'default_check_cap_sec', before: base.default_check_cap_sec, after: head.default_check_cap_sec });
  }
  if (head.default_loop_cap_sec > base.default_loop_cap_sec) {
    raises.push({ scope: 'default', key: 'default_loop_cap_sec', field: 'default_loop_cap_sec', before: base.default_loop_cap_sec, after: head.default_loop_cap_sec });
  }
  if (head.cache_usage_cap_pct > base.cache_usage_cap_pct) {
    raises.push({ scope: 'cache', key: 'cache_usage_cap_pct', field: 'cache_usage_cap_pct', before: base.cache_usage_cap_pct, after: head.cache_usage_cap_pct });
  }
  for (const [id, bc] of Object.entries(base.checks)) {
    const hc = head.checks[id];
    for (const os of ['linux', 'windows'] as const) {
      if (bc[os] === undefined) continue;
      const headEffective = hc?.[os] ?? head.default_check_cap_sec;
      if (headEffective > bc[os]!) {
        raises.push({ scope: 'check', key: id, field: os, before: bc[os]!, after: headEffective });
      }
    }
  }
  for (const [id, bl] of Object.entries(base.loops)) {
    const hl = lookupLoopBudget(id, head);
    if (hl.wall_cap_sec > bl.wall_cap_sec) {
      raises.push({ scope: 'loop', key: id, field: 'wall_cap_sec', before: bl.wall_cap_sec, after: hl.wall_cap_sec });
    }
    if (hl.boot_cap_sec > bl.boot_cap_sec) {
      raises.push({ scope: 'loop', key: id, field: 'boot_cap_sec', before: bl.boot_cap_sec, after: hl.boot_cap_sec });
    }
  }
  return raises;
}

/** Maps a GitHub Actions job display name to its canonical loop key in tools/feedback-budget.json. */
export function classifyJobLoop(jobName: string): string {
  if (/^linux \(1(?:\b|,|\))/.test(jobName)) return 'linux (1)';
  if (/^linux \(\d+,\s*checks\b/.test(jobName) || (/^linux \(5(?:\b|,|\))/.test(jobName) && !/,\s*tests\b|\b\d+\/\d+\b/.test(jobName))) return 'linux (5, checks)';
  if (jobName.startsWith('linux (')) return 'linux (2..4)';
  if (jobName === 'linux') return 'linux';
  if (/^windows \(1(?:\b|,|\))/.test(jobName)) return 'windows (1)';
  if (jobName.startsWith('windows (')) return 'windows (2..7)';
  if (jobName === 'windows') return 'windows';
  if (jobName === 'route-key-parity') return 'route-key-parity';
  if (jobName === 'bench-plan') return 'bench-plan';
  if (jobName.startsWith('bench-cases')) return 'bench-cases';
  if (jobName.startsWith('route-probe s')) return 'route-probe';
  if (jobName.startsWith('route-cuts s')) return 'route-cuts';
  if (jobName.startsWith('route-chain-guess ')) return 'route-chain-guess';
  const rc = /^route-chain ([a-z0-9-]+) s\d+/.exec(jobName);
  if (rc) return `route-chain:${rc[1]!}`;
  if (jobName.startsWith('pvp-practice')) return 'pvp-practice';
  if (jobName.startsWith('preparation-practice')) return 'preparation-practice';
  if (jobName.startsWith('native-practice')) return 'native-practice';
  if (jobName === 'measure') return 'measure';
  if (jobName === 'feedback-telemetry') return 'feedback-telemetry';
  return jobName;
}

function diffSec(start: string | null | undefined, end: string | null | undefined): number {
  if (!start || !end) return 0;
  const a = Date.parse(start), b = Date.parse(end);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 100) / 10);
}

/** Converts GitHub Actions run + jobs payloads into per-job queue/boot/compute/teardown/exec/wall telemetry rows. */
export function summarizeRunJobs(run: RawWorkflowRun, jobs: readonly RawWorkflowJob[]): JobTelemetry[] {
  const out: JobTelemetry[] = [];
  for (const job of jobs) {
    if (job.conclusion === 'skipped' || job.conclusion === 'cancelled' || job.status !== 'completed') continue;
    const queue = diffSec(run.created_at, job.started_at);
    const exec = diffSec(job.started_at, job.completed_at);
    const wall = diffSec(run.created_at, job.completed_at);
    let bootSteps = 0, computeSteps = 0, teardownSteps = 0;
    const steps: Record<string, number> = {};
    for (const step of job.steps ?? []) {
      if (step.conclusion === 'skipped') continue;
      const d = diffSec(step.started_at, step.completed_at);
      steps[step.name] = (steps[step.name] ?? 0) + d;
      if (BOOT_STEP_RE.test(step.name)) bootSteps += d;
      else if (TEARDOWN_STEP_RE.test(step.name)) teardownSteps += d;
      else computeSteps += d;
    }
    out.push({
      run_id: run.id,
      sha: run.head_sha,
      branch: run.head_branch,
      job_name: job.name,
      loop: classifyJobLoop(job.name),
      conclusion: job.conclusion ?? 'unknown',
      queue_sec: round1(queue),
      runner_boot_sec: round1(bootSteps),
      compute_sec: round1(computeSteps),
      teardown_sec: round1(teardownSteps),
      exec_sec: round1(exec),
      wall_sec: round1(wall),
      steps,
    });
  }
  return out;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function lookupLoopBudget(loop: string, budget: FeedbackBudgetConfig): LoopBudget {
  if (budget.loops[loop]) return budget.loops[loop]!;
  const colon = loop.indexOf(':');
  if (colon > 0 && budget.loops[loop.slice(0, colon)]) return budget.loops[loop.slice(0, colon)]!;
  return { wall_cap_sec: budget.default_loop_cap_sec, boot_cap_sec: Math.round(budget.default_loop_cap_sec * 0.4), floor_sec: 0 };
}

/**
 * The setup of a loop is that of its middle machine, because a slower setup of ours is slow on every machine. The wall time
 * is judged for each job, since the test parts differ, without the time that its own machine lost in the setup.
 */
export function evaluateLoopBudgets(
  rows: readonly JobTelemetry[],
  budget: FeedbackBudgetConfig,
  cacheUsage?: CacheUsage,
): BudgetBreach[] {
  const breaches: BudgetBreach[] = [];
  for (const [loop, jobs] of Map.groupBy(rows, r => r.loop)) {
    const cap = lookupLoopBudget(loop, budget);
    const boot = jobs.map(r => r.runner_boot_sec).sort((a, b) => a - b)[Math.floor((jobs.length - 1) / 2)]!;
    for (const row of jobs) {
      const wall = round1(row.exec_sec - Math.max(0, row.runner_boot_sec - boot));
      if (wall > cap.wall_cap_sec) breaches.push({ kind: 'loop_wall', target: `${row.job_name} [${loop}]`, key: `wall ${loop}`, actual: wall, cap: cap.wall_cap_sec, unit: 's' });
    }
    if (boot > cap.boot_cap_sec) breaches.push({ kind: 'loop_boot', target: `${loop}, the middle one of ${jobs.length}`, key: `boot ${loop}`, actual: boot, cap: cap.boot_cap_sec, unit: 's' });
  }
  if (cacheUsage) {
    const limit = cacheUsage.limitBytes ?? GITHUB_CACHE_LIMIT_BYTES;
    const pct = round1((cacheUsage.bytes / limit) * 100);
    if (pct > budget.cache_usage_cap_pct) {
      breaches.push({ kind: 'cache_quota', target: `actions-cache (${cacheUsage.count} entries)`, actual: pct, cap: budget.cache_usage_cap_pct, unit: '%' });
    }
  }
  return breaches;
}

export function checkCapOf(budget: FeedbackBudgetConfig, checkId: string, os: Os): { cap_sec: number; floor_sec: number } {
  const entry = budget.checks[checkId];
  return {
    cap_sec: entry?.[os] ?? budget.default_check_cap_sec,
    floor_sec: entry?.floor_sec ?? 0,
  };
}

export function evaluateCheckBudget(checkId: string, os: Os, elapsedSec: number, budget: FeedbackBudgetConfig): CheckBreach | null {
  const { cap_sec } = checkCapOf(budget, checkId, os);
  if (elapsedSec > cap_sec) return { check: checkId, os, elapsed_sec: round1(elapsedSec), cap_sec };
  return null;
}

/**
 * Per-check caps from a run's step times. The workflow runs its checks directly (not through --run-check), so each step
 * that holds declared check commands is compared with the sum of their caps for the OS of its job. A matrix job runs
 * the step once per instance; the fastest instance is judged, as --run-check keeps the faster of two runs: a slow check
 * is slow on every runner, one slow runner is not a slow check. A step with a command that matches no check, or that
 * every instance skipped, is not judged here (--declare-check covers declarations).
 */
export function evaluateStepCheckBudgets(rows: readonly JobTelemetry[], yml: string, budget: FeedbackBudgetConfig): BudgetBreach[] {
  const steps = new Map<string, { job: string; step: string; ids: (string | null)[] }>();
  for (const c of parseWorkflowJobsAndChecks(yml).checks) {
    const key = `${c.job}\n${c.step}`;
    const entry = steps.get(key) ?? { job: c.job, step: c.step, ids: [] };
    entry.ids.push(Object.keys(budget.checks).find(id => c.run.includes(budget.checks[id]!.command_match)) ?? null);
    steps.set(key, entry);
  }
  const breaches: BudgetBreach[] = [];
  for (const entry of steps.values()) {
    if (entry.ids.includes(null)) continue;
    // A matrix job's name is its workflow job id and its matrix values: "linux (5, checks)".
    const times = rows.filter(r => r.job_name.split(' (')[0] === entry.job).map(r => r.steps[entry.step]).filter((t): t is number => t !== undefined);
    if (!times.length) continue;
    const os: Os = entry.job === 'windows' ? 'windows' : 'linux';
    const fastest = Math.min(...times);
    const cap = entry.ids.reduce((sum, id) => sum + checkCapOf(budget, id!, os).cap_sec, 0);
    const key = `${entry.ids.join('+')} (${entry.job}: ${entry.step}`;
    if (fastest > cap) breaches.push({ kind: 'check', target: `${key}, fastest of ${times.length})`, key, actual: round1(fastest), cap, unit: 's' });
  }
  return breaches;
}

/**
 * Every breach the --audit-run path judges: loop wall and boot times, Actions cache use, and per-check step times.
 * A time over its cap is fatal only when the same loop or step is over its cap in the previous run too (previousRows),
 * as --run-check fails only when its rerun is over the cap too. One of the 33 machines of a run is often slow to start,
 * or waits minutes for a download, and no change of ours caused that. Alone the breach is `_unconfirmed`.
 */
export function evaluateAuditBreaches(
  rows: readonly JobTelemetry[],
  budget: FeedbackBudgetConfig,
  yml: string,
  cacheUsage?: CacheUsage,
  previousRows: readonly JobTelemetry[] = [],
): BudgetBreach[] {
  const timesOver = (of: readonly JobTelemetry[], usage?: CacheUsage) => [...evaluateLoopBudgets(of, budget, usage), ...evaluateStepCheckBudgets(of, yml, budget)];
  const previous = new Set(timesOver(previousRows).map(b => b.key));
  return timesOver(rows, cacheUsage).map(b => (b.kind === 'cache_quota' || previous.has(b.key) ? b : { ...b, kind: `${b.kind as TimeBreach}_unconfirmed` as const }));
}

/** The completed push run of ci.yml on the same branch just before this run, whose times confirm a breach. */
export function pickPreviousRun(run: RawWorkflowRun, candidates: readonly RawWorkflowRun[]): RawWorkflowRun | undefined {
  return candidates
    .filter(r => r.id !== run.id && r.status === 'completed' && r.conclusion !== 'cancelled' && Date.parse(r.created_at) < Date.parse(run.created_at))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
}

/** The job rows of the newest earlier run that ran the gates: a push run that the reuse job of ci.yml skipped has no check times. */
export function previousGateRows(run: RawWorkflowRun, candidates: readonly RawWorkflowRun[], jobsOf: (r: RawWorkflowRun) => readonly RawWorkflowJob[]): JobTelemetry[] {
  for (let r = pickPreviousRun(run, candidates); r; r = pickPreviousRun(r, candidates)) {
    const rows = summarizeRunJobs(r, jobsOf(r));
    if (rows.some(row => row.loop.startsWith('linux'))) return rows;
  }
  return [];
}

/** Confirms a transient check breach by running the check once more alone; returns null if the rerun fits inside cap. */
export function confirmCheckBreach(
  breach: CheckBreach,
  rerun: () => { exitCode: number; elapsedSec: number },
): CheckBreach | null {
  const second = rerun();
  if (second.exitCode !== 0) return breach;
  const best = Math.min(breach.elapsed_sec, round1(second.elapsedSec));
  return best > breach.cap_sec ? { ...breach, elapsed_sec: best } : null;
}

function p95(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[Math.max(0, idx)]!;
}

/** Lowers loop and check caps from measured samples when >= minRuns runs exist; caps never go up. */
export function ratchetBudget(
  current: FeedbackBudgetConfig,
  jobSamples: readonly JobTelemetry[],
  checkSamples: readonly CheckTelemetry[] = [],
  minRuns = DEFAULT_MIN_RATCHET_RUNS,
  margin = DEFAULT_RATCHET_MARGIN,
): FeedbackBudgetConfig {
  const next: FeedbackBudgetConfig = JSON.parse(JSON.stringify(current));

  const byLoop = new Map<string, JobTelemetry[]>();
  for (const s of jobSamples) {
    if (s.conclusion !== 'success') continue;
    const list = byLoop.get(s.loop) ?? [];
    list.push(s);
    byLoop.set(s.loop, list);
  }
  for (const [loop, list] of byLoop) {
    const cur = next.loops[loop];
    if (!cur) continue;
    const distinctRuns = new Set(list.map(x => x.run_id)).size;
    if (distinctRuns < minRuns) continue;
    const wallTarget = Math.max(Math.ceil(cur.floor_sec), Math.ceil(p95(list.map(x => x.exec_sec ?? x.wall_sec)) * margin));
    const bootTarget = Math.max(1, Math.ceil(p95(list.map(x => x.runner_boot_sec)) * margin));
    cur.wall_cap_sec = Math.min(cur.wall_cap_sec, wallTarget);
    cur.boot_cap_sec = Math.min(cur.boot_cap_sec, bootTarget);
  }

  const byCheckOs = new Map<string, CheckTelemetry[]>();
  for (const c of checkSamples) {
    if (!c.ok) continue;
    const key = `${c.check}\0${c.os}`;
    const list = byCheckOs.get(key) ?? [];
    list.push(c);
    byCheckOs.set(key, list);
  }
  for (const [key, list] of byCheckOs) {
    if (list.length < minRuns) continue;
    const [checkId, os] = key.split('\0') as [string, Os];
    const cur = next.checks[checkId];
    if (!cur || cur[os] === undefined) continue;
    const target = Math.max(Math.ceil(cur.floor_sec), Math.ceil(p95(list.map(x => x.elapsed_sec)) * margin));
    cur[os] = Math.min(cur[os]!, target);
  }

  return next;
}

export function formatTelemetrySummaryMarkdown(
  sha: string,
  rows: readonly JobTelemetry[],
  breaches: readonly BudgetBreach[],
  budget: FeedbackBudgetConfig,
  cacheUsage?: CacheUsage,
): string {
  const lines: string[] = [
    `### CI Feedback-Loop Telemetry (\`${sha.slice(0, 10)}\`)`,
    '',
    '| Job | Loop | Exec (s) | Cap (s) | Queue (s) | Boot (s) | Compute (s) | Floor (s) | Status |',
    '|---|---|---:|---:|---:|---:|---:|---:|---|',
  ];
  for (const r of [...rows].sort((a, b) => b.exec_sec - a.exec_sec)) {
    const cap = lookupLoopBudget(r.loop, budget);
    const over = r.exec_sec > cap.wall_cap_sec || r.runner_boot_sec > cap.boot_cap_sec;
    lines.push(`| ${r.job_name} | \`${r.loop}\` | ${r.exec_sec.toFixed(1)} | ${cap.wall_cap_sec} | ${r.queue_sec.toFixed(1)} | ${r.runner_boot_sec.toFixed(1)} | ${r.compute_sec.toFixed(1)} | ${cap.floor_sec.toFixed(1)} | ${over ? 'over cap' : r.conclusion} |`);
  }
  if (cacheUsage) {
    const limit = cacheUsage.limitBytes ?? GITHUB_CACHE_LIMIT_BYTES;
    const pct = (cacheUsage.bytes / limit) * 100;
    const gib = cacheUsage.bytes / (1024 ** 3);
    lines.push('', `**Actions Cache Usage**: ${gib.toFixed(2)} GiB / ${(limit / (1024 ** 3)).toFixed(1)} GiB (${pct.toFixed(1)}%, cap ${budget.cache_usage_cap_pct}%, ${cacheUsage.count} active caches)`);
  }
  if (breaches.length) {
    lines.push('', '**Budget Breaches:**');
    for (const b of breaches) lines.push(`- \`${b.kind}\` ${b.target}: actual ${b.actual}${b.unit} > cap ${b.cap}${b.unit}`);
  } else {
    lines.push('', 'All jobs and cache usage are inside budget.');
  }
  return lines.join('\n') + '\n';
}

function ghJson<T>(path: string): T {
  const r = spawnSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error(`gh api ${path}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  return JSON.parse(r.stdout) as T;
}

export function splitAuditBreaches(
  breaches: readonly BudgetBreach[],
  warnCache: boolean,
): { fatal: BudgetBreach[]; warnings: BudgetBreach[] } {
  const warning = (b: BudgetBreach) => b.kind.endsWith('_unconfirmed') || (warnCache && b.kind === 'cache_quota');
  return { fatal: breaches.filter(b => !warning(b)), warnings: breaches.filter(warning) };
}

function repoSlug(override?: string): string {
  if (override?.trim()) return override.trim();
  if (process.env.GITHUB_REPOSITORY?.trim()) return process.env.GITHUB_REPOSITORY.trim();
  const r = spawnSync('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`gh repo view failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

function gitRun(args: string[]): { ok: boolean; stdout: string; stderr: string } {
  const r = spawnSync('git', args, { encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0, stdout: r.stdout.trim(), stderr: r.stderr.trim() };
}

function gitText(args: string[]): string | null {
  const r = gitRun(args);
  return r.ok ? r.stdout : null;
}

/** Loads tools/feedback-budget.json from a verified git ref; throws on invalid/missing ref and returns null only if the file did not exist at that valid commit. */
export function loadBaseBudgetFromGit(
  ref: string,
  runGit: (args: string[]) => { ok: boolean; stdout: string; stderr: string } = gitRun,
): FeedbackBudgetConfig | null {
  const verified = runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!verified.ok) {
    throw new Error(`invalid or unavailable git ref "${ref}" for ratchet check`);
  }
  const hasFile = runGit(['cat-file', '-e', `${ref}:tools/feedback-budget.json`]);
  if (!hasFile.ok) return null;
  const shown = runGit(['show', `${ref}:tools/feedback-budget.json`]);
  if (!shown.ok) throw new Error(`failed to read tools/feedback-budget.json at ${ref}: ${shown.stderr}`);
  return JSON.parse(shown.stdout) as FeedbackBudgetConfig;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log([
      'Usage:',
      '  bun tools/feedback-budget.ts --declare-check [--workflow <path>] [--budget <path>] [--base <git-ref> | --base-budget <path>]',
      '  bun tools/feedback-budget.ts --check-ratchet (--base <git-ref> | --base-budget <path>) [--budget <path>]',
      '  bun tools/feedback-budget.ts --run-check <id> [--os linux|windows] [--strict] [--out <jsonl>] -- <cmd...>',
      '  bun tools/feedback-budget.ts --audit-run <run-id> [--repo <owner/repo>] [--budget <path>] [--workflow <ci.yml>] [--summary <md>] [--json <out>] [--warn-cache | --no-cache-check]',
      '  bun tools/feedback-budget.ts --telemetry-snapshot [--repo <owner/repo>] [--limit <n>] [--out <json>]',
      '  bun tools/feedback-budget.ts --ratchet <telemetry.json...> [--write] [--budget <path>]',
    ].join('\n'));
    process.exit(0);
  }

  const flagVal = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const budgetPath = resolve(flagVal('--budget') ?? DEFAULT_BUDGET_PATH);
  const budget = readFeedbackBudget(budgetPath);
  const schemaErrs = validateBudgetConfig(budget);
  if (schemaErrs.length) {
    console.error('feedback-budget: invalid config:\n' + schemaErrs.map(e => `  - ${e}`).join('\n'));
    process.exit(1);
  }

  if (argv.includes('--declare-check') || argv.includes('--check-ratchet')) {
    const checkRatchetOnly = argv.includes('--check-ratchet') && !argv.includes('--declare-check');
    const baseRef = flagVal('--base');
    const baseBudgetPath = flagVal('--base-budget');
    if (argv.includes('--check-ratchet') && !baseRef && !baseBudgetPath) {
      console.error('feedback-budget: --check-ratchet requires --base <git-ref> or --base-budget <path>');
      process.exit(2);
    }
    const wfPath = resolve(flagVal('--workflow') ?? DEFAULT_WORKFLOW_PATH);
    const yml = checkRatchetOnly ? '' : readFileSync(wfPath, 'utf8');
    const { undeclaredJobs, undeclaredChecks } = checkRatchetOnly
      ? { undeclaredJobs: [], undeclaredChecks: [] }
      : findUndeclaredWorkflowItems(yml, budget);
    let raises: CapRaise[] = [];
    if (baseBudgetPath) {
      raises = findRaisedCaps(readFeedbackBudget(resolve(baseBudgetPath)), budget);
    } else if (baseRef) {
      try {
        const baseBudget = loadBaseBudgetFromGit(baseRef);
        if (baseBudget) raises = findRaisedCaps(baseBudget, budget);
      } catch (e) {
        console.error(`feedback-budget: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(2);
      }
    }
    if (!undeclaredJobs.length && !undeclaredChecks.length && !raises.length) {
      if (checkRatchetOnly) {
        console.log('feedback-budget: check-ratchet ok (0 cap raises)');
      } else {
        const parsed = parseWorkflowJobsAndChecks(yml);
        console.log(`feedback-budget: declare-check ok (${parsed.jobs.length} jobs, ${parsed.checks.length} checks covered, 0 cap raises)`);
      }
      process.exit(0);
    }
    for (const j of undeclaredJobs) console.error(`feedback-budget: undeclared CI job "${j}" (add to tools/feedback-budget.json loops)`);
    for (const c of undeclaredChecks) console.error(`feedback-budget: undeclared CI check in job "${c.job}": ${c.name} (${c.run})`);
    for (const r of raises) console.error(`feedback-budget: cap raised (${r.scope} ${r.key}.${r.field}: ${r.before} -> ${r.after}); caps only go down`);
    process.exit(1);
  }

  const runCheckId = flagVal('--run-check');
  if (runCheckId) {
    const sep = argv.indexOf('--');
    const cmd = sep >= 0 ? argv.slice(sep + 1) : [];
    if (!cmd.length) {
      console.error('feedback-budget: --run-check requires -- <cmd...>');
      process.exit(2);
    }
    const os: Os = (flagVal('--os') as Os | undefined) ?? (process.platform === 'win32' ? 'windows' : 'linux');
    const entry = budget.checks[runCheckId];
    if (!entry) {
      console.error(`feedback-budget: unknown check id "${runCheckId}": declare it in tools/feedback-budget.json`);
      process.exit(2);
    }
    if (entry[os] === undefined) {
      console.error(`feedback-budget: check "${runCheckId}" has no ${os} cap in tools/feedback-budget.json`);
      process.exit(2);
    }
    const strict = argv.includes('--strict');
    const outPath = flagVal('--out');
    const cap_sec = entry[os]!;
    const floor_sec = entry.floor_sec;

    const execOnce = () => {
      const t0 = performance.now();
      const res = spawnSync(cmd[0]!, cmd.slice(1), { stdio: 'inherit', windowsHide: true });
      return { exitCode: res.status ?? 1, elapsedSec: (performance.now() - t0) / 1000 };
    };

    const first = execOnce();
    let finalSec = round1(first.elapsedSec);
    let breach = first.exitCode === 0 ? evaluateCheckBudget(runCheckId, os, first.elapsedSec, budget) : null;
    if (breach && !strict) {
      console.error(`feedback-budget: ${runCheckId} took ${breach.elapsed_sec}s > cap ${breach.cap_sec}s; rerunning once to confirm`);
      let rerunSec: number | null = null;
      breach = confirmCheckBreach(breach, () => {
        const second = execOnce();
        if (second.exitCode === 0) rerunSec = round1(second.elapsedSec);
        return second;
      });
      if (breach) finalSec = breach.elapsed_sec;
      else if (rerunSec !== null) finalSec = Math.min(finalSec, rerunSec);
    }

    const row: CheckTelemetry = {
      sha: gitText(['rev-parse', 'HEAD']) ?? 'unknown',
      branch: gitText(['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'unknown',
      os,
      check: runCheckId,
      elapsed_sec: finalSec,
      cap_sec,
      floor_sec,
      ok: first.exitCode === 0 && breach === null,
    };
    if (outPath) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true });
      appendFileSync(resolve(outPath), JSON.stringify(row) + '\n');
    }
    if (first.exitCode !== 0) process.exit(first.exitCode);
    if (breach) {
      console.error(`feedback-budget: BREACH ${breach.check} (${breach.os}): ${breach.elapsed_sec}s > cap ${breach.cap_sec}s (floor ${floor_sec}s)`);
      process.exit(1);
    }
    console.log(`feedback-budget: ok ${runCheckId} (${os}) ${finalSec}s <= cap ${cap_sec}s`);
    process.exit(0);
  }

  const auditRunId = flagVal('--audit-run');
  if (auditRunId) {
    const slug = repoSlug(flagVal('--repo'));
    const run = ghJson<RawWorkflowRun>(`repos/${slug}/actions/runs/${auditRunId}`);
    const jobsPayload = ghJson<{ jobs: RawWorkflowJob[] }>(`repos/${slug}/actions/runs/${auditRunId}/jobs?per_page=100`);
    const rows = summarizeRunJobs(run, jobsPayload.jobs);
    let cacheUsage: CacheUsage | undefined;
    if (!argv.includes('--no-cache-check')) {
      const cu = ghJson<{ active_caches_size_in_bytes: number; active_caches_count: number }>(`repos/${slug}/actions/cache/usage`);
      cacheUsage = { bytes: cu.active_caches_size_in_bytes, count: cu.active_caches_count };
    }
    const yml = readFileSync(resolve(flagVal('--workflow') ?? '.github/workflows/ci.yml'), 'utf8');
    let previousRows: JobTelemetry[] = [];
    if (evaluateAuditBreaches(rows, budget, yml).length) {
      const branch = encodeURIComponent(run.head_branch);
      const recent = ghJson<{ workflow_runs: RawWorkflowRun[] }>(`repos/${slug}/actions/workflows/ci.yml/runs?branch=${branch}&event=${run.event}&per_page=50`).workflow_runs;
      previousRows = previousGateRows(run, recent, r => ghJson<{ jobs: RawWorkflowJob[] }>(`repos/${slug}/actions/runs/${r.id}/jobs?per_page=100`).jobs);
    }
    const breaches = evaluateAuditBreaches(rows, budget, yml, cacheUsage, previousRows);
    const { fatal, warnings } = splitAuditBreaches(breaches, argv.includes('--warn-cache'));
    const md = formatTelemetrySummaryMarkdown(run.head_sha, rows, breaches, budget, cacheUsage);
    const summaryPath = flagVal('--summary') ?? process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) appendFileSync(summaryPath, md);
    const jsonOut = flagVal('--json');
    if (jsonOut) {
      mkdirSync(dirname(resolve(jsonOut)), { recursive: true });
      writeFileSync(resolve(jsonOut), JSON.stringify({ run_id: run.id, sha: run.head_sha, branch: run.head_branch, rows, cacheUsage, breaches, fatal, warnings }, null, 2) + '\n');
    }
    console.log(md);
    process.exit(fatal.length ? 1 : 0);
  }

  if (argv.includes('--telemetry-snapshot')) {
    const limit = Math.max(1, Math.min(100, Number(flagVal('--limit') ?? '30')));
    const slug = repoSlug(flagVal('--repo'));
    const runs = ghJson<{ workflow_runs: RawWorkflowRun[] }>(`repos/${slug}/actions/workflows/ci.yml/runs?per_page=${limit}`).workflow_runs
      .filter(r => r.status === 'completed' && r.conclusion !== 'cancelled');
    const allRows: JobTelemetry[] = [];
    for (const run of runs) {
      const jp = ghJson<{ jobs: RawWorkflowJob[] }>(`repos/${slug}/actions/runs/${run.id}/jobs?per_page=100`);
      allRows.push(...summarizeRunJobs(run, jp.jobs));
    }
    const cu = ghJson<{ active_caches_size_in_bytes: number; active_caches_count: number }>(`repos/${slug}/actions/cache/usage`);
    const snapshot = {
      captured_at: new Date().toISOString(),
      runs: runs.length,
      cache_usage: { bytes: cu.active_caches_size_in_bytes, count: cu.active_caches_count, pct: round1((cu.active_caches_size_in_bytes / GITHUB_CACHE_LIMIT_BYTES) * 100) },
      jobs: allRows,
    };
    const out = flagVal('--out');
    if (out) {
      mkdirSync(dirname(resolve(out)), { recursive: true });
      writeFileSync(resolve(out), JSON.stringify(snapshot, null, 2) + '\n');
      console.log(`feedback-budget: wrote ${allRows.length} job rows across ${runs.length} runs to ${out}`);
    } else {
      console.log(JSON.stringify(snapshot, null, 2));
    }
    process.exit(0);
  }

  if (argv.includes('--ratchet')) {
    const rIdx = argv.indexOf('--ratchet');
    const files: string[] = [];
    for (let i = rIdx + 1; i < argv.length; i++) {
      const a = argv[i]!;
      if (a.startsWith('--')) break;
      files.push(a);
    }
    if (files.length < DEFAULT_MIN_RATCHET_RUNS) {
      console.error(`feedback-budget: --ratchet requires at least ${DEFAULT_MIN_RATCHET_RUNS} telemetry JSON files`);
      process.exit(2);
    }
    const jobSamples: JobTelemetry[] = [];
    const checkSamples: CheckTelemetry[] = [];
    for (const f of files) {
      const parsed = JSON.parse(readFileSync(resolve(f), 'utf8')) as { rows?: JobTelemetry[]; jobs?: JobTelemetry[]; checks?: CheckTelemetry[] };
      if (Array.isArray(parsed.rows)) jobSamples.push(...parsed.rows);
      if (Array.isArray(parsed.jobs)) jobSamples.push(...parsed.jobs);
      if (Array.isArray(parsed.checks)) checkSamples.push(...parsed.checks);
    }
    const next = ratchetBudget(budget, jobSamples, checkSamples);
    if (argv.includes('--write')) {
      writeFileSync(budgetPath, JSON.stringify(next, null, 2) + '\n');
      console.log(`feedback-budget: ratcheted caps written to ${budgetPath}`);
    } else {
      console.log(JSON.stringify(next, null, 2));
    }
    process.exit(0);
  }

  console.error('feedback-budget: specify --declare-check, --run-check, --audit-run, --telemetry-snapshot, or --ratchet');
  process.exit(2);
}
