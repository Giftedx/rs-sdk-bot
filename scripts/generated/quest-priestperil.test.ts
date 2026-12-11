import { expect, test } from 'bun:test';
import { PRIEST_ESSENCE, essenceTrip, parseDrezelNeed } from './quest-priestperil';

test("Drezel's count line gives the essence still owed; the lowest count seen is the newest", () => {
    expect(parseDrezelNeed(['How many more essences do I need to bring you?', 'I need 1 more'])).toBe(1);
    expect(parseDrezelNeed(['I need 27 more', 'I need 4 more'])).toBe(4);
    expect(parseDrezelNeed(['Bring me fifty Rune Essence so that I can undo the damage done by those Zamorakians.'])).toBe(50);
    expect(parseDrezelNeed(['', 'Quickly, give them to me!'])).toBeUndefined();
});

test('the essence trip mines only the bank shortfall of the count and carries at most a pack, 50 when unheard', () => {
    // IronHaggis plan-32: 49 delivered, 0 banked, Drezel needs 1 -> mine 1, carry 1 (not 50 mined and 22 carried).
    expect(essenceTrip(1, 0)).toEqual({ mine: 1, take: 1 });
    expect(essenceTrip(27, 27)).toEqual({ mine: 0, take: 27 });
    expect(essenceTrip(40, 10)).toEqual({ mine: 30, take: 28 });
    expect(essenceTrip(undefined, 0)).toEqual({ mine: PRIEST_ESSENCE, take: 28 });
    expect(essenceTrip(undefined, 60)).toEqual({ mine: 0, take: 28 });
});
