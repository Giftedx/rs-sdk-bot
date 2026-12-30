import { expect, test } from 'bun:test';
import { spareStacks, keepsItem, canWearGatherWeaponEarly, displacedWornForEarlyWeapon, demonRunesForBones } from '../src/quest/sweep-plan';

// Route chain 50066689913 seeds 7 and 9: the Demon Slayer bank pass held 60 coins, 2 fire runes from the Varrock
// teleport and 7 prestaged bones (07-smith-iron-furnace.sav), and needed 17 bones, 1 kill bone, law and air runes.
const COINS = 995, FIRE = 554, LAW = 563, BONES = 526;
const pack = [{ id: COINS, count: 60 }, { id: FIRE, count: 2 }, ...Array.from({ length: 7 }, () => ({ id: BONES, count: 1 }))];

test('a full Eadgar shop pass protects carried coins even with no coin withdrawal', () => {
    const spare = (cost: number) => spareStacks(pack, id => keepsItem('eadgar', id, () => true, cost));
    expect(spare(196)).toEqual([FIRE]);
    expect(spare(0)).toEqual([COINS, FIRE]);
});

test('the gather weapon can free one slot only when it displaces no other equipment', () => {
    expect(canWearGatherWeaponEarly(1287, [])).toBe(true);
    expect(canWearGatherWeaponEarly(1287, [{ slot: 3 }])).toBe(false);
    expect(canWearGatherWeaponEarly(1287, [{ slot: 5 }])).toBe(true);
    expect(canWearGatherWeaponEarly(1319, [{ slot: 5 }])).toBe(false);
    expect(canWearGatherWeaponEarly(995, [])).toBe(false);
});

test('displacedWornForEarlyWeapon identifies leftover worn weapon/shield to bank when freeing a gather slot', () => {
    expect(displacedWornForEarlyWeapon(1287, [])).toEqual([]);
    // Leftover Staff of fire (1387, slot 3) from a prior stage is displaced by a 1h gather weapon.
    expect(displacedWornForEarlyWeapon(1287, [{ id: 1387, slot: 3 }])).toEqual([{ id: 1387, slot: 3 }]);
    // Shield (slot 5) is untouched by a 1h weapon, but displaced by a 2h sword (1319).
    expect(displacedWornForEarlyWeapon(1287, [{ id: 1540, slot: 5 }])).toEqual([]);
    expect(displacedWornForEarlyWeapon(1319, [{ id: 1387, slot: 3 }, { id: 1540, slot: 5 }])).toEqual([
        { id: 1387, slot: 3 },
        { id: 1540, slot: 5 },
    ]);
    // Non-weapon returns null.
    expect(displacedWornForEarlyWeapon(995, [])).toBeNull();
});

test('Demon Slayer leaves its teleport runes in the bank when the bones need the slots', () => {
    expect(demonRunesForBones('demon', new Map([[BONES, 15], [LAW, 1], [FIRE, 1]]), [])).toEqual([LAW, FIRE]);
    // With no bone in the bank, the bones are only the row of the kills.
    expect(demonRunesForBones('demon', new Map([[LAW, 1], [FIRE, 1]]), [{ id: BONES, count: 25 }])).toEqual([LAW, FIRE]);
    // The runes stay when the bones wait in the bank, and in each other quest.
    expect(demonRunesForBones('demon', new Map([[LAW, 2], [FIRE, 1]]), [])).toEqual([]);
    expect(demonRunesForBones('prince', new Map([[BONES, 25], [LAW, 1]]), [])).toEqual([]);
});

test('a stack that the quest does not keep goes to the bank when the inputs do not fit', () => {
    const kept = (id: number) => id === COINS || id === BONES || id === LAW;
    expect(spareStacks(pack, kept)).toEqual([FIRE]);
});

test('kept stacks and unstackable items stay', () => {
    expect(spareStacks(pack, (id) => id === COINS || id === FIRE)).toEqual([]);
    expect(spareStacks([{ id: BONES, count: 1 }], () => false)).toEqual([]);
});
