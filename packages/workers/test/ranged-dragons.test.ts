import { describe, expect, test } from 'bun:test';
import {
    ANTIDRAGON_SHIELD_ID,
    DUSTY_KEY_ID,
    MAGIC_SHORTBOW_ID,
    SHARK_ID,
    buildBlueDragonTripKit,
    combineStock,
    computeTripArrowWithdraw,
    parseRangedDragonsOptions,
    selectBlueArrow,
} from '../src/combat/ranged-dragons';

describe('ranged-dragons helpers', () => {
    test('selectBlueArrow prefers specified arrow or highest owned tier >= minCount', () => {
        expect(selectBlueArrow({ 882: 2000, 884: 1578, 888: 500 })).toEqual({ id: 888, name: 'mithril_arrow', count: 500 });
        expect(selectBlueArrow({ 882: 2000, 884: 1578, 888: 500 }, 'iron_arrow')).toEqual({ id: 884, name: 'iron_arrow', count: 1578 });
        expect(selectBlueArrow({ 884: 99 }, 'iron_arrow', 100)).toBeUndefined();
        expect(selectBlueArrow({ 884: 100 }, 'iron_arrow', 100)).toEqual({ id: 884, name: 'iron_arrow', count: 100 });
    });

    test('computeTripArrowWithdraw caps per trip at 2000 and rejects below minArrows', () => {
        expect(computeTripArrowWithdraw(99, 100)).toBe(0);
        expect(computeTripArrowWithdraw(1578, 100)).toBe(1578);
        expect(computeTripArrowWithdraw(3500, 100)).toBe(2000);
    });

    test('buildBlueDragonTripKit equips shield in slot 5 for dungeon entry and keeps MSB in pack', () => {
        const kit = buildBlueDragonTripKit({
            arrow: { id: 884, name: 'iron_arrow' },
            arrows: 1500,
            sharks: 2,
            home: 'falador',
            teleportRunes: false,
        });
        expect(kit.find(k => k.id === MAGIC_SHORTBOW_ID)).toEqual({ id: 861, count: 1, native: 'magic_shortbow' });
        expect(kit.find(k => k.id === ANTIDRAGON_SHIELD_ID)).toEqual({ id: 1540, count: 1, slot: 5, native: 'antidragonbreathshield' });
        expect(kit.find(k => k.id === 884)).toEqual({ id: 884, count: 1500, slot: 13, native: 'iron_arrow' });
        expect(kit.find(k => k.id === DUSTY_KEY_ID)?.count).toBe(1);
        expect(kit.find(k => k.id === SHARK_ID)?.count).toBe(2);
        expect(kit.some(k => k.id === 563)).toBe(false);
    });

    test('combineStock sums bank, inventory, and equipment accurately', () => {
        const stock = combineStock(
            [{ id: 884, count: 1000 }, { id: 385, count: 4 }],
            [{ id: 1590, count: 1 }, { id: 385, count: 1 }],
            [{ id: 884, count: 500 }, { id: 1540, count: 1 }],
        );
        expect(stock).toEqual({ 884: 1500, 385: 5, 1590: 1, 1540: 1 });
    });

    test('parseRangedDragonsOptions validates targets and defaults to strict Falador walk', () => {
        const defaults = parseRangedDragonsOptions([], {});
        expect(defaults).toMatchObject({
            targetLevel: 99,
            home: 'falador',
            returnBy: 'walk',
            tripCap: 6000,
            sharks: 2,
            killsPerTrip: 13,
            minArrows: 100,
            makeMsbIfMissing: true,
        });
        expect(parseRangedDragonsOptions(['75', 'CAP=12000', 'TRIP_CAP=6000', 'ARROW=iron_arrow', 'RETURN_BY=teleport'], {})).toMatchObject({
            targetLevel: 75,
            cap: 12000,
            tripCap: 6000,
            arrow: 'iron_arrow',
            returnBy: 'teleport',
        });
        expect(() => parseRangedDragonsOptions(['40'], {})).toThrow();
        expect(() => parseRangedDragonsOptions(['99'], { TRIP_CAP: '15000' })).toThrow();
    });
});
