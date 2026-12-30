import { XP_RATE } from '../../../core/src/content-facts';
import { xpForLevel } from '../../../core/src/xp-curve';
import { OFFLINE_WAIT_MAX_TICKS } from '../../../core/src/wait-offline';
import { shopUnitPrice } from './shop-price';

/**
 * Lowe's iron arrows in Varrock (varrock.inv archeryshop stock2=iron_arrow,1500,15; lowe shop_sell_multiplier 1000,
 * shop_delta 10; iron_arrow cost 3). The first unit costs 3 coins, the 500th and later 18. The shelf gets one arrow back
 * each 15 ticks. iron-arrow-supply.test.ts holds these values equal to the content.
 */
export const LOWE_IRON_ARROWS = { base: 1500, cost: 3, sell: 1000, delta: 10, restockTicks: 15 } as const;
export const LOWE_SPOT = { x: 3232, z: 3423, level: 0 } as const;
/** The price of an iron arrow from Lowe when his shelf is 500 or more arrows short: the most one arrow costs. */
export const IRON_ARROW_TOP_PRICE = shopUnitPrice(LOWE_IRON_ARROWS.cost, LOWE_IRON_ARROWS.sell, LOWE_IRON_ARROWS.delta, 1, LOWE_IRON_ARROWS.base);
/** The most a feather costs at Gerrant (port_sarim.inv fishingshop feather 1000, cost 2, delta 10): the fallback's feathers. */
export const FEATHER_TOP_PRICE = 12;
/** Arrows are made in batches of 15 (arrows.rs2): one batch of chicken feathers is the smallest fallback. */
export const ARROW_BATCH = 15;

/** The Ranged XP of a blue dragon: 105 hitpoints. */
export const BLUE_DRAGON_RANGED_XP = 105 * 4 * XP_RATE;
/** Iron arrows a blue dragon takes at the live camp, where few land in reach (HaggisAgain: 809 for 35, FastHaggis 516 for 38). */
export const CAMP_ARROWS_PER_KILL = 24;
/** The arrows a camp trip starts with (ranged-dragons.ts MIN_ARROWS). */
export const CAMP_START_ARROWS = 100;
/** The arrows of the blue dragon camp: enough kills for Ranged 99 and for the dragon bones still short. */
export function campArrowGoal(rangedXp: number, bonesShort: number): number {
    const kills = Math.max(Math.ceil(Math.max(0, xpForLevel(99) - rangedXp) / BLUE_DRAGON_RANGED_XP), bonesShort);
    return kills > 0 ? kills * CAMP_ARROWS_PER_KILL + CAMP_START_ARROWS : 0;
}
/**
 * Whether the camp first buys at Lowe: at least two starts of arrows are short and the coins buy one. Each refill from the
 * camp costs 106 to 547 ticks (live RANGED_DRAGONS_EMERGENCY_RESTOCK), and Dargaud's shelf of 500 empties. `coins` counts
 * the owned willow longbows at the store's floor (stock-staff.ts bowsForCoins).
 */
export const campArrowsPay = (goal: number, owned: number, coins: number): boolean =>
    goal - owned >= 2 * CAMP_START_ARROWS && loweArrowsFor(coins, LOWE_IRON_ARROWS.base / 2) >= CAMP_START_ARROWS;

/** The coins `units` iron arrows cost from Lowe's shelf of `shelf` arrows, bought one at a time. He sells no more than the shelf. */
export function loweArrowCost(units: number, shelf: number = LOWE_IRON_ARROWS.base): number {
    const { base, cost, sell, delta } = LOWE_IRON_ARROWS;
    let coins = 0;
    for (let k = 0; k < Math.min(units, shelf); k++) coins += shopUnitPrice(cost, sell, delta, shelf - k, base);
    return coins;
}

/** The most iron arrows `coins` buy from Lowe's shelf of `shelf` arrows. */
export function loweArrowsFor(coins: number, shelf: number = LOWE_IRON_ARROWS.base): number {
    const { base, cost, sell, delta } = LOWE_IRON_ARROWS;
    let left = coins;
    let k = 0;
    for (; k < shelf; k++) {
        const unit = shopUnitPrice(cost, sell, delta, shelf - k, base);
        if (unit > left) break;
        left -= unit;
    }
    return k;
}

/** The coins that Lowe does not get: Plague City after the dragons costs 374, and live runs stole 218 to 365 coins for it. */
export const COINS_AFTER_ARROWS = 400;
/** The dearest candle of the Candle Shop: the next row buys one for the Temple of Ikov before it earns a coin. */
export const CANDLE_COINS = 4;
/** The coins to keep from an arrow buy, once the coins also pay for the `need` arrows from a full shelf: a candle at the least. */
export function coinsKeptFromLowe(coins: number, need: number): number {
    const spare = coins - loweArrowCost(need);
    return spare > COINS_AFTER_ARROWS ? COINS_AFTER_ARROWS : Math.max(0, Math.min(spare, CANDLE_COINS));
}

/** Logged-out waits for Lowe's shelf before the row makes the arrows still short. One wait gives up to 200 arrows. */
export const LOWE_WAITS = 5;
/**
 * The logged-out ticks to wait at Lowe's empty shelf, or 0. A wait is for the arrows short of the need: a made arrow costs
 * about 2 logged-in ticks and a feather, and live WeeHaggis had 4 iron bars for the 9 it needed. The wait then runs for the
 * goal, as far as the coins buy: a wait costs a relog and the way from the bank, whatever its length.
 */
export function loweWaitTicks(o: { needShort: number; goalShort: number; coins: number }): number {
    const arrows = Math.min(Math.max(o.needShort, o.goalShort), Math.floor(o.coins / IRON_ARROW_TOP_PRICE));
    if (o.needShort <= 0 || arrows < Math.min(o.needShort, ARROW_BATCH)) return 0;
    return Math.min(OFFLINE_WAIT_MAX_TICKS, arrows * LOWE_IRON_ARROWS.restockTicks);
}

export interface IronArrowStock {
    readonly arrows: number;
    readonly tips: number;
    readonly headless: number;
    readonly feathers: number;
    readonly shafts: number;
}

/** The iron arrows the account owns, and those that its owned tips, headless arrows, feathers and shafts make. */
export function ownedArrowYield(s: IronArrowStock): number {
    return s.arrows + Math.min(s.tips, s.headless + Math.min(s.feathers, s.shafts));
}

/** The iron arrows to buy for `target`: the target less the owned arrows and those the owned parts make. */
export function arrowsToBuy(target: number, s: IronArrowStock): number {
    return Math.max(0, target - ownedArrowYield(s));
}

/** The coins the arrows short of `target` cost: Lowe's shelf first, then Gerrant feathers for the arrows past his shelf. */
export function ironArrowCoins(target: number, s: IronArrowStock): number {
    const buy = arrowsToBuy(target, s);
    const shop = Math.min(buy, LOWE_IRON_ARROWS.base);
    const rest = buy - shop;
    return loweArrowCost(shop) + FEATHER_TOP_PRICE * Math.ceil(rest / ARROW_BATCH) * ARROW_BATCH;
}

/**
 * The coins to hold for arrows-own: the price of `goal` arrows, or the coins held when they already pay for `need`.
 * The arrows past the need are a margin that the held coins buy at Lowe; a knight farm for them walks to Ardougne and
 * back (live HaggisIron plan-46: 36 coins short of 1,218 arrows, at Lumbridge). Once a farm runs, it pays for the goal.
 * `stockCoins` is what the spare longbows bring at the Varrock store beside Lowe: 191 coins a tick, against 18 from knights.
 */
export function ironArrowSupplyCoins(goal: number, need: number, s: IronArrowStock, coins: number, stockCoins = 0): number {
    const full = ironArrowCoins(goal, s), funds = coins + stockCoins;
    return Math.max(0, (funds >= ironArrowCoins(need, s) ? Math.min(full, funds) : full) - stockCoins);
}
