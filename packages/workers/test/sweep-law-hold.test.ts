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

test('Prince Ali Rescue leaves the two laws of Clock Tower', () => {
    const left = (owned: number, next = ['cog'], magic = 80) => {
        const base = new Map([[563, 4], [556, 12]]);
        princeLawNeeds(base, owned, next, magic);
        return base.get(563);
    };
    expect(left(2)).toBeUndefined();
    expect(left(5)).toBe(3);
    expect(left(54)).toBe(4);
    expect(left(4, [])).toBe(4);
    expect(left(4, ['cog'], 50)).toBe(4);
});
