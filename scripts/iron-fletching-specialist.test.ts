import { describe, expect, test } from 'bun:test';
import { levelForXp, xpForLevel } from '../packages/core/src/xp-curve';
import { RELOG_PENALTY_TICKS } from '../packages/core/src/relog-cost';
import {
    AEMAD_IRON_AXE,
    BOARD_PLANK_IDS,
    CATHERBY_NORMAL_TREES,
    DEFAULT_ROUTE_CONFIG,
    DISEMBARK_PLANK_IDS,
    GERRANT_FEATHER,
    HICKTON_SHOP,
    HICKTON_TIERS,
    KNIGHT_MIN_FOOD_ITEMS,
    NO_PROGRESS_LIMIT_TICKS,
    OBJ,
    SPOTS,
    STALL_CLUTTER_IDS,
    TICK_MS,
    TickAheadDispatcher,
    USER_EVENT_CAP,
    XP_99,
    assertNotWilderness,
    bankItemsToWithdraw,
    bestFoodSlot,
    buildHicktonShopQueue,
    buildKnightGatherConfig,
    checkProgress,
    chooseNextCatherbyTree,
    chooseThievingAction,
    countFoodBites,
    countKnightFoodItems,
    createEarnCoinsWatchdog,
    determinePhase,
    eatThresholdFor,
    estimateRemainingNeeds,
    heldSellableArrowsFloorValue,
    isInWilderness,
    isLegalIronmanShopBuy,
    legalIronmanBuyableStock,
    nearestBank,
    needsEat,
    onEastMainland,
    onKaramja,
    parseIronFletchingArgs,
    parseRelogCount,
    pickExitGangplank,
    planArrowAttachBurst,
    planChopTick,
    planGerrantBuy,
    planHicktonVisit,
    planShopTickBurst,
    runIronFletchingSpecialist,
    selectThievingTier,
    shopBuyCost,
    shopBuyPrice,
    shopClickSteps,
    shopSellPrice,
    shopSellRevenue,
    shouldRelogForStun,
    slotsToFreeForSpace,
    stepEarnCoinsWatchdog,
    type AccountSnapshot,
    type InvItem,
    type PlannedPacket,
    type ProgressTrackerState,
    type RuntimeDeps,
} from './iron-fletching-specialist';

function makeSnap(over: Partial<AccountSnapshot> = {}): AccountSnapshot {
    return {
        x: SPOTS.LUMBRIDGE_SPAWN.x,
        z: SPOTS.LUMBRIDGE_SPAWN.z,
        level: 0,
        onTutorial: false,
        hp: 10,
        maxHp: 10,
        inCombat: false,
        fletchingXp: 0,
        fletchingLevel: 1,
        thievingXp: 0,
        thievingLevel: 1,
        woodcuttingXp: 0,
        woodcuttingLevel: 1,
        inv: [],
        worn: [],
        bank: [],
        ...over,
    };
}

describe('exact server shop pricing & Iron Man legality', () => {
    test('Gerrant feathers (cost 2, base 1000, mult 1000, delta 10)', () => {
        expect(shopBuyPrice(2, 1000, 1000, 1000, 10)).toBe(2);
        expect(shopBuyPrice(2, 1000, 950, 1000, 10)).toBe(3);
        expect(shopBuyPrice(2, 1000, 900, 1000, 10)).toBe(4);
        // 50 @ 2 gp + 50 @ 3 gp + 50 @ 4 gp = 450 gp (3.00 gp/feather)
        expect(shopBuyCost(2, 1000, 1000, 150, 1000, 10)).toBe(450);
    });

    test('Hickton arrowhead buy & base-stock-0 arrow sell prices', () => {
        // Steel tip cost 6, base 600: units 0..16 cost 6 gp, unit 17 costs 7 gp -> first 10 = 60 gp
        expect(shopBuyCost(6, 600, 600, 10, HICKTON_SHOP.sellMult, HICKTON_SHOP.delta)).toBe(60);
        // Mithril tip cost 16, base 400: 16,16,16,16,16,16,16,17,17,17 = 163 gp
        expect(shopBuyCost(16, 400, 400, 10, HICKTON_SHOP.sellMult, HICKTON_SHOP.delta)).toBe(163);
        // Adamant tip cost 40, base 200: 40,40,40,41,41,42,42,42,43,43 = 414 gp
        expect(shopBuyCost(40, 200, 200, 10, HICKTON_SHOP.sellMult, HICKTON_SHOP.delta)).toBe(414);
        // Hickton arrow sell (base stock 0, buyMult 500, delta 10): first unit = 50%, stock >= 40 = 10% floor
        expect(shopSellPrice(12, 0, 0, 500, 10)).toBe(6);
        expect(shopSellPrice(12, 0, 40, 500, 10)).toBe(1);
        expect(shopSellPrice(32, 0, 40, 500, 10)).toBe(3);
        expect(shopSellPrice(80, 0, 40, 500, 10)).toBe(8);
        expect(shopSellPrice(400, 0, 0, 500, 10)).toBe(200);
        expect(shopSellPrice(400, 0, 40, 500, 10)).toBe(40);
        expect(shopSellRevenue(80, 0, 0, 10, 500, 10)).toBe(360);
    });

    test('Iron Man shop legality refuses baseStock=0, empty, and overstocked shelves', () => {
        expect(isLegalIronmanShopBuy(600, 600)).toBe(true);
        expect(isLegalIronmanShopBuy(1, 600)).toBe(true);
        expect(isLegalIronmanShopBuy(0, 600)).toBe(false);
        expect(isLegalIronmanShopBuy(601, 600)).toBe(false); // overstocked -> cheaper than normalPrice!
        expect(isLegalIronmanShopBuy(10, 0)).toBe(false);   // baseStock=0 -> player-sold unstocked item!
        expect(legalIronmanBuyableStock(605, 600)).toBe(0);
        expect(legalIronmanBuyableStock(420, 600)).toBe(420);
        expect(shopClickSteps(27)).toEqual([10, 10, 5, 1, 1]);
        expect(shopClickSteps(0)).toEqual([]);
    });
});

describe('safety guards (wilderness, eating, 200-tick watchdog)', () => {
    test('Wilderness tiles are always forbidden while route towns are allowed', () => {
        expect(isInWilderness(3038, 3855)).toBe(true); // Lava Maze
        expect(isInWilderness(3090, 3520)).toBe(true); // Wilderness ditch edge
        expect(isInWilderness(3090, 9950)).toBe(true); // Edgeville Wilderness dungeon
        expect(() => assertNotWilderness(3038, 3855, 'lava maze')).toThrow(/Wilderness forbidden/);
        expect(() => assertNotWilderness(SPOTS.LUMBRIDGE_SPAWN.x, SPOTS.LUMBRIDGE_SPAWN.z, 'lumbridge')).not.toThrow();
        expect(() => assertNotWilderness(SPOTS.ARDY_KNIGHTS.x, SPOTS.ARDY_KNIGHTS.z, 'ardy')).not.toThrow();
        expect(() => assertNotWilderness(SPOTS.GERRANT.x, SPOTS.GERRANT.z, 'gerrant')).not.toThrow();
        expect(() => assertNotWilderness(SPOTS.HICKTON.x, SPOTS.HICKTON.z, 'hickton')).not.toThrow();
    });

    test('eats strictly before a hit can kill on 10 HP and low maxHp', () => {
        expect(eatThresholdFor(3, 10)).toBe(5); // Ardougne Knight maxHit 3 -> eat at <=5 HP
        expect(eatThresholdFor(1, 10)).toBe(4); // Man maxHit 1 -> eat at <=4 HP
        expect(eatThresholdFor(4, 5)).toBe(4);  // clamped strictly below maxHp
        expect(needsEat(5, 10, 3)).toBe(true);
        expect(needsEat(6, 10, 3)).toBe(false);
        expect(shouldRelogForStun(true, false)).toBe(true);
        expect(shouldRelogForStun(true, true)).toBe(false);
        const inv: InvItem[] = [
            { id: OBJ.CAKE, slot: 0, count: 1 },
            { id: OBJ.CAKE_SLICE, slot: 1, count: 1 },
        ];
        expect(countFoodBites(inv)).toBe(4);
        expect(bestFoodSlot(inv)).toBe(1); // eats smallest slice first to free slot
    });

    test('200-tick no-progress watchdog triggers clearly at 200 stalled ticks and resets on progress', () => {
        const tracker: ProgressTrackerState = { lastKey: '', lastProgressTick: 0 };
        const base = {
            phase: 'hickton_loop', fletchingXp: 500_000, thievingXp: 90_000, woodcuttingXp: 10_000,
            coins: 12_000, shafts: 0, feathers: 0, headless: 3000, totalTips: 0, x: 2822, z: 3442, level: 0,
        };
        expect(checkProgress(tracker, base, 100)).toBeNull();
        expect(checkProgress(tracker, base, 299)).toBeNull();
        const err = checkProgress(tracker, base, 300);
        expect(err).not.toBeNull();
        expect(err).toContain(`no progress for ${NO_PROGRESS_LIMIT_TICKS} ticks`);
        expect(err).toContain('phase=hickton_loop');
        // Any real progress resets the stall clock:
        expect(checkProgress(tracker, { ...base, fletchingXp: 501_000 }, 301)).toBeNull();
        expect(checkProgress(tracker, { ...base, fletchingXp: 501_000 }, 500)).toBeNull();
    });
});

describe('state-derived phase machine & crash/relog resume', () => {
    test('full lifecycle progression without saved step number, and zero bounce after Visit 0', () => {
        expect(determinePhase(makeSnap({ onTutorial: true }))).toBe('tutorial');
        expect(determinePhase(makeSnap())).toBe('lumbridge_prep');

        // After Lumbridge prep (knife + 60 gp + Thieving 5) -> earn_coins
        const afterPrep = makeSnap({
            thievingLevel: 5,
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.COINS, slot: 1, count: 60 }, { id: OBJ.BRONZE_AXE, slot: 2, count: 1 }],
        });
        expect(determinePhase(afterPrep)).toBe('earn_coins');

        // After earning needed coins in Ardougne -> buy_axe
        const startNeeds = estimateRemainingNeeds(afterPrep);
        const startCoins = startNeeds.coinsShort + 500;
        const afterCoins = makeSnap({
            x: SPOTS.ARDY_KNIGHTS.x, z: SPOTS.ARDY_KNIGHTS.z, thievingLevel: 85,
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.COINS, slot: 1, count: startCoins }, { id: OBJ.BRONZE_AXE, slot: 2, count: 1 }],
        });
        expect(determinePhase(afterCoins)).toBe('buy_axe');

        // After buying Iron axe -> buy_feathers
        const afterAxe = makeSnap({
            ...afterCoins,
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.COINS, slot: 1, count: startCoins - 72 }, { id: OBJ.IRON_AXE, slot: 2, count: 1 }],
        });
        expect(determinePhase(afterAxe)).toBe('buy_feathers');

        // After buying all feathers and arriving at Hickton -> hickton_visit_0
        const needsAtStart = estimateRemainingNeeds(afterAxe);
        expect(needsAtStart.feathersShort).toBeGreaterThan(5_000);
        const afterFeathers = makeSnap({
            x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z, thievingLevel: 85,
            inv: [
                { id: OBJ.KNIFE, slot: 0, count: 1 },
                { id: OBJ.IRON_AXE, slot: 1, count: 1 },
                { id: OBJ.COINS, slot: 2, count: startCoins - 72 - needsAtStart.estimatedFeatherGp },
                { id: OBJ.FEATHER, slot: 3, count: needsAtStart.feathersShort },
            ],
        });
        expect(estimateRemainingNeeds(afterFeathers).feathersShort).toBe(0);
        expect(determinePhase(afterFeathers)).toBe('hickton_visit_0');

        // Right after Visit 0 buys 250 tips (before chopping shafts): MUST go to chop_shafts, NEVER bounce to buy_feathers!
        const afterVisit0 = makeSnap({
            ...afterFeathers,
            inv: [
                ...afterFeathers.inv.slice(0, 2),
                { id: OBJ.COINS, slot: 2, count: 52_500 },
                { id: OBJ.FEATHER, slot: 3, count: needsAtStart.feathersShort },
                { id: OBJ.BRONZE_TIP, slot: 4, count: 100 },
                { id: OBJ.IRON_TIP, slot: 5, count: 50 },
                { id: OBJ.STEEL_TIP, slot: 6, count: 47 },
                { id: OBJ.MITHRIL_TIP, slot: 7, count: 47 },
                { id: OBJ.RUNE_TIP, slot: 8, count: 6 },
            ],
        });
        expect(estimateRemainingNeeds(afterVisit0).feathersShort).toBe(0);
        expect(determinePhase(afterVisit0)).toBe('chop_shafts');

        // Mid-chop at Catherby trees with partial shafts: stays in chop_shafts
        const midChop = makeSnap({
            ...afterVisit0,
            x: SPOTS.CATHERBY_TREE_HUB.x, z: SPOTS.CATHERBY_TREE_HUB.z,
            fletchingXp: 18_750, fletchingLevel: levelForXp(18_750),
            inv: [...afterVisit0.inv, { id: OBJ.ARROW_SHAFT, slot: 9, count: 1_500 }],
        });
        expect(determinePhase(midChop)).toBe('chop_shafts');

        // Once all shafts are cut -> fletch_held (weave headless + attach Visit 0 tips)
        const chopXp = Math.round(needsAtStart.feathersShort * 12.5);
        const chopDone = makeSnap({
            ...midChop,
            fletchingXp: chopXp, fletchingLevel: levelForXp(chopXp),
            inv: [...afterVisit0.inv, { id: OBJ.ARROW_SHAFT, slot: 9, count: needsAtStart.feathersShort }],
        });
        expect(determinePhase(chopDone)).toBe('fletch_held');

        // Once headless made & Visit 0 tips attached -> hickton_loop
        const inHickton = makeSnap({
            x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
            fletchingXp: 325_000, fletchingLevel: levelForXp(325_000),
            inv: [
                { id: OBJ.COINS, slot: 0, count: 50_000 },
                { id: OBJ.HEADLESS_ARROW, slot: 1, count: 7_700 },
            ],
        });
        expect(determinePhase(inHickton)).toBe('hickton_loop');

        // Done at 99:
        expect(determinePhase(makeSnap({ fletchingXp: XP_99, fletchingLevel: 99 }))).toBe('done');
    });

    test('crash-resume withdraws banked fletching supplies and returns to Ardougne if broke mid-Hickton', () => {
        const banked = makeSnap({
            x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
            fletchingXp: 400_000, fletchingLevel: levelForXp(400_000),
            inv: [{ id: OBJ.BRONZE_AXE, slot: 0, count: 1 }],
            bank: [{ id: OBJ.COINS, count: 30_000 }, { id: OBJ.HEADLESS_ARROW, count: 5_000 }, { id: OBJ.IRON_AXE, count: 1 }],
        });
        expect(bankItemsToWithdraw(banked).map(i => i.id)).toEqual([OBJ.COINS, OBJ.HEADLESS_ARROW, OBJ.IRON_AXE]);
        expect(determinePhase(banked)).toBe('withdraw_bank');
        expect(nearestBank(banked).name).toBe('Catherby');
        expect(nearestBank(SPOTS.LUMBRIDGE_SPAWN).name).toBe('Lumbridge');
        expect(nearestBank(SPOTS.ARDY_KNIGHTS).name).toBe('Ardougne South');

        // Broke mid-Hickton (200 gp, no sellable arrows, still needs 300k XP) -> earn_coins
        const broke = makeSnap({
            x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
            fletchingXp: 650_000, fletchingLevel: levelForXp(650_000),
            inv: [{ id: OBJ.COINS, slot: 0, count: 200 }, { id: OBJ.HEADLESS_ARROW, slot: 1, count: 4_000 }],
        });
        expect(determinePhase(broke)).toBe('earn_coins');

        // Same low coins BUT holding 400 adamant arrows (floor value 3,200 gp!) -> stays in hickton_loop to sell them!
        const sellSaves = makeSnap({
            ...broke,
            inv: [...broke.inv, { id: OBJ.ADAMANT_ARROW, slot: 2, count: 400 }],
        });
        expect(heldSellableArrowsFloorValue(sellSaves.inv)).toBe(3_200);
        expect(determinePhase(sellSaves)).toBe('hickton_loop');
    });

    test('CLI argument parser validates bounds', () => {
        const parsed = parseIronFletchingArgs(['ironfletch1', 'CAP=9500', 'MAX_WALL_MIN=320', 'TARGET_LEVEL=99']);
        expect(parsed.account).toBe('ironfletch1');
        expect(parsed.cfg.capTicks).toBe(9500);
        expect(parsed.cfg.maxWallMs).toBe(320 * 60_000);
        expect(() => parseIronFletchingArgs([])).toThrow(/usage/);
        expect(() => parseIronFletchingArgs(['a', 'MAX_WALL_MIN=400'])).toThrow(/MAX_WALL_MIN/);
    });
});

describe('thieving money decisions (Ardougne stalls & Knights)', () => {
    test('eats before stun can kill, tucks bakery 5..24, restocks cakes, switches to West Knight refuge', () => {
        expect(selectThievingTier(1).name).toBe('man');
        expect(selectThievingTier(25).name).toBe('warrior');
        expect(selectThievingTier(40).name).toBe('guard');
        expect(selectThievingTier(55).name).toBe('knight');

        // Low HP on Knight (maxHit 3 -> threshold 5): eats cake slice
        expect(chooseThievingAction({
            thievingLevel: 60, hp: 5, maxHp: 10, inCombat: false,
            inv: [{ id: OBJ.CAKE_SLICE, slot: 3, count: 1 }], coins: 1000, targetCoins: 75_000,
            marketKnightMissingTicks: 0, atWestKnight: false,
        })).toEqual({ kind: 'eat', slot: 3 });

        // Combat without food -> retreat
        expect(chooseThievingAction({
            thievingLevel: 60, hp: 8, maxHp: 10, inCombat: true,
            inv: [], coins: 1000, targetCoins: 75_000, marketKnightMissingTicks: 0, atWestKnight: false,
        })).toEqual({ kind: 'retreat' });

        // Level 12 -> bakery tuck
        expect(chooseThievingAction({
            thievingLevel: 12, hp: 10, maxHp: 10, inCombat: false,
            inv: [], coins: 100, targetCoins: 75_000, marketKnightMissingTicks: 0, atWestKnight: false,
        })).toEqual({ kind: 'steal_bakery', targetBites: 18 });

        // Level 60 with <4 cake bites -> restock bakery
        expect(chooseThievingAction({
            thievingLevel: 60, hp: 10, maxHp: 10, inCombat: false,
            inv: [{ id: OBJ.CAKE, slot: 0, count: 1 }], coins: 5000, targetCoins: 75_000,
            marketKnightMissingTicks: 0, atWestKnight: false,
        })).toEqual({ kind: 'steal_bakery', targetBites: 12 });

        // Market knights absent for 20 ticks -> move to West Knight refuge
        expect(chooseThievingAction({
            thievingLevel: 70, hp: 10, maxHp: 10, inCombat: false,
            inv: [{ id: OBJ.CAKE, slot: 0, count: 1 }, { id: OBJ.CAKE, slot: 1, count: 1 }],
            coins: 5000, targetCoins: 75_000, marketKnightMissingTicks: 20, atWestKnight: false,
        })).toEqual({ kind: 'move_west_knight' });

        // Goal reached -> done
        expect(chooseThievingAction({
            thievingLevel: 85, hp: 10, maxHp: 10, inCombat: false,
            inv: [], coins: 80_000, targetCoins: 75_000, marketKnightMissingTicks: 0, atWestKnight: false,
        })).toEqual({ kind: 'done' });
    });
});

describe('adaptive live-stock Gerrant & Hickton shop planners', () => {
    test('Gerrant adapts to full, overstocked, rival-drained, tight-wall, and final shelves', () => {
        const full = planGerrantBuy({ curStock: 1000, coins: 30_000, needFeathers: 8000, remainingWallMs: 320 * 60_000 });
        expect(full.buyQty).toBe(150);
        expect(full.expectedGp).toBe(450);
        expect(full.waitAfterTicks).toBe(150);
        expect(full.overstocked).toBe(false);

        // Overstocked (>1000) refused for Iron Man safety:
        const over = planGerrantBuy({ curStock: 1005, coins: 30_000, needFeathers: 8000, remainingWallMs: 320 * 60_000 });
        expect(over.buyQty).toBe(0);
        expect(over.overstocked).toBe(true);

        // Rival drained shelf below 850 (price > 4 gp) -> waits logged out for refill:
        const drained = planGerrantBuy({ curStock: 800, coins: 30_000, needFeathers: 8000, remainingWallMs: 320 * 60_000 });
        expect(drained.buyQty).toBe(0);
        expect(drained.waitAfterTicks).toBe(200);
        expect(drained.reason).toBe('shelf-contested-wait');

        // Tight wall clock stretches batch to 200+ feathers/visit:
        const tight = planGerrantBuy({ curStock: 1000, coins: 30_000, needFeathers: 8000, remainingWallMs: 220 * 60_000 });
        expect(tight.buyQty).toBe(200);

        // Final purchase sets waitAfterTicks = 0:
        const finalBuy = planGerrantBuy({ curStock: 1000, coins: 30_000, needFeathers: 90, remainingWallMs: 300 * 60_000 });
        expect(finalBuy.buyQty).toBe(90);
        expect(finalBuy.waitAfterTicks).toBe(0);
    });

    test('Hickton sells previous arrows, adapts to rival drain & overstock, and finishes <=9,000 ticks & <=6h', () => {
        const fullStock: Record<number, number> = {
            [OBJ.BRONZE_TIP]: 1000, [OBJ.IRON_TIP]: 800, [OBJ.STEEL_TIP]: 600,
            [OBJ.MITHRIL_TIP]: 400, [OBJ.ADAMANT_TIP]: 200, [OBJ.RUNE_TIP]: 100,
            [OBJ.STEEL_ARROW]: 0, [OBJ.MITHRIL_ARROW]: 0, [OBJ.ADAMANT_ARROW]: 0, [OBJ.RUNE_ARROW]: 0,
        };

        // 1. Sells previous finished arrows and refuses overstocked bronze (>1000):
        const overstockedBronze = planHicktonVisit({
            fletchingXp: 350_000,
            coins: 40_000,
            headlessAvailable: 6_000,
            inv: [{ id: OBJ.ADAMANT_ARROW, count: 27 }, { id: OBJ.MITHRIL_ARROW, count: 27 }],
            shopStockById: { ...fullStock, [OBJ.BRONZE_TIP]: 1025 },
            remainingWallMs: 240 * 60_000,
        });
        expect(overstockedBronze.sells.length).toBe(2);
        expect(overstockedBronze.expectedSellGp).toBeGreaterThan(1_000);
        expect(overstockedBronze.buys.some(b => b.tier.name === 'bronze')).toBe(false);

        // 2. Rival drained adamant & mithril to 0 -> Pass 2 shifts smoothly to bronze/iron/steel to hold pace!
        const rivalDrained = planHicktonVisit({
            fletchingXp: 350_000,
            coins: 40_000,
            headlessAvailable: 6_000,
            inv: [],
            shopStockById: { ...fullStock, [OBJ.MITHRIL_TIP]: 0, [OBJ.ADAMANT_TIP]: 0, [OBJ.RUNE_TIP]: 0 },
            remainingWallMs: 220 * 60_000,
        });
        expect(rivalDrained.buys.some(b => b.tier.name === 'mithril' || b.tier.name === 'adamant')).toBe(false);
        expect(rivalDrained.expectedXp).toBeGreaterThan(15_000);

        // 3. Full multi-visit simulation from fresh post-Ardougne state using estimateRemainingNeeds + planGerrantBuy + planHicktonVisit:
        const simInitNeeds = estimateRemainingNeeds(makeSnap({ x: SPOTS.ARDY_KNIGHTS.x, z: SPOTS.ARDY_KNIGHTS.z }));
        const farmedGp = simInitNeeds.coinsShort;
        const targetFeathers = simInitNeeds.feathersShort;
        const logsToChop = Math.ceil(targetFeathers / 15);
        let gerrantStock: number = GERRANT_FEATHER.baseStock;
        let feathersBought = 0;
        let gerrantCoinsSpent = 0;
        let gerrantRelogs = 0;
        let gerrantOnlineTicks = 0;
        let gerrantWaitTicks = 0;
        const startWallMs = DEFAULT_ROUTE_CONFIG.maxWallMs;
        // Online time before Gerrant: Lumbridge + Ardougne Thieving 1->55 + Knights (~farmedGp / 19) + boats:
        const knightTicks = Math.ceil(farmedGp / 19.0);
        const preGerrantBoardTicks = 770 + knightTicks;
        let simWallUsedMs = preGerrantBoardTicks * TICK_MS;
        while (feathersBought < targetFeathers) {
            const p = planGerrantBuy({
                curStock: gerrantStock,
                coins: farmedGp - gerrantCoinsSpent,
                needFeathers: targetFeathers - feathersBought,
                remainingWallMs: Math.max(0, startWallMs - simWallUsedMs),
            });
            expect(p.buyQty).toBeGreaterThan(0);
            feathersBought += p.buyQty;
            gerrantStock -= p.buyQty;
            gerrantCoinsSpent += p.expectedGp;
            gerrantOnlineTicks += 2 + Math.ceil(shopClickSteps(p.buyQty).length / USER_EVENT_CAP);
            if (p.waitAfterTicks > 0) {
                gerrantRelogs++;
                gerrantWaitTicks += p.waitAfterTicks;
                gerrantStock = Math.min(GERRANT_FEATHER.baseStock, gerrantStock + p.waitAfterTicks);
                simWallUsedMs += (p.waitAfterTicks + 4) * TICK_MS;
            }
        }

        // Simulate Hickton Visit 0 + Catherby log chop + Headless weaving + Hickton loop to 99:
        const stock: Record<number, number> = { ...fullStock };
        const restockRem: Record<number, number> = {};
        for (const t of HICKTON_TIERS) restockRem[t.tipId] = 0;
        const decayRem: Record<number, number> = {};
        for (const t of HICKTON_TIERS) decayRem[t.arrowId] = 0;

        const advanceShop = (ticks: number) => {
            for (const t of HICKTON_TIERS) {
                if ((stock[t.tipId] ?? 0) < t.baseStock) {
                    const tot = (restockRem[t.tipId] ?? 0) + ticks;
                    const add = Math.floor(tot / t.restockTicks);
                    stock[t.tipId] = Math.min(t.baseStock, (stock[t.tipId] ?? 0) + add);
                    restockRem[t.tipId] = stock[t.tipId] === t.baseStock ? 0 : tot % t.restockTicks;
                }
                if (t.sellAtHickton && (stock[t.arrowId] ?? 0) > 0) {
                    const tot = (decayRem[t.arrowId] ?? 0) + ticks;
                    const sub = Math.floor(tot / t.arrowDecayTicks);
                    stock[t.arrowId] = Math.max(0, (stock[t.arrowId] ?? 0) - sub);
                    decayRem[t.arrowId] = stock[t.arrowId] === 0 ? 0 : tot % t.arrowDecayTicks;
                }
            }
        };

        let xp = 0;
        let coins = farmedGp - gerrantCoinsSpent - 72 - 120;
        let headless = 0;
        const heldArrows: Record<number, number> = {};
        let hicktonVisits = 0;
        let hicktonRelogs = 0;
        let hicktonOnlineTicks = 0;
        let hicktonWaitTicks = 0;

        // Visit 0 before chop:
        const v0 = planHicktonVisit({
            fletchingXp: 0, coins, headlessAvailable: 0, inv: [], shopStockById: stock,
            remainingWallMs: Math.max(0, startWallMs - simWallUsedMs), isVisit0BeforeChop: true,
        });
        expect(v0.buys.length).toBeGreaterThan(0);
        coins -= v0.expectedBuyGp;
        for (const b of v0.buys) stock[b.tier.tipId]! -= b.qty;
        hicktonVisits++;
        hicktonOnlineTicks += 3 + Math.ceil(v0.buys.reduce((s, b) => s + shopClickSteps(b.qty).length, 0) / USER_EVENT_CAP);

        // Chop logs (~3.65t/log w/ iron axe) + weave headless + attach Visit 0 tips:
        const chopTicks = Math.ceil(logsToChop * 3.65);
        const headlessTicks = Math.ceil(targetFeathers / 75);
        advanceShop(chopTicks + headlessTicks);
        simWallUsedMs += (chopTicks + headlessTicks + 40) * TICK_MS;
        xp += logsToChop * 187.5 + targetFeathers * 25;
        headless = targetFeathers;
        for (const b of v0.buys) {
            headless -= b.qty;
            xp += b.expectedXp;
            if (b.tier.sellAtHickton) heldArrows[b.tier.arrowId] = (heldArrows[b.tier.arrowId] ?? 0) + b.qty;
        }

        // Hickton loop to 99:
        while (xp < XP_99 && hicktonVisits < 60) {
            const invArr = Object.entries(heldArrows)
                .filter(([, c]) => c > 0)
                .map(([id, count]) => ({ id: Number(id), count }));
            const plan = planHicktonVisit({
                fletchingXp: xp,
                coins,
                headlessAvailable: headless,
                inv: invArr,
                shopStockById: stock,
                remainingWallMs: Math.max(0, startWallMs - simWallUsedMs),
            });
            expect(plan.needMoreCoins).toBe(false);
            expect(plan.needMoreHeadless).toBe(false);
            for (const s of plan.sells) {
                coins += s.expectedGp;
                heldArrows[s.tier.arrowId] = 0;
                stock[s.tier.arrowId] = (stock[s.tier.arrowId] ?? 0) + s.qty;
            }
            for (const b of plan.buys) {
                coins -= b.expectedGp;
                stock[b.tier.tipId]! -= b.qty;
                headless -= b.qty;
                xp += b.expectedXp;
                if (b.tier.sellAtHickton) heldArrows[b.tier.arrowId] = (heldArrows[b.tier.arrowId] ?? 0) + b.qty;
            }
            const clicks = [...plan.sells, ...plan.buys].reduce((sum, x) => sum + shopClickSteps(x.qty).length, 0);
            const attachTicks = Math.ceil(plan.buys.reduce((sum, b) => sum + Math.ceil(b.qty / 15), 0) / USER_EVENT_CAP);
            hicktonOnlineTicks += 3 + Math.ceil(clicks / USER_EVENT_CAP) + attachTicks;
            hicktonVisits++;
            if (xp < XP_99 && plan.waitAfterTicks > 0) {
                hicktonRelogs++;
                hicktonWaitTicks += plan.waitAfterTicks;
                advanceShop(plan.waitAfterTicks);
                simWallUsedMs += plan.waitAfterTicks * TICK_MS;
            }
        }

        expect(xp).toBeGreaterThanOrEqual(XP_99);
        expect(coins).toBeGreaterThanOrEqual(0);
        const gerrantBoardTicks = gerrantOnlineTicks + gerrantRelogs * RELOG_PENALTY_TICKS;
        const hicktonBoardTicks = hicktonOnlineTicks + hicktonRelogs * RELOG_PENALTY_TICKS;
        const totalEstBoardTicks = preGerrantBoardTicks + chopTicks + headlessTicks + gerrantBoardTicks + hicktonBoardTicks;
        const totalWallMin = simWallUsedMs / 60_000;
        expect(totalEstBoardTicks).toBeLessThan(8_800);
        expect(totalWallMin).toBeLessThan(360);
    });

    test('Hickton multi-visit simulation still finishes 99 within 6h under live rival shop contention', () => {
        const initNeeds = estimateRemainingNeeds(makeSnap({ x: SPOTS.ARDY_KNIGHTS.x, z: SPOTS.ARDY_KNIGHTS.z }));
        const targetFeathers = initNeeds.feathersShort;
        const logsToChop = Math.ceil(targetFeathers / 15);
        const stock: Record<number, number> = {
            [OBJ.BRONZE_TIP]: 1000, [OBJ.IRON_TIP]: 800, [OBJ.STEEL_TIP]: 600,
            [OBJ.MITHRIL_TIP]: 400, [OBJ.ADAMANT_TIP]: 200, [OBJ.RUNE_TIP]: 100,
            [OBJ.STEEL_ARROW]: 0, [OBJ.MITHRIL_ARROW]: 0, [OBJ.ADAMANT_ARROW]: 0, [OBJ.RUNE_ARROW]: 0,
        };
        let coins = initNeeds.coinsShort - targetFeathers * 3 - 192;
        // Visit 0 before Catherby chop:
        const v0 = planHicktonVisit({
            fletchingXp: 0, coins, headlessAvailable: 0, inv: [], shopStockById: stock,
            remainingWallMs: 250 * 60_000, isVisit0BeforeChop: true,
        });
        coins -= v0.expectedBuyGp;
        let xp = logsToChop * 187.5 + targetFeathers * 25;
        let headless = targetFeathers;
        const heldArrows: Record<number, number> = {};
        for (const b of v0.buys) {
            headless -= b.qty;
            xp += b.expectedXp;
            if (b.tier.sellAtHickton) heldArrows[b.tier.arrowId] = (heldArrows[b.tier.arrowId] ?? 0) + b.qty;
        }

        let wallUsedMs = 90 * 60_000;
        let visits = 1;
        let coinTopUps = 0;
        let headlessTopUps = 0;
        while (xp < XP_99 && visits < 65) {
            // Simulate heavy rival players permanently draining steel/mithril/adamant every 6th visit:
            if (visits % 6 === 2) {
                stock[OBJ.STEEL_TIP] = Math.max(0, stock[OBJ.STEEL_TIP]! - 40);
                stock[OBJ.MITHRIL_TIP] = Math.max(0, stock[OBJ.MITHRIL_TIP]! - 40);
                stock[OBJ.ADAMANT_TIP] = Math.max(0, stock[OBJ.ADAMANT_TIP]! - 30);
            }
            const invArr = Object.entries(heldArrows)
                .filter(([, c]) => c > 0)
                .map(([id, count]) => ({ id: Number(id), count }));
            const plan = planHicktonVisit({
                fletchingXp: xp,
                coins,
                headlessAvailable: headless,
                inv: invArr,
                shopStockById: stock,
                remainingWallMs: Math.max(0, DEFAULT_ROUTE_CONFIG.maxWallMs - wallUsedMs),
            });
            if (plan.needMoreHeadless) {
                // Verify real worker recovery when heavy steel/mithril drain shifts buys to bronze/iron:
                const drySnap = makeSnap({
                    x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
                    fletchingXp: xp, fletchingLevel: levelForXp(xp),
                    inv: [{ id: OBJ.COINS, slot: 0, count: coins }, { id: OBJ.IRON_AXE, slot: 1, count: 1 }, { id: OBJ.KNIFE, slot: 2, count: 1 }],
                });
                expect(['earn_coins', 'buy_feathers']).toContain(determinePhase(drySnap));
                const dryNeeds = estimateRemainingNeeds(drySnap);
                if (dryNeeds.coinsShort > 0) {
                    coins += dryNeeds.coinsShort;
                    coinTopUps++;
                    wallUsedMs += (140 + Math.ceil(dryNeeds.coinsShort / 19)) * TICK_MS;
                }
                const addArrows = Math.max(300, dryNeeds.feathersShort);
                const addLogs = Math.ceil(addArrows / 15);
                coins -= addArrows * 3;
                headless += addArrows;
                xp += addLogs * 187.5 + addArrows * 25;
                headlessTopUps++;
                wallUsedMs += (addArrows + addLogs * 4 + 300) * TICK_MS;
                continue;
            }
            if (plan.needMoreCoins) {
                // Verify real worker recovery: determinePhase routes to Ardougne Knights for a quick top-up!
                const brokeSnap = makeSnap({
                    x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
                    fletchingXp: xp, fletchingLevel: levelForXp(xp),
                    inv: [{ id: OBJ.COINS, slot: 0, count: coins }, { id: OBJ.HEADLESS_ARROW, slot: 1, count: headless }],
                });
                expect(determinePhase(brokeSnap)).toBe('earn_coins');
                const topUpGp = Math.max(4_000, estimateRemainingNeeds(brokeSnap).coinsShort);
                coins += topUpGp;
                coinTopUps++;
                const topUpTicks = 140 + Math.ceil(topUpGp / 19);
                wallUsedMs += topUpTicks * TICK_MS;
                for (const t of HICKTON_TIERS) {
                    stock[t.tipId] = Math.min(t.baseStock, stock[t.tipId]! + Math.floor(topUpTicks / t.restockTicks));
                }
                continue;
            }
            for (const s of plan.sells) {
                coins += s.expectedGp;
                heldArrows[s.tier.arrowId] = 0;
                stock[s.tier.arrowId] = (stock[s.tier.arrowId] ?? 0) + s.qty;
            }
            for (const b of plan.buys) {
                coins -= b.expectedGp;
                stock[b.tier.tipId]! -= b.qty;
                headless -= b.qty;
                xp += b.expectedXp;
                if (b.tier.sellAtHickton) heldArrows[b.tier.arrowId] = (heldArrows[b.tier.arrowId] ?? 0) + b.qty;
            }
            visits++;
            if (xp < XP_99 && plan.waitAfterTicks > 0) {
                for (const t of HICKTON_TIERS) {
                    stock[t.tipId] = Math.min(t.baseStock, stock[t.tipId]! + Math.floor(plan.waitAfterTicks / t.restockTicks));
                    if (t.sellAtHickton) stock[t.arrowId] = Math.max(0, stock[t.arrowId]! - Math.floor(plan.waitAfterTicks / t.arrowDecayTicks));
                }
                wallUsedMs += plan.waitAfterTicks * TICK_MS;
            }
        }
        expect(xp).toBeGreaterThanOrEqual(XP_99);
        expect(coinTopUps).toBeLessThanOrEqual(2);
        expect(headlessTopUps).toBeLessThanOrEqual(1);
        expect(wallUsedMs / 60_000).toBeLessThan(360);
    });
});

describe('tick-ahead packet planners & TickAheadDispatcher', () => {
    test('planArrowAttachBurst caps at 5 clicks/t and upgrades tier mid-tick on level-up', () => {
        const inv: InvItem[] = [
            { id: OBJ.HEADLESS_ARROW, slot: 0, count: 500 },
            { id: OBJ.STEEL_TIP, slot: 1, count: 500 },
            { id: OBJ.MITHRIL_TIP, slot: 2, count: 500 },
        ];
        // Just 100 XP below level 45 (mithril unlock): first click (15 steel = 1,875 XP) unlocks mithril, next 4 use mithril!
        const xpBefore45 = xpForLevel(45) - 100;
        const burst = planArrowAttachBurst(inv, xpBefore45);
        expect(burst.packets.length).toBe(USER_EVENT_CAP);
        expect(burst.packets[0]).toEqual({ type: 'useItemOnItem', sourceSlot: 1, targetSlot: 0 });
        expect(burst.packets[1]).toEqual({ type: 'useItemOnItem', sourceSlot: 2, targetSlot: 0 });
        expect(burst.expectedXp).toBe(15 * 125 + 60 * 187.5);
    });

    test('planShopTickBurst & buildHicktonShopQueue emit sells first, skip overstock, and pack closeModal', () => {
        const plan = planHicktonVisit({
            fletchingXp: 500_000, coins: 20_000, headlessAvailable: 1_000,
            inv: [{ id: OBJ.STEEL_ARROW, count: 10 }],
            shopStockById: { [OBJ.BRONZE_TIP]: 1000, [OBJ.STEEL_TIP]: 600, [OBJ.STEEL_ARROW]: 0 },
            remainingWallMs: 180 * 60_000,
        });
        const queue = buildHicktonShopQueue(
            plan,
            [{ id: OBJ.STEEL_ARROW, slot: 4, count: 10 }],
            [
                { id: OBJ.BRONZE_TIP, slot: 0, count: 1005 }, // became overstocked before click -> skipped!
                { id: OBJ.STEEL_TIP, slot: 2, count: 600 },
            ],
        );
        expect(queue[0]?.kind).toBe('sell');
        expect(queue.some(q => q.itemId === OBJ.BRONZE_TIP)).toBe(false);
        const burst = planShopTickBurst(queue.slice(0, 3), true);
        expect(burst.consumed).toBe(3);
        expect(burst.closed).toBe(true);
        expect(burst.packets.length).toBe(4);
        expect(burst.packets[3]).toEqual({ type: 'closeModal' });
    });

    test('planChopTick emits 3-tick knife-reset burst and switches to cut_logs when pack is full', () => {
        const tree = chooseNextCatherbyTree(SPOTS.CATHERBY_TREE_HUB, [
            { x: 2766, z: 3467, id: 1276, name: 'Tree', reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] },
            { x: 2700, z: 3400, id: 1276, name: 'Tree', reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] },
        ]);
        expect(tree?.tree.x).toBe(CATHERBY_NORMAL_TREES[4]!.x);

        const reset = planChopTick({
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.LOGS, slot: 1, count: 1 }],
            tree: { x: 2766, z: 3467, locId: 1276, optionIndex: 1, dist: 2 },
            logsStillNeeded: 100,
            make1ComponentId: 8889,
            make5ComponentId: 8888,
        });
        expect(reset.mode).toBe('reset_chop');
        expect(reset.packets.length).toBe(3);
        expect(reset.packets[0]?.type).toBe('useItemOnItem');
        expect(reset.packets[1]).toEqual({ type: 'clickComponent', componentId: 8889 });
        expect(reset.packets[2]?.type).toBe('interactLoc');

        const fullInv: InvItem[] = [
            { id: OBJ.KNIFE, slot: 0, count: 1 },
            ...Array.from({ length: 26 }, (_, i) => ({ id: OBJ.LOGS, slot: i + 1, count: 1 })),
        ];
        const cut = planChopTick({
            inv: fullInv,
            tree: { x: 2766, z: 3467, locId: 1276, optionIndex: 1, dist: 1 },
            logsStillNeeded: 100,
            make1ComponentId: 8889,
            make5ComponentId: 8888,
        });
        expect(cut.mode).toBe('cut_logs');
        expect(cut.packets[1]).toEqual({ type: 'clickComponent', componentId: 8888 });
    });

    test('TickAheadDispatcher enforces <=5 packets/tick, blocks Wilderness, and flushes first on tick', () => {
        const d = new TickAheadDispatcher();
        expect(() => d.stage(Array.from({ length: 6 }, () => ({ type: 'closeModal' })))).toThrow(/USER_EVENT_CAP/);
        expect(() => d.stage([{ type: 'walkTo', x: 3038, z: 3855, running: true }])).toThrow(/Wilderness/);
        d.stage([{ type: 'useItemOnItem', sourceSlot: 1, targetSlot: 0 }, { type: 'closeModal' }]);
        expect(d.pendingCount()).toBe(2);
        const sent: PlannedPacket[] = [];
        const flushed = d.flushOnTick(p => sent.push(p));
        expect(flushed.length).toBe(2);
        expect(sent.map(p => p.type)).toEqual(['useItemOnItem', 'closeModal']);
        expect(d.pendingCount()).toBe(0);
        expect(d.totalDispatchedTicks()).toBe(1);
    });
});

function makeFakeHarness(init: {
    fletchingXp: number;
    coins: number;
    headless: number;
    heldAdamantArrows?: number;
    stallForever?: boolean;
    forceRelogOnce?: boolean;
}) {
    let tick = 10;
    let fletchingXp = init.fletchingXp;
    let shopOpen = false;
    let finishCalled: { ok: boolean; detail: string } | null = null;
    let approvedBuys = 0;
    let relogCount = 0;
    let offlineWaitedTicks = 0;
    const listeners = new Set<() => void>();

    const inv: InvItem[] = [
        { id: OBJ.COINS, slot: 0, count: init.coins },
        { id: OBJ.HEADLESS_ARROW, slot: 1, count: init.headless },
        ...(init.heldAdamantArrows ? [{ id: OBJ.ADAMANT_ARROW, slot: 2, count: init.heldAdamantArrows }] : []),
    ];
    const shopItems = [
        { id: OBJ.BRONZE_TIP, slot: 0, count: 1000 },
        { id: OBJ.IRON_TIP, slot: 1, count: 800 },
        { id: OBJ.STEEL_TIP, slot: 2, count: 600 },
        { id: OBJ.MITHRIL_TIP, slot: 3, count: 400 },
        { id: OBJ.ADAMANT_TIP, slot: 4, count: 200 },
        { id: OBJ.RUNE_TIP, slot: 5, count: 100 },
        { id: OBJ.ADAMANT_ARROW, slot: 6, count: 0 },
    ];

    const addInv = (id: number, delta: number) => {
        const row = inv.find(i => i.id === id);
        if (row) {
            (row as { count: number }).count += delta;
            if (row.count <= 0) inv.splice(inv.indexOf(row), 1);
        } else if (delta > 0) {
            const used = new Set(inv.map(i => i.slot));
            let slot = 0;
            while (used.has(slot)) slot++;
            inv.push({ id, slot, count: delta });
        }
    };

    const createSession = (): any => ({
        name: 'fakeiron',
        client: { var: { 281: 1000 } },
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankView: () => [],
        sdk: {
            getState: () => ({
                player: { worldX: SPOTS.HICKTON.x, worldZ: SPOTS.HICKTON.z, level: 0, hp: 10, maxHp: 10 },
                equipment: [],
                nearbyNpcs: [{ index: 7, name: 'Hickton', distance: 1, reachable: true, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: shopOpen, shopItems },
                gameMessages: [],
            }),
            getInventory: () => inv.map(i => ({ ...i })),
            getSkill: (name: string) => name === 'Fletching'
                ? { level: levelForXp(fletchingXp), baseLevel: levelForXp(fletchingXp) }
                : { level: 10, baseLevel: 10 },
            getSkillXp: (name: string) => name === 'Fletching' ? fletchingXp : 0,
            getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
            findNearbyLoc: () => undefined,
            findGroundItem: () => undefined,
        },
        bot: {
            openShop: async () => { if (!init.stallForever) shopOpen = true; return { success: !init.stallForever }; },
            openBank: async () => ({ success: false }),
            withdrawItem: async () => ({ success: false }),
            pickupItem: async () => ({ success: false }),
        },
        direct: async (act: any) => {
            if (init.stallForever) return { success: false };
            if (act.type === 'closeModal') { shopOpen = false; return { success: true }; }
            if (act.type === 'shopSell') {
                const row = inv.find(i => i.slot === act.slot);
                if (row) {
                    const qty = Math.min(act.amount, row.count);
                    const tier = HICKTON_TIERS.find(t => t.arrowId === row.id);
                    if (tier) {
                        const sRow = shopItems.find(x => x.id === tier.arrowId);
                        const cur = sRow?.count ?? 0;
                        const rev = shopSellRevenue(tier.arrowCost, tier.arrowBaseStock, cur, qty, HICKTON_SHOP.buyMult, HICKTON_SHOP.delta);
                        addInv(row.id, -qty);
                        addInv(OBJ.COINS, rev);
                        if (sRow) sRow.count += qty;
                    }
                }
                return { success: true };
            }
            if (act.type === 'shopBuy') {
                const sRow = shopItems.find(x => x.slot === act.slot);
                if (sRow && sRow.count > 0) {
                    const qty = Math.min(act.amount, sRow.count);
                    const tier = HICKTON_TIERS.find(t => t.tipId === sRow.id);
                    if (tier) {
                        const cost = shopBuyCost(tier.tipCost, tier.baseStock, sRow.count, qty, HICKTON_SHOP.sellMult, HICKTON_SHOP.delta);
                        addInv(OBJ.COINS, -cost);
                        addInv(tier.tipId, qty);
                        sRow.count -= qty;
                    }
                }
                return { success: true };
            }
            if (act.type === 'useItemOnItem') {
                const src = inv.find(i => i.slot === act.sourceSlot);
                const dst = inv.find(i => i.slot === act.targetSlot);
                if (src && dst && dst.id === OBJ.HEADLESS_ARROW) {
                    const tier = HICKTON_TIERS.find(t => t.tipId === src.id);
                    if (tier) {
                        const batch = Math.min(15, src.count, dst.count);
                        addInv(src.id, -batch);
                        addInv(dst.id, -batch);
                        addInv(tier.arrowId, batch);
                        fletchingXp += batch * tier.xpPerArrow;
                    }
                }
                return { success: true };
            }
            return { success: true };
        },
    });

    const deps: RuntimeDeps = {
        openBot: async () => createSession(),
        finish: (async (_sessions: any, ok: boolean, detail: string) => { finishCalled = { ok, detail }; return ok; }) as any,
        relogSession: (async (_s: any, opts?: { beforeLogin?: () => Promise<void> }) => {
            relogCount++;
            shopOpen = false;
            if (opts?.beforeLogin) await opts.beforeLogin();
            // Refill Hickton shelves on relog:
            for (const t of HICKTON_TIERS) {
                const row = shopItems.find(x => x.id === t.tipId);
                if (row) row.count = t.baseStock;
            }
            return createSession();
        }) as any,
        logoutSession: async () => 'logged-out',
        waitTicks: async (_s: any, n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                for (const cb of [...listeners]) cb();
            }
        },
        waitUntil: async () => true,
        offlineClock: () => ({
            elapsed: () => offlineWaitedTicks,
            wait: async (n: number) => { offlineWaitedTicks += n; },
            dialTicks: 3,
        }),
        sessionWalker: async () => ({}) as any,
        walkPath: async () => ({ ok: true }) as any,
        goTo: async () => ({ ok: true }) as any,
        getWorld: async () => ({}) as any,
        componentId: () => 8889,
        approveShopBuy: () => { approvedBuys++; return true; },
        skipTutorialFast: async () => 1,
    };

    return { deps, getStats: () => ({ finishCalled, approvedBuys, relogCount, offlineWaitedTicks, fletchingXp }) };
}

describe('runIronFletchingSpecialist end-to-end with in-memory fake Session', () => {

    test('completes Hickton sell -> approveShopBuy -> tick-ahead attach -> level 99 -> logout', async () => {
        const h = makeFakeHarness({ fletchingXp: XP_99 - 6_000, coins: 3_000, headless: 100, heldAdamantArrows: 15 });
        const res = await runIronFletchingSpecialist('fakeiron', { ...DEFAULT_ROUTE_CONFIG, maxWallMs: 120 * 60_000 }, h.deps);
        expect(res.ok).toBe(true);
        expect(res.level).toBe(99);
        expect(res.xp).toBeGreaterThanOrEqual(XP_99);
        expect(h.getStats().approvedBuys).toBeGreaterThan(0);
        expect(h.getStats().finishCalled?.ok).toBe(true);
        expect(res.detail).toContain('level=99');
        expect(res.detail).toContain('boardTicks=');
    });

    test('performs logged-out restock relog between Hickton visits and counts +6 relog penalty', async () => {
        // Needs 140,000 XP (> 120k final-sweep threshold) so visit 1 does a spread buy + offline restock relog, then visit 2 finishes 99!
        const h = makeFakeHarness({ fletchingXp: XP_99 - 140_000, coins: 25_000, headless: 1_500 });
        const res = await runIronFletchingSpecialist('fakeiron', { ...DEFAULT_ROUTE_CONFIG, maxWallMs: 180 * 60_000 }, h.deps);
        expect(res.ok).toBe(true);
        expect(res.level).toBe(99);
        expect(res.relogs).toBeGreaterThanOrEqual(1);
        expect(h.getStats().offlineWaitedTicks).toBeGreaterThan(0);
        expect(res.boardTicks).toBe(res.onlineTicks + res.relogs * RELOG_PENALTY_TICKS);
    });

    test('aborts with clear error when a step makes no progress for 200 ticks', async () => {
        const h = makeFakeHarness({ fletchingXp: XP_99 - 10_000, coins: 5_000, headless: 200, stallForever: true });
        const res = await runIronFletchingSpecialist('fakeiron', DEFAULT_ROUTE_CONFIG, h.deps);
        expect(res.ok).toBe(false);
        expect(res.detail).toContain('no progress for 200 ticks');
        expect(h.getStats().finishCalled?.ok).toBe(false);
    });
});

describe('repaired fault regressions', () => {
    test('Case 1 & Case 2 spots: open-air East Ardougne warriors and unboxed Catherby tree hub', () => {
        // Case 1: ARDY_WARRIORS moved from sealed castle courtyard (2585,3292) to open-air East Ardougne (2631,3297):
        expect(SPOTS.ARDY_WARRIORS).toEqual({ x: 2631, z: 3297, level: 0 });
        expect(SPOTS.ARDY_MEN).toEqual({ x: 2621, z: 3293, level: 0 });

        // Case 2: CATHERBY_TREE_HUB moved out of the 4-tree box at (2768..2769,3467) to open clearing (2773,3468):
        const hub = SPOTS.CATHERBY_TREE_HUB;
        expect(hub).toEqual({ x: 2773, z: 3468, level: 0 });
        const blockingFootprints = [
            { x0: 2766, x1: 2767, z0: 3467, z1: 3468 }, // normal tree 2766,3467 (2x2)
            { x0: 2768, x1: 2769, z0: 3468, z1: 3469 }, // normal tree 2768,3468 (2x2)
            { x0: 2770, x1: 2771, z0: 3467, z1: 3468 }, // normal tree 2770,3467 (2x2)
            { x0: 2768, x1: 2770, z0: 3464, z1: 3466 }, // oak tree 2768,3464 (3x3)
            { x0: 2768, x1: 2769, z0: 3467, z1: 3467 }, // enclosed 2-tile pocket
        ];
        for (const box of blockingFootprints) {
            const inside = hub.x >= box.x0 && hub.x <= box.x1 && hub.z >= box.z0 && hub.z <= box.z1;
            expect(inside).toBe(false);
        }
        // Still close to all 13 Catherby normal trees:
        for (const tree of CATHERBY_NORMAL_TREES) {
            expect(Math.max(Math.abs(hub.x - tree.x), Math.abs(hub.z - tree.z))).toBeLessThanOrEqual(11);
        }
    });

    test('onKaramja disjoint from east mainland, Gerrant reserves 60 gp boat fare, exit gangplank filters _on', () => {
        // Rimmington must not trigger both onEastMainland and onKaramja:
        expect(onEastMainland(2957, 3215)).toBe(true);
        expect(onKaramja(2957, 3215)).toBe(false);
        expect(onKaramja(SPOTS.MUSA_CUSTOMS.x, SPOTS.MUSA_CUSTOMS.z)).toBe(true);
        expect(onEastMainland(SPOTS.MUSA_CUSTOMS.x, SPOTS.MUSA_CUSTOMS.z)).toBe(false);
        expect(onKaramja(SPOTS.BRIMHAVEN_CUSTOMS.x, SPOTS.BRIMHAVEN_CUSTOMS.z)).toBe(true);
        expect(onKaramja(SPOTS.ARDY_BARNABY.x, SPOTS.ARDY_BARNABY.z)).toBe(false);

        // Gerrant reserveCoins=60 keeps >=60 gp for return boat fare:
        const lowCoins = planGerrantBuy({
            curStock: 1000, coins: 100, needFeathers: 500, remainingWallMs: 300 * 60_000, reserveCoins: 60,
        });
        expect(lowCoins.expectedGp).toBeLessThanOrEqual(40);
        expect(100 - lowCoins.expectedGp).toBeGreaterThanOrEqual(60);
        const atReserve = planGerrantBuy({
            curStock: 1000, coins: 60, needFeathers: 500, remainingWallMs: 300 * 60_000, reserveCoins: 60,
        });
        expect(atReserve.buyQty).toBe(0);
        expect(atReserve.waitAfterTicks).toBe(0);
        expect(atReserve.reason).toBe('insufficient-coins');

        // Exit gangplank selects _off IDs and refuses _on boarding planks:
        expect(DISEMBARK_PLANK_IDS.has(2082)).toBe(true);
        expect(BOARD_PLANK_IDS.has(2081)).toBe(true);
        const picked = pickExitGangplank([
            { id: 2081, name: 'Gangplank', distance: 1, optionsWithIndex: [{ text: 'Cross', opIndex: 1 }] },
            { id: 2082, name: 'Gangplank', distance: 2, optionsWithIndex: [{ text: 'Cross', opIndex: 1 }] },
        ]);
        expect(picked?.plank.id).toBe(2082);
        expect(pickExitGangplank([
            { id: 2085, name: 'Gangplank', distance: 1, optionsWithIndex: [{ text: 'Cross', opIndex: 1 }] },
        ])).toBeUndefined();
    });

    test('slotsToFreeForSpace protects essentials and drops clutter, unsellable arrows, inferior axe, then food', () => {
        const fullInv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 50_000 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            { id: OBJ.IRON_AXE, slot: 2, count: 1 },
            { id: OBJ.BRONZE_AXE, slot: 3, count: 1 },
            { id: OBJ.FEATHER, slot: 4, count: 8_000 },
            { id: OBJ.ARROW_SHAFT, slot: 5, count: 500 },
            { id: OBJ.HEADLESS_ARROW, slot: 6, count: 1_000 },
            { id: OBJ.STEEL_TIP, slot: 7, count: 60 },
            { id: OBJ.STEEL_ARROW, slot: 8, count: 60 },
            { id: OBJ.BRONZE_ARROW, slot: 9, count: 30 },
            { id: OBJ.IRON_ARROW, slot: 10, count: 30 },
            { id: 590, slot: 11, count: 1 }, // tinderbox clutter
            { id: OBJ.CAKE_SLICE, slot: 12, count: 1 },
            { id: OBJ.LOGS, slot: 13, count: 1 },
            ...Array.from({ length: 14 }, (_, i) => ({ id: OBJ.CAKE, slot: 14 + i, count: 1 })),
        ];
        const drop5 = slotsToFreeForSpace(fullInv, 5, { keepLogs: true });
        expect(drop5).toEqual([9, 11, 10, 3, 12]); // starter junk (bronze arrow + tinderbox), iron arrow, bronze axe, cake slice
        const dropAllSafe = slotsToFreeForSpace(fullInv, 25, { keepLogs: true });
        for (const protectedSlot of [0, 1, 2, 4, 5, 6, 7, 8, 13]) {
            expect(dropAllSafe).not.toContain(protectedSlot);
        }
    });

    test('determinePhase & planChopTick & TickAheadDispatcher.clear edge cases', () => {
        // Stays in lumbridge_prep until Thieving 5 even with knife + 60 gp:
        expect(determinePhase(makeSnap({
            thievingLevel: 1,
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.COINS, slot: 1, count: 60 }],
        }))).toBe('lumbridge_prep');

        // Mid-run Ardougne coin top-up stays in earn_coins after passing 800 gp (not near Catherby):
        expect(determinePhase(makeSnap({
            x: SPOTS.ARDY_KNIGHTS.x, z: SPOTS.ARDY_KNIGHTS.z,
            fletchingXp: 500_000, fletchingLevel: levelForXp(500_000),
            inv: [{ id: OBJ.COINS, slot: 0, count: 900 }, { id: OBJ.HEADLESS_ARROW, slot: 1, count: 4_000 }],
        }))).toBe('earn_coins');

        // Missing any axe routes to buy_axe even when shaftsShort <= 150:
        expect(determinePhase(makeSnap({
            x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
            fletchingXp: XP_99 - 8_000, fletchingLevel: levelForXp(XP_99 - 8_000),
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.COINS, slot: 1, count: 2_000 }, { id: OBJ.FEATHER, slot: 2, count: 120 }],
        }))).toBe('buy_axe');

        // visit0Done skips hickton_visit_0 and moves directly to chop_shafts:
        const v0Snap = makeSnap({
            x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z,
            inv: [
                { id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.IRON_AXE, slot: 1, count: 1 },
                { id: OBJ.COINS, slot: 2, count: 55_000 }, { id: OBJ.FEATHER, slot: 3, count: 8_500 },
            ],
        });
        expect(determinePhase(v0Snap)).toBe('hickton_visit_0');
        expect(determinePhase(v0Snap, DEFAULT_ROUTE_CONFIG, { visit0Done: true })).toBe('chop_shafts');

        // planChopTick only uses reset_chop when tree.dist <= 4:
        const farBeat = planChopTick({
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.LOGS, slot: 1, count: 1 }],
            tree: { x: 2766, z: 3467, locId: 1276, optionIndex: 1, dist: 7 },
            logsStillNeeded: 50,
            make1ComponentId: 8889,
            make5ComponentId: 8888,
        });
        expect(farBeat.mode).toBe('plain_chop');

        // TickAheadDispatcher.clear removes stale staged packets:
        const d = new TickAheadDispatcher();
        d.stage([{ type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1 }]);
        expect(d.pendingCount()).toBe(1);
        d.clear();
        expect(d.pendingCount()).toBe(0);
    });

    test('earn_coins delegates <55 to runArdougneStunRelogThieving, frail food to stealAtBakerTuck, and >=55 to runThievingSession without combat-retreat walking', async () => {
        let tick = 100;
        let x = SPOTS.ARDY_KNIGHTS.x;
        let z = SPOTS.ARDY_KNIGHTS.z;
        let hp = 4;
        let thievingLevel = 15;
        let thievingXp = xpForLevel(15);
        let fletchingXp = 0;
        const walkedTo: { x: number; z: number }[] = [];
        const droppedIds: number[] = [];
        const ateSlots: number[] = [];
        const listeners = new Set<() => void>();
        const inv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 60 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            { id: OBJ.BRONZE_AXE, slot: 2, count: 1 },
        ];

        const advance = (n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                for (const cb of [...listeners]) cb();
            }
        };

        const sess: any = {
            name: 'sharedthief',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => [],
            sdk: {
                getState: () => ({
                    // inCombat=true stays active on pickpocket chases and stun damage; shared workers handle it without retreating to 2653,3284.
                    player: { worldX: x, worldZ: z, level: 0, hp, maxHp: 10, combat: { inCombat: true } },
                    equipment: [],
                    nearbyNpcs: [],
                    nearbyLocs: [],
                    shop: { isOpen: false, shopItems: [] },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => name === 'Thieving'
                    ? { level: thievingLevel, baseLevel: thievingLevel }
                    : name === 'Fletching'
                        ? { level: levelForXp(fletchingXp), baseLevel: levelForXp(fletchingXp) }
                        : name === 'Hitpoints'
                            ? { level: hp, baseLevel: 10 }
                            : { level: 1, baseLevel: 1 },
                getSkillXp: (name: string) => name === 'Thieving' ? thievingXp : name === 'Fletching' ? fletchingXp : 0,
                getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: {
                openShop: async () => ({ success: false }),
                openBank: async () => ({ success: false }),
                withdrawItem: async () => ({ success: false }),
                pickupItem: async () => ({ success: false }),
            },
            direct: async (act: any) => {
                if (act.type === 'useInventoryItem') { ateSlots.push(act.slot); hp = 10; }
                if (act.type === 'dropItem') {
                    const idx = inv.findIndex(i => i.slot === act.slot);
                    if (idx >= 0) {
                        droppedIds.push(inv[idx]!.id);
                        inv.splice(idx, 1);
                    }
                }
                return { success: true };
            },
        };

        let ladderCalls = 0;
        let ladderGoal = 0;
        let ladderDropLoot = false;
        let bakeryCalls = 0;
        let bakeryEatResult: boolean | undefined;
        let knightCalls = 0;
        let knightCfgSeen: any = null;
        let knightStoppedAtExactTarget = false;
        let leftEarnCoinsForAxe = false;

        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => true) as any,
            relogSession: (async () => sess) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => advance(n),
            waitUntil: async () => true,
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: (async (_w: any, pts: any[]) => {
                const pt = pts[0];
                walkedTo.push({ x: pt.x, z: pt.z });
                if (pt.x === SPOTS.AEMAD_SHOP.x && pt.z === SPOTS.AEMAD_SHOP.z) {
                    leftEarnCoinsForAxe = true;
                    fletchingXp = XP_99; // terminate cleanly once earn_coins hands off to buy_axe
                }
                x = pt.x;
                z = pt.z;
                advance(1);
                return { ok: true };
            }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
            runArdougneStunRelogThieving: (async (opts: any) => {
                ladderCalls++;
                ladderGoal = opts.goalLevel;
                ladderDropLoot = Boolean(opts.dropLoot);
                thievingLevel = 55;
                thievingXp = xpForLevel(55);
                // Stall loot left over from silk/fur/silver stalls must be cleared before Knights:
                inv.push({ id: 950, slot: 3, count: 1 }, { id: 958, slot: 4, count: 1 }, { id: 442, slot: 5, count: 1 });
                advance(20);
                return { session: opts.main, totalTicks: opts.initialTicks + 20, relogs: 0, stuns: 0, attempts: 10, ok: true, finalLevel: 55, finalXp: thievingXp };
            }) as any,
            stealAtBakerTuck: (async (_s: any, opts: any) => {
                bakeryCalls++;
                expect(opts.hpLow()).toBe(false);
                inv.push({ id: OBJ.CAKE_SLICE, slot: 6, count: 1 });
                expect(opts.hpLow()).toBe(true);
                bakeryEatResult = await opts.eat();
                for (let k = 0; k < KNIGHT_MIN_FOOD_ITEMS; k++) {
                    inv.push({ id: OBJ.CAKE, slot: 7 + k, count: 1 });
                }
                thievingXp += 400;
                advance(5);
                return { stolen: KNIGHT_MIN_FOOD_ITEMS, refused: 0, guardTicks: 0, ticks: 5, why: 'done' };
            }) as any,
            runThievingSession: (async (_s: any, cfg: any, stop: () => boolean) => {
                knightCalls++;
                knightCfgSeen = cfg;
                const needCoins = Number(cfg.env.TARGET_COINS);
                expect(stop()).toBe(false);
                inv[0] = { id: OBJ.COINS, slot: 0, count: inv[0]!.count + needCoins };
                thievingXp += 20_000;
                advance(15);
                knightStoppedAtExactTarget = stop();
                return { ok: true, kind: 'completed', detail: 'target-coins relogs=0', resultLine: 'ticks=15 relogs=0', delta: { coins: needCoins, elapsedTicks: 15 } };
            }) as any,
            latestSession: ((cur: any) => cur) as any,
            chainTick: ((cur: any) => cur.tick()) as any,
        };

        const res = await runIronFletchingSpecialist('sharedthief', { ...DEFAULT_ROUTE_CONFIG, capTicks: 300 }, deps);
        expect(res.ok).toBe(true);
        expect(ladderCalls).toBe(1);
        expect(ladderGoal).toBe(55);
        expect(ladderDropLoot).toBe(true);
        expect(droppedIds.filter(id => STALL_CLUTTER_IDS.has(id)).sort()).toEqual([442, 950, 958]);
        expect(bakeryCalls).toBe(1);
        expect(bakeryEatResult).toBe(true);
        expect(ateSlots).toEqual([6]);
        expect(knightCalls).toBe(1);
        expect(knightCfgSeen?.skill).toBe('thieving');
        expect(knightCfgSeen?.method).toBe('knights');
        expect(knightCfgSeen?.env?.KNIGHT_BANK_FIRST).toBe('0');
        expect(knightCfgSeen?.env?.KNIGHT_REFUGE).toBe('2582,3297');
        expect(knightStoppedAtExactTarget).toBe(true);
        expect(leftEarnCoinsForAxe).toBe(true);
        // Must never walk to the combat-retreat tile (2653,3284) when inCombat is true:
        expect(walkedTo).not.toContainEqual({ x: 2653, z: 3284 });
    });

    test('earn_coins keeps board clock exact (+6 ticks per relog) across relogs of both shared workers', async () => {
        let thievingLevel = 20;
        let thievingXp = xpForLevel(20);
        let fletchingXp = 0;
        const inv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 60 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            { id: OBJ.IRON_AXE, slot: 2, count: 1 },
            ...Array.from({ length: KNIGHT_MIN_FOOD_ITEMS }, (_, i) => ({ id: OBJ.CAKE, slot: 3 + i, count: 1 })),
        ];

        const successors = new Map<any, any>();
        const shopGuardBound: any[] = [];
        const makeSession = (initialTick: number) => {
            let t = initialTick;
            const cbs = new Set<() => void>();
            const sess: any = {
                name: 'clockthief',
                client: {},
                tick: () => t,
                advance: (n: number) => {
                    for (let i = 0; i < n; i++) {
                        t++;
                        for (const cb of [...cbs]) cb();
                    }
                },
                onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
                bankView: () => [],
                sdk: {
                    getState: () => ({
                        player: { worldX: SPOTS.ARDY_KNIGHTS.x, worldZ: SPOTS.ARDY_KNIGHTS.z, level: 0, hp: 10, maxHp: 10 },
                        equipment: [],
                        nearbyNpcs: [],
                        nearbyLocs: [],
                        shop: { isOpen: false, shopItems: [] },
                        gameMessages: [],
                    }),
                    getInventory: () => inv.map(i => ({ ...i })),
                    getSkill: (name: string) => name === 'Thieving'
                        ? { level: thievingLevel, baseLevel: thievingLevel }
                        : name === 'Fletching'
                            ? { level: levelForXp(fletchingXp), baseLevel: levelForXp(fletchingXp) }
                            : { level: 10, baseLevel: 10 },
                    getSkillXp: (name: string) => name === 'Thieving' ? thievingXp : name === 'Fletching' ? fletchingXp : 0,
                    getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                    findNearbyLoc: () => undefined,
                    findGroundItem: () => undefined,
                },
                bot: { openShop: async () => ({ success: false }), openBank: async () => ({ success: false }), withdrawItem: async () => ({ success: false }), pickupItem: async () => ({ success: false }) },
                direct: async () => ({ success: true }),
            };
            return sess;
        };

        const s0 = makeSession(10);
        const latestOf = (s: any) => {
            let cur = s;
            while (successors.has(cur)) cur = successors.get(cur);
            return cur;
        };
        const chainTickOf = (s: any) => {
            let sum = 0;
            let cur = s;
            while (successors.has(cur)) {
                sum += cur.tick();
                cur = successors.get(cur);
            }
            return sum + cur.tick();
        };

        let finalKnightSess: any = null;
        const deps: RuntimeDeps = {
            openBot: async () => s0,
            finish: (async () => true) as any,
            relogSession: (async (cur: any) => {
                // Real sessions reset tick() near 0 on login (2 login ticks):
                const next = makeSession(2);
                successors.set(cur, next);
                return next;
            }) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (cur: any, n: number) => cur.advance(n),
            waitUntil: async () => true,
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: async () => ({ ok: true }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
            attachIronmanShopGuard: (sess: any) => { shopGuardBound.push(sess); return () => {}; },
            latestSession: latestOf as any,
            chainTick: chainTickOf as any,
            runArdougneStunRelogThieving: (async (opts: any) => {
                // 2 relogs via callback:
                // s0: 10 -> 20 (+10t) -> relog -> s1 (starts at 2, +10t -> 12) -> relog -> s2 (starts at 2, +8t -> 10)
                // Logged-in ticks: 10 + 12 + 10 = 32t, relogs = 2
                let cur = opts.main;
                cur.advance(10);
                thievingXp += 5_000;
                cur = await opts.relogSession(cur);
                cur.advance(10);
                thievingXp += 15_000;
                cur = await opts.relogSession(cur);
                cur.advance(8);
                thievingLevel = 55;
                thievingXp = xpForLevel(55);
                return { session: cur, totalTicks: opts.initialTicks + 32, relogs: 2, stuns: 2, attempts: 20, ok: true, finalLevel: 55, finalXp: thievingXp };
            }) as any,
            runThievingSession: (async (startSess: any, cfg: any, stop: () => boolean) => {
                // 3 internal stun relogs inside runGoldfarmKnights:
                // s2: 10 -> 30 (+20t) -> s3: 0 -> 25 (+25t) -> s4: 0 -> 20 (+20t) -> s5: 0 -> 15 (+15t) = 80t, 3 relogs
                let cur = startSess;
                cur.advance(20);
                thievingXp += 10_000;
                for (const dur of [25, 20, 15]) {
                    const next = makeSession(0);
                    successors.set(cur, next);
                    cur = next;
                    cur.advance(dur);
                    thievingXp += 10_000;
                    if (dur === 15) {
                        inv[0] = { id: OBJ.COINS, slot: 0, count: inv[0]!.count + Number(cfg.env.TARGET_COINS) };
                        fletchingXp = XP_99; // end run cleanly right after earn_coins returns
                    }
                    stop();
                }
                finalKnightSess = cur;
                return { ok: true, kind: 'completed', detail: 'target-coins ticks=80 relogs=3', resultLine: 'ticks=80 relogs=3', delta: { coins: Number(cfg.env.TARGET_COINS), elapsedTicks: 80 } };
            }) as any,
        };

        const res = await runIronFletchingSpecialist('clockthief', { ...DEFAULT_ROUTE_CONFIG, capTicks: 500 }, deps);
        expect(res.ok).toBe(true);
        expect(res.relogs).toBe(5);
        expect(res.onlineTicks).toBe(32 + 80);
        expect(res.boardTicks).toBe(res.onlineTicks + 5 * RELOG_PENALTY_TICKS);
        expect(shopGuardBound.at(-1)).toBe(finalKnightSess);
    });

    test('earn_coins fails fast at 200 ticks without XP or coins even while walking back and forth', async () => {
        // Pure checkProgress in earn_coins must ignore walking between 2651,3284 and 2661,3306:
        const tracker: ProgressTrackerState = { lastKey: '', lastProgressTick: 0 };
        const snapAt = (x: number, z: number) => ({
            phase: 'earn_coins', fletchingXp: 0, thievingXp: 48_777, woodcuttingXp: 0,
            coins: 60, shafts: 0, feathers: 0, headless: 0, totalTips: 0, x, z, level: 0,
        });
        expect(checkProgress(tracker, snapAt(2651, 3284), 100)).toBeNull();
        expect(checkProgress(tracker, snapAt(2661, 3306), 299)).toBeNull();
        expect(checkProgress(tracker, snapAt(2651, 3284), 300)).toContain('no progress for 200 ticks');

        // Pure stepEarnCoinsWatchdog ignores movement, resets on XP or coins, and fails at 200 ticks:
        const wd = createEarnCoinsWatchdog(48_777, 60, 100);
        expect(stepEarnCoinsWatchdog(wd, { thievingXp: 48_777, coins: 60, tick: 299, x: 2661, z: 3306 })).toBeNull();
        expect(stepEarnCoinsWatchdog(wd, { thievingXp: 48_777, coins: 60, tick: 300, x: 2651, z: 3284 })).toContain('earn_coins no progress for 200 ticks without xp or coins');
        const wd2 = createEarnCoinsWatchdog(48_777, 60, 100);
        expect(stepEarnCoinsWatchdog(wd2, { thievingXp: 48_777, coins: 110, tick: 250, x: 2661, z: 3306 })).toBeNull();
        expect(stepEarnCoinsWatchdog(wd2, { thievingXp: 48_777, coins: 110, tick: 449, x: 2651, z: 3284 })).toBeNull();
        expect(stepEarnCoinsWatchdog(wd2, { thievingXp: 48_777, coins: 110, tick: 450, x: 2661, z: 3306 })).toContain('200 ticks without xp or coins');

        // End-to-end fake session: shared knight worker walks back and forth with 0 XP/coins -> stops at 200t!
        let tick = 10;
        let x = 2651;
        let z = 3284;
        const listeners = new Set<() => void>();
        const inv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 60 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            ...Array.from({ length: KNIGHT_MIN_FOOD_ITEMS }, (_, i) => ({ id: OBJ.CAKE, slot: 2 + i, count: 1 })),
        ];
        const sess: any = {
            name: 'walkstall',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => [],
            sdk: {
                getState: () => ({
                    player: { worldX: x, worldZ: z, level: 0, hp: 10, maxHp: 10 },
                    equipment: [],
                    nearbyNpcs: [],
                    nearbyLocs: [],
                    shop: { isOpen: false, shopItems: [] },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => name === 'Thieving' ? { level: 55, baseLevel: 55 } : { level: 10, baseLevel: 10 },
                getSkillXp: (name: string) => name === 'Thieving' ? 48_777 : 0,
                getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: { openShop: async () => ({ success: false }), openBank: async () => ({ success: false }), withdrawItem: async () => ({ success: false }), pickupItem: async () => ({ success: false }) },
            direct: async () => ({ success: true }),
        };

        let loopSteps = 0;
        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => false) as any,
            relogSession: (async () => sess) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => {
                for (let i = 0; i < n; i++) {
                    tick++;
                    for (const cb of [...listeners]) cb();
                }
            },
            waitUntil: async () => true,
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: async () => ({ ok: true }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
            latestSession: ((c: any) => c) as any,
            chainTick: ((c: any) => c.tick()) as any,
            runThievingSession: (async (_s: any, _cfg: any, stop: () => boolean) => {
                while (!stop() && loopSteps < 500) {
                    loopSteps++;
                    // Alternate walking between 2651,3284 and 2661,3306 with zero XP/coin gain:
                    x = loopSteps % 2 === 0 ? 2651 : 2661;
                    z = loopSteps % 2 === 0 ? 3284 : 3306;
                    tick++;
                    for (const cb of [...listeners]) cb();
                }
                return { ok: false, kind: 'aborted', detail: 'stopped relogs=0', delta: { coins: 0, elapsedTicks: loopSteps } };
            }) as any,
        };

        const res = await runIronFletchingSpecialist('walkstall', { ...DEFAULT_ROUTE_CONFIG, capTicks: 10_125 }, deps);
        expect(res.ok).toBe(false);
        expect(loopSteps).toBe(NO_PROGRESS_LIMIT_TICKS);
        expect(res.onlineTicks).toBeLessThanOrEqual(NO_PROGRESS_LIMIT_TICKS + 5);
        expect(res.detail).toContain(`earn_coins no progress for ${NO_PROGRESS_LIMIT_TICKS} ticks without xp or coins`);
    });

    test('earn_coins recovers from frail no-food knight exit via stealAtBakerTuck and verifies 80,311 gp coin target', async () => {
        // Exact coin target from fresh post-Lumbridge state:
        const freshNeeds = estimateRemainingNeeds(makeSnap({
            x: SPOTS.ARDY_KNIGHTS.x,
            z: SPOTS.ARDY_KNIGHTS.z,
            thievingLevel: 5,
            inv: [{ id: OBJ.KNIFE, slot: 0, count: 1 }, { id: OBJ.BRONZE_AXE, slot: 1, count: 1 }],
        }));
        expect(freshNeeds.feathersShort).toBe(8_301);
        expect(freshNeeds.shaftsShort).toBe(8_301);
        expect(freshNeeds.estimatedTipNetGp).toBe(51_467);
        expect(freshNeeds.estimatedFeatherGp).toBe(26_149);
        expect(freshNeeds.coinsShort).toBe(80_311);
        expect(parseRelogCount('ticks=400 relogs=7 thievingLevel=72')).toBe(7);
        expect(parseRelogCount(undefined)).toBe(0);
        const kCfg = buildKnightGatherConfig({ coinsShort: 80_311, targetCoins: 80_311, remainingTicks: 9000, knightStunRelog: true });
        expect(kCfg.env.TARGET_COINS).toBe('80311');
        expect(kCfg.env.STUN_RELOG).toBe('auto');

        // Frail 10 HP account enters Knights with 6 cakes -> runThievingSession drains food and returns 'no food (frail: 10 Hitpoints)' ->
        // earn_coins restocks via stealAtBakerTuck and retries runThievingSession to finish coins!
        let tick = 20;
        let thievingXp = xpForLevel(55);
        let fletchingXp = 0;
        const listeners = new Set<() => void>();
        const inv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 500 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            { id: OBJ.IRON_AXE, slot: 2, count: 1 },
            ...Array.from({ length: KNIGHT_MIN_FOOD_ITEMS }, (_, i) => ({ id: OBJ.CAKE, slot: 3 + i, count: 1 })),
        ];
        const sess: any = {
            name: 'frailretry',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => [],
            sdk: {
                getState: () => ({
                    player: { worldX: SPOTS.ARDY_KNIGHTS.x, worldZ: SPOTS.ARDY_KNIGHTS.z, level: 0, hp: 10, maxHp: 10 },
                    equipment: [],
                    nearbyNpcs: [],
                    nearbyLocs: [],
                    shop: { isOpen: false, shopItems: [] },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => name === 'Thieving'
                    ? { level: 55, baseLevel: 55 }
                    : name === 'Fletching'
                        ? { level: levelForXp(fletchingXp), baseLevel: levelForXp(fletchingXp) }
                        : { level: 10, baseLevel: 10 },
                getSkillXp: (name: string) => name === 'Thieving' ? thievingXp : name === 'Fletching' ? fletchingXp : 0,
                getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: { openShop: async () => ({ success: false }), openBank: async () => ({ success: false }), withdrawItem: async () => ({ success: false }), pickupItem: async () => ({ success: false }) },
            direct: async () => ({ success: true }),
        };
        let knightRuns = 0;
        let bakerRuns = 0;
        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => true) as any,
            relogSession: (async () => sess) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => { for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); } },
            waitUntil: async () => true,
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: async () => ({ ok: true }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
            latestSession: ((c: any) => c) as any,
            chainTick: ((c: any) => c.tick()) as any,
            stealAtBakerTuck: (async () => {
                bakerRuns++;
                for (let i = 0; i < KNIGHT_MIN_FOOD_ITEMS; i++) inv.push({ id: OBJ.CAKE, slot: 3 + i, count: 1 });
                thievingXp += 800;
                tick += 10;
                return { stolen: KNIGHT_MIN_FOOD_ITEMS, refused: 0, guardTicks: 0, ticks: 10, why: 'done' };
            }) as any,
            runThievingSession: (async (_s: any, cfg: any) => {
                knightRuns++;
                if (knightRuns === 1) {
                    // Drain cakes and abort with frail no-food error after earning partial coins:
                    inv.splice(3);
                    inv[0] = { id: OBJ.COINS, slot: 0, count: 20_000 };
                    thievingXp += 20_000;
                    tick += 30;
                    return { ok: false, kind: 'failed', detail: 'no food (frail: 10 Hitpoints) ticks=30 relogs=0', delta: { coins: 19_500, elapsedTicks: 30 } };
                }
                inv[0] = { id: OBJ.COINS, slot: 0, count: inv[0]!.count + Number(cfg.env.TARGET_COINS) };
                fletchingXp = XP_99;
                tick += 40;
                return { ok: true, kind: 'completed', detail: 'target-coins ticks=40 relogs=0', delta: { coins: Number(cfg.env.TARGET_COINS), elapsedTicks: 40 } };
            }) as any,
        };

        const res = await runIronFletchingSpecialist('frailretry', { ...DEFAULT_ROUTE_CONFIG, capTicks: 500 }, deps);
        expect(res.ok).toBe(true);
        expect(knightRuns).toBe(2);
        expect(bakerRuns).toBe(1);
        expect(countKnightFoodItems(inv)).toBe(KNIGHT_MIN_FOOD_ITEMS);
    });

    test('chop_shafts: cut_logs waits for weakqueue(fletch_logs) without self-cancelling and dismisses level-up dialog', async () => {
        let tick = 10;
        let fletchingXp = 0;
        let weakQueueDueTick: number | null = null;
        let weakQueueLeft = 0;
        let modalOpen = false;
        let dialogOpen = false;
        let cancelledByOpHeldU = 0;
        let dialogClicks = 0;
        const listeners = new Set<() => void>();
        const inv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 60_000 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            { id: OBJ.IRON_AXE, slot: 2, count: 1 },
            { id: OBJ.FEATHER, slot: 3, count: 2_000 },
            { id: OBJ.BRONZE_TIP, slot: 4, count: 10 }, // post-Visit-0 tips held -> directly in chop_shafts
            ...Array.from({ length: 22 }, (_, i) => ({ id: OBJ.LOGS, slot: 5 + i, count: 1 })), // 27 slots -> freeSlots === 1 -> triggers make5!
        ];

        const stepTick = () => {
            tick++;
            // Process server weakqueue(fletch_logs, 2):
            if (weakQueueDueTick !== null && tick >= weakQueueDueTick && !dialogOpen) {
                const logIdx = inv.findIndex(i => i.id === OBJ.LOGS);
                if (logIdx >= 0) {
                    inv.splice(logIdx, 1);
                    const shaft = inv.find(i => i.id === OBJ.ARROW_SHAFT);
                    if (shaft) (shaft as { count: number }).count += 15;
                    else inv.push({ id: OBJ.ARROW_SHAFT, slot: 20, count: 15 });
                    fletchingXp += 187.5;
                    weakQueueLeft--;
                    // Simulate Fletching level-up dialog after 2nd log cut (p_pausebutton pauses weakqueue!):
                    if (fletchingXp === 375) {
                        dialogOpen = true;
                        weakQueueDueTick = null;
                    } else if (weakQueueLeft > 0) {
                        weakQueueDueTick = tick + 2;
                    } else {
                        weakQueueDueTick = null;
                    }
                }
            }
            for (const cb of [...listeners]) cb();
        };

        const sess: any = {
            name: 'choptest',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => [],
            sdk: {
                getState: () => ({
                    player: { worldX: SPOTS.CATHERBY_TREE_HUB.x, worldZ: SPOTS.CATHERBY_TREE_HUB.z, level: 0, hp: 10, maxHp: 10 },
                    equipment: [],
                    nearbyNpcs: [],
                    nearbyLocs: [],
                    shop: { isOpen: false, shopItems: [] },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => name === 'Fletching'
                    ? { level: levelForXp(fletchingXp), baseLevel: levelForXp(fletchingXp) }
                    : { level: 10, baseLevel: 10 },
                getSkillXp: (name: string) => name === 'Fletching' ? fletchingXp : 0,
                getDialog: () => ({ isOpen: dialogOpen, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: { openShop: async () => ({ success: false }), openBank: async () => ({ success: false }), withdrawItem: async () => ({ success: false }), pickupItem: async () => ({ success: false }) },
            direct: async (act: any) => {
                if (act.type === 'useItemOnItem') {
                    // OpHeldUHandler calls clearPendingAction() -> clears weakQueue!
                    if (weakQueueDueTick !== null) cancelledByOpHeldU++;
                    weakQueueDueTick = null;
                    weakQueueLeft = 0;
                    modalOpen = true;
                    dialogOpen = false;
                } else if (act.type === 'clickComponent' && modalOpen) {
                    modalOpen = false;
                    weakQueueLeft = act.componentId === 8888 ? 5 : 1;
                    weakQueueDueTick = tick + 2;
                } else if (act.type === 'clickDialogOption') {
                    dialogClicks++;
                    dialogOpen = false;
                }
                return { success: true };
            },
        };

        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => true) as any,
            relogSession: (async () => sess) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => { for (let i = 0; i < n; i++) stepTick(); },
            waitUntil: async (_s, pred, opts) => {
                if (pred(sess.sdk.getState())) return true;
                for (let i = 0; i < opts.timeoutTicks; i++) {
                    stepTick();
                    if (pred(sess.sdk.getState())) return true;
                }
                return false;
            },
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: async () => ({ ok: true }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: (name: string) => name.includes('make5') ? 8888 : 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
        };

        await runIronFletchingSpecialist('choptest', { ...DEFAULT_ROUTE_CONFIG, targetLevel: 40, targetXp: xpForLevel(40), capTicks: 30 }, deps);
        expect(cancelledByOpHeldU).toBe(0);
        expect(dialogClicks).toBeGreaterThanOrEqual(1);
        // Must cut across both the level-up pause (after 2 logs) and the next make5 batch (>= 6 logs cut = >= 90 shafts):
        expect(inv.find(i => i.id === OBJ.ARROW_SHAFT)?.count ?? 0).toBeGreaterThanOrEqual(90);
        expect(inv.filter(i => i.id === OBJ.LOGS).length).toBeLessThanOrEqual(17);
    });

    test('hickton_visit_0 with overstocked shelves sets visit0Done and advances to chop_shafts instead of looping', async () => {
        let tick = 10;
        let shopOpen = false;
        let shopOpens = 0;
        let walkedToTrees = false;
        const listeners = new Set<() => void>();
        const inv: InvItem[] = [
            { id: OBJ.COINS, slot: 0, count: 60_000 },
            { id: OBJ.KNIFE, slot: 1, count: 1 },
            { id: OBJ.IRON_AXE, slot: 2, count: 1 },
            { id: OBJ.FEATHER, slot: 3, count: 8_500 },
        ];
        // Every arrowhead shelf is overstocked (curStock > baseStock) -> 0 legal buys on Visit 0:
        const overstockedShop = HICKTON_TIERS.map((t, i) => ({ id: t.tipId, slot: i, count: t.baseStock + 5 }));
        const step = (n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                for (const cb of [...listeners]) cb();
            }
        };
        const sess: any = {
            name: 'v0test',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => [],
            sdk: {
                getState: () => ({
                    player: { worldX: SPOTS.HICKTON.x, worldZ: SPOTS.HICKTON.z, level: 0, hp: 10, maxHp: 10 },
                    equipment: [],
                    nearbyNpcs: [{ index: 7, name: 'Hickton', x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                    nearbyLocs: [],
                    shop: { isOpen: shopOpen, shopItems: overstockedShop },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: () => ({ level: 1, baseLevel: 1 }),
                getSkillXp: () => 0,
                getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: {
                openShop: async () => { shopOpens++; shopOpen = true; return { success: true }; },
                openBank: async () => ({ success: false }),
                withdrawItem: async () => ({ success: false }),
                pickupItem: async () => ({ success: false }),
            },
            direct: async (act: any) => {
                if (act.type === 'closeModal') shopOpen = false;
                return { success: true };
            },
        };
        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => false) as any,
            relogSession: (async () => sess) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => step(n),
            waitUntil: async () => true,
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: (async (_w: any, pts: any[]) => {
                if (pts[0]?.x === SPOTS.CATHERBY_TREE_HUB.x && pts[0]?.z === SPOTS.CATHERBY_TREE_HUB.z) {
                    walkedToTrees = true;
                }
                step(5);
                return { ok: true };
            }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
        };
        await runIronFletchingSpecialist('v0test', { ...DEFAULT_ROUTE_CONFIG, capTicks: 15 }, deps);
        expect(shopOpens).toBe(1);       // Visited Hickton ONCE, did NOT loop hickton_visit_0!
        expect(walkedToTrees).toBe(true); // Advanced straight to chop_shafts!
    });

    test('shop split-buy awaits async guard, Visit 0 empty shelf advances, Hickton skips relog at 0 headless, doRelog waits once on retry, cross-level bank uses goTo & closes bank', async () => {
        let tick = 10;
        let level = 1; // start on Musa ship deck to also prove deck disembark!
        let x: number = SPOTS.MUSA_DECK.x;
        let z: number = SPOTS.MUSA_DECK.z;
        let fletchingXp = XP_99 - 20_000;
        let shopOpen = false;
        let bankOpen = false;
        let bankClosedExplicitly = false;
        let goToLevel2Called = false;
        let disembarkedPlankId = 0;
        let splitResolvedBeforeClose = false;
        let splitDone = false;
        let offlineWaits = 0;
        let relogs = 0;
        const listeners = new Set<() => void>();
        const bankItems: { id: number; count: number }[] = [{ id: OBJ.COINS, count: 15_000 }];
        const inv: InvItem[] = [
            { id: OBJ.KNIFE, slot: 0, count: 1 },
            { id: OBJ.IRON_AXE, slot: 1, count: 1 },
            { id: OBJ.HEADLESS_ARROW, slot: 2, count: 15 },
        ];
        const shopItems = [
            { id: OBJ.BRONZE_TIP, slot: 0, count: 1000 },
            { id: OBJ.IRON_TIP, slot: 1, count: 800 },
            { id: OBJ.STEEL_TIP, slot: 2, count: 600 },
            { id: OBJ.MITHRIL_TIP, slot: 3, count: 400 },
            { id: OBJ.ADAMANT_TIP, slot: 4, count: 200 },
            { id: OBJ.RUNE_TIP, slot: 5, count: 100 },
        ];
        const step = (n = 1) => {
            for (let i = 0; i < n; i++) {
                tick++;
                for (const cb of [...listeners]) cb();
            }
        };

        const sess: any = {
            name: 'edgetest',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => bankItems,
            sdk: {
                getState: () => ({
                    player: { worldX: x, worldZ: z, level, hp: 10, maxHp: 10 },
                    equipment: [],
                    nearbyPlayers: [{ name: 'rival' }], // triggers non-packed closeModal so split-buy completes first
                    nearbyNpcs: [{ index: 9, name: 'Hickton', x: SPOTS.HICKTON.x, z: SPOTS.HICKTON.z, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                    nearbyLocs: level === 1
                        ? [
                            { id: 2081, name: 'Gangplank', x: 2956, z: 3144, distance: 1, optionsWithIndex: [{ text: 'Cross', opIndex: 1 }] },
                            { id: 2082, name: 'Gangplank', x: 2956, z: 3145, distance: 2, optionsWithIndex: [{ text: 'Cross', opIndex: 1 }] },
                        ]
                        : [],
                    shop: { isOpen: shopOpen, shopItems },
                    bank: { isOpen: bankOpen, items: bankItems },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => name === 'Fletching'
                    ? { level: levelForXp(fletchingXp), baseLevel: levelForXp(fletchingXp) }
                    : { level: 10, baseLevel: 10 },
                getSkillXp: (name: string) => name === 'Fletching' ? fletchingXp : 0,
                getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: {
                openShop: async () => { shopOpen = true; return { success: true }; },
                openBank: async () => { bankOpen = true; return { success: true }; },
                closeBank: async () => { bankOpen = false; bankClosedExplicitly = true; return { success: true }; },
                withdrawItem: async (id: number, count: number) => {
                    const i = bankItems.findIndex(b => b.id === id);
                    if (i >= 0) bankItems.splice(i, 1);
                    inv.push({ id, slot: 3, count });
                    // Teleport to Hickton after bank withdrawal so the same harness verifies Hickton shop + 0-headless relog skip:
                    x = SPOTS.HICKTON.x;
                    z = SPOTS.HICKTON.z;
                    level = 0;
                    return { success: true };
                },
                pickupItem: async () => ({ success: false }),
            },
            direct: async (act: any) => {
                if (act.type === 'interactLoc' && DISEMBARK_PLANK_IDS.has(act.locId)) {
                    disembarkedPlankId = act.locId;
                    level = 0;
                    // Move to Lumbridge ground floor so nearestBank is Lumbridge level 2:
                    x = SPOTS.LUMBRIDGE_SPAWN.x;
                    z = SPOTS.LUMBRIDGE_SPAWN.z;
                } else if (act.type === 'shopBuy') {
                    // Simulate async multi-tick Iron Man shop guard split:
                    await Promise.resolve();
                    splitDone = true;
                    const sRow = shopItems.find(r => r.slot === act.slot);
                    if (sRow) {
                        const existing = inv.find(i => i.id === sRow.id);
                        if (existing) (existing as { count: number }).count += act.amount;
                        else inv.push({ id: sRow.id, slot: 10 + act.slot, count: act.amount });
                        sRow.count -= act.amount;
                    }
                } else if (act.type === 'closeModal') {
                    if (shopOpen) splitResolvedBeforeClose = splitDone;
                    shopOpen = false;
                    bankOpen = false;
                } else if (act.type === 'useItemOnItem') {
                    // Consume all 15 headless arrows (leaving headless === 0, XP still < targetXp):
                    const hlIdx = inv.findIndex(i => i.id === OBJ.HEADLESS_ARROW);
                    if (hlIdx >= 0) inv.splice(hlIdx, 1);
                    fletchingXp += 15 * 312.5;
                }
                return { success: true };
            },
        };

        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => true) as any,
            relogSession: (async (_s: any, opts?: { beforeLogin?: () => Promise<void> }) => {
                relogs++;
                // Simulate relogSession invoking beforeLogin twice on login retry -> offlineClock.wait must run only once:
                if (opts?.beforeLogin) {
                    await opts.beforeLogin();
                    await opts.beforeLogin();
                }
                return sess;
            }) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => step(n),
            waitUntil: async () => true,
            offlineClock: () => ({ elapsed: () => offlineWaits, wait: async (n: number) => { offlineWaits += n; }, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: async () => ({ ok: true }) as any,
            goTo: (async (_s: any, _w: any, dest: any) => {
                if (dest.level === 2) {
                    goToLevel2Called = true;
                    x = dest.x;
                    z = dest.z;
                    level = 2;
                }
                return { ok: true };
            }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
        };

        // Run with short cap so after disembark -> Lumbridge L2 bank -> Hickton buy+attach (0 headless left),
        // it attempts to go buy feathers without doing a wasted Hickton relog:
        await runIronFletchingSpecialist('edgetest', { ...DEFAULT_ROUTE_CONFIG, capTicks: 30, maxWallMs: 120 * 60_000 }, deps);
        expect(disembarkedPlankId).toBe(2082);
        expect(goToLevel2Called).toBe(true);
        expect(bankClosedExplicitly).toBe(true);
        expect(splitResolvedBeforeClose).toBe(true);
        expect(relogs).toBe(0); // Skipped wasted relog at Hickton because headless reached 0!

        // Also explicitly test doRelog single-wait guard on login retry:
        let retryWaitCalls = 0;
        let retryWaitTicks = 0;
        const h2 = makeFakeHarness({ fletchingXp: XP_99 - 140_000, coins: 25_000, headless: 1_500 });
        const retryDeps: RuntimeDeps = {
            ...h2.deps,
            relogSession: (async (s0: any, opts?: { beforeLogin?: () => Promise<void> }) => {
                if (opts?.beforeLogin) {
                    await opts.beforeLogin();
                    await opts.beforeLogin(); // simulated login retry
                }
                return h2.deps.relogSession(s0, {});
            }) as any,
            offlineClock: () => ({
                elapsed: () => retryWaitTicks,
                wait: async (n: number) => { retryWaitCalls++; retryWaitTicks += n; },
                dialTicks: 3,
            }),
        };
        const res2 = await runIronFletchingSpecialist('fakeiron', { ...DEFAULT_ROUTE_CONFIG, maxWallMs: 180 * 60_000 }, retryDeps);
        expect(res2.ok).toBe(true);
        expect(retryWaitCalls).toBe(res2.relogs); // waited once per relog despite 2x beforeLogin!
    });

    test('lumbridge_prep: preserves sellable runes when shop open fails and waits at low HP without food', async () => {
        let tick = 10;
        let hp = 3;
        let shopFailCount = 0;
        let pickpocketCalls = 0;
        const droppedSlots: number[] = [];
        const listeners = new Set<() => void>();
        const inv: InvItem[] = [
            { id: 556, slot: 0, count: 10 }, // air runes (sellable AND in STARTER_DROP_IDS)
            { id: OBJ.KNIFE, slot: 1, count: 1 },
        ];
        const step = (n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                for (const cb of [...listeners]) cb();
            }
        };
        const sess: any = {
            name: 'lumbtest',
            client: {},
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankView: () => [],
            sdk: {
                getState: () => ({
                    player: { worldX: SPOTS.LUMBRIDGE_GEN_STORE.x, worldZ: SPOTS.LUMBRIDGE_GEN_STORE.z, level: 0, hp, maxHp: 10 },
                    equipment: [],
                    nearbyNpcs: [
                        { index: 1, name: 'Shop keeper', x: SPOTS.LUMBRIDGE_GEN_STORE.x, z: SPOTS.LUMBRIDGE_GEN_STORE.z, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] },
                        { index: 2, name: 'Man', x: SPOTS.LUMBRIDGE_SPAWN.x, z: SPOTS.LUMBRIDGE_SPAWN.z, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] },
                    ],
                    nearbyLocs: [],
                    shop: { isOpen: false, shopItems: [] },
                    gameMessages: [],
                }),
                getInventory: () => inv.map(i => ({ ...i })),
                getSkill: (name: string) => name === 'Hitpoints' ? { level: hp, baseLevel: 10 } : { level: 1, baseLevel: 1 },
                getSkillXp: () => 0,
                getDialog: () => ({ isOpen: false, isWaiting: false, options: [] }),
                findNearbyLoc: () => undefined,
                findGroundItem: () => undefined,
            },
            bot: {
                openShop: async () => {
                    shopFailCount++;
                    // After 2 failed shop opens, remove air runes so loop advances to low-HP Man pickpocket guard:
                    if (shopFailCount >= 2) inv.splice(0, 1);
                    return { success: false };
                },
                openBank: async () => ({ success: false }),
                withdrawItem: async () => ({ success: false }),
                pickupItem: async () => ({ success: false }),
            },
            direct: async (act: any) => {
                if (act.type === 'dropItem') droppedSlots.push(act.slot);
                if (act.type === 'interactNpc' && act.npcIndex === 2) pickpocketCalls++;
                return { success: true };
            },
        };
        const deps: RuntimeDeps = {
            openBot: async () => sess,
            finish: (async () => false) as any,
            relogSession: (async () => sess) as any,
            logoutSession: async () => 'logged-out',
            waitTicks: async (_s, n) => step(n),
            waitUntil: async () => false,
            offlineClock: () => ({ elapsed: () => 0, wait: async () => {}, dialTicks: 3 }),
            sessionWalker: async () => ({}) as any,
            walkPath: async () => ({ ok: true }) as any,
            goTo: async () => ({ ok: true }) as any,
            getWorld: async () => ({}) as any,
            componentId: () => 8889,
            approveShopBuy: () => true,
            skipTutorialFast: async () => 1,
        };
        await runIronFletchingSpecialist('lumbtest', { ...DEFAULT_ROUTE_CONFIG, capTicks: 25 }, deps);
        expect(shopFailCount).toBeGreaterThanOrEqual(2);
        expect(droppedSlots).toEqual([]); // Must NOT drop sellable runes when openShop failed!
        expect(pickpocketCalls).toBe(0);  // Must NOT pickpocket Man at 3 HP with 0 food!
    });
});
