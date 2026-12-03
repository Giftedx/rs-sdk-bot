// Routes run as chains of segments by scripts/measure/route-chain.ts. Each segment is a bench case
// `extra:route:<route>:<nn>-<id>`. The chain starts each segment from the exact logout save of the one before. Run alone,
// a segment starts from its preset, which only approximates that state. The cases are `known`, so the default bench
// suite skips them and the chain runs them with BENCH_ALL=1.
import type { BenchCase } from './bench-case-types';

export type RouteSegment = {
  id: string;
  script: string;
  args: string[];
  pass: (stdout: string) => boolean;
  timeoutMs?: number;
  // The preset used when the segment is run alone (the chain ignores it).
  preset?: string;
  // What the segment is for: the useful outcome it must leave in the save.
  goal: string;
};

export type Route = {
  name: string;
  // An empty start is a brand-new account (the engine's Tutorial Island start); otherwise a preset name.
  start: 'new-account';
  rules: string;
  segments: RouteSegment[];
};

const ok = (s: string) => /^RESULT ok/m.test(s);
const cookJobOk = (s: string) => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s);

// Strict solo Ironman: one account, no trades, no helper or giver accounts, no Grand Exchange; shops, ground items and
// its own gathering only. The order follows Sweep 1 of docs/plans/rs-sdk(LostCityRev289_25xXP)Autonomous-Ironman-Master-Guide.md
// as far as self-supplied workers exist (issue #1704 lists the rest).
export const IRONMAN_STRICT: Route = {
  name: 'ironman-strict',
  start: 'new-account',
  rules: 'solo: no trades, no helper accounts, no Grand Exchange',
  segments: [
    { id: 'start', script: 'scripts/route/strict-start.ts', args: [], pass: ok, timeoutMs: 120_000, goal: 'tutorial skipped; the account stands where the skip lands' },
    { id: 'cook', script: 'scripts/aio-quester.ts', args: ['cook-job', 'CAP=3000', 'COOK_ROUTE_CHECKPOINT=1'], pass: cookJobOk, timeoutMs: 700_000, goal: "Cook's Assistant complete, ingredients gathered solo" },
    { id: 'hetty', script: 'scripts/aio-quester.ts', args: ['cook-job', 'hetty', 'CAP=6000', 'HETTY_ROUTE_CHECKPOINT=1'], pass: cookJobOk, timeoutMs: 700_000, goal: "Witch's Potion complete, ingredients gathered solo" },
  ],
};

const IRONMAN_SWEEP1_PREFIX: Route = {
  name: 'ironman-sweep1-prefix',
  start: IRONMAN_STRICT.start,
  rules: IRONMAN_STRICT.rules,
  segments: [
    ...IRONMAN_STRICT.segments.slice(0, 2),
    {
      id: 'sheep', script: 'scripts/measure/ironman-sheep-proof.ts', args: ['{save}', '--bank-starter-kit'],
      pass: s => /^RESULT ok ironman-sheep /m.test(s) && (s.match(/^LOGOUT logged-out\r?$/gm) ?? []).length === 2,
      timeoutMs: 300_000, goal: 'Sheep Shearer complete, four balls retained, starter kit banked or held',
    },
  ],
};

function rimmingtonComparison(tool: 'banked' | 'carried'): Route {
  return {
    name: `ironman-rimmington-${tool}`,
    start: IRONMAN_STRICT.start,
    rules: IRONMAN_STRICT.rules,
    segments: [
      ...IRONMAN_STRICT.segments.map(segment =>
        segment.id === 'hetty' && tool === 'carried'
          ? { ...segment, args: segment.args.map(arg => arg === 'HETTY_ROUTE_CHECKPOINT=1' ? 'HETTY_ROUTE_CHECKPOINT=carry-pickaxe' : arg) }
          : segment),
      {
        id: 'rimmington', script: 'scripts/measure/ironman-rimmington-proof.ts', args: ['{save}', tool],
        pass: s => /^RESULT ok ironman-rimmington /m.test(s) && (s.match(/^LOGOUT logged-out\r?$/gm) ?? []).length === 1,
        timeoutMs: 300_000, goal: '6 clay, 4 copper and 4 iron mined at Rimmington with the inherited bronze pickaxe',
      },
    ],
  };
}

const RIMMINGTON_BANKED = rimmingtonComparison('banked');
const RIMMINGTON_CARRIED = rimmingtonComparison('carried');

export const ROUTES: Readonly<Record<string, Route>> = {
  [IRONMAN_STRICT.name]: IRONMAN_STRICT,
  [IRONMAN_SWEEP1_PREFIX.name]: IRONMAN_SWEEP1_PREFIX,
  [RIMMINGTON_BANKED.name]: RIMMINGTON_BANKED,
  [RIMMINGTON_CARRIED.name]: RIMMINGTON_CARRIED,
};

export const segmentKey = (route: Route, i: number) => `extra:route:${route.name}:${String(i).padStart(2, '0')}-${route.segments[i]!.id}`;

export function routeCases(): BenchCase[] {
  return Object.values(ROUTES).flatMap(route => route.segments.map((seg, i) => ({
    key: segmentKey(route, i), script: seg.script, preset: seg.preset ?? 'fresh_lumbridge', scriptArgs: seg.args, pass: seg.pass,
    timeoutMs: seg.timeoutMs, known: 'route segment: scripts/measure/route-chain.ts runs it from the previous segment\'s save',
  })));
}
