// PvP bench cases and fixtures (spar, gang, army, team, roam, hunt, escort, squad).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SaveConfig } from '../../packages/practice/src/presets';
import { CLONE_NAMES, cloneProfileName, cloneSpec, pooledProfile, type CloneMode, type CloneName } from '../../packages/workers/src/pvp/pk-gang-clone';
import { KITS } from '../../packages/planner/src/pk-kits';
import { itemId } from '../../packages/core/src/pk-kits/model';
import { DUEL_BUILDS, DUEL_PRAY } from '../../packages/workers/src/pvp/duel-book';
import { ARMY_TARGET_KIT, armyPlanKits } from '../../packages/core/src/pk-kits/kits';
import type { BenchCase } from './bench-case-types';
import { kitItems, kitSkills, kitVarps, ok } from './bench-case-helpers';
import { run1Fidelity } from './pk-gang-run1';

const armyEnv = () => [
  'ARMY_PROFILE', 'ARMY_OPTS', 'OPEN_TOGETHER', 'VOLLEY', 'VOLLEY_TICKS', 'FREEZE_STAGGER', 'FREEZE_SHARE',
  'BURST_HOLD', 'OPEN_FREEZE', 'OPEN_RANGE', 'OPEN_TICKS', 'LEADER_SPEC', 'STUN_SHARE', 'LEADER_CAP',
  'TARGET_PROFILE', 'TARGET_OPTS', 'TARGET_SIGHT', 'TARGET_SIGHT_DELAY', 'ARMY_TRACE', 'FOLLOW_TARGET',
  'PACE', 'OPEN_ON_RUN',
].flatMap(k => (process.env[k] ? [`${k}=${process.env[k]}`] : []));

const wearKit = (cfg: SaveConfig, kit?: string): SaveConfig =>
  (kit ? { ...cfg, equipment: kitItems(kit).equipment, varps: { ...cfg.varps, ...kitVarps(kit) } } : cfg);

export const sparFixture = (
  x: number,
  z = 3555,
  o: { food?: number; glory?: boolean; teleport?: boolean; potions?: boolean; god?: boolean; noDragonSlayer?: boolean; teleBlock?: boolean } = {},
): SaveConfig => ({
  position: { x, z, level: 0 },
  skills: { Attack: 99, Strength: 99, Defence: 99, Ranged: 99, Magic: 99, Prayer: 99, Hitpoints: 99 },
  varps: o.god ? { 147: 6, 176: 10, 300: 1000, 267: 8, 270: 99 } : o.noDragonSlayer ? { 147: 6, 300: 1000 } : { 147: 6, 176: 10, 300: 1000 },
  equipment: [[1163, 0], [o.god ? 2414 : 1052, 1], [1712, 2], [1231, 3], [1127, 4], [1201, 5], [1079, 7], [2577, 10], [892, 13]]
    .map(([id, slot]) => ({ id: id!, count: id === 892 ? 300 : 1, slot: slot! })),
  inventory: [
    { id: o.god ? 2417 : 1401, count: 1 },
    ...(o.god ? [{ id: 554, count: 400 }] : []),
    { id: 861, count: 1 }, { id: 556, count: 500 }, { id: 565, count: 100 }, { id: 557, count: 200 }, { id: 555, count: 200 }, { id: 561, count: 100 },
    { id: 2434, count: 1 }, { id: 2434, count: 1 },
    ...(o.glory ? [{ id: 1712, count: 1 }] : []),
    ...(o.teleBlock ? [563, 562, 560].map(id => ({ id, count: 20 })) : []),
    ...(o.teleport ? [{ id: 563, count: 2 }, { id: 554, count: 2 }] : []),
    ...(o.potions || o.god ? [{ id: 2436, count: 1 }, { id: 2440, count: 1 }, { id: 2444, count: 1 }] : []),
    ...Array.from({ length: o.food ?? (o.god ? 14 : o.potions ? 15 : 18) }, () => ({ id: 385, count: 1 })),
  ],
});

export const LEAGUE: readonly { kit: string; profile: string }[] = [
  { kit: 'tribrid-pots', profile: 'base' },
  { kit: 'tribrid-pots', profile: 'reader' },
  { kit: 'tribrid-lean', profile: 'reader-mix' },
  { kit: 'melee', profile: 'base' },
  { kit: 'hybrid', profile: 'base' },
  { kit: 'ranger', profile: 'base' },
  { kit: 'mage', profile: 'base' },
  { kit: 'tribrid-food', profile: 'spec-mid' },
];

export const BUILD_BRACKETS: Readonly<Record<string, readonly string[]>> = {
  pure: ['pure-dds', 'pure-dds-msb', 'pure-r2h', 'pure-hally', 'pure-ranger', 'pure-mage', 'pure-tribrid', 'pure-pray'],
  def: ['rune-pure', 'zerker', 'dragon', 'range-tank', 'mage-tank', 'pure-pray', 'pure-ranger', 'pure-dds-msb'],
};

export const BUILD_CASE_PAIRS = 14;

const buildPairs = (
  brackets: Readonly<Record<string, readonly string[]>>,
  known: ReadonlySet<string> = new Set(),
): readonly (readonly [string, string])[] => {
  const bulk = (kit: string) => { const s = kitSkills(kit); return s.Defence! + s.Hitpoints! + 4 * KITS[kit]!.food; };
  const pairs = new Map<string, [string, string]>();
  for (const kits of Object.values(brackets)) {
    kits.forEach((a, i) => kits.slice(i + 1).forEach(b => {
      const key = [a, b].sort().join(':');
      if (!known.has(key)) pairs.set(key, [a, b]);
    }));
  }
  return [...pairs.values()]
    .sort((x, y) => bulk(x[0]) + bulk(x[1]) - bulk(y[0]) - bulk(y[1]) || x.join().localeCompare(y.join()))
    .map((pair, i) => (i % 2 ? [pair[1], pair[0]] as const : pair));
};

export const BUILD_PAIRS = buildPairs(BUILD_BRACKETS);

export const BUILD_BRACKETS_2: Readonly<Record<string, readonly string[]>> = {
  pure: ['pure-scim', 'pure-dlong', 'pure-knives', 'pure-pray31', 'pure-god', 'pure-pray', 'pure-dds-msb', 'pure-ranger'],
  def: ['addy-pure', 'def50', 'tank-range', 'pure-max', 'dragon', 'zerker', 'rune-pure', 'pure-pray'],
  low: ['baby-pure', 'low-ranger', 'low-mage', 'low-addy'],
  top: ['tank-range', 'dragon', 'tribrid-pots', 'tribrid'],
};

export const BUILD_PAIRS_2 = buildPairs(BUILD_BRACKETS_2, new Set(BUILD_PAIRS.map(p => [...p].sort().join(':'))));

const SPEC = { kit: [itemId('dragon_dagger_p')], bar: 'combat_stabsword:specbar', cost: 250, style: 'melee' } as const;
/** The candidates for the fight options of a duel, each read against `same`. */
const DUEL_OPTIONS: Readonly<Record<string, object>> = {
  same: {}, 'reserve-0': { specReserve: 0 }, 'spec-any': { specReserve: 0, spec: { ...SPEC, below: 1 } }, 'spec-45': { specReserve: 0, spec: { ...SPEC, below: 0.45 } },
  'eat-40': { eatAt: 40 }, 'eat-45': { eatAt: 45 }, 'eat-55': { eatAt: 55 }, 'eat-60': { eatAt: 60 },
  'melee-first': { rotation: ['melee', 'ranged'] }, 'melee-twice': { rotation: ['melee', 'melee', 'ranged'] }, 'melee-only': { rotation: ['melee'] },
  'by-armour': { styleByArmour: true, mixStyles: false }, 'no-mix': { mixStyles: false }, 'no-adapt': { adaptStyles: false }, 'no-counter': { counterRead: false },
  'no-defence-prayer': { defencePrayer: false }, 'offensive-flick': { offensiveFlick: true }, 'no-flick': { prayerFlick: false }, 'restore-5': { restorePrayerAt: 5 },
  'stand-off-2': { standOff: 2 }, 'accurate': { meleeStyle: 0 }, 'snap-2': { snapLead: 2 },
};

const MELEE = { rotation: ['melee'] }, MAGIC = { rotation: ['magic'] }, BOW = { rotation: ['ranged'] };
const longbow = (below: number) => ({ specReserve: 0, spec: { kit: [itemId('magic_longbow')], bar: 'combat_bow:specbar', cost: 350, below, style: 'ranged' } });
const whipSpec = { spec: { kit: [itemId('abyssal_whip')], bar: 'combat_whip:specbar', cost: 500, below: 0.65, style: 'melee' } };
const PRAY = DUEL_PRAY;
/** name -> [kit, fight options] of a whole duel build. */
const BOOK = Object.fromEntries(DUEL_BUILDS.map(b => [b.name, b]));
const SPAR_BUILDS: Readonly<Record<string, readonly [string, object]>> = {
  same: ['duel-verac-food', {}], 'verac-melee': ['duel-verac-food', MELEE], 'verac-nospec': ['duel-verac-food-nospec', MELEE], 'verac-recoil': ['duel-verac-recoil', MELEE],
  'verac-longbow': ['duel-verac-longbow', { ...MELEE, ...longbow(0.65) }], 'verac-longbow-any': ['duel-verac-longbow', { ...MELEE, ...longbow(1) }],
  'verac-maul-60': ['duel-verac-maul', { ...MELEE, maulFollow: 0.6, spec: undefined }], 'verac-maul-75': ['duel-verac-maul', { ...MELEE, maulFollow: 0.75, spec: undefined }],
  'whip-melee': ['duel-plate-food', MELEE], 'whip-whipspec': ['duel-plate-food', { ...MELEE, ...whipSpec }],
  'ahrim-blood': ['duel-ahrim-blood', { ...MAGIC, damageSpell: 12929 }], 'ahrim-ice': ['duel-ahrim-ice', { ...MAGIC, damageSpell: 12891 }],
  'ice-recoil': ['duel-ice-recoil', { ...MAGIC, damageSpell: 12891 }], 'ice-longbow': ['duel-ice-longbow', { ...MAGIC, damageSpell: 12891, ...longbow(1) }], 'ice-kite': ['duel-ahrim-ice', { ...MAGIC, damageSpell: 12891, kiteMelee: 4 }],
  sara: ['duel-sara', { ...MAGIC, damageSpell: 1190, charge: true }], ...Object.fromEntries(['dfs', 'kite', 'granite'].map(x => [`sara-${x}`, [`duel-sara-${x}`, { ...MAGIC, damageSpell: 1190, charge: true }] as [string, object]])), 'sara-mystic': ['duel-sara-mystic', { ...MAGIC, damageSpell: 1190, charge: true }],
  'hide-bow': ['duel-hide-bow', { ...BOW, ...longbow(1) }], 'hide-bow-rune': ['duel-hide-bow-rune', { ...BOW, ...longbow(1) }], 'karil-bow': ['duel-karil-bow', { ...BOW, ...longbow(1) }],
  'staff-blood': ['duel-staff-blood', { ...MAGIC, damageSpell: 12929 }], 'hide-blood': ['duel-hide-blood', { ...MAGIC, damageSpell: 12929 }],
};
const GUARDS: Readonly<Record<string, object>> = { 0: {}, 10: { mainStyle: 10 }, 15: { mainStyle: 15 }, 20: { mainStyle: 20 }, '10-60': { mainStyle: 10, mainShare: 0.6 }, '15-80': { mainStyle: 15, mainShare: 0.8 } };
const GUARD_RIVALS: Readonly<Record<string, readonly [string, object]>> = {
  melee: ['duel-verac-food', MELEE], bow: ['duel-verac-food', { rotation: ['ranged'], spec: undefined }], mix: ['duel-verac-food', {}], mage: ['duel-ahrim-blood', { ...MAGIC, damageSpell: 12929 }],
};
const DUEL_RIVALS: Readonly<Record<string, readonly [string, object]>> = {
  verac: ['duel-verac-food', MELEE], 'verac-bow': ['duel-verac-longbow', { ...MELEE, ...longbow(0.65) }], plate: ['duel-plate-nostaff', {}], ice: ['duel-ahrim-ice', { ...MAGIC, damageSpell: 12891 }], bow: ['duel-hide-bow', { ...BOW, ...longbow(1) }],
};

export const kitFixture = (kit: string, x: number, z = 3555): SaveConfig => ({
  position: { x, z, level: 0 },
  skills: kitSkills(kit),
  varps: kitVarps(kit),
  ...kitItems(kit),
});

export const GANG_EDGE = { x: 3087, z: 3522 };
const EDGE_BANK = [{ id: 385, count: 200 }, { id: 2436, count: 8 }, { id: 2440, count: 8 }, { id: 2444, count: 8 }, { id: 2442, count: 8 }, { id: 2448, count: 8 }, { id: 886, count: 2000 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 163, count: 8 }, { id: 175, count: 8 }];
const EDGE_BANK_SNARE = [...EDGE_BANK, { id: 557, count: 500 }, { id: 555, count: 500 }, { id: 561, count: 400 }];
const EDGE_BANK_TRIBRID = [...EDGE_BANK_SNARE, { id: 892, count: 2000 }, { id: 893, count: 2000 }, { id: 3144, count: 100 }, { id: 2434, count: 20 }, { id: 2436, count: 20 }, { id: 2440, count: 20 }, { id: 2442, count: 20 }, { id: 2444, count: 20 }, { id: 2448, count: 20 }, { id: 1712, count: 4 }, { id: 2550, count: 10 }, { id: 565, count: 400 }, { id: 554, count: 1000 }];
const EDGE_BANK_NOSPARE_ARROWS = EDGE_BANK_TRIBRID.filter(r => r.id !== 886 && r.id !== 892 && r.id !== 893);
const GANG_BANK = [{ id: 385, count: 200 }];
export const GANKER_POST = { x: 3078, z: 3640 };
export const GANG_STACK = { x: 3135, z: 3602 };

export const killReceiptsMatch = (s: string) => {
  const m = s.match(/^RESULT .*\bkills=(\d+) killReceipts=(\d+) receiptDomain=(\w+)/m);
  return !!m && m[1] === m[2] && m[3] === (m[1] === '0' ? 'none' : 'practice');
};

type Run1 = { members: { name: string; wear: { id: number; count: number; slot: number }[]; pack: { id: number; count: number }[] }[] };

const ESCORT_WALKER: SaveConfig = {
  position: { x: 2619, z: 3332, level: 0 },
  skills: { Attack: 70, Strength: 99, Defence: 60, Hitpoints: 99, Prayer: 52 },
  inventory: [],
  equipment: [{ id: 1333, count: 1, slot: 3 }],
  bank: [],
};

export const escortPass = (s: string) => {
  const line = s.match(/^RESULT .*$/gm)?.at(-1) ?? '';
  return /^RESULT ok escort gate=open /.test(line) && / walkerHits=0 /.test(line) && / walkerDied=false /.test(line) && / squadDied=0 /.test(line)
    && /ESCORT clear after \d+ ticks/.test(s);
};

const SHARK = 385, LOBSTER = 379, MAGIC_SHORTBOW = 861, IRON_ARROW = 884, ANTIPOISON_3 = 175;
const withPack = (c: BenchCase, n: number, change: (cfg: SaveConfig) => SaveConfig, members = n): BenchCase => ({
  ...c,
  presetConfig: change(c.presetConfig!),
  companions: c.companions!.map((comp, i) => (i < Math.min(n, members) - 1 ? { ...comp, presetConfig: change(comp.presetConfig!) } : comp)),
});
const lobsters = (cfg: SaveConfig): SaveConfig => ({ ...cfg, inventory: cfg.inventory!.map(i => (i.id === SHARK ? { ...i, id: LOBSTER } : i)) });
const noBow = (cfg: SaveConfig): SaveConfig => ({
  ...cfg,
  inventory: cfg.inventory!.map(i => (i.id === MAGIC_SHORTBOW ? { id: SHARK, count: 1 } : i)),
  equipment: cfg.equipment?.filter(e => e.id !== IRON_ARROW),
});
const withPackFrom = (c: BenchCase, n: number, change: (cfg: SaveConfig) => SaveConfig, from: number): BenchCase => ({
  ...c,
  presetConfig: from <= 0 ? change(c.presetConfig!) : c.presetConfig,
  companions: c.companions!.map((comp, i) => (i < n - 1 && i + 1 >= from ? { ...comp, presetConfig: change(comp.presetConfig!) } : comp)),
});
const noAntipoison = (cfg: SaveConfig): SaveConfig => ({ ...cfg, inventory: cfg.inventory!.filter(i => i.id !== ANTIPOISON_3) });
const foodForAntipoison = (cfg: SaveConfig): SaveConfig => {
  const inv = cfg.inventory!.filter(i => i.id !== ANTIPOISON_3);
  return { ...cfg, inventory: [...inv, ...Array.from({ length: Math.max(0, Math.min(4, 28 - inv.length)) }, () => ({ id: SHARK, count: 1 }))] };
};

export const bait3Plus1Fixture = (x: number, z: number): SaveConfig => ({
  position: { x, z, level: 0 },
  skills: kitSkills('tribrid-snare-dhide'),
  varps: { 147: 6, 172: 1, 300: 1000, 314: 80 },
  equipment: [
    { id: 2412, count: 1, slot: 1 },
    { id: 1727, count: 1, slot: 2 },
    { id: 1231, count: 1, slot: 3 },
    { id: 2503, count: 1, slot: 4 },
    { id: 2497, count: 1, slot: 7 },
    { id: 1495, count: 1, slot: 9 },
    { id: 3105, count: 1, slot: 10 },
    { id: 2550, count: 1, slot: 12 },
    { id: 892, count: 300, slot: 13 },
  ],
  inventory: [
    { id: 861, count: 1 },
    { id: 577, count: 1 },
    { id: 2448, count: 1 },
    { id: 557, count: 50 },
    { id: 555, count: 50 },
    { id: 561, count: 40 },
    { id: 563, count: 2 },
    { id: 556, count: 10 },
    ...Array.from({ length: 4 }, () => ({ id: 3144, count: 1 })),
    ...Array.from({ length: 15 }, () => ({ id: 385, count: 1 })),
  ],
});

export const teamBait3Plus1Pass = (s: string): boolean => {
  const line = s.match(/^RESULT ok team\b.*$/m)?.[0];
  if (!line || /NEVER_SKULL VIOLATION/.test(s)) return false;
  const wins = Number(/\bwins=(\d+)\b/.exec(line)?.[1] ?? 0);
  const diedA = Number(/\bdiedA=(\d+)\b/.exec(line)?.[1] ?? -1);
  const diedB = Number(/\bdiedB=(\d+)\b/.exec(line)?.[1] ?? 0);
  const skulledA = Number(/\bskulledA=(\d+)\b/.exec(line)?.[1] ?? -1);
  const weapons = Number(/\bweapons=(\d+)\b/.exec(line)?.[1] ?? 0);
  return wins >= 1 && diedA === 0 && skulledA === 0 && diedB >= 20 && weapons >= 10;
};

const atBank = (c: BenchCase, post: { x: number; z: number }): BenchCase => {
  const move = (cfg?: SaveConfig) => (cfg?.position && cfg.position.x === post.x + 2 && cfg.position.z === post.z ? { ...cfg, position: { x: 3094, z: 3491, level: 0 } } : cfg);
  return {
    ...c,
    presetConfig: move(c.presetConfig),
    scriptArgs: [...(c.scriptArgs ?? []), `SPAR_POST=${post.x + 2},${post.z}`],
    companions: c.companions?.map(m => ({ ...m, presetConfig: move(m.presetConfig) })),
  };
};

export function buildPvpCases(sparEngine: Record<string, string>): BenchCase[] {
  // `spread`: each pair stands that many tiles east of the last, out of the others' view; 0 puts every pair on the
  // same two tiles.
  const sparMatrix = (key: string, matchups: readonly (readonly [string, string])[], args: string[] = [], at: { x: number; z: number } = { x: 3094, z: 3555 }, spread = 0): BenchCase => {
    const letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, matchups.length * 2 - 1).split('');
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', pass: ok, presetConfig: kitFixture(matchups[0]![0], at.x, at.z),
      scriptArgs: ['spar', '{bot:b}', '900', ...letters.slice(1).map(l => `{bot:${l}}`), `SPAR_KITS=${matchups.map(m => m.join(':')).join(',')}`, ...args],
      companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: kitFixture(matchups[(i + 1) >> 1]![(i + 1) % 2]!, at.x + ((i + 1) >> 1) * spread + ((i + 1) % 2 ? 2 : 0), at.z) })),
    };
  };

  const sparBatch = (key: string, pairs: number, a: SaveConfig, b: SaveConfig, args: string[] = []): BenchCase => {
    const letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, pairs * 2 - 1).split('');
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['spar', '{bot:b}', '900', ...letters.slice(1).map(l => `{bot:${l}}`), ...args],
      pass: ok, presetConfig: a, companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i % 2 ? a : b })),
    };
  };

  const gangCase = (key: string, kit: string, gangKit: string, groups: number, at: { x: number; z: number }, args: string[] = [], size = 3, food?: number, bank?: { id: number; count: number }[]): BenchCase => {
    const letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, groups * (size + 1) - 1).split('');
    const ours = (i: number) => i % (size + 1) === 0;
    const fixture = (): SaveConfig => {
      const c = { ...kitFixture(kit, at.x + 2, at.z), ...(bank ? { bank } : {}) };
      return food === undefined ? c : { ...c, inventory: [...c.inventory!.filter(i => i.id !== 385), ...Array.from({ length: food }, () => ({ id: 385, count: 1 }))] };
    };
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', pass: ok, presetConfig: fixture(), output: /kills=(\d+)/,
      scriptArgs: ['gang', ...letters.slice(0, size).map(l => `{bot:${l}}`), '900', ...letters.slice(size).map(l => `{bot:${l}}`), `SPAR_GANG=${size}`, `SPAR_KITS=${kit}:${gangKit}`, ...args],
      companions: letters.map((suffix, i) => ({
        suffix, preset: 'fresh_lumbridge',
        presetConfig: ours(i + 1) ? fixture()
          : { ...kitFixture(gangKit.split('+')[((i + 1) % (size + 1) - 1) % gangKit.split('+').length]!, at.x, at.z), ...(bank ? { bank: GANG_BANK } : {}) },
      })),
    };
  };

  const squadCase = (key: string, kit: string, gangKit: string, n: number, args: string[] = [], food?: number, start = { x: 3066, z: 3641 }, foodId = 385): BenchCase => {
    const letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, n + 2).split('');
    const ours = (x: number, z: number): SaveConfig => {
      const c = kitFixture(kit, x, z), pack = (count: number) => [...c.inventory!.filter(i => i.id !== 385), ...Array.from({ length: count }, () => ({ id: foodId, count: 1 }))];
      return food !== undefined ? { ...c, bank: [...EDGE_BANK_SNARE, { id: 884, count: 2000 }], inventory: pack(food) } : foodId === 385 ? c : { ...c, inventory: pack(c.inventory!.filter(i => i.id === 385).length) };
    };
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', pass: s => ok(s) && killReceiptsMatch(s), presetConfig: ours(start.x + 1, start.z - 1), output: /kills=(\d+)/,
      scriptArgs: ['squad', ...letters.map(l => `{bot:${l}}`), 'SQUAD_GANG=3', 'MAX_MINUTES=6', 'STALL_TICKS=3000', ...args],
      companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < n - 1 ? ours(start.x + (i % 3), start.z) : kitFixture(gangKit, 3078, 3640) })),
    };
  };

  const cloneFixture = (name: CloneName, mode: CloneMode, x: number, z: number, kit: 'ganker-dds-skull' | 'ganker-dds' = 'ganker-dds-skull'): SaveConfig => {
    const spec = cloneSpec(name, mode), c = kitFixture(kit, x, z);
    return { ...c, skills: { ...c.skills, ...spec.skills }, inventory: [...c.inventory!.filter(i => i.id !== 385), ...Array.from({ length: spec.sharks }, () => ({ id: 385, count: 1 }))], bank: GANG_BANK };
  };

  const cloneGang = (key: string, kit: string, names: readonly CloneName[], groups: number, args: string[], mode: CloneMode = 'seen', bank?: { id: number; count: number }[]): BenchCase => {
    const size = names.length, c = gangCase(key, kit, 'ganker-dds-skull', groups, GANKER_POST, [`SPAR_B_PROFILES=${names.map(n => cloneProfileName(n, mode)).join('+')}`, ...args], size, undefined, bank);
    return {
      ...c, engineEnv: { ...c.engineEnv, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' },
      scriptArgs: [...c.scriptArgs!, `SPAR_FEED=${key.replace(/[^a-z0-9-]/gi, '_')}`],
      companions: c.companions!.map((comp, i) => ((i + 1) % (size + 1) === 0 ? comp : { ...comp, presetConfig: cloneFixture(names[(i + 1) % (size + 1) - 1]!, mode, GANKER_POST.x, GANKER_POST.z) })),
    };
  };

  const cloneSquad = (key: string, kit: string, n: number, args: string[], mode: CloneMode = 'seen', start = { x: 3093, z: 3501 }, food?: number): BenchCase => {
    const c = squadCase(key, kit, 'ganker-dds-skull', n, [`SPAR_B_OPTS=${JSON.stringify(pooledProfile(mode))}`, ...args], food, start);
    return { ...c, companions: c.companions!.map((comp, i) => (i < n - 1 ? comp : { ...comp, presetConfig: cloneFixture(CLONE_NAMES[i - (n - 1)]!, mode, GANKER_POST.x, GANKER_POST.z) })) };
  };

  const cloneTribridSquad = (key: string, kit: string, n: number, args: string[] = [], mode: CloneMode = 'seen', start = { x: 3093, z: 3501 }, food?: number, bank: readonly { id: number; count: number }[] = EDGE_BANK_TRIBRID): BenchCase => {
    const letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, n + 2).split('');
    const ours = (x: number, z: number): SaveConfig => {
      const c = kitFixture(kit, x, z);
      const inv = food !== undefined ? [...c.inventory!.filter(i => i.id !== 385 && i.id !== 3144), ...Array.from({ length: food }, () => ({ id: 385, count: 1 }))] : c.inventory!;
      return { ...c, bank: [...bank], inventory: inv };
    };
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge',
      pass: s => ok(s) && killReceiptsMatch(s) && /\bdied=0\b/.test(s),
      presetConfig: ours(start.x + 1, start.z - 1), output: /kills=(\d+)/,
      scriptArgs: ['squad', ...letters.map(l => `{bot:${l}}`), 'SQUAD_GANG=3', 'MAX_MINUTES=8', 'STALL_TICKS=3000', 'SQUAD_GANG_PROFILES=clone-goondelf+clone-ligma+clone-sugma', 'SPAR_B_OPTS={}', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', ...args],
      companions: letters.map((suffix, i) => ({
        suffix, preset: 'fresh_lumbridge',
        presetConfig: i < n - 1 ? ours(start.x + (i % 3), start.z) : cloneFixture(CLONE_NAMES[i - (n - 1)]!, mode, GANKER_POST.x, GANKER_POST.z),
      })),
    };
  };

  const cloneTribridThreatCase = (key: string, kit: string, n: number, threatKit: string, threatCount: number, args: string[] = [], mode: CloneMode = 'seen'): BenchCase => {
    const base = cloneTribridSquad(key, kit, n, args, mode);
    const kits = threatKit.split('+');
    const totalCompanions = n - 1 + 3 + threatCount;
    const letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, totalCompanions).split('');
    const allKits = ['ganker-dds-skull', 'ganker-dds-skull', 'ganker-dds-skull', ...Array.from({ length: threatCount }, (_, i) => kits[i % kits.length]!)];
    const cloneSuffix = mode === 'stand' || mode === 'retreat' ? `-${mode}` : '';
    const profiles = [...CLONE_NAMES.map(name => `clone-${name}${cloneSuffix}`), ...Array.from({ length: threatCount }, () => 'attacker-fight')];
    const rest = base.scriptArgs!.filter(x => !/^\{bot:/.test(x) && x !== 'squad' && !/^(SQUAD_GANG|SQUAD_GANG_PROFILES|SPAR_B_OPTS)=/.test(x));
    return {
      ...base,
      companions: letters.map((suffix, i) => (
        i < n - 1 + 3 ? { ...base.companions![i]!, suffix } : { suffix, preset: 'fresh_lumbridge', presetConfig: kitFixture(allKits[i - (n - 1)]!, 3088, 3665) }
      )),
      scriptArgs: ['squad', ...letters.map(l => `{bot:${l}}`), `SQUAD_GANG=${3 + threatCount}`, 'SQUAD_TARGET_COUNT=3', `SQUAD_GANG_KIT=${allKits.join('+')}`, `SQUAD_GANG_PROFILES=${profiles.join('+')}`, `SQUAD_GANG_PREY=${['0', '1', '0', ...Array.from({ length: threatCount }, () => '1')].join(',')}`, 'SPAR_B_OPTS={}', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4', 'SQUAD_FREEZE_SHARE=1', 'TRIPS=2', 'FOLLOW=1', ...rest],
    };
  };

  const run1Squad = (key: string, o: { prayer: boolean; prey?: string; mode?: CloneMode; args?: string[]; gang?: Record<string, unknown>; order?: number[]; unskulled?: boolean }): BenchCase => {
    const run1 = JSON.parse(readFileSync(join(import.meta.dir, '..', 'pk-gang-record', 'run-1.json'), 'utf8')) as Run1, start = { x: 3093, z: 3501 }, base = 'live-walker-iron-rune-chain-bind';
    const member = (i: number): SaveConfig => {
      const m = run1.members[(o.order ?? [0, 1, 2, 3])[i]!]!, c = kitFixture(base, start.x + (i % 3), start.z);
      return { ...c, skills: { ...c.skills, ...(o.prayer ? {} : { Prayer: 1 }) }, equipment: m.wear, inventory: m.pack.flatMap(p => (p.id === 385 || p.id === 379 ? Array.from({ length: p.count }, () => ({ id: p.id, count: 1 })) : [p])) };
    };
    const mode = o.mode ?? 'seen', n = (o.order ?? run1.members).length, letters = 'bcdefghijklmnopqrstuvwxyz0123456789'.slice(0, n + 2).split('');
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', pass: s => ok(s) && killReceiptsMatch(s), presetConfig: member(0), output: /kills=(\d+)/,
      scriptArgs: ['squad', ...letters.map(l => `{bot:${l}}`), 'SQUAD_GANG=3', 'MAX_MINUTES=8', 'STALL_TICKS=3000', 'SQUAD_GANG_HUNT=1', `SPAR_B_OPTS=${JSON.stringify({ ...pooledProfile(mode), ...(o.gang ?? {}) })}`, ...(o.prey ? [`SQUAD_GANG_PREY=${o.prey}`] : []), ...(o.args ?? [])],
      companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < n - 1 ? member(i + 1) : cloneFixture(CLONE_NAMES[i - (n - 1)]!, mode, GANKER_POST.x, GANKER_POST.z, o.unskulled ? 'ganker-dds' : 'ganker-dds-skull') })),
    };
  };

  const attackerSquad = (key: string, kit: string, n: number, o: { prayer?: boolean; profile?: string; opts?: Record<string, unknown>; prey?: string; args?: string[]; order?: number[] } = {}): BenchCase => {
    const c = run1Squad(key, { prayer: o.prayer ?? true, order: o.order, args: ['SQUAD_GANG=' + n, `SQUAD_GANG_KIT=${kit}`, `SQUAD_GANG_PROFILE=${o.profile ?? 'champion'}`, ...(o.prey ? [`SQUAD_GANG_PREY=${o.prey}`] : []), ...(o.args ?? [])] });
    const kits = kit.split('+'), members = c.companions!.length - 3, letters = 'bcdefghijklmnopqrstuvwxyz'.slice(0, members + n).split('');
    const companions = letters.map((suffix, i) => (i < members ? { ...c.companions![i]!, suffix } : { suffix, preset: 'fresh_lumbridge', presetConfig: kitFixture(kits[(i - members) % kits.length]!, GANKER_POST.x, GANKER_POST.z) }));
    const rest = [...c.scriptArgs!.filter(x => !/^{bot:/.test(x) && x !== 'squad' && !/^SQUAD_GANG=/.test(x) && !/^SPAR_B_OPTS=/.test(x)), `SPAR_B_OPTS=${JSON.stringify(o.opts ?? {})}`];
    return { ...c, pass: (s: string) => /^RESULT (ok|fail)( died)? squad/m.test(s), scriptArgs: ['squad', ...letters.map(l => `{bot:${l}}`), `SQUAD_GANG=${n}`, ...rest], companions };
  };

  const threatCase = (key: string, kit: string, n: number, o: { radar: boolean; prayer: boolean; args?: string[] }): BenchCase => {
    const base = run1Squad(key, { prayer: o.prayer, prey: '0,1,0' }), members = base.companions!.length - 3, kits = kit.split('+'), all = ['ganker-dds-skull', 'ganker-dds-skull', 'ganker-dds-skull', ...Array.from({ length: n }, (_, i) => kits[i % kits.length]!)];
    const letters = 'bcdefghijklmnopqrstuvwxyz'.slice(0, members + 3 + n).split('');
    const companions = letters.map((suffix, i) => (i < members ? { ...base.companions![i]!, suffix } : i < members + 3 ? { ...base.companions![i]!, suffix } : { suffix, preset: 'fresh_lumbridge', presetConfig: kitFixture(all[i - members]!, 3088, 3665) }));
    const rest = base.scriptArgs!.filter(x => !/^\{bot:/.test(x) && x !== 'squad' && !/^(SQUAD_GANG|SPAR_B_OPTS|SQUAD_GANG_PREY)=/.test(x));
    return {
      ...base, pass: (s: string) => /^RESULT (ok|fail)( died)? squad/m.test(s), companions,
      scriptArgs: ['squad', ...letters.map(l => `{bot:${l}}`), `SQUAD_GANG=${3 + n}`, 'SQUAD_TARGET_COUNT=3', `SQUAD_GANG_KIT=${all.join('+')}`, `SQUAD_GANG_PROFILES=${['clone-goondelf', 'clone-ligma', 'clone-sugma', ...Array.from({ length: n }, () => 'attacker-fight')].join('+')}`, `SQUAD_GANG_PREY=${['0', '1', '0', ...Array.from({ length: n }, () => '1')].join(',')}`, 'SPAR_B_OPTS={}', ...(o.radar ? ['SQUAD_THREAT=1'] : []), ...rest, ...(o.args ?? [])],
    };
  };

  const escortCase = (key: string, n: number, stand: number, args: string[] = []): BenchCase => {
    const base = cloneSquad(key, 'live-walker-iron-rune-chain-bind', n, ['SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']);
    const members = [{ preset: base.preset, presetConfig: base.presetConfig }, ...base.companions!];
    const letters = 'bcdefghijklmnopqrstuvwxyz'.slice(0, members.length).split('');
    return {
      key, engineEnv: base.engineEnv, script: 'scripts/measure/pk-squad-escort.ts', preset: 'fresh_lumbridge', presetConfig: ESCORT_WALKER, pass: escortPass,
      output: /\benteredAt=(\d+)/, timeoutMs: 600_000, companions: members.map((m, i) => ({ suffix: letters[i]!, preset: m.preset, presetConfig: m.presetConfig })),
      scriptArgs: [...letters.map(l => `{bot:${l}}`), ...base.scriptArgs.filter(a => !/^\{bot:/.test(a) && a !== 'squad' && !/^(MAX_MINUTES|STALL_TICKS)=/.test(a)), 'MAX_MINUTES=25', 'STALL_TICKS=0', `ESCORT_WALK_TICKS=${stand}`, 'ESCORT_WAIT_TICKS=1500', ...args],
    };
  };

  const teamCase = (key: string, kitA: string, kitB: string, groups: number, at: { x: number; z: number }, size = 2, args: string[] = [], sizeB = size,
    // Members that start at another tile: the first `n` of one side.
    guards?: { side: 'a' | 'b'; n: number; at: { x: number; z: number } }): BenchCase => {
    const one = 'bcdefghijklmnopqrstuvwxyz0123456789'.split(''), two = one.flatMap(p => one.map(s => p + s));
    const group = size + sizeB, letters = [...one, ...two].slice(0, groups * group - 1);
    const spot = (side: 'a' | 'b', member: number) => guards && guards.side === side && member < guards.n ? guards.at : { x: at.x + (side === 'a' ? 2 : 0), z: at.z };
    const sideA = (i: number) => i % group < size;
    const kitOf = (kits: string, member: number) => { const list = kits.split('+'); return list[member % list.length]!; };
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', pass: ok, presetConfig: kitFixture(kitOf(kitA, 0), spot('a', 0).x, spot('a', 0).z), output: /wins=(\d+)/,
      scriptArgs: ['team', ...letters.map(l => `{bot:${l}}`), '900', `SPAR_TEAM=${size}`, ...(sizeB !== size ? [`SPAR_TEAM_B=${sizeB}`] : []), `SPAR_KITS=${kitA}:${kitB}`, ...args],
      companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: sideA(i + 1) ? kitFixture(kitOf(kitA, (i + 1) % group), spot('a', (i + 1) % group).x, spot('a', (i + 1) % group).z) : kitFixture(kitOf(kitB, (i + 1) % group - size), spot('b', (i + 1) % group - size).x, spot('b', (i + 1) % group - size).z) })),
    };
  };

  const teamBait3Plus1Case = (key: string, size: number, sizeB: number, at: { x: number; z: number } = GANG_STACK): BenchCase => {
    const one = 'bcdefghijklmnopqrstuvwxyz0123456789'.split(''), two = one.flatMap(p => one.map(s => p + s));
    const letters = [...one, ...two].slice(0, size + sizeB - 1);
    return {
      key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000, pass: teamBait3Plus1Pass, output: /weapons=(\d+)/,
      presetConfig: bait3Plus1Fixture(at.x + 2, at.z),
      scriptArgs: ['team', ...letters.map(l => `{bot:${l}}`), '900', `SPAR_TEAM=${size}`, `SPAR_TEAM_B=${sizeB}`, 'SPAR_KITS=gang-bait-3plus1:ganker-dds-skull', 'SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_B_OPTS={"protectItem":true}', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'NEVER_SKULL=1', 'SPAR_PICKUP=1', 'SPAR_PICKUP_RADIUS=6', 'SQUAD_DAGGER=1', 'SPAR_CAP=3000', 'STALL_TICKS=3000'],
      companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i + 1 < size ? bait3Plus1Fixture(at.x + 2, at.z) : kitFixture('ganker-dds-skull', at.x, at.z) })),
    };
  };

  // Two own accounts at the bank chest of the Duel Arena, each with the supplies of `count` duels in the bank.
  const duelCase = (key: string, kit: string, count: number, args: string[] = [], partnerKit = kit): BenchCase => {
    const side = (x: number, kit: string): SaveConfig => ({ ...kitFixture(kit, x, 3269), bank: [
      { id: 391, count: 40 * count }, { id: 892, count: 2000 }, { id: 2434, count: 3 * count }, ...[2436, 2440, 2442, 2444, 3040, 2448].map(id => ({ id, count: count + 1 })),
      { id: 557, count: 2000 }, { id: 555, count: 2000 }, { id: 561, count: 1000 }, { id: 2550, count: 2 * count },
    ] });
    return { key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', pass: ok, presetConfig: side(3378, kit), output: /duels=(\d+)/,
      scriptArgs: ['duel', '{bot:b}', String(count), `DUEL_KIT=${kit}`, `DUEL_PARTNER_KIT=${partnerKit}`, 'DUEL_PARTNER=1', ...args], timeoutMs: 1_200_000,
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: side(3376, partnerKit) }] };
  };

  const sparCase = (key: string, a: SaveConfig, b: SaveConfig, args: string[] = []): BenchCase =>
    ({ key, engineEnv: sparEngine, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['spar', '{bot:b}', '900', ...args], pass: ok, presetConfig: a, companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: b }] });

  return [
    { key: 'pvp:monitor', script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['monitor', '50', '12', 'stop'], pass: ok },
    { key: 'pvp:standby', script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['standby', 'stage'], pass: ok,
      presetConfig: { position: { x: 3252, z: 3420, level: 0 }, skills: { Hitpoints: 11, Ranged: 7, Magic: 7 }, bank: [{ id: 841, count: 1 }, { id: 882, count: 8 }, { id: 556, count: 10 }, { id: 558, count: 5 }, { id: 1985, count: 1 }, { id: 1277, count: 1 }, { id: 1171, count: 1 }] } },
    { key: 'pvp:stage-kit', script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['stage-kit', '2000', 'STALL_TICKS=6000'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, bank: [{ id: 995, count: 8352 }, { id: 1277, count: 1 }, { id: 1171, count: 1 }, { id: 841, count: 1 }, { id: 882, count: 25 }, { id: 556, count: 25 }, { id: 558, count: 15 }, { id: 44, count: 3 }] } },
    { key: 'pvp:special-swap', script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['special-swap', '35', '1000', '60'], pass: ok,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Hitpoints: 99, Attack: 99 }, inventory: [{ id: 35, count: 1 }], varps: { 172: 1, 300: 1000 } } },
    { key: 'pvp:microbot-pvp', script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['microbot-pvp', '{bot:b}', '.practice/sim/aio-bench/jobs/{bot}-pvp-plan.json'], pass: ok,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Hitpoints: 99 }, varps: { 172: 1 } },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3223, z: 3218, level: 0 }, skills: { Hitpoints: 99 }, varps: { 172: 1 } } }],
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-pvp-plan.json': { cap: 60, hpFloor: 10, steps: [{ kind: 'tank' }] } } },
    sparCase('pvp:spar', sparFixture(3094), sparFixture(3096)),
    duelCase('pvp:duel', 'duel-plate', 3),
    // The book: the account has the gear of every build in its bank and must bring the one that beats what the partner wears.
    // `set-modern`: the account has no Ancient Magicks, so the god spell answers.
    ...([['robes', 'ice', 'bow'], ['hide', 'bow', 'verac'], ['set', 'verac', 'ice'], ['set-modern', 'verac', 'sara'], ['plate', 'whip', 'verac']] as const).map(([armour, partner, answer]): BenchCase => {
      const c = duelCase(`extra:duel-book-${armour}`, 'duel-plate-food', 4, [], BOOK[partner]!.kit), all = new Map<number, number>();
      for (const [name, b] of Object.entries(BOOK)) for (const i of [...kitItems(b.kit).equipment, ...kitItems(b.kit).inventory]) if (name && i.id !== 391) all.set(i.id, Math.max(all.get(i.id) ?? 0, i.count));
      for (const i of c.presetConfig!.bank!) all.set(i.id, Math.max(all.get(i.id) ?? 0, i.count));
      return { ...c, presetConfig: { ...c.presetConfig!, varps: { ...c.presetConfig!.varps, ...(answer === 'sara' ? kitVarps(BOOK.sara!.kit) : { 439: 1 }) }, bank: [...all].map(([id, count]) => ({ id, count: count > 10 ? count * 4 : count })) },
        scriptArgs: c.scriptArgs!.map(a => a.startsWith('DUEL_KIT=') ? 'DUEL_KIT=book' : a.startsWith('DUEL_PARTNER_KIT=') ? `DUEL_PARTNER_KIT=${partner}` : a),
        companions: c.companions!.map(x => ({ ...x, presetConfig: { ...x.presetConfig!, bank: [...x.presetConfig!.bank!, ...kitItems(BOOK[partner]!.kit).inventory.filter(i => i.count > 10).map(i => ({ id: i.id, count: i.count * 4 }))] } })),
        pass: s => ok(s) && new RegExp(`builds=\\w+(,${answer}){3} `).test(s) };
    }),
    duelCase('extra:duel-10', 'duel-plate', 10, ['DUEL_CUT=1']),
    gangCase('pvp:gang', 'tribrid-snare', 'ganker-dds', 1, GANKER_POST, ['SPAR_B=ganker']),
    gangCase('extra:kite-chase-x4', 'tribrid-snare', 'ganker-dds', 4, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=champion', 'SPAR_CAP=1500', 'SPAR_WAIT=60'], 1),
    gangCase('extra:kite-chase-mage-x4', 'mage', 'ganker-dds', 4, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=champion', 'SPAR_CAP=1500', 'SPAR_WAIT=60'], 1),
    // A maxed player who freezes his target waits at the first lever, on the way of a Lundail trip, or beside the shop. `-feed`: the trip
    // reads the world feed, as on the live server. Without it the account sees him at 15 tiles.
    ...([['lever', 3156, 3930, false], ['in', 3129, 3957, false], ['shop', 2537, 4717, false], ['out', 3129, 3957, true]] as const).flatMap(([at, x, z, inside]) => ['', '-feed'].map((feed): BenchCase => ({
      key: `extra:lundail-hunted-${at}${feed}`, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge', offlineWait: true, timeoutMs: 600_000,
      engineEnv: feed ? { WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' } : {},
      scriptArgs: ['{bot:b}', 'scripts/route/lundail-laws.ts', '40', 'RUNES_HELD=554:9,555:7,556:109', 'IRONMAN_ELIGIBLE=1', ...(feed ? ['PRACTICE_FEED=1'] : []), 'TARGET_PROFILE=champion', 'TARGET_SIGHT=15', 'TARGET_TRIES=3'],
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":40,.*"laws":4\d,/.test(s) && /^HUNTED \{"kills":0,/m.test(s), output: /^HUNTED .*"ticks":(\d+)/m,
      presetConfig: { position: inside ? { x: 2536, z: 4719, level: 0 } : { x: 2618, z: 3332, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 66, Thieving: 99 },
        inventory: inside ? [{ id: 995, count: 6000 }, { id: 1329, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 333, count: 1 }))] : [],
        bank: [{ id: 995, count: 12_000 }, { id: 1329, count: 1 }, { id: 333, count: 20 }, { id: 556, count: 20 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: kitFixture('tribrid-snare', x, z) }],
    }))),
    // A maxed player teleports to Ghorrock while the laps of the magic-alch-lundail row run, and runs to the fence of the course. The
    // step names the place of the account at his login: `log` is the click on the log, `skeletons` their ground after it, and `pit` the climb after a fall.
    ...([['pipe', 'PROGRESS .*step=pipe'], ['ropeswing', 'PROGRESS .*step=ropeswing'], ['pit', 'RECOVERY pit'], ['stones', 'PROGRESS .*step=stones'], ['log', 'ACTION .*"at":"3001,3945,'], ['skeletons', 'PROGRESS .*step=log'], ['rocks', 'PROGRESS .*step=rocks']] as const).map(([step, line]): BenchCase => ({
      key: `extra:lundail-laps-landing-${step}`, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge', offlineWait: true, timeoutMs: 900_000,
      engineEnv: { WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' },
      scriptArgs: ['{bot:b}', 'scripts/route/lundail-laws.ts', '107', 'RUNES_HELD=554:70,555:16,556:100,557:15', 'LAPS_TO_AGILITY=99', 'LATE_QUESTS="The Fremennik Trials"', 'IRONMAN_ELIGIBLE=1', 'PRACTICE_FEED=1',
        'TARGET_PROFILE=champion', 'TARGET_SIGHT=15', 'TARGET_TRIES=3', `TARGET_LANDS=AGILITY_${line}`, 'TARGET_TO=2984,3933'],
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":107,/.test(s) && /^HUNTED_LANDING /m.test(s) && /^HUNTED \{"kills":0,"failed":0,"waits":[1-9]/m.test(s), output: /^HUNTED .*"ticks":(\d+)/m,
      presetConfig: { position: { x: 3092, z: 3245, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 91, Thieving: 99, Agility: 82 },
        bank: [{ id: 995, count: 4484 }, { id: 1329, count: 1 }, { id: 333, count: 20 }, { id: 554, count: 170 }, { id: 555, count: 116 }, { id: 556, count: 300 }, { id: 557, count: 115 }, { id: 558, count: 200 }, { id: 560, count: 60 }, { id: 561, count: 60 }, { id: 562, count: 200 }, { id: 563, count: 120 }, { id: 564, count: 60 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: kitFixture('tribrid-snare', 2976, 3873) }],
    })),
    // The second try of a plan row after a death on the way (plan-stages.ts questsAgain): the pack is lost but for the weapon,
    // and the account stands in Lumbridge with 2 hitpoints. The runner eats first (plan-row-live.ts healStep).
    { key: 'extra:lundail-hunted-again', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: ['scripts/eat-to-full.ts AT=50 BANK=1', 'scripts/route/lundail-laws.ts 40 RUNES_HELD=554:9,555:7,556:109'],
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":40,"bought":40,"laws":4\d,/.test(s),
      presetConfig: { position: { x: 3222, z: 3218, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 66, Thieving: 99 }, current: { Hitpoints: 2 },
        inventory: [{ id: 1329, count: 1 }], bank: [{ id: 995, count: 10_216 }, { id: 333, count: 36 }, { id: 556, count: 20 }] } },
    { key: 'extra:hunt-death-rekit', engineEnv: sparEngine, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'hunt', '900', 'PK_KIT={"melee":[1205]}', 'PK_TRIP=[{"id":385,"count":1}]', 'HUNT_FOOD=3', 'MIN_FOOD=1', 'ESCAPE_AT=0', 'HUNT_EXIT=0', 'HUNT_MAX_DEATHS=9', 'TARGET_PROFILE=champion'],
      pass: s => ok(s) && /\bhunt cap kills \d+ deaths [1-9]\d* rekits [1-9]\d*/.test(s), output: /deaths (\d+)/,
      presetConfig: { ...sparFixture(3092, 3496), equipment: [{ id: 1163, count: 1, slot: 0 }, { id: 1205, count: 1, slot: 3 }], inventory: [], bank: [{ id: 385, count: 40 }, { id: 1163, count: 1 }, { id: 1205, count: 1 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3540) }] },
    { key: 'pvp:fight', engineEnv: sparEngine, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b}', 'fight', '{targets}', '600'],
      pass: s => ok(s) && /"outcome":"kill"/.test(s) && /\bkill killReceipts=1 receiptDomain=practice\b/.test(s), presetConfig: sparFixture(3094, 3540), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3096, 3540, { food: 0 }) }] },
    { key: 'extra:fight-kill-feed', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'fight', '{targets}', '600', 'KILL_FEED=1'],
      pass: s => ok(s) && /\bkill killReceipts=1 receiptDomain=practice feedMatched=1\b/.test(s), presetConfig: sparFixture(3094, 3540), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3096, 3540, { food: 0 }) }] },
    { key: 'pvp:hunt', engineEnv: sparEngine, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b}', 'hunt', '900'],
      pass: s => ok(s) && /kills [1-9]/.test(s), output: /kills (\d+)/,
      presetConfig: { ...sparFixture(3092, 3496), inventory: [], bank: [{ id: 1401, count: 1 }, { id: 861, count: 1 }, { id: 556, count: 600 }, { id: 565, count: 200 }, { id: 557, count: 200 }, { id: 555, count: 200 }, { id: 561, count: 100 }, { id: 2434, count: 4 }, { id: 1712, count: 2 }, { id: 2436, count: 2 }, { id: 2440, count: 2 }, { id: 2444, count: 2 }, { id: 385, count: 60 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3540, { food: 0 }) }] },
    { key: 'extra:hunt-defend', engineEnv: sparEngine, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b}', 'hunt', '900', 'TARGET_PROFILE=champion'],
      pass: ok, output: /kills (\d+)/,
      presetConfig: wearKit({ ...sparFixture(3092, 3496), inventory: [], bank: [{ id: 1401, count: 1 }, { id: 861, count: 1 }, { id: 556, count: 600 }, { id: 565, count: 200 }, { id: 557, count: 200 }, { id: 555, count: 200 }, { id: 561, count: 100 }, { id: 2434, count: 4 }, { id: 1712, count: 2 }, { id: 2436, count: 2 }, { id: 2440, count: 2 }, { id: 2444, count: 2 }, { id: 385, count: 60 }] }, process.env.HUNTER_KIT),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3540, { glory: true, ...(process.env.TARGET_STRONG === '1' ? { potions: true, food: 24 } : {}) }) }] },
    { key: 'extra:hunt-pick', engineEnv: sparEngine, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b},{bot:c}', 'hunt', '900', 'TARGET_PROFILE=champion'],
      pass: ok, output: /kills (\d+)/,
      presetConfig: { ...sparFixture(3092, 3496), inventory: [], bank: [{ id: 1401, count: 1 }, { id: 861, count: 1 }, { id: 556, count: 600 }, { id: 565, count: 200 }, { id: 557, count: 200 }, { id: 555, count: 200 }, { id: 561, count: 100 }, { id: 2434, count: 4 }, { id: 1712, count: 2 }, { id: 2436, count: 2 }, { id: 2440, count: 2 }, { id: 2444, count: 2 }, { id: 385, count: 60 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3540, { glory: true }) }, { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: kitFixture('ganker-dds', 3098, 3543) }] },
    { key: 'pvp:escort-ore', engineEnv: { WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/aio-pvp.ts', preset: 'fresh_lumbridge', scriptArgs: ['escort-ore', '{bot:b}', 'CAP=1800', 'MAX_ORE=1', 'EXPECTED_BANK_ORE=0'], pass: ok,
      presetConfig: { position: { x: 3094, z: 3492, level: 0 }, skills: { Attack: 65, Defence: 10, Strength: 11, Hitpoints: 69, Ranged: 99, Prayer: 65, Magic: 50 },
        inventory: [...Array.from({ length: 4 }, () => ({ id: 385, count: 1 })), { id: 590, count: 1 }], equipment: [{ id: 861, count: 1, slot: 3 }, { id: 1131, count: 1, slot: 4 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Attack: 47, Hitpoints: 33, Prayer: 43, Mining: 99 },
        inventory: [...Array.from({ length: 4 }, () => ({ id: 385, count: 1 })), { id: 590, count: 1 }, { id: 1275, count: 1 }], equipment: [{ id: 544, count: 1, slot: 4 }, { id: 542, count: 1, slot: 7 }] } }] },
    { key: 'pvp:army', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', 'MAX_MINUTES=0.5', 'MAX_WILD=10', 'FRIENDS='], pass: s => ok(s) && /PK army: [1-9]\d* kills/.test(s), output: /PK army: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3150, 3560, { food: 0 }) },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: sparFixture(3095, 3515) }, { suffix: 'd', preset: 'fresh_lumbridge', presetConfig: sparFixture(3093, 3515) }] },
    { key: 'extra:army-route-defend', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', 'MAX_MINUTES=1', 'MAX_WILD=10', 'FRIENDS=', 'TARGET_PROFILE=champion', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3150, 3560, { food: 10, glory: true }) },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: sparFixture(3095, 3515) }, { suffix: 'd', preset: 'fresh_lumbridge', presetConfig: sparFixture(3093, 3515) }] },
    { key: 'extra:army-route-defend-deep-spear', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', 'MAX_MINUTES=1', 'MAX_WILD=36', 'FRIENDS=', 'TARGET_PROFILE=champion', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: sparFixture(3162, 3745), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3166, 3784, { food: 10, glory: true }) },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: kitFixture('tribrid-snare-spear', 3163, 3745) }, { suffix: 'd', preset: 'fresh_lumbridge', presetConfig: kitFixture('tribrid-snare-spear', 3161, 3745) }] },
    { key: 'extra:army-route-defend-deep', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', 'MAX_MINUTES=1', 'MAX_WILD=36', 'FRIENDS=', 'TARGET_PROFILE=champion', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: sparFixture(3162, 3745), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3166, 3784, { food: 10, glory: true }) },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: sparFixture(3163, 3745) }, { suffix: 'd', preset: 'fresh_lumbridge', presetConfig: sparFixture(3161, 3745) }] },
    { key: 'extra:army-route-defend-deep-x5', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', '{bot:e}', '{bot:f}', 'MAX_MINUTES=1', 'MAX_WILD=36', 'FRIENDS=', 'TARGET_PROFILE=champion', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: process.env.ARMY_AT === 'near' ? sparFixture(3168, 3784) : sparFixture(3162, 3745),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: process.env.TARGET_KIT ? kitFixture(process.env.TARGET_KIT, 3166, 3784) : sparFixture(3166, 3784, { food: 10, glory: true }) },
        ...(['c', 'd', 'e', 'f'] as const).map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < Number(process.env.ARMY_SPEARS ?? 0)
          ? kitFixture('tribrid-snare-spear', process.env.ARMY_AT === 'near' ? 3164 + (i % 2) : 3160 + i, process.env.ARMY_AT === 'near' ? 3782 + (i >> 1) : 3746)
          : process.env.ARMY_AT === 'near' ? sparFixture(3164 + (i % 2), 3782 + (i >> 1)) : sparFixture(3160 + i, 3746) }))] },
    { key: 'extra:army-route-spear-x5', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', '{bot:e}', '{bot:f}', 'MAX_MINUTES=1', 'MAX_WILD=36', 'FRIENDS=', 'TARGET_PROFILE=champion', 'ARMY_PROFILE=army-alpha', 'OPEN_TOGETHER=1', 'OPEN_RANGE=1', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: process.env.ARMY_AT === 'near' ? sparFixture(3168, 3784) : sparFixture(3162, 3745),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: process.env.TARGET_KIT ? kitFixture(process.env.TARGET_KIT, 3166, 3784) : sparFixture(3166, 3784, { food: 10, glory: true }) },
        ...(['c', 'd', 'e', 'f'] as const).map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < Number(process.env.ARMY_SPEARS ?? 4)
          ? kitFixture('tribrid-snare-spear', process.env.ARMY_AT === 'near' ? 3164 + (i % 2) : 3160 + i, process.env.ARMY_AT === 'near' ? 3782 + (i >> 1) : 3746)
          : process.env.ARMY_AT === 'near' ? sparFixture(3164 + (i % 2), 3782 + (i >> 1)) : sparFixture(3160 + i, 3746) }))] },
    { key: 'extra:army-route-spear-pair-x5', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b},{bot:g}', 'army', '{bot:c}', '{bot:d}', '{bot:e}', '{bot:f}', 'MAX_MINUTES=1', 'MAX_WILD=36', 'FRIENDS=', 'TARGET_PROFILE=champion', 'ARMY_PROFILE=army-alpha', 'OPEN_TOGETHER=1', 'OPEN_RANGE=1', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: process.env.ARMY_AT === 'near' ? sparFixture(3168, 3784) : sparFixture(3162, 3745),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: process.env.TARGET_KIT ? kitFixture(process.env.TARGET_KIT, 3166, 3784) : sparFixture(3166, 3784, { food: 10, glory: true }) },
        { suffix: 'g', preset: 'fresh_lumbridge', presetConfig: sparFixture(3168, 3786, { food: 10, glory: true }) },
        ...(['c', 'd', 'e', 'f'] as const).map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < Number(process.env.ARMY_SPEARS ?? 4)
          ? kitFixture('tribrid-snare-spear', process.env.ARMY_AT === 'near' ? 3164 + (i % 2) : 3160 + i, process.env.ARMY_AT === 'near' ? 3782 + (i >> 1) : 3746)
          : process.env.ARMY_AT === 'near' ? sparFixture(3164 + (i % 2), 3782 + (i >> 1)) : sparFixture(3160 + i, 3746) }))] },
    { key: 'extra:army-route-spear-low-x5', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', '{bot:e}', '{bot:f}', 'MAX_MINUTES=1', 'MAX_WILD=10', 'FRIENDS=', 'TARGET_PROFILE=champion', 'ARMY_PROFILE=army-alpha', 'OPEN_TOGETHER=1', 'OPEN_RANGE=1', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: process.env.TARGET_KIT ? kitFixture(process.env.TARGET_KIT, 3150, 3560) : sparFixture(3150, 3560, { food: 10, glory: true }) },
        ...(['c', 'd', 'e', 'f'] as const).map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < Number(process.env.ARMY_SPEARS ?? 4) ? kitFixture('tribrid-snare-spear', 3095 + i, 3515) : sparFixture(3095 + i, 3515) }))] },
    { key: 'extra:army-route-spear-x4', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'army', '{bot:c}', '{bot:d}', '{bot:e}', 'MAX_MINUTES=1', 'MAX_WILD=36', 'FRIENDS=', 'TARGET_PROFILE=champion', 'ARMY_PROFILE=army-alpha', 'OPEN_TOGETHER=1', 'OPEN_RANGE=1', ...armyEnv()], pass: ok, output: /PK army: (\d+) kills/,
      presetConfig: process.env.ARMY_AT === 'near' ? sparFixture(3168, 3784) : sparFixture(3162, 3745),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: process.env.TARGET_KIT ? kitFixture(process.env.TARGET_KIT, 3166, 3784) : sparFixture(3166, 3784, { food: 10, glory: true }) },
        ...(['c', 'd', 'e'] as const).map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < Number(process.env.ARMY_SPEARS ?? 3)
          ? kitFixture('tribrid-snare-spear', process.env.ARMY_AT === 'near' ? 3164 + (i % 2) : 3160 + i, process.env.ARMY_AT === 'near' ? 3782 + (i >> 1) : 3746)
          : process.env.ARMY_AT === 'near' ? sparFixture(3164 + (i % 2), 3782 + (i >> 1)) : sparFixture(3160 + i, 3746) }))] },
    { key: 'extra:roam-defend', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'roam', 'MAX_MINUTES=1', 'MAX_WILD=10', 'FRIENDS=', 'TARGET_PROFILE=champion', ...(process.env.ROAM_PROFILE ? [`ROAM_PROFILE=${process.env.ROAM_PROFILE}`] : [])], pass: ok, output: /PK hunt: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3580, { glory: true }) }] },
    { key: 'extra:roam-defend-low', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'roam', 'MAX_MINUTES=1', 'MAX_WILD=10', 'FRIENDS=', 'TARGET_PROFILE=champion'], pass: ok, output: /PK hunt: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515, { food: 4 }), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3580, { glory: true }) }] },
    { key: 'extra:roam-field', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b},{bot:c},{bot:d},{bot:e}', 'roam', 'MAX_MINUTES=5', 'MAX_TICKS=1000', 'MAX_WILD=20', 'FRIENDS=', ...['LOOT', 'LOOT_MIN', 'BANK_AT'].flatMap(k => (process.env[k] ? [`${k}=${process.env[k]}`] : []))], pass: ok, output: /PK hunt: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [[3094, 3580], [3150, 3560], [3240, 3650], [3140, 3650]].map(([x, z], i) => ({ suffix: 'bcde'[i]!, preset: 'fresh_lumbridge', presetConfig: sparFixture(x!, z!, { food: 0 }) })) },
    { key: 'extra:roam-pick', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b},{bot:c}', 'roam', 'MAX_MINUTES=1', 'MAX_WILD=10', 'FRIENDS=', 'TARGET_PROFILE=champion', ...(process.env.ROAM_PROFILE ? [`ROAM_PROFILE=${process.env.ROAM_PROFILE}`] : [])], pass: ok, output: /PK hunt: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3580, { glory: true }) }, { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: kitFixture('ganker-dds', 3100, 3584) }] },
    { key: 'extra:roam-pick-threat', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b},{bot:c}', 'roam', 'MAX_MINUTES=1', 'MAX_WILD=10', 'FRIENDS=', 'THREAT=1', 'TARGET_PROFILE=champion', ...(process.env.ROAM_PROFILE ? [`ROAM_PROFILE=${process.env.ROAM_PROFILE}`] : [])], pass: ok, output: /PK hunt: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3580, { glory: true }) }, { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: kitFixture('ganker-dds', 3100, 3584) }] },
    { key: 'pvp:roam', engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', 'roam', 'MAX_MINUTES=0.3', 'MAX_WILD=10', 'FRIENDS='], pass: s => ok(s) && /PK hunt: [1-9]\d* kills/.test(s), output: /PK hunt: (\d+) kills/,
      presetConfig: sparFixture(3094, 3515), companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3580, { food: 0 }) }] },
    sparCase('extra:spar-no-slayer', sparFixture(3094, 3555, { noDragonSlayer: true }), sparFixture(3096, 3555, { noDragonSlayer: true })),
    sparMatrix('extra:spar-kits-x8', [['tribrid', 'tribrid'], ['tribrid', 'tribrid-pots'], ['tribrid', 'melee'], ['tribrid', 'ranger'], ['tribrid', 'mage'], ['tribrid', 'tribrid-adamant'], ['tribrid', 'tribrid-mithril'], ['tribrid-pots', 'tribrid-pots']]),
    // The builds that trade the freeze runes for food (sharks, karambwans, the combo eat) or the staff and wave runes for
    // food (bow and bind) against the base tribrid; and the builds against a pure melee kit. Pair 0 is a filler: its
    // side A logs in first and wins the mirror, and the matrix leaves it out (pk-spar-matrix.ts).
    sparMatrix('extra:spar-kits-food-x8', [['tribrid', 'tribrid'], ['tribrid-food', 'tribrid'], ['tribrid-food', 'tribrid'], ['tribrid-food', 'tribrid'],
      ['tribrid-combo', 'tribrid'], ['tribrid-combo', 'tribrid'], ['tribrid-kara', 'tribrid'], ['tribrid-kara', 'tribrid']]),
    sparMatrix('extra:spar-kits-lean-x8', [['tribrid', 'tribrid'], ['tribrid-bowbind', 'tribrid'], ['tribrid-bowbind', 'tribrid'], ['tribrid-bowbind', 'tribrid'],
      ['tribrid-bowbind-staff', 'tribrid'], ['tribrid-bowbind-staff', 'tribrid'], ['tribrid-lean', 'tribrid'], ['hybrid', 'tribrid']]),
    // Three boost potions against three more sharks, head to head, on the bow and bind base and on the live kit.
    sparMatrix('extra:spar-kits-boost-x8', [['tribrid', 'tribrid'], ['tribrid-snare', 'tribrid-bowbind'], ['tribrid-snare', 'tribrid-bowbind'], ['tribrid-snare', 'tribrid-bowbind'],
      ['tribrid-dragon-sara', 'tribrid-dragon-sara-sharks'], ['tribrid-dragon-sara', 'tribrid-dragon-sara-sharks'], ['tribrid-dragon-sara', 'tribrid-dragon-sara-sharks'], ['tribrid-dragon-sara', 'tribrid-dragon-sara-sharks']]),
    // The live kit against the melee build in 7 pairs (pair 0 a filler), for a climb of the fight options against the
    // gang's melee ganker: pk-spar-climb.ts --case extra:spar-vs-melee-x8 --against ganker.
    sparMatrix('extra:spar-vs-melee-x8', [['tribrid', 'tribrid'], ...Array.from({ length: 7 }, () => ['tribrid-dragon-sara-sharks', 'melee'] as const)]),
    // The live kit against the strongest builds of the two brackets (BUILD_BRACKETS, research/pvp-fight-loop.md
    // "Pure builds"), one pair each: side B on `snap` attacks with its own styles. Pair 0 is a filler. Wilderness level
    // 51: the live kit is combat 126 and `pure-dds-msb` 75, the lowest build here.
    sparMatrix('extra:spar-vs-builds-x8', [['tribrid', 'tribrid'], ...(['pure-pray', 'pure-dds-msb', 'pure-hally', 'dragon', 'zerker', 'range-tank', 'rune-pure'] as const).map(b => ['tribrid-dragon-sara-sharks', b] as const)], [], { x: 3154, z: 3924 }),
    // The live kit against the two combat 96 builds, its closest matchups (research/pvp-fight-loop.md "Pure builds"):
    // 4 pairs against `dragon`, 3 against `zerker`, pair 0 a filler.
    sparMatrix('extra:spar-vs-tanks-x8', [['tribrid', 'tribrid'], ...(['dragon', 'zerker', 'dragon', 'zerker', 'dragon', 'zerker', 'dragon'] as const).map(b => ['tribrid-dragon-sara-sharks', b] as const)], [], { x: 3154, z: 3924 }),
    sparMatrix('extra:spar-kits-melee-x8', [['melee', 'melee'], ['tribrid', 'melee'], ['tribrid-pots', 'melee'], ['tribrid-food', 'melee'], ['ranger', 'melee'],
      ['mage', 'melee'], ['tribrid-bowbind', 'melee'], ['tribrid-dragon', 'melee']]),
    ...Object.keys(KITS).map(kit => sparMatrix(`extra:spar-kit-${kit}-x8`, Array.from({ length: 8 }, () => [kit, kit] as const))),
    // The tribrid mirror with each pair 20 tiles from the next: whether the edge of pair 0 needs the 16 accounts in one view.
    sparMatrix('extra:spar-kit-tribrid-spread-x8', Array.from({ length: 8 }, () => ['tribrid', 'tribrid'] as const), [], { x: 3094, z: 3555 }, 20),
    sparMatrix('extra:spar-league-x8', LEAGUE.map(o => ['tribrid-pots', o.kit] as const), [`SPAR_B_PROFILES=${LEAGUE.map(o => o.profile).join(',')}`]),
    sparMatrix('extra:spar-duel-hybrid-tank-range-x12', Array.from({ length: 12 }, (_, i) => ((i >> 1) % 2 ? ['tank-range', 'hybrid'] : ['hybrid', 'tank-range']) as [string, string]), [], { x: 3125, z: 3790 }),
    // The bow-and-bind tribrid (no staff, no wave runes, 21 sharks) against the hybrid, which beats the potion kit 7 of 12.
    sparMatrix('extra:spar-duel-bowbind-hybrid-x12', Array.from({ length: 12 }, (_, i) => ((i >> 1) % 2 ? ['hybrid', 'tribrid-bowbind'] : ['tribrid-bowbind', 'hybrid']) as [string, string])),
    // The same with the bow-and-bind kit on side A of every pair, for pk-spar-climb --against.
    sparMatrix('extra:spar-duel-bowbind-hybrid-a-x12', Array.from({ length: 12 }, () => ['tribrid-bowbind', 'hybrid'] as [string, string])),
    sparMatrix('extra:spar-duel-snare-hybrid-x12', Array.from({ length: 12 }, (_, i) => ((i >> 1) % 2 ? ['hybrid', 'tribrid-snare'] : ['tribrid-snare', 'hybrid']) as [string, string])),
    sparMatrix('extra:spar-mirror-snare-x12', Array.from({ length: 12 }, () => ['tribrid-snare', 'tribrid-snare'] as const)),
    sparMatrix('extra:spar-league-snare-x8', LEAGUE.map(o => ['tribrid-snare', o.kit] as const), [`SPAR_B_PROFILES=${LEAGUE.map(o => o.profile).join(',')}`]),
    sparMatrix('extra:spar-rivals-x12', Array.from({ length: 12 }, (_, i) => ['tribrid-pots', ['melee', 'hybrid', 'ranger'][i % 3]!] as const)),
    sparMatrix('extra:spar-ganker-x12', Array.from({ length: 12 }, () => ['tribrid-snare', 'ganker-dds'] as const), ['SPAR_B_PROFILES=ganker'], GANKER_POST),
    sparMatrix('extra:spar-ganker-bare-x12', Array.from({ length: 12 }, () => ['tribrid-snare', 'ganker-dds'] as const), ['SPAR_B_PROFILES=ganker-bare'], GANKER_POST),
    gangCase('extra:gang-ganker-x4', 'tribrid-snare', 'ganker-dds', 4, GANKER_POST, ['SPAR_B=ganker']),
    gangCase('extra:army-tribrid-x4', 'tribrid-snare', 'tribrid-snare', 4, GANKER_POST),
    gangCase('extra:army-tribrid-multi-x4', 'tribrid-snare', 'tribrid-snare', 4, { x: 3150, z: 3560 }),
    teamCase('pvp:team', 'tribrid-snare', 'tribrid-snare', 1, { x: 3150, z: 3560}, 2, ['SPAR_A=champion', 'SPAR_B=champion']),
    teamCase('extra:team-2v2-multi-x4', 'tribrid-snare', 'tribrid-snare', 4, { x: 3150, z: 3560 }),
    teamCase('extra:team-2v2-spear-x4', 'tribrid-snare-spear', 'tribrid-snare', 4, { x: 3150, z: 3560 }),
    teamCase('extra:team-2v2-mixed-x4', 'tribrid-snare-spear+tribrid-snare', 'tribrid-snare', 4, { x: 3150, z: 3560 }),
    teamCase('extra:team-2v2-dragon-x4', 'tribrid-dragon-sara', 'tribrid-snare', 4, { x: 3150, z: 3560 }),
    teamCase('extra:team-3v3-spear-x3', 'tribrid-snare-spear+tribrid-dragon-sara+tribrid-dragon-sara', 'tribrid-snare', 3, { x: 3150, z: 3560 }, 3),
    teamCase('extra:team-3v3-dragon-x3', 'tribrid-dragon-sara', 'tribrid-snare', 3, { x: 3150, z: 3560 }, 3),
    // The army for the same coins: five members with rune boots against three with ranger boots, and the places swapped.
    // The -stand cases have no escape from a larger team.
    teamCase('extra:team-5v3-army-coins-stand-x3', 'late-whip-dagger-rune-boots', 'late-whip-dagger', 3, { x: 3150, z: 3560 }, 5, ['SPAR_A=attacker-fight', 'SPAR_B=attacker-fight'], 3),
    teamCase('extra:team-3v5-army-coins-stand-x3', 'late-whip-dagger', 'late-whip-dagger-rune-boots', 3, { x: 3150, z: 3560 }, 3, ['SPAR_A=attacker-fight', 'SPAR_B=attacker-fight'], 5),
    teamCase('extra:team-5v3-army-coins-x3', 'late-whip-dagger-rune-boots', 'late-whip-dagger', 3, { x: 3150, z: 3560 }, 5, ['SPAR_A=champion', 'SPAR_B=champion'], 3),
    teamCase('extra:team-3v5-army-coins-x3', 'late-whip-dagger', 'late-whip-dagger-rune-boots', 3, { x: 3150, z: 3560 }, 3, ['SPAR_A=champion', 'SPAR_B=champion'], 5),
    // The army worker itself (scripts/pk-army.ts), five members against three that defend themselves and leave a larger team, by ARMY_PLAN.
    // `off` and `autoarmy` fight as `army`, the others as `champion`.
    ...([['off', 'off', 'army'], ['champion', 'off', 'champion'], ['holds', 'holds', 'champion'], ['auto', 'auto', 'champion'], ['autoarmy', 'auto', 'army']] as const).flatMap(([arm, plan, profile]) => ([['multi', 3150, 3560, 10], ['rocks', 3058, 3883, 50]] as const).filter(([land]) => land === 'multi' || arm === 'champion' || arm === 'auto').map(([land, x, z, wild]): BenchCase => {
      const kits = armyPlanKits(5).map(k => (plan === 'auto' ? k : ARMY_TARGET_KIT)), at = (i: number) => ({ x: x + 2 - (i % 2), z: z + (i >> 1) - 1 });
      return { key: `extra:army-plan-${land}-${arm}`, engineEnv: { ...sparEngine, WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/measure/pvp-with-targets.ts', preset: 'fresh_lumbridge',
        scriptArgs: ['{bot:f},{bot:g},{bot:h}', 'army', '{bot:b}', '{bot:c}', '{bot:d}', '{bot:e}', 'MAX_MINUTES=10', `MAX_TICKS=${land === 'multi' ? 700 : 900}`, `MAX_WILD=${wild}`, 'FRIENDS=', 'TARGET_PROFILE=champion', `ARMY_PLAN=${plan}`, `ARMY_PROFILE=${profile}`, 'ARMY_STAND=1'],
        pass: s => /ROUTE_RESULT \w+ PK army: \d+ kills/.test(s), output: /PK army: (\d+) kills/,
        presetConfig: kitFixture(kits[0]!, at(0).x, at(0).z),
        companions: ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: i < 4 ? kitFixture(kits[i + 1]!, at(i + 1).x, at(i + 1).z) : kitFixture('late-whip-dagger', x - 1, z + i - 5) })) };
    })),
    // The same in the single-way pocket of the rune rocks (Wilderness level 46: no glory and no teleport), where one player at a time can hit an
    // enemy. `single`: the three fight, and run south at 60 HP or less with no food left. `singlerun`: they run south from the first tick.
    ...([['none', 0, false], ['holds', 0, true], ['both3', 3, true], ['oneblock', 3, true]] as const).flatMap(([arm, blockers, holds]) => (['single', 'singlerun'] as const).flatMap(land => {
      const five = Array.from({ length: 5 }, (_, i) => `late-whip-dagger-rune-boots${i < blockers ? '-block' : ''}`).join('+'), three = 'late-whip-dagger', profiles = ['SPAR_A=champion', 'SPAR_B=champion'];
      const plan = (side: 'A' | 'B') => [`SPAR_${side}_BLOCKERS=${blockers}`, ...(holds ? [`SPAR_${side}_HOLDS=1`] : []), ...(arm.startsWith('one') ? [`SPAR_${side}_ONE=1`] : []), `SPAR_${side === 'A' ? 'B' : 'A'}_OPTS=${land === 'single' ? '{"escapeAt":60}' : '{"flee":true}'}`];
      return [teamCase(`extra:team-5v3-${land}-${arm}-x3`, five, three, 3, { x: 3058, z: 3883 }, 5, [...profiles, ...plan('A')], 3), teamCase(`extra:team-3v5-${land}-${arm}-x3`, three, five, 3, { x: 3058, z: 3883 }, 3, [...profiles, ...plan('B')], 5)];
    })),
    // Two of the five wait on the only path out of the Lava Maze while three chase the runners from the rune rocks: at its end (single-way land) or
    // at the west bend (multi-way land). `block`: the two carry Tele Block, which stops the glory at level 30.
    ...([['none', null, false], ['exit', { x: 3028, z: 3795 }, false], ['exitblock', { x: 3028, z: 3795 }, true], ['west', { x: 3022, z: 3870 }, false], ['westblock', { x: 3022, z: 3870 }, true]] as const).flatMap(([arm, guard, block]) => {
      const five = Array.from({ length: 5 }, (_, i) => `late-whip-dagger-rune-boots${block && i < 2 ? '-block' : ''}`).join('+'), three = 'late-whip-dagger', rocks = { x: 3058, z: 3883 };
      const args = (side: 'A' | 'B') => ['SPAR_A=champion', 'SPAR_B=champion', `SPAR_${side === 'A' ? 'B' : 'A'}_OPTS={"flee":true}`, 'SPAR_TEAM_WAIT=600', ...(block ? [`SPAR_${side}_BLOCKERS=2`] : [])];
      const guards = (side: 'a' | 'b') => guard ? { side, n: 2, at: guard } : undefined;
      return [teamCase(`extra:team-5v3-guard-${arm}-x3`, five, three, 3, rocks, 5, args('A'), 3, guards('a')), teamCase(`extra:team-3v5-guard-${arm}-x3`, three, five, 3, rocks, 3, args('B'), 5, guards('b'))];
    }),
    // The run out on foot from the places above level 30 where accounts stand: three run from the first tick with five after them. `straight` clicks
    // south, `route` follows the computed path.
    ...([['rocks', 3058, 3883], ['temple', 2950, 3821], ['dragons', 3092, 3808], ['ruins', 3288, 3886], ['pit', 3233, 3945]] as const).flatMap(([place, x, z]) => (['straight', 'route'] as const).map(how =>
      teamCase(`extra:escape-${place}-${how}-x3`, 'late-whip-dagger-rune-boots', 'late-whip-dagger', 3, { x, z }, 5,
        ['SPAR_A=champion', 'SPAR_B=champion', `SPAR_B_OPTS=${how === 'route' ? '{"flee":true}' : '{"flee":true,"escapeRoute":false}'}`], 3))),
    // The five against three that leave a larger team (finding 101): shared holds, Tele Block by one or three members first, and both;
    // `one` keeps the five on one enemy at a time.
    ...([['none', 0, false], ['holds', 0, true], ['block1', 1, false], ['block3', 3, false], ['both1', 1, true], ['both3', 3, true], ['one', 0, false], ['oneholds', 0, true], ['oneblock', 3, true]] as const).flatMap(([arm, blockers, holds]) => {
      const five = Array.from({ length: 5 }, (_, i) => `late-whip-dagger-rune-boots${i < blockers ? '-block' : ''}`).join('+'), three = 'late-whip-dagger', profiles = ['SPAR_A=champion', 'SPAR_B=champion'];
      const plan = (side: 'A' | 'B') => [`SPAR_${side}_BLOCKERS=${blockers}`, ...(holds ? [`SPAR_${side}_HOLDS=1`] : []), ...(arm.startsWith('one') ? [`SPAR_${side}_ONE=1`] : [])];
      return [teamCase(`extra:team-5v3-stop-${arm}-x3`, five, three, 3, { x: 3150, z: 3560 }, 5, [...profiles, ...plan('A')], 3), teamCase(`extra:team-3v5-stop-${arm}-x3`, three, five, 3, { x: 3150, z: 3560 }, 3, [...profiles, ...plan('B')], 5)];
    }),
    teamCase('extra:team-3v3-multi-x3', 'tribrid-snare', 'tribrid-snare', 3, { x: 3150, z: 3560 }, 3),
    teamCase('extra:team-3v3-gang-rune-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, GANKER_POST, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200']),
    teamCase('extra:team-3v3-gang-addy-x2', 'live-walker-iron-snare-nopot', 'ganker-dds', 2, GANKER_POST, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200']),
    teamCase('extra:team-2v3-gang-rune-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, GANKER_POST, 2, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-3v3-gang-rune-multi-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, { x: 3150, z: 3560 }, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200']),
    teamCase('extra:team-3v3-gang-rune-west-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, { x: 3066, z: 3640 }, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200']),
    teamCase('extra:team-2v3-gang-rune-west-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, { x: 3066, z: 3640 }, 2, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-4v3-gang-rune-west-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, { x: 3066, z: 3640 }, 4, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-3v3-gang-addy-west-x2', 'live-walker-iron-snare-nopot', 'ganker-dds', 2, { x: 3066, z: 3640 }, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200']),
    ...([['addy', 'live-walker-iron-snare-nopot'], ['bare', 'live-walker-iron-snare-bare'], ['b111', 'live-walker-iron-snare-rune-nopot-b111']] as const)
      .map(([name, kit]) => teamCase(`extra:team-4v3-gang-${name}-west-x2`, kit, 'ganker-dds', 2, { x: 3066, z: 3640 }, 4, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3)),
    teamCase('extra:team-5v3-gang-rune-west-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, { x: 3066, z: 3640 }, 5, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-6v3-gang-rune-west-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, { x: 3066, z: 3640 }, 6, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-9v3-gang-rune-west-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, { x: 3066, z: 3640 }, 9, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    ...([6, 10] as const).map(n => teamCase(`extra:team-${n}v12-gang-stack-rune-x1`, 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, GANG_STACK, n, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200'], 12)),
    // Under 24 of ours, gang accounts with no pair stand idle and the 900-tick idle stop halted the run (STALL_TICKS=0 lifts it).
    // The wins land near 1050 ticks; the cap keeps a stalemate under 10 minutes, and the rungs under 20 never win, so 900 ticks.
    ...([6, 10, 15, 20, 22, 24, 25] as const).map(n => teamCase(`extra:team-${n}v49-gang-stack-rune-x1`, 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, GANG_STACK, n, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', `SPAR_CAP=${n < 20 ? 900 : 1200}`, 'STALL_TICKS=0'], 49)),
    // The 20 rung with focus fire on the lowest health bar in place of pairs (SPAR_A_PICK=low, team focus coordination).
    // The 20 rung on the stack-hunter profile (the gang-hunter with no freeze).
    teamCase('extra:team-20v49-gang-stack-nofreeze-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, GANG_STACK, 20, ['SPAR_A=stack-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200', 'STALL_TICKS=0'], 49),
    teamCase('extra:team-20v49-gang-stack-rune-low-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, GANG_STACK, 20, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=low', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200', 'STALL_TICKS=0'], 49),
    // The 20 rung against a gang that piles on our lowest health bar (SPAR_B_PICK=low): the gang's rule for one of several players is not known.
    teamCase('extra:team-20v49-gang-stack-rune-pile-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, GANG_STACK, 20, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=low', 'SPAR_CAP=1200', 'STALL_TICKS=0'], 49),
    // The 20 rung on 22 sharks with no bow and no antipoison (the meetings that are not wins end on food).
    teamCase('extra:team-20v49-gang-stack-food22-x1', 'live-walker-iron-snare-rune-nopot-food22', 'ganker-dds', 1, GANG_STACK, 20, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200', 'STALL_TICKS=0'], 49),
    // The 20 rung with 24 sharks and the bow (no Snare, no antipoison).
    teamCase('extra:team-20v49-gang-stack-food24-x1', 'live-walker-iron-rune-nopot-bow-food24', 'ganker-dds', 1, GANG_STACK, 20, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200', 'STALL_TICKS=0'], 49),
    // The 20 rung on a multi-way tile south-east of the post (the post at GANG_STACK is single-way).
    teamCase('extra:team-20v49-gang-stack-multi-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 1, { x: 3150, z: 3570 }, 20, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200', 'STALL_TICKS=0'], 49),
    ...([24, 25] as const).map(n => teamBait3Plus1Case(`extra:team-${n}v49-gang-bait-3plus1-x1`, n, 49, GANG_STACK)),
    teamCase('extra:team-4v3-gang-skull-west-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds-skull', 2, { x: 3066, z: 3640 }, 4, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    ...([1, 2, 4] as const).flatMap(n => [
      teamCase(`extra:team-${n}v1-runner-single-x2`, 'tribrid-dragon-sara', 'runner', 2, { x: 3125, z: 3790 }, n, ['SPAR_A=champion', 'SPAR_B=base', 'SPAR_CAP=900'], 1),
      teamCase(`extra:team-${n}v1-runner-multi-x2`, 'tribrid-dragon-sara', 'runner', 2, { x: 3010, z: 3864 }, n, ['SPAR_A=champion', 'SPAR_B=base', 'SPAR_CAP=900'], 1),
    ]),
    squadCase('pvp:squad', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4),
    squadCase('extra:squad-4-gang-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4),
    squadCase('extra:squad-6-gang-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 6),
    squadCase('extra:squad-4-gang-trips-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['MAX_MINUTES=12'], 3),
    squadCase('extra:squad-2-gang-trips-altar-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, ['MAX_MINUTES=8', 'TRIPS=2', 'SQUAD_TRIP_ALTAR=1', 'SQUAD_TRIP_PRAYER_FLOOR=1'], 3),
    squadCase('extra:squad-2-gang-trips-east-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, ['MAX_MINUTES=8', 'TRIPS=2', 'SQUAD_GANG_HUNT=1', 'POST=3200,3620'], 3, { x: 3197, z: 3621 }),
    squadCase('extra:squad-2-gang-trips-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, ['MAX_MINUTES=8', 'TRIPS=2'], 3),
    squadCase('extra:squad-4-gang-single-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['POST=3075,3640', 'ALLOW_SINGLE=1']),
    squadCase('extra:squad-4-gang-follow-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['POST=3150,3560', 'FOLLOW=1', 'MAX_MINUTES=8'], undefined, { x: 3149, z: 3561 }),
    (() => {
      const c = cloneSquad('extra:squad-4-scattered-follow-x1', 'live-walker-iron-rune-chain-bind', 4,
        ['MAX_MINUTES=10', 'TRIPS=2', 'FOLLOW=1', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1'], 'seen', { x: 3093, z: 3501 }, 20);
      const starts = [{ x: 2888, z: 3345, level: 0 }, { x: 3185, z: 3436, level: 0 }, { x: 3013, z: 3356, level: 0 }, { x: 3093, z: 3501, level: 0 }];
      return { ...c, presetConfig: { ...c.presetConfig!, position: starts[0]! }, companions: c.companions!.map((comp, i) => (i < 3 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: starts[i + 1]! } } : comp)) };
    })(),
    squadCase('extra:squad-4-gang-walkin-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['MAX_MINUTES=8'], undefined, { x: 3093, z: 3501 }),
    squadCase('extra:squad-4-gang-hunted-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1'], undefined, { x: 3093, z: 3501 }),
    squadCase('extra:squad-4-gang-hunted-chain-x1', 'live-walker-iron-rune-chain-bare', 'ganker-dds', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1'], undefined, { x: 3093, z: 3501 }),
    squadCase('extra:squad-4-gang-hunted-chainbind-x1', 'live-walker-iron-rune-chain-bind', 'ganker-dds', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1'], undefined, { x: 3093, z: 3501 }),
    squadCase('extra:squad-4-gang-chainbind-x1', 'live-walker-iron-rune-chain-bind', 'ganker-dds', 4),
    squadCase('extra:squad-4-gang-chainbind-lobster-x1', 'live-walker-iron-rune-chain-bind', 'ganker-dds', 4, [], undefined, undefined, 379),
    squadCase('extra:squad-4-gang-hunted-east-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'POST=3160,3540'], undefined, { x: 3160, z: 3512 }),
    squadCase('extra:squad-4-gang-hunted-east13-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'POST=3200,3620'], undefined, { x: 3160, z: 3512 }),
    squadCase('extra:squad-4-gang-hunted-east-chain-x1', 'live-walker-iron-rune-chain-bare', 'ganker-dds', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'POST=3160,3540'], undefined, { x: 3160, z: 3512 }),
    squadCase('extra:squad-4-gangmax-hunted-chain-x1', 'live-walker-iron-rune-chain-bare', 'ganker-max', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1'], undefined, { x: 3093, z: 3501 }),
    ...[4, 6, 9].map(n => squadCase(`extra:squad-${n}-gang-b111-x1`, 'live-walker-iron-snare-rune-nopot-b111', 'ganker-dds', n)),
    squadCase('extra:squad-4-gang-skull-x1', 'live-walker-iron-snare-rune-nopot', 'ganker-dds-skull', 4),
    teamCase('extra:team-3v3-gang-chain-west-x2', 'live-walker-iron-rune-chain', 'ganker-dds', 2, { x: 3066, z: 3640 }, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200']),
    teamCase('extra:team-3v3-gang-chainbind-west-x2', 'live-walker-iron-rune-chain-bind', 'ganker-dds', 2, { x: 3066, z: 3640 }, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200']),
    teamCase('extra:team-4v3-gang-chain-west-x2', 'live-walker-iron-rune-chain', 'ganker-dds', 2, { x: 3066, z: 3640 }, 4, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-4v3-gang-chainbare-west-x2', 'live-walker-iron-rune-chain-bare', 'ganker-dds', 2, { x: 3066, z: 3640 }, 4, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-4v3-gang-chainbare-split-x2', 'live-walker-iron-rune-chain-bare', 'ganker-dds', 2, GANKER_POST, 4, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_A_PICK=pair', 'SPAR_B_PICK=pair', 'SPAR_CAP=1200'], 3),
    teamCase('extra:team-3v3-gang-rune-low-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, GANKER_POST, 3, ['SPAR_A=gang-hunter', 'SPAR_B=ganker-live', 'SPAR_CAP=1200']),
    gangCase('extra:army-deep-x3', 'tribrid-snare', 'tribrid-snare', 2, { x: 3166, z: 3784 }, [], 3),
    gangCase('extra:army-deep-x4', 'tribrid-snare', 'tribrid-snare', 2, { x: 3166, z: 3784 }, [], 4),
    gangCase('extra:army-deep-x5', 'tribrid-snare', 'tribrid-snare', 2, { x: 3166, z: 3784 }, [], 5),
    gangCase('extra:army-spear-multi-x4', 'tribrid-snare', 'tribrid-snare-spear+tribrid-snare+tribrid-snare', 4, { x: 3150, z: 3560 }),
    gangCase('extra:gang-ganker-bare-x4', 'tribrid-snare', 'ganker-dds', 4, GANKER_POST, ['SPAR_B=ganker-bare']),
    ...(['hybrid', 'gang-hunter'] as const).map(kit => gangCase(`extra:gang-ganker-${kit}-x4`, kit, 'ganker-dds', 4, GANKER_POST, ['SPAR_B=ganker', ...(kit === 'gang-hunter' ? ['SPAR_A=gang-hunter'] : [])])),
    ...(['tribrid-snare', 'hybrid', 'gang-hunter'] as const).map(kit => gangCase(`extra:gang-ganker-max-${kit}-x4`, kit, 'ganker-max', 4, GANKER_POST, ['SPAR_B=ganker', 'SPAR_CAP=2400', ...(kit === 'gang-hunter' ? ['SPAR_A=gang-hunter'] : [])])),
    ...(['ganker-dds', 'ganker-max'] as const).map(gangKit => gangCase(`extra:gang-${gangKit === 'ganker-max' ? 'ganker-max' : 'ganker'}-edge-x4`, 'edge-hunter', gangKit, 4, GANG_EDGE,
      ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_A_OPTS={"escapeWalk":4}', 'SPAR_TRIPS=6', 'SPAR_CAP=6000'], 3, undefined, EDGE_BANK)),
    gangCase('extra:gang-ganker-max-edge-trips-x4', 'edge-hunter', 'ganker-max', 4, GANG_EDGE, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_A_OPTS={"escapeWalk":4}', 'SPAR_TRIPS=6', 'SPAR_TRIP_FOOD=24', 'SPAR_CAP=6000'], 3, 8, EDGE_BANK),
    ...(['edge-hunter'] as const).map(kit => gangCase(`extra:gang-ganker-max-${kit}-x2`, kit, 'ganker-max', 2, GANG_EDGE, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_A_OPTS={"escapeWalk":4}', 'SPAR_TRIPS=8', 'SPAR_TRIP_FOOD=24', 'SPAR_PRETRIP=1', 'SPAR_CAP=9000'], 3, undefined, EDGE_BANK)),
    ...(['gang-hunter', 'gang-walker', 'live-walker'] as const).map(kit => gangCase(`extra:gang-ganker-max-${kit}-prepot-x2`, kit, 'ganker-max', 2, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400'], 3, undefined, EDGE_BANK)),
    ...(['gang-hunter', 'gang-walker', 'live-walker'] as const).map(kit => gangCase(`extra:gang-ganker-max-${kit}-prepot-near-x2`, kit, 'ganker-max', 2, GANG_EDGE, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400'], 3, undefined, EDGE_BANK)),
    gangCase('extra:gang-ganker-dds-live-walker-iron-prepot-x2', 'live-walker-iron', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400'], 3, undefined, EDGE_BANK),
    gangCase('extra:gang-ganker-max-live-walker-iron-prepot-x2', 'live-walker-iron', 'ganker-max', 2, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400'], 3, undefined, EDGE_BANK),
    gangCase('extra:gang-live-check-x2', 'live-walker-iron', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK),
    gangCase('extra:gang-live-check-x1', 'live-walker-iron', 'ganker-dds', 1, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK),
    ...(['', '-recoil', '-life'] as const).flatMap(ring => [
      ...(ring ? [gangCase(`extra:gang-live-check${ring}-x1`, `live-walker-iron${ring}`, 'ganker-dds', 1, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK)] : []),
      gangCase(`extra:gang-live-check-noescape${ring}-x1`, `live-walker-iron${ring}`, 'ganker-dds', 1, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_A_OPTS={"escapeAt":0}', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK),
    ]),
    gangCase('extra:gang-live-check-pray-x1', 'live-walker-iron-pray', 'ganker-dds', 1, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK),
    cloneGang('extra:clone-live-check-x1', 'live-walker-iron', CLONE_NAMES, 1, ['SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 'seen', EDGE_BANK),
    cloneGang('extra:clone-live-check-noanti-x1', 'live-walker-iron-snare-noanti', CLONE_NAMES, 1, ['SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=1000', 'SPAR_WAIT=400', 'STALL_TICKS=3000'], 'seen', EDGE_BANK_SNARE),
    ...CLONE_NAMES.map(name => atBank(cloneGang(`extra:clone-solo-${name}-x2`, 'live-walker-iron-rune-chain-bare', [name], 2, ['SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 'seen', [...EDGE_BANK_SNARE, { id: 884, count: 2000 }]), GANKER_POST)),
    cloneSquad('extra:clone-3v3-walkin-x1', 'live-walker-iron-rune-chain-bare', 3, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']),
    cloneSquad('extra:clone-3v3-walkin-threat-x1', 'live-walker-iron-rune-chain-bare', 3, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'SQUAD_THREAT=1']),
    cloneSquad('extra:clone-4v3-walkin-x1', 'live-walker-iron-rune-chain-bare', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']),
    ...([3, 4, 5, 6] as const).flatMap(n => ([['chainbind', 'live-walker-iron-rune-chain-bind'], ['chainbare', 'live-walker-iron-rune-chain-bare'], ['rune', 'live-walker-iron-snare-rune-nopot'], ['dhide', 'tribrid-snare-dhide']] as const)
      .map(([tag, kit]) => cloneSquad(`extra:clone-squad-${n}-${tag}-x1`, kit, n, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']))),
    // A dead member's kit lies 8 tiles from one member and 14 from the other. The near one fetches it.
    { key: 'extra:squad-member-drop-x1', engineEnv: sparEngine, script: 'scripts/measure/pk-member-drop-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b}', '{bot:c}'],
      presetConfig: { ...kitFixture('late-whip', 3069, 3640), inventory: [{ id: 385, count: 1 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { ...kitFixture('late-whip', 3063, 3640), inventory: [{ id: 385, count: 1 }] } },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: { ...kitFixture('late-whip', 3077, 3640), inventory: [{ id: 1231, count: 1 }, { id: 861, count: 1 }, { id: 4087, count: 1 }] } }],
      pass: s => /^MEMBER_DROP \{"ok":true,/m.test(s), timeoutMs: 90_000 },
    escortCase('extra:escort-keep-5-x1', 5, 764),
    ...([4, 6, 8, 10, 12, 16] as const).map(n => cloneTribridSquad(`extra:clone-tribrid-${n}-x1`, 'tribrid-snare', n, ['TRIPS=2', 'FOLLOW=1', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4'])),
    cloneTribridThreatCase('extra:clone-tribrid-threat-ranger-x1', 'tribrid-snare', 4, 'ranger', 1),
    cloneTribridThreatCase('extra:clone-tribrid-threat-spear-radar-x1', 'tribrid-snare', 4, 'tribrid-spear-dds', 1),
    cloneTribridThreatCase('extra:clone-tribrid-threat-team3-x1', 'tribrid-snare', 4, 'mage+ranger+tribrid-snare', 3),
    cloneTribridThreatCase('extra:clone-tribrid-threat-team5-x1', 'tribrid-snare', 4, 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5),
    (() => {
      const c = cloneTribridSquad('extra:clone-tribrid-scattered-follow-x1', 'tribrid-snare', 4,
        ['MAX_MINUTES=10', 'TRIPS=2', 'FOLLOW=1', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4']);
      const starts = [{ x: 2888, z: 3345, level: 0 }, { x: 3185, z: 3436, level: 0 }, { x: 3013, z: 3356, level: 0 }, { x: 3093, z: 3501, level: 0 }];
      return { ...c, presetConfig: { ...c.presetConfig!, position: starts[0]! }, companions: c.companions!.map((comp, i) => (i < 3 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: starts[i + 1]! } } : comp)) };
    })(),
    (() => {
      const base = cloneTribridSquad('extra:squad-4-singleway-split-x1', 'tribrid-snare', 4,
        ['MAX_MINUTES=5', 'TRIPS=2', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4']);
      return {
        ...base,
        pass: s => ok(s) && killReceiptsMatch(s) && /\bdied=0\b/.test(s) && /\bgangDied=[23]\b/.test(s),
        scriptArgs: [...base.scriptArgs!.filter(a => a !== 'SQUAD_GANG_HUNT=1'), 'SQUAD_GANG_HUNT=0'],
        companions: base.companions!.map((comp, i) => (
          i === 3 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: { x: 3071, z: 3525, level: 0 } } }
            : i > 3 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: { x: 3068 + (i - 4), z: 3640, level: 0 } } }
              : comp
        )),
      };
    })(),
    (() => {
      const base = cloneTribridSquad('extra:squad-2-trips-nospare-x1', 'tribrid-snare', 3,
        ['MAX_MINUTES=14', 'TRIPS=6', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_GANG_KIT=tribrid-food', 'SQUAD_OPTS={"cureNow":true,"eatAt":88,"escapeAt":64,"escapeOutnumbered":null,"freeze":"flee","focusRunner":0.4,"chaseBelow":0.4,"freezeMagicCap":49,"dropForStrip":null,"specBelow":0.45}'],
        'full', { x: 3066, z: 3641 }, 1, EDGE_BANK_NOSPARE_ARROWS);
      const enemy = kitFixture('tribrid-food', GANKER_POST.x, GANKER_POST.z);
      const enemyInv = [...enemy.inventory!.filter(i => i.id !== 385), ...Array.from({ length: 5 }, () => ({ id: 385, count: 1 }))];
      return {
        ...base,
        pass: s => ok(s) && killReceiptsMatch(s) && /\bdied=0\b/.test(s) && /\btrips=([1-9]|\d{2,})\b/.test(s) && /\bgangDied=[23]\b/.test(s),
        companions: base.companions!.map((comp, i) => (i >= 2 ? { ...comp, presetConfig: { ...enemy, inventory: enemyInv } } : comp)),
      };
    })(),
    (() => {
      const base = cloneTribridSquad('extra:squad-2-trips-combo-x1', 'tribrid-bis-hybrid', 3,
        ['MAX_MINUTES=14', 'TRIPS=6', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_GANG_KIT=tribrid-food', 'SQUAD_OPTS={"cureNow":true,"eatAt":95,"escapeAt":88,"escapeOutnumbered":null,"freeze":"flee","focusRunner":0.4,"chaseBelow":0.4,"freezeMagicCap":49,"dropForStrip":null,"specBelow":0.45}'],
        'full', { x: 3066, z: 3641 }, undefined, EDGE_BANK_TRIBRID);
      const keepStartFood = (inv: readonly { id: number; count: number }[]) => [...inv.filter(i => i.id !== 385 && i.id !== 3144), { id: 3144, count: 1 }];
      const enemy = kitFixture('tribrid-food', GANKER_POST.x, GANKER_POST.z);
      const enemyInv = [...enemy.inventory!.filter(i => i.id !== 385), ...Array.from({ length: 18 }, () => ({ id: 385, count: 1 }))];
      return {
        ...base,
        presetConfig: { ...base.presetConfig!, inventory: keepStartFood(base.presetConfig!.inventory!) },
        pass: s => ok(s) && killReceiptsMatch(s) && /\bdied=0\b/.test(s) && /\btrips=([2-9]|\d{2,})\b/.test(s) && /\bgangDied=[23]\b/.test(s),
        companions: base.companions!.map((comp, i) => (i < 2 ? { ...comp, presetConfig: { ...comp.presetConfig!, inventory: keepStartFood(comp.presetConfig!.inventory!) } } : { ...comp, presetConfig: { ...enemy, inventory: enemyInv } })),
      };
    })(),
    ...(['rune', 'dhide', 'dragon', 'dragon-med-sharks', 'dragon-zerk', 'dragon-zerk-sharks', 'zerk-power-sharks', 'zerk-karam2', 'zerk-tele', 'zerk-glory-tele', 'zerk-tele-karam2', 'hybrid', 'hybrid-sharks', 'power-glory', 'dragon-power', 'hybrid-tele', 'swap', 'entangle', 'amulet-str', 'amulet-power', 'sara-cape', 'god-sara', 'god-guthix'] as const).map(v =>
      cloneTribridSquad(`extra:clone-bis-${v}-x1`, `tribrid-bis-${v}`, 4, ['TRIPS=2', 'FOLLOW=1', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4'])),
    (() => {
      const base = cloneTribridSquad('extra:clone-bis-spear1-x1', 'tribrid-bis-hybrid', 4, ['TRIPS=2', 'FOLLOW=1', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_BURST_HOLD=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4']);
      return { ...base, presetConfig: { ...kitFixture('tribrid-bis-spear', base.presetConfig!.position!.x, base.presetConfig!.position!.z), bank: base.presetConfig!.bank } };
    })(),
    ...(['rune', 'dhide', 'dragon', 'dragon-med-sharks', 'dragon-zerk', 'dragon-zerk-sharks', 'zerk-power-sharks', 'zerk-karam2', 'zerk-tele', 'zerk-glory-tele', 'zerk-tele-karam2', 'hybrid', 'hybrid-sharks', 'power-glory', 'dragon-power', 'hybrid-tele', 'swap', 'entangle', 'god-sara', 'god-guthix'] as const).map(v =>
      cloneTribridThreatCase(`extra:clone-threat3-bis-${v}-x1`, `tribrid-bis-${v}`, 4, 'mage+ranger+tribrid-snare', 3)),
    (() => {
      const base = cloneTribridThreatCase('extra:clone-threat3-bis-spear1-x1', 'tribrid-bis-hybrid', 4, 'mage+ranger+tribrid-snare', 3, ['SQUAD_BURST_HOLD=1']);
      return { ...base, presetConfig: { ...kitFixture('tribrid-bis-spear', base.presetConfig!.position!.x, base.presetConfig!.position!.z), bank: base.presetConfig!.bank } };
    })(),
    ...([4, 6, 8, 10, 12, 16] as const).map(n => cloneTribridSquad(`extra:clone-bis-clones-${n}-x1`, 'tribrid-bis-zerk-glory-tele', n, ['TRIPS=2', 'FOLLOW=1', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4'])),
    ...([4, 6, 8, 10, 12, 16] as const).map(n => cloneTribridThreatCase(`extra:clone-bis-team5-${n}-x1`, 'tribrid-bis-zerk-glory-tele', n, 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5)),
    ...([4, 8, 10, 12] as const).map(n => cloneTribridThreatCase(`extra:clone-bis-karam2-team5-${n}-x1`, 'tribrid-bis-zerk-tele-karam2', n, 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5)),
    cloneTribridThreatCase('extra:clone-bis-stand-team5-4-x1', 'tribrid-bis-zerk-tele-karam2', 4, 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5, ['MAX_MINUTES=10'], 'stand'),
    (() => {
      const c = cloneTribridThreatCase('extra:clone-bis-karam2-scattered-team5-x1', 'tribrid-bis-zerk-tele-karam2', 4, 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5, ['MAX_MINUTES=10']);
      const starts = [{ x: 2888, z: 3345, level: 0 }, { x: 3185, z: 3436, level: 0 }, { x: 3013, z: 3356, level: 0 }, { x: 3093, z: 3501, level: 0 }];
      return { ...c, presetConfig: { ...c.presetConfig!, position: starts[0]! }, companions: c.companions!.map((comp, i) => (i < 3 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: starts[i + 1]! } } : comp)) };
    })(),
    (() => {
      const base = cloneTribridSquad('extra:clone-bis-split-single-x1', 'tribrid-bis-zerk-glory-tele', 4, ['MAX_MINUTES=6', 'TRIPS=2', 'MARCH=1', 'PULL=1', 'RESCUE=1', 'PICKUP=1', 'SQUAD_FREEZE_SHARE=1', 'SQUAD_THREAT=1', 'SQUAD_THREAT_PROTECT=0.4']);
      return { ...base, companions: base.companions!.map((comp, i) => i === base.companions!.length - 3 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: { x: 3071, z: 3525, level: 0 } } } : comp) };
    })(),
    (() => {
      const base = cloneTribridThreatCase('extra:clone-bis-deep21-team5-4-x1', 'tribrid-bis-zerk-tele-karam2', 4, 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5, ['MAX_MINUTES=8', 'POST=3066,3685']);
      return { ...base, companions: base.companions!.map((comp, i) => (i >= 3 && i < 6 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: { x: 3066, z: 3685, level: 0 } } } : i >= 6 ? { ...comp, presetConfig: { ...comp.presetConfig!, position: { x: 3060, z: 3695, level: 0 } } } : comp)) };
    })(),
    ...([4, 5] as const).flatMap(n => (['retreat', 'stand', 'lean', 'full'] as const).map(mode => cloneSquad(`extra:clone-squad-${n}-chainbind-${mode}-x1`, 'live-walker-iron-rune-chain-bind', n, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1'], mode))),
    ...([4, 5] as const).map(n => withPack(cloneSquad(`extra:clone-squad-${n}-chainbind-lobster-x1`, 'live-walker-iron-rune-chain-bind', n, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']), n, lobsters)),
    withPack(cloneSquad('extra:clone-squad-4-chainbind-nobow2-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']), 4, noBow, 2),
    withPack(cloneSquad('extra:clone-squad-4-chainbind-nobow-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']), 4, noBow),
    run1Squad('extra:clone-run1-x1', { prayer: false, prey: '0,1,0' }),
    { ...run1Squad('extra:clone-run1-fidelity-x1', { prayer: false, prey: '0,1,0' }), pass: (s: string) => ok(s) && killReceiptsMatch(s) && run1Fidelity(s) === null },
    run1Squad('extra:clone-run1-prayer-x1', { prayer: true, prey: '0,1,0' }),
    run1Squad('extra:clone-run1-pile-prayer-x1', { prayer: true, prey: '0,0,0' }),
    run1Squad('extra:clone-run1-nearest-x1', { prayer: false }),
    run1Squad('extra:clone-run1-unskulled-x1', { prayer: false, prey: '0,1,0', unskulled: true }),
    run1Squad('extra:clone-run1-unskulled-prayer-x1', { prayer: true, prey: '0,1,0', unskulled: true }),
    ...([
      ['off', []], ['on', ['SQUAD_DAGGER=1']], ['nohold', ['SQUAD_DAGGER=1', 'SQUAD_DAGGER_HOLD=off']],
      ...([[30, 300], [50, 300], [70, 300], [50, 200], [50, 400]] as const).map(([f, t]) => [`hold${f}-${t}`, ['SQUAD_DAGGER=1', `SQUAD_DAGGER_HOLD=${f / 100},${t}`]] as const),
    ] as const).map(([name, args]) => run1Squad(`extra:clone-run1-dagger-${name}-x1`, { prayer: true, prey: '0,1,0', unskulled: true, args: ['SQUAD_GANG_OUT_GRACE=30', ...args] })),
    ...([['off', []], ['on', ['SQUAD_DAGGER=1']], ['nohold', ['SQUAD_DAGGER=1', 'SQUAD_DAGGER_HOLD=off']], ['hold50-300', ['SQUAD_DAGGER=1', 'SQUAD_DAGGER_HOLD=0.5,300']]] as const)
      .map(([name, args]) => run1Squad(`extra:clone-run1-drained-${name}-x1`, { prayer: true, prey: '0,1,0', unskulled: true, args: ['SQUAD_GANG_OUT_GRACE=30', 'SQUAD_GANG_PRAYER=20', ...args] })),
    run1Squad('extra:clone-run1-faced-x1', { prayer: false, prey: '0,1,0', gang: { facedPrayer: true } }),
    run1Squad('extra:clone-run1-faced-prayer-x1', { prayer: true, prey: '0,1,0', gang: { facedPrayer: true } }),
    run1Squad('extra:clone-run1-tank-x1', { prayer: false, prey: '0,1,0', gang: { facedPrayer: true }, args: ['SQUAD_TANK=0,1'] }),
    run1Squad('extra:clone-run1-tank-prayer-x1', { prayer: true, prey: '0,1,0', gang: { facedPrayer: true }, args: ['SQUAD_TANK=0,1'] }),
    run1Squad('extra:clone-run1-order-x1', { prayer: false, prey: '0,1,0', order: [2, 3, 0, 1] }),
    run1Squad('extra:clone-run1-order-prayer-x1', { prayer: true, prey: '0,1,0', order: [2, 3, 0, 1] }),
    run1Squad('extra:clone-run1-rune-x1', { prayer: false, prey: '0,1,0', order: [2, 3, 2, 3] }),
    run1Squad('extra:clone-run1-rune-prayer-x1', { prayer: true, prey: '0,1,0', order: [2, 3, 2, 3] }),
    ...([['mage', 'mage', 1], ['ranger', 'ranger', 1], ['tribrid', 'tribrid-snare', 1], ['spear', 'tribrid-spear-dds', 1], ['team3', 'mage+ranger+tribrid-snare', 3], ['team5', 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5]] as const)
      .flatMap(([tag, kit, n]) => ([['', true, {}, undefined], ['fight-', true, { escapeOutnumbered: null }, undefined], ['pile-', true, { escapeOutnumbered: null }, '1'], ['pile-noprayer-', false, { escapeOutnumbered: null }, '1']] as const)
        .map(([v, prayer, opts, prey]) => attackerSquad(`extra:attack-${tag}-${v}x1`.replace('--', '-'), kit, n, { prayer, opts, prey }))),
    ...([['team3', 'mage+ranger+tribrid-snare', 3], ['team5', 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5]] as const).flatMap(([tag, kit, n]) => [
      attackerSquad(`extra:attack-${tag}-pile-single-x1`, kit, n, { opts: { escapeOutnumbered: null }, prey: '1', args: ['POST=3075,3640', 'ALLOW_SINGLE=1'] }),
      attackerSquad(`extra:attack-${tag}-pile-six-x1`, kit, n, { opts: { escapeOutnumbered: null }, prey: '1', order: [0, 1, 2, 3, 2, 3] }),
    ]),
    ...([['mage', 'mage', 1], ['ranger', 'ranger', 1], ['spear', 'tribrid-spear-dds', 1], ['team3', 'mage+ranger+tribrid-snare', 3], ['team5', 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5]] as const)
      .flatMap(([tag, kit, n]) => ([['off', false], ['radar', true]] as const).flatMap(([r, radar]) => ([['', true], ['noprayer-', false]] as const)
        .map(([p, prayer]) => threatCase(`extra:threat-${tag}-${r}-${p}x1`, kit, n, { radar, prayer })))),
    ...([['team3', 'mage+ranger+tribrid-snare', 3], ['team5', 'mage+ranger+tribrid-snare+tribrid-snare+mage', 5], ['ranger', 'ranger', 1]] as const)
      .flatMap(([tag, kit, n]) => ([['base', []], ['odds0', ['SQUAD_THREAT_ODDS=0']], ['lose07', ['SQUAD_THREAT_LOSE=0.7']], ['lose11', ['SQUAD_THREAT_LOSE=1.1']], ['prot04', ['SQUAD_THREAT_PROTECT=0.4']],
        ['prot08', ['SQUAD_THREAT_PROTECT=0.8']], ['pile05', ['SQUAD_THREAT_PILE=0.5']], ['pile09', ['SQUAD_THREAT_PILE=0.9']], ['food5', ['SQUAD_THREAT_THEIR_FOOD=5']], ['food20', ['SQUAD_THREAT_THEIR_FOOD=20']],
        ['p04l07', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_LOSE=0.7']], ['p04l07pi09', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_LOSE=0.7', 'SQUAD_THREAT_PILE=0.9']], ['p03', ['SQUAD_THREAT_PROTECT=0.3']],
        ['p04l05', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_LOSE=0.5']], ['p04', ['SQUAD_THREAT_PROTECT=0.4']], ['p04l12', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_LOSE=1.2']],
        ['p04l15', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_LOSE=1.5']], ['p04s2', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_SINGLE=2']], ['p04s99', ['SQUAD_THREAT_PROTECT=0.4', 'SQUAD_THREAT_SINGLE=99']]] as const)
        .map(([v, args]) => threatCase(`extra:threat-${tag}-fof-${v}-x1`, kit, n, { radar: true, prayer: true, args: [...args] }))),
    run1Squad('extra:clone-run1-noeat-x1', { prayer: false, prey: '0,1,0', gang: { eatAt: 0 } }),
    run1Squad('extra:clone-run1-nopray-x1', { prayer: false, prey: '0,1,0', gang: { prayerLag: [0, 0, 0, 0, 0, 0, 0, 0, 1] } }),
    ...([['anti2', noAntipoison, 2], ['anti1', noAntipoison, 1], ['anti0', noAntipoison, 0], ['anti2-food', foodForAntipoison, 2], ['anti0-food', foodForAntipoison, 0]] as const)
      .map(([tag, change, from]) => withPackFrom(cloneSquad(`extra:clone-squad-5-chainbind-${tag}-x1`, 'live-walker-iron-rune-chain-bind', 5, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']), 5, change, from)),
    // Focus fire: the never-skull guard off (each member takes a skull to hit any gang account, not only the one that hit
    // it first) and the kill order Goondelf, Sugma, Ligma (research/gang-clones.md "Focus fire and the kill order").
    cloneSquad('extra:clone-squad-4-chainbind-focus-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'NEVER_SKULL=0', 'SQUAD_ORDER=goondelf,sugma,ligma']),
    // The repeat cycle: each clone comes back twice (SQUAD_GANG_REPEAT=2) after a death or a walk out, re-kitted from a bank
    // that holds its kit three times, over 25 minutes of game time.
    ((): BenchCase => {
      const c = cloneSquad('extra:clone-squad-4-chainbind-repeat-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=25', 'STALL_TICKS=3000', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'SQUAD_GANG_REPEAT=2']);
      const kitBank = (cfg: SaveConfig) => {
        const n = new Map<number, number>();
        for (const i of [...(cfg.equipment ?? []), ...(cfg.inventory ?? [])]) n.set(i.id, (n.get(i.id) ?? 0) + (i.count ?? 1) * 3);
        n.set(385, (n.get(385) ?? 0) + 200);
        return [...n].map(([id, count]) => ({ id, count }));
      };
      return { ...c, companions: c.companions!.map((comp, i) => (i < 3 ? comp : { ...comp, presetConfig: { ...comp.presetConfig!, bank: kitBank(comp.presetConfig!) } })) };
    })(),
    // The parts of the tribrid kit on the chain-bind kit: rune arrows in place of the iron ones, and the three boosts of
    // the tribrid pack (super attack, super strength, ranging) in place of three sharks.
    ...([
      ['runearrow', (cfg: SaveConfig): SaveConfig => ({ ...cfg, equipment: cfg.equipment?.map(e => (e.id === IRON_ARROW ? { ...e, id: 892 } : e)) })],
      ['boost', (cfg: SaveConfig): SaveConfig => { let n = 0; const inv = cfg.inventory!.filter(i => !(i.id === SHARK && n++ < 3)); return { ...cfg, inventory: [...inv, { id: 2436, count: 1 }, { id: 2440, count: 1 }, { id: 2444, count: 1 }] }; }],
    ] as const).map(([tag, change]) => withPack(cloneSquad(`extra:clone-squad-4-chainbind-${tag}-x1`, 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1']), 4, change)),
    // The boost kit under the never-skull guard: `pile` sends the three clones on member 0, as the live gang piles on one
    // player on a multi-way tile; `single` holds the gang's own single-way post, where the game lets one attacker on each
    // of ours (research/gang-clones.md "The post under the guard").
    ...([
      ['pile', ['SQUAD_GANG_PREY=0']],
      ['single', ['POST=3078,3640', 'ALLOW_SINGLE=1']],
      ['arrow-single', ['POST=3078,3640', 'ALLOW_SINGLE=1']],
    ] as const).map(([tag, extra]) => withPack(cloneSquad(`extra:clone-squad-4-chainbind-boost-${tag}-x1`, 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', ...extra]), 4,
      (cfg: SaveConfig): SaveConfig => { let n = 0; const inv = cfg.inventory!.filter(i => !(i.id === SHARK && n++ < 3));
        // `arrow-single`: rune arrows in place of the iron ones as well.
        const equipment = tag.startsWith('arrow') ? cfg.equipment?.map(e => (e.id === IRON_ARROW ? { ...e, id: 892 } : e)) : cfg.equipment;
        return { ...cfg, equipment, inventory: [...inv, { id: 2436, count: 1 }, { id: 2440, count: 1 }, { id: 2444, count: 1 }] }; })),
    // One skulled member: the guard on for members 0-2 and off for member 3, that no gang account hits.
    cloneSquad('extra:clone-squad-4-chainbind-oneskull-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'SQUAD_SKULLED=3', 'SQUAD_ORDER=goondelf,sugma,ligma']),
    cloneSquad('extra:clone-squad-4-chainbind-nomarch-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'MARCH=0', 'PULL=0']),
    cloneSquad('extra:clone-pilot-4-chainbare-nomarch-x1', 'live-walker-iron-rune-chain-bare', 4, ['MAX_MINUTES=10', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'MARCH=0', 'PULL=0']),
    cloneSquad('extra:clone-pilot-4-chainbare-single-x1', 'live-walker-iron-rune-chain-bare', 4, ['MAX_MINUTES=10', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'MARCH=0', 'PULL=0', 'POST=3075,3640', 'ALLOW_SINGLE=1']),
    cloneSquad('extra:clone-squad-4-chainbind-single-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'POST=3075,3640', 'ALLOW_SINGLE=1']),
    cloneSquad('extra:clone-squad-4-chainbind-east-x1', 'live-walker-iron-rune-chain-bind', 4, ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', 'POST=3160,3540'], 'seen', { x: 3160, z: 3512 }),
    ...([['nofreeze', { freeze: false }], ['freezelow', { freeze: 'low' }], ['spec1', { specBelow: 1 }], ['eat50', { eatAt: 50 }], ['eat70', { eatAt: 70 }], ['melee', { rotation: ['melee'] }], ['ranged', { rotation: ['ranged'] }], ['nochase', { chaseBelow: 0 }], ['focus7', { focusRunner: 0.7 }]] as const)
      .map(([tag, change]) => cloneSquad(`extra:clone-squad-4-chainbind-${tag}-x1`, 'live-walker-iron-rune-chain-bind', 4,
        ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', `SQUAD_OPTS=${JSON.stringify({ cureNow: true, eatAt: 60, freeze: 'flee', focusRunner: 0.4, chaseBelow: 0.4, freezeMagicCap: 49, dropForStrip: null, specBelow: 0.45, ...change })}`])),
    ...([['', 'live-walker-iron-rune-chain-bind', {}], ['spec1-', 'live-walker-iron-rune-chain-bind', { specBelow: 1 }], ['axe-', 'live-walker-iron-rune-chain-bind-axe', {}], ['axe-spec1-', 'live-walker-iron-rune-chain-bind-axe', { specBelow: 1 }]] as const)
      .map(([tag, kit, change]) => cloneSquad(`extra:clone-squad-5-chainbind-${tag}special-x1`, kit, 5,
        ['MAX_MINUTES=8', 'SQUAD_GANG_HUNT=1', 'SQUAD_GANG_SPLIT=1', ...(kit.endsWith('-axe') ? ['PK_AXE=1'] : []), `SQUAD_OPTS=${JSON.stringify({ cureNow: true, eatAt: 60, freeze: 'flee', focusRunner: 0.4, chaseBelow: 0.4, freezeMagicCap: 49, dropForStrip: null, specBelow: 0.45, ...change })}`])),
    atBank(cloneGang('extra:clone-cycle-solo-x1', 'live-walker-iron-snare-rune-nopot', CLONE_NAMES, 1, ['SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=3000', 'SPAR_TRIPS=6', 'SPAR_PICKUP=1', 'SPAR_B_TRIPS=4', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000', 'SPAR_B_OPTS={"protectItem":false}'], 'seen', EDGE_BANK_SNARE), GANKER_POST),
    atBank(gangCase('extra:gang-live-fast-x1', 'live-walker-iron', 'ganker-dds', 1, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK), GANKER_POST),
    atBank(gangCase('extra:gang-live-fast-x2', 'live-walker-iron', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK), GANKER_POST),
    atBank(gangCase('extra:gang-live-fast-p-x2', 'live-walker-iron-p', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK), GANKER_POST),
    atBank(gangCase('extra:gang-live-fast-psuper-x2', 'live-walker-iron-psuper', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK), GANKER_POST),
    atBank(gangCase('extra:gang-live-fast-snarep-x2', 'live-walker-iron-snarep', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK_SNARE), GANKER_POST),
    atBank(gangCase('extra:gang-live-fast-snare-x2', 'live-walker-iron-snare', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK_SNARE), GANKER_POST),
    ...['nopot', 'noanti', 'bare', 'addy', 'rune', 'mith', 'addyp', 'addyp-nopot', 'p-nopot', 'helm-nopot', 'rune-nopot', 'runeshop-nopot', 'runeshop-cape-nopot'].map(v => atBank(gangCase(`extra:gang-live-cheap-${v}-x2`, `live-walker-iron-snare-${v}`, 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 3, undefined, EDGE_BANK_SNARE), GANKER_POST)),
    atBank(gangCase('extra:gang-live-chain-solo-x2', 'live-walker-iron-rune-chain-bare', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 1, undefined, [...EDGE_BANK_SNARE, { id: 884, count: 2000 }]), GANKER_POST),
    atBank(gangCase('extra:gang-live-blast-solo-x2', 'live-walker-iron-rune-chain-blast', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 1, undefined, [...EDGE_BANK_SNARE, { id: 884, count: 2000 }, { id: 554, count: 3000 }, { id: 560, count: 600 }, { id: 556, count: 3000 }]), GANKER_POST),
    atBank(gangCase('extra:gang-live-chainbind-solo-x2', 'live-walker-iron-rune-chain-bind', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 1, undefined, [...EDGE_BANK_SNARE, { id: 884, count: 2000 }]), GANKER_POST),
    ...([[1, 'solo'], [2, 'duo']] as const).map(([size, name]) => atBank(gangCase(`extra:gang-live-cheap-rune-nopot-${name}-x2`, 'live-walker-iron-snare-rune-nopot', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], size, undefined, EDGE_BANK_SNARE), GANKER_POST)),
    atBank(gangCase('extra:gang-live-cheap-rune-nopot-solo-skull-x2', 'live-walker-iron-snare-rune-nopot', 'ganker-dds-skull', 2, GANKER_POST, ['SPAR_B=ganker-live', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=1200', 'SPAR_B_TRIPS=2', 'SPAR_B_FOLLOW=1', 'SPAR_B_REST=150', 'SPAR_WAIT=60', 'STALL_TICKS=3000'], 1, undefined, EDGE_BANK_SNARE), GANKER_POST),
    gangCase('extra:gang-ganker-dds-live-walker-prepot-x2', 'live-walker', 'ganker-dds', 2, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400'], 3, undefined, EDGE_BANK),
    gangCase('extra:gang-ganker-max-gang-walker-sticky-near-x2', 'gang-walker', 'ganker-max', 2, GANG_EDGE, ['SPAR_B=ganker-sticky', 'SPAR_A=gang-hunter', 'SPAR_PRETRIP=1', 'SPAR_CAP=2400'], 3, undefined, EDGE_BANK),
    { ...gangCase('extra:gang-ganker-escape-x4', 'runner', 'ganker-dds', 4, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A_OPTS={"escapeAt":60}']), pass: s => ok(s) && / escaped=4 /.test(s) },
    { ...gangCase('extra:gang-ganker-escape-worn-x4', 'gang-hunter', 'ganker-max', 4, GANKER_POST, ['SPAR_B=ganker', 'SPAR_A=gang-hunter'], 3, 3), pass: s => ok(s) && / escaped=4 /.test(s) },
    ...(['staff', 'snare', 'auto'] as const).map((kit): BenchCase => ({
      key: `extra:hunt-trip-${kit}`, engineEnv: sparEngine, script: 'scripts/measure/pk-hunt-trip.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', '900', kit], pass: kit === 'auto' ? s => ok(s) && /HUNT trip bow/.test(s) : ok, output: /kills=(\d+)/,
      presetConfig: { ...sparFixture(3092, 3496), inventory: [], bank: [{ id: 861, count: 1 }, { id: 557, count: 200 }, { id: 555, count: 200 }, { id: 561, count: 100 }, { id: 2434, count: 4 }, { id: 1712, count: 2 },
        { id: 2436, count: 2 }, { id: 2440, count: 2 }, { id: 2444, count: 2 }, { id: 385, count: 60 }, ...(kit === 'staff' ? [{ id: 1401, count: 1 }, { id: 556, count: 600 }, { id: 565, count: 200 }] : [])] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3094, 3540, { food: 0 }) }],
    })),
    ...['tribrid', 'tribrid-food', 'tribrid-bowbind', 'tribrid-bowbind-staff', 'tribrid-dragon-sara-sharks', 'tribrid-pots', 'tribrid-snare', 'tribrid-snare-sara', 'tribrid-snare-dhide', 'tribrid-snare-swap', 'tribrid-dragon', 'tribrid-snare-sara-mlb', 'tribrid-dragon-sara', 'tribrid-snare-sara-f14', 'tribrid-dragon-f14', 'tribrid-dragon-capeswap', 'tribrid-sara-mace', 'tribrid-sara-dls']
      .map(kit => sparMatrix(`extra:spar-escape-${kit}-x8`, Array.from({ length: 8 }, () => [kit, 'runner'] as const), ['SPAR_SCENARIO=escape'], { x: 3125, z: 3790 })),
    sparMatrix('extra:spar-escape-tribrid-snare-x12', Array.from({ length: 12 }, () => ['tribrid-snare', 'runner'] as const), ['SPAR_SCENARIO=escape'], { x: 3125, z: 3790 }),
    sparMatrix('extra:spar-head-snare-sara-x12', Array.from({ length: 12 }, (_, i) => ((i >> 1) % 2 ? ['tribrid-snare', 'tribrid-snare-sara'] : ['tribrid-snare-sara', 'tribrid-snare']) as [string, string])),
    ...['tribrid-snare', 'tribrid-snare-addy', 'tribrid-snare-sara', 'tribrid-snare-dhide', 'tribrid-snare-swap', 'tribrid-dragon', 'tribrid-snare-sara-mlb', 'tribrid-dragon-sara', 'tribrid-snare-sara-f14', 'tribrid-dragon-f14', 'tribrid-dragon-capeswap', 'tribrid-sara-mace', 'tribrid-sara-dls', 'hybrid']
      .map(kit => sparMatrix(`extra:spar-rivals-${kit}-x12`, Array.from({ length: 12 }, (_, i) => [kit, ['melee', 'hybrid', 'ranger'][i % 3]!] as const))),
    sparMatrix('extra:spar-league-lean-x8', LEAGUE.map(o => ['tribrid-lean', o.kit] as const), [`SPAR_B_PROFILES=${LEAGUE.map(o => o.profile).join(',')}`]),
    ...Object.keys(KITS).filter(kit => kit !== 'melee' && !KITS[kit]!.skills).map(kit => sparMatrix(`extra:spar-duel-${kit}-vs-melee-x8`, Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? ['melee', kit] : [kit, 'melee']) as [string, string]))),
    ...Object.keys(KITS).filter(kit => kit !== 'tribrid' && !KITS[kit]!.skills).map(kit => sparMatrix(`extra:spar-duel-${kit}-x8`, Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? ['tribrid', kit] : [kit, 'tribrid']) as [string, string]))),
    ...(['pure-iban', 'pure-bolt'] as const).map(kit => sparMatrix(`extra:spar-${kit}-vs-skiller-x4`, Array.from({ length: 4 }, () => [kit, 'skiller'] as const), [], { x: 3125, z: 3790 })),
    sparMatrix('extra:spar-pure-rock-vs-skiller-x4', Array.from({ length: 4 }, () => ['pure-rock', 'skiller'] as const), [], { x: 3055, z: 3872 }),
    ...Array.from({ length: Math.ceil(BUILD_PAIRS.length / BUILD_CASE_PAIRS) }, (_, n) => sparMatrix(`extra:spar-builds-${n + 1}`, BUILD_PAIRS.slice(n * BUILD_CASE_PAIRS, (n + 1) * BUILD_CASE_PAIRS), ['SPAR_PROCS=8', 'SPAR_CAP=600'], { x: 3125, z: 3790 })),
    sparMatrix('extra:spar-head-tank-dragon-x14', Array.from({ length: 14 }, (_, i) => (i % 2 ? ['dragon', 'tank-range'] : ['tank-range', 'dragon']) as [string, string]), ['SPAR_PROCS=8', 'SPAR_CAP=600'], { x: 3125, z: 3790 }),
    ...Array.from({ length: Math.ceil(BUILD_PAIRS_2.length / BUILD_CASE_PAIRS) }, (_, n) => sparMatrix(`extra:spar-builds2-${n + 1}`, BUILD_PAIRS_2.slice(n * BUILD_CASE_PAIRS, (n + 1) * BUILD_CASE_PAIRS), ['SPAR_PROCS=8', 'SPAR_CAP=600'], { x: 3125, z: 3790 })),
    // Five groups of a walker with 8 sharks and no weapon, a hunter 2 tiles behind it and a guard beside it, at Wilderness level 30
    // in single-way land. The -off case leaves the guard standing.
    ...(['1', '0'] as const).map((guard): BenchCase => {
      const letters = 'bcdefghijklmnopqrstuvwxyz'.slice(0, 14).split('');
      const walker = (): SaveConfig => { const c = sparFixture(3105, 3755, { food: 8 }); return { ...c, equipment: c.equipment!.filter(e => ![2, 3, 5, 13].includes(e.slot)), inventory: c.inventory!.filter(i => i.id === 385 || i.id === 2434) }; };
      const at = (i: number): SaveConfig => (i % 3 === 0 ? walker() : i % 3 === 1 ? kitFixture('tribrid', 3105, 3757) : kitFixture('tribrid', 3106, 3756));
      return { key: `extra:spar-bodyguard-${guard === '1' ? 'on' : 'off'}-x5`, engineEnv: sparEngine, script: 'scripts/measure/pk-bodyguard-proof.ts', preset: 'fresh_lumbridge',
        scriptArgs: [...letters.map(l => `{bot:${l}}`), 'PROFILE=hunter', `GUARD=${guard}`], presetConfig: at(0), companions: letters.map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: at(i + 1) })),
        pass: s => ok(s) && /^BODYGUARD_SUM ok=true /m.test(s), timeoutMs: 240_000 };
    }),
    // One late weapon against the dagger and magic shortbow on the same armour: melee by scimitar and whip, ranged by
    // Karil's crossbow and the crystal bow (packages/core/src/pk-kits/kits-tribrid.ts, the late kits).
    ...['late-scimitar', 'late-whip', 'late-whip-dagger', 'late-karil', 'late-crystal'].map(kit => sparMatrix(`extra:spar-gear-${kit}-x8`, Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? ['tribrid-dragon-sara-sharks', kit] : [kit, 'tribrid-dragon-sara-sharks']) as [string, string]))),
    // The hold by Ice Blitz and by Ice Barrage against the hold by Entangle, on the whip kit.
    ...['late-whip-ice-blitz', 'late-whip-ice-barrage'].map(kit => sparMatrix(`extra:spar-gear-${kit}-x8`, Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? ['late-whip-dagger', kit] : [kit, 'late-whip-dagger']) as [string, string]))),
    // The ranger boots on the whip kit: no boots, rune boots, and the full kit against itself as the control.
    ...['late-whip-dagger-no-boots', 'late-whip-dagger-rune-boots', 'late-whip-dagger'].map(kit => sparMatrix(`extra:spar-boots-${kit}-x8`, Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? ['late-whip-dagger', kit] : [kit, 'late-whip-dagger']) as [string, string]))),
    // The Duel Arena kits, each against four builds that a rival can bring: Verac's set, the plate, the robes with Ice Barrage and the
    // army's whip kit. The same kit on both sides is the control: the start side counts (pk-spar.ts).
    ...['duel-verac', 'duel-plate-nostaff', 'duel-robes-ice', ARMY_TARGET_KIT].flatMap(rival => Object.keys(KITS).filter(k => k.startsWith('duel-') && !k.endsWith('-open'))
      .map(kit => sparMatrix(`extra:spar-duelkit-${kit}-vs-${rival}-x8`, Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? [rival, kit] : [kit, rival]) as [string, string]), ['SPAR_A=champion', 'SPAR_B=champion']))),
    // The overhead by the main weapon of the rival: against each rival with one style, and one that changes. Both wear the same kit but for the mage.
    ...Object.entries(GUARD_RIVALS).flatMap(([rival, [theirKit, theirs]]) => Object.entries(GUARDS).map(([name, o]) => sparMatrix(`extra:spar-duelopt-guard-${name}-vs-${rival}-x8`,
      Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? [theirKit, 'duel-verac-food'] : ['duel-verac-food', theirKit]) as [string, string]),
      ['SPAR_A=champion', 'SPAR_B=champion', 'SPAR_SWAP=1', `SPAR_A_OPTS=${JSON.stringify(o)}`, `SPAR_B_OPTS=${JSON.stringify(theirs)}`]))),
    // Whole builds, the kit with its own turns, against the strongest rivals. Every side prays by the rival's main weapon (mainStyle).
    ...Object.entries(DUEL_RIVALS).flatMap(([rival, [theirKit, theirs]]) => Object.entries(SPAR_BUILDS).map(([name, [kit, o]]) => sparMatrix(`extra:spar-duelopt-build-${name}-vs-${rival}-x8`,
      Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? [theirKit, kit] : [kit, theirKit]) as [string, string]),
      ['SPAR_A=champion', 'SPAR_B=champion', 'SPAR_SWAP=1', `SPAR_A_OPTS=${JSON.stringify({ ...PRAY, ...o })}`, `SPAR_B_OPTS=${JSON.stringify({ ...PRAY, ...theirs })}`]))),
    // One fight option changed for the duel kit, on both kits the same, and against the plate. The sides change (SPAR_SWAP).
    ...['duel-verac-food', 'duel-plate-nostaff'].flatMap(rival => Object.entries(DUEL_OPTIONS).map(([name, o]) => sparMatrix(`extra:spar-duelopt-${name}-vs-${rival}-x8`,
      Array.from({ length: 8 }, (_, i) => ((i >> 1) % 2 ? [rival, 'duel-verac-food'] : ['duel-verac-food', rival]) as [string, string]), ['SPAR_A=champion', 'SPAR_B=champion', 'SPAR_SWAP=1', `SPAR_A_OPTS=${JSON.stringify(o)}`]))),
    // Ice Barrage as an attack: side A casts it at each chance, and not once before the target runs.
    sparMatrix('extra:spar-ice-barrage-often-x8', Array.from({ length: 8 }, () => ['late-whip-ice-barrage', 'late-whip-dagger'] as [string, string]),
      ['SPAR_A=champion', 'SPAR_B=champion', 'SPAR_CAP=900', 'SPAR_A_OPTS={"freeze":true,"freezeEarlyMax":null}']),
    sparCase('extra:spar-gap', sparFixture(3088), sparFixture(3100)),
    sparCase('extra:spar-trees', sparFixture(3099, 3536), sparFixture(3105, 3536)),
    sparCase('extra:spar-escape', sparFixture(3125, 3790), sparFixture(3127, 3790, { food: 3, glory: true }), ['SPAR_SCENARIO=escape']),
    { key: 'extra:spar-escape-full-pack', engineEnv: sparEngine, script: 'scripts/measure/pk-escape-proof.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}'], presetConfig: sparFixture(3094, 3700, { food: 19 }),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: sparFixture(3096, 3700) }],
      pass: s => ok(s) && /PK_ESCAPE_PROOF \{"ok":true,/.test(s), timeoutMs: 90_000 },
    { key: 'extra:spar-spear-protected', engineEnv: sparEngine, script: 'scripts/measure/pk-spear-proof.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}'], presetConfig: (() => {
        const fixture = kitFixture('tribrid-snare-spear', 3150, 3560);
        return { ...fixture, inventory: fixture.inventory!.filter(i => ![2436, 2440, 2444].includes(i.id)) };
      })(),
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { ...sparFixture(3151, 3560), varps: { ...sparFixture(3151, 3560).varps, 172: 1 } } }],
      pass: s => ok(s) && /PK_SPEAR_PROOF \{"ok":true,/.test(s), timeoutMs: 90_000 },
    sparBatch('extra:spar-escape-x8', 8, sparFixture(3125, 3790), sparFixture(3127, 3790, { food: 3, glory: true }), ['SPAR_SCENARIO=escape']),
    // At Wilderness level 30, where the glory works at once, so the refusal and the walk south are the whole escape.
    sparBatch('extra:spar-escape-teleblock-x8', 8, sparFixture(3125, 3755, { food: 15, teleBlock: true }), sparFixture(3127, 3755, { food: 3, glory: true }), ['SPAR_SCENARIO=escape-teleblock']),
    sparBatch('extra:spar-x8', 8, sparFixture(3094), sparFixture(3096)),
    sparBatch('extra:spar-x16', 16, sparFixture(3094), sparFixture(3096), ['SPAR_PROCS=8']),
    sparBatch('extra:spar-escape-spell-x8', 8, sparFixture(3125, 3790), sparFixture(3127, 3790, { food: 3, teleport: true }), ['SPAR_SCENARIO=escape-spell']),
    sparBatch('extra:spar-escape-spell-pots-x8', 8, sparFixture(3125, 3790, { potions: true }), sparFixture(3127, 3790, { food: 3, teleport: true }), ['SPAR_SCENARIO=escape-spell']),
    sparBatch('extra:spar-escape-god-x8', 8, sparFixture(3125, 3790, { god: true }), sparFixture(3127, 3790, { food: 3, glory: true }), ['SPAR_SCENARIO=escape-god']),
    sparBatch('extra:spar-escape-spell-god-x8', 8, sparFixture(3125, 3790, { god: true }), sparFixture(3127, 3790, { food: 3, teleport: true }), ['SPAR_SCENARIO=escape-spell-god']),
    sparBatch('extra:spar-flee-x8', 8, sparFixture(3125, 3790, { food: 3, glory: true }), sparFixture(3127, 3790, { potions: true }), ['SPAR_SCENARIO=flee']),
    sparBatch('extra:spar-escape-pots-x8', 8, sparFixture(3125, 3790, { potions: true }), sparFixture(3127, 3790, { food: 3, glory: true }), ['SPAR_SCENARIO=escape']),
    sparCase('extra:spar-escape-pots', sparFixture(3125, 3790, { potions: true }), sparFixture(3127, 3790, { food: 3, glory: true }), ['SPAR_SCENARIO=escape']),
    sparCase('extra:spar-escape-spell', sparFixture(3125, 3790), sparFixture(3127, 3790, { food: 3, teleport: true }), ['SPAR_SCENARIO=escape-spell']),
  ];
}
