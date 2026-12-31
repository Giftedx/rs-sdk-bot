import { describe, expect, test } from 'bun:test';
import { levelForXp, xpForLevel } from '../packages/core/src/xp-curve';
import { RELOG_PENALTY_TICKS } from '../packages/core/src/relog-cost';
import {
    AEMAD_IRON_AXE,
    CATHERBY_NORMAL_TREES,
    DEFAULT_ROUTE_CONFIG,
    GERRANT_FEATHER,
    HICKTON_SHOP,
    HICKTON_TIERS,
    NO_PROGRESS_LIMIT_TICKS,
    OBJ,
    SPOTS,
    TICK_MS,
    TickAheadDispatcher,
    USER_EVENT_CAP,
    XP_99,
    assertNotWilderness,
    bankItemsToWithdraw,
    bestFoodSlot,
    buildHicktonShopQueue,
    checkProgress,
    chooseNextCatherbyTree,
    chooseThievingAction,
    countFoodBites,
    determinePhase,
    eatThresholdFor,
    estimateRemainingNeeds,
    heldSellableArrowsFloorValue,
    isInWilderness,
    isLegalIronmanShopBuy,
    legalIronmanBuyableStock,
    nearestBank,
    needsEat,
    parseIronFletchingArgs,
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

describe('runIronFletchingSpecialist end-to-end with in-memory fake Session', () => {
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
