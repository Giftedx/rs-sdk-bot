import { describe, expect, test } from 'bun:test';
import { BIG_BONE_XP, DRAGON_BONE_XP, prayerBonesTarget } from '../src/prayer-bones';
import { xpForLevel } from '../src/xp-curve';

describe('prayerBonesTarget', () => {
    test('bone XP follows bones.obj bone_exp at XP_RATE 25', () => {
        expect(DRAGON_BONE_XP).toBe(1800);
        expect(BIG_BONE_XP).toBe(375);
    });

    test('IronHaggis before Legends: 3 Prayer picks and 35 big bones leave 40 dragon bones', () => {
        expect(xpForLevel(99)).toBe(998_458);
        expect(prayerBonesTarget({ prayerXp: 341_262, pendingXp: 573_750, bigBones: 35 })).toBe(40);
    });

    test('nothing short gives 0', () => {
        expect(prayerBonesTarget({ prayerXp: 341_262, pendingXp: 765_000, bigBones: 0 })).toBe(0);
    });
});
