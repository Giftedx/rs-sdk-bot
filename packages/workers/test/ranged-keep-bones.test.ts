import { describe, expect, test } from 'bun:test';
import { keepBonePickup, rangedTrainOptions } from '../src/combat/ranged';

describe('ranged-train RANGED_KEEP_BONES', () => {
    test('reads the bone count beside RANGED_LOOT=0', () => {
        const o = rangedTrainOptions({ RANGED_LOOT: '0', RANGED_KEEP_BONES: '25', KILLS_PER_TRIP: '100', FOOD_ID: '333' }, ['bun', 's', 'ranged', '30', '3000']);
        expect(o.loot).toBe(false);
        expect(o.keepBones).toBe(25);
        expect(rangedTrainOptions({ RANGED_LOOT: '0', KILLS_PER_TRIP: '100' }, ['bun', 's', 'ranged', '30', '3000']).keepBones).toBe(0);
    });

    test('picks bones until the count and keeps 2 pack slots free', () => {
        expect(keepBonePickup(25, 0, 3)).toBe(true);
        expect(keepBonePickup(25, 24, 25)).toBe(true);
        expect(keepBonePickup(25, 25, 10)).toBe(false);
        expect(keepBonePickup(25, 10, 26)).toBe(false);
        expect(keepBonePickup(0, 0, 0)).toBe(false);
    });
});
