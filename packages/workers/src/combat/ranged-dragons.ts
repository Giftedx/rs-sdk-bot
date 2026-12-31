// Multi-trip strict Blue Dragon ranged worker (Falador West Bank <-> Taverley Dungeon safespot) to target level 99.
import { withdrawFast } from '../../../core/src/bank-fast';
import { ensureBankOpen, walkFromBank } from '../../../core/src/bank-trip';
import { accountOf, finish, getWorld, openBot } from '../../../core/src/bot';
import { depositPack } from '../../../core/src/deposit';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { componentId } from '../../../core/src/logout';
import { XP_RATE } from '../../../core/src/content-facts';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { setCombatStyleSeen } from '../../../core/src/open-board-style';
import { goTo } from '../../../core/src/walk';
import { envReserveCounts } from '../../../core/src/walk-leg';
import { BIG_BONES, pendingQuestPrayerXp, prayerBonesTarget } from '../../../core/src/prayer-bones';
import { levelForXp, xpForLevel } from '../../../core/src/xp-curve';
import { questFlags } from '../../../core/src/quest-status';
import { accountServer } from '../../../core/src/quest-complete';
import { playersIn, playersInView, RESOURCE_SITES, siteToken, type SiteBox } from '../../../core/src/site-census';
import { relogBeatsWait } from '../../../core/src/relog-cost';
import { CONTESTED_WORD, nextWait, waitOfflineText } from '../../../core/src/wait-offline';
import { isLiveWorld } from '../../../core/src/websocket-proxy';
import { alchBowReserve, parseLateQuests } from '../market/lundail-shelf';
import { runDustyKey } from '../quest/helpers';
import { TBWT_SPEARS } from '../quest/sweep-plan';
import { BLUE_DRAGON, campNpcBlocksLos, campShootable, openShopWithDoor, RANGED_CAMP_STAGING_ERROR, runRangedCamp, selectCampTarget, startDragonLootProtect, waitDragonLootProtect } from './ranged';
import { DRAGON_BONES_ID } from './survivability';
import { equipBatchFastOrBot } from './tick-combat';
import { BLACK_ARROWS, TRIP_HOMES, combatTrip, homeTeleport, type CombatKit, type TripHome } from './trip-kit';
import type { CombatSession } from './types';
import type { NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { countById, sumCounts } from '../../../core/src/inventory-count';
import { holdSessionEater } from '../../../core/src/sustain';
import { withdrawItemsBatchFast } from '../bank-artisan/burst';
import { HERB_CLEAN_SPECS, reservedHerbLoot, spareHerbLoot } from '../bank-artisan/herblore-recipes';
import { BLUE_DRAGON_RANGED_XP, COINS_AFTER_ARROWS } from '../market/iron-arrow-supply';
import { KNIGHT_SPOT, pickKnightCoins } from '../gather/thieving';

export const MAGIC_SHORTBOW_ID = 861;
export const UNSTRUNG_MAGIC_SHORTBOW_ID = 72;
export const MAGIC_LOGS_ID = 1513;
export const BOW_STRING_ID = 1777;
export const KNIFE_ID = 946;
export const ANTIDRAGON_SHIELD_ID = 1540;
export const DUSTY_KEY_ID = 1590;
export const SHARK_ID = 385;
export const BLUE_DRAGON_FOOD_TIERS: readonly { id: number; native: string }[] = [
    { id: SHARK_ID, native: 'shark' },
    { id: 3144, native: 'tbwt_cooked_karambwan' },
    { id: 373, native: 'swordfish' },
    { id: 365, native: 'bass' },
    { id: 379, native: 'lobster' },
    { id: 361, native: 'tuna' },
    { id: 329, native: 'salmon' },
    { id: 333, native: 'trout' },
    { id: 1891, native: 'cake' },
];
/** The camp's food, with the 2/3 cake and the slice that a bite of a cake leaves. */
const BLUE_DRAGON_FOOD_ID_SET: ReadonlySet<number> = new Set([...BLUE_DRAGON_FOOD_TIERS.map(t => t.id), 1893, 1895]);
export const BLUE_DRAGONHIDE_ID = 1751;

/** What the pack gained as dragon loot: not the arrows, the kit or the food, whose bites tripMeals counts. */
export function campLootGains(before: ReadonlyMap<number, number>, after: ReadonlyMap<number, number>, arrows: ReadonlySet<number>): [number, number][] {
    return [...after]
        .filter(([id]) => !(arrows.has(id) || BLUE_DRAGON_FOOD_ID_SET.has(id) || id === MAGIC_SHORTBOW_ID || id === ANTIDRAGON_SHIELD_ID || id === DUSTY_KEY_ID))
        .map(([id, n]): [number, number] => [id, n - (before.get(id) ?? 0)])
        .filter(([, gain]) => gain > 0);
}
/** The dragon bone that Watch Tower gives Toban, kept from every burial. */
const WATCHTOWER_BONES = 1;
/** Mithril spear (blue_dragon.rs2:23) — backup pre-loot for Tai Bwo Wannai Trio when Hobgoblins drop none. */
export const MITHRIL_SPEAR_ID = 1243;
/** Unidentified guam (blue_dragon.rs2:39 ~randomherb) — pre-loot for Watch Tower so watchtower-prep skips Chaos Druids. */
export const UNIDENTIFIED_GUAM_ID = 199;
export const GUAM_LEAF_ID = 249;
/**
 * Unidentified ranarr (blue_dragon.rs2:39 ~randomherb, 15/128 of 11/128 a kill) — pre-loot for the troll potion of
 * Eadgar's Ruse. The stage's 50 kills give one in 40 of 100 runs, and the druid hunt it replaces takes 26 kills.
 */
export const UNIDENTIFIED_RANARR_ID = 207;
export const RANARR_WEED_ID = 257;
/** The unfinished ranarr potion of Eadgar's Ruse. */
export const RANARR_POTION_UNF_ID = 99;

/**
 * Loot at most 1 bonus Mithril spear on a Blue Dragon's death tile when Tai Bwo Wannai Trio is incomplete, no
 * non-bronze spear is owned yet, and the pack has room for the guaranteed bones (+ optional hide) plus the spear.
 */
export function shouldPrelootDragonTbwtSpear(o: {
    tbwtComplete: boolean;
    ownedSpears: number;
    freeSlots: number;
    hidesRemaining: number;
}): boolean {
    const reservedForMandatory = o.hidesRemaining > 0 ? 2 : 1;
    return !o.tbwtComplete && o.ownedSpears === 0 && o.freeSlots >= reservedForMandatory + 1;
}

/**
 * Loot at most 1 bonus Unidentified guam on a Blue Dragon's death tile when Watch Tower is incomplete, no
 * guam (unidentified or clean) is owned yet, and the pack has room for the guaranteed bones (+ optional hide) plus the herb.
 */
export function shouldPrelootDragonWatchtowerGuam(o: {
    watchtowerComplete: boolean;
    ownedGuams: number;
    freeSlots: number;
    hidesRemaining: number;
}): boolean {
    const reservedForMandatory = o.hidesRemaining > 0 ? 2 : 1;
    return !o.watchtowerComplete && o.ownedGuams === 0 && o.freeSlots >= reservedForMandatory + 1;
}

/** Loot at most 1 bonus Unidentified ranarr while Eadgar's Ruse still needs one; the slot rule is the guam's. */
export function shouldPrelootDragonEadgarRanarr(o: {
    eadgarComplete: boolean;
    ownedRanarrs: number;
    freeSlots: number;
    hidesRemaining: number;
}): boolean {
    const reservedForMandatory = o.hidesRemaining > 0 ? 2 : 1;
    return !o.eadgarComplete && o.ownedRanarrs === 0 && o.freeSlots >= reservedForMandatory + 1;
}
/**
 * Every unidentified herb of a dragon's death tile while Herblore is below 99 (blue_dragon.rs2:39 ~randomherb, 15 of 128
 * a kill). One slot more than the bones and the hide stays free for the arrows.
 */
export function dragonHerbLoot(o: { herblore: number; freeSlots: number; hidesRemaining: number }): number[] {
    const reservedForMandatory = o.hidesRemaining > 0 ? 2 : 1;
    return spareHerbLoot({ herblore: o.herblore, freeSlots: o.freeSlots, reservedSlots: reservedForMandatory + 1 });
}

export const STUDDED_BODY_ID = 1133;
export const STUDDED_CHAPS_ID = 1097;
export const DRAGONHIDE_CHAPS_ID = 1099;
export const DRAGON_VAMBRACES_ID = 1065;
export const AMULET_OF_ACCURACY_ID = 1478;
export const AMULET_OF_POWER_ID = 1731;
export const COIF_ID = 1169;
export const LEATHER_VAMBRACES_ID = 1063;
export const WILLOW_LONGBOW_ID = 847;
export const WILLOW_LONGBOW_NOTE_ID = 848;
export const OAK_LONGBOW_ID = 845;
export const OAK_LONGBOW_NOTE_ID = 846;
export const COINS_ID = 995;
export const BLUE_DRAGON_MULTI_SAFE = { x: 2904, z: 9808 } as const;
// Non-walk-blocking cave stalactites (loc 543, blockwalk=false, blockrange=true) omitted from sdk collision-data.json.
const TAVERLEY_PROJ_BLOCKER_TILES = [
    [2890, 9799], [2892, 9796], [2892, 9801], [2896, 9796], [2896, 9804],
    [2898, 9802], [2905, 9813], [2907, 9794], [2907, 9805], [2907, 9811],
].map(([x, z], i) => ({ index: -1000 - i, id: 543, hp: 1, x, z, tileX: x, tileZ: z }));

const SEERS_BANK = { x: 2725, z: 3493, level: 0 } as const;
const HICKTON_SHOP = { x: 2822, z: 3442, level: 0 } as const;
export const RANGING_GUILD_BOW_SALESMAN = { x: 2671, z: 3434, level: 0 } as const;
export const RANGING_GUILD_ARMOUR_SALESMAN = { x: 2667, z: 3436, level: 0 } as const;
const CAMELOT_SQUARE = { x: 2757, z: 3478, level: 0 } as const;
const WILLOW_LONGBOW_RESERVE = 50;
export const WILLOW_LONGBOW_RESERVE_HIGH_MAGIC = 10;
const willowLongbowReserve = (magicLevel: number): number => magicLevel >= 90 ? WILLOW_LONGBOW_RESERVE_HIGH_MAGIC : WILLOW_LONGBOW_RESERVE;
// Dargaud's Bow and Arrows (ranging.inv + ranging.npc: sell=1000, buy=500, delta=10).
export const DARGAUD_ARROW_TIERS = [
    { id: 888, name: 'mithril_arrow' as const, baseCost: 32, baseStock: 500, deltaMaxHit: 2 },
    { id: 886, name: 'steel_arrow' as const, baseCost: 12, baseStock: 500, deltaMaxHit: 1 },
] as const;
const RANGING_GUILD_ARMOUR_SPECS = [
    { id: STUDDED_BODY_ID, cost: 850, bonus: 8, name: 'Studded body', coveredBy: [STUDDED_BODY_ID, 1135, 2499, 2501, 2503] },
    { id: STUDDED_CHAPS_ID, cost: 750, bonus: 6, name: 'Studded chaps', coveredBy: [STUDDED_CHAPS_ID, DRAGONHIDE_CHAPS_ID, 2493, 2495, 2497] },
    { id: COIF_ID, cost: 200, bonus: 2, name: 'Coif', coveredBy: [COIF_ID, 3749] },
    { id: LEATHER_VAMBRACES_ID, cost: 18, bonus: 4, name: 'Leather vambraces', coveredBy: [LEATHER_VAMBRACES_ID, DRAGON_VAMBRACES_ID, 2487, 2489, 2491] },
] as const;

const DUKE_ROOM = { x: 3209, z: 3221, level: 1 } as const;
const DUKE_STAIRS = { x: 3205, z: 3209 } as const;
const LUMBRIDGE_ENTRANCE = { x: 3221, z: 3218, level: 0 } as const;

export type BlueArrowName = (typeof BLACK_ARROWS)[number];

export const BLUE_ARROW_SPECS: readonly { id: number; name: BlueArrowName }[] = [
    { id: 892, name: 'rune_arrow' },
    { id: 890, name: 'adamant_arrow' },
    { id: 888, name: 'mithril_arrow' },
    { id: 886, name: 'steel_arrow' },
    { id: 884, name: 'iron_arrow' },
    { id: 882, name: 'bronze_arrow' },
];

export type StockMap = Record<number, number>;

function campAlchBows(s: CombatSession, stock: StockMap): number {
    if (process.env.KEEP_ALCH_BOWS !== '1') return 0;
    const flags = questFlags(s.client);
    return alchBowReserve({ magicXp: s.sdk.getSkillXp('Magic') ?? 0, plates: stock[1115] ?? 0,
        late: parseLateQuests(process.env.LATE_QUESTS),
        done: name => !flags || flags.some(f => f.name === name && f.state === 'complete') });
}

export type RangedDragonsOptions = {
    targetLevel: number;
    cap: number;
    tripCap: number;
    home: TripHome;
    returnBy: 'walk' | 'teleport';
    sharks: number;
    maxTrips: number;
    killsPerTrip: number;
    minArrows: number;
    arrow?: BlueArrowName;
    makeMsbIfMissing: boolean;
    explicitKillsPerTrip?: boolean;
    explicitSharks?: boolean;
    keepAllHides?: boolean;
    /** Bury excess dragon bones on-site during idle respawn waits / buffer cap (keeping Watch Tower's 1 bone). */
    buryExcessBones?: boolean;
    prayerBones?: { pendingXp: number | 'quests' };
    /** Keep doing trips until the account owns at least this many dragon bones (a quest item such as Watch Tower's). */
    dragonBonesMin?: number;
    /** CROWD=<n>: the other players at the camp of a practice run. They are gone when a run starts on the safespot. */
    practiceCrowd?: number;
    /** Dragon bones that the camp does not bury, for a later row that worships them (the Ectofuntus). They add no trip. */
    keepBones?: number;
    /** Where the rest of the Ranged XP comes from once the camp has its bones and its hide: the baby dragons of the same dungeon. */
    afterBones?: 'babies';
    stop?: () => boolean;
};

/** A hunt inside the camp's trip. It starts at the safespot, takes the arrows of `arrows` in their order, and returns its kills. */
export type HuntAfterBones = (s: CombatSession, o: { stop: () => boolean; done: () => boolean; xpShort: () => number; arrows: readonly number[] }) => Promise<HuntResult>;
/** `dropped`: the meals that the hunt dropped for room. The trip counts the eaten ones itself. */
export type HuntResult = { kills: number; dropped: Readonly<Record<number, number>> };

export type BlueDragonTripSummary = {
    trip: number;
    ok: boolean;
    kills: number;
    arrowId: number;
    ammoUsed: number;
    arrowsRecovered?: number;
    bones: number;
    bonesBuried?: number;
    hides: number;
    xpGain: number;
    level: number;
    ticks: number;
    failure: string;
};

export type RangedDragonsResult = {
    ok: boolean;
    startLevel: number;
    level: number;
    targetLevel: number;
    xpGain: number;
    trips: number;
    kills: number;
    bonesBanked: number;
    bonesBuried?: number;
    hidesBanked: number;
    arrowsSpent: number;
    ticks: number;
    failure: string;
    tripSummaries: BlueDragonTripSummary[];
};

const heldCount = (s: CombatSession, id: number) =>
    countById(s.sdk.getInventory(), id);

const wornCount = (s: CombatSession, id: number) =>
    countById(s.sdk.getEquipment(), id);

export function combineStock(
    bank: readonly { id: number; count: number }[],
    inv: readonly { id: number; count: number }[],
    eq: readonly { id: number; count: number }[],
): StockMap {
    const out: StockMap = {};
    for (const row of [...bank, ...inv, ...eq]) {
        if (row.count > 0) out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    return out;
}

export function selectBlueArrow(
    stock: StockMap,
    preferred?: BlueArrowName,
    minCount = 100,
): { id: number; name: BlueArrowName; count: number } | undefined {
    if (preferred) {
        const spec = BLUE_ARROW_SPECS.find(a => a.name === preferred);
        if (!spec) return undefined;
        const count = stock[spec.id] ?? 0;
        return count >= minCount ? { ...spec, count } : undefined;
    }
    for (const spec of BLUE_ARROW_SPECS) {
        const count = stock[spec.id] ?? 0;
        if (count >= minCount) return { ...spec, count };
    }
    return undefined;
}

/**
 * Selects an ordered arrow tier chain (strongest first down to `preferred`, e.g. mithril -> steel -> iron) whose
 * combined stock meets `minTotal`. Allows carrying small upgraded stacks bought at Dargaud's ahead of fallback iron
 * arrows without risking mid-trip depletion or leaving upgraded arrows unused in the bank.
 */
export function selectBlueArrowChain(
    stock: StockMap,
    preferred: BlueArrowName | undefined,
    minTotal: number,
    maxPerTier = 2000,
): Array<{ id: number; name: BlueArrowName; count: number }> {
    const floorIdx = preferred ? BLUE_ARROW_SPECS.findIndex(a => a.name === preferred) : BLUE_ARROW_SPECS.length - 1;
    if (floorIdx < 0) return [];
    const tiers: Array<{ id: number; name: BlueArrowName; count: number }> = [];
    for (let i = 0; i <= floorIdx; i++) {
        const spec = BLUE_ARROW_SPECS[i]!;
        const count = Math.min(maxPerTier, Math.max(0, Math.floor(stock[spec.id] ?? 0)));
        if (count >= 2) tiers.push({ ...spec, count });
    }
    if (tiers.length === 0) return [];
    // Cap at 3 stacks (1 worn + up to 2 pack fallbacks), always retaining the strongest tiers and the floor stack if needed.
    const selected: Array<{ id: number; name: BlueArrowName; count: number }> = [];
    let total = 0;
    for (const t of tiers) {
        if (selected.length < 2) {
            selected.push(t);
            total += t.count;
            if (total >= minTotal && t.name === preferred) break;
        } else {
            // 3rd slot: pick the tier that reaches minTotal (preferring highest tier that covers the shortfall).
            const need = minTotal - total;
            const tail = tiers.slice(2);
            const cover = tail.find(x => x.count >= need) ?? tail.sort((a, b) => b.count - a.count)[0];
            if (cover) {
                selected.push(cover);
                total += cover.count;
            }
            break;
        }
    }
    return total >= minTotal ? selected : [];
}

// Every trip carries food: with none, one run of dragon hits off the safespot ends the stage at the flee guard (live
// plan-46: 99 -> 26 HP with 0 food). Eight pieces (160 HP in sharks, 0 eats across s7/s8/s9) leave 18 loot slots/trip
// (53 kills + 1 hide across 3 trips), eliminating the 2-kill 4th Falador round trip (~550t).
export const BLUE_TRIP_FOOD = 8;
// Teleport trips carry 3 rune stacks (law, air, water/fire), so 5 food keeps the same 18 free loot slots/trip
// (53 kills + 1 hide across 3 trips) while leaving 45-100 HP of emergency food on top of 99 Hitpoints.
export const BLUE_TRIP_FOOD_TELEPORT = 5;
// A trip that buries its bones at the camp needs fewer free slots, so it carries more food. With 5 salmon (45 HP) a practice
// trip had no food after 17 of 50 kills, and the HP floor ended the stage at 58 HP.
export const BLUE_TRIP_FOOD_BURY = 10;
// A blue dragon hits up to 31 off the safespot (HP_FLOOR maxHit=31): a walk off it needs one max hit plus a margin, and
// the camp eats back above it between kills (live: a loot walk at 49 HP took two hits to 20 and ended the stage).
export const CAMP_WALK_MIN_HP = 60;
export const CAMP_EAT_TO_HP = 70;
// The HP floor ends the stage at two max hits (58 HP) with no food. From this HP one hit of 29 stays above it, so a camp
// without food goes to the bank below it.
export const CAMP_NO_FOOD_MIN_HP = 88;
export const campLeavesForFood = (o: { hp: number; food: number; kills: number; bankFood: number }): boolean =>
    o.food === 0 && o.bankFood > 0 && o.kills > 0 && o.hp < CAMP_NO_FOOD_MIN_HP;
export function blueTripFoodLimit(
    o: { sharks: number; explicitSharks?: boolean; keepAllHides?: boolean },
    teleportReturn = false,
    bury = false,
): number {
    if (o.explicitSharks || o.keepAllHides) return o.sharks;
    if (bury) return BLUE_TRIP_FOOD_BURY;
    return teleportReturn ? BLUE_TRIP_FOOD_TELEPORT : BLUE_TRIP_FOOD;
}

const TRIP_RUNE_IDS: Readonly<Record<string, number>> = {
    lawrune: 563,
    airrune: 556,
    waterrune: 555,
    firerune: 554,
};

export function canBlueTripTeleport(
    o: { returnBy: 'walk' | 'teleport'; home: TripHome },
    stock: StockMap,
    magicLevel: number,
    reserve?: Readonly<Record<string, number>>,
): boolean {
    if (o.returnBy !== 'teleport') return false;
    const home = TRIP_HOMES[o.home];
    if (magicLevel < home.magic) return false;
    for (const [name, need] of Object.entries(home.runes)) {
        const id = TRIP_RUNE_IDS[name];
        if (id === undefined) return false;
        if ((stock[id] ?? 0) - (reserve?.[name] ?? 0) < need) return false;
    }
    return true;
}

export function selectBlueDragonFood(
    stock: StockMap,
    limit: number,
): Array<{ id: number; count: number; native: string }> {
    const out: Array<{ id: number; count: number; native: string }> = [];
    let rem = Math.max(0, Math.floor(limit));
    for (const tier of BLUE_DRAGON_FOOD_TIERS) {
        if (rem <= 0) break;
        const avail = Math.max(0, Math.floor(stock[tier.id] ?? 0));
        if (avail <= 0) continue;
        const take = Math.min(rem, avail);
        out.push({ id: tier.id, count: take, native: tier.native });
        rem -= take;
    }
    return out;
}

export function buildBlueDragonTripKit(o: {
    arrow: { id: number; name: BlueArrowName };
    arrows: number;
    extraArrows?: readonly { id: number; name: BlueArrowName; count: number }[];
    sharks: number;
    home: TripHome;
    teleportRunes: boolean;
    extraWorn?: readonly CombatKit[];
    foodItems?: readonly { id: number; count: number; native: string }[];
}): CombatKit[] {
    // Keep the 2H Magic shortbow in the pack during entry/exit so the Anti-dragon shield rides in slot 5
    // past the dragons; campBlueDragonKills swaps MSB on at the safespot and restores the shield on exit.
    const kit: CombatKit[] = [
        { id: MAGIC_SHORTBOW_ID, count: 1, native: 'magic_shortbow' },
        { id: o.arrow.id, count: o.arrows, slot: 13, native: o.arrow.name },
        { id: ANTIDRAGON_SHIELD_ID, count: 1, slot: 5, native: 'antidragonbreathshield' },
        { id: DUSTY_KEY_ID, count: 1, native: 'dusty_key' },
    ];
    if (o.extraArrows?.length) {
        for (const extra of o.extraArrows) {
            if (extra.id !== o.arrow.id && extra.count > 0) {
                kit.push({ id: extra.id, count: extra.count, native: extra.name });
            }
        }
    }
    if (o.teleportRunes) {
        kit.push({ id: 563, count: 1, native: 'lawrune' }, { id: 556, count: 3, native: 'airrune' });
        if (o.home === 'falador') kit.push({ id: 555, count: 1, native: 'waterrune' });
        else kit.push({ id: 554, count: 1, native: 'firerune' });
    }
    if (o.foodItems?.length) {
        for (const f of o.foodItems) {
            if (f.count > 0) kit.push({ id: f.id, count: f.count, native: f.native });
        }
    } else if (o.sharks > 0) {
        kit.push({ id: SHARK_ID, count: o.sharks, native: 'shark' });
    }
    if (o.extraWorn?.length) kit.push(...o.extraWorn);
    return kit;
}

export function shouldBuryExcessDragonBones(
    o: Pick<RangedDragonsOptions, 'keepAllHides' | 'explicitKillsPerTrip' | 'dragonBonesMin' | 'buryExcessBones'>,
): boolean {
    return o.buryExcessBones !== false
        && !o.keepAllHides
        && !o.explicitKillsPerTrip
        && (o.dragonBonesMin ?? 0) === 0;
}

/** Excess dragon bones currently in the pack that can be buried on-site while preserving `keepBankedBones` (Watch Tower). */
export function excessDragonBonesCount(
    heldBones: number,
    bankedBones: number,
    keepBankedBones: number,
    prayerLevel: number,
): number {
    if (prayerLevel >= 99 || heldBones <= 0) return 0;
    const keepInPack = Math.max(0, keepBankedBones - Math.max(0, bankedBones));
    return Math.max(0, heldBones - keepInPack);
}

/** The fish that stay in the pack when a full pack makes room for a bone that a later row wants (KEEP_BONES). */
const CAMP_FISH_KEPT = 5;
/** A full pack drops a fish for a wanted bone: the camp shoots from the safe spot and hardly eats. False: it buries. */
export function dropsFishForBone(fish: number, heldBones: number, bankedBones: number, keepBankedBones: number): boolean {
    return fish > CAMP_FISH_KEPT && heldBones > 0 && heldBones + Math.max(0, bankedBones) <= keepBankedBones;
}

/**
 * What makes room in the pack before a kill. The bone takes one slot, and the server refuses the arrows of a full pack, so
 * they need a second one. `full`: the most slots that leave room for the bone. `excess`: the bones that can go when the next
 * bone has no slot. `spare`: those that no later row wants, the only ones that go for the arrows. Null: shoot.
 */
export function campRoomStep(o: { pack: number; full: number; fish: number; bones: number; banked: number; keep: number; excess: number; spare: number }): 'fish' | 'bury' | null {
    if (o.pack < o.full || o.excess <= 0) return null;
    if (dropsFishForBone(o.fish, o.bones, o.banked, o.keep)) return 'fish';
    return o.pack > o.full || o.spare > 0 ? 'bury' : null;
}

/** Highest-tier owned ranged armour per slot that passes native combat-kit validation and level requirements. */
export function selectBlueDragonExtraWorn(
    stock: StockMap,
    levels: { ranged: number; defence: number },
): CombatKit[] {
    const out: CombatKit[] = [];
    if (levels.ranged >= 20 && (stock[COIF_ID] ?? 0) > 0) {
        out.push({ id: COIF_ID, count: 1, slot: 0, native: 'coif' });
    }
    if ((stock[AMULET_OF_POWER_ID] ?? 0) > 0) {
        out.push({ id: AMULET_OF_POWER_ID, count: 1, slot: 2, native: 'amulet_of_power' });
    } else if ((stock[AMULET_OF_ACCURACY_ID] ?? 0) > 0) {
        out.push({ id: AMULET_OF_ACCURACY_ID, count: 1, slot: 2, native: 'amulet_of_accuracy' });
    }
    if (levels.ranged >= 20 && levels.defence >= 20 && (stock[STUDDED_BODY_ID] ?? 0) > 0) {
        out.push({ id: STUDDED_BODY_ID, count: 1, slot: 4, native: 'studded_body' });
    }
    if (levels.ranged >= 40 && (stock[DRAGONHIDE_CHAPS_ID] ?? 0) > 0) {
        out.push({ id: DRAGONHIDE_CHAPS_ID, count: 1, slot: 7, native: 'dragonhide_chaps' });
    } else if (levels.ranged >= 20 && (stock[STUDDED_CHAPS_ID] ?? 0) > 0) {
        out.push({ id: STUDDED_CHAPS_ID, count: 1, slot: 7, native: 'studded_chaps' });
    }
    if (levels.ranged >= 40 && (stock[DRAGON_VAMBRACES_ID] ?? 0) > 0) {
        out.push({ id: DRAGON_VAMBRACES_ID, count: 1, slot: 9, native: 'dragon_vambraces' });
    } else if (levels.ranged >= 1 && (stock[LEATHER_VAMBRACES_ID] ?? 0) > 0) {
        out.push({ id: LEATHER_VAMBRACES_ID, count: 1, slot: 9, native: 'leather_vambraces' });
    }
    return out;
}

/**
 * Plans a one-shot Camelot -> Ranging Guild (+20 Ranged Attack: Studded body/chaps + Coif + Leather vambraces for
 * 1,818 gp, funded by Dargaud's 50% Willow longbow buyback right next door) -> Falador trip when missing >= +10 bonus.
 */
export function planRangingGuildArmourTrip(o: {
    stock: StockMap;
    alchBows?: number;
    rangedLevel: number;
    defenceLevel: number;
    magicLevel: number;
    reserve?: Readonly<Record<string, number>>;
    targetXpShort: number;
    home: TripHome;
}): {
    items: Array<{ id: number; cost: number; name: string }>;
    totalCost: number;
    coinsToWithdraw: number;
    bowsToSell: number;
} | null {
    if (o.targetXpShort < 200_000 || o.rangedLevel < 40 || o.defenceLevel < 20 || o.magicLevel < 45) return null;
    const missing = RANGING_GUILD_ARMOUR_SPECS.filter(spec => spec.coveredBy.every(id => (o.stock[id] ?? 0) === 0));
    const missingBonus = missing.reduce((sum, s) => sum + s.bonus, 0);
    if (missingBonus < 10) return null;
    const home = TRIP_HOMES[o.home];
    if (o.magicLevel < home.magic) return null;
    const freeRunes = (id: number, name: string) => (o.stock[id] ?? 0) - (o.reserve?.[name] ?? 0);
    // Reserve 1 Camelot tele + 1 home tele for this trip PLUS 1 home tele for the dragon trip itself.
    const needLaws = 1 + (home.runes.lawrune ?? 1) * 2;
    const needAirs = 5 + (home.runes.airrune ?? 3) * 2;
    const homeElem = o.home === 'falador' ? { id: 555, name: 'waterrune' } : { id: 554, name: 'firerune' };
    const needElem = ((home.runes as Record<string, number>)[homeElem.name] ?? 1) * 2;
    if (freeRunes(563, 'lawrune') < needLaws || freeRunes(556, 'airrune') < needAirs || freeRunes(homeElem.id, homeElem.name) < needElem) {
        return null;
    }
    const totalCost = missing.reduce((sum, s) => sum + s.cost, 0);
    const availCoins = Math.max(0, o.stock[COINS_ID] ?? 0);
    const shortCoins = Math.max(0, totalCost - availCoins);
    let bowsToSell = 0;
    if (shortCoins > 0) {
        // Dargaud's Bow and Arrows (ranging.npc: shop_buy_multiplier=500, shop_delta=10, willow_longbow cost=320, base=20).
        let proceeds = 0;
        const maxBows = Math.min(20, Math.max(0, (o.stock[WILLOW_LONGBOW_ID] ?? 0) - Math.max(willowLongbowReserve(o.magicLevel), o.alchBows ?? 0)));
        while (bowsToSell < maxBows && proceeds < shortCoins) {
            const mult = Math.max(100, 500 - 10 * bowsToSell);
            proceeds += Math.floor((320 * mult) / 1000);
            bowsToSell++;
        }
        if (proceeds < shortCoins) return null;
        // Take 1 spare bow (within cap) in case another player recently sold 1 bow on live.
        if (bowsToSell < maxBows) bowsToSell++;
    }
    return {
        items: missing.map(({ id, cost, name }) => ({ id, cost, name })),
        totalCost,
        coinsToWithdraw: Math.min(availCoins, totalCost),
        bowsToSell,
    };
}

/** Exact RS2 shop.rs2 calc_shop_value buy cost at Dargaud's (sell=1000, delta=10) for `qty` items from `currentStock`. */
export function dargaudBuyChunkCost(baseCost: number, baseStock: number, currentStock: number, qty: number): number {
    let total = 0;
    for (let i = 0; i < qty; i++) {
        const diff = currentStock - i - baseStock;
        const int5 = Math.min(1000, Math.max(-5000, diff * 10));
        const mult = Math.max(100, 1000 - int5);
        total += Math.max(1, Math.floor((baseCost * mult) / 1000));
    }
    return total;
}

function dargaudBowSellProceeds(baseCost: number, bows: number): number {
    let total = 0;
    for (let i = 0; i < bows; i++) {
        const int5 = Math.min(1000, Math.max(-5000, i * 10));
        const mult = Math.max(100, 500 - int5);
        total += Math.floor((baseCost * mult) / 1000);
    }
    return total;
}

/** Exact RS2 shop.rs2 sell proceeds for `bows` Willow longbows (cost=320, buy=500, delta=10, base=20) at Dargaud's. */
export function dargaudWillowSellProceeds(bows: number): number {
    return dargaudBowSellProceeds(320, bows);
}

/** Exact RS2 shop.rs2 sell proceeds for `bows` Oak longbows (cost=160, buy=500, delta=10, base=20) at Dargaud's. */
export function dargaudOakSellProceeds(bows: number): number {
    return dargaudBowSellProceeds(160, bows);
}

export interface DargaudArrowBuy {
    id: number;
    name: BlueArrowName;
    qty: number;
    baseCost: number;
    baseStock: number;
    estCost: number;
}

/** Every arrow the camp shoots, weakest first. */
const CAMP_ARROW_STOCK_IDS = [884, 886, 888, 890, 892] as const;
/** The owned arrows that a camp with ARROW=`preferred` shoots: that tier and the stronger ones (selectBlueArrowChain). */
const campArrowStock = (stock: StockMap, preferred?: BlueArrowName): number => CAMP_ARROW_STOCK_IDS
    .slice(Math.max(0, CAMP_ARROW_STOCK_IDS.findIndex(id => BLUE_ARROW_SPECS.some(a => a.id === id && a.name === preferred))))
    .reduce((n, id) => n + (stock[id] ?? 0), 0);
/** Arrows for each 10,500 Ranged XP (one dragon) that the visit buys: nine live runs spent 11 to 21. */
const CAMP_FILL_ARROWS_PER_KILL = 20;
/** The share that lets the visit replace the trip to Lowe: live Haggisnt spent 502 arrows on 34 dragons of XP. */
const CAMP_COVER_ARROWS_PER_KILL = 15;
/** The arrows from here to the target XP, and the last kill's arrows as a reserve (CAMP_KILL_ARROWS). */
export const campArrowsFor = (targetXpShort: number, perKill = CAMP_FILL_ARROWS_PER_KILL): number =>
    targetXpShort > 0 ? Math.ceil(targetXpShort / BLUE_DRAGON_RANGED_XP) * perKill + CAMP_KILL_ARROWS : 0;

/**
 * What the visit buys at his open shop: the planned steel and mithril arrows first, then iron ones for all that is still
 * short of `need`, then steel when the iron shelf ends. A mithril arrow costs 32 to 192 coins, so more of them than planned
 * come only up to `cover`, the arrows short of CAMP_COVER_ARROWS_PER_KILL. `shelf` gives the live count. A shelf above its base
 * stock holds the goods of a player, so an Iron Man buys nothing there. The upgrades spend no more than their planned cost,
 * and never the coins of the iron arrows still short.
 */
export function dargaudVisitBuys(o: { need: number; cover: number; upgrades: readonly DargaudArrowBuy[]; iron: boolean; shelf: (id: number) => number; coins: number }): DargaudArrowBuy[] {
    const STEP = 5, [mithril, steel] = DARGAUD_ARROW_TIERS;
    const live = (t: { id: number; baseStock: number }) => { const n = o.shelf(t.id); return n > 0 && n <= t.baseStock ? n : 0; };
    const buys = new Map<number, DargaudArrowBuy>();
    let short = o.need, coins = o.coins;
    type Tier = Pick<DargaudArrowBuy, 'id' | 'name' | 'baseCost' | 'baseStock'>;
    /** One step more of `t`, when its shelf has it and it costs `most` coins at the highest. */
    const take = (t: Tier, most: number): number => {
        const buy = buys.get(t.id) ?? { id: t.id, name: t.name, baseCost: t.baseCost, baseStock: t.baseStock, qty: 0, estCost: 0 }, left = live(t) - buy.qty;
        if (left < STEP) return 0;
        const cost = dargaudBuyChunkCost(t.baseCost, t.baseStock, left, STEP);
        if (cost > most) return 0;
        buys.set(t.id, { ...buy, qty: buy.qty + STEP, estCost: buy.estCost + cost });
        coins -= cost;
        short -= STEP;
        return cost;
    };
    const ironCost = (n: number) => o.iron ? dargaudBuyChunkCost(DARGAUD_IRON_ARROW.baseCost, DARGAUD_IRON_ARROW.baseStock, live(DARGAUD_IRON_ARROW), Math.min(live(DARGAUD_IRON_ARROW), Math.max(0, n))) : 0;
    const upgrades = o.upgrades.filter(b => b.id !== DARGAUD_IRON_ARROW.id);
    let budget = upgrades.reduce((n, b) => n + b.estCost, 0);
    for (const b of upgrades) for (let n = 0; n + STEP <= b.qty; n += STEP) {
        const cost = take(b, Math.min(budget, coins - ironCost(short - STEP)));
        if (!cost) break;
        budget -= cost;
    }
    for (const t of [...(o.iron ? [DARGAUD_IRON_ARROW] : []), steel]) while (short > 0 && take(t, coins));
    while (short > o.need - o.cover && take(mithril, coins));
    return [...buys.values()];
}

/**
 * Plans the arrows of the Dargaud's Bow & Arrows visit that `planRangingGuildArmourTrip` makes, with no extra travel.
 * First the arrows that the camp is short of (campArrowsFor): iron from the coins above COINS_AFTER_ARROWS and the surplus
 * Willow longbows, then steel when his iron shelf ends. A camp with ARROW=steel_arrow buys no iron. A camp that runs out pays 106 to 547 ticks for the refill and about
 * 260 for a second way in and out (live Haggisnt: two refills and two more trips). The bows left over buy a Mithril + Steel
 * upgrade, and each of these arrows takes the place of an iron one. At the open shop dargaudVisitBuys reads the live shelves.
 */
export function planDargaudArrowUpgrade(o: {
    stock: StockMap;
    alchBows?: number;
    magicLevel: number;
    armourTotalCost: number;
    armourCoinsToWithdraw: number;
    armourBowsToSell: number;
    targetXpShort: number;
    preferredArrow?: BlueArrowName;
}): {
    totalBowsToSell: number;
    extraBowsToSell: number;
    /** The arrows short of the camp's target before the visit. */
    need: number;
    /** The arrows short of CAMP_COVER_ARROWS_PER_KILL before the visit. */
    cover: number;
    /** Coins to take from the bank for the arrows, past the coins of the armour. The rest comes back to the bank. */
    arrowCoins: number;
    plannedArrowCost: number;
    buys: DargaudArrowBuy[];
} | null {
    if (o.targetXpShort < 200_000) return null;
    if (o.preferredArrow === 'mithril_arrow' || o.preferredArrow === 'adamant_arrow' || o.preferredArrow === 'rune_arrow') return null;
    const reserve = Math.max(willowLongbowReserve(o.magicLevel), o.alchBows ?? 0);
    const maxTotalBows = Math.max(o.armourBowsToSell, (o.stock[WILLOW_LONGBOW_ID] ?? 0) - reserve);
    const bowBudget = Math.max(0, dargaudWillowSellProceeds(maxTotalBows) + o.armourCoinsToWithdraw - o.armourTotalCost);
    const spareCoins = Math.max(0, (o.stock[COINS_ID] ?? 0) - o.armourCoinsToWithdraw - COINS_AFTER_ARROWS);
    const CHUNK = 10;
    const qtyByTier = DARGAUD_ARROW_TIERS.map(() => 0);
    const costByTier = DARGAUD_ARROW_TIERS.map(() => 0);

    const shortOf = (perKill?: number) => Math.max(0, campArrowsFor(o.targetXpShort, perKill) - campArrowStock(o.stock, o.preferredArrow));
    const need = shortOf(), cover = shortOf(CAMP_COVER_ARROWS_PER_KILL);
    let short = need;
    let iron = 0, ironCost = 0, spent = 0;
    const steel = DARGAUD_ARROW_TIERS.findIndex(t => t.id === DARGAUD_STEEL_ARROW.id);
    while (o.preferredArrow !== 'steel_arrow' && short > 0 && iron + CHUNK <= DARGAUD_IRON_ARROW.baseStock) {
        const c = dargaudBuyChunkCost(DARGAUD_IRON_ARROW.baseCost, DARGAUD_IRON_ARROW.baseStock, DARGAUD_IRON_ARROW.baseStock - iron, CHUNK);
        if (spent + c > bowBudget + spareCoins) break;
        iron += CHUNK;
        ironCost += c;
        spent += c;
        short -= CHUNK;
    }
    while (short > 0 && qtyByTier[steel]! + CHUNK <= DARGAUD_STEEL_ARROW.baseStock) {
        const c = dargaudBuyChunkCost(DARGAUD_STEEL_ARROW.baseCost, DARGAUD_STEEL_ARROW.baseStock, DARGAUD_STEEL_ARROW.baseStock - qtyByTier[steel]!, CHUNK);
        if (spent + c > bowBudget + spareCoins) break;
        qtyByTier[steel]! += CHUNK;
        costByTier[steel]! += c;
        spent += c;
        short -= CHUNK;
    }
    // Priced before the upgrades take the place of iron arrows, so they pay for that iron when a better shelf is empty.
    const arrowCoins = Math.min(spareCoins, spent);

    // Greedy 10-arrow chunk allocator maximizing marginal maxHit gain per gp across Mithril (+2) and Steel (+1).
    const MAX_PER_TIER = 200;
    const upgraded = [886, 888, 890, 892].reduce((n, id) => n + (o.stock[id] ?? 0), 0);
    const upgrades = upgraded < 150 && maxTotalBows > o.armourBowsToSell && bowBudget + arrowCoins - spent >= 400;
    while (upgrades) {
        let bestIdx = -1;
        let bestScore = 0;
        let bestChunkCost = 0;
        for (let i = 0; i < DARGAUD_ARROW_TIERS.length; i++) {
            const tier = DARGAUD_ARROW_TIERS[i]!;
            if (qtyByTier[i]! + CHUNK > MAX_PER_TIER) continue;
            const c = dargaudBuyChunkCost(tier.baseCost, tier.baseStock, tier.baseStock - qtyByTier[i]!, CHUNK);
            if (spent + c > bowBudget + arrowCoins) continue;
            const score = tier.deltaMaxHit / c;
            if (score > bestScore) {
                bestScore = score;
                bestIdx = i;
                bestChunkCost = c;
            }
        }
        if (bestIdx < 0) break;
        qtyByTier[bestIdx]! += CHUNK;
        costByTier[bestIdx]! += bestChunkCost;
        spent += bestChunkCost;
        short -= CHUNK;
    }
    // The camp shoots the better arrows first and loses as many of them for each kill: they replace the dearest iron arrows.
    while (iron > 0 && short + CHUNK <= 0) {
        iron -= CHUNK;
        const c = dargaudBuyChunkCost(DARGAUD_IRON_ARROW.baseCost, DARGAUD_IRON_ARROW.baseStock, DARGAUD_IRON_ARROW.baseStock - iron, CHUNK);
        ironCost -= c;
        spent -= c;
        short += CHUNK;
    }

    const buys: DargaudArrowBuy[] = iron > 0 ? [{ ...DARGAUD_IRON_ARROW, qty: iron, estCost: ironCost }] : [];
    for (let i = 0; i < DARGAUD_ARROW_TIERS.length; i++) {
        if (qtyByTier[i]! <= 0) continue;
        const tier = DARGAUD_ARROW_TIERS[i]!;
        buys.push({
            id: tier.id,
            name: tier.name,
            qty: qtyByTier[i]!,
            baseCost: tier.baseCost,
            baseStock: tier.baseStock,
            estCost: costByTier[i]!,
        });
    }
    if (buys.length === 0) return null;

    // Every bow above the reserve goes: he pays 32 coins at the least, and one tick sells 40 of them.
    const totalBowsToSell = maxTotalBows;

    return {
        totalBowsToSell,
        extraBowsToSell: totalBowsToSell - o.armourBowsToSell,
        need,
        cover,
        arrowCoins,
        plannedArrowCost: spent,
        buys,
    };
}

/**
 * The arrows that the armour visit buys, when they and the owned ones cover the camp, else 0. The row then needs no trip to
 * Lowe before it: live, his shelf was 1,232 arrows short and one arrow cost 18 coins, against 3 to 18 at Dargaud's.
 */
export function campArrowsAtArmourVisit(o: Parameters<typeof planRangingGuildArmourTrip>[0] & { preferredArrow?: BlueArrowName }): number {
    const armour = planRangingGuildArmourTrip(o);
    const plan = armour && planDargaudArrowUpgrade({
        ...o, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw, armourBowsToSell: armour.bowsToSell,
    });
    const arrows = plan ? plan.buys.reduce((n, b) => n + b.qty, 0) : 0;
    return arrows + campArrowStock(o.stock, o.preferredArrow) >= campArrowsFor(o.targetXpShort, CAMP_COVER_ARROWS_PER_KILL) ? arrows : 0;
}

/** West of this x a camp starts at the Seers bank, and Hickton sells it the missing studded body and chaps on the way to Falador. */
const SEERS_START_X = 2800, HICKTON_COINS = 1700;
export const startsAtSeers = (at: { x: number; level: number }): boolean => at.level === 0 && at.x < SEERS_START_X;
/** After this purchase the armour visit at Dargaud is not worth its way, so it buys no arrows either. */
export const buysAtHickton = (stock: StockMap): boolean =>
    ((stock[STUDDED_BODY_ID] ?? 0) === 0 || (stock[STUDDED_CHAPS_ID] ?? 0) === 0) && (stock[COINS_ID] ?? 0) >= HICKTON_COINS;

/** campArrowsAtArmourVisit for an account that stands at its open bank, for the camp to Ranged 99 from Falador. */
export function armourVisitArrows(s: CombatSession): number {
    const stock = combineStock(s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
    const xp = s.sdk.getSkillXp('Ranged') ?? 0;
    return campArrowsAtArmourVisit({
        stock, alchBows: campAlchBows(s, stock), rangedLevel: levelForXp(xp), defenceLevel: s.sdk.getSkill('Defence')?.baseLevel ?? 1,
        magicLevel: s.sdk.getSkill('Magic')?.baseLevel ?? 1, reserve: envReserveCounts(), targetXpShort: xpForLevel(99) - xp,
        home: 'falador', preferredArrow: 'iron_arrow',
    });
}

export interface EmergencyDargaudRestockPlan {
    coinsToWithdraw: number;
    bowsToSell: number;
    /** `bowsToSell` and the spare ones: a low shelf asks up to 5 times the price. */
    bowsToCarry: number;
    /** The arrows that the next trip needs at least. */
    minQty: number;
    oakBowsToSell: number;
    thieveCoinsNeeded: number;
    plannedArrowCost: number;
    useCamelotTele: boolean;
    useHomeTele: boolean;
    buy: DargaudArrowBuy;
}

const SPARE_RESTOCK_BOWS = 10;

/** The coins to hold before the purchase: the plan priced a full shelf, and the least that the trip needs can cost more. */
export const restockCoinGoal = (plan: Pick<EmergencyDargaudRestockPlan, 'plannedArrowCost' | 'minQty' | 'buy'>, shelf: number): number =>
    Math.max(plan.plannedArrowCost, dargaudBuyChunkCost(plan.buy.baseCost, plan.buy.baseStock, shelf, Math.min(shelf, plan.minQty)));

const DARGAUD_IRON_ARROW = { id: 884, name: 'iron_arrow' as const, baseCost: 3, baseStock: 500 } as const;
const DARGAUD_STEEL_ARROW = { id: 886, name: 'steel_arrow' as const, baseCost: 12, baseStock: 500 } as const;

/** With no arrows left the camp ends well when Ranged is done and only the bones of Prayer 99 are short. */
export const bonesCanWait = (o: { targetReached: boolean; prayerBones: boolean; dragonBones: number; dragonBonesMin: number }): boolean =>
    o.targetReached && o.prayerBones && o.dragonBones >= o.dragonBonesMin;

/**
 * A refill that the coins and the longbows pay to this share buys no more: the way over the Ardougne knights adds about 250
 * ticks (live HaggisAgain: 406 ticks with knights, 106 to 119 without).
 */
export const FUNDED_REFILL_SHARE = 0.6;

/**
 * Emergency post-death arrow restock at Dargaud's Bow & Arrows (Camelot/walk -> optional Ardougne Knight coins -> Dargaud -> home bank).
 * Runs ONLY when usable banked arrows fall below `minArrows`, adding zero ticks to normal runs.
 * Uses `WILLOW_LONGBOW_RESERVE = 0` at Magic >= 90, then Oak longbows, then Ardougne Knight pickpocketing (Thieving >= 55)
 * to fund enough Iron arrows (strictly capped at `baseStock = 500`).
 * Falls back to walking via `goTo` when free teleport runes above reserve are insufficient.
 */
export function planEmergencyDargaudArrowRestock(o: {
    stock: StockMap;
    alchBows?: number;
    magicLevel: number;
    thievingLevel?: number;
    home: TripHome;
    reserve?: Readonly<Record<string, number>>;
    minArrows: number;
    targetXpShort: number;
    /** The iron arrows on the shelf after the last visit. When they are too few, the plan buys steel arrows. */
    ironShelf?: number;
}): EmergencyDargaudRestockPlan | null {
    const home = TRIP_HOMES[o.home];
    const freeRunes = (id: number, name: string) => (o.stock[id] ?? 0) - (o.reserve?.[name] ?? 0);
    const homeElem = o.home === 'falador' ? { id: 555, name: 'waterrune' } : { id: 554, name: 'firerune' };
    const homeLawCost = home.runes.lawrune ?? 1;
    const homeAirCost = home.runes.airrune ?? 3;
    const homeElemCost = (home.runes as Record<string, number>)[homeElem.name] ?? 1;
    const useCamelotTele = o.magicLevel >= 45 && freeRunes(563, 'lawrune') >= 1 && freeRunes(556, 'airrune') >= 5;
    const useHomeTele = o.magicLevel >= home.magic
        && freeRunes(563, 'lawrune') >= (useCamelotTele ? 1 : 0) + homeLawCost
        && freeRunes(556, 'airrune') >= (useCamelotTele ? 5 : 0) + homeAirCost
        && freeRunes(homeElem.id, homeElem.name) >= homeElemCost;

    const availCoins = Math.max(0, o.stock[COINS_ID] ?? 0);
    const reserveBows = Math.max(o.magicLevel >= 90 ? 0 : WILLOW_LONGBOW_RESERVE, o.alchBows ?? 0);
    const maxWillowBows = Math.min(20, Math.max(0, (o.stock[WILLOW_LONGBOW_ID] ?? 0) - reserveBows));
    const maxOakBows = Math.min(20, Math.max(0, o.stock[OAK_LONGBOW_ID] ?? 0));
    const bowBudget = availCoins + dargaudWillowSellProceeds(maxWillowBows) + dargaudOakSellProceeds(maxOakBows);
    const canThieveKnights = (o.thievingLevel ?? 1) >= 55;

    const ownedIron = Math.max(0, o.stock[DARGAUD_IRON_ARROW.id] ?? 0);
    const steel = o.ironShelf !== undefined && ownedIron + o.ironShelf < o.minArrows;
    const arrow = steel ? DARGAUD_STEEL_ARROW : DARGAUD_IRON_ARROW;
    const owned = ownedIron + (steel ? Math.max(0, o.stock[DARGAUD_STEEL_ARROW.id] ?? 0) : 0);
    const minBuy = Math.max(10, Math.ceil(Math.max(10, o.minArrows - owned) / 10) * 10);
    const kills = Math.ceil(Math.max(0, o.targetXpShort) / 10_500);
    const desiredTarget = steel ? minBuy : Math.min(400, Math.max(minBuy, kills * 28 + o.minArrows - ownedIron));

    let qty = Math.ceil(desiredTarget / 10) * 10;
    const shelfCost = (n: number) => dargaudBuyChunkCost(arrow.baseCost, arrow.baseStock, arrow.baseStock, n);
    let cost = shelfCost(qty);
    let funded = qty;
    while (funded >= minBuy && shelfCost(funded) > bowBudget) funded -= 10;
    if (!canThieveKnights && funded < minBuy) return null;
    if (!canThieveKnights || funded >= Math.max(minBuy, FUNDED_REFILL_SHARE * qty)) {
        qty = funded;
        cost = shelfCost(qty);
    }

    const coinsToWithdraw = Math.min(availCoins, cost);
    const shortAfterCoins = Math.max(0, cost - coinsToWithdraw);
    let bowsToSell = 0;
    while (bowsToSell < maxWillowBows && dargaudWillowSellProceeds(bowsToSell) < shortAfterCoins) {
        bowsToSell++;
    }
    if (dargaudWillowSellProceeds(bowsToSell) >= shortAfterCoins && bowsToSell < maxWillowBows) {
        // Carry 1 spare Willow bow if banked in case live stock shifted slightly below baseStock.
        bowsToSell++;
    }

    const shortAfterWillow = Math.max(0, shortAfterCoins - dargaudWillowSellProceeds(bowsToSell));
    let oakBowsToSell = 0;
    if (shortAfterWillow > 0) {
        while (oakBowsToSell < maxOakBows && dargaudOakSellProceeds(oakBowsToSell) < shortAfterWillow) {
            oakBowsToSell++;
        }
        if (dargaudOakSellProceeds(oakBowsToSell) >= shortAfterWillow && oakBowsToSell < maxOakBows) {
            oakBowsToSell++;
        }
    }

    const remainingShort = Math.max(0, cost - coinsToWithdraw - dargaudWillowSellProceeds(bowsToSell) - dargaudOakSellProceeds(oakBowsToSell));
    let thieveCoinsNeeded = 0;
    if (remainingShort > 0) {
        if (!canThieveKnights) return null;
        // `cost` is the price from a full shelf, and the live shelf is full on a first visit. A lower shelf sells fewer arrows
        // for the coins, which costs less than 1.5 times the coins: a refill from no coins stole 5,000 in 585 to 794 ticks.
        thieveCoinsNeeded = Math.min(5000, Math.ceil((remainingShort * 1.1 + 100) / 50) * 50);
    }

    return {
        coinsToWithdraw,
        bowsToSell,
        bowsToCarry: Math.min(maxWillowBows, bowsToSell + SPARE_RESTOCK_BOWS),
        minQty: minBuy,
        oakBowsToSell,
        thieveCoinsNeeded,
        plannedArrowCost: cost,
        useCamelotTele,
        useHomeTele,
        buy: {
            id: arrow.id,
            name: arrow.name,
            qty,
            baseCost: arrow.baseCost,
            baseStock: arrow.baseStock,
            estCost: cost,
        },
    };
}

let dragonRsmod: typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') | undefined;
/** Computes a size-4 Blue Dragon's actual 1-tile naive chase step toward `safe`, matching server PathingEntity.naivePathToTarget. */
export function nextDragonChaseStep(swX: number, swZ: number, safe: { x: number; z: number }): { x: number; z: number } {
    dragonRsmod ??= require('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder') as typeof import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    const wp = dragonRsmod.findNaivePath(0, swX, swZ, safe.x, safe.z, 4, 4, 1, 1, 0, 0);
    if (!wp?.length) return { x: swX, z: swZ };
    const wx = (wp[0]! >> 14) & 0x3fff;
    const wz = wp[0]! & 0x3fff;
    return { x: swX + Math.sign(wx - swX), z: swZ + Math.sign(wz - swZ) };
}

export function computeTripArrowWithdraw(available: number, minArrows = 100, maxPerTrip = 2000): number {
    if (available < minArrows) return 0;
    return Math.min(maxPerTrip, available);
}

export function parseRangedDragonsOptions(
    args: readonly string[],
    baseEnv: Record<string, string | undefined> = process.env,
): RangedDragonsOptions {
    const env = { ...baseEnv };
    const pos: string[] = [];
    for (const a of args) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(a);
        if (m) env[m[1]!] = m[2]!;
        else pos.push(a);
    }
    const positionalTarget = pos[0] && /^\d+$/.test(pos[0]) ? Number(pos[0]) : undefined;
    const targetLevel = Number(positionalTarget ?? env.TARGET_LEVEL ?? 99);
    const cap = Number(env.CAP ?? 250_000);
    const tripCap = Number(env.TRIP_CAP ?? 6000);
    const home = (env.HOME_BANK ?? 'falador') as TripHome;
    const returnBy = (env.RETURN_BY ?? 'walk') as 'walk' | 'teleport';
    const explicitSharks = env.SHARKS !== undefined;
    const explicitKillsPerTrip = env.KILLS_PER_TRIP !== undefined;
    const keepAllHides = env.KEEP_ALL_HIDES === '1';
    const buryExcessBones = env.BURY_EXCESS_BONES !== '0';
    const sharks = Number(env.SHARKS ?? 2);
    const maxTrips = Number(env.MAX_TRIPS ?? 100);
    const killsPerTrip = Number(env.KILLS_PER_TRIP ?? 13);
    const minArrows = Number(env.MIN_ARROWS ?? 100);
    const rawArrow = env.ARROW?.trim().toLowerCase() as BlueArrowName | undefined;
    const makeMsbIfMissing = env.MAKE_MSB !== '0';
    // PRAYER_99_BONES=1: keep doing trips past the Ranged target until the account owns the dragon bones that Prayer 99
    // needs (prayerBonesTarget). PRAYER_PENDING_XP is the Prayer XP still to come before the bones are buried; `quests`
    // reads it from the account's own quest journal.
    const prayerBones = env.PRAYER_99_BONES === '1';
    const prayerPendingXp = env.PRAYER_PENDING_XP === 'quests' ? 'quests' as const : Number(env.PRAYER_PENDING_XP ?? 0);
    // DRAGON_BONES_MIN=N: keep doing trips past the Ranged target until the account owns N dragon bones.
    const dragonBonesMin = Number(env.DRAGON_BONES_MIN ?? 0);
    const practiceCrowd = Number(env.CROWD ?? 0);
    // KEEP_BONES=N: bury the bones above N, and take no trip for them.
    const keepBones = Number(env.KEEP_BONES ?? 0);
    // AFTER_BONES=babies: a grown dragon takes 10.8 ticks for 1,000 Ranged XP and a baby 6.6 (research/combat-measure.md).
    const afterBones = env.AFTER_BONES || undefined;
    if (
        !Number.isSafeInteger(targetLevel) || targetLevel < 50 || targetLevel > 99
        || !Number.isSafeInteger(cap) || cap < 500
        || !Number.isSafeInteger(tripCap) || tripCap < 500 || tripCap > 10_000
        || !(home in TRIP_HOMES)
        || (returnBy !== 'walk' && returnBy !== 'teleport')
        || !Number.isSafeInteger(sharks) || sharks < 0 || sharks > 10
        || !Number.isSafeInteger(maxTrips) || maxTrips < 1
        || !Number.isSafeInteger(killsPerTrip) || killsPerTrip < 1 || killsPerTrip > 26
        || !Number.isSafeInteger(minArrows) || minArrows < 100
        || (rawArrow && !(BLACK_ARROWS as readonly string[]).includes(rawArrow))
        || (prayerPendingXp !== 'quests' && (!Number.isSafeInteger(prayerPendingXp) || prayerPendingXp < 0))
        || !Number.isSafeInteger(dragonBonesMin) || dragonBonesMin < 0
        || !Number.isSafeInteger(practiceCrowd) || practiceCrowd < 0
        || !Number.isSafeInteger(keepBones) || keepBones < 0
        || (afterBones !== undefined && (afterBones !== 'babies' || keepBones < 1))
    ) {
        throw Error('invalid ranged-dragons options (target 50..99, tripCap 500..10000, falador|varrock, walk|teleport)');
    }
    return {
        targetLevel,
        cap,
        tripCap,
        home,
        returnBy,
        sharks,
        maxTrips,
        killsPerTrip,
        minArrows,
        ...(rawArrow ? { arrow: rawArrow } : {}),
        makeMsbIfMissing,
        ...(explicitKillsPerTrip ? { explicitKillsPerTrip: true } : {}),
        ...(explicitSharks ? { explicitSharks: true } : {}),
        ...(keepAllHides ? { keepAllHides: true } : {}),
        ...(!buryExcessBones ? { buryExcessBones: false } : {}),
        ...(prayerBones ? { prayerBones: { pendingXp: prayerPendingXp } } : {}),
        ...(dragonBonesMin > 0 ? { dragonBonesMin } : {}),
        ...(practiceCrowd > 0 ? { practiceCrowd } : {}),
        ...(keepBones > 0 ? { keepBones } : {}),
        ...(afterBones === 'babies' ? { afterBones } : {}),
    };
}

async function equipItemFromPack(s: CombatSession, id: number, slot: number): Promise<void> {
    if (s.sdk.getEquipment().some(e => e.id === id && e.slot === slot)) return;
    const item = s.sdk.getInventory().find(i => i.id === id);
    if (!item) throw Error(`missing item ${id} to equip in slot ${slot}`);
    const res = await s.bot.equipItem(item);
    if (!res.success || !(await waitUntil(s, () => s.sdk.getEquipment().some(e => e.id === id && e.slot === slot), { timeoutTicks: 8 }))) {
        throw Error(`failed to equip ${id} into slot ${slot}: ${res.message ?? 'unobserved'}`);
    }
}

export async function eatSharkIfLow(s: CombatSession, minHp = 45): Promise<number> {
    let eaten = 0;
    // The target never passes the account's maximum Hitpoints: food eaten at full HP is wasted.
    const target = () => Math.min(minHp, s.sdk.getSkill('Hitpoints')?.baseLevel ?? minHp);
    if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) >= target()) return 0;
    const eatHold = holdSessionEater(s.sdk);
    try {
        while ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < target()) {
            const inv = s.sdk.getInventory();
            const food = BLUE_DRAGON_FOOD_TIERS
                .map(tier => inv.find(i => i.id === tier.id))
                .find((i): i is NonNullable<typeof i> => !!i);
            if (!food) break;
            const before = heldCount(s, food.id);
            await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
            if (!(await waitUntil(s, () => heldCount(s, food.id) < before, { timeoutTicks: 5 }))) break;
            eaten++;
        }
    } finally {
        eatHold.release();
    }
    return eaten;
}

const DUKE_NORTH_STAIRS = { x: 3204, z: 3229 } as const;

export async function reclaimAntiDragonShieldFromDuke(
    s: CombatSession,
    stop: () => boolean,
    deps?: { walk?: (to: { x: number; z: number; level: number }) => Promise<void> },
): Promise<void> {
    if (heldCount(s, ANTIDRAGON_SHIELD_ID) + wornCount(s, ANTIDRAGON_SHIELD_ID) > 0) return;
    const walk = deps?.walk ?? (async (to: { x: number; z: number; level: number }) => {
        const world = await getWorld();
        const acct = accountOf(s);
        const ac = new AbortController();
        const timer = setInterval(() => { if (stop()) ac.abort(); }, 200);
        try {
            const r = await goTo(s, world, to, acct, { legTimeoutTicks: 150, signal: ac.signal });
            if (!r.ok) throw Error(`Duke Horacio walk failed: ${r.detail ?? r.reason}`);
        } finally {
            clearInterval(timer);
        }
    });
    const pos = () => s.sdk.getState()?.player;
    const findDukeStairs = (dir: 'up' | 'down') => {
        const re = dir === 'up' ? /climb-up/i : /climb-down/i;
        const targetId = dir === 'up' ? 1738 : 1739;
        return (s.sdk.getState()?.nearbyLocs ?? []).find(l =>
            (l.id === targetId || /stair/i.test(l.name))
            && (
                Math.max(Math.abs(l.x - DUKE_STAIRS.x), Math.abs(l.z - DUKE_STAIRS.z)) <= 3
                || Math.max(Math.abs(l.x - DUKE_NORTH_STAIRS.x), Math.abs(l.z - DUKE_NORTH_STAIRS.z)) <= 3
            )
            && l.optionsWithIndex.some(o => re.test(o.text)),
        );
    };
    const climbFallback = async (dir: 'up' | 'down', targetLevel: number) => {
        const re = dir === 'up' ? /climb-up/i : /climb-down/i;
        if (!findDukeStairs(dir)) await walk({ x: 3206, z: 3210, level: pos()?.level ?? 0 });
        for (let i = 0; i < 6 && (pos()?.level ?? 0) !== targetLevel && !stop(); i++) {
            const stairs = findDukeStairs(dir);
            if (!stairs) throw Error(`Lumbridge castle stairs (${dir}) not found`);
            await s.bot.interactLoc(stairs, re);
            if (await waitUntil(s, () => (pos()?.level ?? 0) === targetLevel, { timeoutTicks: 10 })) break;
        }
        if ((pos()?.level ?? 0) !== targetLevel) throw Error(`Failed to climb ${dir} to Duke Horacio`);
    };
    if ((pos()?.level ?? 0) !== 1) {
        await walk(DUKE_ROOM).catch(() => undefined);
        if ((pos()?.level ?? 0) !== 1 && !stop()) await climbFallback('up', 1);
    }
    const openDukeDoor = async () => {
        const door = (s.sdk.getState()?.nearbyLocs ?? []).find(l => /door/i.test(l.name) && l.x === 3207 && l.z === 3222 && l.optionsWithIndex.some(o => /^open$/i.test(o.text)));
        if (door) {
            await s.bot.interactLoc(door, /^open$/i);
            await waitTicks(s, 2);
        }
    };
    await openDukeDoor();
    let duke = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => /^duke horacio$/i.test(n.name));
    if (!duke && !stop()) {
        await walk(DUKE_ROOM);
        await openDukeDoor();
        duke = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => /^duke horacio$/i.test(n.name));
    }
    if (!duke) throw Error('Duke Horacio not found');
    await s.bot.talkTo(duke);
    for (let t = 0; t < 40 && heldCount(s, ANTIDRAGON_SHIELD_ID) === 0 && !stop(); t++) {
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) {
            const match = dlg.options.find(o => /seek a shield|dragon/i.test(o.text));
            await s.direct({
                type: 'clickDialogOption',
                optionIndex: match?.index ?? dlg.options[0]?.index ?? 0,
                reason: 'SDK',
            });
        }
        await waitTicks(s, 1);
    }
    if (heldCount(s, ANTIDRAGON_SHIELD_ID) === 0) throw Error('Failed to reclaim Anti-dragon shield from Duke Horacio');
    // Dismiss the final ~objbox ("The Duke hands you a shield.") before walking down.
    for (let d = 0; d < 4 && s.sdk.getDialog()?.isOpen && !stop(); d++) {
        await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
        await waitTicks(s, 1);
    }
    if ((pos()?.level ?? 0) !== 0 && !stop()) {
        await walk(LUMBRIDGE_ENTRANCE).catch(() => undefined);
        if ((pos()?.level ?? 0) !== 0 && !stop()) await climbFallback('down', 0);
    }
}

async function ensureMagicShortbowOwned(s: CombatSession, stock: StockMap, stop: () => boolean): Promise<void> {
    if ((stock[MAGIC_SHORTBOW_ID] ?? 0) > 0) return;
    if ((stock[UNSTRUNG_MAGIC_SHORTBOW_ID] ?? 0) > 0 && (stock[BOW_STRING_ID] ?? 0) > 0) {
        if (heldCount(s, UNSTRUNG_MAGIC_SHORTBOW_ID) === 0) {
            const row = s.sdk.getState()?.bank.items.find(i => i.id === UNSTRUNG_MAGIC_SHORTBOW_ID);
            if (!row || !(await s.bot.withdrawItem(row, 1)).success) throw Error('failed to withdraw unstrung magic shortbow');
        }
        if (heldCount(s, BOW_STRING_ID) === 0) {
            const row = s.sdk.getState()?.bank.items.find(i => i.id === BOW_STRING_ID);
            if (!row || !(await s.bot.withdrawItem(row, 1)).success) throw Error('failed to withdraw bow string');
        }
        await s.bot.closeBank();
        const bow = s.sdk.getInventory().find(i => i.id === UNSTRUNG_MAGIC_SHORTBOW_ID);
        const str = s.sdk.getInventory().find(i => i.id === BOW_STRING_ID);
        if (!bow || !str) throw Error('missing unstrung magic shortbow or bow string after withdraw');
        await s.direct({ type: 'useItemOnItem', sourceSlot: bow.slot, targetSlot: str.slot, reason: 'SDK' });
        if (!(await waitUntil(s, () => heldCount(s, MAGIC_SHORTBOW_ID) > 0 || stop(), { timeoutTicks: 10 })) || heldCount(s, MAGIC_SHORTBOW_ID) === 0) {
            throw Error('stringing magic shortbow failed');
        }
        return;
    }
    throw Error('ranged-dragons prerequisite: missing magic_shortbow (861) or unstrung_magic_shortbow + bow_string');
}

function snapshotCarried(s: CombatSession): Map<number, number> {
    const out = new Map<number, number>();
    for (const row of [...s.sdk.getInventory(), ...s.sdk.getEquipment()]) {
        if (row.count > 0) out.set(row.id, (out.get(row.id) ?? 0) + row.count);
    }
    return out;
}

export function findRecoverableDragonLoot<T extends { id: number; x: number; z: number; count: number; reachable?: boolean }>(
    groundItems: readonly T[],
    safe: { x: number; z: number },
    wantedIds: readonly number[],
    maxDist = 12,
): T[] {
    const want = new Set(wantedIds);
    return groundItems
        .filter(i => want.has(i.id) && i.reachable !== false && Math.max(Math.abs(i.x - safe.x), Math.abs(i.z - safe.z)) <= maxDist)
        .sort((a, b) => Math.max(Math.abs(a.x - safe.x), Math.abs(a.z - safe.z)) - Math.max(Math.abs(b.x - safe.x), Math.abs(b.z - safe.z)));
}

// When runRangedCamp aborts its loot walk (e.g. a 1 HP regen or chip hit trips runVisibleGroundLoot's HP-change
// guard), its dropped bones/hide stay on the tile and enter the next kill's ground0 snapshot. If that fight
// exceeds the 200t drop despawn, the fresh drop matches ground0 and trips "camp guaranteed loot missing".
// Shielded pickup clears the tile and restores the safespot + MSB before the next kill snapshots ground0.
export async function recoverDroppedDragonLoot(
    s: CombatSession,
    safe: { x: number; z: number },
    arrowId: number,
    wantedIds: readonly number[],
    stop: () => boolean,
): Promise<boolean> {
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    // Return under the shield after a hit. Crossing to a second pile can spend the last food.
    const startHp = hp();
    const danger = () => stop() || hp() < startHp || !!s.sdk.getState()?.player?.isDead;
    if (hp() < CAMP_WALK_MIN_HP || s.sdk.getInventory().length >= 28) return false;
    // A pile the own-kill guard refuses is not walked to: the walk itself is the risk.
    const targets = findRecoverableDragonLoot(s.sdk.getGroundItems().filter(i => canSessionLootGroundItem(s, i)), safe, wantedIds);
    if (targets.length === 0) return false;
    const shieldWorn = () => s.sdk.getEquipment().some(i => i.slot === 5 && i.id === ANTIDRAGON_SHIELD_ID);
    if (!shieldWorn() && heldCount(s, ANTIDRAGON_SHIELD_ID) <= 0) return false;
    const meleeProtect = startDragonLootProtect(s);
    let recovered = false;
    try {
        if (!shieldWorn() && heldCount(s, ANTIDRAGON_SHIELD_ID) > 0) {
            const swap = await equipBatchFastOrBot(s, [ANTIDRAGON_SHIELD_ID], { timeoutTicks: 4, stop: danger }).catch(() => ({ ok: false }));
            if (!swap.ok || !shieldWorn()) return false;
        }
        if (!shieldWorn()) return false;
        await waitDragonLootProtect(s, meleeProtect, danger);
        const maxRecover = Math.max(wantedIds.length, 28 - s.sdk.getInventory().length);
        for (const target of targets.slice(0, maxRecover)) {
            if (danger() || s.sdk.getInventory().length >= 28) break;
            const beforeCount = heldCount(s, target.id);
            const res = await s.sdk.sendPickup(target.x, target.z, target.id);
            if (!res.success) break;
            await waitUntil(
                s,
                () => danger() || heldCount(s, target.id) > beforeCount,
                { timeoutTicks: 18 },
            );
            if (heldCount(s, target.id) > beforeCount) recovered = true;
        }
    } finally {
        try {
            const onSafe = () => {
                const p = s.sdk.getState()?.player;
                return !!p && p.worldX === safe.x && p.worldZ === safe.z;
            };
            const returnStop = () => stop() || !!s.sdk.getState()?.player?.isDead;
            for (let i = 0; i < 10 && !onSafe() && !returnStop(); i++) {
                await s.sdk.sendWalk(safe.x, safe.z);
                await waitUntil(s, () => onSafe() || returnStop(), { timeoutTicks: 3 });
            }
            if (onSafe() && !returnStop() && !s.sdk.getEquipment().some(i => i.slot === 3 && i.id === MAGIC_SHORTBOW_ID) && heldCount(s, MAGIC_SHORTBOW_ID) > 0) {
                const reEquip = [MAGIC_SHORTBOW_ID, ...(heldCount(s, arrowId) > 0 ? [arrowId] : [])];
                const eq = await equipBatchFastOrBot(s, reEquip, { timeoutTicks: 4, stop: returnStop, stackIds: new Set([arrowId]) }).catch(() => ({ ok: false }));
                if (!eq.ok && heldCount(s, MAGIC_SHORTBOW_ID) > 0) {
                    await equipItemFromPack(s, MAGIC_SHORTBOW_ID, 3).catch(() => undefined);
                }
            }
        } finally {
            meleeProtect?.release();
        }
    }
    return recovered;
}

// The server drops 4 of 5 arrows on the target's tile (player_ranged.rs2 ranged_dropammo_npc, ^dropammo_chance 5),
// and a blue dragon wanders 4 tiles: most piles lie off the death tile. Piles worth a walk, nearest the safespot first.
export function selectCampArrowPiles<T extends { id: number; x: number; z: number; count: number; reachable?: boolean }>(
    groundItems: readonly T[],
    safe: { x: number; z: number },
    arrowId: number,
    maxDist = 8,
    minTotal = 5,
): T[] {
    const piles = findRecoverableDragonLoot(groundItems, safe, [arrowId], maxDist);
    return sumCounts(piles) >= minTotal ? piles : [];
}

export const CAMP_ARROW_WALK_MIN = 30;

// A dedicated pickup walk can leave the camp even during a respawn. Budget 40
// per remaining kill (about 25 typical) above the 100 required for entry.
// Recheck after each kill so lower XP or extra misses can restore pickups.
export function needsCampArrowWalk(held: number, xpShort: number | undefined): boolean {
    if (xpShort === undefined || !Number.isFinite(xpShort)) return true;
    const kills = Math.ceil(Math.max(0, xpShort) / (BLUE_DRAGON.hp * 4 * XP_RATE));
    return held < 100 + 40 * kills;
}

// Keep the configured arrow floor (default 100) for full trips and bone goals, while allowing the final 1-2 kills
// before targetXp to finish with the remaining quiver instead of aborting at 98 Ranged with 66-93 arrows left.
export function campMinArrows(minArrows: number, xpShort: number | undefined): number {
    if (xpShort === undefined || !Number.isFinite(xpShort)) return minArrows;
    const kills = Math.ceil(Math.max(0, xpShort) / (BLUE_DRAGON.hp * 4 * XP_RATE));
    if (kills <= 0) return minArrows;
    return Math.min(minArrows, Math.max(15, kills * 30));
}

/**
 * Arrows that must be left to start the next kill at the camp. A kill takes 11 to 24 (live 516 for 38, 567 for 50, 141 for
 * 6). The trip itself still starts with minArrows: leaving the camp with 99 arrows costs the walk back for the same bones.
 */
export const CAMP_KILL_ARROWS = 30;

/** The arrows that runRangedCamp can shoot: the active kind and the kinds after it. A higher kind left in the pack (a single
 *  mithril arrow) is not worn, so counting it let the loop pass a quiver that the camp's entry check then refused. */
export function campShootableArrows(chain: readonly number[], active: number, countOf: (id: number) => number): number {
    const at = chain.indexOf(active);
    return countOf(active) + (at < 0 ? 0 : chain.slice(at + 1).reduce((n, id) => n + countOf(id), 0));
}

// Picks up own arrow piles, and stops at once when ready() turns true (a dragon to shoot).
/** True for the error runRangedCamp throws when its entry check fails (see RANGED_CAMP_STAGING_ERROR). */
export function isCampStagingError(e: unknown): boolean {
    return String(e instanceof Error ? e.message : e).startsWith(RANGED_CAMP_STAGING_ERROR);
}

async function returnToCampSafe(s: CombatSession, safe: { x: number; z: number }, stop: () => boolean): Promise<boolean> {
    const onSafe = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.worldX === safe.x && p.worldZ === safe.z;
    };
    const halt = () => stop() || !!s.sdk.getState()?.player?.isDead;
    if (onSafe()) return true;
    const shieldWorn = () => s.sdk.getEquipment().some(i => i.slot === 5 && i.id === ANTIDRAGON_SHIELD_ID);
    const meleeProtect = startDragonLootProtect(s);
    try {
        if (!shieldWorn() && heldCount(s, ANTIDRAGON_SHIELD_ID) > 0 && !halt()) {
            await equipBatchFastOrBot(s, [ANTIDRAGON_SHIELD_ID], { timeoutTicks: 3, stop: halt }).catch(() => undefined);
        }
        for (let i = 0; i < 10 && !onSafe() && !halt(); i++) {
            await s.sdk.sendWalk(safe.x, safe.z);
            await waitUntil(s, () => onSafe() || halt(), { timeoutTicks: 3 });
        }
    } finally {
        meleeProtect?.release();
    }
    return onSafe();
}

export async function collectCampArrows(
    s: CombatSession,
    safe: { x: number; z: number },
    arrowId: number,
    stop: () => boolean,
    ready: () => boolean,
): Promise<number> {
    // A pile the loot guard refuses at send time stays refused for this pass: skip it and take the next pile.
    const refused = new Set<string>();
    const piles = () => selectCampArrowPiles(s.sdk.getGroundItems().filter(i => !refused.has(`${i.x},${i.z}`) && canSessionLootGroundItem(s, i)), safe, arrowId);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const freeSlot = () => s.sdk.getInventory().length < 28 || s.sdk.getInventory().some(i => i.id === arrowId);
    if (hp() < CAMP_WALK_MIN_HP || !freeSlot() || piles().length === 0 || ready()) {
        console.log('RANGED_DRAGONS_ARROW_PICK skip ' + JSON.stringify({ hp: hp(), free: freeSlot(), piles: piles().length, ready: ready() }));
        return 0;
    }
    const total = () => heldCount(s, arrowId) + (s.sdk.getEquipment().find(i => i.slot === 13 && i.id === arrowId)?.count ?? 0);
    const before = total();
    console.log('RANGED_DRAGONS_ARROW_PICK start ' + JSON.stringify({ piles: piles().length, before }));
    const startHp = hp();
    const danger = () => stop() || hp() < startHp || !!s.sdk.getState()?.player?.isDead;
    const shieldWorn = () => s.sdk.getEquipment().some(i => i.slot === 5 && i.id === ANTIDRAGON_SHIELD_ID);
    if (!shieldWorn() && heldCount(s, ANTIDRAGON_SHIELD_ID) <= 0) { console.log("RANGED_DRAGONS_ARROW_PICK no-shield"); return 0; }
    const meleeProtect = startDragonLootProtect(s);
    try {
        if (!shieldWorn() && heldCount(s, ANTIDRAGON_SHIELD_ID) > 0) {
            const swap = await equipBatchFastOrBot(s, [ANTIDRAGON_SHIELD_ID], { timeoutTicks: 4, stop: danger }).catch(() => ({ ok: false }));
            if (!swap.ok) { console.log("RANGED_DRAGONS_ARROW_PICK swap-failed"); return 0; }
        }
        if (!shieldWorn()) { console.log("RANGED_DRAGONS_ARROW_PICK no-shield"); return 0; }
        await waitDragonLootProtect(s, meleeProtect, () => danger() || ready());
        for (let n = 0; n < 12 && !danger() && !ready() && freeSlot(); n++) {
            const pile = piles()[0];
            if (!pile) break;
            const held0 = heldCount(s, arrowId);
            if (!(await s.sdk.sendPickup(pile.x, pile.z, pile.id)).success) {
                console.log("RANGED_DRAGONS_ARROW_PICK pickup-refused " + JSON.stringify(pile));
                refused.add(`${pile.x},${pile.z}`);
                continue;
            }
            await waitUntil(s, () => danger() || ready() || heldCount(s, arrowId) > held0 || !s.sdk.getGroundItems().some(i => i.id === arrowId && i.x === pile.x && i.z === pile.z), { timeoutTicks: 12 });
            if (heldCount(s, arrowId) <= held0 && !ready()) { console.log("RANGED_DRAGONS_ARROW_PICK no-gain " + JSON.stringify({ pile, danger: danger(), inv: s.sdk.getInventory().length })); break; }
        }
    } finally {
        try {
            const onSafe = () => {
                const p = s.sdk.getState()?.player;
                return !!p && p.worldX === safe.x && p.worldZ === safe.z;
            };
            const returnStop = () => stop() || !!s.sdk.getState()?.player?.isDead;
            for (let i = 0; i < 10 && !onSafe() && !returnStop(); i++) {
                await s.sdk.sendWalk(safe.x, safe.z);
                await waitUntil(s, () => onSafe() || returnStop(), { timeoutTicks: 3 });
            }
            if (onSafe() && !returnStop() && !s.sdk.getEquipment().some(i => i.slot === 3 && i.id === MAGIC_SHORTBOW_ID) && heldCount(s, MAGIC_SHORTBOW_ID) > 0) {
                const reEquip = [MAGIC_SHORTBOW_ID, ...(s.sdk.getInventory().some(i => i.id === arrowId) ? [arrowId] : [])];
                const eq = await equipBatchFastOrBot(s, reEquip, { timeoutTicks: 4, stop: returnStop, stackIds: new Set([arrowId]) }).catch(() => ({ ok: false }));
                if (!eq.ok && heldCount(s, MAGIC_SHORTBOW_ID) > 0) await equipItemFromPack(s, MAGIC_SHORTBOW_ID, 3).catch(() => undefined);
            }
        } finally {
            meleeProtect?.release();
        }
    }
    const got = total() - before;
    console.log('RANGED_DRAGONS_ARROW_PICK done ' + JSON.stringify({ got }));
    return got;
}

export async function ensureRangedRapidStyle(s: CombatSession, stop: () => boolean = () => false): Promise<boolean> {
    const isRapid = () => s.sdk.getState()?.combatStyle?.currentStyle === 1;
    if (isRapid()) return true;
    const sdkAny = s.sdk as { sendSetCombatStyle?: (style: number) => Promise<unknown> };
    const send = typeof sdkAny.sendSetCombatStyle === 'function'
        ? () => sdkAny.sendSetCombatStyle!(1)
        : async () => { await s.direct?.({ type: 'setCombatStyle', style: 1, reason: 'SDK rapid ranged' }); };
    return await setCombatStyleSeen(s, send, () => isRapid() || stop(), 6).then(() => isRapid(), () => isRapid());
}

// The camp shares Taverley Dungeon with other players (runRangedCamp shareCamp): it shoots full-HP dragons nobody
// fights, and a kill that took another player's hits is not credited. Another player in view only blocks loot recovery.
export function campOccupied(players: readonly { name: string }[] | undefined, self: string | undefined): boolean {
    if (!players) return false;
    const me = self?.toLowerCase();
    return players.some(p => p.name.toLowerCase() !== me);
}

// A camp result that another player ended before any kill was seen (their hits on the target): not a miss.
export function campYieldedToPlayer(res: { foreign: boolean; injured: boolean; witness: boolean; failure: string }): boolean {
    return !res.injured && !res.witness && (res.foreign || res.failure.includes('isolated camp required'));
}

/** The misses in a row after an attempt. A trip of 30 dragons beside other players has more than five misses, and a paid attempt between
 *  them shows that the camp works. An attempt that left the dragon to another player does not count. */
export const campMissesInRow = (misses: number, o: { paid: boolean; yielded: boolean }): number => (o.paid ? 0 : o.yielded ? misses : misses + 1);
export function campAttemptPaidXp(res: { injured: boolean; rangedXp: number }): boolean {
    return !res.injured && res.rangedXp > 0;
}

// A trip that banked alive and gained Ranged XP ends only its own trip: the next trip starts at once.
export function tripFailureContinues(trip: { banked: boolean; escaped: boolean }, xpGain: number): boolean {
    return trip.banked && !trip.escaped && xpGain > 0;
}

/** The logged-out ticks before the first census of the camp (site-census.ts waitSiteClear). */
export const CAMP_REST_TICKS = 75;
/** The ticks between two looks at the crowd in a wait. */
const CAMP_CROWD_LOOK_TICKS = 3;
/** The rests of one row. After them the camp plays beside the crowd. */
export const CAMP_RESTS = 8;
/** The other players at the camp when they leave no room for this account, else none. */
export function campCrowd(st: Parameters<typeof playersInView>[0], self: string, practice = 0): string[] {
    const box: SiteBox = RESOURCE_SITES['blue-dragons'];
    const others = practice ? Array.from({ length: practice }, (_, i) => `practice ${i + 1}`) : playersIn(playersInView(st), box, new Set([self.toLowerCase()]));
    return others.length > (box.room ?? 0) ? others : [];
}
/** The accounts of this process that rested and did not log in again yet. */
const rested = new Set<string>();
/**
 * Whether a run may rest. A run that comes back from a rest to a crowd waited for the full time of the gate
 * (site-census.ts SITE_GATE_MAX_MS): the crowd stays, so another rest costs a relog and saves nothing.
 */
export const campRestPays = (fromRest: boolean, others: readonly string[]): boolean => !(fromRest && others.length > 0);
/** The RESULT text of a rest: the runner logs out, waits for the census of the camp, and starts the step again. */
export const campRestText = (players: readonly string[]): string =>
    `blue dragons ${CONTESTED_WORD} by ${players.length} players ${waitOfflineText(CAMP_REST_TICKS)} ${siteToken('blue-dragons')}`;

// The blue dragons near the safespot and why each one is or is not a target: the line a respawn wait prints.
export function campDragonRoster(
    npcs: readonly NearbyNpc[],
    safe: { x: number; z: number },
    shootable: (n: NearbyNpc) => boolean,
    claims?: ReadonlySet<number>,
): string[] {
    return npcs
        .filter(n => n.id === BLUE_DRAGON.npc && Math.max(Math.abs(n.x - safe.x), Math.abs(n.z - safe.z)) <= 12)
        .map(n => `${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z} hp=${n.hp ?? '?'}/${n.maxHp ?? '?'}${n.inCombat ? ` fight=${n.targetIndex}` : ''}${shootable(n) ? ' shot' : ''}${claims?.has(n.index) ? ' ours' : ''}`);
}

export async function campBlueDragonKills(
    s: CombatSession,
    o: {
        kills: number;
        perKillCap: number;
        stop: () => boolean;
        hardStop?: () => boolean;
        targetXp?: number;
        hidesNeeded?: number;
        safe?: { x: number; z: number };
        buryExcessBones?: boolean;
        bankedBones?: number;
        /** Food pieces in the bank after this trip took its own: with none, a trip back for food gains nothing. */
        bankFood?: number;
        keepBankedBones?: number;
        /** Of the kept bones, those that also stay when the pack has no room for the next kill. */
        leastBones?: number;
        prelootTbwtSpear?: boolean;
        prelootWatchtowerGuam?: boolean;
        prelootEadgarRanarr?: boolean;
        /** The herbs of the bank at the start of the trip, for HERB_RESERVE. */
        bankedHerbs?: Readonly<Record<number, number>>;
        /** Ordered arrow IDs carried on this trip (strongest first, e.g. mithril -> steel -> iron). */
        arrowChain?: readonly number[];
        /** Asked in a wait for a free dragon, with the ticks waited in this session: true ends the fight here, and the
         *  account rests logged out on the safespot. */
        crowdRest?: (waited: number) => boolean;
    },
): Promise<{
    ok: boolean;
    failure: string;
    kills: number;
    ammo: number;
    ammoUsed: number;
    ammoUsedById?: Record<number, number>;
    arrowsRecovered: number;
    bonesBuried: number;
    foods: number;
    drops: Record<number, number>;
    xpGain: number;
    /** The fight ended for a logged-out rest (crowdRest): the account stands on the safespot with its kit. */
    rests?: true;
}> {
    const campProfile = o.safe ? { ...BLUE_DRAGON, safe: o.safe } : BLUE_DRAGON;
    const startXp = s.sdk.getSkillXp('Ranged') ?? 0;
    const startHeldBones = heldCount(s, DRAGON_BONES_ID);
    const quiver0 = () => s.sdk.getEquipment().find(e => e.slot === 13);
    const initialArrowId = quiver0()?.id ?? 884;
    const allArrowIds = o.arrowChain?.length
        ? [...new Set([...o.arrowChain, ...(o.arrowChain.includes(initialArrowId) ? [] : [initialArrowId])])]
        : [initialArrowId];
    const allArrowIdSet = new Set(allArrowIds);
    const arrowCountOf = (id: number) =>
        (s.sdk.getEquipment().find(e => e.slot === 13 && e.id === id)?.count ?? 0) + heldCount(s, id);
    const ammo0ById = new Map<number, number>(allArrowIds.map(id => [id, arrowCountOf(id)]));
    const selectActiveArrowId = (): number => {
        const worn = quiver0();
        if (allArrowIds.length === 1) return allArrowIds[0]!;
        // Prefer the highest-tier carried arrow with >= 2 arrows (avoiding 1-arrow thrash when already wearing a lower tier).
        for (const id of allArrowIds) {
            const isWorn = worn?.id === id;
            const total = arrowCountOf(id);
            if (isWorn && total >= 2) return id;
            if (!isWorn && heldCount(s, id) >= 8) return id;
        }
        return allArrowIds.find(id => arrowCountOf(id) >= 2) ?? allArrowIds.find(id => arrowCountOf(id) > 0) ?? initialArrowId;
    };
    let arrowId = selectActiveArrowId();
    const initialRetaliate = s.sdk.getState()?.autoRetaliateEnabled;
    const equipBowAndArrows = async () => {
        const p = s.sdk.getState()?.player;
        if (!p || p.worldX !== campProfile.safe.x || p.worldZ !== campProfile.safe.z || o.stop()) return;
        arrowId = selectActiveArrowId();
        const want: number[] = [];
        if (!s.sdk.getEquipment().some(e => e.id === MAGIC_SHORTBOW_ID && e.slot === 3) && heldCount(s, MAGIC_SHORTBOW_ID) > 0) {
            want.push(MAGIC_SHORTBOW_ID);
        }
        if (heldCount(s, arrowId) > 0) want.push(arrowId);
        if (want.length === 0) return;
        const fast = await equipBatchFastOrBot(s, want, { timeoutTicks: 4, stop: o.stop, stackIds: new Set([arrowId]) });
        if (!fast.ok) {
            if (want.includes(MAGIC_SHORTBOW_ID)) await equipItemFromPack(s, MAGIC_SHORTBOW_ID, 3);
            const invArrows = s.sdk.getInventory().find(i => i.id === arrowId);
            if (invArrows) {
                await s.bot.equipItem(invArrows).catch(() => undefined);
                await waitUntil(s, () => heldCount(s, arrowId) === 0 || o.stop(), { timeoutTicks: 6 });
            }
        }
        if (want.includes(MAGIC_SHORTBOW_ID)) await ensureRangedRapidStyle(s, o.stop);
    };
    let foods = await eatSharkIfLow(s, 45);
    const pos0 = s.sdk.getState()?.player;
    if (pos0 && (pos0.worldX !== campProfile.safe.x || pos0.worldZ !== campProfile.safe.z)) {
        await s.sdk.sendWalk(campProfile.safe.x, campProfile.safe.z);
        await waitUntil(
            s,
            () => (s.sdk.getState()?.player?.worldX === campProfile.safe.x && s.sdk.getState()?.player?.worldZ === campProfile.safe.z) || o.stop(),
            { timeoutTicks: 10 },
        );
    }
    await equipBowAndArrows();
    await ensureRangedRapidStyle(s, o.stop);
    const own = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const baseShootable = campShootable(campProfile, s.sdk.getEquipment().find(i => i.slot === 3)?.id, 0x100);
    // Reserve 1 tile below bow max range (6 instead of 7), check cave locs + stalactites + other NPCs,
    // and ensure a 1-tile dragon step toward the safespot cannot pull the player behind a cave rock.
    const shootableTile = (tx: number, tz: number, n: Parameters<typeof baseShootable>[0], npcs: Parameters<typeof campNpcBlocksLos>[3]) => {
        const probe = { ...n, x: tx, z: tz, tileX: tx, tileZ: tz };
        if (!baseShootable(probe)) return false;
        const dist = Math.max(
            Math.max(tx - campProfile.safe.x, campProfile.safe.x - (tx + 3), 0),
            Math.max(tz - campProfile.safe.z, campProfile.safe.z - (tz + 3), 0),
        );
        if (dist > 6) return false;
        return !campNpcBlocksLos(
            campProfile.safe,
            probe,
            4,
            npcs,
            id => (id === BLUE_DRAGON.npc ? 4 : id === 52 ? 2 : 1),
        );
    };
    const shootable = (n: Parameters<typeof baseShootable>[0]) => {
        const swX = n.tileX ?? n.x;
        const swZ = n.tileZ ?? n.z;
        const npcs = [...(s.sdk.getState()?.nearbyNpcs ?? []), ...TAVERLEY_PROJ_BLOCKER_TILES];
        if (!shootableTile(swX, swZ, n, npcs)) return false;
        // Check the dragon's actual 1-tile naive chase step toward the safespot instead of rejecting all 3
        // cardinal/diagonal neighbors (which falsely blocked 2898,9803 and 2896,9799 for 18-37t waits).
        const step = nextDragonChaseStep(swX, swZ, campProfile.safe);
        if ((step.x !== swX || step.z !== swZ) && !shootableTile(step.x, step.z, n, npcs)) return false;
        return true;
    };
    const occupied = () => {
        const st = s.sdk.getState();
        return campOccupied(st?.nearbyPlayers, st?.player?.name);
    };
    const buryEnabled = Boolean(o.buryExcessBones);
    const keepBankedBones = o.keepBankedBones ?? 1;
    const bankedBones = o.bankedBones ?? 0;
    const hardStop = o.hardStop ?? o.stop;
    const excessBones = (keep = keepBankedBones) => buryEnabled
        ? excessDragonBonesCount(
            heldCount(s, DRAGON_BONES_ID),
            bankedBones,
            keep,
            s.sdk.getSkill('Prayer')?.baseLevel ?? 1,
        )
        : 0;
    const buryOneDragonBone = async (halt: () => boolean): Promise<boolean> => {
        const bone = s.sdk.getInventory().find(i => i.id === DRAGON_BONES_ID);
        if (!bone) return false;
        const op = bone.optionsWithIndex?.find(opItem => /^bury$/i.test(opItem.text))?.opIndex ?? 1;
        const before = heldCount(s, DRAGON_BONES_ID);
        const sent = await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: op, reason: 'SDK bury dragon bones' }) as { success?: boolean } | undefined;
        if (sent?.success === false) return false;
        await waitUntil(s, () => halt() || heldCount(s, DRAGON_BONES_ID) < before, { timeoutTicks: 5 });
        return heldCount(s, DRAGON_BONES_ID) < before;
    };
    const campFish = () => BLUE_DRAGON_FOOD_TIERS.reduce((n, t) => n + heldCount(s, t.id), 0);
    // The trip checks each owned item against `drops`, so a fish left at the camp counts there as a loss.
    const fishLeft: Record<number, number> = {};
    const dropOneFish = async (halt: () => boolean): Promise<boolean> => {
        const fish = s.sdk.getInventory().find(i => BLUE_DRAGON_FOOD_TIERS.some(t => t.id === i.id)), before = campFish();
        if (!fish) return false;
        const sent = await s.direct({ type: 'dropItem', slot: fish.slot, reason: 'SDK drop a fish for a dragon bone' }) as { success?: boolean } | undefined;
        if (sent?.success === false) return false;
        await waitUntil(s, () => halt() || campFish() < before, { timeoutTicks: 5 });
        if (campFish() >= before) return false;
        fishLeft[fish.id] = (fishLeft[fish.id] ?? 0) - 1;
        return true;
    };
    // The dragons this trip damaged: a camp attempt that ends before the kill leaves its dragon alive and hurt, and
    // only this account may finish it (selectCampTarget claims).
    const claims = new Set<number>();
    let kills = 0;
    let misses = 0;
    let lootRecoveries = 0;
    let arrowsRecovered = 0;
    let bonesBuried = 0;
    let failure = '';
    let rests = false;
    let waited = 0;
    const drops: Record<number, number> = {};

    try {
        while (kills < o.kills && !o.stop()) {
            if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < CAMP_WALK_MIN_HP) foods += await eatSharkIfLow(s, CAMP_EAT_TO_HP);
            if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < 30) break;
            const campFood = { hp: s.sdk.getSkill('Hitpoints')?.level ?? 0, food: campFish(), kills, bankFood: o.bankFood ?? 0 };
            if (campLeavesForFood(campFood)) {
                console.log('RANGED_DRAGONS_FOOD_TRIP ' + JSON.stringify(campFood));
                break;
            }
            await equipBowAndArrows();
            const xpShort = o.targetXp === undefined ? undefined : o.targetXp - (s.sdk.getSkillXp('Ranged') ?? 0);
            const minAmmo = campMinArrows(CAMP_KILL_ARROWS, xpShort);
            if (campShootableArrows(allArrowIds, arrowId, arrowCountOf) < minAmmo) break;
            const activeIdx = allArrowIds.indexOf(arrowId);
            const fallbackAmmoIds = activeIdx >= 0
                ? allArrowIds.slice(activeIdx + 1).filter(id => heldCount(s, id) > 0)
                : [];
            const hidingDone = o.hidesNeeded !== undefined && (drops[BLUE_DRAGONHIDE_ID] ?? 0) >= o.hidesNeeded;
            const maxInvBeforeKill = hidingDone ? 27 : 26;
            while (buryEnabled && !o.stop()) {
                const step = campRoomStep({
                    pack: s.sdk.getInventory().length, full: maxInvBeforeKill, fish: campFish(), bones: heldCount(s, DRAGON_BONES_ID),
                    banked: bankedBones, keep: keepBankedBones, excess: excessBones(o.leastBones), spare: excessBones(),
                });
                if (!step || !await (step === 'fish' ? dropOneFish : buryOneDragonBone)(o.stop)) break;
                if (step === 'bury') bonesBuried++;
            }
            if (s.sdk.getInventory().length > maxInvBeforeKill) break;

            const ready = () => !!selectCampTarget(s.sdk.getState()?.nearbyNpcs ?? [], campProfile, own, shootable, claims);
            // The respawn wait is idle: spend it on our arrow piles, and end it the moment a dragon is ready. When
            // shooting upgraded arrows ahead of a fallback stack, always recover upgraded piles (threshold 15) to extend
            // their higher-DPS shot count (~3.8-4.5x shots per arrow).
            const upgradedActive = fallbackAmmoIds.length > 0;
            const needWalk = upgradedActive || needsCampArrowWalk(quiver0()?.count ?? 0, xpShort);
            const idle = needWalk && !ready();
            const ownGround = () => s.sdk.getGroundItems().filter(i => canSessionLootGroundItem(s, i));
            const bigPileMin = upgradedActive ? 15 : CAMP_ARROW_WALK_MIN;
            const bigPile = needWalk && !idle && selectCampArrowPiles(ownGround(), campProfile.safe, arrowId, 8, bigPileMin).length > 0;
            if ((idle || bigPile) && !o.stop()) {
                const got = await collectCampArrows(s, campProfile.safe, arrowId, o.stop, idle ? ready : () => false);
                if (got > 0) {
                    arrowsRecovered += got;
                    await equipBowAndArrows();
                }
            }
            const onSafe = () => {
                const p = s.sdk.getState()?.player;
                return !!p && p.worldX === campProfile.safe.x && p.worldZ === campProfile.safe.z;
            };
            if (!onSafe() && !o.stop()) {
                const back = await returnToCampSafe(s, campProfile.safe, o.stop);
                if (!back) break;
                if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < CAMP_WALK_MIN_HP) foods += await eatSharkIfLow(s, CAMP_EAT_TO_HP);
                if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < 30) break;
                await equipBowAndArrows();
            }
            if (!ready() && !o.stop()) {
                const waitFrom = s.tick();
                const hpAtWait = s.sdk.getSkill('Hitpoints')?.level ?? 0;
                console.log('RANGED_DRAGONS_WAIT ' + JSON.stringify({ tick: waitFrom, kills, dragons: campDragonRoster(s.sdk.getState()?.nearbyNpcs ?? [], campProfile.safe, shootable, claims) }));
                while (!o.stop() && !ready() && s.tick() - waitFrom < 200) {
                    if (!onSafe() || (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hpAtWait) break;
                    if (o.crowdRest?.(waited + s.tick() - waitFrom)) {
                        rests = true;
                        break;
                    }
                    if (excessBones() > 0) {
                        // Do not abort a sent bury on ready(): bury_bone.rs2 p_delay(0) deletes the bone next tick.
                        if (await buryOneDragonBone(hardStop)) bonesBuried++;
                        else await waitTicks(s, 1);
                        continue;
                    }
                    await waitUntil(
                        s,
                        () => o.stop() || ready() || !onSafe() || (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hpAtWait,
                        { timeoutTicks: Math.max(1, Math.min(o.crowdRest ? CAMP_CROWD_LOOK_TICKS : 200, 200 - (s.tick() - waitFrom))) },
                    );
                }
                waited += s.tick() - waitFrom;
                console.log('RANGED_DRAGONS_WAITED ' + JSON.stringify({ ticks: s.tick() - waitFrom, ready: ready(), dragons: campDragonRoster(s.sdk.getState()?.nearbyNpcs ?? [], campProfile.safe, shootable, claims) }));
                if (rests) break;
                if (!o.stop() && (!onSafe() || (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hpAtWait)) {
                    const back = await returnToCampSafe(s, campProfile.safe, o.stop);
                    if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) < CAMP_WALK_MIN_HP) foods += await eatSharkIfLow(s, CAMP_EAT_TO_HP);
                    if (!back || (s.sdk.getSkill('Hitpoints')?.level ?? 0) < 30 || (!ready() && (s.sdk.getSkill('Hitpoints')?.level ?? 0) < hpAtWait)) {
                        if (!back) failure = 'strayed off safespot during wait';
                        break;
                    }
                    await equipBowAndArrows();
                    continue;
                }
            }
            if (!ready()) {
                if (!o.stop()) failure = 'no dragon in bow range for 200 ticks';
                break;
            }

            const before = snapshotCarried(s);
            const skipLootIds = hidingDone ? [BLUE_DRAGONHIDE_ID] : undefined;
            const freeSlots = 28 - s.sdk.getInventory().length;
            const hidesRemaining = hidingDone ? 0 : 1;
            const wantBonusSpear = Boolean(o.prelootTbwtSpear) && shouldPrelootDragonTbwtSpear({
                tbwtComplete: false,
                ownedSpears: drops[MITHRIL_SPEAR_ID] ?? 0,
                freeSlots,
                hidesRemaining,
            });
            const wantBonusGuam = Boolean(o.prelootWatchtowerGuam) && shouldPrelootDragonWatchtowerGuam({
                watchtowerComplete: false,
                ownedGuams: (drops[UNIDENTIFIED_GUAM_ID] ?? 0) + (drops[GUAM_LEAF_ID] ?? 0),
                freeSlots,
                hidesRemaining,
            });
            const wantBonusRanarr = Boolean(o.prelootEadgarRanarr) && shouldPrelootDragonEadgarRanarr({
                eadgarComplete: false,
                ownedRanarrs: drops[UNIDENTIFIED_RANARR_ID] ?? 0,
                freeSlots,
                hidesRemaining,
            });
            const bonusLootIds = [
                ...(wantBonusSpear ? [MITHRIL_SPEAR_ID] : []),
                ...(wantBonusGuam ? [UNIDENTIFIED_GUAM_ID] : []),
                ...(wantBonusRanarr ? [UNIDENTIFIED_RANARR_ID] : []),
                // The herbs of later quests need only the slot rule of the guam. The herbs for Herblore XP leave one slot more.
                ...(o.bankedHerbs && freeSlots >= (hidesRemaining > 0 ? 3 : 2) ? reservedHerbLoot(id => (o.bankedHerbs![id] ?? 0) + (drops[id] ?? 0)) : []),
                ...dragonHerbLoot({ herblore: s.sdk.getSkill('Herblore')?.baseLevel ?? 99, freeSlots, hidesRemaining }),
            ];
            const campOpts = {
                cap: o.perKillCap,
                stop: o.stop,
                lootOnly: true,
                recoverAmmo: true,
                minAmmo,
                ...(fallbackAmmoIds.length > 0 ? { fallbackAmmoIds } : {}),
                keepRetaliateOff: true,
                shootable,
                injuryFloor: 40,
                shareCamp: true,
                claims,
                ...(skipLootIds ? { skipLootIds } : {}),
                ...(bonusLootIds.length > 0 ? { bonusLootIds } : {}),
            };
            // A failed entry check (off the safespot after an arrow walk, bow or arrows not worn) must not throw past
            // this loop: the trip would lose its kill, ammo and drop counts and fail its asset check. Repair once, then
            // end the trip with its counts so the next trip runs.
            let res: Awaited<ReturnType<typeof runRangedCamp>>;
            try {
                res = await runRangedCamp(s, campProfile, campOpts);
            } catch (e) {
                if (!isCampStagingError(e)) throw e;
                console.log('RANGED_DRAGONS_CAMP_RESTAGE ' + JSON.stringify({ error: String(e) }));
                if (!await returnToCampSafe(s, campProfile.safe, o.stop)) {
                    failure = 'could not reach safespot to re-equip bow';
                    break;
                }
                await equipBowAndArrows();
                try {
                    res = await runRangedCamp(s, campProfile, campOpts);
                } catch (e2) {
                    if (!isCampStagingError(e2)) throw e2;
                    failure = String(e2);
                    break;
                }
            }
            if (!res.ok) {
                console.log('RANGED_DRAGONS_CAMP_MISS ' + JSON.stringify({ tick: s.tick(), failure: res.failure, witness: res.witness, foreign: res.foreign, injured: res.injured, xp: res.rangedXp, ticks: res.ticks, dragons: campDragonRoster(s.sdk.getState()?.nearbyNpcs ?? [], campProfile.safe, shootable, claims) }));
                // Recovery takes bones or hide anywhere near the safespot: with another player in view they may be theirs.
                if (res.witness && !res.injured && !res.foreign && !o.stop() && (res.loot[0] ?? 0) === 0 && !occupied()) {
                    const wanted = !hidingDone && s.sdk.getInventory().length <= 26
                        ? [DRAGON_BONES_ID, BLUE_DRAGONHIDE_ID]
                        : [DRAGON_BONES_ID];
                    await recoverDroppedDragonLoot(s, campProfile.safe, arrowId, wanted, o.stop);
                }
            }
            const after = snapshotCarried(s);
            let gainedBones = 0;
            for (const [id, gain] of campLootGains(before, after, allArrowIdSet)) {
                drops[id] = (drops[id] ?? 0) + gain;
                if (id === DRAGON_BONES_ID) gainedBones += gain;
            }
            if (!res.ok) {
                const p = s.sdk.getState()?.player;
                const lootRecovered = !res.injured && !res.foreign && res.witness && res.rangedXp >= BLUE_DRAGON.hp * 4 && gainedBones > 0;
                if (lootRecovered && ++lootRecoveries <= 8 && !o.stop() && p && !p.isDead) {
                    kills += 1;
                    misses = 0;
                    continue;
                }
                const yielded = campYieldedToPlayer(res) && !!p && !p.isDead && !o.stop();
                // A kill that paid Ranged XP served the stage even when another player's hits or a blocked drop left it
                // uncredited: only an attempt with no XP is a miss. The trip cap bounds the loop.
                misses = campMissesInRow(misses, { paid: campAttemptPaidXp(res), yielded });
                if (res.injured || !p || p.isDead || o.stop() || misses > 4) {
                    if (!o.stop()) failure = res.failure || 'camp kill not credited';
                    break;
                }
                if (p.worldX !== campProfile.safe.x || p.worldZ !== campProfile.safe.z) {
                    await s.sdk.sendWalk(campProfile.safe.x, campProfile.safe.z);
                    await waitUntil(s, () => s.sdk.getState()?.player?.worldX === campProfile.safe.x && s.sdk.getState()?.player?.worldZ === campProfile.safe.z || o.stop(), { timeoutTicks: 10 });
                }
                continue;
            }
            kills += 1;
            misses = 0;
        }
        // Finish burying any excess dragon bones remaining in the pack while safely on the safespot so the Prayer
        // finish stage skips banking/burying them later, while keeping Watch Tower's reserved bone.
        if (buryEnabled && !failure && !hardStop() && (s.sdk.getSkill('Hitpoints')?.level ?? 0) >= 35 && !s.sdk.getState()?.player?.isDead) {
            while (!hardStop() && !s.sdk.getState()?.player?.isDead && (s.sdk.getSkill('Hitpoints')?.level ?? 0) >= 35 && excessBones() > 0) {
                if (await buryOneDragonBone(hardStop)) bonesBuried++;
                else break;
            }
        }
    } finally {
        if (typeof initialRetaliate === 'boolean' && s.sdk.getState()?.autoRetaliateEnabled !== initialRetaliate) {
            await s.direct({ type: 'clickComponent', componentId: initialRetaliate ? 150 : 151, reason: 'restore camp trip auto-retaliate' }).catch(() => undefined);
            await waitUntil(s, () => s.sdk.getState()?.autoRetaliateEnabled === initialRetaliate, { timeoutTicks: 8 }).catch(() => undefined);
        }
        // Re-equip active arrows and the Anti-dragon shield in one step before walking past dragons on dungeon exit.
        const exitArrowId = quiver0()?.id ?? arrowId;
        const exitEquip = rests ? [] : [
            ...(heldCount(s, exitArrowId) > 0 ? [exitArrowId] : []),
            ...(heldCount(s, ANTIDRAGON_SHIELD_ID) > 0 ? [ANTIDRAGON_SHIELD_ID] : []),
        ];
        if (exitEquip.length > 0) {
            const fastExit = await equipBatchFastOrBot(s, exitEquip, { timeoutTicks: 4, stackIds: new Set([exitArrowId]) }).catch(() => ({ ok: false }));
            if (!fastExit.ok && heldCount(s, ANTIDRAGON_SHIELD_ID) > 0) {
                await equipItemFromPack(s, ANTIDRAGON_SHIELD_ID, 5).catch(() => undefined);
            }
        }
    }

    const netDrops: Record<number, number> = { ...drops };
    if (buryEnabled) {
        const actualNetBones = heldCount(s, DRAGON_BONES_ID) - startHeldBones;
        bonesBuried = Math.max(bonesBuried, (drops[DRAGON_BONES_ID] ?? 0) - actualNetBones);
        if (actualNetBones === 0) delete netDrops[DRAGON_BONES_ID];
        else netDrops[DRAGON_BONES_ID] = actualNetBones;
        Object.assign(netDrops, fishLeft);
    }
    const ammoUsedById: Record<number, number> = {};
    let totalAmmoUsed = 0;
    for (const [id, startCount] of ammo0ById) {
        const used = Math.max(0, startCount - arrowCountOf(id));
        if (used > 0) ammoUsedById[id] = used;
        totalAmmoUsed += used;
    }
    return {
        ok: !failure,
        failure,
        kills,
        ammo: initialArrowId,
        ammoUsed: totalAmmoUsed,
        ...(allArrowIds.length > 1 ? { ammoUsedById } : {}),
        arrowsRecovered,
        bonesBuried,
        foods,
        drops: netDrops,
        xpGain: (s.sdk.getSkillXp('Ranged') ?? startXp) - startXp,
        ...(rests ? { rests: true as const } : {}),
    };
}

/** Most arrow refills between two trips of the camp (bench: extra:ranged-dragons-last-kills). */
export const MAX_EMERGENCY_ARROW_RESTOCKS = 6;
/** The first trip of a resumed run shoots what it carries. Each later trip can wait for a refill. */
export const campMayRestock = (o: { resumed: boolean; trips: number; restocks: number }): boolean =>
    (!o.resumed || o.trips > 0) && o.restocks < MAX_EMERGENCY_ARROW_RESTOCKS;

/** The ground of the blue dragons from the inside of the key gate (2923,9803) to the safespot, as the trip walks it. */
export const inBlueDragonRoom = (p: { worldX: number; worldZ: number; level: number }): boolean =>
    p.level === 0 && p.worldX >= 2901 && p.worldX <= 2923 && p.worldZ >= 9800 && p.worldZ <= 9811;

// The arrows a run can shoot from where it stands: on the multi-combat safespot or on the way there from the gate, with the bow, the shield, a quiver of
// at least MIN_ARROWS of the chosen arrow, room for loot and HP or food for the camp. Undefined sends the run to the bank.
export function campResumeArrow(
    o: Pick<RangedDragonsOptions, 'arrow' | 'minArrows'>,
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
    inv: readonly { id: number; count: number; slot?: number }[],
    eq: readonly { id: number; count: number; slot: number }[],
    hp: number,
): { id: number; name: BlueArrowName; count: number } | undefined {
    if (!p || !inBlueDragonRoom(p)) return undefined;
    const has = (id: number) => countById(inv, id) + countById(eq, id) > 0;
    if (!has(MAGIC_SHORTBOW_ID) || !has(ANTIDRAGON_SHIELD_ID) || inv.length > 26) return undefined;
    if (hp < CAMP_EAT_TO_HP && !inv.some(i => BLUE_DRAGON_FOOD_ID_SET.has(i.id))) return undefined;
    const quiver = eq.find(i => i.slot === 13);
    const floorIdx = o.arrow ? BLUE_ARROW_SPECS.findIndex(a => a.name === o.arrow) : BLUE_ARROW_SPECS.length - 1;
    const specIdx = BLUE_ARROW_SPECS.findIndex(a => a.id === quiver?.id);
    if (floorIdx < 0 || specIdx < 0 || specIdx > floorIdx) return undefined;
    const spec = BLUE_ARROW_SPECS[specIdx]!;
    const eligibleIds = BLUE_ARROW_SPECS.slice(0, floorIdx + 1).map(a => a.id);
    const totalCount = eligibleIds.reduce((n, id) => n + countById(inv, id) + countById(eq, id), 0);
    const hasPackFallback = eligibleIds.some(id => id !== spec.id && countById(inv, id) > 0);
    const minQuiver = hasPackFallback ? 2 : 100;
    if ((quiver?.count ?? 0) < minQuiver || totalCount < o.minArrows) return undefined;
    return { ...spec, count: totalCount };
}

/** The camp has the bones that a later row takes, and the hide of its own row. */
export const campHasItsBones = (o: { bones: number; keep: number; hides: number; hidesNeeded: number }): boolean =>
    o.bones >= o.keep && o.hides >= o.hidesNeeded;

/** What a hunt used of each arrow and took as loot. The trip counts the bites of its food itself (tripMeals). */
export function huntCounts(before: ReadonlyMap<number, number>, after: ReadonlyMap<number, number>, chain: readonly number[]): { used: Record<number, number>; drops: Record<number, number> } {
    const used: Record<number, number> = {}, drops: Record<number, number> = {};
    for (const id of new Set([...before.keys(), ...after.keys()])) {
        const gain = (after.get(id) ?? 0) - (before.get(id) ?? 0);
        if (!gain || BLUE_DRAGON_FOOD_ID_SET.has(id)) continue;
        if (chain.includes(id)) used[id] = -gain;
        else drops[id] = gain;
    }
    return { used, drops };
}

/** Adds a hunt to the counts of the camp: the trip checks each arrow and each drop against them. */
async function withHunt(
    s: CombatSession, camp: Awaited<ReturnType<typeof campBlueDragonKills>>, chain: readonly number[], hunt: (arrows: readonly number[]) => Promise<HuntResult>,
): Promise<Awaited<ReturnType<typeof campBlueDragonKills>>> {
    const before = snapshotCarried(s), xp0 = s.sdk.getSkillXp('Ranged') ?? 0, from = s.tick();
    const { kills, dropped } = await hunt(chain);
    const counts = huntCounts(before, snapshotCarried(s), chain), used: Record<number, number> = { ...(camp.ammoUsedById ?? { [camp.ammo]: camp.ammoUsed }) }, drops = { ...camp.drops };
    for (const [id, n] of Object.entries(dropped)) drops[Number(id)] = (drops[Number(id)] ?? 0) - n;
    for (const [id, n] of Object.entries(counts.used)) used[Number(id)] = (used[Number(id)] ?? 0) + n;
    for (const [id, n] of Object.entries(counts.drops)) drops[Number(id)] = (drops[Number(id)] ?? 0) + n;
    const xpGain = (s.sdk.getSkillXp('Ranged') ?? xp0) - xp0;
    console.log('RANGED_DRAGONS_HUNT ' + JSON.stringify({ kills, xpGain, ticks: s.tick() - from, camp: { kills: camp.kills, xpGain: camp.xpGain } }));
    return { ...camp, kills: camp.kills + kills, xpGain: camp.xpGain + xpGain, drops, ammoUsedById: used, ammoUsed: Object.values(used).reduce((n, v) => n + v, 0) };
}

export async function runRangedDragons(
    s: CombatSession,
    opts: RangedDragonsOptions,
    huntAfterBones?: HuntAfterBones,
): Promise<RangedDragonsResult> {
    if (opts.afterBones && !huntAfterBones) throw Error('AFTER_BONES needs the hunt of scripts/route/ranged-dragons.ts');
    const start = s.tick();
    const startLevel = levelForXp(s.sdk.getSkillXp('Ranged') ?? 0);
    const targetXp = xpForLevel(opts.targetLevel);
    const stop = () => !!opts.stop?.() || s.tick() - start >= opts.cap;
    const currentXp = () => s.sdk.getSkillXp('Ranged') ?? 0;
    const currentLevel = () => levelForXp(currentXp());

    const tripSummaries: BlueDragonTripSummary[] = [];
    let kills = 0;
    let bonesBanked = 0;
    let bonesBuried = 0;
    let hidesBanked = 0;
    let arrowsSpent = 0;
    let failure = '';

    if (currentXp() >= targetXp && !opts.prayerBones && !opts.dragonBonesMin) {
        return {
            ok: true,
            startLevel,
            level: currentLevel(),
            targetLevel: opts.targetLevel,
            xpGain: 0,
            trips: 0,
            kills: 0,
            bonesBanked: 0,
            bonesBuried: 0,
            hidesBanked: 0,
            arrowsSpent: 0,
            ticks: 0,
            failure: '',
            tripSummaries,
        };
    }

    if (currentLevel() < 50) {
        throw Error(`ranged-dragons requires Ranged >= 50 for magic_shortbow (got ${currentLevel()})`);
    }

    const homeTile = { ...TRIP_HOMES[opts.home].bank, level: 0 };
    const world = await getWorld();
    const acct = accountOf(s);
    const ensureHomeBank = async () => {
        const p = s.sdk.getState()?.player;
        if (!p || p.level !== homeTile.level || Math.max(Math.abs(p.worldX - homeTile.x), Math.abs(p.worldZ - homeTile.z)) > 4) {
            const ac = new AbortController();
            const timer = setInterval(() => { if (stop()) ac.abort(); }, 200);
            try {
                const walk = await goTo(s, world, homeTile, acct, { legTimeoutTicks: 350, signal: ac.signal });
                if (!walk.ok) throw Error(`walk to ${opts.home} bank failed: ${walk.detail ?? walk.reason}`);
            } finally {
                clearInterval(timer);
            }
        }
        const open = await ensureBankOpen(s as any, { targetBank: homeTile, boundsRadius: 4 });
        if (!open.ok) throw Error(`failed to open ${opts.home} bank`);
        await depositPack(s);
        await waitTicks(s, 1);
    };

    // A rerun that logs in on the safespot with the kit carried shoots at once: the first trip banks on its way out.
    const carried = currentXp() < targetXp ? campResumeArrow(opts, s.sdk.getState()?.player, s.sdk.getInventory(), s.sdk.getEquipment(), s.sdk.getSkill('Hitpoints')?.level ?? 0) : undefined;
    const resume = carried && await returnToCampSafe(s, BLUE_DRAGON_MULTI_SAFE, stop) ? carried : undefined;
    let stock: StockMap = combineStock([], s.sdk.getInventory(), s.sdk.getEquipment());
    if (resume) console.log('RANGED_DRAGONS_RESUME ' + JSON.stringify({ arrow: resume.name, arrows: resume.count }));
    else {
        // When starting near Seers Village (post magic-log MSB cut), bank clutter at Seers and pick up
        // Studded body + chaps from Hickton in Catherby right along the walk to Falador.
        const startPos = s.sdk.getState()?.player;
        if (startPos && startsAtSeers({ x: startPos.worldX, level: startPos.level }) && !stop()) {
            const seersWalk = await goTo(s, world, SEERS_BANK, acct, { legTimeoutTicks: 40 }).catch(() => ({ ok: false }));
            if (seersWalk.ok) {
                const openSeers = await ensureBankOpen(s as any, { targetBank: SEERS_BANK, boundsRadius: 5 }).catch(() => ({ ok: false }));
                if (openSeers.ok) {
                    await depositPack(s);
                    await waitTicks(s, 1);
                    const seersStock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
                    const needBody = (seersStock[STUDDED_BODY_ID] ?? 0) === 0;
                    const needChaps = (seersStock[STUDDED_CHAPS_ID] ?? 0) === 0;
                    if (buysAtHickton(seersStock)) {
                        const coinRow = s.sdk.getState()?.bank.items.find(i => i.id === COINS_ID);
                        if (coinRow && (await s.bot.withdrawItem(coinRow, 2000)).success) {
                            const shopWalk = await walkFromBank(s, () => goTo(s, world, HICKTON_SHOP, acct, { legTimeoutTicks: 60 }).catch(() => ({ ok: false })));
                            if (shopWalk.ok) {
                                const opened = await openShopWithDoor(
                                    s.bot,
                                    /hickton/i,
                                    () => waitUntil(s, () => !!s.sdk.getState()?.shop.isOpen || stop(), { timeoutTicks: 8 }),
                                ).catch(() => false);
                                if (opened) {
                                    const shopItems = s.sdk.getState()?.shop.shopItems ?? [];
                                    const buys: Promise<unknown>[] = [];
                                    if (needBody) {
                                        const body = shopItems.find(i => i.id === STUDDED_BODY_ID && i.count > 0);
                                        if (body) buys.push(s.direct({ type: 'shopBuy', slot: body.slot, amount: 1, reason: 'SDK' }).catch(() => undefined));
                                    }
                                    if (needChaps) {
                                        const chaps = shopItems.find(i => i.id === STUDDED_CHAPS_ID && i.count > 0);
                                        if (chaps) buys.push(s.direct({ type: 'shopBuy', slot: chaps.slot, amount: 1, reason: 'SDK' }).catch(() => undefined));
                                    }
                                    if (buys.length > 0) {
                                        await Promise.all(buys);
                                        await waitUntil(
                                            s,
                                            () => stop() || ((!needBody || heldCount(s, STUDDED_BODY_ID) > 0) && (!needChaps || heldCount(s, STUDDED_CHAPS_ID) > 0)),
                                            { timeoutTicks: 6 },
                                        );
                                    }
                                    await s.sdk.sendCloseModal().catch(() => undefined);
                                }
                            }
                        }
                    }
                }
            }
        }

        // Empty-handed Lumbridge post-death start: reclaim Anti-dragon shield immediately before heading to home bank.
        const initPos = s.sdk.getState()?.player;
        if (
            initPos
            && initPos.level === 0
            && Math.max(Math.abs(initPos.worldX - LUMBRIDGE_ENTRANCE.x), Math.abs(initPos.worldZ - LUMBRIDGE_ENTRANCE.z)) <= 30
            && s.sdk.getInventory().length === 0
            && s.sdk.getEquipment().length === 0
            && !stop()
        ) {
            await reclaimAntiDragonShieldFromDuke(s, stop);
        }

        await ensureHomeBank();
        stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());

        if ((stock[ANTIDRAGON_SHIELD_ID] ?? 0) === 0) {
            await s.bot.closeBank();
            await reclaimAntiDragonShieldFromDuke(s, stop);
            await ensureHomeBank();
            stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
        }
        if ((stock[DUSTY_KEY_ID] ?? 0) === 0) {
            await s.bot.closeBank();
            await runDustyKey(Math.min(3000, Math.max(500, opts.cap - (s.tick() - start))), undefined, s as any);
            await ensureHomeBank();
            stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
        }
        if ((stock[MAGIC_SHORTBOW_ID] ?? 0) === 0) {
            await ensureMagicShortbowOwned(s, stock, stop);
            await ensureHomeBank();
            stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
        }

        // Best-effort +20 Ranged Attack upgrade via Camelot -> Ranging Guild (funded by selling banked Willow
        // longbows right beside Aaron's Armour Shop) -> Falador teleport (~115t detour vs ~410t saved on 50 dragons),
        // plus zero-coin Mithril + Steel arrow upgrade right inside the same open Dargaud shop window using surplus
        // noted Willow longbows above reserve.
        const magicLevelNow = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
        const alchBows = campAlchBows(s, stock);
        const armourPlan = planRangingGuildArmourTrip({
            alchBows,
            stock,
            rangedLevel: currentLevel(),
            defenceLevel: s.sdk.getSkill('Defence')?.baseLevel ?? 1,
            magicLevel: magicLevelNow,
            reserve: envReserveCounts(),
            targetXpShort: targetXp - currentXp(),
            home: opts.home,
        });
        if (armourPlan && !stop()) {
            const arrowUpgrade = planDargaudArrowUpgrade({
                alchBows,
                stock,
                magicLevel: magicLevelNow,
                armourTotalCost: armourPlan.totalCost,
                armourCoinsToWithdraw: armourPlan.coinsToWithdraw,
                armourBowsToSell: armourPlan.bowsToSell,
                targetXpShort: targetXp - currentXp(),
                preferredArrow: opts.arrow,
            });
            const totalBowsToSell = arrowUpgrade ? arrowUpgrade.totalBowsToSell : armourPlan.bowsToSell;
            const sellAsNote = totalBowsToSell > 10;
            const tArmour0 = s.tick();
            const arrowsBought: Record<number, number> = {};
            try {
                const homeRunes = TRIP_HOMES[opts.home].runes;
                const reqs: Array<{ id: number; amount: number }> = [
                    { id: 563, amount: 1 + (homeRunes.lawrune ?? 1) },
                    { id: 556, amount: 5 + (homeRunes.airrune ?? 3) },
                    ...(opts.home === 'falador' ? [{ id: 555, amount: 1 }] : [{ id: 554, amount: 1 }]),
                ];
                const visitCoins = armourPlan.coinsToWithdraw + (arrowUpgrade?.arrowCoins ?? 0);
                if (visitCoins > 0) reqs.push({ id: COINS_ID, amount: visitCoins });
                if (totalBowsToSell > 0 && !sellAsNote) reqs.push({ id: WILLOW_LONGBOW_ID, amount: totalBowsToSell });
                const wd = await withdrawItemsBatchFast(s, reqs, { timeoutTicks: 6, stop });
                let bowsReady = !sellAsNote || totalBowsToSell <= 0;
                if (wd.ok && sellAsNote && totalBowsToSell > 0) {
                    const bowRow = s.sdk.getState()?.bank?.items.find(i => i.id === WILLOW_LONGBOW_ID);
                    if (bowRow && bowRow.count >= totalBowsToSell) {
                        try {
                            const noteWd = await withdrawFast(s as any, bowRow, totalBowsToSell, { asNote: true });
                            bowsReady = noteWd.success && (heldCount(s, WILLOW_LONGBOW_NOTE_ID) + heldCount(s, WILLOW_LONGBOW_ID)) > 0;
                        } finally {
                            // Always restore item withdrawal mode (varp 115 is sticky server-side across subsequent fast withdraws).
                            if (s.sdk.getState()?.bank?.isOpen && s.sdk.getState()?.bank?.noteMode) {
                                await s.sdk.sendClickComponent(5387).catch(() => undefined);
                                await waitUntil(s, () => s.sdk.getState()?.bank?.noteMode === false || stop(), { timeoutTicks: 4 });
                            }
                        }
                    }
                }
                if (wd.ok && bowsReady) {
                    await s.bot.closeBank();
                    await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen || stop(), { timeoutTicks: 4 });
                    const nearCam = () => {
                        const p = s.sdk.getState()?.player;
                        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - CAMELOT_SQUARE.x), Math.abs(p.worldZ - CAMELOT_SQUARE.z)) <= 6;
                    };
                    for (let i = 0; i < 4 && !nearCam() && !stop(); i++) {
                        await s.direct({ type: 'clickComponent', componentId: componentId('magic:camelot_teleport'), reason: 'ranged guild armour trip' });
                        if (await waitUntil(s, () => nearCam() || stop(), { timeoutTicks: 8 })) break;
                    }
                    if (nearCam() && !stop()) {
                        const openGuildShop = async (keeper: RegExp): Promise<boolean> => {
                            const waitShop = () => waitUntil(s, () => !!s.sdk.getState()?.shop.isOpen || stop(), { timeoutTicks: 8 });
                            if (await openShopWithDoor(s.bot, keeper, waitShop).catch(() => false)) return true;
                            const npc = s.sdk.getState()?.nearbyNpcs?.find(n => keeper.test(n.name));
                            if (!npc || stop()) return false;
                            await goTo(s, world, { x: npc.x, z: npc.z, level: s.sdk.getState()?.player?.level ?? 0 }, acct, { legTimeoutTicks: 25 }).catch(() => undefined);
                            return openShopWithDoor(s.bot, keeper, waitShop).catch(() => false);
                        };
                        const heldBows = () => heldCount(s, WILLOW_LONGBOW_NOTE_ID) + heldCount(s, WILLOW_LONGBOW_ID);
                        const findBowItem = () => s.sdk.getInventory().find(i => i.id === WILLOW_LONGBOW_NOTE_ID || i.id === WILLOW_LONGBOW_ID);
                        const sellCoinTarget = armourPlan.totalCost + (arrowUpgrade?.plannedArrowCost ?? 0);
                        if ((totalBowsToSell > 0 && heldCount(s, COINS_ID) < sellCoinTarget) || arrowUpgrade) {
                            const bowWalk = await goTo(s, world, RANGING_GUILD_BOW_SALESMAN, acct, { legTimeoutTicks: 100 }).catch(() => ({ ok: false }));
                            if (bowWalk.ok && !stop()) {
                                const opened = await openGuildShop(/^bow and arrow salesman$/i);
                                if (opened) {
                                    for (let pass = 0; pass < 14 && (arrowUpgrade || heldCount(s, COINS_ID) < sellCoinTarget) && heldBows() > 0 && !stop(); pass++) {
                                        const bowItem = findBowItem();
                                        if (!bowItem) break;
                                        const beforeBows = heldBows();
                                        let rem = beforeBows;
                                        let sent = 0;
                                        const maxClicks = sellAsNote ? 4 : 1;
                                        while (rem > 0 && sent < maxClicks) {
                                            const sellAmt = rem >= 10 ? 10 : rem >= 5 ? 5 : 1;
                                            await s.direct({ type: 'shopSell', slot: bowItem.slot, amount: sellAmt, reason: 'SDK' }).catch(() => undefined);
                                            rem -= sellAmt;
                                            sent++;
                                        }
                                        await waitUntil(s, () => stop() || heldBows() < beforeBows, { timeoutTicks: 4 });
                                        if (heldBows() >= beforeBows) break;
                                    }
                                    if (arrowUpgrade && !stop()) {
                                        const shelf = (id: number) => (s.sdk.getState()?.shop.shopItems ?? []).find(i => i.id === id)?.count ?? 0;
                                        // A second look fills what other players took from a shelf during the visit.
                                        const visitBuys = (upgrades: readonly DargaudArrowBuy[], got = Object.values(arrowsBought).reduce((n, qty) => n + qty, 0)) => dargaudVisitBuys({
                                            need: arrowUpgrade.need - got, cover: arrowUpgrade.cover - got, upgrades, iron: opts.arrow !== 'steel_arrow', shelf, coins: heldCount(s, COINS_ID) - armourPlan.totalCost,
                                        });
                                        for (let look = 0; look < 3 && !stop(); look++) for (const buy of visitBuys(look ? [] : arrowUpgrade.buys)) {
                                            let bought = 0;
                                            for (let pass = 0; pass < 20 && bought < buy.qty && !stop(); pass++) {
                                                const row = (s.sdk.getState()?.shop.shopItems ?? []).find(i => i.id === buy.id);
                                                // Strict Ironman safety: never buy overstocked player-sold items (count > baseStock).
                                                if (!row || row.count <= 0 || row.count > buy.baseStock) break;
                                                let liveSpare = heldCount(s, COINS_ID) - armourPlan.totalCost;
                                                let liveStock = row.count;
                                                let remBuy = buy.qty - bought;
                                                const chunks: number[] = [];
                                                while (remBuy >= 5 && chunks.length < 3) {
                                                    const chunk = remBuy >= 10 && liveStock >= 10 ? 10 : liveStock >= 5 ? 5 : 0;
                                                    if (chunk === 0) break;
                                                    const chunkCost = dargaudBuyChunkCost(buy.baseCost, buy.baseStock, liveStock, chunk);
                                                    if (chunkCost > liveSpare) {
                                                        if (chunk === 10 && liveStock >= 5) {
                                                            const cost5 = dargaudBuyChunkCost(buy.baseCost, buy.baseStock, liveStock, 5);
                                                            if (cost5 <= liveSpare) {
                                                                chunks.push(5);
                                                                liveSpare -= cost5;
                                                                liveStock -= 5;
                                                                remBuy -= 5;
                                                                continue;
                                                            }
                                                        }
                                                        break;
                                                    }
                                                    chunks.push(chunk);
                                                    liveSpare -= chunkCost;
                                                    liveStock -= chunk;
                                                    remBuy -= chunk;
                                                }
                                                if (chunks.length === 0) break;
                                                const beforeArrows = heldCount(s, buy.id);
                                                for (const chunk of chunks) {
                                                    await s.direct({ type: 'shopBuy', slot: row.slot, amount: chunk, reason: 'SDK' }).catch(() => undefined);
                                                }
                                                await waitUntil(s, () => stop() || heldCount(s, buy.id) > beforeArrows, { timeoutTicks: 4 });
                                                const gained = heldCount(s, buy.id) - beforeArrows;
                                                if (gained <= 0) break;
                                                bought += gained;
                                            }
                                            if (bought > 0) arrowsBought[buy.id] = (arrowsBought[buy.id] ?? 0) + bought;
                                        }
                                    }
                                    await s.sdk.sendCloseModal().catch(() => undefined);
                                    await waitUntil(s, () => !s.sdk.getState()?.shop?.isOpen || stop(), { timeoutTicks: 4 });
                                }
                            }
                        }
                        if (heldCount(s, COINS_ID) >= armourPlan.totalCost && !stop()) {
                            const armWalk = await goTo(s, world, RANGING_GUILD_ARMOUR_SALESMAN, acct, { legTimeoutTicks: 100 }).catch(() => ({ ok: false }));
                            if (armWalk.ok && !stop()) {
                                const opened = await openGuildShop(/^armour salesman$/i);
                                if (opened) {
                                    const shopItems = s.sdk.getState()?.shop.shopItems ?? [];
                                    const buys: Promise<unknown>[] = [];
                                    const boughtIds: number[] = [];
                                    for (const spec of armourPlan.items) {
                                        const row = shopItems.find(i => i.id === spec.id && i.count > 0);
                                        if (row) {
                                            buys.push(s.direct({ type: 'shopBuy', slot: row.slot, amount: 1, reason: 'SDK' }).catch(() => undefined));
                                            boughtIds.push(spec.id);
                                        }
                                    }
                                    if (buys.length > 0) {
                                        await Promise.all(buys);
                                        await waitUntil(s, () => stop() || boughtIds.every(id => heldCount(s, id) > 0), { timeoutTicks: 6 });
                                    }
                                    await s.sdk.sendCloseModal().catch(() => undefined);
                                    await waitUntil(s, () => !s.sdk.getState()?.shop?.isOpen || stop(), { timeoutTicks: 4 });
                                }
                            }
                        }
                        await homeTeleport(s, opts.home, stop).catch(() => undefined);
                    }
                    await ensureHomeBank();
                    stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
                    console.log('RANGED_DRAGONS_ARMOUR ' + JSON.stringify({
                        ticks: s.tick() - tArmour0,
                        bought: armourPlan.items.filter(it => (stock[it.id] ?? 0) > 0).map(it => it.name),
                        ...(Object.keys(arrowsBought).length > 0 ? { arrowsBought } : {}),
                    }));
                }
            } catch (e) {
                console.log('RANGED_DRAGONS_ARMOUR_SKIP ' + JSON.stringify({ error: String(e) }));
                await ensureHomeBank();
                stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
            }
        }

        await s.bot.closeBank();
    }

    const startXp = currentXp();
    let emergencyArrowRestocks = 0;
    const fromRest = rested.delete(s.name);
    let mayRest = campRestPays(fromRest, fromRest ? campCrowd(s.sdk.getState(), s.sdk.getState()?.player?.name ?? s.name) : []);
    let bonesLater = false;
    let ironShelf: number | undefined;
    const runEmergencyArrowRestock = async (restockPlan: EmergencyDargaudRestockPlan): Promise<boolean> => {
        const t0 = s.tick();
        const homeRunes = TRIP_HOMES[opts.home].runes;
        const sellWillowAsNote = restockPlan.bowsToCarry > 10;
        const sellOakAsNote = restockPlan.oakBowsToSell > 10;
        let boughtTotal = 0;
        await ensureHomeBank();
        try {
            const homeElem = opts.home === 'falador' ? { id: 555, name: 'waterrune' } : { id: 554, name: 'firerune' };
            const needLaws = (restockPlan.useCamelotTele ? 1 : 0) + (restockPlan.useHomeTele ? (homeRunes.lawrune ?? 1) : 0);
            const needAirs = (restockPlan.useCamelotTele ? 5 : 0) + (restockPlan.useHomeTele ? (homeRunes.airrune ?? 3) : 0);
            const needElem = restockPlan.useHomeTele ? ((homeRunes as Record<string, number>)[homeElem.name] ?? 1) : 0;
            const reqs: Array<{ id: number; amount: number }> = [];
            if (needLaws > 0) reqs.push({ id: 563, amount: needLaws });
            if (needAirs > 0) reqs.push({ id: 556, amount: needAirs });
            if (needElem > 0) reqs.push({ id: homeElem.id, amount: needElem });
            if (restockPlan.coinsToWithdraw > 0) reqs.push({ id: COINS_ID, amount: restockPlan.coinsToWithdraw });
            if (restockPlan.bowsToCarry > 0 && !sellWillowAsNote) reqs.push({ id: WILLOW_LONGBOW_ID, amount: restockPlan.bowsToCarry });
            if (restockPlan.oakBowsToSell > 0 && !sellOakAsNote) reqs.push({ id: OAK_LONGBOW_ID, amount: restockPlan.oakBowsToSell });
            const wd = reqs.length > 0 ? await withdrawItemsBatchFast(s, reqs, { timeoutTicks: 6, stop }) : { ok: true };
            const withdrawNotedBows = async (itemId: number, noteId: number, qty: number): Promise<boolean> => {
                const bowRow = s.sdk.getState()?.bank?.items.find(i => i.id === itemId);
                if (!bowRow || bowRow.count < qty) return false;
                try {
                    const noteWd = await withdrawFast(s as any, bowRow, qty, { asNote: true });
                    return noteWd.success && (heldCount(s, noteId) + heldCount(s, itemId)) > 0;
                } finally {
                    if (s.sdk.getState()?.bank?.isOpen && s.sdk.getState()?.bank?.noteMode) {
                        await s.sdk.sendClickComponent(5387).catch(() => undefined);
                        await waitUntil(s, () => s.sdk.getState()?.bank?.noteMode === false || stop(), { timeoutTicks: 4 });
                    }
                }
            };
            let willowReady = !sellWillowAsNote || restockPlan.bowsToCarry <= 0;
            if (wd.ok && sellWillowAsNote && restockPlan.bowsToCarry > 0) {
                willowReady = await withdrawNotedBows(WILLOW_LONGBOW_ID, WILLOW_LONGBOW_NOTE_ID, restockPlan.bowsToCarry);
            }
            let oakReady = !sellOakAsNote || restockPlan.oakBowsToSell <= 0;
            if (wd.ok && willowReady && sellOakAsNote && restockPlan.oakBowsToSell > 0) {
                oakReady = await withdrawNotedBows(OAK_LONGBOW_ID, OAK_LONGBOW_NOTE_ID, restockPlan.oakBowsToSell);
            }
            if (!wd.ok || !willowReady || !oakReady) return false;
            await s.bot.closeBank();
            await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen || stop(), { timeoutTicks: 4 });
            const nearCam = () => {
                const p = s.sdk.getState()?.player;
                return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - CAMELOT_SQUARE.x), Math.abs(p.worldZ - CAMELOT_SQUARE.z)) <= 6;
            };
            if (restockPlan.useCamelotTele) {
                for (let i = 0; i < 4 && !nearCam() && !stop(); i++) {
                    await s.direct({ type: 'clickComponent', componentId: componentId('magic:camelot_teleport'), reason: 'emergency arrow restock' });
                    if (await waitUntil(s, () => nearCam() || stop(), { timeoutTicks: 8 })) break;
                }
            }
            if ((!restockPlan.useCamelotTele || nearCam()) && !stop()) {
                const world = await getWorld();
                const acct = accountOf(s);
                if (restockPlan.thieveCoinsNeeded > 0 && !stop()) {
                    const knightWalk = await goTo(s, world, { x: KNIGHT_SPOT.x, z: KNIGHT_SPOT.z, level: 0 }, acct, { legTimeoutTicks: 300 }).catch(() => ({ ok: false }));
                    const coinGoal = restockPlan.coinsToWithdraw + restockPlan.thieveCoinsNeeded;
                    if (knightWalk.ok) await pickKnightCoins(s, coinGoal, (to, ticks) => goTo(s, world, { ...to, level: 0 }, acct, { legTimeoutTicks: ticks }), stop);
                }
                const bowWalk = await goTo(s, world, RANGING_GUILD_BOW_SALESMAN, acct, { legTimeoutTicks: restockPlan.thieveCoinsNeeded > 0 ? 260 : restockPlan.useCamelotTele ? 100 : 260 }).catch(() => ({ ok: false }));
                if (bowWalk.ok && !stop()) {
                    const waitShop = () => waitUntil(s, () => !!s.sdk.getState()?.shop.isOpen || stop(), { timeoutTicks: 8 });
                    let opened = await openShopWithDoor(s.bot, /^bow and arrow salesman$/i, waitShop).catch(() => false);
                    if (!opened && !stop()) {
                        const npc = s.sdk.getState()?.nearbyNpcs?.find(n => /^bow and arrow salesman$/i.test(n.name));
                        if (npc) {
                            await goTo(s, world, { x: npc.x, z: npc.z, level: s.sdk.getState()?.player?.level ?? 0 }, acct, { legTimeoutTicks: 25 }).catch(() => undefined);
                            opened = await openShopWithDoor(s.bot, /^bow and arrow salesman$/i, waitShop).catch(() => false);
                        }
                    }
                    if (opened) {
                        const heldBows = () =>
                            heldCount(s, WILLOW_LONGBOW_NOTE_ID)
                            + heldCount(s, WILLOW_LONGBOW_ID)
                            + heldCount(s, OAK_LONGBOW_NOTE_ID)
                            + heldCount(s, OAK_LONGBOW_ID);
                        const findBowItem = () => s.sdk.getInventory().find(i =>
                            i.id === WILLOW_LONGBOW_NOTE_ID
                            || i.id === WILLOW_LONGBOW_ID
                            || i.id === OAK_LONGBOW_NOTE_ID
                            || i.id === OAK_LONGBOW_ID,
                        );
                        const shelf = (s.sdk.getState()?.shop.shopItems ?? []).find(i => i.id === restockPlan.buy.id)?.count ?? 0;
                        const coinGoal = restockCoinGoal(restockPlan, shelf);
                        for (let pass = 0; pass < 24 && heldCount(s, COINS_ID) < coinGoal && heldBows() > 0 && !stop(); pass++) {
                            const bowItem = findBowItem();
                            if (!bowItem) break;
                            const isNote = bowItem.id === WILLOW_LONGBOW_NOTE_ID || bowItem.id === OAK_LONGBOW_NOTE_ID;
                            const beforeBows = heldBows();
                            let rem = isNote ? bowItem.count : beforeBows;
                            let sent = 0;
                            const maxClicks = isNote ? 4 : 1;
                            while (rem > 0 && sent < maxClicks) {
                                const sellAmt = rem >= 10 ? 10 : rem >= 5 ? 5 : 1;
                                await s.direct({ type: 'shopSell', slot: bowItem.slot, amount: sellAmt, reason: 'SDK' }).catch(() => undefined);
                                rem -= sellAmt;
                                sent++;
                            }
                            await waitUntil(s, () => stop() || heldBows() < beforeBows, { timeoutTicks: 4 });
                            if (heldBows() >= beforeBows) break;
                        }
                        const buy = restockPlan.buy;
                        for (let pass = 0; pass < 20 && boughtTotal < buy.qty && !stop(); pass++) {
                            const row = (s.sdk.getState()?.shop.shopItems ?? []).find(i => i.id === buy.id);
                            // Strict Ironman safety: never buy overstocked player-sold items (count > baseStock).
                            if (!row || row.count <= 0 || row.count > buy.baseStock) break;
                            let liveSpare = heldCount(s, COINS_ID);
                            let liveStock = row.count;
                            let remBuy = buy.qty - boughtTotal;
                            const chunks: number[] = [];
                            while (remBuy >= 5 && chunks.length < 3) {
                                const chunk = remBuy >= 10 && liveStock >= 10 ? 10 : liveStock >= 5 ? 5 : 0;
                                if (chunk === 0) break;
                                const chunkCost = dargaudBuyChunkCost(buy.baseCost, buy.baseStock, liveStock, chunk);
                                if (chunkCost > liveSpare) {
                                    if (chunk === 10 && liveStock >= 5) {
                                        const cost5 = dargaudBuyChunkCost(buy.baseCost, buy.baseStock, liveStock, 5);
                                        if (cost5 <= liveSpare) {
                                            chunks.push(5);
                                            liveSpare -= cost5;
                                            liveStock -= 5;
                                            remBuy -= 5;
                                            continue;
                                        }
                                    }
                                    break;
                                }
                                chunks.push(chunk);
                                liveSpare -= chunkCost;
                                liveStock -= chunk;
                                remBuy -= chunk;
                            }
                            if (chunks.length === 0) break;
                            const beforeArrows = heldCount(s, buy.id);
                            for (const chunk of chunks) {
                                await s.direct({ type: 'shopBuy', slot: row.slot, amount: chunk, reason: 'SDK' }).catch(() => undefined);
                            }
                            await waitUntil(s, () => stop() || heldCount(s, buy.id) > beforeArrows, { timeoutTicks: 4 });
                            const gained = heldCount(s, buy.id) - beforeArrows;
                            if (gained <= 0) break;
                            boughtTotal += gained;
                        }
                        ironShelf = (s.sdk.getState()?.shop.shopItems ?? []).find(i => i.id === DARGAUD_IRON_ARROW.id)?.count ?? 0;
                        await s.sdk.sendCloseModal().catch(() => undefined);
                        await waitUntil(s, () => !s.sdk.getState()?.shop?.isOpen || stop(), { timeoutTicks: 4 });
                    }
                }
                if (restockPlan.useHomeTele) {
                    await homeTeleport(s, opts.home, stop).catch(() => undefined);
                }
            }
        } finally {
            await ensureHomeBank();
            stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
            await s.bot.closeBank();
        }
        console.log('RANGED_DRAGONS_EMERGENCY_RESTOCK ' + JSON.stringify({
            ticks: s.tick() - t0,
            bought: boughtTotal,
            arrowId: restockPlan.buy.id,
            bowsSoldCap: restockPlan.bowsToSell,
            oakBowsSoldCap: restockPlan.oakBowsToSell,
            thieveCoinsNeeded: restockPlan.thieveCoinsNeeded,
            camelotTele: restockPlan.useCamelotTele,
            homeTele: restockPlan.useHomeTele,
        }));
        return boughtTotal > 0;
    };
    const prayerPending = () => opts.prayerBones?.pendingXp === 'quests'
        ? pendingQuestPrayerXp(questFlags(s.client))
        : opts.prayerBones?.pendingXp ?? 0;
    const watchtowerDone = () => questFlags(s.client)?.some(f => f.name === 'Watch Tower' && f.state === 'complete') === true;
    // Until Watch Tower is complete the camp and pray-finish leave one dragon bone for it, so that bone gives no Prayer XP.
    const reservedBones = () => opts.prayerBones && watchtowerDone() ? 0 : WATCHTOWER_BONES;
    const bonesTarget = () => {
        const prayer = opts.prayerBones
            ? prayerBonesTarget({ prayerXp: s.sdk.getSkillXp('Prayer') ?? 0, pendingXp: prayerPending(), bigBones: stock[BIG_BONES] ?? 0 })
            : 0;
        return Math.max(opts.dragonBonesMin ?? 0, prayer > 0 ? prayer + reservedBones() : 0);
    };
    const bonesNeeded = (extra = 0) => Math.max(0, bonesTarget() - (stock[DRAGON_BONES_ID] ?? 0) - extra);
    const bonesShort = (extra = 0) => bonesNeeded(extra) > 0;
    if (opts.prayerBones) console.log('RANGED_DRAGONS_PRAYER_BONES ' + JSON.stringify({ target: bonesTarget(), owned: stock[DRAGON_BONES_ID] ?? 0, bigBones: stock[BIG_BONES] ?? 0 }));
    while ((currentXp() < targetXp || bonesShort()) && tripSummaries.length < opts.maxTrips && !stop()) {
        const remaining = opts.cap - (s.tick() - start);
        if (remaining < 400) break;

        let tripMinArrows = bonesShort() || opts.explicitKillsPerTrip || opts.keepAllHides
            ? opts.minArrows
            : campMinArrows(opts.minArrows, targetXp - currentXp());
        let arrowChain = selectBlueArrowChain(stock, opts.arrow, tripMinArrows);
        let arrow = arrowChain[0];
        // pray-finish gets the bones still short. A stop here failed a row whose Ranged was 99 (live HaggisAgain plan-49), and
        // a refill for 4 bones took live HaggisBTW 596 ticks. pray-finish itself runs with no quest Prayer XP to come: it refills.
        const bonesWait = !arrow && bonesCanWait({ targetReached: currentXp() >= targetXp, prayerBones: !!opts.prayerBones, dragonBones: stock[DRAGON_BONES_ID] ?? 0, dragonBonesMin: opts.dragonBonesMin ?? 0 });
        // A low shelf can sell less than a trip needs, so one refill can follow another.
        while (!arrow && !(bonesWait && prayerPending() > 0) && campMayRestock({ resumed: !!resume, trips: tripSummaries.length, restocks: emergencyArrowRestocks })) {
            emergencyArrowRestocks++;
            const restockPlan = planEmergencyDargaudArrowRestock({
                alchBows: campAlchBows(s, stock),
                stock,
                magicLevel: s.sdk.getSkill('Magic')?.baseLevel ?? 1,
                thievingLevel: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
                home: opts.home,
                reserve: envReserveCounts(),
                minArrows: tripMinArrows,
                targetXpShort: Math.max(targetXp - currentXp(), bonesNeeded() * BLUE_DRAGON_RANGED_XP),
                ironShelf,
            });
            if (!restockPlan || !await runEmergencyArrowRestock(restockPlan)) break;
            arrowChain = selectBlueArrowChain(stock, opts.arrow, tripMinArrows);
            arrow = arrowChain[0];
        }
        // The shelf is empty and the refills are used up: a short trip gives the XP of the arrows in hand, and the shelf fills.
        if (!arrow && !bonesWait) {
            arrowChain = selectBlueArrowChain(stock, opts.arrow, CAMP_KILL_ARROWS);
            arrow = arrowChain[0];
            if (arrow) {
                tripMinArrows = CAMP_KILL_ARROWS;
                emergencyArrowRestocks = 0;
                console.log('RANGED_DRAGONS_SHORT_TRIP ' + JSON.stringify({ arrows: sumCounts(arrowChain) }));
            }
        }
        if (!arrow) {
            bonesLater = bonesWait;
            if (bonesLater) console.log('RANGED_DRAGONS_BONES_LATER ' + JSON.stringify({ short: bonesNeeded() }));
            else failure = `out of usable arrows (<${tripMinArrows})`;
            break;
        }
        const extraArrows = arrowChain.slice(1);
        const tripNum = tripSummaries.length + 1;
        const resumeTrip = !!resume && tripSummaries.length === 0;
        const reserve = resumeTrip ? undefined : envReserveCounts();
        const canTele = canBlueTripTeleport(opts, stock, s.sdk.getSkill('Magic')?.baseLevel ?? 1, reserve);
        const effectiveReturn = canTele ? 'teleport' : 'walk';
        const arrowCount = extraArrows.length > 0
            ? Math.min(2000, arrow.count)
            : computeTripArrowWithdraw(arrow.count, tripMinArrows, 2000);
        const hidesNeeded = opts.keepAllHides || opts.explicitKillsPerTrip
            ? undefined
            : Math.max(0, 1 - (stock[BLUE_DRAGONHIDE_ID] ?? 0));
        const buryEnabled = shouldBuryExcessDragonBones(opts);
        const sharkLimit = blueTripFoodLimit(opts, effectiveReturn === 'teleport', buryEnabled);
        const foodItems = selectBlueDragonFood(stock, sharkLimit);
        const sharkCount = sumCounts(foodItems);
        const leastBones = Math.max(reservedBones(), opts.dragonBonesMin ?? 0);
        const keepBankedBones = Math.max(leastBones, opts.keepBones ?? 0);
        const tripKillsCap = buryEnabled
            ? Math.max(opts.killsPerTrip, 100)
            : !opts.explicitKillsPerTrip && !opts.keepAllHides
                ? Math.max(opts.killsPerTrip, 26)
                : opts.killsPerTrip;

        const extraWorn = selectBlueDragonExtraWorn(stock, {
            ranged: currentLevel(),
            defence: s.sdk.getSkill('Defence')?.baseLevel ?? 1,
        });

        const kit = buildBlueDragonTripKit({
            arrow,
            arrows: arrowCount,
            ...(extraArrows.length > 0 ? { extraArrows } : {}),
            sharks: sharkCount,
            home: opts.home,
            teleportRunes: effectiveReturn === 'teleport',
            ...(foodItems.length > 0 ? { foodItems } : {}),
            ...(extraWorn.length > 0 ? { extraWorn } : {}),
        });

        const flags = questFlags(s.client);
        const tbwtComplete = flags?.some(f => f.name === 'Tai Bwo Wannai Trio' && f.state === 'complete') === true;
        const prelootTbwtSpear = !resumeTrip && !tbwtComplete && TBWT_SPEARS.every(id => (stock[id] ?? 0) === 0);
        const prelootWatchtowerGuam = !resumeTrip && !watchtowerDone() && (stock[UNIDENTIFIED_GUAM_ID] ?? 0) === 0 && (stock[GUAM_LEAF_ID] ?? 0) === 0;
        const eadgarComplete = flags?.some(f => f.name === "Eadgar's Ruse" && f.state === 'complete') === true;
        const prelootEadgarRanarr = !resumeTrip && !eadgarComplete && [UNIDENTIFIED_RANARR_ID, RANARR_WEED_ID, RANARR_POTION_UNF_ID].every(id => (stock[id] ?? 0) === 0);

        let campRes: Awaited<ReturnType<typeof campBlueDragonKills>> | undefined;
        let crowd: string[] = [];
        // A dragon that another player shoots takes no hit of ours, and each wait in game costs every open board. The rest
        // needs a kit that a rerun resumes with (campResumeArrow) and a goal that more than the current dragon must pay.
        // It starts when the waits of this session have cost as much as the relog (relog-cost.ts): the crowd can leave first.
        const crowdRest = (waited: number): boolean => {
            if (!mayRest || !relogBeatsWait(waited) || targetXp - currentXp() < 2 * BLUE_DRAGON_RANGED_XP) return false;
            const live = isLiveWorld(accountServer(s.name)), practice = live || resume ? 0 : opts.practiceCrowd ?? 0;
            if (!live && !practice) return false;
            const st = s.sdk.getState(), others = campCrowd(st, st?.player?.name ?? s.name, practice);
            if (!others.length || !campResumeArrow(opts, st?.player, s.sdk.getInventory(), s.sdk.getEquipment(), s.sdk.getSkill('Hitpoints')?.level ?? 0)) return false;
            mayRest = nextWait(`${s.name}:blue-dragons`, CAMP_RESTS) > 0;
            if (mayRest) crowd = others;
            return mayRest;
        };
        const trip = await combatTrip(
            s,
            'blue',
            async tripStop => {
                // Bones picked up on this trip count toward the Prayer goal before they are banked.
                const packBones0 = heldCount(s, DRAGON_BONES_ID);
                const goalMet = () => currentXp() >= targetXp && !bonesShort(heldCount(s, DRAGON_BONES_ID) - packBones0);
                const hides0 = heldCount(s, BLUE_DRAGONHIDE_ID);
                const bonesInHand = () => !!opts.afterBones && campHasItsBones({
                    bones: (stock[DRAGON_BONES_ID] ?? 0) + heldCount(s, DRAGON_BONES_ID) - packBones0, keep: keepBankedBones,
                    hides: heldCount(s, BLUE_DRAGONHIDE_ID) - hides0, hidesNeeded: hidesNeeded ?? 0,
                });
                campRes = await campBlueDragonKills(s, {
                    kills: tripKillsCap,
                    perKillCap: Math.min(2500, Math.max(400, opts.tripCap - 350)),
                    stop: () => tripStop() || stop() || goalMet() || bonesInHand(),
                    hardStop: () => tripStop() || stop(),
                    ...(bonesShort() || opts.explicitKillsPerTrip || opts.keepAllHides ? {} : { targetXp }),
                    ...(hidesNeeded !== undefined ? { hidesNeeded } : {}),
                    safe: BLUE_DRAGON_MULTI_SAFE,
                    buryExcessBones: buryEnabled,
                    bankedBones: stock[DRAGON_BONES_ID] ?? 0,
                    bankFood: sumCounts(selectBlueDragonFood(stock, Infinity)) - sharkCount,
                    keepBankedBones,
                    leastBones,
                    prelootTbwtSpear,
                    prelootWatchtowerGuam,
                    prelootEadgarRanarr,
                    ...(resumeTrip ? {} : { bankedHerbs: stock }),
                    ...(arrowChain.length > 1 ? { arrowChain: arrowChain.map(a => a.id) } : {}),
                    crowdRest,
                });
                if (huntAfterBones && bonesInHand() && campRes.ok && !campRes.rests && !goalMet() && !tripStop() && !stop()) {
                    campRes = await withHunt(s, campRes, arrowChain.map(a => a.id), arrows => huntAfterBones(s, {
                        stop: () => tripStop() || stop(), done: () => currentXp() >= targetXp, xpShort: () => targetXp - currentXp(), arrows,
                    }));
                }
                return campRes;
            },
            {
                cap: Math.min(opts.tripCap, remaining),
                stop,
                kit,
                home: opts.home,
                returnBy: effectiveReturn,
                safe: BLUE_DRAGON_MULTI_SAFE,
                ...(resumeTrip ? { resumeAtSafe: true } : {}),
                stay: () => !!campRes?.rests,
            },
        );

        const tripKills = campRes?.kills ?? 0;
        const tripBonesBuried = campRes?.bonesBuried ?? 0;
        const tripBones = Math.max(0, campRes?.drops[DRAGON_BONES_ID] ?? 0);
        const tripHides = campRes?.drops[BLUE_DRAGONHIDE_ID] ?? 0;
        const herbs = HERB_CLEAN_SPECS.reduce((n, h) => n + (campRes?.drops[h.dirty] ?? 0), 0);
        if (herbs > 0) console.log('RANGED_DRAGONS_HERBS ' + JSON.stringify({ trip: tripNum, herbs, kills: campRes?.kills ?? 0 }));
        const tripAmmoUsed = campRes?.ammoUsed ?? 0;
        kills += tripKills;
        bonesBanked += tripBones;
        bonesBuried += tripBonesBuried;
        hidesBanked += tripHides;
        arrowsSpent += tripAmmoUsed;

        const summary: BlueDragonTripSummary = {
            trip: tripNum,
            ok: trip.ok,
            kills: tripKills,
            arrowId: arrow.id,
            ammoUsed: tripAmmoUsed,
            arrowsRecovered: campRes?.arrowsRecovered ?? 0,
            bones: tripBones,
            ...(tripBonesBuried > 0 ? { bonesBuried: tripBonesBuried } : {}),
            hides: tripHides,
            xpGain: campRes?.xpGain ?? 0,
            level: currentLevel(),
            ticks: trip.ticks,
            failure: trip.failure,
        };
        tripSummaries.push(summary);
        emergencyArrowRestocks = 0; // MAX_EMERGENCY_ARROW_RESTOCKS counts the refills between two trips.
        console.log('RANGED_DRAGONS_TRIP ' + JSON.stringify(summary));
        if (campRes?.rests && !trip.failure) {
            console.log('RANGED_DRAGONS_CROWD_REST ' + JSON.stringify({ others: crowd, xpShort: targetXp - currentXp() }));
            rested.add(s.name);
            failure = campRestText(crowd);
            break;
        }

        if (!trip.ok && !(tripFailureContinues(trip, summary.xpGain) && trip.final && trip.assets.length === 0)) {
            failure = trip.failure || 'blue dragon trip failed';
            break;
        }
        if (trip.final) stock = trip.final;
        else {
            await ensureHomeBank();
            stock = combineStock(s.sdk.getState()?.bank.items ?? [], s.sdk.getInventory(), s.sdk.getEquipment());
            await s.bot.closeBank();
        }
    }

    const finalLevel = currentLevel();
    const xpGain = currentXp() - startXp;
    const ticks = s.tick() - start;
    const bonesLeft = !bonesLater && bonesShort();
    const ok = !failure && finalLevel >= opts.targetLevel && currentXp() >= targetXp && !bonesLeft;
    return {
        ok,
        startLevel,
        level: finalLevel,
        targetLevel: opts.targetLevel,
        xpGain,
        trips: tripSummaries.length,
        kills,
        bonesBanked,
        ...(bonesBuried > 0 ? { bonesBuried } : {}),
        hidesBanked,
        arrowsSpent,
        ticks,
        failure: failure || (ok ? '' : bonesLeft && currentXp() >= targetXp ? `stopped short of Prayer 99 dragon bones (${stock[DRAGON_BONES_ID] ?? 0}/${bonesTarget()})` : `stopped at Ranged ${finalLevel}/${opts.targetLevel}`),
        tripSummaries,
    };
}

export async function runRangedDragonsCli(
    argv: readonly string[] = process.argv.slice(2),
    env: Record<string, string | undefined> = process.env,
    huntAfterBones?: HuntAfterBones,
): Promise<void> {
    const [account, ...rest] = argv;
    if (!account) throw Error('Usage: bun scripts/route/ranged-dragons.ts <account> [targetLevel=99]');
    const opts = parseRangedDragonsOptions(rest, env);
    let stopped = false;
    const onSig = () => { stopped = true; };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);
    const s = await openBot(account);
    try {
        const result = await runRangedDragons(s, { ...opts, stop: () => stopped }, huntAfterBones);
        console.log('RANGED_DRAGONS_RESULT ' + JSON.stringify(result));
        await finish(
            [s],
            result.ok,
            `ranged-dragons ranged=${result.startLevel}->${result.level} target=${result.targetLevel} trips=${result.trips} kills=${result.kills} xpGain=${result.xpGain} bones=${result.bonesBanked} hides=${result.hidesBanked} ammoUsed=${result.arrowsSpent} ticks=${result.ticks}${result.failure ? ` fail=${result.failure}` : ''}`,
        );
    } finally {
        process.off('SIGINT', onSig);
        process.off('SIGTERM', onSig);
    }
}
