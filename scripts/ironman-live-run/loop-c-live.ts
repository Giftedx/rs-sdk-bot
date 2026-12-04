// Strict Ironman live run, skill loop C (stage module for run-module.ts): trains Woodcutting and Firemaking
// (LOOP_C_PART=1), then Prayer, Crafting, Cooking, Fletching, Fishing and Thieving (LOOP_C_PART=2) to 99 after the
// quest sweeps.

import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { hasKnifeAndLogs, runWcKnifeCycle, type KnifeAction } from '../../packages/workers/src/gather/knife-reset';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import type { QuestCtx } from '../ironman-live-test/audit-helpers';
import { assertSweep15Start, findSouthBankShiloLureSpot, XP_99, xpPerHour } from './loop-a-live';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    batchProcess5PerTick,
    buyShopResilient,
    clearShopItemDrained,
    ensureTransportWarchest,
    estimateRev289ShopSpend,
    fastCookRange,
    findNearestBank,
    safeEscapeCombat,
    safeFailQuest,
    safeTeleWithStaff,
    shouldEatWithoutStunExtend,
    smartTravel,
    threeTickCutCycle,
} from './live-safety';

const ID = {
    coins: 995,
    runeAxe: 1359,
    knife: 946,
    logs: 1511,
    willowLogs: 1519,
    tinderbox: 590,
    arrowShaft: 52,
    headlessArrow: 53,
    feather: 314,
    bronzeTips: 39,
    ironTips: 40,
    steelTips: 41,
    mithrilTips: 42,
    adamantTips: 43,
    runeTips: 44,
    magicShortbow: 861,
    magicShortbowU: 72,
    magicLogs: 1513,
    bowString: 1777,
    flax: 1779,
    runeArrow: 892,
    mithrilArrow: 888,
    adamantArrow: 890,
    dragonBones: 536,
    karambwan: 3144,
    shark: 385,
    cake: 1891,
    cake23: 1893,
    cakeSlice: 1895,
    lobster: 379,
    swordfish: 373,
    flyRod: 309,
    rawShark: 383,
    rawSwordfish: 371,
    rawLobster: 377,
    rawTuna: 359,
    rawTrout: 335,
    rawSalmon: 331,
    trout: 333,
    salmon: 329,
    burntFish: 343,
    cookingGauntlets: 775,
    airRune: 556,
    lawRune: 563,
    waterRune: 555,
    earthRune: 557,
    fireRune: 554,
    staffAir: 1381,
    staffWater: 1383,
    staffEarth: 1385,
    staffFire: 1387,
    harpoon: 311,
};

const DRAYNOR_BANK = { x: 3092, z: 3243 };
const DRAYNOR_WILLOWS = { x: 3086, z: 3233 };
const ARDY_CASTLE_KNIGHT = { x: 2582, z: 3297 };
const ARDY_NORTH_BANK = { x: 2615, z: 3332 };
const SHILO_BANK = { x: 2852, z: 2955 };
const SHILO_FISH = { x: 2855, z: 2972 };
const CATHERBY_BANK = { x: 2809, z: 3441 };
const CATHERBY_RANGE = { x: 2817, z: 3444 };
const HICKTON_POS = { x: 2822, z: 3442 };
const RANGING_GUILD_SHOP = { x: 2673, z: 3434 };

const MAKE1_COMP = componentId('skill_multi3:make1_a');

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

async function ensureAtDraynorBankOpen(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<void> {
    if (q.cheb(DRAYNOR_BANK.x, DRAYNOR_BANK.z) > 10) {
        if (q.st()?.bank?.isOpen) {
            await helpers.closeBankChecked(q).catch(() => {});
        }
        await smartTravel(q, 'to draynor bank loop-c', DRAYNOR_BANK);
    }
    if (!q.st()?.bank?.isOpen) {
        await helpers.openBankChecked(q);
    }
}

async function ensureKnifeAcquired(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<void> {
    if (q.has(ID.knife) || bankCount(q, ID.knife) > 0) return;
    if (q.st()?.bank?.isOpen) {
        if (q.cnt(ID.coins) < 100 && bankCount(q, ID.coins) > 0) {
            await helpers.withdrawIds(q, [{ id: ID.coins, amount: Math.min(500, bankCount(q, ID.coins)) }]);
        }
        await helpers.closeBankChecked(q).catch(() => {});
    }
    if (q.cheb(3304, 3123) <= 60) {
        await walkTo(q, 3304, 3123, 2);
    } else {
        await smartTravel(q, 'to shantay knife loop-c', { x: 3304, z: 3123, tol: 2 });
    }
    await buyShopResilient(q, /^shantay$/i, [
        { id: ID.knife, wantTotal: 1, stackable: false },
    ]);
    await ensureAtDraynorBankOpen(q, helpers);
    await helpers.depositAllExceptIds(q, new Set());
}

export const DRAYNOR_FM_ROWS = [
    { z: 3248, sx: 3098, ex: 3072 }, // 27 tiles (verified live + firemaking.ts BURN_ROWS[0])
    { z: 3250, sx: 3105, ex: 3077 }, // 29 tiles (verified in firemaking.ts BURN_ROWS[1])
    { z: 3249, sx: 3097, ex: 3077 }, // 21 tiles (west of 3098,3249 loc 980 fencing; east of 3075..3076,3249 2x2 loc 634 market)
] as const;

export type FmRowSpec = { z: number; sx: number; ex: number };

export function expandFmRows(
    rows: readonly FmRowSpec[] = DRAYNOR_FM_ROWS,
): Array<{ x: number; z: number; row: number }> {
    const out: Array<{ x: number; z: number; row: number }> = [];
    for (let row = 0; row < rows.length; row++) {
        const r = rows[row]!;
        for (let x = r.sx; x >= r.ex; x--) {
            out.push({ x, z: r.z, row });
        }
    }
    return out;
}

export function fmRowStartIndex(
    rowIndex: number,
    rows: readonly FmRowSpec[] = DRAYNOR_FM_ROWS,
): number {
    if (rows.length === 0) return 0;
    const idx = ((rowIndex % rows.length) + rows.length) % rows.length;
    return rows.slice(0, idx).reduce((sum, r) => sum + Math.max(0, r.sx - r.ex + 1), 0);
}

export function findNextFreeFmTile(
    tiles: readonly { x: number; z: number }[],
    fromIndex: number,
    isBlocked: (t: { x: number; z: number }) => boolean,
): number {
    if (tiles.length === 0) return -1;
    const start = ((fromIndex % tiles.length) + tiles.length) % tiles.length;
    for (let i = 0; i < tiles.length; i++) {
        const k = (start + i) % tiles.length;
        if (!isBlocked(tiles[k]!)) return k;
    }
    return -1;
}

async function walkToFmTileBounded(q: QuestCtx, x: number, z: number): Promise<boolean> {
    const p0 = q.pos();
    if (p0?.worldX === x && p0?.worldZ === z) return true;
    if (q.cheb(x, z) > 8) {
        try {
            await walkTo(q, x, z, 2);
        } catch {
            // Best-effort approach before bounded exact-tile step
        }
        const pMid = q.pos();
        if (pMid?.worldX === x && pMid?.worldZ === z) return true;
    }
    let lastX = q.pos()?.worldX ?? -1;
    let lastZ = q.pos()?.worldZ ?? -1;
    let stuckTicks = 0;
    for (let t = 0; t < 15; t++) {
        if (t === 0 || stuckTicks === 2) {
            await q.s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK fm tile' });
        }
        await waitTicks(q.s, 1);
        const cur = q.pos();
        if (cur?.worldX === x && cur?.worldZ === z) return true;
        if (cur?.worldX === lastX && cur?.worldZ === lastZ) {
            stuckTicks++;
            if (stuckTicks >= 4) return false;
        } else {
            lastX = cur?.worldX ?? -1;
            lastZ = cur?.worldZ ?? -1;
            stuckTicks = 0;
        }
    }
    return false;
}

async function attachArrowBatches(q: QuestCtx, srcId: number, dstId: number): Promise<void> {
    let stallCount = 0;
    while (q.cnt(srcId) > 0 && q.cnt(dstId) > 0) {
        const beforeSrc = q.cnt(srcId);
        const beforeDst = q.cnt(dstId);
        const srcItem = q.inv().find((i: any) => i.id === srcId);
        const dstItem = q.inv().find((i: any) => i.id === dstId);
        if (!srcItem || !dstItem) break;
        const batches = Math.min(20, Math.ceil(Math.min(beforeSrc, beforeDst) / 15));
        await batchProcess5PerTick(q, Array.from({ length: batches }), () =>
            q.s.direct({ type: 'useItemOnItem', sourceSlot: srcItem.slot, targetSlot: dstItem.slot, reason: 'SDK' }),
        );
        if (q.cnt(srcId) === beforeSrc && q.cnt(dstId) === beforeDst) {
            stallCount++;
            if (stallCount >= 2) break;
        } else {
            stallCount = 0;
        }
    }
}

export function computeLoopC2BoneWithdraw(
    occupiedSlotsAfterStackables: number,
    bankBones: number,
    thievAlready99: boolean,
    foodSlots = 0,
): number {
    const freeSlots = Math.max(0, 28 - occupiedSlotsAfterStackables - foodSlots);
    const cap = thievAlready99 ? freeSlots : Math.min(18, freeSlots);
    return Math.max(0, Math.min(cap, bankBones));
}

export function cookBurnFactor(cookingLevel: number): number {
    return cookingLevel >= 86 ? 1.0 : 0.85;
}

export interface FletchingPurchaseStopItem {
    id: number;
    amount: number;
    xpEach: number;
    estUnitGp: number;
}

export interface FletchingPurchasePlan {
    hickton: FletchingPurchaseStopItem[];
    rangingGuild: FletchingPurchaseStopItem[];
    shaftsToCut: number;
    feathersToBuy: number;
    estimatedGp: number;
    needThievingGp: number;
    coveredXp: number;
}

const ARROW_SHOP_TIERS: readonly {
    id: number;
    tipXp: number;
    hicktonStock: number;
    rgStock: number;
    estUnitGp: number;
}[] = [
    // Prioritized by XP-per-arrow within budget so shaft/feather work stays bounded and affordable without extra Thieving
    { id: 43, tipXp: 250, hicktonStock: 200, rgStock: 200, estUnitGp: 65 },     // Adamant
    { id: 42, tipXp: 187.5, hicktonStock: 400, rgStock: 200, estUnitGp: 26 },   // Mithril
    { id: 41, tipXp: 125, hicktonStock: 600, rgStock: 300, estUnitGp: 10 },     // Steel
    { id: 40, tipXp: 62.5, hicktonStock: 800, rgStock: 400, estUnitGp: 4 },     // Iron
    { id: 39, tipXp: 32.5, hicktonStock: 1000, rgStock: 500, estUnitGp: 2 },    // Bronze
    { id: 44, tipXp: 312.5, hicktonStock: 100, rgStock: 150, estUnitGp: 320 },  // Rune (high-cost tail only if needed/rich)
];

/**
 * Computes the cheapest monotonic Hickton + Ranging Guild + Gerrant purchase plan
 * for `fletchRemXp` given `availableGp` and already-owned shafts/headless/feathers/tips.
 */
export function planFletchingArrowPurchases(
    fletchRemXp: number,
    availableGp: number,
    owned: {
        shafts?: number;
        headless?: number;
        feathers?: number;
        tips?: Readonly<Record<number, number>>;
    } = {},
): FletchingPurchasePlan {
    const ownedShafts = Math.max(0, owned.shafts ?? 0);
    const ownedHeadless = Math.max(0, owned.headless ?? 0);
    const ownedFeathers = Math.max(0, owned.feathers ?? 0);
    const ownedTips = owned.tips ?? {};

    let remXp = Math.max(0, fletchRemXp);
    let tipsPlannedTotal = 0;

    // Credit already-owned tips + headless creation bonus first
    const tipXpMap = new Map(ARROW_SHOP_TIERS.map(t => [t.id, t.tipXp]));
    for (const [idStr, cnt] of Object.entries(ownedTips)) {
        const tipXp = tipXpMap.get(Number(idStr)) ?? 0;
        const c = Math.max(0, Number(cnt) || 0);
        if (tipXp > 0 && c > 0) {
            remXp = Math.max(0, remXp - c * tipXp);
            tipsPlannedTotal += c;
        }
    }

    const hickton: FletchingPurchaseStopItem[] = [];
    const rangingGuild: FletchingPurchaseStopItem[] = [];
    let gpLeft = Math.max(0, availableGp - 2000); // keep small travel/food buffer

    // Select a cost-efficient order: Mithril -> Steel -> Adamant -> Iron -> Bronze -> Rune
    const buyOrderIds = [42, 41, 43, 40, 39, 44] as const;
    for (const id of buyOrderIds) {
        if (remXp <= 0) break;
        const t = ARROW_SHOP_TIERS.find(x => x.id === id)!;
        // Full scratch arrow adds +25 XP from attaching feather (headless) + 8.33 XP/arrow shaft cutting
        const scratchBonusPerArrow = tipsPlannedTotal >= ownedHeadless ? 25 : 0;
        const effXpPerTip = t.tipXp + scratchBonusPerArrow;
        const maxWant = Math.ceil(remXp / effXpPerTip);
        const hTake = Math.min(t.hicktonStock, maxWant, Math.floor(gpLeft / (t.estUnitGp + 3)));
        if (hTake > 0) {
            hickton.push({ id: t.id, amount: hTake, xpEach: t.tipXp, estUnitGp: t.estUnitGp });
            const spend = hTake * (t.estUnitGp + 3);
            gpLeft = Math.max(0, gpLeft - spend);
            remXp = Math.max(0, remXp - hTake * effXpPerTip);
            tipsPlannedTotal += hTake;
        }
        if (remXp <= 0) break;
        const maxWantRg = Math.ceil(remXp / effXpPerTip);
        const rTake = Math.min(t.rgStock, maxWantRg, Math.floor(gpLeft / (t.estUnitGp + 3)));
        if (rTake > 0) {
            rangingGuild.push({ id: t.id, amount: rTake, xpEach: t.tipXp, estUnitGp: t.estUnitGp });
            const spend = rTake * (t.estUnitGp + 3);
            gpLeft = Math.max(0, gpLeft - spend);
            remXp = Math.max(0, remXp - rTake * effXpPerTip);
            tipsPlannedTotal += rTake;
        }
    }

    const headlessNeeded = Math.max(0, tipsPlannedTotal - ownedHeadless);
    const shaftsToCut = Math.max(0, headlessNeeded - ownedShafts);
    const feathersToBuy = Math.max(0, headlessNeeded - ownedFeathers);
    const tipSpend = [...hickton, ...rangingGuild].reduce((s, it) => s + it.amount * it.estUnitGp, 0);
    const featherSpend = feathersToBuy * 3;
    const totalSpend = tipSpend + featherSpend;
    const needThievingGp = remXp > 0
        ? Math.max(15_000, Math.ceil(remXp / 10))
        : Math.max(0, totalSpend - Math.max(0, availableGp - 2000));
    return {
        hickton,
        rangingGuild,
        shaftsToCut,
        feathersToBuy,
        estimatedGp: totalSpend,
        needThievingGp,
        coveredXp: Math.max(0, fletchRemXp - remXp),
    };
}

async function buyUpTo(q: QuestCtx, npcRe: RegExp, id: number, maxBuy: number, reserveCoins = 2000): Promise<number> {
    if (maxBuy <= 0) return 0;
    const before = q.cnt(id);
    const res = await q.s.bot.openShop(npcRe);
    if (!res.success && !q.st()?.shop?.isOpen) return 0;
    await q.waitUntil(() => !!q.st()?.shop?.isOpen, 10);
    const items: any[] = q.st()?.shop?.shopItems ?? [];
    const found = items.find((x: any) => x.id === id);
    const spendable = Math.max(0, q.cnt(ID.coins) - reserveCoins);
    const afford = found && found.buyPrice > 0 ? Math.floor(spendable / found.buyPrice) : 0;
    // Shop stock caps the buy: the server shop inv holds stockcount at most (e.g. Gerrant feather 1000, port_sarim.inv:93).
    const inStock = Math.max(0, Number(found?.count ?? 0));
    const targetDelta = Math.min(maxBuy, afford, inStock);
    if (targetDelta <= 0) {
        await q.s.bot.closeShop(5000).catch(() => {});
        return 0;
    }
    // buyShopResilient reuses the open shop and closes it when done.
    clearShopItemDrained(npcRe, id);
    await buyShopResilient(q, npcRe, [
        { id, wantTotal: before + targetDelta, stackable: true },
    ]).catch(() => ({}));
    return Math.max(0, q.cnt(id) - before);
}

// Feather sellers from the server shop invs (stockN=feather,count,rate; World.ts:1535 adds 1 per `rate` ticks below count):
// Gerrant port_sarim.inv:93 (1000, +1/tick), Roachey fishing_guild.inv:11 (1500, +1/tick, Fishing 68 door
// loc_2025 at 2611,3394 per knowledge/doors.json), Fernahei shilo.inv:12 (800), Shantay shantaypass.inv:21 (500, +1/50 ticks).
const FISHING_GUILD_DOOR = { x: 2611, z: 3394 };
const ROACHEY_POS = { x: 2596, z: 3400 };
const GERRANT_POS = { x: 3013, z: 3225 };

async function buyFeathersFishingGuild(q: QuestCtx, need: number, reserveCoins: number): Promise<number> {
    if (need <= 0 || q.xp('Fishing') < xpForLevel(68)) return 0;
    const before = q.cnt(ID.feather);
    try {
        await walkTo(q, FISHING_GUILD_DOOR.x, FISHING_GUILD_DOOR.z - 1, 1);
        const passDoor = async (inside: boolean): Promise<boolean> => {
            const door = q.findLoc((l: any) => l.id === 2025 && Math.max(Math.abs(l.x - FISHING_GUILD_DOOR.x), Math.abs(l.z - FISHING_GUILD_DOOR.z)) <= 2);
            if (!door) return false;
            await q.opLoc(door, 1);
            return q.waitUntil(() => inside ? (q.pos()?.worldZ ?? 0) > FISHING_GUILD_DOOR.z : (q.pos()?.worldZ ?? 9999) < FISHING_GUILD_DOOR.z, 10);
        };
        if ((q.pos()?.worldZ ?? 0) < FISHING_GUILD_DOOR.z && !(await passDoor(true))) return 0;
        await walkTo(q, ROACHEY_POS.x + 1, ROACHEY_POS.z, 3);
        await buyUpTo(q, /^roachey$/i, ID.feather, need, reserveCoins);
        await walkTo(q, FISHING_GUILD_DOOR.x, FISHING_GUILD_DOOR.z + 1, 1);
        await passDoor(false);
    } catch (e) {
        console.log(`WARN fishing guild feathers: ${String(e)}`);
    }
    return Math.max(0, q.cnt(ID.feather) - before);
}

/** Buys at Gerrant; while his stock refills (+1/tick) it attaches held feathers and tips, bounded by maxWaitTicks. */
async function buyFeathersGerrantRestock(
    q: QuestCtx,
    needFn: () => number,
    reserveCoins: number,
    maxWaitTicks: number,
    whileWaiting: () => Promise<void>,
): Promise<number> {
    const before = q.cnt(ID.feather);
    const t0 = q.T();
    let dry = 0;
    while (needFn() > 0 && q.cnt(ID.coins) > reserveCoins + 10) {
        const got = await buyUpTo(q, /gerrant/i, ID.feather, needFn(), reserveCoins);
        if (needFn() <= 0) break;
        if (got === 0 && ++dry >= 3) break;
        if (got > 0) dry = 0;
        if (q.T() - t0 >= maxWaitTicks) break;
        const tWait = q.T();
        await whileWaiting();
        const left = Math.min(needFn(), 300) - (q.T() - tWait);
        if (left > 0) await waitTicks(q.s, Math.min(left, Math.max(0, maxWaitTicks - (q.T() - t0))));
    }
    return Math.max(0, q.cnt(ID.feather) - before);
}

// Port of walkCloseBank (packages/workers/src/bank-artisan/magic.ts:823-853): a self-tile MOVE_GAMECLICK makes
// MoveClickHandler.ts:30-32 close bank_main in the same tick, with no blocking close round trip.
async function walkCloseBankFast(q: QuestCtx): Promise<boolean> {
    const p = q.pos();
    if (!p) return false;
    const c = (q.s as any).client as
        | { writeOpcode?: (opcode: number) => void; out?: { p1: (v: number) => void; p2: (v: number) => void }; flush?: () => void }
        | undefined;
    if (typeof c?.writeOpcode === 'function' && c.out && typeof c.flush === 'function') {
        c.writeOpcode(234);
        c.out.p1(5);
        c.out.p1(1);
        c.out.p2(p.worldX);
        c.out.p2(p.worldZ);
        c.flush();
        return true;
    }
    return false;
}

const CATHERBY_BOOTH = { x: 2811, z: 3442 };

/** Opens the Catherby booth straight from where the player stands (runCookFood openBankFast, cooking.ts:362-391). */
async function openCatherbyBankFast(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<void> {
    if (q.st()?.bank?.isOpen) return;
    const booths = (q.st()?.nearbyLocs ?? []).filter((l: any) =>
        /bank (booth|chest)/i.test(l.name ?? '')
        && l.reachable !== false
        && (l.distance ?? 99) <= 12
        && (l.optionsWithIndex ?? []).some((o: any) => /^bank$/i.test(o.text ?? '') || /use.quickly/i.test(o.text ?? '')));
    const booth = booths.find((l: any) => l.x === CATHERBY_BOOTH.x && l.z === CATHERBY_BOOTH.z)
        ?? booths.sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
    const op = booth?.optionsWithIndex?.find((o: any) => /use.quickly/i.test(o.text ?? ''))
        ?? booth?.optionsWithIndex?.find((o: any) => /^bank$/i.test(o.text ?? ''));
    if (booth && op) {
        await clearModals(q);
        await q.opLoc(booth, op.opIndex);
        const opened = await q.waitUntil(() => !!q.st()?.bank?.isOpen, Math.min(24, Math.max(12, Math.ceil(booth.distance ?? 6) * 2 + 6)));
        if (opened && q.st()?.bank?.isOpen) return;
    }
    await walkTo(q, CATHERBY_BANK.x, CATHERBY_BANK.z, 2);
    await helpers.openBankChecked(q);
}

// ---- Fletching 99 by yew longbows ----
// cut_logs.dbrow:35 longbow = unstrung_yew_longbow, level 70, 750 tenths XP; bows.dbrow:64-69 stringing_yew_longbow
// level 70, 750 tenths XP. At 25x each cut and each string gives 1,875 XP.
// Seers yews: loc 1309 (yewtree, loc.pack:1310) at 2705,3459 / 2705,3464 / 2714,3459 (maps/m42_54.jm2 LOC "0 17 3",
// "0 17 8", "0 26 3"); the merged Seers yew logger stands at 2712,3462 and banks at 2727,3492
// (packages/workers/src/gather/woodcutting.ts:1089, :1846-1847).
const YEW_LOGS = 1515;
const UNSTRUNG_YEW_LONGBOW = 66;
const YEW_LONGBOW = 855;
const YEW_FLETCH_XP = 1875;
const SEERS_YEW_SPOT = { x: 2712, z: 3462 };
const SEERS_YEW_BANK = { x: 2727, z: 3492 };

export interface YewLongbowResult {
    fallback: boolean;
    stop: string;
    logsChopped: number;
    bowsCut: number;
    bowsStrung: number;
    bowsDropped: number;
    trips: number;
    knifeCycles?: number;
}

/** Same menu choice as fletchLogMenuOption (packages/workers/src/bank-artisan/fletching.ts:31-45), slot b = Long Bow. */
function yewLongbowMenuComponent(want: number): { component: string; makeX: boolean } {
    if (want <= 1) return { component: 'skill_multi2:make1_b', makeX: false };
    if (want === 5) return { component: 'skill_multi2:make5_b', makeX: false };
    if (want === 10) return { component: 'skill_multi2:make10_b', makeX: false };
    return { component: 'skill_multi2:makex_b', makeX: true };
}

/** Planned yew logs: each banked bowstring doubles the XP of one bow (cut + string). */
export function planYewLongbowLogs(remXp: number, stringsAvail: number, unstrungHeldOrBanked: number, logsHeld: number): number {
    let rem = Math.max(0, remXp);
    const stringNow = Math.min(Math.max(0, stringsAvail), Math.max(0, unstrungHeldOrBanked));
    rem -= stringNow * YEW_FLETCH_XP;
    let stringsLeft = Math.max(0, stringsAvail - stringNow);
    let logs = 0;
    const heldLogs = Math.max(0, logsHeld);
    while (rem > 0) {
        const perLog = YEW_FLETCH_XP * (stringsLeft > 0 ? 2 : 1);
        if (stringsLeft > 0) stringsLeft--;
        rem -= perLog;
        logs++;
    }
    return Math.max(0, logs - heldLogs);
}

const yewTreeAt = (q: QuestCtx, x: number, z: number) =>
    q.findLoc((l: any) => l.x === x && l.z === z && /^yew$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /^chop/i.test(o.text ?? '')));

async function fletchYewLongbows(q: QuestCtx, helpers: RunnerContext['helpers']): Promise<YewLongbowResult> {
    const res: YewLongbowResult = { fallback: false, stop: '', logsChopped: 0, bowsCut: 0, bowsStrung: 0, bowsDropped: 0, trips: 0 };
    if (helpers.skillLvl(q, 'Fletching') < 70) return { ...res, fallback: true, stop: 'fletching<70' };
    const keep = () => new Set<number>([ID.knife, ID.runeAxe, YEW_LOGS, ID.logs]);
    let stringsBank = 0;
    let unstrungBank = 0;

    const atBank = async (): Promise<void> => {
        await walkTo(q, SEERS_YEW_BANK.x, SEERS_YEW_BANK.z, 2);
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, keep());
        stringsBank = bankCount(q, ID.bowString);
        unstrungBank = bankCount(q, UNSTRUNG_YEW_LONGBOW);
        // String banked bows: one bowstring on one bow per action, no delay (bows.rs2 string_bow), 5 actions per tick.
        let stringStall = 0;
        while (q.xp('Fletching') < XP_99 && stringsBank > 0 && unstrungBank > 0 && stringStall < 3) {
            if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, keep());
            const free = 28 - q.inv().length;
            const needBows = Math.ceil((XP_99 - q.xp('Fletching')) / YEW_FLETCH_XP);
            const n = Math.min(Math.floor(free / 2), stringsBank, unstrungBank, needBows);
            if (n <= 0) break;
            await helpers.withdrawIds(q, [
                { id: UNSTRUNG_YEW_LONGBOW, amount: n },
                { id: ID.bowString, amount: n },
            ]);
            const strung0 = q.cnt(YEW_LONGBOW);
            for (let pass = 0; pass < 4 && q.cnt(UNSTRUNG_YEW_LONGBOW) > 0 && q.cnt(ID.bowString) > 0 && q.xp('Fletching') < XP_99; pass++) {
                const bows = q.inv().filter((i: any) => i.id === UNSTRUNG_YEW_LONGBOW);
                const strs = q.inv().filter((i: any) => i.id === ID.bowString);
                const pairs = bows.slice(0, Math.min(bows.length, strs.length)).map((b: any, k: number) => ({ bow: b.slot, str: strs[k]!.slot }));
                await batchProcess5PerTick(q, pairs, p =>
                    q.s.direct({ type: 'useItemOnItem', sourceSlot: p.str, targetSlot: p.bow, reason: 'SDK string yew longbow' }),
                );
                await waitTicks(q.s, 1);
            }
            const strungNow = q.cnt(YEW_LONGBOW) - strung0;
            res.bowsStrung += strungNow;
            stringStall = strungNow > 0 ? 0 : stringStall + 1;
            await helpers.depositAllExceptIds(q, keep());
            stringsBank = bankCount(q, ID.bowString);
            unstrungBank = bankCount(q, UNSTRUNG_YEW_LONGBOW);
        }
        if (q.xp('Fletching') >= XP_99) return;
        if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
        const logsBank = bankCount(q, YEW_LOGS);
        const want = planYewLongbowLogs(XP_99 - q.xp('Fletching'), stringsBank, unstrungBank, q.cnt(YEW_LOGS));
        const take = Math.min(logsBank, want, 28 - q.inv().length);
        if (take > 0) await helpers.withdrawIds(q, [{ id: YEW_LOGS, amount: q.cnt(YEW_LOGS) + take }]);
    };

    // Gear: knife (required) and the rune axe, wielded when the account can.
    await atBank();
    if (q.xp('Fletching') >= XP_99) return { ...res, stop: 'target-level' };
    if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
    const axeWorn = () => (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.runeAxe);
    await helpers.withdrawIds(q, [
        ...(!q.has(ID.knife) && bankCount(q, ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
        ...(!q.has(ID.runeAxe) && !axeWorn() && bankCount(q, ID.runeAxe) > 0 ? [{ id: ID.runeAxe, amount: 1 }] : []),
        // One normal log is the protected log for the 3-tick knife reset (knife-reset.ts hasKnifeAndLogs).
        ...(!q.has(ID.logs) && bankCount(q, ID.logs) > 0 ? [{ id: ID.logs, amount: 1 }] : []),
    ]);
    await helpers.closeBankChecked(q);
    if (!q.has(ID.knife)) return { ...res, fallback: true, stop: 'no-knife' };
    if (q.has(ID.runeAxe) && !axeWorn()) await helpers.equipById(q, ID.runeAxe).catch(() => {});
    if (!q.has(ID.runeAxe) && !axeWorn()) return { ...res, fallback: true, stop: 'no-axe' };

    const refused = new Map<string, number>();
    let noYewTicks = 0;
    while (q.xp('Fletching') < XP_99 && res.trips < 80) {
        res.trips++;
        // 1) Chop until the pack is full or the planned logs are held.
        const logsWant = () => Math.min(
            q.cnt(YEW_LOGS) + 28 - q.inv().length,
            q.cnt(YEW_LOGS) + planYewLongbowLogs(XP_99 - q.xp('Fletching'), stringsBank, unstrungBank + q.cnt(UNSTRUNG_YEW_LONGBOW), q.cnt(YEW_LOGS)),
        );
        if (q.cnt(YEW_LOGS) < logsWant()) await walkTo(q, SEERS_YEW_SPOT.x, SEERS_YEW_SPOT.z, 3);
        while (q.cnt(YEW_LOGS) < logsWant() && q.inv().length < 28) {
            await clearModals(q);
            const tree = (q.st()?.nearbyLocs ?? [])
                .filter((l: any) =>
                    /^yew$/i.test(l.name ?? '')
                    && l.reachable !== false
                    && (l.distance ?? 99) <= 20
                    && (refused.get(`${l.x},${l.z}`) ?? -1) < q.T()
                    && (l.optionsWithIndex ?? []).some((o: any) => /^chop/i.test(o.text ?? '')))
                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
            if (!tree) {
                // All three Seers yews can be stumps (respawn 120-199 ticks, woodcut.rs2:172).
                noYewTicks += 5;
                if (res.logsChopped === 0 && noYewTicks >= 300) return { ...res, fallback: true, stop: 'no-reachable-yew' };
                if (noYewTicks >= 900) {
                    res.stop = 'yew-stall';
                    break;
                }
                await walkTo(q, SEERS_YEW_SPOT.x, SEERS_YEW_SPOT.z, 3);
                await waitTicks(q.s, 5);
                continue;
            }
            const chopOp = tree.optionsWithIndex.find((o: any) => /^chop/i.test(o.text ?? '')).opIndex;
            await q.opLoc(tree, chopOp);
            // woodcut.rs2 repeats the chop (p_oploc(3)) until the pack is full or the tree falls.
            let lastLogs = q.cnt(YEW_LOGS);
            let lastGain = q.T();
            let gainedHere = false;
            let besideTree = false;
            while (q.cnt(YEW_LOGS) < logsWant() && q.inv().length < 28) {
                // 3-tick knife reset (knife-reset.ts runWcKnifeCycle, as woodcutting.ts uses it): once at the tree
                // (first log gained, or the yew within 1 tile), each cycle sends knife-on-normal-log + make1 + chop in one
                // tick; the chop cancels the cut and keeps %action_delay, so a woodcut roll lands every 3 ticks.
                const here = yewTreeAt(q, tree.x, tree.z);
                if (!besideTree && (gainedHere || (here && (here.distance ?? 99) <= 1))) besideTree = true;
                if (besideTree && here && process.env.YEW_KNIFE !== '0' && hasKnifeAndLogs(q.inv())) {
                    await runWcKnifeCycle({
                        inventory: q.inv(),
                        tree: { x: tree.x, z: tree.z, locId: tree.id, optionIndex: chopOp },
                        make1: MAKE1_COMP,
                        isDialogOpen: () => !!q.st()?.dialog?.isOpen,
                        send: (acts: KnifeAction[]) => Promise.all(acts.map(a => q.s.direct({ ...a, reason: 'SDK yew knife reset' } as any))).then(() => undefined),
                        waitTicks: (t: number) => waitTicks(q.s, t),
                    });
                    res.knifeCycles = (res.knifeCycles ?? 0) + 1;
                } else {
                    await q.waitUntil(() => q.cnt(YEW_LOGS) > lastLogs || !yewTreeAt(q, tree.x, tree.z), 6);
                }
                if (q.cnt(YEW_LOGS) > lastLogs) {
                    res.logsChopped += q.cnt(YEW_LOGS) - lastLogs;
                    lastLogs = q.cnt(YEW_LOGS);
                    lastGain = q.T();
                    gainedHere = true;
                    noYewTicks = 0;
                }
                if (!yewTreeAt(q, tree.x, tree.z)) break;
                // No log for 60 ticks (about 4x the expected roll gap at 99 with a rune axe): click again,
                // or skip this tree for 100 ticks when it never gave a log (cant_reach / blocked side).
                if (q.T() - lastGain >= 60) {
                    if (!gainedHere) refused.set(`${tree.x},${tree.z}`, q.T() + 100);
                    break;
                }
            }
        }
        // 2) Knife MakeX on the held logs: one bow per 2 ticks (cut_logs.rs2 process_fletch_logs, %action_delay + 2).
        let cutMiss = 0;
        while (q.cnt(YEW_LOGS) > 0 && q.xp('Fletching') < XP_99 && cutMiss < 3) {
            await clearModals(q);
            const knife = q.inv().find((i: any) => i.id === ID.knife);
            const log = q.inv().find((i: any) => i.id === YEW_LOGS);
            if (!knife || !log) break;
            await q.s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK knife yew log' });
            const menu = await q.waitUntil(() => !!q.st()?.dialog?.isOpen || !!q.st()?.interface?.isOpen, 6);
            if (!menu) {
                cutMiss++;
                continue;
            }
            const want = q.cnt(YEW_LOGS);
            const opt = yewLongbowMenuComponent(want);
            await q.s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK yew longbow' });
            if (opt.makeX) {
                const c = (q.s as any).client as { isChatBackInputOpen?: () => boolean } | undefined;
                if (typeof c?.isChatBackInputOpen === 'function') await q.waitUntil(() => Boolean(c.isChatBackInputOpen?.()), 4);
                if (typeof (q.s.sdk as any)?.sendCountDialog === 'function') await (q.s.sdk as any).sendCountDialog(want);
                else await q.s.direct({ type: 'submitCountDialog', value: want, reason: 'SDK' } as any);
            }
            const bows0 = q.cnt(UNSTRUNG_YEW_LONGBOW);
            let lastLogsC = q.cnt(YEW_LOGS);
            let lastProg = q.T();
            while (q.cnt(YEW_LOGS) > 0 && q.xp('Fletching') < XP_99) {
                await waitTicks(q.s, 1);
                if (q.cnt(YEW_LOGS) < lastLogsC) {
                    lastLogsC = q.cnt(YEW_LOGS);
                    lastProg = q.T();
                }
                const d: any = q.st()?.dialog;
                if (d?.isOpen && (d.options ?? []).length <= 1 && q.T() - lastProg >= 2) break; // level-up page ends the queue
                if (q.T() - lastProg >= 6) break;
            }
            const made = q.cnt(UNSTRUNG_YEW_LONGBOW) - bows0;
            res.bowsCut += Math.max(0, made);
            cutMiss = made > 0 ? 0 : cutMiss + 1;
        }
        if (q.xp('Fletching') >= XP_99) break;
        if (res.stop === 'yew-stall' && q.cnt(UNSTRUNG_YEW_LONGBOW) === 0) break;
        // 3) Bowstrings left in the bank: bank the bows and string them; none left: drop the bows (5 per tick).
        if (stringsBank > unstrungBank) {
            await atBank();
            if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
            await helpers.closeBankChecked(q);
        } else {
            for (let pass = 0; pass < 3 && q.cnt(UNSTRUNG_YEW_LONGBOW) > 0; pass++) {
                const slots = q.inv().filter((i: any) => i.id === UNSTRUNG_YEW_LONGBOW).map((i: any) => i.slot);
                const before = q.cnt(UNSTRUNG_YEW_LONGBOW);
                await batchProcess5PerTick(q, slots, slot => q.s.direct({ type: 'dropItem', slot, reason: 'SDK drop unstrung yew longbow' }));
                res.bowsDropped += Math.max(0, before - q.cnt(UNSTRUNG_YEW_LONGBOW));
            }
        }
        if (res.stop === 'yew-stall') break;
    }
    if (!res.stop) res.stop = q.xp('Fletching') >= XP_99 ? 'target-level' : res.trips >= 80 ? 'trip-cap' : 'no-progress';
    return res;
}

/** First cook straight from the bank tile: useItemOnLoc closes the bank (OpLocUHandler.ts:68) and paths to the range. */
async function cookFirstFromBank(q: QuestCtx, helpers: RunnerContext['helpers'], rawId: number): Promise<void> {
    const range = q.findLoc((l: any) => /range/i.test(l.name ?? '') && Math.abs(l.x - CATHERBY_RANGE.x) <= 2 && Math.abs(l.z - CATHERBY_RANGE.z) <= 2);
    const it = q.inv().find((i: any) => i.id === rawId);
    if (range && it && range.reachable !== false && (range.distance ?? 99) <= 12) {
        const before = q.cnt(rawId);
        await q.s.direct({ type: 'useItemOnLoc', itemSlot: it.slot, x: range.x, z: range.z, locId: range.id, reason: 'SDK cook from bank' });
        await q.waitUntil(() => q.cnt(rawId) < before || q.xp('Cooking') >= XP_99, Math.max(18, Math.min(30, Math.ceil(range.distance ?? 6) * 3 + 4)));
        if (q.cnt(rawId) < before) return;
    }
    if (q.st()?.bank?.isOpen) await helpers.closeBankChecked(q);
    await walkTo(q, CATHERBY_RANGE.x, CATHERBY_RANGE.z - 1, 1);
}

async function buyBatchWithReserve(
    q: QuestCtx,
    npcRe: RegExp,
    requests: ReadonlyArray<{ id: number; maxBuy: number; fallbackUnitPrice: number }>,
    reserveCoins = 2000,
): Promise<void> {
    const nonEmpty = requests.filter(r => r.maxBuy > 0);
    if (nonEmpty.length === 0) return;
    let remainingBudget = Math.max(0, q.cnt(ID.coins) - reserveCoins);
    if (remainingBudget <= 0) return;
    const targets: Array<{ id: number; wantTotal: number; stackable: true }> = [];
    for (const req of nonEmpty) {
        const afford = Math.floor(remainingBudget / Math.max(1, req.fallbackUnitPrice));
        const delta = Math.min(req.maxBuy, afford);
        if (delta <= 0) continue;
        remainingBudget -= delta * Math.max(1, req.fallbackUnitPrice);
        targets.push({ id: req.id, wantTotal: q.cnt(req.id) + delta, stackable: true });
    }
    if (targets.length === 0) return;
    await buyShopResilient(q, npcRe, targets).catch(() => {});
}

export async function run(ctx: RunnerContext): Promise<void> {
    const part = process.env.LOOP_C_PART ?? 'all';
    const { helpers } = ctx;
    const q = await ctx.openQuest({ cap: 300000, eatAt: 35, food: [ID.karambwan, ID.shark, ID.swordfish, ID.lobster, ID.cake, ID.cake23, ID.cakeSlice], lumbridgeOk: true, burst: true });

    try {
        assertSweep15Start(q, helpers, 'LOOP_C');

        if (part === 'all' || part === '1') {
        // ==================================================================
        // Part C1a: Woodcutting -> 99 at Draynor Willows (bank enough Willows for FM 99)
        // ==================================================================
        if (q.cheb(3269, 3167) <= 30) {
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            await ensureKnifeAcquired(q, helpers);
        }
        await ensureAtDraynorBankOpen(q, helpers);
        await helpers.depositAllExceptIds(q, new Set());
        await ensureTransportWarchest(q, {
            minCoins: 10_000,
            targetCoins: 25_000,
            minLaw: 15,
            targetLaw: 30,
            ensureStaves: true,
            reopenBank: true,
            craftJewellery: false,
        });
        await ensureKnifeAcquired(q, helpers);
        await ensureAtDraynorBankOpen(q, helpers);
        let willowsBanked = bankCount(q, ID.willowLogs);
        const willowsNeedForFm = Math.max(0, Math.ceil((XP_99 - q.xp('Firemaking')) / 2250));
        if (q.xp('Woodcutting') < XP_99 || willowsBanked < willowsNeedForFm) {
            const normLogsAvail = bankCount(q, ID.logs);
            await helpers.withdrawIds(q, [
                { id: ID.runeAxe, amount: 1 },
                ...(bankCount(q, ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
                ...(normLogsAvail > 0 ? [{ id: ID.logs, amount: Math.min(5, normLogsAvail) }] : []),
            ]);
            await helpers.closeBankChecked(q);
            if (!q.has(ID.logs)) {
                await walkTo(q, 3102, 3233, 3);
                for (let k = 0; k < 20 && !q.has(ID.logs); k++) {
                    const t = q.findLoc(l => /^tree$/i.test(l.name) && l.reachable !== false && l.optionsWithIndex?.some((o: any) => /^chop/i.test(o.text)));
                    if (t) {
                        await q.opLoc(t, t.optionsWithIndex.find((o: any) => /^chop/i.test(o.text)).opIndex);
                        await q.waitUntil(() => q.has(ID.logs), 12);
                    } else await waitTicks(q.s, 2);
                }
            }

            const wcStartTick = q.T();
            const wcStartXp = q.xp('Woodcutting');
            let willowsChopped = 0;
            let wcXpPerLog = 0;
            let wcTrips = 0;

            while (q.xp('Woodcutting') < XP_99 || willowsBanked < willowsNeedForFm) {
                await walkTo(q, DRAYNOR_WILLOWS.x, DRAYNOR_WILLOWS.z, 3);
                let stall = 0;
                while ((q.xp('Woodcutting') < XP_99 || (willowsBanked + q.cnt(ID.willowLogs)) < willowsNeedForFm) && q.inv().length < 28 && stall < 40) {
                    await clearModals(q);
                    const tree = (q.st()?.nearbyLocs ?? [])
                        .filter((l: any) => /^willow$/i.test(l.name) && l.reachable !== false && l.x >= 3080 && l.x <= 3092 && l.z >= 3224 && l.z <= 3240 && l.optionsWithIndex?.some((o: any) => /^chop/i.test(o.text)))
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (!tree) {
                        await waitTicks(q.s, 1);
                        stall++;
                        continue;
                    }
                    const chopOp = tree.optionsWithIndex.find((o: any) => /^chop/i.test(o.text)).opIndex;
                    const xpBefore = q.xp('Woodcutting');
                    const knife = q.inv().find((i: any) => i.id === ID.knife);
                    const log = q.inv().find((i: any) => i.id === ID.logs);
                    const px = q.pos()?.worldX ?? 0;
                    const pz = q.pos()?.worldZ ?? 0;
                    const treeCheb = Math.max(Math.abs(px - tree.x), Math.abs(pz - tree.z));
                    if (treeCheb <= 1 && knife && log) {
                        await threeTickCutCycle(q, {
                            family: 'delayed',
                            knifeId: ID.knife,
                            logId: ID.logs,
                            dropId: willowsBanked >= willowsNeedForFm ? ID.willowLogs : undefined,
                            interact: () => q.s.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: chopOp, reason: 'SDK' }),
                        });
                    } else {
                        await q.s.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: chopOp, reason: 'SDK' });
                        await q.waitUntil(() => q.xp('Woodcutting') > xpBefore, 10);
                    }
                    const gain = q.xp('Woodcutting') - xpBefore;
                    if (gain > 0) {
                        if (wcXpPerLog === 0) wcXpPerLog = gain;
                        willowsChopped++;
                        stall = 0;
                        if (willowsBanked >= willowsNeedForFm) {
                            const wl = q.inv().find((i: any) => i.id === ID.willowLogs);
                            if (wl) await q.s.direct({ type: 'dropItem', slot: wl.slot, reason: 'SDK' });
                        }
                    } else {
                        stall++;
                    }
                }
                if (willowsBanked < willowsNeedForFm && q.cnt(ID.willowLogs) > 0) {
                    const cnt = q.cnt(ID.willowLogs);
                    await walkTo(q, DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2);
                    await helpers.openBankChecked(q);
                    const wl = q.inv().find((i: any) => i.id === ID.willowLogs);
                    if (wl) await q.s.bot.depositItem(wl, -1);
                    await q.waitUntil(() => q.cnt(ID.willowLogs) === 0, 10);
                    willowsBanked += cnt;
                    wcTrips++;
                    await helpers.closeBankChecked(q);
                } else if (q.cnt(ID.willowLogs) > 0) {
                    await helpers.dropAllId(q, ID.willowLogs);
                }
                if (stall >= 40) throw new Error(`WC stalled at Draynor Willows (chopped=${willowsChopped})`);
            }
            const wcTicks = q.T() - wcStartTick;
            const wcGain = q.xp('Woodcutting') - wcStartXp;
            console.log(`LOOP_C_WC ${JSON.stringify({
                startXp: wcStartXp,
                endXp: q.xp('Woodcutting'),
                level: helpers.skillLvl(q, 'Woodcutting'),
                willowsChopped,
                willowsBanked,
                wcXpPerLog,
                wcTrips,
                ticks: wcTicks,
                xpPerHr: xpPerHour(wcGain, wcTicks),
            })}`);
        } else {
            await helpers.closeBankChecked(q);
        }

        // ==================================================================
        // Part C1b: Firemaking 55 -> 99 (burn 423 banked Willow logs at Draynor)
        // ==================================================================
        await ensureAtDraynorBankOpen(q, helpers);
        await helpers.depositAllExceptIds(q, new Set());
        if (q.xp('Firemaking') < XP_99) {
            await helpers.withdrawIds(q, [{ id: ID.tinderbox, amount: 1 }]);
        }
        await helpers.closeBankChecked(q);

        const fmStartTick = q.T();
        const fmStartXp = q.xp('Firemaking');
        let logsBurned = 0;
        let fmFails = 0;
        let fmXpPerLog = 0;
        let fmRow = 0;
        const fmTiles = expandFmRows(DRAYNOR_FM_ROWS);
        const refusedUntil = new Map<string, number>();
        const fireAt = (t: { x: number; z: number }) =>
            (q.st()?.nearbyLocs ?? []).some((l: any) => l.x === t.x && l.z === t.z && /^fire$/i.test(l.name ?? ''));
        const isFmTileBlocked = (t: { x: number; z: number }) =>
            fireAt(t) || (refusedUntil.get(`${t.x},${t.z}`) ?? -1) > q.T();

        while (q.xp('Firemaking') < XP_99) {
            await clearModals(q);
            await walkTo(q, DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2);
            await helpers.openBankChecked(q);
            const bankWillow = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.willowLogs);
            if (!bankWillow || bankWillow.count === 0) {
                if (bankCount(q, ID.runeAxe) <= 0) {
                    await helpers.closeBankChecked(q);
                    break;
                }
                await helpers.withdrawIds(q, [{ id: ID.runeAxe, amount: 1 }]);
                await helpers.closeBankChecked(q);
                await walkTo(q, DRAYNOR_WILLOWS.x, DRAYNOR_WILLOWS.z, 2);
                const needLogs = Math.min(26, Math.ceil((XP_99 - q.xp('Firemaking')) / 2250) + 2);
                for (let ct = 0; ct < 200 && q.cnt(ID.willowLogs) < needLogs && q.inv().length < 28; ct++) {
                    await clearModals(q);
                    const tree = (q.st()?.nearbyLocs ?? [])
                        .filter((l: any) => /willow/i.test(l.name ?? '') && l.reachable !== false && l.optionsWithIndex?.some((o: any) => /chop down/i.test(o.text ?? '')))
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (tree) {
                        const beforeLogs = q.cnt(ID.willowLogs);
                        const op = tree.optionsWithIndex.find((o: any) => /chop down/i.test(o.text ?? '')).opIndex;
                        await q.opLoc(tree, op);
                        await q.waitUntil(() => q.cnt(ID.willowLogs) > beforeLogs || q.inv().length >= 28, 8);
                    } else {
                        await waitTicks(q.s, 2);
                    }
                }
                await walkTo(q, DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2);
                await helpers.openBankChecked(q);
                const axeItem = q.inv().find((i: any) => i.id === ID.runeAxe);
                if (axeItem) {
                    await q.s.bot.depositItem(axeItem, 1);
                    await q.waitUntil(() => !q.has(ID.runeAxe), 8);
                }
                await helpers.closeBankChecked(q);
                if (q.cnt(ID.willowLogs) === 0) break;
            } else {
                const want = Math.min(27, bankWillow.count);
                await q.s.bot.withdrawItem(bankWillow, want);
                await q.waitUntil(() => q.cnt(ID.willowLogs) >= want, 10);
                await helpers.closeBankChecked(q);
            }

            let cursor = fmRowStartIndex(fmRow, DRAYNOR_FM_ROWS);
            fmRow++;

            while (q.cnt(ID.willowLogs) > 0 && q.xp('Firemaking') < XP_99) {
                await clearModals(q);
                const posNow = q.pos();
                const onRowIdx = posNow
                    ? fmTiles.findIndex(t => t.x === posNow.worldX && t.z === posNow.worldZ)
                    : -1;
                if (onRowIdx < 0 || isFmTileBlocked(fmTiles[onRowIdx]!)) {
                    let nextIdx = findNextFreeFmTile(fmTiles, cursor, isFmTileBlocked);
                    for (let w = 0; nextIdx < 0 && w < 40; w++) {
                        await waitTicks(q.s, 2);
                        nextIdx = findNextFreeFmTile(fmTiles, cursor, isFmTileBlocked);
                    }
                    if (nextIdx < 0) break;
                    const target = fmTiles[nextIdx]!;
                    const reached = await walkToFmTileBounded(q, target.x, target.z);
                    if (!reached) {
                        refusedUntil.set(`${target.x},${target.z}`, q.T() + 200);
                        cursor = (nextIdx + 1) % fmTiles.length;
                        continue;
                    }
                    cursor = nextIdx;
                } else {
                    cursor = onRowIdx;
                }

                const tbox = q.inv().find((i: any) => i.id === ID.tinderbox);
                const wlog = q.inv().find((i: any) => i.id === ID.willowLogs);
                if (!tbox || !wlog) break;
                const x0 = q.xp('Firemaking');
                const t0 = q.T();
                const msgLen0 = (q.st()?.gameMessages ?? []).length;
                const curPos = q.pos()!;
                await q.s.direct({ type: 'useItemOnItem', sourceSlot: tbox.slot, targetSlot: wlog.slot, reason: 'SDK' });

                let lit = false;
                let blockedMsg = false;
                for (let wt = 0; wt < 28; wt++) {
                    await waitTicks(q.s, 1);
                    if (q.xp('Firemaking') > x0) {
                        lit = true;
                        break;
                    }
                    const newMsgs = (q.st()?.gameMessages ?? []).slice(msgLen0);
                    if (newMsgs.some((m: any) => /can't light a fire here/i.test(m.text ?? ''))) {
                        refusedUntil.set(`${curPos.worldX},${curPos.worldZ}`, q.T() + 200);
                        blockedMsg = true;
                        break;
                    }
                    const elapsed = q.T() - t0;
                    if (elapsed >= 8 && elapsed % 6 === 0 && (q.st()?.player?.animId ?? -1) === -1) {
                        const gLog = (q.st()?.groundItems ?? []).find(
                            (g: any) => g.id === ID.willowLogs && g.x === curPos.worldX && g.z === curPos.worldZ,
                        );
                        if (gLog) {
                            await q.s.direct({
                                type: 'interactGroundItem',
                                x: gLog.x,
                                z: gLog.z,
                                itemId: gLog.id,
                                optionIndex: 4,
                                reason: 'SDK fm ground relight',
                            });
                        }
                    }
                }
                if (!lit) {
                    if (!blockedMsg) {
                        refusedUntil.set(`${curPos.worldX},${curPos.worldZ}`, q.T() + 200);
                    }
                    cursor = (cursor + 1) % fmTiles.length;
                    continue;
                }
                // Wait 1 tick for ~push_player's p_delay(0) to clear before the next burn
                await waitTicks(q.s, 1);
                const dt = q.T() - t0;
                if (dt > 5) fmFails += Math.floor((dt - 1) / 4);
                if (fmXpPerLog === 0) fmXpPerLog = q.xp('Firemaking') - x0;
                logsBurned++;
                cursor = (cursor + 1) % fmTiles.length;
            }
        }
        const fmTicks = q.T() - fmStartTick;
        const fmGain = q.xp('Firemaking') - fmStartXp;
        console.log(`LOOP_C_FM ${JSON.stringify({
            startXp: fmStartXp,
            endXp: q.xp('Firemaking'),
            level: helpers.skillLvl(q, 'Firemaking'),
            logsBurned,
            fmFails,
            fmXpPerLog,
            ticks: fmTicks,
            ticksPerLog: Number((fmTicks / Math.max(1, logsBurned)).toFixed(2)),
            xpPerHr: xpPerHour(fmGain, fmTicks),
        })}`);

        if (q.xp('Firemaking') < XP_99) {
            helpers.recordDiscrepancy(16, 'Loop C Firemaking 99', '>= 998,458 XP from banked Willow logs', `${q.xp('Firemaking')} XP (${logsBurned} burned)`, 'bug', q.T());
        }

        // ==================================================================
        // Part C1c: Craft ~500 Mithril/Adamant Arrows for Loop B Blue Dragons
        // ==================================================================
        await ensureAtDraynorBankOpen(q, helpers);
        await helpers.depositAllExceptIds(q, new Set());
        await ensureTransportWarchest(q, {
            minCoins: 15_000,
            targetCoins: 35_000,
            minLaw: 10,
            targetLaw: 25,
            ensureStaves: true,
            reopenBank: true,
            craftJewellery: false,
        });
        await ensureAtDraynorBankOpen(q, helpers);
        const existingDragArrows = bankCount(q, ID.mithrilArrow) + bankCount(q, ID.adamantArrow);
        if (existingDragArrows < 500) {
            const coinsAvail = bankCount(q, ID.coins);
            const airAvail = bankCount(q, ID.airRune);
            const waterAvail = bankCount(q, ID.waterRune);
            const lawAvail = bankCount(q, ID.lawRune);
            const featAvail = bankCount(q, ID.feather);
            const shaftAvail = bankCount(q, ID.arrowShaft);
            const hlAvail = bankCount(q, ID.headlessArrow);
            const mithTipsAvail = bankCount(q, ID.mithrilTips);
            const addyTipsAvail = bankCount(q, ID.adamantTips);
            const hasMagicShortbowBanked = bankCount(q, ID.magicShortbow) > 0;
            await helpers.withdrawIds(q, [
                ...(coinsAvail > 0 ? [{ id: ID.coins, amount: Math.min(40000, coinsAvail) }] : []),
                ...(airAvail > 0 ? [{ id: ID.airRune, amount: Math.min(40, airAvail) }] : []),
                ...(waterAvail > 0 ? [{ id: ID.waterRune, amount: Math.min(15, waterAvail) }] : []),
                ...(lawAvail > 0 ? [{ id: ID.lawRune, amount: Math.min(15, lawAvail) }] : []),
                ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                ...(featAvail > 0 ? [{ id: ID.feather, amount: Math.min(600, featAvail) }] : []),
                ...(shaftAvail > 0 ? [{ id: ID.arrowShaft, amount: Math.min(600, shaftAvail) }] : []),
                ...(hlAvail > 0 ? [{ id: ID.headlessArrow, amount: Math.min(600, hlAvail) }] : []),
                ...(mithTipsAvail > 0 ? [{ id: ID.mithrilTips, amount: Math.min(600, mithTipsAvail) }] : []),
                ...(addyTipsAvail > 0 ? [{ id: ID.adamantTips, amount: Math.min(600, addyTipsAvail) }] : []),
            ]);
            await helpers.closeBankChecked(q);

            const haveReadyMats =
                (q.cnt(ID.mithrilTips) + q.cnt(ID.adamantTips)) >= 500
                && (q.cnt(ID.headlessArrow) + Math.min(q.cnt(ID.feather), q.cnt(ID.arrowShaft))) >= 500;
            if (!haveReadyMats) {
                const featNeed = 550 - (q.cnt(ID.headlessArrow) + q.cnt(ID.feather));
                if (featNeed > 0) {
                    await walkTo(q, 3013, 3225, 3);
                    await buyUpTo(q, /gerrant/i, ID.feather, featNeed);
                }
                await safeTeleWithStaff(q, 'camelot tele arrows c1', 'magic:camelot_teleport', 2757, 3478);
                await walkTo(q, HICKTON_POS.x, HICKTON_POS.z, 3);
                const tipsHave0 = q.cnt(ID.mithrilTips) + q.cnt(ID.adamantTips);
                if (tipsHave0 < 500) {
                    await buyUpTo(q, /hickton/i, ID.mithrilTips, 500 - tipsHave0);
                }
                const tipsHave1 = q.cnt(ID.mithrilTips) + q.cnt(ID.adamantTips);
                if (tipsHave1 < 500) {
                    await buyUpTo(q, /hickton/i, ID.adamantTips, 500 - tipsHave1);
                }
                await walkTo(q, 2656, 3439, 2);
                const rgDoorC1 = q.findLoc(l => /guild door|door/i.test(l.name) && l.distance <= 6);
                if (rgDoorC1) {
                    await q.opLoc(rgDoorC1, 1);
                    await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2658 && (q.pos()?.worldZ ?? 9999) <= 3438, 12);
                }
                await walkTo(q, RANGING_GUILD_SHOP.x, RANGING_GUILD_SHOP.z, 3);
                if (q.cnt(ID.arrowShaft) + q.cnt(ID.headlessArrow) < 500) {
                    await buyUpTo(q, /^bow and arrow salesman$/i, ID.arrowShaft, 500 - (q.cnt(ID.arrowShaft) + q.cnt(ID.headlessArrow)));
                }
                if (q.cnt(ID.mithrilTips) + q.cnt(ID.adamantTips) < 500) {
                    await buyUpTo(q, /^bow and arrow salesman$/i, ID.mithrilTips, 500 - (q.cnt(ID.mithrilTips) + q.cnt(ID.adamantTips)));
                }
            }
            // Attach feathers -> arrow shafts -> tips (5 batches/tick via batchProcess5PerTick)
            await attachArrowBatches(q, ID.feather, ID.arrowShaft);
            for (const tipId of [ID.adamantTips, ID.mithrilTips]) {
                await attachArrowBatches(q, tipId, ID.headlessArrow);
            }
            if (!haveReadyMats || q.cheb(RANGING_GUILD_SHOP.x, RANGING_GUILD_SHOP.z) <= 25) {
                await walkTo(q, 2659, 3437, 2);
                const rgOut = q.findLoc(l => /guild door|door/i.test(l.name) && l.distance <= 6);
                if (rgOut) { await q.opLoc(rgOut, 1); await waitTicks(q.s, 3); }
            }

            // Buy Rune arrows + craft Magic shortbow (1x Magic log @ 2690,3427 + Bow string) if Fletching >= 80 & WC >= 75
            if ((!haveReadyMats || q.cheb(2724, 3493) <= 120)
                && !hasMagicShortbowBanked && !q.has(ID.magicShortbow)
                && helpers.skillLvl(q, 'Woodcutting') >= 75 && helpers.skillLvl(q, 'Fletching') >= 80) {
                try {
                    await walkTo(q, 2724, 3493, 2);
                    await helpers.openBankChecked(q);
                    const takeMagicBowItems: Array<{ id: number; amount: number }> = [
                        ...(q.has(ID.runeAxe) ? [] : bankCount(q, ID.runeAxe) > 0 ? [{ id: ID.runeAxe, amount: 1 }] : []),
                        ...(q.has(ID.knife) ? [] : bankCount(q, ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
                        ...(bankCount(q, ID.bowString) > 0 ? [{ id: ID.bowString, amount: 1 }] : []),
                    ];
                    if (takeMagicBowItems.length > 0) await helpers.withdrawIds(q, takeMagicBowItems);
                    await helpers.closeBankChecked(q);
                    if (q.has(ID.runeAxe) && q.has(ID.knife)) {
                        await walkTo(q, 2690, 3427, 2);
                        for (let mt = 0; mt < 45 && !q.has(ID.magicLogs) && !q.has(ID.magicShortbowU); mt++) {
                            const mTree = q.findLoc(l => (l.id === 1306 || /magic tree/i.test(l.name ?? '')) && l.reachable !== false && l.optionsWithIndex?.some((o: any) => /chop/i.test(o.text)));
                            if (mTree) {
                                await q.opLoc(mTree, mTree.optionsWithIndex.find((o: any) => /chop/i.test(o.text)).opIndex);
                                await q.waitUntil(() => q.has(ID.magicLogs), 15);
                            } else await waitTicks(q.s, 2);
                        }
                        if (q.has(ID.magicLogs)) {
                            const kn = q.inv().find((i: any) => i.id === ID.knife)!;
                            const ml = q.inv().find((i: any) => i.id === ID.magicLogs)!;
                            await q.s.direct({ type: 'useItemOnItem', sourceSlot: kn.slot, targetSlot: ml.slot, reason: 'SDK' });
                            await q.waitUntil(() => !!q.st()?.interface?.isOpen || !!q.st()?.dialog?.isOpen, 8);
                            await q.s.direct({ type: 'clickComponent', componentId: MAKE1_COMP, reason: 'SDK' });
                            await q.waitUntil(() => q.has(ID.magicShortbowU), 10);
                            await clearModals(q);
                        }
                        if (q.has(ID.magicShortbowU) && q.has(ID.bowString)) {
                            const msU = q.inv().find((i: any) => i.id === ID.magicShortbowU)!;
                            const bs = q.inv().find((i: any) => i.id === ID.bowString)!;
                            await q.s.direct({ type: 'useItemOnItem', sourceSlot: bs.slot, targetSlot: msU.slot, reason: 'SDK' });
                            await q.waitUntil(() => q.has(ID.magicShortbow), 8);
                        }
                    }
                } catch {
                    // Best-effort Magic shortbow upgrade
                }
            }

            const arrowDepBank = q.cheb(2724, 3493) < q.cheb(DRAYNOR_BANK.x, DRAYNOR_BANK.z)
                ? { x: 2724, z: 3493 }
                : DRAYNOR_BANK;
            await walkTo(q, arrowDepBank.x, arrowDepBank.z, 2);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            await helpers.closeBankChecked(q);
        } else {
            await helpers.closeBankChecked(q);
        }
        } // end part 1

        if (part === '1') {
            await q.end(true, `Loop C Part 1 complete: WC=${q.xp('Woodcutting')} FM=${q.xp('Firemaking')}`);
            return;
        }

        if (part === 'all' || part === '2') {
        // ==================================================================
        // Part C2: Prayer 99 First -> Ardy Knights (only if <99 Thieving or GP short)
        //          -> Camelot/Seers 1-inv Crafting Tail -> Catherby Cooking & Beach Top-up
        //          -> Monotonic Fletching Sweep (Trees -> Hickton -> Ranging Guild -> Gerrant -> 5/t Fletch)
        // ==================================================================
        const originBank = findNearestBank(q);
        await smartTravel(q, `to ${originBank.name} loop-c2`, { x: originBank.x, z: originBank.z, level: originBank.level ?? 0, tol: 2 });
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());
        await ensureTransportWarchest(q, {
            minCoins: 0,
            targetCoins: 0,
            minLaw: 10,
            targetLaw: 20,
            ensureStaves: true,
            reopenBank: true,
            craftJewellery: false,
        });
        if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());

        const TIP_TIERS: ReadonlyArray<{ id: number; xpPerArrow: number }> = [
            { id: ID.runeTips, xpPerArrow: 312.5 },
            { id: ID.adamantTips, xpPerArrow: 250 },
            { id: ID.mithrilTips, xpPerArrow: 187.5 },
            { id: ID.steelTips, xpPerArrow: 125 },
            { id: ID.ironTips, xpPerArrow: 62.5 },
            { id: ID.bronzeTips, xpPerArrow: 32.5 },
        ];
        const TIP_IDS = TIP_TIERS.map(t => t.id);

        // 1) Bury all banked Dragon bones right at the current bank when Thieving is already 99 (0 teleports!)
        const thievAlready99 = q.xp('Thieving') >= XP_99;
        if (thievAlready99 && q.xp('Prayer') < XP_99 && bankCount(q, ID.dragonBones) > 0) {
            const pStart = q.xp('Prayer');
            const pStartTick = q.T();
            let buriedNow = 0;
            while (q.xp('Prayer') < XP_99) {
                if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
                const availB = bankCount(q, ID.dragonBones);
                if (availB <= 0) {
                    await helpers.closeBankChecked(q);
                    break;
                }
                const takeB = Math.min(28, availB, Math.ceil((XP_99 - q.xp('Prayer')) / 1800));
                if (takeB <= 0) {
                    await helpers.closeBankChecked(q);
                    break;
                }
                await helpers.withdrawIds(q, [{ id: ID.dragonBones, amount: takeB }]);
                // runPrayer trick (bank-artisan/prayer.ts:254-275): a self-tile walk closes bank_main in the same
                // tick as the first bury; fall back to the blocking close when the client path is missing or the bury did not land.
                if (!(await walkCloseBankFast(q))) await helpers.closeBankChecked(q);
                while (q.cnt(ID.dragonBones) > 0 && q.xp('Prayer') < XP_99) {
                    const bone = q.inv().find((i: any) => i.id === ID.dragonBones);
                    if (!bone) break;
                    const px0 = q.xp('Prayer');
                    await q.s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK bury dragon bone' });
                    await q.waitUntil(() => q.xp('Prayer') > px0, 3);
                    if (q.xp('Prayer') === px0 && q.st()?.bank?.isOpen) {
                        await helpers.closeBankChecked(q);
                        continue;
                    }
                    if (q.xp('Prayer') > px0) buriedNow++;
                    await waitTicks(q.s, 1); // T / T+2 cadence matches bury_bone p_delay(0)
                }
            }
            console.log(`LOOP_C_PRAYER_BANK ${JSON.stringify({ buried: buriedNow, prayerEnd: q.xp('Prayer'), level: helpers.skillLvl(q, 'Prayer'), gain: q.xp('Prayer') - pStart, ticks: q.T() - pStartTick })}`);
        }

        if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());

        const readOwnedFletch = () => ({
            shafts: bankCount(q, ID.arrowShaft),
            headless: bankCount(q, ID.headlessArrow),
            feathers: bankCount(q, ID.feather),
            tips: Object.fromEntries(TIP_IDS.map(id => [id, bankCount(q, id)])),
        });
        const fletchCheck0 = q.xp('Fletching') < XP_99
            ? planFletchingArrowPurchases(Math.max(0, XP_99 - q.xp('Fletching')), bankCount(q, ID.coins), readOwnedFletch())
            : { hickton: [], rangingGuild: [], shaftsToCut: 0, feathersToBuy: 0, estimatedGp: 0, needThievingGp: 0, coveredXp: 0 };

        // 2) Only visit Ardougne Castle Knights if Thieving < 99 OR Fletching needs extra GP
        const thievStartTick = q.T();
        const thievStartXp = q.xp('Thieving');
        const prayStartXp = q.xp('Prayer');
        const fletchStartXp = q.xp('Fletching');
        let knightSuccesses = 0;
        let knightStuns = 0;
        let arrowCrafts = 0;
        const needKnightPass = q.xp('Thieving') < XP_99 || fletchCheck0.needThievingGp > 0;
        if (needKnightPass) {
            const bTakeK = (id: number, max: number) => Math.min(max, bankCount(q, id));
            await helpers.withdrawIds(q, [
                ...(bTakeK(ID.coins, 250_000) > 0 ? [{ id: ID.coins, amount: bTakeK(ID.coins, 250_000) }] : []),
                ...(bTakeK(ID.airRune, 20) > 0 ? [{ id: ID.airRune, amount: bTakeK(ID.airRune, 20) }] : []),
                ...(bTakeK(ID.waterRune, 10) > 0 ? [{ id: ID.waterRune, amount: bTakeK(ID.waterRune, 10) }] : []),
                ...(bTakeK(ID.lawRune, 10) > 0 ? [{ id: ID.lawRune, amount: bTakeK(ID.lawRune, 10) }] : []),
                ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
            ]);
            await helpers.closeBankChecked(q);
            if (q.cheb(ARDY_NORTH_BANK.x, ARDY_NORTH_BANK.z) > 80) {
                await safeTeleWithStaff(q, 'ardougne tele knight', 'magic:ardougne_teleport', 2661, 3301);
            }
            await walkTo(q, ARDY_NORTH_BANK.x, ARDY_NORTH_BANK.z, 2);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set([ID.headlessArrow, ...TIP_IDS]));
            const foodTakeId = [ID.karambwan, ID.shark, ID.swordfish, ID.lobster, ID.cake].find(id => bankCount(q, id) > 0);
            for (const tid of [ID.headlessArrow, ...TIP_IDS]) {
                const amt = Math.min(7000, bankCount(q, tid));
                if (amt > 0) await helpers.withdrawIds(q, [{ id: tid, amount: amt }]);
            }
            const foodTakeCount = foodTakeId ? bTakeK(foodTakeId, 6) : 0;
            let bankedBonesKnown = bankCount(q, ID.dragonBones);
            const boneTakeCount = computeLoopC2BoneWithdraw(q.inv().length, bankedBonesKnown, thievAlready99, foodTakeCount);
            bankedBonesKnown = Math.max(0, bankedBonesKnown - boneTakeCount);
            await helpers.withdrawIds(q, [
                ...(boneTakeCount > 0 ? [{ id: ID.dragonBones, amount: boneTakeCount }] : []),
                ...(foodTakeCount > 0 && foodTakeId ? [{ id: foodTakeId, amount: foodTakeCount }] : []),
            ]);
            await helpers.closeBankChecked(q);
            await walkTo(q, ARDY_CASTLE_KNIGHT.x, ARDY_CASTLE_KNIGHT.z, 2);

            const gpBeforeKnight = q.cnt(ID.coins);
            const targetKnightGp = gpBeforeKnight + fletchCheck0.needThievingGp;
            let stunnedUntil = -1;
            let lastBoneTick = -10;
            let bonesExhausted = false;
            let tipsExhausted = false;
            while (
                q.xp('Thieving') < XP_99 ||
                q.cnt(ID.coins) < targetKnightGp ||
                (q.xp('Prayer') < XP_99 && !bonesExhausted && bankedBonesKnown + q.cnt(ID.dragonBones) > 0)
            ) {
                await clearModals(q);
                if (q.xp('Prayer') < XP_99 && !bonesExhausted && q.cnt(ID.dragonBones) === 0) {
                    await walkTo(q, ARDY_NORTH_BANK.x, ARDY_NORTH_BANK.z, 2);
                    await helpers.openBankChecked(q);
                    const bankBone = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ID.dragonBones);
                    if (bankBone && bankBone.count > 0) {
                        const take = Math.min(q.xp('Thieving') >= XP_99 ? 28 - q.inv().length : 20, bankBone.count);
                        if (take > 0) {
                            await q.s.bot.withdrawItem(bankBone, take);
                            await q.waitUntil(() => q.cnt(ID.dragonBones) >= take, 10);
                            bankedBonesKnown = Math.max(0, bankBone.count - take);
                        } else {
                            bonesExhausted = true;
                        }
                    } else {
                        bankedBonesKnown = 0;
                        bonesExhausted = true;
                    }
                    await helpers.closeBankChecked(q);
                    await walkTo(q, ARDY_CASTLE_KNIGHT.x, ARDY_CASTLE_KNIGHT.z, 2);
                }
                if (q.xp('Fletching') < XP_99 && !tipsExhausted) {
                    const anyTips = TIP_IDS.some(id => q.cnt(id) > 0);
                    if (!anyTips || q.cnt(ID.headlessArrow) === 0) tipsExhausted = true;
                }
                const now = q.T();
                const isStunned = now < stunnedUntil;
                if (isStunned || (q.xp('Thieving') >= XP_99 && q.cnt(ID.coins) >= targetKnightGp)) {
                    const stillBurying = q.xp('Prayer') < XP_99 && !bonesExhausted && q.cnt(ID.dragonBones) > 0;
                    const boneReady = stillBurying && now - lastBoneTick >= 2;
                    if (stillBurying && !boneReady) {
                        await waitTicks(q.s, 1);
                        continue;
                    }
                    const arrowReady = q.xp('Fletching') < XP_99 && !tipsExhausted && q.cnt(ID.headlessArrow) > 0;
                    const bone = boneReady ? q.inv().find((i: any) => i.id === ID.dragonBones) : undefined;
                    const tipId = arrowReady ? TIP_IDS.find(id => q.cnt(id) > 0) : undefined;
                    const hl = arrowReady ? q.inv().find((i: any) => i.id === ID.headlessArrow) : undefined;
                    const tip = tipId ? q.inv().find((i: any) => i.id === tipId) : undefined;
                    if (bone || (hl && tip)) {
                        const fx0 = q.xp('Fletching');
                        const arrowCount = hl && tip ? (bone ? 4 : 5) : 0;
                        for (let a = 0; a < arrowCount; a++) {
                            void q.s.direct({ type: 'useItemOnItem', sourceSlot: tip!.slot, targetSlot: hl!.slot, reason: 'SDK' });
                        }
                        if (bone) {
                            void q.s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
                            lastBoneTick = now;
                        }
                        await waitTicks(q.s, 1);
                        if (q.xp('Fletching') > fx0) arrowCrafts++;
                        continue;
                    }
                    await waitTicks(q.s, 1);
                    continue;
                }
                const hasFood = q.inv().find((i: any) => i.id === ID.karambwan || i.id === ID.shark || i.id === ID.swordfish || i.id === ID.lobster || i.id === ID.cake || i.id === ID.cake23 || i.id === ID.cakeSlice);
                if (!hasFood && q.hp() <= 22) break;
                if (hasFood && (hasFood.id === ID.karambwan ? q.hp() < 35 : shouldEatWithoutStunExtend(q.hp(), 35, q.T(), stunnedUntil - 8, 18))) {
                    await q.s.direct({ type: 'useInventoryItem', slot: hasFood.slot, optionIndex: 1, reason: 'SDK' });
                    await waitTicks(q.s, 1);
                }
                const knight = (q.st()?.nearbyNpcs ?? [])
                    .filter((n: any) => /knight of ardougne/i.test(n.name) && n.optionsWithIndex?.some((o: any) => /pickpocket/i.test(o.text)))
                    .sort((a: any, b: any) => a.distance - b.distance)[0];
                if (!knight) {
                    await walkTo(q, ARDY_CASTLE_KNIGHT.x, ARDY_CASTLE_KNIGHT.z, 2);
                    await waitTicks(q.s, 1);
                    continue;
                }
                const pickOp = knight.optionsWithIndex.find((o: any) => /pickpocket/i.test(o.text)).opIndex;
                const tx0 = q.xp('Thieving');
                const hp0 = q.hp();
                await q.s.direct({ type: 'interactNpc', npcIndex: knight.index, optionIndex: pickOp, reason: 'SDK' });
                await waitTicks(q.s, 1);
                if (q.xp('Thieving') > tx0) {
                    knightSuccesses++;
                } else if (q.hp() < hp0 || (q.st()?.gameMessages ?? []).slice(-3).some((m: any) => /stunned|fail/i.test(m.text))) {
                    knightStuns++;
                    stunnedUntil = q.T() + 8;
                }
            }
            console.log(`LOOP_C_KNIGHT_WEAVE ${JSON.stringify({
                thievingEnd: q.xp('Thieving'),
                prayerEnd: q.xp('Prayer'),
                fletchingEnd: q.xp('Fletching'),
                knightSuccesses,
                knightStuns,
                arrowCrafts,
                gpGained: q.cnt(ID.coins) - gpBeforeKnight,
                ticks: q.T() - thievStartTick,
                prayGain: q.xp('Prayer') - prayStartXp,
                fletchGain: q.xp('Fletching') - fletchStartXp,
            })}`);
            await walkTo(q, ARDY_NORTH_BANK.x, ARDY_NORTH_BANK.z, 2);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
        }

        // 3) Travel ONCE to Camelot/Seers/Catherby hub when Crafting, Cooking, Fishing, or Fletching remain
        const RAW_FISH_TIERS: ReadonlyArray<{ id: number; xp: number }> = [
            { id: ID.rawShark, xp: 5250 },
            { id: ID.rawSwordfish, xp: 3500 },
            { id: ID.rawLobster, xp: 3000 },
            { id: ID.rawTuna, xp: 2500 },
            { id: ID.rawSalmon, xp: 2250 },
            { id: ID.rawTrout, xp: 1750 },
        ];
        const bankedCookXp = RAW_FISH_TIERS.reduce((sum, f) => sum + bankCount(q, f.id) * f.xp, 0);
        const cookRemRaw = Math.max(0, XP_99 - q.xp('Cooking'));
        const cookRemAfterBanked = Math.max(0, cookRemRaw - bankedCookXp * cookBurnFactor(helpers.skillLvl(q, 'Cooking')));
        const needShiloExpedition = q.xp('Fishing') < XP_99 || cookRemAfterBanked > 120_000;
        const needLocalHarpoonCook = q.xp('Fishing') >= XP_99 && cookRemAfterBanked > 0 && !needShiloExpedition;
        const needCamelotHub = q.xp('Crafting') < XP_99 || q.xp('Cooking') < XP_99 || q.xp('Fletching') < XP_99;

        if (needShiloExpedition) {
            const fishNeedForCook = Math.max(0, Math.ceil(cookRemAfterBanked / 1750));
            await helpers.withdrawIds(q, [
                ...(bankCount(q, ID.flyRod) > 0 ? [{ id: ID.flyRod, amount: 1 }] : []),
                ...(bankCount(q, ID.feather) > 0 ? [{ id: ID.feather, amount: Math.min(1000, bankCount(q, ID.feather)) }] : []),
                ...(bankCount(q, ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
                ...(bankCount(q, ID.logs) > 0 ? [{ id: ID.logs, amount: Math.min(5, bankCount(q, ID.logs)) }] : []),
                ...(bankCount(q, ID.coins) > 0 ? [{ id: ID.coins, amount: Math.min(2000, bankCount(q, ID.coins)) }] : []),
                ...(bankCount(q, ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(20, bankCount(q, ID.airRune)) }] : []),
                ...(bankCount(q, ID.waterRune) > 0 ? [{ id: ID.waterRune, amount: Math.min(10, bankCount(q, ID.waterRune)) }] : []),
                ...(bankCount(q, ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(5, bankCount(q, ID.lawRune)) }] : []),
                ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
            ]);
            await helpers.closeBankChecked(q);
            if (!q.has(ID.flyRod) || q.cnt(ID.feather) < 200) {
                await safeTeleWithStaff(q, 'lumby tele fish gear', 'magic:lumbridge_teleport', 3221, 3218);
                await walkTo(q, 3013, 3225, 3);
                if (!q.has(ID.flyRod)) await buyUpTo(q, /gerrant/i, ID.flyRod, 1);
                if (q.cnt(ID.feather) < 400) await buyUpTo(q, /gerrant/i, ID.feather, 500 - q.cnt(ID.feather));
                await safeTeleWithStaff(q, 'ardy tele shilo', 'magic:ardougne_teleport', 2661, 3301);
            }
            await walkTo(q, 2679, 3275, 2);
            await q.talk('captain barnaby', /^captain barnaby$/i, [/^yes please/i], () => (q.pos()?.worldX ?? 0) > 2750, { x: 2679, z: 3275 }, 30);
            if (q.lvl() === 1) {
                const plank = q.findLoc(l => /gangplank/i.test(l.name) && l.distance <= 8);
                if (plank) {
                    await q.opLoc(plank, 1);
                    await q.waitUntil(() => q.lvl() === 0, 12);
                }
            }
            await walkTo(q, 2779, 3213, 2);
            await q.talk('hajedy', /^hajedy$/i, [/yes please.*shilo/i], () => (q.pos()?.worldZ ?? 9999) < 3050, { x: 2779, z: 3213 }, 30);
            if (!q.has(ID.flyRod) || q.cnt(ID.feather) < 400) {
                await walkTo(q, 2870, 2972, 2);
                if (!q.has(ID.flyRod)) await buyUpTo(q, /^fernahei$/i, ID.flyRod, 1);
                if (q.cnt(ID.feather) < 400) await buyUpTo(q, /^fernahei$/i, ID.feather, 500 - q.cnt(ID.feather));
            }
            await walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2);
            await helpers.openBankChecked(q);
            const coinIt = q.inv().find((i: any) => i.id === ID.coins);
            if (coinIt) await q.s.bot.depositItem(coinIt, -1);
            await helpers.closeBankChecked(q);

            const fishStartTick = q.T();
            const fishStartXp = q.xp('Fishing');
            let troutCaught = 0;
            let salmonCaught = 0;
            let fishBanked = 0;
            const SHILO_ANCHORS = [
                { x: 2855, z: 2972 },
                { x: 2841, z: 2970 },
                { x: 2835, z: 2973 },
                { x: 2862, z: 2971 },
                { x: 2859, z: 2977 },
            ];
            let anchorIdx = 0;
            while (q.xp('Fishing') < XP_99 || fishBanked < fishNeedForCook) {
                await walkTo(q, SHILO_FISH.x, SHILO_FISH.z, 2);
                let stall = 0;
                while ((q.xp('Fishing') < XP_99 || (fishBanked + q.cnt(ID.rawTrout) + q.cnt(ID.rawSalmon)) < fishNeedForCook) && q.inv().length < 28 && stall < 250) {
                    await clearModals(q);
                    const spot = findSouthBankShiloLureSpot(q.st()?.nearbyNpcs ?? []);
                    const lureOpt = spot?.optionsWithIndex?.find((o: any) => /^lure$/i.test(o.text));
                    if (!spot || spot.x === undefined || spot.z === undefined || spot.index === undefined || !lureOpt) {
                        const a = SHILO_ANCHORS[anchorIdx % SHILO_ANCHORS.length]!;
                        anchorIdx++;
                        await walkTo(q, a.x, a.z, 2);
                        await waitTicks(q.s, 2);
                        stall++;
                        continue;
                    }
                    const spotX = spot.x;
                    const spotZ = spot.z;
                    const spotIndex = spot.index;
                    const preCheb = Math.max(Math.abs((q.pos()?.worldX ?? 0) - spotX), Math.abs((q.pos()?.worldZ ?? 0) - spotZ));
                    if (preCheb > 1) await walkTo(q, spotX, spotZ, 1).catch(() => {});
                    const lureOp = lureOpt.opIndex;
                    const tBefore = q.cnt(ID.rawTrout);
                    const sBefore = q.cnt(ID.rawSalmon);
                    const knife = q.inv().find((i: any) => i.id === ID.knife);
                    const log = q.inv().find((i: any) => i.id === ID.logs);
                    const px = q.pos()?.worldX ?? 0;
                    const pz = q.pos()?.worldZ ?? 0;
                    const spotCheb = Math.max(Math.abs(px - spotX), Math.abs(pz - spotZ));
                    if (spotCheb <= 1 && knife && log) {
                        await threeTickCutCycle(q, {
                            family: 'same',
                            knifeId: ID.knife,
                            logId: ID.logs,
                            dropId: fishBanked >= fishNeedForCook ? (q.has(ID.rawTrout) ? ID.rawTrout : ID.rawSalmon) : undefined,
                            interact: () => q.s.direct({ type: 'interactNpc', npcIndex: spotIndex, optionIndex: lureOp, reason: 'SDK' }),
                        });
                    } else {
                        await q.s.direct({ type: 'interactNpc', npcIndex: spotIndex, optionIndex: lureOp, reason: 'SDK' });
                        await q.waitUntil(() => q.cnt(ID.rawTrout) > tBefore || q.cnt(ID.rawSalmon) > sBefore, 10);
                    }
                    const dt = q.cnt(ID.rawTrout) - tBefore;
                    const ds = q.cnt(ID.rawSalmon) - sBefore;
                    if (dt + ds > 0) {
                        troutCaught += dt;
                        salmonCaught += ds;
                        stall = 0;
                    } else {
                        stall++;
                    }
                }
                const rawNow = q.cnt(ID.rawTrout) + q.cnt(ID.rawSalmon);
                if (rawNow > 0) {
                    await walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2);
                    await helpers.openBankChecked(q);
                    for (const id of [ID.rawTrout, ID.rawSalmon]) {
                        const it = q.inv().find((i: any) => i.id === id);
                        if (it) await q.s.bot.depositItem(it, -1);
                        await waitTicks(q.s, 1);
                    }
                    fishBanked += rawNow;
                    await helpers.closeBankChecked(q);
                }
                if (stall >= 250) throw new Error(`Shilo fishing stalled (caught=${troutCaught + salmonCaught})`);
            }
            console.log(`LOOP_C_FISHING ${JSON.stringify({ startXp: fishStartXp, endXp: q.xp('Fishing'), troutCaught, salmonCaught, fishBanked, ticks: q.T() - fishStartTick })}`);
            await walkTo(q, SHILO_BANK.x, SHILO_BANK.z, 2);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
        }

        if (needCamelotHub) {
            if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            await helpers.withdrawIds(q, [
                ...(bankCount(q, ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(20, bankCount(q, ID.airRune)) }] : []),
                ...(bankCount(q, ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(6, bankCount(q, ID.lawRune)) }] : []),
                ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
            ]);
            await helpers.closeBankChecked(q);
            if (q.cheb(CATHERBY_BANK.x, CATHERBY_BANK.z) > 100) {
                await safeTeleWithStaff(q, 'camelot tele c2 hub', 'magic:camelot_teleport', 2757, 3478, {
                    ...(q.cheb(SHILO_BANK.x, SHILO_BANK.z) <= 120 ? { walkFallback: false } : {}),
                });
            }

            // 3a) Zero-wait Crafting 99 Tail at Seers Flax -> Spinning Wheel (0 extra teleports!)
            // Loops pick -> spin -> bank until 99: one inventory (<= 27 flax) gives ~10k XP, and 98 -> 99 needs ~168 bowstrings.
            if (q.xp('Crafting') < XP_99) {
                const craftStartXp = q.xp('Crafting');
                const craftStartTick = q.T();
                let craftTrips = 0;
                let spunTotal = 0;
                let makeXSpins = 0;
                const climb = async (up: boolean) => {
                    const re = up ? /climb-up/i : /climb-down/i;
                    const lad = q.findLoc((l: any) => l.id === (up ? 1747 : 1746) || (/ladder/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text ?? ''))));
                    if (!lad) return;
                    const op = lad.optionsWithIndex?.find((o: any) => re.test(o.text ?? ''))?.opIndex ?? 1;
                    await q.opLoc(lad, op);
                    await q.waitUntil(() => q.lvl() === (up ? 1 : 0), 10);
                };
                // runSpinBowstrings MakeX port (bank-artisan/crafting.ts:457-490): oploc2 Spin, MakeX (component 8875),
                // count = held flax; spinning.rs2 weakqueues one bowstring per 2 ticks after the first 3.
                const spinMakeX = async (wheel: any): Promise<boolean> => {
                    const spinOp = wheel.optionsWithIndex?.find((o: any) => /^spin$/i.test(o.text ?? ''))?.opIndex;
                    if (spinOp === undefined || typeof q.s.sdk?.getDialog !== 'function' || typeof q.s.sdk?.sendCountDialog !== 'function') return false;
                    await q.opLoc(wheel, spinOp);
                    const menu = await q.waitUntil(() => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => o.componentId === 8875), 8);
                    const makeX = (q.s.sdk.getDialog()?.options ?? []).find((o: any) => o.componentId === 8875);
                    if (!menu || !makeX) {
                        await clearModals(q);
                        return false;
                    }
                    const amount = q.cnt(ID.flax);
                    const flax0 = amount;
                    await q.s.sdk.sendClickDialog(makeX.index);
                    await q.s.sdk.sendCountDialog(amount);
                    let lastFlax = flax0;
                    let lastProgress = q.T();
                    while (q.cnt(ID.flax) > 0 && q.xp('Crafting') < XP_99) {
                        const d = q.s.sdk.getDialog();
                        if (d?.isOpen && (d.options ?? []).length === 1 && /continue/i.test(d.options[0]?.text ?? '')) break; // level-up page stops the queue
                        if (q.cnt(ID.flax) < lastFlax) {
                            lastFlax = q.cnt(ID.flax);
                            lastProgress = q.T();
                        }
                        if (q.T() - lastProgress >= 8) break;
                        await waitTicks(q.s, 1);
                    }
                    makeXSpins++;
                    return q.cnt(ID.flax) < flax0;
                };
                while (q.xp('Crafting') < XP_99 && craftTrips < 12) {
                    craftTrips++;
                    const craftRemNow = XP_99 - q.xp('Crafting');
                    const flaxPickWant = Math.min(q.cnt(ID.flax) + 28 - q.inv().length, Math.max(1, Math.ceil(craftRemNow / 375) + 1));
                    if (q.cnt(ID.flax) < flaxPickWant) {
                        await walkTo(q, 2744, 3444, 3);
                        let pickStall = 0;
                        while (q.cnt(ID.flax) < flaxPickWant && q.inv().length < 28 && pickStall < 40) {
                            // Live: opLoc(fl, 1) on the nearest flax gave no flax for 25 clicks. Use the
                            // loc's own "Pick" option index and only reachable flax.
                            const fl = q.findLoc((l: any) => /^flax$/i.test(l.name ?? '') && l.distance <= 10 && l.reachable !== false
                                && (l.optionsWithIndex ?? []).some((o: any) => /^pick/i.test(o.text ?? '')));
                            if (fl) {
                                const beforeFl = q.cnt(ID.flax);
                                const pickOp = (fl.optionsWithIndex ?? []).find((o: any) => /^pick/i.test(o.text ?? ''))?.opIndex ?? 1;
                                await q.opLoc(fl, pickOp);
                                if (await q.waitUntil(() => q.cnt(ID.flax) > beforeFl, 6)) pickStall = 0;
                                else pickStall++;
                            } else {
                                pickStall++;
                                await waitTicks(q.s, 1);
                            }
                        }
                    }
                    if (q.cnt(ID.flax) === 0) break;
                    await walkTo(q, 2715, 3470, 2);
                    await climb(true);
                    await walkTo(q, 2712, 3471, 2);
                    const bs0 = q.cnt(ID.bowString);
                    let spinStall = 0;
                    while (q.xp('Crafting') < XP_99 && q.cnt(ID.flax) > 0 && spinStall < 6) {
                        await clearModals(q);
                        const wheel = q.findLoc((l: any) => l.id === 2644 || /spinning/i.test(l.name ?? ''));
                        if (!wheel) break;
                        if (await spinMakeX(wheel)) {
                            spinStall = 0;
                            continue;
                        }
                        // Fallback: oplocu flax -> craft_spinning, one bowstring and p_delay(2) per use (spinning.rs2).
                        const beforeBs = q.cnt(ID.bowString);
                        await q.useOnLoc(ID.flax, wheel);
                        if (await q.waitUntil(() => q.cnt(ID.bowString) > beforeBs || q.xp('Crafting') >= XP_99, 5)) spinStall = 0;
                        else spinStall++;
                    }
                    spunTotal += Math.max(0, q.cnt(ID.bowString) - bs0);
                    await walkTo(q, 2715, 3470, 2);
                    await climb(false);
                    await walkTo(q, 2725, 3493, 2);
                    await helpers.openBankChecked(q);
                    const bsIt = q.inv().find((i: any) => i.id === ID.bowString);
                    if (bsIt) await q.s.bot.depositItem(bsIt, -1);
                    await q.waitUntil(() => q.cnt(ID.bowString) === 0, 4);
                    if (spinStall >= 6) break;
                }
                if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
                await helpers.closeBankChecked(q);
                console.log(`LOOP_C_CRAFTING_TAIL ${JSON.stringify({ craftingEnd: q.xp('Crafting'), level: helpers.skillLvl(q, 'Crafting'), gain: q.xp('Crafting') - craftStartXp, trips: craftTrips, spun: spunTotal, makeXSpins, ticks: q.T() - craftStartTick })}`);
            }

            // 3b) Catherby Range Cooking -> 99 (+ local Catherby Beach Harpoon top-up when Fishing >= 99!)
            if (q.xp('Cooking') < XP_99) {
                const cookStartTick = q.T();
                const cookStartXp = q.xp('Cooking');
                let cookedCount = 0;
                let burntCount = 0;

                await walkTo(q, CATHERBY_BANK.x, CATHERBY_BANK.z, 2);
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
                if (bankCount(q, ID.cookingGauntlets) > 0) {
                    await helpers.withdrawIds(q, [{ id: ID.cookingGauntlets, amount: 1 }]);
                    await helpers.closeBankChecked(q);
                    await helpers.equipById(q, ID.cookingGauntlets).catch(() => {});
                    await helpers.openBankChecked(q);
                }
                await helpers.closeBankChecked(q);

                while (q.xp('Cooking') < XP_99) {
                    // Booth opened straight from the range tile (runCookFood openBankFast), no walk-then-open.
                    await openCatherbyBankFast(q, helpers);
                    if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
                    await helpers.depositAllExceptIds(q, new Set());
                    const bankItems: any[] = q.st()?.bank?.items ?? [];
                    const targetTier = RAW_FISH_TIERS.find(t => (bankItems.find((i: any) => i.id === t.id)?.count ?? 0) > 0);
                    const targetFish = targetTier ? bankItems.find((i: any) => i.id === targetTier.id) : undefined;
                    if (!targetFish || targetFish.count === 0) {
                        if (!needLocalHarpoonCook) {
                            await helpers.closeBankChecked(q);
                            break;
                        }
                        // Local Catherby Beach Harpoon catch (30 tiles from Bank & Range, 0 boats/carts/teleports!)
                        const fishNeededLocal = Math.min(27, Math.max(2, Math.ceil((XP_99 - q.xp('Cooking')) / 2500) + 4));
                        const hasHarpoon = bankCount(q, ID.harpoon) > 0;
                        await helpers.withdrawIds(q, [
                            ...(hasHarpoon ? [{ id: ID.harpoon, amount: 1 }] : [{ id: ID.coins, amount: Math.min(200, bankCount(q, ID.coins)) }]),
                        ]);
                        await helpers.closeBankChecked(q);
                        if (!q.has(ID.harpoon)) {
                            await walkTo(q, 2834, 3445, 2);
                            await buyUpTo(q, /^harry$/i, ID.harpoon, 1, 0);
                        }
                        if (!q.has(ID.harpoon)) break;
                        const C_SPOTS = [{ x: 2837, z: 3431 }, { x: 2845, z: 3429 }, { x: 2853, z: 3427 }, { x: 2860, z: 3426 }];
                        let cSpotIdx = 0;
                        let hStall = 0;
                        while ((q.cnt(ID.rawTuna) + q.cnt(ID.rawSwordfish) + q.cnt(ID.rawShark)) < fishNeededLocal && q.inv().length < 28 && hStall < 180) {
                            await clearModals(q);
                            const spot = (q.st()?.nearbyNpcs ?? [])
                                .filter((n: any) => /^fishing spot$/i.test(n.name ?? '') && (n.optionsWithIndex ?? []).some((o: any) => /^harpoon$/i.test(o.text ?? '')))
                                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                            if (!spot) {
                                const pt = C_SPOTS[cSpotIdx % C_SPOTS.length]!;
                                cSpotIdx++;
                                await walkTo(q, pt.x, pt.z, 2);
                                await waitTicks(q.s, 2);
                                hStall++;
                                continue;
                            }
                            const harpoonOp = spot.optionsWithIndex.find((o: any) => /^harpoon$/i.test(o.text ?? '')).opIndex;
                            const beforeRaw = q.cnt(ID.rawTuna) + q.cnt(ID.rawSwordfish) + q.cnt(ID.rawShark);
                            await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: harpoonOp, reason: 'SDK catherby harpoon' });
                            await q.waitUntil(() => (q.cnt(ID.rawTuna) + q.cnt(ID.rawSwordfish) + q.cnt(ID.rawShark)) > beforeRaw, 12);
                            if ((q.cnt(ID.rawTuna) + q.cnt(ID.rawSwordfish) + q.cnt(ID.rawShark)) > beforeRaw) hStall = 0;
                            else hStall++;
                        }
                        for (const rawId of [ID.rawSwordfish, ID.rawTuna, ID.rawShark]) {
                            if (q.cnt(rawId) > 0 && q.xp('Cooking') < XP_99) {
                                const rb = q.cnt(rawId);
                                const cb = q.xp('Cooking');
                                await walkTo(q, CATHERBY_RANGE.x, CATHERBY_RANGE.z - 1, 1);
                                await fastCookRange(q, rawId, CATHERBY_RANGE, { label: 'cook catherby local', stop: () => q.xp('Cooking') >= XP_99 });
                                const usedL = Math.max(0, rb - q.cnt(rawId));
                                const xpFish = rawId === ID.rawShark ? 5250 : rawId === ID.rawSwordfish ? 3500 : 2500;
                                const ckL = Math.min(usedL, Math.round((q.xp('Cooking') - cb) / xpFish));
                                cookedCount += ckL;
                                burntCount += Math.max(0, usedL - ckL);
                            }
                        }
                        continue;
                    }
                    const take = Math.min(Math.max(1, 28 - q.inv().length), targetFish.count);
                    await q.s.bot.withdrawItem(targetFish, take);
                    await q.waitUntil(() => q.cnt(targetFish.id) >= take, 10);

                    const rawBeforeCook = q.cnt(targetFish.id);
                    const cookXpBefore = q.xp('Cooking');
                    // No blocking bank close: the first use-on-range closes the bank and paths there (runCookFood bank()).
                    await cookFirstFromBank(q, helpers, targetFish.id);
                    if (q.st()?.bank?.isOpen) await helpers.closeBankChecked(q);
                    await fastCookRange(q, targetFish.id, CATHERBY_RANGE, {
                        label: 'cook catherby loop-c',
                        stop: () => q.xp('Cooking') >= XP_99,
                    });
                    const usedFish = Math.max(0, rawBeforeCook - q.cnt(targetFish.id));
                    const xpPerFish = targetTier?.xp ?? 1750;
                    const cookedTrip = Math.min(usedFish, Math.round((q.xp('Cooking') - cookXpBefore) / xpPerFish));
                    cookedCount += cookedTrip;
                    burntCount += Math.max(0, usedFish - cookedTrip);
                }
                const cookTicks = q.T() - cookStartTick;
                console.log(`LOOP_C_COOKING ${JSON.stringify({ startXp: cookStartXp, endXp: q.xp('Cooking'), level: helpers.skillLvl(q, 'Cooking'), cookedCount, burntCount, ticks: cookTicks })}`);
                if (q.xp('Cooking') < XP_99) {
                    helpers.recordDiscrepancy(16, 'Loop C Cooking 99', '>= 998,458 XP', `${q.xp('Cooking')} XP after ${cookedCount} fish`, 'bug', q.T());
                }
            }

            // 3c) Fletching 99: Seers yew longbows (chop -> knife MakeX -> string with banked bowstrings).
            //     Fallback only when no yew is reachable (or Fletching < 70 / no knife): the arrow sweep
            //     (Normal Trees -> Hickton -> Ranging Guild -> Fishing Guild / Gerrant -> 5/t Fletch).
            if (q.xp('Fletching') < XP_99) {
                const flStartTick = q.T();
                const flStartXp = q.xp('Fletching');
                const yewRes = await fletchYewLongbows(q, helpers);
                const flMethod = yewRes.fallback ? (yewRes.logsChopped > 0 ? 'yew-longbow+arrows' : 'arrows') : 'yew-longbow';
                let featherNeed0 = 0;
                let featherGuild = 0;
                let featherGerrant = 0;
                let featherShort = 0;
                if (q.xp('Fletching') < XP_99 && yewRes.fallback) {
                await walkTo(q, CATHERBY_BANK.x, CATHERBY_BANK.z, 2);
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
                const flPlan = planFletchingArrowPurchases(Math.max(0, XP_99 - q.xp('Fletching')), bankCount(q, ID.coins), {
                    shafts: bankCount(q, ID.arrowShaft),
                    headless: bankCount(q, ID.headlessArrow),
                    feathers: bankCount(q, ID.feather),
                    tips: Object.fromEntries(TIP_IDS.map(id => [id, bankCount(q, id)])),
                });
                const needKnifeChop = flPlan.shaftsToCut > 0;
                const bTakeF = (id: number, max: number) => Math.min(max, bankCount(q, id));
                await helpers.withdrawIds(q, [
                    ...(bankCount(q, ID.coins) > 0 ? [{ id: ID.coins, amount: bankCount(q, ID.coins) }] : []),
                    ...(needKnifeChop && bankCount(q, ID.runeAxe) > 0 ? [{ id: ID.runeAxe, amount: 1 }] : []),
                    ...(needKnifeChop && bankCount(q, ID.knife) > 0 ? [{ id: ID.knife, amount: 1 }] : []),
                    ...(bTakeF(ID.arrowShaft, 20000) > 0 ? [{ id: ID.arrowShaft, amount: bTakeF(ID.arrowShaft, 20000) }] : []),
                    ...(bTakeF(ID.headlessArrow, 20000) > 0 ? [{ id: ID.headlessArrow, amount: bTakeF(ID.headlessArrow, 20000) }] : []),
                    ...(bTakeF(ID.feather, 20000) > 0 ? [{ id: ID.feather, amount: bTakeF(ID.feather, 20000) }] : []),
                    ...TIP_IDS.filter(id => bankCount(q, id) > 0).map(id => ({ id, amount: bankCount(q, id) })),
                    ...(bTakeF(ID.airRune, 25) > 0 ? [{ id: ID.airRune, amount: bTakeF(ID.airRune, 25) }] : []),
                    ...(bTakeF(ID.waterRune, 10) > 0 ? [{ id: ID.waterRune, amount: bTakeF(ID.waterRune, 10) }] : []),
                    ...(bTakeF(ID.lawRune, 10) > 0 ? [{ id: ID.lawRune, amount: bTakeF(ID.lawRune, 10) }] : []),
                    ...(bankCount(q, ID.staffAir) > 0 ? [{ id: ID.staffAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffWater) > 0 ? [{ id: ID.staffWater, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);

                // Chop normal trees outside Catherby (2795, 3450) & cut into stackable Arrow shafts on the spot (0 bank trips)
                if (flPlan.shaftsToCut > 0) {
                    const targetShaftsTotal = q.cnt(ID.arrowShaft) + flPlan.shaftsToCut;
                    if (!q.has(ID.knife)) {
                        await safeTeleWithStaff(q, 'lumby tele shantay knife', 'magic:lumbridge_teleport', 3221, 3218);
                        await walkTo(q, 3304, 3123, 2);
                        await buyShopResilient(q, /^shantay$/i, [{ id: ID.knife, wantTotal: 1, stackable: false }]).catch(() => {});
                        await safeTeleWithStaff(q, 'camelot tele post knife', 'magic:camelot_teleport', 2757, 3478);
                    }
                    const MAKE10_SHAFTS = componentId('skill_multi3:make10_a');
                    const MAKE5_SHAFTS = componentId('skill_multi3:make5_a');
                    const TREE_ANCHORS = [{ x: 2795, z: 3450 }, { x: 2786, z: 3456 }, { x: 2736, z: 3454 }];
                    let tAncIdx = 0;
                    await walkTo(q, TREE_ANCHORS[0]!.x, TREE_ANCHORS[0]!.z, 3);
                    while (q.cnt(ID.arrowShaft) < targetShaftsTotal && q.xp('Fletching') < XP_99) {
                        await clearModals(q);
                        const remShaftLogs = Math.max(1, Math.ceil((targetShaftsTotal - q.cnt(ID.arrowShaft)) / 15));
                        const chopTarget = Math.min(remShaftLogs, 28 - q.inv().length);
                        if (q.cnt(ID.logs) < chopTarget && q.inv().length < 28) {
                            const tree = (q.st()?.nearbyLocs ?? [])
                                .filter((l: any) => /^tree$/i.test(l.name ?? '') && l.reachable !== false && (l.optionsWithIndex ?? []).some((o: any) => /^chop/i.test(o.text ?? '')))
                                .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
                            if (!tree) {
                                tAncIdx++;
                                const pt = TREE_ANCHORS[tAncIdx % TREE_ANCHORS.length]!;
                                await walkTo(q, pt.x, pt.z, 3);
                                await waitTicks(q.s, 1);
                                continue;
                            }
                            const op = tree.optionsWithIndex.find((o: any) => /^chop/i.test(o.text ?? '')).opIndex;
                            const beforeL = q.cnt(ID.logs);
                            await q.opLoc(tree, op);
                            await q.waitUntil(() => q.cnt(ID.logs) > beforeL, 10);
                            continue;
                        }
                        const knife = q.inv().find((i: any) => i.id === ID.knife);
                        const logIt = q.inv().find((i: any) => i.id === ID.logs);
                        if (!knife || !logIt) break;
                        const beforeSh = q.cnt(ID.arrowShaft);
                        await q.s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: logIt.slot, reason: 'SDK' });
                        await q.waitUntil(() => !!q.st()?.interface?.isOpen, 6);
                        const btn = q.cnt(ID.logs) > 5 ? MAKE10_SHAFTS : q.cnt(ID.logs) > 1 ? MAKE5_SHAFTS : MAKE1_COMP;
                        await q.s.direct({ type: 'clickComponent', componentId: btn, reason: 'SDK cut shafts' });
                        await q.waitUntil(() => q.cnt(ID.arrowShaft) > beforeSh || q.cnt(ID.logs) === 0, 25);
                        await clearModals(q);
                    }
                }

                // Hickton (2822, 3442)
                if (flPlan.hickton.length > 0) {
                    await walkTo(q, HICKTON_POS.x, HICKTON_POS.z, 3);
                    await buyBatchWithReserve(
                        q,
                        /hickton/i,
                        flPlan.hickton.map(h => ({ id: h.id, maxBuy: h.amount, fallbackUnitPrice: h.estUnitGp })),
                        Math.max(1000, flPlan.feathersToBuy * 3),
                    );
                }

                // Ranging Guild (2673, 3434) — only visit if plan allocates Ranging Guild stock
                if (flPlan.rangingGuild.length > 0) {
                    await walkTo(q, 2656, 3439, 2);
                    const rgDoor = q.findLoc(l => /guild door|door/i.test(l.name) && l.distance <= 6);
                    if (rgDoor) {
                        await q.opLoc(rgDoor, 1);
                        await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2658 && (q.pos()?.worldZ ?? 9999) <= 3438, 12);
                    }
                    await walkTo(q, RANGING_GUILD_SHOP.x, RANGING_GUILD_SHOP.z, 3);
                    await buyBatchWithReserve(
                        q,
                        /^bow and arrow salesman$/i,
                        flPlan.rangingGuild.map(r => ({ id: r.id, maxBuy: r.amount, fallbackUnitPrice: r.estUnitGp })),
                        Math.max(500, flPlan.feathersToBuy * 3),
                    );
                    await walkTo(q, 2659, 3437, 1);
                    const rgDoorOut = q.findLoc(l => /guild door|door/i.test(l.name) && l.distance <= 6);
                    if (rgDoorOut) {
                        await q.opLoc(rgDoorOut, 1);
                        await q.waitUntil(() => (q.pos()?.worldX ?? 9999) <= 2657, 12);
                    }
                }

                // Feathers: the plan can need more than one shop holds (Gerrant 1000). Attaching keeps this need fixed
                // (feather+shaft -> headless, tip+headless -> arrow), so it is safe to attach while a shop restocks.
                const feathersNeed = () => {
                    const totalTipsHeld = TIP_IDS.reduce((s, id) => s + q.cnt(id), 0);
                    const headlessMissing = Math.max(0, totalTipsHeld - q.cnt(ID.headlessArrow));
                    return Math.max(0, Math.min(headlessMissing, q.cnt(ID.arrowShaft)) - q.cnt(ID.feather));
                };
                const attachAll = async () => {
                    await attachArrowBatches(q, ID.feather, ID.arrowShaft);
                    for (const tipId of [...TIP_IDS]) {
                        if (q.xp('Fletching') >= XP_99) break;
                        await attachArrowBatches(q, tipId, ID.headlessArrow);
                    }
                };
                featherNeed0 = feathersNeed();
                if (featherNeed0 > 0) {
                    // Roachey (1500) stands ~65 tiles from the Ranging Guild door; Gerrant needs a Falador teleport.
                    const guildDist = q.cheb(FISHING_GUILD_DOOR.x, FISHING_GUILD_DOOR.z);
                    if (guildDist <= 120 || (featherNeed0 > 1000 && guildDist <= 260)) {
                        featherGuild = await buyFeathersFishingGuild(q, featherNeed0, 200);
                    }
                }
                if (feathersNeed() > 0) {
                    await attachAll();
                    if (q.cheb(GERRANT_POS.x, GERRANT_POS.z) > 90) {
                        await safeTeleWithStaff(q, 'fally tele gerrant feathers', 'magic:falador_teleport', 2965, 3378, { required: false });
                    }
                    await walkTo(q, GERRANT_POS.x, GERRANT_POS.z, 3);
                    featherGerrant = await buyFeathersGerrantRestock(q, feathersNeed, 200, 1500, attachAll);
                }

                await attachAll();
                featherShort = feathersNeed();
                } // end arrow fallback
                console.log(`LOOP_C_FLETCHING ${JSON.stringify({
                    startXp: flStartXp,
                    endXp: q.xp('Fletching'),
                    level: helpers.skillLvl(q, 'Fletching'),
                    ticks: q.T() - flStartTick,
                    method: flMethod,
                    logs: yewRes.logsChopped,
                    bows: yewRes.bowsCut,
                    strung: yewRes.bowsStrung,
                    dropped: yewRes.bowsDropped,
                    yewTrips: yewRes.trips,
                    yewStop: yewRes.stop,
                    knifeCycles: yewRes.knifeCycles ?? 0,
                    featherNeed0,
                    featherGuild,
                    featherGerrant,
                    featherShort,
                })}`);
            }
        }
        } // end part 2

        await q.end(true, `Loop C complete: WC=${q.xp('Woodcutting')} FM=${q.xp('Firemaking')} Thiev=${q.xp('Thieving')} Pray=${q.xp('Prayer')} Fletch=${q.xp('Fletching')} Fish=${q.xp('Fishing')} Cook=${q.xp('Cooking')}`);
    } catch (err) {
        await safeEscapeCombat(q.s).catch(() => {});
        await safeFailQuest(q, String(err));
    }
}
