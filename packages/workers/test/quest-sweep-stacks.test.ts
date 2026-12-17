import { expect, test } from 'bun:test';
import { spareStacks } from '../src/quest/sweep-plan';

// Route chain 50066689913 seeds 7 and 9: the Demon Slayer bank pass held 60 coins, 2 fire runes from the Varrock
// teleport and 7 prestaged bones (07-smith-iron-furnace.sav), and needed 17 bones, 1 kill bone, law and air runes.
const COINS = 995, FIRE = 554, LAW = 563, BONES = 526;
const pack = [{ id: COINS, count: 60 }, { id: FIRE, count: 2 }, ...Array.from({ length: 7 }, () => ({ id: BONES, count: 1 }))];

test('a stack that the quest does not keep goes to the bank when the inputs do not fit', () => {
    const kept = (id: number) => id === COINS || id === BONES || id === LAW;
    expect(spareStacks(pack, kept)).toEqual([FIRE]);
});

test('kept stacks and unstackable items stay', () => {
    expect(spareStacks(pack, (id) => id === COINS || id === FIRE)).toEqual([]);
    expect(spareStacks([{ id: BONES, count: 1 }], () => false)).toEqual([]);
});
