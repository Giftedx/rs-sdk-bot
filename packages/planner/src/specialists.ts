// Canonical specialist specifications shared across planner reporting and fleet campaigns.
// Keeps solo specialist variants (schedule with sacrificed other boards, pvp-relog-combat disabled)
// explicitly distinct from Haggis Overall route variants (scheduleOverall with full trick/lever graph).
import { SPECIALIST_BOARDS } from '../../core/src/specialist-boards';
import { levelForXp, xpForLevel } from './curve';
import {
    FIREMAKING_TIERS,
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
    readonly skill: Skill;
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

const FIREMAKING_ITEM_IDS: Readonly<Record<string, { itemId: number; itemName: string }>> = {
    logs: { itemId: 1511, itemName: 'Logs' },
    'oak logs': { itemId: 1521, itemName: 'Oak logs' },
    'willow logs': { itemId: 1519, itemName: 'Willow logs' },
    'maple logs': { itemId: 1517, itemName: 'Maple logs' },
    'yew logs': { itemId: 1515, itemName: 'Yew logs' },
    'magic logs': { itemId: 1513, itemName: 'Magic logs' },
};

/** Derives canonical 1-99 Firemaking log counts from Haggis's FIREMAKING_TIERS and xp curve. */
export function firemakingSpecialistSupplies(stage = 'Firemaking'): readonly SpecialistSupplyItem[] {
    const tiers = FIREMAKING_TIERS.map(t => ({
        ...FIREMAKING_ITEM_IDS[t.items[0]!.item]!,
        reqLevel: t.level,
        xp25x: t.xpPerAction,
    }));
    const goalXp = xpForLevel(99);
    const counts = new Map<number, { itemName: string; count: number }>();
    let xp = 0;
    let idx = 0;
    while (xp < goalXp + 25 && idx < 165) {
        const lvl = levelForXp(xp);
        let tier = tiers[0]!;
        for (let i = tiers.length - 1; i >= 0; i--) {
            if (lvl >= tiers[i]!.reqLevel) {
                tier = tiers[i]!;
                break;
            }
        }
        const prev = counts.get(tier.itemId);
        if (prev) prev.count += 1;
        else counts.set(tier.itemId, { itemName: tier.itemName, count: 1 });
        xp += tier.xp25x;
        idx++;
        if (xp >= goalXp && idx >= 157 && xp < goalXp + 10) continue;
        if (xp >= goalXp) break;
    }
    return [...counts.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([itemId, info]) => supply(itemId, info.itemName, info.count, stage));
}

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

export const SPECIALIST_SPECS: readonly SpecialistSpec[] = [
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
        planTicks: 1213,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [supply(536, 'Dragon bones', 555, 'Prayer')],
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
        account: 'lightmylog',
        board: SPECIALIST_BOARDS.lightmylog!.name,
        category: SPECIALIST_BOARDS.lightmylog!.category,
        skill: 'firemaking',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/firemaking-specialist.ts',
        defaultEnv: { CAP: '900' },
        planTicks: 749,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: firemakingSpecialistSupplies('Firemaking'),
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
        defaultEnv: { CAP: '2500', CRAFTING_MODE: 'cw' },
        planTicks: 96,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(1617, 'Uncut diamond', 9, 'Crafting'),
            supply(1619, 'Uncut ruby', 3, 'Crafting'),
            supply(1621, 'Uncut emerald', 6, 'Crafting'),
            supply(1623, 'Uncut sapphire', 3, 'Crafting'),
            supply(1625, 'Uncut opal', 18, 'Crafting'),
            supply(1631, 'Uncut dragonstone', 277, 'Crafting'),
            supply(1755, 'Chisel', 1, 'Crafting'),
            supply(2552, 'Ring of dueling(8)', 1, 'Crafting'),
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
        skill: 'agility',
        protectedClock: true,
        status: 'reserved',
        variant: 'solo',
        script: 'scripts/agility-specialist.ts',
        defaultEnv: { CAP: '6500', AGI_ROUTE: 'monkeybars', AGI_POTION: '1', AGI_PRAY: '1', AGI_PIPE_ALIGN: '0' },
        planTicks: 5913,
        weight: 1.0,
        defaultStagingHolder: null,
        requiredSupplies: [
            supply(536, 'Dragon bones', 11, 'Agility'),
            supply(995, 'Coins', 500, 'Agility'),
            supply(1712, 'Amulet of glory(4)', 1, 'Agility'),
            supply(1897, 'Chocolate cake', 4, 'Agility'),
            supply(2434, 'Prayer potion(4)', 3, 'Agility'),
            supply(3032, 'Agility potion(4)', 6, 'Agility'),
        ],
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
        planTicks: 2650,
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
];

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
