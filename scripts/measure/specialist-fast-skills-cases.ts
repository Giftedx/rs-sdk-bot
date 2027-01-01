// BenchCase definitions for the 6 fresh-clock fast-skill specialist Rank #1 winners.
import type { SaveConfig } from '../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { CRAFTING_CW_BATCH, CRAFTING_CW_NOTED_SUPPLIES } from '../crafting-specialist';
import { DEFAULT_STAGE_BANK as STAGE_SPOT, MAGIC_ARENA_GIVE, MAGIC_ARENA_NOTED } from '../../packages/workers/src/logistics/specialist-supply';
import { ITEM_IDS } from '../fast-skills-lib';
import {
 HERBLORE_KIT_BATCH,
 HERBLORE_NOTED_SUPPLIES,
} from '../herblore-specialist';
import { LUMBRIDGE_SAFE_SPOT, MAGIC_BATCHES } from '../magic-specialist';
import { CERT_DRAGON_BONES_ID, PRAYER_EDGEVILLE_KIT, PRAYER_HELPER_COUNT } from '../prayer-specialist';
import {
 AIR_ALTAR_STAND,
 BODY_RUNNER_COUNT,
 CERT_BLANKRUNE_ID,
 COINS_ID,
 KARAMJA_MEMBERS_GATE,
 NATURE_AIR_HELPER_COUNT,
 NATURE_ALTAR_CRAFTER,
 NATURE_ALTAR_STAND,
 NATURE_DEFAULT_HELPERS,
 NATURE_FEEDER_COUNT,
 NATURE_RUINS,
 NATURE_STANDING_HELPER_COUNT,
 NATURE_TALISMAN_ID,
 SOUL_RUNE_ID,
} from '../runecraft-specialist';
import { CASTER_INDEX, CASTER_RUNES, deliveryOf, helperTotals, parseSmithStock, relayTotals, SEERS_BANK_SPOT, SMITH_GIVERS, smithLoads } from '../../packages/workers/src/logistics/smithing-relay';
import { AIR_KIT_STAND } from '../../packages/workers/src/runecraft/nature-start';
import type { BenchCase } from './bench-case-types';

const SUFFIXES = 'bcdefghijklmnopqrstuvwxyz0123456789';
/** Full packs that wait inside the Nature altar in the craft-only case. */
const NATURE_ALTAR_PACKS = 30;

const STACKABLE_IDS = new Set<number>([
 ITEM_IDS.airrune,
 ITEM_IDS.waterrune,
 ITEM_IDS.earthrune,
 ITEM_IDS.firerune,
 ITEM_IDS.mindrune,
 ITEM_IDS.cosmicrune,
 ITEM_IDS.lawrune,
 ITEM_IDS.bloodrune,
 ITEM_IDS.bodyrune,
 ...CASTER_RUNES.map(r => r.id),
 561,
 995,
 CERT_BLANKRUNE_ID,
 ...HERBLORE_NOTED_SUPPLIES.map(s => s.certId),
 ...CRAFTING_CW_NOTED_SUPPLIES.map(s => s.certId),
 ...MAGIC_ARENA_NOTED.map(s => s.certId),
 CERT_DRAGON_BONES_ID,
]);

export function expandInventory(items: readonly { id: number; count: number }[]): { id: number; count: number }[] {
 const out: { id: number; count: number }[] = [];
 for (const row of items) {
  if (STACKABLE_IDS.has(row.id)) {
   out.push({ id: row.id, count: row.count });
  } else {
   for (let i = 0; i < row.count; i++) out.push({ id: row.id, count: 1 });
  }
 }
 if (out.length > 28) throw Error(`companion inventory exceeds 28 slots (${out.length})`);
 return out;
}

export function freshTutorialStart(): SaveConfig {
 return { position: { x: 3094, z: 3106, level: 0 }, varps: { 281: 0 } };
}

function helperArg(count: number): string {
 return 'HELPERS=' + Array.from({ length: count }, (_, i) => `{bot:${SUFFIXES[i]!}}`).join(',');
}

const okSpecialist = (stdout: string) =>
 /\bRESULT ok\b/.test(stdout) && /\blevel=99\b/.test(stdout) && !/\bRESULT fail\b/.test(stdout);

/** The start of one smithing helper: load 1 in the backpack at Seers' Village, or the caster in Lumbridge. */
export function smithingHelperSave(index: number, stock?: string): SaveConfig {
 const loads = smithLoads(parseSmithStock(stock));
 const caster = index === CASTER_INDEX;
 const pack = caster ? CASTER_RUNES : deliveryOf(loads, index);
 const bank = helperTotals(loads, index)
  .map(t => ({ id: t.id, count: t.count - (pack.find(p => p.id === t.id)?.count ?? 0) }))
  .filter(t => t.count > 0);
 return {
  position: caster ? { x: 3222, z: 3223, level: 0 } : { ...SEERS_BANK_SPOT },
  ...(caster ? { skills: { Magic: 90 } } : {}),
  inventory: expandInventory(pack),
  bank,
 };
}

function staticCompanion(
 index: number,
 pos: { x: number; z: number; level: number },
 items: readonly { id: number; count: number }[],
): { suffix: string; preset: string; presetConfig: SaveConfig } {
 return {
  suffix: SUFFIXES[index]!,
  preset: 'fresh_lumbridge',
  presetConfig: {
   position: pos,
   inventory: expandInventory(items),
  },
 };
}

export const SPECIALIST_FAST_SKILLS_CASES: readonly BenchCase[] = [
 {
  key: 'skiller:prayer:specialist',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['prayer', 'specialist', 'CAP=1350', helperArg(PRAYER_HELPER_COUNT)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: 3222, z: 3223, level: 0 }, PRAYER_EDGEVILLE_KIT.give),
  ],
 },
 {
  key: 'skiller:smithing:specialist',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['smithing', 'specialist', 'CAP=1350', helperArg(SMITH_GIVERS)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: Array.from({ length: SMITH_GIVERS }, (_, i) => ({ suffix: SUFFIXES[i]!, preset: 'fresh_lumbridge', presetConfig: smithingHelperSave(i) })),
 },
 {
  key: 'skiller:runecraft:specialist',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['runecraft', 'specialist', 'CAP=2300', helperArg(1 + BODY_RUNNER_COUNT)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: 3222, z: 3223, level: 0 }, [
    { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
    { id: ITEM_IDS.air_talisman, count: 1 },
    { id: ITEM_IDS.body_talisman, count: 1 },
    { id: ITEM_IDS.blankrune, count: 25 },
   ]),
   ...Array.from({ length: BODY_RUNNER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[1 + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { x: 3050, z: 3442, level: 0 },
     inventory: expandInventory([
      { id: ITEM_IDS.body_talisman, count: 1 },
      { id: ITEM_IDS.blankrune, count: 26 },
     ]),
     bank: [{ id: ITEM_IDS.blankrune, count: 500 }],
    },
   })),
  ],
 },
 {
  key: 'extra:runecraft-specialist-nature',
  script: 'scripts/runecraft-specialist.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['--nature', 'CAP=1600', helperArg(NATURE_DEFAULT_HELPERS)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: AIR_KIT_STAND[0], z: AIR_KIT_STAND[1], level: 0 }, [
    { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
    { id: ITEM_IDS.air_talisman, count: 1 },
    { id: NATURE_TALISMAN_ID, count: 1 },
    { id: ITEM_IDS.blankrune, count: 25 },
   ]),
   {
    suffix: SUFFIXES[1]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { x: 3223, z: 3222, level: 0 },
     skills: { Magic: 85 },
     inventory: expandInventory([
      { id: SOUL_RUNE_ID, count: 5 },
      { id: ITEM_IDS.lawrune, count: 5 },
      { id: ITEM_IDS.waterrune, count: 5 },
     ]),
    },
   },
   {
    suffix: SUFFIXES[2]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { x: KARAMJA_MEMBERS_GATE.standX, z: KARAMJA_MEMBERS_GATE.standZ, level: 0 },
     skills: { Hitpoints: 99, Defence: 99 },
     inventory: [],
    },
   },
   ...Array.from({ length: NATURE_AIR_HELPER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[3 + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { ...AIR_ALTAR_STAND },
     inventory: expandInventory([
      { id: ITEM_IDS.air_talisman, count: 1 },
      { id: ITEM_IDS.blankrune, count: 26 },
     ]),
     bank: [{ id: ITEM_IDS.blankrune, count: 200 }],
    },
   })),
   ...Array.from({ length: NATURE_STANDING_HELPER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[3 + NATURE_AIR_HELPER_COUNT + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { ...NATURE_ALTAR_STAND },
     inventory: expandInventory([{ id: ITEM_IDS.blankrune, count: 28 }]),
    },
   })),
   ...Array.from({ length: NATURE_FEEDER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[3 + NATURE_AIR_HELPER_COUNT + NATURE_STANDING_HELPER_COUNT + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { ...NATURE_RUINS },
     skills: { Hitpoints: 99, Defence: 99, Attack: 99, Strength: 99 },
     inventory: expandInventory([
      { id: NATURE_TALISMAN_ID, count: 1 },
      { id: COINS_ID, count: 50_000 },
      { id: CERT_BLANKRUNE_ID, count: 400 },
      { id: ITEM_IDS.blankrune, count: 25 },
     ]),
    },
   })),
  ],
 },
 {
  key: 'extra:runecraft-nature-way',
  script: 'scripts/runecraft-specialist.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['--nature', 'CAP=560', helperArg(NATURE_DEFAULT_HELPERS)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: AIR_KIT_STAND[0], z: AIR_KIT_STAND[1], level: 0 }, [
    { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
    { id: ITEM_IDS.air_talisman, count: 1 },
    { id: NATURE_TALISMAN_ID, count: 1 },
    { id: ITEM_IDS.blankrune, count: 25 },
   ]),
   {
    suffix: SUFFIXES[1]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { x: 3223, z: 3222, level: 0 },
     skills: { Magic: 85 },
     inventory: expandInventory([
      { id: SOUL_RUNE_ID, count: 5 },
      { id: ITEM_IDS.lawrune, count: 5 },
      { id: ITEM_IDS.waterrune, count: 5 },
     ]),
    },
   },
   {
    suffix: SUFFIXES[2]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { x: KARAMJA_MEMBERS_GATE.standX, z: KARAMJA_MEMBERS_GATE.standZ, level: 0 },
     skills: { Hitpoints: 99, Defence: 99 },
     inventory: [],
    },
   },
   ...Array.from({ length: NATURE_AIR_HELPER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[3 + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { ...AIR_ALTAR_STAND },
     inventory: expandInventory([
      { id: ITEM_IDS.air_talisman, count: 1 },
      { id: ITEM_IDS.blankrune, count: 26 },
     ]),
     bank: [{ id: ITEM_IDS.blankrune, count: 200 }],
    },
   })),
   ...Array.from({ length: NATURE_STANDING_HELPER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[3 + NATURE_AIR_HELPER_COUNT + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { ...NATURE_ALTAR_STAND },
     inventory: expandInventory([{ id: ITEM_IDS.blankrune, count: 28 }]),
    },
   })),
   ...Array.from({ length: NATURE_FEEDER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[3 + NATURE_AIR_HELPER_COUNT + NATURE_STANDING_HELPER_COUNT + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { ...NATURE_RUINS },
     skills: { Hitpoints: 99, Defence: 99, Attack: 99, Strength: 99 },
     inventory: expandInventory([
      { id: NATURE_TALISMAN_ID, count: 1 },
      { id: COINS_ID, count: 50_000 },
      { id: CERT_BLANKRUNE_ID, count: 400 },
      { id: ITEM_IDS.blankrune, count: 25 },
     ]),
    },
   })),
  ],
 },
 {
  key: 'extra:runecraft-nature-altar',
  script: 'scripts/runecraft-specialist.ts',
  preset: 'fresh_lumbridge',
  presetConfig: { position: { ...NATURE_ALTAR_CRAFTER }, skills: { Runecraft: 90 }, inventory: expandInventory([{ id: ITEM_IDS.blankrune, count: 28 }]) },
  scriptArgs: ['--nature', 'CAP=420', helperArg(NATURE_ALTAR_PACKS)],
  pass: stdout => /\bRESULT ok\b/.test(stdout),
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: Array.from({ length: NATURE_ALTAR_PACKS }, (_, i) => ({
   suffix: SUFFIXES[i]!,
   preset: 'fresh_lumbridge',
   presetConfig: { position: { ...NATURE_ALTAR_STAND }, inventory: expandInventory([{ id: ITEM_IDS.blankrune, count: 28 }]) },
  })),
 },
 {
  key: 'skiller:crafting:specialist',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['crafting', 'specialist', 'CAP=250', 'CRAFTING_MODE=cw', helperArg(1)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: 3222, z: 3223, level: 0 }, CRAFTING_CW_BATCH.give),
  ],
 },
 {
  key: 'skiller:herblore:specialist',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['herblore', 'specialist', 'CAP=600', helperArg(1)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: 3222, z: 3223, level: 0 }, HERBLORE_KIT_BATCH.give),
  ],
 },
 {
  key: 'skiller:magic:specialist',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: ['magic', 'specialist', 'CAP=1500', helperArg(MAGIC_BATCHES.length)],
  pass: okSpecialist,
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: MAGIC_BATCHES.map((batch, i) =>
   staticCompanion(i, i === 0 ? { x: 3222, z: 3223, level: 0 } : LUMBRIDGE_SAFE_SPOT, batch.give),
  ),
 },
];

export const STAGE_HOLDER_CASES: readonly BenchCase[] = [
 {
  // tools/stage-holder.ts moves each part of the smithing rehearsal from the donor to one holder.
  key: 'extra:stage-holder-parts',
  script: 'scripts/measure/stage-holder-proof.ts',
  preset: 'fresh_lumbridge',
  presetConfig: { position: { ...STAGE_SPOT }, inventory: [], bank: [...relayTotals(smithLoads()), ...CASTER_RUNES].map(i => ({ ...i })) },
  scriptArgs: ['{bot:b}', '{bot:c}'],
  pass: stdout => /^RESULT ok staged 2 parts\b/m.test(stdout),
  timeoutMs: 600_000,
  companions: ['b', 'c'].map(suffix => ({ suffix, preset: 'fresh_lumbridge', presetConfig: { position: { ...STAGE_SPOT }, inventory: [], bank: [] } })),
 },
];

export const SPECIALIST_FAST_SKILLS_EXTERNAL_CASES: readonly BenchCase[] = [
 {
  key: 'extra:specialist-runecraft',
  script: 'scripts/measure/specialist-bench.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: [
   Array.from({ length: 1 + BODY_RUNNER_COUNT }, (_, i) => `{bot:${SUFFIXES[i]!}}`).join(','),
   'scripts/runecraft-specialist.ts',
   'SUPPLIER_KIT=runecraft',
   'CAP=2300',
  ],
  pass: stdout => {
   const result = stdout.match(/^RESULT ok\b.*$/m)?.[0] ?? '';
   const ticks = Number(/\bticks=(\d+)/.exec(result)?.[1] ?? NaN);
   return !!result && /\blevel=99\b/.test(result) && !/\bRESULT fail\b/.test(stdout) && ticks <= 2207;
  },
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: 3222, z: 3223, level: 0 }, [
    { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
    { id: ITEM_IDS.air_talisman, count: 1 },
    { id: ITEM_IDS.body_talisman, count: 1 },
    { id: ITEM_IDS.blankrune, count: 25 },
   ]),
   ...Array.from({ length: BODY_RUNNER_COUNT }, (_, i) => ({
    suffix: SUFFIXES[1 + i]!,
    preset: 'fresh_lumbridge',
    presetConfig: {
     position: { x: 3050, z: 3442, level: 0 },
     inventory: expandInventory([
      { id: ITEM_IDS.body_talisman, count: 1 },
      { id: ITEM_IDS.blankrune, count: 26 },
     ]),
     bank: [{ id: ITEM_IDS.blankrune, count: 500 }],
    },
   })),
  ],
 },
 {
  key: 'skiller:magic:specialist-arena',
  script: 'scripts/measure/specialist-bench.ts',
  preset: 'fresh_lumbridge',
  presetConfig: freshTutorialStart(),
  scriptArgs: [helperArg(1).slice('HELPERS='.length), 'scripts/mage-specialist.ts', 'SUPPLIER_KIT=magic-arena', 'CAP=1300'],
  pass: stdout => {
   const result = stdout.match(/^RESULT ok\b.*$/m)?.[0] ?? '';
   const ticks = Number(/\bticks=(\d+)/.exec(result)?.[1] ?? NaN);
   return !!result && /\blevel=99\b/.test(result) && !/\bRESULT fail\b/.test(stdout) && ticks <= 862;
  },
  output: /ticks=(\d+)/,
  timeoutMs: 600_000,
  companions: [
   staticCompanion(0, { x: 3222, z: 3223, level: 0 }, [
    ...MAGIC_ARENA_GIVE,
    ...MAGIC_ARENA_NOTED.map(n => ({ id: n.certId, count: n.count })),
   ]),
  ],
 },
];
