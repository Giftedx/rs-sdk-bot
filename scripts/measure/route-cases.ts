// Routes run as chains of segments by scripts/measure/route-chain.ts. Each segment is a bench case
// `extra:route:<route>:<nn>-<id>`. The chain starts each segment from the exact logout save of the one before. Run alone,
// a segment starts from its preset, which only approximates that state. The cases are `known`, so the default bench
// suite skips them and the chain runs them with BENCH_ALL=1.
import type { BenchCase } from './bench-case-types';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { checkAereckStart, checkFreshGhost, checkOpeningGhost } from './ironman-ghost-proof';
import { checkDukeStart } from './ironman-duke-proof';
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

const ok = (s: string) => /^RESULT ok/m.test(s);
const cookJobOk = (s: string) => ok(s) && /QUEST_COOK_JOB_RESULT \{"ok":true/.test(s);

// Strict solo Ironman: one account, no trades, no helper or giver accounts, no Grand Exchange; shops, ground items and
// its own gathering only. The order follows Sweep 1 of docs/plans/rs-sdk(LostCityRev289_25xXP)Autonomous-Ironman-Master-Guide.md
// as far as self-supplied workers exist (issue #1704 lists the rest).
const COOK_SEGMENT: RouteSegment = { id: 'cook', script: 'scripts/aio-quester.ts', args: ['cook-job', 'CAP=3000', 'COOK_ROUTE_CHECKPOINT=1'], pass: cookJobOk, timeoutMs: 700_000, goal: "Cook's Assistant complete, ingredients gathered solo" };

export const IRONMAN_STRICT: Route = {
  name: 'ironman-strict',
  start: 'new-account',
  rules: 'solo: no trades, no helper accounts, no Grand Exchange',
  segments: [
    { id: 'start', script: 'scripts/route/strict-start.ts', args: [], pass: ok, timeoutMs: 120_000, goal: 'tutorial skipped; the account stands where the skip lands' },
    // Witch's Potion follows, so Cook picks its onion at Fred's farm on the walk to Draynor (the Rimmington field is
    // off the Port Sarim tour).
    { ...COOK_SEGMENT, args: [...COOK_SEGMENT.args, 'COOK_ROUTE_ONION=1'], goal: "Cook's Assistant complete, ingredients gathered solo; one onion picked for Witch's Potion" },
    // Rimmington mining follows, so Hetty's bank visit keeps the starter bronze pickaxe in the pack (a banked pickaxe
    // cost the mining segment a Draynor bank trip: 396 / 388 / 435 ticks against 248 / 239 carried, runs 47039468045
    // and 47039468142).
    { id: 'hetty', script: 'scripts/aio-quester.ts', args: ['cook-job', 'hetty', 'CAP=6000', 'HETTY_ROUTE_CHECKPOINT=carry-pickaxe'], pass: cookJobOk, timeoutMs: 700_000, goal: "Witch's Potion complete, ingredients gathered solo; the bronze pickaxe carried on" },
    {
      id: 'rimmington', script: 'scripts/measure/ironman-rimmington-proof.ts', args: ['{save}', 'carried'],
      pass: s => /^RESULT ok ironman-rimmington /m.test(s) && (s.match(/^LOGOUT logged-out\r?$/gm) ?? []).length === 1,
      timeoutMs: 300_000, goal: '6 clay, 4 copper and 4 iron mined at Rimmington with the carried bronze pickaxe',
    },
    // The Ironman row dorics-quest: the walk north from Rimmington to Doric and the hand-in of the mined ores.
    { id: 'doric', script: 'scripts/aio-quester.ts', args: ['sweep', 'doric'], pass: ok, timeoutMs: 300_000, goal: "Doric's Quest complete with the ores mined at Rimmington" },
  ],
};

export const FRESH_GHOST_SEGMENT: RouteSegment = {
  id: 'ghost', script: 'scripts/generated/quest-priest.ts', args: [], pass: ok, checkSaves: checkFreshGhost,
  timeoutMs: 300_000, goal: 'The Restless Ghost complete, amulet retained and skull consumed on a solo walking route',
};

export const IRONMAN_GHOST_FRESH: Route = {
  name: 'ironman-ghost-fresh',
  start: 'new-account',
  rules: IRONMAN_STRICT.rules,
  segments: [IRONMAN_STRICT.segments[0]!, FRESH_GHOST_SEGMENT],
};

const IRONMAN_SWEEP1_PREFIX: Route = {
  name: 'ironman-sweep1-prefix',
  start: IRONMAN_STRICT.start,
  rules: IRONMAN_STRICT.rules,
  segments: [
    IRONMAN_STRICT.segments[0]!,
    // Sheep Shearer follows, so Cook picks the ground shears at the mill and banks the starter kit at Draynor before
    // the hand-in, and ends in the kitchen (rev 289 has no Lumbridge castle bank).
    { ...COOK_SEGMENT, args: [...COOK_SEGMENT.args, 'COOK_ROUTE_BANK_FIRST=1'], goal: "Cook's Assistant complete, ingredients gathered solo; shears picked and starter kit banked for Sheep Shearer" },
    {
      id: 'sheep', script: 'scripts/measure/ironman-sheep-proof.ts', args: ['{save}', '--kit-banked'],
      pass: s => /^RESULT ok ironman-sheep /m.test(s) && (s.match(/^LOGOUT logged-out\r?$/gm) ?? []).length === 2,
      timeoutMs: 300_000, goal: 'Sheep Shearer complete, four balls retained, starter kit banked',
    },
  ],
};

// The Ghost follows, so the route starts the quest with Father Aereck first (Master Guide Sweep 1 Step 0): the church is
// 27 planner tiles from the tutorial exit. Cook takes the amulet from Father Urhney on its walk back from Draynor bank
// (COOK_ROUTE_URHNEY), and the Ghost then walks from Fred's farm straight to the coffin.
const AERECK_SEGMENT: RouteSegment = {
  id: 'aereck', script: 'scripts/generated/quest-priest.ts', args: ['--aereck-checkpoint'],
  pass: s => /^RESULT ok ironman-aereck\b/m.test(s), checkSaves: checkAereckStart,
  timeoutMs: 120_000, goal: 'The Restless Ghost started with Father Aereck (stage 1), nothing else changed',
};

const IRONMAN_THREE_QUEST_OPENING: Route = {
  name: 'ironman-three-quest-opening',
  start: IRONMAN_SWEEP1_PREFIX.start,
  rules: IRONMAN_SWEEP1_PREFIX.rules,
  segments: [
    IRONMAN_SWEEP1_PREFIX.segments[0]!, AERECK_SEGMENT,
    { ...IRONMAN_SWEEP1_PREFIX.segments[1]!, args: [...IRONMAN_SWEEP1_PREFIX.segments[1]!.args, 'COOK_ROUTE_URHNEY=1', 'COOK_ROUTE_WEST_FIRST=1'], goal: "Cook's Assistant complete; Urhney's amulet worn, starter kit banked, shears picked and eight wool shorn for Sheep Shearer" },
    IRONMAN_SWEEP1_PREFIX.segments[2]!,
    { ...FRESH_GHOST_SEGMENT, checkSaves: (before, after, log) => checkOpeningGhost(before, after, log, 2) },
  ],
};

const DUKE_SEGMENT: RouteSegment = {
  id: 'duke', script: 'scripts/generated/quest-runemysteries.ts', args: ['--duke-checkpoint'],
  pass: s => /^RESULT ok ironman-duke\b/m.test(s), checkSaves: checkDukeStart,
  timeoutMs: 180_000, goal: 'earn the Air talisman from Duke Horacio without completing Rune Mysteries',
};

const IRONMAN_DUKE_START: Route = {
  name: 'ironman-duke-start',
  start: IRONMAN_STRICT.start,
  rules: IRONMAN_STRICT.rules,
  segments: [IRONMAN_STRICT.segments[0]!, DUKE_SEGMENT],
};

// The strict solo route in Master Guide order, as far as self-supplied workers exist: Sweep 1 (Father Aereck, Cook's
// Assistant with Urhney's amulet and worn bronze pickaxe, Sheep Shearer folding Duke Horacio's Air talisman on
// Lumbridge Castle L1 with North stairs descent, The Restless Ghost picking Witch's Potion's onion in Fred's field),
// then Sweep 3's zero-bank Witch's Potion straight from the coffin and Rimmington mining with the worn pickaxe.
const IRONMAN_GUIDE: Route = {
  name: 'ironman-guide',
  start: IRONMAN_STRICT.start,
  rules: IRONMAN_STRICT.rules,
  segments: [
    IRONMAN_STRICT.segments[0]!,
    AERECK_SEGMENT,
    {
      ...IRONMAN_THREE_QUEST_OPENING.segments[2]!,
      args: [...IRONMAN_THREE_QUEST_OPENING.segments[2]!.args, 'COOK_ROUTE_WEAR_PICKAXE=1'],
      goal: "Cook's Assistant complete; Urhney's amulet and bronze pickaxe worn, starter kit and bronze axe banked, shears picked and eight wool shorn for Sheep Shearer",
    },
    {
      ...IRONMAN_SWEEP1_PREFIX.segments[2]!,
      args: ['{save}', '--kit-banked', '--duke-talisman'],
      goal: 'Sheep Shearer complete, four balls retained, Air talisman earned from Duke Horacio on castle L1, starter kit banked',
    },
    {
      ...IRONMAN_THREE_QUEST_OPENING.segments.at(-1)!, args: ['--onion-first'],
      checkSaves: (before, after, log) => checkOpeningGhost(before, after, log, 2, true),
      goal: "The Restless Ghost complete; one onion picked in Fred's field for Witch's Potion",
    },
    {
      ...IRONMAN_STRICT.segments[2]!,
      args: [...IRONMAN_STRICT.segments[2]!.args, 'HETTY_ROUTE_SKIP_BANK=1'],
      goal: "Witch's Potion complete straight from pack without Draynor bank; worn bronze pickaxe retained",
    },
    {
      ...IRONMAN_STRICT.segments[3]!,
      args: ['{save}', 'carried', '--guide'],
      goal: '6 clay, 4 copper and 4 iron mined at Rimmington with the worn bronze pickaxe and inherited pack',
    },
  ],
};

// A quest sweep (aio-quester sweep) stages a quest's kit from the account's own bank and gathers the rest from spawns,
// kills, NPCs and shops, so from a strict save it is strict.
const sweep = (quest: string, timeoutMs = 900_000): RouteSegment => ({
  id: quest, script: 'scripts/aio-quester.ts', args: ['sweep', quest], pass: s => /^RESULT ok/m.test(s), timeoutMs,
  goal: `${quest} complete from the account's own pack and bank`,
});

// The save's skill index of Thieving (the client stat order: Crafting is 12, Hitpoints 3).
const THIEVING_SKILL = 17;
// The live shelves the Ironman plan prices as empty (Master Guide "Assume these live shelves are empty"): runes 554-566,
// fishing bait 313, feathers 314, vials 229, vials of water 227, eyes of newt 221 and bronze arrows 882.
const EMPTY_SHOPS = `QUEST_SWEEP_EMPTY_SHOPS=${[...Array.from({ length: 13 }, (_, i) => 554 + i), 313, 314, 229, 227, 221, 882].join(',')}`;
// A strict account has few coins early (85 after The Restless Ghost): its sweeps bank on this side of the Al Kharid toll.
// Its gather plans count every shop as empty (QUEST_SWEEP_STRICT_SOURCES): only an item with no strict source is bought.
const STRICT_SWEEP_ENV = [EMPTY_SHOPS, 'QUEST_SWEEP_NO_TOLL_BANK=1', 'QUEST_SWEEP_STRICT_SOURCES=1'];
const strictSweep = (quest: string, timeoutMs?: number): RouteSegment => {
  const seg = sweep(quest, timeoutMs);
  return { ...seg, args: [...seg.args, ...STRICT_SWEEP_ENV] };
};

// The save's skill index of Smithing, and the save inventory of the bank (93 is the pack, 94 the worn items).
const SMITHING_SKILL = 13;
const BANK_INV = 95;
// Row smith-15-unlock: Smithing 15 from bronze bars, then the two iron bars of The Knight's Sword, banked in Falador.
export const SMITH_UNLOCK_SEGMENT: RouteSegment = {
  id: 'smith-15-unlock', script: 'scripts/route/smith-unlock.ts', args: [],
  pass: s => /^RESULT ok smith-unlock /m.test(s), timeoutMs: 1_200_000,
  goal: 'Smithing 15 from Rimmington copper and tin smelted at Falador; two iron bars banked for Thurgo',
  checkSaves: (_before, after) => {
    const level = after.skills[SMITHING_SKILL]?.level ?? 0;
    const bars = (after.inventories[BANK_INV] ?? []).filter(i => i.id === 2351).reduce((n, i) => n + i.count, 0);
    if (level < 15 || bars < 2) throw Error(`smith-15-unlock ended at Smithing ${level} with ${bars} iron bars banked`);
  },
};

// The save's skill indexes of Woodcutting and Firemaking.
const WOODCUTTING_SKILL = 8, FIREMAKING_SKILL = 11;
// Row fm-30-unlock: normal logs chopped beside the Draynor bank and burned on the Draynor lines to Firemaking 30, the
// level of Sea Slug and of the willow logs fm-willows burns.
export const FM_UNLOCK_SEGMENT: RouteSegment = {
  id: 'fm-30-unlock', script: 'scripts/route/fm-unlock.ts', args: ['30'],
  pass: s => /^RESULT ok fm-unlock /m.test(s), timeoutMs: 900_000,
  goal: 'Firemaking 30 from normal logs chopped and burned at Draynor',
  checkSaves: (_before, after) => {
    const level = after.skills[FIREMAKING_SKILL]?.level ?? 0;
    if (level < 30) throw Error(`fm-30-unlock ended at Firemaking ${level}, not 30`);
  },
};

// The save inventory of the pack (93) and the coins item.
const PACK_INV = 93, COINS = 995;
const savedCoins = (save: { inventories: Record<number, { id: number; count: number }[]> }) =>
  [PACK_INV, BANK_INV].flatMap(inv => save.inventories[inv] ?? []).filter(i => i.id === COINS).reduce((n, i) => n + i.count, 0);
// Monkey Madness's sweep withdraws 2,000 coins for the gnome meals (route run 47649465693, 19-monkey-madness "kit from
// bank: ... coins=2000").
const MM_COINS = 2000;
// Row knight-coins: a short knight stint before Monkey Madness, so Thieving 99 runs after it and Hitpoints 99 comes
// earlier. About 580 coins are left after Tourist Trap's Shantay buys (595), so 1,500 picked coins cover the meals.
export const KNIGHT_COINS_SEGMENT: RouteSegment = {
  id: 'knight-coins', script: 'scripts/route/retry-safe-stop.ts',
  args: ['scripts/aio-skiller.ts thieving knights -- TARGET_COINS=1500 TICKS=2000'],
  pass: s => /^RESULT ok retry-safe-stop/m.test(s), timeoutMs: 900_000,
  goal: "The Monkey Madness meal coins from the West Ardougne knights",
  checkSaves: (_before, after) => {
    const coins = savedCoins(after);
    if (coins < MM_COINS) throw Error(`knight-coins ended with ${coins} coins, not ${MM_COINS}`);
  },
};

// Row thieve-knights: the ironman-board-order segment after monkey-madness.
// When the baker's food runs out, a knight and an East Ardougne guard dog can send the HP floor into its escape and
// its stop (hp-floor.ts), a safe logout (hosted run 47478796769, seed 8, 21k XP short of 99). A live controller
// starts the worker again, so the segment does too (retry-safe-stop.ts).
export const THIEVE_KNIGHTS_SEGMENT: RouteSegment = {
  id: 'thieve-knights', script: 'scripts/route/retry-safe-stop.ts',
  args: ['scripts/aio-skiller.ts thieving knights -- TARGET_LEVEL=99 TICKS=12000'],
  pass: s => /^RESULT ok retry-safe-stop/m.test(s), timeoutMs: 3_600_000,
  goal: 'Thieving 99 on the West Ardougne knights; the coins pay for later shops',
  // The knight worker also returns ok when its tick cap ends the run (thieving.ts finalize reason 'ticks').
  checkSaves: (_before, after) => {
    const level = after.skills[THIEVING_SKILL]?.level ?? 0;
    if (level < 99) throw Error(`thieve-knights ended at Thieving ${level}, not 99`);
  },
};

// The strict solo route in the order of `bun packages/planner/src/ironman-cli.ts --mode=realistic --order` (the
// 21-board plan), one segment for each plan row, as far as solo workers exist. Plan rows 18 to 20 (wc-3t-draynor,
// fm-willows and druidic-ritual) follow monkey-madness, then merlins-crystal, holy-grail and dragon-slayer (plan rows
// 31, 58 and 32). The route ends in Elvarg's lair, which no worker leaves yet. The quests run where
// their strict proofs ran (research/quest-strict.md). Each segment id is the planner row id,
// except monkey-madness-wool, dragon-slayer-nails and dragon-slayer-food, the setups of the monkey-madness and
// dragon-slayer rows, and lair-exit-probe, the stand-in for the first row after dragon-slayer.
// Its sweeps buy nothing from the empty shelves above.
const IRONMAN_BOARD_ORDER: Route = {
  name: 'ironman-board-order',
  start: IRONMAN_STRICT.start,
  rules: IRONMAN_STRICT.rules,
  segments: [
    IRONMAN_STRICT.segments[0]!,
    // Cooking 30 for the redberry pie of The Knight's Sword (a pie needs Cooking 10 to fill, pies.rs2), first: the bucket
    // and pot are still in the starter pack and the account starts in Lumbridge, so the job needs no bank or return walk
    // (ironman-strict 01-cook, the same checkpoint mode from a new account).
    { ...COOK_SEGMENT, id: 'cooks-assistant' },
    // Monkey Madness's ball of wool (the amulet's string) from Fred's sheep and the Lumbridge Castle wheel, right after
    // the cook job, while the account is in Lumbridge: no shop or spawn sells one (the plan's cooks-assistant stage runs
    // both). After vampire-slayer the walk out of the Draynor Manor basement was refused (route run 47658414276).
    {
      id: 'monkey-madness-wool', script: 'scripts/route/strict-wool.ts', args: ['1'],
      pass: s => /^RESULT ok strict-wool/m.test(s), timeoutMs: 900_000, goal: 'One ball of wool for the Monkey Madness amulet',
    },
    { ...FRESH_GHOST_SEGMENT, id: 'restless-ghost' },
    { ...strictSweep('doric'), id: 'dorics-quest', goal: "Doric's Quest complete with the clay, copper and iron gathered solo" },
    // Prayer 47 from The Restless Ghost for Protect from Melee in the falls dungeon; the pillars' air, earth and water
    // runes come from the starter pack and the gather plan's rune spawns.
    { ...strictSweep('waterfall', 1_500_000), id: 'waterfall', goal: 'Waterfall Quest complete: Attack 83 and Strength 83 for the melee fire quests' },
    { ...strictSweep('tree'), id: 'tree-gnome-village', goal: 'Tree Gnome Village complete in melee under Protect from Melee' },
    { ...strictSweep('arena'), id: 'fight-arena', goal: 'Fight Arena complete in melee under Protect from Melee: Thieving 57 for the knights' },
    // The beads come from the loop of the 4 spawns nearest the seven-imp cluster east of Ardougne, each imp killed in
    // one hit at Strength 83 (a non-lethal hit teleports an imp, npc/scripts/imp.rs2:10-12); the quest sweep then hands
    // them to Wizard Mizgog. The kills go on to Attack 99 when the beads come first, so the Attack board stamps inside
    // this segment.
    {
      id: 'imp-catcher', script: 'scripts/chain.ts',
      args: ['scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217 STRICT_IMP_ATTACK=99', `scripts/aio-quester.ts sweep imp ${STRICT_SWEEP_ENV.join(' ')}`],
      pass: s => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /strict-imp-beads .*beads=1\/1\/1\/1 .*Attack=99\(/.test(s),
      timeoutMs: 1_500_000, goal: 'Imp Catcher complete and Attack 99; the four beads from imps killed solo',
    },
    { ...strictSweep('vampire'), id: 'vampire-slayer', goal: 'Vampire Slayer complete: the garlic, hammer and beer gathered or bought solo' },
    SMITH_UNLOCK_SEGMENT,
    // The pie is baked from Wydin's flour and redberries, the palace kitchen's pie dish, sink and range; the two iron bars
    // are in the bank from smith-15-unlock.
    { ...strictSweep('squire'), id: 'knights-sword', goal: "The Knight's Sword complete with a pie baked and iron bars smelted solo: Smithing 83" },
    // Dragon Slayer's 12 steel nails (no strict source): 6 steel bars from iron ore and coal in the dwarven mine under
    // Falador, smithed on Doric's anvil, once Smithing is above 34.
    {
      id: 'dragon-slayer-nails', script: 'scripts/route/steel-nails.ts', args: ['12'],
      pass: s => /^RESULT ok steel-nails/m.test(s), timeoutMs: 1_200_000, goal: '12 steel nails for the Dragon Slayer ship',
    },
    // The cheese and the leather gloves come from ground spawns (Draynor 3084,3261; Edgeville 3097,3486 or the Lumbridge
    // swamp 3234,3151): the strict sweep counts Wydin's and Thessalia's shelves as empty.
    { ...strictSweep('ball'), id: 'witchs-house', goal: "Witch's House complete with the cheese and leather gloves picked up solo: Hitpoints" },
    // Normal logs cut into arrow shafts at Draynor: the knife from its ground spawn south of Lumbridge castle
    // (scripts/generated/woodcutting.ts), the axe from the bank. Fletching 10 for The Tourist Trap.
    {
      id: 'fletch-10-unlock', script: 'scripts/aio-skiller.ts',
      args: ['woodcutting', 'fresh45', 'TARGET=1', 'WC_SITE=draynor', 'WC_TREE=tree', 'WC_FLETCH=shafts', 'FLETCH_TARGET=10', 'CAP=4000'],
      pass: s => /^RESULT ok/m.test(s) && /FLETCH_RESULT mode=shafts fletching=(1\d|[2-9]\d) /.test(s), timeoutMs: 900_000,
      goal: 'Fletching 10 from normal-log arrow shafts',
    },
    // The 40 feathers come from chickens, and the five bronze bars from the bank (smith-15-unlock). The desert robes and
    // the waterskins have no strict source: Shantay sells them at the quest's start.
    { ...strictSweep('desertrescue', 1_500_000), id: 'tourist-trap', goal: 'The Tourist Trap complete with feathers from chickens and bronze bars smelted solo: Agility and Smithing' },
    { ...strictSweep('grandtree', 1_500_000), id: 'grand-tree', goal: 'The Grand Tree complete in melee: the gnome glider network for Monkey Madness' },
    KNIGHT_COINS_SEGMENT,
    {
      id: 'monkey-madness', script: 'scripts/aio-quester.ts', args: ['mm', ...STRICT_SWEEP_ENV], pass: s => /^RESULT ok/m.test(s),
      timeoutMs: 2_400_000, goal: 'Monkey Madness complete: Attack and Defence',
    },
    // Thieving 99 and Firemaking 30 gate nothing on the way to Monkey Madness, so they follow it and Hitpoints 99 stamps
    // about 2,600 ticks earlier (planner rows knight-coins, thieve-knights and fm-30-unlock).
    THIEVE_KNIGHTS_SEGMENT,
    FM_UNLOCK_SEGMENT,
    // The knife spawn, the steel axe from Bob's (the knights' coins pay) and Draynor willows to 99; WC_BANK_LOGS keeps 450
    // willows in the Draynor bank for fm-willows (440 at 2,250 XP take Firemaking 30 to 99).
    {
      id: 'wc-3t-draynor', script: 'scripts/aio-skiller.ts',
      args: ['woodcutting', 'fresh45', 'TARGET=99', 'WC_SITE=draynor', 'WC_BANK_LOGS=450', 'CAP=12000'],
      pass: s => /^RESULT ok/m.test(s) && /woodcutting=99 /.test(s), timeoutMs: 3_600_000,
      goal: 'Woodcutting 99 on the Draynor willows; 450 willow logs banked for Firemaking',
      checkSaves: (_before, after) => {
        const level = after.skills[WOODCUTTING_SKILL]?.level ?? 0;
        const willows = (after.inventories[BANK_INV] ?? []).filter(i => i.id === 1519).reduce((n, i) => n + i.count, 0);
        if (level < 99 || willows < 440) throw Error(`wc-3t-draynor ended at Woodcutting ${level} with ${willows} willows banked`);
      },
    },
    {
      id: 'fm-willows', script: 'scripts/aio-skiller.ts',
      args: ['artisan', 'firemaking', 'order', 'LOG=willow', 'TARGET_LEVEL=99', 'TOOL_BUDGET=0', 'CAP=6000'],
      pass: s => /^RESULT ok/m.test(s), timeoutMs: 1_800_000,
      goal: 'Firemaking 99 from the banked Draynor willows',
      checkSaves: (_before, after) => {
        const level = after.skills[FIREMAKING_SKILL]?.level ?? 0;
        if (level < 99) throw Error(`fm-willows ended at Firemaking ${level}, not 99`);
      },
    },
    { ...strictSweep('druid'), id: 'druidic-ritual', goal: 'Druidic Ritual complete solo: Herblore' },
    { ...strictSweep('merlin', 1_500_000), id: 'merlins-crystal', goal: "Merlin's Crystal complete solo: Excalibur for Holy Grail" },
    { ...strictSweep('grail', 1_500_000), id: 'holy-grail', goal: 'Holy Grail complete solo: Prayer and Defence' },
    // Elvarg's breath gets past the anti-dragon shield and no shop counts: 6 cakes from the Ardougne baker's stalls and
    // the bread in the pack are the fight's meals (QUEST_FIGHT_DAMAGE dragon).
    {
      id: 'dragon-slayer-food', script: 'scripts/route/stall-cakes.ts', args: ['6'],
      pass: s => /^RESULT ok stall-cakes/m.test(s), timeoutMs: 1_200_000, goal: 'Six cakes for the Elvarg fight',
    },
    // The quest script leaves Elvarg's lair through the secret wall and up the volcano rope to Karamja
    // (quest-dragon.ts leaveLair): Crandor has no boat back, and the fight leaves no food.
    {
      ...strictSweep('dragon', 2_400_000), id: 'dragon-slayer', goal: 'Dragon Slayer complete solo: rune platebody and Strength and Defence; out of Crandor',
      checkSaves: (_before, after) => {
        const p = after.position;
        if (p.z >= 6400) throw Error(`dragon-slayer ended underground at ${p.x},${p.z},${p.level}`);
      },
    },
    // No plan row after dragon-slayer has a segment yet (dig-site is plan row 33). Until one does, this walk to the
    // Draynor bank starts from the dragon-slayer end, as any later row must.
    {
      id: 'lair-exit-probe', script: 'scripts/aio-logistics.ts', args: ['walk-to', '3092', '3243', '0'],
      pass: s => /^RESULT ok/m.test(s), timeoutMs: 900_000, goal: 'The account walks from the dragon-slayer end to the Draynor bank',
    },
  ],
};

// The planner row qp-free-early (the six early free quests) after the strict opening of the 21-board order: The
// Restless Ghost, then Witch's Potion. Shield of Arrav takes its Phoenix half from a co-op partner (a bench companion);
// the route measures the main account.
const IRONMAN_QP_FREE_EARLY: Route = {
  name: 'ironman-qp-free-early',
  start: IRONMAN_STRICT.start,
  rules: IRONMAN_STRICT.rules,
  segments: [
    IRONMAN_STRICT.segments[0]!,
    FRESH_GHOST_SEGMENT,
    { id: 'hetty', script: 'scripts/aio-quester.ts', args: ['cook-job', 'hetty', 'CAP=6000'], pass: cookJobOk, timeoutMs: 700_000, goal: "Witch's Potion complete, ingredients gathered solo" },
    sweep('rj'),
    { id: 'arrav', script: 'scripts/aio-quester.ts', args: ['arrav'], pass: s => /^RESULT ok/m.test(s), timeoutMs: 900_000, companions: [{ suffix: 'p', preset: 'quest_arrav_helper' }], goal: 'Shield of Arrav complete on the Black Arm side; the Phoenix side is a co-op partner' },
    sweep('demon'),
    sweep('haunted'),
    {
      id: 'prince', script: 'scripts/chain.ts', args: ['scripts/route/strict-wool.ts 3', 'scripts/aio-quester.ts sweep prince'],
      pass: s => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s), timeoutMs: 1_200_000,
      goal: "Prince Ali Rescue complete; the wig's 3 balls of wool shorn and spun solo, the rest gathered or bought from shops",
    },
    sweep('cog'),
  ],
};

// The live stage plan of the planner's optimized order (scripts/ironman-live-run/plan-stages.ts) on practice: each
// segment runs a row's live stage module and passes on its receipt; the route ends before the first gap row.
export const IRONMAN_PLAN_STAGES: Route = {
  name: 'ironman-plan-stages',
  start: 'new-account',
  rules: IRONMAN_STRICT.rules,
  segments: planRouteSegments(),
};

export const ROUTES: Readonly<Record<string, Route>> = {
  [IRONMAN_QP_FREE_EARLY.name]: IRONMAN_QP_FREE_EARLY,
  [IRONMAN_BOARD_ORDER.name]: IRONMAN_BOARD_ORDER,
  [IRONMAN_STRICT.name]: IRONMAN_STRICT,
  [IRONMAN_SWEEP1_PREFIX.name]: IRONMAN_SWEEP1_PREFIX,
  [IRONMAN_GHOST_FRESH.name]: IRONMAN_GHOST_FRESH,
  [IRONMAN_THREE_QUEST_OPENING.name]: IRONMAN_THREE_QUEST_OPENING,
  [IRONMAN_DUKE_START.name]: IRONMAN_DUKE_START,
  [IRONMAN_GUIDE.name]: IRONMAN_GUIDE,
  [IRONMAN_PLAN_STAGES.name]: IRONMAN_PLAN_STAGES,
};

export const segmentKey = (route: Route, i: number) => `extra:route:${route.name}:${String(i).padStart(2, '0')}-${route.segments[i]!.id}`;

export function routeCases(): BenchCase[] {
  return Object.values(ROUTES).flatMap(route => route.segments.map((seg, i) => ({
    key: segmentKey(route, i), script: seg.script, preset: seg.preset ?? 'fresh_lumbridge', scriptArgs: seg.args, pass: seg.pass,
    timeoutMs: seg.timeoutMs, ...(seg.companions ? { companions: seg.companions } : {}), known: 'route segment: scripts/measure/route-chain.ts runs it from the previous segment\'s save',
  })));
}
