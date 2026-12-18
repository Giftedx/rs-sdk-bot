import { describe, expect, test } from 'bun:test';
import {
    GOLD_ORE_TICKS,
    WATCHTOWER_PREP_ITEMS,
    goldOreStop,
    missingWatchtowerSupplies,
    watchtowerFastLocalOnly,
    watchtowerPackRequest,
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
});
