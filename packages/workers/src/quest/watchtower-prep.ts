// Strict Watch Tower item-acquisition & bank-staging helpers (pure planners + live runner).
import { MINING_PICKAXES_DESC, bestMiningPickaxe } from '../gather/tools';
import { mealHeal, mealIds, mealsToTake, plainMealIds } from '../../../core/src/meals';
import { PLAIN_FOOD } from '../../../core/src/eat-guard';
import type { Session } from '../../../core/src/inprocess';
import { accountForSdk } from '../../../core/src/door-policy';
import { planTripOffThread } from '../../../core/src/route-plan';
import { castUntilLanded } from '../../../core/src/teleport-cast';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../../core/src/loot';
import { questFlags } from '../../../core/src/quest-status';
import { envReserveCounts } from '../../../core/src/walk-leg';
import { COMBAT_WINDOW_TICKS, classifyDruidRefusal, messageCursor } from '../bank-artisan/druid-loop-steps';
import { censusTicksPerHerb, DRUID_SITE_BOUNDS, DRUID_SPAWNS } from '../bank-artisan/druid-site-contest';
import { runGenericCombatSession, TAVERLEY_ROUTE } from '../combat/melee-gather';
import type { DruidCrowdWatch } from '../bank-artisan/druid-site-census';
import { legendsDruidSiteOrder, type LegendsDruidSite } from './legends-helpers';
import {
    druidSiteTrip, enterArdyDruidTower, exitArdyDruidTower, exitYanilleTownDungeon, inYanilleDruidRoom, TAVERLEY_DRUID_SPOT, YANILLE_BANK, YANILLE_DRUID_SPOT,
    YANILLE_DRUID_STAIRS,
} from './legends-prep';
import { itwatchtowerHeld, itwatchtowerSpent } from './resume';
import { resolveOpenQuest } from './runtime';
import {
    bankCounts,
    buyFromNpcShop,
    buyVialsOfWaterWithFallback,
    emptyVialsToFill,
    closeBankChecked,
    fromBank,
    depositAllExcept,
    equipFirstOwned, prepMeleeTier,
    findNearestNpc,
    openBankChecked,
    pickupGroundItem,
    unequipAll,
    withdrawIdsChecked,
    questPrepStage,
    type QuestPrepHandle,
} from './prep-utils';

export const WATCHTOWER_PREP_ITEMS = {
    coins: 995,
    guam: 249,
    grimyGuam: 199,
    vialWater: 227,
    vialEmpty: 229,
    pestle: 233,
    batBones: 530,
    groundBatBones: 2391,
    dragonBones: 536,
    goldBar: 2357,
    goldOre: 444,
    deathRune: 560,
    rope: 954,
    litCandle: 33,
    litBlackCandle: 32,
    litTorch: 594,
    unlitCandle: 36,
    tinderbox: 590,
    antiDragonShield: 1540,
    lawRune: 563,
    waterRune: 555,
} as const;

export const ARDY_SOUTH_BANK = { x: 2655, z: 3283 } as const;
export const ARDY_DRUID_TOWER_DOOR = { id: 2554, x: 2565, z: 3356 } as const;
export const ARDY_DRUID_TOWER_BOX = { x0: 2560, x1: 2564, z0: 3354, z1: 3358 } as const;
export const ARDY_DRUID_THIEVING_MIN = 46;
export const WATCHTOWER_SHAMAN_PATROL = [
    { x: 2592, z: 9439 },
    { x: 2599, z: 9458 },
    { x: 2578, z: 9451 },
    { x: 2606, z: 9449 },
] as const;
const ARDY_TELE_MIN_DIST = 100;
const JATIX_COIN_FLOAT = 50;
const DRUID_COMBINED_FOOD = 5;

export const WATCHTOWER_LIT_LIGHTS = [WATCHTOWER_PREP_ITEMS.litCandle, WATCHTOWER_PREP_ITEMS.litTorch, WATCHTOWER_PREP_ITEMS.litBlackCandle] as const;

// Toban's key, Gorad's tooth, Og's gold, the relic parts, the relic, the skavid map, the crystals, the rock cake,
// nightshade, the potions and the spell scroll (quest_itwatchtower objs).
export const WATCHTOWER_QUEST_ITEMS = [2378, 2377, 2393, 2373, 2374, 2375, 2372, 2376, 2380, 2381, 2382, 2383, 2379, 2398, 2390, 2394, 2395] as const;
// The ogre potion's jangerberries (Grew's island spawn): a banked one saves the island crossing.
const WATCHTOWER_JANGERBERRIES = 247;
// The shared pickaxe order (gather/tools MINING_PICKAXES_DESC): adamant above mithril.
const PICK_TIERS: readonly number[] = MINING_PICKAXES_DESC;
/** Ten meals of a salmon each. Weaker meals count for what they heal. */
const mealsOf = (count: (id: number) => number): number => Math.floor(mealHeal(mealIds().map(id => ({ id, count: count(id) }))) / 9);
const HELMS = [3751, 1163, 1151, 1147] as const;
const AMULETS = [1712, 1731, 1725, 1727, 1704] as const;
const BODIES = [1127, 1113, 1125] as const;
const LEGS = [1079, 1093, 1073] as const;

export interface WatchtowerMissingSupplies {
    needGoldBar: boolean;
    needDragonBones: boolean;
    needGuam: boolean;
    hasGrimyGuam: boolean;
    needVialWater: boolean;
    needGroundBatBones: boolean;
    hasBatBones: boolean;
    needPestle: boolean;
    needDeathRune: boolean;
    needRopes: number;
    needCandle: boolean;
    needPickaxe: boolean;
    needShield: boolean;
    foodCount: number;
}

/** Reports which Watch Tower prerequisites are missing from combined bank + inventory counts. */
// The gold-ore loop's bound. Two Al Kharid gold rocks (2098, 2099) at Mining 40 give an ore in well under 600 ticks
// with any pickaxe. Past that, the rocks are taken or the account cannot mine them.
export const GOLD_ORE_TICKS = 600;

/** Why the gold-ore loop must stop now, or undefined to mine on. */
export function goldOreStop(o: { tick: number; deadline: number; mining: number; pick: boolean }): string | undefined {
    if (o.mining < 40) return `gold ore needs Mining 40 (has ${o.mining})`;
    if (!o.pick) return 'gold ore: no pickaxe held or worn';
    if (o.tick >= o.deadline) return `gold ore: none mined in ${GOLD_ORE_TICKS} ticks at Al Kharid`;
    return undefined;
}

export function missingWatchtowerSupplies(owned: Readonly<Record<number, number>>, spent: readonly number[] = []): WatchtowerMissingSupplies {
    const cnt = (id: number) => owned[id] ?? 0;
    // An item that the quest has taken (resume.ts itwatchtowerSpent) is not missing.
    const done = (id: number) => cnt(id) > 0 || spent.includes(id);
    const hasGroundBones = done(WATCHTOWER_PREP_ITEMS.groundBatBones);
    const hasBatBones = cnt(WATCHTOWER_PREP_ITEMS.batBones) > 0;
    const hasGuam = done(WATCHTOWER_PREP_ITEMS.guam);
    const hasGrimyGuam = cnt(WATCHTOWER_PREP_ITEMS.grimyGuam) > 0;
    const hasCandle = WATCHTOWER_LIT_LIGHTS.some((id) => cnt(id) > 0) || (cnt(WATCHTOWER_PREP_ITEMS.unlitCandle) > 0 && cnt(WATCHTOWER_PREP_ITEMS.tinderbox) > 0);
    return {
        needGoldBar: !done(WATCHTOWER_PREP_ITEMS.goldBar),
        needDragonBones: !done(WATCHTOWER_PREP_ITEMS.dragonBones),
        needGuam: !hasGuam && !hasGrimyGuam,
        hasGrimyGuam: !hasGuam && hasGrimyGuam,
        needVialWater: !done(WATCHTOWER_PREP_ITEMS.vialWater),
        needGroundBatBones: !hasGroundBones && !hasBatBones,
        hasBatBones: !hasGroundBones && hasBatBones,
        needPestle: !hasGroundBones && cnt(WATCHTOWER_PREP_ITEMS.pestle) === 0,
        needDeathRune: !done(WATCHTOWER_PREP_ITEMS.deathRune),
        needRopes: spent.includes(WATCHTOWER_PREP_ITEMS.rope) ? 0 : Math.max(0, 2 - cnt(WATCHTOWER_PREP_ITEMS.rope)),
        needCandle: !hasCandle,
        needPickaxe: !PICK_TIERS.some((id) => cnt(id) > 0),
        needShield: cnt(WATCHTOWER_PREP_ITEMS.antiDragonShield) === 0,
        foodCount: mealsOf(cnt),
    };
}

/** Whether the bank alone completes the pack: the fast path fetches no item and buys no pestle. */
export function watchtowerFastLocalOnly(miss: WatchtowerMissingSupplies): boolean {
    return !miss.needVialWater && !miss.needGroundBatBones && !miss.needGoldBar && !miss.needGuam && !miss.needCandle
        && !miss.needDeathRune && !(miss.hasBatBones && miss.needPestle);
}

// A rerun with the kit in the pack goes on with half of the 10 meals that the prep stages; below that it goes to a bank.
const RESUME_MEALS = 5;

/**
 * Whether the pack and the worn gear hold all that the quest still takes from journal stage `stage`: the script then goes
 * on where the account stands. A bank pass would deposit the quest items and walk to Ardougne to take them again.
 */
export function watchtowerKitHeld(stage: number, held: Readonly<Record<number, number>>): boolean {
    const has = (id: number) => (held[id] ?? 0) > 0;
    // The wizard (10) and the lever (11) ask for the four crystals alone.
    if (stage >= 10 && itwatchtowerHeld(11).every(has)) return true;
    // Before the relic (3) the journal does not split the ogre tasks, and at 11 a crystal is in the bank.
    if (stage < 3 || stage > 10) return false;
    const miss = missingWatchtowerSupplies(held, itwatchtowerSpent(stage, (id) => held[id] ?? 0));
    const rockCrystal = 2383;
    return itwatchtowerHeld(stage).every(has) && watchtowerFastLocalOnly(miss) && !miss.hasGrimyGuam && !miss.hasBatBones && miss.needRopes === 0
        && WATCHTOWER_LIT_LIGHTS.some(has) && (!miss.needPickaxe || has(rockCrystal)) && !miss.needShield && miss.foodCount >= RESUME_MEALS
        && (stage >= 6 || (held[WATCHTOWER_PREP_ITEMS.coins] ?? 0) >= 20);
}

/** Whether Al Kharid gold mining can run in the East phase (requires a banked pickaxe; otherwise buy at Aemad first). */
export function watchtowerCanRunEastGold(bank: Readonly<Record<number, number>>, spent: readonly number[] = []): boolean {
    return !spent.includes(WATCHTOWER_PREP_ITEMS.goldBar) && (bank[WATCHTOWER_PREP_ITEMS.goldBar] ?? 0) === 0 && PICK_TIERS.some((id) => (bank[id] ?? 0) > 0);
}

/** Whether Taverley Chaos Druids can run in the East phase (requires >= 10 banked food; otherwise buy cakes at Baker first). */
export function watchtowerCanRunEastGuam(bank: Readonly<Record<number, number>>, spent: readonly number[] = []): boolean {
    return !spent.includes(WATCHTOWER_PREP_ITEMS.guam) && (bank[WATCHTOWER_PREP_ITEMS.guam] ?? 0) === 0
        && mealsOf(id => bank[id] ?? 0) >= 10;
}

/** Coins (and banked bat bones, if any) to withdraw before visiting Jatix in Taverley for a pestle and mortar. */
export function watchtowerJatixWithdraw(bank: Readonly<Record<number, number>>): Array<{ id: number; amount: number }> {
    const out: Array<{ id: number; amount: number }> = [];
    const coins = Math.min(JATIX_COIN_FLOAT, bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0);
    if (coins > 0) out.push({ id: WATCHTOWER_PREP_ITEMS.coins, amount: coins });
    if ((bank[WATCHTOWER_PREP_ITEMS.groundBatBones] ?? 0) === 0 && (bank[WATCHTOWER_PREP_ITEMS.batBones] ?? 0) > 0) {
        out.push({ id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 });
    }
    return out;
}

/**
 * Combined Falador withdrawal when both Jatix (Taverley) and Taverley Dungeon Chaos Druids (Guam) are needed:
 * equips melee gear and brings 5 PLAIN_FOOD alongside Jatix's pestle coins/bat bones so the run walks straight
 * from Jatix (2899,3427) to Taverley Dungeon (2885,3397) without a 250-tile Falador bank roundtrip.
 * Returns null if the bank cannot supply 5 PLAIN_FOOD (falling back to the separate-trips path).
 */
export function watchtowerCombinedJatixGuamWithdraw(
    bank: Readonly<Record<number, number>>,
    gearIds: readonly number[],
): Array<{ id: number; amount: number }> | null {
    const foodReqs: Array<{ id: number; amount: number }> = [];
    let needFood = DRUID_COMBINED_FOOD;
    for (const fid of plainMealIds()) {
        if (needFood <= 0) break;
        const avail = bank[fid] ?? 0;
        if (avail > 0) {
            const take = Math.min(avail, needFood);
            foodReqs.push({ id: fid, amount: take });
            needFood -= take;
        }
    }
    if (needFood > 0) return null;
    const out: Array<{ id: number; amount: number }> = [];
    const seen = new Set<number>();
    for (const gid of gearIds) {
        if (!seen.has(gid) && (bank[gid] ?? 0) > 0) {
            seen.add(gid);
            out.push({ id: gid, amount: 1 });
        }
    }
    for (const req of watchtowerJatixWithdraw(bank)) {
        if (!seen.has(req.id)) {
            seen.add(req.id);
            out.push(req);
        }
    }
    for (const f of foodReqs) out.push(f);
    return out;
}

/**
 * Whether Watch Tower's final pack + Ardougne Teleport runes can be staged directly at the East bank
 * (skipping the Ardougne South Bank detour after teleporting to 2661,3300).
 */
export function watchtowerCanStageDirectFromEast(o: {
    bank: Readonly<Record<number, number>>;
    magicLevel: number;
    plagueCityComplete: boolean;
    distToArdy: number;
    reserve?: Readonly<Record<string, number>>;
    spent?: readonly number[];
}): Array<{ id: number; amount: number }> {
    const miss = missingWatchtowerSupplies(o.bank, o.spent);
    if (miss.needGoldBar || miss.needGuam || miss.needGroundBatBones || miss.needPestle || miss.needCandle || miss.needDeathRune) {
        return [];
    }
    const runes = watchtowerArdyTeleportRunes(o);
    if (!runes.length) return [];
    const pack = watchtowerPackRequest(o.bank, o.spent);
    if (!watchtowerShopFitsStagingPack(pack, miss)) return [];
    const packSlots = pack.reduce((sum, it) => sum + (it.id === WATCHTOWER_PREP_ITEMS.coins ? 1 : it.amount), 0);
    const needCoinSlot = (miss.needRopes > 0 || miss.needVialWater || miss.needPickaxe || miss.foodCount < 10)
        && !pack.some((it) => it.id === WATCHTOWER_PREP_ITEMS.coins) ? 1 : 0;
    // Law + Water runes occupy 2 pack slots until the Ardougne Teleport cast consumes them before Aemad/Baker shopping.
    if (packSlots + needCoinSlot + runes.length > 28) return [];
    return runes;
}

/**
 * Runes to withdraw for a direct Ardougne Teleport (2 Law + 2 Water) when crossing from the Falador/East side to
 * Ardougne South Bank. Never spends reserved runes from WALK_RESERVE_COUNTS and requires Plague City + Magic 51.
 */
export function watchtowerArdyTeleportRunes(o: {
    bank: Readonly<Record<number, number>>;
    magicLevel: number;
    plagueCityComplete: boolean;
    distToArdy: number;
    reserve?: Readonly<Record<string, number>>;
}): Array<{ id: number; amount: number }> {
    if (o.distToArdy <= ARDY_TELE_MIN_DIST || o.magicLevel < 51 || !o.plagueCityComplete) return [];
    const freeLaws = (o.bank[WATCHTOWER_PREP_ITEMS.lawRune] ?? 0) - (o.reserve?.lawrune ?? 0);
    const freeWaters = (o.bank[WATCHTOWER_PREP_ITEMS.waterRune] ?? 0) - (o.reserve?.waterrune ?? 0);
    if (freeLaws < 2 || freeWaters < 2) return [];
    return [
        { id: WATCHTOWER_PREP_ITEMS.lawRune, amount: 2 },
        { id: WATCHTOWER_PREP_ITEMS.waterRune, amount: 2 },
    ];
}

/** Whether missing Ardougne shop items (plus optional extra loot slots) fit into the Watch Tower staging pack. */
export function watchtowerShopFitsStagingPack(
    pack: ReadonlyArray<{ id: number; amount: number }>,
    miss: WatchtowerMissingSupplies,
    extraSlots = 0,
): boolean {
    const packSlots = pack.reduce((sum, it) => sum + (it.id === WATCHTOWER_PREP_ITEMS.coins ? 1 : it.amount), 0);
    const needCoinSlot = (miss.needRopes > 0 || miss.needVialWater || miss.needPickaxe || miss.foodCount < 10)
        && !pack.some((it) => it.id === WATCHTOWER_PREP_ITEMS.coins) ? 1 : 0;
    const shopSlots = miss.needRopes + (miss.needVialWater ? 1 : 0) + (miss.needPickaxe ? 1 : 0) + (miss.foodCount < 10 ? 8 : 0);
    return packSlots + needCoinSlot + shopSlots + extraSlots <= 28;
}

/**
 * Whether Watch Tower's missing Guam leaf can be fetched inline at the East Ardougne Chaos Druid Tower (2565,3356,
 * loc 2554, 4 Chaos Druids on floor 0, Thieving 46, no lockpick) instead of teleporting to Falador and traversing
 * Taverley Dungeon. Requires starting near Ardougne, no East-only gold/Jatix steps, no other West field fetches,
 * and >= 1 free pack slot left after Aemad/Baker shopping for the looted Guam leaf.
 */
export function watchtowerCanUseArdyDruidTower(o: {
    bank: Readonly<Record<number, number>>;
    distToArdy: number;
    thievingLevel: number;
    spent?: readonly number[];
}): boolean {
    if (o.distToArdy > ARDY_TELE_MIN_DIST || o.thievingLevel < ARDY_DRUID_THIEVING_MIN) return false;
    const miss = missingWatchtowerSupplies(o.bank, o.spent);
    if (!miss.needGuam) return false;
    if (miss.needGoldBar || miss.needGroundBatBones || (miss.hasBatBones && miss.needPestle)) return false;
    if (miss.needCandle || miss.needDeathRune) return false;
    return watchtowerShopFitsStagingPack(watchtowerPackRequest(o.bank, o.spent), miss, 1 + (miss.hasBatBones ? 1 : 0));
}

/**
 * Coin floor for Watch Tower when Dragon bones (536) are already owned (so the Catherby iron arrow / blue dragon
 * steps skip). Covers the 20 gp Gu'Tanoth chasm toll plus any missing Aemad, Jatix, or Baker shop buys with margin.
 */
export function watchtowerPrepCoinCost(owned: Readonly<Record<number, number>>): number {
    const miss = missingWatchtowerSupplies(owned);
    const exact = 20
        + miss.needRopes * 25
        + (miss.needVialWater ? 10 : 0)
        + (miss.needPickaxe ? 10 : 0)
        + ((miss.needGroundBatBones || miss.hasBatBones) && miss.needPestle ? 15 : 0)
        + (miss.foodCount < 10 ? 500 : 0);
    return Math.max(150, exact);
}

/** Whether a ground tile is on the closed ledge of the city guard. The ground before the east gate is east of x 2546 and north of z 3036. */
export const onWatchtowerLedge = (x: number, z: number): boolean => x >= 2526 && x <= 2546 && z >= 3028 && z <= 3036;

/**
 * Whether a ground tile is in the closed pocket between the battlement and the chasm of Gu'Tanoth. The terrace of the
 * sixth skavid cave (2529 to 2549, 3012 to 3013) is in the same box, and no way on foot joins the two.
 */
export const inWatchtowerJumpPocket = (x: number, z: number): boolean =>
    x >= 2508 && x <= 2535 && z >= 3005 && z <= 3027 && !(x >= 2529 && z <= 3013);

/**
 * Next Enclave patrol waypoint for finding an undissolved Ogre shaman (all 6 spawns in m40_147.jm2, including the
 * northern 2599,9461 shaman that sits outside the 15-tile viewport from 2592,9439). Skips waypoints within 4 tiles.
 */
export function nextWatchtowerShamanWaypoint(
    pos: { x: number; z: number },
    startIdx: number,
): { x: number; z: number; nextIdx: number } {
    const n = WATCHTOWER_SHAMAN_PATROL.length;
    for (let step = 0; step < n; step++) {
        const idx = (startIdx + step) % n;
        const wp = WATCHTOWER_SHAMAN_PATROL[idx]!;
        if (Math.max(Math.abs(pos.x - wp.x), Math.abs(pos.z - wp.z)) > 4) {
            return { x: wp.x, z: wp.z, nextIdx: (idx + 1) % n };
        }
    }
    const idx = startIdx % n;
    const wp = WATCHTOWER_SHAMAN_PATROL[idx]!;
    return { x: wp.x, z: wp.z, nextIdx: (idx + 1) % n };
}

/**
 * Aemad shop entries for missing supplies. When buying directly into the staging pack (which already withdrew any
 * banked rope), target `wantTotal: 2` ropes so holding 1 banked rope still buys the second rope.
 */
export function watchtowerAemadShopItems(
    miss: WatchtowerMissingSupplies,
    inStagingPack: boolean,
): Array<{ id: number; pattern: RegExp; wantTotal: number }> {
    return [
        ...(miss.needVialWater ? [{ id: WATCHTOWER_PREP_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 }] : []),
        ...(miss.needRopes > 0 ? [{ id: WATCHTOWER_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: inStagingPack ? 2 : miss.needRopes }] : []),
        ...(miss.needPickaxe ? [{ id: 1265, pattern: /bronze pickaxe/i, wantTotal: 1 }] : []),
    ];
}

/** Builds the bank withdrawal batch for Watch Tower starting at 2549,3120. */
export function watchtowerPackRequest(bank: Readonly<Record<number, number>>, spent: readonly number[] = []): Array<{ id: number; amount: number }> {
    const out: Array<{ id: number; amount: number }> = [];
    const add = (id: number, want: number) => {
        const avail = spent.includes(id) ? 0 : bank[id] ?? 0;
        if (avail > 0 && want > 0) out.push({ id, amount: Math.min(avail, want) });
    };
    const pickId = PICK_TIERS.find((id) => (bank[id] ?? 0) > 0);
    if (pickId !== undefined) add(pickId, 1);
    add(WATCHTOWER_PREP_ITEMS.coins, 250);
    add(WATCHTOWER_PREP_ITEMS.rope, 2);
    add(WATCHTOWER_PREP_ITEMS.dragonBones, 1);
    add(WATCHTOWER_PREP_ITEMS.goldBar, 1);
    add(WATCHTOWER_PREP_ITEMS.deathRune, 1);
    add(WATCHTOWER_PREP_ITEMS.guam, 1);
    add(WATCHTOWER_PREP_ITEMS.vialWater, 1);
    add(WATCHTOWER_PREP_ITEMS.groundBatBones, 1);
    const litLightId = WATCHTOWER_LIT_LIGHTS.find((id) => (bank[id] ?? 0) > 0);
    if (litLightId !== undefined) {
        add(litLightId, 1);
    } else {
        add(WATCHTOWER_PREP_ITEMS.tinderbox, 1);
        add(WATCHTOWER_PREP_ITEMS.unlitCandle, 1);
    }
    // Quest items a stopped run left in the bank (a later step's bank trip deposits them): the resumed script needs them.
    for (const id of WATCHTOWER_QUEST_ITEMS) add(id, bank[id] ?? 0);
    add(WATCHTOWER_JANGERBERRIES, 1);
    out.push(...mealsToTake(bank, Infinity, 10));
    return out;
}

async function killAndLootUntil(
    q: QuestPrepHandle,
    label: string,
    npcNameRe: RegExp,
    dropId: number,
    area: { x: number; z: number; tol?: number },
    wantTotal: number,
    maxTicks = 400,
): Promise<boolean> {
    if (q.cnt(dropId) >= wantTotal) return true;
    await q.travel(label, { x: area.x, z: area.z, tol: area.tol ?? 3 });
    const deadline = q.s.tick() + maxTicks;
    const failedLootUntil = new Map<string, number>();
    while (q.cnt(dropId) < wantTotal && q.s.tick() < deadline) {
        await q.guard(label);
        const curTick = q.s.tick();
        const ground = (q.st()?.groundItems ?? [])
            .filter((g: any) =>
                g.id === dropId
                && Math.max(Math.abs(g.x - area.x), Math.abs(g.z - area.z)) <= 12
                && canSessionLootGroundItem(q.s, g)
                && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= curTick,
            )[0];
        if (ground) {
            const before = q.cnt(dropId);
            const r: any = await q.s.bot.pickupItem(ground);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(dropId) > before, 10))) {
                failedLootUntil.set(`${ground.id}:${ground.x}:${ground.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            }
            continue;
        }
        const target = findNearestNpc(q, (n: any) => npcNameRe.test(n.name ?? ''));
        if (target) {
            await q.attackNpc(target);
            await q.waitUntil(
                () => (q.st()?.groundItems ?? []).some((g: any) =>
                    g.id === dropId
                    && Math.max(Math.abs(g.x - area.x), Math.abs(g.z - area.z)) <= 12
                    && canSessionLootGroundItem(q.s, g)
                    && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= q.s.tick(),
                ) || q.hp() < 30,
                16,
            );
        } else {
            await q.waitTicks(2);
        }
    }
    return q.cnt(dropId) >= wantTotal;
}

async function mineAlKharidGoldBar(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<Record<number, number>> {
    const mining = q.s.sdk.getSkill?.('Mining')?.baseLevel ?? 1;
    const stock = Object.entries(bank).map(([id, count]) => ({ id: Number(id), count }));
    const pickId = bestMiningPickaxe(stock, { mining }).current?.item.id ?? PICK_TIERS.find((id) => (bank[id] ?? 0) > 0) ?? 1265;
    await withdrawIdsChecked(q, [{ id: pickId, amount: 1 }]);
    await fromBank(q, () => q.travel('to al kharid gold wt', { x: 3294, z: 3287, tol: 3 }));
    const goldDeadline = q.s.tick() + GOLD_ORE_TICKS;
    const pickHeld = () => PICK_TIERS.some((id) => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e?.id === id));
    while (!q.has(WATCHTOWER_PREP_ITEMS.goldOre)) {
        const stop = goldOreStop({ tick: q.s.tick(), deadline: goldDeadline, mining: q.s.sdk.getSkill?.('Mining')?.baseLevel ?? 1, pick: pickHeld() });
        if (stop) await q.fail(stop);
        const rock = q.findLoc((l: any) => (l.id === 2098 || l.id === 2099) && l.reachable !== false);
        if (rock) await q.opLoc(rock, 1);
        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.goldOre), 12);
    }
    await q.walk('to al kharid furnace wt', [{ x: 3274, z: 3186, tol: 2 }]);
    const fur = q.findLoc((l: any) => /furnace/i.test(l.name ?? '')) ?? { id: 11666, x: 3276, z: 3186 };
    await q.useOnLoc(WATCHTOWER_PREP_ITEMS.goldOre, fur);
    await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.goldBar), 10);
    await openBankChecked(q, 'post wt gold bar bank');
    await depositAllExcept(q, new Set());
    return bankCounts(q.s);
}

export interface ArdyDruidCandidate {
    index: number;
    inCombat?: boolean;
    targetIndex?: number;
    distance?: number;
}

/**
 * Picks the best Chaos Druid inside the Ardougne Druid Tower without clicking a druid engaged with another player.
 * Prefers a non-blocked druid already targeting us, otherwise the closest free unblocked druid.
 */
export function pickArdyDruidTarget<T extends ArdyDruidCandidate>(
    druids: readonly T[],
    opts: { selfSlot?: number; curTick: number; blockedUntil: ReadonlyMap<number, number> },
): T | undefined {
    const selfTarget = typeof opts.selfSlot === 'number' && opts.selfSlot >= 0 ? 32768 + opts.selfSlot : undefined;
    const isBlocked = (n: T) => (opts.blockedUntil.get(n.index) ?? 0) > opts.curTick;
    const targetingOtherPlayer = (n: T) =>
        typeof n.targetIndex === 'number' && n.targetIndex >= 32768 && n.targetIndex !== selfTarget;
    if (selfTarget !== undefined) {
        const fightingMe = druids.find((n) => n.targetIndex === selfTarget && !isBlocked(n));
        if (fightingMe) return fightingMe;
    }
    return druids
        .filter((n) => !n.inCombat && !isBlocked(n) && !targetingOtherPlayer(n))
        .sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99))[0];
}

/**
 * Whether to leave the 4-spawn Ardougne Chaos Druid Tower for an uncontested Guam source.
 * Never bails in an empty tower (preserving practice behavior); scales patience down as rival players crowd it.
 */
export function shouldBailArdyDruidTower(opts: { othersInTower: number; ticksWithoutXp: number }): boolean {
    if (opts.othersInTower <= 0) return false;
    if (opts.othersInTower >= 3) return opts.ticksWithoutXp >= 40;
    if (opts.othersInTower >= 2) return opts.ticksWithoutXp >= 55;
    return opts.ticksWithoutXp >= 90;
}

const YANILLE_GUAM_WAYPOINTS = [
    { x: 2596, z: 3105 },
    { x: 2567, z: 3083 },
] as const;

/** Fights the men and women of Yanille until each herb is in the pack or `ticks` are over. */
async function fightCitizensForHerbs(q: QuestPrepHandle, herbs: readonly TowerHerb[], ticks: number): Promise<HerbTripEnd> {
    // A second turn goes on at the spot where the first one stopped.
    let wpIdx = Math.max(0, YANILLE_GUAM_WAYPOINTS.findIndex((wp) => q.cheb(wp.x, wp.z) <= 14));
    await q.travel('to yanille citizens guam', { ...YANILLE_GUAM_WAYPOINTS[wpIdx]!, tol: 3 });
    const deadline = q.s.tick() + ticks;
    const failedLootUntil = new Map<string, number>();
    const blockedUntil = new Map<number, number>();
    let msgCursor = messageCursor(q.st()?.gameMessages ?? []);
    let lastAttackTick = -10;
    let lastTargetIdx = -1;
    let noTargetTicks = 0;
    while (herbsShort(q, herbs).length && q.s.tick() < deadline) {
        await q.guard('yanille citizen guam');
        const curTick = q.s.tick();
        const msgs = (q.st()?.gameMessages ?? []) as Array<{ text?: string; observationId?: number; tick?: number }>;
        for (const m of msgs) {
            if ((m.observationId ?? m.tick ?? -Infinity) <= msgCursor) continue;
            const refusal = classifyDruidRefusal(m.text);
            if (!refusal) continue;
            if ((refusal === 'contested' || refusal === 'unreachable') && lastTargetIdx >= 0) {
                blockedUntil.set(lastTargetIdx, curTick + COMBAT_WINDOW_TICKS);
            }
            lastTargetIdx = -1;
            lastAttackTick = -10;
        }
        msgCursor = messageCursor(msgs);
        const wp = YANILLE_GUAM_WAYPOINTS[wpIdx]!;
        const ground = (q.st()?.groundItems ?? []).find((g: any) =>
            herbsShort(q, herbs).some((h) => g.id === h.grimy || g.id === h.clean)
            && Math.max(Math.abs(g.x - wp.x), Math.abs(g.z - wp.z)) <= 14
            && canSessionLootGroundItem(q.s, g)
            && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= curTick,
        );
        if (ground) {
            noTargetTicks = 0;
            if (q.st()?.player?.delayed) { await q.waitTicks(1); continue; }
            const before = q.cnt(ground.id);
            const r: any = await q.s.bot.pickupItem(ground);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(ground.id) > before, 8))) {
                failedLootUntil.set(`${ground.id}:${ground.x}:${ground.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            }
            continue;
        }
        const self = (q.s.client as any)?.selfSlot;
        const selfTarget = typeof self === 'number' && self >= 0 ? 32768 + self : undefined;
        const candidates = ((q.st()?.nearbyNpcs ?? []) as any[]).filter((n: any) =>
            /^(Man|Woman)$/i.test(n.name ?? '')
            && n.hp !== 0
            && n.reachable !== false
            && (!Array.isArray(n.optionsWithIndex) || n.optionsWithIndex.some((op: any) => /^Attack$/i.test(op.text ?? '')))
            && Math.max(Math.abs((n.x ?? 0) - wp.x), Math.abs((n.z ?? 0) - wp.z)) <= 14,
        );
        const c = (q.pos() as any)?.combat;
        const currentAlive = Boolean(
            c?.inCombat && candidates.some((n: any) =>
                n.index === c.targetIndex && !(typeof n.targetIndex === 'number' && n.targetIndex >= 32768 && n.targetIndex !== selfTarget),
            ),
        );
        if (!currentAlive && !q.st()?.player?.delayed) {
            const target = pickArdyDruidTarget(candidates, { selfSlot: self, curTick, blockedUntil });
            if (target) {
                noTargetTicks = 0;
                if (target.index !== lastTargetIdx || curTick - lastAttackTick >= 4) {
                    lastTargetIdx = target.index;
                    lastAttackTick = curTick;
                    await q.attackNpc(target);
                }
            } else if (++noTargetTicks >= 6) {
                noTargetTicks = 0;
                wpIdx = (wpIdx + 1) % YANILLE_GUAM_WAYPOINTS.length;
                await q.walk('swap yanille guam spot', [{ ...YANILLE_GUAM_WAYPOINTS[wpIdx]!, tol: 3 }]);
            }
        } else {
            noTargetTicks = 0;
        }
        await q.waitTicks(1);
    }
    return herbsShort(q, herbs).length ? 'late' : 'done';
}

async function acquireHerbsAtYanilleCitizens(q: QuestPrepHandle, herbs: readonly TowerHerb[]): Promise<void> {
    if (herbsShort(q, herbs).length) await fightCitizensForHerbs(q, herbs, 1200);
    await cleanTripHerbs(q, herbs);
    if (herbsUnclean(q, herbs).length) await q.fail('watchtower-prep failed to acquire clean guam at Yanille citizens');
}

/** A herb that a trip to chaos druids brings home: `count` in the pack, grimy ones cleaned. `share` is its part of the herb drops (128ths). */
export interface TowerHerb { clean: number; grimy: number; count: number; share?: number }
const ONE_GUAM: readonly TowerHerb[] = [{ clean: WATCHTOWER_PREP_ITEMS.guam, grimy: WATCHTOWER_PREP_ITEMS.grimyGuam, count: 1, share: 32 }];

/** done: each herb is in the pack. contested: other players hold the druids. late: the tick limit is over. */
export type HerbTripEnd = 'done' | 'contested' | 'late';

interface DruidPlace { name: string; box: { minX: number; maxX: number; minZ: number; maxZ: number } }
const inPlace = (place: DruidPlace, x: number | undefined, z: number | undefined) =>
    x !== undefined && z !== undefined && x >= place.box.minX && x <= place.box.maxX && z >= place.box.minZ && z <= place.box.maxZ;
const ARDY_TOWER: DruidPlace = { name: 'ardougne', box: { minX: ARDY_DRUID_TOWER_BOX.x0, maxX: ARDY_DRUID_TOWER_BOX.x1, minZ: ARDY_DRUID_TOWER_BOX.z0, maxZ: ARDY_DRUID_TOWER_BOX.z1 } };
const DRUID_PLACES: Readonly<Record<LegendsDruidSite, DruidPlace>> = {
    yanille: { name: 'yanille', box: DRUID_SITE_BOUNDS.yanille }, taverley: { name: 'taverley', box: DRUID_SITE_BOUNDS.taverley }, ardougne: ARDY_TOWER,
};

const herbHeld = (q: QuestPrepHandle, h: TowerHerb) => q.cnt(h.clean) + q.cnt(h.grimy);
const herbsShort = (q: QuestPrepHandle, herbs: readonly TowerHerb[]) => herbs.filter((h) => herbHeld(q, h) < h.count);
const herbsUnclean = (q: QuestPrepHandle, herbs: readonly TowerHerb[]) => herbs.filter((h) => q.cnt(h.clean) < h.count);

function othersInPlace(q: QuestPrepHandle, place: DruidPlace): number {
    const self = (q.s.client as any)?.selfSlot;
    return ((q.st()?.nearbyPlayers ?? []) as any[]).filter((pl: any) => (pl.level ?? 0) === 0
        && (typeof self !== 'number' || pl.index !== self)
        && inPlace(place, pl.worldX ?? pl.x, pl.worldZ ?? pl.z)).length;
}

async function cleanTripHerbs(q: QuestPrepHandle, herbs: readonly TowerHerb[]): Promise<void> {
    for (const herb of herbs) {
        for (let k = 0; k < 4 && q.cnt(herb.clean) < herb.count && q.has(herb.grimy); k++) {
            await q.waitUntil(() => !q.st()?.player?.delayed, 3);
            const clean = q.cnt(herb.clean);
            const slot = q.slot(herb.grimy);
            if (slot === undefined) break;
            await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'clean herb' });
            await q.waitUntil(() => q.cnt(herb.clean) > clean, 6);
        }
    }
}

/** Fights the chaos druids of `place` until each herb is in the pack, `ticks` are over or other players hold the druids. */
async function fightDruidsForHerbs(q: QuestPrepHandle, herbs: readonly TowerHerb[], place: DruidPlace, ticks: number): Promise<HerbTripEnd> {
    await q.waitUntil(() => !q.st()?.player?.delayed, 3);
    const combatXp = () => ['Attack', 'Strength', 'Defence', 'Hitpoints'].reduce((sum, skill) => sum + (q.xp(skill) ?? 0), 0);
    const deadline = q.s.tick() + ticks;
    const failedLootUntil = new Map<string, number>();
    const blockedUntil = new Map<number, number>();
    let msgCursor = messageCursor(q.st()?.gameMessages ?? []);
    let lastXp = combatXp();
    let lastXpTick = q.s.tick();
    let lastAttackTick = -10;
    let lastTargetIdx = -1;
    while (herbsShort(q, herbs).length) {
        if (q.s.tick() >= deadline) return 'late';
        await q.guard(`${place.name} druid herbs`);
        const curTick = q.s.tick();
        const xpNow = combatXp();
        if (xpNow > lastXp) {
            lastXp = xpNow;
            lastXpTick = curTick;
        }
        const msgs = (q.st()?.gameMessages ?? []) as Array<{ text?: string; observationId?: number; tick?: number }>;
        for (const m of msgs) {
            if ((m.observationId ?? m.tick ?? -Infinity) <= msgCursor) continue;
            const refusal = classifyDruidRefusal(m.text);
            if (!refusal) continue;
            if ((refusal === 'contested' || refusal === 'unreachable') && lastTargetIdx >= 0) {
                blockedUntil.set(lastTargetIdx, curTick + COMBAT_WINDOW_TICKS);
            }
            lastTargetIdx = -1;
            lastAttackTick = -10;
        }
        msgCursor = messageCursor(msgs);
        const ground = (q.st()?.groundItems ?? []).find((g: any) =>
            herbsShort(q, herbs).some((h) => g.id === h.grimy || g.id === h.clean)
            && inPlace(place, g.x, g.z)
            && canSessionLootGroundItem(q.s, g)
            && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= curTick,
        );
        const others = othersInPlace(q, place);
        if (!ground && shouldBailArdyDruidTower({ othersInTower: others, ticksWithoutXp: curTick - lastXpTick })) {
            console.log(`WATCHTOWER_ARDY_TOWER_CONTESTED ${JSON.stringify({ place: place.name, othersInTower: others, ticksWithoutXp: curTick - lastXpTick })}`);
            return 'contested';
        }
        if (ground) {
            if (q.st()?.player?.delayed) { await q.waitTicks(1); continue; }
            const before = q.cnt(ground.id);
            const r: any = await q.s.bot.pickupItem(ground);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(ground.id) > before, 8))) {
                failedLootUntil.set(`${ground.id}:${ground.x}:${ground.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            }
            continue;
        }
        const druids = ((q.st()?.nearbyNpcs ?? []) as any[]).filter((n: any) =>
            n.id === 181 && n.hp !== 0 && n.reachable !== false && inPlace(place, n.x, n.z));
        const self = (q.s.client as any)?.selfSlot;
        const selfTarget = typeof self === 'number' && self >= 0 ? 32768 + self : undefined;
        const c = (q.pos() as any)?.combat;
        const currentAlive = Boolean(
            c?.inCombat && druids.some((n: any) =>
                n.index === c.targetIndex && !(typeof n.targetIndex === 'number' && n.targetIndex >= 32768 && n.targetIndex !== selfTarget),
            ),
        );
        if (!currentAlive && !q.st()?.player?.delayed) {
            const target = pickArdyDruidTarget(druids, { selfSlot: self, curTick, blockedUntil });
            if (target && (target.index !== lastTargetIdx || curTick - lastAttackTick >= 4)) {
                lastTargetIdx = target.index;
                lastAttackTick = curTick;
                await q.attackNpc(target);
            }
        }
        await q.waitTicks(1);
    }
    return 'done';
}

/** The herbs from the 4 druids of the Ardougne tower. A crowded tower is a result, not a failure: the account stands outside again. */
export async function acquireHerbsAtArdyDruidTower(q: QuestPrepHandle, herbs: readonly TowerHerb[], ticks = 1000): Promise<HerbTripEnd> {
    if (!herbsUnclean(q, herbs).length) return 'done';
    const inTower = () => inPlace(ARDY_TOWER, q.pos()?.worldX, q.pos()?.worldZ);
    let end: HerbTripEnd = 'done';
    if (herbsShort(q, herbs).length) {
        if (!inTower()) {
            await q.travel('to ardy druid tower', { x: ARDY_DRUID_TOWER_DOOR.x + 1, z: ARDY_DRUID_TOWER_DOOR.z, tol: 1 });
            const others = othersInPlace(q, ARDY_TOWER);
            // With a player for each druid no druid is free, and the door shows them all.
            if (others >= DRUID_SPAWNS.ardougne) {
                console.log(`WATCHTOWER_ARDY_TOWER_CONTESTED ${JSON.stringify({ place: ARDY_TOWER.name, othersInTower: others, atDoor: true })}`);
                await cleanTripHerbs(q, herbs);
                return 'contested';
            }
            await enterArdyDruidTower(q, 'herbs');
        }
        end = await fightDruidsForHerbs(q, herbs, ARDY_TOWER, ticks);
    }
    await cleanTripHerbs(q, herbs);
    if (inTower()) await exitArdyDruidTower(q);
    return end;
}

export async function acquireGuamAtArdyDruidTower(q: QuestPrepHandle, herbs: readonly TowerHerb[] = ONE_GUAM): Promise<void> {
    const end = await acquireHerbsAtArdyDruidTower(q, herbs);
    if (end === 'contested' && herbsUnclean(q, herbs).length) await acquireHerbsAtYanilleCitizens(q, herbs);
    if (herbsUnclean(q, herbs).length) await q.fail('watchtower-prep failed to acquire clean guam at Ardougne Chaos Druid Tower');
}

// A man drops a herb on 23 of 128 kills (man.rs2:43). A live run took 26 ticks a kill here: 46 kills in 1,200 ticks.
const CITIZEN_TICKS_PER_HERB = 125;
export type HerbPlace = LegendsDruidSite | 'citizens';

/**
 * The place with the lowest price: `herbs` drops at the rate of the place with its crowd, and the trip there and on to the
 * next stop. `trips` has no entry for a place that the account cannot use or reach. `starved` counts how often the druids of
 * a place gave nothing in this trip: each time doubles the price of a herb there, because the crowd alone did not show it.
 */
export function pickHerbPlace(o: {
    herbs: number; others: Partial<Record<LegendsDruidSite, number>>; trips: Partial<Record<HerbPlace, number>>; starved?: Partial<Record<HerbPlace, number>>;
}): { place: HerbPlace; price: number } | undefined {
    const rate = (place: HerbPlace) => place === 'citizens' ? CITIZEN_TICKS_PER_HERB : censusTicksPerHerb(place, o.others[place]) * 2 ** (o.starved?.[place] ?? 0);
    return (Object.entries(o.trips) as [HerbPlace, number][])
        .map(([place, trip]) => ({ place, price: Math.round(trip + o.herbs * rate(place)) }))
        .sort((a, b) => a.price - b.price)[0];
}

// One guam costs about 230 ticks at the empty druids of Taverley and 500 at the citizens. The trip fails after this many.
const HERB_TRIP_TICKS = 3000;
const LOCKPICK = 1523;
// The stairs, three tries at the lock (83 of 256 at Thieving 99) and the way to the druids. The bank stop for the lockpick.
const YANILLE_ROOM_TICKS = 25, LOCKPICK_BANK_TICKS = 25;

/** What the way to each usable place and from there to `next` costs. */
async function herbTrips(q: QuestPrepHandle, next: { x: number; z: number; level: number }, lockpickBanked: boolean): Promise<Partial<Record<HerbPlace, number>>> {
    const at = q.pos()!, here = { x: at.worldX, z: at.worldZ, level: at.level }, acct = accountForSdk(q.s.sdk);
    const cost = async (from: typeof here, to: typeof here) => (await planTripOffThread(from, to, acct))?.cost;
    const ground = (t: { x: number; z: number }) => ({ x: t.x, z: t.z, level: 0 });
    const level = (skill: string) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
    const sites = legendsDruidSiteOrder({ agility: level('Agility'), thieving: level('Thieving'), lockpick: q.has(LOCKPICK) || lockpickBanked });
    const door = { x: ARDY_DRUID_TOWER_DOOR.x + 1, z: ARDY_DRUID_TOWER_DOOR.z, level: 0 }, citizens = ground(YANILLE_GUAM_WAYPOINTS[0]);
    const trip: Record<HerbPlace, () => Promise<number | undefined>[]> = {
        yanille: () => inYanilleDruidRoom(at) ? [cost(ground(YANILLE_DRUID_STAIRS), next)]
            : [cost(here, ground(YANILLE_DRUID_STAIRS)), cost(ground(YANILLE_DRUID_STAIRS), next), Promise.resolve(YANILLE_ROOM_TICKS + (q.has(LOCKPICK) ? 0 : LOCKPICK_BANK_TICKS))],
        taverley: () => inPlace(DRUID_PLACES.taverley, here.x, here.z) ? [cost(here, next)] : [cost(here, ground(TAVERLEY_DRUID_SPOT)), cost(ground(TAVERLEY_DRUID_SPOT), next)],
        ardougne: () => [cost(here, door), cost(door, next)],
        citizens: () => YANILLE_GUAM_WAYPOINTS.some((wp) => q.cheb(wp.x, wp.z) <= 14) ? [cost(here, next)] : [cost(here, citizens), cost(citizens, next)],
    };
    const priced = await Promise.all(([...sites, 'citizens'] as HerbPlace[]).map(async (place) => {
        const legs = await Promise.all(trip[place]());
        return [place, legs.some((c) => c === undefined) ? undefined : legs.reduce<number>((n, c) => n + c!, 0)] as const;
    }));
    return Object.fromEntries(priced.filter(([, c]) => c !== undefined));
}

/**
 * The herbs from the cheapest place: the chaos druids of Yanille, Taverley or Ardougne by the other players there, and the
 * citizens of Yanille last. A crowded place and a turn at the citizens lead to a new choice, up to one shared limit.
 * `next` is where the account goes after them.
 */
export async function acquireHerbsAtBestPlace(
    q: QuestPrepHandle, herbs: readonly TowerHerb[], next: { x: number; z: number; level: number },
    o: { crowd: DruidCrowdWatch<LegendsDruidSite>; lockpickBanked: boolean },
): Promise<void> {
    const deadline = q.s.tick() + HERB_TRIP_TICKS;
    let lockpickBanked = o.lockpickBanked;
    const starved: Partial<Record<HerbPlace, number>> = {};
    while (herbsShort(q, herbs).length) {
        const left = deadline - q.s.tick();
        if (left <= 0) await q.fail(`herbs short after ${HERB_TRIP_TICKS} ticks`);
        // The census starts before the login or on the way here, so it is here by now.
        for (let i = 0; i < 3 && o.crowd.pending(); i++) await q.waitTicks(1);
        let wanted = 0;
        for (const h of herbsShort(q, herbs)) wanted += (h.count - herbHeld(q, h)) * 128 / (h.share ?? 32);
        const t0 = Date.now(), trips = await herbTrips(q, next, lockpickBanked), others = o.crowd.others();
        const pick = pickHerbPlace({ herbs: wanted, others, trips, starved });
        const place = pick?.place ?? 'taverley';
        console.log(`HERB_PLACE ${JSON.stringify({ place, price: pick?.price, herbs: wanted, others, starved, trips, left, planMs: Date.now() - t0 })}`);
        o.crowd.refresh();
        const from = q.s.tick();
        let end: HerbTripEnd;
        if (place === 'citizens') end = await fightCitizensForHerbs(q, herbs, Math.min(left, CITIZEN_TICKS_PER_HERB));
        else if (place === 'ardougne') end = await acquireHerbsAtArdyDruidTower(q, herbs, left);
        else {
            if (place === 'yanille' && !inYanilleDruidRoom(q.pos())) {
                if (!q.has(LOCKPICK)) {
                    await openBankChecked(q, 'lockpick for the Yanille druids', YANILLE_BANK);
                    await withdrawIdsChecked(q, [{ id: LOCKPICK, amount: 1 }]);
                    await closeBankChecked(q);
                    if (!q.has(LOCKPICK)) { lockpickBanked = false; continue; }
                }
                await druidSiteTrip(q, 'yanille', 'herbs').enter();
            } else if (place === 'taverley') await q.travel('to taverley druids', { ...TAVERLEY_DRUID_SPOT, tol: 4 });
            const there = q.s.tick();
            end = await fightDruidsForHerbs(q, herbs, DRUID_PLACES[place], left - (there - from));
        }
        if (end === 'contested') {
            starved[place] = (starved[place] ?? 0) + 1;
            o.crowd.seen(place as LegendsDruidSite, othersInPlace(q, DRUID_PLACES[place as LegendsDruidSite]));
        }
        console.log(`HERB_PLACE_END ${JSON.stringify({ place, end, ticks: q.s.tick() - from })}`);
    }
    await cleanTripHerbs(q, herbs);
    if (herbsUnclean(q, herbs).length) await q.fail('the herbs are not clean');
    // A teleport leaves the room behind the lock. Without one the door and the stairs do.
    if (inYanilleDruidRoom(q.pos()) && !(await planTripOffThread({ ...YANILLE_DRUID_SPOT, level: 0 }, next, accountForSdk(q.s.sdk)))) await exitYanilleTownDungeon(q);
}

async function acquireGuamFromDruids(
    q: QuestPrepHandle,
    initialBank: Record<number, number>,
    opts: { fromJatix?: boolean; keepGear?: boolean } = {},
): Promise<Record<number, number>> {
    let bank = initialBank;
    let firstFromJatix = !!opts.fromJatix;
    const deadline = q.s.tick() + 2200;
    while ((bank[WATCHTOWER_PREP_ITEMS.guam] ?? 0) === 0 && ((bank[WATCHTOWER_PREP_ITEMS.grimyGuam] ?? 0) > 0 || q.s.tick() < deadline)) {
        if (!firstFromJatix && (bank[WATCHTOWER_PREP_ITEMS.grimyGuam] ?? 0) > 0) {
            await withdrawIdsChecked(q, [{ id: WATCHTOWER_PREP_ITEMS.grimyGuam, amount: 1 }]);
            await closeBankChecked(q);
            const gSlot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
            if (gSlot !== undefined) {
                await q.s.direct({ type: 'useInventoryItem', slot: gSlot, optionIndex: 1, reason: 'clean guam' });
                await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
            }
            bank = await openBankChecked(q, 'post guam clean bank');
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
            break;
        }
        await closeBankChecked(q);
        const direct = firstFromJatix;
        firstFromJatix = false;
        await runGenericCombatSession(q.s as any, {
            target: 'druid',
            cap: Math.max(400, deadline - q.s.tick()),
            maximum: 200,
            env: direct ? { RECONCILE_LOADOUT: '0', BANK_PACK: '0' } : { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
            stop: () =>
                q.has(WATCHTOWER_PREP_ITEMS.guam)
                || q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)
                || (q.st()?.bank?.items ?? []).some((b: any) =>
                    (b.id === WATCHTOWER_PREP_ITEMS.guam || b.id === WATCHTOWER_PREP_ITEMS.grimyGuam) && b.count > 0),
        });
        await closeBankChecked(q);
        if ((q.pos()?.worldZ ?? 0) >= 6400) {
            const exitWps = (q.pos()?.worldX ?? 0) >= 2905
                ? [...TAVERLEY_ROUTE.GATE_CORRIDOR].reverse().map((wp) => ({ x: wp.x, z: wp.z, tol: 4 }))
                : [];
            await q.walk('taverley ladder exit', [...exitWps, { x: TAVERLEY_ROUTE.LADDER_UP.x, z: TAVERLEY_ROUTE.LADDER_UP.z, tol: 2 }]);
            for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) >= 6400; i++) {
                const ladder = q.findLoc((l: any) => l.id === TAVERLEY_ROUTE.LADDER_UP.id && /ladder/i.test(l.name ?? ''));
                if (ladder) await q.opLoc(ladder, q.opIndex(ladder, /climb-up/i));
                await q.waitUntil(() => (q.pos()?.worldZ ?? 0) < 6400, 10);
            }
        }
        if (q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)) {
            const gSlot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
            if (gSlot !== undefined) {
                await q.s.direct({ type: 'useInventoryItem', slot: gSlot, optionIndex: 1, reason: 'clean guam' });
                await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
            }
        }
        bank = await openBankChecked(q, 'post guam bank');
        if (!opts.keepGear) await unequipAll(q);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if ((bank[WATCHTOWER_PREP_ITEMS.guam] ?? 0) === 0) {
        await q.fail('watchtower-prep failed to acquire clean guam');
    }
    return bank;
}

async function tryTeleportToArdougne(q: QuestPrepHandle, bank: Readonly<Record<number, number>>): Promise<boolean> {
    if (!q.st()?.bank?.isOpen) return false;
    const distToArdy = q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z);
    const magicLevel = q.s.sdk.getSkill?.('Magic')?.baseLevel ?? 1;
    const plagueCityComplete = Boolean(
        questFlags((q.s as { client?: unknown }).client)?.some((f) => f.name === 'Plague City' && f.state === 'complete'),
    );
    const runes = watchtowerArdyTeleportRunes({
        bank,
        magicLevel,
        plagueCityComplete,
        distToArdy,
        reserve: envReserveCounts(),
    });
    if (!runes.length) return false;
    await withdrawIdsChecked(q, runes);
    await closeBankChecked(q);
    return castUntilLanded(q.s, 'magic:ardougne_teleport', () => q.near(2661, 3301, 12));
}

async function stageFinalPackAndShop(
    q: QuestPrepHandle,
    initialBank: Record<number, number>,
    gearIds: readonly number[],
    melee: readonly number[],
    spent: readonly number[],
    directArdyRunes: ReadonlyArray<{ id: number; amount: number }> = [],
): Promise<void> {
    let bank = initialBank;
    const wornNow = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const missingGear = gearIds.filter((id) => !wornNow(id) && !q.has(id) && (bank[id] ?? 0) > 0);
    if (missingGear.length) {
        await withdrawIdsChecked(q, missingGear.map((id) => ({ id, amount: 1 })));
        await closeBankChecked(q);
        for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, [WATCHTOWER_PREP_ITEMS.antiDragonShield]]) {
            await equipFirstOwned(q, tier);
        }
        bank = await openBankChecked(q, 'watchtower final pack bank', directArdyRunes.length ? undefined : ARDY_SOUTH_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }

    const bankMiss = missingWatchtowerSupplies(bank, spent);
    // An owned empty vial fills on the way and takes the slot that the shop's vial of water would take.
    const emptyVial = bankMiss.needVialWater ? emptyVialsToFill(bank, 1) : { id: WATCHTOWER_PREP_ITEMS.vialWater, amount: 0 };
    const finalMiss = emptyVial.amount > 0 ? { ...bankMiss, needVialWater: false } : bankMiss;
    const needAemad = finalMiss.needVialWater || finalMiss.needRopes > 0 || finalMiss.needPickaxe;
    const needBaker = finalMiss.foodCount < 10;
    const packReq = watchtowerPackRequest(bank, spent);

    if ((needAemad || needBaker) && !watchtowerShopFitsStagingPack(packReq, bankMiss)) {
        await withdrawIdsChecked(q, [emptyVial, { id: WATCHTOWER_PREP_ITEMS.coins, amount: Math.min(2000, bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0) }]);
        if (needAemad) {
            await fromBank(q, () => q.travel('to ardy aemad', { x: 2613, z: 3294, tol: 2 }));
            await buyFromNpcShop(q, /^(aemad|kortan)$/i, watchtowerAemadShopItems(finalMiss, false));
            if (finalMiss.needVialWater && q.cnt(WATCHTOWER_PREP_ITEMS.vialWater) < 1) {
                await buyVialsOfWaterWithFallback(q, 1);
            }
        }
        if (needBaker) {
            await fromBank(q, () => q.travel('to ardy baker', { x: 2655, z: 3311, tol: 2 }));
            await buyFromNpcShop(q, /^baker$/i, [{ id: 1891, pattern: /^cake$/i, wantTotal: 8 }]);
        }
        await closeBankChecked(q);
        if (emptyVial.amount > 0) await buyVialsOfWaterWithFallback(q, 1);
        bank = await openBankChecked(q, 'post ardy shops bank', ARDY_SOUTH_BANK);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
        await withdrawIdsChecked(q, watchtowerPackRequest(bank, spent));
        await closeBankChecked(q);
        return;
    }

    const reqWithCoins = packReq.map((r) => ({ ...r }));
    if (needAemad || needBaker) {
        const coinTarget = Math.min(2000, bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0);
        const coinEntry = reqWithCoins.find((r) => r.id === WATCHTOWER_PREP_ITEMS.coins);
        if (coinEntry) coinEntry.amount = Math.max(coinEntry.amount, coinTarget);
        else if (coinTarget > 0) reqWithCoins.push({ id: WATCHTOWER_PREP_ITEMS.coins, amount: coinTarget });
    }
    for (const r of directArdyRunes) reqWithCoins.push({ ...r });
    reqWithCoins.push(emptyVial);
    await withdrawIdsChecked(q, reqWithCoins);
    if (directArdyRunes.length) {
        await closeBankChecked(q);
        await castUntilLanded(q.s, 'magic:ardougne_teleport', () => q.near(2661, 3301, 12));
    }
    if (needAemad) {
        await fromBank(q, () => q.travel('to ardy aemad', { x: 2613, z: 3294, tol: 2 }));
        await buyFromNpcShop(q, /^(aemad|kortan)$/i, watchtowerAemadShopItems(finalMiss, true));
        if (finalMiss.needVialWater && q.cnt(WATCHTOWER_PREP_ITEMS.vialWater) < 1) {
            await buyVialsOfWaterWithFallback(q, 1);
        }
    }
    if (needBaker) {
        await fromBank(q, () => q.travel('to ardy baker', { x: 2655, z: 3311, tol: 2 }));
        await buyFromNpcShop(q, /^baker$/i, [{ id: 1891, pattern: /^cake$/i, wantTotal: 8 }]);
    }
    await closeBankChecked(q);
    if (emptyVial.amount > 0) await buyVialsOfWaterWithFallback(q, 1);
}

/**
 * How an account with the kit in the pack goes on: 'here' in the tower, on the ogre hill and in the shaman enclave,
 * 'walk' to the tower first from other ground. Undefined in a skavid cave or on another floor: the normal prep.
 */
export function watchtowerGoesOn(p: { worldX: number; worldZ: number; level: number } | undefined, stage: number): 'here' | 'walk' | undefined {
    if (!p) return undefined;
    const inBox = (x0: number, z0: number, x1: number, z1: number) => p.worldX >= x0 && p.worldX <= x1 && p.worldZ >= z0 && p.worldZ <= z1;
    if (inBox(2538, 3105, 2556, 3118)) return 'here';
    if (p.level !== 0) return undefined;
    if (p.worldZ >= 6400) return stage >= 8 && inBox(2560, 9390, 2630, 9480) ? 'here' : undefined;
    return inBox(2490, 3000, 2600, 3140) ? 'here' : 'walk';
}

/**
 * Acquires any missing Watch Tower supplies strictly, equips gear, and stages the start pack at 2549,3120. A started
 * quest needs only what its journal stage has not taken. True when the kit was in the pack and no step ran.
 * Benches: extra:watchtower-row-crystals, extra:watchtower-row-banked and extra:watchtower-row-potion-lost.
 */
export async function ensureWatchtowerPrep(q: QuestPrepHandle): Promise<boolean> {
    const stage = await questPrepStage(q, 'itwatchtower');
    const held: Record<number, number> = {};
    for (const it of [...q.inv(), ...(q.st()?.equipment ?? [])]) if (it && it.id > 0) held[it.id] = (held[it.id] ?? 0) + (it.count ?? 1);
    const goesOn = watchtowerKitHeld(stage, held) ? watchtowerGoesOn(q.pos(), stage) : undefined;
    if (stage > 0) console.log(`WATCHTOWER_PREP_RESUME ${JSON.stringify({ stage, kitHeld: goesOn ?? false })}`);
    if (goesOn) {
        if (goesOn === 'walk') await q.travel('to watchtower start', { x: 2549, z: 3120, tol: 2 });
        return true;
    }
    // Open the nearest bank first (e.g. Falador West when arriving from ranged-dragons) so East/Taverley tasks run
    // before crossing to Ardougne once instead of ping-ponging across the map.
    let bank = await openBankChecked(q, 'watchtower prep bank');
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    const owned: Record<number, number> = { ...bank };
    for (const it of q.inv()) owned[it.id] = (owned[it.id] ?? 0) + it.count;
    // The ogres, the city guard and the mad skavid give a lost quest item again, but the quest script does not ask: it
    // would brew and win the other crystals, and end at the wizard.
    const lost = stage < 3 ? [] : itwatchtowerHeld(stage).filter((id) => !((owned[id] ?? 0) > 0));
    if (lost.length) await q.fail(`Watch Tower journal stage ${stage}: quest items ${lost.join(',')} are not in the pack or the bank`);
    const spent = itwatchtowerSpent(stage, (id) => owned[id] ?? 0);
    const short = (id: number) => !spent.includes(id) && (bank[id] ?? 0) === 0;
    const miss = missingWatchtowerSupplies(owned, spent);

    const melee = prepMeleeTier(q, bank);
    const gearIds: number[] = ([melee, HELMS, AMULETS, BODIES, LEGS] as ReadonlyArray<readonly number[]>)
        .map((tier) => tier.find((id) => (bank[id] ?? 0) > 0))
        .filter((id): id is number => id !== undefined);
    if ((bank[WATCHTOWER_PREP_ITEMS.antiDragonShield] ?? 0) > 0) gearIds.push(WATCHTOWER_PREP_ITEMS.antiDragonShield);

    // Phase 1: local bank processing (clean grimy guam, grind bat bones if pestle is already owned) at the open bank.
    const localReqs: Array<{ id: number; amount: number }> = [];
    if (miss.hasGrimyGuam) localReqs.push({ id: WATCHTOWER_PREP_ITEMS.grimyGuam, amount: 1 });
    if (miss.hasBatBones && !miss.needPestle && (bank[WATCHTOWER_PREP_ITEMS.groundBatBones] ?? 0) === 0) {
        localReqs.push({ id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 }, { id: WATCHTOWER_PREP_ITEMS.pestle, amount: 1 });
    }
    if (watchtowerFastLocalOnly(miss)) {
        for (const gid of gearIds) localReqs.push({ id: gid, amount: 1 });
        if (localReqs.length) {
            await withdrawIdsChecked(q, localReqs);
            await closeBankChecked(q);
            if (miss.hasGrimyGuam && q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)) {
                const slot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
                if (slot !== undefined) {
                    await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'clean guam' });
                    await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
                }
            }
            if (q.has(WATCHTOWER_PREP_ITEMS.batBones) && q.has(WATCHTOWER_PREP_ITEMS.pestle)) {
                await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
                await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
            }
            for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, [WATCHTOWER_PREP_ITEMS.antiDragonShield]]) {
                await equipFirstOwned(q, tier);
            }
            bank = await openBankChecked(q, 'post local process bank');
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }
        if (q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z) > 12) {
            await tryTeleportToArdougne(q, bank);
            bank = await openBankChecked(q, 'watchtower final pack bank', ARDY_SOUTH_BANK);
            await depositAllExcept(q, new Set());
            bank = bankCounts(q.s);
        }
        await stageFinalPackAndShop(q, bank, gearIds, melee, spent);
    } else {
        const thievingLevel = q.s.sdk.getSkill?.('Thieving')?.baseLevel ?? 1;
        const ardyDruidInline = watchtowerCanUseArdyDruidTower({
            bank,
            distToArdy: q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z),
            thievingLevel,
            spent,
        });
        if (localReqs.length || ardyDruidInline) {
            if (ardyDruidInline) {
                for (const gid of gearIds) localReqs.push({ id: gid, amount: 1 });
            }
            if (localReqs.length) {
                await withdrawIdsChecked(q, localReqs);
                await closeBankChecked(q);
                if (miss.hasGrimyGuam && q.has(WATCHTOWER_PREP_ITEMS.grimyGuam)) {
                    const slot = q.slot(WATCHTOWER_PREP_ITEMS.grimyGuam);
                    if (slot !== undefined) {
                        await q.s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'clean guam' });
                        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.guam), 6);
                    }
                }
                if (q.has(WATCHTOWER_PREP_ITEMS.batBones) && q.has(WATCHTOWER_PREP_ITEMS.pestle)) {
                    await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
                    await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
                }
                if (ardyDruidInline) {
                    for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, [WATCHTOWER_PREP_ITEMS.antiDragonShield]]) {
                        await equipFirstOwned(q, tier);
                    }
                }
                bank = await openBankChecked(q, 'post local process bank');
                await depositAllExcept(q, new Set());
                bank = bankCounts(q.s);
            }
        }

        if (ardyDruidInline && watchtowerCanUseArdyDruidTower({
            bank,
            distToArdy: q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z),
            thievingLevel,
            spent,
        })) {
            await stageFinalPackAndShop(q, bank, gearIds, melee, spent);
            await acquireGuamAtArdyDruidTower(q);
        } else {
            // Phase 2: East / Falador / Taverley supplies before crossing to Ardougne (deferring gold/guam if pickaxe/food
            // must be purchased at Ardougne shops first).
            if (watchtowerCanRunEastGold(bank, spent)) {
                bank = await mineAlKharidGoldBar(q, bank);
            }

            const needJatix = short(WATCHTOWER_PREP_ITEMS.groundBatBones) && (bank[WATCHTOWER_PREP_ITEMS.pestle] ?? 0) === 0;
            const canEastGuam = watchtowerCanRunEastGuam(bank, spent);
            const combinedJatixGuam = needJatix && canEastGuam
                ? watchtowerCombinedJatixGuamWithdraw(bank, gearIds)
                : null;
            if (combinedJatixGuam) {
                await withdrawIdsChecked(q, combinedJatixGuam);
                await closeBankChecked(q);
                for (const tier of [melee, HELMS, AMULETS, BODIES, LEGS, [WATCHTOWER_PREP_ITEMS.antiDragonShield]]) {
                    await equipFirstOwned(q, tier);
                }
                await q.travel('to jatix pestle', { x: 2899, z: 3427, tol: 2 });
                await buyFromNpcShop(q, /^jatix$/i, [{ id: WATCHTOWER_PREP_ITEMS.pestle, pattern: /pestle and mortar/i, wantTotal: 1 }]);
                if (!q.has(WATCHTOWER_PREP_ITEMS.pestle)) {
                    await q.fail('watchtower-prep failed to buy pestle and mortar from Jatix');
                }
                if (q.has(WATCHTOWER_PREP_ITEMS.batBones)) {
                    await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
                    await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
                    if (!q.has(WATCHTOWER_PREP_ITEMS.groundBatBones)) {
                        await q.fail('watchtower-prep failed to grind bat bones');
                    }
                }
                bank = await acquireGuamFromDruids(q, bank, { fromJatix: true, keepGear: true });
            } else {
                if (needJatix) {
                    const jatixReqs = watchtowerJatixWithdraw(bank);
                    if (jatixReqs.length) await withdrawIdsChecked(q, jatixReqs);
                    await fromBank(q, () => q.travel('to jatix pestle', { x: 2899, z: 3427, tol: 2 }));
                    await buyFromNpcShop(q, /^jatix$/i, [{ id: WATCHTOWER_PREP_ITEMS.pestle, pattern: /pestle and mortar/i, wantTotal: 1 }]);
                    if (!q.has(WATCHTOWER_PREP_ITEMS.pestle)) {
                        await q.fail('watchtower-prep failed to buy pestle and mortar from Jatix');
                    }
                    if (q.has(WATCHTOWER_PREP_ITEMS.batBones)) {
                        await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
                        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
                        if (!q.has(WATCHTOWER_PREP_ITEMS.groundBatBones)) {
                            await q.fail('watchtower-prep failed to grind bat bones');
                        }
                    }
                    bank = await openBankChecked(q, 'post jatix pestle bank');
                    await depositAllExcept(q, new Set());
                    bank = bankCounts(q.s);
                }

                if (watchtowerCanRunEastGuam(bank, spent)) {
                    bank = await acquireGuamFromDruids(q, bank, { keepGear: true });
                }
            }

            // Phase 3: stage directly at East bank and Ardougne Teleport straight to Aemad/Watchtower when no West field
            // fetches remain; otherwise cross to Ardougne South Bank once.
            const directArdyRunes = q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z) > 12 && q.st()?.bank?.isOpen
                ? watchtowerCanStageDirectFromEast({
                    bank,
                    magicLevel: q.s.sdk.getSkill?.('Magic')?.baseLevel ?? 1,
                    plagueCityComplete: Boolean(
                        questFlags((q.s as { client?: unknown }).client)?.some((f) => f.name === 'Plague City' && f.state === 'complete'),
                    ),
                    distToArdy: q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z),
                    reserve: envReserveCounts(),
                    spent,
                })
                : [];
            if (directArdyRunes.length) {
                await stageFinalPackAndShop(q, bank, gearIds, melee, spent, directArdyRunes);
            } else {
                if (q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z) > 12) {
                    await tryTeleportToArdougne(q, bank);
                    bank = await openBankChecked(q, 'watchtower ardy bank', ARDY_SOUTH_BANK);
                    await depositAllExcept(q, new Set());
                    bank = bankCounts(q.s);
                }

                // Fallback when gold mining or Taverley druids was deferred until a Bronze pickaxe / cakes were bought in Ardougne.
                const deferredGold = short(WATCHTOWER_PREP_ITEMS.goldBar);
                const deferredGuam = short(WATCHTOWER_PREP_ITEMS.guam);
                if (deferredGold || deferredGuam) {
                    const needPickForGold = deferredGold && !PICK_TIERS.some((id) => (bank[id] ?? 0) > 0);
                    const needFoodForGuam = deferredGuam && mealsOf(id => bank[id] ?? 0) < 10;
                    if (needPickForGold || needFoodForGuam) {
                        await withdrawIdsChecked(q, [{ id: WATCHTOWER_PREP_ITEMS.coins, amount: Math.min(2000, bank[WATCHTOWER_PREP_ITEMS.coins] ?? 0) }]);
                        if (needPickForGold) {
                            await fromBank(q, () => q.travel('to ardy aemad', { x: 2613, z: 3294, tol: 2 }));
                            await buyFromNpcShop(q, /^(aemad|kortan)$/i, [{ id: 1265, pattern: /bronze pickaxe/i, wantTotal: 1 }]);
                        }
                        if (needFoodForGuam) {
                            await fromBank(q, () => q.travel('to ardy baker', { x: 2655, z: 3311, tol: 2 }));
                            await buyFromNpcShop(q, /^baker$/i, [{ id: 1891, pattern: /^cake$/i, wantTotal: 8 }]);
                        }
                        await closeBankChecked(q);
                        bank = await openBankChecked(q, 'post ardy prereq bank', ARDY_SOUTH_BANK);
                        await depositAllExcept(q, new Set());
                        bank = bankCounts(q.s);
                    }
                    if (deferredGold) bank = await mineAlKharidGoldBar(q, bank);
                    if (deferredGuam) bank = await acquireGuamFromDruids(q, bank);
                    if (q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z) > 12) {
                        await tryTeleportToArdougne(q, bank);
                        bank = await openBankChecked(q, 'watchtower ardy bank', ARDY_SOUTH_BANK);
                        await depositAllExcept(q, new Set());
                        bank = bankCounts(q.s);
                    }
                }

                // Phase 4: West / Ardougne field fetches (only if still missing in refreshed bank).
                if (WATCHTOWER_LIT_LIGHTS.every((id) => (bank[id] ?? 0) === 0) && !((bank[WATCHTOWER_PREP_ITEMS.unlitCandle] ?? 0) > 0 && (bank[WATCHTOWER_PREP_ITEMS.tinderbox] ?? 0) > 0)) {
                    await closeBankChecked(q);
                    await pickupGroundItem(q, 'monastery lit candle', WATCHTOWER_PREP_ITEMS.litCandle, { x: 2598, z: 3211, tol: 2 }, 1, 60);
                    bank = await openBankChecked(q, 'post candle bank', ARDY_SOUTH_BANK);
                    await depositAllExcept(q, new Set());
                    bank = bankCounts(q.s);
                }

                if (short(WATCHTOWER_PREP_ITEMS.deathRune)) {
                    await closeBankChecked(q);
                    await pickupGroundItem(q, 'swamp death rune', WATCHTOWER_PREP_ITEMS.deathRune, { x: 2500, z: 2967, tol: 2 }, 1, 60);
                    bank = await openBankChecked(q, 'post death rune bank', ARDY_SOUTH_BANK);
                    await depositAllExcept(q, new Set());
                    bank = bankCounts(q.s);
                }

                if (short(WATCHTOWER_PREP_ITEMS.groundBatBones)) {
                    // The bat fight's weapon (bench extra:watchtower-prep-bat-sword: the adamant sword over the mithril scimitar).
                    const wep = prepMeleeTier(q, bank).find((id) => (bank[id] ?? 0) > 0);
                    await withdrawIdsChecked(q, [
                        ...(wep ? [{ id: wep, amount: 1 }] : []),
                        ...(bank[WATCHTOWER_PREP_ITEMS.pestle] ? [{ id: WATCHTOWER_PREP_ITEMS.pestle, amount: 1 }] : []),
                        ...(bank[WATCHTOWER_PREP_ITEMS.batBones] ? [{ id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 }] : []),
                    ]);
                    await closeBankChecked(q);
                    if (wep) await equipFirstOwned(q, [wep]);
                    if (!q.has(WATCHTOWER_PREP_ITEMS.batBones)) {
                        await killAndLootUntil(q, 'coal trucks giant bats', /giant bat/i, WATCHTOWER_PREP_ITEMS.batBones, { x: 2588, z: 3490, tol: 3 }, 1, 240);
                    }
                    await q.useOnItem(WATCHTOWER_PREP_ITEMS.pestle, WATCHTOWER_PREP_ITEMS.batBones);
                    await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.groundBatBones), 6);
                    bank = await openBankChecked(q, 'post bat bones bank', ARDY_SOUTH_BANK);
                    await depositAllExcept(q, new Set());
                    bank = bankCounts(q.s);
                }

                // Phase 5: equip gear, stage final pack, and buy missing Ardougne shop items on the way to Watchtower.
                await stageFinalPackAndShop(q, bank, gearIds, melee, spent);
            }
        }
    }

    // Light unlit candle if that is what the bank held.
    if (WATCHTOWER_LIT_LIGHTS.every((id) => !q.has(id)) && q.has(WATCHTOWER_PREP_ITEMS.unlitCandle) && q.has(WATCHTOWER_PREP_ITEMS.tinderbox)) {
        await q.useOnItem(WATCHTOWER_PREP_ITEMS.tinderbox, WATCHTOWER_PREP_ITEMS.unlitCandle);
        await q.waitUntil(() => q.has(WATCHTOWER_PREP_ITEMS.litCandle), 6);
    }

    const prayBase = q.s.sdk.getSkill?.('Prayer')?.baseLevel ?? 1;
    const prayPts = q.st()?.prayers?.prayerPoints ?? q.s.sdk.getSkill?.('Prayer')?.level ?? prayBase;
    if (prayBase >= 43 && prayPts <= Math.min(43, Math.floor(prayBase * 0.6))) {
        await q.travel('monastery prayer recharge', { x: 2604, z: 3208, tol: 2 });
        const altar = q.findLoc((l: any) => /altar/i.test(l.name ?? ''));
        if (altar) {
            await q.opLoc(altar, 1);
            await q.waitTicks(2);
        }
    }
    await q.travel('to watchtower start', { x: 2549, z: 3120, tol: 2 });
    return false;
}

export async function runWatchtowerPrep(cap = 2400, account?: string, existingSession?: Session): Promise<void> {
    const openQuest = await resolveOpenQuest();
    const q = await openQuest({
        cap,
        eatAt: 50,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        const kitHeld = await ensureWatchtowerPrep(q);
        if (existingSession) return;
        await q.end(true, kitHeld ? 'watchtower-prep resume: quest started, kit held' : 'watchtower-prep');
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}
