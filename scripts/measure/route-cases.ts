// Routes run as chains of segments by scripts/measure/route-chain.ts. Each segment is a bench case
// `extra:route:<route>:<nn>-<id>`. The chain starts each segment from the exact logout save of the one before. Run alone,
// a segment starts from its preset, which only approximates that state. The cases are `known`, so the default bench
// suite skips them and the chain runs them with BENCH_ALL=1.
import type { BenchCase } from './bench-case-types';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { planRouteSegments, rowCutOf } from './ironman-plan-route';

export type RouteSegment = {
  id: string;
  // The plan rows the segment plays in one login, in order (ironman-plan-route.ts); a segment without rows is one row.
  rows?: string[];
  script: string;
  args: string[];
  pass: (stdout: string) => boolean;
  // Every row ended, but the account had to leave a fight or died and came back: the chain goes on, and the route is not green.
  finished?: (stdout: string) => boolean;
  checkSaves?: (before: PracticeSave, after: PracticeSave, stdout: string) => void;
  timeoutMs?: number;
  // The preset used when the segment is run alone (the chain ignores it).
  preset?: string;
  // Co-op partners that log in beside the route account from their own presets (Shield of Arrav's other gang).
  companions?: BenchCase['companions'];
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

// The live stage plan of the planner's optimized order (scripts/ironman-live-run/plan-stages.ts) on practice: each
// segment runs the rows of one live-runner login in one session and passes on the receipt of each row; the route ends
// before the first gap row.
export const IRONMAN_PLAN_STAGES: Route = {
  name: 'ironman-plan-stages',
  start: 'new-account',
  rules: 'solo: no trades, no helper accounts, no Grand Exchange',
  segments: planRouteSegments(),
};

export const ROUTES: Readonly<Record<string, Route>> = {
  [IRONMAN_PLAN_STAGES.name]: IRONMAN_PLAN_STAGES,
};

export const segmentKey = (route: Route, i: number) => `extra:route:${route.name}:${String(i).padStart(2, '0')}-${route.segments[i]!.id}`;

// The rows a chain run plays: route-chain.ts --from and --to. It gives them to its bench children in ROUTE_CHAIN_FROM and
// ROUTE_CHAIN_TO, which no case hash reads (bench-exec.ts isHashableEnvKey): the segment arguments carry the span.
export type ChainSpan = { from?: string; to?: string };

export const envSpan = (env: Readonly<Record<string, string | undefined>> = process.env): ChainSpan =>
  ({ ...(env.ROUTE_CHAIN_FROM ? { from: env.ROUTE_CHAIN_FROM } : {}), ...(env.ROUTE_CHAIN_TO ? { to: env.ROUTE_CHAIN_TO } : {}) });

/**
 * The segments of `route` that a chain run plays under `env`. The Ironman plan plays the span as one live-runner
 * invocation: one segment for each login. IRONMAN_AUDIT_SAVES=1 (the stage audit and the stage probe) plays the whole
 * plan one row at a time, and IRONMAN_SESSION_CHAIN=1 (the session rehearsal) gives the partner rows staged partners.
 * PRACTICE_CUT_TICK stops each row of that audit part-way (route-chain.ts --cut-tick). PRACTICE_DROPS=<seed>[:<ticks>]
 * or =<tick>+<ticks alone>,... plays each login of a chain with lost connections, and <row>@<tick>! in that list with one
 * death (cut-row.ts --drops).
 */
export function chainRoute(route: Route, span: ChainSpan = {}, env: Readonly<Record<string, string | undefined>> = process.env): Route {
  if (route.name !== IRONMAN_PLAN_STAGES.name) return route;
  const audit = env.IRONMAN_AUDIT_SAVES === '1';
  return { ...route, segments: planRouteSegments({ perRow: audit, staged: audit || env.IRONMAN_SESSION_CHAIN === '1', ...(audit ? { cut: rowCutOf(env) } : { ...span, ...(env.PRACTICE_DROPS ? { drops: env.PRACTICE_DROPS } : {}) }) }) };
}

/** The index of the segment that plays `row`, or with `starts` of the segment that starts at `row`; -1 when none does. */
export const segmentOfRow = (route: Route, row: string, starts = false): number =>
  route.segments.findIndex(s => (starts ? (s.rows?.[0] ?? s.id) === row : (s.rows ?? [s.id]).includes(row)));

export function routeCases(): BenchCase[] {
  const span = envSpan();
  return Object.values(ROUTES).map(r => chainRoute(r, span)).flatMap(route => route.segments.map((seg, i) => ({
    key: segmentKey(route, i), script: seg.script, preset: seg.preset ?? 'fresh_lumbridge', scriptArgs: seg.args, pass: seg.pass,
    timeoutMs: seg.timeoutMs, ...(seg.companions ? { companions: seg.companions } : {}), known: 'route segment: scripts/measure/route-chain.ts runs it from the previous segment\'s save',
  })));
}
