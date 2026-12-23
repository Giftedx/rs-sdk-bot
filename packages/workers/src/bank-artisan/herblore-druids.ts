// Strict Ironman Herblore loop: Chaos Druids (Ardougne tower / Yanille dungeon / Taverley) + strict secondaries
// (Edgeville red spiders' eggs, Hill Giant limpwurts, Rimmington snape grass, Taverley blue dragon scales, unicorn
// horns) + optional Wizards' Guild Yanille vial spawns + 5/tick identifying and potion brewing.
import { bankLeftThisTick, bankShut, ensureBankOpen, leaveBank } from '../../../core/src/bank-trip';
import { accountOf, borrowedFrom, finish, getWorld, openBot } from '../../../core/src/bot';
import { depositPack } from '../../../core/src/deposit';
import { accountServer } from '../../../core/src/quest-complete';
import { isShopItemDrained, markShopItemDrained } from '../../../core/src/shop-memory';
import { questFlags } from '../../../core/src/quest-status';
import type { ShopBuyConfig } from '../market/types';
import { componentId } from '../../../core/src/logout';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../../core/src/loot';
import { nativeTeleport } from '../../../core/src/magic-data';
import { PROTECT, guardAttackSentAt, protectSessionPrayer } from '../../../core/src/prayer-guard';
import { postDelayActionInTick } from '../../../core/src/sustain';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { unwrapGuarded } from '../../../core/src/worker-execution';
import { goTo } from '../../../core/src/walk';
import { coldTripScope, type ColdTrip } from '../../../core/src/route-plan';
import { levelForXp, xpForLevel } from '../../../core/src/xp-curve';
import {
    attackNpcNonBlocking,
    createCombatSwingTracker,
    equipBatchFastOrBot,
    isInputDelayed,
    pickupFastOrBot,
    weaveCooldownTick,
} from '../combat/tick-combat';
import { combatEntryNoFood, combatFoodHeld, createYanilleTravel, inYanilleDungeon, runGenericCombatSession, withdrawCombatFood } from '../combat/melee-gather';
import { createEdgevilleTravel, fleetNames } from '../combat/survivability';
import { reconcileCombatLoadout } from '../combat/gear';
import { ARDY_DRUID_STAND, ardyDruidRoomWalk, pickpocketProfiles, runPickpockets } from '../gather/thieving';
import { depositItemsBatchFast, hasDirectChannel, tryDirectBankOpen, trySingleTickBankTurnaround, withdrawItemsBatchFast } from './burst';
import { decantInventoryPotions, waypointChain } from './herblore';
import { walkCloseBank } from './magic';
import {
    BREW_XP_25X,
    GRINDABLE_SECONDARIES,
    HERB_CLEAN_SPECS,
    PESTLE_AND_MORTAR,
    PVP_DECANT_FAMILIES,
    RECIPES,
    effectiveSecondaryCount,
    selectStrictBrewCandidate,
    type BrewRecipe,
    type DecantFamily,
    type Stock,
} from './herblore-recipes';
import type { Session } from './types';
import { countById } from '../../../core/src/inventory-count';
import {
    attachDruidContestMeter,
    censusAfterTrip,
    chooseContestAwareSite,
    DRUID_SITE_BOUNDS,
    expectedTicksPerHerb,
    forceContested,
    formatSiteSwitch,
    isSiteContested,
    parseDruidSiteList,
    formatDruidTrip,
    rememberSiteDanger,
    rememberSiteTrip,
    shouldLeaveContestedSite,
    SITE_TRIP_TICKS,
    TRIP_END_MIN_SITE_TICKS,
    type SiteCensus,
    type SiteMemory,
} from './druid-site-contest';
import { liveDruidSiteCensus } from './druid-site-census';
import {
    goutweedReplenishPlan, goutweedSupplyFaladorRunes, goutweedSupplyVarrockRunes, goutweedTripsRemaining, goutweedTripWant,
    hasFaladorTeleportRunes, MAX_GOUTWEED_RUNE_RESTOCKS, runGoutweedTrip,
    type GoutweedTripDeps,
} from './goutweed';
import {
    EDGEVILLE_GATE_NORTH,
    classifyDruidRefusal,
    druidRefusalStep,
    druidTripEggDistance,
    edgevilleReentryStep,
    eggsInDruidTrip,
    targetInputClash,
    ARDY_PICK_LOCK_TICKS,
    messageCursor,
    pickLockOutcome,
    type DruidRefusal,
    type PickLockOutcome,
} from './druid-loop-steps';
import { liveSiteMemoryFile, loadSiteMemory, storeSiteTrip } from './druid-site-memory-store';

export const VIAL_WATER_ID = 227;
export const VIAL_EMPTY_ID = 229;
export const LOCKPICK_ID = 1523;
export const RED_SPIDERS_EGGS_ID = 223;
export const LIMPWURT_ROOT_ID = 225;
export const SNAPE_GRASS_ID = 231;
export const UNICORN_HORN_ID = 237;
export const BLUE_DRAGON_SCALE_ID = 243;

export const DRUID_HERB_IDS: readonly number[] = HERB_CLEAN_SPECS.map(h => h.dirty);
export const DRUID_LOOT_IDS: ReadonlySet<number> = new Set([
    ...DRUID_HERB_IDS,
    VIAL_WATER_ID,
    SNAPE_GRASS_ID,
    563, // lawrune
    561, // naturerune
    556, // airrune
    557, // earthrune
]);
export const DRUID_STACK_IDS: ReadonlySet<number> = new Set([563, 561, 556, 557]);

export const HIGH_HERB_RESERVE_FOR_34: ReadonlySet<number> = new Set([
    207, 257, // ranarr
    209, 259, // irit
    211, 261, // avantoe
    213, 263, // kwuarm
    215, 265, // cadantine
    217, 267, // dwarfweed
    219, 269, // torstol
    2485, 2481, // lantadyme
]);

export const ARDY_NORTH_BANK = { x: 2616, z: 3332, level: 0 } as const;
export const YANILLE_BANK = { x: 2612, z: 3093, level: 0 } as const;
export const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 } as const;
export const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;

export const WIZARDS_GUILD_VIALS = {
    eastApproach: { x: 2598, z: 3088, level: 0 },
    insideEast: { x: 2594, z: 3088, level: 0 },
    outsideWest: { x: 2583, z: 3088, level: 0 },
    insideWest: { x: 2586, z: 3088, level: 0 },
    doorIds: [1600, 1601] as readonly number[],
    stairsUp0: { id: 1722, x: 2590, z: 3089, level: 0 },
    stairsUp1: { id: 1722, x: 2590, z: 3084, level: 1 },
    stairsDown2: { id: 1723, x: 2590, z: 3085, level: 2 },
    stairsDown1: { id: 1723, x: 2590, z: 3090, level: 1 },
    spawns: [
        { x: 2587, z: 3090, level: 2 },
        { x: 2588, z: 3090, level: 2 },
    ] as const,
    sink: { id: 874, x: 2566, z: 3093, level: 0 },
    sinkStand: { x: 2566, z: 3094, level: 0 },
} as const;

export const EDGEVILLE_EGG_SPAWNS: readonly { x: number; z: number }[] = [
    { x: 3118, z: 9948 },
    { x: 3119, z: 9949 },
    { x: 3117, z: 9951 },
    { x: 3126, z: 9958 },
    { x: 3128, z: 9956 },
    { x: 3129, z: 9954 },
];

export const RIMMINGTON_SNAPE_SPAWNS: readonly { x: number; z: number }[] = [
    { x: 2906, z: 3297 },
    { x: 2907, z: 3295 },
    { x: 2917, z: 3274 },
];

export const MELEE_WEAPONS: readonly number[] = [4587, 1305, 1333, 1434, 1215, 1289, 1287, 1359, 35, 1303, 1329, 2402, 3097, 1325, 1353, 667, 1323, 1321, 1277];
const GOOD_MELEE_WEAPONS = new Set([4587, 1305, 1333, 1434, 1215, 1289, 1287, 1359]);
const YANILLE_LOW_HERB_IDS = new Set([201, 203]);
const TWO_HANDED_WEAPONS = new Set([3097]);
const STAFF_OF_WATER_ID = 1383;
const STAFF_OF_EARTH_ID = 1385;
const ADAMANT_SWORD_ID = 1287;
const SPLASH_OR_NON_WEAPONS = new Set([278, 1381, 1383, 1385, 1387, 1391, 1393, 1395, 1397, 1399, 1401, 1403, 1405, 1407, 1409]);
const SPLASH_ARMOUR_IDS = new Set([1153, 1115, 1067, 1191]);
const MELEE_GEAR_BONUSES: readonly { slot: number; ids: readonly number[] }[] = [
    { slot: 10, ids: [3105] }, // Climbing boots (+2 str)
    { slot: 9, ids: [1495] }, // Klank's gauntlets (+2 str, +2 atk)
    { slot: 2, ids: [1478, 589] }, // Amulet of accuracy / Gnome amulet
];
const HERB_CLEAN_BY_DIRTY = new Map(HERB_CLEAN_SPECS.map(h => [h.dirty, h]));
const HERB_CLEAN_DROP_JUNK = new Set([249, 251]);
const TARROMIN_CLEAN_ID = 253;
const TARROMIN_DIRTY_ID = 203;
const TARROMIN_RESERVE_MIN = 2;

/** Select junk clean herbs to drop while keeping up to `keepTarget` Tarromin (`253`/`203`) across bank + pack for mortton. */
export function cleanDropJunkItems<T extends { id: number }>(
    inv: readonly T[],
    bankedTarromin = 0,
    keepTarget = TARROMIN_RESERVE_MIN,
): T[] {
    const heldDirty = inv.filter(i => i.id === TARROMIN_DIRTY_ID).length;
    let keepClean = Math.max(0, keepTarget - bankedTarromin - heldDirty);
    const out: T[] = [];
    for (const item of inv) {
        if (HERB_CLEAN_DROP_JUNK.has(item.id)) {
            out.push(item);
        } else if (item.id === TARROMIN_CLEAN_ID) {
            if (keepClean > 0) keepClean--;
            else out.push(item);
        }
    }
    return out;
}

/** Keep one input free for combat. Only drop herbs already clean in the observed inventory. */
export function planDruidCooldownPackActions(
    inv: readonly { id: number; slot: number }[],
    opts: { curXp: number; targetXp: number; dropJunk: boolean; bankedTarromin: number },
) {
    const cleanSlots: number[] = [];
    const level = levelForXp(opts.curXp);
    let xp = opts.curXp;
    for (const item of inv) {
        if (cleanSlots.length === 4 || xp >= opts.targetXp) break;
        const spec = HERB_CLEAN_BY_DIRTY.get(item.id);
        if (!spec || spec.level > level) continue;
        cleanSlots.push(item.slot);
        xp += spec.xp25;
    }
    const dropSlots = opts.dropJunk && inv.length >= 18 && xp < opts.targetXp
        ? cleanDropJunkItems(inv, opts.bankedTarromin).slice(0, 4 - cleanSlots.length).map(item => item.slot)
        : [];
    return { cleanSlots, dropSlots };
}

const UNLOCK_SPARE_FOODS = [1985, 2309, 1895, 333, 329, 1891, 379];
const UNLOCK_KEEP_IDS = new Set([205, 255, 207, 257, VIAL_WATER_ID, 97, RED_SPIDERS_EGGS_ID]);
const RANARR_KEEP_IDS = new Set([207, 257]);
const UNLOCK_LOOT_IDS = new Set([...DRUID_HERB_IDS, VIAL_WATER_ID, 563, 561, 556]);
const UNLOCK_LAW_ONLY_IDS = new Set([563, 207, 257]);

/** Filter Edgeville 34-unlock ground loot so dropped or un-cleanable high-level herbs never cause a drop/pickup loop. */
export function shouldLootEdgevilleUnlockItem(
    id: number,
    opts: {
        herbloreLevel: number;
        xpDone: boolean;
        totalTarromin: number;
        droppedLootIds: ReadonlySet<number>;
    },
): boolean {
    if (opts.droppedLootIds.has(id) && id !== 563 && !RANARR_KEEP_IDS.has(id)) return false;
    if (opts.xpDone) {
        if (UNLOCK_LAW_ONLY_IDS.has(id)) return true;
        return opts.totalTarromin < TARROMIN_RESERVE_MIN && id === TARROMIN_DIRTY_ID;
    }
    if (!UNLOCK_LOOT_IDS.has(id)) return false;
    const cleanSpec = HERB_CLEAN_BY_DIRTY.get(id);
    if (cleanSpec && cleanSpec.level > opts.herbloreLevel && !RANARR_KEEP_IDS.has(id)) {
        return false;
    }
    return true;
}
const FOODS = [385, 373, 379, 329, 333, 1891];
export const TELEPORT_RUNES = {
    watchtower: [
        { id: 557, count: 2 },
        { id: 563, count: 2 },
    ],
    falador: [
        { id: 556, count: 3 },
        { id: 555, count: 1 },
        { id: 563, count: 1 },
    ],
    camelot: [
        { id: 556, count: 5 },
        { id: 563, count: 1 },
    ],
    varrock: [
        { id: 556, count: 3 },
        { id: 554, count: 1 },
        { id: 563, count: 1 },
    ],
} as const;

export function pickBestMeleeWeapon(stock: Stock, wornWeaponId?: number): number | undefined {
    return MELEE_WEAPONS.find(id => (stock[id] ?? 0) > 0 || wornWeaponId === id);
}

export type DruidSite = 'yanille' | 'ardougne' | 'taverley' | 'edgeville';
export type SecondarySourceKind = 'eggs' | 'limpwurt' | 'snape' | 'scales' | 'unicorn';

export type StrictHerbloreAction =
    | { kind: 'done' }
    | { kind: 'identify'; dirtyIds: number[] }
    | { kind: 'grind'; rawId: number; secId: number; count: number }
    | { kind: 'brew'; recipe: BrewRecipe; max?: number }
    | { kind: 'gather_vials'; want: number }
    | { kind: 'gather_secondary'; secId: number; method: SecondarySourceKind; want: number }
    | { kind: 'gather_druids'; site: DruidSite };

export type HerbloreDruidsOptions = {
    targetLevel: number;
    cap: number;
    site?: DruidSite;
    // Two or more sites in order (DRUID_SITE=yanille,taverley or auto): the run measures each trip's contention and
    // moves to the site with the fewest expected ticks a herb (druid-site-contest.ts). `site` is the first of them.
    sites?: DruidSite[];
    // Practice only (DRUID_CONTEST_FORCE=<site>): the meter counts that site as crowded, so a bench with no other
    // player runs the switch path.
    forceContestSite?: DruidSite;
    // Other players at each site of `sites` in the world-feed census before the login (liveDruidSiteCensus): the rate
    // of a site with no measured rate (expectedTicksPerHerb).
    siteCensus?: SiteCensus['others'];
    useWizardsVials: boolean;
    shopSupplies?: boolean;
    // HERB_SOURCE=goutweed: herbs from the Troll Stronghold storeroom crate and Sanfew's swap (goutweed.ts) in place of
    // the druid trips. Needs Eadgar's Ruse and the trip's runes in the bank.
    herbSource?: 'druids' | 'goutweed';
    reserveHighHerbsFor34: boolean;
    dropGuams: boolean;
    maxDruidTrips: number;
    // SLAYER_STRENGTH=<n>: super strength potions to own for the Slayer row (planSlayerStrength).
    slayerStrength?: number;
    rootCamp?: RootCamp;
    stop?: () => boolean;
};

/** The hobgoblins around the Rimmington snape grass: a snape trip kills them for limpwurt roots. */
export type RootCamp = {
    spot: { x: number; z: number; level: number };
    box: { minX: number; maxX: number; minZ: number; maxZ: number };
    /** Other players at the camp, or null with no answer. */
    others: () => Promise<number | null>;
};

export type HerbloreDruidsResult = {
    ok: boolean;
    startLevel: number;
    level: number;
    targetLevel: number;
    xpGain: number;
    identified: number;
    brewed: number;
    druidTrips: number;
    vialsPicked: number;
    vialsFilled: number;
    secondariesGathered: number;
    ticks: number;
    failure: string;
};

export type WizardsVialsResult = {
    ok: boolean;
    vialsEmptyPicked: number;
    vialsWaterBanked: number;
    ticks: number;
    ticksPerVial: number;
    failure: string;
};

export function chooseDruidSite(o: {
    agility: number;
    thieving: number;
    hasLockpick: boolean;
    canFetchLockpick?: boolean;
    preferred?: DruidSite;
}): DruidSite {
    if (o.preferred === 'yanille') return 'yanille';
    if (o.preferred === 'ardougne') return 'ardougne';
    if (o.preferred === 'taverley') return 'taverley';
    if (o.preferred === 'edgeville') return 'edgeville';
    if (o.agility >= 57 && o.thieving >= 82 && (o.hasLockpick || o.canFetchLockpick)) return 'yanille';
    if (o.thieving >= 46) return 'ardougne';
    return 'taverley';
}

/**
 * True when the stock holds the kit of the blue dragon scale gather (taverley_scales in melee-gather.ts): an
 * anti-dragon shield (1540) and the dusty key (1590). Without it the gather fails before the walk.
 */
export function hasScalesKit(stock: Stock): boolean {
    return (stock[1540] ?? 0) > 0 && (stock[1590] ?? 0) > 0;
}

export function cleanableDirtyIds(level: number, stock: Stock): number[] {
    return HERB_CLEAN_SPECS
        .filter(h => h.level <= level && (stock[h.dirty] ?? 0) > 0)
        .map(h => h.dirty);
}

// Estimated ticks per secondary item from route telemetry: snape/eggs/limpwurt/scales (~25-45t) far outperform Edgeville unicorns (~113t).
const SECONDARY_TICKS_EST: Readonly<Record<SecondarySourceKind, number>> = {
    eggs: 25,
    snape: 28,
    scales: 40,
    limpwurt: 100,
    unicorn: 115,
};
const SECONDARY_GATHER_PREFS: readonly {
    recipeKey: string;
    secId: number;
    method: SecondarySourceKind;
    requiresPestle?: boolean;
}[] = [
    { recipeKey: 'restore', secId: RED_SPIDERS_EGGS_ID, method: 'eggs' },
    { recipeKey: 'strength', secId: LIMPWURT_ROOT_ID, method: 'limpwurt' },
    { recipeKey: 'super_str', secId: LIMPWURT_ROOT_ID, method: 'limpwurt' },
    { recipeKey: 'prayer', secId: SNAPE_GRASS_ID, method: 'snape' },
    { recipeKey: 'fishing', secId: SNAPE_GRASS_ID, method: 'snape' },
    { recipeKey: 'weapon_poison', secId: 241, method: 'scales', requiresPestle: true },
    { recipeKey: 'antifire', secId: 241, method: 'scales', requiresPestle: true },
    { recipeKey: 'super_antipoison', secId: 235, method: 'unicorn', requiresPestle: true },
    { recipeKey: 'antipoison', secId: 235, method: 'unicorn', requiresPestle: true },
];

export function planStrictHerbloreAction(ctx: {
    level: number;
    xp: number;
    targetXp: number;
    stock: Stock;
    magic: number;
    agility: number;
    thieving: number;
    hasLockpick: boolean;
    useWizardsVials: boolean;
    reserveHighHerbsFor34?: boolean;
    preferredSite?: DruidSite;
}): StrictHerbloreAction {
    if (ctx.xp >= ctx.targetXp) return { kind: 'done' };

    const dirtyIds = cleanableDirtyIds(ctx.level, ctx.stock);
    if (dirtyIds.length > 0) return { kind: 'identify', dirtyIds };

    const exclude = ctx.reserveHighHerbsFor34
        ? new Set<string>(['prayer', 'super_attack', 'super_antipoison', 'fishing', 'super_str', 'weapon_poison', 'super_def', 'antifire', 'ranging', 'magic'])
        : undefined;

    const hasPestle = (ctx.stock[PESTLE_AND_MORTAR] ?? 0) > 0;
    if (hasPestle) {
        for (const [secStr, spec] of Object.entries(GRINDABLE_SECONDARIES)) {
            const secId = Number(secStr);
            const rawCount = ctx.stock[spec.raw] ?? 0;
            if (rawCount <= 0) continue;
            const matchingBase = Object.values(RECIPES).some(
                r => r.level <= ctx.level
                    && r.sec === secId
                    && !exclude?.has(r.key)
                    && ((ctx.stock[r.unf] ?? 0) > 0 || ((ctx.stock[r.clean] ?? 0) > 0 && (ctx.stock[VIAL_WATER_ID] ?? 0) > 0)),
            );
            if (matchingBase) return { kind: 'grind', rawId: spec.raw, secId, count: Math.min(27, rawCount) };
        }
    }

    const brew = selectStrictBrewCandidate(ctx.level, ctx.stock, exclude ? { excludeKeys: exclude } : {});
    if (brew) return { kind: 'brew', recipe: brew };

    const vials = ctx.stock[VIAL_WATER_ID] ?? 0;
    if (vials > 0) {
        // Prioritize highest-XP strict recipe waiting only for its secondary while vials + clean herbs exist.
        const candidates = SECONDARY_GATHER_PREFS
            .map(p => ({ pref: p, rec: RECIPES[p.recipeKey]! }))
            .filter(({ pref, rec }) =>
                rec
                && rec.level <= ctx.level
                && !exclude?.has(rec.key)
                && (!ctx.reserveHighHerbsFor34 || pref.method === 'eggs')
                && (ctx.targetXp - ctx.xp < 15_000 || (pref.method !== 'unicorn' && pref.method !== 'limpwurt'))
                && (pref.method !== 'scales' || hasScalesKit(ctx.stock))
                && (!pref.requiresPestle || hasPestle),
            )
            .sort((a, b) =>
                ((BREW_XP_25X[b.rec.key] ?? 0) / SECONDARY_TICKS_EST[b.pref.method])
                - ((BREW_XP_25X[a.rec.key] ?? 0) / SECONDARY_TICKS_EST[a.pref.method]),
            );
        const seenSec = new Set<number>();
        for (const { pref, rec } of candidates) {
            if (seenSec.has(rec.sec)) continue;
            seenSec.add(rec.sec);
            // Aggregate recipes that share one secondary (kwuarm+lantadyme -> dragon scale dust, ranarr+avantoe -> snape grass)
            // so split herb stacks trigger secondary gathering once their combined shortfall reaches the batch threshold.
            const group = candidates.filter(c => c.rec.sec === rec.sec);
            const sumUnf = group.reduce((n, c) => n + (ctx.stock[c.rec.unf] ?? 0), 0);
            const sumClean = group.reduce((n, c) => n + (ctx.stock[c.rec.clean] ?? 0), 0);
            const availBase = sumUnf + Math.min(sumClean, vials);
            const availSec = effectiveSecondaryCount(rec.sec, ctx.stock);
            const shortfall = availBase - availSec;
            if (shortfall > 0 && availBase > 0) {
                let leftToBrew = shortfall;
                let leftVials = vials;
                let brewGain = 0;
                for (const { rec: r } of group) {
                    if (leftToBrew <= 0) break;
                    const unf = ctx.stock[r.unf] ?? 0;
                    const clean = Math.min(ctx.stock[r.clean] ?? 0, leftVials);
                    const use = Math.min(leftToBrew, unf + clean);
                    const useClean = Math.max(0, use - unf);
                    leftVials -= useClean;
                    leftToBrew -= use;
                    brewGain += use * (BREW_XP_25X[r.key] ?? 0);
                }
                if ((pref.method === 'unicorn' || pref.method === 'limpwurt') && ctx.level >= 50) continue;
                if (shortfall >= 3 || ctx.xp + brewGain >= ctx.targetXp) {
                    return {
                        kind: 'gather_secondary',
                        secId: pref.method === 'scales' ? BLUE_DRAGON_SCALE_ID : pref.method === 'unicorn' ? UNICORN_HORN_ID : pref.secId,
                        method: pref.method,
                        want: Math.min(27, shortfall),
                    };
                }
            }
        }
    }

    if (ctx.useWizardsVials && ctx.magic >= 66 && vials === 0) {
        const readyRecipes = Object.values(RECIPES).filter(r => r.level <= ctx.level && !exclude?.has(r.key));
        const herbsReadyWithSec = readyRecipes.reduce(
            (sum, r) => sum + Math.min(ctx.stock[r.clean] ?? 0, effectiveSecondaryCount(r.sec, ctx.stock)),
            0,
        );
        // Even a single vial can finish the row. Count each herb and secondary
        // once when checking whether one bank load can cover the remaining XP.
        const remaining = ctx.targetXp - ctx.xp;
        if (herbsReadyWithSec > 0 && remaining < 45_000
            && readyStockBrewXp(ctx.level, { ...ctx.stock, [VIAL_WATER_ID]: 28 }, exclude) >= remaining) {
            return { kind: 'gather_vials', want: vialsNeededForTargetXp(ctx.level, ctx.stock, remaining, exclude) };
        }
        if (herbsReadyWithSec >= 6 && remaining >= 45_000) {
            return { kind: 'gather_vials', want: Math.min(28, herbsReadyWithSec) };
        }
    }

    if (ctx.useWizardsVials && ctx.magic >= 66 && ctx.targetXp - ctx.xp >= 45_000) {
        const candidates = SECONDARY_GATHER_PREFS
            .map(p => ({ pref: p, rec: RECIPES[p.recipeKey]! }))
            .filter(({ pref, rec }) =>
                rec
                && rec.level <= ctx.level
                && !exclude?.has(rec.key)
                && (BREW_XP_25X[rec.key] ?? 0) >= 1562
                && pref.method !== 'unicorn'
                && pref.method !== 'limpwurt'
                && (pref.method !== 'scales' || hasScalesKit(ctx.stock))
                && (!pref.requiresPestle || hasPestle),
            )
            .sort((a, b) =>
                ((BREW_XP_25X[b.rec.key] ?? 0) / SECONDARY_TICKS_EST[b.pref.method])
                - ((BREW_XP_25X[a.rec.key] ?? 0) / SECONDARY_TICKS_EST[a.pref.method]),
            );
        const seenSec = new Set<number>();
        for (const { pref, rec } of candidates) {
            if (seenSec.has(rec.sec)) continue;
            seenSec.add(rec.sec);
            const group = candidates.filter(c => c.rec.sec === rec.sec);
            const availClean = group.reduce((n, c) => n + (ctx.stock[c.rec.unf] ?? 0) + (ctx.stock[c.rec.clean] ?? 0), 0);
            const availSec = effectiveSecondaryCount(rec.sec, ctx.stock);
            const shortfall = availClean - availSec;
            if (shortfall >= 6) {
                return {
                    kind: 'gather_secondary',
                    secId: pref.method === 'scales' ? BLUE_DRAGON_SCALE_ID : pref.method === 'unicorn' ? UNICORN_HORN_ID : pref.secId,
                    method: pref.method,
                    want: Math.min(27, shortfall),
                };
            }
        }
    }

    return {
        kind: 'gather_druids',
        site: chooseDruidSite({
            agility: ctx.agility,
            thieving: ctx.thieving,
            hasLockpick: ctx.hasLockpick,
            canFetchLockpick: ctx.thieving >= 82,
            preferred: ctx.preferredSite,
        }),
    };
}

const SUPER_STRENGTH_DOSES: readonly (readonly [id: number, doses: number])[] = [[2440, 4], [157, 3], [159, 2], [161, 1]];
/** A trip looks for roots at most twice. After that the kwuarm without a root goes to weapon poison. */
const ROOT_HUNTS = 2;
const ROOT_HUNT_MIN_HP = 50;
/** Below this Herblore XP the stage can end before the next snape trip, so no kwuarm waits for a root. */
const ROOT_HUNT_MIN_XP = 40_000;
/** Kwuarm comes at about one for each 17,000 XP of the goutweed stage; this is the cautious rate. */
const XP_PER_KWUARM = 25_000;
/** The hunt ends after this many ticks for each root it wants: 104 alone and 221 with three other players. */
const ROOT_TICKS_CAP = 180;
/** With three other players a root costs about what one potion saves in the Slayer row. */
const ROOT_CAMP_MAX_OTHERS = 2;

export const rootCampOpen = (others: number | null): boolean => (others ?? 0) <= ROOT_CAMP_MAX_OTHERS;

/**
 * The split of the kwuarm between super strength for the Slayer row and weapon poison. Owned potions, roots and kwuarm
 * count, so a restart makes only the rest. `hold` is the kwuarm that weapon poison must leave, `brew` the potions that
 * the stock makes now, `vials` the potions that lack only water, and `roots` the limpwurt roots that the next snape trip hunts.
 */
export function planSlayerStrength(o: {
    goal: number;
    slayerXp: number;
    level: number;
    stock: Stock;
    remXp: number;
    hunts: number;
}): { hold: number; brew: number; vials: number; roots: number } {
    const rec = RECIPES.super_str!;
    const own = (id: number) => o.stock[id] ?? 0;
    const potions = Math.floor(SUPER_STRENGTH_DOSES.reduce((n, [id, doses]) => n + own(id) * doses, 0) / 3);
    const need = o.goal - potions;
    if (need <= 0 || o.level < rec.level || o.slayerXp >= xpForLevel(99)) return { hold: 0, brew: 0, vials: 0, roots: 0 };
    const base = own(rec.unf) + own(rec.clean);
    const kwuarm = base + own(rec.dirty);
    const huntable = o.hunts > 0 && o.remXp >= ROOT_HUNT_MIN_XP;
    const short = Math.min(need, kwuarm + Math.floor(o.remXp / XP_PER_KWUARM)) - own(rec.sec);
    const roots = huntable && short >= 3 ? short : 0;
    const paired = Math.min(need, own(rec.sec), base);
    const brew = Math.min(paired, own(rec.unf) + own(VIAL_WATER_ID));
    return { hold: Math.min(need, kwuarm, own(rec.sec) + roots), brew, vials: paired - brew, roots };
}

/** The stock without the kwuarm that waits for super strength. Grimy kwuarm stays: the plan identifies it first. */
export function stockWithoutHeldKwuarm(stock: Stock, hold: number): Stock {
    if (hold <= 0) return stock;
    const { clean, unf } = RECIPES.super_str!;
    const fromClean = Math.min(hold, stock[clean] ?? 0);
    return { ...stock, [clean]: (stock[clean] ?? 0) - fromClean, [unf]: Math.max(0, (stock[unf] ?? 0) - (hold - fromClean)) };
}

const SECONDARY_EST_XP: Readonly<Record<SecondarySourceKind, number>> = {
    scales: 3437.5,
    snape: 2187.5,
    eggs: 1562.5,
    limpwurt: 1250,
    unicorn: 937.5,
};

/**
 * Compute ready Herblore XP already craftable from current bank + inventory stock (cleanable herbs + existing
 * clean/unfinished potions paired with available vials and secondaries, highest-XP recipes first).
 */
export function readyStockBrewXp(level: number, stock: Stock, excludeKeys?: ReadonlySet<string>): number {
    const cleanPool: Record<number, number> = {};
    let total = 0;
    for (const h of HERB_CLEAN_SPECS) {
        const cleanQty = stock[h.clean] ?? 0;
        let dirtyQty = 0;
        if (h.level <= level) {
            dirtyQty = stock[h.dirty] ?? 0;
            total += dirtyQty * h.xp25;
        }
        cleanPool[h.clean] = cleanQty + dirtyQty;
    }
    let vials = stock[VIAL_WATER_ID] ?? 0;
    const secLeft = new Map<number, number>();
    const recipes = Object.values(RECIPES)
        .filter(r => r.level <= level && !excludeKeys?.has(r.key))
        .sort((a, b) => (BREW_XP_25X[b.key] ?? 0) - (BREW_XP_25X[a.key] ?? 0));
    for (const r of recipes) {
        if (!secLeft.has(r.sec)) secLeft.set(r.sec, effectiveSecondaryCount(r.sec, stock));
        const secAvail = secLeft.get(r.sec)!;
        if (secAvail <= 0) continue;
        const fromUnf = Math.min(stock[r.unf] ?? 0, secAvail);
        const remSecAfterUnf = secAvail - fromUnf;
        const cleanAvail = cleanPool[r.clean] ?? 0;
        const fromClean = Math.min(cleanAvail, vials, remSecAfterUnf);
        const brewed = fromUnf + fromClean;
        if (brewed <= 0) continue;
        total += brewed * (BREW_XP_25X[r.key] ?? 0);
        vials -= fromClean;
        cleanPool[r.clean] = cleanAvail - fromClean;
        secLeft.set(r.sec, remSecAfterUnf - fromClean);
    }
    return total;
}

const GOUTWEED_SECONDARY_DROP_PCT: Readonly<Record<SecondarySourceKind, number>> = {
    scales: 14,   // kwuarm + lantadyme = 14/128 (10.9%) + safety margin
    snape: 20,    // ranarr + avantoe = 21/128 (16.4%) + safety margin
    eggs: 20,     // harralander = 20/128 (15.6%) + safety margin
    limpwurt: 20,
    unicorn: 20,
};

/**
 * Cap a secondary or vial batch so finishing segments (< 40k XP remaining, or < 90k XP on goutweed runs where
 * future herb drop shares are bounded) never over-gather past targetXp.
 */
export function capSecondaryBatchToTargetXp(
    method: SecondarySourceKind,
    want: number,
    remXp: number,
    readyXp: number,
    opts?: { herbSource?: 'druids' | 'goutweed'; maxSlots?: number },
): number {
    const baseCap = method === 'scales' ? 21 : 27;
    const maxCap = opts?.maxSlots !== undefined ? Math.min(baseCap, Math.max(1, opts.maxSlots)) : baseCap;
    const needXp = Math.max(0, remXp - readyXp);
    let goutweedCap = maxCap;
    if (opts?.herbSource === 'goutweed' && remXp < 90_000) {
        const futureHerbs = Math.ceil(needXp / 1100);
        const expectedFuture = Math.ceil((futureHerbs * GOUTWEED_SECONDARY_DROP_PCT[method]) / 100) + 2;
        goutweedCap = Math.min(maxCap, Math.max(1, want) + expectedFuture);
    }
    if (remXp >= 40_000) return goutweedCap;
    if (needXp <= 0) return Math.min(goutweedCap, Math.max(1, want));
    const maxForGoal = Math.max(1, Math.ceil(needXp / SECONDARY_EST_XP[method]));
    if (remXp < 15_000) return Math.min(goutweedCap, maxForGoal, Math.max(1, want));
    const floorMin = method === 'scales' ? 14 : 6;
    return Math.min(goutweedCap, maxForGoal, Math.max(want, Math.min(floorMin, maxForGoal)));
}

/**
 * Return the minimum water vials to gather in Wizards' Guild to reach `remXp` from owned clean herbs + secondaries.
 */
export function vialsNeededForTargetXp(level: number, stock: Stock, remXp: number, excludeKeys?: ReadonlySet<string>): number {
    if (remXp >= 40_000) return 28;
    const secLeft = new Map<number, number>();
    const cleanPool: Record<number, number> = {};
    for (const h of HERB_CLEAN_SPECS) cleanPool[h.clean] = stock[h.clean] ?? 0;
    const recipes = Object.values(RECIPES)
        .filter(r => r.level <= level && !excludeKeys?.has(r.key))
        .sort((a, b) => (BREW_XP_25X[b.key] ?? 0) - (BREW_XP_25X[a.key] ?? 0));
    let leftXp = remXp;
    let vials = 0;
    for (const r of recipes) {
        if (leftXp <= 0) break;
        if (!secLeft.has(r.sec)) secLeft.set(r.sec, effectiveSecondaryCount(r.sec, stock));
        const secAvail = secLeft.get(r.sec)!;
        const cleanAvail = cleanPool[r.clean] ?? 0;
        const canPair = Math.min(cleanAvail, secAvail);
        if (canPair <= 0) continue;
        const xpEach = BREW_XP_25X[r.key] ?? 0;
        const take = xpEach > 0 ? Math.min(canPair, Math.ceil(leftXp / xpEach)) : 0;
        vials += take;
        leftXp -= take * xpEach;
        cleanPool[r.clean] = cleanAvail - take;
        secLeft.set(r.sec, secAvail - take);
    }
    if (leftXp > 0) vials += Math.ceil(leftXp / 2000);
    return Math.min(28, Math.max(1, vials));
}

/**
 * After a snape-grass or blue-dragon-scale gather (both bank at Falador west), return the other one when owned herbs
 * already lack at least 6 of it (the planner's vial-independent threshold), unless ready stock already covers `remXp`.
 */
export function faladorChainedSecondary(
    done: SecondarySourceKind,
    level: number,
    stock: Stock,
    remXp?: number,
): { method: SecondarySourceKind; want: number } | null {
    const other: SecondarySourceKind | null = done === 'snape' ? 'scales' : done === 'scales' ? 'snape' : null;
    if (!other || (other === 'scales' && !hasScalesKit(stock))) return null;
    if (remXp !== undefined && readyStockBrewXp(level, stock) >= remXp) return null;
    const hasPestle = (stock[PESTLE_AND_MORTAR] ?? 0) > 0;
    // Recipes that share a secondary (ranarr and avantoe both take snape grass) draw on one pile.
    const demand = new Map<number, number>();
    for (const pref of SECONDARY_GATHER_PREFS) {
        if (pref.method !== other || (pref.requiresPestle && !hasPestle)) continue;
        const rec = RECIPES[pref.recipeKey];
        if (!rec || rec.level > level) continue;
        demand.set(rec.sec, (demand.get(rec.sec) ?? 0) + (stock[rec.unf] ?? 0) + (stock[rec.clean] ?? 0));
    }
    let best = 0;
    let usableHerbsWithVials = 0;
    const vialsAfterDone = (() => {
        if (remXp === undefined || remXp >= 40_000) return Infinity;
        let vialsLeft = stock[VIAL_WATER_ID] ?? 0;
        const secLeft = new Map<number, number>();
        const donePrefs = SECONDARY_GATHER_PREFS
            .filter(pref => pref.method === done && (!pref.requiresPestle || hasPestle))
            .map(pref => RECIPES[pref.recipeKey])
            .filter((rec): rec is BrewRecipe => !!rec && rec.level <= level)
            .sort((a, b) => (BREW_XP_25X[b.key] ?? 0) - (BREW_XP_25X[a.key] ?? 0));
        for (const rec of donePrefs) {
            if (!secLeft.has(rec.sec)) secLeft.set(rec.sec, effectiveSecondaryCount(rec.sec, stock));
            const availSec = secLeft.get(rec.sec)!;
            const fromUnf = Math.min(stock[rec.unf] ?? 0, availSec);
            const fromClean = Math.min(stock[rec.clean] ?? 0, vialsLeft, availSec - fromUnf);
            vialsLeft -= fromClean;
            secLeft.set(rec.sec, availSec - fromUnf - fromClean);
        }
        return vialsLeft;
    })();
    for (const [sec, herbs] of demand) best = Math.max(best, herbs - effectiveSecondaryCount(sec, stock));
    if (best < 6) return null;
    if (remXp !== undefined) {
        if (remXp < 40_000) {
            let cleanForOther = 0;
            let unfForOther = 0;
            for (const pref of SECONDARY_GATHER_PREFS) {
                if (pref.method !== other || (pref.requiresPestle && !hasPestle)) continue;
                const rec = RECIPES[pref.recipeKey];
                if (!rec || rec.level > level) continue;
                cleanForOther += stock[rec.clean] ?? 0;
                unfForOther += stock[rec.unf] ?? 0;
            }
            usableHerbsWithVials = unfForOther + Math.min(cleanForOther, vialsAfterDone);
            if (usableHerbsWithVials < 3) return null;
        }
        const needXp = Math.max(0, remXp - readyStockBrewXp(level, stock));
        const maxForGoal = Math.max(1, Math.ceil(needXp / SECONDARY_EST_XP[other]));
        const capped = remXp < 40_000 ? Math.min(27, best, maxForGoal, usableHerbsWithVials) : Math.min(27, best, maxForGoal);
        if (remXp < 40_000 && capped < 3) return null;
        return { method: other, want: capped };
    }
    return { method: other, want: Math.min(27, best) };
}

export function parseHerbloreDruidsOptions(
    args: readonly string[],
    baseEnv: Record<string, string | undefined> = process.env,
): HerbloreDruidsOptions {
    const env = { ...baseEnv };
    const pos: string[] = [];
    for (const a of args) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(a);
        if (m) env[m[1]!] = m[2]!;
        else pos.push(a);
    }
    const posTarget = pos[0] && /^\d+$/.test(pos[0]) ? Number(pos[0]) : undefined;
    const targetLevel = Number(posTarget ?? env.TARGET_LEVEL ?? 99);
    const cap = Number(env.CAP ?? 250_000);
    let siteList: DruidSite[] | undefined;
    let forced: DruidSite[] | undefined;
    try {
        siteList = parseDruidSiteList(env.DRUID_SITE);
        forced = parseDruidSiteList(env.DRUID_CONTEST_FORCE);
    } catch {
        throw Error('invalid herblore-druids options (target 4..99, cap >= 200, site yanille|ardougne|taverley|edgeville, a comma list of them, or auto)');
    }
    const siteRaw = siteList?.[0];
    const forceContestSite = forced?.length === 1 ? forced[0] : undefined;
    const useWizardsVials = env.WIZARDS_VIALS === '1';
    const reserveHighHerbsFor34 = env.RESERVE_HIGH_HERBS === '1' || targetLevel <= 34;
    const dropGuams = env.DROP_GUAMS === '1';
    const maxDruidTrips = Number(env.MAX_DRUID_TRIPS ?? 400);
    const slayerStrength = Number(env.SLAYER_STRENGTH ?? 0);
    if (!Number.isSafeInteger(slayerStrength) || slayerStrength < 0) throw Error('invalid herblore-druids options (SLAYER_STRENGTH is a potion count)');
    const herbSource = env.HERB_SOURCE === undefined || env.HERB_SOURCE === '' ? undefined : env.HERB_SOURCE;
    if (herbSource !== undefined && herbSource !== 'druids' && herbSource !== 'goutweed') throw Error('invalid herblore-druids options (HERB_SOURCE druids or goutweed)');
    if (
        !Number.isSafeInteger(targetLevel) || targetLevel < 4 || targetLevel > 99
        || !Number.isSafeInteger(cap) || cap < 200
        || !Number.isSafeInteger(maxDruidTrips) || maxDruidTrips < 1
        || (forced !== undefined && forced.length !== 1)
    ) {
        throw Error('invalid herblore-druids options (target 4..99, cap >= 200, site yanille|ardougne|taverley|edgeville, a comma list of them, or auto)');
    }
    return {
        targetLevel,
        cap,
        ...(siteRaw ? { site: siteRaw } : {}),
        ...(siteList && siteList.length > 1 ? { sites: siteList } : {}),
        ...(forceContestSite ? { forceContestSite } : {}),
        useWizardsVials,
        shopSupplies: env.HERB_SHOP_SUPPLIES === '1',
        ...(herbSource === 'goutweed' ? { herbSource } : {}),
        reserveHighHerbsFor34,
        dropGuams,
        maxDruidTrips,
        ...(slayerStrength > 0 ? { slayerStrength } : {}),
    };
}

/** CLI args for `runHerbloreDruidsCli`: prepend the script default target only when no explicit target exists. */
export function herbloreDruidsCliArgs(
    defaultTarget: number,
    rest: readonly string[],
    env: Record<string, string | undefined>,
): string[] {
    const explicit = rest.some(a => /^\d+$/.test(a) || a.startsWith('TARGET_LEVEL=')) || env.TARGET_LEVEL !== undefined;
    return explicit ? [...rest] : [String(defaultTarget), ...rest];
}

/** Empty vials to hold after the Yanille vial turnaround; 0 sends the run to the Wizards' Guild spawns. */
export function planEmptyVialWithdraw(bankEmpty: number, heldEmpty: number): number {
    return Math.min(28, Math.max(0, bankEmpty) + Math.max(0, heldEmpty));
}

/** True when a secondary gather produced nothing usable, so the Herblore run must stop. */
export function secondaryGatherProducedNothing(r: { ok: boolean; kills: number; itemsLooted: number }): boolean {
    return !r.ok && r.kills === 0 && r.itemsLooted === 0;
}

const DRUID_TRIP_FOOD = 2;
const DRUID_TRIP_FOOD_BELOW_HP = 40;
const DRUID_EAT_BELOW_HP = 20;
// Ticks before the druid room loop tries a pile again after one weave pickup (the same window as a failed loop pickup).
const DRUID_WEAVE_LOOT_RETRY_TICKS = 10;

/** Banked food to take on a Yanille druid trip, or undefined when the account needs none. */
export function yanilleTripFoodWithdraw<T extends { id: number; count: number }>(
    hp: number,
    heldFood: number,
    bankItems: readonly T[],
): { row: T; amount: number } | undefined {
    if (hp >= DRUID_TRIP_FOOD_BELOW_HP || heldFood >= DRUID_TRIP_FOOD) return undefined;
    const row = FOODS.map(id => bankItems.find(i => i.id === id && i.count > 0)).find(Boolean);
    return row ? { row, amount: Math.min(DRUID_TRIP_FOOD - heldFood, row.count) } : undefined;
}

// Prayer potion (1) to (4) and super restore (1) to (4). The trip takes the fewest doses, so the bank keeps whole potions.
export const DRUID_PRAYER_POTIONS = [143, 141, 139, 2434, 3030, 3028, 3026, 3024] as const;
/**
 * One prayer or super restore potion for the trip when prayer points are under half the Prayer level. The druid
 * guard drains prayer, and the trip bank step is the only place the row restores it.
 */
export function druidTripPrayerWithdraw<T extends { id: number; count: number }>(
    points: number,
    prayerLevel: number,
    bankItems: readonly T[],
): { row: T; amount: number } | undefined {
    if (!(prayerLevel > 0) || points * 2 >= prayerLevel) return undefined;
    const row = DRUID_PRAYER_POTIONS.map(id => bankItems.find(i => i.id === id && i.count > 0)).find(Boolean);
    return row ? { row, amount: 1 } : undefined;
}
/** The points one dose restores: prayer potion 7 + level/4, super restore 8 + level/4. */
export const druidPrayerDose = (id: number, prayerLevel: number) => (id >= 3024 ? 8 : 7) + Math.floor(prayerLevel / 4);
/** Whether to drink another dose of `id`: only when the whole dose fits under the Prayer level. */
export const druidDrinkPrayerDose = (id: number, points: number, prayerLevel: number) => points + druidPrayerDose(id, prayerLevel) <= prayerLevel;

/** Druid-room step at the current Hitpoints: keep fighting, eat the held food in `eatSlot`, or leave. */
export function druidLowHpStep(hp: number, inv: readonly { id: number; slot: number }[]): 'fight' | 'leave' | { eatSlot: number } {
    if (hp >= DRUID_EAT_BELOW_HP) return 'fight';
    const food = inv.find(i => FOODS.includes(i.id));
    return food ? { eatSlot: food.slot } : 'leave';
}

const held = (s: Session, id: number) =>
    countById(s.sdk.getInventory(), id);

/** Drinks the held prayer or super restore doses while a whole dose fits under the Prayer level. */
async function drinkDruidPrayer(s: Session, stop: () => boolean): Promise<void> {
    for (let sip = 0; sip < 4 && !stop(); sip++) {
        const prayer = s.sdk.getState()?.prayers;
        const item = s.sdk.getInventory().find(i => (DRUID_PRAYER_POTIONS as readonly number[]).includes(i.id));
        if (!prayer || !item || !druidDrinkPrayerDose(item.id, prayer.prayerPoints, prayer.prayerLevel)) return;
        const op = item.optionsWithIndex?.find(o => /^drink$/i.test(o.text));
        if (!op) return;
        const before = prayer.prayerPoints;
        if (hasDirectChannel(s)) {
            await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op.opIndex, reason: 'druid trip prayer dose' });
        } else {
            await s.sdk.sendUseItem(item.slot, op.opIndex);
        }
        if (!(await waitUntil(s, () => (s.sdk.getState()?.prayers.prayerPoints ?? 0) > before || stop(), { timeoutTicks: 4 }))) return;
    }
}

const CACHED_BANK_BY_SESSION = new WeakMap<object, Stock>();
const HERBLORE_BANKS = [ARDY_NORTH_BANK, YANILLE_BANK, EDGEVILLE_BANK, FALADOR_WEST_BANK] as const;

/** Surface z of a tile: a dungeon tile lies 6400 tiles north of the ground above it. */
export function surfaceZ(z: number): number {
    return z >= 6400 ? z - 6400 : z;
}

function nearestHerbloreBank(s: Session, fallback: { x: number; z: number; level: number }) {
    const p = s.sdk.getState()?.player;
    if (!p) return fallback;
    const z = surfaceZ(p.worldZ);
    return [...HERBLORE_BANKS].sort(
        (a, b) => (Math.abs(a.x - p.worldX) + Math.abs(a.z - z)) - (Math.abs(b.x - p.worldX) + Math.abs(b.z - z)),
    )[0]!;
}

/** True when the player stands in the Yanille druid room, behind the door that the walker does not route through. */
export function inYanilleDruidRoom(p: { worldX: number; worldZ: number } | null | undefined): boolean {
    const b = DRUID_SITE_BOUNDS.yanille;
    return !!p && p.worldX >= b.minX && p.worldX <= b.maxX && p.worldZ >= b.minZ && p.worldZ <= b.maxZ;
}

/** A run that starts in the Yanille town dungeon (a restart mid-trip: the druid room, the stairs cell or by the door)
 * walks out to the Yanille bank first. */
async function leaveYanilleDruidRoom(s: Session, stop: () => boolean): Promise<void> {
    const p = s.sdk.getState()?.player;
    if (!p || p.level !== 0 || !inYanilleDungeon(p.worldX, p.worldZ)) return;
    const travel = createYanilleTravel();
    const walker = await sessionWalker(s as any);
    const moveGround = async (x: number, z: number, tol = 2) => {
        const r = await walkPath(walker, [{ x, z, tol }], { maxTicks: 120 });
        const p = s.sdk.getState()?.player;
        return r.ok || (!!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= Math.max(tol, 3));
    };
    await travel.walk(s as any, 'yanille_druid', YANILLE_BANK, moveGround, stop, 3);
}

function captureOpenBank(s: Session): Stock {
    const out: Stock = {};
    const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
    for (const row of rows) {
        if (row.count > 0) out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    CACHED_BANK_BY_SESSION.set(s.sdk, out);
    return out;
}

function currentStock(s: Session): Stock {
    const out: Stock = {};
    const bankRows = s.sdk.getState()?.bank.isOpen
        ? Object.entries(captureOpenBank(s)).map(([id, count]) => ({ id: Number(id), count }))
        : Object.entries(CACHED_BANK_BY_SESSION.get(s.sdk) ?? {}).map(([id, count]) => ({ id: Number(id), count }));
    for (const row of [...bankRows, ...s.sdk.getInventory(), ...s.sdk.getEquipment()]) {
        if (row.count > 0) out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    return out;
}

// A long Taverley trip can fill half the pack with low-XP herbs that lack
// their secondaries. Near the finish even their identification XP can end it.
export function taverleySkipHerbs(stock: Stock, remaining: number, dropGuams: boolean): number[] {
    const skip: number[] = [];
    if (dropGuams || (remaining >= 15_000 && !effectiveSecondaryCount(RECIPES.attack!.sec, stock))) skip.push(RECIPES.attack!.dirty);
    if (remaining >= 15_000 && !effectiveSecondaryCount(RECIPES.antipoison!.sec, stock)) skip.push(RECIPES.antipoison!.dirty);
    return skip;
}

// A combat trip may have banked several loads outside the artisan worker.
// Read its latest bank observation in place of the departure snapshot.
export function druidTripReady(s: Pick<Session, 'sdk' | 'bankObservation'>, targetXp: number, exclude?: ReadonlySet<string>): boolean {
    const xp = s.sdk.getSkillXp('Herblore') ?? 0;
    if (targetXp - xp >= 45_000) return false;
    const bank = s.bankObservation?.()?.items;
    const stock: Stock = bank ? {} : { ...CACHED_BANK_BY_SESSION.get(s.sdk) };
    for (const item of [...(bank ?? []), ...s.sdk.getInventory()]) {
        if (item.count > 0) stock[item.id] = (stock[item.id] ?? 0) + item.count;
    }
    return xp + readyStockBrewXp(levelForXp(xp), stock, exclude) >= targetXp;
}

async function refreshBankStock(
    s: Session,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
): Promise<Stock> {
    await openBankAt(s, bankTile, 'refresh bank', stop);
    await depositPackFastOrBot(s, stop);
    captureOpenBank(s);
    await s.bot.closeBank();
    return currentStock(s);
}

export const SURFACE_TRAVEL_HUBS: readonly { x: number; z: number }[] = [
    { x: 2616, z: 3332 }, // Ardougne North Bank
    { x: 2679, z: 3437 }, // Seers/Hemenster road
    { x: 2727, z: 3492 }, // Seers' Village Bank
    { x: 2809, z: 3441 }, // Catherby Bank
    { x: 2895, z: 3445 }, // Taverley
    { x: 2946, z: 3368 }, // Falador West Bank
    { x: 3094, z: 3491 }, // Edgeville Bank
    { x: 2612, z: 3093 }, // Yanille Bank
];

export type TeleSpellKey = keyof typeof TELEPORT_RUNES;

export function chooseTeleportSpellForLeg(args: {
    to: { x: number; z: number; level: number };
    magic: number;
    stock: Stock;
    itwatchtower: number;
}): TeleSpellKey | null {
    const { to, magic, stock, itwatchtower } = args;
    const watchtowerAllowed = (itwatchtower === 0 && magic >= 58) || itwatchtower >= 13;
    const hasWater = (stock[555] ?? 0) >= 1 || (stock[STAFF_OF_WATER_ID] ?? 0) >= 1;
    const hasEarth = (stock[557] ?? 0) >= 2 || (stock[STAFF_OF_EARTH_ID] ?? 0) >= 1;
    if (to.x <= 2640 && to.z <= 3120) {
        if (magic >= 58 && watchtowerAllowed && hasEarth && (stock[563] ?? 0) >= 2) {
            return 'watchtower';
        }
        if (magic >= 25 && (stock[556] ?? 0) >= 3 && (stock[554] ?? 0) >= 1 && (stock[563] ?? 0) >= 1) {
            return 'varrock';
        }
        return null;
    }
    if (to.x >= 2850 && to.x <= 3040 && to.z >= 3250 && to.z <= 3460) {
        if (magic >= 37 && hasWater && (stock[556] ?? 0) >= 3 && (stock[563] ?? 0) >= 1) return 'falador';
        if (magic >= 45 && (stock[556] ?? 0) >= 5 && (stock[563] ?? 0) >= 1) return 'camelot';
        return null;
    }
    if (to.x >= 3050) {
        if (magic >= 25 && (stock[556] ?? 0) >= 3 && (stock[554] ?? 0) >= 1 && (stock[563] ?? 0) >= 1) return 'varrock';
    }
    return null;
}

async function teleportRunesForLeg(
    s: Session,
    from: { x: number; z: number; level: number },
    to: { x: number; z: number; level: number },
    stop: () => boolean,
): Promise<{ spell: TeleSpellKey; equipStaffId?: number } | null> {
    if (from.level !== 0 || to.level !== 0) return null;
    if (Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z)) <= 120) return null;
    const nearBank = HERBLORE_BANKS.find(b => Math.max(Math.abs(b.x - from.x), Math.abs(b.z - from.z)) <= 14);
    if (!nearBank && !s.sdk.getState()?.bank.isOpen) return null;
    const magic = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const stock = currentStock(s);
    const itwatchtower = Number(
        accountOf(s).questStages?.itwatchtower
        ?? (s.client as { questStages?: Record<string, number> } | undefined)?.questStages?.itwatchtower
        ?? 0,
    );
    const spell = chooseTeleportSpellForLeg({ to, magic, stock, itwatchtower });
    if (!spell) return null;
    const equipStaffId = spell === 'falador' && (stock[555] ?? 0) < 1 && (stock[STAFF_OF_WATER_ID] ?? 0) >= 1
        ? STAFF_OF_WATER_ID
        : spell === 'watchtower' && (stock[557] ?? 0) < 2 && (stock[STAFF_OF_EARTH_ID] ?? 0) >= 1
            ? STAFF_OF_EARTH_ID
            : undefined;
    const need: readonly { id: number; count: number }[] = equipStaffId === STAFF_OF_WATER_ID
        ? [{ id: 556, count: 3 }, { id: 563, count: 1 }, { id: STAFF_OF_WATER_ID, count: 1 }]
        : equipStaffId === STAFF_OF_EARTH_ID
            ? [{ id: 563, count: 2 }, { id: STAFF_OF_EARTH_ID, count: 1 }]
            : TELEPORT_RUNES[spell];
    const haveCount = (id: number) =>
        id === STAFF_OF_WATER_ID || id === STAFF_OF_EARTH_ID
            ? held(s, id) + (s.sdk.getEquipment().some(e => e.id === id) ? 1 : 0)
            : held(s, id);
    const missing = need.filter(r => haveCount(r.id) < r.count).map(r => ({ id: r.id, amount: r.count - haveCount(r.id) }));
    if (missing.length === 0) return { spell, equipStaffId };
    if (28 - s.sdk.getInventory().length < missing.length) return null;
    await openBankAt(s, nearBank!, 'teleport runes', stop);
    const bankRows = s.sdk.getState()?.bank.items ?? [];
    if (!missing.every(m => (bankRows.find(b => b.id === m.id)?.count ?? 0) >= m.amount)) {
        await s.bot.closeBank();
        return null;
    }
    if (hasDirectChannel(s)) {
        await withdrawItemsBatchFast(s, missing, { stop, timeoutTicks: 8 });
    } else {
        for (const m of missing) {
            const row = bankRows.find(b => b.id === m.id);
            if (row) await s.bot.withdrawItem(row, m.amount);
        }
    }
    captureOpenBank(s);
    await s.bot.closeBank();
    return need.every(r => haveCount(r.id) >= r.count) ? { spell, equipStaffId } : null;
}

async function walkToTile(
    s: Session,
    to: { x: number; z: number; level: number },
    label: string,
    stop: () => boolean,
    tol = 2,
    opts?: { noSpells?: boolean },
) {
    let p = s.sdk.getState()?.player;
    if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol) return;
    const telePlan = !opts?.noSpells && p ? await teleportRunesForLeg(s, { x: p.worldX, z: p.worldZ, level: p.level }, to, stop) : null;
    if (telePlan && hasDirectChannel(s)) {
        const prevWep = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
        if (telePlan.equipStaffId && prevWep !== telePlan.equipStaffId && held(s, telePlan.equipStaffId) > 0) {
            await equipBatchFastOrBot(s as any, [telePlan.equipStaffId], { stop, timeoutTicks: 6 });
        }
        const tele = nativeTeleport(telePlan.spell);
        const beforeX = p?.worldX ?? 0;
        const beforeZ = p?.worldZ ?? 0;
        if (s.sdk.getState()?.bank?.isOpen) {
            if (bankLeftThisTick(s)) await bankShut(s);
            else if (!(await walkCloseBank(s).catch(() => false))) {
                await leaveBank(s as any);
                await bankShut(s);
            }
        }
        await s.direct({ type: 'clickComponent', componentId: componentId(tele.component), reason: 'SDK' });
        await waitUntil(
            s,
            () => {
                const cur = s.sdk.getState()?.player;
                return stop() || (!!cur && (Math.abs(cur.worldX - beforeX) > 20 || Math.abs(cur.worldZ - beforeZ) > 20));
            },
            { timeoutTicks: 7 },
        );
        if (telePlan.equipStaffId && prevWep && prevWep !== telePlan.equipStaffId && held(s, prevWep) > 0) {
            await equipBatchFastOrBot(s as any, [prevWep], { stop, timeoutTicks: 6 });
        }
    }
    p = s.sdk.getState()?.player;
    if (p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol) return;
    const world = await getWorld();
    const acct = accountOf(s);
    const spansWolfMountain = !!p && ((p.worldX <= 2850 && to.x >= 2870) || (p.worldX >= 2870 && to.x <= 2850));
    const hubs = !telePlan && p && p.level === 0 && to.level === 0 && p.worldZ < 6400 && to.z < 6400
        && !spansWolfMountain
        && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) > 150
        ? waypointChain({ x: p.worldX, z: p.worldZ }, to, SURFACE_TRAVEL_HUBS, 150)
        : null;
    const legs = hubs && hubs.length > 0
        ? hubs.map((h, i) => ({ x: h.x, z: h.z, level: 0, tol: i === hubs.length - 1 ? tol : 4 }))
        : [{ ...to, tol }];
    const ac = new AbortController();
    const timer = setInterval(() => { if (stop()) ac.abort(); }, 200);
    try {
        for (const leg of legs) {
            if (stop()) break;
            const res = await goTo(
                s as any,
                world,
                { x: leg.x, z: leg.z, level: leg.level },
                acct,
                { legTimeoutTicks: 160, signal: ac.signal, ...(opts?.noSpells ? { noSpells: true } : {}) },
            );
            if (!res.ok) {
                const cur = s.sdk.getState()?.player;
                if (!cur || cur.level !== leg.level || Math.max(Math.abs(cur.worldX - leg.x), Math.abs(cur.worldZ - leg.z)) > Math.max(leg.tol, 5)) {
                    throw Error(`${label} walk failed: ${res.detail ?? res.reason}`);
                }
            }
        }
    } finally {
        clearInterval(timer);
    }
}

async function openBankAt(s: Session, bankTile: { x: number; z: number; level: number }, label: string, stop: () => boolean) {
    if (await tryDirectBankOpen(s, bankTile, { boundsRadius: 4, rangeRadius: 14, requireObservation: true, stop, timeoutTicks: 15 })) return;
    await walkToTile(s, bankTile, label, stop, 3);
    if (await tryDirectBankOpen(s, bankTile, { boundsRadius: 4, rangeRadius: 14, requireObservation: true, stop, timeoutTicks: 15 })) return;
    const res = await ensureBankOpen(s as any, { targetBank: bankTile, boundsRadius: 4, requireObservation: true });
    if (!res.ok) throw Error(`failed to open bank at ${label}`);
}

async function depositPackFastOrBot(s: Session, stop: () => boolean, keepIds: ReadonlySet<number> = new Set([995])): Promise<void> {
    const invIds = [...new Set(s.sdk.getInventory().filter(i => !keepIds.has(i.id)).map(i => i.id))];
    if (invIds.length > 0 && hasDirectChannel(s)) {
        const res = await depositItemsBatchFast(s, invIds.map(id => ({ id, amount: -1 })), { stop, timeoutTicks: 8 });
        if (res.ok && s.sdk.getInventory().every(i => keepIds.has(i.id))) return;
    }
    if (keepIds.size === 1 && keepIds.has(995)) {
        await depositPack(s);
        return;
    }
    for (const id of invIds) {
        if (stop()) break;
        const item = s.sdk.getInventory().find(i => i.id === id);
        if (item) await s.bot.depositItem(item, -1);
    }
}

const secondaryCombatBank = (method: SecondarySourceKind) => (method === 'scales' ? FALADOR_WEST_BANK : EDGEVILLE_BANK);

/**
 * A combat trip that starts at its own bank keeps the open bank for prepareSecondaryBank. closeBankForWalk does not wait
 * for the close, so without a walk the bank still reads open for a tick and the food withdraw goes to a closed bank
 * (hosted bench 51343526741 seed 9: Hitpoints 31 of 99, about 150 fish banked, `no food`).
 */
export function secondaryKeepsBankOpen(method: SecondarySourceKind, at: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    if (!at || method === 'eggs' || method === 'snape') return false;
    const bank = secondaryCombatBank(method);
    return at.level === bank.level && Math.max(Math.abs(at.worldX - bank.x), Math.abs(at.worldZ - bank.z)) <= 4;
}

export async function prepareSecondaryBank(
    s: Session, bank: { x: number; z: number; level: number }, target: string, stop: () => boolean,
): Promise<void> {
    // The combat guard checks the pack before its own bank trip. Goutweed can leave HP below the eat level.
    const refusal = () => {
        const hp = s.sdk.getSkill('Hitpoints');
        return combatEntryNoFood(target, hp?.level ?? 0, hp?.baseLevel ?? 0, combatFoodHeld(s.sdk.getInventory()), 1);
    };
    const deposit = held(s, STAFF_OF_WATER_ID) > 0;
    if (stop() || (!deposit && !refusal())) return;
    await openBankAt(s, bank, 'secondary supplies', stop);
    try {
        if (deposit && !stop()) await depositPackFastOrBot(s, stop);
        if (!stop() && refusal()) {
            await withdrawCombatFood(s, 1);
            const reason = refusal();
            if (reason) throw Error(reason);
        }
        captureOpenBank(s);
    } finally {
        await s.bot.closeBank();
    }
}

async function closeBankForWalk(s: Session): Promise<void> {
    if (hasDirectChannel(s) && (await walkCloseBank(s, { reserve: false }).catch(() => false))) return;
    await s.bot.closeBank();
}

async function batchSend5PerTick<T>(
    s: Session,
    items: readonly T[],
    stop: () => boolean,
    fn: (item: T) => Promise<unknown>,
): Promise<void> {
    for (let i = 0; i < items.length && !stop(); i += 5) {
        const chunk = items.slice(i, i + 5);
        await Promise.allSettled(chunk.map(fn));
        await waitTicks(s, 1);
    }
}

export async function identifyPackHerbs5PerTick(
    s: Session,
    dirtySet: ReadonlySet<number>,
    targetXp: number,
    stop: () => boolean,
    walkToward?: { x: number; z: number; level: number },
): Promise<number> {
    const herbs = s.sdk.getInventory().filter(i => dirtySet.has(i.id));
    if (herbs.length === 0 || stop() || (s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return 0;
    if (s.sdk.getState()?.bank.isOpen) await closeBankForWalk(s);
    const before = herbs.length;
    const pos = s.sdk.getState()?.player;
    const distToWalk = walkToward && pos && pos.level === walkToward.level
        ? Math.max(Math.abs(pos.worldX - walkToward.x), Math.abs(pos.worldZ - walkToward.z))
        : 0;
    // OpHeldHandler.clearPendingAction() preserves userPath, so identifying herbs while running toward the bank
    // (e.g. Falador Teleport landing -> Falador West Bank after Sanfew) costs zero extra ticks.
    if (walkToward && distToWalk > 2 && distToWalk <= 35 && hasDirectChannel(s)) {
        let idx = 0;
        const firstChunk = herbs.slice(0, 4);
        idx += firstChunk.length;
        await s.direct({ type: 'walkTo', x: walkToward.x, z: walkToward.z, running: true, reason: 'SDK' }).catch(() => undefined);
        await Promise.allSettled(firstChunk.map(item => {
            if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
            return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
        }));
        await waitTicks(s, 1);
        if (idx < herbs.length && !stop()) {
            await batchSend5PerTick(s, herbs.slice(idx), stop, item => {
                if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
                return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
            });
        }
    } else {
        await batchSend5PerTick(s, herbs, stop, item => {
            if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
            return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
        });
    }
    let after = s.sdk.getInventory().filter(i => dirtySet.has(i.id)).length;
    if (after === before && !stop()) {
        await waitTicks(s, 1);
        after = s.sdk.getInventory().filter(i => dirtySet.has(i.id)).length;
    }
    return Math.max(0, before - after);
}

async function identifyAtBank5PerTick(
    s: Session,
    dirtyIds: readonly number[],
    bankTile: { x: number; z: number; level: number },
    targetXp: number,
    stop: () => boolean,
    keepBankOpen = false,
): Promise<number> {
    let cleaned = 0;
    const dirtySet = new Set(dirtyIds);
    // Identify dirty herbs already in the inventory (e.g. straight from Sanfew's goutweed swap) while walking to
    // the bank so we never deposit unidentified herbs only to reopen the bank and withdraw them again.
    cleaned += await identifyPackHerbs5PerTick(s, dirtySet, targetXp, stop, bankTile);
    while (!stop() && (s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
        await openBankAt(s, bankTile, 'identify bank', stop);
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        const plan: { id: number; amount: number; name: string }[] = [];
        let remSlots = 28;
        for (const dirtyId of dirtyIds) {
            if (remSlots <= 0) break;
            const row = bankRows.find(i => i.id === dirtyId);
            if (!row || row.count <= 0) continue;
            const take = Math.min(remSlots, row.count);
            plan.push({ id: dirtyId, amount: take, name: row.name });
            remSlots -= take;
        }
        if (plan.length === 0) break;
        const prevInvIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
        const turnOk = hasDirectChannel(s)
            ? await trySingleTickBankTurnaround(s, {
                  depositIds: prevInvIds,
                  withdraws: plan.map((p, idx) => ({
                      id: p.id,
                      amount: p.amount,
                      fillAllIfFreeSlotsMatch: idx === plan.length - 1 && remSlots === 0,
                  })),
                  closeBank: true,
                  stop,
                  timeoutTicks: 8,
              })
            : 'fallback';
        if (turnOk !== 'ok') {
            await depositPackFastOrBot(s, stop);
            if (hasDirectChannel(s)) {
                const res = await withdrawItemsBatchFast(s, plan, { stop, timeoutTicks: 8 });
                if (!res.ok) break;
            } else {
                for (const p of plan) {
                    const row = s.sdk.getState()?.bank.items.find(i => i.id === p.id);
                    if (!row || !(await s.bot.withdrawItem(row, p.amount)).success) break;
                }
                if (!(await waitUntil(s, () => plan.every(p => held(s, p.id) >= p.amount) || stop(), { timeoutTicks: 8 }))) break;
            }
            await s.bot.closeBank();
        }
        const passCleaned = await identifyPackHerbs5PerTick(s, dirtySet, targetXp, stop);
        cleaned += passCleaned;
        if (passCleaned === 0) break;
    }
    if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return cleaned;
    await openBankAt(s, bankTile, 'identify deposit', stop);
    await depositPackFastOrBot(s, stop);
    captureOpenBank(s);
    if (!keepBankOpen) await s.bot.closeBank();
    return cleaned;
}

async function grindAtBank(
    s: Session,
    rawId: number,
    secId: number,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
    keepBankOpen = false,
): Promise<number> {
    let made = 0;
    const keepPestle = new Set<number>([PESTLE_AND_MORTAR]);
    while (!stop()) {
        await openBankAt(s, bankTile, 'grind bank', stop);
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        const hasPestle = held(s, PESTLE_AND_MORTAR) > 0;
        const pestleRow = bankRows.find(i => i.id === PESTLE_AND_MORTAR);
        const rawRow = bankRows.find(i => i.id === rawId);
        if ((!hasPestle && (!pestleRow || pestleRow.count <= 0)) || !rawRow || rawRow.count <= 0) break;
        const take = Math.min(27, rawRow.count);
        const depIds = [...new Set(s.sdk.getInventory().filter(i => !hasPestle || i.id !== PESTLE_AND_MORTAR).map(i => i.id))];
        const withdraws = [
            ...(hasPestle ? [] : [{ id: PESTLE_AND_MORTAR, amount: 1 }]),
            { id: rawId, amount: take, fillAllIfFreeSlotsMatch: take === 27 },
        ];
        const turnOk = hasDirectChannel(s)
            ? await trySingleTickBankTurnaround(s, {
                  depositIds: depIds,
                  withdraws,
                  closeBank: true,
                  stop,
                  timeoutTicks: 8,
              })
            : 'fallback';
        if (turnOk !== 'ok') {
            await depositPackFastOrBot(s, stop, hasPestle ? keepPestle : new Set());
            if (hasDirectChannel(s)) {
                const fastWithdraws = [
                    ...(hasPestle ? [] : [{ id: PESTLE_AND_MORTAR, amount: 1, name: pestleRow!.name }]),
                    { id: rawId, amount: take, name: rawRow.name },
                ];
                const res = await withdrawItemsBatchFast(s, fastWithdraws, { stop, timeoutTicks: 8 });
                if (!res.ok) break;
            } else {
                if (!hasPestle && !(await s.bot.withdrawItem(pestleRow!, 1)).success) break;
                if (!(await s.bot.withdrawItem(rawRow, take)).success) break;
                if (!(await waitUntil(s, () => held(s, PESTLE_AND_MORTAR) > 0 && held(s, rawId) > 0 || stop(), { timeoutTicks: 8 }))) break;
            }
            await s.bot.closeBank();
        }
        const pestle = s.sdk.getInventory().find(i => i.id === PESTLE_AND_MORTAR);
        const raws = s.sdk.getInventory().filter(i => i.id === rawId);
        if (!pestle || !raws.length) break;
        const before = held(s, secId);
        await batchSend5PerTick(s, raws, stop, r =>
            s.direct({ type: 'useItemOnItem', sourceSlot: pestle.slot, targetSlot: r.slot, reason: 'SDK' }),
        );
        if (held(s, secId) === before && !stop()) await waitTicks(s, 1);
        const delta = Math.max(0, held(s, secId) - before);
        made += delta;
        if (delta === 0) break;
    }
    await openBankAt(s, bankTile, 'grind deposit', stop);
    await depositPack(s);
    captureOpenBank(s);
    if (!keepBankOpen) await s.bot.closeBank();
    return made;
}

async function brewAtBank5PerTick(
    s: Session,
    recipe: BrewRecipe,
    bankTile: { x: number; z: number; level: number },
    targetXp: number,
    stop: () => boolean,
    keepBankOpen = false,
    max = Infinity,
): Promise<number> {
    let brewed = 0;
    while (!stop() && brewed < max && (s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
        await openBankAt(s, bankTile, 'brew bank', stop);
        if (!hasDirectChannel(s)) await depositPack(s);
        const stock = currentStock(s);
        const unfAvail = stock[recipe.unf] ?? 0;
        const cleanAvail = stock[recipe.clean] ?? 0;
        const vialAvail = stock[VIAL_WATER_ID] ?? 0;
        const secAvail = stock[recipe.sec] ?? 0;
        if (secAvail <= 0) break;

        if (unfAvail > 0) {
            const batch = Math.min(14, unfAvail, secAvail, max - brewed);
            const uRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.unf);
            const sRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.sec);
            if (!uRow || !sRow) break;
            const depIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
            const turn = hasDirectChannel(s)
                ? await trySingleTickBankTurnaround(s, {
                      depositIds: depIds,
                      withdraws: [
                          { id: recipe.unf, amount: batch },
                          { id: recipe.sec, amount: batch },
                      ],
                      closeBank: true,
                      stop,
                      timeoutTicks: 8,
                  })
                : 'fallback';
            if (turn !== 'ok') {
                await depositPackFastOrBot(s, stop);
                if (hasDirectChannel(s)) {
                    const res = await withdrawItemsBatchFast(s, [
                        { id: recipe.unf, amount: batch, name: uRow.name },
                        { id: recipe.sec, amount: batch, name: sRow.name },
                    ], { stop, timeoutTicks: 8 });
                    if (!res.ok) break;
                } else {
                    if (!(await s.bot.withdrawItem(uRow, batch)).success) break;
                    if (!(await s.bot.withdrawItem(sRow, batch)).success) break;
                    if (!(await waitUntil(s, () => held(s, recipe.unf) >= batch && held(s, recipe.sec) >= batch || stop(), { timeoutTicks: 8 }))) break;
                }
                await s.bot.closeBank();
            }
            const unfs = s.sdk.getInventory().filter(i => i.id === recipe.unf);
            const secs = s.sdk.getInventory().filter(i => i.id === recipe.sec);
            const pairs = unfs.slice(0, Math.min(unfs.length, secs.length)).map((u, idx) => ({ u, s: secs[idx]! }));
            const beforePot = held(s, recipe.pot);
            await batchSend5PerTick(s, pairs, stop, p => {
                if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
                return s.direct({ type: 'useItemOnItem', sourceSlot: p.u.slot, targetSlot: p.s.slot, reason: 'SDK' });
            });
            const made = Math.max(0, held(s, recipe.pot) - beforePot);
            brewed += made;
            if (made === 0) break;
            continue;
        }

        if (cleanAvail <= 0 || vialAvail <= 0) break;
        const batch = Math.min(9, cleanAvail, vialAvail, secAvail, max - brewed);
        if (batch <= 0) break;
        const cRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.clean);
        const vRow = s.sdk.getState()?.bank.items.find(i => i.id === VIAL_WATER_ID);
        const sRow = s.sdk.getState()?.bank.items.find(i => i.id === recipe.sec);
        if (!cRow || !vRow || !sRow) break;
        const depIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
        const turn3 = hasDirectChannel(s)
            ? await trySingleTickBankTurnaround(s, {
                  depositIds: depIds,
                  withdraws: [
                      { id: recipe.clean, amount: batch },
                      { id: VIAL_WATER_ID, amount: batch },
                      { id: recipe.sec, amount: batch },
                  ],
                  closeBank: true,
                  stop,
                  timeoutTicks: 8,
              })
            : 'fallback';
        if (turn3 !== 'ok') {
            await depositPackFastOrBot(s, stop);
            if (hasDirectChannel(s)) {
                const res = await withdrawItemsBatchFast(s, [
                    { id: recipe.clean, amount: batch, name: cRow.name },
                    { id: VIAL_WATER_ID, amount: batch, name: vRow.name },
                    { id: recipe.sec, amount: batch, name: sRow.name },
                ], { stop, timeoutTicks: 8 });
                if (!res.ok) break;
            } else {
                if (!(await s.bot.withdrawItem(cRow, batch)).success) break;
                if (!(await s.bot.withdrawItem(vRow, batch)).success) break;
                if (!(await s.bot.withdrawItem(sRow, batch)).success) break;
                if (!(await waitUntil(s, () => held(s, recipe.clean) >= batch && held(s, VIAL_WATER_ID) >= batch && held(s, recipe.sec) >= batch || stop(), { timeoutTicks: 8 }))) break;
            }
            await s.bot.closeBank();
        }

        const cleans = s.sdk.getInventory().filter(i => i.id === recipe.clean);
        const vials = s.sdk.getInventory().filter(i => i.id === VIAL_WATER_ID);
        const unfPairs = cleans.slice(0, Math.min(cleans.length, vials.length)).map((c, idx) => ({ c, v: vials[idx]! }));
        const beforeUnf = held(s, recipe.unf);
        await batchSend5PerTick(s, unfPairs, stop, p =>
            s.direct({ type: 'useItemOnItem', sourceSlot: p.c.slot, targetSlot: p.v.slot, reason: 'SDK' }),
        );
        await waitUntil(s, () => held(s, recipe.unf) - beforeUnf >= unfPairs.length || held(s, recipe.clean) === 0 || stop(), { timeoutTicks: 5 });

        const unfs = s.sdk.getInventory().filter(i => i.id === recipe.unf);
        const secs = s.sdk.getInventory().filter(i => i.id === recipe.sec);
        const finPairs = unfs.slice(0, Math.min(unfs.length, secs.length)).map((u, idx) => ({ u, s: secs[idx]! }));
        const beforePot = held(s, recipe.pot);
        await batchSend5PerTick(s, finPairs, stop, p => {
            if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
            return s.direct({ type: 'useItemOnItem', sourceSlot: p.u.slot, targetSlot: p.s.slot, reason: 'SDK' });
        });
        const made = Math.max(0, held(s, recipe.pot) - beforePot);
        brewed += made;
        if (made === 0) break;
    }
    await openBankAt(s, bankTile, 'brew deposit', stop);
    await depositPackFastOrBot(s, stop);
    captureOpenBank(s);
    if (!keepBankOpen) await s.bot.closeBank();
    return brewed;
}

async function openWizardsGuildDoor(s: Session, wantInside: boolean, stop: () => boolean): Promise<void> {
    const inside = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 0 && p.worldX >= 2585 && p.worldX <= 2596 && p.worldZ >= 3082 && p.worldZ <= 3094;
    };
    for (let i = 0; i < 8 && inside() !== wantInside && !stop(); i++) {
        const cur = s.sdk.getState()?.player;
        const door = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => WIZARDS_GUILD_VIALS.doorIds.includes(l.id) && l.level === 0 && l.optionsWithIndex.some(o => /^open$/i.test(o.text)))
            .sort((a, b) =>
                (Math.abs(a.x - (cur?.worldX ?? a.x)) + Math.abs(a.z - (cur?.worldZ ?? a.z)))
                - (Math.abs(b.x - (cur?.worldX ?? b.x)) + Math.abs(b.z - (cur?.worldZ ?? b.z))),
            )[0];
        if (door) {
            await s.bot.interactLoc(door, /^open$/i);
            if (await waitUntil(s, () => inside() === wantInside || stop(), { timeoutTicks: 8 })) return;
        }
        await waitTicks(s, 1);
    }
    if (inside() !== wantInside) throw Error(`Wizards' Guild door transition failed (wantInside=${wantInside})`);
}

async function climbGuildStairs(
    s: Session,
    locId: number,
    x: number,
    z: number,
    fromLevel: number,
    toLevel: number,
    optionRe: RegExp,
    stop: () => boolean,
): Promise<void> {
    const p = () => s.sdk.getState()?.player;
    if (p()?.level === toLevel) return;
    await walkToTile(s, { x, z, level: fromLevel }, `stairs ${locId}@${x},${z},${fromLevel}`, stop, 2);
    for (let i = 0; i < 6 && p()?.level !== toLevel && !stop(); i++) {
        const stairs = s.sdk.getState()?.nearbyLocs.find(l =>
            l.id === locId && l.level === fromLevel && Math.max(Math.abs(l.x - x), Math.abs(l.z - z)) <= 2,
        );
        if (!stairs) throw Error(`Wizards' Guild stairs ${locId} missing on floor ${fromLevel}`);
        await s.bot.interactLoc(stairs, optionRe);
        if (await waitUntil(s, () => p()?.level === toLevel || stop(), { timeoutTicks: 10 })) return;
    }
    if (p()?.level !== toLevel) throw Error(`Wizards' Guild stairs ${locId} did not move ${fromLevel}->${toLevel}`);
}

// Four 3-dose potions give three full potions and one empty vial. Only use
// complete groups so each round frees space without losing a dose.
const DRUID_DECANTS: readonly DecantFamily[] = [
    ...PVP_DECANT_FAMILIES.filter(f => f.key === 'prayer' || f.key === 'super_attack'),
    { key: 'restore', dose4: 2430, dose3: 127, dose2: 129, dose1: 131 },
    { key: 'fishing', dose4: 2438, dose3: 151, dose2: 153, dose1: 155 },
];

export function druidDecantLoad(stock: Stock, missing: number) {
    const load: { family: DecantFamily; amount: number }[] = [];
    let groups = Math.min(7, missing);
    for (const family of DRUID_DECANTS) {
        const take = Math.min(groups, Math.floor((stock[family.dose3] ?? 0) / 4));
        if (take <= 0) continue;
        load.push({ family, amount: take * 4 });
        groups -= take;
    }
    return load;
}

async function reuseDruidVials(s: Session, target: number, stop: () => boolean) {
    if (!hasDirectChannel(s)) return;
    // Called with the Yanille bank open. Bank the full bottles before taking
    // the empties to the sink. The guild spawns cover any unfilled slots.
    await depositPackFastOrBot(s, stop, new Set());
    for (let trip = 0; trip < 4 && !stop(); trip++) {
        const stock = captureOpenBank(s);
        const empty = stock[VIAL_EMPTY_ID] ?? 0;
        const load = druidDecantLoad(stock, target - empty);
        if (!load.length) break;
        const result = await withdrawItemsBatchFast(s, load.map(({ family, amount }) => ({
            id: family.dose3, amount, fillAllIfFreeSlotsMatch: amount === 28,
        })), { stop, timeoutTicks: 8 });
        if (result.ok) {
            await s.bot.closeBank();
            for (const { family } of load) {
                const doses = () => 4 * held(s, family.dose4) + 3 * held(s, family.dose3)
                    + 2 * held(s, family.dose2) + held(s, family.dose1);
                const before = doses();
                await decantInventoryPotions(s, family, stop);
                if (!stop() && doses() !== before) throw Error(`decant dose mismatch for ${family.key}`);
            }
            if (stop()) return;
            await openBankAt(s, YANILLE_BANK, 'decant deposit', stop);
        }
        await depositPackFastOrBot(s, stop, new Set());
        const recovered = (captureOpenBank(s)[VIAL_EMPTY_ID] ?? 0) - empty;
        console.log(`DRUID_DECANT recovered=${recovered} target=${target} tick=${s.tick()}`);
        if (recovered <= 0 || !result.ok) break;
    }
}

export async function gatherWizardsGuildVials(
    s: Session,
    o: { targetVials?: number; cap?: number; stop?: () => boolean; bankResult?: boolean; reusePotions?: boolean } = {},
): Promise<WizardsVialsResult> {
    const start = s.tick();
    const targetVials = Math.min(28, Math.max(1, o.targetVials ?? 10));
    const cap = o.cap ?? 6000;
    const stop = () => !!o.stop?.() || s.tick() - start >= cap;
    const magic = s.sdk.getSkill('Magic')?.baseLevel ?? s.sdk.getSkill('Magic')?.level ?? 1;
    if (magic < 66) {
        return { ok: false, vialsEmptyPicked: 0, vialsWaterBanked: 0, ticks: 0, ticksPerVial: 0, failure: `Magic ${magic} < 66 for Wizards' Guild` };
    }

    let picked = 0;
    let banked = 0;
    try {
        await openBankAt(s, YANILLE_BANK, 'Yanille bank vials start', stop);
        if (o.reusePotions) await reuseDruidVials(s, targetVials, stop);
        if (stop()) throw Error('stopped at Yanille vial bank');
        const emptyRow = s.sdk.getState()?.bank.items.find(i => i.id === VIAL_EMPTY_ID && i.count > 0);
        const wantEmpty = planEmptyVialWithdraw(emptyRow?.count ?? 0, held(s, VIAL_EMPTY_ID));
        if (wantEmpty > 0) {
            const depIds = [...new Set(s.sdk.getInventory().map(i => i.id))];
            const turnOk = hasDirectChannel(s)
                ? await trySingleTickBankTurnaround(s, {
                      depositIds: depIds,
                      withdraws: [{ id: VIAL_EMPTY_ID, amount: wantEmpty, fillAllIfFreeSlotsMatch: wantEmpty === 28 }],
                      closeBank: true,
                      stop,
                      timeoutTicks: 8,
                  })
                : 'fallback';
            if (turnOk !== 'ok') {
                await depositPackFastOrBot(s, stop, new Set([995, VIAL_EMPTY_ID]));
                const needEmpty = wantEmpty - held(s, VIAL_EMPTY_ID);
                if (needEmpty > 0 && emptyRow) {
                    if (hasDirectChannel(s)) {
                        await withdrawItemsBatchFast(s, [{ id: VIAL_EMPTY_ID, amount: needEmpty, name: emptyRow.name, fillAllIfFreeSlotsMatch: wantEmpty === 28 }], { stop, timeoutTicks: 8 });
                    } else {
                        await s.bot.withdrawItem(emptyRow, needEmpty);
                        await waitUntil(s, () => held(s, VIAL_EMPTY_ID) >= wantEmpty || stop(), { timeoutTicks: 8 });
                    }
                }
                await closeBankForWalk(s);
            }
        } else {
            await depositPackFastOrBot(s, stop);
            await closeBankForWalk(s);
        }

        const preGuildEmpty = held(s, VIAL_EMPTY_ID);
        if (preGuildEmpty < Math.min(targetVials, 6) && preGuildEmpty + held(s, VIAL_WATER_ID) < targetVials && s.sdk.getInventory().length < 28 && !stop()) {
            while (held(s, VIAL_EMPTY_ID) + held(s, VIAL_WATER_ID) < targetVials && s.sdk.getInventory().length < 28 && !stop()) {
                const cur = s.sdk.getState()?.player;
                if (!cur || cur.level === 0) {
                    await walkToTile(s, WIZARDS_GUILD_VIALS.eastApproach, 'Wizards Guild east door', stop, 2);
                    await openWizardsGuildDoor(s, true, stop);
                    await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsUp0.id, WIZARDS_GUILD_VIALS.stairsUp0.x, WIZARDS_GUILD_VIALS.stairsUp0.z, 0, 1, /climb-up/i, stop);
                    await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsUp1.id, WIZARDS_GUILD_VIALS.stairsUp1.x, WIZARDS_GUILD_VIALS.stairsUp1.z, 1, 2, /climb-up/i, stop);
                } else if (cur.level === 1) {
                    await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsUp1.id, WIZARDS_GUILD_VIALS.stairsUp1.x, WIZARDS_GUILD_VIALS.stairsUp1.z, 1, 2, /climb-up/i, stop);
                }

                const spawn = (s.sdk.getState()?.groundItems ?? []).find(g =>
                    g.id === VIAL_EMPTY_ID && canSessionLootGroundItem(s, g)
                    && WIZARDS_GUILD_VIALS.spawns.some(sp => Math.max(Math.abs(g.x - sp.x), Math.abs(g.z - sp.z)) <= 1),
                );
                if (spawn) {
                    const result = await pickupFastOrBot(s, spawn, { timeoutTicks: 8, stop });
                    picked += result.gained;
                    if (!result.gained && !stop()) await waitTicks(s, 1);
                } else {
                    // The druid loop accepts a partial pack once decanting or enough floor picks cover the round trip;
                    // never walk a 148-tick guild/sink loop for just 2 floor spawns when targetVials >= 6.
                    if (o.reusePotions && (preGuildEmpty > 0 || held(s, VIAL_EMPTY_ID) >= Math.min(targetVials, 6))) break;
                    const spot = WIZARDS_GUILD_VIALS.spawns[0];
                    await walkToTile(s, spot, 'vial spawn wait', stop, 1);
                    await waitUntil(s, () =>
                        stop() || (s.sdk.getState()?.groundItems ?? []).some(g => g.id === VIAL_EMPTY_ID && canSessionLootGroundItem(s, g) && Math.abs(g.x - 2587) <= 2 && Math.abs(g.z - 3090) <= 2),
                    { timeoutTicks: Math.min(110, Math.max(1, cap - (s.tick() - start))) });
                }
            }

            // Descend from floor 2 -> 0, exit west door directly toward Yanille sink 874, fill vials, bank at Yanille.
            await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsDown2.id, WIZARDS_GUILD_VIALS.stairsDown2.x, WIZARDS_GUILD_VIALS.stairsDown2.z, 2, 1, /climb-down/i, stop);
            await climbGuildStairs(s, WIZARDS_GUILD_VIALS.stairsDown1.id, WIZARDS_GUILD_VIALS.stairsDown1.x, WIZARDS_GUILD_VIALS.stairsDown1.z, 1, 0, /climb-down/i, stop);
            await walkToTile(s, WIZARDS_GUILD_VIALS.insideWest, 'Wizards Guild west exit', stop, 1);
            await openWizardsGuildDoor(s, false, stop);
        }

        if (held(s, VIAL_EMPTY_ID) > 0 && !stop()) {
            await walkToTile(s, WIZARDS_GUILD_VIALS.sinkStand, 'Yanille sink', stop, 0);
            while (held(s, VIAL_EMPTY_ID) > 0 && !stop()) {
                const vial = s.sdk.getInventory().find(i => i.id === VIAL_EMPTY_ID);
                const sink = s.sdk.getState()?.nearbyLocs.find(l => l.id === WIZARDS_GUILD_VIALS.sink.id || (/sink/i.test(l.name) && Math.abs(l.x - WIZARDS_GUILD_VIALS.sink.x) <= 2 && Math.abs(l.z - WIZARDS_GUILD_VIALS.sink.z) <= 2));
                if (!vial || !sink) break;
                const before = held(s, VIAL_WATER_ID);
                await s.sdk.sendUseItemOnLoc(vial.slot, sink.x, sink.z, sink.id);
                if (!(await waitUntil(s, () => held(s, VIAL_WATER_ID) > before || stop(), { timeoutTicks: 8 }))) break;
                // water_sources.rs2 ends fill_container_water with p_delay(0); wait 1 tick before next vial.
                await waitTicks(s, 1);
            }
        }

        const waterNow = held(s, VIAL_WATER_ID);
        if (o.bankResult !== false && waterNow > 0 && !stop()) {
            await openBankAt(s, YANILLE_BANK, 'Yanille bank vials deposit', stop);
            await depositPackFastOrBot(s, stop);
            captureOpenBank(s);
            await s.bot.closeBank();
            banked = waterNow;
        } else {
            banked = waterNow;
        }
        const ticks = s.tick() - start;
        const ok = banked >= targetVials;
        return {
            ok,
            vialsEmptyPicked: picked,
            vialsWaterBanked: banked,
            ticks,
            ticksPerVial: banked > 0 ? Number((ticks / banked).toFixed(2)) : 0,
            failure: ok ? '' : `collected ${banked}/${targetVials} vials`,
        };
    } catch (e) {
        const ticks = s.tick() - start;
        return { ok: false, vialsEmptyPicked: picked, vialsWaterBanked: banked, ticks, ticksPerVial: 0, failure: String(e) };
    }
}

function createScopedPrayerProtect(sdk: Session['sdk'], prayerIndex: number) {
    let hold: { release(): void } | null = null;
    return {
        set(active: boolean): void {
            if (active) {
                if (!hold) hold = protectSessionPrayer(sdk, prayerIndex);
            } else if (hold) {
                hold.release();
                hold = null;
            }
        },
    };
}

/** Leave a contested ground-spawn patch once every spawn was checked and no pickup landed for 45t (or 90t at 0 collected). */
export function shouldLeaveContestedSpawnPatch(p: {
    collected: number;
    ticksSincePickup: number;
    spawnsVisited: number;
    spawnCount: number;
    /** Item respawn interval in ticks (potions_additives.obj: snape_grass=30, red_spiders_eggs=default 100). */
    respawnTicks?: number;
}): boolean {
    if (p.spawnsVisited < Math.max(1, p.spawnCount)) return false;
    const collectedCutoff = Math.max(45, (p.respawnTicks ?? 30) + 15);
    return p.ticksSincePickup >= (p.collected > 0 ? collectedCutoff : Math.max(90, collectedCutoff));
}

async function castStandardTeleport(s: Session, spell: 'falador' | 'varrock', stop: () => boolean): Promise<boolean> {
    const reqLevel = spell === 'varrock' ? 25 : 37;
    if (!hasDirectChannel(s) || (s.sdk.getSkill('Magic')?.baseLevel ?? 1) < reqLevel) return false;
    const before = s.sdk.getState()?.player;
    if (!before) return false;
    if (s.sdk.getState()?.bank?.isOpen) {
        if (bankLeftThisTick(s)) await bankShut(s);
        else if (!(await walkCloseBank(s).catch(() => false))) {
            await leaveBank(s as any);
            await bankShut(s);
        }
    }
    if (s.sdk.getState()?.shop?.isOpen) {
        await s.bot.closeShop().catch(() => undefined);
    }
    const tele = nativeTeleport(spell);
    await s.direct({ type: 'clickComponent', componentId: componentId(tele.component), reason: 'SDK' });
    return waitUntil(
        s,
        () => {
            const cur = s.sdk.getState()?.player;
            return stop() || (!!cur && (Math.abs(cur.worldX - before.worldX) > 20 || Math.abs(cur.worldZ - before.worldZ) > 20));
        },
        { timeoutTicks: 8 },
    );
}

async function castFaladorTeleport(s: Session, stop: () => boolean): Promise<boolean> {
    return castStandardTeleport(s, 'falador', stop);
}

async function gatherGroundSpawns(
    s: Session,
    o: {
        itemId: number;
        bankTile: { x: number; z: number; level: number };
        spawns: readonly { x: number; z: number }[];
        want: number;
        cap: number;
        stop: () => boolean;
        travel?: ReturnType<typeof createEdgevilleTravel>;
        returnTeleBank?: { x: number; z: number; level: number };
        returnTeleRunes?: readonly { id: number; amount: number }[];
        outboundTele?: { spell: 'varrock'; runes: readonly { id: number; amount: number }[] };
        /** Runs at the spawns before the pickups. What it picks up of the item counts. */
        hunt?: (stop: () => boolean) => Promise<void>;
    },
): Promise<number> {
    const start = s.tick();
    const localStop = () => o.stop() || s.tick() - start >= o.cap;
    const walker = await sessionWalker(s as any);
    const moveGround = async (x: number, z: number, tol = 2) => {
        const r = await walkPath(walker, [{ x, z, tol }], { maxTicks: 120 });
        const p = s.sdk.getState()?.player;
        return r.ok || (!!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= Math.max(tol, 3));
    };
    const useMeleeProtect = o.itemId === RED_SPIDERS_EGGS_ID && (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43;
    const meleeProtect = useMeleeProtect ? createScopedPrayerProtect(s.sdk, PROTECT.melee) : null;
    const useReturnTele = Boolean(o.returnTeleRunes?.length && hasDirectChannel(s));
    const useOutboundTele = Boolean(o.outboundTele?.runes.length && hasDirectChannel(s));
    const startBank = useReturnTele && o.returnTeleBank ? o.returnTeleBank : o.bankTile;
    try {
        const curPos = s.sdk.getState()?.player;
        const farFromBank = !curPos || Math.max(Math.abs(curPos.worldX - startBank.x), Math.abs(curPos.worldZ - startBank.z)) > 16;
        if (useReturnTele && o.returnTeleRunes) {
            await openBankAt(s, startBank, 'ground spawn tele bank start', localStop);
            const combined = new Map<number, number>();
            for (const r of o.returnTeleRunes) combined.set(r.id, (combined.get(r.id) ?? 0) + r.amount);
            if (useOutboundTele && o.outboundTele) {
                for (const r of o.outboundTele.runes) combined.set(r.id, (combined.get(r.id) ?? 0) + r.amount);
            }
            const runeKeep = new Set(combined.keys());
            await depositPackFastOrBot(s, localStop, runeKeep);
            const shortRunes = [...combined.entries()]
                .map(([id, amount]) => ({ id, amount: Math.max(0, amount - held(s, id)) }))
                .filter(r => r.amount > 0);
            if (shortRunes.length > 0 && !localStop()) {
                await withdrawItemsBatchFast(s, shortRunes, { stop: localStop, timeoutTicks: 8 });
            }
            captureOpenBank(s);
            if (useOutboundTele && o.outboundTele) {
                await castStandardTeleport(s, o.outboundTele.spell, localStop);
            } else {
                await closeBankForWalk(s);
            }
        } else if (s.sdk.getInventory().length > 0) {
            await openBankAt(s, o.bankTile, 'ground spawn bank start', localStop);
            await depositPackFastOrBot(s, localStop);
            captureOpenBank(s);
            await closeBankForWalk(s);
        } else if (farFromBank) {
            if (s.sdk.getState()?.bank?.isOpen) await closeBankForWalk(s);
            await walkToTile(s, o.bankTile, 'ground spawn hub walk', localStop, 4);
        } else if (s.sdk.getState()?.bank?.isOpen) {
            await closeBankForWalk(s);
        }

        const targetSpot = { x: o.spawns[0]!.x, z: o.spawns[0]!.z, level: 0 };
        if (o.travel) {
            const pNow = s.sdk.getState()?.player;
            if (pNow && pNow.worldZ < 6400 && Math.max(Math.abs(pNow.worldX - 3097), Math.abs(pNow.worldZ - 3467)) > 25) {
                await walkToTile(s, { x: 3097, z: 3467, level: 0 }, 'Edgeville dungeon trapdoor', localStop, 3, { noSpells: useReturnTele });
            }
            await o.travel.walk(s as any, 'druid', targetSpot, moveGround, localStop, 2);
        } else if (o.itemId === SNAPE_GRASS_ID) {
            await walkPath(walker, [{ x: 3007, z: 3320, tol: 2 }, { x: targetSpot.x, z: targetSpot.z, tol: 2 }], { maxTicks: 180, stop: localStop });
            const p = s.sdk.getState()?.player;
            if (!p || Math.max(Math.abs(p.worldX - targetSpot.x), Math.abs(p.worldZ - targetSpot.z)) > 5) {
                await walkToTile(s, targetSpot, `spawn ${o.itemId}`, localStop, 2, { noSpells: useReturnTele });
            }
        } else {
            await walkToTile(s, targetSpot, `spawn ${o.itemId}`, localStop, 2, { noSpells: useReturnTele });
        }

        if (o.hunt) await o.hunt(localStop);
        let collected = held(s, o.itemId);
        let idx = 0;
        let lastPickupTick = s.tick();
        const failedSpawnUntil = new Map<string, number>();
        while (collected < o.want && s.sdk.getInventory().length < 28 && !localStop()) {
            if (meleeProtect) {
                const pos = s.sdk.getState()?.player;
                meleeProtect.set((pos?.worldZ ?? 0) >= 9945);
            }
            const ground = (s.sdk.getState()?.groundItems ?? [])
                .filter(g => g.id === o.itemId && canSessionLootGroundItem(s, g) && (failedSpawnUntil.get(`${g.x},${g.z}`) ?? 0) <= s.tick())
                .sort((a, b) => a.distance - b.distance)[0];
            if (ground) {
                const r = await pickupFastOrBot(s, ground, { timeoutTicks: Math.min(8, Math.max(4, ground.distance + 2)), stop: localStop });
                if (r.gained > 0) {
                    collected += r.gained;
                    lastPickupTick = s.tick();
                    continue;
                }
                if (localStop()) break;
                failedSpawnUntil.set(`${ground.x},${ground.z}`, s.tick() + (r.blockedOwn ? 300 : 15));
            }
            if (shouldLeaveContestedSpawnPatch({
                collected,
                ticksSincePickup: s.tick() - lastPickupTick,
                spawnsVisited: idx,
                spawnCount: o.spawns.length,
                respawnTicks: o.itemId === RED_SPIDERS_EGGS_ID ? 100 : 30,
            })) {
                break;
            }
            const next = o.spawns[idx % o.spawns.length]!;
            idx++;
            await moveGround(next.x, next.z, 2);
            await waitTicks(s, 1);
        }

        const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
        let teleportedHome = false;
        if (useReturnTele && hasFaladorTeleportRunes(wornWeapon, id => held(s, id))) {
            const landed = await castFaladorTeleport(s, () => false);
            const curAfter = s.sdk.getState()?.player;
            if (landed && curAfter && curAfter.worldZ < 6400) {
                teleportedHome = true;
            }
        }
        const depositBank = teleportedHome && o.returnTeleBank ? o.returnTeleBank : o.bankTile;
        if (!teleportedHome) {
            if (o.travel) {
                await moveGround(targetSpot.x, targetSpot.z, 2);
                await o.travel.walk(s as any, 'druid', o.bankTile, moveGround, () => false, 3);
            } else if (o.itemId === SNAPE_GRASS_ID) {
                await walkPath(walker, [{ x: 3007, z: 3320, tol: 2 }, { x: o.bankTile.x, z: o.bankTile.z, tol: 3 }], { maxTicks: 180 });
                const p = s.sdk.getState()?.player;
                if (!p || Math.max(Math.abs(p.worldX - o.bankTile.x), Math.abs(p.worldZ - o.bankTile.z)) > 5) {
                    await walkToTile(s, o.bankTile, 'return to bank', () => false, 3);
                }
            } else {
                await walkToTile(s, o.bankTile, 'return to bank', () => false, 3);
            }
        }
        meleeProtect?.set(false);
        await openBankAt(s, depositBank, 'ground spawn bank end', () => false);
        await depositPackFastOrBot(s, () => false);
        captureOpenBank(s);
        await s.bot.closeBank();
        return collected;
    } finally {
        meleeProtect?.set(false);
        o.travel?.close();
    }
}

async function acquireLockpickFromRogues(s: Session, cap: number, stop: () => boolean): Promise<boolean> {
    if ((currentStock(s)[LOCKPICK_ID] ?? 0) > 0) return true;
    const start = s.tick();
    const localStop = () => stop() || s.tick() - start >= cap;
    const rogue = pickpocketProfiles().find(p => p.name === 'rogue');
    if (!rogue) return false;
    await openBankAt(s, EDGEVILLE_BANK, 'rogue lockpick bank', localStop);
    await depositPack(s);
    await leaveBank(s);
    const walker = await sessionWalker(s as any);
    const north = [{ x: 3090, z: 3525 }, { x: 3085, z: 3620 }, { x: 3080, z: 3720 }, { x: 3078, z: 3820 }, { x: 3078, z: 3912 }];
    for (const pt of north) {
        if (localStop()) return false;
        await walkPath(walker, [{ x: pt.x, z: pt.z, tol: 3 }], { maxTicks: 250 });
    }
    await bankShut(s);
    while (!localStop() && held(s, LOCKPICK_ID) === 0) {
        try {
            await runPickpockets(s as any, rogue, {
                successes: 200,
                attempts: 500,
                cap: Math.max(1, cap - (s.tick() - start)),
                maxNoProgress: 25,
                hpFloor: 20,
                eatAt: 40,
                food: 0,
                foodReserve: 0,
                xpRate: 25,
                members: true,
                stop: () => held(s, LOCKPICK_ID) > 0 || localStop(),
            });
        } catch (e) {
            if (!/combat changed/i.test(String(e))) throw e;
            const foe = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => n.inCombat && n.reachable !== false && n.distance <= 4);
            if (foe) await s.bot.attack(foe);
            await waitTicks(s, 3);
        }
    }
    for (const pt of [...north].reverse().slice(1).concat([EDGEVILLE_BANK])) {
        await walkPath(walker, [{ x: pt.x, z: pt.z, tol: 3 }], { maxTicks: 250 });
    }
    await openBankAt(s, EDGEVILLE_BANK, 'rogue lockpick deposit', () => false);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    return (currentStock(s)[LOCKPICK_ID] ?? 0) > 0;
}

async function gatherArdyDruidsTrip(
    s: Session,
    o: { cap: number; dropGuams: boolean; stop: () => boolean; returnAfterLoot?: () => boolean },
): Promise<{ herbs: number; vials: number }> {
    const start = s.tick();
    const localStop = () => o.stop() || s.tick() - start >= o.cap;
    await openBankAt(s, ARDY_NORTH_BANK, 'Ardy north bank', localStop);
    await depositPack(s);

    const bankItems = s.sdk.getState()?.bank.items ?? [];
    const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
    const wep = wornWeapon ? undefined : bankItems.find(i => MELEE_WEAPONS.includes(i.id));
    if (wep) await s.bot.withdrawItem(wep, 1);
    const foodRow = FOODS.map(id => bankItems.find(i => i.id === id)).find(Boolean);
    if (foodRow && (s.sdk.getSkill('Hitpoints')?.level ?? 99) < 40) {
        await s.bot.withdrawItem(foodRow, Math.min(2, foodRow.count));
    }
    await s.bot.closeBank();
    if (wep) {
        const invWep = s.sdk.getInventory().find(i => i.id === wep.id);
        if (invWep) await s.bot.equipItem(invWep);
    }

    // The bank-to-door and door-to-bank legs are about 60 tiles on one level: the minimap path stepper plans them in the
    // scene, without the trip planner (walkToTile, goTo), whose search from the door tile took 2.6 to 14.4 s live.
    const walker = await sessionWalker(s as any);
    const ardyGround = async (to: { x: number; z: number; level: number }, tol: number, label: string, stopWalk: () => boolean) => {
        const r = await walkPath(walker, [{ x: to.x, z: to.z, tol }], { maxTicks: 150, stop: stopWalk });
        const p = s.sdk.getState()?.player;
        if (stopWalk() || r.ok || (p && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= Math.max(tol, 2))) return;
        await walkToTile(s, to, label, stopWalk, tol);
    };
    const phase = (name: string, extra: Record<string, unknown> = {}) => {
        const p = s.sdk.getState()?.player;
        console.log('ARDY_DRUID_PHASE ' + JSON.stringify({ phase: name, tick: s.tick(), tripTicks: s.tick() - start, x: p?.worldX, z: p?.worldZ, ...extra }));
    };
    await ardyGround({ x: 2566, z: 3356, level: 0 }, 1, 'Ardy druid door', localStop);
    phase('door-in');
    const pickStart = s.tick();
    let picks = 0;
    while ((s.sdk.getState()?.player?.worldX ?? 9999) > 2564 && !localStop() && s.tick() - pickStart < ARDY_PICK_LOCK_TICKS) {
        const door = s.sdk.getState()?.nearbyLocs.find(l => l.id === 2554 || (/door/i.test(l.name) && l.x === 2565 && l.z === 3356));
        const cursor = messageCursor(s.sdk.getState()?.gameMessages ?? []);
        if (door) {
            const pickOpt = door.optionsWithIndex?.find(o => /pick[- ]?lock/i.test(o.text))?.opIndex ?? 2;
            await s.sdk.sendInteractLoc(door.x, door.z, door.id, pickOpt);
            picks++;
        } else {
            await s.direct({ type: 'walkTo', x: 2563, z: 3356, running: true, reason: 'SDK' });
        }
        let outcome: PickLockOutcome = null;
        await waitUntil(s, () => {
            outcome = pickLockOutcome(s.sdk.getState()?.gameMessages ?? [], cursor);
            return outcome !== null || (s.sdk.getState()?.player?.worldX ?? 9999) <= 2564 || localStop();
        }, { timeoutTicks: 5 });
        if (outcome === 'blocked') throw Error('Ardy druid tower door: Pick Lock needs Thieving 46');
    }
    phase('inside', { picks, pickTicks: s.tick() - pickStart });
    if ((s.sdk.getState()?.player?.worldX ?? 9999) > 2564) throw Error('Ardy druid tower door stayed shut');

    await s.direct({ type: 'walkTo', x: ARDY_DRUID_STAND.x, z: ARDY_DRUID_STAND.z, running: true, reason: 'SDK' });
    await waitTicks(s, 2);

    const herbsBefore = DRUID_HERB_IDS.reduce((n, id) => n + held(s, id), 0);
    const vialsBefore = held(s, VIAL_WATER_ID);
    let lastProgress = s.tick();
    let lastInvCount = s.sdk.getInventory().length;
    const failedLootUntil = new Map<string, number>();
    const unreachableNpcUntil = new Map<number, number>();
    const meleeProtect = protectSessionPrayer(s.sdk, PROTECT.melee);
    let finishedOnLoot = false;
    try {
    while (s.sdk.getInventory().length < 27 && !localStop() && s.tick() - lastProgress < 140) {
        if ((s.sdk.getSkill('Hitpoints')?.level ?? 99) < 20) {
            const food = s.sdk.getInventory().find(i => FOODS.includes(i.id));
            if (food) {
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 1);
            } else {
                break;
            }
        }
        if (s.sdk.getInventory().length !== lastInvCount) {
            lastInvCount = s.sdk.getInventory().length;
            lastProgress = s.tick();
        }
        const curTick = s.tick();
        const loot = (s.sdk.getState()?.groundItems ?? [])
            .filter(g =>
                DRUID_LOOT_IDS.has(g.id)
                && (!o.dropGuams || g.id !== 199)
                && g.distance <= 6
                && canSessionLootGroundItem(s, g)
                && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= curTick,
            )
            .sort((a, b) => a.distance - b.distance)[0];
        if (loot) {
            const beforeCount = held(s, loot.id);
            const r = await s.bot.pickupItem(loot);
            if (!r.success || !(await waitUntil(s, () => held(s, loot.id) > beforeCount || localStop(), { timeoutTicks: 4 }))) {
                failedLootUntil.set(`${loot.id}:${loot.x}:${loot.z}`, s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            } else if (o.returnAfterLoot?.()) {
                // The bank and the pack cover the Herblore target: leave on this pickup (druidTripReady).
                finishedOnLoot = true;
                break;
            }
            continue;
        }
        const player = s.sdk.getState()?.player;
        if (player?.combat?.inCombat) {
            await waitTicks(s, 2);
            continue;
        }
        const now = s.tick();
        const druid = (s.sdk.getState()?.nearbyNpcs ?? [])
            .filter(n =>
                /^chaos druid$/i.test(n.name)
                && !n.inCombat
                && n.reachable !== false
                && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                && n.x >= 2560 && n.x <= 2564 && n.z >= 3354 && n.z <= 3359,
            )
            .sort((a, b) => a.distance - b.distance)[0];
        if (druid) {
            const atk = await s.bot.attack(druid);
            if (!atk.success) unreachableNpcUntil.set(druid.index, now + 15);
            await waitTicks(s, 2);
        } else {
            // No free druid: stand in the room until one is free; a walk there sends nothing useful.
            const walk = ardyDruidRoomWalk(player);
            if (walk) await s.direct({ type: 'walkTo', x: walk.x, z: walk.z, running: true, reason: 'SDK' });
            await waitTicks(s, walk ? 2 : 1);
        }
    }
    } finally {
        meleeProtect.release();
    }

    const herbs = Math.max(0, DRUID_HERB_IDS.reduce((n, id) => n + held(s, id), 0) - herbsBefore);
    const vials = Math.max(0, held(s, VIAL_WATER_ID) - vialsBefore);
    const endReason = finishedOnLoot ? 'target' : s.sdk.getInventory().length >= 27 ? 'full' : localStop() ? 'stop' : s.tick() - lastProgress >= 140 ? 'no-loot-140' : 'no-food';
    phase('fight-end', { reason: endReason, herbs, sinceLoot: s.tick() - lastProgress });

    // Exit tower door using direct loc interaction so pathfinder door-masking cannot trap the return walk.
    if ((s.sdk.getState()?.player?.worldX ?? 9999) <= 2564) {
        await s.direct({ type: 'walkTo', x: 2564, z: 3356, running: true, reason: 'SDK' });
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2564 && (s.sdk.getState()?.player?.worldZ ?? 0) === 3356, { timeoutTicks: 6 });
        for (let i = 0; i < 16 && (s.sdk.getState()?.player?.worldX ?? 0) < 2565; i++) {
            const door = s.sdk.getState()?.nearbyLocs.find(l => (l.id === 2554 || l.id === 1532 || /door/i.test(l.name)) && l.x === 2565 && l.z === 3356);
            if (door) {
                const openOpt = door.optionsWithIndex?.find(opt => /^open$/i.test(opt.text))?.opIndex ?? 1;
                await s.sdk.sendInteractLoc(door.x, door.z, door.id, openOpt);
            } else {
                await s.direct({ type: 'walkTo', x: 2566, z: 3356, running: true, reason: 'SDK' });
            }
            await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2565, { timeoutTicks: 5 });
        }
        if ((s.sdk.getState()?.player?.worldX ?? 0) < 2565) throw Error('Ardy druid tower exit door stayed shut');
    }
    phase('door-out');
    await ardyGround(ARDY_NORTH_BANK, 3, 'Ardy bank deposit', () => false);
    phase('at-bank');
    await openBankAt(s, ARDY_NORTH_BANK, 'Ardy bank deposit', () => false);
    await depositPack(s);
    captureOpenBank(s);
    await s.bot.closeBank();
    phase('banked');
    return { herbs, vials };
}

const combatTotalXp = (s: Session) =>
    ['Attack', 'Strength', 'Defence', 'Hitpoints'].reduce((n, k) => n + (s.sdk.getSkillXp(k) ?? 0), 0);

const VARROCK_SHOPPED_BY_SESSION = new WeakSet<object>();

function needsVarrockHerbloreGear(stock: Stock, wornWeaponId: number | undefined): { needSword: boolean; needStaff: boolean } {
    const bestWep = pickBestMeleeWeapon(stock, wornWeaponId);
    const needSword = !bestWep || !GOOD_MELEE_WEAPONS.has(bestWep);
    const needStaff = (stock[555] ?? 0) < 15 && (stock[STAFF_OF_WATER_ID] ?? 0) === 0 && (stock[563] ?? 0) >= 6 && (stock[556] ?? 0) >= 15;
    return { needSword, needStaff };
}

async function buyVarrockHerbloreGearIfNeeded(
    s: Session,
    stock: Stock,
    wornWeaponId: number | undefined,
    stop: () => boolean,
): Promise<boolean> {
    if (VARROCK_SHOPPED_BY_SESSION.has(s.sdk)) return false;
    const { needSword, needStaff } = needsVarrockHerbloreGear(stock, wornWeaponId);
    const minCoins = (needSword ? 2100 : 0) + (needStaff ? 1550 : 0);
    const magicLvl = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    if ((!needSword && !needStaff) || minCoins <= 0 || (stock[995] ?? 0) < minCoins || magicLvl < 25) return false;
    const itwatchtower = Number(
        accountOf(s).questStages?.itwatchtower
        ?? (s.client as { questStages?: Record<string, number> } | undefined)?.questStages?.itwatchtower
        ?? 0,
    );
    const returnWatchtower = magicLvl >= 58 && ((itwatchtower === 0 && magicLvl >= 58) || itwatchtower >= 13)
        && (stock[557] ?? 0) >= 2 && (stock[563] ?? 0) >= 3;
    const needLaws = 1 + (returnWatchtower ? 2 : 0);
    if ((stock[556] ?? 0) < 3 || (stock[554] ?? 0) < 1 || (stock[563] ?? 0) < needLaws) return false;
    VARROCK_SHOPPED_BY_SESSION.add(s.sdk);

    const reqs = [
        { id: 995, amount: Math.min(stock[995]!, minCoins) },
        { id: 556, amount: 3 },
        { id: 554, amount: 1 },
        { id: 563, amount: needLaws },
        ...(returnWatchtower ? [{ id: 557, amount: 2 }] : []),
    ];
    if (hasDirectChannel(s)) {
        const res = await withdrawItemsBatchFast(s, reqs, { stop, timeoutTicks: 8 });
        if (!res.ok) return false;
    } else {
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        for (const req of reqs) {
            const row = bankRows.find(i => i.id === req.id);
            if (!row || !(await s.bot.withdrawItem(row, req.amount)).success) return false;
        }
        if (!(await waitUntil(s, () => reqs.every(r => held(s, r.id) >= r.amount) || stop(), { timeoutTicks: 8 }))) return false;
    }
    await s.bot.closeBank();

    const castDirectTeleport = async (spell: 'varrock' | 'watchtower') => {
        if (!hasDirectChannel(s)) return;
        const before = s.sdk.getState()?.player;
        const tele = nativeTeleport(spell);
        if (s.sdk.getState()?.bank?.isOpen) {
            if (bankLeftThisTick(s)) await bankShut(s);
            else if (!(await walkCloseBank(s).catch(() => false))) {
                await leaveBank(s as any);
                await bankShut(s);
            }
        }
        await s.direct({ type: 'clickComponent', componentId: componentId(tele.component), reason: 'SDK' });
        await waitUntil(
            s,
            () => {
                const cur = s.sdk.getState()?.player;
                return stop() || (!!cur && !!before && (Math.abs(cur.worldX - before.worldX) > 20 || Math.abs(cur.worldZ - before.worldZ) > 20));
            },
            { timeoutTicks: 7 },
        );
    };
    await castDirectTeleport('varrock');

    if (needStaff && !stop()) {
        await walkToTile(s, { x: 3202, z: 3434, level: 0 }, 'Zaff staff shop', stop, 3);
        const zaff = s.sdk.getState()?.nearbyNpcs.find(n => /^zaff$/i.test(n.name));
        if (zaff && (await s.bot.openShop(zaff)).success) {
            await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen || stop(), { timeoutTicks: 8 });
            const shelf = s.sdk.getState()?.shop?.shopItems.find(i => i.id === STAFF_OF_WATER_ID);
            if (shelf) {
                await s.bot.buyFromShop(shelf, 1);
                await waitUntil(s, () => held(s, STAFF_OF_WATER_ID) > 0 || stop(), { timeoutTicks: 6 });
            }
            await s.bot.closeShop().catch(() => undefined);
        }
    }
    if (needSword && !stop()) {
        await walkToTile(s, { x: 3204, z: 3399, level: 0 }, 'Varrock swordshop', stop, 3);
        const keeper = (s.sdk.getState()?.nearbyNpcs ?? []).find(
            n => ([551, 552].includes(n.id) || /^shop (keeper|assistant)$/i.test(n.name))
                && n.optionsWithIndex.some(o => /^trade$/i.test(o.text)),
        );
        if (keeper && (await s.bot.openShop(keeper)).success) {
            await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen || stop(), { timeoutTicks: 8 });
            const shelf = s.sdk.getState()?.shop?.shopItems.find(i => i.id === ADAMANT_SWORD_ID);
            if (shelf) {
                await s.bot.buyFromShop(shelf, 1);
                await waitUntil(s, () => held(s, ADAMANT_SWORD_ID) > 0 || stop(), { timeoutTicks: 6 });
            }
            await s.bot.closeShop().catch(() => undefined);
        }
    }
    if (returnWatchtower && !stop() && held(s, 557) >= 2 && held(s, 563) >= 2) {
        await castDirectTeleport('watchtower');
    }
    return true;
}

// Check stock at the nearest bank even on a restart far from Ardougne.
export function druidSupplyBank(s: Session, fallback: { x: number; z: number; level: number }, remaining: number) {
    return remaining >= 60_000 ? nearestHerbloreBank(s, fallback) : undefined;
}

/**
 * True when a goutweed Herblore run holds the Taverley Blue Dragon scales kit (Anti-dragon shield + Dusty key)
 * but lacks a Pestle and mortar (233), so grabbing one (4 gp) from Jatix alongside Eyes of newt unlocks
 * weapon poison (kwuarm, 3,437.5 XP) and antifire (lantadyme, 3,937.5 XP) potions.
 */
export function shouldBuyJatixPestle(
    stock: Stock,
    level: number,
    remaining: number,
    herbSource?: 'druids' | 'goutweed',
): boolean {
    if (herbSource !== 'goutweed' || level < RECIPES.weapon_poison!.level) return false;
    if ((stock[PESTLE_AND_MORTAR] ?? 0) > 0 || !hasScalesKit(stock)) return false;
    if ((stock[995] ?? 0) < 10) return false;
    return remaining - readyStockBrewXp(level, stock) >= 20_000;
}

// Buy up to five packs of water (eight for goutweed, avoiding Wizards' Guild trips) and eyes of newt (one pack from
// Betty on druid runs; four packs from Jatix on goutweed runs covering guam attack + irit super-attack, reserving 1
// slot in the first Jatix pack for a pestle and mortar when needed). Keep cash for Varrock druid gear on druid runs;
// goutweed needs no Varrock gear reserve.
export function druidSupplyOrder(
    profile: 'ardy' | 'betty' | 'taverley', stock: Stock, level: number, remaining: number,
    opts?: { herbSource?: 'druids' | 'goutweed' },
): ShopBuyConfig | undefined {
    const water = profile === 'ardy';
    const goutweed = opts?.herbSource === 'goutweed';
    const id = water ? VIAL_WATER_ID : RECIPES.super_attack!.sec;
    const neededXp = remaining - readyStockBrewXp(level, stock);
    if (level < RECIPES.super_attack!.level || neededXp < 60_000) return;
    // Goutweed brews guam (attack), irit (super attack), ranarr/avantoe (snape), harralander (eggs) and
    // kwuarm/lantadyme (scales): ~1,650 brew+ID XP/potion (~52% eyes of newt).
    const brews = Math.ceil(neededXp / (goutweed ? 1650 : BREW_XP_25X.super_attack!));
    const waterCap = goutweed ? 216 : 135;
    const eyeCap = goutweed
        ? (profile === 'taverley' && shouldBuyJatixPestle(stock, level, remaining, opts?.herbSource) ? 107 : 108)
        : 27;
    const target = water
        ? Math.min(waterCap, brews)
        : Math.min(eyeCap, goutweed ? Math.ceil(brews * 0.52) : Math.ceil(brews / 5));
    const missing = target - (stock[id] ?? 0);
    const coins = stock[995] ?? 0;
    const maxSpend = goutweed
        ? (water ? Math.min(1350, Math.max(1000, coins - 700)) : Math.min(750, Math.max(150, coins)))
        : (water ? 1500 : 500);
    const coinReserve = goutweed ? 0 : 3000;
    if (missing < 6 || coins < maxSpend + coinReserve) return;
    return {
        mode: 'shop-buy', profile, items: water ? '^vial of water$' : '^eye of newt$',
        stockTarget: target, maxItems: missing, stopAtTarget: true, bankPack: true, bankAt: 0,
        maxSpend, float: maxSpend, noBuyTicks: 1, cap: water ? 1100 : 900,
    };
}

// The seller each supply profile walks to (market/preflight.ts SHOP_PROFILES): Aemad 590, Betty 583, Jatix 587.
export const DRUID_SUPPLY_SELLER: Readonly<Record<'ardy' | 'betty' | 'taverley', number>> = { ardy: 590, betty: 583, taverley: 587 };

/**
 * Whether the supply step skips its seller: the world's open record shows the shelf camped, or the account's last
 * open showed fewer than `want` within the restock time (the checks of buyFromShops, sweep-travel.ts campedFor and
 * seenShortFor), and the run has another source: held stock to brew first, or Wizards' Guild vials. Live IronKilt
 * plan-72 restart: 118 ticks to Aemad's for 0 vials of water (camped, 2 of 22 opens stocked) with 11 vials banked.
 */
export function skipDruidSupplyShop(o: {
    npcId: number;
    itemId: number;
    want: number;
    otherSource: boolean;
    camped: (npcId: number, itemId: number) => boolean;
    seenShort: (npcId: number, itemId: number, want: number) => boolean;
}): boolean {
    return o.otherSource && (o.camped(o.npcId, o.itemId) || o.seenShort(o.npcId, o.itemId, o.want));
}

const JATIX_SHOP_TILE = { x: 2899, z: 3427, level: 0 };

/**
 * Buys 1 Pestle and mortar (233, 4 gp) plus up to 26 Eyes of newt (221, 3 gp) in a single Falador West Bank -> Jatix
 * trip so acquiring the pestle adds zero extra walks before the remaining full 27-slot Eye of newt packs.
 */
async function buyJatixPestlePack(
    s: Session,
    eyesWanted: number,
    coinsBudget: number,
    stop: () => boolean,
): Promise<void> {
    await openBankAt(s, FALADOR_WEST_BANK, 'jatix pestle bank', stop);
    await depositPackFastOrBot(s, stop);
    const bankCoins = s.sdk.getState()?.bank.items.find(i => i.id === 995)?.count ?? 0;
    const takeCoins = Math.min(bankCoins, Math.max(10, coinsBudget));
    if (takeCoins < 10) {
        captureOpenBank(s);
        await s.bot.closeBank();
        return;
    }
    await withdrawItemsBatchFast(s, [{ id: 995, amount: takeCoins }], { stop, timeoutTicks: 8 });
    captureOpenBank(s);
    await closeBankForWalk(s);
    if (stop()) return;
    await walkToTile(s, JATIX_SHOP_TILE, 'Jatix herblore shop', stop, 2);
    if (stop()) return;
    const open = await s.bot.openShop(/^jatix$/i);
    if (open.success && await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen || stop(), { timeoutTicks: 8 })) {
        const shelf = s.sdk.getState()?.shop?.shopItems ?? [];
        const pestle = shelf.find(i => i.id === PESTLE_AND_MORTAR && i.count > 0);
        if (pestle) {
            await s.bot.buyFromShop(/^pestle and mortar$/i, 1);
            await waitUntil(s, () => held(s, PESTLE_AND_MORTAR) > 0 || stop(), { timeoutTicks: 5 });
        } else {
            markShopItemDrained('jatix', PESTLE_AND_MORTAR);
        }
        const eyeWant = Math.min(26, Math.max(0, eyesWanted), Math.max(0, 28 - s.sdk.getInventory().length));
        const eyeShelf = eyeWant > 0 ? shelf.find(i => i.id === RECIPES.super_attack!.sec && i.count > 0) : undefined;
        if (eyeShelf && !stop()) {
            await s.bot.buyFromShop(/^eye of newt$/i, Math.min(eyeWant, eyeShelf.count));
            await waitUntil(s, () => held(s, RECIPES.super_attack!.sec) > 0 || stop(), { timeoutTicks: 5 });
        }
        await s.bot.closeShop().catch(() => undefined);
    }
    if (stop()) return;
    await refreshBankStock(s, FALADOR_WEST_BANK, stop);
    const after = currentStock(s);
    console.log(`DRUID_SUPPLY jatix_pestle pestle=${after[PESTLE_AND_MORTAR] ?? 0} eyes=${after[RECIPES.super_attack!.sec] ?? 0} tick=${s.tick()}`);
}

/** The sellers of a goutweed run's supply trips from the Falador west bank. */
const EYE_SELLERS = {
    jatix: { npc: /^jatix$/i, tile: JATIX_SHOP_TILE, label: 'Jatix herblore shop' },
    betty: { npc: /^betty$/i, tile: { x: 3013, z: 3258, level: 0 }, label: 'Betty magic emporium' },
} as const;

/** The eyes to buy of `missing`: a last trip (about 85 ticks and a law) for fewer than 8 eyes saves less than it costs. */
export function eyesInWholeLoads(missing: number, eyesPerTrip: number): number {
    const rest = missing % eyesPerTrip;
    return missing > eyesPerTrip && rest < 8 ? missing - rest : missing;
}

/**
 * The supply trips of a goutweed run: Jatix sells the pestle and mortar, Betty the eyes of newt. Betty's shelf read 300
 * eyes on nearly every one of 38 opens. Jatix's read 0 at the median of 48, so live DeadHaggis got 7 eyes in 299 ticks
 * and ended the row with 25 irit (2,500 XP each) and 106 guam in the bank. The pestle trip takes the eyes Jatix has.
 */
export function goutweedSupplyTrips(o: { needPestle: boolean; missingEyes: number; eyesPerTrip: number }): { seller: keyof typeof EYE_SELLERS; maxTrips: number }[] {
    const trips: { seller: keyof typeof EYE_SELLERS; maxTrips: number }[] = [];
    if (o.needPestle) trips.push({ seller: 'jatix', maxTrips: 1 });
    if (o.missingEyes > 0) trips.push({ seller: 'betty', maxTrips: Math.ceil(o.missingEyes / Math.max(1, o.eyesPerTrip)) + 1 });
    return trips;
}

/**
 * Buys Pestle & mortar (when needed) and Eyes of newt in Falador-teleport return loops (~85t/trip to Jatix
 * instead of ~147t walking both ways), carrying coins + 1 Falador Teleport cast per trip.
 */
async function buyEyeSupplyWithTele(
    s: Session,
    o: {
        seller: keyof typeof EYE_SELLERS;
        maxTrips: number;
        needPestle: boolean;
        eyeTarget: number;
        maxSpend: number;
        teleRunes: readonly { id: number; amount: number }[];
        stop: () => boolean;
    },
): Promise<void> {
    const start = s.tick();
    const { npc, tile: shopTile, label } = EYE_SELLERS[o.seller];
    const eyeId = RECIPES.super_attack!.sec;
    const runeIds = o.teleRunes.map(r => r.id);
    const keepIds = new Set<number>([995, ...runeIds]);
    let needPestle = o.needPestle;
    let trips = 0;
    let coinsWithdrawn = 0;
    const wornWeapon = () => s.sdk.getEquipment().find(e => e.slot === 3)?.id;
    for (let trip = 0; trip < o.maxTrips && !o.stop(); trip++) {
        await openBankAt(s, FALADOR_WEST_BANK, `${o.seller} tele bank`, o.stop);
        await depositPackFastOrBot(s, o.stop, keepIds);
        captureOpenBank(s);
        const stockNow = currentStock(s);
        if (needPestle && (stockNow[PESTLE_AND_MORTAR] ?? 0) > 0) needPestle = false;
        const eyesLeft = isShopItemDrained(o.seller, eyeId) ? 0 : Math.max(0, o.eyeTarget - (stockNow[eyeId] ?? 0));
        if (!needPestle && eyesLeft <= 0) {
            await depositPackFastOrBot(s, o.stop, new Set());
            captureOpenBank(s);
            await s.bot.closeBank();
            break;
        }
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        const bankCoins = bankRows.find(i => i.id === 995)?.count ?? 0;
        const wantCoinsInPack = Math.min(o.maxSpend - coinsWithdrawn + held(s, 995), held(s, 995) + bankCoins);
        const addCoins = Math.max(0, Math.min(bankCoins, wantCoinsInPack - held(s, 995)));
        if (held(s, 995) + addCoins < 10) {
            await depositPackFastOrBot(s, o.stop, new Set());
            captureOpenBank(s);
            await s.bot.closeBank();
            break;
        }
        const reqs: { id: number; amount: number }[] = [];
        if (addCoins > 0) {
            reqs.push({ id: 995, amount: addCoins });
            coinsWithdrawn += addCoins;
        }
        for (const r of o.teleRunes) {
            const short = Math.max(0, r.amount - held(s, r.id));
            if (short > 0) reqs.push({ id: r.id, amount: short });
        }
        if (reqs.length > 0) {
            await withdrawItemsBatchFast(s, reqs, { stop: o.stop, timeoutTicks: 8 });
            captureOpenBank(s);
        }
        await closeBankForWalk(s);
        if (o.stop()) break;
        trips++;
        // Keep noSpells: true so goTo never spends the carried return Falador Teleport on the outbound walk.
        await walkToTile(s, shopTile, label, o.stop, 2, { noSpells: true });
        if (o.stop()) break;
        let boughtAny = false;
        let shopOpened = false;
        for (let attempt = 0; attempt < 3 && !o.stop(); attempt++) {
            const open = await s.bot.openShop(npc);
            if (open.success && await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen || o.stop(), { timeoutTicks: 8 })) {
                shopOpened = true;
                break;
            }
            if (attempt < 2 && !o.stop()) {
                await walkToTile(s, shopTile, `${label} retry`, o.stop, 1, { noSpells: true });
                await waitTicks(s, 2);
            }
        }
        if (shopOpened) {
            const shelf = s.sdk.getState()?.shop?.shopItems ?? [];
            const pestle = needPestle ? shelf.find(i => i.id === PESTLE_AND_MORTAR && i.count > 0) : undefined;
            if (needPestle && !pestle) {
                markShopItemDrained(o.seller, PESTLE_AND_MORTAR);
                needPestle = false;
            }
            const freeSlots = Math.max(0, 28 - s.sdk.getInventory().length - (pestle ? 1 : 0));
            const eyeWant = Math.min(freeSlots, eyesLeft);
            const eyeShelf = eyeWant > 0 ? shelf.find(i => i.id === eyeId && i.count > 0) : undefined;
            if (eyeWant > 0 && !eyeShelf) markShopItemDrained(o.seller, eyeId);
            if (hasDirectChannel(s) && (pestle || eyeShelf)) {
                const ops: { slot: number; amount: 1 | 5 | 10 }[] = [];
                if (pestle) ops.push({ slot: pestle.slot, amount: 1 });
                if (eyeShelf) {
                    let left = Math.min(eyeWant, eyeShelf.count);
                    while (left >= 10) { ops.push({ slot: eyeShelf.slot, amount: 10 }); left -= 10; }
                    while (left >= 5) { ops.push({ slot: eyeShelf.slot, amount: 5 }); left -= 5; }
                    while (left >= 1) { ops.push({ slot: eyeShelf.slot, amount: 1 }); left -= 1; }
                }
                const beforePestle = held(s, PESTLE_AND_MORTAR);
                const beforeEyes = held(s, eyeId);
                await batchSend5PerTick(s, ops, o.stop, op =>
                    s.direct({ type: 'shopBuy', slot: op.slot, amount: op.amount, reason: 'SDK' }),
                );
                if (pestle && held(s, PESTLE_AND_MORTAR) > beforePestle) { needPestle = false; boughtAny = true; }
                if (eyeShelf && held(s, eyeId) > beforeEyes) boughtAny = true;
            } else {
                if (pestle) {
                    await s.bot.buyFromShop(/^pestle and mortar$/i, 1);
                    await waitUntil(s, () => held(s, PESTLE_AND_MORTAR) > 0 || o.stop(), { timeoutTicks: 5 });
                    if (held(s, PESTLE_AND_MORTAR) > 0) {
                        needPestle = false;
                        boughtAny = true;
                    }
                }
                if (eyeShelf && !o.stop()) {
                    const beforeEyes = held(s, eyeId);
                    await s.bot.buyFromShop(/^eye of newt$/i, Math.min(eyeWant, eyeShelf.count));
                    await waitUntil(s, () => held(s, eyeId) > beforeEyes || o.stop(), { timeoutTicks: 5 });
                    if (held(s, eyeId) > beforeEyes) boughtAny = true;
                }
            }
            await s.bot.closeShop().catch(() => undefined);
        }
        if (o.stop()) break;
        if (hasFaladorTeleportRunes(wornWeapon(), id => held(s, id))) {
            await castFaladorTeleport(s, o.stop);
        }
        if (!boughtAny) break;
    }
    if (!o.stop()) {
        await openBankAt(s, FALADOR_WEST_BANK, `${o.seller} tele bank end`, o.stop);
        await depositPackFastOrBot(s, o.stop, new Set());
        captureOpenBank(s);
        await s.bot.closeBank();
    }
    const after = currentStock(s);
    console.log(`DRUID_SUPPLY ${o.seller}_tele pestle=${after[PESTLE_AND_MORTAR] ?? 0} eyes=${after[eyeId] ?? 0} trips=${trips} ticks=${s.tick() - start}`);
}

/** 'skipped': the seller's shelf was camped or seen short and another source serves; a later trip past it can buy. */
async function stockDruidSupplies(
    s: Session, profile: 'ardy' | 'betty' | 'taverley', targetXp: number, stop: () => boolean, wizardsVials = false,
    herbSource?: 'druids' | 'goutweed',
): Promise<'skipped' | 'done'> {
    if (stop()) return 'done';
    // A goutweed run buys its eyes at Betty's (goutweedSupplyTrips); only the pestle comes from Jatix.
    const pestleStop = profile === 'taverley';
    if (pestleStop && herbSource === 'goutweed') profile = 'betty';
    const water = profile === 'ardy';
    const npc = water ? 'aemad' : profile === 'taverley' ? 'jatix' : 'betty';
    const id = water ? VIAL_WATER_ID : RECIPES.super_attack!.sec;
    const xp = s.sdk.getSkillXp('Herblore') ?? 0;
    const level = levelForXp(xp);
    const stock = currentStock(s);
    let order = druidSupplyOrder(profile, stock, level, targetXp - xp, { herbSource });
    const needPestle = pestleStop
        && shouldBuyJatixPestle(stock, level, targetXp - xp, herbSource)
        && !isShopItemDrained('jatix', PESTLE_AND_MORTAR);
    if (pestleStop && herbSource === 'goutweed' && (needPestle || (order && !isShopItemDrained(npc, id)))) {
        const { campedFor, seenShortFor } = await import('../quest/sweep-travel');
        const npcId = DRUID_SUPPLY_SELLER[profile];
        const skipEyes = !!order && skipDruidSupplyShop({
            npcId, itemId: id, want: order.maxItems ?? 1, otherSource: (stock[id] ?? 0) > 0,
            camped: campedFor(s.name), seenShort: seenShortFor(s.name),
        });
        const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
        const perTripItems = 27 - (goutweedSupplyFaladorRunes(wornWeapon, stock, targetXp - xp, 1).length || 3);
        const eyesShort = !skipEyes && order && !isShopItemDrained(npc, id) ? Math.max(0, (order.stockTarget ?? 0) - (stock[id] ?? 0)) : 0;
        const missingEyes = eyesInWholeLoads(eyesShort, perTripItems);
        const eyeTarget = (stock[id] ?? 0) + missingEyes;
        const trips = goutweedSupplyTrips({ needPestle, missingEyes, eyesPerTrip: perTripItems });
        const plannedTrips = Math.max(1, (needPestle ? 1 : 0) + Math.ceil(missingEyes / Math.max(1, perTripItems)));
        const teleRunes = (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 37 && hasDirectChannel(s)
            ? goutweedSupplyFaladorRunes(wornWeapon, stock, targetXp - xp, plannedTrips)
            : [];
        if (teleRunes.length > 0 && (needPestle || missingEyes > 0)) {
            for (const { seller, maxTrips } of trips) {
                await buyEyeSupplyWithTele(s, {
                    seller,
                    maxTrips,
                    needPestle: needPestle && seller === 'jatix',
                    eyeTarget,
                    maxSpend: Math.min(750, Math.max(50, order?.maxSpend ?? 50)),
                    teleRunes,
                    stop,
                });
            }
            return skipEyes && !needPestle ? 'skipped' : 'done';
        }
    }
    if (needPestle) {
        const eyesWanted = order && !isShopItemDrained(npc, id) ? (order.maxItems ?? 0) : 0;
        await buyJatixPestlePack(s, eyesWanted, Math.min(180, Math.max(10, order?.maxSpend ?? 50)), stop);
        if (stop()) return 'done';
        if (order) {
            const afterStock = currentStock(s);
            const remainingEyes = Math.max(0, (order.stockTarget ?? 0) - (afterStock[id] ?? 0));
            const spendLeft = Math.min(order.maxSpend ?? 750, afterStock[995] ?? 0);
            order = remainingEyes >= 6 && spendLeft >= 20
                ? { ...order, maxItems: remainingEyes, maxSpend: spendLeft, float: spendLeft }
                : undefined;
        }
    }
    if (!order || isShopItemDrained(npc, id)) return 'done';
    const { campedFor, seenShortFor } = await import('../quest/sweep-travel');
    const npcId = DRUID_SUPPLY_SELLER[profile];
    const guildVials = water && wizardsVials && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 66;
    if (skipDruidSupplyShop({
        npcId, itemId: id, want: order.maxItems ?? 1, otherSource: (stock[id] ?? 0) > 0 || guildVials,
        camped: campedFor(s.name), seenShort: seenShortFor(s.name),
    })) {
        console.log('DRUID_SUPPLY_SKIP ' + JSON.stringify({ npc, item: id, want: order.maxItems, held: stock[id] ?? 0, guildVials, tick: s.tick() }));
        return 'skipped';
    }
    const { runShopBuy } = await import('../market/shop-buy');
    const result = await runShopBuy(s, {
        ...order,
        onShelf: (_, rows) => {
            if (rows.some(r => r.id === id && r.count === 0)) markShopItemDrained(npc, id);
        },
    }, stop);
    console.log(`DRUID_SUPPLY ${npc} ${result.summary}`);
    if (stop()) return 'done';
    if (result.strandedOnDeck || result.stop === 'combat-blocked') throw Error(result.summary);
    if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop();
    // The market worker banks independently. Refresh even on a partial fill or empty shelf.
    if (result.bankedTotal === result.boughtTotal && s.bankObservation?.()?.items) {
        captureOpenBank(s);
    } else {
        await refreshBankStock(s, water ? ARDY_NORTH_BANK : profile === 'taverley' ? FALADOR_WEST_BANK : { x: 3092, z: 3243, level: 0 }, stop);
    }
    return 'done';
}

/** Obli (npc 516, Shilo Village) stocks 50 vials of water at one per 200 ticks; the Shilo bank is 28 tiles away. */
export const OBLI_NPC_ID = 516;
const OBLI_WATER_SHELF = 50;
const SHILO_BANK = { x: 2852, z: 2955, level: 0 };
// The next visit waits until 24 vials are back on the shelf.
export const OBLI_REVISIT_TICKS = 24 * 200;
const obliVisits = new WeakMap<object, number>();

/**
 * The vial of water order for Obli's store, or nothing when the Wizards' Guild serves better: Shilo Village is not
 * done, the coins do not cover the vials and the fares, or the run needs fewer vials than one guild load.
 */
export function obliVialOrder(o: { shiloDone: boolean; stock: Stock; remaining: number; sinceVisit?: number }): ShopBuyConfig | undefined {
    const coins = o.stock[995] ?? 0;
    if (!o.shiloDone || coins < 700 || o.remaining < 45_000 || (o.sinceVisit ?? Infinity) < OBLI_REVISIT_TICKS) return;
    // Goutweed herbs give about 2,000 XP a potion with their identify.
    const target = Math.min(OBLI_WATER_SHELF, Math.ceil(o.remaining / 2000));
    const missing = target - (o.stock[VIAL_WATER_ID] ?? 0);
    if (missing < 12) return;
    return {
        mode: 'shop-buy', profile: 'obli', items: '^vial of water$', stockTarget: target, maxItems: missing,
        stopAtTarget: true, bankPack: true, bankAt: 0, maxSpend: 400, float: 700, noBuyTicks: 1, cap: 900,
    };
}

/** Buys the vials at Obli's. False when the store cannot serve: the caller goes to the Wizards' Guild. */
async function buyObliVials(s: Session, targetXp: number, stop: () => boolean): Promise<boolean> {
    const visit = obliVisits.get(s.sdk);
    const order = obliVialOrder({
        shiloDone: questFlags(s.client)?.some(q => q.name === 'Shilo Village' && q.state === 'complete') === true,
        stock: currentStock(s), remaining: targetXp - (s.sdk.getSkillXp('Herblore') ?? 0),
        ...(visit !== undefined ? { sinceVisit: s.tick() - visit } : {}),
    });
    // The Shilo bank gives the runes of the way back. Without them the walk out needs a cart and a boat fare.
    const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
    const homeRunes = () => goutweedSupplyFaladorRunes(wornWeapon, currentStock(s), 0, 1);
    if (!order || stop() || homeRunes().length === 0) return false;
    const { campedFor, seenShortFor } = await import('../quest/sweep-travel');
    if (skipDruidSupplyShop({
        npcId: OBLI_NPC_ID, itemId: VIAL_WATER_ID, want: 12, otherSource: true,
        camped: campedFor(s.name), seenShort: seenShortFor(s.name),
    })) return false;
    const { runShopBuy } = await import('../market/shop-buy');
    const start = s.tick();
    const result = await runShopBuy(s, order, stop);
    if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop();
    obliVisits.set(s.sdk, s.tick());
    if (result.strandedOnDeck || result.stop === 'combat-blocked') throw Error(result.summary);
    if (!stop()) {
        await openBankAt(s, SHILO_BANK, 'obli vials bank', stop);
        await depositPackFastOrBot(s, stop, new Set());
        captureOpenBank(s);
        await withdrawItemsBatchFast(s, [...homeRunes()], { stop, timeoutTicks: 8 });
        captureOpenBank(s);
        await closeBankForWalk(s);
        await castFaladorTeleport(s, stop);
    }
    console.log(`DRUID_SUPPLY obli_vials bought=${result.boughtTotal} ticks=${s.tick() - start} ${result.summary}`);
    return result.boughtTotal > 0;
}

async function prepareHerbloreCombatGear(
    s: Session,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
    startBank = nearestHerbloreBank(s, bankTile),
): Promise<void> {
    await openBankAt(s, startBank, 'combat gear startup bank', stop);
    await depositPackFastOrBot(s, stop);
    let stock = captureOpenBank(s);
    const startWornWeapon = s.sdk.getEquipment().find(e => e.slot === 3);
    const shopped = await buyVarrockHerbloreGearIfNeeded(s, stock, startWornWeapon?.id, stop);
    if (shopped || Math.max(Math.abs(startBank.x - bankTile.x), Math.abs(startBank.z - bankTile.z)) > 16) {
        if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank();
        await openBankAt(s, bankTile, 'combat gear bank', stop);
        await depositPackFastOrBot(s, stop);
        stock = captureOpenBank(s);
    }

    const worn = s.sdk.getEquipment();
    const defLvl = s.sdk.getSkill('Defence')?.baseLevel ?? 1;
    const wornWeapon = worn.find(e => e.slot === 3);
    const bestWep = pickBestMeleeWeapon(stock, wornWeapon?.id);

    const toUnequip = worn.filter(w => {
        if (w.slot === 3) {
            if (SPLASH_OR_NON_WEAPONS.has(w.id)) return true;
            return bestWep !== undefined && w.id !== bestWep;
        }
        return defLvl >= 40 && SPLASH_ARMOUR_IDS.has(w.id);
    });

    const toWithdraw: { id: number; amount: number }[] = [];
    if (bestWep && wornWeapon?.id !== bestWep && (stock[bestWep] ?? 0) > 0) {
        toWithdraw.push({ id: bestWep, amount: 1 });
    }
    for (const bonus of MELEE_GEAR_BONUSES) {
        const curSlot = worn.find(w => w.slot === bonus.slot);
        if (curSlot && bonus.ids.includes(curSlot.id)) continue;
        const pick = bonus.ids.find(id => (stock[id] ?? 0) > 0);
        if (pick) toWithdraw.push({ id: pick, amount: 1 });
    }
    if (bestWep && !TWO_HANDED_WEAPONS.has(bestWep) && !worn.some(w => w.id === 2890) && (stock[2890] ?? 0) > 0) {
        toWithdraw.push({ id: 2890, amount: 1 });
    }

    if (toWithdraw.length > 0) {
        if (hasDirectChannel(s)) {
            await withdrawItemsBatchFast(s, toWithdraw, { stop, timeoutTicks: 8 });
        } else {
            const bankRows = s.sdk.getState()?.bank.items ?? [];
            for (const req of toWithdraw) {
                const row = bankRows.find(i => i.id === req.id);
                if (row) await s.bot.withdrawItem(row, 1);
            }
            await waitUntil(s, () => toWithdraw.every(r => held(s, r.id) > 0) || stop(), { timeoutTicks: 8 });
        }
    }
    await s.bot.closeBank();

    if (toUnequip.length > 0 && hasDirectChannel(s)) {
        await batchSend5PerTick(s, toUnequip, stop, w =>
            s.direct({ type: 'useEquipmentItem', slot: w.slot, optionIndex: 1, reason: 'SDK' }),
        );
    }
    const toEquip = toWithdraw.map(r => r.id).filter(id => held(s, id) > 0);
    if (toEquip.length > 0) {
        await equipBatchFastOrBot(s as any, toEquip, { stop, timeoutTicks: 8 });
    }
    const styleTab = s.sdk.getState()?.combatStyle;
    const agg = styleTab?.styles?.find((st: { trainsSkills: readonly string[] }) =>
        st.trainsSkills.length === 1 && st.trainsSkills[0] === 'Strength',
    );
    if (agg && styleTab?.currentStyle !== agg.index) {
        await s.sdk.sendSetCombatStyle(agg.index).catch(() => undefined);
    }
    if (s.sdk.getInventory().length > 0) {
        await openBankAt(s, bankTile, 'combat gear deposit', stop);
        await depositPackFastOrBot(s, stop);
        captureOpenBank(s);
        await s.bot.closeBank();
    }
}

async function runFastDruidRoomLoop(
    s: Session,
    opts: {
        spot: { x: number; z: number; level: number };
        roomBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
        protectIndex?: number;
        lootIds: ReadonlySet<number>;
        ignoreIds?: ReadonlySet<number> | ((id: number) => boolean);
        closeOnlyIds?: ReadonlySet<number>;
        targetXp: number;
        cap: number;
        dropJunk: boolean;
        stop: () => boolean;
        onCycle?: () => Promise<'continue' | 'done'>;
        // Red spiders' eggs the trip picks up on the way (Edgeville); 0 or absent picks none.
        eggWant?: number;
        npc?: RegExp;
    },
): Promise<{ kills: number; identified: number; eggs: number }> {
    const npcName = opts.npc ?? /^chaos druid$/i;
    const start = s.tick();
    const localStop = () => opts.stop() || s.tick() - start >= opts.cap || (s.sdk.getSkillXp('Herblore') ?? 0) >= opts.targetXp;
    const prevBotAttack = s.bot.attack;
    if (prevBotAttack) {
        s.bot.attack = unwrapGuarded(prevBotAttack) as any;
    }
    const swingTracker = createCombatSwingTracker(s as any);
    const meleeProtect = opts.protectIndex !== undefined ? protectSessionPrayer(s.sdk, opts.protectIndex) : null;
    const failedLootUntil = new Map<string, number>();
    const unreachableNpcUntil = new Map<number, number>();
    const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const myTargetRef = selfSlot !== undefined && Number.isSafeInteger(selfSlot) ? 32768 + selfSlot : -1;
    let kills = 0;
    let identified = 0;
    let eggs = 0;
    const eggWant = opts.eggWant ?? 0;
    // The ticks of the loop's own last OpNpc and OpObj, and the end of the account's combat window after an
    // "already under attack" refusal with no attacker in view.
    let npcInputTick = -1;
    let pickupTick = -1;
    let underAttackUntil = -1;

    const latestMsgCursor = () => {
        let best = -1;
        for (const m of s.sdk.getState()?.gameMessages ?? []) {
            const c = m.observationId ?? m.tick ?? -1;
            if (c > best) best = c;
        }
        return best;
    };

    const isWantedLoot = (g: { id: number; x: number; z: number; distance: number; reachable?: boolean }, nowTick: number) =>
        opts.lootIds.has(g.id)
        && !(typeof opts.ignoreIds === 'function' ? opts.ignoreIds(g.id) : opts.ignoreIds?.has(g.id))
        && (!opts.closeOnlyIds?.has(g.id) || g.distance <= 2)
        && g.reachable !== false
        && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= nowTick;

    try {
        while (!localStop() && s.sdk.getInventory().length < 27) {
            const hpStep = druidLowHpStep(s.sdk.getSkill('Hitpoints')?.level ?? 99, s.sdk.getInventory());
            if (hpStep === 'leave') break;
            if (hpStep !== 'fight') {
                await s.direct({ type: 'useInventoryItem', slot: hpStep.eatSlot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 1);
            }
            const curUi = s.sdk.getState();
            if (curUi?.dialog?.isOpen || curUi?.modalOpen) {
                await s.bot.dismissBlockingUI?.().catch(() => undefined);
            }
            const deferToCombat = hasDirectChannel(s) && (s.sdk.getSkill('Herblore')?.baseLevel ?? 1) >= 75;
            identified += await cleanAndManagePackHerbs(s, opts.targetXp, { dropJunk: opts.dropJunk, deferToCombat, stop: localStop });
            if (localStop()) break;
            if (opts.onCycle && (await opts.onCycle()) === 'done') break;
            if (localStop() || s.sdk.getInventory().length >= 27) break;

            const now = s.tick();
            const nearby = s.sdk.getState()?.nearbyNpcs ?? [];
            const attacker = myTargetRef >= 0
                ? nearby
                    .filter(n =>
                        n.targetIndex === myTargetRef
                        && n.reachable !== false
                        && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                        && (n.hp === null || n.hp === undefined || n.hp > 0),
                    )
                    .sort((a, b) => a.distance - b.distance)[0]
                : undefined;
            const druid = attacker ?? nearby
                .filter(n =>
                    npcName.test(n.name)
                    && !n.inCombat
                    && n.reachable !== false
                    && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                    && n.x >= opts.roomBounds.minX
                    && n.x <= opts.roomBounds.maxX
                    && n.z >= opts.roomBounds.minZ
                    && n.z <= opts.roomBounds.maxZ,
                )
                .sort((a, b) => a.distance - b.distance)[0];
            const groundNow = s.sdk.getState()?.groundItems ?? [];
            const eggDistance = attacker ? -1 : druidTripEggDistance({ eggsHeld: eggs, eggWant, freeDruid: !!druid });
            const loot = groundNow
                .filter(g => g.distance <= 10 && isWantedLoot(g, now) && canSessionLootGroundItem(s, g))
                .sort((a, b) => a.distance - b.distance)[0]
                ?? groundNow
                    .filter(g =>
                        g.id === RED_SPIDERS_EGGS_ID
                        && g.distance <= eggDistance
                        && g.reachable !== false
                        && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= now
                        && canSessionLootGroundItem(s, g),
                    )
                    .sort((a, b) => a.distance - b.distance)[0];
            if (loot && targetInputClash('pickup', now, { npcInputTick, guardAttackTick: guardAttackSentAt(s.sdk), postDelayInTick: postDelayActionInTick(s, now) })) {
                await waitTicks(s, 1);
                continue;
            }
            if (loot) {
                pickupTick = s.tick();
                const beforeLen = s.sdk.getInventory().length;
                const beforeCount = held(s, loot.id);
                let ok = false;
                let msg = '';
                if (hasDirectChannel(s)) {
                    const reply = (await s.direct({ type: 'pickupItem', itemId: loot.id, x: loot.x, z: loot.z, reason: 'SDK' })) as
                        | { success?: boolean; reason?: string; message?: string }
                        | undefined;
                    if (reply && reply.success === false) {
                        msg = `${reply.reason ?? ''} ${reply.message ?? ''}`;
                    } else {
                        ok = await waitUntil(
                            s,
                            () =>
                                localStop()
                                || s.sdk.getInventory().length > beforeLen
                                || held(s, loot.id) > beforeCount
                                || !(s.sdk.getState()?.groundItems ?? []).some(g => g.id === loot.id && g.x === loot.x && g.z === loot.z),
                            { timeoutTicks: Math.min(loot.id === RED_SPIDERS_EGGS_ID ? 14 : 8, Math.max(2, loot.distance + 2)) },
                        );
                    }
                } else {
                    const r = await s.bot.pickupItem(loot);
                    ok = !!r.success;
                    msg = `${r.reason ?? ''} ${r.message ?? ''}`;
                }
                if (!ok || (s.sdk.getInventory().length === beforeLen && held(s, loot.id) === beforeCount)) {
                    const blockedOwn = /OwnKillLootGuard|own_kill_loot_guard/i.test(msg);
                    failedLootUntil.set(`${loot.id}:${loot.x}:${loot.z}`, s.tick() + (blockedOwn ? 300 : 10));
                } else if (loot.id === RED_SPIDERS_EGGS_ID) {
                    eggs += Math.max(0, held(s, loot.id) - beforeCount);
                } else {
                    identified += await cleanAndManagePackHerbs(s, opts.targetXp, { dropJunk: opts.dropJunk, deferToCombat, stop: localStop });
                }
                continue;
            }

            // The account's combat window refuses every other druid; the NPC that hit it is fought above.
            if (!attacker && now < underAttackUntil) {
                await waitTicks(s, 1);
                continue;
            }
            if (!druid) {
                const p = s.sdk.getState()?.player;
                if (p && Math.max(Math.abs(p.worldX - opts.spot.x), Math.abs(p.worldZ - opts.spot.z)) > 4) {
                    await s.direct({ type: 'walkTo', x: opts.spot.x, z: opts.spot.z, running: true, reason: 'SDK' });
                }
                await waitTicks(s, 1);
                continue;
            }

            if (targetInputClash('attack', s.tick(), { pickupTick })) await waitTicks(s, 1);
            let msgCursor = latestMsgCursor();
            const startCbtXp = combatTotalXp(s);
            npcInputTick = s.tick();
            const atk = await attackNpcNonBlocking(s as any, druid, { xp: () => combatTotalXp(s), stop: localStop });
            if (!atk.success) {
                unreachableNpcUntil.set(druid.index, s.tick() + 15);
                await waitTicks(s, 1);
                continue;
            }
            const attackOp = druid.optionsWithIndex?.find(o => /^attack$/i.test(o.text))?.opIndex ?? 2;
            const attackRef = { npcIndex: druid.index, optionIndex: attackOp };
            const began = s.tick();
            let idle = 0;
            while (!localStop() && s.tick() - began < 80) {
                swingTracker.observe();
                const st = s.sdk.getState();
                if (st?.dialog?.isOpen || st?.modalOpen) {
                    await s.bot.dismissBlockingUI?.().catch(() => undefined);
                }
                let refusal: DruidRefusal | null = null;
                for (const m of st?.gameMessages ?? []) {
                    const c = m.observationId ?? m.tick ?? -1;
                    if (c > msgCursor) {
                        msgCursor = c;
                        refusal = classifyDruidRefusal(m.text) ?? refusal;
                    }
                }
                if (refusal) {
                    const hitBy = myTargetRef >= 0
                        ? st?.nearbyNpcs.find(n => n.index !== druid.index && n.targetIndex === myTargetRef && (n.hp === null || n.hp === undefined || n.hp > 0))
                        : undefined;
                    const step = druidRefusalStep(refusal, {
                        attackerIndex: hitBy?.index,
                        stateTick: st?.tick ?? 0,
                        lastDamageTick: st?.player?.combat?.lastDamageTick ?? -1,
                    });
                    if (step.kind === 'block') unreachableNpcUntil.set(druid.index, s.tick() + step.ticks);
                    else if (step.kind === 'wait') underAttackUntil = s.tick() + step.ticks;
                    else unreachableNpcUntil.delete(step.npcIndex);
                    break;
                }
                const npc = st?.nearbyNpcs.find(n => n.index === druid.index);
                if (!npc || (npc.hp !== null && npc.hp !== undefined && npc.hp <= 0)) {
                    kills++;
                    break;
                }
                if (combatTotalXp(s) > startCbtXp && npc.hp === 0) {
                    kills++;
                    break;
                }
                const targetingDruid = st?.player?.combat?.targetType === 'npc' && st.player.combat.targetIndex === druid.index;
                const druidTargetingUs = myTargetRef >= 0 && npc.targetIndex === myTargetRef;
                const active = targetingDruid || druidTargetingUs;
                if (active) idle = 0;
                const woven = await weaveCooldownTick(s as any, {
                    target: attackRef,
                    canReAttack: () => !localStop(),
                    tracker: swingTracker,
                    allowBury: false,
                    allowBoostPotions: false,
                    allowLoot: true,
                    maxLootDistance: 2,
                    lootFilter: g => isWantedLoot(g, s.tick()),
                    // One try per pile: a pile that stays (another player's drop, a pickup cut short) does not get a
                    // pickup and an attack again in each tick.
                    onLooted: g => failedLootUntil.set(`${g.id}:${g.x}:${g.z}`, s.tick() + DRUID_WEAVE_LOOT_RETRY_TICKS),
                });
                if (woven.acted && woven.kind === 'loot') idle = 0;
                else if (!active && ++idle >= 3 && s.tick() - began >= 6) {
                    unreachableNpcUntil.set(druid.index, s.tick() + 5);
                    break;
                }
                let inlineClean: { slot: number; clean: number }[] = [];
                if (!woven.acted && hasDirectChannel(s) && !isInputDelayed(s, s.tick())) {
                    const bank = CACHED_BANK_BY_SESSION.get(s.sdk);
                    const pack = s.sdk.getInventory();
                    const plan = planDruidCooldownPackActions(pack, {
                        curXp: s.sdk.getSkillXp('Herblore') ?? 0, targetXp: opts.targetXp, dropJunk: opts.dropJunk,
                        bankedTarromin: (bank?.[TARROMIN_CLEAN_ID] ?? 0) + (bank?.[TARROMIN_DIRTY_ID] ?? 0),
                    });
                    inlineClean = plan.cleanSlots.map(slot => ({ slot, clean: HERB_CLEAN_BY_DIRTY.get(pack.find(i => i.slot === slot)!.id)!.clean }));
                    await Promise.allSettled([
                        ...inlineClean.map(({ slot }) => s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' })),
                        ...plan.dropSlots.map(slot => s.direct({ type: 'dropItem', slot, reason: 'SDK' })),
                    ]);
                }
                await waitTicks(s, 1);
                if (inlineClean.length > 0) {
                    const after = s.sdk.getInventory();
                    identified += inlineClean.filter(({ slot, clean }) => after.some(i => i.slot === slot && i.id === clean)).length;
                }
            }
        }
    } finally {
        meleeProtect?.release();
        swingTracker.dispose();
        s.bot.attack = prevBotAttack;
    }
    return { kills, identified, eggs };
}

async function withdrawSpareUnlockFood(
    s: Session,
    stock: Record<number, number>,
    stop: () => boolean,
): Promise<void> {
    const reqs: { id: number; amount: number }[] = [];
    let rem = 2;
    for (const id of UNLOCK_SPARE_FOODS) {
        if (rem <= 0) break;
        const have = stock[id] ?? 0;
        if (have <= 0) continue;
        const take = Math.min(rem, have);
        reqs.push({ id, amount: take });
        rem -= take;
    }
    if (reqs.length === 0) return;
    if (hasDirectChannel(s)) {
        await withdrawItemsBatchFast(s, reqs, { stop, timeoutTicks: 8 });
    } else {
        const bankRows = s.sdk.getState()?.bank.items ?? [];
        for (const req of reqs) {
            const row = bankRows.find(i => i.id === req.id);
            if (row) await s.bot.withdrawItem(row, req.amount);
        }
        await waitUntil(s, () => reqs.every(r => held(s, r.id) >= r.amount) || stop(), { timeoutTicks: 8 });
    }
}

async function prepareUnlockCombatGear(
    s: Session,
    bankTile: { x: number; z: number; level: number },
    stop: () => boolean,
): Promise<void> {
    await openBankAt(s, bankTile, 'combat gear bank', stop);
    await depositPackFastOrBot(s, stop);
    let stock = captureOpenBank(s);
    const worn = s.sdk.getEquipment();
    const wornWeapon = worn.find(e => e.slot === 3);
    const bestWep = pickBestMeleeWeapon(stock, wornWeapon?.id);

    const toUnequip = worn.filter(w =>
        w.slot === 3 && (SPLASH_OR_NON_WEAPONS.has(w.id) || (bestWep !== undefined && w.id !== bestWep)),
    );
    const toWithdraw: { id: number; amount: number }[] = [];
    if (bestWep && wornWeapon?.id !== bestWep && (stock[bestWep] ?? 0) > 0) {
        toWithdraw.push({ id: bestWep, amount: 1 });
    }
    if (toWithdraw.length > 0) {
        if (hasDirectChannel(s)) {
            await withdrawItemsBatchFast(s, toWithdraw, { stop, timeoutTicks: 8 });
        } else {
            const bankRows = s.sdk.getState()?.bank.items ?? [];
            for (const req of toWithdraw) {
                const row = bankRows.find(i => i.id === req.id);
                if (row) await s.bot.withdrawItem(row, 1);
            }
            await waitUntil(s, () => toWithdraw.every(r => held(s, r.id) > 0) || stop(), { timeoutTicks: 8 });
        }
    }
    if (toUnequip.length === 0 && toWithdraw.length === 0) {
        await withdrawSpareUnlockFood(s, stock, stop);
    }
    await s.bot.closeBank();

    if (toUnequip.length > 0 && hasDirectChannel(s)) {
        await batchSend5PerTick(s, toUnequip, stop, w =>
            s.direct({ type: 'useEquipmentItem', slot: w.slot, optionIndex: 1, reason: 'SDK' }),
        );
    }
    const toEquip = toWithdraw.map(r => r.id).filter(id => held(s, id) > 0);
    if (toEquip.length > 0) {
        await equipBatchFastOrBot(s as any, toEquip, { stop, timeoutTicks: 8 });
    }
    const styleTab = s.sdk.getState()?.combatStyle;
    const agg = styleTab?.styles?.find((st: { trainsSkills: readonly string[] }) =>
        st.trainsSkills.length === 1 && st.trainsSkills[0] === 'Strength',
    );
    if (agg && styleTab?.currentStyle !== agg.index) {
        await s.sdk.sendSetCombatStyle(agg.index).catch(() => undefined);
    }
    const reopenedForGear = toUnequip.length > 0 || toWithdraw.length > 0;
    if (s.sdk.getInventory().length > 0 && reopenedForGear) {
        await openBankAt(s, bankTile, 'combat gear deposit', stop);
        await depositPackFastOrBot(s, stop);
        stock = captureOpenBank(s);
        await withdrawSpareUnlockFood(s, stock, stop);
        await s.bot.closeBank();
    } else if (reopenedForGear) {
        await openBankAt(s, bankTile, 'combat gear food', stop);
        stock = captureOpenBank(s);
        await withdrawSpareUnlockFood(s, stock, stop);
        await s.bot.closeBank();
    }
}

async function cleanAndManagePackHerbs(
    s: Session,
    targetXp: number,
    opts: { dropJunk: boolean; deferToCombat?: boolean; stop: () => boolean },
): Promise<number> {
    let cleaned = 0;
    while (!opts.stop() && (s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
        const curXp = s.sdk.getSkillXp('Herblore') ?? 0;
        const curLvl = levelForXp(curXp);
        const dirty = s.sdk.getInventory().filter(i => {
            const spec = HERB_CLEAN_BY_DIRTY.get(i.id);
            return !!spec && spec.level <= curLvl;
        });
        if (dirty.length === 0) break;
        const cleanXpReady = dirty.reduce((sum, item) => sum + (HERB_CLEAN_BY_DIRTY.get(item.id)?.xp25 ?? 0), 0);
        if (opts.deferToCombat && s.sdk.getInventory().length < 26 && curXp + cleanXpReady < targetXp) {
            break;
        }
        const before = dirty.length;
        if (hasDirectChannel(s)) {
            await batchSend5PerTick(s, dirty, opts.stop, item => {
                if ((s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp) return Promise.resolve();
                return s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
            });
        } else {
            await s.sdk.sendUseItem(dirty[0]!.slot, 1);
            await waitTicks(s, 1);
        }
        const after = s.sdk.getInventory().filter(i => {
            const spec = HERB_CLEAN_BY_DIRTY.get(i.id);
            return !!spec && spec.level <= curLvl;
        }).length;
        const delta = Math.max(0, before - after);
        cleaned += delta;
        if (delta === 0) break;
    }
    if (opts.dropJunk && s.sdk.getInventory().length >= 20 && hasDirectChannel(s)) {
        const cachedBank = CACHED_BANK_BY_SESSION.get(s.sdk);
        const bankedTarromin = (cachedBank?.[TARROMIN_CLEAN_ID] ?? 0) + (cachedBank?.[TARROMIN_DIRTY_ID] ?? 0);
        const junk = cleanDropJunkItems(s.sdk.getInventory(), bankedTarromin);
        if (junk.length > 0) {
            await batchSend5PerTick(s, junk, opts.stop, item =>
                s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }),
            );
        }
    }
    return cleaned;
}

async function gatherEdgevilleUnlock34(
    s: Session,
    targetXp: number,
    cap: number,
    stop: () => boolean,
): Promise<{ identified: number; brewed: number; eggs: number }> {
    const start = s.tick();
    const startLaws = currentStock(s)[563] ?? 0;
    const minLaws = Math.max(18, startLaws + 8);
    const totalLaws = () => (CACHED_BANK_BY_SESSION.get(s.sdk)?.[563] ?? 0) + held(s, 563);
    let xpReachedAt: number | null = null;
    const doneGoal = () => {
        if ((s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) return false;
        if (xpReachedAt === null) xpReachedAt = s.tick();
        return totalLaws() >= minLaws || s.tick() - xpReachedAt >= 8000;
    };
    const localStop = () => stop() || s.tick() - start >= cap || doneGoal();
    const travel = createEdgevilleTravel(s as any, true);
    const walker = await sessionWalker(s as any);
    const moveGround = async (x: number, z: number, tol = 2) => {
        const r = await walkPath(walker, [{ x, z, tol }], { maxTicks: 120 });
        const p = s.sdk.getState()?.player;
        return r.ok || (!!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= Math.max(tol, 3));
    };
    const swingTracker = createCombatSwingTracker(s as any);
    const meleeProtect = createScopedPrayerProtect(s.sdk, PROTECT.melee);
    const failedLootUntil = new Map<string, number>();
    const unreachableNpcUntil = new Map<number, number>();
    const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot;
    const myTargetRef = selfSlot !== undefined && Number.isSafeInteger(selfSlot) ? 32768 + selfSlot : -1;
    let brewed = 0;
    let eggs = 0;
    let identified = 0;

    const latestMsgCursor = () => {
        let best = -1;
        for (const m of s.sdk.getState()?.gameMessages ?? []) {
            const c = m.observationId ?? m.tick ?? -1;
            if (c > best) best = c;
        }
        return best;
    };

    try {
        await walkToTile(s, EDGEVILLE_BANK, 'Edgeville bank start', localStop, 3);
        const spot = { x: 3110, z: 9936, level: 0 };
        await travel.walk(s as any, 'druid', spot, moveGround, localStop, 2);
        const droppedLootIds = new Set<number>();

        const eatSpareFoodIfLow = async (): Promise<boolean> => {
            if ((s.sdk.getSkill('Hitpoints')?.level ?? 99) > 35) return false;
            const food = UNLOCK_SPARE_FOODS.map(id => s.sdk.getInventory().find(i => i.id === id)).find(Boolean);
            if (!food) return false;
            const hpBefore = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            if (hasDirectChannel(s)) {
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
            } else {
                await s.sdk.sendUseItem(food.slot, 1);
            }
            await waitUntil(s, () => (s.sdk.getSkill('Hitpoints')?.level ?? 0) > hpBefore || localStop(), { timeoutTicks: 3 });
            return true;
        };

        while (!localStop()) {
            await eatSpareFoodIfLow();
            const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 99;
            const hasFood = UNLOCK_SPARE_FOODS.some(id => held(s, id) > 0);
            const prayerPts = s.sdk.getSkill('Prayer')?.level ?? 0;
            if (curHp < 16 && !hasFood && prayerPts <= 0) break;
            const curPos = s.sdk.getState()?.player;
            meleeProtect.set((curPos?.worldZ ?? 0) >= 9945);
            const curUi = s.sdk.getState();
            if (curUi?.dialog?.isOpen || curUi?.modalOpen) {
                await s.bot.dismissBlockingUI?.().catch(() => undefined);
            }
            const xpDone = (s.sdk.getSkillXp('Herblore') ?? 0) >= targetXp;
            if (!xpDone) {
                identified += await cleanAndManagePackHerbs(s, targetXp, { dropJunk: true, stop: localStop });
                if ((s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
                    const curXp = s.sdk.getSkillXp('Herblore') ?? 0;
                    const hDirty = held(s, 205);
                    const hClean = held(s, 255);
                    const vials = held(s, VIAL_WATER_ID);
                    const pairs = Math.min(hDirty + hClean, vials);
                    if (pairs > 0 && curXp + pairs * 1562.5 + hDirty * 157.5 >= targetXp) {
                        const needPots = Math.min(pairs, Math.ceil((targetXp - curXp - hDirty * 157.5) / 1562.5));
                        if (needPots > 0) {
                            if (28 - s.sdk.getInventory().length < needPots && hasDirectChannel(s)) {
                                const dropCands = s.sdk.getInventory().filter(i =>
                                    !UNLOCK_KEEP_IDS.has(i.id) && !DRUID_STACK_IDS.has(i.id) && !UNLOCK_SPARE_FOODS.includes(i.id),
                                ).slice(0, needPots);
                                for (const item of dropCands) droppedLootIds.add(item.id);
                                await batchSend5PerTick(s, dropCands, localStop, item =>
                                    s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }),
                                );
                            }
                            meleeProtect.set(true);
                            await moveGround(EDGEVILLE_EGG_SPAWNS[0]!.x, EDGEVILLE_EGG_SPAWNS[0]!.z, 2);
                            let idx = 0;
                            const eggStart = s.tick();
                            const southSpawns = EDGEVILLE_EGG_SPAWNS.slice(0, 3);
                            while (held(s, RED_SPIDERS_EGGS_ID) < needPots && s.sdk.getInventory().length < 28 && !localStop() && s.tick() - eggStart < 90) {
                                meleeProtect.set(true);
                                await eatSpareFoodIfLow();
                                const g = (s.sdk.getState()?.groundItems ?? [])
                                    .filter(it => it.id === RED_SPIDERS_EGGS_ID && (idx >= 6 || it.z <= 9953))
                                    .sort((a, b) => a.distance - b.distance)[0];
                                if (g) {
                                    const before = held(s, RED_SPIDERS_EGGS_ID);
                                    await s.bot.pickupItem(g);
                                    if (await waitUntil(s, () => held(s, RED_SPIDERS_EGGS_ID) > before || localStop(), { timeoutTicks: 8 })) {
                                        eggs += held(s, RED_SPIDERS_EGGS_ID) - before;
                                        continue;
                                    }
                                }
                                const pool = idx < 6 ? southSpawns : EDGEVILLE_EGG_SPAWNS;
                                const next = pool[idx % pool.length]!;
                                idx++;
                                await moveGround(next.x, next.z, 2);
                                await waitTicks(s, 1);
                            }
                            identified += await cleanAndManagePackHerbs(s, targetXp, { dropJunk: false, stop: localStop });
                            const cleans = s.sdk.getInventory().filter(i => i.id === 255);
                            const vList = s.sdk.getInventory().filter(i => i.id === VIAL_WATER_ID);
                            const unfPairs = cleans.slice(0, Math.min(cleans.length, vList.length, needPots)).map((c, k) => ({ c, v: vList[k]! }));
                            if (unfPairs.length > 0 && hasDirectChannel(s)) {
                                const beforeUnf = held(s, 97);
                                await batchSend5PerTick(s, unfPairs, localStop, p =>
                                    s.direct({ type: 'useItemOnItem', sourceSlot: p.c.slot, targetSlot: p.v.slot, reason: 'SDK' }),
                                );
                                await waitUntil(s, () => held(s, 97) > beforeUnf || localStop(), { timeoutTicks: 5 });
                            }
                            const unfs = s.sdk.getInventory().filter(i => i.id === 97);
                            const eggList = s.sdk.getInventory().filter(i => i.id === RED_SPIDERS_EGGS_ID);
                            const finPairs = unfs.slice(0, Math.min(unfs.length, eggList.length)).map((u, k) => ({ u, e: eggList[k]! }));
                            if (finPairs.length > 0 && hasDirectChannel(s)) {
                                const beforePot = held(s, 127);
                                await batchSend5PerTick(s, finPairs, localStop, p =>
                                    s.direct({ type: 'useItemOnItem', sourceSlot: p.u.slot, targetSlot: p.e.slot, reason: 'SDK' }),
                                );
                                await waitUntil(s, () => held(s, 127) > beforePot || localStop(), { timeoutTicks: 5 });
                                brewed += Math.max(0, held(s, 127) - beforePot);
                            }
                            if ((s.sdk.getState()?.player?.worldZ ?? 0) >= 9945) {
                                await moveGround(spot.x, spot.z, 2);
                            }
                        }
                    }
                }
            }
            if (localStop()) break;
            if (s.sdk.getInventory().length >= 27) {
                if (!doneGoal() && hasDirectChannel(s)) {
                    const inv = s.sdk.getInventory();
                    const cachedBank = CACHED_BANK_BY_SESSION.get(s.sdk);
                    const bankedTarromin = (cachedBank?.[TARROMIN_CLEAN_ID] ?? 0) + (cachedBank?.[TARROMIN_DIRTY_ID] ?? 0);
                    let tarrominToKeep = Math.max(0, TARROMIN_RESERVE_MIN - bankedTarromin);
                    const isReservedTarromin = (id: number) => {
                        if ((id === TARROMIN_CLEAN_ID || id === TARROMIN_DIRTY_ID) && tarrominToKeep > 0) {
                            tarrominToKeep--;
                            return true;
                        }
                        return false;
                    };
                    const prefDrop = inv.filter(i =>
                        !DRUID_STACK_IDS.has(i.id) && !RANARR_KEEP_IDS.has(i.id) && !UNLOCK_SPARE_FOODS.includes(i.id) && !(!xpDone && UNLOCK_KEEP_IDS.has(i.id)) && !isReservedTarromin(i.id),
                    );
                    const dropCands = (prefDrop.length > 0 ? prefDrop : inv.filter(i => !DRUID_STACK_IDS.has(i.id) && !RANARR_KEEP_IDS.has(i.id))).slice(0, 6);
                    if (dropCands.length > 0) {
                        for (const item of dropCands) droppedLootIds.add(item.id);
                        await batchSend5PerTick(s, dropCands, localStop, item => s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' }));
                    } else break;
                } else break;
            }

            const now = s.tick();
            const cachedBankNow = CACHED_BANK_BY_SESSION.get(s.sdk);
            const totalTarromin = (cachedBankNow?.[TARROMIN_CLEAN_ID] ?? 0) + (cachedBankNow?.[TARROMIN_DIRTY_ID] ?? 0) + held(s, TARROMIN_CLEAN_ID) + held(s, TARROMIN_DIRTY_ID);
            const curHerbXp = s.sdk.getSkillXp('Herblore') ?? 0;
            const unlockFilterOpts = {
                herbloreLevel: levelForXp(curHerbXp),
                xpDone: curHerbXp >= targetXp,
                totalTarromin,
                droppedLootIds,
            };
            const loot = (s.sdk.getState()?.groundItems ?? [])
                .filter(g =>
                    shouldLootEdgevilleUnlockItem(g.id, unlockFilterOpts)
                    && (g.id !== 556 || g.distance <= 1)
                    && g.reachable !== false
                    && g.distance <= 10
                    && canSessionLootGroundItem(s, g)
                    && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= now,
                )
                .sort((a, b) => a.distance - b.distance)[0];
            if (loot) {
                const beforeLen = s.sdk.getInventory().length;
                const beforeCount = held(s, loot.id);
                const r = await s.bot.pickupItem(loot);
                if (!r.success || (s.sdk.getInventory().length === beforeLen && held(s, loot.id) === beforeCount)) {
                    const blockedOwn = /OwnKillLootGuard|own_kill_loot_guard/i.test(`${r.reason ?? ''} ${r.message ?? ''}`);
                    failedLootUntil.set(`${loot.id}:${loot.x}:${loot.z}`, s.tick() + (blockedOwn ? 300 : 12));
                } else if ((s.sdk.getSkillXp('Herblore') ?? 0) < targetXp) {
                    identified += await cleanAndManagePackHerbs(s, targetXp, { dropJunk: true, stop: localStop });
                }
                continue;
            }

            const nearby = s.sdk.getState()?.nearbyNpcs ?? [];
            const attacker = myTargetRef >= 0
                ? nearby
                    .filter(n =>
                        n.targetIndex === myTargetRef
                        && n.reachable !== false
                        && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                        && (n.hp === null || n.hp === undefined || n.hp > 0),
                    )
                    .sort((a, b) => a.distance - b.distance)[0]
                : undefined;
            const druid = attacker ?? nearby
                .filter(n =>
                    /^chaos druid$/i.test(n.name)
                    && !n.inCombat
                    && n.reachable !== false
                    && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                    && n.x >= 3102 && n.x <= 3118 && n.z >= 9926 && n.z <= 9944,
                )
                .sort((a, b) => a.distance - b.distance)[0];
            if (!druid) {
                const curPos = s.sdk.getState()?.player;
                meleeProtect.set((curPos?.worldZ ?? 0) >= 9945);
                if (curPos && Math.max(Math.abs(curPos.worldX - spot.x), Math.abs(curPos.worldZ - spot.z)) > 4) {
                    await s.direct({ type: 'walkTo', x: spot.x, z: spot.z, running: true, reason: 'SDK' });
                }
                await waitTicks(s, 1);
                continue;
            }

            meleeProtect.set(true);
            let msgCursor = latestMsgCursor();
            const startCbtXp = combatTotalXp(s);
            const atk = await attackNpcNonBlocking(s as any, druid, { xp: () => combatTotalXp(s), stop: localStop });
            if (!atk.success) {
                unreachableNpcUntil.set(druid.index, s.tick() + 15);
                await waitTicks(s, 1);
                continue;
            }
            const attackOp = druid.optionsWithIndex?.find(o => /^attack$/i.test(o.text))?.opIndex ?? 2;
            const attackRef = { npcIndex: druid.index, optionIndex: attackOp };
            const began = s.tick();
            let idle = 0;
            while (!localStop() && s.tick() - began < 80) {
                swingTracker.observe();
                const st = s.sdk.getState();
                if (st?.dialog?.isOpen || st?.modalOpen) {
                    await s.bot.dismissBlockingUI?.().catch(() => undefined);
                }
                let refusal: DruidRefusal | null = null;
                for (const m of st?.gameMessages ?? []) {
                    const c = m.observationId ?? m.tick ?? -1;
                    if (c > msgCursor) {
                        msgCursor = c;
                        refusal = classifyDruidRefusal(m.text) ?? refusal;
                    }
                }
                if (refusal) {
                    // An NPC that targets the account is the next pick of the loop above; the clicked druid stays free.
                    const step = druidRefusalStep(refusal, { stateTick: st?.tick ?? 0, lastDamageTick: st?.player?.combat?.lastDamageTick ?? -1 });
                    if (step.kind === 'block') unreachableNpcUntil.set(druid.index, s.tick() + step.ticks);
                    else if (step.kind === 'wait' && !(myTargetRef >= 0 && st?.nearbyNpcs.some(n => n.targetIndex === myTargetRef))) await waitTicks(s, step.ticks);
                    break;
                }
                const npc = st?.nearbyNpcs.find(n => n.index === druid.index);
                if (!npc || (npc.hp !== null && npc.hp !== undefined && npc.hp <= 0)) break;
                if (combatTotalXp(s) > startCbtXp && npc.hp === 0) break;
                const targetingDruid = st?.player?.combat?.targetType === 'npc' && st.player.combat.targetIndex === druid.index;
                const druidTargetingUs = myTargetRef >= 0 && npc.targetIndex === myTargetRef;
                if (targetingDruid || druidTargetingUs) idle = 0;
                else if (++idle >= 3 && s.tick() - began >= 6) {
                    unreachableNpcUntil.set(druid.index, s.tick() + 5);
                    break;
                }
                meleeProtect.set(true);
                await weaveCooldownTick(s as any, {
                    target: attackRef,
                    canReAttack: () => !localStop(),
                    tracker: swingTracker,
                    allowBury: false,
                    allowBoostPotions: false,
                    allowLoot: false,
                });
                await waitTicks(s, 1);
            }
        }
        await moveGround(spot.x, spot.z, 2);
        await travel.walk(s as any, 'druid', EDGEVILLE_BANK, moveGround, () => false, 3);
        meleeProtect.set(false);
        const wornWep = s.sdk.getEquipment().find(e => e.slot === 3);
        if (wornWep && hasDirectChannel(s) && s.sdk.getInventory().length < 28) {
            await s.direct({ type: 'useEquipmentItem', slot: wornWep.slot, optionIndex: 1, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank deposit', () => false);
        await depositPackFastOrBot(s, () => false);
        captureOpenBank(s);
        await s.bot.closeBank();
    } finally {
        meleeProtect.set(false);
        swingTracker.dispose();
        travel.close();
    }
    return { identified, brewed, eggs };
}

// One chaos druid trip from a bank: the bank turnaround, the walk in, the room loop and the walk back to the bank.
type DruidRoomTrip = {
    bank: { x: number; z: number; level: number };
    label: string;
    // Yanille: the lockpick of the room door goes with the trip.
    lockpick: boolean;
    spot: { x: number; z: number; level: number };
    roomBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    // A string is a reason not to enter the site (a player who can attack the account there): the trip goes back.
    walkIn: (moveGround: (x: number, z: number, tol?: number) => Promise<boolean>, stop: () => boolean) => Promise<string | void>;
    walkOut: (moveGround: (x: number, z: number, tol?: number) => Promise<boolean>) => Promise<unknown>;
    // A reason to leave the site now (a player who can attack the account); the walk back starts at once.
    danger?: () => string | null;
    close?: () => void;
};

async function runDruidRoomTrip(
    s: Session,
    trip: DruidRoomTrip,
    opts: { cap: number; targetXp: number; ignoreGuams: boolean; stop: () => boolean; earlyLeave?: () => boolean; eggWant?: number },
): Promise<{ kills: number; identified: number; eggs: number; danger: string | null }> {
    const start = s.tick();
    const localStop = () => opts.stop() || s.tick() - start >= opts.cap || (s.sdk.getSkillXp('Herblore') ?? 0) >= opts.targetXp;
    try {
        const eqWep = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
        if (!eqWep || !MELEE_WEAPONS.includes(eqWep as any) || SPLASH_OR_NON_WEAPONS.has(eqWep)) {
            await prepareHerbloreCombatGear(s, trip.bank, localStop);
        }
        await openBankAt(s, trip.bank, `${trip.label} trip`, localStop);
        const hasLockpick = held(s, LOCKPICK_ID) > 0;
        const lockRow = trip.lockpick ? s.sdk.getState()?.bank.items.find(i => i.id === LOCKPICK_ID && i.count > 0) : undefined;
        if (trip.lockpick && !hasLockpick && !lockRow) throw Error(`missing lockpick (1523) for ${trip.label} druids`);
        const needLockpick = trip.lockpick && !hasLockpick;
        const keepLockpick = trip.lockpick && hasLockpick;
        const heldFood = FOODS.reduce((n, id) => n + held(s, id), 0);
        const food = yanilleTripFoodWithdraw(s.sdk.getSkill('Hitpoints')?.level ?? 99, heldFood, s.sdk.getState()?.bank.items ?? []);
        const depIds = [...new Set(s.sdk.getInventory().filter(i => !(keepLockpick && i.id === LOCKPICK_ID) && !FOODS.includes(i.id)).map(i => i.id))];
        const prayerState = s.sdk.getState()?.prayers;
        const prayerPot = druidTripPrayerWithdraw(prayerState?.prayerPoints ?? 0, prayerState?.prayerLevel ?? 0, s.sdk.getState()?.bank.items ?? []);
        const turnOk = hasDirectChannel(s)
            ? await trySingleTickBankTurnaround(s, {
                  depositIds: depIds,
                  withdraws: [
                      ...(needLockpick ? [{ id: LOCKPICK_ID, amount: 1 }] : []),
                      ...(food ? [{ id: food.row.id, amount: food.amount }] : []),
                      ...(prayerPot ? [{ id: prayerPot.row.id, amount: 1 }] : []),
                  ],
                  closeBank: true,
                  stop: localStop,
                  timeoutTicks: 8,
              })
            : 'fallback';
        if (turnOk !== 'ok') {
            await depositPackFastOrBot(s, localStop, new Set([keepLockpick ? LOCKPICK_ID : 995, ...FOODS]));
            const pulls = [
                ...(needLockpick && lockRow ? [{ row: lockRow, amount: 1 }] : []),
                ...(food ? [food] : []),
                ...(prayerPot ? [prayerPot] : []),
            ];
            if (pulls.length > 0) {
                if (hasDirectChannel(s)) {
                    await withdrawItemsBatchFast(s, pulls.map(p => ({ id: p.row.id, amount: p.amount, name: p.row.name })), { stop: localStop, timeoutTicks: 8 });
                } else {
                    for (const p of pulls) {
                        const before = held(s, p.row.id);
                        await s.bot.withdrawItem(p.row, p.amount);
                        await waitUntil(s, () => held(s, p.row.id) > before || localStop(), { timeoutTicks: 8 });
                    }
                }
            }
            await closeBankForWalk(s);
        }
        if (prayerPot) await drinkDruidPrayer(s, localStop);

        const walker = await sessionWalker(s as any);
        const moveGround = async (x: number, z: number, tol = 2) => {
            const r = await walkPath(walker, [{ x, z, tol }], { maxTicks: 120 });
            const p = s.sdk.getState()?.player;
            return r.ok || (!!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= Math.max(tol, 3));
        };
        let danger: string | null = null;
        const dangerNow = () => {
            if (danger === null && trip.danger) danger = trip.danger();
            return danger !== null;
        };
        const refused = await trip.walkIn(moveGround, localStop);
        if (typeof refused === 'string') danger = refused;
        const ignoreSet = new Set(opts.ignoreGuams ? [199, 561] : [561]);
        const res = danger !== null ? { kills: 0, identified: 0, eggs: 0 } : await runFastDruidRoomLoop(s, {
            spot: trip.spot,
            roomBounds: trip.roomBounds,
            protectIndex: undefined,
            lootIds: DRUID_LOOT_IDS,
            ignoreIds: id => {
                if (ignoreSet.has(id)) return true;
                if (id === 563) return ((CACHED_BANK_BY_SESSION.get(s.sdk)?.[563] ?? 0) + held(s, 563)) >= 24;
                if (id === 556) return ((CACHED_BANK_BY_SESSION.get(s.sdk)?.[556] ?? 0) + held(s, 556)) >= 100;
                if (id === 557) return ((CACHED_BANK_BY_SESSION.get(s.sdk)?.[557] ?? 0) + held(s, 557)) >= 100;
                return false;
            },
            closeOnlyIds: opts.ignoreGuams ? YANILLE_LOW_HERB_IDS : undefined,
            targetXp: opts.targetXp,
            cap: Math.max(200, opts.cap - (s.tick() - start)),
            dropJunk: true,
            eggWant: opts.eggWant,
            // The danger check runs in each tick of the loop, the combat ticks included.
            stop: () => localStop() || dangerNow(),
            onCycle: async () => {
                if (opts.earlyLeave?.()) return 'done';
                return druidTripReady(s, opts.targetXp) ? 'done' : 'continue';
            },
        });
        if (danger) {
            const p = s.sdk.getState()?.player;
            console.log('DRUID_DANGER ' + JSON.stringify({ site: trip.label, reason: danger, tick: s.tick(), x: p?.worldX, z: p?.worldZ }));
        }
        await trip.walkOut(moveGround);
        await openBankAt(s, trip.bank, `${trip.label} bank druid deposit`, () => false);
        await depositPackFastOrBot(s, () => false);
        captureOpenBank(s);
        await s.bot.closeBank();
        return { ...res, danger };
    } finally {
        trip.close?.();
    }
}

async function gatherYanilleDruidsFast(
    s: Session,
    opts: { cap: number; targetXp: number; ignoreGuams: boolean; stop: () => boolean; earlyLeave?: () => boolean },
): Promise<{ kills: number; identified: number; eggs: number }> {
    const travel = createYanilleTravel();
    const spot = { x: 2613, z: 9485, level: 0 };
    return runDruidRoomTrip(s, {
        bank: YANILLE_BANK,
        label: 'Yanille',
        lockpick: true,
        spot,
        roomBounds: DRUID_SITE_BOUNDS.yanille,
        walkIn: async (moveGround, stop) => { await travel.walk(s as any, 'yanille_druid', spot, moveGround, stop, 2); },
        walkOut: moveGround => travel.walk(s as any, 'yanille_druid', YANILLE_BANK, moveGround, () => false, 3),
    }, opts);
}

// The 11 chaos druids past the Edgeville dungeon's Wilderness gate (maps/m48_155.jm2), Wilderness level 1 to 3.
export const EDGEVILLE_DRUID_SPOT = { x: 3110, z: 9936, level: 0 } as const;

/** Wilderness level of a tile, the dungeon under the Wilderness (z 9920 to 10367) included; 0 outside. */
export function druidWildLevel(x: number, z: number): number {
    if (x < 2944 || x > 3391) return 0;
    if (z >= 9920 && z <= 10367) return Math.floor((z - 9920) / 8) + 1;
    if (z >= 3520 && z <= 3967) return Math.floor((z - 3520) / 8) + 1;
    return 0;
}

/**
 * The first player in view who can attack the account now: both stand in the Wilderness and the combat gap is no more
 * than the lower Wilderness level (pvp_combat.rs2). `ours` holds lower-case fleet names (fleetNames), which do not count.
 */
export function edgevilleDruidThreat(
    me: { worldX: number; worldZ: number; combatLevel: number } | null | undefined,
    players: readonly { name: string; x: number; z: number; combatLevel: number }[],
    ours: ReadonlySet<string>,
): { name: string; combatLevel: number; x: number; z: number } | null {
    if (!me) return null;
    const mine = druidWildLevel(me.worldX, me.worldZ);
    if (mine <= 0) return null;
    for (const p of players) {
        if (ours.has(p.name.toLowerCase())) continue;
        const theirs = druidWildLevel(p.x, p.z);
        if (theirs > 0 && Math.abs(me.combatLevel - p.combatLevel) <= Math.min(mine, theirs)) {
            return { name: p.name, combatLevel: p.combatLevel, x: p.x, z: p.z };
        }
    }
    return null;
}

async function gatherEdgevilleDruidsTrip(
    s: Session,
    opts: { cap: number; targetXp: number; ignoreGuams: boolean; stop: () => boolean; earlyLeave?: () => boolean; eggWant?: number; siteList: boolean },
): Promise<{ kills: number; identified: number; eggs: number; danger: string | null }> {
    const travel = createEdgevilleTravel(s as any, true);
    const ours = fleetNames();
    // A player at the druids who could attack the account there, seen from the gate (Wilderness level 0).
    const threatAtSpot = () => {
        const st = s.sdk.getState();
        const me = st?.player;
        return me ? edgevilleDruidThreat({ worldX: EDGEVILLE_DRUID_SPOT.x, worldZ: EDGEVILLE_DRUID_SPOT.z, combatLevel: me.combatLevel }, st?.nearbyPlayers ?? [], ours) : null;
    };
    return runDruidRoomTrip(s, {
        bank: EDGEVILLE_BANK,
        label: 'Edgeville',
        lockpick: false,
        spot: EDGEVILLE_DRUID_SPOT,
        roomBounds: DRUID_SITE_BOUNDS.edgeville,
        walkIn: async (moveGround, stop) => {
            await travel.walk(s as any, 'druid', EDGEVILLE_GATE_NORTH, moveGround, stop, 1);
            for (let waited = 0; !stop(); waited++) {
                const t = threatAtSpot();
                const step = edgevilleReentryStep({ threat: !!t, waited, siteList: opts.siteList });
                if (step === 'enter') break;
                if (step === 'leave') return `attackable player ${t!.name} (combat ${t!.combatLevel}) at ${t!.x},${t!.z} seen from the gate`;
                await waitTicks(s, 1);
            }
            if (stop()) return;
            await travel.walk(s as any, 'druid', EDGEVILLE_DRUID_SPOT, moveGround, stop, 2);
        },
        // The route back goes south through the Wilderness gate first: the escape from a player who can attack.
        walkOut: moveGround => travel.walk(s as any, 'druid', EDGEVILLE_BANK, moveGround, () => false, 3),
        danger: () => {
            const st = s.sdk.getState();
            const t = edgevilleDruidThreat(st?.player, st?.nearbyPlayers ?? [], ours);
            return t ? `attackable player ${t.name} (combat ${t.combatLevel}) at ${t.x},${t.z}` : null;
        },
        close: () => travel.close(),
    }, opts);
}

// A failed cross-country bank query can leave a usable gathering site at the
// departure bank. Only opt in for the actual bank pair and configured sites.
/** The bank, walk and teleport steps of a goutweed trip (goutweed.ts runGoutweedTrip), on this driver's helpers. */
export function createGoutweedDeps(
    s: Session,
    stop: () => boolean,
    replenishRunes?: GoutweedTripDeps['replenishRunes'],
): GoutweedTripDeps {
    let walkClosedAt = -1;
    const closeBankForTeleport = async () => {
        if (!s.sdk.getState()?.bank?.isOpen || s.tick() === walkClosedAt) return;
        // Rev 289 isComponentVisible rejects magic tab IfButton (1151) while bank ModalState.SIDE is open;
        // leaveBank sends deferred CloseModal (end-of-tick), so wait for bankShut if it already ran this tick,
        // otherwise close synchronously via walkCloseBank (MOVE_GAMECLICK 234 -> MoveClickHandler clearPendingAction).
        if (bankLeftThisTick(s)) {
            await bankShut(s);
            return;
        }
        if (hasDirectChannel(s) && (await walkCloseBank(s).catch(() => false))) {
            walkClosedAt = s.tick();
            return;
        }
        await leaveBank(s as any);
        await bankShut(s);
    };
    return {
        openBank: bank => openBankAt(s, bank, 'goutweed runes', stop),
        withdraw: async items => {
            await withdrawItemsBatchFast(s, items, { stop, timeoutTicks: 8 });
            captureOpenBank(s);
        },
        leaveBank: closeBankForTeleport,
        walk: (to, label) => walkToTile(s, to, label, stop, 1),
        teleport: async spell => {
            const p = s.sdk.getState()?.player;
            if (!p) return false;
            await closeBankForTeleport();
            await s.direct({ type: 'clickComponent', componentId: componentId(nativeTeleport(spell).component), reason: 'SDK' });
            return waitUntil(s, () => {
                const cur = s.sdk.getState()?.player;
                return stop() || (!!cur && (Math.abs(cur.worldX - p.worldX) > 20 || Math.abs(cur.worldZ - p.worldZ) > 20));
            }, { timeoutTicks: 8 });
        },
        ...(replenishRunes ? { replenishRunes } : {}),
    };
}

export function druidBankAlternative(sites: readonly DruidSite[] | undefined, key: string): DruidSite[] | undefined {
    if (!sites || sites.length < 2) return;
    const [x, z, plane, tx, tz, targetPlane] = key.split(',').map(Number);
    if (plane !== 0 || targetPlane !== 0 || !x || !z) return;
    const banks = { yanille: YANILLE_BANK, ardougne: ARDY_NORTH_BANK, taverley: FALADOR_WEST_BANK, edgeville: EDGEVILLE_BANK };
    const blocked = sites.find(site => banks[site].x === tx && banks[site].z === tz);
    if (!blocked) return;
    // Neither eastern site needs a quest, key or skill unlock. Ordinary trip guards still apply.
    const local = sites.find(site => site !== blocked && (site === 'taverley' || site === 'edgeville')
        && Math.max(Math.abs(banks[site].x - x), Math.abs(banks[site].z - z)) <= 14);
    if (!local) return;
    return [local, ...sites.filter(site => site !== blocked && site !== local)];
}

export function druidTripOptions(opts: HerbloreDruidsOptions, prepared?: ColdTrip): HerbloreDruidsOptions {
    const sites = prepared?.preferOtherSource && druidBankAlternative(opts.sites, prepared.key);
    return sites ? { ...opts, sites, site: sites[0] } : opts;
}

// A successful offline search hands the same trip object to the retry. Keep
// shop progress only for that handoff, never for a fresh run or a site switch.
const DRUID_SHOPS_BY_TRIP = new WeakMap<ColdTrip, boolean>();

export function rememberDruidTripTimeout(trip: ColdTrip, sites: readonly DruidSite[] | undefined, checkedEyes: boolean, failure: string) {
    const room = failure.includes('trip walk failed: route-service timeout');
    if (!room && !/combat gear (?:startup )?bank walk failed: route-service timeout/.test(failure)) return;
    if (room && druidBankAlternative(sites, trip.key)) trip.gatherAlternatives = true;
    DRUID_SHOPS_BY_TRIP.set(trip, checkedEyes);
}

export function resumeDruidSupplies(
    trip: ColdTrip | undefined,
    player: { worldX: number; worldZ: number; level: number } | null | undefined,
    hub: { x: number; z: number; level: number },
) {
    if (!trip?.take || !player) return;
    const checkedEyes = DRUID_SHOPS_BY_TRIP.get(trip);
    if (checkedEyes === undefined || trip.key !== [player.worldX, player.worldZ, player.level, hub.x, hub.z, hub.level].join(',')) return;
    // Watchtower uses a separate map. Surface distance ranks Falador ahead
    // of Yanille. Ask the normal walker for the prepared destination instead.
    return { startBank: hub, checkedEyes };
}

/**
 * The site memory file of the session's account. A plan-row step runs on a borrowed session that hides its lifecycle
 * (plan-row-live.ts borrowSession); the lending session holds it. Live IronKilt plan-72 wrote no druid-sites.json, so
 * a restart chose its first site from the census alone.
 */
export function druidSiteMemoryFile(s: Session): string | undefined {
    let cur: Session | undefined = s;
    for (let depth = 0; cur && depth < 4; depth++) {
        if (cur.lifecycle) return liveSiteMemoryFile(cur.lifecycle.account, cur.lifecycle.server);
        cur = borrowedFrom(cur);
    }
    return undefined;
}

export async function runHerbloreDruids(
    s: Session,
    opts: HerbloreDruidsOptions,
): Promise<HerbloreDruidsResult> {
    const scope = coldTripScope.getStore();
    opts = druidTripOptions(opts, scope?.prepared);
    const start = s.tick();
    const startXp = s.sdk.getSkillXp('Herblore') ?? 0;
    const startLevel = levelForXp(startXp);
    const targetXp = xpForLevel(opts.targetLevel);
    // Digsite can satisfy the unlock before the row runner has a status file. The Edgeville
    // trip also hunts law runes, so its own stop condition is stricter than the skill gate.
    if (opts.targetLevel <= 34 && !opts.site && startXp >= targetXp && startLevel >= opts.targetLevel) {
        return {
            ok: true, startLevel, level: startLevel, targetLevel: opts.targetLevel, xpGain: 0,
            identified: 0, brewed: 0, druidTrips: 0, vialsPicked: 0, vialsFilled: 0,
            secondariesGathered: 0, ticks: s.tick() - start, failure: '',
        };
    }
    const stop = () => !!opts.stop?.() || s.tick() - start >= opts.cap;
    const currentXp = () => s.sdk.getSkillXp('Herblore') ?? 0;
    const currentLevel = () => levelForXp(currentXp());

    let identified = 0;
    let brewed = 0;
    let druidTrips = 0;
    let vialsPicked = 0;
    let vialsFilled = 0;
    let secondariesGathered = 0;
    let failure = '';
    let checkedEyes = false;

    const defaultBank = () => {
        const agility = s.sdk.getSkill('Agility')?.baseLevel ?? 1;
        const thieving = s.sdk.getSkill('Thieving')?.baseLevel ?? 1;
        const site = chooseDruidSite({ agility, thieving, hasLockpick: true, preferred: opts.site });
        return site === 'yanille' ? YANILLE_BANK : site === 'ardougne' ? ARDY_NORTH_BANK : site === 'edgeville' ? EDGEVILLE_BANK : FALADOR_WEST_BANK;
    };

    try {
        await leaveYanilleDruidRoom(s, stop);
        const hubBank = defaultBank();
        const supplyRun = opts.shopSupplies && opts.targetLevel === 99 && !opts.reserveHighHerbsFor34;
        const retry = supplyRun ? resumeDruidSupplies(scope?.prepared, s.sdk.getState()?.player, hubBank) : undefined;
        checkedEyes = retry?.checkedEyes ?? false;
        const supplyBank = supplyRun && !retry && druidSupplyBank(s, hubBank, targetXp - currentXp());
        // A skipped vial buy waits for an Ardougne trip, which banks near Aemad's.
        let waterDeferred = false;
        if (supplyBank) {
            await refreshBankStock(s, supplyBank, stop);
            waterDeferred = await stockDruidSupplies(s, 'ardy', targetXp, stop, opts.useWizardsVials, opts.herbSource) === 'skipped';
            if (stop()) throw Error('stopped during Herblore supply trip');
        }
        if (opts.targetLevel <= 34 && !opts.site) {
            await prepareUnlockCombatGear(s, EDGEVILLE_BANK, stop);
            const unlockRes = await gatherEdgevilleUnlock34(s, targetXp, opts.cap, stop);
            identified += unlockRes.identified;
            brewed += unlockRes.brewed;
            secondariesGathered += unlockRes.eggs;
            druidTrips = 1;
        } else if (opts.herbSource === 'goutweed') {
            // Goutweed never fights Chaos Druids and teleports directly from the nearest bank; avoid walking
            // Ardougne -> Yanille after Aemad supplies just for druid combat gear prep.
            if (!supplyBank) await refreshBankStock(s, retry?.startBank ?? nearestHerbloreBank(s, hubBank), stop);
        } else {
            await prepareHerbloreCombatGear(s, hubBank, stop, retry?.startBank);
        }

        const reserveExclude = opts.reserveHighHerbsFor34
            ? new Set<string>(['prayer', 'super_attack', 'super_antipoison', 'fishing', 'super_str', 'weapon_poison', 'super_def', 'antifire', 'ranging', 'magic'])
            : undefined;

        let rootHunts = 0;
        const strengthPlan = (stock: Stock) => planSlayerStrength({
            goal: opts.slayerStrength ?? 0,
            slayerXp: s.sdk.getSkillXp('Slayer') ?? 0,
            level: currentLevel(),
            stock,
            remXp: Math.max(0, targetXp - currentXp()),
            hunts: opts.rootCamp ? ROOT_HUNTS - rootHunts : 0,
        });
        /** The hunt of the next snape trip, or undefined for a plain trip. It wields the melee kit at the Falador bank. */
        const prepareRootHunt = async (camp: RootCamp, roots: number): Promise<((stop: () => boolean) => Promise<void>) | undefined> => {
            rootHunts++;
            let others: number | null = null, read = false;
            void camp.others().then(n => { others = n; read = true; }, () => { read = true; });
            await openBankAt(s, FALADOR_WEST_BANK, 'root hunt kit', stop);
            await waitUntil(s, () => read || stop(), { timeoutTicks: 10 });
            if (stop() || !rootCampOpen(others)) {
                console.log('HERB_ROOT_HUNT ' + JSON.stringify({ skipped: 'crowded', others, want: roots, tick: s.tick() }));
                return undefined;
            }
            await depositPackFastOrBot(s, stop);
            await reconcileCombatLoadout(s, { style: 'melee', trainSkill: 'Strength', bankOpen: true, leaveBankOpen: true, label: 'root hunt', stop });
            return async huntStop => {
                const from = s.tick();
                const snapeRoom = 27 - s.sdk.getInventory().length - roots;
                const res = await runFastDruidRoomLoop(s, {
                    npc: /^hobgoblin$/i,
                    spot: camp.spot,
                    roomBounds: camp.box,
                    lootIds: new Set([LIMPWURT_ROOT_ID, SNAPE_GRASS_ID]),
                    ignoreIds: id => id === SNAPE_GRASS_ID && held(s, SNAPE_GRASS_ID) >= snapeRoom,
                    targetXp,
                    cap: roots * ROOT_TICKS_CAP,
                    dropJunk: false,
                    stop: huntStop,
                    onCycle: async () => held(s, LIMPWURT_ROOT_ID) >= roots ? 'done' : 'continue',
                });
                console.log('HERB_ROOT_HUNT ' + JSON.stringify({
                    want: roots, roots: held(s, LIMPWURT_ROOT_ID), snape: held(s, SNAPE_GRASS_ID), kills: res.kills, others, ticks: s.tick() - from, tick: s.tick(),
                }));
            };
        };

        const runSecondaryGather = async (method: SecondarySourceKind, want: number): Promise<void> => {
            const rem = Math.max(200, opts.cap - (s.tick() - start));
            const remXp = Math.max(0, targetXp - currentXp());
            const roots = method === 'snape' ? strengthPlan(currentStock(s)).roots : 0;
            const hunt = opts.rootCamp && roots > 0 && (s.sdk.getSkill('Hitpoints')?.level ?? 0) >= ROOT_HUNT_MIN_HP
                ? await prepareRootHunt(opts.rootCamp, roots)
                : undefined;
            const stockNow = currentStock(s);
            const readyXp = readyStockBrewXp(currentLevel(), stockNow, reserveExclude);
            const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
            const faladorTeleRunes = opts.herbSource === 'goutweed' && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 37
                ? goutweedSupplyFaladorRunes(wornWeapon, stockNow, remXp, 1)
                : [];
            const eggOutboundRunes = method === 'eggs' && faladorTeleRunes.length > 0
                ? goutweedSupplyVarrockRunes(wornWeapon, stockNow, remXp, 1)
                : [];
            const eggRuneSlots = new Set([...faladorTeleRunes.map(r => r.id), ...eggOutboundRunes.map(r => r.id)]).size;
            // Edgeville red spiders' eggs spawn in waves of 6 every 100 ticks: snap full packs to 24 (4 waves) so
            // we never wait 87 ticks for a lone 25th egg (also leaves 4 slots for outbound Varrock + return Falador runes).
            const maxSlots = faladorTeleRunes.length > 0 && (method === 'eggs' || method === 'snape' || method === 'scales')
                ? method === 'eggs'
                    ? Math.min(24, 28 - eggRuneSlots)
                    : (method === 'scales' ? 21 : 28) - faladorTeleRunes.length
                : undefined;
            const wantBatch = capSecondaryBatchToTargetXp(method, want, remXp, readyXp, {
                herbSource: opts.herbSource,
                maxSlots,
            });
            if (method === 'eggs') {
                secondariesGathered += await gatherGroundSpawns(s, {
                    itemId: RED_SPIDERS_EGGS_ID,
                    bankTile: EDGEVILLE_BANK,
                    spawns: EDGEVILLE_EGG_SPAWNS,
                    want: wantBatch,
                    cap: Math.min(1800, rem),
                    stop,
                    travel: createEdgevilleTravel(s as any, true),
                    ...(faladorTeleRunes.length > 0 ? { returnTeleBank: FALADOR_WEST_BANK, returnTeleRunes: faladorTeleRunes } : {}),
                    ...(eggOutboundRunes.length > 0 ? { outboundTele: { spell: 'varrock' as const, runes: eggOutboundRunes } } : {}),
                });
            } else if (method === 'snape') {
                secondariesGathered += await gatherGroundSpawns(s, {
                    itemId: SNAPE_GRASS_ID,
                    bankTile: FALADOR_WEST_BANK,
                    spawns: RIMMINGTON_SNAPE_SPAWNS,
                    want: wantBatch,
                    cap: Math.min(1800 + (hunt ? roots * ROOT_TICKS_CAP : 0), rem),
                    stop,
                    ...(hunt ? { hunt } : {}),
                    ...(faladorTeleRunes.length > 0 ? { returnTeleBank: FALADOR_WEST_BANK, returnTeleRunes: faladorTeleRunes } : {}),
                });
            } else {
                const combatTarget = method === 'limpwurt' ? 'giant' : method === 'scales' ? 'taverley_scales' : 'unicorn';
                const combatBank = secondaryCombatBank(method);
                await walkToTile(s, combatBank, `secondary ${combatTarget} bank`, stop, 4);
                await prepareSecondaryBank(s, combatBank, combatTarget, stop);
                if (s.sdk.getState()?.bank?.isOpen) await closeBankForWalk(s);
                if (stop()) return;
                const prevBotAttack = s.bot.attack;
                let gRes: Awaited<ReturnType<typeof runGenericCombatSession>>;
                try {
                    gRes = await runGenericCombatSession(s as any, {
                        target: combatTarget,
                        cap: Math.min(2500, rem),
                        maximum: method === 'scales' ? wantBatch : Math.max(1, wantBatch * 2),
                        includeGlobalLoot: false,
                        ...(method === 'scales' && faladorTeleRunes.length > 0 ? { returnTeleport: 'falador' as const } : {}),
                        stop,
                    });
                } finally {
                    s.bot.attack = prevBotAttack;
                }
                if (secondaryGatherProducedNothing(gRes)) throw Error(`secondary gather ${combatTarget} failed: ${gRes.detail}`);
                await refreshBankStock(s, nearestHerbloreBank(s, hubBank), stop);
                secondariesGathered += Math.max(1, want);
            }
        };

        // A live account starts from the sites it measured in an earlier run (druid-site-memory-store.ts).
        const siteMemoryFile = opts.sites ? druidSiteMemoryFile(s) : undefined;
        let siteMemory: SiteMemory = siteMemoryFile ? loadSiteMemory(siteMemoryFile, { nowMs: Date.now(), tick: s.tick(), trip: druidTrips }) : {};
        if (siteMemoryFile && Object.keys(siteMemory).length) console.log('DRUID_SITE_MEMORY_LOADED ' + JSON.stringify(siteMemory));
        let lastSite: DruidSite | undefined;
        let tripStartXp = currentXp();
        let lastTripHerbs = 0;
        let goutweedRuneRestocks = 0;
        const replenishGoutweedRunes: NonNullable<GoutweedTripDeps['replenishRunes']> = async (missing, bank) => {
            if (stop() || goutweedRuneRestocks >= MAX_GOUTWEED_RUNE_RESTOCKS) return false;
            const magic = s.sdk.getSkill('Magic')?.baseLevel ?? s.sdk.getSkill('Magic')?.level ?? 1;
            if (magic < 66) return false;
            const wornWeapon = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
            const remainingXp = Math.max(0, targetXp - currentXp());
            const plan = goutweedReplenishPlan(bank, remainingXp, wornWeapon);
            if (!plan.affordable || !plan.lines.length) return false;
            goutweedRuneRestocks++;
            console.log('GOUTWEED_RUNE_RESTOCK ' + JSON.stringify({
                attempt: goutweedRuneRestocks,
                trips: plan.trips,
                remainingXp,
                missing,
                lines: plan.lines.map(l => ({ id: l.id, target: l.target, short: l.short })),
                tick: s.tick(),
            }));
            const { runShopBuy } = await import('../market/shop-buy');
            for (const line of plan.lines) {
                if (stop()) break;
                const result = await runShopBuy(s, {
                    mode: 'shop-buy',
                    profile: line.id === 555 ? 'magic_guild_elemental' : 'magic_guild',
                    items: line.pattern,
                    stockTarget: line.target,
                    maxItems: line.short,
                    stopAtTarget: true,
                    bankPack: true,
                    bankAt: 0,
                    maxSpend: line.maxSpend,
                    float: line.maxSpend,
                    noBuyTicks: 10,
                    cap: 600,
                }, stop);
                console.log(`GOUTWEED_RUNE_RESTOCK_BUY id=${line.id} ${result.summary}`);
                if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop();
                if (result.strandedOnDeck || result.stop === 'combat-blocked') return false;
            }
            if (stop()) return false;
            await refreshBankStock(s, YANILLE_BANK, stop);
            const after = currentStock(s);
            return missing.every(m => (after[m.id] ?? 0) >= m.amount);
        };
        const goutweedDeps = createGoutweedDeps(s, stop, replenishGoutweedRunes);
        // Eggs the last Edgeville druid trip with an egg want picked up (eggsInDruidTrip).
        let lastTripEggs: number | undefined;
        // The needs of chooseDruidSite: Yanille's door takes Thieving 82 (a missing lockpick is fetched) and Agility 57,
        // Ardougne's tower door Thieving 46, Taverley and Edgeville none.
        const siteEligible = (site: DruidSite) => {
            const agility = s.sdk.getSkill('Agility')?.baseLevel ?? 1;
            const thieving = s.sdk.getSkill('Thieving')?.baseLevel ?? 1;
            if (site === 'yanille') return agility >= 57 && thieving >= 82;
            if (site === 'ardougne') return thieving >= 46;
            return true;
        };
        // The census before the login holds for CONTESTED_MEMORY_ALL_TICKS from the first tick of the run.
        let siteCensus: SiteCensus | undefined = opts.sites && opts.siteCensus ? { others: opts.siteCensus, tick: start } : undefined;
        const siteScope = () => ({ sites: (opts.sites ?? []).filter(siteEligible), tick: s.tick(), census: siteCensus });

        while (currentXp() < targetXp && !stop()) {
            const stock = currentStock(s);
            const activeBank = nearestHerbloreBank(s, hubBank);
            // Include the previous trip's bank brews when estimating XP per harvested herb.
            const gained = currentXp() - tripStartXp;
            const herbsLeft = lastTripHerbs && gained > 0 ? Math.ceil((targetXp - currentXp()) * lastTripHerbs / gained) : undefined;
            const preferredSite = opts.sites
                ? chooseContestAwareSite({ order: opts.sites, eligible: siteEligible, memory: siteMemory, trip: druidTrips, tick: s.tick(), from: lastSite, herbsLeft, census: siteCensus }) ?? opts.site
                : opts.site;
            const strength = strengthPlan(stock);
            let action = planStrictHerbloreAction({
                level: currentLevel(),
                xp: currentXp(),
                targetXp,
                stock: stockWithoutHeldKwuarm(stock, strength.hold),
                magic: s.sdk.getSkill('Magic')?.baseLevel ?? 1,
                agility: s.sdk.getSkill('Agility')?.baseLevel ?? 1,
                thieving: s.sdk.getSkill('Thieving')?.baseLevel ?? 1,
                hasLockpick: (stock[LOCKPICK_ID] ?? 0) > 0,
                useWizardsVials: opts.useWizardsVials,
                reserveHighHerbsFor34: opts.reserveHighHerbsFor34,
                preferredSite,
            });
            if (action.kind !== 'done' && action.kind !== 'identify' && strength.brew > 0) {
                action = { kind: 'brew', recipe: RECIPES.super_str!, max: strength.brew };
            } else if ((action.kind === 'gather_secondary' || action.kind === 'gather_druids') && strength.vials > 0 && targetXp - currentXp() < 45_000
                && opts.useWizardsVials && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 66 && (stock[VIAL_WATER_ID] ?? 0) === 0) {
                // The last trips of the stage can need no other vial.
                action = { kind: 'gather_vials', want: strength.vials };
            }
            console.log('HERBLORE_DRUIDS_PLAN ' + JSON.stringify({ kind: action.kind, level: currentLevel(), xp: currentXp(), tick: s.tick() }));

            if (action.kind === 'done') break;
            if (action.kind === 'identify') {
                identified += await identifyAtBank5PerTick(s, action.dirtyIds, activeBank, targetXp, stop, true);
                continue;
            }
            if (supplyRun && !checkedEyes && opts.herbSource === 'goutweed' && activeBank === FALADOR_WEST_BANK) {
                checkedEyes = true;
                await stockDruidSupplies(s, 'taverley', targetXp, stop, opts.useWizardsVials, opts.herbSource);
                continue;
            }
            if (action.kind === 'grind') {
                await grindAtBank(s, action.rawId, action.secId, activeBank, stop, true);
                continue;
            }
            if (action.kind === 'brew') {
                const made = await brewAtBank5PerTick(s, action.recipe, activeBank, targetXp, stop, true, action.max);
                brewed += made;
                if (action.max !== undefined) console.log('HERB_SLAYER_STRENGTH ' + JSON.stringify({ made, want: action.max, tick: s.tick() }));
                continue;
            }
            if (action.kind === 'gather_vials') {
                if (s.sdk.getState()?.bank?.isOpen) await closeBankForWalk(s);
                if (await buyObliVials(s, targetXp, stop)) continue;
                const remXp = Math.max(0, targetXp - currentXp());
                const targetVials = vialsNeededForTargetXp(currentLevel(), currentStock(s), remXp, reserveExclude);
                const vRes = await gatherWizardsGuildVials(s, {
                    targetVials, cap: Math.min(3500, opts.cap - (s.tick() - start)), stop,
                    reusePotions: opts.targetLevel === 99 && !opts.reserveHighHerbsFor34,
                });
                vialsPicked += vRes.vialsEmptyPicked;
                vialsFilled += vRes.vialsWaterBanked;
                if (!vRes.ok && !vRes.vialsWaterBanked && !stop()) throw Error(`vial trip failed: ${vRes.failure}`);
                continue;
            }
            // At Edgeville the eggs lie next to the druids: a druid trip picks them up (druid-loop-steps.ts).
            const eggWant = action.kind === 'gather_secondary' && opts.herbSource !== 'goutweed' && siteEligible('edgeville')
                && eggsInDruidTrip({ method: action.method, site: preferredSite, lastTripEggs })
                ? action.want
                : 0;
            if (action.kind === 'gather_secondary' && eggWant === 0) {
                if (action.method !== 'eggs' && action.method !== 'snape' && s.sdk.getState()?.bank?.isOpen
                    && !secondaryKeepsBankOpen(action.method, s.sdk.getState()?.player)) {
                    await closeBankForWalk(s);
                }
                await runSecondaryGather(action.method, action.want);
                // Snape grass and blue dragon scales both bank at Falador west: take the other one while there
                // instead of a second Yanille-Falador round trip later.
                const remXpAfter = Math.max(0, targetXp - currentXp());
                const chained = opts.reserveHighHerbsFor34 ? null : faladorChainedSecondary(
                    action.method, currentLevel(), stockWithoutHeldKwuarm(currentStock(s), strengthPlan(currentStock(s)).hold), remXpAfter,
                );
                if (chained && currentXp() < targetXp && !stop()) {
                    console.log('HERBLORE_DRUIDS_CHAIN ' + JSON.stringify({ after: action.method, method: chained.method, want: chained.want, tick: s.tick() }));
                    await runSecondaryGather(chained.method, chained.want);
                }
                if (supplyRun && !checkedEyes && (action.method === 'snape' || action.method === 'scales')) {
                    checkedEyes = true;
                    await stockDruidSupplies(s, opts.herbSource === 'goutweed' ? 'taverley' : 'betty', targetXp, stop, opts.useWizardsVials, opts.herbSource);
                }
                continue;
            }

            if (druidTrips >= opts.maxDruidTrips) {
                failure = `reached maxDruidTrips (${opts.maxDruidTrips})`;
                break;
            }
            druidTrips++;
            if (opts.herbSource === 'goutweed') {
                tripStartXp = currentXp();
                const remXpNow = Math.max(0, targetXp - currentXp());
                const tripsLeft = goutweedTripsRemaining(remXpNow);
                const want = goutweedTripWant(remXpNow, readyStockBrewXp(currentLevel(), currentStock(s), reserveExclude));
                const trip = await runGoutweedTrip(s, goutweedDeps, {
                    bank: activeBank,
                    stop,
                    tripsLeft,
                    ...(want !== undefined ? { want } : {}),
                });
                lastTripHerbs = trip.herbs;
                if (trip.herbs === 0 && trip.goutweed === 0 && !stop()) throw Error(`goutweed trip ${druidTrips} gave no herbs`);
                continue;
            }
            if (s.sdk.getState()?.bank?.isOpen) await closeBankForWalk(s);
            const rem = Math.max(200, opts.cap - (s.tick() - start));
            const trip = druidTrips;
            const site: DruidSite = action.kind === 'gather_druids' ? action.site : 'edgeville';
            if (eggWant > 0) console.log('HERBLORE_DRUIDS_EGGS_IN_TRIP ' + JSON.stringify({ want: eggWant, trip, tick: s.tick() }));
            if (opts.sites && lastSite !== undefined && lastSite !== site) {
                console.log(formatSiteSwitch({ reason: 'choose', from: lastSite, to: site, expected: expectedTicksPerHerb(site, siteMemory, trip, siteScope()), tick: s.tick() }));
            }
            lastSite = site;
            tripStartXp = currentXp();
            // Each trip measures its site: the DRUID_TRIP line, and with a site list the switch decisions.
            const meter = attachDruidContestMeter(s as any, site);
            const forced = (sum: ReturnType<typeof meter['summary']>) => opts.forceContestSite === site ? forceContested(sum) : sum;
            let leaving = false;
            let danger: string | null = null;
            const earlyLeave = () => {
                if (!opts.sites) return false;
                if (leaving) return true;
                const sum = forced(meter.summary());
                const d = shouldLeaveContestedSite({ sum, order: opts.sites!, eligible: siteEligible, memory: siteMemory, trip, tick: s.tick(), census: siteCensus });
                if (d.leave) {
                    leaving = true;
                    console.log(formatSiteSwitch({ reason: 'early', from: site, to: d.to!, sum, expected: d.altTicksPerHerb!, tick: s.tick() }));
                }
                return leaving;
            };
            const tripStop = () => stop() || earlyLeave();
            try {
            if (site === 'ardougne') {
                await gatherArdyDruidsTrip(s, { cap: Math.min(1500, rem), dropGuams: opts.dropGuams, stop: tripStop, returnAfterLoot: () => druidTripReady(s, targetXp, reserveExclude) });
            } else if (site === 'yanille') {
                if ((stock[LOCKPICK_ID] ?? 0) === 0) {
                    const gotKey = await acquireLockpickFromRogues(s, Math.min(2000, rem), stop);
                    if (!gotKey) throw Error('failed to acquire lockpick (1523) for Yanille druids');
                }
                const curWep = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
                const { needSword, needStaff } = needsVarrockHerbloreGear(stock, curWep);
                if (!VARROCK_SHOPPED_BY_SESSION.has(s.sdk) && (needSword || needStaff) && (stock[563] ?? 0) >= 3 && (targetXp - currentXp()) >= 45_000) {
                    await prepareHerbloreCombatGear(s, YANILLE_BANK, stop);
                }
                const yRes = await gatherYanilleDruidsFast(s, {
                    cap: Math.min(3500, rem),
                    targetXp,
                    ignoreGuams: (targetXp - currentXp()) >= 15_000,
                    stop,
                    earlyLeave,
                });
                identified += yRes.identified;
            } else if (site === 'edgeville') {
                const eRes = await gatherEdgevilleDruidsTrip(s, {
                    cap: Math.min(SITE_TRIP_TICKS.edgeville, rem),
                    targetXp,
                    ignoreGuams: (targetXp - currentXp()) >= 15_000,
                    stop,
                    earlyLeave,
                    eggWant,
                    siteList: !!opts.sites,
                });
                identified += eRes.identified;
                danger = eRes.danger;
                if (eggWant > 0) {
                    lastTripEggs = eRes.eggs;
                    secondariesGathered += eRes.eggs;
                }
            } else {
                const dRes = await runGenericCombatSession(s as any, {
                    target: 'taverley_druid',
                    cap: Math.min(2200, rem),
                    maximum: 200,
                    protectIndex: PROTECT.melee,
                    includeGlobalLoot: false,
                    ignoreLootIds: taverleySkipHerbs(stock, targetXp - currentXp(), opts.dropGuams),
                    returnAfterLoot: () => druidTripReady(s, targetXp, reserveExclude),
                    stop: tripStop,
                });
                if (!dRes.ok && dRes.kills === 0 && !leaving) throw Error(`druid trip taverley_druid failed: ${dRes.detail}`);
                await refreshBankStock(s, nearestHerbloreBank(s, hubBank), stop);
            }
            } finally {
                const sum = forced(meter.stop());
                lastTripHerbs = sum.herbs;
                console.log(formatDruidTrip(sum, trip, danger));
                if (opts.sites) {
                    siteMemory = rememberSiteTrip(siteMemory, sum, trip, TRIP_END_MIN_SITE_TICKS, s.tick());
                    siteCensus = censusAfterTrip(siteCensus, sum);
                    // A player who could attack the account ended the trip: the site counts as contested.
                    if (danger) siteMemory = rememberSiteDanger(siteMemory, site, trip, s.tick());
                    if (siteMemoryFile && sum.siteTicks > 0) {
                        const kept = siteMemory[site];
                        storeSiteTrip(siteMemoryFile, { site: site, ticksPerHerb: kept?.ticksPerHerb ?? sum.ticksPerHerb, contested: !!kept }, { nowMs: Date.now(), tick: s.tick() });
                    }
                    // A trip cut short logged its decision already; a whole trip logs a contested site.
                    if (!leaving && (danger || isSiteContested(sum, TRIP_END_MIN_SITE_TICKS))) {
                        const next = chooseContestAwareSite({ order: opts.sites!, eligible: siteEligible, memory: siteMemory, trip, tick: s.tick(), from: site, census: siteCensus }) ?? site;
                        console.log(formatSiteSwitch({ reason: 'trip-end', from: site, to: next, sum, expected: expectedTicksPerHerb(next, siteMemory, trip, siteScope()), tick: s.tick() }));
                    }
                }
            }
            if (waterDeferred && site === 'ardougne' && !stop()) {
                waterDeferred = await stockDruidSupplies(s, 'ardy', targetXp, stop, opts.useWizardsVials, opts.herbSource) === 'skipped';
            }
        }
    } catch (e) {
        failure = String(e);
        if (scope?.trip) rememberDruidTripTimeout(scope.trip, opts.sites, checkedEyes, failure);
    } finally {
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank().catch(() => undefined);
    }

    const level = currentLevel();
    const xpGain = currentXp() - startXp;
    const ok = !failure && level >= opts.targetLevel && currentXp() >= targetXp;
    return {
        ok,
        startLevel,
        level,
        targetLevel: opts.targetLevel,
        xpGain,
        identified,
        brewed,
        druidTrips,
        vialsPicked,
        vialsFilled,
        secondariesGathered,
        ticks: s.tick() - start,
        failure: failure || (ok ? '' : `stopped at Herblore ${level}/${opts.targetLevel}`),
    };
}

export async function runHerbloreDruidsCli(
    defaultTarget: number,
    argv: readonly string[] = process.argv.slice(2),
    env: Record<string, string | undefined> = process.env,
    rootCamp?: (account: string) => RootCamp,
): Promise<void> {
    const [account, ...rest] = argv;
    if (!account) throw Error(`Usage: bun scripts/route/${defaultTarget <= 34 ? 'herb-34-unlock' : 'herb-druids'}.ts <account> [targetLevel=${defaultTarget}]`);
    const opts = parseHerbloreDruidsOptions(herbloreDruidsCliArgs(defaultTarget, rest, env), env);
    if (opts.sites) {
        const census = await liveDruidSiteCensus(account, opts.sites, accountServer(account));
        opts.sites = census.order;
        opts.site = opts.sites[0];
        if (census.others) opts.siteCensus = census.others;
    }
    if (opts.slayerStrength && rootCamp) opts.rootCamp = rootCamp(account);
    let stopped = false;
    const onSig = () => { stopped = true; };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);
    const s = await openBot(account);
    try {
        const result = await runHerbloreDruids(s, { ...opts, stop: () => stopped });
        console.log('HERBLORE_DRUIDS_RESULT ' + JSON.stringify(result));
        await finish(
            [s],
            result.ok,
            `herblore-${defaultTarget <= 34 ? '34' : 'druids'} herblore=${result.startLevel}->${result.level} target=${result.targetLevel} xpGain=${result.xpGain} identified=${result.identified} brewed=${result.brewed} druidTrips=${result.druidTrips} ticks=${result.ticks}${result.failure ? ` fail=${result.failure}` : ''}`,
        );
    } finally {
        process.off('SIGINT', onSig);
        process.off('SIGTERM', onSig);
    }
}

export async function runWizardsVialsCli(
    argv: readonly string[] = process.argv.slice(2),
    baseEnv: Record<string, string | undefined> = process.env,
): Promise<void> {
    const [account, ...rest] = argv;
    if (!account) throw Error('Usage: bun scripts/route/vials-wizards-guild.ts <account> [targetVials=10]');
    const env = { ...baseEnv };
    const pos: string[] = [];
    for (const a of rest) {
        const m = /^([A-Z0-9_]+)=(.*)$/.exec(a);
        if (m) env[m[1]!] = m[2]!;
        else pos.push(a);
    }
    const targetVials = Number(pos[0] ?? env.TARGET_VIALS ?? 10);
    const cap = Number(env.CAP ?? 3000);
    let stopped = false;
    const onSig = () => { stopped = true; };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);
    const s = await openBot(account);
    try {
        const result = await gatherWizardsGuildVials(s, { targetVials, cap, stop: () => stopped });
        console.log('WIZARDS_VIALS_RESULT ' + JSON.stringify(result));
        await finish(
            [s],
            result.ok,
            `vials-wizards-guild picked=${result.vialsEmptyPicked} banked=${result.vialsWaterBanked} ticks=${result.ticks} ticksPerVial=${result.ticksPerVial}${result.failure ? ` fail=${result.failure}` : ''}`,
        );
    } finally {
        process.off('SIGINT', onSig);
        process.off('SIGTERM', onSig);
    }
}
