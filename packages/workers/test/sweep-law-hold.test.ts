import { expect, test } from 'bun:test';
import { reservedUpcomingExitLaws, sweepReserveLaws } from '../src/quest/sweep';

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
