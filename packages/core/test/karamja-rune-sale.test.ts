import { expect, test } from 'bun:test';
import { KARAMJA_FARE_WALK_TICKS, runesToSell } from '../src/walk';

test('the Karamja fare walk budget matches ground walk limits', () => {
    expect(KARAMJA_FARE_WALK_TICKS).toBe(600);
});

test('the Karamja fare sells the most valuable rune stack first, and nothing when the pack has no rune', () => {
    // TheFullMonty's pack: 80 chaos runes, 91 air runes, 1 fire rune, food and quest items.
    const pack = [
        { id: 373, name: 'Swordfish', count: 1, slot: 0 },
        { id: 562, name: 'Chaos rune', count: 80, slot: 1 },
        { id: 556, name: 'Air rune', count: 91, slot: 2 },
        { id: 554, name: 'Fire rune', count: 1, slot: 3 },
    ];
    expect(runesToSell(pack)).toEqual({ id: 562, name: 'Chaos rune' });
    expect(runesToSell([{ id: 373, name: 'Swordfish', count: 1, slot: 0 }])).toBeNull();
    expect(runesToSell([{ id: 995, name: 'Coins', count: 5, slot: 0 }])).toBeNull();
});
