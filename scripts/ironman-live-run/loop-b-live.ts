// Strict Ironman live run, skill loop B (stage module for run-module.ts): trains Ranged, Herblore and Crafting to 99
// after the quest sweeps.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { componentId } from '../../packages/core/src/logout';
import { hasSessionPrayerGuard, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { waitTicks } from '../../packages/core/src/ticks';
import type { QuestCtx } from '../ironman-live-test/audit-helpers';
import { assertSweep15Start, XP_99, xpPerHour } from './loop-a-live';
import type { RunnerContext } from '../ironman-live-test/runner';
// Pure data lookup (fs reads of knowledge/shops.json + npcs.json); no session, GE, trade or order code.
import { sellersByDistance } from '../../packages/core/src/shop-index';
import {
    DUELING_IDS,
    GLOBAL_IRONMAN_STACKABLE_LOOT,
    GLOBAL_IRONMAN_STACKABLE_SET,
    batchProcess5PerTick,
    buyShopResilient,
    countBankFoodItems,
    createOwnKillLootGuard,
    createPrayerFlicker,
    ensureFoodStock,
    ensureRangedRapidStyle,
    ensureTransportWarchest,
    fastKillAndLoot,
    findNearestBank,
    isShopItemDrained,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    maybeTriggerWeaponSpecial,
    pickupSafeGroundItem,
    rechargeGloriesAtHeroes,
    rechargePrayerOptimal,
    resolveSelfSlot,
    safeEscapeCombat,
    safeFailQuest,
    safeTeleWithStaff,
    smartTravel,
    walkWithWeave,
    withdrawMixedBankFood,
} from './live-safety';

const ID = {
    coins: 995,
    magicShortbow: 861,
    yewShortbow: 857,
    mithrilArrow: 888,
    adamantArrow: 890,
    runeArrow: 892,
    dragonLong: 1305,
    dragonMace: 1434,
    runeScimitar: 1333,
    runeLong: 1303,
    daggerDragon: 1215,
    excalibur: 35,
    berserkerHelm: 3751,
    archerHelm: 3749,
    runeFullHelm: 1163,
    blackFullHelm: 1165,
    runePlatebody: 1127,
    runeChain: 1113,
    blackPlatebody: 1125,
    runeLegs: 1079,
    blackPlatelegs: 1077,
    amuletPower: 1731,
    amuletStr: 1725,
    capeOfLegends: 1052,
    bootsOfLightness: 88,
    climbingBoots: 3105,
    dfs: 1540,
    shark: 385,
    swordfish: 373,
    lobster: 379,
    cake: 1891,
    superAnti: 2448,
    dragonBones: 536,
    blueHide: 1751,
    blueLeather: 2505,
    blueBody: 2499,
    blueChaps: 2493,
    blueVambs: 2487,
    blackBody: 2503,
    blackChaps: 2497,
    blackVambs: 2491,
    dhideBody: 1135,
    dhideChaps: 1099,
    dhideVambs: 1065,
    needle: 1733,
    thread: 1734,
    lockpick: 1523,
    ringMould: 1592,
    goldBar: 2357,
    emerald: 1605,
    sapphire: 1607,
    ruby: 1603,
    diamond: 1601,
    emeraldRing: 1639,
    staffAir: 1381,
    staffWater: 1383,
    staffEarth: 1385,
    staffFire: 1387,
    natureRune: 561,
    airRune: 556,
    fireRune: 554,
    lawRune: 563,
    waterRune: 555,
    earthRune: 557,
    vialWater: 227,
    eyeOfNewt: 221,
    unicornDust: 235,
    chocolateDust: 1975,
    limpwurt: 225,
    ashes: 592,
    snapeGrass: 231,
    toadsLegs: 2152,
    redSpidersEggs: 223,
    whiteBerries: 239,
    wineOfZamorak: 245,
    dragonScaleDust: 241,
    jangerberries: 247,
    serumBook: 3395,
    // Unidentified herbs (drops from Chaos Druids)
    uGuam: 199,
    uMarrentill: 201,
    uTarromin: 203,
    uHarralander: 205,
    uRanarr: 207,
    uIrit: 209,
    uAvantoe: 211,
    uKwuarm: 213,
    uCadantine: 215,
    uDwarfWeed: 217,
    uTorstol: 219,
    uLantadyme: 2485,
    uToadflax: 3049,
    uSnapdragon: 3051,
    // Clean herbs
    guam: 249,
    marrentill: 251,
    tarromin: 253,
    harralander: 255,
    ranarr: 257,
    irit: 259,
    avantoe: 261,
    kwuarm: 263,
    cadantine: 265,
    dwarfWeed: 267,
    torstol: 269,
    lantadyme: 2481,
    toadflax: 2998,
    snapdragon: 3000,
};

const ALL_HERB_IDS = new Set([
    ID.uGuam, ID.uMarrentill, ID.uTarromin, ID.uHarralander, ID.uRanarr,
    ID.uIrit, ID.uAvantoe, ID.uKwuarm, ID.uCadantine, ID.uDwarfWeed, ID.uTorstol, ID.uLantadyme,
    ID.uToadflax, ID.uSnapdragon,
]);

const YANILLE_BANK = { x: 2612, z: 3093 };
const HIGH_ALCH_COMP = componentId('magic:highlvl_alchemy');
const TAN_BLUE_ALL = componentId('tanner:com_108');
const MAKE10_A = componentId('skill_multi3:make10_a');
const MAKE10_B = componentId('skill_multi3:make10_b');

async function clearModals(q: QuestCtx): Promise<void> {
    for (let i = 0; i < 6; i++) {
        const st = q.st();
        if (!st?.dialog?.isOpen && !st?.modalOpen && !st?.interface?.isOpen) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await waitTicks(q.s, 1);
    }
}

async function walkTo(q: QuestCtx, x: number, z: number, tol = 2): Promise<void> {
    if (q.cheb(x, z) <= tol) return;
    await clearModals(q);
    await q.walk(`walk ${x},${z}`, [{ x, z, tol }]);
}

function bankCount(q: QuestCtx, id: number): number {
    return (q.st()?.bank?.items ?? []).find((x: any) => x.id === id)?.count ?? 0;
}

type SellerBuyTarget = { id: number; wantTotal: number; stackable: boolean };

/**
 * Buys `targets` from the shop sellers of `item` (server .inv data via sellersByDistance), nearest first,
 * moving on to the next seller while any target stays short. Shops only: no GE, trade or order path.
 * Skips sellers whose every target is marked drained (10 min cooldown in live-safety) so an empty shop
 * costs no walk. Returns the total count acquired across all sellers.
 */
// Shops that gave 0, kept across runner restarts: the in-process drained memo is lost when a try ends,
// so live try 2 walked back to an empty Jatix. An entry expires after SHOP_EMPTY_MS.
// Runtime state: kept under the ignored .practice tree, not beside the code.
const SHOP_EMPTY_PATH = join(import.meta.dir, '..', '..', '.practice', 'ironman-live-run', 'shop-empty.json');
const SHOP_EMPTY_MS = 20 * 60_000;
function readShopEmpty(): Record<string, number> {
    try { return existsSync(SHOP_EMPTY_PATH) ? JSON.parse(readFileSync(SHOP_EMPTY_PATH, 'utf8')) : {}; } catch { return {}; }
}
function markShopEmpty(key: string, empty: boolean): void {
    const m = readShopEmpty();
    if (empty) m[key] = Date.now(); else delete m[key];
    try { writeFileSync(SHOP_EMPTY_PATH, JSON.stringify(m)); } catch { /* best effort */ }
}

// Water sources (category=watersource, general_use/configs/water_sources.loc; fill_container_water fills one vial per use).
// Tiles from the map files: sink2 874 @ 2617,3325 (m40_51, beside Ardougne north bank), fountain 879 @ 2629,3311 and
// 2640,3311 (m41_51), sink2 874 @ 2566,3093 (m40_48, Yanille).
const WATER_SOURCES = [
    { x: 2617, z: 3325 }, { x: 2629, z: 3311 }, { x: 2640, z: 3311 }, { x: 2566, z: 3093 },
] as const;
const VIAL_EMPTY = 229;
const WATER_LOC_IDS = new Set([873, 874, 879]);

/** Fill held empty vials at the nearest water source; returns the number filled. Shops and own items only. */
async function fillHeldVials(q: QuestCtx): Promise<number> {
    if (q.cnt(VIAL_EMPTY) === 0) return 0;
    const p = q.pos();
    if (!p) return 0;
    const src = [...WATER_SOURCES].sort((a, b) =>
        Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ)) - Math.max(Math.abs(b.x - p.worldX), Math.abs(b.z - p.worldZ)))[0]!;
    await smartTravel(q, 'vial water source', { x: src.x, z: src.z, level: 0, tol: 2 }, { maxTicks: 400 }).catch(() => false);
    let filled = 0;
    let miss = 0;
    while (q.cnt(VIAL_EMPTY) > 0 && miss < 4) {
        const loc = q.findLoc((l: any) => WATER_LOC_IDS.has(l.id) && (l.distance ?? 99) <= 10 && l.reachable !== false);
        if (!loc) { miss++; await waitTicks(q.s, 1); continue; }
        const before = q.cnt(227);
        await q.useOnLoc(VIAL_EMPTY, loc);
        if (await q.waitUntil(() => q.cnt(227) > before, 4)) { filled += q.cnt(227) - before; miss = 0; } else miss++;
    }
    console.log(`[LOOP_B] vials filled: ${filled} at ${src.x},${src.z}`);
    return filled;
}

async function buyFromNearestSellers(
    q: QuestCtx,
    item: string,
    targets: readonly SellerBuyTarget[],
    opts: { label: string; skipNpc?: RegExp; maxDist?: number; maxTravelTicks?: number },
): Promise<number> {
    const p = q.pos();
    if (!p) return 0;
    const at = { x: p.worldX, z: p.worldZ, level: p.level ?? 0 };
    const maxDist = opts.maxDist ?? 420;
    const seen = new Set<string>();
    const sellers = sellersByDistance(item, at).filter(s => {
        if (seen.has(s.npc)) return false;
        seen.add(s.npc);
        if (opts.skipNpc?.test(s.npc)) return false;
        return Math.max(Math.abs(s.tile.x - at.x), Math.abs(s.tile.z - at.z)) <= maxDist && s.tile.level === 0;
    });
    const short = () => targets.filter(t => {
        const held = q.cnt(t.id);
        return held < t.wantTotal && (t.stackable || q.inv().length < 28);
    });
    let total = 0;
    for (const seller of sellers) {
        const rem = short();
        if (rem.length === 0) break;
        const pat = new RegExp(`^${seller.npc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const emptyKey = `${seller.npc}|${item}`;
        const emptyAt = readShopEmpty()[emptyKey];
        if (rem.every(t => isShopItemDrained(pat, t.id)) || (emptyAt !== undefined && Date.now() - emptyAt < SHOP_EMPTY_MS)) {
            console.log(`[LOOP_B] ${opts.label}: skip ${seller.npc} (drained cooldown)`);
            continue;
        }
        const tile = seller.tile;
        let arrived = false;
        try {
            arrived = await smartTravel(q, `${opts.label} to ${seller.npc}`, { x: tile.x, z: tile.z, level: 0, tol: 3 }, { maxTicks: opts.maxTravelTicks ?? 600 });
        } catch {
            arrived = false;
        }
        if (!arrived || q.cheb(tile.x, tile.z) > 8) {
            console.log(`[LOOP_B] ${opts.label}: could not reach ${seller.npc} at ${tile.x},${tile.z}`);
            continue;
        }
        const got = await buyShopResilient(q, pat, rem).catch(() => ({} as Record<number, number>));
        const gotSum = rem.reduce((n, t) => n + (got[t.id] ?? 0), 0);
        total += gotSum;
        markShopEmpty(emptyKey, gotSum === 0);
        console.log(`[LOOP_B] ${opts.label}: ${seller.npc} (${seller.shop}) gave ${gotSum}`);
    }
    return total;
}

/**
 * Returns true iff a `size=4` Blue Dragon near the Ogre Enclave Rock of Dalgroth
 * alcove is west of the `x=2586` choke, between the north/south cave walls,
 * and within shortbow `maxRange` tiles of `safespot`.
 */
export function isAlcoveSafespotDragon(
    npc: { x: number; z: number; size?: number },
    safespot: { x: number; z: number },
    maxRange = 7,
): boolean {
    const size = npc.size ?? 4;
    const dx = Math.max(0, safespot.x - (npc.x + size - 1), npc.x - safespot.x);
    const dz = Math.max(0, safespot.z - (npc.z + size - 1), npc.z - safespot.z);
    return npc.x >= 2577 && npc.x <= 2583 && npc.z >= 9440 && npc.z <= 9453 && Math.max(dx, dz) <= maxRange;
}

const GEM_RING_XP_TIERS: readonly { key: 'diamonds' | 'rubies' | 'emeralds' | 'sapphires'; xp: number }[] = [
    { key: 'diamonds', xp: 2125 },
    { key: 'rubies', xp: 1750 },
    { key: 'emeralds', xp: 1375 },
    { key: 'sapphires', xp: 1000 },
];

export function craftableGemRingXp(counts: {
    goldBarsTotal: number;
    ringMouldOwned: boolean;
    diamonds?: number;
    rubies?: number;
    emeralds?: number;
    sapphires?: number;
}): number {
    if (!counts.ringMouldOwned || counts.goldBarsTotal <= 0) return 0;
    let barsLeft = counts.goldBarsTotal;
    let xp = 0;
    for (const tier of GEM_RING_XP_TIERS) {
        if (barsLeft <= 0) break;
        const avail = counts[tier.key] ?? 0;
        const make = Math.min(barsLeft, avail);
        xp += make * tier.xp;
        barsLeft -= make;
    }
    return xp;
}

export interface LoopBDragonPlan {
    rangedNeed: number;
    bonesNeeded: number;
    bonesStillNeed: number;
    hidesNeededTotal: number;
    hidesStillNeed: number;
    craftRemAfterBanked: number;
    deferredTailToSeers: boolean;
    needBlueDragons: boolean;
}

/**
 * Computes whether Part B1 Blue Dragons are needed using full Crafting accounting:
 * banked Blue hides + Blue leather + banked Gold Bar gem rings + optional <= 10k XP
 * Seers Flax 1-inventory tail when Ranged and Dragon Bones are already complete.
 */
export function computeLoopBDragonPlan(input: {
    rangedXp: number;
    prayerXp: number;
    craftingXp: number;
    dragonBonesTotal: number;
    blueHidesTotal: number;
    blueLeatherTotal?: number;
    goldBarsTotal?: number;
    diamondsTotal?: number;
    rubiesTotal?: number;
    emeraldsTotal?: number;
    sapphiresTotal?: number;
    ringMouldOwned?: boolean;
}): LoopBDragonPlan {
    const rangedNeed = Math.max(0, XP_99 - input.rangedXp);
    const bonesNeeded = Math.max(0, Math.ceil(Math.max(0, XP_99 - input.prayerXp) / 1800));
    const bonesStillNeed = Math.max(0, bonesNeeded - input.dragonBonesTotal);
    const hideCraftXp = (input.blueHidesTotal + (input.blueLeatherTotal ?? 0)) * 1750;
    const gemRingXp = craftableGemRingXp({
        goldBarsTotal: input.goldBarsTotal ?? 0,
        ringMouldOwned: input.ringMouldOwned !== false,
        diamonds: input.diamondsTotal ?? 0,
        rubies: input.rubiesTotal ?? 0,
        emeralds: input.emeraldsTotal ?? 0,
        sapphires: input.sapphiresTotal ?? 0,
    });
    const craftRemTotal = Math.max(0, XP_99 - input.craftingXp);
    const hidesNeededTotal = Math.max(0, Math.ceil(craftRemTotal / 1750));
    const craftRemAfterBanked = Math.max(0, craftRemTotal - hideCraftXp - gemRingXp);
    const deferredTailToSeers = rangedNeed === 0 && bonesStillNeed === 0 && craftRemAfterBanked > 0 && craftRemAfterBanked <= 10_000;
    const hidesStillNeed = deferredTailToSeers ? 0 : Math.max(0, Math.ceil(craftRemAfterBanked / 1750));
    const needBlueDragons = rangedNeed > 0 || bonesStillNeed > 0 || hidesStillNeed > 0;
    return {
        rangedNeed,
        bonesNeeded,
        bonesStillNeed,
        hidesNeededTotal,
        hidesStillNeed,
        craftRemAfterBanked,
        deferredTailToSeers,
        needBlueDragons,
    };
}

const DUKE_ROOM = { x: 3209, z: 3221 };

export async function reclaimAntiDragonShieldFromDuke(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<void> {
    if (q.has(ID.dfs) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.dfs)) return;
    if (q.cheb(3210, 3220) > 40) {
        const hasLumbyTele = (q.cnt(ID.lawRune) >= 1)
            && (q.cnt(ID.airRune) >= 3 || q.has(ID.staffAir) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffAir));
        if (hasLumbyTele) {
            await safeTeleWithStaff(q, 'lumby tele duke dfs', 'magic:lumbridge_teleport', 3221, 3218);
        } else {
            await smartTravel(q, 'to lumbridge duke dfs', { x: 3221, z: 3218, tol: 3 });
        }
    }
    const dukeStairs = (re: RegExp) => () =>
        q.findLoc((l: any) =>
            /stair/i.test(l.name ?? '')
            && Math.max(Math.abs(l.x - 3205), Math.abs(l.z - 3209)) <= 3
            && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)),
        );
    if ((q.pos()?.level ?? 0) === 0) {
        await walkTo(q, 3206, 3210, 1);
        await q.climb('duke up', dukeStairs(/climb-up/i), /climb-up/i, () => (q.pos()?.level ?? 0) === 1);
    }
    if ((q.pos()?.level ?? 0) === 1) {
        await walkTo(q, 3207, 3222, 1);
        await q.openDoor('duke door', 3207, 3222);
        await walkTo(q, DUKE_ROOM.x, DUKE_ROOM.z, 1);
        await q.talk('duke dfs', /^duke horacio$/i, [/seek a shield/i], () => q.has(ID.dfs), DUKE_ROOM, 40);
        if (q.has(ID.dfs)) await helpers.equipById(q, ID.dfs).catch(() => {});
        await q.openDoor('duke door exit', 3207, 3222).catch(() => {});
        await walkTo(q, 3206, 3210, 1);
        await q.climb('duke down', dukeStairs(/climb-down/i), /climb-down/i, () => (q.pos()?.level ?? 0) === 0);
    }
    if (!q.has(ID.dfs) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.dfs)) {
        throw new Error('Failed to reclaim Anti-dragon shield (1540) from Duke Horacio');
    }
}

export async function restockArrowsAtRangingGuild(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<void> {
    if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
    await helpers.depositAllExceptIds(q, new Set());
    const coinsAvail = bankCount(q, ID.coins);
    const airAvail = bankCount(q, ID.airRune);
    const lawAvail = bankCount(q, ID.lawRune);
    const staffAirAvail = bankCount(q, ID.staffAir);
    if (lawAvail < 1 || (airAvail < 5 && staffAirAvail < 1)) {
        await ensureTransportWarchest(q, { minCoins: 10_000, targetCoins: 50_000, minLaw: 20, targetLaw: 100, ensureStaves: true, reopenBank: true });
    }
    await helpers.withdrawIds(q, [
        ...(bankCount(q, ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(50_000, bankCount(q, ID.coins)) }] : []),
        ...(bankCount(q, ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(25, bankCount(q, ID.airRune)) }] : []),
        ...(bankCount(q, ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) }] : []),
        ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
    ]);
    await helpers.closeBankChecked(q);

    await safeTeleWithStaff(q, 'camelot tele arrows loop-b', 'magic:camelot_teleport', 2757, 3478);
    await walkTo(q, 2656, 3439, 2);
    const rgDoor = q.findLoc((l: any) => /guild door|door/i.test(l.name ?? '') && l.distance <= 6);
    if (rgDoor) {
        await q.opLoc(rgDoor, 1);
        await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2658 && (q.pos()?.worldZ ?? 9999) <= 3438, 12);
    }
    await walkTo(q, 2673, 3434, 3);

    const buyArrowsReserve = async (id: number, wantTotal: number, estCostEach: number, reserveCoins = 5000): Promise<void> => {
        const spendable = Math.max(0, q.cnt(ID.coins) - reserveCoins);
        const maxAfford = Math.floor(spendable / estCostEach);
        const target = Math.min(wantTotal, q.cnt(id) + maxAfford);
        if (target <= q.cnt(id)) return;
        await buyShopResilient(q, /^bow and arrow salesman$/i, [{ id, wantTotal: target, stackable: true }]);
    };

    await buyArrowsReserve(ID.mithrilArrow, 500, 35, 5000);
    if (q.cnt(ID.mithrilArrow) < 200) {
        await buyArrowsReserve(ID.adamantArrow, 300, 90, 5000);
    }
    if (q.cnt(ID.mithrilArrow) + q.cnt(ID.adamantArrow) < 200) {
        await buyArrowsReserve(ID.runeArrow, 150, 420, 5000);
    }

    await walkTo(q, 2659, 3437, 1);
    const rgDoorOut = q.findLoc((l: any) => /guild door|door/i.test(l.name ?? '') && l.distance <= 6);
    if (rgDoorOut) {
        await q.opLoc(rgDoorOut, 1);
        await q.waitUntil(() => (q.pos()?.worldX ?? 9999) <= 2657, 12);
    }
    await smartTravel(q, 'to yanille bank after arrows loop-b', YANILLE_BANK);
    await helpers.openBankChecked(q);
    await helpers.depositAllExceptIds(q, new Set());
    await helpers.closeBankChecked(q);
}

export async function exitArdyDruidTowerIfInside(q: QuestCtx): Promise<void> {
    const p = q.pos();
    if (!p || p.level !== 0 || p.worldX < 2560 || p.worldX > 2564 || p.worldZ < 3354 || p.worldZ > 3358) return;
    if (q.cheb(2564, 3356) > 1) {
        await q.s.direct({ type: 'walkTo', x: 2564, z: 3356, running: true, reason: 'SDK exit druid tower' });
        await q.waitUntil(() => q.cheb(2564, 3356) <= 1, 8);
    }
    for (let attempt = 0; attempt < 20 && (q.pos()?.worldX ?? 0) < 2565; attempt++) {
        await clearModals(q);
        const exitDoor = q.findLoc((l: any) => l.id === 2554 || l.id === 1532 || (/door/i.test(l.name ?? '') && l.x === 2565 && l.z === 3356));
        if (exitDoor) {
            const openOp = exitDoor.optionsWithIndex?.find((o: any) => /^open$/i.test(o.text ?? ''))?.opIndex ?? 1;
            await q.opLoc(exitDoor, openOp);
            await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2565, 5);
        } else {
            await q.s.direct({ type: 'walkTo', x: 2566, z: 3356, running: true, reason: 'SDK' });
            await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2565, 5);
        }
    }
}

export async function slashYanilleWeb(q: QuestCtx, dir: 'in' | 'out'): Promise<void> {
    const done = () => (dir === 'in' ? (q.pos()?.worldX ?? 9999) <= 2573 : (q.pos()?.worldX ?? 0) >= 2574);
    if (done()) return;
    // The web is clicked from where the player stands when it is in view; the click paths to it.
    if (!q.findLoc(l => /^web$/i.test(l.name) && l.x === 2574 && l.z === 3124)) await walkTo(q, dir === 'in' ? 2575 : 2573, 3124, 1);
    const slashIds = [ID.dragonLong, ID.runeScimitar, ID.daggerDragon, ID.excalibur, ID.runeLong];
    for (let k = 0; k < 20 && !done(); k++) {
        await clearModals(q);
        const web = q.findLoc(l => /^web$/i.test(l.name) && l.x === 2574 && l.z === 3124)
            ?? q.findLoc(l => /^web$/i.test(l.name) && l.distance <= 3);
        if (web) {
            if (q.has(946)) {
                await q.useOnLoc(946, web);
            } else {
                const invSlash = slashIds.find(id => q.has(id));
                if (invSlash !== undefined) {
                    await q.useOnLoc(invSlash, web);
                } else {
                    const slashOp = web.optionsWithIndex?.find((o: any) => /slash/i.test(o.text))?.opIndex ?? 1;
                    await q.opLoc(web, slashOp);
                }
            }
            await q.waitUntil(() => !q.findLoc((l: any) => l.id === web.id && l.x === web.x && l.z === web.z), 3);
        } else {
            await q.s.direct({ type: 'walkTo', x: dir === 'in' ? 2572 : 2575, z: 3124, running: true, reason: 'SDK yanille web step' });
            await q.waitUntil(done, 6);
        }
    }
}

export async function exitYanilleWebShackIfInside(q: QuestCtx): Promise<void> {
    const p = q.pos();
    if (!p || p.level !== 0 || p.worldX < 2566 || p.worldX > 2573 || p.worldZ < 3119 || p.worldZ > 3126) return;
    if (q.cheb(2573, 3124) > 1) {
        await q.s.direct({ type: 'walkTo', x: 2573, z: 3124, running: true, reason: 'SDK exit yanille web shack' });
        await q.waitUntil(() => q.cheb(2573, 3124) <= 1, 10);
    }
    await slashYanilleWeb(q, 'out');
}

export async function run(ctx: RunnerContext): Promise<void> {
    const { helpers } = ctx;
    const q = await ctx.openQuest({ cap: 300000, eatAt: 60, food: [ID.shark, ID.swordfish, ID.lobster, ID.cake], lumbridgeOk: true, burst: true });
    if ((q.pos()?.worldZ ?? 0) > 9000 && q.hp() < 39) q.planLowHp(true);

    try {
        assertSweep15Start(q, helpers, 'LOOP_B');
        await exitArdyDruidTowerIfInside(q);
        await exitYanilleWebShackIfInside(q);

        // ==================================================================
        // Part B1: Ogre Enclave Blue Dragons -> Ranged 99 + Prayer bones + Blue D'hide
        // ==================================================================
        if ((q.pos()?.worldZ ?? 0) > 9000) {
            const useGuard = hasSessionPrayerGuard(q.s?.sdk);
            const setStartPrayer = async (idx: number, on: boolean) => {
                if (useGuard) return;
                const pts = q.st()?.prayers?.prayerPoints ?? 0;
                const active = !!q.st()?.prayers?.activePrayers?.[idx];
                if (active !== on && (!on || pts > 0)) {
                    await q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK enclave start prayer' }).catch(() => {});
                    await waitTicks(q.s, 1);
                }
            };
            try {
                if (q.has(ID.dfs)) await helpers.equipById(q, ID.dfs).catch(() => {});
                if ((q.pos()?.worldZ ?? 9999) > 9421) await setStartPrayer(14, true);
                if (q.hp() < 39) {
                    const tunnelPfm = useGuard && (q.pos()?.worldZ ?? 9999) > 9421 ? protectSessionPrayer(q.s.sdk, 14) : null;
                    try {
                        if ((q.pos()?.worldZ ?? 0) > 9426) {
                            await q.walk('enclave safe south tunnel', [
                                { x: 2583, z: 9437, tol: 2 },
                                { x: 2582, z: 9426, tol: 2 },
                            ]);
                        }
                        // Walk straight into the mob-free south entrance tunnel (2588, 9416) bypassing WALK_DANGER
                        for (let attempt = 0; attempt < 8 && (q.pos()?.worldZ ?? 9999) > 9419; attempt++) {
                            await clearModals(q);
                            const curX = q.pos()?.worldX ?? 2581;
                            if (attempt >= 2 && curX < 2584) {
                                await q.s.direct({ type: 'walkTo', x: 2586, z: 9422, running: true, reason: 'SDK enclave tunnel mid' });
                                await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2584, 5);
                            }
                            await q.s.direct({ type: 'walkTo', x: 2588, z: 9416, running: true, reason: 'SDK enclave safe tunnel' });
                            await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) <= 9419, 6);
                        }
                    } finally {
                        tunnelPfm?.release();
                    }
                    await setStartPrayer(14, false);
                    if ((q.st()?.prayers?.prayerPoints ?? 0) > 12) await setStartPrayer(7, true);
                    const healDeadline = q.T() + 2600;
                    while ((q.pos()?.worldZ ?? 0) > 9000 && q.hp() < 39 && q.T() < healDeadline) {
                        await clearModals(q);
                        if ((q.st()?.prayers?.prayerPoints ?? 0) <= 12 && q.st()?.prayers?.activePrayers?.[7]) {
                            await setStartPrayer(7, false);
                        }
                        await waitTicks(q.s, 5);
                    }
                    await setStartPrayer(7, false);
                }
                q.planLowHp(false);
                if (q.has(ID.dfs)) await helpers.equipById(q, ID.dfs).catch(() => {});
                await setStartPrayer(14, true);
                const exitPfm = useGuard ? protectSessionPrayer(q.s.sdk, 14) : null;
                let lastStartExitToggle = -10;
                const offStartExit = useGuard ? () => {} : q.s.onTick(() => {
                    const stW = q.st();
                    const pts = stW?.prayers?.prayerPoints ?? 0;
                    const pOn = !!stW?.prayers?.activePrayers?.[14];
                    const nowTick = q.T();
                    if (pts > 0 && !pOn && nowTick - lastStartExitToggle >= 2) {
                        lastStartExitToggle = nowTick;
                        void q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK enclave exit guard' }).catch(() => {});
                    }
                });
                try {
                    await q.walk('enclave startup exit', [
                        { x: 2584, z: 9426, tol: 2 },
                        { x: 2582, z: 9454, tol: 3 },
                        { x: 2587, z: 9464, tol: 2 },
                        { x: 2598, z: 9467, tol: 1 },
                    ]);
                    const exitCave = q.findLoc(l => /cave|exit/i.test(l.name) && l.distance <= 8);
                    if (exitCave) {
                        await q.opLoc(exitCave, 1);
                        await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 4000, 15);
                    }
                } finally {
                    exitPfm?.release();
                    offStartExit();
                }
                await setStartPrayer(14, false);
            } finally {
                q.planLowHp(false);
            }
        }
        if (q.cheb(3222, 3218) <= 30 && !q.has(ID.dfs) && !(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.dfs)) {
            await reclaimAntiDragonShieldFromDuke(q, helpers);
        }
        const originBank = findNearestBank(q);
        await smartTravel(q, `to ${originBank.name} loop-b`, { x: originBank.x, z: originBank.z, level: originBank.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());
        await ensureTransportWarchest(q, {
            minCoins: 5_000,
            targetCoins: 15_000,
            minLaw: 15,
            targetLaw: 30,
            ensureStaves: true,
            reopenBank: true,
        });
        await rechargeGloriesAtHeroes(q);
        if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());

        const computeDragonPlanNow = () =>
            computeLoopBDragonPlan({
                rangedXp: q.xp('Ranged'),
                prayerXp: q.xp('Prayer'),
                craftingXp: q.xp('Crafting'),
                dragonBonesTotal: bankCount(q, ID.dragonBones),
                blueHidesTotal: bankCount(q, ID.blueHide),
                blueLeatherTotal: bankCount(q, ID.blueLeather),
                goldBarsTotal: bankCount(q, ID.goldBar),
                diamondsTotal: bankCount(q, ID.diamond),
                rubiesTotal: bankCount(q, ID.ruby),
                emeraldsTotal: bankCount(q, ID.emerald),
                sapphiresTotal: bankCount(q, ID.sapphire),
                ringMouldOwned: bankCount(q, ID.ringMould) > 0,
            });

        const initialDragonPlan = computeDragonPlanNow();
        const dragStartTick = q.T();
        const dragStartXp = q.xp('Ranged');
        let dragonKills = 0;
        let bonesLooted = 0;
        let hidesLooted = 0;
        let maxHpLost = 0;
        let totalDamageTaken = 0;
        let prevHp = q.hp();
        let arrowRestockAttempts = 0;
        let dfsReclaimAttempts = 0;
        const triedFoodShops = new Set<string>();

        const recordHp = () => {
            const hpNow = q.hp();
            if (hpNow < prevHp) {
                const dmg = prevHp - hpNow;
                totalDamageTaken += dmg;
                if (dmg > maxHpLost) maxHpLost = dmg;
            }
            prevHp = hpNow;
        };

        if (!initialDragonPlan.needBlueDragons) {
            console.log(`[LOOP_B] Skipping Part B1 Blue Dragons (Ranged=${q.xp('Ranged')}, bones=${bankCount(q, ID.dragonBones)}, hides=${bankCount(q, ID.blueHide)}, craftRemAfterBanked=${initialDragonPlan.craftRemAfterBanked})`);
            const needAlKharidRun = bankCount(q, ID.blueHide) > 0 || bankCount(q, ID.blueLeather) > 0 || (q.xp('Crafting') < XP_99 && bankCount(q, ID.goldBar) > 0);
            if (needAlKharidRun) {
                const duelId = DUELING_IDS.find(id => bankCount(q, id) > 0);
                await helpers.withdrawIds(q, [
                    ...(duelId ? [{ id: duelId, amount: 1 }] : []),
                    { id: ID.lawRune, amount: Math.min(6, bankCount(q, ID.lawRune)) },
                    { id: ID.airRune, amount: Math.min(18, bankCount(q, ID.airRune)) },
                    { id: ID.earthRune, amount: Math.min(6, bankCount(q, ID.earthRune)) },
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffEarth) > 0 ? [{ id: ID.staffEarth, amount: 1 }] : []),
                ]);
            }
            await helpers.closeBankChecked(q);
        } else {
        await helpers.closeBankChecked(q);
        while (true) {
            await smartTravel(q, 'to yanille bank dragon loop', YANILLE_BANK);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            const planNow = computeDragonPlanNow();
            const bonesBanked = bankCount(q, ID.dragonBones);
            const hidesBanked = bankCount(q, ID.blueHide);
            const bonesNeeded = planNow.bonesNeeded;
            const hidesNeeded = planNow.hidesStillNeed + hidesBanked;
            if (!planNow.needBlueDragons) {
                if (hidesBanked > 0 && q.xp('Crafting') < XP_99) {
                    const duelId = DUELING_IDS.find(id => bankCount(q, id) > 0);
                    await helpers.withdrawIds(q, [
                        ...(duelId ? [{ id: duelId, amount: 1 }] : []),
                        { id: ID.lawRune, amount: Math.min(4, bankCount(q, ID.lawRune)) },
                        { id: ID.airRune, amount: Math.min(12, bankCount(q, ID.airRune)) },
                        { id: ID.earthRune, amount: Math.min(4, bankCount(q, ID.earthRune)) },
                        ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                        ...(bankCount(q, ID.staffEarth) > 0 ? [{ id: ID.staffEarth, amount: 1 }] : []),
                    ]);
                }
                await helpers.closeBankChecked(q);
                break;
            }

            const eqCount = (id: number) => (q.st()?.equipment ?? [])
                .filter((e: any) => e?.id === id)
                .reduce((n: number, e: any) => n + (e.count ?? 1), 0);
            const hasDfs = bankCount(q, ID.dfs) + eqCount(ID.dfs) > 0;
            if (!hasDfs) {
                if (dfsReclaimAttempts >= 2) {
                    throw new Error('Missing Anti-dragon shield (1540) after reclaiming from Duke Horacio');
                }
                dfsReclaimAttempts++;
                await helpers.withdrawIds(q, [
                    ...(bankCount(q, ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(10, bankCount(q, ID.airRune)) }] : []),
                    ...(bankCount(q, ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(5, bankCount(q, ID.lawRune)) }] : []),
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                await reclaimAntiDragonShieldFromDuke(q, helpers);
                continue;
            }
            const useMeleeDrag = q.xp('Ranged') >= XP_99;
            const bowId = [ID.magicShortbow, ID.yewShortbow].find(id => bankCount(q, id) + eqCount(id) > 0) ?? ID.yewShortbow;
            const arrowId = [ID.runeArrow, ID.adamantArrow, ID.mithrilArrow].find(id => bankCount(q, id) + eqCount(id) >= 50)
                ?? (bankCount(q, ID.coins) < 8000
                    ? [ID.runeArrow, ID.adamantArrow, ID.mithrilArrow].find(id => bankCount(q, id) + eqCount(id) >= 20)
                    : undefined);
            if (!useMeleeDrag) {
                if (!arrowId) {
                    if (arrowRestockAttempts >= 3) {
                        throw new Error('Out of Ranged arrows (888/890/892) after Ranging Guild restock attempts');
                    }
                    arrowRestockAttempts++;
                    await restockArrowsAtRangingGuild(q, helpers);
                    continue;
                }
                if (bankCount(q, bowId) + eqCount(bowId) === 0) {
                    throw new Error('Missing Yew/Magic shortbow for Blue Dragons');
                }
            }
            const meleeWepId = [ID.dragonLong, ID.dragonMace, ID.runeScimitar, ID.runeLong, ID.daggerDragon, ID.excalibur].find(id => bankCount(q, id) > 0);
            const arrowAvail = arrowId ? bankCount(q, arrowId) : 0;
            const rHelm = [ID.archerHelm, ID.berserkerHelm, ID.runeFullHelm, ID.blackFullHelm].find(id => bankCount(q, id) > 0);
            const rAmmy = [ID.amuletPower, ID.amuletStr].find(id => bankCount(q, id) > 0);
            const rBody = useMeleeDrag
                ? [ID.runePlatebody, ID.runeChain, ID.blackPlatebody, ID.blackBody, ID.blueBody].find(id => bankCount(q, id) > 0)
                : [ID.blackBody, ID.blueBody, ID.dhideBody].find(id => bankCount(q, id) > 0);
            const rLegs = useMeleeDrag
                ? [ID.runeLegs, ID.blackPlatelegs, ID.blackChaps, ID.blueChaps].find(id => bankCount(q, id) > 0)
                : [ID.blackChaps, ID.blueChaps, ID.dhideChaps].find(id => bankCount(q, id) > 0);
            const rVamb = [ID.blackVambs, ID.blueVambs, ID.dhideVambs].find(id => bankCount(q, id) > 0);
            const rBoot = useMeleeDrag
                ? [ID.climbingBoots, ID.bootsOfLightness].find(id => bankCount(q, id) > 0)
                : [ID.bootsOfLightness, ID.climbingBoots].find(id => bankCount(q, id) > 0);
            const rCape = bankCount(q, ID.capeOfLegends) > 0 ? ID.capeOfLegends : undefined;

            const foodSummary = countBankFoodItems(q.st()?.bank?.items ?? [], q.inv());
            if (foodSummary.totalItems < 6 && foodSummary.totalHeal < 70) {
                const foodBuyRes = await ensureFoodStock(q, helpers, { minCount: 6, minHeal: 70, triedShops: triedFoodShops });
                if (!foodBuyRes.ok) {
                    throw new Error(`No cooked food available for Blue Dragons (items=${foodBuyRes.totalItems}, heal=${foodBuyRes.totalHeal})`);
                }
                continue;
            }
            // Heal up at bank before entering Enclave so HP starts safely above HP_FLOOR
            const maxHp = helpers.skillLvl(q, 'Hitpoints') || 99;
            if (q.hp() <= maxHp - 20 && foodSummary.totalItems >= 8) {
                const healTake = Math.min(4, foodSummary.totalItems - 6);
                if (healTake > 0) {
                    await withdrawMixedBankFood(q, helpers, healTake);
                    await helpers.closeBankChecked(q);
                    while (q.hp() <= maxHp - 12 && countBankFoodItems([], q.inv()).totalItems > 0) {
                        const fItem = q.inv().find((i: any) => countBankFoodItems([], [i]).totalItems > 0);
                        if (!fItem) break;
                        const hpBefore = q.hp();
                        await q.s.direct({ type: 'useInventoryItem', slot: fItem.slot, optionIndex: 1, reason: 'SDK bank heal' });
                        await q.waitUntil(() => q.hp() > hpBefore, 4);
                    }
                    await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set());
                }
            }
            const escapeRingId = DUELING_IDS.find(id => bankCount(q, id) > 0);
            // Ranged safespot carries <=6 emergency food (+DFS) freeing ~19 loot slots while keeping a safety reserve
            const foodWant = useMeleeDrag ? 14 : 6;
            const minFoodStop = useMeleeDrag ? 2 : 1;
            const invFoodCount = () => countBankFoodItems([], q.inv()).totalItems;
            await helpers.withdrawIds(q, [
                ...(useMeleeDrag
                    ? (meleeWepId ? [{ id: meleeWepId, amount: 1 }] : [])
                    : [
                          { id: bowId, amount: 1 },
                          ...(arrowAvail > 0 || eqCount(arrowId!) > 0 ? [{ id: arrowId!, amount: Math.min(500, arrowAvail + eqCount(arrowId!)) }] : []),
                      ]),
                ...(hasDfs ? [{ id: ID.dfs, amount: 1 }] : []),
                ...(rHelm ? [{ id: rHelm, amount: 1 }] : []),
                ...(rAmmy ? [{ id: rAmmy, amount: 1 }] : []),
                ...(rBody ? [{ id: rBody, amount: 1 }] : []),
                ...(rLegs ? [{ id: rLegs, amount: 1 }] : []),
                ...(rVamb ? [{ id: rVamb, amount: 1 }] : []),
                ...(rBoot ? [{ id: rBoot, amount: 1 }] : []),
                ...(rCape ? [{ id: rCape, amount: 1 }] : []),
                ...(escapeRingId ? [{ id: escapeRingId, amount: 1 }] : []),
            ]);
            await withdrawMixedBankFood(q, helpers, foodWant);
            await helpers.closeBankChecked(q);
            if (useMeleeDrag) {
                if (meleeWepId && q.has(meleeWepId)) await helpers.equipById(q, meleeWepId);
                if (hasDfs && q.has(ID.dfs)) await helpers.equipById(q, ID.dfs);
            } else {
                if (arrowId && q.has(arrowId)) await helpers.equipById(q, arrowId);
                // Keep Anti-dragon shield equipped on the walk into the Enclave; equip bow once at SAFESPOT
                if (hasDfs && q.has(ID.dfs)) await helpers.equipById(q, ID.dfs);
                else if (q.has(bowId)) await helpers.equipById(q, bowId);
            }
            for (const gid of [rHelm, rAmmy, rBody, rLegs, rVamb, rBoot, rCape]) {
                if (gid && q.has(gid)) await helpers.equipById(q, gid).catch(() => {});
            }
            if (!q.has(ID.dfs) && eqCount(ID.dfs) === 0) {
                throw new Error('Refusing to enter Ogre Enclave without Anti-dragon shield (1540)');
            }

            // Recharge Prayer only when critically low (< 22) to avoid mid-trip Duel Arena -> CW ring detours
            if ((q.st()?.prayers?.prayerPoints ?? 0) < 22) {
                await rechargePrayerOptimal(q, {
                    minMissing: 25,
                    fallbackAltar: { id: 409, x: 2618, z: 3115, standX: 2617, standZ: 3114 },
                });
            }

            // Walk Yanille Bank -> Gu'Tanoth west city gate (2504,3062) -> Enclave Guard (2506,3038)
            await smartTravel(q, 'to gutanoth west gate loop-b', { x: 2505, z: 3063, tol: 2 });
            const cityGate = q.findLoc(l => /gate/i.test(l.name) && l.x <= 2506 && l.z >= 3060 && l.z <= 3066);
            if (cityGate) {
                await q.opLoc(cityGate, 1);
                await waitTicks(q.s, 3);
            }
            await walkTo(q, 2506, 3038, 2);
            const guardNpc = (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === 870 || /enclave guard/i.test(n.name ?? ''));
            if (guardNpc) await walkTo(q, guardNpc.x, guardNpc.z, 2);
            await q.talk('enclave guard', /enclave guard|ogre guard|enclave/i, [/i want to go in there/i], () => (q.pos()?.worldZ ?? 0) > 9000, { x: 2507, z: 3038 }, 25);
            if ((q.pos()?.worldZ ?? 0) < 9000) throw new Error('Could not enter Ogre Enclave');

            if (q.st()?.autoRetaliateEnabled !== true) {
                await q.s.direct({ type: 'clickComponent', componentId: 150, reason: 'SDK' });
                await q.waitUntil(() => q.st()?.autoRetaliateEnabled === true, 4);
                if (q.st()?.autoRetaliateEnabled !== true) {
                    await q.s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
                    await q.waitUntil(() => q.st()?.autoRetaliateEnabled === true, 4);
                }
            }
            const SAFESPOT = { x: 2587, z: 9447 };
            const dragonFlicker = createPrayerFlicker(14);
            const setPfmSolid = async (on: boolean) => {
                if (hasSessionPrayerGuard(q.s?.sdk)) { dragonFlicker.reset(); return; }
                const pts = q.st()?.prayers?.prayerPoints ?? 0;
                const pOn = !!q.st()?.prayers?.activePrayers?.[14];
                if (on && pts > 0 && !pOn) {
                    await q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                } else if (!on && pOn) {
                    await q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                }
                dragonFlicker.reset();
            };
            const withDragonProtection = async (fn: () => Promise<void>) => {
                if (hasDfs && q.has(ID.dfs)) await helpers.equipById(q, ID.dfs).catch(() => {});
                if (hasSessionPrayerGuard(q.s?.sdk)) {
                    const guardProtect = protectSessionPrayer(q.s.sdk, 14);
                    try {
                        await fn();
                    } finally {
                        guardProtect.release();
                    }
                    return;
                }
                await setPfmSolid(true);
                let lastToggleTick = -10;
                const offWatch = q.s.onTick(() => {
                    const stWatch = q.st();
                    const pts = stWatch?.prayers?.prayerPoints ?? 0;
                    const pOn = !!stWatch?.prayers?.activePrayers?.[14];
                    const nowTick = q.T();
                    if (pts > 0 && !pOn && nowTick - lastToggleTick >= 2) {
                        lastToggleTick = nowTick;
                        void q.s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK dragon guard' }).catch(() => {});
                    }
                });
                try {
                    await fn();
                } finally {
                    offWatch();
                }
            };

            let lastDropCount = 0;
            const dragonGuard = createOwnKillLootGuard();
            const offDrag = q.s.onTick(() => dragonGuard.observe(q.st(), q.T()));
            try {
                if (useMeleeDrag) {
                    if (meleeWepId && q.has(meleeWepId)) await helpers.equipById(q, meleeWepId).catch(() => {});
                    if (hasDfs && q.has(ID.dfs)) await helpers.equipById(q, ID.dfs).catch(() => {});
                    const bones0 = q.cnt(ID.dragonBones);
                    const hides0 = q.cnt(ID.blueHide);
                    await fastKillAndLoot(q, {
                        label: 'enclave-blue-dragons-melee',
                        guard: dragonGuard,
                        npcFilter: n => /blue dragon/i.test(n.name ?? ''),
                        lootIds: [ID.dragonBones, ID.blueHide],
                        includeGlobalNonStackable: false,
                        done: () =>
                            invFoodCount() <= 2 ||
                            q.inv().length >= 27 ||
                            (bonesBanked + q.cnt(ID.dragonBones) >= bonesNeeded && hidesBanked + q.cnt(ID.blueHide) >= hidesNeeded),
                        recenter: { x: 2582, z: 9444, radius: 6 },
                        maxLootDist: 14,
                        prayerIndex: 14,
                        prayerMode: 'flick',
                        maxTicks: 2400,
                    });
                    const bGain = q.cnt(ID.dragonBones) - bones0;
                    const hGain = q.cnt(ID.blueHide) - hides0;
                    bonesLooted += bGain;
                    hidesLooted += hGain;
                    dragonKills += Math.max(bGain, hGain);
                } else {
                await withDragonProtection(() => walkTo(q, SAFESPOT.x, SAFESPOT.z, 0));
                await setPfmSolid(false);
                if (arrowId && q.has(arrowId)) await helpers.equipById(q, arrowId).catch(() => {});
                if (q.has(bowId)) await helpers.equipById(q, bowId).catch(() => {});
                await ensureRangedRapidStyle(q);
                const wornAmmo = () => arrowId
                    ? (q.st()?.equipment ?? []).filter((e: any) => e?.id === arrowId).reduce((n: number, e: any) => n + (e.count ?? 1), 0)
                    : 0;
                let activeDragonIndex = -1;
                let noDragonTicks = 0;
                const pulledDragonCooldown = new Map<number, number>();
                const msgCursorOf = (m: any) => typeof m?.observationId === 'number' ? m.observationId : (typeof m?.tick === 'number' ? m.tick : -1);
                const hasLivingActiveDragon = () => {
                    if (activeDragonIndex < 0) return false;
                    const stNow = q.st();
                    const cur = (stNow?.nearbyNpcs ?? []).find((n: any) => n.index === activeDragonIndex && /blue dragon/i.test(n.name) && n.hp !== 0);
                    return !!cur && isAlcoveSafespotDragon(cur, SAFESPOT, 7) && !isNpcTargetingOtherPlayer(stNow, cur, resolveSelfSlot(stNow, q.s?.client));
                };
                while (
                    invFoodCount() > minFoodStop &&
                    q.inv().length < 26 &&
                    (q.xp('Ranged') < XP_99 || bonesBanked + q.cnt(ID.dragonBones) < bonesNeeded || hidesBanked + q.cnt(ID.blueHide) < hidesNeeded)
                ) {
                    await clearModals(q);
                    recordHp();
                    dragonGuard.observe(q.st(), q.T());

                    const commitKill = hasLivingActiveDragon();
                    const safespotLootIds = [ID.dragonBones, ID.blueHide, ...(arrowId ? [arrowId] : []), ...GLOBAL_IRONMAN_STACKABLE_LOOT];
                    const safespotStackableSet = new Set<number>([...GLOBAL_IRONMAN_STACKABLE_SET, ...(arrowId ? [arrowId] : [])]);
                    const firstLoot = !commitKill ? dragonGuard.findSafeLoot(q.st(), safespotLootIds, q.T(), { maxDistance: 14, stackableIds: safespotStackableSet }) : null;
                    if (firstLoot && q.inv().length < 28) {
                        await withDragonProtection(async () => {
                            for (let lPick = 0; lPick < 4 && q.inv().length < 28; lPick++) {
                                dragonGuard.observe(q.st(), q.T());
                                const prevBones = q.cnt(ID.dragonBones);
                                const prevHides = q.cnt(ID.blueHide);
                                const picked = await pickupSafeGroundItem(q, dragonGuard, safespotLootIds, { maxDistance: 14, stackableIds: safespotStackableSet, timeoutTicks: 8 });
                                recordHp();
                                if (!picked) break;
                                bonesLooted += Math.max(0, q.cnt(ID.dragonBones) - prevBones);
                                hidesLooted += Math.max(0, q.cnt(ID.blueHide) - prevHides);
                                if (dragonKills < Math.max(bonesLooted, hidesLooted)) dragonKills = Math.max(bonesLooted, hidesLooted);
                            }
                            await walkTo(q, SAFESPOT.x, SAFESPOT.z, 0);
                        });
                        await setPfmSolid(false);
                        if (arrowId && q.has(arrowId)) await helpers.equipById(q, arrowId).catch(() => {});
                        if (q.has(bowId)) await helpers.equipById(q, bowId).catch(() => {});
                        await ensureRangedRapidStyle(q);
                        continue;
                    }

                    if (arrowId && q.has(arrowId) && wornAmmo() < 12) {
                        await helpers.equipById(q, arrowId).catch(() => {});
                    }
                    if (!commitKill && arrowId && wornAmmo() < 12) {
                        const arrowDrop = dragonGuard.findSafeLoot(q.st(), [arrowId], q.T(), { maxDistance: 14 });
                        if (arrowDrop) {
                            await withDragonProtection(async () => {
                                for (let aPick = 0; aPick < 4 && wornAmmo() < 25; aPick++) {
                                    dragonGuard.observe(q.st(), q.T());
                                    const got = await pickupSafeGroundItem(q, dragonGuard, [arrowId], { maxDistance: 14, stackableIds: new Set([arrowId]), timeoutTicks: 6 });
                                    recordHp();
                                    if (!got) break;
                                }
                                await walkTo(q, SAFESPOT.x, SAFESPOT.z, 0);
                            });
                            await setPfmSolid(false);
                            if (arrowId && q.has(arrowId)) await helpers.equipById(q, arrowId).catch(() => {});
                            if (q.has(bowId)) await helpers.equipById(q, bowId).catch(() => {});
                            await ensureRangedRapidStyle(q);
                            continue;
                        }
                    }
                    if (arrowId && wornAmmo() === 0 && !q.has(arrowId)) {
                        console.log('[loop-b] Blue Dragons 0 arrows left; exiting cleanly');
                        break;
                    }

                    if (invFoodCount() <= minFoodStop || q.inv().length >= 26) break;
                    if (q.cheb(SAFESPOT.x, SAFESPOT.z) > 0) {
                        await withDragonProtection(() => walkTo(q, SAFESPOT.x, SAFESPOT.z, 0));
                        await setPfmSolid(false);
                    }
                    if (q.has(bowId)) await helpers.equipById(q, bowId).catch(() => {});
                    await ensureRangedRapidStyle(q);

                    const stNow = q.st();
                    const npcs: any[] = stNow?.nearbyNpcs ?? [];
                    const selfSlot = resolveSelfSlot(stNow, q.s?.client);
                    const safespotDragons = npcs.filter((n: any) =>
                        /blue dragon/i.test(n.name) &&
                        n.hp !== 0 &&
                        (pulledDragonCooldown.get(n.index) ?? -1) <= q.T() &&
                        isAlcoveSafespotDragon(n, SAFESPOT, 7) &&
                        !isNpcTargetingOtherPlayer(stNow, n, selfSlot),
                    );
                    const stickyDragon = activeDragonIndex >= 0
                        ? safespotDragons.find((n: any) => n.index === activeDragonIndex)
                        : undefined;
                    const fightingMe = safespotDragons.find((n: any) => isNpcTargetingMe(stNow, n, selfSlot));
                    const uncontested = [...safespotDragons]
                        .sort((a: any, b: any) => (a.inCombat ? 1 : 0) - (b.inCombat ? 1 : 0) || a.distance - b.distance)[0];
                    const dragon = stickyDragon ?? fightingMe ?? uncontested;
                    if (!dragon) {
                        activeDragonIndex = -1;
                        noDragonTicks += 2;
                        if (q.cheb(SAFESPOT.x, SAFESPOT.z) > 0) {
                            await withDragonProtection(() => walkTo(q, SAFESPOT.x, SAFESPOT.z, 0));
                            await setPfmSolid(false);
                        }
                        if (noDragonTicks >= 40) {
                            noDragonTicks = 0;
                            if (q.inv().length >= 16) break;
                            await withDragonProtection(() => walkTo(q, 2582, 9446, 0));
                            await waitTicks(q.s, 2);
                            await withDragonProtection(() => walkTo(q, SAFESPOT.x, SAFESPOT.z, 0));
                            await setPfmSolid(false);
                        } else {
                            await waitTicks(q.s, 2);
                        }
                        continue;
                    }
                    noDragonTicks = 0;
                    activeDragonIndex = dragon.index;
                    const xpBefore = q.xp('Ranged');
                    const msgMark = (stNow?.gameMessages ?? []).reduce((mx: number, m: any) => Math.max(mx, msgCursorOf(m)), -1);
                    const seenBefore = new Set<string>((stNow?.groundItems ?? []).map((g: any) => `${g.id}:${g.x}:${g.z}:${g.count ?? 1}`));
                    let dX = dragon.x;
                    let dZ = dragon.z;
                    dragonGuard.noteAttacked(q.st(), dragon, q.T());
                    if (arrowId) dragonGuard.noteFiredAmmo(q.st(), dragon, arrowId, q.T());
                    await maybeTriggerWeaponSpecial(q, { minEnergy: 550 });
                    const op = dragon.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
                    await q.s.direct({ type: 'interactNpc', npcIndex: dragon.index, optionIndex: op, reason: 'SDK' });
                    let leftAlcove = false;
                    const died = await q.waitUntil(() => {
                        recordHp();
                        if (invFoodCount() <= minFoodStop && q.hp() < 55) return true;
                        if ((q.pos()?.worldX ?? SAFESPOT.x) !== SAFESPOT.x || (q.pos()?.worldZ ?? SAFESPOT.z) !== SAFESPOT.z) {
                            leftAlcove = true;
                            return true;
                        }
                        const cur = q.st()?.nearbyNpcs ?? [];
                        const n = cur.find((x: any) => x.index === dragon.index);
                        if (n && n.hp !== 0) {
                            dX = n.x;
                            dZ = n.z;
                            dragonGuard.noteAttacked(q.st(), n, q.T());
                        }
                        if (!n || n.hp === 0) return true;
                        return false;
                    }, 65);
                    if (leftAlcove) {
                        pulledDragonCooldown.set(dragon.index, q.T() + 20);
                        activeDragonIndex = -1;
                        await withDragonProtection(() => walkTo(q, SAFESPOT.x, SAFESPOT.z, 0));
                        await setPfmSolid(false);
                        if (arrowId && q.has(arrowId)) await helpers.equipById(q, arrowId).catch(() => {});
                        if (q.has(bowId)) await helpers.equipById(q, bowId).catch(() => {});
                        await ensureRangedRapidStyle(q);
                        continue;
                    }
                    if (invFoodCount() <= minFoodStop && q.hp() < 55) break;
                    if (died) activeDragonIndex = -1;
                    if (died && q.xp('Ranged') > xpBefore) {
                        dragonGuard.recordKillAt(dX, dZ, dragon.size ?? 1, q.lvl(), q.T(), dragon.index, dragon.id, seenBefore);
                        const groundNow = (q.st()?.groundItems ?? []).filter((g: any) => g.id === ID.dragonBones || g.id === ID.blueHide).length;
                        if (groundNow > lastDropCount) {
                            dragonKills += Math.max(1, Math.ceil((groundNow - lastDropCount) / 2));
                        }
                        lastDropCount = groundNow;
                    } else if (!died) {
                        const sawUnderAtk = (q.st()?.gameMessages ?? []).some((m: any) => msgCursorOf(m) > msgMark && /already under attack|someone else is fighting/i.test(m.text));
                        if (sawUnderAtk) {
                            activeDragonIndex = -1;
                            await waitTicks(q.s, 4);
                        }
                    }
                }
                }
            } finally {
                offDrag();
                await withDragonProtection(async () => {
                    await q.walk('enclave exit path', [{ x: 2582, z: 9454, tol: 3 }, { x: 2587, z: 9464, tol: 2 }, { x: 2598, z: 9467, tol: 1 }]);
                    const exitCave = q.findLoc(l => /cave|exit/i.test(l.name) && l.distance <= 8);
                    if (exitCave) {
                        await q.opLoc(exitCave, 1);
                        await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 4000, 15);
                    }
                });
                await setPfmSolid(false);
            }
        }
        }

        const dragTicks = q.T() - dragStartTick;
        const dragXpGain = q.xp('Ranged') - dragStartXp;
        console.log(`LOOP_B_DRAGONS ${JSON.stringify({
            kills: dragonKills,
            bonesLooted,
            hidesLooted,
            rangedEnd: q.xp('Ranged'),
            rangedXpGain: dragXpGain,
            ticksInclBankWalk: dragTicks,
            xpPerHr: xpPerHour(dragXpGain, dragTicks),
        })}`);

        // ==================================================================
        // Part B2: Unified Al Kharid Pass (Dommik Thread -> Tan & Craft D'hide
        //          -> Banked Gold Bar Gem Rings -> High Alch Noted Bodies)
        // ==================================================================
        const MAKE1_C = componentId('skill_multi3:make1_c');
        let bodiesToAlch = 0;
        let dommikAttempts = 0;
        let zeroProgressCraftIters = 0;
        let prevCraftMats = Number.POSITIVE_INFINITY;
        const sewLoadedBlueLeather = async (needKeepChaps: boolean) => {
            const needle = q.inv().find((i: any) => i.id === ID.needle);
            if (!needle) return;
            if (needKeepChaps && q.cnt(ID.blueLeather) >= 2 && q.xp('Crafting') < XP_99) {
                const leath = q.inv().find((i: any) => i.id === ID.blueLeather)!;
                await q.s.direct({ type: 'useItemOnItem', sourceSlot: needle.slot, targetSlot: leath.slot, reason: 'SDK' });
                await q.waitUntil(() => !!q.st()?.interface?.isOpen, 8);
                await q.s.direct({ type: 'clickComponent', componentId: MAKE1_C, reason: 'SDK' });
                await q.waitUntil(() => q.has(ID.blueChaps) || q.xp('Crafting') >= XP_99, 12);
                await clearModals(q);
            }
            if (q.cnt(ID.blueLeather) >= 3 && q.xp('Crafting') < XP_99) {
                const leath = q.inv().find((i: any) => i.id === ID.blueLeather)!;
                await q.s.direct({ type: 'useItemOnItem', sourceSlot: needle.slot, targetSlot: leath.slot, reason: 'SDK' });
                await q.waitUntil(() => !!q.st()?.interface?.isOpen, 8);
                await q.s.direct({ type: 'clickComponent', componentId: MAKE10_A, reason: 'SDK' });
                await q.waitUntil(() => q.cnt(ID.blueLeather) < 3 || q.xp('Crafting') >= XP_99, 40);
                await clearModals(q);
            }
            if (q.cnt(ID.blueLeather) >= 1 && q.xp('Crafting') < XP_99) {
                const leath = q.inv().find((i: any) => i.id === ID.blueLeather)!;
                await q.s.direct({ type: 'useItemOnItem', sourceSlot: needle.slot, targetSlot: leath.slot, reason: 'SDK' });
                await q.waitUntil(() => !!q.st()?.interface?.isOpen, 8);
                await q.s.direct({ type: 'clickComponent', componentId: MAKE10_B, reason: 'SDK' });
                await q.waitUntil(() => q.cnt(ID.blueLeather) === 0 || q.xp('Crafting') >= XP_99, 15);
                await clearModals(q);
            }
            bodiesToAlch += q.cnt(ID.blueBody);
        };

        const runAkCheck = initialDragonPlan.needBlueDragons
            || q.xp('Crafting') < XP_99
            || bodiesToAlch > 0;
        if (runAkCheck) {
            const checkBank = findNearestBank(q);
            await smartTravel(q, `to ${checkBank.name} craft check`, { x: checkBank.x, z: checkBank.z, level: checkBank.level ?? 0, tol: 2 });
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set([ID.coins, ID.thread]));
            const needAlKharidCraft = bankCount(q, ID.blueHide) > 0
                || bankCount(q, ID.blueLeather) > 0
                || (q.xp('Crafting') < XP_99 && bankCount(q, ID.goldBar) > 0 && bankCount(q, ID.ringMould) > 0)
                || bankCount(q, ID.blueBody) > 1;
            if (!needAlKharidCraft) {
                await helpers.closeBankChecked(q);
            } else {
                const duelId = DUELING_IDS.find(id => bankCount(q, id) > 0);
                await helpers.withdrawIds(q, [
                    ...(duelId ? [{ id: duelId, amount: 1 }] : []),
                    { id: ID.lawRune, amount: Math.min(4, bankCount(q, ID.lawRune)) },
                    { id: ID.airRune, amount: Math.min(12, bankCount(q, ID.airRune)) },
                    { id: ID.earthRune, amount: Math.min(4, bankCount(q, ID.earthRune)) },
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffEarth) > 0 ? [{ id: ID.staffEarth, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                await smartTravel(q, 'to al kharid bank loop-b', { x: 3269, z: 3167, level: 0, tol: 2 });

                for (;;) {
                    await walkTo(q, 3269, 3167, 2);
                    await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set([ID.coins, ID.thread]));
                    const totalHides = bankCount(q, ID.blueHide);
                    const totalLeather = bankCount(q, ID.blueLeather);
                    if ((totalHides === 0 && totalLeather === 0) || q.xp('Crafting') >= XP_99) {
                        break;
                    }
                    const curCraftMats = totalHides + totalLeather;
                    if (curCraftMats >= prevCraftMats) {
                        zeroProgressCraftIters++;
                    } else {
                        zeroProgressCraftIters = 0;
                        prevCraftMats = curCraftMats;
                    }
                    if (zeroProgressCraftIters >= 2) {
                        console.log(`[LOOP_B] Zero crafting material progress after ${zeroProgressCraftIters} passes; breaking leather loop cleanly`);
                        break;
                    }
                    const threadNeed = Math.max(5, Math.ceil((totalHides + totalLeather) / 3) + 5);
                    const needDommikThread = bankCount(q, ID.thread) + q.cnt(ID.thread) < threadNeed;
                    const hasNeedle = bankCount(q, ID.needle) + q.cnt(ID.needle) > 0;
                    if ((needDommikThread || !hasNeedle) && dommikAttempts < 3) {
                        dommikAttempts++;
                        await helpers.withdrawIds(q, [{ id: ID.coins, amount: Math.min(2000, bankCount(q, ID.coins) + q.cnt(ID.coins)) }]);
                        const bankThreadBefore = bankCount(q, ID.thread);
                        await helpers.closeBankChecked(q);
                        await walkTo(q, 3321, 3194, 2);
                        await buyShopResilient(q, /^dommik$/i, [
                            ...(needDommikThread ? [{ id: ID.thread, wantTotal: Math.max(30, threadNeed), stackable: true }] : []),
                            ...(!hasNeedle ? [{ id: ID.needle, wantTotal: 1, stackable: false }] : []),
                        ]).catch(() => {});
                        if (needDommikThread && q.cnt(ID.thread) === 0) {
                            await waitTicks(q.s, 20);
                            await buyShopResilient(q, /^dommik$/i, [
                                { id: ID.thread, wantTotal: Math.max(30, threadNeed), stackable: true },
                            ]).catch(() => {});
                        }
                        // Dommik empty: the other thread sellers nearest first (Varrock fancy dress shop
                        // varrock.inv:115, Rommik rimmington.inv:14), then back to Al Kharid bank.
                        const needleNow = q.cnt(ID.needle) > 0 || hasNeedle;
                        if ((needDommikThread && bankThreadBefore + q.cnt(ID.thread) < threadNeed) || !needleNow) {
                            await buyFromNearestSellers(q, 'thread', [
                                ...(needDommikThread ? [{ id: ID.thread, wantTotal: Math.max(30, threadNeed) - bankThreadBefore, stackable: true }] : []),
                                ...(!needleNow ? [{ id: ID.needle, wantTotal: 1, stackable: false }] : []),
                            ], { label: 'thread fallback', skipNpc: /^(dommik|fidelio|hamab)$/i, maxDist: 400 });
                            await smartTravel(q, 'thread fallback back to al kharid bank', { x: 3269, z: 3167, level: 0, tol: 2 });
                        }
                        await walkTo(q, 3269, 3167, 2);
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set([ID.coins, ID.thread]));
                    }
                    const threadAfterCheck = bankCount(q, ID.thread) + q.cnt(ID.thread);
                    if (threadAfterCheck === 0) {
                        console.log('[LOOP_B] No Thread available at Dommik or the fallback sellers; breaking leather loop cleanly');
                        break;
                    }
                    if (totalHides === 0 && totalLeather > 0) {
                        const lBatch = Math.min(24, totalLeather);
                        const needKeepLeatherChaps = bankCount(q, ID.blueChaps) === 0 && lBatch >= 2;
                        const threadStock = bankCount(q, ID.thread) + q.cnt(ID.thread);
                        await helpers.withdrawIds(q, [
                            { id: ID.needle, amount: 1 },
                            ...(threadStock > 0 && q.cnt(ID.thread) < 5 ? [{ id: ID.thread, amount: Math.min(threadNeed, threadStock) }] : []),
                            { id: ID.blueLeather, amount: lBatch },
                        ]);
                        await helpers.closeBankChecked(q);
                        await sewLoadedBlueLeather(needKeepLeatherChaps);
                        continue;
                    }
                    const batch = totalHides >= 24 ? 24 : totalHides >= 21 ? 21 : totalHides >= 18 ? 18 : totalHides;
                    const needKeepChaps = bankCount(q, ID.blueChaps) === 0 && totalHides >= 2;
                    const threadStock = bankCount(q, ID.thread) + q.cnt(ID.thread);
                    await helpers.withdrawIds(q, [
                        { id: ID.coins, amount: Math.min(2000, bankCount(q, ID.coins) + q.cnt(ID.coins)) },
                        { id: ID.needle, amount: 1 },
                        ...(threadStock > 0 && q.cnt(ID.thread) < 5 ? [{ id: ID.thread, amount: Math.min(threadNeed, threadStock) }] : []),
                        { id: ID.blueHide, amount: batch },
                    ]);
                    await helpers.closeBankChecked(q);

                    await walkTo(q, 3274, 3191, 2);
                    const tannerNpc = (q.st()?.nearbyNpcs ?? []).find((n: any) => /^tanner$/i.test(n.name));
                    const hideItem = q.inv().find((i: any) => i.id === ID.blueHide);
                    if (tannerNpc && hideItem) {
                        await q.s.direct({ type: 'useItemOnNpc', itemSlot: hideItem.slot, npcIndex: tannerNpc.index, reason: 'SDK' });
                        await q.waitUntil(() => !!q.st()?.interface?.isOpen, 12);
                    }
                    if (!q.st()?.interface?.isOpen) {
                        await q.talk('tanner', /^tanner$/i, [/yes please/i], () => !!q.st()?.interface?.isOpen, { x: 3274, z: 3191 }, 15);
                    }
                    await q.s.direct({ type: 'clickComponent', componentId: TAN_BLUE_ALL, reason: 'SDK' });
                    await q.waitUntil(() => q.cnt(ID.blueLeather) >= batch, 10);
                    await clearModals(q);
                    await sewLoadedBlueLeather(needKeepChaps);
                }

                // Craft any already-banked Gold bars + cut gems into high-XP rings while at Al Kharid Bank/Furnace
                await helpers.openBankChecked(q);
                const RING_TIERS = [
                    { gemId: ID.diamond, ringId: 1643, slot: 4 },
                    { gemId: ID.ruby, ringId: 1641, slot: 3 },
                    { gemId: ID.emerald, ringId: ID.emeraldRing, slot: 2 },
                    { gemId: ID.sapphire, ringId: 1637, slot: 1 },
                ] as const;
                for (const tier of RING_TIERS) {
                    while (q.xp('Crafting') < XP_99 && bankCount(q, ID.goldBar) > 0 && bankCount(q, tier.gemId) > 0 && bankCount(q, ID.ringMould) > 0) {
                        // One bar and one gem per ring: the batch must fit the free slots left after the mould.
                        const freeR = 28 - q.inv().length - (q.has(ID.ringMould) ? 0 : 1);
                        const batchR = Math.min(13, Math.floor(freeR / 2), bankCount(q, ID.goldBar), bankCount(q, tier.gemId));
                        if (batchR <= 0) throw new Error(`gem rings: no free slots (inv=${q.inv().length})`);
                        await helpers.withdrawIds(q, [
                            { id: ID.ringMould, amount: 1 },
                            { id: ID.goldBar, amount: batchR },
                            { id: tier.gemId, amount: batchR },
                        ]);
                        await helpers.closeBankChecked(q);
                        await walkTo(q, 3274, 3186, 2);
                        let madeR = 0;
                        while (madeR < batchR && q.has(ID.goldBar) && q.has(tier.gemId) && q.xp('Crafting') < XP_99) {
                            const f = q.findLoc((l: any) => /furnace/i.test(l.name ?? '') && l.distance <= 8);
                            if (!f) break;
                            const remR = batchR - madeR;
                            const opIdx = remR > 5 ? 3 : remR > 1 ? 2 : 1;
                            const beforeR = q.cnt(tier.ringId);
                            await q.useOnLoc(ID.goldBar, f);
                            await q.waitUntil(() => !!q.st()?.modalOpen || q.cnt(tier.ringId) > beforeR, 10);
                            await q.s.direct({ type: 'clickComponentWithOption', componentId: 4233, optionIndex: opIdx, slot: tier.slot, reason: `SDK craft ring ${tier.ringId}` });
                            await waitTicks(q.s, Math.min(12, Math.max(3, Math.min(remR, opIdx === 3 ? 10 : opIdx === 2 ? 5 : 1) * 3)));
                            const deltaR = Math.max(0, q.cnt(tier.ringId) - beforeR);
                            madeR += deltaR;
                            if (deltaR === 0) break;
                        }
                        await clearModals(q);
                        await walkTo(q, 3269, 3167, 2);
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set());
                    }
                }

                // High Alch all surplus Blue d'hide bodies noted (keep 1 blueBody in bank) right outside Al Kharid Bank
                await helpers.depositAllExceptIds(q, new Set([ID.coins]));
                const totalBlueBodies = bankCount(q, ID.blueBody);
                const keepOneBody = totalBlueBodies > 1 ? totalBlueBodies - 1 : 0;
                const natsAvail = bankCount(q, ID.natureRune);
                const hasStaffB = bankCount(q, ID.staffFire) > 0 || q.has(ID.staffFire) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffFire);
                const fireAvail = bankCount(q, ID.fireRune) + q.cnt(ID.fireRune);
                const rawAlchPlan = Math.min(keepOneBody, natsAvail, Math.max(bodiesToAlch, keepOneBody));
                const alchPlan = hasStaffB ? rawAlchPlan : Math.min(rawAlchPlan, Math.floor(fireAvail / 5));
                if (alchPlan > 0) {
                    await helpers.withdrawIds(q, [
                        ...(hasStaffB ? [{ id: ID.staffFire, amount: 1 }] : [{ id: ID.fireRune, amount: Math.min(alchPlan * 5, fireAvail) }]),
                        { id: ID.natureRune, amount: alchPlan },
                    ]);
                    const bodyEntry = (q.st()?.bank?.items ?? []).find((b: any) => b.id === ID.blueBody);
                    if (bodyEntry) {
                        await q.s.bot.withdrawItem(bodyEntry, alchPlan, { asNote: true });
                        await waitTicks(q.s, 2);
                    }
                    await helpers.closeBankChecked(q);
                    if (q.has(ID.staffFire)) await helpers.equipById(q, ID.staffFire);
                    let lastAlchTick = -10;
                    const notedBlueBodyId = ID.blueBody + 1;
                    const alchOne = () => {
                        if (q.T() - lastAlchTick < 5 || q.cnt(ID.natureRune) <= 0 || (!hasStaffB && q.cnt(ID.fireRune) < 5)) return;
                        const bNote = q.inv().find((i: any) => i.id === notedBlueBodyId || i.id === ID.blueBody);
                        if (!bNote) return;
                        lastAlchTick = q.T();
                        void q.s.direct({ type: 'spellOnItem', slot: bNote.slot, spellComponent: HIGH_ALCH_COMP, reason: 'SDK' });
                    };
                    while ((q.cnt(notedBlueBodyId) > 0 || q.cnt(ID.blueBody) > 0) && q.cnt(ID.natureRune) > 0 && (hasStaffB || q.cnt(ID.fireRune) >= 5)) {
                        alchOne();
                        await waitTicks(q.s, 1);
                    }
                    if (lastAlchTick >= 0) await waitTicks(q.s, 5);
                } else {
                    await helpers.closeBankChecked(q);
                }
            }
        }
        const craftRemPostB2 = Math.max(0, XP_99 - q.xp('Crafting'));
        if (craftRemPostB2 > 0 && craftRemPostB2 <= 15_000) {
            console.log(`[LOOP_B] Crafting residual ${craftRemPostB2} XP deferred to Camelot/Seers 1-inventory Flax spin in Loop C2`);
        }
        console.log(`LOOP_B_CRAFTING ${JSON.stringify({ craftEnd: q.xp('Crafting'), level: helpers.skillLvl(q, 'Crafting') })}`);

        // ==================================================================
        // Part B3: Monotonic Falador Secondary Prep -> Ardougne Chaos Druid
        //          Tower (51t from Ardy North Bank) -> Herblore 99
        // ==================================================================
        if (q.xp('Herblore') < XP_99) {
            const curBank = findNearestBank(q);
            await smartTravel(q, `to ${curBank.name} herblore start`, { x: curBank.x, z: curBank.z, level: curBank.level ?? 0, tol: 2 });
            try {
                await helpers.openBankChecked(q);
            } catch {
                await walkTo(q, curBank.x, curBank.z, 1);
                await waitTicks(q.s, 3);
                await helpers.openBankChecked(q);
            }
            await helpers.depositAllExceptIds(q, new Set());
            // Optional Serum book (+8,375 Herblore XP at Varrock Apothecary) ONLY when still in bank
            if (bankCount(q, ID.serumBook) > 0) {
                await helpers.withdrawIds(q, [
                    { id: ID.serumBook, amount: 1 },
                    { id: ID.airRune, amount: Math.min(20, bankCount(q, ID.airRune)) },
                    { id: ID.fireRune, amount: Math.min(5, bankCount(q, ID.fireRune)) },
                    { id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) },
                    { id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) },
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffFire) > 0 ? [{ id: ID.staffFire, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                await safeTeleWithStaff(q, 'varrock tele serum book', 'magic:varrock_teleport', 3213, 3424);
                await walkTo(q, 3196, 3404, 2);
                const apoth = (q.st()?.nearbyNpcs ?? []).find((n: any) => /^apothecary$/i.test(n.name));
                const sb = q.inv().find((i: any) => i.id === ID.serumBook);
                if (apoth && sb) {
                    await q.s.direct({ type: 'useItemOnNpc', itemSlot: sb.slot, npcIndex: apoth.index, reason: 'SDK' });
                    await q.converse([], () => !q.has(ID.serumBook) && !q.dialogOpen(), 30).catch(() => {});
                }
                const postSbBank = findNearestBank(q);
                await walkTo(q, postSbBank.x, postSbBank.z, 2);
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
            }

            // Eye of newt shops can sit at 0 (shared stock, scope=shared). After a sweep of every seller buys 0,
            // skip newt trips for NEWT_DRY_TICKS and brew only what the bank supports.
            const NEWT_DRY_TICKS = 2000;
            let newtDryUntilTick = -1;

            // Size pre-farm Eye of Newt + Snape grass in one monotonic Falador stop (0 backtracking)
            const herbRemNow = Math.max(0, XP_99 - q.xp('Herblore'));
            const bankedIritDemand = bankCount(q, ID.irit) + bankCount(q, ID.uIrit) + bankCount(q, 101);
            const bankedGuamDemand = bankCount(q, ID.guam) + bankCount(q, ID.uGuam) + bankCount(q, 91);
            const bankedSnapeDemand = bankCount(q, ID.ranarr) + bankCount(q, ID.uRanarr) + bankCount(q, 99) + bankCount(q, ID.avantoe) + bankCount(q, ID.uAvantoe) + bankCount(q, 103);
            const targetPreNewts = Math.min(135, Math.max(27, bankedIritDemand + bankedGuamDemand + Math.ceil(herbRemNow / 2400)));
            const needSnapeTrip = bankCount(q, ID.snapeGrass) < Math.max(20, Math.min(26, bankedSnapeDemand));
            let bankedNewts = bankCount(q, ID.eyeOfNewt);
            const needNewtTrips = bankedNewts < targetPreNewts;

            if (needSnapeTrip || needNewtTrips) {
                await helpers.withdrawIds(q, [
                    { id: ID.coins, amount: Math.min(2000, bankCount(q, ID.coins)) },
                    { id: ID.airRune, amount: Math.min(20, bankCount(q, ID.airRune)) },
                    { id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) },
                    { id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) },
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                if (q.cheb(2946, 3368) > 80) {
                    await safeTeleWithStaff(q, 'fally tele herb prep', 'magic:falador_teleport', 2965, 3378);
                }
                await walkTo(q, 2946, 3368, 2);
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set([ID.coins]));
                await helpers.closeBankChecked(q);

                if (needSnapeTrip) {
                    // Wait for regrowth (each snape grass makes a Prayer potion; practice: no wait cost +6,331 Herblore
                    // ticks in extra druid kills), but leave a patch after 40 ticks with no pickup. Live: other
                    // players took the grass and 97 ticks of pacing tripped the RUBBER_BAND abort (first warning at 48t).
                    const snapeDeadline = q.T() + 180;
                    const patches = [{ x: 2906, z: 3297 }, { x: 2917, z: 3274 }];
                    let patchIdx = 0;
                    let emptyPatches = 0;
                    await walkTo(q, patches[0]!.x, patches[0]!.z, 3).catch(() => {});
                    let lastPick = q.T();
                    while (q.inv().length < 27 && q.T() < snapeDeadline && emptyPatches < 2) {
                        const groundSnape = (q.st()?.groundItems ?? [])
                            .filter((g: any) => g.id === ID.snapeGrass && (g.distance ?? 99) <= 12)
                            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                        if (groundSnape) {
                            const before = q.cnt(ID.snapeGrass);
                            await q.s.direct({ type: 'pickupItem', x: groundSnape.x, z: groundSnape.z, itemId: groundSnape.id, reason: 'SDK snape grass' }).catch(() => {});
                            if (await q.waitUntil(() => q.cnt(ID.snapeGrass) > before, 4)) { lastPick = q.T(); emptyPatches = 0; }
                        } else if (q.T() - lastPick >= 40) {
                            emptyPatches++;
                            patchIdx = 1 - patchIdx;
                            await walkTo(q, patches[patchIdx]!.x, patches[patchIdx]!.z, 3).catch(() => {});
                            lastPick = q.T();
                        } else {
                            await waitTicks(q.s, 2);
                        }
                    }
                    console.log(`[LOOP_B] snape grass: held ${q.cnt(ID.snapeGrass)} emptyPatches=${emptyPatches}`);
                    await walkTo(q, 2946, 3368, 2);
                    await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set([ID.coins]));
                    await helpers.closeBankChecked(q);
                }

                if (needNewtTrips && q.T() >= newtDryUntilTick) {
                    // Eye of newt sellers nearest first: Jatix taverly.inv:28, Betty port_sarim.inv:50,
                    // Ogre merchant gutanoth.inv:29. A sweep that buys 0 marks the newt sources dry.
                    for (let trip = 0; trip < 5 && bankedNewts < targetPreNewts; trip++) {
                        const freeSlots = Math.max(1, 28 - q.inv().length);
                        const beforeN = q.cnt(ID.eyeOfNewt);
                        await buyFromNearestSellers(q, 'eye_of_newt', [
                            { id: ID.eyeOfNewt, wantTotal: Math.min(27, beforeN + freeSlots), stackable: false },
                        ], { label: 'newt prep' });
                        const boughtN = q.cnt(ID.eyeOfNewt) - beforeN;
                        const newtBank = findNearestBank(q);
                        await smartTravel(q, `to ${newtBank.name} newt deposit`, { x: newtBank.x, z: newtBank.z, level: newtBank.level ?? 0, tol: 2 });
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set([ID.coins]));
                        bankedNewts = bankCount(q, ID.eyeOfNewt);
                        if (boughtN <= 0) {
                            newtDryUntilTick = q.T() + NEWT_DRY_TICKS;
                            console.log(`[LOOP_B] eye of newt: 0 bought from every seller; no newt trip before tick ${newtDryUntilTick}`);
                            break;
                        }
                        if (bankedNewts >= targetPreNewts) break;
                        await helpers.closeBankChecked(q);
                    }
                }
                if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
                await helpers.withdrawIds(q, [
                    { id: ID.airRune, amount: Math.min(15, bankCount(q, ID.airRune)) },
                    { id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) },
                    { id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) },
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                await safeTeleWithStaff(q, 'ardougne tele herblore hub', 'magic:ardougne_teleport', 2661, 3301);
            } else {
                if (q.cheb(2616, 3332) > 80) {
                    await helpers.withdrawIds(q, [
                        { id: ID.airRune, amount: Math.min(15, bankCount(q, ID.airRune)) },
                        { id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) },
                        { id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) },
                        ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                        ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                    ]);
                    await helpers.closeBankChecked(q);
                    await safeTeleWithStaff(q, 'ardougne tele direct herb', 'magic:ardougne_teleport', 2661, 3301);
                } else {
                    await helpers.closeBankChecked(q);
                }
            }

            // Prefer Yanille Agility Dungeon (6+ Chaos Druids in open 10x10 chamber, m40_148.jm2) when Agility >= 57;
            // reserve the 4-spawn 4x5 Ardougne tower for <57 Agility accounts.
            const useArdyDruids = helpers.skillLvl(q, 'Agility') < 57 && helpers.skillLvl(q, 'Thieving') >= 46;
            const HERB_HUB_BANK = useArdyDruids ? { x: 2616, z: 3332 } : YANILLE_BANK;
            const druidStartTick = q.T();
            let druidKills = 0;
            let herbsLooted = 0;
            const CLEAN_RECIPES: Array<{ clean: number; unf: number; sec: number }> = [
                { clean: ID.torstol, unf: 111, sec: ID.jangerberries },
                { clean: ID.lantadyme, unf: 2483, sec: ID.dragonScaleDust },
                { clean: ID.dwarfWeed, unf: 109, sec: ID.wineOfZamorak },
                { clean: ID.cadantine, unf: 107, sec: ID.whiteBerries },
                { clean: ID.kwuarm, unf: 105, sec: ID.limpwurt },
                { clean: ID.snapdragon, unf: 3004, sec: ID.redSpidersEggs },
                { clean: ID.avantoe, unf: 103, sec: ID.snapeGrass },
                { clean: ID.irit, unf: 101, sec: ID.eyeOfNewt },
                { clean: ID.ranarr, unf: 99, sec: ID.snapeGrass },
                { clean: ID.harralander, unf: 97, sec: ID.chocolateDust },
                { clean: ID.toadflax, unf: 3002, sec: ID.toadsLegs },
                { clean: ID.tarromin, unf: 95, sec: ID.ashes },
                { clean: ID.marrentill, unf: 93, sec: ID.unicornDust },
                { clean: ID.guam, unf: 91, sec: ID.eyeOfNewt },
            ];
            // Aemad vials (ardougne_east.inv:65, 500 stock, restock rate 30) refill over time: retry after a cooldown, not never.
            const AEMAD_RETRY_TICKS = 1500;
            let aemadEmptyUntilTick = -1;

            while (q.xp('Herblore') < XP_99) {
                await smartTravel(q, `to herblore hub bank`, { x: HERB_HUB_BANK.x, z: HERB_HUB_BANK.z, level: 0, tol: 2 });
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());

                // 1) Clean all banked unid herbs (5/t)
                for (const uid of ALL_HERB_IDS) {
                    const cnt = bankCount(q, uid);
                    if (cnt > 0 && q.xp('Herblore') < XP_99) {
                        await helpers.withdrawIds(q, [{ id: uid, amount: Math.min(28, cnt) }]);
                        await helpers.closeBankChecked(q);
                        const unids = q.inv().filter((i: any) => i.id === uid);
                        await batchProcess5PerTick(q, unids, it => {
                            if (q.xp('Herblore') >= XP_99) return Promise.resolve();
                            return q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK' });
                        });
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set());
                    }
                }

                // 1b) If Eye of Newt ran empty mid-farm while >= 15 Guam/Irit sit in bank, restock up to 54 from the
                //     nearest seller with stock. Skipped while the newt sources are marked dry.
                if (bankCount(q, ID.eyeOfNewt) === 0 && (bankCount(q, ID.irit) + bankCount(q, ID.guam)) >= 15 && q.T() >= newtDryUntilTick) {
                    await helpers.withdrawIds(q, [
                        { id: ID.coins, amount: Math.min(1000, bankCount(q, ID.coins)) },
                        { id: ID.airRune, amount: Math.min(20, bankCount(q, ID.airRune)) },
                        { id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) },
                        { id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) },
                        ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                        ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                    ]);
                    await helpers.closeBankChecked(q);
                    for (let j = 0; j < 2; j++) {
                        const beforeMid = q.cnt(ID.eyeOfNewt);
                        await buyFromNearestSellers(q, 'eye_of_newt', [{ id: ID.eyeOfNewt, wantTotal: 27, stackable: false }], { label: 'newt restock' });
                        const boughtMid = q.cnt(ID.eyeOfNewt) - beforeMid;
                        const midBank = findNearestBank(q);
                        await smartTravel(q, `to ${midBank.name} newt restock deposit`, { x: midBank.x, z: midBank.z, level: midBank.level ?? 0, tol: 2 });
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set([ID.coins]));
                        if (boughtMid <= 0) {
                            newtDryUntilTick = q.T() + NEWT_DRY_TICKS;
                            console.log(`[LOOP_B] eye of newt: 0 bought from every seller; no newt trip before tick ${newtDryUntilTick}`);
                            break;
                        }
                        if (bankCount(q, ID.eyeOfNewt) >= 54) break;
                        await helpers.closeBankChecked(q);
                    }
                    if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
                    await helpers.withdrawIds(q, [
                        { id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) },
                        { id: ID.lawRune, amount: Math.min(10, bankCount(q, ID.lawRune)) },
                        ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                    ]);
                    await helpers.closeBankChecked(q);
                    if (q.cheb(HERB_HUB_BANK.x, HERB_HUB_BANK.z) > 80) {
                        await safeTeleWithStaff(q, 'ardy tele post mid newts', 'magic:ardougne_teleport', 2661, 3301);
                    }
                    await smartTravel(q, `to herblore hub bank post newts`, { x: HERB_HUB_BANK.x, z: HERB_HUB_BANK.z, level: 0, tol: 2 });
                    await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set());
                }

                // 2) On-demand Aemad Vial of water top-up (38 tiles south of Ardy North Bank, max 3 trips/cycle)
                const queuedHerbsWithSec = CLEAN_RECIPES.reduce((sum, rec) => {
                    const secAvail = bankCount(q, rec.sec);
                    const cleanAvail = bankCount(q, rec.clean);
                    return sum + Math.min(cleanAvail, secAvail);
                }, 0);
                // LOOP_B_SKIP_AEMAD=1 is a practice-only switch that forces the 2b fallback (practice shops never drain).
                if (process.env.LOOP_B_SKIP_AEMAD !== '1' && q.T() >= aemadEmptyUntilTick && queuedHerbsWithSec > bankCount(q, ID.vialWater)) {
                    const wantVials = Math.min(81, Math.max(27, queuedHerbsWithSec));
                    for (let vTrip = 0; vTrip < 3 && bankCount(q, ID.vialWater) < wantVials; vTrip++) {
                        await helpers.withdrawIds(q, [{ id: ID.coins, amount: Math.min(2000, bankCount(q, ID.coins)) }]);
                        await helpers.closeBankChecked(q);
                        const beforeV = q.cnt(ID.vialWater);
                        await walkTo(q, 2615, 3294, 1);
                        await buyShopResilient(q, /aemad|kortan|adventurer/i, [
                            { id: ID.vialWater, wantTotal: 27, stackable: false },
                        ]).catch(() => {});
                        const boughtV = q.cnt(ID.vialWater) - beforeV;
                        await walkTo(q, HERB_HUB_BANK.x, HERB_HUB_BANK.z, 2);
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set());
                        if (boughtV <= 0) {
                            aemadEmptyUntilTick = q.T() + AEMAD_RETRY_TICKS;
                            break;
                        }
                    }
                }
                // 2b) Aemad drained (live: 0 vials, so no brewing for ~9,000 ticks): fill empty vials at water.
                // Banked empty vials first (druid.rs2:36 drops them), then buy empty vials at the nearest seller with stock.
                if (queuedHerbsWithSec > bankCount(q, ID.vialWater)) {
                    const needV = Math.min(27, queuedHerbsWithSec - bankCount(q, ID.vialWater));
                    if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
                    const takeE = Math.min(needV, bankCount(q, VIAL_EMPTY));
                    if (takeE > 0) await helpers.withdrawIds(q, [{ id: VIAL_EMPTY, amount: takeE }]);
                    if (q.cnt(VIAL_EMPTY) < needV) {
                        await helpers.withdrawIds(q, [{ id: ID.coins, amount: Math.min(2000, bankCount(q, ID.coins)) }]);
                        await helpers.closeBankChecked(q);
                        await buyFromNearestSellers(q, 'vial_empty', [{ id: VIAL_EMPTY, wantTotal: needV, stackable: false }], { label: 'empty vials', maxDist: 300 });
                    } else {
                        await helpers.closeBankChecked(q);
                    }
                    if (q.cnt(VIAL_EMPTY) > 0) await fillHeldVials(q);
                    await smartTravel(q, 'herb hub bank after vials', { x: HERB_HUB_BANK.x, z: HERB_HUB_BANK.z, level: 0, tol: 2 }, { maxTicks: 400 }).catch(() => false);
                    await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set());
                }

                // 3a) One bank cycle for every ready recipe: clean + vial + secondary sets from all recipes share one
                //     27-slot withdraw. Practice trace (druid-path-trace.log t=3219-3245): three per-recipe cycles of 2,
                //     2 and 6 potions took 26 ticks; each cycle costs about 6 (open, deposit, withdraw, close).
                for (let round = 0; round < 6 && q.xp('Herblore') < XP_99; round++) {
                    const used = new Map<number, number>();
                    const left = (id: number) => bankCount(q, id) - (used.get(id) ?? 0);
                    const plan: Array<{ rec: (typeof CLEAN_RECIPES)[number]; n: number }> = [];
                    let slots = 0;
                    for (const rec of CLEAN_RECIPES) {
                        const n = Math.min(left(rec.clean), left(rec.sec), left(ID.vialWater), Math.floor((27 - slots) / 3));
                        if (n <= 0) continue;
                        plan.push({ rec, n });
                        slots += 3 * n;
                        for (const id of [rec.clean, rec.sec, ID.vialWater]) used.set(id, (used.get(id) ?? 0) + n);
                    }
                    if (plan.length < 2) break; // one recipe: the per-recipe loop below does the same in one cycle
                    await helpers.withdrawIds(q, [...used.entries()].map(([id, amount]) => ({ id, amount })));
                    await helpers.closeBankChecked(q);
                    const vials = q.inv().filter((i: any) => i.id === ID.vialWater);
                    const unfPairs: Array<{ h: any; v: any }> = [];
                    for (const p of plan) {
                        for (const h of q.inv().filter((i: any) => i.id === p.rec.clean).slice(0, p.n)) {
                            const v = vials.shift();
                            if (v) unfPairs.push({ h, v });
                        }
                    }
                    await batchProcess5PerTick(q, unfPairs, ({ h, v }) =>
                        q.s.direct({ type: 'useItemOnItem', sourceSlot: h.slot, targetSlot: v.slot, reason: 'SDK' }));
                    await q.waitUntil(() => plan.every(p => q.cnt(p.rec.clean) === 0), 3);
                    const finPairs: Array<{ u: any; s: any }> = [];
                    for (const p of plan) {
                        const unfs = q.inv().filter((i: any) => i.id === p.rec.unf);
                        const secs = q.inv().filter((i: any) => i.id === p.rec.sec && !finPairs.some(f => f.s.slot === i.slot));
                        for (let k = 0; k < Math.min(unfs.length, secs.length, p.n); k++) finPairs.push({ u: unfs[k]!, s: secs[k]! });
                    }
                    await batchProcess5PerTick(q, finPairs, ({ u, s }) => {
                        if (q.xp('Herblore') >= XP_99) return Promise.resolve();
                        return q.s.direct({ type: 'useItemOnItem', sourceSlot: u.slot, targetSlot: s.slot, reason: 'SDK' });
                    });
                    await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set());
                    console.log(`LOOP_B_BREW_BATCH ${JSON.stringify({ round, recipes: plan.length, potions: plan.reduce((a, p) => a + p.n, 0) })}`);
                }

                // 3) Brew all ready clean/unfinished herbs (5/t via batchProcess5PerTick)
                for (const rec of CLEAN_RECIPES) {
                    if (q.xp('Herblore') >= XP_99) break;
                    while (bankCount(q, rec.unf) > 0 && bankCount(q, rec.sec) > 0 && q.xp('Herblore') < XP_99) {
                        const finBatch = Math.min(14, bankCount(q, rec.unf), bankCount(q, rec.sec));
                        await helpers.withdrawIds(q, [
                            { id: rec.unf, amount: finBatch },
                            { id: rec.sec, amount: finBatch },
                        ]);
                        await helpers.closeBankChecked(q);
                        const unfItems = q.inv().filter((i: any) => i.id === rec.unf);
                        const secItems = q.inv().filter((i: any) => i.id === rec.sec);
                        const finPairs = unfItems.slice(0, Math.min(unfItems.length, secItems.length))
                            .map((u: any, idx: number) => ({ u, s: secItems[idx]! }));
                        await batchProcess5PerTick(q, finPairs, ({ u, s }) => {
                            if (q.xp('Herblore') >= XP_99) return Promise.resolve();
                            return q.s.direct({ type: 'useItemOnItem', sourceSlot: u.slot, targetSlot: s.slot, reason: 'SDK' });
                        });
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set());
                    }
                    while (bankCount(q, rec.clean) > 0 && bankCount(q, ID.vialWater) > 0 && bankCount(q, rec.sec) > 0 && q.xp('Herblore') < XP_99) {
                        // One bank trip per 9 potions (9 clean + 9 vial + 9 secondary), as the merged
                        // brewTripPlan (packages/workers/src/bank-artisan/herblore.ts:256); the 14+14 form
                        // needed a second bank open for the secondaries (2 opens per 14 = 0.143/potion vs 0.111).
                        const cleanBankBefore = bankCount(q, rec.clean);
                        const batch = Math.min(9, bankCount(q, rec.clean), bankCount(q, ID.vialWater), bankCount(q, rec.sec));
                        await helpers.withdrawIds(q, [
                            { id: rec.clean, amount: batch },
                            { id: ID.vialWater, amount: batch },
                            { id: rec.sec, amount: batch },
                        ]);
                        await helpers.closeBankChecked(q);
                        const cleanItems = q.inv().filter((i: any) => i.id === rec.clean);
                        const vialItems = q.inv().filter((i: any) => i.id === ID.vialWater);
                        const pairs = cleanItems.slice(0, Math.min(cleanItems.length, vialItems.length))
                            .map((h: any, idx: number) => ({ h, v: vialItems[idx]! }));
                        const unfBefore = q.cnt(rec.unf);
                        await batchProcess5PerTick(q, pairs, ({ h, v }) =>
                            q.s.direct({ type: 'useItemOnItem', sourceSlot: h.slot, targetSlot: v.slot, reason: 'SDK' }),
                        );
                        await q.waitUntil(() => q.cnt(rec.unf) - unfBefore >= pairs.length || q.cnt(rec.clean) === 0, 3);
                        const unfItems = q.inv().filter((i: any) => i.id === rec.unf);
                        const secItems = q.inv().filter((i: any) => i.id === rec.sec);
                        const finPairs = unfItems.slice(0, Math.min(unfItems.length, secItems.length))
                            .map((u: any, idx: number) => ({ u, s: secItems[idx]! }));
                        await batchProcess5PerTick(q, finPairs, ({ u, s }) => {
                            if (q.xp('Herblore') >= XP_99) return Promise.resolve();
                            return q.s.direct({ type: 'useItemOnItem', sourceSlot: u.slot, targetSlot: s.slot, reason: 'SDK' });
                        });
                        await helpers.openBankChecked(q);
                        await helpers.depositAllExceptIds(q, new Set());
                        if (bankCount(q, rec.clean) >= cleanBankBefore) break;
                    }
                }
                if (q.xp('Herblore') >= XP_99) {
                    await helpers.closeBankChecked(q);
                    break;
                }

                // Gear up best owned melee kit (incl. Dragon mace + Black/Rune armor)
                const wepOrder = useArdyDruids
                    ? [ID.dragonLong, ID.dragonMace, ID.runeScimitar, ID.runeLong, ID.daggerDragon, ID.excalibur]
                    : [ID.dragonLong, ID.runeScimitar, ID.daggerDragon, ID.excalibur, ID.runeLong, ID.dragonMace];
                const wep = wepOrder.find(id => bankCount(q, id) > 0);
                const helm = [ID.berserkerHelm, ID.runeFullHelm, ID.blackFullHelm].find(id => bankCount(q, id) > 0);
                const ammy = [ID.amuletPower, ID.amuletStr].find(id => bankCount(q, id) > 0);
                const body = [ID.runePlatebody, ID.runeChain, ID.blackPlatebody].find(id => bankCount(q, id) > 0);
                const legs = [ID.runeLegs, ID.blackPlatelegs].find(id => bankCount(q, id) > 0);
                const boot = [ID.climbingBoots, ID.bootsOfLightness].find(id => bankCount(q, id) > 0);
                await helpers.withdrawIds(q, [
                    ...(wep ? [{ id: wep, amount: 1 }] : []),
                    ...(helm ? [{ id: helm, amount: 1 }] : []),
                    ...(ammy ? [{ id: ammy, amount: 1 }] : []),
                    ...(body ? [{ id: body, amount: 1 }] : []),
                    ...(legs ? [{ id: legs, amount: 1 }] : []),
                    ...(boot ? [{ id: boot, amount: 1 }] : []),
                    ...(bankCount(q, ID.dfs) > 0 ? [{ id: ID.dfs, amount: 1 }] : []),
                    ...(!useArdyDruids && bankCount(q, 946) > 0 ? [{ id: 946, amount: 1 }] : []),
                ]);
                await withdrawMixedBankFood(q, helpers, 2);
                await helpers.closeBankChecked(q);
                for (const gid of [wep, helm, ammy, body, legs, boot, ID.dfs]) {
                    if (gid && q.has(gid)) await helpers.equipById(q, gid).catch(() => {});
                }

                const druidGuard = createOwnKillLootGuard();
                const druidLootIds = [...ALL_HERB_IDS, ID.vialWater, ID.snapeGrass, ID.lawRune, ID.natureRune];
                const druidStackIds = new Set([ID.lawRune, ID.natureRune]);
                const lowHerbsDrop = new Set([ID.marrentill]);
                const herbsBefore = q.inv().filter((i: any) => ALL_HERB_IDS.has(i.id)).length;
                const cleanAndDropLow = async (budget: any) => {
                    const unids = q.inv().filter((it: any) => ALL_HERB_IDS.has(it.id)).slice(0, budget.remaining());
                    if (unids.length > 0 && q.xp('Herblore') < XP_99 && budget.consume(unids.length)) {
                        await Promise.all(
                            unids.map((it: any) => q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: 1, reason: 'SDK' })),
                        );
                    }
                    const dropSlots = q.inv().filter((it: any) => lowHerbsDrop.has(it.id)).map((it: any) => it.slot);
                    const cap = budget.remaining();
                    if (dropSlots.length > 0 && cap > 0) {
                        const batch = dropSlots.slice(0, cap);
                        if (batch.length > 0 && budget.consume(batch.length)) {
                            await dropSlotsBurst(a => q.s.direct(a), batch, { perTick: batch.length });
                        }
                    }
                };

                if (useArdyDruids) {
                    // Ardougne Chaos Druid Tower: 51 tiles west of Ardy North Bank via loc_2554 (46 Thieving)
                    await walkTo(q, 2566, 3356, 1);
                    for (let attempt = 0; attempt < 20 && (q.pos()?.worldX ?? 9999) > 2564; attempt++) {
                        await clearModals(q);
                        const towerDoor = q.findLoc((l: any) => l.id === 2554 || (/door/i.test(l.name ?? '') && l.x === 2565 && l.z === 3356));
                        if (towerDoor) {
                            const pickOp = towerDoor.optionsWithIndex?.find((o: any) => /pick-?lock/i.test(o.text ?? ''))?.opIndex ?? 2;
                            await q.opLoc(towerDoor, pickOp);
                            await q.waitUntil(() => (q.pos()?.worldX ?? 9999) <= 2564, 5);
                        } else {
                            await q.s.direct({ type: 'walkTo', x: 2563, z: 3356, running: true, reason: 'SDK' });
                            await q.waitUntil(() => (q.pos()?.worldX ?? 9999) <= 2564, 5);
                        }
                    }
                    await walkTo(q, 2562, 3356, 1);
                    let lastTowerInvLen = q.inv().length;
                    let lastTowerProgressTick = q.T();
                    await fastKillAndLoot(q, {
                        label: 'ardougne-druids-loop-b',
                        guard: druidGuard,
                        npcFilter: n => /^chaos druid$/i.test(n.name ?? '') && n.x >= 2560 && n.x <= 2564 && n.z >= 3354 && n.z <= 3359,
                        lootIds: druidLootIds,
                        stackableIds: druidStackIds,
                        includeGlobalNonStackable: false,
                        done: () => q.inv().length >= 27 || q.xp('Herblore') >= XP_99 || (q.inv().length >= 14 && q.T() - lastTowerProgressTick >= 120),
                        recenter: { x: 2562, z: 3356, radius: 3 },
                        maxLootDist: 8,
                        maxTicks: 900,
                        onBeforeTick: async budget => {
                            if (q.inv().length !== lastTowerInvLen) {
                                lastTowerInvLen = q.inv().length;
                                lastTowerProgressTick = q.T();
                            }
                            await cleanAndDropLow(budget);
                        },
                    });
                    const herbsAfter = q.inv().filter((i: any) => ALL_HERB_IDS.has(i.id)).length;
                    const lootedTrip = Math.max(0, herbsAfter - herbsBefore);
                    herbsLooted += lootedTrip;
                    druidKills += Math.max(lootedTrip, 1);

                    await exitArdyDruidTowerIfInside(q);
                } else {
                    // An obstacle already in view is clicked from where IrnBru stands: the click paths to it without
                    // the stop on a fixed walk tile. locNear finds the obstacle by the old walk tile, so a second
                    // ledge or bar elsewhere in view is never picked.
                    const locNear = (re: RegExp, wx: number, wz: number) =>
                        q.findLoc((l: any) => re.test(l.name ?? '') && Math.max(Math.abs(l.x - wx), Math.abs(l.z - wz)) <= 4);
                    await slashYanilleWeb(q, 'in');
                    const yanLadderAt = () => q.findLoc(l => (/staircase|ladder/i.test(l.name) || l.id === 1733) && l.x === 2569 && l.z === 3122);
                    if (!yanLadderAt()) await walkTo(q, 2569, 3121, 1);
                    for (let t = 0; t < 5 && (q.pos()?.worldZ ?? 0) <= 9000; t++) {
                        const yanLadder = yanLadderAt();
                        if (yanLadder) {
                            await q.opLoc(yanLadder, 1);
                            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 25)) break;
                        }
                        await waitTicks(q.s, 2);
                    }
                    if (!locNear(/ledge/i, 2580, 9519)) await walkTo(q, 2580, 9519, 1);
                    for (let t = 0; t < 5 && (q.pos()?.worldZ ?? 9999) > 9513; t++) {
                        const ledge = locNear(/ledge/i, 2580, 9519) ?? q.findLoc(l => /ledge/i.test(l.name) && l.distance <= 8);
                        if (ledge) {
                            await q.opLoc(ledge, 1);
                            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) <= 9513, 30)) break;
                        }
                        await waitTicks(q.s, 2);
                    }
                    if (!locNear(/monkey/i, 2598, 9494)) await walkTo(q, 2598, 9494, 1);
                    for (let t = 0; t < 5 && (q.pos()?.worldZ ?? 9999) > 9490; t++) {
                        const bars = locNear(/monkey/i, 2598, 9494) ?? q.findLoc(l => /monkey/i.test(l.name) && l.distance <= 8);
                        if (bars) {
                            await q.opLoc(bars, 1);
                            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) <= 9490, 30)) break;
                        }
                        await waitTicks(q.s, 2);
                    }
                    await q.walk('druid chamber', [{ x: 2605, z: 9487, tol: 2 }, { x: 2610, z: 9485, tol: 2 }]);
                    // Leave early only when IrnBru stops landing hits (Hitpoints XP comes from own hits only), for
                    // example when other players take the druids. Herb drops are random: on practice, 4 of 8 visits
                    // left on a 100-tick gap with no new item while kills went on (druid-trace.log), so the old
                    // item-gap rule cost extra bank trips. A 300-tick gap with no new item still ends the visit.
                    let lastChamberInvLen = q.inv().length;
                    let lastChamberItemTick = q.T();
                    let lastChamberHpXp = q.xp('Hitpoints');
                    let lastChamberHitTick = q.T();
                    await fastKillAndLoot(q, {
                        label: 'yanille-druids-loop-b',
                        guard: druidGuard,
                        npcFilter: n => /^chaos druid$/i.test(n.name ?? ''),
                        lootIds: druidLootIds,
                        stackableIds: druidStackIds,
                        includeGlobalNonStackable: false,
                        done: () =>
                            q.inv().length >= 27 ||
                            q.xp('Herblore') >= XP_99 ||
                            (q.inv().length >= 12 && (q.T() - lastChamberHitTick >= 100 || q.T() - lastChamberItemTick >= 300)),
                        recenter: { x: 2610, z: 9485, radius: 5 },
                        maxLootDist: 12,
                        maxTicks: 1500,
                        onBeforeTick: async budget => {
                            if (q.inv().length !== lastChamberInvLen) {
                                lastChamberInvLen = q.inv().length;
                                lastChamberItemTick = q.T();
                            }
                            const hpXp = q.xp('Hitpoints');
                            if (hpXp !== lastChamberHpXp) {
                                lastChamberHpXp = hpXp;
                                lastChamberHitTick = q.T();
                            }
                            await cleanAndDropLow(budget);
                        },
                    });
                    const herbsAfter = q.inv().filter((i: any) => ALL_HERB_IDS.has(i.id)).length;
                    const lootedTrip = Math.max(0, herbsAfter - herbsBefore);
                    herbsLooted += lootedTrip;
                    druidKills += Math.max(lootedTrip, 1);

                    if (!locNear(/monkey/i, 2598, 9489)) await walkTo(q, 2598, 9489, 1);
                    for (let t = 0; t < 5 && (q.pos()?.worldZ ?? 0) < 9494; t++) {
                        const barsBack = locNear(/monkey/i, 2598, 9489) ?? q.findLoc(l => /monkey/i.test(l.name) && l.distance <= 8);
                        if (barsBack) {
                            await q.opLoc(barsBack, 1);
                            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 0) >= 9494, 30)) break;
                        }
                        await waitTicks(q.s, 2);
                    }
                    // The north-bound ledge does nothing unless the player stands on 2580,9512
                    // (agility_dungeon.rs2: `if(coord ! $start & $dz > 0) return`), so this walk always runs.
                    await walkTo(q, 2580, 9512, 0);
                    for (let t = 0; t < 5 && (q.pos()?.worldZ ?? 0) < 9519; t++) {
                        const ledgeBack = locNear(/ledge/i, 2580, 9512) ?? q.findLoc(l => /ledge/i.test(l.name) && l.distance <= 8);
                        if (ledgeBack) {
                            await q.opLoc(ledgeBack, 1);
                            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 0) >= 9519, 30)) break;
                        }
                        await waitTicks(q.s, 2);
                    }
                    const stairsUpNear = () => q.findLoc((l: any) => (/staircase|ladder/i.test(l.name ?? '') || l.id === 1734)
                        && Math.max(Math.abs(l.x - 2569), Math.abs(l.z - 9522)) <= 4);
                    if (!stairsUpNear()) await walkTo(q, 2569, 9522, 1);
                    for (let t = 0; t < 5 && (q.pos()?.worldZ ?? 9999) >= 6000; t++) {
                        const stairsUp = stairsUpNear() ?? q.findLoc(l => (/staircase|ladder/i.test(l.name) || l.id === 1734) && l.distance <= 8);
                        if (stairsUp) {
                            await q.opLoc(stairsUp, 1);
                            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 6000, 25)) break;
                        }
                        await waitTicks(q.s, 2);
                    }
                    await slashYanilleWeb(q, 'out');
                }

                // Weave 5/t herb cleaning on T+1+ ticks walking back to Herblore Hub Bank
                const cleanHerbsTick = () => {
                    const unids = q.inv().filter((i: any) => ALL_HERB_IDS.has(i.id)).slice(0, 5);
                    for (const u of unids) {
                        if (q.xp('Herblore') >= XP_99) break;
                        void q.s.direct({ type: 'useInventoryItem', slot: u.slot, optionIndex: 1, reason: 'SDK' });
                    }
                };
                await walkWithWeave(q, () => walkTo(q, HERB_HUB_BANK.x, HERB_HUB_BANK.z, 2), cleanHerbsTick);
            }
            console.log(`LOOP_B_DRUIDS ${JSON.stringify({ kills: druidKills, herbsLooted, herbloreEnd: q.xp('Herblore'), level: helpers.skillLvl(q, 'Herblore'), ticks: q.T() - druidStartTick })}`);
        }

        await q.end(true, `Loop B complete: Ranged=${q.xp('Ranged')} Crafting=${q.xp('Crafting')} Herblore=${q.xp('Herblore')}`);
    } catch (err) {
        await safeEscapeCombat(q.s).catch(() => {});
        await safeFailQuest(q, String(err));
    }
}
