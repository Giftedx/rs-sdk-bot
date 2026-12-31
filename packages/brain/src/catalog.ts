// Unified ActivityCatalog covering all 9 worker families, AIO routes, knowledge/skills.json actions, 20 skills (including Slayer), and all 69 quests.
// Derives baseline XP/item/GP rates and setupTicks from knowledge/ + travel cache with minBatchUnits floors.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { repoRoot } from '../../core/src/practice-paths';
import { questDefinitions, questFolder } from '../../core/src/quest-status';
import { QUEST_SKILLS } from '../../workers/src/quest/chain';
import { QUEST_PREREQUISITES } from '../../workers/src/quest/modes';
import { questResumable } from '../../workers/src/quest/resume';
import {
    TRUST_TIER_RANK,
    trustMeetsMinimum,
    type TrustTier,
    type WorkerFamily,
    type WorkerKind,
    type WorkerTile,
} from '../../workers/src/contracts';
import {
    BONES_PER_CAST,
    BONES_TO_BANANAS_RUNES,
    clearArtisanRecipeCache,
    DEFAULT_FOOD_TYPE,
    foodRule,
    inventoryRecipeExp,
    inventoryRecipes,
    itemMagicRecipe,
    jewelleryRecipes,
    nativeTeleport,
    smeltRecipe,
    smithRecipe,
    type InventoryRecipe,
} from '../../workers/src/bank-artisan/recipes';
import { nativeNpcSpell } from '../../core/src/magic-data';
import { validateActivityDefinition, type ActivityDefinition, type ActivityIO } from './contracts';
import { fileStatStamp } from './json-cache';
import { GUARD_FOOD_IDS, type CombatSurvivabilityFloor, type StartArea } from './preflight';

const XP_MULTIPLIER = 25;

// Blocked AIO route keys that require external multi-process partners, reserved specialist clocks, or live GE service.
export const BLOCKED_AIO_KEYS: ReadonlySet<string> = new Set([
    'skiller:woodcutting:loop',
    'skiller:cooking:batch',
    'skiller:cooking:ge-cook',
    'skiller:firemaking:ge',
    'skiller:firemaking:line',
    'skiller:fishing:specialist',
    'skiller:cooking:specialist',
    'skiller:woodcutting:specialist',
    'skiller:firemaking:specialist',
    'skiller:firemaking:jogre',
    'skiller:fletching:specialist',
    'skiller:mining:specialist',
    'skiller:mining:progressive',
    'skiller:mining:at-site',
    'skiller:mining:drop',
    'skiller:mining:lava-maze',
    'skiller:smithing:specialist',
    'skiller:crafting:specialist',
    'skiller:herblore:specialist',
    'skiller:runecraft:specialist',
    'skiller:magic:specialist',
    'skiller:magic:specialist-arena',
    'skiller:magic:orbs-at-site',
    'skiller:prayer:specialist',
    'skiller:agility:specialist',
    'skiller:thieving:specialist',
    'skiller:thieving:stun-base',
    'skiller:thieving:stun-bury',
    'skiller:thieving:stun-enchant',
    'skiller:thieving:pickpocket-at-site',
    'logistics:give-to-banker',
    'logistics:take-from-banker',
    'logistics:supply-holder',
    'logistics:gathering-supplier',
    'logistics:specialist-supplier',
    'fighter:attack-specialist',
    'fighter:ranged-specialist',
    'fighter:specialist-hp',
    'fighter:specialist-strength',
    'fighter:specialist-defence',
    'fighter:specialist-slayer',
    'fighter:chompy-at-site',
    'boss:trawler-at-site',
    'quester:mode:hero-owned',
    'quester:mode:legends-owned',
    'quester:quest:arrav',
    'quester:quest:hero',
    'quester:quest:legends',
    'logistics:loadout-import',
    'pvp:pilot',
    'logistics:banker',
    'logistics:food-chain',
    'logistics:supply-chain',
    'logistics:fleet-trade',
    'market:ge-buy-list',
    'market:ge-trip',
    'market:ge-plan',
    'market:bank-seller',
    'market:ge-sell',
    'market:shop-to-bid',
]);

// Known non-passing AIO route keys marked experimental until fixed. A route that passes its bench case only with an order
// the catalog cannot give (its bench case names the product, the spell and NPC, a job file or a staged kit) is one: from
// the catalog the worker refuses at once (packages/fleet/test/catalog-launch-contract.test.ts).
export const EXPERIMENTAL_AIO_KEYS: ReadonlySet<string> = new Set([
    'skiller:foraging:crystal-chest',
    // At-site staged fishing defaults to METHOD=fly (Fishing 20) and does not travel or bank; banked karambwan/karambwanji are separate producers.
    'skiller:fishing:staged',
    // The native spell and the NPC ID name the target.
    'skiller:magic:npc',
    // A job.json names the trip.
    'skiller:magic:trip',
    // Finite ground loot requires caller-supplied LOOT_IDS/LOOT_NAMES/LOOT_MIN_VALUE policy env.
    'skiller:mining:loot',
    // At-site air runecrafting fails from bank; runecraft:bank-craft-air handles banked trips.
    'skiller:runecraft:air',
    // Direct runecraft:nature requires a <job.json>; runecraft:bank-craft-nature handles banked Shilo trips.
    'skiller:runecraft:nature',
    // The tick cap and the kit that the bench case stages at the tower.
    'skiller:thieving:blood-chest',
    // At-site nature chest requires CHEST_X/CHEST_Z/CHEST_LEVEL env and standing beside the level-1 chest.
    'skiller:thieving:nature-chest',
    // The worker starts only at the Edgeville bank with an axe banked and does not travel there itself.
    'skiller:woodcutting:edgeville',
    // Chompy trip requires HP30, Ranged30, Prayer43, completed quest, unarmed free slots, and ogre kit staged at Yanille bank.
    'fighter:chompy',
    // Loot trip requires an explicit <job.json> policy file path.
    'fighter:loot-trip',
]);

export const HUB_TILES = {
    lumbridge: { x: 3222, z: 3218, level: 0 },
    draynor: { x: 3092, z: 3243, level: 0 },
    varrock_west: { x: 3185, z: 3436, level: 0 },
    varrock_east: { x: 3253, z: 3420, level: 0 },
    alkharid: { x: 3269, z: 3167, level: 0 },
    falador_east: { x: 3013, z: 3355, level: 0 },
    falador_west: { x: 2947, z: 3368, level: 0 },
    edgeville: { x: 3094, z: 3491, level: 0 },
    yanille: { x: 2613, z: 3092, level: 0 },
    catherby: { x: 2809, z: 3441, level: 0 },
    seers: { x: 2727, z: 3492, level: 0 },
    ardougne_north: { x: 2618, z: 3332, level: 0 },
    ardougne_south: { x: 2655, z: 3283, level: 0 },
    ardougne_market: { x: 2662, z: 3305, level: 0 },
    wizards_tower: { x: 3110, z: 3170, level: 0 },
    khazard_field: { x: 2567, z: 3199, level: 0 },
    kbd_lair: { x: 2271, z: 4680, level: 0 },
    wildy_ditch: { x: 3094, z: 3520, level: 0 },
} as const satisfies Record<string, WorkerTile>;

export interface ActivityCatalogFilter {
    readonly family?: WorkerFamily;
    readonly workerId?: string;
    readonly kind?: WorkerKind;
    readonly skill?: string;
    readonly questSlug?: string;
    readonly outputItemId?: number;
    readonly minTrust?: TrustTier;
    readonly protectedAllowed?: boolean;
}

export interface ActivityCatalog {
    get(id: string): ActivityDefinition | undefined;
    require(id: string): ActivityDefinition;
    has(id: string): boolean;
    list(filter?: ActivityCatalogFilter): readonly ActivityDefinition[];
    byFamily(family: WorkerFamily): readonly ActivityDefinition[];
    byWorkerKind(kind: WorkerKind): readonly ActivityDefinition[];
    findByOutputItem(itemId: number): readonly ActivityDefinition[];
    findBySkill(skill: string): readonly ActivityDefinition[];
    findByQuest(slug: string): readonly ActivityDefinition[];
    size(): number;
}

export interface ActivityCatalogOptions {
    readonly root?: string;
    readonly benchPassedIds?: ReadonlySet<string>;
    readonly liveProvenIds?: ReadonlySet<string>;
    readonly launchQualifiedIds?: ReadonlySet<string>;
    readonly extraActivities?: readonly ActivityDefinition[];
}

interface KnowledgeItem {
    readonly id: number;
    readonly name: string;
    readonly debugname: string;
    readonly cost: number;
    readonly members: boolean;
    readonly tradeable: boolean;
}

interface KnowledgeSkillRow {
    readonly skill: string;
    readonly table: string;
    readonly row: string;
    readonly level: number;
    readonly xp: number | null;
    readonly inputs: string[];
    readonly outputs: string[];
    readonly at: { locs?: string[]; npcs?: string[] };
}

interface KnowledgeRateRow {
    readonly method: string;
    readonly skill: string;
    readonly level: number;
    readonly xpPerTick: number;
}

interface KnowledgeQuestRow {
    readonly varp: string;
    readonly folder: string | null;
    readonly complete: number;
    readonly questPoints: number;
    readonly xp: { skill: string; xp: number }[];
}

interface TravelCacheData {
    readonly banks?: Record<string, { x: number; z: number; level?: number }>;
    readonly nearestBank?: Record<string, { bank: string; runTicks: number }>;
}

const QUEST_SCRIPT_ALIAS: Readonly<Record<string, string>> = {
    quest_romeojuliet: 'rj',
    quest_scorpcatcher: 'scorpion',
    quest_blackarmgang: 'arrav',
    quest_arthur: 'merlin',
    quest_mcannon: 'dwarfcannon',
    quest_itexam: 'dig',
    quest_waterfall: 'waterfall',
    quest_elemental_workshop: 'elemental',
};

const QUEST_FOLDER_BY_VARP: Readonly<Record<string, string>> = {
    goblinquest: 'quest_gobdip',
    elenaquest: 'quest_elena',
    waterfall_quest: 'quest_waterfall',
    horrorquest: 'quest_horror',
};

const QUEST_ESTIMATE_TICKS: Readonly<Record<string, number>> = {
    cook: 35,
    sheep: 60,
    doric: 75,
    gobdip: 110,
    imp: 140,
    elemental: 240,
    drunkmonk: 250,
    druid: 280,
    murder: 300,
    hunt: 310,
    blackknight: 330,
    fishingcompo: 360,
    seaslug: 420,
    chompybird: 520,
    squire: 540,
    merlin: 640,
    ball: 700,
    scorpion: 900,
    ikov: 950,
    mortton: 980,
    grail: 1050,
    tree: 1020,
    waterfall: 1020,
    crest: 1060,
    dragon: 1180,
    desertrescue: 1380,
    zanaris: 1420,
    fenk: 1350,
    troll: 1480,
    tbwt: 1550,
    hero: 1800,
    dwarfcannon: 1980,
    grandtree: 2040,
    dig: 2180,
    runemysteries: 2950,
    legends: 3900,
};

function estimateTravelTicksFromNearestBank(location: WorkerTile | undefined, banks: readonly { x: number; z: number; level?: number }[]): number {
    if (!location) return 8;
    let minCheb = Number.POSITIVE_INFINITY;
    for (const b of banks) {
        if ((b.level ?? 0) !== location.level) continue;
        const d = Math.max(Math.abs(b.x - location.x), Math.abs(b.z - location.z));
        if (d < minCheb) minCheb = d;
    }
    if (!Number.isFinite(minCheb)) return 24;
    return Math.max(4, Math.ceil(minCheb * 0.6) + 6);
}

function titleCase(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function questSlugFromFolder(folder: string): string {
    if (QUEST_SCRIPT_ALIAS[folder]) return QUEST_SCRIPT_ALIAS[folder]!;
    return folder.replace(/^quest_/, '').replace(/_/g, '');
}

function tableActionTicks(table: string): number {
    switch (table) {
        case 'woodcutting_trees': return 6;
        case 'mining_table': return 5;
        case 'cooking_generic': return 4;
        case 'smithing': return 5;
        case 'smelting.struct': return 5;
        case 'fletching_table': return 2;
        case 'craft_leather_table': return 3;
        case 'gem_cutting_table': return 2;
        case 'runecraft_table': return 3;
        case 'magic_spell_table': return 4;
        case 'pickpocket': return 4;
        case 'stealing': return 5;
        case 'trapped_chest': return 6;
        case 'firemaking.obj': return 4;
        case 'brew_potion.struct': return 3;
        default: return 4;
    }
}

function tableFamily(table: string): WorkerFamily {
    if (table === 'runecraft_table') return 'runecraft';
    if (['woodcutting_trees', 'mining_table', 'pickpocket', 'stealing', 'trapped_chest'].includes(table)) {
        return 'gather';
    }
    return 'bank-artisan';
}

function tableKind(table: string): WorkerKind {
    if (['woodcutting_trees', 'mining_table', 'pickpocket', 'stealing', 'trapped_chest'].includes(table)) {
        return 'gather';
    }
    if (['cooking_generic', 'smithing', 'smelting.struct', 'fletching_table', 'craft_leather_table', 'gem_cutting_table', 'brew_potion.struct', 'runecraft_table'].includes(table)) {
        return 'produce';
    }
    return 'train';
}

function skillerFamily(skill: string, method: string): { family: WorkerFamily; kind: WorkerKind } {
    if (skill === 'agility') return { family: 'agility', kind: 'train' };
    if (skill === 'runecraft') return { family: 'runecraft', kind: 'produce' };
    if (skill === 'magic' && ['npc', 'splash', 'splash-coop'].includes(method)) {
        return { family: 'combat', kind: 'train' };
    }
    if (skill === 'foraging' && ['care', 'miscellania-coffer', 'qol'].includes(method)) {
        return { family: 'bank-artisan', kind: 'train' };
    }
    if (['fishing', 'woodcutting', 'mining', 'thieving', 'foraging'].includes(skill)) {
        return { family: 'gather', kind: method === 'specialist' || method === 'bootstrap55' || method === 'fresh45' || method === 'fly30' ? 'train' : 'gather' };
    }
    return { family: 'bank-artisan', kind: ['cooking', 'smithing', 'fletching', 'crafting', 'herblore'].includes(skill) && method !== 'specialist' && method !== 'order' ? 'produce' : 'train' };
}

function makeIOList(
    debugNames: readonly string[],
    byDebug: ReadonlyMap<string, KnowledgeItem>,
    perUnit = 1,
): { io: ActivityIO[]; map: Record<number, number> } {
    const counts = new Map<number, number>();
    for (const raw of debugNames) {
        const clean = raw.replace(/^cert_/, '');
        const item = byDebug.get(clean);
        if (!item) continue;
        counts.set(item.id, (counts.get(item.id) ?? 0) + perUnit);
    }
    const io: ActivityIO[] = [];
    const map: Record<number, number> = {};
    for (const [itemId, countPerUnit] of counts) {
        io.push({ itemId, countPerUnit });
        map[itemId] = countPerUnit;
    }
    return { io, map };
}

interface SkillerSeed {
    readonly skill: string;
    readonly trainingSkill?: string;
    readonly method: string;
    readonly script: string;
    readonly label: string;
    readonly location?: WorkerTile;
    readonly spotId?: string;
    readonly maxConcurrentAccounts?: number;
    readonly xpPerTick?: number;
    readonly unitsPerTick?: number;
    readonly gpPerTick?: number;
    readonly minBatchUnits?: number;
    readonly requiredLevel?: number;
    readonly requiredSkills?: Readonly<Record<string, number>>;
    readonly requiredQuests?: readonly string[];
    readonly requiredTools?: readonly number[];
    readonly outputs?: readonly { itemId: number; countPerUnit: number }[];
    readonly inputs?: readonly ActivityIO[];
    readonly coinsRequired?: number;
    readonly defaultArgs?: readonly string[];
    readonly defaultEnv?: Readonly<Record<string, string>>;
    readonly combatSurvivability?: CombatSurvivabilityFloor;
    readonly maxSkillLevel?: Readonly<Record<string, number>>;
    // Fields that come from server data, read when the catalog is built and not when this module loads.
    readonly resolve?: () => Partial<SkillerSeed>;
}

// The food step names no food, so the cooker cooks DEFAULT_FOOD_TYPE. The step takes its level and items from the
// same server cook row, so an account below that level gets no food step.
const cookFoodSeed = (): Partial<SkillerSeed> => {
    const rule = foodRule(DEFAULT_FOOD_TYPE);
    return {
        requiredLevel: rule.level,
        inputs: [{ itemId: rule.rawId, countPerUnit: 1 }],
        ...(rule.cookedId !== undefined ? { outputs: [{ itemId: rule.cookedId, countPerUnit: 1 }] } : {}),
    };
};

// A magic step names the inputs of the spell its default arguments cast, one cast per unit,
// so the planner stages them (or drops the step) before a run that would stop on supplies.
const spellInputs = (runes: Readonly<Record<number, number>>): readonly ActivityIO[] =>
    Object.entries(runes).filter(([, n]) => n > 0).map(([id, n]) => ({ itemId: Number(id), countPerUnit: n }));
const itemSpellSeed = (mode: string) => (): Partial<SkillerSeed> => ({ inputs: spellInputs(itemMagicRecipe(mode).inputs) });
const teleportSeed = (name: string) => (): Partial<SkillerSeed> => ({ inputs: spellInputs(nativeTeleport(name).runes) });
const npcSpellSeed = (name: string) => (): Partial<SkillerSeed> => ({ inputs: spellInputs(nativeNpcSpell(name).runes) });
// Bones to Bananas: one unit is one bone, and one cast converts BONES_PER_CAST of them.
const bonesSeed = (): Partial<SkillerSeed> => ({
    inputs: [{ itemId: 526, countPerUnit: 1 }, ...spellInputs(BONES_TO_BANANAS_RUNES).map((io) => ({ ...io, countPerUnit: io.countPerUnit / BONES_PER_CAST }))],
});

const SKILLER_SPECS: readonly SkillerSeed[] = [
    // Fishing
    { skill: 'fishing', method: 'shark', script: 'scripts/aio-skiller.ts', label: 'Harpoon and cook sharks at Catherby', location: HUB_TILES.catherby, spotId: 'catherby-sharks', maxConcurrentAccounts: 6, xpPerTick: 28, unitsPerTick: 0.08, gpPerTick: 4, minBatchUnits: 26, requiredLevel: 76, requiredSkills: { Fishing: 76, Cooking: 80, Hitpoints: 40 }, requiredTools: [311], outputs: [{ itemId: 385, countPerUnit: 1 }] },
    { skill: 'fishing', method: 'cage', script: 'scripts/aio-skiller.ts', label: 'Cage lobsters at Catherby', location: HUB_TILES.catherby, spotId: 'catherby-lobsters', maxConcurrentAccounts: 6, xpPerTick: 45, unitsPerTick: 0.14, gpPerTick: 2.5, minBatchUnits: 27, requiredLevel: 40, outputs: [{ itemId: 377, countPerUnit: 1 }], defaultArgs: ['cage'], defaultEnv: { CAP: '3000' } },
    { skill: 'fishing', method: 'harpoon', script: 'scripts/aio-skiller.ts', label: 'Harpoon tuna/swordfish at Catherby', location: HUB_TILES.catherby, spotId: 'catherby-harpoon', maxConcurrentAccounts: 6, xpPerTick: 42, unitsPerTick: 0.12, gpPerTick: 2, minBatchUnits: 27, requiredLevel: 35, outputs: [{ itemId: 371, countPerUnit: 1 }], defaultArgs: ['harpoon'], defaultEnv: { CAP: '3000' } },
    { skill: 'fishing', method: 'fishcook', script: 'scripts/aio-skiller.ts', label: 'Lumbridge 3-tick fly fishing and cooking', location: HUB_TILES.lumbridge, spotId: 'lumbridge-fly-fish', maxConcurrentAccounts: 6, xpPerTick: 75, unitsPerTick: 0.25, gpPerTick: 0.5, minBatchUnits: 26, requiredLevel: 20, outputs: [{ itemId: 333, countPerUnit: 1 }] },
    { skill: 'fishing', method: 'village', script: 'scripts/aio-skiller.ts', label: 'Barbarian Village fly/bait fishing', location: { x: 3106, z: 3433, level: 0 }, spotId: 'barbarian-fishing', maxConcurrentAccounts: 6, xpPerTick: 65, unitsPerTick: 0.22, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 20, defaultEnv: { METHOD: 'fly', MODE: 'COOK_AND_DROP', TARGET: '100', BATCH: '24', CAP: '3000', RETURN_TICKS: '100', RESERVE: '0' } },
    { skill: 'fishing', method: 'staged', script: 'scripts/aio-skiller.ts', label: 'Staged native fishing profiles', location: HUB_TILES.lumbridge, xpPerTick: 55, unitsPerTick: 0.18, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'fishing', method: 'fly30', script: 'scripts/generated/fishing30.ts', label: 'Fresh account fly fishing to 30', location: HUB_TILES.lumbridge, xpPerTick: 45, unitsPerTick: 0.2, gpPerTick: 0, minBatchUnits: 25, requiredLevel: 1 },
    { skill: 'fishing', method: 'specialist', script: 'scripts/fishing-specialist.ts', label: 'Fishing 1-99 specialist route', location: HUB_TILES.lumbridge, xpPerTick: 165, unitsPerTick: 0.35, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    // Cooking
    { skill: 'cooking', method: 'food', script: 'scripts/aio-skiller.ts', label: 'Cook raw fish at Catherby range', location: HUB_TILES.catherby, xpPerTick: 320, unitsPerTick: 0.22, gpPerTick: 0.5, minBatchUnits: 28, resolve: cookFoodSeed },
    { skill: 'cooking', method: 'stock', script: 'scripts/aio-skiller.ts', label: 'Cook banked raw stock with burn reconciliation', location: HUB_TILES.draynor, xpPerTick: 280, unitsPerTick: 0.2, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    { skill: 'cooking', method: 'wine', script: 'scripts/aio-skiller.ts', label: 'Ferment jugs of wine', location: HUB_TILES.draynor, xpPerTick: 1800, unitsPerTick: 0.4, gpPerTick: -2, minBatchUnits: 14, requiredLevel: 35, outputs: [{ itemId: 1993, countPerUnit: 1 }], inputs: [{ itemId: 1987, countPerUnit: 1 }, { itemId: 1937, countPerUnit: 1 }] },
    { skill: 'cooking', method: 'mixed-wine', script: 'scripts/aio-skiller.ts', label: 'Bank-staged wine fermentation', location: HUB_TILES.draynor, xpPerTick: 1800, unitsPerTick: 0.4, gpPerTick: -2, minBatchUnits: 14, requiredLevel: 35, outputs: [{ itemId: 1993, countPerUnit: 1 }], inputs: [{ itemId: 1987, countPerUnit: 1 }, { itemId: 1937, countPerUnit: 1 }] },
    { skill: 'cooking', method: 'ge-cook', script: 'scripts/aio-skiller.ts', label: 'GE-restocked cooking batch', location: HUB_TILES.varrock_west, xpPerTick: 300, unitsPerTick: 0.22, gpPerTick: -1, minBatchUnits: 28, requiredLevel: 1 },
    { skill: 'cooking', method: 'specialist', script: 'scripts/cooking-specialist.ts', label: 'Cooking 1-99 specialist route', location: HUB_TILES.draynor, xpPerTick: 2400, unitsPerTick: 0.45, gpPerTick: 0, minBatchUnits: 14, requiredLevel: 1 },
    // Woodcutting
    { skill: 'woodcutting', method: 'edgeville', script: 'scripts/aio-skiller.ts', label: 'Edgeville tree/oak/yew woodcutting', location: HUB_TILES.edgeville, spotId: 'edgeville-yews', maxConcurrentAccounts: 4, xpPerTick: 95, unitsPerTick: 0.14, gpPerTick: 2, minBatchUnits: 28, requiredLevel: 15, outputs: [{ itemId: 1521, countPerUnit: 1 }] },
    { skill: 'woodcutting', method: 'yews', script: 'scripts/aio-skiller.ts', label: 'Chop and bank yew logs', location: HUB_TILES.edgeville, spotId: 'edgeville-yews', maxConcurrentAccounts: 4, xpPerTick: 110, unitsPerTick: 0.04, gpPerTick: 6, minBatchUnits: 28, requiredLevel: 60, outputs: [{ itemId: 1515, countPerUnit: 1 }] },
    // woodcutting.ts chops and drops logs at Draynor until Woodcutting 45 (exits with 0 XP at level >= 45).
    // Its Draynor site needs combat 15: the Draynor dark wizards hunt an account of combat 14 or less.
    { skill: 'woodcutting', method: 'fresh45', script: 'scripts/generated/woodcutting.ts', label: 'Fresh woodcutting 1-45 at Draynor', location: HUB_TILES.draynor, spotId: 'draynor-willows', maxConcurrentAccounts: 6, xpPerTick: 140, unitsPerTick: 0.22, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1, maxSkillLevel: { Woodcutting: 45 }, defaultEnv: { WC_SITE: 'draynor' }, combatSurvivability: { minCombatLevel: 15 } },
    { skill: 'woodcutting', method: 'loop', script: 'scripts/aio-skiller.ts', label: 'Continuous woodcutting loop', location: HUB_TILES.draynor, xpPerTick: 100, unitsPerTick: 0.16, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    { skill: 'woodcutting', method: 'specialist', script: 'scripts/woodcutting-specialist.ts', label: 'Woodcutting 1-99 specialist route', location: HUB_TILES.draynor, xpPerTick: 370, unitsPerTick: 0.3, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    // Firemaking
    { skill: 'firemaking', method: 'order', script: 'scripts/aio-skiller.ts', label: 'Line firemaking from banked logs', location: HUB_TILES.draynor, xpPerTick: 500, unitsPerTick: 0.22, gpPerTick: -2, minBatchUnits: 27, requiredLevel: 1, inputs: [{ itemId: 1511, countPerUnit: 1 }] },
    { skill: 'firemaking', method: 'line', script: 'scripts/aio-skiller.ts', label: 'Runner line firemaking with helpers', location: HUB_TILES.draynor, xpPerTick: 750, unitsPerTick: 0.25, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'firemaking', method: 'ge', script: 'scripts/aio-skiller.ts', label: 'GE-supplied firemaking batch', location: HUB_TILES.varrock_west, xpPerTick: 500, unitsPerTick: 0.22, gpPerTick: -2, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'firemaking', method: 'specialist', script: 'scripts/firemaking-specialist.ts', label: 'Firemaking 1-99 specialist route', location: HUB_TILES.lumbridge, xpPerTick: 1200, unitsPerTick: 0.25, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'firemaking', method: 'jogre', script: 'scripts/firemaking-jogre.ts', label: 'Firemaking 1-99 specialist route with Jogre bones', location: HUB_TILES.lumbridge, xpPerTick: 1650, unitsPerTick: 0.25, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    // Fletching
    // The arrows route makes headless arrows (MODE=headless, fletching.ts runHeadless). The worker keeps 100 shafts
    // and 100 feathers in the bank, so each input names that reserve and the plan stages the batch plus the reserve.
    { skill: 'fletching', method: 'arrows', script: 'scripts/aio-skiller.ts', label: 'Fletch headless arrows from banked shafts and feathers', location: HUB_TILES.draynor, xpPerTick: 950, unitsPerTick: 1.5, gpPerTick: -1, minBatchUnits: 150, requiredLevel: 1, outputs: [{ itemId: 53, countPerUnit: 1 }], inputs: [{ itemId: 52, countPerUnit: 1, reserve: 100, minInputSurplus: 15 }, { itemId: 314, countPerUnit: 1, reserve: 100, minInputSurplus: 15 }], defaultEnv: { MODE: 'headless', SHAFT_RESERVE: '100', FEATHER_RESERVE: '100' } },
    { skill: 'fletching', method: 'shafts', script: 'scripts/aio-skiller.ts', label: 'Fletch arrow shafts from banked logs', location: HUB_TILES.draynor, xpPerTick: 120, unitsPerTick: 3.5, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1, outputs: [{ itemId: 52, countPerUnit: 15 }], inputs: [{ itemId: 1511, countPerUnit: 1 }], defaultEnv: { MODE: 'shafts' } },
    { skill: 'fletching', method: 'worker', script: 'scripts/aio-skiller.ts', label: 'Fletch shortbows and longbows', location: HUB_TILES.draynor, xpPerTick: 480, unitsPerTick: 0.25, gpPerTick: 1, minBatchUnits: 27, requiredLevel: 5 },
    { skill: 'fletching', method: 'specialist', script: 'scripts/fletching-specialist.ts', label: 'Fletching 1-99 specialist route', location: HUB_TILES.lumbridge, xpPerTick: 1800, unitsPerTick: 2.5, gpPerTick: 0, minBatchUnits: 150, requiredLevel: 1 },
    // Mining
    { skill: 'mining', method: 'ore', script: 'scripts/aio-skiller.ts', label: 'Mine and bank ores at Varrock mine', location: { x: 3286, z: 3368, level: 0 }, spotId: 'varrock-se-mine', maxConcurrentAccounts: 4, xpPerTick: 65, unitsPerTick: 0.14, gpPerTick: 3, minBatchUnits: 27, requiredLevel: 1, outputs: [{ itemId: 440, countPerUnit: 1 }] },
    { skill: 'mining', method: 'essence', script: 'scripts/aio-skiller.ts', label: 'Mine and bank Rune essence at Varrock', location: HUB_TILES.varrock_east, spotId: 'essence-mine', maxConcurrentAccounts: 8, xpPerTick: 35, unitsPerTick: 0.28, gpPerTick: 3, minBatchUnits: 27, requiredLevel: 1, outputs: [{ itemId: 1436, countPerUnit: 1 }] },
    { skill: 'mining', method: 'at-site', script: 'scripts/aio-skiller.ts', label: 'Staged at-site rock mining', location: { x: 3286, z: 3368, level: 0 }, xpPerTick: 95, unitsPerTick: 0.18, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 15, defaultArgs: ['iron_rock_table', '200', '3000'] },
    { skill: 'mining', method: 'drop', script: 'scripts/aio-skiller.ts', label: 'Power-mine and drop ore', location: { x: 3286, z: 3368, level: 0 }, spotId: 'varrock-se-mine', maxConcurrentAccounts: 4, xpPerTick: 140, unitsPerTick: 0.2, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 15, defaultArgs: ['iron_rock_table', '200', '3000'] },
    { skill: 'mining', method: 'progressive', script: 'scripts/aio-skiller.ts', label: 'Progressive level-unlocked mining', location: { x: 3286, z: 3368, level: 0 }, xpPerTick: 110, unitsPerTick: 0.16, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    { skill: 'mining', method: 'loot', script: 'scripts/aio-skiller.ts', label: 'Pick up visible ground items with loot policy', location: { x: 3286, z: 3368, level: 0 }, xpPerTick: 0, unitsPerTick: 0.14, gpPerTick: 3, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'mining', method: 'lava-maze', script: 'scripts/aio-skiller.ts', label: 'Wilderness Lava Maze runite ore mining', location: HUB_TILES.edgeville, spotId: 'lava-maze-runite', maxConcurrentAccounts: 2, xpPerTick: 45, unitsPerTick: 0.015, gpPerTick: 18, minBatchUnits: 5, requiredLevel: 85, outputs: [{ itemId: 451, countPerUnit: 1 }] },
    { skill: 'mining', method: 'specialist', script: 'scripts/mining-specialist.ts', label: 'Mining 1-99 specialist route', location: HUB_TILES.ardougne_south, xpPerTick: 240, unitsPerTick: 0.3, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    // Smithing
    { skill: 'smithing', method: 'smelt', script: 'scripts/aio-skiller.ts', label: 'Smelt bars at Al Kharid furnace', location: HUB_TILES.alkharid, xpPerTick: 120, unitsPerTick: 0.16, gpPerTick: 2, minBatchUnits: 14, requiredLevel: 30, outputs: [{ itemId: 2353, countPerUnit: 1 }], inputs: [{ itemId: 440, countPerUnit: 1 }, { itemId: 453, countPerUnit: 2 }] },
    { skill: 'smithing', method: 'cannonballs', script: 'scripts/aio-skiller.ts', label: 'Smelt steel bars into cannonballs', location: HUB_TILES.alkharid, xpPerTick: 75, unitsPerTick: 0.4, gpPerTick: 4, minBatchUnits: 27, requiredLevel: 35, requiredQuests: ['dwarfcannon'], outputs: [{ itemId: 2, countPerUnit: 4 }], inputs: [{ itemId: 2353, countPerUnit: 1 }] },
    { skill: 'smithing', method: 'specialist', script: 'scripts/smithing-specialist.ts', label: 'Smithing 1-99 specialist route', location: HUB_TILES.varrock_west, xpPerTick: 950, unitsPerTick: 0.28, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    // Crafting
    { skill: 'crafting', method: 'bowstrings', script: 'scripts/aio-skiller.ts', label: 'Spin flax into bowstrings at Seers wheel', location: HUB_TILES.seers, xpPerTick: 65, unitsPerTick: 0.18, gpPerTick: 4, minBatchUnits: 28, requiredLevel: 10, outputs: [{ itemId: 1777, countPerUnit: 1 }], inputs: [{ itemId: 1779, countPerUnit: 1 }] },
    { skill: 'crafting', method: 'jewellery', script: 'scripts/aio-skiller.ts', label: 'Craft jewellery at furnace', location: HUB_TILES.alkharid, xpPerTick: 160, unitsPerTick: 0.2, gpPerTick: 2, minBatchUnits: 14, requiredLevel: 5 },
    { skill: 'crafting', method: 'jewellery-trip', script: 'scripts/aio-skiller.ts', label: 'Bank-to-furnace jewellery crafting trip', location: HUB_TILES.alkharid, xpPerTick: 160, unitsPerTick: 0.2, gpPerTick: 2, minBatchUnits: 14, requiredLevel: 5 },
    { skill: 'crafting', method: 'legacy-jewelry', script: 'scripts/aio-skiller.ts', label: 'Gem cutting at Al Kharid bank', location: HUB_TILES.alkharid, xpPerTick: 450, unitsPerTick: 0.35, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 20 },
    { skill: 'crafting', method: 'glass', script: 'scripts/aio-skiller.ts', label: 'Smelt and blow molten glass', location: HUB_TILES.varrock_west, xpPerTick: 240, unitsPerTick: 0.18, gpPerTick: 1, minBatchUnits: 14, requiredLevel: 46 },
    { skill: 'crafting', method: 'tanning', script: 'scripts/aio-skiller.ts', label: 'Tan cowhides and dragonhides at Al Kharid', location: HUB_TILES.alkharid, xpPerTick: 0, unitsPerTick: 0.28, gpPerTick: 3, minBatchUnits: 27, requiredLevel: 1, outputs: [{ itemId: 1741, countPerUnit: 1 }], inputs: [{ itemId: 1739, countPerUnit: 1 }] },
    { skill: 'crafting', method: 'black-dhide-sets', script: 'scripts/aio-skiller.ts', label: 'Tan black dhide and craft full sets', location: HUB_TILES.alkharid, xpPerTick: 520, unitsPerTick: 0.04, gpPerTick: 5, minBatchUnits: 5, requiredLevel: 84, requiredTools: [1733], coinsRequired: 120, inputs: [{ itemId: 1747, countPerUnit: 6 }], outputs: [{ itemId: 2503, countPerUnit: 1 }, { itemId: 2497, countPerUnit: 1 }, { itemId: 2491, countPerUnit: 1 }] },
    { skill: 'crafting', method: 'soften-clay', script: 'scripts/aio-skiller.ts', label: 'Soften clay with water sources', location: HUB_TILES.varrock_west, xpPerTick: 0, unitsPerTick: 0.3, gpPerTick: 2, minBatchUnits: 14, requiredLevel: 1, outputs: [{ itemId: 1761, countPerUnit: 1 }], inputs: [{ itemId: 434, countPerUnit: 1 }] },
    { skill: 'crafting', method: 'inventory', script: 'scripts/aio-skiller.ts', label: 'Bank-staged inventory crafting (gems/leather/staves)', location: HUB_TILES.draynor, xpPerTick: 650, unitsPerTick: 0.35, gpPerTick: -2, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'crafting', method: 'progressive', script: 'scripts/aio-skiller.ts', label: 'Progressive inventory crafting', location: HUB_TILES.draynor, xpPerTick: 320, unitsPerTick: 0.28, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    { skill: 'crafting', method: 'specialist', script: 'scripts/crafting-specialist.ts', label: 'Crafting 1-99 specialist route', location: HUB_TILES.draynor, xpPerTick: 2400, unitsPerTick: 0.8, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    // Herblore
    { skill: 'herblore', method: 'potions', script: 'scripts/aio-skiller.ts', label: 'Clean herbs and brew finished potions', location: HUB_TILES.draynor, xpPerTick: 550, unitsPerTick: 0.28, gpPerTick: 0, minBatchUnits: 14, requiredLevel: 3, requiredQuests: ['druid'] },
    { skill: 'herblore', method: 'meats', script: 'scripts/aio-skiller.ts', label: 'Prepare meats for Druidic Ritual', location: HUB_TILES.draynor, xpPerTick: 0, unitsPerTick: 0.02, gpPerTick: 0, minBatchUnits: 1, requiredLevel: 1 },
    { skill: 'herblore', method: 'specialist', script: 'scripts/herblore-specialist.ts', label: 'Herblore 1-99 specialist route', location: HUB_TILES.edgeville, xpPerTick: 1500, unitsPerTick: 0.5, gpPerTick: 0, minBatchUnits: 14, requiredLevel: 1 },
    // Runecraft
    { skill: 'runecraft', method: 'bank-craft', script: 'scripts/aio-skiller.ts', label: 'Craft banked essence at best unlocked altar', location: HUB_TILES.falador_east, xpPerTick: 48, unitsPerTick: 0.16, gpPerTick: 4, minBatchUnits: 27, requiredLevel: 1, requiredQuests: ['runemysteries'], inputs: [{ itemId: 1436, countPerUnit: 1 }] },
    { skill: 'runecraft', method: 'nature', script: 'scripts/aio-skiller.ts', label: 'Shilo Village Nature altar trips', location: { x: 2852, z: 2955, level: 0 }, xpPerTick: 55, unitsPerTick: 0.12, gpPerTick: 12, minBatchUnits: 27, requiredLevel: 44, requiredQuests: ['runemysteries', 'zombiequeen'], outputs: [{ itemId: 561, countPerUnit: 1 }], inputs: [{ itemId: 1436, countPerUnit: 1 }] },
    { skill: 'runecraft', method: 'supply', script: 'scripts/aio-skiller.ts', label: 'Fresh Rune Mysteries + essence + air craft', location: HUB_TILES.varrock_east, xpPerTick: 30, unitsPerTick: 0.15, gpPerTick: 3, minBatchUnits: 27, requiredLevel: 1, maxSkillLevel: { Runecraft: 20 }, outputs: [{ itemId: 556, countPerUnit: 1 }] },
    { skill: 'runecraft', method: 'air', script: 'scripts/aio-skiller.ts', label: 'Direct Air altar runecrafting', location: { x: 2983, z: 3291, level: 0 }, xpPerTick: 177.6, unitsPerTick: 1.4, gpPerTick: 5, minBatchUnits: 27, requiredLevel: 1, outputs: [{ itemId: 556, countPerUnit: 1 }], inputs: [{ itemId: 1436, countPerUnit: 1 }] },
    { skill: 'runecraft', method: 'specialist', script: 'scripts/runecraft-specialist.ts', label: 'Runecraft 1-99 specialist route', location: HUB_TILES.falador_east, xpPerTick: 900, unitsPerTick: 4.5, gpPerTick: 0, minBatchUnits: 27, requiredLevel: 1 },
    // Magic
    { skill: 'magic', method: 'order', script: 'scripts/magic-order.ts', label: 'Magic teleport and enchantment training order', location: HUB_TILES.varrock_west, xpPerTick: 95, unitsPerTick: 0.25, gpPerTick: -4, minBatchUnits: 25, requiredLevel: 1, coinsRequired: 300, defaultEnv: { TARGET_LEVEL: '55', CAP: '3000' } },
    { skill: 'magic', method: 'items', script: 'scripts/aio-skiller.ts', label: 'Alch, Superheat, and Jewellery Enchanting', location: HUB_TILES.draynor, xpPerTick: 325, unitsPerTick: 0.25, gpPerTick: -2, minBatchUnits: 25, requiredLevel: 7, defaultArgs: ['enchant:sapphire_ring', '-', '50', '1200'], resolve: itemSpellSeed('enchant:sapphire_ring') },
    { skill: 'magic', method: 'npc', script: 'scripts/aio-skiller.ts', label: 'Combat/curse spell casting on NPCs', location: HUB_TILES.lumbridge, xpPerTick: 75, unitsPerTick: 0.25, gpPerTick: -1, minBatchUnits: 25, requiredLevel: 1 },
    { skill: 'magic', method: 'teleport', script: 'scripts/aio-skiller.ts', label: 'Repeated teleport spell training', location: HUB_TILES.varrock_west, xpPerTick: 310, unitsPerTick: 0.25, gpPerTick: -5, minBatchUnits: 25, requiredLevel: 25, defaultArgs: ['varrock', '50', '1200'], resolve: teleportSeed('varrock') },
    { skill: 'magic', method: 'trip', script: 'scripts/aio-skiller.ts', label: 'Bank-staged magic training trip', location: HUB_TILES.varrock_west, xpPerTick: 290, unitsPerTick: 0.22, gpPerTick: -4, minBatchUnits: 25, requiredLevel: 25 },
    { skill: 'magic', method: 'orbs', script: 'scripts/aio-skiller.ts', label: 'Bank-to-obelisk orb charging trip', location: HUB_TILES.varrock_west, xpPerTick: 160, unitsPerTick: 0.08, gpPerTick: 8, minBatchUnits: 27, requiredLevel: 56, defaultArgs: ['water', '27', '3000'], defaultEnv: { ORB_TRIP: '1' } },
    { skill: 'magic', method: 'orbs-at-site', script: 'scripts/aio-skiller.ts', label: 'At-obelisk orb charging batch', location: HUB_TILES.catherby, xpPerTick: 250, unitsPerTick: 0.22, gpPerTick: 10, minBatchUnits: 27, requiredLevel: 56, defaultArgs: ['water', '27', '1200'] },
    { skill: 'magic', method: 'bones', script: 'scripts/aio-skiller.ts', label: 'Bones to Bananas conversion', location: HUB_TILES.draynor, xpPerTick: 150, unitsPerTick: 0.25, gpPerTick: -1, minBatchUnits: 25, requiredLevel: 15, resolve: bonesSeed },
    { skill: 'magic', trainingSkill: 'Runecraft', method: 'earth-production', script: 'scripts/aio-skiller.ts', label: 'Earth rune production for magic/superheat', location: HUB_TILES.varrock_east, spotId: 'earth-altar', maxConcurrentAccounts: 4, xpPerTick: 32, unitsPerTick: 0.2, gpPerTick: 2, minBatchUnits: 27, requiredSkills: { Runecraft: 9 }, requiredQuests: ['runemysteries'], requiredTools: [1440], inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 557, countPerUnit: 1 }], defaultArgs: ['craft', '2000'] },
    { skill: 'magic', method: 'alch-train', script: 'scripts/aio-skiller.ts', label: 'Low/High Alchemy bank training at Ardougne', location: HUB_TILES.ardougne_north, xpPerTick: 325, unitsPerTick: 0.2, gpPerTick: -2, minBatchUnits: 50, requiredLevel: 21, defaultArgs: ['55', '3000'], inputs: [{ itemId: 561, countPerUnit: 1 }, { itemId: 314, countPerUnit: 1 }, { itemId: 554, countPerUnit: 5, unlessOwned: [1387, 1393, 1401] }] },
    { skill: 'magic', method: 'splash', script: 'scripts/aio-skiller.ts', label: 'Curse splash over Ardougne cow fence', location: HUB_TILES.ardougne_south, spotId: 'ardougne-cows', maxConcurrentAccounts: 6, xpPerTick: 145, unitsPerTick: 0.2, gpPerTick: -1, minBatchUnits: 50, requiredLevel: 19, defaultArgs: ['55', '3000'], resolve: npcSpellSeed('curse') },
    { skill: 'magic', method: 'splash-coop', script: 'scripts/aio-skiller.ts', label: 'Lumbridge chicken coop Wind Strike/Confuse splash', location: HUB_TILES.lumbridge, spotId: 'lumbridge-coop', maxConcurrentAccounts: 4, xpPerTick: 110, unitsPerTick: 0.2, gpPerTick: -1, minBatchUnits: 50, requiredLevel: 1, defaultArgs: ['19', '3000'], defaultEnv: { SPLASH_SITE: 'coop' }, resolve: npcSpellSeed('wind_strike') },
    { skill: 'magic', method: 'specialist', script: 'scripts/magic-specialist.ts', label: 'Magic 1-99 specialist route', location: HUB_TILES.varrock_west, xpPerTick: 1400, unitsPerTick: 0.6, gpPerTick: 0, minBatchUnits: 50, requiredLevel: 1 },
    // Prayer
    { skill: 'prayer', method: 'bury', script: 'scripts/aio-skiller.ts', label: 'Bury banked bones for Prayer XP', location: HUB_TILES.varrock_west, xpPerTick: 600, unitsPerTick: 0.45, gpPerTick: -10, minBatchUnits: 28, requiredLevel: 1, inputs: [{ itemId: 536, countPerUnit: 1, reserve: 6 }], defaultEnv: { BONE_ID: '536' } },
    { skill: 'prayer', method: 'flick', script: 'scripts/aio-skiller.ts', label: '1-tick prayer flicking upkeep', location: HUB_TILES.ardougne_south, xpPerTick: 0, unitsPerTick: 0.5, gpPerTick: 0, minBatchUnits: 10, requiredLevel: 43 },
    { skill: 'prayer', method: 'specialist', script: 'scripts/prayer-specialist.ts', label: 'Prayer 1-99 specialist route', location: HUB_TILES.draynor, xpPerTick: 1800, unitsPerTick: 0.5, gpPerTick: 0, minBatchUnits: 28, requiredLevel: 1 },
    // Agility
    { skill: 'agility', method: 'order', script: 'scripts/aio-skiller.ts', label: 'Gnome/Barbarian/Wilderness agility courses', location: { x: 2474, z: 3438, level: 0 }, spotId: 'agility-courses', maxConcurrentAccounts: 10, xpPerTick: 48, unitsPerTick: 0.015, gpPerTick: 0, minBatchUnits: 10, requiredLevel: 1, defaultEnv: { TARGET_LEVEL: '99' } },
    { skill: 'agility', method: 'specialist', script: 'scripts/agility-specialist.ts', label: 'Agility 1-99 specialist route', location: HUB_TILES.alkharid, xpPerTick: 195, unitsPerTick: 0.016, gpPerTick: 0, minBatchUnits: 10, requiredLevel: 1 },
    // Thieving
    { skill: 'thieving', method: 'knights', script: 'scripts/aio-skiller.ts', label: 'Pickpocket Knights of Ardougne for coins', location: HUB_TILES.ardougne_market, spotId: 'ardougne-knights', maxConcurrentAccounts: 6, xpPerTick: 206.9, unitsPerTick: 0.14, gpPerTick: 17.5, minBatchUnits: 50, requiredLevel: 55, outputs: [{ itemId: 995, countPerUnit: 50 }] },
    { skill: 'thieving', method: 'knights-stable', script: 'scripts/aio-skiller.ts', label: 'Bounded Ardougne knight pickpocketing', location: HUB_TILES.ardougne_market, spotId: 'ardougne-knights', maxConcurrentAccounts: 6, xpPerTick: 200, unitsPerTick: 0.14, gpPerTick: 15, minBatchUnits: 50, requiredLevel: 55, outputs: [{ itemId: 995, countPerUnit: 50 }] },
    { skill: 'thieving', method: 'stun-base', script: 'scripts/measure/stun-guest.ts', label: 'Ardougne knights baseline', location: HUB_TILES.ardougne_market, spotId: 'ardougne-knights', maxConcurrentAccounts: 6, xpPerTick: 206.9, unitsPerTick: 0.14, gpPerTick: 17, minBatchUnits: 50, requiredLevel: 55 },
    { skill: 'thieving', method: 'stun-bury', script: 'scripts/measure/stun-guest.ts', label: 'Ardougne knights + bone bury in stun', location: HUB_TILES.ardougne_market, spotId: 'ardougne-knights', maxConcurrentAccounts: 6, xpPerTick: 215, unitsPerTick: 0.14, gpPerTick: 16, minBatchUnits: 50, requiredLevel: 55 },
    { skill: 'thieving', method: 'stun-enchant', script: 'scripts/measure/stun-guest.ts', label: 'Ardougne knights + enchant in stun', location: HUB_TILES.ardougne_market, spotId: 'ardougne-knights', maxConcurrentAccounts: 6, xpPerTick: 230, unitsPerTick: 0.14, gpPerTick: 15, minBatchUnits: 50, requiredLevel: 55 },
    { skill: 'thieving', method: 'bootstrap55', script: 'scripts/generated/thieving60.ts', label: 'Fresh Thieving Men->Cake->Guards->Knights to 55/60', location: HUB_TILES.ardougne_market, xpPerTick: 75, unitsPerTick: 0.16, gpPerTick: 4, minBatchUnits: 40, requiredLevel: 1 },
    { skill: 'thieving', method: 'pickpocket', script: 'scripts/aio-skiller.ts', label: 'Bank-staged NPC pickpocket trip', location: HUB_TILES.edgeville, xpPerTick: 35, unitsPerTick: 0.18, gpPerTick: 1, minBatchUnits: 30, requiredLevel: 1 },
    { skill: 'thieving', method: 'pickpocket-at-site', script: 'scripts/aio-skiller.ts', label: 'At-site NPC pickpocketing', location: HUB_TILES.lumbridge, xpPerTick: 25, unitsPerTick: 0.2, gpPerTick: 0.8, minBatchUnits: 30, requiredLevel: 1 },
    { skill: 'thieving', method: 'stalls', script: 'scripts/aio-skiller.ts', label: 'Steal from Baker/Silk/Fur/Silver/Spice/Gem stalls', location: HUB_TILES.ardougne_market, spotId: 'ardougne-stalls', maxConcurrentAccounts: 4, xpPerTick: 45, unitsPerTick: 0.16, gpPerTick: 2, minBatchUnits: 28, requiredLevel: 5, outputs: [{ itemId: 1891, countPerUnit: 1 }], defaultArgs: ['stealing_bakery_stall', '28', '600'] },
    { skill: 'thieving', method: 'blood-chest', script: 'scripts/aio-skiller.ts', label: 'Ardougne Chaos Druid Tower blood rune chest', location: { x: 2584, z: 3337, level: 0 }, spotId: 'blood-chest', maxConcurrentAccounts: 2, xpPerTick: 25, unitsPerTick: 0.02, gpPerTick: 12, minBatchUnits: 6, requiredLevel: 59, outputs: [{ itemId: 565, countPerUnit: 2 }] },
    { skill: 'thieving', method: 'nature-chest', script: 'scripts/aio-skiller.ts', label: 'East Ardougne nature rune chest', location: { x: 2671, z: 3301, level: 1 }, spotId: 'nature-chest', maxConcurrentAccounts: 2, xpPerTick: 15, unitsPerTick: 0.04, gpPerTick: 6, minBatchUnits: 10, requiredLevel: 28, outputs: [{ itemId: 561, countPerUnit: 1 }] },
    { skill: 'thieving', method: 'specialist', script: 'scripts/thieving-specialist.ts', label: 'Thieving 1-99 specialist route', location: HUB_TILES.ardougne_market, xpPerTick: 680, unitsPerTick: 0.35, gpPerTick: 12, minBatchUnits: 50, requiredLevel: 1 },
    // Foraging
    { skill: 'foraging', method: 'flax', script: 'scripts/aio-skiller.ts', label: 'Pick and bank flax at Seers Village', location: HUB_TILES.seers, spotId: 'seers-flax', maxConcurrentAccounts: 6, xpPerTick: 0, unitsPerTick: 0.25, gpPerTick: 3, minBatchUnits: 28, requiredLevel: 1, outputs: [{ itemId: 1779, countPerUnit: 1 }] },
    { skill: 'foraging', method: 'wool', script: 'scripts/aio-skiller.ts', label: 'Shear sheep and spin wool at Lumbridge', location: HUB_TILES.lumbridge, xpPerTick: 15, unitsPerTick: 0.12, gpPerTick: 2, minBatchUnits: 27, requiredLevel: 1, outputs: [{ itemId: 1759, countPerUnit: 1 }] },
    { skill: 'foraging', method: 'feathers', script: 'scripts/aio-skiller.ts', label: 'Collect feathers at chicken pens', location: HUB_TILES.lumbridge, spotId: 'lumbridge-chickens', maxConcurrentAccounts: 2, xpPerTick: 0, unitsPerTick: 0.4, gpPerTick: 1, minBatchUnits: 50, requiredLevel: 1, outputs: [{ itemId: 314, countPerUnit: 1 }] },
    { skill: 'foraging', method: 'spawn', script: 'scripts/aio-skiller.ts', label: 'Collect ground item spawns and bank', location: HUB_TILES.edgeville, xpPerTick: 0, unitsPerTick: 0.08, gpPerTick: 2, minBatchUnits: 10, requiredLevel: 1 },
    { skill: 'foraging', method: 'grapes', script: 'scripts/aio-skiller.ts', label: 'Collect grapes for wine making', location: HUB_TILES.varrock_west, xpPerTick: 0, unitsPerTick: 0.08, gpPerTick: 4, minBatchUnits: 20, requiredSkills: { Cooking: 32 }, requiredTools: [1949], outputs: [{ itemId: 1987, countPerUnit: 1 }] },
    { skill: 'foraging', method: 'care', script: 'scripts/aio-skiller.ts', label: 'Kitten care / Miscellania / Druid pouch', location: HUB_TILES.lumbridge, xpPerTick: 0, unitsPerTick: 0.05, gpPerTick: 0, minBatchUnits: 1, requiredLevel: 1, defaultArgs: ['feed', '1', '80'] },
    { skill: 'foraging', method: 'miscellania-coffer', script: 'scripts/aio-skiller.ts', label: 'Manage Miscellania coffer and approval', location: { x: 2500, z: 3857, level: 1 }, xpPerTick: 0, unitsPerTick: 0.02, gpPerTick: 0, minBatchUnits: 1, requiredLevel: 1, defaultArgs: ['1000', '200'] },
    { skill: 'foraging', method: 'qol', script: 'scripts/aio-skiller.ts', label: 'Cannon refill / prayer hold / drop helper', location: HUB_TILES.lumbridge, xpPerTick: 0, unitsPerTick: 0.2, gpPerTick: 0, minBatchUnits: 1, requiredLevel: 1, defaultArgs: ['prayer', '0', '10', '40'] },
    { skill: 'foraging', method: 'crystal-chest', script: 'scripts/aio-skiller.ts', label: 'Open Taverley crystal chests from Falador West', location: HUB_TILES.falador_west, xpPerTick: 0, unitsPerTick: 0.02, gpPerTick: 10, minBatchUnits: 1, requiredLevel: 1, outputs: [{ itemId: 1631, countPerUnit: 1 }], inputs: [{ itemId: 989, countPerUnit: 1 }] },
];

// The druid, unicorn, wizard and giant floors name their NPCs (threatNpcIds): the combat admission
// (packages/core/src/combat-admission.ts) refuses an account that their max hit can kill before it eats or leaves.
// The druid, unicorn and wizard floors count and stage only shark and lobster. The generic combat bank step
// (packages/workers/src/combat/melee-gather.ts runGenericCombatSession) withdraws the highest heal first, and 5 pieces
// of a low-heal fish do not keep a weak account alive. The Hill Giant runner (GIANT_SITE) withdraws only shark.
const GENERIC_COMBAT_FOOD_IDS: readonly number[] = [385, 379];
const SHARK_ONLY_FOOD_IDS: readonly number[] = [385];

// The cow runner (melee-gather.ts runCows) takes trout from the bank at the start and refuses the fight without
// COW_FOOD_HP (14) of food: 2 trout. The cow floor stages them.
const COW_FOOD_IDS: readonly number[] = [333];
const COW_TROUT_PIECES = 2;

// Fighter and boss targets with no brain combatSurvivability floor. packages/brain/test/catalog-survivability.test.ts
// fails on any other fighter or boss row without a floor. Chickens hit 0 or 1. The Ranged workers (workers/src/combat/ranged.ts)
// withdraw only trout or salmon and refuse without them, so a brain food floor would stage food that they never take.
// The imp and chompy runners take no bank food. The starter, loot and specialist routes own their food and targets.
// The Fishing Trawler is not a fight.
export const COMBAT_FLOOR_EXEMPT_TARGETS: ReadonlySet<string> = new Set([
    'chicken',
    'imp',
    'chompy',
    'chompy-at-site',
    'ranged',
    'ranged-gather',
    'ranged-starter',
    'loot-trip',
    'ranged-specialist',
    'attack-specialist',
    'specialist-hp',
    'specialist-strength',
    'specialist-defence',
    'boss-trawler',
    'boss-trawler-at-site',
]);

interface FighterSeed {
    readonly target: string;
    readonly mode?: string;
    readonly script: string;
    readonly label: string;
    readonly location: WorkerTile;
    readonly spotId?: string;
    readonly maxConcurrentAccounts?: number;
    readonly skill: string;
    readonly skills: readonly string[];
    readonly xpPerTick: number;
    readonly unitsPerTick: number;
    readonly gpPerTick: number;
    readonly minBatchUnits: number;
    readonly riskPerHour?: number;
    readonly requiredSkills?: Readonly<Record<string, number>>;
    readonly requiredQuests?: readonly string[];
    readonly combatSurvivability?: CombatSurvivabilityFloor;
    readonly inputs?: readonly ActivityIO[];
    readonly outputs?: readonly { itemId: number; countPerUnit: number }[];
    readonly defaultEnv?: Readonly<Record<string, string>>;
    readonly startArea?: StartArea;
    readonly maxSkillXp?: Readonly<Record<string, number>>;
    // Items that the worker needs in the pack at its start (includeBank false) or owned (bank and pack).
    readonly kit?: readonly { itemId: number; count: number; includeBank?: boolean }[];
    // The tile in startArea that a stage step walks to (brain/src/stage.ts), with the pack kit taken from the bank.
    readonly startTile?: WorkerTile;
}

// The Tutorial Island box of freshRangedStart (packages/workers/src/combat/ranged.ts).
export const TUTORIAL_ISLAND_AREA: StartArea = { level: 0, x0: 3070, x1: 3160, z0: 3050, z1: 3130 };

const FIGHTER_SPECS: readonly FighterSeed[] = [
    { target: 'chicken', script: 'scripts/aio-fighter.ts', label: 'Train melee on Lumbridge/Ardougne chickens', location: HUB_TILES.draynor, spotId: 'chickens', maxConcurrentAccounts: 6, skill: 'Strength', skills: ['Strength'], xpPerTick: 38, unitsPerTick: 0.14, gpPerTick: 0, minBatchUnits: 20, defaultEnv: { TRAIN_BANK: 'draynor', TRAIN_SKILL: 'Strength', TARGET_LEVEL: '30', TRAIN_COMBAT: '13', CAP: '3000' }, outputs: [{ itemId: 314, countPerUnit: 5 }, { itemId: 526, countPerUnit: 1 }] },
    { target: 'cow', script: 'scripts/aio-fighter.ts', label: 'Fight Ardougne cows for melee XP and cowhides', location: HUB_TILES.ardougne_south, spotId: 'ardougne-cows', maxConcurrentAccounts: 6, skill: 'Strength', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 52, unitsPerTick: 0.12, gpPerTick: 2.5, minBatchUnits: 25, combatSurvivability: { minFoodCount: COW_TROUT_PIECES, foodIds: COW_FOOD_IDS, threatNpcIds: [81] }, outputs: [{ itemId: 1739, countPerUnit: 1 }, { itemId: 2132, countPerUnit: 1 }, { itemId: 526, countPerUnit: 1 }] },
    { target: 'druid', script: 'scripts/aio-fighter.ts', label: 'Fight Chaos Druids for herbs, runes, and vials', location: HUB_TILES.edgeville, spotId: 'chaos-druids', maxConcurrentAccounts: 4, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 68, unitsPerTick: 0.08, gpPerTick: 7, minBatchUnits: 20, riskPerHour: 0.05, combatSurvivability: { minHitpoints: 20, minFoodCount: 5, foodIds: GENERIC_COMBAT_FOOD_IDS, threatNpcIds: [181] }, outputs: [{ itemId: 207, countPerUnit: 1 }, { itemId: 201, countPerUnit: 0.25 }, { itemId: 209, countPerUnit: 0.25 }, { itemId: 213, countPerUnit: 0.25 }, { itemId: 215, countPerUnit: 0.2 }, { itemId: 217, countPerUnit: 0.2 }, { itemId: 231, countPerUnit: 1 / 128 }, { itemId: 563, countPerUnit: 14 / 128 }, { itemId: 561, countPerUnit: 3 / 128 }, { itemId: 1623, countPerUnit: 0.05 }, { itemId: 1621, countPerUnit: 0.03 }, { itemId: 1619, countPerUnit: 0.02 }, { itemId: 1617, countPerUnit: 0.01 }, { itemId: 985, countPerUnit: 0.01 }, { itemId: 987, countPerUnit: 0.01 }] },
    // Chaos druids for strict Herblore (research/combat-measure.md 'Herb sources'). Units are kills: Yanille 114-118 kills
    // in 2,002 ticks from its bank, the room door picked each trip (Thieving 82, a lockpick kept in the pack); Edgeville
    // 49-72 in 2,000 ticks past the Wilderness gate.
    { target: 'yanille-druids', mode: 'yanille_druid', script: 'scripts/aio-fighter.ts', label: 'Fight the Yanille dungeon Chaos Druids (lockpick door) for herbs', location: HUB_TILES.yanille, spotId: 'yanille-druids', maxConcurrentAccounts: 2, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 68, unitsPerTick: 0.058, gpPerTick: 7, minBatchUnits: 20, requiredSkills: { Thieving: 82 }, kit: [{ itemId: 1523, count: 1 }], combatSurvivability: { minHitpoints: 20, minFoodCount: 5, foodIds: GENERIC_COMBAT_FOOD_IDS, threatNpcIds: [181] }, outputs: [{ itemId: 199, countPerUnit: 0.1113 }, { itemId: 201, countPerUnit: 0.0834 }, { itemId: 203, countPerUnit: 0.0626 }, { itemId: 205, countPerUnit: 0.0487 }, { itemId: 207, countPerUnit: 0.0382 }, { itemId: 209, countPerUnit: 0.0278 }, { itemId: 211, countPerUnit: 0.0209 }, { itemId: 213, countPerUnit: 0.0174 }, { itemId: 215, countPerUnit: 0.0139 }, { itemId: 2485, countPerUnit: 0.0104 }, { itemId: 217, countPerUnit: 0.0104 }] },
    { target: 'edgeville-druids', mode: 'edgeville_druid', script: 'scripts/aio-fighter.ts', label: 'Fight the Edgeville dungeon Wilderness Chaos Druids for herbs', location: HUB_TILES.edgeville, spotId: 'edgeville-druids', maxConcurrentAccounts: 2, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 40, unitsPerTick: 0.03, gpPerTick: 5, minBatchUnits: 20, riskPerHour: 0.15, defaultEnv: { ALLOW_WILDERNESS: '1' }, combatSurvivability: { minHitpoints: 30, minFoodCount: 5, foodIds: GENERIC_COMBAT_FOOD_IDS, threatNpcIds: [181] }, outputs: [{ itemId: 199, countPerUnit: 0.1113 }, { itemId: 201, countPerUnit: 0.0834 }, { itemId: 203, countPerUnit: 0.0626 }, { itemId: 205, countPerUnit: 0.0487 }, { itemId: 207, countPerUnit: 0.0382 }, { itemId: 209, countPerUnit: 0.0278 }, { itemId: 211, countPerUnit: 0.0209 }, { itemId: 213, countPerUnit: 0.0174 }, { itemId: 215, countPerUnit: 0.0139 }, { itemId: 2485, countPerUnit: 0.0104 }, { itemId: 217, countPerUnit: 0.0104 }] },
    { target: 'unicorn', script: 'scripts/aio-fighter.ts', label: 'Kill Edgeville unicorns for unicorn horns', location: HUB_TILES.edgeville, spotId: 'edgeville-unicorns', maxConcurrentAccounts: 2, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 45, unitsPerTick: 0.06, gpPerTick: 3, minBatchUnits: 10, combatSurvivability: { minHitpoints: 20, minFoodCount: 5, foodIds: GENERIC_COMBAT_FOOD_IDS, threatNpcIds: [89] }, outputs: [{ itemId: 237, countPerUnit: 1 }] },
    { target: 'wizard', script: 'scripts/aio-fighter.ts', label: 'Kill Wizards Tower wizards for water talismans', location: HUB_TILES.wizards_tower, spotId: 'wizards-tower', maxConcurrentAccounts: 3, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 55, unitsPerTick: 0.09, gpPerTick: 2, minBatchUnits: 15, combatSurvivability: { minHitpoints: 20, minFoodCount: 5, foodIds: GENERIC_COMBAT_FOOD_IDS, threatNpcIds: [13] }, outputs: [{ itemId: 1444, countPerUnit: 3 / 128 }] },
    { target: 'giant', script: 'scripts/aio-fighter.ts', label: 'Fight Hill Giants for big bones, limpwurts, and runes', location: HUB_TILES.edgeville, spotId: 'hill-giants', maxConcurrentAccounts: 4, skill: 'Strength', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 95, unitsPerTick: 0.06, gpPerTick: 6, minBatchUnits: 20, combatSurvivability: { minHitpoints: 25, minFoodCount: 8, foodIds: SHARK_ONLY_FOOD_IDS, threatNpcIds: [117], threatAttackers: 2 }, outputs: [{ itemId: 532, countPerUnit: 1 }, { itemId: 225, countPerUnit: 0.3 }, { itemId: 561, countPerUnit: 0.5 }, { itemId: 564, countPerUnit: 0.3 }, { itemId: 1623, countPerUnit: 0.03 }, { itemId: 1621, countPerUnit: 0.02 }, { itemId: 1619, countPerUnit: 0.01 }, { itemId: 1617, countPerUnit: 0.005 }, { itemId: 985, countPerUnit: 0.01 }, { itemId: 987, countPerUnit: 0.01 }] },
    { target: 'taverley-scales', mode: 'taverley_scales', script: 'scripts/aio-fighter.ts', label: 'Gather blue dragon scales in Taverley Dungeon', location: HUB_TILES.falador_west, spotId: 'taverley-scales', maxConcurrentAccounts: 3, skill: 'Hitpoints', skills: ['Hitpoints'], xpPerTick: 0, unitsPerTick: 0.04, gpPerTick: 16, minBatchUnits: 20, requiredSkills: { Hitpoints: 35 }, kit: [{ itemId: 1590, count: 1 }, { itemId: 1540, count: 1 }], combatSurvivability: { minHitpoints: 35, requireAntiDragonShield: true, minFoodCount: 6, foodIds: GENERIC_COMBAT_FOOD_IDS }, outputs: [{ itemId: 243, countPerUnit: 1 }] },
    { target: 'chaos-wine', mode: 'chaos_wine', script: 'scripts/aio-fighter.ts', label: 'Telegrab Wine of Zamorak at Chaos Temple', location: HUB_TILES.falador_west, spotId: 'chaos-temple-wine', maxConcurrentAccounts: 2, skill: 'Magic', skills: ['Magic'], xpPerTick: 65, unitsPerTick: 0.04, gpPerTick: 22, minBatchUnits: 12, requiredSkills: { Magic: 33 }, combatSurvivability: { minHitpoints: 20, minFoodCount: 0 }, inputs: [{ itemId: 563, countPerUnit: 1 }, { itemId: 556, countPerUnit: 1, unlessOwned: [1381, 1397, 1405] }], outputs: [{ itemId: 245, countPerUnit: 1 }] },
    { target: 'trooper', script: 'scripts/aio-fighter.ts', label: 'Train melee/Ranged/HP on Khazard troopers', location: HUB_TILES.khazard_field, spotId: 'khazard-troopers', maxConcurrentAccounts: 6, skill: 'Strength', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged'], xpPerTick: 165, unitsPerTick: 0.05, gpPerTick: 1, minBatchUnits: 20, combatSurvivability: { minHitpoints: 35, minDefence: 20, minFoodCount: 10 }, defaultEnv: { TRAIN_SKILL: 'Strength', TARGET_LEVEL: '90', CAP: '3000' } },
    { target: 'fire-giant', script: 'scripts/aio-fighter.ts', label: 'Fight Fire Giants in Waterfall Dungeon', location: HUB_TILES.ardougne_north, spotId: 'fire-giants', maxConcurrentAccounts: 3, skill: 'Strength', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 210, unitsPerTick: 0.03, gpPerTick: 12, minBatchUnits: 15, riskPerHour: 0.08, requiredQuests: ['waterfall'], combatSurvivability: { minHitpoints: 50, minDefence: 40, minFoodCount: 12 }, outputs: [{ itemId: 532, countPerUnit: 1 }, { itemId: 1333, countPerUnit: 1 / 128 }] },
    { target: 'fire-combat', script: 'scripts/aio-fighter.ts', label: 'Fire Giant safespot/melee trip', location: HUB_TILES.ardougne_north, spotId: 'fire-giants', maxConcurrentAccounts: 3, skill: 'Ranged', skills: ['Ranged', 'Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 190, unitsPerTick: 0.03, gpPerTick: 10, minBatchUnits: 15, riskPerHour: 0.05, requiredQuests: ['waterfall'], combatSurvivability: { minHitpoints: 50, minDefence: 40, minFoodCount: 12 } },
    // runImps (packages/workers/src/combat/special-mobs.ts) starts only within 3 tiles of the Ardougne south bank
    // stand 2655,3283 with 2 trout in the pack, and refuses any other start.
    { target: 'imp', startArea: { level: 0, x0: 2652, x1: 2659, z0: 3280, z1: 3287 }, startTile: { x: 2655, z: 3283, level: 0 }, kit: [{ itemId: 333, count: 2, includeBank: false }], script: 'scripts/aio-fighter.ts', label: 'Hunt imps for Imp Catcher beads', location: HUB_TILES.ardougne_south, spotId: 'ardougne-imps', maxConcurrentAccounts: 3, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 25, unitsPerTick: 0.08, gpPerTick: 1, minBatchUnits: 10, outputs: [{ itemId: 1470, countPerUnit: 0.08 }, { itemId: 1472, countPerUnit: 0.08 }, { itemId: 1474, countPerUnit: 0.08 }, { itemId: 1476, countPerUnit: 0.08 }] },
    { target: 'shade', script: 'scripts/aio-fighter.ts', label: 'Fight shades in Mortton for shade remains', location: { x: 3510, z: 3480, level: 0 }, skill: 'Attack', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 120, unitsPerTick: 0.04, gpPerTick: 8, minBatchUnits: 10, riskPerHour: 0.06, requiredQuests: ['priestperil'], combatSurvivability: { minHitpoints: 40, minDefence: 30, minFoodCount: 10 } },
    { target: 'chompy', startArea: { level: 0, x0: 2611, x1: 2617, z0: 3090, z1: 3096 }, startTile: { x: 2614, z: 3093, level: 0 }, script: 'scripts/aio-fighter.ts', label: 'Chompy bird hunting trip', location: { x: 2614, z: 3093, level: 0 }, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 85, unitsPerTick: 0.03, gpPerTick: 0, minBatchUnits: 5, requiredSkills: { Hitpoints: 30, Ranged: 30, Prayer: 43 }, requiredQuests: ['chompybird'] },
    { target: 'chompy-at-site', script: 'scripts/aio-fighter.ts', label: 'At-site Chompy bird hunting', location: { x: 2547, z: 2982, level: 0 }, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 95, unitsPerTick: 0.035, gpPerTick: 0, minBatchUnits: 5, requiredSkills: { Hitpoints: 30, Ranged: 30, Prayer: 43 }, requiredQuests: ['chompybird'] },
    { target: 'ranged', script: 'scripts/ranged-train.ts', label: 'Progressive Ranged bow/arrow training', location: HUB_TILES.varrock_east, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 140, unitsPerTick: 0.09, gpPerTick: -1, minBatchUnits: 30 },
    // runRangedStarter (packages/workers/src/combat/ranged.ts freshRangedStart) runs only on Tutorial Island with
    // Ranged xp 0 and refuses any other start.
    { target: 'ranged-starter', script: 'scripts/aio-fighter.ts', label: 'Fresh Ranged starter bootstrap', location: HUB_TILES.lumbridge, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 65, unitsPerTick: 0.12, gpPerTick: 0, minBatchUnits: 20, startArea: TUTORIAL_ISLAND_AREA, maxSkillXp: { Ranged: 0 } },
    { target: 'ranged-gather', startArea: { level: 0, x0: 3249, x1: 3257, z0: 3417, z1: 3425 }, startTile: { x: 3253, z: 3421, level: 0 }, script: 'scripts/aio-fighter.ts', label: 'Safespot Ranged monster farm with arrow pickup', location: HUB_TILES.varrock_east, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 125, unitsPerTick: 0.08, gpPerTick: 2, minBatchUnits: 25 },
    { target: 'ranged-camp', script: 'scripts/aio-fighter.ts', label: 'Safespot Ranged camp', location: HUB_TILES.falador_west, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 155, unitsPerTick: 0.05, gpPerTick: 5, minBatchUnits: 20, requiredSkills: { Hitpoints: 70, Magic: 25, Ranged: 40 }, kit: [{ itemId: 837, count: 1 }, { itemId: 1540, count: 1 }, { itemId: 877, count: 500 }, { itemId: 1590, count: 1 }, { itemId: 563, count: 1 }, { itemId: 556, count: 3 }, { itemId: 554, count: 1 }, { itemId: 385, count: 6 }], combatSurvivability: { minHitpoints: 70, requireAntiDragonShield: true, minFoodCount: 6, foodIds: SHARK_ONLY_FOOD_IDS }, outputs: [{ itemId: 536, countPerUnit: 1 }, { itemId: 1751, countPerUnit: 1 }] },
    { target: 'cannon', script: 'scripts/aio-fighter.ts', label: 'Dwarf multicannon Ranged training', location: HUB_TILES.edgeville, spotId: 'cannon-spiders', maxConcurrentAccounts: 2, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 480, unitsPerTick: 0.15, gpPerTick: -25, minBatchUnits: 50, riskPerHour: 0.15, requiredQuests: ['dwarfcannon'], combatSurvivability: { minHitpoints: 40, minFoodCount: 10 }, defaultEnv: { SPOT: 'spiders' } },
    { target: 'ranged-specialist', script: 'scripts/ranged-specialist.ts', label: 'Ranged 1-99 specialist route', location: HUB_TILES.lumbridge, skill: 'Ranged', skills: ['Ranged'], xpPerTick: 420, unitsPerTick: 0.12, gpPerTick: 0, minBatchUnits: 50 },
    { target: 'loot-trip', script: 'scripts/aio-fighter.ts', label: 'Dedicated ground-item loot and bank trip', location: HUB_TILES.varrock_west, skill: 'Hitpoints', skills: ['Hitpoints'], xpPerTick: 0, unitsPerTick: 0.15, gpPerTick: 8, minBatchUnits: 10 },
    { target: 'attack-specialist', script: 'scripts/attack-specialist.ts', label: 'Attack 1-99 specialist route', location: HUB_TILES.lumbridge, skill: 'Attack', skills: ['Attack'], xpPerTick: 280, unitsPerTick: 0.05, gpPerTick: 0, minBatchUnits: 20 },
    { target: 'specialist-hp', script: 'scripts/hp-specialist.ts', label: 'Hitpoints 1-99 specialist route', location: HUB_TILES.lumbridge, skill: 'Hitpoints', skills: ['Hitpoints'], xpPerTick: 240, unitsPerTick: 0.05, gpPerTick: 0, minBatchUnits: 20 },
    { target: 'specialist-strength', script: 'scripts/strength-specialist.ts', label: 'Strength 1-99 specialist route', location: HUB_TILES.lumbridge, skill: 'Strength', skills: ['Strength'], xpPerTick: 260, unitsPerTick: 0.05, gpPerTick: 0, minBatchUnits: 20 },
    { target: 'specialist-defence', script: 'scripts/defence-specialist.ts', label: 'Defence 1-99 specialist route', location: HUB_TILES.lumbridge, skill: 'Defence', skills: ['Defence'], xpPerTick: 250, unitsPerTick: 0.05, gpPerTick: 0, minBatchUnits: 20 },
    { target: 'slayer-turael', script: 'scripts/route/slayer-training.ts', label: 'Train Slayer through Turael', location: { x: 2931, z: 3536, level: 0 }, spotId: 'slayer-turael', maxConcurrentAccounts: 4, skill: 'Slayer', skills: ['Slayer', 'Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 45, unitsPerTick: 0.05, gpPerTick: 0, minBatchUnits: 1, requiredSkills: { Slayer: 1 }, combatSurvivability: { minHitpoints: 20, minFoodCount: 6, foodIds: GENERIC_COMBAT_FOOD_IDS } },
];

const TRAWLER_DOCK: WorkerTile = { x: 2675, z: 3170, level: 0 };
const TRAWLER_DOCK_AREA: StartArea = { level: 0, x0: 2655, x1: 2696, z0: 3150, z1: 3191 };
const TRAWLER_KIT = [{ itemId: 1941, count: 100, includeBank: false }, { itemId: 954, count: 10, includeBank: false }, { itemId: 583, count: 1, includeBank: false }] as const;

const BOSS_SPECS: readonly {
    boss: string;
    script: string;
    label: string;
    location: WorkerTile;
    spotId?: string;
    maxConcurrentAccounts?: number;
    skill: string;
    skills: readonly string[];
    xpPerTick: number;
    unitsPerTick: number;
    gpPerTick: number;
    minBatchUnits: number;
    riskPerHour: number;
    requiredSkills?: Readonly<Record<string, number>>;
    requiredQuests?: readonly string[];
    combatSurvivability?: CombatSurvivabilityFloor;
    outputs?: readonly { itemId: number; countPerUnit: number }[];
    // The trip kit that combatTrip (workers/src/combat/trip-kit.ts) needs in the pack and bank before it starts.
    kit?: readonly { itemId: number; count: number; includeBank?: boolean }[];
    // The worker runs only from a start in this area (preflight.ts StartArea).
    startArea?: StartArea;
    // The tile in startArea that a stage step walks to (brain/src/stage.ts).
    startTile?: WorkerTile;
}[] = [
    { boss: 'kbd', script: 'scripts/aio-boss.ts', label: 'King Black Dragon boss trip', location: HUB_TILES.edgeville, spotId: 'kbd-lair', maxConcurrentAccounts: 2, skill: 'Ranged', skills: ['Ranged', 'Hitpoints', 'Defence'], xpPerTick: 55, unitsPerTick: 0.0022, gpPerTick: 0, minBatchUnits: 5, riskPerHour: 0.12, requiredSkills: { Hitpoints: 70, Magic: 25, Ranged: 70 }, kit: [{ itemId: 861, count: 1 }, { itemId: 884, count: 700 }, { itemId: 2503, count: 1 }, { itemId: 2497, count: 1 }, { itemId: 2491, count: 1 }, { itemId: 2452, count: 2 }, { itemId: 2434, count: 1 }, { itemId: 175, count: 1 }, { itemId: 563, count: 1 }, { itemId: 556, count: 3 }, { itemId: 554, count: 1 }, { itemId: 385, count: 8 }], combatSurvivability: { minHitpoints: 70, minDefence: 60, requireProtectionPrayer: true, minFoodCount: 5 }, outputs: [{ itemId: 536, countPerUnit: 1 }, { itemId: 1747, countPerUnit: 1 }, { itemId: 985, countPerUnit: 0.01 }, { itemId: 987, countPerUnit: 0.01 }] },
    { boss: 'black-dragon', script: 'scripts/aio-boss.ts', label: 'Taverley Black Dragons safespot camp', location: HUB_TILES.falador_west, spotId: 'taverley-black-dragons', maxConcurrentAccounts: 2, skill: 'Ranged', skills: ['Ranged', 'Hitpoints', 'Defence'], xpPerTick: 210, unitsPerTick: 0.018, gpPerTick: 30, minBatchUnits: 1, riskPerHour: 0.04, requiredSkills: { Hitpoints: 70, Magic: 25 }, kit: [{ itemId: 861, count: 1 }, { itemId: 888, count: 700 }, { itemId: 1590, count: 1 }, { itemId: 563, count: 1 }, { itemId: 556, count: 3 }, { itemId: 554, count: 1 }, { itemId: 385, count: 6 }], combatSurvivability: { minHitpoints: 70, requireAntiDragonShield: true, minFoodCount: 10 }, outputs: [{ itemId: 536, countPerUnit: 1 }, { itemId: 1747, countPerUnit: 1 }, { itemId: 985, countPerUnit: 0.01 }, { itemId: 987, countPerUnit: 0.01 }] },
    { boss: 'blue-dragon', script: 'scripts/aio-boss.ts', label: 'Taverley Blue Dragons safespot camp', location: HUB_TILES.falador_west, spotId: 'taverley-blue-dragons', maxConcurrentAccounts: 3, skill: 'Ranged', skills: ['Ranged', 'Hitpoints'], xpPerTick: 155, unitsPerTick: 0.018, gpPerTick: 20, minBatchUnits: 4, riskPerHour: 0.1, requiredSkills: { Hitpoints: 70, Magic: 25, Ranged: 40 }, kit: [{ itemId: 837, count: 1 }, { itemId: 1540, count: 1 }, { itemId: 877, count: 500 }, { itemId: 1590, count: 1 }, { itemId: 563, count: 1 }, { itemId: 556, count: 3 }, { itemId: 554, count: 1 }, { itemId: 385, count: 6 }], combatSurvivability: { minHitpoints: 70, requireAntiDragonShield: true, minFoodCount: 6, foodIds: SHARK_ONLY_FOOD_IDS }, outputs: [{ itemId: 536, countPerUnit: 1 }, { itemId: 1751, countPerUnit: 1 }, { itemId: 985, countPerUnit: 0.01 }, { itemId: 987, countPerUnit: 0.01 }] },
    { boss: 'green-dragon', script: 'scripts/aio-boss.ts', label: 'Wilderness Green Dragons bones & hides trip', location: HUB_TILES.edgeville, spotId: 'wild-green-dragons', maxConcurrentAccounts: 3, skill: 'Strength', skills: ['Attack', 'Strength', 'Defence', 'Hitpoints'], xpPerTick: 185, unitsPerTick: 0.03, gpPerTick: 28, minBatchUnits: 5, riskPerHour: 0.18, combatSurvivability: { minHitpoints: 55, minDefence: 40, requireAntiDragonShield: true, minFoodCount: 10 }, outputs: [{ itemId: 536, countPerUnit: 1 }, { itemId: 1753, countPerUnit: 1 }] },
    // runTrawlerTrip (packages/workers/src/combat/boss-minigame.ts) starts only within 20 tiles of the Port Khazard
    // dock 2675,3170 with Fishing 15 and 100 swamp paste, 10 ropes and a bailing bucket in the pack.
    { boss: 'trawler', script: 'scripts/aio-boss.ts', label: 'Port Khazard Fishing Trawler trip', location: { x: 2675, z: 3170, level: 0 }, skill: 'Fishing', skills: ['Fishing', 'Crafting'], xpPerTick: 65, unitsPerTick: 0.004, gpPerTick: 5, minBatchUnits: 1, riskPerHour: 0.02, requiredSkills: { Fishing: 15 }, startArea: TRAWLER_DOCK_AREA, startTile: TRAWLER_DOCK, kit: TRAWLER_KIT },
    { boss: 'trawler-at-site', script: 'scripts/aio-boss.ts', label: 'At-dock Fishing Trawler loop', location: { x: 2675, z: 3170, level: 0 }, skill: 'Fishing', skills: ['Fishing', 'Crafting'], xpPerTick: 65, unitsPerTick: 0.004, gpPerTick: 5, minBatchUnits: 1, riskPerHour: 0.02, requiredSkills: { Fishing: 15 }, startArea: TRAWLER_DOCK_AREA, startTile: TRAWLER_DOCK, kit: TRAWLER_KIT },
];

const MARKET_SPECS: readonly { mode: string; script: string; kind: WorkerKind; label: string; location: WorkerTile; gpPerTick: number }[] = [
    { mode: 'shop-buy', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Buy item from mapped NPC shop and bank', location: HUB_TILES.varrock_east, gpPerTick: -5 },
    { mode: 'shop-trip', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Bank-to-merchant shop trade trip', location: HUB_TILES.alkharid, gpPerTick: 5 },
    { mode: 'shop-sell', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Sell banked surplus at NPC shop', location: HUB_TILES.alkharid, gpPerTick: 8 },
    { mode: 'earth-shop', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Buy elemental runes from Aubury/Betty', location: HUB_TILES.varrock_east, gpPerTick: -4 },
    { mode: 'buy-sword', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Buy training sword from Varrock sword shop', location: HUB_TILES.varrock_west, gpPerTick: -2 },
    { mode: 'ge-buy', script: 'scripts/aio-market.ts', kind: 'ge_buy', label: 'Place, collect, and bank Grand Exchange buy order', location: HUB_TILES.varrock_west, gpPerTick: -10 },
    { mode: 'ge-sell', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Sell banked item on Grand Exchange', location: HUB_TILES.varrock_west, gpPerTick: 20 },
    { mode: 'ge-buy-list', script: 'scripts/aio-market.ts', kind: 'ge_buy', label: 'Execute multi-item GE shopping list', location: HUB_TILES.varrock_west, gpPerTick: -10 },
    { mode: 'ge-trip', script: 'scripts/aio-market.ts', kind: 'ge_buy', label: 'Bank-to-GE round trip', location: HUB_TILES.varrock_west, gpPerTick: 0 },
    { mode: 'ge-plan', script: 'scripts/aio-market.ts', kind: 'ge_buy', label: 'Compute GE order plan from bank state', location: HUB_TILES.varrock_west, gpPerTick: 0 },
    { mode: 'shop-to-bid', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Buy shop stock and sell into open GE bid', location: HUB_TILES.varrock_west, gpPerTick: 15 },
    { mode: 'bank-seller', script: 'scripts/aio-market.ts', kind: 'shop', label: 'Liquidate banked surplus items on GE', location: HUB_TILES.varrock_west, gpPerTick: 18 },
];

const LOGISTICS_SPECS: readonly {
    role: string;
    script: string;
    kind: WorkerKind;
    label: string;
    location?: WorkerTile;
    minBatchUnits?: number;
    unitsPerTick?: number;
    setupTicks?: number;
    requiredSkills?: Readonly<Record<string, number>>;
    requiredQuests?: readonly string[];
    inputs?: readonly ActivityIO[];
    outputs?: readonly ActivityIO[];
}[] = [
    { role: 'coin-courier', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Deliver coins between owned accounts', location: HUB_TILES.varrock_west },
    { role: 'coin-fanout', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Distribute coin floats from treasury account', location: HUB_TILES.varrock_west },
    { role: 'item-fanin', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Consolidate produced items into holder bank', location: HUB_TILES.varrock_west },
    { role: 'note-courier', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Deliver noted supplies between accounts', location: HUB_TILES.ardougne_south },
    { role: 'food-courier', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Deliver cooked food to skilling/combat workers', location: HUB_TILES.ardougne_south },
    { role: 'food-chain', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Coordinate fish-cook-deliver chain', location: HUB_TILES.catherby },
    { role: 'banker', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Standing hub banker receiving/serving supplies', location: HUB_TILES.varrock_west },
    { role: 'give-to-banker', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Trade produced items to standing banker', location: HUB_TILES.varrock_west },
    { role: 'take-from-banker', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Receive staged items from standing banker', location: HUB_TILES.varrock_west },
    { role: 'supply-chain', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Multi-actor supply-chain transfer', location: HUB_TILES.varrock_west },
    { role: 'supply-holder', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Hold and serve staged route supplies', location: HUB_TILES.varrock_west },
    { role: 'specialist-supplier', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Stage and hand off specialist supply kit', location: HUB_TILES.varrock_west },
    { role: 'gathering-supplier', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Hand gathering kit to fresh specialist at Lumbridge', location: HUB_TILES.lumbridge },
    { role: 'wine-stock', script: 'scripts/aio-logistics.ts', kind: 'produce', label: 'Preserve wine-note order from grapes and jugs', location: HUB_TILES.draynor, minBatchUnits: 12 },
    { role: 'supply-bootstrap', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Discard tutorial gifts before initial staging', location: HUB_TILES.lumbridge },
    { role: 'fleet-trade', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Execute cross-side fleet trade settlement', location: HUB_TILES.varrock_west },
    { role: 'loadout', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Equip kit and withdraw exact inventory setup', location: HUB_TILES.draynor },
    { role: 'loadout-import', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Compile offline inventory/equipment setup' },
    { role: 'bank-sort', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Sort and audit bank tabs/slots', location: HUB_TILES.draynor },
    { role: 'walk-to', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Walk account to target world coordinate', location: HUB_TILES.varrock_west },
    { role: 'walk-edge', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Walk to Edgeville bank safely', location: HUB_TILES.edgeville },
    { role: 'restore-prayer', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Restore drained Prayer at nearby altar', location: HUB_TILES.lumbridge },
    { role: 'cure-poison', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Drink antipoison from pack or nearest bank', location: HUB_TILES.varrock_west },
    { role: 'charge-glory', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Recharge amulets of glory at Fountain of Heroes', location: HUB_TILES.falador_west, minBatchUnits: 1, unitsPerTick: 0.03, setupTicks: 60, requiredSkills: { Hitpoints: 75 }, requiredQuests: ['hero'], inputs: [{ itemId: 1704, countPerUnit: 1, unlessOwned: [1706, 1708, 1710] }], outputs: [{ itemId: 1712, countPerUnit: 1 }] },
    { role: 'relocate-bank', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Relocate account safely to nearest bank hub', location: HUB_TILES.varrock_west },
    { role: 'relocate-knight', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Relocate thieving account to Ardougne market', location: HUB_TILES.ardougne_north },
    { role: 'arrive-draynor', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Walk fresh account from Lumbridge to Draynor bank', location: HUB_TILES.draynor },
    { role: 'bank-all', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Bank the whole pack and every worn item at Varrock West and read the bank', location: HUB_TILES.varrock_west },
    { role: 'ge-clear', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Cancel and collect every Grand Exchange offer and bank the returns at Varrock West', location: HUB_TILES.varrock_west },
    { role: 'recover-location', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Recover stranded account back to a safe hub bank', location: HUB_TILES.varrock_west },
    { role: 'inspect', script: 'scripts/aio-logistics.ts', kind: 'recover', label: 'Inspect live account bank, inventory, and quests', location: HUB_TILES.draynor },
];

const ENCHANT_PRODUCE_SPECS: readonly { mode: string; label: string; xpPerTick: number }[] = [
    { mode: 'enchant:sapphire_ring', label: 'Enchant sapphire ring into Ring of recoil', xpPerTick: 109 },
    { mode: 'enchant:sapphire_necklace', label: 'Enchant sapphire necklace into Games necklace(8)', xpPerTick: 109 },
    { mode: 'enchant:emerald_ring', label: 'Enchant emerald ring into Ring of dueling(8)', xpPerTick: 231 },
    { mode: 'enchant:ruby_ring', label: 'Enchant ruby ring into Ring of forging', xpPerTick: 369 },
    { mode: 'enchant:diamond_ring', label: 'Enchant diamond ring into Ring of life', xpPerTick: 419 },
    { mode: 'enchant:dragonstone_ring', label: 'Enchant dragonstone ring into Ring of wealth', xpPerTick: 488 },
    { mode: 'enchant:strung_sapphire_amulet', label: 'Enchant sapphire amulet into Amulet of magic', xpPerTick: 109 },
    { mode: 'enchant:strung_emerald_amulet', label: 'Enchant emerald amulet into Amulet of defence', xpPerTick: 231 },
    { mode: 'enchant:strung_ruby_amulet', label: 'Enchant ruby amulet into Amulet of strength', xpPerTick: 369 },
    { mode: 'enchant:strung_diamond_amulet', label: 'Enchant diamond amulet into Amulet of power', xpPerTick: 419 },
    { mode: 'enchant:strung_dragonstone_amulet', label: 'Enchant dragonstone amulet into Amulet of glory', xpPerTick: 488 },
];

const PVP_SPECS: readonly { mode: string; script: string; label: string; location: WorkerTile; riskPerHour: number }[] = [
    { mode: 'fight', script: 'scripts/pk.ts', label: '1v1 tribrid PK fight loop', location: HUB_TILES.edgeville, riskPerHour: 0.25 },
    { mode: 'spar', script: 'scripts/aio-pvp.ts', label: 'Practice PK mirror spar', location: HUB_TILES.wildy_ditch, riskPerHour: 0.1 },
    { mode: 'gang', script: 'scripts/aio-pvp.ts', label: 'Multi-way gang PK encounter', location: HUB_TILES.wildy_ditch, riskPerHour: 0.2 },
    { mode: 'army', script: 'scripts/aio-pvp.ts', label: 'Roaming PK army leader and followers', location: HUB_TILES.edgeville, riskPerHour: 0.22 },
    { mode: 'squad', script: 'scripts/pk-squad.ts', label: 'Multi-way PK gang squad post', location: HUB_TILES.edgeville, riskPerHour: 0.22 },
    { mode: 'team', script: 'scripts/aio-pvp.ts', label: 'Team vs team PK practice match', location: HUB_TILES.wildy_ditch, riskPerHour: 0.15 },
    { mode: 'hunt', script: 'scripts/aio-pvp.ts', label: 'Wilderness hotspot PK hunter trip', location: HUB_TILES.edgeville, riskPerHour: 0.25 },
    { mode: 'roam', script: 'scripts/aio-pvp.ts', label: 'Wilderness multi-zone roam and target scout', location: HUB_TILES.edgeville, riskPerHour: 0.2 },
    { mode: 'pilot', script: 'scripts/pk-live/live-pilot.ts', label: 'Bounded live Wilderness PK pilot', location: HUB_TILES.edgeville, riskPerHour: 0.25 },
    { mode: 'standby', script: 'scripts/aio-pvp.ts', label: 'Staged Wilderness standby readiness', location: HUB_TILES.varrock_east, riskPerHour: 0.02 },
    { mode: 'stage-kit', script: 'scripts/aio-pvp.ts', label: 'Stage starter PvP kit at Varrock East', location: HUB_TILES.varrock_east, riskPerHour: 0 },
    { mode: 'escort-ore', script: 'scripts/aio-pvp.ts', label: 'Escorted Lava Maze runite mining trip', location: HUB_TILES.edgeville, riskPerHour: 0.2 },
    { mode: 'microbot-pvp', script: 'scripts/aio-pvp.ts', label: 'Microbot PvP combat helper', location: HUB_TILES.lumbridge, riskPerHour: 0.05 },
    { mode: 'special-swap', script: 'scripts/aio-pvp.ts', label: '1-tick special-attack weapon swap', location: HUB_TILES.lumbridge, riskPerHour: 0 },
    { mode: 'monitor', script: 'scripts/aio-pvp.ts', label: 'Wilderness nearby-player threat monitor', location: HUB_TILES.edgeville, riskPerHour: 0 },
];

const QUEST_MODE_SPECS: readonly { mode: string; script: string; label: string; location?: WorkerTile }[] = [
    { mode: 'sweep', script: 'scripts/aio-quester.ts', label: 'Stage bank items and sweep quest to completion', location: HUB_TILES.lumbridge },
    { mode: 'order', script: 'scripts/aio-quester.ts', label: 'Save-verified finite quest order', location: HUB_TILES.lumbridge },
    { mode: 'chain', script: 'scripts/aio-quester.ts', label: 'Run sequence of quests in order', location: HUB_TILES.lumbridge },
    { mode: 'items', script: 'scripts/aio-quester.ts', label: 'Acquire and bank quest prerequisite items', location: HUB_TILES.varrock_west },
    { mode: 'cook-job', script: 'scripts/aio-quester.ts', label: "Self-contained Cook's Assistant completion", location: HUB_TILES.lumbridge },
    { mode: 'seaslug-leave', script: 'scripts/aio-quester.ts', label: 'Return from Fishing Platform after Sea Slug', location: HUB_TILES.ardougne_south },
    { mode: 'dusty-key', script: 'scripts/aio-quester.ts', label: 'Acquire dusty key in Taverley Dungeon', location: HUB_TILES.falador_west },
    { mode: 'hero-owned', script: 'scripts/generated/quest-hero-owned.ts', label: "Two-account owned Heroes' Quest", location: HUB_TILES.falador_west },
    { mode: 'legends-owned', script: 'scripts/generated/quest-legends-owned.ts', label: "Owned Legends' Quest runner", location: HUB_TILES.ardougne_south },
    { mode: 'tbwt-owned', script: 'scripts/generated/quest-tbwt-owned.ts', label: 'Owned Tai Bwo Wannai Trio runner', location: HUB_TILES.ardougne_south },
    { mode: 'watchtower-owned', script: 'scripts/generated/quest-itwatchtower-owned.ts', label: 'Owned Watchtower runner', location: HUB_TILES.ardougne_south },
    { mode: 'clue', script: 'scripts/aio-quester.ts', label: 'Solve coordinate/anagram/map clue steps', location: HUB_TILES.varrock_west },
    { mode: 'clue-puzzle', script: 'scripts/aio-quester.ts', label: 'Solve clue scroll sliding puzzle boxes' },
    { mode: 'clue-guardian', script: 'scripts/aio-quester.ts', label: 'Defeat clue scroll wizard guardians', location: HUB_TILES.varrock_west },
];

const BASE_CATALOG_CACHE_LIMIT = 8;
const baseCatalogCache = new Map<string, { stamp: string; catalog: ActivityCatalog }>();

function catalogRootStamp(root: string): { stamp: string; genFiles: string[] | null } {
    const itemsPath = join(root, 'knowledge', 'items.json');
    const skillsPath = join(root, 'knowledge', 'skills.json');
    const ratesPath = join(root, 'knowledge', 'rates.json');
    const questsPath = join(root, 'knowledge', 'quests.json');
    const travelPath = join(root, 'packages', 'planner', 'src', 'haggis-travel.json');
    const genDir = join(root, 'scripts', 'generated');
    let genStamp = 'missing';
    let genFiles: string[] | null = null;
    try {
        const st = statSync(genDir);
        genFiles = readdirSync(genDir);
        genStamp = `${st.mtimeMs}:${genFiles.length}`;
    } catch { /* absent scripts/generated */ }
    const stamp = [
        fileStatStamp(itemsPath),
        fileStatStamp(skillsPath),
        fileStatStamp(ratesPath),
        fileStatStamp(questsPath),
        fileStatStamp(travelPath),
        genStamp,
    ].join('|');
    return { stamp, genFiles };
}

export function createActivityCatalog(opts: ActivityCatalogOptions = {}): ActivityCatalog {
    const root = resolve(opts.root ?? repoRoot);
    const hasOverrides = Boolean(
        opts.benchPassedIds?.size
        || opts.liveProvenIds?.size
        || opts.launchQualifiedIds?.size
        || opts.extraActivities?.length,
    );
    let cacheStamp: string | undefined;
    let preReadGenFiles: string[] | null | undefined;
    if (!hasOverrides) {
        const probe = catalogRootStamp(root);
        cacheStamp = probe.stamp;
        preReadGenFiles = probe.genFiles;
        const hit = baseCatalogCache.get(root);
        if (hit && hit.stamp === cacheStamp) {
            return hit.catalog;
        }
    }
    // Read one-shot build inputs without pinning raw JSON tables in json-cache (defaultActivityCatalog already stat-caches the built catalog).
    const readFreshJson = <T>(p: string, fallback: T): T => {
        try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return fallback; }
    };
    const items = readFreshJson<KnowledgeItem[]>(join(root, 'knowledge', 'items.json'), []);
    const skills = readFreshJson<KnowledgeSkillRow[]>(join(root, 'knowledge', 'skills.json'), []);
    const rates = readFreshJson<KnowledgeRateRow[]>(join(root, 'knowledge', 'rates.json'), []);
    const questsJson = readFreshJson<KnowledgeQuestRow[]>(join(root, 'knowledge', 'quests.json'), []);
    const travelData = readFreshJson<TravelCacheData>(join(root, 'packages', 'planner', 'src', 'haggis-travel.json'), {});
    const travelBanks = Object.values(travelData.banks ?? HUB_TILES);

    const itemByDebug = new Map<string, KnowledgeItem>();
    for (const it of items) itemByDebug.set(it.debugname, it);

    const measuredBySkill = new Map<string, number>();
    for (const r of rates) {
        const s = r.skill.toLowerCase();
        if (!measuredBySkill.has(s) || r.xpPerTick > measuredBySkill.get(s)!) {
            measuredBySkill.set(s, r.xpPerTick);
        }
    }

    const activities = new Map<string, ActivityDefinition>();
    const trustFor = (id: string, aioKey: string | null): TrustTier => {
        if (opts.liveProvenIds?.has(id)) return 'live_proven';
        if (opts.benchPassedIds?.has(id)) return 'practice_passed';
        if (aioKey && !BLOCKED_AIO_KEYS.has(aioKey) && !EXPERIMENTAL_AIO_KEYS.has(aioKey)) {
            return 'practice_passed';
        }
        return 'experimental';
    };

    const register = (def: ActivityDefinition) => {
        const errs = validateActivityDefinition(def);
        if (errs.length > 0) {
            throw new Error(`Catalog activity "${def.id}" invalid: ${errs.join('; ')}`);
        }
        activities.set(def.id, def);
    };

    // 1. Skiller routes (gather, bank-artisan, agility, runecraft, combat-magic).
    for (const seed of SKILLER_SPECS) {
        const spec: SkillerSeed = seed.resolve ? { ...seed, ...seed.resolve() } : seed;
        const { family, kind } = skillerFamily(spec.skill, spec.method);
        const aioKey = `skiller:${spec.skill}:${spec.method}`;
        const id = `${family}:${spec.skill}-${spec.method}`;
        const setupTicks = estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 6;
        const outputsMap: Record<number, number> = {};
        if (spec.outputs) {
            for (const o of spec.outputs) outputsMap[o.itemId] = o.countPerUnit;
        }
        const inputsMap: Record<number, number> = {};
        if (spec.inputs) {
            for (const i of spec.inputs) inputsMap[i.itemId] = i.countPerUnit;
        }
        const skillCap = spec.trainingSkill ? titleCase(spec.trainingSkill) : titleCase(spec.skill);
        const xpPerTick = spec.xpPerTick ?? measuredBySkill.get(spec.skill) ?? 50;

        register({
            id,
            workerId: family,
            family,
            kind,
            label: spec.label,
            ...(spec.skill !== 'foraging' ? { skill: skillCap, skills: [skillCap] } : {}),
            ...(spec.spotId ? { spotId: spec.spotId } : {}),
            ...(spec.maxConcurrentAccounts ? { maxConcurrentAccounts: spec.maxConcurrentAccounts } : {}),
            config: {
                aioCategory: 'skiller',
                aioRoute: `${spec.skill}:${spec.method}`,
                script: spec.script,
                skill: spec.skill,
                method: spec.method,
                ...(spec.requiredLevel !== undefined ? { requiredLevel: spec.requiredLevel } : !spec.requiredSkills ? { requiredLevel: 1 } : {}),
                ...(spec.requiredSkills ? { requiredSkills: spec.requiredSkills } : {}),
                ...(spec.requiredQuests ? { requiredQuests: spec.requiredQuests } : {}),
                ...(spec.requiredTools ? { requiredTools: spec.requiredTools } : {}),
                ...(spec.coinsRequired !== undefined ? { coinsRequired: spec.coinsRequired } : {}),
                ...(spec.defaultArgs ? { defaultArgs: spec.defaultArgs } : {}),
                ...(spec.defaultEnv ? { defaultEnv: spec.defaultEnv } : {}),
                ...(spec.combatSurvivability ? { combatSurvivability: spec.combatSurvivability } : {}),
                ...(spec.maxSkillLevel ? { maxSkillLevel: spec.maxSkillLevel } : {}),
            },
            baselineRate: {
                xpPerTick,
                ...(spec.skill !== 'foraging' ? { skillXpPerTick: { [skillCap]: xpPerTick } } : {}),
                unitsPerTick: spec.unitsPerTick ?? 0.2,
                gpPerTick: spec.gpPerTick ?? 0,
                setupTicks,
                minBatchUnits: spec.minBatchUnits ?? 25,
                confidence: spec.skill === 'thieving' && spec.method === 'knights' ? 'practice' : 'model',
                ...(Object.keys(outputsMap).length > 0 ? { outputsPerUnit: outputsMap } : {}),
                ...(Object.keys(inputsMap).length > 0 ? { inputsPerUnit: inputsMap } : {}),
            },
            ...(spec.inputs ? { inputs: spec.inputs } : {}),
            ...(spec.outputs ? { outputs: spec.outputs } : {}),
            ...(spec.location ? { location: spec.location } : {}),
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 2. Knowledge skill actions (every row in knowledge/skills.json: zero dropped methods).
    const invRecipeByName = new Map<string, InventoryRecipe>();
    for (const r of inventoryRecipes()) {
        invRecipeByName.set(r.name, r);
    }

    for (const row of skills) {
        const family = tableFamily(row.table);
        const kind = tableKind(row.table);
        const id = `${family}:skill:${row.table}:${row.row}`;
        if (activities.has(id)) continue;
        const skillCap = titleCase(row.skill);
        const actionTicks = tableActionTicks(row.table);
        let xpPerTick = row.xp !== null && row.xp > 0
            ? Math.round(((row.xp * XP_MULTIPLIER) / actionTicks) * 100) / 100
            : 0;
        const unitsPerTick = Math.round((1 / actionTicks) * 1000) / 1000;
        let { io: inputs, map: inputsMap } = makeIOList(row.inputs, itemByDebug);
        let { io: outputs, map: outputsMap } = makeIOList(row.outputs, itemByDebug);
        let minBatchUnits = row.table === 'fletching_table'
            ? 100
            : row.table === 'gem_cutting_table'
                ? 1
                : row.table === 'smithing' || row.table === 'smelting.struct' || row.table === 'brew_potion.struct'
                    ? 1
                    : 14;
        let location: WorkerTile | undefined;
        let aioKey: string | null = null;
        let routeConfig: Record<string, unknown> = {
            aioCategory: 'skiller',
            aioRoute: `${row.skill}:skill-action`,
            table: row.table,
            row: row.row,
            requiredLevel: Math.max(1, row.level),
        };

        if (row.table === 'smithing' && outputs.length === 1) {
            try {
                const recipe = smithRecipe(outputs[0]!.itemId);
                inputs = [{ itemId: recipe.bar, countPerUnit: recipe.bars }];
                inputsMap = { [recipe.bar]: recipe.bars };
                outputs = [{ itemId: recipe.product, countPerUnit: recipe.amount }];
                outputsMap = { [recipe.product]: recipe.amount };
                xpPerTick = Math.round(((recipe.xpPerBar * recipe.bars) / actionTicks) * 100) / 100;
                location = HUB_TILES.varrock_west;
                aioKey = 'skiller:smithing:anvil';
                routeConfig = {
                    aioCategory: 'skiller',
                    aioRoute: 'smithing:anvil',
                    script: 'scripts/aio-skiller.ts',
                    skill: 'smithing',
                    method: 'anvil',
                    table: row.table,
                    row: row.row,
                    productId: recipe.product,
                    requiredLevel: Math.max(1, recipe.level),
                    requiredTools: [2347],
                    ...(recipe.quest ? { requiredQuests: [recipe.quest] } : {}),
                    defaultArgs: ['1500'],
                    defaultEnv: {
                        ORDER_ACTION: 'smith',
                        PRODUCT_ID: String(recipe.product),
                        MAX_MAKE: '1',
                        BAR_RESERVE: '0',
                    },
                };
            } catch { /* keep non-anvil smithing rows experimental */ }
        } else if (row.table === 'brew_potion.struct') {
            const invRecipe = invRecipeByName.get(`brew:${row.row}`);
            if (invRecipe) {
                inputs = invRecipe.inputs.map((i) => ({ itemId: i.id, countPerUnit: i.units }));
                inputsMap = Object.fromEntries(inputs.map((i) => [i.itemId, i.countPerUnit]));
                const prodUnits = invRecipe.productUnits ?? 1;
                outputs = [{ itemId: invRecipe.product, countPerUnit: prodUnits }];
                outputsMap = { [invRecipe.product]: prodUnits };
                location = HUB_TILES.draynor;
                aioKey = 'skiller:crafting:inventory';
                const exp = inventoryRecipeExp(invRecipe.name);
                routeConfig = {
                    aioCategory: 'skiller',
                    aioRoute: 'crafting:inventory',
                    script: 'scripts/aio-skiller.ts',
                    skill: 'crafting',
                    method: 'inventory',
                    table: row.table,
                    row: row.row,
                    requiredLevel: Math.max(1, invRecipe.level),
                    requiredQuests: ['druid'],
                    ...(exp !== undefined ? { xpPerUnit: (exp * XP_MULTIPLIER) / 10 } : {}),
                    defaultArgs: [invRecipe.name],
                    defaultEnv: {
                        MAX_MAKE: '1',
                        CAP: '1200',
                        ...(invRecipe.members ? { MEMBERS: '1' } : {}),
                    },
                };
            }
        } else if (row.table === 'smelting.struct') {
            const barName = row.row.replace(/^smelting_/, '').replace(/_bar$/, '');
            try {
                const recipe = smeltRecipe(barName);
                const prodUnits = recipe.productUnits ?? 1;
                inputs = recipe.ingredients.map((i) => ({ itemId: i.id, countPerUnit: i.units }));
                inputsMap = Object.fromEntries(inputs.map((i) => [i.itemId, i.countPerUnit]));
                outputs = [{ itemId: recipe.product, countPerUnit: prodUnits }];
                outputsMap = { [recipe.product]: prodUnits };
                location = HUB_TILES.alkharid;
                aioKey = 'skiller:smithing:smelt';
                routeConfig = {
                    aioCategory: 'skiller',
                    aioRoute: 'smithing:smelt',
                    script: 'scripts/aio-skiller.ts',
                    skill: 'smithing',
                    method: 'smelt',
                    table: row.table,
                    row: row.row,
                    requiredLevel: Math.max(1, recipe.level),
                    defaultArgs: ['1500', barName],
                    defaultEnv: {
                        BAR_TYPE: barName,
                        MAX_MAKE: '28',
                        ORE_RESERVE: '0',
                        ...(barName === 'bronze' ? { ORDER_MODE: 'best-effort' } : {}),
                    },
                };
            } catch { /* keep unsupported bars like perfect_gold experimental */ }
        } else if (row.table === 'gem_cutting_table') {
            const gem = row.row.replace(/_cutting$/, '');
            const invRecipe = invRecipeByName.get(`cut-${gem}`);
            if (invRecipe) {
                inputs = invRecipe.inputs.map((i) => ({ itemId: i.id, countPerUnit: i.units }));
                inputsMap = Object.fromEntries(inputs.map((i) => [i.itemId, i.countPerUnit]));
                const prodUnits = invRecipe.productUnits ?? 1;
                outputs = [{ itemId: invRecipe.product, countPerUnit: prodUnits }];
                outputsMap = { [invRecipe.product]: prodUnits };
                location = HUB_TILES.draynor;
                aioKey = 'skiller:crafting:inventory';
                routeConfig = {
                    aioCategory: 'skiller',
                    aioRoute: 'crafting:inventory',
                    script: 'scripts/aio-skiller.ts',
                    skill: 'crafting',
                    method: 'inventory',
                    table: row.table,
                    row: row.row,
                    requiredLevel: Math.max(1, invRecipe.level),
                    ...(invRecipe.tools.length > 0 ? { requiredTools: invRecipe.tools } : {}),
                    defaultArgs: [invRecipe.name],
                    defaultEnv: {
                        MAX_MAKE: '1',
                        CAP: '600',
                        ...(invRecipe.members ? { MEMBERS: '1' } : {}),
                    },
                };
            }
        }

        register({
            id,
            workerId: family,
            family,
            kind,
            label: `${skillCap}: ${row.row.replace(/_/g, ' ')}`,
            skill: skillCap,
            skills: [skillCap],
            config: routeConfig,
            baselineRate: {
                xpPerTick,
                skillXpPerTick: { [skillCap]: xpPerTick },
                unitsPerTick,
                gpPerTick: 0,
                setupTicks: 12,
                minBatchUnits,
                confidence: 'model',
                ...(Object.keys(outputsMap).length > 0 ? { outputsPerUnit: outputsMap } : {}),
                ...(Object.keys(inputsMap).length > 0 ? { inputsPerUnit: inputsMap } : {}),
            },
            ...(inputs.length > 0 ? { inputs } : {}),
            ...(outputs.length > 0 ? { outputs } : {}),
            ...(location ? { location } : {}),
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 2b. Enchanting and potion-decanting recipe producers backed by bank-artisan workers.
    for (const spec of ENCHANT_PRODUCE_SPECS) {
        const recipe = itemMagicRecipe(spec.mode);
        const id = `bank-artisan:magic-${spec.mode.replace(':', '-')}`;
        const inputs = Object.entries(recipe.inputs).map(([itemId, countPerUnit]) => ({
            itemId: Number(itemId),
            countPerUnit,
        }));
        const outputs = [{ itemId: recipe.product, countPerUnit: recipe.output }];
        register({
            id,
            workerId: 'bank-artisan',
            family: 'bank-artisan',
            kind: 'produce',
            label: spec.label,
            skill: 'Magic',
            skills: ['Magic'],
            config: {
                aioCategory: 'skiller',
                aioRoute: 'magic:items',
                script: 'scripts/aio-skiller.ts',
                skill: 'magic',
                method: 'items',
                requiredLevel: recipe.level,
                defaultArgs: [spec.mode, '-', '1', '1200'],
                ...(recipe.members ? { defaultEnv: { MEMBERS: '1' } } : {}),
            },
            baselineRate: {
                xpPerTick: spec.xpPerTick,
                skillXpPerTick: { Magic: spec.xpPerTick },
                unitsPerTick: 0.25,
                gpPerTick: 0,
                setupTicks: 8,
                minBatchUnits: 1,
                confidence: 'model',
                inputsPerUnit: recipe.inputs,
                outputsPerUnit: { [recipe.product]: recipe.output },
            },
            inputs,
            outputs,
            location: HUB_TILES.draynor,
            trust: trustFor(id, 'skiller:magic:items'),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    const isExposedInventoryRecipe = (name: string): boolean =>
        name.startsWith('decant:')
        || /^string-(sapphire|emerald|ruby|diamond|dragonstone)-amulet$/.test(name)
        || name === 'cut-bow:unstrung_magic_shortbow'
        || name === 'bow-string:magic_shortbow'
        || (name.startsWith('leather:') && (name.includes('dragonhide') || name.includes('dragon_vambraces') || name.includes('dhide')))
        || name === 'poison:dragon-dagger'
        || name === 'poison:rune-arrow'
        || name === 'brew:weapon_poison'
        || name.startsWith('grind:')
        || name.startsWith('identify:')
        || name === 'strip:swamp-toad';

    for (const r of inventoryRecipes()) {
        if (!isExposedInventoryRecipe(r.name)) continue;
        const id = `bank-artisan:${r.name.replace(/:/g, '-')}`;
        if (activities.has(id)) continue;
        const inputs = r.inputs.map((i) => ({ itemId: i.id, countPerUnit: i.units }));
        const inputsMap = Object.fromEntries(inputs.map((i) => [i.itemId, i.countPerUnit]));
        const outUnits = r.productUnits ?? 1;
        const outputs = [{ itemId: r.product, countPerUnit: outUnits }];
        const reqQuests = r.skill === 'Herblore' && (r.name.startsWith('brew:') || (r.name.startsWith('identify:') && r.level >= 3)) ? ['druid'] : undefined;
        // Server XP of one unit (the data holds tenths of base XP). An unlock sizes its inputs from it.
        const exp = inventoryRecipeExp(r.name);
        const xpPerUnit = exp !== undefined ? (exp * XP_MULTIPLIER) / 10 : undefined;
        const unitsPerTick = 0.4;
        const xpPerTick = xpPerUnit !== undefined ? Math.round(xpPerUnit * unitsPerTick * 100) / 100 : r.xp ? 150 : 0;
        register({
            id,
            workerId: 'bank-artisan',
            family: 'bank-artisan',
            kind: 'produce',
            label: `${r.skill}: ${r.name.replace(/[:_-]/g, ' ')}`,
            skill: r.skill,
            skills: [r.skill],
            config: {
                aioCategory: 'skiller',
                aioRoute: 'crafting:inventory',
                script: 'scripts/aio-skiller.ts',
                skill: 'crafting',
                method: 'inventory',
                requiredLevel: r.level,
                ...(reqQuests ? { requiredQuests: reqQuests } : {}),
                ...(r.tools.length > 0 ? { requiredTools: r.tools } : {}),
                ...(xpPerUnit !== undefined ? { xpPerUnit } : {}),
                defaultArgs: [r.name],
                defaultEnv: {
                    MAX_MAKE: '1',
                    CAP: '600',
                    ...(r.members ? { MEMBERS: '1' } : {}),
                },
            },
            baselineRate: {
                xpPerTick,
                ...(xpPerTick > 0 ? { skillXpPerTick: { [r.skill]: xpPerTick } } : {}),
                unitsPerTick,
                gpPerTick: 0,
                setupTicks: 8,
                minBatchUnits: 1,
                confidence: 'model',
                inputsPerUnit: inputsMap,
                outputsPerUnit: { [r.product]: outUnits },
            },
            inputs,
            outputs,
            location: HUB_TILES.draynor,
            trust: trustFor(id, 'skiller:crafting:inventory'),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    for (const r of jewelleryRecipes()) {
        const id = `bank-artisan:jewellery-${r.name}`;
        if (activities.has(id)) continue;
        const inputs = r.inputs.map((i) => ({ itemId: i.id, countPerUnit: i.units }));
        const inputsMap = Object.fromEntries(inputs.map((i) => [i.itemId, i.countPerUnit]));
        const outputs = [{ itemId: r.product, countPerUnit: 1 }];
        register({
            id,
            workerId: 'bank-artisan',
            family: 'bank-artisan',
            kind: 'produce',
            label: `Craft ${r.name.replace(/_/g, ' ')} at Al Kharid furnace`,
            skill: 'Crafting',
            skills: ['Crafting'],
            config: {
                aioCategory: 'skiller',
                aioRoute: 'crafting:jewellery-trip',
                script: 'scripts/aio-skiller.ts',
                skill: 'crafting',
                method: 'jewellery-trip',
                requiredLevel: r.level,
                ...(r.tools.length > 0 ? { requiredTools: r.tools } : {}),
                defaultEnv: {
                    RECIPE: r.name,
                    TARGET: '1',
                    BATCH: '13',
                    CAP: '1500',
                    RETURN_TICKS: '100',
                    RESERVE: '0',
                    ...(r.members ? { MEMBERS: '1' } : {}),
                },
            },
            baselineRate: {
                xpPerTick: 160,
                skillXpPerTick: { Crafting: 160 },
                unitsPerTick: 0.2,
                gpPerTick: 0,
                setupTicks: 12,
                minBatchUnits: 1,
                confidence: 'model',
                inputsPerUnit: inputsMap,
                outputsPerUnit: { [r.product]: 1 },
            },
            inputs,
            outputs,
            location: HUB_TILES.alkharid,
            trust: trustFor(id, 'skiller:crafting:jewellery-trip'),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 2c. Self-sustaining PvP BiS supply-chain producers backed by verified skiller/runecraft routes.
    const pvpSupplyProducers: readonly {
        readonly id: string;
        readonly family: WorkerFamily;
        readonly kind: WorkerKind;
        readonly label: string;
        readonly skill: string;
        readonly aioRoute: string;
        readonly routeSkill: string;
        readonly routeMethod: string;
        readonly requiredLevel: number;
        readonly requiredSkills?: Readonly<Record<string, number>>;
        readonly requiredQuests?: readonly string[];
        readonly requiredTools?: readonly number[];
        readonly requiredToolAnyOf?: readonly (readonly number[])[];
        readonly coinsRequired?: number;
        readonly defaultArgs?: readonly string[];
        readonly defaultEnv?: Readonly<Record<string, string>>;
        readonly inputs?: readonly ActivityIO[];
        readonly outputs: readonly ActivityIO[];
        readonly location: WorkerTile;
        readonly spotId?: string;
        readonly maxConcurrentAccounts?: number;
        readonly xpPerTick: number;
        readonly unitsPerTick: number;
        readonly minBatchUnits: number;
        // Pack-only/at-site or unverified routes remain experimental until bank-and-walk qualification passes.
        readonly experimental?: boolean;
    }[] = [
        // Banked Al Kharid dragonhide tanning (TAN_BANKED=1 runs multi-trip Al Kharid bank <-> Ellis bulk Tan-All)
        { id: 'bank-artisan:tanning-black-dragonhide', family: 'bank-artisan', kind: 'produce', label: 'Tan black dragonhide at Al Kharid', skill: 'Crafting', aioRoute: 'crafting:tanning', routeSkill: 'crafting', routeMethod: 'tanning', requiredLevel: 1, coinsRequired: 540, defaultArgs: ['black', '27', '600'], defaultEnv: { TAN_BANKED: '1', TAN_KIND: 'black' }, inputs: [{ itemId: 1747, countPerUnit: 1 }], outputs: [{ itemId: 2509, countPerUnit: 1 }], location: HUB_TILES.alkharid, xpPerTick: 0, unitsPerTick: 0.25, minBatchUnits: 27 },
        { id: 'bank-artisan:tanning-blue-dragonhide', family: 'bank-artisan', kind: 'produce', label: 'Tan blue dragonhide at Al Kharid', skill: 'Crafting', aioRoute: 'crafting:tanning', routeSkill: 'crafting', routeMethod: 'tanning', requiredLevel: 1, coinsRequired: 540, defaultArgs: ['blue', '27', '600'], defaultEnv: { TAN_BANKED: '1', TAN_KIND: 'blue' }, inputs: [{ itemId: 1751, countPerUnit: 1 }], outputs: [{ itemId: 2505, countPerUnit: 1 }], location: HUB_TILES.alkharid, xpPerTick: 0, unitsPerTick: 0.25, minBatchUnits: 27 },
        { id: 'bank-artisan:tanning-green-dragonhide', family: 'bank-artisan', kind: 'produce', label: 'Tan green dragonhide at Al Kharid', skill: 'Crafting', aioRoute: 'crafting:tanning', routeSkill: 'crafting', routeMethod: 'tanning', requiredLevel: 1, coinsRequired: 540, defaultArgs: ['green', '27', '600'], defaultEnv: { TAN_BANKED: '1', TAN_KIND: 'green' }, inputs: [{ itemId: 1753, countPerUnit: 1 }], outputs: [{ itemId: 1745, countPerUnit: 1 }], location: HUB_TILES.alkharid, xpPerTick: 0, unitsPerTick: 0.25, minBatchUnits: 27 },
        // Banked coal, gold, and Heroes' Guild runite ore mining via mining:ore profiles
        { id: 'gather:mining-coal', family: 'gather', kind: 'gather', label: 'Mine and bank coal at Mining Guild / Barbarian Village', skill: 'Mining', aioRoute: 'mining:ore', routeSkill: 'mining', routeMethod: 'ore', requiredLevel: 30, defaultEnv: { ORE_PROFILE: 'coal', CAP: '3000' }, outputs: [{ itemId: 453, countPerUnit: 1 }], location: HUB_TILES.falador_east, spotId: 'mining-guild-coal', maxConcurrentAccounts: 4, xpPerTick: 70, unitsPerTick: 0.1, minBatchUnits: 27 },
        { id: 'gather:mining-gold', family: 'gather', kind: 'gather', label: 'Mine and bank gold ore at Crafting Guild / Rimmington', skill: 'Mining', aioRoute: 'mining:ore', routeSkill: 'mining', routeMethod: 'ore', requiredLevel: 40, defaultEnv: { ORE_PROFILE: 'gold', CAP: '3000' }, outputs: [{ itemId: 444, countPerUnit: 1 }], location: HUB_TILES.falador_west, spotId: 'rimmington-gold', maxConcurrentAccounts: 3, xpPerTick: 75, unitsPerTick: 0.08, minBatchUnits: 27 },
        { id: 'gather:mining-heroes-runite', family: 'gather', kind: 'gather', label: "Mine and bank runite ore in Heroes' Guild basement", skill: 'Mining', aioRoute: 'mining:ore', routeSkill: 'mining', routeMethod: 'ore', requiredLevel: 85, requiredSkills: { Mining: 85, Hitpoints: 75 }, requiredQuests: ['hero'], defaultEnv: { ORE_PROFILE: 'heroes-runite', CAP: '3000' }, outputs: [{ itemId: 451, countPerUnit: 1 }], location: HUB_TILES.falador_west, spotId: 'heroes-guild-runite', maxConcurrentAccounts: 2, xpPerTick: 50, unitsPerTick: 0.02, minBatchUnits: 5 },
        // Normal logs (arrow shafts) & Magic logs (Magic shortbow fletching chain; WOOD_GROVE=native-processing selects Seers magic grove)
        { id: 'gather:woodcutting-normal', family: 'gather', kind: 'gather', label: 'Chop and bank normal logs at Draynor', skill: 'Woodcutting', aioRoute: 'woodcutting:yews', routeSkill: 'woodcutting', routeMethod: 'yews', requiredLevel: 1, defaultEnv: { REGION: 'draynor', TREE: 'normal', CAP: '3000' }, outputs: [{ itemId: 1511, countPerUnit: 1 }], location: HUB_TILES.draynor, spotId: 'draynor-normal-trees', maxConcurrentAccounts: 6, xpPerTick: 45, unitsPerTick: 0.22, minBatchUnits: 27 },
        { id: 'gather:woodcutting-magic', family: 'gather', kind: 'gather', label: 'Chop and bank Magic logs south of Seers', skill: 'Woodcutting', aioRoute: 'woodcutting:yews', routeSkill: 'woodcutting', routeMethod: 'yews', requiredLevel: 75, requiredToolAnyOf: [[1359, 1357, 1355, 1361, 1353, 1349, 1351]], defaultEnv: { TREE: 'magic', REGION: 'seers', WOOD_GROVE: 'native-processing', CAP: '3000' }, outputs: [{ itemId: 1513, countPerUnit: 1 }], location: { x: 2692, z: 3425, level: 0 }, spotId: 'seers-magic-trees', maxConcurrentAccounts: 3, xpPerTick: 90, unitsPerTick: 0.025, minBatchUnits: 27 },
        // Raw sharks, banked Karambwanji -> Raw Karambwan -> Cooked Karambwan combo food & Cooked Shark
        { id: 'gather:fishing-raw-shark', family: 'gather', kind: 'gather', label: 'Harpoon and bank raw sharks at Catherby', skill: 'Fishing', aioRoute: 'fishing:shark', routeSkill: 'fishing', routeMethod: 'shark', requiredLevel: 76, requiredSkills: { Fishing: 76, Hitpoints: 40 }, requiredTools: [311], defaultEnv: { RAW_ONLY: '1' }, outputs: [{ itemId: 383, countPerUnit: 1 }], location: HUB_TILES.catherby, spotId: 'catherby-sharks', maxConcurrentAccounts: 6, xpPerTick: 28, unitsPerTick: 0.09, minBatchUnits: 26 },
        { id: 'gather:fishing-karambwanji', family: 'gather', kind: 'gather', label: 'Net and bank karambwanji bait south of Tai Bwo Wannai', skill: 'Fishing', aioRoute: 'fishing:staged', routeSkill: 'fishing', routeMethod: 'staged', requiredLevel: 5, requiredTools: [303], defaultEnv: { METHOD: 'karambwanji', BANKED: '1', CAP: '3000' }, outputs: [{ itemId: 3150, countPerUnit: 1 }], location: { x: 2801, z: 3009, level: 0 }, spotId: 'karambwanji-lake', maxConcurrentAccounts: 4, xpPerTick: 25, unitsPerTick: 0.25, minBatchUnits: 27 },
        { id: 'gather:fishing-karambwan', family: 'gather', kind: 'gather', label: 'Catch and bank raw karambwan at Musa Point', skill: 'Fishing', aioRoute: 'fishing:staged', routeSkill: 'fishing', routeMethod: 'staged', requiredLevel: 65, requiredQuests: ['tbwt'], requiredToolAnyOf: [[3157, 3159]], defaultEnv: { METHOD: 'karambwan', BANKED: '1', CAP: '3000' }, inputs: [{ itemId: 3150, countPerUnit: 1 }], outputs: [{ itemId: 3142, countPerUnit: 1 }], location: { x: 2901, z: 3113, level: 0 }, spotId: 'karambwan-point', maxConcurrentAccounts: 4, xpPerTick: 65, unitsPerTick: 0.14, minBatchUnits: 26 },
        { id: 'bank-artisan:cooking-shark', family: 'bank-artisan', kind: 'produce', label: 'Cook raw sharks at Catherby range', skill: 'Cooking', aioRoute: 'cooking:food', routeSkill: 'cooking', routeMethod: 'food', requiredLevel: 80, defaultEnv: { FOOD_TYPE: 'shark' }, inputs: [{ itemId: 383, countPerUnit: 1 }], outputs: [{ itemId: 385, countPerUnit: 1 }], location: HUB_TILES.catherby, xpPerTick: 420, unitsPerTick: 0.22, minBatchUnits: 28 },
        { id: 'bank-artisan:cooking-karambwan', family: 'bank-artisan', kind: 'produce', label: 'Cook raw karambwan into combo food at Catherby range', skill: 'Cooking', aioRoute: 'cooking:food', routeSkill: 'cooking', routeMethod: 'food', requiredLevel: 30, requiredQuests: ['tbwt'], defaultEnv: { FOOD_TYPE: 'karambwan' }, inputs: [{ itemId: 3142, countPerUnit: 1 }], outputs: [{ itemId: 3144, countPerUnit: 1 }], location: HUB_TILES.catherby, xpPerTick: 360, unitsPerTick: 0.22, minBatchUnits: 28 },
        // Rune arrow tipping (Rune arrowtips + Headless arrows -> Rune arrows)
        { id: 'bank-artisan:fletching-rune-arrows', family: 'bank-artisan', kind: 'produce', label: 'Tip headless arrows with rune arrowtips', skill: 'Fletching', aioRoute: 'fletching:arrows', routeSkill: 'fletching', routeMethod: 'arrows', requiredLevel: 75, defaultEnv: { MODE: 'native-arrows', TIP_TYPE: 'rune', MAX_MAKE: '90', HEADLESS_RESERVE: '200', TIP_RESERVE: '5' }, inputs: [{ itemId: 44, countPerUnit: 1, reserve: 5, minInputSurplus: 15 }, { itemId: 53, countPerUnit: 1, reserve: 200, minInputSurplus: 15 }], outputs: [{ itemId: 892, countPerUnit: 1 }], location: HUB_TILES.draynor, xpPerTick: 1400, unitsPerTick: 1.5, minBatchUnits: 90 },
        // Dedicated PvP runecrafting altars (Air, Water, Earth, Fire, Cosmic, Nature, Law)
        { id: 'runecraft:bank-craft-air', family: 'runecraft', kind: 'produce', label: 'Craft air runes from banked essence', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 1, requiredQuests: ['runemysteries'], requiredTools: [1438], defaultEnv: { RUNE_ALTAR: 'air' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 556, countPerUnit: 1 }], location: HUB_TILES.falador_east, xpPerTick: 45, unitsPerTick: 0.16, minBatchUnits: 27 },
        { id: 'runecraft:bank-craft-water', family: 'runecraft', kind: 'produce', label: 'Craft water runes from banked essence', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 5, requiredQuests: ['runemysteries'], requiredTools: [1444], defaultEnv: { RUNE_ALTAR: 'water' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 555, countPerUnit: 1 }], location: HUB_TILES.falador_east, xpPerTick: 48, unitsPerTick: 0.16, minBatchUnits: 27 },
        { id: 'runecraft:bank-craft-earth', family: 'runecraft', kind: 'produce', label: 'Craft earth runes from banked essence', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 9, requiredQuests: ['runemysteries'], requiredTools: [1440], defaultEnv: { RUNE_ALTAR: 'earth' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 557, countPerUnit: 1 }], location: HUB_TILES.falador_east, xpPerTick: 50, unitsPerTick: 0.16, minBatchUnits: 27 },
        { id: 'runecraft:bank-craft-fire', family: 'runecraft', kind: 'produce', label: 'Craft fire runes from banked essence', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 14, requiredQuests: ['runemysteries'], requiredTools: [1442], defaultEnv: { RUNE_ALTAR: 'fire' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 554, countPerUnit: 1 }], location: HUB_TILES.falador_east, xpPerTick: 54, unitsPerTick: 0.16, minBatchUnits: 27 },
        { id: 'runecraft:bank-craft-cosmic', family: 'runecraft', kind: 'produce', label: 'Craft cosmic runes at Zanaris altar', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 27, requiredQuests: ['runemysteries', 'zanaris'], requiredTools: [1454, 772], defaultEnv: { RUNE_ALTAR: 'cosmic' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 564, countPerUnit: 1 }], location: HUB_TILES.draynor, xpPerTick: 58, unitsPerTick: 0.14, minBatchUnits: 27 },
        { id: 'runecraft:bank-craft-nature', family: 'runecraft', kind: 'produce', label: 'Craft nature runes from Shilo Village bank', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 44, requiredQuests: ['runemysteries', 'zombiequeen'], requiredTools: [1462], defaultEnv: { RUNE_ALTAR: 'nature' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 561, countPerUnit: 1 }], location: { x: 2852, z: 2955, level: 0 }, xpPerTick: 55, unitsPerTick: 0.12, minBatchUnits: 27 },
        { id: 'runecraft:bank-craft-law', family: 'runecraft', kind: 'produce', label: 'Craft law runes on Entrana from Draynor bank', skill: 'Runecraft', aioRoute: 'runecraft:bank-craft', routeSkill: 'runecraft', routeMethod: 'bank-craft', requiredLevel: 54, requiredQuests: ['runemysteries'], requiredTools: [1458], defaultEnv: { RUNE_ALTAR: 'law' }, inputs: [{ itemId: 1436, countPerUnit: 1 }], outputs: [{ itemId: 563, countPerUnit: 1 }], location: HUB_TILES.draynor, xpPerTick: 60, unitsPerTick: 0.12, minBatchUnits: 27 },
    ];

    for (const p of pvpSupplyProducers) {
        if (activities.has(p.id)) continue;
        const inputsMap = p.inputs ? Object.fromEntries(p.inputs.map((i) => [i.itemId, i.countPerUnit])) : undefined;
        const outputsMap = Object.fromEntries(p.outputs.map((o) => [o.itemId, o.countPerUnit]));
        const setupTicks = estimateTravelTicksFromNearestBank(p.location, travelBanks) + 6;
        register({
            id: p.id,
            workerId: p.family,
            family: p.family,
            kind: p.kind,
            label: p.label,
            skill: p.skill,
            skills: [p.skill],
            ...(p.spotId ? { spotId: p.spotId } : {}),
            ...(p.maxConcurrentAccounts ? { maxConcurrentAccounts: p.maxConcurrentAccounts } : {}),
            config: {
                aioCategory: 'skiller',
                aioRoute: p.aioRoute,
                script: 'scripts/aio-skiller.ts',
                skill: p.routeSkill,
                method: p.routeMethod,
                requiredLevel: p.requiredLevel,
                ...(p.requiredSkills ? { requiredSkills: p.requiredSkills } : {}),
                ...(p.requiredQuests ? { requiredQuests: p.requiredQuests } : {}),
                ...(p.requiredTools ? { requiredTools: p.requiredTools } : {}),
                ...(p.requiredToolAnyOf ? { requiredToolAnyOf: p.requiredToolAnyOf } : {}),
                ...(p.coinsRequired !== undefined ? { coinsRequired: p.coinsRequired } : {}),
                ...(p.defaultArgs ? { defaultArgs: p.defaultArgs } : {}),
                ...(p.defaultEnv ? { defaultEnv: p.defaultEnv } : {}),
            },
            baselineRate: {
                xpPerTick: p.xpPerTick,
                ...(p.xpPerTick > 0 ? { skillXpPerTick: { [p.skill]: p.xpPerTick } } : {}),
                unitsPerTick: p.unitsPerTick,
                gpPerTick: 0,
                setupTicks,
                minBatchUnits: p.minBatchUnits,
                confidence: 'model',
                ...(inputsMap ? { inputsPerUnit: inputsMap } : {}),
                outputsPerUnit: outputsMap,
            },
            ...(p.inputs ? { inputs: p.inputs } : {}),
            outputs: p.outputs,
            location: p.location,
            trust: p.experimental
                ? trustFor(p.id, null)
                : trustFor(p.id, p.aioRoute === 'fishing:staged' && p.defaultEnv?.BANKED === '1' ? 'skiller:fishing:staged-banked' : `skiller:${p.aioRoute}`),
            protectedAllowed: opts.launchQualifiedIds?.has(p.id) ?? false,
        });
    }

    // 3. Fighter profiles.
    for (const spec of FIGHTER_SPECS) {
        const mode = spec.mode ?? spec.target;
        const aioKey = `fighter:${mode}`;
        const id = `combat:${spec.target}`;
        const setupTicks = estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 10;
        const inputsMap: Record<number, number> = {};
        if (spec.inputs) {
            for (const i of spec.inputs) inputsMap[i.itemId] = i.countPerUnit;
        }
        const outputsMap: Record<number, number> = {};
        if (spec.outputs) {
            for (const o of spec.outputs) outputsMap[o.itemId] = o.countPerUnit;
        }
        register({
            id,
            workerId: 'combat',
            family: 'combat',
            kind: 'train',
            label: spec.label,
            skill: spec.skill,
            skills: spec.skills,
            ...(spec.spotId ? { spotId: spec.spotId } : {}),
            ...(spec.maxConcurrentAccounts ? { maxConcurrentAccounts: spec.maxConcurrentAccounts } : {}),
            config: {
                aioCategory: 'fighter',
                aioRoute: mode,
                target: mode,
                script: spec.script,
                ...(spec.requiredSkills ? { requiredSkills: spec.requiredSkills } : {}),
                ...(spec.requiredQuests ? { requiredQuests: spec.requiredQuests } : {}),
                // aio-fighter.ts runs with the eat guard, which eats only GUARD_FOOD_IDS: a floor that names no food
                // counts those and not cake or bread.
                ...(spec.combatSurvivability
                    ? { combatSurvivability: { foodIds: GUARD_FOOD_IDS, ...spec.combatSurvivability } }
                    : {}),
                ...(spec.defaultEnv ? { defaultEnv: spec.defaultEnv } : {}),
                ...(spec.startArea ? { startArea: spec.startArea } : {}),
                ...(spec.maxSkillXp ? { maxSkillXp: spec.maxSkillXp } : {}),
                ...(spec.kit ? { requiredItems: spec.kit } : {}),
                ...(spec.startTile ? { startTile: spec.startTile } : {}),
            },
            baselineRate: {
                xpPerTick: spec.xpPerTick,
                skillXpPerTick: { [spec.skill]: spec.xpPerTick },
                unitsPerTick: spec.unitsPerTick,
                gpPerTick: spec.gpPerTick,
                setupTicks,
                minBatchUnits: spec.minBatchUnits,
                confidence: 'model',
                ...(spec.riskPerHour !== undefined ? { riskPerHour: spec.riskPerHour } : {}),
                ...(Object.keys(inputsMap).length > 0 ? { inputsPerUnit: inputsMap } : {}),
                ...(Object.keys(outputsMap).length > 0 ? { outputsPerUnit: outputsMap } : {}),
            },
            ...(spec.inputs ? { inputs: spec.inputs } : {}),
            ...(spec.outputs ? { outputs: spec.outputs } : {}),
            location: spec.location,
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 4. Boss encounters (mapped to combat family).
    for (const spec of BOSS_SPECS) {
        const aioKey = `boss:${spec.boss}`;
        const id = `combat:boss-${spec.boss}`;
        const setupTicks = estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 18;
        const outputsMap: Record<number, number> = {};
        if (spec.outputs) {
            for (const o of spec.outputs) outputsMap[o.itemId] = o.countPerUnit;
        }
        register({
            id,
            workerId: 'combat',
            family: 'combat',
            kind: spec.boss.includes('trawler') ? 'gather' : 'train',
            label: spec.label,
            skill: spec.skill,
            skills: spec.skills,
            ...(spec.spotId ? { spotId: spec.spotId } : {}),
            ...(spec.maxConcurrentAccounts ? { maxConcurrentAccounts: spec.maxConcurrentAccounts } : {}),
            config: {
                aioCategory: 'boss',
                aioRoute: spec.boss,
                boss: spec.boss,
                script: spec.script,
                ...(spec.requiredSkills ? { requiredSkills: spec.requiredSkills } : {}),
                ...(spec.requiredQuests ? { requiredQuests: spec.requiredQuests } : {}),
                ...(spec.combatSurvivability ? { combatSurvivability: spec.combatSurvivability } : {}),
                ...(spec.kit ? { requiredItems: spec.kit } : {}),
                ...(spec.startArea ? { startArea: spec.startArea } : {}),
                ...(spec.startTile ? { startTile: spec.startTile } : {}),
            },
            baselineRate: {
                xpPerTick: spec.xpPerTick,
                skillXpPerTick: { [spec.skill]: spec.xpPerTick },
                unitsPerTick: spec.unitsPerTick,
                gpPerTick: spec.gpPerTick,
                setupTicks,
                minBatchUnits: spec.minBatchUnits,
                confidence: 'model',
                riskPerHour: spec.riskPerHour,
                ...(Object.keys(outputsMap).length > 0 ? { outputsPerUnit: outputsMap } : {}),
            },
            ...(spec.outputs ? { outputs: spec.outputs } : {}),
            location: spec.location,
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 5. Quest modes + all generated quests.
    for (const spec of QUEST_MODE_SPECS) {
        const aioKey = `quester:mode:${spec.mode}`;
        const id = `quest:mode-${spec.mode}`;
        const setupTicks = estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 8;
        register({
            id,
            workerId: 'quest',
            family: 'quest',
            kind: 'quest',
            label: spec.label,
            config: {
                aioCategory: 'quester',
                aioRoute: `mode:${spec.mode}`,
                mode: spec.mode,
                script: spec.script,
            },
            baselineRate: {
                xpPerTick: 50,
                unitsPerTick: 0.003,
                gpPerTick: 0,
                setupTicks,
                minBatchUnits: 1,
                confidence: 'model',
            },
            ...(spec.location ? { location: spec.location } : {}),
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    const questDefByFolder = new Map<string, { id: number; name: string; key: string }>();
    try {
        for (const qd of questDefinitions()) {
            const folder = questFolder(qd.key);
            questDefByFolder.set(folder, qd);
        }
    } catch { /* fallback if quest interface file absent in synthetic test root */ }

    const questBySlug = new Map<string, { label: string; qp: number; xpTotal: number; skills: string[]; folder: string }>();
    for (const q of questsJson) {
        const folder = q.folder ?? QUEST_FOLDER_BY_VARP[q.varp] ?? `quest_${q.varp}`;
        const slug = questSlugFromFolder(folder);
        const def = questDefByFolder.get(folder);
        const xpTotal = q.xp.reduce((sum, x) => sum + x.xp * XP_MULTIPLIER, 0);
        const qSkills = [...new Set(q.xp.map((x) => titleCase(x.skill)))];
        questBySlug.set(slug, {
            label: def?.name ?? slug,
            qp: q.questPoints,
            xpTotal,
            skills: qSkills,
            folder,
        });
    }

    const genDir = join(root, 'scripts', 'generated');
    const genFiles = preReadGenFiles !== undefined
        ? preReadGenFiles
        : existsSync(genDir)
            ? (() => { try { return readdirSync(genDir); } catch { return null; } })()
            : null;
    if (genFiles) {
        for (const f of genFiles) {
            if (!f.endsWith('.ts') || f.endsWith('.test.ts') || f === 'quest-lib.ts') continue;
            if (!f.startsWith('quest-') && f !== 'dwarfcannon.ts' && f !== 'waterfall.ts') continue;
            const slug = f.replace(/^quest-/, '').replace(/\.ts$/, '');
            if (slug.endsWith('-owned') || questBySlug.has(slug)) continue;
            questBySlug.set(slug, { label: slug, qp: 1, xpTotal: 0, skills: [], folder: `quest_${slug}` });
        }
    }

    const EXTRA_QUEST_SKILLS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
        // quest-arena.ts kills the ogre, scorpion and Bouncer with fire spells under Protect from Melee (Prayer 43);
        // Fire Blast (Magic 59) is the weakest spell of a bench case (extra:sweep-arena-after-grandtree, Magic 73). Live
        // accounts with Prayer 1 failed at "step protect from melee on" by Jeremy's cell.
        arena: { Magic: 59, Prayer: 43 },
        // quest-merlin.ts turns on Protect from Melee for Sir Mordred and the chaos altar and fails when it will not
        // hold (live InTheSack, Prayer 1: "fail step protect from melee on").
        merlin: { Prayer: 43 },
        horror: { Magic: 75 },
        magearena: { Magic: 60 },
        hero: { Cooking: 53, Fishing: 53, Herblore: 25, Mining: 50 },
        legends: { Agility: 50, Crafting: 50, Herblore: 45, Mining: 52, Prayer: 42, Smithing: 50, Strength: 50, Thieving: 50, Woodcutting: 50 },
        mm: { Agility: 30, Prayer: 43 },
    };
    const EXTRA_QUEST_PREREQS: Readonly<Record<string, readonly string[]>> = {
        biohazard: ['elena'],
    };
    // Quest scripts that fight with melee and no HP or food check before the attack: quest-priestperil.ts kill() on the
    // Temple guardian, quest-biohazard.ts on the sick mourner, dwarfcannon.ts at the goblin railings. Their only guard
    // is the flee at 30% HP, one hit at 10 to 18 max HP (live deaths at 18 HP to the Temple guardian, 31 HP with
    // Strength 1 to the Mourner, 10 HP at the railings). The floor refuses weak accounts and stages food in the bank.
    const QUEST_FIGHT_FLOORS: Readonly<Record<string, {
        readonly skills?: Readonly<Record<string, number>>;
        readonly survivability: CombatSurvivabilityFloor;
    }>> = {
        priestperil: { skills: { Attack: 20, Strength: 20 }, survivability: { minHitpoints: 30, minFoodCount: 6 } },
        biohazard: { skills: { Attack: 10, Strength: 10 }, survivability: { minHitpoints: 25, minFoodCount: 8 } },
        dwarfcannon: { survivability: { minHitpoints: 20, minFoodCount: 6 } },
        // quest-fenk.ts fights the level 51 Experiment (fenk_experiment_1, HP 40 / Atk 40 / Str 50) for the mausoleum key.
        fenk: { skills: { Attack: 20, Strength: 20 }, survivability: { minHitpoints: 30, minFoodCount: 8 } },
    };

    for (const [slug, meta] of [...questBySlug.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const aioKey = `quester:quest:${slug}`;
        const id = `quest:${slug}`;
        const estTicks = QUEST_ESTIMATE_TICKS[slug] ?? 450;
        const xpPerTick = Math.round((meta.xpTotal / estTicks) * 100) / 100;
        const unitsPerTick = Math.round((1 / estTicks) * 100000) / 100000;
        const requiredSkills: Record<string, number> = {};
        for (const [sk, lvl] of Object.entries(QUEST_SKILLS[slug] ?? {})) {
            requiredSkills[titleCase(sk)] = lvl;
        }
        for (const [sk, lvl] of Object.entries(EXTRA_QUEST_SKILLS[slug] ?? {})) {
            requiredSkills[sk] = Math.max(requiredSkills[sk] ?? 1, lvl);
        }
        const fight = QUEST_FIGHT_FLOORS[slug];
        for (const [sk, lvl] of Object.entries(fight?.skills ?? {})) {
            requiredSkills[sk] = Math.max(requiredSkills[sk] ?? 1, lvl);
        }
        const requiredQuests = [...new Set([...(QUEST_PREREQUISITES[slug] ?? []), ...(EXTRA_QUEST_PREREQS[slug] ?? [])])];
        register({
            id,
            workerId: 'quest',
            family: 'quest',
            kind: 'quest',
            label: `Quest: ${meta.label}`,
            questSlug: slug,
            ...(meta.skills.length > 0 ? { skills: meta.skills } : {}),
            config: {
                aioCategory: 'quester',
                aioRoute: `quest:${slug}`,
                questSlug: slug,
                questName: meta.label,
                questPoints: meta.qp,
                ...(Object.keys(requiredSkills).length > 0 ? { requiredSkills } : {}),
                ...(requiredQuests.length > 0 ? { requiredQuests } : {}),
                ...(fight ? { combatSurvivability: fight.survivability } : {}),
                // A quest-<slug>.ts quest runs through the quest sweep (aio-quester sweep <slug>,
                // packages/workers/src/quest/sweep.ts): it stages the preset's items from the bank, shops and gathering,
                // walks to the start tile and reads a started journal before the script runs. The sweep has no route to
                // dwarfcannon.ts or waterfall.ts, so those two run their scripts alone.
                // The preflight of a sweep quest asks for the items and coins that the sweep can take only from the bank
                // (packages/brain/src/preflight.ts questSweepRequirements). The sweep spends the coins down to 0, so the
                // quest keeps no operating float.
                ...(meta.folder === 'quest_mcannon' || meta.folder === 'quest_waterfall'
                    ? { script: `scripts/generated/${meta.folder === 'quest_mcannon' ? 'dwarfcannon.ts' : 'waterfall.ts'}` }
                    : { mode: 'sweep', operatingCoinFloat: 0 }),
                questResumable: questResumable(slug),
            },
            baselineRate: {
                xpPerTick,
                unitsPerTick,
                gpPerTick: 0,
                setupTicks: 24,
                minBatchUnits: 1,
                confidence: 'model',
            },
            location: HUB_TILES.lumbridge,
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 6. Market modes.
    for (const spec of MARKET_SPECS) {
        const aioKey = `market:${spec.mode}`;
        const id = `market:${spec.mode}`;
        const setupTicks = estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 6;
        register({
            id,
            workerId: 'market',
            family: 'market',
            kind: spec.kind,
            label: spec.label,
            config: {
                aioCategory: 'market',
                aioRoute: spec.mode,
                mode: spec.mode,
                script: spec.script,
            },
            baselineRate: {
                xpPerTick: 0,
                unitsPerTick: 0.4,
                gpPerTick: spec.gpPerTick,
                setupTicks,
                minBatchUnits: 1,
                confidence: 'model',
            },
            location: spec.location,
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 7. Logistics roles (+ explicit recovery & inspect).
    for (const spec of LOGISTICS_SPECS) {
        const aioKey = spec.role === 'recover-location' || spec.role === 'inspect' ? null : `logistics:${spec.role}`;
        const id = `logistics:${spec.role}`;
        const setupTicks = spec.setupTicks ?? (estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 6);
        const inputsMap = spec.inputs ? Object.fromEntries(spec.inputs.map((i) => [i.itemId, i.countPerUnit])) : {};
        const outputsMap = spec.outputs ? Object.fromEntries(spec.outputs.map((o) => [o.itemId, o.countPerUnit])) : {};
        register({
            id,
            workerId: 'logistics',
            family: 'logistics',
            kind: spec.kind,
            label: spec.label,
            config: {
                aioCategory: 'logistics',
                aioRoute: spec.role,
                role: spec.role,
                script: spec.script,
                ...(spec.requiredSkills ? { requiredSkills: spec.requiredSkills } : {}),
                ...(spec.requiredQuests ? { requiredQuests: spec.requiredQuests } : {}),
            },
            baselineRate: {
                xpPerTick: 0,
                unitsPerTick: spec.unitsPerTick ?? 0.2,
                gpPerTick: 0,
                setupTicks,
                minBatchUnits: spec.minBatchUnits ?? 1,
                confidence: 'model',
                ...(Object.keys(inputsMap).length > 0 ? { inputsPerUnit: inputsMap } : {}),
                ...(Object.keys(outputsMap).length > 0 ? { outputsPerUnit: outputsMap } : {}),
            },
            ...(spec.inputs ? { inputs: [...spec.inputs] } : {}),
            ...(spec.outputs ? { outputs: [...spec.outputs] } : {}),
            ...(spec.location ? { location: spec.location } : {}),
            trust: spec.role === 'recover-location' ? 'practice_passed' : trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    // 8. PvP modes.
    for (const spec of PVP_SPECS) {
        const aioKey = `pvp:${spec.mode}`;
        const id = `pvp:${spec.mode}`;
        const setupTicks = estimateTravelTicksFromNearestBank(spec.location, travelBanks) + 12;
        register({
            id,
            workerId: 'pvp',
            family: 'pvp',
            kind: 'pk',
            label: spec.label,
            skills: ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Magic', 'Prayer'],
            config: {
                aioCategory: 'pvp',
                aioRoute: spec.mode,
                mode: spec.mode,
                script: spec.script,
            },
            baselineRate: {
                xpPerTick: 0,
                unitsPerTick: 0.01,
                gpPerTick: 25,
                setupTicks,
                minBatchUnits: 1,
                riskPerHour: spec.riskPerHour,
                confidence: 'model',
            },
            location: spec.location,
            trust: trustFor(id, aioKey),
            protectedAllowed: opts.launchQualifiedIds?.has(id) ?? false,
        });
    }

    if (opts.extraActivities) {
        for (const extra of opts.extraActivities) register(extra);
    }

    // Release one-shot dbtables/items/pack caches populated by bank-artisan recipes during catalog build.
    clearArtisanRecipeCache();

    const catalog = buildActivityCatalogView(activities);

    if (!hasOverrides && cacheStamp !== undefined) {
        if (baseCatalogCache.size >= BASE_CATALOG_CACHE_LIMIT) {
            const oldestKey = baseCatalogCache.keys().next().value;
            if (oldestKey !== undefined) baseCatalogCache.delete(oldestKey);
        }
        baseCatalogCache.set(root, { stamp: cacheStamp, catalog });
    }
    return catalog;
}

// Isolated from createActivityCatalog so returned method closures never pin build-time JSON arrays in JSC lexical scope.
function buildActivityCatalogView(activities: Map<string, ActivityDefinition>): ActivityCatalog {
    // Build lookup indexes for fast O(1)/O(k) planner and demand queries.
    const byFamilyMap = new Map<WorkerFamily, ActivityDefinition[]>();
    const byKindMap = new Map<WorkerKind, ActivityDefinition[]>();
    const byOutputItemMap = new Map<number, ActivityDefinition[]>();
    const bySkillMap = new Map<string, ActivityDefinition[]>();
    const byQuestMap = new Map<string, ActivityDefinition[]>();

    for (const act of activities.values()) {
        const fList = byFamilyMap.get(act.family) ?? [];
        fList.push(act);
        byFamilyMap.set(act.family, fList);

        const kList = byKindMap.get(act.kind) ?? [];
        kList.push(act);
        byKindMap.set(act.kind, kList);

        const outIds = new Set<number>();
        for (const o of act.outputs ?? []) outIds.add(o.itemId);
        for (const k of Object.keys(act.baselineRate.outputsPerUnit ?? {})) outIds.add(Number(k));
        for (const itemId of outIds) {
            const list = byOutputItemMap.get(itemId) ?? [];
            list.push(act);
            byOutputItemMap.set(itemId, list);
        }

        const skillKeys = new Set<string>();
        if (act.skill) skillKeys.add(act.skill.toLowerCase());
        for (const s of act.skills ?? []) skillKeys.add(s.toLowerCase());
        for (const sk of skillKeys) {
            const list = bySkillMap.get(sk) ?? [];
            list.push(act);
            bySkillMap.set(sk, list);
        }

        if (act.questSlug) {
            const addQuestKey = (rawKey: unknown) => {
                if (typeof rawKey !== 'string' || !rawKey.trim()) return;
                for (const key of [rawKey.toLowerCase(), rawKey.toLowerCase().replace(/[^a-z0-9]/g, '')]) {
                    if (!key) continue;
                    const list = byQuestMap.get(key) ?? [];
                    if (!list.includes(act)) list.push(act);
                    byQuestMap.set(key, list);
                }
            };
            addQuestKey(act.questSlug);
            const cfg = act.config as Record<string, unknown> | undefined;
            addQuestKey(cfg?.questName);
        }
    }

    const sortedAll = [...activities.values()].sort((a, b) => a.id.localeCompare(b.id));

    return {
        get: (id) => activities.get(id),
        require: (id) => {
            const act = activities.get(id);
            if (!act) throw new Error(`Unknown ActivityDefinition: ${id}`);
            return act;
        },
        has: (id) => activities.has(id),
        list: (filter) => {
            if (!filter) return sortedAll;
            return sortedAll.filter((act) => {
                if (filter.family !== undefined && act.family !== filter.family) return false;
                if (filter.workerId !== undefined && act.workerId !== filter.workerId) return false;
                if (filter.kind !== undefined && act.kind !== filter.kind) return false;
                if (filter.minTrust !== undefined && !trustMeetsMinimum(act.trust, filter.minTrust)) return false;
                if (filter.protectedAllowed !== undefined && Boolean(act.protectedAllowed) !== filter.protectedAllowed) {
                    return false;
                }
                if (filter.skill !== undefined) {
                    const sk = filter.skill.toLowerCase();
                    const hasSkill = act.skill?.toLowerCase() === sk
                        || act.skills?.some((s) => s.toLowerCase() === sk);
                    if (!hasSkill) return false;
                }
                if (filter.questSlug !== undefined && act.questSlug?.toLowerCase() !== filter.questSlug.toLowerCase()) {
                    return false;
                }
                if (filter.outputItemId !== undefined) {
                    const matchesOut = act.outputs?.some((o) => o.itemId === filter.outputItemId)
                        || act.baselineRate.outputsPerUnit?.[filter.outputItemId] !== undefined;
                    if (!matchesOut) return false;
                }
                return true;
            });
        },
        byFamily: (family) => byFamilyMap.get(family) ?? [],
        byWorkerKind: (kind) => byKindMap.get(kind) ?? [],
        findByOutputItem: (itemId) => byOutputItemMap.get(itemId) ?? [],
        findBySkill: (skill) => bySkillMap.get(skill.toLowerCase()) ?? [],
        findByQuest: (slug) => {
            const lower = slug.toLowerCase();
            return byQuestMap.get(lower) ?? byQuestMap.get(lower.replace(/[^a-z0-9]/g, '')) ?? [];
        },
        size: () => activities.size,
    };
}

export function defaultActivityCatalog(root = repoRoot): ActivityCatalog {
    return createActivityCatalog({ root: resolve(root) });
}

export { TRUST_TIER_RANK };
