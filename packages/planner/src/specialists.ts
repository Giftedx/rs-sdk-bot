// Canonical specialist specifications shared across planner reporting and fleet campaigns.
// Keeps solo specialist variants (schedule with sacrificed other boards, pvp-relog-combat disabled)
// explicitly distinct from Haggis Overall route variants (scheduleOverall with full trick/lever graph).
import { CRAFTING_EDGE_KITS, craftingStones, SPECIALIST_BOARDS, withSecondNames } from '../../core/src/specialist-boards';
import { levelForXp, xpForLevel } from './curve';
import {
    haggisActivities,
    haggisTravel,
    loadSnapshot,
    schedule,
    scheduleOverall,
    TRICKS,
    type Board,
    type BoardId,
    type Mode,
    type Skill,
} from './haggis';

/** The Crafting kit of a run that names no other one. */
const EDGE_KIT = CRAFTING_EDGE_KITS[craftingStones(undefined)];

export interface SpecialistSupplyItem {
    readonly itemId: number;
    readonly itemName: string;
    readonly count: number;
    readonly stage: string;
}

export interface SpecialistSpec {
    readonly account: string;
    readonly board: string;
    readonly category: number;
    /** `overall` is the board of all skills together. */
    readonly skill: Skill | 'overall';
    readonly protectedClock: true;
    readonly status: 'reserved' | 'retired';
    readonly variant: 'solo';
    readonly script: string;
    readonly defaultArgs?: readonly string[];
    readonly defaultEnv?: Readonly<Record<string, string>>;
    /** Ticks of the solo plan. A combat board holds the `Solo model` of rank-cli.ts: no plan with a relog for each swing pays RELOG_PENALTY_TICKS. */
    readonly planTicks: number;
    readonly weight: number;
    readonly defaultStagingHolder: string | null;
    readonly defaultRehearsalReportPath?: string;
    readonly requiredSupplies: readonly SpecialistSupplyItem[];
}

function supply(itemId: number, itemName: string, count: number, stage: string): SpecialistSupplyItem {
    return { itemId, itemName, count, stage };
}

/** The items of scripts/firemaking-jogre.ts. Its test compares this bill with the built route. */
const FIREMAKING_JOGRE_SUPPLIES: readonly SpecialistSupplyItem[] = [
    supply(1511, 'Logs', 2, 'Firemaking'),
    supply(1513, 'Magic logs', 130, 'Firemaking'),
    supply(1515, 'Yew logs', 33, 'Firemaking'),
    supply(1517, 'Maple logs', 16, 'Firemaking'),
    supply(1519, 'Willow logs', 9, 'Firemaking'),
    supply(1521, 'Oak logs', 4, 'Firemaking'),
    supply(3125, 'Jogre bones', 126, 'Firemaking'),
];

export const MELEE_PVP_SPECIALIST_SUPPLIES = (stage: string): readonly SpecialistSupplyItem[] => [
    supply(385, 'Shark', 1, stage),
    supply(536, 'Dragon bones', 11, stage),
    supply(555, 'Water rune', 6, stage),
    supply(556, 'Air rune', 6, stage),
    supply(557, 'Earth rune', 6, stage),
    supply(954, 'Rope', 1, stage),
    supply(1319, 'Rune 2h sword', 1, stage),
    supply(1725, 'Amulet of strength', 1, stage),
    supply(2434, 'Prayer potion(4)', 2, stage),
    supply(2552, 'Ring of dueling(8)', 1, stage),
];

/** The kit of a run with normal swings: a rune scimitar and three sharks. */
export const MELEE_SCIM_SPECIALIST_SUPPLIES = (stage: string): readonly SpecialistSupplyItem[] =>
    MELEE_PVP_SPECIALIST_SUPPLIES(stage).map(s =>
        s.itemId === 1319 ? supply(1333, 'Rune scimitar', 1, stage) : s.itemId === 385 ? { ...s, count: 3 } : s);

/** The scimitar kit with an abyssal whip and four super strength potions, for a board with an Attack or a Defence style. */
export const MELEE_WHIP_SPECIALIST_SUPPLIES = (stage: string): readonly SpecialistSupplyItem[] => [
    ...MELEE_SCIM_SPECIALIST_SUPPLIES(stage).map(s => (s.itemId === 1333 ? supply(4151, 'Abyssal whip', 1, stage) : s)),
    supply(2440, 'Super strength(4)', 4, stage),
];

/** The scimitar for Strength and the abyssal whip for Hitpoints, two sharks and five super strength potions: 28 slots. */
export const MELEE_SCIM_WHIP_SPECIALIST_SUPPLIES = (stage: string): readonly SpecialistSupplyItem[] => [
    ...MELEE_SCIM_SPECIALIST_SUPPLIES(stage).map(s => (s.itemId === 385 ? { ...s, count: 2 } : s)),
    supply(2440, 'Super strength(4)', 5, stage),
    supply(4151, 'Abyssal whip', 1, stage),
];

/** Normal swings in duels with two of our tanks. No tank brings potions: the end of each duel refills the prayer points. */
const DUEL_ENV = { WEAPON_ID: '1333', SWING_MODE: 'normal', SWING_PLACE: 'duel', SWING_POTIONS: '0' } as const;
export const DUEL_MELEE_ENV = { ...DUEL_ENV, FIRST_BOARDS: 'strength', CAP: '15500' } as const;
/** Strength with the scimitar, then Hitpoints with the whip. */
export const DUEL_MELEE_WHIP_ENV = { ...DUEL_MELEE_ENV, NEXT_WEAPON_ID: '4151', CAP: '13500' } as const;
export const DUEL_DEFENCE_ENV = { ...DUEL_ENV, WEAPON_ID: '4151', CAP: '7500' } as const;
/** The opening of the Slayer run: Waterfall, then Defence and Hitpoints from the duels to Defence 60. */
export const SLAYER_MELEE_ENV = { ...DUEL_DEFENCE_ENV, SWING_TARGET: '60', MELEE_KIT: 'slayer' } as const;
/** The settings of the whole Slayer run. The melee leg gets its own CAP back (scripts/slayer-specialist.ts childOf). */
export const SLAYER_RUN_ENV = { ...SLAYER_MELEE_ENV, CAP: '150000', SLAYER_PLAN_AHEAD: '1' } as const;
/** The mean of the six hosted rehearsals of seeds 7 to 12, 56,965 to 66,841 ticks. The tasks that the masters give make the difference. */
export const SLAYER_PLAN_TICKS = 62_547;
/** The kit slayer-run of packages/workers/src/logistics/specialist-supply.ts. */
const SLAYER_SPECIALIST_SUPPLIES: readonly SpecialistSupplyItem[] = ([
    [385, 'Shark', 123], [536, 'Dragon bones', 301], [554, 'Fire rune', 250], [555, 'Water rune', 280], [556, 'Air rune', 1_400], [557, 'Earth rune', 350],
    [558, 'Mind rune', 80], [563, 'Law rune', 250], [564, 'Cosmic rune', 40], [946, 'Knife', 1], [954, 'Rope', 1], [995, 'Coins', 60_000], [1359, 'Rune axe', 1],
    [145, 'Super attack(3)', 24], [379, 'Lobster', 6], [1540, 'Anti-dragon shield', 1], [1623, 'Uncut sapphire', 9],
    [1625, 'Uncut opal', 18], [1627, 'Uncut jade', 6], [1637, 'Sapphire ring', 12], [1639, 'Emerald ring', 20], [1725, 'Amulet of strength', 1], [1755, 'Chisel', 1],
    [2434, 'Prayer potion(4)', 62], [2440, 'Super strength(4)', 20], [2552, 'Ring of dueling(8)', 1], [3853, 'Games necklace(8)', 8], [4151, 'Abyssal whip', 1],
] as const).map(([id, name, count]) => supply(id, name, count, 'Slayer'));
/** What the holder brings to scripts/maxed-specialist.ts (packages/workers/src/logistics/maxed-kit.ts). */
export const MAXED_SPECIALIST_SUPPLIES: readonly SpecialistSupplyItem[] = ([
    [39, 'Bronze arrowtips', 60], [40, 'Iron arrowtips', 90], [41, 'Steel arrowtips', 135], [42, 'Mithril arrowtips', 240], [43, 'Adamant arrowtips', 1870],
    [44, 'Rune arrowtips', 1500], [53, 'Headless arrow', 3895], [95, 'Unfinished potion', 197], [101, 'Unfinished potion', 190], [105, 'Unfinished potion', 40],
    [145, 'Super attack(3)', 14], [221, 'Eye of newt', 190], [225, 'Limpwurt root', 237], [241, 'Dragon scale dust', 40],
    [301, 'Lobster pot', 1], [309, 'Fly fishing rod', 1], [311, 'Harpoon', 1], [314, 'Feather', 840], [359, 'Raw tuna', 14],
    [371, 'Raw swordfish', 110], [377, 'Raw lobster', 12], [379, 'Lobster', 94], [383, 'Raw shark', 210], [385, 'Shark', 83], [434, 'Clay', 6],
    [436, 'Copper ore', 16], [438, 'Tin ore', 12], [440, 'Iron ore', 260], [536, 'Dragon bones', 560], [554, 'Fire rune', 2402], [555, 'Water rune', 133],
    [556, 'Air rune', 3351], [557, 'Earth rune', 932], [558, 'Mind rune', 5], [561, 'Nature rune', 500], [562, 'Chaos rune', 50], [563, 'Law rune', 127],
    [564, 'Cosmic rune', 60], [565, 'Blood rune', 570], [590, 'Tinderbox', 1], [841, 'Shortbow', 1], [857, 'Yew shortbow', 1], [861, 'Magic shortbow', 1],
    [884, 'Iron arrow', 500], [892, 'Rune arrow', 1500], [946, 'Knife', 3], [954, 'Rope', 2], [995, 'Coins', 15030], [1059, 'Leather gloves', 1], [1169, 'Coif', 1],
    [1275, 'Rune pickaxe', 1], [1333, 'Rune scimitar', 1], [1351, 'Bronze axe', 1], [1359, 'Rune axe', 1], [1381, 'Staff of air', 1], [1387, 'Staff of fire', 1],
    [1436, 'Rune essence', 25], [1438, 'Air talisman', 1], [1446, 'Body talisman', 1], [1511, 'Logs', 40], [1513, 'Magic logs', 115], [1515, 'Yew logs', 30],
    [1517, 'Maple logs', 15], [1519, 'Willow logs', 12], [1521, 'Oak logs', 10], [1540, 'Anti-dragon shield', 1], [1550, 'Garlic', 1], [1619, 'Uncut ruby', 18],
    [1621, 'Uncut emerald', 80], [1623, 'Uncut sapphire', 680], [1625, 'Uncut opal', 17], [1627, 'Uncut jade', 10], [1637, 'Sapphire ring', 12], [1639, 'Emerald ring', 16],
    [1712, 'Amulet of glory(4)', 3], [1725, 'Amulet of strength', 1], [1731, 'Amulet of power', 1],
    [1755, 'Chisel', 1], [1823, 'Waterskin(4)', 2], [1833, 'Desert shirt', 1], [1835, 'Desert robe', 1], [1837, 'Desert boots', 1], [1854, 'Shantay pass', 1],
    [1917, 'Beer', 1], [1927, 'Bucket of milk', 1], [1933, 'Pot of flour', 1], [1941, 'Swamp paste', 1], [1944, 'Egg', 1], [1985, 'Cheese', 1], [2132, 'Raw beef', 1],
    [2134, 'Raw rat meat', 1], [2136, 'Raw bear meat', 1], [2138, 'Raw chicken', 1], [2347, 'Hammer', 2], [2349, 'Bronze bar', 60], [2351, 'Iron bar', 920],
    [2353, 'Steel bar', 400], [2434, 'Prayer potion(4)', 70], [2440, 'Super strength(4)', 18], [2483, 'Unfinished potion', 40],
    [2491, 'Dragon vambraces', 1], [2497, 'Dragonhide chaps', 1], [2503, 'Dragonhide body', 1], [2552, 'Ring of dueling(8)', 2], [3853, 'Games necklace(8)', 8],
    [4151, 'Abyssal whip', 1],
] as const).map(([id, name, count]) => supply(id, name, count, 'Maxed'));
/** Sweeps take quest items only from their strict sources. */
export const MAXED_RUN_ENV = { QUEST_SWEEP_STRICT_SOURCES: '1', CAP: '150000', SLAYER_PLAN_AHEAD: '1' } as const;
/** The mean board clock of 21 hosted rehearsals. Seeds 34, 35, 36, 41, 42 and 43 took about 81,200 to 89,486 ticks. */
export const MAXED_PLAN_TICKS = 84_600;
/** One supplier with notes and the Castle Wars chest (scripts/magic-specialist.ts). */
export const MAGIC_BANK_ENV = { MAGIC_KIT: 'bank', CAP: '1600' } as const;
/** One supplier, casts on the walk to the Mage Arena, and Gundai's bank (scripts/mage-specialist.ts). */
export const MAGIC_ARENA_ENV = { CAP: '1300' } as const;
/** Three quests, one supplier, no tank (scripts/attack-specialist.ts). */
export const ATTACK_QUESTS_ENV = { VARIANT: 'quests', CAP: '3500' } as const;
/** Iron at the hobgoblin mine with one helper that casts (scripts/mining-specialist.ts). scripts/companion-caster.ts prepares it. */
export const MINING_BEAT_ENV = { IRON_BEAT: '1', LIVE: '1', CAP: '4200' } as const;
/** The oaks of the low Wilderness with one helper that throws knives (scripts/woodcutting-oak-beat.ts, scripts/companion-thrower.ts). */
export const OAK_BEAT_ENV = { OAK_BEAT: '1', CAP: '3200' } as const;
export const DUEL_RANGED_ENV = { VARIANT: 'duel', SWING_MODE: 'normal', SWING_PLACE: 'duel', SWING_POTIONS: '0', CAP: '5000' } as const;

const SMITHING_SPECIALIST_SUPPLIES = [
    supply(556, 'Air rune', 5, 'Smithing'),
    supply(563, 'Law rune', 3, 'Smithing'),
    supply(566, 'Soul rune', 4, 'Smithing'),
    supply(2347, 'Hammer', 1, 'Smithing'),
    supply(2349, 'Bronze bar', 15, 'Smithing'),
    supply(2351, 'Iron bar', 39, 'Smithing'),
    supply(2353, 'Steel bar', 95, 'Smithing'),
    supply(2359, 'Mithril bar', 280, 'Smithing'),
    supply(2361, 'Adamantite bar', 340, 'Smithing'),
];

const HERBLORE_SPECIALIST_SUPPLIES = [
    supply(97, 'Harralander potion (unf)', 62, 'Herblore'),
    supply(107, 'Cadantine potion (unf)', 12, 'Herblore'),
    supply(109, 'Dwarf weed potion (unf)', 210, 'Herblore'),
    supply(239, 'White berries', 12, 'Herblore'),
    supply(245, 'Wine of zamorak', 210, 'Herblore'),
    supply(1712, 'Amulet of glory(4)', 1, 'Herblore'),
    supply(1891, 'Cake', 2, 'Herblore'),
    supply(1975, 'Chocolate dust', 62, 'Herblore'),
    supply(2132, 'Raw beef', 1, 'Herblore'),
    supply(2134, 'Raw rat meat', 1, 'Herblore'),
    supply(2136, 'Raw bear meat', 1, 'Herblore'),
    supply(2138, 'Raw chicken', 1, 'Herblore'),
    supply(3853, 'Games necklace(8)', 1, 'Herblore'),
];

/** The rows of the two Agility accounts: scripts/agility-camp-route.ts, then the laps. */
const AGILITY_CAMP = {
    skill: 'agility',
    protectedClock: true,
    status: 'reserved',
    variant: 'solo',
    script: 'scripts/agility-specialist.ts',
    defaultEnv: { CAP: '6500', AGI_ROUTE: 'camp', AGI_POTION: '1', AGI_PRAY: '1', AGI_PIPE_ALIGN: '1' },
    planTicks: 5034,
    weight: 1.0,
    defaultStagingHolder: null,
    requiredSupplies: [
        // The first and the third trade of scripts/agility-camp-route.ts, with a glory for the way of the holder to Edgeville.
        supply(536, 'Dragon bones', 11, 'Agility'),
        supply(53, 'Headless arrow', 50, 'Agility'),
        supply(39, 'Bronze arrowtips', 50, 'Agility'),
        supply(1833, 'Desert shirt', 1, 'Agility'),
        supply(1835, 'Desert robe', 1, 'Agility'),
        supply(1837, 'Desert boots', 1, 'Agility'),
        supply(1712, 'Amulet of glory(4)', 2, 'Agility'),
        supply(3853, 'Games necklace(8)', 1, 'Agility'),
        supply(2434, 'Prayer potion(4)', 3, 'Agility'),
        supply(1897, 'Chocolate cake', 5, 'Agility'),
        supply(385, 'Shark', 8, 'Agility'),
    ],
} satisfies Omit<SpecialistSpec, 'account' | 'board' | 'category'>;

export const SPECIALIST_SPECS: readonly SpecialistSpec[] = withSecondNames<SpecialistSpec>([
    {
        account: 'hiltsdeep',
        board: SPECIALIST_BOARDS.hiltsdeep!.name,
        category: SPECIALIST_BOARDS.hiltsdeep!.category,
        skill: 'attack',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/attack-specialist.ts',
        defaultEnv: { VARIANT: 'pvp', CAP: '5000' },
        planTicks: 3736,
        weight: 1.0,
        defaultStagingHolder: 'Quickhandjob',
        requiredSupplies: MELEE_PVP_SPECIALIST_SUPPLIES('Attack'),
    },
    {
        account: 'rocksolid',
        board: SPECIALIST_BOARDS.rocksolid!.name,
        category: SPECIALIST_BOARDS.rocksolid!.category,
        skill: 'defence',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/defence-specialist.ts',
        defaultEnv: { CAP: '7500' },
        planTicks: 15926,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: MELEE_PVP_SPECIALIST_SUPPLIES('Defence'),
    },
    {
        account: 'bigswinger',
        board: SPECIALIST_BOARDS.bigswinger!.name,
        category: SPECIALIST_BOARDS.bigswinger!.category,
        skill: 'strength',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/strength-specialist.ts',
        defaultEnv: { CAP: '6000' },
        planTicks: 11186,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: MELEE_PVP_SPECIALIST_SUPPLIES('Strength'),
    },
    {
        account: 'fullblooded',
        board: SPECIALIST_BOARDS.fullblooded!.name,
        category: SPECIALIST_BOARDS.fullblooded!.category,
        skill: 'hitpoints',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/hp-specialist.ts',
        defaultEnv: { HP_MODE: 'pvp', CAP: '12000' },
        planTicks: 15099,
        weight: 1.0,
        defaultStagingHolder: 'Woodenstaff',
        requiredSupplies: MELEE_PVP_SPECIALIST_SUPPLIES('Hitpoints'),
    },
    {
        account: 'shaftshooter',
        board: SPECIALIST_BOARDS.shaftshooter!.name,
        category: SPECIALIST_BOARDS.shaftshooter!.category,
        skill: 'ranged',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/ranged-specialist.ts',
        defaultEnv: { VARIANT: 'pvp-glory', CAP: '4800' },
        planTicks: 3291,
        weight: 1.0,
        defaultStagingHolder: 'Shaftsinker',
        requiredSupplies: [
            supply(385, 'Shark', 1, 'Ranged'),
            supply(837, 'Crossbow', 1, 'Ranged'),
            supply(857, 'Yew shortbow', 1, 'Ranged'),
            supply(861, 'Magic shortbow', 1, 'Ranged'),
            supply(881, 'Barbed bolts', 1500, 'Ranged'),
            supply(892, 'Rune arrow', 1500, 'Ranged'),
            supply(1065, 'Dragon vambraces', 1, 'Ranged'),
            supply(1099, 'Dragonhide chaps', 1, 'Ranged'),
            supply(1129, 'Leather body', 1, 'Ranged'),
            supply(1712, 'Amulet of glory(4)', 1, 'Ranged'),
            supply(2491, 'Dragon vambraces', 1, 'Ranged'),
            supply(2497, 'Dragonhide chaps', 1, 'Ranged'),
            supply(2552, 'Ring of dueling(8)', 1, 'Ranged'),
            supply(2577, 'Ranger boots', 1, 'Ranged'),
            supply(2581, 'Robin hood hat', 1, 'Ranged'),
        ],
    },
    {
        account: 'bigboner',
        board: SPECIALIST_BOARDS.bigboner!.name,
        category: SPECIALIST_BOARDS.bigboner!.category,
        skill: 'prayer',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/prayer-specialist.ts',
        defaultEnv: { CAP: '1500' },
        planTicks: 1144,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [supply(536, 'Dragon bones', 555, 'Prayer'), supply(1712, 'Amulet of glory(4)', 1, 'Prayer')],
    },
    {
        account: 'castmyload',
        board: SPECIALIST_BOARDS.castmyload!.name,
        category: SPECIALIST_BOARDS.castmyload!.category,
        skill: 'magic',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/magic-specialist.ts',
        defaultEnv: { CAP: '2500' },
        planTicks: 1170,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(385, 'Shark', 3, 'Magic'),
            supply(536, 'Dragon bones', 8, 'Magic'),
            supply(555, 'Water rune', 20, 'Magic'),
            supply(556, 'Air rune', 1500, 'Magic'),
            supply(557, 'Earth rune', 400, 'Magic'),
            supply(558, 'Mind rune', 25, 'Magic'),
            supply(563, 'Law rune', 12, 'Magic'),
            supply(564, 'Cosmic rune', 150, 'Magic'),
            supply(565, 'Blood rune', 850, 'Magic'),
            supply(946, 'Knife', 1, 'Magic'),
            supply(1387, 'Staff of fire', 1, 'Magic'),
            supply(1637, 'Sapphire ring', 12, 'Magic'),
            supply(1639, 'Emerald ring', 27, 'Magic'),
            supply(1641, 'Ruby ring', 72, 'Magic'),
            supply(1643, 'Diamond ring', 36, 'Magic'),
            supply(1727, 'Amulet of magic', 1, 'Magic'),
            supply(2434, 'Prayer potion(4)', 2, 'Magic'),
        ],
    },
    {
        account: 'saltysausage',
        board: SPECIALIST_BOARDS.saltysausage!.name,
        category: SPECIALIST_BOARDS.saltysausage!.category,
        skill: 'cooking',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/cooking-specialist.ts',
        defaultEnv: { CAP: '100' },
        planTicks: 20,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(1996, 'Unfermented wine', 6000, 'Cooking'),
            supply(2082, 'Unfinished cocktail', 4, 'Cooking'),
            supply(2106, 'Lemon slices', 4, 'Cooking'),
            supply(2552, 'Ring of dueling(8)', 1, 'Cooking'),
        ],
    },
    {
        account: 'morningwood',
        board: SPECIALIST_BOARDS.morningwood!.name,
        category: SPECIALIST_BOARDS.morningwood!.category,
        skill: 'woodcutting',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/woodcutting-specialist.ts',
        defaultEnv: { CAP: '3500' },
        planTicks: 2740,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(536, 'Dragon bones', 11, 'Woodcutting'),
            supply(542, "Monk's robe", 1, 'Woodcutting'),
            supply(544, "Monk's robe", 1, 'Woodcutting'),
            supply(556, 'Air rune', 150, 'Woodcutting'),
            supply(558, 'Mind rune', 150, 'Woodcutting'),
            supply(946, 'Knife', 1, 'Woodcutting'),
            supply(1359, 'Rune axe', 1, 'Woodcutting'),
            supply(1511, 'Logs', 1, 'Woodcutting'),
            supply(1718, 'Holy symbol', 1, 'Woodcutting'),
            supply(1712, 'Amulet of glory(4)', 1, 'Woodcutting'),
            supply(1891, 'Cake', 3, 'Woodcutting'),
            supply(2434, 'Prayer potion(4)', 2, 'Woodcutting'),
        ],
    },
    {
        account: 'tipmyshaft',
        board: SPECIALIST_BOARDS.tipmyshaft!.name,
        category: SPECIALIST_BOARDS.tipmyshaft!.category,
        skill: 'fletching',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/fletching-specialist.ts',
        defaultEnv: { CAP: '200' },
        planTicks: 54,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(39, 'Bronze arrowtips', 60, 'Fletching'),
            supply(40, 'Iron arrowtips', 90, 'Fletching'),
            supply(41, 'Steel arrowtips', 135, 'Fletching'),
            supply(42, 'Mithril arrowtips', 225, 'Fletching'),
            supply(43, 'Adamant arrowtips', 495, 'Fletching'),
            supply(44, 'Rune arrowtips', 2595, 'Fletching'),
            supply(53, 'Headless arrow', 3600, 'Fletching'),
        ],
    },
    {
        account: 'lochnessrod',
        board: SPECIALIST_BOARDS.lochnessrod!.name,
        category: SPECIALIST_BOARDS.lochnessrod!.category,
        skill: 'fishing',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/fishing-specialist.ts',
        defaultEnv: { CAP: '3600' },
        planTicks: 2778,
        weight: 1.0,
        defaultStagingHolder: 'Moneyshot',
        defaultRehearsalReportPath: '.practice/specialist-launch/rehearsal-fishing/lochnessrod-fishing-99.receipt.json',
        requiredSupplies: [
            supply(309, 'Fly fishing rod', 1, 'Fishing'),
            supply(314, 'Feather', 1200, 'Fishing'),
            supply(596, 'Torch', 1, 'Fishing'),
            supply(946, 'Knife', 1, 'Fishing'),
            supply(995, 'Coins', 100, 'Fishing'),
            supply(1511, 'Logs', 4, 'Fishing'),
            supply(1521, 'Oak logs', 4, 'Fishing'),
            supply(1712, 'Amulet of glory(4)', 1, 'Fishing'),
            supply(1941, 'Swamp paste', 1, 'Fishing'),
        ],
    },
    {
        account: 'haggisflame',
        board: SPECIALIST_BOARDS.haggisflame!.name,
        category: SPECIALIST_BOARDS.haggisflame!.category,
        skill: 'firemaking',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/firemaking-jogre.ts',
        defaultEnv: { CAP: '900' },
        planTicks: 578,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: FIREMAKING_JOGRE_SUPPLIES,
    },
    {
        account: 'haggisfire',
        board: SPECIALIST_BOARDS.haggisfire!.name,
        category: SPECIALIST_BOARDS.haggisfire!.category,
        skill: 'firemaking',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/firemaking-jogre.ts',
        defaultEnv: { CAP: '900', START_LIMIT: '5:85' },
        planTicks: 578,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: FIREMAKING_JOGRE_SUPPLIES,
    },
    {
        account: 'cutmyjewels',
        board: SPECIALIST_BOARDS.cutmyjewels!.name,
        category: SPECIALIST_BOARDS.cutmyjewels!.category,
        skill: 'crafting',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/crafting-specialist.ts',
        defaultEnv: { CAP: '2500', CRAFTING_MODE: 'edge' },
        planTicks: EDGE_KIT.planTicks,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(1617, 'Uncut diamond', EDGE_KIT.diamond, 'Crafting'),
            supply(1619, 'Uncut ruby', 5, 'Crafting'),
            supply(1621, 'Uncut emerald', 3, 'Crafting'),
            supply(1623, 'Uncut sapphire', 2, 'Crafting'),
            supply(1625, 'Uncut opal', 13, 'Crafting'),
            supply(1631, 'Uncut dragonstone', EDGE_KIT.dragonstone, 'Crafting'),
            supply(1712, 'Amulet of glory(4)', 1, 'Crafting'),
            supply(1755, 'Chisel', 1, 'Crafting'),
            supply(3345, 'Blamish myre shell', 2, 'Crafting'),
        ],
    },
    {
        account: 'haggiscraft',
        board: SPECIALIST_BOARDS.haggiscraft!.name,
        category: SPECIALIST_BOARDS.haggiscraft!.category,
        skill: 'crafting',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/crafting-specialist.ts',
        defaultEnv: { CAP: '2500', CRAFTING_MODE: 'edge' },
        planTicks: EDGE_KIT.planTicks,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(1617, 'Uncut diamond', EDGE_KIT.diamond, 'Crafting'),
            supply(1619, 'Uncut ruby', 5, 'Crafting'),
            supply(1621, 'Uncut emerald', 3, 'Crafting'),
            supply(1623, 'Uncut sapphire', 2, 'Crafting'),
            supply(1625, 'Uncut opal', 13, 'Crafting'),
            supply(1631, 'Uncut dragonstone', EDGE_KIT.dragonstone, 'Crafting'),
            supply(1712, 'Amulet of glory(4)', 1, 'Crafting'),
            supply(1755, 'Chisel', 1, 'Crafting'),
            supply(3345, 'Blamish myre shell', 2, 'Crafting'),
        ],
    },
    {
        account: 'steelrod',
        board: SPECIALIST_BOARDS.steelrod!.name,
        category: SPECIALIST_BOARDS.steelrod!.category,
        skill: 'smithing',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/smithing-specialist.ts',
        defaultEnv: { CAP: '1350' },
        planTicks: 1015,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: SMITHING_SPECIALIST_SUPPLIES,
    },
    {
        account: 'mineshafted',
        board: SPECIALIST_BOARDS.mineshafted!.name,
        category: SPECIALIST_BOARDS.mineshafted!.category,
        skill: 'mining',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/mining-specialist.ts',
        defaultEnv: { CAP: '4200', LIVE: '1' },
        planTicks: 3800,
        weight: 1.0,
        defaultStagingHolder: 'Moneyshot',
        defaultRehearsalReportPath: '.practice/specialist-launch/rehearsal-mining/mineshafted-mining-99.receipt.json',
        requiredSupplies: [
            supply(434, 'Clay', 6, 'Mining'),
            supply(436, 'Copper ore', 4, 'Mining'),
            supply(440, 'Iron ore', 2, 'Mining'),
            supply(946, 'Knife', 1, 'Mining'),
            supply(1275, 'Rune pickaxe', 1, 'Mining'),
            supply(1511, 'Logs', 2, 'Mining'),
            supply(1712, 'Amulet of glory(4)', 1, 'Mining'),
            supply(2552, 'Ring of dueling(8)', 1, 'Mining'),
        ],
    },
    {
        account: 'haggismining',
        board: SPECIALIST_BOARDS.haggismining!.name,
        category: SPECIALIST_BOARDS.haggismining!.category,
        skill: 'mining',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/mining-specialist.ts',
        defaultEnv: MINING_BEAT_ENV,
        planTicks: 3515,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(385, 'Shark', 3, 'Mining'),
            supply(434, 'Clay', 6, 'Mining'),
            supply(436, 'Copper ore', 4, 'Mining'),
            supply(440, 'Iron ore', 2, 'Mining'),
            supply(841, 'Shortbow', 1, 'Mining'),
            supply(946, 'Knife', 1, 'Mining'),
            supply(1275, 'Rune pickaxe', 1, 'Mining'),
            supply(1511, 'Logs', 2, 'Mining'),
            supply(1712, 'Amulet of glory(4)', 1, 'Mining'),
        ],
    },
    {
        account: 'haggisminer',
        board: SPECIALIST_BOARDS.haggisminer!.name,
        category: SPECIALIST_BOARDS.haggisminer!.category,
        skill: 'mining',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/mining-specialist.ts',
        defaultEnv: MINING_BEAT_ENV,
        planTicks: 3515,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(385, 'Shark', 3, 'Mining'),
            supply(434, 'Clay', 6, 'Mining'),
            supply(436, 'Copper ore', 4, 'Mining'),
            supply(440, 'Iron ore', 2, 'Mining'),
            supply(841, 'Shortbow', 1, 'Mining'),
            supply(946, 'Knife', 1, 'Mining'),
            supply(1275, 'Rune pickaxe', 1, 'Mining'),
            supply(1511, 'Logs', 2, 'Mining'),
            supply(1712, 'Amulet of glory(4)', 1, 'Mining'),
        ],
    },
    {
        account: 'grindmyherb',
        board: SPECIALIST_BOARDS.grindmyherb!.name,
        category: SPECIALIST_BOARDS.grindmyherb!.category,
        skill: 'herblore',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/herblore-specialist.ts',
        defaultEnv: { CAP: '600' },
        planTicks: 367,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: HERBLORE_SPECIALIST_SUPPLIES,
    },
    {
        account: 'polevaulter',
        board: SPECIALIST_BOARDS.polevaulter!.name,
        category: SPECIALIST_BOARDS.polevaulter!.category,
        ...AGILITY_CAMP,
    },
    {
        account: 'haggisagile',
        board: SPECIALIST_BOARDS.haggisagile!.name,
        category: SPECIALIST_BOARDS.haggisagile!.category,
        ...AGILITY_CAMP,
    },
    {
        account: 'stickyfinger',
        board: SPECIALIST_BOARDS.stickyfinger!.name,
        category: SPECIALIST_BOARDS.stickyfinger!.category,
        skill: 'thieving',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/thieving-specialist.ts',
        defaultEnv: { CAP: '3200', LIVE: '1' },
        planTicks: 2142,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(1897, 'Chocolate cake', 27, 'Thieving'),
            supply(2552, 'Ring of dueling(8)', 1, 'Thieving'),
        ],
    },
    {
        account: 'haggisthief',
        board: SPECIALIST_BOARDS.haggisthief!.name,
        category: SPECIALIST_BOARDS.haggisthief!.category,
        skill: 'thieving',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        // Besides the supplier it needs GUARDS and CREW: the names of four and four helpers who stand in their places. At most five helpers are online at one time.
        script: 'scripts/thieving-knockout-specialist.ts',
        defaultEnv: { CAP: '1900' },
        planTicks: 1416,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(385, 'Shark', 3, 'Thieving'),
            supply(995, 'Coins', 1000, 'Thieving'),
            supply(1712, 'Amulet of glory(4)', 1, 'Thieving'),
            supply(1823, 'Waterskin(4)', 3, 'Thieving'),
            supply(1854, 'Shantay pass', 1, 'Thieving'),
            supply(1917, 'Beer', 3, 'Thieving'),
            supply(2552, 'Ring of dueling(8)', 1, 'Thieving'),
        ],
    },
    {
        account: 'pouchstuffed',
        board: SPECIALIST_BOARDS.pouchstuffed!.name,
        category: SPECIALIST_BOARDS.pouchstuffed!.category,
        skill: 'runecraft',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/runecraft-specialist.ts',
        defaultEnv: { CAP: '2300' },
        planTicks: 2155,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(1436, 'Rune essence', 5355, 'Runecraft'),
            supply(1438, 'Air talisman', 1, 'Runecraft'),
            supply(1446, 'Body talisman', 1, 'Runecraft'),
            supply(1712, 'Amulet of glory(4)', 1, 'Runecraft'),
        ],
    },
    {
        account: 'haggismelee',
        board: SPECIALIST_BOARDS.haggismelee!.name,
        category: SPECIALIST_BOARDS.haggismelee!.category,
        skill: 'hitpoints',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/hp-specialist.ts',
        defaultEnv: DUEL_MELEE_ENV,
        planTicks: 12530,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: MELEE_SCIM_SPECIALIST_SUPPLIES('Hitpoints'),
    },
    {
        account: 'haggisstr',
        board: SPECIALIST_BOARDS.haggisstr!.name,
        category: SPECIALIST_BOARDS.haggisstr!.category,
        skill: 'hitpoints',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/hp-specialist.ts',
        defaultEnv: DUEL_MELEE_WHIP_ENV,
        planTicks: 10240,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: MELEE_SCIM_WHIP_SPECIALIST_SUPPLIES('Hitpoints'),
    },
    {
        account: 'haggiswood',
        board: SPECIALIST_BOARDS.haggiswood!.name,
        category: SPECIALIST_BOARDS.haggiswood!.category,
        skill: 'woodcutting',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/woodcutting-specialist.ts',
        defaultEnv: OAK_BEAT_ENV,
        planTicks: 2616,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(536, 'Dragon bones', 9, 'Woodcutting'),
            supply(542, "Monk's robe", 1, 'Woodcutting'),
            supply(544, "Monk's robe", 1, 'Woodcutting'),
            supply(946, 'Knife', 1, 'Woodcutting'),
            supply(1059, 'Leather gloves', 2, 'Woodcutting'),
            supply(1359, 'Rune axe', 1, 'Woodcutting'),
            supply(1511, 'Logs', 1, 'Woodcutting'),
            supply(1712, 'Amulet of glory(4)', 1, 'Woodcutting'),
            supply(2434, 'Prayer potion(4)', 7, 'Woodcutting'),
        ],
    },
    {
        account: 'haggisherb',
        board: SPECIALIST_BOARDS.haggisherb!.name,
        category: SPECIALIST_BOARDS.haggisherb!.category,
        skill: 'herblore',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/herblore-specialist.ts',
        defaultEnv: { CAP: '600' },
        planTicks: 367,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: HERBLORE_SPECIALIST_SUPPLIES,
    },
    {
        account: 'haggissmith',
        board: SPECIALIST_BOARDS.haggissmith!.name,
        category: SPECIALIST_BOARDS.haggissmith!.category,
        skill: 'smithing',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/smithing-specialist.ts',
        defaultEnv: { CAP: '1350' },
        planTicks: 1015,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: SMITHING_SPECIALIST_SUPPLIES,
    },
    {
        account: 'haggisattack',
        board: SPECIALIST_BOARDS.haggisattack!.name,
        category: SPECIALIST_BOARDS.haggisattack!.category,
        skill: 'attack',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/attack-specialist.ts',
        defaultEnv: ATTACK_QUESTS_ENV,
        planTicks: 2440,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(385, 'Shark', 1, 'Attack'),
            supply(536, 'Dragon bones', 11, 'Attack'),
            supply(555, 'Water rune', 6, 'Attack'),
            supply(556, 'Air rune', 6, 'Attack'),
            supply(557, 'Earth rune', 6, 'Attack'),
            supply(954, 'Rope', 1, 'Attack'),
            supply(995, 'Coins', 10, 'Attack'),
            supply(1511, 'Logs', 6, 'Attack'),
            supply(2434, 'Prayer potion(4)', 3, 'Attack'),
            supply(2552, 'Ring of dueling(8)', 1, 'Attack'),
            supply(4151, 'Abyssal whip', 1, 'Attack'),
        ],
    },
    {
        account: 'haggisdef',
        board: SPECIALIST_BOARDS.haggisdef!.name,
        category: SPECIALIST_BOARDS.haggisdef!.category,
        skill: 'defence',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/defence-specialist.ts',
        defaultEnv: DUEL_DEFENCE_ENV,
        planTicks: 4490,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: MELEE_WHIP_SPECIALIST_SUPPLIES('Defence'),
    },
    {
        account: 'haggisslayer',
        board: SPECIALIST_BOARDS.haggisslayer!.name,
        category: SPECIALIST_BOARDS.haggisslayer!.category,
        skill: 'slayer',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/slayer-specialist.ts',
        defaultEnv: SLAYER_RUN_ENV,
        planTicks: SLAYER_PLAN_TICKS,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: SLAYER_SPECIALIST_SUPPLIES,
    },
    {
        account: 'haggismaxed',
        board: SPECIALIST_BOARDS.haggismaxed!.name,
        category: SPECIALIST_BOARDS.haggismaxed!.category,
        skill: 'overall',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/maxed-specialist.ts',
        defaultEnv: MAXED_RUN_ENV,
        planTicks: MAXED_PLAN_TICKS,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: MAXED_SPECIALIST_SUPPLIES,
    },
    {
        account: 'haggisrange',
        board: SPECIALIST_BOARDS.haggisrange!.name,
        category: SPECIALIST_BOARDS.haggisrange!.category,
        skill: 'ranged',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/ranged-specialist.ts',
        defaultEnv: DUEL_RANGED_ENV,
        planTicks: 4195,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(841, 'Shortbow', 1, 'Ranged'),
            supply(884, 'Iron arrow', 500, 'Ranged'),
            supply(857, 'Yew shortbow', 1, 'Ranged'),
            supply(861, 'Magic shortbow', 1, 'Ranged'),
            supply(892, 'Rune arrow', 1500, 'Ranged'),
            supply(1731, 'Amulet of power', 1, 'Ranged'),
            supply(2552, 'Ring of dueling(8)', 1, 'Ranged'),
            supply(2444, 'Ranging potion(4)', 4, 'Ranged'),
        ],
    },
    {
        account: 'haggismagic',
        board: SPECIALIST_BOARDS.haggismagic!.name,
        category: SPECIALIST_BOARDS.haggismagic!.category,
        skill: 'magic',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/magic-specialist.ts',
        defaultEnv: MAGIC_BANK_ENV,
        planTicks: 1110,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(385, 'Shark', 1, 'Magic'),
            supply(536, 'Dragon bones', 8, 'Magic'),
            supply(555, 'Water rune', 20, 'Magic'),
            supply(556, 'Air rune', 1200, 'Magic'),
            supply(557, 'Earth rune', 850, 'Magic'),
            supply(558, 'Mind rune', 25, 'Magic'),
            supply(563, 'Law rune', 3, 'Magic'),
            supply(564, 'Cosmic rune', 150, 'Magic'),
            supply(565, 'Blood rune', 800, 'Magic'),
            supply(946, 'Knife', 1, 'Magic'),
            supply(1387, 'Staff of fire', 1, 'Magic'),
            supply(1637, 'Sapphire ring', 12, 'Magic'),
            supply(1639, 'Emerald ring', 27, 'Magic'),
            supply(1641, 'Ruby ring', 16, 'Magic'),
            supply(1643, 'Diamond ring', 79, 'Magic'),
            supply(1727, 'Amulet of magic', 1, 'Magic'),
            supply(1907, "Wizard's mind bomb", 4, 'Magic'),
            supply(2434, 'Prayer potion(4)', 1, 'Magic'),
            supply(2552, 'Ring of dueling(8)', 1, 'Magic'),
        ],
    },
    {
        account: 'haggismage',
        board: SPECIALIST_BOARDS.haggismage!.name,
        category: SPECIALIST_BOARDS.haggismage!.category,
        skill: 'magic',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/mage-specialist.ts',
        defaultEnv: MAGIC_ARENA_ENV,
        planTicks: 810,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(536, 'Dragon bones', 8, 'Magic'),
            supply(555, 'Water rune', 250, 'Magic'),
            supply(556, 'Air rune', 1200, 'Magic'),
            supply(557, 'Earth rune', 1100, 'Magic'),
            supply(558, 'Mind rune', 8, 'Magic'),
            supply(559, 'Body rune', 4, 'Magic'),
            supply(561, 'Nature rune', 150, 'Magic'),
            supply(564, 'Cosmic rune', 120, 'Magic'),
            supply(565, 'Blood rune', 800, 'Magic'),
            supply(946, 'Knife', 1, 'Magic'),
            supply(1387, 'Staff of fire', 1, 'Magic'),
            supply(1637, 'Sapphire ring', 120, 'Magic'),
            supply(1641, 'Ruby ring', 34, 'Magic'),
            supply(1643, 'Diamond ring', 60, 'Magic'),
            supply(1712, 'Amulet of glory(4)', 1, 'Magic'),
            supply(579, 'Wizards hat', 1, 'Magic'),
            supply(1907, "Wizard's mind bomb", 11, 'Magic'),
            supply(2434, 'Prayer potion(4)', 2, 'Magic'),
            supply(2552, 'Ring of dueling(8)', 1, 'Magic'),
        ],
    },
], (row, account) => ({ ...row, account }));

export const SPECIALIST_SPECS_BY_ACCOUNT: ReadonlyMap<string, SpecialistSpec> = new Map(
    SPECIALIST_SPECS.map(spec => [spec.account, spec]),
);

export interface SpecialistVariantComparison {
    skill: string;
    account: string;
    board: string;
    leaderTicks: number | null;
    soloPlanTicks: number;
    soloModelTicks: number | null;
    overallFinishTicks: number | null;
    soloMargin: number | null;
}

/** Compares solo specialist clocks (pvp-relog-combat disabled, standalone board) against Haggis Overall finishes. */
export function compareSoloVsOverall(
    boards: Board[] | string,
    mode: Mode = 'realistic',
): SpecialistVariantComparison[] {
    const resolvedBoards = typeof boards === 'string' ? loadSnapshot(boards) : boards;
    const activities = haggisActivities();
    const travel = haggisTravel();
    const overallPlan = scheduleOverall(resolvedBoards, activities, { mode, tricks: new Set(TRICKS), travel });
    const overallById = new Map(overallPlan.boards.map(b => [b.id, b.finish]));

    return SPECIALIST_SPECS.map(spec => {
        const board = resolvedBoards.find(b => b.id === spec.skill);
        const others = new Set<BoardId>(resolvedBoards.filter(x => x.id !== spec.skill).map(x => x.id));
        const soloPlan = schedule(resolvedBoards, activities, {
            mode,
            tricks: new Set(TRICKS),
            travel,
            disable: new Set(['pvp-relog-combat']),
            sacrificed: others,
        });
        const soloModelTicks = soloPlan.boards.find(b => b.id === spec.skill)?.finish ?? null;
        const leaderTicks = board?.rule.kind === 'clock' ? board.rule.deadline : null;
        return {
            skill: spec.skill,
            account: spec.account,
            board: spec.board,
            leaderTicks,
            soloPlanTicks: spec.planTicks,
            soloModelTicks,
            overallFinishTicks: overallById.get(spec.skill) ?? null,
            soloMargin: leaderTicks === null ? null : leaderTicks - spec.planTicks,
        };
    });
}
