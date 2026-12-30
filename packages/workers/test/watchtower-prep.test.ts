import { describe, expect, test } from 'bun:test';
import {
    GOLD_ORE_TICKS,
    WATCHTOWER_PREP_ITEMS,
    WATCHTOWER_SHAMAN_PATROL,
    goldOreStop,
    missingWatchtowerSupplies,
    nextWatchtowerShamanWaypoint,
    pickArdyDruidTarget,
    shouldBailArdyDruidTower,
    watchtowerAemadShopItems,
    watchtowerArdyTeleportRunes,
    watchtowerCanRunEastGold,
    watchtowerCanRunEastGuam,
    watchtowerCanStageDirectFromEast,
    watchtowerCanUseArdyDruidTower,
    watchtowerCombinedJatixGuamWithdraw,
    watchtowerFastLocalOnly,
    watchtowerGoesOn,
    watchtowerJatixWithdraw,
    watchtowerKitHeld,
    watchtowerPackRequest,
    watchtowerPrepCoinCost,
    watchtowerShopFitsStagingPack,
} from '../src/quest/watchtower-prep';
import { QUEST_RESUME } from '../src/quest/resume';

describe('watchtower-prep planners', () => {
    test('the gold-ore loop stops with a named reason', () => {
        const base = { tick: 100, deadline: 100 + GOLD_ORE_TICKS, mining: 40, pick: true };
        expect(goldOreStop(base)).toBeUndefined();
        expect(goldOreStop({ ...base, mining: 39 })).toBe('gold ore needs Mining 40 (has 39)');
        expect(goldOreStop({ ...base, pick: false })).toBe('gold ore: no pickaxe held or worn');
        expect(goldOreStop({ ...base, tick: base.deadline })).toBe(`gold ore: none mined in ${GOLD_ORE_TICKS} ticks at Al Kharid`);
    });

    test('takes the quest items a stopped run banked: Toban key and the relic parts', () => {
        const pack = watchtowerPackRequest({ [WATCHTOWER_PREP_ITEMS.coins]: 500, 2378: 1, 2373: 1, 2380: 1, 247: 3 });
        for (const id of [2378, 2373, 2380, 247]) expect(pack).toContainEqual({ id, amount: 1 });
        expect(pack.some((it) => it.id === 2377)).toBe(false);
    });

    // Live NotHaggis plan-51-watchtower: at journal stage 10 the prep fetched a guam, bat bones and a vial of water for the
    // potion that the wizard had: 1,695 ticks before 297 ticks of quest.
    test('a started quest misses no supply that it took by its journal stage', () => {
        const miss = (stage: number, owned: Record<number, number> = {}) =>
            missingWatchtowerSupplies(owned, QUEST_RESUME.itwatchtower!.spent?.(stage, (id) => owned[id] ?? 0));
        const fetches = (m: ReturnType<typeof miss>) => [m.needDragonBones, m.needDeathRune, m.needGoldBar, m.needGuam, m.needVialWater, m.needGroundBatBones];
        expect(fetches(miss(2))).toEqual([true, true, true, true, true, true]);
        expect(fetches(miss(3))).toEqual([false, true, true, true, true, true]);
        expect(fetches(miss(6))).toEqual([false, false, true, true, true, true]);
        expect(fetches(miss(7))).toEqual([false, false, false, true, true, true]);
        // At 10 the wizard has the parts only while the potion (2395) or the crystal that it won (2382) is there.
        const potion = { 2395: 1 };
        expect([miss(10, potion), miss(10, { 2382: 1 }), miss(11)].map(fetches)).toEqual(Array(3).fill(Array(6).fill(false)));
        expect(fetches(miss(10))).toEqual([false, false, false, true, true, true]);
        expect(miss(10, { ...potion, [WATCHTOWER_PREP_ITEMS.grimyGuam]: 1, [WATCHTOWER_PREP_ITEMS.batBones]: 1 })).toMatchObject({ hasGrimyGuam: false, hasBatBones: false, needPestle: false });
        // Grew's island takes a rope for each crossing: after the relic the script crosses only for berries and for his crystal.
        const gem = { 2380: 1 };
        expect([miss(2), miss(3, gem), miss(3, { 247: 1, ...gem }), miss(10, { ...potion, ...gem }), miss(10, gem), miss(10, { 247: 1, ...gem })].map((m) => m.needRopes)).toEqual([2, 2, 0, 0, 2, 0]);
        expect([miss(3, { 247: 1 }), miss(6, { 247: 1 }), miss(10, potion), miss(11)].map((m) => m.needRopes)).toEqual([2, 2, 2, 0]);
        // The last enclave visit still needs a light for the nightshade cave and a pickaxe for the rock.
        expect(miss(10, potion)).toMatchObject({ needCandle: true, needPickaxe: true });
    });

    test('a started quest names the quest items that a stopped run holds', () => {
        const held = (stage: number) => QUEST_RESUME.itwatchtower!.held?.(stage);
        expect([1, 2, 3, 5, 6, 7, 10].map(held)).toEqual([[2384], [], [2380, 2372], [2380], [2380, 2376], [2380, 2376, 2381], [2380, 2376, 2381]]);
        // The lever asks for the four crystals in the pack (quest_itwatchtower.rs2:518, 548-552).
        expect(held(11)).toEqual([2380, 2381, 2382, 2383]);
    });

    test('a stop with the rest of the kit in the pack needs no bank pass', () => {
        const pack = (...ids: number[]): Record<number, number> => Object.fromEntries(ids.map((id) => [id, 1]));
        const kit = { ...pack(1265, 594, 1540), 329: 10 }, crystals = pack(2380, 2381, 2382, 2383);
        // The live stop: the four crystals, no potion and no food needed. The lever at 11 also asks for them in the pack.
        expect([10, 11].map((s) => watchtowerKitHeld(s, crystals))).toEqual([true, true]);
        expect([10, 11].map((s) => watchtowerKitHeld(s, { ...kit, ...pack(2380, 2381, 2382) }))).toEqual([false, false]);
        const shamans = { ...kit, ...pack(2376, 2380, 2381, 2395) };
        expect(watchtowerKitHeld(10, shamans)).toBe(true);
        for (const lost of [1265, 594, 1540, 2376, 2381, 2395]) expect(watchtowerKitHeld(10, { ...shamans, [lost]: 0 })).toBe(false);
        // The potion is lost, and the pack holds the parts of a new one.
        expect(watchtowerKitHeld(10, { ...shamans, 2395: 0, ...pack(249, 227, 2391, 247) })).toBe(true);
        expect(watchtowerKitHeld(10, { ...shamans, 329: 4 })).toBe(false);
        // The potion's parts at 7, the ogre tasks open at 2.
        const caves = { ...kit, ...pack(2376, 2380, 2381, 249, 227, 2391, 247) };
        expect(watchtowerKitHeld(7, caves)).toBe(true);
        expect(watchtowerKitHeld(7, { ...caves, 249: 0 })).toBe(false);
        expect(watchtowerKitHeld(2, { ...caves, ...pack(536, 560, 2357), 954: 2, 995: 500 })).toBe(false);
    });

    test('a held kit goes on at the tower, on the hill and in the enclave, and walks there from other ground', () => {
        const on = (worldX: number, worldZ: number, level: number, stage = 10) => watchtowerGoesOn({ worldX, worldZ, level }, stage);
        expect([on(2548, 3117, 1), on(2540, 3054, 0), on(2588, 9410, 0)]).toEqual(['here', 'here', 'here']);
        expect([on(2946, 3368, 0), on(2504, 9442, 0), on(2588, 9410, 0, 7), on(3208, 3220, 2)]).toEqual(['walk', undefined, undefined, undefined]);
    });

    test('detects missing supplies and treats grimy guam / unground bat bones properly', () => {
        const partial = {
            [WATCHTOWER_PREP_ITEMS.grimyGuam]: 1,
            [WATCHTOWER_PREP_ITEMS.batBones]: 1,
            [WATCHTOWER_PREP_ITEMS.pestle]: 1,
            [WATCHTOWER_PREP_ITEMS.unlitCandle]: 1,
            [WATCHTOWER_PREP_ITEMS.tinderbox]: 1,
            [WATCHTOWER_PREP_ITEMS.rope]: 1,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            1275: 1,
            [WATCHTOWER_PREP_ITEMS.antiDragonShield]: 1,
        };
        const m = missingWatchtowerSupplies(partial);
        expect(m.hasGrimyGuam).toBe(true);
        expect(m.needGuam).toBe(false);
        expect(m.hasBatBones).toBe(true);
        expect(m.needGroundBatBones).toBe(false);
        expect(m.needCandle).toBe(false);
        expect(m.needRopes).toBe(1);
        expect(m.needVialWater).toBe(true);
        expect(m.needDeathRune).toBe(true);
    });

    test('builds Watch Tower staging pack within inventory space', () => {
        const bank = {
            [WATCHTOWER_PREP_ITEMS.coins]: 5000,
            [WATCHTOWER_PREP_ITEMS.rope]: 2,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
            [WATCHTOWER_PREP_ITEMS.guam]: 1,
            [WATCHTOWER_PREP_ITEMS.vialWater]: 1,
            [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
            [WATCHTOWER_PREP_ITEMS.litCandle]: 1,
            1275: 1,
            385: 10,
        };
        const pack = watchtowerPackRequest(bank);
        const totalSlots = pack.reduce((sum, it) => sum + (it.id === WATCHTOWER_PREP_ITEMS.coins ? 1 : it.amount), 0);
        expect(totalSlots).toBeLessThanOrEqual(22);
        expect(pack.some((it) => it.id === WATCHTOWER_PREP_ITEMS.groundBatBones && it.amount === 1)).toBe(true);
    });

    test('accepts lit torch or lit black candle as Watch Tower light source', () => {
        for (const lightId of [WATCHTOWER_PREP_ITEMS.litTorch, WATCHTOWER_PREP_ITEMS.litBlackCandle]) {
            const miss = missingWatchtowerSupplies({
                [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
                [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
                [WATCHTOWER_PREP_ITEMS.guam]: 1,
                [WATCHTOWER_PREP_ITEMS.vialWater]: 1,
                [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
                [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
                [WATCHTOWER_PREP_ITEMS.rope]: 2,
                [lightId]: 1,
                1265: 1,
                [WATCHTOWER_PREP_ITEMS.antiDragonShield]: 1,
                329: 10,
            });
            expect(miss.needCandle).toBe(false);
            const pack = watchtowerPackRequest({
                [WATCHTOWER_PREP_ITEMS.coins]: 500,
                [WATCHTOWER_PREP_ITEMS.rope]: 2,
                [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
                [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
                [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
                [WATCHTOWER_PREP_ITEMS.guam]: 1,
                [WATCHTOWER_PREP_ITEMS.vialWater]: 1,
                [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
                [lightId]: 1,
                1265: 1,
                329: 10,
            });
            expect(pack.some((it) => it.id === lightId && it.amount === 1)).toBe(true);
            expect(pack.some((it) => it.id === WATCHTOWER_PREP_ITEMS.unlitCandle)).toBe(false);
        }
    });

    test('takes the fast bank-only path only when no death rune or pestle must be fetched', () => {
        const all = {
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.guam]: 1,
            [WATCHTOWER_PREP_ITEMS.vialWater]: 1,
            [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
            [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
            [WATCHTOWER_PREP_ITEMS.litCandle]: 1,
        };
        expect(watchtowerFastLocalOnly(missingWatchtowerSupplies(all))).toBe(true);
        const { [WATCHTOWER_PREP_ITEMS.deathRune]: _rune, ...noRune } = all;
        expect(watchtowerFastLocalOnly(missingWatchtowerSupplies(noRune))).toBe(false);
        const { [WATCHTOWER_PREP_ITEMS.groundBatBones]: _ground, ...unground } = all;
        expect(watchtowerFastLocalOnly(missingWatchtowerSupplies({ ...unground, [WATCHTOWER_PREP_ITEMS.batBones]: 1 }))).toBe(false);
        expect(watchtowerFastLocalOnly(missingWatchtowerSupplies({ ...unground, [WATCHTOWER_PREP_ITEMS.batBones]: 1, [WATCHTOWER_PREP_ITEMS.pestle]: 1 }))).toBe(true);
    });

    test('watchtowerJatixWithdraw brings coins for Jatix and banked bat bones for on-site grinding', () => {
        expect(watchtowerJatixWithdraw({
            [WATCHTOWER_PREP_ITEMS.coins]: 20_000,
            [WATCHTOWER_PREP_ITEMS.batBones]: 1,
        })).toEqual([
            { id: WATCHTOWER_PREP_ITEMS.coins, amount: 50 },
            { id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 },
        ]);
        expect(watchtowerJatixWithdraw({
            [WATCHTOWER_PREP_ITEMS.coins]: 12,
            [WATCHTOWER_PREP_ITEMS.batBones]: 1,
            [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
        })).toEqual([{ id: WATCHTOWER_PREP_ITEMS.coins, amount: 12 }]);
        expect(watchtowerJatixWithdraw({})).toEqual([]);
    });

    test('watchtowerArdyTeleportRunes respects Plague City, Magic 51, distance, and WALK_RESERVE_COUNTS', () => {
        const bank = {
            [WATCHTOWER_PREP_ITEMS.lawRune]: 41,
            [WATCHTOWER_PREP_ITEMS.waterRune]: 76,
        };
        expect(watchtowerArdyTeleportRunes({
            bank, magicLevel: 99, plagueCityComplete: true, distToArdy: 291, reserve: { lawrune: 27 },
        })).toEqual([
            { id: WATCHTOWER_PREP_ITEMS.lawRune, amount: 2 },
            { id: WATCHTOWER_PREP_ITEMS.waterRune, amount: 2 },
        ]);
        // Never dip into reserved laws (28 - 27 = 1 < 2).
        expect(watchtowerArdyTeleportRunes({
            bank: { ...bank, [WATCHTOWER_PREP_ITEMS.lawRune]: 28 },
            magicLevel: 99, plagueCityComplete: true, distToArdy: 291, reserve: { lawrune: 27 },
        })).toEqual([]);
        expect(watchtowerArdyTeleportRunes({
            bank, magicLevel: 50, plagueCityComplete: true, distToArdy: 291,
        })).toEqual([]);
        expect(watchtowerArdyTeleportRunes({
            bank, magicLevel: 99, plagueCityComplete: false, distToArdy: 291,
        })).toEqual([]);
        expect(watchtowerArdyTeleportRunes({
            bank, magicLevel: 99, plagueCityComplete: true, distToArdy: 40,
        })).toEqual([]);
    });

    test('watchtowerAemadShopItems targets 2 total ropes in staging pack and watchtowerShopFitsStagingPack guards overflow', () => {
        const missOneRope = missingWatchtowerSupplies({
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.guam]: 1,
            [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
            [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
            [WATCHTOWER_PREP_ITEMS.litBlackCandle]: 1,
            [WATCHTOWER_PREP_ITEMS.rope]: 1,
            1265: 1,
            329: 20,
        });
        expect(missOneRope.needRopes).toBe(1);
        expect(watchtowerAemadShopItems(missOneRope, true)).toEqual([
            { id: WATCHTOWER_PREP_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 },
            { id: WATCHTOWER_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: 2 },
        ]);
        expect(watchtowerAemadShopItems(missOneRope, false)).toEqual([
            { id: WATCHTOWER_PREP_ITEMS.vialWater, pattern: /^vial of water$/i, wantTotal: 1 },
            { id: WATCHTOWER_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: 1 },
        ]);

        const normalPack = watchtowerPackRequest({
            [WATCHTOWER_PREP_ITEMS.coins]: 5000,
            [WATCHTOWER_PREP_ITEMS.rope]: 1,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
            [WATCHTOWER_PREP_ITEMS.guam]: 1,
            [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
            [WATCHTOWER_PREP_ITEMS.litBlackCandle]: 1,
            1265: 1,
            329: 20,
        });
        expect(watchtowerShopFitsStagingPack(normalPack, missOneRope)).toBe(true);

        const crowdedPack = [
            ...normalPack,
            { id: 2378, amount: 1 }, { id: 2377, amount: 1 }, { id: 2393, amount: 1 },
            { id: 2373, amount: 1 }, { id: 2374, amount: 1 }, { id: 2375, amount: 1 },
            { id: 2372, amount: 1 }, { id: 2376, amount: 1 },
        ];
        expect(watchtowerShopFitsStagingPack(crowdedPack, missOneRope)).toBe(false);
    });

    test('East gold mining and Chaos Druids defer until pickaxe / food prerequisites exist in bank', () => {
        expect(watchtowerCanRunEastGold({})).toBe(false);
        expect(watchtowerCanRunEastGold({ 1265: 1 })).toBe(true);
        expect(watchtowerCanRunEastGold({ 1265: 1, [WATCHTOWER_PREP_ITEMS.goldBar]: 1 })).toBe(false);

        expect(watchtowerCanRunEastGuam({})).toBe(false);
        expect(watchtowerCanRunEastGuam({ 329: 9 })).toBe(false);
        expect(watchtowerCanRunEastGuam({ 329: 10 })).toBe(true);
        expect(watchtowerCanRunEastGuam({ 329: 10, [WATCHTOWER_PREP_ITEMS.guam]: 1 })).toBe(false);
    });

    test('watchtowerCombinedJatixGuamWithdraw bundles gear, Jatix pestle coins/bat bones, and 5 PLAIN_FOOD', () => {
        const bank = {
            1287: 1,
            [WATCHTOWER_PREP_ITEMS.antiDragonShield]: 1,
            [WATCHTOWER_PREP_ITEMS.coins]: 20_000,
            [WATCHTOWER_PREP_ITEMS.batBones]: 1,
            329: 12,
        };
        expect(watchtowerCombinedJatixGuamWithdraw(bank, [1287, WATCHTOWER_PREP_ITEMS.antiDragonShield])).toEqual([
            { id: 1287, amount: 1 },
            { id: WATCHTOWER_PREP_ITEMS.antiDragonShield, amount: 1 },
            { id: WATCHTOWER_PREP_ITEMS.coins, amount: 50 },
            { id: WATCHTOWER_PREP_ITEMS.batBones, amount: 1 },
            { id: 329, amount: 5 },
        ]);
        // Cakes (1891) are not PLAIN_FOOD for melee-gather; falls back cleanly when < 5 PLAIN_FOOD exist.
        expect(watchtowerCombinedJatixGuamWithdraw({ ...bank, 329: 4, 1891: 10 }, [1287])).toBeNull();
    });

    test('watchtowerCanStageDirectFromEast returns Ardougne teleport runes only when no West field fetches remain and pack+runes fit', () => {
        const readyBank = {
            [WATCHTOWER_PREP_ITEMS.coins]: 20_000,
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.guam]: 1,
            [WATCHTOWER_PREP_ITEMS.groundBatBones]: 1,
            [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
            [WATCHTOWER_PREP_ITEMS.litBlackCandle]: 1,
            [WATCHTOWER_PREP_ITEMS.rope]: 2,
            1265: 1,
            329: 20,
            [WATCHTOWER_PREP_ITEMS.lawRune]: 41,
            [WATCHTOWER_PREP_ITEMS.waterRune]: 76,
        };
        expect(watchtowerCanStageDirectFromEast({
            bank: readyBank, magicLevel: 99, plagueCityComplete: true, distToArdy: 291, reserve: { lawrune: 27 },
        })).toEqual([
            { id: WATCHTOWER_PREP_ITEMS.lawRune, amount: 2 },
            { id: WATCHTOWER_PREP_ITEMS.waterRune, amount: 2 },
        ]);
        // Missing death rune requires West field fetch -> must not stage directly from East.
        expect(watchtowerCanStageDirectFromEast({
            bank: { ...readyBank, [WATCHTOWER_PREP_ITEMS.deathRune]: 0 },
            magicLevel: 99, plagueCityComplete: true, distToArdy: 291, reserve: { lawrune: 27 },
        })).toEqual([]);
        // Respects law reserve.
        expect(watchtowerCanStageDirectFromEast({
            bank: { ...readyBank, [WATCHTOWER_PREP_ITEMS.lawRune]: 28 },
            magicLevel: 99, plagueCityComplete: true, distToArdy: 291, reserve: { lawrune: 27 },
        })).toEqual([]);
    });

    test('watchtowerCanUseArdyDruidTower admits West Ardougne start at Thieving >= 46 when only Guam and shop items are missing', () => {
        const ardyBank = {
            [WATCHTOWER_PREP_ITEMS.coins]: 358,
            [WATCHTOWER_PREP_ITEMS.goldBar]: 1,
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.batBones]: 1,
            [WATCHTOWER_PREP_ITEMS.pestle]: 1,
            [WATCHTOWER_PREP_ITEMS.deathRune]: 1,
            [WATCHTOWER_PREP_ITEMS.litBlackCandle]: 1,
            1265: 1,
            329: 20,
        };
        expect(watchtowerCanUseArdyDruidTower({ bank: ardyBank, distToArdy: 10, thievingLevel: 99 })).toBe(true);
        // Rejects below Thieving 46 (locked_door_loc_2554 level requirement).
        expect(watchtowerCanUseArdyDruidTower({ bank: ardyBank, distToArdy: 10, thievingLevel: 45 })).toBe(false);
        // Rejects when starting on the East side (e.g. Falador).
        expect(watchtowerCanUseArdyDruidTower({ bank: ardyBank, distToArdy: 250, thievingLevel: 99 })).toBe(false);
        // Rejects when Guam is already owned or East/West field fetches remain.
        expect(watchtowerCanUseArdyDruidTower({ bank: { ...ardyBank, [WATCHTOWER_PREP_ITEMS.guam]: 1 }, distToArdy: 10, thievingLevel: 99 })).toBe(false);
        expect(watchtowerCanUseArdyDruidTower({ bank: { ...ardyBank, [WATCHTOWER_PREP_ITEMS.goldBar]: 0 }, distToArdy: 10, thievingLevel: 99 })).toBe(false);
        expect(watchtowerCanUseArdyDruidTower({ bank: { ...ardyBank, [WATCHTOWER_PREP_ITEMS.pestle]: 0 }, distToArdy: 10, thievingLevel: 99 })).toBe(false);
        expect(watchtowerCanUseArdyDruidTower({ bank: { ...ardyBank, [WATCHTOWER_PREP_ITEMS.deathRune]: 0 }, distToArdy: 10, thievingLevel: 99 })).toBe(false);
    });

    test('watchtowerPrepCoinCost prices only remaining Watch Tower shop buys + chasm toll when Dragon bones are owned', () => {
        const ready = {
            [WATCHTOWER_PREP_ITEMS.dragonBones]: 1,
            [WATCHTOWER_PREP_ITEMS.batBones]: 1,
            [WATCHTOWER_PREP_ITEMS.pestle]: 1,
            1265: 1,
            329: 20,
        };
        expect(watchtowerPrepCoinCost(ready)).toBe(150);
        // Low food requires Baker cakes (+500 gp).
        expect(watchtowerPrepCoinCost({ ...ready, 329: 2 })).toBeGreaterThanOrEqual(550);
    });

    test('nextWatchtowerShamanWaypoint cycles across enclave including northern shaman 2599,9461 and skips nearby waypoints', () => {
        // Standing at the southern center (2592,9439) skips index 0 and moves immediately to northern shaman (2599,9458).
        const wp1 = nextWatchtowerShamanWaypoint({ x: 2592, z: 9439 }, 0);
        expect({ x: wp1.x, z: wp1.z }).toEqual(WATCHTOWER_SHAMAN_PATROL[1]);
        expect(wp1.nextIdx).toBe(2);
        // From northern shaman, advances to west shaman (2578,9451) then east (2606,9449).
        const wp2 = nextWatchtowerShamanWaypoint({ x: 2599, z: 9458 }, wp1.nextIdx);
        expect({ x: wp2.x, z: wp2.z }).toEqual(WATCHTOWER_SHAMAN_PATROL[2]);
        const wp3 = nextWatchtowerShamanWaypoint({ x: 2578, z: 9451 }, wp2.nextIdx);
        expect({ x: wp3.x, z: wp3.z }).toEqual(WATCHTOWER_SHAMAN_PATROL[3]);
    });

    test('pickArdyDruidTarget prefers attacker on self and skips rival-occupied or blocked targets', () => {
        const selfSlot = 7;
        const selfTarget = 32768 + selfSlot;
        const rivalTarget = 32768 + 99;
        const blocked = new Map<number, number>([[10, 108]]);
        const druids = [
            { index: 10, inCombat: false, distance: 1 },
            { index: 11, inCombat: true, targetIndex: rivalTarget, distance: 1 },
            { index: 12, inCombat: false, targetIndex: rivalTarget, distance: 1 },
            { index: 13, inCombat: true, targetIndex: selfTarget, distance: 3 },
            { index: 14, inCombat: false, distance: 2 },
        ];
        expect(pickArdyDruidTarget(druids, { selfSlot, curTick: 100, blockedUntil: blocked })?.index).toBe(13);
        expect(pickArdyDruidTarget(druids.filter((d) => d.index !== 13), { selfSlot, curTick: 100, blockedUntil: blocked })?.index).toBe(14);
        expect(pickArdyDruidTarget(druids.filter((d) => d.index !== 13 && d.index !== 14), { selfSlot, curTick: 100, blockedUntil: blocked })).toBeUndefined();
    });

    test('shouldBailArdyDruidTower keeps empty towers running and scales bail patience with crowd size', () => {
        expect(shouldBailArdyDruidTower({ othersInTower: 0, ticksWithoutXp: 500 })).toBe(false);
        expect(shouldBailArdyDruidTower({ othersInTower: 1, ticksWithoutXp: 89 })).toBe(false);
        expect(shouldBailArdyDruidTower({ othersInTower: 1, ticksWithoutXp: 90 })).toBe(true);
        expect(shouldBailArdyDruidTower({ othersInTower: 2, ticksWithoutXp: 54 })).toBe(false);
        expect(shouldBailArdyDruidTower({ othersInTower: 2, ticksWithoutXp: 55 })).toBe(true);
        expect(shouldBailArdyDruidTower({ othersInTower: 3, ticksWithoutXp: 39 })).toBe(false);
        expect(shouldBailArdyDruidTower({ othersInTower: 3, ticksWithoutXp: 40 })).toBe(true);
    });
});

test('the open ground before the east gate is not on the ledge of the city guard', async () => {
    const { onWatchtowerLedge } = await import('../src/quest/watchtower-prep');
    for (const [x, z] of [[2530, 3029], [2527, 3032], [2545, 3032], [2541, 3036]]) expect([x, z, onWatchtowerLedge(x!, z!)]).toEqual([x, z, true]);
    for (const [x, z] of [[2550, 3032], [2549, 3029], [2548, 3036], [2543, 3040], [2530, 3026]]) expect([x, z, onWatchtowerLedge(x!, z!)]).toEqual([x, z, false]);
});

test('the terrace of the sixth cave is not in the jump pocket', async () => {
    const { inWatchtowerJumpPocket } = await import('../src/quest/watchtower-prep');
    for (const [x, z] of [[2508, 3011], [2524, 3012], [2531, 3026], [2526, 3020]]) expect([x, z, inWatchtowerJumpPocket(x!, z!)]).toEqual([x, z, true]);
    for (const [x, z] of [[2529, 3012], [2529, 3013], [2535, 3013], [2506, 3011], [2549, 3027]]) expect([x, z, inWatchtowerJumpPocket(x!, z!)]).toEqual([x, z, false]);
});
