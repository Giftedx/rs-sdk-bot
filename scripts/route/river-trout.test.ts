import { expect, test } from 'bun:test';
import { fishShort, riverKit, salmonDrops, TROUT_FEATHERS } from './river-trout';

const own = (o: Record<number, number>) => (id: number) => o[id] ?? 0;

test('the river trip takes the rod, two logs, a tinderbox, a knife and coins, and only what the bank holds', () => {
    // The bank of live WeeHaggis at the end of Regicide, with the tinderbox of the quest in the pack.
    expect(riverKit(own({ 590: 1 }), own({ 995: 13_735, 309: 1, 946: 2, 1511: 4 }))).toEqual([
        { id: 309, amount: 1 }, { id: 946, amount: 1 }, { id: 1511, amount: 2 }, { id: 995, amount: 600 },
    ]);
    expect(riverKit(own({ 309: 1, 995: 600 }), own({ 314: 500 }))).toEqual([{ id: 314, amount: TROUT_FEATHERS }]);
});

test('the catch ends at the trout, and with meals asked at the trout and the meals together', () => {
    expect(fishShort(own({ 333: 7, 335: 1 }), 10, 0)).toBe(2);
    expect(fishShort(own({ 333: 7, 335: 3, 331: 1 }), 10, 0)).toBe(0);
    // Hosted run 52664401271, seed 8: 7 trout, then 3 more with 1 salmon.
    expect(fishShort(own({ 333: 7, 335: 3, 331: 1 }), 10, 10)).toBe(9);
    // Fish and cakes of the account count, and spare trout are meals too.
    expect(fishShort(own({ 333: 10, 329: 4, 1891: 6 }), 10, 10)).toBe(0);
    expect(fishShort(own({ 333: 288 }), 10, 10)).toBe(0);
    // The trout come first: other food does not replace them.
    expect(fishShort(own({ 333: 4, 329: 30 }), 10, 10)).toBe(6);
});

test('salmon make room only for the trout that are still short', () => {
    const pack = Array.from({ length: 27 }, (_, slot) => ({ id: slot < 8 ? 335 : 331, slot }));
    expect(salmonDrops(pack, 2)).toEqual([8]);
    expect(salmonDrops(pack, 1)).toEqual([]);
    expect(salmonDrops(pack.slice(0, 12), 10)).toEqual([]);
});
