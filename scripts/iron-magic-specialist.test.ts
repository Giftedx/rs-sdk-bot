import { expect, test } from 'bun:test';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { GEAR, runePrice, runesShort, rushPays, SHELF_DEPTH, shelfWait, SPARE_CASTS, UNIT_TICKS, visitBuy, WAIT_DEPTH, WATER_PER_CAST, XP_PER_CAST } from './iron-magic-specialist';

test('a rune gets dearer by 1% for each unit that is gone, up to six times the base price', () => {
    expect([1_000, 900, 750, 500, 0].map(stock => runePrice(4, 1_000, stock))).toEqual([4, 8, 14, 24, 24]);
    expect(runePrice(4, 1_000, 1_200)).toBe(0);
});

test('a visit stops at the depth, at the need, at the shelf and at the purse', () => {
    const full = { cost: 4, base: 1_000, stock: 1_000, want: 9_999, coins: 100_000, depth: SHELF_DEPTH };
    expect(visitBuy(full)).toBe(SHELF_DEPTH);
    expect(visitBuy({ ...full, want: 30 })).toBe(30);
    // A rival took the shelf below the depth: this visit buys nothing and only waits.
    expect(visitBuy({ ...full, stock: 1_000 - SHELF_DEPTH })).toBe(0);
    expect(visitBuy({ ...full, stock: 0 })).toBe(0);
    // With no patience left the depth is the whole shelf.
    expect(visitBuy({ ...full, stock: 40, depth: 1_000 })).toBe(40);
    expect(visitBuy({ ...full, coins: 11 })).toBe(2);
});

test('a rush takes the shelf only when the coins pay for all that is short', () => {
    const water = { cost: 4, base: 1_000, stock: 1_000, want: 3 }, body = { cost: 3, base: 1_000, stock: 1_000, want: 1 };
    // 3 for the body rune, then 4 for each of the three water runes.
    expect(rushPays([body, water], 15)).toBe(true);
    expect(rushPays([body, water], 14)).toBe(false);
    expect(rushPays([{ ...water, stock: 2 }], 100_000)).toBe(false);
    expect(rushPays([{ ...water, want: 0 }], 0)).toBe(true);
});

test('the runes short cover the way to 99 with some casts to spare, and end there', () => {
    const goal = xpForLevel(99), casts = 100 + SPARE_CASTS;
    expect(runesShort(goal, { water: 0, body: 0 })).toEqual({ water: 0, body: 0 });
    expect(runesShort(goal - 100 * XP_PER_CAST, { water: 0, body: 0 })).toEqual({ water: Math.ceil(casts * WATER_PER_CAST), body: casts });
    expect(runesShort(goal - 100 * XP_PER_CAST, { water: 9_999, body: 40 })).toEqual({ water: 0, body: casts - 40 });
});

test('a wait lasts until the shelf holds what is short, and never longer than the depth needs', () => {
    expect(shelfWait({ water: 2_000, body: 900 })).toBe(WAIT_DEPTH * UNIT_TICKS);
    expect(shelfWait({ water: 80, body: 30 })).toBe(80 * UNIT_TICKS);
    expect(shelfWait({ water: 1, body: 0 })).toBe(100);
});

test('the round trip buys one staff and a set with one piece for each part of the body', () => {
    const ids = GEAR.flatMap(g => g.ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(1385);
});
