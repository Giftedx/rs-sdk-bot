// Validate Ironman stage probe arguments before dispatch and checkpoint download.
// The launcher and runner share the allowed settings without loading the route table or engine.

export const PROBE_SETS = /^(?:IRONMAN_ELIGIBLE=1|ROUTE_PLAN_DELAY_MS=\d{1,5})$/;
export const probeSetsOk = (sets: readonly string[]) => sets.every(s => PROBE_SETS.test(s));

// The syntax parser also handles historical runs with other settings.
export function parseProbeArgs(args: string) {
  const match = /^--probe ([a-z0-9-]+(?:\.\.[a-z0-9-]+)?) --hydrate-run ([1-9]\d{0,11})((?: --set [A-Z][A-Z0-9_]*=[A-Za-z0-9_.-]+)*)(?: --goods ([a-f0-9]{8}))?$/.exec(args.trim());
  if (!match) throw Error('expected --probe <stage> --hydrate-run <traced run id> [--set KEY=value ...]');
  return { id: match[1]!, run: match[2]!, sets: match[3]!.split(' --set ').filter(Boolean), ...(match[4] ? { goods: match[4] } : {}) };
}

export function parseHostedProbe(args: string) {
  const probe = parseProbeArgs(args);
  if (!probeSetsOk(probe.sets))
    throw Error('A probe accepts only --set IRONMAN_ELIGIBLE=1 and --set ROUTE_PLAN_DELAY_MS=<1 to 5 digits>');
  return probe;
}
