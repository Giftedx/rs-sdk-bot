// Strict self-mined Fire Altar Runecraft loop: Distentor (Magic 66+) or Aubury essence -> Air (1..14) -> Fire (14..target).
import { depositBatchFast, hasFastBankDirect, withdrawBatchFast } from '../../../core/src/bank-trip';
import { accountOf as defaultAccountOf, getWorld as defaultGetWorld, sessionDied } from '../../../core/src/bot';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { questFlags } from '../../../core/src/quest-status';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { knownBanks } from '../../../core/src/trip';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { hasIronmanLossGate } from '../../../core/src/ironman-loss-gate';
import { attachIronmanShopGuard } from '../market/ironman-shop-guard';
import { canUseFastUnequipDirect, depositRunePack, openObservedRuneBank, unequipBatchFastOrBot } from '../combat/tick-combat';
import { ESSENCE_SITES, type EssenceSite, parseEssenceSite, runEssenceGatherer } from '../gather/mining';
import { MINING_PICKAXES_DESC } from '../gather/tools';
import { isStopFilePresent } from '../stop';
import { AIR, ALL_ALTARS_BY_NAME, ESSENCE, RING_OF_DUELING_IDS, insideRuneAltar, nearestBankForAltar, runeAltarStaging } from './altars';
import { craftAirRunes, enterAirAltar, RUNECRAFT_CRAFT_DELAY_TICKS } from './air';
import { RUNE_BANK_XP_RATE, runeBankTarget, runRuneBankCraft } from './bank-craft';
import { type RunecraftExternalDeps, xpForLevel } from './types';
import { countById } from '../../../core/src/inventory-count';

export const FIRE_TALISMAN_ID = 1442;
export const AIR_TALISMAN_ID = 1438;
export const FIRE_RUNE_ID = 554;

export interface StrictFirePlan {
    airEssence: number;
    fireEssence: number;
    totalEssenceNeeded: number;
    mineNeeded: number;
    site: EssenceSite;
}

/** Air trains to Fire's Runecraft 14 unlock, or only to the target when the target is lower. */
function strictFireAirLevel(targetLevel: number): number {
    return Math.min(targetLevel, 14);
}

export function planStrictFireEssence(opts: {
    rcXp: number;
    targetLevel: number;
    ownedEssence: number;
    magicLevel: number;
    xpRate?: number;
    siteOverride?: EssenceSite;
}): StrictFirePlan {
    const rate = opts.xpRate ?? RUNE_BANK_XP_RATE;
    const targetLevel = runeBankTarget(opts.targetLevel);
    const airXp = xpForLevel(strictFireAirLevel(targetLevel));
    const targetXp = xpForLevel(targetLevel);
    const airEssence = opts.rcXp < airXp ? Math.ceil((airXp - opts.rcXp) / (5 * rate)) : 0;
    const xpAfterAir = opts.rcXp + airEssence * 5 * rate;
    const fireEssence = xpAfterAir < targetXp ? Math.ceil((targetXp - xpAfterAir) / (7 * rate)) : 0;
    const totalEssenceNeeded = airEssence + fireEssence;
    const mineNeeded = Math.max(0, totalEssenceNeeded - Math.max(0, opts.ownedEssence));
    const site: EssenceSite = opts.siteOverride ?? (opts.magicLevel >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury');
    return { airEssence, fireEssence, totalEssenceNeeded, mineNeeded, site };
}

export interface StrictFireDeps {
    gatherEssence?: typeof runEssenceGatherer;
    craftBank?: (
        s: Session,
        target?: number,
        options?: Parameters<typeof runRuneBankCraft>[2],
    ) => Promise<{ ok: boolean; level: number; consumed: number; crafted: number; trips: number; xp?: number | null; failure?: string; pausedForRestock?: boolean }>;
    travel?: (s: Session, to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    getWorld?: typeof defaultGetWorld;
    accountOf?: typeof defaultAccountOf;
    runecraftDeps?: Pick<RunecraftExternalDeps, 'getWorld' | 'accountOf'>;
}

export interface StrictFireOptions {
    finishAtAltar?: boolean;
    cap?: number;
    site?: EssenceSite;
    xpRate?: number;
    stop?: () => boolean;
    deps?: StrictFireDeps;
}

function cheb(a: { worldX: number; worldZ: number; level: number }, b: { x: number; z: number; level?: number }): number {
    if (a.level !== (b.level ?? 0)) return Infinity;
    return Math.max(Math.abs(a.worldX - b.x), Math.abs(a.worldZ - b.z));
}

function nearestKnownBank(p: { worldX: number; worldZ: number; level: number } | null | undefined): Tile | undefined {
    if (!p || p.level !== 0) return undefined;
    let best: Tile | undefined;
    let bestDist = Infinity;
    for (const b of knownBanks()) {
        if (b.level !== 0) continue;
        const d = Math.max(Math.abs(p.worldX - b.x), Math.abs(p.worldZ - b.z));
        if (d < bestDist) {
            bestDist = d;
            best = { x: b.x, z: b.z, level: 0 };
        }
    }
    return best;
}

export const AL_KHARID_BANK_TILE: Tile = { x: 3269, z: 3167, level: 0 };

const AIR_RUNE = 556;
const WATER_RUNE = 555;
const EARTH_RUNE = 557;
const COSMIC_RUNE = 564;
const LAW_RUNE = 563;
const CHISEL_ID = 1755;
const COINS_ID = 995;
const DIAMOND_ID = 1601;
const UNCUT_DIAMOND_ID = 1617;
const RING_MOULD_ID = 1592;
const UNCUT_EMERALD_ID = 1621;
const CUT_EMERALD_ID = 1605;
const GOLD_ORE_ID = 444;
const GOLD_BAR_ID = 2357;
const EMERALD_RING_ID = 1639;
const RING_OF_DUELING_8_ID = 2552;
const AL_KHARID_GOLD_MINE: Tile = { x: 3294, z: 3286, level: 0 };
const RIMMINGTON_GOLD_MINE: Tile = { x: 2976, z: 3234, level: 0 };
const BRIMHAVEN_GOLD_MINE: Tile = { x: 2733, z: 3225, level: 0 }; // 10-rock horseshoe cluster (2731..2735, 3223..3227); lvl-20 cowardly poison scorpions
const ARDOUGNE_GEM_STALL: Tile = { x: 2669, z: 3303, level: 0 }; // ardougne_east.inv: stock 1 cut emerald (750gp), buys diamond at 80% (1600gp)
const AL_KHARID_GEM_TRADER: Tile = { x: 3288, z: 3212, level: 0 }; // alkharid.inv: stock 1 uncut (50gp) + 1 cut emerald (500gp), buys diamond at 70% (1400gp)
const AL_KHARID_FURNACE: Tile = { x: 3275, z: 3186, level: 0 };
const FALADOR_TELE_AT: Tile = { x: 2965, z: 3379, level: 0 };
const ARDOUGNE_TELE_AT: Tile = { x: 2661, z: 3301, level: 0 };
const LUMBRIDGE_TELE_AT: Tile = { x: 3222, z: 3218, level: 0 };
const CASTLE_WARS_TELE_AT: Tile = { x: 2440, z: 3090, level: 0 };
const EMERALD_RING_MENU_SLOT = 2; // crafting_make_rings slot 2 (jewellery.rs2:42)
const ARDY_EMERALD_PRICE = 750;
const ARDY_DIAMOND_SELL = 1600;
const AL_KHARID_CUT_EMERALD_PRICE = 500;
const AL_KHARID_UNCUT_EMERALD_PRICE = 50;
const AL_KHARID_DIAMOND_SELL = 1400;
const BARNABY_FARE = 30;
const AL_KHARID_GATE_FARE = 10;

export interface DuelingPrepPlan {
    targetRings: number;
    useArdyRoute: boolean;
    usesRimmington: boolean;
    buyArdyEmerald: boolean;
    buyAlKharidCut: boolean;
    buyAlKharidUncut: boolean;
    sellDiamondAt: 'ardy' | 'alkharid' | null;
    cutUncutDiamondToSell: boolean;
    takeGoldBars: number;
    takeGoldOres: number;
    oresNeededToMine: number;
    takeCutEmeralds: number;
    takeUncutEmeralds: number;
    needsChisel: boolean;
    pickaxeId: number | undefined;
    takeCoins: number;
    airRunes: number;
    lawRunes: number;
    waterRunes: number;
    earthRunes: number;
}

/** True when the session can cast Ardougne Teleport (Plague City scroll read: varp 165 >= 30, or completed Plague City). */
export function canCastArdougneTeleport(s: Session): boolean {
    const client = s.client as { varServ?: Record<number, number>; var?: ArrayLike<number> } | undefined;
    const elenaVarp = client?.varServ?.[165] ?? client?.var?.[165];
    if (typeof elenaVarp === 'number' && elenaVarp > 0) return elenaVarp >= 30;
    return questFlags(s.client)?.some(q => q.name === 'Plague City' && q.state === 'complete') === true;
}

/** Pure planner for single-pass Ring of Dueling(8) crafting (up to 10 rings, Brimhaven 10-rock gold + gem shops + Diamond self-funding; proved by bench case `extra:rc-fire-dueling-brimhaven`). */
export function planDuelingPrep(opts: {
    bankItems: readonly { id: number; count: number }[];
    miningLevel: number;
    smithingLevel?: number;
    combatLevel?: number;
    magicLevel: number;
    craftingLevel: number;
    canArdyTele: boolean;
    canShop: boolean;
    canSellDiamond: boolean;
    canClickComponent: boolean;
    allowGoldMine?: boolean;
    maxRings?: number;
    /** Cut Diamonds (`1601`) to keep untouched in bank (e.g. `1` for Slayer's Zanaris market entry). */
    reserveCutDiamonds?: number;
    /** Shop restock gates: default true; Pass 2 passes observed stock so empty shops are never visited. */
    allowAlKharidCut?: boolean;
    allowAlKharidUncut?: boolean;
    allowArdyCut?: boolean;
}): DuelingPrepPlan | null {
    const {
        bankItems,
        miningLevel,
        magicLevel,
        craftingLevel,
        canArdyTele,
        canShop,
        canSellDiamond,
        canClickComponent,
    } = opts;
    const canSmeltGold = (opts.smithingLevel ?? 40) >= 40;
    const allowGoldMine = opts.allowGoldMine !== false && canSmeltGold;
    // Brimhaven NW gold mine (2733,3225) has lvl-20 cowardly poison_scorpions (all.npc:2770-2800): aggressive iff combatLevel <= 40.
    const safeBrimhaven = (opts.combatLevel ?? 41) > 40;
    const maxRingsCap = Math.min(opts.maxRings ?? 10, 10);
    if (maxRingsCap < 1 || magicLevel < 27 || craftingLevel < 27) return null;

    const bankCount = (id: number) => countById(bankItems, id);
    const ringMoulds = bankCount(RING_MOULD_ID);
    const cosmics = bankCount(COSMIC_RUNE);
    const airs = bankCount(AIR_RUNE);
    if (ringMoulds < 1 || cosmics < 1 || airs < 3) return null;

    const goldBars = bankCount(GOLD_BAR_ID);
    const goldOresBank = allowGoldMine ? bankCount(GOLD_ORE_ID) : 0;
    const cutEmeralds = bankCount(CUT_EMERALD_ID);
    const hasChisel = bankCount(CHISEL_ID) >= 1;
    const uncutEmeralds = hasChisel ? bankCount(UNCUT_EMERALD_ID) : 0;
    const bankedEmeralds = cutEmeralds + uncutEmeralds;
    const laws = bankCount(LAW_RUNE);
    const waters = bankCount(WATER_RUNE);
    const earths = bankCount(EARTH_RUNE);
    const coins = bankCount(COINS_ID);
    const diamonds = bankCount(DIAMOND_ID);
    const reserveCutDiamonds = Math.max(0, opts.reserveCutDiamonds ?? 0);
    const surplusCutDiamonds = Math.max(0, diamonds - reserveCutDiamonds);
    const canCutDiamondToSell = surplusCutDiamonds < 1 && hasChisel && craftingLevel >= 43 && bankCount(UNCUT_DIAMOND_ID) >= 1;
    const hasSellableDiamond = surplusCutDiamonds >= 1 || canCutDiamondToSell;
    const pickaxeId = pickaxeForDuelingGold(bankItems, miningLevel);
    const canMineGold = allowGoldMine && miningLevel >= 40 && pickaxeId !== undefined;
    const canArdyTeleNow = canArdyTele && canClickComponent && magicLevel >= 51 && laws >= 3 && waters >= 2 && earths >= 1;
    const canRimmingtonBase = canMineGold && canClickComponent && magicLevel >= 37 && laws >= 2 && waters >= 1 && earths >= 1 && coins >= AL_KHARID_GATE_FARE;

    for (let n = Math.min(maxRingsCap, cosmics); n >= 1; n--) {
        const oresNeededToMine = Math.max(0, n - goldBars - goldOresBank);
        if (oresNeededToMine > 0 && !canMineGold) continue;

        const shortEmeralds = Math.max(0, n - bankedEmeralds);
        if (shortEmeralds > 0 && !canShop) continue;
        const buyAlKharidUncut = shortEmeralds >= 1 && hasChisel && opts.allowAlKharidUncut !== false;
        const rem1 = shortEmeralds - (buyAlKharidUncut ? 1 : 0);
        const buyAlKharidCut = rem1 >= 1 && opts.allowAlKharidCut !== false;
        const rem2 = rem1 - (buyAlKharidCut ? 1 : 0);
        const buyArdyEmerald = rem2 >= 1 && opts.allowArdyCut !== false;
        const rem3 = rem2 - (buyArdyEmerald ? 1 : 0);
        if (rem3 > 0) continue;
        const canArdyForOres = oresNeededToMine === 0 || safeBrimhaven;
        if (buyArdyEmerald && (!canArdyTeleNow || !canArdyForOres)) continue;

        const useArdyRoute = canArdyTeleNow && canArdyForOres && (oresNeededToMine > 2 || buyArdyEmerald);
        const usesRimmington = !useArdyRoute && oresNeededToMine > 2 && canRimmingtonBase;
        const maxMineOres = useArdyRoute && safeBrimhaven ? 10 : 2 + (usesRimmington ? 2 : 0);
        if (oresNeededToMine > maxMineOres) continue;

        const travelAirs = useArdyRoute ? 3 : usesRimmington ? 6 : 0;
        const airRunes = n * 3 + travelAirs;
        const lawRunes = useArdyRoute ? 3 : usesRimmington ? 2 : 0;
        const waterRunes = useArdyRoute ? 2 : usesRimmington ? 1 : 0;
        const earthRunes = useArdyRoute ? 1 : usesRimmington ? 1 : 0;
        if (airs < airRunes || laws < lawRunes || waters < waterRunes || earths < earthRunes) continue;

        const boatFare = useArdyRoute && oresNeededToMine > 0 ? BARNABY_FARE : 0;
        const gateFare = useArdyRoute || usesRimmington ? AL_KHARID_GATE_FARE : 0;
        const ardyGemCost = buyArdyEmerald ? ARDY_EMERALD_PRICE : 0;
        const akGemCost = (buyAlKharidUncut ? AL_KHARID_UNCUT_EMERALD_PRICE : 0) + (buyAlKharidCut ? AL_KHARID_CUT_EMERALD_PRICE : 0);
        const coinsNeeded = ardyGemCost + boatFare + gateFare + akGemCost;

        let sellDiamondAt: 'ardy' | 'alkharid' | null = null;
        let takeCoins = 0;
        if (coins >= coinsNeeded) {
            takeCoins = coinsNeeded;
        } else if (canSellDiamond && hasSellableDiamond && useArdyRoute && coins + ARDY_DIAMOND_SELL >= coinsNeeded) {
            sellDiamondAt = 'ardy';
            takeCoins = Math.min(coins, coinsNeeded);
        } else if (canSellDiamond && hasSellableDiamond && !useArdyRoute && (buyAlKharidCut || buyAlKharidUncut) && coins + AL_KHARID_DIAMOND_SELL >= coinsNeeded) {
            sellDiamondAt = 'alkharid';
            takeCoins = Math.min(coins, coinsNeeded);
        } else {
            continue;
        }
        const cutUncutDiamondToSell = sellDiamondAt !== null && surplusCutDiamonds < 1 && canCutDiamondToSell;

        const takeGoldBars = Math.min(goldBars, n);
        const takeGoldOres = Math.min(goldOresBank, n - takeGoldBars);
        const bankedEmeraldsToTake = n - (buyArdyEmerald ? 1 : 0) - (buyAlKharidCut ? 1 : 0) - (buyAlKharidUncut ? 1 : 0);
        const takeCutEmeralds = Math.min(cutEmeralds, bankedEmeraldsToTake);
        const takeUncutEmeralds = bankedEmeraldsToTake - takeCutEmeralds;
        const needsChisel = takeUncutEmeralds > 0 || buyAlKharidUncut || cutUncutDiamondToSell;

        const withdrawSlots = takeGoldBars + takeGoldOres + 1 + takeCutEmeralds + takeUncutEmeralds
            + (needsChisel ? 1 : 0) + 2 + (oresNeededToMine > 0 ? 1 : 0)
            + (lawRunes > 0 ? 1 : 0) + (waterRunes > 0 ? 1 : 0) + (earthRunes > 0 ? 1 : 0)
            + (takeCoins > 0 ? 1 : 0) + (sellDiamondAt ? 1 : 0);
        const ardyShopPeakSlots = useArdyRoute
            ? takeGoldBars + takeGoldOres + 1 + bankedEmeraldsToTake + (buyArdyEmerald ? 1 : 0)
                + (needsChisel ? 1 : 0) + 2 + (oresNeededToMine > 0 ? 1 : 0) + 2 + 1
            : 0;
        const minePeakSlots = 1 + (needsChisel ? 1 : 0) + 2 + (oresNeededToMine > 0 ? 1 : 0)
            + (useArdyRoute || usesRimmington ? 3 : (takeCoins > 0 || sellDiamondAt ? 1 : 0))
            + (sellDiamondAt === 'alkharid' ? 1 : 0)
            + n + bankedEmeraldsToTake + (buyArdyEmerald ? 1 : 0);
        const furnacePeakSlots = 1 + (needsChisel ? 1 : 0) + 2 + (oresNeededToMine > 0 ? 1 : 0)
            + (takeCoins > 0 || sellDiamondAt ? 1 : 0) + n + n;
        if (Math.max(withdrawSlots, ardyShopPeakSlots, minePeakSlots, furnacePeakSlots) > 28) continue;

        return {
            targetRings: n,
            useArdyRoute,
            usesRimmington,
            buyArdyEmerald,
            buyAlKharidCut,
            buyAlKharidUncut,
            sellDiamondAt,
            cutUncutDiamondToSell,
            takeGoldBars,
            takeGoldOres,
            oresNeededToMine,
            takeCutEmeralds,
            takeUncutEmeralds,
            needsChisel,
            pickaxeId: oresNeededToMine > 0 ? pickaxeId : undefined,
            takeCoins,
            airRunes,
            lawRunes,
            waterRunes,
            earthRunes,
        };
    }
    return null;
}

/** Best banked pickaxe usable at `miningLevel`, or undefined when none is banked/usable. */
export function pickaxeForDuelingGold(
    bankItems: readonly { id: number; count: number }[],
    miningLevel: number,
): number | undefined {
    return MINING_PICKAXES_DESC.find(
        id => countById(bankItems, id) >= 1
            && (id !== 1275 || miningLevel >= 41)
            && (id !== 1273 || miningLevel >= 31)
            && (id !== 1271 || miningLevel >= 21),
    );
}

/** True when bank supplies can produce >= 1 gold bar via banked bars, banked ores, or Al Kharid gold mining. */
export function hasDuelingGoldSource(
    bankItems: readonly { id: number; count: number }[],
    miningLevel: number,
    allowGoldMine = true,
): boolean {
    if (countById(bankItems, GOLD_BAR_ID) >= 1) return true;
    if (allowGoldMine && countById(bankItems, GOLD_ORE_ID) >= 1) return true;
    return allowGoldMine && miningLevel >= 40 && pickaxeForDuelingGold(bankItems, miningLevel) !== undefined;
}

export type DuelingRestockPeekPhase = 'none' | 'peek-post-rings' | 'peek-35k' | 'peek-40k';

/**
 * Pure scheduler for zero-waste mid-run Al Kharid Gem Trader restock peeks along the Fire Exit -> Al Kharid Bank walk.
 * - `alkharid.inv` cut emerald & `ardougne_east.inv` cut emerald restock together every `World.currentTick % 35_000 === 0`.
 * - `alkharid.inv` uncut emerald restocks every `World.currentTick % 40_000 === 0`.
 */
export function decideDuelingRestockPeek(opts: {
    pass1ShopBuyTick: number;
    currentTick: number;
    bankEssence: number;
    spareCosmics: number;
    peek1Done: boolean;
    peek35kDone: boolean;
    peek40kDone: boolean;
    pass2Done: boolean;
}): DuelingRestockPeekPhase {
    if (opts.pass2Done || opts.pass1ShopBuyTick < 0 || opts.spareCosmics < 1 || opts.bankEssence < 400) return 'none';
    const elapsed = opts.currentTick - opts.pass1ShopBuyTick;
    if (!opts.peek1Done) return 'peek-post-rings';
    if (!opts.peek35kDone && elapsed >= 35_020) return 'peek-35k';
    if (!opts.peek40kDone && opts.spareCosmics >= 3 && elapsed >= 40_020 && opts.bankEssence >= 500) return 'peek-40k';
    return 'none';
}

/** Decide whether observed Al Kharid Gem Trader stock justifies pausing for Pass 2 now vs deferring for a 3-ring bundle. */
export function shouldTriggerRestockPass2(opts: {
    cutStock: number;
    uncutStock: number;
    spareCosmics: number;
    canArdyTele: boolean;
    hasChisel: boolean;
    bankEssence: number;
    elapsed: number;
}): boolean {
    const cutRings = opts.cutStock >= 1 ? (opts.canArdyTele ? 2 : 1) : 0;
    const uncutRings = opts.uncutStock >= 1 && opts.hasChisel ? 1 : 0;
    const availRings = Math.min(opts.spareCosmics, cutRings + uncutRings);
    if (availRings < 1) return false;
    // Defer 2->3 rings when >= 3 spare Cosmics remain and plenty of essence is left before the 40k uncut restock:
    // bundling 3 rings into one Pass 2 trip (~202t) saves ~520t net vs ~287t for 2 rings, at zero extra walk cost.
    if (availRings === 2 && opts.spareCosmics >= 3 && opts.uncutStock === 0 && opts.hasChisel && opts.bankEssence >= 1100 && opts.elapsed < 40_020) {
        return false;
    }
    return availRings >= 2 || (!opts.canArdyTele && availRings >= 1 && opts.bankEssence >= 400);
}

/** Craft Ring(s) of Dueling(8) from bank supplies and teleport to Castle Wars Arena (or deposit at Al Kharid Bank when pre-mining). */
export async function craftAlKharidDuelingToCastleWars(
    s: Session,
    opts: {
        stop: () => boolean;
        travel: (sess: Session, to: Tile) => Promise<{ ok: boolean; detail?: string }>;
        maxRings?: number;
        allowGoldMine?: boolean;
        storeExtrasAtCastleWars?: boolean;
        /** When true (pre-mining Pass 1), walk 10t from Al Kharid Furnace to Al Kharid Bank and deposit all rings with 0 charges spent. */
        finishAtAlKharidBank?: boolean;
        /** Leave Al Kharid Bank open after `finishAtAlKharidBank` deposit so caller can immediately withdraw Watchtower runes. */
        leaveBankOpen?: boolean;
        reserveCutDiamonds?: number;
        allowAlKharidCut?: boolean;
        allowAlKharidUncut?: boolean;
        allowArdyCut?: boolean;
        onShopBuy?: (tick: number) => void;
        bankItems?: readonly { id: number; count: number }[];
    },
): Promise<boolean> {
    const { stop, travel } = opts;
    if (stop() || process.env.FIRE_DUELING === '0') return false;
    const pos = () => s.sdk.getState()?.player;
    const magicLevel = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const craftLevel = () => s.sdk.getSkill('Crafting')?.baseLevel ?? 1;
    const invCount = (id: number) => countById(s.sdk.getInventory(), id);
    const curBankItems = () => s.bankObservation?.()?.items ?? opts.bankItems ?? [];
    const bankCount = (id: number) => countById(curBankItems(), id);
    if (RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0)) return false;
    if (magicLevel() < 27 || craftLevel() < 27) return false;
    if (
        typeof s.sdk.sendUseItemOnItem !== 'function'
        || typeof s.sdk.sendUseItemOnLoc !== 'function'
        || typeof s.sdk.sendClickComponentWithOption !== 'function'
        || typeof s.sdk.clickDialogByText !== 'function'
        || (typeof s.direct !== 'function' && typeof s.sdk.sendSpellOnItem !== 'function')
    ) {
        return false;
    }

    const openBankChecked = (stage: string) => openObservedRuneBank(s, stage, stop);
    const depositAll = async (stage: string) => {
        if (!s.sdk.getInventory().length) return;
        await openBankChecked(stage);
        await depositRunePack(s, stop);
    };
    const withdrawExactItems = async (reqs: readonly { id: number; amount: number }[]): Promise<boolean> => {
        if (!reqs.length) return true;
        if (hasFastBankDirect(s)) {
            const res = await withdrawBatchFast(
                s,
                reqs,
                (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                { timeoutTicks: 12 },
            );
            return res.ok;
        }
        if (typeof s.bot.withdrawItem !== 'function') return false;
        const bankRows = s.sdk.getState()?.bank?.items ?? [];
        for (const r of reqs) {
            const row = bankRows.find(i => i.id === r.id && i.count >= r.amount);
            if (!row) return false;
            const heldBefore = invCount(r.id);
            const res = await s.bot.withdrawItem(row, r.amount);
            if (!res?.success) return false;
            if (!await waitUntil(s, () => stop() || invCount(r.id) >= heldBefore + r.amount, { timeoutTicks: 8 })) return false;
        }
        return true;
    };
    const clickSpellComponent = async (name: string): Promise<boolean> => {
        const comp = componentId(name);
        if (typeof s.direct === 'function') {
            const res = (await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' })) as { success?: boolean } | undefined;
            return res?.success !== false;
        }
        if (typeof s.sdk.sendClickComponent === 'function') {
            const res = await s.sdk.sendClickComponent(comp);
            return res.success;
        }
        return false;
    };

    const offShop = hasIronmanLossGate(s.client) ? attachIronmanShopGuard(s, { account: s.name }) : undefined;
    try {
    if (!s.bankObservation?.()) await openBankChecked('dueling-prep-load');
    const miningLvl = s.sdk.getSkill('Mining')?.baseLevel ?? 1;
    const smithingLvl = s.sdk.getSkill('Smithing')?.baseLevel ?? 1;
    const combatLvl = s.sdk.getState()?.player?.combatLevel ?? 3;
    const canInteractLoc = typeof s.sdk.sendInteractLoc === 'function';
    const canClickComponent = typeof s.direct === 'function' || typeof s.sdk.sendClickComponent === 'function';
    const canShop = typeof s.bot?.openShop === 'function' && typeof s.bot?.buyFromShop === 'function' && typeof s.bot?.closeShop === 'function';
    const canSellDiamond = canShop && typeof s.bot?.sellToShop === 'function';
    const plan = planDuelingPrep({
        bankItems: curBankItems(),
        miningLevel: miningLvl,
        smithingLevel: smithingLvl,
        combatLevel: combatLvl,
        magicLevel: magicLevel(),
        craftingLevel: craftLevel(),
        canArdyTele: canCastArdougneTeleport(s),
        canShop,
        canSellDiamond,
        canClickComponent,
        allowGoldMine: opts.allowGoldMine !== false && canInteractLoc,
        maxRings: opts.maxRings ?? 10,
        reserveCutDiamonds: opts.reserveCutDiamonds,
        allowAlKharidCut: opts.allowAlKharidCut,
        allowAlKharidUncut: opts.allowAlKharidUncut,
        allowArdyCut: opts.allowArdyCut,
    });
    if (!plan) return false;
    console.log('DUELING_PREP_PLAN ' + JSON.stringify({
        targetRings: plan.targetRings,
        useArdyRoute: plan.useArdyRoute,
        usesRimmington: plan.usesRimmington,
        buyArdyEmerald: plan.buyArdyEmerald,
        buyAlKharidCut: plan.buyAlKharidCut,
        buyAlKharidUncut: plan.buyAlKharidUncut,
        sellDiamondAt: plan.sellDiamondAt,
        cutUncutDiamondToSell: plan.cutUncutDiamondToSell,
        oresNeededToMine: plan.oresNeededToMine,
        finishAtAlKharidBank: !!opts.finishAtAlKharidBank,
    }));

    if (s.sdk.getInventory().length > 0) await depositAll('dueling-prep-clean');
    if (!s.sdk.getState()?.bank?.isOpen) await openBankChecked('dueling-prep-bank');
    const reqs: { id: number; amount: number }[] = [
        ...(plan.takeGoldBars > 0 ? [{ id: GOLD_BAR_ID, amount: plan.takeGoldBars }] : []),
        ...(plan.takeGoldOres > 0 ? [{ id: GOLD_ORE_ID, amount: plan.takeGoldOres }] : []),
        { id: RING_MOULD_ID, amount: 1 },
        ...(plan.takeCutEmeralds > 0 ? [{ id: CUT_EMERALD_ID, amount: plan.takeCutEmeralds }] : []),
        ...(plan.takeUncutEmeralds > 0 ? [{ id: UNCUT_EMERALD_ID, amount: plan.takeUncutEmeralds }] : []),
        ...(plan.needsChisel ? [{ id: CHISEL_ID, amount: 1 }] : []),
        { id: COSMIC_RUNE, amount: plan.targetRings },
        { id: AIR_RUNE, amount: plan.airRunes },
        ...(plan.oresNeededToMine > 0 && plan.pickaxeId ? [{ id: plan.pickaxeId, amount: 1 }] : []),
        ...(plan.lawRunes > 0 ? [{ id: LAW_RUNE, amount: plan.lawRunes }] : []),
        ...(plan.waterRunes > 0 ? [{ id: WATER_RUNE, amount: plan.waterRunes }] : []),
        ...(plan.earthRunes > 0 ? [{ id: EARTH_RUNE, amount: plan.earthRunes }] : []),
        ...(plan.takeCoins > 0 ? [{ id: COINS_ID, amount: plan.takeCoins }] : []),
        ...(plan.sellDiamondAt ? [{ id: plan.cutUncutDiamondToSell ? UNCUT_DIAMOND_ID : DIAMOND_ID, amount: 1 }] : []),
    ];
    const liveBank = s.sdk.getState()?.bank?.items ?? [];
    const ready = reqs.every(r => liveBank.some(i => i.id === r.id && i.count >= r.amount)) && s.sdk.getInventory().length === 0;
    if (!ready) {
        await s.bot.closeBank();
        return false;
    }
    const withdrew = await withdrawExactItems(reqs);
    await s.bot.closeBank();
    await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 6 });
    if (!withdrew || stop()) return false;

    const mineGoldAt = async (site: Tile, desiredOres: number) => {
        if (desiredOres <= 0 || stop()) return;
        const tr = await travel(s, site);
        if (!tr.ok || stop()) return;
        const startOres = invCount(GOLD_ORE_ID);
        let failRocks = 0;
        while (invCount(GOLD_ORE_ID) - startOres < desiredOres && s.sdk.getInventory().length < 28 && !stop() && failRocks < 6) {
            const rock = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => (l.id === 2098 || l.id === 2099) && l.reachable !== false && l.distance <= 8)
                .sort((a, b) => a.distance - b.distance)[0];
            if (!rock) {
                failRocks++;
                await waitTicks(s, 1);
                continue;
            }
            const beforeOre = invCount(GOLD_ORE_ID);
            const reply = await s.sdk.sendInteractLoc!(rock.x, rock.z, rock.id, 1);
            if (!reply.success) {
                failRocks++;
                continue;
            }
            const mined = await waitUntil(
                s,
                () => stop()
                    || invCount(GOLD_ORE_ID) > beforeOre
                    || !(s.sdk.getState()?.nearbyLocs ?? []).some(l => l.x === rock.x && l.z === rock.z && (l.id === 2098 || l.id === 2099)),
                { timeoutTicks: 48 },
            );
            if (!mined || invCount(GOLD_ORE_ID) === beforeOre) failRocks++;
            else failRocks = 0;
        }
    };

    const visitGemShop = async (spec: {
        tile: Tile;
        npc: RegExp;
        sellDiamond: boolean;
        buyCut: boolean;
        buyUncut: boolean;
    }) => {
        if (stop() || (!spec.sellDiamond && !spec.buyCut && !spec.buyUncut)) return;
        const tr = await travel(s, spec.tile);
        if (!tr.ok || stop()) return;
        if (spec.sellDiamond && invCount(DIAMOND_ID) < 1 && invCount(UNCUT_DIAMOND_ID) >= 1) {
            const chisel = s.sdk.getInventory().find(i => i.id === CHISEL_ID);
            const uncutDiamond = s.sdk.getInventory().find(i => i.id === UNCUT_DIAMOND_ID);
            if (chisel && uncutDiamond) {
                const beforeCut = invCount(DIAMOND_ID);
                await s.sdk.sendUseItemOnItem(chisel.slot, uncutDiamond.slot);
                await waitUntil(s, () => stop() || invCount(DIAMOND_ID) > beforeCut, { timeoutTicks: 8 });
                if (s.sdk.getState()?.player?.delayed) {
                    await waitUntil(s, () => stop() || !s.sdk.getState()?.player?.delayed, { timeoutTicks: 4 });
                }
            }
        }
        const opened = await s.bot.openShop(spec.npc).catch(() => ({ success: false }));
        if (!opened.success || stop()) return;
        try {
            if (spec.sellDiamond && invCount(DIAMOND_ID) >= 1) {
                await s.bot.sellToShop(/^diamond$/i, 1).catch(() => ({ success: false }));
            }
            if (spec.buyUncut && invCount(CHISEL_ID) >= 1 && invCount(COINS_ID) >= AL_KHARID_UNCUT_EMERALD_PRICE) {
                const boughtUncut = await s.bot.buyFromShop(/^uncut emerald$/i, 1).catch(() => ({ success: false }));
                if (boughtUncut?.success) opts.onShopBuy?.(s.tick());
            }
            if (spec.buyCut) {
                const boughtCut = await s.bot.buyFromShop(/^emerald$/i, 1).catch(() => ({ success: false }));
                if (boughtCut?.success) opts.onShopBuy?.(s.tick());
            }
        } finally {
            if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop().catch(() => undefined);
        }
    };

    const castTeleTo = async (spell: string, target: Tile): Promise<boolean> => {
        const clicked = await clickSpellComponent(spell);
        if (!clicked) return false;
        return waitUntil(
            s,
            () => stop() || (!!pos() && pos()!.level === target.level && Math.max(Math.abs(pos()!.worldX - target.x), Math.abs(pos()!.worldZ - target.z)) <= 12),
            { timeoutTicks: 10 },
        );
    };

    if (plan.useArdyRoute) {
        const atArdy = await castTeleTo('magic:ardougne_teleport', ARDOUGNE_TELE_AT);
        if (!atArdy || stop()) return false;
        if (plan.sellDiamondAt === 'ardy' || plan.buyArdyEmerald) {
            await visitGemShop({
                tile: ARDOUGNE_GEM_STALL,
                npc: /^gem merchant$/i,
                sellDiamond: plan.sellDiamondAt === 'ardy',
                buyCut: plan.buyArdyEmerald,
                buyUncut: false,
            });
        }
        if (plan.oresNeededToMine > 0 && !stop() && invCount(COINS_ID) >= BARNABY_FARE) {
            const maxEmeraldCap = invCount(CUT_EMERALD_ID)
                + (invCount(CHISEL_ID) >= 1 ? invCount(UNCUT_EMERALD_ID) : 0)
                + (plan.buyAlKharidCut ? 1 : 0)
                + (plan.buyAlKharidUncut ? 1 : 0);
            const oresWantedNow = Math.min(plan.oresNeededToMine, Math.max(0, maxEmeraldCap - invCount(GOLD_BAR_ID) - invCount(GOLD_ORE_ID)));
            if (oresWantedNow > 0) await mineGoldAt(BRIMHAVEN_GOLD_MINE, oresWantedNow);
        }
        const atLum = await castTeleTo('magic:lumbridge_teleport', LUMBRIDGE_TELE_AT);
        if (!atLum || stop()) return false;
    } else if (plan.oresNeededToMine > 0) {
        await mineGoldAt(AL_KHARID_GOLD_MINE, Math.min(2, plan.oresNeededToMine));
        const stillNeed = plan.oresNeededToMine - (invCount(GOLD_ORE_ID) - plan.takeGoldOres);
        if (plan.usesRimmington && stillNeed > 0 && !stop()) {
            const atFal = await castTeleTo('magic:falador_teleport', FALADOR_TELE_AT);
            if (atFal && !stop()) {
                await mineGoldAt(RIMMINGTON_GOLD_MINE, stillNeed);
                const atLum = await castTeleTo('magic:lumbridge_teleport', LUMBRIDGE_TELE_AT);
                if (!atLum && !stop()) return false;
            }
        }
    }

    if ((plan.sellDiamondAt === 'alkharid' || plan.buyAlKharidCut || plan.buyAlKharidUncut) && !stop()) {
        await visitGemShop({
            tile: AL_KHARID_GEM_TRADER,
            npc: /^gem trader$/i,
            sellDiamond: plan.sellDiamondAt === 'alkharid',
            buyCut: plan.buyAlKharidCut,
            buyUncut: plan.buyAlKharidUncut,
        });
    }

    while (invCount(UNCUT_EMERALD_ID) > 0 && !stop()) {
        const chisel = s.sdk.getInventory().find(i => i.id === CHISEL_ID);
        const uncut = s.sdk.getInventory().find(i => i.id === UNCUT_EMERALD_ID);
        if (!chisel || !uncut) break;
        const beforeCut = invCount(CUT_EMERALD_ID);
        await s.sdk.sendUseItemOnItem(chisel.slot, uncut.slot);
        if (!await waitUntil(s, () => stop() || invCount(CUT_EMERALD_ID) > beforeCut, { timeoutTicks: 8 })) break;
    }

    const trFurnace = await travel(s, AL_KHARID_FURNACE);
    if (!trFurnace.ok || stop()) return false;
    const findFurnace = () => s.sdk.getState()?.nearbyLocs?.find(l => /^furnace$/i.test(l.name) && l.reachable !== false);

    if (invCount(GOLD_ORE_ID) > 0 && !stop()) {
        const furnace = findFurnace();
        let smeltStalls = 0;
        // Rev 289 [oplocu,_smithing_furnace] smelts 1 ore per use in 3 ticks (smelt_ore_single), faster than Make-5.
        while (invCount(GOLD_ORE_ID) > 0 && smeltStalls < 4 && !stop()) {
            const goldOre = s.sdk.getInventory().find(i => i.id === GOLD_ORE_ID);
            if (!furnace || !goldOre) break;
            const beforeOres = invCount(GOLD_ORE_ID);
            const smeltRes = await s.sdk.sendUseItemOnLoc(goldOre.slot, furnace.x, furnace.z, furnace.id);
            if (!smeltRes.success || !await waitUntil(s, () => stop() || invCount(GOLD_ORE_ID) < beforeOres, { timeoutTicks: 12 })) {
                smeltStalls++;
            } else {
                smeltStalls = 0;
            }
        }
        if (s.sdk.getState()?.dialog?.isOpen) await s.bot.dismissBlockingUI();
    }

    const craftPairs = Math.min(invCount(GOLD_BAR_ID), invCount(CUT_EMERALD_ID));
    if (craftPairs < 1 || stop()) return false;
    const furnace = findFurnace();
    const goldBar = s.sdk.getInventory().find(i => i.id === GOLD_BAR_ID);
    if (!furnace || !goldBar) return false;
    const usedFurnace = await s.sdk.sendUseItemOnLoc(goldBar.slot, furnace.x, furnace.z, furnace.id);
    if (!usedFurnace.success || !await waitUntil(s, () => stop() || !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 })) {
        return false;
    }
    const optMake = craftPairs >= 6 ? 3 : craftPairs >= 2 ? 2 : 1; // option 3 (Make 10) / option 2 (Make 5) stops cleanly when gold bars run out
    const madeClick = await s.sdk.sendClickComponentWithOption(componentId('crafting_jewelry:rings_inv'), optMake, EMERALD_RING_MENU_SLOT);
    if (!madeClick.success || !await waitUntil(s, () => stop() || invCount(EMERALD_RING_ID) >= craftPairs, { timeoutTicks: Math.max(16, craftPairs * 5 + 16) })) {
        if (invCount(EMERALD_RING_ID) < 1) return false;
    }
    if (s.sdk.getState()?.dialog?.isOpen) await s.bot.dismissBlockingUI();
    // crafting_jewelry finishes the last ring with p_delay(2); wait until !delayed so the first Lvl-2 Enchant is never refused.
    if (s.sdk.getState()?.player?.delayed) {
        await waitUntil(s, () => stop() || !s.sdk.getState()?.player?.delayed, { timeoutTicks: 6 });
    }

    const enchantComp = componentId('magic:enchant_lvl2');
    while (invCount(EMERALD_RING_ID) > 0 && invCount(COSMIC_RUNE) >= 1 && invCount(AIR_RUNE) >= 3 && !stop()) {
        const emeraldRing = s.sdk.getInventory().find(i => i.id === EMERALD_RING_ID);
        if (!emeraldRing) break;
        const beforeRings = invCount(RING_OF_DUELING_8_ID);
        const castRes = typeof s.direct === 'function'
            ? (await s.direct({ type: 'spellOnItem', slot: emeraldRing.slot, spellComponent: enchantComp, reason: 'SDK' })) as { success?: boolean }
            : await s.sdk.sendSpellOnItem(emeraldRing.slot, enchantComp);
        if (castRes?.success === false) break;
        const enchanted = await waitUntil(s, () => stop() || invCount(RING_OF_DUELING_8_ID) > beforeRings, { timeoutTicks: 8 });
        if (!enchanted) break;
        // enchant.rs2:53 ends with p_delay(1); wait 2 ticks before next spell/rub.
        await waitTicks(s, 2);
    }
    if (invCount(RING_OF_DUELING_8_ID) < 1) return false;

    if (opts.finishAtAlKharidBank) {
        const craftedRings = invCount(RING_OF_DUELING_8_ID);
        const trAk = await travel(s, AL_KHARID_BANK_TILE);
        if (!trAk.ok || stop()) return false;
        await depositAll('dueling-pre-mine-deposit');
        if (!opts.leaveBankOpen && s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        console.log('DUELING_PREP_DONE ' + JSON.stringify({
            craftedRings,
            targetRings: plan.targetRings,
            useArdyRoute: plan.useArdyRoute,
            finishAtAlKharidBank: true,
            at: pos() ? { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } : null,
        }));
        return true;
    }

    const cwTele = () => {
        const p = pos();
        return !!p && p.level === CASTLE_WARS_TELE_AT.level && Math.max(Math.abs(p.worldX - CASTLE_WARS_TELE_AT.x), Math.abs(p.worldZ - CASTLE_WARS_TELE_AT.z)) <= 12;
    };
    for (let attempt = 0; attempt < 2 && !cwTele() && !stop(); attempt++) {
        const ring = s.sdk.getInventory().find(i => i.id === RING_OF_DUELING_8_ID);
        if (!ring) break;
        if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.interface?.isOpen || s.sdk.getState()?.modalOpen) {
            await s.bot.dismissBlockingUI();
        }
        const rubOp = ring.optionsWithIndex?.find(o => /rub/i.test(o.text))?.opIndex ?? 4;
        if (typeof s.direct === 'function') {
            await s.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: rubOp, reason: 'SDK' });
        } else if (typeof s.sdk.sendUseItem === 'function') {
            await s.sdk.sendUseItem(ring.slot, rubOp);
        } else {
            break;
        }
        const ready = await waitUntil(
            s,
            () => stop() || (!!s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.dialog?.isWaiting && s.sdk.getState()!.dialog.options.some(o => /Castle Wars Arena/i.test(o.text))),
            { timeoutTicks: 6 },
        );
        if (!ready || stop()) continue;
        await s.sdk.clickDialogByText(/^Castle Wars Arena\.?$/i);
        await waitUntil(s, () => stop() || cwTele(), { timeoutTicks: 10 });
    }
    if (!cwTele()) return false;
    const craftedRings = invCount(RING_OF_DUELING_8_ID) + invCount(2554);

    if (opts.storeExtrasAtCastleWars !== false && invCount(RING_OF_DUELING_8_ID) > 0 && hasFastBankDirect(s)) {
        await openBankChecked('dueling-cw-store-extras');
        const toDeposit = [...new Set(s.sdk.getInventory().map(i => i.id))].filter(id => id !== 2554);
        if (toDeposit.length > 0) {
            await depositBatchFast(
                s,
                toDeposit.map(id => ({ id })),
                (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                { timeoutTicks: 12 },
            );
        }
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    }
    console.log('DUELING_PREP_DONE ' + JSON.stringify({
        craftedRings,
        targetRings: plan.targetRings,
        useArdyRoute: plan.useArdyRoute,
        at: pos() ? { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } : null,
    }));
    return true;
    } finally {
        offShop?.();
    }
}

export async function runStrictFireRunecraft(
    s: Session,
    target = 99,
    options: StrictFireOptions = {},
) {
    const targetLevel = runeBankTarget(target);
    const airLevel = strictFireAirLevel(targetLevel);
    const cap = options.cap ?? 60000;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid strict fire runecraft tick cap');
    const deps = options.deps ?? {};
    const gather = deps.gatherEssence ?? runEssenceGatherer;
    const craft = deps.craftBank ?? runRuneBankCraft;
    const getWorldFn = deps.getWorld ?? deps.runecraftDeps?.getWorld ?? defaultGetWorld;
    const accountOfFn = deps.accountOf ?? deps.runecraftDeps?.accountOf ?? defaultAccountOf;
    const travel = deps.travel ?? (async (sess: Session, to: Tile) => goTo(sess, await getWorldFn(), to, accountOfFn(sess)));

    const start = s.tick();
    const initialLife = s.sdk.getState()?.player;
    let ended = false;
    void s.ended.then(() => { ended = true; });
    const stopReason = () => sessionDied(initialLife, s.sdk.getState()?.player)
        ? 'died'
        : ended
            ? 'session-ended'
            : options.stop?.()
                ? 'operator'
                : isStopFilePresent(s.name)
                    ? 'stop-file'
                    : s.tick() - start >= cap
                        ? 'tick-cap'
                        : undefined;
    const stop = () => stopReason() !== undefined;
    const check = (stage: string) => {
        const why = stopReason();
        if (why) throw Error(`strict fire runecraft stopped at ${stage}: ${why}`);
    };
    const remainingCap = () => Math.max(1, cap - (s.tick() - start));

    const pos = () => s.sdk.getState()?.player;
    const rcLevel = () => s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const rcXp = () => s.sdk.getSkillXp('Runecraft') ?? 0;
    const magicLevel = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const invCount = (id: number) => countById(s.sdk.getInventory(), id);
    let lastKnownBankItems: readonly { id: number; count: number }[] = s.bankObservation?.()?.items ?? [];
    let bankSeen = false;
    const bankItemsNow = () => {
        const cur = s.bankObservation?.()?.items;
        if (cur) { lastKnownBankItems = cur; bankSeen = true; }
        return cur ?? lastKnownBankItems;
    };
    const offBankWatch = s.onTick(() => {
        const cur = s.bankObservation?.()?.items;
        if (cur) { lastKnownBankItems = cur; bankSeen = true; }
    });
    const bankCount = (id: number) => countById(bankItemsNow(), id);

    const openBankChecked = async (stage: string) => {
        check(stage);
        await openObservedRuneBank(s, stage, stop);
        bankItemsNow();
        check(stage);
    };

    const depositAll = async (stage: string) => {
        if (!s.sdk.getInventory().length) return;
        await openBankChecked(stage);
        await depositRunePack(s, stop);
        check(stage);
    };

    const unequipAll = async (stage: string) => {
        const worn = (s.sdk.getState()?.equipment ?? []).filter(eq => eq?.id);
        if (worn.length > 1 && canUseFastUnequipDirect(s)) {
            const done = await unequipBatchFastOrBot(s, worn, { stop });
            check(stage);
            if (!done) throw Error(`gear removal unobserved at ${stage}`);
            return;
        }
        for (const eq of worn) {
            await s.bot.unequipItem(eq).catch(() => undefined);
            check(stage);
        }
    };

    const clickSpellComponent = async (name: string): Promise<boolean> => {
        const comp = componentId(name);
        if (typeof s.direct === 'function') {
            const res = (await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' })) as { success?: boolean } | undefined;
            return res?.success !== false;
        }
        if (typeof s.sdk.sendClickComponent === 'function') {
            const res = await s.sdk.sendClickComponent(comp);
            return res.success;
        }
        return false;
    };

    const withdrawExactItems = async (reqs: readonly { id: number; amount: number }[]): Promise<boolean> => {
        if (!reqs.length) return true;
        if (hasFastBankDirect(s)) {
            const res = await withdrawBatchFast(
                s,
                reqs,
                (pred, timeout) => waitUntil(s, () => stop() || pred(), { timeoutTicks: timeout }),
                { timeoutTicks: 12 },
            );
            return res.ok;
        }
        if (typeof s.bot.withdrawItem !== 'function') return false;
        const bankItems = s.sdk.getState()?.bank?.items ?? [];
        for (const r of reqs) {
            const row = bankItems.find(i => i.id === r.id && i.count >= r.amount);
            if (!row) return false;
            const heldBefore = invCount(r.id);
            const res = await s.bot.withdrawItem(row, r.amount);
            if (!res?.success) return false;
            if (!await waitUntil(s, () => stop() || invCount(r.id) >= heldBefore + r.amount, { timeoutTicks: 8 })) return false;
        }
        return true;
    };

    const tryBankedTeleport = async (spec: {
        label: string;
        spellComponent: string;
        minMagic: number;
        runes: readonly { id: number; amount: number }[];
        landed: (p: { worldX: number; worldZ: number; level: number }) => boolean;
        bankTile?: Tile;
    }): Promise<boolean> => {
        if (stop() || magicLevel() < spec.minMagic) return false;
        if (typeof s.direct !== 'function' && typeof s.sdk.sendClickComponent !== 'function') return false;
        if (!hasFastBankDirect(s) && typeof s.bot.withdrawItem !== 'function') return false;
        if (!spec.runes.every(r => bankCount(r.id) >= r.amount)) return false;
        const p0 = pos();
        if (p0 && spec.landed(p0)) return true;
        const bankOpen0 = !!s.sdk.getState()?.bank?.isOpen;
        if (!bankOpen0) {
            if (!spec.bankTile || !p0 || cheb(p0, spec.bankTile) > 12) return false;
            await openBankChecked(`${spec.label}-bank`);
        }
        const liveBank = s.sdk.getState()?.bank?.items ?? [];
        const hasAllLive = spec.runes.every(r => liveBank.some(i => i.id === r.id && i.count >= r.amount));
        const freeSlots = 28 - s.sdk.getInventory().length;
        if (!hasAllLive || freeSlots < spec.runes.length) {
            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            return false;
        }
        const withdrew = await withdrawExactItems(spec.runes);
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 6 });
        if (!withdrew || stop()) return false;
        const clicked = await clickSpellComponent(spec.spellComponent);
        if (clicked && await waitUntil(s, () => stop() || (!!pos() && spec.landed(pos()!)), { timeoutTicks: 10 })) {
            const pNow = pos();
            if (pNow && spec.landed(pNow)) return true;
        }
        if (!stop() && s.sdk.getInventory().length > 0 && spec.bankTile && pos() && cheb(pos()!, spec.bankTile) <= 12) {
            await depositAll(`${spec.label}-fallback-deposit`);
            await s.bot.closeBank();
        }
        return false;
    };

    const tryCraftInitialDuelingRing = async (
        fireBank: Tile,
        extraOpts: {
            finishAtAlKharidBank?: boolean;
            leaveBankOpen?: boolean;
            allowAlKharidCut?: boolean;
            allowAlKharidUncut?: boolean;
            allowArdyCut?: boolean;
            onShopBuy?: (tick: number) => void;
        } = {},
    ): Promise<boolean> => {
        if (stop() || xpForLevel(targetLevel) - rcXp() < 756 || remainingCap() <= 300) return false;
        if (!pos() || cheb(pos()!, fireBank) > 20) return false;
        const maxRingsByXp = Math.max(1, Math.floor((xpForLevel(targetLevel) - rcXp()) / (26 * 7 * (options.xpRate ?? RUNE_BANK_XP_RATE) * 4)));
        return craftAlKharidDuelingToCastleWars(s, {
            stop,
            travel,
            maxRings: maxRingsByXp,
            allowGoldMine: true,
            storeExtrasAtCastleWars: !extraOpts.finishAtAlKharidBank,
            finishAtAlKharidBank: extraOpts.finishAtAlKharidBank,
            leaveBankOpen: extraOpts.leaveBankOpen,
            reserveCutDiamonds: targetLevel >= 99 ? 1 : 0,
            allowAlKharidCut: extraOpts.allowAlKharidCut,
            allowAlKharidUncut: extraOpts.allowAlKharidUncut,
            allowArdyCut: extraOpts.allowArdyCut,
            onShopBuy: extraOpts.onShopBuy,
            bankItems: bankItemsNow(),
        });
    };

    let pass1ShopBuyTick = -1;
    let peek1Done = false;
    let peek35kDone = false;
    let peek40kDone = false;
    let pass2Done = false;
    let restockStock: { cut: boolean; uncut: boolean } | null = null;
    const currentRestockStock = (): { cut: boolean; uncut: boolean } | null => restockStock;

    const rubRingToCastleWars = async (): Promise<boolean> => {
        const cwTele = () => {
            const p = pos();
            return !!p && p.level === CASTLE_WARS_TELE_AT.level && Math.max(Math.abs(p.worldX - CASTLE_WARS_TELE_AT.x), Math.abs(p.worldZ - CASTLE_WARS_TELE_AT.z)) <= 12;
        };
        for (let attempt = 0; attempt < 2 && !cwTele() && !stop(); attempt++) {
            const ring = RING_OF_DUELING_IDS.map(id => s.sdk.getInventory().find(i => i.id === id)).find(Boolean);
            if (!ring) break;
            if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.interface?.isOpen || s.sdk.getState()?.modalOpen) {
                await s.bot.dismissBlockingUI();
            }
            const rubOp = ring.optionsWithIndex?.find(o => /rub/i.test(o.text))?.opIndex ?? 4;
            if (typeof s.direct === 'function') {
                await s.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: rubOp, reason: 'SDK' });
            } else if (typeof s.sdk.sendUseItem === 'function') {
                await s.sdk.sendUseItem(ring.slot, rubOp);
            } else {
                break;
            }
            const ready = await waitUntil(
                s,
                () => stop() || (!!s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.dialog?.isWaiting && s.sdk.getState()!.dialog.options.some(o => /Castle Wars Arena/i.test(o.text))),
                { timeoutTicks: 6 },
            );
            if (!ready || stop()) continue;
            await s.sdk.clickDialogByText(/^Castle Wars Arena\.?$/i);
            await waitUntil(s, () => stop() || cwTele(), { timeoutTicks: 10 });
        }
        return cwTele();
    };

    if (rcLevel() >= targetLevel) {
        return {
            ok: false,
            level: rcLevel(),
            xp: 0,
            mined: 0,
            consumed: 0,
            crafted: 0,
            trips: 0,
            failure: `refused: already at Runecraft ${rcLevel()} (target ${targetLevel})`,
        };
    }

    const startXp = rcXp();
    let totalMined = 0;
    let totalConsumed = 0;
    let totalCrafted = 0;
    let totalTrips = 0;
    const siteOverride = options.site ?? (process.env.ESSENCE_SITE ? parseEssenceSite(process.env.ESSENCE_SITE) : undefined);

    try {
    // A start inside the Air or Fire altar crafts the held essence and leaves by the portal before any travel.
    const startAltar = (['fire', 'air'] as const).find(n => insideRuneAltar(ALL_ALTARS_BY_NAME.get(n)!, pos()));
    if (startAltar && invCount(ESSENCE) > 0 && !stop()) {
        const held = invCount(ESSENCE);
        const resumeRes = await craft(s, startAltar === 'air' ? airLevel : targetLevel, {
            altar: startAltar,
            essenceTarget: held,
            cap: remainingCap(),
            stop,
            deps: deps.runecraftDeps,
        });
        totalConsumed += resumeRes.consumed;
        totalCrafted += resumeRes.crafted;
        totalTrips += resumeRes.trips;
        console.log('STRICT_FIRE_ALTAR_RESUME ' + JSON.stringify({ altar: startAltar, held, ok: resumeRes.ok, consumed: resumeRes.consumed, failure: 'failure' in resumeRes ? resumeRes.failure : undefined }));
        check('altar-resume');
    }
    if (!bankSeen && !s.bankObservation?.()) {
        const near = nearestKnownBank(pos());
        const siteBank = ESSENCE_SITES[siteOverride ?? (magicLevel() >= ESSENCE_SITES.distentor.minMagic ? 'distentor' : 'aubury')].bank;
        const siteTile: Tile = { x: siteBank.x, z: siteBank.z, level: 0 };
        // The row mines all its essence before the Air phase, so at the Fire unlock the Fire bank is the usual restart bank.
        const fireBank = nearestBankForAltar('fire');
        const p0 = pos();
        const targetBank: Tile = near && p0 && cheb(p0, near) <= 30
            ? near
            : p0 && rcLevel() >= airLevel && cheb(p0, fireBank) < cheb(p0, siteTile)
                ? fireBank
                : siteTile;
        if (pos() && cheb(pos()!, targetBank) > 12) {
            const tr = await travel(s, targetBank);
            if (!tr.ok) throw Error(`route refusal initial bank: ${tr.detail ?? 'walk failed'}`);
        }
        await openBankChecked('initial-observe');
        await s.bot.closeBank();
    }

    for (let round = 0; round < 5 && rcLevel() < targetLevel && !stop(); round++) {
        const ownedEssence = invCount(ESSENCE) + bankCount(ESSENCE);
        const plan = planStrictFireEssence({
            rcXp: rcXp(),
            targetLevel,
            ownedEssence,
            magicLevel: magicLevel(),
            xpRate: options.xpRate,
            siteOverride,
        });
        console.log('STRICT_FIRE_PLAN ' + JSON.stringify({ round, rcLevel: rcLevel(), rcXp: rcXp(), ownedEssence, ...plan }));

        if (plan.mineNeeded > 0) {
            const essSiteBank = ESSENCE_SITES[plan.site].bank;
            const essBank: Tile = { x: essSiteBank.x, z: essSiteBank.z, level: 0 };
            // Pre-mining Pass 1: craft Rings of Dueling BEFORE ~25k ticks of Distentor essence mining so gem shops
            // (35k cut / 40k uncut) tick down during mining, unlocking Pass 2 mid-run for +2..+3 extra rings!
            const hasRingPreMine = RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0);
            const nearPreMineBank = nearestKnownBank(pos());
            if (
                plan.mineNeeded >= 1000
                && !hasRingPreMine
                && process.env.FIRE_DUELING !== '0'
                && xpForLevel(targetLevel) - rcXp() >= 756
                && nearPreMineBank
                && pos()
                && cheb(pos()!, nearPreMineBank) <= 20
                && plan.site === 'distentor'
                && magicLevel() >= 58
                && questFlags(s.client)?.some(q => q.name === 'Watch Tower' && q.state === 'complete') === true
            ) {
                const canShopPre = typeof s.bot?.openShop === 'function' && typeof s.bot?.buyFromShop === 'function' && typeof s.bot?.closeShop === 'function';
                const prePlan = planDuelingPrep({
                    bankItems: bankItemsNow(),
                    miningLevel: s.sdk.getSkill('Mining')?.baseLevel ?? 1,
                    smithingLevel: s.sdk.getSkill('Smithing')?.baseLevel ?? 1,
                    combatLevel: s.sdk.getState()?.player?.combatLevel ?? 3,
                    magicLevel: magicLevel(),
                    craftingLevel: s.sdk.getSkill('Crafting')?.baseLevel ?? 1,
                    canArdyTele: canCastArdougneTeleport(s),
                    canShop: canShopPre,
                    canSellDiamond: canShopPre && typeof s.bot?.sellToShop === 'function',
                    canClickComponent: typeof s.direct === 'function' || typeof s.sdk.sendClickComponent === 'function',
                    allowGoldMine: typeof s.sdk.sendInteractLoc === 'function',
                    maxRings: Math.max(1, Math.floor((xpForLevel(targetLevel) - rcXp()) / (26 * 7 * (options.xpRate ?? RUNE_BANK_XP_RATE) * 4))),
                    reserveCutDiamonds: targetLevel >= 99 ? 1 : 0,
                });
                if (
                    prePlan?.useArdyRoute
                    && bankCount(LAW_RUNE) >= prePlan.lawRunes + 2
                    && bankCount(EARTH_RUNE) >= prePlan.earthRunes + 2
                ) {
                    await tryCraftInitialDuelingRing(nearPreMineBank, {
                        finishAtAlKharidBank: true,
                        leaveBankOpen: true,
                        onShopBuy: t => { if (pass1ShopBuyTick < 0) pass1ShopBuyTick = t; },
                    }).catch(() => false);
                }
            }
            const nearBeforeMine = nearestKnownBank(pos());
            const canWatchtower = plan.site === 'distentor'
                && !!pos()
                && cheb(pos()!, essBank) > 80
                && magicLevel() >= 58
                && bankCount(LAW_RUNE) >= 2
                && bankCount(EARTH_RUNE) >= 2
                && questFlags(s.client)?.some(q => q.name === 'Watch Tower' && q.state === 'complete') === true;

            const weapon = (s.sdk.getState()?.equipment ?? []).find(e => e.slot === 3);
            if (weapon && !(MINING_PICKAXES_DESC as readonly number[]).includes(weapon.id)) {
                await s.bot.unequipItem(weapon).catch(() => undefined);
            }
            if (s.sdk.getInventory().length > 0) {
                const near = nearestKnownBank(pos());
                if (near && pos() && cheb(pos()!, near) > 12) {
                    const tr = await travel(s, near);
                    if (!tr.ok) throw Error(`route refusal pack-deposit: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('pre-mine-deposit');
                if (canWatchtower) {
                    await tryBankedTeleport({
                        label: 'watchtower',
                        spellComponent: 'magic:watchtower_teleport',
                        minMagic: 58,
                        runes: [{ id: LAW_RUNE, amount: 2 }, { id: EARTH_RUNE, amount: 2 }],
                        landed: p => p.level === 2 && Math.floor(p.worldX / 64) === 45 && Math.floor(p.worldZ / 64) === 73,
                        bankTile: near ?? undefined,
                    });
                }
                if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            } else if (canWatchtower && nearBeforeMine && pos() && cheb(pos()!, nearBeforeMine) <= 12) {
                await tryBankedTeleport({
                    label: 'watchtower',
                    spellComponent: 'magic:watchtower_teleport',
                    minMagic: 58,
                    runes: [{ id: LAW_RUNE, amount: 2 }, { id: EARTH_RUNE, amount: 2 }],
                    landed: p => p.level === 2 && Math.floor(p.worldX / 64) === 45 && Math.floor(p.worldZ / 64) === 73,
                    bankTile: nearBeforeMine,
                });
            }
            if (pos() && cheb(pos()!, essBank) > 20) {
                const tr = await travel(s, essBank);
                if (!tr.ok) throw Error(`route refusal essence bank (${plan.site}): ${tr.detail ?? 'walk failed'}`);
            }

            let essBanked = 0;
            let failStreak = 0;
            while (essBanked < plan.mineNeeded && !stop()) {
                const rem = plan.mineNeeded - essBanked;
                const fullTrips = Math.floor(rem / 28);
                const maxTrips = Math.max(1, fullTrips);
                const bankAt = fullTrips > 0 ? 28 : rem;
                const res = await gather(s, {
                    cap: Math.min(remainingCap(), maxTrips * 400 + 1000),
                    bankAt,
                    maxTrips,
                    allowShopUpgrade: false,
                    site: plan.site,
                    stop,
                });
                totalMined += res.totalMined;
                essBanked += res.totalBanked;
                console.log('STRICT_FIRE_ESSENCE_BATCH ' + JSON.stringify({ round, site: plan.site, essBanked, mineNeeded: plan.mineNeeded, totalMined: res.totalMined, totalBanked: res.totalBanked, trips: res.trips, ok: res.ok, failure: res.failure }));
                if (res.ok && res.totalBanked > 0) {
                    failStreak = 0;
                    continue;
                }
                failStreak++;
                if (failStreak >= 5 || !res.failure || /Quest required|Magic \d+ required|no eligible owned native pickaxe/i.test(res.failure)) {
                    throw Error(res.failure || `strict fire essence gather failed (${failStreak}x)`);
                }
            }

            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
            await unequipAll('post-mine-unequip');
            if (s.sdk.getInventory().length > 0) {
                if (pos() && cheb(pos()!, essBank) > 12) {
                    const tr = await travel(s, essBank);
                    if (!tr.ok) throw Error(`route refusal post-mine bank: ${tr.detail ?? 'walk failed'}`);
                }
                await depositAll('post-mine-deposit');
            }
            const teleportLumbridgeFrom = (bankTile: Tile) => tryBankedTeleport({
                label: 'lumbridge',
                spellComponent: 'magic:lumbridge_teleport',
                minMagic: 31,
                // Carry 10gp toll fare so goTo crosses Al Kharid gate (3267,3226) instead of detouring 182 tiles north.
                runes: [
                    { id: LAW_RUNE, amount: 1 },
                    { id: EARTH_RUNE, amount: 1 },
                    { id: AIR_RUNE, amount: 3 },
                    ...(bankCount(COINS_ID) >= 10 ? [{ id: COINS_ID, amount: 10 }] : []),
                ],
                landed: p => p.level === 0 && Math.max(Math.abs(p.worldX - LUMBRIDGE_TELE_AT.x), Math.abs(p.worldZ - LUMBRIDGE_TELE_AT.z)) <= 10,
                bankTile,
            });
            const nextAirBank = rcLevel() < airLevel ? nearestBankForAltar('air') : undefined;
            const bankedRingId = RING_OF_DUELING_IDS.find(id => bankCount(id) > 0);
            const hasRingNow = bankedRingId !== undefined || RING_OF_DUELING_IDS.some(id => invCount(id) > 0);
            const nextFireBank = !nextAirBank && rcLevel() < targetLevel && !hasRingNow ? nearestBankForAltar('fire') : undefined;
            // Direct Yanille -> Falador Tele -> Air Altar -> Castle Wars transition when Pass 1 already banked Rings of Dueling:
            // skips both Falador East Bank visits (~-67t) and enters Castle Wars directly with Air runes ready to deposit.
            let didDirectAirToCw = false;
            if (
                nextAirBank
                && bankedRingId !== undefined
                && plan.airEssence >= 1
                && plan.airEssence <= 23
                && pos()
                && cheb(pos()!, essBank) <= 12
                && magicLevel() >= 37
                && bankCount(AIR_TALISMAN_ID) >= 1
                && bankCount(ESSENCE) >= plan.airEssence
                && bankCount(LAW_RUNE) >= 1
                && bankCount(WATER_RUNE) >= 1
                && bankCount(AIR_RUNE) >= 3
                && (typeof s.direct === 'function' || typeof s.sdk.sendClickComponent === 'function')
                && typeof s.sdk.clickDialogByText === 'function'
            ) {
                if (!s.sdk.getState()?.bank?.isOpen) await openBankChecked('direct-air-bank');
                const directReqs = [
                    { id: AIR_TALISMAN_ID, amount: 1 },
                    { id: bankedRingId, amount: 1 },
                    { id: LAW_RUNE, amount: 1 },
                    { id: WATER_RUNE, amount: 1 },
                    { id: AIR_RUNE, amount: 3 },
                    { id: ESSENCE, amount: plan.airEssence },
                ];
                const liveBank = s.sdk.getState()?.bank?.items ?? [];
                const canDirect = s.sdk.getInventory().length === 0
                    && directReqs.every(r => liveBank.some(i => i.id === r.id && i.count >= r.amount));
                if (canDirect) {
                    const withdrewDirect = await withdrawExactItems(directReqs);
                    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
                    await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 6 });
                    if (withdrewDirect && !stop()) {
                        const clicked = await clickSpellComponent('magic:falador_teleport');
                        const atFally = clicked && await waitUntil(
                            s,
                            () => stop() || (!!pos() && pos()!.level === 0 && Math.max(Math.abs(pos()!.worldX - FALADOR_TELE_AT.x), Math.abs(pos()!.worldZ - FALADOR_TELE_AT.z)) <= 10),
                            { timeoutTicks: 10 },
                        );
                        if (atFally && !stop()) {
                            const airAltar = ALL_ALTARS_BY_NAME.get('air')!;
                            const trAir = await travel(s, runeAltarStaging(airAltar));
                            if (trAir.ok && !stop()) {
                                try {
                                    await enterAirAltar(s, stop);
                                    const airCrafted = await craftAirRunes(s, stop);
                                    totalConsumed += airCrafted.consumed;
                                    totalCrafted += airCrafted.runes;
                                    totalTrips += 1;
                                    await waitTicks(s, RUNECRAFT_CRAFT_DELAY_TICKS);
                                    const cwArrived = await rubRingToCastleWars();
                                    didDirectAirToCw = rcLevel() >= airLevel;
                                    console.log('STRICT_FIRE_DIRECT_AIR ' + JSON.stringify({
                                        consumed: airCrafted.consumed,
                                        crafted: airCrafted.runes,
                                        rcLevel: rcLevel(),
                                        cwArrived,
                                    }));
                                } catch {
                                    // Fall through to standard Air phase fallback.
                                }
                            }
                        }
                    }
                }
            }
            if (!didDirectAirToCw && nextAirBank && pos() && cheb(pos()!, nextAirBank) > 80) {
                await tryBankedTeleport({
                    label: 'falador',
                    spellComponent: 'magic:falador_teleport',
                    minMagic: 37,
                    runes: [{ id: LAW_RUNE, amount: 1 }, { id: WATER_RUNE, amount: 1 }, { id: AIR_RUNE, amount: 3 }],
                    landed: p => p.level === 0 && Math.max(Math.abs(p.worldX - FALADOR_TELE_AT.x), Math.abs(p.worldZ - FALADOR_TELE_AT.z)) <= 10,
                    bankTile: essBank,
                });
            } else if (!didDirectAirToCw && nextFireBank && pos() && cheb(pos()!, nextFireBank) > 80) {
                await teleportLumbridgeFrom(essBank);
            }
            if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        }

        if (rcLevel() < airLevel && !stop()) {
            const airBank = nearestBankForAltar('air');
            if (pos() && cheb(pos()!, airBank) > 80) {
                const tr = await travel(s, airBank);
                if (!tr.ok) throw Error(`route refusal air bank: ${tr.detail ?? 'walk failed'}`);
            }
            const airRes = await craft(s, airLevel, {
                altar: 'air',
                essenceTarget: plan.airEssence,
                cap: remainingCap(),
                stop,
                deps: deps.runecraftDeps,
            });
            totalConsumed += airRes.consumed;
            totalCrafted += airRes.crafted;
            totalTrips += airRes.trips;
            if (!airRes.ok && rcLevel() < airLevel) {
                throw Error('failure' in airRes && airRes.failure ? String(airRes.failure) : 'strict fire air phase failed');
            }
        }

        if (rcLevel() < targetLevel && !stop()) {
            const hasRing = RING_OF_DUELING_IDS.some(id => bankCount(id) > 0 || invCount(id) > 0);
            const fireBank = nearestBankForAltar('fire');
            const airBank = nearestBankForAltar('air');
            const canShop = typeof s.bot?.openShop === 'function' && typeof s.bot?.buyFromShop === 'function' && typeof s.bot?.closeShop === 'function';
            const passRestock = currentRestockStock();
            const duelingPlan0 = !hasRing
                && process.env.FIRE_DUELING !== '0'
                && xpForLevel(targetLevel) - rcXp() >= 756
                ? planDuelingPrep({
                    bankItems: bankItemsNow(),
                    miningLevel: s.sdk.getSkill('Mining')?.baseLevel ?? 1,
                    smithingLevel: s.sdk.getSkill('Smithing')?.baseLevel ?? 1,
                    combatLevel: s.sdk.getState()?.player?.combatLevel ?? 3,
                    magicLevel: magicLevel(),
                    craftingLevel: s.sdk.getSkill('Crafting')?.baseLevel ?? 1,
                    canArdyTele: canCastArdougneTeleport(s),
                    canShop,
                    canSellDiamond: canShop && typeof s.bot?.sellToShop === 'function',
                    canClickComponent: typeof s.direct === 'function' || typeof s.sdk.sendClickComponent === 'function',
                    allowGoldMine: typeof s.sdk.sendInteractLoc === 'function',
                    maxRings: Math.max(1, Math.floor((xpForLevel(targetLevel) - rcXp()) / (26 * 7 * (options.xpRate ?? RUNE_BANK_XP_RATE) * 4))),
                    reserveCutDiamonds: targetLevel >= 99 ? 1 : 0,
                    ...(passRestock ? { allowAlKharidCut: passRestock.cut, allowAlKharidUncut: passRestock.uncut, allowArdyCut: passRestock.cut } : {}),
                })
                : null;
            const wantsDuelingPrep = duelingPlan0 !== null;
            const nearAirBank = !!pos() && cheb(pos()!, airBank) <= 12;
            let craftedDirectFromAirBank = false;
            if (wantsDuelingPrep && duelingPlan0.useArdyRoute && nearAirBank && !passRestock) {
                craftedDirectFromAirBank = await tryCraftInitialDuelingRing(airBank, {
                    onShopBuy: t => { if (pass1ShopBuyTick < 0) pass1ShopBuyTick = t; },
                }).catch(() => false);
            }
            if (!hasRing && !craftedDirectFromAirBank && pos() && cheb(pos()!, fireBank) > 80 && cheb(pos()!, airBank) <= 12) {
                await tryBankedTeleport({
                    label: 'lumbridge',
                    spellComponent: 'magic:lumbridge_teleport',
                    minMagic: 31,
                    // Carry 10gp toll fare so goTo crosses Al Kharid gate (3267,3226) instead of detouring 182 tiles north.
                    runes: [
                        { id: LAW_RUNE, amount: 1 },
                        { id: EARTH_RUNE, amount: 1 },
                        { id: AIR_RUNE, amount: 3 },
                        ...(bankCount(COINS_ID) >= 10 ? [{ id: COINS_ID, amount: 10 }] : []),
                    ],
                    landed: p => p.level === 0 && Math.max(Math.abs(p.worldX - LUMBRIDGE_TELE_AT.x), Math.abs(p.worldZ - LUMBRIDGE_TELE_AT.z)) <= 10,
                    bankTile: airBank,
                });
            }
            if (!hasRing && !craftedDirectFromAirBank && pos() && cheb(pos()!, fireBank) > (wantsDuelingPrep ? 12 : 80)) {
                const tr = await travel(s, fireBank);
                if (!tr.ok) throw Error(`route refusal fire bank: ${tr.detail ?? 'walk failed'}`);
            }
            if (wantsDuelingPrep && !craftedDirectFromAirBank && pos() && cheb(pos()!, fireBank) <= 20) {
                const pass2Stock = currentRestockStock();
                restockStock = null;
                const craftedOk = await tryCraftInitialDuelingRing(fireBank, {
                    ...(pass2Stock ? { allowAlKharidCut: pass2Stock.cut, allowAlKharidUncut: pass2Stock.uncut, allowArdyCut: pass2Stock.cut } : {}),
                    onShopBuy: t => { if (pass1ShopBuyTick < 0) pass1ShopBuyTick = t; },
                }).catch(() => false);
                if (pass2Stock && craftedOk) pass2Done = true;
            }
            const onFireWalkReturn = canShop && pass1ShopBuyTick >= 0 && !pass2Done
                ? async ({ bankEssence, tick }: { bankEssence: number; tick: number }): Promise<boolean> => {
                    const spareCosmics = bankCount(COSMIC_RUNE);
                    const phase = decideDuelingRestockPeek({
                        pass1ShopBuyTick,
                        currentTick: tick,
                        bankEssence,
                        spareCosmics,
                        peek1Done,
                        peek35kDone,
                        peek40kDone,
                        pass2Done,
                    });
                    if (phase === 'none') return false;
                    if (phase === 'peek-post-rings') peek1Done = true;
                    else if (phase === 'peek-35k') peek35kDone = true;
                    else if (phase === 'peek-40k') peek40kDone = true;
                    const trPeek = await travel(s, AL_KHARID_GEM_TRADER);
                    if (!trPeek.ok || stop()) return false;
                    const opened = await s.bot.openShop(/^gem trader$/i).catch(() => ({ success: false }));
                    if (!opened.success || stop()) return false;
                    let cutStock = 0;
                    let uncutStock = 0;
                    try {
                        const shopItems = s.sdk.getState()?.shop?.shopItems ?? [];
                        cutStock = shopItems.find(i => i.id === CUT_EMERALD_ID)?.count ?? 0;
                        uncutStock = shopItems.find(i => i.id === UNCUT_EMERALD_ID)?.count ?? 0;
                    } finally {
                        if (s.sdk.getState()?.shop?.isOpen) await s.bot.closeShop().catch(() => undefined);
                    }
                    const elapsed = tick - pass1ShopBuyTick;
                    const trigger = shouldTriggerRestockPass2({
                        cutStock,
                        uncutStock,
                        spareCosmics,
                        canArdyTele: canCastArdougneTeleport(s),
                        hasChisel: bankCount(CHISEL_ID) >= 1,
                        bankEssence,
                        elapsed,
                    });
                    console.log('DUELING_RESTOCK_PEEK ' + JSON.stringify({ phase, tick, elapsed, bankEssence, spareCosmics, cutStock, uncutStock, trigger }));
                    if (trigger) {
                        restockStock = { cut: cutStock >= 1, uncut: uncutStock >= 1 };
                        return true;
                    }
                    return false;
                }
                : undefined;
            const fireRes = await craft(s, targetLevel, {
                altar: 'fire',
                finishAtAltar: options.finishAtAltar,
                cap: remainingCap(),
                stop,
                onFireWalkReturn,
                deps: deps.runecraftDeps,
            });
            totalConsumed += fireRes.consumed;
            totalCrafted += fireRes.crafted;
            totalTrips += fireRes.trips;
            if ('pausedForRestock' in fireRes && fireRes.pausedForRestock && currentRestockStock() && !stop() && rcLevel() < targetLevel) {
                continue;
            }
            if (!fireRes.ok && (rcLevel() < targetLevel || options.finishAtAltar)) {
                const msg = 'failure' in fireRes && fireRes.failure ? String(fireRes.failure) : 'strict fire craft phase failed';
                if (/needs\d+ essence|shortage/i.test(msg)) continue;
                throw Error(msg);
            }
        }
    }
    } finally {
        offBankWatch();
    }

    const levelNow = rcLevel();
    const xpGained = rcXp() - startXp;
    const ok = levelNow >= targetLevel && !stop();
    const result = {
        ok,
        level: levelNow,
        xp: xpGained,
        mined: totalMined,
        consumed: totalConsumed,
        crafted: totalCrafted,
        trips: totalTrips,
        ticks: s.tick() - start,
        airRemaining: invCount(AIR),
        fireRemaining: invCount(FIRE_RUNE_ID),
        ...(ok ? {} : { failure: stopReason() ?? `Runecraft ${levelNow} below target ${targetLevel}` }),
    };
    console.log('STRICT_FIRE_RESULT ' + JSON.stringify(result));
    return result;
}
