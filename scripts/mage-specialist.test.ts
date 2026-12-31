import { expect, test } from 'bun:test';
import { MAGIC_ARENA_GIVE, MAGIC_ARENA_NOTED, MAGIC_ARENA_SPECIALIST_KIT, resolveSupplierKitPlan } from '../packages/workers/src/logistics/specialist-supply';
import { ITEM_IDS } from './fast-skills-lib';
import { bestItemSpell, bestWave, CHARGE_BASE, doseOpens, shortOfCharge } from './mage-specialist';
import { ENCHANT_TIERS, magicDrink } from './magic-specialist';

const NATURE = { id: 561, slot: 0, count: 100 };
const NOTES = { id: 1638, slot: 1, count: 100 };
const DRAGONSTONE = { id: ITEM_IDS.dragonstone_ring, slot: 2, count: 1 };
const DIAMOND = { id: ITEM_IDS.diamond_ring, slot: 3, count: 1 };

test('the best wave needs its level and its runes', () => {
 const runes = [{ id: ITEM_IDS.waterrune, count: 100 }, { id: ITEM_IDS.earthrune, count: 100 }];
 expect(bestWave(61, runes)).toBeUndefined();
 expect(bestWave(62, runes)).toBe('magic:wind_wave');
 expect(bestWave(65, runes)).toBe('magic:water_wave');
 expect(bestWave(70, runes)).toBe('magic:earth_wave');
 expect(bestWave(75, runes)).toBe('magic:fire_wave');
 // Without the runes of its element, the next wave down goes out.
 expect(bestWave(70, [])).toBe('magic:wind_wave');
});

test('a held ring goes before alchemy, and a level that is too low skips it', () => {
 const component = (id: number) => ENCHANT_TIERS.find(t => t.ringId === id)!.component;
 expect(bestItemSpell([NATURE, NOTES, DIAMOND, DRAGONSTONE], 68)).toEqual({ slot: 2, component: component(DRAGONSTONE.id), hold: 3 });
 expect(bestItemSpell([NATURE, NOTES, DIAMOND, DRAGONSTONE], 67)).toEqual({ slot: 3, component: component(DIAMOND.id), hold: 3 });
 expect(bestItemSpell([NOTES], 67)).toBeUndefined();
 expect(bestItemSpell([NATURE, NOTES], 20)).toBeUndefined();
});

test('high alchemy goes out from level 55, but not where its hold of 5 ticks delays a wave', () => {
 expect(bestItemSpell([NATURE, NOTES], 54)?.hold).toBe(3);
 expect(bestItemSpell([NATURE, NOTES], 55)?.hold).toBe(5);
 expect(bestItemSpell([NATURE, NOTES], 55, 3)?.hold).toBe(3);
 expect(bestItemSpell([NATURE, NOTES, DIAMOND], 70, 2)).toBeUndefined();
});

test('only a fight with too little XP for Charge at its end pays for high alchemy', () => {
 expect(shortOfCharge(66_193, 0)).toBe(false);
 expect(shortOfCharge(120_000, 3)).toBe(true);
 expect(shortOfCharge(165_000, 4)).toBe(false);
});

test('a drink goes down only when it lifts the level over the one that is needed', () => {
 expect(doseOpens(7, 6, 2, 7)).toBe(true);
 expect(doseOpens(7, 7, 2, 7)).toBe(false);
 // stat_boost never goes past the base level plus the boost.
 expect(doseOpens(20, 22, 2, 23)).toBe(false);
 expect(doseOpens(62, 63, 3, 65)).toBe(true);
 expect(doseOpens(61, 63, 3, 65)).toBe(false);
});

test('a mind bomb lifts the base level of the last step to the 80 of Charge, and one level less does not', () => {
 const bomb = [{ id: ITEM_IDS.wizards_mind_bomb }];
 expect(CHARGE_BASE + magicDrink(bomb, CHARGE_BASE)!.adds).toBe(80);
 expect(CHARGE_BASE - 1 + magicDrink(bomb, CHARGE_BASE - 1)!.adds).toBeLessThan(80);
});

test('the supplier hands the whole kit over in one trade of 28 slots', () => {
 const plan = resolveSupplierKitPlan('magic-arena');
 expect(plan.legs).toHaveLength(1);
 const stackable = new Set(MAGIC_ARENA_NOTED.map(n => n.certId));
 const slots = plan.legs[0]!.kit.reduce((n, k) => n + (k.stackable || stackable.has(k.id) ? 1 : k.count), 0);
 expect(slots).toBeLessThanOrEqual(28);
 // The mind bomb stands in both lists, and the bill counts it once.
 expect(MAGIC_ARENA_SPECIALIST_KIT).toHaveLength(MAGIC_ARENA_GIVE.length + MAGIC_ARENA_NOTED.length - 1);
 expect(MAGIC_ARENA_SPECIALIST_KIT.find(k => k.id === ITEM_IDS.wizards_mind_bomb)?.count).toBe(11);
});
