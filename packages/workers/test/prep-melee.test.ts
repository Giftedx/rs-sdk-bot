import { describe, expect, test } from 'bun:test';
import { fireMeleeWeapon } from '../src/quest/sweep-plan';
import { prepMeleeTier, type QuestPrepHandle } from '../src/quest/prep-utils';

const lv = (n: number) => () => n;
const own = (...ids: number[]) => ids.map((id) => ({ id, count: 1 }));

describe('prep melee weapon by the shared rule', () => {
    test('a one-handed pick skips the dragon halberd, which takes the shield slot', () => {
        expect(fireMeleeWeapon(own(3204, 1333), lv(99))).toBe(3204);
        expect(fireMeleeWeapon(own(3204, 1333), lv(99), { oneHanded: true })).toBe(1333);
    });

    test('a slash pick skips the dragon mace, which cannot slash a web', () => {
        expect(fireMeleeWeapon(own(1434, 1329), lv(99), { slash: true })).toBe(1329);
    });

    test('the prep takes the adamant sword that the old lists left out', () => {
        const q = {
            inv: () => [],
            st: () => ({ equipment: [] }),
            s: { sdk: { getSkill: () => ({ baseLevel: 35 }) } },
        } as unknown as QuestPrepHandle;
        // At Attack 35 the rune scimitar (Attack 40) is out of reach. The adamant sword (1287) beats the mithril scimitar.
        expect(prepMeleeTier(q, { 1287: 1, 1329: 1, 1333: 1 })).toEqual([1287]);
        expect(prepMeleeTier(q, {})).toEqual([]);
    });
});
