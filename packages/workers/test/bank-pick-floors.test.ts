import { expect, test } from 'bun:test';
import { knownBankRecords } from '../../core/src/trip';
import { BANK_FLOOR_TILES, nearestBankRecord } from '../src/quest/prep-utils';

const banks = () => knownBankRecords().filter(b => !/duel-arena|chest|mage-bank/i.test(b.site ?? ''));

test('the Yanille Magic Guild upper floor banks at Yanille, not at the Gnome Stronghold upper floor', () => {
    // Live IronKilt stood at 2595,3088 level 1 (the guild store floor) and walked to the Gnome Stronghold bank.
    const pick = nearestBankRecord(banks(), { worldX: 2595, worldZ: 3088, level: 1 });
    expect(pick).toBeDefined();
    expect(pick!.level).toBe(0);
    expect(Math.max(Math.abs(pick!.x - 2595), Math.abs(pick!.z - 3088))).toBeLessThanOrEqual(30);
});

test('a floor change costs BANK_FLOOR_TILES tiles, so a bank on the same floor wins when it is as near', () => {
    const list = [{ x: 10, z: 0, level: 0 }, { x: 10 + BANK_FLOOR_TILES - 1, z: 0, level: 1 }];
    expect(nearestBankRecord(list, { worldX: 0, worldZ: 0, level: 1 })).toBe(list[1]);
    expect(nearestBankRecord(list, { worldX: 0, worldZ: 0, level: 0 })).toBe(list[0]);
    expect(nearestBankRecord([], { worldX: 0, worldZ: 0, level: 0 })).toBeUndefined();
});
