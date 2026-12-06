// Validates baseline feedback-loop inventory JSON, validates optimization_attempt entries against strict zero-placeholder schemas, and maintains the shared experiment ledger.
//
// Usage:
//   bun tools/experiment-ledger.ts --validate-inventory <inventory.json>
//     Validates the inventory JSON schema (zero placeholders) and prints the Amdahl's Law priority ranking.
//   bun tools/experiment-ledger.ts --validate-attempt <attempt.json>
//     Validates one optimization_attempt JSON object against the exact contract schema (3+ matched runs, no placeholders).
//   bun tools/experiment-ledger.ts --append <attempt.json> [--ledger <path>]
//     Validates and atomically appends an optimization_attempt record to the shared experiment ledger.
//   bun tools/experiment-ledger.ts --summary [--ledger <path>] [--inventory <path>]
//     Prints kept/reverted attempt totals, median speedups, and Amdahl's Law ranking summary.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface InventoryEntry {
  loop: string;
  median_wall_sec: number;
  max_wall_sec: number;
  critical_path_sec: number;
  runner_boot_sec: number;
  compute_sec: number;
  cache_hit_rate: number;
  runs_per_day: number;
  physical_floor_sec: number;
  floor_basis: string;
}

export interface InventoryDocument {
  inventory: InventoryEntry[];
}

export interface RankedLoop extends InventoryEntry {
  savable_min_per_run: number;
  savable_min_per_day: number;
  potential_speedup: number | null;
}

export type LaneId = 'A' | 'B' | 'C' | 'D';
export type AdversarialResult = 'PASS' | 'FAIL' | 'N/A';

export interface OptimizationAttempt {
  lane: LaneId;
  lever: string;
  hypothesis: string;
  predicted_gain: string;
  before_runs_sec: number[];
  after_runs_sec: number[];
  before_per_tick_ms: number;
  after_per_tick_ms: number;
  physical_floor_sec: number;
  pct_of_floor_reached: number;
  adversarial_test: AdversarialResult;
  equivalence_proof: string;
  kept: boolean;
  revert_reason: string | null;
}

export interface OptimizationAttemptEnvelope {
  optimization_attempt: OptimizationAttempt;
}

export interface LedgerDocument {
  version: 1;
  attempts: OptimizationAttemptEnvelope[];
}

const INVENTORY_KEYS = [
  'cache_hit_rate',
  'compute_sec',
  'critical_path_sec',
  'floor_basis',
  'loop',
  'max_wall_sec',
  'median_wall_sec',
  'physical_floor_sec',
  'runner_boot_sec',
  'runs_per_day',
] as const;

const ATTEMPT_KEYS = [
  'adversarial_test',
  'after_per_tick_ms',
  'after_runs_sec',
  'before_per_tick_ms',
  'before_runs_sec',
  'equivalence_proof',
  'hypothesis',
  'kept',
  'lane',
  'lever',
  'pct_of_floor_reached',
  'physical_floor_sec',
  'predicted_gain',
  'revert_reason',
] as const;

const VALID_LANES = new Set<string>(['A', 'B', 'C', 'D']);
const VALID_ADVERSARIAL = new Set<string>(['PASS', 'FAIL', 'N/A']);
const PLACEHOLDER_RE = /\b(?:TODO|TBD|FIXME|placeholder|unmeasured|pending)\b|\?\?\?/i;
const DEFAULT_LEDGER_PATH = resolve(import.meta.dir, '..', '.practice', 'feedback-floor', 'ledger.json');

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function computePctOfFloor(beforeMedSec: number, afterMedSec: number, floorSec: number): number {
  const gap = beforeMedSec - floorSec;
  if (gap <= 0) return afterMedSec <= floorSec ? 100 : 0;
  const closed = ((beforeMedSec - afterMedSec) / gap) * 100;
  return Math.round(closed * 10) / 10;
}

function isFiniteNonNeg(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isNonPlaceholderString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && !PLACEHOLDER_RE.test(v);
}

/** Validates the complete baseline inventory JSON document against the exact 10-field schema with zero placeholders. */
export function validateInventory(doc: unknown): string[] {
  const errs: string[] = [];
  if (!doc || typeof doc !== 'object') return ['inventory document must be a JSON object'];
  const keys = Object.keys(doc as Record<string, unknown>);
  if (keys.length !== 1 || keys[0] !== 'inventory') {
    errs.push(`top-level keys must be ["inventory"], got ${JSON.stringify(keys)}`);
  }
  const list = (doc as Partial<InventoryDocument>).inventory;
  if (!Array.isArray(list) || list.length === 0) {
    return [...errs, 'inventory must be a non-empty array'];
  }
  const seenLoops = new Set<string>();
  list.forEach((raw, idx) => {
    const tag = `inventory[${idx}]`;
    if (!raw || typeof raw !== 'object') {
      errs.push(`${tag}: entry must be an object`);
      return;
    }
    const obj = raw as unknown as Record<string, unknown>;
    const actualKeys = Object.keys(obj).sort();
    if (actualKeys.join(',') !== INVENTORY_KEYS.join(',')) {
      errs.push(`${tag}: exact keys mismatch (got ${actualKeys.join(',')})`);
      return;
    }
    if (!isNonPlaceholderString(obj.loop)) errs.push(`${tag}.loop: must be a non-empty, non-placeholder string`);
    else if (seenLoops.has(obj.loop)) errs.push(`${tag}.loop: duplicate loop "${obj.loop}"`);
    else seenLoops.add(obj.loop);

    if (!isNonPlaceholderString(obj.floor_basis)) errs.push(`${tag}.floor_basis: must state an explicit non-placeholder floor derivation`);

    for (const numField of ['median_wall_sec', 'max_wall_sec', 'critical_path_sec', 'runner_boot_sec', 'compute_sec', 'cache_hit_rate', 'runs_per_day', 'physical_floor_sec'] as const) {
      if (!isFiniteNonNeg(obj[numField])) errs.push(`${tag}.${numField}: must be a finite non-negative number`);
    }
    if (typeof obj.cache_hit_rate === 'number' && obj.cache_hit_rate > 1) {
      errs.push(`${tag}.cache_hit_rate: must be <= 1.0`);
    }
    if (typeof obj.median_wall_sec === 'number' && typeof obj.max_wall_sec === 'number' && obj.max_wall_sec < obj.median_wall_sec) {
      errs.push(`${tag}: max_wall_sec (${obj.max_wall_sec}) < median_wall_sec (${obj.median_wall_sec})`);
    }
    if (typeof obj.critical_path_sec === 'number' && typeof obj.physical_floor_sec === 'number' && obj.physical_floor_sec > obj.critical_path_sec) {
      errs.push(`${tag}: physical_floor_sec (${obj.physical_floor_sec}) > critical_path_sec (${obj.critical_path_sec})`);
    }
    if (typeof obj.median_wall_sec === 'number' && obj.median_wall_sec === 0) {
      errs.push(`${tag}.median_wall_sec: 0 placeholder not allowed`);
    }
    if (typeof obj.runs_per_day === 'number' && obj.runs_per_day === 0) {
      errs.push(`${tag}.runs_per_day: 0 placeholder not allowed`);
    }
  });
  return errs;
}

/** Sorts inventory entries strictly by Amdahl's Law critical-path minutes savable per day. */
export function rankAmdahl(entries: readonly InventoryEntry[]): RankedLoop[] {
  return entries
    .map(e => {
      const savable_min_per_run = (e.critical_path_sec - e.physical_floor_sec) / 60;
      const savable_min_per_day = savable_min_per_run * e.runs_per_day;
      const potential_speedup = e.physical_floor_sec > 0 ? e.critical_path_sec / e.physical_floor_sec : null;
      return { ...e, savable_min_per_run, savable_min_per_day, potential_speedup };
    })
    .sort((a, b) => b.savable_min_per_day - a.savable_min_per_day || a.loop.localeCompare(b.loop));
}

/** Validates an optimization_attempt JSON envelope against the exact contract schema with zero placeholders. */
export function validateAttemptEnvelope(doc: unknown): string[] {
  const errs: string[] = [];
  if (!doc || typeof doc !== 'object') return ['attempt must be a JSON object'];
  const topKeys = Object.keys(doc as Record<string, unknown>);
  if (topKeys.length !== 1 || topKeys[0] !== 'optimization_attempt') {
    return [`top-level keys must be ["optimization_attempt"], got ${JSON.stringify(topKeys)}`];
  }
  const raw = (doc as Partial<OptimizationAttemptEnvelope>).optimization_attempt;
  if (!raw || typeof raw !== 'object') return ['optimization_attempt must be an object'];
  const a = raw as unknown as Record<string, unknown>;
  const actualKeys = Object.keys(a).sort();
  if (actualKeys.join(',') !== ATTEMPT_KEYS.join(',')) {
    return [`optimization_attempt exact keys mismatch: got [${actualKeys.join(', ')}], want [${ATTEMPT_KEYS.join(', ')}]`];
  }

  if (typeof a.lane !== 'string' || !VALID_LANES.has(a.lane)) errs.push(`lane must be A, B, C, or D, got ${String(a.lane)}`);
  for (const strKey of ['lever', 'hypothesis', 'predicted_gain', 'equivalence_proof'] as const) {
    if (!isNonPlaceholderString(a[strKey])) errs.push(`${strKey} must be a non-empty, non-placeholder string`);
  }

  for (const arrKey of ['before_runs_sec', 'after_runs_sec'] as const) {
    const arr = a[arrKey];
    if (!Array.isArray(arr) || arr.length < 3) {
      errs.push(`${arrKey} must contain at least 3 matched runs`);
    } else if (arr.some(v => typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) {
      errs.push(`${arrKey} must contain only positive finite run durations (no 0/NaN placeholders)`);
    }
  }
  if (Array.isArray(a.before_runs_sec) && Array.isArray(a.after_runs_sec) && a.before_runs_sec.length !== a.after_runs_sec.length) {
    errs.push(`before_runs_sec (${a.before_runs_sec.length}) and after_runs_sec (${a.after_runs_sec.length}) must be matched run counts`);
  }

  for (const numKey of ['before_per_tick_ms', 'after_per_tick_ms', 'physical_floor_sec'] as const) {
    if (!isFiniteNonNeg(a[numKey])) errs.push(`${numKey} must be a finite non-negative number`);
  }
  if (typeof a.pct_of_floor_reached !== 'number' || !Number.isFinite(a.pct_of_floor_reached)) {
    errs.push('pct_of_floor_reached must be a finite number');
  } else if (
    Array.isArray(a.before_runs_sec) &&
    Array.isArray(a.after_runs_sec) &&
    a.before_runs_sec.length >= 3 &&
    a.after_runs_sec.length >= 3 &&
    typeof a.physical_floor_sec === 'number'
  ) {
    const bMed = median(a.before_runs_sec as number[]);
    const aMed = median(a.after_runs_sec as number[]);
    if (a.physical_floor_sec > bMed) {
      errs.push(`physical_floor_sec (${a.physical_floor_sec}) > before_runs_sec median (${bMed})`);
    } else {
      const expected = computePctOfFloor(bMed, aMed, a.physical_floor_sec);
      if (Math.abs(expected - a.pct_of_floor_reached) > 5) {
        errs.push(`pct_of_floor_reached (${a.pct_of_floor_reached}) diverges from median formula (${expected})`);
      }
    }
  }

  if (typeof a.adversarial_test !== 'string' || !VALID_ADVERSARIAL.has(a.adversarial_test)) {
    errs.push(`adversarial_test must be PASS, FAIL, or N/A, got ${String(a.adversarial_test)}`);
  }
  if (typeof a.kept !== 'boolean') {
    errs.push('kept must be boolean');
  } else {
    if (a.kept && a.adversarial_test === 'FAIL') errs.push('kept cannot be true when adversarial_test is FAIL');
    if (a.kept && a.revert_reason !== null) errs.push('revert_reason must be null when kept is true');
    if (!a.kept && !isNonPlaceholderString(a.revert_reason)) errs.push('revert_reason must be a non-empty reason string when kept is false');
  }
  return errs;
}

export function readLedger(path = DEFAULT_LEDGER_PATH): LedgerDocument {
  if (!existsSync(path)) return { version: 1, attempts: [] };
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<LedgerDocument>;
  if (parsed.version !== 1 || !Array.isArray(parsed.attempts)) {
    throw new Error(`corrupt ledger file at ${path}`);
  }
  return { version: 1, attempts: parsed.attempts };
}

/** Validates and atomically appends an attempt to the ledger file. */
export function appendAttempt(envelope: OptimizationAttemptEnvelope, path = DEFAULT_LEDGER_PATH): LedgerDocument {
  const errs = validateAttemptEnvelope(envelope);
  if (errs.length) throw new Error(`invalid optimization_attempt:\n${errs.map(e => `  - ${e}`).join('\n')}`);
  const ledger = readLedger(path);
  const next: LedgerDocument = { version: 1, attempts: [...ledger.attempts, envelope] };
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.ledger.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n');
  renameSync(tmp, path);
  return next;
}

export function formatLedgerSummary(ledger: LedgerDocument): string {
  const kept = ledger.attempts.filter(x => x.optimization_attempt.kept);
  const reverted = ledger.attempts.filter(x => !x.optimization_attempt.kept);
  const lines = [
    `Experiment Ledger: ${ledger.attempts.length} attempt(s) (${kept.length} kept, ${reverted.length} reverted)`,
    '',
    '| # | Lane | Lever | Before med (s) | After med (s) | Speedup | Floor % | Adversarial | Kept |',
    '|---:|---|---|---:|---:|---:|---:|---|---|',
  ];
  ledger.attempts.forEach((env, idx) => {
    const a = env.optimization_attempt;
    const bMed = median(a.before_runs_sec);
    const aMed = median(a.after_runs_sec);
    const speedup = aMed > 0 ? `${(bMed / aMed).toFixed(2)}x` : '-';
    lines.push(`| ${idx + 1} | ${a.lane} | ${a.lever} | ${bMed.toFixed(2)} | ${aMed.toFixed(2)} | ${speedup} | ${a.pct_of_floor_reached.toFixed(1)}% | ${a.adversarial_test} | ${a.kept ? 'yes' : 'no'} |`);
  });
  return lines.join('\n');
}

export function formatAmdahlTable(ranked: readonly RankedLoop[]): string {
  const lines = [
    '| Rank | Loop | Crit (s) | Floor (s) | Runs/d | Savable min/d | Speedup |',
    '|---:|---|---:|---:|---:|---:|---:|',
  ];
  ranked.forEach((r, i) => {
    const sp = r.potential_speedup !== null ? `${r.potential_speedup.toFixed(1)}x` : 'inf';
    lines.push(`| ${i + 1} | ${r.loop} | ${r.critical_path_sec.toFixed(1)} | ${r.physical_floor_sec.toFixed(2)} | ${r.runs_per_day.toFixed(1)} | ${r.savable_min_per_day.toFixed(1)} | ${sp} |`);
  });
  return lines.join('\n');
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log([
      'Usage:',
      '  bun tools/experiment-ledger.ts --validate-inventory <inventory.json>',
      '  bun tools/experiment-ledger.ts --validate-attempt <attempt.json>',
      '  bun tools/experiment-ledger.ts --append <attempt.json> [--ledger <path>]',
      '  bun tools/experiment-ledger.ts --summary [--ledger <path>] [--inventory <path>]',
    ].join('\n'));
    process.exit(0);
  }
  const flagVal = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const ledgerPath = resolve(flagVal('--ledger') ?? DEFAULT_LEDGER_PATH);

  const invFile = flagVal('--validate-inventory');
  if (invFile) {
    const doc = JSON.parse(readFileSync(resolve(invFile), 'utf8'));
    const errs = validateInventory(doc);
    if (errs.length) {
      console.error('experiment-ledger: inventory invalid:\n' + errs.map(e => `  - ${e}`).join('\n'));
      process.exit(1);
    }
    const ranked = rankAmdahl((doc as InventoryDocument).inventory);
    console.log(`experiment-ledger: inventory valid (${ranked.length} loops)\n\n${formatAmdahlTable(ranked)}`);
    process.exit(0);
  }

  const attFile = flagVal('--validate-attempt');
  if (attFile) {
    const doc = JSON.parse(readFileSync(resolve(attFile), 'utf8'));
    const errs = validateAttemptEnvelope(doc);
    if (errs.length) {
      console.error('experiment-ledger: attempt invalid:\n' + errs.map(e => `  - ${e}`).join('\n'));
      process.exit(1);
    }
    const a = (doc as OptimizationAttemptEnvelope).optimization_attempt;
    console.log(`experiment-ledger: attempt valid (lane=${a.lane}, lever="${a.lever}", kept=${a.kept})`);
    process.exit(0);
  }

  const appendFile = flagVal('--append');
  if (appendFile) {
    const doc = JSON.parse(readFileSync(resolve(appendFile), 'utf8')) as OptimizationAttemptEnvelope;
    try {
      const next = appendAttempt(doc, ledgerPath);
      console.log(`experiment-ledger: appended attempt #${next.attempts.length} to ${ledgerPath}`);
      process.exit(0);
    } catch (e) {
      console.error(String(e));
      process.exit(1);
    }
  }

  if (argv.includes('--summary')) {
    const ledger = readLedger(ledgerPath);
    console.log(formatLedgerSummary(ledger));
    const invOpt = flagVal('--inventory');
    if (invOpt) {
      const doc = JSON.parse(readFileSync(resolve(invOpt), 'utf8')) as InventoryDocument;
      const errs = validateInventory(doc);
      if (errs.length) {
        console.error('experiment-ledger: invalid inventory:\n' + errs.map(e => `  - ${e}`).join('\n'));
        process.exit(1);
      }
      console.log('\n' + formatAmdahlTable(rankAmdahl(doc.inventory)));
    }
    process.exit(0);
  }

  console.error('experiment-ledger: specify --validate-inventory, --validate-attempt, --append, or --summary');
  process.exit(2);
}
