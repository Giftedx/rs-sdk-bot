import { parseSiteToken } from '../../core/src/site-census';
import { shouldWaitOffline } from '../../core/src/wait-offline';
import { describe, expect, test } from 'bun:test';
import { XP_RATE } from '../../core/src/content-facts';
import { startEatGuard } from '../../core/src/eat-guard';
import { registerSessionEater } from '../../core/src/sustain';
import { CAMP_BOWS_KEPT } from '../src/market/stock-staff';
import { attachOwnKillLootGuard, createOwnKillLootGuard } from '../../core/src/loot';
import { PROTECT, startPrayerGuard } from '../../core/src/prayer-guard';
import { BLUE_DRAGON, campDamageBaseline, campForeignDamage, campNpcBlocksLos, RANGED_CAMP_STAGING_ERROR, runRangedCamp, selectCampTarget } from '../src/combat/ranged';
import { runVisibleGroundLoot } from '../src/combat/survivability';
import { blueTripResumes, combatAssetIssues, combatTrip, kitAfterHeal, stagingFoodPlan, tripMeals, validateCombatKit } from '../src/combat/trip-kit';
import {
    AMULET_OF_ACCURACY_ID,
    bonesCanWait,
    AMULET_OF_POWER_ID,
    ANTIDRAGON_SHIELD_ID,
    BLUE_DRAGON_MULTI_SAFE,
    RANGING_GUILD_BOW_SALESMAN,
    DUSTY_KEY_ID,
    MAGIC_SHORTBOW_ID,
    MITHRIL_SPEAR_ID,
    UNIDENTIFIED_GUAM_ID,
    UNIDENTIFIED_RANARR_ID,
    GUAM_LEAF_ID,
    SHARK_ID,
    STUDDED_BODY_ID,
    STUDDED_CHAPS_ID,
    COIF_ID,
    LEATHER_VAMBRACES_ID,
    DRAGONHIDE_CHAPS_ID,
    DRAGON_VAMBRACES_ID,
    WILLOW_LONGBOW_ID,
    WILLOW_LONGBOW_NOTE_ID,
    WILLOW_LONGBOW_RESERVE_HIGH_MAGIC,
    COINS_ID,
    BLUE_TRIP_FOOD_TELEPORT,
    blueTripFoodLimit,
    campLeavesForFood,
    buildBlueDragonTripKit,
    canBlueTripTeleport,
    campOccupied,
    campAttemptPaidXp,
    campMissesInRow,
    huntCounts,
    campYieldedToPlayer,
    tripFailureContinues,
    combineStock,
    computeTripArrowWithdraw,
    CAMP_KILL_ARROWS,
    campMinArrows,
    campShootableArrows,
    needsCampArrowWalk,
    ensureRangedRapidStyle,
    findRecoverableDragonLoot,
    campHasItsBones, parseRangedDragonsOptions,
    selectBlueArrow,
    selectBlueArrowChain,
    selectCampArrowPiles,
    selectBlueDragonFood,
    isCampStagingError,
    eatSharkIfLow,
    collectCampArrows,
    recoverDroppedDragonLoot,
    shouldPrelootDragonTbwtSpear,
    dragonHerbLoot,
    shouldPrelootDragonEadgarRanarr,
    shouldPrelootDragonWatchtowerGuam,
    campLootGains,
    campMayRestock,
    campResumeArrow,
    campRoomStep,
    dropsFishForBone,
    shouldBuryExcessDragonBones,
    excessDragonBonesCount,
    selectBlueDragonExtraWorn,
    planRangingGuildArmourTrip,
    dargaudBuyChunkCost,
    dargaudOakSellProceeds,
    dargaudWillowSellProceeds,
    dargaudVisitBuys,
    planDargaudArrowUpgrade,
    CAMP_REST_TICKS,
    campArrowsAtArmourVisit,
    campArrowsFor,
    campCrowd,
    campRestPays,
    campRestText,
    FUNDED_REFILL_SHARE,
    planEmergencyDargaudArrowRestock,
    restockCoinGoal,
    reclaimAntiDragonShieldFromDuke,
    campBlueDragonKills,
} from '../src/combat/ranged-dragons';

describe('ranged-dragons helpers', () => {
    test('trip audit counts confirmed mixed meals once and still rejects unexplained losses', () => {
        const inventory = [{id:329, name:'Salmon', count:6}, {id:373, name:'Swordfish', count:2}];
        const gameMessages = [{tick:0, type:0, text:'You eat the salmon.'}];
        const meals = tripMeals(() => ({ inventory: structuredClone(inventory), gameMessages }));
        for (let tick = 1; tick <= 7; tick++) {
            const food = inventory[tick < 7 ? 0 : 1]!;
            food.count--;
            gameMessages.push({tick, type:0, text:'You eat the ' + food.name.toLowerCase() + '.'});
            meals.observe();
            meals.observe();
        }
        gameMessages.push({tick:8,type:2,text:'You eat the swordfish.'});
        inventory[1]!.count--;
        meals.observe();
        expect(meals.delta).toEqual({329:-6,373:-1});
        expect(combatAssetIssues({329:6,373:2}, {}, meals.delta)).toEqual([{id:373,actual:-2,expected:-1}]);
    });
    test('campOccupied ignores the account itself and flags any other player', () => {
        expect(campOccupied(undefined, 'IronHaggis')).toBe(false);
        expect(campOccupied([], 'IronHaggis')).toBe(false);
        expect(campOccupied([{ name: 'ironhaggis' }], 'IronHaggis')).toBe(false);
        expect(campOccupied([{ name: 'ironhaggis' }, { name: 'Passerby' }], 'IronHaggis')).toBe(true);
    });

    test('campForeignDamage: HP lost past our Ranged XP (4 per damage x XP_RATE) is another player\'s hit', () => {
        expect(XP_RATE).toBe(25);
        // Our 3 hits of 10 (30 x 4 x 25 = 3,000 XP) take 30 HP: own damage.
        expect(campForeignDamage({ hpAtTarget: 105, hpNow: 75, xpAtTarget: 1000, xpNow: 4000 })).toBe(false);
        // One point of slack for rounding.
        expect(campForeignDamage({ hpAtTarget: 105, hpNow: 74, xpAtTarget: 1000, xpNow: 4000 })).toBe(false);
        // Our 10 damage (1,000 XP) and another player's 20: foreign.
        expect(campForeignDamage({ hpAtTarget: 105, hpNow: 75, xpAtTarget: 1000, xpNow: 2000 })).toBe(true);
        // Damage before any XP of ours.
        expect(campForeignDamage({ hpAtTarget: 105, hpNow: 90, xpAtTarget: 1000, xpNow: 1000 })).toBe(true);
        // At rate 1 the same rule holds on unscaled XP.
        expect(campForeignDamage({ hpAtTarget: 105, hpNow: 75, xpAtTarget: 1000, xpNow: 1120 }, 1)).toBe(false);
    });

    test('campLootGains: the rest of an eaten cake is no dragon loot', () => {
        // Live WeeHaggis: one bite of a cake at the camp failed the trip on "combat asset mismatch 1893, actual 1, expected 2".
        const before = new Map([[1891, 2], [884, 400], [536, 0]]), after = new Map([[1891, 1], [1893, 1], [1895, 1], [884, 410], [536, 1], [1751, 1]]);
        expect(campLootGains(before, after, new Set([884]))).toEqual([[536, 1], [1751, 1]]);
    });

    test('kitAfterHeal: the trip packs the food that the staging heal left', () => {
        // Live WeeHaggis: HP 59 ate both trout of the kit, and the trip failed on "OWN stock missing 333:2".
        const kit = [{ id: 884, count: 400, slot: 13 }, { id: 329, count: 3 }, { id: 333, count: 2 }, { id: 361, count: 3 }];
        const eaten = stagingFoodPlan([{ id: 329, count: 3 }, { id: 333, count: 2 }, { id: 361, count: 3 }], 59, 70, 20).map(f => f.id);
        expect(eaten).toEqual([333]);
        expect(kitAfterHeal(kit, eaten, { 884: 400, 329: 3, 361: 3 })).toEqual([kit[0]!, kit[1]!, kit[3]!]);
        // Food left over is packed in full, and a row that the heal did not touch still fails when it is short.
        expect(kitAfterHeal(kit, eaten, { 884: 400, 329: 3, 333: 9, 361: 3 })).toEqual(kit);
        expect(kitAfterHeal(kit, eaten, { 884: 1, 329: 3, 333: 2, 361: 3 })[0]!.count).toBe(400);
    });

    test('stagingFoodPlan: lift HP to the trip floor with the cheapest owned food', () => {
        // 45 -> 70 needs 25 HP: 3 trout (21) then 1 salmon.
        expect(stagingFoodPlan([{ id: 333, count: 3 }, { id: 329, count: 149 }], 45, 70, 20)).toEqual([{ id: 333, n: 3 }, { id: 329, n: 1 }]);
        expect(stagingFoodPlan([{ id: 329, count: 149 }], 45, 70, 20)).toEqual([{ id: 329, n: 3 }]);
        expect(stagingFoodPlan([{ id: 329, count: 149 }], 80, 70, 20)).toEqual([]);
        expect(stagingFoodPlan([{ id: 329, count: 149 }], 45, 70, 2)).toEqual([{ id: 329, n: 2 }]);
    });

    test('a camp without food goes to the bank before the HP floor ends the stage', () => {
        const at = { hp: 85, food: 0, kills: 21, bankFood: 40 };
        expect(campLeavesForFood(at)).toBe(true);
        for (const stays of [{ hp: 88 }, { food: 1 }, { kills: 0 }, { bankFood: 0 }]) expect(campLeavesForFood({ ...at, ...stays })).toBe(false);
    });
    test('blueTripFoodLimit: walk carries 8 food, teleport carries 5 to preserve 18 loot slots unless SHARKS or KEEP_HIDES set it', () => {
        expect(blueTripFoodLimit({ sharks: 2 })).toBe(8);
        expect(blueTripFoodLimit({ sharks: 2 }, true)).toBe(BLUE_TRIP_FOOD_TELEPORT);
        expect(BLUE_TRIP_FOOD_TELEPORT).toBe(5);
        expect(blueTripFoodLimit({ sharks: 2 }, true, true)).toBe(10);
        expect(blueTripFoodLimit({ sharks: 2, explicitSharks: true }, true, true)).toBe(2);
        expect(blueTripFoodLimit({ sharks: 2, explicitSharks: true }, true)).toBe(2);
        expect(blueTripFoodLimit({ sharks: 6, keepAllHides: true }, true)).toBe(6);
    });

    test('canBlueTripTeleport enforces Magic level, home runes, and WALK_RESERVE_COUNTS holds', () => {
        const faladorStock = { 563: 28, 556: 3, 555: 1 };
        expect(canBlueTripTeleport({ returnBy: 'walk', home: 'falador' }, faladorStock, 99)).toBe(false);
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'falador' }, faladorStock, 36)).toBe(false);
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'falador' }, faladorStock, 37)).toBe(true);
        // Reserve 27 laws: 28 - 27 = 1 law spare -> allowed; 27 - 27 = 0 -> falls back to walk.
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'falador' }, faladorStock, 91, { lawrune: 27 })).toBe(true);
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'falador' }, { ...faladorStock, 563: 27 }, 91, { lawrune: 27 })).toBe(false);
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'falador' }, { ...faladorStock, 556: 2 }, 91)).toBe(false);
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'falador' }, { ...faladorStock, 555: 0 }, 91)).toBe(false);
        // Varrock teleport needs Magic 25 and fire rune (554), not water.
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'varrock' }, { 563: 1, 556: 3, 554: 1 }, 25)).toBe(true);
        expect(canBlueTripTeleport({ returnBy: 'teleport', home: 'varrock' }, { 563: 1, 556: 3, 554: 1 }, 24)).toBe(false);
    });

    test('skip extra pickup walks only with enough stock for the XP goal and the entry reserve', () => {
        expect(needsCampArrowWalk(650, 122058)).toBe(false);
        expect(needsCampArrowWalk(580, 122058)).toBe(false);
        expect(needsCampArrowWalk(579, 122058)).toBe(true);
        expect(needsCampArrowWalk(140, 105 * 4 * XP_RATE + 1)).toBe(true);
        expect(needsCampArrowWalk(140, 105 * 4 * XP_RATE)).toBe(false);
        expect(needsCampArrowWalk(650, undefined)).toBe(true);
    });

    test('the camp counts only the arrows it can shoot, and starts a kill with 30', () => {
        const held = new Map([[888, 1], [886, 1], [884, 99]]), of = (id: number) => held.get(id) ?? 0;
        expect(campShootableArrows([888, 886, 884], 884, of)).toBe(99);
        expect(campShootableArrows([888, 886, 884], 886, of)).toBe(100);
        expect(campShootableArrows([], 884, of)).toBe(99);
        expect(campMinArrows(CAMP_KILL_ARROWS, undefined)).toBe(30);
        expect(campMinArrows(CAMP_KILL_ARROWS, 50_000)).toBe(30);
    });
    test('campMinArrows lowers the floor for the final 1-2 kills while preserving minArrows for full trips and bone goals', () => {
        expect(campMinArrows(100, undefined)).toBe(100);
        expect(campMinArrows(100, 3_000)).toBe(30);
        expect(campMinArrows(100, 14_000)).toBe(60);
        expect(campMinArrows(100, 30_000)).toBe(90);
        expect(campMinArrows(100, 50_000)).toBe(100);
        expect(campMinArrows(100, 0)).toBe(100);
    });

    test('selectCampArrowPiles: own arrow piles near the safespot, nearest first, worth a walk', () => {
        const safe = { x: 2904, z: 9808 };
        const piles = [
            { id: 884, x: 2910, z: 9808, count: 6 },
            { id: 884, x: 2905, z: 9806, count: 3 },
            { id: 884, x: 2920, z: 9808, count: 40 }, // past 8 tiles
            { id: 884, x: 2906, z: 9809, count: 9, reachable: false },
            { id: 536, x: 2905, z: 9808, count: 1 },
        ];
        expect(selectCampArrowPiles(piles, safe, 884).map(p => p.x)).toEqual([2905, 2910]);
        // Under 5 arrows in reach: not worth leaving the safespot.
        expect(selectCampArrowPiles([{ id: 884, x: 2905, z: 9806, count: 3 }], safe, 884)).toEqual([]);
    });

    test('huntCounts: a bitten cake is food, not loot, and the arrows and bones count', () => {
        const before = new Map([[1891, 3], [884, 400], [536, 11]]), after = new Map([[1891, 1], [1893, 1], [1895, 1], [884, 350], [536, 11], [534, 2]]);
        expect(huntCounts(before, after, [884])).toEqual({ used: { 884: 50 }, drops: { 534: 2 } });
    });
    test('campAttemptPaidXp: an uncredited kill that paid Ranged XP is not a miss', () => {
        expect(campAttemptPaidXp({ injured: false, rangedXp: 10500 })).toBe(true);
        expect(campAttemptPaidXp({ injured: false, rangedXp: 0 })).toBe(false);
        expect(campAttemptPaidXp({ injured: true, rangedXp: 10500 })).toBe(false);
        // Five misses in a row end the camp. A paid attempt starts the count again, and a dragon left to its player adds none.
        const attempts = [...'mmmmpmyymmm'].map(c => ({ paid: c === 'p', yielded: c === 'y' }));
        expect(attempts.reduce<number>(campMissesInRow, 0)).toBe(4);
        expect(campMissesInRow(4, { paid: false, yielded: false })).toBe(5);
    });

    test('tripFailureContinues: a banked trip with XP starts the next trip', () => {
        expect(tripFailureContinues({ banked: true, escaped: false }, 143100)).toBe(true);
        expect(tripFailureContinues({ banked: true, escaped: false }, 0)).toBe(false);
        expect(tripFailureContinues({ banked: false, escaped: false }, 143100)).toBe(false);
        expect(tripFailureContinues({ banked: true, escaped: true }, 143100)).toBe(false);
    });

    test('campYieldedToPlayer: another player before any kill is not a miss', () => {
        // An isolation refusal or a foreign player before a witnessed kill yields without a miss; injury or a seen kill does not.
        expect(campYieldedToPlayer({ foreign: false, injured: false, witness: false, failure: 'Error: isolated camp required for exclusive kill credit' })).toBe(true);
        expect(campYieldedToPlayer({ foreign: true, injured: false, witness: false, failure: '' })).toBe(true);
        expect(campYieldedToPlayer({ foreign: true, injured: true, witness: false, failure: '' })).toBe(false);
        expect(campYieldedToPlayer({ foreign: true, injured: false, witness: true, failure: '' })).toBe(false);
        expect(campYieldedToPlayer({ foreign: false, injured: false, witness: false, failure: 'camp kill not credited' })).toBe(false);
    });

    test('selectBlueArrow prefers specified arrow or highest owned tier >= minCount', () => {
        expect(selectBlueArrow({ 882: 2000, 884: 1578, 888: 500 })).toEqual({ id: 888, name: 'mithril_arrow', count: 500 });
        expect(selectBlueArrow({ 882: 2000, 884: 1578, 888: 500 }, 'iron_arrow')).toEqual({ id: 884, name: 'iron_arrow', count: 1578 });
        expect(selectBlueArrow({ 884: 99 }, 'iron_arrow', 100)).toBeUndefined();
        expect(selectBlueArrow({ 884: 100 }, 'iron_arrow', 100)).toEqual({ id: 884, name: 'iron_arrow', count: 100 });
    });

    test('computeTripArrowWithdraw caps per trip at 2000 and rejects below minArrows', () => {
        expect(computeTripArrowWithdraw(99, 100)).toBe(0);
        expect(computeTripArrowWithdraw(1578, 100)).toBe(1578);
        expect(computeTripArrowWithdraw(3500, 100)).toBe(2000);
    });

    test('buildBlueDragonTripKit equips shield in slot 5 for dungeon entry and keeps MSB in pack', () => {
        const kit = buildBlueDragonTripKit({
            arrow: { id: 884, name: 'iron_arrow' },
            arrows: 1500,
            sharks: 2,
            home: 'falador',
            teleportRunes: false,
        });
        expect(kit.find(k => k.id === MAGIC_SHORTBOW_ID)).toEqual({ id: 861, count: 1, native: 'magic_shortbow' });
        expect(kit.find(k => k.id === ANTIDRAGON_SHIELD_ID)).toEqual({ id: 1540, count: 1, slot: 5, native: 'antidragonbreathshield' });
        expect(kit.find(k => k.id === 884)).toEqual({ id: 884, count: 1500, slot: 13, native: 'iron_arrow' });
        expect(kit.find(k => k.id === DUSTY_KEY_ID)?.count).toBe(1);
        expect(kit.find(k => k.id === SHARK_ID)?.count).toBe(2);
        expect(kit.some(k => k.id === 563)).toBe(false);
    });

    test('combineStock sums bank, inventory, and equipment accurately', () => {
        const stock = combineStock(
            [{ id: 884, count: 1000 }, { id: 385, count: 4 }],
            [{ id: 1590, count: 1 }, { id: 385, count: 1 }],
            [{ id: 884, count: 500 }, { id: 1540, count: 1 }],
        );
        expect(stock).toEqual({ 884: 1500, 385: 5, 1590: 1, 1540: 1 });
    });

    test('parseRangedDragonsOptions validates targets and defaults to strict Falador walk', () => {
        const defaults = parseRangedDragonsOptions([], {});
        expect(defaults).toMatchObject({
            targetLevel: 99,
            home: 'falador',
            returnBy: 'walk',
            tripCap: 6000,
            sharks: 2,
            killsPerTrip: 13,
            minArrows: 100,
            makeMsbIfMissing: true,
        });
        expect(parseRangedDragonsOptions(['75', 'CAP=12000', 'TRIP_CAP=6000', 'ARROW=iron_arrow', 'RETURN_BY=teleport'], {})).toMatchObject({
            targetLevel: 75,
            cap: 12000,
            tripCap: 6000,
            arrow: 'iron_arrow',
            returnBy: 'teleport',
        });
        expect(parseRangedDragonsOptions(['99', 'DRAGON_BONES_MIN=1'], {})).toMatchObject({ targetLevel: 99, dragonBonesMin: 1 });
        expect(parseRangedDragonsOptions([], {}).dragonBonesMin).toBeUndefined();
        expect(() => parseRangedDragonsOptions(['DRAGON_BONES_MIN=-1'], {})).toThrow();
        // The kept bones add no trip, so the camp goes on with the burial of the others.
        const keep = parseRangedDragonsOptions(['99', 'KEEP_BONES=9'], {});
        expect([keep.keepBones, keep.dragonBonesMin, shouldBuryExcessDragonBones(keep)]).toEqual([9, undefined, true]);
        expect(() => parseRangedDragonsOptions(['KEEP_BONES=-1'], {})).toThrow();
        // The camp hands over to the baby dragons at its bones, so the hunt needs a number of bones.
        expect(parseRangedDragonsOptions(['99', 'KEEP_BONES=11', 'AFTER_BONES=babies'], {}).afterBones).toBe('babies');
        expect(keep.afterBones).toBeUndefined();
        for (const args of [['AFTER_BONES=babies'], ['KEEP_BONES=11', 'AFTER_BONES=giants']]) expect(() => parseRangedDragonsOptions(args, {})).toThrow();
        const inHand = (bones: number, hides: number) => campHasItsBones({ bones, keep: 11, hides, hidesNeeded: 1 });
        expect([inHand(10, 1), inHand(11, 0), inHand(11, 1)]).toEqual([false, false, true]);
        expect(() => parseRangedDragonsOptions(['40'], {})).toThrow();
        expect(() => parseRangedDragonsOptions(['99'], { TRIP_CAP: '15000' })).toThrow();
    });

    test('buildBlueDragonTripKit includes studded ranged armor and amulet_of_accuracy that pass tier20/amulet kit validation', () => {
        const kit = buildBlueDragonTripKit({
            arrow: { id: 884, name: 'iron_arrow' },
            arrows: 1000,
            sharks: 1,
            home: 'falador',
            teleportRunes: false,
            extraWorn: [
                { id: AMULET_OF_ACCURACY_ID, count: 1, slot: 2, native: 'amulet_of_accuracy' },
                { id: STUDDED_BODY_ID, count: 1, slot: 4, native: 'studded_body' },
                { id: STUDDED_CHAPS_ID, count: 1, slot: 7, native: 'studded_chaps' },
            ],
        });
        expect(kit.find(k => k.id === AMULET_OF_ACCURACY_ID)).toEqual({ id: 1478, count: 1, slot: 2, native: 'amulet_of_accuracy' });
        expect(kit.find(k => k.id === STUDDED_BODY_ID)).toEqual({ id: 1133, count: 1, slot: 4, native: 'studded_body' });
        expect(kit.find(k => k.id === STUDDED_CHAPS_ID)).toEqual({ id: 1097, count: 1, slot: 7, native: 'studded_chaps' });
        const requirements = validateCombatKit(kit);
        expect(requirements).toContainEqual({ skill: 'Ranged', level: 20 });
        expect(BLUE_DRAGON_MULTI_SAFE).toEqual({ x: 2904, z: 9808 });
    });

    test('campNpcBlocksLos flags intervening baby/adult dragons while ignoring the target itself and dead NPCs', () => {
        const safe = { x: 2903, z: 9808 };
        const target = { index: 10, id: 55, hp: 105, x: 2899, z: 9799, tileX: 2897, tileZ: 9797 };
        const babyBlocking = { index: 20, id: 52, hp: 50, x: 2901, z: 9803, tileX: 2901, tileZ: 9803 };
        const babyDead = { ...babyBlocking, hp: 0 };
        const babyAside = { index: 21, id: 52, hp: 50, x: 2908, z: 9805, tileX: 2908, tileZ: 9805 };
        const sizeOf = (id: number) => (id === 55 ? 4 : id === 52 ? 2 : 1);
        expect(campNpcBlocksLos(safe, target, 4, [target, babyAside], sizeOf)).toBe(false);
        expect(campNpcBlocksLos(safe, target, 4, [target, babyBlocking], sizeOf)).toBe(true);
        expect(campNpcBlocksLos(safe, target, 4, [target, babyDead], sizeOf)).toBe(false);
    });

    test('findRecoverableDragonLoot returns reachable bones/hides within camp radius sorted by distance from safespot', () => {
        const items = [
            { id: 536, x: 2890, z: 9800, count: 1, reachable: true },  // dist 14 > 12 (excluded)
            { id: 536, x: 2901, z: 9805, count: 1, reachable: false }, // unreachable (excluded)
            { id: 1751, x: 2899, z: 9804, count: 1, reachable: true }, // hide dist 5
            { id: 536, x: 2899, z: 9804, count: 1, reachable: true },  // bone dist 5 (2899,9804 failure tile)
            { id: 884, x: 2899, z: 9804, count: 5, reachable: true },  // non-loot arrow (excluded)
        ];
        expect(findRecoverableDragonLoot(items, BLUE_DRAGON_MULTI_SAFE, [536])).toEqual([
            { id: 536, x: 2899, z: 9804, count: 1, reachable: true },
        ]);
        expect(findRecoverableDragonLoot(items, BLUE_DRAGON_MULTI_SAFE, [536, 1751])).toEqual([
            { id: 1751, x: 2899, z: 9804, count: 1, reachable: true },
            { id: 536, x: 2899, z: 9804, count: 1, reachable: true },
        ]);
    });

    test('selectBlueDragonFood prefers sharks and falls back to karambwan/salmon/trout when sharks are absent', () => {
        expect(selectBlueDragonFood({ 385: 5, 3144: 3, 329: 20 }, 2)).toEqual([
            { id: 385, count: 2, native: 'shark' },
        ]);
        expect(selectBlueDragonFood({ 3144: 1, 329: 10, 333: 10 }, 3)).toEqual([
            { id: 3144, count: 1, native: 'tbwt_cooked_karambwan' },
            { id: 329, count: 2, native: 'salmon' },
        ]);
        expect(selectBlueDragonFood({ 329: 5 }, 0)).toEqual([]);

        const kit = buildBlueDragonTripKit({
            arrow: { id: 884, name: 'iron_arrow' },
            arrows: 1000,
            sharks: 1,
            home: 'falador',
            teleportRunes: false,
            foodItems: [{ id: 3144, count: 1, native: 'tbwt_cooked_karambwan' }],
        });
        expect(kit.find(k => k.id === 3144)).toEqual({ id: 3144, count: 1, native: 'tbwt_cooked_karambwan' });
        expect(kit.some(k => k.id === SHARK_ID)).toBe(false);
        expect(validateCombatKit(kit).length).toBeGreaterThanOrEqual(0);
    });

    test('ensureRangedRapidStyle skips send when already Rapid (1) and dispatches style 1 otherwise', async () => {
        let style = 1;
        let sends = 0;
        const callbacks = new Set<() => void>();
        const mkSession = (useSdkMethod: boolean) => ({
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            sdk: {
                getState: () => ({ combatStyle: { currentStyle: style } }),
                ...(useSdkMethod ? { sendSetCombatStyle: async (v: number) => { sends++; style = v; return { success: true }; } } : {}),
            },
            direct: async (a: any) => {
                if (a.type === 'setCombatStyle') { sends++; style = a.style; }
                return { success: true };
            },
        }) as any;

        expect(await ensureRangedRapidStyle(mkSession(true))).toBe(true);
        expect(sends).toBe(0);

        style = 0;
        expect(await ensureRangedRapidStyle(mkSession(true))).toBe(true);
        expect(style).toBe(1);
        expect(sends).toBe(1);

        style = 2;
        sends = 0;
        expect(await ensureRangedRapidStyle(mkSession(false))).toBe(true);
        expect(style).toBe(1);
        expect(sends).toBe(1);
    });
});

test('with no arrows left the camp ends well only when Ranged is done and no quest bone is short', () => {
    expect(bonesCanWait({ targetReached: true, prayerBones: true, dragonBones: 1, dragonBonesMin: 0 })).toBe(true);
    expect(bonesCanWait({ targetReached: false, prayerBones: true, dragonBones: 1, dragonBonesMin: 0 })).toBe(false);
    expect(bonesCanWait({ targetReached: true, prayerBones: true, dragonBones: 0, dragonBonesMin: 1 })).toBe(false);
    expect(bonesCanWait({ targetReached: true, prayerBones: false, dragonBones: 9, dragonBonesMin: 0 })).toBe(false);
});

describe('camp staging error', () => {
    test('a failed camp entry check is recognised so the trip keeps its counts', () => {
        expect(isCampStagingError(Error(`${RANGED_CAMP_STAGING_ERROR}: position 2899,9804`))).toBe(true);
        expect(isCampStagingError(`Error: ${RANGED_CAMP_STAGING_ERROR}: kit weapon=861 ammo=884 quiver=40`)).toBe(false);
        expect(isCampStagingError(Error('auto-retaliate state unknown'))).toBe(false);
    });
});

describe('eatSharkIfLow', () => {
    test('the eat target stops at the account maximum Hitpoints', async () => {
        let eats = 0;
        const s = {
            tick: () => 0,
            onTick: () => () => {},
            sdk: {
                getState: () => ({}),
                getSkill: () => ({ level: 50, baseLevel: 50 }),
                getInventory: () => [{ id: 329, count: 1, slot: 0 }],
            },
            direct: async () => { eats++; return { success: true }; },
        } as any;
        expect(await eatSharkIfLow(s, 70)).toBe(0);
        expect(eats).toBe(0);
    });
});

describe('collectCampArrows', () => {
    test('a refused pile is skipped for the pass and the next own pile is still picked up', async () => {
        const safe = { x: 2904, z: 9808 };
        const IRON = 884;
        let ground = [
            { id: IRON, x: 2903, z: 9808, count: 10, reachable: true },
            { id: IRON, x: 2901, z: 9808, count: 20, reachable: true },
        ];
        const inventory: { id: number; count: number; slot: number }[] = [];
        const pickups: string[] = [];
        const callbacks = new Set<() => void>();
        const pos = { worldX: safe.x, worldZ: safe.z };
        const s = {
            tick: () => 0,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            sdk: {
                getState: () => ({ player: { ...pos, level: 0, isDead: false }, groundItems: ground }),
                getGroundItems: () => ground,
                getInventory: () => inventory,
                getEquipment: () => [{ slot: 3, id: 861, count: 1 }, { slot: 5, id: 1540, count: 1 }, { slot: 13, id: IRON, count: 100 }],
                getSkill: () => ({ level: 99 }),
                sendPickup: async (x: number, z: number, id: number) => {
                    pickups.push(`${x},${z}`);
                    if (x === 2903) return { success: false };
                    const pile = ground.find(g => g.x === x && g.z === z && g.id === id)!;
                    ground = ground.filter(g => g !== pile);
                    inventory.push({ id, count: pile.count, slot: 0 });
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { pos.worldX = x; pos.worldZ = z; return { success: true }; },
            },
        } as any;
        const got = await collectCampArrows(s, safe, IRON, () => false, () => false);
        expect(got).toBe(20);
        expect(pickups).toEqual(['2903,9808', '2901,9808']);
    });
});

describe('ranged-dragons camp idle', () => {
    const dragon = (over: Record<string, unknown> = {}): any => ({
        id: 55, index: 1412, x: 2899, z: 9802, tileX: 2899, tileZ: 9802, distance: 6, hp: 105, maxHp: 105, inCombat: false,
        targetIndex: -1, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }], ...over,
    });
    const profile = { ...BLUE_DRAGON, safe: BLUE_DRAGON_MULTI_SAFE };

    test('the damage baseline is taken at the aim: arrows in flight are not foreign damage', () => {
        // Bench extra:ranged-dragons-97 seed 7: the aim at 1412 (no health bar) at XP 879770; the first visible HP was
        // 101 at XP 881270 (the XP of 11 damage, fired), and 4 ticks later HP 90 at the same XP.
        const aimed = campDamageBaseline(dragon({ hp: null, maxHp: null }), BLUE_DRAGON, undefined, 879_770);
        expect(aimed).toEqual({ index: 1412, hp: 105, xp: 879_770 });
        expect(campForeignDamage({ hpAtTarget: aimed.hp!, hpNow: 90, xpAtTarget: aimed.xp, xpNow: 881_270 })).toBe(false);
        // The baseline at the first visible HP reads the same kill as another player's hits.
        expect(campForeignDamage({ hpAtTarget: 101, hpNow: 90, xpAtTarget: 881_270, xpNow: 881_270 })).toBe(true);
        // Another player's hits still show: HP 60 with the XP of 15 damage.
        expect(campForeignDamage({ hpAtTarget: aimed.hp!, hpNow: 60, xpAtTarget: aimed.xp, xpNow: 881_270 })).toBe(true);
        expect(campDamageBaseline(dragon({ hp: 71 }), BLUE_DRAGON, undefined, 5).hp).toBe(71);
        expect(campDamageBaseline(dragon({ hp: null, maxHp: null }), BLUE_DRAGON, new Set([1412]), 5).hp).toBeUndefined();
    });

    test('a dragon this account damaged stays a target; one another player fights does not', () => {
        const hurt = dragon({ hp: 71, inCombat: true, targetIndex: 32769 });
        expect(selectCampTarget([hurt], profile, 1)).toBeUndefined();
        expect(selectCampTarget([hurt], profile, 1, undefined, new Set([1412]))?.index).toBe(1412);
        // Dropped its target (-1) but still in combat: ours to finish.
        expect(selectCampTarget([dragon({ hp: 40, inCombat: true, targetIndex: -1 })], profile, 1, undefined, new Set([1412]))?.index).toBe(1412);
        // A claimed dragon that now fights another player is left alone.
        expect(selectCampTarget([dragon({ hp: 40, inCombat: true, targetIndex: 32770 })], profile, 1, undefined, new Set([1412]))).toBeUndefined();
        // The claimed dragon goes before a fresh one: it frees its spawn first.
        const fresh = dragon({ index: 1416, x: 2904, z: 9802, tileX: 2904, tileZ: 9802, distance: 4 });
        const left = dragon({ hp: 40, inCombat: true, targetIndex: -1 });
        expect(selectCampTarget([fresh, left], profile, 1, undefined, new Set([1412]))?.index).toBe(1412);
        expect(selectCampTarget([fresh, left], profile, 1)?.index).toBe(1416);
    });

    test('a run that starts between the gate and the safespot with its kit walks on to the safespot', () => {
        const inv = [{ id: ANTIDRAGON_SHIELD_ID, count: 1 }, { id: 373, count: 1 }];
        const eq = [{ id: MAGIC_SHORTBOW_ID, count: 1, slot: 3 }, { id: 884, count: 400, slot: 13 }];
        const from = (worldX: number, worldZ: number) => campResumeArrow({ arrow: 'iron_arrow', minArrows: 100 }, { worldX, worldZ, level: 0 }, inv, eq, 99);
        for (const [x, z] of [[2904, 9803], [2923, 9803], [2913, 9803], [2904, 9808]] as const) expect(from(x, z)).toMatchObject({ id: 884, count: 400 });
        // Before the gate, on the way from the ladder, and at the bank.
        for (const [x, z] of [[2924, 9803], [2889, 9831], [2885, 9797], [2945, 3368]] as const) expect(from(x, z)).toBeUndefined();
    });

    test('a run that resumed at the camp buys arrows again after its first trip', () => {
        expect(campMayRestock({ resumed: true, trips: 0, restocks: 0 })).toBe(false);
        expect(campMayRestock({ resumed: true, trips: 1, restocks: 0 })).toBe(true);
        expect(campMayRestock({ resumed: false, trips: 0, restocks: 5 })).toBe(true);
        expect(campMayRestock({ resumed: false, trips: 2, restocks: 6 })).toBe(false);
    });

    test('a run that starts on the safespot with its kit resumes there', () => {
        const at = { worldX: 2904, worldZ: 9808, level: 0 };
        const inv = [{ id: ANTIDRAGON_SHIELD_ID, count: 1 }, { id: DUSTY_KEY_ID, count: 1 }, { id: 373, count: 1 }];
        const eq = [{ id: MAGIC_SHORTBOW_ID, count: 1, slot: 3 }, { id: 884, count: 400, slot: 13 }];
        const o = { arrow: 'iron_arrow' as const, minArrows: 100 };
        expect(campResumeArrow(o, at, inv, eq, 99)).toEqual({ id: 884, name: 'iron_arrow', count: 400 });
        expect(campResumeArrow(o, { ...at, worldX: 2945, worldZ: 3368 }, inv, eq, 99)).toBeUndefined();
        expect(campResumeArrow(o, at, inv.filter(i => i.id !== ANTIDRAGON_SHIELD_ID), eq, 99)).toBeUndefined();
        expect(campResumeArrow(o, at, inv, [eq[0]!, { id: 884, count: 99, slot: 13 }], 99)).toBeUndefined();
        expect(campResumeArrow({ ...o, arrow: 'mithril_arrow' }, at, inv, eq, 99)).toBeUndefined();
        expect(campResumeArrow(o, at, inv.filter(i => i.id !== 373), eq, 40)).toBeUndefined();
        expect(blueTripResumes('blue', { resumeAtSafe: true, safe: BLUE_DRAGON_MULTI_SAFE }, at)).toBe(true);
        expect(blueTripResumes('blue', { safe: BLUE_DRAGON_MULTI_SAFE }, at)).toBe(false);
        expect(blueTripResumes('kbd', { resumeAtSafe: true, safe: BLUE_DRAGON_MULTI_SAFE }, at)).toBe(false);
    });
});

describe('dragon off-safespot loot melee protection', () => {
    const attachGuard = (s: any, activePrayers: boolean[]) => {
        const origDirect = s.direct;
        const exec = (act: any) => {
            if (act?.type === 'togglePrayer' && typeof act.prayerIndex === 'number') {
                activePrayers[act.prayerIndex] = !activePrayers[act.prayerIndex];
            }
            return { success: true };
        };
        s.client = { ...(s.client ?? {}), executeBotAction: exec };
        s.direct = async (act: any) => {
            exec(act);
            return origDirect ? origDirect(act) : { success: true };
        };
        return startPrayerGuard(s, { every: 3, calmTicks: 1 });
    };

    test('collectCampArrows activates Protect from Melee before pickupItem leaves the safespot and releases it after returning', async () => {
        const safe = { x: 2904, z: 9808 };
        const IRON = 884;
        let tick = 0;
        let ground = [{ id: IRON, x: 2899, z: 9804, count: 20, reachable: true }];
        const inventory: { id: number; count: number; slot: number }[] = [];
        const callbacks = new Set<() => void>();
        const pos = { worldX: safe.x, worldZ: safe.z };
        const activePrayers: boolean[] = Array(20).fill(false);
        let meleeActiveAtPickup = false;
        let meleeHeldAtWalkBack = false;
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            sdk: {
                getState: () => ({
                    tick,
                    player: { ...pos, level: 0, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } },
                    skills: [{ name: 'Prayer', level: 76, baseLevel: 76 }, { name: 'Hitpoints', level: 99, baseLevel: 99 }],
                    nearbyNpcs: [],
                    nearbyPlayers: [],
                    groundItems: ground,
                    inventory,
                    equipment: [{ slot: 5, id: ANTIDRAGON_SHIELD_ID, count: 1 }, { slot: 13, id: IRON, count: 100 }],
                    gameMessages: [],
                    combatEvents: [],
                    dialog: { isOpen: false, options: [], isWaiting: false },
                    interface: { isOpen: false },
                    bank: { isOpen: false },
                    shop: { isOpen: false },
                    modalOpen: false,
                    prayers: { activePrayers, prayerPoints: 76, prayerLevel: 76 },
                }),
                getGroundItems: () => ground,
                getInventory: () => inventory,
                getEquipment: () => [{ slot: 5, id: ANTIDRAGON_SHIELD_ID, count: 1 }, { slot: 13, id: IRON, count: 100 }],
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                sendPickup: async (x: number, z: number, id: number) => {
                    s.client.executeBotAction({ type: 'pickupItem', x, z, itemId: id });
                    meleeActiveAtPickup = activePrayers[PROTECT.melee] === true;
                    pos.worldX = x;
                    pos.worldZ = z;
                    const pile = ground.find(g => g.x === x && g.z === z && g.id === id)!;
                    ground = ground.filter(g => g !== pile);
                    inventory.push({ id, count: pile.count, slot: 0 });
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => {
                    s.client.executeBotAction({ type: 'walkTo', x, z });
                    meleeHeldAtWalkBack = activePrayers[PROTECT.melee] === true;
                    pos.worldX = x;
                    pos.worldZ = z;
                    return { success: true };
                },
            },
        } as any;
        const guard = attachGuard(s, activePrayers);
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const got = await collectCampArrows(s, safe, IRON, () => false, () => false);
            expect(got).toBe(20);
            expect(meleeActiveAtPickup).toBe(true);
            expect(meleeHeldAtWalkBack).toBe(true);
            for (let i = 0; i < 4; i++) { tick++; for (const cb of [...callbacks]) cb(); }
            expect(activePrayers[PROTECT.melee]).toBe(false);
        } finally {
            clearInterval(timer);
            guard.stop();
        }
    });

    test('runRangedCamp activates Protect from Melee before pickupItem leaves the Blue Dragon safespot and releases it in cleanup', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        const activePrayers: boolean[] = Array(20).fill(false);
        let meleeActiveAtPickup = false;
        let rangedXp = 1000;
        const player = { name: 'Ranger', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const dragon: any = {
            id: 55, index: 10, name: 'Blue dragon', x: 2895, z: 9796, tileX: 2895, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 200, slot: 13 },
        ];
        const ground: any[] = [];
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: id === 536 ? 500 : 1000, stackable: false }) },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) {
                            eq.splice(eq.indexOf(bow), 1);
                            inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    } else if (row?.id === MAGIC_SHORTBOW_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const sh = eq.find(e => e.slot === 5);
                        if (sh) {
                            eq.splice(eq.indexOf(sh), 1);
                            inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick,
                    player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 99, baseLevel: 99 },
                        { name: 'Prayer', level: 76, baseLevel: 76 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dragon],
                    nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [],
                    combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false,
                    modalOpen: false,
                    interface: { isOpen: false },
                    bank: { isOpen: false },
                    shop: { isOpen: false },
                    prayers: { activePrayers, prayerPoints: 76, prayerLevel: 76 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Ranged' ? rangedXp : 0,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    rangedXp += BLUE_DRAGON.hp * 4;
                    dragon.hp = 0;
                    dragon.animId = BLUE_DRAGON.deathAnim;
                    ground.push(
                        { id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                        { id: 1751, name: 'Blue dragonhide', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                    );
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    s.client.executeBotAction({ type: 'pickupItem', x, z, itemId: id });
                    if (id === 536) meleeActiveAtPickup = activePrayers[PROTECT.melee] === true;
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 1 });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => {
                    s.client.executeBotAction({ type: 'walkTo', x, z });
                    player.worldX = x;
                    player.worldZ = z;
                    return { success: true };
                },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const guard = attachGuard(s, activePrayers);
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await runRangedCamp(s, BLUE_DRAGON, { cap: 100, returnSafe: false, keepRetaliateOff: true, shootable: () => true });
            expect(res.ok).toBe(true);
            expect(meleeActiveAtPickup).toBe(true);
            for (let i = 0; i < 4; i++) { tick++; for (const cb of [...callbacks]) cb(); }
            expect(activePrayers[PROTECT.melee]).toBe(false);
        } finally {
            clearInterval(timer);
            guard.stop();
        }
    });

    test('recoverDroppedDragonLoot activates Protect from Melee before pickupItem leaves the safespot and releases it on return', async () => {
        const safe = { x: 2904, z: 9808 };
        let tick = 0;
        let ground = [{ id: 536, name: 'Dragon bones', x: 2899, z: 9804, count: 1, reachable: true }];
        const inventory: { id: number; count: number; slot: number }[] = [];
        const callbacks = new Set<() => void>();
        const pos = { worldX: safe.x, worldZ: safe.z };
        const activePrayers: boolean[] = Array(20).fill(false);
        let meleeActiveAtPickup = false;
        let meleeHeldAtWalkBack = false;
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            sdk: {
                getState: () => ({
                    tick,
                    player: { ...pos, level: 0, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } },
                    skills: [{ name: 'Prayer', level: 76, baseLevel: 76 }, { name: 'Hitpoints', level: 99, baseLevel: 99 }],
                    nearbyNpcs: [],
                    nearbyPlayers: [],
                    groundItems: ground,
                    inventory,
                    equipment: [{ slot: 5, id: ANTIDRAGON_SHIELD_ID, count: 1 }, { slot: 13, id: 884, count: 100 }],
                    gameMessages: [],
                    combatEvents: [],
                    dialog: { isOpen: false, options: [], isWaiting: false },
                    interface: { isOpen: false },
                    bank: { isOpen: false },
                    shop: { isOpen: false },
                    modalOpen: false,
                    prayers: { activePrayers, prayerPoints: 76, prayerLevel: 76 },
                }),
                getGroundItems: () => ground,
                getInventory: () => inventory,
                getEquipment: () => [{ slot: 5, id: ANTIDRAGON_SHIELD_ID, count: 1 }, { slot: 13, id: 884, count: 100 }],
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                sendPickup: async (x: number, z: number, id: number) => {
                    s.client.executeBotAction({ type: 'pickupItem', x, z, itemId: id });
                    meleeActiveAtPickup = activePrayers[PROTECT.melee] === true;
                    pos.worldX = x;
                    pos.worldZ = z;
                    ground = ground.filter(g => !(g.x === x && g.z === z && g.id === id));
                    inventory.push({ id, count: 1, slot: 0 });
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => {
                    s.client.executeBotAction({ type: 'walkTo', x, z });
                    meleeHeldAtWalkBack = activePrayers[PROTECT.melee] === true;
                    pos.worldX = x;
                    pos.worldZ = z;
                    return { success: true };
                },
            },
        } as any;
        const guard = attachGuard(s, activePrayers);
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const recovered = await recoverDroppedDragonLoot(s, safe, 884, [536], () => false);
            expect(recovered).toBe(true);
            expect(meleeActiveAtPickup).toBe(true);
            expect(meleeHeldAtWalkBack).toBe(true);
            for (let i = 0; i < 4; i++) { tick++; for (const cb of [...callbacks]) cb(); }
            expect(activePrayers[PROTECT.melee]).toBe(false);
        } finally {
            clearInterval(timer);
            guard.stop();
        }
    });

    test('runRangedCamp honors final-kill minAmmo < 100, recovers multiple own death-tile arrow piles, and skips foreign arrows without OWN_KILL_LOOT_BLOCKED', async () => {
        const runCase = async (foreignArrowsOnDeath: boolean) => {
            let tick = 100;
            const callbacks = new Set<() => void>();
            const activePrayers: boolean[] = Array(20).fill(false);
            let rangedXp = 1000;
            const blockedLogs: string[] = [];
            const arrowPickups: number[] = [];
            const player: any = {
                name: 'MoreHaggis',
                worldX: 2895,
                worldZ: 9792,
                level: 0,
                lifeId: 1,
                isDead: false,
                animId: -1,
                combat: { inCombat: false, targetIndex: -1, targetType: 'none' },
            };
            const dragon: any = {
                id: 55, index: 10, name: 'Blue dragon', x: 2895, z: 9796, tileX: 2895, tileZ: 9796,
                distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
                optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
            };
            const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
            const eq: any[] = [
                { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
                { id: 884, name: 'Iron arrow', count: 66, slot: 13 },
            ];
            const ground: any[] = foreignArrowsOnDeath
                ? [{ id: 884, name: 'Iron arrow', x: 2895, z: 9796, count: 12, distance: 4, reachable: true }]
                : [];
            const s: any = {
                name: 'MoreHaggis',
                client: {
                    selfSlot: 1,
                    var: { 300: 0, 301: 0 },
                    objType: (id: number) => ({ cost: id === 536 ? 500 : 1000, stackable: id === 884 }),
                    executeBotAction: (act: any) => {
                        if (act?.type === 'togglePrayer' && typeof act.prayerIndex === 'number') {
                            activePrayers[act.prayerIndex] = !activePrayers[act.prayerIndex];
                        }
                        return { success: true };
                    },
                },
                tick: () => tick,
                onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
                ended: new Promise(() => {}),
                direct: async (a: any) => {
                    const res = s.client.executeBotAction(a);
                    if (res && res.success === false) return res;
                    if (a.type === 'useInventoryItem') {
                        const row = inv.find(i => i.slot === a.slot);
                        if (row?.id === ANTIDRAGON_SHIELD_ID) {
                            inv.splice(inv.indexOf(row), 1);
                            const bow = eq.find(e => e.slot === 3);
                            if (bow) {
                                eq.splice(eq.indexOf(bow), 1);
                                inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                            }
                            eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                        } else if (row?.id === MAGIC_SHORTBOW_ID) {
                            inv.splice(inv.indexOf(row), 1);
                            const sh = eq.find(e => e.slot === 5);
                            if (sh) {
                                eq.splice(eq.indexOf(sh), 1);
                                inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                            }
                            eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                        }
                    }
                    return { success: true };
                },
                bot: {},
                sdk: {
                    getState: () => ({
                        tick,
                        player,
                        skills: [
                            { name: 'Hitpoints', level: 99, baseLevel: 99 },
                            { name: 'Ranged', level: 98, baseLevel: 98 },
                            { name: 'Prayer', level: 76, baseLevel: 76 },
                        ],
                        inventory: inv.map(i => ({ ...i })),
                        equipment: eq.map(i => ({ ...i })),
                        nearbyNpcs: [dragon],
                        nearbyPlayers: [],
                        groundItems: ground.map(g => ({ ...g })),
                        gameMessages: [],
                        combatEvents: [],
                        combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                        autoRetaliateEnabled: false,
                        modalOpen: false,
                        interface: { isOpen: false },
                        bank: { isOpen: false },
                        shop: { isOpen: false },
                        prayers: { activePrayers, prayerPoints: 76, prayerLevel: 76 },
                        dialog: { isOpen: false, options: [], isWaiting: false },
                    }),
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getGroundItems: () => ground,
                    getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                    getSkillXp: (name: string) => name === 'Ranged' ? rangedXp : 0,
                    sendSetCombatStyle: async () => ({ success: true }),
                    sendInteractNpc: async (npcIndex: number, optionIndex: number) => {
                        s.client.executeBotAction({ type: 'interactNpc', npcIndex, optionIndex });
                        player.combat = { inCombat: true, targetIndex: npcIndex, targetType: 'npc' };
                        if (!foreignArrowsOnDeath) {
                            // Own earlier pile + second private pile after objRevealTicks split.
                            ground.push({ id: 884, name: 'Iron arrow', x: dragon.tileX, z: dragon.tileZ, count: 18, distance: 4, reachable: true });
                            tick++;
                            for (const cb of [...callbacks]) cb();
                            ground.push({ id: 884, name: 'Iron arrow', x: dragon.tileX, z: dragon.tileZ, count: 7, distance: 4, reachable: true });
                            tick++;
                            for (const cb of [...callbacks]) cb();
                        }
                        rangedXp += BLUE_DRAGON.hp * 4;
                        dragon.hp = 0;
                        dragon.animId = BLUE_DRAGON.deathAnim;
                        ground.push(
                            { id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                            { id: 1751, name: 'Blue dragonhide', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                        );
                        return { success: true };
                    },
                    sendPickup: async (x: number, z: number, id: number) => {
                        if (id === 884) arrowPickups.push(id);
                        const check = s.client.executeBotAction({ type: 'pickupItem', x, z, itemId: id });
                        if (check && check.success === false) return check;
                        const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                        if (idx >= 0) {
                            const g = ground.splice(idx, 1)[0]!;
                            const existing = id === 884 ? inv.find(i => i.id === 884) : undefined;
                            if (existing) existing.count += g.count;
                            else inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 1 });
                        }
                        return { success: true };
                    },
                    sendWalk: async (x: number, z: number) => {
                        s.client.executeBotAction({ type: 'walkTo', x, z });
                        player.worldX = x;
                        player.worldZ = z;
                        return { success: true };
                    },
                    sendCloseModal: async () => ({ success: true }),
                },
            };
            const lootGuard = attachOwnKillLootGuard(s, {
                guard: createOwnKillLootGuard({ ironman: true }),
                log: line => blockedLogs.push(line),
            });
            for (const cb of [...callbacks]) cb();
            const timer = setInterval(() => {
                tick++;
                for (const cb of [...callbacks]) cb();
            }, 1);
            try {
                const res = await runRangedCamp(s, BLUE_DRAGON, {
                    cap: 100,
                    returnSafe: false,
                    keepRetaliateOff: true,
                    recoverAmmo: true,
                    minAmmo: 60,
                    shootable: () => true,
                });
                const recoveredArrows = inv.find(i => i.id === 884)?.count ?? 0;
                return { res, recoveredArrows, arrowPickups, blockedLogs };
            } finally {
                clearInterval(timer);
                lootGuard.stop();
            }
        };

        const own = await runCase(false);
        expect(own.res.ok).toBe(true);
        expect(own.recoveredArrows).toBe(25);
        expect(own.blockedLogs).toEqual([]);

        const foreign = await runCase(true);
        expect(foreign.res.ok).toBe(true);
        expect(foreign.recoveredArrows).toBe(0);
        expect(foreign.arrowPickups).toEqual([]);
        expect(foreign.blockedLogs).toEqual([]);
    });

    test('runRangedCamp lowers ground0 when an old pile despawns before the fresh kill drop lands', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        let rangedXp = 1000;
        const player = { name: 'Ranger', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const dragon: any = {
            id: 55, index: 1418, name: 'Blue dragon', x: 2895, z: 9796, tileX: 2895, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 200, slot: 13 },
        ];
        // Pre-existing unlooted dragon bones on the exact death tile at kill start (enters ground0 as count=1).
        const ground: any[] = [
            { id: 536, name: 'Dragon bones', x: 2895, z: 9796, count: 1, distance: 4, reachable: true },
        ];
        let attackCount = 0;
        let killTick = -1;
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: id === 536 ? 500 : 1000, stackable: false }) },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) {
                            eq.splice(eq.indexOf(bow), 1);
                            inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }, { name: 'Ranged', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 76, baseLevel: 76 }],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: dragon.hp === 0 && tick >= killTick + 3 ? [] : [dragon],
                    nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers: Array(20).fill(false), prayerPoints: 76, prayerLevel: 76 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Ranged' ? rangedXp : 0,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    attackCount++;
                    rangedXp += BLUE_DRAGON.hp * 4;
                    dragon.hp = 0;
                    dragon.animId = BLUE_DRAGON.deathAnim;
                    killTick = tick;
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 1 });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { player.worldX = x; player.worldZ = z; return { success: true }; },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            // Reproduces s7 ticks 5336->5337->5339: old bones despawn 1t after hp=0, fresh drop lands 3t after hp=0.
            if (killTick >= 0 && tick === killTick + 1) ground.length = 0;
            if (killTick >= 0 && tick === killTick + 3) {
                ground.push({ id: 536, name: 'Dragon bones', x: 2895, z: 9796, count: 1, distance: 4, reachable: true });
            }
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await runRangedCamp(s, BLUE_DRAGON, {
                cap: 100, returnSafe: false, keepRetaliateOff: true, skipLootIds: [1751], shootable: () => true,
            });
            expect(attackCount).toBeGreaterThanOrEqual(1);
            expect(res.ok).toBe(true);
            expect(res.loot[0]).toBe(1);
            expect(inv.filter(i => i.id === 536).length).toBe(1);
        } finally {
            clearInterval(timer);
        }
    });

    test('runRangedCamp witnesses and loots an earlier aimed target that dies after switching to an alternate target', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        let rangedXp = 1000;
        const player = { name: 'Ranger', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const d1418: any = {
            id: 55, index: 1418, name: 'Blue dragon', x: 2895, z: 9796, tileX: 2895, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const d1422: any = {
            id: 55, index: 1422, name: 'Blue dragon', x: 2896, z: 9796, tileX: 2896, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 200, slot: 13 },
        ];
        const ground: any[] = [];
        let allow1418 = true;
        let switchedTo1422 = false;
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: id === 536 ? 500 : 1000, stackable: false }) },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) {
                            eq.splice(eq.indexOf(bow), 1);
                            inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }, { name: 'Ranged', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 76, baseLevel: 76 }],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [d1418, d1422],
                    nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers: Array(20).fill(false), prayerPoints: 76, prayerLevel: 76 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Ranged' ? rangedXp : 0,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async (npcIndex: number) => {
                    if (npcIndex === 1418) {
                        rangedXp += BLUE_DRAGON.hp * 4;
                        d1418.hp = 20;
                        d1418.targetIndex = 32769;
                        // Next tick d1418 becomes unreachable so runRangedCamp switches targetIndex to 1422.
                        allow1418 = false;
                    } else if (npcIndex === 1422) {
                        switchedTo1422 = true;
                        // Reproduces s7 ticks 5111..5138: 1418 dies while targetIndex was switched to 1422.
                        d1418.hp = 0;
                        d1418.animId = BLUE_DRAGON.deathAnim;
                        ground.push({ id: 536, name: 'Dragon bones', x: d1418.tileX, z: d1418.tileZ, count: 1, distance: 4, reachable: true });
                    }
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 1 });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { player.worldX = x; player.worldZ = z; return { success: true }; },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await runRangedCamp(s, BLUE_DRAGON, {
                cap: 40, returnSafe: false, keepRetaliateOff: true, skipLootIds: [1751],
                shootable: n => (n.index === 1418 ? allow1418 : true),
            });
            expect(switchedTo1422).toBe(true);
            expect(res.ok).toBe(true);
            expect(res.witness).toBe(true);
            expect(inv.filter(i => i.id === 536).length).toBe(1);
        } finally {
            clearInterval(timer);
        }
    });

    test('runVisibleGroundLoot survives natural +1 HP regeneration and still aborts on real HP loss', async () => {
        let tick = 0;
        let hp = 62;
        const inv: any[] = [];
        const ground: any[] = [{ id: 536, name: 'Dragon bones', count: 1, x: 2904, z: 9803, distance: 5, reachable: true }];
        const makeDeps = (onPickup: () => void) => ({
            state: () => ({
                player: { worldX: 2904, worldZ: 9808, level: 0, lifeId: 1, isDead: false },
                skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99 }],
                inventory: inv.map(i => ({ ...i })),
                equipment: [],
                nearbyPlayers: [],
                groundItems: ground.map(g => ({ ...g })),
                dialog: { isOpen: false },
                interface: { isOpen: false },
            } as any),
            tick: () => tick,
            stop: () => false,
            definition: () => ({ cost: 500, stackable: false }),
            pickup: async () => {
                onPickup();
                return true;
            },
            wait: async (pred: () => boolean, timeout: number) => {
                for (let i = 0; i < timeout; i++) {
                    tick++;
                    if (pred()) return true;
                }
                return false;
            },
            step: async () => { tick++; },
        });
        const policy = { mode: 'list' as const, ids: [536], names: [], minimumValue: 0, maximumValue: 1e9, radius: 12, maximumUnits: 1, cap: 20, idleTicks: 10 };

        // Case 1: +1 natural HP regeneration during pickup walk (62 -> 63) succeeds.
        const regenRes = await runVisibleGroundLoot(
            makeDeps(() => {
                hp = 63;
                ground.length = 0;
                inv.push({ id: 536, name: 'Dragon bones', count: 1, slot: 0 });
            }),
            policy,
        );
        expect(regenRes.acquired[536]).toBe(1);

        // Case 2: real HP loss after regening (63 -> 62) still aborts.
        inv.length = 0;
        ground.push({ id: 536, name: 'Dragon bones', count: 1, x: 2904, z: 9803, distance: 5, reachable: true });
        await expect(
            runVisibleGroundLoot(
                makeDeps(() => { hp = 62; }),
                policy,
            ),
        ).rejects.toThrow('ground-loot health, life or area changed');
    });

    test('recoverDroppedDragonLoot collects multiple dropped bone piles when only bones are wanted', async () => {
        const safe = { x: 2904, z: 9808 };
        let tick = 0;
        const callbacks = new Set<() => void>();
        const player = { name: 'Ranger', worldX: safe.x, worldZ: safe.z, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 200, slot: 13 },
        ];
        const ground: any[] = [
            { id: 536, name: 'Dragon bones', x: 2904, z: 9803, count: 1, distance: 5, reachable: true },
            { id: 536, name: 'Dragon bones', x: 2899, z: 9804, count: 1, distance: 5, reachable: true },
        ];
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1 },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) {
                            eq.splice(eq.indexOf(bow), 1);
                            inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    } else if (row?.id === MAGIC_SHORTBOW_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const sh = eq.find(e => e.slot === 5);
                        if (sh) {
                            eq.splice(eq.indexOf(sh), 1);
                            inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                    }
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 76, baseLevel: 76 }],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    groundItems: ground.map(g => ({ ...g })),
                    prayers: { activePrayers: Array(20).fill(false), prayerPoints: 76, prayerLevel: 76 },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                sendPickup: async (x: number, z: number, id: number) => {
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        // Slots 0 and 2 are reserved by the shield/bow swap in this fixture.
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 3 });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { player.worldX = x; player.worldZ = z; return { success: true }; },
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const recovered = await recoverDroppedDragonLoot(s, safe, 884, [536], () => false);
            expect(recovered).toBe(true);
            expect(inv.filter(i => i.id === 536).length).toBe(2);
            expect(ground.length).toBe(0);

            // If the first pickup costs HP, retreat before crossing the room for another drop.
            ground.push(...[2904, 2899].map(x => ({ id: 536, name: 'Dragon bones', x, z: 9803, count: 1, reachable: true })));
            const pickup = s.sdk.sendPickup;
            s.sdk.sendPickup = async (x: number, z: number, id: number) => {
                player.worldX = x;
                player.worldZ = z;
                s.sdk.getSkill = () => ({ level: 70, baseLevel: 99 });
                return pickup(x, z, id);
            };
            await recoverDroppedDragonLoot(s, safe, 884, [536], () => false);
            expect(ground).toHaveLength(1);
            expect(player.worldZ).toBe(safe.z);
            expect(eq.some(i => i.id === MAGIC_SHORTBOW_ID)).toBe(true);

            // If the return walk fails, keep the shield equipped.
            s.sdk.sendWalk = async () => ({ success: false });
            await recoverDroppedDragonLoot(s, safe, 884, [536], () => false);
            expect(player.worldZ).not.toBe(safe.z);
            expect(eq.some(i => i.id === ANTIDRAGON_SHIELD_ID)).toBe(true);
        } finally {
            clearInterval(timer);
        }
    });

    test('runRangedCamp does not hijack witness when an aimed-but-undamaged target dies under another player in shareCamp', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        let rangedXp = 1000;
        const player = { name: 'Ranger', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const dA: any = {
            id: 55, index: 1418, name: 'Blue dragon', x: 2895, z: 9796, tileX: 2895, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const dB: any = {
            id: 55, index: 1422, name: 'Blue dragon', x: 2896, z: 9796, tileX: 2896, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 200, slot: 13 },
        ];
        const ground: any[] = [];
        const messages: any[] = [];
        let allowA = true;
        let bKillTick = -1;
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: id === 536 ? 500 : 1000, stackable: false }) },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) {
                            eq.splice(eq.indexOf(bow), 1);
                            inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }, { name: 'Ranged', level: 99, baseLevel: 99 }, { name: 'Prayer', level: 76, baseLevel: 76 }],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dA, dB],
                    nearbyPlayers: [{ name: 'OtherPlayer', worldX: 2890, worldZ: 9796 }],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: messages.map(m => ({ ...m })),
                    combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers: Array(20).fill(false), prayerPoints: 76, prayerLevel: 76 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Ranged' ? rangedXp : 0,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async (npcIndex: number) => {
                    if (npcIndex === 1418) {
                        // Refused with 0 XP dealt (single-combat refusal); switch to dB while another player fights dA.
                        messages.push({ tick, type: 0, text: "I'm already under attack!", observationId: tick + 1 });
                        allowA = false;
                    } else if (npcIndex === 1422) {
                        // While fighting dB, another player kills dA (targetIndex clears to -1 on death tick).
                        dA.hp = 0;
                        dA.animId = BLUE_DRAGON.deathAnim;
                        dA.targetIndex = -1;
                        rangedXp += BLUE_DRAGON.hp * 4 * XP_RATE;
                        dB.hp = 40;
                        dB.targetIndex = 32769;
                        bKillTick = tick + 3;
                    }
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    // Must only loot dB's tile (2896,9796), never dA's tile (2895,9796).
                    expect(x).toBe(dB.tileX);
                    expect(z).toBe(dB.tileZ);
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 1 });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { player.worldX = x; player.worldZ = z; return { success: true }; },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (bKillTick >= 0 && tick === bKillTick) {
                dB.hp = 0;
                dB.animId = BLUE_DRAGON.deathAnim;
                ground.push({ id: 536, name: 'Dragon bones', x: dB.tileX, z: dB.tileZ, count: 1, distance: 4, reachable: true });
            }
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await runRangedCamp(s, BLUE_DRAGON, {
                cap: 40, returnSafe: false, keepRetaliateOff: true, shareCamp: true, skipLootIds: [1751],
                shootable: n => (n.index === 1418 ? allowA : true),
            });
            expect(res.ok).toBe(true);
            expect(res.witness).toBe(true);
            expect(inv.filter(i => i.id === 536).length).toBe(1);
        } finally {
            clearInterval(timer);
        }
    });

    test('shouldBuryExcessDragonBones and excessDragonBonesCount preserve Watch Tower bone and stop at Prayer 99', () => {
        expect(shouldBuryExcessDragonBones({})).toBe(true);
        expect(shouldBuryExcessDragonBones({ buryExcessBones: false })).toBe(false);
        expect(shouldBuryExcessDragonBones({ keepAllHides: true })).toBe(false);
        expect(shouldBuryExcessDragonBones({ explicitKillsPerTrip: true })).toBe(false);
        expect(shouldBuryExcessDragonBones({ dragonBonesMin: 1 })).toBe(false);
        expect(parseRangedDragonsOptions(['99', 'BURY_EXCESS_BONES=0']).buryExcessBones).toBe(false);

        // Keep 1 bone for Watch Tower when none banked; once 1 is banked, all held bones are excess.
        expect(excessDragonBonesCount(1, 0, 1, 61)).toBe(0);
        expect(excessDragonBonesCount(4, 0, 1, 61)).toBe(3);
        expect(excessDragonBonesCount(4, 1, 1, 61)).toBe(4);
        // Never bury at Prayer 99 (no Prayer XP gained).
        expect(excessDragonBonesCount(4, 1, 1, 99)).toBe(0);
    });

    test('a full pack drops a fish, not a bone that KEEP_BONES wants, and keeps five fish', () => {
        expect(dropsFishForBone(10, 8, 0, 11)).toBe(true);
        expect(dropsFishForBone(6, 11, 0, 11)).toBe(true);
        expect(dropsFishForBone(5, 8, 0, 11)).toBe(false);
        // The twelfth bone is not wanted. Without KEEP_BONES the camp wants one bone, for Toban, and buries.
        expect(dropsFishForBone(10, 12, 0, 11)).toBe(false);
        expect(dropsFishForBone(10, 2, 0, 1)).toBe(false);
        expect(dropsFishForBone(10, 1, 1, 1)).toBe(false);
    });

    test('a full pack makes room for the bone and for the arrows of the kill', () => {
        const step = (o: Partial<Parameters<typeof campRoomStep>[0]>) => campRoomStep({ pack: 27, full: 27, fish: 7, bones: 11, banked: 0, keep: 11, excess: 10, spare: 0, ...o });
        // The bone of the kill takes slot 28, and the server refuses the arrows of a full pack (hosted: 18 arrows a kill against 12).
        expect(step({})).toBe('fish');
        expect(step({ pack: 26 })).toBeNull();
        // Without a wanted bone the pack buries for the arrows, too.
        expect(step({ bones: 8, keep: 1, excess: 7, spare: 7 })).toBe('bury');
        // A bone that a later row wants is worth more than the arrows of a kill.
        expect(step({ fish: 5 })).toBeNull();
        // It is buried only when the next bone has no slot at all.
        expect(step({ pack: 28, fish: 5 })).toBe('bury');
        expect(step({ pack: 28, fish: 5, excess: 0 })).toBeNull();
    });

    test('selectBlueDragonExtraWorn upgrades d-hide chaps/vambraces by level and passes combat-kit validation', () => {
        const stock = {
            [COIF_ID]: 1,
            [AMULET_OF_ACCURACY_ID]: 1,
            [STUDDED_BODY_ID]: 1,
            [STUDDED_CHAPS_ID]: 1,
            [DRAGONHIDE_CHAPS_ID]: 1,
            [LEATHER_VAMBRACES_ID]: 1,
            [DRAGON_VAMBRACES_ID]: 1,
        };
        const high = selectBlueDragonExtraWorn(stock, { ranged: 87, defence: 99 });
        expect(high.map(i => i.id)).toEqual([COIF_ID, AMULET_OF_ACCURACY_ID, STUDDED_BODY_ID, DRAGONHIDE_CHAPS_ID, DRAGON_VAMBRACES_ID]);
        expect(validateCombatKit(high).length).toBeGreaterThan(0);

        const mid = selectBlueDragonExtraWorn(stock, { ranged: 30, defence: 30 });
        expect(mid.map(i => i.id)).toEqual([COIF_ID, AMULET_OF_ACCURACY_ID, STUDDED_BODY_ID, STUDDED_CHAPS_ID, LEATHER_VAMBRACES_ID]);
        expect(validateCombatKit(mid).length).toBeGreaterThan(0);

        const withPower = selectBlueDragonExtraWorn({ ...stock, [AMULET_OF_POWER_ID]: 1 }, { ranged: 87, defence: 99 });
        expect(withPower.map(i => i.id)).toEqual([COIF_ID, AMULET_OF_POWER_ID, STUDDED_BODY_ID, DRAGONHIDE_CHAPS_ID, DRAGON_VAMBRACES_ID]);
        expect(validateCombatKit(withPower).length).toBeGreaterThan(0);
    });

    test('planRangingGuildArmourTrip funds +20 Ranged armour via banked Willow longbows while honoring law reserves', () => {
        // Exact MoreHaggis plan-48 state: 69 gp, 167 Willow longbows, 67 Laws (55 reserved -> 12 free).
        const stock = { [COINS_ID]: 69, [WILLOW_LONGBOW_ID]: 167, 563: 67, 556: 116, 555: 77 };
        const plan = planRangingGuildArmourTrip({
            stock,
            rangedLevel: 87,
            defenceLevel: 99,
            magicLevel: 80,
            reserve: { lawrune: 55 },
            targetXpShort: 535_500,
            home: 'falador',
        });
        expect(plan).not.toBeNull();
        expect(plan!.items.map(i => i.id)).toEqual([STUDDED_BODY_ID, STUDDED_CHAPS_ID, COIF_ID, LEATHER_VAMBRACES_ID]);
        expect(plan!.totalCost).toBe(1818);
        expect(plan!.coinsToWithdraw).toBe(69);
        expect(plan!.bowsToSell).toBeGreaterThanOrEqual(13);
        expect(plan!.bowsToSell).toBeLessThanOrEqual(16);

        // Skips when law reserve leaves fewer than 3 free laws (Camelot + Falador return + dragon return).
        expect(planRangingGuildArmourTrip({
            stock: { ...stock, 563: 57 },
            rangedLevel: 87,
            defenceLevel: 99,
            magicLevel: 80,
            reserve: { lawrune: 55 },
            targetXpShort: 535_500,
            home: 'falador',
        })).toBeNull();

        // Skips when already wearing Studded body + chaps (missing bonus < 10) or short XP goal (< 200k).
        expect(planRangingGuildArmourTrip({
            stock: { ...stock, [STUDDED_BODY_ID]: 1, [STUDDED_CHAPS_ID]: 1 },
            rangedLevel: 87,
            defenceLevel: 99,
            magicLevel: 80,
            reserve: { lawrune: 55 },
            targetXpShort: 535_500,
            home: 'falador',
        })).toBeNull();
        expect(planRangingGuildArmourTrip({
            stock,
            rangedLevel: 87,
            defenceLevel: 99,
            magicLevel: 80,
            reserve: { lawrune: 55 },
            targetXpShort: 50_000,
            home: 'falador',
        })).toBeNull();
    });

    test('runRangedCamp pre-swaps Anti-dragon shield and starts Protect from Melee during the dragon death animation, and walks to the death tile before bones spawn', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        const activePrayers: boolean[] = Array(20).fill(false);
        let shieldSwappedBeforeDrop = false;
        let meleeActiveBeforeDrop = false;
        let onDeathTileBeforeDrop = false;
        let shieldSentBeforeWalk = false;
        let dropTick = -1;
        let rangedXp = 1000;
        const player = { name: 'Ranger', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const dragon: any = {
            id: 55, index: 10, name: 'Blue dragon', x: 2895, z: 9796, tileX: 2895, tileZ: 9796,
            distance: 4, reachable: true, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const inv: any[] = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 200, slot: 13 },
        ];
        const ground: any[] = [];
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: 500, stackable: false }) },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) {
                            eq.splice(eq.indexOf(bow), 1);
                            inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                        if (ground.length === 0) shieldSwappedBeforeDrop = true;
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 99, baseLevel: 99 },
                        { name: 'Prayer', level: 76, baseLevel: 76 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dragon], nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers, prayerPoints: 76, prayerLevel: 76 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 76, baseLevel: 76 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Ranged' ? rangedXp : 0,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    rangedXp += BLUE_DRAGON.hp * 4;
                    dragon.hp = 0;
                    dragon.animId = BLUE_DRAGON.deathAnim;
                    dropTick = tick + 5;
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    s.client.executeBotAction({ type: 'pickupItem', x, z, itemId: id });
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length + 1 });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => {
                    if (x === dragon.tileX && z === dragon.tileZ) shieldSentBeforeWalk = shieldSwappedBeforeDrop;
                    player.worldX = x;
                    player.worldZ = z;
                    return { success: true };
                },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const guard = attachGuard(s, activePrayers);
        const timer = setInterval(() => {
            tick++;
            if (dropTick > 0 && tick === dropTick) {
                meleeActiveBeforeDrop = activePrayers[PROTECT.melee] === true;
                onDeathTileBeforeDrop = player.worldX === dragon.tileX && player.worldZ === dragon.tileZ;
                ground.push({ id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true });
            }
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await runRangedCamp(s, BLUE_DRAGON, { cap: 60, returnSafe: false, keepRetaliateOff: true, skipLootIds: [1751], shootable: () => true });
            expect(res.ok).toBe(true);
            expect(shieldSwappedBeforeDrop).toBe(true);
            expect(meleeActiveBeforeDrop).toBe(true);
            expect(shieldSentBeforeWalk).toBe(true);
            expect(onDeathTileBeforeDrop).toBe(true);
        } finally {
            clearInterval(timer);
            guard.stop();
        }
    });

    test('campBlueDragonKills buries excess dragon bones on trip completion while preserving Watch Tower bone and asset audit', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        let prayerXp = 303_125;
        let stopFlag = false;
        const inv: any[] = [
            { id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            { id: 536, name: 'Dragon bones', count: 1, slot: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
            { id: 536, name: 'Dragon bones', count: 1, slot: 2, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
            { id: 536, name: 'Dragon bones', count: 1, slot: 3, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
        ];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 500, slot: 13 },
        ];
        const player: any = { name: 'Ranger', worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 } },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const idx = inv.findIndex(i => i.slot === a.slot && i.id === 536);
                    if (idx >= 0) {
                        inv.splice(idx, 1);
                        prayerXp += 1800;
                    }
                }
                return { success: true };
            },
            bot: { equipItem: async () => ({ success: true }) },
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 99, baseLevel: 99 },
                        { name: 'Prayer', level: 61, baseLevel: 61 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [], nearbyPlayers: [], groundItems: [], gameMessages: [], combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers: Array(20).fill(false), prayerPoints: 61, prayerLevel: 61 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => [],
                getSkill: (name: string) => name === 'Prayer' ? { level: 61, baseLevel: 61 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Prayer' ? prayerXp : 1_000_000,
                sendSetCombatStyle: async () => ({ success: true }),
                sendWalk: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...callbacks]) cb(); }, 1);
        try {
            stopFlag = true; // Simulate goalMet() stopping the kill loop while hardStop() stays false.
            const res = await campBlueDragonKills(s, {
                kills: 50,
                perKillCap: 400,
                stop: () => stopFlag,
                hardStop: () => false,
                safe: BLUE_DRAGON_MULTI_SAFE,
                buryExcessBones: true,
                bankedBones: 0,
                keepBankedBones: 1,
            });
            expect(res.ok).toBe(true);
            expect(res.bonesBuried).toBe(2);
            expect(inv.filter(i => i.id === 536).length).toBe(1); // Watch Tower bone preserved
            expect(prayerXp).toBe(303_125 + 3600);
            expect(res.drops[536]).toBe(-2); // Exact net delta for combatTrip asset audit
            expect(combatAssetIssues({ 536: 3 }, { 536: 1 }, res.drops)).toEqual([]);
        } finally {
            clearInterval(timer);
        }
    });

    test('campBlueDragonKills waits for 1-tick p_delay(0) bone bury when ready() flips mid-bury and keeps asset audit exact', async () => {
        let tick = 0;
        const callbacks = new Set<() => void>();
        let prayerXp = 303_125;
        let rangedXp = 500_000;
        let buryCompleteTick = -1;
        let burySlot = -1;
        let kills = 0;
        const inv: any[] = [
            { id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            { id: 536, name: 'Dragon bones', count: 1, slot: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
            { id: 536, name: 'Dragon bones', count: 1, slot: 2, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
        ];
        const eq: any[] = [
            { id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 },
            { id: 884, name: 'Iron arrow', count: 500, slot: 13 },
        ];
        const ground: any[] = [];
        // Start with dragon out of range so respawn-wait triggers buryOneDragonBone, then flip shootable on the bury tick.
        const dragon: any = {
            index: 1418, id: BLUE_DRAGON.npc, name: 'Blue dragon',
            x: 2890, z: 9790, tileX: 2890, tileZ: 9790,
            hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, animId: -1,
            reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const player: any = { name: 'Ranger', worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const activePrayers: boolean[] = Array(20).fill(false);
        const s: any = {
            name: 'Ranger',
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: () => ({ cost: 500, stackable: false }) },
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === 536) {
                        // Mimic bury_bone.rs2 p_delay(0): deletion happens next tick, while a dragon enters range THIS tick!
                        burySlot = a.slot;
                        buryCompleteTick = tick + 1;
                        if (kills === 0) {
                            dragon.x = 2899; dragon.z = 9804; dragon.tileX = 2899; dragon.tileZ = 9804;
                        }
                        return { success: true };
                    }
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) { eq.splice(eq.indexOf(bow), 1); inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 4, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    } else if (row?.id === MAGIC_SHORTBOW_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const sh = eq.find(e => e.slot === 5);
                        if (sh) { eq.splice(eq.indexOf(sh), 1); inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 87, baseLevel: 87 },
                        { name: 'Prayer', level: 61, baseLevel: 61 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dragon], nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers, prayerPoints: 61, prayerLevel: 61 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: (name: string) => name === 'Prayer' ? { level: 61, baseLevel: 61 } : { level: 99, baseLevel: 99 },
                getSkillXp: (name: string) => name === 'Prayer' ? prayerXp : rangedXp,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    kills++;
                    rangedXp += BLUE_DRAGON.hp * 4 * 25;
                    dragon.hp = 0;
                    dragon.animId = BLUE_DRAGON.deathAnim;
                    ground.push({ id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true });
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: 10 + inv.length, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { player.worldX = x; player.worldZ = z; return { success: true }; },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (buryCompleteTick > 0 && tick >= buryCompleteTick) {
                buryCompleteTick = -1;
                const idx = inv.findIndex(i => i.slot === burySlot && i.id === 536);
                if (idx >= 0) {
                    inv.splice(idx, 1);
                    prayerXp += 1800;
                }
            }
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await campBlueDragonKills(s, {
                kills: 1,
                perKillCap: 400,
                stop: () => false,
                hardStop: () => false,
                hidesNeeded: 0,
                safe: BLUE_DRAGON_MULTI_SAFE,
                buryExcessBones: true,
                bankedBones: 0,
                keepBankedBones: 1,
            });
            expect(res.ok).toBe(true);
            expect(res.kills).toBe(1);
            expect(res.bonesBuried).toBe(2);
            expect(inv.filter(i => i.id === 536).length).toBe(1);
            expect(res.drops[536]).toBe(-1); // Started with 2, gained 1, buried 2 -> net -1
            expect(combatAssetIssues({ 536: 2 }, { 536: 1 }, res.drops)).toEqual([]);
        } finally {
            clearInterval(timer);
        }
    });

    test('shouldPrelootDragonTbwtSpear reserves slots for mandatory dragon bones + hide and caps at 1 spear', () => {
        expect(MITHRIL_SPEAR_ID).toBe(1243);
        expect(shouldPrelootDragonTbwtSpear({ tbwtComplete: false, ownedSpears: 0, freeSlots: 3, hidesRemaining: 1 })).toBe(true);
        expect(shouldPrelootDragonTbwtSpear({ tbwtComplete: false, ownedSpears: 0, freeSlots: 2, hidesRemaining: 1 })).toBe(false);
        expect(shouldPrelootDragonTbwtSpear({ tbwtComplete: false, ownedSpears: 0, freeSlots: 2, hidesRemaining: 0 })).toBe(true);
        expect(shouldPrelootDragonTbwtSpear({ tbwtComplete: false, ownedSpears: 0, freeSlots: 1, hidesRemaining: 0 })).toBe(false);
        expect(shouldPrelootDragonTbwtSpear({ tbwtComplete: false, ownedSpears: 1, freeSlots: 10, hidesRemaining: 0 })).toBe(false);
        expect(shouldPrelootDragonTbwtSpear({ tbwtComplete: true, ownedSpears: 0, freeSlots: 10, hidesRemaining: 0 })).toBe(false);
    });

    test('campBlueDragonKills pre-loots at most 1 bonus Mithril spear on death tile and reconciles combat assets', async () => {
        let tick = 100;
        let rangedXp = 850_000;
        const callbacks = new Set<() => void>();
        const player: any = { name: 'MoreHaggis', worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, isDead: false, lifeId: 1, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const inv: Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }> = [
            { id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            { id: DUSTY_KEY_ID, name: 'Dusty key', count: 1, slot: 1 },
        ];
        const eq: Array<{ slot: number; id: number; name: string; count: number }> = [
            { slot: 3, id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1 },
            { slot: 13, id: 884, name: 'Iron arrow', count: 500 },
        ];
        const ground: Array<{ id: number; name: string; x: number; z: number; count: number; distance: number; reachable: boolean }> = [];
        let dragon: any = {
            id: BLUE_DRAGON.npc, index: 1418, name: 'Blue dragon', x: 2899, z: 9804, tileX: 2899, tileZ: 9804, distance: 4, hp: 105, maxHp: 105,
            inCombat: false, targetIndex: -1, reachable: true, animId: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const activePrayers: boolean[] = Array(20).fill(false);
        let killSeq = 0;
        const s: any = {
            name: 'MoreHaggis',
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: id === MITHRIL_SPEAR_ID ? 650 : 100, stackable: false }) },
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) { eq.splice(eq.indexOf(bow), 1); inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 4, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    } else if (row?.id === MAGIC_SHORTBOW_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const sh = eq.find(e => e.slot === 5);
                        if (sh) { eq.splice(eq.indexOf(sh), 1); inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 90, baseLevel: 90 },
                        { name: 'Prayer', level: 70, baseLevel: 70 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dragon], nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers, prayerPoints: 70, prayerLevel: 70 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                    combatStyle: { currentStyle: 1, known: true, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: () => ({ level: 99, baseLevel: 99 }),
                getSkillXp: () => rangedXp,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    killSeq++;
                    rangedXp += BLUE_DRAGON.hp * 4 * 25;
                    dragon.hp = 0;
                    dragon.animId = BLUE_DRAGON.deathAnim;
                    ground.push(
                        { id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                        { id: MITHRIL_SPEAR_ID, name: 'Mithril spear', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                    );
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    player.worldX = x;
                    player.worldZ = z;
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: 10 + inv.length });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => {
                    player.worldX = x;
                    player.worldZ = z;
                    if (x === BLUE_DRAGON_MULTI_SAFE.x && z === BLUE_DRAGON_MULTI_SAFE.z && dragon.hp === 0 && killSeq === 1) {
                        dragon = { ...dragon, index: 1419, hp: 105, animId: -1 };
                    }
                    return { success: true };
                },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await campBlueDragonKills(s, {
                kills: 2,
                perKillCap: 400,
                stop: () => false,
                hardStop: () => false,
                hidesNeeded: 0,
                safe: BLUE_DRAGON_MULTI_SAFE,
                prelootTbwtSpear: true,
            });
            expect(res.ok).toBe(true);
            expect(res.kills).toBe(2);
            expect(res.drops[536]).toBe(2);
            expect(res.drops[MITHRIL_SPEAR_ID]).toBe(1);
            expect(inv.filter(i => i.id === MITHRIL_SPEAR_ID).length).toBe(1);
            expect(combatAssetIssues({}, { 536: 2, [MITHRIL_SPEAR_ID]: 1 }, res.drops)).toEqual([]);
        } finally {
            clearInterval(timer);
        }
    });

    test("shouldPrelootDragonEadgarRanarr takes one ranarr for Eadgar's Ruse and keeps the slots of the bones and the hide", () => {
        expect(UNIDENTIFIED_RANARR_ID).toBe(207);
        expect(shouldPrelootDragonEadgarRanarr({ eadgarComplete: false, ownedRanarrs: 0, freeSlots: 3, hidesRemaining: 1 })).toBe(true);
        expect(shouldPrelootDragonEadgarRanarr({ eadgarComplete: false, ownedRanarrs: 0, freeSlots: 2, hidesRemaining: 1 })).toBe(false);
        expect(shouldPrelootDragonEadgarRanarr({ eadgarComplete: false, ownedRanarrs: 1, freeSlots: 10, hidesRemaining: 0 })).toBe(false);
        expect(shouldPrelootDragonEadgarRanarr({ eadgarComplete: true, ownedRanarrs: 0, freeSlots: 10, hidesRemaining: 0 })).toBe(false);
    });

    test('dragonHerbLoot takes every herb below Herblore 99 and keeps the slots of the bones, the hide and the arrows', () => {
        const all = dragonHerbLoot({ herblore: 60, freeSlots: 4, hidesRemaining: 1 });
        for (const id of [199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 2485]) expect(all).toContain(id);
        expect(all).not.toContain(536);
        expect(dragonHerbLoot({ herblore: 60, freeSlots: 3, hidesRemaining: 1 })).toEqual([]);
        expect(dragonHerbLoot({ herblore: 60, freeSlots: 3, hidesRemaining: 0 })).toEqual(all);
        expect(dragonHerbLoot({ herblore: 99, freeSlots: 20, hidesRemaining: 0 })).toEqual([]);
    });

    test('shouldPrelootDragonWatchtowerGuam reserves slots for mandatory bones + hide and caps at 1 guam', () => {
        expect(UNIDENTIFIED_GUAM_ID).toBe(199);
        expect(GUAM_LEAF_ID).toBe(249);
        expect(shouldPrelootDragonWatchtowerGuam({ watchtowerComplete: false, ownedGuams: 0, freeSlots: 3, hidesRemaining: 1 })).toBe(true);
        expect(shouldPrelootDragonWatchtowerGuam({ watchtowerComplete: false, ownedGuams: 0, freeSlots: 2, hidesRemaining: 1 })).toBe(false);
        expect(shouldPrelootDragonWatchtowerGuam({ watchtowerComplete: false, ownedGuams: 0, freeSlots: 2, hidesRemaining: 0 })).toBe(true);
        expect(shouldPrelootDragonWatchtowerGuam({ watchtowerComplete: false, ownedGuams: 0, freeSlots: 1, hidesRemaining: 0 })).toBe(false);
        expect(shouldPrelootDragonWatchtowerGuam({ watchtowerComplete: false, ownedGuams: 1, freeSlots: 10, hidesRemaining: 0 })).toBe(false);
        expect(shouldPrelootDragonWatchtowerGuam({ watchtowerComplete: true, ownedGuams: 0, freeSlots: 10, hidesRemaining: 0 })).toBe(false);
    });

    test('campBlueDragonKills pre-loots at most 1 bonus Unidentified guam on death tile and reconciles combat assets', async () => {
        let tick = 100;
        let rangedXp = 850_000;
        const callbacks = new Set<() => void>();
        const player: any = { name: 'MoreHaggis', worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, isDead: false, lifeId: 1, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' } };
        const inv: Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }> = [
            { id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            { id: DUSTY_KEY_ID, name: 'Dusty key', count: 1, slot: 1 },
        ];
        const eq: Array<{ slot: number; id: number; name: string; count: number }> = [
            { slot: 3, id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1 },
            { slot: 13, id: 884, name: 'Iron arrow', count: 500 },
        ];
        const ground: Array<{ id: number; name: string; x: number; z: number; count: number; distance: number; reachable: boolean }> = [];
        let dragon: any = {
            id: BLUE_DRAGON.npc, index: 1420, name: 'Blue dragon', x: 2899, z: 9804, tileX: 2899, tileZ: 9804, distance: 4, hp: 105, maxHp: 105,
            inCombat: false, targetIndex: -1, reachable: true, animId: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        const activePrayers: boolean[] = Array(20).fill(false);
        let killSeq = 0;
        const s: any = {
            name: 'MoreHaggis',
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: id === UNIDENTIFIED_GUAM_ID ? 3 : 100, stackable: false }) },
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (row?.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) { eq.splice(eq.indexOf(bow), 1); inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 4, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    } else if (row?.id === MAGIC_SHORTBOW_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const sh = eq.find(e => e.slot === 5);
                        if (sh) { eq.splice(eq.indexOf(sh), 1); inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 90, baseLevel: 90 },
                        { name: 'Prayer', level: 70, baseLevel: 70 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dragon], nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers, prayerPoints: 70, prayerLevel: 70 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                    combatStyle: { currentStyle: 1, known: true, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: () => ({ level: 99, baseLevel: 99 }),
                getSkillXp: () => rangedXp,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    killSeq++;
                    rangedXp += BLUE_DRAGON.hp * 4 * 25;
                    dragon.hp = 0;
                    dragon.animId = BLUE_DRAGON.deathAnim;
                    ground.push(
                        { id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                        { id: UNIDENTIFIED_GUAM_ID, name: 'Herb', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                    );
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    player.worldX = x;
                    player.worldZ = z;
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        inv.push({ id: g.id, name: g.name, count: g.count, slot: 10 + inv.length });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => {
                    player.worldX = x;
                    player.worldZ = z;
                    if (x === BLUE_DRAGON_MULTI_SAFE.x && z === BLUE_DRAGON_MULTI_SAFE.z && dragon.hp === 0 && killSeq === 1) {
                        dragon = { ...dragon, index: 1421, hp: 105, animId: -1 };
                    }
                    return { success: true };
                },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...callbacks]) cb();
        }, 1);
        try {
            const res = await campBlueDragonKills(s, {
                kills: 2,
                perKillCap: 400,
                stop: () => false,
                hardStop: () => false,
                hidesNeeded: 0,
                safe: BLUE_DRAGON_MULTI_SAFE,
                prelootWatchtowerGuam: true,
            });
            expect(res.ok).toBe(true);
            expect(res.kills).toBe(2);
            expect(res.drops[536]).toBe(2);
            expect(res.drops[UNIDENTIFIED_GUAM_ID]).toBe(1);
            expect(inv.filter(i => i.id === UNIDENTIFIED_GUAM_ID).length).toBe(1);
            expect(combatAssetIssues({}, { 536: 2, [UNIDENTIFIED_GUAM_ID]: 1 }, res.drops)).toEqual([]);
        } finally {
            clearInterval(timer);
        }
    });

    test('planDargaudArrowUpgrade funds Mithril + Steel arrows purely from surplus noted Willow longbows while reserving armour cost', () => {
        expect(WILLOW_LONGBOW_NOTE_ID).toBe(848);
        expect(WILLOW_LONGBOW_RESERVE_HIGH_MAGIC).toBe(10);
        // Exact shop.rs2 math: first 10 steel arrows at baseCost=12, baseStock=500, delta=10 -> 9x12 + 1x13 = 121.
        expect(dargaudBuyChunkCost(12, 500, 500, 10)).toBe(121);
        // Exact shop.rs2 math: first 10 mithril arrows at baseCost=32 -> 4x32 + 3x33 + 3x34 = 329.
        expect(dargaudBuyChunkCost(32, 500, 500, 10)).toBe(329);
        expect(dargaudWillowSellProceeds(15)).toBe(2058);

        // Exact MoreHaggis plan-48 state (Magic 94, 175 Willow longbows, 52 gp): allocates Mithril + Steel within free bow surplus.
        const stock = { [COINS_ID]: 52, [WILLOW_LONGBOW_ID]: 175, 884: 1578, 563: 66, 556: 116, 555: 77 };
        const armour = planRangingGuildArmourTrip({
            stock, rangedLevel: 87, defenceLevel: 99, magicLevel: 94, reserve: { lawrune: 55 }, targetXpShort: 535_000, home: 'falador',
        })!;
        const up = planDargaudArrowUpgrade({
            stock, magicLevel: 94, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
            armourBowsToSell: armour.bowsToSell, targetXpShort: 535_000, preferredArrow: 'iron_arrow',
        });
        expect(up).not.toBeNull();
        expect(up!.totalBowsToSell).toBeLessThanOrEqual(175 - WILLOW_LONGBOW_RESERVE_HIGH_MAGIC);
        expect(up!.buys.map(b => b.id)).toEqual([888, 886]);
        expect(up!.buys[0]!.qty).toBeGreaterThanOrEqual(50);
        expect(up!.buys[1]!.qty).toBeGreaterThanOrEqual(120);
        expect(dargaudWillowSellProceeds(up!.totalBowsToSell) + armour.coinsToWithdraw).toBeGreaterThanOrEqual(armour.totalCost + up!.plannedArrowCost);

        // Below Magic 90 preserves WILLOW_LONGBOW_RESERVE = 50.
        const lowMagic = planDargaudArrowUpgrade({
            stock, magicLevel: 80, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
            armourBowsToSell: armour.bowsToSell, targetXpShort: 535_000, preferredArrow: 'iron_arrow',
        });
        expect(lowMagic).not.toBeNull();
        expect(lowMagic!.totalBowsToSell).toBeLessThanOrEqual(175 - 50);

        // Skips on short XP goals, already-owned upgraded arrows, or mithril+ preferred arrow.
        expect(planDargaudArrowUpgrade({
            stock, magicLevel: 94, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
            armourBowsToSell: armour.bowsToSell, targetXpShort: 50_000, preferredArrow: 'iron_arrow',
        })).toBeNull();
        expect(planDargaudArrowUpgrade({
            stock: { ...stock, 888: 100, 886: 80 }, magicLevel: 94, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
            armourBowsToSell: armour.bowsToSell, targetXpShort: 535_000, preferredArrow: 'iron_arrow',
        })).toBeNull();
        expect(planDargaudArrowUpgrade({
            stock, magicLevel: 94, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
            armourBowsToSell: armour.bowsToSell, targetXpShort: 535_000, preferredArrow: 'mithril_arrow',
        })).toBeNull();
    });

    test('the armour visit buys the arrows of the whole camp first (live Haggisnt: 155 iron arrows, two refills, three trips)', () => {
        // 34 dragons of Ranged XP left, 150 longbows and 409 coins: the live run took 155 arrows from Lowe and 120 upgraded ones here.
        const stock = { [COINS_ID]: 409, [WILLOW_LONGBOW_ID]: 150, 563: 100, 556: 300, 555: 100 };
        const visit = (o: { stock: Record<number, number>; targetXpShort?: number }, preferredArrow: 'iron_arrow' | 'steel_arrow' = 'iron_arrow') => {
            const base = { targetXpShort: 356_400, magicLevel: 99, home: 'falador' as const, ...o };
            const armour = planRangingGuildArmourTrip({ ...base, rangedLevel: 92, defenceLevel: 99 })!;
            const plan = planDargaudArrowUpgrade({ ...base, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
                armourBowsToSell: armour.bowsToSell, preferredArrow })!;
            return { armour, plan, qty: (id: number) => plan.buys.find(b => b.id === id)?.qty ?? 0 };
        };
        const { armour, plan, qty } = visit({ stock });
        expect(campArrowsFor(356_400)).toBe(34 * 20 + 30);
        expect(plan.buys[0]!.id).toBe(884);
        expect(qty(884) + qty(886)).toBeGreaterThan(502); // The arrows that the live camp spent.
        expect(qty(888)).toBe(0); // The camp is still short of its reserve: no coin goes to an upgrade.
        expect(dargaudWillowSellProceeds(plan.totalBowsToSell) + armour.coinsToWithdraw + plan.arrowCoins).toBeGreaterThanOrEqual(armour.totalCost + plan.plannedArrowCost);
        expect(campArrowsAtArmourVisit({ stock, rangedLevel: 92, defenceLevel: 99, magicLevel: 99, targetXpShort: 356_400, home: 'falador' })).toBeGreaterThan(500);

        // Coins pay before the bows, and COINS_AFTER_ARROWS stay in the bank.
        const rich = visit({ stock: { ...stock, [COINS_ID]: 20_000 } });
        expect(rich.qty(884)).toBeGreaterThan(300);
        expect(rich.qty(884) + rich.qty(886) + rich.qty(888)).toBeGreaterThanOrEqual(campArrowsFor(356_400));
        expect(rich.plan.arrowCoins).toBeLessThanOrEqual(20_000 - rich.armour.coinsToWithdraw - 400);
        // Enough iron arrows in the bank: only the upgrade from the bows.
        const owned = visit({ stock: { ...stock, 884: 900 } });
        expect(owned.plan.buys.map(b => b.id)).toEqual([888, 886]);
        expect(owned.plan.arrowCoins).toBe(0);

        // ARROW=steel_arrow shoots no iron: the visit buys none, and the owned iron does not count.
        for (const own of [{}, { 884: 900 }] as Record<number, number>[]) {
            const steel = visit({ stock: { ...stock, ...own } }, 'steel_arrow');
            expect(steel.qty(884)).toBe(0);
            const bought = Object.fromEntries(steel.plan.buys.map(b => [b.id, b.qty]));
            expect(selectBlueArrowChain({ ...own, ...bought }, 'steel_arrow', 100)).not.toEqual([]);
        }

        // The trip to Lowe stays for an account whose visit cannot cover the camp, and for one that needs no armour.
        const poor = { rangedLevel: 92, defenceLevel: 99, magicLevel: 99, targetXpShort: 356_400, home: 'falador' as const };
        expect(campArrowsAtArmourVisit({ ...poor, stock: { ...stock, [WILLOW_LONGBOW_ID]: 40 } })).toBe(0);
        expect(campArrowsAtArmourVisit({ ...poor, stock: { ...stock, 1133: 1, 1097: 1, 1169: 1, 1063: 1 } })).toBe(0);
    });

    test('better arrows take the place of iron ones, and every spare longbow goes for coins', () => {
        const visit = (stock: Record<number, number>, targetXpShort: number) => {
            const o = { stock: { 563: 95, 556: 200, 555: 100, ...stock }, targetXpShort, magicLevel: 94, home: 'falador' as const };
            const armour = planRangingGuildArmourTrip({ ...o, rangedLevel: 93, defenceLevel: 99 })!;
            const plan = planDargaudArrowUpgrade({ ...o, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
                armourBowsToSell: armour.bowsToSell, preferredArrow: 'iron_arrow' })!;
            const arrows = plan.buys.reduce((n, b) => n + b.qty, 0) + (stock[884] ?? 0);
            return { armour, plan, arrows, funds: dargaudWillowSellProceeds(plan.totalBowsToSell) + armour.coinsToWithdraw + plan.arrowCoins };
        };
        // Hosted camp of 27 kills: the 200 steel and 130 mithril arrows count for the camp, so 500 iron ones are too many.
        const rich = visit({ [COINS_ID]: 8_523, [WILLOW_LONGBOW_ID]: 255, 884: 48 }, 295_900);
        expect(rich.arrows).toBeGreaterThanOrEqual(campArrowsFor(295_900));
        expect(rich.arrows).toBeLessThan(campArrowsFor(295_900) + 10);
        expect(rich.plan.buys.filter(b => b.id !== 884).reduce((n, b) => n + b.qty, 0)).toBeGreaterThanOrEqual(300);
        expect(rich.plan.plannedArrowCost - (rich.funds - rich.armour.totalCost - rich.plan.arrowCoins)).toBeLessThan(3_000); // What the bows leave to the coins.
        expect(rich.funds).toBeGreaterThanOrEqual(rich.armour.totalCost + rich.plan.plannedArrowCost);
        // The bows alone pay here: those that the arrows do not need are sold too.
        const bowsOnly = visit({ [COINS_ID]: 580, [WILLOW_LONGBOW_ID]: 240, 884: 278 }, 381_000);
        expect(bowsOnly.arrows).toBeLessThan(campArrowsFor(381_000) + 10);
        expect(bowsOnly.plan.arrowCoins).toBe(0);
        expect(bowsOnly.plan.totalBowsToSell).toBe(240 - WILLOW_LONGBOW_RESERVE_HIGH_MAGIC);
        expect(bowsOnly.funds - bowsOnly.armour.totalCost - bowsOnly.plan.plannedArrowCost).toBeGreaterThan(1_000);
        // A camp that cannot pay for all its arrows gives none of them up.
        const poor = visit({ [COINS_ID]: 4, [WILLOW_LONGBOW_ID]: 60 }, 397_800);
        expect(poor.arrows).toBeLessThan(campArrowsFor(397_800));
        expect(poor.arrows).toBeGreaterThan(300);
    });

    test('iron arrows stand in for a better shelf that others emptied or that holds the goods of a player', () => {
        const xp = 295_900, STEEL = 886, MITHRIL = 888, IRON = 884;
        const visit = (coins: number, bows: number, shelves: Record<number, number>, preferredArrow: 'iron_arrow' | 'steel_arrow' = 'iron_arrow') => {
            const o = { stock: { 563: 95, 556: 200, 555: 100, [COINS_ID]: coins, [WILLOW_LONGBOW_ID]: bows, 884: 48 }, targetXpShort: xp, magicLevel: 94, home: 'falador' as const };
            const armour = planRangingGuildArmourTrip({ ...o, rangedLevel: 93, defenceLevel: 99 })!;
            const plan = planDargaudArrowUpgrade({ ...o, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
                armourBowsToSell: armour.bowsToSell, preferredArrow })!;
            const funds = dargaudWillowSellProceeds(plan.totalBowsToSell) + armour.coinsToWithdraw + plan.arrowCoins - armour.totalCost;
            const buys = dargaudVisitBuys({ need: plan.need, cover: plan.cover, upgrades: plan.buys, iron: preferredArrow === 'iron_arrow', shelf: id => shelves[id] ?? 500, coins: funds });
            const qty = (id: number) => buys.find(b => b.id === id)?.qty ?? 0;
            return { plan, funds, qty, arrows: buys.reduce((n, b) => n + b.qty, 0), spent: buys.reduce((n, b) => n + b.estCost, 0) };
        };
        const full = visit(8_523, 255, {});
        // Full shelves: the visit buys the plan, and less than one step past the target.
        for (const b of full.plan.buys) expect(Math.abs(full.qty(b.id) - b.qty)).toBeLessThan(10);
        const cases: Record<string, Record<number, number>> = {
            'steel empty': { [STEEL]: 0 }, 'mithril empty': { [MITHRIL]: 0 }, 'both empty': { [STEEL]: 0, [MITHRIL]: 0 },
            'steel above its base stock': { [STEEL]: 501 }, 'mithril above its base stock': { [MITHRIL]: 700 }, 'iron short': { [IRON]: 90 },
        };
        for (const [name, shelves] of Object.entries(cases)) {
            const v = visit(8_523, 255, shelves);
            // With both better shelves empty his 500 iron arrows are all there is.
            const most = Math.min(v.plan.need, name === 'both empty' ? 500 : Infinity);
            const nextSteel = dargaudBuyChunkCost(12, 500, 500 - v.qty(STEEL), 5);
            expect([name, v.arrows >= most || (name === 'iron short' && v.funds - v.spent < nextSteel)]).toEqual([name, true]);
            expect([name, v.arrows < v.plan.need + 5]).toEqual([name, true]);
            expect([name, v.spent <= v.funds]).toEqual([name, true]);
            for (const [id, count] of Object.entries(shelves)) expect([name, v.qty(+id) <= (count > 500 ? 0 : count)]).toEqual([name, true]);
        }
        // The coins of the bank leave COINS_AFTER_ARROWS there.
        const both = visit(8_523, 255, cases['both empty']!);
        expect(both.qty(IRON)).toBeGreaterThan(full.qty(IRON) + 200);
        expect(both.plan.arrowCoins).toBeLessThanOrEqual(8_523 - 400);
        // A poor account spends its coins: not one step more fits.
        const poor = visit(4, 60, { [STEEL]: 0, [MITHRIL]: 0 });
        expect(poor.arrows).toBeLessThan(poor.plan.need);
        expect(poor.funds - poor.spent).toBeLessThan(5 * 18);
        // ARROW=steel_arrow shoots no iron: mithril stands in for an empty steel shelf.
        const steel = visit(20_000, 255, { [STEEL]: 0 }, 'steel_arrow');
        expect(steel.qty(IRON)).toBe(0);
        expect(steel.qty(MITHRIL)).toBeGreaterThan(0);
    });

    test('a camp held by three other players asks for a logged-out rest that the runner reads', () => {
        const player = (name: string, x: number, z: number) => ({ name, x, z, combatLevel: 90 });
        const st = (...nearbyPlayers: ReturnType<typeof player>[]) => ({ player: { level: 0 }, nearbyPlayers });
        const a = player('Hunter One', 2895, 9792), b = player('Hunter Two', 2904, 9807), far = player('Walker', 2925, 9803);
        const c = player('Hunter Three', 2911, 9810);
        expect(campCrowd(st(a, b), 'Haggisnt')).toEqual([]);
        expect(campCrowd(st(a, b, far, player('haggisnt', 2904, 9808)), 'Haggisnt')).toEqual([]);
        expect(campCrowd(st(a, b, c), 'Haggisnt')).toEqual(['Hunter One', 'Hunter Three', 'Hunter Two']);
        const line = `RESULT fail ranged-dragons ranged=95->95 fail=${campRestText(['Hunter One', 'Hunter Two', 'Hunter Three'])}`;
        expect(shouldWaitOffline(line, 7, line)).toBe(CAMP_REST_TICKS);
        expect(parseSiteToken(line)).toBe('blue-dragons');
        // The crowd still stands there after a rest: no second rest. A free camp, or a run that did not rest, may rest.
        expect(campRestPays(true, campCrowd(st(a, b, c), 'Haggisnt'))).toBe(false);
        expect(campRestPays(true, campCrowd(st(a, b), 'Haggisnt'))).toBe(true);
        expect(campRestPays(false, campCrowd(st(a, b, c), 'Haggisnt'))).toBe(true);
    });

    test('selectBlueArrowChain orders upgraded tiers ahead of iron fallback and validates kit', () => {
        const chain = selectBlueArrowChain({ 882: 500, 884: 1578, 886: 160, 888: 60 }, 'iron_arrow', 100);
        expect(chain).toEqual([
            { id: 888, name: 'mithril_arrow', count: 60 },
            { id: 886, name: 'steel_arrow', count: 160 },
            { id: 884, name: 'iron_arrow', count: 1578 },
        ]);
        // Never selects bronze when preferred is iron_arrow; rejects when combined eligible total < minTotal.
        expect(selectBlueArrowChain({ 882: 500, 884: 50 }, 'iron_arrow', 100)).toEqual([]);
        expect(selectBlueArrowChain({ 884: 1578 }, 'iron_arrow', 100)).toEqual([{ id: 884, name: 'iron_arrow', count: 1578 }]);

        const kit = buildBlueDragonTripKit({
            arrow: chain[0]!,
            arrows: chain[0]!.count,
            extraArrows: chain.slice(1),
            sharks: 5,
            home: 'falador',
            teleportRunes: true,
        });
        expect(kit.find(k => k.id === 888)).toEqual({ id: 888, count: 60, slot: 13, native: 'mithril_arrow' });
        expect(kit.find(k => k.id === 886)).toEqual({ id: 886, count: 160, native: 'steel_arrow' });
        expect(kit.find(k => k.id === 884)).toEqual({ id: 884, count: 1578, native: 'iron_arrow' });
        expect(validateCombatKit(kit).length).toBeGreaterThanOrEqual(0);
    });

    test('runRangedCamp and campBlueDragonKills seamlessly swap quiver from Mithril -> Steel mid-kill and reconcile exact per-arrow asset deltas', async () => {
        let tick = 100;
        let rangedXp = 850_000;
        const callbacks = new Set<() => void>();
        const player: any = {
            name: 'MoreHaggis', worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z,
            level: 0, lifeId: 1, isDead: false, animId: -1, combat: { inCombat: false, targetIndex: -1, targetType: 'none' },
        };
        const inv: Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }> = [
            { id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            { id: DUSTY_KEY_ID, name: 'Dusty key', count: 1, slot: 1 },
            { id: 886, name: 'Steel arrow', count: 150, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
        ];
        const eq: Array<{ slot: number; id: number; name: string; count: number }> = [
            { slot: 3, id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1 },
            { slot: 13, id: 888, name: 'Mithril arrow', count: 3 },
        ];
        const ground: Array<{ id: number; name: string; x: number; z: number; count: number; distance: number; reachable: boolean }> = [];
        const dragon: any = {
            id: BLUE_DRAGON.npc, index: 1418, name: 'Blue dragon', x: 2899, z: 9804, tileX: 2899, tileZ: 9804,
            distance: 4, hp: 105, maxHp: 105, inCombat: false, targetIndex: -1, reachable: true, animId: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        let shots = 0;
        let swappedToSteelMidFight = false;
        const s: any = {
            name: 'MoreHaggis',
            tick: () => tick,
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            ended: new Promise(() => {}),
            client: { selfSlot: 1, var: { 300: 0, 301: 0 }, objType: (id: number) => ({ cost: 100, stackable: id === 888 || id === 886 }) },
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem') {
                    const row = inv.find(i => i.slot === a.slot);
                    if (!row) return { success: false };
                    if (row.id === ANTIDRAGON_SHIELD_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const bow = eq.find(e => e.slot === 3);
                        if (bow) { eq.splice(eq.indexOf(bow), 1); inv.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 4, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 5 });
                    } else if (row.id === MAGIC_SHORTBOW_ID) {
                        inv.splice(inv.indexOf(row), 1);
                        const sh = eq.find(e => e.slot === 5);
                        if (sh) { eq.splice(eq.indexOf(sh), 1); inv.push({ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }); }
                        eq.push({ id: MAGIC_SHORTBOW_ID, name: 'Magic shortbow', count: 1, slot: 3 });
                    } else if (row.id === 886 || row.id === 888) {
                        inv.splice(inv.indexOf(row), 1);
                        const q = eq.find(e => e.slot === 13);
                        if (q && q.id === row.id) {
                            q.count += row.count;
                        } else {
                            if (q) {
                                eq.splice(eq.indexOf(q), 1);
                                inv.push({ id: q.id, name: q.name, count: q.count, slot: 9, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                            }
                            eq.push({ slot: 13, id: row.id, name: row.name, count: row.count });
                        }
                        if (row.id === 886 && dragon.hp > 0) swappedToSteelMidFight = true;
                    }
                }
                return { success: true };
            },
            bot: {},
            sdk: {
                getState: () => ({
                    tick, player,
                    skills: [
                        { name: 'Hitpoints', level: 99, baseLevel: 99 },
                        { name: 'Ranged', level: 90, baseLevel: 90 },
                        { name: 'Prayer', level: 70, baseLevel: 70 },
                    ],
                    inventory: inv.map(i => ({ ...i })),
                    equipment: eq.map(i => ({ ...i })),
                    nearbyNpcs: [dragon], nearbyPlayers: [],
                    groundItems: ground.map(g => ({ ...g })),
                    gameMessages: [], combatEvents: [],
                    autoRetaliateEnabled: false, modalOpen: false, interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
                    prayers: { activePrayers: Array(20).fill(false), prayerPoints: 70, prayerLevel: 70 },
                    dialog: { isOpen: false, options: [], isWaiting: false },
                    combatStyle: { currentStyle: 1, known: true, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getGroundItems: () => ground,
                getSkill: () => ({ level: 99, baseLevel: 99 }),
                getSkillXp: () => rangedXp,
                sendSetCombatStyle: async () => ({ success: true }),
                sendInteractNpc: async () => {
                    shots++;
                    const q = eq.find(e => e.slot === 13);
                    if (shots === 1 && q?.id === 888) {
                        // First shot burns 2 Mithril arrows (3 -> 1), triggering mid-kill swap to Steel (886).
                        q.count = 1;
                        rangedXp += 1000;
                        dragon.hp = 80;
                    } else if (q?.id === 886) {
                        // Second shot with Steel finishes the dragon; 1 Mithril arrow dropped on death tile.
                        q.count -= 1;
                        rangedXp += 9500;
                        dragon.hp = 0;
                        dragon.animId = BLUE_DRAGON.deathAnim;
                        ground.push(
                            { id: 536, name: 'Dragon bones', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                            { id: 888, name: 'Mithril arrow', x: dragon.tileX, z: dragon.tileZ, count: 1, distance: 4, reachable: true },
                        );
                    }
                    return { success: true };
                },
                sendPickup: async (x: number, z: number, id: number) => {
                    player.worldX = x;
                    player.worldZ = z;
                    const idx = ground.findIndex(g => g.x === x && g.z === z && g.id === id);
                    if (idx >= 0) {
                        const g = ground.splice(idx, 1)[0]!;
                        const ex = (id === 888 || id === 886) ? inv.find(i => i.id === id) : undefined;
                        if (ex) ex.count += g.count;
                        else inv.push({ id: g.id, name: g.name, count: g.count, slot: 10 + inv.length });
                    }
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { player.worldX = x; player.worldZ = z; return { success: true }; },
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...callbacks]) cb(); }, 1);
        try {
            const res = await campBlueDragonKills(s, {
                kills: 1,
                perKillCap: 400,
                stop: () => false,
                hardStop: () => false,
                hidesNeeded: 0,
                safe: BLUE_DRAGON_MULTI_SAFE,
                arrowChain: [888, 886],
            });
            expect(res.ok).toBe(true);
            expect(swappedToSteelMidFight).toBe(true);
            // Started with 3 Mithril (used 2, recovered 1 -> net 1 used) and 150 Steel (used 1 -> net 1 used).
            expect(res.ammoUsedById).toEqual({ 888: 1, 886: 1 });
            expect(res.ammoUsed).toBe(2);
            const delta: Record<number, number> = { ...res.drops };
            for (const [id, n] of Object.entries(res.ammoUsedById!)) delta[Number(id)] = (delta[Number(id)] ?? 0) - n;
            expect(combatAssetIssues({ 888: 3, 886: 150 }, { 888: 2, 886: 149, 536: 1 }, delta)).toEqual([]);
        } finally {
            clearInterval(timer);
        }
    });

    test('RANGING_GUILD_BOW_SALESMAN stands west of Dargaud display tables (m41_53 x=2672)', () => {
        expect(RANGING_GUILD_BOW_SALESMAN).toEqual({ x: 2671, z: 3434, level: 0 });
    });

    test('eatSharkIfLow holds session eater so EAT_GUARD does not permanently yield', async () => {
        let tick = 0;
        let hp = 30;
        const inv = [{ id: 329, name: 'Salmon', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
        const listeners = new Set<() => void>();
        const client = {
            selfSlot: 7,
            executeBotAction(a: any) {
                if (a.type === 'useInventoryItem' && a.slot === 0 && inv.length > 0) {
                    inv.pop();
                    hp = Math.min(99, hp + 9);
                }
                return { success: true };
            },
        };
        const sdk = {
            getState: () => ({
                tick,
                player: { worldX: 2945, worldZ: 3368, level: 0, animId: -1, isDead: false },
                skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99 }],
                inventory: inv.map(i => ({ ...i })),
                equipment: [],
                nearbyNpcs: [],
                nearbyPlayers: [],
            }),
            getInventory: () => inv.map(i => ({ ...i })),
            getSkill: (name: string) => name === 'Hitpoints' ? { level: hp, baseLevel: 99 } : { level: 1, baseLevel: 1 },
        };
        const s: any = {
            sdk,
            client,
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => client.executeBotAction(a),
        };
        const guard = startEatGuard(s, { fightOnly: false });
        registerSessionEater(sdk, () => guard.hold());
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const eaten = await eatSharkIfLow(s, 45);
            expect(eaten).toBe(1);
            expect(guard.stats().yielded).toBe(false);
        } finally {
            clearInterval(timer);
            guard.stop();
        }
    });

    test('runRangedCamp finally cancels pending OpNpc walk on a 1-tick foreign abort while still on safespot', async () => {
        let tick = 0;
        const sentWalks: Array<{ x: number; z: number }> = [];
        const listeners = new Set<() => void>();
        const dragon = {
            index: 1422, id: BLUE_DRAGON.npc, name: 'Blue dragon',
            x: 2904, z: 9803, tileX: 2904, tileZ: 9803,
            hp: 105, maxHp: 105, animId: -1, inCombat: false, targetIndex: -1,
            optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
        };
        let attacked = false;
        const state = () => ({
            tick,
            player: { worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, isDead: false, lifeId: 1, animId: -1 },
            skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }, { name: 'Ranged', level: 95, baseLevel: 95 }],
            combatStyle: { currentStyle: 1 },
            autoRetaliateEnabled: false,
            inventory: [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0 }],
            equipment: [{ id: MAGIC_SHORTBOW_ID, slot: 3, count: 1 }, { id: 884, slot: 13, count: 200 }],
            nearbyNpcs: [dragon],
            nearbyPlayers: [{ index: 99, name: 'OtherPlayer' }],
            groundItems: [],
            gameMessages: [],
        });
        const s: any = {
            client: { selfSlot: 7, objType: () => ({ cost: 1, stackable: false }) },
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async () => ({ success: true }),
            bot: { equipItem: async () => ({ success: true }) },
            sdk: {
                getState: state,
                getInventory: () => state().inventory,
                getEquipment: () => state().equipment,
                getGroundItems: () => [],
                getSkill: (n: string) => state().skills.find(sk => sk.name === n),
                getSkillXp: () => 790200,
                sendInteractNpc: async () => {
                    attacked = true;
                    // On the very next tick, another player takes the dragon while player is still on safespot.
                    dragon.inCombat = true;
                    dragon.targetIndex = 33501;
                    return { success: true };
                },
                sendWalk: async (x: number, z: number) => { sentWalks.push({ x, z }); return { success: true }; },
                sendSetCombatStyle: async () => ({ success: true }),
                sendCloseModal: async () => ({ success: true }),
            },
        };
        let eatHeldCount = 0;
        const guard = {
            hold: () => {
                eatHeldCount++;
                let released = false;
                return {
                    ateAt: -Infinity,
                    release: () => {
                        if (released) return;
                        released = true;
                        eatHeldCount--;
                    },
                };
            },
        };
        registerSessionEater(s.sdk, () => guard.hold());
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const res = await runRangedCamp(s, { ...BLUE_DRAGON, safe: BLUE_DRAGON_MULTI_SAFE }, {
                cap: 100, shareCamp: true, lootOnly: true, keepRetaliateOff: true, injuryFloor: 40,
            });
            expect(attacked).toBe(true);
            expect(res.ok).toBe(false);
            expect(res.foreign).toBe(true);
            expect(sentWalks).toContainEqual({ x: BLUE_DRAGON_MULTI_SAFE.x, z: BLUE_DRAGON_MULTI_SAFE.z });
            expect(eatHeldCount).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('campBlueDragonKills wait wakes immediately when pushed off safespot, swaps shield, and returns without waiting 200t', async () => {
        let tick = 0;
        const player: { worldX: number; worldZ: number; level: number; isDead: boolean; lifeId: number; animId: number } = { worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, isDead: false, lifeId: 1, animId: -1 };
        const inv = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0 }];
        const eq = [{ id: MAGIC_SHORTBOW_ID, slot: 3, count: 1 }, { id: 884, slot: 13, count: 200 }];
        let hp = 99;
        let shieldEquippedOnWalk = false;
        let walkedBack = false;
        const listeners = new Set<() => void>();
        const state = () => ({
            tick,
            player: { ...player },
            skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99 }, { name: 'Ranged', level: 95, baseLevel: 95 }],
            combatStyle: { currentStyle: 1 },
            autoRetaliateEnabled: false,
            inventory: inv.map(i => ({ ...i })),
            equipment: eq.map(i => ({ ...i })),
            nearbyNpcs: [],
            nearbyPlayers: [],
            groundItems: [],
            gameMessages: [],
        });
        const s: any = {
            client: { selfSlot: 7, objType: () => ({ cost: 1, stackable: false }) },
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => {
                if (a.type === 'useInventoryItem' && a.slot === 0) {
                    const sh = inv.shift();
                    if (sh) eq.push({ id: sh.id, slot: 5, count: 1 });
                }
                return { success: true };
            },
            bot: {
                equipItem: async (it: any) => {
                    if (it.id === ANTIDRAGON_SHIELD_ID) {
                        const i = inv.findIndex(x => x.id === ANTIDRAGON_SHIELD_ID);
                        if (i >= 0) { inv.splice(i, 1); eq.push({ id: ANTIDRAGON_SHIELD_ID, slot: 5, count: 1 }); }
                    }
                    return { success: true };
                },
            },
            sdk: {
                getState: state,
                getInventory: () => state().inventory,
                getEquipment: () => state().equipment,
                getGroundItems: () => [],
                getSkill: (n: string) => state().skills.find(sk => sk.name === n),
                getSkillXp: () => 790200,
                sendWalk: async (x: number, z: number) => {
                    if (x === BLUE_DRAGON_MULTI_SAFE.x && z === BLUE_DRAGON_MULTI_SAFE.z) {
                        shieldEquippedOnWalk = eq.some(e => e.slot === 5 && e.id === ANTIDRAGON_SHIELD_ID);
                        player.worldX = x;
                        player.worldZ = z;
                        walkedBack = true;
                    }
                    return { success: true };
                },
                sendSetCombatStyle: async () => ({ success: true }),
                sendCloseModal: async () => ({ success: true }),
            },
        };
        const timer = setInterval(() => {
            tick++;
            // Simulate being pulled off the safespot at tick 5 during RANGED_DRAGONS_WAIT.
            if (tick === 5) {
                player.worldX = 2906;
                player.worldZ = 9807;
                hp = 85;
            }
            for (const cb of [...listeners]) cb();
        }, 1);
        const startTick = tick;
        try {
            const res = await campBlueDragonKills(s, {
                kills: 1,
                perKillCap: 400,
                stop: () => tick > 60,
                hardStop: () => tick > 60,
                hidesNeeded: 0,
                safe: BLUE_DRAGON_MULTI_SAFE,
            });
            expect(walkedBack).toBe(true);
            expect(shieldEquippedOnWalk).toBe(true);
            expect(tick - startTick).toBeLessThan(60);
            expect(res.failure).toBe('');
            expect(player.worldX).toBe(BLUE_DRAGON_MULTI_SAFE.x);
            expect(player.worldZ).toBe(BLUE_DRAGON_MULTI_SAFE.z);
        } finally {
            clearInterval(timer);
        }
    });

    test('a crowded wait of a relog ends the trip on the safespot, with no way home and the kit as it is', async () => {
        let tick = 0;
        const sent: string[] = [], asked: number[] = [];
        const listeners = new Set<() => void>();
        const inv = [{ id: ANTIDRAGON_SHIELD_ID, name: 'Anti-dragon shield', count: 1, slot: 0 }];
        const eq = [{ id: MAGIC_SHORTBOW_ID, slot: 3, count: 1 }, { id: 884, slot: 13, count: 200 }];
        const state = () => ({
            tick, player: { worldX: BLUE_DRAGON_MULTI_SAFE.x, worldZ: BLUE_DRAGON_MULTI_SAFE.z, level: 0, isDead: false, lifeId: 1, animId: -1 },
            skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }, { name: 'Ranged', level: 95, baseLevel: 95 }],
            combatStyle: { currentStyle: 1 }, autoRetaliateEnabled: false, inventory: inv, equipment: eq,
            nearbyNpcs: [], nearbyPlayers: [], groundItems: [], gameMessages: [], bank: { isOpen: false, items: [] },
        });
        const send = (what: string) => async () => { sent.push(what); return { success: true }; };
        const s: any = {
            client: { selfSlot: 7 }, tick: () => tick, ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async (a: any) => { sent.push(a.type); return { success: true }; },
            bot: { equipItem: send('equip') },
            sdk: {
                getState: state, getInventory: () => inv, getEquipment: () => eq, getGroundItems: () => [],
                getSkill: (n: string) => state().skills.find(sk => sk.name === n), getSkillXp: () => 790200,
                sendWalk: send('walk'), sendSetCombatStyle: send('style'), sendCloseModal: send('close'),
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            let camp: Awaited<ReturnType<typeof campBlueDragonKills>> | undefined;
            const trip = await combatTrip(s, 'blue', async stop => camp = await campBlueDragonKills(s, {
                kills: 5, perKillCap: 400, stop, hidesNeeded: 0, safe: BLUE_DRAGON_MULTI_SAFE,
                crowdRest: waited => { asked.push(waited); return waited >= 10; },
            }), { cap: 400, stop: () => tick > 300, safe: BLUE_DRAGON_MULTI_SAFE, resumeAtSafe: true, stay: () => !!camp?.rests });
            expect(camp).toMatchObject({ ok: true, rests: true, kills: 0 });
            expect(asked.at(-1)).toBeLessThan(20);
            expect(trip).toMatchObject({ failure: '', banked: false, escaped: false });
            expect(sent).toEqual([]);
        } finally {
            clearInterval(timer);
        }
    });

    test('planEmergencyDargaudArrowRestock recovers MoreHaggis exact post-death bank into Iron arrows and falls back to walking when low on laws', () => {
        const plan = planEmergencyDargaudArrowRestock({
            stock: {
                563: 84, // Law runes (80 reserved -> 4 free)
                556: 105, // Air runes
                555: 81, // Water runes
                995: 64, // Coins
                847: 14, // Willow longbows
            },
            magicLevel: 94,
            home: 'falador',
            reserve: { lawrune: 80 },
            minArrows: 100,
            targetXpShort: 208_350,
        });
        expect(plan).not.toBeNull();
        expect(plan!.buy.id).toBe(884);
        expect(plan!.buy.baseStock).toBe(500);
        expect(plan!.buy.qty).toBeGreaterThanOrEqual(270);
        expect(plan!.useCamelotTele).toBe(true);
        expect(plan!.useHomeTele).toBe(true);
        expect(plan!.bowsToSell).toBeLessThanOrEqual(14);
        expect(plan!.coinsToWithdraw + dargaudWillowSellProceeds(plan!.bowsToSell)).toBeGreaterThanOrEqual(plan!.plannedArrowCost);

        // Falls back cleanly to walking (useCamelotTele/useHomeTele flags) instead of returning null when spare Law runes are low.
        const camOnly = planEmergencyDargaudArrowRestock({
            stock: { 563: 81, 556: 105, 555: 81, 995: 64, 847: 14 },
            magicLevel: 94,
            home: 'falador',
            reserve: { lawrune: 80 },
            minArrows: 100,
            targetXpShort: 208_350,
        });
        expect(camOnly).not.toBeNull();
        expect(camOnly!.useCamelotTele).toBe(true);
        expect(camOnly!.useHomeTele).toBe(false);

        const walkOnly = planEmergencyDargaudArrowRestock({
            stock: { 563: 80, 556: 105, 555: 81, 995: 64, 847: 14 },
            magicLevel: 94,
            home: 'falador',
            reserve: { lawrune: 80 },
            minArrows: 100,
            targetXpShort: 208_350,
        });
        expect(walkOnly).not.toBeNull();
        expect(walkOnly!.useCamelotTele).toBe(false);
        expect(walkOnly!.useHomeTele).toBe(false);
        expect(walkOnly!.buy.qty).toBeGreaterThanOrEqual(270);
    });

    test('a refill cannot spend the last 83 bows for alchemy even at high Magic', () => {
        const trip = { stock: { 847: 83 }, magicLevel: 93, thievingLevel: 99, home: 'falador' as const,
            minArrows: 100, targetXpShort: 200_000 };
        expect(planEmergencyDargaudArrowRestock(trip)?.bowsToSell).toBeGreaterThan(0);
        const restock = planEmergencyDargaudArrowRestock({ ...trip, alchBows: 83 });
        expect(restock?.bowsToSell).toBe(0);
        expect(restock?.thieveCoinsNeeded).toBeGreaterThan(0);
    });

    test('planEmergencyDargaudArrowRestock uses Oak longbows and Ardougne Knight coins for MoreHaggis Trip-2 depleted bank', () => {
        const plan = planEmergencyDargaudArrowRestock({
            stock: {
                563: 81, // Law runes (80 reserved -> 1 free)
                556: 110, // Air runes
                555: 80, // Water runes
                995: 20, // Coins
                845: 10, // Oak longbows
                884: 96, // Iron arrows (< 100 minArrows)
            },
            magicLevel: 94,
            thievingLevel: 99,
            home: 'falador',
            reserve: { lawrune: 80 },
            minArrows: 100,
            targetXpShort: 111_650,
        });
        expect(plan).not.toBeNull();
        expect(plan!.useCamelotTele).toBe(true);
        expect(plan!.useHomeTele).toBe(false);
        expect(plan!.bowsToSell).toBe(0);
        expect(plan!.oakBowsToSell).toBe(10);
        expect(plan!.thieveCoinsNeeded).toBeGreaterThan(0);
        expect(plan!.thieveCoinsNeeded).toBeLessThanOrEqual(5000);
        expect(plan!.buy.qty).toBeGreaterThanOrEqual(300);
        expect(plan!.buy.qty + 96).toBeGreaterThanOrEqual(396);
        const remainingShort = Math.max(
            0,
            plan!.plannedArrowCost
                - plan!.coinsToWithdraw
                - dargaudWillowSellProceeds(plan!.bowsToSell)
                - dargaudOakSellProceeds(plan!.oakBowsToSell),
        );
        expect(plan!.thieveCoinsNeeded).toBeGreaterThanOrEqual(Math.min(5000, Math.ceil(remainingShort * 1.1)));
        const totalFunding = plan!.coinsToWithdraw
            + dargaudWillowSellProceeds(plan!.bowsToSell)
            + dargaudOakSellProceeds(plan!.oakBowsToSell)
            + plan!.thieveCoinsNeeded;
        expect(totalFunding).toBeGreaterThanOrEqual(plan!.plannedArrowCost);
    });

    test('the longbows that arrows-own keeps pay for the ranging armour, better arrows and a refill', () => {
        const stock = { 563: 95, 556: 200, 555: 100, 995: 0, 847: CAMP_BOWS_KEPT, 884: 750 };
        const armour = planRangingGuildArmourTrip({
            stock, rangedLevel: 87, defenceLevel: 60, magicLevel: 92, reserve: { lawrune: 83 }, targetXpShort: 520_000, home: 'falador',
        })!;
        expect(armour.items).toHaveLength(4);
        const better = planDargaudArrowUpgrade({
            stock, magicLevel: 92, armourTotalCost: armour.totalCost, armourCoinsToWithdraw: armour.coinsToWithdraw,
            armourBowsToSell: armour.bowsToSell, targetXpShort: 520_000, preferredArrow: 'iron_arrow',
        })!;
        expect(better.buys.reduce((n, b) => n + b.qty, 0)).toBeGreaterThanOrEqual(100);
        expect(CAMP_BOWS_KEPT - better.totalBowsToSell).toBeGreaterThanOrEqual(10);
    });

    test('a refill after an empty iron shelf buys steel arrows for the rest of the trip', () => {
        const trip = { stock: { 563: 50, 556: 90, 555: 20, 995: 0, 884: 25 }, magicLevel: 99, thievingLevel: 99, home: 'falador' as const, minArrows: 100, targetXpShort: 50_000 };
        expect(planEmergencyDargaudArrowRestock(trip)!.buy.name).toBe('iron_arrow');
        expect(planEmergencyDargaudArrowRestock({ ...trip, ironShelf: 90 })!.buy.name).toBe('iron_arrow');
        const steel = planEmergencyDargaudArrowRestock({ ...trip, ironShelf: 4 })!;
        expect(steel.buy).toMatchObject({ id: 886, qty: 80 });
        expect(steel.thieveCoinsNeeded).toBeGreaterThan(steel.plannedArrowCost);
        expect(selectBlueArrowChain({ 884: 25, 886: 80 }, 'iron_arrow', 100).map(a => a.name)).toEqual(['steel_arrow', 'iron_arrow']);
    });

    test('a low shelf raises the coin goal, and spare longbows go along to pay it', () => {
        const plan = planEmergencyDargaudArrowRestock({
            stock: { 563: 50, 556: 90, 555: 20, 995: 0, 847: 14, 884: 0 }, magicLevel: 99, thievingLevel: 99, home: 'falador', minArrows: 60, targetXpShort: 10_000,
        })!;
        expect(plan.bowsToCarry).toBe(Math.min(14, plan.bowsToSell + 10));
        expect(plan.bowsToCarry).toBeGreaterThan(plan.bowsToSell);
        expect(restockCoinGoal(plan, 500)).toBe(plan.plannedArrowCost);
        expect(restockCoinGoal(plan, 97)).toBe(dargaudBuyChunkCost(3, 500, 97, 60));
        expect(restockCoinGoal(plan, 97)).toBeGreaterThan(plan.plannedArrowCost);
    });

    test('planEmergencyDargaudArrowRestock buys the arrows that 20 longbows pay and passes the knights by', () => {
        const at = (willow: number) => planEmergencyDargaudArrowRestock({
            stock: { 563: 90, 556: 110, 555: 80, 995: 0, 847: willow, 884: 60 },
            magicLevel: 97, thievingLevel: 99, home: 'falador', reserve: { lawrune: 80 }, minArrows: 100, targetXpShort: 105_000,
        })!;
        const paid = at(20);
        expect(paid.thieveCoinsNeeded).toBe(0);
        expect(paid.buy.qty).toBeGreaterThanOrEqual(FUNDED_REFILL_SHARE * 320);
        expect(dargaudWillowSellProceeds(paid.bowsToSell)).toBeGreaterThanOrEqual(paid.plannedArrowCost);
        // Three longbows pay for too few arrows, so the knights pay for the whole refill.
        expect(at(3).thieveCoinsNeeded).toBeGreaterThan(0);
        expect(at(3).buy.qty).toBe(320);
    });

    test('planEmergencyDargaudArrowRestock falls back to Oak longbows only when Thieving is below 55', () => {
        const plan = planEmergencyDargaudArrowRestock({
            stock: {
                563: 81,
                556: 110,
                555: 80,
                995: 20,
                845: 10,
            },
            magicLevel: 94,
            thievingLevel: 1,
            home: 'falador',
            reserve: { lawrune: 80 },
            minArrows: 100,
            targetXpShort: 111_650,
        });
        expect(plan).not.toBeNull();
        expect(plan!.bowsToSell).toBe(0);
        expect(plan!.oakBowsToSell).toBeGreaterThan(0);
        expect(plan!.thieveCoinsNeeded).toBe(0);
        const totalFunding = plan!.coinsToWithdraw + dargaudOakSellProceeds(plan!.oakBowsToSell);
        expect(totalFunding).toBeGreaterThanOrEqual(plan!.plannedArrowCost);
    });

    test('reclaimAntiDragonShieldFromDuke routes directly to Duke room, selects shield option, dismisses objbox, and descends', async () => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const walks: Array<{ x: number; z: number; level: number }> = [];
        const dialogClicks: number[] = [];
        const player = { worldX: 3220, worldZ: 3218, level: 0 };
        const inv: any[] = [];
        let dialog: { isOpen: boolean; isWaiting: boolean; options: Array<{ index: number; text: string }> } = {
            isOpen: false,
            isWaiting: false,
            options: [],
        };
        let stage: 'idle' | 'multi3' | 'objbox' | 'done' = 'idle';
        const s: any = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                if (a.type === 'clickDialogOption') {
                    dialogClicks.push(a.optionIndex);
                    if (stage === 'multi3' && a.optionIndex === 0) {
                        inv.push({ id: ANTIDRAGON_SHIELD_ID, count: 1, slot: 0, name: 'Anti-dragon shield' });
                        stage = 'objbox';
                        dialog = { isOpen: true, isWaiting: false, options: [{ index: 0, text: 'Click here to continue' }] };
                    } else if (stage === 'objbox') {
                        stage = 'done';
                        dialog = { isOpen: false, isWaiting: false, options: [] };
                    }
                }
                return { success: true };
            },
            bot: {
                interactLoc: async () => ({ success: true }),
                talkTo: async () => {
                    stage = 'multi3';
                    dialog = {
                        isOpen: true,
                        isWaiting: false,
                        options: [
                            { index: 0, text: "I seek a shield that will protect me from the dragon's breath." },
                            { index: 1, text: 'Have you any quests for me?' },
                            { index: 2, text: 'Where can I find money?' },
                        ],
                    };
                    return { success: true };
                },
            },
            sdk: {
                getState: () => ({
                    tick,
                    player,
                    inventory: inv,
                    equipment: [],
                    nearbyLocs: [],
                    nearbyNpcs: player.level === 1 ? [{ id: 741, name: 'Duke Horacio', x: 3212, z: 3220 }] : [],
                }),
                getInventory: () => inv,
                getEquipment: () => [],
                getDialog: () => dialog,
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...listeners]) cb();
        }, 1);
        try {
            await reclaimAntiDragonShieldFromDuke(s, () => tick > 100, {
                walk: async to => {
                    walks.push(to);
                    player.worldX = to.x;
                    player.worldZ = to.z;
                    player.level = to.level;
                },
            });
            expect(walks).toEqual([
                { x: 3209, z: 3221, level: 1 },
                { x: 3221, z: 3218, level: 0 },
            ]);
            expect(dialogClicks).toEqual([0, 0]);
            expect(inv.some(i => i.id === ANTIDRAGON_SHIELD_ID)).toBe(true);
            expect(dialog.isOpen).toBe(false);
            expect(player.level).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });
});
