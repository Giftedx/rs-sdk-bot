import { describe, expect, test } from 'bun:test';
import { nextPickMatcher, touristTrapPicks } from '../src/quest/tourist-trap-picks';

describe('Tourist Trap picks', () => {
    test('Agility twice when unset; the Ironman row picks Agility then Smithing', () => {
        expect(touristTrapPicks({})).toEqual(['agility', 'agility']);
        expect(touristTrapPicks({ TOURIST_TRAP_PICKS: 'agility,smithing' })).toEqual(['agility', 'smithing']);
        expect(() => touristTrapPicks({ TOURIST_TRAP_PICKS: 'agility' })).toThrow();
        expect(() => touristTrapPicks({ TOURIST_TRAP_PICKS: 'agility,magic' })).toThrow();
    });
    test('the matcher takes the first pick, then the second after one confirmed pick', () => {
        let made = 0;
        const m = nextPickMatcher(['agility', 'smithing'], () => made);
        expect(m.test('Agility.')).toBe(true);
        expect(m.test('Smithing.')).toBe(false);
        made = 1;
        expect(m.test('Agility.')).toBe(false);
        expect(m.test('Smithing.')).toBe(true);
    });
});
