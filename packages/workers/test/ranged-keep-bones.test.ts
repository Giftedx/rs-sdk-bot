import { describe, expect, test } from 'bun:test';
import {
    RANGED_ARROW_EQUIP_LOW_QUIVER,
    RANGED_ARROW_WIDE_LOOT_FLOOR,
    keepBonePickup,
    rangedTrainOptions,
    selectRecoveredArrows,
    shouldEquipRecoveredArrows,
} from '../src/combat/ranged';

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

    test('equips recovered pack arrows only when the quiver is running low', () => {
        expect(shouldEquipRecoveredArrows(20, 3)).toBe(false);
        expect(shouldEquipRecoveredArrows(RANGED_ARROW_EQUIP_LOW_QUIVER, 1)).toBe(false);
        expect(shouldEquipRecoveredArrows(RANGED_ARROW_EQUIP_LOW_QUIVER - 1, 1)).toBe(true);
        expect(shouldEquipRecoveredArrows(0, 1)).toBe(true);
        expect(shouldEquipRecoveredArrows(0, 0)).toBe(false);
    });

    test('recovers kill-tile/adjacent arrows with normal ammo and widens to 7 tiles only below floor', () => {
        const bounds = { minX: 3220, maxX: 3248, minZ: 3280, maxZ: 3310 };
        const kill = { x: 3230, z: 3296 };
        const ground = [
            { id: 882, x: 3230, z: 3296, distance: 3 }, // on kill tile (0 walk when bones were just looted)
            { id: 882, x: 3233, z: 3297, distance: 1 }, // adjacent to player
            { id: 882, x: 3226, z: 3300, distance: 5 }, // far arrow inside pen
            { id: 882, x: 3210, z: 3296, distance: 4 }, // outside pen bounds
            { id: 884, x: 3230, z: 3296, distance: 0 }, // wrong arrow id
        ];
        // Normal ammo + bones looted: takes kill tile + adjacent only, skips far arrow
        expect(selectRecoveredArrows(ground, 882, kill, RANGED_ARROW_WIDE_LOOT_FLOOR, true, bounds, () => true))
            .toEqual([ground[1]!, ground[0]!]);
        // Normal ammo + did not walk to kill tile: takes only adjacent (distance <= 1)
        expect(selectRecoveredArrows(ground, 882, kill, RANGED_ARROW_WIDE_LOOT_FLOOR, false, bounds, () => true))
            .toEqual([ground[1]!]);
        // Low ammo (< floor): widens to distance <= 7 inside pen, nearest first
        expect(selectRecoveredArrows(ground, 882, kill, RANGED_ARROW_WIDE_LOOT_FLOOR - 1, false, bounds, () => true))
            .toEqual([ground[1]!, ground[0]!, ground[2]!]);
        // Respects own-kill loot filter
        expect(selectRecoveredArrows(ground, 882, kill, 5, true, bounds, g => g.x === 3226))
            .toEqual([ground[2]!]);
    });
});
