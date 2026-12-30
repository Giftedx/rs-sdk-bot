// Fishing bench cases of the knife reset (scripts/microbot-b-fishing.ts FISH_KNIFE_RESET). aio-practice-bench.ts runs
// them after the cases of aio-bench-cases.ts.
import type {BenchCase} from './bench-case-types';

const ok = (s: string) => /^RESULT ok\b/m.test(s);

// Fly fishing at the Lumbridge river, the record route's Fishing 78-99 step (packages/planner/src/cairn-route.json
// fly-fish). C = vendor/rs-sdk/server/content. The spot 0_50_50_freshfish (npc 329, C/pack/npc.pack:330) spawns twice
// at 3238,3252 (C/maps/m50_50.jm2:9703-9704) and moves among the 8 tiles of fishing_movement_lumbridge_river_enum
// (C/scripts/skill_fishing/configs/fishing_movement.enum:279-289) every 280 to 529 ticks
// (C/scripts/skill_fishing/scripts/fishing_movement.rs2:10-12): 3239,3241-3244 and 3238,3251-3255. The account starts
// on the bank at 3240,3247, 8 tiles or less from each of them, at Fishing 78 with a fly fishing rod, feathers, a knife
// and a log. `plain` is the default staged batch (the hidden-op loop; 20 trout and salmon stay in the pack). At seed 8
// it ends "no compatible native spot": the spot moves to 3239,3242 after the walk to 3239,3252, 10 tiles off, past the
// default radius of 8. `knife` is the knife reset (radius 15) with one catch dropped in each cycle, to 60 catches.
// FISH_RATE prints the ticks for each catch and the XP for each tick from the first catch to the last.
const lumbridgeFly = (mode: 'plain' | 'knife'): BenchCase => ({
  key: `extra:fishing-lumbridge-fly-${mode}`,
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  scriptArgs: ['fishing', 'staged', 'fly', mode === 'plain' ? '20' : '60', '1500', ...(mode === 'knife' ? ['FISH_KNIFE=1', 'FISH_DROP=1'] : [])],
  pass: ok,
  output: /"caught":(\d+)/,
  presetConfig: {position: {x: 3240, z: 3247, level: 0}, skills: {Fishing: 78, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30},
    inventory: [{id: 309, count: 1}, {id: 314, count: 200}, {id: 946, count: 1}, {id: 1511, count: 1}]},
});

// Lobster cages at Catherby, the 'delayed' reset (knife in T, close or drop in T+1, click in T+2), from the start of
// the same-job fish cases (aio-bench-cases.ts SAME_FISH, Fishing 70) with a knife and a log, one lobster dropped in each
// cycle, to 30. The default staged batch has no case here: from this start it ended "no compatible native spot" at
// seeds 8 and 9 (radius 8 after a spot move).
const catherbyCageKnife: BenchCase = {
  key: 'extra:fishing-catherby-cage-knife',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  scriptArgs: ['fishing', 'staged', 'cage', '30', '1500', 'FISH_KNIFE=1', 'FISH_DROP=1'],
  pass: ok,
  output: /"caught":(\d+)/,
  presetConfig: {position: {x: 2840, z: 3432, level: 0}, skills: {Fishing: 70}, inventory: [{id: 301, count: 1}, {id: 946, count: 1}, {id: 1511, count: 1}]},
};

// The whole fly step of the record route, Fishing 74 to 99 (the level after Sea Slug in our order): the knife reset with
// one catch dropped in each cycle until Fishing 99 (FISH_UNTIL_LEVEL), 1,000 feathers in the pack. The row `fish` of
// packages/planner/src/haggis-boards.json holds the ticks of this case.
const lumbridgeFly7499: BenchCase = {
  key: 'extra:fishing-lumbridge-fly-74-99',
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  scriptArgs: ['fishing', 'staged', 'fly', '4000', '5000', 'FISH_KNIFE=1', 'FISH_DROP=1', 'FISH_UNTIL_LEVEL=99'],
  pass: ok,
  output: /"caught":(\d+)/,
  timeoutMs: 900_000,
  presetConfig: {position: {x: 3240, z: 3247, level: 0}, skills: {Fishing: 74, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30},
    inventory: [{id: 309, count: 1}, {id: 314, count: 1000}, {id: 946, count: 1}, {id: 1511, count: 1}]},
};

const shiloFly99: BenchCase = {
  key: 'extra:fishing-shilo-fly-99',
  engineEnv: {NODE_MEMBERS: 'true'},
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  scriptArgs: ['fishing', 'staged', 'fly', '4000', '4500', 'FISH_KNIFE=1', 'FISH_BANK=shilo', 'FISH_UNTIL_LEVEL=99'],
  pass: s => ok(s) && /level=99\b/.test(s) && Number(/banked=(\d+)/.exec(s)?.[1] ?? 0) >= 400 && /LOGOUT logged-out/.test(s),
  output: /banked=(\d+)/,
  timeoutMs: 900_000,
  presetConfig: {
    position: {x: 2852, z: 2953, level: 0},
    varps: {116: 15},
    skills: {Fishing: 55, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30},
    inventory: [{id: 309, count: 1}, {id: 314, count: 1000}, {id: 946, count: 1}, {id: 1511, count: 1}],
  },
};

// The live rows fish-3t-shilo and cook-catherby together, from the state FastHaggis brings (Fishing 74, Cooking 33,
// Firemaking 99, willow logs in the bank). 'bank' banks the raw fish and cooks them at the Catherby range; 'fire' cooks
// them beside the river (FISH_COOK_FIRE=1). Both end at Arhein's shop in Catherby with the 10 buckets.
const fishCookShilo = (mode: 'bank' | 'fire'): BenchCase => ({
  key: `extra:fish-cook-shilo-${mode}`,
  engineEnv: {NODE_MEMBERS: 'true'},
  script: 'scripts/chain.ts',
  preset: 'fresh_lumbridge',
  scriptArgs: [
    `scripts/aio-skiller.ts fishing staged fly 4000 30000 FISH_KNIFE=1 FISH_BANK=shilo FISH_UNTIL_LEVEL=99 FISH_COOK_99=1${mode === 'fire' ? ' FISH_COOK_FIRE=1' : ''}`,
    ...(mode === 'bank' ? ['scripts/aio-skiller.ts cooking food 15000 shilo TARGET_LEVEL=99'] : []),
    'scripts/aio-market.ts ITEMS=^Bucket$ STOCK_TARGET=10 STOP_AT_TARGET=1 MAX_ITEMS=10 MAX_SPEND=100 FLOAT=100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy data:arheinstore 600',
  ],
  pass: s => /ok=[23] failed=0/.test(s) && /level=99\b/.test(s) && /LOGOUT logged-out/.test(s) && (mode === 'bank' || /cooked=[1-9]/.test(s)),
  output: /cooked=(\d+)/,
  timeoutMs: 1_200_000,
  presetConfig: {
    position: {x: 2852, z: 2953, level: 0},
    varps: {116: 15},
    skills: {Fishing: 74, Cooking: 33, Firemaking: 99, Attack: 99, Strength: 83, Defence: 50, Hitpoints: 75, Agility: 40},
    bank: [{id: 995, count: 28_000}, {id: 314, count: 50}, {id: 946, count: 1}, {id: 1511, count: 1}, {id: 1519, count: 151}, {id: 590, count: 1}],
  },
});

// The same two boards at the Lumbridge river, with the cooks on fires of its own beside it (FISH_BANK=lumbridge). The
// Firemaking and Woodcutting levels, the tinderbox and the bronze axe are those of the route after fm-30-unlock.
// extra:fish-cook-lumbridge-fire has the other levels of extra:fish-cook-shilo-fire and starts at the Port Sarim dock, where
// the boat from Musa Point lands, with a knife, a log and 5,000 coins: it buys the rod and the feathers at Gerrant.
const RIVER_STEP = 'scripts/aio-skiller.ts fishing staged fly 4000 30000 FISH_KNIFE=1 FISH_BANK=lumbridge FISH_COOK_99=1';
const RIVER_SKILLS = {Fishing: 74, Cooking: 33, Firemaking: 31, Woodcutting: 29, Attack: 99, Strength: 83, Defence: 50, Hitpoints: 75, Agility: 40};
const riverDone = (s: string) => /\blevel=99 cooking=99\b/.test(s) && /LOGOUT logged-out/.test(s);
const fishCookLumbridge: BenchCase = {
  key: 'extra:fish-cook-lumbridge-fire',
  engineEnv: {NODE_MEMBERS: 'true'},
  script: 'scripts/aio-skiller.ts',
  preset: 'fresh_lumbridge',
  scriptArgs: ['fishing', 'staged', 'fly', '4000', '30000', 'FISH_KNIFE=1', 'FISH_BANK=lumbridge', 'FISH_COOK_99=1', 'FISH_UNTIL_LEVEL=99'],
  pass: s => ok(s) && riverDone(s),
  output: /cooked=(\d+)/,
  timeoutMs: 1_200_000,
  presetConfig: {
    position: {x: 3029, z: 3217, level: 0},
    skills: RIVER_SKILLS,
    inventory: [{id: 995, count: 5_000}, {id: 946, count: 1}, {id: 1511, count: 1}, {id: 590, count: 1}, {id: 1351, count: 1}],
  },
};

// The same row with one cooked load in the bank for later rows (FISH_FOOD_LOADS=1): the price of that load is its ticks
// less those of extra:fish-cook-lumbridge-fire.
const fishCookLumbridgeFood: BenchCase = {
  ...fishCookLumbridge,
  key: 'extra:fish-cook-lumbridge-food',
  scriptArgs: [...fishCookLumbridge.scriptArgs!, 'FISH_FOOD_LOADS=1'],
  pass: s => ok(s) && riverDone(s) && /\bbanked=(1[89]|2\d)\b/.test(s),
  output: /banked=(\d+)/,
};

// The row in the order of the run, with the real quest sweeps, from the state of HaggisNew at the end of thieve-knights
// (plan-09) to Bob's axe shop, where the woodcutting row starts. extra:river-order-plain plays Sea Slug and Imp Catcher
// without the row, so each other case less this one is the price of the row with its travel. extra:river-order-kit gets the
// kit and the four beads after Sea Slug, plays Imp Catcher and then fishes; extra:river-order-first fishes before Imp
// Catcher. extra:river-order-castle is the row alone, from the castle kitchen with the kit in the pack, for an order with
// Cook's Assistant after Imp Catcher.
const riverOrder = (mode: 'plain' | 'kit' | 'first'): BenchCase => {
  const row = `${RIVER_STEP} FISH_UNTIL_LEVEL=99`;
  const steps = [
    'scripts/aio-quester.ts sweep seaslug',
    ...(mode === 'kit' ? [`${row} FISH_KIT_ONLY=3109/3167 FISH_KIT_ALSO=1470,1472,1474,1476`] : mode === 'first' ? [row] : []),
    'scripts/aio-quester.ts sweep imp QUEST_SWEEP_NO_TOLL_BANK=1 QUEST_SWEEP_CARRY=946:1@2903/3148',
    ...(mode === 'kit' ? [row] : []),
    'scripts/aio-logistics.ts walk-to 3231 3203 0',
  ];
  return {
    ...fishCookLumbridge,
    key: `extra:river-order-${mode}`,
    script: 'scripts/chain.ts',
    scriptArgs: steps,
    pass: s => s.includes(`ok=${steps.length} failed=0`) && (mode === 'plain' || riverDone(s)),
    output: mode === 'plain' ? undefined : /cooked=(\d+)/,
    bankSeen: true,
    presetConfig: {
      position: {x: 2615, z: 3332, level: 0},
      skills: {Attack: 99, Strength: 83, Hitpoints: 44, Prayer: 47, Thieving: 99, Cooking: 30, Firemaking: 30, Woodcutting: 29},
      equipment: [{id: 1277, count: 1, slot: 3}, {id: 1171, count: 1, slot: 5}, {id: 552, count: 1, slot: 2}],
      inventory: [{id: 995, count: 20_750}],
      bank: [{id: 946, count: 1}, {id: 590, count: 1}, {id: 1351, count: 1}, {id: 1893, count: 4}, {id: 556, count: 19}, {id: 558, count: 15}, {id: 954, count: 3}, ...[1470, 1472, 1474, 1476].map(id => ({id, count: 1}))],
    },
  };
};
const riverFromCastle: BenchCase = {
  ...fishCookLumbridge,
  key: 'extra:river-order-castle',
  presetConfig: {
    position: {x: 3209, z: 3215, level: 0},
    skills: RIVER_SKILLS,
    inventory: [{id: 995, count: 300}, {id: 309, count: 1}, {id: 314, count: 598}, {id: 946, count: 1}, {id: 1511, count: 1}, {id: 590, count: 1}, {id: 1351, count: 1}],
  },
};

// The row goes on after a stop: extra:river-stops logs out each 1,050 ticks, at about 25, 50 and 75 percent of the row,
// and starts the same step again, which finds its kit in the pack. extra:river-stop-at-fire starts beside
// a dead fire between two cooks, with raw and cooked fish in the pack, no log and no bank seen.
const riverStops: BenchCase = {
  ...fishCookLumbridge,
  key: 'extra:river-stops',
  script: 'scripts/chain.ts',
  scriptArgs: [`scripts/route/retry-safe-stop.ts "${RIVER_STEP.replace(' 30000 ', ' 1050 ')} FISH_UNTIL_LEVEL=99" ATTEMPTS=6`],
  pass: s => /ok=1 failed=0/.test(s) && /RETRY_SAFE_STOP attempt=[45] RESULT ok/.test(s) && riverDone(s),
};
const riverStopAtFire: BenchCase = {
  ...fishCookLumbridge,
  key: 'extra:river-stop-at-fire',
  presetConfig: {
    position: {x: 3241, z: 3243, level: 0},
    skills: {...RIVER_SKILLS, Fishing: 96, Cooking: 96},
    inventory: [{id: 309, count: 1}, {id: 314, count: 110}, {id: 946, count: 1}, {id: 995, count: 300}, {id: 590, count: 1}, {id: 1351, count: 1},
      ...Array.from({length: 9}, () => ({id: 335, count: 1})), ...Array.from({length: 4}, () => ({id: 331, count: 1})), ...Array.from({length: 6}, () => ({id: 329, count: 1}))],
  },
};

// Gerrant's shelf is short (river-short-shelf.ts), with the coins of HaggisNew. A second account holds the shelf at 300
// feathers in the first login and empty in the next three. The kit-only run waits logged out twice
// before it buys, finds the shelf empty and ends ok without the feathers. The fish row waits at a contested shelf, buys them
// when the second account has left, and goes on to Fishing 99 and Cooking 99.
const riverShortShelf: BenchCase = {
  ...fishCookLumbridge,
  key: 'extra:river-short-shelf',
  script: 'scripts/measure/river-short-shelf.ts',
  scriptArgs: ['{bot:b}', 'SHELF=300,0,0,0', `${RIVER_STEP} FISH_UNTIL_LEVEL=99 FISH_KIT_ONLY=3109/3167`, `${RIVER_STEP} FISH_UNTIL_LEVEL=99`],
  offlineWait: true,
  pass: s => /^RESULT ok river-short-shelf \{"logins":5,"waits":\[\d+,\d+,\d+\]/m.test(s) && riverDone(s)
    && /^RESULT ok lumbridge_kit .* unmet=Gerrant's shelf is short after 2 waits/m.test(s) && /^RESULT fail lumbridge_fly .* contested \(wait_offline=/m.test(s),
  output: /"boardTicks":(\d+)/,
  presetConfig: {
    position: {x: 3029, z: 3217, level: 0},
    skills: RIVER_SKILLS,
    inventory: [{id: 995, count: 20_750}, {id: 946, count: 1}, {id: 1511, count: 1}, {id: 590, count: 1}, {id: 1351, count: 1}],
  },
  companions: [{suffix: 'b', preset: 'fresh_lumbridge', presetConfig: {position: {x: 3014, z: 3224, level: 0}, inventory: [{id: 995, count: 1_000_000}]}}],
};

const fishCookLumbridgeCook1: BenchCase = {
  ...fishCookLumbridge,
  key: 'extra:fish-cook-lumbridge-cook1',
  presetConfig: {
    ...fishCookLumbridge.presetConfig!,
    skills: { ...RIVER_SKILLS, Cooking: 1 },
  },
};

export const FISHING_BENCH_CASES: BenchCase[] = [fishCookLumbridge, fishCookLumbridgeCook1, fishCookLumbridgeFood, riverOrder('plain'), riverOrder('kit'), riverOrder('first'), riverFromCastle, riverStops, riverStopAtFire, riverShortShelf, fishCookShilo('bank'), fishCookShilo('fire'), lumbridgeFly('plain'), lumbridgeFly('knife'), lumbridgeFly7499, shiloFly99, catherbyCageKnife];
