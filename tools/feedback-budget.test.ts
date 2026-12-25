// Tests for tools/feedback-budget.ts covering budget declaration checks, ratchet-only cap guards, synthetic breaches, and CI telemetry formatting.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  classifyJobLoop,
  confirmCheckBreach,
  evaluateAuditBreaches,
  evaluateCheckBudget,
  evaluateLoopBudgets,
  evaluateStepCheckBudgets,
  pickPreviousRun,
  previousGateRows,
  findRaisedCaps,
  findUndeclaredWorkflowItems,
  formatTelemetrySummaryMarkdown,
  GITHUB_CACHE_LIMIT_BYTES,
  loadBaseBudgetFromGit,
  parseWorkflowJobsAndChecks,
  ratchetBudget,
  readFeedbackBudget,
  splitAuditBreaches,
  splitShellCommands,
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

  test('adversarial: multi-line run blocks, setup siblings, && compounds, and node scripts cannot mask undeclared checks', () => {
    const budget = readFeedbackBudget(budgetPath);
    const maskedYml = [
      'jobs:',
      '  linux:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Mixed multi-line step',
      '        run: |',
      '          bun tools/cache-stamp.ts .practice/cache --save .practice/cache-stamp.txt',
      '          bun run check-pin',
      '          bun tools/sneaky-undeclared-check.ts',
      '          node tools/sneaky-node-check.mjs',
      '      - name: Compound single-line step',
      '        run: bun run check-pin && bun tools/sneaky-compound.ts',
    ].join('\n');
    expect(splitShellCommands("bun run bench 'a && b' && bun tools/x.ts")).toEqual([
      "bun run bench 'a && b'",
      'bun tools/x.ts',
    ]);
    const missing = findUndeclaredWorkflowItems(maskedYml, budget);
    expect(missing.undeclaredJobs).toEqual([]);
    expect(missing.undeclaredChecks.map(c => c.run)).toEqual([
      'bun tools/sneaky-undeclared-check.ts',
      'node tools/sneaky-node-check.mjs',
      'bun tools/sneaky-compound.ts',
    ]);
  });

  test('adversarial: findRaisedCaps catches raised caps, raised defaults, and loosened caps via deletion', () => {
    const base = readFeedbackBudget(budgetPath);
    const head: FeedbackBudgetConfig = JSON.parse(JSON.stringify(base));
    head.default_check_cap_sec += 5;
    head.default_loop_cap_sec += 10;
    head.checks['typecheck']!.linux = (base.checks['typecheck']!.linux ?? 60) + 5;
    delete head.checks['check-pin']!.linux; // loosens 2s -> default_check_cap_sec (15s)
    delete head.loops['route-chain:ironman-plan-stages']; // loosens 1100s -> route-chain (1600s)
    head.loops['linux (1)']!.wall_cap_sec += 10;
    head.loops['windows (2..7)']!.boot_cap_sec += 5;
    head.cache_usage_cap_pct += 5;

    const raises = findRaisedCaps(base, head);
    const keys = raises.map(r => `${r.scope}:${r.key}.${r.field}`);
    expect(keys).toContain('default:default_check_cap_sec.default_check_cap_sec');
    expect(keys).toContain('default:default_loop_cap_sec.default_loop_cap_sec');
    expect(keys).toContain('cache:cache_usage_cap_pct.cache_usage_cap_pct');
    expect(keys).toContain('check:check-pin.linux');
    expect(keys).toContain('check:typecheck.linux');
    expect(keys).toContain('loop:route-chain:ironman-plan-stages.wall_cap_sec');
    expect(keys).toContain('loop:linux (1).wall_cap_sec');
    expect(keys).toContain('loop:windows (2..7).boot_cap_sec');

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
      expect(cli.stderr).toContain('cap raised (check check-pin.linux');
      expect(cli.stderr).toContain('cap raised (default default_check_cap_sec.default_check_cap_sec');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('adversarial: --check-ratchet fails closed when base is omitted or git ref is invalid', () => {
    const noBase = spawnSync('bun', [join(import.meta.dir, 'feedback-budget.ts'), '--check-ratchet', '--budget', budgetPath], {
      encoding: 'utf8',
      windowsHide: true,
    });
    expect(noBase.status).toBe(2);
    expect(noBase.stderr).toContain('requires --base');

    const badRef = spawnSync(
      'bun',
      [join(import.meta.dir, 'feedback-budget.ts'), '--check-ratchet', '--base', 'refs/nonexistent-typo', '--budget', budgetPath],
      { encoding: 'utf8', windowsHide: true },
    );
    expect(badRef.status).toBe(2);
    expect(badRef.stderr).toContain('invalid or unavailable git ref');

    // Valid commit without tools/feedback-budget.json returns null; invalid commit throws
    expect(() =>
      loadBaseBudgetFromGit('bad-ref', () => ({ ok: false, stdout: '', stderr: 'not found' })),
    ).toThrow('invalid or unavailable git ref');
    expect(
      loadBaseBudgetFromGit('valid-sha', args => ({
        ok: args[0] === 'rev-parse',
        stdout: args[0] === 'rev-parse' ? 'deadbeef' : '',
        stderr: '',
      })),
    ).toBeNull();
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
  test('adversarial: --run-check rejects unknown check IDs and missing OS caps with exit 2', () => {
    const unknown = spawnSync(
      'bun',
      [join(import.meta.dir, 'feedback-budget.ts'), '--run-check', 'check-pinn-typo', '--budget', budgetPath, '--', 'bun', '-e', ''],
      { encoding: 'utf8', windowsHide: true },
    );
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain('unknown check id "check-pinn-typo"');

    const wrongOs = spawnSync(
      'bun',
      [join(import.meta.dir, 'feedback-budget.ts'), '--run-check', 'typecheck', '--os', 'windows', '--budget', budgetPath, '--', 'bun', '-e', ''],
      { encoding: 'utf8', windowsHide: true },
    );
    expect(wrongOs.status).toBe(2);
    expect(wrongOs.stderr).toContain('has no windows cap');
  });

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

  test('adversarial: transient breach rerun updates JSONL elapsed_sec so ok:true never logs elapsed_sec > cap_sec', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fb-jitter-'));
    try {
      const cfg: FeedbackBudgetConfig = JSON.parse(JSON.stringify(readFeedbackBudget(budgetPath)));
      cfg.checks['synthetic-jitter'] = { command_match: 'synthetic-jitter', linux: 0.5, windows: 0.5, floor_sec: 0.01 };
      const cfgPath = join(dir, 'budget.json');
      const outPath = join(dir, 'checks.jsonl');
      const marker = join(dir, 'once.flag');
      writeFileSync(cfgPath, JSON.stringify(cfg));

      const script = `const fs=require('node:fs');if(!fs.existsSync(${JSON.stringify(marker)})){fs.writeFileSync(${JSON.stringify(marker)},'1');Bun.sleepSync(650);}`;
      const res = spawnSync(
        'bun',
        [join(import.meta.dir, 'feedback-budget.ts'), '--run-check', 'synthetic-jitter', '--budget', cfgPath, '--out', outPath, '--', 'bun', '-e', script],
        { encoding: 'utf8', windowsHide: true },
      );
      expect(res.status).toBe(0);
      const row = JSON.parse(readFileSync(outPath, 'utf8').trim());
      expect(row.ok).toBe(true);
      expect(row.elapsed_sec).toBeLessThanOrEqual(row.cap_sec);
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
    const baseBudget = readFeedbackBudget(budgetPath);
    const budget: FeedbackBudgetConfig = {
      ...baseBudget,
      loops: {
        ...baseBudget.loops,
        'linux (1)': { ...baseBudget.loops['linux (1)']!, wall_cap_sec: 60, boot_cap_sec: 35, floor_sec: 10 },
        'linux (2..4)': { ...baseBudget.loops['linux (2..4)']!, wall_cap_sec: 115, boot_cap_sec: 35, floor_sec: 10 },
      },
    };
    expect(classifyJobLoop('linux (1)')).toBe('linux (1)');
    expect(classifyJobLoop('linux (1, typecheck)')).toBe('linux (1)');
    expect(classifyJobLoop('linux (5, checks)')).toBe('linux (5, checks)');
    expect(classifyJobLoop('linux (8, checks)')).toBe('linux (5, checks)');
    expect(classifyJobLoop('linux (10, checks)')).toBe('linux (5, checks)');
    expect(classifyJobLoop('linux (3, 2/3)')).toBe('linux (2..4)');
    expect(classifyJobLoop('linux (5, 4/6)')).toBe('linux (2..4)');
    expect(classifyJobLoop('linux (5, tests, 4/6)')).toBe('linux (2..4)');
    expect(classifyJobLoop('linux (7, tests, 6/6)')).toBe('linux (2..4)');
    expect(classifyJobLoop('linux (9, tests, 8/8)')).toBe('linux (2..4)');
    expect(classifyJobLoop('windows (1, --checks --skip typecheck)')).toBe('windows (1)');
    expect(classifyJobLoop('windows (5, --no-checks --part 4/6)')).toBe('windows (2..7)');
    expect(classifyJobLoop('windows (9, --no-checks --part 8/8)')).toBe('windows (2..7)');
    expect(classifyJobLoop('windows (21, --no-checks --part 20/20)')).toBe('windows (2..7)');
    expect(classifyJobLoop('route-probe s9')).toBe('route-probe');
    expect(classifyJobLoop('route-cuts s7 3')).toBe('route-cuts');
    expect(classifyJobLoop('route-chain-guess ironman-plan-stages s7 1/4')).toBe('route-chain-guess');
    expect(classifyJobLoop('route-chain ironman-plan-stages s7')).toBe('route-chain:ironman-plan-stages');
    expect(classifyJobLoop('bench-cases p1-s7')).toBe('bench-cases');
    expect(classifyJobLoop('feedback-telemetry')).toBe('feedback-telemetry');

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
        completed_at: '2026-01-01T00:02:20Z',
        steps: [
          { name: 'Run actions/checkout@v4', conclusion: 'success', started_at: '2026-01-01T00:00:10Z', completed_at: '2026-01-01T00:00:50Z' },
          { name: 'Typecheck', conclusion: 'success', started_at: '2026-01-01T00:00:50Z', completed_at: '2026-01-01T00:02:15Z' },
          { name: 'Complete job', conclusion: 'success', started_at: '2026-01-01T00:02:15Z', completed_at: '2026-01-01T00:02:20Z' },
        ],
      },
      {
        name: 'linux (2, tests, 1/3)',
        status: 'completed',
        conclusion: 'success',
        started_at: '2026-01-01T00:01:20Z', // 80 s external runner queue spike; exec 50 s, boot 15 s
        completed_at: '2026-01-01T00:02:10Z',
        steps: [
          { name: 'Run actions/checkout@v4', conclusion: 'success', started_at: '2026-01-01T00:01:20Z', completed_at: '2026-01-01T00:01:35Z' },
          { name: 'Run tests', conclusion: 'success', started_at: '2026-01-01T00:01:35Z', completed_at: '2026-01-01T00:02:10Z' },
        ],
      },
    ];
    const rows = summarizeRunJobs(run, jobs);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.queue_sec).toBe(10);
    expect(rows[0]!.runner_boot_sec).toBe(40);
    expect(rows[0]!.compute_sec).toBe(85);
    expect(rows[0]!.exec_sec).toBe(130);
    expect(rows[0]!.wall_sec).toBe(140);
    expect(rows[1]!.queue_sec).toBe(80);
    expect(rows[1]!.runner_boot_sec).toBe(15);
    expect(rows[1]!.exec_sec).toBe(50);

    // Only linux (1) breaches (exec 130 > 60, boot 40 > 35); linux (2)'s 80s queue spike does not false-fail
    const breaches = evaluateLoopBudgets(rows, budget, { bytes: Math.round(GITHUB_CACHE_LIMIT_BYTES * 0.92), count: 7000 });
    expect(breaches.map(b => `${b.kind}:${b.target.split(' ')[0]}`)).toEqual(['loop_wall:linux', 'loop_boot:linux', 'cache_quota:actions-cache']);
    expect(splitAuditBreaches(breaches, false).fatal.map(b => b.kind)).toEqual(['loop_wall', 'loop_boot', 'cache_quota']);
    expect(splitAuditBreaches(breaches, true).fatal.map(b => b.kind)).toEqual(['loop_wall', 'loop_boot']);
    expect(splitAuditBreaches(breaches, true).warnings.map(b => b.kind)).toEqual(['cache_quota']);

    const md = formatTelemetrySummaryMarkdown(run.head_sha, rows, breaches, budget, { bytes: Math.round(GITHUB_CACHE_LIMIT_BYTES * 0.92), count: 7000 });
    expect(md).toContain('over cap');
    expect(md).toContain('92.0%');
    expect(md).toContain('Queue (s)');

    const yml = readFileSync(ciYmlPath, 'utf8');
    expect(yml).toContain('bun tools/feedback-budget.ts --declare-check --check-ratchet --base "$PR_BASE_SHA"');
    expect(yml).toContain('feedback-telemetry:');
    expect(yml).toContain('bun tools/feedback-budget.ts --audit-run "${{ github.run_id }}" --warn-cache');
    expect(yml).toContain('name: ci-telemetry-${{ github.sha }}');
  });

  test('ratchetBudget lowers caps from >= 3 runs, respects floor_sec, and never raises a cap', () => {
    const baseBudget = readFeedbackBudget(budgetPath);
    const budget: FeedbackBudgetConfig = {
      ...baseBudget,
      loops: {
        ...baseBudget.loops,
        'linux (1)': { ...baseBudget.loops['linux (1)']!, wall_cap_sec: 60, boot_cap_sec: 35, floor_sec: 10 },
      },
    };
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
      exec_sec: wall,
      wall_sec: wall + 2,
      steps: {},
    });

    // Fewer than 3 runs: unchanged
    const tooFew = ratchetBudget(budget, [makeJob(1, 30, 10), makeJob(2, 32, 11)]);
    expect(tooFew.loops['linux (1)']!.wall_cap_sec).toBe(budget.loops['linux (1)']!.wall_cap_sec);

    // 3 fast runs: cap lowers to ceil(p95 * 1.35)
    const lowered = ratchetBudget(budget, [makeJob(1, 20, 10), makeJob(2, 24, 11), makeJob(3, 28, 12)]);
    expect(lowered.loops['linux (1)']!.wall_cap_sec).toBe(Math.ceil(28 * 1.35));
    expect(lowered.loops['linux (1)']!.boot_cap_sec).toBe(Math.ceil(12 * 1.35));

    // 3 slow runs above existing cap: never raises
    const slow = ratchetBudget(budget, [makeJob(1, 200, 80), makeJob(2, 210, 85), makeJob(3, 220, 90)]);
    expect(slow.loops['linux (1)']!.wall_cap_sec).toBe(budget.loops['linux (1)']!.wall_cap_sec);
    expect(slow.loops['linux (1)']!.boot_cap_sec).toBe(budget.loops['linux (1)']!.boot_cap_sec);
  });
});

describe('feedback-budget --audit-run enforces per-check caps from step times', () => {
  // The workflow runs its checks directly, so --run-check never times them; the audit times them from the run's steps.
  const yml = [
    'jobs:',
    '  linux:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: bun tools/check-no-diary.ts --list',
    '      - name: Lint both',
    '        run: |',
    '          bun run check-pin',
    '          bun tools/check-doc-links.ts',
    '      - run: bun tools/check-architecture.ts',
    '  windows:',
    '    runs-on: windows-latest',
    '    steps:',
    '      - name: Tests',
    '        run: bun tools/test-shards.ts --part 1',
    '',
  ].join('\n');
  const budget: FeedbackBudgetConfig = {
    ...readFeedbackBudget(budgetPath),
    checks: {
      'no-diary': { command_match: 'bun tools/check-no-diary.ts', linux: 5, floor_sec: 1 },
      'check-pin': { command_match: 'bun run check-pin', linux: 2, floor_sec: 1 },
      'doc-links': { command_match: 'bun tools/check-doc-links.ts', linux: 4, floor_sec: 1 },
      'architecture': { command_match: 'bun tools/check-architecture.ts', linux: 10, floor_sec: 1 },
      'test-shards': { command_match: 'bun tools/test-shards.ts', linux: 100, windows: 40, floor_sec: 1 },
    },
  };
  const job = (job_name: string, steps: Record<string, number>): JobTelemetry => ({
    run_id: 1, sha: 'aaa', branch: 'master', job_name, loop: classifyJobLoop(job_name), conclusion: 'success',
    queue_sec: 1, runner_boot_sec: 1, compute_sec: 1, teardown_sec: 0, exec_sec: 2, wall_sec: 3, steps,
  });

  test('a step over the sum of its check caps is a breach, with the OS of its job', () => {
    const rows = [
      job('linux (5, checks)', { 'Run bun tools/check-no-diary.ts --list': 9, 'Lint both': 5 }),
      job('windows (2, tests 1/8)', { 'Tests': 50 }),
    ];
    expect(evaluateStepCheckBudgets(rows, yml, budget)).toEqual([
      { kind: 'check', target: 'no-diary (linux: Run bun tools/check-no-diary.ts --list, fastest of 1)', key: 'no-diary (linux: Run bun tools/check-no-diary.ts --list', actual: 9, cap: 5, unit: 's' },
      { kind: 'check', target: 'test-shards (windows: Tests, fastest of 1)', key: 'test-shards (windows: Tests', actual: 50, cap: 40, unit: 's' },
    ]);
  });

  test('a matrix step is judged on its fastest instance: one slow runner is no breach, every instance slow is', () => {
    const oneSlow = [job('windows (2, tests 1/8)', { 'Tests': 50 }), job('windows (3, tests 2/8)', { 'Tests': 38 })];
    expect(evaluateStepCheckBudgets(oneSlow, yml, budget)).toEqual([]);
    const allSlow = [job('windows (2, tests 1/8)', { 'Tests': 50 }), job('windows (3, tests 2/8)', { 'Tests': 44 })];
    expect(evaluateStepCheckBudgets(allSlow, yml, budget)).toEqual([
      { kind: 'check', target: 'test-shards (windows: Tests, fastest of 2)', key: 'test-shards (windows: Tests', actual: 44, cap: 40, unit: 's' },
    ]);
  });

  test('a step at or under its cap, or skipped, is no breach', () => {
    const rows = [job('linux (5, checks)', { 'Run bun tools/check-no-diary.ts --list': 5, 'Lint both': 6 }), job('windows (1)', {})];
    expect(evaluateStepCheckBudgets(rows, yml, budget)).toEqual([]);
  });

  test('the audit counts a check breach as fatal only when the previous run breached the same step too', () => {
    const rows = [job('linux (5, checks)', { 'Run bun tools/architecture-other.ts': 99, 'Run bun tools/check-architecture.ts': 11 })];
    const confirmed = evaluateAuditBreaches(rows, budget, yml, undefined, [job('linux (5, checks)', { 'Run bun tools/check-architecture.ts': 12 })]);
    expect(confirmed.filter(b => b.kind === 'check').map(b => b.target)).toEqual(['architecture (linux: Run bun tools/check-architecture.ts, fastest of 1)']);
    expect(splitAuditBreaches(confirmed, true).fatal.some(b => b.kind === 'check')).toBe(true);

    // One slow run of a step that runs once per run (a cold typecheck cache) is a warning, with or without --warn-cache.
    for (const previous of [[], [job('linux (5, checks)', { 'Run bun tools/check-architecture.ts': 9 })]]) {
      const alone = evaluateAuditBreaches(rows, budget, yml, undefined, previous);
      expect(alone.map(b => b.kind)).toEqual(['check_unconfirmed']);
      expect(splitAuditBreaches(alone, false)).toEqual({ fatal: [], warnings: alone });
    }
    const source = readFileSync(join(import.meta.dir, 'feedback-budget.ts'), 'utf8');
    const audit = source.slice(source.indexOf("flagVal('--audit-run')"));
    expect(audit.slice(0, audit.indexOf('process.exit')).includes('evaluateAuditBreaches(')).toBe(true);
  });

  test('one slow machine is a warning, and a loop that is slow in two runs is fatal', () => {
    const cap = budget.loops['windows (2..7)']!;
    const windows = (part: number, boot: number, exec: number): JobTelemetry =>
      ({ ...job(`windows (${part}, --no-checks --part ${part - 1}/20)`, {}), runner_boot_sec: boot, exec_sec: exec });
    // The setup of one of three machines took 90 s longer, and its job did too.
    expect(evaluateLoopBudgets([windows(3, 10, 40), windows(5, 12, 41), windows(8, 102, 131)], budget)).toEqual([]);
    // A part whose own work is too long stays a breach on any machine.
    expect(evaluateLoopBudgets([windows(3, 10, 40), windows(5, 12, 41), windows(8, 13, cap.wall_cap_sec + 9)], budget).map(b => b.actual)).toEqual([cap.wall_cap_sec + 8]);
    const slow = [windows(3, cap.boot_cap_sec + 1, 40), windows(5, cap.boot_cap_sec + 2, 40), windows(8, 9, 40)];
    const alone = evaluateAuditBreaches(slow, budget, yml, undefined, [windows(8, 9, 40)]);
    expect(alone.map(b => b.kind)).toEqual(['loop_boot_unconfirmed']);
    expect(splitAuditBreaches(alone, true)).toEqual({ fatal: [], warnings: alone });
    const again = evaluateAuditBreaches(slow, budget, yml, undefined, [windows(5, cap.boot_cap_sec + 1, 40)]);
    expect(splitAuditBreaches(again, true).fatal.map(b => b.kind)).toEqual(['loop_boot']);
  });

  test('the previous run is the latest completed, not cancelled run created before this one', () => {
    const run = (id: number, created_at: string, conclusion: string | null = 'success', status = 'completed'): RawWorkflowRun =>
      ({ id, head_sha: 'x', head_branch: 'master', event: 'push', created_at, status, conclusion });
    const self = run(5, '2026-01-05T00:00:00Z');
    const picked = pickPreviousRun(self, [
      self,
      run(6, '2026-01-06T00:00:00Z'),
      run(4, '2026-01-04T00:00:00Z', 'cancelled'),
      run(3, '2026-01-03T00:00:00Z', null, 'in_progress'),
      run(1, '2026-01-01T00:00:00Z', 'failure'),
      run(2, '2026-01-02T00:00:00Z'),
    ]);
    expect(picked?.id).toBe(2);
    expect(pickPreviousRun(self, [self])).toBeUndefined();
  });

  test('a push run that skipped its gates does not stand in for the previous run', () => {
    const run = (id: number): RawWorkflowRun => ({ id, head_sha: 'x', head_branch: 'master', event: 'push', created_at: `2026-01-0${id}T00:00:00Z`, status: 'completed', conclusion: 'success' });
    const job = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion, started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:00:09Z', steps: [] }) as unknown as RawWorkflowJob;
    const read: number[] = [];
    const jobsOf = (r: RawWorkflowRun) => { read.push(r.id); return r.id === 2 ? [job('linux (1, typecheck)', 'success')] : [job('reuse', 'success'), job('linux', 'skipped')]; };
    expect(previousGateRows(run(5), [1, 2, 3, 4, 5].map(run), jobsOf).map(r => r.run_id)).toEqual([2]);
    expect(read).toEqual([4, 3, 2]);
    expect(previousGateRows(run(5), [run(4), run(5)], jobsOf)).toEqual([]);
  });

  test('an unnamed block step is named "Run " and its first script line, as GitHub Actions names it', () => {
    const checks = parseWorkflowJobsAndChecks(['jobs:', '  linux:', '    steps:', '      - run: |', '          bun tools/check-doc-links.ts', '          bun run check-pin', ''].join('\n')).checks;
    expect(checks.map(c => c.step)).toEqual(['Run bun tools/check-doc-links.ts', 'Run bun tools/check-doc-links.ts']);
  });
});
