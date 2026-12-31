// Skiller, fighter, boss, market, logistics, guard, same-job, and progression bench cases.
import { readFileSync } from 'node:fs';
import { PRESETS, type SaveConfig } from '../../packages/practice/src/presets';
import { ATTACK_SPECIALIST_KIT } from '../../packages/workers/src/logistics';
import { carrierAltar, type CarrierAltarName } from '../../packages/workers/src/runecraft';
import { planProgressiveSkiller } from '../aio-skiller';
import { agilityFixturePreset, bothEntries, FIREMAKING_ORDER_PRESET, levelsBeforeRoute, loggedOutOnce, ok, skiller, slayerDelivery, stoppedAt, wears } from './bench-case-helpers';
import type { BenchCase } from './bench-case-types';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { LEGENDS_ITEMS, LEGENDS_PLANNER_LEVELS } from '../../packages/workers/src/quest/legends-helpers';

/** HaggisIron's stacked errands from plan row 31: case key, item id, count, host step start x and z. */
const ERRAND_PROOFS: readonly (readonly [string, number, number, number, number])[] = [
    ['cabbage-from-qp-free-early', 1965, 1, 3209, 3390],
    ['jug-water-from-qp-free-early', 1937, 1, 3301, 3163],
    ['lit-candle-from-qp-early-xp', 33, 1, 2605, 3209],
    ['doogle-leaves-from-qp-early-xp', 1573, 1, 3150, 3410],
    ['bucket-sand-from-qp-early-xp', 1783, 1, 2439, 3187],
    ['swamp-tar-from-qp-mid-skilling', 1939, 2, 3144, 3203],
];

/** Varps that complete quests worth at least `minQp` quest points, largest first: each quest's varp (pack/varp.pack)
 *  at its complete value (knowledge/quests.json). Quests that share a varp stay out. Empty when a file is missing. */
export function questPointVarps(minQp: number): Record<number, number> {
    try {
        const ids = new Map(readFileSync(new URL('../../vendor/rs-sdk/server/content/pack/varp.pack', import.meta.url), 'utf8')
            .split(/\r?\n/).map(l => l.split('=')).map(([id, name]) => [name!, Number(id)]));
        const quests = JSON.parse(readFileSync(new URL('../../knowledge/quests.json', import.meta.url), 'utf8')) as { varp: string; complete: number; questPoints: number }[];
        const shared = new Set(quests.filter((q, i) => quests.findIndex(o => o.varp === q.varp) !== i).map(q => q.varp));
        const out: Record<number, number> = {};
        let qp = 0;
        for (const q of [...quests].sort((a, b) => b.questPoints - a.questPoints)) {
            if (qp >= minQp) break;
            const id = ids.get(q.varp);
            if (id === undefined || shared.has(q.varp) || !Number.isSafeInteger(q.complete) || q.questPoints <= 0) continue;
            out[id] = q.complete;
            qp += q.questPoints;
        }
        return out;
    } catch { return {}; }
}

/** Varps that complete every quest whose varp (knowledge/quests.json) is not listed in `open` and no other quest shares. */
export function completeQuestVarps(open: readonly string[]): Record<number, number> {
    const ids = new Map(readFileSync(new URL('../../vendor/rs-sdk/server/content/pack/varp.pack', import.meta.url), 'utf8')
        .split(/\r?\n/).map(l => l.split('=')).map(([id, name]) => [name!, Number(id)]));
    const quests = JSON.parse(readFileSync(new URL('../../knowledge/quests.json', import.meta.url), 'utf8')) as { varp: string; complete: number }[];
    const shared = new Set(quests.filter((q, i) => quests.findIndex(o => o.varp === q.varp) !== i).map(q => q.varp));
    const out: Record<number, number> = {};
    for (const q of quests) {
        const id = ids.get(q.varp);
        if (id !== undefined && !shared.has(q.varp) && !open.includes(q.varp) && Number.isSafeInteger(q.complete)) out[id] = q.complete;
    }
    return out;
}

/** IronKilt at the plan-70 qp-morytania-chain restart: at Canifis after In Search of the Myreque, Haunted Mine open. */
const IRONKILT_MORYTANIA_RESUME = () => {
    const state = JSON.parse(readFileSync(new URL('./ironkilt-morytania-resume.json', import.meta.url), 'utf8')) as {
        position: { x: number; z: number; level: number }; skills: Record<string, number>;
        equipment: { id: number; count: number; slot: number }[]; inventory: { id: number; count: number }[]; bank: { id: number; count: number }[];
    };
    return { ...state, varps: completeQuestVarps(['hauntedmine']) };
};

const COOK_JOB_PATH = '.practice/sim/aio-bench/aio-cook-job.json';
const CUT_JOB_PATH = '.practice/sim/aio-bench/aio-cut-job.json';

export const BENCH_JOB_FILES: Record<string, unknown> = {
  [COOK_JOB_PATH]: { family: 'cooking', recipe: 'cooking_generic_lobster', target: 10, batch: 10, cap: 2000, returnTicks: 300, members: true, bank: { x: 2809, z: 3441, level: 0 }, site: { x: 2816, z: 3443, level: 0}, heat: 'range' },
  [CUT_JOB_PATH]: { family: 'inventory', recipe: 'cut-dragonstone', target: 10, batch: 10, cap: 2000, returnTicks: 300, members: true, bank: { x: 3092, z: 3243, level: 0 }, site: { x: 3092, z: 3243, level: 0 } },
};

/** The combat skills of an Iron Man run at its herb row: combat 113, above the limit of the cave's jogres. */
const PURSE_SKILLS = { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 99, Agility: 99 } as const;
/** Law, air, fire and water runes for one Varrock or Falador Teleport out of the cave. */
const PURSE_EXIT_RUNES = [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }, { id: 555, count: 1 }];
/** Combat 100: the jogres hunt this player. */
const PURSE_LOW_COMBAT = { Attack: 82, Strength: 80, Defence: 85, Hitpoints: 85, Prayer: 43, Agility: 70 } as const;

const CHICKEN_FIXTURE: SaveConfig = {
  position: { x: 3092, z: 3247, level: 0 },
  skills: { Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 },
  inventory: [{ id: 1277, count: 1 }, ...Array.from({ length: 5 }, () => ({ id: 315, count: 1 }))],
  bank: [{ id: 1351, count: 1 }],
};

export const combatEndLeft = (s: string): boolean => {
  const result = /^RESULT (?:ok|fail) mode=combat-end-case .*endUnderAttack=true endLeft=true endQuiet=true endTiles=(\d+) .*logout=confirmed/m.exec(s);
  if (!result || Number(result[1]) < 1 || !/^LOGOUT logged-out$/m.test(s)) return false;
  const leaves = [...s.matchAll(/^COMBAT_END leave (\{.*\})/gm)].map(m => {
    try { return JSON.parse(m[1]!) as { at?: { x: number; z: number }; squares?: number; to?: { x: number; z: number } | null }; }
    catch { return null; }
  });
  return leaves.some(l => !!l && !!l.at && !!l.to && (l.squares ?? 0) > 0 && (l.to.x !== l.at.x || l.to.z !== l.at.z));
};

const cannonPostDragonPass = (s: string) => {
  const line = s.match(/^RESULT ok cannon-fight\b.*$/m)?.[0];
  if (!line || !loggedOutOnce(s)) return false;
  const levels = new Map((line.match(/\blevels=(\S+)/)?.[1] ?? '').split(',').map(value => value.split(':') as [string, string]));
  return ['Ranged', 'Defence', 'Hitpoints'].every(skill => levels.get(skill) === '99')
    && /\bdied=false\b/.test(line) && /\bpicked=true\b/.test(line) && /\bclear=true\b/.test(line) && /\bstop=-(?:\s|$)/.test(line);
};

const carrierCase = (altar: CarrierAltarName, from: number, to: number, carriers: number, bank: { id: number; count: number }[] = []): BenchCase => {
  const a = carrierAltar(altar), suffixes = 'bcdefghijklmnopq'.slice(0, carriers).split('');
  return {
    key: `extra:rune-carriers-${altar}-${from}-${to}`, script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
    scriptArgs: ['runecraft', 'bank-craft', ...suffixes.map(s => `{bot:${s}}`), `--staged=${altar}:${to}`],
    pass: s => ok(s) && Number(/^RUNE_STAGED_RESULT .*?"level":(\d+)/m.exec(s)?.[1] ?? 0) >= to,
    presetConfig: { position: { ...a.crafter, level: 0 }, varps: { 63: 6, 281: 1000 }, skills: { Runecraft: from } },
    companions: suffixes.map(suffix => ({
      suffix, preset: 'fresh_lumbridge',
      presetConfig: { position: { ...a.staging, level: 0 }, varps: { 63: 6, 281: 1000 }, inventory: [{ id: a.talisman, count: 1 }, ...Array.from({ length: 27 }, () => ({ id: 1436, count: 1 }))], bank },
    })),
  };
};

const SAME_COOK = (bank: { x: number; z: number }): SaveConfig => ({ position: { ...bank, level: 0 }, skills: { Cooking: 70 }, bank: [{ id: 335, count: 250 }] });
const SAME_JEWEL: SaveConfig = { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 50 }, bank: [{ id: 1592, count: 1 }, { id: 2357, count: 26 }, { id: 1607, count: 26 }] };
const SAME_FISH: SaveConfig = { position: { x: 2840, z: 3432, level: 0 }, skills: { Fishing: 70 }, inventory: [{ id: 301, count: 1 }] };
const SAME_MINE = (x: number, z: number): SaveConfig => ({ position: { x, z, level: 0 }, skills: { Mining: 20, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1269, count: 1 }] });
const VARROCK_EAST = { bank: { x: 3253, z: 3420, level: 0 }, site: { x: 3286, z: 3368, level: 0 } };
const sameJob = (name: string, args: string[], presetConfig: SaveConfig, output: RegExp, extra: Partial<BenchCase> = {}): BenchCase =>
  ({ key: `extra:same-${name}`, script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: args, pass: ok, presetConfig, output, ...extra });

function buildSameJobCases(): BenchCase[] {
  return [
    sameJob('cook-food', ['cooking', 'food', '450', 'trout'], SAME_COOK({ x: 2809, z: 3441 }), /cookedTotal=(\d+)/),
    sameJob('cook-stock', ['cooking', 'stock', '1500', 'COOK_ROUTE=near', 'RAW_RESERVE=50', 'MAX_COOK=84'], SAME_COOK({ x: 3092, z: 3243 }), / banked=(\d+)/, { pass: s => ok(s) && / processed=84 banked=84 /.test(s) }),
    sameJob('cook-bankjob', ['bank-job', '.practice/sim/aio-bench/jobs/{bot}-same-cook.json'], SAME_COOK({ x: 2809, z: 3441 }), /"completed":(\d+)/, {
      pass: s => ok(s) && /"completed":84/.test(s),
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-same-cook.json': { family: 'cooking', recipe: 'cooking_generic_trout', target: 84, batch: 28, cap: 1500, returnTicks: 300, members: true, bank: { x: 2809, z: 3441, level: 0 }, site: { x: 2816, z: 3443, level: 0 }, heat: 'range' } },
    }),
    sameJob('jewel-legacy', ['crafting', 'legacy-jewelry', '400', 'smelt', 'sapphire'], SAME_JEWEL, /crafted=(\d+)/, { timeoutMs: 60_000 }),
    sameJob('jewel-trip', ['crafting', 'jewellery-trip', '.practice/sim/aio-bench/jobs/{bot}-same-jewel.json'], SAME_JEWEL, /"made":(\d+)/, {
      pass: s => ok(s) && /"made":26,"banked":26/.test(s),
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-same-jewel.json': { recipe: 'sapphire_ring', target: 26, batch: 13, cap: 1500, returnTicks: 200, reserve: 0, members: false, stringAmulet: false, bank: { x: 3269, z: 3167, level: 0 }, furnace: { x: 3275, z: 3186, level: 0 } } },
    }),
    ...([['sapphire', 1637, 40, 9, 555, 1], ['emerald', 1639, 13, 27, 556, 3], ['ruby', 1641, 16, 49, 554, 5], ['diamond', 1643, 5, 57, 557, 10]] as const).map(([gem, ring, n, magic, rune, per]) =>
      sameJob(`enchant-${gem}`, ['bank-job', `.practice/sim/aio-bench/jobs/{bot}-same-enchant-${gem}.json`],
        { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: magic }, bank: [{ id: ring, count: n }, { id: 564, count: n }, { id: rune, count: n * per }] },
        /"completed":(\d+)/, {
          pass: s => ok(s) && new RegExp(`"completed":${n},`).test(s),
          jobFiles: { [`.practice/sim/aio-bench/jobs/{bot}-same-enchant-${gem}.json`]: { family: 'magic', recipe: `enchant:${gem}_ring`, target: n, batch: Math.min(n, 26), cap: 1500, returnTicks: 300, members: true, bank: { x: 3092, z: 3243, level: 0 }, site: { x: 3092, z: 3243, level: 0 } } },
        })),
    ((jobs: [string, number][]) => sameJob('enchant-block2', ['bank-job', ...jobs.map(([gem]) => `.practice/sim/aio-bench/jobs/{bot}-same-enchant2-${gem}.json`)],
      { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 10 }, bank: [{ id: 1637, count: 40 }, { id: 1639, count: 13 }, { id: 1641, count: 16 }, { id: 1643, count: 5 },
        { id: 564, count: 74 }, { id: 555, count: 40 }, { id: 556, count: 39 }, { id: 554, count: 80 }, { id: 557, count: 50 }] },
      /"completed":(\d+),"trips/, {
        pass: s => ok(s) && /"ok":true,"jobs":\[/.test(s) && jobs.every(([gem, n]) => new RegExp(`"recipe":"enchant:${gem}_ring","completed":${n},`).test(s)),
        jobFiles: Object.fromEntries(jobs.map(([gem, n]) => [`.practice/sim/aio-bench/jobs/{bot}-same-enchant2-${gem}.json`, { family: 'magic', recipe: `enchant:${gem}_ring`, target: n, batch: Math.min(n, 26), cap: 1500, returnTicks: 300, members: true, bank: { x: 3092, z: 3243, level: 0 }, site: { x: 3092, z: 3243, level: 0 } }])),
      }))([['sapphire', 40], ['emerald', 13], ['ruby', 16], ['diamond', 5]]),
    ...([['cage', 301], ['harpoon', 311]] as const).flatMap(([method, tool]) => {
      const start = { ...SAME_FISH, inventory: [{ id: tool, count: 1 }] };
      return [
        sameJob(`fish-${method}-gather`, ['fishing', method, method, '150'], start, /totalCaught=(\d+)/),
        sameJob(`fish-${method}-staged`, ['fishing', 'staged', method, '15', '600'], start, /"caught":(\d+)/, { pass: s => ok(s) && /"caught":15/.test(s) }),
      ];
    }),
    sameJob('mine-ore', ['mining', 'ore', '1500', '26', 'MAX_TRIPS=1'], SAME_MINE(VARROCK_EAST.bank.x, VARROCK_EAST.bank.z), / banked=(\d+)/, { pass: s => ok(s) && / banked=26 /.test(s) }),
    sameJob('mine-progressive', ['mining', 'progressive', '.practice/sim/aio-bench/jobs/{bot}-same-mine.json'], SAME_MINE(VARROCK_EAST.bank.x, VARROCK_EAST.bank.z), /"made":(\d+)/, {
      pass: s => ok(s) && /"made":26/.test(s),
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-same-mine.json': { maximum: 26, batch: 26, cap: 1500, returnTicks: 200, travelTicks: 200, members: false, mode: 'bank', routes: [{ profile: 'iron_rock_table', ...VARROCK_EAST, tool: 1269 }] } },
    }),
    sameJob('mine-at-site', ['mining', 'at-site', 'iron_rock_table', '26', '1000'], SAME_MINE(VARROCK_EAST.site.x, VARROCK_EAST.site.z), /"made":(\d+)/, { pass: s => ok(s) && /"made":26/.test(s) }),
    // Family Crest's rubies (scripts/route/crest-prep.ts shiloGemMiner): the 7 Shilo gem rocks with the knife rotation, a
    // bronze pickaxe and Mining 99. Junk gems drop in the roll ticks and uncut rubies stay; 14 gems is two rounds of the rocks.
    sameJob('mine-gem-knife', ['mining', 'at-site', 'gem_rock', '14', '600', 'MINING_ROTATE=1', 'MINING_KNIFE=1', 'MINING_DROP=1', 'MINING_KEEP=1619'],
      { position: { x: 2823, z: 3001, level: 0 }, skills: { Mining: 99, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
      /"made":(\d+)/, { pass: s => ok(s) && /"made":14/.test(s) && /"knifeCuts":[1-9]/.test(s) }),
    ...(['knights', 'knights-stable'] as const).map(method => sameJob(method, ['thieving', method, 'TICKS=600', 'BANK_AT=50000'], PRESETS.goldfarm_knights!, /coinsGained=(\d+)/)),
  ];
}

// Local GE bench integration requires a dual-process counterparty wrapper (akin to ge-bulk-order-proof.ts);
// keep these 9 routes blocked by default until that companion wrapper exists.
export const GE_BLOCKED_ROUTES = [
  'skiller:cooking:ge-cook',
  'skiller:firemaking:ge',
  'market:ge-buy-list',
  'market:ge-trip',
  'market:ge-plan',
  'market:bank-seller',
  'market:ge-sell',
  'market:shop-to-bid',
  'market:ge-buy',
] as const;

/**
 * The nail trip of extra:steel-nails-12-adamant-axe-no-hammer with GUILD_COAL=1 (scripts/route/steel-nails.ts): the coal
 * comes from the Mining Guild. -mined: the iron is mined before the trip, so it starts at Mining 70 with the 6 ores of the
 * bars in the bank. -kit: the trip starts with the pack of The Knight's Sword and ends with the kit of the next quests
 * (PACK_KEEP). extra:steel-nails-12-superheat: the same with STEEL_SUPERHEAT=1, and without its runes.
 * -stop-<n>: a stop in the iron, in the coal and on the road. The second entry fetches no kit twice.
 */
function guildNailCases(): BenchCase[] {
    const kit = [2132, 2134, 2138, 1985, 1059], KEEP = `PACK_KEEP=${kit.map(id => `${id}:1`).join(',')},1893:4,995:100`;
    const trip = (name: string, guild: boolean, mined: boolean): BenchCase => ({
        key: `extra:steel-nails-12-${name}`, script: 'scripts/route/steel-nails.ts', preset: 'fresh_lumbridge',
        scriptArgs: ['12', 'MITHRIL_AXE=1', 'ADAMANT_AXE=1', ...(guild ? ['GUILD_COAL=1'] : [])],
        timeoutMs: 900_000, output: /"ticks":(\d+)/,
        presetConfig: {
            position: { x: 2946, z: 3368, level: 0 },
            skills: { Mining: mined ? 70 : 56, Smithing: 82, Attack: 99, Strength: 99, Defence: 90, Hitpoints: 90 },
            bank: [{ id: 1265, count: 1 }, { id: 995, count: 200 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 1353, count: 1 }, ...(mined ? [{ id: 440, count: 6 }] : [])],
            varps: { 31: 100 },
        },
        pass: (s: string) => /RESULT ok steel-nails \{"nails":12,.*"adamantAxe":true/.test(s) && !/^STEEL_NAILS_GUILD /m.test(s),
    });
    const plain = trip('guild-coal', true, false);
    const whole: BenchCase = {
        ...plain, key: `${plain.key}-kit`, scriptArgs: [...plain.scriptArgs!, KEEP],
        presetConfig: {
            ...plain.presetConfig!, position: { x: 2977, z: 3343, level: 0 },
            inventory: [...kit.map(id => ({ id, count: 1 })), ...Array.from({ length: 4 }, () => ({ id: 1893, count: 1 })), { id: 995, count: 93 }, { id: 1925, count: 1 }, { id: 1931, count: 1 }],
        },
        pass: s => plain.pass!(s) && /PACK_KEEP \[(?:\{"id":(?:2132|2134|2138|1985|1059),"amount":1,"held":1\},){5}\{"id":1893,"amount":4,"held":4\},\{"id":995,"amount":100,"held":\d{3}\}\]/.test(s),
    };
    const furnace = (s: string) => /^SMITH_SMELT /m.test(s), smelted = (s: string) => furnace(s) || /^STEEL_NAILS_HEAT /m.test(s), teleported = (s: string) => /^SMITH_TELEPORT \{"ok":true/m.test(s);
    const heat = (name: string, runes: readonly { id: number; count: number }[], pass: (s: string) => boolean): BenchCase => ({
        ...whole, key: `extra:steel-nails-12-superheat${name}`, scriptArgs: [...whole.scriptArgs!, 'STEEL_SUPERHEAT=1'],
        presetConfig: { ...whole.presetConfig!, skills: { ...whole.presetConfig!.skills, Magic: 47 }, bank: [...whole.presetConfig!.bank!, ...runes] },
        pass: s => whole.pass!(s) && pass(s),
    });
    const superheat = heat('', [{ id: 561, count: 7 }, { id: 554, count: 28 }, { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }], s => !smelted(s) && teleported(s));
    return [
        plain, whole, trip('mined', false, true), trip('mined-guild-coal', true, true), ...stoppedAt(whole, [250, 500, 750, 900]),
        ...[19, 0].map((natures): BenchCase => ({
            ...plain, key: `extra:steel-nails-38-${natures ? 'superheat' : 'short'}`,
            scriptArgs: ['38', 'LEAST=8', 'GUILD_COAL=1', 'STEEL_SUPERHEAT=1'],
            presetConfig: {
                ...plain.presetConfig!, skills: { ...plain.presetConfig!.skills, Magic: 99, Mining: 99, Smithing: 99 },
                bank: [...plain.presetConfig!.bank!, { id: 554, count: 76 }, ...(natures ? [{ id: 561, count: natures }] : [])],
            },
            pass: s => natures ? /RESULT ok steel-nails \{"nails":38,"bars":19/.test(s) && !smelted(s) && /^MINING_PACK /m.test(s)
                : /RESULT ok steel-nails \{"nails":8,"bars":4/.test(s) && furnace(s),
        })),
        superheat, heat('-no-runes', [], smelted),
        ...stoppedAt(superheat, [200, 400, 600, 800], s => whole.pass!(s) && !smelted(s) && !furnace(bothEntries(s)) && teleported(bothEntries(s))),
    ];
}

// The Entrana glass loop with 18 seaweed a cycle and a logged-out wait at the empty shore.
const ENTRANA_RELOG_ARGS = ['ENTRANA=1', 'MEMBERS=1', 'TARGET_LEVEL=99', 'CAP=40000', 'BUCKETS=9', 'SEAWEED_BATCH=18', 'SEAWEED_RELOG=1'];
const FLAX_RELOG_PRESET = {
  position: { x: 2808, z: 3441, level: 0 },
  skills: { Crafting: 66, Magic: 65, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 },
  bank: [{ id: 995, count: 500 }, { id: 1925, count: 10 }],
};

// Public Waterfall order through Lost City. Vampire Slayer adds Attack, Tourist Trap gives both rewards to Agility.
// Presets start each skill at the level floor. The ten quest completions are worth 21 points (knowledge/quests.json).
const SLAYER_AFTER_LOST_CITY = {
    position: { x: 3253, z: 3420, level: 0 },
    skills: { Attack: 87, Strength: 83, Defence: 1, Hitpoints: 72, Prayer: 99, Magic: 76, Ranged: 1, Agility: 77,
        Slayer: 1, Crafting: 99, Woodcutting: 99, Smithing: 99, Fletching: 99, Firemaking: 99, Cooking: 99,
        Herblore: 99, Runecraft: 99, Mining: 49 },
    varps: { 0: 11, 29: 2, 31: 100, 43: 1, 65: 10, 80: 4, 101: 21, 147: 6, 160: 2, 178: 3, 197: 30, 226: 7 },
};

const keyTripPack = () => [{ id: 563, count: 2 }, { id: 556, count: 6 }, { id: 555, count: 1 }, { id: 554, count: 1 },
    ...Array.from({ length: 8 }, () => ({ id: 385, count: 1 }))];

const HAGGIS_AFTER_SMITH_20 = {
    position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 53, Smithing: 20, Cooking: 1 },
    equipment: [{ id: 1387, count: 1, slot: 3 }], inventory: [{ id: 564, count: 90 }, { id: 557, count: 810 }],
    bank: [{ id: 1641, count: 9 }, { id: 1643, count: 81 }],
};

export function buildSkillerAndWorkerCases(): BenchCase[] {
  return [
    skiller('fishing', 'cage', 'gather_fish_catherby', ['cage', '1500'], { output: /totalCaught=(\d+)/ }),
    skiller('smithing', 'smelt', 'smelt_bars_alkharid'),
    skiller('fishing', 'harpoon', 'gather_fish_catherby', ['harpoon', '1500'], { presetConfig: { position: { x: 2840, z: 3432, level: 0 }, skills: { Fishing: 70 }, inventory: [{ id: 311, count: 1 }] } }),
    skiller('cooking', 'food', 'cook_food_catherby', ['600', 'lobster']),
    skiller('woodcutting', 'yews', 'gather_yews', ['1000', '200', 'MAX_TRIPS=4']),
    skiller('woodcutting', 'fresh45', 'wc_fresh', [], { timeoutMs: 900_000 }),
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=99', 'PRAYER_TARGET=99', 'WC_SITE=draynor', 'WC_BANK_BONES=1', 'CAP=9000'], {
      key: 'extra:woodcut-bury-block5', timeoutMs: 900_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 59 }, inventory: [{ id: 1359, count: 1 }, { id: 946, count: 1 }], bank: [{ id: 536, count: 600 }] },
    }),
    // The same block with the steel axe (1353) that Bob's Axes sells, for a strict account before the rune axe:
    // woodcut.rs2 willow successchance steel 32-100 against rune 56-175, 0.571 of the rune rate at every level.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=99', 'PRAYER_TARGET=99', 'WC_SITE=draynor', 'WC_BANK_BONES=1', 'CAP=12000'], {
      key: 'extra:woodcut-steel-block5', timeoutMs: 1_800_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 59 }, inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }], bank: [{ id: 536, count: 600 }] },
    }),
    // Step 3b of the woodcutting worker: 20 buckets an earlier task left in the pack go to the Draynor bank before the
    // chop, so one trip carries a full pack of willows, not 5.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_BANK_LOGS=25', 'CAP=1500'], {
      key: 'extra:wc-bank-clutter', timeoutMs: 600_000, output: /^RESULT ok .*? ticks=(\d+)/m,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 30 },
        inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, ...Array.from({ length: 20 }, () => ({ id: 1925, count: 1 }))] },
      pass: s => ok(s) && /WC_PACK_BANKED \{"items":20,"left":0,/.test(s) && /LOG_BANK_RESULT banked=(?:2[5-9]|[3-9]\d) target=\d+ trips=1 /.test(s),
    }),
    // A full pack with the only axe in the bank (route run 47662914547 seed 9 after the knight thieving): the Step 0
    // bank visit banks the 27 buckets, then takes the axe.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_BANK_LOGS=25', 'CAP=1500'], {
      key: 'extra:wc-full-pack-axe-banked', timeoutMs: 600_000, output: /^RESULT ok .*? ticks=(\d+)/m,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 30 },
        inventory: [{ id: 946, count: 1 }, ...Array.from({ length: 27 }, () => ({ id: 1925, count: 1 }))], bank: [{ id: 1351, count: 1 }] },
      pass: s => ok(s) && /WC_PACK_BANKED \{"items":27,"left":0,/.test(s) && /WC_TOOLS_FROM_BANK \{"axe":"bronze"/.test(s) && /LOG_BANK_RESULT banked=(?:2[5-9]|[3-9]\d) target=\d+ trips=1 /.test(s),
    }),
    // A stage that resumes at Woodcutting 99 with willows of an earlier session in the bank banks only the rest: 60 there
    // and a target of 85 leave one pack of 25. The bronze axe comes from the bank, so the start visit reads the bank.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_BANK_LOGS=85', 'CAP=1500'], {
      key: 'extra:wc-bank-logs-resume', timeoutMs: 600_000, output: /^RESULT ok .*? ticks=(\d+)/m,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 30 },
        inventory: [{ id: 946, count: 1 }, { id: 1511, count: 1 }], bank: [{ id: 1351, count: 1 }, { id: 1519, count: 60 }] },
      pass: s => ok(s) && /WC_LOGS_IN_BANK \{"willows":60,"target":85\}/.test(s) && /LOG_BANK_RESULT banked=(?:8[5-9]|9\d) target=85 trips=1 /.test(s),
    }),
    // The strict Ironman row (wc-3t-draynor): from Lumbridge with the starter bronze axe and 250 coins, no bones. The
    // worker takes the knife spawn, buys the steel axe at Bob's and cuts willows at Draynor to 99.
    // Attack 60 and Hitpoints 30 stand for the Fight Arena reward the row needs for its coins: at Hitpoints 10 the Draynor
    // jail guard hit the walker to its floor (hosted run 47182497022, seeds 7 and 9).
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=99', 'WC_SITE=draynor', 'CAP=12000'], {
      key: 'extra:woodcut-steel-strict', timeoutMs: 1_800_000,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Attack: 60, Hitpoints: 30, Magic: 59 }, coins: 250, inventory: [{ id: 1351, count: 1 }] },
      pass: s => ok(s) && /woodcutting=99 /.test(s) && /axe=steel /.test(s),
    }),
    // The same row by axe tier, from the Draynor bank with the axe and a knife held (no Bob's trip): steel, and the
    // smithed mithril (Smithing 51, a mithril bar) and adamant (Smithing 71) axes a strict account can make once it
    // mines the ore (woodcut.rs2 willow successchance steel 32-100, mithril 40-125, adamant 48-150).
    ...([['steel', 1353], ['mithril', 1355], ['adamant', 1357]] as const).map(([tier, id]) =>
      skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=99', 'WC_SITE=draynor', 'CAP=12000'], {
        key: `extra:woodcut-${tier}-draynor`, timeoutMs: 1_800_000,
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id, count: 1 }, { id: 946, count: 1 }] },
        pass: s => ok(s) && /woodcutting=99 /.test(s) && new RegExp(`axe=${tier} `).test(s),
      })),
    // The per-roll rate by axe, bounded: Woodcutting 90 to 95 at the Draynor willows with the knife 3-tick method, steel
    // against the smithed adamant axe; the output is the ticks for the same XP.
    ...([['steel', 1353], ['adamant', 1357]] as const).map(([tier, id]) =>
      skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=95', 'WC_SITE=draynor', 'WC_TREE=willow', 'CAP=2400'], {
        key: `extra:woodcut-${tier}-willow-90-95`, timeoutMs: 600_000, output: / ticks=(\d+) /,
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 90, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id, count: 1 }, { id: 946, count: 1 }] },
        pass: s => ok(s) && /woodcutting=95 /.test(s) && new RegExp(`axe=${tier} `).test(s) && /died=false /.test(s),
      })),
    // Strict Fletching 99 candidates (ironman row fletch-willow): the same Draynor site and steel axe at Woodcutting 99.
    // longbow: willow logs cut into unstrung willow longbows (1,037.5 XP, Fletching 40) and dropped, Fletching 75 -> 85.
    // shafts: normal logs cut into 15 shafts, then shop feathers and iron arrowheads attached, Fletching 15 -> 65.
    ...([['longbow', 'willow', 75, 85, [{ id: 946, count: 1 }, { id: 1511, count: 1 }]], ['shafts', 'tree', 15, 65, [{ id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 314, count: 1500 }, { id: 40, count: 1500 }]]] as const)
      .map(([mode, tree, from, to, pack]) => skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', `WC_TREE=${tree}`, `WC_FLETCH=${mode}`, `FLETCH_TARGET=${to}`, 'CAP=4000'], {
        key: `extra:fletch-${mode}-draynor`, timeoutMs: 900_000, output: /fletchXp=(\d+)/,
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Fletching: from, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 1353, count: 1 }, ...pack] },
        pass: s => ok(s) && new RegExp(`FLETCH_RESULT mode=${mode} fletching=${to} `).test(s) && / died=false /.test(s),
      })),
    // The plan's fletch-10-unlock as the first row after the start: combat 3, so not the Draynor site (combat 15 for
    // the jail guard, route run 47664972343). The starter bronze axe, the knife spawn and the trees east of Lumbridge castle.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=lumbridge', 'WC_TREE=tree', 'WC_FLETCH=shafts', 'FLETCH_TARGET=10', 'CAP=4000'], {
      key: 'extra:fletch-10-lumbridge-fresh', timeoutMs: 600_000, output: /^RESULT ok .*? ticks=(\d+)/m,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, inventory: [{ id: 1351, count: 1 }] },
      pass: s => ok(s) && /FLETCH_RESULT mode=shafts fletching=(?:1\d|[2-9]\d) /.test(s) && / died=false /.test(s),
    }),
    // The ironman row fletch-40-unlock: Fletching 12 -> 40 for fletch-willow's gate, from HaggisIron's own kit (mithril
    // axe, knife, 105 feathers). Normal logs into 15 shafts, and the held feathers make headless arrows until they run
    // out. The trees east of Lumbridge castle: a normal tree falls after one log, and Draynor's few trees cost about 43
    // ticks a log in walks (2,748 ticks to 40 in a local run) against about 20 here (750 ticks to 35).
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=lumbridge', 'WC_TREE=tree', 'WC_BURY=0', 'WC_FLETCH=shafts', 'FLETCH_TARGET=40', 'CAP=4000'], {
      key: 'extra:fletch-40-unlock', timeoutMs: 600_000, output: /^RESULT ok .*? ticks=(\d+)/m,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Woodcutting: 99, Fletching: 12, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 65 }, inventory: [{ id: 1355, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 314, count: 105 }] },
      pass: s => ok(s) && /FLETCH_RESULT mode=shafts fletching=40 /.test(s) && / died=false /.test(s),
    }),
    // The same longbow loop with the bows banked at the Draynor bank (WC_FLETCH_BANK=1), for the flax bow strings
    // (ironman row fletch-willow).
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_FLETCH=longbow', 'WC_FLETCH_BANK=1', 'FLETCH_TARGET=85', 'CAP=4000'], {
      key: 'extra:fletch-longbow-draynor-banked', timeoutMs: 900_000, output: /fletchXp=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Fletching: 75, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
      pass: s => ok(s) && /FLETCH_RESULT mode=longbow fletching=85 .* bowsDropped=0 bowsBanked=[1-9]/.test(s) && / died=false /.test(s),
    }),
    // The same two strict Fletching loops with a rune axe (ironman row rune-axe): the banked willow longbows of
    // fletch-willow and the normal-log shafts of arrows-own.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_FLETCH=longbow', 'WC_FLETCH_BANK=1', 'FLETCH_TARGET=85', 'CAP=4000'], {
      key: 'extra:fletch-longbow-draynor-banked-rune', timeoutMs: 900_000, output: /fletchXp=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Fletching: 75, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 1359, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
      pass: s => ok(s) && /FLETCH_RESULT mode=longbow fletching=85 .* bowsDropped=0 bowsBanked=[1-9]/.test(s) && / died=false /.test(s),
    }),
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=tree', 'WC_FLETCH=shafts', 'FLETCH_TARGET=65', 'CAP=4000'], {
      key: 'extra:fletch-shafts-draynor-rune', timeoutMs: 900_000, output: /fletchXp=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Fletching: 15, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 1359, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 314, count: 1500 }, { id: 40, count: 1500 }] },
      pass: s => ok(s) && /FLETCH_RESULT mode=shafts fletching=65 /.test(s) && / died=false /.test(s),
    }),
    // The strict rune axe (no shop sells one; smithing.dbrow rune_axe Smithing 86, one rune bar): one runite ore in the
    // Heroes' Guild basement (varp 188 heroquest = 15, hero_complete), 8 coal (the coal profile mines the Mining Guild at
    // Mining 60 and up), the bar smelted at Al Kharid, the axe smithed at the Varrock west anvil.
    // The walker weighs the basement's blue dragon (2908,9905) against Hitpoints and Defence (danger/exposure.ts), so the
    // case runs at the levels a planner row can ask: all 99, melee 70, and `-route`: Mining 85 (runite's minimum) with
    // the melee levels the static route has after heroes-quest (Attack 99, Strength 99, Defence 98, Hitpoints 82).
    ...([
      ['', { Mining: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }],
      ['-melee70', { Mining: 99, Attack: 70, Strength: 70, Defence: 70, Hitpoints: 70 }],
      ['-route', { Mining: 85, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82 }],
    ] as const).map(([tag, skills]) =>
      skiller('mining', 'ore', 'fresh_lumbridge', ['3000', '1', 'MAX_TRIPS=1', 'ORE_PROFILE=heroes-runite'], {
        key: `extra:mine-runite-heroes-1${tag}`, timeoutMs: 900_000, output: / banked=(\d+)/,
        presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { ...skills }, inventory: [{ id: 1275, count: 1 }], varps: { 188: 15 } },
        pass: s => ok(s) && / banked=1 /.test(s),
      })),
    // `-85`: the coal at the Mining the rune-axe row gates on (runite's minimum).
    ...([['', 99], ['-85', 85]] as const).map(([tag, mining]) =>
      skiller('mining', 'ore', 'fresh_lumbridge', ['1500', '8', 'MAX_TRIPS=1', 'ORE_PROFILE=coal'], {
        key: `extra:mine-coal-8${tag}`, timeoutMs: 600_000, output: / banked=(\d+)/,
        presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Mining: mining, Attack: 60, Hitpoints: 60 }, inventory: [{ id: 1275, count: 1 }] },
        pass: s => ok(s) && / banked=8 /.test(s),
      })),
    // `-86`: the axe's minimum Smithing (smithing.dbrow rune_axe), so the row can gate at 86.
    ...([['', 99], ['-86', 86]] as const).flatMap(([tag, smithing]) => [
      { key: `extra:smelt-runite-1${tag}`, script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'smelt', '600', 'runite', 'MAX_MAKE=1', 'ORE_RESERVE=0'], pass: (s: string) => ok(s) && /"made":1,"banked":1/.test(s),
        presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Smithing: smithing }, bank: [{ id: 451, count: 1 }, { id: 453, count: 8 }] } },
      { key: `extra:smith-rune-axe${tag}`, script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=1359', 'MAX_MAKE=1', 'BAR_RESERVE=0'], pass: (s: string) => ok(s) && /"made":1,"banked":1/.test(s),
        presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: smithing }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2363, count: 1 }] } },
    ]),
    // The rune axe in one trip from the Falador west bank: 8 coal and 1 runite in the Heroes' Guild basement, the bar
    // at the Falador furnace, the axe at Doric's anvil, back to the bank. The rune-axe row's gate levels.
    { key: 'extra:rune-axe-make', script: 'scripts/measure/rune-axe-make.ts', preset: 'fresh_lumbridge', scriptArgs: [], timeoutMs: 900_000,
      output: /"ticks":(\d+)/, pass: (s: string) => ok(s) && /rune-axe \{"ticks":\d+,"axe":1,/.test(s),
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Mining: 85, Smithing: 86, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82 },
        inventory: [{ id: 1275, count: 1 }, { id: 2347, count: 1 }], varps: { 31: 100, 188: 15 } } },
    // The same axe without leaving Falador: the coal leg starts at the Falador west bank where the runite leg ends and
    // banks at the Falador east bank (coal-guild); the bar is smelted at the Falador furnace (furnace1 2781 at 2975,3368)
    // and the axe smithed at Doric's anvil (doric_anvil 2782 at 2950,3452, forceapproach=north; varp 31 doricquest = 100,
    // doric_complete), both from the Falador east bank.
    skiller('mining', 'ore', 'fresh_lumbridge', ['1500', '8', 'MAX_TRIPS=1', 'ORE_PROFILE=coal'], {
      key: 'extra:mine-coal-8-falador', timeoutMs: 600_000, output: / banked=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Mining: 85, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82 }, inventory: [{ id: 1275, count: 1 }] },
      pass: s => ok(s) && / banked=8 /.test(s),
    }),
    { key: 'extra:smelt-runite-1-falador', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', pass: (s: string) => ok(s) && /"made":1,"banked":1/.test(s),
      scriptArgs: ['smithing', 'smelt', '600', 'runite', 'MAX_MAKE=1', 'ORE_RESERVE=0',
        'SMELT_ROUTE_JSON={"bank":{"x":3013,"z":3355,"level":0},"stand":{"x":2974,"z":3368,"level":0},"furnace":{"id":2781,"x":2975,"z":3368,"level":0}}'],
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, skills: { Smithing: 86 }, bank: [{ id: 451, count: 1 }, { id: 453, count: 8 }] } },
    { key: 'extra:smith-rune-axe-doric', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', pass: (s: string) => ok(s) && /"made":1,"banked":1/.test(s),
      scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=1359', 'MAX_MAKE=1', 'BAR_RESERVE=0',
        'SMITH_SITE_JSON={"name":"doric","bank":{"x":3013,"z":3355},"anvil":{"id":2782,"x":2950,"z":3452},"stand":{"x":2950,"z":3453}}'],
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, skills: { Smithing: 86 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2363, count: 1 }], varps: { 31: 100 } } },
    // The spare willow logs of wc-3t-draynor, banked and cut later (ironman rows wc-3t-draynor and fletch-willow).
    // bank: 169 willow logs chopped at Woodcutting 99 with the steel axe and banked at the Draynor bank, not dropped;
    // LOG_BANK_RESULT gives each trip's ticks from the bank click to the next knife cycle.
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_BANK_LOGS=169', 'CAP=4000'], {
      key: 'extra:woodcut-willow-bank', timeoutMs: 900_000, output: /ticksPerLog=([\d.]+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
      pass: s => ok(s) && /LOG_BANK_RESULT banked=(?:169|1[7-9]\d) /.test(s) && / died=false /.test(s),
    }),
    // wc-burn: the willows of wc-3t-draynor burnt on the line beside the trees (WC_BURN_TARGET), Firemaking 30 to 74
    // (75 willows), and 25 more banked, against the matched control: 100 willows chopped and banked (ctl-bank), then
    // burnt from the bank to Firemaking 74 by the firemaking order (ctl-fm). Compare loop ticks with ctl-bank + ctl-fm.
    ...([['loop', ['WC_BURN_TARGET=74', 'WC_BANK_LOGS=25']], ['ctl-bank', ['WC_BANK_LOGS=100']]] as const).map(([tag, mode]) =>
      skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', ...mode, 'CAP=4000'], {
        key: `extra:wc-burn-${tag}`, timeoutMs: 600_000, output: /^RESULT ok .*? ticks=(\d+)/m,
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Firemaking: 30, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 590, count: 1 }] },
        pass: s => ok(s) && / died=false /.test(s) && (tag === 'loop' ? /LOG_BURN_RESULT burnt=\d+ firemaking=(?:7[4-9]|[89]\d) /.test(s) && /LOG_BANK_RESULT banked=(?:2[5-9]|[3-9]\d) /.test(s)
          : /LOG_BANK_RESULT banked=(?:\d{3}) /.test(s)),
      })),
    skiller('firemaking', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=74', 'LOG=willow', 'TOOL_BUDGET=0', 'CAP=1500'], {
      key: 'extra:wc-burn-ctl-fm', timeoutMs: 600_000, output: /"logsBurnt":(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Firemaking: 30 }, inventory: [{ id: 590, count: 1 }], bank: [{ id: 1519, count: 100 }] },
    }),
    // cut: the same 169 banked willow logs cut into unstrung willow longbows at the Draynor bank, Fletching 75.
    skiller('crafting', 'inventory', 'wc_fresh', ['cut-bow:unstrung_willow_longbow', 'MAX_MAKE=169', 'CAP=1500', 'MEMBERS=1'], {
      key: 'extra:fletch-longbow-banked', timeoutMs: 600_000, output: /"made":(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 75, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 946, count: 1 }], bank: [{ id: 1519, count: 169 }] },
      pass: s => ok(s) && /"made":169,/.test(s),
    }),
    // The strict Ironman's own magic shortbow for ranged-dragons (no shop sells one): one magic log at the Seers' grove
    // with the steel axe of wc-3t-draynor, cut at Fletching 80 (cut_logs.dbrow), strung with a bow string (bows.dbrow).
    // `-rune`: the same log with a rune axe (no route row gives the strict account one yet).
    ...([['', 1353], ['-mithril', 1355], ['-rune', 1359]] as const).map(([tag, axe]) =>
      skiller('woodcutting', 'yews', 'fresh_lumbridge', ['1500', '1', 'TREE=magic', 'WOOD_GROVE=native-processing', 'MAX_TRIPS=1'], {
        key: `extra:wc-magic-log-1${tag}`, timeoutMs: 600_000, output: /logs?=(\d+)/,
        presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 60 }, inventory: [{ id: axe, count: 1 }] },
      })),
    // The live step of ranged-dragons and the Ikov prep: the same log on the knife 3-tick, with the knife and one log banked.
    skiller('woodcutting', 'yews', 'fresh_lumbridge', ['1500', '1', 'TREE=magic', 'WOOD_GROVE=seers-magic', 'WC_BURY=0', 'MAX_TRIPS=1'], {
      key: 'extra:wc-magic-log-1-grove', timeoutMs: 600_000, output: /logs?=(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 60 }, inventory: [{ id: 1355, count: 1 }], bank: [{ id: 946, count: 1 }, { id: 1511, count: 5 }] },
    }),
    // The 12 logs of Desert Treasure with 1 log left in the pack by a short trip: 11 cuts, and all 12 go to the bank.
    skiller('woodcutting', 'yews', 'fresh_lumbridge', ['3000', '12', 'TREE=magic', 'WOOD_GROVE=seers-magic', 'WC_BURY=0', 'MAX_TRIPS=1'], {
      key: 'extra:wc-magic-logs-12-rest', timeoutMs: 600_000, output: /banked=(\d+)/,
      presetConfig: { position: { x: 2692, z: 3426, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 60 }, inventory: [{ id: 1359, count: 1 }, { id: 1513, count: 1 }], bank: [{ id: 946, count: 1 }, { id: 1511, count: 5 }] },
      pass: s => ok(s) && /RESULT ok .*\bbanked=12 held=0\b/.test(s),
    }),
    // The 12 logs from the Seers bank against the players of the live server at each grove, over the logged-out waits of the step, with
    // the adamant axe of live Haggisnt. `-stronghold`: the feed names 40 players at Seers, so the account goes to the Stronghold.
    ...([['', '18,2,4,1'], ['-stronghold', '40,2,4,1']] as const).map(([tag, crowd]): BenchCase => ({
      key: 'extra:wc-magic-logs-12-rivals' + tag, preset: 'fresh_lumbridge', timeoutMs: 900_000, engineEnv: { SIM_LIVE_CROWD: '1' }, offlineWait: true, solo: true,
      script: 'scripts/measure/cut-step.ts', scriptArgs: ['waits', `scripts/aio-skiller.ts woodcutting yews 3000 12 TREE=magic WOOD_GROVE=seers-magic WC_BURY=0 MAX_TRIPS=1 GROVE_CROWD=${crowd}`],
      output: /RESULT ok step-waits .*"ticks":(\d+)/, pass: (s: string) => /RESULT ok .*\bbanked=12 held=0\b/.test(s) && /^RESULT ok step-waits /m.test(s),
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Woodcutting: 99, Attack: 60, Hitpoints: 99, Magic: 99, Agility: 99 }, inventory: [{ id: 1357, count: 1 }],
        bank: [{ id: 946, count: 1 }, { id: 1511, count: 5 }, { id: 563, count: 20 }, { id: 556, count: 200 }, { id: 555, count: 50 }, { id: 557, count: 20 }, { id: 995, count: 9000 }] },
    })),
    skiller('crafting', 'inventory', 'wc_fresh', ['cut-bow:unstrung_magic_shortbow', 'MAX_MAKE=1', 'CAP=300', 'MEMBERS=1'], {
      key: 'extra:fletch-magic-shortbow-cut', timeoutMs: 300_000, output: /"made":(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Fletching: 80 }, inventory: [{ id: 946, count: 1 }], bank: [{ id: 1513, count: 1 }] },
      pass: s => ok(s) && /"made":1,/.test(s),
    }),
    skiller('crafting', 'inventory', 'wc_fresh', ['bow-string:magic_shortbow', 'MAX_MAKE=1', 'CAP=300', 'MEMBERS=1'], {
      key: 'extra:fletch-magic-shortbow-string', timeoutMs: 300_000, output: /"made":(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Fletching: 80 }, bank: [{ id: 72, count: 1 }, { id: 1777, count: 1 }] },
      pass: s => ok(s) && /"made":1,/.test(s),
    }),
    // 28 logs: the second one-tick refill withdraws the last log, which the server can cut before the client sees it.
    skiller('crafting', 'inventory', 'wc_fresh', ['cut-bow:unstrung_willow_longbow', 'MAX_MAKE=28', 'CAP=400', 'MEMBERS=1'], {
      key: 'extra:fletch-longbow-banked-last1', timeoutMs: 300_000, output: /"made":(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 75, Attack: 60, Hitpoints: 30, Magic: 59 }, inventory: [{ id: 946, count: 1 }], bank: [{ id: 1519, count: 28 }] },
      pass: s => ok(s) && /"made":28,"banked":28,/.test(s),
    }),
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=30', 'WC_SITE=draynor', 'CAP=3000'], {
      key: 'extra:woodcut-tools-banked',
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 59 }, inventory: [], bank: [{ id: 1359, count: 1 }, { id: 946, count: 1 }] },
      pass: s => ok(s) && /WC_TOOLS_FROM_BANK \{"axe":"rune","knife":true\}/.test(s) && /thiefTicks=0 /.test(s),
    }),
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=99', 'PRAYER_TARGET=99', 'WC_SITE=draynor', 'WC_GIVERS={bot:b}', 'CAP=9000'], {
      key: 'extra:woodcut-givers-block5', timeoutMs: 900_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 59 }, inventory: [{ id: 1359, count: 1 }, { id: 946, count: 1 }] },
      companions: [{ suffix: 'b', preset: 'wc_fresh', presetConfig: { position: { x: 3093, z: 3244, level: 0 }, skills: { Magic: 59 }, bank: [{ id: 536, count: 600 }] } }],
    }),
    skiller('thieving', 'stun-base', 'stun_base', ['600', 'MODE=base'], { presetConfig: { ...PRESETS.stun_base!, skills: { ...PRESETS.stun_base!.skills, Hitpoints: 99 } } }),
    skiller('thieving', 'stun-bury', 'stun_bury', ['600', 'MODE=bury'], { presetConfig: { ...PRESETS.stun_bury!, skills: { ...PRESETS.stun_bury!.skills, Hitpoints: 99 } } }),
    skiller('thieving', 'stun-enchant', 'stun_enchant', ['600', 'MODE=enchant'], { presetConfig: { ...PRESETS.stun_enchant!, skills: { ...PRESETS.stun_enchant!.skills, Hitpoints: 99 } } }),
    // The strict Ironman knight host at Thieving 55 (Fight Arena's reward): no guest, then headless arrows in each stun.
    // 20 lobsters: at Thieving 55, 5 ran out by tick 515-675 (hosted run 47200047694).
    ...(['base', 'fletch'] as const).map(mode => ({
      ...skiller('thieving', `stun-${mode}`, 'stun_base', ['1500', `MODE=${mode}`], { output: new RegExp(mode === 'fletch' ? 'fletchXp=(\\d+)' : 'thievXp=(\\d+)') }),
      key: mode === 'fletch' ? 'skiller:thieving:stun-fletch' : 'extra:stun-55-base',
      presetConfig: { ...PRESETS.stun_base!, skills: { Thieving: 55, Hitpoints: 40 },
        inventory: [...Array.from({ length: 20 }, () => ({ id: 379, count: 1 })), ...(mode === 'base' ? [] : [{ id: 314, count: 3000 }, { id: 52, count: 3000 }])] },
    })),
    skiller('fletching', 'arrows', 'fletch_arrows_bank', ['600', 'arrows', 'rune']),
    skiller('mining', 'ore', 'gather_ore_varrock', ['1500', '27', 'MAX_TRIPS=3'], { presetConfig: { position: { x: 3286, z: 3368, level: 0 }, skills: { Mining: 50, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1275, count: 1 }] } }),
    skiller('mining', 'ore', 'gather_ore_varrock', ['1500', '27', 'MAX_TRIPS=1'], {
      key: 'extra:ore-pick-banked',
      presetConfig: { position: { x: 3253, z: 3421, level: 0 }, skills: { Mining: 50, Attack: 40, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1265, count: 1 }], bank: [{ id: 1275, count: 1 }] },
      pass: s => ok(s) && /pick=1275 pickWorn=true/.test(s),
    }),
    skiller('crafting', 'bowstrings', 'spin_bowstrings_seers', ['1250', 'MAX_MAKE=56', 'RAW_RESERVE=50', 'MAX_TRIPS=4'], { presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Crafting: 13 }, inventory: [{ id: 1735, count: 1 }, { id: 315, count: 1 }, { id: 2309, count: 1 }], bank: [{ id: 1779, count: 106 }, { id: 1737, count: 40 }, { id: 1759, count: 25 }, { id: 995, count: 5 }] } }),
    skiller('crafting', 'legacy-jewelry', 'craft_jewelry_bank', ['300', 'cut', 'sapphire']),
    skiller('herblore', 'potions', 'brew_potions_bank', ['1000', 'auto', 'TARGET_LEVEL=78']),
    skiller('agility', 'order', 'agility_gnome_1', ['gnome', '20', 'AGI_POTION=0', 'AGI_MAX_LAPS=100', 'AGI_MAX_TICKS=2500', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=400'], { presetConfig: agilityFixturePreset(PRESETS.agility_gnome_1!) }),
    skiller('fishing', 'shark', 'fresh_lumbridge', ['25', '9000'], { timeoutMs: 900_000, presetConfig: { position: { x: 2618, z: 3332, level: 0 }, skills: { Attack: 70, Strength: 70, Defence: 70, Hitpoints: 75, Fishing: 99, Cooking: 99 }, inventory: [{ id: 995, count: 5408 }], bank: [{ id: 329, count: 312 }, { id: 333, count: 560 }, { id: 385, count: 5 }, { id: 436, count: 17 }], equipment: [{ id: 1275, count: 1, slot: 3 }], varps: { 4: -1, 9: -1, 13: -1, 16: -1, 28: -1, 64: -1, 181: -1, 209: -1, 300: 1000 } } }),
    skiller('cooking', 'stock', 'fresh_lumbridge', ['1500', 'COOK_ROUTE=near', 'RAW_RESERVE=50', 'MAX_COOK=60', 'MAX_TRIPS=1'], { presetConfig: { position: { x: 3099, z: 3256, level: 0 }, skills: { Cooking: 99 }, coins: 200, inventory: [{ id: 309, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 1511, count: 1 }, { id: 314, count: 100 }, { id: 2140, count: 1 }, { id: 2140, count: 1 }], bank: [{ id: 335, count: 80 }, { id: 331, count: 80 }, { id: 2140, count: 133 }] } }),
    skiller('cooking', 'wine', 'fresh_lumbridge', ['99', '80'], { pass: s => ok(s) || (/WINE_ORDER_RESULT/.test(s) && !/^RESULT fail/m.test(s)), presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 1995, count: 150 }], inventory: [{ id: 1996, count: 600 }] } }),
    skiller('cooking', 'batch', 'cook_food_catherby', ['cooking_generic_lobster', 'range', '10', '400']),
    skiller('woodcutting', 'edgeville', 'fresh_lumbridge', ['STALL_TICKS=0'], { presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Attack: 67, Strength: 25, Defence: 24, Hitpoints: 52, Woodcutting: 15 }, inventory: Array.from({ length: 8 }, () => ({ id: 385, count: 1 })), bank: [{ id: 1351, count: 1 }, { id: 1521, count: 5 }, { id: 995, count: 216372 }] } }),
    skiller('firemaking', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=15', 'LOG=normal', 'TOOL_BUDGET=0', 'CASH_RESERVE=0', 'CAP=2000', 'MAX_LOGS=2'], { presetConfig: FIREMAKING_ORDER_PRESET }),
    { key: 'skiller:firemaking:line', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['firemaking', 'line', '{bot:b}', '{bot:c}', 'TARGET_LEVEL=62', 'CAP=1500'], pass: ok, timeoutMs: 600_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, varps: { 173: 1 }, inventory: [{ id: 590, count: 1 }] },
      companions: [
        { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3092, z: 3243, level: 0 }, varps: { 173: 1 }, bank: [{ id: 1511, count: 2 }, { id: 1521, count: 30 }] } },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3093, z: 3244, level: 0 }, varps: { 173: 1 }, bank: [{ id: 1521, count: 30 }] } },
      ] },
    skiller('firemaking', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=20', 'PROGRESSIVE=stock', 'CLEAR_PACK=1', 'TOOL_BUDGET=0', 'CAP=1500'], {
      key: 'extra:firemaking-stock-low',
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, inventory: [590, 1351, 303, 1265, 1205, 1277, 1171, 841, 315, 2309].map(id => ({ id, count: 1 }))
        .concat([{ id: 882, count: 25 }, { id: 556, count: 25 }, { id: 558, count: 15 }, { id: 555, count: 6 }, { id: 557, count: 4 }, { id: 559, count: 2 }, { id: 995, count: 25 }]),
      bank: [{ id: 1511, count: 2 }, { id: 1521, count: 3 }] },
    }),
    // The ironman row fm-willows as a full loop: the willow logs wc-3t-draynor banks at Draynor, 4 loads of 27, withdrawn,
    // walked to a line and burned, with every bank trip in the ticks.
    skiller('firemaking', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=99', 'LOG=willow', 'BURN_ONLY=1', 'MAX_LOGS=108', 'TOOL_BUDGET=0', 'CAP=1500'], {
      key: 'extra:firemaking-willows-banked', timeoutMs: 600_000, output: /"logsBurnt":(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Firemaking: 43 }, inventory: [{ id: 590, count: 1 }], bank: [{ id: 1519, count: 108 }] },
    }),
    skiller('firemaking', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=76', 'PROGRESSIVE=stock', 'CLEAR_PACK=1', 'TOOL_BUDGET=0', 'CAP=1500'], {
      key: 'extra:firemaking-stock-high',
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Firemaking: 74 }, inventory: [{ id: 590, count: 1 }], bank: [{ id: 1521, count: 10 }, { id: 1513, count: 3 }] },
    }),
    skiller('crafting', 'glass', 'fresh_lumbridge', ['SUPPLY_MODE=1', 'MEMBERS=1', 'MAX_MAKE=1', 'MAX_SPEND=0', 'CASH_RESERVE=1000', 'CAP=4000'], { timeoutMs: 900_000, presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Crafting: 51, Hitpoints: 39 }, varps: { 160: 2 }, inventory: [{ id: 995, count: 17 }, { id: 590, count: 1 }, { id: 1775, count: 1 }], equipment: [{ id: 1205, count: 1, slot: 3 }], bank: [{ id: 995, count: 2000 }, { id: 314, count: 23 }, { id: 1775, count: 2 }] } }),
    skiller('crafting', 'inventory', 'bank_gems', ['cut-dragonstone', 'MAX_MAKE=180', 'CAP=1100', 'MEMBERS=1']),
    skiller('herblore', 'meats', 'fresh_lumbridge', ['CAP=4000'], { timeoutMs: 900_000, presetConfig: { position: { x: 3092, z: 3242, level: 0 }, skills: { Attack: 94, Strength: 83, Defence: 76, Hitpoints: 75 }, equipment: [{ id: 1289, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], inventory: [{ id: 954, count: 1 }, { id: 329, count: 2 }], bank: [{ id: 995, count: 1000 }, { id: 590, count: 1 }, { id: 1511, count: 13 }, { id: 2132, count: 265 }] } }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'CAP=4000'], { presetConfig: { position: { x: 3013, z: 3355, level: 0 }, varps: { 63: 6, 101: 1, 281: 1000 }, skills: { Attack: 47, Hitpoints: 33, Runecraft: 1 }, bank: [{ id: 1436, count: 30 }, { id: 556, count: 25 }, { id: 1438, count: 1 }, { id: 1448, count: 1 }], inventory: [{ id: 556, count: 5 }] } }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=air', 'ESSENCE_TARGET=28', 'CAP=4000'], {
      key: 'extra:air-supply-higher-altar',
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, varps: { 63: 6, 101: 1, 281: 1000 }, skills: { Runecraft: 99, Hitpoints: 99, Defence: 99 }, bank: [{ id: 1436, count: 31 }, { id: 1438, count: 1 }, { id: 1446, count: 1 }, { id: 995, count: 42 }] },
      pass: s => ok(s) && /"consumed":28/.test(s) && /"crafted":280/.test(s) && /"bankEssence":3/.test(s) && /"altar":"air"/.test(s) && !/RUNE_BANK_ALTAR .*"altar":"body"/.test(s) && /LOGOUT logged-out/.test(s),
    }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=water', 'ESSENCE_TARGET=10', 'CAP=4000'], {
      key: 'extra:water-supply',
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, varps: { 63: 6, 101: 1, 281: 1000 }, skills: { Runecraft: 5, Hitpoints: 99, Defence: 99 }, bank: [{ id: 1436, count: 11 }, { id: 1444, count: 1 }, { id: 995, count: 42 }] },
      pass: s => ok(s) && /"consumed":10/.test(s) && /"crafted":10/.test(s) && /"bankEssence":1/.test(s) && /"altar":"water"/.test(s) && /LOGOUT logged-out/.test(s),
    }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=body', 'ESSENCE_TARGET=3', 'CAP=4000'], {
      key: 'extra:rune-supply-body-odd',
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, varps: { 63: 6, 101: 1, 281: 1000 }, skills: { Runecraft: 99, Hitpoints: 99, Defence: 99 }, bank: [{ id: 1436, count: 4 }, { id: 1446, count: 1 }, { id: 995, count: 42 }] },
      pass: s => ok(s) && /"consumed":3/.test(s) && /"crafted":9/.test(s) && /"bankEssence":1/.test(s) && /"altar":"body"/.test(s) && /"xp":562/.test(s) && /"xpBalanced":true/.test(s) && /LOGOUT logged-out/.test(s),
    }),
    ...[
      { key: 'extra:rune-supply-fire-return', ring: 2560, essence: 52 },
      { key: 'extra:rune-supply-fire-last-charge', ring: 2566, essence: 26 },
    ].map(({ key, ring, essence }) => skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=fire', `ESSENCE_TARGET=${essence}`, 'CAP=2000'], {
      key,
      presetConfig: {
        position: { x: 3269, z: 3167, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 50, Hitpoints: 99, Defence: 99 },
        bank: [{ id: 1436, count: essence }, { id: 1442, count: 1 }, { id: ring, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        const actions = [...s.matchAll(/^RUNE_BANK_ACTION (.+)$/gm)].map(match => JSON.parse(match[1]!));
        const portalExits = actions.filter(a => a.action === 'exit-fire' && a.phase === 'start').length;
        const castleWarsLandings = actions.filter(a => a.action === 'dueling-tele-2' && a.phase === 'end'
          && Math.max(Math.abs(a.position.x - 2440), Math.abs(a.position.z - 3090)) <= 12 && a.position.level === 0).length;
        const observedReturn = ring === 2566 ? portalExits === 1 && castleWarsLandings === 0
          : portalExits === 0 && castleWarsLandings === 2;
        return r.ok === true && r.altar === 'fire' && r.consumed === essence && r.crafted === essence * 2
          && r.xp === essence * 175 && r.xpBalanced === true && r.bankEssence === 0
          && r.ledger.runes[554].after === essence * 2 && r.held.runes === 0 && observedReturn;
      },
    })),
    {
      key: 'extra:ironman-self-mined-fire',
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [
        'scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=0 MAX_TRIPS=2 -- mining essence 1200 26',
        'scripts/aio-skiller.ts RUNE_ALTAR=fire ESSENCE_TARGET=52 CAP=2000 -- runecraft bank-craft 99',
      ],
      presetConfig: {
        position: { x: 3253, z: 3420, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Attack: 40, Mining: 61, Runecraft: 50, Hitpoints: 99, Defence: 99 },
        equipment: [{ id: 1275, count: 1, slot: 3 }],
        bank: [{ id: 1442, count: 1 }, { id: 2560, count: 1 }],
      },
      pass: s => {
        const gather = s.match(/^ {2}\| RESULT ok essence (.+)$/m)?.[1];
        const craft = s.match(/^ {2}\| RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        const start = s.match(/^ {2}\| ESSENCE_START level=61 xp=(\d+)/m)?.[1];
        const deposit = s.match(/^ {2}\| ESSENCE_BANK trip=2 bankedDelta=26 totalBanked=52 miningXp=(\d+)/m)?.[1];
        if (!gather || !craft || !start || !deposit || !/^RESULT ok chain rounds=1 ok=2 failed=0\r?$/m.test(s)) return false;
        const mined = JSON.parse(gather);
        const runes = JSON.parse(craft);
        return mined.ok === true && mined.totalMined === 52 && mined.totalBanked === 52 && mined.held === 0
          && mined.trips === 2 && mined.died === false && Number(deposit) - Number(start) === 6500
          && runes.ok === true && runes.altar === 'fire' && runes.consumed === 52 && runes.crafted === 104
          && runes.ledger.essence0 === 52 && runes.bankEssence === 0 && runes.held.runes === 0
          && runes.ledger.runes[554].before === 0 && runes.ledger.runes[554].after === 104
          && runes.xp === 9100 && runes.xpBalanced === true && (s.match(/^ {2}\| LOGOUT logged-out\r?$/gm)?.length ?? 0) === 2;
      },
    },
    // The Runecraft 99 tail: the essence leg with full 28-essence trips, and the craft leg at each members altar from its
    // own bank (2 trips each), to compare ticks per essence against extra:ironman-self-mined-fire.
    // A sword is worn and the pickaxe, a knife and a log are banked, as DeadHaggis started its Runecraft row.
    skiller('mining', 'essence', 'fresh_lumbridge', ['1200', '28', 'ALLOW_SHOP_UPGRADE=0', 'MAX_TRIPS=4', 'ESSENCE_SITE=distentor'], {
      key: 'extra:essence-worn-sword', timeoutMs: 120_000,
      presetConfig: {
        position: { x: 2613, z: 3092, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Attack: 99, Mining: 99, Runecraft: 99, Magic: 99, Agility: 99, Hitpoints: 99, Defence: 99 },
        equipment: [{ id: 1287, count: 1, slot: 3 }],
        bank: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }],
      },
      pass: (s: string) => ok(s) && /"totalBanked":112\b/.test(s) && /"died":false/.test(s),
    }),
    ...([
      ['extra:essence-28-trip', 'aubury', { x: 3253, z: 3420 }],
      ['extra:essence-28-distentor', 'distentor', { x: 2613, z: 3092 }],
    ] as const).map(([key, site, bank]) => ({
      key,
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [`scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=0 MAX_TRIPS=2 ESSENCE_SITE=${site} -- mining essence 1200 28`],
      presetConfig: {
        position: { ...bank, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Attack: 40, Mining: 99, Runecraft: 99, Magic: 99, Agility: 99, Hitpoints: 99, Defence: 99 },
        equipment: [{ id: 1275, count: 1, slot: 3 }],
      },
      pass: (s: string) => {
        const gather = s.match(/^ {2}\| RESULT ok essence (.+)$/m)?.[1];
        if (!gather || !/^RESULT ok chain rounds=1 ok=1 failed=0\r?$/m.test(s)) return false;
        const mined = JSON.parse(gather);
        return mined.ok === true && mined.totalMined === 56 && mined.totalBanked === 56 && mined.trips === 2 && mined.died === false;
      },
    })),
    // One Distentor trip from essence_mine_teleports landing 2931,4842: the player mines the NE rock from its south
    // side, where 2927,4847 and 2928,4847 are blocked. Compare the ticks from the last essence (ESSENCE_ACTION mine
    // end) to the bank (open-bank start). Varp 64 is %exit_essence_mine_coord, packed ^essence_mine_to_disentor.
    {
      key: 'extra:essence-distentor-ne-south',
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=0 MAX_TRIPS=1 ESSENCE_SITE=distentor -- mining essence 1200 28'],
      presetConfig: {
        position: { x: 2931, z: 4842, level: 0 },
        varps: { 63: 6, 64: (2591 << 14) | 3086, 101: 1, 281: 1000 },
        skills: { Attack: 40, Mining: 99, Runecraft: 99, Magic: 99, Agility: 99, Hitpoints: 99, Defence: 99 },
        equipment: [{ id: 1275, count: 1, slot: 3 }],
      },
      pass: (s: string) => {
        const gather = s.match(/^ {2}\| RESULT ok essence (.+)$/m)?.[1];
        if (!gather || !/^RESULT ok chain rounds=1 ok=1 failed=0\r?$/m.test(s)) return false;
        const mined = JSON.parse(gather);
        return mined.ok === true && mined.totalMined === 28 && mined.totalBanked === 28 && mined.trips === 1 && mined.died === false;
      },
    },
    // The Priest in Peril supply (50 Rune essence, quest-priestperil.ts): ESSENCE_BANK_TARGET stops at the bank count and
    // cuts the last trip, from an empty bank (28 + 22) and from a part-filled bank (20). Compare extra:essence-28-trip.
    ...([
      ['extra:essence-bank-target-50-from-0', 0, 50, 2],
      ['extra:essence-bank-target-50-from-30', 30, 20, 1],
    ] as const).map(([key, start, mine, trips]) => ({
      key,
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=0 ESSENCE_BANK_TARGET=50 -- mining essence 1200 28'],
      presetConfig: {
        position: { x: 3253, z: 3420, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Attack: 40, Mining: 99, Runecraft: 99, Magic: 99, Agility: 99, Hitpoints: 99, Defence: 99 },
        equipment: [{ id: 1275, count: 1, slot: 3 }],
        ...(start > 0 ? { bank: [{ id: 1436, count: start }] } : {}),
      },
      pass: (s: string) => {
        const gather = s.match(/^ {2}\| RESULT ok essence (.+)$/m)?.[1];
        if (!gather || !/^RESULT ok chain rounds=1 ok=1 failed=0\r?$/m.test(s)) return false;
        const mined = JSON.parse(gather);
        return mined.ok === true && mined.totalMined === mine && mined.totalBanked === mine && mined.trips === trips
          && mined.bankEssence === 50 && mined.died === false;
      },
    })),
    // Strict ring of dueling legs: gold ore (2 rocks a site, rock_respawnrate 200, so the trip waits for respawns), gold
    // bars (the worker keeps 1 ore back), emerald rings at the Al Kharid furnace. Enchanting is
    // extra:same-enchant-emerald; cosmic runes are extra:essence-28-distentor plus extra:rc-cosmic-zanaris.
    ...([
      ['extra:ring-gold-ore-alkharid', 'alkharid', { x: 3269, z: 3167 }],
      ['extra:ring-gold-ore-rimmington', 'rimmington', { x: 2946, z: 3368 }],
    ] as const).map(([key, site, bank]) => skiller('mining', 'ore', 'fresh_lumbridge', ['3000', '11', 'MAX_TRIPS=1', 'NO_ORE_TICKS=400', 'ORE_PROFILE=gold', `ORE_SITE=${site}`], {
      key,
      presetConfig: { position: { ...bank, level: 0 }, skills: { Mining: 99, Attack: 99, Hitpoints: 99, Defence: 99, Agility: 99 }, equipment: [{ id: 1275, count: 1, slot: 3 }] },
      pass: (s: string) => ok(s) && / banked=11 /.test(s),
    })),
    skiller('smithing', 'smelt', 'fresh_lumbridge', ['2000', 'gold', 'MAX_MAKE=53', 'ORDER_MODE=exact'], {
      key: 'extra:ring-smelt-gold',
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Smithing: 99, Agility: 99 }, bank: [{ id: 444, count: 54 }] },
    }),
    skiller('crafting', 'jewellery-trip', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-ring-emerald.json'], {
      key: 'extra:ring-craft-emerald',
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 99, Agility: 99 }, bank: [{ id: 1592, count: 1 }, { id: 2357, count: 26 }, { id: 1605, count: 26 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-ring-emerald.json': { recipe: 'emerald_ring', target: 26, batch: 13, cap: 1500, returnTicks: 200, reserve: 0, members: false, stringAmulet: false, bank: { x: 3269, z: 3167, level: 0 }, furnace: { x: 3275, z: 3186, level: 0 } } },
      pass: s => ok(s) && /"made":26,"banked":26/.test(s),
    }),
    // Earth from Varrock east bank: the nearest ring-free altar to a bank (ruins 3306,3474).
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=earth', 'ESSENCE_TARGET=54', 'CAP=3000'], {
      key: 'extra:rc-earth-varrock',
      presetConfig: {
        position: { x: 3254, z: 3420, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        bank: [{ id: 1436, count: 54 }, { id: 1440, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'earth' && r.consumed === 54 && r.xp === 54 * 162.5 && r.xpBalanced === true && r.bankEssence === 0;
      },
    }),
    // Fire without a ring of dueling: the craft trip walks from Al Kharid bank (a strict emerald costs about 300 ticks of
    // Shilo gem mining, gem_rock_table.dbrow uncut_emerald 5/128).
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=fire', 'ESSENCE_TARGET=54', 'CAP=3000'], {
      key: 'extra:rc-fire-walk',
      presetConfig: {
        position: { x: 3269, z: 3167, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        bank: [{ id: 1436, count: 54 }, { id: 1442, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'fire' && r.consumed === 54 && r.xp === 54 * 175 && r.xpBalanced === true && r.bankEssence === 0
          && !/dueling-tele/.test(s);
      },
    }),
    // Law runes on Entrana: the monks' boat both ways from Draynor bank, or a Falador teleport home from the altar.
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=law', 'ESSENCE_TARGET=54', 'CAP=3000'], {
      key: 'extra:rc-law-boat',
      presetConfig: {
        position: { x: 3092, z: 3243, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        bank: [{ id: 1436, count: 54 }, { id: 1458, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'law' && r.consumed === 54 && r.xp === 54 * 237.5 && r.xpBalanced === true && r.bankEssence === 0
          && !/"action":"falador-teleport"/.test(s);
      },
    }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=law', 'ESSENCE_TARGET=50', 'CAP=3000'], {
      key: 'extra:rc-law-falador',
      presetConfig: {
        position: { x: 3013, z: 3355, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99 },
        bank: [{ id: 1436, count: 50 }, { id: 1458, count: 1 }, { id: 556, count: 6 }, { id: 555, count: 2 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'law' && r.consumed === 50 && r.xp === 50 * 237.5 && r.xpBalanced === true && r.bankEssence === 0
          && /"action":"falador-teleport"/.test(s);
      },
    }),
    skiller('runecraft', 'fire-yanille', 'fresh_lumbridge', ['35', 'CAP=8000'], {
      timeoutMs: 900_000,
      presetConfig: {
        position: { x: 2613, z: 3092, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 1, Magic: 66, Mining: 41, Attack: 40, Hitpoints: 60, Defence: 40, Agility: 50 },
        bank: [{ id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1442, count: 1 }, { id: 995, count: 100 }],
        // The strict route reaches Yanille wearing quest gear. The pickaxe joins this kit after mining.
        equipment: [
          { id: 1153, count: 1, slot: 0 }, { id: 1478, count: 1, slot: 2 }, { id: 1115, count: 1, slot: 4 },
          { id: 1191, count: 1, slot: 5 }, { id: 1067, count: 1, slot: 7 }, { id: 3105, count: 1, slot: 10 },
        ],
      },
      pass: s => {
        const receipt = s.match(/^STRICT_FIRE_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        const deposits = [...s.matchAll(/^DEPOSIT_RECEIPT (.+)$/gm)].map(m => JSON.parse(m[1]!));
        if (![1153, 1478, 1275, 1115, 1191, 1067, 3105].every(id => deposits.some(d =>
          d.itemId === id && d.packAfter === 0 && d.bankAfter === d.bankBefore + 1 && d.generationAfter > d.generationBefore))) return false;
        return r.ok === true && r.level >= 35 && r.mined >= 40 && r.consumed >= 40 && r.crafted >= 40 && !/dueling-tele/.test(s);
      },
    }),
    // A Fire-phase restart outside the Fire ruins with the essence already banked: the first bank is Al Kharid.
    skiller('runecraft', 'fire-yanille', 'fresh_lumbridge', ['71', 'CAP=4000'], {
      key: 'extra:rc-fire-yanille-restart',
      presetConfig: {
        position: { x: 3310, z: 3252, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 70, Magic: 66, Mining: 41, Hitpoints: 60, Defence: 40, Agility: 50 },
        bank: [{ id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1442, count: 1 }, { id: 1436, count: 300 }, { id: 995, count: 100 }],
      },
      pass: s => {
        const receipt = s.match(/^STRICT_FIRE_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.level >= 71 && r.mined === 0 && r.consumed >= 1;
      },
    }),
    // A Fire-phase restart at the Castle Wars chest with a full pack and a part-used ring: each bank visit deposits,
    // withdraws, closes the bank and rubs the ring in one tick (bank-craft.ts shouldBurstDuelingRub).
    skiller('runecraft', 'fire-yanille', 'fresh_lumbridge', ['60', 'CAP=4000', 'FINISH_AT_ALTAR=1'], {
      key: 'extra:rc-fire-ring-burst',
      presetConfig: {
        position: { x: 2443, z: 3083, level: 0 },
        varps: { 63: 6, 101: 91, 165: 30, 281: 1000 },
        skills: { Runecraft: 50, Magic: 99, Mining: 99, Smithing: 99, Crafting: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        inventory: [{ id: 1442, count: 1 }, { id: 2558, count: 1 }, ...Array.from({ length: 26 }, () => ({ id: 1436, count: 1 }))],
        bank: [{ id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1436, count: 600 }, { id: 2552, count: 3 }],
      },
      pass: s => {
        const receipt = s.match(/^STRICT_FIRE_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        const bursts = (s.match(/"action":"bank-turnaround","phase":"end"/g) ?? []).length;
        return r.ok === true && r.level >= 60 && r.mined === 0 && bursts >= 5 && !s.includes('RUNE_BANK_BURST_OPEN');
      },
    }),
    // Post-Air-Altar Falador East Bank state with MoreHaggis supplies (4 banked emeralds, 7 cosmics, 3 diamonds, 80gp):
    // proves direct 7-ring prep via Ardy Gem Stall (Diamond self-fund) -> Brimhaven 10-rock gold -> Al Kharid Gem Trader -> 28 CW Fire trips.
    skiller('runecraft', 'fire-yanille', 'fresh_lumbridge', ['80', 'CAP=4000'], {
      key: 'extra:rc-fire-dueling-brimhaven',
      presetConfig: {
        position: { x: 3011, z: 3355, level: 0 },
        varps: { 63: 6, 101: 91, 165: 30, 281: 1000 },
        skills: { Runecraft: 70, Magic: 99, Mining: 99, Smithing: 99, Crafting: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        bank: [
          { id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1442, count: 1 }, { id: 1436, count: 800 },
          { id: 1592, count: 1 }, { id: 1755, count: 1 }, { id: 1605, count: 1 }, { id: 1621, count: 3 },
          { id: 1601, count: 3 }, { id: 564, count: 7 }, { id: 556, count: 90 }, { id: 563, count: 46 },
          { id: 555, count: 30 }, { id: 557, count: 82 }, { id: 995, count: 80 },
        ],
      },
      pass: s => {
        const receipt = s.match(/^STRICT_FIRE_RESULT (.+)$/m)?.[1];
        const prepPlan = s.match(/^DUELING_PREP_PLAN (.+)$/m)?.[1];
        const prepDone = s.match(/^DUELING_PREP_DONE (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt || !prepPlan || !prepDone) return false;
        const r = JSON.parse(receipt);
        const pp = JSON.parse(prepPlan);
        const pd = JSON.parse(prepDone);
        const duelingTrips = (s.match(/dueling-tele-1","phase":"end"/g) ?? []).length;
        return r.ok === true && r.level >= 80 && r.mined === 0
          && pp.targetRings === 7 && pp.useArdyRoute === true && pp.sellDiamondAt === 'ardy'
          && pd.craftedRings === 7 && duelingTrips >= 27;
      },
    }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=body', 'ESSENCE_TARGET=54', 'CAP=3000'], {
      key: 'extra:rc-body-edgeville',
      presetConfig: {
        position: { x: 3094, z: 3491, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        bank: [{ id: 1436, count: 54 }, { id: 1446, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'body' && r.consumed === 54 && r.xp === 54 * 187.5 && r.xpBalanced === true && r.bankEssence === 0;
      },
    }),
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=cosmic', 'ESSENCE_TARGET=54', 'CAP=3000'], {
      key: 'extra:rc-cosmic-zanaris',
      presetConfig: {
        position: { x: 2384, z: 4458, level: 0 },
        varps: { 63: 6, 101: 1, 147: 6, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        equipment: [{ id: 772, count: 1, slot: 3 }],
        bank: [{ id: 1436, count: 54 }, { id: 1454, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'cosmic' && r.consumed === 54 && r.xp === 54 * 200 && r.xpBalanced === true && r.bankEssence === 0;
      },
    }),
    { key: 'extra:rc-nature-shilo', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['runecraft', 'nature', '.practice/sim/aio-bench/jobs/{bot}-nature-54.json'],
      presetConfig: { position: { x: 2852, z: 2955, level: 0 }, skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Prayer: 99, Agility: 99 }, varps: { 63: 6, 116: 15 }, bank: [{ id: 1436, count: 57 }, { id: 1462, count: 1 }, { id: 995, count: 42 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-nature-54.json': { target: 54, batch: 27, cap: 3000, returnTicks: 700, reserve: 3, members: true, xpRate: 25, protectMelee: true } },
      pass: s => ok(s) && /"completed":54/.test(s) && /"runecraftXp":12150/.test(s) && /"xpBalanced":true/.test(s) && /"preserved":true/.test(s) && /"atBank":true/.test(s) && s.includes('LOGOUT logged-out') },
    skiller('magic', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=32', 'MAX_CASTS=5', 'RUNE_BUDGET=1000', 'CASH_RESERVE=10000', 'CAP=1500'], { presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Magic: 31 }, inventory: [{ id: 333, count: 1 }, { id: 333, count: 1 }, { id: 333, count: 1 }, { id: 1351, count: 1 }], bank: [{ id: 556, count: 25 }, { id: 557, count: 4 }, { id: 563, count: 5 }, { id: 995, count: 14911 }, { id: 1511, count: 5 }] } }),
    skiller('magic', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=32', 'MAX_CASTS=5', 'RUNE_BUDGET=1000', 'CASH_RESERVE=10000', 'CAP=2500'], {
      key: 'extra:magic-order-from-falador-east', timeoutMs: 600_000,
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, skills: { Magic: 31 }, inventory: [{ id: 1351, count: 1 }], bank: [{ id: 556, count: 25 }, { id: 557, count: 4 }, { id: 563, count: 5 }, { id: 995, count: 14911 }, { id: 1511, count: 5 }] },
    }),
    skiller('magic', 'order', 'fresh_lumbridge', ['TARGET_LEVEL=32', 'MAX_CASTS=5', 'RUNE_BUDGET=1000', 'CASH_RESERVE=10000', 'CAP=4000'], {
      key: 'extra:magic-order-from-ardougne', timeoutMs: 600_000,
      presetConfig: { position: { x: 2618, z: 3332, level: 0 }, skills: { Magic: 31 }, inventory: [{ id: 1351, count: 1 }, { id: 995, count: 200 }], bank: [{ id: 556, count: 25 }, { id: 557, count: 4 }, { id: 563, count: 5 }, { id: 995, count: 14911 }, { id: 1511, count: 5 }] },
    }),
    skiller('prayer', 'bury', 'fresh_lumbridge', ['46', 'CAP=1000', 'MAX_BURY=175', 'BONE_RESERVE=6'], { presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Prayer: 42 }, bank: [{ id: 526, count: 200 }] } }),
    // A Prayer 99 bury step that starts in the Edgeville dungeon hill giant room (3106,9836), where the Ironman account
    // logged back in after a disconnect: the run walks out to the nearest known bank.
    skiller('prayer', 'bury', 'fresh_lumbridge', ['46', 'BONE_ID=532', 'BURY_HELD=1', 'MAX_BURY=40', 'CAP=1500'], { key: 'extra:prayer-bury-from-edgeville-dungeon', timeoutMs: 600_000, presetConfig: { position: { x: 3106, z: 9836, level: 0 }, skills: { Prayer: 42, Hitpoints: 99, Defence: 99 }, bank: [{ id: 532, count: 40 }] } }),
    // The same step from upstairs beside the Camelot Castle chapel altar (2749,3497,1): the walk takes the stairs down.
    skiller('prayer', 'bury', 'fresh_lumbridge', ['46', 'BONE_ID=532', 'BURY_HELD=1', 'MAX_BURY=40', 'CAP=1500'], { key: 'extra:prayer-bury-from-camelot-upstairs', timeoutMs: 600_000, presetConfig: { position: { x: 2749, z: 3497, level: 1 }, skills: { Prayer: 42, Hitpoints: 99 }, bank: [{ id: 532, count: 40 }] } }),
    skiller('thieving', 'knights-stable', 'fresh_lumbridge', ['TICKS=600', 'BANK_AT=50000'], { output: /coinsGained=(\d+)/, presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Thieving: 99, Hitpoints: 10 }, inventory: [{ id: 1265, count: 1 }, { id: 590, count: 1 }, { id: 995, count: 37 }], equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], bank: [{ id: 995, count: 1000 }, { id: 440, count: 5 }, { id: 333, count: 10 }, { id: 329, count: 4 }, { id: 385, count: 3 }] } }),
    // The 3 balls of wool of Prince Ali Rescue from the Draynor bank: the ground shears west of Fred's farm, the sheep and the wheel.
    { key: 'extra:strict-wool-ground-shears', script: 'scripts/route/strict-wool.ts', preset: 'fresh_lumbridge', scriptArgs: ['3'], timeoutMs: 600_000,
      output: /RESULT ok strict-wool \{"ok":true,"ticks":(\d+)/, pass: s => ok(s) && /^RESULT ok strict-wool .*"spun":3,.*"shears":"ground"/m.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Agility: 99, Crafting: 99 }, inventory: [] } },
    // Dragon Slayer's 15 cakes stolen from the tucked tile east of the east baker's stall (stealAtBakerTuck).
    { key: 'extra:stall-cakes-tuck-15', script: 'scripts/route/stall-cakes.ts', preset: 'fresh_lumbridge', scriptArgs: ['15'], timeoutMs: 600_000,
      output: /"ticks":(\d+)/, pass: s => ok(s) && /^RESULT ok stall-cakes .*"cakes":(1[5-9]|[2-9]\d)/m.test(s),
      presetConfig: { position: { x: 2662, z: 3305, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 } } },
    // The 19 cakes of the late quests with 10 slots taken, as after Creature of Fenkenstrain: the pack goes to the bank first.
    { key: 'extra:stall-cakes-full-pack', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', scriptArgs: ['scripts/route/stall-cakes.ts 19 BANK_PACK=1'], timeoutMs: 600_000,
      output: /RESULT ok stall-cakes .*"ticks":(\d+)/, pass: s => ok(s) && /RESULT ok stall-cakes .*"cakes":(19|[2-9]\d)/.test(s),
      presetConfig: { position: { x: 2662, z: 3305, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 },
        inventory: [1231, 952, 1733, 1794, 2355, 590, 946, 233, 1755, 1265].map(id => ({ id, count: 1 })) } },
    // The Tai Bwo Wannai Agility potion step from live HaggisIron's logout state (plan-66): inside the Ardougne chaos druid
    // tower with 2 Toadflax and 1 Vial of water, 4 empty vials in the bank. It leaves the tower, fills a banked empty vial
    // at an East Ardougne sink and brews, with no druid fight.
    { key: 'extra:tbwt-agility-potion-resume', script: 'scripts/route/tbwt-agility-potion.ts', preset: 'fresh_lumbridge', scriptArgs: [], timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      pass: s => ok(s) && /^RESULT ok tbwt-agility-potion .*"potion4":1/m.test(s) && /\[TBWT_POT\] vial fill empty=1 vials=2\/2/.test(s) && !/ardy druid tower/.test(s),
      presetConfig: { position: { x: 2563, z: 3357, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Herblore: 87, Agility: 99, Thieving: 99 },
        varps: { 80: 4 },
        equipment: [{ id: 1151, count: 1, slot: 0 }, { id: 1359, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [{ id: 995, count: 340 }, ...Array.from({ length: 4 }, () => ({ id: 385, count: 1 })), { id: 2998, count: 1 }, { id: 2998, count: 1 },
          { id: 227, count: 1 }, { id: 205, count: 1 }, { id: 203, count: 1 }, { id: 213, count: 1 }],
        bank: [{ id: 995, count: 26396 }, { id: 229, count: 4 }, { id: 385, count: 3 }] } },
    // The potion step from the Ardougne bank with the legs and the water there: six tickets of the Brimhaven arena, then the
    // brew. The line "arena tickets=6 ticks=" times the tickets alone.
    { key: 'extra:tbwt-agility-potion-tickets', solo: true, script: 'scripts/route/tbwt-agility-potion.ts', preset: 'fresh_lumbridge', scriptArgs: [], timeoutMs: 600_000,
      output: /arena tickets=6 ticks=(\d+)/, pass: s => ok(s) && /^RESULT ok tbwt-agility-potion .*"potion4":1/m.test(s),
      presetConfig: { position: { x: 2655, z: 3283, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Herblore: 87, Agility: 99, Thieving: 99 },
        varps: { 80: 4 },
        inventory: [{ id: 995, count: 600 }],
        bank: [{ id: 995, count: 9000 }, { id: 227, count: 2 }, { id: 2152, count: 2 }] } },
    // Live HaggisIron plan-66 retry 3: a dropped session left it in the agility arena (2785,9579,3) after the tbwt sweep
    // gave Tamayu the potion; the retry found no route out and would have brewed another potion.
    { key: 'extra:tbwt-agility-potion-arena', script: 'scripts/route/tbwt-agility-potion.ts', preset: 'fresh_lumbridge', scriptArgs: [], timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      pass: s => ok(s) && /^RESULT ok tbwt-agility-potion .*"alreadyGiven":true.*"leftArena":true/m.test(s) && /\[TBWT_POT\] journal potionGiven=true leftArena=true/.test(s),
      presetConfig: { position: { x: 2785, z: 9579, level: 3 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Herblore: 87, Agility: 99, Thieving: 99 },
        varps: { 80: 4, 320: 3, 323: 4 },
        equipment: [{ id: 1151, count: 1, slot: 0 }, { id: 1359, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [{ id: 995, count: 370 }, { id: 227, count: 1 }, { id: 227, count: 1 }],
        bank: [{ id: 995, count: 26326 }, { id: 3036, count: 1 }, { id: 229, count: 1 }] } },
    skiller('thieving', 'stalls', 'fresh_lumbridge', ['stealing_bakery_stall', '1', '300'], { presetConfig: { position: { x: 2657, z: 3311, level: 0 }, skills: { Thieving: 5 } } }),
    skiller('thieving', 'blood-chest', 'fresh_lumbridge', ['2500', 'MAX_LOOTS=2', 'CAP=2500'], { timeoutMs: 900_000, presetConfig: { position: { x: 2584, z: 3337, level: 0 }, skills: { Thieving: 99, Attack: 72, Hitpoints: 56, Agility: 60 }, inventory: [{ id: 1895, count: 1 }, { id: 1895, count: 1 }, { id: 1895, count: 1 }, { id: 995, count: 40 }], bank: [{ id: 995, count: 1000 }, { id: 314, count: 7 }] } }),
    skiller('foraging', 'wool', 'fresh_lumbridge', ['CAP=2200', 'MAX_TRIPS=3'], { presetConfig: { position: { x: 3207, z: 3218, level: 2 }, inventory: [{ id: 1735, count: 1 }] } }),
    skiller('fishing', 'fishcook', 'fresh_lumbridge', ['MAX_CATCHES=2', 'TICKS=1500'], { presetConfig: { position: { x: 3239, z: 3251, level: 0 }, skills: { Fishing: 99, Cooking: 99, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30, Fletching: 18 }, inventory: [{ id: 309, count: 1 }, { id: 314, count: 300 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 1511, count: 1 }] } }),
    skiller('fishing', 'village', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-village.json'], {
      presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Fishing: 20, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, bank: [{ id: 309, count: 1 }, { id: 314, count: 5 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-village.json': { method: 'fly', mode: 'DROP_RAW', target: 1, batch: 1, reserve: 0, cap: 1200, returnTicks: 300, xpRate: 25 } },
    }),
    skiller('fishing', 'staged', 'fresh_lumbridge', ['fly', '1', '300'], { presetConfig: { position: { x: 3239, z: 3251, level: 0 }, skills: { Fishing: 20, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 309, count: 1 }, { id: 314, count: 5 }] } }),
    skiller('fishing', 'fly30', 'fresh_lumbridge', ['CAP=1000'], { presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Fishing: 29, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 309, count: 1 }, { id: 314, count: 10 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 1511, count: 1 }, { id: 1511, count: 1 }] } }),
    skiller('cooking', 'mixed-wine', 'fresh_lumbridge', ['MAX_MAKE=1', 'CAP=300'], { presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Cooking: 99 }, bank: [{ id: 1987, count: 1 }, { id: 1937, count: 1 }] } }),
    skiller('fletching', 'shafts', 'fresh_lumbridge', ['600', 'MAX_MAKE=1', 'LOG_RESERVE=0'], { presetConfig: { position: { x: 3092, z: 3243, level: 0 }, inventory: [{ id: 946, count: 1 }], bank: [{ id: 1511, count: 1 }] } }),
    skiller('fletching', 'worker', 'fresh_lumbridge', ['--wood-job', '.practice/sim/aio-bench/jobs/{bot}-wood.json'], {
      timeoutMs: 900_000, presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 10, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1351, count: 1 }], bank: [{ id: 946, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-wood.json': { tree: 'normal', product: 'shortbow', string: false, finish: 'bank', maximum: 1, minimumHP: 10, cap: 2000, reserve: 0 } },
    }),
    skiller('mining', 'essence', 'fresh_lumbridge', ['CAP=150', 'BANK_AT=28'], { presetConfig: { position: { x: 3253, z: 3420, level: 0 }, varps: { 63: 6 }, inventory: [{ id: 1265, count: 1 }] } }),
    skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '1', '300'], { presetConfig: { position: { x: 3286, z: 3368, level: 0 }, skills: { Mining: 41, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1275, count: 1 }] } }),
    skiller('mining', 'drop', 'fresh_lumbridge', ['iron_rock_table', '2', '400', '1275'], { presetConfig: { position: { x: 3286, z: 3368, level: 0 }, skills: { Mining: 41, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1275, count: 1 }] } }),
    skiller('mining', 'progressive', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-mine.json'], {
      presetConfig: { position: { x: 3286, z: 3368, level: 0 }, skills: { Mining: 29, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1265, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-mine.json': { maximum: 1, batch: 1, cap: 600, returnTicks: 100, travelTicks: 100, members: false, mode: 'drop', keep: [1265], routes: [{ profile: 'iron_rock_table', bank: { x: 3253, z: 3420, level: 0 }, site: { x: 3286, z: 3368, level: 0 }, tool: 1265 }] } },
    }),
    ...(['drop', 'plain', 'knife', 'knife9'] as const).map((mode): BenchCase => {
      const env = mode === 'drop' ? [] : ['MINING_ROTATE=1', 'MINING_DROP=1', `MINING_SITE=ardougne-zoo-iron${mode === 'knife9' ? '-9' : ''}`, ...(mode !== 'plain' ? ['MINING_KNIFE=1'] : []), ...(mode === 'knife9' ? ['MINING_PICK=nearest'] : [])];
      const args = mode === 'drop' ? ['iron_rock_table', '75', '1500', '1275,946,1511'] : ['iron_rock_table', '75', '1500', ...env];
      return {
        ...skiller('mining', mode === 'drop' ? 'drop' : 'at-site', 'fresh_lumbridge', args, {
          output: /"made":(\d+)/,
          presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 64, Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 }, inventory: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
        }),
        key: `extra:mining-zoo-${mode}`,
      };
    }),
    { ...skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '1041', '4500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=ardougne-zoo-iron', 'MINING_KNIFE=1'], {
      output: /"made":(\d+)/,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 64, Hitpoints: 10, Prayer: 99, Magic: 59 }, inventory: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    }), key: 'extra:mining-zoo-knife-99', timeoutMs: 600_000 },
    { ...skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '75', '1500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=wilderness-hobgoblin-iron', 'MINING_KNIFE=1'], {
      output: /"made":(\d+)/,
      presetConfig: { position: { x: 3100, z: 3767, level: 0 }, skills: { Mining: 64, Hitpoints: 10, Prayer: 99, Magic: 59 }, inventory: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    }), key: 'extra:mining-hobgoblin-knife' },
    { ...skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '66', '1500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=ardougne-zoo-iron', 'MINING_KNIFE=1'], {
      output: /"made":(\d+)/,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 49, Hitpoints: 10, Prayer: 99, Magic: 59 }, inventory: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    }), key: 'extra:mining-zoo-knife-49' },
    // The same runs on the 9-rock zoo site (mining-rotation.ts ardougne-zoo-iron-9): the six zoo rocks and the three west.
    { ...skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '1041', '4500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=ardougne-zoo-iron-9', 'MINING_KNIFE=1'], {
      output: /"made":(\d+)/,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 64, Hitpoints: 10, Prayer: 99, Magic: 59 }, inventory: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    }), key: 'extra:mining-zoo9-knife-99', timeoutMs: 600_000 },
    { ...skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '66', '1500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=ardougne-zoo-iron-9', 'MINING_KNIFE=1'], {
      output: /"made":(\d+)/,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 49, Hitpoints: 10, Prayer: 99, Magic: 59 }, inventory: [{ id: 1275, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    }), key: 'extra:mining-zoo9-knife-49' },
    // Shilo gem rocks: 7 rocks, rock_respawnrate 200 (mine.dbrow gem_rock), so 3 rounds of the site.
    ...([['extra:mining-shilo-gem-99', 99], ['extra:mining-shilo-gem-70', 70]] as const).map(([key, mining]) => ({
      ...skiller('mining', 'at-site', 'fresh_lumbridge', ['gem_rock', '21', '2500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=shilo-gem'], {
        output: /"made":(\d+)/,
        presetConfig: { position: { x: 2823, z: 3004, level: 0 }, varps: { 116: 15 }, skills: { Mining: mining, Hitpoints: 99, Defence: 99, Agility: 99 }, inventory: [{ id: 1275, count: 1 }] },
      }),
      key,
    })),
    // Legends' Quest at the golden bowl (journal stage 8) at the Shilo bank with every gem but the ruby and no coins for one:
    // the gem rocks give it (LEGENDS_GEM_PAIRS, one gem in 26), and each empty site is a logged-out wait.
    { key: 'extra:legends-shilo-ruby', script: 'scripts/aio-quester.ts', preset: 'quest_legends',
      scriptArgs: ['legends', 'solo', 'LEG_SOLO=1', 'LEG_TO=B', 'IRONMAN_ELIGIBLE=1'], timeoutMs: 900_000, offlineWait: true, output: /\bplayed=(\d+)/,
      pass: (s: string) => ok(s) && /LEGENDS_GEM_SHOP .*"buy":\[\]/.test(s) && !/LEGENDS_GEM_RACE/.test(s) && /^MILESTONE book /m.test(s) && !/relog [^\n]*error/i.test(s),
      presetConfig: { ...PRESETS.quest_legends!, position: { level: 0, x: 2852, z: 2955 },
        skills: { ...LEGENDS_PLANNER_LEVELS, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Smithing: 99, Thieving: 99, Mining: 99 },
        equipment: [{ id: 1731, count: 1, slot: 2 }, { id: 1231, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        inventory: [1265, LEGENDS_ITEMS.axe, 715, 975, 1755, 946, 1511, 1601, 1607, 1611, 716, 1609, 1613, 1605].map(id => ({ id, count: 1 })),
        bank: [[995, 300], [563, 2], [556, 15], [555, 37], [557, 56], [558, 6], [554, 500], [566, 1], [2357, 2], [776, 1], [2347, 1], [1523, 1],
          [1329, 1], [567, 1], [564, 4], [139, 44], [954, 1], [227, 1], [333, 17], [329, 100], [257, 4], [231, 10]].map(([id, count]) => ({ id: id!, count: count! })),
        varps: { ...PRESETS.quest_legends!.varps, 139: 8, 140: 0b111 | 0b110000 } } },
    // The strict rune pickaxe: from Varrock east bank with the bronze starter, Nurmof's pickaxeshop (rune_pickaxe stock 1,
    // base 32,000), back to the bank, then one 28-essence trip (extra:essence-28-trip prices that trip).
    {
      key: 'extra:rune-pickaxe-nurmof',
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=1 MAX_TRIPS=1 -- mining essence 3000 28'],
      presetConfig: {
        position: { x: 3253, z: 3420, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Attack: 40, Mining: 91, Hitpoints: 99, Defence: 99, Agility: 99 },
        inventory: [{ id: 1265, count: 1 }],
        bank: [{ id: 995, count: 60000 }],
      },
      pass: (s: string) => {
        const gather = s.match(/^ {2}\| RESULT ok essence (.+)$/m)?.[1];
        if (!gather || !/^ {2}\| ESSENCE_SHOP_PICKAXE .*"bought":true/m.test(s) || !/^ {2}\| ESSENCE_PICK \{"id":1275/m.test(s)) return false;
        const mined = JSON.parse(gather);
        return mined.ok === true && mined.totalBanked === 28 && mined.trips === 1 && mined.died === false;
      },
    },
    // The plan row rune-pickaxe from the end of herb-druids (Yanille bank) with the planner's coins banked: 984-995
    // ticks (hosted run 48838424072). A 35,000-coin knight farm before it made the row 2,670-3,005 ticks.
    {
      key: 'extra:rune-pickaxe-row-bank',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=1 MAX_TRIPS=1 -- mining essence 3000 28'],
      timeoutMs: 900_000,
      presetConfig: {
        position: { x: 2612, z: 3092, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Attack: 99, Strength: 99, Mining: 91, Thieving: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        inventory: [{ id: 1265, count: 1 }],
        bank: [{ id: 995, count: 61000 }],
      },
      pass: (s: string) => /^ {2}\| ESSENCE_SHOP_PICKAXE .*"bought":true/m.test(s) && /^ {2}\| RESULT ok essence /m.test(s),
    },
    // The plan row qp-frem-ikov-misc through the live path, from NotHaggis's bank at the end of its Smithing rows, with
    // the quest runes of the Lundail step (plan-stages.ts HORROR_TRIP_RUNES) and without them. The four quests are open.
    ...([['', []], ['-lundail', [[555, 118], [556, 200], [557, 126], [562, 50]]]] as const).map(([tag, runes]) => ({
      key: `extra:row-frem-ikov-misc${tag}`, engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-frem-ikov-misc'], timeoutMs: 1_200_000,
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s),
      presetConfig: {
        position: { x: 3092, z: 3243, level: 0 }, varps: { ...completeQuestVarps(['viking', 'misc_quest', 'ikov', 'legendsquest']), 77: 2, 28: -1 }, // the bar crawl done, no ice arrow chest yet
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 62, Prayer: 81, Magic: 74, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 67, Agility: 82, Thieving: 99 },
        equipment: [{ id: 1265, count: 1, slot: 3 }],
        bank: [...[[995, 20000], [303, 1], [1601, 4], [2357, 4], [558, 15], [299, 40], [2349, 6], [946, 2], [1511, 2], [1735, 1], [1931, 4], [1059, 3], [233, 1], [1061, 3], [1734, 2],
          [1353, 1], [1355, 1], [554, 7], [555, 9], [556, 2], [557, 1], [563, 21], [2309, 9], [331, 46], [333, 318], [329, 176], [35, 1], [1540, 1], [1733, 1], [1939, 2], [1755, 1], [1942, 1], [314, 77],
          [590, 1], [1925, 10], [1785, 1], [1775, 1], [1329, 1], [772, 1], [2351, 119], [440, 27], [453, 8], [2347, 1], [40, 750], [1777, 2], [841, 1], [2568, 1], [1205, 1], [1203, 1], [1277, 1], [806, 6], [1171, 1], [526, 21], [343, 3], [1351, 1], [677, 1], [882, 9], [1623, 1], [1617, 1]], ...runes]
          .reduce((all, [id, count]) => { const has = all.find(i => i.id === id); if (has) has.count += count!; else all.push({ id: id!, count: count! }); return all; }, [] as { id: number; count: number }[]),
      },
    })),
    // The shop step of row rune-pickaxe from the knight farm of live HaggisBTW: one Falador Teleport and trout in the pack,
    // so the first bank stop is at Falador, and it takes the runes for the way back out of the mine.
    { key: 'extra:rune-pickaxe-from-knights', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['shop-buy', 'nurmof', '3000', 'ITEMS=^Rune.pickaxe$', 'STOCK_TARGET=1', 'STOP_AT_TARGET=1', 'MAX_ITEMS=1', 'MAX_SPEND=32000', 'FLOAT=32000', 'COIN_RESERVE=0', 'BANK_PACK=1'],
      presetConfig: { position: { x: 2644, z: 3312, level: 0 }, skills: { Magic: 99, Agility: 99, Hitpoints: 99, Defence: 99, Attack: 99 },
        inventory: [{ id: 995, count: 32_000 }, { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 2 }, { id: 333, count: 14 }],
        bank: [{ id: 563, count: 26 }, { id: 556, count: 90 }, { id: 555, count: 44 }] },
      pass: s => ok(s) && /boughtTotal=1 bankedTotal=1 /.test(s), output: /ticks=(\d+) boughtTotal/, timeoutMs: 600_000 },
    // The plan row rune-pickaxe through the live path (plan-row-live.ts: funding bank read, then the aio-market
    // shop-buy nurmof step) from the druid site banks that end herb-druids, with IronKilt's bank before the row: 54,146
    // coins and the runes of 24 Falador Teleports (1 law, 3 air, 1 water). The stage receipt needs 145 quest points
    // and the 18 skills at 99. questPointVarps gives 143: Horror from the Deep (2) is the varbit horrorquest, bits 0-10 of
    // varp 351 deephorror (quest_horror.varbit), so the case sets it to 10. From Yanille the walk takes the
    // runes at the bank and casts Falador Teleport, then goes down the Ice Mountain trapdoor (planner cost 255). From
    // Edgeville it walks to the trapdoor (cost 231): the teleport route costs 245 before its bank stop. The pickaxe ends
    // in the Falador east bank, one Ardougne Teleport from the guards of body-talisman, as is the
    // Falador west bank.
    // The pass checks the law runes held after the row: 22 from Yanille (a Falador Teleport each way), 23 from Edgeville.
    ...([['extra:rune-pickaxe-row-edgeville', { x: 3094, z: 3491 }, 23], ['extra:rune-pickaxe-row-yanille', { x: 2612, z: 3092 }, 22]] as const).map(([key, at, laws]) => ({
      key,
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/ironman-live-run/run-module.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'rune-pickaxe'],
      timeoutMs: 900_000,
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^PLAN_ROW_STEP .*shop-buy nurmof.*"result":"RESULT ok/m.test(s)
        && new RegExp(`^PLAN_ROW_PROVISIONED .*"held":\\{[^}]*"563":${laws}[,}][^}]*"1275":1`, 'm').test(s),
      presetConfig: {
        position: { ...at, level: 0 },
        varps: { ...questPointVarps(145), 351: 10 },
        skills: Object.fromEntries(['Attack', 'Thieving', 'Mining', 'Strength', 'Hitpoints', 'Defence', 'Woodcutting', 'Firemaking', 'Fishing', 'Cooking',
          'Crafting', 'Smithing', 'Fletching', 'Ranged', 'Magic', 'Agility', 'Prayer', 'Herblore'].map(skill => [skill, 99])),
        equipment: [{ id: 1287, count: 1, slot: 3 }],
        bank: [{ id: 995, count: 54146 }, { id: 563, count: 24 }, { id: 556, count: 390 }, { id: 555, count: 22 }, { id: 1265, count: 1 }],
      },
    })),
    // MoreHaggis's rows 67, 70 and 73-76 (ironman-seeds.json) as the route comes to them, through the live row runner.
    // The state follows extra:rune-pickaxe-row-yanille (row 69): the 18 skills at 99 but Herblore before herb-druids
    // (row 68, 34 from herb-34-unlock), Magic 99 from magic-alch-lundail (row 48), 145 quest points after row 67.
    ...(() => {
      const maxed = (except: Record<string, number> = {}) => ({
        ...Object.fromEntries(['Attack', 'Thieving', 'Mining', 'Strength', 'Hitpoints', 'Defence', 'Woodcutting', 'Firemaking', 'Fishing', 'Cooking',
          'Crafting', 'Smithing', 'Fletching', 'Ranged', 'Magic', 'Agility', 'Prayer', 'Herblore'].map(skill => [skill, 99])), ...except,
      });
      const row = (key: string, rowId: string, pass: (s: string) => boolean, presetConfig: Record<string, unknown>) => ({
        key, engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
        scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', rowId], timeoutMs: 900_000, pass, presetConfig,
      });
      const done = (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s);
      const yanille = { position: { x: 2612, z: 3092, level: 0 }, varps: { ...questPointVarps(145), 351: 10 }, skills: maxed(),
        equipment: [{ id: 1287, count: 1, slot: 3 }], bank: [{ id: 995, count: 20000 }, { id: 1275, count: 1 }, { id: 563, count: 23 }] };
      // The rows curse-kit, water-talisman and magic-66-curse supply or train Magic, which is 99 by
      // then: each step skips (plan-stages.ts CURSE_SUPPLY_DONE, trains Magic 66), the receipt asks for none of the row's
      // items (itemsUnlessLevel), and the row costs no tick of play. A row decides from the account's status row, which
      // a fresh bench account lacks, so a bank-all at the Yanille bank writes it first, as the route's last row did live.
      // An idle row plays offline and prints no RESULT line (chain.ts then reports "no result"): the pass reads the row's
      // own lines and its receipt.
      const skipped = (s: string) => /^\s*\|?\s*PLAN_ROW_OFFLINE /m.test(s) && /^\s*\|?\s*PLAN_ROW_DONE .*"ran":0,/m.test(s)
        && /"evaluation":\{"pass":true/.test(s);
      const skipRow = (id: string) => ({
        key: `extra:${id}-row`, engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
        scriptArgs: ['scripts/aio-logistics.ts bank-all 2613 3092 0', `scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --row ${id}`],
        pass: skipped, presetConfig: yanille,
      });
      return [
        // Row 67: Fishing Contest after qp-early-late, whose last quest (Black Knights' Fortress) ends by Falador. The
        // quest varp (11, fishingcompo) stays at 0.
        row('extra:fishing-contest-row', 'fishing-contest', s => done(s) && /^PLAN_ROW_STEP .*sweep fishingcompo.*"result":"RESULT ok/m.test(s), {
          position: { x: 2946, z: 3368, level: 0 }, varps: { ...questPointVarps(147), 351: 10, 11: 0 }, skills: maxed({ Herblore: 34 }),
          equipment: [{ id: 1287, count: 1, slot: 3 }], bank: [{ id: 995, count: 60000 }, { id: 563, count: 24 }, { id: 556, count: 390 }, { id: 555, count: 22 }, { id: 1265, count: 1 }],
        }),
        // The market guards until a Body talisman, from the Falador east bank where rune-pickaxe ends.
        row('extra:body-talisman-row', 'body-talisman', s => done(s) && /^PLAN_ROW_STEP .*ardougne_guard.*"result":"RESULT ok/m.test(s), {
          position: { x: 3013, z: 3355, level: 0 }, varps: { ...questPointVarps(145), 351: 10 }, skills: maxed(),
          equipment: [{ id: 1287, count: 1, slot: 3 }],
          bank: [{ id: 995, count: 22146 }, { id: 1275, count: 1 }, { id: 563, count: 23 }, { id: 556, count: 387 }, { id: 555, count: 21 }, { id: 333, count: 289 }, { id: 329, count: 182 }],
        }),
        ...(['curse-kit', 'water-talisman', 'magic-66-curse'] as const).map(skipRow),
        // A death took one talisman of a Curse row (plan-row-live.ts lostTalismanSteps): the row kills for it and goes on.
        ...([['water', 1444, 1446], ['body', 1446, 1444]] as const).map(([rune, lost, kept]) => row(`extra:row-curse-lost-${rune}-talisman`, 'magic-66-curse',
          s => /^PLAN_ROW_DONE /m.test(s) && new RegExp(`next acquisition: ${rune} talisman${lost} required`).test(s) && /^PLAN_ROW_GOODS_AGAIN .*"retry":1,/m.test(s), {
            position: { x: 3013, z: 3355, level: 0 }, varps: { ...questPointVarps(152), 351: 10 }, skills: maxed({ Magic: 65, Runecraft: 99 }),
            equipment: [{ id: 1385, count: 1, slot: 3 }],
            bank: [{ id: 995, count: 20000 }, { id: 1275, count: 1 }, { id: 1287, count: 1 }, { id: kept, count: 1 }, { id: 1436, count: 200 }, { id: 333, count: 100 }],
          })),
      ];
    })(),
    { ...skiller('mining', 'at-site', 'fresh_lumbridge', ['iron_rock_table', '66', '1500', 'MINING_ROTATE=1', 'MINING_DROP=1', 'MINING_SITE=ardougne-zoo-iron', 'MINING_KNIFE=1'], {
      output: /"made":(\d+)/,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 49, Hitpoints: 10, Prayer: 99, Magic: 59 }, inventory: [{ id: 1271, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    }), key: 'extra:mining-zoo-knife-49-addy' },
    skiller('mining', 'loot', 'fresh_lumbridge', ['LOOT_MODE=list', 'LOOT_IDS=1511', 'RADIUS=2', 'MAX_UNITS=1', 'CAP=200', 'IDLE_TICKS=150'], { presetConfig: { position: { x: 3089, z: 3266, level: 0 }, skills: { Attack: 20, Strength: 20, Defence: 20, Hitpoints: 30 } } }),
    skiller('smithing', 'anvil', 'fresh_lumbridge', ['600', 'PRODUCT_ID=1205', 'MAX_MAKE=1', 'BAR_RESERVE=0'], { presetConfig: { position: { x: 3185, z: 3436, level: 0 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2349, count: 1 }] } }),
    skiller('smithing', 'cannonballs', 'fresh_lumbridge', ['1', '600', 'CANNON_XP_RATE=25'], { presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Smithing: 35 }, bank: [{ id: 2353, count: 1 }, { id: 4, count: 1 }] } }),
    skiller('crafting', 'jewellery', 'fresh_lumbridge', ['gold_ring', '1', '200'], { presetConfig: { position: { x: 3274, z: 3186, level: 0 }, skills: { Crafting: 5 }, inventory: [{ id: 2357, count: 1 }, { id: 1592, count: 1 }] } }),
    skiller('crafting', 'jewellery-trip', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-jewel.json'], {
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 10 }, bank: [{ id: 2357, count: 1 }, { id: 1592, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-jewel.json': { recipe: 'gold_ring', target: 1, batch: 1, cap: 800, returnTicks: 100, reserve: 0, members: false, stringAmulet: false, bank: { x: 3269, z: 3167, level: 0 }, furnace: { x: 3275, z: 3186, level: 0 } } },
    }),
    skiller('crafting', 'tanning', 'fresh_lumbridge', ['soft', '1', '80'], { presetConfig: { position: { x: 3276, z: 3193, level: 0 }, inventory: [{ id: 1739, count: 1 }, { id: 995, count: 5 }] } }),
    skiller('crafting', 'black-dhide-sets', 'fresh_lumbridge', [], { pass: s => ok(s) && /sets=1 banked=1 bodies=1 chaps=1 vambraces=1 tanned=6 .*hidesLeft=1 /.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 84 }, inventory: [{ id: 385, count: 2 }], bank: [{ id: 1747, count: 7 }, { id: 995, count: 400 }] } }),
    skiller('crafting', 'soften-clay', 'fresh_lumbridge', ['CAP=500', 'MAX_MAKE=1', 'RAW_RESERVE=0'], { presetConfig: { position: { x: 3185, z: 3436, level: 0 }, inventory: [{ id: 1925, count: 1 }], bank: [{ id: 434, count: 1 }] } }),
    skiller('crafting', 'progressive', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-prog.json'], {
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 1511, count: 1 }, { id: 946, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-prog.json': { mode: 'fletch', targetLevel: 99, maximum: 1, batch: 1, reserve: 0, cap: 600, members: false, bank: { x: 3092, z: 3243, level: 0 } } },
    }),
    skiller('runecraft', 'supply', 'fresh_lumbridge', ['20', 'CAP=1500'], { presetConfig: { position: { x: 2843, z: 4832, level: 0 }, skills: { Runecraft: 20, Mining: 20, Hitpoints: 16, Attack: 12, Defence: 11, Strength: 11 }, varps: { 63: 6, 101: 1, 281: 1000 }, inventory: [{ id: 1438, count: 1 }, { id: 556, count: 26 }, { id: 315, count: 1 }, { id: 1436, count: 1 }], equipment: [{ id: 1265, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], bank: [{ id: 556, count: 25 }, { id: 995, count: 25 }, { id: 1277, count: 1 }, { id: 2140, count: 8 }, { id: 2309, count: 1 }, { id: 1351, count: 1 }, { id: 590, count: 1 }] } }),
    skiller('magic', 'items', 'fresh_lumbridge', ['enchant:sapphire_ring', '-', '3', '200'], { presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 7 }, inventory: [{ id: 564, count: 3 }, { id: 555, count: 3 }, { id: 1637, count: 1 }, { id: 1637, count: 1 }, { id: 1637, count: 1 }] } }),
    { key: 'extra:magic-enchant-banked', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['magic', 'items', 'enchant:sapphire_ring', '-', '30', '1200'],
      pass: s => ok(s) && /"casts":30,/.test(s) && /"stages":2,/.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 7 }, inventory: [], bank: [{ id: 1637, count: 30 }, { id: 564, count: 30 }, { id: 555, count: 30 }] } },
    { key: 'extra:magic-alch-high', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', pass: ok, scriptArgs: ['magic', 'items', 'high-alch', 'bronze_dagger', '12', '300'], presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 55 }, inventory: [...Array.from({ length: 12 }, () => ({ id: 1205, count: 1 })), { id: 561, count: 12 }, { id: 554, count: 60 }] } },
    { key: 'extra:magic-alch-low', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', pass: ok, scriptArgs: ['magic', 'items', 'low-alch', 'bronze_dagger', '12', '300'], presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 21 }, inventory: [...Array.from({ length: 12 }, () => ({ id: 1205, count: 1 })), { id: 561, count: 12 }, { id: 554, count: 36 }] } },
    { key: 'extra:magic-superheat-iron', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', pass: ok, scriptArgs: ['magic', 'items', 'superheat:iron', '-', '12', '300'], presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 43, Smithing: 15 }, inventory: [...Array.from({ length: 12 }, () => ({ id: 440, count: 1 })), { id: 561, count: 12 }, { id: 554, count: 48 }] } },
    skiller('magic', 'npc', 'fresh_lumbridge', ['wind_strike', '41', '1', '200'], { presetConfig: { position: { x: 3229, z: 3298, level: 0 }, skills: { Magic: 50, Defence: 99, Hitpoints: 20 }, equipment: [{ id: 1381, count: 1, slot: 3 }], inventory: [{ id: 558, count: 10 }, { id: 556, count: 10 }] } }),
    skiller('magic', 'teleport', 'floor_tele25', ['varrock', '2', '100']),
    skiller('magic', 'trip', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-magic-trip.json'], {
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Magic: 25 }, bank: [{ id: 554, count: 5 }, { id: 556, count: 15 }, { id: 563, count: 5 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-magic-trip.json': { family: 'magic-teleport', recipe: 'varrock', target: 1, batch: 1, cap: 600, returnTicks: 200, members: false, bank: { x: 3185, z: 3436, level: 0 } } },
    }),
    skiller('magic', 'orbs', 'fresh_lumbridge', ['earth', '1', '1500'], { timeoutMs: 900_000, presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Magic: 60, Hitpoints: 99, Prayer: 99, Defence: 99 }, bank: [{ id: 567, count: 1 }, { id: 564, count: 3 }, { id: 557, count: 30 }, { id: 385, count: 6 }, { id: 2434, count: 1 }, { id: 2448, count: 1 }, { id: 554, count: 1 }, { id: 556, count: 3 }, { id: 563, count: 1 }] } }),
    skiller('magic', 'orbs-at-site', 'fresh_lumbridge', ['water', '1', '80'], { presetConfig: { position: { x: 2844, z: 3424, level: 0 }, skills: { Magic: 56 }, inventory: [{ id: 567, count: 1 }, { id: 564, count: 3 }, { id: 555, count: 30 }] } }),
    skiller('magic', 'bones', 'fresh_lumbridge', ['MAX_MAKE=3', 'CAP=300'], { presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 15 }, inventory: [{ id: 557, count: 2 }, { id: 555, count: 2 }, { id: 561, count: 1 }], bank: [{ id: 526, count: 3 }] } }),
    skiller('magic', 'earth-production', 'fresh_lumbridge', ['craft', '1400', 'STOCK_TARGET=1', 'COIN_RESERVE=0'], { presetConfig: { position: { x: 3253, z: 3420, level: 0 }, skills: { Runecraft: 20, Hitpoints: 30 }, varps: { 63: 6, 101: 1 }, bank: [{ id: 1440, count: 1 }, { id: 1436, count: 1 }] } }),
    skiller('prayer', 'flick', 'fresh_lumbridge', ['10', '1', '1500'], { presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Attack: 20, Strength: 1, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 99 }, equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], inventory: [{ id: 333, count: 1 }, { id: 333, count: 1 }] } }),
    skiller('thieving', 'bootstrap55', 'fresh_lumbridge', ['TARGET=41', 'CAP=1000'], { presetConfig: { position: { x: 2654, z: 3304, level: 0 }, skills: { Thieving: 40, Hitpoints: 50 } } }),
    skiller('thieving', 'pickpocket', 'fresh_lumbridge', ['.practice/sim/aio-bench/jobs/{bot}-pickpocket.json'], {
      presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 }, bank: [{ id: 379, count: 10 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-pickpocket.json': { profile: 'man', food: 379, foodPerSuccess: 2, attemptsPerSuccess: 4, hpFloor: 10, eatAt: 20, xpRate: 25, target: 2, batch: 2, cap: 1500, returnTicks: 300, members: true, reserve: 0, bank: { x: 3094, z: 3491, level: 0 }, site: { x: 3099, z: 3510, level: 0 } } },
    }),
    skiller('thieving', 'pickpocket-at-site', 'fresh_lumbridge', ['man', '1', '3', '300', 'MEMBERS=1'], { presetConfig: { position: { x: 3099, z: 3510, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 } } }),
    skiller('thieving', 'nature-chest', 'fresh_lumbridge', ['CHEST_X=2671', 'CHEST_Z=3301', 'CHEST_LEVEL=1', 'MAX_LOOTS=1', 'CAP=200'], { presetConfig: { position: { x: 2672, z: 3301, level: 1 }, skills: { Thieving: 50 } } }),
    skiller('foraging', 'feathers', 'fresh_lumbridge', ['TARGET=5', 'TICKS=600'], { presetConfig: { position: { x: 3228, z: 3297, level: 0 }, skills: { Attack: 30, Strength: 30, Hitpoints: 20 } } }),
    // Feathers for the strict Ironman's own arrows (other farms empty the feather shops): the Lumbridge pen (9 chicken
    // spawns, respawnrate 50, chicken.rs2 15 feathers at 1/4 and 5 at 1/4) with the account's melee levels at ranged-dragons.
    { ...skiller('foraging', 'feathers', 'fresh_lumbridge', ['TARGET=300', 'TICKS=3000'], { output: /gained=(\d+)/,
      presetConfig: { position: { x: 3228, z: 3297, level: 0 }, skills: { Attack: 70, Strength: 70, Defence: 70, Hitpoints: 70 } } }), key: 'extra:feathers-strict-300', timeoutMs: 900_000 },
    skiller('foraging', 'spawn', 'fresh_lumbridge', ['1059', '1', 'TICKS=600'], { presetConfig: { position: { x: 3094, z: 3491, level: 0 } } }),
    // The Waterfall row's Witch's House cheese step (plan-stages.ts WITCH_CHEESE_STEP) from Doric's tile at 10 HP, where the
    // Doric row ends: the cheese spawn in Draynor and the bank 18 tiles from it.
    // Live HaggisAgain plan-28-mine-zoo-iron: no knife, at the Ardougne south bank with its levels and runes.
    ...([['knife-from-ardougne', 'scripts/aio-skiller.ts', ['foraging', 'spawn', '946', '1', 'TICKS=800']], ['knife-from-ardougne-ensure', 'scripts/route/ensure-knife.ts', []]] as const).map(([key, script, args]) => ({
        key: `extra:${key}`, script, preset: 'fresh_lumbridge' as const, scriptArgs: [...args], timeoutMs: 600_000, output: /ticks[=":]+(\d+)/,
        engineEnv: { NODE_MEMBERS: 'true' },
        presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 91, Hitpoints: 99, Magic: 65, Agility: 84 },
            varps: { 147: 6 }, inventory: [{ id: 1265, count: 1 }],
            bank: [{ id: 563, count: 39 }, { id: 556, count: 123 }, { id: 557, count: 3 }, { id: 554, count: 22 }, { id: 555, count: 6 }, { id: 995, count: 8212 }] },
        pass: (s: string) => /RESULT ok/.test(s),
    })),
    { ...skiller('foraging', 'spawn', 'fresh_lumbridge', ['1985', '1', 'TICKS=800'], { presetConfig: { position: { x: 2952, z: 3451, level: 0 } } }), key: 'extra:witch-cheese-from-doric' },
    // family-crest picks the snape grass of Plague City and Legends prep from the Falador West bank it starts at.
    // qp-free-early's garlic step (plan-stages.ts GARLIC_STEP) from the Draynor Manor door, where Ernest the Chicken
    // ends: Morgan's cupboard upstairs (a loc source), then the Draynor bank. The combat levels are about the account's at
    // that row: at 10 Hitpoints the route harm check refuses the walk past the Draynor Manor tree.
    { ...skiller('foraging', 'spawn', 'fresh_lumbridge', ['1550', '1', 'TICKS=400'], { presetConfig: { position: { x: 3109, z: 3353, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 40, Hitpoints: 60 } } }), key: 'extra:garlic-from-draynor-manor' },
    { ...skiller('foraging', 'spawn', 'fresh_lumbridge', ['231', '3', 'TICKS=800'], { presetConfig: { position: { x: 2945, z: 3368, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 90, Hitpoints: 99, Ranged: 99, Prayer: 70, Magic: 81 } } }), key: 'extra:snape-grass-from-falador' },
    // The stacked errand steps (scripts/ironman-live-run/errand-stack.ts errandStep) that HaggisIron's plan rows 33, 34
    // and 36 host, each from the host step's start tile with the account's combat levels. The case ticks are the errand
    // cost: walk to the source, take the item, bank it.
    ...ERRAND_PROOFS.map(([key, id, count, x, z]) => ({ ...skiller('foraging', 'spawn', 'fresh_lumbridge', [String(id), String(count), 'TICKS=400'],
        { presetConfig: { position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 65 } } }), key: `extra:errand-${key}` })),
    // Goblin Diplomacy's three goblin mail by kills in Goblin Village (gather/sources.ts KILL_SOURCES[288], 10 of 128
    // village goblin kills), with HaggisIron's levels and its Excalibur and anti-dragon shield at plan-33. The
    // QUEST_SWEEP_KILLS line gives ticks per kill, so drop luck does not hide the kill rate.
    { ...skiller('foraging', 'spawn', 'fresh_lumbridge', ['288', '3', 'TICKS=3000'],
        { presetConfig: { position: { x: 2956, z: 3490, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 65 },
            equipment: [{ id: 35, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }] } }),
      key: 'extra:goblin-mail-3-village', timeoutMs: 900_000 },
    // HaggisIron plan-33's doogle leaves errand from where the step before it ended (Sheep Herder, 2617,3299), not from
    // the host's place. `far-held` has no NEAR: the nearest spawn is the Feldip one at 2562,2973, and the bank walk ends
    // past TICKS with the item held. `far-near` is the errand step as errand-stack.ts errandStep writes it. A pass banks
    // the item with no logged-out wait.
    ...([['far-held', []], ['far-near', ['NEAR=3152,3401,0']]] as const).map(([tag, more]) => ({
        ...skiller('foraging', 'spawn', 'fresh_lumbridge', ['1573', '1', 'TICKS=400', ...more],
            { presetConfig: { position: { x: 2617, z: 3299, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 65 } } }),
        key: `extra:errand-doogle-leaves-${tag}`, pass: (s: string) => ok(s) && !/wait_offline=/.test(s),
    })),
    // The waterfall row's tomato errand: Aggie's table in Draynor, behind the door at 3088,3258. A detour to another
    // tomato spawn (Feldip Hills) fails the case.
    { ...skiller('foraging', 'spawn', 'fresh_lumbridge', ['1982', '1', 'TICKS=400', 'NEAR=3087,3261,0'],
        { presetConfig: { position: { x: 3222, z: 3222, level: 0 } } }),
      key: 'extra:errand-tomato-near',
      pass: (s: string) => ok(s) && !/^QUEST_SWEEP_SPAWN /m.test(s) && !/QUEST_SWEEP_GATHER_WALK \{"item":1982,"how":"spawn","to":\{"x":2/.test(s) },
    skiller('foraging', 'care', 'quest_misc_weed', ['miscellania', '1', '200']),
    skiller('foraging', 'miscellania-coffer', 'fresh_lumbridge', ['1000', '200'], { presetConfig: { position: { x: 2500, z: 3857, level: 1 }, coins: 5000, varps: { 359: 100, 361: 1367343104, 362: -1073741824, 188: 15, 347: 10 } } }),
    skiller('foraging', 'qol', 'fresh_lumbridge', ['prayer', '0', '10', '40'], { presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Prayer: 43 } } }),
    skiller('runecraft', 'air', 'rc_air_inside'),
    carrierCase('air', 1, 44, 7),
    carrierCase('body', 44, 56, 7),
    carrierCase('body', 80, 82, 8),
    carrierCase('body', 44, 99, 16, [{ id: 1436, count: 12 * 27 }]),
    carrierCase('fire', 14, 40, 2, [{ id: 1436, count: 27 }]),
    skiller('thieving', 'knights', 'goldfarm_knights', ['TICKS=1500'], { output: /coinsGained=(\d+)/ }),
    // The strict Ironman knight host (thieve-knights) at Thieving 55, with and without a stun guest: feathers and arrow
    // shafts in the pack make headless arrows inside each 8-tick stun (runStunMultiplexAction, arrows.rs2 has no delay).
    ...(['base', 'weave-headless'] as const).map(mode => ({
      ...skiller('thieving', 'knights', 'goldfarm_knights', ['TICKS=1500'], { output: /coinsGained=(\d+)/ }),
      key: `extra:knights-55-${mode}`,
      presetConfig: { ...PRESETS.goldfarm_knights!, skills: { Thieving: 55, Hitpoints: 40 },
        inventory: [...Array.from({ length: 10 }, () => ({ id: 379, count: 1 })), ...(mode === 'base' ? [] : [{ id: 314, count: 2000 }, { id: 52, count: 2000 }])] },
    })),
    // Haggis after Fight Arena. The level-57 preset starts at 53,593 XP, 782 below the quest reward.
    // Iron is unnoted at the bank, so every refill, bank visit and walk is on the clock.
    ...(['off', 'auto', 'heat-off', 'heat-auto'] as const).map((mode): BenchCase => {
      const heat = mode.startsWith('heat-');
      return {
        ...skiller('thieving', 'knights', 'fresh_lumbridge', ['TARGET_LEVEL=99', 'TICKS=6000',
          `STUN_RELOG=${mode.endsWith('off') ? '0' : 'auto'}`, ...(heat ? ['STUN_SUPERHEAT_IRON=49'] : [])]),
        key: `extra:haggis-knights-${mode}`, timeoutMs: 600_000,
        presetConfig: { position: { x: 2654, z: 3283, level: 0 },
          skills: { Thieving: 57, Hitpoints: 99, Attack: 99, Defence: 99, Strength: 99, Magic: 76, Smithing: 99, Agility: 77 },
          equipment: [{ id: 1387, count: 1, slot: 3 }], inventory: [{ id: 561, count: 49 }],
          bank: [{ id: 440, count: 49 }, { id: 379, count: 40 }] },
        pass: s => ok(s) && /died=false .*relogFails=0 .*thievingLevel=99 /.test(s)
          && (!heat || /ironBars=49 heatTicks=\d+ magicGained=64925 magicLevel=80\b/.test(s)),
      };
    }),
    // Fight Arena grants 54,375 Thieving XP. On this same save pay for the walk to the knights
    // and top up the Magic XP still needed for Charge after fighting with Fire Wave.
    { key: 'extra:haggis-arena-knights', script: 'scripts/chain.ts', preset: 'quest_arena', timeoutMs: 600_000,
      scriptArgs: ['scripts/aio-quester.ts arena', 'scripts/aio-skiller.ts thieving knights TARGET_LEVEL=99 TICKS=6000 STUN_RELOG=auto STUN_SUPERHEAT_IRON=to80'],
      presetConfig: { position: PRESETS.quest_arena!.position, coins: 20,
        skills: { ...SLAYER_AFTER_LOST_CITY.skills, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Slayer: 99, Fishing: 99, Thieving: 1 },
        varps: { ...SLAYER_AFTER_LOST_CITY.varps, 101: 22, 159: 12 },
        equipment: [{ id: 1387, count: 1, slot: 3 }],
        inventory: [{ id: 565, count: 60 }, { id: 556, count: 300 }, { id: 561, count: 49 },
          ...[2434, 2434, 379, 379, 379, 379].map(id => ({ id, count: 1 }))],
        bank: [{ id: 440, count: 49 }, { id: 379, count: 40 }] },
      pass: s => ok(s) && /qp=2 .*casts=[1-9]\d* .*thieving=54375\b.*died=false/.test(s)
        && /died=false .*relogFails=0 .*thievingLevel=99 .*magicLevel=8\d\b/.test(s) && s.includes('ok=2 failed=0') },
    // The thieve-knights plan row as IronHaggis starts it (Thieving 68, Hitpoints 99) to Thieving 99, with the stun
    // relog off and on (STUN_RELOG, runGoldfarmKnights). ticks= counts logged-in ticks only, the board time.
    ...(['off', 'relog'] as const).map(mode => ({
      ...skiller('thieving', 'knights', 'goldfarm_knights', ['TARGET_LEVEL=99', 'TICKS=6000', `STUN_RELOG=${mode === 'off' ? '0' : 'auto'}`], { output: /xpPerTick=([\d.]+)/ }),
      key: `extra:thieve-knights-68-99-${mode}`,
      timeoutMs: 900_000,
      presetConfig: { ...PRESETS.goldfarm_knights!, skills: { Thieving: 68, Hitpoints: 99 },
        inventory: Array.from({ length: 20 }, () => ({ id: 379, count: 1 })) },
    })),
    { ...skiller('thieving', 'knights', 'goldfarm_nofood', ['TICKS=600'], { output: /stolen=(\d+)/ }), key: 'extra:goldfarm-stall',
      presetConfig: { position: { x: 2654, z: 3304, level: 0 }, skills: { Thieving: 99, Hitpoints: 40 } } },
    // The knight-coins plan row as IronHaggis starts it: Thieving 55, 48 Hitpoints, no food, a 1,500-coin target.
    // ticks= is the board time of the row, stall trips included.
    { ...skiller('thieving', 'knights', 'goldfarm_nofood', ['TARGET_COINS=1500', 'TICKS=2000'], { output: /ticks=(\d+)/ }), key: 'extra:knight-coins-nofood',
      presetConfig: { position: { x: 2654, z: 3304, level: 0 }, skills: { Thieving: 55, Hitpoints: 48 } } },
    // The knight farm before Heroes' Quest, from the Ardougne south bank with five diamonds: the gem stall buys two of them.
    { ...skiller('thieving', 'knights', 'goldfarm_nofood', ['TARGET_COINS=7648', 'TICKS=2280', 'SELL_DIAMONDS=2'], { output: /ticks=(\d+)/ }), key: 'extra:knight-coins-diamonds',
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 },
        bank: [{ id: 995, count: 687 }, { id: 1601, count: 5 }, { id: 329, count: 109 }, { id: 333, count: 155 }] },
      pass: (s: string) => ok(s) && /KNIGHT_DIAMONDS_SOLD \{"sold":2,"coins":3140,/.test(s) },
    // The short farm before Dragon Slayer on the way past the gem stall: two sapphires for Legends' Quest and the games necklace.
    { ...skiller('thieving', 'knights', 'goldfarm_nofood', ['TARGET_COINS=860', 'TICKS=1144', 'SELL_DIAMONDS=1'], { output: /ticks=(\d+)/ }), key: 'extra:knight-coins-sapphires',
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Thieving: 99, Hitpoints: 99 }, bank: [{ id: 995, count: 1441 }, { id: 1601, count: 1 }, { id: 329, count: 60 }] },
      pass: (s: string) => ok(s) && /KNIGHT_SAPPHIRES \{"want":2,"got":2,/.test(s) },
    // The thieve-knights plan row as live MoreHaggis stopped in it: Thieving 68, 21 of 50 Hitpoints, no food, 950 coins,
    // at 2657,3309, and a bakery shop that sells nothing (SHOP=0 with DEMO_OK=1 turns the shop off, as the empty shelf
    // of the live world did). The farm steals cakes at the stall to Thieving 99 and never waits offline for the bakery.
    { ...skiller('thieving', 'knights', 'goldfarm_nofood', ['TARGET_LEVEL=99', 'TICKS=20000', 'IRONMAN_LIVE_STAGE=1', 'SHOP=0', 'DEMO_OK=1'], { output: /ticks=(\d+)/ }),
      key: 'extra:thieve-knights-empty-bakery', timeoutMs: 1_200_000,
      presetConfig: { position: { x: 2657, z: 3309, level: 0 }, skills: { Thieving: 68, Hitpoints: 50 }, current: { Hitpoints: 21 }, coins: 950, bank: [{ id: 995, count: 1500 }] },
      pass: (s: string) => ok(s) && /^KNIGHT_RESERVE no packed food, next pick requires HP > 18$/m.test(s) && /^STALL trip=\d+ .*stolen=[1-9]/m.test(s) && !/wait_offline=/.test(s) },
    // The same thief at a baker who trades but whose shelf stays empty, with 1,831 coins from knight-coins. The wait case looks
    // three times logged out and then steals; the plain case steals first.
    ...(['wait', 'plain'] as const).map(mode => ({
      ...skiller('thieving', 'knights', 'goldfarm_nofood', ['TARGET_LEVEL=99', 'TICKS=20000', 'IRONMAN_LIVE_STAGE=1', 'IRONMAN_ELIGIBLE=1', ...(mode === 'wait' ? ['KNIGHT_SHOP_WAITS=3', 'KNIGHT_BANK_FIRST=0'] : [])], { output: /ticks=(\d+)/ }),
      key: `extra:thieve-knights-shelf-${mode}`, timeoutMs: 1_200_000, offlineWait: true,
      engineEnv: { SIM_LIVE_SHELVES: 'bakery:2309=0,bakery:1891=0,bakery:1901=0' },
      presetConfig: { position: { x: 2657, z: 3309, level: 0 }, skills: { Thieving: 68, Hitpoints: 50 }, current: { Hitpoints: 21 }, coins: 1831 },
      pass: (s: string) => ok(s) && /^STALL trip=\d+ .*stolen=[1-9]/m.test(s) && !/wait_offline=/.test(s)
        && (mode === 'plain' || (/^BAKERY_WAIT .* by=shelf look=3 /m.test(s) && /^KNIGHT_BANK_SKIPPED /m.test(s))),
    })),
    skiller('foraging', 'flax', 'gather_flax', ['1500'], { output: /banked=(\d+)/ }),
    skiller('foraging', 'grapes', 'grapes_cooksguild'),
    { key: 'fighter:chicken', script: 'scripts/aio-fighter.ts', preset: 'bank_draynor', presetConfig: CHICKEN_FIXTURE, scriptArgs: ['chicken', 'TARGET_LEVEL=25', 'CAP=1500'], pass: s => ok(s) && s.includes('chicken-qualification'), timeoutMs: 300_000 },
    { key: 'fighter:druid', script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['druid', '1500', 'druid'], pass: ok, output: /kills=(\d+)/ },
    // Strict Herblore supply: chaos druids at maxed combat (a herb in 35 of 128 kills, chaos_druid.rs2 randomherb).
    { key: 'extra:druid-herbs-99', script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['druid', '2000', 'druid'], pass: ok, output: /kills=(\d+)/,
      presetConfig: { ...PRESETS.gather_combat_druid!, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 99 } } },
    // The three chaos druid sites, each from its own bank: Taverley dungeon (6 druids, Falador west bank), Yanille town
    // dungeon (7, Yanille bank), Edgeville dungeon past the Wilderness gate (11, Edgeville bank). Each also runs with a
    // second account at the same site (druid-contest.ts), the cost of a rival. Yanille's room door needs Thieving 82 and
    // a lockpick (1523, pickpocketed from rogues, not used up).
    ...([['taverley', 'druid', 2946, 3368, []], ['yanille', 'yanille_druid', 2613, 3092, []], ['edgeville', 'edgeville_druid', 3094, 3491, ['ALLOW_WILDERNESS=1']]] as const)
      .flatMap(([site, target, x, z, extra]) => {
        const base = PRESETS.gather_combat_druid!;
        const presetConfig = { ...base, position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 99, Thieving: 99 },
          inventory: [...(base.inventory ?? []), ...(site === 'yanille' ? [{ id: 1523, count: 1 }] : [])] };
        return [
          { key: `extra:druid-herbs-${site}`, script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['druid', '2000', target, ...extra], pass: ok, output: /kills=(\d+)/, presetConfig },
          { key: `extra:druid-contest-${site}`, script: 'scripts/measure/druid-contest.ts', preset: 'gather_combat_druid', scriptArgs: ['{bot:b}', target, '2000', ...extra], pass: ok,
            output: /kills=(\d+)/, timeoutMs: 600_000, presetConfig, companions: [{ suffix: 'b', preset: 'gather_combat_druid', presetConfig: { ...presetConfig, position: { x: x + 1, z, level: 0 } } }] },
          // The Fleet Brain's routed command (worker-routing.ts: druid <target> TARGET=<target>, BANK_PACK=1), capped short.
          { key: `extra:druid-route-${site}`, script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['druid', target, `TARGET=${target}`, 'BANK_PACK=1', 'CAP=800', ...extra],
            pass: s => ok(s) && /kills=[1-9]/.test(s), output: /kills=(\d+)/, presetConfig },
        ] satisfies BenchCase[];
      }),
    // The one lockpick of the Yanille druids' door: from the Edgeville bank to the Wilderness rogues and back.
    // Strict Herblore supplies bought once and banked (the bank is shared): vials of water from Aemad's East Ardougne
    // store (adventurershop, 500 stock) and eyes of newt from Jatix in Taverley (herbloreshop, 800); the row needs 368
    // vials and 115 eyes. Then one scale potion, the pestle grind included: kwuarm and blue dragon scales to weapon poison.
    { key: 'extra:vials-aemad-140', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['shop-buy', 'ardy', '3000', 'ITEMS=vial of water', 'STOCK_TARGET=140', 'STOP_AT_TARGET=1', 'BANK_PACK=1', 'BANK_AT=0', 'NO_BUY_TICKS=25', 'FLOAT=5000', 'COIN_RESERVE=0', 'MAX_SPEND=5000'],
      presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Agility: 99 }, bank: [{ id: 995, count: 5000 }] },
      pass: s => ok(s) && /boughtTotal=140 bankedTotal=140 /.test(s), output: /ticks=(\d+) boughtTotal/, timeoutMs: 600_000 },
    { key: 'extra:eyes-jatix-115', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['shop-buy', 'taverley', '2000', 'ITEMS=eye of newt', 'STOCK_TARGET=115', 'STOP_AT_TARGET=1', 'BANK_PACK=1', 'BANK_AT=0', 'NO_BUY_TICKS=25', 'FLOAT=2000', 'COIN_RESERVE=0', 'MAX_SPEND=2000'],
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Agility: 99 }, bank: [{ id: 995, count: 2000 }] },
      pass: s => ok(s) && /boughtTotal=115 bankedTotal=115 /.test(s), output: /ticks=(\d+) boughtTotal/, timeoutMs: 600_000 },
    skiller('herblore', 'potions', 'brew_potions_bank', ['1000', 'auto', 'TARGET_LEVEL=99'], { key: 'extra:brew-prayer-snape', output: /brewed=(\d+)/,
      presetConfig: { ...PRESETS.brew_potions_bank!, skills: { Herblore: 91 }, inventory: [], bank: [{ id: 207, count: 54 }, { id: 227, count: 54 }, { id: 231, count: 54 }] } }),
    skiller('herblore', 'potions', 'brew_potions_bank', ['1000', 'auto', 'TARGET_LEVEL=99'], { key: 'extra:brew-weapon-poison-scales', output: /brewed=(\d+)/,
      presetConfig: { ...PRESETS.brew_potions_bank!, skills: { Herblore: 91 }, inventory: [], bank: [{ id: 213, count: 27 }, { id: 227, count: 27 }, { id: 243, count: 27 }, { id: 233, count: 1 }] } }),
    { key: 'extra:lockpick-trip', script: 'scripts/measure/lockpick-trip.ts', preset: 'fresh_lumbridge', scriptArgs: [], pass: s => ok(s) && /lockpick=1 /.test(s),
      output: /ticks=(\d+)/, timeoutMs: 600_000,
      presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 99, Thieving: 99 },
        equipment: [{ id: 1163, count: 1, slot: 0 }, { id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1201, count: 1, slot: 5 }, { id: 1079, count: 1, slot: 7 }],
        inventory: [{ id: 385, count: 1 }, { id: 385, count: 1 }, { id: 385, count: 1 }] } },
    // Strict Herblore supply after Eadgar's Ruse: 3 full production goutweed trips of herb-druids HERB_SOURCE=goutweed in
    // a row (the timed storeroom walk to the crate, Falador teleport, Sanfew's swap, Falador west bank, food for the HP
    // budget, Trollheim teleport). Only the worker eats, so the knock-out drain across trips shows (GOUTWEED_HP lines).
    { key: 'extra:goutweed-trip', script: 'scripts/measure/goutweed-trip.ts', preset: 'goutweed_store', scriptArgs: [], pass: s => ok(s) && /trips=3 herbs=\d+/.test(s),
      output: /herbs=(\d+)/, timeoutMs: 600_000 },
    // Strict Herblore mixing from unidentified herbs at full inventories: identify, unfinished potion, then the eye of
    // newt (brew_potion.rs2 has no delay). The brew worker ends when the herbs run out.
    ...([['attack', 199], ['super-attack', 209]] as const).map(([name, grimy]) =>
      skiller('herblore', 'potions', 'brew_potions_bank', ['1000', 'auto', 'TARGET_LEVEL=99'], { key: `extra:brew-${name}-grimy`, output: /brewed=(\d+)/,
        presetConfig: { ...PRESETS.brew_potions_bank!, skills: { Herblore: 91 }, inventory: [], bank: [{ id: grimy, count: 54 }, { id: 227, count: 54 }, { id: 221, count: 54 }] } })),
    // Strict Herblore secondaries priced in ticks a unit, each from the Falador west bank and banked: snape grass (3
    // spawns on the hobgoblin peninsula, respawnrate 30; at maxed combat the hobgoblins leave the bot alone) and blue
    // dragon scales (Taverley dungeon, respawnrate 30).
    skiller('foraging', 'spawn', 'fresh_lumbridge', ['231', '27', 'TICKS=2500'], { key: 'extra:snape-spawns-27', output: /banked=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 99 },
        equipment: [{ id: 1163, count: 1, slot: 0 }, { id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1201, count: 1, slot: 5 }, { id: 1079, count: 1, slot: 7 }],
        inventory: [{ id: 385, count: 1 }] } }),
    { key: 'extra:taverley-scales-20', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['druid', '3000', 'taverley_scales', 'MAX_KILLS=20'], pass: ok, output: /looted=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 99 },
        equipment: [{ id: 1540, count: 1, slot: 5 }], inventory: [{ id: 1590, count: 1 }, { id: 385, count: 5 }], bank: [{ id: 385, count: 10 }] } },
    { key: 'fighter:unicorn', script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['unicorn', '1200', 'unicorn', 'MAX_KILLS=4'], output: /kills=(\d+)/,
      pass: s => ok(s) && /kills=4 looted=4 /.test(s) && /targetMet=true/.test(s),
      presetConfig: { ...PRESETS.gather_combat_druid!, position: { x: 3087, z: 3452, level: 0 } } },
    // A lucky first talisman hides attacks through the walls between the rooms. Keep fighting for the whole sample.
    { key: 'extra:wizard-tower-rooms', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['wizard', '10000', 'wizard', 'BANK_PACK=1', 'MAX_KILLS=120', 'UNTIL_ITEM='], timeoutMs: 600_000,
      pass: s => ok(s) && /kills=120\b/.test(s) && !s.includes('COMBAT_STOP_OWNER'),
      presetConfig: { position: { x: 3109, z: 3167, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 },
        inventory: [{ id: 1438, count: 1 }], bank: [{ id: 1329, count: 1 }, { id: 329, count: 96 }, { id: 333, count: 156 }] } },
    { key: 'fighter:wizard', script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['wizard', '10000', 'wizard', 'MAX_KILLS=200', 'UNTIL_ITEM=water talisman'], output: /kills=(\d+)/,
      pass: s => ok(s) && /held=true/.test(s) && /targetMet=true/.test(s),
      presetConfig: { ...PRESETS.gather_combat_druid!, position: { x: 3110, z: 3170, level: 0 }, bank: [{ id: 379, count: 40 }] } },
    { key: 'fighter:dark_wizard', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['dark_wizard', '10000', 'dark_wizard', 'MAX_KILLS=300', 'UNTIL_ITEM=fire talisman', 'RECONCILE_LOADOUT=1'], output: /kills=(\d+)/, timeoutMs: 900_000,
      pass: s => ok(s) && /held=true/.test(s) && /targetMet=true/.test(s),
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1385, count: 1, slot: 3 }], bank: [{ id: 1333, count: 1 }, { id: 1113, count: 1 }, { id: 1079, count: 1 }, { id: 379, count: 160 }] } },
    // The dark wizards for an account with maxed melee: HaggisIron's levels and kit at that
    // row (Prayer 81, Magic 65, Excalibur, Dragonfire shield, Beads of the dead) and its trout and salmon.
    { key: 'extra:dark_wizard-maxed-melee', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['dark_wizard', '10000', 'dark_wizard', 'MAX_KILLS=300', 'UNTIL_ITEM=fire talisman'], output: /kills=(\d+)/, timeoutMs: 900_000,
      pass: s => ok(s) && /held=true/.test(s) && /targetMet=true/.test(s),
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 65 }, equipment: [{ id: 616, count: 1, slot: 2 }, { id: 35, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }], bank: [{ id: 333, count: 300 }, { id: 329, count: 190 }] } },
    // A run that starts in the Yanille town dungeon walks out by the world router: the stairs cell west of the druid room
    // (2604,9476) and inside the room (2613,9485), out through the room door that opens from the room side only. The one
    // kill is at the Dark Wizards' Tower on the surface. An empty UNTIL_ITEM clears the profile's talisman target.
    ...([['corridor', 2604, 9476], ['room', 2613, 9485]] as const).map(([where, x, z]) => ({
      key: `extra:dark_wizard-yanille-dungeon-${where}`, script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['dark_wizard', '3000', 'MAX_KILLS=1', 'UNTIL_ITEM='], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: (s: string) => ok(s) && /kills=1 /.test(s),
      presetConfig: { position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, equipment: [{ id: 1333, count: 1, slot: 3 }],
        inventory: [{ id: 385, count: 5 }], bank: [{ id: 385, count: 10 }] } })),
    { key: 'extra:dark_wizard_both', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['dark_wizard', '12000', 'dark_wizard', 'MAX_KILLS=400', 'UNTIL_ITEM=water talisman,fire talisman', 'RECONCILE_LOADOUT=1'], output: /kills=(\d+)/, timeoutMs: 900_000,
      pass: s => ok(s) && /held=true/.test(s) && /targetMet=true/.test(s),
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1385, count: 1, slot: 3 }], bank: [{ id: 1333, count: 1 }, { id: 1113, count: 1 }, { id: 1079, count: 1 }, { id: 379, count: 160 }] } },
    // The strict body talisman from the East Ardougne market guards (guard.rs2 3 of 128) with extra:giant-body-talisman's
    // kit (Attack, Strength, Defence and Hitpoints 60, rune scimitar, iron chainbody and platelegs, 5 sharks).
    // A pack with bread alone, below the eat level: the Hitpoints floor eats it, so the fight starts and ends at the last kill.
    { key: 'extra:fighter-guard-on-bread', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ardougne_guard', '2000', 'ardougne_guard', 'MAX_KILLS=6', 'UNTIL_ITEM='], output: /kills=(\d+)/, timeoutMs: 600_000,
      presetConfig: { position: { x: 2654, z: 3306, level: 0 }, skills: { Attack: 98, Strength: 83, Defence: 70, Hitpoints: 60 }, current: { Hitpoints: 28 },
        equipment: [{ id: 74, count: 1, slot: 0 }, { id: 1277, count: 1, slot: 3 }, { id: 75, count: 1, slot: 4 }],
        inventory: [{ id: 995, count: 500 }, ...Array.from({ length: 12 }, () => ({ id: 2309, count: 1 }))] },
      pass: s => /RESULT ok/.test(s) && /kills=6\b/.test(s) },
    { key: 'fighter:ardougne_guard', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ardougne_guard', '8000', 'ardougne_guard', 'MAX_KILLS=300', 'UNTIL_ITEM=body talisman'], output: /kills=(\d+)/, timeoutMs: 900_000,
      pass: s => ok(s) && /held=true/.test(s) && /targetMet=true/.test(s),
      presetConfig: { position: { x: 2660, z: 3306, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1079, count: 1, slot: 7 }], inventory: Array.from({ length: 5 }, () => ({ id: 379, count: 1 })) } },
    // Ticks a kill of the two guard sites and of the bow, from the bank and the kit that a whole run has at this row.
    ...([['extra:ardougne-guard-60', 'ardougne_guard', []], ['fighter:falador_guard', 'falador_guard', []], ['extra:falador-guard-bow-60', 'falador_guard', ['COMBAT_STYLE=ranged']]] as const).map(([key, site, style]): BenchCase => ({
      key, solo: true, script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge',
      scriptArgs: [site, '8000', site, 'MAX_KILLS=60', 'UNTIL_ITEM=', 'BANK_PACK=1', 'RECONCILE_LOADOUT=1', ...style], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: s => ok(s) && /kills=60\b/.test(s) && (!key.includes('bow') || /COMBAT_KIT \{"at":"bank","weapon":"Magic shortbow"\}/.test(s)),
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Agility: 90 },
        equipment: [{ id: 1329, count: 1, slot: 3 }, { id: 1151, count: 1, slot: 0 }, { id: 1540, count: 1, slot: 5 }],
        bank: [{ id: 861, count: 1 }, { id: 884, count: 382 }, { id: 886, count: 141 }, { id: 888, count: 5 }, { id: 882, count: 25 }, { id: 1133, count: 1 }, { id: 1097, count: 1 }, { id: 1169, count: 1 }, { id: 1063, count: 1 }, { id: 1478, count: 1 }, { id: 3105, count: 1 }, { id: 563, count: 43 }, { id: 556, count: 17 }, { id: 329, count: 13 }] },
    })),
    // Compare equal kill counts regardless of the talisman drop. The body-talisman row tests the pickup.
    ...(['extra:ardougne-guard-unarmed-start', 'extra:ardougne-guard-staff-start'] as const).map((key): BenchCase => ({
      key, script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ardougne_guard', '8000', 'ardougne_guard', 'MAX_KILLS=30', 'UNTIL_ITEM='], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: s => ok(s) && /COMBAT_KIT \{"at":"bank","weapon":"Mithril scimitar"\}/.test(s) && /kills=30\b/.test(s),
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 },
        equipment: key.endsWith('staff-start') ? [{ id: 1385, count: 1, slot: 3 }] : [{ id: 1506, count: 1, slot: 0 }],
        bank: [{ id: 1329, count: 1 }, { id: 1115, count: 1 }], inventory: Array.from({ length: 5 }, () => ({ id: 379, count: 1 })) },
    })),
    ...([['grind', 'grind:unicorn_horn', [{ id: 233, count: 1 }], [{ id: 237, count: 3 }]], ['unf', 'brew:unf_marrentill_potion', [], [{ id: 251, count: 3 }, { id: 227, count: 3 }]],
      ['brew', 'brew:3doseantipoison', [], [{ id: 93, count: 3 }, { id: 235, count: 3 }]]] as const).map(([step, recipe, inventory, bank]): BenchCase =>
      ({ key: `extra:antipoison-${step}`, script: 'scripts/aio-skiller.ts', preset: 'bank_gems', scriptArgs: ['crafting', 'inventory', recipe, 'MAX_MAKE=3', 'CAP=600', 'MEMBERS=1'],
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Herblore: 5 }, inventory: [...inventory], bank: [...bank] },
        pass: s => ok(s) && /"made":3,"banked":3\b/.test(s) && s.includes('LOGOUT logged-out') })),
    { key: 'fighter:cow', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['cow', '1500', 'cow', 'MAX_KILLS=5', 'TRAIN_SKILL=Attack', 'TARGET_LEVEL=20', 'COW_BANK_PROFILE=south', 'COW_FOOD_MODE=held'], pass: ok,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 9, Defence: 20, Strength: 20, Hitpoints: 20 },
        inventory: [{ id: 995, count: 140 }, { id: 333, count: 1 }, { id: 315, count: 1 }, { id: 333, count: 1 }, { id: 333, count: 1 }, { id: 2309, count: 1 }, { id: 333, count: 1 }, { id: 333, count: 1 }, { id: 333, count: 1 }, { id: 1277, count: 1 }, { id: 1171, count: 1 }],
        equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }],
        bank: [{ id: 995, count: 25 }, { id: 1351, count: 1 }, { id: 590, count: 1 }, { id: 303, count: 1 }, { id: 1925, count: 1 }, { id: 1931, count: 1 }, { id: 1265, count: 1 }, { id: 1205, count: 1 }, { id: 841, count: 1 }, { id: 882, count: 25 }, { id: 556, count: 25 }, { id: 558, count: 15 }, { id: 555, count: 6 }, { id: 557, count: 4 }, { id: 559, count: 2 }, { id: 1739, count: 8 }, { id: 526, count: 8 }, { id: 2132, count: 8 }] } },
    { key: 'extra:cow-bank-trout', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['cow', '600', 'cow', 'MAX_KILLS=1', 'TRAIN_SKILL=Attack', 'TARGET_LEVEL=20', 'COW_BANK_PROFILE=south', 'COW_FOOD_MODE=held'], pass: ok,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 9, Defence: 20, Strength: 20, Hitpoints: 20 },
        inventory: [{ id: 995, count: 140 }], equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], bank: [{ id: 333, count: 5 }] } },
    // Strict Crafting from cowhides: a maxed-combat account kills Ardougne cows and banks the hides; the Al Kharid tanner
    // makes hard leather (3 coins a hide); hard leather bodies have no delay (leather.rs2), 875 XP each at 25x.
    { key: 'extra:cow-hides-99', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['cow', '1500', 'cow', 'TRAIN_SKILL=Defence', 'TARGET_LEVEL=99', 'COW_BANK_PROFILE=south', 'COW_FOOD_MODE=held'], pass: ok,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 97, Hitpoints: 99, Agility: 99 },
        equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], bank: [{ id: 333, count: 5 }] } },
    skiller('crafting', 'tanning', 'fresh_lumbridge', ['hard', '27', '600'], {
      key: 'extra:tan-hard-27',
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Agility: 99 }, inventory: [{ id: 1739, count: 27 }, { id: 995, count: 81 }] },
      pass: s => ok(s),
    }),
    skiller('crafting', 'inventory', 'fresh_lumbridge', ['leather:hardleather_body', 'MAX_MAKE=27', 'CAP=600'], {
      key: 'extra:craft-hard-body-27',
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 99 }, bank: [{ id: 1743, count: 27 }, { id: 1733, count: 1 }, { id: 1734, count: 10 }] },
      pass: s => ok(s),
    }),
    // Strict Crafting from flax: spin 56 banked flax at the Seers wheel (375 XP a flax at 25x); the picking leg is
    // skiller:foraging:flax.
    skiller('crafting', 'bowstrings', 'fresh_lumbridge', ['2000', 'MAX_MAKE=56', 'RAW_RESERVE=0', 'MAX_TRIPS=3'], {
      key: 'extra:spin-seers-56',
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Crafting: 99, Agility: 99 }, bank: [{ id: 1779, count: 56 }] },
      pass: s => ok(s),
    }),
    // One bow string for the strict Ironman's magic shortbow (ranged-dragons): flax picked at Seers and banked one at a
    // time (each flax its own bank walk), then one flax spun from the bank at the Seers wheel.
    { ...skiller('foraging', 'flax', 'gather_flax', ['300', '1'], { output: /banked=(\d+)/ }), key: 'extra:flax-1-trip', timeoutMs: 600_000 },
    skiller('crafting', 'bowstrings', 'fresh_lumbridge', ['600', 'MAX_MAKE=1', 'RAW_RESERVE=0', 'MAX_TRIPS=2'], {
      key: 'extra:spin-seers-1',
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Crafting: 99, Agility: 99 }, bank: [{ id: 1779, count: 1 }] },
      pass: s => ok(s),
    }),
    // The bow strings string the Fletching row's willow longbows: no delay (bows.rs2), 1,037.5 XP each at 25x.
    skiller('crafting', 'inventory', 'fresh_lumbridge', ['bow-string:willow_longbow', 'MAX_MAKE=56', 'CAP=600', 'MEMBERS=1'], {
      key: 'extra:string-willow-longbow-56',
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 85 }, bank: [{ id: 58, count: 56 }, { id: 1777, count: 56 }] },
      pass: s => ok(s) && /"made":56/.test(s),
    }),
    // Batch 3D: strict flax picking + spinning 348 bow strings, Entrana bankless glass vs Seers flax, and banked/chopped willow fletching.
    // 476 strings are 17 loads, one for each willow longbow to Fletching 99 (ironman-schedule.ts ORDER_CUTS all-strings).
    ...[348, 476].map(strings => skiller('crafting', 'bowstrings', 'fresh_lumbridge', ['8000', 'PICK_FLAX=1', `PRODUCT_TARGET=${strings}`, 'RAW_RESERVE=0', 'DEPOSIT_CLUTTER=1'], {
      key: `extra:flax-bowstrings-${strings}`, timeoutMs: 600_000,
      output: /"stringsBank":(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Crafting: 10, Agility: 50, Hitpoints: 30 }, inventory: [{ id: 1353, count: 1 }, { id: 946, count: 1 }] },
      pass: s => ok(s) && new RegExp(`SPIN_BANK .*"stringsBank":${strings}\\b`).test(s),
    })),
    skiller('crafting', 'glass', 'fresh_lumbridge', ['ENTRANA=1', 'MEMBERS=1', 'MAX_MAKE=10', 'CAP=2500'], {
      key: 'extra:entrana-glass-10', timeoutMs: 300_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: { position: { x: 2808, z: 3441, level: 0 }, skills: { Crafting: 52, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 }, equipment: [{ id: 1353, count: 1, slot: 3 }], bank: [{ id: 995, count: 500 }] },
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,"made":10\b/.test(s),
    }),
    skiller('crafting', 'glass', 'fresh_lumbridge', ['ENTRANA=1', 'MEMBERS=1', 'TARGET_LEVEL=70', 'CAP=15000'], {
      key: 'extra:craft-entrana-glass-70', timeoutMs: 600_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: { position: { x: 2808, z: 3441, level: 0 }, skills: { Crafting: 52, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 }, bank: [{ id: 995, count: 500 }] },
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,.*"level":(?:7\d|[89]\d)\b/.test(s),
    }),
    skiller('crafting', 'bowstrings', 'fresh_lumbridge', ['25000', 'PICK_FLAX=1', 'TARGET_LEVEL=70', 'RAW_RESERVE=0', 'DEPOSIT_CLUTTER=1'], {
      key: 'extra:craft-flax-seers-70', timeoutMs: 600_000,
      output: /xpGain=(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Crafting: 52, Agility: 50, Hitpoints: 50 } },
      pass: s => ok(s) && /SPIN_BANK .*"ok":true/.test(s),
    }),
    skiller('crafting', 'bowstrings', 'fresh_lumbridge', ['40000', 'PICK_FLAX=1', 'TARGET_LEVEL=99', 'RAW_RESERVE=0', 'DEPOSIT_CLUTTER=1'], {
      key: 'extra:craft-flax-seers-99', timeoutMs: 600_000,
      output: /xpGain=(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 }, skills: { Crafting: 52, Agility: 50, Hitpoints: 50 } },
      pass: s => ok(s) && /SPIN_BANK .*"ok":true/.test(s),
    }),
    skiller('crafting', 'glass', 'fresh_lumbridge', ['ENTRANA=1', 'MEMBERS=1', 'TARGET_LEVEL=99', 'CAP=40000'], {
      key: 'extra:craft-entrana-glass-99', timeoutMs: 900_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: { position: { x: 2808, z: 3441, level: 0 }, skills: { Crafting: 52, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 }, bank: [{ id: 995, count: 500 }] },
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,.*"level":99\b/.test(s),
    }),
    // The same start with Magic 33 and banked law and air runes: Telekinetic Grab takes the two water spawns.
    skiller('crafting', 'glass', 'fresh_lumbridge', ['ENTRANA=1', 'MEMBERS=1', 'TARGET_LEVEL=99', 'CAP=40000', 'TELEGRAB=1'], {
      key: 'extra:craft-entrana-glass-telegrab-99', timeoutMs: 900_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: {
        position: { x: 2808, z: 3441, level: 0 },
        skills: { Crafting: 52, Magic: 33, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 },
        bank: [{ id: 995, count: 500 }, { id: 563, count: 150 }, { id: 556, count: 150 }],
      },
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,.*"telegrabbed":[1-9]\d*,.*"level":99\b/.test(s),
    }),
    // The planner row craft-flax (scripts/ironman-live-run/plan-stages.ts; plan-stages.test.ts holds the arguments equal)
    // from the state HaggisIron's order reaches it in: Crafting 66, Magic 65, 10 buckets, and the Lundail trip's laws
    // and airs banked (the 24-law teleport float plus the 62 of the Telekinetic Grab).
    skiller('crafting', 'glass', 'fresh_lumbridge', ['ENTRANA=1', 'MEMBERS=1', 'TARGET_LEVEL=99', 'CAP=40000', 'TELEGRAB=1'], {
      key: 'extra:craft-flax-row', timeoutMs: 900_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: {
        position: { x: 2808, z: 3441, level: 0 },
        skills: { Crafting: 66, Magic: 65, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 },
        bank: [{ id: 995, count: 500 }, { id: 1925, count: 10 }, { id: 563, count: 86 }, { id: 556, count: 200 }],
      },
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,.*"level":99\b/.test(s),
    }),
    // SEAWEED_RELOG=1 (crafting.ts entranaEmptyShore): 8 seaweed, a logged-out wait until they are back, then the next 8, up to
    // SEAWEED_BATCH. 18 seaweed and 9 buckets go to the sandpit and the furnace two times a cycle.
    // extra:craft-entrana-glass-relog-99 starts as extra:craft-entrana-glass-99 does and buys its buckets.
    // extra:craft-flax-relog-row starts as extra:craft-flax-row does, with no laws in the bank.
    // extra:craft-flax-relog-stops is that row with a stop and a new start at 25, 50 and 75 percent (entrana-glass-stops.ts).
    // extra:craft-flax-relog-rival is that row with a second account that makes glass at the same shore all the time.
    skiller('crafting', 'glass', 'fresh_lumbridge', ENTRANA_RELOG_ARGS, {
      key: 'extra:craft-entrana-glass-relog-99', offlineWait: true, timeoutMs: 900_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: { position: { x: 2808, z: 3441, level: 0 }, skills: { Crafting: 52, Hitpoints: 50, Defence: 40, Attack: 40, Strength: 40 }, bank: [{ id: 995, count: 500 }] },
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,.*"level":99\b.*"relogs":[1-9]/.test(s),
    }),
    skiller('crafting', 'glass', 'fresh_lumbridge', ENTRANA_RELOG_ARGS, {
      key: 'extra:craft-flax-relog-row', offlineWait: true, timeoutMs: 900_000,
      output: /"xpPerTick":([\d.]+)/,
      presetConfig: FLAX_RELOG_PRESET,
      pass: s => ok(s) && /GLASS_ENTRANA_RESULT .*"ok":true,.*"level":99\b.*"relogs":[1-9]/.test(s),
    }),
    {
      key: 'extra:craft-flax-relog-stops', script: 'scripts/measure/entrana-glass-stops.ts', preset: 'fresh_lumbridge', scriptArgs: ENTRANA_RELOG_ARGS,
      offlineWait: true, timeoutMs: 900_000, presetConfig: FLAX_RELOG_PRESET,
      output: /"boardTicks":(\d+)\}/,
      pass: s => /^RESULT ok entrana-glass-stops \{/m.test(s),
    },
    {
      key: 'extra:craft-flax-relog-rival', script: 'scripts/measure/entrana-glass-stops.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['RIVAL={bot:b}', 'STOPS=', ...ENTRANA_RELOG_ARGS], companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: FLAX_RELOG_PRESET }],
      offlineWait: true, timeoutMs: 900_000, presetConfig: FLAX_RELOG_PRESET,
      output: /"boardTicks":(\d+),"rivalSeaweed"/,
      pass: s => /^RESULT ok entrana-glass-stops \{.*"rivalSeaweed":[1-9]\d{2}/m.test(s),
    },
    skiller('crafting', 'inventory', 'wc_fresh', ['cut-bow:unstrung_willow_longbow', 'MAX_MAKE=10000', 'CAP=3000', 'MEMBERS=1', 'ORDER_MODE=best-effort', 'ALLOW_EMPTY=1'], {
      key: 'extra:fletch-banked-willows', timeoutMs: 600_000, output: /"made":(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 40, Agility: 50 }, inventory: [{ id: 946, count: 1 }], bank: [{ id: 1519, count: 169 }] },
      pass: s => ok(s) && /"made":169,"banked":169/.test(s),
    }),
    skiller('crafting', 'inventory', 'wc_fresh', ['cut-bow:unstrung_willow_longbow', 'MAX_MAKE=10000', 'CAP=600', 'MEMBERS=1', 'ORDER_MODE=best-effort', 'ALLOW_EMPTY=1'], {
      key: 'extra:fletch-banked-willows-empty', timeoutMs: 300_000, output: /"made":(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 40 }, inventory: [{ id: 946, count: 1 }], bank: [{ id: 58, count: 10 }] },
      pass: s => ok(s) && /"made":0,"banked":0/.test(s),
    }),
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_FLETCH=longbow', 'WC_FLETCH_BANK=1', 'FLETCH_USE_BANK_STRINGS=1', 'FLETCH_TARGET=60', 'CAP=6000'], {
      key: 'extra:fletch-willow-strings-60', timeoutMs: 600_000, output: /fletching=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 80, Fletching: 50, Attack: 40, Strength: 40, Defence: 40, Hitpoints: 40, Magic: 59 }, inventory: [{ id: 1359, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }], bank: [{ id: 1777, count: 80 }] },
      pass: s => ok(s) && / died=false /.test(s),
    }),
    skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_FLETCH=longbow', 'WC_FLETCH_BANK=1', 'FLETCH_USE_BANK_STRINGS=1', 'FLETCH_TARGET=99', 'CAP=80000'], {
      key: 'extra:fletch-willow-99', timeoutMs: 900_000, output: /fletching=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 85, Fletching: 40, Attack: 40, Strength: 40, Defence: 40, Hitpoints: 40, Magic: 59 }, inventory: [{ id: 1359, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }], bank: [{ id: 1777, count: 348 }] },
      pass: s => ok(s) && / died=false /.test(s),
    }),
    // The ironman row fletch-willow from NotHaggis's bank at Fletching 73, with the axe it has when other players hold the
    // Heroes' Guild runite rocks (mithril) and with the rune axe (contested-defer.ts SPEED_ONLY_REQUIRES), and with a string
    // for each bow (ironman-schedule.ts ORDER_CUTS all-strings).
    ...([['mithril', 1355, 348], ['rune', 1359, 348], ['rune', 1359, 476]] as const).map(([axe, id, strings]) =>
      skiller('woodcutting', 'fresh45', 'wc_fresh', ['TARGET=1', 'WC_SITE=draynor', 'WC_TREE=willow', 'WC_BURY=0', 'WC_FLETCH=longbow', 'WC_FLETCH_BANK=1', 'FLETCH_USE_BANK_STRINGS=1', 'FLETCH_STRING_RESERVE=2', 'FLETCH_TARGET=99', 'CAP=80000'], {
        key: `extra:fletch-willow-73-${axe}${strings === 348 ? '' : '-all-strings'}`, timeoutMs: 900_000, output: /fletchXp=(\d+)/,
        presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Woodcutting: 99, Fletching: 73, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 74 },
          bank: [{ id, count: 1 }, { id: 946, count: 1 }, { id: 1777, count: strings }, { id: 58, count: 148 }] },
        pass: s => ok(s) && / died=false /.test(s) && new RegExp(`axe=${axe} `).test(s),
      })),
    // The row fletch-willow stopped after its cut step, through the live path from the Heroes' Guild basement with NotHaggis's
    // bank there: the banked bows reach Fletching 99, so the row strings them at the nearest bank (skipIfStringsCover).
    {
      key: 'extra:row-fletch-willow-resumed', script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'fletch-willow'], timeoutMs: 600_000,
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /"made":3\d\d/.test(s), engineEnv: { NODE_MEMBERS: 'true' },
      presetConfig: { position: { x: 2935, z: 9885, level: 0 }, varps: completeQuestVarps(['legendsquest']),
        skills: { Woodcutting: 99, Fletching: 93, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 74, Prayer: 81, Mining: 99, Agility: 82, Thieving: 99, Firemaking: 99, Fishing: 99, Cooking: 99, Crafting: 99, Smithing: 99 },
        inventory: [{ id: 1265, count: 1 }, { id: 2347, count: 1 }],
        bank: [{ id: 1355, count: 1 }, { id: 946, count: 2 }, { id: 1511, count: 1 }, { id: 1777, count: 348 }, { id: 58, count: 346 }] },
    },
    { key: 'fighter:giant', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '1500', 'giant'], pass: ok, output: /kills=(\d+)/,
      presetConfig: { position: { x: 2545, z: 3144, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1079, count: 1, slot: 7 }], inventory: Array.from({ length: 5 }, () => ({ id: 379, count: 1 })) } },
    { key: 'fighter:ranged-gather', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ranged-gather', 'CAP=1500', 'MAX_KILLS=2', 'AMMO=90', 'FOOD=3', 'FOOD_ID=333'], pass: s => ok(s) && s.includes('RANGED_BANK'),
      presetConfig: { position: { x: 3253, z: 3421, level: 0 }, skills: { Ranged: 30, Hitpoints: 30 }, bank: [{ id: 841, count: 1 }, { id: 884, count: 90 }, { id: 333, count: 5 }] } },
    { key: 'fighter:cannon', script: 'scripts/aio-fighter.ts', preset: 'cannon_spiders_h', scriptArgs: ['cannon', 'SPOT=spiders', 'STYLE=1'], pass: ok, timeoutMs: 600_000, output: /rangedXp=(\d+)/ },
    { key: 'market:earth-shop', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['earth-shop', 'aubury', '1600', 'STOCK_TARGET=53', 'MAX_ITEMS=50', 'MAX_SPEND=2000', 'COIN_RESERVE=30000'], pass: ok,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Attack: 49, Strength: 10, Defence: 11, Hitpoints: 35 }, inventory: [{ id: 1277, count: 1 }], bank: [{ id: 995, count: 352288 }, { id: 554, count: 1482 }, { id: 557, count: 3 }, { id: 1521, count: 7 }] } },
    { key: 'market:buy-sword', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['buy-sword', 'CAP=900', 'MAX_SPEND=2500'], pass: s => ok(s) && s.includes('OWNED_SWORD_BANK'),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, bank: [{ id: 995, count: 5000 }] } },
    { key: 'logistics:food-courier', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['food-courier', 'OUTBOUND_ONLY=1', 'FEATHERS=0', 'CAP=1200'], pass: s => ok(s) && s.includes('outboundOnly=true'),
      presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 40 }, coins: 20380, inventory: [{ id: 315, count: 1 }, { id: 2309, count: 1 }] } },
    { key: 'logistics:bank-sort', script: 'scripts/aio-logistics.ts', preset: 'bank_gems', scriptArgs: ['bank-sort', '200', '20', 'name'], pass: ok, presetConfig: { ...PRESETS.bank_gems!, position: { x: 3092, z: 3242, level: 0 }, bank: [{ id: 1631, count: 270 }, { id: 995, count: 50 }, { id: 1511, count: 5 }, { id: 314, count: 40 }, { id: 2349, count: 3 }] } },
    { key: 'logistics:wine-stock', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['wine-stock', '2', '300', '2'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Cooking: 82 }, inventory: [{ id: 995, count: 777 }], bank: [{ id: 1987, count: 4 }, { id: 1937, count: 4 }, { id: 2347, count: 1 }] },
      pass: s => /^RESULT ok preservedWine=2 grapesUsed=2 waterUsed=2 assets=1\b/m.test(s) && /WINE_STOCK_RESULT .*"ok":true,"made":2,"noted":2/.test(s) && /^LOGOUT logged-out$/m.test(s),
      output: /preservedWine=(\d+)/ },
    { key: 'logistics:relocate-bank', script: 'scripts/aio-logistics.ts', preset: 'bank_gems', scriptArgs: ['relocate-bank', 'CAP=1500'], pass: ok },
    { key: 'logistics:arrive-draynor', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['arrive-draynor', 'CAP=1250'], pass: ok },
    { key: 'logistics:walk-edge', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-edge'],
      presetConfig: { position: { x: 3107, z: 3491, level: 0 }, skills: { Hitpoints: 60, Defence: 60 } },
      pass: s => ok(s) && /WALK_EDGE \{"ok":true,/.test(s) && /"loggedOut":true/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'logistics:cure-poison', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['cure-poison'],
      presetConfig: { position: { x: 3185, z: 3438, level: 0 }, inventory: [{ id: 175, count: 1 }] },
      pass: s => ok(s) && /cure-poison drank Antipoison\(3\) from the pack/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'extra:cure-poison-bank', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['cure-poison'],
      presetConfig: { position: { x: 3185, z: 3438, level: 0 }, inventory: [], bank: [{ id: 175, count: 2 }] },
      pass: s => ok(s) && /cure-poison drank Antipoison\(3\) from the bank/.test(s) && s.includes('LOGOUT logged-out') },
    // The login slot of a second login while the first one plays, and the logout after a poison splat with no attacker near.
    { key: 'extra:login-slot-takeover', script: 'scripts/measure/login-logout-check.ts', preset: 'fresh_lumbridge', scriptArgs: ['slot'], timeoutMs: 120_000,
      pass: s => ok(s) && /LOGIN_SLOT_CHECK .*"afterLogout":null/.test(s) },
    { key: 'extra:logout-after-poison', script: 'scripts/measure/login-logout-check.ts', preset: 'fresh_lumbridge', scriptArgs: ['poison'], timeoutMs: 120_000,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Hitpoints: 60 }, varps: { 102: 27 } },
      output: /POISON_LOGOUT_CHECK .*"ticks":(\d+)/, pass: s => ok(s) && Number(/POISON_LOGOUT_CHECK .*"ticks":(\d+)/.exec(s)?.[1] ?? 99) <= 8 },
    // A game line that says nothing for 10 s, then one that stays silent past the live limits (tick-stream.ts, tick-stall.ts).
    { key: 'extra:silent-line', script: 'scripts/measure/login-logout-check.ts', preset: 'fresh_lumbridge', scriptArgs: ['silent'], timeoutMs: 120_000,
      pass: s => ok(s) && /SILENT_LINE_CHECK .*"out":true/.test(s) },
    { key: 'logistics:restore-prayer', script: 'scripts/measure/restore-prayer-entry.ts', preset: 'fresh_lumbridge', scriptArgs: [],
      presetConfig: { position: { x: 3241, z: 3205, level: 0 }, skills: { Hitpoints: 60, Prayer: 43 } },
      pass: s => ok(s) && /"drained":true/.test(s) && /pray-at-altar prayer 43 at the Lumbridge church/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'logistics:recover-trapped', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['recover-trapped', '600', '--target=3092,3243,0'],
      presetConfig: { position: { x: 3205, z: 3209, level: 1 } },
      pass: s => ok(s) && /RECOVER_TRAPPED .*"ok":true/.test(s) && s.includes('LOGOUT logged-out') },
    // Draynor bank to Varrock West: the pack and both worn items end in the bank, and the bank read shows them.
    // At Varrock West with no offers: the GE opens, nothing is left to cancel or collect, and the pack is banked.
    { key: 'logistics:ge-clear', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['ge-clear'], timeoutMs: 300_000,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Attack: 60, Defence: 60, Hitpoints: 60 }, inventory: [{ id: 995, count: 250 }, { id: 379, count: 1 }], bank: [{ id: 995, count: 100 }] },
      pass: s => ok(s) && /GE_OFFERS \[/.test(s) && /GE_CLEAR .*"ok":true/.test(s) && /BANK_ALL .*"ok":true/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'logistics:bank-all', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['bank-all'], timeoutMs: 300_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Attack: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1163, count: 1, slot: 0 }], inventory: [{ id: 995, count: 250 }, { id: 379, count: 1 }, { id: 379, count: 1 }], bank: [{ id: 995, count: 100 }] },
      pass: s => ok(s) && /BANK_ALL .*"ok":true/.test(s) && /"wornRemoved":2/.test(s) && /BANK \[.*"id":1333/.test(s) && /BANK \[.*"id":1163/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'logistics:inspect', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['inspect', '--require-bank'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 995, count: 100 }] },
      pass: s => ok(s) && /INSPECT /.test(s) && /BANK_OBSERVED /.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'fighter:imp', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['imp', 'CAP=1400', 'MAX_KILLS=1'], pass: ok, presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1277, count: 1, slot: 3 }, { id: 1171, count: 1, slot: 5 }], inventory: [{ id: 333, count: 1 }, { id: 333, count: 1 }, { id: 333, count: 1 }, { id: 333, count: 1 }] } },
    { key: 'fighter:fire-giant', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['fire-giant', 'CAP=1400'], pass: ok, presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Hitpoints: 99, Prayer: 99, Defence: 99 }, varps: { 65: 10 }, bank: [{ id: 294, count: 1 }, { id: 329, count: 16 }] } },
    { key: 'fighter:fire-combat', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['fire-combat', 'CAP=1600'], pass: ok, timeoutMs: 900_000, presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43 }, varps: { 65: 10 }, bank: [{ id: 295, count: 1 }, { id: 954, count: 1 }, { id: 329, count: 16 }, { id: 1331, count: 1 }, { id: 1171, count: 1 }] } },
    { key: 'fighter:shade', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['shade', '.practice/sim/aio-bench/jobs/{bot}-shade.json'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 3510, z: 3480, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 }, varps: { 172: 1, 307: 110, 339: 85, 340: 1 << 29 }, bank: [{ id: 1289, count: 1 }, { id: 1171, count: 1 }, { id: 3465, count: 1 }, { id: 2963, count: 1 }, { id: 379, count: 4 }, { id: 2434, count: 1 }, { id: 2958, count: 80 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-shade.json': { xpRate: 25, target: 1, cap: 2000, returnTicks: 600, foodPerKill: 4, potionsPerKill: 1, pouchChargesPerTrip: 80, maximumDoses: 4, reserve: 0, wear: [{ id: 1289, slot: 3, count: 1 }, { id: 1171, slot: 5, count: 1 }] } } },
    { key: 'fighter:ranged-starter', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ranged-starter', 'CAP=1800'], pass: ok, timeoutMs: 900_000, presetConfig: { position: { x: 3094, z: 3106, level: 0 }, varps: { 281: 0 } } },
    { key: 'fighter:ranged-camp', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ranged-camp', '1400', 'STAGED=1'], pass: ok, presetConfig: { position: { x: 2895, z: 9792, level: 0 }, skills: { Ranged: 99, Hitpoints: 99, Defence: 99 }, equipment: [{ id: 837, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }, { id: 877, count: 500, slot: 13 }] } },
    { key: 'fighter:ranged', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ranged', '11', '1500', 'MIN_ARROWS=30', 'BUY_ARROWS=0', 'AMMO=60', 'FOOD=3', 'FOOD_ID=333', 'KILLS_PER_TRIP=5', 'MAX_TRIPS=2'], pass: s => ok(s) && s.includes('mode=ranged-train'),
      presetConfig: { position: { x: 3253, z: 3421, level: 0 }, skills: { Ranged: 10, Hitpoints: 30 }, bank: [{ id: 841, count: 1 }, { id: 884, count: 90 }, { id: 333, count: 5 }] } },
    // Strict Ironman row ranged-30-unlock: Ranged 1 -> 30 with the starter shortbow (rune-starter.ts kit) and 100 bronze
    // arrows on the Lumbridge coop chickens, from the Varrock East bank. The worker's own pick at Hitpoints 40 with food,
    // the Ardougne troopers, retreats to the bank after each kill and ends the band below 30 (hosted run 47430338366).
    { key: 'extra:ranged-30-strict', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ranged', '30', '3000', 'RANGED_COMPARE_METHOD=chickens', 'RANGED_LOOT=0', 'MIN_ARROWS=30', 'BUY_ARROWS=0', 'AMMO=100', 'FOOD=2', 'FOOD_ID=333', 'KILLS_PER_TRIP=100', 'MAX_TRIPS=5'],
      pass: s => ok(s) && s.includes('mode=ranged-train') && /"targetMet":true/.test(s), output: /"xpGain":(\d+)/, timeoutMs: 900_000,
      presetConfig: { position: { x: 3253, z: 3421, level: 0 }, skills: { Ranged: 1, Hitpoints: 40, Attack: 60, Defence: 30 }, bank: [{ id: 841, count: 1 }, { id: 882, count: 100 }, { id: 333, count: 10 }] } },
    // The same row keeping the 25 chicken bones Demon Slayer takes (the next row's sweep kills 25 chickens otherwise).
    { key: 'extra:ranged-30-strict-bones', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['ranged', '30', '3000', 'RANGED_COMPARE_METHOD=chickens', 'RANGED_LOOT=0', 'RANGED_KEEP_BONES=25', 'MIN_ARROWS=30', 'BUY_ARROWS=0', 'AMMO=100', 'FOOD=2', 'FOOD_ID=333', 'KILLS_PER_TRIP=100', 'MAX_TRIPS=5'],
      pass: s => ok(s) && s.includes('mode=ranged-train') && /"targetMet":true/.test(s) && /"bonesPicked":(?:1\d|2\d)/.test(s), output: /"ticks":(\d+)/, timeoutMs: 900_000,
      presetConfig: { position: { x: 3253, z: 3421, level: 0 }, skills: { Ranged: 1, Hitpoints: 40, Attack: 60, Defence: 30 }, bank: [{ id: 841, count: 1 }, { id: 882, count: 100 }, { id: 333, count: 10 }] } },
    { key: 'fighter:trooper', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['trooper', 'TARGET_LEVEL=61'], pass: s => ok(s) && /stop=target-level/.test(s),
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60, Prayer: 43, Thieving: 5 }, bank: [{ id: 1277, count: 1 }, { id: 1171, count: 1 }, { id: 333, count: 30 }] } },
    { key: 'extra:trooper-gear', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['trooper', 'TRAIN_SKILL=Attack', 'TARGET_LEVEL=43'],
      pass: s => ok(s) && /stop=target-level/.test(s) && wears(s, [1333, 1163, 1079, 1201]),
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 39, Strength: 45, Defence: 40, Hitpoints: 50 }, equipment: [{ id: 1329, count: 1, slot: 3 }], inventory: [{ id: 1333, count: 1 }], bank: [{ id: 1163, count: 1 }, { id: 1079, count: 1 }, { id: 1201, count: 1 }, { id: 333, count: 30 }] } },
    { key: 'extra:trooper-ranged-gear', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['trooper', 'TRAIN_SKILL=Ranged', 'TARGET_LEVEL=36'],
      pass: s => ok(s) && /stop=target-level/.test(s) && wears(s, [853, 890, 1133, 1097]),
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Ranged: 29, Defence: 20, Hitpoints: 50 }, bank: [{ id: 849, count: 1 }, { id: 853, count: 1 }, { id: 888, count: 300 }, { id: 890, count: 300 }, { id: 1133, count: 1 }, { id: 1097, count: 1 }, { id: 333, count: 30 }] } },
    { key: 'extra:trooper-ranged', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['trooper', 'TRAIN_SKILL=Ranged', 'TARGET_LEVEL=30', 'GIANT_FOOD=10', 'LOOT_WATCH=0'],
      pass: s => ok(s) && /stop=target-level/.test(s) && !/handoff/i.test(s),
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 69, Strength: 61, Defence: 62, Hitpoints: 62, Ranged: 1, Prayer: 43 }, bank: [{ id: 841, count: 1 }, { id: 884, count: 600 }, { id: 385, count: 30 }] } },
    { key: 'extra:trooper-end-under-attack', script: 'scripts/measure/combat-end-case.ts', preset: 'fresh_lumbridge', scriptArgs: ['260'], pass: combatEndLeft,
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 1, Strength: 1, Defence: 60, Hitpoints: 60 }, bank: [{ id: 1277, count: 1 }, { id: 1171, count: 1 }, { id: 333, count: 30 }] } },
    // A walk that starts beside a door locked on one side (walk-start-doors.ts): pick the Yanille druid room lock, wait
    // 4 ticks as a live walk does, walk into the room. The SDK walker must not open the door and go back out. 99 melee
    // keeps the room's chaos druids from attacking, so the logout completes.
    { key: 'extra:door-pick-walk-yanille', script: 'scripts/measure/door-pick-walk.ts', preset: 'fresh_lumbridge', scriptArgs: ['4'], timeoutMs: 180_000,
      pass: s => ok(s) && /DOOR_PICK_WALK .*"reached":true/.test(s),
      presetConfig: { position: { x: 2601, z: 9481, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Thieving: 99, Hitpoints: 99 }, inventory: [{ id: 1523, count: 1 }] } },
    // A walk whose start door is its only way out (walk-start-doors.ts must not block it): live HaggisIron after the
    // Clock Tower quest, 2566,3244 on the tower's ground floor, to the Hazeel Cult start at 2566,3271. The account door
    // policy shuts the closet key door at 2566,3237, so the walk goes out through the door at 2567,3245.
    { key: 'extra:start-door-walk-clocktower', script: 'scripts/measure/door-pick-walk.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk', '2566', '3271'], timeoutMs: 120_000,
      pass: s => ok(s) && /START_DOOR_WALK .*"reached":true/.test(s),
      presetConfig: { position: { x: 2566, z: 3244, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    { key: 'fighter:chompy', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['chompy', '1', '1', '1500'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2614, z: 3093, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99 }, varps: { 293: 65 },
        equipment: [{ id: 1718, count: 1, slot: 2 }, { id: 544, count: 1, slot: 4 }, { id: 542, count: 1, slot: 7 }], bank: [{ id: 2883, count: 1 }, { id: 2866, count: 32 }, { id: 2434, count: 1 }, { id: 2872, count: 1 }] } },
    { key: 'fighter:chompy-at-site', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['chompy-at-site', '1', '1500', '5'], pass: ok,
      presetConfig: { position: { x: 2547, z: 2982, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99 }, varps: { 293: 65 },
        equipment: [{ id: 2883, count: 1, slot: 3 }, { id: 2866, count: 50, slot: 13 }], inventory: [{ id: 2872, count: 1 }] } },
    { key: 'fighter:loot-trip', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['loot-trip', '.practice/sim/aio-bench/jobs/{bot}-loot-trip.json'], pass: ok,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 } },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-loot-trip.json': { target: 2, batch: 2, cap: 1200, returnTicks: 300, members: true, bank: { x: 3185, z: 3436, level: 0 }, site: { x: 3152, z: 3399, level: 0 }, policy: { mode: 'list', ids: [1573], names: [], minimumValue: 0, maximumValue: 2147483647, radius: 8, idleTicks: 20 } } } },
    { key: 'extra:kbd-melee', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['kbd', '1000', 'STAGED=1', 'STYLE=melee'], pass: ok,
      presetConfig: { position: { x: 2717, z: 9802, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 99, Prayer: 99 },
        equipment: [{ id: 1289, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }, { id: 1079, count: 1, slot: 7 }],
        inventory: [{ id: 2448, count: 1 }, { id: 2452, count: 1 }, { id: 2436, count: 1 }, { id: 2440, count: 1 }, { id: 2434, count: 1 }, { id: 2434, count: 1 }, { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }, ...Array.from({ length: 12 }, () => ({ id: 385, count: 1 }))] } },
    // The King Black Dragon from the tile that it cannot stand beside: three kills in one stay, then the teleport home.
    // Thrown knives leave a hand for the anti-dragon shield. The bow needs both hands, so it holds Protect from Magic.
    ...([['boss:kbd', 861, 884], ['extra:kbd-camp-rune-knives', 868, 0], ['extra:kbd-camp-adamant-knives', 867, 0], ['extra:kbd-camp-bow-adamant', 861, 890]] as const).map(([key, weapon, arrow]): BenchCase => ({
      key, script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['kbd', 'STAGED=1', 'KILLS=3', 'TRIP_CAP=3000'],
      pass: s => ok(s) && /kbd-camp kills=3 /.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2717, z: 9802, level: 0 }, skills: { Ranged: 99, Defence: 99, Hitpoints: 99, Magic: 99, Prayer: 99 },
        equipment: [...(arrow ? [{ id: 861, count: 1, slot: 3 }, { id: arrow, count: 500, slot: 13 }] : [{ id: weapon, count: 500, slot: 3 }, { id: 1540, count: 1, slot: 5 }]),
          { id: 2503, count: 1, slot: 4 }, { id: 2497, count: 1, slot: 7 }, { id: 2491, count: 1, slot: 9 }, { id: 1731, count: 1, slot: 2 }],
        inventory: [{ id: 2452, count: 1 }, { id: 2434, count: 1 }, { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }, ...Array.from({ length: 6 }, () => ({ id: 385, count: 1 }))] } })),
    // The whole trip from the bank of Varrock: the kit, the Wilderness walk, six kills, the teleport and the deposit.
    ...([['extra:kbd-trip', 'iron_arrow', 884], ['extra:kbd-trip-mithril', 'mithril_arrow', 888]] as const).map(([key, arrow, id]): BenchCase => ({
      key, script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['kbd', 'TRIP_CAP=6000', `ARROW=${arrow}`], pass: s => ok(s) && /kbd-camp kills=6 /.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Ranged: 99, Defence: 99, Hitpoints: 99, Magic: 99, Prayer: 99 },
        bank: [{ id: 861, count: 1 }, { id, count: 700 }, { id: 2503, count: 1 }, { id: 2497, count: 1 }, { id: 2491, count: 1 }, { id: 2452, count: 2 }, { id: 2434, count: 1 }, { id: 175, count: 1 },
          { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }, { id: 385, count: 8 }] } })),
    // The cap of the job ends the fight, not the trip: the account still teleports home and banks its kills.
    { key: 'extra:kbd-cap', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['kbd', '1000', 'TRIP_CAP=6000'], pass: s => ok(s) && /kbd-camp kills=[1-3] .* campTicks=10\d\d .*reason=cap/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Ranged: 99, Defence: 99, Hitpoints: 99, Magic: 99, Prayer: 99 },
        bank: [{ id: 861, count: 1 }, { id: 884, count: 700 }, { id: 2503, count: 1 }, { id: 2497, count: 1 }, { id: 2491, count: 1 }, { id: 2452, count: 2 }, { id: 2434, count: 1 }, { id: 175, count: 1 },
          { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }, { id: 385, count: 8 }] } },
    { key: 'boss:black-dragon', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['black-dragon', '1500', 'STAGED=1', 'KILLS=1'], pass: s => ok(s) && /kills=1 hides=1 bones=1/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2835, z: 9820, level: 0 }, skills: { Ranged: 99, Hitpoints: 99, Defence: 99, Prayer: 60 },
        equipment: [{ id: 861, count: 1, slot: 3 }, { id: 888, count: 400, slot: 13 }], inventory: [{ id: 385, count: 1 }, { id: 385, count: 1 }, { id: 385, count: 1 }] } },
    { key: 'extra:black-dragon-rune', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['black-dragon', '1500', 'STAGED=1', 'KILLS=1'], pass: s => ok(s) && /kills=1 hides=1 bones=1/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2835, z: 9820, level: 0 }, skills: { Ranged: 99, Hitpoints: 99, Defence: 99, Prayer: 60 },
        equipment: [{ id: 861, count: 1, slot: 3 }, { id: 892, count: 400, slot: 13 }], inventory: [{ id: 385, count: 1 }, { id: 385, count: 1 }, { id: 385, count: 1 }] } },
    // Barrows from a hill: black dragonhide, a rune helmet, a bow with iron arrows, a fire staff and a shield in the pack for the spells on
    // the melee brothers, and 99 prayer points from an altar. No potion.
    { key: 'boss:barrows', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['barrows', 'STAGED=1', 'CHESTS=1', 'CAP=4000'], pass: s => ok(s) && /barrows chests=1 /.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 3574, z: 3297, level: 0 }, skills: { Ranged: 99, Magic: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        equipment: [{ id: 861, count: 1, slot: 3 }, { id: 884, count: 500, slot: 13 }, { id: 1163, count: 1, slot: 0 }, { id: 2503, count: 1, slot: 4 }, { id: 2497, count: 1, slot: 7 }, { id: 2491, count: 1, slot: 9 }, { id: 1731, count: 1, slot: 2 }],
        inventory: [{ id: 952, count: 1 }, { id: 1387, count: 1 }, { id: 1201, count: 1 }, { id: 562, count: 300 }, { id: 556, count: 900 }, { id: 563, count: 1 }, { id: 554, count: 1 }, { id: 2434, count: 1 }, ...Array.from({ length: 20 }, () => ({ id: 385, count: 1 }))] } },
    // The whole trip from the bank of Canifis: the kit, the swamp both ways, one chest and the deposit.
    // extra:barrows-drained starts with no prayer points, as each trip after the first one: it visits the altar of the Nature Grotto.
    // extra:barrows-karil starts a run with Karil as the brother of the tunnel: his bit, the ladder in chamber a, and all doors of the
    // server's shuffle locked but a and e.
    ...([['extra:barrows-trip', {}, 99], ['extra:barrows-karil', { 452: 2_897_992 }, 99], ['extra:barrows-drained', {}, 0]] as [string, Record<number, number>, number][]).map(([key, barrows, prayer]): BenchCase => ({
      key, script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['barrows', 'CHESTS=2', 'CAP=5000'], pass: s => ok(s) && /barrows chests=[12] /.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 3512, z: 3480, level: 0 }, skills: { Ranged: 99, Magic: 99, Defence: 99, Hitpoints: 99, Prayer: 99 }, varps: { 302: 61, 307: 110, ...barrows }, current: { Prayer: prayer },
        bank: [{ id: 861, count: 1 }, { id: 884, count: 500 }, { id: 1163, count: 1 }, { id: 2503, count: 1 }, { id: 2497, count: 1 }, { id: 2491, count: 1 }, { id: 952, count: 1 }, { id: 1387, count: 1 }, { id: 1201, count: 1 },
          { id: 562, count: 200 }, { id: 556, count: 600 }, { id: 563, count: 1 }, { id: 554, count: 1 }, { id: 2434, count: 1 }, { id: 385, count: 20 }] } })),
    { key: 'boss:blue-dragon', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['blue-dragon', '1400', 'STAGED=1'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2895, z: 9792, level: 0 }, skills: { Ranged: 99, Hitpoints: 99, Defence: 99 },
        equipment: [{ id: 837, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }, { id: 877, count: 500, slot: 13 }] } },
    // Arrows per Ranged XP for the strict Ironman ranged-dragons row: the magic shortbow and anti-dragon shield only,
    // Ranged 93 (the row's XP-weighted middle), bronze arrows (most of its shop mix) and rune arrows (the guide's rate).
    ...([['bronze', 882], ['rune', 892]] as const).map(([name, arrow]) => ({
      key: `extra:blue-dragon-msb-${name}`, script: 'scripts/measure/blue-dragon-bow.ts', preset: 'fresh_lumbridge', scriptArgs: ['6'],
      pass: (s: string) => ok(s) && /kills=6 /.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2895, z: 9792, level: 0 }, skills: { Ranged: 93, Hitpoints: 99, Defence: 70, Prayer: 43 },
        equipment: [{ id: 861, count: 1, slot: 3 }, { id: arrow, count: 500, slot: 13 }], inventory: [{ id: 1540, count: 1 }] },
    })),
    // The same camp with its bank trip: from the Falador west bank (TRIP_HOMES.falador) to the safespot and back on foot
    // (no runes: the strict account crafts its own law runes only after the law talisman), camp kills until the pack is full.
    // Iron: the arrows ranged-dragons shoots (arrows-own makes them from the account's own iron bars).
    ...([['bronze', 882], ['iron', 884]] as const).map(([name, arrow]): BenchCase => ({
      key: `extra:blue-dragon-msb-${name}-trip`, script: 'scripts/measure/blue-dragon-bow.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['TRIP=1', 'HOME_BANK=falador', 'RETURN_BY=walk', `ARROW=${name}_arrow`],
      pass: (s: string) => ok(s) && /blue-dragon-bow-trip kills=([6-9]|1[0-3]) /.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 93, Hitpoints: 99, Defence: 70, Prayer: 43 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: arrow, count: 600 }, { id: 1590, count: 1 }, { id: 385, count: 4 }] },
    })),
    // Same Turael bat assignment, stats, sword and total runes after two Camelot casts.
    // Isolate the cost of leaving the next cast in the bank.
    ...(['carried', 'banked'] as const).map((stock): BenchCase => {
      const runes = [{ id: 563, count: 13 }, { id: 556, count: 65 }];
      return { key: 'extra:slayer-bats-' + stock, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
        scriptArgs: ['2', 'CAP=950'], timeoutMs: 60_000,
        pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=bats credited=1 xp=320'),
        output: /Slayer .*"ticks":(\d+)/,
        presetConfig: { position: { x: 2931, z: 3536, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 90, Hitpoints: 99, Prayer: 47, Magic: 62, Slayer: 1 },
          varps: { 394: 12, 395: 8 }, equipment: [{ id: 1329, count: 1, slot: 3 }],
          inventory: [{ id: 4155, count: 1 }, { id: 995, count: 15000 }, { id: 329, count: 1 }, ...(stock === 'carried' ? runes : [])],
          bank: stock === 'banked' ? [{ id: 556, count: 73 }, { id: 563, count: 13 }] : [{ id: 556, count: 8 }] } };
    }),
    // Resume at the last observed tile of the master's rat assignment. Require actual server XP.
    { key: 'extra:slayer-port-sarim-rats', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['2', 'CAP=800'], timeoutMs: 60_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=rats credited=[1-9]\d* xp=[1-9]\d*/.test(s) && /"level":2\b/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2934, z: 3535, level: 0 }, skills: { Attack: 75, Strength: 75, Defence: 70, Hitpoints: 75, Prayer: 60, Slayer: 1 },
        varps: { 394: 18, 395: 3 }, inventory: [{ id: 4155, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 1 }],
        equipment: [{ id: 1333, count: 1, slot: 3 }] } },
    // A fresh task from Turael with no Ardougne quest flags. Credit and climb out of the dungeon.
    { key: 'extra:slayer-edgeville-zombies', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['2', 'CAP=1200'], timeoutMs: 80_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=zombies credited=1 xp=[1-9]\d*/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2929, z: 3534, level: 0 }, skills: { Attack: 75, Strength: 75, Defence: 70, Hitpoints: 75, Prayer: 60, Slayer: 1 },
        varps: { 394: 12, 395: 10 }, inventory: [{ id: 4155, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 1 }],
        equipment: [{ id: 1333, count: 1, slot: 3 }] } },
    // Begin without a rope or pass. Completion includes leaving the burrow and crossing back north.
    ...([['bats', 8], ['kalphite', 53], ['skeletons', 11], ['cave crawlers', 37]] as const).map(([name, target]): BenchCase => ({
      key: 'extra:slayer-crossing-' + name.replace(' ', '-'), script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [target === 37 ? '11' : '2', 'CAP=2500'], timeoutMs: 80_000,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=' + name + ' credited=1 ') && /"level":(?:[2-9]|\d{2})\b/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 75, Strength: 75, Defence: 70, Hitpoints: 75, Prayer: 60, Slayer: target === 37 ? 10 : 1 },
        varps: { 394: 12, 395: target }, bank: [{ id: 4155, count: 1 }, { id: 1333, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 6 },
          ...(target === 37 ? [{ id: 175, count: 2 }] : [])] },
    })),
    // Start with the gem at Turael, the route's mithril scimitar and no teleport stock.
    // Level thresholds force the last kill even on a maximum roll. A first kill cannot pass.
    ...([['bears', 13, 41, 49, 13500], ['wolves', 9, 57, 64, 34500], ['skeletons', 11, 35, 45, 12000]] as const).map(([name, task, from, target, xp]): BenchCase => ({
      key: 'extra:slayer-full-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=4800'], timeoutMs: 100_000,
      pass: (s: string) => ok(s) && s.split(/\r?\n/).includes('MILESTONE slayer task=' + name + ' credited=50 xp=' + xp) &&
        s.includes('"level":' + target + ','),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2931, z: 3536, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 90, Hitpoints: 99, Prayer: 47, Magic: 62, Slayer: from },
        // com_mode 2 is the mithril scimitar's controlled lunge on entry from the quest chain.
        varps: { 43: 2, 394: 50, 395: task }, equipment: [{ id: 1329, count: 1, slot: 3 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 15000 }, { id: 329, count: 1 }] },
    })),
    // The strong camps (slayer-training.ts STRONG_SLAYER_CAMPS) from Vannaka with 30 kills left. The target level needs
    // the last kill. The weak camp's 27 spiders took 402 ticks for 1,020 XP from the same start.
    ...([['spiders', 4, 21, 42, 15000], ['birds', 5, 1, 34, 10200]] as const).map(([name, task, from, target, xp]): BenchCase => ({
      key: 'extra:slayer-strong-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=4800'], timeoutMs: 100_000,
      pass: (s: string) => ok(s) && s.split(/\r?\n/).includes('MILESTONE slayer task=' + name + ' credited=30 xp=' + xp),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3145, z: 9914, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: from },
        varps: { 43: 1, 394: 30, 395: task }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 563, count: 20 }, { id: 556, count: 100 }] },
    })),
    // Hellhounds from inside the Taverley camp. The plain case is one player alone and needs all 31 kills. It resumes
    // in the camp with no antipoison, so it must not leave for one. -crowd puts ten
    // players in each count (slayer-crowd.ts crowdLeaves) with the 34 kills of the live stop, so the worker takes a
    // new task: a camp allows no logout. -crowd-leaves starts at Vannaka and has nobody after the first count: the
    // worker logs in again and keeps the task. -shelf starts at Vannaka with no dose, and the shelf of Jiminua is empty: the worker
    // waits logged out for one restock and buys then.
    ...([['', 31, 51, ''], ['-crowd', 34, 10, '10'], ['-crowd-leaves', 31, 51, '10,0'], ['-shelf', 31, 51, '']] as const).map(([name, left, target, crowd]): BenchCase => ({
      key: 'extra:slayer-hellhounds' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=4800', ...(crowd ? ['CROWD=hellhounds:' + crowd] : [])], timeoutMs: 120_000, ...(name === '-shelf' ? { offlineWait: true, engineEnv: { SIM_LIVE_SHELVES: 'junglestore:175:0' } } : {}),
      pass: (s: string) => ok(s) && (name !== '-shelf' || /SLAYER_SHELF_WAIT .*"waited":true[\s\S]*SHOP_BUY .*"id":175,/.test(s)) && (name !== '-crowd-leaves' || /SLAYER_CROWD_WAIT .*"end":"clear","looks":3,"others":0/.test(s)) && (name === '-crowd'
        ? /MILESTONE slayer skip=hellhounds left=34 others=10/.test(s) && !/SLAYER_CROWD_WAIT/.test(s) && !/slayer task=hellhounds/.test(s)
        : s.split(/\r?\n/).includes('MILESTONE slayer task=hellhounds credited=31 xp=35960')),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: name === '-crowd-leaves' || name === '-shelf' ? { x: 3145, z: 9914, level: 0 } : { x: 2868, z: 9833, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 394: left, 395: 31 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }],
        bank: [...(name === '-shelf' ? [] : [{ id: 175, count: 4 }]), { id: 329, count: 40 }] },
    })),
    // Hellhounds from the ladder at Taverley with the Prayer points that the task before left. The corridor to the camp passes
    // black demons, and a walk plan keeps out of their ground while the account has no point for Protect from Melee. The way in
    // takes 20 points, so a start with 25 has to refill first. -on-foot has no teleport runes: it leaves the camp for an altar
    // through the corridor and comes back.
    ...([['99', 99, 4], ['25', 25, 4], ['0', 0, 4], ['on-foot', 99, 31]] as const).map(([name, points, hounds]): BenchCase => ({
      key: 'extra:slayer-hellhounds-prayer-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [hounds === 4 ? '22' : '51', 'CAP=' + (hounds === 4 ? 2500 : 6000)], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && new RegExp(`MILESTONE slayer task=hellhounds credited=${hounds} `).test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2884, z: 3394, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Slayer: 1 },
        current: { Prayer: points }, varps: { 43: 1, 394: hounds, 395: 31 },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 4485 }, { id: 329, count: 6 }, { id: 177, count: 1 },
          ...(name === 'on-foot' ? [] : [{ id: 563, count: 91 }, { id: 556, count: 421 }, { id: 555, count: 51 }, { id: 557, count: 51 }])],
        bank: [{ id: 333, count: 20 }, { id: 175, count: 4 }] },
    })),
    // About 150 hellhounds from inside the camp, with several altar trips: the priest gown (6 Prayer bonus) against the monk's
    // robes (11). The ticks of the pair are the price of the robes that Scorpion Catcher takes (passing-stops.ts monkRobesStop).
    ...([['gown', 426, 428], ['monk', 544, 542]] as const).map(([name, body, legs]): BenchCase => ({
      key: 'extra:slayer-robes-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['68', 'CAP=20000'], timeoutMs: 480_000, pass: ok,
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2868, z: 9833, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 80, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 394: 200, 395: 31 }, equipment: [{ id: 4587, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: body, count: 1, slot: 4 }, { id: legs, count: 1, slot: 7 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 563, count: 60 }, { id: 556, count: 400 }, { id: 555, count: 60 }, { id: 557, count: 60 }],
        bank: [{ id: 175, count: 4 }, { id: 329, count: 100 }] },
    })),
    // Four hellhounds with no fish in the pack or the bank, and the coins in the bank: six meals from Alfonse come first.
    { key: 'extra:slayer-buys-meals', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['22', 'CAP=3500'], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && /^SLAYER_MEALS \{"bought":6,/m.test(s) && /MILESTONE slayer task=hellhounds credited=4 /.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2616, z: 3332, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 165: 30, 394: 4, 395: 31 },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 200 }, { id: 177, count: 1 }, { id: 563, count: 91 }, { id: 556, count: 421 }, { id: 555, count: 51 }, { id: 557, count: 51 }],
        bank: [{ id: 995, count: 4000 }, { id: 175, count: 4 }] } },
    // Four fire giants through the double gate in front of the raft (2513,3494), which is shut in a fresh world. -west starts beside
    // the raft with no rope: it teleports out, buys one from Arhein and comes back to the gate from far away.
    ...([['east', 2528], ['west', 2511]] as const).map(([side, x]): BenchCase => ({
      key: 'extra:slayer-raft-gate-' + side, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['22', 'CAP=2400'], timeoutMs: 90_000,
      pass: (s: string) => ok(s) && !/Waterfall raft failed/.test(s) && /MILESTONE slayer task=fire giants credited=4 /.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"fire giants","ticks":(\d+)/,
      presetConfig: { position: { x, z: 3494, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 65: 10, 394: 4, 395: 16 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 295, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 4485 }, { id: 385, count: 10 }, { id: 563, count: 91 }, { id: 556, count: 421 }, { id: 555, count: 51 }, { id: 557, count: 51 },
          ...(side === 'east' ? [{ id: 954, count: 1 }] : [])],
        bank: [{ id: 954, count: 2 }, { id: 385, count: 20 }] },
    })),
    // No fish in the pack or the bank and too few coins for Alfonse: the knights of Ardougne pay the meals.
    { key: 'extra:slayer-no-food-no-coins', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['22', 'CAP=4500'], timeoutMs: 120_000, bankSeen: true,
      pass: (s: string) => ok(s) && /^SLAYER_PURSE \{"before":900,/m.test(s) && /^SLAYER_MEALS \{"bought":6,/m.test(s) && /MILESTONE slayer task=hellhounds credited=4 /.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2616, z: 3332, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Thieving: 99, Slayer: 1 },
        varps: { 43: 1, 165: 30, 394: 4, 395: 31 },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 900 }, { id: 177, count: 1 }, { id: 563, count: 91 }, { id: 556, count: 421 }, { id: 555, count: 51 }, { id: 557, count: 51 }],
        bank: [{ id: 175, count: 4 }] } },
    // Ten fire giants from inside the Waterfall dungeon: the seven-giant east room feeds the task without a wait.
    { key: 'extra:slayer-fire-giants-east', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['35', 'CAP=2400'], timeoutMs: 90_000,
      pass: (s: string) => ok(s) && /SLAYER_TASK_START \{"task":"fire giants","left":10,"site":\[2577,9893\]/.test(s) && /MILESTONE slayer task=fire giants credited=10 /.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"fire giants","ticks":(\d+)/,
      presetConfig: { position: { x: 2575, z: 9863, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 65: 10, 394: 10, 395: 16 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 295, count: 1 }, { id: 954, count: 1 }, { id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }],
        bank: [{ id: 329, count: 40 }] } },
    // 40 fire giants with 45 of 60 Hitpoints, two salmon and no fish in the bank: the account leaves for Alfonse in Brimhaven before
    // the HP floor takes the session, and goes on with the same task.
    { key: 'extra:slayer-fire-giants-dry', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['62', 'CAP=9000'], timeoutMs: 180_000, bankSeen: true,
      pass: (s: string) => ok(s) && /^SLAYER_FOOD_TRIP /m.test(s) && /^SLAYER_MEALS \{"bought":6,/m.test(s) && (s.match(/SLAYER_TASK_START \{"task":"fire giants"/g) ?? []).length >= 2,
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2575, z: 9863, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 40, Hitpoints: 60, Prayer: 60, Magic: 99, Agility: 99, Slayer: 41 }, current: { Hitpoints: 45 },
        varps: { 43: 1, 65: 10, 165: 30, 394: 40, 395: 16 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 295, count: 1 }, { id: 954, count: 1 }, { id: 995, count: 5200 }, { id: 329, count: 2 }, { id: 563, count: 30 }, { id: 556, count: 150 }, { id: 555, count: 20 }, { id: 557, count: 20 }],
        bank: [{ id: 175, count: 1 }] } },
    // A login beside the lesser demons of an open task: they attack while the gem page opens, and the prayer flicks start.
    { key: 'extra:slayer-resume-under-attack', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['35', 'CAP=1500'], timeoutMs: 90_000,
      pass: (s: string) => ok(s) && /^SLAYER_RESUME at camp/m.test(s) && /MILESTONE slayer task=lesser demons credited=[23] /.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"lesser demons","ticks":(\d+)/,
      presetConfig: { position: { x: 2837, z: 9556, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 34 },
        varps: { 43: 1, 65: 10, 394: 3, 395: 28 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }],
        bank: [{ id: 329, count: 40 }] } },
    // One task from the master who gives it, with the first SLAYER_TASK_TICKS line as the result: the walk to the camp and all
    // kills. The target level is above the XP of the task, so a next task follows.
    ...([['rats', 3, 22, 16, 2931, 3536], ['ghosts', 12, 30, 33, 2931, 3536], ['blue-dragons', 25, 30, 50, 3145, 9914]] as const).map(([name, task, left, target, x, z]): BenchCase => ({
      key: 'extra:slayer-site-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=9000'], timeoutMs: 180_000,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=' + name.replace('-', ' ') + ' credited=' + left + ' '),
      output: /SLAYER_TASK_TICKS \{"task":"[a-z ]+","ticks":(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 394: left, 395: task }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 9000 }, { id: 329, count: 6 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 40 }, { id: 557, count: 40 }],
        bank: [{ id: 175, count: 6 }, { id: 329, count: 60 }] },
    })),
    // A resumed assignment from Varrock East with the key and shield in the bank. Stop at the first Slayer credit
    // to include the bank visits, journey and one kill without rolling a different second task.
    ...([['blue dragons', 25, 500], ['black demons', 30, 1570], ['hellhounds', 31, 1160]] as const).map(([name, task, xp]): BenchCase => ({
      key: 'extra:slayer-bank-taverley-' + name.replace(' ', '-'), script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['2', 'CAP=2500'], timeoutMs: 90_000,
      pass: s => ok(s) && s.split(/\r?\n/).includes('MILESTONE slayer task=' + name + ' credited=1 xp=' + xp) && !s.includes('HP_FLOOR escape'),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3253, z: 3420, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 394: 60, 395: task }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }],
        bank: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 1540, count: 1 }, { id: 995, count: 9000 },
          { id: 175, count: 3 }, { id: 329, count: 30 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 40 }] },
    })),
    // Five hellhounds with a poison that runs since before the login, so the client shows no onset message. It takes about 55 HP.
    // The run must leave the chambers by teleport, take a dose and food at the bank, and end with no poison (slayerHandOver).
    { key: 'extra:slayer-hand-over-poison', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['22', 'CAP=1500'], timeoutMs: 90_000,
      pass: (s: string) => ok(s) && /^SLAYER_HAND_OVER \{"ok":true,"teleport":true,.*"poisoned":false,"taken":\[\{"id":179,/m.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2860, z: 9845, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Slayer: 1 },
        varps: { 43: 1, 102: 30, 394: 5, 395: 31 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }, { id: 1731, count: 1, slot: 2 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 9000 }, { id: 333, count: 2 }, { id: 563, count: 3 }, { id: 556, count: 15 }, { id: 554, count: 5 }],
        bank: [{ id: 179, count: 2 }, { id: 329, count: 30 }] } },
    // One roll of 60 kills from Chaeldar at the Slayer level that the monster needs, one camp each.
    // The first SLAYER_TASK_TICKS line prices the camp against a skip (SLAYER_SKIP_LOSS). Monkeys come from Turael. The goal is
    // a little above the XP of the task, so the way back to a master is played too. `FIGHT_TICKS` gives the ticks between kills.
    // The infernal mages start at their camp: away from it, the run takes that task to Turael (SLAYER_SKIP_MARGIN). They prove
    // Protect from Magic.
    ...([['infernal mages', 40, 60, 48, 60], ['black demons', 30, 60, 63, 74],
      ['cockatrice', 44, 60, 40, 53], ['lesser demons', 28, 60, 45, 62], ['hellhounds', 31, 60, 60, 71], ['bloodveld', 48, 60, 50, 67], ['monkeys', 1, 40, 1, 18]] as const).map(([name, task, left, from, target]): BenchCase => ({
      key: 'extra:slayer-site-' + name.replace(' ', '-'), script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=12000'], timeoutMs: 300_000,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=' + name + ' credited=' + left + ' ') && !/HP_FLOOR escape/.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"[a-z ]+","ticks":(\d+)/,
      presetConfig: { position: task === 40 ? { x: 3440, z: 3565, level: 1 } : { x: task === 1 ? 2931 : 3212, z: task === 1 ? 3536 : 9550, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: from },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 394: left, 395: task },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 15_000 }, { id: 329, count: 6 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 40 }, { id: 557, count: 40 }, { id: 554, count: 40 }],
        bank: [{ id: 175, count: 6 }, { id: 329, count: 60 }, { id: 333, count: 60 }] },
    })),
    // The same with Legends' Quest complete and Prayer 90: the hunt buries the bones (slayer-bones.ts). Blue dragons start at
    // the grown ones and go on at the babies. A grown one gives 1,050 Slayer XP and a baby 500, so the count of grown ones
    // decides whether level 50 comes 1 to 5 kills before the end of the task.
    ...([['blue-dragons', 25, 60, 50, 3145, 9914], ['trolls', 18, 37, 50, 2444, 4430]] as const).map(([name, task, left, target, x, z]): BenchCase => ({
      key: 'extra:slayer-bones-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=9000'], timeoutMs: 240_000,
      pass: (s: string) => ok(s) && Number(s.match(new RegExp('MILESTONE slayer task=' + name.replace('-', ' ') + ' credited=(\\d+) '))?.[1] ?? 0) >= left - 5 && /SLAYER_BONES \{"buried":[1-9]/.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"[a-z ]+","ticks":(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 90, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 394: left, 395: task }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 9000 }, { id: 329, count: 6 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 40 }, { id: 557, count: 40 }],
        bank: [{ id: 175, count: 6 }, { id: 329, count: 60 }] },
    })),
    // Runecraft with no bank: Cromperty to the essence mine, Falador Teleport to the Body ruins, Ardougne Teleport back. Four
    // trips of 24 essence from the Ardougne landing tile, against 175 ticks a trip on paper.
    { key: 'extra:rc-body-teleport-loop', script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['99', 'MAX_TRIPS=4', 'CAP=2000'], timeoutMs: 240_000,
      presetConfig: {
        position: { x: 2661, z: 3301, level: 0 },
        varps: { 63: 6, 101: 1, 165: 30, 281: 1000 },
        skills: { Runecraft: 54, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99, Mining: 99, Attack: 99 },
        inventory: [{ id: 1446, count: 1 }, { id: 563, count: 12 }, { id: 556, count: 12 }, { id: 555, count: 12 }],
        equipment: [{ id: 1275, count: 1, slot: 3 }],
      },
      pass: s => {
        const receipt = s.match(/^RESULT ok rc-body-loop (.+)$/m)?.[1];
        if (!ok(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.trips === 4 && r.essence === 96 && r.xp === 18_000 && r.ticks <= 800;
      } },
    // The same loop as the whole Runecraft row, with the runes of one Magic Guild visit: 36 laws reach level 54, and one
    // batch at the Law altar pays the rest. The second case starts with no law, as a run that stopped at the end of its laws.
    ...([['', 1, 36, 46_000, 1], ['-law-batch', 95, 0, 12_000, 1], ['-no-laws', 20, 0, 46_000, 2]] as const).map(([name, runecraft, laws, cap, batches]): BenchCase => ({
      key: 'extra:rc-body-loop-99' + name, script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['99', `CAP=${cap}`, 'KEEP_LAWS=100'], timeoutMs: 900_000,
      output: /"totalTicks":(\d+)/,
      pass: s => ok(s) && s.includes(`"batches":${batches}`),
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        varps: { 63: 6, 101: 1, 165: 30, 281: 1000 },
        skills: { Runecraft: runecraft, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99, Mining: 99, Attack: 99 },
        bank: [{ id: 1446, count: 1 }, { id: 1438, count: 1 }, { id: 1458, count: 1 }, { id: 1275, count: 1 }, { id: 556, count: 620 }, { id: 555, count: 40 }, { id: 1383, count: 1 },
          ...(laws ? [{ id: 563, count: laws }] : [])],
      } })),
    // The air runes end late in the loop: a small batch at the Air altar gives those of the trips that are left.
    { key: 'extra:rc-body-loop-99-airs-end', solo: true, script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['99', 'CAP=12000', 'KEEP_LAWS=100'], timeoutMs: 400_000,
      output: /"totalTicks":(\d+)/, pass: s => ok(s) && /RUNE_LOOP_BATCH .*"altar":"air"/.test(s),
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 }, varps: { 63: 6, 101: 1, 165: 30, 281: 1000 },
        skills: { Runecraft: 98, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99, Mining: 99, Attack: 99 },
        bank: [{ id: 1446, count: 1 }, { id: 1438, count: 1 }, { id: 1458, count: 1 }, { id: 1275, count: 1 }, { id: 556, count: 2 }, { id: 555, count: 20 }, { id: 1383, count: 1 }, { id: 563, count: 208 }],
      } },
    // Mining 40 cannot use the rune pickaxe of the bank: the loop takes the adamant one.
    { key: 'extra:rc-body-loop-mining-40', solo: true, script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['99', 'CAP=12000', 'KEEP_LAWS=100'], timeoutMs: 400_000,
      output: /"totalTicks":(\d+)/, pass: s => ok(s),
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 }, varps: { 63: 6, 101: 1, 165: 30, 281: 1000 },
        skills: { Runecraft: 98, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99, Mining: 40, Attack: 99 },
        bank: [{ id: 1446, count: 1 }, { id: 1438, count: 1 }, { id: 1458, count: 1 }, { id: 1275, count: 1 }, { id: 1271, count: 1 }, { id: 556, count: 200 }, { id: 555, count: 20 }, { id: 1383, count: 1 }, { id: 563, count: 208 }],
      } },
    // The Magic Guild shelf was empty, and the laws end inside the Air altar at Runecraft 19: the bank batches come from Varrock.
    { key: 'extra:rc-body-loop-99-laws-end', script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['99', 'CAP=48000', 'KEEP_LAWS=100'], timeoutMs: 900_000,
      output: /"totalTicks":(\d+)/, pass: s => ok(s) && /RUNE_LOOP_BATCH .*"site":"aubury"/.test(s),
      presetConfig: {
        position: { x: 2843, z: 4832, level: 0 },
        varps: { 63: 6, 101: 1, 165: 30, 281: 1000 },
        skills: { Runecraft: 19, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99, Mining: 99, Attack: 99 },
        equipment: [{ id: 1383, count: 1, slot: 3 }],
        inventory: [{ id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1446, count: 1 }, { id: 556, count: 640 }],
        bank: [{ id: 1458, count: 1 }, { id: 555, count: 32 }],
      } },
    // A restarted loop with laws for its own trips and none for the rows after it: it ends the trip that is under way, and
    // one batch makes the 100 laws.
    ...([['-top-up', 100, 1], ['-top-up-none', 0, 0]] as const).map(([name, keep, batches]): BenchCase => ({
      key: 'extra:rc-body-loop-99' + name, script: 'scripts/route/rc-body-loop.ts', preset: 'fresh_lumbridge', scriptArgs: ['99', 'CAP=14000', `KEEP_LAWS=${keep}`], timeoutMs: 400_000,
      output: /"totalTicks":(\d+)/,
      pass: s => ok(s) && s.includes(`"batches":${batches}`) && Number([...s.matchAll(/^RUNE_LOOP_TRIP .*"laws":(\d+)/gm)].at(-1)?.[1] ?? 0) >= keep,
      presetConfig: {
        position: { x: 2965, z: 3378, level: 0 },
        varps: { 63: 6, 101: 1, 165: 30, 281: 1000 },
        skills: { Runecraft: 95, Hitpoints: 99, Defence: 99, Agility: 99, Magic: 99, Mining: 99, Attack: 99 },
        equipment: [{ id: 1383, count: 1, slot: 3 }],
        inventory: [{ id: 1275, count: 1 }, { id: 1446, count: 1 }, { id: 563, count: 162 }, { id: 556, count: 300 }, ...Array.from({ length: 24 }, () => ({ id: 1436, count: 1 }))],
        bank: [{ id: 1458, count: 1 }, { id: 555, count: 40 }],
      } })),
    // Prayer on the respawning bones of the Wilderness bone yard, from the end of a Slayer run at Varrock East Bank.
    { key: 'extra:bone-yard-prayer', script: 'scripts/route/bone-yard.ts', preset: 'fresh_lumbridge', scriptArgs: ['98', 'CAP=6000'], timeoutMs: 240_000,
      pass: (s: string) => ok(s) && /"stop":"target"/.test(s), output: /RESULT .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3253, z: 3420, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 97, Magic: 99, Agility: 99 },
        equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }],
        bank: [{ id: 329, count: 60 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 554, count: 40 }] } },
    // Nine dragon bones at the Ectofuntus after Shades of Mort'ton, with the Prayer XP, the pots and the buckets that hosted run
    // 52378149396 has there (seed 7), and the teleport out. Then a stop in the cellar, and an account with few pots.
    ...([
      ['', 3488, 3295, 51_608, 4, 6, [[995, 400], [563, 1], [556, 3], [554, 1]]],  ['-no-coins', 3488, 3295, 51_608, 4, 6, []],
      // A camp of one kill less than seed 9: the ninth bone.
      ['-nine', 3440, 9896, 58_808, 4, 6, []],
      ['-in-cellar', 3683, 9888, 20_000, 0, 0, [[536, 3], [1931, 2], [1925, 1], [4286, 2], [563, 1], [556, 3], [554, 1]]],
    ] as const).map(([name, x, z, short, pots, buckets, inventory]): BenchCase => ({
      key: `extra:ectofuntus-bones${name}`, solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 300_000,
      scriptArgs: [`scripts/route/ectofuntus.ts 99 PENDING_XP=${xpForLevel(99) - xpForLevel(90) - short}`, 'scripts/route/morytania-prep.ts exit'],
      pass: (s: string) => /^RESULT ok chain rounds=1 ok=2 failed=0$/m.test(s) && /RESULT ok ectofuntus .*"stop":"target"/.test(s) && s.includes('"exited":true,"tele":true'),
      output: /RESULT ok ectofuntus .*"ticks":(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 90, Magic: 99, Agility: 99 }, varps: { 302: 61, 307: 5, 339: 85 },
        equipment: [{ id: 1333, count: 1, slot: 3 }],
        inventory: inventory.flatMap(([id, count]) => ([536, 1931, 1925, 4286].includes(id) ? Array.from({ length: count }, () => ({ id, count: 1 })) : [{ id, count }])),
        bank: [{ id: 995, count: 20_000 }, { id: 536, count: 9 }, { id: 563, count: 10 }, { id: 556, count: 40 }, { id: 554, count: 40 }, ...(pots ? [{ id: 1931, count: pots }, { id: 1925, count: buckets }] : [])] },
    })),
    // Herblore on the Rogue's Purse wall of the Pothole cave: 69,087 XP (1,106 herbs) from the cave entrance, with the way
    // to the wall and out of the cave in the ticks. The second case has a combat level that the jogres of the cave hunt.
    ...([['', PURSE_SKILLS], ['-low-combat', PURSE_LOW_COMBAT]] as const).map(([name, skills]): BenchCase => ({
      key: `extra:herb-purse${name}`, script: 'scripts/route/herb-purse.ts', preset: 'fresh_lumbridge', scriptArgs: ['76', 'CAP=2500'], timeoutMs: 240_000,
      pass: (s: string) => ok(s) && Number(/^RESULT ok herb-purse .*"xpPerTick":([\d.]+)/m.exec(s)?.[1] ?? 0) >= 57, output: /RESULT .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2831, z: 9520, level: 0 }, skills: { ...skills, Herblore: 70 }, varps: { 80: 4, 175: 12 },
        equipment: [{ id: 1333, count: 1, slot: 3 }], inventory: [] } })),
    // The whole way with a full pack: from the Ardougne bank, and from the Legends' Guild, where the row before it ends,
    // with the teleport out of the cave. The second case is the whole row, Herblore 70 to 99.
    ...([['travel', 2655, 3283, 71, 3000], ['legends', 2728, 3348, 99, 20_000]] as const).map(([name, x, z, level, cap]): BenchCase => ({
      key: `extra:herb-purse-${name}`, script: 'scripts/route/herb-purse.ts', preset: 'fresh_lumbridge', scriptArgs: [`TARGET_LEVEL=${level}`, `CAP=${cap}`], timeoutMs: 900_000,
      pass: (s: string) => ok(s) && /"stop":"target"/.test(s), output: /RESULT .*"ticks":(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { ...PURSE_SKILLS, Herblore: 70 }, varps: { 80: 4, 175: 12 },
        inventory: Array.from({ length: 28 }, () => ({ id: 1511, count: 1 })), bank: [{ id: 995, count: 25_000 }, ...PURSE_EXIT_RUNES] },
    })),
    // The starts of a run that stopped on the way: at the wall with purses in the pack, in the cave with a full pack, at the
    // Brimhaven boat, and in the cave at the Rogue's Purse stage of Jungle Potion.
    ...([
      ['wall', 2869, 9517, 12, [...[1533, 1533, 1534, 1533, 1534].map(id => ({ id, count: 1 })), { id: 995, count: 30 }, ...PURSE_EXIT_RUNES]],
      ['full', 2831, 9520, 12, [...Array.from({ length: 27 }, () => ({ id: 1511, count: 1 })), { id: 995, count: 60 }]],
      ['boat', 2772, 3225, 12, [{ id: 995, count: 30 }]],
      ['stage', 2831, 9520, 9, []],
    ] as const).map(([name, x, z, stage, inventory]): BenchCase => ({
      key: `extra:herb-purse-from-${name}`, script: 'scripts/route/herb-purse.ts', preset: 'fresh_lumbridge', scriptArgs: ['71', 'CAP=3000', 'EXIT=falador'], timeoutMs: 240_000,
      pass: (s: string) => ok(s) && /"stop":"target"/.test(s), output: /RESULT .*"ticks":(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { ...PURSE_SKILLS, Herblore: 70 }, varps: { 80: 4, 175: stage }, inventory: [...inventory],
        bank: [{ id: 995, count: 25_000 }, ...PURSE_EXIT_RUNES] },
    })),
    // The Iron Man Herblore board: an account with combat 3 and 10 Hitpoints after Jungle Potion. The first case is the
    // loop at the wall alone to 99, the second one is the way through the cave of the jogres.
    ...([['new-wall', 2850, 9478, 43, 99], ['new-way', 2824, 3120, 43, 45]] as const).map(([name, x, z, herblore, level]): BenchCase => ({
      key: `extra:herb-purse-${name}`, script: 'scripts/route/herb-purse.ts', preset: 'fresh_lumbridge', scriptArgs: [`TARGET_LEVEL=${level}`, 'CAP=19000', 'EXIT=stay'], timeoutMs: 900_000, solo: true,
      pass: (s: string) => ok(s) && /"stop":"target"/.test(s), output: /RESULT .*"ticks":(\d+)/,
      presetConfig: { position: { x, z, level: 0 }, skills: { Herblore: herblore }, varps: { 80: 4, 175: 12 }, inventory: [{ id: 995, count: 60 }] },
    })),
    // A troll task from Chaeldar with no law runes, as live NotHaggis had it: the camp is reached on foot from Burthorpe.
    // The target is above the XP of the task, so the way back to a master is part of the ticks.
    ...([['', 57, 57], ['-short', 5, 26], ['-arena', 5, 26]] as const).map(([name, left, target]): BenchCase => ({
      key: 'extra:slayer-trolls-on-foot' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=9000'], timeoutMs: 240_000,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=trolls credited=' + left + ' '),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: name === '-arena' ? { x: 2901, z: 3618, level: 0 } : { x: 2444, z: 4430, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 394: left, 395: 18 },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 15_000 }, { id: 329, count: 6 }, { id: 556, count: 146 }, { id: 555, count: 42 }],
        bank: [{ id: 175, count: 6 }, { id: 329, count: 60 }] },
    })),
    // The task ends with 64 Hitpoints and no food, and the laws are in the bank: the way out passes the Thrower Trolls on foot.
    {
      key: 'extra:slayer-trolls-hungry-exit', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['26', 'CAP=9000'], timeoutMs: 240_000, bankSeen: true,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=trolls credited=1 '),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2842, z: 3682, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        current: { Hitpoints: 60 }, varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 394: 1, 395: 18 },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 15_000 }, { id: 556, count: 146 }, { id: 555, count: 42 }],
        bank: [{ id: 175, count: 6 }, { id: 329, count: 60 }, { id: 563, count: 52 }] },
    },
    // Dagannoths below the lighthouse from Vannaka with a live-sized 47 kills left, after Horror from the Deep. The bank holds
    // salmon as DeadHaggis's does. -trout has the weakest food, so the pack runs out and refills at Seers Bank. -resume logs
    // in inside the cavern. -next takes the last kill and then a new task. -ladders does that with no teleport runes.
    // -long is a whole task of 82 with the poisoned dagger, to the XP of about 63 kills: it measures XP a tick with the food trips.
    // -lean has the least food that keeps the task (dagannothFoodEnough): 37 trout for 47 kills.
    ...([['', 47, 50, 329, 137], ['-trout', 47, 50, 333, 137], ['-lean', 47, 50, 333, 37], ['-long', 82, 57, 329, 137], ['-resume', 8, 30, 329, 137], ['-next', 1, 33, 329, 137], ['-ladders', 1, 33, 329, 137]] as const)
      .map(([name, left, target, food, fish]): BenchCase => ({
      key: 'extra:slayer-dagannoth' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=4800'], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && !/MILESTONE slayer skip=dagannoth|HP_FLOOR escape/.test(s) && /MILESTONE slayer task=dagannoth credited=[1-9]\d* xp=[1-9]\d*/.test(s) &&
        (left > 1 || /MILESTONE slayer task=(?!dagannoth).+ credited=[1-9]/.test(s)),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: name === '-resume' ? { x: 2515, z: 10016, level: 0 } : { x: 3145, z: 9914, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 351: 10 + (15 << 12) + (511 << 16), 394: left, 395: 35 }, equipment: [{ id: name === '-long' ? 1231 : 1333, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 4000 }, ...(name === '-long' ? [175, 1590, 952].map(id => ({ id, count: 1 })) : []),
          ...(name === '-ladders' ? [] : [{ id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }])],
        bank: [{ id: food, count: fish }, { id: 995, count: 20_000 }] },
    })),
    // Turael's maximum roll. No antidotes in the bank. 55 to 58 needs 10,972 XP at 220 per kill.
    ...(['extra:slayer-crawlers-full', 'extra:slayer-crawlers-low-prayer'] as const).map((key): BenchCase => ({
      key, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['58', 'CAP=4500'], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=cave crawlers credited=50 xp=11000\b/.test(s) && /"level":58\b/.test(s) &&
        (!key.endsWith('low-prayer') || /PRAYER_ALTAR_RECHARGE .*"label":"Slayer crawlers".*"before":12,"after":60\b/.test(s)),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { ...(key.endsWith('low-prayer')
        ? { position: { x: 2725, z: 3493, level: 0 }, current: { Prayer: 12 } }
        : { position: { x: 2946, z: 3368, level: 0 } }),
        skills: { Attack: 99, Strength: 99, Defence: 90, Hitpoints: 99, Prayer: 60, Slayer: 55 },
        varps: { 394: 50, 395: 37 }, bank: [{ id: 4155, count: 1 }, { id: 1333, count: 1 }, { id: 995, count: 15_000 }, { id: 385, count: 6 }] },
    })),
    // A Chaeldar crawler task with the poisoned dagger, from Chaeldar, with no antipoison: the way over Jiminua and the doses.
    {
      key: 'extra:slayer-crawlers-chaeldar', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['60', 'CAP=4500'], timeoutMs: 120_000,
      pass: s => ok(s) && /MILESTONE slayer task=cave crawlers credited=58 xp=12760\b/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2446, z: 4434, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Slayer: 57 },
        varps: { 394: 66, 395: 37 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 995, count: 6000 }, { id: 329, count: 6 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }],
        bank: [{ id: 329, count: 60 }] },
    },
    // A hellhound task with no dose and too few coins for one: the spiders of the corridor poison on each way in, so Turael replaces it.
    // The bank holds no coins, and 175 is what the antipoison of a row left on a practice run.
    {
      key: 'extra:slayer-hellhounds-no-coins', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['63', 'CAP=6000'], timeoutMs: 120_000,
      pass: s => ok(s) && /MILESTONE slayer skip=hellhounds left=57/.test(s) && /MILESTONE slayer task=(?!hellhounds)/.test(s) && !/antipoison|stock, cash/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2896, z: 3440, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Slayer: 62 },
        varps: { 43: 1, 394: 57, 395: 31 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 175 }, ...Array.from({ length: 6 }, () => ({ id: 329, count: 1 })), { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 20 }, { id: 557, count: 20 }],
        bank: [{ id: 329, count: 30 }] },
    },
    // No laws: each altar trip leaves on foot and needs a dose for the way out and in. Four doses pay the first way only.
    {
      key: 'extra:slayer-hellhounds-purse', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['70', 'CAP=16000'], timeoutMs: 180_000, bankSeen: true,
      pass: s => ok(s) && /SLAYER_PURSE \{/.test(s) && /MILESTONE slayer task=hellhounds credited=40/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2896, z: 3440, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Thieving: 99, Slayer: 62 },
        varps: { 43: 1, 394: 40, 395: 31 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 720 }, { id: 175, count: 1 }, { id: 179, count: 1 }, ...Array.from({ length: 6 }, () => ({ id: 329, count: 1 }))],
        bank: [{ id: 329, count: 30 }] },
    },
    // 90 laws and the runes of about 6 casts: the state in the middle of a row that bought its air runes once.
    {
      key: 'extra:slayer-hellhounds-low-airs', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['73', 'CAP=24000'], timeoutMs: 240_000, bankSeen: true,
      pass: s => ok(s) && /MILESTONE slayer task=hellhounds credited=65 /.test(s) && !/"altar":"Taverley Druids/.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"hellhounds","ticks":(\d+)/,
      presetConfig: { position: { x: 2896, z: 3440, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Thieving: 99, Slayer: 62 },
        varps: { 43: 1, 394: 65, 395: 31 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 5_210 }, { id: 175, count: 1 }, { id: 175, count: 1 }, ...Array.from({ length: 6 }, () => ({ id: 329, count: 1 })),
          { id: 563, count: 6 }, { id: 556, count: 24 }, { id: 554, count: 40 }, { id: 555, count: 30 }, { id: 557, count: 1 }],
        bank: [{ id: 329, count: 30 }, { id: 563, count: 84 }] },
    },
    // A hellhound task from Chaeldar with one law in the pack and 92 in the bank: the bank comes before the camp, and no altar trip is on foot.
    {
      key: 'extra:slayer-hellhounds-one-law', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['73', 'CAP=24000'], timeoutMs: 240_000, bankSeen: true,
      pass: s => ok(s) && /SLAYER_RELOAD \{"why":"hellhounds","act":"bank"/.test(s) && /MILESTONE slayer task=hellhounds credited=65 /.test(s) && !/"altar":"Taverley Druids/.test(s),
      output: /SLAYER_TASK_TICKS \{"task":"hellhounds","ticks":(\d+)/,
      presetConfig: { position: { x: 2446, z: 4430, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Thieving: 99, Slayer: 62 },
        varps: { 43: 1, 147: 6, 394: 65, 395: 31 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 5_210 }, { id: 175, count: 1 }, { id: 175, count: 1 }, ...Array.from({ length: 6 }, () => ({ id: 329, count: 1 })),
          { id: 563, count: 1 }, { id: 556, count: 49 }, { id: 554, count: 22 }, { id: 555, count: 30 }, { id: 557, count: 30 }],
        bank: [{ id: 329, count: 30 }, { id: 563, count: 92 }, { id: 556, count: 230 }] },
    },
    // Turael does not replace his own cave crawlers, and 100 coins buy no antipoison.
    {
      key: 'extra:slayer-crawlers-no-coins', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['65', 'CAP=9000'], timeoutMs: 120_000, bankSeen: true,
      pass: s => ok(s) && /SLAYER_PURSE \{/.test(s) && /MILESTONE slayer task=cave crawlers credited=50/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2784, z: 9998, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Thieving: 99, Slayer: 62 },
        varps: { 43: 1, 394: 50, 395: 37 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 995, count: 100 }, ...Array.from({ length: 6 }, () => ({ id: 329, count: 1 })), { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 20 }, { id: 557, count: 20 }],
        bank: [{ id: 329, count: 30 }] },
    },
    // Poisoned from the start, one dose, four trout and slow kills: the dose is gone before the last kill, so the account
    // travels to Jiminua poisoned. Without a dose at the shop it does not live to come back. A lucky seed needs no trip.
    {
      key: 'extra:slayer-crawlers-poisoned-trip', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['49', 'CAP=3000'], timeoutMs: 120_000,
      pass: s => ok(s) && /"level":49\b/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2784, z: 9998, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Slayer: 48 },
        current: { Hitpoints: 73 }, varps: { 102: 36, 394: 10, 395: 37 }, equipment: [{ id: 1205, count: 1, slot: 3 }],
        inventory: [{ id: 4155, count: 1 }, { id: 179, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 333, count: 1 })), { id: 995, count: 6000 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }] },
    },
    // The last dose goes at 65 Hitpoints and no food is left. A trip that starts before the next poison keeps the account above 40.
    {
      key: 'extra:slayer-crawlers-last-dose', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['59', 'CAP=6000'], timeoutMs: 120_000, bankSeen: true,
      pass: s => ok(s) && /MILESTONE slayer task=cave crawlers credited=54 /.test(s) && Number(/^EAT_GUARD .*"hp":\[\d+,(\d+),/m.exec(s)?.[1]) >= 40,
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2784, z: 9998, level: 0 }, skills: { Attack: 70, Strength: 70, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Thieving: 99, Slayer: 56 },
        current: { Hitpoints: 66 }, varps: { 43: 1, 102: 36, 394: 54, 395: 37 }, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }],
        inventory: [{ id: 4155, count: 1 }, { id: 1590, count: 1 }, { id: 175, count: 1 }, { id: 329, count: 1 }, { id: 995, count: 4000 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 20 }, { id: 557, count: 20 }] },
    },
    // Public Overall. The helper stages the tradeable kit. Haggis keeps the staff and pebble from Lost City and Waterfall.
    // Only the quest flags relevant to the task pool and camp access are set. Count the handover in the worker time.
    // The key belongs to the player. Price the dusty-key trip separately. Early starts use Waterfall and Witch's House.
    ...([['dagger', 1231], ['whip', 4151], ['key', 4151], ['early', 4151], ['early-key', 4151],
      ['early-dagger', 1231], ['early-light', 1231], ['early-light-key', 1231],
      ['plan', 4151], ['plan-key', 4151], ['plan-dagger', 1231], ['plan-light', 1231], ['plan-light-key', 1231],
      ['join', 4151], ['join-cash', 4151], ['join-light', 1231]] as const).flatMap(([name, weapon]): BenchCase[] => {
      const join = name.startsWith('join');
      const fight: BenchCase = {
      key: 'extra:slayer-haggis-' + name, script: join ? 'scripts/chain.ts' : 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: join ? ['scripts/aio-quester.ts dusty-key', 'scripts/route/slayer-training.ts 99 CAP=150000'] : ['99', 'CAP=150000'], timeoutMs: 900_000,
      pass: s => ok(s) && (!join || (s.includes('dustyKey=1') && s.includes('ok=2 failed=0'))) &&
        s.includes('"level":99') && s.includes('"levels":{"Attack":99,"Strength":99,"Defence":99,"Hitpoints":99}'),
      ...(!join ? { output: /Slayer .*"ticks":(\d+)/ } : {}),
      presetConfig: { position: { x: 3253, z: 3420, level: 0 },
        skills: name.startsWith('early')
          ? { Attack: 83, Strength: 83, Defence: 1, Hitpoints: 72, Prayer: 99, Magic: 45, Ranged: 1, Agility: 55, Slayer: 1 }
          : { Attack: 99, Strength: 99, Defence: 80, Hitpoints: 90, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 65: 10, 147: 6 },
        ...(join || name.startsWith('plan') ? SLAYER_AFTER_LOST_CITY : {}),
        ...(join ? { inventory: keyTripPack() } : {}),
        equipment: [{ id: weapon, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }],
        // The saved quest balance in run 52077298185 permits a spear purchase. The isolated kit alone cannot.
        bank: [{ id: 995, count: name === 'join-cash' ? 38630 : 15000 }, { id: 772, count: 1 }, { id: 294, count: 1 },
          ...(name.endsWith('key') ? [{ id: 1590, count: 1 }] : []),
          ...(join || name.endsWith('key') ? [{ id: 1540, count: 1 }] : []),
          { id: 563, count: 120 }, { id: 556, count: 600 }, { id: 555, count: 120 }, { id: 557, count: 120 }, { id: 554, count: 120 },
          { id: 385, count: 60 }, { id: 145, count: 24 },
          ...(name.includes('-light') ? [{ id: 157, count: 6 }, { id: 2440, count: 5 }] : [{ id: 157, count: 24 }, { id: 3853, count: 8 }])] },
      };
      if (name !== 'plan-light') return [fight];
      // Entrana forbids weapons. Leave the dagger and amulet in the bank and earn the staff on this save.
      const kit = fight.presetConfig!;
      return [fight, {
        key: 'extra:slayer-haggis-lost-city-light', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
        scriptArgs: ['scripts/aio-quester.ts zanaris', 'scripts/route/slayer-training.ts 99 CAP=150000'], timeoutMs: 900_000,
        pass: s => fight.pass(s) && /RESULT ok qp=3 zombies=.*died=false/.test(s) && s.includes('ok=2 failed=0') && !s.includes('LOST_CITY_EXIT failed'),
        presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: kit.skills,
          varps: { ...kit.varps, 101: 18, 147: 0 }, inventory: PRESETS.quest_zanaris!.inventory,
          bank: [...kit.bank!.filter(i => i.id !== 772), ...kit.equipment!.map(({ id, count }) => ({ id, count }))] },
      }];
    }),
    ...(['whip', 'dagger'] as const).map((weapon): BenchCase => {
      const whip = weapon === 'whip';
      const scriptArgs = [
        'scripts/measure/haggis-stage-seq.ts deliver-' + weapon + ' {bot:b}',
        'scripts/aio-quester.ts zanaris',
        ...(whip ? ['scripts/measure/haggis-stage-seq.ts key-pack', 'scripts/aio-quester.ts dusty-key'] : []),
        'scripts/route/slayer-training.ts 99 CAP=150000',
      ];
      return {
        key: 'extra:slayer-haggis-delivery-' + weapon, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
        scriptArgs, timeoutMs: 900_000,
        presetConfig: { ...SLAYER_AFTER_LOST_CITY, varps: { ...SLAYER_AFTER_LOST_CITY.varps, 101: 18, 147: 0 },
          bank: [{ id: 294, count: 1 }] },
        companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: {
          position: { x: 3253, z: 3421, level: 0 }, inventory: slayerDelivery(whip).offer } }],
        pass: s => s.includes('RESULT ok delivery-' + weapon) && s.includes('ok=' + scriptArgs.length + ' failed=0')
          && /RESULT ok qp=3 zombies=.*died=false/.test(s) && !s.includes('LOST_CITY_EXIT failed')
          && (!whip || (s.includes('RESULT ok key-pack') && s.includes('dustyKey=1')))
          && /RESULT ok Slayer .*"level":99.*"levels":\{"Attack":99,"Strength":99,"Defence":99,"Hitpoints":99\}/.test(s),
      };
    }),
    // From Varrock East through Velrak and back to the surface. The return to the bank is a separate leg.
    { key: 'extra:slayer-haggis-plan-key-trip', script: 'scripts/aio-quester.ts', preset: 'fresh_lumbridge', scriptArgs: ['dusty-key'],
      pass: s => ok(s) && s.includes('dustyKey=1'), timeoutMs: 300_000,
      presetConfig: { ...SLAYER_AFTER_LOST_CITY, equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }],
        inventory: keyTripPack() } },
    // The strict Iron Man row slayer-99 from its live start: every quest that opens a camp, the bank kit of the row before it
    // and the 55,000 coins of its budget, levels 1 to 99. -few-laws has the 28 law runes that the live runs bring. -late is
    // live NotHaggis at Slayer 94 with its laws spent.
    ...([['full', 1, 84, 55_000, 1287], ['few-laws', 1, 28, 55_000, 1287], ['late', 94, 0, 11_100, 1231]] as const).map(([name, slayer, laws, coins, weapon]): BenchCase => ({
      key: 'extra:slayer-ironman-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=150000'], timeoutMs: 900_000,
      pass: (s: string) => ok(s) && s.includes('"level":99'),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3253, z: 3420, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Slayer: slayer },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: weapon, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }, { id: 3105, count: 1, slot: 10 }],
        bank: [{ id: 995, count: coins }, { id: 772, count: 1 }, { id: 1601, count: 2 }, { id: 294, count: 1 }, { id: 1590, count: 1 },
          ...(laws ? [{ id: 563, count: laws }] : []), { id: 556, count: 58 }, { id: 555, count: 33 }, { id: 557, count: 41 }, { id: 554, count: 59 },
          { id: 329, count: 66 }, { id: 333, count: 266 }, { id: 145, count: 7 }, { id: 187, count: 21 },
          ...(name === 'late' ? [{ id: 4156, count: 1 }] : [])] },
    })),
    // Live FastHaggis: it buys the dragon dagger, then has 62 cockatrice and no mirror shield. The dagger leaves 25,000 of its coins.
    { key: 'extra:slayer-cockatrice-bank-coins', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: ['75', 'CAP=40000'], timeoutMs: 300_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=cockatrice credited=[1-9]/.test(s) && !/skip=cockatrice/.test(s), output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3212, z: 3237, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 86, Magic: 99, Ranged: 99, Agility: 99, Slayer: 43 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16), 394: 62, 395: 44 },
        equipment: [{ id: 1287, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 995, count: 500 }, { id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 563, count: 20 }, { id: 556, count: 60 }, { id: 555, count: 20 }, { id: 333, count: 6 }],
        bank: [{ id: 995, count: 54_500 }, { id: 1601, count: 1 }, { id: 333, count: 60 }] } },
    // The same account with a basilisk task: it takes a Turael task in its place (shouldSkipSlayerTask).
    { key: 'extra:slayer-basilisks-skipped', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: ['44', 'CAP=6000'], timeoutMs: 300_000,
      pass: (s: string) => ok(s) && /^MILESTONE slayer skip=basilisks left=62/m.test(s) && !/task=basilisks/.test(s), output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3212, z: 3237, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 86, Magic: 99, Ranged: 99, Agility: 99, Slayer: 43 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16), 394: 62, 395: 43 },
        equipment: [{ id: 1287, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 995, count: 500 }, { id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 563, count: 20 }, { id: 556, count: 60 }, { id: 555, count: 20 }, { id: 333, count: 6 }],
        bank: [{ id: 995, count: 54_500 }, { id: 1601, count: 1 }, { id: 333, count: 60 }] } },
    // 70 basilisks with the dragon scimitar of the next run, from Zanaris where Chaeldar gives the task: the first SLAYER_TASK_TICKS line is
    // the price of the task. -buys has no mirror shield and 9,500 coins. -cockatrice is the other task of the shield.
    ...([['', 43, 1, 1_000], ['-buys', 43, 0, 9_500], ['-cockatrice', 44, 1, 1_000]] as const).map(([name, task, shield, coins]): BenchCase => ({
      key: 'extra:slayer-basilisks-scimitar' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', engineEnv: { SIM_LIVE_CROWD: '1' }, scriptArgs: [task === 43 ? '63' : '57', 'CAP=12000'], timeoutMs: 300_000, bankSeen: true,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=' + (task === 43 ? 'basilisks' : 'cockatrice') + ' credited=70 '), output: /^SLAYER_TASK_TICKS .*"ticks":(\d+)/m,
      presetConfig: { position: { x: 2452, z: 4430, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 80, Magic: 99, Ranged: 99, Agility: 99, Slayer: 43 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16), 365: 9, 394: 70, 395: task },
        equipment: [{ id: 4587, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 426, count: 1, slot: 4 }, { id: 428, count: 1, slot: 7 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 995, count: coins }, { id: 4155, count: 1 }, { id: 772, count: 1 }, { id: 563, count: 40 }, { id: 556, count: 200 }, { id: 555, count: 40 }, { id: 557, count: 40 }, { id: 329, count: 6 }],
        bank: [{ id: 333, count: 60 }, ...(shield ? [{ id: 4156, count: 1 }] : [])] } })),
    // The neck item before the grind. extra:slayer-amulet-power is live HaggisBTW with an amulet of accuracy, with 4 diamonds, no mould and both gold
    // bars kept for Legends' Quest. extra:slayer-amulet-strength is a run with Legends' Quest done and the spare ruby of the Myreque hellhound.
    ...([['power', 1478, 1601, 4, 0], ['strength', 1731, 1619, 1, 75]] as const).map(([name, worn, gem, gems, legendsStage]): BenchCase => ({
      key: `extra:slayer-amulet-${name}`, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: ['44', 'CAP=4000', 'AMULET_XP=900000'], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && new RegExp(`^SLAYER_AMULET .*"kind":"amulet_of_${name}".*"made":true`, 'm').test(s),
      output: /SLAYER_AMULET .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3313, z: 3235, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 86, Magic: 99, Ranged: 99, Agility: 99, Crafting: 99, Mining: 99, Smithing: 99, Runecraft: 99, Slayer: 43 },
        varps: { 43: 1, 65: 10, 116: 15, 139: legendsStage, 147: 6, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: worn, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 1101, count: 1, slot: 4 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [],
        bank: [{ id: 995, count: 54_500 }, { id: 772, count: 1 }, { id: 333, count: 60 }, { id: 563, count: 60 }, { id: 556, count: 300 }, { id: 555, count: 60 }, { id: 557, count: 74 }, { id: 554, count: 40 },
          { id: 564, count: 14 }, { id: gem, count: gems }, { id: 1755, count: 1 }, { id: 1735, count: 1 }, { id: 2357, count: 2 }, { id: 1275, count: 1 }, { id: 4156, count: 1 },
          ...(name === 'strength' ? [{ id: 1595, count: 1 }] : [])] } })),
    // Live Haggisnt at Slayer 71: 2 uncut diamonds and no wool, shears, mould or gold bar. Aemad sells the wool, and the gem merchant
    // on the way has a ruby on a full shelf.
    { key: 'extra:slayer-amulet-parts', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', scriptArgs: ['44', 'CAP=4000', 'AMULET_XP=850000'], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && /^SLAYER_AMULET_PARTS .*"wool":1/m.test(s) && /^SLAYER_AMULET .*"made":true/m.test(s),
      output: /SLAYER_AMULET .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2838, z: 9559, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Crafting: 99, Mining: 99, Smithing: 99, Runecraft: 99, Slayer: 43 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 212: 13, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1478, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 772, count: 1 }, { id: 995, count: 6_252 }, { id: 563, count: 97 }, { id: 556, count: 433 }, { id: 554, count: 47 }, { id: 557, count: 53 }, { id: 555, count: 54 }],
        bank: [{ id: 333, count: 60 }, { id: 564, count: 11 }, { id: 1617, count: 2 }, { id: 1755, count: 1 }, { id: 1265, count: 1 }, { id: 4156, count: 1 }] } },
    // The same trip with the full pack of a whole route. The bank was seen before, and the meals make room for the mould and the gold ore.
    { key: 'extra:slayer-amulet-full-pack', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge', bankSeen: true, scriptArgs: ['44', 'CAP=4000', 'AMULET_XP=850000'], timeoutMs: 120_000,
      pass: (s: string) => ok(s) && /^SLAYER_AMULET .*"goldBar":false.*"mould":false,"made":true/m.test(s),
      output: /SLAYER_AMULET .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2656, z: 3286, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Agility: 99, Crafting: 99, Mining: 99, Smithing: 99, Runecraft: 99, Slayer: 43 },
        varps: { 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 175: 12, 212: 13, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: 1231, count: 1, slot: 3 }, { id: 1478, count: 1, slot: 2 }, { id: 1540, count: 1, slot: 5 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 772, count: 1 }, { id: 995, count: 6_252 }, { id: 563, count: 97 }, { id: 556, count: 433 }, { id: 554, count: 47 }, { id: 557, count: 53 }, { id: 555, count: 54 },
          ...Array.from({ length: 15 }, () => ({ id: 333, count: 1 }))],
        bank: [{ id: 333, count: 60 }, { id: 564, count: 11 }, { id: 1617, count: 3 }, { id: 1759, count: 1 }, { id: 1755, count: 1 }, { id: 1265, count: 1 }, { id: 4156, count: 1 }] } },
    // The rune pickaxe goes to Nurmof from the inside of the Body altar, with the pack of the last trip of the Runecraft loop.
    { key: 'extra:pickaxe-sale-nurmof', script: 'scripts/route/spare-alch.ts', preset: 'fresh_lumbridge', scriptArgs: ['1275', 'nurmof'], timeoutMs: 60_000,
      pass: (s: string) => /^RESULT ok spare-alch .*"sold":1275,"coins":19[2-9]\d\d/m.test(s), output: /spare-alch .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2523, z: 4838, level: 0 }, skills: { Magic: 99, Agility: 99, Runecraft: 99, Mining: 99, Smithing: 99, Attack: 99 },
        equipment: [{ id: 1383, count: 1, slot: 3 }], inventory: [{ id: 1275, count: 1 }, { id: 563, count: 120 }, { id: 556, count: 41 }, { id: 1446, count: 1 }], bank: [{ id: 995, count: 89 }] } },
    // The plan row slayer-99 through the live path (plan-row-live.ts: funding bank read, coins for the 55,000 budget, then the
    // training) from the fire altar that ends rc-fire-yanille, with the coins, runes and spare gear of live DeadHaggis there.
    // The second case has the bank of live FastHaggis: 27 laws and no rune axe. The sale visit buys the laws of the row.
    ...([['extra:slayer-row-spare-alch', 78, 1, 346, 1], ['extra:slayer-row-sale-laws', 27, 0, 346, 1],
      // Live HaggisNew after the Runecraft row: 203 coins, no Staff of Iban, one uncut diamond and a chisel for the market door.
      // With 40 coins the knights pay the first nature rune.
      ['extra:slayer-row-sale-low-coins', 100, 1, 203, 0], ['extra:slayer-row-sale-no-coins', 100, 1, 40, 0],
      // The end of the Runecraft loop: the rune pickaxe in the pack at the Body altar, and no nature rune.
      ['extra:slayer-row-sale-nurmof', 120, 0, 89, 0]] as const).map(([key, laws, axes, coins, iban]) => ({ body: key.endsWith('nurmof'), key, laws, axes, coins, iban })).map(({ body, key, laws, axes, coins, iban }) => ({
      key, script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'slayer-99'], timeoutMs: 1_200_000,
      // Each of them buys the dragon dagger and puts the owned poison on it (1231). None falls back to the rune sword (1289).
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /RESULT ok Slayer .*"level":99/.test(s) && / weapon=1231 /.test(s) && !/ weapon=1289 /.test(s) && (!body || /^RESULT ok spare-alch .*"sold":1275/m.test(s)),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: body ? { x: 3053, z: 3441, level: 0 } : { x: 2576, z: 4848, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 99, Agility: 99, Thieving: 99, Runecraft: 99, Slayer: 1 },
        varps: { ...questPointVarps(147), 165: 30, 212: 14, 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 161: 10, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 328: 15, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [], inventory: [{ id: 554, count: 78 }, { id: 1442, count: 1 }, ...(body ? [{ id: 1275, count: 1 }] : [])],
        bank: [{ id: 995, count: coins }, { id: 772, count: 1 }, { id: iban ? 1601 : 1617, count: 1 }, { id: 294, count: 1 }, { id: 1590, count: 1 },
          { id: 563, count: laws }, { id: 556, count: 45 }, { id: 555, count: 30 }, { id: 557, count: 38 }, { id: 554, count: 14_762 },
          { id: 329, count: 66 }, { id: 333, count: 266 }, { id: 145, count: 7 }, { id: 187, count: 21 },
          { id: 1287, count: 1 }, { id: 1731, count: 1 }, { id: 1540, count: 1 }, { id: 1133, count: 1 }, { id: 1097, count: 1 }, { id: 3105, count: 1 },
          ...(iban ? [{ id: 1409, count: iban }] : []), ...(body ? [] : [{ id: 1275, count: 1 }]), ...(axes ? [{ id: 1359, count: axes }] : []), { id: 2568, count: 1 }, { id: 861, count: 1 }, { id: 1387, count: 1 }, { id: 413, count: 1 },
          // For the games necklace: a chisel, the mould and the cosmic runes. Legends' Quest took the gold bars and the sapphire.
          { id: 1755, count: 1 }, { id: 1597, count: 1 }, { id: 564, count: 10 }] },
    })),
    // The end of the Runecraft loop with a whole live bank: 89 coins, 3 swordfish, no weapon poison, no attack potion, no amulet
    // but accuracy, and studded armour. The row fights with the dagger that it buys, with no poison (1215).
    { key: 'extra:slayer-row-sale-bare', script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'slayer-99'], timeoutMs: 1_200_000,
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && !/^RESULT fail/m.test(s) && /RESULT ok Slayer .*"level":99/.test(s) && / weapon=(1215|1231) /.test(s) && /^RESULT ok spare-alch .*"sold":1275/m.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2523, z: 4838, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 99, Agility: 99, Thieving: 99, Runecraft: 99, Slayer: 1 },
        varps: { ...questPointVarps(147), 165: 30, 212: 14, 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 161: 10, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 328: 15, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: 1383, count: 1, slot: 3 }],
        inventory: [{ id: 1275, count: 1 }, { id: 1446, count: 1 }, { id: 556, count: 56 }, { id: 563, count: 120 }],
        bank: [...([[882, 23], [299, 40], [557, 87], [564, 11], [2349, 5], [1931, 2], [592, 2], [1059, 3], [1823, 2], [806, 6], [694, 3], [1061, 3], [946, 2], [2231, 3],
            [1793, 2], [1777, 2], [1925, 6], [56, 8], [209, 4], [555, 48], [203, 5], [313, 22], [40, 64], [52, 49], [78, 12], [205, 2], [1590, 2], [884, 13],
            [2313, 2], [554, 204], [1621, 4], [2323, 3], [229, 4], [1625, 3], [1627, 2], [1480, 3], [847, 10], [314, 38], [2472, 17], [2866, 5], [1619, 2], [560, 2],
            [562, 37], [373, 3], [995, 89], [559, 162]] as const).map(([id, count]) => ({ id, count })),
          ...[1171, 292, 297, 294, 1601, 76, 589, 298, 1468, 1469, 1277, 2409, 2411, 1843, 1848, 1839, 788, 786, 784, 785, 787, 4021, 4031, 4020, 607, 4035, 605, 608,
            611, 676, 677, 669, 526, 1237, 670, 616, 1844, 1845, 1846, 759, 769, 1542, 602, 32, 15, 16, 17, 2888, 2886, 2887, 1785, 1586, 1588, 1577, 1585, 58,
            772, 35, 2890, 74, 75, 1580, 86, 87, 88, 886, 888, 1751, 1506, 1169, 1063, 594, 2376, 426, 428, 425, 423, 430, 1357, 3206, 1035, 1033, 2293, 309,
            3097, 1887, 1617, 28, 4084, 433, 1005, 275, 305, 1139, 1101, 1592, 1597, 2327, 3436, 3414, 3396, 279, 278, 284, 285, 1623, 143, 722, 1523, 975, 1495, 2402,
            1735, 1, 3849, 1591, 33, 3689, 2861, 2864, 2871, 1351, 3036, 233, 2351, 1897, 3183, 2003, 2883, 307, 27, 1550, 590, 2976, 1265, 311, 1511, 2964, 2952, 2966,
            2963, 2347, 2959, 3899, 1755, 4078, 2958, 4077, 4082, 952, 4193, 4200, 4202, 413, 552, 1387, 1151, 1478, 1329, 1133, 1540, 1097, 776, 3105, 1458].map(id => ({ id, count: 1 }))] } },
    // The row right after Legends' Quest and the Rogue's Purse wall, before Runecraft: Prayer and Herblore 99, few fire runes and
    // coins, no rune pickaxe, a poisoned dragon dagger and the fish of the quests.
    { key: 'extra:slayer-row-before-runecraft', script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'slayer-99'], timeoutMs: 1_200_000,
      // Runecraft is 99 here only for the receipt: the stored order has it before this row.
      pass: (s: string) => /^RESULT ok Slayer .*"level":99/m.test(s) && /^SLAYER_HAND_OVER \{"ok":true/m.test(s) && !/^(PLAN_ROW_FARM|HP_FLOOR escape)/m.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2965, z: 3380, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 99, Agility: 99, Thieving: 99, Runecraft: 99, Slayer: 1 },
        varps: { ...questPointVarps(147), 165: 30, 212: 14, 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 161: 10, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 328: 15, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 3105, count: 1, slot: 10 }], inventory: [],
        bank: [{ id: 995, count: 5_000 }, { id: 772, count: 1 }, { id: 1601, count: 1 }, { id: 294, count: 1 }, { id: 1590, count: 1 },
          { id: 563, count: 46 }, { id: 556, count: 56 }, { id: 555, count: 67 }, { id: 557, count: 102 }, { id: 554, count: 96 },
          { id: 329, count: 114 }, { id: 333, count: 139 }, { id: 1231, count: 1 }, { id: 1287, count: 1 }, { id: 1731, count: 1 }, { id: 1540, count: 1 }, { id: 1133, count: 1 }, { id: 1097, count: 1 },
          { id: 1495, count: 1 }, { id: 1409, count: 1 }, { id: 2568, count: 1 }, { id: 861, count: 1 }, { id: 1387, count: 1 }, { id: 413, count: 1 }, { id: 2351, count: 117 },
          { id: 564, count: 13 }, { id: 1619, count: 1 }, { id: 1755, count: 1 }, { id: 1735, count: 1 }, { id: 1595, count: 1 }] } },
    // The row of an account that never owned a dragon dagger: its best weapons are an adamant sword, a mithril scimitar and
    // Excalibur. The row sells the staff of Iban and buys the dagger, with no coin farm. -own-weapon starts at the worker after
    // the sale of the staff, with no diamond for the market door and too few coins for a rune sword, so it fights the whole row
    // with what it has. -few-coins owns the dagger and 9,000 coins: the laws and the antipoison come before a mirror shield.
    ...([['no-dagger', 19_508], ['no-dagger-own-weapon', 15_000], ['few-coins', 9_000]] as const).map(([name, coins]) => [name, coins, name === 'no-dagger'] as const).map(([name, coins, buys]): BenchCase => ({
      key: 'extra:slayer-row-' + name, script: buys ? 'scripts/ironman-live-run/run-module.ts' : 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: buys ? ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'slayer-99'] : ['99'], timeoutMs: 1_200_000,
      pass: (s: string) => /^RESULT ok Slayer .*"level":99/m.test(s) && /^SLAYER_HAND_OVER \{"ok":true/m.test(s) && !/^(PLAN_ROW_FARM|HP_FLOOR escape)/m.test(s) && / weapon=1215 /.test(s) === (name !== 'no-dagger-own-weapon'),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2965, z: 3380, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 99, Agility: 99, Thieving: 99, Runecraft: 99, Slayer: 1 },
        varps: { ...questPointVarps(147), 165: 30, 212: 14, 43: 1, 65: 10, 116: 15, 139: 75, 147: 6, 161: 10, 175: 12, 219: 80, 302: 61, 314: 80, 315: 8, 317: 50, 328: 15, 335: 110, 351: 10 + (15 << 12) + (511 << 16) },
        equipment: [{ id: 1387, count: 1, slot: 3 }, { id: 3105, count: 1, slot: 10 }], inventory: [],
        bank: [{ id: 995, count: coins }, { id: 772, count: 1 }, ...(buys ? [{ id: 1601, count: 1 }, { id: 1409, count: 1 }] : []), ...(name === 'few-coins' ? [{ id: 1215, count: 1 }] : []), { id: 294, count: 1 }, { id: 1590, count: 1 },
          { id: 563, count: buys ? 28 : 56 }, { id: 556, count: buys ? 43 : 300 }, { id: 555, count: 59 }, { id: 557, count: 94 }, { id: 554, count: 80 },
          { id: 329, count: 108 }, { id: 333, count: 129 }, { id: 1287, count: 1 }, { id: 1329, count: 1 }, { id: 35, count: 1 }, { id: 1313, count: 1 },
          { id: 1731, count: 1 }, { id: 1478, count: 1 }, { id: 1540, count: 1 }, { id: 1133, count: 1 }, { id: 1097, count: 1 }, { id: 1063, count: 1 }, { id: 1495, count: 1 }, { id: 1169, count: 1 },
          { id: 2568, count: 1 }, { id: 861, count: 1 }, { id: 413, count: 1 }, { id: 2351, count: 117 }, { id: 564, count: 13 }, { id: 1755, count: 1 }, { id: 1735, count: 1 }, { id: 1595, count: 1 }, { id: 177, count: 1 }] },
    })),
    // Priest in Peril unlocks these tasks. All three start west of the Salve.
    ...([['hands', 39, 5], ['banshees', 38, 15], ['werewolves', 33, 1]] as const).map(([key, target, level]): BenchCase => ({
      key: 'extra:slayer-salve-' + key, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(level + 1), 'CAP=2500'], timeoutMs: 80_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=.+ credited=[1-9]\d* xp=[1-9]\d*/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 75, Strength: 75, Defence: 70, Hitpoints: 75, Prayer: 60, Slayer: level },
        varps: { 302: 61, 394: 12, 395: target }, bank: [{ id: 4155, count: 1 }, { id: 1333, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 6 }] },
    })),
    // Keep pulling after the first Worker. An attack through the Soldier tunnels can consume the
    // full no-credit budget even when the client marks the NPC reachable across the wall.
    {
      key: 'extra:slayer-kalphite-pursuit', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['10', 'CAP=600'], timeoutMs: 60_000,
      pass: (s: string) => ok(s) && s.includes('MILESTONE slayer task=kalphite credited=3 xp=1200') && !s.includes('"reason":"poison"'),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3483, z: 9510, level: 2 }, skills: { Attack: 90, Strength: 90, Defence: 90, Hitpoints: 99, Prayer: 60 },
        varps: { 394: 12, 395: 53 }, equipment: [{ id: 1333, count: 1, slot: 3 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 1 }] },
    },
    // Prayer runs out inside the burrow. The way in took the rope and the Shantay pass, so the way back needs the spare
    // pair, or a new pair from Catherby and Shantay.
    ...(['bought', 'spare'] as const).map((kit): BenchCase => ({
      key: 'extra:slayer-kalphite-prayer-trip-' + kit, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['23', 'CAP=4000'], timeoutMs: 90_000,
      pass: (s: string) => ok(s) && s.includes('PRAYER_ALTAR_RECHARGE') && s.includes('MILESTONE slayer task=kalphite credited='),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 3483, z: 9510, level: 2 }, skills: { Attack: 90, Strength: 90, Defence: 90, Hitpoints: 99, Prayer: 60 }, current: { Prayer: 12 },
        varps: { 394: 12, 395: 53 }, equipment: [{ id: 1333, count: 1, slot: 3 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 1 }, ...(kit === 'spare' ? [{ id: 954, count: 1 }, { id: 1854, count: 1 }] : [])] },
    })),
    // A full level in the Fremennik cave exercises repeated kills with the five-tick spear.
    {
      key: 'extra:slayer-kurask', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['71', 'CAP=12000'], timeoutMs: 180_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=kurask credited=[1-9]\d* xp=[1-9]\d*/.test(s) && s.includes('"level":71'),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2694, z: 9997, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 70 },
        varps: { 394: 90, 395: 45 }, equipment: [{ id: 4158, count: 1, slot: 3 }, { id: 1731, count: 1, slot: 2 }],
        inventory: [{ id: 4155, count: 1 }, { id: 995, count: 4000 }, { id: 385, count: 6 }, { id: 2434, count: 12 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }],
        bank: [{ id: 385, count: 60 }, { id: 2434, count: 80 }] },
    },
    // A first task needs the master's dialogue, a free gem, travel and XP without any injected assignment.
    {
      key: 'extra:slayer-training-first', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['2', 'CAP=2000'], timeoutMs: 60_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=.+ credited=[1-9]\d* xp=[1-9]\d*/.test(s) && /"level":(?:[2-9]|\d{2})\b/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 75, Strength: 75, Defence: 70, Hitpoints: 75, Prayer: 60 },
        bank: [{ id: 1333, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 6 }] },
    },
    // An in-progress goblin assignment starts at the bank with no worn items. One village goblin gives
    // 120 Slayer XP at 10x. Require both the server credit and the target level after a gem resume.
    {
      key: 'extra:slayer-training-goblins', script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['2', 'CAP=800'], timeoutMs: 60_000,
      pass: (s: string) => ok(s) && /MILESTONE slayer task=goblins credited=1 xp=120\b/.test(s) && /"level":2\b/.test(s),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 75, Strength: 75, Defence: 70, Hitpoints: 75, Prayer: 60 },
        varps: { 394: 12, 395: 2 }, bank: [{ id: 4155, count: 1 }, { id: 1333, count: 1 }, { id: 995, count: 1200 }, { id: 385, count: 6 }] },
    },
    // An open task and no gem, as after a death. Only a gem names the task, so the master sells one: Turael with a task of his
    // own table, Turael with a harder task that he offers to replace, and Vannaka, who only sends the account away.
    ...([['turael', 'Turael', 'goblins', 2, 2], ['turael-hard', 'Turael', 'hill giants', 14, 2], ['vannaka', 'Vannaka', 'hill giants', 14, 20]] as const).map(([name, master, monster, task, target]): BenchCase => ({
      key: 'extra:slayer-lost-gem-' + name, script: 'scripts/route/slayer-training.ts', preset: 'fresh_lumbridge',
      scriptArgs: [String(target), 'CAP=3000'], timeoutMs: 90_000,
      pass: (s: string) => ok(s) && s.includes(`SLAYER_GEM {"master":"${master}","bought":true}`) && s.includes(`MILESTONE slayer task=${monster} credited=`),
      output: /Slayer .*"ticks":(\d+)/,
      presetConfig: { position: master === 'Turael' ? { x: 2931, z: 3536, level: 0 } : { x: 3145, z: 9914, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Agility: 99, Slayer: 1 },
        varps: { 43: 1, 394: 12, 395: task }, equipment: [{ id: 1333, count: 1, slot: 3 }],
        inventory: [{ id: 995, count: 4000 }, { id: 329, count: 6 }, { id: 563, count: 20 }, { id: 556, count: 100 }, { id: 555, count: 20 }] },
    })),
    // Multi-trip strict ranged-dragons loop (Falador west bank <-> Taverley safespot, Rapid MSB + iron arrows, walk home).
    {
      key: 'extra:ranged-dragons-strict', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['75', 'CAP=12000', 'TRIP_CAP=6000', 'HOME_BANK=falador', 'RETURN_BY=walk', 'ARROW=iron_arrow', 'KILLS_PER_TRIP=2', 'SHARKS=2'],
      pass: (s: string) => ok(s) && /ranged-dragons ranged=70->7[5-9] /.test(s) && /trips=([2-9]|\d{2,}) /.test(s),
      timeoutMs: 900_000, output: /ranged-dragons ranged=70->\d+ .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 70, Hitpoints: 99, Defence: 70, Prayer: 45 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 1000 }, { id: 1590, count: 1 }, { id: 385, count: 8 }] },
    },
    // The Ironman ranged-dragons row from Ranged 97 (live IronKilt plan-45): the row's own step to 99 from the Falador
    // west bank with the kit and food that the account banks there. The output is the ticks of the whole step.
    {
      key: 'extra:ranged-dragons-97', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=6000', 'HOME_BANK=falador', 'RETURN_BY=walk', 'ARROW=iron_arrow'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=97->99 /.test(s),
      timeoutMs: 900_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 97, Hitpoints: 99, Defence: 99, Prayer: 43 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 600 }, { id: 1590, count: 1 }, { id: 373, count: 4 }, { id: 329, count: 60 }] },
    },
    // The Ironman step (plan-stages.ts PRAYER_DRAGON_STEP) for an account whose Ranged ends before its bones: with every
    // quest reward still open, Prayer 52 needs about 25 dragon bones, and Ranged 97 needs about 12 kills.
    {
      key: 'extra:ranged-dragons-prayer-99', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow', 'PRAYER_99_BONES=1', 'PRAYER_PENDING_XP=quests'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=97->99 /.test(s) && /"trip":1,.*"bonesBuried":2\d,/.test(s),
      timeoutMs: 900_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 97, Hitpoints: 99, Defence: 99, Prayer: 52, Magic: 60 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 900 }, { id: 1590, count: 1 }, { id: 373, count: 4 }, { id: 329, count: 60 },
          { id: 563, count: 10 }, { id: 556, count: 30 }, { id: 555, count: 10 }] },
    },
    // The same step with too few arrows for its bones and one arrow of two better kinds (live FastHaggis): it shoots down to
    // the last kill's arrows, buys more in Ardougne and comes back for the rest.
    {
      key: 'extra:ranged-dragons-few-arrows', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow', 'PRAYER_99_BONES=1', 'PRAYER_PENDING_XP=quests'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=97->99 /.test(s) && !s.includes('RANGED_DRAGONS_CAMP_RESTAGE'),
      timeoutMs: 900_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 97, Hitpoints: 99, Defence: 99, Prayer: 52, Magic: 60 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 888, count: 1 }, { id: 886, count: 1 }, { id: 884, count: 250 }, { id: 1590, count: 1 },
          { id: 373, count: 4 }, { id: 329, count: 60 }, { id: 563, count: 20 }, { id: 556, count: 90 }, { id: 555, count: 20 }, { id: 995, count: 6000 }] },
    },
    // The start of live Haggisnt's row after Lowe's low shelf: Ranged 92, Prayer 80, 155 iron arrows, 70 longbows, 403 coins
    // and no ranging armour. The camp needs about 500 arrows, so the armour visit at Dargaud decides the number of trips.
    // -crowd: three other players hold the camp. The account logs out on the safespot, and the next entry goes on there.
    ...(['', '-crowd'] as const).map((name): BenchCase => {
      const args = ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow'], script = 'scripts/route/ranged-dragons.ts';
      const done = (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=9\d->99 /.test(s);
      return {
        key: 'extra:ranged-dragons-poor' + name, preset: 'fresh_lumbridge', timeoutMs: 900_000,
        ...(name ? {
          script: 'scripts/measure/cut-step.ts', scriptArgs: ['20000', `${script} ${args.join(' ')} CROWD=3`], output: /RESULT ok cut-step .*"ticks":(\d+)/,
          pass: (s: string) => done(s) && /^CUT1\| RESULT fail ranged-dragons .*contested .*site=blue-dragons/m.test(s) && /^RESULT ok cut-step /m.test(s),
        } : { script, scriptArgs: args, output: /RESULT ok ranged-dragons .*ticks=(\d+)/, pass: done }),
        presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 92, Hitpoints: 99, Defence: 99, Prayer: 80, Magic: 99, Thieving: 99 },
          bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 155 }, { id: 1590, count: 1 }, { id: 847, count: 70 }, { id: 995, count: 403 },
            { id: 329, count: 24 }, { id: 379, count: 20 }, { id: 563, count: 48 }, { id: 556, count: 300 }, { id: 555, count: 100 }] },
      };
    }),
    // Near the mean start of a whole run: 339,836 Ranged XP to go, the armour and the arrows of the Ranging Guild visit in the bank. The camp
    // alone against the camp that leaves for the baby dragons with its 11 bones. -now: the shares of the world feed for both places.
    ...(['', '-now'] as const).flatMap(now => (['', '-babies', '-babies-no-bones', '-babies-few', '-one', '-babies-one'] as const).map((after): BenchCase => ({
      key: `extra:ranged-dragons-whole${after}${now}`, solo: true, script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge', timeoutMs: 900_000,
      ...(now ? { engineEnv: { SIM_LIVE_CROWD: '1', SIM_CROWD_SHARES: '55 45_153=0.47,52 45_153=0.13,52 45_152=0.13' } } : {}),
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow', `KEEP_BONES=${after.includes('one') ? 1 : 11}`, ...(after.includes('babies') ? ['AFTER_BONES=babies'] : []), ...(after.includes('no-bones') ? ['BABY_BONES=0'] : [])],
      pass: (s: string) => ok(s) && (after.includes('one') ? / bones=1 / : /ranged-dragons ranged=93->99 .*bones=11 /).test(s) && (!after.includes('babies') || /^RANGED_DRAGONS_HUNT \{"kills":[1-9]/m.test(s)), output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 93, Hitpoints: 99, Defence: 99, Prayer: 57, Magic: 99, Thieving: 99, Herblore: 34 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, ...(after.includes('few') ? [{ id: 884, count: 400 }] : [{ id: 884, count: 515 }, { id: 886, count: 170 }, { id: 888, count: 90 }]), { id: 1590, count: 1 }, { id: 995, count: 2000 },
          { id: 1133, count: 1 }, { id: 1097, count: 1 }, { id: 1169, count: 1 }, { id: 1063, count: 1 }, { id: 1731, count: 1 }, { id: 329, count: 24 }, { id: 379, count: 20 },
          { id: 563, count: 48 }, { id: 556, count: 300 }, { id: 555, count: 100 }] },
    }))),
    // The refill with no coins and no longbows: the Ardougne knights pay for it, past the failed picks (live HaggisBTW stole
    // nothing after its first failed pick and came back with 0 arrows).
    {
      key: 'extra:ranged-dragons-refill-knights', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow', 'PRAYER_99_BONES=1', 'PRAYER_PENDING_XP=quests'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=98->99 /.test(s) && /EMERGENCY_RESTOCK \{"ticks":\d+,"bought":[2-4]\d\d,.*"thieveCoinsNeeded":[1-9]/.test(s),
      timeoutMs: 900_000, output: /EMERGENCY_RESTOCK \{"ticks":(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 98, Hitpoints: 99, Defence: 99, Prayer: 52, Magic: 60, Thieving: 99 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 20 }, { id: 1590, count: 1 },
          { id: 373, count: 4 }, { id: 329, count: 60 }, { id: 563, count: 20 }, { id: 556, count: 90 }, { id: 555, count: 20 }] },
    },
    // The refill that willow longbows pay. Run it with --set SIM_LIVE_SHELVES=1: a low shelf asks more coins than a full one.
    {
      key: 'extra:ranged-dragons-refill-bows', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=98->99 /.test(s) && /EMERGENCY_RESTOCK \{"ticks":\d+,"bought":[1-9]/.test(s),
      timeoutMs: 900_000, output: /EMERGENCY_RESTOCK \{"ticks":\d+,"bought":(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 98, Hitpoints: 99, Defence: 99, Prayer: 52, Magic: 99, Thieving: 99 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 1 }, { id: 847, count: 16 }, { id: 1590, count: 1 }, { id: 995, count: 60 },
          { id: 373, count: 4 }, { id: 329, count: 60 }, { id: 563, count: 20 }, { id: 556, count: 90 }, { id: 555, count: 20 }] },
    },
    // The same step in pray-finish (plan-stages.ts), which starts at the Ardougne bank with Ranged 99, 92 iron arrows and
    // 10 dragon bones short: live FastHaggis before plan-62.
    {
      key: 'extra:ranged-dragons-pray-finish-few-arrows', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow', 'PRAYER_99_BONES=1', 'PRAYER_PENDING_XP=quests'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=99->99 /.test(s),
      timeoutMs: 900_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2615, z: 3332, level: 0 }, varps: completeQuestVarps([]), skills: { Ranged: 99, Hitpoints: 99, Defence: 99, Prayer: 98, Magic: 99 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 92 }, { id: 1590, count: 1 },
          { id: 536, count: 27 }, { id: 385, count: 60 }, { id: 563, count: 24 }, { id: 556, count: 90 }, { id: 555, count: 20 }, { id: 995, count: 13_000 }] },
    },
    // The last kills on a shelf that other players keep at 40 arrows, with the live crowd at the camp: 100 arrows give about 8 of
    // 12 kills, and each refill buys a few. A trip that starts with fewer arrows than campMinArrows asks can end with no kill.
    {
      key: 'extra:ranged-dragons-last-kills', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=10000', 'HOME_BANK=falador', 'RETURN_BY=teleport', 'ARROW=iron_arrow'],
      engineEnv: { SIM_LIVE_CROWD: '1', SIM_LIVE_SHELVES: [882, 884, 886, 888, 890, 892].map(id => `ranging_guild_bowshop:${id}=40`).join(',') },
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=97->99 /.test(s) && s.includes('RANGED_DRAGONS_EMERGENCY_RESTOCK '),
      timeoutMs: 900_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 97, Hitpoints: 99, Defence: 99, Prayer: 80, Magic: 99, Thieving: 99 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 100 }, { id: 1590, count: 1 }, { id: 995, count: 6000 },
          { id: 373, count: 4 }, { id: 329, count: 60 }, { id: 563, count: 48 }, { id: 556, count: 300 }, { id: 555, count: 100 }] },
    },
    // The same step when the account logs in at the safespot with the kit worn and food in the pack (a rerun after a
    // stopped trip): it shoots at once and walks to the bank only at the end.
    {
      key: 'extra:ranged-dragons-safespot-start', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=80000', 'TRIP_CAP=6000', 'HOME_BANK=falador', 'RETURN_BY=walk', 'ARROW=iron_arrow'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons ranged=98->99 /.test(s),
      timeoutMs: 900_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2904, z: 9808, level: 0 }, skills: { Ranged: 98, Hitpoints: 99, Defence: 99, Prayer: 43 },
        equipment: [{ id: 861, count: 1, slot: 3 }, { id: 884, count: 400, slot: 13 }],
        inventory: [{ id: 1540, count: 1 }, { id: 1590, count: 1 }, ...Array.from({ length: 4 }, () => ({ id: 373, count: 1 })), ...Array.from({ length: 6 }, () => ({ id: 329, count: 1 }))],
        bank: [{ id: 884, count: 200 }, { id: 329, count: 60 }] },
    },
    // The Temple of Ikov limpwurt gather (frem-ikov-misc-prep.ts ikov, Ironman stage plan-44) from the Falador west bank
    // with the bow, the lit candle, the 35 Big bones and 8 of the 20 roots banked: Crafting Guild peninsula hobgoblins
    // until 20 roots. The skills are the live IronKilt's at this stage: melee boards done, so the kit is the bow and
    // iron arrows. The output is the ticks of the hobgoblin part.
    {
      key: 'extra:ikov-limps-hobgoblins', script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=6000'],
      pass: (s: string) => ok(s) && /ikov-hobgoblins-done limps=(2\d|[3-9]\d) /.test(s),
      timeoutMs: 900_000, output: /NOTE ikov-hobgoblins kills=\d+ ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 90, Prayer: 81, Agility: 85 },
        equipment: [{ id: 1287, count: 1, slot: 3 }],
        bank: [{ id: 857, count: 1 }, { id: 884, count: 1000 }, { id: 33, count: 1 }, { id: 532, count: 35 }, { id: 225, count: 8 },
          { id: 563, count: 3 }, { id: 556, count: 3 }, { id: 555, count: 1 }, { id: 385, count: 5 }] },
    },
    // The same gather with melee, as the live DeadHaggis and MoreHaggis played it: the adamant sword and no arrows. The
    // peninsula case is one player alone there; the ice-dungeon case is the site that pickHobgoblinSite
    // (frem-ikov-misc-prep.ts) takes when three or more players share the peninsula.
    ...(['peninsula', 'ice-dungeon'] as const).map(site => ({
      key: `extra:ikov-limps-melee-${site}`, script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=9000', `HOB_SITE=${site}`],
      pass: (s: string) => ok(s) && /ikov-hobgoblins-done limps=(2\d|[3-9]\d) /.test(s),
      timeoutMs: 900_000, output: /NOTE ikov-hobgoblins kills=\d+ ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 74, Magic: 74, Prayer: 81, Agility: 82 },
        equipment: [{ id: 1287, count: 1, slot: 3 }],
        bank: [{ id: 861, count: 1 }, { id: 33, count: 1 }, { id: 532, count: 35 }, { id: 329, count: 20 },
          { id: 563, count: 21 }, { id: 556, count: 30 }, { id: 555, count: 10 }] },
    })),
    // A restart inside the ice dungeon with the sword worn and 8 of the 20 roots in the pack (live HaggisNew): the hunt goes on
    // there, and the bank comes after the last root.
    {
      key: 'extra:ikov-limps-resume-ice-dungeon', script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=9000'],
      pass: (s: string) => ok(s) && /ikov-hunt-in-place site=ice-dungeon limps=8/.test(s) && /ikov-hobgoblins-done limps=(2\d|[3-9]\d) /.test(s),
      timeoutMs: 900_000, output: /NOTE ikov-hobgoblins kills=\d+ ticks=(\d+)/,
      presetConfig: { position: { x: 3020, z: 9582, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 74, Magic: 74, Prayer: 81, Agility: 82 },
        equipment: [{ id: 1287, count: 1, slot: 3 }], inventory: Array.from({ length: 8 }, () => ({ id: 225, count: 1 })),
        bank: [{ id: 861, count: 1 }, { id: 33, count: 1 }, { id: 532, count: 35 }, { id: 329, count: 20 },
          { id: 563, count: 21 }, { id: 556, count: 30 }, { id: 555, count: 10 }] },
    },
    // The ice dungeon with the bow, as the live NotHaggis and FastHaggis played it: Ranged 75, 1,000 iron arrows and no
    // root banked. A wall parts the two rooms of hobgoblins, so a root in the other room is a walk of up to 14 ticks.
    {
      key: 'extra:ikov-limps-bow-ice-dungeon', script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=9000', 'HOB_SITE=ice-dungeon'],
      pass: (s: string) => ok(s) && /ikov-hobgoblins-done limps=(2\d|[3-9]\d) /.test(s),
      timeoutMs: 900_000, output: /NOTE ikov-hobgoblins kills=\d+ ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 75, Magic: 90, Prayer: 81, Agility: 85 },
        equipment: [{ id: 74, count: 1, slot: 0 }, { id: 1731, count: 1, slot: 2 }],
        bank: [{ id: 861, count: 1 }, { id: 884, count: 1000 }, { id: 1329, count: 1 }, { id: 33, count: 1 }, { id: 532, count: 35 }, { id: 329, count: 20 },
          { id: 563, count: 21 }, { id: 556, count: 30 }, { id: 555, count: 10 }] },
    },
    // The Ranged XP a tick of the same bow hunt at five soft targets, with the kit of the root hunt and without bank or
    // walk: what a target would give in place of the blue dragon camp up to Ranged 99. `pick` takes arrow piles again, and
    // `pick-few` starts with 60 arrows, so it lives on the piles.
    ...([['hobgoblin', 2911, 3281, 0, 1000], ['hobgoblin', 2911, 3281, 4, 1000], ['hobgoblin', 2911, 3281, 4, 60], ['terrorbird', 2380, 3436, 0, 1000],
      ['ghoul', 3416, 3511, 0, 1000], ['moss-giant', 2555, 3405, 0, 1000], ['hill-giant', 3113, 9831, 0, 1000],
      ['falador-guard', 2961, 3386, 0, 1000], ['ardougne-guard', 2660, 3306, 0, 1000], ['baby-dragon', 2896, 9766, 0, 1000],
      // -now: with the other players of the world feed.
      ['baby-dragon', 2896, 9766, 0, 1000, '52 45_152=0.13'], ['hill-giant', 3113, 9831, 0, 1000, '117 48_153=0.28']] as const).map(([site, x, z, pick, arrows, now]): BenchCase => ({
      key: `extra:soft-target-${site}${pick ? '-pick' : ''}${arrows < 1000 ? '-few' : ''}${now ? '-now' : ''}`, script: 'scripts/measure/soft-target.ts', preset: 'fresh_lumbridge',
      ...(now ? { engineEnv: { SIM_LIVE_CROWD: '1', SIM_CROWD_SHARES: now } } : {}),
      scriptArgs: [site, 'TICKS=1500', `PICK=${pick}`], pass: (s: string) => ok(s) && /soft-target [a-z-]+ kills=[1-9]/.test(s) && (arrows === 1000 || /HUNT_ARROWS_WORN \{"ok":true/.test(s)),
      timeoutMs: 600_000, output: /xpPerTick=([\d.]+)/,
      presetConfig: { position: { x, z, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 92, Magic: 90, Prayer: 81, Agility: 85 },
        equipment: [{ id: 74, count: 1, slot: 0 }, { id: 1731, count: 1, slot: 2 }, { id: 861, count: 1, slot: 3 }, { id: 884, count: arrows, slot: 13 }],
        inventory: [{ id: 385, count: 4 }] },
    })),
    // Ranged from level 1 at the rock crabs with the bow of a new account and iron arrows (scripts/iron-ranged-crabs.ts): 1,500 ticks at
    // three levels, and the whole way to 99 (-full), which also gives the arrows and the food that it takes. -cows starts at the arrow shop
    // in Ardougne with 10 Hitpoints.
    ...([[1, 10, 1500, ''], [40, 35, 1500, ''], [75, 65, 1500, ''], [1, 10, 0, ''], [1, 10, 0, '-def30'], [1, 10, 0, '-def30-cows']] as const).map(([level, hp, ticks, how]): BenchCase => ({
      key: `extra:iron-ranged-crabs-${ticks ? level : 'full'}${how}`, script: 'scripts/iron-ranged-crabs.ts', preset: 'fresh_lumbridge',
      scriptArgs: [...(ticks ? [`TICKS=${ticks}`] : []), ...(/def(\d+)/.exec(how)?.slice(1).map(d => `DEFENCE=${d}`) ?? []), ...(how.includes('cows') ? ['COWS=43'] : []), 'CAP=12000'], pass: (s: string) => ok(s) && /iron-ranged-crabs level=\d+/.test(s) && /^CRABS_COWS /m.test(s) === how.includes('cows'),
      timeoutMs: ticks ? 600_000 : 1_800_000, output: ticks ? /xpPerTick=([\d.]+)/ : / ticks=(\d+)/,
      presetConfig: { position: how.includes('cows') ? { x: 2614, z: 3293, level: 0 } : { x: 2704, z: 3727, level: 0 }, skills: { Ranged: level, Hitpoints: hp },
        equipment: [{ id: 841, count: 1, slot: 3 }, { id: 884, count: ticks ? 600 : 120, slot: 13 }], inventory: [...(ticks ? [] : [{ id: 882, count: 500 }]), ...Array.from({ length: how.includes('cows') ? 3 : how ? 4 : 26 }, () => ({ id: 1891, count: 1 }))] },
    })),
    // The other half of extra:ranged-dragons-whole-babies at the Edgeville giants: 223,000 XP from the Falador bank and back.
    ...(['', '-now'] as const).map((now): BenchCase => ({
      key: `extra:soft-target-giant-visit${now}`, script: 'scripts/measure/soft-target.ts', preset: 'fresh_lumbridge', scriptArgs: ['hill-giant', 'XP=223000'],
      ...(now ? { engineEnv: { SIM_LIVE_CROWD: '1', SIM_CROWD_SHARES: '117 48_153=0.28' } } : {}),
      pass: (s: string) => ok(s) && s.includes('SOFT_TARGET_WAY '), timeoutMs: 600_000, output: /soft-target hill-giant .* ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 95, Magic: 99, Prayer: 60, Agility: 85 },
        equipment: [{ id: 1169, count: 1, slot: 0 }, { id: 1731, count: 1, slot: 2 }, { id: 861, count: 1, slot: 3 }, { id: 1133, count: 1, slot: 4 }, { id: 1097, count: 1, slot: 7 }, { id: 1063, count: 1, slot: 9 }, { id: 884, count: 300, slot: 13 }],
        inventory: [{ id: 886, count: 170 }, { id: 888, count: 90 }, { id: 379, count: 5 }, { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }] },
    })),
    // The same gather from the Seers bank, where the step opens on a first run: the Magic shortbow from the banked magic
    // log and bow string (Fletching 99 after plan-43 fletch-willow), then the peninsula hobgoblins.
    {
      key: 'extra:ikov-seers-magic-shortbow', script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=6000'],
      pass: (s: string) => ok(s) && /ikov-magic-shortbow made=true/.test(s) && /ikov-hobgoblins-done limps=(2\d|[3-9]\d) /.test(s),
      timeoutMs: 900_000, output: /NOTE ikov-hobgoblins kills=\d+ ticks=(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 90, Prayer: 81, Agility: 85, Fletching: 99 },
        equipment: [{ id: 1287, count: 1, slot: 3 }],
        bank: [{ id: 1513, count: 1 }, { id: 1777, count: 2 }, { id: 946, count: 1 }, { id: 884, count: 1000 }, { id: 33, count: 1 },
          { id: 532, count: 35 }, { id: 225, count: 8 }, { id: 563, count: 3 }, { id: 556, count: 3 }, { id: 555, count: 1 }, { id: 385, count: 5 }] },
    },
    // The same start for an account with Magic 74 and banked runes (live HaggisNew): it takes the Falador teleport runes at Seers.
    {
      key: 'extra:ikov-seers-falador-runes', script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=6000'],
      pass: (s: string) => ok(s) && /ikov-hobgoblins-done limps=(2\d|[3-9]\d) /.test(s),
      timeoutMs: 900_000, output: /NOTE ikov-hobgoblins kills=\d+ ticks=(\d+)/,
      presetConfig: { position: { x: 2727, z: 3492, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 74, Magic: 74, Prayer: 81, Agility: 82 },
        equipment: [{ id: 1287, count: 1, slot: 3 }],
        bank: [{ id: 861, count: 1 }, { id: 33, count: 1 }, { id: 532, count: 35 }, { id: 225, count: 8 }, { id: 329, count: 20 },
          { id: 563, count: 21 }, { id: 556, count: 30 }, { id: 555, count: 10 }] },
    },
    // Temple of Ikov at 70 after a death: Winelda has the roots, so no hobgoblin dies.
    {
      key: 'extra:ikov-prep-roots-spent', script: 'scripts/route/frem-ikov-misc-prep.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['ikov', 'CAP=6000', 'IRONMAN_ELIGIBLE=1'],
      pass: (s: string) => ok(s) && /ikov-roots-spent ready=true/.test(s) && !/ikov-hobgoblins/.test(s),
      timeoutMs: 600_000,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, varps: { 26: 70 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 91, Magic: 91, Prayer: 81, Agility: 82 },
        bank: [{ id: 861, count: 1 }, { id: 563, count: 21 }, { id: 556, count: 30 }] },
    },
    // Wizards' Guild Yanille floor-2 empty vial spawn (229) + Yanille sink (874) fill + Yanille bank deposit benchmark.
    {
      key: 'extra:vials-wizards-guild-yanille', script: 'scripts/route/vials-wizards-guild.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['4', 'CAP=2500'],
      pass: (s: string) => ok(s) && /vials-wizards-guild picked=([4-9]|\d{2,}) banked=([4-9]|\d{2,}) /.test(s),
      timeoutMs: 600_000, output: /ticksPerVial=([0-9.]+)/,
      presetConfig: { position: { x: 2612, z: 3093, level: 0 }, skills: { Magic: 66, Hitpoints: 60 } },
    },
    // Strict Herblore 34 unlock: Ardougne Chaos Druids + Edgeville eggs / Hill Giant limpwurts + 5/t identify & brew.
    {
      key: 'extra:herb-34-unlock', script: 'scripts/route/herb-34-unlock.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['34', 'CAP=15000'],
      pass: (s: string) => ok(s) && /herblore-34 herblore=22->3[4-9] /.test(s),
      timeoutMs: 900_000, output: /herblore-34 herblore=22->\d+ .*ticks=(\d+)/,
      presetConfig: { position: { x: 2616, z: 3332, level: 0 }, skills: { Herblore: 22, Thieving: 99, Attack: 70, Strength: 70, Defence: 65, Hitpoints: 70, Prayer: 45 },
        bank: [{ id: 1333, count: 1 }, { id: 385, count: 10 }] },
    },
    {
      key: 'extra:herb-34-unlock-reserve', script: 'scripts/route/herb-34-unlock.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['34', 'CAP=15000', 'HERB_RESERVE=249:2,251:1,255:1'],
      pass: (s: string) => ok(s) && /HERB_RESERVE_SHORT \{"249":0,"251":0,"255":0\}/.test(s) && /herblore-34 herblore=22->3[4-9] /.test(s),
      timeoutMs: 900_000, output: /herblore-34 herblore=22->\d+ .*ticks=(\d+)/,
      presetConfig: { position: { x: 2616, z: 3332, level: 0 }, skills: { Herblore: 22, Thieving: 99, Attack: 70, Strength: 70, Defence: 65, Hitpoints: 70, Prayer: 45 },
        bank: [{ id: 1333, count: 1 }, { id: 385, count: 10 }] },
    },
    // Strict Herblore 99 druid loop (Yanille druids + strict secondaries + Wizards' Guild vials + 5/t identify & brew).
    {
      key: 'extra:herb-druids', script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['56', 'CAP=12000', 'DRUID_SITE=yanille', 'WIZARDS_VIALS=1'],
      pass: (s: string) => ok(s) && /herblore-druids herblore=55->5[6-9] /.test(s),
      timeoutMs: 900_000, output: /herblore-druids herblore=55->\d+ .*ticks=(\d+)/,
      presetConfig: { position: { x: 2612, z: 3093, level: 0 }, skills: { Herblore: 55, Agility: 60, Thieving: 99, Magic: 66, Attack: 85, Strength: 85, Defence: 80, Hitpoints: 85, Prayer: 60 },
        bank: [{ id: 1333, count: 1 }, { id: 1523, count: 1 }, { id: 233, count: 1 }, { id: 385, count: 10 }] },
    },
    // No water, empty vials or shop supply. Four packs of three-dose prayer potions yield the 28 vials for the irit.
    {
      key: 'extra:herb-reuse-vials', script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=1600', 'DRUID_SITE=yanille', 'WIZARDS_VIALS=1', 'HERB_SHOP_SUPPLIES=0'],
      pass: s => ok(s) && (s.match(/^DRUID_DECANT recovered=7 /gm) ?? []).length === 4
        && /"level":99,.*"druidTrips":0,"vialsPicked":0,"vialsFilled":28/.test(s),
      output: /herblore-druids herblore=98->99 .*ticks=(\d+)/, timeoutMs: 180_000,
      presetConfig: { position: { x: 2612, z: 3093, level: 0 },
        skills: { Herblore: 98, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        bank: [{ id: 1333, count: 1 }, { id: 139, count: 112 }, { id: 259, count: 28 }, { id: 221, count: 28 }] },
    },
    // The vial trip right after an identify at the Falador bank, coins in the pack. The close packet leaves that bank open
    // in the client for a tick, and the trip must still walk to Yanille before it banks and decants.
    {
      key: 'extra:herb-vials-from-falador', script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=2500', 'DRUID_SITE=taverley', 'WIZARDS_VIALS=1', 'HERB_SHOP_SUPPLIES=0'],
      pass: s => ok(s) && /^HERBLORE_DRUIDS_PLAN \{"kind":"identify"[^\n]*\n[^\0]*?^HERBLORE_DRUIDS_PLAN \{"kind":"gather_vials"/m.test(s)
        && (s.match(/^DRUID_DECANT recovered=7 /gm) ?? []).length === 4 && /"level":99,.*"druidTrips":0,"vialsPicked":0,"vialsFilled":28/.test(s),
      output: /herblore-druids herblore=98->99 .*ticks=(\d+)/, timeoutMs: 240_000,
      presetConfig: { position: { x: 2946, z: 3369, level: 0 },
        skills: { Herblore: 98, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        inventory: [{ id: 995, count: 1000 }, { id: 209, count: 5 }],
        bank: [{ id: 1333, count: 1 }, { id: 139, count: 112 }, { id: 259, count: 23 }, { id: 221, count: 28 }] },
    },
    // Live NotHaggis went from the Falador bank to the Wizards' Guild for vials, 6 to 10 a trip, with 80 used-up potions in
    // the bank. The run pours them out and fills the 28 vials at the Falador fountain.
    {
      key: 'extra:herb-vials-pour-out', script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=2500', 'DRUID_SITE=taverley', 'WIZARDS_VIALS=1', 'HERB_SHOP_SUPPLIES=0'],
      pass: s => ok(s) && /^DRUID_POUR_OUT vials=28 /m.test(s) && !/^DRUID_DECANT/m.test(s)
        && /"level":99,.*"druidTrips":0,"vialsPicked":0,"vialsFilled":28/.test(s),
      output: /herblore-druids herblore=98->99 .*ticks=(\d+)/, timeoutMs: 240_000,
      presetConfig: { position: { x: 2946, z: 3369, level: 0 },
        skills: { Herblore: 98, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        inventory: [{ id: 995, count: 1000 }, { id: 209, count: 5 }],
        bank: [{ id: 1333, count: 1 }, { id: 121, count: 20 }, { id: 2430, count: 12 }, { id: 139, count: 5 }, { id: 259, count: 23 }, { id: 221, count: 28 }] },
    },
    // 50 herbs with their eyes of newt and no vial, from the Falador bank after Shilo Village: one trip to Obli's store
    // brings the vials of water, and no Wizards' Guild trip starts.
    {
      key: 'extra:herb-vials-obli', script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['97', 'CAP=4000', 'DRUID_SITE=taverley', 'WIZARDS_VIALS=1', 'HERB_SHOP_SUPPLIES=0'],
      pass: s => ok(s) && /^DRUID_SUPPLY obli_vials bought=(4[5-9]|50) /m.test(s) && /"level":97,.*"druidTrips":0,"vialsPicked":0,"vialsFilled":0/.test(s),
      output: /herblore-druids herblore=95->97 .*ticks=(\d+)/, timeoutMs: 240_000,
      presetConfig: { position: { x: 2946, z: 3369, level: 0 }, varps: { 116: 15 },
        skills: { Herblore: 95, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        bank: [{ id: 1333, count: 1 }, { id: 995, count: 5000 }, { id: 259, count: 60 }, { id: 221, count: 60 },
          { id: 563, count: 12 }, { id: 555, count: 20 }, { id: 556, count: 30 }, { id: 557, count: 20 }] },
    },
    // The supply stop of a goutweed run with irit and no eyes of newt: the pestle from Jatix, the eyes from Betty, then
    // super attacks. Live Jatix shelves read 0 eyes; the practice shelf is stocked, so the check names Betty's line.
    {
      key: 'extra:herb-eyes-betty', script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'CAP=6000', 'HERB_SOURCE=goutweed', 'WIZARDS_VIALS=1'],
      pass: s => ok(s) && /^DRUID_SUPPLY jatix_tele pestle=1 /m.test(s) && /^DRUID_SUPPLY betty_tele pestle=1 eyes=(2[4-9]|[3-9]\d) /m.test(s)
        && /herblore-druids herblore=97->99 /.test(s),
      output: /herblore-druids herblore=97->99 .*ticks=(\d+)/, timeoutMs: 600_000,
      presetConfig: { position: { x: 2946, z: 3369, level: 0 }, varps: { 314: 80, 315: 8, 317: 50, 318: 63, 335: 110, 336: 2055 },
        skills: { Herblore: 97, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        bank: [{ id: 995, count: 3000 }, { id: 227, count: 90 }, { id: 259, count: 40 }, { id: 249, count: 20 }, { id: 1540, count: 1 }, { id: 1590, count: 1 },
          { id: 329, count: 60 }, { id: 333, count: 100 }, { id: 563, count: 142 }, { id: 556, count: 234 }, { id: 555, count: 78 }, { id: 554, count: 78 }] },
    },
    // Druid site lists (druid-site-contest.ts) with an IronHaggis-like kit at Herblore 92, to Herblore 93: vials of
    // water and secondaries banked so a trip's herbs brew. `-to-taverley` starts in the Yanille druid room (a restart
    // mid-trip) with Taverley first in the list: the walk out, Taverley trips and their brews. `-contest-switch` counts
    // Yanille as crowded (DRUID_CONTEST_FORCE): the Yanille trip ends after the sample with a DRUID_SITE_SWITCH line and
    // the next trip goes to Taverley. `-edgeville` trains at the Edgeville dungeon druids past the Wilderness gate from the
    // Edgeville bank; `-edgeville-switch` counts Edgeville as crowded and moves to Taverley.
    ...([
      ['to-taverley', { x: 2613, z: 9485 }, ['DRUID_SITE=taverley,yanille', 'MAX_DRUID_TRIPS=3', 'CAP=9000'],
        (s: string) => !/DRUID_SITE_SWITCH/.test(s)],
      ['contest-switch', { x: 2612, z: 3093 }, ['DRUID_SITE=yanille,taverley', 'DRUID_CONTEST_FORCE=yanille', 'MAX_DRUID_TRIPS=3', 'CAP=9000'],
        (s: string) => /DRUID_SITE_SWITCH \{"reason":"early","from":"yanille","to":"taverley"/.test(s)
          && /DRUID_SITE_SWITCH \{"reason":"choose","from":"yanille","to":"taverley"/.test(s)],
      ['edgeville', { x: 3094, z: 3491 }, ['DRUID_SITE=edgeville', 'MAX_DRUID_TRIPS=3', 'CAP=9000'],
        (s: string) => /DRUID_TRIP \{"site":"edgeville".*"herbs":[1-9]/.test(s) && !/DRUID_DANGER/.test(s)],
      ['edgeville-switch', { x: 3094, z: 3491 }, ['DRUID_SITE=edgeville,taverley', 'DRUID_CONTEST_FORCE=edgeville', 'MAX_DRUID_TRIPS=3', 'CAP=9000'],
        (s: string) => /DRUID_SITE_SWITCH \{"reason":"early","from":"edgeville","to":"taverley"/.test(s)
          && /DRUID_SITE_SWITCH \{"reason":"choose","from":"edgeville","to":"taverley"/.test(s)],
    ] as const).map(([name, position, args, check]): BenchCase => ({
      key: `extra:herb-druids-${name}`, script: 'scripts/route/herb-druids.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['93', 'WIZARDS_VIALS=1', ...args],
      pass: (s: string) => ok(s) && /herblore-druids herblore=92->93 .*druidTrips=[1-3] /.test(s) && check(s),
      timeoutMs: 900_000, output: /herblore-druids herblore=92->\d+ .*ticks=(\d+)/,
      presetConfig: { position: { ...position, level: 0 },
        skills: { Herblore: 92, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        bank: [{ id: 1333, count: 1 }, { id: 1523, count: 1 }, { id: 233, count: 1 }, { id: 385, count: 10 }, { id: 227, count: 28 },
          { id: 231, count: 20 }, { id: 223, count: 20 }, { id: 225, count: 20 }, { id: 239, count: 10 }] },
    })),
    // Live IronKilt plan-72 restart in the Yanille druid room: 11 vials of water banked, and Aemad's vial shelf read 0
    // on every recent open (herb-druids-restart.ts writes three such opens; the practice shelf itself is stocked). The
    // run ends after its first Yanille druid trip; the output is its ticks.
    {
      key: 'extra:herb-druids-restart-camped-vials', script: 'scripts/measure/herb-druids-restart.ts', preset: 'fresh_lumbridge', timeoutMs: 300_000,
      scriptArgs: ['99', 'CAP=4000', 'DRUID_SITE=yanille', 'WIZARDS_VIALS=1', 'MAX_DRUID_TRIPS=1'],
      pass: (s: string) => ok(s) && /herb-druids-restart trips=1 /.test(s) && /^DRUID_TRIP \{"site":"yanille","trip":1,/m.test(s),
      output: /herb-druids-restart .*ticks=(\d+)/,
      presetConfig: { position: { x: 2613, z: 9488, level: 0 },
        skills: { Herblore: 87, Agility: 99, Thieving: 99, Magic: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99 },
        bank: [{ id: 1333, count: 1 }, { id: 1523, count: 1 }, { id: 233, count: 1 }, { id: 385, count: 10 }, { id: 227, count: 11 },
          { id: 995, count: 6000 }, { id: 231, count: 20 }, { id: 223, count: 20 }, { id: 225, count: 20 }, { id: 239, count: 10 }] },
    },
    { key: 'boss:green-dragon', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['green-dragon', '400', 'STAGED=1'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 3092, z: 3810, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 },
        equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1127, count: 1, slot: 4 }, { id: 1540, count: 1, slot: 5 }, { id: 1079, count: 1, slot: 7 }],
        inventory: Array.from({ length: 10 }, () => ({ id: 385, count: 1 })) } },
    { key: 'boss:trawler', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['trawler', '2200'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2675, z: 3170, level: 0 }, skills: { Fishing: 99, Crafting: 99, Hitpoints: 50 }, inventory: [{ id: 1941, count: 200 }, { id: 583, count: 1 }, ...Array.from({ length: 10 }, () => ({ id: 954, count: 1 }))] } },
    { key: 'boss:trawler-at-site', script: 'scripts/aio-boss.ts', preset: 'fresh_lumbridge', scriptArgs: ['trawler-at-site', 'trip', '2200'], pass: ok, timeoutMs: 900_000,
      presetConfig: { position: { x: 2675, z: 3170, level: 0 }, skills: { Fishing: 99, Crafting: 99, Hitpoints: 50 }, inventory: [{ id: 1941, count: 200 }, { id: 583, count: 1 }, ...Array.from({ length: 10 }, () => ({ id: 954, count: 1 }))] } },
    { key: 'skiller:mining:lava-maze', engineEnv: { WORLD_FEED: 'true', WORLD_FEED_TOKEN: '' }, script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['mining', 'lava-maze', '{bot:b}', 'CAP=1800', 'MAX_ORE=1', 'EXPECTED_BANK_ORE=0'], pass: ok,
      presetConfig: { position: { x: 3094, z: 3492, level: 0 }, skills: { Attack: 65, Defence: 10, Strength: 11, Hitpoints: 69, Ranged: 99, Prayer: 65, Magic: 50 },
        inventory: [...Array.from({ length: 4 }, () => ({ id: 385, count: 1 })), { id: 590, count: 1 }], equipment: [{ id: 861, count: 1, slot: 3 }, { id: 1131, count: 1, slot: 4 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3094, z: 3491, level: 0 }, skills: { Attack: 47, Hitpoints: 33, Prayer: 43, Mining: 99 },
        inventory: [...Array.from({ length: 4 }, () => ({ id: 385, count: 1 })), { id: 590, count: 1 }, { id: 1275, count: 1 }], equipment: [{ id: 544, count: 1, slot: 4 }, { id: 542, count: 1, slot: 7 }] } }] },
    { key: 'extra:giant-prayer-guard', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '1500', 'giant'], pass: ok, output: /kills=(\d+)/,
      presetConfig: { position: { x: 2545, z: 3144, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60, Prayer: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1079, count: 1, slot: 7 }], inventory: Array.from({ length: 5 }, () => ({ id: 379, count: 1 })) } },
    { key: 'extra:cannon-spiders-r1', script: 'scripts/aio-fighter.ts', preset: 'cannon_spiders_h_sci', scriptArgs: ['cannon', 'SPOT=spiders', 'STYLE=0', 'STOP_LEVEL=50', 'CAP=900'], pass: ok, timeoutMs: 600_000, output: /rangedXp=(\d+)/,
      presetConfig: { ...PRESETS.cannon_spiders_h_sci!, skills: { Attack: 99, Strength: 1, Defence: 1, Hitpoints: 42, Prayer: 99, Ranged: 1 },
        equipment: [{ id: 1731, count: 1, slot: 2 }, { id: 1333, count: 1, slot: 3 }, { id: 1061, count: 1, slot: 10 }] } },
    ...(['melee', 'long'] as const).map((arm): BenchCase => ({
      key: `extra:cannon-step24-${arm}`, script: 'scripts/aio-fighter.ts', preset: 'cannon_spiders_h',
      scriptArgs: ['cannon', 'SPOT=spiders', 'STOP=Ranged=99,Defence=99,Hitpoints=99', `PHASES=${arm === 'melee' ? '1333:3:Defence=99;861:1' : '861:2:Defence=99;861:1'}`, 'CAP=3200'],
      pass: ok, timeoutMs: 600_000, output: /rangedXp=(\d+)/,
      presetConfig: { ...PRESETS.cannon_spiders_h!, skills: { Attack: 99, Strength: 99, Defence: 98, Hitpoints: 97, Prayer: 99, Ranged: 55 },
        inventory: PRESETS.cannon_spiders_h!.inventory!.map((item, i, all) => i === all.findIndex(x => x.id === 385) ? { id: 1333, count: 1 } : item) },
    })),
    { key: 'extra:cannon-post-dragon-r1', script: 'scripts/aio-fighter.ts', preset: 'cannon_spiders_h_sci',
      scriptArgs: ['cannon', 'SPOT=spiders', 'STOP=Ranged=99,Defence=99,Hitpoints=99', 'PHASES=1333:3:Defence=99,Ranged=55;861:1', 'CAP=3200'],
      pass: cannonPostDragonPass, timeoutMs: 600_000, output: /rangedXp=(\d+)/,
      presetConfig: { ...PRESETS.cannon_spiders_h_sci!, skills: { Attack: 99, Strength: 99, Defence: 98, Hitpoints: 97, Prayer: 99, Magic: 80, Ranged: 1 },
        varps: { ...PRESETS.cannon_spiders_h_sci!.varps!, 176: 10 },
        equipment: [[1731, 2], [1333, 3], [1129, 4], [1095, 7], [1059, 9], [1061, 10]].map(([id, slot]) => ({ id: id!, count: 1, slot: slot! })).concat([{ id: 892, count: 700, slot: 13 }]),
        inventory: PRESETS.cannon_spiders_h_sci!.inventory!.map((item, i, all) => i === all.findIndex(x => x.id === 385) ? { id: 861, count: 1 } : item) } },
    { key: 'extra:cannon-reclaim-nulodion', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['cannon', 'MODE=reclaim'], pass: s => ok(s) && / how=nulodion /.test(s), timeoutMs: 300_000,
      presetConfig: { position: { x: 3012, z: 3453, level: 0 }, skills: { Hitpoints: 30 }, varps: { 0: 11, 2: 4, 4: (3286 << 14) | 3809 } } },
    { key: 'extra:cannon-death-reclaim', script: 'scripts/aio-fighter.ts', preset: 'cannon_spiders_h', scriptArgs: ['cannon', 'SPOT=spiders', 'PRAYER=none', 'OK_ON_RECLAIM=1', 'CAP=600', 'STYLE=1'],
      pass: s => ok(s) && /reclaimed=(picked|nulodion):true/.test(s), timeoutMs: 600_000,
      presetConfig: { ...PRESETS.cannon_spiders_h!, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 10, Prayer: 1, Ranged: 55 },
        inventory: [6, 8, 10, 12].map(id => ({ id, count: 1 })).concat([{ id: 2, count: 300 }]) } },
    { key: 'extra:guard-giant-short', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '500', 'giant'], pass: ok, output: /kills=(\d+)/,
      presetConfig: { position: { x: 2545, z: 3144, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60, Prayer: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1079, count: 1, slot: 7 }], inventory: Array.from({ length: 5 }, () => ({ id: 379, count: 1 })) } },
    { key: 'extra:guard-druid', script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['druid', '600', 'druid'], pass: ok, output: /kills=(\d+)/,
      presetConfig: { ...PRESETS.gather_combat_druid!, skills: { ...PRESETS.gather_combat_druid!.skills, Prayer: 60 } } },
    { key: 'extra:combat-death-end', script: 'scripts/measure/combat-end-probe.ts', preset: 'fresh_lumbridge', scriptArgs: ['died=true', 'giant', '1500', 'giant', 'MAX_KILLS=5', 'DEATH_RECOVERY=1'],
      pass: s => ok(s) && !/bank return unavailable/.test(s) && loggedOutOnce(s),
      presetConfig: { position: { x: 3117, z: 9850, level: 0 }, skills: { Attack: 1, Strength: 1, Defence: 1, Hitpoints: 20 } } },
    { key: 'extra:combat-flee-end', script: 'scripts/measure/combat-end-probe.ts', preset: 'fresh_lumbridge', scriptArgs: ['fled=true', 'giant', '1500', 'giant', 'MAX_KILLS=5', 'FLEE_GUARD=1'],
      pass: s => ok(s) && /^FLEE_GUARD safe /m.test(s) && !/arrival missing|random event in progress/.test(s) && loggedOutOnce(s),
      presetConfig: { position: { x: 3117, z: 9850, level: 0 }, skills: { Attack: 1, Strength: 1, Defence: 1, Hitpoints: 40 } } },
    { key: 'extra:combat-cap-bank-walk', script: 'scripts/measure/combat-end-probe.ts', preset: 'gather_combat_druid', scriptArgs: ['capped=true', 'druid', '30', 'taverley_druid'],
      pass: s => ok(s) && !/bank return unavailable/.test(s) && loggedOutOnce(s),
      presetConfig: { ...PRESETS.gather_combat_druid!, position: { x: 2933, z: 9849, level: 0 }, inventory: Array.from({ length: 28 }, () => ({ id: 227, count: 1 })) } },
    // The Watch Tower row's dragon bone step (plan-stages.ts WATCHTOWER_DRAGON_BONE_STEP), with the dusty key in the pack.
    // Watch Tower's dragon bone for Toban: the strict ranged-dragons route at Ranged 99 until one dragon bone is owned.
    { key: 'extra:watchtower-dragon-bone', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'DRAGON_BONES_MIN=1', 'KILLS_PER_TRIP=2', 'CAP=6000', 'TRIP_CAP=6000', 'HOME_BANK=falador', 'RETURN_BY=walk', 'ARROW=iron_arrow'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons .*bones=[1-9]/.test(s),
      timeoutMs: 600_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2946, z: 3368, level: 0 }, skills: { Ranged: 99, Hitpoints: 99, Defence: 70, Prayer: 45 },
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 500 }, { id: 1590, count: 1 }, { id: 385, count: 8 }] } },
    // Watch Tower's arrow top-up: Hickton's Catherby shop fills 45 held iron arrows to 200, banked.
    { key: 'extra:watchtower-iron-arrows', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['shop-buy', 'catherby_arrows', '1500', 'ITEMS=^Iron.arrow$', 'STOCK_TARGET=200', 'STOP_AT_TARGET=1', 'BANK_PACK=1', 'BANK_AT=0', 'NO_BUY_TICKS=25', 'FLOAT=2000', 'COIN_RESERVE=0', 'MAX_SPEND=2000'],
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, bank: [{ id: 884, count: 45 }, { id: 995, count: 15571 }] },
      pass: s => ok(s) && /boughtTotal=155 bankedTotal=155 /.test(s), output: /ticks=(\d+) boughtTotal/, timeoutMs: 600_000 },
    // A coins-only stackable buy twice (shop-buy.ts statusBankStock): the first buys 50 iron arrows and banks them; the
    // second has the same target and coins in the pack, so it skips its first bank visit (STOP_AT_TARGET takes it only
    // with a finite MAX_ITEMS, as the thread and rune pickaxe steps set it). It must read the 50 banked
    // arrows from the status row and buy none.
    { key: 'extra:shop-buy-banked-arrows', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: [0, 1].map(() => 'scripts/aio-market.ts shop-buy catherby_arrows 600 ITEMS=^Iron.arrow$ STOCK_TARGET=50 STOP_AT_TARGET=1 MAX_ITEMS=50 BANK_PACK=1 BANK_AT=0 NO_BUY_TICKS=25 FLOAT=1000 COIN_RESERVE=0 MAX_SPEND=1000'),
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, inventory: [{ id: 995, count: 3000 }] },
      pass: s => /ok=2 failed=0/.test(s) && /boughtTotal=50 bankedTotal=50 [\s\S]*boughtTotal=0 /.test(s) },
    // The same step from where a Watch Tower run stops beside Toban (2576,3029): the route leaves the plateau by
    // tobanladderdown (TOBAN_PLATEAU_TRAVEL), with the 250 coins the strict account holds there.
    { key: 'extra:watchtower-dragon-bone-from-toban', script: 'scripts/route/ranged-dragons.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['99', 'DRAGON_BONES_MIN=1', 'KILLS_PER_TRIP=2', 'CAP=6000', 'TRIP_CAP=6000', 'HOME_BANK=falador', 'RETURN_BY=walk', 'ARROW=iron_arrow'],
      pass: (s: string) => ok(s) && /RESULT ok ranged-dragons .*bones=[1-9]/.test(s),
      timeoutMs: 600_000, output: /RESULT ok ranged-dragons .*ticks=(\d+)/,
      presetConfig: { position: { x: 2576, z: 3029, level: 0 }, skills: { Ranged: 99, Hitpoints: 99, Defence: 70, Prayer: 45 },
        inventory: [{ id: 995, count: 250 }],
        bank: [{ id: 861, count: 1 }, { id: 1540, count: 1 }, { id: 884, count: 500 }, { id: 1590, count: 1 }, { id: 385, count: 8 }] } },
    { key: 'extra:combat-stale-bank', script: 'scripts/measure/combat-end-probe.ts', preset: 'gather_combat_druid', scriptArgs: ['-', 'druid', '1300', 'taverley_blue_dragon', 'MAX_KILLS=5'],
      pass: s => ok(s) && s.includes('COMBAT_BANK stale-close') && /cleanup Error: Dusty key \(1590\) required/.test(s) && !/fresh bank unavailable/.test(s) && loggedOutOnce(s),
      presetConfig: { ...PRESETS.gather_combat_druid!, position: { x: 2946, z: 3368, level: 0 }, equipment: [...PRESETS.gather_combat_druid!.equipment!, { id: 1540, count: 1, slot: 5 }] } },
    { key: 'extra:combat-full-pack', script: 'scripts/measure/combat-end-probe.ts', preset: 'gather_combat_druid', scriptArgs: ['-', 'druid', '1300', 'taverley_black_knight', 'MAX_KILLS=40'],
      pass: s => ok(s) && /Error: no combat progress: pack full of non-loot items after a bank trip: 26 Rune essence, 1 Air talisman/.test(s) && !/COMBAT_STOP_OWNER no progress/.test(s) && loggedOutOnce(s),
      presetConfig: { ...PRESETS.gather_combat_druid!, position: { x: 2946, z: 3368, level: 0 }, inventory: [{ id: 1438, count: 1 }, ...Array.from({ length: 26 }, () => ({ id: 1436, count: 1 }))] } },
    { key: 'extra:combat-full-pack-bank', script: 'scripts/aio-fighter.ts', preset: 'gather_combat_druid', scriptArgs: ['druid', '1300', 'taverley_black_knight', 'MAX_KILLS=3', 'BANK_PACK=1'], output: /kills=(\d+)/,
      pass: s => ok(s) && /DEPOSIT_RECEIPT \{[^}]*"itemId":1438,"name":"Air talisman","amount":1\b/.test(s) && /DEPOSIT_RECEIPT \{[^}]*"itemId":1436,"name":"Rune essence","amount":26\b/.test(s) && /^RESULT ok .*\bkills=3\b/m.test(s) && !/no combat progress/.test(s) && loggedOutOnce(s),
      presetConfig: { ...PRESETS.gather_combat_druid!, position: { x: 2946, z: 3368, level: 0 }, inventory: [{ id: 1438, count: 1 }, ...Array.from({ length: 26 }, () => ({ id: 1436, count: 1 }))] } },
    { key: 'extra:guard-mine', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['mining', 'at-site', 'iron_rock_table', '25', '600'], pass: ok,
      presetConfig: { position: { x: 3302, z: 3310, level: 0 }, skills: { Mining: 41, Hitpoints: 30, Prayer: 45 }, inventory: [{ id: 1275, count: 1 }] } },
    { key: 'extra:guard-thrower', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['300'], pass: ok, presetConfig: { position: { x: 2860, z: 3595, level: 0 }, skills: { Hitpoints: 60, Defence: 60, Prayer: 60 } } },
    { key: 'extra:guard-three', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['300', 'PRAYERS=9,10,11'], pass: ok, presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Hitpoints: 60, Prayer: 60 } } },
    { key: 'extra:guard-fish', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['500', 'PRAYERS=14', 'FISH=fly:8'], pass: ok, presetConfig: { position: { x: 3239, z: 3251, level: 0 }, skills: { Fishing: 50, Hitpoints: 60, Prayer: 60 }, inventory: [{ id: 309, count: 1 }, { id: 314, count: 60 }, { id: 307, count: 1 }, { id: 313, count: 60 }] } },
    { key: 'extra:guard-rival', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['200', 'RIVAL={bot:b}'], pass: ok,
      presetConfig: { position: { x: 3200, z: 3600, level: 0 }, skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 60, Prayer: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3201, z: 3600, level: 0 }, skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }] } }] },
    { key: 'extra:guard-rival-bow', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['200', 'RIVAL={bot:b}'], pass: ok,
      presetConfig: { position: { x: 3200, z: 3600, level: 0 }, skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 60, Prayer: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3203, z: 3600, level: 0 }, skills: { Ranged: 50, Defence: 40, Hitpoints: 60 }, equipment: [{ id: 841, count: 1, slot: 3 }, { id: 882, count: 500, slot: 13 }] } }] },
    { key: 'extra:guard-rival-staff', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['200', 'RIVAL={bot:b}', 'RIVAL_SPELL=magic:wind_strike'], pass: ok,
      presetConfig: { position: { x: 3200, z: 3600, level: 0 }, skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 60, Prayer: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3203, z: 3600, level: 0 }, skills: { Magic: 50, Defence: 40, Hitpoints: 60 }, equipment: [{ id: 1381, count: 1, slot: 3 }], inventory: [{ id: 558, count: 500 }] } }] },
    { key: 'extra:guard-fish-cage', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['500', 'PRAYERS=14', 'FISH=cage:6'], pass: ok, presetConfig: { position: { x: 2924, z: 3178, level: 0 }, skills: { Fishing: 60, Hitpoints: 60, Prayer: 60 }, inventory: [{ id: 301, count: 1 }, { id: 311, count: 1 }] } },
    { key: 'extra:guard-wizard', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['300'], pass: ok, presetConfig: { position: { x: 3226, z: 3372, level: 0 }, skills: { Hitpoints: 30, Prayer: 45 } } },
    { key: 'extra:guard-chop', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['500', 'PRAYERS=14', 'CHOP=oak:8'], pass: ok, presetConfig: { position: { x: 3205, z: 3243, level: 0 }, skills: { Woodcutting: 50, Hitpoints: 60, Prayer: 60 }, inventory: [{ id: 1359, count: 1 }] } },
    { key: 'extra:guard-chop-wizard', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['500', 'CHOP=willow:12'], pass: ok, presetConfig: { position: { x: 3086, z: 3238, level: 0 }, skills: { Woodcutting: 30, Hitpoints: 30, Prayer: 45 }, inventory: [{ id: 1351, count: 1 }] } },
    { key: 'extra:guard-fish-scorpion', script: 'scripts/measure/guard-stand.ts', preset: 'fresh_lumbridge', scriptArgs: ['500', 'FISH=net:12'], pass: ok, presetConfig: { position: { x: 3278, z: 3143, level: 0 }, skills: { Fishing: 50, Hitpoints: 30, Prayer: 45 }, inventory: [{ id: 303, count: 1 }] } },
    { key: 'extra:giant-eat-guard', script: 'scripts/measure/eat-guard-fight.ts', preset: 'fresh_lumbridge', scriptArgs: ['600'], pass: s => ok(s) && /^EAT_GUARD \{"eats":[1-9]/m.test(s) && / otherKept=5\/5 /.test(s), output: /kills=(\d+)/,
      presetConfig: { position: { x: 2545, z: 3144, level: 0 }, skills: { Attack: 40, Strength: 40, Hitpoints: 20 }, equipment: [{ id: 1333, count: 1, slot: 3 }], inventory: [...[1891, 1985, 2309, 2325, 2003].map(id => ({ id, count: 1 })), ...Array.from({ length: 20 }, () => ({ id: 379, count: 1 }))] } },
    { key: 'market:shop-trip', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-trip', '.practice/sim/aio-bench/jobs/{bot}-shop-trip.json'], pass: ok,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, bank: [{ id: 1277, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-shop-trip.json': { merchant: 'alkharid-general', item: 1277, minimumUnit: 1, target: 1, batch: 1, cap: 800, returnTicks: 200, members: true } } },
    { key: 'market:shop-sell', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-sell', '.practice/sim/aio-bench/jobs/{bot}-shop-sale.json'],
      pass: s => ok(s) && /"completed":1/.test(s) && /"atBank":true/.test(s) && s.includes('LOGOUT logged-out'),
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Hitpoints: 60, Defence: 60 }, bank: [{ id: 1277, count: 2 }, { id: 1351, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-shop-sale.json': { merchant: 'alkharid-general', item: 1277, minimumUnit: 1, target: 1, batch: 1, cap: 800, returnTicks: 200, members: false, reserve: 1 } } },
    { key: 'logistics:coin-courier', script: 'packages/practice/src/owned-logistics-entry.ts', preset: 'fresh_lumbridge', scriptArgs: ['coin-courier', '{bot:b}'],
      presetConfig: { position: { x: 3183, z: 3436, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 995, count: 200 }, { id: 2347, count: 1 }], inventory: [{ id: 1446, count: 1 }, ...Array.from({ length: 27 }, () => ({ id: 1436, count: 1 }))] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3184, z: 3436, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 995, count: 5 }], inventory: [{ id: 995, count: 3 }, { id: 1265, count: 1 }] } }],
      pass: s => ok(s) && /COIN_RECEIPT .*"amount":100/.test(s) && /OWNED_LOGISTICS_RESULT .*"ok":true.*"authenticated":2/.test(s) },
    { key: 'logistics:coin-fanout', script: 'packages/practice/src/owned-logistics-entry.ts', preset: 'fresh_lumbridge', scriptArgs: ['coin-fanout', '{bot:b}', '{bot:c}'],
      presetConfig: { position: { x: 3183, z: 3436, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 995, count: 400 }, { id: 1351, count: 1 }], inventory: [{ id: 995, count: 11 }] },
      companions: ['b', 'c'].map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: { position: { x: 3184, z: 3436, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 995, count: 5 + i }], inventory: [{ id: 995, count: 3 + i }, { id: 1265, count: 1 }] } })),
      pass: s => ok(s) && /FANOUT_SUMMARY \{"ok":true,"completed":2,"requested":2,"cancelled":false\}/.test(s) && (s.match(/^COIN_RECEIPT .*"amount":50/gm) ?? []).length === 2 && /OWNED_LOGISTICS_RESULT .*"ok":true.*"authenticated":3/.test(s) },
    { key: 'logistics:item-fanin', script: 'packages/practice/src/owned-logistics-entry.ts', preset: 'fresh_lumbridge', scriptArgs: ['item-fanin', '{bot:b}', '{bot:c}'],
      presetConfig: { position: { x: 3183, z: 3436, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 314, count: 5 }, { id: 995, count: 42 }], inventory: [{ id: 314, count: 2 }, { id: 2347, count: 1 }] },
      companions: ['b', 'c'].map((suffix, i) => ({ suffix, preset: 'fresh_lumbridge', presetConfig: { position: { x: 3184, z: 3436, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 314, count: 10 * (i + 1) }, { id: 995, count: 7 }], inventory: [{ id: 1265, count: 1 }] } })),
      pass: s => ok(s) && /FANIN_SUMMARY \{"ok":true,"banked":true,"completed":2,"requested":2,"cancelled":false\}/.test(s) && /DEPOSIT_RECEIPT .*"itemId":314,.*"bankAfter":37/.test(s) && /OWNED_LOGISTICS_RESULT .*"ok":true.*"authenticated":3/.test(s) },
    { key: 'logistics:note-courier', script: 'packages/practice/src/owned-logistics-entry.ts', preset: 'fresh_lumbridge', scriptArgs: ['note-courier', '{bot:b}'],
      presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 995, count: 37 }, { id: 1351, count: 1 }], inventory: [{ id: 1780, count: 28 }, { id: 333, count: 1 }, { id: 333, count: 1 }, { id: 995, count: 5 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Hitpoints: 99, Defence: 99 }, bank: [{ id: 1779, count: 7 }, { id: 995, count: 23 }], inventory: [{ id: 2347, count: 1 }, { id: 995, count: 3 }] } }],
      pass: s => ok(s) && /OWNED_LOGISTICS_RESULT .*"ok":true,"mode":"note-courier","authenticated":1/.test(s) && /"banked":28,"preserved":true/.test(s) && /"notesDelivered":28,"troutRetained":2,"assetsPreserved":true/.test(s) },
    { key: 'logistics:supply-bootstrap', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['supply-bootstrap', 'ROLE=producer', 'PHASE=clean'],
      presetConfig: { position: { x: 3094, z: 3106, level: 0 }, varps: { 281: 0 } },
      pass: s => ok(s) && /BOOTSTRAP_CHECKPOINT .*"stage":"empty"/.test(s) && /SUPPLY_BOOTSTRAP .*"ok":true.*"phase":"clean"/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'logistics:relocate-knight', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['relocate-knight'],
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60, Prayer: 43 }, inventory: [{ id: 995, count: 123 }], bank: [{ id: 995, count: 100 }, { id: 1351, count: 1 }] },
      pass: s => ok(s) && /preserved=true/.test(s) && /xpPreserved=true/.test(s) && /died=false/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'skiller:runecraft:nature', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['runecraft', 'nature', '.practice/sim/aio-bench/jobs/{bot}-nature.json'],
      presetConfig: { position: { x: 2852, z: 2955, level: 0 }, skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Prayer: 99 }, varps: { 63: 6, 116: 15 }, bank: [{ id: 1436, count: 5 }, { id: 1462, count: 1 }, { id: 995, count: 42 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-nature.json': { target: 2, batch: 2, cap: 3000, returnTicks: 700, reserve: 3, members: true, xpRate: 25, protectMelee: true } },
      pass: s => ok(s) && /"completed":2/.test(s) && /"runecraftXp":450/.test(s) && /"xpBalanced":true/.test(s) && /"preserved":true/.test(s) && /"atBank":true/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'logistics:loadout', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['loadout', '.practice/sim/aio-bench/jobs/{bot}-loadout.json'], pass: ok,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, bank: [{ id: 1351, count: 1 }, { id: 1171, count: 1 }] },
      jobFiles: { '.practice/sim/aio-bench/jobs/{bot}-loadout.json': { bank: { x: 3092, z: 3243, level: 0 }, pack: [{ id: 1351, count: 1 }], wear: [{ id: 1171, count: 1, slot: 5 }], cap: 300, maximumMoves: 64 } } },
    { key: 'market:shop-buy', script: 'scripts/aio-market.ts', preset: 'shop_catherby', scriptArgs: ['shop-buy'], pass: ok },
    { key: 'logistics:walk-to', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3092', '3243', '0'], pass: ok },
    // Essence teleporter legs: each bank to its wizard and back (Aubury at Varrock, Distentor in the Yanille Wizards' Guild).
    ...([
      ['walk-manor-to-varrock-east', { x: 3123, z: 3361 }, { x: 3253, z: 3420 }],
      ['walk-varrock-bank-to-aubury', { x: 3254, z: 3420 }, { x: 3253, z: 3401 }],
      ['walk-aubury-to-varrock-bank', { x: 3253, z: 3401 }, { x: 3254, z: 3420 }],
      ['walk-yanille-bank-to-distentor', { x: 2613, z: 3092 }, { x: 2594, z: 3089 }],
      ['walk-distentor-to-yanille-bank', { x: 2591, z: 3086 }, { x: 2613, z: 3092 }],
      // A one-trip fire loop from Yanille essence: the walk out to the fire altar (the walk back is
      // extra:watchtower-tele-to-yanille-bank, or extra:walk-fire-altar-to-yanille-bank below).
      ['walk-yanille-bank-to-fire-altar', { x: 2613, z: 3092 }, { x: 3310, z: 3252 }],
      // The start of the ironman runecraft fire-yanille worker with no law runes, from Falador West; with 2
      // laws and 2 earths the row casts Watchtower Teleport instead (extra:watchtower-tele-to-yanille-bank).
      ['walk-falador-west-bank-to-yanille-bank', { x: 2946, z: 3368 }, { x: 2613, z: 3092 }],
      // Falador east bank to Nurmof's pickaxe shop in the Dwarven Mine and back (the ironman rune-pickaxe row buys there).
      ['walk-falador-bank-to-nurmof', { x: 3013, z: 3355 }, { x: 2998, z: 9843 }],
      ['walk-nurmof-to-falador-bank', { x: 2998, z: 9843 }, { x: 3013, z: 3355 }],
    ] as const).map(([name, from, to]) => ({
      key: `extra:${name}`, script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', String(to.x), String(to.z), '0'], pass: ok,
      presetConfig: { position: { ...from, level: 0 }, varps: { 63: 6, 281: 1000 }, skills: { Magic: 99, Agility: 99, Hitpoints: 99 } },
    })),
    // extra:walk-zanaris-ladder-out: out of Zanaris without runes. The ladder beside the market asks a question first.
    { key: 'extra:walk-zanaris-ladder-out', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', timeoutMs: 180_000, scriptArgs: ['walk-to', '3269', '3167', '0'], pass: ok,
      presetConfig: { position: { x: 2481, z: 4468, level: 0 }, skills: { Hitpoints: 99, Agility: 99 } } },
    // From Burthorpe to the Rellekka Slayer cave over the rocks behind Tenzing's house, with climbing boots on. The back door
    // opens for varp 315 (Death Plateau, the map got).
    { key: 'extra:walk-tenzing-to-slayer-cave', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2796', '3615', '0'], pass: ok,
      presetConfig: { position: { x: 2925, z: 3483, level: 0 }, skills: { Hitpoints: 99, Agility: 99 }, varps: { 302: 61, 314: 80, 315: 8, 317: 50, 335: 110 }, equipment: [{ id: 3105, count: 1, slot: 10 }] } },
    { key: 'extra:walk-fire-altar-to-yanille-bank', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2613', '3092', '0'], pass: ok,
      known: 'the walker stops with "no route (search over 45000 ms) to 2613,3092,0" at every seed (hosted run 47486777492); the cause is not traced',
      presetConfig: { position: { x: 3310, z: 3252, level: 0 }, varps: { 63: 6, 281: 1000 }, skills: { Magic: 99, Agility: 99, Hitpoints: 99 } } },
    // Watchtower teleport from inside the fire altar (2 law, 2 earth; teleport.rs2 needs itwatchtower, varp 212, at 14).
    // It lands on the Watchtower top (magic_spells.dbrow tele_coord 2_45_73_53_41 = 2933,4713,2); the walk to Yanille
    // bank takes the ladder down (quest_itwatchtower.rs2 watchladderdown).
    {
      key: 'extra:watchtower-tele-to-yanille-bank',
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts MEMBERS=1 -- magic teleport watchtower 1 100', 'scripts/aio-logistics.ts walk-to 2613 3092 0'],
      presetConfig: {
        position: { x: 2576, z: 4848, level: 0 },
        varps: { 63: 6, 212: 14, 281: 1000 },
        skills: { Magic: 99, Agility: 99, Hitpoints: 99 },
        inventory: [{ id: 563, count: 2 }, { id: 557, count: 2 }],
      },
      pass: s => /^RESULT ok chain rounds=1 ok=2 failed=0\r?$/m.test(s),
    },
    { key: 'extra:agility-gnome-25-from-village', script: 'scripts/aio-skiller.ts', preset: 'agility_gnome_1', scriptArgs: ['agility', 'order', 'gnome', '25', 'AGI_POTION=0', 'AGI_MAX_TICKS=4000', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=1200'], pass: ok, timeoutMs: 600_000,
      presetConfig: { ...agilityFixturePreset(PRESETS.agility_gnome_1!), position: { x: 2542, z: 3170, level: 0 }, varps: { 111: 9 }, skills: { Attack: 80, Hitpoints: 29, Prayer: 99, Magic: 59, Mining: 99, Woodcutting: 99, Firemaking: 99 } } },
    { key: 'extra:walk-coal-log', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2572', '3464', '0'], pass: ok, presetConfig: { position: { x: 2602, z: 3476, level: 0 }, skills: { Agility: 25, Hitpoints: 43, Prayer: 99, Magic: 74, Attack: 99 } } },
    { key: 'extra:walk-out-of-doric', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3014', '3356', '0'], pass: ok, presetConfig: { position: { x: 2952, z: 3453, level: 0 } } },
    // Hudon's island (Waterfall Quest) has no walkable exit: the walk swims off by the rock to 2527,3413 (WATERFALL_ISLAND_TRAVEL).
    { key: 'extra:walk-off-hudon-island', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2522', '3494', '0'], pass: ok, presetConfig: { position: { x: 2512, z: 3477, level: 0 } } },
    { key: 'extra:walk-out-of-witch-basement', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2900', '3480', '0'], pass: ok, timeoutMs: 300_000, presetConfig: { position: { x: 2907, z: 9873, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    // Ardougne North Bank up to Heckel Funch's shop on level 1 of the Gnome Stronghold: the Eadgar sweep walk. The trip
    // is on another floor, so the walk has no ground path to fall back on (walk/goto.ts WALK_PLAN_WAIT_NO_GROUND).
    { key: 'extra:walk-ardougne-to-heckel-funch', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2493', '3488', '1'], pass: ok, timeoutMs: 600_000, presetConfig: { position: { x: 2618, z: 3332, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99 } } },
    { key: 'extra:walk-out-of-ikov-pocket',script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2619', '3332', '0'], pass: ok, timeoutMs: 600_000, presetConfig: { position: { x: 2639, z: 9737, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 99, Ranged: 99 } } },
    // Troll Romance ends on floor 1 of the Troll Stronghold (route-chain 50032824594 s7: no route from 2840,10049,1).
    // The way out is the stronghold stairs and a top exit (UNGATED_QUEST_PASSAGES), then Trollheim to the target.
    ...([['varrock', '3212', '3424'], ['legends-guild', '2728', '3348']] as const).map(([to, x, z]) => ({
        key: `extra:walk-out-of-troll-stronghold-${to}`, script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', x, z, '0'], pass: ok,
        timeoutMs: 600_000,
        presetConfig: { position: { x: 2840, z: 10049, level: 1 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Agility: 50 }, varps: { 317: 50 } },
    })),
    // The Koschei fight of The Fremennik Trials ends on Thorvald's balcony (viking_thorvald.rs2:419); live HaggisIron had
    // no route from 2667,3692,1. The way down is viking_warrior_ladder_down; the walk goes on to the Seers' bank. (A login
    // in the arena below lands on the ground floor, login.rs2:77-79, so no case starts there.)
    { key: 'extra:walk-off-thorvald-balcony', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2727', '3492', '0'], pass: ok,
      timeoutMs: 300_000, presetConfig: { position: { x: 2667, z: 3692, level: 1 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    // Quest landings that only a quest loc leaves (knowledge/src/free-quest.ts): a stop or a restart there
    // left the next row with no route. Each case walks from the landing to the nearest bank by that loc.
    { key: 'extra:walk-out-of-plague-sewer', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2655', '3283', '0'], pass: ok,
      timeoutMs: 300_000, presetConfig: { position: { x: 2562, z: 9737, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    { key: 'extra:walk-out-of-watchtower-cave', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2612', '3092', '0'], pass: ok,
      timeoutMs: 300_000, presetConfig: { position: { x: 2498, z: 9418, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    { key: 'extra:walk-out-of-hazeel-sewer', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2655', '3283', '0'], pass: ok,
      timeoutMs: 300_000, presetConfig: { position: { x: 2593, z: 9694, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    { key: 'extra:walk-out-of-myreque-hideout', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3512', '3480', '0'], pass: ok,
      timeoutMs: 300_000, presetConfig: { position: { x: 3491, z: 9824, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 } } },
    // HaggisIron after the Miscellania sweep: Rellekka with 3 air, 1 fire and 1 law rune in the pack, the rest in the
    // bank. A bank stop after a teleport takes the runes that the teleport spent (trip.ts runesSpent); the walk passes
    // with no spell replan (walk/goto.ts WALK_REPLAN_NO_SPELLS).
    { key: 'extra:walk-rellekka-to-seers-bank-runes', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2727', '3492', '0'],
      timeoutMs: 300_000, bankSeen: true, pass: s => ok(s) && !s.includes('WALK_REPLAN_NO_SPELLS'),
      presetConfig: {
        position: { x: 2629, z: 3692, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 88, Agility: 85 },
        equipment: [{ id: 3899, count: 1, slot: 3 }],
        inventory: [{ id: 556, count: 3 }, { id: 554, count: 1 }, { id: 563, count: 1 }, { id: 995, count: 60 }, { id: 33, count: 1 }, { id: 946, count: 1 }],
        bank: [{ id: 995, count: 4819 }, { id: 556, count: 100 }, { id: 554, count: 100 }, { id: 563, count: 28 }, { id: 557, count: 93 }, { id: 555, count: 87 }],
      } },
    { key: 'extra:walk-out-of-paterdomus', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3405', '3505', '0'], timeoutMs: 300_000,
      pass: s => ok(s) && /WALK_JOURNAL_REPLAN \{[^\n]*"priestperil":5\}[^\n]*"ok":true/.test(s),
      presetConfig: { position: { x: 3428, z: 9891, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, varps: { 302: 5 } } },
    { key: 'extra:walk-out-of-karamja-east-jungle', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2809', '3086', '0'], pass: ok, timeoutMs: 300_000,
      presetConfig: { position: { x: 2889, z: 3090, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Agility: 1 } } },
    // A live account stood broke at the south Karamja shipyard: the fare job must walk the 423 tiles to Luthas, earn
    // 30 coins and take the ship before the walk to Varrock West can plan.
    { key: 'extra:walk-off-karamja-shipyard-broke', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3185', '3436', '0'], timeoutMs: 600_000,
      presetConfig: { position: { x: 2912, z: 3118, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Agility: 1 }, inventory: [{ id: 379, count: 1 }, { id: 379, count: 1 }] },
      pass: s => ok(s) && /WALK_KARAMJA_FARE .* earned/.test(s) },
    // A broke account at Musa Point with chaos runes (TheFullMonty live): the fare comes from selling runes at
    // Jiminua's General Store, not from Luthas's banana job, and the walk to Varrock West then takes the ship.
    { key: 'extra:karamja-fare-from-runes', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3185', '3436', '0'], timeoutMs: 600_000,
      presetConfig: { position: { x: 2942, z: 3151, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Agility: 1 }, inventory: [{ id: 562, count: 20 }, { id: 379, count: 1 }] },
      pass: s => ok(s) && /WALK_KARAMJA_FARE .* earned .*sold \d+x Chaos rune at jiminua/.test(s) },
    { key: 'extra:owned-bank-observation', script: 'scripts/measure/catalog-integration-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['observer', '{save}'], timeoutMs: 120_000,
      presetConfig: { position: { x: 3085, z: 3250, level: 0 }, skills: { Crafting: 51, Hitpoints: 64 }, inventory: [], equipment: [], bank: [{ id: 995, count: 100470 }, { id: 1623, count: 4 }] },
      pass: s => ok(s) && s.includes('"mode":"observer"') && s.includes('bankObserved=1') && s.includes('"assets":true') && s.includes('"logout":true') },
    { key: 'extra:catalog-dommik-tools', script: 'scripts/measure/catalog-integration-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['tools', '{save}'], timeoutMs: 180_000,
      presetConfig: { position: { x: 3085, z: 3250, level: 0 }, skills: { Crafting: 51, Hitpoints: 64 }, inventory: [], equipment: [], bank: [{ id: 995, count: 100470 }, { id: 1623, count: 4 }] },
      pass: s => ok(s) && s.includes('"mode":"tools"') && s.includes('"assets":true') && s.includes('"logout":true') },
    { key: 'extra:catalog-cut-sapphire', script: 'scripts/measure/catalog-integration-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['cut', '{save}'], timeoutMs: 120_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 20, Hitpoints: 40 }, inventory: [], equipment: [], bank: [{ id: 1623, count: 2 }, { id: 1755, count: 1 }] },
      pass: s => ok(s) && s.includes('"mode":"cut"') && s.includes('"assets":true') && s.includes('"logout":true') },
    { key: 'extra:remote-supply-producer', script: 'scripts/measure/shared-preparation-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['remote', '{bot:b}', '{bot:c}'], timeoutMs: 180_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 20, Hitpoints: 40 }, inventory: [], equipment: [], bank: [] },
      companions: [
        { suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3270, z: 3167, level: 0 }, skills: { Hitpoints: 40 }, inventory: [], equipment: [], bank: [{ id: 995, count: 50072 }] } },
        { suffix: 'c', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3269, z: 3168, level: 0 }, skills: { Hitpoints: 40 }, inventory: [], equipment: [], bank: [{ id: 1739, count: 2 }] } },
      ],
      pass: s => ok(s) && s.includes('"case":"remote-supply-producer"') && s.includes('"completed":2') && s.includes('"fee":2') && s.includes('"retainedReserve":50000') && s.includes('"logoutsConfirmed":true') && s.includes('LOGOUT logged-out logged-out logged-out') },
    { key: 'extra:catalog-finite-producer', script: 'scripts/measure/catalog-integration-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['producer', '{save}'], timeoutMs: 120_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 20, Hitpoints: 40 }, bank: [{ id: 1607, count: 13 }, { id: 2357, count: 13 }, { id: 1592, count: 1 }] },
      pass: s => ok(s) && s.includes('"mode":"producer"') && s.includes('"assets":true') && s.includes('"logout":true') },
    { key: 'extra:catalog-gather-short', script: 'scripts/measure/catalog-integration-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['gather-short', '{save}'], timeoutMs: 120_000,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, inventory: [{ id: 1059, count: 1 }, ...Array.from({ length: 27 }, () => ({ id: 303, count: 1 }))] },
      pass: s => ok(s) && s.includes('"mode":"gather-short"') && s.includes('targetMet=false remaining=1') && s.includes('"assets":true') },
    { key: 'extra:owned-bank-ring-consumer', script: 'scripts/measure/shared-preparation-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['trade', '{bot:b}'], timeoutMs: 120_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 10, Hitpoints: 40 }, inventory: [], equipment: [], bank: [{ id: 2357, count: 1 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3270, z: 3167, level: 0 }, skills: { Crafting: 10, Hitpoints: 40 }, inventory: [], equipment: [], bank: [{ id: 1592, count: 1 }] } }],
      pass: s => ok(s) && s.includes('"case":"owned-bank-ring-consumer"') && s.includes('"completed":1') && s.includes('"banked":{"1635":1}') && s.includes('"logoutsConfirmed":true') && s.includes('LOGOUT logged-out logged-out') },
    { key: 'extra:bank-preflight-tanning-short', script: 'scripts/measure/shared-preparation-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['bank'], timeoutMs: 60_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, bank: [{ id: 1739, count: 2 }] },
      pass: s => ok(s) && s.includes('"shortfalls":{"995":2}') && s.includes('"dispatches":0') && s.includes('"assetsPreserved":true') && s.includes('LOGOUT logged-out') },
    { key: 'extra:loot-wildcard-ignore', script: 'scripts/measure/shared-preparation-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['loot'], timeoutMs: 60_000,
      presetConfig: { position: { x: 3253, z: 3421, level: 0 }, skills: { Defence: 99, Hitpoints: 99 } },
      pass: s => ok(s) && s.includes('"pickups":[1511,1511]') && s.includes('"banked":{"1511":2}') && s.includes('"ignoredPicked":false') && s.includes('LOGOUT logged-out') },
    { key: 'extra:hunt-restock-partial-glory', script: 'scripts/measure/shared-preparation-proof.ts', preset: 'fresh_lumbridge', scriptArgs: ['partial'], timeoutMs: 60_000,
      presetConfig: { position: { x: 3092, z: 3496, level: 0 }, skills: { Prayer: 43, Hitpoints: 40 }, bank: [{ id: 861, count: 1 }, { id: 139, count: 2 }, { id: 1706, count: 1 }, { id: 385, count: 4 }] },
      pass: s => ok(s) && s.includes('"restocks":2') && s.includes('"glory":1706') && s.includes('"prayerDoses":6') && s.includes('"assetsPreserved":true') && s.includes('LOGOUT logged-out') },
    { key: 'extra:progressive-cooking-entry', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: planProgressiveSkiller('cooking', 1, 15)[0]!.step.args,
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, skills: { Cooking: 1 }, inventory: [], bank: [{ id: 2138, count: 12 }] },
      pass: s => ok(s) && Number(/"level":(\d+)/.exec(s)?.[1] ?? 0) >= 15 && s.includes('LOGOUT logged-out') },
    { key: 'extra:progressive-crafting-entry', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: planProgressiveSkiller('crafting', 1, 2)[0]!.step.args,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 1 }, inventory: [], bank: [{ id: 1741, count: 1 }, { id: 1733, count: 1 }, { id: 1734, count: 5 }] },
      pass: s => ok(s) && /"completed":1\b/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'extra:bank-job-cook-lobster', script: 'scripts/aio-skiller.ts', preset: 'cook_food_catherby', scriptArgs: ['bank-job', COOK_JOB_PATH], pass: s => ok(s) && s.includes('cooking_generic_lobster') },
    { key: 'extra:inventory-best-effort', script: 'scripts/aio-skiller.ts', preset: 'bank_gems', scriptArgs: ['crafting', 'inventory', 'cut-dragonstone', 'MAX_MAKE=180', 'CAP=1100', 'MEMBERS=1', 'ORDER_MODE=best-effort'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Crafting: 55 }, inventory: [{ id: 1755, count: 1 }], bank: [{ id: 1631, count: 5 }] },
      pass: s => ok(s) && /"made":5,"banked":5\b/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'extra:inventory-stock-target', script: 'scripts/aio-skiller.ts', preset: 'bank_gems', scriptArgs: ['crafting', 'inventory', 'cut-diamond', 'MAX_MAKE=7', 'CAP=600', 'PRODUCT_TARGET=7'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Crafting: 43 }, inventory: [{ id: 1755, count: 1 }], bank: [{ id: 1617, count: 10 }, { id: 1601, count: 4 }] },
      pass: s => ok(s) && /"made":3,"banked":3\b/.test(s) },
    { key: 'extra:inventory-unlock-level', script: 'scripts/aio-skiller.ts', preset: 'bank_gems', scriptArgs: ['crafting', 'inventory', 'identify:ranarr_weed', 'MAX_MAKE=20', 'CAP=400', 'MEMBERS=1', 'ORDER_MODE=level', 'TARGET_LEVEL=30', 'TRAIN_SKILL=Herblore'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Herblore: 25 }, inventory: [], bank: [{ id: 207, count: 20 }] },
      pass: s => ok(s) && /"made":14,"banked":14\b/.test(s) && s.includes('LOGOUT logged-out') },
    { key: 'extra:inventory-unlock-level-met', script: 'scripts/aio-skiller.ts', preset: 'bank_gems', scriptArgs: ['crafting', 'inventory', 'identify:ranarr_weed', 'MAX_MAKE=20', 'CAP=400', 'MEMBERS=1', 'ORDER_MODE=level', 'TARGET_LEVEL=30', 'TRAIN_SKILL=Herblore'],
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Herblore: 30 }, inventory: [], bank: [{ id: 207, count: 20 }] },
      pass: s => ok(s) && /"made":0,"banked":0\b/.test(s) && s.includes('"targetLevel":30,"level":30') && !s.includes('DEPOSIT_RECEIPT') },
    { key: 'extra:jewellery-trip-env-order', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['crafting', 'jewellery-trip', 'RECIPE=gold_ring', 'TARGET=1', 'BATCH=1', 'CAP=800'],
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Crafting: 10 }, bank: [{ id: 2357, count: 1 }, { id: 1592, count: 1 }] },
      pass: s => ok(s) && s.includes('LOGOUT logged-out') },
    { key: 'extra:shop-jiminua', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-buy', 'jiminua', '6000', 'ITEMS=antipoison', 'STOCK_TARGET=10', 'STOP_AT_TARGET=1', 'MAX_ITEMS=10', 'MAX_SPEND=10000', 'COIN_RESERVE=1000', 'NO_BUY_TICKS=40'],
      pass: s => ok(s) && /boughtTotal=10 bankedTotal=10 /.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, bank: [{ id: 995, count: 20000 }] } },
    { key: 'extra:shop-jiminua-pestle', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-buy', 'jiminua', '6000', 'ITEMS=pestle and mortar', 'STOCK_TARGET=1', 'STOP_AT_TARGET=1', 'MAX_ITEMS=1', 'MAX_SPEND=10000', 'COIN_RESERVE=1000', 'NO_BUY_TICKS=40'],
      pass: s => ok(s) && /boughtTotal=1 bankedTotal=1 /.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 2619, z: 3332, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, bank: [{ id: 995, count: 20000 }] } },
    { key: 'extra:shop-jiminua-restock', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-buy', 'jiminua', '6000', 'ITEMS=antipoison', 'STOCK_TARGET=12', 'STOP_AT_TARGET=1', 'MAX_ITEMS=12', 'MAX_SPEND=10000', 'COIN_RESERVE=1000', 'NO_BUY_TICKS=400', 'STALL_TICKS=0', 'BLIND_BUY=1'],
      pass: s => ok(s) && /boughtTotal=12 bankedTotal=12 /.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 2654, z: 3283, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 }, bank: [{ id: 995, count: 20000 }] } },
    { key: 'extra:gear-shop-zeke', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-buy', 'zeke', '1200', 'ITEMS=Iron scimitar', 'STOCK_TARGET=1', 'STOP_AT_TARGET=1', 'BANK_PACK=1', 'BANK_AT=0', 'NO_BUY_TICKS=25', 'FLOAT=1100', 'COIN_RESERVE=200', 'MAX_SPEND=900'],
      pass: s => ok(s) && /boughtTotal=1 bankedTotal=1 /.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, bank: [{ id: 995, count: 5000 }] } },
    { key: 'extra:gear-shop-data', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-buy', 'data:armourshop', '1200', 'ITEMS=Iron platebody', 'STOCK_TARGET=1', 'STOP_AT_TARGET=1', 'BANK_PACK=1', 'BANK_AT=0', 'NO_BUY_TICKS=25', 'FLOAT=1400', 'COIN_RESERVE=200', 'MAX_SPEND=1200'],
      pass: s => ok(s) && /boughtTotal=1 bankedTotal=1 /.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 3253, z: 3420, level: 0 }, bank: [{ id: 995, count: 5000 }] } },
    { key: 'extra:shop-jukat', script: 'scripts/aio-market.ts', preset: 'fresh_lumbridge', scriptArgs: ['shop-buy', 'jukat', '4000', 'STOCK_TARGET=3', 'STOP_AT_TARGET=1', 'BANK_AT=0', 'NO_BUY_TICKS=600', 'STALL_TICKS=0', 'COIN_RESERVE=5000', 'FLOAT=400000'],
      pass: s => ok(s) && /boughtTotal=3 bankedTotal=3 /.test(s) && /realm-leave t=\d+ out=1 weapon=1333/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2581, z: 3298, level: 0 }, varps: { 147: 6 }, skills: { Attack: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }], bank: [{ id: 772, count: 1 }, { id: 995, count: 400000 }, { id: 1601, count: 1 }] } },
    ...([['look', 'look', 'first', 2], ['blind', 'blind', 'last', 2], ['ahead', 'blind', 'first', 0]] as const).map(([name, mode, order, units]): BenchCase => ({
      key: `extra:shop-jukat-rival-${name}`, script: 'scripts/measure/shop-rival.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['{bot:b}', order, mode, 'shop-buy', 'jukat', '4000', 'BLIND_BUY=1', 'STOCK_TARGET=2', 'STOP_AT_TARGET=1', 'BANK_AT=0', 'NO_BUY_TICKS=1200', 'STALL_TICKS=0', 'COIN_RESERVE=5000', 'FLOAT=400000'],
      pass: s => ok(s) && s.includes(`boughtTotal=${units} bankedTotal=${units} `) && s.includes(units ? 'stop=stock-target' : 'stop=stock-wait') && s.includes('rival end') && s.includes('out=1'), timeoutMs: 900_000,
      presetConfig: { position: { x: 2581, z: 3298, level: 0 }, varps: { 147: 6 }, bank: [{ id: 772, count: 1 }, { id: 995, count: 400000 }, { id: 1601, count: 1 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 2484, z: 4453, level: 0 }, varps: { 147: 6 }, inventory: [{ id: 995, count: 3000000 }] } }],
    })),
    // The Iron Man shop guard at Lundail's laws: alone, beside a player who sells nothing, and while that player fills the shelf.
    ...(['alone', 'watched', 'fill'] as const).map((mode): BenchCase => ({
      key: `extra:shop-fill-${mode}`, script: 'scripts/measure/shop-fill.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b}', mode],
      pass: s => ok(s) && s.includes(`shop-fill mode=${mode} `), timeoutMs: 600_000,
      presetConfig: { position: { x: 2534, z: 4717, level: 0 }, inventory: [{ id: 995, count: 50000 }] },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 2535, z: 4717, level: 0 }, inventory: [{ id: 563, count: 400 }] } }],
    })),
    // The strict Ironman smith-magic shopping trip: from the Ardougne south bank to the Magic Guild store (Magic 66 door),
    // a staff of fire, then the row's 595 nature runes, each banked at Yanille, then the walk to the zoo iron rocks
    // (one login a step, scripts/chain.ts).
    {
      key: 'extra:magic-guild-trip', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 900_000,
      scriptArgs: [
        'scripts/aio-market.ts ITEMS=^Staff.of.fire$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 NO_BUY_TICKS=40 -- shop-buy magic_guild 3000',
        'scripts/aio-market.ts ITEMS=^Nature.rune$ STOCK_TARGET=595 STOP_AT_TARGET=1 MAX_ITEMS=595 MAX_SPEND=48000 FLOAT=48100 COIN_RESERVE=0 BANK_PACK=1 BANK_AT=0 NO_BUY_TICKS=40 -- shop-buy magic_guild 3000',
        'scripts/aio-logistics.ts walk-to 2603 3234 0',
      ],
      pass: (s: string) => /^RESULT ok(?: |$)/m.test(s) && /boughtTotal=1 bankedTotal=1 /.test(s) && /boughtTotal=595 bankedTotal=595 /.test(s) && /ok=3 failed=0/.test(s),
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Magic: 66, Hitpoints: 99, Agility: 75 }, bank: [{ id: 995, count: 60000 }] },
    },
    { key: 'extra:smith-rune-chainbody', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=1113', 'MAX_MAKE=1', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":1,"banked":1/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 99 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2363, count: 3 }] } },
    { key: 'extra:smith-rune-platelegs', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=1079', 'MAX_MAKE=1', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":1,"banked":1/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 99 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2363, count: 3 }] } },
    { key: 'extra:smelt-bronze-from-varrock', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'smelt', '900', 'bronze', 'MAX_MAKE=5', 'ORE_RESERVE=0'],
      pass: s => ok(s) && /"made":5\b/.test(s) && /"banked":5\b/.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 1 }, inventory: [{ id: 995, count: 100 }], bank: [{ id: 436, count: 5 }, { id: 438, count: 5 }] } },
    { key: 'extra:smith-bronze-dagger-from-falador', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '1200', 'PRODUCT_ID=1205', 'MAX_MAKE=1', 'BAR_RESERVE=0'],
      pass: s => ok(s) && /"made":1,"banked":1/.test(s), timeoutMs: 600_000,
      presetConfig: { position: { x: 3013, z: 3355, level: 0 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2349, count: 1 }] } },
    { key: 'extra:smith-rune-full-helm', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=1163', 'MAX_MAKE=1', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":1,"banked":1/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 99 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2363, count: 2 }] } },
    { key: 'extra:smith-iron-arrowtips', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=40', 'MAX_MAKE=2', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":2,"banked":30/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 20 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2351, count: 2 }] } },
    // Fletching candidate b: the account's own iron bars as arrowheads (1 bar an action, 15 heads) against Loop A's
    // platebodies (5 bars an action); smithing.rs2 gives the same XP a bar, so the cost is the extra anvil actions.
    { key: 'extra:smith-iron-arrowtips-27', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '900', 'PRODUCT_ID=40', 'MAX_MAKE=27', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":27,"banked":405/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 99 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2351, count: 27 }] } },
    { key: 'extra:smith-iron-platebody-25', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '900', 'PRODUCT_ID=1115', 'MAX_MAKE=5', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":5,"banked":5/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 99 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2351, count: 25 }] } },
    // Strict Ironman smith-magic legs (packages/planner/src/ironman-boards.json): the zoo iron kept, Superheated at the
    // rocks (site) or on the walk to the Ardougne south bank (weave), banked as bars; the bars smithed into iron
    // platebodies at the Varrock west anvil; the platebodies High Alched from the bank. Skills are the row's start.
    // `-addy49`: the same loop before the rune pickaxe (adamant pickaxe, Mining 49); `-long`: 10 trips, so run energy
    // reaches its steady state.
    ...([['site', '', 1275, 64, 3], ['weave', '', 1275, 64, 3], ['weave', '-addy49', 1271, 49, 3], ['weave', '-long', 1271, 49, 10]] as const).map(([mode, tag, pick, mining, trips]): BenchCase => ({
      key: `extra:zoo-superheat-${mode}${tag}`, script: 'scripts/measure/zoo-superheat-bank.ts', preset: 'fresh_lumbridge', scriptArgs: [String(trips), mode],
      pass: (s: string) => ok(s) && new RegExp(`zoo-superheat \\{"mode":"${mode}","trips":${trips},"ores":${trips * 23},"bars":${trips * 23},`).test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: mining, Magic: 66, Smithing: 87, Attack: 99, Agility: 75, Hitpoints: 50 },
        equipment: [{ id: 1387, count: 1, slot: 3 }], inventory: [{ id: pick, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 561, count: trips * 23 + 10 }] },
    })),
    // The adamant axe detour: Draynor bank -> Lumbridge Swamp east mine (1 adamantite, 6 coal, Superheat) -> the anvil at
    // 2999,3144 -> the Draynor willows, at Mining 84 and Smithing 71. wc-3t-draynor keeps the steel axe: the Superheat needs
    // a nature rune, which no strict row buys (other bot farms empty the rune shops).
    { key: 'extra:adamant-axe-make', script: 'scripts/measure/adamant-axe-make.ts', preset: 'fresh_lumbridge', scriptArgs: [], timeoutMs: 900_000,
      output: /"ticks":(\d+)/, pass: (s: string) => ok(s) && /adamant-axe \{"ticks":\d+,"axe":1,/.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Mining: 84, Smithing: 71, Magic: 66, Attack: 70, Defence: 50, Hitpoints: 60, Agility: 50 },
        equipment: [{ id: 1387, count: 1, slot: 3 }], inventory: [{ id: 1271, count: 1 }, { id: 2347, count: 1 }, { id: 561, count: 5 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] } },
    // The strict zoo iron route (scripts/route/zoo-iron.ts, planner row mine-zoo-iron) from the Ardougne south bank: the
    // bronze starter pickaxe, the knife and a bronze axe from the bank, one log cut beside the rocks, then knife-reset
    // mining with the ore dropped. Mining 64 to 66 keeps the case short.
    { key: 'extra:zoo-iron-route-66', script: 'scripts/route/zoo-iron.ts', preset: 'fresh_lumbridge', scriptArgs: ['66'], timeoutMs: 600_000,
      output: /"ticks":(\d+)/, pass: (s: string) => ok(s) && /zoo-iron \{"ok":true,"mining":66,/.test(s),
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Mining: 64, Hitpoints: 10 }, bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1351, count: 1 }] } },
    // The same route with one load banked for Smithing before the drop phase, and the last load after it: 25 + 25 of the 75
    // ores of Mining 64 to 72.
    { key: 'extra:zoo-iron-route-bank', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', scriptArgs: ['scripts/route/zoo-iron.ts 72 BANK_IRON=49'], timeoutMs: 600_000,
      output: /"ticks":(\d+)/, pass: s => /ok=1 failed=0/.test(s) && /zoo-iron \{"ok":true,"mining":72,"ores":75,"banked":50,/.test(s),
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Mining: 64, Hitpoints: 10 }, bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1351, count: 1 }] } },
    // The same detour with no rune: the bar smelted at a furnace (smelting.rs2 use_furnace). Skills and kit are the plan's
    // at wc-3t-draynor (rune-pickaxe runs first; dig-site passes Mining 85; knights-sword ends near Smithing 87;
    // dorics-quest done, varp 31 doricquest 100). swamp-*: the Lumbridge Swamp east mine and the Lumbridge furnace;
    // dwarf-*: the Dwarven Mine rocks north of the Mining Guild door and the Falador furnace.
    ...(['swamp-lumbridge-thurgo', 'swamp-lumbridge-varrock', 'dwarf-falador-doric', 'dwarf-falador-thurgo'] as const).map((route): BenchCase => ({
      key: `extra:adamant-axe-${route}`, script: 'scripts/measure/adamant-axe-make.ts', preset: 'fresh_lumbridge', scriptArgs: [`ROUTE=${route}`], timeoutMs: 900_000,
      output: /"ticks":(\d+)/, pass: (s: string) => ok(s) && new RegExp(`adamant-axe \\{"ticks":\\d+,"axe":1,"route":"${route}",`).test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, varps: { 31: 100 }, skills: { Mining: 85, Smithing: 87, Attack: 70, Defence: 50, Hitpoints: 60, Agility: 50 },
        inventory: [{ id: 1275, count: 1 }, { id: 2347, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] },
    })),
    // The same zoo loop without Superheat (no nature runes: other farms empty the rune shops, and a strict nature talisman
    // is a 1-in-1,024 surface drop): the ore walked to the Ardougne south bank, for a furnace smelt later.
    { key: 'extra:zoo-iron-ore-long', script: 'scripts/measure/zoo-superheat-bank.ts', preset: 'fresh_lumbridge', scriptArgs: ['10', 'ore'],
      pass: (s: string) => ok(s) && /zoo-superheat \{"mode":"ore","trips":10,"ores":\d+,"bars":0,/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2603, z: 3234, level: 0 }, skills: { Mining: 49, Magic: 66, Smithing: 87, Attack: 99, Agility: 75, Hitpoints: 50 },
        inventory: [{ id: 1271, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }] } },
    // Banked iron ore smelted at the Al Kharid furnace: smelting.rs2 refines iron half the time without a ring of forging.
    { key: 'extra:smelt-iron-40', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'smelt', '2500', 'iron', 'MAX_MAKE=40', 'ORE_RESERVE=0'],
      pass: s => ok(s) && /"made":40,"banked":40/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Smithing: 87 }, bank: [{ id: 440, count: 140 }] } },
    // The strict furnace loop's two walks: the zoo ore banked at Ardougne south is smelted from Al Kharid bank, and the bars
    // are smithed at the Varrock west anvil. The toll gate takes 10 coins. One walk-to from Ardougne to Al Kharid finds no
    // route inside its 15-second search, so the leg is two walks through Draynor bank.
    { key: 'extra:walk-ardougne-draynor', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3092', '3243', '0'], pass: ok, timeoutMs: 600_000,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, skills: { Agility: 75 }, inventory: [{ id: 995, count: 100 }] } },
    // The reverse walk, Draynor bank to the Ardougne fence (the Curse spot of magic own-curse). With the fares the best
    // route is the ferries by Port Sarim and Brimhaven (route cost 472); with no coins the land route costs 733.
    { key: 'extra:walk-draynor-ardougne', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2664', '3339', '0'], pass: ok, timeoutMs: 600_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Agility: 75 }, inventory: [{ id: 995, count: 100 }] } },
    { key: 'extra:walk-draynor-alkharid', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3269', '3167', '0'], pass: ok, timeoutMs: 600_000,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Agility: 75 }, inventory: [{ id: 995, count: 100 }] } },
    { key: 'extra:walk-alkharid-varrock-west', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '3185', '3436', '0'], pass: ok, timeoutMs: 600_000,
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Agility: 75 }, inventory: [{ id: 995, count: 100 }] } },
    // Strict Curse runes with no rune shop: a staff of earth (Zaff, staffshop) frees the earth runes, so a cast takes the
    // account's own body and water runes. Water from Draynor bank (ruins 3185,3165).
    skiller('runecraft', 'bank-craft', 'fresh_lumbridge', ['99', 'RUNE_ALTAR=water', 'ESSENCE_TARGET=54', 'CAP=3000'], {
      key: 'extra:rc-water-draynor',
      presetConfig: {
        position: { x: 3092, z: 3243, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Runecraft: 99, Hitpoints: 99, Defence: 99, Agility: 99 },
        bank: [{ id: 1436, count: 54 }, { id: 1444, count: 1 }],
      },
      pass: s => {
        const receipt = s.match(/^RUNE_BANK_CRAFT_RESULT (.+)$/m)?.[1];
        if (!ok(s) || !loggedOutOnce(s) || !receipt) return false;
        const r = JSON.parse(receipt);
        return r.ok === true && r.altar === 'water' && r.consumed === 54 && r.xp === 54 * 150 && r.xpBalanced === true && r.bankEssence === 0;
      },
    }),
    // The staff of earth from Zaff (varrock.inv staffshop stock 2, staves.obj 1,500), bought from the Varrock west bank.
    {
      key: 'extra:zaff-staff-earth', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: ['scripts/aio-market.ts ITEMS=^Staff.of.earth$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 NO_BUY_TICKS=40 -- shop-buy zaff 1500'],
      pass: (s: string) => /^RESULT ok(?: |$)/m.test(s) && /boughtTotal=1 bankedTotal=1 /.test(s) && /ok=1 failed=0/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Hitpoints: 99 }, bank: [{ id: 995, count: 3000 }] },
    },
    // The thieve-knights row's Digsite and Shilo ropes (plan-stages.ts DIG_ROPE_STEP) from Aemad's shop (adventurershop, 20 ropes),
    // from the knights' spot with the row's coins banked.
    {
      key: 'extra:dig-ropes-from-knights', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: ['scripts/aio-market.ts ITEMS=^Rope$ STOCK_TARGET=6 STOP_AT_TARGET=1 MAX_ITEMS=6 MAX_SPEND=200 FLOAT=200 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy data:adventurershop 600'],
      pass: (s: string) => /^RESULT ok(?: |$)/m.test(s) && /boughtTotal=6 bankedTotal=6 /.test(s) && /ok=1 failed=0/.test(s),
      presetConfig: { position: { x: 2653, z: 3302, level: 0 }, skills: { Attack: 99, Strength: 83, Thieving: 99, Hitpoints: 40 }, bank: [{ id: 995, count: 25000 }] },
    },
    // A mithril scimitar from Zeke (Al Kharid scimitarshop) from the Al Kharid bank: the Tourist Trap row's weapon for
    // the fire-quest demons (sweep-plan.ts fireMeleeWeapon).
    {
      key: 'extra:zeke-mithril-scimitar', script: 'scripts/chain.ts', preset: 'fresh_lumbridge', timeoutMs: 600_000,
      scriptArgs: ['scripts/aio-market.ts ITEMS=^Mithril.scimitar$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zeke 1500'],
      pass: (s: string) => /^RESULT ok(?: |$)/m.test(s) && /boughtTotal=1 bankedTotal=1 /.test(s) && /ok=1 failed=0/.test(s),
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Attack: 99, Strength: 83, Hitpoints: 40 }, bank: [{ id: 995, count: 25000 }] },
    },
    // Curse over the Ardougne fence with the staff of earth worn and only body and water runes banked.
    { ...skiller('magic', 'splash', 'fresh_lumbridge', ['66', '3000'], { presetConfig: { position: { x: 2615, z: 3332, level: 0 }, skills: { Magic: 61, Hitpoints: 99 }, bank: [{ id: 1385, count: 1 }, { id: 559, count: 70 }, { id: 555, count: 210 }] } }),
      key: 'extra:magic-curse-staff-earth', timeoutMs: 900_000 },
    // The body talisman for the account's own body runes: hill giants south of the Ardougne zoo (giant.rs2 1 in 64).
    { key: 'extra:giant-body-talisman', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '8000', 'giant', 'MAX_KILLS=400', 'UNTIL_ITEM=body talisman'], output: /kills=(\d+)/, timeoutMs: 900_000,
      pass: s => ok(s) && /held=true/.test(s) && /targetMet=true/.test(s),
      presetConfig: { position: { x: 2545, z: 3144, level: 0 }, skills: { Attack: 60, Strength: 60, Defence: 60, Hitpoints: 60 }, equipment: [{ id: 1333, count: 1, slot: 3 }, { id: 1113, count: 1, slot: 4 }, { id: 1079, count: 1, slot: 7 }], inventory: Array.from({ length: 5 }, () => ({ id: 379, count: 1 })) } },
    // Prayer 99 for the Ironman row pray-finish: Edgeville dungeon hill giants with melee 99, burying each big bone on the
    // spot (BURY_BONES=1, tick-combat.ts BURY_BONES_IDS). Hosted run 48753437453: 60 kills in 2367/2108/2165 ticks, 58 big
    // bones buried (9.2-10.3 Prayer XP a tick); the blue dragon camp is 8.2 on the bench (ironman-boards.json).
    { key: 'extra:giant-bury-big-bones-99', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '3000', 'giant', 'MAX_KILLS=60', 'BURY_BONES=1', 'BANK_PACK=1'], output: /kills=(\d+)/, timeoutMs: 900_000,
      pass: s => ok(s) && /kills=(?:[6-9]\d|\d{3,})/.test(s),
      presetConfig: { position: { x: 3117, z: 9850, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 83 }, equipment: [{ id: 1287, count: 1, slot: 3 }], inventory: Array.from({ length: 10 }, () => ({ id: 333, count: 1 })), bank: [{ id: 333, count: 200 }] } },
    // PRAYER_TARGET stops the same run at a Prayer level before MAX_KILLS: Prayer 40 to 41 is 1,210 XP, 4 big bones at
    // 375, far below the 400 kills.
    { key: 'extra:giant-bury-prayer-target', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '3000', 'giant', 'MAX_KILLS=400', 'BURY_BONES=1', 'BANK_PACK=1', 'PRAYER_TARGET=41'], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: s => ok(s) && /targetMet=true/.test(s) && /kills=(?:[1-9]|[1-3]\d)\b/.test(s),
      presetConfig: { position: { x: 3117, z: 9850, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 40 }, equipment: [{ id: 1287, count: 1, slot: 3 }], inventory: Array.from({ length: 10 }, () => ({ id: 333, count: 1 })), bank: [{ id: 333, count: 200 }] } },
    // The Ironman account reaches pray-finish wearing its magic shortbow: RECONCILE_LOADOUT=1 swaps to the banked adamant sword
    // before the giants.
    { key: 'extra:giant-bury-reconcile-from-bow', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '3000', 'giant', 'MAX_KILLS=400', 'BURY_BONES=1', 'BANK_PACK=1', 'RECONCILE_LOADOUT=1', 'PRAYER_TARGET=41'], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: s => ok(s) && /targetMet=true/.test(s) && /kills=(?:[1-9]|[1-3]\d)\b/.test(s),
      presetConfig: { position: { x: 3092, z: 3496, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 40 }, equipment: [{ id: 861, count: 1, slot: 3 }, { id: 884, count: 35, slot: 13 }], bank: [{ id: 1287, count: 1 }, { id: 333, count: 200 }] } },
    // Every melee board complete and Ranged open: the aio-fighter giant run (runMeleeGatherCli) picks the open-board kit
    // at its start, wields the magic shortbow and iron arrows from the pack in place of the sword, and fights with the
    // bow (packages/workers/src/combat/open-board-kit.ts). The pass needs the ranged pick at the start, before any kill.
    // The run reads no bank before its first bank trip (bankObservation is null with the bank closed), so the bow
    // starts in the pack.
    { key: 'extra:giant-open-ranged-bow', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '1500', 'giant', 'MAX_KILLS=15'], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: s => ok(s) && /OPEN_BOARD_KIT \{"style":"ranged","target":"[a-z_]+","at":"start"\}/.test(s) && /kills=(?:1[0-9]|[2-9]\d)\b/.test(s),
      presetConfig: { position: { x: 3092, z: 3496, level: 0 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 70, Prayer: 40 }, equipment: [{ id: 1287, count: 1, slot: 3 }],
        inventory: [{ id: 861, count: 1 }, { id: 884, count: 300 }], bank: [{ id: 884, count: 300 }, { id: 333, count: 200 }] } },
    // A giant run that starts upstairs beside the Camelot Castle chapel altar (2749,3497,1), where the Ironman account
    // logged out after an altar recharge: the fight walks down before its Edgeville travel.
    { key: 'extra:giant-bury-from-camelot-upstairs', script: 'scripts/aio-fighter.ts', preset: 'fresh_lumbridge', scriptArgs: ['giant', '3000', 'giant', 'MAX_KILLS=400', 'BURY_BONES=1', 'BANK_PACK=1', 'RECONCILE_LOADOUT=1', 'PRAYER_TARGET=41'], output: /kills=(\d+)/, timeoutMs: 600_000,
      pass: s => ok(s) && /targetMet=true/.test(s),
      presetConfig: { position: { x: 2749, z: 3497, level: 1 }, skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Magic: 82, Prayer: 40 }, equipment: [{ id: 1359, count: 1, slot: 3 }], bank: [{ id: 333, count: 200 }] } },
    { key: 'extra:smith-iron-platebody-banked', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '1500', 'PRODUCT_ID=1115', 'MAX_MAKE=25', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":25,"banked":25/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 87 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2351, count: 125 }] } },
    { key: 'extra:magic-alch-platebody-banked', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['magic', 'items', 'high-alch', 'iron_platebody', '54', '1500'],
      pass: s => ok(s) && /"casts":54,/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Magic: 90 }, equipment: [{ id: 1387, count: 1, slot: 3 }], inventory: [{ id: 561, count: 54 }], bank: [{ id: 1115, count: 54 }] } },
    // The ironman row magic-alch-lundail with 465 coins, no fire staff, no natures or laws, 10 iron platebodies and 354
    // willow longbows banked (live FastHaggis before it) at the Varrock west bank: bows sold there pay the staff and the
    // first natures (market/stock-staff.ts), then the Lundail trip casts and buys every rune. The row's stage receipt needs the plan's
    // 109 quest points and nine 99s, so the preset completes quests and sets those skills.
    { key: 'extra:alch-row-farm', script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'magic-alch-lundail'], timeoutMs: 900_000,
      pass: s => !/^PLAN_ROW_FARM /m.test(s) && /^PLAN_ROW_DONE /m.test(s)
        && ['stock-staff.ts', 'lundail-laws.ts'].every(step => new RegExp(`^PLAN_ROW_STEP .*${step}.*"result":"RESULT ok`, 'm').test(s)),
      presetConfig: { position: { x: 3188, z: 3427, level: 0 }, varps: questPointVarps(109),
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Thieving: 99, Magic: 70, Mining: 99, Woodcutting: 99, Firemaking: 99, Fishing: 99,
          Cooking: 99, Crafting: 99, Smithing: 99, Fletching: 99, Ranged: 99 },
        bank: [{ id: 995, count: 465 }, { id: 1329, count: 1 }, { id: 1115, count: 10 }, { id: 847, count: 354 }, { id: 556, count: 68 }, { id: 333, count: 20 }] } },
    // TUTAB_LAW_STEP (plan-stages.ts) from the two places where the Lundail trip ends, the Varrock east bank and the lever in
    // Ardougne: Monkey Madness and its training complete (%mm_main 10), the coins of the cellar's alchs, and no law rune.
    ...([['', { x: 3252, z: 3420, level: 0 }], ['-ardougne', { x: 2618, z: 3332, level: 0 }]] as const).map(([suffix, position]) => (
        { key: `extra:tutab-runes${suffix}`, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
          scriptArgs: ['scripts/route/tutab-runes.ts LAWS=189 RUNES_HELD=554:70,555:100,556:200,557:15'], timeoutMs: 600_000,
          pass: (s: string) => ok(s) && /TUTAB_LAWS .*"laws":189/m.test(s), output: /TUTAB_LAWS .*"ticks":(\d+)/,
          presetConfig: { position, varps: { 111: 9, 150: 160, ...PRESETS.quest_mm_s130!.varps, 365: 10 },
            skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 90 },
            bank: [{ id: 995, count: 30_000 }, { id: 4021, count: 1 }, { id: 4031, count: 1 }, { id: 556, count: 97 }, { id: 554, count: 21 }, { id: 333, count: 20 }] } })),
    // SLAYER_SCIMITAR_STEP (plan-stages.ts) from the south bank of East Ardougne, where the knight farm of its coins ends.
    ...([
        ['atoll-scimitar', 'SCIMITAR=1', undefined, /TUTAB_LAWS .*"scimitar":1/],
        // The laws of the last quests from the shop beside it: 37 of them, as many as the row buys with 164 in the bank.
        ['atoll-scimitar-laws', 'SCIMITAR=1', undefined, /TUTAB_LAWS .*"laws":5[56],.*"scimitar":1/],
        // The last one of the shelf, at 106,000 coins.
        ['atoll-scimitar-last', 'SCIMITAR=1', 1, /TUTAB_SHELF \{"id":4587,"shelf":1,[\s\S]*"spent":106000[\s\S]*TUTAB_LAWS .*"scimitar":1/],
        // A shelf that stays empty: four logged-out waits of one restock, two of three, then the way home without the blade.
        ['atoll-scimitar-empty', 'SCIMITAR=1 SCIMITAR_WAITS=6', 0, /(?:offline=500 [\s\S]*){4}(?:offline=1500 [\s\S]*){2}TUTAB_LAWS .*"scimitar":0/],
        // No logged-out wait is possible, as behind a closed release gate: the account looks again online, 14 times.
        ['atoll-scimitar-online', 'SCIMITAR=1', 0, /(?:SCIMITAR_ONLINE_WAIT[\s\S]*){14}TUTAB_LAWS .*"scimitar":0/],
    ] as const).map(([name, args, shelf, pass]): BenchCase => ({ key: `extra:${name}`, solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: [`scripts/route/tutab-runes.ts LAWS=${name === 'atoll-scimitar-laws' ? 56 : 0} ${args}`], timeoutMs: 600_000, offlineWait: name !== 'atoll-scimitar-online',
      ...(shelf === undefined ? {} : { engineEnv: { SIM_LIVE_SHELVES: `mm_scimitar_shop2:4587=${shelf}` } }),
      pass: s => ok(s) && pass.test(s), output: /TUTAB_LAWS .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, varps: { 111: 9, 150: 160, ...PRESETS.quest_mm_s130!.varps, 365: 10 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 90 },
        bank: [{ id: 995, count: 126_000 }, { id: 4021, count: 1 }, { id: 4031, count: 1 }, { id: 563, count: 20 }, { id: 556, count: 97 }, { id: 554, count: 21 }, { id: 333, count: 20 }] } })),
    { key: 'extra:pick-first', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts thieving knights TARGET_COINS=5000 TICKS=2000', 'scripts/aio-market.ts ITEMS=^Rune.pickaxe$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=32000 FLOAT=32000 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=700 -- shop-buy nurmof 3000', 'scripts/route/rune-axe.ts CAP=5000'], timeoutMs: 600_000, offlineWait: true,
      pass: s => ok(s) && /LEG smith/i.test(s), output: /LEG smith\w* (\d+)/i,
      presetConfig: { position: { x: 2937, z: 9883, level: 0 }, varps: { 111: 9, 150: 160, ...PRESETS.quest_mm_s130!.varps, 365: 10, 31: 100, 188: 15 },
        skills: { Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Ranged: 99, Prayer: 86, Magic: 99, Cooking: 99, Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99, Herblore: 87, Agility: 99, Thieving: 99 },
        inventory: [{ id: 1265, count: 1 }, { id: 2347, count: 1 }, { id: 946, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }, { id: 453, count: 1 }],
        bank: [{ id: 558, count: 1 }, { id: 303, count: 1 }, { id: 1205, count: 1 }, { id: 1171, count: 1 }, { id: 882, count: 25 }, { id: 1601, count: 2 }, { id: 2357, count: 3 }, { id: 76, count: 1 }, { id: 292, count: 1 }, { id: 552, count: 1 }, { id: 294, count: 1 }, { id: 297, count: 1 }, { id: 589, count: 1 }, { id: 298, count: 1 }, { id: 299, count: 40 }, { id: 1468, count: 1 }, { id: 1469, count: 1 }, { id: 413, count: 1 }, { id: 554, count: 79 }, { id: 564, count: 14 }, { id: 563, count: 73 }, { id: 295, count: 1 }, { id: 333, count: 33 }, { id: 309, count: 1 }, { id: 2349, count: 6 }, { id: 1353, count: 1 }, { id: 2409, count: 1 }, { id: 2411, count: 1 }, { id: 1277, count: 1 }, { id: 4020, count: 1 }, { id: 4021, count: 1 }, { id: 4031, count: 1 }, { id: 1794, count: 3 }, { id: 592, count: 1 }, { id: 676, count: 1 }, { id: 677, count: 1 }, { id: 697, count: 2 }, { id: 669, count: 1 }, { id: 434, count: 1 }, { id: 670, count: 1 }, { id: 2313, count: 1 }, { id: 684, count: 1 }, { id: 1059, count: 3 }, { id: 4035, count: 1 }, { id: 759, count: 1 }, { id: 769, count: 1 }, { id: 1734, count: 7 }, { id: 1061, count: 3 }, { id: 440, count: 1 }, { id: 946, count: 1 }, { id: 607, count: 1 }, { id: 605, count: 1 }, { id: 608, count: 1 }, { id: 229, count: 4 }, { id: 611, count: 1 }, { id: 616, count: 1 }, { id: 1848, count: 1 }, { id: 1823, count: 2 }, { id: 1839, count: 1 }, { id: 1843, count: 1 }, { id: 806, count: 6 }, { id: 1607, count: 2 }, { id: 1542, count: 1 }, { id: 1844, count: 1 }, { id: 1845, count: 1 }, { id: 1846, count: 1 }, { id: 1793, count: 2 }, { id: 851, count: 1 }, { id: 1623, count: 1 }, { id: 602, count: 1 }, { id: 15, count: 1 }, { id: 16, count: 1 }, { id: 17, count: 1 }, { id: 1777, count: 2 }, { id: 1939, count: 1 }, { id: 1733, count: 1 }, { id: 35, count: 1 }, { id: 2888, count: 1 }, { id: 772, count: 2 }, { id: 2886, count: 1 }, { id: 2887, count: 1 }, { id: 1785, count: 1 }, { id: 56, count: 9 }, { id: 567, count: 1 }, { id: 1775, count: 1 }, { id: 1586, count: 1 }, { id: 1588, count: 1 }, { id: 1577, count: 1 }, { id: 207, count: 2 }, { id: 203, count: 2 }, { id: 556, count: 8 }, { id: 211, count: 1 }, { id: 213, count: 1 }, { id: 215, count: 1 }, { id: 2485, count: 1 }, { id: 555, count: 53 }, { id: 1585, count: 1 }, { id: 313, count: 24 }, { id: 847, count: 10 }, { id: 58, count: 1 }, { id: 2351, count: 2 }, { id: 2568, count: 1 }, { id: 557, count: 9 }, { id: 560, count: 16 }, { id: 995, count: 28162 }, { id: 40, count: 65 }, { id: 52, count: 50 }, { id: 2890, count: 1 }, { id: 1239, count: 1 }, { id: 205, count: 1 }, { id: 74, count: 1 }, { id: 75, count: 1 }, { id: 1580, count: 1 }, { id: 86, count: 1 }, { id: 87, count: 1 }, { id: 88, count: 1 }, { id: 78, count: 5 }, { id: 886, count: 1 }, { id: 888, count: 1 }, { id: 1751, count: 1 }, { id: 1590, count: 1 }, { id: 231, count: 2 }, { id: 1506, count: 1 }, { id: 1169, count: 1 }, { id: 1478, count: 1 }, { id: 1133, count: 1 }, { id: 1097, count: 1 }, { id: 1063, count: 1 }, { id: 884, count: 376 }, { id: 2376, count: 1 }, { id: 1151, count: 1 }, { id: 425, count: 1 }, { id: 423, count: 1 }, { id: 32, count: 1 }, { id: 1035, count: 1 }, { id: 1033, count: 1 }, { id: 426, count: 1 }, { id: 861, count: 1 }, { id: 1495, count: 1 }, { id: 2327, count: 4 }, { id: 430, count: 1 }, { id: 1540, count: 1 }, { id: 428, count: 1 }, { id: 1357, count: 1 }, { id: 3206, count: 1 }, { id: 1409, count: 1 }, { id: 841, count: 1 }, { id: 3097, count: 1 }, { id: 1458, count: 1 }, { id: 2146, count: 1 }, { id: 233, count: 1 }, { id: 1887, count: 1 }, { id: 1438, count: 1 }, { id: 1621, count: 4 }, { id: 1351, count: 1 }, { id: 1617, count: 1 }, { id: 28, count: 1 }, { id: 329, count: 8 }, { id: 2293, count: 1 }, { id: 1635, count: 1 }, { id: 1605, count: 1 }, { id: 4084, count: 1 }, { id: 433, count: 1 }, { id: 952, count: 1 }, { id: 275, count: 1 }, { id: 1005, count: 1 }, { id: 1755, count: 1 }, { id: 305, count: 1 }, { id: 353, count: 3 }, { id: 1592, count: 1 }, { id: 1597, count: 1 }, { id: 1139, count: 1 }, { id: 1101, count: 1 }, { id: 776, count: 1 }, { id: 177, count: 1 }, { id: 2952, count: 1 }, { id: 2323, count: 3 }, { id: 1931, count: 3 }, { id: 1925, count: 5 }, { id: 590, count: 1 }, { id: 960, count: 8 }, { id: 3414, count: 1 }, { id: 1387, count: 1 }, { id: 3436, count: 1 }, { id: 3396, count: 1 }, { id: 279, count: 1 }, { id: 3105, count: 1 }, { id: 1329, count: 1 }] } },
    // The trip from the knights: 58 Hitpoints at the start and swordfish in the bank. The meals go down on the walk to the shop.
    { key: 'extra:atoll-scimitar-hurt', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/tutab-runes.ts LAWS=0 SCIMITAR=1'], timeoutMs: 600_000,
      pass: s => ok(s) && /TUTAB_LAWS .*"scimitar":1/.test(s) && Number(s.match(/hpMin=(\d+)/)?.[1] ?? 0) >= 50,
      output: /TUTAB_LAWS .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2655, z: 3283, level: 0 }, varps: { 111: 9, 150: 160, ...PRESETS.quest_mm_s130!.varps, 365: 10 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Magic: 90 }, current: { Hitpoints: 58 },
        bank: [{ id: 995, count: 126_000 }, { id: 4021, count: 1 }, { id: 4031, count: 1 }, { id: 563, count: 20 }, { id: 556, count: 97 }, { id: 554, count: 21 }, { id: 373, count: 10 }] } },
    // The look at both shelves for the plan of the next account: it buys nothing. The start is a finished account in the Heroes' Guild
    // mine with no law rune, so it walks there and goes home by boat and glider.
    { key: 'extra:atoll-look', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/tutab-runes.ts LOOK=1'], timeoutMs: 600_000,
      pass: s => ok(s) && /SHOP_SEEN .*4587[\s\S]*TUTAB_SHELF \{"id":4587,"shelf":4,"price":100000,"want":0[\s\S]*"spent":0[\s\S]*TUTAB_LAWS .*"scimitar":0/.test(s),
      output: /TUTAB_LAWS .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2939, z: 9886, level: 0 }, varps: { ...completeQuestVarps([]), 111: 9, 150: 160, ...PRESETS.quest_mm_s130!.varps, 365: 10 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 99, Ranged: 99, Magic: 99, Agility: 99, Mining: 99, Thieving: 99 },
        equipment: [{ id: 1215, count: 1, slot: 3 }, { id: 1540, count: 1, slot: 5 }, { id: 3105, count: 1, slot: 10 }],
        inventory: [{ id: 995, count: 770 }, { id: 554, count: 8 }, { id: 557, count: 24 }, { id: 555, count: 17 }, { id: 772, count: 1 }, ...Array.from({ length: 6 }, () => ({ id: 385, count: 1 }))],
        bank: [{ id: 995, count: 85_601 }, { id: 4021, count: 1 }, { id: 4031, count: 1 }, { id: 556, count: 1_374 }, { id: 385, count: 6 }, { id: 373, count: 7 }] } },
    // GLASS_RUNES_STEP (plan-stages.ts) from the Seers bank after the bowstrings: 34 laws and the coins of its farm.
    { key: 'extra:guild-runes-glass', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/guild-runes.ts LAWS=62 RUNES_HELD=556:68'], timeoutMs: 600_000,
      pass: s => ok(s) && /GUILD_RUNES .*"casts":0,"natures":0,"bought":\[\{"id":563,"short":28,"got":28\}\]/m.test(s),
      output: /GUILD_RUNES .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2725, z: 3491, level: 0 }, skills: { Hitpoints: 99, Magic: 66 },
        bank: [{ id: 995, count: 2500 }, { id: 563, count: 34 }, { id: 556, count: 106 }] } },
    // The store visit of herb-druids with the spare gear of live HaggisAgain: and a rune axe: five items pay 36,195 coins, so
    // rune-pickaxe needs few or no knights. Only the bows would pay without it.
    { key: 'extra:guild-runes-gear', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/guild-runes.ts ALCH=1 LAWS=142 RUNES_HELD=554:78,555:78,556:234'], timeoutMs: 600_000,
      pass: s => ok(s) && /GUILD_RUNES .*"casts":25,"natures":25,/m.test(s) && Number(/GUILD_RUNES .*"coins":(\d+)/.exec(s)?.[1]) > 25_000,
      output: /GUILD_RUNES .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2612, z: 3093, level: 0 }, skills: { Hitpoints: 99, Magic: 99, Ranged: 99, Fletching: 99, Smithing: 99 },
        varps: { ...questPointVarps(147), 161: 10, 328: 15, 139: 75 },
        bank: [{ id: 995, count: 10_000 }, { id: 563, count: 11 }, { id: 556, count: 99 }, { id: 847, count: 21 }, { id: 1387, count: 1 },
          { id: 1409, count: 1 }, { id: 1359, count: 1 }, { id: 2568, count: 1 }, { id: 861, count: 1 }, { id: 413, count: 1 }] } },
    // A bank with the exact nail reserve. The cast that funds the laws must be replaced in the same shop visit.
    { key: 'extra:guild-runes-nails', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/guild-runes.ts ALCH=1 LAWS=68 RUNES_HELD=561:19 KEEP_COINS=900'], timeoutMs: 600_000,
      pass: s => ok(s) && /GUILD_RUNES .*"casts":1,.*"id":563,"short":68,"got":68.*"id":561,"short":1,"got":1/.test(s),
      output: /GUILD_RUNES .*"ticks":(\d+)/,
      presetConfig: { position: { x: 2612, z: 3093, level: 0 }, skills: { Hitpoints: 99, Magic: 99 },
        varps: { ...questPointVarps(147), 161: 10, 328: 15, 139: 75 },
        bank: [{ id: 995, count: 1000 }, { id: 561, count: 19 }, { id: 1387, count: 1 }, { id: 1409, count: 1 }] } },
    // fight-arena (a 5-coin buy) from a fresh session with no status row, so the row has no account view. With 100 coins
    // in the pack the row needs no bank read. With none, the row reads the bank and the knight farm pays the cost (route
    // chain 50040810155 seed 9: heroes-quest failed this shape with no farm). The row's strict sources need the 3
    // prayer potions and Prayer 43 (Protect from Melee; a potion must restore points).
    ...([['extra:row-coins-in-pack', 100], ['extra:row-short-coins-farm', 0]] as const).map(([key, coins]) => ({
      key, script: 'scripts/ironman-live-run/run-module.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'fight-arena'], timeoutMs: 900_000,
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^PLAN_ROW_FARM /m.test(s) === !coins,
      presetConfig: { position: { x: 2618, z: 3332, level: 0 }, varps: questPointVarps(4),
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Thieving: 99, Prayer: 43 },
        inventory: coins ? [{ id: 995, count: coins }] : [], bank: [{ id: 2434, count: 3 }, { id: 333, count: 20 }] } })),
    // HaggisIron's row-31 Lundail buy right after its knight farm: the farm's coins are in the pack, the bank holds the
    // rest (route chain 50026144190 seed 7: 12,805 in the pack, 4,484 banked, and the trip bought 0 of 126 laws).
    // The buyer leaves the knights with 39 HP. Eat five salmon to clear 79 and keep the four travel meals.
    { key: 'extra:lundail-laws-pack-coins', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/lundail-laws.ts 126 RUNES_HELD=554:9,555:7,556:209,557:3'], timeoutMs: 600_000,
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":126,"bought":126,"laws":(12[6-9]|1[3-9]\d|2\d\d),/.test(s),
      presetConfig: { position: { x: 2618, z: 3332, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 66, Thieving: 99 },
        current: { Hitpoints: 39 }, inventory: [{ id: 995, count: 12805 }],
        bank: [{ id: 995, count: 4484 }, { id: 1329, count: 1 }, { id: 329, count: 9 }, { id: 333, count: 20 }, { id: 554, count: 7 }, { id: 555, count: 3 }, { id: 556, count: 20 }] } },
    // A look at the shelf before a run starts: nothing is bought, and the coins stay.
    { key: 'extra:lundail-look', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge', engineEnv: { SIM_LIVE_SHELVES: 'magearena_runeshop:561=5,magearena_runeshop:563=7' },
      scriptArgs: ['scripts/route/lundail-laws.ts 0 LOOK=1'], timeoutMs: 600_000,
      pass: s => ok(s) && /\bLUNDAIL_LOOK \{.*"561":5,.*"563":7\b/m.test(s) && !/SHOP_BUY/.test(s),
      output: /RESULT ok lundail-laws .* ticks=(\d+)/,
      presetConfig: { position: { x: 2618, z: 3332, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43 },
        inventory: [], bank: [{ id: 995, count: 5000 }, { id: 1329, count: 1 }, { id: 333, count: 20 }] } },
    // The same buy with Plague City done: Ardougne Teleport leaves the cellar in place of the webs and the lever.
    { key: 'extra:lundail-laws-cellar-teleport', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/lundail-laws.ts 126 RUNES_HELD=554:9,555:7,556:209,557:3'], timeoutMs: 600_000,
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":126,"bought":126,"laws":(12[6-9]|1[3-9]\d),/.test(s) && /\bLUNDAIL_CELLAR_TELEPORT \{"landed":true\}/.test(s),
      output: /RESULT ok lundail-laws .* ticks=(\d+)/,
      presetConfig: { position: { x: 2618, z: 3332, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 66, Thieving: 99 },
        varps: { ...completeQuestVarps([]), 165: 30 },
        inventory: [{ id: 995, count: 12805 }],
        bank: [{ id: 995, count: 14_484 }, { id: 1329, count: 1 }, { id: 333, count: 20 }, { id: 554, count: 7 }, { id: 555, count: 3 }, { id: 556, count: 20 }] } },
    // The same buy with the laps that the alch row runs when the Fremennik Trials come after Legends' Quest (plan-stages.ts
    // 'trials-late'): Agility 82 with the Agility quests from Underground Pass on still open leaves 5 laps.
    { key: 'extra:lundail-wild-laps', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/lundail-laws.ts 126 RUNES_HELD=554:9,555:7,556:209,557:3 LAPS_TO_AGILITY=99 "LATE_QUESTS=The Fremennik Trials"'], timeoutMs: 600_000,
      pass: s => {
        if (!ok(s) || !/\bLUNDAIL_LAWS \{"want":126,"bought":126,/.test(s)) return false;
        const laps = Number(s.match(/\bLUNDAIL_LAPS \{"laps":(\d+),[^\n]*"left":0,"at":\[\d+,\d+\]\}/)?.[1]);
        // A rope fall sends the player through the pit. That circuit ends at the rocks without the
        // 498.9 x 25 bonus. Require five bonuses even if a recovery circuit was needed.
        const steps = [...s.matchAll(/AGILITY_PROGRESS level=\d+ xp=(\d+) tick=\d+ step=(\w+)/g)];
        const gains = steps.flatMap((m, i) => m[2] === 'rocks' ? [Number(m[1]) - Number(steps[i - 1]?.[1])] : []);
        return gains.length === laps && gains.every(xp => [0, 12472, 12473].includes(xp))
          && gains.filter(xp => xp > 0).length === 5
          && (laps === 5 || (laps === 6 && /AGILITY_ACTION .*"at":"\d+,1\d{4},0"/.test(s)));
      },
      output: /RESULT ok lundail-laws .* ticks=(\d+)/,
      presetConfig: { position: { x: 2618, z: 3332, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 66, Thieving: 99, Agility: 82 },
        inventory: [{ id: 995, count: 12805 }],
        bank: [{ id: 995, count: 4484 }, { id: 1329, count: 1 }, { id: 333, count: 20 }, { id: 554, count: 7 }, { id: 555, count: 3 }, { id: 556, count: 20 }] } },
    // Live WeeHaggis after a death on the course: the laws and runes are banked and 5 laps are due. The trip goes for the laps.
    { key: 'extra:lundail-laps-only', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/lundail-laws.ts 107 RUNES_HELD=554:70,555:16,556:100,557:15 LAPS_TO_AGILITY=99 "LATE_QUESTS=The Fremennik Trials"'], timeoutMs: 600_000,
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":107,"bought":0,"laws":1\d\d,/.test(s) && /\bLUNDAIL_LAPS \{"laps":[56],[^\n]*"left":0,/.test(s),
      output: /RESULT ok lundail-laws .* ticks=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3245, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 43, Magic: 91, Thieving: 99, Agility: 82 },
        bank: [{ id: 995, count: 4484 }, { id: 1329, count: 1 }, { id: 333, count: 20 }, { id: 554, count: 170 }, { id: 555, count: 116 }, { id: 556, count: 300 }, { id: 557, count: 115 }, { id: 558, count: 200 }, { id: 560, count: 60 }, { id: 561, count: 60 }, { id: 562, count: 200 }, { id: 563, count: 120 }, { id: 564, count: 60 }] } },
    // Live HaggisLuck stopped at the gap between the webs of the hut, because a hunter came at each login. LAPS_OFF=1 takes it back
    // to Ardougne with no lap and no second trip.
    { key: 'extra:lundail-laps-off', solo: true, script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/lundail-laws.ts 143 NATURES_TO_LEVEL=99 MAGIC_PENDING_XP=quests RUNES_HELD=554:70,555:16,556:100,557:15,560:24,564:14 RUNES_IF_FUNDED=555:100,556:200 LAPS_TO_AGILITY=99 LAPS_OFF=1 NATURE_WAIT=108000 LAWS_MIN=119'], timeoutMs: 600_000,
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":143,"bought":0,"laws":143,/.test(s) && !/\bLUNDAIL_LAPS |lever in\b/.test(s),
      output: /RESULT ok lundail-laws .* ticks=(\d+)/,
      presetConfig: { position: { x: 3094, z: 3957, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 81, Magic: 91, Thieving: 99, Agility: 76 },
        equipment: [{ id: 1329, count: 1, slot: 3 }], inventory: Array.from({ length: 20 }, () => ({ id: 329, count: 1 })),
        bank: [{ id: 995, count: 34_271 }, { id: 1387, count: 1 }, { id: 554, count: 70 }, { id: 555, count: 100 }, { id: 556, count: 200 }, { id: 557, count: 15 }, { id: 560, count: 24 }, { id: 561, count: 13 }, { id: 563, count: 143 }, { id: 564, count: 14 }] } },
    // Live HaggisBTW before the Morytania chain (plan-stages.ts MORYTANIA_LAW_STEP): 5 laws, 16,038 coins, from Draynor.
    { key: 'extra:lundail-laws-morytania', script: 'scripts/chain.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/lundail-laws.ts 32 RUNES_HELD=554:9,555:7,556:107,557:3'], timeoutMs: 600_000,
      pass: s => ok(s) && /\bLUNDAIL_LAWS \{"want":32,"bought":27,"laws":3[2-4],/.test(s),
      presetConfig: { position: { x: 3092, z: 3245, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Prayer: 80, Magic: 96, Thieving: 99, Agility: 99 },
        varps: { ...completeQuestVarps(['priestperil']), 165: 30 },
        bank: [{ id: 995, count: 16_038 }, { id: 1329, count: 1 }, { id: 385, count: 20 }, { id: 563, count: 5 }, { id: 554, count: 80 }, { id: 555, count: 32 }, { id: 556, count: 31 }, { id: 557, count: 75 }] } },
    { key: 'extra:fletch-iron-arrows', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['fletching', 'arrows', '600', 'iron'], pass: s => ok(s) && /mode=iron .*made=90 banked=90 /.test(s),
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Fletching: 15 }, bank: [{ id: 53, count: 290 }, { id: 40, count: 90 }] } },
    { key: 'extra:fletch-rune-arrows', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['fletching', 'arrows', '600', 'native-arrows', 'rune'], pass: s => ok(s) && /"made":30,"banked":30,/.test(s),
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, skills: { Fletching: 75 }, bank: [{ id: 53, count: 230 }, { id: 44, count: 35 }] } },
    { key: 'extra:shark-supply', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['fishing', 'shark', '3', '3000'], pass: s => ok(s) && /newBankedSharks=3 /.test(s),
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, skills: { Fishing: 99, Cooking: 99, Hitpoints: 99 }, inventory: [{ id: 311, count: 1 }], bank: [{ id: 995, count: 1000 }, { id: 379, count: 2 }] } },
    { key: 'extra:smith-rune-kiteshield', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'anvil', '600', 'PRODUCT_ID=1201', 'MAX_MAKE=1', 'BAR_RESERVE=0'], pass: s => ok(s) && /"made":1,"banked":1/.test(s),
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, skills: { Smithing: 99 }, inventory: [{ id: 2347, count: 1 }], bank: [{ id: 2363, count: 3 }] } },
    { key: 'extra:smelt-steel', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['smithing', 'smelt', '900', 'steel', 'MAX_MAKE=28', 'ORE_RESERVE=0'], pass: s => ok(s) && /"made":28,"banked":28/.test(s),
      presetConfig: { position: { x: 3269, z: 3167, level: 0 }, skills: { Smithing: 30 }, bank: [{ id: 440, count: 28 }, { id: 453, count: 56 }] } },
    { key: 'extra:bank-job-cut-dragonstone', script: 'scripts/aio-skiller.ts', preset: 'bank_gems', scriptArgs: ['bank-job', CUT_JOB_PATH], pass: s => ok(s) && s.includes('cut-dragonstone') },
    { key: 'extra:death-recovery', script: 'scripts/measure/death-probe.ts', preset: 'fresh_lumbridge', scriptArgs: [],
      presetConfig: { position: { x: 3233, z: 3219, level: 0 }, skills: { Hitpoints: 2 },
        equipment: [{ id: 1155, count: 1, slot: 0 }, { id: 1171, count: 1, slot: 5 }, { id: 1061, count: 1, slot: 10 }],
        inventory: [{ id: 1127, count: 1 }, { id: 436, count: 1 }, { id: 438, count: 1 }, { id: 440, count: 1 }] },
      pass: s => /^DEATH_RECOVERY ok .* worn=3/m.test(s) && /^DEATH at=\S+ wild=0 hp=\S+ by=Man#\d+ /m.test(s) },
    { key: 'extra:stop-limit', script: 'scripts/measure/death-probe.ts', preset: 'fresh_lumbridge', scriptArgs: ['stuck'],
      presetConfig: { position: { x: 3233, z: 3219, level: 0 }, skills: { Hitpoints: 2 } },
      pass: s => ok(s) && /^STOP_OVERDUE logout=logged-out /m.test(s) && /^RESULT ok death-probe stuck reason=stop overdue: 1000 ticks, /m.test(s) },
    { key: 'extra:flee-guard', script: 'scripts/measure/flee-probe.ts', preset: 'fresh_lumbridge', scriptArgs: [],
      presetConfig: { position: { x: 3210, z: 3460, level: 0 } },
      pass: s => ok(s) && /^FLEE_GUARD safe flee_guard id=9 /m.test(s) },
    { key: 'extra:loot-pickup', script: 'scripts/measure/loot-probe.ts', preset: 'fresh_lumbridge', scriptArgs: ['{bot:b}'], engineEnv: { NODE_OBJ_REVEAL_TICKS: '1' },
      presetConfig: { position: { x: 3093, z: 3243, level: 0 } },
      companions: [{ suffix: 'b', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3096, z: 3243, level: 0 }, inventory: [{ id: 1127, count: 1 }] } }],
      pass: s => ok(s) && /^EVENT loot pickup /m.test(s) && /^EVENT loot banked /m.test(s) },
    { key: 'extra:fletch-headless-25', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['fletching', 'arrows', '3000', 'headless', 'MAX_MAKE=210', 'SHAFT_RESERVE=100', 'FEATHER_RESERVE=100', 'BANK_PACK=1'],
      pass: s => ok(s) && / made=210 /.test(s) && / xpGain=5250 /.test(s), presetConfig: { position: { x: 2615, z: 3332, level: 0 }, skills: { Fletching: 1 }, inventory: [{ id: 590, count: 1 }], bank: [{ id: 52, count: 310 }, { id: 314, count: 310 }] } },
    { key: 'extra:fletch-headless-from-knights', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['fletching', 'arrows', '1500', 'headless', 'MAX_MAKE=30', 'SHAFT_RESERVE=100', 'FEATHER_RESERVE=100', 'BANK_PACK=1'],
      pass: s => ok(s) && / made=30 /.test(s), presetConfig: { position: { x: 2672, z: 3320, level: 0 }, skills: { Fletching: 1 }, bank: [{ id: 52, count: 130 }, { id: 314, count: 130 }] } },
    { key: 'extra:flax-from-ardougne-upstairs', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['foraging', 'flax', '900', '28'],
      pass: s => ok(s) && / banked=[1-9]\d* /.test(s), output: /banked=(\d+)/, presetConfig: { position: { x: 2575, z: 3269, level: 1 }, skills: { Hitpoints: 32 } } },
    { key: 'extra:thieve-from-ardougne-upstairs', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['thieving', 'bootstrap55', 'TARGET=5', 'CAP=900'],
      pass: s => ok(s) && / died=false/.test(s) && /^MILESTONE approach /m.test(s), presetConfig: { position: { x: 2575, z: 3269, level: 1 }, skills: { Thieving: 1, Hitpoints: 32 } } },
    { key: 'extra:feathers-from-ardougne-upstairs', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['foraging', 'feathers', 'PEN=3017,3288', 'TARGET=5', 'TICKS=900'],
      pass: s => ok(s) && /^MILESTONE pen /m.test(s), output: /gained=(\d+)/,
      presetConfig: { position: { x: 2575, z: 3269, level: 1 }, skills: { Attack: 30, Strength: 30, Hitpoints: 20 }, bank: [{ id: 995, count: 200 }] } },
    skiller('magic', 'alch-train', 'fresh_lumbridge', ['56', '1500'], { presetConfig: { position: { x: 2615, z: 3332, level: 0 }, skills: { Magic: 54, Hitpoints: 40 }, bank: [{ id: 561, count: 60 }, { id: 314, count: 60 }, { id: 1387, count: 1 }] } }),
    skiller('magic', 'splash-coop', 'fresh_lumbridge', ['8', '600'], { presetConfig: { inventory: [{ id: 556, count: 25 }, { id: 558, count: 15 }, { id: 555, count: 6 }, { id: 557, count: 4 }, { id: 559, count: 2 }] } }),
    skiller('magic', 'splash', 'fresh_lumbridge', ['21', '1500'], { presetConfig: { position: { x: 2615, z: 3332, level: 0 }, skills: { Magic: 19, Hitpoints: 40 }, bank: [{ id: 559, count: 40 }, { id: 557, count: 120 }, { id: 555, count: 120 }, { id: 558, count: 2 }, { id: 556, count: 2 }] } }),
    skiller('magic', 'own-curse', 'fresh_lumbridge', ['66', '15000'], {
      timeoutMs: 900_000,
      presetConfig: {
        position: { x: 3253, z: 3420, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Magic: 31, Runecraft: 1, Mining: 41, Attack: 40, Hitpoints: 60, Defence: 40 },
        equipment: [{ id: 1385, count: 1, slot: 3 }],
        bank: [{ id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1444, count: 1 }, { id: 1446, count: 1 }, { id: 995, count: 200 }],
      },
      pass: s => ok(s) && /level=66 /.test(s),
    }),
    skiller('magic', 'own-curse', 'fresh_lumbridge', ['99', '40000'], {
      key: 'extra:magic-curse-99-own-splash',
      timeoutMs: 900_000,
      presetConfig: {
        position: { x: 2613, z: 3092, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Magic: 66, Runecraft: 35, Mining: 41, Smithing: 35, Crafting: 66, Ranged: 50, Attack: 40, Hitpoints: 60, Defence: 40 },
        equipment: [{ id: 1385, count: 1, slot: 3 }],
        bank: [
          { id: 1275, count: 1 }, { id: 1438, count: 1 }, { id: 1444, count: 1 }, { id: 1446, count: 1 },
          { id: 2351, count: 13 }, { id: 2347, count: 1 }, { id: 1751, count: 1 }, { id: 1733, count: 1 }, { id: 1734, count: 1 }, { id: 995, count: 200 },
        ],
      },
      pass: s => ok(s) && /level=99 /.test(s),
    }),
    // The planner row magic-curse-shop-99 (scripts/ironman-live-run/plan-stages.ts; plan-stages.test.ts holds the steps
    // equal): Magic Guild body and water runes, then own-curse to Magic 99 with no runecrafting, from the state the plan
    // reaches it in (Magic 66, the staff of earth worn, 13 iron bars and a blue dragonhide banked).
    {
      key: 'extra:magic-curse-shop-99',
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [
        'scripts/aio-market.ts ITEMS=^Body.rune$ STOCK_TARGET=1239 STOP_AT_TARGET=1 MAX_ITEMS=1239 MAX_SPEND=19000 FLOAT=19000 COIN_RESERVE=0 BANK_AT=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild_elemental 3000',
        'scripts/aio-market.ts ITEMS=^Water.rune$ STOCK_TARGET=2478 STOP_AT_TARGET=1 MAX_ITEMS=2478 MAX_SPEND=56000 FLOAT=56000 COIN_RESERVE=0 BANK_AT=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild_elemental 3000',
        'scripts/aio-skiller.ts magic own-curse 99 60000',
      ],
      timeoutMs: 900_000,
      presetConfig: {
        position: { x: 2613, z: 3092, level: 0 },
        skills: { Magic: 66, Runecraft: 1, Mining: 41, Smithing: 35, Crafting: 66, Ranged: 50, Attack: 40, Hitpoints: 60, Defence: 40 },
        equipment: [{ id: 1385, count: 1, slot: 3 }],
        bank: [{ id: 2351, count: 13 }, { id: 2347, count: 1 }, { id: 1751, count: 1 }, { id: 1733, count: 1 }, { id: 1734, count: 1 }, { id: 995, count: 80000 }],
      },
      pass: s => /ok=3 failed=0/.test(s) && /level=99 /.test(s) && !/OWN_CURSE_PLAN .*"mineNeeded":[1-9]/.test(s),
    },
    // The cast step of the candidate row magic-firebolt-shop-99 (plan-stages.ts FIREBOLT_CAST_STEP; plan-stages.test.ts
    // holds the step equal) from the Yanille bank, where the row's Magic Guild buys end: staff of fire and runes banked,
    // so the step banks, wields the staff, walks into the Ardougne cow field and casts. Magic 98 keeps the case short:
    // 66,883 XP is about 88 casts at 767.8 XP; 120 chaos and 360 air pay for 120.
    {
      key: 'extra:magic-firebolt-shop-99-cast',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/aio-skiller.ts magic npc fire_bolt 81 3000 20000 NPC_SITE=ardougne-cows UNTIL_LEVEL=99 TARGET_WAIT=120 MEMBERS=1'],
      timeoutMs: 900_000,
      presetConfig: {
        position: { x: 2612, z: 3093, level: 0 },
        skills: { Magic: 98, Hitpoints: 60, Attack: 40, Defence: 40, Ranged: 50 },
        bank: [{ id: 1387, count: 1 }, { id: 562, count: 120 }, { id: 556, count: 360 }, { id: 995, count: 100 }],
      },
      output: /mode=magic-npc-banked .* ticks=(\d+)/,
      pass: s => /ok=1 failed=0/.test(s) && /mode=magic-npc-banked level=99 /.test(s),
    },
    // The IronHaggis stage 66 round 1 state: runes made, iron splash armour owned, one blue hide and a needle but no
    // thread, at Draynor bank. The splash armour prep runs before the walk to the Ardougne fence.
    skiller('magic', 'own-curse', 'fresh_lumbridge', ['99', '6000'], {
      key: 'extra:magic-curse-99-own-prep-draynor',
      timeoutMs: 600_000,
      presetConfig: {
        position: { x: 3092, z: 3243, level: 0 },
        varps: { 63: 6, 101: 1, 281: 1000 },
        skills: { Magic: 98, Runecraft: 60, Mining: 99, Smithing: 99, Crafting: 99, Attack: 40, Hitpoints: 99, Defence: 40 },
        equipment: [{ id: 1385, count: 1, slot: 3 }],
        bank: [
          { id: 1275, count: 1 }, { id: 1444, count: 1 }, { id: 1446, count: 1 },
          { id: 1153, count: 1 }, { id: 1191, count: 1 }, { id: 1067, count: 1 }, { id: 1115, count: 1 },
          { id: 1751, count: 1 }, { id: 1733, count: 1 }, { id: 995, count: 18080 },
          { id: 555, count: 2000 }, { id: 559, count: 1000 },
        ],
      },
      pass: s => ok(s) && /level=99 /.test(s),
    }),
    {
      key: 'extra:magic-camelot-own-laws',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/aio-skiller.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['artisan', 'magic', 'teleport', 'camelot', '140', '900', 'MEMBERS=1'],
      timeoutMs: 600_000,
      presetConfig: {
        position: { x: 2615, z: 3332, level: 0 },
        skills: { Magic: 45, Hitpoints: 40 },
        equipment: [{ id: 1381, count: 1, slot: 3 }],
        bank: [{ id: 563, count: 140 }],
      },
      pass: s => ok(s) && /"casts":140\b/.test(s) && loggedOutOnce(s),
    },
    // Curse over the fence from Magic 61 on a full shop rune kit (no staff); extra:magic-curse-staff-earth is the strict own-rune case.
    { ...skiller('magic', 'splash', 'fresh_lumbridge', ['66', '3000'], { presetConfig: { position: { x: 2615, z: 3332, level: 0 }, skills: { Magic: 61, Hitpoints: 99 }, bank: [{ id: 559, count: 70 }, { id: 557, count: 210 }, { id: 555, count: 140 }] } }),
      key: 'extra:magic-curse-61-66', timeoutMs: 900_000 },
    // The same Curse in a worn iron set (full helm, platebody, platelegs, kiteshield: magic attack -65), so every cast
    // splashes: a splash gives the XP and never closes the cow to the spell for 100 ticks. The smithing loop makes the
    // iron platebodies. `-staff` also wears the staff of earth the strict rows use for the earth runes. The bronze set
    // (Smithing 18 for the platebody, not 33) wears the staff too. The staff's +10 lets some casts hit; `-staff-vambs` adds
    // blue d'hide vambraces (-10, Ranged 50), so the total stays at -65.
    ...([['iron', '', [1153, 1115, 1191, 1067], false, false], ['iron', '-staff', [1153, 1115, 1191, 1067], true, false], ['bronze', '-staff', [1155, 1117, 1189, 1075], true, false],
      ['iron', '-staff-vambs', [1153, 1115, 1191, 1067], true, true]] as const).map(([metal, tag, [helm, body, shield, legs], staff, vambs]) => ({
      ...skiller('magic', 'splash', 'fresh_lumbridge', ['66', '3000'], { presetConfig: { position: { x: 2615, z: 3332, level: 0 }, skills: { Magic: 61, Hitpoints: 99, Defence: 10, Ranged: 50 },
        equipment: [...(staff ? [{ id: 1385, count: 1, slot: 3 }] : []), ...(vambs ? [{ id: 2487, count: 1, slot: 9 }] : []), { id: helm, count: 1, slot: 0 }, { id: body, count: 1, slot: 4 }, { id: shield, count: 1, slot: 5 }, { id: legs, count: 1, slot: 7 }],
        bank: [{ id: 559, count: 70 }, { id: 557, count: 210 }, { id: 555, count: 140 }] } }),
      key: `extra:magic-curse-splash-${metal}${tag}`, timeoutMs: 900_000 })),
    // Curse at caged targets from the pack, with the staff of earth, as the Magic order of an Iron Man account casts it: 10
    // hitpoints and no bank. `-set` wears the bronze set of the shops, which makes about half of the casts splash.
    ...[false, true].map(set => ({
      ...skiller('magic', 'splash', 'fresh_lumbridge', ['99', '1000', 'SPLASH_SITE=zoo'], { presetConfig: { position: { x: 2610, z: 3271, level: 0 }, skills: { Magic: 85, Hitpoints: 10, Thieving: 99 },
        equipment: [{ id: 1385, count: 1, slot: 3 }, ...(set ? [{ id: 1155, count: 1, slot: 0 }, { id: 1117, count: 1, slot: 4 }, { id: 1189, count: 1, slot: 5 }, { id: 1075, count: 1, slot: 7 }] : [])],
        inventory: [{ id: 559, count: 220 }, { id: 555, count: 600 }] } }),
      key: `extra:magic-curse-zoo${set ? '-set' : ''}`, timeoutMs: 900_000 })),
    // The same door by combat bolts on the Ardougne cows (8 HP, respawn 90, never aggressive) inside the field: a bolt
    // gives its base XP and 2 XP a damage point at xpRate 25. Earth Bolt from Magic 31, Fire Bolt from 35. From the fence
    // tile the walker marks the cows unreachable and the worker finds no target.
    ...([['earth', 'earth_bolt', 31, 1385, 140], ['fire', 'fire_bolt', 35, 1387, 210]] as const).map(([tag, spell, magic, staff, air]) => ({
      ...skiller('magic', 'npc', 'fresh_lumbridge', [spell, '81', '60', '1500', 'HP_FLOOR=50', 'TARGET_WAIT=120'], { presetConfig: { position: { x: 2663, z: 3347, level: 0 }, skills: { Magic: magic, Hitpoints: 99 },
        equipment: [{ id: staff, count: 1, slot: 3 }], inventory: [{ id: 562, count: 70 }, { id: 556, count: air }] } }),
      key: `extra:magic-bolt-cows-${tag}`, timeoutMs: 900_000 })),
    // Splash-superheat: a splashed Curse sets %action_delay and no p_delay (player_magic.rs2:188), Superheat only
    // p_delay(1) (superheat.rs2:67), so one Superheat fits in each 5-tick Curse cycle. The iron set, staff of earth and
    // vambraces of magic-curse-99 make every Curse splash. The magic-npc worker skips a cow over the fence (reachable
    // false), so both cases stand in the field. `-alone` is the matched control: the same pack and gear, no Superheat.
    // Magic and Smithing 85 keep level-up dialogs to one or two: each dialog blocks the next Curse until it is closed.
    ...([['superheat', ['COMBO_ALCH=superheat:iron']], ['alone', []]] as const).map(([tag, combo]) => ({
      ...skiller('magic', 'npc', 'fresh_lumbridge', ['curse', '81', '23', '600', 'HP_FLOOR=50', 'TARGET_WAIT=60', ...combo], { presetConfig: { position: { x: 2663, z: 3347, level: 0 }, skills: { Magic: 85, Smithing: 85, Hitpoints: 99, Defence: 10, Ranged: 50 },
        equipment: [{ id: 1385, count: 1, slot: 3 }, { id: 2487, count: 1, slot: 9 }, { id: 1153, count: 1, slot: 0 }, { id: 1115, count: 1, slot: 4 }, { id: 1191, count: 1, slot: 5 }, { id: 1067, count: 1, slot: 7 }],
        inventory: [{ id: 559, count: 23 }, { id: 555, count: 46 }, { id: 561, count: 23 }, { id: 554, count: 92 }, ...Array.from({ length: 23 }, () => ({ id: 440, count: 1 }))] } }),
      key: `extra:magic-curse-${tag}-cows`, output: /"ticks":(\d+)/, timeoutMs: 600_000,
      pass: (s: string) => ok(s) && /"casts":23,/.test(s) && (tag === 'alone' || /"combos":23,/.test(s)) })),
    { key: 'extra:thieve-50-pure-hally', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge', scriptArgs: ['thieving', 'bootstrap55', 'TARGET=50', 'CAP=2500', 'CLEAN_FOOD=1'], pass: s => ok(s) && / died=false/.test(s), timeoutMs: 900_000,
      presetConfig: { position: { x: 2654, z: 3304, level: 0 }, skills: { ...levelsBeforeRoute('pure-hally'), Thieving: 1 } } },
    { key: 'extra:agility-68-pure-hally', script: 'scripts/aio-skiller.ts', preset: 'agility_gnome_1', scriptArgs: ['agility', 'order', 'gnome', '68', 'AGI_POTION=0', 'AGI_MAX_TICKS=6000', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=400'], pass: ok, timeoutMs: 900_000,
      presetConfig: { ...agilityFixturePreset(PRESETS.agility_gnome_1!), skills: { ...levelsBeforeRoute('pure-hally'), Agility: 60 } } },
    { key: 'extra:agility-barbarian-order', script: 'scripts/aio-skiller.ts', preset: 'agility_barbarian_35',
      scriptArgs: ['agility', 'order', 'barbarian', '45', '--save={save}', 'AGI_POTION=0', 'AGI_MAX_LAPS=15', 'AGI_MAX_TICKS=1200', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=400'],
      pass: ok, timeoutMs: 600_000,
      presetConfig: { ...agilityFixturePreset(PRESETS.agility_barbarian_35!), varps: { ...agilityFixturePreset(PRESETS.agility_barbarian_35!).varps, 77: 2 } } },
    { key: 'extra:agility-wilderness-order', script: 'scripts/aio-skiller.ts', preset: 'agility_wilderness_76',
      scriptArgs: ['agility', 'order', 'wilderness', '82', 'AGI_POTION=0', 'AGI_MAX_LAPS=15', 'AGI_MAX_TICKS=1200', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=400'],
      pass: ok, timeoutMs: 600_000,
      presetConfig: agilityFixturePreset(PRESETS.agility_wilderness_76!) },
    ...buildSameJobCases(),
    ...(['east', 'west'] as const).flatMap(way => (['', '-ground'] as const).map(mode => {
      const [at, to] = way === 'east' ? [{ x: 3222, z: 3218 }, ['3269', '3167', '0']] : [{ x: 3269, z: 3167 }, ['3222', '3218', '0']];
      return {
        key: `extra:walk-toll-gate-${way}${mode}`, script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', ...to, ...(mode ? ['--ground'] : [])], timeoutMs: 300_000,
        pass: (s: string) => ok(s) && Number(s.match(/walk-to \{.*\} at=\S+ ticks=(\d+)/)?.[1] ?? Infinity) < 160 && !/WALK_FARE_FAIL|WALK_DETOUR/.test(s),
        presetConfig: { position: { ...at, level: 0 }, inventory: [{ id: 995, count: 100 }] },
      };
    })),
    ...([['west', { x: 3269, z: 3167 }, ['3222', '3218', '0'], 190], ['east', { x: 3092, z: 3243 }, ['3269', '3167', '0'], 320]] as const).flatMap(([way, at, to, cap]) =>
      (['', '-ground'] as const).map(mode => ({
        key: `extra:walk-toll-float-${way}${mode}`, script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', ...to, ...(mode ? ['--ground'] : [])], timeoutMs: 300_000,
        pass: (s: string) => ok(s) && /WALK_FARE_FLOAT \{[^\n]*"ok":true/.test(s) && Number(s.match(/walk-to \{.*\} at=\S+ ticks=(\d+)/)?.[1] ?? Infinity) < cap && !/WALK_FARE_FAIL|WALK_DETOUR/.test(s),
        presetConfig: { position: { ...at, level: 0 }, bank: [{ id: 995, count: 5000 }] },
      }))),
    { key: 'extra:walk-varrock-ardougne', script: 'scripts/aio-logistics.ts', preset: 'fresh_lumbridge', scriptArgs: ['walk-to', '2619', '3332', '0'], pass: ok, timeoutMs: 600_000,
      presetConfig: { position: { x: 3185, z: 3436, level: 0 }, inventory: [{ id: 995, count: 60 }] } },
    { key: 'extra:specialist-attack', script: 'scripts/measure/specialist-bench.ts', preset: 'fresh_lumbridge',
      presetConfig: { position: { x: 3094, z: 3106, level: 0 } },
      companions: [{ suffix: 's', preset: 'fresh_lumbridge', presetConfig: { position: { x: 3222, z: 3222, level: 0 },
        inventory: ATTACK_SPECIALIST_KIT.flatMap(spec => spec.stackable ? [{ id: spec.id, count: spec.count }] : Array.from({ length: spec.count }, () => ({ id: spec.id, count: 1 }))) } }],
      scriptArgs: ['{bot:s}', 'scripts/attack-specialist.ts', '5000', 'LOOT_WATCH=0', 'PRAYER_GUARD=0', 'EAT_GUARD=0'],
      timeoutMs: 600_000,
      pass: s => {
        const result = s.match(/^RESULT ok\b.*$/m)?.[0] ?? '';
        const ticks = Number(/\bticks=(\d+)/.exec(result)?.[1] ?? NaN);
        return !!result && loggedOutOnce(s) && /\battack=99\b/.test(result) && !/^DEATH\b/m.test(s) && ticks <= 3942;
      } },
    { key: 'extra:haggis-fletch-10', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts', preset: 'tutorial_done', scriptArgs: ['fletch-10'], pass: ok, output: /\bticks=(\d+)/,
      presetConfig: { position: { x: 3222, z: 3218, level: 0 }, skills: { Fletching: 1 }, inventory: [{ id: 53, count: 31 }, { id: 39, count: 31 }] } },
    { key: 'extra:haggis-magic-wind-1-7', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts', preset: 'tutorial_done', scriptArgs: ['magic-wind-1-7'], pass: ok, output: /\bticks=(\d+)/,
      presetConfig: { position: { x: 3229, z: 3298, level: 0 }, skills: { Magic: 1, Hitpoints: 10 }, equipment: [{ id: 1381, count: 1, slot: 3 }], inventory: [{ id: 558, count: 50 }] } },
    { key: 'extra:haggis-magic-enchant-7-43', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts', preset: 'tutorial_done', scriptArgs: ['magic-enchant-7-43'], pass: ok, output: /\bticks=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 7 }, equipment: [{ id: 1381, count: 1, slot: 3 }], inventory: [{ id: 564, count: 50 }, { id: 555, count: 50 }], bank: [{ id: 1637, count: 14 }, { id: 1639, count: 18 }] } },
    { key: 'extra:haggis-smith-20', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts', preset: 'tutorial_done', scriptArgs: ['smith-20'], pass: ok, output: /\bticks=(\d+)/,
      presetConfig: { position: { x: 3092, z: 3243, level: 0 }, skills: { Magic: 43, Smithing: 1 }, equipment: [{ id: 1387, count: 1, slot: 3 }], inventory: [{ id: 561, count: 20 }], bank: [{ id: 436, count: 14 }, { id: 438, count: 14 }, { id: 440, count: 6 }] } },
    ...[1, 7].map((start): BenchCase => ({
      key: `extra:haggis-bank-${start}-75`, engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts',
      preset: 'tutorial_done', scriptArgs: [`bank-${start}-75`], output: /bank smithing=20 cooking=99 magic=75 ticks=(\d+)/,
      pass: s => /^RESULT ok bank smithing=20 cooking=99 magic=75\b/m.test(s),
      presetConfig: { position: start === 1 ? { x: 3229, z: 3298, level: 0 } : HAGGIS_AFTER_SMITH_20.position,
        skills: { Magic: start, Smithing: 1, Cooking: 1 },
        equipment: [{ id: 1381, count: 1, slot: 3 }], inventory: [{ id: 564, count: 118 }, { id: 555, count: 12 },
          ...(start === 1 ? [{ id: 558, count: 5 }, { id: 1712, count: 1 }] : []),
          ...[...Array.from({ length: 8 }, () => [2082, 2106]).flat(), 1987, 1937].map(id => ({ id, count: 1 }))],
        bank: [...HAGGIS_AFTER_SMITH_20.bank, { id: 1637, count: 12 }, { id: 1639, count: 16 },
          { id: 1387, count: 1 }, { id: 561, count: 16 }, { id: 436, count: 12 }, { id: 438, count: 12 }, { id: 440, count: 4 },
          { id: 1995, count: 600 }, { id: 557, count: 810 }] } })),
    { key: 'extra:haggis-cook-35', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts',
      preset: 'tutorial_done', scriptArgs: ['cook-35'], output: /\bticks=(\d+)/,
      pass: s => ok(s) && /\blevel=3[5-9] wine=1 finalLevel=99 timer=\d+ .*mode=magic-anvil .*level=75\b/.test(s),
      presetConfig: { ...HAGGIS_AFTER_SMITH_20, bank: [...HAGGIS_AFTER_SMITH_20.bank, { id: 1995, count: 600 }],
        inventory: [...HAGGIS_AFTER_SMITH_20.inventory, ...[...Array.from({ length: 8 }, () => [2082, 2106]).flat(), 1987, 1937].map(id => ({ id, count: 1 }))] } },
    { key: 'extra:haggis-magic-anvil', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/measure/haggis-tt-prep.ts',
      preset: 'tutorial_done', scriptArgs: ['magic-anvil'], output: /\bticks=(\d+)/,
      pass: s => ok(s) && /\blevel=75\b/.test(s),
      presetConfig: HAGGIS_AFTER_SMITH_20 },
    { key: 'extra:haggis-witch', script: 'scripts/aio-quester.ts', preset: 'quest_ball_partner', scriptArgs: ['ball'],
      pass: s => ok(s) && /qp=4 .*hitpoints=\d+.*died=false/.test(s) && Number(/hitpoints=(\d+)/.exec(s)?.[1]) >= 158125,
      presetConfig: { position: PRESETS.quest_ball_partner!.position,
        skills: { Attack: 68, Strength: 1, Defence: 1, Hitpoints: 10, Magic: 75, Prayer: 43, Crafting: 99, Mining: 49,
          Smithing: 99, Cooking: 99, Fletching: 99 }, varps: { 29: 2, 31: 100, 101: 5, 178: 3 },
        equipment: [{ id: 1387, count: 1, slot: 3 }, { id: 1059, count: 1, slot: 9 }],
        inventory: [{ id: 1985, count: 1 }, { id: 565, count: 30 }, { id: 556, count: 150 }, { id: 2434, count: 1 },
          ...Array.from({ length: 4 }, () => ({ id: 379, count: 1 }))] } },
    ...([['dagger', 1231], ['whip', 4151]] as const).map(([weapon, id]): BenchCase => ({
      key: 'extra:haggis-arena-' + weapon, script: 'scripts/aio-quester.ts', preset: 'quest_arena', scriptArgs: ['arena'],
      pass: s => ok(s) && /qp=2 .*thieving=54375\b.*died=false/.test(s) && Number(/attack=(\d+)/.exec(s)?.[1]) >= 304375,
      presetConfig: { position: PRESETS.quest_arena!.position, coins: 20,
        skills: { ...SLAYER_AFTER_LOST_CITY.skills, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Slayer: 99, Fishing: 99, Thieving: 1 },
        varps: { ...SLAYER_AFTER_LOST_CITY.varps, 101: 22, 159: 12 },
        equipment: [{ id, count: 1, slot: 3 }, { id: 1725, count: 1, slot: 2 }],
        inventory: [2434, 2434, 379, 379, 379, 379].map(id => ({ id, count: 1 })) },
    })),
    { key: 'extra:cook-catherby-shilo-99', script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['cooking', 'food', '3500', 'shilo', 'TARGET_LEVEL=99'],
      timeoutMs: 900_000,
      presetConfig: { position: { x: 2809, z: 3441, level: 0 }, skills: { Cooking: 40 }, bank: [{ id: 335, count: 320 }, { id: 331, count: 320 }] },
      pass: s => ok(s) && Number(/cookedTotal=(\d+)/.exec(s)?.[1] ?? 0) >= 400 && /LOGOUT logged-out/.test(s),
      output: /cookedTotal=(\d+)/,
    },
    { key: 'extra:cook-catherby-from-shilo', engineEnv: { NODE_MEMBERS: 'true' }, script: 'scripts/aio-skiller.ts', preset: 'fresh_lumbridge',
      scriptArgs: ['cooking', 'food', '1200', 'shilo', 'MAX_MAKE=28'],
      timeoutMs: 300_000,
      presetConfig: { position: { x: 2852, z: 2953, level: 0 }, varps: { 116: 15 }, skills: { Cooking: 70 }, bank: [{ id: 995, count: 1000 }, { id: 335, count: 14 }, { id: 331, count: 14 }] },
      pass: s => ok(s) && /cookedTotal=28\b/.test(s) && /LOGOUT logged-out/.test(s),
      output: /cookedTotal=(\d+)/,
    },
    // Matched Steel vs Iron furnace A/B bench (Smithing 96 -> 99, bronze starter pickaxe + 3t knife reset, 0 reserve).
    ...(['iron', 'steel'] as const).map((barType): BenchCase => ({
      key: `extra:smith-furnace-ab-${barType}`,
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/smith-iron-furnace.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['99', '0', barType],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 99, Smithing: 96, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82, Agility: 75 },
        bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 995, count: 100 }],
      },
      pass: s => ok(s) && new RegExp(`"barType":"${barType}","smithingLevel":99,`).test(s),
    })),
    {
      key: 'extra:smith-iron-anvil-finish',
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/smith-iron-furnace.ts 99 14 iron IRON_ARROW_TARGET=1578'],
      presetConfig: {
        position: { x: 3185, z: 3436, level: 0 },
        skills: { Mining: 99, Smithing: 95, Hitpoints: 82, Agility: 75 },
        bank: [{ id: 2351, count: 404 }, { id: 2347, count: 1 }],
      },
      output: /RESULT ok smith-iron-furnace .*?"ticks":(\d+)/,
      pass: s => ok(s) && s.includes('"smithingLevel":99') && s.includes('"ironBarsBanked":17')
        && s.includes('"ironTipsBanked":1605') && s.includes('"oresMined":0') && s.includes('"barsSmelted":0')
        && !/SMITH_FURNACE_LEG .*"leg":"(?:mine|smelt|walk-furnace)"/.test(s),
    },
    // Strict end-to-end smith-iron-furnace worker (reserving 119 iron bars for arrows-own + magic-curse-99).
    {
      key: 'extra:smith-iron-furnace-99',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/smith-iron-furnace.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['99', '119', 'iron'],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 99, Smithing: 92, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82, Agility: 75 },
        bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 995, count: 100 }],
      },
      pass: s => ok(s) && /"smithingLevel":99,/.test(s) && /"ironBarsBanked":119,/.test(s),
    },
    // The A/B pair of extra:smith-furnace-ab-iron: the same Smithing 96 to 99 from the Ardougne south bank, with Superheat
    // on the walk from the zoo rocks in place of the Al Kharid furnace (205 bars, one nature rune each).
    {
      key: 'extra:smith-superheat-ab-iron',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/smith-iron-furnace.ts 99 0 iron SUPERHEAT=1'],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 99, Smithing: 96, Magic: 66, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82, Agility: 75 },
        bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 1387, count: 1 }, { id: 561, count: 205 }, { id: 995, count: 100 }],
      },
      pass: s => /ok=1 failed=0/.test(s) && /"smithingLevel":99,/.test(s) && /"barsSuperheated":205,/.test(s),
    },
    // The forging ring trip of the furnace loop from the Ardougne south bank (live NotHaggis plan-44: 2 air runes, so no
    // teleport to Zanaris) and with the airs of the two teleports (the Betty buy of craft-flax, FORGING_TELEPORT_AIRS).
    // The ores are banked, so the row holds only the ring trip, the furnace trips and the anvil.
    ...([['walk', 2], ['teleport', 8]] as const).map(([leg, airs]) => ({
      key: `extra:smith-forging-${leg}`,
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge' as const,
      scriptArgs: ['scripts/route/smith-iron-furnace.ts 99 0 iron SUPERHEAT=1'],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 99, Smithing: 96, Magic: 66, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82, Agility: 75 },
        varps: { 147: 6 },
        bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 440, count: 210 }, { id: 772, count: 1 }, { id: 1601, count: 2 },
          { id: 564, count: 4 }, { id: 554, count: 22 }, { id: 557, count: 2 }, { id: 563, count: 4 }, { id: 556, count: airs }, { id: 995, count: 20000 }],
      },
      pass: (s: string) => /ok=1 failed=0/.test(s) && /"smithingLevel":99,/.test(s) && /"leg":"forging-enchant"/.test(s),
    })),
    // extra:smith-superheat-ab-iron with 80 nature runes for its 205 bars: Superheat the 80 the natures pay for, then mine
    // and smelt the rest at the Al Kharid furnace (the live guild nature shelf is often empty).
    {
      key: 'extra:smith-superheat-short-natures',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/smith-iron-furnace.ts 99 0 iron SUPERHEAT=1'],
      timeoutMs: 1_200_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 99, Smithing: 96, Magic: 66, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82, Agility: 75 },
        bank: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 1387, count: 1 }, { id: 561, count: 80 }, { id: 995, count: 1000 }],
      },
      pass: s => /ok=1 failed=0/.test(s) && /SMITH_SUPERHEAT_SHORT \{"natures":80,"bars":205,"furnaceBars":125[,}]/.test(s) && /"smithingLevel":99,/.test(s) && /"barsSuperheated":80,/.test(s),
    },
    // The candidate row smith-superheat-shop-99 (scripts/ironman-live-run/plan-stages.ts; plan-stages.test.ts holds the
    // steps equal) from HaggisIron's live state before it (Smithing 87, Magic 65): the Lundail natures less the 130 that
    // HaggisIron's plan order leaves for the alch row (plan-row-live.ts superheatLundailLeave: 250 needed, 120 restocked),
    // so 120 from a full shelf, Zaff's staff of fire, then Superheat on those 120 bars and the other 565 at the furnace.
    // extra:smith-furnace-from-87 is its furnace-only control.
    {
      key: 'extra:smith-superheat-shop-99',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [
        'scripts/route/lundail-laws.ts 0 NATURES_TOTAL=684 NATURES_LEAVE=130',
        'scripts/aio-market.ts ITEMS=^Staff.of.fire$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zaff 1500',
        'scripts/route/smith-iron-furnace.ts 99 119 iron CAP=40000 SUPERHEAT=1 IRON_ARROW_TARGET=750 STEEL_KIT=38,1',
      ],
      timeoutMs: 3_600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 61, Smithing: 87, Magic: 65, Attack: 70, Strength: 70, Defence: 60, Hitpoints: 60, Agility: 40 },
        bank: [{ id: 1271, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 995, count: 30000 }],
      },
      pass: s => /ok=3 failed=0/.test(s) && /"smithingLevel":99,/.test(s) && /"ironBarsBanked":(119|1[2-9]\d),/.test(s)
        && /SMITH_SUPERHEAT_SHORT \{"natures":120,"bars":684,"furnaceBars":564[,}]/.test(s) && /"barsSuperheated":120,/.test(s),
    },
    // The control of extra:smith-superheat-shop-99: the same start, smith-iron-furnace to Smithing 99 at the furnace only.
    {
      key: 'extra:smith-furnace-from-87',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['scripts/route/smith-iron-furnace.ts 99 119 iron CAP=40000 IRON_ARROW_TARGET=1578'],
      timeoutMs: 3_600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 61, Smithing: 87, Magic: 65, Attack: 70, Strength: 70, Defence: 60, Hitpoints: 60, Agility: 40 },
        bank: [{ id: 1271, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 995, count: 30000 }],
      },
      pass: s => /ok=1 failed=0/.test(s) && /"smithingLevel":99,/.test(s) && /"ironBarsBanked":(119|1[2-9]\d),/.test(s) && /"barsSuperheated":0,/.test(s),
    },
    // The row's furnace work with and without the steel for Horror from the Deep and In Search of the Myreque (STEEL_KIT),
    // and without the steel for the 4 bars and 100 tips that the order cut small-reserve keeps.
    ...([['', '119', '750'], [' STEEL_KIT=38,1', '119', '750'], ['', '4', '100']] as const).map(([kit, bars, tips]): BenchCase => ({
      key: bars === '4' ? 'extra:smith-small-reserve' : kit ? 'extra:smith-steel-kit' : 'extra:smith-steel-kit-off',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/chain.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [`scripts/route/smith-iron-furnace.ts 99 ${bars} iron CAP=40000 SUPERHEAT=1 IRON_ARROW_TARGET=${tips}${kit}`],
      timeoutMs: 3_600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2655, z: 3283, level: 0 },
        skills: { Mining: 61, Smithing: 87, Magic: 65, Attack: 70, Strength: 70, Defence: 60, Hitpoints: 60, Agility: 40 },
        bank: [{ id: 1271, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 2347, count: 1 }, { id: 995, count: 30000 }],
      },
      pass: s => /ok=1 failed=0/.test(s) && /"smithingLevel":99,/.test(s) && (bars === '4' ? /"ironBarsBanked":(?:[4-9]|\d\d+),/ : /"ironBarsBanked":(119|1[2-9]\d),/).test(s)
        && (!kit || /"steelKit":\{"nailBars":19,"hammerBars":3\}/.test(s)),
    })),
    // Strict rune-axe worker from bank-staged bronze pickaxe + knife + log (pre-rune-pickaxe route order).
    {
      key: 'extra:rune-axe-route',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/rune-axe.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3185, z: 3436, level: 0 },
        skills: { Mining: 85, Smithing: 86, Attack: 99, Strength: 99, Defence: 98, Hitpoints: 82 },
        bank: [{ id: 1265, count: 1 }, { id: 2347, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }],
        varps: { 31: 100, 188: 15 },
      },
      pass: s => ok(s) && /rune-axe \{"ticks":\d+,"axe":1,/.test(s),
    },
    ...(['spare','bank'] as const).map(mode => ({
      key: 'extra:steel-nails-full-' + mode,
      script: 'scripts/measure/steel-nails-full.ts',
      scriptArgs: [mode],
      preset: 'fresh_lumbridge' as const,
      timeoutMs: 60000,
      presetConfig: {
        position: { x: 3043, z: 9769, level: 0 },
        skills: { Mining: 99, Smithing: 87, Hitpoints: 99, Attack: 99, Strength: 99, Defence: 97 },
        varps: { 31: 100 },
        equipment: [{ id: 35, count: 1, slot: 3 }],
        inventory: [2347, 1265, 946, 1511, ...Array<number>(6).fill(440), ...Array<number>(7).fill(453),
          1623, ...Array<number>(9).fill(453), 1623].map(id => ({ id, count: 1 })),
        bank: mode === 'spare' ? [{ id: 1511, count: 1 }] : [],
      },
      pass: (s: string) => loggedOutOnce(s) && s.includes('STEEL_NAILS_SPACE ' + (mode === 'spare' ? 'spare-log' : 'banked-gems'))
        && /^RESULT ok steel-nails-full nails=12 axe=1 gems=2 hp=[1-9]\d* ticks=[1-9]\d*$/m.test(s),
    })),
    // The dragon-slayer row's nail trip from the Falador West bank at the row's levels (Mining 56, Smithing 82, Doric's
    // Quest complete), with and without the mithril axe for wc-3t-draynor on the same Dwarven Mine pass.
    {
      key: 'extra:morytania-steel-full',
      script: 'scripts/measure/morytania-steel.ts',
      scriptArgs: [],
      preset: 'fresh_lumbridge',
      timeoutMs: 60000,
      presetConfig: {
        position: { x: 3032, z: 9737, level: 0 },
        skills: { Mining: 99, Smithing: 99, Hitpoints: 99 },
        inventory: [[440, 8], [453, 15], [1623, 2], [1265, 1], [2347, 1], [946, 1]].flatMap(([id, n]) =>
          Array.from({ length: n! }, () => ({ id: id!, count: 1 }))),
      },
      pass: s => loggedOutOnce(s) && /^RESULT ok morytania-steel bars=7 iron=1 coal=1 gems=2 hp=[1-9]\d* ticks=[1-9]\d*$/m.test(s),
    },
    // The qp-morytania-chain prep (scripts/route/morytania-prep.ts) of a maxed strict account at the Varrock east bank
    // with the IronKilt and HaggisIron bank shape: no sharks, 167 salmon and 306 trout, 50 iron ore, a bronze pickaxe.
    // 'meals': every other input is banked, so the case is the Treus food trip. 'steel': 30 sharks are banked, so the
    // case is the 15 nail bars and the 3 warhammer bars (Doric's Quest complete for his anvil).
    ...(['meals', 'steel'] as const).map(mode => ({
      key: `extra:morytania-prep-${mode}`,
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/morytania-prep.ts',
      preset: 'fresh_lumbridge' as const,
      scriptArgs: [],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3253, z: 3420, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Magic: 99, Mining: 99, Smithing: 99, Fishing: 99, Cooking: 99, Herblore: 99 },
        varps: { 31: 100 },
        equipment: [{ id: 1265, count: 1, slot: 3 }],
        bank: [
          [995, 60000], [2961, 1], [1295, 1], [1281, 2], [1207, 1], [1424, 1], [1387, 1], [1755, 1], [590, 2], [556, 260],
          [560, 70], [1511, 3], [946, 1], [2347, 1], [311, 1], [329, 167], [333, 306], [440, 50], [227, 2],
          ...(mode === 'meals' ? [[1539, 30], [1339, 1]] : [[385, 30]]),
        ].map(([id, count]) => ({ id: id!, count: count! })),
      },
      pass: (s: string) => ok(s) && /^RESULT ok morytania-prep \{"craftedSickle":false,"nails":\d+,"ticks":\d+\}$/m.test(s),
    })),
    // A restart of the prep from IronKilt's state at the plan-70 restart. 'stay': the held kit and meals cover Haunted
    // Mine, so the prep reads the Canifis bank and stays. 'leave': without the chisel the prep leaves through Paterdomus
    // (the walker has no link west of the Salve) and buys it in Varrock. 'yanille': the same kit from the Magic Guild
    // upstairs in Yanille (IronKilt's restart after its Haunted Mine sweep waited for blood runes) reads the Yanille bank
    // and stays.
    ...(['stay', 'leave', 'yanille'] as const).map(mode => ({
      key: `extra:morytania-prep-resume-${mode}`,
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/morytania-prep.ts',
      preset: 'fresh_lumbridge' as const,
      scriptArgs: [],
      timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      presetConfig: (() => {
        const st = IRONKILT_MORYTANIA_RESUME();
        if (mode === 'yanille') return { ...st, position: { x: 2595, z: 3088, level: 1 } };
        return mode === 'stay' ? st : { ...st, bank: st.bank.filter(i => i.id !== 1755) };
      })(),
      pass: (s: string) => ok(s) && (mode === 'leave'
        ? /^MORYTANIA_PREP_CHECK \{"bank":\{"x":3512,"z":3480,"level":0\},"work":\["chisel"\],/m.test(s) && /^RESULT ok morytania-prep \{"craftedSickle":false,"nails":\d+,"ticks":\d+\}$/m.test(s)
        : new RegExp(`^MORYTANIA_PREP_CHECK \\{"bank":\\{"x":${mode === 'stay' ? '3512,"z":3480' : '2613,"z":3092'},"level":0\\},"work":\\[\\],`, 'm').test(s)
          && /^RESULT ok morytania-prep \{"craftedSickle":false,"nails":\d+,"stayed":true,/m.test(s)),
    })),
    // The row before In Search of the Myreque after a death took the blessed sickle, the mould and the druid pouch: the prep
    // makes a silver sickle, the quest blesses it and takes a new pouch in the grotto, and the Haunted Mine follows.
    {
      key: 'extra:morytania-prep-lost-sickle',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/ironman-live-run/run-module.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-morytania-chain'],
      timeoutMs: 900_000,
      presetConfig: (() => {
        const st = IRONKILT_MORYTANIA_RESUME(), kit = [[1295, 1], [1281, 2], [1207, 1], [1424, 1], [1339, 1], [1539, 30], [960, 6]] as const;
        const lost = (i: { id: number }) => [2957, 2958, 2961, 2963, 2976].includes(i.id);
        return { ...st, varps: completeQuestVarps(['hauntedmine', 'routequest']), inventory: st.inventory.filter(i => !lost(i)),
          bank: [...st.bank.filter(i => !lost(i) && !kit.some(([id]) => id === i.id)), ...kit.map(([id, count]) => ({ id, count }))] };
      })(),
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^RESULT ok morytania-prep \{"craftedSickle":true,/m.test(s) && /^MYREQUE_GROTTO \{"bless":true,"pouch":true,"blessed":true,"empty":true,/m.test(s)
        && /^PLAN_ROW_STEP .*sweep routequest.*"result":"RESULT ok qp=2/m.test(s) && /^PLAN_ROW_STEP .*sweep hauntedmine.*"result":"RESULT ok qp=2/m.test(s),
    },
    // FastHaggis' restart in Shades of Mort'ton: at Catherby, the serums made, 5 sharks, no tarromin and no ashes. The prep
    // fishes the missing sharks there and goes nowhere else.
    {
      key: 'extra:morytania-prep-resume-serum',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/morytania-prep.ts',
      preset: 'fresh_lumbridge' as const,
      scriptArgs: [],
      timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      presetConfig: (() => {
        const st = IRONKILT_MORYTANIA_RESUME();
        return { ...st, position: { x: 2850, z: 3470, level: 0 }, varps: { ...completeQuestVarps(['hauntedmine', 'mortton']), 339: 10 },
          inventory: [{ id: 995, count: 990 }, { id: 1511, count: 1 }],
          bank: [...st.bank.filter(i => ![385, 253, 3414].includes(i.id)), { id: 385, count: 5 }, { id: 3410, count: 1 }, { id: 3412, count: 1 }, { id: 2347, count: 1 }] };
      })(),
      pass: (s: string) => ok(s) && /^MORYTANIA_PREP_CHECK .*"work":\["meals"\],/m.test(s) && /^MORYTANIA_PREP_MEALS .*"only":true\}$/m.test(s),
    },
    // The rest of the plan-70 qp-morytania-chain row from IronKilt's restart state: the prep stays, the 4 complete quests
    // skip, Haunted Mine runs with 19 sharks, and the exit step leaves Morytania to the Varrock east bank.
    {
      key: 'extra:morytania-chain-resume-row',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/ironman-live-run/run-module.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-morytania-chain'],
      timeoutMs: 900_000,
      presetConfig: IRONKILT_MORYTANIA_RESUME(),
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^PLAN_ROW_STEP .*morytania-prep\.ts(?: fenk)?".*stayed/m.test(s)
        && /^PLAN_ROW_STEP .*sweep hauntedmine.*"result":"RESULT ok qp=2/m.test(s) && /^PLAN_ROW_STEP .*morytania-prep\.ts exit.*RESULT ok morytania-exit/m.test(s),
    },
    // The same row from HaggisBTW's restart behind the boss door of the Haunted Mine: one salmon left, the ghost alive. The
    // prep reads the Canifis bank and stays, and the sweep takes meals there and wins the second fight.
    {
      key: 'extra:morytania-chain-resume-row-boss',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/ironman-live-run/run-module.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-morytania-chain'],
      timeoutMs: 900_000,
      presetConfig: (() => {
        const st = IRONKILT_MORYTANIA_RESUME();
        return { ...st, position: { x: 2808, z: 4453, level: 0 }, varps: { ...st.varps, 302: 61, 382: 8, 383: (1 << 10) | (1 << 22) },
          equipment: [{ id: 1387, count: 1, slot: 3 }],
          inventory: [{ id: 1755, count: 1 }, { id: 562, count: 57 }, { id: 4078, count: 1 }, { id: 995, count: 3507 }, { id: 556, count: 171 }, { id: 2958, count: 4 }, { id: 329, count: 1 }, { id: 4075, count: 1 }],
          bank: [{ id: 329, count: 91 }, { id: 333, count: 129 }, { id: 554, count: 76 }, { id: 555, count: 39 }, { id: 556, count: 15 }, { id: 557, count: 82 }, { id: 563, count: 18 }, { id: 995, count: 1092 }, { id: 560, count: 13 }, { id: 558, count: 15 }, { id: 590, count: 1 }, { id: 2355, count: 1 }] };
      })(),
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^MORYTANIA_PREP_CHECK \{"bank":\{"x":3512,"z":3480,"level":0\},"work":\[\],/m.test(s)
        && /^PLAN_ROW_STEP .*sweep hauntedmine.*"result":"RESULT ok qp=2/m.test(s),
    },
    // The same row from the Magic Guild upstairs in Yanille (IronKilt's restart after its Haunted Mine sweep waited for
    // blood runes): the row time, prep and sweep travel together, for any prep behaviour.
    {
      key: 'extra:morytania-chain-resume-row-yanille',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/ironman-live-run/run-module.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'qp-morytania-chain'],
      timeoutMs: 900_000,
      presetConfig: { ...IRONKILT_MORYTANIA_RESUME(), position: { x: 2595, z: 3088, level: 1 } },
      pass: (s: string) => /^PLAN_ROW_DONE /m.test(s) && /^PLAN_ROW_STEP .*sweep hauntedmine.*"result":"RESULT ok qp=2/m.test(s)
        && /^PLAN_ROW_STEP .*morytania-prep\.ts exit.*RESULT ok morytania-exit/m.test(s),
    },
    // A live Ironman coal gather from the Varrock east bank toward the Elemental Workshop (HaggisIron's sweep): 6 coal,
    // more than the 4 Barbarian Village rocks hold before they respawn.
    {
      key: 'extra:coal-gather-elemental',
      script: 'scripts/measure/coal-gather.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['6', '2715', '3481'],
      timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3253, z: 3420, level: 0 },
        skills: { Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Mining: 99 },
        equipment: [{ id: 1265, count: 1, slot: 3 }],
        inventory: [{ id: 946, count: 1 }, { id: 1511, count: 1 }],
      },
      pass: (s: string) => /^RESULT (?:ok|fail) coal-gather \{"held":\d+,/m.test(s),
    },
    // -no-hammer: the end of The Knight's Sword. The account owns no hammer and buys one on the walk to the anvil.
    ...([
      ['steel-nails-12', []], ['steel-nails-12-mithril-axe', ['MITHRIL_AXE=1']], ['steel-nails-12-mithril-axe-no-hammer', ['MITHRIL_AXE=1']],
      ['steel-nails-12-adamant-axe-no-hammer', ['MITHRIL_AXE=1', 'ADAMANT_AXE=1']],
    ] as const).map(([name, extra]) => ({
      key: `extra:${name}`,
      script: 'scripts/route/steel-nails.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['12', ...extra],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2946, z: 3368, level: 0 },
        skills: { Mining: 56, Smithing: 82, Attack: 99, Strength: 99, Defence: 90, Hitpoints: 90 },
        bank: [{ id: 1265, count: 1 }, name.endsWith('-no-hammer') ? { id: 995, count: 200 } : { id: 2347, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }, { id: 1353, count: 1 }],
        varps: { 31: 100 },
      },
      pass: (s: string) => ok(s) && /RESULT ok steel-nails \{"nails":12,/.test(s) && (extra.length === 0 || (extra.length === 2 ? /"adamantAxe":true/ : /"mithrilAxe":true/).test(s)),
    })),
    ...guildNailCases(),
    // The same trip when another miner has emptied the three adamantite rocks: it mines its other ore, waits logged out for
    // the first rock and still makes the adamant axe.
    {
      key: 'extra:steel-nails-12-adamant-axe-bare-rocks',
      offlineWait: true,
      script: 'scripts/measure/steel-nails-bare.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: [],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3041, z: 9773, level: 0 },
        skills: { Mining: 70, Smithing: 82, Attack: 99, Strength: 99, Defence: 90, Hitpoints: 90 },
        inventory: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 1511, count: 1 }],
        bank: [{ id: 995, count: 200 }, { id: 1353, count: 1 }],
        varps: { 31: 100 },
      },
      pass: (s: string) => /^RESULT ok steel-nails-bare \{"axe":"adamant","nails":12,/m.test(s),
    },
    // Strict arrows-own worker crafting >= 1,578 iron arrows from 106 own iron bars, chicken feathers & Draynor normal logs:
    // with no coins it buys no arrow at Lowe.
    {
      key: 'extra:arrows-own-1578',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/arrows-own.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['1578'],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3185, z: 3436, level: 0 },
        skills: { Fletching: 15, Woodcutting: 99, Smithing: 99, Attack: 70, Strength: 70, Defence: 70, Hitpoints: 70 },
        bank: [{ id: 2351, count: 106 }, { id: 2347, count: 1 }, { id: 946, count: 1 }, { id: 1359, count: 1 }],
      },
      pass: s => ok(s) && /arrows-own \{.*"ironArrows":15(?:7[89]|[89]\d)/.test(s),
    },
    // The same worker with 10,000 coins: it buys Lowe's arrows with them (about 790) and makes the rest.
    {
      key: 'extra:arrows-own-1578-coins',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/arrows-own.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['1578'],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3185, z: 3436, level: 0 },
        skills: { Fletching: 15, Woodcutting: 99, Smithing: 99, Attack: 70, Strength: 70, Defence: 70, Hitpoints: 70 },
        bank: [{ id: 2351, count: 106 }, { id: 2347, count: 1 }, { id: 946, count: 1 }, { id: 1359, count: 1 }, { id: 995, count: 10000 }],
      },
      pass: s => ok(s) && /ARROW_SHOP \{.*"bought":[1-9]/.test(s) && /arrows-own \{.*"ironArrows":15(?:7[89]|[89]\d)/.test(s),
    },
    // Live HaggisBTW after the hobgoblin hunt of qp-frem-ikov-misc: 15 iron arrows, 3,351 coins, 18 dragons short of Ranged 99.
    // The camp step sells willow longbows at the Varrock general store, buys at Lowe and makes none of its 669 tips.
    {
      key: 'extra:arrows-own-camp',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/arrows-own.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['camp'],
      timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 2946, z: 3368, level: 0 },
        skills: { Fletching: 99, Woodcutting: 99, Smithing: 99, Ranged: 96, Prayer: 70, Hitpoints: 99 },
        bank: [{ id: 884, count: 15 }, { id: 40, count: 669 }, { id: 52, count: 9 }, { id: 2351, count: 118 }, { id: 995, count: 3351 }, { id: 847, count: 324 }],
      },
      pass: s => ok(s) && /ARROW_BOWS \{"sold":[1-3]\d\d,/.test(s) && /ARROW_SHOP \{.*"bought":[4-9]\d\d/.test(s) && /RESULT ok arrows-own \{.*"xpGain":0/.test(s),
    },
    // A thousand banked arrows count once in the camp's buy: it sells bows and buys the arrows short of the goal.
    {
      key: 'extra:arrows-own-camp-banked',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/arrows-own.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['camp'],
      timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3185, z: 3436, level: 0 },
        skills: { Fletching: 99, Woodcutting: 99, Smithing: 99, Ranged: 87, Prayer: 70, Hitpoints: 99 },
        bank: [{ id: 884, count: 1000 }, { id: 995, count: 56 }, { id: 847, count: 324 }],
      },
      pass: s => ok(s) && /ARROW_BOWS \{"sold":[1-3]\d\d,/.test(s) && /ARROW_SHOP \{.*"bought":[2-9]\d\d/.test(s) && /RESULT ok arrows-own \{.*"ironArrows":1[2-9]\d\d/.test(s),
    },
    // Practice HaggisNew at arrows-own: 209 willow longbows and 2,754 coins. The bows pay for the arrows, with no knight farm.
    {
      key: 'extra:arrows-own-bows',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/arrows-own.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['1000', '695'],
      timeoutMs: 600_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3175, z: 3479, level: 0 }, varps: { 26: 80 }, // in Lucien's house: his door opens from Temple of Ikov on
        skills: { Fletching: 99, Woodcutting: 99, Smithing: 99, Ranged: 90, Prayer: 70, Hitpoints: 99 },
        bank: [{ id: 884, count: 40 }, { id: 40, count: 671 }, { id: 53, count: 39 }, { id: 995, count: 2754 }, { id: 847, count: 209 }],
      },
      pass: s => ok(s) && /ARROW_BOWS \{"sold":149,/.test(s) && /RESULT ok arrows-own \{.*"ironArrows":(?:[789]\d\d|1\d\d\d)/.test(s),
    },
    // Live HaggisIron at the end of plan-46 (logged out at the Lumbridge chicken pen): 90 arrows, 1,500 tips, 495 shafts,
    // 270 feathers and 16,883 coins held, 1,000 coins banked. It assembles 270 arrows on the walk to the Varrock west bank
    // and buys 1,216 at Lowe with every coin: 1,576, over the 1,522 the row needs, so no feather is gathered.
    {
      key: 'extra:arrows-own-1578-haggis-plan46',
      engineEnv: { NODE_MEMBERS: 'true' },
      script: 'scripts/route/arrows-own.ts',
      preset: 'fresh_lumbridge',
      scriptArgs: ['1578', '1522'],
      timeoutMs: 900_000,
      output: /"ticks":(\d+)/,
      presetConfig: {
        position: { x: 3227, z: 3297, level: 0 },
        skills: { Fletching: 99, Woodcutting: 99, Smithing: 99, Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99 },
        inventory: [{ id: 40, count: 1500 }, { id: 884, count: 90 }, { id: 52, count: 495 }, { id: 946, count: 1 }, { id: 1359, count: 1 }, { id: 995, count: 16_883 }, { id: 314, count: 270 }],
        bank: [{ id: 995, count: 1000 }, { id: 2351, count: 119 }],
      },
      pass: s => ok(s) && /ARROW_SHOP \{.*"bought":1[12]\d\d/.test(s) && /arrows-own \{.*"ironArrows":15(?:[2-9]\d)/.test(s) && !/FEATHERS? /.test(s),
    },
  ];
}
