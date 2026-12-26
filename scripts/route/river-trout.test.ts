import { expect, test } from 'bun:test';
import { riverKit, TROUT_FEATHERS } from './river-trout';

const own = (o: Record<number, number>) => (id: number) => o[id] ?? 0;

test('the river trip takes the rod, two logs, a tinderbox, a knife and coins, and only what the bank holds', () => {
    // The bank of live WeeHaggis at the end of Regicide, with the tinderbox of the quest in the pack.
    expect(riverKit(own({ 590: 1 }), own({ 995: 13_735, 309: 1, 946: 2, 1511: 4 }))).toEqual([
        { id: 309, amount: 1 }, { id: 946, amount: 1 }, { id: 1511, amount: 2 }, { id: 995, amount: 600 },
    ]);
    expect(riverKit(own({ 309: 1, 995: 600 }), own({ 314: 500 }))).toEqual([{ id: 314, amount: TROUT_FEATHERS }]);
});
