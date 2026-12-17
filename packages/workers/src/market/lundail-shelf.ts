import { xpForLevel } from '../../../core/src/xp-curve';
import { shopUnitPrice } from './shop-price';

/** Lundail's shelf (mage_arena.inv magearena_runeshop; lundail npc shop_sell_multiplier 1000, shop_delta 30): the default
 *  count and the item cost of each rune. lundail-laws.test.ts holds it equal to the content. */
export const LUNDAIL_SHELF: Readonly<Record<number, { base: number; cost: number }>> = {
    554: { base: 200, cost: 4 }, 555: { base: 200, cost: 4 }, 556: { base: 200, cost: 4 }, 557: { base: 200, cost: 4 },
    558: { base: 140, cost: 3 }, 559: { base: 140, cost: 3 }, 561: { base: 250, cost: 20 }, 562: { base: 250, cost: 15 },
    563: { base: 250, cost: 40 }, 564: { base: 20, cost: 15 }, 560: { base: 250, cost: 30 },
};
export const LUNDAIL_SELL = 1000, LUNDAIL_DELTA = 30;

/** The coins `units` runes cost from a full Lundail shelf, bought one at a time. Lundail sells no units past the shelf count. */
export function lundailShelfCost(id: number, units: number): number {
    const line = LUNDAIL_SHELF[id];
    if (!line) return 0;
    let coins = 0;
    for (let k = 0; k < Math.min(units, line.base); k++) coins += shopUnitPrice(line.cost, LUNDAIL_SELL, LUNDAIL_DELTA, line.base - k, line.base);
    return coins;
}

export const NATURE_RUNE = 561;
// High Alchemy XP a cast (magic_spells.dbrow magic_spell_high_alch experience 650 x 25).
export const HIGH_ALCH_XP = 1625;

/** The High Alchemy casts from `magicXp` to `toLevel`, at most the natures one Lundail shelf holds. */
export function lundailAlchCasts(magicXp: number, toLevel: number): number {
    return Math.min(LUNDAIL_SHELF[NATURE_RUNE]!.base, Math.max(0, Math.ceil((xpForLevel(toLevel) - magicXp) / HIGH_ALCH_XP)));
}
