import { expect, test } from 'bun:test';
import { loadItems } from '../../knowledge/src/runtime-catalog';
import {
    IRON_ARROW_TOP_PRICE,
    LOWE_IRON_ARROWS,
    LOWE_SPOT,
    arrowsToBuy,
    campArrowGoal,
    campArrowsPay,
    ironArrowCoins,
    CANDLE_COINS,
    COINS_AFTER_ARROWS,
    coinsKeptFromLowe,
    ironArrowSupplyCoins,
    loweArrowCost,
    loweArrowsFor,
    loweWaitTicks,
    ownedArrowYield,
} from '../src/market/iron-arrow-supply';
import { PROFILES } from '../src/market';
import { shopRules } from '../src/market/shop-price';

test('LOWE_IRON_ARROWS matches the content: varrock.inv archeryshop stock, iron_arrow cost, the npc sell and delta', () => {
    const rule = shopRules(/^lowe$/i, LOWE_SPOT).find(r => r.stock.has('iron_arrow'));
    expect(rule?.inv).toBe('archeryshop');
    expect([rule!.sell, rule!.delta, rule!.stock.get('iron_arrow')]).toEqual([LOWE_IRON_ARROWS.sell, LOWE_IRON_ARROWS.delta, LOWE_IRON_ARROWS.base]);
    expect(loadItems().find(i => i.id === 884)).toMatchObject({ debugname: 'iron_arrow', cost: LOWE_IRON_ARROWS.cost });
    // The buyer's profile is the same shopkeeper at the same place.
    expect(PROFILES.lowe!.npc.test('Lowe')).toBe(true);
    expect(PROFILES.lowe!.npcSpot).toMatchObject({ x: LOWE_SPOT.x, z: LOWE_SPOT.z });
});

test('Lowe prices each arrow by the shelf left: 3 coins at a full shelf, 18 from 500 short, none past the shelf', () => {
    expect(IRON_ARROW_TOP_PRICE).toBe(18);
    expect(loweArrowCost(1)).toBe(3);
    expect(loweArrowCost(500)).toBe(4995);
    expect(loweArrowCost(1218)).toBe(17_919);
    expect(loweArrowCost(1600)).toBe(loweArrowCost(1500));
    // A shelf that other players bought down costs more for the same arrows.
    expect(loweArrowCost(100, 1000)).toBe(1800);
    expect(loweArrowsFor(17_883)).toBe(1216);
    expect(loweArrowCost(loweArrowsFor(17_883))).toBeLessThanOrEqual(17_883);
    expect(loweArrowCost(loweArrowsFor(17_883) + 1)).toBeGreaterThan(17_883);
    expect(loweArrowsFor(10 ** 9)).toBe(1500);
});

// Live HaggisIron at the end of plan-46 (status file): 90 arrows, 1,500 tips, 495 shafts, 270 feathers, 17,883 coins.
const haggis = { arrows: 90, tips: 1500, headless: 0, feathers: 270, shafts: 495 };

test('the arrows to buy are the goal less the owned arrows and those the owned parts make', () => {
    expect(ownedArrowYield(haggis)).toBe(360);
    expect(arrowsToBuy(1578, haggis)).toBe(1218);
    // Tips limit the parts: headless arrows without tips make no arrows.
    expect(ownedArrowYield({ arrows: 0, tips: 10, headless: 100, feathers: 0, shafts: 0 })).toBe(10);
    expect(arrowsToBuy(1578, { ...haggis, arrows: 1578 })).toBe(0);
});

test('the coin price is Lowe for his shelf and Gerrant feathers past it, or the coins held once they pay for the need', () => {
    const none = { arrows: 0, tips: 0, headless: 0, feathers: 0, shafts: 0 };
    // 1,578 from nothing: Lowe's 1,500, then 78 arrows from 90 feathers at 12 coins.
    expect(ironArrowCoins(1578, none)).toBe(loweArrowCost(1500) + 12 * 90);
    expect(ironArrowSupplyCoins(1578, 1522, none, 0)).toBe(loweArrowCost(1500) + 12 * 90);
    // HaggisIron: 1,218 arrows to the goal cost 17,919, 36 coins more than it holds; the 1,162 to the need cost 16,911.
    // The coins held are the price, so no knight farm walks to Ardougne for the margin.
    expect(ironArrowCoins(1578, haggis)).toBe(17_919);
    expect(ironArrowCoins(1522, haggis)).toBe(16_911);
    expect(ironArrowSupplyCoins(1578, 1522, haggis, 17_883)).toBe(17_883);
    expect(ironArrowSupplyCoins(1578, 1522, haggis, 16_911)).toBe(16_911);
    // Coins short of the need: the farm runs, and pays for the goal.
    expect(ironArrowSupplyCoins(1578, 1522, haggis, 16_910)).toBe(17_919);
    expect(ironArrowSupplyCoins(1578, 1522, haggis, 50_000)).toBe(17_919);
    expect(ironArrowSupplyCoins(1578, 1522, { ...haggis, arrows: 1578 }, 0)).toBe(0);
});

test('an arrow buy keeps coins for the next quest only past the arrows the row needs', () => {
    expect(coinsKeptFromLowe(9_000, 616)).toBe(COINS_AFTER_ARROWS);
    expect(coinsKeptFromLowe(loweArrowCost(616) + 100, 616)).toBe(CANDLE_COINS);
    expect(coinsKeptFromLowe(loweArrowCost(616) + 2, 616)).toBe(2);
    expect(coinsKeptFromLowe(loweArrowCost(616), 616)).toBe(0);
    expect(coinsKeptFromLowe(0, 100)).toBe(0);
});

test('the coins of the spare longbows lower the price, down to no farm once they pay for the need', () => {
    // Practice HaggisNew at arrows-own: 40 arrows, 39 headless arrows with tips, 2,754 coins, 189 spare longbows at 32 coins.
    const own = { arrows: 40, tips: 671, headless: 39, feathers: 0, shafts: 0 }, bows = 189 * 32;
    expect(ironArrowSupplyCoins(1000, 695, own, 2_754)).toBeGreaterThan(12_000);
    expect(ironArrowSupplyCoins(1000, 695, own, 2_754, bows)).toBe(2_754);
    // Short of the need, the farm brings only what the longbows leave.
    expect(ironArrowSupplyCoins(1000, 695, own, 0, bows)).toBe(ironArrowCoins(1000, own) - bows);
    expect(ironArrowSupplyCoins(1000, 695, { ...own, arrows: 1000 }, 0, bows)).toBe(0);
});

test('the dragon camp buys at Lowe for its kills when at least 200 arrows are short and the coins buy 100', () => {
    // Live HaggisBTW: 814,000 Ranged XP is 18 dragons short of 99, and the bones ask for 48.
    expect(campArrowGoal(814_000, 0)).toBe(18 * 24 + 100);
    expect(campArrowGoal(814_000, 48)).toBe(48 * 24 + 100);
    expect(campArrowGoal(998_458, 0)).toBe(0);
    expect(campArrowsPay(532, 15, 3_351)).toBe(true);
    expect(campArrowsPay(532, 400, 3_351)).toBe(false);
    expect(campArrowsPay(532, 15, 900)).toBe(false);
    expect(campArrowsPay(0, 0, 3_351)).toBe(false);
});

test('an empty shelf asks for a logged-out wait while the need is open, as long as the goal and the coins ask', () => {
    // Live WeeHaggis: 455 arrows bought of 959, 41 more from its own parts, 15,500 coins less the 400 kept.
    expect(loweWaitTicks({ needShort: 199, goalShort: 504, coins: 15_100 })).toBe(3000);
    // The next run holds the need.
    expect(loweWaitTicks({ needShort: 0, goalShort: 304, coins: 11_500 })).toBe(0);
    expect(loweWaitTicks({ needShort: 40, goalShort: 60, coins: 15_100 })).toBe(60 * LOWE_IRON_ARROWS.restockTicks);
    // The coins buy 20 of the 199.
    expect(loweWaitTicks({ needShort: 199, goalShort: 504, coins: 360 })).toBe(300);
    expect(loweWaitTicks({ needShort: 199, goalShort: 504, coins: 200 })).toBe(0);
});
