import { describe, expect, test } from 'bun:test';
import { captainFightActive, captainStyle, nextPickMatcher, safeLockPick, touristTrapPicks, trapCoinTake, TRAP_GOODS_COINS } from '../src/quest/tourist-trap-picks';
import { shopUnitPrice } from '../../knowledge/src/catalog-shops';

describe('Tourist Trap picks', () => {
    test('a stop at Shantay takes the coins that the pack lacks, and never more than the bank holds', () => {
        expect(trapCoinTake(0, 9955, 1500)).toBe(1500);
        expect(trapCoinTake(1023, 9955, 1500)).toBe(477);
        expect(trapCoinTake(0, 40, 100)).toBe(40);
        expect(trapCoinTake(1698, 9955, 1500)).toBe(0);
        expect(trapCoinTake(0, 0, 100)).toBe(0);
    });
    test('the purse of a refill pays the pass and 110 feathers from a shelf that they empty', () => {
        // shantaypass.npc: a multiplier of 1000 and a delta of 10; a feather costs 2 and the full shelf holds 500.
        const price = Array.from({ length: 110 }, (_, i) => shopUnitPrice(2, 1000, 10, 110 - i, 500)).reduce((a, b) => a + b, 0);
        expect(price + 5).toBeLessThanOrEqual(TRAP_GOODS_COINS);
        expect(price + 5).toBeGreaterThan(TRAP_GOODS_COINS - 10);
    });
    test('the third lock attempt and a resumed lock wait for nearby mercenaries to leave', () => {
        expect(safeLockPick(1, false, true)).toBe(true);
        expect(safeLockPick(2, false, true)).toBe(false);
        expect(safeLockPick(0, true, true)).toBe(false);
        expect(safeLockPick(4, true, false)).toBe(true);
    });
    test('skill dialogs do not exhaust a progressing duel and missing damage stops it', () => {
        expect(captainFightActive(210, 10)).toBe(true);
        expect(captainFightActive(100, 100)).toBe(false);
        expect(captainFightActive(480, 1)).toBe(false);
    });
    test('only the Strength route changes the captain fight and never selects shared XP', () => {
        const tab = { known: true, currentStyle: 0, styles: [
            { index: 0, trainsSkills: ['Attack'] },
            { index: 1, trainsSkills: ['Attack', 'Strength', 'Defence'] },
            { index: 2, trainsSkills: ['Strength'] },
        ] };
        expect(captainStyle(tab, false)).toBeUndefined();
        expect(captainStyle(tab, true)).toBe(2);
        expect(captainStyle({ ...tab, currentStyle: 2 }, true)).toBeUndefined();
        expect(captainStyle({ ...tab, styles: tab.styles.slice(0, 2) }, true)).toBeUndefined();
    });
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
