import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { PLAN_CANDIDATE_ROWS, PLAN_ROWS, START_ROW, STRICT_SWEEP_ENV, planGaps, planStages } from '../ironman-live-run/plan-stages';
import { planRouteSegments } from './ironman-plan-route';
import { IRONMAN_PLAN_STAGES, ROUTES } from './route-cases';

const ROOT = resolve(import.meta.dir, '..', '..');
const SKIP_DIRS = new Set(['node_modules', 'vendor', '.git', '.practice']);

function walkProdTs(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === '__tests__') continue;
      walkProdTs(full, out);
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(relative(ROOT, full).replaceAll('\\', '/'));
    }
  }
  return out;
}

const makeSave = (overrides: {
  skills?: Record<number, number>;
  pack?: { id: number; count: number }[];
  bank?: { id: number; count: number }[];
  z?: number;
} = {}): PracticeSave => ({
  version: 10,
  position: { x: 3000, z: overrides.z ?? 3200, level: 0 },
  vars: {},
  inventories: {
    93: (overrides.pack ?? []).map((item, slot) => ({ slot, ...item })),
    95: (overrides.bank ?? []).map((item, slot) => ({ slot, ...item })),
  },
  skills: Array.from({ length: 21 }, (_, index) => ({
    index,
    rawExperience: 0,
    xp: 0,
    level: overrides.skills?.[index] ?? 1,
  })),
});

describe('canonical Ironman route anti-duplication checks', () => {
  test('ROUTES contains only the canonical ironman-plan-stages route derived from plan-stages.ts', () => {
    expect(Object.keys(ROUTES)).toEqual(['ironman-plan-stages']);
    expect(ROUTES['ironman-plan-stages']).toBe(IRONMAN_PLAN_STAGES);

    const derived = planRouteSegments();
    expect(IRONMAN_PLAN_STAGES.segments.map(s => s.id)).toEqual(derived.map(s => s.id));
    expect(IRONMAN_PLAN_STAGES.segments.map(s => [s.script, s.args, s.companions, Boolean(s.checkSaves)])).toEqual(
      derived.map(s => [s.script, s.args, s.companions, Boolean(s.checkSaves)]),
    );
  });

  test('STRICT_SWEEP_ENV has a single definition across production code in the repo', () => {
    expect(STRICT_SWEEP_ENV).toContain('QUEST_SWEEP_STRICT_SOURCES=1');
    const files = ['packages', 'scripts', 'tools'].flatMap(d => walkProdTs(join(ROOT, d)));
    const decls = files.filter(f => /\b(?:export\s+)?(?:const|let|var)\s+STRICT_SWEEP_ENV\b/.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(decls).toEqual(['scripts/ironman-live-run/plan-stages.ts']);
  });

  test('every activity in packages/planner/src/ironman-boards.json has a matching entry in PLAN_ROWS', () => {
    const boards = JSON.parse(readFileSync(join(ROOT, 'packages/planner/src/ironman-boards.json'), 'utf8')) as {
      activities: { id: string }[];
    };
    const activityIds = boards.activities.map(a => a.id);
    expect(activityIds.length).toBeGreaterThan(0);
    for (const id of activityIds) {
      expect(PLAN_ROWS[id]).toBeDefined();
    }
    const activitySet = new Set(activityIds);
    // A candidate row has a stage before it joins the boards (an order must name every board row, so it joins with the
    // next stored seed): plan-stages.ts PLAN_CANDIDATE_ROWS.
    expect(Object.keys(PLAN_ROWS).filter(k => k !== START_ROW && !activitySet.has(k) && !PLAN_CANDIDATE_ROWS.has(k))).toEqual([]);
    for (const id of PLAN_CANDIDATE_ROWS) expect(activitySet.has(id)).toBe(false);
  });

  test('ported save assertions are wired onto PlanRouteSegment and enforce all seven invariants', () => {
    // One segment for each row: a session segment checks each row's saves in run-module.ts practiceSession.
    const segById = new Map(planRouteSegments({ perRow: true }).map(s => [s.id, s]));
    for (const id of ['smith-15-unlock', 'fm-30-unlock', 'knight-coins', 'thieve-knights', 'wc-3t-draynor', 'fm-willows']) {
      expect(typeof segById.get(id)?.checkSaves).toBe('function');
    }

    const checkOf = (id: string) => {
      const spec = PLAN_ROWS[id];
      if (!spec || !('checkSaves' in spec) || !spec.checkSaves) throw new Error(`missing checkSaves for ${id}`);
      return spec.checkSaves;
    };

    const fm30 = checkOf('fm-30-unlock');
    expect(() => fm30(makeSave(), makeSave({ skills: { 11: 30 } }), '')).not.toThrow();
    expect(() => fm30(makeSave(), makeSave({ skills: { 11: 29 } }), '')).toThrow(/Firemaking 29/);

    const coins = checkOf('knight-coins');
    expect(() => coins(makeSave({ bank: [{ id: 995, count: 915 }] }), makeSave({ pack: [{ id: 995, count: 1294 }], bank: [{ id: 995, count: 615 }] }), '')).not.toThrow();
    expect(() => coins(makeSave({ bank: [{ id: 995, count: 915 }] }), makeSave({ pack: [{ id: 995, count: 1499 }] }), '')).toThrow(/1499 coins/);
    expect(() => coins(makeSave({ bank: [{ id: 995, count: 1600 }] }), makeSave({ bank: [{ id: 995, count: 1600 }] }), '')).toThrow(/before 1600/);

    const wc = checkOf('wc-3t-draynor');
    const wcSpec = PLAN_ROWS['wc-3t-draynor'] as { steps: { text: string }[] };
    const inBurnMode = wcSpec.steps.some(s => /\bWC_BURN_TARGET=\d+\b/.test(s.text));
    const minWillows = inBurnMode ? 145 : 440;
    expect(() => wc(makeSave(), makeSave({ skills: { 8: 99 }, bank: [{ id: 1519, count: minWillows }] }), '')).not.toThrow();
    expect(() => wc(makeSave(), makeSave({ skills: { 8: 99 }, bank: [{ id: 1519, count: minWillows - 1 }] }), '')).toThrow(/willows banked/);
    expect(() => wc(makeSave(), makeSave({ skills: { 8: 98 }, bank: [{ id: 1519, count: minWillows }] }), '')).toThrow(/Woodcutting 98/);

    const fm99 = checkOf('fm-willows');
    expect(() => fm99(makeSave(), makeSave({ skills: { 11: 99 } }), '')).not.toThrow();
    expect(() => fm99(makeSave(), makeSave({ skills: { 11: 98 } }), '')).toThrow(/Firemaking 98/);

    const dragon = checkOf('dragon-slayer');
    expect(() => dragon(makeSave(), makeSave({ z: 3200 }), '')).not.toThrow();
    expect(() => dragon(makeSave(), makeSave({ z: 6400 }), '')).toThrow(/underground/);
  });

  test('every planner row is wired into ironman-plan-stages with 0 GAP rows', () => {
    expect(planGaps()).toEqual([]);
    expect(IRONMAN_PLAN_STAGES.segments.flatMap(s => s.rows ?? [s.id])).toEqual(planStages().map(s => s.args![1]!));
  });

  test('retired --plan guide sweep and loop files are deleted from scripts/ironman-live-run', () => {
    const dir = join(ROOT, 'scripts/ironman-live-run');
    const retired = readdirSync(dir).filter(f => /^(?:sweep.*-live|loop-.*-live)\.ts$/.test(f));
    expect(retired).toEqual([]);
  });
});
