import { expect, test } from 'bun:test';
import { laterVialBuys, LATER_VIALS, type Buy } from '../src/quest/sweep-plan';

const jiminua: Buy = { id: 952, count: 1, name: 'Spade', npcId: 560, npc: 'Jiminua', tile: { x: 2767, z: 3122, level: 0 } as Buy['tile'] };
const at = (over: Partial<Parameters<typeof laterVialBuys>[0]> = {}) =>
    laterVialBuys({ quest: 'junglepotion', wanted: true, buys: [jiminua], pack: [], bank: [], freeSlots: 10, coins: 300, ...over });

test('the Jungle Potion stop at Jiminua buys the vials of later quests, and an empty shelf does not fail it', () => {
    const { buys, extraCoins } = at();
    expect(buys.map((b) => [b.id, b.count, b.npc, b.atLeast])).toEqual(LATER_VIALS.map((v) => [v.id, v.count, 'Jiminua', 0]));
    expect(extraCoins).toBeGreaterThan(0);
    expect(extraCoins).toBeLessThan(50);
});

test('an owned vial counts, and slots and coins bound the buy', () => {
    expect(at({ bank: [{ id: 227, count: 2 }], pack: [{ id: 229, count: 1 }] }).buys.map((b) => [b.id, b.count])).toEqual([[227, 1]]);
    expect(at({ freeSlots: 2 }).buys.map((b) => [b.id, b.count])).toEqual([[227, 2]]);
    expect(at({ coins: 0 }).buys).toEqual([]);
});

test('an account with no vial of water stops at Jiminua for them, also with no other buy there', () => {
    // Live WeeHaggis owned the spade, passed the shop and later sailed back from Ardougne for one vial.
    for (const buys of [[], [{ ...jiminua, npcId: 587, npc: 'Jatix' }]]) {
        expect(at({ buys }).buys.map((b) => [b.id, b.count, b.npc])).toEqual(LATER_VIALS.map((v) => [v.id, v.count, 'Jiminua']));
        expect(at({ buys, bank: [{ id: 227, count: 1 }] }).buys).toEqual([]);
    }
});

test('another quest or a sweep without the flag buys nothing', () => {
    expect(at({ quest: 'scorpion' }).buys).toEqual([]);
    expect(at({ wanted: false }).buys).toEqual([]);
});
