import { expect, test } from 'bun:test';
import { planNeeds, sweepKey } from './plan-needs';

test("the Doric's Quest row names its iron ore, copper ore and clay", () => {
    // doric.rs2 asks for 6 clay, 4 copper ore and 2 iron ore; the sweep banks or gathers them.
    const n = planNeeds(['dorics-quest'], () => 99);
    for (const id of [434, 436, 440]) expect(n.ids.has(id)).toBe(true);
    expect(planNeeds([], () => 99).ids.size).toBe(0);
});

test('a row names its item fields', () => {
    const n = planNeeds(['knight-coins'], () => 99);
    expect(n.names.has('red bead')).toBe(true);
});

test('the sweep key of a step', () => {
    expect(sweepKey('scripts/aio-quester.ts sweep doric QUEST_SWEEP_NO_TOLL_BANK=1')).toBe('doric');
    expect(sweepKey('scripts/aio-skiller.ts mining')).toBeUndefined();
});
