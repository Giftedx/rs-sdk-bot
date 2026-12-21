import { expect, test } from 'bun:test';
import { PRIEST_ESSENCE, essenceTrip, freshDialogTexts, parseDrezelNeed, pickGoldKeyDropSlot } from './quest-priestperil';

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

test('pickGoldKeyDropSlot drops uneaten food before essence at HP >= 40 and preserves food below 40', () => {
    const pack = [
        { id: 1436, name: 'Rune essence', slot: 0 },
        { id: 385, name: 'Shark', slot: 5 },
    ];
    expect(pickGoldKeyDropSlot(pack, 99)).toBe(5);
    expect(pickGoldKeyDropSlot(pack, 40)).toBe(5);
    expect(pickGoldKeyDropSlot(pack, 39)).toBe(0);
    expect(pickGoldKeyDropSlot([{ id: 1436, name: 'Rune essence', slot: 2 }], 99)).toBe(2);
    expect(pickGoldKeyDropSlot([{ id: 329, name: 'Salmon', slot: 7 }], 25)).toBe(7);
});

test('freshDialogTexts ignores stale Drezel essence counts from earlier trips', () => {
    const recent = [
        { observationId: 100, text: ['I need 28 more'] },
        { observationId: 205, text: ['I need 1 more'] },
    ];
    expect(parseDrezelNeed(freshDialogTexts(null, recent, 100))).toBe(1);
    expect(parseDrezelNeed(freshDialogTexts(null, [{ observationId: 100, text: ['I need 28 more'] }], 100))).toBeUndefined();
    expect(parseDrezelNeed(freshDialogTexts({ isOpen: true, text: 'I need 3 more' }, recent, 205))).toBe(3);
});
