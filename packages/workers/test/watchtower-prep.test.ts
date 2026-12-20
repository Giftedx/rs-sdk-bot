import { describe, expect, test } from 'bun:test';
import {
    GOLD_ORE_TICKS,
    WATCHTOWER_PREP_ITEMS,
    goldOreStop,
    missingWatchtowerSupplies,
    watchtowerAemadShopItems,
    watchtowerArdyTeleportRunes,
    watchtowerCanRunEastGold,
    watchtowerCanRunEastGuam,
    watchtowerCanStageDirectFromEast,
    watchtowerCombinedJatixGuamWithdraw,
    watchtowerFastLocalOnly,
    watchtowerJatixWithdraw,
    watchtowerPackRequest,
    watchtowerShopFitsStagingPack,
} from '../src/quest/watchtower-prep';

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
});
