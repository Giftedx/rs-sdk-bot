import { describe, expect, test } from 'bun:test';
import {
    LEGENDS_ITEMS,
    LEGENDS_REWARD_PLANNER,
    createTrainingPicker,
    decideKharaziBeltStep,
    missingLegendsSupplies,
    shiloSwapLoadout,
} from '../src/quest/legends-helpers';

describe('createTrainingPicker', () => {
    test('tracks repeated skill selections like 3x Prayer + 1x Herblore until each XP gain occurs', () => {
        const xp: Record<string, number> = { Prayer: 75_000, Herblore: 2_673_000 };
        const picker = createTrainingPicker(LEGENDS_REWARD_PLANNER, (k) => xp[k] ?? 0);

        expect(picker.remaining()).toEqual(['Prayer', 'Herblore']);
        expect(picker.isSatisfied()).toBe(false);
        expect(picker.pickPatterns().some((r) => r.test('* Prayer *'))).toBe(true);

        // 1st Prayer reward (+191,250 XP)
        xp.Prayer! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 1, Herblore: 0 });
        expect(picker.remaining()).toEqual(['Prayer', 'Herblore']);

        // 2nd Prayer reward (+191,250 XP)
        xp.Prayer! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 2, Herblore: 0 });
        expect(picker.remaining()).toEqual(['Prayer', 'Herblore']);

        // 3rd Prayer reward (+191,250 XP) -> Prayer fulfilled, only Herblore left
        xp.Prayer! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 3, Herblore: 0 });
        expect(picker.remaining()).toEqual(['Herblore']);
        expect(picker.pickPatterns().some((r) => r.test('* Prayer *'))).toBe(false);
        expect(picker.pickPatterns().some((r) => r.test('* Herblore *'))).toBe(true);
        expect(picker.isSatisfied()).toBe(false);

        // 4th pick: Herblore reward
        xp.Herblore! += 191_250;
        expect(picker.counts()).toEqual({ Prayer: 3, Herblore: 1 });
        expect(picker.remaining()).toEqual([]);
        expect(picker.isSatisfied()).toBe(true);
    });

    test('supports 4 distinct skills', () => {
        const xp: Record<string, number> = { Attack: 100, Defence: 100, Strength: 100, Hitpoints: 100 };
        const picker = createTrainingPicker(['Attack', 'Defence', 'Strength', 'Hitpoints'], (k) => xp[k] ?? 0);
        xp.Attack! += 30_000;
        xp.Defence! += 30_000;
        expect(picker.remaining()).toEqual(['Strength', 'Hitpoints']);
        xp.Strength! += 30_000;
        xp.Hitpoints! += 30_000;
        expect(picker.isSatisfied()).toBe(true);
    });
});

describe('decideKharaziBeltStep', () => {
    test('returns done when past target z and aligns/chops/waits cleanly', () => {
        expect(decideKharaziBeltStep([], { x: 2816, z: 2940 }, 2816, 1, 2940, () => false)).toEqual({ kind: 'done' });
        expect(decideKharaziBeltStep([], { x: 2816, z: 2936 }, 2816, -1, 2936, () => false)).toEqual({ kind: 'done' });
        expect(decideKharaziBeltStep([], { x: 2817, z: 2940 }, 2816, -1, 2936, (tx, tz) => tx === 2816 && tz === 2940)).toEqual({
            kind: 'align',
            x: 2816,
            z: 2940,
        });
        expect(
            decideKharaziBeltStep(
                [{ id: 2887, x: 2816, z: 2937 }],
                { x: 2816, z: 2936 },
                2816,
                1,
                2940,
                () => false,
            ),
        ).toEqual({ kind: 'chop', loc: { id: 2887, x: 2816, z: 2937 } });
        expect(
            decideKharaziBeltStep(
                [{ id: 2888, x: 2816, z: 2937 }],
                { x: 2816, z: 2936 },
                2816,
                1,
                2940,
                () => false,
            ),
        ).toEqual({ kind: 'wait_respawn', x: 2816, z: 2937 });
    });
});

describe('missingLegendsSupplies & shiloSwapLoadout', () => {
    test('identifies missing supplies cleanly and keeps Shilo loadouts under 28 slots', () => {
        const fullBank: Record<number, number> = {
            [LEGENDS_ITEMS.coins]: 56_434,
            [LEGENDS_ITEMS.papyrus]: 5,
            [LEGENDS_ITEMS.charcoal]: 5,
            [LEGENDS_ITEMS.axe]: 1,
            [LEGENDS_ITEMS.lockpick]: 1,
            [LEGENDS_ITEMS.pick]: 1,
            [LEGENDS_ITEMS.bar]: 2,
            [LEGENDS_ITEMS.hammer]: 1,
            [LEGENDS_ITEMS.chisel]: 1,
            [LEGENDS_ITEMS.rope]: 1,
            [LEGENDS_ITEMS.vialWater]: 1,
            [LEGENDS_ITEMS.orb]: 1,
            [LEGENDS_ITEMS.soul]: 1,
            [LEGENDS_ITEMS.mind]: 1,
            [LEGENDS_ITEMS.earth]: 1,
            [LEGENDS_ITEMS.water]: 40,
            [LEGENDS_ITEMS.cosmic]: 5,
            [LEGENDS_ITEMS.law]: 30,
            [LEGENDS_ITEMS.air]: 80,
            [LEGENDS_ITEMS.shark]: 30,
            [LEGENDS_ITEMS.machete]: 1,
            [LEGENDS_ITEMS.comp]: 1,
            [LEGENDS_ITEMS.bull]: 1,
            [LEGENDS_ITEMS.bowl]: 1,
            [LEGENDS_ITEMS.bowlBless]: 1,
            [LEGENDS_ITEMS.bowlPure]: 1,
            [LEGENDS_ITEMS.seedsGerm]: 3,
            [LEGENDS_ITEMS.totem]: 1,
            2434: 2,
            1611: 1,
            1609: 1,
            1605: 1,
            1603: 1,
            1601: 1,
            1607: 1,
            1613: 1,
        };
        const miss = missingLegendsSupplies(fullBank);
        expect(miss.needRuneAxe).toBe(false);
        expect(miss.needGoldBars).toBe(0);
        expect(miss.missingGems).toEqual([]);

        const stackable = new Set<number>([
            LEGENDS_ITEMS.coins,
            LEGENDS_ITEMS.soul,
            LEGENDS_ITEMS.mind,
            LEGENDS_ITEMS.earth,
            LEGENDS_ITEMS.water,
            LEGENDS_ITEMS.cosmic,
            LEGENDS_ITEMS.law,
            LEGENDS_ITEMS.air,
            LEGENDS_ITEMS.seedsGerm,
        ]);
        const slotsUsed = (items: ReadonlyArray<{ id: number; amount: number }>) =>
            items.reduce((sum, it) => sum + (stackable.has(it.id) ? 1 : it.amount), 0);

        expect(slotsUsed(shiloSwapLoadout('A', fullBank))).toBeLessThanOrEqual(26);
        expect(slotsUsed(shiloSwapLoadout('B', fullBank))).toBeLessThanOrEqual(27);
        expect(slotsUsed(shiloSwapLoadout('B_SOLO', fullBank))).toBeLessThanOrEqual(27);
        expect(slotsUsed(shiloSwapLoadout('C', fullBank))).toBeLessThanOrEqual(27);
        expect(slotsUsed(shiloSwapLoadout('E', fullBank))).toBeLessThanOrEqual(26);
    });
});
