// Quest sweep entrypoints: stage bank/shop/gathered quest supplies, handle special area exits, and dispatch generated quest scripts.
import { shelfClock } from '../../../core/src/shop-memory';
import { applyOpenBoardStyle } from '../../../core/src/open-board-style';
import { isMeal, mealCount, mealIds, mealIdsBySlot } from '../../../core/src/meals';
import { sumCounts } from '../../../core/src/inventory-count';
import { parseWaitOffline } from '../../../core/src/wait-offline';
import { envReserveCounts } from '../../../core/src/walk-leg';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { clientBlocked, clientReach } from '../../../core/src/reach';
import { isStopFilePresent } from '../stop';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { accountOf, finish, finishHooks, getWorld, openBot } from '../../../core/src/bot';
import { guardGatedSession } from '../../../core/src/loot';
import { hasIronmanLossGate } from '../../../core/src/ironman-loss-gate';
import { attachIronmanShopGuard } from '../market/ironman-shop-guard';
import { eatFirst, ENTRY_HP, entryCheck, firstMeals, mealSlots, NO_SLOT_HP, spareRows, type EntryCheck } from './entry-check';
import { bankShut, depositBatchFast, ensureBankOpen, hasFastBankDirect, leaveBank, openBankOrChest, withdrawBatchFast } from '../../../core/src/bank-trip';
import { depositFast, parsePackKeep, withdrawFast } from '../../../core/src/bank-fast';
import { ARROWS, BOWS, NPC_SOURCES, TINDERBOX, gatherItems, gatherTourTiles, killTourOrder, magicKit, rangedKit, arrowsFor, castsFor, ranksByTour, tourCostToGo, type Gather } from '../../../core/src/gather';
import type { Session } from '../../../core/src/inprocess';
import { isLocalServer } from '../../../core/src/localserver';
import { productionStopRequested } from '../../../core/src/production-life';
import { readQuestJournalStage } from '../../../core/src/quest-journal';
import { PROTECT, protectSessionPrayer } from '../../../core/src/prayer-guard';
import { questFlags } from '../../../core/src/quest-status';
import { sellersByDistance } from '../../../core/src/shop-index';
import { ANTIPOISON_IDS, holdSessionEater, questFoodDefinitions, selectQuestFood, sessionPoisoned, startQuestSustain } from '../../../core/src/sustain';
import { USER_EVENT_CAP } from '../../../core/src/tick-burst';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { loadTravel } from '../../../core/src/travel';
import { loadTransports, type Account, type Tile, type Transport, type World } from '../../../core/src/world';
import { BotActions } from '../../../../vendor/rs-sdk/sdk/actions';
import { QUEST_NAMES } from './chain';
import { BARCRAWL_CARD, barcrawlDoneByCage, readBarcrawlCard } from './barcrawl';
import { ahoyNeeds } from './ahoy';
import { mdaughterNeeds } from './mdaughter';
import { keeperUnitPrice } from '../market/shop-price';
import { dashThroughDoor, inGhostBasement, leaveGhostBasement, retainedGhostBankSkull, retainedGhostSkull } from './helpers';
import { bankedStage, lostItemAsks } from './resume';
import { arenaFloor, morttonOilLost, canResumeArenaOgre, caughtBeforeStart, crestExtra, crestNeeds, withExtra, withoutSpent, openerFirst, miscNeeds, questEntry, questVitals, selfResumesHere, resumeFrom, resumeStart, stageItemUsed, tbwtLateTools, tbwtLost, leavesFallsAfterQuest, WATERFALL_COMPLETE, type QuestJournalState, type QuestResume } from './resume';
import {
    NATURE_REF,
    registerQuestRuntime,
    resolveOwnedLoadoutDeps,
    resolveShiloTransit,
    scriptRelPath,
    QUEST_SCRIPT_ALIAS,
    type OwnedKitLike,
    type ShiloTransitLike,
} from './runtime';
import { MM_VARROCK_CASTS } from './mm-helpers';
import {
    ANTIPOISONS,
    BARE,
    BOAT_FARES,
    jungleFare,
    BUILD_MEALS,
    armMeleeKills,
    leaveKillWeapon,
    fightMealSurplus,
    fightMealTrim,
    canWearGatherWeaponEarly,
    displacedWornForEarlyWeapon,
    bareAfterGathers,
    COINS,
    armedStage,
    fireMeleeWeapon,
    fireQuestMelee,
    fireQuestPack,
    gatherSlotRows,
    ikovWornKit,
    visitedShopSeller,
    withOwnedWeapon,
    rollQuestPack,
    rollKit,
    rollShopBuys,
    questWornKit,
    teleportWalkFare,
    HECKEL_DUST,
    MANOR_FOOD,
    MANOR_POISON,
    MIN_PICKUP_SLOTS,
    PRAYER_POTIONS,
    QUEST_ARROWS,
    QUEST_CASTS,
    QUEST_ALT_PACK,
    QUEST_FINDS,
    optionalFinds,
    QUEST_KEEP,
    QUEST_PICKUPS,
    STACKS,
    spareStacks,
    STURDY,
    sturdyFoodTrim,
    STURDY_MEALS,
    STURDY_OPTIONAL,
    UNDERGROUND,
    approachOf,
    WORN_KIT,
    BANKS,
    bareDeposits,
    bareRoomDeposits,
    bareWornDeposits,
    buildPack,
    catalogItem,
    cheb,
    sellerStockChance,
    shelfCamped,
    shelfShortSinceSeen,
    shelfTaken,
    coalesceItems,
    countItems,
    depositPlan,
    eatAtFor,
    eastOfPass,
    fares,
    fightMeals,
    dragonCakeDeposit,
    karamjaVisit,
    lakeDeposits,
    dropSpareMeals,
    fightMealsShort,
    fluffsKittenGiven,
    foodShort,
    groundShopNeeds,
    spareBuys,
    heckelDustNeed,
    ikovExcessMeals,
    itemIdOf,
    mealsOptional,
    princeKitNeeds,
    emptyShopIds,
    emptySteps,
    gatherSeller,
    shopStockChance,
    shopFailedSpawns,
    shopKnownEmpty,
    START_SHOP_REACH,
    startShopReach,
    toolHandedKit,
    TOOL_HANDED_QUESTS,
    zombiequeenLightNeeds,
    noTollBank,
    spareCoins,
    sweepCarry,
    carryGathers,
    behindKharidToll,
    buysAtStart,
    sameSideSpawnsFirst,
    stageTour,
    stageTourInputs,
    useStageTour,
    lessBought,
    jailerBowKit,
    keepsItem, questLeftover,
    lightPlan,
    manorFoodNeed,
    manorPoisonNeed,
    mealPlan,
    mergeShopAndToolMissing,
    leaveToManorTrip,
    nearestBanks,
    nextBuyIndex,
    jungleChainNeeds,
    laterVialBuys,
    withJungleChainBread,
    needs,
    pickInstead,
    plan,
    missingAfterGather,
    prayerCovers,
    praysOnTheWay,
    presetFor,
    nextStepKit,
    withNextKitHolds,
    prestageBankHubItems,
    prestageSharedHubItems,
    prestageRouteBuys,
    wornStacksToPack,
    takeOffWornStacks,
    QUEST_PICKUP_SLOTS,
    questGatherPlan,
    creditFilledInputs,
    creditSpawnInputs,
    withOwnedAxe,
    withOwnedIkovBow,
    withOwnedPickaxe,
    tbwtOwnedSpear,
    withOwnedTbwtSpear,
    withTbwtMonkeyKit,
    questSkillTraining,
    questTravelItems,
    approachRunes,
    reservedEdible,
    returnToAmik,
    withFightMeals,
    chainMealSurplus,
    keepsFightMeal,
    fullFightWithdrawal,
    withExitRunes,
    withPassBow,
    QUEST_EXIT_RUNES,
    crestAntipoisonNeeds,
    myrequeSickleNeeds,
    squirePieNeeds,
    demonBankBoneNeeds,
    demonRunesForBones,
    scorpionAntipoisonNeeds,
    digOpalKitNeeds,
    scorpionShopBeforeBank,
    wydinBeforeBank,
    merlinBaker,
    grailBankWeapons,
    REPEAT_CASTS,
    scorpionBarcrawlNeeds,
    scorpionEntryRefusal,
    stageQuestTeleRunes,
    sellersByTravel,
    shopCoinTake,
    shortCoins,
    shopPlan,
    slotNeed,
    slotsFor,
    staysCount,
    toolPlan,
    travelDistance,
    wornKitPlan,
    sweepBankView,
    bankPassWork,
    besideGathers,
    bulkGathersLast, withdrawMore,
    inputsLeaveFirst,
    netBankPass,
    questPickupSlots,
    ETCETERIA_BANK, questIsleBank,
    miscIsleBankNeeds,
    type Buy,
    type CastSwap,
    morttonBrewParts,
    morttonExtraCoins,
} from './sweep-plan';
import { landmass } from '../../../core/src/spawn-index';
import {
    amikIO,
    atTile,
    buyFromShops,
    CANIFIS_BANK,
    canStageInMorytania,
    exitMorytaniaPocketsToSurface,
    fetchHeckelDust,
    fetchManorFishFood,
    finishBlackKnight,
    handOver,
    drainedSellersWait,
    emptyInPack,
    inMorytania,
    isMorytaniaTile,
    talkOpener,
    heckelIO,
    inputSlots,
    leaveFishingContest,
    leaveQuestGround,
    leaveBelowStairs,
    leaveMorytania,
    onMorytaniaSurface,
    leaveStronghold,
    lightAtBank,
    lowShelfTake,
    manorIO,
    planStageTeleportRunes,
    teleportPlanTile,
    planTeleportRunes,
    prayBefore,
    raiseFare,
    reachCanifisBank,
    reachStart,
    startBehindDoor,
    recoverLowHpInRellekka,
    reserveInputSlots,
    sellerLocked,
    trainFishing,
    walkFar,
} from './sweep-travel';
import { TREUS_LONG_DAMAGE, treusMealsShort, treusTopUp } from './treus';
import type { SweepApiOptions } from './types';
import { withOwnedBridgeBow, withSpareBridgeArrows } from './upass-bow';
import { regicideGathers } from './regicide-place';
import { withOwnedCrestMoulds } from './sweep-needs';
import { staffWieldable, withCastStaff } from './cast-staff';
import { passingSlots, passingWithdraw } from './passing-stops';

export * from './sweep-plan';
export * from './sweep-travel';
export type { SweepApiOptions };

type Item = { id: number; count: number };

export type ApiSweepDeps = {
    open: typeof openBot;
    world: typeof getWorld;
    go: typeof import('../../../core/src/walk').goTo;
    loadout: (s: Session, value: unknown, stop?: () => boolean) => Promise<{ ok: boolean; reason?: string; failure?: string; [k: string]: unknown }>;
    load: (path: string) => Promise<Record<string, unknown>>;
    finish: (sessions: Session[], ok: boolean, detail: string) => Promise<unknown>;
    exists: (path: string) => boolean;
    stop: () => boolean;
    transit: (s: Session, j: { protectMelee?: boolean }, alive: () => boolean) => ShiloTransitLike;
};

// A complete Fenkenstrain pack can reach the castle from Canifis without recrossing the Salve.
export function stageOnCastleSide(
    quest: string, p: { worldX: number; worldZ: number; level: number } | null | undefined,
    need: ReadonlyMap<number, number>, food: ReadonlyMap<number, number>, pack: readonly Item[], missingHeld: number,
) {
    return quest === 'fenk' && !!p && onMorytaniaSurface(p) && p.worldZ >= 3458
        && !missingHeld && !plan(need, pack, []).missing.length && !foodShort(food, pack, need);
}

export const MAX_BANK_CLOSE_RETRIES = 3;
const MAX_SUSTAIN_RESTARTS = 3;

/** What the sweep eats on its walks. The game drops an eat on a log balance or another delayed step, so an eat with no
 *  effect is sent again two times, as in the quest scripts (quest-lib.ts). Without a retry one lost eat ended all eating:
 *  a poisoned account then came to the Dagannoth Mother and fled at 28 Hitpoints (hosted run 52306197517 seed 7). */
export const sweepEatPolicy = (eatAt: number | ((maxHp: number) => number), reserved: Readonly<Record<number, number>>) => ({
    food: [...questFoodDefinitions().keys()], eatAt, reserved, dropRetries: 2,
});

/** Retry a sweep bank pass only when an external action (e.g. urgent poison eat) closed the bank modal mid-pass. */
export function shouldRetryClosedBankPass(
    bankOpen: boolean,
    retries: number,
    maxRetries = MAX_BANK_CLOSE_RETRIES,
): boolean {
    return !bankOpen && retries < maxRetries;
}

/** Let sustain finish eating held unreserved food while the bank is already closed so it does not re-close on reopen. */
export async function settleClosedBankSustain(
    s: { sdk: { getState(): any }; tick(): number; onTick(cb: () => void): () => void },
    eatAt: number,
    food: readonly number[],
    reserved: Readonly<Record<number, number>>,
    maxWaitTicks = 12,
    quietTicks = 4,
): Promise<number> {
    const start = s.tick();
    const countFood = (inv: readonly Item[] | undefined) => {
        if (!inv?.length) return 0;
        let total = 0;
        for (const id of food) total += countItems(inv, id);
        return total;
    };
    let quiet = 0;
    let lastHp = s.sdk.getState()?.player?.hp;
    let lastFood = countFood(s.sdk.getState()?.inventory);
    while (s.tick() - start < maxWaitTicks) {
        const cur = s.sdk.getState();
        const hp = cur?.player?.hp;
        if (typeof hp !== 'number' || hp > eatAt) break;
        if (!selectQuestFood(cur, { food, eatAt, reserved })) break;
        await waitTicks(s, 1);
        const next = s.sdk.getState();
        const nextHp = next?.player?.hp;
        const nextFood = countFood(next?.inventory);
        if (nextHp !== lastHp || nextFood !== lastFood) {
            lastHp = nextHp;
            lastFood = nextFood;
            quiet = 0;
        } else if (++quiet >= quietTicks) {
            break;
        }
    }
    return s.tick() - start;
}

export type SweepWithdrawResult = { ok: true } | { ok: false; reason: string; bankClosed: boolean };

export async function runSweepWithdrawBatch(
    s: Session,
    withdraw: readonly Item[],
    waitBank: (pred: () => boolean, timeoutTicks: number) => Promise<boolean>,
    pack: () => Item[],
    rows: () => Item[],
    log: (line: string) => void = console.log,
): Promise<SweepWithdrawResult> {
    const st = () => s.sdk.getState();
    const items = coalesceItems(withdraw);
    if (!items.length) return { ok: true };
    if (!st()?.bank?.isOpen) return { ok: false, reason: 'bank closed before withdraw', bankClosed: true };
    if (hasFastBankDirect(s)) {
        const expectedById = new Map<number, number>();
        const beforeById = new Map<number, number>();
        const bankBeforeById = new Map<number, number>();
        for (const w of items) {
            if (!(st()?.bank?.items ?? []).some((i: any) => i.id === w.id)) {
                return { ok: false, reason: `bank row ${w.id} vanished`, bankClosed: !st()?.bank?.isOpen };
            }
            if (!beforeById.has(w.id)) {
                beforeById.set(w.id, countItems(pack(), w.id));
                bankBeforeById.set(w.id, countItems(rows(), w.id));
            }
            expectedById.set(w.id, (expectedById.get(w.id) ?? 0) + w.count);
        }
        const packFree = 28 - pack().length;
        const reqs = items.map((w) => {
            const bankBefore = bankBeforeById.get(w.id)!;
            const useAll = w.count === bankBefore && w.count > 1 && (STACKS.has(w.id) || (w.count > 10 && packFree >= w.count));
            return { id: w.id, amount: useAll ? -1 : w.count };
        });
        const res = await withdrawBatchFast(s, reqs, waitBank, { timeoutTicks: 10 });
        let missingCredit: string | undefined, missingDebit: string | undefined;
        const bankOpen = !!st()?.bank?.isOpen;
        for (const [id, want] of expectedById) {
            const before = beforeById.get(id)!;
            const bankBefore = bankBeforeById.get(id)!;
            const after = countItems(pack(), id), bankAfter = bankOpen ? countItems(rows(), id) : null;
            const observed = after === before + want && bankAfter === bankBefore - want;
            log(`QUEST_SWEEP_WITHDRAW ${JSON.stringify({ id, count: want, before, after, bankBefore, bankAfter, observed })}`);
            if (after !== before + want) missingCredit ??= `${id}:${want}`;
            if (bankAfter !== bankBefore - want) missingDebit ??= `${id}:${want}`;
        }
        if (missingCredit) return { ok: false, reason: `withdraw credit unobserved ${missingCredit}`, bankClosed: !bankOpen };
        if (missingDebit) return { ok: false, reason: `withdraw debit unobserved ${missingDebit}`, bankClosed: !bankOpen };
        if (!res.ok) return { ok: false, reason: 'withdraw batch unsettled', bankClosed: !bankOpen };
        return { ok: true };
    }
    for (const w of items) {
        const row = (st()?.bank?.items ?? []).find((i: any) => i.id === w.id);
        const before = countItems(pack(), w.id);
        const bankBefore = countItems(rows(), w.id);
        if (!row) return { ok: false, reason: `bank row ${w.id} vanished`, bankClosed: !st()?.bank?.isOpen };
        await s.bot.withdrawItem(row, w.count);
        const observed = await waitUntil(s, () => countItems(pack(), w.id) === before + w.count && countItems(rows(), w.id) === bankBefore - w.count, {
            timeoutTicks: 10,
        });
        const bankOpen = !!st()?.bank?.isOpen;
        log(`QUEST_SWEEP_WITHDRAW ${JSON.stringify({ id: w.id, count: w.count, before, after: countItems(pack(), w.id), bankBefore, bankAfter: bankOpen ? countItems(rows(), w.id) : null, observed })}`);
        if (!observed) return { ok: false, reason: `withdraw debit unobserved ${w.id}:${w.count}`, bankClosed: !bankOpen };
    }
    return { ok: true };
}

const STAGING_TELE_RUNE_IDS = new Set([554, 555, 556, 557, 563]);
const SHOP_TELE_ELEMENTAL_IDS = new Set([554, 555, 556, 557]);
const SHOP_TELE_ELEMENTAL_CAP = 10;
const VARROCK_TELE_DEST: Tile = { x: 3213, z: 3424, level: 0 };

// Preserves a quest's staged teleport runes in `food` alongside `need` during staging walks so `walkFar` never spends
// them before handover (e.g., Eadgar's Ruse Falador Teleports 563:3, 556:9, 555:3 live in `food`, matching
// applyTeleRuneAdds's `need + food` reserve contract).
export function stagingReserve(
    need: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
): Map<number, number> {
    const out = new Map(need);
    for (const [id, count] of food) {
        if (STAGING_TELE_RUNE_IDS.has(id) && count > 0) {
            out.set(id, (out.get(id) ?? 0) + count);
        }
    }
    return out;
}

/**
 * Relaxes `reserve` during a `buyFromShops` walk for elemental teleport runes whose shop purchase was explicitly
 * topped up by `applyShopBackedTeleAdds` so pre-shop teleports (e.g. Varrock Teleport -> Aubury) can spend from the
 * carried pack stack that the shop visit immediately replenishes.
 */
export function reserveForShopBuys(
    reserve: ReadonlyMap<number, number>,
    buys: readonly { id: number; count: number }[],
    shopTeleAdds: readonly Item[],
): ReadonlyMap<number, number> {
    if (!shopTeleAdds.length || !buys.length) return reserve;
    const addedIds = new Set(shopTeleAdds.filter((r) => r.count > 0 && SHOP_TELE_ELEMENTAL_IDS.has(r.id)).map((r) => r.id));
    if (!addedIds.size) return reserve;
    const out = new Map(reserve);
    for (const b of buys) {
        if (!addedIds.has(b.id) || b.count <= 0) continue;
        const cur = out.get(b.id) ?? 0;
        if (cur > 0) out.set(b.id, Math.max(0, cur - b.count));
    }
    return out;
}

/**
 * Retargets a single-stop surface shop bundle (e.g. Horror from the Deep's runes at Betty, 172 tiles from Falador
 * West Bank) to a Varrock-Teleport-adjacent seller covering every item (e.g. Aubury, 40 tiles from Varrock Square,
 * cost 56) when >= 2 spendable Law runes, Fire capability, and >= 3 pre-shop Air runes are available and the target
 * shelf is at least as stocked as the primary seller.
 */
export function retargetVarrockTeleShop<
    B extends { id: number; count: number; npc: string; npcId: number; tile: Tile; alts?: { npc: string; npcId: number; tile: Tile }[] },
>(
    buys: B[],
    start: Tile,
    opts: {
        magicLevel: number;
        spendableLaws: number;
        hasFire: boolean;
        preShopAir: number;
        freeCoins?: number;
        rankedSellers: (id: number, count: number) => readonly { npc: string; npcId: number; tile: Tile; title?: string; stock?: number; short?: boolean }[];
        stockChance: (title: string | undefined, id: number) => number;
    },
): boolean {
    if (!buys.length || start.level !== 0 || start.z >= UNDERGROUND) return false;
    if (opts.magicLevel < 25 || opts.spendableLaws < 2 || !opts.hasFire || opts.preShopAir < 3) return false;
    if (opts.freeCoins !== undefined && opts.freeCoins < 300) return false;
    const keyOf = (s: { npcId: number; tile: Tile }) => `${s.npcId}:${s.tile.x}:${s.tile.z}:${s.tile.level}`;
    const p0 = buys[0]!;
    if (p0.tile.level !== 0 || p0.tile.z >= UNDERGROUND) return false;
    const primaryKey = keyOf(p0);
    if (!buys.every((b) => keyOf(b) === primaryKey)) return false;
    const primaryDist = cheb(start, p0.tile);
    if (primaryDist <= 80) return false;

    const perBuy = buys.map((b) => opts.rankedSellers(b.id, b.count));
    const firstCands = perBuy[0] ?? [];
    let chosen: (typeof firstCands)[number] | undefined;
    let chosenDist = Infinity;
    for (const cand of firstCands) {
        const ck = keyOf(cand);
        if (ck === primaryKey || cand.tile.level !== 0 || cand.tile.z >= UNDERGROUND) continue;
        const teleDist = cheb(VARROCK_TELE_DEST, cand.tile);
        if (teleDist > 45 || primaryDist - (teleDist + 15) < 50) continue;
        let ok = true;
        for (let i = 0; i < buys.length; i++) {
            const b = buys[i]!;
            const list = perBuy[i]!;
            const m = list.find((x) => keyOf(x) === ck);
            if (!m || m.short || (b.count > 1 && m.stock !== undefined && m.stock < b.count)) {
                ok = false;
                break;
            }
            const pm = list.find((x) => keyOf(x) === primaryKey);
            if (opts.stockChance(m.title, b.id) < opts.stockChance(pm?.title, b.id)) {
                ok = false;
                break;
            }
        }
        if (ok && teleDist < chosenDist) {
            chosen = cand;
            chosenDist = teleDist;
        }
    }
    if (!chosen) return false;
    const chosenKey = keyOf(chosen);
    for (const b of buys) {
        const oldPrimary = { npc: b.npc, npcId: b.npcId, tile: b.tile };
        b.npc = chosen.npc;
        b.npcId = chosen.npcId;
        b.tile = chosen.tile;
        const rest = (b.alts ?? []).filter((a) => keyOf(a) !== chosenKey && keyOf(a) !== primaryKey);
        b.alts = [oldPrimary, ...rest].slice(0, 8);
    }
    return true;
}

/**
 * Exposes up to `SHOP_TELE_ELEMENTAL_CAP` elemental teleport runes in `budget.bank` when `buys` already purchases
 * that elemental rune at a rune shop, so `planStageTeleportRunes` can plan shop-backed teleports (e.g. Horror from
 * the Deep casting Varrock Tele -> Aubury and Camelot Tele -> Barbarian Outpost even when `bankAfter Air === 0`).
 */
export function shopBackedTeleBudget(
    budget: { acct: Account; bank: Item[] },
    buys: readonly { id: number; count: number }[],
    pack: readonly Item[],
    withdraw: readonly Item[],
    nameOf: (id: number) => string | undefined,
    preShopLegShort = false,
): { acct: Account; bank: Item[] } {
    if (!buys.length) return budget;
    const hasLaws = countItems(budget.bank, 563) + (budget.acct.counts?.lawrune ?? 0) > 0;
    if (!hasLaws) return budget;
    const buyIds = new Set(buys.filter((b) => b.count > 0 && SHOP_TELE_ELEMENTAL_IDS.has(b.id)).map((b) => b.id));
    if (!buyIds.size) return budget;
    const bank = budget.bank.map((r) => ({ ...r }));
    for (const id of buyIds) {
        const preShopHeld = countItems(pack, id) + countItems(withdraw, id);
        if (preShopHeld < 5 && !preShopLegShort) continue;
        const n = nameOf(id);
        const haveFree = countItems(bank, id) + (n ? budget.acct.counts?.[n] ?? 0 : 0);
        if (haveFree >= SHOP_TELE_ELEMENTAL_CAP) continue;
        const add = SHOP_TELE_ELEMENTAL_CAP - haveFree;
        const row = bank.find((r) => r.id === id);
        if (row) row.count += add;
        else bank.push({ id, count: add });
    }
    return { acct: budget.acct, bank };
}

// Computes the unreserved pack and bank rune budget available for optional travel teleports, matching
// applyTeleRuneAdds's exact `countItems(bank, id) >= planned + want` contract so planning never over-budgets
// runes already committed to `withdraw` or `need + food` (which would cause applyTeleRuneAdds to drop all teleports).
export function spendableTeleBudget(
    acct: Account,
    bank: readonly Item[],
    withdraw: readonly Item[],
    pack: readonly Item[],
    need: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
    nameOf: (id: number) => string | undefined,
): { acct: Account; bank: Item[] } {
    const ids = new Set<number>();
    for (const r of pack) ids.add(r.id);
    for (const r of bank) ids.add(r.id);
    for (const r of withdraw) ids.add(r.id);
    for (const id of need.keys()) ids.add(id);
    for (const id of food.keys()) ids.add(id);
    const counts: Record<string, number> = { ...(acct.counts ?? {}) };
    const items = new Set(acct.items);
    const freeBankRows: Item[] = [];
    for (const id of ids) {
        const n = nameOf(id);
        if (!n || !/rune$/.test(n)) continue;
        const P = countItems(pack, id);
        const W = countItems(withdraw, id);
        const B = countItems(bank, id);
        const R = (need.get(id) ?? 0) + (food.get(id) ?? 0);
        const freePack = Math.max(0, P - R);
        const excess = Math.max(0, P + W - R);
        const freeBank = B >= W ? (B - W) + (excess - freePack) : Math.max(0, excess - freePack);
        if (freePack > 0) {
            counts[n] = freePack;
            items.add(n);
        } else {
            delete counts[n];
            items.delete(n);
        }
        if (freeBank > 0) freeBankRows.push({ id, count: freeBank });
    }
    return { acct: { ...acct, items: [...items], counts }, bank: freeBankRows };
}

/**
 * Builds the ordered surface staging stops (shops + gathers in execution order) for `planStageTeleportRunes`,
 * matching `buysAtStart`, `stageTour`, `sameSideSpawnsFirst`, and `killTourOrder`.
 */
export function collectStageStops(
    start: Tile,
    dest: Tile,
    buys: readonly Buy[],
    gathers: readonly Gather[],
    gatherTiles: readonly (readonly Tile[] | null)[],
    transports: readonly Transport[],
    gatherInputs: ReadonlySet<number>,
    opts: { allowTour?: boolean; allowPreGather?: boolean; extraPreTiles?: readonly Tile[]; gliderUnlocked?: boolean } = {},
): Tile[] {
    const allowTour = opts.allowTour ?? true;
    const allowPreGather = opts.allowPreGather ?? true;
    const toSurface = (t: Tile | undefined): Tile | undefined =>
        !t ? undefined : (t.level === 0 && t.z < UNDERGROUND ? t : approachOf(transports, t));
    const bestTourTile = (from: Tile, set: readonly Tile[] | null | undefined, toGo: (t: Tile) => number): Tile | undefined => {
        if (!set?.length) return undefined;
        let best = set[0]!;
        let bestC = cheb(from, best) + toGo(best);
        for (let i = 1; i < set.length; i++) {
            const c = cheb(from, set[i]!) + toGo(set[i]!);
            if (c < bestC) { best = set[i]!; bestC = c; }
        }
        return best;
    };
    const buyOrder = buysAtStart(buys, dest, gatherInputs, gathers.length);
    const tour = allowTour && buyOrder.early.length && gathers.length
        ? stageTour(buyOrder.early, gathers, start, dest, gatherTiles, gatherInputs)
        : null;
    const joint = useStageTour(tour) ? tour : null;
    const out: Tile[] = [];
    let cursor = start;
    const pushTile = (raw: Tile | undefined) => {
        const s = toSurface(raw);
        if (!s) return;
        if (cheb(cursor, s) <= 40) return;
        out.push(s);
        cursor = s;
    };
    // Mirror buyFromShops's nextBuyIndex ordering so planned legs follow actual shop visitation order
    // (e.g. Death Plateau visits Blurberry Bar -> Ardougne Baker -> Falador Tele -> Tostig, never Tostig first).
    const pushBuys = (list: readonly Buy[], nextDest: Tile) => {
        const rem = [...list];
        while (rem.length) {
            const idx = nextBuyIndex(cursor, rem.map((b) => b.tile), nextDest, opts.gliderUnlocked);
            const [picked] = rem.splice(idx, 1);
            pushTile(picked!.tile);
        }
    };
    const tileByGather = new Map<Gather, readonly Tile[] | null>();
    for (let i = 0; i < gathers.length; i++) tileByGather.set(gathers[i]!, gatherTiles[i] ?? null);
    // Mirror gatherItems's killTourOrder + tourCostToGo tile selection so multi-spawn gathers pick the tile on the
    // real route toward `nextDest` (e.g. Viking picks Rellekka Onion rather than Lumbridge Onion).
    const pushGathers = (list: readonly Gather[], nextDest: Tile) => {
        if (!list.length) return;
        const sets = list.map((g) => tileByGather.get(g) ?? null);
        const order = killTourOrder(list, cursor, nextDest, sets);
        const orderedGathers = order.map((k) => list[k]!);
        const orderedSets = order.map((k) => sets[k] ?? null);
        for (let i = 0; i < orderedSets.length; i++) {
            const set = orderedSets[i];
            if (!set?.length) continue;
            const picked = ranksByTour(orderedGathers, i, nextDest)
                ? bestTourTile(cursor, set, tourCostToGo(orderedSets.slice(i + 1), nextDest))
                : set[0];
            pushTile(picked);
        }
    };
    const firstDestOf = (nextBuys: readonly Buy[], nextGathers: readonly Gather[], fallback: Tile): Tile => {
        if (nextBuys.length) return nextBuys[0]!.tile;
        if (nextGathers.length) {
            const s = tileByGather.get(nextGathers[0]!);
            if (s?.length) return s[0]!;
        }
        return fallback;
    };
    if (joint) {
        for (let k = 0; k < joint.steps.length; k++) {
            const step = joint.steps[k]!;
            const next = joint.steps[k + 1];
            const stepDest = next
                ? ('buys' in next ? firstDestOf(next.buys, [], dest) : firstDestOf([], next.gathers, dest))
                : firstDestOf(buyOrder.late, [], dest);
            if ('buys' in step) pushBuys(step.buys, stepDest);
            else pushGathers(step.gathers, stepDest);
        }
        pushBuys(buyOrder.late, dest);
    } else {
        let afterGathers = gathers;
        if (allowPreGather && gathers.length) {
            const preTiles = [...buyOrder.early.map((b) => b.tile), ...(opts.extraPreTiles ?? [])];
            const pre = sameSideSpawnsFirst(gathers, start, preTiles, dest, gatherTiles);
            if (pre.before.length) {
                pushGathers(pre.before, buyOrder.early[0]?.tile ?? opts.extraPreTiles?.[0] ?? dest);
                afterGathers = pre.after;
            }
        }
        pushBuys(buyOrder.early, firstDestOf([], afterGathers, firstDestOf(buyOrder.late, [], dest)));
        pushGathers(afterGathers, firstDestOf(buyOrder.late, [], dest));
        pushBuys(buyOrder.late, dest);
    }
    return out;
}

// Adds bank-backed travel teleport runes without spending quest need/food reserves or overdrawing duplicate withdraw rows.
// Returns the exact optional rune deltas applied so capacity-tight quests (e.g. Demon Slayer's 28/28 pack) can revert them.
export function applyTeleRuneAdds(
    tele: readonly Item[],
    withdraw: Item[],
    pack: readonly Item[],
    bank: readonly Item[],
    need: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
): Item[] {
    const adds = tele.map((r) => {
        const planned = countItems(withdraw, r.id);
        const excess = Math.max(0, countItems(pack, r.id) + planned - ((need.get(r.id) ?? 0) + (food.get(r.id) ?? 0)));
        const want = Math.max(0, r.count - excess);
        return { id: r.id, planned, want };
    });
    if (!adds.every((t) => t.want === 0 || countItems(bank, t.id) >= t.planned + t.want)) return [];
    const applied: Item[] = [];
    for (const { id, want } of adds) {
        if (want <= 0) continue;
        const w = withdraw.find((x) => x.id === id);
        if (w) w.count += want;
        else withdraw.push({ id, count: want });
        applied.push({ id, count: want });
    }
    return applied;
}

// Adds bank-backed travel teleport runes (falling back to topping up an existing elemental rune shop buy when the
// bank has 0 unreserved units of that elemental rune, e.g. Horror from the Deep's Air runes at Betty/Aubury).
// All-or-nothing so capacity or coin shortfalls never leave half-staged teleport casts.
export function applyShopBackedTeleAdds<B extends { id: number; count: number; atLeast?: number }>(
    tele: readonly Item[],
    withdraw: Item[],
    buys: B[],
    pack: readonly Item[],
    bank: readonly Item[],
    need: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
    coinBank: readonly Item[],
    unitBudget: (id: number) => number,
): { bankAdds: Item[]; shopAdds: Item[]; extraCoins: number } {
    const plan = tele.map((r) => {
        const planned = countItems(withdraw, r.id);
        const excess = Math.max(0, countItems(pack, r.id) + planned - ((need.get(r.id) ?? 0) + (food.get(r.id) ?? 0)));
        const want = Math.max(0, r.count - excess);
        const bankRoom = Math.max(0, countItems(bank, r.id) - planned);
        const bankAdd = Math.min(want, bankRoom);
        const shopAdd = want - bankAdd;
        return { id: r.id, bankAdd, shopAdd };
    });
    let extraCoins = 0;
    for (const p of plan) {
        if (p.shopAdd <= 0) continue;
        if (!SHOP_TELE_ELEMENTAL_IDS.has(p.id) || !buys.some((b) => b.id === p.id && b.count > 0)) {
            return { bankAdds: [], shopAdds: [], extraCoins: 0 };
        }
        extraCoins += p.shopAdd * unitBudget(p.id);
    }
    if (extraCoins > 0) {
        const plannedCoins = countItems(withdraw, COINS);
        if (countItems(coinBank, COINS) < plannedCoins + extraCoins) {
            return { bankAdds: [], shopAdds: [], extraCoins: 0 };
        }
    }
    const bankAdds: Item[] = [];
    const shopAdds: Item[] = [];
    for (const p of plan) {
        if (p.bankAdd > 0) {
            const w = withdraw.find((x) => x.id === p.id);
            if (w) w.count += p.bankAdd;
            else withdraw.push({ id: p.id, count: p.bankAdd });
            bankAdds.push({ id: p.id, count: p.bankAdd });
        }
        if (p.shopAdd > 0) {
            const b = buys.find((x) => x.id === p.id && x.count > 0)!;
            b.count += p.shopAdd;
            if (b.atLeast !== undefined) b.atLeast += p.shopAdd;
            shopAdds.push({ id: p.id, count: p.shopAdd });
        }
    }
    if (extraCoins > 0) {
        const cw = withdraw.find((x) => x.id === COINS);
        if (cw) cw.count += extraCoins;
        else withdraw.push({ id: COINS, count: extraCoins });
    }
    return { bankAdds, shopAdds, extraCoins };
}

export function trimShopTeleAdds<B extends { id: number; count: number; atLeast?: number }>(
    buys: B[],
    withdraw: Item[],
    shopAdds: readonly Item[],
    extraCoins: number,
): void {
    for (const { id, count } of shopAdds) {
        const b = buys.find((x) => x.id === id);
        if (!b) continue;
        b.count = Math.max(0, b.count - count);
        if (b.atLeast !== undefined) b.atLeast = Math.max(0, b.atLeast - count);
    }
    if (extraCoins > 0) trimTeleRuneAdds(withdraw, [{ id: COINS, count: extraCoins }]);
}

// Reverts optional travel teleport-rune additions from `withdraw` when inventory capacity is short, preserving required quest runes.
export function trimTeleRuneAdds(withdraw: Item[], added: readonly Item[]): Item[] {
    const trimmed: Item[] = [];
    for (const { id, count } of added) {
        let rem = count;
        for (let i = withdraw.length - 1; i >= 0 && rem > 0; i--) {
            if (withdraw[i]!.id !== id) continue;
            const take = Math.min(rem, withdraw[i]!.count);
            withdraw[i]!.count -= take;
            rem -= take;
            if (withdraw[i]!.count <= 0) withdraw.splice(i, 1);
        }
        if (count - rem > 0) trimmed.push({ id, count: count - rem });
    }
    return trimmed;
}

// True when the rune plan adds a withdrawal to `withdraw`: the bank-view pass then walks to the bank for the runes.
// Bench: extra:sweep-elena-draynor-tele-seen.
export async function teleRuneWork(
    teleRunes: () => Promise<readonly Item[]>,
    withdraw: readonly Item[],
    pack: readonly Item[],
    bank: readonly Item[],
    need: ReadonlyMap<number, number>,
    food: ReadonlyMap<number, number>,
): Promise<boolean> {
    const rows = withdraw.map((w) => ({ ...w }));
    applyTeleRuneAdds(await teleRunes(), rows, pack, bank, need, food);
    return rows.some((r, i) => r.count > (withdraw[i]?.count ?? 0));
}

const TELE_LAW_TRIM: Readonly<Record<string, { minLaws: number; deleteOnZero: readonly number[]; airPerLaw?: number; waterPerLaw?: number }>> = {
    biohazard: { minLaws: 2, deleteOnZero: [563, 555] },
    zanaris: { minLaws: 1, deleteOnZero: [563, 556, 557] },
    scorpion: { minLaws: 0, deleteOnZero: [563, 554, 555, 556] },
    eadgar: { minLaws: 3, deleteOnZero: [563, 555, 556], airPerLaw: 3, waterPerLaw: 1 },
    trolllove: { minLaws: 6, deleteOnZero: [563, 554] },
    crest: { minLaws: 6, deleteOnZero: [563] },
    fishingcompo: { minLaws: 0, deleteOnZero: [563] },
    vampire: { minLaws: 0, deleteOnZero: [563] },
    dig: { minLaws: 0, deleteOnZero: [563] },
};

/** World ticks for one Law rune on the Magic Guild shelf (magic_guild.inv stock16=lawrune,1000,300). */
const GUILD_LAW_RESTOCK_TICKS = 300;

/** Returns true when Magic Guild Store can supply Law runes (563) without starving live depleted shelves. */
export function lawShopCanSupply(
    magicLevel: number,
    empty: ReadonlySet<number>,
    server: string | undefined,
    lawStockChance: number,
    taken = false,
): boolean {
    if (magicLevel < 66 || empty.has(563)) return false;
    if (taken) return false;
    if (!server || isLocalServer(server)) return true;
    return lawStockChance > 0;
}

/** Laws of a teleport to the start of a quest whose other way is a boat trip: Clock Tower takes 124 ticks from Al Kharid
 *  with the Ardougne Teleport and 547 with the two boats. */
export const QUEST_START_LAWS: Readonly<Record<string, { magic: number; laws: number }>> = { cog: { magic: 51, laws: 2 }, mm: { magic: 25, laws: MM_VARROCK_CASTS } };

/** True when the pack lacks the laws of QUEST_START_LAWS. A pack with the whole kit and the food makes no bank pass, and
 *  only a bank pass plans the teleport runes. */
export function startLawsShort(quest: string, magicLevel: number, pack: readonly Item[]): boolean {
    const start = QUEST_START_LAWS[quest];
    return !!start && magicLevel >= start.magic && countItems(pack, 563) < start.laws;
}

/** Count Law runes (563) required by upcoming QUEST_EXIT_RUNES and QUEST_START_LAWS entries so earlier optional teleports never exhaust them. */
export function reservedUpcomingExitLaws(upcomingQuests: readonly string[], magicLevel: number): number {
    let laws = 0;
    for (const q of upcomingQuests) {
        const start = QUEST_START_LAWS[q];
        if (start && magicLevel >= start.magic) laws += start.laws;
        const exit = QUEST_EXIT_RUNES[q];
        if (!exit || magicLevel < exit.magic) continue;
        for (const item of exit.items) if (item.id === 563) laws += item.count;
    }
    return laws;
}

/** The laws a sweep may not stage for teleports: the exit laws of the chain's next quests and the laws a later row
 *  holds (WALK_RESERVE_COUNTS lawrune, set by plan-row-live.ts from plan-stages.ts RUNE_HOLDS). */
export function sweepReserveLaws(
    upcomingQuests: readonly string[],
    magicLevel: number,
    env: Readonly<Record<string, string | undefined>> = process.env,
): number {
    return reservedUpcomingExitLaws(upcomingQuests, magicLevel) + (envReserveCounts(env)?.lawrune ?? 0);
}

/** Prince Ali Rescue's four Lumbridge Teleports are optional goods (`food`) and save about 40 ticks each. The two laws of
 *  Clock Tower's Ardougne Teleport save about 380 and one on the way to the quest saves about 77: these come first. */
export function princeLawNeeds(food: Map<number, number>, spendableLaws: number): void {
    const free = spendableLaws - 1;
    if ((food.get(563) ?? 0) <= free) return;
    if (free > 0) food.set(563, free);
    else food.delete(563);
}

export function fenkRuneHolds(magicLevel: number, env: Readonly<Record<string, string | undefined>> = process.env) {
    const upcoming = (env.QUEST_CHAIN_NEXT ?? '').split(',').map(q => q.trim()).filter(Boolean);
    const held = envReserveCounts(env);
    const holds = new Map([[563, sweepReserveLaws(upcoming, magicLevel, env)], [556, held?.airrune ?? 0],
        [557, held?.earthrune ?? 0], [554, held?.firerune ?? 0]]);
    for (const next of upcoming) {
        const exit = QUEST_EXIT_RUNES[next];
        if (!exit || magicLevel < exit.magic) continue;
        for (const { id, count } of exit.items) {
            if (id !== 563 && holds.has(id)) holds.set(id, holds.get(id)! + count);
        }
    }
    return holds;
}

// Only a settled open bank can prove a later row's reserve stays there. A saved bank view cannot.
const fenkBank = new WeakMap<Session, readonly Item[]>();
export function fenkPackHolds(session: Session, holds: ReadonlyMap<number, number>) {
    const bank = fenkBank.get(session) ?? [];
    return new Map([...holds].map(([id, n]) => [id, Math.max(0, n - countItems(bank, id))]));
}

// Trims non-buyable teleport runes when Magic < 66 or live Law-rune shelves are empty while keeping usable owned laws.
export function trimUnder66TeleRunes(
    quest: string,
    magicLevel: number,
    ownedLaws: number,
    base: Map<number, number>,
    lawShopBuyable = magicLevel >= 66,
): void {
    const spec = !lawShopBuyable ? TELE_LAW_TRIM[quest] : undefined;
    if (!spec) return;
    if (quest === 'biohazard' || quest === 'zanaris') {
        if (ownedLaws < spec.minLaws) for (const id of spec.deleteOnZero) base.delete(id);
        return;
    }
    if (quest === 'trolllove') {
        if (ownedLaws < spec.minLaws) {
            const casts = Math.floor(ownedLaws / 2);
            if (casts > 0) {
                base.set(563, casts * 2);
                base.set(554, Math.min(base.get(554) ?? 6, casts * 2));
            } else {
                for (const id of spec.deleteOnZero) base.delete(id);
            }
        }
        return;
    }
    const targetLaws = spec.minLaws > 0 ? spec.minLaws : (base.get(563) ?? 0);
    if (ownedLaws >= targetLaws) return;
    if (ownedLaws > 0) {
        base.set(563, ownedLaws);
        if (spec.airPerLaw !== undefined && base.has(556)) base.set(556, Math.min(base.get(556)!, ownedLaws * spec.airPerLaw));
        if (spec.waterPerLaw !== undefined && base.has(555)) base.set(555, Math.min(base.get(555)!, ownedLaws * spec.waterPerLaw));
    } else {
        for (const id of spec.deleteOnZero) base.delete(id);
    }
}

// Haunted Mine's boss fight (quest-hauntedmine.ts spellFor): the casts staged for each fire spell's rune and its air
// runes a cast. The preset's 40 blood runes (Fire Wave, max hit 20) passed the proof runs (presets-medium.ts
// hauntedmine). Live Fire Blast (max hit 16) spent 29 death runes on a fight with a second round and banked 31 of 60
// (plan-32 `"Death rune","amount":31`), so death runes take 40 x 20 / 16 = 50. Chaos and mind keep their floors.
export const HAUNTED_CASTS: Readonly<Record<number, { casts: number; air: number; price: number }>> = {
    565: { casts: 40, air: 5, price: 500 },
    560: { casts: 50, air: 4, price: 225 },
    562: { casts: 75, air: 3, price: 0 },
    558: { casts: 100, air: 2, price: 0 },
};
/**
 * The share of a full HAUNTED_CASTS kit that two owned rune stacks must give before the kit goes without a shop trip. A
 * full kit deals about 265 hitpoints at the live 5.3 a Fire Blast cast (18 and 19 casts a kill). The boss has 100, so 0.7
 * is about 185 hitpoints, 1.8 times the boss.
 */
const HAUNTED_OWNED_SHARE = 0.7;
/** The Haunted Mine cast runes, dearest spell first, with the Magic level of each. */
const HAUNTED_CAST_LEVELS: readonly (readonly [rune: number, magic: number])[] = [[565, 75], [560, 59], [562, 35], [558, 13]];
/**
 * The best two owned cast runes for the Haunted Mine fight, or undefined when they give too few casts. The fight casts the
 * dearest spell that it holds runes for and steps down when a stack ends (quest-hauntedmine.ts spellFor). Two stacks at
 * most: the pack needs its last slots for the key and the fungus.
 */
export function hauntedMineOwnedCasts(magic: number, owned: (id: number) => number): { runes: Item[]; air: number } | undefined {
    let best: { runes: Item[]; air: number; share: number } | undefined;
    const ids = HAUNTED_CAST_LEVELS.filter(([, level]) => magic >= level).map(([id]) => id);
    for (const first of ids) for (const second of ids.slice(ids.indexOf(first))) {
        let air = owned(556), share = 0;
        const runes: Item[] = [];
        for (const id of new Set([first, second])) {
            const spec = HAUNTED_CASTS[id]!;
            const count = Math.min(spec.casts, owned(id), Math.floor(air / spec.air));
            if (count <= 0) continue;
            runes.push({ id, count });
            air -= count * spec.air;
            share += count / spec.casts;
        }
        if (!best || share > best.share) best = { runes, air: owned(556) - air, share };
    }
    return best && best.share >= HAUNTED_OWNED_SHARE ? { runes: best.runes, air: best.air } : undefined;
}

/**
 * The owned cast runes with the air runes of all their casts, when air is the only rune that is short. The shop trip then
 * buys that air and no cast rune, which costs fewer coins than a full kit of one spell.
 */
export function hauntedMineAirShort(magic: number, owned: (id: number) => number): { runes: Item[]; air: number } | undefined {
    return hauntedMineOwnedCasts(magic, (id) => (id === 556 ? Number.MAX_SAFE_INTEGER : owned(id)));
}

/**
 * The rune, its count and the air runes for the Haunted Mine fight; `presetBlood` is the preset's blood count.
 * `noShelf` marks a rune that no seller can supply now: coins buy it only when a shelf can. Live shop-seen: the Magic
 * Guild, the only blood seller, listed blood on 3 of 37 opens, and the death shelves of the guild, Betty and Aubury on
 * 3 of 37, 4 of 17 and 1 of 18; the guild listed chaos on 37 of 37. A Magic 99 account with the coins picked blood and
 * waited logged out at an empty shelf.
 */
export function hauntedMineCastRunes(
    presetBlood: number,
    magic: number,
    owned: (id: number) => number,
    coins: number,
    noShelf: (id: number) => boolean = () => false,
): { rune: number; count: number; air: number } {
    const can = (id: number) => owned(id) >= HAUNTED_CASTS[id]!.casts || (!noShelf(id) && coins >= HAUNTED_CASTS[id]!.casts * HAUNTED_CASTS[id]!.price);
    const rune = magic >= 75 && can(565) ? 565 : magic >= 59 && can(560) ? 560 : magic >= 35 ? 562 : 558;
    const spec = HAUNTED_CASTS[rune]!;
    // A reset at zero HP takes another round. Fill the same two rune
    // stacks from spare stock without adding a shop trip.
    const spare = Math.min(2 * spec.casts, owned(rune), Math.floor(owned(556) / spec.air));
    const count = Math.max(spec.casts, rune === 565 ? presetBlood : 0, spare);
    return { rune, count, air: count * spec.air };
}

/**
 * Minimum banked Law runes preserved by Haunted Mine's exit teleport so Legends' Quest (7 laws) and margin stay intact
 * without being blocked by PLAN_ROW_RESERVE's late-game optional-walk float (28 laws).
 */
export const HAUNTED_EXIT_KEEP_LAWS = 8;
/** The meals that the exit teleport's Law rune may displace, and the meals that must stay. A Treus fight takes up to 6. */
const HAUNTED_EXIT_MAX_MEAL_CUT = 5;
export const HAUNTED_EXIT_MIN_MEALS = 14;

/**
 * The laws that a teleport out of Morytania may spend. It keeps the exit laws of the next quests and the laws of Legends'
 * Quest, not the hold of the route for optional teleports: the walk out takes 350 to 400 ticks.
 */
export function exitSpendableLaws(o: { owned: number; exitLaws: number; legendsDone: boolean }): number {
    return Math.max(0, o.owned - Math.max(o.exitLaws, o.legendsDone ? 0 : HAUNTED_EXIT_KEEP_LAWS));
}

/**
 * Stages 1 Law rune (563) on Haunted Mine so morytania-exit can cast Varrock Teleport straight out of the mine
 * instead of walking the Paterdomus exit route (~-375t). Uses the worn Staff of fire (1387) and leftover combat
 * Air runes (556); skips if Magic < 25, spendableLaws < 1, no fire staff/rune, or pack room after optional
 * zero-spend coin deposit would drop below MIN_PICKUP_SLOTS (2) needed for Zealot's key + Glowing fungus.
 */
export function hauntedMineExitTelePlan(opts: {
    magicLevel: number;
    spendableLaws: number;
    pack: readonly Item[];
    bank: readonly Item[];
    worn: readonly Item[];
    withdraw: readonly Item[];
    need: ReadonlyMap<number, number>;
    shopCoins: number;
}): { addLaw: boolean; depositCoins: boolean; cutMeal?: number; cutCount?: number; depositCount?: number } {
    const { magicLevel, spendableLaws, pack, bank, worn, withdraw, need, shopCoins } = opts;
    if (magicLevel < 25 || spendableLaws < 1) return { addLaw: false, depositCoins: false };
    if (countItems(pack, 563) + countItems(withdraw, 563) > 0) return { addLaw: false, depositCoins: false };
    if (countItems(bank, 563) < 1) return { addLaw: false, depositCoins: false };
    const hasFire = worn.some((i) => i.id === 1387)
        || countItems(pack, 1387) + countItems(withdraw, 1387) > 0
        || countItems(pack, 554) + countItems(withdraw, 554) > 0;
    const hasAir = countItems(pack, 556) + countItems(withdraw, 556) >= 3;
    if (!hasFire || !hasAir) return { addLaw: false, depositCoins: false };
    const depositCoins = shopCoins === 0 && !need.has(COINS) && pack.some((i) => i.id === COINS);
    const usedPack = pack.length - (depositCoins ? 1 : 0);
    const addedSlots = slotsFor(withdraw, pack) + 1;
    const over = usedPack + addedSlots + MIN_PICKUP_SLOTS - 28;
    if (over <= 0) return { addLaw: true, depositCoins };
    // The meal plan fills the free slots, so the rune takes the slot of the smallest meal. The walk out costs about 400 ticks.
    const meals = mealCount([...pack, ...withdraw]);
    const smallFirst = [...mealIdsBySlot()].reverse();
    // A second try starts with its meals in the pack. Then the pass banks the ones that the withdrawal cannot leave out.
    const cut = smallFirst.find((id) => countItems(withdraw, id) >= over)
        ?? smallFirst.find((id) => countItems(withdraw, id) + countItems(pack, id) >= over);
    if (over > HAUNTED_EXIT_MAX_MEAL_CUT || cut === undefined || meals - over < HAUNTED_EXIT_MIN_MEALS) return { addLaw: false, depositCoins: false };
    const cutCount = Math.min(over, countItems(withdraw, cut));
    return { addLaw: true, depositCoins, cutMeal: cut, cutCount, ...(cutCount < over ? { depositCount: over - cutCount } : {}) };
}

// QUEST_SWEEP_AFTER_CRASH=1: the last session of the account has no confirmed logout, so a started quest can be one that a
// crash cut. plan-row-live.ts sets it for the first row after such an end. The journal alone does not tell: the prep step of
// Regicide takes the letter that starts the quest, so its sweep finds it started in each clean run too.
export const afterCrash = (env: Record<string, string | undefined> = process.env) => env.QUEST_SWEEP_AFTER_CRASH === '1';

/**
 * The withdrawal of a quest that a crash cut (`resumed`), with fewer meals when they fill the pack. The quest items of the
 * stage stay in the pack, so no deposit can free the MIN_PICKUP_SLOTS of a first pass (slotNeed): Eadgar's Ruse at stage 10
 * put three Salmon into its last three slots, and the thistle, its next pickup, had no place. One meal always goes along. A
 * quest with a fight keeps all its meals, and so does each quest after a clean end (afterCrash). `free` counts the slots that
 * this withdrawal leaves.
 */
export function leavePickupSlots(
    withdraw: Item[],
    opts: { resumed: boolean; fight: number; free: number; need: ReadonlyMap<number, number> },
): Item[] {
    const meals = mealIds().filter((id) => !opts.need.has(id)).reverse();
    let cut = Math.min(MIN_PICKUP_SLOTS - opts.free, meals.reduce((n, id) => n + countItems(withdraw, id), 0) - 1);
    if (!opts.resumed || opts.fight > 0 || cut <= 0) return withdraw;
    const rows = withdraw.map((w) => ({ ...w }));
    for (const id of meals) {
        for (const w of rows.filter((r) => r.id === id)) {
            const n = Math.min(cut, w.count);
            w.count -= n;
            cut -= n;
        }
    }
    return rows.filter((w) => w.count > 0);
}

/**
 * Where the walk through the door to a start tile ends: on the tile, or beside a table that fills it, on a side with no wall
 * between. A walk onto a filled tile never arrives, and any other tile near it can be on the wrong side of the wall.
 */
export function startStand(client: unknown, start: Tile): Tile {
    if (clientBlocked(client, start) !== true) return start;
    const sides = [[0, -1], [0, 1], [-1, 0], [1, 0]].map(([dx, dz]) => ({ ...start, x: start.x + dx!, z: start.z + dz! }));
    return sides.find((side) => clientBlocked(client, side) === false
        && clientReach(client, () => side)?.(start, { adjacentOk: true, maxSteps: 0 }) === true) ?? start;
}

/**
 * The Varrock Teleport runes that Shades of Mort'ton takes along when its row leaves Morytania after it (MORYTANIA_EXIT=1,
 * plan-stages.ts planRowSpec): morytania-prep.ts exit casts it. The walk out took 350 ticks, the teleport 36. A worn staff
 * of fire pays the fire rune. Empty when a rune is short. `leavesFirst`: a stop outside Morytania comes before the quest, and
 * its way can cast the runes in the pack, so the exit gets its own.
 */
export function morytaniaExitRunes(opts: {
    magicLevel: number; spendableLaws: number; pack: readonly Item[]; bank: readonly Item[]; worn: readonly Item[]; withdraw: readonly Item[];
    leavesFirst?: boolean;
}): Item[] {
    const { magicLevel, spendableLaws, bank, worn, withdraw } = opts, pack = opts.leavesFirst ? [] : opts.pack;
    if (magicLevel < 25 || spendableLaws < 1) return [];
    const runes = [{ id: 563, count: 1 }, { id: 556, count: 3 }, ...(worn.some((i) => i.id === 1387) ? [] : [{ id: 554, count: 1 }])];
    const out: Item[] = [];
    for (const { id, count } of runes) {
        const planned = countItems(withdraw, id);
        const short = count - countItems(pack, id) - planned;
        if (short <= 0) continue;
        if (countItems(bank, id) < planned + short) return [];
        out.push({ id, count: short });
    }
    return out;
}

/** The reachable coin spawns give one coin each, and a round of them costs a boat trip. */
const COIN_SPAWN_MAX = 10;
/**
 * The failure of a quest whose coins would come from ground spawns, null when few are missing. It names all the coins that
 * the quest needs, so the plan row farms them and plays the step again (plan-row-live.ts coinRepairStep).
 */
export function coinSpawnShort(gathers: readonly { id: number; count: number; how: string }[], held: number, shopCoins: number): string | null {
    const short = gathers.find((g) => g.id === COINS && g.how === 'spawn')?.count ?? 0;
    return short > COIN_SPAWN_MAX ? `missing ${COINS}:${held + short + shopCoins} for the quest (pack and bank ${held})` : null;
}

// The coins a chaos rune buy of `count` needs: three times the value (15) and 100 more, the budget shopPlan takes for
// stock that has run down. The Magic Guild sold 40 chaos for 758 coins live (plan-45 `"coinsBefore":5368,"coins":4610`).
export const horrorChaosCoins = (count: number): number => 3 * 15 * count + 100;

/**
 * The elemental runes that are enough for the 50 chaos casts that resolveHorrorCastRunes stages: 3 air a cast and one for
 * the strange wall. The mother takes water and earth on 1 of her 6 forms each (live: 14 and 17 casts on her in all).
 * An account that owns this much takes what it owns, so a teleport rune spent on the way starts no shop trip.
 */
export const HORROR_CHAOS_FLOOR: Readonly<Record<number, number>> = { 556: 151, 555: 50, 557: 60 };
/** The runes of each element that the floor leaves in the bank for the teleports to the lighthouse. */
export const HORROR_TELEPORT_SPARE: Readonly<Record<number, number>> = { 556: 15, 555: 3, 557: 3 };

/** The staged count of one elemental rune: `want`, or less when the account owns the floor but not `want` and the spare. */
export function horrorElementalNeed(id: number, want: number, owned: number, chaos: boolean): number {
    const floor = chaos ? HORROR_CHAOS_FLOOR[id] : undefined;
    if (floor === undefined || owned < floor) return want;
    return Math.min(want, Math.max(floor, owned - HORROR_TELEPORT_SPARE[id]!));
}

/**
 * Resolves Horror from the Deep's cast rune (Blood 565 / Death 560 / Chaos 562 / Mind 558) once the bank is open,
 * avoiding depleted live Death/Blood rune shelves and preserving Death runes needed by Family Crest (24) and
 * Watch Tower (1) when incomplete.
 */
export function resolveHorrorCastRunes(
    base: Map<number, number>,
    owned: readonly Item[],
    magicLevel: number,
    opts: {
        liveServer: boolean;
        emptyShops?: ReadonlySet<number>;
        reserveDeaths?: number;
        chaosBuyable?: boolean;
        coins?: number;
    },
): Map<number, number> {
    const castKey = [565, 560, 562, 558].find((id) => base.has(id));
    if (castKey === undefined) return base;
    const baseCount = base.get(castKey)!;
    const empty = opts.emptyShops ?? new Set<number>();
    const reserveDeaths = Math.max(0, opts.reserveDeaths ?? 0);
    const have = (id: number) => countItems(owned, id);

    const canKeepCurrent =
        (!opts.liveServer && castKey !== 565 && !empty.has(castKey) && (castKey !== 560 || reserveDeaths === 0 || have(560) >= baseCount + reserveDeaths))
        || (castKey === 565 && magicLevel >= 75 && have(565) >= baseCount)
        || (castKey === 560 && magicLevel >= 59 && have(560) >= baseCount + reserveDeaths);
    if (canKeepCurrent) return base;

    const out = new Map(base);
    out.delete(castKey);
    const chaosNeed = Math.max(50, baseCount);
    const mindNeed = Math.max(80, baseCount);
    const canAffordChaos = opts.coins === undefined || opts.coins >= horrorChaosCoins(chaosNeed);

    if (magicLevel >= 75 && have(565) >= baseCount) {
        out.set(565, baseCount);
    } else if (magicLevel >= 59 && have(560) >= baseCount + reserveDeaths) {
        out.set(560, baseCount);
    } else if (magicLevel >= 35 && (have(562) >= chaosNeed || (!empty.has(562) && canAffordChaos && (opts.chaosBuyable ?? (!opts.liveServer || magicLevel >= 66))))) {
        out.set(562, chaosNeed);
    } else {
        out.set(558, mindNeed);
    }
    if (out.has(562) || out.has(558)) {
        for (const [id, minCount] of [[554, 120], [555, 100], [557, 100], [556, 200]] as const) {
            out.set(id, horrorElementalNeed(id, Math.max(out.get(id) ?? 0, minCount), have(id), out.has(562)));
        }
    }
    return out;
}

/**
 * Whether no seller of cast rune `id` can supply `want` now, so the fight takes the next spell down: no seller, every
 * seller marked drained in the shop memory (drainedSellersWait), or every seller camped in the world's open record
 * (shelfCamped) or short at the account's last open within the restock time (shelfShortSinceSeen). The last check
 * holds after the drained mark ends, also in a new process with no shop memory file.
 */
export function castShelfEmpty(account: string | undefined, id: number, want: number, at: Tile, now = shelfClock(), base?: string): boolean {
    const it = catalogItem(id);
    const sellers = it ? sellersByDistance(it.debugname, at) : [];
    if (!sellers.length || drainedSellersWait(sellers, id, now) > 0) return true;
    if (!account) return false;
    return sellers.every((c) => shelfCamped(account, c.title, id, now, base) || shelfShortSinceSeen(account, c.title, id, want, c.restockTicks, now, base));
}

const CAST_RUNE_ORDER = [565, 560, 562, 558] as const;
const CAST_RUNE_LEVEL: Readonly<Record<number, number>> = { 565: 75, 560: 59, 562: 35, 558: 13 };
const CAST_RUNE_NAME: Readonly<Record<number, string>> = { 565: 'Blood rune', 560: 'Death rune', 562: 'Chaos rune', 558: 'Mind rune' };
// The elemental runes that resolveHorrorCastRunes stages with chaos or mind runes.
const HORROR_ELEMENTALS = [[554, 120], [555, 100], [557, 100], [556, 200]] as const;

/**
 * The spells down from a quest fight's cast rune `from` that the Magic level casts, for a buy at a shelf without the
 * rune (buyFromShops castSwapAt). Haunted Mine takes the HAUNTED_CASTS count and air runes of each spell. Horror from the
 * Deep takes the counts and elemental runes of resolveHorrorCastRunes. `need` gives the pack totals that the swap
 * keeps. Other quests and other runes have no swap.
 */
export function castSwaps(quest: string, from: number, count: number, magic: number, need: ReadonlyMap<number, number>): CastSwap[] {
    const at = CAST_RUNE_ORDER.indexOf(from as (typeof CAST_RUNE_ORDER)[number]);
    if (at < 0 || (quest !== 'hauntedmine' && quest !== 'horror')) return [];
    const keep = (id: number, n: number): Item => ({ id, count: Math.max(need.get(id) ?? 0, n) });
    return CAST_RUNE_ORDER.slice(at + 1)
        .filter((id) => magic >= CAST_RUNE_LEVEL[id]! && (quest === 'hauntedmine' || id === 562 || id === 558))
        .map((id) => {
            if (quest === 'hauntedmine') {
                const spec = HAUNTED_CASTS[id]!;
                return { id, count: spec.casts, name: CAST_RUNE_NAME[id]!, with: [keep(556, spec.casts * spec.air)] };
            }
            return { id, count: Math.max(id === 562 ? 50 : 80, count), name: CAST_RUNE_NAME[id]!, with: HORROR_ELEMENTALS.map(([e, n]) => keep(e, n)) };
        });
}

/** The need after a cast swap: the swap's rune in place of `from`, and its other runes at their swap totals. */
export function swapNeed(need: Map<number, number>, from: number, to: CastSwap): void {
    need.delete(from);
    need.set(to.id, Math.max(need.get(to.id) ?? 0, to.count));
    for (const i of to.with) need.set(i.id, Math.max(need.get(i.id) ?? 0, i.count));
}

export function apiOptions(quest: string, value: unknown): SweepApiOptions {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('quest sweep API requires explicit bounded options');
    const o = value as SweepApiOptions;
    if (
        Object.keys(o).some((k) => !['cap', 'prepareTicks', 'xpRate', 'maximumCasts'].includes(k)) ||
        ![o.cap, o.prepareTicks, o.xpRate].every(Number.isSafeInteger) ||
        o.cap < 1000 ||
        o.cap > (quest === 'tbwt' ? 15000 : 12000) ||
        o.prepareTicks < 200 ||
        o.prepareTicks > 4000 ||
        o.xpRate < 1 ||
        o.xpRate > 1000 ||
        (quest === 'tbwt' && (!Number.isSafeInteger(o.maximumCasts) || o.maximumCasts! < 1 || o.maximumCasts! > 40)) ||
        (quest === 'itwatchtower' && o.maximumCasts !== undefined)
    ) {
        throw Error('quest sweep API invalid finite options');
    }
    return { ...o };
}

async function apiSweep(
    account: string,
    quest: 'tbwt' | 'itwatchtower',
    fresh: string | undefined,
    value: unknown,
    injected: Partial<ApiSweepDeps>,
    existingSession?: Session,
) {
    const o = apiOptions(quest, value);
    const { goTo } = await import('../../../core/src/walk');
    const loadoutDeps = injected.loadout ? undefined : await resolveOwnedLoadoutDeps();
    const validateOwnedKit =
        loadoutDeps?.validateOwnedKit ??
        ((v: unknown) => {
            const k = v as OwnedKitLike;
            if (!k?.bank || !Array.isArray(k.pack) || !Array.isArray(k.wear)) throw Error('invalid owned kit');
            return k;
        });
    const d: ApiSweepDeps = {
        open: openBot,
        world: getWorld,
        go: goTo,
        loadout: injected.loadout ?? loadoutDeps!.runOwnedLoadout,
        load: (path) => import(path),
        finish,
        exists: existsSync,
        stop: () => false,
        transit: injected.transit ?? resolveShiloTransitSync,
        ...injected,
    };
    let signalled = false;
    const requested = () => signalled || d.stop() || isStopFilePresent(account, ['.practice/stop-quest-sweep'], d.exists);
    if (requested()) throw Error('quest sweep API stopped before login');
    const path = scriptRelPath('scripts', 'generated', `quest-${quest}-owned.ts`);
    const url = pathToFileURL(path).href;
    const m = await d.load(fresh ? `${url}?${fresh}` : url);
    const run = m[quest === 'tbwt' ? 'runTaiBwoWannaiTrio' : 'runWatchtower'];
    if (typeof run !== 'function') throw Error('quest sweep explicit API export missing');
    const pack =
        quest === 'tbwt'
            ? Object.entries({ 3150: 21, 3032: 1, 3171: 1, 3128: 1, 3164: 1, 401: 1, 379: 1, 558: Math.max(20, o.maximumCasts!) }).map(([id, count]) => ({
                  id: Number(id),
                  count,
              }))
            : Object.entries(m.WATCH_SUPPLIES as Record<number, number>).map(([id, count]) => ({ id: Number(id), count }));
    const wear = (quest === 'tbwt' ? [[1381, 3], [1540, 5], [577, 4], [1011, 7], [579, 0]] : [[1289, 3], [1540, 5], [1127, 4], [1079, 7], [1163, 0]]).map(
        ([id, slot]) => ({ id: id!, slot: slot!, count: 1 }),
    );
    const start: Tile = quest === 'tbwt' ? { x: 2781, z: 3086, level: 0 } : { x: 2548, z: 3118, level: 0 };
    validateOwnedKit({ bank: BANKS[0]!, pack, wear, cap: 600, maximumMoves: 160 });
    if (requested()) throw Error('quest sweep API stopped before login');
    const raw = existingSession ?? (await d.open(account, {
        onStop: async () => {
            signalled = true;
        },
    }));
    const client = raw.client as any;
    const owner = client?.executeBotAction;
    const self = client?.selfSlot;
    const initial = raw.sdk.getState()?.player;
    const life = initial?.lifeId;
    const respawns = initial?.respawnCount ?? 0;
    const began = raw.tick();
    let ended = false;
    let preparing = true;
    let ok = false;
    let detail = 'quest sweep API incomplete';
    let transit: ShiloTransitLike | undefined;
    let departed = false;
    let recoveryDeferred = false;
    const cleanupReserve = quest === 'tbwt' ? Math.min(600, Math.floor(o.prepareTicks / 2)) : 0;
    void raw.ended.then(() => {
        ended = true;
    });
    const own = () => {
        const p = raw.sdk.getState()?.player;
        return (
            !ended &&
            !!initial &&
            typeof owner === 'function' &&
            raw.client === client &&
            client.executeBotAction === owner &&
            client.selfSlot === self &&
            !!p &&
            !p.isDead &&
            p.lifeId === life &&
            (p.respawnCount ?? 0) === respawns
        );
    };
    const stop = () => !own() || requested() || (preparing && raw.tick() - began >= o.prepareTicks - cleanupReserve);
    const guard = () => {
        if (!own() || raw.sdk.getStateAge() > 5000) throw Error('quest sweep original client/life/input owner unavailable');
    };
    const sdk = new Proxy(raw.sdk, {
        get(target, key, receiver) {
            const v = Reflect.get(target, key, receiver);
            return typeof v === 'function'
                ? function (...args: unknown[]) {
                      if (String(key).startsWith('send')) guard();
                      return v.apply(receiver, args);
                  }
                : v;
        },
    });
    const s = Object.create(raw) as Session;
    Object.defineProperties(s, {
        sdk: { value: sdk },
        bot: { value: new BotActions(sdk) },
        direct: {
            value: (action: Parameters<Session['direct']>[0]) => {
                guard();
                return raw.direct(action);
            },
        },
    });
    const controller = new AbortController();
    const off = raw.onTick(() => {
        if (stop()) controller.abort('quest sweep preparation stop/owner/budget');
    });
    const position = () => {
        const p = s.sdk.getState()?.player;
        return p && { x: p.worldX, z: p.worldZ, level: p.level };
    };
    const near = (to: Tile, tol = 3) => {
        const p = position();
        return !!p && p.level === to.level && Math.max(Math.abs(p.x - to.x), Math.abs(p.z - to.z)) <= tol;
    };
    const move = async (world: World, to: Tile) => {
        guard();
        if (stop()) throw Error('quest sweep preparation stopped');
        const r = await d.go(s, world, to, accountOf(s), { signal: controller.signal, legTimeoutTicks: 120, maxRetriesPerLeg: 1 });
        guard();
        if (stop() || !r.ok || !near(to)) throw Error('quest sweep preparation route unconfirmed ' + (r.ok ? 'arrival/stop' : r.detail));
    };
    try {
        guard();
        if (stop()) throw Error('quest sweep preparation stopped');
        const flags = questFlags(client);
        const journal = flags?.find((f) => f.name === (quest === 'tbwt' ? 'Tai Bwo Wannai Trio' : 'Watch Tower'));
        if (journal?.state !== 'not started' || (quest === 'tbwt' && !flags?.some((f) => f.name === 'Jungle Potion' && f.state === 'complete')) || client.membersAccount !== 1) {
            throw Error('quest sweep observed member/journal/prerequisite unavailable');
        }
        if (
            quest === 'tbwt' &&
            (!flags?.some((f) => f.name === 'Shilo Village' && f.state === 'complete') ||
                (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < 43 ||
                (s.sdk.getState()?.prayers.prayerPoints ?? 0) < 40 ||
                s.sdk.getSkill('Hitpoints')?.level !== s.sdk.getSkill('Hitpoints')?.baseLevel ||
                s.sdk.getState()?.autoRetaliateEnabled !== false ||
                s.sdk.getState()?.prayers.activePrayers.some(Boolean))
        ) {
            throw Error('Trio sweep requires observed Shilo access, full health, Prayer43/40 points and original all-off controls');
        }
        const world = await d.world();
        guard();
        if (stop()) throw Error('quest sweep preparation stopped');
        const exit = await leaveStronghold(s, async (to) => {
            await move(world, to);
            return { ok: true };
        });
        guard();
        if (!exit.ok || stop()) throw Error('quest sweep observed Stronghold exit unavailable');
        const at = position();
        if (!at) throw Error('quest sweep initial position unknown');
        let bank: Tile | undefined;
        let last = '';
        for (const candidate of quest === 'tbwt' ? [NATURE_REF.bank] : nearestBanks({ ...at, level: 0 }).slice(0, 4)) {
            try {
                await move(world, candidate);
                bank = candidate;
                break;
            } catch (e) {
                last = String(e);
                if (stop() || !own()) throw e;
            }
        }
        if (!bank) throw Error('quest sweep reachable owned bank unavailable ' + last);
        const remaining = o.prepareTicks - (s.tick() - began);
        if (remaining < 120) throw Error('quest sweep owned kit preparation budget');
        const kit: OwnedKitLike = { bank, pack, wear, cap: Math.min(600, remaining), maximumMoves: 160 };
        const staged = await d.loadout(s, kit, stop);
        guard();
        if (staged.ok !== true || stop()) throw Error('quest sweep mandatory owned kit unconfirmed ' + staged.failure);
        const totals = (rows: readonly { id: number; count: number }[]) =>
            Object.entries(
                rows.reduce(
                    (a, r) => ((a[r.id] = (a[r.id] ?? 0) + r.count), a),
                    {} as Record<number, number>,
                ),
            ).sort(([a], [b]) => Number(a) - Number(b));
        if (
            JSON.stringify(totals(s.sdk.getInventory())) !== JSON.stringify(totals(pack)) ||
            JSON.stringify(s.sdk.getEquipment().map((i) => [i.slot, i.id, i.count]).sort((a, b) => a[0]! - b[0]!)) !==
                JSON.stringify(wear.map((i) => [i.slot, i.id, i.count]).sort((a, b) => a[0]! - b[0]!))
        ) {
            throw Error('quest sweep mandatory observed pack/wear differs');
        }
        if (quest === 'tbwt') {
            transit = d.transit(s, { protectMelee: true }, () => own() && (s.sdk.getSkill('Hitpoints')?.level ?? 0) === (s.sdk.getSkill('Hitpoints')?.baseLevel ?? -1));
            departed = true;
            await transit.outbound(stop);
            guard();
            if (stop()) throw Error('Trio Shilo departure unconfirmed');
        }
        await move(world, start);
        guard();
        if (stop()) throw Error('quest sweep stopped before API dispatch');
        off();
        preparing = false;
        console.log('QUEST_SWEEP_API ' + JSON.stringify({ quest, phase: 'dispatch', start, options: o }));
        const result = quest === 'tbwt' ? await run(s, { cap: o.cap, xpRate: o.xpRate, maximumCasts: o.maximumCasts }, stop) : await run(s, { cap: o.cap, xpRate: o.xpRate, stop });
        guard();
        if (!result || typeof result.ok !== 'boolean' || result.complete !== true) throw Error('quest sweep API completion unknown');
        ok = result.ok && !requested();
        detail = JSON.stringify({ quest, scope: 'explicit API on mandatory owned bank kit', result });
    } catch (error) {
        detail = `quest-sweep ${quest} ${String(error)}`;
        if (preparing && departed && transit && own()) {
            if (transit.pending()) {
                recoveryDeferred = true;
                detail += '; Shilo crossing outcome unknown; no repeat or bank movement';
            } else {
                const cleanupStop = () =>
                    !own() ||
                    raw.tick() - began >= o.prepareTicks ||
                    (s.sdk.getSkill('Hitpoints')?.level ?? 0) !== (s.sdk.getSkill('Hitpoints')?.baseLevel ?? -1);
                try {
                    await transit.returnVillage(cleanupStop);
                    guard();
                    if (cleanupStop() || !near(NATURE_REF.bank, 0) || s.sdk.getState()?.prayers.activePrayers[14] !== false) {
                        throw Error('Shilo bank/protection restoration unconfirmed');
                    }
                } catch (cleanup) {
                    recoveryDeferred = true;
                    detail += '; Shilo cleanup ' + String(cleanup);
                }
            }
        }
    } finally {
        off();
        preparing = false;
    }
    if (recoveryDeferred || !own()) {
        console.log('QUEST_SWEEP_SETTLEMENT_DEFERRED ' + detail);
        return { ok: false, recoveryDeferred: true, detail };
    }
    if (existingSession) {
        if (!ok) throw Error(detail);
        return { ok: true, detail };
    }
    return d.finish([s], ok, detail);
}

function resolveShiloTransitSync(s: Session, j: { protectMelee?: boolean }, alive: () => boolean): ShiloTransitLike {
    let inner: Promise<ShiloTransitLike> | undefined;
    const get = () => (inner ??= resolveShiloTransit(s, j, alive));
    let pendingState = false;
    return {
        async protect(on, stop) {
            return (await get()).protect(on, stop);
        },
        async walkNative(goal, stop) {
            return (await get()).walkNative(goal, stop);
        },
        async returnVillage(stop) {
            pendingState = true;
            try {
                await (await get()).returnVillage(stop);
            } finally {
                pendingState = (await get()).pending();
            }
        },
        async outbound(stop) {
            pendingState = true;
            try {
                await (await get()).outbound(stop);
            } finally {
                pendingState = (await get()).pending();
            }
        },
        pending() {
            return pendingState;
        },
    };
}

export async function wearQuestKit(s: Session, wear: readonly { id: number; required: boolean }[]): Promise<string | null> {
    const missing = wear.filter((i) => !s.sdk.getEquipment().some((e) => e.id === i.id && e.count > 0));
    if (!missing.length) return null;
    if (hasFastBankDirect(s)) {
        const todo: { id: number; required: boolean; slot: number }[] = [];
        const inv = s.sdk.getState()?.inventory ?? [];
        for (const i of missing) {
            const row = inv.find((e: any) => e.id === i.id && e.count > 0);
            if (!row) return `${i.required ? 'required' : 'selected'} worn item ${i.id} unavailable`;
            todo.push({ id: i.id, required: i.required, slot: row.slot });
        }
        for (let k = 0; k < todo.length; k += USER_EVENT_CAP) {
            const chunk = todo.slice(k, k + USER_EVENT_CAP);
            await Promise.all(chunk.map((c) => s.direct({ type: 'useInventoryItem', slot: c.slot, optionIndex: 2, reason: 'SDK' }).catch(() => undefined)));
            const observed = await waitUntil(
                s,
                () => chunk.every((c) => s.sdk.getEquipment().some((e) => e.id === c.id && e.count > 0)),
                { timeoutTicks: 10 },
            );
            for (const c of chunk) {
                const ok = s.sdk.getEquipment().some((e) => e.id === c.id && e.count > 0);
                console.log(`QUEST_SWEEP_WORN ${JSON.stringify({ id: c.id, required: c.required, observed: ok })}`);
                if (!observed && !ok) return `${c.required ? 'required' : 'selected'} worn item ${c.id} equip unobserved`;
            }
        }
        return null;
    }
    for (const i of missing) {
        const row = s.sdk.getState()?.inventory.find((e) => e.id === i.id && e.count > 0);
        if (!row) return `${i.required ? 'required' : 'selected'} worn item ${i.id} unavailable`;
        await s.bot.equipItem(row);
        const observed = await waitUntil(s, () => s.sdk.getEquipment().some((e) => e.id === i.id && e.count > 0), { timeoutTicks: 10 });
        console.log(`QUEST_SWEEP_WORN ${JSON.stringify({ id: i.id, required: i.required, observed })}`);
        if (!observed) return `${i.required ? 'required' : 'selected'} worn item ${i.id} equip unobserved`;
    }
    return null;
}

function observeQuestFlags(s: Session) {
    const seen = new Map<number, string>();
    const observe = () => {
        for (const q of questFlags(s.client) ?? []) {
            if (seen.get(q.id) !== q.state) {
                seen.set(q.id, q.state);
                console.log(`QUEST_SWEEP_FLAG ${JSON.stringify(q)}`);
            }
        }
    };
    observe();
    const off = s.onTick(observe);
    void s.ended.then(off);
}

export async function sweep(
    account: string,
    quest: string,
    fresh?: string,
    options?: SweepApiOptions,
    deps: Partial<ApiSweepDeps> = {},
    existingSession?: Session,
) {
    if (quest === 'hero' || quest === 'heroes') {
        throw Error('Heroes requires the explicit owned pair CLI quest-hero-owned.ts or runHeroesPair(original sessions, validated order); no single-actor partner login');
    }
    if (quest === 'tbwt' || quest === 'itwatchtower') return apiSweep(account, quest, fresh, options, deps, existingSession);
    return sweepPreset(account, quest, fresh, existingSession);
}

export function sweepScriptPath(quest: string) {
    const alias = Object.hasOwn(QUEST_SCRIPT_ALIAS, quest) ? QUEST_SCRIPT_ALIAS[quest] : undefined;
    return scriptRelPath(alias ?? `scripts/generated/quest-${quest}.ts`);
}

export async function sweepPreset(account: string, quest: string, fresh?: string, existingSession?: Session) {
    if (quest === 'hero' || quest === 'heroes') {
        throw Error('Heroes requires the explicit owned pair CLI quest-hero-owned.ts or runHeroesPair(original sessions, validated order); no single-actor partner login');
    }
    const scriptPath = sweepScriptPath(quest);
    if (!existsSync(scriptPath)) throw Error(`quest sweep: no script ${scriptPath}`);
    const script = pathToFileURL(scriptPath).href;
    const preset = presetFor(quest);
    const jungle = jungleChainNeeds(quest, process.env.QUEST_CHAIN_NEXT);
    let base = needs(preset, false, quest);
    if (jungle) for (const [id, count] of jungle.kit) base.set(id, (base.get(id) ?? 0) + count);
    const food = jungle?.food ?? needs(preset, true, quest);
    const s: Session = existingSession ?? (await openBot(account));
    // A standalone sweep gathers and buys before openQuest. The stage runner installs both guards itself.
    if (guardGatedSession(s)) {
        if (hasIronmanLossGate(s.client)) attachIronmanShopGuard(s, { account: s.name });
        console.log(`OWN_KILL_LOOT_GUARD ${JSON.stringify({ account: s.name, attached: 'sweepPreset' })}`);
    }
    // A quest session has no eat guard (packages/core/src/eat-guard.ts): the staged items can be food. The hold has no release.
    holdSessionEater(s.sdk);
    const sweepStart = s.tick();
    const fail = (why: string) => {
        if (existingSession) throw Error(`quest-sweep ${quest} ${why}`);
        return finish([s], false, `quest-sweep ${quest} ${why}`);
    };
    let handed = false;
    /** The bank stop of Tribal Totem prepared the Karamja visit of the next quest (sweep-plan.ts karamjaVisit). */
    let lakeVisit = false;
    // Quest items of a resumed stage that the script needs (packages/workers/src/quest/resume.ts QuestResume.held).
    let held: readonly number[] = [];
    // The kit items that a resumed stage spent (QuestResume.spent): the later packs below do not add them back.
    let spent: readonly number[] = [];
    let resumed: { resume: QuestResume; stage: number } | undefined;
    // The items beyond the kit that `base` holds for a resumed stage (QuestResume.extra).
    let extra: readonly { readonly id: number; readonly count: number }[] = [];
    let caughtStart: Tile | undefined;
    let heldAtEntry: (id: number) => number = () => 0;
    let entryJournal: QuestJournalState | undefined;
    let arenaCover: { release(): void } | undefined;
    try {
        const st = () => s.sdk.getState();
        if (!(await waitUntil(s, () => !!st()?.player, { timeoutTicks: 20 }))) return fail('entry state unavailable');
        if (quest === 'arena' && arenaFloor(st()?.player) && process.env.PRAYER_GUARD !== '0') {
            arenaCover = protectSessionPrayer(s.sdk, PROTECT.melee, 'steady');
            // Without points the fight goes on unprotected: the floor has no way out.
            await waitUntil(s, () => st()?.prayers?.activePrayers?.[PROTECT.melee] === true || !st()?.prayers?.prayerPoints, { timeoutTicks: 4 });
        }
        if (quest === 'scorpion') {
            const flag = () => questFlags(s.client)?.find((f) => f.name === QUEST_NAMES.scorpion)?.state ?? 'unknown';
            await waitUntil(s, () => flag() !== 'unknown', { timeoutTicks: 20 });
            const journal = flag();
            const refusal = scorpionEntryRefusal(journal, (s.client as any).var?.[76]);
            if (refusal) return fail(refusal);
            // The server does not send %barcrawl (77), so the client holds 0 for it at every state. A cage that holds
            // scorpion B shows it finished (barcrawl.ts) and comes first.
            const observed = (s.client as any).var?.[77];
            const cageB = barcrawlDoneByCage((id) => countItems(st()?.inventory ?? [], id));
            const state = cageB ? 2 : Number.isSafeInteger(observed) ? Number(observed) : undefined;
            // A card in the pack: the Barcrawl is in progress, and the bars that the card names as signed cost no coins.
            const c = s.client as any;
            const signed = await readBarcrawlCard({
                cardSlot: () => st()?.inventory?.find((i: any) => i.id === BARCRAWL_CARD && i.count > 0)?.slot,
                read: (slot) => s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' } as any),
                modal: () => c?.mainModalId ?? -1,
                text: (component) => c?.ifType?.(component)?.text,
                closeModal: () => s.direct({ type: 'closeModal', reason: 'SDK' } as any),
                messages: (re) => (st()?.gameMessages ?? []).filter((m: any) => re.test(String(m?.text ?? ''))).length,
                wait: (ok, ticks) => waitUntil(s, ok, { timeoutTicks: ticks }),
            });
            base = scorpionBarcrawlNeeds(base, state, signed);
            const coins = base.get(COINS) ?? 0;
            console.log(`QUEST_SWEEP_SCORPION_ENTRY ${JSON.stringify({ journal, barcrawl: state ?? 'unknown', cageB, stagesBarcrawl: state !== 2, signed: signed ? [...signed] : 'no card', barcrawlCoins: coins })}`);
        }
        const questName = QUEST_NAMES[quest];
        if (questName) {
            const journal = () => questFlags(s.client)?.find((f) => f.name === questName)?.state ?? 'unknown';
            await waitUntil(s, () => journal() !== 'unknown', { timeoutTicks: 20 });
            // %qp (varp 101) reaches the client; varServ holds only server-sent values (packages/core/src/guild-facts.ts).
            const qp = (s.client as { varServ?: Record<number, unknown> } | undefined)?.varServ?.[101];
            const questPoints = Number.isSafeInteger(qp) ? Number(qp) : undefined;
            entryJournal = journal() as QuestJournalState;
            const entry = questEntry(quest, questName, journal(), questPoints);
            console.log(`QUEST_SWEEP_ENTRY ${JSON.stringify({ quest, journal: journal(), questPoints: questPoints ?? 'unknown', entry: entry.kind })}`);
            const holds = [...(st()?.inventory ?? []), ...(s.sdk?.getEquipment?.() ?? [])].map((i: any) => ({ id: i.id, count: i.count }));
            const stands = st()?.player;
            if (leavesFallsAfterQuest(quest, entryJournal === 'complete', stands ? { x: stands.worldX, z: stands.worldZ } : undefined)) {
                console.log(`QUEST_SWEEP_RESUME ${JSON.stringify({ quest, inPlace: true, exit: true, at: { x: stands!.worldX, z: stands!.worldZ, level: stands!.level } })}`);
                (s as { questFrom?: number }).questFrom = WATERFALL_COMPLETE;
                observeQuestFlags(s);
                handed = true;
                await handOver(s, script, fresh);
                return;
            }
            if (entry.kind === 'refuse') return fail(entry.reason);
            if (stands && selfResumesHere(quest, entryJournal, { x: stands.worldX, z: stands.worldZ }, id => countItems(holds, id))) {
                console.log(`QUEST_SWEEP_RESUME ${JSON.stringify({ quest, inPlace: true, at: { x: stands.worldX, z: stands.worldZ, level: stands.level } })}`);
                observeQuestFlags(s);
                handed = true;
                await applyOpenBoardStyle(s.sdk, `quest ${quest}`);
                await handOver(s, script, fresh);
                return;
            }
            if (entry.kind === 'resume') {
                const r = entry.resume;
                if (s.sdk?.getDialog?.()?.isOpen) {
                    await s.bot?.dismissBlockingUI?.().catch(() => undefined);
                    await waitUntil(s, () => !s.sdk?.getDialog?.()?.isOpen, { timeoutTicks: 5 });
                }
                const readStage = () => readQuestJournalStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, r.key, r.title, r.stage);
                let stage = await readStage();
                if (arenaCover && canResumeArenaOgre(stage, arenaFloor(st()?.player),
                    [...(st()?.inventory ?? []), ...s.sdk.getEquipment()])) {
                    console.log(`QUEST_SWEEP_RESUME ${JSON.stringify({ quest, stage, from: stage, inArena: true })}`);
                    (s as { questFrom?: number }).questFrom = stage;
                    observeQuestFlags(s);
                    handed = true;
                    await applyOpenBoardStyle(s.sdk, 'quest arena');
                    await handOver(s, script, fresh);
                    return;
                }
                const p = st()?.player;
                const at = p ? { here: { x: p.worldX, z: p.worldZ, level: p.level }, held: (id: number) => countItems(holds, id), varp: (id: number) => (s.client as { varServ?: ArrayLike<number> } | undefined)?.varServ?.[id], vitals: questVitals(st(), p) } : undefined;
                let start = resumeStart(r, questName, stage, at);
                if (quest === 'fishingcompo' && !(start.kind === 'resume' && start.inPlace)) {
                    const contest = await leaveFishingContest(s);
                    if (!contest.ok) return fail(contest.detail!);
                    if (contest.moved) start = resumeStart(r, questName, stage = await readStage(), at && { ...at, here: { x: 2643, z: 3442, level: 0 } });
                }
                const logged = start.kind === 'resume'
                    ? { quest, stage, spent: start.spent, from: start.from, held: start.held, extra: start.extra, ...(start.inPlace ? { inPlace: true, at: at?.here } : {}) }
                    : { quest, stage, kind: start.kind, reason: start.reason };
                console.log(`QUEST_SWEEP_RESUME ${JSON.stringify(logged)}`);
                if (start.kind === 'refuse') return fail(start.reason);
                // The script goes on where the account stands: the bank pass would leave an area with no way back in.
                if (start.inPlace) {
                    (s as { questFrom?: number }).questFrom = start.from;
                    observeQuestFlags(s);
                    handed = true;
                    await applyOpenBoardStyle(s.sdk, `quest ${quest}`);
                    await handOver(s, script, fresh);
                    return;
                }
                spent = start.spent;
                for (const id of start.spent) {
                    base.delete(id);
                    food.delete(id);
                }
                for (const i of start.extra) base.set(i.id, (base.get(i.id) ?? 0) + i.count);
                extra = start.extra;
                held = start.held;
                heldAtEntry = (id) => countItems(holds, id);
                resumed = { resume: r, stage };
                (s as { questFrom?: number }).questFrom = start.from;
            }
            const caught = entry.kind === 'run' ? caughtBeforeStart(quest, (id) => countItems(holds, id) + countItems(s.bankView?.() ?? [], id)) : undefined;
            if (caught) {
                console.log(`QUEST_SWEEP_CAUGHT ${JSON.stringify({ quest, ...caught })}`);
                spent = caught.spent;
                for (const id of spent) base.delete(id);
                held = caught.held;
                caughtStart = caught.start;
            }
        }
        const baseLevel = (name: string) => st()?.skills?.find((k: any) => k.name === name)?.baseLevel ?? 1;
        // The kit of Tai Bwo Wannai Trio asks for strike runes until its monkey is dead. With a melee weapon and Protect
        // from Melee the jogres and the hobgoblins take no rune.
        const tbwtMonkey = quest === 'tbwt' && base.has(558);
        const tbwtMelee = (owned: readonly Item[]) => fireMeleeWeapon(owned, baseLevel) !== undefined && baseLevel('Prayer') >= 20;
        for (const id of STURDY_OPTIONAL[quest] ?? []) {
            if (base.has(id) && baseLevel('Hitpoints') >= STURDY && baseLevel('Defence') >= STURDY) {
                food.set(id, base.get(id)!);
                base.delete(id);
                const meal = [...food.keys()].find((f) => isMeal(f));
                if (meal !== undefined) food.set(meal, Math.max(food.get(meal)!, STURDY_MEALS));
            }
        }
        // A Prayer level that covers the fights needs no potion: prayBefore restores drained points at the altar.
        // The cave monk of Lost City drains 95% of the points after the altar. A run that must not lose the tree spirit fight sets
        // QUEST_PRAYER_POTION=1 and keeps the potion of the kit.
        if (process.env.QUEST_PRAYER_POTION !== '1' && prayerCovers(quest, baseLevel('Prayer'), fireQuestMelee(quest, baseLevel), process.env.PRAYER_GUARD !== '0')) for (const id of PRAYER_POTIONS) base.delete(id);
        optionalFinds(base, food, [...ANTIPOISONS, ...(QUEST_FINDS[quest] ?? [])], extra);
        // A prior visit can consume the one-use table. Take both herbs when available.
        if (quest === 'mortton') food.set(253, 2);
        for (const i of QUEST_ALT_PACK[quest] ?? []) base.set(i.id, Math.max(i.count, base.get(i.id) ?? 0));
        base = fireQuestPack(quest, base, baseLevel);
        base = rollQuestPack(quest, base, baseLevel);
        // A melee fire quest wears the best melee weapon owned (fireMeleeWeapon), chosen again once the bank is open.
        // Temple of Ikov accepts any owned yew or magic bow when Magic shortbow (861) is not owned yet.
        const melee = fireQuestMelee(quest, baseLevel);
        const fireKit = (bank: readonly { id: number; count: number }[]) => {
            // A whip has no Strength style: at Strength 1 the captain took 220 ticks and won (hosted run 52912177102).
            const strength = quest === 'desertrescue' && process.env.TOURIST_TRAP_STRENGTH === '1';
            const owned = [...(st()?.inventory ?? []), ...bank, ...s.sdk.getEquipment()].filter(i => !strength || i.id !== 4151);
            if (TOOL_HANDED_QUESTS.has(quest)) return toolHandedKit(quest, fireMeleeWeapon(owned, baseLevel, { oneHanded: true }));
            if (quest === 'ikov') return ikovWornKit(owned, baseLevel('Ranged'));
            const armed = armedStage(quest, resumed?.stage);
            return questWornKit(quest, melee, melee || armed ? fireMeleeWeapon(owned, baseLevel, { oneHanded: armed }) : undefined);
        };
        if (melee) console.log(`QUEST_SWEEP_FIRE_MELEE ${JSON.stringify({ quest, strength: baseLevel('Strength'), magic: baseLevel('Magic'), kit: fireKit([]) })}`);
        const build = buildPack(quest, baseLevel).filter((i) => !spent.includes(i.id));
        for (const i of build) base.set(i.id, (base.get(i.id) ?? 0) + i.count);
        // QUEST_FINDS, QUEST_ALT_PACK and the quest's own food above can add an item back that the stage spent.
        base = withoutSpent(base, spent, extra);
        for (const id of spent) food.delete(id);
        if (build.length) {
            const meal = [...food.keys()].find((f) => isMeal(f));
            if (meal !== undefined && BUILD_MEALS[quest] !== undefined) food.set(meal, BUILD_MEALS[quest]!);
            console.log(`QUEST_SWEEP_BUILD_PACK ${JSON.stringify({ quest, pack: build, meals: BUILD_MEALS[quest] })}`);
        }
        // An account outside the gate that the preset start is behind needs the gate item (QUEST_TRAVEL_ITEMS).
        const gateItems = questTravelItems(quest, atTile(s), preset.position);
        for (const i of gateItems) base.set(i.id, Math.max(i.count, base.get(i.id) ?? 0));
        if (gateItems.length) console.log(`QUEST_SWEEP_TRAVEL_ITEMS ${JSON.stringify({ quest, at: atTile(s), items: gateItems })}`);
        // A quest script's own fight: meals for the live account's hitpoints, not the all-99 preset's (QUEST_FIGHT_DAMAGE).
        // Treus Dayth is dead from stage 9 (resume.ts hauntedmineJournalStage), so the way back needs no meals for him.
        const treusDead = quest === 'hauntedmine' && (resumed?.stage ?? 0) >= 9;
        const fight = treusDead ? 0 : fightMeals(quest, baseLevel('Hitpoints'));
        const zombiequeenRawMeals = (quest === 'zombiequeen' || jungle)
            ? new Map([...withFightMeals(food, 'zombiequeen', baseLevel('Hitpoints'))].filter(([id]) => isMeal(id)))
            : undefined;
        dropSpareMeals(food, jungle ? 'zombiequeen' : quest, baseLevel('Hitpoints'), st()?.inventory ?? [], [], base);
        if (fight) {
            for (const [id, n] of withFightMeals(food, quest, baseLevel('Hitpoints'))) food.set(id, n);
            console.log(`QUEST_SWEEP_FIGHT_MEALS ${JSON.stringify({ quest, hitpoints: baseLevel('Hitpoints'), meals: fight })}`);
        }
        // The teleport exit from a walled area is required, not optional (QUEST_EXIT_RUNES).
        if (QUEST_EXIT_RUNES[quest]) {
            const exit = withExitRunes(base, food, quest, baseLevel('Magic'));
            base = exit.base;
            food.clear();
            for (const [id, n] of exit.food) food.set(id, n);
        }
        if (quest === 'scorpion') base = scorpionAntipoisonNeeds(base, st()?.inventory ?? [], [], baseLevel('Hitpoints'));
        if (quest === 'crest') base = crestAntipoisonNeeds(base, st()?.inventory ?? [], [], resumed?.stage);
        if (quest === 'dig') base = digOpalKitNeeds(base, st()?.inventory ?? [], [], s.sdk.getEquipment());
        if (quest === 'squire') base = squirePieNeeds(base, st()?.inventory ?? [], null);
        if (quest === 'routequest') base = myrequeSickleNeeds(base, st()?.inventory ?? [], []);
        if (quest === 'ahoy') base = ahoyNeeds(base, (s.client as { var?: number[] } | undefined)?.var, [...(st()?.inventory ?? []), ...s.sdk.getEquipment()]);
        if (quest === 'mdaughter') base = mdaughterNeeds(base, (s.client as { var?: number[] } | undefined)?.var, st()?.inventory ?? [], s.sdk.getEquipment().map(i => i.id));
        if (quest === 'zombiequeen' || jungle) base = zombiequeenLightNeeds(base, st()?.inventory ?? [], []);
        // An owned elemental staff in place of the runes it stands in for (cast-staff.ts): the script wields it for the cast.
        const castStaff = (bank: readonly { id: number; count: number }[], log = false) => {
            const owned = [...(st()?.inventory ?? []), ...bank, ...s.sdk.getEquipment()];
            const worn = (id: number) => s.sdk.getEquipment().some((e: any) => e.id === id && e.count > 0);
            const out = withCastStaff(quest, base, (id) => countItems(owned, id), worn, (id) => staffWieldable(id, baseLevel));
            if (log && out.staff !== undefined) console.log(`QUEST_SWEEP_CAST_STAFF ${JSON.stringify({ quest, staff: out.staff, worn: worn(out.staff), runes: out.runes })}`);
            return out.need;
        };
        let wornKit = wornKitPlan(quest, castStaff([]), st()?.inventory ?? [], [], s.sdk.getEquipment(), fireKit([]), baseLevel('Attack'));
        let need = wornKit.need;
        const maxHp = () => st()?.skills?.find((k: any) => k.name === 'Hitpoints')?.baseLevel ?? 10;
        // The entry check (entry-check.ts) lifts the eat line, so the account eats on its walk to the start.
        let entryEatTo: number | null = null;
        let entryCheckDone: EntryCheck | null = null;
        const fed = () => (st()?.player?.hp ?? 0) >= (entryEatTo ?? 0) || !pack().some((i) => isMeal(i.id) && i.count > (reservedEdible(need, quest)[i.id] ?? 0));
        const startSustain = () => startQuestSustain(
            {
                sdk: s.sdk,
                tick: () => s.tick(),
                onTick: (cb) => s.onTick(cb),
                ended: s.ended,
                direct: async (action) => {
                    const reply: any = await s.direct(action);
                    return { success: !!reply?.success, message: reply?.message === undefined ? undefined : String(reply.message) };
                },
            },
            sweepEatPolicy((max) => (entryEatTo === null ? eatAtFor(max) : entryEatTo - 1), reservedEdible(need, quest)),
        );
        let sustain = startSustain();
        let restarts = 0;
        void s.ended.then(() => sustain.stop());
        const watchSustain = (): void => sustain.aborted.addEventListener('abort', () => {
            const failure = sustain.failure();
            console.log(`QUEST_SWEEP_SUSTAIN_FAIL ${JSON.stringify({ failure, hp: st()?.player?.hp, at: atTile(s), restarts })}`);
            // One lost food click must not leave the account without meals and doses for the rest of the staging.
            if (handed || restarts++ >= MAX_SUSTAIN_RESTARTS || !/unobserved/.test(failure ?? '')) return;
            sustain = startSustain();
            watchSustain();
        });
        watchSustain();
        const danger = () => {
            const p = st()?.player;
            return !!p && (p.combat?.inCombat || p.hp <= eatAtFor(maxHp()));
        };
        if (danger()) {
            console.log(
                `QUEST_SWEEP_DANGER ${JSON.stringify({ hp: st()?.player?.hp, inCombat: st()?.player?.combat?.inCombat, at: { x: st()?.player?.worldX, z: st()?.player?.worldZ, level: st()?.player?.level } })}`,
            );
        }
        if (inGhostBasement(st()?.player)) {
            const locAt = (x: number, z: number) => (st()?.nearbyLocs ?? []).find((l: any) => l.x === x && l.z === z);
            const ops = (l: any) => (l?.optionsWithIndex ?? []) as { text: string; opIndex: number }[];
            const near = (x: number, z: number, tol: number) => {
                const p = st()?.player;
                return !!p && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
            };
            await leaveGhostBasement({
                pos: () => st()?.player,
                openDoor: async (_l, x, z) => {
                    const d = locAt(x, z);
                    const op = ops(d).find((o) => /^open$/i.test(o.text));
                    if (d && op) {
                        await s.bot.interactLoc(d, op.opIndex);
                        await waitUntil(s, () => !ops(locAt(x, z)).some((o) => /^open$/i.test(o.text)), { timeoutTicks: 12 });
                    }
                },
                dash: (l, x, z, tol) =>
                    dashThroughDoor(
                        {
                            pos: () => st()?.player,
                            walk: async (x, z) => {
                                await s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
                            },
                            arrived: (x, z, tol) => waitUntil(s, () => near(x, z, tol), { timeoutTicks: 30 }),
                            closedDoor: (within) =>
                                (st()?.nearbyLocs ?? [])
                                    .filter((d: any) => /door|gate/i.test(d.name) && near(d.x, d.z, within) && ops(d).some((o) => /^open$/i.test(o.text)))
                                    .sort((a: any, b: any) => a.distance - b.distance)[0],
                            open: async (d) => {
                                const l = locAt(d.x, d.z);
                                const op = ops(l).find((o) => /^open$/i.test(o.text));
                                if (l && op) {
                                    await s.bot.interactLoc(l, op.opIndex);
                                    await waitUntil(s, () => !ops(locAt(d.x, d.z)).some((o) => /^open$/i.test(o.text)), { timeoutTicks: 12 });
                                }
                            },
                        },
                        l,
                        x,
                        z,
                        tol,
                    ),
                waitForLadder: () =>
                    waitUntil(s, () => !!locAt(3104, 9576) || !!(st()?.nearbyLocs ?? []).find((l: any) => ops(l).some((o) => /climb-up|climb$/i.test(o.text)) && l.distance <= 3), {
                        timeoutTicks: 15,
                    }),
                climbLadder: async () => {
                    const l = (st()?.nearbyLocs ?? [])
                        .filter((l: any) => ops(l).some((o) => /climb-up|^climb$/i.test(o.text)))
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    const op = ops(l).find((o) => /climb-up|^climb$/i.test(o.text));
                    if (l && op) {
                        const z0 = st()?.player?.worldZ ?? 0;
                        await s.bot.interactLoc(l, op.opIndex);
                        await waitUntil(s, () => (st()?.player?.worldZ ?? z0) < UNDERGROUND, { timeoutTicks: 30 });
                    }
                },
                waitForLanding: () => waitUntil(s, () => (st()?.player?.worldZ ?? UNDERGROUND) < UNDERGROUND, { timeoutTicks: 15 }),
            });
            console.log(`QUEST_SWEEP_LEFT_BASEMENT ${JSON.stringify({ x: st()?.player?.worldX, z: st()?.player?.worldZ, level: st()?.player?.level })}`);
        }
        const ghostState = () => questFlags(s.client)?.find((f) => f.name === 'The Restless Ghost')?.state ?? 'unknown';
        const retained = () => quest === 'priest' && retainedGhostSkull(ghostState(), st()?.inventory ?? [], s.sdk.getEquipment());
        const returnSkull = async () => {
            console.log(
                'QUEST_SWEEP_RETAINED_SKULL ' +
                    JSON.stringify({ state: ghostState(), position: st()?.player && { x: st()!.player!.worldX, z: st()!.player!.worldZ, level: st()!.player!.level } }),
            );
            observeQuestFlags(s);
            sustain.stop();
            handed = true;
            (s as { questReserved?: Record<number, number> }).questReserved = reservedEdible(need, quest);
            await applyOpenBoardStyle(s.sdk, `quest ${quest}`);
            await handOver(s, script, fresh);
            return;
        };
        if (quest === 'priest') {
            await waitUntil(s, () => ghostState() !== 'unknown', { timeoutTicks: 20 });
            if ((st()?.inventory ?? []).some((i) => i.id === 553)) {
                if (!retained()) return fail('retained skull requires a started journal and worn ghostspeak amulet');
                return await returnSkull();
            }
        }
        if (quest === 'fluffs') {
            const journal = () => questFlags(s.client)?.find((f) => f.name === QUEST_NAMES.fluffs)?.state ?? 'unknown';
            await waitUntil(s, () => journal() !== 'unknown', { timeoutTicks: 20 });
            if (fluffsKittenGiven(journal(), st()?.inventory ?? [], st()?.player)) {
                console.log(
                    'QUEST_SWEEP_FLUFFS_RESUME ' +
                        JSON.stringify({ state: journal(), position: { x: st()!.player!.worldX, z: st()!.player!.worldZ, level: st()!.player!.level } }),
                );
                observeQuestFlags(s);
                sustain.stop();
                handed = true;
                (s as { questReserved?: Record<number, number> }).questReserved = reservedEdible(need, quest);
                await applyOpenBoardStyle(s.sdk, `quest ${quest}`);
                await handOver(s, script, fresh);
                return;
            }
        }
        const here = (): Tile => {
            const p = st()?.player;
            return p ? { x: p.worldX, z: p.worldZ, level: p.level } : { x: 0, z: 0, level: -1 };
        };
        const world = await getWorld();
        const ground = await leaveQuestGround(s);
        if (!ground.ok) return fail(ground.detail!);
        const rellekkaHp = await recoverLowHpInRellekka(s);
        if (!rellekkaHp.ok) return fail(rellekkaHp.detail!);
        const pack = (): Item[] => (st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count }));
        const heldMissing = (): number[] => held.filter((id) => countItems(pack(), id) === 0 && !s.sdk.getEquipment().some((e) => e.id === id));
        const priestPerilComplete = questFlags(s.client)?.find((f) => f.name === QUEST_NAMES.priestperil)?.state === 'complete';
        const stayInMorytania =
            stageOnCastleSide(quest, st()?.player, need, food, pack(), heldMissing().length) ||
            canStageInMorytania(st()?.player, preset.position as Tile, priestPerilComplete);
        if (stayInMorytania) {
            const surfaced = await exitMorytaniaPocketsToSurface(s);
            if (!surfaced.ok) return fail(surfaced.detail!);
        } else {
            const morytania = await leaveMorytania(s);
            if (!morytania.ok) return fail(morytania.detail!);
        }
        const { goTo } = await import('../../../core/src/walk');
        const { wayDown: wd, downward: dn, SWEEP_PLAN_BUDGET_MS: spb } = await import('./sweep-plan');
        const transports = world.offThread ? loadTransports() : (world.navigationGraph?.().transports ?? loadTransports());
        for (let i = 0; i < 4 && (st()?.player?.level ?? 0) > 0; i++) {
            const level = st()?.player?.level ?? 0;
            const down = wd(transports, here());
            console.log(`QUEST_SWEEP_DOWN ${JSON.stringify({ from: here(), to: down })}`);
            const r = await goTo(s, world, down, accountOf(s), { legTimeoutTicks: 150, planBudgetMs: spb });
            if (r.ok && (st()?.player?.level ?? level) < level) continue;
            const way = dn(st()?.nearbyLocs ?? []);
            if (!way) return fail(`no way down from level ${st()?.player?.level}${r.ok ? '' : `: ${r.reason} ${r.detail}`}`);
            await s.bot.interactLoc(way.loc, way.opIndex);
            await waitUntil(s, () => (st()?.player?.level ?? level) < level, { timeoutTicks: 30 });
        }
        if ((st()?.player?.level ?? 0) > 0) return fail(`no observed descent from ${JSON.stringify(here())}`);
        // After the descent: a run that ended upstairs in Keep Le Faye (Sir Mordred is on level 2) comes down inside it.
        // One that stopped on the top floor of the lighthouse comes down inside that.
        const below = await leaveBelowStairs(s);
        if (!below.ok) return fail(below.detail!);
        if (quest === 'blackknight') {
            const state = () => questFlags(s.client)?.find((f) => f.name === "Black Knight's Fortress")?.state ?? 'unknown';
            if (!(await waitUntil(s, () => state() !== 'unknown', { timeoutTicks: 20 }))) return fail('Black Knight journal state unavailable');
            if (returnToAmik(quest, state(), (s as { questFrom?: number }).questFrom)) {
                observeQuestFlags(s);
                const result = await finishBlackKnight(amikIO(s, world));
                if (!result.ok) return fail(result.detail!);
                return finish([s], true, 'quest-sweep blackknight quest complete qp=3');
            }
        }
        const seekGhostSkull = quest === 'priest' && ghostState() === 'started' && s.sdk.getEquipment().some((i) => i.id === 552);
        const skill = (name: string) => st()?.skills?.find((k: any) => k.name === name)?.baseLevel ?? 1;
        const tradeableId = (id: number) => (catalogItem(id) as { tradeable?: boolean } | undefined)?.tradeable;
        // The melee weapon that a kill gather wields (armMeleeKills); a bare quest takes it off again (bareAfterGathers).
        let gatherWeapon: number | undefined;
        const entry = (bank: readonly Item[] | null, free: number) =>
            entryCheck({ quest, hp: st()?.player?.hp ?? maxHp(), maxHp: maxHp(), poisoned: sessionPoisoned(s.sdk, s.tick()), pack: pack(), bank, free });
        const entryTrip = entry(s.bankView?.() ?? null, 0).bankTrip;
        const bare =
            (BARE.has(quest) || build.length > 0) &&
            (s.sdk.getEquipment().length > 0 ||
                bareDeposits(quest, pack(), need, food, tradeableId).length > 0 ||
                (quest === 'ikov' && ikovExcessMeals(pack(), food).length > 0));
        if (
            bare ||
            seekGhostSkull ||
            fireKit([]).some((i) => !i.required && !s.sdk.getEquipment().some((e) => e.id === i.id)) ||
            heldMissing().length ||
            plan(need, pack(), []).missing.length ||
            foodShort(food, pack(), need, mealsOptional(quest, skill('Hitpoints'), st()?.player?.hp ?? 0, travelDistance(here(), preset.position as Tile))) ||
            startLawsShort(quest, skill('Magic'), pack()) ||
            entryTrip ||
            questSkillTraining(quest, skill)
        ) {
            const grandTreeComplete = questFlags(s.client)?.find((f) => f.name === QUEST_NAMES.grandtree)?.state === 'complete';
            const exit = await leaveStronghold(s, undefined, grandTreeComplete);
            if (!exit.ok) return fail(exit.detail!);
            // The pass plans first from the bank as the status row last saw it, where the account stands. When that plan
            // has nothing to light, deposit or withdraw, the pass skips the bank walk: a need that only a spawn, a mine
            // or a shop supplies gets nothing from the bank. Any work at the bank, a failure, or no view at all plans
            // again from the open bank (sweepBankView).
            let viewRows = sweepBankView(s.bankView?.(), bare || seekGhostSkull || entryTrip);
            let bankApproach: Tile | undefined;
            // The first stop after the bank: it picks between banks that are as near (nearestBanks).
            let bankOnward: Tile = preset.position as Tile;
            const viewBase = new Map(base), viewFood = new Map(food), viewKit = wornKit, viewStage = { spent, held, extra };
            const questVarp = (id: number) => (s.client as { varServ?: ArrayLike<number> } | undefined)?.varServ?.[id];
            const resetPass = () => {
                base = new Map(viewBase);
                ({ spent, held, extra } = viewStage);
                food.clear();
                for (const [id, n] of viewFood) food.set(id, n);
                wornKit = viewKit;
                need = viewKit.need;
            };
            const dropView = (why: string) => {
                console.log(`QUEST_SWEEP_BANK_VIEW ${JSON.stringify({ use: false, why, at: here() })}`);
                viewRows = null;
                resetPass();
            };
            let besideTaken = false;
            if (viewRows) console.log(`QUEST_SWEEP_BANK_VIEW ${JSON.stringify({ use: true, rows: viewRows.length, missing: plan(need, pack(), viewRows).missing, at: here() })}`);
            const waitBank = (pred: () => boolean, timeoutTicks: number) => waitUntil(s, pred, { timeoutTicks });
            const sustainFoodIds = [...questFoodDefinitions().keys()];
            // The slots for meals in the plan from the last bank view, and whether the account ate at the bank.
            let slotsForMeals: number | null = null, ateAtBank = false;
            let bankCloseRetries = 0;
            const retryClosedBank = async (reason: string): Promise<boolean> => {
                if (!shouldRetryClosedBankPass(!!st()?.bank?.isOpen, bankCloseRetries)) return false;
                bankCloseRetries++;
                const waited = await settleClosedBankSustain(s, eatAtFor(maxHp()), sustainFoodIds, reservedEdible(need, quest));
                console.log(`QUEST_SWEEP_BANK_REOPEN ${JSON.stringify({ quest, reason, hp: st()?.player?.hp, waited, retry: bankCloseRetries })}`);
                dropView(`bank closed: ${reason}`);
                return true;
            };
            // The body of this loop keeps the indent of the pass it wraps: a second pass runs only after dropView.
            bankPass: for (;;) {
            if (!viewRows) {
            const bankTravel = world.offThread ? loadTravel() : (world.navigationGraph?.().travel ?? loadTravel());
            const findBank = async (): Promise<{ ok: boolean; reason?: string; detail?: string; ticks?: number }> => {
                if (stayInMorytania && st()?.player && inMorytania(st()!.player!)) {
                    console.log(`QUEST_SWEEP_BANK ${JSON.stringify({ from: here(), to: CANIFIS_BANK })}`);
                    const result: { ok: boolean; reason?: string; detail?: string; ticks?: number } = await reachCanifisBank(s);
                    console.log(`QUEST_SWEEP_BANK_WALK ${JSON.stringify({ at: here(), to: CANIFIS_BANK, outcome: result })}`);
                    return result;
                }
                let result: { ok: boolean; reason?: string; detail?: string; ticks?: number } = { ok: false, reason: 'precondition', detail: 'no bank tried', ticks: 0 };
                const tried = new Set<string>();
                const isleBank = questIsleBank(quest, here());
                for (let attempt = 0; attempt < 4; attempt++) {
                    const bank = attempt === 0 && isleBank ? isleBank : nearestBanks(bankApproach ?? here(), accountOf(s), bankTravel, bankOnward).find((b) => !tried.has(`${b.x},${b.z},${b.level}`) && !(noTollBank() && behindKharidToll(b) && !behindKharidToll(here())));
                    bankApproach = undefined;
                    if (!bank) break;
                    tried.add(`${bank.x},${bank.z},${bank.level}`);
                    console.log(`QUEST_SWEEP_BANK ${JSON.stringify({ from: here(), to: bank })}`);
                    result = await walkFar(s, world, bank, 100);
                    console.log(`QUEST_SWEEP_BANK_WALK ${JSON.stringify({ at: here(), to: bank, outcome: result })}`);
                    if (result.ok) break;
                }
                return result;
            };
            // The walk to the bank takes the ticks of these eats. An account with no food in the pack eats at the bank, below.
            entryEatTo = slotsForMeals === null ? null : eatFirst({ quest, hp: st()?.player?.hp ?? maxHp(), maxHp: maxHp(), slots: slotsForMeals, below: NO_SLOT_HP });
            if (entryEatTo !== null) console.log(`QUEST_SWEEP_EAT_FIRST ${JSON.stringify({ quest, hp: st()?.player?.hp, eatTo: entryEatTo })}`);
            let walked = await findBank();
            if (!walked.ok && countItems(pack(), COINS) < 200 && (await raiseFare(s, world))) walked = await findBank();
            if (!walked.ok) return fail(`bank walk failed at ${JSON.stringify(here())}: ${walked.reason} ${walked.detail}`);
            if (entryEatTo !== null) {
                // An eat closes the bank, so the meals end before it opens.
                await waitUntil(s, fed, { timeoutTicks: 30 });
                entryEatTo = null;
            }
            // The Etceteria banker answers over the counter only from the tile two west of it (quest-misc.ts MISC_BANK).
            const atIsleBank = !!questIsleBank(quest, here()) && landmass(here()) === 'isles';
            if (atIsleBank && (here().x !== ETCETERIA_BANK.x || here().z !== ETCETERIA_BANK.z)) {
                await s.sdk.sendWalk(ETCETERIA_BANK.x, ETCETERIA_BANK.z, true);
                await waitUntil(s, () => here().x === ETCETERIA_BANK.x && here().z === ETCETERIA_BANK.z, { timeoutTicks: 8 });
            }
            const isleOpened = atIsleBank ? await ensureBankOpen(s, { targetBank: ETCETERIA_BANK, timeoutTicks: 10 }) : undefined;
            const opened = isleOpened ? { success: isleOpened.ok, message: isleOpened.message } : await openBankOrChest(s);
            if (!opened.success) return fail(`bank did not open at ${JSON.stringify(here())}: ${opened.message ?? 'no message'}`);
            await waitUntil(s, () => (st()?.bank?.items?.length ?? 0) > 0, { timeoutTicks: 10 });
            }
            if (bare) {
                const depositIds = async (ids: readonly number[], label: string): Promise<string | null> => {
                    const reqs = [...new Set(ids)].filter((id) => pack().some((i) => i.id === id)).map((id) => ({ id, amount: -1 }));
                    if (!reqs.length) return null;
                    if (hasFastBankDirect(s)) {
                        const res = await depositBatchFast(s, reqs, waitBank, { timeoutTicks: 10 });
                        if (!res.ok) {
                            const missing = reqs.find((r) => countItems(pack(), r.id) > 0)?.id ?? reqs[0]!.id;
                            return `${label} unobserved ${missing}`;
                        }
                        return null;
                    }
                    for (const req of reqs) {
                        const row = (st()?.inventory ?? []).find((i: any) => i.id === req.id);
                        if (!row) continue;
                        await s.bot.depositItem(row, -1);
                        if (!(await waitUntil(s, () => countItems(pack(), req.id) === 0, { timeoutTicks: 10 }))) return `${label} unobserved ${req.id}`;
                    }
                    return null;
                };
                const bankRows = async (extraIds: readonly number[] = []) => {
                    const baseIds = [...bareDeposits(quest, pack(), need, food, tradeableId), ...extraIds];
                    const meals = quest === 'ikov' ? ikovExcessMeals(pack(), food) : [];
                    if (hasFastBankDirect(s)) {
                        const reqs: { id: number; amount: number }[] = [];
                        const seen = new Set<number>();
                        for (const id of baseIds) {
                            if (seen.has(id) || !pack().some((i) => i.id === id)) continue;
                            seen.add(id);
                            reqs.push({ id, amount: -1 });
                        }
                        const mealChecks: { id: number; deposit: number; before: number }[] = [];
                        for (const { id, deposit } of meals) {
                            if (seen.has(id)) continue;
                            seen.add(id);
                            reqs.push({ id, amount: deposit });
                            mealChecks.push({ id, deposit, before: countItems(pack(), id) });
                        }
                        if (reqs.length) {
                            const res = await depositBatchFast(s, reqs, waitBank, { timeoutTicks: 10 });
                            const missing = baseIds.find((id) => countItems(pack(), id) > 0);
                            if (missing !== undefined) return `bare deposit unobserved ${missing}`;
                            const mealFail = mealChecks.find(({ id, deposit, before }) => countItems(pack(), id) > before - deposit);
                            if (!res.ok || mealFail) return `bare meal trim unobserved ${mealFail?.id ?? reqs[0]!.id}`;
                        }
                        return null;
                    }
                    const baseErr = await depositIds(bareDeposits(quest, pack(), need, food, tradeableId), 'bare deposit');
                    if (baseErr) return baseErr;
                    const extraErr = await depositIds(extraIds, 'bare worn deposit');
                    if (extraErr) return extraErr;
                    for (const { id, deposit } of meals) {
                        let rem = deposit;
                        while (rem > 0) {
                            const row = (st()?.inventory ?? []).find((i: any) => i.id === id);
                            if (!row) break;
                            const n = Math.min(rem, row.count);
                            const before = countItems(pack(), id);
                            await s.bot.depositItem(row, n);
                            if (!(await waitUntil(s, () => countItems(pack(), id) <= before - n, { timeoutTicks: 10 }))) {
                                return `bare meal trim unobserved ${id}`;
                            }
                            rem -= n;
                        }
                    }
                    return null;
                };
                const first = await bankRows();
                if (first) {
                    if (await retryClosedBank(first)) continue bankPass;
                    return fail(first);
                }
                // A required worn-kit item stays on: banked, it came back into the pack to be worn again, and a resumed
                // Temple of Ikov with the pendant of Lucien needed one slot more than the pack has.
                const keepOn = new Set((WORN_KIT[quest] ?? []).filter((k) => k.required).map((k) => k.id));
                const removedIds: number[] = [];
                for (let round = 0; round < 3; round++) {
                    const worn = [...s.sdk.getEquipment()].filter((item) => !keepOn.has(item.id));
                    if (!worn.length) break;
                    // Free pack slots before unequipping so a full PvP pack (sharks + runes) never rejects unequipItem.
                    const roomIds = bareRoomDeposits(pack(), worn.length);
                    if (roomIds.length) {
                        const roomErr = await depositIds(roomIds, 'bare room deposit');
                        if (roomErr) {
                            if (await retryClosedBank(roomErr)) continue bankPass;
                            return fail(roomErr);
                        }
                    }
                    const freeSlots = 28 - pack().length;
                    if (freeSlots < 1) return fail(`bare unequip has no free pack slot for worn item ${worn[0]!.id}`);
                    const batch = worn.slice(0, freeSlots);
                    if (hasFastBankDirect(s)) {
                        if (st()?.bank?.isOpen) await s.bot.closeBank();
                        for (let k = 0; k < batch.length; k += USER_EVENT_CAP) {
                            const chunk = batch.slice(k, k + USER_EVENT_CAP);
                            await Promise.all(chunk.map((item) => s.direct({ type: 'useEquipmentItem', slot: item.slot, optionIndex: 1, reason: 'SDK' }).catch(() => undefined)));
                            if (!(await waitUntil(s, () => chunk.every((item) => !s.sdk.getEquipment().some((e) => e.slot === item.slot)), { timeoutTicks: 8 }))) {
                                const stuck = chunk.find((item) => s.sdk.getEquipment().some((e) => e.slot === item.slot)) ?? chunk[0]!;
                                return fail(`worn item ${stuck.id} did not come off`);
                            }
                            for (const item of chunk) removedIds.push(item.id);
                        }
                    } else {
                        for (const item of batch) {
                            await s.bot.unequipItem(item);
                            if (!(await waitUntil(s, () => !s.sdk.getEquipment().some((e) => e.slot === item.slot), { timeoutTicks: 8 }))) {
                                return fail(`worn item ${item.id} did not come off`);
                            }
                            removedIds.push(item.id);
                        }
                    }
                    if (!(await openBankOrChest(s)).success || !(await waitUntil(s, () => !!st()?.bank?.isOpen, { timeoutTicks: 10 }))) {
                        return fail('bank did not reopen for the worn items');
                    }
                    const second = await bankRows(bareWornDeposits(quest, removedIds, need));
                    if (second) {
                        if (await retryClosedBank(second)) continue bankPass;
                        return fail(second);
                    }
                }
                console.log(`QUEST_SWEEP_BARE ${JSON.stringify({ worn: removedIds, left: s.sdk.getEquipment().length, pack: pack().map((i) => i.id) })}`);
            } else {
                const offIds = wornStacksToPack(need, pack(), s.sdk.getEquipment(), quest).slice(0, Math.max(0, 28 - pack().length));
                const offErr = await takeOffWornStacks(offIds, {
                    bankOpen: () => !!st()?.bank?.isOpen,
                    closeBank: async () => { await s.bot.closeBank(); },
                    unequip: async (id) => {
                        const item = s.sdk.getEquipment().find((e) => e.id === id);
                        if (!item) return;
                        await s.bot.unequipItem(item);
                        await waitUntil(s, () => !s.sdk.getEquipment().some((e) => e.id === id), { timeoutTicks: 8 });
                    },
                    openBank: async () => (await openBankOrChest(s)).success && (await waitUntil(s, () => !!st()?.bank?.isOpen, { timeoutTicks: 10 })),
                });
                if (offIds.length) console.log(`QUEST_SWEEP_WORN_TO_PACK ${JSON.stringify({ ids: offIds, pack: offIds.map((id) => countItems(pack(), id)), view: !!viewRows })}`);
                if (offErr) return fail(offErr);
            }
            const rows = (): Item[] => viewRows ?? (st()?.bank?.items ?? []).map((i: any) => ({ id: i.id, count: i.count }));
            // The login counted no banked quest item: one that a pass withdraws needs no materials and no coins. A pass that
            // a hit cut short has it in the pack by now.
            if (resumed) {
                const now = bankedStage(resumed.resume, resumed.stage, heldAtEntry, [...pack(), ...s.sdk.getEquipment(), ...rows()], questVarp);
                const found = now.spent.filter((id) => !spent.includes(id));
                for (const id of found) {
                    base.delete(id);
                    food.delete(id);
                }
                base = withExtra(base, extra, now.extra);
                if (found.length || JSON.stringify(now.extra) !== JSON.stringify(extra)) console.log(`QUEST_SWEEP_RESUME_BANK ${JSON.stringify({ quest, stage: resumed.stage, spent: found, extra: now.extra, view: !!viewRows })}`);
                ({ spent, held, extra } = now);
            }
            // A lit light source that the quest pack needs and that the account can light from an unlit one: before the
            // plan, so that the plan finds it in the pack and sends no gather to a candle spawn.
            if (quest === 'zombiequeen' || jungle) {
                base = zombiequeenLightNeeds(base, pack(), rows());
                need = zombiequeenLightNeeds(need, pack(), rows());
            }
            const lights = lightPlan(need, pack(), rows());
            if (lights.length) {
                if (viewRows) {
                    dropView('light');
                    continue bankPass;
                }
                const unlit = await lightAtBank(s, lights, need.has(TINDERBOX));
                if (unlit) return fail(unlit);
            }
            const empty = emptyShopIds();
            const upcomingQuests = (process.env.QUEST_CHAIN_NEXT ?? '').split(',').map((x) => x.trim()).filter(Boolean);
            if (jungle) upcomingQuests.shift();
            const reserveLaws = sweepReserveLaws(upcomingQuests, baseLevel('Magic'));
            const spendableLaws = Math.max(0, countItems(pack(), 563) + countItems(rows(), 563) - reserveLaws);
            if (quest === 'scorpion') {
                base = scorpionAntipoisonNeeds(base, pack(), rows(), baseLevel('Hitpoints'));
                // A banked card is a Barcrawl in progress, which quest-barcrawl.ts goes on with from the pack.
                if (countItems(rows(), BARCRAWL_CARD) > 0 && countItems(pack(), BARCRAWL_CARD) === 0) base.set(BARCRAWL_CARD, 1);
            }
            if (quest === 'crest') base = crestAntipoisonNeeds(base, pack(), rows(), resumed?.stage);
            if (quest === 'crest' && resumed) {
                const owned = (id: number) => countItems(pack(), id) + countItems(rows(), id), now = crestExtra(resumed.stage, owned);
                base = withExtra(crestNeeds(base, resumed.stage, owned), extra, now);
                extra = now;
            }
            if (quest === 'misc') base = miscNeeds(base, resumed?.stage, id => countItems(pack(), id) + countItems(rows(), id));
            if (quest === 'misc' && !viewRows && landmass(here()) === 'isles') {
                base = miscIsleBankNeeds(base, pack(), rows(), baseLevel('Magic'), envReserveCounts());
            }
            if (quest === 'dig') base = digOpalKitNeeds(base, pack(), rows(), s.sdk.getEquipment());
            if (quest === 'squire') base = squirePieNeeds(base, pack(), rows());
            if (quest === 'routequest') base = myrequeSickleNeeds(base, pack(), rows());
            if (quest === 'ahoy') base = ahoyNeeds(base, (s.client as { var?: number[] } | undefined)?.var, [...pack(), ...rows(), ...s.sdk.getEquipment()]);
            if (quest === 'mdaughter') base = mdaughterNeeds(base, (s.client as { var?: number[] } | undefined)?.var, [...pack(), ...rows()], s.sdk.getEquipment().map(i => i.id));
            if (quest === 'demon') base = princeKitNeeds(demonBankBoneNeeds(base, pack(), rows(), baseLevel('Magic'), spendableLaws), pack(), rows(), upcomingQuests);
            stageQuestTeleRunes(quest, baseLevel('Magic'), spendableLaws, countItems(pack(), COINS) + countItems(rows(), COINS), base, food,
                quest === 'fenk' ? { pack: pack(), bank: rows(), reserve: fenkRuneHolds(baseLevel('Magic')) }
                    // Without WALK_RESERVE_COUNTS: the casts come before a later row's hold (sweep-plan.ts GRAND_TREE_CASTS).
                    : quest === 'grandtree' ? { pack: pack(), bank: rows(), melee, reserve: withNextKitHolds(parsePackKeep(process.env.QUEST_SWEEP_NEXT_KIT), pack(), rows(),
                        fenkRuneHolds(baseLevel('Magic'), { QUEST_CHAIN_NEXT: process.env.QUEST_CHAIN_NEXT })) }
                    : REPEAT_CASTS[quest] || quest === 'grail' ? { pack: pack(), bank: rows(), reserve: new Map() }
                    : quest === 'scorpion' ? { pack: pack(), bank: rows(), reserve: fenkRuneHolds(baseLevel('Magic')),
                        gliders: questFlags(s.client)?.find((f) => f.name === 'The Grand Tree')?.state === 'complete' } : undefined);
            const lawBuyable = lawShopCanSupply(
                baseLevel('Magic'),
                empty,
                s.lifecycle?.server,
                shopStockChance(account, 'Magic Guild Store', 563),
                shelfTaken(account, 'Magic Guild Store', 563, GUILD_LAW_RESTOCK_TICKS)
                    || shelfShortSinceSeen(account, 'Magic Guild Store', 563, TELE_LAW_TRIM[quest]?.minLaws || 1, GUILD_LAW_RESTOCK_TICKS),
            );
            trimUnder66TeleRunes(quest, baseLevel('Magic'), spendableLaws, base, lawBuyable);
            if (quest === 'prince') princeLawNeeds(food, spendableLaws);
            if (reserveLaws > 0 && TELE_LAW_TRIM[quest]?.minLaws === 0 && (base.get(563) ?? 0) > spendableLaws) {
                if (spendableLaws > 0) base.set(563, spendableLaws);
                else base.delete(563);
            }
            // The bank can be outside the gate when the account started inside it.
            for (const i of questTravelItems(quest, here(), preset.position)) base.set(i.id, Math.max(i.count, base.get(i.id) ?? 0));
            const ownedAll = [...pack(), ...rows(), ...s.sdk.getEquipment().map((i: any) => ({ id: i.id, count: i.count }))];
            base = withOwnedPickaxe(base, ownedAll, baseLevel('Mining'));
            base = withOwnedAxe(base, ownedAll, baseLevel('Woodcutting'), quest);
            if (quest === 'ikov') base = withOwnedIkovBow(base, ownedAll, baseLevel('Ranged'));
            if (quest === 'upass') base = withPassBow(withOwnedBridgeBow(base, ownedAll, baseLevel('Ranged')), ownedAll, baseLevel);
            if (quest === 'regicide') base = withSpareBridgeArrows(base, ownedAll, baseLevel('Ranged'), regicideGathers(resumed?.stage ?? 0, (id) => countItems(ownedAll, id)) ? 0 : resumed?.stage);
            if (quest === 'crest') base = withOwnedCrestMoulds(base, ownedAll);
            if (quest === 'tbwt' && (s as { questFrom?: number }).questFrom !== 4) {
                const spearPlan = withOwnedTbwtSpear(base, food, pack(), rows());
                base = spearPlan.base;
                food.clear();
                for (const [id, n] of spearPlan.food) food.set(id, n);
                if (tbwtMonkey && !spent.includes(558) && tbwtMelee(ownedAll)) base = withTbwtMonkeyKit(base, [...pack(), ...rows()], s.sdk.getEquipment(), baseLevel('Ranged'));
            }
            base = withOwnedWeapon(base, ownedAll, baseLevel, tradeableId, quest);
            const bankWeapons = grailBankWeapons(quest, !!resumed, baseLevel('Magic'), new Map([...food, ...base]), (id) => countItems(ownedAll, id));
            for (const id of bankWeapons) base.delete(id);
            // The teleport out of the mine casts 3 air runes (hauntedMineExitTelePlan). Without them the way out is a walk.
            if (treusDead && countItems(ownedAll, 556) > 0) base.set(556, Math.min(3, countItems(ownedAll, 556)));
            if (quest === 'hauntedmine' && base.has(565)) {
                const n = base.get(565)!;
                // A rune whose every seller the shop memory marks drained, or the world's open record shows camped, has
                // no shelf: the fight takes the next spell down rather than wait logged out for a restock.
                const noShelf = (id: number) => castShelfEmpty(account, id, HAUNTED_CASTS[id]!.casts, here());
                const ownedRune = (id: number) => countItems(ownedAll, id);
                const cast = hauntedMineCastRunes(n, baseLevel('Magic'), ownedRune, countItems(pack(), COINS) + countItems(rows(), COINS), noShelf);
                // Three live runs held 16 to 19 death runes and about 37 chaos runes, and walked to three rune shops for the
                // rest: staged in 933 and 938 ticks.
                const own = ownedRune(cast.rune) < cast.count
                    ? hauntedMineOwnedCasts(baseLevel('Magic'), ownedRune) ?? hauntedMineAirShort(baseLevel('Magic'), ownedRune)
                    : undefined;
                const kit = own ?? { runes: [{ id: cast.rune, count: cast.count }], air: cast.air };
                console.log(`QUEST_SWEEP_HAUNTED_CAST ${JSON.stringify({ rune: kit.runes[0]!.id, count: kit.runes[0]!.count, noShelf: [565, 560].filter(noShelf), ...(own ? { owned: own.runes } : {}) })}`);
                base.delete(565);
                for (const r of kit.runes) base.set(r.id, (base.get(r.id) ?? 0) + r.count);
                base.set(556, own ? own.air : Math.max(base.get(556) ?? 0, cast.air));
            }
            if (quest === 'horror') {
                const qFlags = questFlags(s.client);
                const crestDone = qFlags?.find((f) => f.name === QUEST_NAMES.crest)?.state === 'complete';
                const watchtowerDone = qFlags?.find((f) => f.name === QUEST_NAMES.itwatchtower)?.state === 'complete';
                const liveServer = !!s.lifecycle?.server && !isLocalServer(s.lifecycle.server);
                // A cast rune whose every seller the shop memory marks drained (sweep-travel.ts drainedSellersWait) counts
                // as an empty shelf: live, the death shelves of Betty, the Magic Guild and Aubury read 0 while the Magic
                // Guild sold chaos (plan-45 `bought 0 of 9 Death rune from 3 sellers`, then 40 chaos at the guild).
                const castCount = [565, 560, 562, 558].map((id) => base.get(id)).find((n) => n !== undefined) ?? 1;
                const drainedCast = [565, 560].filter((id) => castShelfEmpty(account, id, castCount, here()));
                if (drainedCast.length) console.log(`QUEST_SWEEP_CAST_DRAINED ${JSON.stringify({ quest, runes: drainedCast })}`);
                base = resolveHorrorCastRunes(base, ownedAll, baseLevel('Magic'), {
                    liveServer,
                    emptyShops: new Set([...empty, ...drainedCast]),
                    reserveDeaths: (crestDone ? 0 : 24) + (watchtowerDone ? 0 : 1),
                    coins: countItems(pack(), COINS) + countItems(rows(), COINS),
                });
            }
            wornKit = wornKitPlan(quest, castStaff(rows(), true), pack(), rows(), s.sdk.getEquipment(), fireKit(rows()), baseLevel('Attack'));
            need = withJungleChainBread(wornKit.need, quest, process.env.QUEST_CHAIN_NEXT, baseLevel('Hitpoints'), pack(), rows());
            const rollStocked = (npcId: number, id: number) => {
                const title = sellersByDistance(catalogItem(id)!.debugname, here()).find((x) => x.npcId === npcId)?.title;
                return !shopKnownEmpty(account, title, id) && !shelfCamped(account, title, id);
            };
            need = rollKit(quest, need, (id) => countItems(pack(), id) + countItems(rows(), id), baseLevel, rollStocked);
            const questNeed = need;
            const emptied = emptySteps(need, pack(), rows());
            if (emptied.steps.length) need = emptied.need;
            const p = plan(need, pack(), rows());
            if (zombiequeenRawMeals) {
                for (const [id, count] of zombiequeenRawMeals) food.set(id, count);
                dropSpareMeals(food, 'zombiequeen', baseLevel('Hitpoints'), pack(), rows(), need, p.withdraw);
            }
            const meal = mealPlan(food, pack(), rows(), p.withdraw, need);
            p.withdraw.push(...meal);
            const counted = fightMealsShort(fight, pack(), p.withdraw, need);
            const fightShort = quest === 'hauntedmine' && !treusDead ? treusMealsShort(counted, baseLevel('Hitpoints'), [...pack(), ...p.withdraw]) : counted;
            if (fightShort) {
                if (viewRows) {
                    dropView('food short');
                    continue bankPass;
                }
                console.log(`QUEST_SWEEP_FOOD_SHORT ${JSON.stringify({ quest, meals: fight, short: fightShort })}`);
                await s.bot.closeBank();
                return fail(`food short: ${fight} meals for the fight, ${fightShort} short`);
            }
            for (const id of QUEST_KEEP[quest] ?? []) {
                if (id === 2957 && (countItems(pack(), 2958) > 0 || countItems(rows(), 2958) > 0)) continue;
                if (countItems(pack(), id) === 0 && countItems(rows(), id) > 0 && !p.withdraw.some((w) => w.id === id)) {
                    p.withdraw.push({ id, count: 1 });
                }
            }
            const stacks = (id: number) => !!(s.client as { objType?: (id: number) => { stackable: boolean } }).objType?.(id)?.stackable;
            for (const id of heldMissing()) {
                if (countItems(rows(), id) > 0 && !p.withdraw.some((w) => w.id === id)) p.withdraw.push({ id, count: stacks(id) ? countItems(rows(), id) : Math.min(held.filter((h) => h === id).length, countItems(rows(), id)) });
            }
            if (held.length) console.log(`QUEST_SWEEP_HELD ${JSON.stringify({ held, missing: heldMissing(), banked: heldMissing().filter((id) => countItems(rows(), id) > 0) })}`);
            if (seekGhostSkull && retainedGhostBankSkull(ghostState(), pack(), s.sdk.getEquipment(), rows())) p.withdraw.push({ id: 553, count: 1 });
            const flags = questFlags(s.client);
            // With a count, a seller whose last seen shelf was short of it (shelfShortSinceSeen) goes after the others: live
            // IronKilt plan-70 planned 44 chaos from Aubury and Betty, both seen at 0 chaos, before the Magic Guild.
            const rankedMeta = (d: string, at: Tile, count?: number) => {
                if (empty.has(itemIdOf(d) ?? -1)) return [];
                const id = itemIdOf(d);
                const stocked = (n: { title?: string }) => (id === undefined ? 1 : sellerStockChance(account, n.title, id));
                const list = sellersByTravel(sellersByDistance(d, at), at, preset.position, accountOf(s), stocked)
                    .filter((n) => !sellerLocked(n.npcId, flags));
                const short = (n: (typeof list)[number]) => count !== undefined && id !== undefined && shelfShortSinceSeen(account, n.title, id, count, n.restockTicks);
                return [...list.filter((n) => !short(n)), ...list.filter(short)]
                    .map((n) => ({ npc: n.npc, npcId: n.npcId, tile: n.tile, title: n.title, stock: n.stock, short: short(n) }));
            };
            const ranked = (d: string, at: Tile, count?: number) => rankedMeta(d, at, count);
            const shops = (items: readonly Item[]) =>
                shopPlan(items, here(), catalogItem, (d, at, count) => ranked(d, at, count)[0] ?? null, ranked, (d, seller, cost) => keeperUnitPrice(seller.npc, seller.tile, d, cost));
            const sellerAt = (id: number) => {
                const it = catalogItem(id);
                const n = it && id !== COINS ? ranked(it.debugname, here())[0] : null;
                return n ? travelDistance(here(), n.tile) : Infinity;
            };
            const stockAt = (id: number) => {
                const it = catalogItem(id);
                return it && id !== COINS ? shopStockChance(account, ranked(it.debugname, here())[0]?.title, id) : 0;
            };
            const liveAt = (id: number) => {
                const it = catalogItem(id);
                return it && id !== COINS ? sellerStockChance(account, ranked(it.debugname, here())[0]?.title, id) : 1;
            };
            const worn = (): Item[] => s.sdk.getEquipment().map((i: any) => ({ id: i.id, count: i.count }));
            const owned = [...pack(), ...rows(), ...worn()];
            const kit = rangedKit(owned, skill('Ranged'));
            const mkit = magicKit(owned, skill('Magic'), undefined, (id) => sellerAt(id) < Infinity);
            const seen = (ids: readonly number[]) => Object.fromEntries(ids.filter((id) => owned.some((i) => i.id === id)).map((id) => [id, countItems(owned, id)]));
            console.log(
                `QUEST_SWEEP_KIT ${JSON.stringify({ kit, mkit, bows: seen(BOWS), arrows: seen(ARROWS), bank: rows().length, pack: pack().length, worn: worn().length, ranged: skill('Ranged'), magic: skill('Magic'), attack: skill('Attack'), strength: skill('Strength') })}`,
            );
            const titles = (id: number) => {
                const it = catalogItem(id);
                return it && id !== COINS ? ranked(it.debugname, here()).flatMap((n) => (n.title ? [n.title] : [])) : [];
            };
            const knownEmpty = (id: number) => {
                const it = catalogItem(id);
                return !!it && id !== COINS && shopKnownEmpty(account, ranked(it.debugname, here())[0]?.title, id);
            };
            const atStart = (id: number) => {
                const it = catalogItem(id);
                // The seller that the shop plan buys from (the first ranked from here) stands at the quest start.
                const n = it && id !== COINS ? ranked(it.debugname, here())[0] : undefined;
                return !!n && n.tile.level === preset.position.level && travelDistance(n.tile, preset.position as Tile) <= startShopReach(quest);
            };
            const gatherWith = (magic: number, missing: readonly Item[] = p.missing) => {
                const plan = (sell: (id: number) => number) => {
                    const g = questGatherPlan(quest, missing, here(), gatherSeller(sell, process.env, stockAt, knownEmpty, liveAt), undefined, skill('Attack'), kit ? skill('Ranged') : 1, undefined, magic, skill('Strength'), skill);
                    const need257 = g.gathers.find((step) => step.id === 257 && step.how === 'identify');
                    if (need257) {
                        const owned257 = countItems(pack(), 257) + countItems(rows(), 257);
                        const owned207 = countItems(pack(), 207) + countItems(rows(), 207);
                        if (owned257 >= need257.count) {
                            g.gathers = g.gathers.filter((step) => step.id !== 257 && step.id !== 207);
                            g.still.push({ id: 257, count: need257.count });
                        } else if (owned207 > 0) {
                            g.gathers = g.gathers.filter((step) => !(step.id === 207 && step.how === 'kill'));
                            if (!g.tools.some((t) => t.id === 207)) g.tools.push({ id: 207, count: Math.min(need257.count, owned207) });
                        }
                    }
                    return g;
                };
                return plan(visitedShopSeller(plan(sellerAt).still, titles, sellerAt, atStart));
            };
            let gather = gatherWith(mkit ? skill('Magic') : 1);
            // Kills take melee when the strike's runes would cost more coins than the account owns: Fire Strike for Demon
            // Slayer's 25 chicken bones is 47 casts at Magic 13 (about 2,600 coins of runes at 56 a cast), more than the 621
            // a strict account held.
            if (mkit && gather.gathers.some((g) => g.kit === 'magic')) {
                const casts = gather.gathers.filter((g) => g.kit === 'magic').reduce((n, g) => n + castsFor(g.id, g.count, mkit.maxhit, skill('Magic')), 0);
                const cost = Object.entries(mkit.runes).reduce((n, [id, per]) => n + Math.max(0, per * casts - countItems(owned, Number(id))) * (catalogItem(Number(id))?.cost ?? 0), 0);
                const melee = gatherWith(1);
                if (cost > countItems(owned, COINS) && melee.gathers.every((g) => g.how !== 'kill' || g.kit === undefined)) {
                    console.log(`QUEST_SWEEP_KILL_MELEE ${JSON.stringify({ casts, runeCost: cost, coins: countItems(owned, COINS) })}`);
                    gather = melee;
                }
            }
            const filled = creditFilledInputs(gather, need, pack(), viewRows ? [] : rows(), p.withdraw);
            gather = { ...gather, gathers: filled.gathers, still: filled.still };
            p.withdraw.push(...filled.withdraw);
            let killWeapon = armMeleeKills(gather.gathers, owned, worn(), skill);
            gatherWeapon = killWeapon;
            if (killWeapon !== undefined) gather.tools.push({ id: killWeapon, count: 1 });
            const questArrows = kit && skill('Ranged') > skill('Attack') ? QUEST_ARROWS[quest] ?? 0 : 0;
            if (kit && (gather.gathers.some((g) => g.kit === 'ranged') || questArrows)) {
                gather.tools.push(
                    { id: kit.bow, count: 1 },
                    { id: kit.arrows, count: gather.gathers.filter((g) => g.kit === 'ranged').reduce((n, g) => n + arrowsFor(g.id, g.count), 0) + questArrows },
                );
            }
            const jailerBow = jailerBowKit(quest, owned, skill('Ranged'), skill('Attack'), !!kit);
            if (jailerBow) {
                gather.tools.push({ id: jailerBow.bow, count: 1 }, { id: jailerBow.arrows, count: QUEST_ARROWS[quest]! });
                console.log(`QUEST_SWEEP_JAILER_BOW ${JSON.stringify(jailerBow)}`);
            }
            const questCasts = mkit && !questArrows && skill('Magic') > skill('Attack') ? QUEST_CASTS[quest] ?? 0 : 0;
            if (mkit && (gather.gathers.some((g) => g.kit === 'magic') || questCasts)) {
                const casts = gather.gathers.filter((g) => g.kit === 'magic').reduce((n, g) => n + castsFor(g.id, g.count, mkit.maxhit, skill('Magic')), 0) + questCasts;
                if (mkit.staff !== undefined) gather.tools.push({ id: mkit.staff, count: 1 });
                for (const [id, n] of Object.entries(mkit.runes)) gather.tools.push({ id: Number(id), count: n * casts });
            }
            if (quest === 'scorpion' && !questArrows && !questCasts) {
                const weapon = fireMeleeWeapon(owned, skill);
                if (weapon !== undefined) gather.tools.push({ id: weapon, count: 1 });
            }
            const tbwtLate = quest === 'tbwt' ? tbwtLateTools((s as { questFrom?: number }).questFrom ?? 0, (id) => countItems(owned, id)) : undefined;
            const tbwtBones = !!tbwtLate && tbwtLost((s as { questFrom?: number }).questFrom ?? 0, (id) => countItems(owned, id)).bones;
            if (tbwtLate) gather.tools.push(...tbwtLate.map((id) => ({ id, count: 1 })));
            if (tbwtBones || (!tbwtLate && quest === 'tbwt' && (s as { questFrom?: number }).questFrom !== 4)) {
                if (!tbwtLate && countItems(owned, 3162) === 0) gather.tools.push({ id: 946, count: 1 });
                if (countItems(owned, 3127) === 0) gather.tools.push({ id: 590, count: 1 });
                if (tbwtBones ? countItems(owned, 3125) + countItems(owned, 3127) === 0 : countItems(owned, 3125) === 0 || tbwtOwnedSpear(owned) === undefined) {
                    const weapon = fireMeleeWeapon(owned, skill);
                    if (weapon !== undefined) gather.tools.push({ id: weapon, count: 1 });
                    if (!tbwtMelee(owned)) {
                        gather.tools.push({ id: 562, count: 60 }, { id: 558, count: 150 }, { id: 556, count: 400 });
                        gather.tools.push(countItems(owned, 1387) > 0 ? { id: 1387, count: 1 } : { id: 554, count: 300 });
                    }
                }
            }
            const training = questSkillTraining(quest, skill);
            if (training) gather.tools.push(...training.tools);
            // Bring owned knife + 1 normal log for 3-tick mining reset when pack space permits. One or two ores take one or
            // two rolls, and the cut log is then missed by a later step.
            if (gather.gathers.some((g) => g.how === 'mine' && g.count > 2) && gather.tools.length <= 16) {
                const ownedToolCount = (id: number) => countItems(pack(), id) + countItems(rows(), id);
                if (ownedToolCount(946) > 0 && ownedToolCount(1511) > 0) {
                    if (!gather.tools.some((t) => t.id === 946)) gather.tools.push({ id: 946, count: 1 });
                    if (!gather.tools.some((t) => t.id === 1511)) gather.tools.push({ id: 1511, count: 1 });
                }
            }
            const tools = toolPlan(gather.tools, need, pack(), worn(), rows(), p.withdraw, killWeapon);
            p.withdraw.push(...tools.withdraw);
            const manorFood = manorFoodNeed(quest, p.missing);
            const manorPoison = manorPoisonNeed(quest, p.missing);
            const heckelDust = heckelDustNeed(quest, p.missing);
            const rawStill = coalesceItems(groundShopNeeds(quest, gather.still).filter((m) => !(manorFood && m.id === MANOR_FOOD.id) && !(manorPoison && m.id === MANOR_POISON.id)));
            const pMissingIds = new Set(p.missing.map((m) => m.id));
            const subStill = rawStill.filter((m) => !pMissingIds.has(m.id));
            const stillPlan = subStill.length ? toolPlan(subStill, need, pack(), worn(), rows(), p.withdraw) : { withdraw: [], missing: [] };
            p.withdraw.push(...stillPlan.withdraw);
            const shopNeeds = [...rawStill.filter((m) => pMissingIds.has(m.id)), ...stillPlan.missing];
            gather.gathers = leaveToManorTrip(gather.gathers, manorFood, manorPoison);
            const toolIds = new Set([...gather.tools, ...subStill].map((t) => t.id));
            const inputs = creditSpawnInputs(gather.gathers, need, pack(), viewRows ? [] : rows(), p.withdraw);
            gather.gathers = inputs.remaining;
            p.withdraw.push(...inputs.withdraw);
            for (const id of [...inputs.keep, ...filled.keep]) toolIds.add(id);
            const combinedShopNeeds = mergeShopAndToolMissing(shopNeeds, tools.missing, pMissingIds);
            let shop = shops(combinedShopNeeds);
            const instead = pickInstead(shop.buys, here(), preset.position);
            if (instead.picks.length) {
                console.log(`QUEST_SWEEP_PICK_INSTEAD ${JSON.stringify(instead.picks)}`);
                gather.gathers.unshift(...instead.picks.map((i) => ({ id: i.id, count: i.count, how: 'pick' as const })));
                shop = shops(combinedShopNeeds.filter((i) => !instead.picks.some((p) => p.id === i.id)));
            }
            const pMissingById = new Map(p.missing.map((m) => [m.id, m.count]));
            const consumable = new Set(tools.missing.filter((t) => STACKS.has(t.id)).map((t) => t.id));
            for (const b of shop.buys) if (consumable.has(b.id)) b.atLeast = Math.max(pMissingById.get(b.id) ?? 0, Math.ceil(b.count * 0.9));
            if (gather.gathers.length) console.log(`QUEST_SWEEP_GATHER_PLAN ${JSON.stringify(gather)}`);
            const poor = coinSpawnShort(gather.gathers, countItems(pack(), COINS) + countItems(rows(), COINS), shop.coins);
            if (poor) {
                if (viewRows) {
                    dropView('coins short');
                    continue bankPass;
                }
                await s.bot.closeBank();
                return fail(poor);
            }
            if (shop.unsold.length) {
                if (viewRows) {
                    dropView('unsold');
                    continue bankPass;
                }
                await s.bot.closeBank();
                return fail('missing ' + shop.unsold.map((i) => `${i.id}:${i.count}`).join(',') + (shop.buys.length ? ' (unsold; others in shops)' : ''));
            }
            const sweepAcct = accountOf(s);
            const shopMargin = shop.coins - shop.floor;
            const gatherFare = gather.gathers.length > 0 ? BOAT_FARES : 0;
            shop.coins +=
                gather.coins +
                (heckelDust ? HECKEL_DUST.coins : 0) +
                fares(
                    here(),
                    [...shop.buys.map((b) => b.tile), preset.position, ...gather.gathers.flatMap((g) => (g.how === 'npc' && NPC_SOURCES[g.id] ? [NPC_SOURCES[g.id]!.tile] : []))],
                    sweepAcct,
                    quest === 'scorpion' ? shop.buys : [],
                ) +
                gatherFare +
                spareCoins() +
                jungleFare(quest, here(), preset.position) +
                (quest === 'itgronigen' && eastOfPass(here(), sweepAcct) ? BOAT_FARES : 0) +
                teleportWalkFare(quest, baseLevel('Magic'), countItems(pack(), 563) + countItems(rows(), 563));
            const hubShop = prestageSharedHubItems(
                quest,
                upcomingQuests,
                here(),
                shop.buys,
                pack(),
                rows(),
                Math.max(0, countItems(rows(), COINS) - shop.coins - (p.withdraw.find((w) => w.id === COINS)?.count ?? 0)),
                skill,
            );
            shop.buys = hubShop.buys;
            shop.coins += hubShop.extraCoins;
            const routeShop = prestageRouteBuys({
                currentQuest: quest,
                next: upcomingQuests[0],
                start: preset.position as Tile,
                buys: shop.buys,
                currentNeed: need,
                pack: pack(),
                bank: rows(),
                freeSlots: 28 - pack().length - QUEST_PICKUP_SLOTS - slotsFor([...p.withdraw, ...shop.buys, ...gatherSlotRows(gather.gathers, shop.buys, p.withdraw, pack()), ...(QUEST_PICKUPS[quest] ?? [])], pack()),
                coins: Math.max(0, countItems(rows(), COINS) - shop.coins - (p.withdraw.find((w) => w.id === COINS)?.count ?? 0)),
                sellers: (id, at) => {
                    const it = catalogItem(id);
                    return it ? ranked(it.debugname, at) : [];
                },
                hitpoints: baseLevel('Hitpoints'),
            });
            if (routeShop.buys.length) {
                console.log(`QUEST_SWEEP_ROUTE_PRESTAGE ${JSON.stringify({ quest, next: upcomingQuests[0], buys: routeShop.buys.map((b) => ({ id: b.id, count: b.count, npc: b.npc })) })}`);
                shop.buys.push(...routeShop.buys);
                shop.coins += routeShop.extraCoins;
            }
            const chainFight = fight || (jungle ? fightMeals('zombiequeen', baseLevel('Hitpoints')) : 0);
            // The food plan of Shilo Village counts the heal, so it can want more small meals than the fight count.
            const chainMeals = chainMealSurplus(pack(), need, fight, chainFight && Math.max(chainFight, sumCounts([...food].filter(([id]) => isMeal(id)).map(([, count]) => ({ count })))));
            const chainMealSlots = sumCounts(chainMeals);
            const vialTradeable = (id: number) => (catalogItem(id) as { tradeable?: boolean } | undefined)?.tradeable;
            const vialJournal = questFlags(s.client)?.find((f) => f.name === QUEST_NAMES[quest])?.state;
            const vialLeftover = (id: number) => vialJournal === 'not started' && !need.has(id) && !toolIds.has(id) && !(QUEST_KEEP[quest] ?? []).includes(id) && vialTradeable(id) === false;
            const vialKeep = (id: number) => need.has(id) || held.includes(id) || toolIds.has(id) || keepsItem(quest, id, vialTradeable, shop.coins) || keepsFightMeal(chainFight, id);
            const vialStays = staysCount(pack(), (id) => vialKeep(id) && !vialLeftover(id)) - chainMealSlots;
            const vials = laterVialBuys({
                quest, wanted: process.env.QUEST_LATER_VIALS === '1', buys: shop.buys, pack: pack(), bank: rows(),
                freeSlots: 28 - vialStays - QUEST_PICKUP_SLOTS - slotsFor([...p.withdraw, ...shop.buys, ...gatherSlotRows(gather.gathers, shop.buys, p.withdraw, pack()), ...(QUEST_PICKUPS[quest] ?? [])], pack()),
                coins: Math.max(0, countItems(pack(), COINS) + countItems(rows(), COINS) - shop.coins - (need.get(COINS) ?? 0)),
                merlinWaits: questFlags(s.client)?.find((f) => f.name === QUEST_NAMES.merlin)?.state === 'not started',
            });
            if (vials.buys.length) {
                console.log(`QUEST_SWEEP_LATER_VIALS ${JSON.stringify(vials.buys.map((b) => ({ id: b.id, count: b.count, npc: b.npc })))}`);
                shop.buys.push(...vials.buys);
                shop.coins += vials.extraCoins;
            }
            const rolls = rollShopBuys({
                quest, need, level: baseLevel, stocked: rollStocked,
                coins: Math.max(0, countItems(rows(), COINS) - shop.coins - (p.withdraw.find((w) => w.id === COINS)?.count ?? 0)),
            });
            if (rolls.buys.length) {
                console.log(`QUEST_SWEEP_ROLL_BUYS ${JSON.stringify(rolls.buys.map((b) => ({ id: b.id, count: b.count, npc: b.npc })))}`);
                shop.buys.push(...rolls.buys);
                shop.coins += rolls.extraCoins;
            }
            // After the prestage merges, which can raise a count and its atLeast.
            spareBuys(shop.buys, gather.still);
            if (!viewRows && shop.buys.length) {
                const freeFire = countItems(pack(), 554) + countItems(rows(), 554) - ((need.get(554) ?? 0) + (food.get(554) ?? 0));
                const preShopAir = countItems(pack(), 556) + countItems(p.withdraw, 556);
                const freeCoins = Math.max(0, countItems(rows(), COINS) - shop.coins - (p.withdraw.find((w) => w.id === COINS)?.count ?? 0));
                const retargeted = retargetVarrockTeleShop(shop.buys, here(), {
                    magicLevel: baseLevel('Magic'),
                    spendableLaws,
                    hasFire: freeFire >= 1,
                    preShopAir,
                    freeCoins,
                    rankedSellers: (id, count) => {
                        const it = catalogItem(id);
                        return it ? rankedMeta(it.debugname, here(), count) : [];
                    },
                    stockChance: (title, id) => sellerStockChance(account, title, id),
                });
                if (retargeted) {
                    console.log(`QUEST_SWEEP_TELE_SHOP_RETARGET ${JSON.stringify({ quest, to: shop.buys[0]!.npc, tile: shop.buys[0]!.tile, buys: shop.buys.map((b) => b.id) })}`);
                }
            }
            for (const b of shop.buys) {
                const swaps = castSwaps(quest, b.id, need.get(b.id) ?? b.count, baseLevel('Magic'), need);
                if (!swaps.length) continue;
                b.swaps = swaps;
                b.onSwap = (to) => swapNeed(need, b.id, to);
            }
            if (shop.coins) {
                const plannedCoins = p.withdraw.find((w) => w.id === COINS)?.count ?? 0;
                let take = shopCoinTake(shop.coins, countItems(pack(), COINS), plannedCoins, need.get(COINS) ?? 0);
                // Short of the margin but not of the items' values, the sweep takes every coin it owns: a strict account
                // with 748 coins held 98 short of the margin for Prince Ali's 45 fire runes (hosted run 47440606696, seed 9),
                // and a full shop sells at the value or a little above it.
                const floorTake = shopCoinTake(shop.coins - shopMargin - gatherFare, countItems(pack(), COINS), plannedCoins, need.get(COINS) ?? 0);
                if (countItems(rows(), COINS) < take + plannedCoins && countItems(rows(), COINS) >= floorTake + plannedCoins) take = countItems(rows(), COINS) - plannedCoins;
                if (countItems(rows(), COINS) < take + plannedCoins) {
                    if (viewRows) {
                        dropView('coins short');
                        continue bankPass;
                    }
                    console.log(`QUEST_SWEEP_SHOP_SHORT ${JSON.stringify({ buys: shop.buys.map((b) => ({ id: b.id, count: b.count, npc: b.npc, tile: b.tile })), coins: shop.coins, gatherCoins: gather.coins, hubExtra: hubShop.extraCoins })}`);
                    // The bank coins are read before the close: a closed bank reads as no rows.
                    const bankCoins = countItems(rows(), COINS);
                    await s.bot.closeBank();
                    return fail(
                        `missing ${COINS}:${shortCoins(take, floorTake, shop.buys.length + (heckelDust ? 1 : 0))} to buy ${[...shop.buys.map((b) => b.id), ...(heckelDust ? [1975] : [])].join(',')} (pack ${countItems(pack(), COINS)}, bank ${bankCoins}, planned ${plannedCoins}, shop ${shop.coins})` +
                            (shop.buys.some((b) => wornKit.wear.some((i) => i.required && i.id === b.id)) ? ' (required worn kit unavailable)' : ''),
                    );
                }
                const free = Math.max(0, countItems(pack(), COINS) + plannedCoins - (need.get(COINS) ?? 0));
                take = lowShelfTake(shop.buys.map((b) => ({ count: b.count, cost: catalogItem(b.id)?.cost ?? 0 })), take, free, plannedCoins, countItems(rows(), COINS));
                if (take > 0) {
                    const c = p.withdraw.find((w) => w.id === COINS);
                    if (c) c.count += take;
                    else p.withdraw.push({ id: COINS, count: take });
                }
                console.log(`QUEST_SWEEP_SHOP_PLAN ${JSON.stringify({ buys: shop.buys, coins: shop.coins })}`);
            }
            // Before the teleport plan of the way there: that plan took the last law, and it then counted as the one for the way out.
            let hauntedExitDepositCoins = false;
            let hauntedExitDepositMeal: { id: number; count: number } | undefined;
            const exitLaws = () => exitSpendableLaws({
                owned: countItems(pack(), 563) + countItems(rows(), 563),
                exitLaws: reservedUpcomingExitLaws(upcomingQuests, baseLevel('Magic')),
                // The kept laws are for Legends' Quest: a run that has done it spends the last one here.
                legendsDone: questFlags(s.client)?.find((f) => f.name === 'Legends Quest')?.state === 'complete',
            });
            if (quest === 'hauntedmine' && !viewRows) {
                const exitTele = hauntedMineExitTelePlan({
                    magicLevel: baseLevel('Magic'),
                    spendableLaws: exitLaws(),
                    pack: pack(),
                    bank: rows(),
                    worn: worn(),
                    withdraw: p.withdraw,
                    need,
                    shopCoins: shop.coins,
                });
                if (exitTele.addLaw) {
                    if (exitTele.cutMeal !== undefined) {
                        const at = p.withdraw.findIndex((w) => w.id === exitTele.cutMeal && w.count >= exitTele.cutCount!);
                        if (exitTele.depositCount) hauntedExitDepositMeal = { id: exitTele.cutMeal, count: exitTele.depositCount };
                        if (at >= 0) p.withdraw[at] = { ...p.withdraw[at]!, count: p.withdraw[at]!.count - exitTele.cutCount! };
                        if (p.withdraw[at]?.count === 0) p.withdraw.splice(at, 1);
                        const wanted = need.get(exitTele.cutMeal);
                        if (wanted !== undefined) need.set(exitTele.cutMeal, Math.max(0, wanted - exitTele.cutCount! - (exitTele.depositCount ?? 0)));
                    }
                    p.withdraw.push({ id: 563, count: 1 });
                    need.set(563, Math.max(need.get(563) ?? 0, 1));
                    hauntedExitDepositCoins = exitTele.depositCoins;
                    console.log(`QUEST_SWEEP_HAUNTED_EXIT_TELE ${JSON.stringify(exitTele)}`);
                }
            }
            const fenkReserve = quest === 'fenk' ? fenkRuneHolds(baseLevel('Magic')) : undefined;
            const teleHolds = withNextKitHolds(parsePackKeep(process.env.QUEST_SWEEP_NEXT_KIT), pack(), rows(),
                fenkReserve ?? new Map(reserveLaws > 0 ? [[563, reserveLaws]] : []));
            const bankForTele = teleHolds.size ? rows().map(r => ({ id: r.id, count: Math.max(0, r.count - (teleHolds.get(r.id) ?? 0)) })) : rows();
            const transportsForStops = world.offThread ? loadTransports() : (world.navigationGraph?.().transports ?? loadTransports());
            const teleStart = here();
            const teleDest = preset.position as Tile;
            const teleGatherTiles = gather.gathers.map((g) => gatherTourTiles(g, [teleStart, teleDest], skill));
            const stageStops = collectStageStops(
                teleStart,
                teleDest,
                shop.buys,
                gather.gathers,
                teleGatherTiles,
                transportsForStops,
                stageTourInputs(gather.gathers, toolIds),
                {
                    allowTour: !heckelDust && !manorFood && !manorPoison && quest !== 'scorpion',
                    allowPreGather: !manorFood && !manorPoison && quest !== 'scorpion',
                    extraPreTiles: heckelDust ? [HECKEL_DUST.ground] : [],
                    gliderUnlocked: questFlags(s.client)?.find((f) => f.name === 'The Grand Tree')?.state === 'complete',
                },
            );
            const runeNameOf = (id: number) => catalogItem(id)?.debugname;
            const firstShopStop = shop.buys.length ? shop.buys[0]!.tile : undefined;
            const preShopLegShort = !!firstShopStop && firstShopStop.level === 0 && firstShopStop.z < UNDERGROUND && cheb(teleStart, firstShopStop) <= 100;
            const teleRunes = (plannedWithdraw: readonly Item[] = p.withdraw) => {
                const baseBudget = spendableTeleBudget(sweepAcct, bankForTele, plannedWithdraw, pack(), need, food, runeNameOf);
                const budget = viewRows
                    ? baseBudget
                    : shopBackedTeleBudget(baseBudget, shop.buys, pack(), plannedWithdraw, runeNameOf, preShopLegShort);
                return planStageTeleportRunes(world, teleStart, stageStops, teleportPlanTile(teleDest), budget.acct, budget.bank, runeNameOf, itemIdOf, undefined, undefined, Boolean(viewRows));
            };
            // The bank-view pass only decides whether to walk to a bank, and any bank work replans at the open bank, rune
            // plan included. So the view pass asks for the rune plan only when nothing else takes it to the bank: live
            // IronKilt stood 12.3 s and 6.0 s at the view for a rune plan that the open bank made again (troll chain).
            const inMorytaniaOnly = stayInMorytania && !!st()?.player && inMorytania(st()!.player!) && stageStops.length === 0 && isMorytaniaTile(teleDest);
            const tele = viewRows || inMorytaniaOnly ? [] : await teleRunes();
            const shopTelePlan = applyShopBackedTeleAdds(
                tele,
                p.withdraw,
                shop.buys,
                pack(),
                bankForTele,
                need,
                food,
                rows(),
                (id) => 7 * Math.max(1, catalogItem(id)?.cost ?? 4),
            );
            const teleAdds = shopTelePlan.bankAdds;
            const shopTeleAdds = shopTelePlan.shopAdds;
            const shopTeleCoins = shopTelePlan.extraCoins;
            if (shopTeleCoins > 0) shop.coins += shopTeleCoins;
            if (tele.length) console.log(`QUEST_SWEEP_TELE_RUNES ${JSON.stringify({ to: preset.position, runes: tele, ...(shopTeleAdds.length ? { shopAdds: shopTeleAdds } : {}) })}`);
            if (quest === 'mortton') {
                const brew = resumed ? morttonBrewParts(resumed.stage, (id) => countItems(pack(), id), (id) => countItems(rows(), id), morttonOilLost(resumed.stage, (id) => countItems(pack(), id) + countItems(rows(), id))) : [];
                for (const { id, count } of brew) {
                    need.set(id, Math.max(need.get(id) ?? 0, count));
                    if (!countItems(pack(), id) && !p.withdraw.some((w) => w.id === id)) p.withdraw.push({ id, count });
                }
                if (brew.length) console.log(`QUEST_SWEEP_MORTTON_BREW ${JSON.stringify(brew)}`);
                const at = p.withdraw.find((w) => w.id === COINS), withdrawn = at?.count ?? 0;
                const extra = morttonExtraCoins(countItems(pack(), COINS), withdrawn, countItems(rows(), COINS));
                if (extra && at) at.count += extra;
                else if (extra) p.withdraw.push({ id: COINS, count: extra });
            }
            if (quest === 'mortton' && process.env.MORYTANIA_EXIT === '1' && !viewRows) {
                const exit = morytaniaExitRunes({
                    magicLevel: baseLevel('Magic'), pack: pack(), bank: rows(), worn: worn(), withdraw: p.withdraw,
                    leavesFirst: stageStops.some((t) => !isMorytaniaTile(t)),
                    spendableLaws: exitLaws(),
                });
                for (const { id, count } of exit) {
                    const at = p.withdraw.find((w) => w.id === id);
                    if (at) at.count += count;
                    else p.withdraw.push({ id, count });
                    need.set(id, (need.get(id) ?? 0) + count);
                }
                console.log(`QUEST_SWEEP_MORYTANIA_EXIT ${JSON.stringify({ runes: exit })}`);
            }
            const tradeable = (id: number) => (catalogItem(id) as { tradeable?: boolean } | undefined)?.tradeable;
            const hubIds = new Set<number>();
            // `held`: the quest items that a resumed stage still needs. A full pack banked the serums of Shades of Mort'ton.
            const requiredItem = (id: number) => need.has(id) || held.includes(id) || toolIds.has(id) || hubIds.has(id) || keepsItem(quest, id, tradeable, shop.coins);
            const keep = (id: number) => requiredItem(id) || keepsFightMeal(chainFight, id);
            const journal = questFlags(s.client)?.find((f) => f.name === QUEST_NAMES[quest])?.state;
            const leftover = (id: number) => questLeftover(quest, id, { journal, wanted: (x) => need.has(x) || toolIds.has(x), held, tradeable });
            const staysNow = () => staysCount(pack(), (id) => keep(id) && !leftover(id)) - chainMealSlots;
            let stays = staysNow();
            const extraSupplyItems = [
                ...shop.buys.map((b) => ({ id: b.id, count: b.count })),
                ...gather.gathers.map((g) => ({ id: g.id, count: g.count })),
                ...(manorFood ? [{ id: MANOR_FOOD.id, count: 1 }] : []),
                ...(manorPoison ? [{ id: MANOR_POISON.id, count: 1 }] : []),
                ...(heckelDust ? [{ id: 1975, count: 1 }] : []),
                ...(QUEST_PICKUPS[quest] ?? []),
                ...(training?.pickups ?? []),
            ];
            const requiredSlots = () => slotNeed(slotsFor([...p.withdraw, ...extraSupplyItems], pack()), stays, quest);
            let curSlots = requiredSlots();
            let lowFoodFiller = false;
            if ((quest === 'upass' || quest === 'horror') && 28 - stays - curSlots > 1) {
                const highIds = mealIds().filter((id) => (questFoodDefinitions().get(id)?.heal ?? 0) >= 12);
                const highMeals = highIds.reduce((n, id) => n + countItems(pack(), id) + countItems(rows(), id), 0);
                const minHighMeals = quest === 'upass' ? 14 : 12;
                if (highMeals < minHighMeals) {
                    lowFoodFiller = true;
                    let wantExtra = Math.min(10, Math.max(0, 28 - stays - curSlots - 1));
                    for (const mid of mealIds().filter((id) => !highIds.includes(id))) {
                        if (wantExtra <= 0) break;
                        const planned = p.withdraw.find((w) => w.id === mid)?.count ?? 0;
                        const avail = countItems(rows(), mid) - planned;
                        if (avail <= 0) continue;
                        const take = Math.min(wantExtra, avail);
                        const w = p.withdraw.find((x) => x.id === mid);
                        if (w) w.count += take;
                        else p.withdraw.push({ id: mid, count: take });
                        wantExtra -= take;
                    }
                    curSlots = requiredSlots();
                }
            }
            if (quest === 'hauntedmine' && !treusDead) {
                const left = rows().map((r) => ({ id: r.id, count: r.count - countItems(p.withdraw, r.id) }));
                const extra = treusTopUp(baseLevel('Hitpoints'), [...pack(), ...p.withdraw], left, 28 - stays - curSlots - QUEST_PICKUP_SLOTS, TREUS_LONG_DAMAGE);
                for (const food of extra) {
                    const w = p.withdraw.find((x) => x.id === food.id);
                    if (w) w.count += food.count;
                    else p.withdraw.push(food);
                }
                if (extra.length) {
                    console.log(`QUEST_SWEEP_TREUS_FOOD ${JSON.stringify({ added: extra, slots: 28 - stays - curSlots })}`);
                    curSlots = requiredSlots();
                }
            }
            if (quest === 'chompybird') {
                const fw = p.withdraw.find((w) => w.id === 314);
                const fExtra = countItems(rows(), 314) - (fw?.count ?? 0);
                if (fw && fExtra > 0) fw.count += Math.min(fExtra, 200 - fw.count);
            }
            const hubBank = lowFoodFiller ? [] : prestageBankHubItems(quest, upcomingQuests, here(), pack(), rows(), p.withdraw, 28 - stays - curSlots - passingSlots(quest, questFlags(s.client), { pack: pack(), bank: rows() }), baseLevel('Magic'));
            if (hubBank.length) {
                for (const item of hubBank) {
                    hubIds.add(item.id);
                    const at = p.withdraw.findIndex(w => w.id === item.id);
                    if (at < 0) p.withdraw.push(item);
                    else p.withdraw[at] = { ...p.withdraw[at]!, count: withdrawMore(p.withdraw[at]!.count, item.count, countItems(rows(), item.id)) };
                }
                console.log(`QUEST_SWEEP_HUB_PRESTAGE ${JSON.stringify({ quest, upcoming: upcomingQuests.slice(0, 4), items: hubBank })}`);
            }
            const { items: nextKit, held: heldKit } = nextStepKit(parsePackKeep(process.env.QUEST_SWEEP_NEXT_KIT), pack(), rows(), p.withdraw, 28 - stays - requiredSlots(), (id) => keep(id) && !leftover(id));
            for (const id of heldKit) hubIds.add(id);
            if (heldKit.length) stays = staysNow();
            for (const item of nextKit) {
                hubIds.add(item.id);
                const at = p.withdraw.findIndex(w => w.id === item.id);
                if (at < 0) p.withdraw.push(item);
                else p.withdraw[at] = { ...p.withdraw[at]!, count: p.withdraw[at]!.count + item.count };
            }
            if (process.env.QUEST_SWEEP_NEXT_KIT) console.log(`QUEST_SWEEP_NEXT_KIT ${JSON.stringify({ quest, items: nextKit, held: heldKit })}`);
            const passing = passingWithdraw(quest, questFlags(s.client), { pack: pack(), bank: rows(), free: 28 - stays - requiredSlots() });
            if (passing.length) {
                for (const item of passing) {
                    hubIds.add(item.id);
                    const at = p.withdraw.findIndex(w => w.id === item.id);
                    if (at < 0) p.withdraw.push(item);
                    else p.withdraw[at] = { ...p.withdraw[at]!, count: withdrawMore(p.withdraw[at]!.count, item.count, countItems(rows(), item.id)) };
                }
                console.log(`QUEST_SWEEP_PASSING_KIT ${JSON.stringify({ quest, items: passing })}`);
            }
            const slots = hubBank.length || nextKit.length || heldKit.length || passing.length ? requiredSlots() : curSlots;
            const planDeposits = [...chainMeals, ...depositPlan(pack(), slots - chainMealSlots, keep, leftover, quest === 'horror')];
            // depositPlan deposits only to make room; a later deposit (cakes, death runes) is work of its own.
            const roomDeposits = planDeposits.length;
            const extraCakes = dragonCakeDeposit(quest, pack());
            if (extraCakes && !planDeposits.some(d => d.id === 1891)) planDeposits.push({ id: 1891, count: extraCakes });
            for (const { id } of pack()) if (bankWeapons.includes(id) && !planDeposits.some((d) => d.id === id)) planDeposits.push({ id, count: -1 });
            lakeVisit = karamjaVisit(quest, upcomingQuests, [...pack(), ...rows()]);
            if (lakeVisit) {
                for (const d of lakeDeposits(pack(), (id) => keep(id) || p.withdraw.some((w) => w.id === id))) if (!planDeposits.some((x) => x.id === d.id)) planDeposits.push(d);
            }
            if (quest === 'horror' && !need.has(560) && pack().some((i) => i.id === 560) && !planDeposits.some((d) => d.id === 560)) {
                planDeposits.push({ id: 560, count: -1 });
            }
            if (hauntedExitDepositCoins && !planDeposits.some((d) => d.id === COINS)) {
                planDeposits.push({ id: COINS, count: -1 });
            }
            const exitMeal = hauntedExitDepositMeal;
            if (exitMeal && !planDeposits.some((d) => d.id === exitMeal.id)) planDeposits.push(exitMeal);
            const inputRows = () => [
                ...p.withdraw,
                ...shop.buys,
                ...gatherSlotRows(gather.gathers, shop.buys, p.withdraw, pack()),
                ...(manorFood ? [{ id: MANOR_FOOD.id, count: 1 }] : []),
                ...(manorPoison ? [{ id: MANOR_POISON.id, count: 1 }] : []),
                ...(heckelDust ? [{ id: 1975, count: 1 }] : []),
            ];
            if (viewRows) {
                // A deposit that only makes room for a withdrawal of the same item is no bank work (netBankPass).
                const net = netBankPass(planDeposits, p.withdraw, pack());
                const planned = p.withdraw;
                p.withdraw = net.withdraw;
                // A deposit that only makes room is no bank work when the pack holds the quest's own pickup slots (questPickupSlots).
                const pickupSlots = planDeposits.length === roomDeposits ? questPickupSlots(quest) : undefined;
                const work = bankPassWork({ deposits: net.deposits, withdraw: p.withdraw, free: 28 - pack().length, required: inputSlots(s, inputRows()), pickupSlots, inputsFirst: inputsLeaveFirst(quest, inputRows()) })
                    ?? (inMorytaniaOnly ? null : ((await teleRuneWork(() => teleRunes(planned), planned, pack(), bankForTele, need, food)) ? 'tele runes' : null))
                    // The view can be older than the bank: only the open bank shows that a quest item is lost, not banked.
                    ?? (resumed && lostItemAsks(resumed.resume, resumed.stage, heldAtEntry, questVarp).some((id) => [...shop.buys, ...gather.gathers].some((i) => i.id === id)) ? 'lost item' : null);
                if (work) p.withdraw = planned;
                else planDeposits.length = 0;
                if (work) {
                    console.log(`QUEST_SWEEP_BANK_WORK ${JSON.stringify({ quest, work, deposits: net.deposits, withdraw: net.withdraw, free: 28 - pack().length, required: inputSlots(s, inputRows()), pickupSlots })}`);
                    const beside = besideTaken ? [] : besideGathers(gather.gathers, teleGatherTiles, here(), nearestBanks(here(), accountOf(s))[0], 28 - pack().length);
                    if (beside.length) {
                        besideTaken = true;
                        console.log(`QUEST_SWEEP_BESIDE_GATHER ${JSON.stringify({ ids: beside.map((g) => g.id), at: here() })}`);
                        const iron = process.env.IRONMAN_LIVE_STAGE === '1';
                        const why = await gatherItems(s, world, beside, (to) => walkFar(s, world, to, 100, { reserve: stagingReserve(need, food) }), { destination: teleDest, offlineRespawn: iron, offlineTravel: iron });
                        if (why && (parseWaitOffline(why) || why.startsWith('route-service timeout'))) return fail(why);
                        resetPass();
                        continue bankPass;
                    }
                    if (wydinBeforeBank(here(), pack(), shop)) {
                        // Finish a one-stock berry purchase on the next login before leaving the shop.
                        const why = await buyFromShops(s, world, shop.buys, false, undefined, stagingReserve(need, food), preset.position as Tile);
                        if (why) return fail(why);
                    } else if (scorpionShopBeforeBank(quest, here(), pack(), shop)) {
                        // Keep the bank on the Brimhaven exit route. From Jiminua the nearest
                        // straight-line bank is Yanille, south of the boat and the next quest.
                        bankApproach = here();
                        const why = await buyFromShops(s, world, shop.buys, true, undefined, stagingReserve(need, food), preset.position as Tile);
                        console.log(`QUEST_SWEEP_BEFORE_BANK ${JSON.stringify({ quest, at: here(), why, held: countItems(pack(), 175) })}`);
                        // The open bank pass replans from the observed pack, including a missed purchase.
                    }
                    bankOnward = stageStops[0] ?? teleDest;
                    slotsForMeals = mealSlots({ pack: pack(), deposits: net.deposits, required: inputSlots(s, inputRows()) });
                    dropView(work);
                    continue bankPass;
                }
                console.log(`QUEST_SWEEP_BANK_SKIP ${JSON.stringify({ at: here(), buys: shop.buys.map((b) => b.id), gathers: gather.gathers.map((g) => g.id) })}`);
            }
            if (planDeposits.length && hasFastBankDirect(s)) {
                const res = await depositBatchFast(s, planDeposits.map((d) => ({ id: d.id, amount: d.count })), waitBank, { timeoutTicks: 10 });
                for (const d of planDeposits) {
                    console.log(`QUEST_SWEEP_DEPOSIT ${JSON.stringify({ id: d.id, count: d.count, success: res.ok, deposited: res.deposited[d.id] ?? 0, free: 28 - (st()?.inventory?.length ?? 0) })}`);
                }
                if (!res.ok) {
                    if (await retryClosedBank('sweep deposit unobserved')) continue bankPass;
                    return fail('sweep deposit unobserved');
                }
            } else {
                for (const d of planDeposits) {
                    const item = (st()?.inventory ?? []).find((i: any) => i.id === d.id);
                    if (!item) continue;
                    const r: any = await s.bot.depositItem(item, d.count);
                    console.log(`QUEST_SWEEP_DEPOSIT ${JSON.stringify({ id: d.id, count: d.count, success: r?.success, message: r?.message, free: 28 - (st()?.inventory?.length ?? 0) })}`);
                }
            }
            // The plan counted the meals of the pack, and the deposits above can have banked them. QUEST_MEALS is the least number to leave with.
            const least = viewRows ? 0 : Number(process.env.QUEST_MEALS ?? 0), mealId = least > 0 ? [...food.keys()].find(id => isMeal(id)) : undefined;
            if (mealId !== undefined) {
                const banked = countItems(rows(), mealId), had = countItems(pack(), mealId), row = p.withdraw.find((w) => w.id === mealId);
                const count = Math.min(banked, least - had);
                if (count > (row?.count ?? 0)) p.withdraw = [...p.withdraw.filter((w) => w !== row), { id: mealId, count }];
            }
            console.log(`QUEST_SWEEP_BANK_PASS ${JSON.stringify({ withdraw: p.withdraw, slots, free: 28 - pack().length })}`);
            const carryBank = rows();
            const keptStack = (id: number) => keep(id) || inputRows().some((i) => i.id === id);
            const reserve = (trimStacks = false, protect = keep) => {
                const inputs = inputRows();
                return reserveInputSlots(
                    s,
                    inputs,
                    new Set([...need.keys(), ...toolIds, ...inputs.map((i) => i.id), ...pack().map((i) => i.id).filter((id) => (protect(id) && !leftover(id)) || (STACKS.has(id) && !trimStacks))]),
                );
            };
            let capacity = await reserve();
            // A sturdy account (sweep-plan.ts STURDY Hitpoints and Defence) leaves the preset's food in the bank when the
            // quest inputs do not fit with it.
            const foodRows = sturdyFoodTrim(p.withdraw, need, fight, baseLevel('Hitpoints'), baseLevel('Defence'));
            if (capacity?.startsWith('input capacity short') && foodRows.length) {
                p.withdraw = p.withdraw.filter((w) => !foodRows.includes(w));
                console.log(`QUEST_SWEEP_FOOD_TRIM ${JSON.stringify({ quest, left: foodRows })}`);
                capacity = await reserve();
            }
            const spare = capacity?.startsWith('input capacity short') ? spareStacks(pack(), keptStack) : [];
            if (spare.length) {
                console.log(`QUEST_SWEEP_STACK_TRIM ${JSON.stringify({ quest, deposit: spare })}`);
                capacity = await reserve(true);
            }
            // Equip an already-planned unworn weapon/cast staff (e.g. Staff of fire in Horror from the Deep) right after
            // bank close when that single slot is empty, freeing 1 pack slot before trimming optional travel teleports.
            let earlyWeapon: number | undefined;
            if (capacity?.startsWith('input capacity short') && inputSlots(s, inputRows()) === 29 - pack().length
                && inputSlots(s, p.withdraw) <= 28 - pack().length) {
                const wornNow = ((s.sdk.getEquipment() ?? []) as { id: number; slot: number }[]).filter(Boolean);
                const freeEquipCands = [
                    ...(killWeapon !== undefined && !need.has(killWeapon) ? [killWeapon] : []),
                    ...wornKit.wear.map((w) => w.id),
                ];
                for (const cand of freeEquipCands) {
                    if (countItems(p.withdraw, cand) !== 1) continue;
                    const displaced = displacedWornForEarlyWeapon(cand, wornNow);
                    if (displaced !== null && displaced.length === 0) {
                        earlyWeapon = cand;
                        capacity = null;
                        break;
                    }
                }
            }
            if (capacity?.startsWith('input capacity short') && killWeapon !== undefined && !need.has(killWeapon)
                && leaveKillWeapon(gather.gathers, p.withdraw, killWeapon, worn(), skill)) {
                console.log(`QUEST_SWEEP_WEAPON_TRIM ${JSON.stringify({ quest, left: killWeapon })}`);
                killWeapon = gatherWeapon = undefined;
                capacity = await reserve(true);
            }
            // Drop optional travel teleport-rune additions before failing capacity (e.g. Demon Slayer's 28/28 pack
            // adding Air runes for a short Varrock hop) while keeping required quest runes intact.
            if (capacity?.startsWith('input capacity short') && (teleAdds.length || shopTeleAdds.length)) {
                const trimmed = trimTeleRuneAdds(p.withdraw, teleAdds);
                if (shopTeleAdds.length) {
                    trimShopTeleAdds(shop.buys, p.withdraw, shopTeleAdds, shopTeleCoins);
                    shopTeleAdds.length = 0;
                }
                if (trimmed.length || shopTeleCoins > 0) {
                    console.log(`QUEST_SWEEP_TELE_TRIM ${JSON.stringify({ quest, left: trimmed })}`);
                    capacity = await reserve(true);
                }
            }
            const boneRunes = capacity?.startsWith('input capacity short') ? demonRunesForBones(quest, inputRows()) : [];
            if (boneRunes.length) {
                for (const id of boneRunes) need.delete(id);
                p.withdraw = p.withdraw.filter((w) => !boneRunes.includes(w.id));
                console.log(`QUEST_SWEEP_BONE_ROOM ${JSON.stringify({ quest, left: boneRunes })}`);
                capacity = await reserve(true);
            }
            // The weapon is already planned for the kill. Wear it before the first purchase
            // rather than spending an inventory slot needed for the shop's coin stack.
            // If a leftover non-quest weapon/shield (e.g. Staff of fire from a prior stage) occupies
            // the slot, swap-equip killWeapon and bank the displaced item(s) before withdrawing the rest.
            if (capacity?.startsWith('input capacity short') && killWeapon !== undefined && !need.has(killWeapon)
                && countItems(p.withdraw, killWeapon) === 1 && inputSlots(s, inputRows()) === 29 - pack().length) {
                const worn = ((s.sdk.getEquipment() ?? []) as { id: number; slot: number }[]).filter(Boolean);
                const displaced = displacedWornForEarlyWeapon(killWeapon, worn);
                if (displaced !== null && displaced.length === 0 && inputSlots(s, p.withdraw) <= 28 - pack().length) {
                    earlyWeapon = killWeapon;
                    capacity = null;
                } else if (
                    displaced !== null
                    && displaced.every(e => !need.has(e.id) && !keep(e.id))
                    && 28 - pack().length >= 1 + displaced.length
                    && (st()?.bank?.items ?? []).some((i: any) => i.id === killWeapon && i.count > 0)
                ) {
                    const bankWeaponRow = (st()?.bank?.items ?? []).find((i: any) => i.id === killWeapon);
                    const wOk = hasFastBankDirect(s)
                        ? (await withdrawBatchFast(s, [{ id: killWeapon, amount: 1 }], waitBank, { timeoutTicks: 10 })).ok
                        : bankWeaponRow ? (await withdrawFast(s, bankWeaponRow, 1)).success : false;
                    if (wOk && await waitUntil(s, () => countItems(pack(), killWeapon) >= 1, { timeoutTicks: 6 })) {
                        await leaveBank(s);
                        await bankShut(s);
                        const wearErr = await wearQuestKit(s, [{ id: killWeapon, required: true }]);
                        if (wearErr) return fail(wearErr);
                        if (!(await openBankOrChest(s)).success || !(await waitUntil(s, () => !!st()?.bank?.isOpen, { timeoutTicks: 10 }))) {
                            return fail('sweep bank reopen after early weapon equip failed');
                        }
                        const depIds = [...new Set(displaced.map(e => e.id))].filter(id => countItems(pack(), id) > 0);
                        if (depIds.length) {
                            if (hasFastBankDirect(s)) {
                                const depRes = await depositBatchFast(s, depIds.map(id => ({ id, amount: -1 })), waitBank, { timeoutTicks: 10 });
                                if (!depRes.ok) return fail('sweep displaced weapon deposit unobserved');
                            } else {
                                for (const id of depIds) {
                                    const row = (st()?.inventory ?? []).find((i: any) => i.id === id);
                                    if (row) await depositFast(s, row, -1);
                                }
                            }
                        }
                        const idx = p.withdraw.findIndex(w => w.id === killWeapon);
                        if (idx >= 0) {
                            if (p.withdraw[idx]!.count > 1) p.withdraw[idx] = { id: killWeapon, count: p.withdraw[idx]!.count - 1 };
                            else p.withdraw.splice(idx, 1);
                        }
                        console.log(`QUEST_SWEEP_EARLY_WEAPON_SWAP ${JSON.stringify({ quest, killWeapon, banked: depIds })}`);
                        capacity = await reserve(true);
                    }
                }
            }
            if (capacity?.startsWith('input capacity short') && fullFightWithdrawal(fight, food, p.withdraw, need)) {
                // The Myreque lobsters can fill the last slots even with all 21 Treus sharks in the withdrawal.
                capacity = await reserve(true, requiredItem);
            }
            const lessMeals = capacity?.startsWith('input capacity short') ? fightMealTrim(p.withdraw, need, fight, capacity) : undefined;
            if (lessMeals) {
                console.log(`QUEST_SWEEP_FIGHT_MEAL_TRIM ${JSON.stringify({ quest, capacity })}`);
                p.withdraw = lessMeals;
                capacity = await reserve(true);
            }
            const surplus = capacity?.startsWith('input capacity short') ? fightMealSurplus(pack(), p.withdraw, need, fight, capacity) : [];
            if (surplus.length) {
                console.log(`QUEST_SWEEP_FIGHT_MEAL_BANK ${JSON.stringify({ quest, capacity, deposit: surplus })}`);
                const banked = await depositBatchFast(s, surplus.map((m) => ({ id: m.id, amount: m.count })), waitBank, { timeoutTicks: 10 });
                capacity = banked.ok ? await reserve(true) : 'sweep meal deposit unobserved';
            }
            let bulkLater = capacity?.startsWith('input capacity short')
                ? bulkGathersLast(gather.gathers, (id) => !!(s.client as { objType?: (id: number) => { stackable: boolean } }).objType?.(id)?.stackable) : [];
            if (bulkLater.length) {
                const all = gather.gathers;
                gather.gathers = all.filter((g) => !bulkLater.includes(g));
                capacity = await reserve(true);
                console.log(`QUEST_SWEEP_BULK_LAST ${JSON.stringify({ quest, later: bulkLater.map((g) => ({ id: g.id, count: g.count })), capacity })}`);
                if (capacity) {
                    gather.gathers = all;
                    bulkLater = [];
                }
            }
            if (capacity) {
                if (await retryClosedBank(capacity)) continue bankPass;
                await s.bot.closeBank();
                return fail(capacity);
            }
            const planned = p.withdraw;
            p.withdraw = leavePickupSlots(planned, { resumed: resumed !== undefined && afterCrash(), fight, free: 28 - pack().length - inputSlots(s, inputRows()), need });
            if (p.withdraw !== planned) console.log(`QUEST_SWEEP_PICKUP_ROOM ${JSON.stringify({ quest, planned, withdraw: p.withdraw })}`);
            if (!viewRows) {
                const left = spareRows(rows(), p.withdraw, need);
                const free = 28 - pack().length, slots = free - inputSlots(s, inputRows()), hp = st()?.player?.hp ?? maxHp();
                const eatTo = ateAtBank ? null : eatFirst({ quest, hp, maxHp: maxHp(), slots, below: ENTRY_HP });
                const meals = eatTo === null ? [] : firstMeals(left, hp, eatTo, free);
                if (eatTo !== null && meals.length) {
                    ateAtBank = true;
                    console.log(`QUEST_SWEEP_EAT_FIRST ${JSON.stringify({ quest, hp, eatTo, take: meals })}`);
                    const took = await runSweepWithdrawBatch(s, meals, waitBank, pack, rows);
                    if (!took.ok) {
                        if (took.bankClosed && (await retryClosedBank(took.reason))) continue bankPass;
                        return fail(took.reason);
                    }
                    await leaveBank(s);
                    await bankShut(s);
                    entryEatTo = eatTo;
                    await waitUntil(s, fed, { timeoutTicks: 40 });
                    entryEatTo = null;
                    dropView('ate first');
                    continue bankPass;
                }
                const check = entry(left, slots);
                if (check.eatTo !== null || check.take.length) console.log(`QUEST_SWEEP_FEED ${JSON.stringify({ quest, hp: st()?.player?.hp, poisoned: sessionPoisoned(s.sdk, s.tick()), eatTo: check.eatTo, take: check.take })}`);
                p.withdraw.push(...check.take);
                entryCheckDone = check;
            }
            p.withdraw = coalesceItems(p.withdraw);
            const withdrawRes = await runSweepWithdrawBatch(s, p.withdraw, waitBank, pack, rows);
            if (!withdrawRes.ok) {
                if (withdrawRes.bankClosed && (await retryClosedBank(withdrawRes.reason))) continue bankPass;
                return fail(withdrawRes.reason);
            }
            if (quest === 'fenk' && !viewRows && st()?.bank?.isOpen) fenkBank.set(s, rows());
            // Each step after the bank pass walks or talks first (the server closes the bank for both at once); the kit
            // equip below waits for the close when no step ran.
            await leaveBank(s);
            if (entryCheckDone) {
                // The meals of the entry check start behind the bank: an eat closes the bank, and a withdrawal of the same
                // food hides it. The dose goes in before the walk, because each 30 ticks of poison cost up to 6 Hitpoints.
                await bankShut(s);
                entryEatTo = entryCheckDone.eatTo;
                entryCheckDone = null;
                if (sessionPoisoned(s.sdk, s.tick()) && ANTIPOISON_IDS.some((id) => countItems(pack(), id) > 0)) {
                    const from = s.tick();
                    const cured = await waitUntil(s, () => !sessionPoisoned(s.sdk, s.tick()), { timeoutTicks: 12 });
                    console.log(`QUEST_SWEEP_CURE ${JSON.stringify({ quest, cured: !!cured, ticks: s.tick() - from, hp: st()?.player?.hp })}`);
                }
            }
            if (emptied.steps.length) {
                await bankShut(s);
                const error = await emptyInPack(s, emptied.steps);
                if (error) return fail(error);
                need = questNeed;
            }
            if (earlyWeapon !== undefined) {
                await bankShut(s);
                const error = await wearQuestKit(s, [{ id: earlyWeapon, required: true }]);
                if (error) return fail(error);
            }
            console.log(`QUEST_SWEEP_BANK_DONE ${JSON.stringify({ at: here(), buys: shop.buys.map((b) => b.id), gathers: gather.gathers.map((g) => g.id) })}`);
            // A quest whose first talk is on the prep route takes it now, and the prep ends where the script goes next.
            const opener = openerFirst(quest, entryJournal ?? 'unknown', { buys: shop.buys.length, gathers: gather.gathers.length });
            const initialResumeStart = resumed?.resume.start?.(resumed.stage, (id) => countItems(pack(), id), here());
            let prepEnd = (initialResumeStart ?? preset.position) as Tile;
            if (opener && questName) {
                const at = here();
                const why = await talkOpener(s, world, opener.opener!, questName, need);
                console.log(`QUEST_SWEEP_OPENER ${JSON.stringify({ quest, from: at, at: here(), stage: opener.opener!.stage, ok: !why, why })}`);
                if (why) return fail(why);
                resumed = { resume: opener, stage: opener.opener!.stage };
                (s as { questFrom?: number }).questFrom = opener.opener!.stage;
                prepEnd = opener.start!(opener.opener!.stage, () => 0) as Tile;
            }
            const stageReserve = stagingReserve(need, food);
            const buyOrder = buysAtStart(shop.buys, prepEnd, stageTourInputs(gather.gathers, toolIds), gather.gathers.length, startShopReach(quest));
            if (quest === 'merlin' && !shop.buys.length && !knownEmpty(2309)) {
                const loaf = merlinBaker(quest, here(), gather.gathers, shops([{ id: 2309, count: 1 }]).buys[0], countItems(pack(), COINS));
                if (loaf) {
                    const before = countItems(pack(), loaf.id);
                    await buyFromShops(s, world, [loaf], false, undefined, stageReserve, prepEnd);
                    if (countItems(pack(), loaf.id) > before) gather.gathers = gather.gathers.filter(g => g.id !== loaf.id);
                }
            }
            if (buyOrder.late.length) console.log(`QUEST_SWEEP_BUY_LAST ${JSON.stringify(buyOrder.late.map((b) => ({ id: b.id, npc: b.npc, tile: b.tile })))}`);
            // The early buys and the gathers as one tour (stageTour), when no quest-specific fetch runs between them.
            const tourStart = here();
            const tour = buyOrder.early.length && gather.gathers.length && !heckelDust && !manorFood && !manorPoison && quest !== 'scorpion'
                ? stageTour(buyOrder.early, gather.gathers, tourStart, prepEnd, gather.gathers.map((g) => gatherTourTiles(g, [tourStart, prepEnd], skill)), stageTourInputs(gather.gathers, toolIds))
                : null;
            const joint = useStageTour(tour) ? tour : null;
            if (tour) console.log(`QUEST_SWEEP_STAGE_TOUR ${JSON.stringify({ split: tour.split, joint: tour.joint, used: !!joint, steps: tour.steps.map((x) => ('buys' in x ? { buys: x.buys.map((b) => b.id) } : { gathers: x.gathers.map((g) => g.id) })) })}`);
            if (!joint && gather.gathers.length && !manorFood && !manorPoison && quest !== 'scorpion') {
                const preTiles = [...buyOrder.early.map((b) => b.tile), ...(heckelDust ? [HECKEL_DUST.ground] : [])];
                const pre = sameSideSpawnsFirst(
                    gather.gathers,
                    tourStart,
                    preTiles,
                    prepEnd,
                    gather.gathers.map((g) => gatherTourTiles(g, [prepEnd, tourStart], skill)),
                );
                if (pre.before.length) {
                    const iron = process.env.IRONMAN_LIVE_STAGE === '1';
                    const preDest = buyOrder.early[0]?.tile ?? HECKEL_DUST.ground;
                    console.log(`QUEST_SWEEP_PRE_GATHER ${JSON.stringify({ ids: pre.before.map((g) => g.id), from: tourStart, dest: preDest })}`);
                    const why = await gatherItems(
                        s,
                        world,
                        pre.before,
                        (to) => walkFar(s, world, to, 100, { reserve: stageReserve }),
                        { destination: preDest, offlineRespawn: iron, offlineTravel: iron },
                    );
                    if (why && (parseWaitOffline(why) || why.startsWith('route-service timeout'))) return fail(why);
                    if (!why) gather.gathers = pre.after;
                }
            }
            if (buyOrder.early.length && !joint) {
                const why = await buyFromShops(s, world, buyOrder.early, quest === 'scorpion', undefined, (rem) => reserveForShopBuys(stageReserve, rem, shopTeleAdds), prepEnd);
                if (why) return fail(why);
            }
            if (heckelDust) {
                const dust = await fetchHeckelDust(heckelIO(s, world, stageReserve));
                if (!dust.ok) return fail(dust.detail!);
            }
            if (manorFood || manorPoison) {
                const food = await fetchManorFishFood(manorIO(s, world, stageReserve), preset.position, { food: manorFood, poison: manorPoison });
                if (!food.ok) return fail(food.detail!);
            }
            let lateBuys = buyOrder.late;
            if (gather.gathers.length) {
                const iron = process.env.IRONMAN_LIVE_STAGE === '1';
                const gatherOpts = { destination: prepEnd, offlineRespawn: iron, offlineTravel: iron };
                let why: string | null = null;
                if (joint) {
                    // Each run of gathers ends toward the next stop. A gather that fails leaves the later gathers to the
                    // replan below, after the later buys are made.
                    const stopAt = (k: number): Tile => {
                        const next = joint.steps[k + 1];
                        if (!next) return prepEnd;
                        return 'buys' in next ? next.buys[0]!.tile : gatherTourTiles(next.gathers[0]!, [here(), prepEnd], skill)?.[0] ?? prepEnd;
                    };
                    for (let k = 0; k < joint.steps.length; k++) {
                        const step = joint.steps[k]!;
                        if ('buys' in step) {
                            const unbought = await buyFromShops(s, world, step.buys, false, undefined, (rem) => reserveForShopBuys(stageReserve, rem, shopTeleAdds), stopAt(k));
                            if (unbought) return fail(unbought);
                            continue;
                        }
                        why = await gatherItems(s, world, step.gathers, (to) => walkFar(s, world, to, 100, { reserve: stageReserve }), { ...gatherOpts, destination: stopAt(k) });
                        if (!why) continue;
                        const rest = joint.steps.slice(k + 1).flatMap((x) => ('buys' in x ? x.buys : []));
                        if (rest.length && !parseWaitOffline(why) && !why.startsWith('route-service timeout')) {
                            const unbought = await buyFromShops(s, world, rest, false, undefined, stageReserve, prepEnd);
                            if (unbought) return fail(unbought);
                        }
                        break;
                    }
                } else {
                    why = await gatherItems(s, world, gather.gathers, (to) => walkFar(s, world, to, 100, { reserve: stageReserve }), gatherOpts);
                }
                if (why && (parseWaitOffline(why) || why.startsWith('route-service timeout'))) return fail(why);
                // One replan of the items still short, with melee kills: a pie that burns on its try and on its spare
                // (about 1 in 23 at Cooking 30, pies.rs2 successchance) used up its ingredients, and they are gathered
                // again. A shop buy in the replan is paid from the pack's coins only.
                if (why) {
                    const short = missingAfterGather(need, pack(), worn(), wornKit.wear, killWeapon, earlyWeapon);
                    const plan = short.length ? shopFailedSpawns(gatherWith(1, short), why, (id) => titles(id).length > 0) : undefined;
                    const again = plan && { ...plan, ...creditFilledInputs(plan, need, pack()) };
                    if (again) again.gathers = creditSpawnInputs(again.gathers, need, pack()).remaining;
                    const reshop = again ? shops(groundShopNeeds(quest, again.still)) : undefined;
                    if (again && reshop) spareBuys(reshop.buys, again.still);
                    console.log(`QUEST_SWEEP_GATHER_REPLAN ${JSON.stringify({ why, short, gathers: again?.gathers ?? [], buys: reshop?.buys.map((b) => ({ id: b.id, count: b.count })) ?? [], unsold: reshop?.unsold ?? [] })}`);
                    if (again && reshop && !reshop.unsold.length && reshop.coins <= countItems(pack(), COINS) && (again.gathers.length || reshop.buys.length)) {
                        const unbought = reshop.buys.length ? await buyFromShops(s, world, reshop.buys, false, undefined, stageReserve, prepEnd) : null;
                        if (!unbought) lateBuys = lessBought(lateBuys, reshop.buys);
                        why = unbought ?? (again.gathers.length ? await gatherItems(s, world, again.gathers, (to) => walkFar(s, world, to, 100, { reserve: stageReserve }), gatherOpts) : null);
                    }
                }
                if (why) return fail(why);
            }
            if (lateBuys.length) {
                const why = await buyFromShops(s, world, lateBuys,quest === 'scorpion', undefined, stageReserve, prepEnd);
                if (why) return fail(why);
            }
            if (training) {
                const why = await trainFishing(s, world, training.level);
                if (why) return fail(why);
            }
            const wornEarly: number[] = [];
            if (bulkLater.length) {
                const ready = wornKit.wear.filter((i) => countItems(pack(), i.id) > 0);
                const on = await wearQuestKit(s, ready);
                wornEarly.push(...ready.map((i) => i.id));
                if (on) return fail(on);
                const short = missingAfterGather(need, pack(), worn(), wornKit.wear, killWeapon, earlyWeapon);
                const rest = bulkLater.flatMap((g) => { const m = short.find((i) => i.id === g.id); return m ? [{ ...g, count: m.count }] : []; });
                const iron = process.env.IRONMAN_LIVE_STAGE === '1';
                const why = rest.length
                    ? await gatherItems(s, world, rest, (to) => walkFar(s, world, to, 100, { reserve: stageReserve }), { destination: prepEnd, offlineRespawn: iron, offlineTravel: iron })
                    : null;
                if (why) return fail(why);
            }
            const left = missingAfterGather(need, pack(), worn(), wornKit.wear, killWeapon, earlyWeapon, wornEarly);
            if (left.length) return fail('withdraw short ' + left.map((i) => `${i.id}:${i.count}`).join(','));
            const carry = sweepCarry().filter((c) => !need.has(c.id));
            if (carry.length) {
                const owned = (id: number) => countItems(pack(), id) + countItems(carryBank, id) + countItems(s.sdk.getEquipment().map((i) => ({ id: i.id, count: i.count })), id);
                const taken = carryGathers(carry, owned, here(), 28 - pack().length, undefined, undefined, prepEnd);
                for (const c of carry) {
                    if (!c.at || !taken.gathers.some((g) => g.id === c.id)) continue;
                    const r = await walkFar(s, world, c.at, 100, { reserve: stageReserve });
                    // With no item in view the gather would wait for a respawn or go to another spawn.
                    const seen = r.ok && !!st()?.groundItems?.some((i: any) => i.id === c.id);
                    if (!seen) taken.gathers = taken.gathers.filter((g) => g.id !== c.id);
                    console.log(`QUEST_SWEEP_CARRY_WALK ${JSON.stringify({ id: c.id, to: c.at, ok: r.ok, seen, detail: r.detail })}`);
                }
                const why = taken.gathers.length
                    ? await gatherItems(s, world, taken.gathers, (to) => walkFar(s, world, to, 100, { reserve: stageReserve }), { destination: prepEnd }).catch((e) => String(e))
                    : null;
                console.log(`QUEST_SWEEP_CARRY ${JSON.stringify({ gathers: taken.gathers, skipped: taken.skipped, held: carry.map((c) => ({ id: c.id, count: owned(c.id) })), why })}`);
            }
            break;
            }
        }
        // The bank pass leaves the bank with no wait (leaveBank). With no walk since, the bank still reads open and an
        // equip would be dropped: bankShut waits for the closed state then, and costs nothing after a walk.
        await bankShut(s);
        // An account with its kit and its meals makes no bank trip, and the bank pass can plan with a closed bank. The
        // hitpoints to eat to need no bank.
        if (entryEatTo === null) {
            entryEatTo = entry(null, 0).eatTo;
            if (entryEatTo !== null) console.log(`QUEST_SWEEP_FEED ${JSON.stringify({ quest, hp: st()?.player?.hp, eatTo: entryEatTo, bank: false })}`);
        }
        const worn = await wearQuestKit(s, wornKit.wear);
        if (worn) return fail(worn);
        for (const id of bareAfterGathers(quest, gatherWeapon, s.sdk.getEquipment().map((i) => ({ id: i.id, count: i.count })), wornKit.wear)) {
            const item = s.sdk.getEquipment().find((e) => e.id === id);
            if (!item) continue;
            await s.bot.unequipItem(item);
            if (!(await waitUntil(s, () => !s.sdk.getEquipment().some((e) => e.id === id), { timeoutTicks: 8 }))) return fail(`kill weapon ${id} did not come off`);
            console.log(`QUEST_SWEEP_BARE_AFTER_GATHER ${JSON.stringify({ quest, off: id })}`);
        }
        if (retained()) return await returnSkull();
        const holds = [...pack(), ...s.sdk.getEquipment().map((i: any) => ({ id: i.id, count: i.count }))];
        if (resumed && stageItemUsed(held, heldAtEntry, (id) => countItems(holds, id))) {
            const r = resumed.resume, before = resumed.stage;
            const stage = await readQuestJournalStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, r.key, r.title, r.stage).catch(() => before);
            const from = stage === before ? undefined : resumeFrom(r, stage, here());
            console.log(`QUEST_SWEEP_STAGE_MOVED ${JSON.stringify({ quest, before, stage, from })}`);
            if (from !== undefined) {
                resumed = { resume: r, stage };
                (s as { questFrom?: number }).questFrom = from;
            }
        }
        const resumeTile = resumed?.resume.start?.(resumed.stage, (id) => countItems(holds, id), here());
        if (resumeTile) console.log(`QUEST_SWEEP_RESUME_START ${JSON.stringify({ quest, stage: resumed!.stage, at: resumeTile })}`);
        const start = resumeTile ?? caughtStart ?? preset.position;
        const exit = await leaveStronghold(s);
        if (!exit.ok) return fail(exit.detail!);
        const reachReserve = stagingReserve(need, food);
        // On the shared crossing, restore Shilo's protection before leaving the mainland.
        // Tai Bwo Wannai Trio starts on Karamja after Tribal Totem, and no altar stands there: the church is on the way to the ship.
        const unprayed = praysOnTheWay(quest, resumed?.stage) ? null
            : await prayBefore(s, world, jungle ? 'zombiequeen' : lakeVisit ? 'tbwt' : quest, reachReserve, start, lakeVisit ? undefined : resumed?.stage);
        if (unprayed) return fail(unprayed);
        const travelCoins = countItems(pack(), COINS);
        const travelFrom = here();
        for (const g of [...questTravelItems(quest, travelFrom, start), ...approachRunes(quest, baseLevel('Magic'))]) {
            const left = (reachReserve.get(g.id) ?? 0) - g.count;
            if (left > 0) reachReserve.set(g.id, left);
            else reachReserve.delete(g.id);
        }
        await reachStart(s, world, start, quest, undefined, undefined, undefined, reachReserve);
        if (startBehindDoor(clientReach(s.client, here), here(), start)) {
            const to = startStand(s.client, start);
            const r = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 0 }], { maxTicks: 30 });
            console.log(`QUEST_SWEEP_START_DOOR ${JSON.stringify({ quest, to, ok: r.ok, at: here(), detail: r.detail })}`);
        }
        if (quest === 'scorpion') {
            console.log(`QUEST_SWEEP_TRAVEL_COST ${JSON.stringify({ phase: 'start', coinsBefore: travelCoins, coins: countItems(pack(), COINS), from: travelFrom, at: here(), observed: true })}`);
        }
        if (wornKit.wear.some((i) => !s.sdk.getEquipment().some((e) => e.id === i.id && e.count > 0))) {
            return fail('worn kit missing before handover');
        }
        console.log(`MILESTONE quest-sweep ${quest} staged at ${JSON.stringify({ ...here(), ticks: s.tick() - sweepStart })}`);
        observeQuestFlags(s);
        if (entryEatTo !== null) {
            // A start near the bank: the last meals go in before the quest takes over.
            await waitUntil(s, fed, { timeoutTicks: 30 });
        }
        sustain.stop();
        handed = true;
        (s as { questReserved?: Record<number, number> }).questReserved = reservedEdible(need, quest);
        await applyOpenBoardStyle(s.sdk, `quest ${quest}`);
        await handOver(s, script, fresh);
    } catch (error) {
        if (handed) throw error;
        return fail(String(error));
    } finally {
        if (quest === 'fenk') fenkBank.delete(s);
        arenaCover?.release();
    }
}

export function registerQuestSweepExecutor() {
    registerQuestRuntime({ sweep });
}
registerQuestSweepExecutor();
export { finishHooks };
