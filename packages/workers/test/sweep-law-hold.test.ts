import { expect, test } from 'bun:test';
import { princeLawNeeds, reservedUpcomingExitLaws, startLawsShort, sweepReserveLaws } from '../src/quest/sweep';

test("a sweep before Clock Tower keeps the two laws of its Ardougne Teleport", () => {
    expect(sweepReserveLaws(['cog'], 51, {})).toBe(2);
    expect(sweepReserveLaws(['cog'], 50, {})).toBe(0);
    // Prince Ali Rescue with 9 laws banked and one held for the Haunted Mine: 6 to spend, 3 left.
    expect(9 - sweepReserveLaws(['cog'], 99, { WALK_RESERVE_COUNTS: 'lawrune:1' })).toBe(6);
});

test('a pack that has the kit and the food of Clock Tower but one law still asks for the bank', () => {
    const pack = (laws: number) => [{ id: 329, count: 4 }, { id: 563, count: laws }];
    expect(startLawsShort('cog', 99, pack(1))).toBe(true);
    expect(startLawsShort('cog', 99, pack(2))).toBe(false);
    expect(startLawsShort('cog', 50, pack(1))).toBe(false);
    expect(startLawsShort('prince', 99, pack(0))).toBe(false);
    // The Grand Tree leaves the three teleports of Monkey Madness, the next quest of its chain.
    expect(reservedUpcomingExitLaws(['mm'], 45)).toBe(3);
    expect(reservedUpcomingExitLaws(['mm'], 24)).toBe(0);
});

test('a sweep keeps the laws a later row holds out of its teleports', () => {
    const chain = ['tbwt', 'zanaris', 'crest'];
    // No hold: only the chain's own exit laws.
    expect(sweepReserveLaws(chain, 31, {})).toBe(reservedUpcomingExitLaws(chain, 31));
    // plan-row-live.ts sets WALK_RESERVE_COUNTS from plan-stages.ts RUNE_HOLDS: the Telekinetic Grab laws of craft-flax.
    const env = { WALK_RESERVE_COUNTS: 'lawrune:102,airrune:102' };
    expect(sweepReserveLaws(chain, 31, env)).toBe(reservedUpcomingExitLaws(chain, 31) + 102);
    expect(sweepReserveLaws([], 1, env)).toBe(102);
    // With 126 laws banked the sweep may stage only the 24 float (sweep.ts spendableLaws).
    expect(Math.max(0, 126 - sweepReserveLaws([], 1, env))).toBe(24);
    expect(Math.max(0, 100 - sweepReserveLaws([], 1, env))).toBe(0);
});

test('Prince Ali Rescue leaves the laws of Clock Tower and one for its own way', async () => {
    const { needs } = await import('../src/quest/sweep-needs');
    const { presetFor } = await import('../src/quest/sweep-plan');
    // The laws of the quest's preset are optional goods, not needs.
    const optional = needs(presetFor('prince'), true, 'prince');
    expect(needs(presetFor('prince'), false, 'prince').has(563)).toBe(false);
    expect(optional.get(563)).toBe(4);
    const left = (owned: number) => {
        const food = new Map(optional);
        princeLawNeeds(food, Math.max(0, owned - sweepReserveLaws(['cog'], 80, { WALK_RESERVE_COUNTS: 'lawrune:1' })));
        return food.get(563);
    };
    expect([left(2), left(4), left(7), left(54)]).toEqual([undefined, undefined, 3, 4]);
});
