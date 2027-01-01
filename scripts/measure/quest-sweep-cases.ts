// Quest, quest-sweep, and build-restricted quest bench cases and rival tick baselines.
import { varpsWithQuestsDone } from './live-goods';
import { PRESETS } from '../../packages/practice/src/presets';
import { ECTO_BONES } from '../../packages/workers/src/gather/ectofuntus';
import { AHOY } from '../../packages/workers/src/quest/ahoy';
import { LEGENDS_ITEMS, LEGENDS_PLANNER_LEVELS } from '../../packages/workers/src/quest/legends-helpers';
import { isMeal } from '../../packages/core/src/meals';
import { crestSpent } from '../../packages/workers/src/quest/resume';
import { UPASS_ENTRIES, UPASS_STAGES } from '../../packages/workers/src/quest/upass-resume';
import { questSweepElenaPreset } from '../../packages/practice/src/quest-sweep-proof';
import { aioCatalog } from '../aio';
import { KITS, overBuild } from '../../packages/planner/src/pk-kits';
import type { BenchCase } from './bench-case-types';
import { kitItems, kitSkills, levelsBeforeRoute, loggedOutOnce, ok } from './bench-case-helpers';
import { readFileSync } from 'node:fs';
import { completeQuestVarps, questPointVarps } from './skiller-bench-cases';
import { DESERT_QUEST_CASES } from './desert-quest-cases';
import { ALL_THREAD, CURSE_KIT_THREAD, DIG_OPAL_KIT_ORDER, DIG_ROPE_STEP, ENTRANA_VIAL_STEP, LEGENDS_BANK_LAWS, LUNDAIL_FLOAT, LUNDAIL_FLOAT_STEP, PLAN_ROWS, planRowSpec, RANGED_30_ARROWS, RANGED_30_ARROW_STEP, REGICIDE_FLOAT_ARGS, SHILO_VIAL_STEP, threadAndDigKitOrder, threadOrder, RUNECRAFT_LAWS, TUTAB_QUEST_LAWS } from '../ironman-live-run/plan-stages';

export const VIKING_BUILDS = ['zerker', 'range-tank', 'tank-range'] as const;
export const RANGED_PACK = 600;
// The lowest state at which the strict planner row monkey-madness can start (its requires and minLevel): Waterfall,
// Tree Gnome Village and The Grand Tree (Attack 99, Strength 83), Restless Ghost (Prayer 47), Imp Catcher and The Grand
// Tree (Magic 61), Tourist Trap and The Grand Tree (Agility 82), The Grand Tree's gate Hitpoints 37, the row's gate
// Thieving 57 (Fight Arena's 54,375 XP): the jail lock is a Thieving roll (mm_jail.rs2:4, stat_random 95-295), and at
// Thieving 1 the lock held the bot past its 240 tries in 4 of 12 hosted runs (47459396058).
// The strict route's sweep environment (scripts/ironman-live-run/plan-stages.ts STRICT_SWEEP_ENV, held equal by its test).
export const STRICT_SWEEP_CASE_ENV = [
    `QUEST_SWEEP_EMPTY_SHOPS=${[558, ...Array.from({ length: 7 }, (_, i) => 560 + i), 313, 314, 229, 227, 221, 882].join(',')}`,
    'QUEST_SWEEP_NO_TOLL_BANK=1', 'QUEST_SWEEP_STRICT_SOURCES=1',
];
// %chompybird_kills (varp 294) once the ogres have asked for onion, equa leaves and tomato, with the arrows made
// (quest_chompybird.constant:16-27).
const CHOMPY_ASKED = 1 | (1 << 1) | (1 << 2) | (1 << 4);
// STAGE_STATE of live MoreHaggis plan-30-wc-36-unlock.
const LIVE_GRAIL_SKILLS = { ...PRESETS.quest_grail!.skills, Attack: 99, Strength: 99, Defence: 91, Hitpoints: 99, Ranged: 1, Prayer: 47, Magic: 63, Agility: 82, Crafting: 66, Herblore: 60, Runecraft: 1 };
// STAGE_STATE of live HaggisNew plan-12-knights-sword, with the Woodcutting of plan-14-wc-3t-draynor.
const LIVE_BALL_SKILLS = { Attack: 99, Strength: 83, Defence: 1, Hitpoints: 44, Ranged: 1, Prayer: 47, Magic: 44, Cooking: 33, Woodcutting: 99, Firemaking: 31, Thieving: 99 };
// The first rows of live HaggisNew. After Cook's Assistant: the levels and the pack with the knife, the ghost's amulet worn.
const KITCHEN_SKILLS = { Hitpoints: 10, Prayer: 47, Cooking: 30 };
const KITCHEN_PACK = [...[1351, 590, 303, 2309, 1265, 1205, 1277, 1171, 841, 946].map(id => ({ id, count: 1 })),
  { id: 882, count: 25 }, { id: 556, count: 25 }, { id: 558, count: 15 }, { id: 555, count: 6 }, { id: 557, count: 4 }, { id: 559, count: 2 }];
const AMULET_WORN = { id: 552, count: 1, slot: 2 }, GLOVES_WORN = { id: 1059, count: 1, slot: 9 }, SWORD_WORN = { id: 1277, count: 1, slot: 3 };
const LOGS_OF = (count: number) => Array.from({ length: count }, () => ({ id: 1511, count: 1 }));
// The settings of fm-30-unlock for the six logs of Tree Gnome Village and the pack of the next rows (route/fm-unlock.ts).
const FM_CARRY = 'FM_UNLOCK_SPARE_LOGS=6 FM_UNLOCK_KEEP=946,1265,1511,555,556,557,995,2309,1277';
// The Waterfall row of the plan: the tomato of Big Chompy Bird Hunting, the cheese of Witch's House, a live record of Betty's
// earth runes (QUEST_SWEEP_STRICT_SOURCES counts a shop only with an open record of the world), then the quest by two boats.
const WATERFALL_ERRANDS = ['scripts/aio-skiller.ts foraging spawn 1982 1 TICKS=400 NEAR=3087,3261,0', 'scripts/aio-skiller.ts foraging spawn 1985 1 TICKS=800',
  'scripts/measure/shop-seen-seed.ts bettys-magic-emporium 557 30 1 1'];
const ALMERA_WALK = 'scripts/aio-logistics.ts walk-to 2523 3495 0';
const chainOk = (steps: readonly string[], s: string) => s.includes(`ok=${steps.length} failed=0`);
// After Fight Arena: the pack without the logs and without what the Draynor bank keeps in the carry plan.
const ARENA_END_PACK = [{ id: 296, count: 1 }, { id: 995, count: 1117 }, { id: 954, count: 1 }, { id: 292, count: 1 }, { id: 1601, count: 1 }, { id: 1601, count: 1 },
  { id: 294, count: 1 }, { id: 2309, count: 1 }, { id: 556, count: 19 }, { id: 2357, count: 1 }, { id: 2357, count: 1 }, { id: 1265, count: 1 }, { id: 76, count: 1 },
  { id: 946, count: 1 }, { id: 293, count: 1 }, { id: 299, count: 40 }];
// What the pack still holds there today and the sorted pack leaves in the bank.
const ARENA_JUNK = [{ id: 1171, count: 1 }, { id: 841, count: 1 }, { id: 882, count: 25 }, { id: 558, count: 15 }, { id: 559, count: 2 }];
const IRONMAN_MM_SKILLS = { Attack: 99, Strength: 83, Prayer: 47, Magic: 61, Agility: 82, Hitpoints: 37, Thieving: 57 };
// Live HaggisAgain at its stop in Varrock after the temple: the levels, the pack and the bank that the quest uses.
const MM_VARROCK_SKILLS = { Attack: 99, Defence: 50, Strength: 85, Hitpoints: 76, Prayer: 47, Magic: 62, Agility: 82, Thieving: 99,
  Woodcutting: 99, Firemaking: 99, Smithing: 87, Fishing: 74, Mining: 62, Cooking: 33, Crafting: 25, Fletching: 12, Herblore: 28 };
const MM_MEALS = [2231, 2231, 2229, 2229, 2229, 2233, 2233, 2233, 2235, 2235, 2235, 2227, 2227, 2227];
const MM_VARROCK_PACK = [{ id: 563, count: 1 }, { id: 556, count: 157 }, { id: 4021, count: 1 }, { id: 554, count: 1 }, { id: 4020, count: 1 },
  { id: 995, count: 561 }, ...MM_MEALS.map(id => ({ id, count: 1 }))];
const MM_VARROCK_BANK = [{ id: 563, count: 48 }, { id: 554, count: 26 }, { id: 995, count: 4108 }, { id: 2357, count: 1 }, { id: 1759, count: 1 }, { id: 1277, count: 1 }];
const VARROCK_TELEPORT = { x: 3211, z: 3425, level: 0 };
const mmDemonPreset = (id: number) => ({
  ...PRESETS.quest_mm_s130!, skills: IRONMAN_MM_SKILLS, equipment: [{ id, count: 1, slot: 3 }],
  inventory: [{ id: 4035, count: 1 }, { id: 4031, count: 1 }],
});
/** The second account of a demon case: it lives through the whole fight and cannot kill its own demon. */
const RIVAL_BODY = { equipment: [], skills: { Attack: 1, Strength: 1, Defence: 99, Hitpoints: 99, Prayer: 99 },
  inventory: [...Array.from({ length: 12 }, () => ({ id: 2434, count: 1 })), ...Array.from({ length: 10 }, () => ({ id: 385, count: 1 }))] };
const killBesideRival = (s: string) => {
  const kill = s.search(/^NOTE demon down /m), gone = s.search(/^MILESTONE rival foe gone/m);
  return ok(s) && s.includes('MILESTONE rival sees both foes') && kill >= 0 && (gone < 0 || kill < gone);
};
const mmDemonPass = (s: string) => ok(s) && /^NOTE demon down after \d+ ticks casts=0 melee=[1-9]/m.test(s) && /^NOTE battle zone left on foot /m.test(s);

// The bank of extra:legends-strict: every Legends supply except the gems, the prayer potions and the bowl.
const LEGENDS_STRICT_BANK: ReadonlyArray<{ id: number; count: number }> = [
  { id: LEGENDS_ITEMS.coins, count: 56_434 },
  { id: LEGENDS_ITEMS.papyrus, count: 5 },
  { id: LEGENDS_ITEMS.charcoal, count: 5 },
  { id: LEGENDS_ITEMS.axe, count: 1 },
  { id: LEGENDS_ITEMS.lockpick, count: 1 },
  { id: LEGENDS_ITEMS.pick, count: 1 },
  { id: LEGENDS_ITEMS.bar, count: 2 },
  { id: LEGENDS_ITEMS.hammer, count: 1 },
  { id: LEGENDS_ITEMS.chisel, count: 1 },
  { id: LEGENDS_ITEMS.rope, count: 1 },
  { id: LEGENDS_ITEMS.vialWater, count: 1 },
  { id: LEGENDS_ITEMS.orb, count: 1 },
  { id: LEGENDS_ITEMS.soul, count: 1 },
  { id: LEGENDS_ITEMS.mind, count: 1 },
  { id: LEGENDS_ITEMS.earth, count: 1 },
  { id: LEGENDS_ITEMS.water, count: 40 },
  { id: LEGENDS_ITEMS.cosmic, count: 5 },
  { id: LEGENDS_ITEMS.law, count: 40 },
  { id: LEGENDS_ITEMS.air, count: 100 },
  { id: LEGENDS_ITEMS.shark, count: 30 },
];
const PRAYER_POTION_4 = 2434;
const SNAPE_GRASS = 231;
const EMPTY_VIAL = 229;
const RANARR = 257;
// A drained mark (shop-memory.ts) dated past every run, so Aemad's vials of water stay empty for the whole case.
const EMPTY_VIALS_SHOPS = '.practice/sim/aio-bench/jobs/{bot}-empty-vials-shops.json';

// The rune door stop of live HaggisIron plan-61 (extra:legends-wall-resume cases).
const QUEST_SWEEP_LEGENDS_WALL = { ...PRESETS.quest_legends_c!,
    position: { level: 0, x: 2780, z: 9305 },
    varps: { ...PRESETS.quest_legends_c!.varps, 139: 10, 140: 0b111 | 0b111000 | (0b1111 << 7) },
    skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 83, Magic: 82, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 68, Agility: 91, Thieving: 99 },
    equipment: [{ id: 1359, count: 1, slot: 3 }, { id: 1115, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }],
    inventory: [975, 715, 716, 726, 1523, 1275, 1609, 1611, 1613, 1607, 1601, 1603, 1605, 2434, 2434, ...Array(10).fill(329)].map(id => ({ id, count: 1 })),
    bank: [{ id: 563, count: 2 }, { id: 329, count: 60 }, { id: 2434, count: 4 }, { id: 1333, count: 1 }] };
// The pack of live IronKilt at the plan-61 start bank (its DEPOSIT_RECEIPT lines), less the lockpick, which the case
// keeps in the bank: 4 salmon, a rune axe, a mithril scimitar and an anti-dragon shield.
const IRONKILT_PLAN61_PACK = [{ id: 329, count: 4 }, { id: 1359, count: 1 }, { id: 1329, count: 1 }, { id: 1540, count: 1 }];

// extra:legends-lost-*: a death at Lumbridge's spawn with the pack gone, one case for each thing of Legends' Quest that the
// player gets once. The bank holds the supplies, the map, the machete and the bull roarer, so a case times the way to the
// lost thing. Varp 139 is the stage and 140 the bits: 26 to 28 the crystals in the furnace, 29 Viyeldi dead, 4 to 6 the
// heroes of the last fight.
function legendsLostCases(): BenchCase[] {
  const bits = PRESETS.quest_legends_e!.varps![140]!, dead = 1 << 29, heroes = 0b1110000, smelted = 0b111 << 26;
  const supplies: Array<[number, number]> = [[LEGENDS_ITEMS.coins, 20_000], [LEGENDS_ITEMS.axe, 1], [LEGENDS_ITEMS.lockpick, 1], [LEGENDS_ITEMS.pick, 1], [LEGENDS_ITEMS.bar, 6], [LEGENDS_ITEMS.hammer, 1],
    [LEGENDS_ITEMS.rope, 1], [LEGENDS_ITEMS.vialWater, 1], [LEGENDS_ITEMS.orb, 1], [LEGENDS_ITEMS.glassPipe, 1], [LEGENDS_ITEMS.moltenGlass, 1], [LEGENDS_ITEMS.papyrus, 5], [LEGENDS_ITEMS.charcoal, 5],
    [LEGENDS_ITEMS.soul, 1], [LEGENDS_ITEMS.mind, 1], [LEGENDS_ITEMS.earth, 60], [LEGENDS_ITEMS.law, 40], [LEGENDS_ITEMS.air, 200], [LEGENDS_ITEMS.water, 100], [LEGENDS_ITEMS.cosmic, 12],
    [LEGENDS_ITEMS.machete, 1], [LEGENDS_ITEMS.bull, 1], [PRAYER_POTION_4, 6], [329, 150]];
  const lost = (name: string, stage: number, bitsNow: number, bank: ReadonlyArray<number>, to: 'B' | 'C' | 'D' | 'E', milestones: readonly string[], map = true): BenchCase => ({
    key: `extra:legends-lost-${name}`, solo: true, script: 'scripts/aio-quester.ts', preset: 'quest_legends_e', scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', `LEG_TO=${to}`], timeoutMs: 1_200_000,
    pass: s => ok(s) && milestones.every(m => new RegExp(`^MILESTONE ${m} `, 'm').test(s)),
    presetConfig: { ...PRESETS.quest_legends_e!, position: { level: 0, x: 3222, z: 3218 }, inventory: [], bank: [...supplies, ...[...bank, ...(map ? [LEGENDS_ITEMS.comp] : [])].map(id => [id, 1] as const)].map(([id, count]) => ({ id, count })),
      skills: { ...PRESETS.quest_legends_e!.skills, Prayer: 83, Magic: 82, Herblore: 68, Agility: 91 }, varps: { ...PRESETS.quest_legends_e!.varps, 139: stage, 140: bitsNow } },
  });
  const wallBits = PRESETS.quest_legends_b2!.varps![140]!, notSmelted = bits & ~smelted, cutGems = [1609, 1611, 1613, 1607, 1601, 1603, 1605];
  return [
    lost('book', 11, wallBits, [LEGENDS_ITEMS.bowlBless, ...cutGems], 'B', ['wall resume', 'book', 'B']),
    lost('bowl-fire', 11, wallBits, [LEGENDS_ITEMS.book], 'B', ['B']),
    lost('bowl-seeds', 12, wallBits, [], 'C', ['seeds', 'C']),
    lost('crystals', 16, notSmelted | (0b011 << 26), [LEGENDS_ITEMS.bowlBless], 'C', ['crystals', 'C']),
    lost('crystal-one', 16, notSmelted | (0b001 << 26), [LEGENDS_ITEMS.bowlBless], 'C', ['crystals', 'C']),
    lost('dagger-dark', 20, bits, [LEGENDS_ITEMS.bowlBless], 'D', ['viyeldi', 'nez water', 'D']),
    lost('dagger-glowing', 20, bits | dead, [LEGENDS_ITEMS.bowlBless], 'D', ['holy force', 'nez water', 'D']),
    lost('water', 22, bits | dead, [LEGENDS_ITEMS.bowlBless], 'D', ['totem', 'D']),
    lost('bowl-tree', 25, bits | dead, [], 'D', ['totem', 'D']),
    lost('totem', 30, (bits | dead) & ~heroes, [], 'D', ['totem', 'D']),
    lost('totem-won', 35, bits | dead | heroes, [], 'D', ['totem', 'D']),
    lost('totem-placed', 40, bits | dead | heroes, [], 'D', ['D']),
    lost('gift', 45, bits | dead | heroes, [], 'E', ['gift again', 'E']),
    lost('map', 45, bits | dead | heroes, [LEGENDS_ITEMS.gift], 'E', ['map', 'E'], false),
  ];
}

// The solo Legends prep (legends-prep.ts prepSoloSegA) alone, from the places where live runs stopped, so a prep fix
// proves on practice before a live retry. LEG_PREP_ONLY=1 ends the quest script at the guild gate. The bank holds 3
// prayer potions, so these cases farm no ranarrs (ensurePrayerPots), except druid-ranarr.
//   yanille-resume: a run that stopped in the north part of the Yanille agility dungeon walks out by hand: stairs up,
//     monkey bars from the south end, the balancing ledge from 2580,9512, the exit stairs and the web.
//   yanille-stairs-cell-resume: live IronKilt plan-61 logged in on 2600,9481, the Yanille town dungeon cell south of
//     the druid room door, and found no route to the monkey bars. The way out climbs the town stairs (loc 1734).
//   druid-tower-resume: a run that stopped inside the Ardougne chaos druid tower leaves through its locked door.
//   lockpick: no lockpick and no Soul rune: the Magic Guild shelf, then the dungeon trip in (web, ledge from the north,
//     monkey bars from the north end, the stairs down) to the lockpick spawn, and out.
//   lockpick-plan-laws: lockpick with the plan's Legends laws (plan-stages.ts LEGENDS_BANK_LAWS) in place of 40. The
//     trip carries 4, which meet the guild law target, so an empty guild law shelf (live HaggisIron plan-61) sends it
//     to no Lundail trip; it reaches the gate with the wall laws and the teleport laws.
//   troll-stronghold-resume: the Troll Romance end tile (2827,10065 level 1), where live IronKilt plan-61 chose the
//     Mage Arena cellar bank for its start bank and found no route (prep-utils.ts nearestBankRecord). Troll Stronghold
//     is complete (troll_quest varp 317 = 50), as Troll Romance needs: the way out climbs the Stronghold.
//   druid-ranarr: no prayer potion and no ranarr, from the Ardougne north bank with IronKilt's plan-61 pack and the
//     lockpick in the bank, as live IronKilt started its Yanille druid trip: the chaos druid farm of ensurePrayerPots (Prayer 47 wants 2 ranarrs) at the first site of legendsDruidSiteOrder. The vials and
//     snape grass of the 2 potions are banked, so the case times the farm, not the Rimmington pick. Practice has no
//     other player, so the case proves the farm and its site walks, not the contested-site switch (unit tests).
//   empty-vials: two ranarrs and two empty vials banked, and Aemad's shelf of vials of water marked empty, as live
//     HaggisNew: the empty vials fill in East Ardougne, or the prep takes the boat to Jiminua for two vials.
//   orb: a glassblowing pipe and one molten glass in place of the orb, so the prep blows it at the bank
//     (makeFromMenu, prep-utils.ts).
//   druid-ranarr-taverley: druid-ranarr with Agility 56, below the Yanille room's 57, so the farm starts at the Taverley
//     druids. With no other player the camp counts no refusal and leaves only when done (LEGENDS_CAMP_KILL lines).
function legendsPrepCases(): BenchCase[] {
  const atGate = (s: string) => ok(s) && /\bprep=done\b[^\n]*\bgate=true\b/.test(s);
  const withPots = [...LEGENDS_STRICT_BANK, { id: PRAYER_POTION_4, count: 3 }];
  const druidRanarrBank = [...LEGENDS_STRICT_BANK.filter(i => i.id !== LEGENDS_ITEMS.vialWater),
    { id: LEGENDS_ITEMS.vialWater, count: 3 }, { id: SNAPE_GRASS, count: 2 }];
  const prepCase = (name: string, position: { x: number; z: number; level?: number }, bank: ReadonlyArray<{ id: number; count: number }>, varps: Readonly<Record<number, number>> = {},
    inventory: ReadonlyArray<{ id: number; count: number }> = [], skills: Readonly<Record<string, number>> = {}): BenchCase => ({
    key: `extra:legends-prep-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_legends',
    scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_PREP_ONLY=1'], pass: atGate, timeoutMs: 480_000,
    presetConfig: { ...PRESETS.quest_legends!, position: { level: 0, ...position }, skills: { ...LEGENDS_PLANNER_LEVELS, ...skills }, inventory: [...inventory], bank: [...bank],
      varps: { ...PRESETS.quest_legends!.varps, ...varps } },
  });
  return [
    prepCase('yanille-resume', { x: 2615, z: 9571 }, withPots),
    prepCase('yanille-stairs-cell-resume', { x: 2600, z: 9481 }, withPots, {}, IRONKILT_PLAN61_PACK),
    prepCase('druid-tower-resume', { x: 2562, z: 3356 }, withPots),
    prepCase('lockpick', { x: 2612, z: 3092 }, withPots.filter(i => i.id !== LEGENDS_ITEMS.lockpick && i.id !== LEGENDS_ITEMS.soul)),
    { ...prepCase('lockpick-plan-laws', { x: 2612, z: 3092 }, withPots.filter(i => i.id !== LEGENDS_ITEMS.lockpick && i.id !== LEGENDS_ITEMS.soul)
      .map(i => i.id === LEGENDS_ITEMS.law ? { id: i.id, count: LEGENDS_BANK_LAWS } : i)),
      pass: (s: string) => atGate(s) && !/lundails-arena-side-rune-shop/.test(s) && Number(s.match(/\bgate=true laws=(\d+)/)?.[1] ?? 0) >= 2 },
    prepCase('troll-stronghold-resume', { x: 2827, z: 10065, level: 1 }, withPots, { 317: 50 }),
    prepCase('orb', { x: 2615, z: 3332 }, withPots.flatMap(i => i.id === LEGENDS_ITEMS.orb
      ? [LEGENDS_ITEMS.glassPipe, LEGENDS_ITEMS.moltenGlass].map(id => ({ id, count: 1 })) : [i])),
    prepCase('druid-ranarr', { x: 2615, z: 3332 }, druidRanarrBank, {}, IRONKILT_PLAN61_PACK),
    { ...prepCase('empty-vials', { x: 2615, z: 3332 }, [...LEGENDS_STRICT_BANK, { id: RANARR, count: 2 }, { id: SNAPE_GRASS, count: 2 }, { id: EMPTY_VIAL, count: 2 }], {}, IRONKILT_PLAN61_PACK),
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_PREP_ONLY=1', `SHOP_MEMORY_FILE=${EMPTY_VIALS_SHOPS}`],
      jobFiles: { [EMPTY_VIALS_SHOPS]: { 'aemad:227': 4_000_000_000_000 } } },
    prepCase('druid-ranarr-taverley', { x: 2615, z: 3332 }, druidRanarrBank, {}, IRONKILT_PLAN61_PACK, { Agility: 56 }),
    // Prince Ali Rescue from a started journal (resume.ts princeJournalStage), %princequest is varp 273 and
    // %prince_keystatus 274. -20-made: Osman made the key, so Leela gives it and no Keli or Osman. -20-print: Keli's
    // print banked, so Ned, Aggie, Osman and Leela. -40: Joe drunk with the key and the disguise banked, so the rope, the
    // prince and Hassan. -50: Keli tied, so the walk to the jail ends outside at the open door, the prince and Hassan.
    // -100: Hassan only. Before the reader, the sweep refused any started Prince Ali Rescue.
    ...([
        ['20-made', 20, 20, 1, []],
        ['20-print', 20, 20, 0, [2423]],
        ['40', 40, 40, 2, [2418, 2419, 2424]],
        ['50', 50, 50, 2, [2418, 2419, 2424]],
        // A death took the key, the wig and the paste.
        ['40-lost', 40, 40, 2, []],
        ['100', 100, 100, 2, []],
    ] as const).map(([name, stage, from, keystatus, bank]) => ({ key: `extra:sweep-prince-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_prince', timeoutMs: 900_000, scriptArgs: ['sweep', 'prince', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_prince!, varps: { ...PRESETS.quest_prince!.varps, 273: stage, 274: keystatus },
        bank: (bank as readonly number[]).map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${from},`, 'm').test(s) } as BenchCase)),
    // -40-banked: the key and the disguise banked, and nothing in the pack to make another wig or paste. The sweep takes
    // the three from the bank, and it buys and gathers nothing.
    { key: 'extra:sweep-prince-resume-40-banked', script: 'scripts/aio-quester.ts', preset: 'quest_prince', timeoutMs: 900_000, scriptArgs: ['sweep', 'prince', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_prince!, varps: { ...PRESETS.quest_prince!.varps, 273: 40, 274: 2 },
        inventory: PRESETS.quest_prince!.inventory!.filter(i => ![1759, 1765, 592, 1951, 1933, 1929].includes(i.id)), bank: [...[2418, 2419, 2424].map(id => ({ id, count: 1 })), { id: 995, count: 100 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_HELD .*"banked":\[2418,2419,2424\]/m.test(s) && /^QUEST_SWEEP_BANK_DONE .*"buys":\[\],"gathers":\[\]/m.test(s) },
    // Regicide prep with every item but the 5 law runes: the laws come from Lundail (the Ardougne lever and the Mage Arena
    // cellar), not from Taverley druid kills.
    { key: 'extra:regicide-prep-lundail', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: [], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 3206, count: 1 }, { id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 },
          { id: 1759, count: 4 }, { id: 1333, count: 1 }, { id: 1163, count: 1 }, { id: 1113, count: 1 }, { id: 1079, count: 1 }, { id: 385, count: 10 }, { id: 995, count: 5000 }] },
      pass: s => ok(s) && /^REGICIDE_PREP_LUNDAIL .*"laws":([5-9]|\d{2,}),/m.test(s) },
    // The same prep with the adamant sword as the only slash weapon: it slashes the Lundail webs (canSlashLundail), so
    // the laws come from Lundail, not from Taverley druid kills.
    { key: 'extra:regicide-prep-lundail-sword', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: [], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 3206, count: 1 }, { id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 },
          { id: 1759, count: 4 }, { id: 1287, count: 1 }, { id: 1163, count: 1 }, { id: 1113, count: 1 }, { id: 1079, count: 1 }, { id: 385, count: 10 }, { id: 995, count: 5000 }] },
      pass: ok },
    // Regicide prep after Underground Pass with no summons: every other item is banked, so the prep goes to the messenger
    // wait at once (live IronKilt plan-59 run 2). The login after Underground Pass starts the messenger timer (400-1200
    // ticks); the watcher or the declared wait takes the summons.
    { key: 'extra:regicide-prep-messenger', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: [], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, varps: { ...PRESETS.quest_regicide!.varps, 328: 0 }, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 }, { id: 1759, count: 4 },
          { id: 563, count: 5 }, { id: 233, count: 1 }, { id: 952, count: 1 }, { id: 385, count: 10 }, { id: 995, count: 5000 }] },
      pass: s => ok(s) && /^LOGIN_TRIGGER \{"id":"regicide-messenger","action":"armed"/m.test(s) && /^REGICIDE_MESSENGER \{"event":"received"/m.test(s) },
    // The same wait with the Prayer board open and the pray-finish row's bones banked: the wait filler
    // (packages/workers/src/wait-filler.ts) buries them at the bank while the messenger timer runs and keeps the dragon
    // bone of the row's reserve. The 400 big bones outlast the 400-1200 tick timer, so the messenger comes mid-filler
    // and stops it.
    { key: 'extra:regicide-prep-messenger-filler', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: [], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, skills: { ...PRESETS.quest_regicide!.skills!, Prayer: 80 }, varps: { ...PRESETS.quest_regicide!.varps, 328: 0 },
        position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 }, { id: 1759, count: 4 },
          { id: 563, count: 5 }, { id: 233, count: 1 }, { id: 952, count: 1 }, { id: 385, count: 10 }, { id: 995, count: 5000 }, { id: 536, count: 6 }, { id: 532, count: 400 }] },
      pass: s => ok(s) && /^REGICIDE_MESSENGER \{"event":"received"/m.test(s) && /^FILLER \{"reason":"regicide-messenger","task":"prayer-bury".*"xp":[1-9]/m.test(s) },
    // The same wait on a live Iron Man stage with no rune pickaxe and 1,900 coins: the knight farm steals until the
    // messenger comes (live NotHaggis plan-54: 50 coins in 591 ticks with three lone clicks).
    { key: 'extra:regicide-prep-messenger-coins', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: ['EADGAR_GRAIN=10', 'IRONMAN_LIVE_STAGE=1'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, varps: { ...PRESETS.quest_regicide!.varps, 328: 0 }, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 }, { id: 1759, count: 4 },
          { id: 563, count: 5 }, { id: 233, count: 1 }, { id: 952, count: 1 }, { id: 329, count: 60 }, { id: 995, count: 1900 }] },
      pass: s => ok(s) && /^REGICIDE_MESSENGER \{"event":"received"/m.test(s) && !/relogs=[1-9]/.test(s) && Number(s.match(/^REGICIDE_FUNDING .*"coins":(\d+)/m)?.[1] ?? 0) >= 3000 },
    // The whole prep but the summons, with a full pack at the limestone rock: hosted run 51642399480 seed 8 stopped there
    // on "Your inventory is too full to hold any more limestone".
    // The scroll of the King's messenger is only read: after its stage (1) the quest goes on without it.
    { key: 'extra:sweep-regicide-no-summons', script: 'scripts/aio-quester.ts', preset: 'quest_regicide', scriptArgs: ['sweep', 'regicide', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_ELIGIBLE=1'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, inventory: PRESETS.quest_regicide!.inventory!.filter(i => i.id !== 3206) },
      pass: s => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":1,/m.test(s) },
    { key: 'extra:regicide-prep-limestone', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: [], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 3206, count: 1 }, { id: 233, count: 1 }, { id: 952, count: 1 }, { id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 563, count: 20 },
          { id: 556, count: 60 }, { id: 555, count: 20 }, { id: 554, count: 20 }, { id: 557, count: 20 }, { id: 385, count: 10 }, { id: 995, count: 5000 }] },
      pass: ok },
    // The prep's 8 coal from the Mining Guild with the bronze pickaxe, a knife and one log, as the live Iron Man banks hold
    // them (FastHaggis plan-54: 606 ticks for 8 coal, 33 rocks clicked). The summons and the other items are banked.
    { key: 'extra:regicide-prep-coal', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', scriptArgs: [], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 3206, count: 1 }, { id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 954, count: 2 }, { id: 841, count: 1 }, { id: 1759, count: 4 },
          { id: 233, count: 1 }, { id: 952, count: 1 }, { id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 563, count: 20 },
          { id: 556, count: 60 }, { id: 555, count: 20 }, { id: 385, count: 10 }, { id: 995, count: 5000 }] },
      pass: s => ok(s) && /mining=10000\b/.test(s) },
    // The Regicide row again after a stop at journal stage 11: the made parts of the bomb say what the prep still fetches,
    // and none of these starts needs a mine. bomb and bomb-banked: the two live restarts of MoreHaggis plan-54, by the
    // Ardougne teleport with the fused bomb and no rope, and in the chemist's house with the bomb in the bank. still: the
    // chemist's house with the lime dust made and the tar not yet in the still.
    ...([
      ['bomb', { x: 2660, z: 3300, level: 0 }, [[995, 60]], [841, 3219, 590, 3228, 952], []],
      ['bomb-banked', { x: 2927, z: 3211, level: 0 }, [[884, 2], [563, 4], [555, 4]],
        [954, 954, 841, 590, 952, 3214, 3228, ...Array(8).fill(453), ...Array(4).fill(1759)], [[3219, 1]]],
      ['still', { x: 2927, z: 3211, level: 0 }, [[884, 2], [563, 4], [555, 4]],
        [954, 954, 841, 590, 952, 3214, 3228, 3215, 3224, 3220, 3220, ...Array(8).fill(453)], []],
    ] as Array<[string, { x: number; z: number; level: number }, number[][], number[], number[][]]>).map(([name, position, stacks, items, banked]): BenchCase => ({
      key: `extra:regicide-row-${name}`, script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_regicide', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'regicide'],
      presetConfig: { ...PRESETS.quest_regicide!, position, coins: 0,
        skills: { ...Object.fromEntries(['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Magic', 'Mining', 'Smithing', 'Fishing', 'Cooking', 'Firemaking', 'Woodcutting', 'Crafting', 'Fletching', 'Thieving'].map(k => [k, 99])), Herblore: 45, Agility: 82, Prayer: 81 },
        varps: { ...PRESETS.quest_legends!.varps, 162: PRESETS.quest_regicide!.varps![162]!, 165: 30, 328: 11 },
        inventory: [...stacks.map(([id, count]) => ({ id: id!, count: count! })),
          ...[...items, ...Array(Math.min(10, 28 - stacks.length - items.length)).fill(329)].map(id => ({ id, count: 1 }))],
        bank: [...banked, [884, 138], [563, 45], [556, 30], [555, 51], [554, 47], [560, 29], [1409, 1], [329, 160], [995, 5_044], [3206, 1], [233, 1], [1931, 1], [1265, 1]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => /^RESULT ok regicide-prep /m.test(s) && !/^RESULT ok regicide-prep .*mining=/m.test(s)
        && /^PLAN_ROW_STEP .* sweep regicide","result":"RESULT ok/m.test(s) && /^PLAN_ROW_DONE /m.test(s) })),
    // The same visit with the teleport float (plan-stages.ts REGICIDE_FLOAT_ARGS: the Lundail float and the Legends laws)
    // from live IronKilt's bank before plan-59: 1 law, 100 air, 0 cosmic, 49,317 coins. It holds the float laws and
    // Regicide's 5, 107 air and 4 cosmics after Lundail and keeps the 32,000 pickaxe coins.
    { key: 'extra:regicide-prep-lundail-float', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', timeoutMs: 900_000,
      scriptArgs: REGICIDE_FLOAT_ARGS.split(' '),
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 3206, count: 1 }, { id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 },
          { id: 1759, count: 4 }, { id: 1329, count: 1 }, { id: 1163, count: 1 }, { id: 1113, count: 1 }, { id: 1079, count: 1 }, { id: 385, count: 10 },
          { id: 563, count: 1 }, { id: 556, count: 100 }, { id: 554, count: 79 }, { id: 555, count: 77 }, { id: 557, count: 71 }, { id: 995, count: 49_317 }] },
      pass: s => {
        const line = s.match(/^REGICIDE_PREP_LUNDAIL (.+)$/m)?.[1];
        if (!ok(s) || !line) return false;
        const r = JSON.parse(line);
        const banked = (id: number) => r.float?.runes.find((x: { id: number; banked: number }) => x.id === id)?.banked ?? 0;
        const floatLaws = LUNDAIL_FLOAT.law + LEGENDS_BANK_LAWS;
        return r.laws >= floatLaws + 5 && r.float?.laws === floatLaws && banked(556) >= 107 && banked(564) >= 4
          && r.coinsAfter >= 32_000;
      } },
    // Live HaggisBTW before Regicide: no law rune and 5,279 coins, below the pickaxe reserve. It still buys the whole float.
    { key: 'extra:regicide-prep-lundail-float-poor', script: 'scripts/route/regicide-prep.ts', preset: 'quest_regicide', timeoutMs: 900_000,
      scriptArgs: REGICIDE_FLOAT_ARGS.split(' '),
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [],
        bank: [{ id: 3206, count: 1 }, { id: 2532, count: 2 }, { id: 3211, count: 1 }, { id: 453, count: 8 }, { id: 954, count: 2 }, { id: 841, count: 1 },
          { id: 1759, count: 4 }, { id: 1329, count: 1 }, { id: 1163, count: 1 }, { id: 1113, count: 1 }, { id: 1079, count: 1 }, { id: 385, count: 10 },
          { id: 556, count: 100 }, { id: 554, count: 79 }, { id: 555, count: 77 }, { id: 557, count: 71 }, { id: 995, count: 5_279 }] },
      pass: s => {
        const line = s.match(/^REGICIDE_PREP_LUNDAIL (.+)$/m)?.[1];
        if (!ok(s) || !line) return false;
        const r = JSON.parse(line);
        const banked = (id: number) => r.float?.runes.find((x: { id: number; banked: number }) => x.id === id)?.banked ?? 0;
        const floatLaws = LUNDAIL_FLOAT.law + LEGENDS_BANK_LAWS;
        return r.laws >= floatLaws + 5 && r.float?.laws === floatLaws && banked(556) >= 107 && banked(564) >= 4
          && r.coinsAfter >= 500;
      } },
  ];
}

export const questKeepsBuild = (kit: string, before: Readonly<Record<string, number>>) => (s: string) => {
  const line = s.match(/^RESULT ok\b.*$/m)?.[0];
  if (!line || !/ died=false /.test(line)) return false;
  const gains = Object.fromEntries((line.match(/ xp=(\S*)/)?.[1] ?? '').split(',').filter(Boolean).map(p => {
    const [k, v] = p.split('=');
    return [k!, Number(v)];
  }));
  return overBuild(kit, before, gains) === null;
};

const hallyQuestSkills = (quest: 'upass' | 'regicide'): Record<string, number> => ({
  ...Object.fromEntries(Object.keys(PRESETS.quest_upass!.skills ?? {}).map(k => [k, 1])),
  ...levelsBeforeRoute('pure-hally'),
  Thieving: 50,
  Agility: 68,
  ...(quest === 'regicide' ? { Attack: kitSkills('pure-hally').Attack!, Crafting: 10 } : {}),
});

export const lostCityKeepsBuild = (s: string) => {
  const line = s.match(/^RESULT ok\b.*$/m)?.[0];
  return !!line && / milestones=\S*,6\b/.test(line) && / died=false /.test(line)
    && !/\b(attack|defence|ranged|magic|prayer)=\d/.test(line.match(/ xp=(\S*)/)?.[1] ?? 'attack=1');
};

export const questSlug = (script: string) => script.replace('scripts/generated/', '').replace(/^quest-/, '').replace(/\.ts$/, '');

const shilopRecoveryPass = (s: string) => {
  const rows = s.match(/^SHILOP_.*$/gm) ?? [];
  if (rows.length !== 2 || !loggedOutOnce(s) || /^(?:DEATH|RESULT fail|QUEST_RETRY )/m.test(s)) return false;
  const unpaid = /^SHILOP_UNPAID opened=(\d+) closed=(\d+) drained=(\d+) settled=(\d+) coins=100$/.exec(rows[0]!);
  const paid = /^SHILOP_PAID retry=(\d+) opened=(\d+) charge=(\d+) clue=(\d+) coins=0$/.exec(rows[1]!);
  if (!unpaid || !paid) return false;
  const [, opened, closed, drained, settled] = unpaid.map(Number);
  const [, retry, reopened, charge, clue] = paid.map(Number);
  return closed! > opened! && drained === opened! + 5 && settled === Math.max(drained, closed! + 2)
    && retry === settled && reopened! >= retry && charge! > reopened! && clue! >= charge!
    && /^RESULT ok qp=1 questMsg=true +xp=\S*\bcooking=38125\b .*\bretries=0 died=false milestones=1,2,3,4,kitten,5,6(?: |$)/m.test(s);
};

const earlyDragonPass = (s: string) => {
  const line = s.match(/^RESULT ok\b.*$/m)?.[0];
  if (!line || !loggedOutOnce(s) || !/\bquestMsg=true\b/.test(line) || !/\bdied=false\b/.test(line)) return false;
  const gains = new Map((line.match(/\bxp=(\S+)/)?.[1] ?? '').split(',').map(value => value.split('=') as [string, string]));
  return ['strength', 'defence'].every(skill => Number(gains.get(skill)) >= 466250);
};

const earlyDragonReturnPass = (s: string) => {
  if (!earlyDragonPass(s)) return false;
  const nearVarrock = (x: number, z: number, level: number) => level === 0 && Math.max(Math.abs(x - 3212), Math.abs(z - 3424)) <= 6;
  const final = s.match(/^RESULT ok\b.*\bat=(\d+),(\d+),(\d+)\b/m);
  if (!final || !nearVarrock(Number(final[1]), Number(final[2]), Number(final[3]))) return false;
  try {
    const returns = [...s.matchAll(/^QUEST_TELEPORT (.*)$/gm)]
      .map(match => JSON.parse(match[1]!))
      .filter(row => row.label === 'dragon return varrock');
    return returns.length === 1 && returns[0].comp === 'magic:varrock_teleport' && returns[0].magicXp === 875
      && nearVarrock(returns[0].at?.x, returns[0].at?.z, returns[0].at?.level);
  } catch {
    return false;
  }
};

const KNOWN_QUEST: Readonly<Record<string, string>> = {};
const QUEST_COMPANIONS: Readonly<Record<string, { suffix: string; preset: string }[]>> = {
  arrav: [{ suffix: 'p', preset: 'quest_arrav_helper' }],
  hero: [{ suffix: 'p', preset: 'quest_hero_helper' }],
  legends: [{ suffix: 'b', preset: 'quest_legends_kit_b' }, { suffix: 'c', preset: 'quest_legends_kit_c' }],
};

export function questCases(): BenchCase[] {
  return aioCatalog().categories.quester.questScripts.map(questSlug)
    .filter(s => !s.endsWith('-owned') && PRESETS[`quest_${s}`])
    .map(s => ({
      key: `quester:quest:${s}`, script: 'scripts/aio-quester.ts', preset: `quest_${s}`, scriptArgs: [s], pass: ok, timeoutMs: 900_000,
      ...(KNOWN_QUEST[s] ? { known: KNOWN_QUEST[s] } : {}), ...(QUEST_COMPANIONS[s] ? { companions: QUEST_COMPANIONS[s] } : {}),
    }));
}

// Rune Mysteries from the Troll Stronghold upstairs (2840,10049 level 1), where HaggisIron's plan-53 row ends: the walk to
// the Duke's door must reach level 1 of Lumbridge Castle (route chain 50051113099 seed 8, "duke: no npc" at 3207,3221,0).
export const RUNE_MYSTERIES_FROM_STRONGHOLD: BenchCase = {
  key: 'extra:runemysteries-from-troll-stronghold', script: 'scripts/aio-quester.ts', preset: 'quest_runemysteries', scriptArgs: ['runemysteries'],
  pass: s => ok(s) && /^MILESTONE 1 /m.test(s), timeoutMs: 900_000,
  presetConfig: { ...PRESETS.quest_runemysteries!, position: { x: 2840, z: 10049, level: 1 },
    skills: { ...PRESETS.quest_runemysteries!.skills, Agility: 50 }, varps: { ...PRESETS.quest_runemysteries!.varps, 317: 50 } },
};

export function buildQuestSweepCases(): BenchCase[] {
  const sheepBankStage = PRESETS.quest_sheep_bank_stage!;
  const EARLY_DRAGON_CASE: BenchCase = {
    key: 'extra:dragon-post-mm', script: 'scripts/aio-quester.ts', preset: 'quest_dragon', scriptArgs: ['dragon'],
    pass: earlyDragonPass, timeoutMs: 600_000,
    presetConfig: {
      ...PRESETS.quest_dragon!,
      skills: { ...PRESETS.quest_dragon!.skills!, Attack: 99, Strength: 97, Defence: 89, Hitpoints: 97, Prayer: 99, Magic: 80, Ranged: 1 },
      varps: { 29: 2, 80: 4, 62: 6, 144: 100, 111: 9, 150: 160, 17: 14, 365: 10, 0: 11, 159: 12, 131: 9, 31: 100 },
      equipment: PRESETS.quest_dragon!.equipment!.map(item => item.id === 1127 ? { ...item, id: 1113 } : item),
    },
  };

  return [
    RUNE_MYSTERIES_FROM_STRONGHOLD,
    // A live quest sweep buy at an empty shelf: the Ardougne gem stall keeps 1 ruby and restocks it each 60,000 ticks
    // (ardougne_east.inv). The bot buys it, then asks for one more as a live stage; output is the ticks of that buy.
    { key: 'extra:sweep-shop-empty-ruby', script: 'scripts/measure/shop-empty-wait.ts', preset: 'fresh_lumbridge', scriptArgs: [],
      timeoutMs: 300_000, presetConfig: { position: { x: 2668, z: 3306, level: 0 }, coins: 10_000 }, output: /^SHOP_EMPTY_WAIT .*"ticks":(\d+)/m,
      pass: s => ok(s) && /^SHOP_EMPTY_WAIT .*"held0":1,"held":1,.*"result":"bought 0 of 1 Ruby from 1 sellers wait_offline=\d+"/m.test(s) },
    { key: 'extra:ironman-sheep-sweep-bank-stage', script: 'scripts/aio-quester.ts', preset: 'quest_sheep_bank_stage',
      scriptArgs: ['sweep', 'sheep'], timeoutMs: 300_000,
      // The hosted traversal needs food when the harm check prices the Highwayman approach.
      presetConfig: { ...sheepBankStage, inventory: [...(sheepBankStage.inventory ?? []), { id: 379, count: 1 }] },
      pass: s => ok(s) && loggedOutOnce(s)
        && /^QUEST_SWEEP_BANK_PASS .*"free":25\}/m.test(s)
        && /^QUEST_SWEEP_WITHDRAW \{"id":1759,"count":20,"before":0,"after":20,"bankBefore":20,"bankAfter":0,"observed":true\}/m.test(s)
        && /^QUEST_SWEEP_FLAG .*"name":"Sheep Shearer".*"state":"complete"/m.test(s)
        && /^RESULT ok qp=1 woolLeft=0\b[^\r\n]*\bdied=false\b/m.test(s)
        && /^LEDGER .*\bxpGain=3750\b/m.test(s),
    },
    // Sheep Shearer at Fred with the 20 balls and no food (the sheep-shearer row after its bank-all): a no-fight quest
    // (sweep-plan.ts NO_FIGHT_QUESTS) walks to no bank for the preset's meals.
    // The zombiequeen bones as Shilo Village's row gathers them: the jungle potion sweep, chained to zombiequeen, from
    // Varrock West with both kits banked and no bones, kills chickens for them (gather/execute.ts nextKillPack). A bench
    // session has no own-kill loot guard, so the case runs without the Iron Man ground gate, which takes no drop without
    // one. QUEST_SWEEP_KILLS gives the ticks and the idle ticks of the series.
    { key: 'extra:jungle-zombiequeen-bone-kills', script: 'scripts/aio-quester.ts', preset: 'quest_junglepotion', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'junglepotion', 'QUEST_CHAIN_NEXT=zombiequeen', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_junglepotion!, position: { x: 3185, z: 3436, level: 0 }, inventory: [],
        skills: { ...PRESETS.quest_junglepotion!.skills, Agility: 70 },
        bank: [...[...(PRESETS.quest_junglepotion!.inventory ?? []), ...(PRESETS.quest_zombiequeen!.inventory ?? [])].filter(i => i.id !== 526),
          { id: 995, count: 2000 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_KILLS \{"item":526,/m.test(s) },
    { key: 'extra:sheep-sweep-no-food', script: 'scripts/aio-quester.ts', preset: 'quest_sheep', scriptArgs: ['sweep', 'sheep'], timeoutMs: 300_000,
      presetConfig: { ...PRESETS.quest_sheep!, inventory: (PRESETS.quest_sheep!.inventory ?? []).filter(i => i.id === 1759) },
      pass: s => ok(s) && !/^QUEST_SWEEP_BANK /m.test(s) && /^RESULT ok qp=1 woolLeft=0\b[^\r\n]*\bdied=false\b/m.test(s) },
    // Strict Imp Catcher after Waterfall (+343,750 Attack and Strength: Attack 83, Strength 83): a non-lethal hit
    // teleports an imp one time in ten (npc/scripts/imp.rs2:10-12), so one-hit kills keep the imps in place. The camp of
    // three imps south-west of Falador, the starter bronze sword and shield, then the quest sweep's hand-in.
    { key: 'extra:ironman-imp-str83', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 1_200_000,
      scriptArgs: ['scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=camp', 'scripts/aio-quester.ts sweep imp'],
      presetConfig: { position: { x: 3015, z: 3312, level: 0 }, skills: { Attack: 83, Strength: 83, Hitpoints: 30, Prayer: 47 }, inventory: [{ id: 1277, count: 1 }, { id: 1171, count: 1 }] },
      pass: s => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /strict-imp-beads .*beads=1\/1\/1\/1/.test(s) },
    // The imps for a late Imp Catcher (the 419 plan runs it near tick 162,000 with Attack and Strength 99): loop mode
    // (the 4 spawns nearest STRICT_IMP_CAMP) at the three imps south-west of Falador against the two seven-imp clusters
    // near Ardougne (killSpawns(1470)). Each case starts at its camp; the output is ticks per kill, so bead luck does not
    // hide the respawn waits. extra:imp-catcher-ardougne-east adds the hand-in at the Wizards' Tower.
    ...([['falador', 3012, 3310], ['ardougne-south', 2606, 3126], ['ardougne-east', 2625, 3217]] as const).map(([camp, x, z]) => ({
      key: `extra:imp-camp-${camp}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 900_000,
      scriptArgs: [`scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=${x},${z}`],
      output: /strict-imp-beads ticks=(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 60, Hitpoints: 70, Prayer: 47 }, inventory: [{ id: 1277, count: 1 }, { id: 1171, count: 1 }] },
      pass: (s: string) => /strict-imp-beads .*beads=1\/1\/1\/1/.test(s),
    })),
    // The pace of that hunt with the levels and the sword of the row knight-coins: every imp from Attack 90 to 99, about the
    // same number of kills on each seed. Read ticks and kills of its RESULT line.
    { key: 'extra:imp-pace', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 900_000,
      scriptArgs: ['scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217 STRICT_IMP_ATTACK=99'],
      output: /strict-imp-beads ticks=(\d+)/,
      presetConfig: { position: { x: 2625, z: 3217, level: 0 }, skills: { Attack: 90, Strength: 83, Hitpoints: 44, Prayer: 47 }, current: { Prayer: 14 }, inventory: [{ id: 1277, count: 1 }, { id: 1171, count: 1 }] },
      pass: s => /strict-imp-beads .*beads=1\/1\/1\/1/.test(s),
    },
    { key: 'extra:imp-catcher-ardougne-east', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 1_200_000,
      scriptArgs: ['scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217', 'scripts/aio-quester.ts sweep imp'],
      presetConfig: { position: { x: 2625, z: 3217, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 60, Hitpoints: 70, Prayer: 47, Agility: 50 }, coins: 200, inventory: [{ id: 1277, count: 1 }, { id: 1171, count: 1 }] },
      pass: s => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /strict-imp-beads .*beads=1\/1\/1\/1/.test(s) },
    // Imp Catcher and smith-15-unlock from the Ardougne bank, where thieve-knights ends, with no knife owned. 'carry' takes
    // the Musa Point knife on the boat route (QUEST_SWEEP_CARRY); 'plain' leaves it to smith-unlock.ts at Lumbridge.
    ...(['plain', 'carry'] as const).map(mode => ({ key: `extra:imp-smith-knife-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 1_200_000,
      scriptArgs: [`scripts/aio-quester.ts sweep imp QUEST_SWEEP_NO_TOLL_BANK=1${mode === 'carry' ? ' QUEST_SWEEP_CARRY=946:1@2903/3148' : ''}`, 'scripts/route/smith-unlock.ts'],
      presetConfig: { position: { x: 2617, z: 3332, level: 0 }, skills: { Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Thieving: 99, Mining: 33, Smithing: 13 }, inventory: [],
        bank: [{ id: 995, count: 20_000 }, { id: 1265, count: 1 }, ...[1470, 1472, 1474, 1476].map(id => ({ id, count: 1 }))] },
      pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && (mode === 'carry') === /QUEST_SWEEP_CARRY .*"held":\[\{"id":946,"count":1\}\]/.test(s) } as BenchCase)),
    { key: 'quester:mode:chain', script: 'scripts/aio-quester.ts', preset: 'quest_cook', scriptArgs: ['chain', 'cook'], pass: ok },
    { key: 'quester:mode:order', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['order', 'cook', '--save={save}', '--timeout-ms=300000'], pass: s => ok(s) && /QUEST_ORDER_RESULT \{"ok":true/.test(s),
      presetConfig: { position: { x: 3208, z: 3214, level: 0 }, inventory: [{ id: 1944, count: 1 }, { id: 1927, count: 1 }, { id: 1933, count: 1 }, { id: 1351, count: 1 }, { id: 995, count: 37 }], bank: [{ id: 1351, count: 2 }, { id: 995, count: 100 }, { id: 1511, count: 8 }], equipment: [{ id: 1205, count: 1, slot: 3 }] } },
    { key: 'quester:mode:items', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['items', 'cook', '--save={save}', 'CAP=600'], pass: s => ok(s) && /QUEST_ITEMS_ORDER_RESULT \{"ok":true/.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 1944, count: 1 }, { id: 1927, count: 1 }, { id: 1933, count: 1 }] } },
    { key: 'quester:mode:cook-job', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['cook-job', 'CAP=1500'], pass: s => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 1944, count: 1 }, { id: 1927, count: 1 }, { id: 1933, count: 1 }], varps: { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1 } } },
    { key: 'extra:cook-job-gather', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['cook-job', 'CAP=1500'], pass: s => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 995, count: 25 }, { id: 1351, count: 1 }, { id: 590, count: 1 }, { id: 303, count: 1 }, { id: 1925, count: 1 }, { id: 1931, count: 1 }, { id: 1265, count: 1 }, { id: 1205, count: 1 }], varps: { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1 } } },
    { key: 'extra:cook-job-spawn', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['cook-job', 'CAP=1500'], pass: s => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s),
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, coins: 25, inventory: [1351, 590, 303, 315, 1925, 1931, 2309, 1265, 1205, 1277, 1171, 841].map(id => ({ id, count: 1 })), varps: { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1 } } },
    // The plan row's live option (plan-stages.ts cooks-assistant): a pack-only job ends at the kitchen, no Draynor bank walk.
    { key: 'extra:cook-job-spawn-kitchen', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['cook-job', 'CAP=1500', 'COOK_ROUTE_END_KITCHEN=1'],
      pass: s => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s) && /^QUEST_COOK_JOB_END .*"at":"kitchen"/m.test(s),
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, coins: 25, inventory: [1351, 590, 303, 315, 1925, 1931, 2309, 1265, 1205, 1277, 1171, 841].map(id => ({ id, count: 1 })), varps: { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1 } } },
    // The same job from the ghost's coffin, as the plan row starts it: `knife` takes the Lumbridge knife on the way to the egg.
    ...(['plain', 'knife'] as const).map(mode => ({ key: `extra:cook-job-coffin-${mode}`, script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['cook-job', 'CAP=1500', 'COOK_ROUTE_END_KITCHEN=1', ...(mode === 'knife' ? ['COOK_ROUTE_KNIFE=1'] : [])],
      pass: s => ok(s) && /^QUEST_COOK_JOB_END .*"at":"kitchen"/m.test(s) && (mode === 'plain' || /^LUMBRIDGE_KNIFE \{"taken":true/m.test(s)),
      presetConfig: { position: { x: 3248, z: 3193, level: 0 }, coins: 25, inventory: [1351, 590, 303, 1925, 1931, 1265, 1205, 1277, 1171, 841].map(id => ({ id, count: 1 })), varps: { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1 } } } as BenchCase)),
    // The first plan stage as a new account starts it: `knife` takes the Lumbridge knife between Aereck and Urhney, `gloves`
    // also the leather gloves in Urhney's hut, `logs` also three logs at the ladder of the Wizards' Tower (quest/passing-stops.ts).
    ...([['plain', []], ['knife', ['GHOST_ROUTE_KNIFE=1']], ['gloves', ['GHOST_ROUTE_KNIFE=1', 'GHOST_ROUTE_GLOVES=1']],
      ['logs', ['GHOST_ROUTE_KNIFE=1', 'GHOST_ROUTE_GLOVES=1', 'GHOST_ROUTE_LOGS=1']]] as const).map(([mode, flags]) => ({ key: `extra:ghost-fresh-${mode}`, script: 'scripts/generated/quest-priest.ts', preset: 'fresh_lumbridge',
      scriptArgs: [...flags],
      pass: s => ok(s) && (mode === 'plain' || /^LUMBRIDGE_KNIFE \{"taken":true/m.test(s))
        && (mode === 'gloves' || mode === 'logs') === /^QUEST_PASSING_STOP \{"stop":"urhney-gloves","item":1059,"took":1,/m.test(s)
        && (mode === 'logs') === /^QUEST_PASSING_STOP \{"stop":"tower-logs","item":1511,"took":3,/m.test(s),
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, coins: 25, inventory: [1351, 590, 303, 315, 1925, 1931, 2309, 1265, 1205, 1277, 1171, 841].map(id => ({ id, count: 1 })), varps: { 107: 0 } } } as BenchCase)),
    // The rows fm-30-unlock and dorics-quest in one piece from the kitchen where Cook's Assistant ends. 'plain' is today's
    // pack and row. 'spare' starts with the three logs of the Wizards' Tower and the worn gloves, leaves the six logs of Tree
    // Gnome Village and sorts the pack at the Draynor bank. The first quest turned auto retaliate off (varp 172).
    ...([['plain', '', 0], ['spare', FM_CARRY, 3]] as const).map(([mode, flags, logs]) => ({
      key: `extra:fm-30-kitchen-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: [`scripts/route/fm-unlock.ts 30 ${flags}`.trim(), 'scripts/aio-quester.ts sweep doric QUEST_SWEEP_NO_TOLL_BANK=1'],
      presetConfig: { position: { x: 3208, z: 3214, level: 0 }, varps: { 107: 5, 29: 2, 31: 0, 172: 1 }, skills: KITCHEN_SKILLS,
        equipment: [AMULET_WORN, ...(mode === 'plain' ? [] : [GLOVES_WORN])], inventory: [...KITCHEN_PACK, ...LOGS_OF(logs)], bank: [{ id: 995, count: 25 }] },
      pass: (s: string) => /ok=2 failed=0/.test(s) && (mode === 'plain') === !/FM_UNLOCK_KIT \{"ok":true,.*"logs":6,/.test(s) } as BenchCase)),
    // Post-restless-ghost graveyard state under cook-late (no Cook's Assistant, shrimps eaten, bucket and pot still in pack).
    {
      key: 'extra:fm-30-cook-late', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: [`scripts/route/fm-unlock.ts 30 ${FM_CARRY} FM_UNLOCK_WATERFALL=1`, 'scripts/aio-quester.ts sweep doric QUEST_SWEEP_NO_TOLL_BANK=1'],
      presetConfig: { position: { x: 3248, z: 3193, level: 0 }, varps: { 107: 5, 29: 0, 31: 0, 172: 1 }, skills: KITCHEN_SKILLS,
        equipment: [AMULET_WORN, GLOVES_WORN], inventory: [...KITCHEN_PACK, { id: 1925, count: 1 }, { id: 1931, count: 1 }, ...LOGS_OF(3)], bank: [{ id: 995, count: 25 }] },
      pass: (s: string) => /ok=2 failed=0/.test(s) && /FM_UNLOCK_PREBURN \{"want":1,"ok":true,"logs":1,"short":0\}/.test(s)
        && !/FM_UNLOCK_BANK/.test(s) && /FM_UNLOCK_KIT \{"ok":true,.*"logs":6,/.test(s) && !/QUEST_SWEEP_BANK_WORK.*"doric"/.test(s),
    } as BenchCase,
    // fm-30-unlock, Doric's Quest and the Waterfall row in one piece from the kitchen where Cook's Assistant ends. 'live' is
    // the plan. 'kit' buys the rope and the earth runes on the way to Doric's clay and lets the sweep travel to Almera.
    // 'walk' goes to Almera over White Wolf Mountain. 'cheese' also takes the cheese of Witch's House between Ned and Betty: 25
    // ticks more than 'walk' when sweep-plan.ts INPUTS_BEFORE_GIVES names Doric's ores, and a bank trip more without them.
    // Before '-low' and '-dear' another player buys Betty's earth runes down to 0 and to 830. One comes back each 10 ticks, so
    // the account finds about 40 and 870, and two of them cost 48 and 18 coins.
    ...([['live', ''], ['kit', ''], ['walk', ''], ['cheese', ''], ['live', '-low'], ['walk', '-low'], ['walk', '-dear']] as const).map(([mode, shelf]) => ({ mode, shelf, steps: [
        ...(shelf ? [`scripts/measure/shop-drain.ts --as {bot:b} --leave ${shelf === '-low' ? 0 : 830} 583 3012 3259 0 557`] : []),
        mode === 'live' ? 'scripts/route/fm-unlock.ts 30' : `scripts/route/fm-unlock.ts 30 ${FM_CARRY} FM_UNLOCK_WATERFALL=1${mode === 'cheese' ? ' FM_UNLOCK_CHEESE=1' : ''}`,
        'scripts/aio-quester.ts sweep doric QUEST_SWEEP_NO_TOLL_BANK=1',
        ...(mode === 'live' ? WATERFALL_ERRANDS : mode === 'kit' ? [] : [ALMERA_WALK]),
        `scripts/aio-quester.ts sweep waterfall ${STRICT_SWEEP_CASE_ENV.join(' ')}${mode === 'live' ? ' QUEST_SWEEP_CARRY=1059:1' : ''}`] })).map(({ mode, shelf, steps }) => ({
      key: `extra:kitchen-to-waterfall-${mode}${shelf}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 1_200_000, scriptArgs: steps,
      ...(shelf ? { companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3012, z: 3259, level: 0 }, inventory: [{ id: 995, count: 1_000_000 }] } }] } : {}),
      presetConfig: { position: { x: 3208, z: 3214, level: 0 }, varps: { 107: 5, 29: 2, 31: 0, 65: 0, 172: 1 }, skills: KITCHEN_SKILLS,
        equipment: [AMULET_WORN, ...(mode === 'live' ? [] : [GLOVES_WORN])], inventory: [...KITCHEN_PACK, ...LOGS_OF(mode === 'live' ? 0 : 3)], bank: [{ id: 995, count: 25 }] },
      pass: (s: string) => chainOk(steps, s) && (!shelf || mode === 'live' || (shelf === '-low' ? /QUEST_BETTY_TRADE \{"shelf":[1-4]?\d\d,/ : /QUEST_BETTY_TRADE \{"shelf":[89]\d\d,/).test(s))
        && (mode === 'cheese') === /QUEST_PASSING_STOP \{"stop":"aggie-cheese","item":1985,"took":1,/.test(s)
        && (mode !== 'live') === (/QUEST_PASSING_STOP \{"stop":"ned","item":954,"took":1,/.test(s) && /QUEST_PASSING_STOP \{"stop":"betty","item":557,"took":2,/.test(s)) } as BenchCase)),
    // The first rows of a new account in one piece from Lumbridge. 'plan' ends with Fight Arena, because the plan's Tree Gnome
    // Village row then stops for logs. 'carry' takes the gloves, the six logs, the rope and the earth runes on the way, walks
    // over White Wolf Mountain and plays Tree Gnome Village too.
    ...(['plan', 'carry'] as const).map(mode => ({ mode, steps: [`scripts/generated/quest-priest.ts GHOST_ROUTE_KNIFE=1${mode === 'carry' ? ' GHOST_ROUTE_GLOVES=1 GHOST_ROUTE_LOGS=1' : ''}`,
        'scripts/aio-quester.ts cook-job CAP=3000 COOK_ROUTE_END_KITCHEN=1 COOK_ROUTE_KNIFE=1',
        `scripts/route/fm-unlock.ts 30${mode === 'carry' ? ` ${FM_CARRY} FM_UNLOCK_WATERFALL=1` : ''}`,
        'scripts/aio-quester.ts sweep doric QUEST_SWEEP_NO_TOLL_BANK=1',
        ...(mode === 'carry' ? [ALMERA_WALK] : WATERFALL_ERRANDS),
        `scripts/aio-quester.ts sweep waterfall ${STRICT_SWEEP_CASE_ENV.join(' ')}${mode === 'carry' ? '' : ' QUEST_SWEEP_CARRY=1059:1'}`,
        ...(mode === 'carry' ? ['arena', 'tree'] : ['arena']).map(q => `scripts/aio-quester.ts sweep ${q} ${STRICT_SWEEP_CASE_ENV.join(' ')}`)] })).map(({ mode, steps }) => ({
      key: `extra:first-rows-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 1_800_000, scriptArgs: steps,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, varps: { 17: 0, 29: 0, 31: 0, 65: 0, 107: 0, 111: 0 }, bank: [{ id: 995, count: 25 }],
        inventory: [1351, 590, 303, 315, 1925, 1931, 2309, 1265, 1205, 1277, 1171, 841].map(id => ({ id, count: 1 }))
          .concat([{ id: 882, count: 25 }, { id: 556, count: 25 }, { id: 558, count: 15 }, { id: 555, count: 6 }, { id: 557, count: 4 }, { id: 559, count: 2 }]) },
      pass: (s: string) => chainOk(steps, s) && !/QUEST_SWEEP_GATHER_WALK .*"item":1511/.test(s) } as BenchCase)),
    // White Wolf Mountain on foot with 10 Hitpoints: the prayer guard blocks each wolf at Prayer 47 (danger/exposure.ts).
    { key: 'extra:walk-wolf-mountain-prayer-47', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000, scriptArgs: ['walk-to', '2523', '3495', '0'],
      pass: (s: string) => ok(s) && /WALK_START /.test(s),
      presetConfig: { position: { x: 2952, z: 3453, level: 0 }, varps: { 31: 100, 172: 1 }, skills: { ...KITCHEN_SKILLS, Woodcutting: 26, Firemaking: 31, Mining: 51 }, coins: 182,
        equipment: [AMULET_WORN, GLOVES_WORN, SWORD_WORN], inventory: [946, 1265, 2309, 954].map(id => ({ id, count: 1 })).concat([{ id: 556, count: 25 }, { id: 555, count: 6 }, { id: 557, count: 6 }], LOGS_OF(6)) } } as BenchCase,
    // The carry row after a stop: 'chop' at the trees with 7 of the 14 logs, 'burn' on the burn line with 3 logs left to burn
    // over the six (Firemaking 25). No log is cut twice.
    ...([['chop', { x: 3192, z: 3234, level: 0 }, 1, 7], ['burn', { x: 3080, z: 3246, level: 0 }, 25, 9]] as const).map(([mode, position, level, logs]) => ({
      key: `extra:fm-30-resume-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: [`scripts/route/fm-unlock.ts 30 ${FM_CARRY}`],
      presetConfig: { position, varps: { 107: 5, 29: 2, 31: 0, 172: 1 }, skills: { ...KITCHEN_SKILLS, Firemaking: level }, equipment: [AMULET_WORN, GLOVES_WORN, SWORD_WORN, { id: 1171, count: 1, slot: 5 }],
        inventory: [...KITCHEN_PACK.filter(i => i.id !== 1277 && i.id !== 1171), ...LOGS_OF(logs)], bank: [{ id: 995, count: 25 }] },
      pass: (s: string) => /ok=1 failed=0/.test(s) && /FM_UNLOCK_KIT \{"ok":true,.*"logs":6,"coins":25,/.test(s)
        && (mode === 'burn') === !/FM_UNLOCK_CHOP /.test(s) } as BenchCase)),
    // A run that stopped after the start talk (stage 10 and stage 1) goes on at the hand-in
    ...([['doric', { 31: 10 }, /^DORIC_RESUME \{"stage":10\}/m], ['imp', { 160: 1 }, /^IMP_RESUME \{"stage":1\}/m]] as const).map(([quest, varps, resumed]) => ({
      key: `extra:sweep-${quest}-started`, script: 'scripts/aio-quester.ts', preset: `quest_${quest}`, timeoutMs: 300_000, scriptArgs: ['sweep', quest],
      presetConfig: { ...PRESETS[`quest_${quest}`]!, varps: { ...PRESETS[`quest_${quest}`]!.varps, ...varps } }, pass: (s: string) => ok(s) && resumed.test(s) } as BenchCase)),
    // Doric's Quest from the Draynor bank with the whole pack of the live row: 'live' banks four tools and takes the log and the
    // coins out, 'carry' starts with the pack that fm-30-unlock sorted and opens no bank.
    ...(['live', 'carry'] as const).map(mode => ({ key: `extra:sweep-doric-row-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_doric', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'doric', 'QUEST_SWEEP_NO_TOLL_BANK=1'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, varps: PRESETS.quest_doric!.varps, skills: { ...KITCHEN_SKILLS, Woodcutting: 26, Firemaking: 31 },
        equipment: [AMULET_WORN, ...(mode === 'carry' ? [GLOVES_WORN, SWORD_WORN] : [])],
        inventory: mode === 'live' ? KITCHEN_PACK : [946, 1265, 2309].map(id => ({ id, count: 1 })).concat([{ id: 995, count: 25 }, { id: 556, count: 25 }, { id: 555, count: 6 }, { id: 557, count: 4 }], LOGS_OF(6)),
        bank: mode === 'live' ? [{ id: 995, count: 25 }, { id: 1511, count: 1 }] : [1351, 590, 303, 1205, 1171, 841].map(id => ({ id, count: 1 })).concat([{ id: 882, count: 25 }, { id: 558, count: 15 }, { id: 559, count: 2 }]) },
      pass: ok } as BenchCase)),
    // Fight Arena after a stop with few prayer points: in the corridor with the keys (5) and outside the north door (6) the altar
    // comes first. The cells (9) have no way out: with 7 points and no meal, Bouncer kills the account there.
    // The floor (6) is a new login in the ogre fight at 10 of 17 Hitpoints with no meal: the quest goes on in place.
    // 'fled' stands on the west side with 5 of 13 Hitpoints and no ogre out, too far from Jeremy to see him.
    ...([['corridor', 5, { x: 2617, z: 3160, level: 0 }, 7, 10], ['outside', 6, { x: 2617, z: 3175, level: 0 }, 7, 10], ['floor', 6, { x: 2603, z: 3167, level: 0 }, 34, 17], ['fled', 6, { x: 2583, z: 3168, level: 0 }, 34, 13]] as const).map(([mode, stage, position, points, hp]) => ({
      key: `extra:sweep-arena-low-prayer-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_arena', timeoutMs: 600_000, bankSeen: true,
      scriptArgs: ['sweep', 'arena', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_arena!, position, coins: 0, varps: { ...PRESETS.quest_arena!.varps, 17: stage }, skills: { Attack: 83, Strength: 83, Hitpoints: hp, Prayer: 47 },
        current: { Prayer: points, ...(mode === 'floor' ? { Hitpoints: 10 } : mode === 'fled' ? { Hitpoints: 5 } : {}) }, equipment: [{ id: 74, count: 1, slot: 0 }, SWORD_WORN, { id: 75, count: 1, slot: 4 }], inventory: [{ id: 76, count: 1 }], bank: [{ id: 995, count: 60 }] },
      pass: (s: string) => mode === 'floor' || mode === 'fled' ? ok(s) && /^QUEST_SWEEP_RESUME .*"inArena":true/m.test(s) : ok(s) && /^(ARENA_PRAY|QUEST_SWEEP_PRAY) .*"after":47/m.test(s) } as BenchCase)),
    // Tree Gnome Village with the levels, the prayer points and the pack of live HaggisNew. 'rest' is the plan's row after its
    // stop at the log spawns: 4 logs, 22 of the prayer points of Fight Arena less 5. The part before the stop is 92 ticks and a
    // relog. 'logs' starts where Fight Arena ends and holds the six logs of the first rows. The account has seen its bank, so
    // the sweep goes to it only for a missing item.
    ...([['rest', 4, { x: 2458, z: 3191, level: 0 }, 17], ['logs', 6, { x: 2567, z: 3197, level: 0 }, 22]] as const).map(([mode, logs, position, points]) => ({
      key: `extra:sweep-tree-arena-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_tree', timeoutMs: 900_000, bankSeen: true,
      scriptArgs: ['sweep', 'tree', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_LIVE_STAGE=1'],
      presetConfig: { position, varps: { 111: 1, 172: 1 }, skills: { Attack: 93, Strength: 83, Hitpoints: 31, Prayer: 47, Cooking: 30, Woodcutting: 26, Firemaking: 31, Mining: 51, Thieving: 57 },
        current: { Prayer: points }, equipment: [{ id: 74, count: 1, slot: 0 }, AMULET_WORN, SWORD_WORN, { id: 75, count: 1, slot: 4 }, ...(mode === 'logs' ? [GLOVES_WORN] : [])],
        inventory: [...ARENA_END_PACK, ...LOGS_OF(logs), ...(mode === 'logs' ? [] : ARENA_JUNK)],
        bank: [1351, 590, 303, 1205].map(id => ({ id, count: 1 })).concat(mode === 'logs' ? ARENA_JUNK : [{ id: 1982, count: 1 }, { id: 1985, count: 1 }]) },
      pass: (s: string) => ok(s) && (mode === 'logs') === !/^QUEST_SWEEP_GATHER_WALK .*"item":1511/m.test(s) } as BenchCase)),
    // From the imps to the Ardougne bank with the four beads, at the levels and with the pack of live HaggisNew plan-08.
    // 'aemad' buys the ropes of Digsite Quest and Shilo Village and the wool of Monkey Madness on the way (passing-stops.ts).
    ...(['plain', 'aemad'] as const).map(mode => ({ key: `extra:imp-exit-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 300_000,
      scriptArgs: [`scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217 STRICT_IMP_ATTACK=99 STRICT_IMP_EXIT=bank${mode === 'aemad' ? ' STRICT_IMP_AEMAD=1' : ''}`],
      presetConfig: { position: { x: 2625, z: 3217, level: 0 }, varps: { 172: 1 }, skills: { Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Thieving: 57 },
        equipment: [{ id: 74, count: 1, slot: 0 }, AMULET_WORN, SWORD_WORN, { id: 75, count: 1, slot: 4 }, { id: 1171, count: 1, slot: 5 }],
        inventory: [...ARENA_END_PACK.filter(i => i.id !== 296 && i.id !== 293), ...[297, 298, 589, 841, 1470, 1472, 1474, 1476].map(id => ({ id, count: 1 })), { id: 882, count: 25 }, { id: 558, count: 15 }, { id: 559, count: 2 }] },
      pass: (s: string) => /ok=1 failed=0/.test(s) && (mode === 'aemad') === /QUEST_PASSING_STOP \{"stop":"aemad","item":1759,"took":1,(?!.*"why")/.test(s) } as BenchCase)),
    // The rope step of thieve-knights and the Imp Catcher row from the knights' square, or Imp Catcher alone with the ropes owned.
    ...(['ropes', 'owned'] as const).map(mode => ({ key: `extra:knights-to-imp-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 900_000,
      scriptArgs: [...(mode === 'ropes' ? [DIG_ROPE_STEP.text] : []), `scripts/aio-quester.ts sweep imp ${STRICT_SWEEP_CASE_ENV.join(' ')}`],
      presetConfig: { position: { x: 2665, z: 3303, level: 0 }, varps: { 172: 1 }, skills: { Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Thieving: 99 }, coins: 20_800,
        inventory: [], bank: [{ id: 995, count: 1539 }, { id: 946, count: 1 }, { id: 954, count: mode === 'ropes' ? 1 : 3 }, ...[1470, 1472, 1474, 1476].map(id => ({ id, count: 1 }))] },
      pass: (s: string) => (mode === 'ropes' ? /ok=2 failed=0/ : /ok=1 failed=0/).test(s) } as BenchCase)),
    // Fletching 10 from the willows of Draynor, where wc-3t-draynor ends, to the Draynor bank, where The Tourist Trap takes its
    // kit. 'live' is the row of the plan (the wool of Monkey Madness, then shafts at Lumbridge), 'owned' the row with the wool
    // owned. 'fold' takes the trees beside the bank (route/fletch-unlock.ts), 'fold-bank' from the bank door, where the willow
    // row ends after a bank trip, and 'fold-resume' after a stop at the fourth tree with half of the XP and one log.
    ...(['live', 'owned', 'fold', 'fold-bank', 'fold-resume'] as const).map(mode => ({ mode, fold: mode.startsWith('fold') })).map(({ mode, fold }) => ({ mode, fold, steps: [...(mode === 'live' ? ['scripts/route/strict-wool.ts 1'] : []),
        fold ? 'scripts/route/fletch-unlock.ts 10' : 'scripts/aio-skiller.ts woodcutting fresh45 TARGET=1 WC_SITE=lumbridge WC_TREE=tree WC_FLETCH=shafts FLETCH_TARGET=10 CAP=4000',
        'scripts/aio-logistics.ts walk-to 3092 3245 0'] })).map(({ mode, fold, steps }) => ({
      key: `extra:fletch-10-row-${mode}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000, bankSeen: true, scriptArgs: steps,
      presetConfig: { position: mode === 'fold-bank' ? { x: 3092, z: 3247, level: 0 } : mode === 'fold-resume' ? { x: 3099, z: 3246, level: 0 } : { x: 3083, z: 3239, level: 0 },
        varps: { 172: 1 }, skills: { ...LIVE_BALL_SKILLS, ...(mode === 'fold-resume' ? { Fletching: 6 } : {}) }, equipment: [{ id: 1355, count: 1, slot: 3 }],
        inventory: [{ id: 946, count: 1 }, { id: 1511, count: 1 }], bank: [{ id: 995, count: 23_000 }, ...(mode === 'live' ? [] : [{ id: 1759, count: 1 }])] },
      pass: (s: string) => chainOk(steps, s) && (fold ? /RESULT ok fletch-unlock \{"ok":true,"fletching":10,/ : /FLETCH_RESULT mode=shafts fletching=1\d /).test(s) } as BenchCase)),
    // Live DeadHaggis after Druidic Ritual, beside Kaqemeex, to the start of The Tourist Trap with its kit (the ticks of 'staged
    // at', after the ticks of the steps before it). 'live' plays the row fletch-10-unlock first. 'folded' owns the wool and has
    // Fletching 10, as the stop at Aemad's and the trees beside the Draynor bank leave it.
    ...(['live', 'folded'] as const).map(mode => ({ mode, steps: [...(mode === 'live' ? ['scripts/route/strict-wool.ts 1',
        'scripts/aio-skiller.ts woodcutting fresh45 TARGET=1 WC_SITE=lumbridge WC_TREE=tree WC_FLETCH=shafts FLETCH_TARGET=10 CAP=4000'] : []),
        `scripts/aio-quester.ts sweep desertrescue ${STRICT_SWEEP_CASE_ENV.join(' ')} IRONMAN_ELIGIBLE=1 TOURIST_TRAP_PICKS=agility,smithing`] })).map(({ mode, steps }) => ({
      key: `extra:druid-to-trap-${mode}`, script: 'scripts/chain.ts', preset: 'quest_desertrescue', timeoutMs: 1_200_000, bankSeen: true, scriptArgs: steps,
      presetConfig: { position: { x: 2924, z: 3485, level: 0 }, varps: { 17: 14, 29: 2, 31: 100, 65: 10, 80: 4, 107: 5, 111: 9, 122: 7, 160: 2, 172: 1, 197: 0, 226: 7 },
        skills: { ...LIVE_BALL_SKILLS, Defence: 42, Hitpoints: 75, Smithing: 82, Mining: 56, Herblore: 28, Firemaking: 99, Fletching: mode === 'live' ? 1 : 10 },
        equipment: [AMULET_WORN, GLOVES_WORN, SWORD_WORN, { id: 1171, count: 1, slot: 5 }],
        inventory: [{ id: 1353, count: 1 }, { id: 1265, count: 1 }, { id: 556, count: 19 }, { id: 995, count: 164 }],
        bank: [[995, 23_000], [954, 3], [946, 1], [1511, 1], [2349, 12], [1893, 4], [882, 25], [841, 1], [1519, 147], ...(mode === 'live' ? [] : [[1759, 1]])]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => chainOk(steps, s) && /MILESTONE quest-sweep desertrescue staged at \{.*"ticks":\d+\}/.test(s) } as BenchCase)),
    // Witch's House from the Falador bank, as the live stage starts it: 'gather' fetches the cheese and the gloves itself,
    // 'owned' has the cheese banked and the gloves in the pack, as the Waterfall row leaves them (plan-stages.ts).
    ...(['gather', 'owned'] as const).map(mode => ({ key: `extra:sweep-ball-strict-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_ball', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'ball', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_ball!, position: { x: 2945, z: 3368, level: 0 }, equipment: (PRESETS.quest_ball!.equipment ?? []).filter(i => i.id !== 1059),
        inventory: mode === 'owned' ? [{ id: 1059, count: 1 }] : [], bank: [{ id: 379, count: 4 }, ...(mode === 'owned' ? [{ id: 1985, count: 1 }] : [])] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && (mode === 'owned') === !/^QUEST_SWEEP_GATHER_WALK .*"item":(1985|1059)/m.test(s) } as BenchCase)),
    // Witch's House from the Draynor bank, where wc-3t-draynor leaves a new account before it, at the levels, the weapon and
    // the food of live HaggisNew plan-12. 'gather' owns the cheese and walks to the gloves at Edgeville, 'worn' has both,
    // 'worn-cheese' wears the gloves of The Restless Ghost and gathers the cheese.
    ...(['gather', 'worn', 'worn-cheese'] as const).map(mode => ({ key: `extra:sweep-ball-draynor-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_ball', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'ball', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { position: { x: 3083, z: 3239, level: 0 }, varps: { 226: 0 }, skills: LIVE_BALL_SKILLS,
        equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }, ...(mode === 'gather' ? [] : [{ id: 1059, count: 1, slot: 9 }])],
        inventory: [{ id: 946, count: 1 }, { id: 1511, count: 1 }], bank: [{ id: 995, count: 23_000 }, { id: 1893, count: 4 }, ...(mode === 'worn-cheese' ? [] : [{ id: 1985, count: 1 }])] },
      pass: (s: string) => ok(s) && (mode === 'gather') === /^QUEST_SWEEP_GATHER .*"item":1059,.*"held":1/m.test(s)
        && (mode === 'worn-cheese') === /^QUEST_SWEEP_GATHER .*"item":1985,.*"held":1/m.test(s) } as BenchCase)),
    // The pack that a sweep chain brings from Hazeel Cult: with the armour that the suit takes off, no slot is left for the
    // bones. With the leg armour too, no slot is left for the cattle prod before them.
    ...([['full-pack', 12, []], ['full-pack-prod', 13, [{ id: 1067, count: 1, slot: 7 }]]] as const).map(([name, trout, legs]): BenchCase => ({
      key: `extra:sweep-sheepherder-${name}`, script: 'scripts/generated/quest-sheepherder.ts', preset: 'quest_sheepherder', timeoutMs: 600_000,
      scriptArgs: [], presetConfig: { ...PRESETS.quest_sheepherder!, equipment: [{ id: 1115, count: 1, slot: 4 }, { id: 1329, count: 1, slot: 3 }, ...legs],
        inventory: [{ id: 995, count: 2165 }, { id: 1359, count: 1 }, { id: 975, count: 1 }, { id: 563, count: 7 }, { id: 556, count: 25 },
            ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 })), ...Array.from({ length: trout }, () => ({ id: 333, count: 1 }))] },
      pass: ok })),
    // Live HaggisAgain after the stall of sheep 4: three bones, the feed and the suit in the pack, so no walk to Halgrive.
    { key: 'extra:sweep-sheepherder-last-sheep', script: 'scripts/aio-quester.ts', preset: 'quest_sheepherder', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'sheepherder'],
      presetConfig: { ...PRESETS.quest_sheepherder!, position: { x: 2594, z: 3379, level: 0 }, varps: { ...PRESETS.quest_sheepherder!.varps, 60: 2, 61: 2 * (2 + 16 + 128) },
        equipment: [{ id: 278, count: 1, slot: 3 }, { id: 284, count: 1, slot: 4 }, { id: 285, count: 1, slot: 7 }],
        inventory: [{ id: 279, count: 1 }, { id: 280, count: 1 }, { id: 281, count: 1 }, { id: 282, count: 1 }, { id: 995, count: 4821 }, { id: 329, count: 6 }] },
      pass: (s: string) => ok(s) && /resumed at stage 2 from the bones in the pack/.test(s) && /MILESTONE sheep4 /.test(s) && !/MILESTONE sheep[123] /.test(s) },
    // A death at stage 2 took the suit: Orbon sells another one.
    { key: 'extra:sweep-sheepherder-lost-suit', script: 'scripts/aio-quester.ts', preset: 'quest_sheepherder', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'sheepherder', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_sheepherder!, position: { x: 2619, z: 3298, level: 0 }, varps: { ...PRESETS.quest_sheepherder!.varps, 60: 2, 61: 0 },
        inventory: [{ id: 995, count: 300 }, { id: 329, count: 4 }], bank: [{ id: 995, count: 2000 }] },
      pass: (s: string) => ok(s) && /^SHEEPHERDER_SUIT_AGAIN /m.test(s) } as BenchCase,
    // HaggisIron plan-33's Gertrude's Cat sweep from the Sheep Herder end (2617,3299), with the doogle leaves errand of Big
    // Chompy Bird Hunting carried (errand-stack.ts carryStep) or not: the sweep gathers its own leaves at 3152,3401 for the
    // seasoned sardine, and 'carry' takes one more there. The carry's cost is the tick difference of the two cases.
    ...(['plain', 'carry'] as const).map(mode => ({ key: `extra:sweep-fluffs-from-sheepherder-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_fluffs', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'fluffs', ...(mode === 'carry' ? ['QUEST_SWEEP_CARRY=1573:1'] : [])],
      presetConfig: { ...PRESETS.quest_fluffs!, position: { x: 2617, z: 3299, level: 0 }, coins: 1000,
        inventory: [...(PRESETS.quest_fluffs!.inventory ?? []).filter(i => i.id !== 1552), { id: 327, count: 1 }] },
      pass: (s: string) => ok(s) && (mode === 'carry') === /^QUEST_SWEEP_CARRY .*"gathers":\[\{"id":1573/m.test(s) } as BenchCase)),
    // The Waterfall sweep from the Draynor bank (where the cheese step leaves the account), with 4 of its 6 earth runes:
    // 'carry' also takes the Witch's House gloves after the rune spawn (QUEST_SWEEP_CARRY). 12 lobsters leave the pack
    // 14 free slots as the live stage-04 pack had (18 filled it, and the carry kept the quest's pickup room); Hitpoints 40
    // keeps the quest's fights from a death that would hide the walk.
    ...(['plain', 'carry'] as const).map(mode => ({ key: `extra:sweep-waterfall-strict-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_waterfall', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'waterfall', ...STRICT_SWEEP_CASE_ENV, ...(mode === 'carry' ? ['QUEST_SWEEP_CARRY=1059:1'] : [])],
      presetConfig: { ...PRESETS.quest_waterfall!, position: { x: 3092, z: 3243, level: 0 }, inventory: [], skills: { Hitpoints: 40, Defence: 40, Prayer: 47 },
        bank: [{ id: 556, count: 6 }, { id: 557, count: 4 }, { id: 555, count: 6 }, { id: 379, count: 12 }] },
      pass: (s: string) => ok(s) && (mode === 'carry') === /^QUEST_SWEEP_CARRY .*"gathers":\[\{"id":1059/m.test(s) } as BenchCase)),
    // Live MoreHaggis plan-05-waterfall: logged out at the barrel landing (2527,3413) at %waterfall_quest 5 with the
    // ledge kit and the key, Hitpoints 10, no food, and 6 of 47 prayer points after three shadow spider drains. The
    // sweep reads stage 5 and goes on in place; 'low' prays at the East Ardougne altar before the raft, 'full' does not.
    ...(['low', 'full'] as const).map(points => ({ key: `extra:waterfall-ledge-resume-${points}-prayer`, script: 'scripts/aio-quester.ts',
      preset: 'quest_waterfall_falls', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'waterfall', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_LIVE_STAGE=1'],
      presetConfig: { ...PRESETS.quest_waterfall_falls!, position: { x: 2527, z: 3413, level: 0 }, skills: { Prayer: 47 },
        inventory: [295, 296, 298, 954].map(id => ({ id, count: 1 })).concat([556, 557, 555].map(id => ({ id, count: 6 }))),
        ...(points === 'low' ? { current: { Prayer: 6 } } : {}) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":5,.*"inPlace":true/m.test(s) && /^RESULT ok attackXp=.* milestones=[\d,]*\b10\b/m.test(s)
        && (points === 'low') === /^WATERFALL_RECHARGE .*why=resume/m.test(s) } as BenchCase)),
    // The way in from the raft with the 32 prayer points that the tomb leaves and no key yet: the run past the shadow spiders to
    // the crate and back to the giant door. A second altar trip (WATERFALL_RECHARGE why=door) costs about 255 ticks.
    { key: 'extra:waterfall-spiders', script: 'scripts/aio-quester.ts', preset: 'quest_waterfall_falls', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'waterfall', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_LIVE_STAGE=1', 'WATERFALL_QUIET=1'],
      presetConfig: { ...PRESETS.quest_waterfall_falls!, position: { x: 2527, z: 3413, level: 0 }, skills: { Prayer: 47 }, current: { Prayer: 32 },
        inventory: [295, 296, 954].map(id => ({ id, count: 1 })).concat([556, 557, 555].map(id => ({ id, count: 6 }))) },
      pass: (s: string) => ok(s) && /^RESULT ok attackXp=.* milestones=[\d,]*\b10\b/m.test(s) } as BenchCase,
    // A stop at the later stages. -tomb: in the tomb with the urn, the runes gone from the ground. -pebble: outside with
    // the pebble alone. -pillars: in the pillar room with nine runes placed. -raised: in front of the chalice. -raised-out:
    // washed out at 8, when the statue has the amulet. -death: at the respawn with an empty pack and coins in the bank.
    // -almera: beside the raft before Hudon. -island: on Hudon's island after his talk. -book: upstairs with the unread book.
    ...([
        ['1-almera', 1, 0, { x: 2522, z: 3494, level: 0 }, [954], 6],
        ['1-death', 1, 0, { x: 3222, z: 3218, level: 0 }, [], 0],
        ['2-island', 2, 0, { x: 2512, z: 3480, level: 0 }, [954], 6],
        ['2-book', 2, 0, { x: 2519, z: 3427, level: 1 }, [292, 954], 6],
        ['2-death', 2, 0, { x: 3222, z: 3218, level: 0 }, [], 0],
        ['4-tomb', 4, 0, { x: 2542, z: 9812, level: 0 }, [294, 296, 954], 0],
        ['4-pebble', 4, 0, { x: 2557, z: 3444, level: 0 }, [294, 954], 0],
        ['4-death', 4, 0, { x: 3222, z: 3218, level: 0 }, [], 0],
        ['6-pillars', 6, 1022, { x: 2566, z: 9908, level: 0 }, [294, 295, 296, 298, 954], 3],
        ['8-raised', 8, 524286, { x: 2603, z: 9912, level: 0 }, [294, 296, 298, 954], 0],
        ['8-raised-out', 8, 524286, { x: 2527, z: 3413, level: 0 }, [294, 296, 298, 954], 0],
    ] as const).map(([name, stage, pillars, position, items, runes]) => ({ key: `extra:sweep-waterfall-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_waterfall_falls', timeoutMs: 900_000, scriptArgs: ['sweep', 'waterfall', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_waterfall_falls!, position, skills: { Prayer: 47, Hitpoints: 60 }, varps: { 65: stage, ...(pillars ? { 66: pillars } : {}) },
        inventory: [...items.map(id => ({ id, count: 1 })), ...(runes ? [556, 557, 555].map(id => ({ id, count: runes })) : [])],
        bank: name.endsWith('-death') ? [{ id: 995, count: 1_000 }] : [556, 557, 555].map(id => ({ id, count: 6 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${stage},.*"from":${stage},`, 'm').test(s) && /^RESULT ok attackXp=.* milestones=[\d,]*\b10\b/m.test(s) } as BenchCase)),
    // A forced loss of Hitpoints in the tomb, in the whole row `waterfall` (tomb-hit.ts): -hit leaves 1 to 5 of 10 and
    // the visit goes on, -death needs the second try. -death-poor: Betty's shelves of runes are low, so the 18 runes cost
    // 432 coins, and the row picks pockets for them once.
    ...([['hit', 'hit'], ['death', 'death'], ['death-poor', 'death']] as const).map(([name, mode]) => ({ key: `extra:waterfall-tomb-${name}`, script: 'scripts/measure/tomb-hit.ts', preset: 'quest_waterfall',
      timeoutMs: name === 'death-poor' ? 1_800_000 : 900_000, ...(name === 'death-poor' ? { engineEnv: { SIM_LIVE_SHELVES: 'magicshop:556=250,magicshop:557=237,magicshop:555=250' } } : {}),
      scriptArgs: [mode], presetConfig: { ...PRESETS.quest_waterfall!, varps: { 29: 2, 31: 100, 107: 5 }, skills: { Prayer: 47 },
        inventory: [...[954, 954, mode === 'death' ? 2398 : 3146].map(id => ({ id, count: 1 })), ...[556, 557, 555].map(id => ({ id, count: 6 }))],
        // The coins of the route at this row. The walk to Almera leaves them at Catherby, and a death takes the pack.
        coins: 198 },
      pass: (s: string) => /^TOMB_HIT mode=/m.test(s) && /^PLAN_ROW_DONE /m.test(s) && /^RESULT ok attackXp=343750 /m.test(s)
        && (mode === 'hit') === !/^PLAN_ROW_STEP_AGAIN /m.test(s)
        && (name === 'death-poor') === /^PLAN_ROW_FARM .*"for":"coins-short"/m.test(s) } as BenchCase)),
    // The same tomb with no prayer point and no food at 10 Hitpoints: out by the ladder, the altar, and back in.
    ({ key: 'extra:sweep-waterfall-resume-4-tomb-empty', script: 'scripts/aio-quester.ts', preset: 'quest_waterfall_falls', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'waterfall', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_LIVE_STAGE=1'],
      presetConfig: { ...PRESETS.quest_waterfall_falls!, position: { x: 2542, z: 9812, level: 0 }, skills: { Prayer: 47 }, current: { Prayer: 0 }, varps: { 65: 4 },
        inventory: [294, 296, 954].map(id => ({ id, count: 1 })), bank: [556, 557, 555].map(id => ({ id, count: 6 })) },
      pass: (s: string) => ok(s) && /^WATERFALL_RECHARGE .*why=tomb/m.test(s) && /^RESULT ok attackXp=.* milestones=[\d,]*\b10\b/m.test(s) } as BenchCase),
    // A stop below the dig (%itexam_bits: 2 the tea, 4 and 8 the rope of winch 1 and 2, 16 the barrel). -6-tied: outside with
    // the key and one rope. -6-private: in the private dig. -6-compound: outside, winch 1 with no rope. -7: outside after
    // the compound. -7-cave: at the bricks. -8-cave: after the blast. -8-tablet: outside with the tablet.
    // -6-bank: a vial from the bank, with the last rope in a pack that has too few free slots. -6-ropes-banked: the compound in the pack, the ropes in the bank. -6-jar: no charcoal and no specimen jar.
    ...([
        ['6-tied', 6, 26, { x: 3370, z: 3400, level: 0 }, [954, 590, 676, 703, 704, 709]],
        ['6-private', 6, 26, { x: 3353, z: 9818, level: 0 }, [954, 590, 676, 703, 704]],
        ['6-compound', 6, 26, { x: 3370, z: 3400, level: 0 }, [954, 590, 676, 707]],
        ['6-bank', 6, 26, { x: 3370, z: 3400, level: 0 }, [995, 973, 954, 1061, 1059, 233, 709, 590, 676, 677, 1755, 669, 708, 670, 4035]],
        ['6-ropes-banked', 6, 26, { x: 3370, z: 3400, level: 0 }, [590, 676, 707]],
        ['6-jar', 6, 26, { x: 3370, z: 3400, level: 0 }, [954, 590, 676, 233, 701, 703, 708]],
        ['7', 7, 30, { x: 3370, z: 3400, level: 0 }, [590, 676]],
        ['7-cave', 7, 30, { x: 3377, z: 9827, level: 0 }, [590, 676]],
        ['8-cave', 8, 30, { x: 3368, z: 9767, level: 0 }, [590, 676]],
        ['8-tablet', 8, 30, { x: 3370, z: 3400, level: 0 }, [590, 676, 699]],
    ] as const).map(([name, stage, bits, position, items]) => ({ key: `extra:sweep-dig-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_dig', timeoutMs: 600_000, scriptArgs: ['sweep', 'dig', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_dig!, position, varps: { ...PRESETS.quest_dig!.varps, 131: stage, 133: bits },
        inventory: items.map(id => ({ id, count: 1 })), ...(/^6-(bank|ropes|jar)/.test(name) ? { bank: [{ id: 954, count: 4 }, { id: 229, count: 1 }, { id: 995, count: 200 }] } : {}) },
      ...(/^6-(bank|ropes|jar)/.test(name) ? { solo: true, bankSeen: true } : {}),
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${stage},.*"from":${stage - 1},`, 'm').test(s)
        && (name === '6-tied' ? /^DIG_WINCH .*"winch":2,"tied":true/m : /^6-(compound|bank|ropes|jar)/.test(name) ? /^DIG_WINCH .*"winch":1,"tied":false/m : /^MILESTONE 9 /m).test(s) } as BenchCase)),
    // Both arms withdraw the same silver bar at Varrock East. Only the teleport arm has rune stock.
    ...[false, true].map(tele => ({
      key: tele ? 'extra:sweep-fenk-tele' : 'extra:sweep-fenk', script: 'scripts/aio-quester.ts', preset: 'quest_fenk',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'fenk', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_fenk!, position: { x: 3253, z: 3420, level: 0 },
        inventory: PRESETS.quest_fenk!.inventory!.filter(i => i.id !== 2355),
        bank: [{ id: 2355, count: 1 }, ...(tele ? [{ id: 563, count: 2 }, { id: 556, count: 6 }, { id: 557, count: 1 }, { id: 554, count: 1 }] : [])] },
      pass: (s: string) => ok(s) && /^MILESTONE 8 \d+/m.test(s) && /^RESULT ok Creature of Fenkenstrain /m.test(s)
        && tele === /^QUEST_TELEPORT .*"comp":"magic:lumbridge_teleport"/m.test(s)
        && tele === /^QUEST_TELEPORT .*"comp":"magic:varrock_teleport"/m.test(s),
    } as BenchCase)),
    { key: 'extra:sweep-fenk-castle', script: 'scripts/aio-quester.ts', preset: 'quest_fenk',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'fenk', ...STRICT_SWEEP_CASE_ENV],
      pass: (s: string) => ok(s) && /^MILESTONE 8 \d+/m.test(s) && /^RESULT ok Creature of Fenkenstrain /m.test(s) },
    // The last step on the garden side of the shut passage (live HaggisAgain plan-60): %fenk 6, the doctor behind the door.
    { key: 'extra:sweep-fenk-ring', script: 'scripts/aio-quester.ts', preset: 'quest_fenk',
      timeoutMs: 300_000, scriptArgs: ['sweep', 'fenk', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_fenk!, position: { x: 3549, z: 3552, level: 0 }, inventory: [{ id: 995, count: 60 }], bank: [{ id: 995, count: 5_000 }],
        varps: { ...PRESETS.quest_fenk!.varps, 399: 6, 400: 0xbf | (1 << 8) | (1 << 20) | (1 << 21) | (1 << 22) } },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"inPlace":true/m.test(s) && /^MILESTONE 8 \d+/m.test(s) && /^RESULT ok Creature of Fenkenstrain /m.test(s) },
    // Witch's Potion from the castle where Creature of Fenkenstrain ends: the job leaves through Paterdomus first.
    { key: 'extra:hetty-from-fenk-castle', script: 'scripts/aio-quester.ts', preset: 'quest_fenk', timeoutMs: 300_000,
      scriptArgs: ['cook-job', 'hetty', 'CAP=6000'],
      presetConfig: { ...PRESETS.quest_fenk!, position: { x: 3549, z: 3552, level: 0 }, inventory: [{ id: 995, count: 37 }, ...[385, 385, 385, 385].map(id => ({ id, count: 1 }))],
        bank: [{ id: 995, count: 10_000 }] },
      pass: s => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s) && /^QUEST_COOK_JOB_MORYTANIA_EXIT .*"ok":true/m.test(s) },
    // Witch's Potion from Barbarian Village, where the live run starts it: with the runes of two Lumbridge Teleports, and without a law rune.
    ...([['cast', 2], ['walk', 0]] as const).map(([name, laws]) => ({
      key: `extra:hetty-village-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_fenk', timeoutMs: 300_000,
      scriptArgs: ['cook-job', 'hetty', 'CAP=6000'],
      presetConfig: { ...PRESETS.quest_fenk!, position: { x: 3151, z: 3411, level: 0 },
        inventory: [{ id: 995, count: 60 }, { id: 556, count: 9 }, { id: 557, count: 3 }, ...(laws ? [{ id: 563, count: laws }] : [])], bank: [{ id: 995, count: 10_000 }] },
      pass: (s: string) => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s) && /^QUEST_HETTY_CAST /m.test(s) === laws > 0 })),
    // Witch's Potion after a stop between the hand-in and the cauldron (stage 2), with no ingredient left
    { key: 'extra:hetty-cauldron', script: 'scripts/aio-quester.ts', preset: 'quest_hetty', timeoutMs: 300_000, scriptArgs: ['cook-job', 'hetty', 'CAP=6000'],
      presetConfig: { ...PRESETS.quest_hetty!, position: { x: 3092, z: 3243, level: 0 }, varps: { ...PRESETS.quest_hetty!.varps, 67: 2 }, inventory: [{ id: 995, count: 20 }] },
      pass: s => ok(s) && /^HETTY_RESUME \{"stage":2\}/m.test(s) && !/^QUEST_HETTY_ENTRY /m.test(s) },
    // Direct worker checkpoints exercise later interactions without repeating the bank sweep.
    // Bits 0..7 are the four parts, needle and five threads, 8 the coffin and 21/22 the locks.
    ...([
      ['graves', 1, 0, [4183]],
      // The key opened the door before a death took the parts: the door is 66 tiles from the landing.
      ['unlocked', 1, (1 << 8) | (1 << 21), []],
      ['garden', 3, 0xbf | (1 << 8) | (1 << 21), [1794, 1794, 1794, 2355]],
      ['roof', 3, 0xbf | (1 << 8) | (1 << 21) | (1 << 22), [4193, 4200, 4201]],
    ] as const).map(([name, stage, flags, kit]) => ({
      key: `extra:fenk-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_fenk', timeoutMs: 600_000,
      scriptArgs: ['fenk', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_fenk!, position: { x: 3548, z: 3549, level: 0 },
        varps: { ...PRESETS.quest_fenk!.varps, 399: stage, 400: flags },
        coins: stage === 1 ? 50 : 0,
        inventory: [...PRESETS.quest_fenk!.inventory!.filter(i => stage === 1 || i.id === 379), ...kit.map(id => ({ id, count: 1 }))] },
      pass: (s: string) => ok(s) && /^MILESTONE 8 \d+/m.test(s) && /^RESULT ok Creature of Fenkenstrain /m.test(s),
    } as BenchCase)),
    // Live FastHaggis: the kit without the 6 planks, west of Paterdomus with the runes in the bank and 22 of the 28 laws held
    // (plan-stages.ts shortBankHolds). The Barbarian Outpost has 4 spawns.
    { key: 'extra:sweep-routequest-planks-outpost', script: 'scripts/aio-quester.ts', preset: 'quest_routequest', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'routequest', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=hauntedmine', 'WALK_RESERVE_COUNTS=lawrune:22'],
      presetConfig: { ...PRESETS.quest_routequest!, position: { x: 3379, z: 3486, level: 0 }, skills: { ...PRESETS.quest_routequest!.skills, Magic: 99, Ranged: 99 },
        inventory: [[2347, 1], [2963, 1], [1295, 1], [995, 1639], [1281, 1], [1281, 1], [1207, 1], [1424, 1], [1339, 1], [1539, 30], [385, 6], [2957, 1]]
            .flatMap(([id, count]) => id === 385 ? Array.from({ length: count! }, () => ({ id: id!, count: 1 })) : [{ id: id!, count: count! }]),
        bank: [[556, 257], [554, 80], [555, 68], [557, 97], [563, 28], [385, 2]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: ok } as BenchCase,
    // The same trip after its wait for the plank spawns: 4 of 6 planks in the pack beside the spawns.
    { key: 'extra:sweep-routequest-planks-resume', script: 'scripts/aio-quester.ts', preset: 'quest_routequest', timeoutMs: 900_000, bankSeen: true,
      scriptArgs: ['sweep', 'routequest', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=hauntedmine', 'WALK_RESERVE_COUNTS=lawrune:21'],
      presetConfig: { ...PRESETS.quest_routequest!, position: { x: 2552, z: 3574, level: 0 }, skills: { ...PRESETS.quest_routequest!.skills, Magic: 99, Ranged: 99 },
        inventory: [[2347, 1], [2963, 1], [1295, 1], [995, 1639], [1281, 1], [1281, 1], [1207, 1], [1424, 1], [1339, 1], [1539, 30], [385, 6], [2957, 1], [556, 187], [554, 1], [563, 1], [960, 4]]
            .flatMap(([id, count]) => id === 385 || id === 960 ? Array.from({ length: count! }, () => ({ id: id!, count: 1 })) : [{ id: id!, count: count! }]),
        bank: [[556, 57], [554, 79], [555, 68], [557, 97], [563, 26], [385, 4]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: ok } as BenchCase,
    // In Search of the Myreque from a started journal (resume.ts routequestJournalStage), %routequest is varp 387,
    // %routequestmulti 388 (bits 20-22 the fixed bridge rungs, quest_routequest.varbit), %routequest_myreque_bits 389.
    // Each case starts at the Canifis inn. Below 52 the bot takes Cyreg's boat back to the Hollows; from 52 it walks
    // through Mort Myre, since the boat sets the stage to 25 (routequest_morton.rs2:54). -25-one-rung: one rung fixed,
    // so Repair on it says "already fixed" and the bot crosses it. -52: Curpile. -65-two: Sani and Harold met, so their
    // second lines. -70: the cutscene again. -85: the exit route. -97: the stranger only. Before the reader, the sweep
    // refused any started In Search of the Myreque.
    ...([
        ['25-one-rung', 25, 1 << 20, 0],
        ['52', 52, 7 << 20, 0],
        ['65-two', 65, 7 << 20, 3],
        ['70', 70, 7 << 20, 31],
        ['85', 85, 7 << 20, 31],
        ['97', 97, 7 << 20, 31],
    ] as const).map(([name, stage, multi, bits]) => ({ key: `extra:sweep-routequest-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_routequest', timeoutMs: 900_000, scriptArgs: ['sweep', 'routequest', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_ELIGIBLE=1'],
      presetConfig: { ...PRESETS.quest_routequest!, varps: { ...PRESETS.quest_routequest!.varps, 387: stage, 388: multi, 389: bits } },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s)
        && (stage < 52) === /^POUCH /m.test(s) && (stage >= 85 || /^MYREQUE_RUBIES 2$/m.test(s)) } as BenchCase)),
    // A death took the blessed sickle and the druid pouch: the silver sickle that the prep made waits in the bank or in the
    // pack, and the grotto blesses it and holds an empty pouch. From the start of the quest, and from Cyreg (10).
    ...([['', 0], ['-10', 10]] as const).map(([name, stage]) => ({ key: `extra:sweep-routequest-lost-kit${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_routequest', timeoutMs: 900_000, scriptArgs: ['sweep', 'routequest', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_ELIGIBLE=1'],
      presetConfig: { ...PRESETS.quest_routequest!, varps: { ...PRESETS.quest_routequest!.varps, 387: stage },
        inventory: [...PRESETS.quest_routequest!.inventory!.filter(i => i.id !== 2963 && i.id !== 2958), ...(stage ? [{ id: 2961, count: 1 }] : [])],
        bank: [...(PRESETS.quest_routequest!.bank ?? []), ...(stage ? [] : [{ id: 2961, count: 1 }])] },
      pass: (s: string) => ok(s) && /^MYREQUE_GROTTO \{"bless":true,"pouch":true,"blessed":true,"empty":true,/m.test(s) && /^POUCH ([6-9]|\d\d) /m.test(s) } as BenchCase)),
    // Monk's Friend from a started journal (resume.ts drunkmonkJournalStage): at 10 the den trip for the blanket, at 50
    // Cedric's cart (he took the water). Before the reader, the sweep refused any started Monk's Friend.
    ...([10, 50, 60] as const).map(stage => ({ key: `extra:sweep-drunkmonk-resume-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_drunkmonk',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'drunkmonk', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_drunkmonk!, varps: { ...PRESETS.quest_drunkmonk!.varps, 30: stage },
        inventory: (PRESETS.quest_drunkmonk!.inventory ?? []).filter(i => stage < 50 || i.id !== 1937) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage === 60 ? 50 : stage},`, 'm').test(s) } as BenchCase)),
    // Hazeel Cult from a started journal: Ceril's answer gives the stage (quest-hazeelcult.ts cerilStage). At 4 Clivet
    // took the raft, at 6 Alomone is dead and his armour is lost, at 7 only the cupboard is left. The valves stand right.
    // The evil side from 10 Hitpoints with the pack of a new account: no fight, and 2,000 coins at the end. The rest starts at each stage.
    ...([0, 4, 5, 6, 7] as const).map(stage => ({ key: `extra:sweep-hazeelcult-evil${stage ? `-${stage}` : ''}`, script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'hazeelcult', 'HAZEEL_SIDE=evil', ...STRICT_SWEEP_CASE_ENV], output: / ticks=(\d+)/,
      presetConfig: { position: { x: 2655, z: 3303, level: 0 }, skills: { Hitpoints: 10 }, varps: stage ? { 223: stage, 224: 31, 225: 1 } : {},
        inventory: [{ id: 1351, count: 1 }, { id: 590, count: 1 }, { id: 841, count: 1 }, { id: 882, count: 25 }, { id: 995, count: 10 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 7 /m.test(s) } as BenchCase)),
    ...([4, 6, 7] as const).map(stage => ({ key: `extra:sweep-hazeelcult-resume-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_hazeelcult',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'hazeelcult', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hazeelcult!, varps: { ...PRESETS.quest_hazeelcult!.varps, 223: stage, 224: 31 } },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_ENTRY \{"quest":"hazeelcult","journal":"started"/m.test(s) && (stage < 6) === /^MILESTONE valves /m.test(s) } as BenchCase)),
    // Vampire Slayer from Draynor bank with no hammer and no garlic, as live IronKilt plan-65: with the garlic gather
    // after it, the hammer spawn ranks nearest first, and the nearest lies in the Crafting Guild (2934,3286), whose door
    // asks a worn brown apron (sources.ts SKILL_GATED_AREAS). The gather takes an open spawn on its first walk.
    { key: 'extra:sweep-vampire-hammer-draynor', script: 'scripts/aio-quester.ts', preset: 'quest_vampire', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'vampire', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_vampire!, position: { x: 3092, z: 3243, level: 0 },
        inventory: (PRESETS.quest_vampire!.inventory ?? []).filter(i => i.id !== 2347 && i.id !== 1550) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_GATHER \{"item":2347,/m.test(s) && !/^QUEST_SWEEP_GATHER_WALK \{"item":2347,.*"ok":false/m.test(s) },
    // Sea Slug from a started journal (resume.ts seaslugJournalStage), %seaslugquest is varp 159. From the start tile at 6
    // (Kent done: the torch and upstairs) and at 10 (the crane; the sticks made again for the torch), and in place
    // upstairs on the platform at 8. Before the reader, the sweep refused any started Sea Slug.
    ...([6, 10] as const).map(stage => ({ key: `extra:sweep-seaslug-resume-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_seaslug',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'seaslug', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_seaslug!, varps: { ...PRESETS.quest_seaslug!.varps, 159: stage },
        inventory: (PRESETS.quest_seaslug!.inventory ?? []).filter(i => i.id !== 1941) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s) } as BenchCase)),
    { key: 'extra:sweep-seaslug-resume-8-platform', script: 'scripts/aio-quester.ts', preset: 'quest_seaslug',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'seaslug', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_seaslug!, position: { x: 2781, z: 3286, level: 1 }, varps: { ...PRESETS.quest_seaslug!.varps, 159: 8 },
        inventory: (PRESETS.quest_seaslug!.inventory ?? []).filter(i => i.id !== 1941) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":8,.*"inPlace":true/m.test(s) } as BenchCase,
    { key: 'extra:scorpion-with-barcrawl', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', scriptArgs: ['scorpion', 'CAP=4000'], pass: ok, timeoutMs: 900_000,
      presetConfig: (() => {
        const p = PRESETS.quest_scorpion!, extra = new Map([[995, 268], [563, 3], [556, 11], [555, 1], [554, 1]]);
        const inventory = (p.inventory ?? []).map(i => ({ ...i, count: i.count + (extra.get(i.id) ?? 0) }));
        for (const [id, count] of extra) if (!inventory.some(i => i.id === id)) inventory.push({ id, count });
        return { ...p, varps: { ...p.varps, 77: 0 }, inventory };
      })() },
    // The live strict account's Scorpion Catcher (DeadHaggis plan-36): from the end of Big Chompy Bird Hunting with the
    // Barcrawl not started, Tree Gnome Village and The Grand Tree done, and the runes, levels and coins it held there.
    { key: 'extra:sweep-scorpion-live', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', 'CAP=4500', 'QUEST_CHAIN_NEXT=zanaris', 'WALK_RESERVE_COUNTS=lawrune:62'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2631, z: 2983, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 77: 0, 176: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Defence: 90, Ranged: 47, Prayer: 70, Magic: 68, Agility: 71, Herblore: 45, Runecraft: 1, Fletching: 30 },
        inventory: [{ id: 995, count: 154 }],
        bank: [[995, 1908], [563, 111], [556, 152], [555, 1], [554, 31], [557, 5], [558, 60], [329, 181], [841, 1], [882, 15], [1351, 1], [946, 1]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^SCORPION_ORDER .*"order":"tour"/m.test(s) },
    // The plan row's order: Scorpion Catcher before Big Chompy Bird Hunting, from Seers, so the tour buys the Chompy
    // seasonings at Hudo. -hudo-tomato: no tomato in the bank either, so he sells all three. The stop's line names the first
    // item and gives the others only when they were not bought ("why"). -hudo-chompybird: Big Chompy Bird Hunting from
    // Thormac with those seasonings.
    ...([['', 1], ['-tomato', 0]] as const).map(([name, tomatoes]) => ({ key: `extra:sweep-scorpion-hudo${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500', 'QUEST_CHAIN_NEXT=chompybird,zanaris', 'WALK_RESERVE_COUNTS=lawrune:62', 'QUEST_PASSING_STOPS=1'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2715, z: 3481, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 77: 0, 176: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Defence: 90, Ranged: 47, Prayer: 70, Magic: 68, Agility: 71, Herblore: 45, Runecraft: 1, Fletching: 30, Mining: 99 },
        inventory: [{ id: 995, count: 154 }],
        bank: [[995, 1908], [563, 111], [556, 152], [555, 1], [554, 31], [557, 5], [558, 60], [329, 181], [841, 1], [882, 15], [1351, 1], [946, 1], [1511, 1], [1982, tomatoes], [1265, 1], [1733, 1], [1734, 20], [1741, 3], [2347, 1]]
          .filter(([, count]) => count! > 0).map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && /^QUEST_PASSING_STOP .*"stop":"hudo","item":2128,"took":1/m.test(s)
        && !/^QUEST_PASSING_STOP .*"stop":"hudo".*"why"/m.test(s)
        && /^QUEST_PASSING_STOP .*"stop":"coal-trucks","item":453,"took":4/m.test(s) && /^QUEST_SWEEP_MINE .*"item":453.*"knife":true/m.test(s) }) as BenchCase),
    // The same tour with the monk's robes beside the scorpion of the monastery. -robes-plain is the tour without them, for the price.
    ...(['', '-plain'] as const).map(name => ({ key: `extra:sweep-scorpion-robes${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500', 'QUEST_CHAIN_NEXT=chompybird,zanaris', 'WALK_RESERVE_COUNTS=lawrune:62', 'QUEST_PASSING_STOPS=1', ...(name ? [] : ['QUEST_MONK_ROBES=1'])],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2715, z: 3481, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 77: 0, 176: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Defence: 90, Ranged: 47, Prayer: 70, Magic: 68, Agility: 71, Herblore: 45, Runecraft: 1, Fletching: 30, Mining: 99 },
        inventory: [{ id: 995, count: 154 }],
        bank: [[995, 1908], [563, 111], [556, 152], [555, 1], [554, 31], [557, 5], [558, 60], [329, 181], [841, 1], [882, 15], [1351, 1], [946, 1], [1511, 1], [1265, 1], [1733, 1], [1734, 20], [1741, 3], [2347, 1]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && (name ? !/"stop":"monk-robes"/.test(s) : [544, 542].every(id => new RegExp(`^QUEST_PASSING_STOP .*"stop":"monk-robes","item":${id},"took":1`, 'm').test(s))) }) as BenchCase),
    // The bank of the lost Dagannoth Mother fight (hosted run 52306197517 seed 7): 3 salmon, so the tour buys 6 fish at
    // Alfonse. The bank holds the kit of Horror from the Deep, which filled the pack before the shop (52313524594 seed 9). -meals-owned: 12 salmon, and the tour leaves him out.
    ...([['short', 3], ['owned', 12]] as const).map(([name, salmon]) => ({ key: `extra:sweep-scorpion-meals-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500', 'QUEST_CHAIN_NEXT=horror', 'QUEST_PASSING_STOPS=1'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2715, z: 3481, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 77: 0, 176: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Hitpoints: 99, Defence: 99, Ranged: 99, Prayer: 99, Magic: 99, Agility: 99 },
        inventory: [{ id: 995, count: 154 }],
        bank: [[995, 48_000], [563, 111], [556, 300], [555, 100], [554, 213], [557, 100], [329, salmon], [841, 1], [882, 25], [946, 1], [960, 2], [1939, 1], [1775, 1], [1329, 1], [177, 1], [1265, 1], [1511, 1]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && /^SCORPION_ORDER .*"order":"tour"/m.test(s)
        && (name === 'short' ? /^QUEST_PASSING_STOP .*"stop":"horror-meals","item":373,"took":2,(?!.*"why")/m.test(s) : !/"stop":"horror-meals"/.test(s)) }) as BenchCase),
    // From Varrock at Magic 45 the Camelot Teleport to Seers and the Falador Teleport of the tour give Magic 46 beside the
    // Rising Sun. The box of that level is no page of the barmaid.
    { key: 'extra:sweep-scorpion-level-up-box', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=5000'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 3185, z: 3436, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 77: 0, 176: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Magic: 45 },
        inventory: [{ id: 995, count: 154 }],
        bank: [[995, 1908], [563, 111], [556, 152], [555, 30], [554, 31], [557, 5], [329, 181]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^SCORPION_ORDER .*"order":"tour"/m.test(s) },
    // Elemental Workshop next, from Thormac with that coal and the pickaxe.
    { key: 'extra:sweep-coal-elemental', script: 'scripts/aio-quester.ts', preset: 'quest_elemental', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'elemental', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=chompybird,zanaris', 'WALK_RESERVE_COUNTS=lawrune:62'],
      presetConfig: { ...PRESETS.quest_elemental!, position: { x: 2701, z: 3404, level: 3 },
        inventory: [[995, 150], [1269, 1], [453, 1], [453, 1], [453, 1], [453, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[995, 1700], [563, 100], [556, 120], [555, 5], [554, 30], [557, 5], [558, 60], [329, 170], [841, 1], [882, 39], [946, 1], [1733, 1], [1734, 20], [1741, 3], [2347, 1]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: ok },
    { key: 'extra:sweep-hudo-chompybird', script: 'scripts/aio-quester.ts', preset: 'quest_chompybird', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'chompybird', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=zanaris', 'WALK_RESERVE_COUNTS=lawrune:62'],
      presetConfig: { ...PRESETS.quest_chompybird!, position: { x: 2701, z: 3404, level: 3 },
        inventory: [[995, 150], [2128, 1], [1957, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[995, 1700], [563, 100], [556, 120], [555, 5], [554, 30], [557, 5], [558, 60], [329, 170], [841, 1], [882, 39], [1351, 1], [946, 1], [1982, 1], [314, 200]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: ok },
    // Big Chompy Bird Hunting after the Poison Spiders of Scorpion Catcher: 55 of 99 Hitpoints and four salmon. The bank pass
    // draws meals and the account eats on its way (packages/workers/src/quest/entry-check.ts).
    { key: 'extra:sweep-chompybird-hurt', script: 'scripts/aio-quester.ts', preset: 'quest_chompybird', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'chompybird', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=zanaris', 'WALK_RESERVE_COUNTS=lawrune:62'],
      presetConfig: { ...PRESETS.quest_chompybird!, position: { x: 2701, z: 3404, level: 3 }, current: { Hitpoints: 55, Prayer: 32 },
        inventory: [[995, 150], [2128, 1], [1957, 1], [329, 1], [329, 1], [329, 1], [329, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[995, 1700], [563, 100], [556, 120], [555, 5], [554, 30], [557, 5], [558, 60], [329, 36], [841, 1], [882, 39], [1351, 1], [946, 1], [1982, 1], [314, 200]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^QUEST_SWEEP_FEED .*"eatTo":75/m.test(s) && !/^QUEST_SWEEP_SUSTAIN_FAIL/m.test(s) },
    // An account with its kit and its meals in the pack at 65 of 99: no bank trip, and it eats to 75 on its way.
    { key: 'extra:sweep-chompybird-stocked', script: 'scripts/aio-quester.ts', preset: 'quest_chompybird', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'chompybird', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=zanaris'],
      presetConfig: { ...PRESETS.quest_chompybird!, position: { x: 2701, z: 3404, level: 3 }, current: { Hitpoints: 65 },
        inventory: [...PRESETS.quest_chompybird!.inventory!, { id: 314, count: 200 }, { id: 1351, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 329, count: 1 }))] },
      pass: s => ok(s) && /^QUEST_SWEEP_FEED .*"eatTo":75,"bank":false/m.test(s) && !/^QUEST_SWEEP_SUSTAIN_FAIL/m.test(s) },
    // The same account poisoned, with a dose in the bank: it drinks the dose behind the bank, before the walk.
    { key: 'extra:sweep-chompybird-poisoned', script: 'scripts/aio-quester.ts', preset: 'quest_chompybird', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'chompybird', ...STRICT_SWEEP_CASE_ENV, 'QUEST_CHAIN_NEXT=zanaris', 'WALK_RESERVE_COUNTS=lawrune:62'],
      presetConfig: { ...PRESETS.quest_chompybird!, position: { x: 2701, z: 3404, level: 3 }, varps: { ...PRESETS.quest_chompybird!.varps, 102: 27 }, current: { Hitpoints: 55, Prayer: 32 },
        inventory: [[995, 150], [2128, 1], [1957, 1], [329, 1], [329, 1], [329, 1], [329, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[995, 1700], [563, 100], [556, 120], [555, 5], [554, 30], [557, 5], [558, 60], [329, 36], [841, 1], [882, 39], [1351, 1], [946, 1], [1982, 1], [314, 200], [175, 1]]
          .map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^QUEST_SWEEP_CURE .*"cured":true/m.test(s) && !/^QUEST_SWEEP_SUSTAIN_FAIL/m.test(s) },
    // The same account stopped in the tour at Varrock, before the Seer (journal stage 1): the card signed by the Rising Sun
    // (%barcrawl 77 = 1 plus bit 11) and the cage with scorpion C (462). It goes on in place and still needs the Seer.
    { key: 'extra:sweep-scorpion-resume-tour', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', 'CAP=4500'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 3214, z: 3422, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 76: 1, 77: 2049, 176: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Defence: 90, Ranged: 47, Prayer: 70, Magic: 68, Agility: 71 },
        inventory: [[995, 198], [563, 5], [556, 19], [555, 2], [557, 1], [455, 1], [462, 1], [329, 1], [329, 1], [329, 1], [329, 1]]
          .map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[995, 1700], [563, 100], [556, 120], [554, 30], [329, 170]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^QUEST_SWEEP_RESUME .*"quest":"scorpion","stage":1/m.test(s) && /^BARCRAWL_PLAN .*"resume":true/m.test(s) },
    // Scorpion Catcher at journal stage 1 (Thormac gave the cage, %scorpcatcher 76 = 1) from the Camelot bank, the cage
    // banked with 1,000 coins. Before the stage-1 resume, the sweep refused: "journal stage 1 has no resume from the
    // start tile".
    { key: 'extra:sweep-scorpion-resume-stage-1', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2725, z: 3491, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 76: 1 },
        bank: [{ id: 456, count: 1 }, { id: 995, count: 1000 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"quest":"scorpion","stage":1/m.test(s) && /^QUEST_SWEEP_HELD .*"banked":\[456\]/m.test(s) },
    // A death at stage 2 took the cage with scorpion C: Thormac gives an empty one.
    { key: 'extra:sweep-scorpion-lost-cage', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2725, z: 3491, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 76: 2 }, bank: [{ id: 995, count: 1000 }] },
      pass: (s: string) => ok(s) && /^SCORPION_CAGE_AGAIN /m.test(s) } as BenchCase,
    // Scorpion Catcher stopped after scorpion B (journal stage 2, cage 460 in the pack), west of the outpost gate. The
    // finished Barcrawl (%barcrawl 77 = 2) does not reach the client, so the sweep staged the Barcrawl kit (268 coins and
    // 17 runes) and the script went back through the outpost. A cage with B now shows both done (barcrawl.ts).
    { key: 'extra:sweep-scorpion-resume-cage-b', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500'],
      presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2538, z: 3570, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 76: 2 },
        inventory: [...(PRESETS.quest_scorpion!.inventory ?? []), { id: 460, count: 1 }],
        bank: [{ id: 995, count: 1000 }, { id: 554, count: 5 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_SCORPION_ENTRY .*"cageB":true,"stagesBarcrawl":false/m.test(s)
        && /^SCORPION_B_HELD \{"inOutpost":false\}/m.test(s) },
    // The Barcrawl with no law rune: the walking bar order (quest-barcrawl.ts barcrawlTeleportOrder).
    { key: 'extra:scorpion-barcrawl-walk', script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', scriptArgs: ['scorpion', 'CAP=5000'], pass: ok, timeoutMs: 1_200_000,
      presetConfig: (() => {
        const p = PRESETS.quest_scorpion!, extra = new Map([[995, 268]]);
        const inventory = (p.inventory ?? []).filter(i => i.id !== 563).map(i => ({ ...i, count: i.count + (extra.get(i.id) ?? 0) }));
        for (const [id, count] of extra) if (!inventory.some(i => i.id === id)) inventory.push({ id, count });
        return { ...p, varps: { ...p.varps, 77: 0 }, inventory };
      })() },
    // Live HaggisIron's Scorpion Catcher resume (plan-37): journal stage 2 after the Seer, the empty cage (456), the
    // Barcrawl card (455) with 8 of 10 bars signed (%barcrawl 77 = 1 plus bits 3-5, 7 and 9-12: the Dragon Inn and the
    // Foresters Arms left), the Antipoison(3) it bought, at its login tile in Falador. The pack holds 268 coins, as the
    // row runner's knight farm leaves it (#2519); the bank holds none. Its levels, its worn Ogre bow and its bank stock.
    // 'nodose' has no antipoison: at Hitpoints 99 the sweep buys none and the dungeon runs with the eater alone.
    ...(['dose', 'nodose'] as const).map(mode => ({ key: `extra:sweep-scorpion-resume-haggis${mode === 'dose' ? '' : '-nodose'}`, script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'scorpion', ...STRICT_SWEEP_CASE_ENV, 'CAP=4500'],
      presetConfig: {
        ...PRESETS.quest_scorpion!, position: { x: 2965, z: 3376, level: 0 },
        skills: { ...PRESETS.quest_scorpion!.skills, Ranged: 47, Prayer: 81, Magic: 67, Fletching: 33, Crafting: 87, Smithing: 90, Herblore: 61, Agility: 82, Runecraft: 1 },
        varps: { ...PRESETS.quest_scorpion!.varps, 76: 2, 77: 7865 },
        equipment: [{ id: 2883, count: 1, slot: 3 }, { id: 2866, count: 1, slot: 13 }],
        inventory: [[563, 3], [2888, 1], [1965, 1], [556, 14], [2871, 1], [555, 2], [361, 1], [361, 1], [361, 1], [329, 1], [1329, 1], [995, 268],
          [1351, 1], [175, mode === 'dose' ? 1 : 0], [314, 90], [456, 1], [455, 1], [2886, 1], [2887, 1]]
          .filter(([, count]) => count! > 0).map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[563, 116], [556, 162], [555, 2], [554, 8], [557, 8], [558, 15], [333, 318], [329, 192], [1891, 15], [2309, 1], [361, 0],
          [1355, 1], [1353, 1], [2402, 1], [35, 1], [1277, 1], [841, 1], [882, 14], [1540, 1], [552, 1], [1478, 1], [590, 1], [946, 1],
          [2347, 1], [1265, 1], [1755, 1], [952, 1], [1519, 145], [1777, 348], [1601, 5], [2357, 4], [526, 20]]
          .filter(([, count]) => count! > 0).map(([id, count]) => ({ id: id!, count: count! })),
      },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"quest":"scorpion","stage":2/m.test(s) && /^BARCRAWL_PLAN .*"resume":true.*"cost":30/m.test(s)
        && !/^QUEST_SWEEP_BUY .*"item":175/m.test(s) } as BenchCase)),
    // The strict Tourist Trap sweep from the Draynor bank at Fletching 13, as the live stage starts it: the hammer from
    // Shantay (gatherSeller), the dart's feathers by expected cost (rollQuestPack).
    { key: 'extra:sweep-desertrescue-strict', script: 'scripts/aio-quester.ts', preset: 'quest_desertrescue', timeoutMs: 1_200_000,
      scriptArgs: ['sweep', 'desertrescue', ...STRICT_SWEEP_CASE_ENV, 'IRONMAN_ELIGIBLE=1', 'TOURIST_TRAP_PICKS=agility,smithing'],
      presetConfig: { ...PRESETS.quest_desertrescue!, position: { x: 3092, z: 3243, level: 0 }, skills: { ...PRESETS.quest_desertrescue!.skills, Fletching: 13 },
        equipment: (PRESETS.quest_desertrescue!.equipment ?? []).filter(i => ![1833, 1835, 1837].includes(i.id)), inventory: [],
        bank: [{ id: 995, count: 2000 }, { id: 2349, count: 5 }, { id: 385, count: 6 }] },
      pass: ok },
    // Dwarf Cannon with 4 free pack slots, as the route chain left IronKilt after Legends (run 50007666165 seed 7):
    // the commander's 6 railings do not all fit, and the quest goes on with the 4 that do.
    { key: 'extra:dwarfcannon-four-free-slots', script: 'scripts/aio-quester.ts', preset: 'quest_dwarfcannon', scriptArgs: ['dwarfcannon'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dwarfcannon!, inventory: [...(PRESETS.quest_dwarfcannon!.inventory ?? []), ...Array.from({ length: 12 }, () => ({ id: 385, count: 1 }))] },
      pass: s => ok(s) && /^MILESTONE railings /m.test(s) },
    // Big Chompy Bird Hunting from a started journal (resume.ts chompybirdJournalStage), %chompybird is varp 293. -15:
    // the arrows given, so the bellows, the toads, Rantz's miss, the bow and the hunt follow. -45-bow: the bow and the
    // bellows banked, so the hunt follows. -55-raw: the raw chompy banked, so the three seasonings and the roast follow.
    // -60: the cooked chompy banked, so Rantz takes it. The bow stays banked from 45, as an account keeps it: with none
    // held, banked or worn, Rantz opens every talk with a bow sale. Before the reader, the sweep refused any started
    // Chompy Bird.
    ...([
        ['15', 15, [2862, 2859], []],
        ['45-bow', 45, [2862, 2859], [2871, 2883]],
        ['55-raw', 55, [2862, 2859], [2876, 2883]],
        ['60', 60, [946, 1755, 2862, 2859, 314, 2866, 1942, 1957, 2128, 1965, 1982, 1573], [2882, 2883]],
        // A death took the cooked chompy.
        ['60-lost', 60, [], [2871, 2883], 1000],
    ] as const).map(([name, stage, spent, bank, coins]) => ({ key: `extra:sweep-chompybird-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_chompybird', timeoutMs: 900_000, scriptArgs: ['sweep', 'chompybird', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_chompybird!, varps: { ...PRESETS.quest_chompybird!.varps, 293: stage, ...(coins ? { 294: CHOMPY_ASKED } : {}) },
        inventory: (PRESETS.quest_chompybird!.inventory ?? []).filter(i => !(spent as readonly number[]).includes(i.id)),
        bank: [...(bank as readonly number[]).map(id => ({ id, count: 1 })), ...(coins ? [{ id: 995, count: coins }] : [])] },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage === 45 ? 40 : stage},`, 'm').test(s) } as BenchCase)),
    // Dwarf Cannon from the Camelot Teleport landing with 2 law and 8 air runes and no water rune, as live IronKilt began
    // it after Legends: the Falador Teleport needs a water rune, which the bank holds.
    { key: 'extra:dwarfcannon-camelot-no-water', script: 'scripts/aio-quester.ts', preset: 'quest_dwarfcannon', scriptArgs: ['dwarfcannon'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dwarfcannon!, position: { x: 2757, z: 3478, level: 0 },
        inventory: (PRESETS.quest_dwarfcannon!.inventory ?? []).filter(i => i.id !== 555), bank: [{ id: 555, count: 38 }, { id: 563, count: 5 }, { id: 556, count: 57 }] },
      pass: ok },
    // The same pack at the Legends' Guild gate, where Legends ends (HaggisIron's route runs Dwarf Cannon next).
    { key: 'extra:dwarfcannon-guild-no-water', script: 'scripts/aio-quester.ts', preset: 'quest_dwarfcannon', scriptArgs: ['dwarfcannon'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dwarfcannon!, position: { x: 2728, z: 3346, level: 0 },
        inventory: (PRESETS.quest_dwarfcannon!.inventory ?? []).filter(i => i.id !== 555), bank: [{ id: 555, count: 38 }, { id: 563, count: 5 }, { id: 556, count: 57 }] },
      pass: ok },
    // Dwarf Cannon from the repaired cannon (%mcannon 8, FROM=8) with a full pack: Nulodion's notes and mould both drop
    // on the floor (nulodion.rs2:22-23) and his next talk gives the notes again. 2 water runes keep the Falador
    // Teleport from freeing a slot. The overflow step takes both back (packages/workers/src/quest/overflow-pickup.ts).
    { key: 'extra:dwarfcannon-full-pack-nulodion', script: 'scripts/aio-quester.ts', preset: 'quest_dwarfcannon', scriptArgs: ['dwarfcannon', 'FROM=8'], timeoutMs: 600_000,
      presetConfig: (() => {
        const p = PRESETS.quest_dwarfcannon!;
        const inventory = (p.inventory ?? []).map(i => i.id === 555 ? { ...i, count: 2 } : i);
        return { ...p, varps: { ...p.varps, 0: 8 }, inventory: [...inventory, ...Array.from({ length: 28 - inventory.length }, () => ({ id: 385, count: 1 }))] };
      })(),
      pass: s => ok(s) && /^MILESTONE 10 /m.test(s) && /^QUEST_OVERFLOW_PICKUP .*"ok":true/m.test(s) },
    // Dwarf Cannon stopped mid-quest (%mcannon varp 0, %mcannonmulti varp 1), which the script refused: it went on only
    // from 0 or FROM=8. It now reads the journal. 1: three railings fixed, a start in Lumbridge. 2: the railings fixed (bits 5-10), the watchtower next. 5: the child
    // freed, the commander next. 7: the first inspect done, the pipe and the barrel fixed (bits 0-1), the tool kit held;
    // the journal reads 6. 7-fixed: the four parts fixed, and a death before the last inspect.
    ...([
      [1, 7 << 5, [], 1, /^MILESTONE railings /m, /^MILESTONE 1 /m],
      [2, 63 << 5, [], 2, /^MILESTONE 3 /m, /^MILESTONE (1|2|railings) /m],
      [5, 63 << 5, [], 5, /^MILESTONE 6 [\s\S]*^MILESTONE 8 /m, /^MILESTONE [1-5] /m],
      [7, (63 << 5) | 3, [1], 6, /^MILESTONE 8 /m, /^MILESTONE [1-6] /m],
      [7, (63 << 5) | 15, [], 6, /^MILESTONE 8 /m, /^MILESTONE [1-6] /m],
    ] as const).map(([stage, multi, add, read, reached, skipped]) => ({
      key: `extra:dwarfcannon-resume-${stage}${(multi & 15) === 15 ? '-fixed' : ''}`, script: 'scripts/aio-quester.ts', preset: 'quest_dwarfcannon', scriptArgs: ['dwarfcannon'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dwarfcannon!, varps: { ...PRESETS.quest_dwarfcannon!.varps, 0: stage, 1: multi },
        ...(stage === 1 ? { position: { x: 3221, z: 3219, level: 0 } } : {}),
        inventory: [...(PRESETS.quest_dwarfcannon!.inventory ?? []), ...add.map(id => ({ id, count: 1 }))] },
      pass: (s: string) => ok(s) && s.includes(`DC_FROM {"stage":${read},"done":false}`) && reached.test(s) && /^MILESTONE 11 /m.test(s) && !skipped.test(s) } as BenchCase)),
    { key: 'quester:mode:dusty-key', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['dusty-key'], pass: s => ok(s) && s.includes('dustyKey=1'), timeoutMs: 900_000,
      presetConfig: { position: { x: 2884, z: 3398, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, equipment: [{ id: 1331, count: 1, slot: 3 }], inventory: Array.from({ length: 4 }, () => ({ id: 385, count: 1 })) } },
    // A stop while the jail key lies on the ground: the loot guard of the next login refuses that key, so a second jailer dies.
    { key: 'extra:dusty-key-relog', script: 'scripts/measure/cut-step.ts', preset: 'fresh_lumbridge', scriptArgs: ['ground:1591', 'scripts/aio-quester.ts dusty-key IRONMAN_ELIGIBLE=1'], timeoutMs: 300_000,
      presetConfig: { position: { x: 2884, z: 3398, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, equipment: [{ id: 1331, count: 1, slot: 3 }], inventory: Array.from({ length: 4 }, () => ({ id: 385, count: 1 })) },
      pass: s => /^RESULT ok cut-step /m.test(s) && /^RESULT ok .*dustyKey=1/m.test(s), output: /RESULT ok cut-step .*"ticks":(\d+)/ },
    { key: 'quester:mode:seaslug-leave', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['seaslug-leave', 'CAP=600'], pass: ok,
      presetConfig: { position: { x: 2782, z: 3273, level: 0 }, skills: { Hitpoints: 60 }, varps: { 159: 12 } } },
    // No spare blade or second vessel. The hand-in and the 20 fish must both fit.
    { key: 'extra:tbwt-tamayu-spear', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', timeoutMs: 180_000,
      scriptArgs: ['sweep', 'tbwt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2655, z: 3283, level: 0 }, coins: 0, inventory: [], equipment: [],
        bank: [[233, 1], [3032, 1], [303, 1], [401, 1], [995, 8000], [1239, 1], [561, 3], [1387, 1], [841, 1], [884, 88],
          [886, 135], [3142, 4], [3125, 1], [3162, 1], [3159, 1], [563, 30], [555, 20], [590, 1], [556, 200], [1333, 1]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^TBWT_MONKEY \{"by":"bow"/m.test(s) && /^MILESTONE tamayu /m.test(s) && /^MILESTONE karambwanji /m.test(s) },
    // Tai Bwo Wannai Trio's spear loop alone: the quest_tbwt kit without its iron spear (1239), at the north end of the
    // Crafting Guild peninsula hobgoblins where the live run arrives. The run kills hobgoblins until an iron or steel
    // spear drops (4 of 128, hobgoblin.rs2) and prints TBWT_SPEAR with the loop's ticks and kills.
    // Both Ah Za Rhoon scrolls are read. One fall at the Cairn Isle rocks can put this account below its eating threshold.
    { key: 'extra:zombiequeen-cairn-bites', script: 'scripts/aio-quester.ts', preset: 'quest_zombiequeen_cairn', scriptArgs: ['zombiequeen', 'ZQ_FROM=73'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_zombiequeen_cairn!, skills: { ...PRESETS.quest_zombiequeen_cairn!.skills, Agility: 32, Hitpoints: 46 } },
      pass: s => ok(s) && /RESULT ok qp=2\b/.test(s) },
    // Tai Bwo Wannai Trio's Cairn Isle crossing as HaggisIron plan-66 came to it: on the mainland east of the climbing
    // rocks (the corridor end, 2797,2981), to Tinsay and back. Before the fix the bot climbed west and back east 4 times.
    { key: 'extra:tbwt-cairn-climb', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', scriptArgs: ['tbwt', 'TBWT_FROM=3', 'TBWT_UNTIL=cairn'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2797, z: 2981, level: 0 } },
      pass: s => ok(s) && /^TBWT_CAIRN \{.*"there":true,"back":true/m.test(s) },
    // Live HaggisIron plan-66 retry 4: Tamayu, Lubufu and Tiadeche's request done, Tinsay not met (%tbwt_main 3,
    // %tbwt_tiadeche 4, %tbwt_tamayu 4, %tbwt_lubufu 31). The sandwich, the marinated bones and the vessel are banked;
    // the customs officer took the banana rum on the boat from Karamja, and no knife is owned. The account stood at
    // 2808,3193 after the potion row, and the sweep refused journal stage -1. The sweep goes on at Tinsay's intro (40).
    { key: 'extra:tbwt-late-tinsay-resume', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'tbwt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2808, z: 3193, level: 0 }, coins: 370,
        varps: { ...PRESETS.quest_tbwt!.varps, 320: 3, 321: 4, 323: 4, 324: 31 },
        inventory: [227, 227, 385, 385, 385, 385].map(id => ({ id, count: 1 })),
        bank: [{ id: 3168, count: 1 }, { id: 3130, count: 1 }, { id: 3157, count: 1 }, { id: 1963, count: 1 }, { id: 995, count: 25_000 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_RESUME .*"from":40,/m.test(s) && /^TBWT_LATE \{"from":40,"lost":\[\]\}/m.test(s) },
    // The early Lubufu part ran out of bait (hosted run 51642399480 seed 9): two empty vessels, one raw karambwan and the
    // seaweed are banked. Tiadeche and Tinsay each take a vessel.
    { key: 'extra:tbwt-two-empty-vessels', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'tbwt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2808, z: 3193, level: 0 }, coins: 1_200, inventory: [], equipment: [{ id: 2402, count: 1, slot: 3 }],
        varps: { ...PRESETS.quest_tbwt!.varps, 320: 3, 324: 31 },
        bank: [[3157, 2], [3142, 1], [401, 1], [3032, 1], [995, 15_000], [329, 166], [385, 4], [303, 1], [233, 1], [1239, 1], [946, 2], [590, 1], [1287, 1], [554, 80], [556, 220], [558, 15], [562, 10], [563, 30], [561, 5]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^QUEST_SWEEP_RESUME .*"from":3,/m.test(s) },
    // Deaths after Tamayu's part (varps 321 Tiadeche, 322 Tinsay, 323 Tamayu): the quest items are gone, and the bank holds the
    // tools. Tiadeche not met, Tinsay asked for the bones, and the manual lost on the way to Tiadeche. -spear: Tamayu has the
    // potion (varp 325, bits 3 to 5) and waits for the spear. -vow and -thinking: a stop in a talk, before Tamayu's first
    // hunt and before Tinsay asks for the sandwich. -corpse and -skin: a stop before the sandwich was made again.
    ...([
      ['tamayu', 4, 0, 0, 30, [], /^TBWT_LOST /m], ['tinsay', 4, 4, 6, 43, [], /^TBWT_LOST /m], ['manual', 4, 5, 7, 45, [], /^TBWT_LOST /m],
      ['spear', 3, 0, 0, 20, [], /^TBWT_MONKEY /m], ['vow', 2, 0, 0, 3, [3032], /^TBWT_MONKEY /m],
      ['thinking', 4, 4, 3, 42, [3168, 3130, 3157], /^TBWT_LATE \{"from":42,"lost":\[\]\}/m],
      ['corpse', 4, 4, 4, 42, [3166, 3130, 3157], /^TBWT_LATE \{"from":42,/m], ['skin', 4, 4, 4, 42, [3167, 3130, 3157], /^TBWT_LATE \{"from":42,/m],
    ] as const).map(([name, tamayu, tiadeche, tinsay, from, banked, line]) => ({ key: `extra:tbwt-lost-${name}`,
      script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', timeoutMs: 900_000, scriptArgs: ['sweep', 'tbwt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2808, z: 3193, level: 0 }, coins: 370, inventory: [], equipment: [{ id: 2402, count: 1, slot: 3 }],
        varps: { ...PRESETS.quest_tbwt!.varps, 320: 3, 321: tiadeche, 322: tinsay, 323: tamayu, 324: 31, ...(name === 'spear' ? { 325: 4 << 3 } : {}) },
        bank: [[995, 15_000], [329, 166], [385, 4], [303, 1], [233, 1], [946, 1], [590, 1], [1333, 1], [401, 1], [554, 80], [556, 220], [558, 15], [561, 1], [841, 1], [884, 93], ...banked.map(id => [id, 1])].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${from},`, 'm').test(s) && line.test(s) } as BenchCase)),
    // A stop inside Lubufu's talks (%tbwt_lubufu, varp 324): met without a journal line, 10 of his 20 karambwanji given, one
    // of his three questions asked, and an apprentice without a vessel. The sweep goes on at 3 and the script in his talks.
    ...([['met', 1, 0, 20], ['half', 15, 5, 20], ['asked', 26, 25, 3], ['lost', 31, 30, 3]] as const).map(([name, lubufu, from, fish]) => ({ key: `extra:tbwt-lubufu-${name}`,
      script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', timeoutMs: 900_000, scriptArgs: ['sweep', 'tbwt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2772, z: 3172, level: 0 }, coins: 1_200, equipment: [{ id: 2402, count: 1, slot: 3 }],
        varps: { ...PRESETS.quest_tbwt!.varps, 320: 3, 324: lubufu },
        inventory: [303, 401, ...Array.from({ length: fish }, () => 3150)].map(id => ({ id, count: 1 })),
        bank: [[3032, 1], [995, 15_000], [329, 166], [385, 4], [233, 1], [1239, 1], [946, 2], [590, 1], [1287, 1], [554, 80], [556, 220], [558, 15], [562, 10], [563, 30], [561, 5]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":3,/m.test(s) && (from === 0 || s.includes(`TBWT_LUBUFU {"from":${from}}`)) } as BenchCase)),
    // Hosted run 51725882558 seed 8: Lubufu done, the account at the Shilo Village bank and fewer runes than the quest kit
    // names. No shop of Karamja sells a rune, and the sweep ended with "no seller within 800 tiles". The first case holds
    // the bank of a run with a bow, 7 air runes and no nature rune: the bow kills the monkey and the tinderbox burns the
    // bones. The second holds no bow: the staff of fire gives the fire runes of the strikes and of the heat.
    ...([
      { name: 'bow', by: 'bow', bank: [[554, 75], [556, 7], [558, 14], [1387, 1], [841, 1], [884, 93]] },
      { name: 'mixed', by: 'bow', bank: [[554, 75], [556, 7], [558, 14], [1387, 1], [841, 1], [886, 135], [884, 88], [882, 85]] },
      { name: 'strikes', by: 'strikes', bank: [[554, 16], [556, 33], [558, 14], [1387, 1], [561, 1], [3125, 1]] },
    ] as const).map(c => ({ key: `extra:tbwt-few-runes-${c.name}`, script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'tbwt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2826, z: 2959, level: 0 }, coins: 1_200, equipment: [{ id: 2402, count: 1, slot: 3 }],
        varps: { ...PRESETS.quest_tbwt!.varps, 116: 15, 320: 3, 324: 31 },
        inventory: [3142, 3159, 3157, 3032, 303, 401].map(id => ({ id, count: 1 })),
        bank: [[995, 6_000], [329, 166], [385, 4], [233, 1], [1241, 1], [946, 1], [590, 2], [1333, 1], ...c.bank].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":3,/m.test(s) && new RegExp(`^TBWT_MONKEY \\{"by":"${c.by}"`, 'm').test(s) && !/^QUEST_SWEEP_SHOP_PLAN .*rune"/m.test(s) })),
    // The whole row from the live start beside the Gnome Stronghold (NotHaggis plan-67: 4,155 ticks): the toad's legs,
    // Tribal Totem, the potion with Lubufu served before the arena, the quest. Each other quest is complete, as on the live
    // account: the row checks its Quest Points at the end.
    { key: 'extra:totem-tbwt-row', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_tbwt', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-mid-late'],
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2570, z: 3461, level: 0 }, coins: 1_200, inventory: [], equipment: [{ id: 2402, count: 1, slot: 3 }],
        varps: { ...completeQuestVarps(['tbwt_main', 'totemquest']), ...PRESETS.quest_tbwt!.varps },
        bank: [[995, 15_000], [329, 166], [385, 4], [303, 1], [233, 1], [1239, 1], [946, 2], [590, 1], [1287, 1], [1387, 1], [554, 80], [556, 220], [558, 15], [563, 30]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => /^PLAN_ROW_STEP .*sweep tbwt","result":"RESULT ok qp=2/m.test(s) && /^\[TBWT_POT\] around Karamja /m.test(s) && /^PLAN_ROW_DONE /m.test(s) },
    { key: 'extra:tbwt-spear-peninsula', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', scriptArgs: ['tbwt', 'TBWT_FROM=3', 'TBWT_UNTIL=spear'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2908, z: 3290, level: 0 }, inventory: (PRESETS.quest_tbwt!.inventory ?? []).filter(i => i.id !== 1239) },
      pass: s => ok(s) && /^TBWT_SPEAR \{.*"spear":12(39|41|43|45|47)\b/m.test(s) },
    // Tai Bwo Wannai Trio's jogre bones as HaggisIron plan-66 came to them: the staff of fire worn and the adamant sword
    // (1287, the sweep's fireMeleeWeapon) in the pack, no jogre bones. The run wields the sword, kills a jogre in the
    // Pothole Dungeon and prints TBWT_JOGRE. Before the fix it stood at the jogre spawn with no attack (STALL_HIGH_IDLE).
    { key: 'extra:tbwt-jogre-sword', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', scriptArgs: ['tbwt', 'TBWT_FROM=3', 'TBWT_UNTIL=jogre'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_tbwt!,
        equipment: [...(PRESETS.quest_tbwt!.equipment ?? []).filter(e => e.slot !== 3), { id: 1387, count: 1, slot: 3 }],
        inventory: [...(PRESETS.quest_tbwt!.inventory ?? []).filter(i => i.id !== 3125), { id: 1287, count: 1 }] },
      pass: s => ok(s) && /^TBWT_JOGRE \{"tick":\d+,"bones":true,"worn":\[[^\]]*\b1287\b/m.test(s) },
    // The same loop for 800 ticks with no spear pickup: the hobgoblin kill rate without the drop luck.
    { key: 'extra:tbwt-hob-rate', script: 'scripts/aio-quester.ts', preset: 'quest_tbwt', scriptArgs: ['tbwt', 'TBWT_FROM=3', 'TBWT_UNTIL=spear', 'TBWT_HOB_WINDOW=800'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_tbwt!, position: { x: 2908, z: 3290, level: 0 }, inventory: (PRESETS.quest_tbwt!.inventory ?? []).filter(i => i.id !== 1239) },
      pass: s => ok(s) && /^TBWT_SPEAR \{"ticks":8\d\d,"kills":\d+/m.test(s) },
    { key: 'quester:mode:tbwt-owned',script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['tbwt-owned', '6000'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2781, z: 3086, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Magic: 99, Prayer: 99, Agility: 99, Cooking: 99, Fishing: 99 }, varps: { 175: 12 },
        equipment: [{ id: 579, count: 1, slot: 0 }, { id: 1381, count: 1, slot: 3 }, { id: 577, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }, { id: 1011, count: 1, slot: 7 }],
        inventory: [{ id: 3150, count: 21 }, { id: 3032, count: 1 }, { id: 3171, count: 1 }, { id: 3128, count: 1 }, { id: 3164, count: 1 }, { id: 401, count: 1 }, { id: 379, count: 1 }, { id: 558, count: 25 }] } },
    { key: 'quester:mode:watchtower-owned', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['watchtower-owned', 'WATCHTOWER_CAP=6000'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2548, z: 3118, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 99, Mining: 99, Herblore: 99, Thieving: 99, Agility: 99 }, varps: { 172: 1 },
        equipment: [{ id: 1163, count: 1, slot: 0 }, { id: 1289, count: 1, slot: 3 }, { id: 1127, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }, { id: 1079, count: 1, slot: 7 }],
        inventory: [{ id: 995, count: 20 }, { id: 954, count: 1 }, { id: 954, count: 1 }, { id: 536, count: 1 }, { id: 2357, count: 1 }, { id: 560, count: 1 }, { id: 91, count: 1 }, { id: 247, count: 1 }, { id: 2391, count: 1 }, { id: 33, count: 1 }, { id: 1265, count: 1 }, ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))] } },
    { key: 'quester:mode:watchtower-prep', script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['watchtower-prep', 'CAP=2400'],
      pass: s => {
        if (!ok(s)) return false;
        const m = s.match(/^RESULT ok\b.*\bat=(\d+),(\d+),0\b/m);
        return !!m && Math.max(Math.abs(Number(m[1]) - 2549), Math.abs(Number(m[2]) - 3120)) <= 4;
      }, timeoutMs: 600_000,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 87, Mining: 64, Herblore: 91, Thieving: 99, Agility: 82, Prayer: 81 },
        inventory: [],
        bank: [
          { id: 995, count: 1000 }, { id: 1333, count: 1 }, { id: 1540, count: 1 }, { id: 1275, count: 1 },
          { id: 954, count: 2 }, { id: 536, count: 1 }, { id: 2357, count: 1 }, { id: 560, count: 1 },
          { id: 199, count: 1 }, { id: 227, count: 1 }, { id: 530, count: 1 }, { id: 233, count: 1 },
          { id: 36, count: 1 }, { id: 590, count: 1 }, ...Array.from({ length: 10 }, () => ({ id: 1891, count: 1 })),
        ] } },
    // The Watch Tower prep with no bat bones banked, so it kills a giant bat at the coal trucks, and both the adamant
    // sword and the mithril scimitar banked: the prep's weapon pick (prep-utils prepMeleeTier) decides the fight.
    // -empty-vial: an empty vial in place of the vial of water, which the prep fills in East Ardougne.
    ...(['bat-sword', 'empty-vial'] as const).map((name): BenchCase => ({ key: `extra:watchtower-prep-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['watchtower-prep', 'CAP=2400'],
      pass: s => {
        if (!ok(s)) return false;
        const m = s.match(/^RESULT ok\b.*\bat=(\d+),(\d+),0\b/m);
        return !!m && Math.max(Math.abs(Number(m[1]) - 2549), Math.abs(Number(m[2]) - 3120)) <= 4;
      }, timeoutMs: 600_000,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 87, Mining: 64, Herblore: 91, Thieving: 99, Agility: 82, Prayer: 81 },
        inventory: [],
        bank: [
          { id: 995, count: 1000 }, { id: 1287, count: 1 }, { id: 1329, count: 1 }, { id: 1540, count: 1 }, { id: 1275, count: 1 },
          { id: 954, count: 2 }, { id: 536, count: 1 }, { id: 2357, count: 1 }, { id: 560, count: 1 },
          { id: 199, count: 1 }, { id: name === 'empty-vial' ? EMPTY_VIAL : 227, count: 1 }, { id: 233, count: 1 },
          { id: 36, count: 1 }, { id: 590, count: 1 }, ...Array.from({ length: 10 }, () => ({ id: 1891, count: 1 })),
        ] } })),
    { key: 'quester:mode:clue', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['clue', '3511', '60'], pass: ok,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, inventory: [{ id: 3511, count: 1 }] } },
    { key: 'quester:mode:clue-puzzle', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['clue-puzzle', '2795', '400'], pass: ok,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, inventory: [{ id: 2795, count: 1 }] } },
    { key: 'quester:mode:clue-guardian', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['clue-guardian', '2743', 'fire_blast', '30', '400'], pass: ok,
      presetConfig: { position: { x: 3168, z: 3677, level: 0 }, skills: { Hitpoints: 99, Defence: 99, Magic: 99, Prayer: 99 }, varps: { 172: 1 },
        equipment: [{ id: 1381, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [{ id: 2743, count: 1 }, { id: 952, count: 1 }, { id: 2574, count: 1 }, { id: 2575, count: 1 }, { id: 2576, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 379, count: 1 })), { id: 554, count: 151 }, { id: 556, count: 123 }, { id: 560, count: 30 }, { id: 563, count: 1 }] } },
    { key: 'quester:mode:sweep', script: 'scripts/aio-quester.ts', preset: 'quest_cook', scriptArgs: ['sweep', 'cook'], pass: ok },
    ...([['bank', 0, /^MILESTONE 1 /m, /^QUEST_SWEEP_RESUME /m], ['resume-s2', 2, /^QUEST_SWEEP_RESUME .*"stage":2,"spent":\[\]/m, /^MILESTONE [12] /m],
      ['resume-s6', 6, /^QUEST_SWEEP_RESUME .*"stage":6,"spent":\[2325\][\s\S]*^MILESTONE blurite [\s\S]*^MILESTONE 6 /m, /^MILESTONE (?:[1245]|portrait) /m]] as const).map(([mode, stage, has, hasNot]) =>
      ({ key: `extra:sweep-squire-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_squire', scriptArgs: ['sweep', 'squire'], timeoutMs: 600_000,
        presetConfig: { ...PRESETS.quest_squire!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], varps: { ...PRESETS.quest_squire!.varps, 122: stage }, bank: [...(PRESETS.quest_squire!.inventory ?? [])] },
        pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && new RegExp(`^SQUIRE_FROM ${stage}$`, 'm').test(s) && /^MILESTONE 100 /m.test(s) && has.test(s) && !hasNot.test(s) } as BenchCase)),
    // The Knight's Sword from the Falador West bank with no redberry pie: the pie's prep runs Port Sarim -> Falador ->
    // Varrock (plan-11). The sweep takes the squire talk first when the prep leaves Falador, and stages on the Reldo road.
    { key: 'extra:sweep-squire-pie', script: 'scripts/aio-quester.ts', preset: 'quest_squire', scriptArgs: ['sweep', 'squire'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_squire!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], coins: 0,
        bank: [...(PRESETS.quest_squire!.inventory ?? []).filter(i => i.id !== 2325), { id: 995, count: 500 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 100 /m.test(s) },
    // The same sweep as an Ironman row takes it: no teleport runes, so each walk counts. The route must be Falador ->
    // Varrock (water, pie dish, Reldo) -> Port Sarim (Wydin, the pie, the range) -> Thurgo (squirePieNeeds).
    { key: 'extra:sweep-squire-pie-walk', script: 'scripts/aio-quester.ts', preset: 'quest_squire', scriptArgs: ['sweep', 'squire'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_squire!, position: { x: 2945, z: 3368, level: 0 }, inventory: [], coins: 0,
        bank: [...(PRESETS.quest_squire!.inventory ?? []).filter(i => ![2325, 554, 555, 556, 563].includes(i.id)), { id: 995, count: 20_000 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 100 /m.test(s) },
    // The redberry pie burnt (about 21% at MoreHaggis's Cooking 30): the account holds the burnt pie (2329) and no pie
    // part, at %squire 2 on the Falador road. bakePie buys the redberries and the flour at Wydin, makes the dough, empties
    // the burnt pie to its dish, combines the shell and the uncooked pie, and cooks again at Port Sarim.
    { key: 'extra:squire-pie-after-burn', script: 'scripts/aio-quester.ts', preset: 'quest_squire', scriptArgs: ['squire', 'SQUIRE_FROM=2'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_squire!, position: { x: 3007, z: 3320, level: 0 }, skills: { ...PRESETS.quest_squire!.skills, Cooking: 30 },
        varps: { ...PRESETS.quest_squire!.varps, 122: 2 }, coins: 100,
        inventory: [...(PRESETS.quest_squire!.inventory ?? []).filter(i => i.id !== 2325), { id: 2329, count: 1 }] },
      pass: (s: string) => ok(s) && /^SQUIRE_WYDIN /m.test(s) && /^QUEST_SWEEP_GATHER \{"item":2321,"how":"combine"/m.test(s)
        && /^SQUIRE_PIE .*"pie":true/m.test(s) && /^MILESTONE 100 /m.test(s) },
    // Doric's Quest with a known bank that holds none of its ores: a bank pass that has nothing to withdraw. The smelt step opens the bank, so the sweep has a bank view (Session.bankView); the walk
    // leaves the account at the Rimmington mine, where a bank pass is a detour of about 250 tiles.
    { key: 'extra:chain-smelt-doric-known-bank', script: 'scripts/chain.ts', preset: 'quest_doric', timeoutMs: 600_000,
      scriptArgs: ['scripts/aio-skiller.ts BAR_TYPE=bronze MAX_MAKE=2 ORE_RESERVE=0 CAP=1000 TARGET_COUNT=2 PRODUCT_TARGET=2 STALL_TICKS=280 -- smithing smelt 1000 bronze',
        'scripts/aio-logistics.ts walk-to 2977 3240 0', 'scripts/aio-quester.ts sweep doric'],
      presetConfig: { ...PRESETS.quest_doric!, position: { x: 2946, z: 3368, level: 0 }, inventory: [{ id: 1265, count: 1 }, { id: 995, count: 500 }],
        bank: [{ id: 436, count: 2 }, { id: 438, count: 2 }] },
      pass: s => /^RESULT ok chain rounds=1 ok=3 failed=0$/m.test(s) },
    { key: 'extra:chain-squire-smelt-bars', script: 'scripts/chain.ts', preset: 'quest_squire', timeoutMs: 600_000,
      scriptArgs: ['scripts/aio-skiller.ts BAR_TYPE=iron MAX_MAKE=2 ORE_RESERVE=0 CAP=1000 TARGET_COUNT=2 PRODUCT_TARGET=2 STALL_TICKS=280 -- smithing smelt 1000 iron',
        'scripts/aio-quester.ts DEMAND_ID=goal:quest_board:squire BATCH_UNITS=1 -- sweep squire'],
      presetConfig: { ...PRESETS.quest_squire!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], bank: [...(PRESETS.quest_squire!.inventory ?? []).filter(i => i.id !== 2351), { id: 440, count: 16 }] },
      pass: s => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /^ {2}\| RESULT ok mode=iron .*"made":2,"banked":2/m.test(s)
        && /^ {2}\| QUEST_SWEEP_WITHDRAW \{"id":2351,"count":2,/m.test(s) && /^ {2}\| QUEST_SWEEP_BANK_DONE /m.test(s) && /^ {2}\| MILESTONE 100 /m.test(s) && !/missing 2351/.test(s) },
    // Ernest the Chicken from a started journal (resume.ts hauntedJournalStage), %haunted is varp 32. -1-poisoned: the
    // fountain poisoned (varp 34), so the search gives the gauge with no pour. -2-gauge-banked: the gauge banked, so no
    // fountain. -2-oil-tube: the oil can and the tube in the pack, so the spade is spent and no basement. Before the
    // reader, the sweep refused any started Ernest the Chicken.
    ...([
        ['1-poisoned', 1, 1, { 34: 1 }, [], []],
        ['2-gauge-banked', 2, 2, {}, [], [271]],
        ['2-oil-tube', 2, 22, {}, [277, 276], []],
    ] as const).map(([name, stage, from, varps, pack, bank]) => ({ key: `extra:sweep-haunted-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_haunted', timeoutMs: 900_000, scriptArgs: ['sweep', 'haunted', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_haunted!, varps: { ...PRESETS.quest_haunted!.varps, ...varps, 32: stage },
        inventory: [...PRESETS.quest_haunted!.inventory!, ...(pack as readonly number[]).map(id => ({ id, count: 1 }))],
        bank: (bank as readonly number[]).map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${from},`, 'm').test(s) } as BenchCase)),
    // Observatory Quest from a started journal (resume.ts itgronigenJournalStage), %itgronigen is varp 112. At 2 with
    // the bar and the glass; at 4 with the keep key in the bank (no chest: from the ladder to the keep gate); at 5 with
    // the glass and the mould in the bank (no cavern trip before the lens). Before the reader, the sweep refused any
    // started Observatory Quest.
    ...([
        ['2', 2, [2349, 1775], []],
        ['4-key', 4, [], [601]],
        ['5', 5, [], [1775, 602]],
    ] as const).map(([name, stage, items, bank]) => ({ key: `extra:sweep-itgronigen-resume-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_itgronigen',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'itgronigen', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_itgronigen!, varps: { ...PRESETS.quest_itgronigen!.varps, 112: stage },
        inventory: (PRESETS.quest_itgronigen!.inventory ?? []).filter(i => ![960, 2349, 1775].includes(i.id) || (items as readonly number[]).includes(i.id)),
        bank: bank.map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s) } as BenchCase)),
    // The passing stops of quest/passing-stops.ts, at the skills and the bank of live MoreHaggis plan-31. 'stops' makes the
    // Observatory's molten glass on Entrana and takes 4 planks by the Barbarian Outpost; the tick difference of the two
    // cases is what the stops cost Holy Grail.
    ...(['plain', 'stops'] as const).map((mode) => ({ key: `extra:sweep-grail-passing-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_grail', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'grail', ...STRICT_SWEEP_CASE_ENV, ...(mode === 'stops' ? ['QUEST_PASSING_STOPS=1'] : [])],
      presetConfig: { ...PRESETS.quest_grail!, position: { x: 2763, z: 3516, level: 0 }, inventory: [], coins: 500, skills: LIVE_GRAIL_SKILLS, varps: { ...PRESETS.quest_grail!.varps, 176: 0, 131: 0, 188: 0 },
        bank: [{ id: 35, count: 1 }, { id: 1329, count: 1 }, { id: 995, count: 20_000 }, { id: 563, count: 11 }, { id: 556, count: 67 }, { id: 555, count: 8 }, { id: 557, count: 4 }, { id: 329, count: 200 }, { id: 1925, count: 10 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 9 /m.test(s) && (mode === 'stops'
        ? /^QUEST_PASSING_STOP .*"stop":"entrana-glass","item":1775,"took":1/m.test(s) && /^QUEST_PASSING_STOP .*"stop":"entrana-vial","item":229,"took":2/m.test(s) && /^QUEST_PASSING_STOP .*"stop":"outpost-planks","item":960,"took":[34]/m.test(s)
        : !/^QUEST_PASSING_STOP /m.test(s)) } as BenchCase)),
    // What the stops save. The Dragon Slayer sweep from the Dwarven Mine exit, where the steel nails step of its row ends,
    // with the bank of live MoreHaggis plan-32 and the 4 outpost planks in it or none: 'plain' walks to the outpost and
    // back for 3. Both take 2 planks on Crandor. The lobster pot is in the bank: live accounts buy it at Gerrant, but
    // this account has no record of his shelf and would take the pot spawn by the Fishing Guild.
    ...(['plain', 'planks'] as const).map((mode) => ({ key: `extra:sweep-dragon-passing-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_dragon', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'dragon', ...STRICT_SWEEP_CASE_ENV, 'QUEST_PASSING_STOPS=1'],
      presetConfig: { ...PRESETS.quest_dragon!, position: { x: 2951, z: 3451, level: 0 }, inventory: [], coins: 0,
        bank: [...(PRESETS.quest_dragon!.inventory ?? []).filter((i) => ![379, 960, 1907, 1791, 950].includes(i.id)), { id: 995, count: 20_000 }, { id: 1925, count: 10 }, { id: 1265, count: 1 },
          { id: 1355, count: 1 }, { id: 329, count: 193 }, { id: 333, count: 318 }, ...(mode === 'planks' ? [{ id: 960, count: 4 }] : [])] },
      pass: (s: string) => ok(s) && /^MILESTONE 16 /m.test(s)
        && /^QUEST_PASSING_STOP .*"stop":"crandor-planks","item":960,"took":2/m.test(s)
        && /^QUEST_SWEEP_GATHER .*"item":960,/m.test(s) === (mode === 'plain') } as BenchCase)),
    // The qp-early-xp row from East Ardougne with the Observatory's planks and glass in the bank or none of them.
    ...(['gather', 'banked'] as const).map((mode) => ({ key: `extra:qp-early-xp-row-observatory-${mode}`, script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_murder', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-early-xp'],
      presetConfig: { ...PRESETS.quest_murder!, position: { x: 2659, z: 3289, level: 0 }, inventory: [], equipment: [], coins: 0, skills: { ...LIVE_GRAIL_SKILLS, Defence: 99 },
        bank: [{ id: 995, count: 2000 }, { id: 2349, count: 1 }, { id: 1333, count: 1 }, { id: 329, count: 180 }, { id: 1925, count: 9 }, ...(mode === 'banked' ? [{ id: 960, count: 3 }, { id: 1775, count: 1 }] : [])] },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^MILESTONE quest-sweep itgronigen staged /m.test(s)
        && /^QUEST_SWEEP_GATHER .*"item":960,/m.test(s) === (mode === 'gather') } as BenchCase)),
    // The dye chain of Goblin Diplomacy (quest/passing-stops.ts). Each pair gives what one host pays.
    // Digsite Quest and the walk to the Varrock west bank that qp-free-early starts with, with the redberry stop or not.
    ...(['plain', 'redberries'] as const).map((mode) => ({ key: `extra:dig-to-varrock-${mode}`, script: 'scripts/chain.ts', preset: 'quest_dig', timeoutMs: 900_000,
      scriptArgs: [`scripts/aio-quester.ts sweep dig${mode === 'redberries' ? ' QUEST_PASSING_STOPS=1' : ''}`, 'scripts/aio-logistics.ts bank-all 3185 3436 0'],
      presetConfig: { ...PRESETS.quest_dig!, position: { x: 3269, z: 3167, level: 0 }, inventory: [], bank: [...(PRESETS.quest_dig!.inventory ?? []), { id: 995, count: 2000 }] },
      pass: (s: string) => /ok=2 failed=0/.test(s) && /QUEST_PASSING_STOP .*"stop":"redberries","item":1951,"took":3/m.test(s) === (mode === 'redberries') } as BenchCase)),
    // Holy Grail with the stops of extra:sweep-grail-passing-stops in both arms: 'stops' owns the redberries, so it also
    // buys the woad leaves and starts Goblin Diplomacy; 'plain' has it started and owns none.
    ...(['plain', 'stops'] as const).map((mode) => ({ key: `extra:sweep-grail-dyes-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_grail', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'grail', ...STRICT_SWEEP_CASE_ENV, 'QUEST_PASSING_STOPS=1'],
      presetConfig: { ...PRESETS.quest_grail!, position: { x: 2763, z: 3516, level: 0 }, inventory: [], coins: 0, skills: LIVE_GRAIL_SKILLS, varps: { ...PRESETS.quest_grail!.varps, 176: 0, 62: mode === 'plain' ? 1 : 0 },
        bank: [{ id: 35, count: 1 }, { id: 1329, count: 1 }, { id: 995, count: 20_000 }, { id: 563, count: 11 }, { id: 556, count: 67 }, { id: 555, count: 8 }, { id: 329, count: 200 }, { id: 1925, count: 10 },
          ...(mode === 'stops' ? [{ id: 1951, count: 3 }] : [])] },
      pass: (s: string) => ok(s) && /^MILESTONE 9 /m.test(s) && /^QUEST_PASSING_STOP .*"stop":"entrana-glass","item":1775,"took":1/m.test(s)
        && /^QUEST_PASSING_STOP .*"stop":"woad","item":1793,"took":2/m.test(s) === (mode === 'stops')
        && /^QUEST_PASSING_STOP \{"stop":"bartender","ticks":\d+\}/m.test(s) === (mode === 'stops') } as BenchCase)),
    // Dragon Slayer as extra:sweep-dragon-passing-planks (whose preset has Goblin Diplomacy complete) and with
    // the live Draynor food pass in both arms: the redberries and the woad leaves in the bank or not.
    // The Draynor pass packs Camelot Teleport runes (sweep-plan.ts dragonExitRunes) and the quest casts from the lair. 'foot'
    // owns no law rune and walks out.
    ...(['plain', 'stops', 'foot'] as const).map((mode) => ({ key: `extra:sweep-dragon-dyes-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_dragon', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'dragon', ...STRICT_SWEEP_CASE_ENV, 'QUEST_PASSING_STOPS=1', 'IRONMAN_LIVE_STAGE=1'],
      presetConfig: { ...PRESETS.quest_dragon!, position: { x: 2951, z: 3451, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_dragon!.varps, 62: 1 },
        bank: [...(PRESETS.quest_dragon!.inventory ?? []).filter((i) => ![379, 960, 1907, 1791, 950, ...(mode === 'foot' ? [563] : [])].includes(i.id)), { id: 995, count: 20_000 }, { id: 1925, count: 10 }, { id: 1265, count: 1 },
          { id: 1355, count: 1 }, { id: 329, count: 193 }, { id: 333, count: 318 }, { id: 960, count: 4 },
          ...[2229, 2233, 2235, 2227].map((id) => ({ id, count: 3 })), ...(mode === 'stops' ? [{ id: 1951, count: 3 }, { id: 1793, count: 2 }] : [])] },
      pass: (s: string) => ok(s) && /^QUEST_TELEPORT \{"label":"dragon exit camelot"/m.test(s) === (mode !== 'foot') && /^DRAGON_SAIL /m.test(s) && /^MILESTONE 16 /m.test(s) && /^QUEST_PASSING_STOP .*"stop":"crandor-planks","item":960,"took":2/m.test(s)
        && /^QUEST_PASSING_STOP .*"stop":"dyes","item":1769,"took":1/m.test(s) === (mode === 'stops') } as BenchCase)),
    // What the chain saves: Goblin Diplomacy from the Observatory Quest end. 'gather' owns 2 of the 3 redberries, so it
    // buys one at Wydin with no restock wait; a live account waits twice logged out, at 2 relogs. 'banked' owns the dyes
    // and has met the bartender, 'new' owns the dyes only. All kill for the mail: compare the ticks without those of
    // QUEST_SWEEP_KILLS.
    // An '-exit' case also holds the Falador Teleport runes of the Observatory exit (sweep-plan.ts QUEST_EXIT_RUNES).
    ...(['gather', 'gather-exit', 'new', 'banked', 'banked-exit'] as const).map((mode) => ({ key: `extra:sweep-gobdip-dyes-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_gobdip', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'gobdip'],
      presetConfig: { ...PRESETS.quest_gobdip!, position: { x: 2440, z: 3160, level: 0 }, equipment: [], skills: { ...LIVE_GRAIL_SKILLS, Defence: 99 },
        inventory: mode.endsWith('-exit') ? [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }] : [],
        ...(mode.startsWith('banked') ? { varps: { ...PRESETS.quest_gobdip!.varps, 62: 1 } } : {}),
        bank: [{ id: 995, count: 2000 }, { id: 1329, count: 1 }, { id: 329, count: 180 }, { id: 563, count: 20 }, { id: 556, count: 60 }, { id: 555, count: 10 }, { id: 557, count: 10 },
          ...(mode.startsWith('gather') ? [{ id: 1951, count: 2 }] : [{ id: 1769, count: 1 }, { id: 1767, count: 1 }])] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_KILLS \{"item":288,/m.test(s) && /^QUEST_SWEEP_GATHER .*"item":1767,/m.test(s) === mode.startsWith('gather') } as BenchCase)),
    { key: 'extra:sweep-arena-resume-s3',script: 'scripts/aio-quester.ts', preset: 'quest_arena', scriptArgs: ['sweep', 'arena'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_arena!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_arena!.varps, 17: 3 },
        equipment: [...(PRESETS.quest_arena!.equipment ?? []), { id: 74, count: 1, slot: 0 }, { id: 75, count: 1, slot: 4 }],
        bank: [...(PRESETS.quest_arena!.inventory ?? []), { id: 995, count: PRESETS.quest_arena!.coins ?? 0 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^ARENA_FROM 3$/m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":3/m.test(s)
        && /^MILESTONE 4 /m.test(s) && /^MILESTONE complete /m.test(s) && !/^MILESTONE ([123]|armour again) /m.test(s) },
    // The MoreHaggis fight-arena row in melee (route chain 50231091788 seed 7 STAGE_STATE: Attack and Strength 83,
    // Hitpoints 10, Prayer 43, Defence and Magic 1; 130 coins; no food), from journal stage 3 with the Khazard armour
    // worn. Only the weapon differs: the bronze sword it owns, and the best buys within its coins (iron sword 91 coins,
    // Varrock; iron scimitar 112 coins, Al Kharid). The black scimitar lies in the south-west tower of Ardougne
    // Castle at 2572,3284,1, but its only way in is the door at 2572,3288,1, a lock of Thieving 61 (locked_door.dbrow). The tick
    // gap is the most a weapon can save before the detour.
    ...([['bronze-sword', 1277], ['iron-sword', 1279], ['iron-scimitar', 1323], ['black-scimitar', 1327]] as const).map(([name, id]): BenchCase => ({
      key: `extra:arena-melee-weapon-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_arena', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'arena', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_arena!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], coins: 0,
        skills: { Attack: 83, Strength: 83, Hitpoints: 10, Prayer: 43 }, varps: { ...PRESETS.quest_arena!.varps, 17: 3 },
        equipment: [{ id, count: 1, slot: 3 }, { id: 74, count: 1, slot: 0 }, { id: 75, count: 1, slot: 4 }],
        bank: [{ id: 995, count: 125 }, { id: 1205, count: 1 }] },
      pass: (s: string) => ok(s) && /^ARENA_FROM 3$/m.test(s) && /^MILESTONE complete /m.test(s),
    })),
    { key: 'extra:sweep-arena-resume-s6-refused', script: 'scripts/measure/quest-refusal-probe.ts', preset: 'quest_arena',
      scriptArgs: ['arena', 'journal stage 6 has no resume from the start tile'], timeoutMs: 120_000,
      presetConfig: { ...PRESETS.quest_arena!, position: { x: 2590, z: 3160, level: 0 }, varps: { ...PRESETS.quest_arena!.varps, 17: 6 } },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":6.*"kind":"refuse"/m.test(s) && !/^QUEST_SWEEP_BANK /m.test(s) },
    { key: 'extra:sweep-crest-resume-s2', script: 'scripts/aio-quester.ts', preset: 'quest_crest', scriptArgs: ['sweep', 'crest'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_crest!, position: { x: 3254, z: 3420, level: 0 }, inventory: [], varps: { ...PRESETS.quest_crest!.varps, 148: 2 }, bank: [...(PRESETS.quest_crest!.inventory ?? [])] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^CREST_FROM 2$/m.test(s) && /^MILESTONE gauntlets /m.test(s)
        && /^QUEST_SWEEP_RESUME .*"stage":2/m.test(s) && !/^MILESTONE [12] /m.test(s) },
    // The perfect ring and necklace lie in the bank, and no bar or ruby is left. The sweep takes both pieces to Avan.
    { key: 'extra:sweep-crest-banked-jewellery', script: 'scripts/aio-quester.ts', preset: 'quest_crest', scriptArgs: ['sweep', 'crest'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_crest!, position: { x: 3254, z: 3420, level: 0 }, inventory: [], varps: { ...PRESETS.quest_crest!.varps, 148: 6 },
        bank: [...(PRESETS.quest_crest!.inventory ?? []).filter(i => !crestSpent(8).includes(i.id)), { id: 773, count: 1 }, { id: 774, count: 1 }, { id: 779, count: 1 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":6/m.test(s) && !/^MILESTONE jewellery /m.test(s) && /^MILESTONE 8 /m.test(s) && /^MILESTONE gauntlets /m.test(s) },
    // Chronozon with a banked Staff of fire and no fire runes: the sweep packs the staff in place of the fire runes
    // (cast-staff.ts) and buys none, and the script wields it for the Varrock Teleports and the fire blasts.
    { key: 'extra:sweep-crest-staff-s10', script: 'scripts/aio-quester.ts', preset: 'quest_crest', scriptArgs: ['sweep', 'crest'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_crest!, position: { x: 3254, z: 3420, level: 0 }, inventory: [], varps: { ...PRESETS.quest_crest!.varps, 148: 10 },
        bank: [...(PRESETS.quest_crest!.inventory ?? []).filter(i => i.id !== 554), { id: 1387, count: 1 }, { id: 779, count: 1 }, { id: 780, count: 1 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":10/m.test(s) && /^QUEST_SWEEP_CAST_STAFF .*"staff":1387.*"runes":\[554\]/m.test(s)
        && /^QUEST_CAST_STAFF .*"staff":1387/m.test(s) && !/^QUEST_SWEEP_SHOP_PLAN /m.test(s) && !/^QUEST_TELEPORT_WALK /m.test(s)
        && /^MILESTONE blasts /m.test(s) && /^MILESTONE gauntlets /m.test(s) },
    // Demon Slayer from a started journal (resume.ts demonJournalStage), %demonstart is varp 222. -2-drain: the sewer key
    // banked, so Traiborn's key talk, Rovin and Sir Prysin. -12-banked: 10 bones given and Rovin's and the sewer key
    // banked, so Traiborn takes the bones at once. -28-key1: Traiborn's key in the pack in place of the bones (the
    // preset pack is full), so the bones are spent and Rovin and the drain follow. -29: Silverlight banked, so Delrith only. Before the reader, the sweep refused any
    // started Demon Slayer.
    ...([
        ['2-drain', 2, 2, [], [2401]],
        ['12-banked', 12, 2, [], [2400, 2401]],
        ['28-key1', 28, 6, [2399], []],
        // A death took Silverlight.
        ['29-lost', 29, 29, [], []],
        ['29', 29, 29, [], [2402]],
    ] as const).map(([name, stage, from, pack, bank]) => ({ key: `extra:sweep-demon-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_demon', timeoutMs: 900_000, scriptArgs: ['sweep', 'demon', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_demon!, varps: { ...PRESETS.quest_demon!.varps, 222: stage },
        inventory: [...PRESETS.quest_demon!.inventory!.filter(i => pack.length === 0 || i.id !== 526), ...(pack as readonly number[]).map(id => ({ id, count: 1 }))],
        bank: (bank as readonly number[]).map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${from},`, 'm').test(s) } as BenchCase)),
    // Demon Slayer that kills for its bones with a weapon from the bank: the bones, the weapon, the coins and the teleport
    // runes need 29 slots. -no-bones kills for 25 bones with Excalibur in the hand, -20-bones for the last 5 with a pack
    // too full for the runes of the way by Draynor (demonBankBoneNeeds).
    ...([['no-bones', 35, 0, 0, 6], ['20-bones', 1215, 5, 15, 14]] as const).map(([name, hand, held, banked, trout]): BenchCase => ({
      key: `extra:sweep-demon-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_demon', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'demon', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_demon!, position: { x: 3211, z: 3421, level: 0 }, equipment: [{ id: hand, count: 1, slot: 3 }],
        skills: { ...PRESETS.quest_demon!.skills, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Magic: 99 },
        inventory: [{ id: 995, count: 60 }, { id: 556, count: 3 }, ...Array.from({ length: held }, () => ({ id: 526, count: 1 })), ...Array.from({ length: trout }, () => ({ id: 333, count: 1 }))],
        bank: [{ id: 1329, count: 1 }, { id: 563, count: 40 }, { id: 554, count: 60 }, { id: 556, count: 200 }, { id: 557, count: 20 }, { id: 333, count: 13 }, { id: 995, count: 5_000 },
            ...(banked ? [{ id: 526, count: banked }] : [])] },
      pass: ok })),
    // Murder Mystery from a started journal (resume.ts murderJournalStage): varp 192 %murderquest 1, 195 the murderer,
    // 193 the poison proof, 194 the evidence bits. Anna with every proof found and the dagger and her necklace in the
    // bank (a banked copy blocks a new one); Elizabeth with only the thread bit. Before the reader, the sweep refused
    // any started Murder Mystery.
    ...([
        ['anna', 1, 3, 3, [1813, 1796]],
        ['elizabeth', 5, 0, 1, []],
    ] as const).map(([name, sus, poison, evidence, bank]) => ({ key: `extra:sweep-murder-resume-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_murder',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'murder', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_murder!, varps: { ...PRESETS.quest_murder!.varps, 192: 1, 193: poison, 194: evidence, 195: sus },
        bank: bank.map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":1,/m.test(s) } as BenchCase)),
    // Pirate's Treasure stopped between the back room of Wydin and Frank: %hunt 1 with the rum in the pack.
    { key: 'extra:sweep-hunt-resume-rum', script: 'scripts/aio-quester.ts', preset: 'quest_hunt', timeoutMs: 600_000, scriptArgs: ['sweep', 'hunt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hunt!, varps: { ...PRESETS.quest_hunt!.varps, 71: 1 }, inventory: [...PRESETS.quest_hunt!.inventory!.filter(i => i.id !== 1963), { id: 431, count: 1 }] },
      pass: (s: string) => ok(s) && /^NOTE pirate's treasure resumed at chest: rum false, key true/m.test(s) } as BenchCase,
    // A death took the chest key: Frank gives a new one and opens his menu.
    { key: 'extra:sweep-hunt-resume-key', script: 'scripts/aio-quester.ts', preset: 'quest_hunt', timeoutMs: 600_000, scriptArgs: ['sweep', 'hunt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hunt!, varps: { ...PRESETS.quest_hunt!.varps, 71: 2 }, inventory: PRESETS.quest_hunt!.inventory!.filter(i => i.id !== 1963) },
      pass: (s: string) => ok(s) && /^NOTE pirate's treasure resumed at chest: rum false, key true/m.test(s) } as BenchCase,
    // A death took the message after it was read: Frank opens his menu at once, and the dig is next.
    { key: 'extra:sweep-hunt-resume-read', script: 'scripts/aio-quester.ts', preset: 'quest_hunt', timeoutMs: 600_000, scriptArgs: ['sweep', 'hunt', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hunt!, varps: { ...PRESETS.quest_hunt!.varps, 71: 3 }, inventory: PRESETS.quest_hunt!.inventory!.filter(i => i.id !== 1963) },
      pass: (s: string) => ok(s) && /^NOTE pirate's treasure resumed at dig: rum false, key false, message false/m.test(s) } as BenchCase,
    { key: 'extra:sweep-druid-resume-s2',script: 'scripts/aio-quester.ts', preset: 'quest_druid', scriptArgs: ['sweep', 'druid'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_druid!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], varps: { ...PRESETS.quest_druid!.varps, 80: 2 }, bank: [...PRESETS.quest_druid!.inventory!.filter(i => i.id !== 379), { id: 379, count: 10 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^DRUID_FROM 2$/m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":2/m.test(s)
        && /^MILESTONE meats /m.test(s) && /^MILESTONE 4 /m.test(s) && !/^MILESTONE [12] /m.test(s) },
    // Clock Tower started (%cogquest 10 = 1, Kojo done, no cog placed) at the black cog with a bucket of water, as live
    // HaggisIron stopped at "water on cog" (2612,9639): the sweep hands over in place and the script reads the journal.
    { key: 'extra:sweep-cog-resume-cellar', script: 'scripts/aio-quester.ts', preset: 'quest_cog', scriptArgs: ['sweep', 'cog'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_cog!, position: { x: 2612, z: 9639, level: 0 }, varps: { ...PRESETS.quest_cog!.varps, 10: 1 } },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":1.*"inPlace":true/m.test(s) && /^COG_RESUME .*"placed":\[\]/m.test(s)
        && /^QUEST_USE_OBJ .*"sent":true/m.test(s) && /^MILESTONE black /m.test(s) && /^MILESTONE blue /m.test(s) && /^MILESTONE 100 /m.test(s) && !/^MILESTONE 1 /m.test(s) },
    // Black and red on their spindles (%cogquest 3, %cog_bits 35 bits 2 and 4), at the start tile: white and blue only.
    { key: 'extra:sweep-cog-resume-s3', script: 'scripts/aio-quester.ts', preset: 'quest_cog', scriptArgs: ['sweep', 'cog'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_cog!, varps: { ...PRESETS.quest_cog!.varps, 10: 3, 35: (1 << 2) | (1 << 4) } },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":3/m.test(s) && /^COG_RESUME .*"placed":\["black","red"\]/m.test(s)
        && /^MILESTONE white /m.test(s) && /^MILESTONE blue /m.test(s) && /^MILESTONE 100 /m.test(s) && !/^MILESTONE (?:1|black|red) /m.test(s) },
    // The Digsite shop kit bought on the pass of Jatix. The same start with no coins buys nothing: the cost of the stop.
    ...[60, 0].map((coins) => ({ key: coins ? 'extra:druid-direct-dig-kit' : 'extra:druid-direct-dig-kit-no-coins', script: 'scripts/aio-quester.ts', preset: 'quest_druid', scriptArgs: ['druid'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_druid!, inventory: [...(PRESETS.quest_druid!.inventory ?? []), ...(coins ? [{ id: 995, count: coins }] : [])] },
      pass: (s: string) => ok(s) && /^MILESTONE 4 /m.test(s) && /^QUEST_PASSING_SHOP .*"bought":\[229,233\]/m.test(s) === coins > 0 } as BenchCase)),
    { key: 'extra:druid-direct-s2-cauldron', script: 'scripts/aio-quester.ts', preset: 'quest_druid', scriptArgs: ['druid'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_druid!, position: { x: 2889, z: 9830, level: 0 }, varps: { ...PRESETS.quest_druid!.varps, 80: 2 } },
      pass: (s: string) => ok(s) && /^DRUID_FROM 2$/m.test(s) && /^MILESTONE meats /m.test(s) && /^MILESTONE 4 /m.test(s) && !/^MILESTONE [12] /m.test(s) },
    { key: 'extra:sweep-merlin-resume-s4', script: 'scripts/aio-quester.ts', preset: 'quest_merlin', scriptArgs: ['sweep', 'merlin'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_merlin!, position: { x: 2809, z: 3439, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_merlin!.varps, 14: 4, 15: 0b10 },
        bank: [...(PRESETS.quest_merlin!.inventory ?? []), { id: 995, count: PRESETS.quest_merlin!.coins ?? 0 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^MC_FROM 4$/m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":4/m.test(s)
        && /^MC_ALTAR_WORDS false$/m.test(s) && /^MILESTONE 5 /m.test(s) && /^MILESTONE 9 /m.test(s) && !/^MILESTONE [1-4] /m.test(s) },
    { key: 'extra:sweep-merlin-resume-s3-keep', script: 'scripts/aio-quester.ts', preset: 'quest_merlin', scriptArgs: ['sweep', 'merlin'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_merlin!, position: { x: 2768, z: 3409, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_merlin!.varps, 14: 3 },
        bank: [...(PRESETS.quest_merlin!.inventory ?? []), { id: 995, count: PRESETS.quest_merlin!.coins ?? 0 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_KEEP_LE_FAYE_EXIT .*"ok":true/m.test(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^MC_FROM 3$/m.test(s)
        && /^QUEST_SWEEP_RESUME .*"stage":3/m.test(s) && /^MILESTONE 4 /m.test(s) && /^MILESTONE 9 /m.test(s) && !/^MILESTONE [1-3] /m.test(s) },
    { key: 'extra:sweep-dragon-resume-s22', script: 'scripts/aio-quester.ts', preset: 'quest_dragon', scriptArgs: ['sweep', 'dragon'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_dragon!, position: { x: 3185, z: 3436, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_dragon!.varps, 176: 2, 184: 2, 186: 1, 187: 1 },
        bank: [...(PRESETS.quest_dragon!.inventory ?? []), { id: 995, count: PRESETS.quest_dragon!.coins ?? 0 }, { id: 1542, count: 1 }, { id: 379, count: 1 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^DS_FROM 3$/m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":22,/m.test(s)
        && /^QUEST_SWEEP_HELD .*"banked":\[1542\]/m.test(s) && /^MILESTONE 4 /m.test(s) && /^MILESTONE 16 /m.test(s)
        && /^RESULT ok\b.*\bquestMsg=true\b/m.test(s) && !/^MILESTONE [123] /m.test(s) },
    // The stand of an account that looked for piece 3 with the joined map in its bank: the way out is the magic door, the
    // map comes from the bank, and 3,000 coins buy the ship with no coins for Wormbrain.
    { key: 'extra:sweep-dragon-chest-room-map', script: 'scripts/aio-quester.ts', preset: 'quest_dragon', scriptArgs: ['sweep', 'dragon'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_dragon!, position: { x: 3056, z: 9841, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_dragon!.varps, 176: 2, 184: 3, 186: 1, 187: 1 },
        bank: [...(PRESETS.quest_dragon!.inventory ?? []).filter((i) => ![1907, 1791, 301, 950].includes(i.id)), { id: 995, count: 3_000 }, { id: 1542, count: 1 }, { id: 1538, count: 1 }, { id: 379, count: 1 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_HELD .*"banked":\[1542,1538\]/m.test(s) && /^DS_FROM 2$/m.test(s) && /^MILESTONE 11 /m.test(s)
        && /^MILESTONE 16 /m.test(s) && !/^MILESTONE [3-9] /m.test(s) },
    // The Ironman `next` order reaches Dragon Slayer with the fish rows' cooked fish banked and no stall cakes
    // (plan-stages.ts dragon-slayer skips stall-cakes then). The row's live stage repacks fish at Draynor and kills
    // Elvarg. run-module.ts attaches the loot guard that approves the rat's red key, as on a live stage. The 12 nails and
    // the mithril axe leave the row's steel-nails step no work.
    { key: 'extra:dragon-slayer-row-fish-bank', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_dragon',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'dragon-slayer'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dragon!, position: { x: 3185, z: 3436, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_dragon!.varps, 176: 2, 184: 2, 186: 1, 187: 1 },
        bank: [...(PRESETS.quest_dragon!.inventory ?? []).filter(i => i.id !== 379), { id: 995, count: 20_000 }, { id: 1542, count: 1 },
          { id: 1355, count: 1 }, { id: 329, count: 193 }, { id: 333, count: 318 }] },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^MILESTONE 16 /m.test(s) },
    // The same row from the Ardougne market, where route chain 50221659778 seed 7 left the account after holy-grail, with
    // the 3 planks, the mind bomb, the unfired bowl, the lobster pot and the silk not owned: the dragon sweep stages 3 shop
    // buys (Catherby, Burthorpe, Varrock) and 6 gathers (planks north of Ardougne, clay, bucket, water, soft clay, bowl).
    { key: 'extra:dragon-slayer-row-stage-ardougne', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_dragon',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'dragon-slayer'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dragon!, position: { x: 2669, z: 3310, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_dragon!.varps, 176: 2, 184: 2, 186: 1, 187: 1 },
        bank: [...(PRESETS.quest_dragon!.inventory ?? []).filter(i => ![379, 960, 1907, 1791, 301, 950].includes(i.id)), { id: 995, count: 20_000 }, { id: 1542, count: 1 },
          { id: 1355, count: 1 }, { id: 329, count: 193 }, { id: 333, count: 318 }] },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^MILESTONE 16 /m.test(s) && /^QUEST_SWEEP_BANK_DONE \{[^\r\n]*"buys":\[[0-9]/m.test(s) },
    // A run that ended in the closet of the boots (the web shut, the kit in the pack) goes on in it, with no bank pass.
    { key: 'extra:sweep-ikov-closet', script: 'scripts/aio-quester.ts', preset: 'quest_ikov', scriptArgs: ['sweep', 'ikov'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_ikov!, position: { x: 2654, z: 9767, level: 0 }, varps: { ...PRESETS.quest_ikov!.varps, 26: 10 },
        equipment: [...(PRESETS.quest_ikov!.equipment ?? []), { id: 86, count: 1, slot: 2 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":10,.*"inPlace":true/m.test(s) && /^MILESTONE 100 /m.test(s) } as BenchCase,
    // A death took the pendant of Armadyl: the guardian in the temple gives another.
    { key: 'extra:sweep-ikov-lost-pendant', script: 'scripts/aio-quester.ts', preset: 'quest_ikov', scriptArgs: ['sweep', 'ikov'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_ikov!, position: { x: 2618, z: 3332, level: 0 }, inventory: [], varps: { ...PRESETS.quest_ikov!.varps, 26: 70 }, bank: PRESETS.quest_ikov!.inventory ?? [] },
      pass: s => ok(s) && /^IKOV_PENDANT_AGAIN/m.test(s) },
    ...([['resume-s10', [{ id: 36, count: 1 }, { id: 590, count: 1 }], /^QUEST_SWEEP_LIGHT .*"made":\{"33":1\},"tinderbox":"banked again"/m, /^QUEST_SWEEP_GATHER .*"item":33,/m],
      ['resume-s10-spawn', [{ id: 590, count: 1 }], /^QUEST_SWEEP_GATHER .*"item":33,"how":"spawn"/m, /^QUEST_SWEEP_LIGHT /m]] as const).map(([mode, banked, has, hasNot]) =>
      ({ key: `extra:sweep-ikov-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_ikov', scriptArgs: ['sweep', 'ikov'], timeoutMs: 600_000,
        presetConfig: { ...PRESETS.quest_ikov!, position: { x: 2618, z: 3332, level: 0 }, inventory: [], varps: { ...PRESETS.quest_ikov!.varps, 26: 10 },
          equipment: [...(PRESETS.quest_ikov!.equipment ?? []), { id: 86, count: 1, slot: 2 }], bank: [...(PRESETS.quest_ikov!.inventory ?? []).filter(i => i.id !== 33), ...banked] },
        pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^IK_FROM low$/m.test(s)
          && /^QUEST_SWEEP_RESUME .*"stage":10,"spent":\[\],"from":1,/m.test(s) && /^MILESTONE 100 /m.test(s) && !/^MILESTONE 10 /m.test(s)
          && has.test(s) && !hasNot.test(s) } as BenchCase)),
    // The previous quest leaves armour, a pouch and part of the planned food in the pack.
    { key: 'extra:ironman-hauntedmine-blast', script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', scriptArgs: ['sweep', 'hauntedmine'], timeoutMs: 60_000,
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 3254, z: 3420, level: 0 }, coins: 2001,
        equipment: [{ id: 1153, slot: 0 }, { id: 1287, slot: 3 }, { id: 1115, slot: 4 }, { id: 1191, slot: 5 }, { id: 1067, slot: 7 }].map(i => ({ ...i, count: 1 })),
        inventory: [{ id: 556, count: 200 }, { id: 2958, count: 4 }, ...[2963, 2347, 385, 385, 385, 385, 385, 385].map(id => ({ id, count: 1 }))],
        bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 556, count: 60 }, { id: 560, count: 70 }, { id: 385, count: 14 }, { id: 329, count: 20 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^MILESTONE 11 /m.test(s)
          && /^QUEST_SWEEP_WITHDRAW .*"id":385,.*"after":20,/m.test(s) && !/^QUEST_SWEEP_DEPOSIT .*"id":(385|2958),/m.test(s) },
    // Magic 99 with chaos runes and no death or blood runes owned, as IronKilt when the blood and death shelves are
    // empty (sweep.ts hauntedMineCastRunes noShelf): Fire Bolt wins the Treus fight.
    { key: 'extra:ironman-hauntedmine-bolt', script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', scriptArgs: ['sweep', 'hauntedmine'], timeoutMs: 90_000,
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 3254, z: 3420, level: 0 }, coins: 0,
        equipment: [{ id: 1153, slot: 0 }, { id: 1287, slot: 3 }, { id: 1115, slot: 4 }, { id: 1191, slot: 5 }, { id: 1067, slot: 7 }].map(i => ({ ...i, count: 1 })),
        inventory: [{ id: 556, count: 200 }, { id: 2958, count: 4 }, ...[2963, 2347, 385, 385, 385, 385, 385, 385].map(id => ({ id, count: 1 }))],
        bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 556, count: 60 }, { id: 562, count: 80 }, { id: 385, count: 14 }, { id: 329, count: 20 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_HAUNTED_CAST \{"rune":562,/m.test(s) && /^RESULT ok qp=2 /m.test(s) },
    // The runes that live NotHaggis banked in Canifis before the quest: 16 death and 37 chaos runes. -bought holds too few
    // chaos runes, so the sweep walks to the rune shops for death runes as the live runs did.
    ...([['owned', 37], ['bought', 10]] as const).map(([mode, chaos]) =>
      ({ key: `extra:ironman-hauntedmine-runes-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', scriptArgs: ['sweep', 'hauntedmine'], timeoutMs: 180_000,
        presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 3502, z: 3477, level: 0 }, coins: 8000, inventory: [{ id: 2958, count: 4 }],
          bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 2963, count: 1 }, { id: 2347, count: 1 }, { id: 556, count: 260 }, { id: 558, count: 15 }, { id: 560, count: 16 }, { id: 562, count: chaos },
            { id: 385, count: 14 }, { id: 329, count: 20 }] },
        pass: (s: string) => ok(s) && /^MILESTONE 11 /m.test(s) && /^QUEST_SWEEP_HAUNTED_CAST .*"owned":\[/m.test(s) === (mode === 'owned') } as BenchCase)),
    { key: 'extra:ironman-hauntedmine-lobsters', script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', scriptArgs: ['sweep', 'hauntedmine'], timeoutMs: 180_000,
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 3502, z: 3477, level: 0 }, coins: 8000,
        inventory: [{ id: 2958, count: 4 }, ...Array.from({ length: 4 }, () => ({ id: 379, count: 1 }))],
        bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 556, count: 400 }, { id: 565, count: 80 }, { id: 385, count: 21 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 11 /m.test(s) && /^QUEST_SWEEP_BANK_PASS .*"id":385,"count":21/m.test(s) },
    // The way out after Haunted Mine: a full bag with 33 banked laws gives one meal slot to a Law rune and the exit step
    // casts Varrock Teleport in the mine. With no law the exit step walks through Paterdomus. After Legends' Quest the last
    // law pays the way out too, and the way there from Ardougne leaves it.
    ...([['tele', 33], ['walk', 0], ['last-law', 1], ['last-law-far', 1]] as const).map(([mode, laws]) =>
      ({ key: `extra:ironman-hauntedmine-exit-${mode}`, solo: true, script: 'scripts/chain.ts', preset: 'quest_hauntedmine', timeoutMs: 180_000,
        scriptArgs: ['scripts/aio-quester.ts sweep hauntedmine', 'scripts/route/morytania-prep.ts exit'],
        presetConfig: { ...PRESETS.quest_hauntedmine!, position: mode === 'last-law-far' ? { x: 2655, z: 3283, level: 0 } : { x: 3502, z: 3477, level: 0 }, coins: 8000, inventory: [{ id: 2958, count: 4 }],
          bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 2963, count: 1 }, { id: 2347, count: 1 }, { id: 556, count: 260 }, { id: 558, count: 15 }, { id: 560, count: 16 }, { id: 562, count: 37 },
            { id: 385, count: 14 }, { id: 329, count: 20 }, { id: 554, count: 5 }, ...(laws ? [{ id: 563, count: laws }] : [])],
          ...(mode.startsWith('last-law') ? { varps: { ...PRESETS.quest_hauntedmine!.varps, 139: 75 } } : {}) },
        output: /RESULT ok morytania-exit \{[^}]*"ticks":(\d+)/,
        pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /^ {2}\| MILESTONE 11 /m.test(s)
          && s.includes(`RESULT ok morytania-exit {"exited":true,"tele":${mode !== 'walk'}`)
          && /^ {2}\| QUEST_SWEEP_HAUNTED_EXIT_TELE .*"cutMeal":/m.test(s) === (mode !== 'walk') } as BenchCase)),
    // Haunted Mine from a started journal (resume.ts hauntedmineJournalStage), %hauntedmine is varp 382 and its bits
    // varp 383 (10 heard about the key, 22 the lift powered once). At 5 with nothing: no pickpocket and no valve, the
    // cart puzzle for a fungus. At 6 with a fungus kept: no cart puzzle. At 9 with no reward key: the cart puzzle, then the boss key gives
    // another. At 10 with the reward key banked. Before the reader, the sweep refused any started Haunted Mine.
    ...([['5-lift', 5, [], []], ['6-fungus', 6, [4075], []], ['9-key', 9, [], []], ['10-door', 10, [], [4077]]] as const).map(([mode, stage, pack, banked]) => ({
      key: `extra:sweep-hauntedmine-resume-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', scriptArgs: ['sweep', 'hauntedmine'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_hauntedmine!, varps: { ...PRESETS.quest_hauntedmine!.varps, 382: stage, 383: (1 << 10) | (1 << 22) },
        inventory: [...(PRESETS.quest_hauntedmine!.inventory ?? []), ...pack.map(id => ({ id, count: 1 }))], bank: banked.map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s) && /^MILESTONE 11 /m.test(s)
        && !/^MILESTONE key /m.test(s) && (stage !== 6) === /^MILESTONE cart sent /m.test(s) && (stage >= 9) === !/^MILESTONE 9 /m.test(s) } as BenchCase)),
    // Live HaggisBTW outside the boss door after the lost fight: a walk out of the mine for food, back in and the fight.
    // extra:sweep-hauntedmine-resume-8-room: a stop of the fight inside the boss room, which has no way to the west stairs.
    // extra:sweep-hauntedmine-resume-8-dark: a stop on the dark level, where the dark stairs lead without a fungus.
    ...([['8-boss', 2808, 4453], ['8-room', 2788, 4454], ['8-dark', 2730, 4563]] as const).map(([mode, x, z]): BenchCase => ({
      key: `extra:sweep-hauntedmine-resume-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'hauntedmine', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x, z, level: 0 }, coins: 0,
        varps: { ...PRESETS.quest_hauntedmine!.varps, 382: 8, 383: (1 << 10) | (1 << 22) }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        inventory: [{ id: 1755, count: 1 }, { id: 562, count: 57 }, { id: 4078, count: 1 }, { id: 995, count: 3507 }, { id: 556, count: 171 }, { id: 2958, count: 4 }, { id: 329, count: 1 }, { id: 4075, count: 1 }],
        bank: [{ id: 329, count: 91 }, { id: 333, count: 129 }, { id: 554, count: 76 }, { id: 555, count: 39 }, { id: 556, count: 15 }, { id: 557, count: 82 }, { id: 563, count: 18 }, { id: 995, count: 1092 }, { id: 560, count: 13 }, { id: 558, count: 15 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":7,/m.test(s) && /^MILESTONE 11 /m.test(s) })),
    // extra:sweep-hauntedmine-resume-8-here: live Haggisnt logged out in the fight with its whole kit. It goes on there.
    ...([7, 8] as const).map((stage): BenchCase => ({
      key: `extra:sweep-hauntedmine-resume-${stage}-here`, script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'hauntedmine', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 2782, z: 4456, level: 0 }, coins: 0, bank: [],
        varps: { ...PRESETS.quest_hauntedmine!.varps, 382: stage, 383: (1 << 10) | (1 << 22) }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        inventory: [{ id: 1755, count: 1 }, { id: 560, count: 18 }, { id: 562, count: 36 }, { id: 4078, count: 1 }, { id: 556, count: 183 }, { id: 2958, count: 1 }, { id: 995, count: 264 }, { id: 563, count: 1 }, { id: 4075, count: 1 }, ...Array(18).fill(385).map(id => ({ id, count: 1 }))] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"inPlace":true/m.test(s) && /^HM_IN_PLACE /m.test(s) && !/^MILESTONE cart sent /m.test(s) && /^MILESTONE 11 /m.test(s) })),
    // extra:sweep-hauntedmine-resume-9-room, -9-flooded, -10-crystals: a stop after the fight goes on in its room.
    // extra:sweep-hauntedmine-resume-9-poor: from outside the mine it needs no coins, runes or food for the won fight.
    ...([['9-room', 9, 2782, 4456], ['9-flooded', 9, 2743, 4436], ['10-crystals', 10, 2772, 4449], ['9-poor', 9, 3446, 3236]] as const).map(([mode, stage, x, z]): BenchCase => ({
      key: `extra:sweep-hauntedmine-resume-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'hauntedmine', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x, z, level: 0 }, coins: 0, bank: [],
        varps: { ...PRESETS.quest_hauntedmine!.varps, 382: stage, 383: (1 << 10) | (1 << 22) }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        inventory: [{ id: 1755, count: 1 }, { id: 4075, count: 1 }, { id: 4077, count: 1 }, { id: 556, count: 12 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 11 /m.test(s) && !/^MILESTONE 9 /m.test(s) && !/^QUEST_SWEEP_(HAUNTED_CAST|FIGHT_MEALS|FOOD_SHORT|GATHER_WALK) /m.test(s)
        && (mode === '9-poor') === !/^HM_IN_PLACE /m.test(s) })),
    // Live IronKilt plan-70: Magic 99, 55,099 coins, no blood, death or chaos runes, and the Magic Guild shelf with 0
    // blood, 0 death and 1000 chaos. shop-drain.ts buys out the guild's blood and death shelves first. The sweep plans
    // blood and, at the empty shelf, buys chaos for Fire Bolt there (buyFromShops castSwapAt) in place of a logged-out
    // wait for blood (`bought 0 of 40 Blood rune from 1 sellers wait_offline=1500`).
    { key: 'extra:ironman-hauntedmine-empty-blood-shelf', script: 'scripts/chain.ts', preset: 'quest_hauntedmine', timeoutMs: 600_000,
      scriptArgs: ['scripts/measure/shop-drain.ts 461 2595 3087 1 565,560', 'scripts/aio-quester.ts sweep hauntedmine'],
      presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 2613, z: 3093, level: 0 }, coins: 450_000,
        equipment: [{ id: 1153, slot: 0 }, { id: 1287, slot: 3 }, { id: 1115, slot: 4 }, { id: 1191, slot: 5 }, { id: 1067, slot: 7 }].map(i => ({ ...i, count: 1 })),
        inventory: [{ id: 556, count: 200 }, { id: 2958, count: 4 }, ...[2963, 2347, 385, 385, 385, 385, 385, 385].map(id => ({ id, count: 1 }))],
        bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 556, count: 60 }, { id: 385, count: 14 }, { id: 329, count: 20 }, { id: 995, count: 55_099 }] },
      // The chain prints each step's lines after "  | "; the output is the sweep step's logged-in ticks.
      output: /LEDGER ticks=(\d+)[^\r\n]*\r?\n[^\r\n]*RESULT (?:ok qp=|fail quest-sweep)/,
      pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /^ {2}\| QUEST_SWEEP_CAST_SWAP \{"from":565,"to":562,/m.test(s)
        && /^ {2}\| RESULT ok qp=2 [^\r\n]*\bdied=false\b/m.test(s) },
    // Live IronKilt plan-70 at Aubury: the account had read 0 chaos, 0 death and 0 mind at Aubury and Betty, and 0 blood
    // and 0 death at the Magic Guild, which held 1000 chaos. shop-drain.ts --seen empties those shelves and opens each
    // one more time, so the practice shop-seen record shows them empty, and ends at Aubury. The sweep plans chaos; the
    // sellers seen short (shelfShortSinceSeen) go after the guild, in the plan and in the buy order. The mind-stocked
    // variant keeps Aubury's and Betty's mind runes: Aubury serves the Fire Strike swap (seenShortForBuy) where the bot stands.
    ...([['', '560,562,558'], ['-mind-stocked', '560,562']] as const).map(([variant, runes]) =>
      ({ key: `extra:ironman-hauntedmine-seen-short-sellers${variant}`, script: 'scripts/chain.ts', preset: 'quest_hauntedmine', timeoutMs: 600_000,
        scriptArgs: [`scripts/measure/shop-drain.ts --seen 461 2595 3087 1 565,560 583 3012 3259 0 ${runes} 553 3253 3402 0 ${runes}`, 'scripts/aio-quester.ts sweep hauntedmine'],
        presetConfig: { ...PRESETS.quest_hauntedmine!, position: { x: 2613, z: 3093, level: 0 }, coins: 1_500_000,
          equipment: [{ id: 1153, slot: 0 }, { id: 1287, slot: 3 }, { id: 1115, slot: 4 }, { id: 1191, slot: 5 }, { id: 1067, slot: 7 }].map(i => ({ ...i, count: 1 })),
          inventory: [{ id: 556, count: 200 }, { id: 2958, count: 4 }, ...[2963, 2347, 385, 385, 385, 385, 385, 385].map(id => ({ id, count: 1 }))],
          bank: [{ id: 1755, count: 1 }, { id: 1387, count: 1 }, { id: 556, count: 60 }, { id: 385, count: 14 }, { id: 329, count: 20 }, { id: 995, count: 55_099 }] },
        output: /LEDGER ticks=(\d+)[^\r\n]*\r?\n[^\r\n]*RESULT (?:ok qp=|fail quest-sweep)/,
        pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /^ {2}\| QUEST_SWEEP_HAUNTED_CAST \{"rune":562,/m.test(s)
          && /^ {2}\| RESULT ok qp=2 [^\r\n]*\bdied=false\b/m.test(s) } as BenchCase)),
    // The Treus pack that morytania-prep treusSharkShortfall leaves an account with 167 salmon and no sharks: 21 salmon in
    // place of the 21 sharks (mealPlan fill), from the cart-end ladder through the boss fight.
    { key: 'extra:hauntedmine-treus-salmon-pack', script: 'scripts/aio-quester.ts', preset: 'quest_hauntedmine_lift', scriptArgs: ['hauntedmine', 'HM_FROM=lift'], timeoutMs: 180_000,
      presetConfig: { ...PRESETS.quest_hauntedmine_lift!,
        inventory: [...PRESETS.quest_hauntedmine_lift!.inventory!.filter(i => i.id !== 385), ...Array(21).fill(329).map(id => ({ id, count: 1 }))] },
      pass: (s: string) => ok(s) && /^MILESTONE 8 /m.test(s) && /^MILESTONE 9 /m.test(s) && /\bdied=false\b/.test(s) },
    // No teleport runes: collect both whistles, descend the spiral and the north-facing manor stairs, finish both voyages and return the Grail.
    { key: 'extra:ironman-grail-manor', script: 'scripts/aio-quester.ts', preset: 'quest_grail_s4', scriptArgs: ['grail', 'HG_FROM=4'], timeoutMs: 60_000,
      presetConfig: { ...PRESETS.quest_grail_s4!, coins: 120, inventory: PRESETS.quest_grail_s4!.inventory!.filter(i => ![563, 556, 555].includes(i.id)) },
      pass: (s: string) => ok(s) && /^HG_FROM 4$/m.test(s) && /^MILESTONE 5 /m.test(s) && /^MILESTONE 6 /m.test(s) && /^MILESTONE 9 /m.test(s) && /questMsg=true/.test(s) && !/QUEST_RETRY .*manor stairs down/.test(s) },
    ...([['resume-s4', true], ['resume-s4-lost', false]] as const).map(([mode, banked]) =>
      ({ key: `extra:sweep-grail-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_grail', scriptArgs: ['sweep', 'grail'], timeoutMs: 600_000,
        presetConfig: { ...PRESETS.quest_grail!, position: { x: 2727, z: 3493, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_grail!.varps, 5: 4 },
          bank: [...(PRESETS.quest_grail!.inventory ?? []).filter(i => banked || i.id !== 35), { id: 995, count: (PRESETS.quest_grail!.coins ?? 0) + 500 }] },
        pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^HG_FROM 3$/m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":4/m.test(s)
          && /^MILESTONE 4 /m.test(s) && /^MILESTONE 9 /m.test(s) && !/^MILESTONE ([123]|whistles again) /m.test(s)
          && /^MILESTONE excalibur again /m.test(s) !== banked } as BenchCase)),
    // Nature Spirit stopped past the mirror (%druidspirit 307), which the script could not go on from: it always ran the
    // bowl, the mirror and the journal. 35: the bloom spell held, the blessing next. 55: the fungus and the used spell
    // held, the stones next (the journal reads 50). 95: the blessed sickle held, two ghasts left. The script fills the
    // pouch with three pears, 9 charges (quest_druidspirit.rs2:302-305), and the first ghast took one.
    ...([
      [35, 35, [2961, 2968], (s: string) => /^MILESTONE 40 [\s\S]*^MILESTONE 60 /m.test(s) && !/^MILESTONE (camp|20|25|35) /m.test(s)],
      [55, 50, [2961, 2970, 2969], (s: string) => /^MILESTONE 55 [\s\S]*^MILESTONE 60 /m.test(s) && !/^MILESTONE (camp|40|50) /m.test(s)],
      [95, 95, [2963, [2958, 8]], (s: string) => /^MILESTONE 105 /m.test(s) && !/^MILESTONE (camp|60|75|85|90) /m.test(s)],
    ] as const).map(([stage, read, add, steps]) => ({
      key: `extra:sweep-druidspirit-resume-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_druidspirit', scriptArgs: ['sweep', 'druidspirit'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_druidspirit!, varps: { ...PRESETS.quest_druidspirit!.varps, 302: 61, 307: stage },
        inventory: [...(PRESETS.quest_druidspirit!.inventory ?? []).filter(i => i.id !== 2961),
          ...add.map(a => typeof a === 'number' ? { id: a, count: 1 } : { id: a[0], count: a[1] })] },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME \\{"quest":"druidspirit","stage":${read},`, 'm').test(s)
        && new RegExp(`^NS_FROM ${read}$`, 'm').test(s) && steps(s) } as BenchCase)),
    // A death took the blessed sickle and the druid pouch: a silver sickle waits in the bank, and the grotto blesses it and
    // holds an empty pouch. 75: before the bloom. 95: two ghasts left.
    ...([75, 95] as const).map(stage => ({
      key: `extra:sweep-druidspirit-lost-kit-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_druidspirit', scriptArgs: ['sweep', 'druidspirit'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_druidspirit!, varps: { ...PRESETS.quest_druidspirit!.varps, 302: 61, 307: stage },
        inventory: (PRESETS.quest_druidspirit!.inventory ?? []).filter(i => i.id !== 2961),
        bank: [...(PRESETS.quest_druidspirit!.bank ?? []), { id: 2961, count: 1 }] },
      pass: (s: string) => ok(s) && /^NATURE_GROTTO \{"bless":true,"pouch":true,"blessed":true,"empty":true,/m.test(s) && /^MILESTONE 105 /m.test(s) } as BenchCase)),
    // Holy Grail from its start with no Excalibur in the pack or the bank: the Lady of the Lake gives it back for 500 coins.
    { key: 'extra:sweep-grail-no-excalibur', script: 'scripts/aio-quester.ts', preset: 'quest_grail', scriptArgs: ['sweep', 'grail'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_grail!, inventory: [], coins: 0,
        bank: [...(PRESETS.quest_grail!.inventory ?? []).filter(i => i.id !== 35), { id: 995, count: 5_000 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_NPC \{"item":35,"npc":"The Lady of the Lake","held":1,/m.test(s) && /^MILESTONE 9 /m.test(s) },
    // A death took the ghostspeak amulet: Father Urhney gives another one (gather/sources.ts NPC_SOURCES), from a Catherby bank
    // with the goods of the quest. `fresh` starts the quest, and `resume` goes on from the first talk with Filliman (10).
    ...([['fresh', {}], ['resume', { 307: 10 }]] as const).map(([tag, varps]) => ({
      key: `extra:sweep-druidspirit-no-amulet-${tag}`, script: 'scripts/aio-quester.ts', preset: 'quest_druidspirit', scriptArgs: ['sweep', 'druidspirit'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_druidspirit!, position: { x: 2809, z: 3441, level: 0 }, varps: { ...PRESETS.quest_druidspirit!.varps, ...varps },
        equipment: (PRESETS.quest_druidspirit!.equipment ?? []).filter(i => i.id !== 552), inventory: [],
        bank: [...(PRESETS.quest_druidspirit!.inventory ?? []), { id: 995, count: 5_000 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_NPC \{"item":552,"npc":"Father Urhney","held":1,/m.test(s) && /^MILESTONE 105 /m.test(s) } as BenchCase)),
    // The last two ghasts with a shortbow and 3 arrows: the bow comes off when the quiver is empty.
    { key: 'extra:sweep-druidspirit-empty-bow', script: 'scripts/aio-quester.ts', preset: 'quest_druidspirit', scriptArgs: ['sweep', 'druidspirit'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_druidspirit!, varps: { ...PRESETS.quest_druidspirit!.varps, 302: 61, 307: 95 },
        equipment: [...(PRESETS.quest_druidspirit!.equipment ?? []).filter(i => i.slot !== 3 && i.slot !== 5), { id: 841, count: 1, slot: 3 }, { id: 884, count: 3, slot: 13 }],
        inventory: [...(PRESETS.quest_druidspirit!.inventory ?? []).filter(i => i.id !== 2961), { id: 2963, count: 1 }, { id: 2958, count: 8 }] },
      pass: s => ok(s) && /^QUEST_EMPTY_BOW \{"bow":841,"arrows":null,"ok":true,/m.test(s) && /^MILESTONE 105 /m.test(s) },
    { key: 'extra:sweep-ball-resume-s1', script: 'scripts/aio-quester.ts', preset: 'quest_ball', scriptArgs: ['sweep', 'ball'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_ball!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], equipment: (PRESETS.quest_ball!.equipment ?? []).filter(i => i.id !== 1059),
        varps: { ...PRESETS.quest_ball!.varps, 226: 1 }, bank: [...(PRESETS.quest_ball!.inventory ?? []), { id: 1059, count: 1 }, { id: 2409, count: 1 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^BALL_FROM 1$/m.test(s) && /^MILESTONE 7 /m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":1[,}]/m.test(s) && !/^MILESTONE 1 /m.test(s) },
    { key: 'extra:sweep-ball-resume-s2', script: 'scripts/aio-quester.ts', preset: 'quest_ball', scriptArgs: ['sweep', 'ball'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_ball!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], varps: { ...PRESETS.quest_ball!.varps, 226: 2 },
        bank: [...(PRESETS.quest_ball!.inventory ?? []), { id: 2409, count: 1 }, { id: 2410, count: 1 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^BALL_FROM 1$/m.test(s) && /^MILESTONE 7 /m.test(s)
        && /^QUEST_SWEEP_RESUME .*"stage":1[,}]/m.test(s) && /^QUEST_SWEEP_HELD .*"banked":\[2410\]/m.test(s) && !/^MILESTONE [12] /m.test(s) },
    // Eadgar's Ruse from the Ardougne South Bank with no ranarr owned: the sweep kills Chaos druids for the herb. The
    // staged ticks of `MILESTONE quest-sweep eadgar staged` measure the gathers.
    { key: 'extra:sweep-eadgar-no-ranarr', script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2655, z: 3286, level: 0 }, inventory: [], coins: 0,
        bank: [...(PRESETS.quest_eadgar!.inventory ?? []).filter(i => i.id !== 99), { id: 227, count: 1 }, { id: 1329, count: 1 },
          { id: 995, count: 15_000 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_KILLS .*"item":207/m.test(s) && /^MILESTONE quest-sweep eadgar staged /m.test(s) },
    // The same with Thieving 45, which leaves the druid tower shut: the herb comes from the men and women of Seers' Village.
    // The strict sweep of the live runs, on a retry: the pack still holds the vial of water, and the sweep must use it.
    { key: 'extra:sweep-eadgar-ranarr-men', script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2757, z: 3478, level: 0 }, inventory: [{ id: 227, count: 1 }], coins: 0,
        skills: { ...PRESETS.quest_eadgar!.skills, Thieving: 45 },
        bank: [...(PRESETS.quest_eadgar!.inventory ?? []).filter(i => i.id !== 99), { id: 1329, count: 1 },
          { id: 995, count: 15_000 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_KILLS .*"item":207,"at":\{"x":2(?:69|70|71)/m.test(s) && !/^QUEST_SWEEP_GATHER .*"item":227/m.test(s) && /^MILESTONE quest-sweep eadgar staged /m.test(s) },
    // Eadgar's Ruse behind Troll Stronghold: 57 of 99 Hitpoints and eleven salmon in the pack. The kit fills the pack, so the
    // account eats on its way to the bank, or with banked meals at the bank (packages/workers/src/quest/entry-check.ts).
    ...(['', '-banked'] as const).map((kind): BenchCase => ({ key: `extra:sweep-eadgar-hurt${kind}`, script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2757, z: 3478, level: 0 }, coins: 0, current: { Hitpoints: 57 },
        inventory: kind ? [] : Array.from({ length: 11 }, () => ({ id: 329, count: 1 })),
        bank: [...(PRESETS.quest_eadgar!.inventory ?? []).filter(i => i.id !== 99), { id: 227, count: 1 }, { id: 1329, count: 1 },
          { id: 995, count: 15_000 }, ...(kind ? [{ id: 329, count: 11 }] : [])] },
      pass: (s: string) => ok(s) && (kind ? /^QUEST_SWEEP_EAT_FIRST .*"eatTo":90,"take":\[\{"id":329/m : /^QUEST_SWEEP_(?:EAT_FIRST .*"eatTo":90\}|FEED .*"take":\[\{"id":329)/m).test(s) && !/flee_guard flee/.test(s) })),
    // A death at 10 took the slave clothes, and one at 14 or 15 the dart tip or the dart with the plans and the key.
    ...([[10, []], [14, [1844, 1845, 1846]], [15, [1844, 1845, 1846]]] as const).map(([stage, pack]): BenchCase => ({ key: `extra:sweep-desertrescue-lost-${stage}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_desertrescue', scriptArgs: ['sweep', 'desertrescue'], timeoutMs: 1_200_000,
      presetConfig: { ...PRESETS.quest_desertrescue!, position: { x: 3304, z: 3122, level: 0 }, varps: { ...PRESETS.quest_desertrescue!.varps, 197: stage },
        inventory: [], equipment: [{ id: 1333, count: 1, slot: 3 }], bank: [...(PRESETS.quest_desertrescue!.inventory ?? []), ...[1833, 1835, 1837, 1839, ...pack].map(id => ({ id, count: 1 })), { id: 995, count: 2000 }] },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${stage}[,}]`, 'm').test(s) && (stage < 14 || /^TRAP_AGAIN /m.test(s)) })),
    // The refill of feathers took the coins of the pack, and the way back south takes a pass. `pass`: the dart is made and
    // the chest holds coins. `feathers`: the tip has none and the pack holds 100 coins, which feathers alone would take.
    ...([['pass', 15, 1849, 0], ['feathers', 14, 1853, 100]] as const).map(([kind, stage, made, coins]): BenchCase => ({
      key: `extra:sweep-desertrescue-coins-${kind}`, script: 'scripts/aio-quester.ts', preset: 'quest_desertrescue', solo: true, bankSeen: true,
      scriptArgs: ['sweep', 'desertrescue', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 1_200_000,
      presetConfig: { ...PRESETS.quest_desertrescue!, position: { x: 3304, z: 3120, level: 0 }, varps: { ...PRESETS.quest_desertrescue!.varps, 197: stage }, coins: 0,
        skills: { ...PRESETS.quest_desertrescue!.skills, Fletching: 13 }, equipment: [1844, 1845, 1846].map((id, i) => ({ id, count: 1, slot: [4, 7, 10][i]! })),
        inventory: [...[1839, 1850, made, 1823, 1823].map(id => ({ id, count: 1 })), { id: 385, count: 6 }, ...(coins ? [{ id: 995, count: coins }] : [])],
        bank: [{ id: 1333, count: 1 }, { id: 995, count: 9955 }] },
      pass: (s: string) => ok(s) && /^TRAP_BANK .*"coins":[1-9]/m.test(s)
        && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${stage}[,}]`, 'm').test(s) })),
    // A death took the sled at 22 or 25, or the sled and the flower at 30: Dunstan makes another one of banked materials.
    ...([22, 25, 30] as const).map((stage): BenchCase => ({ key: `extra:sweep-trolllove-lost-sled-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_trolllove', scriptArgs: ['sweep', 'trolllove'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_trolllove!, position: { x: 2946, z: 3368, level: 0 }, coins: 0, varps: { ...PRESETS.quest_trolllove!.varps, 385: stage },
        inventory: [], bank: [...(PRESETS.quest_trolllove!.inventory ?? []), { id: 995, count: 1000 }] },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${stage}[,}]`, 'm').test(s) && /^TROLLLOVE_AGAIN \{"sled":true/m.test(s) && /^MILESTONE 30 /m.test(s) })),
    // Arrg with no meal at 65 of 99 (hosted run 52664401271, seed 8).
    // A stop beside the Troll General before the prison key: the way out of the stronghold needs that key.
    { key: 'extra:sweep-troll-general-again', script: 'scripts/aio-quester.ts', preset: 'quest_troll_inside', scriptArgs: ['sweep', 'troll', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_troll_inside!, position: { x: 2829, z: 10086, level: 2 } }, pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"inPlace":true/m.test(s) } as BenchCase,
    // -tele and -foot: 3 prayer points, too few for the general. With the runes of a Falador Teleport the account casts on the
    // mountain, else it walks back through the troll pass and the arena. A bank and an altar come before the second climb.
    // -hurt and -weak: 40 of 99 hitpoints and no food, with prayer. With the runes the account fetches sharks before the fight.
    // Without them it fights on the spot and walks past the throwers below under Protect from Missiles.
    ...([['tele', [[563, 3], [556, 8], [555, 3]]], ['foot', []], ['hurt', [[563, 3], [556, 8], [555, 3]]], ['weak', []]] as [string, [number, number][]][]).map(([name, runes]): BenchCase => ({ key: `extra:sweep-troll-general-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_troll_inside', scriptArgs: ['sweep', 'troll', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_troll_inside!, position: { x: 2829, z: 10086, level: 2 }, current: name === 'hurt' || name === 'weak' ? { Hitpoints: 40 } : { Hitpoints: 74, Prayer: 3 }, inventory: [...(PRESETS.quest_troll_inside!.inventory ?? []).slice(0, 20).filter((i) => (name !== 'hurt' && name !== 'weak') || i.id !== 385), ...runes.map(([id, count]) => ({ id, count }))],
        bank: [{ id: 385, count: 20 }, { id: 995, count: 1_000 }] }, pass: (s: string) => ok(s) && (name === 'hurt' ? /^QUEST_SWEEP_WITHDRAW \{"id":385/m : name === 'weak' ? /^QUEST_SWEEP_RESUME .*"inPlace":true/m : /^(QUEST_SWEEP_PRAY|WALK_PASSING_ALTAR) /m).test(s) && !/\bDEATH /.test(s) } as BenchCase)),
    { key: 'extra:trolllove-arrg-no-meal', script: 'scripts/aio-quester.ts', preset: 'quest_trolllove_arrg', scriptArgs: ['sweep', 'trolllove'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_trolllove_arrg!, current: { Hitpoints: 65 }, inventory: [...(PRESETS.quest_trolllove_arrg!.inventory ?? []).filter(i => i.id !== 385), { id: 1333, count: 1 }] },
      pass: (s: string) => ok(s) && !/flee_guard flee/.test(s) },
    // A stop in Mad Eadgar's cave at stage 50 with the parrot lost and the kit in the bank: out of the cave, with the runes of
    // a Falador Teleport or on foot through the stronghold, back with the kit, and the parrot again from Eadgar.
    ...(['', '-no-runes'] as const).map((kind): BenchCase => ({
      key: `extra:sweep-eadgar-cave-lost-parrot${kind}`, script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2894, z: 10087, level: 2 }, coins: 0,
        inventory: kind ? [] : [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }],
        varps: { ...PRESETS.quest_eadgar!.varps, 335: 50, 336: 1 | (1 << 11) },
        bank: [...(PRESETS.quest_eadgar!.inventory ?? []).filter(i => i.id !== 2116 && i.id !== 2015), { id: 995, count: (PRESETS.quest_eadgar!.coins ?? 0) + 500 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":50[,}]/m.test(s) && /^MILESTONE resume 50 [\s\S]*^MILESTONE 60 [\s\S]*^MILESTONE 70 /m.test(s) })),
    // A death took the fake man before Burntmeat had it (stage 87): Eadgar gives another one.
    { key: 'extra:sweep-eadgar-lost-fake-man', script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], coins: 0, varps: { ...PRESETS.quest_eadgar_fakeman!.varps },
        bank: [...(PRESETS.quest_eadgar_fakeman!.inventory ?? []).filter(i => i.id !== 3268), { id: 995, count: (PRESETS.quest_eadgar!.coins ?? 0) + 500 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":87[,}]/m.test(s) && /^MILESTONE resume 87 [\s\S]*^MILESTONE 90 /m.test(s) },
    // A death took the whole stock of Eadgar's Ruse. The bank holds what the shops do not, and the grain and the chickens
    // come last, when the potion, the chunks and the worn boots have left their slots.
    { key: 'extra:sweep-eadgar-no-stock', script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 1_200_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 3269, z: 3167, level: 0 }, inventory: [{ id: 1329, count: 1 }, { id: 563, count: 100 }], equipment: [], coins: 0,
        bank: [{ id: 1511, count: 2 }, { id: 556, count: 117 }, { id: 555, count: 56 }, { id: 207, count: 1 }, { id: 946, count: 1 }, { id: 2114, count: 1 },
          { id: 227, count: 1 }, { id: 557, count: 20 }, { id: 329, count: 3 }, { id: 995, count: 14_100 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BULK_LAST .*"id":1947,"count":10.*"capacity":null/m.test(s) && /^MILESTONE quest-sweep eadgar staged /m.test(s) },
    // Eadgar's Ruse stage 71: %eadgar_quest 70, the logs, 6 grain and 3 chickens still owed (varps 336, 337 and 338),
    // the kit in the Falador bank. Master refused: "journal stage 71 has no resume".
    { key: 'extra:sweep-eadgar-resume-15', script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2946, z: 3368, level: 0 }, inventory: [{ id: 3266, count: 1 }], coins: 0,
        varps: { ...PRESETS.quest_eadgar!.varps, 335: 15, 336: 1 | (1 << 11) },
        bank: [...(PRESETS.quest_eadgar!.inventory ?? []).filter(i => i.id !== 2116 && i.id !== 2015),
          { id: 995, count: (PRESETS.quest_eadgar!.coins ?? 0) + 500 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":15[,}]/m.test(s) && /^MILESTONE resume 15 [\s\S]*^MILESTONE 20 [\s\S]*^MILESTONE 50 /m.test(s) },
    { key: 'extra:sweep-eadgar-resume-71', script: 'scripts/aio-quester.ts', preset: 'quest_eadgar', scriptArgs: ['sweep', 'eadgar'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_eadgar!, position: { x: 2946, z: 3368, level: 0 }, inventory: [], coins: 0,
        varps: { ...PRESETS.quest_eadgar!.varps, 335: 70, 336: 1 | (1 << 11), 337: 4, 338: 2 },
        bank: [...(PRESETS.quest_eadgar!.inventory ?? []).filter(i => i.id !== 2116 && i.id !== 2015), { id: 3264, count: 1 },
          { id: 995, count: (PRESETS.quest_eadgar!.coins ?? 0) + 500 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_BANK_DONE /m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":71[,}]/m.test(s)
        && /^MILESTONE resume 71 [\s\S]*^MILESTONE 70 [\s\S]*^MILESTONE 80 /m.test(s) && !/^MILESTONE 60 /m.test(s) },
    ...([['tele', [{ id: 563, count: 1 }, { id: 556, count: 5 }]], ['walk', []]] as const).map(([mode, runes]) =>
      ({ key: `extra:sweep-elena-draynor-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_elena', scriptArgs: ['sweep', 'elena'], pass: ok, timeoutMs: 600_000,
        presetConfig: { ...PRESETS.quest_elena!, position: { x: 3092, z: 3243, level: 0 }, inventory: [], skills: { ...PRESETS.quest_elena!.skills, Magic: 59 },
          bank: [...(PRESETS.quest_elena!.inventory ?? []), ...runes] } } as BenchCase)),
    // The same start with the bank seen: the bank-view pass has withdraw work, so it walks to the bank without the rune
    // plan, which the open bank makes (teleRuneWork). Run with --set ROUTE_SERVICE=1 --set ROUTE_PLAN_DELAY_MS=<n> to
    // give each plan the live wait.
    { key: 'extra:sweep-elena-draynor-tele-seen', script: 'scripts/aio-quester.ts', preset: 'quest_elena', scriptArgs: ['sweep', 'elena'], timeoutMs: 600_000, bankSeen: true,
      presetConfig: { ...PRESETS.quest_elena!, position: { x: 3092, z: 3243, level: 0 }, inventory: [], skills: { ...PRESETS.quest_elena!.skills, Magic: 59 },
        bank: [...(PRESETS.quest_elena!.inventory ?? []), { id: 563, count: 1 }, { id: 556, count: 5 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_BANK_VIEW \{"use":false,"why":"withdraw"/m.test(s) && /^QUEST_SWEEP_TELE_RUNES /m.test(s) },
    { key: 'extra:sweep-elena-upstairs-funded', script: 'scripts/aio-quester.ts', preset: 'quest_elena', scriptArgs: ['sweep', 'elena'], presetConfig: questSweepElenaPreset(), timeoutMs: 600_000,
      pass: s => ok(s) && /^QUEST_SWEEP_BANK .*?"to":\{"site":"bank:falador-west-bank:0",.*?"x":2947,"z":3368,"level":0/m.test(s) && /^QUEST_SWEEP_SPELL .*?"travel":"Falador teleport"/m.test(s) && /^LOGOUT logged-out$/m.test(s) },
    { key: 'extra:sweep-elena-draynor-partial', script: 'scripts/aio-quester.ts', preset: 'quest_elena', scriptArgs: ['sweep', 'elena'], pass: ok, timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_elena!, position: { x: 3092, z: 3243, level: 0 }, inventory: [], skills: { ...PRESETS.quest_elena!.skills, Magic: 59 },
        bank: [...(PRESETS.quest_elena!.inventory ?? []).filter(i => ![2126, 1975, 231].includes(i.id)), { id: 563, count: 1 }, { id: 556, count: 5 }, { id: 995, count: 5000 }] } },
    // The Tourist Trap from Lumbridge with the Shantay buys and two gathers (a hammer spawn, feathers by kill under
    // QUEST_SWEEP_STRICT_SOURCES=1): the Shantay buys come after the gathers, at the start.
    { key: 'extra:sweep-desertrescue-lumbridge', script: 'scripts/aio-quester.ts', preset: 'quest_desertrescue', scriptArgs: ['sweep', 'desertrescue'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_desertrescue!, position: { x: 3222, z: 3218, level: 0 }, inventory: [], equipment: [{ id: 1333, count: 1, slot: 3 }],
        bank: [...(PRESETS.quest_desertrescue!.inventory ?? []).filter(i => ![2347, 314, 1823].includes(i.id)), { id: 995, count: 2000 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_GATHER_WALK [\s\S]*^QUEST_SWEEP_BUY \{"item":1823,/m.test(s) },
    // HaggisIron's Tree Gnome Village pass (swarm-logs L712): south of Ardougne with a seen bank, 19 items in the pack,
    // its coins, no logs, and 2 gold bars, gloves, a pickaxe and a dagger it does not need. Without questPickupSlots the
    // pass walks about 90 tiles east to Ardougne South Bank to deposit them; with 9 free slots, 6 for the logs and 3 for
    // the quest's gives, it starts the quest from where it stands. 30 Hitpoints pass the wolves on the warlord walk.
    { key: 'extra:sweep-tree-bank-seen-tools', script: 'scripts/aio-quester.ts', preset: 'quest_tree', scriptArgs: ['sweep', 'tree'], timeoutMs: 600_000, bankSeen: true,
      presetConfig: { ...PRESETS.quest_tree!, position: { x: 2565, z: 3198, level: 0 }, skills: { ...PRESETS.quest_tree!.skills, Hitpoints: 30, Magic: 59, Prayer: 99 },
        inventory: [...(PRESETS.quest_tree!.inventory ?? []).filter(i => i.id !== 1511), { id: 995, count: 200 }, { id: 2357, count: 1 }, { id: 2357, count: 1 },
          { id: 1059, count: 1 }, { id: 1265, count: 1 }, { id: 1205, count: 1 }, ...Array.from({ length: 5 }, () => ({ id: 1351, count: 1 }))],
        bank: [{ id: 995, count: 200 }, { id: 1351, count: 1 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_BANK_VIEW \{"use":true/m.test(s) },
    // Watch Tower with a seen bank, three tools it does not need, and no lit candle (a ground spawn 6 tiles away, so the
    // pass plans a gather and reaches the bank-view check; the jangerberry spawns have no route). Its NPCs give 27 slots of items (questPickupSlots), so a
    // deposit that only makes room keeps the bank on every arm.
    { key: 'extra:sweep-watchtower-bank-seen-tools', script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['sweep', 'itwatchtower'], timeoutMs: 900_000, bankSeen: true,
      presetConfig: { ...PRESETS.quest_itwatchtower!, inventory: [...(PRESETS.quest_itwatchtower!.inventory ?? []).filter(i => i.id !== 33), { id: 995, count: 200 },
        { id: 1059, count: 1 }, { id: 1265, count: 1 }, { id: 1205, count: 1 }],
        bank: [{ id: 995, count: 200 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_BANK_VIEW \{"use":true/m.test(s) },
    { key: 'extra:sweep-tree-ardougne', script: 'scripts/aio-quester.ts', preset: 'quest_tree', scriptArgs: ['sweep', 'tree'], pass: ok, timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_tree!, position: { x: 2655, z: 3283, level: 0 }, inventory: [], equipment: [], skills: { ...PRESETS.quest_tree!.skills, Magic: 59, Prayer: 99 },
        bank: [...(PRESETS.quest_tree!.inventory ?? []).filter(i => i.id !== 2434), { id: 1387, count: 1 }] } },
    // -laps: the quest trains its Agility on the gnome course (quest-grandtree.ts GT_COURSE, ironman-schedule.ts ORDER_CUTS
    // two-smithing-picks). The difference of the two cases is the price of the laps.
    ...[25, 1].map((agility): BenchCase => ({ key: `extra:sweep-grandtree-course${agility === 1 ? '-laps' : ''}`, script: 'scripts/aio-quester.ts', preset: 'quest_grandtree', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'grandtree', ...(agility === 1 ? ['GT_COURSE=1'] : [])],
      pass: s => ok(s) && (agility === 25 || /^GT_COURSE agility-order gnome level=25 /m.test(s)),
      presetConfig: { ...PRESETS.quest_grandtree!, position: { x: 2484, z: 3437, level: 0 }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        skills: { ...PRESETS.quest_grandtree!.skills, Attack: 80, Hitpoints: 29, Prayer: 99, Magic: 59, Agility: agility },
        inventory: [{ id: 562, count: 127 }, { id: 556, count: 401 }, { id: 563, count: 2 }, ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))] } })),
    // The Grand Tree from a started journal (resume.ts grandtreeJournalStage), %grandtree is varp 150, with the kit of
    // extra:sweep-grandtree-course. From the start tile at 70 (Glough's jail), 120 (the twigs and 100 coins in the bank:
    // from Varrock West Bank the sweep keeps a boat fare, sweep-plan.ts fares) and 140 (Glough's trapdoor to the roots);
    // in place in the prison cell at 70 and at the Karamja shipyard at 90. Before the reader, the sweep refused any
    // started Grand Tree.
    ...([
        ['70', 70, undefined, []],
        ['70-jail', 70, { x: 2464, z: 3496, level: 3 }, []],
        ['90-karamja', 90, { x: 2995, z: 3043, level: 0 }, []],
        ['120', 120, undefined, [789, 790, 791, 792, 995]],
        ['140', 140, undefined, []],
    ] as const).map(([name, stage, position, bank]) => ({ key: `extra:sweep-grandtree-resume-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_grandtree',
      timeoutMs: 600_000, scriptArgs: ['sweep', 'grandtree', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_grandtree!, position: position ?? { x: 2484, z: 3437, level: 0 }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        varps: { ...PRESETS.quest_grandtree!.varps, 150: stage },
        skills: { ...PRESETS.quest_grandtree!.skills, Attack: 80, Hitpoints: 29, Prayer: 99, Magic: 59, Agility: 25 },
        inventory: [{ id: 562, count: 127 }, { id: 556, count: 401 }, { id: 563, count: 2 }, ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))],
        bank: bank.map(id => ({ id, count: id === 995 ? 100 : 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},${position ? '.*"inPlace":true' : ''}`, 'm').test(s) } as BenchCase)),
    { key: 'extra:grandtree-route-state', script: 'scripts/aio-quester.ts', preset: 'quest_grandtree', scriptArgs: ['grandtree'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_grandtree!, skills: { ...PRESETS.quest_grandtree!.skills, Attack: 91, Magic: 45, Prayer: 99 },
        inventory: (PRESETS.quest_grandtree!.inventory ?? []).filter(i => i.id !== 2434) } },
    { key: 'extra:mm-narnode-handoff', script: 'scripts/measure/mm-narnode-handoff.ts', preset: 'quest_grandtree_s140', scriptArgs: [], timeoutMs: 60_000,
      presetConfig: { ...PRESETS.quest_grandtree_s140!, varps: { 111: 9, 150: 150 }, position: { x: 2464, z: 9896, level: 0 },
        skills: { Attack: 80, Magic: 45, Agility: 25, Hitpoints: 75, Prayer: 60 }, inventory: [{ id: 793, count: 1 }] },
      pass: (s: string) => ok(s) && /^MILESTONE complete /m.test(s) && /^MILESTONE 10 (?:[1-9]|1[0-4])\b/m.test(s),
      output: /^MILESTONE 10 (\d+)/m },
    { key: 'extra:grandtree-roots', script: 'scripts/aio-quester.ts', preset: 'quest_grandtree_s140', scriptArgs: ['grandtree', 'GT_FROM=140'], pass: ok,
      presetConfig: { ...PRESETS.quest_grandtree_s140!, position: { x: 2491, z: 9864, level: 0 }, skills: { ...PRESETS.quest_grandtree_s140!.skills, Attack: 91, Magic: 45, Prayer: 99 } } },
    { key: 'extra:sweep-tree-kit-blast', script: 'scripts/aio-quester.ts', preset: 'quest_tree', scriptArgs: ['sweep', 'tree'], pass: ok, timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_tree!, position: { x: 2655, z: 3283, level: 0 }, equipment: [{ id: 1387, count: 1, slot: 3 }], skills: { ...PRESETS.quest_tree!.skills, Magic: 59, Prayer: 99 },
        inventory: [{ id: 562, count: 160 }, { id: 556, count: 500 }, { id: 563, count: 2 }, { id: 560, count: 60 }, ...Array.from({ length: 6 }, () => ({ id: 1511, count: 1 })), ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))] } },
    { key: 'extra:sweep-grandtree-course-blast', script: 'scripts/aio-quester.ts', preset: 'quest_grandtree', scriptArgs: ['sweep', 'grandtree'], pass: ok, timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_grandtree!, position: { x: 2484, z: 3437, level: 0 }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        skills: { ...PRESETS.quest_grandtree!.skills, Attack: 80, Hitpoints: 29, Prayer: 99, Magic: 60, Agility: 25 },
        inventory: [{ id: 562, count: 127 }, { id: 556, count: 400 }, { id: 563, count: 2 }, { id: 560, count: 35 }, ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))] } },
    { key: 'extra:sweep-arena-after-grandtree', script: 'scripts/aio-quester.ts', preset: 'quest_arena', scriptArgs: ['sweep', 'arena'], pass: ok, timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_arena!, position: { x: 2464, z: 9895, level: 0 }, equipment: [{ id: 1387, count: 1, slot: 3 }],
        skills: { ...PRESETS.quest_arena!.skills, Attack: 94, Magic: 73, Hitpoints: 36, Prayer: 99, Agility: 25 },
        inventory: [{ id: 560, count: 60 }, { id: 556, count: 300 }, { id: 562, count: 160 }, { id: 995, count: 20 }, ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))] } },
    // Throne of Miscellania from a started journal (resume.ts miscJournalStage) on the start tile, Astrid agreed
    // (%misc_affection 40 in varp 361 bits 25-31) and the island visited (varp 362). -10-approved: %misc_quest 10 with the
    // approval at 120, so no weeding, then the peace. -40: Brand, Ghrim, Sigrid and the pen. -80-nib: Derrik's nib
    // banked, so the pen and the King. -80-low: the same at approval 90, so the King refuses, the weeding stops at the
    // journal's support line, then the King. -90-weed: the King signed with the approval at 90, so the weeding, then the
    // King. -80-flowers: the pen and 2,700 coins in the pack at approval 52, so the Flower Girl comes before the King.
    ...([
        ['10-approved', 10, 120, []],
        ['40', 40, 96, []],
        ['80-nib', 80, 96, [3897]],
        ['80-low', 80, 90, [3897]],
        ['80-flowers', 80, 52, [], [{ id: 3898, count: 1 }, { id: 995, count: 2700 }]],
        ['90-weed', 90, 90, []],
        // A death took the item that the last peace talk gave: both anthems at 50 and 60, the treaty at 70.
        ['50-lost', 50, 96, []],
        ['60-lost', 60, 96, []],
        ['70-lost', 70, 96, []],
        // Stops inside the courting (varp 363: flowers bit 25, first answer 16; kiss 28, first answer of set 3 bit 22).
        ['court-1', 10, 96, [], [{ id: 841, count: 1 }, { id: 1635, count: 1 }], 12, (1 << 25) | (1 << 16)],
        ['court-3', 10, 96, [], [{ id: 1635, count: 1 }], 32, (1 << 28) | (1 << 22)],
    ] as const).map(([name, quest, approval, bank, pack = [], affection = 40, answers = 0]) => ({ key: `extra:sweep-misc-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_misc', timeoutMs: 900_000, scriptArgs: ['sweep', 'misc', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_misc!, inventory: [...PRESETS.quest_misc_weed!.inventory!.filter(i => !pack.some(p => p.id === i.id)), ...pack],
        varps: { ...PRESETS.quest_misc!.varps, 359: quest, 361: (affection << 25) | (approval << 18), 362: (1 << 30) | (1 << 31), 363: answers },
        bank: (bank as readonly number[]).map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${quest + (affection === 40 ? 1 : 0) + (quest === 90 && approval >= 96 ? 2 : 0)},`, 'm').test(s) } as BenchCase)),
    // Strict Ironman fire quests in melee: other bot farms empty the rune shops, so the strict account has no chaos,
    // death or blood runes. Each case starts at the lowest state the planner rows' gates allow (minLevel Attack and
    // Strength 83 and Prayer 43, `requires`), so a schedule order cannot reach the row weaker: Waterfall's Attack and
    // Strength 83, Restless Ghost's Prayer 47, Hitpoints 10 and Magic 1 (no Imp Catcher). The Grand Tree requires Tree
    // Gnome Village (Attack 92 with Waterfall's XP) and Tourist Trap (Agility 68); its row asks Hitpoints 37, because with
    // no law rune it walks from the Karamja shipyard, and at Hitpoints 30 with no food the walker refused the Shaikahan
    // route ("needs 7 heal of food", hosted run 47447924508, seeds 7, 8, 9). The starter bronze sword and 60 coins
    // (Sheep Shearer's) in the Ardougne south bank (2655,3283): no runes, no prayer potions (no Herblore yet), no food.
    ...([
      { quest: 'tree', varps: {}, skills: { Attack: 83, Strength: 83, Prayer: 47 }, worn: true,
        bank: [...Array.from({ length: 6 }, () => ({ id: 1511, count: 1 }))], fight: /^NOTE warlord down at \d+ casts=0 melee=[1-9]/m },
      { quest: 'arena', varps: {}, skills: { Attack: 83, Strength: 83, Prayer: 47 }, worn: true,
        bank: [], fight: /^NOTE bouncer \d+ ticks casts=0 melee=[1-9]/m },
      // The sword is banked here, so the sweep withdraws and wears it.
      { quest: 'grandtree', varps: { 111: 9 }, skills: { Attack: 92, Strength: 83, Prayer: 47, Agility: 68, Hitpoints: 37 }, worn: false,
        bank: [{ id: 1277, count: 1 }], fight: /^NOTE demon down at \d+ casts=0 melee=[1-9]/m },
    ] as const).map(c => ({
      key: `extra:ironman-${c.quest}-melee`, script: 'scripts/aio-quester.ts', preset: `quest_${c.quest}`, scriptArgs: ['sweep', c.quest], timeoutMs: 900_000,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: c.skills, varps: c.varps, inventory: [],
        equipment: c.worn ? [{ id: 1277, count: 1, slot: 3 }] : [],
        bank: [...c.bank, { id: 995, count: 60 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_FIRE_MELEE /m.test(s) && c.fight.test(s),
    }) as BenchCase),
    // The Grand Tree after the Al Kharid bank stop, including Agility 25 and both return casts.
    { key: 'extra:grandtree-kharid', script: 'scripts/aio-quester.ts', preset: 'quest_grandtree', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'grandtree', 'GT_COURSE=1', 'QUEST_CHAIN_NEXT=mm', 'WALK_RESERVE_COUNTS=lawrune:8', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { position: { x: 3269, z: 3164, level: 0 }, skills: { Attack: 99, Strength: 86, Defence: 30, Prayer: 47, Agility: 1, Hitpoints: 76, Magic: 58 },
        varps: { 111: 9 }, inventory: [], equipment: [],
        bank: [[1329, 1], [563, 85], [556, 192], [554, 45], [329, 30], [2357, 1], [1759, 1], [995, 7328]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && /^GT_COURSE agility-order gnome level=25 /m.test(s) && /^NOTE demon down at \d+ casts=0 melee=[1-9]/m.test(s)
        && (s.match(/^QUEST_TELEPORT .*varrock_teleport/gm) ?? []).length === 2 },
    // At Narnode after The Grand Tree with the food from Shilo and all three return spells.
    { key: 'extra:mm-row-shilo-food', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_mm', offlineWait: true, timeoutMs: 1_200_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'monkey-madness'],
      presetConfig: { ...PRESETS.quest_mm!, skills: { Attack: 99, Strength: 86, Defence: 30, Prayer: 47, Agility: 82, Hitpoints: 76, Magic: 60, Thieving: 99, Mining: 99 },
        varps: { 17: 14, 29: 2, 31: 100, 65: 10, 80: 4, 107: 5, 111: 9, 122: 7, 131: 9, 150: 160, 160: 2, 197: 30, 226: 7 },
        equipment: [{ id: 1329, count: 1, slot: 3 }], inventory: [{ id: 2357, count: 1 }, { id: 1759, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 329, count: 1 }))],
        bank: [[563, 82], [556, 183], [554, 42], [329, 26], [1891, 6], [333, 14], [995, 1517]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /^NOTE demon down after \d+ ticks casts=0 melee=[1-9]/m.test(s) },
    // The same start with 14 laws, as the cut tutab-laws brings it, and its MM_LAWS (plan-stages.ts): 'laws' buys with the
    // coins that the smaller Lundail trip leaves, and 'plain' buys nothing. In 'empty' other players hold Tutab's law shelf
    // at 0: the quest goes on with the laws that it brought.
    ...(['plain', 'laws', 'empty'] as const).map((mode) => ({
      key: `extra:mm-tutab-${mode}`, solo: true, ...(mode === 'empty' ? { engineEnv: { SIM_LIVE_SHELVES: 'mm_magic_shop:563=0' } } : {}), script: 'scripts/aio-quester.ts', preset: 'quest_mm', timeoutMs: 1_200_000,
      scriptArgs: ['mm', ...STRICT_SWEEP_CASE_ENV, 'MM_TRAVEL_RUNES=1', ...(mode === 'plain' ? [] : [`MM_LAWS=${TUTAB_QUEST_LAWS + RUNECRAFT_LAWS}`])],
      presetConfig: { ...PRESETS.quest_mm!, skills: { Attack: 99, Strength: 86, Defence: 30, Prayer: 47, Agility: 82, Hitpoints: 76, Magic: 60, Thieving: 99, Mining: 99 },
        varps: { 17: 14, 29: 2, 31: 100, 65: 10, 80: 4, 107: 5, 111: 9, 122: 7, 131: 9, 150: 160, 160: 2, 197: 30, 226: 7 }, coins: 0,
        equipment: [{ id: 1329, count: 1, slot: 3 }], inventory: [{ id: 2357, count: 1 }, { id: 1759, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 329, count: 1 }))],
        bank: [[563, 14], [556, 183], [554, 42], [329, 26], [1891, 6], [333, 14], [995, 10_500]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && (mode === 'plain' ? !/^MM_LAW_PLAN /m.test(s) : /^MM_LAW_PLAN .*"buy":95\b/m.test(s) && new RegExp(`^MM_TRAVEL_RUNES .* bought=${mode === 'empty' ? 0 : 95} `, 'm').test(s)),
      output: mode === 'plain' ? undefined : /^MM_TRAVEL_RUNES .* ticks=(\d+)/m }) as BenchCase),
    // The law and quest steps of the row with the cut tutab-laws at that start with no law, on a Lundail shelf of three
    // (plan-stages.ts MM_LAW_STEP). The scimitar in the hand cuts the webs. Without the law step the way out is the tunnel of
    // the skeletons, and the row fails there.
    { key: 'extra:mm-laws-fetch', script: 'scripts/chain.ts', preset: 'quest_mm', timeoutMs: 1_200_000, engineEnv: { SIM_LIVE_SHELVES: 'magearena_runeshop:563=3' },
      scriptArgs: (planRowSpec('monkey-madness', ['lundail-runes', 'monkey-madness'], ['tutab-laws']) as { steps: { text: string }[] }).steps.map(step => step.text)
        .filter(text => /aio-quester\.ts mm |lundail-laws\.ts/.test(text)).map(text => `${text} IRONMAN_LIVE_STAGE=1`),
      presetConfig: { ...PRESETS.quest_mm!, skills: { Attack: 99, Strength: 86, Defence: 30, Prayer: 47, Agility: 82, Hitpoints: 76, Magic: 60, Thieving: 99, Mining: 99 },
        varps: { 17: 14, 29: 2, 31: 100, 65: 10, 80: 4, 107: 5, 111: 9, 122: 7, 131: 9, 150: 160, 160: 2, 197: 30, 226: 7 }, coins: 0,
        equipment: [{ id: 1329, count: 1, slot: 3 }], inventory: [{ id: 2357, count: 1 }, { id: 1759, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 329, count: 1 }))],
        bank: [[556, 183], [554, 42], [329, 26], [1891, 6], [333, 14], [995, 10_500]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => /ok=2 failed=0/.test(s) && /LUNDAIL_LAWS .*"laws":3,"short":0,/.test(s) && (s.match(/QUEST_TELEPORT .*(varrock|lumbridge)_teleport/g) ?? []).length >= 3 },
    // Merlin's Crystal and Holy Grail from the end of Dragon Slayer: 'laws' has 65 laws, 'none' has
    // the bank of live Haggisnt, who came there with 1.
    ...([['laws', 65], ['none', 1]] as const).map(([mode, laws]) => ({
      key: `extra:merlin-grail-${mode}`, solo: true, script: 'scripts/chain.ts', preset: 'quest_merlin', timeoutMs: 900_000,
      scriptArgs: ['merlins-crystal', 'holy-grail'].map(row => (PLAN_ROWS[row] as { steps: { text: string }[] }).steps.at(-1)!.text),
      presetConfig: { ...PRESETS.quest_merlin!, position: { x: 2669, z: 3302, level: 0 }, skills: LIVE_GRAIL_SKILLS, varps: { ...PRESETS.quest_merlin!.varps, 176: 0 }, coins: 0, inventory: [], equipment: [],
        bank: [[1329, 1], [590, 1], [995, 2000], [563, laws], [556, 160], [555, 24], [554, 40], [557, 8], [329, 60], [1925, 9]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => /ok=2 failed=0/.test(s) && (/QUEST_TELEPORT \{"label":"varrock teleport"/.test(s) === (mode === 'laws')) }) as BenchCase),
    // Same as extra:mm-row-shilo-food plus 8 Earth runes in the bank: returns via Lumbridge Teleport and Kar-Hewo glider.
    { key: 'extra:mm-row-glider', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_mm', offlineWait: true, timeoutMs: 1_200_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'monkey-madness'],
      presetConfig: { ...PRESETS.quest_mm!, skills: { Attack: 99, Strength: 86, Defence: 30, Prayer: 47, Agility: 82, Hitpoints: 76, Magic: 60, Thieving: 99, Mining: 99 },
        varps: { 17: 14, 29: 2, 31: 100, 65: 10, 80: 4, 107: 5, 111: 9, 122: 7, 131: 9, 150: 160, 160: 2, 197: 30, 226: 7 },
        equipment: [{ id: 1329, count: 1, slot: 3 }], inventory: [{ id: 2357, count: 1 }, { id: 1759, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 329, count: 1 }))],
        bank: [[563, 82], [556, 183], [554, 42], [557, 8], [329, 26], [1891, 6], [333, 14], [995, 1517]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /^NOTE demon down after \d+ ticks casts=0 melee=[1-9]/m.test(s)
        && (s.match(/QUEST_TELEPORT .*lumbridge_teleport/g) ?? []).length >= 3 },
    // The Grand Tree black demon with a shop weapon banked in place of the bronze sword.
    ...([['mithril-scimitar', 1329], ['adamant-sword', 1287]] as const).map(([weapon, id]) => ({
      key: `extra:ironman-grandtree-melee-${weapon}`, script: 'scripts/aio-quester.ts', preset: 'quest_grandtree', scriptArgs: ['sweep', 'grandtree'], timeoutMs: 900_000,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 92, Strength: 83, Prayer: 47, Agility: 68, Hitpoints: 37 }, varps: { 111: 9 }, inventory: [],
        equipment: [], bank: [{ id, count: 1 }, { id: 995, count: 60 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_FIRE_MELEE /m.test(s) && /^NOTE demon down at \d+ casts=0 melee=[1-9]/m.test(s),
    }) as BenchCase),
    // The Grand Tree and Monkey Madness rows from the strict state at the end of sea-slug (FastHaggis: Magic 44, no law or
    // fire rune, 22,369 coins). `old` runs the two rows. `full` runs the lundail-runes row first, for the casts of
    // quest-grandtree.ts viaVarrock and mm-helpers.ts mmTeleportRunes.
    ...([['old', 0, 0], ['full', 62, 5]] as const).map(([tag, mmHold, casts]) => ({
      key: `extra:ironman-tree-mm-${tag}`, script: 'scripts/chain.ts', preset: 'quest_grandtree', timeoutMs: 900_000,
      scriptArgs: [...(casts ? [LUNDAIL_FLOAT_STEP.text] : []), ...([['grand-tree', 62], ['monkey-madness', mmHold]] as const).map(([row, hold]) =>
        `${(PLAN_ROWS[row] as { steps: { text: string }[] }).steps.at(-1)!.text}${casts ? ` WALK_RESERVE_COUNTS=lawrune:${hold}` : ''}`)],
      presetConfig: { position: { x: 2716, z: 3303, level: 0 }, varps: { 111: 9 }, inventory: [], equipment: [],
        skills: { Attack: 99, Strength: 83, Defence: 50, Prayer: 47, Hitpoints: 75, Magic: 44, Agility: 68, Thieving: 99, Smithing: 87, Mining: 99, Woodcutting: 99, Firemaking: 99, Cooking: 33, Crafting: 6, Fletching: 12, Herblore: 57, Runecraft: 1 },
        bank: [[1329, 1], [558, 15], [559, 2], [556, 19], [995, 22_369], [2357, 4], [1759, 1], [1601, 2], [589, 1], [946, 1], [2347, 1], [590, 1]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => new RegExp(`ok=${casts ? 3 : 2} failed=0`).test(s) && (s.match(/QUEST_TELEPORT .*(varrock|lumbridge)_teleport/g) ?? []).length >= casts }) as BenchCase),
    // The same two rows after a short Lundail buy (live FastHaggis: 52 laws, 7,328 coins, 62 laws held for craft-flax).
    // `held` casts below the hold (sweep-plan.ts GRAND_TREE_CASTS); `held-walk` has no law, as when the hold comes first.
    ...([['held', 52, 5], ['held-walk', 0, 0]] as const).map(([tag, laws, casts]) => ({
      key: `extra:ironman-tree-mm-${tag}`, script: 'scripts/chain.ts', preset: 'quest_grandtree', timeoutMs: 900_000,
      scriptArgs: ['grand-tree', 'monkey-madness'].map(row =>
        `${(PLAN_ROWS[row] as { steps: { text: string }[] }).steps.at(-1)!.text} WALK_RESERVE_COUNTS=lawrune:62`),
      presetConfig: { position: { x: 2615, z: 3332, level: 0 }, varps: { 111: 9 }, inventory: [], equipment: [],
        skills: { Attack: 99, Strength: 83, Defence: 50, Prayer: 47, Hitpoints: 75, Magic: 44, Agility: 68, Thieving: 99, Smithing: 87, Mining: 99, Woodcutting: 99, Firemaking: 99, Cooking: 33, Crafting: 6, Fletching: 12, Herblore: 57, Runecraft: 1 },
        bank: [[1329, 1], [558, 15], [559, 2], [554, 31], [555, 7], [556, 169], [557, 5], [564, 4], [563, laws], [995, 7328], [2357, 4], [1759, 1], [1601, 2], [589, 1], [946, 1], [2347, 1], [590, 1]]
          .filter(([, count]) => count! > 0).map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => /ok=2 failed=0/.test(s) && (s.match(/QUEST_TELEPORT .*(varrock|lumbridge)_teleport/g) ?? []).length >= casts }) as BenchCase),
    // The Monkey Madness jungle demon in melee (quest-mm.ts kiteDemon) at the strict state below the row's gates: The
    // Grand Tree's Attack 99, Agility 82 and Magic 61, Waterfall's Strength 83, Prayer 47, Hitpoints 37; the starter
    // bronze sword, the sigil and the Karamjan greegree, no runes, no prayer potions, no food. With no law rune the bot
    // leaves by Zooknock, Lumdo and Waydar and ends at Daero's reward.
    { key: 'extra:ironman-mm-demon', script: 'scripts/aio-quester.ts', preset: 'quest_mm_s130', scriptArgs: ['mm', 'MM_FROM=130'], timeoutMs: 900_000,
      presetConfig: mmDemonPreset(1277), pass: mmDemonPass },
    { key: 'extra:shilop-recovery', script: 'scripts/measure/quest-fluffs.ts', preset: 'quest_fluffs', scriptArgs: [], timeoutMs: 90_000, pass: shilopRecoveryPass },
    { key: 'extra:mm-guide-recovery', script: 'scripts/measure/mm-guide-recovery.ts', preset: 'quest_mm_s130', scriptArgs: [], timeoutMs: 90_000,
      presetConfig: mmDemonPreset(1277),
      pass: s => mmDemonPass(s) && loggedOutOnce(s) && /^MILESTONE training /m.test(s) &&
        /^MM_GUIDE_LOST .*\n[^]*?^MM_GUIDE_APPROACH target=\^zooknock\$ visible=true\s*$/m.test(s) &&
        /^RESULT ok qp=3 .* died=false\b/m.test(s) },
    // The same fight with a shop weapon in place of the bronze sword: Zeke's mithril scimitar (Al Kharid, beside the
    // Tourist Trap row) and the Varrock sword shop's adamant sword.
    ...([['mithril-scimitar', 1329], ['adamant-sword', 1287]] as const).map(([weapon, id]) => ({
      key: `extra:ironman-mm-demon-${weapon}`, script: 'scripts/aio-quester.ts', preset: 'quest_mm_s130', scriptArgs: ['mm', 'MM_FROM=130'], timeoutMs: 900_000,
      presetConfig: mmDemonPreset(id), pass: mmDemonPass,
    }) as BenchCase),
    // Shilo Village's row from route chain 50291468678 seed 7: Varrock West with the two kits banked, 2 bread and no other
    // meal, Agility 70. The jungle potion sweep, chained to zombiequeen, buys bread on its route for the Shilo falls
    // (sweep-plan.ts withJungleChainBread); the zombiequeen sweep eats it. Seed 7 stopped at 30 of 99 with no food.
    { key: 'extra:jungle-shilo-bread', script: 'scripts/chain.ts', preset: 'quest_junglepotion', timeoutMs: 900_000,
      scriptArgs: ['scripts/aio-quester.ts sweep junglepotion QUEST_CHAIN_NEXT=zombiequeen', 'scripts/aio-quester.ts sweep zombiequeen'],
      presetConfig: { ...PRESETS.quest_junglepotion!, position: { x: 3185, z: 3436, level: 0 }, inventory: [],
        skills: { ...PRESETS.quest_junglepotion!.skills, Agility: 70 },
        bank: [...[...(PRESETS.quest_junglepotion!.inventory ?? []), ...(PRESETS.quest_zombiequeen!.inventory ?? [])].filter(i => !isMeal(i.id)),
          { id: 2309, count: 2 }, { id: 995, count: 2000 }] },
      pass: (s: string) => /ok=2 failed=0/.test(s) && /QUEST_SWEEP_FIGHT_MEALS \{"quest":"zombiequeen"/.test(s) },
    // The same row with the flag of the stage plan: the Karamja shop stop also buys the vials of later quests (sweep-plan.ts laterVialBuys).
    { key: 'extra:jungle-shilo-vials', script: 'scripts/chain.ts', preset: 'quest_junglepotion', timeoutMs: 900_000,
      scriptArgs: ['scripts/aio-quester.ts sweep junglepotion QUEST_CHAIN_NEXT=zombiequeen QUEST_LATER_VIALS=1', 'scripts/aio-quester.ts sweep zombiequeen'],
      presetConfig: { ...PRESETS.quest_junglepotion!, position: { x: 3185, z: 3436, level: 0 }, inventory: [],
        skills: { ...PRESETS.quest_junglepotion!.skills, Agility: 70 },
        bank: [...[...(PRESETS.quest_junglepotion!.inventory ?? []), ...(PRESETS.quest_zombiequeen!.inventory ?? [])].filter(i => !isMeal(i.id) && i.id !== 952),
          { id: 2309, count: 2 }, { id: 995, count: 500 }] },
      pass: (s: string) => /ok=2 failed=0/.test(s) && /QUEST_SWEEP_BUY \{"item":227,[^}]*"count":2,/.test(s) },
    // The whole kit and food owned (live WeeHaggis): no stop at Jiminua, so the row's last step buys the vials at Obli.
    { key: 'extra:jungle-shilo-vials-obli', script: 'scripts/chain.ts', preset: 'quest_junglepotion', timeoutMs: 900_000,
      scriptArgs: ['scripts/aio-quester.ts sweep junglepotion QUEST_CHAIN_NEXT=zombiequeen QUEST_LATER_VIALS=1', 'scripts/aio-quester.ts sweep zombiequeen', SHILO_VIAL_STEP.text],
      presetConfig: { ...PRESETS.quest_junglepotion!, position: { x: 3185, z: 3436, level: 0 }, inventory: [],
        skills: { ...PRESETS.quest_junglepotion!.skills, Agility: 70 },
        bank: [...[...(PRESETS.quest_junglepotion!.inventory ?? []), ...(PRESETS.quest_zombiequeen!.inventory ?? [])].filter(i => !isMeal(i.id) && ![227, 229].includes(i.id)),
          { id: 329, count: 40 }, { id: 995, count: 500 }] },
      pass: (s: string) => /ok=3 failed=0/.test(s) && /boughtTotal=3 /.test(s) },
    // Fish for the falls and no spade (live Haggisnt): the sweep needs no bread, and the stop at Jiminua takes the loaf of
    // Merlin's Crystal. The Shilo sweep must leave it: extra:sweep-merlin-camelot-laws-8-loaf starts with it.
    { key: 'extra:jungle-shilo-loaf', solo: true, script: 'scripts/chain.ts', preset: 'quest_junglepotion', timeoutMs: 900_000,
      scriptArgs: ['scripts/aio-quester.ts sweep junglepotion QUEST_CHAIN_NEXT=zombiequeen QUEST_LATER_VIALS=1', 'scripts/aio-quester.ts sweep zombiequeen'],
      presetConfig: { ...PRESETS.quest_junglepotion!, position: { x: 3185, z: 3436, level: 0 }, inventory: [],
        skills: { ...PRESETS.quest_junglepotion!.skills, Agility: 70 }, varps: { ...PRESETS.quest_junglepotion!.varps, 14: 0 },
        bank: [...[...(PRESETS.quest_junglepotion!.inventory ?? []), ...(PRESETS.quest_zombiequeen!.inventory ?? [])].filter(i => !isMeal(i.id) && ![227, 229, 952].includes(i.id)),
          { id: 329, count: 26 }, { id: 333, count: 14 }, { id: 995, count: 500 }] },
      pass: (s: string) => /ok=2 failed=0/.test(s) && /QUEST_SWEEP_BUY \{"item":2309,[^}]*"count":1,/.test(s) },
    // The Merlin row of live Haggisnt: from the Camelot teleport of Dragon Slayer with 8 laws, with and without the loaf.
    // Cases extra:sweep-merlin-camelot-laws-8 and extra:sweep-merlin-camelot-laws-8-loaf.
    ...[false, true].map(loaf => ({
      key: `extra:sweep-merlin-camelot-laws-8${loaf ? '-loaf' : ''}`, script: 'scripts/aio-quester.ts', preset: 'quest_merlin', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'merlin', 'QUEST_SWEEP_NO_TOLL_BANK=1', 'QUEST_SWEEP_STRICT_SOURCES=1'],
      presetConfig: { position: { x: 2757, z: 3477, level: 0 }, varps: PRESETS.quest_merlin!.varps, inventory: [], coins: 0, equipment: [],
        skills: { ...PRESETS.quest_merlin!.skills, Magic: 58, Prayer: 43, Agility: 52, Ranged: 1, Crafting: 40, Smithing: 75, Herblore: 34, Runecraft: 1 },
        bank: [{ id: 563, count: 8 }, { id: 556, count: 163 }, { id: 555, count: 23 }, { id: 554, count: 41 }, { id: 557, count: 7 }, { id: 995, count: 2964 },
          { id: 1925, count: 11 }, { id: 590, count: 1 }, { id: 329, count: 26 }, { id: 333, count: 14 }, { id: 1329, count: 1 }, ...(loaf ? [{ id: 2309, count: 1 }] : [])] },
      pass: (s: string) => ok(s) && /^MILESTONE 9 /m.test(s) && /^QUEST_SWEEP_(BUY|GATHER) \{"item":2309,/m.test(s) !== loaf,
      output: /^MILESTONE quest-sweep merlin staged at .*"ticks":(\d+)/m,
    }) as BenchCase),
    // Post-MM HardRockCafe state at Grand Tree lvl 1 with bronze wire, torch + tinderbox, rope and salmon banked, plus real
    // MM leftovers and coins in the pack: skips bronze-wire.ts, takes Spirit Tree (no Stronghold Gate), deposits MM
    // leftovers, lights torch_lit (594), kills chickens before buying spade/chisel/3x227/1x229 at Jiminua from pack coins, skips Obli.
    { key: 'extra:jungle-shilo-kit-on-hand', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_junglepotion', bankSeen: true, offlineWait: true, timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'shilo-village'],
      presetConfig: { ...PRESETS.quest_junglepotion!, position: { x: 2484, z: 3486, level: 1 },
        inventory: [[995, 11929], [329, 1], [329, 1], [1601, 1], [1601, 1], [1601, 1], [2231, 1], [2231, 1], [2231, 1], [4035, 1], [4021, 1], [4031, 1], [4020, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        skills: { Attack: 99, Strength: 99, Defence: 99, Prayer: 47, Agility: 82, Hitpoints: 99, Magic: 62, Herblore: 57, Crafting: 40, Smithing: 83, Mining: 99, Woodcutting: 99, Firemaking: 99, Thieving: 99, Fishing: 99, Cooking: 99 },
        varps: { 14: 7, 17: 14, 29: 2, 31: 100, 65: 10, 80: 4, 107: 5, 111: 9, 122: 7, 130: 4, 131: 9, 150: 160, 160: 2, 176: 10, 197: 30, 226: 7, 365: 10 },
        equipment: [{ id: 1329, count: 1, slot: 3 }],
        bank: [[1794, 4], [596, 1], [590, 1], [954, 3], [329, 22], [563, 80], [556, 174]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s)
        && !/QUEST_SWEEP_GATE /m.test(s)
        && /PLAN_ROW_SKIP.*"step":"scripts\/route\/bronze-wire\.ts/.test(s)
        && /QUEST_SWEEP_LIGHT \{"lights":\[\{"lit":594,"unlit":596,"count":1\}\],"made":\{"594":1\}/.test(s)
        && /QUEST_SWEEP_BUY \{"item":952,/.test(s)
        && /QUEST_SWEEP_BUY \{"item":1755,/.test(s)
        && /QUEST_SWEEP_BUY \{"item":227,[^}]*"count":3,/.test(s)
        && /QUEST_SWEEP_BUY \{"item":229,[^}]*"count":1,/.test(s)
        && /PLAN_ROW_SKIP.*"step":"scripts\/aio-market\.ts ITEMS=\^Vial\.of\.water\$/.test(s)
        && !/QUEST_SWEEP_GATHER.*"item":(?:33|952|1755)\b/.test(s)
        && (s.match(/^QUEST_SWEEP_BANK_DONE /gm) ?? []).length === 1 },
    // The rows between the Lundail trip and craft-flax that cast teleports, with a short bank: 47 laws, as FastHaggis has
    // after its 5 casts of The Grand Tree and Monkey Madness. `full` holds the 62 Telekinetic Grab laws and so casts
    // nothing; `short` holds 23 (plan-stages.ts shortBankHolds).
    ...([['full', 62], ['short', 23]] as const).flatMap(([mode, hold]): BenchCase[] => {
      const held = `WALK_RESERVE_COUNTS=lawrune:${hold}`, env = [...STRICT_SWEEP_CASE_ENV, held].join(' ');
      const runes = [[563, 47], [556, 154], [554, 26], [555, 7], [557, 5], [564, 4]].map(([id, count]) => ({ id: id!, count: count! }));
      const cast = (s: string) => /^(?:  \| )*QUEST_SWEEP_SPELL .*"travel":"\w+ teleport"/m.test(s) === (mode === 'short');
      return [
        { key: `extra:qp-early-xp-law-hold-${mode}`, script: 'scripts/chain.ts', preset: 'quest_murder', timeoutMs: 900_000,
          scriptArgs: ['murder', 'itgronigen', 'gobdip'].map(quest => `scripts/aio-quester.ts sweep ${quest} ${env}`),
          presetConfig: { ...PRESETS.quest_murder!, varps: { ...PRESETS.quest_murder!.varps, 62: 0 }, position: { x: 2659, z: 3289, level: 0 }, inventory: [], equipment: [], coins: 0, skills: { ...LIVE_GRAIL_SKILLS, Defence: 99 },
            bank: [...[[995, 2000], [2349, 1], [1333, 1], [329, 180], [1925, 9], [960, 3], [1775, 1]].map(([id, count]) => ({ id: id!, count: count! })), ...runes] },
          pass: (s: string) => /ok=3 failed=0/.test(s) && cast(s) },
        { key: `extra:scorpion-law-hold-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_scorpion', timeoutMs: 900_000,
          scriptArgs: ['sweep', 'scorpion', 'CAP=4500', 'QUEST_CHAIN_NEXT=zanaris', held],
          presetConfig: { ...PRESETS.quest_scorpion!, position: { x: 2631, z: 2983, level: 0 }, varps: { ...PRESETS.quest_scorpion!.varps, 77: 0, 176: 0 },
            skills: { ...PRESETS.quest_scorpion!.skills, Defence: 90, Ranged: 47, Prayer: 70, Magic: 68, Agility: 71, Herblore: 45, Runecraft: 1, Fletching: 30 },
            inventory: [{ id: 995, count: 154 }],
            bank: [...[[995, 1908], [558, 60], [329, 181], [841, 1], [882, 15], [1351, 1], [946, 1]].map(([id, count]) => ({ id: id!, count: count! })), ...runes] },
          pass: s => ok(s) },
      ];
    }),
    // Digsite from the Al Kharid bank (the dig-site row after Tourist Trap) with the preset's items banked: with no rope
    // the sweep fetches 2 ropes on its way; with 2 ropes banked it does not. The staged milestone gives the ticks to the
    // quest start.
    ...([['no-rope', false], ['ropes-banked', true]] as const).map(([mode, ropes]) => ({
      key: `extra:dig-sweep-kharid-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_dig', scriptArgs: ['sweep', 'dig'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dig!, position: { x: 3269, z: 3167, level: 0 }, inventory: [],
        bank: [...(PRESETS.quest_dig!.inventory ?? []).filter(i => ropes || i.id !== 954), { id: 995, count: 2000 }] },
      pass: (s: string) => ok(s) && /^MILESTONE quest-sweep dig staged at \{.*"ticks":\d+\}/m.test(s),
    }) as BenchCase),
    // Digsite from the Draynor bank, where the row starts, with no vial owned and Jatix sold out: the Entrana step of the row
    // (plan-stages.ts ENTRANA_VIAL_STEP) against the sweep's own way to Jatix and Jiminua. -jatix: his shelf holds one.
    // -owned: a vial is banked, so the step makes no trip. -full: the pack has no slot for the five worn items.
    ...([['entrana', true, 0, false], ['sweep', false, 0, false], ['sweep-jatix', false, 1, false], ['owned', true, 0, true], ['full', true, 0, false]] as const).map(([mode, step, shelf, vial]) => ({
      key: `extra:dig-from-draynor-${mode}`, solo: true, script: 'scripts/chain.ts', preset: 'quest_dig', timeoutMs: 900_000,
      scriptArgs: [...(step ? [ENTRANA_VIAL_STEP.text] : []), 'scripts/aio-quester.ts sweep dig'], engineEnv: { SIM_LIVE_SHELVES: `herbloreshop:229=${shelf}` },
      presetConfig: { ...PRESETS.quest_dig!, position: { x: 3092, z: 3245, level: 0 }, inventory: mode === 'full' ? Array.from({ length: 28 }, () => ({ id: 1519, count: 1 })) : [{ id: 946, count: 1 }],
        equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }, ...(mode === 'full' ? [[1139, 0], [1103, 4], [1075, 7]] : []).map(([id, slot]) => ({ id: id!, count: 1, slot: slot! }))],
        bank: [...(PRESETS.quest_dig!.inventory ?? []).filter(i => vial || i.id !== 229), { id: 995, count: 2000 }] },
      pass: (s: string) => new RegExp(`ok=${step ? 2 : 1} failed=0`).test(s) && /MILESTONE quest-sweep dig staged at \{.*"ticks":\d+\}/.test(s)
        && ((mode !== 'entrana' && mode !== 'full') || /^(?:  \| )?ENTRANA_VIAL \{"vials":[12],/m.test(s)) && (mode !== 'owned' || /entrana-vial skipped vials=1/.test(s)),
    }) as BenchCase),
    // Digsite with two vials of water and no empty vial banked: the sweep empties one and visits no vial shop.
    { key: 'extra:dig-sweep-vial-emptied', script: 'scripts/aio-quester.ts', preset: 'quest_dig', scriptArgs: ['sweep', 'dig'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dig!, position: { x: 3269, z: 3167, level: 0 }, inventory: [],
        bank: [...(PRESETS.quest_dig!.inventory ?? []).filter(i => i.id !== 229), { id: 227, count: 2 }, { id: 995, count: 2000 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_EMPTIED \[\{"id":229,"from":227,"count":1\}\]/m.test(s) && !/^QUEST_SWEEP_BUY \{"item":229,/m.test(s) } as BenchCase,
    // Digsite from the Al Kharid bank with no opal, as on the live row: with no kit the tray pans for the opal (3 in 40
    // an uncut opal, half crushed at Crafting 1); with leather gloves and boots banked the sweep packs them and the opal
    // comes from level-1 digs (1 in 12). The pass needs the quest done; MILESTONE 5 (exam 3 passed) gives the opal's ticks.
    ...([['pan', []], ['kit', [{ id: 1059, count: 1 }, { id: 1061, count: 1 }]]] as const).map(([mode, kit]) => ({
      key: `extra:dig-sweep-kharid-opal-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_dig', scriptArgs: ['sweep', 'dig'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_dig!, position: { x: 3269, z: 3167, level: 0 }, inventory: [],
        bank: [...(PRESETS.quest_dig!.inventory ?? []).filter(i => i.id !== 1609), ...kit, { id: 995, count: 2000 }] },
      pass: (s: string) => /^RESULT ok qp=2\b/m.test(s) && /^MILESTONE 5 /m.test(s) && new RegExp(`^PANS .* opalByDig=${mode === 'kit'} `, 'm').test(s),
    }) as BenchCase),
    // qp-free-early's dig kit buy (plan-stages.ts DIG_OPAL_KIT_ORDER) at the thread shop, from the Varrock west bank.
    { key: 'extra:qp-free-early-dig-kit-buy', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 300_000,
      scriptArgs: [DIG_OPAL_KIT_ORDER.text],
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, bank: [{ id: 995, count: 1000 }] },
      pass: (s: string) => /ok=1 failed=0/.test(s) && /boughtTotal=2 /.test(s) },
    // qp-free-early's thread buy alone, and with the dig kit in the same visit (plan-stages.ts threadAndDigKitOrder),
    // from the same bank: the difference is the kit's cost on the row. The third buys the thread of the whole route.
    ...([['thread-buy', threadOrder(CURSE_KIT_THREAD + 1), 3], ['thread-dig-kit-buy', threadAndDigKitOrder(CURSE_KIT_THREAD + 1), 9], ['all-thread-dig-kit-buy', threadAndDigKitOrder(ALL_THREAD), 14]] as const).map(([tag, step, bought]) => ({
      key: `extra:qp-free-early-${tag}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 300_000,
      // The shop worker attaches no shop guard outside the live runner, so the case names the rule without the packet gate.
      scriptArgs: [step.text.replace(' -- ', ' IRONMAN_LIVE_STAGE=1 -- ')],
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, bank: [{ id: 995, count: 1000 }] },
      pass: (s: string) => /ok=1 failed=0/.test(s) && new RegExp(`boughtTotal=${bought} `).test(s) }) as BenchCase),
    // The same visit from the palace, where Shield of Arrav ends, with and without Lowe's arrows on the way (plan-stages.ts
    // RANGED_30_ARROW_STEP): the difference is the arrows' cost on the row.
    ...([['thread-from-palace', []], ['arrows-thread-from-palace', [RANGED_30_ARROW_STEP]]] as const).map(([tag, first]) => ({
      key: `extra:qp-free-early-${tag}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 300_000,
      scriptArgs: [...first, threadAndDigKitOrder(CURSE_KIT_THREAD + 1)].map(s => s.text),
      presetConfig: { position: { x: 3221, z: 3476, level: 0 }, bank: [{ id: 995, count: 1000 }, { id: 882, count: 25 }] },
      pass: (s: string) => new RegExp(`ok=${first.length + 1} failed=0`).test(s) && /boughtTotal=9 /.test(s) }) as BenchCase),
    // ranged-30-unlock from the Falador west bank with the 25 starter arrows (the trainer walks to Lowe) and with the
    // arrows of RANGED_30_ARROW_STEP (it stays at the chickens).
    ...[25, RANGED_30_ARROWS].map(arrows => ({
      key: `extra:ranged-30-row-arrows-${arrows}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 900_000,
      scriptArgs: [(PLAN_ROWS['ranged-30-unlock'] as { steps: { text: string }[] }).steps[0]!.text],
      presetConfig: { position: { x: 2945, z: 3369, level: 0 }, skills: { Ranged: 1, Hitpoints: 99, Attack: 99, Strength: 99, Defence: 99 },
        bank: [{ id: 995, count: 1000 }, { id: 841, count: 1 }, { id: 882, count: arrows }, { id: 333, count: 10 }] },
      pass: (s: string) => /ok=1 failed=0/.test(s) && /"targetMet":true/.test(s) }) as BenchCase),
    // Digsite from the Tourist Trap end (3306,3112) with the ropes banked: the sweep alone, or the tourist-trap row's
    // weapon step first (plan-stages.ts FIRE_MELEE_WEAPON_STEP, Zeke's mithril scimitar in Al Kharid). The weapon step's
    // ticks plus the staged ticks against the sweep alone are the weapon's path cost.
    ...([['none', ''], ['zeke', 'scripts/aio-market.ts ITEMS=^Mithril.scimitar$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zeke 1500']] as const)
      .map(([weapon, step]) => ({
        key: `extra:dig-from-trap-end-${weapon}`, script: 'scripts/chain.ts', preset: 'quest_dig', timeoutMs: 900_000,
        scriptArgs: [...(step ? [step] : []), 'scripts/aio-quester.ts sweep dig'],
        presetConfig: { ...PRESETS.quest_dig!, position: { x: 3306, z: 3112, level: 0 }, inventory: [],
          bank: [...(PRESETS.quest_dig!.inventory ?? []), { id: 995, count: 25000 }] },
        pass: (s: string) => new RegExp(`ok=${step ? 2 : 1} failed=0`).test(s) && /MILESTONE quest-sweep dig staged at \{.*"ticks":\d+\}/.test(s)
          && (!step || /boughtTotal=1 bankedTotal=1 /.test(s)),
      }) as BenchCase),
    // The quest sweep at that state from the Ardougne south bank (the walker has no route from the Grand Tree bank on
    // level 1): it packs no blood runes and no prayer potion (melee at
    // Strength 83, FIRE_MELEE_STRENGTH), the bronze sword from the bank and the coins for the gnome food.
    { key: 'extra:ironman-mm-melee', offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm', scriptArgs: ['sweep', 'mm'], timeoutMs: 900_000,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: IRONMAN_MM_SKILLS, varps: { 111: 9, 150: 160 }, inventory: [], equipment: [],
        bank: [{ id: 1277, count: 1 }, { id: 2357, count: 1 }, { id: 1759, count: 1 }, { id: 995, count: 2060 }] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_FIRE_MELEE /m.test(s) && /^NOTE demon down after \d+ ticks casts=0 melee=[1-9]/m.test(s) },
    // The whole quest from preset quest_mm's start at that state: the gold bar, the ball of wool and 2,000 coins for the
    // Gnome Waiter's battas and crunchies; no runes, no prayer potions, no food, no antipoison.
    { key: 'extra:ironman-mm-direct', offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm', scriptArgs: ['mm'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_mm!, skills: IRONMAN_MM_SKILLS, equipment: [{ id: 1277, count: 1, slot: 3 }],
        inventory: [{ id: 2357, count: 1 }, { id: 1759, count: 1 }, { id: 995, count: 2000 }] },
      pass: (s: string) => ok(s) && /^NOTE meals bought [1-9]/m.test(s) && /^NOTE demon down after \d+ ticks casts=0 melee=[1-9]/m.test(s) },
    // Two parts of that quest at that state, each with the patrol trace (MM_TRACE): the Ape Atoll landing to the first
    // knockout and the jail lock (stage 80), and the monkey child's garden from 2746,2800 to the talisman (stage 108).
    { key: 'extra:ironman-mm-jail', offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm_s70', scriptArgs: ['mm', 'MM_FROM=70', 'MM_STOP=80', 'MM_TRACE=1'], timeoutMs: 300_000,
      presetConfig: { ...PRESETS.quest_mm_s70!, skills: IRONMAN_MM_SKILLS, equipment: [{ id: 1277, count: 1, slot: 3 }],
        inventory: [{ id: 4004, count: 1 }, ...Array.from({ length: 10 }, () => ({ id: 2227, count: 1 }))] },
      pass: (s: string) => ok(s) && /^NOTE jail1 out at \d+ wait=\d+/m.test(s) },
    { key: 'extra:ironman-mm-garden', offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm_s107', scriptArgs: ['mm', 'MM_FROM=107', 'MM_STOP=108', 'MM_TRACE=1'], timeoutMs: 300_000,
      presetConfig: { ...PRESETS.quest_mm_s107!, skills: IRONMAN_MM_SKILLS },
      pass: (s: string) => ok(s) && /^NOTE child done /m.test(s) },
    // Beside Zooknock after the amulet half with 8 meals, as the thin rehearsal seeds left him: the return fills the pack at
    // the Grand Tree bank, and the second tunnel walk ends with food (stage 110).
    { key: 'extra:mm-village-food', solo: true, offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm_s100', scriptArgs: ['mm', 'MM_FROM=100', 'MM_STOP=110'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_mm_s100!, skills: MM_VARROCK_SKILLS, equipment: [{ id: 1329, count: 1, slot: 3 }],
        inventory: [[4004, 1], [4007, 1], [4020, 1], [1759, 1], [563, 20], [556, 100], [557, 20], [554, 10], [995, 3000]].map(([id, count]) => ({ id: id!, count: count! }))
          .concat(Array.from({ length: 8 }, () => ({ id: 329, count: 1 }))),
        bank: [{ id: 329, count: 34 }, { id: 333, count: 31 }] },
      pass: (s: string) => ok(s) && /^NOTE restock from bank: .* meals=1[2-9] /m.test(s) },
    // Out of the trapdoor room above the temple's fire room, up the rope to a random tile between three 2x2 guards.
    { key: 'extra:ironman-mm-temple', offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm_s105', scriptArgs: ['mm', 'MM_FROM=105', 'MM_STOP=107'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_mm_s105!, skills: MM_VARROCK_SKILLS, equipment: [{ id: 1329, count: 1, slot: 3 }],
        inventory: [...MM_VARROCK_PACK.filter(i => i.id !== 563), { id: 563, count: 2 }] },
      pass: ok },
    // A stopped quest that goes on from its journal (no MM_FROM). varrock: live HaggisAgain, logged out in Varrock after
    // the temple with this pack and bank, to the end of the quest. The others stop after the first milestone that the
    // resume adds: before the hangar puzzle, before the first jail, before Zooknock with the dentures and the mould, in the village with the
    // greegree, on the mainland with Awowogei's mission, outside the zoo
    // with the monkey, and with the sigil.
    ...([
      ['varrock', PRESETS.quest_mm_s105!, MM_VARROCK_PACK, MM_VARROCK_BANK, VARROCK_TELEPORT, undefined, 107],
      ['hangar', PRESETS.quest_mm_s40!, [4004, ...MM_MEALS], MM_VARROCK_BANK, VARROCK_TELEPORT, 50, 40],
      ['landing', PRESETS.quest_mm_s70!, [4004, ...MM_MEALS], [], { x: 2801, z: 2707, level: 0 }, 80, 70],
      ['zooknock', PRESETS.quest_mm_s90!, [4006, 4020, ...MM_MEALS], MM_VARROCK_BANK, VARROCK_TELEPORT, 100, 90],
      ['greegree', PRESETS.quest_mm_s110!, [4031, 4021, ...MM_MEALS], MM_VARROCK_BANK, VARROCK_TELEPORT, 115, 110],
      ['mission', PRESETS.quest_mm_s115!, [4031, 4021, ...MM_MEALS], MM_VARROCK_BANK, VARROCK_TELEPORT, 120, 115],
      ['captive', PRESETS.quest_mm_s115!, [4033, 4031, 4021, ...MM_MEALS], MM_VARROCK_BANK, { x: 2604, z: 3280, level: 0 }, 120, 115],
      ['sigil', PRESETS.quest_mm_s130!, [4035, 4031, 4021, ...MM_MEALS], MM_VARROCK_BANK, VARROCK_TELEPORT, undefined, 120],
    ] as const).map(([name, preset, pack, bank, position, stop, from]) => ({
      key: `extra:ironman-mm-resume-${name}`, offlineWait: true, script: 'scripts/aio-quester.ts', preset: 'quest_mm_s105', timeoutMs: 900_000,
      scriptArgs: ['mm', ...(stop ? [`MM_STOP=${stop}`] : [])],
      presetConfig: { ...preset, position, skills: MM_VARROCK_SKILLS, equipment: [{ id: 1329, count: 1, slot: 3 }], bank: [...bank],
        inventory: pack.map(i => typeof i === 'number' ? { id: i, count: 1 } : { ...i }) },
      pass: (s: string) => ok(s) && new RegExp(`^MM_RESUME \\{"from":${from},`, 'm').test(s),
    }) as BenchCase),
    // From Awowogei to the zoo. Collect the monkey and get the minder to let the player out.
    { key: 'extra:ironman-mm-zoo', script: 'scripts/aio-quester.ts', preset: 'quest_mm_s115', scriptArgs: ['mm', 'MM_FROM=115', 'MM_STOP=117'], timeoutMs: 90_000,
      presetConfig: { ...PRESETS.quest_mm_s115!, skills: IRONMAN_MM_SKILLS },
      pass: (s: string) => ok(s) && /^MILESTONE zoo /m.test(s) && /stopped outside zoo cage/.test(s)
        && !/do not have enough .*runes to cast/i.test(s) },
    // The sigil beside Garkor (2805,2762) and the elder guards with the greegree worn and the staff in the pack: the bot
    // stays a monkey until the battle zone and wields the staff there.
    { key: 'extra:ironman-mm-sigil', script: 'scripts/aio-quester.ts', preset: 'quest_mm_s130', scriptArgs: ['mm', 'MM_FROM=130'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_mm_s130!, position: { x: 2806, z: 2764, level: 0 }, skills: IRONMAN_MM_SKILLS, equipment: [{ id: 4031, count: 1, slot: 3 }],
        inventory: [{ id: 4035, count: 1 }, { id: 1387, count: 1 }] },
      pass: (s: string) => ok(s) && /^NOTE battle wield 1387 at \d+/m.test(s) && /^NOTE demon down after \d+ ticks casts=0 melee=[1-9]/m.test(s) },
    // Biohazard stopped after the chemist (%biohazard 12, varp 68), which the sweep refused: "Biohazard journal stage 12
    // has no resume from the start tile". boys: the errand boys hold the vials (%bioerrand 69 = 126, every given and
    // correct bit, quest_biohazard.constant:14-19), the sample and the touch paper in the pack at Rimmington. vials: the
    // pack holds the three vials. elena: the boys hold the vials, the sample is lost, at the East Ardougne north bank
    // with 3 sharks banked (the sweep stages 3 meals for the fight); the sweep stages in Elena's house, she replaces the
    // sample and the vials, and each boy keeps his own vial.
    ...([
      ['boys', { 69: 126 }, [418, 419], { x: 2933, z: 3216, level: 0 }, /^QUEST_SWEEP_RESUME \{[^\n]*"stage":12[^\n]*"inPlace":true/m],
      ['vials', {}, [415, 416, 417, 418, 419], { x: 2933, z: 3216, level: 0 }, /^QUEST_SWEEP_RESUME \{[^\n]*"stage":12[^\n]*"inPlace":true/m],
      ['elena', { 69: 126 }, [419], { x: 2615, z: 3332, level: 0 }, /^QUEST_SWEEP_RESUME \{"quest":"biohazard","stage":12,"spent":\[\],"from":12,"held":\[419\],"extra":\[\]\}$/m],
    ] as const).map(([name, bits, add, position, resumed]) => ({
      key: `extra:sweep-biohazard-resume-12-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_biohazard', scriptArgs: ['sweep', 'biohazard'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_biohazard!, position, varps: { ...PRESETS.quest_biohazard!.varps, 68: 12, ...bits },
        inventory: [...PRESETS.quest_biohazard!.inventory!, ...add.map(id => ({ id, count: 1 }))], ...(name === 'elena' ? { bank: [{ id: 385, count: 3 }] } : {}) },
      pass: (s: string) => ok(s) && resumed.test(s) && /^MILESTONE vials /m.test(s) && /^MILESTONE 14 /m.test(s)
        && (name === 'elena') === /^MILESTONE sarim /m.test(s) } as BenchCase)),
    // Biohazard at the inn with the vials and no gown: the script buys the gown and the robe at the fancy dress shop and
    // goes on to Guidor.
    { key: 'extra:biohazard-gown-shop', script: 'scripts/aio-quester.ts', preset: 'quest_biohazard', scriptArgs: ['biohazard', 'BH_FROM=12'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_biohazard!, position: { x: 3271, z: 3390, level: 0 }, varps: { ...PRESETS.quest_biohazard!.varps, 68: 12 },
        equipment: PRESETS.quest_biohazard!.equipment!.filter(i => i.id !== 426 && i.id !== 428),
        inventory: [...PRESETS.quest_biohazard!.inventory!.filter(i => i.id !== 426 && i.id !== 428), ...[415, 416, 417, 418, 419].map(id => ({ id, count: 1 })), { id: 995, count: 20 }] },
      pass: s => ok(s) && /^SHOP_SEEN \{[^\n]*"fancy-clothes-store"/m.test(s) && /^MILESTONE 14 /m.test(s) },
    // Biohazard from Yanille at Magic 93 with 0 and 4 Law runes owned: live HaggisBTW plan-52, where other players empty
    // the Magic Guild shelf. Without laws the quest walks.
    ...[0, 4].map(laws => ({ key: `extra:sweep-biohazard-laws-${laws}`, script: 'scripts/aio-quester.ts', preset: 'quest_biohazard', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'biohazard', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_biohazard!, position: { x: 2590, z: 3088, level: 0 }, skills: { ...PRESETS.quest_biohazard!.skills, Magic: 93, Ranged: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 },
        inventory: [{ id: 1387, count: 1 }, { id: 555, count: 4 }, { id: 995, count: 660 }],
        bank: [{ id: 555, count: 54 }, { id: 556, count: 200 }, { id: 558, count: 80 }, { id: 995, count: 4714 }, { id: 385, count: 10 }, { id: 426, count: 1 }, { id: 428, count: 1 }, ...(laws ? [{ id: 563, count: laws }] : [])] },
      pass: (s: string) => ok(s) && !/wait_offline=/.test(s) && !/^QUEST_SWEEP_BUY \{"item":563/m.test(s) } as BenchCase)),
    { key: 'extra:biohazard-step7-kilron', script: 'scripts/aio-quester.ts', preset: 'quest_biohazard', scriptArgs: ['biohazard'],
      pass: s => ok(s) && /^QUEST_EXIT \{"label":"kilron ladder","at":\{"x":25(59|6\d)/m.test(s) && !/^QUEST_TELEPORT \{[^\n]*ardougne teleport 1/m.test(s),
      timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_biohazard!, position: { x: 2555, z: 3324, level: 0 }, coins: 300, varps: { ...PRESETS.quest_biohazard!.varps, 68: 7 },
        equipment: [...PRESETS.quest_biohazard!.equipment!.filter(item => item.slot !== 4), { id: 430, count: 1, slot: 4 }],
        inventory: [{ id: 426, count: 1 }, { id: 428, count: 1 }, { id: 420, count: 1 }, { id: 423, count: 1 }, { id: 563, count: 4 }, { id: 379, count: 1 }, { id: 379, count: 1 }] } },
    // The fight alone, from the beach of Crandor, with the route's skills, weapon and meals. A click on a moving Elvarg can end behind
    // the skull at 2848,9634, where she only breathes fire.
    ...([['', { x: 2851, z: 3235, level: 0 }], ['-skull', { x: 2849, z: 9634, level: 0 }]] as const).map(([name, position]) => ({ key: `extra:elvarg-fight${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_dragon_s15', scriptArgs: ['dragon', 'DS_FROM=15'], timeoutMs: 180_000,
      presetConfig: { position, varps: PRESETS.quest_dragon_s15!.varps,
        skills: { Attack: 99, Strength: 99, Defence: 94, Prayer: 43, Hitpoints: 99, Magic: 69 },
        equipment: [{ id: 1540, count: 1, slot: 5 }, { id: 1329, count: 1, slot: 3 }],
        inventory: [...Array.from({ length: 14 }, () => ({ id: 329, count: 1 })), { id: 563, count: 1 }, { id: 556, count: 5 }] },
      pass: (s: string) => ok(s) && /^MILESTONE 16 /m.test(s) && !/^HP_FLOOR (?:escape|dead)/m.test(s) }) as BenchCase),
    { key: 'extra:elvarg-escape', script: 'scripts/measure/elvarg-escape.ts', preset: 'quest_dragon_s15', scriptArgs: [], timeoutMs: 90_000,
      presetConfig: { position: { x: 2849, z: 9634, level: 0 }, varps: PRESETS.quest_dragon_s15!.varps,
        skills: { Attack: 1, Strength: 1, Defence: 1, Prayer: 47, Hitpoints: 99 },
        equipment: [{ id: 1540, count: 1, slot: 5 }], inventory: [{ id: 1891, count: 1 }, { id: 2309, count: 1 }] },
      pass: s => loggedOutOnce(s) && !/^(?:DEATH|HP_FLOOR dead|RESULT fail)/m.test(s) &&
        /^HP_FLOOR escape hp=[1-9]\d?\/99 .* food=2 refusedEats=0 by=Elvarg#742 at=/m.test(s) &&
        /^RESULT ok Elvarg hp=[1-9]\d* pos=2833,3257 stop=hp-floor .* escape=lair-rope /m.test(s) },
    EARLY_DRAGON_CASE,
    { ...EARLY_DRAGON_CASE, key: 'extra:dragon-post-mm-return', scriptArgs: ['dragon', 'DS_RETURN=varrock'], pass: earlyDragonReturnPass,
      presetConfig: { ...EARLY_DRAGON_CASE.presetConfig!, inventory: [...EARLY_DRAGON_CASE.presetConfig!.inventory!, { id: 554, count: 1 }] } },
    ...([['tele', [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }], []], ['walk', [], []], ['pack', [], [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }]]] as const).map(([mode, runes, pack]) =>
      ({ key: `extra:sweep-doric-draynor-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_doric', scriptArgs: ['sweep', 'doric'], pass: ok,
        presetConfig: { ...PRESETS.quest_doric!, position: { x: 3092, z: 3243, level: 0 }, inventory: [...pack], skills: { Magic: 59 },
          bank: [{ id: 434, count: 6 }, { id: 436, count: 4 }, { id: 440, count: 2 }, ...runes] } } as BenchCase)),
    // The Iron Man row dorics-quest at its live state: Mining 1, a bronze pickaxe, the Draynor bank. `knife` holds the knife and
    // one log that cooks-assistant and fm-30-unlock leave, so each ore rolls every 3 ticks and not every 8 (knife-reset.ts).
    ...([['plain', []], ['knife', [{ id: 946, count: 1 }, { id: 1511, count: 1 }]]] as const).map(([mode, trick]) =>
      ({ key: `extra:sweep-doric-fresh-${mode}`, script: 'scripts/aio-quester.ts', preset: 'quest_doric', scriptArgs: ['sweep', 'doric'], pass: ok, timeoutMs: 600_000,
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, varps: PRESETS.quest_doric!.varps, equipment: [],
          skills: { Attack: 1, Strength: 1, Defence: 1, Hitpoints: 10, Ranged: 1, Prayer: 15, Magic: 1, Cooking: 10, Woodcutting: 8, Fletching: 1, Fishing: 1, Firemaking: 31, Crafting: 1, Smithing: 1, Mining: 1, Herblore: 1, Agility: 1, Thieving: 1, Runecraft: 1 },
          inventory: [{ id: 1265, count: 1 }, { id: 590, count: 1 }, ...trick], bank: [{ id: 995, count: 25 }] } } as BenchCase)),
    // Ironman row watchtower at the planner's levels for its step (ironman-cli --json: Attack 99, Strength 83,
    // Hitpoints 73, Defence 1, Magic 44, Mining 64, Herblore 28, Thieving 99, Agility 68, Prayer 47, Smithing 87,
    // Crafting 22): the kit of quest_itwatchtower, a mithril scimitar from a shop, no armour at Defence 1, no
    // anti-dragon shield before Dragon Slayer, and 8 stolen cakes in place of lobsters at Fishing 1.
    { key: 'extra:watchtower-strict-levels', script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['itwatchtower'], pass: ok, timeoutMs: 900_000,
      known: 'at Defence 1 with cakes the island ogres take all the food at every seed (hosted runs 47459490547 to 47460491579); the planner row waits for Dragon Slayer, extra:watchtower-strict-after-dragon passes',
      presetConfig: { ...PRESETS.quest_itwatchtower!,
        skills: { Attack: 99, Strength: 83, Hitpoints: 73, Defence: 1, Magic: 44, Mining: 64, Herblore: 28, Thieving: 99, Agility: 68, Prayer: 47, Smithing: 87, Crafting: 22 },
        equipment: [{ id: 1329, count: 1, slot: 3 }],
        inventory: [...PRESETS.quest_itwatchtower!.inventory!.filter(i => i.id !== 379), ...Array.from({ length: 8 }, () => ({ id: 1891, count: 1 }))] } },
    // The same kit after Dragon Slayer (the planner's state then: Attack, Strength, Defence and Hitpoints 99, Prayer 81,
    // Magic 87, Agility 82), with the anti-dragon shield Dragon Slayer gives. At Defence 1 the ogres took all the food
    // at every seed (hosted runs 47459815738, 47460121264, 47460491579).
    { key: 'extra:watchtower-strict-after-dragon', script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['itwatchtower'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_itwatchtower!,
        skills: { Attack: 99, Strength: 99, Hitpoints: 99, Defence: 99, Magic: 87, Mining: 64, Herblore: 28, Thieving: 99, Agility: 82, Prayer: 81, Smithing: 87, Crafting: 22 },
        equipment: [{ id: 1329, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [...PRESETS.quest_itwatchtower!.inventory!.filter(i => i.id !== 379), ...Array.from({ length: 8 }, () => ({ id: 1891, count: 1 }))] } },
    // Direct runs stopped between the relic and the lever (quest-itwatchtower.ts gates each block on its stage;
    // watchtower-prep.ts stages the banked quest items first). Before, the script refused: "Watch Tower journal stage N
    // has no resume". 4: the relic given, Grew's crystal held. 7: the skavid map, the mad skavid's crystal, a nightshade,
    // the east gate paid (%gutanoth_gold 214 = 2). 10: the map, the crystals and the magic ogre potion held. Each entry
    // to the enclave feeds the guard a nightshade, and the cave that gives the next one needs the map.
    ...([
      [4, [2380], [], (s: string) => s.includes('MILESTONE 6 ') && !s.includes('MILESTONE 3 ')],
      [7, [2376, 2380, 2381, 2398], [560, 2357], (s: string) => s.includes('MILESTONE 8 ') && !s.includes('MILESTONE skavid ')],
      [10, [2376, 2380, 2381, 2395], [560, 2357, 249, 227, 2391, 247], (s: string) => s.includes('MILESTONE 11 ') && !s.includes('MILESTONE 8 ')],
    ] as const).map(([stage, add, spent, steps]) => ({
      key: `extra:watchtower-resume-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['itwatchtower'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_itwatchtower!,
        varps: { ...PRESETS.quest_itwatchtower!.varps, 212: stage, ...(stage >= 7 ? { 214: 2 } : {}) },
        inventory: [...PRESETS.quest_itwatchtower!.inventory!.filter(i => !(spent as readonly number[]).includes(i.id) && i.id !== 536), ...add.map(id => ({ id, count: 1 }))] },
      pass: (s: string) => ok(s) && s.includes(`WT_FROM ${stage} `) && steps(s) } as BenchCase)),
    // A run stopped at Toban for want of a dragon bone (live IronHaggis plan-63): %itwatchtower 2 (varp 212) with Og,
    // Grew and Toban asked (%itwatchtower_bits 213: bits 1, 3, 5 = 42), Toban's key and a dragon bone held. The script
    // reads the journal, skips the wizard, Og's key and Grew's first talk, and uses the bone on Toban.
    { key: 'extra:watchtower-resume-ogre-tasks', script: 'scripts/aio-quester.ts', preset: 'quest_itwatchtower', scriptArgs: ['itwatchtower'], timeoutMs: 900_000,
      pass: (s: string) => ok(s) && /WT_FROM 2 og=asked grew=asked toban=asked/.test(s),
      presetConfig: { ...PRESETS.quest_itwatchtower!,
        skills: { Attack: 99, Strength: 99, Hitpoints: 99, Defence: 99, Magic: 87, Mining: 64, Herblore: 28, Thieving: 99, Agility: 82, Prayer: 81, Smithing: 87, Crafting: 22 },
        equipment: [{ id: 1329, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        varps: { 212: 2, 213: 42 },
        inventory: [...PRESETS.quest_itwatchtower!.inventory!.filter(i => i.id !== 379), { id: 2378, count: 1 }, ...Array.from({ length: 7 }, () => ({ id: 1891, count: 1 }))] } },
    // The row again after a stop in mid-quest: the journal, and not the bank, says which prep steps still make an item.
    // crystals: the live stop of NotHaggis plan-51 beside the wizard, with the four crystals in the pack and no dragon
    // bone (Toban has it). banked: stage 7 with the rest of the kit in the bank, so the prep only stages it.
    // potion-lost: stage 10 with no magic potion, so the prep stages its parts and the script brews again.
    // The wizard takes the crystals only after 6 shaman kills (%itwatchtower_bits 213, bits 17-19; the ogre tasks, the
    // market and the skavid words below them are 130,038). The quests before Legends pay the row's 78 Quest Points.
    // Underground Pass (161) stays open, as in the plan: after it the King's messenger comes and gives his summons.
    ...([
      ['crystals', 10, 6, { x: 2548, z: 3117, level: 1 }, [[995, 1_500], [1265, 1], [2376, 1], [2380, 1], [2381, 1], [2382, 1], [2383, 1], [229, 1], [594, 1]], [],
        (s: string) => /^RESULT ok watchtower-prep resume: quest started, kit held/m.test(s)],
      ['banked', 7, 0, { x: 2655, z: 3283, level: 0 }, [], [[995, 2_000], [1275, 1], [249, 1], [227, 1], [2391, 1], [247, 1], [36, 1], [590, 1], [2376, 1], [2380, 1], [2381, 1], [2398, 1], [1891, 10]],
        (s: string) => /^RESULT ok watchtower-prep /m.test(s) && s.includes('MILESTONE 8 ')],
      ['potion-lost', 10, 0, { x: 2655, z: 3283, level: 0 }, [], [[995, 2_000], [1275, 1], [249, 1], [227, 1], [2391, 1], [247, 1], [36, 1], [590, 1], [2376, 1], [2380, 1], [2381, 1], [1891, 10]],
        (s: string) => /^RESULT ok watchtower-prep /m.test(s) && s.includes('MILESTONE 10 ') && s.includes('MILESTONE 11 ')],
    ] as const).map(([name, stage, kills, position, pack, bank, prep]) => ({
      key: `extra:watchtower-row-${name}`, script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_itwatchtower', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'watchtower'],
      presetConfig: { ...PRESETS.quest_itwatchtower!, position, coins: 0,
        skills: { ...Object.fromEntries(['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Mining', 'Smithing', 'Fishing', 'Cooking', 'Firemaking', 'Woodcutting', 'Crafting', 'Fletching', 'Thieving'].map(k => [k, 99])), Magic: 87, Herblore: 28, Agility: 82, Prayer: 81 },
        varps: { ...PRESETS.quest_legends!.varps, 161: 0, 212: stage, 213: 130_038 + (kills << 17), 214: 2 },
        equipment: [{ id: 1329, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [...pack.map(([id, count]) => ({ id, count })), ...Array.from({ length: pack.length ? 10 : 0 }, () => ({ id: 329, count: 1 }))],
        bank: [...bank, [861, 1], [563, 32], [556, 300], [555, 100], [557, 100], [554, 100]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => (s.match(new RegExp(`^PLAN_ROW_SKIP .*before journal stage ${stage}"`, 'gm')) ?? []).length === 4 && prep(s)
        && /^PLAN_ROW_STEP .* itwatchtower","result":"RESULT ok/m.test(s) && /^PLAN_ROW_DONE /m.test(s) } as BenchCase)),
    // Live FastHaggis plan-61 stopped at the Ardougne ship with the quest started (stage 1) and the notes and the machete
    // banked by the next prep: the run sails from Ardougne and never asks the guards, who only nod by then.
    { key: 'extra:legends-started-notes', script: 'scripts/aio-quester.ts', preset: 'quest_legends',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=A'], timeoutMs: 600_000,
      pass: (s: string) => ok(s) && !/^MILESTONE gate /m.test(s) && /^MILESTONE shilo /m.test(s),
      presetConfig: { ...PRESETS.quest_legends!, position: { level: 0, x: 2945, z: 3368 }, skills: { ...LEGENDS_PLANNER_LEVELS }, inventory: [],
        // The coins and laws of live FastHaggis: the Magic Guild shop must leave the fare of the ship.
        bank: [...LEGENDS_STRICT_BANK.map(i => i.id === LEGENDS_ITEMS.coins ? { ...i, count: 719 } : i.id === LEGENDS_ITEMS.law ? { ...i, count: 2 } : i),
          { id: PRAYER_POTION_4, count: 3 }, { id: LEGENDS_ITEMS.map, count: 1 }, { id: LEGENDS_ITEMS.machete, count: 1 }],
        varps: { ...PRESETS.quest_legends!.varps, 139: 1 } } },
    // Live FastHaggis plan-61: stopped at the Shilo gem rocks at stage 8 with every gem but the ruby. The row's knight farm
    // leaves it in Ardougne with the ruby's price and the two laws of the rune wall, and the run buys the ruby there before
    // the B kit.
    { key: 'extra:legends-bowl-resume-ruby', script: 'scripts/aio-quester.ts', preset: 'quest_legends',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=B'], timeoutMs: 900_000,
      pass: (s: string) => ok(s) && s.includes('LEG_JOURNAL {"stage":8,"from":"B","env":"LEG_B_BOWL"') && /LEGENDS_GEM_SHOP .*"buy":\[1603\]/.test(s) && /^MILESTONE book /m.test(s),
      presetConfig: { ...PRESETS.quest_legends!, position: { level: 0, x: 2650, z: 3311 },
        skills: { ...LEGENDS_PLANNER_LEVELS, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Smithing: 99, Thieving: 99 },
        equipment: [{ id: 1731, count: 1, slot: 2 }, { id: 1231, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [1265, LEGENDS_ITEMS.axe, 715, 975, 1755, 1601, 1607, 1611, 716, 1609, 1613, 1605].map(id => ({ id, count: 1 })),
        bank: [[995, 2300], [563, 2], [556, 15], [555, 37], [557, 56], [558, 6], [554, 500], [566, 1], [2357, 2], [776, 1], [2347, 1], [1523, 1],
          [1329, 1], [567, 1], [564, 4], [139, 44], [954, 1], [227, 1], [333, 17], [329, 100], [257, 4], [231, 10]].map(([id, count]) => ({ id: id!, count: count! })),
        varps: { ...PRESETS.quest_legends!.varps, 139: 8, 140: 0b111 | 0b110000 } } },
    { key: 'extra:legends-strict', script: 'scripts/aio-quester.ts', preset: 'quest_legends',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TRAIN=Prayer,Prayer,Prayer,Herblore'], timeoutMs: 900_000,
      pass: (s: string) => {
        if (!ok(s)) return false;
        const line = s.match(/^RESULT ok\b.*$/m)?.[0] ?? '';
        const xp = Object.fromEntries((line.match(/\bxp=(\S+)/)?.[1] ?? '').split(',').filter(Boolean).map(p => p.split('=') as [string, string]));
        return Number(xp.prayer) >= 573_750 && Number(xp.herblore) >= 191_250 && /\"manual\":false/.test(s);
      },
      presetConfig: {
        ...PRESETS.quest_legends!,
        position: { level: 0, x: 2725, z: 3493 },
        skills: { ...LEGENDS_PLANNER_LEVELS },
        inventory: [],
        bank: [...LEGENDS_STRICT_BANK],
      } },
    // The wall runes come from the Magic Guild, one of each, and the druids for the ranarr come right after it. The fire runes
    // travel in the pack, so it holds the runes of a Fire Strike there. Without a lockpick in the bank the way from the guild
    // to the druids passes no bank. The case ends at the guild gate, where the pack or the bank must hold the mind rune.
    { key: 'extra:legends-wall-runes-bought', solo: true, script: 'scripts/aio-quester.ts', preset: 'quest_legends',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_PREP_ONLY=1'], timeoutMs: 900_000,
      pass: s => ok(s) && / gate=true .* mind=1\b/.test(s),
      presetConfig: {
        ...PRESETS.quest_legends!,
        position: { level: 0, x: 2725, z: 3493 },
        skills: { ...LEGENDS_PLANNER_LEVELS },
        inventory: [{ id: 554, count: 4 }],
        bank: [...LEGENDS_STRICT_BANK.filter(i => i.id !== LEGENDS_ITEMS.soul && i.id !== LEGENDS_ITEMS.mind && i.id !== LEGENDS_ITEMS.earth && i.id !== LEGENDS_ITEMS.lockpick),
            { id: LEGENDS_ITEMS.earth, count: 60 }, { id: 554, count: 80 }],
      } },
    // The Ironman account's restart before the first Nezikchened (LEG_B2=1): its own levels and worn kit (rune axe, iron
    // platebody, dragonfire shield) and its salmon, not the rune set and sharks of the other Legends cases.
    { key: 'extra:legends-b2-fight-iron-kit', script: 'scripts/aio-quester.ts', preset: 'quest_legends_b2',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_FROM=B', 'LEG_TO=B', 'LEG_B2=1'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_legends_b2!,
        skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 83, Magic: 82, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 68, Agility: 91, Thieving: 99 },
        equipment: [{ id: 1359, count: 1, slot: 3 }, { id: 1115, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }] } },
    // The final fight at the evil pole (LEG_D2=1: the totem held, Viyeldi killed) with the same Ironman levels and kit:
    // Nezikchened, San Tojalon, Irvig Senay, Ranalph Devere, Nezikchened, then the gilded totem from Gujuo. The
    // LEGENDS_FIGHT_PHASE lines time each NPC.
    { key: 'extra:legends-final-fight-iron-kit', script: 'scripts/aio-quester.ts', preset: 'quest_legends_d2',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_FROM=D', 'LEG_TO=D', 'LEG_D2=1'], pass: s => ok(s) && /LEGENDS_FIGHT_END \{"fight":"final"/.test(s), timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_legends_d2!,
        skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 83, Magic: 82, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 68, Agility: 91, Thieving: 99 },
        equipment: [{ id: 1359, count: 1, slot: 3 }, { id: 1115, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }],
        inventory: PRESETS.quest_legends_d2!.inventory!.filter(i => i.id !== 1359 && i.id !== 385).concat(Array.from({ length: 13 }, () => ({ id: 329, count: 1 }))) } },
    // The same two starts and the hand-in, with no LEG_FROM: a started quest reads the journal (legends-helpers.ts
    // legendsJournalStage) and starts the segment of its stage. Without the read, the run went back to segment A.
    { key: 'extra:legends-journal-resume-b2', script: 'scripts/aio-quester.ts', preset: 'quest_legends_b2',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=B'],
      pass: s => ok(s) && s.includes('LEG_JOURNAL {"stage":11,"from":"B","env":"LEG_B2"}'), timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_legends_b2!,
        skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 83, Magic: 82, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 68, Agility: 91, Thieving: 99 },
        equipment: [{ id: 1359, count: 1, slot: 3 }, { id: 1115, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }] } },
    { key: 'extra:legends-journal-resume-d2', script: 'scripts/aio-quester.ts', preset: 'quest_legends_d2',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=D'],
      pass: s => ok(s) && s.includes('LEG_JOURNAL {"stage":30,"from":"D","env":"LEG_D2"}') && /LEGENDS_FIGHT_END \{"fight":"final"/.test(s), timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_legends_d2!,
        skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 83, Magic: 82, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 68, Agility: 91, Thieving: 99 },
        equipment: [{ id: 1359, count: 1, slot: 3 }, { id: 1115, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }],
        inventory: PRESETS.quest_legends_d2!.inventory!.filter(i => i.id !== 1359 && i.id !== 385).concat(Array.from({ length: 13 }, () => ({ id: 329, count: 1 }))) } },
    { key: 'extra:legends-journal-resume-e', script: 'scripts/aio-quester.ts', preset: 'quest_legends_e', scriptArgs: ['legends', 'solo', 'LEG_SOLO=1'],
      timeoutMs: 600_000, pass: s => ok(s) && s.includes('LEG_JOURNAL {"stage":45,"from":"E","env":null}') && /^MILESTONE E /m.test(s) },
    // Live HaggisIron plan-61: a run stopped at the rune door (2780,9305) with no law rune left ("RESULT fail rune 563"),
    // the wall holding soul, mind, earth and one law (legends_bits 7-10, stage 10 bowl filled). The next run logs in there:
    // it leaves the trial cave by the quest locs (LEGENDS_CAVE_ESCAPE), takes the wall laws and the B kit at the Shilo
    // bank, and goes back to the wall, which takes the second law first (LEGENDS_WALL_RESUME placed 4).
    { key: 'extra:legends-wall-resume', script: 'scripts/aio-quester.ts', preset: 'quest_legends_c',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=B'], timeoutMs: 900_000,
      pass: (s: string) => ok(s) && /LEGENDS_CAVE_ESCAPE \{"step":"jagged"/.test(s) && /LEGENDS_WALL_RESUME \{"placed":4/.test(s) && /MILESTONE book\b/.test(s),
      presetConfig: QUEST_SWEEP_LEGENDS_WALL },
    // The same stop with no law anywhere, as live HaggisIron: the resume buys the wall laws at Lundail first
    // (LEGENDS_WALL_LAWS), with the coins in the bank. HaggisIron wore its Mithril scimitar (attackrate 4) and carried its
    // rune axe (attackrate 5), which the start bank takes: the Lundail trip keeps the worn scimitar for the webs and for
    // the fights after it (lundailSlashSource).
    { key: 'extra:legends-wall-resume-laws', script: 'scripts/aio-quester.ts', preset: 'quest_legends_c',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=B'], timeoutMs: 1_200_000,
      pass: (s: string) => ok(s) && /LEGENDS_WALL_LAWS \{"bank":0/.test(s) && /LEGENDS_WALL_RESUME \{"placed":4/.test(s) && /MILESTONE book\b/.test(s),
      presetConfig: { ...QUEST_SWEEP_LEGENDS_WALL,
        equipment: [{ id: 1329, count: 1, slot: 3 }, { id: 1115, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [...QUEST_SWEEP_LEGENDS_WALL.inventory, { id: 1359, count: 1 }],
        bank: [{ id: 995, count: 5000 }, { id: 329, count: 60 }, { id: 2434, count: 4 }] } },
    // The wall holds the soul and the mind rune, and teleports spent every earth rune: the wall burns the laws, so the resume
    // buys the earth rune at the Magic Guild and goes on.
    { key: 'extra:legends-wall-resume-rune', solo: true, script: 'scripts/aio-quester.ts', preset: 'quest_legends_c',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=B'], timeoutMs: 1_200_000,
      pass: (s: string) => ok(s) && /LEGENDS_WALL_SHORT .*"557":0/.test(s) && /LEGENDS_WALL_RESUME \{"placed":3/.test(s) && /MILESTONE book\b/.test(s),
      presetConfig: { ...QUEST_SWEEP_LEGENDS_WALL,
        varps: { ...QUEST_SWEEP_LEGENDS_WALL.varps, 140: 0b111 | 0b111000 | (0b0011 << 7) },
        inventory: [...QUEST_SWEEP_LEGENDS_WALL.inventory.slice(0, -1), { id: 563, count: 10 }],
        bank: [{ id: 995, count: 5000 }, { id: 563, count: 50 }, { id: 556, count: 25 }, { id: 555, count: 30 }, { id: 329, count: 60 }, { id: 2434, count: 4 }, { id: 1333, count: 1 }] } },
    ...legendsPrepCases(),
    ...legendsLostCases(),
    // Ironman row heroes-quest at the planner's levels for its step (ironman-cli --json: Attack, Strength, Defence,
    // Hitpoints, Fishing, Cooking, Woodcutting, Firemaking 99, Prayer 81, Magic 87, Crafting 82, Smithing 90, Agility 82,
    // Thieving 99, Mining 64, Herblore 48, Ranged 46). The kit stays the kit bench's; Magic XP / 862.5 counts the Fire
    // Blasts (34.5 XP x 25), the runes a strict account must bring. The Phoenix partner is the co-op account.
    { key: 'extra:hero-strict-levels', script: 'scripts/aio-quester.ts', preset: 'quest_hero', scriptArgs: ['hero'], pass: ok, timeoutMs: 900_000,
      companions: [{ suffix: 'p', preset: 'quest_hero_helper' }],
      presetConfig: { ...PRESETS.quest_hero!,
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Fishing: 99, Cooking: 99, Woodcutting: 99, Firemaking: 99, Prayer: 81, Magic: 87, Crafting: 82, Smithing: 90, Agility: 82, Thieving: 99, Mining: 64, Herblore: 48, Ranged: 46 } } },
    // The strict kit: no runes at all and no glory or prayer potions (no shop runes for the strict plan, since other bot
    // farms empty those shelves; the glory charges only at the Heroes' Guild). The Ice Queen and the Entrana firebird are
    // fought in melee and every teleport is walked (quest-hero.ts cast and tele).
    { key: 'extra:hero-strict-melee', script: 'scripts/aio-quester.ts', preset: 'quest_hero', scriptArgs: ['hero'], pass: ok, timeoutMs: 900_000,
      companions: [{ suffix: 'p', preset: 'quest_hero_helper' }],
      presetConfig: { ...PRESETS.quest_hero!,
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Fishing: 99, Cooking: 99, Woodcutting: 99, Firemaking: 99, Prayer: 81, Magic: 87, Crafting: 82, Smithing: 90, Agility: 82, Thieving: 99, Mining: 64, Herblore: 48, Ranged: 46 },
        inventory: PRESETS.quest_hero!.inventory!.filter(i => ![554, 555, 556, 560, 563, 1712, 2434].includes(i.id)) } },
    // The Heroes partner pre-stage (live-runner.ts PARTNER_PRESTAGE): from the Varrock bank to the arrow slit, then out.
    { key: 'extra:hero-helper-prep', script: 'scripts/generated/quest-hero.ts', preset: 'quest_hero_assist', scriptArgs: ['--prepare-helper'],
      timeoutMs: 600_000, pass: s => ok(s) && s.includes('hero-helper staged') && s.includes('sideRoom=1 key=1') },
    // The pair with a pre-staged partner: the helper skips its bank and its walk (phoenixAssist staged=true).
    { key: 'extra:hero-assist-staged', script: 'scripts/aio-quester.ts', preset: 'quest_hero', scriptArgs: ['hero'], timeoutMs: 900_000,
      companions: [{ suffix: 'p', preset: 'quest_hero_assist_staged' }],
      pass: s => ok(s) && s.includes('assist=true') && s.includes('staged=true') },
    // The staged partner with no law rune (live Mightyrod, plan-39-heroes-quest): after Grip it logs out at the arrow slit
    // and the main finishes (quest-hero.ts heroAssistExit).
    { key: 'extra:hero-assist-no-exit-runes', script: 'scripts/aio-quester.ts', preset: 'quest_hero', scriptArgs: ['hero'], timeoutMs: 900_000,
      companions: [{ suffix: 'p', preset: 'quest_hero_assist_staged', presetConfig: { ...PRESETS.quest_hero_assist_staged!,
        inventory: PRESETS.quest_hero_assist_staged!.inventory!.filter(i => i.id !== 563) } }],
      pass: s => ok(s) && s.includes('assist=true') && s.includes('exit=logout') },
    // The rerun of plan-39-heroes-quest: HaggisIron stopped in Scarface Pete's mansion at %heroquest 11 (varp 188) with
    // Grip's keys, its lava eel kit, black armour and ice gloves worn (its status file). The main goes on at the treasure
    // room (heroBlackArmPlan); the staged partner with no law rune sees grip-dead and logs out.
    { key: 'extra:hero-resume-mansion', script: 'scripts/aio-quester.ts', preset: 'quest_hero', scriptArgs: ['hero'], timeoutMs: 900_000,
      companions: [{ suffix: 'p', preset: 'quest_hero_assist_staged', presetConfig: { ...PRESETS.quest_hero_assist_staged!,
        inventory: PRESETS.quest_hero_assist_staged!.inventory!.filter(i => i.id !== 563) } }],
      presetConfig: { ...PRESETS.quest_hero!, position: { x: 2767, z: 3194, level: 0 }, coins: 161,
        varps: { ...PRESETS.quest_hero!.varps, 188: 11 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Fishing: 99, Cooking: 99, Woodcutting: 99, Firemaking: 99, Prayer: 81, Magic: 87, Crafting: 82, Smithing: 90, Agility: 82, Thieving: 99, Mining: 64, Herblore: 48, Ranged: 46 },
        equipment: [[1165, 0], [1125, 4], [1077, 7], [1580, 9]].map(([id, slot]) => ({ id: id!, count: 1, slot: slot! })),
        inventory: [[97, 1], [307, 1], [313, 25], [1586, 1], [1511, 1], [590, 1], [1588, 1], [1590, 1], [563, 6], [556, 44], [554, 7],
          ...Array.from({ length: 8 }, () => [329, 1])].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && s.includes('NOTE blackarm journal stage=11') && s.includes('exit=logout')
        && !/MILESTONE (start|katrine|grubor|misc key|grip keys) /.test(s) },
    // A death at %heroquest 11 before Grip's keys: the main comes by ship and goes in by Garv's door for the second time.
    { key: 'extra:hero-resume-mansion-died', notSolo: 'the partner stands in the side room of the mansion', script: 'scripts/aio-quester.ts', preset: 'quest_hero', scriptArgs: ['hero'], timeoutMs: 900_000,
      companions: [{ suffix: 'p', preset: 'quest_hero_assist_staged' }],
      presetConfig: { ...PRESETS.quest_hero!, position: { x: 2662, z: 3284, level: 0 }, coins: 400, varps: { ...PRESETS.quest_hero!.varps, 188: 11 },
        equipment: [[1165, 0], [1125, 4], [1077, 7], [1580, 9]].map(([id, slot]) => ({ id: id!, count: 1, slot: slot! })),
        inventory: [[307, 1], [313, 25], [97, 1], [1511, 1], [590, 1], [563, 8], [556, 44], [554, 11], [555, 9],
          ...Array.from({ length: 7 }, () => [329, 1])].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: s => ok(s) && s.includes('NOTE blackarm journal stage=11') && /plan=gripKill/.test(s) && /^MILESTONE grip keys /m.test(s) },
    // A partner left in the side room without its kit and without a law rune walks out the Phoenix way (side door, panel,
    // kitchen door: quest-hero.ts leaveKaramja), takes the customs ship with the coins of its pack (live Mightyrod held
    // 270), banks and stages again.
    { key: 'extra:hero-helper-prep-side-room', script: 'scripts/generated/quest-hero.ts', preset: 'quest_hero_assist', scriptArgs: ['--prepare-helper'],
      presetConfig: { ...PRESETS.quest_hero_assist!, position: { x: 2780, z: 3198, level: 0 }, coins: 270,
        varps: { ...PRESETS.quest_hero_assist!.varps, 188: 5 } },
      timeoutMs: 900_000,
      pass: s => ok(s) && s.includes('assist side room exit: cannot cast') && s.includes('sideRoom=1 key=1') },
    // The plan row heroes-quest through the live path (plan-row-live.ts: funding bank read, knight farm, hero-prep, quest)
    // from the end of flax-bowstrings at the Seers bank, with the staged partner. `no-air` is live NotHaggis's bank there
    // (STAGE_STATE plan-38-flax-bowstrings); `row-live` is live DeadHaggis's, whose Lundail trip had kept 117 air runes.
    // `few-airs` is live WeeHaggis's: its 26 airs pay the casts up to Gerrant, so it buys more at Betty (heroSarimAirs).
    // `full-pack` holds the 28 slots and the worn axe that thieve-knights leaves: the first unequip needs a deposit first.
    ...([['extra:hero-row-live', { 995: 1786, 563: 102, 554: 30, 556: 117 }],
      ['extra:hero-row-live-few-airs', { 995: 3294, 563: 41, 554: 35, 555: 10, 556: 26 }],
      ['extra:hero-row-live-no-air', { 995: 1746, 563: 84, 554: 28, 555: 2 }],
      ['extra:hero-row-live-full-pack', { 995: 30_000, 563: 102, 554: 30, 556: 117 }]] as const).map(([key, stacks]): BenchCase => ({
      key, script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_hero', timeoutMs: 1_200_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'heroes-quest'],
      companions: [{ suffix: 'p', preset: 'quest_hero_assist_staged' }],
      pass: s => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /RESULT ok qp=1 assist=true/.test(s)
        && (!key.endsWith('few-airs') || /HERO_SARIM_AIRS \{"want":\d+,"held":(?:9|1\d)/.test(s)),
      presetConfig: {
        // No Plague City (varp 165): the live accounts have no Ardougne Teleport at this row. Doric's Quest (31) and
        // Imp Catcher (160) are done, and with them the 62 quest points of the live accounts.
        varps: { ...Object.fromEntries(Object.entries(PRESETS.quest_hero!.varps ?? {}).filter(([id]) => id !== '165')), 31: 100, 160: 2 },
        position: { x: 2727, z: 3493, level: 0 }, coins: 0,
        equipment: key.endsWith('full-pack') ? [{ id: 1357, count: 1, slot: 3 }] : [],
        inventory: key.endsWith('full-pack') ? [995, ...Array.from({ length: 22 }, () => 333), 556, 329, 1607, 1607, 555].map(id => ({ id, count: 1 })) : [],
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 47, Prayer: 81, Magic: 67, Cooking: 99, Woodcutting: 99, Fletching: 40, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 91, Mining: 99, Herblore: 61, Agility: 82, Thieving: 99 },
        bank: [...Object.entries(stacks).map(([id, count]) => ({ id: Number(id), count })),
          ...[[1511, 3], [590, 1], [1265, 1], [1329, 1], [35, 1], [229, 1], [1590, 1], [329, 176], [333, 319], [772, 1]].map(([id, count]) => ({ id: id!, count: count! }))],
      },
    })),
    // A row after a death by a player: 1 hitpoint in Lumbridge with an empty pack (pvp_death_mark.rs2). The runner eats at the
    // bank first (plan-row-live.ts healStep). The laws and runes of the trip are in the bank and only a few
    // natures are short, so the row makes no trip to Lundail (lundail-laws.ts lundailTripPays). The
    // quests of the Legends preset give the 78 quest points that the stage checks after its last step.
    { key: 'extra:row-after-pvp-death', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_hero',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'magic-alch-lundail'],
      pass: s => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /RESULT ok eat-to-full hp 5\d of 50/.test(s) && !/WARN retreat/.test(s),
      presetConfig: {
        ...PRESETS.quest_hero!, varps: PRESETS.quest_legends!.varps, position: { x: 3221, z: 3218, level: 0 }, coins: 0, equipment: [], inventory: [{ id: 1329, count: 1 }, { id: 1580, count: 1 }],
        skills: { ...PRESETS.quest_hero!.skills, Hitpoints: 99, Magic: 95, Agility: 78 }, current: { Hitpoints: 1 },
        bank: [[995, 23124], [554, 70], [555, 100], [556, 200], [557, 15], [558, 1], [560, 24], [563, 107], [564, 14], [847, 261], [1387, 1], [329, 16], [333, 14]].map(([id, count]) => ({ id: id!, count: count! })),
      } },
    // The same with no food in the bank, for the entry after the death: the row eats cabbages at Fred's farm (plan-row-live.ts cabbageSteps).
    // Run it with --set IRONMAN_ROW_DEATH=lundail-laws, the note that the runner hands on (repeat-failure.ts ROW_DEATH_ENV).
    { key: 'extra:row-after-pvp-death-no-food', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_hero',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'magic-alch-lundail'],
      pass: s => /^PLAN_ROW_DONE /m.test(s) && /RESULT ok eat-to-full hp 2\d of 25/.test(s) && !/^DEATH at|WARN retreat|PLAN_ROW_NO_MEALS/m.test(s),
      presetConfig: {
        ...PRESETS.quest_hero!, varps: PRESETS.quest_legends!.varps, position: { x: 3221, z: 3218, level: 0 }, coins: 0, equipment: [], inventory: [{ id: 1329, count: 1 }, { id: 1580, count: 1 }],
        skills: { ...PRESETS.quest_hero!.skills, Hitpoints: 99, Magic: 95, Agility: 78 }, current: { Hitpoints: 1 },
        bank: [[995, 23124], [554, 70], [555, 100], [556, 200], [557, 15], [558, 1], [560, 24], [563, 107], [564, 14], [847, 261], [1387, 1]].map(([id, count]) => ({ id: id!, count: count! })),
      } },
    // The food of an account of the first rows after a death by a player: level 3, no coin, 1 of 10 Hitpoints.
    { key: 'extra:cabbages-after-death', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', solo: true, scriptArgs: ['foraging', 'spawn', '1965', '9', 'HOLD=1', 'TICKS=600'],
      presetConfig: { ...PRESETS.fresh_lumbridge!, position: { x: 3221, z: 3218, level: 0 }, coins: 0, equipment: [], inventory: [], bank: [], current: { Hitpoints: 1 } },
      pass: s => ok(s) && !/^DEATH at/m.test(s) },
    { key: 'extra:arrav-ready', script: 'scripts/aio-quester.ts', preset: 'quest_arrav', scriptArgs: ['arrav', 'ARRAV_HELPER_READY=1'],
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready' }],
      pass: s => ok(s) && s.includes('helperPrep=preset') && s.includes('helperDone=true') },
    { key: 'extra:arrav-helper', script: 'scripts/generated/quest-arrav.ts', preset: 'quest_arrav_helper', scriptArgs: ['--prepare-helper'],
      presetConfig: { ...PRESETS.quest_arrav_helper!, position: { x: 3185, z: 3436, level: 0 }, coins: 0,
        equipment: [], inventory: [], bank: [{ id: 995, count: 1000 }] },
      pass: s => ok(s) && s.includes('phoenix-ready half=1 key=1') && !s.includes('MILESTONE trade') },
    // Shield of Arrav from a started journal (quest-arrav.ts arravJournalStage). The row's bank-all step banked the main's
    // quest items, and the helper gave its key and half before (traded: %phoenixgang 9, nothing held). Before the
    // resume, the helper refused: "started without the key and the Phoenix half".
    ...([[3, [763]], [1, [759, 763]]] as const).map(([black, banked]) => ({
      key: `extra:arrav-resume-black-${black}`, script: 'scripts/aio-quester.ts', preset: 'quest_arrav', scriptArgs: ['arrav'],
      presetConfig: { ...PRESETS.quest_arrav!, position: { x: 3185, z: 3436, level: 0 }, varps: { ...PRESETS.quest_arrav!.varps, 145: black },
        bank: banked.map(id => ({ id, count: 1 })) },
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready',
        presetConfig: { ...PRESETS.quest_arrav_helper_ready!, inventory: [], varps: { ...PRESETS.quest_arrav_helper_ready!.varps, 146: 9 } } }],
      timeoutMs: 900_000,
      pass: (s: string) => ok(s) && s.includes(`ARRAV_RESUME {"black":${black},`) && s.includes('helperDone=true') && !s.includes('MILESTONE trade') } as BenchCase)),
    // A new helper trades beside the tramp, out of reach of the Mugger at the weapon store (quest-arrav.ts helperMeets). `1`
    // is a main that spoke to the tramp in a stage that failed there, with the helper where its flight ended.
    ...([0, 1] as const).map(black => ({
      key: `extra:arrav-weak-helper-black-${black}`, script: 'scripts/aio-quester.ts', preset: 'quest_arrav', scriptArgs: ['arrav', 'IRONMAN_ELIGIBLE=1'],
      presetConfig: { ...PRESETS.quest_arrav!, position: { x: 3185, z: 3436, level: 0 }, varps: { ...PRESETS.quest_arrav!.varps, 145: black } },
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready',
        presetConfig: { ...PRESETS.quest_arrav_staged!, position: black ? { x: 3228, z: 3389, level: 0 } : { x: 3251, z: 3386, level: 0 }, skills: { Hitpoints: 13 } } }],
      timeoutMs: 900_000,
      pass: (s: string) => ok(s) && s.includes('MILESTONE trade') && s.includes('helper=left helperDone=false') } as BenchCase)),
    // An Iron Man main (quest-arrav.ts helperClaimsReward): the helper logs out after the trade and the main claims alone.
    // `resume` is a main that already holds both halves of a helper whose Phoenix side is spent.
    { key: 'extra:arrav-ironman', script: 'scripts/aio-quester.ts', preset: 'quest_arrav', scriptArgs: ['arrav', 'ARRAV_HELPER_READY=1', 'IRONMAN_ELIGIBLE=1'],
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready' }],
      pass: s => ok(s) && s.includes('MILESTONE trade') && s.includes('HELPER_SETTLE LOGOUT logged-out') && s.includes('helper=left helperDone=false') },
    // The row from the Varrock west bank: the runes of one Varrock Teleport are in the bank (packCupboardCast).
    { key: 'extra:arrav-ironman-row', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_arrav', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-free-early'],
      presetConfig: { ...PRESETS.quest_arrav!, position: { x: 3185, z: 3436, level: 0 }, coins: 0, inventory: [{ id: 1351, count: 1 }],
        bank: [[995, 21_593], [563, 60], [556, 60], [554, 10]].map(([id, count]) => ({ id: id!, count: count! })) },
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready' }],
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) },
    { key: 'extra:arrav-ironman-resume', script: 'scripts/aio-quester.ts', preset: 'quest_arrav', scriptArgs: ['arrav', 'IRONMAN_ELIGIBLE=1'],
      presetConfig: { ...PRESETS.quest_arrav!, position: { x: 3185, z: 3436, level: 0 }, varps: { ...PRESETS.quest_arrav!.varps, 145: 3 },
        bank: [763, 765].map(id => ({ id, count: 1 })) },
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready',
        presetConfig: { ...PRESETS.quest_arrav_helper_ready!, inventory: [], varps: { ...PRESETS.quest_arrav_helper_ready!.varps, 146: 9 } } }],
      pass: s => ok(s) && s.includes('ARRAV_RESUME {"black":3,') && s.includes('helper=left helperDone=false') && !s.includes('MILESTONE trade') },
    // The whole plan-19 row from NotHaggis's restart state: logged out inside the Black Arm HQ with both halves in the
    // pack. The row's first step is a bank trip, so the walker needs the journal stage that opens blackarmdoor.
    { key: 'extra:arrav-ironman-hq-restart-row', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_arrav', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-free-early'],
      presetConfig: { ...PRESETS.quest_arrav!, position: { x: 3188, z: 3388, level: 0 }, varps: { ...PRESETS.quest_arrav!.varps, 145: 3 }, coins: 0,
        inventory: [759, 763, 765].map(id => ({ id, count: 1 })), bank: [{ id: 995, count: 21_593 }] },
      companions: [{ suffix: 'p', preset: 'quest_arrav_helper_ready',
        presetConfig: { ...PRESETS.quest_arrav_helper_ready!, inventory: [], varps: { ...PRESETS.quest_arrav_helper_ready!.varps, 146: 9 } } }],
      pass: (s: string) => /^WALK_JOURNAL_REPLAN .*"blackarmgang":3.*"ok":true/m.test(s) && /^PLAN_ROW_DONE /m.test(s) },
    // The helper's pre-stage after Baraek (%phoenixgang 4): it goes on at Straven, with no coins and no Reldo talk.
    { key: 'extra:arrav-helper-resume-phoenix-4', script: 'scripts/generated/quest-arrav.ts', preset: 'quest_arrav_helper', scriptArgs: ['--prepare-helper'],
      presetConfig: { ...PRESETS.quest_arrav_helper!, position: { x: 3218, z: 3434, level: 0 }, coins: 0, equipment: [], inventory: [],
        varps: { ...PRESETS.quest_arrav_helper!.varps, 146: 4 } },
      timeoutMs: 900_000,
      pass: s => ok(s) && s.includes('ARRAV_HELPER_RESUME {"phoenix":4,') && s.includes('phoenix-ready half=1 key=1') && !s.includes('MILESTONE h-reldo') },
    // A new helper account with the Tutorial Island pack and no food. ThirdLeg stopped its first fight with Jonny the Beard at
    // 5 of 11 hitpoints, bare-handed, with 25 air and 15 mind runes in the pack.
    { key: 'extra:arrav-helper-fresh', script: 'scripts/generated/quest-arrav.ts', preset: 'quest_arrav_helper', scriptArgs: ['--prepare-helper'],
      presetConfig: { ...PRESETS.quest_arrav_helper!, position: { x: 3218, z: 3434, level: 0 }, coins: 0, equipment: [], skills: { Hitpoints: 10 },
        inventory: [[1351, 1], [590, 1], [303, 1], [1925, 1], [1931, 1], [1265, 1], [1205, 1], [1277, 1], [1171, 1], [841, 1], [882, 25], [556, 25], [558, 15]].map(([id, count]) => ({ id: id!, count: count! })),
        varps: { 146: 4 } },
      timeoutMs: 900_000,
      pass: s => ok(s) && s.includes('MILESTONE h-report') && s.includes('phoenix-ready half=1 key=1') },
    // The same pre-stage as a live Iron Man stage runs it (live-runner.ts runPartnerPrestage): its own process, with the
    // Iron Man ground gate on every login. With no loot guard the helper took no pile, so mmtha0205 killed Jonny the
    // Beard three times in the plan-19 pre-stage and failed "jonny: no drop". openQuest attaches the guard
    // (loot/own-kill.ts guardGatedSession).
    { key: 'extra:arrav-helper-resume-phoenix-4-gated', script: 'scripts/aio-quester.ts', preset: 'quest_arrav_helper',
      scriptArgs: ['arrav', '--prepare-helper', 'IRONMAN_LIVE_STAGE=1'],
      presetConfig: { ...PRESETS.quest_arrav_helper!, position: { x: 3218, z: 3434, level: 0 }, coins: 0, equipment: [], inventory: [],
        varps: { ...PRESETS.quest_arrav_helper!.varps, 146: 4 } },
      timeoutMs: 900_000,
      pass: s => ok(s) && s.includes('OWN_KILL_LOOT_GUARD {"account"') && /^IRONMAN_GROUND_OP .*"id":761,"kind":"pickup"/m.test(s)
        && s.includes('phoenix-ready half=1 key=1') },
    { key: 'extra:direct-quest-cook', script: 'scripts/generated/quest-cook.ts', preset: 'quest_cook', scriptArgs: [], pass: s => ok(s) && s.includes('Cook flag=complete') },
    { key: 'extra:master-quest-cook', script: 'scripts/aio.ts', preset: 'quest_cook', scriptArgs: ['quester', 'sweep', 'cook'], pass: ok },
    // Late Cook's Assistant starting from East Varrock (end of family-crest) with teleports and banked empty containers.
    { key: 'extra:cook-late-sweep', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['sweep', 'cook'], timeoutMs: 600_000,
      presetConfig: {
        position: { x: 3278, z: 3402, level: 0 },
        skills: { Magic: 99, Cooking: 99, Hitpoints: 99 },
        coins: 500,
        inventory: [{ id: 563, count: 5 }, { id: 556, count: 5 }, { id: 557, count: 5 }, { id: 555, count: 5 }],
        bank: [{ id: 1925, count: 10 }, { id: 1931, count: 1 }],
      },
      pass: s => ok(s) && s.includes('Cook flag=complete') },
    // Witch's Potion from the Falador West bank with no eye of newt. On the way to Hetty, Betty is a detour of 0 tiles
    // and Jatix 118, so with no record the sweep buys at Betty. shop-seen-seed.ts writes a camped record for Betty's eye
    // of newt (2 of 30 opens stocked, the last 13 hours before the run): 14 expected misses at 12 ticks each put Jatix
    // first. The practice shelf is stocked: the case proves the choice, not a live tick saving.
    ...([['camped', 'scripts/measure/shop-seen-seed.ts bettys-magic-emporium 221 30 15 13', 'Jatix'], ['no-record', 'scripts/measure/shop-seen-seed.ts bettys-magic-emporium 221 0 15 13', 'Betty']] as const).map(([variant, seed, npc]) =>
      ({ key: `extra:sweep-hetty-newt-${variant}`, script: 'scripts/chain.ts', preset: 'quest_hetty', timeoutMs: 300_000,
        scriptArgs: [seed, 'scripts/aio-quester.ts sweep hetty'],
        presetConfig: { ...PRESETS.quest_hetty!, position: { x: 2947, z: 3368, level: 0 }, coins: 1000, inventory: PRESETS.quest_hetty!.inventory!.filter(i => i.id !== 221) },
        pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s)
          && new RegExp(`^ {2}\\| QUEST_SWEEP_BUY \\{"item":221,[^\\r\\n]*"npc":"${npc}",[^\\r\\n]*"after":1,`, 'm').test(s) } as BenchCase)),
    // The qp-troll-chain row (Death Plateau, Troll Stronghold, Eadgar's Ruse, Troll Romance) from the end of Regicide in East
    // Ardougne, with the kit that the bank of live DeadHaggis plan-55 held. The laws are 10 above those the row holds for
    // later rows (PLAN_ROW_RESERVE).
    { key: 'extra:troll-chain-row', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_death', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-troll-chain'],
      presetConfig: { ...PRESETS.quest_death!, position: { x: 2571, z: 3298, level: 0 }, inventory: [], equipment: [], coins: 0,
        skills: { ...PRESETS.quest_death!.skills, Prayer: 70 }, varps: { ...PRESETS.quest_death!.varps, 68: 16, 161: 10, 165: 30, 328: 15,
          5: 10, 26: 80, 76: 6, 107: 5, 112: 7, 116: 15, 147: 6, 175: 12, 188: 15, 192: 2, 197: 30, 212: 13, 293: 65, 347: 10 },
        bank: [[995, 15_060], [2309, 6], [333, 298], [329, 190], [2351, 118], [1511, 4], [1947, 10], [229, 2], [946, 2], [590, 1], [233, 1], [1925, 9], [28, 1], [1939, 1],
          [1351, 1], [1329, 1], [1387, 1], [207, 1], [563, 58], [556, 85], [555, 70], [557, 73], [554, 44]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && ['death', 'troll', 'eadgar', 'trolllove'].every((q) => new RegExp(`^MILESTONE quest-sweep ${q} staged `, 'm').test(s)) },
    // The same row from the bank of live WeeHaggis, which held no trout: the river step catches the 10 of Death Plateau.
    { key: 'extra:troll-chain-row-no-trout', script: 'scripts/ironman-live-run/run-module.ts', preset: 'quest_death', timeoutMs: 900_000,
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-troll-chain'],
      presetConfig: { ...PRESETS.quest_death!, position: { x: 2571, z: 3298, level: 0 }, inventory: [], equipment: [], coins: 0,
        skills: { ...PRESETS.quest_death!.skills, Prayer: 84, Fishing: 99, Cooking: 99, Firemaking: 99 }, varps: { ...PRESETS.quest_death!.varps, 68: 16, 161: 10, 165: 30, 328: 15,
          5: 10, 26: 80, 76: 6, 107: 5, 112: 7, 116: 15, 147: 6, 175: 12, 188: 15, 192: 2, 197: 30, 212: 13, 293: 65, 347: 10 },
        bank: [[995, 13_735], [309, 1], [946, 2], [1511, 4], [590, 1], [2351, 4], [1947, 10], [229, 2], [233, 1], [1925, 9], [28, 1], [1939, 1],
          [1351, 1], [1329, 1], [1387, 1], [207, 1], [563, 70], [556, 115], [555, 75], [557, 73], [554, 44]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /river-trout trout=1\d/.test(s) },
    // The rerun after the spiked boots stayed on Tenzing's floor (quest-death.ts spareBoots): the certificate stage (map 5)
    // with the spare climbing boots in the pack and iron bars in the bank. Dunstan puts new spikes on.
    { key: 'extra:death-spare-boots-rerun', script: 'scripts/aio-quester.ts', preset: 'quest_death', timeoutMs: 300_000,
      scriptArgs: ['sweep', 'death', 'SHOP=1', 'QUEST_CHAIN_NEXT=troll'],
      presetConfig: { ...PRESETS.quest_death!, position: { x: 2822, z: 3555, level: 0 }, coins: 0, varps: { ...PRESETS.quest_death!.varps, 314: 70, 315: 5 },
        inventory: [{ id: 3105, count: 1 }, { id: 3102, count: 1 }, ...Array.from({ length: 10 }, () => ({ id: 2309, count: 1 })), ...Array.from({ length: 10 }, () => ({ id: 333, count: 1 }))],
        bank: [{ id: 995, count: 15_000 }, { id: 2351, count: 117 }, { id: 563, count: 55 }, { id: 556, count: 74 }, { id: 555, count: 68 }] },
      pass: s => ok(s) && /^MILESTONE 100 /m.test(s) && /^QUEST_SWEEP_RESUME .*"stage":705/m.test(s) },
    { key: 'extra:ironman-death-ardougne', script: 'scripts/aio-quester.ts', preset: 'quest_death',
      // qp-troll-chain uses sweep('death') with the stage shop setting.
      scriptArgs: ['sweep', 'death', 'SHOP=1'], timeoutMs: 60_000,
      presetConfig: { ...PRESETS.quest_death!, position: { x: 2615, z: 3332, level: 0 }, coins: 15060,
        inventory: [], bank: [{ id: 333, count: 288 }, { id: 2351, count: 5 }] },
      pass: s => ok(s) && /^MILESTONE 100 /m.test(s)
          // Bought in the Stronghold and staged at Denulth: the account found its way out, by the gate or by a transport.
          && /^MILESTONE quest-sweep death staged at \{"x":2896,"z":3529,"level":0,/m.test(s) && !/^QUEST_SWEEP_GATE .*"ok":false/m.test(s)
          && /^QUEST_SWEEP_BUY .*"item":2028,.*"after":1,/m.test(s)
          && /^QUEST_SWEEP_BUY .*"item":2309,.*"after":10,/m.test(s)
          && /^QUEST_SWEEP_BUY .*"item":1905,.*"after":1,/m.test(s) },
    { key: 'extra:quest-death-from-upstairs', script: 'scripts/aio-quester.ts', preset: 'quest_death', scriptArgs: ['death'], timeoutMs: 900_000,
      pass: s => ok(s) && /QUEST_CORRIDOR_ROUTE \{[^\n]*"ok":true/.test(s),
      presetConfig: { ...PRESETS.quest_death!, position: { x: 2905, z: 3536, level: 1 } } },
    { key: 'extra:lostcity-pure-pray', script: 'scripts/aio-quester.ts', preset: 'quest_zanaris', scriptArgs: ['zanaris'], pass: lostCityKeepsBuild, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_zanaris!, skills: { ...kitSkills('pure-pray'), Woodcutting: 56, Crafting: 51 } } },
    { key: 'extra:priestperil-paterdomus-resume', script: 'scripts/aio-quester.ts', preset: 'quest_priestperil', scriptArgs: ['priestperil'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_priestperil!, position: { x: 3408, z: 3485, level: 0 }, varps: { ...PRESETS.quest_priestperil!.varps, 302: 1 } },
      pass: s => ok(s) && s.includes('NOTE priest in peril resumed at stage 1') && s.includes('qp=1') },
    // The iron key in the bank: the monument gives no second one (monuments.rs2), so the script takes it from the bank.
    { key: 'extra:priestperil-key-in-bank', script: 'scripts/aio-quester.ts', preset: 'quest_priestperil', scriptArgs: ['sweep', 'priestperil'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_priestperil!, varps: { ...PRESETS.quest_priestperil!.varps, 302: 5 },
        bank: [...(PRESETS.quest_priestperil!.bank ?? []), { id: 2945, count: 1 }, { id: 385, count: 5 }] },
      pass: s => ok(s) && s.includes('NOTE priest in peril resumed at stage 5') && s.includes('NOTE the iron key is in the bank') && s.includes('qp=1') },
    // A stage that stands before an open page ends at the stall limit, logged out, and plays again once.
    { key: 'extra:stall-rerun', script: 'scripts/measure/stall-rerun.ts', preset: 'quest_cook', scriptArgs: [], timeoutMs: 780_000, pass: ok },
    { key: 'extra:stall-rerun-twice', script: 'scripts/measure/stall-rerun.ts', preset: 'quest_cook', scriptArgs: ['50'], timeoutMs: 600_000, pass: ok },
    // Another player gets the kill of the temple guardian: the journal stays at stage 2 and the script fights again.
    { key: 'extra:priestperil-dog-rival', script: 'scripts/measure/guardian-rival.ts', preset: 'quest_priestperil', scriptArgs: ['{bot:b}'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_priestperil!, position: { x: 3405, z: 9906, level: 0 }, skills: { ...PRESETS.quest_priestperil!.skills, Strength: 1 }, varps: { ...PRESETS.quest_priestperil!.varps, 302: 2 } },
      companions: [{ suffix: 'b', preset: 'quest_priestperil', presetConfig: { ...PRESETS.quest_priestperil!, inventory: [], equipment: [], skills: { ...PRESETS.quest_priestperil!.skills, Strength: 10 }, position: { x: 3405, z: 9903, level: 0 }, varps: { ...PRESETS.quest_priestperil!.varps, 302: 2 } } }],
      pass: s => ok(s) && s.includes('MILESTONE rival kill') && s.includes('NOTE another player is near the temple guardian') && s.includes('qp=1') },
    // Another player stands beside an own demon in the same room (helpers.ts OWN_NPCS). The kill must come while that demon
    // still stands: a script that takes it for its own goes on until the server deletes it.
    { key: 'extra:grandtree-demon-rival', script: 'scripts/measure/guardian-rival.ts', preset: 'quest_grandtree_s120', scriptArgs: ['{bot:b}', 'demon', 'grandtree', 'GT_FROM=120'], timeoutMs: 900_000,
      companions: [{ suffix: 'b', preset: 'quest_grandtree_s120', presetConfig: { ...PRESETS.quest_grandtree_s120!, ...RIVAL_BODY, position: { x: 2487, z: 3465, level: 2 },
        varps: { ...PRESETS.quest_grandtree_s120!.varps, 150: 130 } } }], pass: killBesideRival },
    { key: 'extra:mm-demon-rival', script: 'scripts/measure/guardian-rival.ts', preset: 'quest_mm_s130', scriptArgs: ['{bot:b}', 'jungle', 'mm', 'MM_FROM=130'], timeoutMs: 900_000,
      // The hitpoints of the plan row (extra:mm-row-glider). With 37 and no food the walk over the atoll after the fight can kill.
      presetConfig: { ...mmDemonPreset(1277), skills: { ...IRONMAN_MM_SKILLS, Hitpoints: 76 } },
      companions: [{ suffix: 'b', preset: 'quest_mm_s130', presetConfig: { ...PRESETS.quest_mm_s130!, ...RIVAL_BODY, inventory: [{ id: 4035, count: 1 }, ...RIVAL_BODY.inventory] } }],
      pass: s => killBesideRival(s) && mmDemonPass(s) },
    { key: 'extra:zanaris-shamus-resume', script: 'scripts/aio-quester.ts', preset: 'quest_zanaris', scriptArgs: ['zanaris'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_zanaris!, varps: { ...PRESETS.quest_zanaris!.varps, 147: 1 } },
      pass: s => ok(s) && s.includes('NOTE lost city resumed at stage 1') && s.includes('qp=3') },
    // A session that ended beside the Dramen tree: the axe is worn and the spirit is not dead.
    { key: 'extra:zanaris-spirit-resume', script: 'scripts/aio-quester.ts', preset: 'quest_zanaris', scriptArgs: ['sweep', 'zanaris'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_zanaris!, position: { x: 2860, z: 9737, level: 0 }, varps: { ...PRESETS.quest_zanaris!.varps, 147: 2 },
        equipment: [...(PRESETS.quest_zanaris!.equipment ?? []).filter(i => i.slot !== 3), { id: 1351, count: 1, slot: 3 }] },
      pass: s => ok(s) && s.includes('NOTE lost city resumed at stage 2') && !s.includes('QUEST_SWEEP_BANK ') && s.includes('qp=3') },
    // A death took the Dramen staff at 5 or the branch at 4: from Lumbridge, and beside the tree with the axe and the knife.
    ...([['lost-staff', 5, { x: 3222, z: 3218, level: 0 }], ['lost-staff-dungeon', 5, { x: 2848, z: 9758, level: 0 }], ['lost-branch-dungeon', 4, { x: 2860, z: 9737, level: 0 }]] as const).map(([name, stage, position]): BenchCase => ({
      key: `extra:zanaris-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_zanaris', scriptArgs: ['sweep', 'zanaris'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_zanaris!, position, varps: { ...PRESETS.quest_zanaris!.varps, 147: stage },
        ...(position.z > 9000 ? { equipment: [...(PRESETS.quest_zanaris!.equipment ?? []).filter(i => i.slot !== 3), { id: 1351, count: 1, slot: 3 }] } : { bank: [{ id: 995, count: 2000 }] }) },
      pass: s => ok(s) && new RegExp(`^ZANARIS_BRANCH_AGAIN .*"stage":${stage}`, 'm').test(s) && s.includes('qp=3') })),
    ...VIKING_BUILDS.flatMap(kit => (['', 'draugen', 'thorvald'] as const).map(stage => {
      const preset = stage ? `quest_viking_${stage}` : 'quest_viking', before = levelsBeforeRoute(kit);
      return {
        key: `extra:viking-${kit}${stage ? `-${stage}` : ''}`, script: 'scripts/aio-quester.ts', preset, scriptArgs: ['viking'], pass: questKeepsBuild(kit, before), timeoutMs: 900_000,
        presetConfig: { ...PRESETS[preset]!, skills: { ...PRESETS[preset]!.skills, ...before } },
        ...(stage ? { known: `a stage of the quest: run it with --set VK_FROM=${stage}` } : {}),
      };
    })),
    ...(['upass', 'regicide'] as const).map(quest => {
      const preset = PRESETS[`quest_${quest}`]!, before = { ...levelsBeforeRoute('pure-hally'), ...(quest === 'regicide' ? { Attack: kitSkills('pure-hally').Attack! } : {}) };
      const sharks = (preset.inventory ?? []).filter(i => i.id === 385), rest = (preset.inventory ?? []).filter(i => i.id !== 385);
      const inventory = [...rest, ...(quest === 'upass' ? [...sharks.slice(2), { id: 2434, count: 1 }, { id: 2434, count: 1 }] : sharks), { id: 861, count: 1 }, { id: 892, count: RANGED_PACK }];
      return {
        key: `extra:${quest}-pure-hally`, script: 'scripts/aio-quester.ts', preset: `quest_${quest}`, scriptArgs: [quest], pass: questKeepsBuild('pure-hally', before), timeoutMs: 900_000,
        presetConfig: { ...preset, equipment: [], inventory, skills: hallyQuestSkills(quest) },
      };
    }),
    // Underground Pass with both hands occupied, a retained bow and low-tier food.
    // The four orbs and the three amulets must fit without relying on trap damage.
    { key: 'extra:sweep-upass-salmon', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], pass: ok, timeoutMs: 60_000,
      presetConfig: {
        ...PRESETS.quest_upass!, position: { x: 2615, z: 3332, level: 0 },
        skills: { ...PRESETS.quest_upass!.skills, Prayer: 77, Agility: 86, Herblore: 68, Runecraft: 63 },
        equipment: [[1153, 0], [426, 4], [428, 7], [2487, 9], [1385, 3], [1191, 5]].map(([id, slot]) => ({ id, slot, count: 1 })),
        inventory: [[995, 600], [555, 2], [423, 1], [1067, 1], [1115, 1], [373, 1], [373, 1], [373, 1], [430, 1], [425, 1]].map(([id, count]) => ({ id, count })),
        bank: [[884, 386], [590, 1], [1925, 14], [952, 1], [861, 1], [361, 2], [329, 200]].map(([id, count]) => ({ id, count })),
      } },
    // The melee weapon of the pass at the Iron Man's levels and kit: 7 to 9 fights (paladins, 3 demons, Kalrag).
    ...([['mithril-scimitar', 1329], ['adamant-sword', 1287]] as const).map(([name, weapon]) => ({
      key: `extra:sweep-upass-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], pass: ok, timeoutMs: 90_000,
      presetConfig: {
        ...PRESETS.quest_upass!, position: { x: 2615, z: 3332, level: 0 },
        skills: { ...PRESETS.quest_upass!.skills, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Magic: 93, Prayer: 82, Agility: 86, Herblore: 68, Runecraft: 1 },
        equipment: [[1731, 2], [weapon, 3], [426, 4], [1540, 5], [428, 7]].map(([id, slot]) => ({ id: id!, slot: slot!, count: 1 })),
        inventory: [[995, 6828]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[884, 50], [590, 1], [1925, 10], [952, 1], [861, 1], [329, 101]].map(([id, count]) => ({ id: id!, count: count! })),
      },
    })),
    // The kit of route chain run 50007666165 seed 9 before Underground Pass: 8 worn items and 15 salmon from the bank.
    // The temple needs 7 free slots after the robes go on, so the temple must eat or drop past 6 meals.
    { key: 'extra:sweep-upass-temple-space', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], pass: ok, timeoutMs: 90_000,
      presetConfig: {
        ...PRESETS.quest_upass!, position: { x: 2615, z: 3332, level: 0 },
        skills: { ...PRESETS.quest_upass!.skills, Prayer: 74, Magic: 96, Agility: 86, Herblore: 68, Runecraft: 1 },
        equipment: [[74, 0], [1478, 2], [1387, 3], [426, 4], [2890, 5], [428, 7], [1580, 9], [89, 10]].map(([id, slot]) => ({ id, slot, count: 1 })),
        inventory: [[995, 15634], [555, 2], [373, 1], [373, 1], [373, 1], [430, 1], [425, 1], [75, 1], [423, 1]].map(([id, count]) => ({ id, count })),
        bank: [[884, 624], [590, 1], [1925, 14], [952, 1], [861, 1], [329, 196], [333, 310]].map(([id, count]) => ({ id, count })),
      } },
    // Journal stages 2 to 9 after a stop inside the pass: the sweep hands over where the account stands
    // (packages/workers/src/quest/upass-resume.ts upassEntry), with no bank pass, and the quest completes.
    // %ibanmulti bits: 1-4 the doll parts, 5-8 the orbs, 9 the cat, 11 started, 14-16 the badges, 17 Koftik insane,
    // 18 the horn, 21 the brew poured, 22-31 the grid path (quest_upass.constant).
    ...(() => {
      const base = (1 << 5) + (1 << 6) + (1 << 7) + (1 << 8) + (1 << 9) + (1 << 11) + (1 << 14) + (1 << 15) + (1 << 16) + (1 << 17) + (1 << 18) + (333 << 22);
      const doll = (1 << 1) + (1 << 2) + (1 << 3) + (1 << 4);
      const items = (rows: number[][]) => rows.map(([id, count]) => ({ id: id!, count: count! }));
      const worn = (rows: number[][]) => rows.map(([id, slot]) => ({ id: id!, slot: slot!, count: 1 }));
      const resumed = (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"stage":[2-9],.*"inPlace":true/m.test(s) && !/^QUEST_SWEEP_BANK/m.test(s) && /^MILESTONE 100 /m.test(s);
      return [
        // IronKilt plan-58: "RESULT fail temple reward space ... at=2162,4653,1", robes worn, the doll complete (%upass 7).
        // The pack of IronKilt.log: 4 items kept before the bank pass (coins and the fire strike runes of
        // QUEST_SWEEP_KIT), the tinderbox, bucket and owned bow 861 of QUEST_SWEEP_BANK_PASS, the rope, Nilhoof's 2 pies
        // and pizza, the 3 worn items that the robes and the gauntlets replaced, and salmon to 26 slots (inv=26/28).
        { key: 'extra:sweep-upass-resume-temple', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], timeoutMs: 120_000,
          pass: (s: string) => resumed(s) && /^MILESTONE 8 /m.test(s) && !/^MILESTONE (?:dove|blood|ashes) /m.test(s)
            && ['blood', 'dove', 'ashes', 'shadow'].every(p => new RegExp(`^UPASS_DOLL .*"${p}"`, 'm').test(s)),
          presetConfig: {
            ...PRESETS.quest_upass!, position: { x: 2162, z: 4653, level: 1 },
            skills: { ...PRESETS.quest_upass!.skills, Prayer: 74, Magic: 96, Agility: 86, Herblore: 68, Runecraft: 1 },
            varps: { ...PRESETS.quest_upass!.varps, 161: 7, 162: base + doll + (1 << 21) },
            equipment: worn([[74, 0], [1478, 2], [1385, 3], [2890, 5], [89, 10], [1035, 4], [1033, 7], [1495, 9]]),
            inventory: items([[995, 29091], [554, 30], [556, 20], [558, 10], [590, 1], [1925, 1], [861, 1], [954, 1], [1492, 1], [2327, 1], [2327, 1], [2293, 1],
              [426, 1], [428, 1], [1580, 1], ...Array.from({ length: 11 }, () => [329, 1])]),
          } },
        // A stop in the dwarves' cave with the shadow on the doll (%upass 7): Klank, the ashes, Kalrag, the dove, the temple.
        { key: 'extra:sweep-upass-resume-lower', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], timeoutMs: 300_000,
          pass: (s: string) => resumed(s) && /^UPASS_DOLL .*"parts":\["shadow"\]/m.test(s) && /^MILESTONE ashes [\s\S]*^MILESTONE blood [\s\S]*^MILESTONE dove /m.test(s) && !/^MILESTONE amulets /m.test(s),
          presetConfig: {
            ...PRESETS.quest_upass!, position: { x: 2336, z: 9795, level: 0 },
            varps: { ...PRESETS.quest_upass!.varps, 161: 7, 162: base + (1 << 4) },
            inventory: items([[1492, 1], [590, 1], [1925, 1], ...Array.from({ length: 14 }, () => [385, 1])]),
          } },
        // Iban dead (%upass 9) and the staff in the pack at a bank outside the pass: the walk to King Lathas.
        // %upass 2-4 in the upper cave (upass-resume.ts inUpassSwing, inUpassOrbs, upassArea2Step and the horn), which the
        // sweep refused: "Underground Pass journal stage 2 has no resume from the start tile or from x,z,0". swing:
        // between rockslides 4 and 5 (%upass 2). orbs: west of the portcullis (%upass 2). cages: between the two cage
        // doors (%upass 3). unicorn: the horn held north of the smashed cage, west of the boulder (%upass 4). Benches:
        // extra:sweep-upass-resume-swing, extra:sweep-upass-resume-orbs, extra:sweep-upass-resume-cages and
        // extra:sweep-upass-resume-unicorn.
        ...([
          ['swing', PRESETS.quest_upass_grid!, { x: 2491, z: 9690, level: 0 }, 'swing',
            (s: string) => /^MILESTONE swing [\s\S]*^MILESTONE grid /m.test(s) && !/^MILESTONE 2 /m.test(s)],
          ['orbs', PRESETS.quest_upass_orbs!, { x: 2464, z: 9677, level: 0 }, 'orbs', (s: string) => /^MILESTONE orbs [\s\S]*^MILESTONE 3 /m.test(s) && !/^MILESTONE grid /m.test(s)],
          ['cages', PRESETS.quest_upass_area2!, { x: 2381, z: 9619, level: 0 }, 'area2', (s: string) => /^MILESTONE unicorn side [\s\S]*^MILESTONE 4 /m.test(s) && !/^LEDGE /m.test(s)],
          ['unicorn', PRESETS.quest_upass_paladins!, { x: 2373, z: 9605, level: 0 }, 'paladins', (s: string) => /^MILESTONE badges [\s\S]*^MILESTONE 5 /m.test(s) && !/^MILESTONE 4 /m.test(s)],
        ] as const).map(([name, preset, position, block, steps]) => ({
          key: `extra:sweep-upass-resume-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], timeoutMs: 900_000,
          pass: (s: string) => resumed(s) && s.includes(`"from":${UPASS_STAGES.indexOf(block)},`) && steps(s),
          presetConfig: { ...preset, position } }) satisfies BenchCase),
        // A second crossing (upass-resume.ts 'again N') at the levels and the kit of extra:sweep-upass-mithril-scimitar.
        // city-4: from a bank with the unicorn dead and no horn. city-7: from a bank with the doll lost and no part done.
        // cat: the west side of the bridge to the witch's cat at %upass 6. demons: the demons' floor with one amulet at %upass 7.
        ...([
          ['city-4', { x: 2615, z: 3332, level: 0 }, 4, base & ~(0b111111 << 14) & ~(1 << 9), [], 'again 4',
            (s: string) => /^MILESTONE paladins [\s\S]*^MILESTONE badges [\s\S]*^MILESTONE 6 /m.test(s) && !/^MILESTONE (?:orbs|4) /m.test(s)],
          ['city-7', { x: 2615, z: 3332, level: 0 }, 7, base, [], 'again 7',
            (s: string) => /^MILESTONE portcullis [\s\S]*^MILESTONE amulets [\s\S]*^MILESTONE blood [\s\S]*^MILESTONE dove /m.test(s) && !/^MILESTONE (?:orbs|badges|6|7) /m.test(s)],
          ['cat', { x: 2146, z: 4583, level: 1 }, 6, base & ~(1 << 9), [], 'again 6', (s: string) => /^MILESTONE 7 [\s\S]*^MILESTONE amulets /m.test(s) && !/^MILESTONE 6 /m.test(s)],
          ['demons', { x: 2135, z: 4556, level: 1 }, 7, base, [[1492, 1], [1497, 1]], 'again 7', (s: string) => /^MILESTONE amulets [\s\S]*^MILESTONE ashes /m.test(s)],
        ] as const).map(([name, position, stage, bits, extra, entry, steps]) => ({
          key: `extra:sweep-upass-again-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], timeoutMs: 900_000,
          pass: (s: string) => ok(s) && /^MILESTONE 100 /m.test(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${stage},.*"from":${UPASS_ENTRIES.indexOf(entry)},`, 'm').test(s) && steps(s),
          presetConfig: {
            ...PRESETS.quest_upass!, position,
            varps: { ...PRESETS.quest_upass!.varps, 161: stage, 162: bits },
            skills: { ...PRESETS.quest_upass!.skills, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Magic: 93, Prayer: 82, Agility: 86, Herblore: 68, Runecraft: 1 },
            equipment: worn([[1731, 2], [1329, 3], [426, 4], [1540, 5], [428, 7]]),
            ...(position.z < 4000 ? { inventory: items([[995, 6828]]), bank: items([[884, 50], [590, 1], [1925, 10], [952, 1], [954, 1], [861, 1], [329, 101]]) }
              : { inventory: items([[590, 1], [1925, 1], ...extra.map(e => [...e]), ...Array.from({ length: 16 }, () => [329, 1])]) }),
          } }) satisfies BenchCase),
        { key: 'extra:sweep-upass-resume-lathas', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], timeoutMs: 90_000,
          pass: (s: string) => resumed(s) && !/^MILESTONE [89] /m.test(s),
          presetConfig: {
            ...PRESETS.quest_upass!, position: { x: 2615, z: 3332, level: 0 },
            varps: { ...PRESETS.quest_upass!.varps, 161: 9, 162: base + doll + (1 << 21) },
            inventory: items([[1409, 1], [560, 15], [554, 30], [590, 1]]),
          } },
      ] satisfies BenchCase[];
    })(),
    { key: 'extra:sweep-upass-pure-hally', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['sweep', 'upass'], pass: questKeepsBuild('pure-hally', levelsBeforeRoute('pure-hally')), timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_upass!, position: { x: 2615, z: 3332, level: 0 }, equipment: kitItems('pure-hally').equipment, inventory: [], skills: hallyQuestSkills('upass'),
        bank: [...(PRESETS.quest_upass!.inventory ?? []).filter(i => i.id !== 385), { id: 385, count: 12 }, { id: 892, count: RANGED_PACK }, { id: 2434, count: 2 }] } },
    { key: 'extra:sweep-regicide-pure-hally', script: 'scripts/aio-quester.ts', preset: 'quest_regicide', scriptArgs: ['sweep', 'regicide'], pass: questKeepsBuild('pure-hally', { ...levelsBeforeRoute('pure-hally'), Attack: kitSkills('pure-hally').Attack! }), timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, position: { x: 2615, z: 3332, level: 0 }, equipment: kitItems('pure-hally').equipment, inventory: [{ id: 3206, count: 1 }], skills: hallyQuestSkills('regicide'),
        bank: [{ id: 995, count: 5000 }, { id: 385, count: 30 }, { id: 892, count: RANGED_PACK }, { id: 563, count: 5 }, { id: 556, count: 3 }, { id: 555, count: 5 }, { id: 453, count: 8 }, { id: 3228, count: 1 }, { id: 3211, count: 1 }, { id: 2532, count: 2 }, { id: 233, count: 1 }, { id: 954, count: 2 }] } },
    // Ranged 1 misses the bridge rope on 95 of 256 rolls (upass_bridge.rs2 oldbridge_guiderope), and each miss uses an arrow.
    { key: 'extra:regicide-rope-miss', script: 'scripts/aio-quester.ts', preset: 'quest_regicide', scriptArgs: ['regicide'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, skills: { ...PRESETS.quest_regicide!.skills, Ranged: 1 },
        inventory: PRESETS.quest_regicide!.inventory!.map(i => i.id === 884 ? { ...i, count: 12 } : i) } },
    // The second pass with the pack of live WeeHaggis beside the Baker's empty stall. The meals are above RETURN_FLOOR
    // (quest-regicide.ts), so the run goes with no bank pass. It buys bread for Death Plateau from Chadwell on the way.
    { key: 'extra:regicide-return-few-meals', script: 'scripts/aio-quester.ts', preset: 'quest_regicide_up2', scriptArgs: ['sweep', 'regicide'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide_up2!, position: { x: 2654, z: 3313, level: 0 }, equipment: [], coins: 0,
        inventory: [[3219, 1], [3228, 1], [884, 1], [954, 1], [841, 1], [590, 1], [952, 1], [563, 5], [995, 400], [555, 5], [361, 1], [361, 1], [361, 1], [2293, 1], [1893, 1], [1893, 1], [1895, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [{ id: 995, count: 13_335 }, { id: 563, count: 67 }, { id: 556, count: 115 }, { id: 555, count: 72 }] },
      pass: (s: string) => ok(s) && !/REGICIDE_BAKER |REGICIDE_RETURN /.test(s) && /REGICIDE_BREAD \{"want":5,"held":5\}/.test(s) },
    // The same pass with no meal owned: the Baker sells them (bakerMeal), and no arrow is bought.
    { key: 'extra:regicide-return-no-meals', script: 'scripts/aio-quester.ts', preset: 'quest_regicide_up2', scriptArgs: ['sweep', 'regicide'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide_up2!, position: { x: 2655, z: 3284, level: 0 }, equipment: [], coins: 0,
        inventory: [[884, 1], [3219, 1], [841, 1], [590, 1], [954, 1], [3228, 1], [563, 2], [555, 2], [952, 1]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [{ id: 995, count: 13_735 }, { id: 563, count: 70 }, { id: 556, count: 115 }, { id: 555, count: 75 }] },
      pass: (s: string) => ok(s) && /REGICIDE_BAKER /.test(s) && !/QUEST_SWEEP_BUY \{"item":884,/.test(s) },
    // Death Plateau's 10 trout for an account whose fish are gone: Roachey's feathers, the river, a fire.
    ...(['', '-meals'] as const).map((kind): BenchCase => ({ key: `extra:river-trout${kind}`, solo: true, script: 'scripts/route/river-trout.ts', preset: 'quest_death', scriptArgs: kind ? ['10', '10'] : ['10'], timeoutMs: 600_000,
      presetConfig: { ...PRESETS.quest_death!, position: { x: 2577, z: 3292, level: 0 }, inventory: [], equipment: [], coins: 0,
        skills: { ...PRESETS.quest_death!.skills, Fishing: 99, Cooking: 99, Firemaking: 99, Fletching: 99 },
        bank: [[995, 13_000], [309, 1], [946, 2], [1511, 4], [590, 1], [2351, 4], [563, 60], [556, 100], [555, 70]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => { const [, trout, salmon] = /RESULT ok river-trout trout=(\d+) salmon=(\d+)/.exec(s) ?? []; return Number(trout) >= 10 && (!kind || Number(trout) + Number(salmon) >= 20); } })),
    // Agility 56, the level of the quest, falls from a broken bridge on 17 of 256 rolls (upass_obstacles.rs2
    // upass_cross_bridge). The cleared bit 17 of %ibanmulti (varp 162) makes the first fall open Koftik's talk. The pit jumps
    // of Tirannwn roll the same (quest_regicide.rs2 regicide_jump_pitfall).
    { key: 'extra:regicide-bridge-fall', script: 'scripts/aio-quester.ts', preset: 'quest_regicide', scriptArgs: ['regicide'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_regicide!, skills: { ...PRESETS.quest_regicide!.skills, Agility: 56 },
        varps: { ...PRESETS.quest_regicide!.varps, 162: PRESETS.quest_regicide!.varps![162]! & ~(1 << 17) } } },
    // Ranged 25, the least that the quest takes, misses the rope on 62 of 256 rolls. Agility 50 falls from a bridge on 25
    // of 256, and the quest crosses 13 or more.
    { key: 'extra:upass-low-rolls', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['upass'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_upass!, skills: { ...PRESETS.quest_upass!.skills, Ranged: 25, Agility: 50 } } },
    { key: 'extra:upass-pure-iban', script: 'scripts/aio-quester.ts', preset: 'quest_upass', scriptArgs: ['upass'], pass: questKeepsBuild('pure-iban', levelsBeforeRoute('pure-iban')), timeoutMs: 900_000,
      known: 'the fights of the quest give 53,400 XP and 17,690 Hitpoints XP; the build has no skill at 99 to take them and Hitpoints 10',
      presetConfig: { ...PRESETS.quest_upass!, skills: { ...PRESETS.quest_upass!.skills, ...levelsBeforeRoute('pure-iban') } } },
    { key: 'extra:magearena-from-hut', script: 'scripts/aio-quester.ts', preset: 'quest_magearena', scriptArgs: ['magearena'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_magearena!, position: { x: 3090, z: 3956, level: 0 } },
      pass: s => {
        const line = s.match(/^RESULT ok\b.*$/m)?.[0] ?? '';
        const milestones = (line.match(/\bmilestones=(\S+)/)?.[1] ?? '').split(',');
        return milestones[0] === 'cellar' && milestones.includes('complete') && /\bdied=false\b/.test(line)
          && /\bcape=true staff=true unlocked=true\b/.test(line) && s.includes('LOGOUT logged-out');
      } },
    ...(['pure-god', 'pure-rock'] as const).map((kit): BenchCase => {
      const preset = PRESETS.quest_magearena!, before = levelsBeforeRoute(kit);
      const sharks = [...(preset.inventory ?? []).filter(i => i.id !== 2434 && i.id !== 385), ...Array.from({ length: 23 }, () => ({ id: 385, count: 1 }))];
      return {
        key: `extra:magearena-${kit}`, script: 'scripts/aio-quester.ts', preset: 'quest_magearena', scriptArgs: ['magearena'], pass: questKeepsBuild(kit, before), timeoutMs: 900_000,
        ...(KITS[kit]!.noRoute ? { known: KITS[kit]!.noRoute, scriptArgs: ['magearena', 'MA_MODE=leash'] } : {}),
        presetConfig: { ...preset, skills: before, ...(KITS[kit]!.noRoute ? { inventory: sharks } : {}) },
      };
    }),
    // Shades of Mort'ton with no vial of water and no serum: the script fills the empty vials from the spawns in Herbi
    // Flax's house at the Mort'ton sink (VIALS line), then makes the serums.
    // Shades of Mort'ton from a started journal (resume.ts morttonJournalStage), %morttonquest is varp 339. -25-remains:
    // two shades killed and their remains in the pack, so three more, then Razmire, Ulsquire and the temple.
    // -55-temple: the repair, with no remains left, so one more shade for the pyre. -65-sacred: the sacred oil banked,
    // so the pyre logs, the pyre and Ulsquire. -75-relog: the pyre lost its logs after 49 ticks, the pyre logs and the
    // remains banked, so the logs go on again. -75-oil: the pyre logs lost too, so the sacred oil makes them again.
    // -10-remains: five remains in the pack with no task from Razmire, so five more kills must count.
    // Before the reader, the sweep refused any started Shades of Mort'ton.
    ...([
        ['10-remains', 10, [3396, 3396, 3396, 3396, 3396], []],
        ['25-remains', 25, [3396, 3396], []],
        // A death took the remains before Ulsquire saw one.
        ['45-lost', 45, [], []],
        ['45-one', 45, [3396], []],
        ['55-temple', 55, [], []],
        ['65-sacred', 65, [], [3432, 3396]],
        ['75-relog', 75, [], [3438, 3396]],
        ['75-oil', 75, [], [3430, 3396]],
        // A death took the sacred oil at 65, and the pyre logs at 75.
        ['65-lost', 65, [], []],
        ['75-lost', 75, [], []],
        ['65-one-dose', 65, [3436], []],
    ] as const).map(([name, stage, pack, bank]) => ({ key: `extra:sweep-mortton-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_mortton', timeoutMs: 900_000, scriptArgs: ['sweep', 'mortton', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_mortton!, varps: { ...PRESETS.quest_mortton!.varps, 339: stage },
        inventory: [...PRESETS.quest_mortton!.inventory!, ...(pack as readonly number[]).map(id => ({ id, count: 1 }))],
        bank: (bank as readonly number[]).map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s) && !/^QUEST_SWEEP_DEPOSIT .*"id":(3408|3410|3412|3414|3396),/m.test(s) } as BenchCase)),
    // A death took each serum, and the account owns no part of one more: the sweep burns logs to ashes, an Afflicted drops
    // the herb, and the empty vial lies in the diary's house.
    ...([['15-dry', 15], ['55-dry', 55]] as const).map(([name, stage]) => ({ key: `extra:sweep-mortton-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_mortton', timeoutMs: 900_000, scriptArgs: ['sweep', 'mortton', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_mortton!, varps: { ...PRESETS.quest_mortton!.varps, 339: stage, 340: 1 << 8 },
        inventory: PRESETS.quest_mortton!.inventory!.filter(i => ![253, 227, 592, 3410].includes(i.id)), bank: [{ id: 1511, count: 2 }] },
      pass: (s: string) => ok(s) && /^MORTTON_BREW doses=0->3 /m.test(s) } as BenchCase)),
    // A death took the herbs of the table, which gives them once (%morttonmulti 340, bit 8): an Afflicted drops another one.
    { key: 'extra:sweep-mortton-bare-table', script: 'scripts/aio-quester.ts', preset: 'quest_mortton', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'mortton', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_mortton!, varps: { ...PRESETS.quest_mortton!.varps, 339: 5, 340: 1 << 8 },
        inventory: PRESETS.quest_mortton!.inventory!.filter(i => ![253, 203, 3410, 3408, 3412, 3414].includes(i.id)), bank: [] },
      pass: (s: string) => ok(s) && /^MORTTON_HERB_AGAIN .*"herb":true/m.test(s) } as BenchCase,
    // Live FastHaggis at stage 60 beside the broken altar: the script goes on where it stands, buys the oil and the sets, builds
    // until the altar lights, and pours the oil inside its 99 ticks.
    { key: 'extra:sweep-mortton-altar-in-place', script: 'scripts/aio-quester.ts', preset: 'quest_mortton', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'mortton', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_mortton!, position: { x: 3506, z: 3313, level: 0 }, varps: { ...PRESETS.quest_mortton!.varps, 339: 60 },
        inventory: [[2347, 1], [590, 1], [1511, 1], [995, 4000], [3412, 1], [385, 1], [3396, 1], [3396, 1]].map(([id, count]) => ({ id: id!, count: count! })), bank: [] },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"inPlace":true/m.test(s) && !/^QUEST_SWEEP_WITHDRAW /m.test(s) } as BenchCase,
    // Shades of Mort'ton and the Haunted Mine from beside Drezel with Nature Spirit not started: the sweep starts it, so the
    // guard opens the Mort Myre gate.
    ...(['mortton', 'hauntedmine'] as const).map(quest => ({ key: `extra:sweep-${quest}-nature-later`, script: 'scripts/aio-quester.ts',
      preset: `quest_${quest}`, timeoutMs: 900_000, scriptArgs: ['sweep', quest, ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS[`quest_${quest}`]!, position: { x: 3438, z: 9897, level: 0 }, varps: { ...PRESETS[`quest_${quest}`]!.varps, 302: 61, 307: 0 },
        inventory: [], bank: [...(PRESETS[`quest_${quest}`]!.inventory ?? []), ...(PRESETS[`quest_${quest}`]!.bank ?? [])] },
      pass: (s: string) => ok(s) && /^MORYTANIA_NATURE_START \{"state":"started"/m.test(s) } as BenchCase)),
    // Shades of Mort'ton and the way out of Morytania, from beside Drezel after Priest in Peril (live HaggisNew plan-58): the
    // sweep takes the Varrock Teleport runes along, and one store trip pays the whole temple.
    { key: 'extra:ironman-mortton-exit', script: 'scripts/chain.ts', preset: 'quest_mortton', timeoutMs: 900_000,
      scriptArgs: ['scripts/aio-quester.ts sweep mortton MORYTANIA_EXIT=1', 'scripts/route/morytania-prep.ts exit'],
      presetConfig: { ...PRESETS.quest_mortton!, position: { x: 3440, z: 9896, level: 0 }, varps: { ...PRESETS.quest_mortton!.varps, 302: 61, 307: 0 }, coins: 0,
        inventory: [], bank: [[2347, 1], [590, 1], [1511, 2], [592, 3], [995, 28_771], [329, 88], [563, 40], [556, 34], [554, 80], [1387, 1]].map(([id, count]) => ({ id: id!, count: count! })) },
      output: /RESULT ok morytania-exit \{[^}]*"ticks":(\d+)/,
      pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && s.includes('RESULT ok morytania-exit {"exited":true,"tele":true') && / trips=1 /.test(s)
        && /QUEST_SWEEP_WITHDRAW \{"id":995,"count":12000,/.test(s) } as BenchCase,
    // The same chain with nine dragon bones for the Ectofuntus and the pots and buckets of hosted run 52378149396: without the
    // Ectofuntus, with it before Shades of Mort'ton, and with it after. The LEDGER lines of the steps give the ticks.
    ...(['none', 'before', 'after'] as const).map((arm): BenchCase => {
      const ecto = 'scripts/route/ectofuntus.ts 99 PENDING_XP=quests', mortton = 'scripts/aio-quester.ts sweep mortton MORYTANIA_EXIT=1';
      const steps = [...(arm === 'before' ? [ecto] : []), mortton, ...(arm === 'after' ? [ecto] : []), 'scripts/route/morytania-prep.ts exit'];
      return { key: `extra:mortton-ectofuntus-${arm}`, solo: true, script: 'scripts/chain.ts', preset: 'quest_mortton', timeoutMs: 900_000, scriptArgs: steps,
        presetConfig: { ...PRESETS.quest_mortton!, position: { x: 3440, z: 9896, level: 0 }, varps: { ...PRESETS.quest_mortton!.varps, 302: 61, 307: 0, 107: 5, 5: 10 }, coins: 0,
          skills: { ...PRESETS.quest_mortton!.skills, Prayer: 85, Agility: 99 }, inventory: [],
          bank: [[2347, 1], [590, 1], [1511, 2], [592, 3], [995, 28_771], [329, 88], [563, 40], [556, 34], [554, 80], [1387, 1], [536, 9], [1931, 4], [1925, 6]].map(([id, count]) => ({ id: id!, count: count! })) },
        pass: (s: string) => new RegExp(`^RESULT ok chain rounds=1 ok=${steps.length} failed=0$`, 'm').test(s) && s.includes('RESULT ok morytania-exit {"exited":true,"tele":true')
          && (arm === 'none' || /RESULT ok ectofuntus \{"worships":6,.*"stop":"target"/.test(s)) };
    }),
    // The way out when the fight for the serum put the staff of fire back into the pack: its worn staff was the fire rune.
    { key: 'extra:morytania-exit-staff-in-pack', solo: true, script: 'scripts/route/morytania-prep.ts', preset: 'quest_mortton', scriptArgs: ['exit'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_mortton!, position: { x: 3488, z: 3296, level: 0 }, varps: { ...PRESETS.quest_mortton!.varps, 302: 61, 307: 0 }, coins: 0,
        equipment: [{ id: 1331, count: 1, slot: 3 }], inventory: [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 1387, count: 1 }], bank: [] },
      pass: (s: string) => s.includes('RESULT ok morytania-exit {"exited":true,"tele":true') } as BenchCase,
    // The repair again after a stop in Varrock with an empty purse and one dose of serum (live HaggisNew plan-58).
    { key: 'extra:sweep-mortton-coins-again', script: 'scripts/aio-quester.ts', preset: 'quest_mortton', timeoutMs: 900_000,
      scriptArgs: ['sweep', 'mortton', 'MORYTANIA_EXIT=1', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_mortton!, position: { x: 3213, z: 3422, level: 0 }, varps: { ...PRESETS.quest_mortton!.varps, 302: 61, 307: 0, 339: 55 }, coins: 0,
        inventory: [[2347, 1], [590, 1], [3424, 1], [1511, 1], [229, 1], [3414, 1], [995, 5], [329, 1], [329, 1], [3396, 1], ...[960, 960, 960, 960, 960, 3420, 3420, 3420, 3420].map(id => [id, 1]), [1941, 4]].map(([id, count]) => ({ id: id!, count: count! })),
        bank: [[995, 19_508], [563, 28], [556, 43], [555, 60], [554, 71], [329, 108], [1511, 1], [592, 1], [203, 3]].map(([id, count]) => ({ id: id!, count: count! })) },
      pass: (s: string) => ok(s) && /^QUEST_SWEEP_RESUME .*"from":55,/m.test(s) && /^MORTTON_BREW doses=1->4 /m.test(s) && /^TEMPLE done ops=\d+ trips=2 /m.test(s) } as BenchCase,
    { key: 'extra:mortton-no-vials', script: 'scripts/aio-quester.ts', preset: 'quest_mortton', scriptArgs: ['mortton'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_mortton!, inventory: [...(PRESETS.quest_mortton!.inventory ?? []).filter(i => i.id !== 227 && i.id !== 3410), { id: 253, count: 1 }, { id: 592, count: 1 }] },
      pass: s => ok(s) && /^VIALS \d+ water=2 empty=0 short=0$/m.test(s) },
    { key: 'extra:mortton-table', script: 'scripts/aio-quester.ts', preset: 'quest_mortton', scriptArgs: ['mortton'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_mortton!, inventory: [...(PRESETS.quest_mortton!.inventory ?? []).filter(i => ![227, 253, 3410].includes(i.id)), { id: 592, count: 1 }] },
      pass: s => ok(s) && /^MORTTON_TABLE clean=2$/m.test(s) && /^VIALS \d+ water=2 empty=0 short=0$/m.test(s) },
    { key: 'extra:herogloves-owned', script: 'scripts/aio-quester.ts', preset: 'quest_herogloves-owned', scriptArgs: ['herogloves-owned'], pass: ok, timeoutMs: 900_000 },
    { key: 'extra:herogloves-owned-sweep', script: 'scripts/aio-quester.ts', preset: 'quest_herogloves-owned', scriptArgs: ['sweep', 'herogloves-owned'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS['quest_herogloves-owned']!, position: { x: 2726, z: 3492, level: 0 }, inventory: [], bank: PRESETS['quest_herogloves-owned']!.inventory,
        equipment: [{ id: 1163, count: 1, slot: 0 }, { id: 1127, count: 1, slot: 4 }, { id: 1079, count: 1, slot: 7 }] } },
    // Gather tours (packages/core/src/gather/execute.ts ranksByTour) from the bank where the strict route's sweep
    // started: Doric's ores from Al Kharid with a pickaxe in the bank, Fremennik Trials' beer and onion from Catherby
    // and Horror from the Deep's planks, tar, sand, seaweed, soda ash and molten glass from Varrock east.
    { key: 'extra:sweep-doric-owned-pickaxe', script: 'scripts/aio-quester.ts', preset: 'quest_doric', scriptArgs: ['sweep', 'doric', ...STRICT_SWEEP_CASE_ENV], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_doric!, position: { x: 3269, z: 3167, level: 0 }, inventory: [], bank: [{ id: 1275, count: 1 }] } },
    { key: 'extra:sweep-doric-mine-alkharid', script: 'scripts/aio-quester.ts', preset: 'quest_doric', scriptArgs: ['sweep', 'doric', ...STRICT_SWEEP_CASE_ENV], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_doric!, position: { x: 3269, z: 3167, level: 0 }, inventory: [], bank: [{ id: 1265, count: 1 }] } },
    { key: 'extra:sweep-viking-gather-catherby', script: 'scripts/aio-quester.ts', preset: 'quest_viking', scriptArgs: ['sweep', 'viking', ...STRICT_SWEEP_CASE_ENV], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_viking!, position: { x: 2807, z: 3441, level: 0 }, inventory: (PRESETS.quest_viking!.inventory ?? []).filter(i => i.id !== 1917 && i.id !== 1957) } },
    // A live resume at the Draugen: the quest items banked at Seers' Village, as IronKilt's after a failed Draugen start.
    { key: 'extra:sweep-viking-draugen-resume', script: 'scripts/aio-quester.ts', preset: 'quest_viking_draugen', scriptArgs: ['sweep', 'viking', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 900_000,
      pass: s => ok(s) && s.includes('QUEST_SWEEP_RESUME {"quest":"viking","stage":4,'),
      presetConfig: { ...PRESETS.quest_viking_draugen!, position: { x: 2725, z: 3493, level: 0 }, inventory: [], bank: [{ id: 995, count: 5000 }, ...(PRESETS.quest_viking_draugen!.inventory ?? []).filter(i => i.id !== 995)] } },
    // Resumes before the Draugen (quest-viking.ts vikingTrials): before them, the sweep failed with "viking stage
    // unobserved within deadline". %viking 347 is 1 + the votes; %viking_bits 348 (presets-long.ts VB_*). Start: the
    // maze open (Swensen 1), Manni's and Sigli's trials started, the talisman banked. Chain: after Thora (Sigmund 13),
    // the lyre, the rock and the talisman banked. East2: the stew made (Olaf 5), the fleece and 5,000 coins banked (the
    // sweep stages the coins of the preset kit).
    ...([
      ['start', { ...PRESETS.quest_viking!, varps: { ...PRESETS.quest_viking!.varps, 347: 1, 348: (1 << 10) | (1 << 12) | (1 << 14) }, bank: [{ id: 3697, count: 1 }] },
        0, (s: string) => s.includes('MILESTONE swensen') && !s.includes('STEP brundt start') && !s.includes('STEP sigli start')],
      ['chain', { ...PRESETS.quest_viking_chain!, varps: { ...PRESETS.quest_viking_chain!.varps, 348: (PRESETS.quest_viking_chain!.varps![348]! & ~(15 << 23)) | (13 << 23) },
        inventory: (PRESETS.quest_viking_chain!.inventory ?? []).filter(i => ![3697, 3688, 3695].includes(i.id)), bank: [3697, 3688, 3695].map(id => ({ id, count: 1 })) },
        2, (s: string) => /^STEP m askeladden \d/m.test(s) && !/^STEP m sailor \d/m.test(s) && !/^STEP m thora \d/m.test(s)],
      ['east2', { ...PRESETS.quest_viking_east2!, varps: { ...PRESETS.quest_viking_east2!.varps, 348: (PRESETS.quest_viking_east2!.varps![348]! & ~(7 << 20)) | (5 << 20) | (15 << 27) },
        inventory: (PRESETS.quest_viking_east2!.inventory ?? []).filter(i => ![3695, 1965, 1942, 1957, 3697, 3688].includes(i.id)), bank: [{ id: 995, count: 5000 }, ...[3697, 3688, 3693].map(id => ({ id, count: 1 }))] },
        3, (s: string) => s.includes('MILESTONE east2') && !s.includes('STEP lalli fleece')],
    ] as const).map(([at, presetConfig, stage, steps]) => ({
      key: `extra:sweep-viking-resume-${at}`, script: 'scripts/aio-quester.ts', preset: 'quest_viking', scriptArgs: ['sweep', 'viking', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 1_200_000,
      presetConfig, pass: (s: string) => ok(s) && s.includes(`QUEST_SWEEP_RESUME {"quest":"viking","stage":${stage},`) && s.includes('VIKING_RESUME ') && steps(s) } as BenchCase)),
    // A death took the quest items: the rock, the lyre and the talisman before Lalli's stew, the keg and the strange object
    // before Manni, and the lyre before the longhall.
    ...([
      ['east2', { ...PRESETS.quest_viking_east2!, varps: { ...PRESETS.quest_viking_east2!.varps, 348: PRESETS.quest_viking_east2!.varps![348]! | (15 << 27) } }, [3695, 3688, 3697], /^STEP askeladden rock again \d/m],
      ['manni', PRESETS.quest_viking_manni!, [3712, 3713], /^VIKING_EAST_AGAIN .*"lyre":false,"keg":true,"cracker":true/m],
      // The lyre needs a raw shark again. Rufus sells it in Canifis: the order plays Priest in Peril (%priestperil 302) first.
      ['olaf', { ...PRESETS.quest_viking_olaf!, varps: { ...PRESETS.quest_viking_olaf!.varps, 302: 61 } }, [3690], /^VIKING_EAST_AGAIN .*"lyre":true/m],
    ] as const).map(([at, preset, lost, seen]) => ({
      key: `extra:sweep-viking-lost-${at}`, script: 'scripts/aio-quester.ts', preset: 'quest_viking', scriptArgs: ['sweep', 'viking', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 1_200_000,
      presetConfig: { ...preset, inventory: (preset.inventory ?? []).filter(i => !(lost as readonly number[]).includes(i.id)), bank: [{ id: 995, count: 12_000 }] },
      pass: (s: string) => ok(s) && seen.test(s) } as BenchCase)),
    // A stop at the Reveller, with his quest items banked: %viking_bits 348 holds the strange object in the pipe (bit 0) and
    // the swapped keg (bit 2), and the server sends neither. A second keg of beer is refused while the bank holds one.
    ...([
      ['pipe', 0b001, [3690, 3712], true], ['keg', 0b001, [3690, 3711, 3712], true], ['swapped', 0b101, [3690, 3711], true],
      ['caught', 0, [3690, 3712], false],
    ] as const).map(([at, bits, banked, won]) => ({
      key: `extra:sweep-viking-reveller-${at}`, script: 'scripts/aio-quester.ts', preset: 'quest_viking', scriptArgs: ['sweep', 'viking', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 1_200_000,
      presetConfig: { ...PRESETS.quest_viking_manni!, varps: { ...PRESETS.quest_viking_manni!.varps, 348: PRESETS.quest_viking_manni!.varps![348]! | bits },
        inventory: (PRESETS.quest_viking_manni!.inventory ?? []).filter(i => ![3690, 3712, 3713].includes(i.id)), bank: [{ id: 995, count: 12_000 }, ...banked.map(id => ({ id, count: 1 }))] },
      pass: (s: string) => ok(s) && s.includes(`VIKING_CONTEST_FIRST {"won":${won},`) && s.includes('VIKING_EAST_AGAIN ') === !won } as BenchCase)),
    // Stops around Peer's house (%viking_bits 18: 1 the riddle set, 2 solved): before his door, and upstairs with the herring
    // that the range cooked beside the red goop.
    ...([
      ['door', { x: 2635, z: 3668, level: 0 }, 0, [590, 946, 1359]], ['herring', { x: 2630, z: 3664, level: 2 }, 2, [347, 3746]],
    ] as const).map(([at, position, peer, pack]) => ({
      key: `extra:sweep-viking-peer-${at}`, script: 'scripts/aio-quester.ts', preset: 'quest_viking', scriptArgs: ['sweep', 'viking', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 1_200_000,
      presetConfig: { ...PRESETS.quest_viking_peer!, position, varps: { ...PRESETS.quest_viking_peer!.varps, 348: PRESETS.quest_viking_peer!.varps![348]! | (peer << 18) },
        inventory: pack.map(id => ({ id, count: 1 })), bank: [{ id: 995, count: 12_000 }, { id: 3689, count: 1 }] },
      pass: (s: string) => ok(s) && !/^QUEST_SWEEP_SHOP_PLAN .*"buys":\[\{/m.test(s) } as BenchCase)),
    // The key of Gunnjorn is in the bank. -banked: the west half of the bridge stands, and a new kit lies in the bank.
    // -stands: both halves stand, and the pack holds a plank too many.
    ...([['banked', 1, [], [{ id: 960, count: 2 }, { id: 1539, count: 8 }, { id: 2347, count: 1 }], /^QUEST_SWEEP_WITHDRAW \{"id":960,"count":2,.*"observed":true/m],
      ['stands', 3, [960], [], /^QUEST_SWEEP_RESUME .*"stage":1\.5,"spent":\[960,1539,2347\]/m]] as const).map(([name, halves, pack, bank, seen]): BenchCase => ({ key: `extra:sweep-horror-bridge-${name}`,
      script: 'scripts/aio-quester.ts', preset: 'quest_horror', scriptArgs: ['sweep', 'horror', ...STRICT_SWEEP_CASE_ENV], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_horror!, position: { x: 2725, z: 3491, level: 0 }, varps: { ...PRESETS.quest_horror!.varps, 351: 1 + (halves << 12) + (1 << 14) },
        inventory: [...PRESETS.quest_horror!.inventory!.filter(i => ![960, 1539, 2347].includes(i.id)), ...pack.map(id => ({ id, count: 1 }))], bank: [{ id: 3848, count: 1 }, ...bank, { id: 995, count: 1000 }] },
      pass: (s: string) => ok(s) && seen.test(s) && /^QUEST_SWEEP_HELD .*"banked":\[3848\]/m.test(s) && /^MILESTONE bridge /m.test(s) && !/^MILESTONE key /m.test(s) })),
    { key: 'extra:sweep-horror-gather-varrock', script: 'scripts/aio-quester.ts', preset: 'quest_horror', scriptArgs: ['sweep', 'horror', ...STRICT_SWEEP_CASE_ENV], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_horror!, position: { x: 3254, z: 3420, level: 0 }, inventory: (PRESETS.quest_horror!.inventory ?? []).filter(i => ![960, 1939, 1783, 401, 1781, 1775].includes(i.id)) } },
    // Elemental Workshop from a started journal (resume.ts elementalJournalStage), %elemental_workshop_bits is varp 299
    // (bit n = 1 << n). Each case banks the book and the key. -2: the key cut (bits 1, 2). -100-valve: inside with one
    // valve turned (bits 1, 2, 3, 13; the journal shows no valve), so the lever resets the gates first. -107-air: water,
    // bellows and furnace done with the air blowing (bits 1, 2, 5, 6, 7, 9, 13) and the ore banked: the air lever is
    // pulled twice and no elemental is fought. Before the reader, the sweep refused any started Elemental Workshop.
    ...([
        ['2', 2, 6, [] as number[], []],
        ['100-valve', 100, 8206, [], []],
        ['107-air', 107, 8934, [1741, 1734, 1733], [2892]],
    ] as const).map(([name, stage, bits, spent, bank]) => ({ key: `extra:sweep-elemental-resume-${name}`, script: 'scripts/aio-quester.ts',
      preset: 'quest_elemental', timeoutMs: 600_000, scriptArgs: ['sweep', 'elemental', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_elemental!, varps: { ...PRESETS.quest_elemental!.varps, 299: bits },
        inventory: (PRESETS.quest_elemental!.inventory ?? []).filter(i => !(spent as readonly number[]).includes(i.id)),
        bank: [2886, 2887, ...bank].map(id => ({ id, count: 1 })) },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s) } as BenchCase)),
    // Elemental Workshop after a death inside that took the kit: the box of the leather and the box of the needle are empty
    // (bits 1, 2, 13, 14, 15). A cow, the tanner and a crafting shop give them again.
    { key: 'extra:sweep-elemental-lost-leather', script: 'scripts/aio-quester.ts', preset: 'quest_elemental', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'elemental', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_elemental!, position: { x: 3222, z: 3218, level: 0 }, varps: { ...PRESETS.quest_elemental!.varps, 299: 57_350 },
        inventory: (PRESETS.quest_elemental!.inventory ?? []).filter(i => ![1741, 1733].includes(i.id)), bank: [{ id: 995, count: 500 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_NPC \{"item":1741,.*"held":1/m.test(s) },
    // The Tourist Trap sweep from the Shantay Pass with no hammer (IronHaggis stage 13): the nearest hammer spawns
    // (2989,3061 and 2963,3058) have no route, and the gather takes the hammer at 2975,3368,1. The live stage ran with
    // QUEST_SWEEP_STRICT_SOURCES=1 and 645 coins.
    { key: 'extra:sweep-desertrescue-hammer-shantay', script: 'scripts/aio-quester.ts', preset: 'quest_desertrescue', scriptArgs: ['sweep', 'desertrescue', 'QUEST_SWEEP_STRICT_SOURCES=1'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_desertrescue!, position: { x: 3304, z: 3124, level: 0 },
        inventory: [...(PRESETS.quest_desertrescue!.inventory ?? []).filter(i => i.id !== 2347), { id: 995, count: 645 }] },
      pass: s => ok(s) && /^QUEST_SWEEP_GATHER \{"item":2347,"how":"spawn","count":1,"held":1/m.test(s) },
    // Goblin Diplomacy from a started journal (resume.ts gobdipJournalStage), %goblinquest is varp 62. At 2 with the full
    // kit, at 3 with two plain mails and the blue dye, at 5 with nothing. No goblin is killed for a mail that is not owed.
    // Before the reader, the sweep refused any started Goblin Diplomacy.
    ...([[2, 3, true, true], [3, 2, false, true], [5, 0, false, false]] as const).map(([stage, mails, orange, blue]) => ({
      key: `extra:sweep-gobdip-resume-${stage}`, script: 'scripts/aio-quester.ts', preset: 'quest_gobdip', timeoutMs: 600_000,
      scriptArgs: ['sweep', 'gobdip', ...STRICT_SWEEP_CASE_ENV],
      presetConfig: { ...PRESETS.quest_gobdip!, varps: { ...PRESETS.quest_gobdip!.varps, 62: stage },
        inventory: [
          ...(PRESETS.quest_gobdip!.inventory ?? []).filter(i => ![288, 1769, 1767].includes(i.id)),
          ...Array.from({ length: mails }, () => ({ id: 288, count: 1 })),
          ...(orange ? [{ id: 1769, count: 1 }] : []), ...(blue ? [{ id: 1767, count: 1 }] : []),
        ] },
      pass: (s: string) => ok(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"from":${stage},`, 'm').test(s) && !/^QUEST_SWEEP_KILLS \{"item":288,/m.test(s) } as BenchCase)),
    // Goblin Diplomacy from the Draynor bank with no goblin mail: the three mail come from the Goblin Village goblins (10 of
    // 128, goblin.rs2 goblin_village_drop_table), not the nearer Lumbridge ones (5 of 128).
    { key: 'extra:sweep-gobdip-draynor', script: 'scripts/aio-quester.ts', preset: 'quest_gobdip', scriptArgs: ['sweep', 'gobdip'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_gobdip!, position: { x: 3092, z: 3243, level: 0 }, inventory: (PRESETS.quest_gobdip!.inventory ?? []).filter(i => i.id !== 288) },
      pass: s => ok(s) && /^QUEST_SWEEP_KILLS \{"item":288,"at":\{"x":29[4-6]\d,"z":3[45]\d\d,/m.test(s) },
    // The same with nothing worn and the rune scimitar banked, as the route chain account wore nothing at qp-early-xp
    // (route chain 50221659778 seed 7: 53 fights in 724 ticks for 3 goblin mail).
    { key: 'extra:sweep-gobdip-draynor-banked-weapon', script: 'scripts/aio-quester.ts', preset: 'quest_gobdip', scriptArgs: ['sweep', 'gobdip'], timeoutMs: 900_000,
      presetConfig: { ...PRESETS.quest_gobdip!, position: { x: 3092, z: 3243, level: 0 }, equipment: [], bank: [{ id: 1333, count: 1 }],
        inventory: (PRESETS.quest_gobdip!.inventory ?? []).filter(i => i.id !== 288) },
      pass: s => ok(s) && /^QUEST_SWEEP_KILLS \{"item":288,"at":\{"x":29[4-6]\d,"z":3[45]\d\d,/m.test(s) },
    // The quests that cast one teleport more than once (sweep-plan.ts REPEAT_CASTS), from a bank with 30 laws or only one.
    ...([['rj', 3185, 3436], ['fluffs', 3185, 3436], ['fishingcompo', 2946, 3368]] as const).flatMap(([quest, x, z]) => ([30, 1] as const).map((laws): BenchCase => {
      const { inventory = [], coins = 0, ...preset } = PRESETS[`quest_${quest}`]!, runes: readonly number[] = [563, 556, 554, 555];
      return { key: `extra:sweep-${quest}-laws-${laws}`, script: 'scripts/aio-quester.ts', preset: `quest_${quest}`, scriptArgs: ['sweep', quest], timeoutMs: 600_000,
        presetConfig: { ...preset, position: { x, z, level: 0 }, coins: 0, inventory: [], bank: [...inventory.filter(i => !runes.includes(i.id)), { id: 563, count: laws }, { id: 556, count: 200 },
          { id: 554, count: 40 }, { id: 555, count: 40 }, { id: 995, count: coins + 1000 }, { id: 329, count: 40 }] },
        pass: s => ok(s) && /^MILESTONE (6|100) /m.test(s) };
    })),
    // A restart of Fishing Contest at each stage inside the contest (varps 11 to 13: the journal, the fee and the catches, the
    // garlic in the pipe): at 2 in Camelot with the kit in the pack, at 3 in Camelot with the carp caught, and at 3 beside the
    // pipes with the whole kit in the bank, where the run leaves by the gate and enters again.
    ...([['2', 2, 1, 0, [27, 307, 313, 313, 25, 1550]], ['3', 3, 2, 1, [27, 307, 313, 313, 338]], ['3-no-kit', 3, 1, 1, []]] as const).map(([name, journal, comp, garlic, pack]): BenchCase => {
      const { inventory = [], ...preset } = PRESETS.quest_fishingcompo!, inside = pack.length === 0;
      return { key: `extra:fishing-contest-resume-${name}`, script: 'scripts/aio-quester.ts', preset: 'quest_fishingcompo', scriptArgs: ['sweep', 'fishingcompo'], timeoutMs: 600_000,
        presetConfig: { ...preset, position: inside ? { x: 2638, z: 3446, level: 0 } : { x: 2757, z: 3478, level: 0 }, varps: { ...preset.varps, 11: journal, 12: comp, 13: garlic }, coins: 0,
          inventory: pack.map(id => ({ id, count: 1 })), bank: [...inventory.filter(i => i.id !== 563 && i.id !== 556), ...(inside ? [{ id: 27, count: 1 }] : []), { id: 563, count: 8 }, { id: 556, count: 200 }, { id: 995, count: 1000 }, { id: 329, count: 40 }] },
        pass: s => ok(s) && /^MILESTONE 100 /m.test(s) && new RegExp(`^QUEST_SWEEP_RESUME .*"stage":${inside ? 1 : journal},`, 'm').test(s) };
    }),
    ...FAVOUR_CASES,
    ...AHOY_CASES,
    ...MDAUGHTER_CASES,
    ...ROVING_CASES,
    ...DESERT_QUEST_CASES,
    ...TREASURE_CASES,
  ];
}

// One Small Favour with the bank, the pack and the worn kit of live Haggisnt at its Slayer row: every skill but Slayer 99, one
// grimy guam, one pigeon cage, no steel bar. The resume cases start at %onesmallfavour (416) and its bits (417) with the quest
// items of that state in the pack: 60 with one guam in the bank, 120 with two lights fixed, a third one searched and no
// chisel, 150 with the scroll and the pickaxe in the bank, 180 with the broken vane parts and the bars in the bank, 215 with one
// of the gang dead, 245 with one cage, 285 with one lamp used and the other lost.
const FAVOUR_EXCEPT = ['onesmallfavour', 'demonstart', 'princequest', 'sheep', 'vampire', 'hetty', 'fenk_quest', 'cogquest', 'chompybird', 'mcannon', 'fishingcompo',
  'fluffs', 'hazeelcultquest', 'scorpcatcher', 'totemquest', 'druidspirit', 'tbwt_main', 'misc_quest', 'viking', 'horrorquest', 'hauntedmine'];
const FAVOUR_LIVE = {
  skills: Object.fromEntries(['Attack', 'Strength', 'Defence', 'Hitpoints', 'Prayer', 'Magic', 'Ranged', 'Cooking', 'Woodcutting', 'Fletching',
    'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Runecraft'].map(s => [s, 99])),
  equipment: [{ id: 1169, count: 1, slot: 0 }, { id: 1725, count: 1, slot: 2 }, { id: 1231, count: 1, slot: 3 }, { id: 1133, count: 1, slot: 4 },
    { id: 1540, count: 1, slot: 5 }, { id: 1097, count: 1, slot: 7 }, { id: 776, count: 1, slot: 9 }, { id: 3105, count: 1, slot: 10 }],
  runes: [{ id: 556, count: 421 }, { id: 563, count: 91 }, { id: 554, count: 41 }, { id: 557, count: 51 }, { id: 555, count: 51 }, { id: 995, count: 4485 }],
  bank: [{ id: 1931, count: 4 }, { id: 2349, count: 6 }, { id: 1925, count: 6 }, { id: 440, count: 1 }, { id: 946, count: 2 }, { id: 1511, count: 1 },
    { id: 2351, count: 2 }, { id: 560, count: 18 }, { id: 199, count: 1 }, { id: 201, count: 5 }, { id: 205, count: 3 }, { id: 425, count: 1 },
    { id: 590, count: 1 }, { id: 1755, count: 1 }, { id: 1523, count: 1 }, { id: 1265, count: 1 }, { id: 233, count: 1 }, { id: 1607, count: 1 },
    { id: 1625, count: 1 }, { id: 1329, count: 1 }, { id: 333, count: 4 }, { id: 329, count: 6 }, { id: 1387, count: 1 }, { id: 1383, count: 1 }],
};
const FAVOUR_CASES: BenchCase[] = ([
  ['extra:favour-full', 0, 0, 2383, 4458, 0, [772, 177, 1590, 4155, 329, 329, 329, 329, 329, 329], []],
  ['extra:favour-resume-60', 60, 0, 3229, 3437, 0, [2353, 2349, 2351, 1931, 329], [1265]],
  ['extra:favour-resume-120', 120, (1 << 1) | (1 << 2) | (1 << 12) | (1 << 11) | (1 << 10), 2544, 2971, 0, [1629, 4425, 2353, 2349, 2351], [1755]],
  ['extra:favour-resume-150', 150, 510 | (1 << 25), 2662, 3305, 0, [4428, 425, 425, 425, 425, 425, 1931, 2353, 2349, 2351, 2347], []],
  ['extra:favour-resume-180', 180, 510 | (1 << 25), 2702, 3475, 3, [4429, 4431, 4433, 425, 425, 425, 425, 425, 1931, 2347], []],
  ['extra:favour-resume-215', 215, 510 | (1 << 25) | (7 << 20), 2965, 9813, 0, [4416, 1931, 425, 425, 425, 425, 425], []],
  ['extra:favour-resume-245', 245, 510 | (1 << 25) | (7 << 20), 3229, 3437, 0, [], []],
  ['extra:favour-lamp-lost', 285, 510 | (1 << 25) | (7 << 20) | (1 << 29), 3185, 3436, 0, [], []],
] as const).map(([key, stage, multi, x, z, level, pack, without]) => ({
  key, ...(stage ? { script: 'scripts/generated/quest-favour.ts', scriptArgs: [] } : { script: 'scripts/aio-quester.ts', scriptArgs: ['favour'] }),
  preset: 'fresh_lumbridge', timeoutMs: 1_200_000,
  pass: (s: string) => ok(s) && new RegExp(`^FAVOUR_START .*"stage":${stage},`, 'm').test(s)
    && new RegExp(`^FAVOUR_LAMPS .*"xp":${key.endsWith('lamp-lost') ? 100_000 : 200_000},"left":0`, 'm').test(s),
  presetConfig: { position: { x, z, level }, skills: { ...FAVOUR_LIVE.skills, Slayer: 75 }, coins: 0, equipment: FAVOUR_LIVE.equipment,
    varps: { ...completeQuestVarps(FAVOUR_EXCEPT), 165: 30, 212: 14, 416: stage, 417: multi },
    inventory: [...FAVOUR_LIVE.runes, ...pack.map(id => ({ id, count: 1 }))],
    bank: FAVOUR_LIVE.bank.filter(i => !(without as readonly number[]).includes(i.id)) },
} as BenchCase));
// Both lamps on Runecraft at the lowest level that a lamp takes: 100,000 before the rate of 25, so 250,000 XP a lamp. One lamp
// is in the pack and Yanni gives the lost one again.
FAVOUR_CASES.push({ ...FAVOUR_CASES[7]!, key: 'extra:favour-lamps-runecraft', scriptArgs: ['LAMP_SKILL=runecraft'],
  pass: (s: string) => ok(s) && /^FAVOUR_LAMPS \{"skill":"Runecraft","xp":500000,"left":0\}/m.test(s),
  presetConfig: { ...FAVOUR_CASES[7]!.presetConfig!, skills: { ...FAVOUR_LIVE.skills, Runecraft: 30 },
    varps: { ...FAVOUR_CASES[7]!.presetConfig!.varps, 417: 510 | (1 << 25) | (7 << 20) }, inventory: [...FAVOUR_LIVE.runes, { id: 4447, count: 1 }] },
});
// Both lamps on Smithing for an Iron Man who plays for the Smithing board alone: the skills, the bank and the worn kit of live
// HaggisIronSm at its furnace row, and the levels that Druidic Ritual, Jungle Potion, Shilo Village and the gnome course give.
// The start is Yanni's village, where Shilo Village ends. -poor has 300 coins and none of the ore, -fresh also has no 99.
const SMITH_DONE = ['cookquest', 'doricquest', 'prieststart', 'imp', 'squire', 'waterfall_quest', 'arenaquest', 'seaslugquest', 'desertrescue', 'treequest',
  'runemysteries', 'druidquest', 'junglepotion', 'zombiequeen'];
const SMITH_OPEN = (JSON.parse(readFileSync(new URL('../../knowledge/quests.json', import.meta.url), 'utf8')) as { varp: string }[]).map(q => q.varp).filter(v => !SMITH_DONE.includes(v));
const SMITH_LIVE = {
  skills: { Attack: 99, Strength: 84, Defence: 41, Hitpoints: 49, Prayer: 47, Magic: 44, Cooking: 33, Woodcutting: 35, Fletching: 12, Fishing: 74, Firemaking: 31,
    Crafting: 38, Smithing: 90, Mining: 99, Herblore: 28, Agility: 36, Thieving: 99 },
  equipment: [{ id: 1265, count: 1, slot: 3 }],
  bank: [{ id: 440, count: 970 }, { id: 2349, count: 7 }, { id: 2351, count: 5 }, { id: 1931, count: 2 }, { id: 1925, count: 1 }, { id: 2347, count: 1 }, { id: 946, count: 1 },
    { id: 1511, count: 1 }, { id: 1329, count: 1 }, { id: 1725, count: 1 }, { id: 590, count: 1 }, { id: 314, count: 586 }, { id: 556, count: 8 }],
};
FAVOUR_CASES.push(...([
  ['', {}, 15_448, SMITH_LIVE.bank],
  ['-poor', {}, 300, SMITH_LIVE.bank.filter(i => i.id !== 440)],
  ['-fresh', { Attack: 83, Strength: 83, Mining: 30, Smithing: 88, Fishing: 1, Thieving: 1 }, 300, SMITH_LIVE.bank.filter(i => i.id !== 440)],
] as const).map(([tag, skills, coins, bank]) => ({
  key: `extra:favour-iron-smith${tag}`, script: 'scripts/generated/quest-favour.ts', scriptArgs: ['LAMP_SKILL=smithing'], preset: 'fresh_lumbridge', timeoutMs: 1_800_000, solo: true,
  pass: (s: string) => ok(s) && /^FAVOUR_LAMPS \{"skill":"Smithing","xp":500000,"left":0\}/m.test(s),
  presetConfig: { position: { x: 2852, z: 2955, level: 0 }, skills: { ...SMITH_LIVE.skills, ...skills }, coins: 0, equipment: SMITH_LIVE.equipment,
    varps: completeQuestVarps(SMITH_OPEN), inventory: [{ id: 995, count: 300 }], bank: [{ id: 995, count: coins }, ...bank] },
} as BenchCase)));
// The whole furnace row of the order SmithOnly with the cut smith-lamps, from the bank, the levels and the place of live HaggisIronSm.
const SMITH_ROW_OPEN = [...SMITH_OPEN, 'runemysteries', 'druidquest', 'junglepotion', 'zombiequeen'];
FAVOUR_CASES.push({
  key: 'extra:smith-lamps-row', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', bankSeen: 'account', timeoutMs: 2_400_000,
  scriptArgs: ['scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --row smith-iron-furnace IRONMAN_PLAN_ACCOUNT=SmithOnly IRONMAN_ELIGIBLE=1'],
  pass: (s: string) => /FAVOUR_LAMPS \{"skill":"Smithing","xp":500000,"left":0\}/.test(s) && /^\s*\|?\s*PLAN_ROW_DONE /m.test(s),
  presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { ...SMITH_LIVE.skills, Crafting: 1, Herblore: 1, Agility: 1 }, equipment: SMITH_LIVE.equipment, coins: 0,
    varps: completeQuestVarps(SMITH_ROW_OPEN), inventory: [{ id: 995, count: 930 }],
    bank: [...SMITH_LIVE.bank, { id: 995, count: 15_448 }, { id: 1794, count: 4 }, { id: 2132, count: 1 }, { id: 2134, count: 1 }, { id: 2136, count: 1 }, { id: 2138, count: 1 },
      { id: 954, count: 3 }, { id: 1759, count: 1 }, { id: 1059, count: 1 }, { id: 1357, count: 1 }, { id: 1351, count: 1 }, { id: 52, count: 90 }, { id: 303, count: 1 }, { id: 1823, count: 2 }] },
} as BenchCase);
// A start at the door of the Ardougne druid tower: the pack holds all that the bank had for the first supplies, one guam is
// missing and other players hold the tower. The way goes on to the mine, and the guam comes from the Taverley druids.
FAVOUR_CASES.push({ ...FAVOUR_CASES[0]!, key: 'extra:favour-resume-tower', script: 'scripts/generated/quest-favour.ts', scriptArgs: ['HERBS=taverley'], bankSeen: true,
  pass: (s: string) => FAVOUR_CASES[0]!.pass!(s) && !/"label":"favour kit"/.test(s),
  presetConfig: { ...FAVOUR_CASES[0]!.presetConfig!, position: { x: 2565, z: 3356, level: 0 },
    inventory: [249, 251, 255, 1755, 1265, 440, 946, 1511].map(id => ({ id, count: 1 }))
      .concat([[556, 421], [563, 89], [554, 41], [557, 51], [555, 49], [995, 4485]].map(([id, count]) => ({ id: id!, count: count! }))),
    bank: [{ id: 424, count: 2 }, { id: 425, count: 1 }, { id: 2349, count: 6 }, { id: 2351, count: 2 }, { id: 1931, count: 4 }, { id: 946, count: 1 }, { id: 201, count: 4 },
      { id: 205, count: 2 }, { id: 329, count: 12 }, { id: 333, count: 4 }, { id: 233, count: 1 }, { id: 772, count: 1 }, { id: 4155, count: 1 }] } });
// A start among the citizens of Yanille at the tea step, one guam short: the lockpick is in the bank beside the druid room.
FAVOUR_CASES.push({ ...FAVOUR_CASES[0]!, key: 'extra:favour-resume-80', script: 'scripts/generated/quest-favour.ts', scriptArgs: [], bankSeen: true,
  pass: (s: string) => ok(s) && /^FAVOUR_START .*"stage":80,/m.test(s) && /^HERB_PLACE .*"place":"yanille"/m.test(s) && /^FAVOUR_LAMPS .*"xp":200000,"left":0/m.test(s),
  presetConfig: { ...FAVOUR_CASES[0]!.presetConfig!, position: { x: 2566, z: 3083, level: 0 },
    varps: { ...FAVOUR_CASES[0]!.presetConfig!.varps, 416: 80 },
    inventory: [249, 251, 255, 1755, 1265, 4456, 946, 1511, 4416, 2353].map(id => ({ id, count: 1 }))
      .concat([[556, 409], [563, 81], [554, 40], [557, 48], [555, 45], [995, 4235]].map(([id, count]) => ({ id: id!, count: count! }))),
    bank: [{ id: 1523, count: 1 }, { id: 424, count: 2 }, { id: 425, count: 1 }, { id: 2349, count: 6 }, { id: 2351, count: 2 }, { id: 1931, count: 4 }, { id: 946, count: 1 },
      { id: 201, count: 4 }, { id: 205, count: 2 }, { id: 329, count: 12 }, { id: 333, count: 4 }, { id: 233, count: 1 }, { id: 772, count: 1 }, { id: 4155, count: 1 }] } });
// The landing lights with one jade broken and no coins, at the least Crafting level, where the chisel smashes about three gems
// of the six that can break: the new gems are paid with the coins of the knights of Ardougne.
FAVOUR_CASES.push({ ...FAVOUR_CASES[2]!, key: 'extra:favour-lights-no-coins', solo: true,
  pass: (s: string) => ok(s) && /^FAVOUR_START .*"stage":120,/m.test(s) && /^FAVOUR_GEM_COINS .*"from":0,/m.test(s) && /^FAVOUR_LAMPS .*"left":0/m.test(s),
  presetConfig: { ...FAVOUR_CASES[2]!.presetConfig!, skills: { ...FAVOUR_LIVE.skills, Slayer: 75, Crafting: 25 },
    varps: { ...FAVOUR_CASES[2]!.presetConfig!.varps, 417: 1 << 9 },
    inventory: [...FAVOUR_LIVE.runes.filter(i => i.id !== 995), ...[1755, 4425, 2353, 2349, 2351].map(id => ({ id, count: 1 }))] } });
// The coin farm after a death banked a full pack with the items of the quest, and their owners give no second one: the scroll and
// the tincture, and the chicken cages.
FAVOUR_CASES.push(...([['extra:favour-goods-banked', 3, 150, [2349, 2351, 2347, 1931], [[4428, 1], [4416, 1]]],
  ['extra:favour-cages-banked', 6, 250, [], [[4443, 5]]]] as const).map(([key, base, stage, held, goods]) => ({
  ...FAVOUR_CASES[base]!, key, bankSeen: true, solo: true,
  pass: (s: string) => ok(s) && new RegExp(`^FAVOUR_START .*"stage":${stage},`, 'm').test(s) && /"label":"favour own goods"/.test(s)
    && !/^FAVOUR_LOST/m.test(s) && /^FAVOUR_LAMPS .*"left":0/m.test(s),
  presetConfig: { ...FAVOUR_CASES[base]!.presetConfig!, varps: { ...FAVOUR_CASES[base]!.presetConfig!.varps, 416: stage },
    inventory: [...FAVOUR_LIVE.runes, ...held.map(id => ({ id, count: 1 }))],
    bank: [...FAVOUR_LIVE.bank, ...goods.map(([id, count]) => ({ id, count }))] },
} as BenchCase)));
// The bank was not seen, so the stop for the pigeon cages finds the chicken cages, and nobody has to be paid.
FAVOUR_CASES.push({ ...FAVOUR_CASES[6]!, key: 'extra:favour-cages-unseen', solo: true,
  pass: (s: string) => ok(s) && /^FAVOUR_START .*"stage":250,/m.test(s) && !/PICKPOCKET_RECEIPT|"label":"favour coins"/.test(s) && /^FAVOUR_LAMPS .*"left":0/m.test(s),
  presetConfig: { ...FAVOUR_CASES[6]!.presetConfig!, varps: { ...FAVOUR_CASES[6]!.presetConfig!.varps, 416: 250 },
    inventory: FAVOUR_LIVE.runes.filter(i => i.id !== 995), bank: [...FAVOUR_LIVE.bank, { id: 4443, count: 5 }] } });
// A death took the item and the coins: its owner sells another one, paid by the bank (-bank) or by the knights of Ardougne.
const FAVOUR_KIT = [425, 425, 425, 425, 425, 1931, 2353, 2349, 2351, 2347], FAVOUR_LIT = 510 | (1 << 25), FAVOUR_VANE = FAVOUR_LIT | (7 << 20);
FAVOUR_CASES.push(...([
  ['old-mattress', 130, FAVOUR_LIT, FAVOUR_KIT, 4425], ['mattress', 135, FAVOUR_LIT, FAVOUR_KIT, 4426],
  ['vane-part', 180, FAVOUR_LIT, [...FAVOUR_KIT, 4429, 4431], 0], ['vane-parts-2', 180, FAVOUR_LIT, [...FAVOUR_KIT, 4429], 0], ['vane-parts-3', 180, FAVOUR_LIT, FAVOUR_KIT, 0],
  ['clay', 235, FAVOUR_VANE, [4416, 425, 425, 425, 425, 425], 0], ['salts', 240, FAVOUR_VANE, [4416, 1931, 425, 425, 425, 425, 425], 4442], ['mahogany', 275, FAVOUR_VANE, [], 4445],
] as const).flatMap(([name, stage, multi, held, item]) => ['bank', 'knights'].map(payer => ({
  ...FAVOUR_CASES[3]!, key: `extra:favour-lost-${name}-${payer}`, bankSeen: true, solo: true,
  pass: (s: string) => ok(s) && new RegExp(`^FAVOUR_START .*"stage":${stage},`, 'm').test(s) && (!item || new RegExp(`^FAVOUR_LOST .*"item":${item},`, 'm').test(s))
    && /^PICKPOCKET_RECEIPT .*"effect":"success"/m.test(s) === (payer === 'knights') && /^FAVOUR_LAMPS .*"left":0/m.test(s),
  presetConfig: { ...FAVOUR_CASES[3]!.presetConfig!, varps: { ...FAVOUR_CASES[3]!.presetConfig!.varps, 416: stage, 417: multi },
    inventory: [...FAVOUR_LIVE.runes.filter(i => i.id !== 995), ...held.map(id => ({ id, count: 1 }))],
    bank: [...FAVOUR_LIVE.bank, ...(payer === 'bank' ? [{ id: 995, count: 1500 }] : [])] },
} as BenchCase))));
// The fight with the Slagilith without prayer points or a meal: the whole quest, the state in which a lost fight ends (Varrock,
// 22 hitpoints, the scroll in the pack), a fight that starts unready, so the account leaves it and comes back, and the gang.
const FAVOUR_HURT_PACK = [2347, 4428, 424, 2349, 1231, 2351, 1931, 425, 4416, 424, 424, 2353, 424].map(id => ({ id, count: 1 }))
  .concat([[556, 393], [563, 69], [554, 39], [557, 44], [555, 40], [995, 4235]].map(([id, count]) => ({ id: id!, count: count! })));
FAVOUR_CASES.push(
  { ...FAVOUR_CASES[5]!, key: 'extra:favour-gang-bare', presetConfig: { ...FAVOUR_CASES[5]!.presetConfig!, current: { Prayer: 0 } } },
  { ...FAVOUR_CASES[0]!, key: 'extra:favour-full-bare', pass: (s: string) => FAVOUR_CASES[0]!.pass!(s) && /^FAVOUR_PRAY .*"ok":true/m.test(s) && /"label":"favour second kit"/.test(s),
    presetConfig: { ...FAVOUR_CASES[0]!.presetConfig!, current: { Prayer: 0 },
      inventory: [...FAVOUR_LIVE.runes, ...[772, 177, 1590, 4155].map(id => ({ id, count: 1 }))] } },
  // What a kit in the bank is worth: the two guams that the bank lacks, and then the steel, the bowl, the cup, the cages and the hammer too.
  ...([['extra:favour-full-herbs', [[199, 1]]], ['extra:favour-full-kit', [[199, 1], [2353, 4], [1923, 1], [1980, 1], [425, 4], [2347, 1]]]] as const).map(([key, more]) => ({
    ...FAVOUR_CASES[0]!, key, presetConfig: { ...FAVOUR_CASES[0]!.presetConfig!,
      bank: [...FAVOUR_LIVE.bank.map(i => ({ id: i.id, count: i.count + (more.find(([id]) => id === i.id)?.[1] ?? 0) })),
        ...more.filter(([id]) => !FAVOUR_LIVE.bank.some(i => i.id === id)).map(([id, count]) => ({ id, count }))] },
  } as BenchCase)),
  // Mining 40 cannot use the rune pickaxe of the bank: the ore of the steel bars needs the adamant one.
  { ...FAVOUR_CASES[0]!, key: 'extra:favour-full-mining-40', presetConfig: { ...FAVOUR_CASES[0]!.presetConfig!, skills: { ...FAVOUR_CASES[0]!.presetConfig!.skills, Mining: 40 },
    bank: [...FAVOUR_LIVE.bank.filter(i => i.id !== 1265), { id: 1275, count: 1 }, { id: 1271, count: 1 }] } } as BenchCase,
  // fightLost leaves at 41 of 99 Hitpoints, so -fight-again starts at 40: from 44 a lucky account won without a retreat.
  ...([['extra:favour-resume-150-hurt', 3211, 3425, 22, []], ['extra:favour-fight-again', 2617, 9835, 40, ['FIGHT=raw']]] as const).map(([key, x, z, hp, args]) => ({
    ...FAVOUR_CASES[3]!, key, scriptArgs: [...args], bankSeen: true,
    pass: (s: string) => FAVOUR_CASES[3]!.pass!(s) && /^FAVOUR_PRAY .*"ok":true/m.test(s) && (args.length > 0) === /^FAVOUR_FIGHT_LEFT /m.test(s),
    presetConfig: { ...FAVOUR_CASES[3]!.presetConfig!, position: { x, z, level: 0 }, current: { Prayer: 0, Hitpoints: hp }, inventory: FAVOUR_HURT_PACK,
      equipment: [...FAVOUR_LIVE.equipment.filter(i => i.slot !== 3), { id: 1265, count: 1, slot: 3 }],
      bank: [{ id: 1931, count: 3 }, { id: 2349, count: 5 }, { id: 1925, count: 6 }, { id: 946, count: 2 }, { id: 2351, count: 1 }, { id: 560, count: 18 },
        { id: 201, count: 4 }, { id: 2327, count: 3 }, { id: 205, count: 2 }, { id: 329, count: 12 }, { id: 333, count: 4 }, { id: 772, count: 1 }, { id: 4155, count: 1 },
        { id: 424, count: 1 }, { id: 1755, count: 1 }, { id: 1923, count: 1 }, { id: 1511, count: 1 }, { id: 1523, count: 1 }] },
  } as BenchCase)));
// The Slayer row of the plan from the same state: the quest and its lamps, then the tasks up to 99.
FAVOUR_CASES.push({
  key: 'extra:slayer-row-favour', script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
  scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'slayer-99'], timeoutMs: 1_200_000,
  pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /^FAVOUR_LAMPS .*"xp":200000,"left":0/m.test(s) && /RESULT ok Slayer .*"level":99/.test(s),
  output: /Slayer .*"ticks":(\d+)/,
  // The shared order asks for 147 quest points after this row, so the state has the quests of extra:slayer-row-sale-bare with
  // this one open. IRONMAN_PLAN_ACCOUNT plays the row in the order of an account.
  presetConfig: { ...FAVOUR_CASES[0]!.presetConfig!, bank: [...FAVOUR_LIVE.bank, { id: 187, count: 1 }],
    varps: { ...questPointVarps(147), 165: 30, 212: 14, 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 161: 10, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 328: 15, 335: 110,
      351: 10 + (15 << 12) + (511 << 16), 416: 0, 417: 0 } },
});
// The tasks of the row from the goods of a live run at Slayer 85 with 45 laws, which do not last to 99.
FAVOUR_CASES.push({
  key: 'extra:slayer-row-few-laws', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: ['99'], timeoutMs: 1_200_000, bankSeen: true,
  pass: (s: string) => /RESULT ok Slayer .*"level":99/.test(s),
  output: /Slayer .*"ticks":(\d+)/,
  presetConfig: { ...FAVOUR_CASES.at(-1)!.presetConfig!, position: { x: 3097, z: 9904, level: 0 }, skills: { ...FAVOUR_LIVE.skills, Slayer: 85 },
    varps: { ...FAVOUR_CASES.at(-1)!.presetConfig!.varps, 416: 285 },
    equipment: FAVOUR_LIVE.equipment.map(i => ({ ...i, id: i.id === 1133 ? 426 : i.id === 1097 ? 428 : i.id })),
    inventory: [...[4155, 772, 1590, 3857, 175, 177, 177, 177, 177, 329, 329, 329, 329, 329, 329].map(id => ({ id, count: 1 })),
      ...[[556, 337], [563, 45], [554, 33], [557, 39], [555, 29], [995, 2194]].map(([id, count]) => ({ id: id!, count: count! }))],
    bank: [{ id: 294, count: 1 }, { id: 564, count: 9 }, { id: 329, count: 6 }, { id: 313, count: 24 }, { id: 2327, count: 3 }, { id: 2323, count: 3 }, { id: 1755, count: 1 }] },
});
// The last stage of an Iron Man Slayer run, Slayer 89 to 99, with the goods, the quests and the open monkey task of a live run.
// It plays through the live module, which attaches the shop guard and the loot guard.
const SLAYER_89_QUESTS = new Set(['cookquest', 'runemysteries', 'doricquest', 'prieststart', 'imp', 'squire', 'waterfall_quest', 'arenaquest', 'treequest', 'grandtree', 'junglepotion', 'arthur', 'seaslugquest',
  'zombiequeen', 'druidquest', 'grail', 'mm_main', 'zanaris']);
const SLAYER_89_OPEN = (JSON.parse(readFileSync(new URL('../../knowledge/quests.json', import.meta.url), 'utf8')) as { varp: string }[])
  .map(q => q.varp).filter(varp => !SLAYER_89_QUESTS.has(varp));
FAVOUR_CASES.push({
  key: 'extra:slayer-89-99-row', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
  scriptArgs: ['scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --row slayer-99 IRONMAN_PLAN_ACCOUNT=SlayOnly IRONMAN_ELIGIBLE=1'], timeoutMs: 2_400_000, bankSeen: 'account',
  pass: (s: string) => /RESULT ok Slayer .*"level":99/.test(s) && /PLAN_ROW_DONE /.test(s) && /RESULT ok chain /.test(s) && !/RESULT fail /.test(s),
  presetConfig: { position: { x: 2375, z: 3432, level: 0 },
    skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 76, Crafting: 69, Agility: 76, Thieving: 99, Herblore: 50, Mining: 61, Smithing: 84, Woodcutting: 40, Fishing: 74, Slayer: 89 },
    varps: { ...completeQuestVarps(SLAYER_89_OPEN), 372: PRESETS.quest_mm_s130!.varps![372]!, 373: 2 << 2, 365: 10, 43: 1, 394: 22, 395: 5, 416: 285, 417: 510 | (1 << 25) | (7 << 20) | (2 << 29) },
    equipment: [{ id: 616, count: 1, slot: 2 }, { id: 4587, count: 1, slot: 3 }],
    inventory: [...[954, 772, 177, 295, 4155, 379, 177, 177, 175].map(id => ({ id, count: 1 })), ...[[563, 40], [556, 114], [557, 22], [555, 26], [995, 1852]].map(([id, count]) => ({ id: id!, count: count! }))],
    bank: [{ id: 4031, count: 1 }, { id: 4021, count: 1 }, { id: 563, count: 23 }, { id: 556, count: 46 }, { id: 554, count: 66 }, { id: 564, count: 4 }, { id: 1607, count: 2 }, { id: 1601, count: 3 }, { id: 2357, count: 1 }, { id: 1595, count: 1 }] },
});
// A monkey task at the Monkey Guards of Ape Atoll (atoll-guards.ts), from Turael with the goods of a live Iron Man run. Level 53 needs the
// last of the 32 kills. The -row case plays that run on from Slayer 89 to 99 with its 17 quests.
const ATOLL_ROW_VARPS = new Set(['cookquest', 'runemysteries', 'doricquest', 'prieststart', 'imp', 'squire', 'waterfall_quest', 'arenaquest', 'treequest', 'grandtree', 'junglepotion', 'arthur', 'seaslugquest',
  'zombiequeen', 'druidquest', 'grail', 'mm_main']);
const ATOLL_ROW_OPEN = (JSON.parse(readFileSync(new URL('../../knowledge/quests.json', import.meta.url), 'utf8')) as { varp: string }[])
  .map(q => q.varp).filter(varp => !ATOLL_ROW_VARPS.has(varp));
for (const [name, from, target, left] of [['', 1, 53, 32], ['-row', 89, 99, 22]] as const) FAVOUR_CASES.push({
  key: 'extra:slayer-atoll-guards' + name, solo: true, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: [String(target), 'CAP=45000'], timeoutMs: name === '-row' ? 2_400_000 : 300_000, bankSeen: true,
  pass: (s: string) => new RegExp('RESULT ok Slayer .*"level":' + target).test(s) && (name === '-row' || /MILESTONE slayer task=monkeys credited=32 xp=41600/.test(s)),
  output: /Slayer .*"ticks":(\d+)/,
  presetConfig: { position: name === '-row' ? { x: 2375, z: 3432, level: 0 } : { x: 2931, z: 3536, level: 0 },
    skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 76, Crafting: 69, Agility: 76, Thieving: 99, Herblore: 50, Mining: 61, Smithing: 84, Woodcutting: 40, Fishing: 74, Slayer: from },
    varps: { ...completeQuestVarps(ATOLL_ROW_OPEN), 372: PRESETS.quest_mm_s130!.varps![372]!, 373: 2 << 2, 365: 10, 43: 1, 394: left, 395: name === '-row' ? 5 : 1 },
    equipment: [{ id: 616, count: 1, slot: 2 }, { id: 4587, count: 1, slot: 3 }],
    inventory: [...[954, 772, 177, 295, 4155, 379, 177, 177, 175].map(id => ({ id, count: 1 })), ...[[563, 40], [556, 114], [557, 22], [555, 26], [995, 1852]].map(([id, count]) => ({ id: id!, count: count! }))],
    bank: [{ id: 4031, count: 1 }, { id: 4021, count: 1 }, { id: 563, count: 23 }, { id: 556, count: 46 }, { id: 554, count: 66 }, { id: 564, count: 4 }, { id: 1601, count: 3 }, { id: 2357, count: 1 }, { id: 1595, count: 1 }] },
});
// The last tasks of the row with 64 laws, no air rune and a purse that pays none: the knights pay for them.
FAVOUR_CASES.push({
  key: 'extra:slayer-airs-no-coins', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: ['99'], timeoutMs: 900_000, bankSeen: true,
  pass: (s: string) => /SLAYER_RELOAD \{"why":"airs","act":"purse"/.test(s) && /SLAYER_RUNES .*"bought":true/.test(s) && /RESULT ok Slayer .*"level":99/.test(s),
  output: /Slayer .*"ticks":(\d+)/,
  presetConfig: { ...FAVOUR_CASES.find(c => c.key === 'extra:slayer-89-99-row')!.presetConfig!, skills: { ...FAVOUR_LIVE.skills, Slayer: 94, Thieving: 99 },
    inventory: [...[4155, 772, 1590, 3857, 175, 177, 177, 177, 177, 329, 329, 329, 329, 329, 329].map(id => ({ id, count: 1 })),
      ...[[563, 6], [554, 35], [995, 3400]].map(([id, count]) => ({ id: id!, count: count! }))],
    bank: [{ id: 294, count: 1 }, { id: 563, count: 58 }, { id: 564, count: 9 }, { id: 329, count: 6 }, { id: 313, count: 24 }, { id: 2327, count: 3 }, { id: 2323, count: 3 }, { id: 1755, count: 1 }] },
});
/** The bank of a live run in its Slayer row: Runecraft is 99, and of the pickaxes only the bronze one is left. */
const LAW_BATCH_BANK = [[1458, 1], [1438, 1], [1446, 1], [1383, 1], [1265, 1], [559, 367], [564, 9], [329, 6], [313, 24], [2327, 3], [2323, 3], [1755, 1], [294, 1], [1329, 1]].map(([id, count]) => ({ id: id!, count: count! }));
const FEW_LAWS = FAVOUR_CASES.find(c => c.key === 'extra:slayer-row-few-laws')!.presetConfig!;
FAVOUR_CASES.push({
  // The whole row from the middle of a blue dragon task with 40 laws: the batch, the gear back from the bank, the open task, then 99.
  key: 'extra:slayer-row-law-batch', script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
  scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'slayer-99'], timeoutMs: 1_200_000, bankSeen: 'account',
  pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /RESULT ok law-stock .*"essence":[1-9]/.test(s) && /RESULT ok Slayer .*"level":99/.test(s)
    && /SLAYER_TASK_START \{"task":"blue dragons","left":40/.test(s) && /weapon=1231/.test(s) && !/weapon=(?!1231)\d/.test(s),
  output: /Slayer .*"ticks":(\d+)/,
  presetConfig: { ...FEW_LAWS, position: { x: 2897, z: 9766, level: 0 }, skills: { ...FAVOUR_LIVE.skills, Slayer: 87 },
    varps: { ...FEW_LAWS.varps, 394: 40, 395: 25, 417: 510 | (1 << 25) | (7 << 20) | (2 << 29) },
    inventory: FEW_LAWS.inventory!.map(i => i.id === 563 ? { ...i, count: 40 } : i), bank: LAW_BATCH_BANK },
}, ...([
  // A batch that stopped in the essence mine, and one that stopped before the Law altar with half of its laws made.
  ['extra:law-stock-resume-mine', 2913, 4839, [[1265, 1], [1436, 10]], [[1436, 28], [563, 38], [556, 325], [555, 26]], 75, 99],
  ['extra:law-stock-resume-entrana', 2857, 3370, [[1458, 1], [1436, 25], [563, 1], [556, 3], [555, 1]], [[1436, 25], [563, 62], [556, 322], [555, 25], [1265, 1]], 50, 99],
  // At Runecraft 54 the stock takes the same essence: it holds none for the training to 99.
  ['extra:law-stock-level-54', 2857, 3370, [[1458, 1], [1436, 25], [563, 1], [556, 3], [555, 1]], [[1436, 25], [563, 62], [556, 322], [555, 25], [1265, 1]], 50, 54],
] as const).map(([key, x, z, pack, bank, essence, runecraft]): BenchCase => ({
  key, script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['LAW_STOCK=104', 'CAP=6000'], timeoutMs: 300_000,
  pass: (s: string) => new RegExp(`^RESULT ok law-stock .*"essence":${essence},`, 'm').test(s),
  output: /law-stock .*"ticks":(\d+)/,
  // 64: the place of the wizard in Yanille, where the portal of the mine leads (essence_mine.rs2).
  presetConfig: { ...FEW_LAWS, skills: { ...FEW_LAWS.skills, Runecraft: runecraft }, varps: { ...FEW_LAWS.varps, 64: ((40 * 64 + 31) << 14) + 48 * 64 + 14 }, position: { x, z, level: 0 }, equipment: [], inventory: pack.map(([id, count]) => id === 1436 ? Array.from({ length: count }, () => ({ id: id as number, count: 1 })) : [{ id: id as number, count: count as number }]).flat(),
    bank: [...LAW_BATCH_BANK.filter(i => !pack.some(([id]) => id === i.id) && !bank.some(([id]) => id === i.id)), ...bank.map(([id, count]) => ({ id: id as number, count: count as number }))] },
})));

// The Runecraft row and the Slayer row after it, from the bank of a whole run (hosted run 52378149396, seed 8) at the start of
// each. IRONMAN_PUBLIC_PLAN with an order and its cuts plays them as the next account does: there the lamps of One Small Favour
// can be in either row.
const LATE_BANK: readonly (number | readonly [number, number])[] = [
  1171, 1205, 292, 297, 294, 1601, 76, 589, 298, 1468, 1469, 413, 552, 1277, 309, 2409, 2411, 788, 786, 784, 785, 787, 4021, 4031, 4020, 592, 676, 677, 687, 669, 670, 4035,
  759, 769, 440, 607, 605, 608, 611, 616, 1843, 1848, 1839, 1542, 2231, 1844, 1845, 1846, 602, 15, 16, 17, 1939, 1733, 2890, 35, 2888, 2886, 2887, 1785, 1775, 1357, 1586, 1588,
  1577, 1585, 58, 772, 2568, 1241, 74, 75, 1580, 86, 87, 88, 861, 886, 888, 1751, 1590, 231, 1506, 1063, 2376, 425, 423, 32, 426, 428, 430, 3206, 1035, 1033, 841, 3097, 1458,
  2146, 233, 1887, 1351, 1617, 28, 1635, 4084, 433, 952, 275, 1005, 303, 305, 341, 353, 1592, 1597, 1139, 1101, 177, 2952, 2327, 590, 3436, 3414, 3396, 279, 1387, 278, 284,
  285, 209, 215, 201, 203, 1755, 1511, 1625, 722, 1523, 1265, 1359, 975, 1495, 333,
  [1931, 4], [882, 25], [299, 40], [554, 73], [564, 11], [2349, 6], [1794, 3], [689, 3], [1059, 3], [1734, 2], [1061, 3], [946, 2], [229, 5], [1823, 2], [806, 6], [1793, 2],
  [1777, 2], [1925, 5], [56, 7], [313, 24], [847, 10], [2351, 2], [560, 16], [40, 25], [52, 10], [78, 6], [205, 3], [217, 3], [884, 650], [2313, 2], [1621, 5], [2323, 3],
  [960, 8], [199, 2], [1623, 2], [1627, 3], [1480, 3], [557, 2],
];
/** The quest values of the same bank. The arena door of Troll Stronghold talks to an account that never opened it (318). */
const LATE_VARPS: Readonly<Record<number, number>> = {
  5: 10, 14: 7, 17: 14, 26: 80, 27: 1, 29: 2, 30: 80, 31: 100, 32: 3, 34: 1, 60: 3, 62: 6, 63: 6, 65: 10, 66: 524286, 68: 16, 71: 4, 72: 2, 80: 4, 81: 1, 101: 111, 107: 5,
  111: 9, 112: 7, 113: 1, 116: 15, 117: 500, 122: 7, 130: 4, 131: 9, 133: 158, 134: 73941, 139: 75, 144: 100, 145: 4, 147: 6, 148: 11, 149: 256, 150: 160, 151: 2, 152: 1,
  159: 12, 160: 2, 161: 10, 165: 30, 175: 12, 176: 10, 184: 3, 186: 1, 187: 1, 188: 15, 192: 2, 197: 30, 198: 2208, 212: 14, 213: 916470, 214: 2, 226: 7, 264: 5, 281: 1000,
  288: 107, 291: 131, 299: 1073918, 302: 61, 303: 4, 307: 10, 314: 80, 315: 8, 317: 50, 318: 63, 328: 15, 329: 6, 335: 110, 336: 2055, 337: 10, 338: 5, 339: 85, 340: 568328453,
  365: 10, 371: 85911, 372: 6712247, 373: 745, 374: 20488, 385: 45,
};
/** A quest that is complete keeps its later value: Plague City goes to 30 with the scroll of the Ardougne teleport (165). */
const lateVarps = (): Record<number, number> => {
  const out: Record<number, number> = { ...LATE_VARPS };
  for (const [id, done] of Object.entries(questPointVarps(147))) out[Number(id)] = Math.max(done, out[Number(id)] ?? 0);
  // Horror from the Deep is a varbit (varp 351), so questPointVarps leaves it out. One Small Favour is not done yet.
  return { ...out, 351: 10, 416: 0, 417: 0 };
};
const lateRow = (key: string, row: string, runecraft: number, state: Partial<NonNullable<BenchCase['presetConfig']>>, bank: readonly (readonly [number, number])[], done: RegExp, output: RegExp): BenchCase => ({
  key, script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
  scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', row], bankSeen: 'account', timeoutMs: 1_200_000, output,
  pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && done.test(s),
  presetConfig: { varps: lateVarps(), ...state, skills: { ...FAVOUR_LIVE.skills, Runecraft: runecraft, Slayer: 1 },
    bank: [...LATE_BANK.map(i => typeof i === 'number' ? { id: i, count: 1 } : { id: i[0], count: i[1] }), ...bank.map(([id, count]) => ({ id, count }))] },
});
const withoutBank = (ids: readonly number[], c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig!, bank: c.presetConfig!.bank!.filter(i => !ids.includes(i.id)) } });
const withSlayer = (level: number, c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig!, skills: { ...c.presetConfig!.skills, Slayer: level } } });
const LATE_GEAR = [[1169, 0], [1478, 2], [1329, 3], [1133, 4], [1540, 5], [1097, 7], [776, 9], [3105, 10]] as const;
FAVOUR_CASES.push(
  lateRow('extra:rc-row', 'rc-fire-yanille', 1, { position: { x: 2655, z: 3283, level: 0 }, coins: 14_604, equipment: LATE_GEAR.map(([id, slot]) => ({ id, count: 1, slot })),
    inventory: Array.from({ length: 5 }, () => ({ id: 329, count: 1 })) }, [[1446, 1], [1438, 1], [1275, 1], [555, 1], [556, 13], [329, 3]],
  /^RESULT ok rc-body-loop .*"batches":1/m, /"totalTicks":(\d+)/),
  // A death took the law talisman: Dunstan gives another one on the way to the Law altar.
  withoutBank([1458], lateRow('extra:rc-row-no-talisman', 'rc-fire-yanille', 1, { position: { x: 2655, z: 3283, level: 0 }, coins: 14_604, equipment: LATE_GEAR.map(([id, slot]) => ({ id, count: 1, slot })),
    inventory: Array.from({ length: 5 }, () => ({ id: 329, count: 1 })) }, [[1446, 1], [1438, 1], [1275, 1], [555, 1], [556, 13], [329, 3]],
  /^RUNE_LOOP_TALISMAN \{"ok":true[^]*^RESULT ok rc-body-loop .*"batches":1/m, /"totalTicks":(\d+)/)),
  // The Guild visit spends what the farm of the row brings, and the quest pays the smithy and its fares after it.
  lateRow('extra:rc-row-low-coins', 'rc-fire-yanille', 1, { position: { x: 2655, z: 3283, level: 0 }, coins: 96, equipment: LATE_GEAR.map(([id, slot]) => ({ id, count: 1, slot })),
    inventory: Array.from({ length: 5 }, () => ({ id: 329, count: 1 })) }, [[1446, 1], [1438, 1], [1275, 1], [555, 1], [556, 13], [329, 3]],
  /^PLAN_ROW_FARM [^]*^FAVOUR_LAMPS .*"left":0[^]*^RESULT ok One Small Favour /m, /One Small Favour .* ticks=(\d+)/),
  // The next account trains Herblore at the wall of Rogue's Purse, so its bank can lack the herbs of the guam tea.
  withoutBank([199, 249, 201, 251, 205, 255], lateRow('extra:rc-row-no-herbs', 'rc-fire-yanille', 1, { position: { x: 2655, z: 3283, level: 0 }, coins: 14_604, equipment: LATE_GEAR.map(([id, slot]) => ({ id, count: 1, slot })),
    inventory: Array.from({ length: 5 }, () => ({ id: 329, count: 1 })) }, [[1446, 1], [1438, 1], [1275, 1], [555, 1], [556, 13], [329, 3]],
  /^RESULT ok rc-body-loop .*"batches":1/m, /"totalTicks":(\d+)/)),
  // The quest is done and one lamp is left. Its 100,000 XP takes Slayer 98 to 99, so the row needs no task.
  withSlayer(98, lateRow('extra:slayer-row-lamp-left', 'slayer-99', 99, { position: { x: 2524, z: 4834, level: 0 }, coins: 5_000, varps: { ...lateVarps(), 416: 300, 417: 2 ** 29 } },
    [[1231, 1], [555, 40], [556, 300], [557, 40], [563, 170], [329, 8]], /One Small Favour 300 lamps left 0 slayer=100000/, /One Small Favour .* ticks=(\d+)/)),
  lateRow('extra:slayer-row', 'slayer-99', 99, { position: { x: 2524, z: 4834, level: 0 }, coins: 0, equipment: [{ id: 1383, count: 1, slot: 3 }],
    inventory: [[1275, 1], [1446, 1], [556, 44], [563, 120], [559, 72]].map(([id, count]) => ({ id: id!, count: count! })) },
  [...LATE_GEAR.map(([id]) => [id, 1] as const), [1231, 1], [561, 1], [555, 12], [329, 8], [995, 6_981]], /RESULT ok Slayer .*"level":99/, /Slayer .*"ticks":(\d+)/),
);
// Roving Elves with the levels, the worn kit and the bank of live Haggisnt in its Slayer row: no rope, weapon and robes worn, the
// pebble and the key of the falls in the bank. The resume cases start with the quest items of the stage in the pack: at
// the elves after Eluned's word, in the tomb with the old seed and no rune, at the ledge with the new seed and no key, in the
// raised room after the planting, and at the elves for the gift with a full pack. extra:roving-early has the levels of the
// `next` order after its Regicide row and starts where Regicide ends, and extra:roving-no-laws
// starts there without a law rune, extra:roving-few-laws starts in Uzer after The Golem with four, and extra:roving-lost-pebble gets the pebble from Golrie. %roving_elves_quest is varp 402 and its bits are 403.
const ROVING_RUNES = [{ id: 556, count: 286 }, { id: 563, count: 24 }, { id: 554, count: 25 }, { id: 557, count: 31 }, { id: 555, count: 24 }];
const ROVING_BANK = [{ id: 563, count: 12 }, { id: 555, count: 40 }, ...FAVOUR_LIVE.bank.filter(i => i.id !== 329), { id: 294, count: 1 }, { id: 298, count: 1 }, { id: 292, count: 1 }, { id: 952, count: 1 }, { id: 2347, count: 1 },
  { id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 2327, count: 3 }, { id: 2323, count: 3 }, { id: 379, count: 12 }];
const ROVING_PACK = [...ROVING_RUNES, ...[4155, 772, 177, 1590, 329, 329, 329, 329, 329, 329, 329].map(id => ({ id, count: 1 }))];
const ROVING_TOMB_WORN = FAVOUR_LIVE.equipment.filter(i => i.slot === 2 || i.slot === 10);
const rovingKitPack = (casts: number, ...ids: number[]) => [...(casts ? [{ id: 563, count: 2 * casts }, { id: 555, count: 2 * casts }] : []), ...ids.map(id => ({ id, count: 1 }))];
const ROVING_CASES: BenchCase[] = ([
  ['extra:roving-full', 0, 3185, 3436, ROVING_PACK, FAVOUR_LIVE.equipment],
  ['extra:roving-resume-3', 3, 2290, 3146, rovingKitPack(4, 294, 298, 954, 952, 329, 329, 329, 329, 329, 329, 329, 329, 329, 329), ROVING_TOMB_WORN],
  ['extra:roving-resume-tomb', 3, 2554, 9844, rovingKitPack(0, 294, 298, 954, 952, 4205, 329, 329), ROVING_TOMB_WORN],
  ['extra:roving-resume-ledge', 4, 2511, 3463, rovingKitPack(2, 295, 954, 952, 4206, 329, 329, 329, 329), ROVING_TOMB_WORN],
  ['extra:roving-resume-5', 5, 2603, 9914, rovingKitPack(2, 295, 298, 954, 952, 329, 329), ROVING_TOMB_WORN],
  ['extra:roving-resume-gift', 5, 2290, 3146, rovingKitPack(1, ...Array.from({ length: 26 }, () => 329)), ROVING_TOMB_WORN],
] as const).map(([key, stage, x, z, inventory, equipment]) => ({
  key, script: 'scripts/generated/quest-roving.ts', scriptArgs: [], preset: 'fresh_lumbridge', timeoutMs: 1_200_000, offlineWait: true,
  pass: (s: string) => ok(s) && new RegExp(`^ROVING_START .*"stage":${stage},`, 'm').test(s) && /Roving Elves complete qp=1 .*strength=250000/.test(s),
  presetConfig: { position: { x, z, level: 0 }, skills: { ...FAVOUR_LIVE.skills, Slayer: 90 }, coins: 0, equipment: [...equipment],
    varps: { ...completeQuestVarps([...FAVOUR_EXCEPT, 'roving_elves_quest']), 65: 10, 165: 30, 212: 14, 328: 15, 402: stage, 403: 0 }, inventory: [...inventory], bank: ROVING_BANK },
} as BenchCase));
ROVING_CASES.push({ ...ROVING_CASES[0]!, key: 'extra:roving-early',
  presetConfig: { ...ROVING_CASES[0]!.presetConfig!, position: { x: 2572, z: 3296, level: 0 }, skills: { ...FAVOUR_LIVE.skills, Prayer: 70, Agility: 80, Herblore: 34, Runecraft: 20, Slayer: 18 } } });
ROVING_CASES.push({ ...ROVING_CASES[0]!, key: 'extra:roving-no-laws',
  presetConfig: { ...ROVING_CASES[0]!.presetConfig!, position: { x: 2572, z: 3296, level: 0 }, inventory: ROVING_PACK.filter(i => i.id !== 563), bank: ROVING_BANK.filter(i => i.id !== 563) } });
ROVING_CASES.push({ ...ROVING_CASES[0]!, key: 'extra:roving-few-laws',
  presetConfig: { ...ROVING_CASES[0]!.presetConfig!, position: { x: 3485, z: 3089, level: 0 }, inventory: ROVING_PACK.map(i => i.id === 563 ? { ...i, count: 1 } : i), bank: ROVING_BANK.map(i => i.id === 563 ? { ...i, count: 3 } : i) } });
// After another quest: half the hitpoints and no prayer point.
ROVING_CASES.push({ ...ROVING_CASES[0]!, key: 'extra:roving-weak', presetConfig: { ...ROVING_CASES[0]!.presetConfig!, current: { Hitpoints: 47, Prayer: 0 } } });
// At the tombstone after a fight with the guardian, on the way to the wolves of Isafdar: 56 hitpoints and eight cakes, the only meals.
ROVING_CASES.push({ ...ROVING_CASES[1]!, key: 'extra:roving-cakes',
  presetConfig: { ...ROVING_CASES[1]!.presetConfig!, position: { x: 2559, z: 3441, level: 0 }, current: { Hitpoints: 56 },
    inventory: rovingKitPack(3, 295, 298, 954, 952, 4205, ...Array.from({ length: 8 }, () => 1891)), bank: ROVING_BANK } });
// Before the tripwire and the dire wolves of Isafdar near the line of the flee guard: 38 hitpoints and seven cakes.
ROVING_CASES.push({ ...ROVING_CASES[1]!, key: 'extra:roving-wolves',
  presetConfig: { ...ROVING_CASES[1]!.presetConfig!, position: { x: 2303, z: 3250, level: 0 }, current: { Hitpoints: 38 },
    inventory: rovingKitPack(3, 295, 298, 954, 952, 4205, ...Array.from({ length: 7 }, () => 1891)), bank: ROVING_BANK } });
ROVING_CASES.push({ ...ROVING_CASES[2]!, key: 'extra:roving-lost-pebble',
  presetConfig: { ...ROVING_CASES[1]!.presetConfig!, position: { x: 2660, z: 3301, level: 0 }, inventory: rovingKitPack(3, 954, 952, 329, 329, 329, 329, 329, 329, 329, 329), bank: ROVING_BANK.filter(i => i.id !== 294) } });
// A death took the spade: another one lies 42 tiles from the bank of the quest.
ROVING_CASES.push({ ...ROVING_CASES[1]!, key: 'extra:roving-lost-spade', scriptArgs: ['IRONMAN_ELIGIBLE=1'], pass: s => ROVING_CASES[1]!.pass!(s) && /^ROVING_SPADE_AGAIN .*"held":1/m.test(s),
  presetConfig: { ...ROVING_CASES[1]!.presetConfig!, position: { x: 2439, z: 3378, level: 0 }, inventory: rovingKitPack(3, 298, 329, 329, 329, 329, 329, 329, 329, 329),
    bank: ROVING_BANK.filter(i => i.id !== 952) } });

// Ghosts Ahoy with the goods of a late strict solo account: the whole quest from Fenkenstrain's castle, the first
// talks and then the kit from the shops and fields with the 40 ectotokens of eight worships waiting (the state after the cut ecto-bones), then a start in the hull
// of the wreck, on Dragontooth Island and among the villagers with the petition. Varp 408 holds the stage in bits 28 to 31
// (quest_ghostsahoy.varbit), and varp 409 the flag of the wreck: orange, red and green.
const AHOY_WRECK_FLAG = (4 << 10) | (1 << 13) | (6 << 16);
const AHOY_GATHER = (4 << 28) | (3 << 17) | (1 << 24);
const AHOY_KIT = PRESETS.quest_ahoy!.inventory!.map(i => i.id);
/** The late quests play with the ground rules of a strict solo run, so a pickup that the live run refuses fails here too. */
const SOLO_SWEEP_ENV = [...STRICT_SWEEP_CASE_ENV, 'IRONMAN_ELIGIBLE=1'];
const AHOY_CASES: BenchCase[] = ([
  ['extra:ahoy-full', 0, 0, [3549, 3552, 0], [], []],
  ['extra:ahoy-gather', 40, 0, [3549, 3552, 0], [], []],
  ['extra:ahoy-wreck', AHOY_GATHER, AHOY_WRECK_FLAG, [3617, 3543, 0], [4253, 950, 1733, 1734, 946, 1763, 1763, 1765, 1765, 1767, 952, 845, 1925], [[4278, 40], [995, 400]]],
  ['extra:ahoy-island', AHOY_GATHER | (2 << 24) | (4 << 19) | (1 << 10), AHOY_WRECK_FLAG, [3791, 3560, 0], [4277, 952, 845, 4283, 4285, 1925, 1931, 1931], [[4278, 12], [995, 200]]],
  ['extra:ahoy-petition', AHOY_GATHER | (2 << 24) | (8 << 19) | (4 << 10), AHOY_WRECK_FLAG, [3660, 3499, 0], [4248, 4249, 4283, 4285], [[4278, 4]]],
  // A stop between the talk with Necrovarus and the pickup of his key: the pile is gone, and the next talk drops another.
  ['extra:ahoy-key', AHOY_GATHER | (2 << 24) | (8 << 19) | (31 << 10), AHOY_WRECK_FLAG, [3660, 3499, 0], [4248, 4249, 4285], [[4278, 4]]],
] as const).map(([key, one, two, [x, z, level], pack, stacks]) => ({
  key, preset: 'quest_ahoy', timeoutMs: 1_200_000,
  ...(one === 40 ? { script: 'scripts/chain.ts', scriptArgs: ['scripts/generated/quest-ahoy.ts AHOY_PART=talks IRONMAN_ELIGIBLE=1', `scripts/aio-quester.ts sweep ahoy ${SOLO_SWEEP_ENV.join(' ')}`] }
    : { script: 'scripts/aio-quester.ts', scriptArgs: ['sweep', 'ahoy', ...SOLO_SWEEP_ENV] }),
  // The chain writes the results of its steps behind its own words, and the ticks of the two steps are in the case log.
  pass: (s: string) => ok(s) && (one === 40 ? /^CHAIN .* RESULT ok Ghosts Ahoy talks /m.test(s) && /^CHAIN .* RESULT ok Ghosts Ahoy  /m.test(s) : /^RESULT ok Ghosts Ahoy /m.test(s)),
  presetConfig: { ...PRESETS.quest_ahoy!, position: { x, z, level }, coins: 0, skills: { ...FAVOUR_LIVE.skills, Slayer: 75 },
    varps: { ...PRESETS.quest_ahoy!.varps, 408: one, 409: two },
    equipment: [...FAVOUR_LIVE.equipment.filter(i => i.slot !== 2), { id: 552, count: 1, slot: 2 }],
    inventory: [...FAVOUR_LIVE.runes.filter(i => !one || one === 40 || i.id === 563 || i.id === 556), ...pack.map(id => ({ id, count: 1 })), ...stacks.map(([id, count]) => ({ id, count }))].filter(i => !one || one === 40 || i.id !== 995 || i.count < 1_000),
    bank: [...FAVOUR_LIVE.bank, ...(one === 40 ? [] : [{ id: 526, count: 9 }]), ...(one ? [] : AHOY_KIT.map(id => ({ id, count: 1 }))), { id: 995, count: 20_000 }]
      .reduce<{ id: number; count: number }[]>((all, i) => { const row = all.find(r => r.id === i.id); if (row) row.count += i.count; else all.push({ ...i }); return all; }, []) },
} as BenchCase));
/** The same start with half of the hitpoints, no prayer points and no food. */
const noStrength = (c: BenchCase, key: string): BenchCase => ({ ...c, key, presetConfig: { ...c.presetConfig!, current: { Hitpoints: 47, Prayer: 0 },
  inventory: c.presetConfig!.inventory!.filter(i => !isMeal(i.id)), bank: c.presetConfig!.bank!.filter(i => !isMeal(i.id)) } });
const ahoyCase = (key: string) => AHOY_CASES.find(c => c.key === key)!;
AHOY_CASES.push(noStrength(ahoyCase('extra:ahoy-full'), 'extra:ahoy-weak'), noStrength(ahoyCase('extra:ahoy-wreck'), 'extra:ahoy-wreck-weak'), {
  // An order that ends at a Slayer task: from Varrock with the amulet of the last task on, and the amulet of ghostspeak in the bank.
  ...ahoyCase('extra:ahoy-gather'), key: 'extra:ahoy-far',
  presetConfig: { ...ahoyCase('extra:ahoy-gather').presetConfig!, position: { x: 3185, z: 3436, level: 0 }, equipment: FAVOUR_LIVE.equipment,
    bank: [...ahoyCase('extra:ahoy-gather').presetConfig!.bank!, { id: 552, count: 1 }] },
});
// The goods of Haggisnt after Creature of Fenkenstrain (saves of the hosted run 52378149396): no bones, no ectotokens, no kit, few coins.
const ECTO_GOODS = [...ECTO_BONES.flatMap(b => [b.bone, b.meal]), 1925, 1931, 4278, 4286, 995];
AHOY_CASES.push({ ...ahoyCase('extra:ahoy-far'), key: 'extra:ahoy-no-bones',
  presetConfig: { ...ahoyCase('extra:ahoy-far').presetConfig!, varps: { ...PRESETS.quest_ahoy!.varps, 408: 0, 409: 0 },
    inventory: ahoyCase('extra:ahoy-far').presetConfig!.inventory!.filter(i => !ECTO_GOODS.includes(i.id)),
    bank: [...ahoyCase('extra:ahoy-far').presetConfig!.bank!.filter(i => !ECTO_GOODS.includes(i.id)), { id: 1925, count: 6 }, { id: 1931, count: 4 }, { id: 995, count: 1_600 }] } });

/** Without strict sources: the spawns of a rope and an axe cost about 240 ticks more than the shelf of Aemad. */
const SHOP_SWEEP_ENV = SOLO_SWEEP_ENV.filter(e => e !== 'QUEST_SWEEP_STRICT_SOURCES=1');
// Mountain Daughter with the goods of a late strict solo account: the whole quest from the Camelot Teleport with the kit in the bank and
// without it, then a start beside the tent of the Ancient Rock with half of it in the pack, on the north shore of the pool with the
// cave ahead, and on the island with a grave and three rocks. Varp 423 holds the state (quest_mdaughter.varbit).
const MDAUGHTER_TASKS_DONE = (1 << 8) | (60 << 9) | (20 << 15) | (1 << 22);
const MDAUGHTER_RUNES = [{ id: 563, count: 12 }, { id: 556, count: 60 }];
const MDAUGHTER_CASES: BenchCase[] = ([
  ['extra:mdaughter-full', 0, 2757, 3478, [], [954, 960, 1359, 1275, 1059]],
  ['extra:mdaughter-gather', 0, 2820, 3486, [], []],
  ['extra:mdaughter-rock', 20 | (1 << 8) | (40 << 9) | (10 << 15), 2799, 3666, [4487, 4494, 960, 1059, 1275, 1359], []],
  ['extra:mdaughter-cave', 30 | MDAUGHTER_TASKS_DONE, 2774, 3698, [4494, 960, 1359], []],
  // The pack of Haggisnt before the cairn (hosted run 52662636836): the leftovers of Ghosts Ahoy leave two free slots for three rocks.
  ['extra:mdaughter-crowded', 60 | MDAUGHTER_TASKS_DONE, 2766, 3676,
    [1925, 1925, 1923, 952, 4277, 590, 946, 592, 4284, 4251, 4272, 954, 1265, 1361, 1383, 1733, 960, 4278, 4492, 4492, 4502, 4488, 4489, 995], []],
  ['extra:mdaughter-grave', (60 | MDAUGHTER_TASKS_DONE | (1 << 29)) >>> 0, 2783, 3692, [4494, 960, 4502, 4492, 4492, 4492], []],
] as const).map(([key, word, x, z, pack, bank]) => ({
  key, script: 'scripts/aio-quester.ts', scriptArgs: ['sweep', 'mdaughter', ...SHOP_SWEEP_ENV], preset: 'quest_mdaughter', timeoutMs: 1_200_000,
  pass: (s: string) => ok(s) && /^RESULT ok Mountain Daughter /m.test(s),
  presetConfig: { ...PRESETS.quest_mdaughter!, position: { x, z, level: 0 }, coins: 0, skills: { ...FAVOUR_LIVE.skills, Slayer: 75 },
    varps: { ...PRESETS.quest_mdaughter!.varps, 423: word, ...(key.endsWith('crowded') ? { 408: (AHOY.complete << 28) >>> 0 } : {}) }, equipment: FAVOUR_LIVE.equipment,
    inventory: [...MDAUGHTER_RUNES, ...pack.map(id => ({ id, count: 1 }))],
    bank: [...FAVOUR_LIVE.bank, ...bank.map(id => ({ id, count: 1 })), { id: 385, count: 20 }, { id: 995, count: 20_000 }] },
} as BenchCase));
const mdaughterCase = (key: string) => MDAUGHTER_CASES.find(c => c.key === key)!;
MDAUGHTER_CASES.push(noStrength(mdaughterCase('extra:mdaughter-full'), 'extra:mdaughter-weak'), noStrength(mdaughterCase('extra:mdaughter-cave'), 'extra:mdaughter-cave-weak'), {
  // The end of Ghosts Ahoy among the villagers and then this quest, as the late quests of an order follow each other.
  ...ahoyCase('extra:ahoy-petition'), key: 'extra:mdaughter-after-ahoy', script: 'scripts/chain.ts',
  scriptArgs: [`scripts/aio-quester.ts sweep ahoy ${SOLO_SWEEP_ENV.join(' ')}`, `scripts/aio-quester.ts sweep mdaughter ${SHOP_SWEEP_ENV.join(' ')}`],
  pass: (s: string) => ok(s) && /^CHAIN .* RESULT ok Ghosts Ahoy  /m.test(s) && /^CHAIN .* RESULT ok Mountain Daughter  /m.test(s),
});

export const RIVAL_QUEST_TICKS: Readonly<Record<string, number>> = {
  cook: 4, sheep: 44, doric: 58, gobdip: 88, imp: 108, elemental: 201, drunkmonk: 214, druid: 247, murder: 264,
  hunt: 268, blackknight: 286, fishingcompo: 322, seaslug: 383, chompybird: 482, squire: 500, merlin: 598,
  ball: 654, scorpion: 876, ikov: 924, mortton: 944, grail: 1005, tree: 976, waterfall: 980, crest: 1019,
  dragon: 1114, desertrescue: 1339, zanaris: 1376, troll: 1423, tbwt: 1493, hero: 1745, dwarfcannon: 1938,
  grandtree: 1991, dig: 2120, runemysteries: 2930, legends: 3883,
};

export const rivalTicks = (key: string): number | undefined => RIVAL_QUEST_TICKS[key.replace(/^quester:quest:/, '')];

// Desert Treasure with the skills and the worn kit of live Haggisnt, and the goods that it needs in the bank. Each diamond is
// a case of its own from the start of the hunt; the resume cases start in the middle of the ingredients and at the open pyramid.
const TREASURE_GIVEN = (12 << 6) | (6 << 18) | (6 << 24) | (1 << 30) | (1 << 31);
const TREASURE_HUNT = 11 | (1 << 20);
const TREASURE_BANK = [[995, 5000], [1513, 12], [2353, 6], [1775, 6], [526, 1], [592, 1], [973, 1], [565, 1], [560, 220], [562, 40], [556, 900], [554, 400], [555, 400], [557, 100], [563, 40],
  [1506, 1], [590, 1], [1383, 1], [1387, 1], [385, 60], [2434, 6], [1823, 4], [1854, 6], [1523, 1], [2448, 1], [3107, 1], [2323, 1], [2355, 1], [1550, 1], [2007, 1], [233, 1]] as const;
const TREASURE_RUNES = [[995, 1500], [556, 200], [563, 20], [554, 100], [555, 100], [557, 40]] as const;
const treasureItems = (rows: readonly (readonly [number, number])[]) => rows.map(([id, count]) => ({ id, count }));
const treasureCase = (key: string, varps: readonly [number, number, number], at: readonly [number, number, number], args: string[], pass: RegExp, o: Partial<BenchCase['presetConfig']> = {}): BenchCase => ({
  key, preset: 'fresh_lumbridge', script: 'scripts/generated/quest-treasure.ts', scriptArgs: [...args, 'IRONMAN_ELIGIBLE=1'], timeoutMs: 1_200_000, bankSeen: true,
  pass: s => ok(s) && pass.test(s),
  presetConfig: { position: { x: at[0], z: at[1], level: at[2] }, skills: { ...FAVOUR_LIVE.skills, Slayer: 90 }, coins: 0, equipment: FAVOUR_LIVE.equipment,
    // 318: Troll Stronghold keeps the first pass through Dad's arena and the open back door in varbits of their own.
    // 351: Horror from the Deep, whose stage is a part of its varp, so completeQuestVarps leaves it out.
    varps: { ...completeQuestVarps(['deserttreasuremain', 'deserttreasurevarbit', 'deserttreasurevarbit2']), 302: 61, 318: 31, 351: 10 + (15 << 12) + (511 << 16), 440: varps[0], 441: varps[1], 442: varps[2] },
    inventory: treasureItems(TREASURE_RUNES), bank: treasureItems(TREASURE_BANK), ...o },
});
const withVarps = (varps: Record<number, number>, c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig!, varps: { ...c.presetConfig!.varps, ...varps } } });
// The whole quest ends outside the pyramid with the normal spellbook.
const treasureEnd = (stage: number | string) => new RegExp(`${stage === 15 ? '^TREASURE_OUT \\{"book":0,"inside":false,[\\s\\S]*' : ''}^TREASURE_END \\{"stage":${stage},`, 'm');
const TREASURE_CASES: BenchCase[] = [
  treasureCase('extra:treasure-smoke', [TREASURE_HUNT, TREASURE_GIVEN, 3], [3308, 3120, 0], ['ONLY=smoke'], /^MILESTONE .*smoke diamond/m),
  treasureCase('extra:treasure-ice', [TREASURE_HUNT | (1 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (2 << 24)], [3097, 3496, 0], ['ONLY=ice'], /^MILESTONE .*ice diamond/m),
  treasureCase('extra:treasure-blood', [TREASURE_HUNT | (1 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (5 << 19) | (2 << 24)], [3512, 3480, 0], ['ONLY=blood'], /"leg":"blood".*"blood":4/m,
    { bank: treasureItems([...TREASURE_BANK, [4671, 1]]) }),
  // After a lost fight with Dessous: the pot has its new blood and garlic, and the only spice is used.
  treasureCase('extra:treasure-second-pot', [TREASURE_HUNT | (1 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (2 << 3) | (5 << 19) | (2 << 24)], [3097, 3496, 0], ['ONLY=blood'], /"leg":"blood".*"blood":4/m,
    { bank: treasureItems([...TREASURE_BANK.filter(([id]) => id !== 2007), [4663, 1], [4671, 1]]) }),
  // The rune store had no death rune, the cold took Fishing, and the way to the grave cost Hitpoints: bolts and lobsters against Dessous.
  treasureCase('extra:treasure-dessous-bolts', [TREASURE_HUNT | (1 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (2 << 3) | (5 << 19) | (2 << 24)], [3512, 3480, 0], ['ONLY=blood'], /"leg":"blood".*"blood":4/m,
    { inventory: treasureItems([[995, 100], [556, 200], [563, 6], [554, 60], [555, 60], [557, 20], [4665, 1]]), current: { Hitpoints: 58, Prayer: 60 },
      bank: treasureItems([...TREASURE_BANK.filter(([id]) => ![995, 560, 562, 385, 2434, 2007].includes(id)), [995, 388], [562, 100], [379, 40], [4671, 1]]) }),
  // The cold and lost fights took the runes: Damis is left with nothing to cast.
  treasureCase('extra:treasure-damis-runes', [TREASURE_HUNT | (1 << 15) | (1 << 17) | (1 << 18), TREASURE_GIVEN, 3 | (1 << 9) | (4 << 3) | (5 << 19) | (3 << 24)], [2655, 3283, 0], ['ONLY=shadow'], /^MILESTONE .*shadow diamond/m,
    { inventory: treasureItems([[995, 100], [556, 20], [563, 8], [554, 60], [555, 60], [557, 20], [4657, 1]]),
      bank: treasureItems([...TREASURE_BANK.filter(([id]) => ![560, 562, 556, 2434].includes(id)), [560, 5], [562, 4]]) }),
  treasureCase('extra:treasure-shadow', [TREASURE_HUNT | (1 << 15) | (1 << 17) | (1 << 18), TREASURE_GIVEN, 3 | (1 << 9) | (4 << 3) | (5 << 19)], [2662, 3305, 0], ['ONLY=shadow', 'KITE_LOG=1'], /^MILESTONE .*shadow diamond/m),
  // A bank without a meal: the account cooks its own before the bandits, and again after bad luck at the locks.
  treasureCase('extra:treasure-hungry', [TREASURE_HUNT | (1 << 15) | (1 << 17) | (1 << 18), TREASURE_GIVEN, 3 | (1 << 9) | (4 << 3) | (5 << 19) | (2 << 24)], [3308, 3120, 0], ['ONLY=chest'],
    /^TREASURE_MEALS [\s\S]*^TREASURE_CHEST .*"cross":1/m, { bank: treasureItems(TREASURE_BANK.filter(([id]) => id !== 385)) }),
  // A meal trip banked the cross for Rasool and the coins for the Shantay pass with the rest of the pack.
  treasureCase('extra:treasure-banked-cross', [TREASURE_HUNT | (1 << 15) | (1 << 17) | (1 << 18), TREASURE_GIVEN, 3 | (1 << 9) | (4 << 3) | (5 << 19) | (2 << 24) | (1 << 29)], [2809, 3440, 0], ['ONLY=shadow'],
    /^MILESTONE .*shadow diamond/m, { bank: treasureItems([...TREASURE_BANK.filter(([id]) => id !== 385), [4674, 1]]) }),
  treasureCase('extra:treasure-pyramid', [13 | (31 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (4 << 3) | (5 << 19) | (5 << 24)], [3233, 2905, 0], [], treasureEnd(15)),
  // No law rune for the way home: the portal of the hall leads out.
  treasureCase('extra:treasure-portal', [13 | (31 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (4 << 3) | (5 << 19) | (5 << 24)], [3233, 2905, 0], [], treasureEnd(15),
    { inventory: treasureItems(TREASURE_RUNES.filter(([id]) => id !== 563)), bank: treasureItems(TREASURE_BANK.filter(([id]) => id !== 563)) }),
  treasureCase('extra:treasure-resume-9', [9, (7 << 6) | (6 << 18) | (1 << 30), 0], [3185, 2982, 0], ['ONLY=start'], treasureEnd(11), {
    inventory: treasureItems([...TREASURE_RUNES, [1514, 5], [1776, 6], [592, 1], [973, 1], [565, 1]]) }),
  // The row of the next account from the bank, the pack and the worn kit of live Haggisnt, in the stage runner with its Iron Man guards:
  // the coins, the late quests that this bank can play, each good, then the quest. The Slayer and the quests before the row are done, and so
  // are Ghosts Ahoy (408), One Small Favour (416), Mountain Daughter (423) and Between a Rock (433), whose goods this bank does not hold.
  { ...withVarps({ 408: (AHOY.complete << 28) >>> 0, 416: 285, 417: 2 << 29, 423: 70, 433: 110 }, treasureCase('extra:treasure-row', [0, 0, 0], [2809, 3440, 0], [], /^$/, { inventory: FAVOUR_LIVE.runes, bank: FAVOUR_LIVE.bank, skills: { ...FAVOUR_LIVE.skills, Slayer: 99 } })),
    script: 'scripts/chain.ts', scriptArgs: ['scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --row slayer-99 IRONMAN_PLAN_ACCOUNT=$next IRONMAN_ELIGIBLE=1'],
    pass: s => /TREASURE_OUT \{"book":0,"inside":false,/.test(s) && /^\s*\|?\s*TREASURE_END \{"stage":15,/m.test(s) && /^\s*\|?\s*PLAN_ROW_DONE /m.test(s), bankSeen: 'account', timeoutMs: 1_800_000 },
  // The bank of live Haggisnt and only the goods that the steps of the row make (plan-stages.ts TREASURE_GOODS): the script finds the rest.
  treasureCase('extra:treasure-live', [0, 0, 0], [2809, 3440, 0], [], treasureEnd(15), {
    inventory: treasureItems([[995, 1500], [563, 24], [554, 60], [555, 100], [557, 20]]),
    bank: [...FAVOUR_LIVE.bank.filter(i => i.id !== 560), ...treasureItems([[560, 185], [562, 30], [565, 1], [556, 900], [1513, 12], [2353, 6], [1775, 6], [2355, 1], [385, 20]])] }),
  // The rune store had no death rune: the bolts of chaos runes take the place of the blasts in every fight.
  treasureCase('extra:treasure-bolts', [0, 0, 0], [2809, 3440, 0], [], treasureEnd(15), {
    inventory: treasureItems([[995, 1500], [563, 24], [554, 60], [555, 100], [557, 20]]),
    bank: [...FAVOUR_LIVE.bank.filter(i => i.id !== 560), ...treasureItems([[562, 280], [565, 1], [556, 900], [1513, 12], [2353, 6], [1775, 6], [2355, 1], [385, 20]])] }),
  // Live Haggisnt inside the quest: what his pack and bank held when the script asked for the twelve magic logs, with the logs added. The
  // steps in front of the quest do not run again, so the laws, the coins and the meals are all that is left for the rest.
  { ...treasureCase('extra:treasure-live-rest', [4, 0, 0], [3308, 3120, 0], [], treasureEnd(15), { equipment: [],
    inventory: treasureItems([[1823, 1], [1825, 1], [563, 12], [557, 20], [995, 700], [555, 75], [554, 59], [1231, 1], [2354, 6], [1776, 6], [592, 1], [565, 1], [4655, 1], [1506, 1],
      [526, 1], [590, 1], [973, 1], [560, 183], [556, 752], [1383, 1], [385, 4]]),
    bank: treasureItems([[995, 8772], [1513, 12], [563, 14], [560, 2], [556, 126], [555, 23], [557, 48], [562, 36], [559, 367], [592, 2], [590, 1], [385, 16], [2293, 1], [2327, 3], [2323, 3], [1897, 1],
      [177, 2], [179, 2], [1387, 1], [1329, 1], [1725, 1], [1523, 1], [2355, 1], [1550, 1], [233, 1], [3105, 1], [2351, 2], [669, 2], [1848, 4], [1357, 1], [1169, 1], [1133, 1], [1097, 1], [1540, 1], [1590, 2]]) }),
    engineEnv: { SIM_LIVE_SHELVES: '1', SIM_LIVE_CROWD: '1' } },
  // The same goods with the diamonds of smoke and ice placed: blood, the chest, the ring, Damis and the pyramid are left.
  treasureCase('extra:treasure-resume-11', [TREASURE_HUNT | (1 << 15) | (1 << 17), TREASURE_GIVEN, 3 | (1 << 9) | (5 << 19) | (2 << 24)], [2725, 3491, 0], [], treasureEnd(15), {
    inventory: treasureItems([[995, 1500], [563, 24], [554, 60], [555, 100], [557, 20]]),
    bank: [...FAVOUR_LIVE.bank.filter(i => i.id !== 560), ...treasureItems([[560, 185], [562, 30], [565, 1], [556, 900], [1513, 12], [2353, 6], [1775, 6], [2355, 1], [385, 20]])] }),
];
// The same goods with four law runes fewer.
{
  const rest = TREASURE_CASES.find(c => c.key === 'extra:treasure-live-rest')!, start = rest.presetConfig!;
  TREASURE_CASES.push({ ...rest, key: 'extra:treasure-live-rest-laws', presetConfig: { ...start, bank: start.bank!.map(i => (i.id === 563 ? { ...i, count: i.count - 4 } : i)) } });
}
// The ice with no law rune and no prayer potion: 100 coins leave the way on foot, 5,000 pay for the laws of the rune store.
for (const [tag, coins, seen] of [['no-laws', 100, 'NO_LAWS'], ['law-shop', 5000, 'LAWS']] as const) TREASURE_CASES.push(
  treasureCase(`extra:treasure-ice-${tag}`, [TREASURE_HUNT | (1 << 15), TREASURE_GIVEN, 3 | (1 << 9) | (2 << 24)], [2725, 3491, 0], ['ONLY=ice'], new RegExp(`^TREASURE_${seen} [\\s\\S]*^MILESTONE .*ice diamond`, 'm'),
    { inventory: treasureItems([[995, 100], [556, 200], [554, 60], [555, 60], [557, 20]]), bank: treasureItems([...TREASURE_BANK.filter(([id]) => ![995, 563, 2434].includes(id)), [995, coins]]) }));
// The end of live HaggisLuck: each quest is done but Between a Rock, Ghosts Ahoy, Mountain Daughter and Desert Treasure, which its last row
// plays from the pack and the bank that the account had there.
const LAST_FOUR_PACK: readonly (readonly [number, number])[] = [[995,961],[298,1],[295,1],[4222,1],[294,1],[952,1],[954,1],[556,13],[385,1],[385,1],[385,1],[385,1],[1897,1],[557,18]];
const LAST_FOUR_BANK: readonly (readonly [number, number])[] = [[1171,1],[882,24],[76,1],[292,1],[297,1],[589,1],[299,40],[1468,1],[1469,1],[564,9],[309,1],[2349,4],[1353,1],[2409,1],[2411,1],[1277,1],[4020,1],[592,2],[676,1],[677,1],[697,2],[669,1],[670,1],[2313,7],[684,1],[1059,3],[4035,1],[759,1],[769,1],[1734,2],[1061,3],[946,2],[607,1],[605,1],[608,1],[229,10],[611,1],[616,1],[1848,2],[1839,1],[1843,1],[806,6],[1542,1],[1844,1],[1845,1],[1846,1],[1793,2],[851,1],[1623,1],[602,1],[15,1],[16,1],[17,1],[1777,2],[35,1],[2888,1],[772,2],[2886,1],[2887,1],[1785,1],[56,9],[1586,1],[1588,1],[1577,1],[203,2],[211,1],[213,1],[215,1],[2485,1],[1585,1],[313,22],[847,10],[58,1],[40,65],[52,50],[2890,1],[74,1],[75,1],[1580,1],[86,1],[87,1],[88,1],[78,5],[886,1],[888,1],[1751,1],[1506,1],[1169,1],[1063,1],[884,375],[2376,1],[423,1],[32,1],[1035,1],[1033,1],[430,1],[3206,1],[3097,1],[1887,1],[1621,4],[1617,1],[28,1],[4084,1],[433,1],[275,1],[1005,1],[305,1],[353,3],[1592,1],[1139,1],[1101,1],[1931,2],[1925,5],[3414,1],[3436,1],[3396,1],[279,1],[278,1],[284,1],[285,1],[1633,1],[722,1],[1480,3],[975,1],[1495,1],[1133,1],[1097,1],[1458,1],[1438,1],[1446,1],[559,48],[424,1],[1383,1],[1923,1],[1523,1],[4446,1],[4428,1],[561,4],[563,37],[554,145],[1329,1],[4031,1],[4021,1],[1478,1],[1595,1],[1540,1],[1590,2],[4155,1],[556,162],[995,2308],[1151,1],[1731,1],[2402,1],[426,1],[4156,1],[428,1],[776,1],[1735,1],[1,1],[544,1],[542,1],[1591,1],[3849,1],[555,77],[557,61],[33,1],[3689,1],[1357,1],[1351,1],[2864,2],[314,31],[3899,1],[3036,1],[3183,1],[2866,3],[2883,1],[307,1],[27,1],[1550,1],[590,2],[2976,1],[1265,2],[311,1],[1511,1],[387,2],[2964,1],[2952,1],[2966,1],[2963,1],[1619,2],[2347,1],[1755,1],[560,5],[558,61],[4078,1],[2958,3],[4077,1],[4082,1],[2003,1],[4193,1],[4200,1],[4202,1],[1387,1],[2138,2],[4599,1],[4605,1],[4610,1],[4589,1],[4622,1],[1825,1],[233,1],[1823,1],[4611,1],[1935,5],[4587,1],[1937,1],[4615,1],[4619,1],[4616,1],[4617,1],[4623,1]];
const lastFourOpen = (c: BenchCase): BenchCase => ({ ...c, presetConfig: { ...c.presetConfig!, varps: varpsWithQuestsDone(c.presetConfig!.varps!, ['Between a Rock...', 'Ghosts Ahoy', 'Mountain Daughter', 'Desert Treasure']) } });
for (const [key, engineEnv, crowd] of [['extra:last-four-quests', undefined, ''], ['extra:last-four-quests-live', { SIM_LIVE_SHELVES: '1', SIM_LIVE_CROWD: '1' }, ' GROVE_CROWD=18,2,4,1']] as const) TREASURE_CASES.push({
  ...lastFourOpen(withVarps({ 416: 285, 417: 2 << 29 }, treasureCase(key, [0, 0, 0], [3220, 3219, 0], [], /^$/, { equipment: [{"id":552,"count":1,"slot":2},{"id":3105,"count":1,"slot":10}],
    skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 99, Agility: 99, Thieving: 99, Slayer: 99, Runecraft: 99 }, inventory: treasureItems(LAST_FOUR_PACK), bank: treasureItems(LAST_FOUR_BANK) }))),
  script: 'scripts/chain.ts', scriptArgs: [`scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --row qp-fenkenstrain IRONMAN_PLAN_ACCOUNT=HaggisLuck IRONMAN_ELIGIBLE=1${crowd}`],
  pass: s => /TREASURE_OUT \{"book":0,"inside":false,/.test(s) && /^\s*\|?\s*TREASURE_END \{"stage":15,/m.test(s) && /^\s*\|?\s*PLAN_ROW_DONE /m.test(s),
  bankSeen: 'account', timeoutMs: 2_400_000, ...(engineEnv ? { engineEnv, offlineWait: true } : {}) });
// The whole row again on the shelves and with the other players of the live server.
TREASURE_CASES.push({ ...TREASURE_CASES.find(c => c.key === 'extra:treasure-row')!, key: 'extra:treasure-row-live', offlineWait: true, engineEnv: { SIM_LIVE_SHELVES: '1', SIM_LIVE_CROWD: '1' },
    // The players of the live server at each magic grove. Without the count the step waits at the stumps in the game, as no live run does.
    scriptArgs: TREASURE_CASES.find(c => c.key === 'extra:treasure-row')!.scriptArgs.map(text => `${text} GROVE_CROWD=18,2,4,1`) });
