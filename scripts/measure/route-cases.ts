// Routes run as chains of segments by scripts/measure/route-chain.ts. Each segment is a bench case
// `extra:route:<route>:<nn>-<id>`. The chain starts each segment from the exact logout save of the one before. Run alone,
// a segment starts from its preset, which only approximates that state. The cases are `known`, so the default bench
// suite skips them and the chain runs them with BENCH_ALL=1.
import type { BenchCase } from './bench-case-types';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { planRouteSegments } from './ironman-plan-route';

export type RouteSegment = {
  id: string;
  script: string;
  args: string[];
  pass: (stdout: string) => boolean;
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
// segment runs a row's live stage module and passes on its receipt; the route ends before the first gap row.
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

export function routeForSessions(route: Route, carry: boolean, staged = carry): Route {
  return (carry || staged) && route.name === IRONMAN_PLAN_STAGES.name ? { ...route, segments: planRouteSegments(carry, staged) } : route;
}

export function routeCases(): BenchCase[] {
  const carry = process.env.IRONMAN_SESSION_CHAIN === '1';
  return Object.values(ROUTES).map(r => routeForSessions(r, carry, carry || process.env.IRONMAN_AUDIT_SAVES === '1')).flatMap(route => route.segments.map((seg, i) => ({
    key: segmentKey(route, i), script: seg.script, preset: seg.preset ?? 'fresh_lumbridge', scriptArgs: seg.args, pass: seg.pass,
    timeoutMs: seg.timeoutMs, ...(seg.companions ? { companions: seg.companions } : {}), known: 'route segment: scripts/measure/route-chain.ts runs it from the previous segment\'s save',
  })));
}
