import { expect, test } from 'bun:test';
import { exitsToArdougne } from '../../packages/workers/src/quest/troll-rocks';
import { eadgarPrepBuys, PINEAPPLE, TRIP_COINS, VODKA } from './eadgar-prep';

const own = (o: Record<number, number>) => (id: number) => o[id] ?? 0;

test('the trip buys the Grand Tree items of both quests and the bread that Death Plateau is short of', () => {
    expect(eadgarPrepBuys(own({ 995: 15_060, 2309: 6 }), 'not started')).toEqual([
        { id: 2309, count: 4 }, { id: VODKA, count: 1 }, { id: PINEAPPLE, count: 1 }, { id: 2028, count: 1 },
    ]);
    expect(eadgarPrepBuys(own({ 995: 15_060, 2309: 10, 2028: 1, [VODKA]: 1 }), 'not started')).toEqual([{ id: PINEAPPLE, count: 1 }]);
});

test('no trip with the kit owned, with too few coins, or after Death Plateau started', () => {
    expect(eadgarPrepBuys(own({ 995: 15_060, [VODKA]: 1, [PINEAPPLE]: 1 }), 'not started')).toEqual([]);
    expect(eadgarPrepBuys(own({ 995: TRIP_COINS - 1 }), 'not started')).toEqual([]);
    for (const death of ['started', 'complete', 'unknown', undefined]) expect(eadgarPrepBuys(own({ 995: 15_060 }), death)).toEqual([]);
});

test('Troll Stronghold ends in Ardougne only with both items banked and Eadgar\'s Ruse next', () => {
    expect(exitsToArdougne('eadgar', own({ [VODKA]: 1, [PINEAPPLE]: 1 }))).toBe(true);
    expect(exitsToArdougne('eadgar', own({ [VODKA]: 1 }))).toBe(false);
    expect(exitsToArdougne('eadgar', null)).toBe(false);
    expect(exitsToArdougne('trolllove', own({ [VODKA]: 1, [PINEAPPLE]: 1 }))).toBe(false);
});
