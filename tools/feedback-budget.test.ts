// Tests for tools/feedback-budget.ts covering budget declaration checks, ratchet-only cap guards, synthetic breaches, and CI telemetry formatting.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  classifyJobLoop,
  confirmCheckBreach,
  evaluateCheckBudget,
  evaluateLoopBudgets,
  findRaisedCaps,
  findUndeclaredWorkflowItems,
  formatTelemetrySummaryMarkdown,
  GITHUB_CACHE_LIMIT_BYTES,
  parseWorkflowJobsAndChecks,
  ratchetBudget,
  readFeedbackBudget,
  summarizeRunJobs,
  validateBudgetConfig,
  type FeedbackBudgetConfig,
  type JobTelemetry,
  type RawWorkflowJob,
  type RawWorkflowRun,
} from './feedback-budget';

const root = resolve(import.meta.dir, '..');
const budgetPath = join(import.meta.dir, 'feedback-budget.json');
const ciYmlPath = join(root, '.github', 'workflows', 'ci.yml');

describe('feedback-budget config and workflow declaration coverage', () => {
  test('checked-in tools/feedback-budget.json is valid and covers every job and check in .github/workflows/ci.yml', () => {
    const budget = readFeedbackBudget(budgetPath);
    expect(validateBudgetConfig(budget)).toEqual([]);

    const yml = readFileSync(ciYmlPath, 'utf8');
    const parsed = parseWorkflowJobsAndChecks(yml);
    expect(parsed.jobs.length).toBeGreaterThanOrEqual(8);
    expect(parsed.checks.length).toBeGreaterThanOrEqual(10);

    const missing = findUndeclaredWorkflowItems(yml, budget);
    expect(missing.undeclaredJobs).toEqual([]);
    expect(missing.undeclaredChecks).toEqual([]);
  });

  test('adversarial: adding an undeclared job or check to ci.yml fails --declare-check with exit 1', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-declare-'));
    try {
      const baseYml = readFileSync(ciYmlPath, 'utf8');
      const withUndeclared = `${baseYml}\n  unbudgeted-job:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Run new check\n        run: bun tools/new-unbudgeted-check.ts\n`;
      const wf = join(dir, 'ci.yml');
      writeFileSync(wf, withUndeclared);

      const missing = findUndeclaredWorkflowItems(withUndeclared, readFeedbackBudget(budgetPath));
      expect(missing.undeclaredJobs).toEqual(['unbudgeted-job']);
      expect(missing.undeclaredChecks.map(c => c.run)).toEqual(['bun tools/new-unbudgeted-check.ts']);

      const cli = spawnSync('bun', [join(import.meta.dir, 'feedback-budget.ts'), '--declare-check', '--workflow', wf, '--budget', budgetPath], {
        encoding: 'utf8',
        windowsHide: true,
      });
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain('undeclared CI job "unbudgeted-job"');
      expect(cli.stderr).toContain('bun tools/new-unbudgeted-check.ts');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('adversarial: findRaisedCaps and CLI --check-ratchet catch any check, loop wall, loop boot, or cache cap increase', () => {
    const base = readFeedbackBudget(budgetPath);
    const head: FeedbackBudgetConfig = JSON.parse(JSON.stringify(base));
    head.checks['typecheck']!.linux = (base.checks['typecheck']!.linux ?? 60) + 5;
    head.loops['linux (1)']!.wall_cap_sec += 10;
    head.loops['windows (2..7)']!.boot_cap_sec += 5;
    head.cache_usage_cap_pct += 5;

    const raises = findRaisedCaps(base, head);
    expect(raises.map(r => `${r.scope}:${r.key}.${r.field}`)).toEqual([
      'cache:cache_usage_cap_pct.cache_usage_cap_pct',
      'check:typecheck.linux',
      'loop:linux (1).wall_cap_sec',
      'loop:windows (2..7).boot_cap_sec',
    ]);

    const dir = mkdtempSync(join(tmpdir(), 'fb-ratchet-'));
    try {
      const raisedPath = join(dir, 'raised.json');
      writeFileSync(raisedPath, JSON.stringify(head));
      const cli = spawnSync(
        'bun',
        [join(import.meta.dir, 'feedback-budget.ts'), '--check-ratchet', '--budget', raisedPath, '--base-budget', budgetPath],
        { encoding: 'utf8', windowsHide: true },
      );
      expect(cli.status).toBe(1);
      expect(cli.stderr).toContain('cap raised (check typecheck.linux');
      expect(cli.stderr).toContain('cap raised (loop linux (1).wall_cap_sec');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('validateBudgetConfig rejects cap < floor_sec, non-positive caps, and invalid cache cap', () => {
    const bad: FeedbackBudgetConfig = JSON.parse(JSON.stringify(readFeedbackBudget(budgetPath)));
    bad.checks['check-pin']!.linux = 0.001;
    bad.loops['linux (1)']!.wall_cap_sec = 5;
    bad.cache_usage_cap_pct = 120;
    const errs = validateBudgetConfig(bad);
    expect(errs.some(e => e.includes('check-pin.linux'))).toBe(true);
    expect(errs.some(e => e.includes('linux (1)'))).toBe(true);
    expect(errs.some(e => e.includes('cache_usage_cap_pct'))).toBe(true);
  });
});

describe('feedback-budget runtime breach enforcement and telemetry', () => {
  test('adversarial: --run-check --strict fails with exit 1 on synthetic check breach and records JSONL telemetry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-run-'));
    try {
      const cfg: FeedbackBudgetConfig = JSON.parse(JSON.stringify(readFeedbackBudget(budgetPath)));
      cfg.checks['synthetic-slow'] = { command_match: 'synthetic-slow', linux: 0.05, windows: 0.05, floor_sec: 0.01 };
      const cfgPath = join(dir, 'budget.json');
      const outPath = join(dir, 'checks.jsonl');
      writeFileSync(cfgPath, JSON.stringify(cfg));

      const res = spawnSync(
        'bun',
        [
          join(import.meta.dir, 'feedback-budget.ts'),
          '--run-check', 'synthetic-slow',
          '--budget', cfgPath,
          '--strict',
          '--out', outPath,
          '--',
          'bun', '-e', 'Bun.sleepSync(120)',
        ],
        { encoding: 'utf8', windowsHide: true },
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('BREACH synthetic-slow');
      expect(res.stderr).toContain('> cap 0.05s');

      const row = JSON.parse(readFileSync(outPath, 'utf8').trim());
      expect(row.check).toBe('synthetic-slow');
      expect(row.ok).toBe(false);
      expect(row.elapsed_sec).toBeGreaterThan(0.05);
      expect(row.cap_sec).toBe(0.05);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('confirmCheckBreach clears transient jitter and keeps confirmed slow checks', () => {
    const budget = readFeedbackBudget(budgetPath);
    const breach = evaluateCheckBudget('check-pin', 'linux', 2.6, budget)!;
    expect(breach).not.toBeNull();
    expect(confirmCheckBreach(breach, () => ({ exitCode: 0, elapsedSec: 0.4 }))).toBeNull();
    expect(confirmCheckBreach(breach, () => ({ exitCode: 0, elapsedSec: 2.3 }))).toEqual({
      check: 'check-pin',
      os: 'linux',
      elapsed_sec: 2.3,
      cap_sec: 2,
    });
    expect(confirmCheckBreach(breach, () => ({ exitCode: 1, elapsedSec: 0.1 }))).toEqual(breach);
  });

  test('summarizeRunJobs, classifyJobLoop, evaluateLoopBudgets, and summary markdown detect wall, boot, and cache breaches', () => {
    const budget = readFeedbackBudget(budgetPath);
    expect(classifyJobLoop('linux (1)')).toBe('linux (1)');
    expect(classifyJobLoop('linux (3, 2/3)')).toBe('linux (2..4)');
    expect(classifyJobLoop('windows (1, --checks --skip typecheck)')).toBe('windows (1)');
    expect(classifyJobLoop('windows (5, --no-checks --part 4/6)')).toBe('windows (2..7)');
    expect(classifyJobLoop('route-chain ironman-board-order s7')).toBe('route-chain:ironman-board-order');
    expect(classifyJobLoop('bench-cases p1-s7')).toBe('bench-cases');

    const run: RawWorkflowRun = {
      id: 999,
      head_sha: 'abcdef1234567890',
      head_branch: 'test-branch',
      event: 'pull_request',
      created_at: '2026-01-01T00:00:00Z',
      status: 'completed',
      conclusion: 'success',
    };
    const jobs: RawWorkflowJob[] = [
      {
        name: 'linux (1)',
        status: 'completed',
        conclusion: 'success',
        started_at: '2026-01-01T00:00:10Z',
        completed_at: '2026-01-01T00:02:15Z',
        steps: [
          { name: 'Run actions/checkout@v4', conclusion: 'success', started_at: '2026-01-01T00:00:10Z', completed_at: '2026-01-01T00:00:40Z' },
          { name: 'Typecheck', conclusion: 'success', started_at: '2026-01-01T00:00:40Z', completed_at: '2026-01-01T00:02:10Z' },
          { name: 'Complete job', conclusion: 'success', started_at: '2026-01-01T00:02:10Z', completed_at: '2026-01-01T00:02:15Z' },
        ],
      },
    ];
    const rows = summarizeRunJobs(run, jobs);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.queue_sec).toBe(10);
    expect(rows[0]!.runner_boot_sec).toBe(40);
    expect(rows[0]!.compute_sec).toBe(90);
    expect(rows[0]!.wall_sec).toBe(135);

    const breaches = evaluateLoopBudgets(rows, budget, { bytes: Math.round(GITHUB_CACHE_LIMIT_BYTES * 0.92), count: 7000 });
    expect(breaches.map(b => b.kind)).toEqual(['loop_wall', 'loop_boot', 'cache_quota']);

    const md = formatTelemetrySummaryMarkdown(run.head_sha, rows, breaches, budget, { bytes: Math.round(GITHUB_CACHE_LIMIT_BYTES * 0.92), count: 7000 });
    expect(md).toContain('BREACH');
    expect(md).toContain('92.0%');
  });

  test('ratchetBudget lowers caps from >= 3 runs, respects floor_sec, and never raises a cap', () => {
    const budget = readFeedbackBudget(budgetPath);
    const makeJob = (runId: number, wall: number, boot: number): JobTelemetry => ({
      run_id: runId,
      sha: 'aaa',
      branch: 'master',
      job_name: 'linux (1)',
      loop: 'linux (1)',
      conclusion: 'success',
      queue_sec: 2,
      runner_boot_sec: boot,
      compute_sec: wall - boot,
      teardown_sec: 0,
      wall_sec: wall,
      steps: {},
    });

    // Fewer than 3 runs: unchanged
    const tooFew = ratchetBudget(budget, [makeJob(1, 30, 10), makeJob(2, 32, 11)]);
    expect(tooFew.loops['linux (1)']!.wall_cap_sec).toBe(budget.loops['linux (1)']!.wall_cap_sec);

    // 3 fast runs: cap lowers to ceil(p95 * 1.35)
    const lowered = ratchetBudget(budget, [makeJob(1, 30, 10), makeJob(2, 32, 11), makeJob(3, 40, 12)]);
    expect(lowered.loops['linux (1)']!.wall_cap_sec).toBe(Math.ceil(40 * 1.35));
    expect(lowered.loops['linux (1)']!.boot_cap_sec).toBe(Math.ceil(12 * 1.35));

    // 3 slow runs above existing cap: never raises
    const slow = ratchetBudget(budget, [makeJob(1, 200, 80), makeJob(2, 210, 85), makeJob(3, 220, 90)]);
    expect(slow.loops['linux (1)']!.wall_cap_sec).toBe(budget.loops['linux (1)']!.wall_cap_sec);
    expect(slow.loops['linux (1)']!.boot_cap_sec).toBe(budget.loops['linux (1)']!.boot_cap_sec);
  });
});
