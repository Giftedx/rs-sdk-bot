import { describe, expect, test } from 'bun:test';
import { REFUSED_REST, refusedPiles } from './herb-board';

describe('herb-board hunt', () => {
    test('a pile that the loot guard refused is left alone for a time, and other piles stay open', () => {
        const piles = refusedPiles(), foreign = { id: 2136, x: 2965, z: 3465 }, own = { id: 2136, x: 2964, z: 3476 };
        expect(piles.free(foreign, 10)).toBe(true);
        piles.note(foreign, 10);
        expect(piles.free(foreign, 11)).toBe(false);
        expect(piles.free(own, 11)).toBe(true);
        expect(piles.free(foreign, 10 + REFUSED_REST)).toBe(true);
    });
});
