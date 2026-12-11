// Shared fixture caches and assertion predicates for modular AIO bench case manifests.
import { kitItems as rawKitItems, kitSkills as rawKitSkills, kitVarps as rawKitVarps, levelsBeforeRoute as rawLevelsBeforeRoute } from '../../packages/planner/src/pk-kits';
import type { BenchCase } from './bench-case-types';

export const ok = (s: string) => /^RESULT ok\b/m.test(s);

export const wears = (s: string, ids: number[]) => {
  const worn = /worn=\[([^\]]*)\]/.exec(s)?.[1]?.split(',').map(Number) ?? [];
  return ids.every(id => worn.includes(id));
};

export const loggedOutOnce = (s: string) => {
  const lines = s.match(/^LOGOUT .*$/gm) ?? [];
  return lines.length === 1 && lines[0]!.trim() === 'LOGOUT logged-out';
};

export const skiller = (skill: string, method: string, preset: string, args: string[] = [], extra: Partial<BenchCase> = {}): BenchCase =>
  ({ key: `skiller:${skill}:${method}`, script: 'scripts/aio-skiller.ts', preset, scriptArgs: [skill, method, ...args], pass: ok, ...extra });

const kitItemsCache = new Map<string, ReturnType<typeof rawKitItems>>();
export const kitItems = (kit: string): ReturnType<typeof rawKitItems> => {
  let tpl = kitItemsCache.get(kit);
  if (!tpl) { tpl = rawKitItems(kit); kitItemsCache.set(kit, tpl); }
  return {
    equipment: tpl.equipment.map(e => ({ ...e })),
    inventory: tpl.inventory.map(i => ({ ...i })),
  };
};

const kitSkillsCache = new Map<string, ReturnType<typeof rawKitSkills>>();
export const kitSkills = (kit: string): ReturnType<typeof rawKitSkills> => {
  let tpl = kitSkillsCache.get(kit);
  if (!tpl) { tpl = rawKitSkills(kit); kitSkillsCache.set(kit, tpl); }
  return { ...tpl };
};

const kitVarpsCache = new Map<string, ReturnType<typeof rawKitVarps>>();
export const kitVarps = (kit: string): ReturnType<typeof rawKitVarps> => {
  let tpl = kitVarpsCache.get(kit);
  if (!tpl) { tpl = rawKitVarps(kit); kitVarpsCache.set(kit, tpl); }
  return { ...tpl };
};

const levelsBeforeRouteCache = new Map<string, ReturnType<typeof rawLevelsBeforeRoute>>();
export const levelsBeforeRoute = (kit: string): ReturnType<typeof rawLevelsBeforeRoute> => {
  let tpl = levelsBeforeRouteCache.get(kit);
  if (!tpl) { tpl = rawLevelsBeforeRoute(kit); levelsBeforeRouteCache.set(kit, tpl); }
  return { ...tpl };
};
