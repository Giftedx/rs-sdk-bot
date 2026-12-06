// Tests for tools/experiment-ledger.ts validating zero-placeholder inventory and optimization_attempt schemas, Amdahl ranking, and atomic ledger appends.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendAttempt,
  computePctOfFloor,
  formatLedgerSummary,
  median,
  rankAmdahl,
  readLedger,
  validateAttemptEnvelope,
  validateInventory,
  type InventoryDocument,
  type OptimizationAttemptEnvelope,
} from './experiment-ledger';

const validInventory = (): InventoryDocument => ({
  inventory: [
    {
      loop: 'hosted-route:ironman-board-order',
      median_wall_sec: 719,
      max_wall_sec: 1214,
      critical_path_sec: 778,
      runner_boot_sec: 22,
      compute_sec: 696,
      cache_hit_rate: 0.363,
      runs_per_day: 174.9,
      physical_floor_sec: 12.2,
      floor_basis: '10s practice boot + 1s warm engine + 1.2s sim on 4 vCPUs.',
    },
    {
      loop: 'hosted-ci:linux (1)',
      median_wall_sec: 83,
      max_wall_sec: 106,
      critical_path_sec: 83,
      runner_boot_sec: 20,
      compute_sec: 52,
      cache_hit_rate: 0,
      runs_per_day: 288.5,
      physical_floor_sec: 11,
      floor_basis: '8s Linux boot + 3s incremental tsc across 4 vCPUs.',
    },
  ],
});

const validAttempt = (kept = true): OptimizationAttemptEnvelope => ({
  optimization_attempt: {
    lane: 'A',
    lever: 'clear closeWithin timer leak and disable WebTransportWorker in lockstep',
    hypothesis: 'Removing un-cleared 25s Bun.sleep timers eliminates dead hang after settle().',
    predicted_gain: '-425s on ironman-plan-stages and -100s on ironman-board-order',
    before_runs_sec: [100.2, 102.0, 99.8],
    after_runs_sec: [50.1, 49.5, 50.4],
    before_per_tick_ms: 19.8,
    after_per_tick_ms: 10.2,
    physical_floor_sec: 12.0,
    pct_of_floor_reached: computePctOfFloor(100.2, 50.1, 12.0),
    adversarial_test: 'PASS',
    equivalence_proof: 'route-chain --verify 100% same:true across seeds 7,8,9; 0 trace diff',
    kept,
    revert_reason: kept ? null : 'tick regression on seed 8',
  },
});

describe('inventory schema validation and Amdahl ranking', () => {
  test('valid inventory passes validation and ranks strictly by savable critical-path min/day', () => {
    const doc = validInventory();
    expect(validateInventory(doc)).toEqual([]);
    const ranked = rankAmdahl(doc.inventory);
    expect(ranked.map(r => r.loop)).toEqual(['hosted-route:ironman-board-order', 'hosted-ci:linux (1)']);
    expect(ranked[0]!.savable_min_per_day).toBeCloseTo(((778 - 12.2) / 60) * 174.9, 5);
    expect(ranked[1]!.savable_min_per_day).toBeCloseTo(((83 - 11) / 60) * 288.5, 5);
  });

  test('adversarial: rejects 0-placeholders, NaN, TBD floor_basis, floor > crit, and schema key drift', () => {
    const doc = validInventory();
    doc.inventory[0]!.median_wall_sec = 0;
    doc.inventory[0]!.runs_per_day = 0;
    doc.inventory[0]!.cache_hit_rate = 1.5;
    doc.inventory[0]!.floor_basis = 'TBD estimate';
    doc.inventory[1]!.physical_floor_sec = 100;
    doc.inventory[1]!.max_wall_sec = 50;
    const errs = validateInventory(doc);
    expect(errs.some(e => e.includes('median_wall_sec'))).toBe(true);
    expect(errs.some(e => e.includes('runs_per_day'))).toBe(true);
    expect(errs.some(e => e.includes('cache_hit_rate'))).toBe(true);
    expect(errs.some(e => e.includes('floor_basis'))).toBe(true);
    expect(errs.some(e => e.includes('physical_floor_sec'))).toBe(true);
    expect(errs.some(e => e.includes('max_wall_sec'))).toBe(true);

    const badKeys = { inventory: [{ ...validInventory().inventory[0]!, extra: 1 }] };
    expect(validateInventory(badKeys).some(e => e.includes('exact keys mismatch'))).toBe(true);
  });
});

describe('optimization_attempt schema validation and ledger persistence', () => {
  test('valid kept and reverted attempts pass validation and append atomically', () => {
    const dir = mkdtempSync(join(tmpdir(), 'exp-ledger-'));
    try {
      const ledgerPath = join(dir, 'ledger.json');
      expect(validateAttemptEnvelope(validAttempt(true))).toEqual([]);
      expect(validateAttemptEnvelope(validAttempt(false))).toEqual([]);

      appendAttempt(validAttempt(true), ledgerPath);
      appendAttempt(validAttempt(false), ledgerPath);
      const loaded = readLedger(ledgerPath);
      expect(loaded.attempts).toHaveLength(2);

      const summary = formatLedgerSummary(loaded);
      expect(summary).toContain('2 attempt(s) (1 kept, 1 reverted)');
      expect(summary).toContain('2.00x');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('adversarial: rejects fewer than 3 runs, 0/NaN timings, placeholder text, kept+FAIL, and renamed keys', () => {
    const bad = validAttempt(true);
    bad.optimization_attempt.before_runs_sec = [100, 101];
    bad.optimization_attempt.after_runs_sec = [0, 50, Number.NaN];
    bad.optimization_attempt.adversarial_test = 'FAIL';
    bad.optimization_attempt.equivalence_proof = 'pending CI run';
    bad.optimization_attempt.revert_reason = 'should be null';
    const errs = validateAttemptEnvelope(bad);
    expect(errs.some(e => e.includes('before_runs_sec'))).toBe(true);
    expect(errs.some(e => e.includes('after_runs_sec'))).toBe(true);
    expect(errs.some(e => e.includes('adversarial_test is FAIL'))).toBe(true);
    expect(errs.some(e => e.includes('equivalence_proof'))).toBe(true);
    expect(errs.some(e => e.includes('revert_reason must be null'))).toBe(true);

    const badPct = validAttempt(true);
    badPct.optimization_attempt.pct_of_floor_reached = 99.0;
    expect(validateAttemptEnvelope(badPct).some(e => e.includes('pct_of_floor_reached'))).toBe(true);

    const floorAboveBefore = validAttempt(true);
    floorAboveBefore.optimization_attempt.before_runs_sec = [10, 10, 10];
    floorAboveBefore.optimization_attempt.after_runs_sec = [8, 8, 8];
    floorAboveBefore.optimization_attempt.physical_floor_sec = 50;
    floorAboveBefore.optimization_attempt.pct_of_floor_reached = 999;
    expect(validateAttemptEnvelope(floorAboveBefore).some(e => e.includes('physical_floor_sec (50) > before_runs_sec median (10)'))).toBe(true);

    const renamed = { optimization_attempt: { ...validAttempt(true).optimization_attempt, verdict: 'kept' } };
    expect(validateAttemptEnvelope(renamed).some(e => e.includes('exact keys mismatch'))).toBe(true);
  });

  test('CLI exits 0 on valid files and 1 on invalid files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'exp-cli-'));
    try {
      const okInv = join(dir, 'inv.json');
      const badAtt = join(dir, 'bad-attempt.json');
      writeFileSync(okInv, JSON.stringify(validInventory()));
      const invalid = validAttempt(false);
      invalid.optimization_attempt.revert_reason = null;
      writeFileSync(badAtt, JSON.stringify(invalid));

      const r1 = spawnSync('bun', [join(import.meta.dir, 'experiment-ledger.ts'), '--validate-inventory', okInv], {
        encoding: 'utf8',
        windowsHide: true,
      });
      expect(r1.status).toBe(0);
      expect(r1.stdout).toContain('inventory valid (2 loops)');

      const r2 = spawnSync('bun', [join(import.meta.dir, 'experiment-ledger.ts'), '--validate-attempt', badAtt], {
        encoding: 'utf8',
        windowsHide: true,
      });
      expect(r2.status).toBe(1);
      expect(r2.stderr).toContain('revert_reason');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('median and computePctOfFloor handle even/odd arrays and boundary floors', () => {
    expect(median([10, 30, 20])).toBe(20);
    expect(median([10, 40, 20, 30])).toBe(25);
    expect(computePctOfFloor(100, 56, 12)).toBe(50);
    expect(computePctOfFloor(100, 12, 12)).toBe(100);
  });
});
