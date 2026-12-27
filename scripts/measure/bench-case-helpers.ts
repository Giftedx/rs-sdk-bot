// Shared fixture caches and assertion predicates for modular AIO bench case manifests.
import { kitItems as rawKitItems, kitSkills as rawKitSkills, kitVarps as rawKitVarps, levelsBeforeRoute as rawLevelsBeforeRoute } from '../../packages/planner/src/pk-kits';
import type { SaveConfig } from '../../packages/practice/src/presets';
import type { BenchCase } from './bench-case-types';
import { certId } from '../../packages/core/src/obj-pack';

/** The bank holds the player's pebble. A helper brings only tradeable items, with duplicate runes in one stack. */
export function slayerDelivery(whip: boolean) {
  const items = (pairs: number[][]) => pairs.map(([id, count]) => ({ id: id!, count: count! }));
  const swamp = items([[1351,1],[946,1],[2434,2],[379,6],[563,2],[556,6],[557,2]]);
  // The whip route returns to Varrock for its weapon after Entrana. The dagger route starts Slayer at the shed.
  if (whip) swamp.push(...items([[563,1],[556,3],[554,1]]));
  const key = whip ? items([[4151,1],[1725,1],[563,2],[556,6],[555,1],[554,1],[385,8]]) : [];
  const stock = items([[995,15000],[563,120],[556,600],[555,120],[557,120],[554,120],[385,60],[145,24],
    ...(whip ? [[1540,1],[157,24],[3853,8]] : [[1231,1],[1725,1],[157,6],[2440,5]])]);
  const merge = (rows: typeof stock) => {
    const counts = new Map<number, number>();
    for (const { id, count } of rows) counts.set(id, (counts.get(id) ?? 0) + count);
    return Array.from(counts, ([id, count]) => ({ id, count }));
  };
  const bank = merge([...stock, ...key, ...swamp]);
  const offer = bank.map(({ id, count }) => ({ id: count > 1 ? certId(id) : id, count }));
  return { bank, offer, key, swamp: merge(swamp) };
}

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

/** The same case with a live stop at each logged-in tick, and the step started again (scripts/measure/cut-step.ts). For a
 *  case of scripts/chain.ts with one step, `pass` reads the lines of that step. */
export const stoppedAt = (c: BenchCase, ticks: readonly number[], pass: (s: string) => boolean = c.pass): BenchCase[] => ticks.map(tick => ({
    ...c, key: `${c.key}-stop-${tick}`, script: 'scripts/measure/cut-step.ts',
    scriptArgs: [String(tick), c.script === 'scripts/chain.ts' ? c.scriptArgs[0]! : `${c.script} -- ${c.scriptArgs.join(' ')}`],
    pass: (s: string) => pass(s) && /^RESULT ok cut-step /m.test(s), output: /"ticks":(\d+)/,
}));

/** The log of a stop case with the lines of its first entry as that entry printed them (cut-row.ts firstEntryLine). A
 *  condition on what the step did reads these. The stop itself makes the first entry print failures too. */
export const bothEntries = (s: string): string => s.replace(/^CUT1\| /gm, '');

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

/** The permanent coord and boolean varps. The engine starts them at -1, and a generated save holds 0: without these
 *  seeds the second login of a fixture reads other values than the first. */
export const NATIVE_NULL_VARPS: Readonly<Record<number, number>> = { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1 };

/** A preset with the null varps and full special energy (varp 300 at 1000). A varp of the preset wins. */
export const agilityFixturePreset = (preset: SaveConfig): SaveConfig =>
  ({ ...preset, varps: { ...NATIVE_NULL_VARPS, 300: 1000, ...preset.varps } });

/** The levels, stock and position of a live account at the far entry of the Firemaking order, with no combat, access or
 *  movement unlock added. */
export const FIREMAKING_ORDER_PRESET: SaveConfig = {
  position: { x: 2863, z: 3428, level: 0 },
  skills: { Attack: 2, Defence: 1, Strength: 1, Hitpoints: 10, Woodcutting: 99, Fletching: 99 },
  varps: { ...NATIVE_NULL_VARPS, 300: 1000 },
  inventory: [{ id: 995, count: 80 }, ...Array.from({ length: 3 }, () => ({ id: 1933, count: 1 }))],
  bank: [
    [995, 19895], [590, 1], [303, 1], [1925, 1], [1931, 1], [1265, 1], [1205, 1], [1277, 1], [1171, 1], [841, 1], [882, 25],
    [556, 25], [558, 15], [555, 6], [557, 4], [559, 2], [52, 100], [314, 100], [53, 195], [1521, 25], [1777, 45], [845, 955],
    [946, 1], [1351, 1], [2309, 1], [315, 1], [1511, 5074],
  ].map(([id, count]) => ({ id: id!, count: count! })),
};
