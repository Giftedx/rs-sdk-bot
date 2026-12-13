import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { BRONZE_BAR_XP, bronzeBarsFor, ironOresFor, unlockOres } from './smith-unlock';

test('the Falador unlock takes iron on the bronze trip without crowding out tin or the pickaxe', () => {
    const bronze: ReturnType<typeof unlockOres> = [{ id: 436, count: 12, how: 'mine' }, { id: 438, count: 12, how: 'mine' }];
    expect(unlockOres(12, 27, 15)).toEqual([...bronze, { id: 440, count: 3, how: 'mine' }]);
    expect(unlockOres(12, 24, 40)).toEqual(bronze);
    expect(unlockOres(12, 27, 14)).toEqual(bronze);
    expect(unlockOres(6, 27, 40).at(-1)?.count).toBe(6);
});

test('twelve bronze bars take a new account to Smithing 15', () => {
    expect(xpForLevel(15)).toBe(1860);
    expect(bronzeBarsFor(0)).toBe(12);
    expect(12 * BRONZE_BAR_XP).toBe(xpForLevel(15));
    expect(bronzeBarsFor(1000)).toBe(6);
    expect(bronzeBarsFor(1860)).toBe(0);
    expect(bronzeBarsFor(5000)).toBe(0);
});

test('iron ores: two a bar and two more, within the free slots', () => {
    expect(ironOresFor(2, 15)).toBe(6);
    expect(ironOresFor(1, 15)).toBe(4);
    expect(ironOresFor(2, 3)).toBe(3);
    expect(ironOresFor(0, 15)).toBe(2);
});
