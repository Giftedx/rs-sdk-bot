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

export const NATURE_RUNE = 561, LAW_RUNE = 563;

// The sweeps that take these laws from the bank (plan-stages.ts CREST_BIOHAZARD_LAWS). Their other Lundail runes come on
// the same visit: live IronKilt bought 10 laws beside 250 death runes, then waited offline at Aubury, Betty and the Magic
// Guild (each 0 death runes) for the 24 of Family Crest.
export const LUNDAIL_FOR_PRESETS = ['quest_crest', 'quest_biohazard'] as const;

/** The Lundail runes other than laws in the presets' inventories, summed by id. lundail-laws.ts buys laws by count. */
export function lundailPresetRunes(
    presets: Readonly<Record<string, { inventory: readonly { id: number; count: number }[] }>>,
    keys: readonly string[] = LUNDAIL_FOR_PRESETS,
): Map<number, number> {
    const need = new Map<number, number>();
    for (const k of keys) {
        for (const i of presets[k]?.inventory ?? []) if (i.id !== LAW_RUNE && LUNDAIL_SHELF[i.id]) need.set(i.id, (need.get(i.id) ?? 0) + i.count);
    }
    return need;
}
// High Alchemy XP a cast (magic_spells.dbrow magic_spell_high_alch experience 650 x 25).
export const HIGH_ALCH_XP = 1625;

/**
 * The least Superheat top-up that pays for its Lundail trip. A bar Superheated in place of a furnace smelt saves about
 * 17.3 ticks (795 XP a bar: 26.9 ticks at the furnace's 29.5 XP a tick, 9.6 at Superheat's 82.4, stage audit run
 * 50026817027). The trip takes 196 to 241 ticks (#2521), and the coins about 5 farm ticks a rune.
 */
export const LUNDAIL_TOPUP_MIN = 20;

/** The High Alchemy casts from `magicXp` to `toLevel`, at most the natures one Lundail shelf holds. */
export function lundailAlchCasts(magicXp: number, toLevel: number): number {
    return Math.min(LUNDAIL_SHELF[NATURE_RUNE]!.base, Math.max(0, Math.ceil((xpForLevel(toLevel) - magicXp) / HIGH_ALCH_XP)));
}
