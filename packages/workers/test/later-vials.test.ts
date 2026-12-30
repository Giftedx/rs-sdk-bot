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

test('no stop at a Karamja shop, another quest or a sweep without the flag buys nothing', () => {
    expect(at({ buys: [{ ...jiminua, npcId: 587, npc: 'Jatix' }] }).buys).toEqual([]);
    expect(at({ quest: 'scorpion' }).buys).toEqual([]);
    expect(at({ wanted: false }).buys).toEqual([]);
});

test('the stop at Jiminua buys one antipoison for Scorpion Catcher when the account owns no dose and has the coins', () => {
    const dose = (o: Parameters<typeof at>[0]) => at(o).buys.filter((b) => b.id === 175).map((b) => [b.count, b.npc, b.atLeast]);
    expect(dose({ coins: 1155 })).toEqual([[1, 'Jiminua', 0]]);
    expect(at({ coins: 1155 }).extraCoins).toBeGreaterThanOrEqual(432);
    expect(dose({ coins: 400 })).toEqual([]);
    expect(dose({ coins: 1155, bank: [{ id: 179, count: 1 }] })).toEqual([]);
    // Obli sells none.
    expect(dose({ coins: 1155, buys: [{ ...jiminua, npcId: 516, npc: 'Obli' }] })).toEqual([]);
});

test('the stop buys the loaf of Merlin\'s Crystal while that quest waits and the account owns no bread', () => {
    const loaf = (o: Parameters<typeof at>[0]) => at(o).buys.filter((b) => b.id === 2309).map((b) => [b.count, b.npc, b.atLeast]);
    expect(loaf({ merlinWaits: true })).toEqual([[1, 'Jiminua', 0]]);
    expect(loaf({ merlinWaits: true, buys: [{ ...jiminua, npcId: 516, npc: 'Obli' }] })).toEqual([[1, 'Obli', 0]]);
    expect(loaf({ merlinWaits: false })).toEqual([]);
    expect(loaf({ merlinWaits: true, bank: [{ id: 2309, count: 1 }] })).toEqual([]);
    // The vials come first: both slots hold vials of water.
    expect(loaf({ merlinWaits: true, freeSlots: 2 })).toEqual([]);
});
