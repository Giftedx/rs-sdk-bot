import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { NORMAL_LOG_XP, logsFor } from './fm-unlock';

test('eight normal logs take a new account to Firemaking 30', () => {
    expect(xpForLevel(30)).toBe(7345);
    expect(logsFor(0)).toBe(8);
    expect(logsFor(0)).toBe(Math.ceil(xpForLevel(30) / NORMAL_LOG_XP));
    expect(logsFor(7000)).toBe(1);
    expect(logsFor(7345)).toBe(0);
    expect(logsFor(9000)).toBe(0);
    expect(logsFor(0, 20)).toBe(Math.ceil(xpForLevel(20) / NORMAL_LOG_XP));
});
