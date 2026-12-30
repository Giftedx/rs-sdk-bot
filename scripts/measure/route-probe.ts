// Validate Ironman stage probe arguments before dispatch and checkpoint download.
// The launcher and runner share the allowed settings without loading the route table or engine.

export const PROBE_SETS = /^(?:IRONMAN_ELIGIBLE=1|ROUTE_PLAN_DELAY_MS=\d{1,5}|SIM_DROP_EVERY=\d{2,5}|SIM_LIVE_SHELVES=1|SIM_LIVE_CROWD=1|SIM_LATE_CLICKS=(?:[01]|0\.\d{1,4})|SIM_LIVE_DOORS=(?:1|hard)|PRACTICE_HUNTER_AT=\d{1,5})$/;
export const probeSetsOk = (sets: readonly string[]) => sets.every(s => PROBE_SETS.test(s));

// The syntax parser also handles historical runs with other settings.
export function parseProbeArgs(args: string) {
  const match = /^--probe ([a-z0-9-]+(?:\.\.[a-z0-9-]+)?) --hydrate-run ([1-9]\d{0,11})((?: --set [A-Z][A-Z0-9_]*=[A-Za-z0-9_.-]+)*)(?: --goods ([a-f0-9]{8}))?$/.exec(args.trim());
  if (!match) throw Error('expected --probe <stage> --hydrate-run <traced run id> [--set KEY=value ...]');
  return { id: match[1]!, run: match[2]!, sets: match[3]!.split(' --set ').filter(Boolean), ...(match[4] ? { goods: match[4] } : {}) };
}

/** Why the saved run cannot start these seeds: it holds one rehearsal for each seed that it played, until GitHub deletes it. */
export function unsavedSeeds(run: string, seeds: string, artifacts: readonly { name: string; expired: boolean }[]): string | undefined {
  const held = new Set(artifacts.flatMap(a => (a.expired ? [] : /^(?:probe-inputs|route-chain)-ironman-plan-stages-s(\d+)-[a-f0-9]{40}$/.exec(a.name)?.[1] ?? [])));
  const missing = seeds.split(',').filter(seed => !held.has(seed));
  if (missing.length) return `run ${run} holds no save of seed ${missing.join(', ')}. It holds ${held.size ? `seed ${[...held].sort((a, b) => Number(a) - Number(b)).join(', ')}` : 'no save at all'}.`;
}

export function parseHostedProbe(args: string) {
  const probe = parseProbeArgs(args);
  if (!probeSetsOk(probe.sets))
    throw Error('A probe accepts only --set IRONMAN_ELIGIBLE=1, --set ROUTE_PLAN_DELAY_MS=<1 to 5 digits>, --set SIM_DROP_EVERY=<ticks>, --set SIM_LIVE_SHELVES=1, --set SIM_LIVE_CROWD=1, --set SIM_LATE_CLICKS=<0, 1 or a share>, --set SIM_LIVE_DOORS=<1 or hard> and --set PRACTICE_HUNTER_AT=<tick>');
  return probe;
}
