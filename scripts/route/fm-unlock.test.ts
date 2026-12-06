import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { NORMAL_LOG_XP, freeSlotsShort, logsFor } from './fm-unlock';

test('eight normal logs take a new account to Firemaking 30', () => {
    expect(xpForLevel(30)).toBe(7345);
    expect(logsFor(0)).toBe(8);
    expect(logsFor(0)).toBe(Math.ceil(xpForLevel(30) / NORMAL_LOG_XP));
    expect(logsFor(7000)).toBe(1);
    expect(logsFor(7345)).toBe(0);
    expect(logsFor(9000)).toBe(0);
    expect(logsFor(0, 20)).toBe(Math.ceil(xpForLevel(20) / NORMAL_LOG_XP));
});

test('the chop banks first only when the pack has no room for the logs and a bank axe', () => {
    expect(freeSlotsShort(10, 0, 8, true)).toBe(0);
    expect(freeSlotsShort(26, 0, 8, true)).toBe(6);
    expect(freeSlotsShort(20, 0, 8, true)).toBe(0);
    expect(freeSlotsShort(20, 0, 8, false)).toBe(1);
    expect(freeSlotsShort(27, 6, 8, true)).toBe(1);
    expect(freeSlotsShort(28, 8, 8, true)).toBe(0);
    // A 19-item pack missing both axe and tinderbox needs 10 free slots for axe + tinderbox + 8 logs (1 short).
    expect(freeSlotsShort(19, 0, 8, false, false)).toBe(1);
    expect(freeSlotsShort(20, 0, 8, true, false)).toBe(1);
    expect(freeSlotsShort(18, 0, 8, false, false)).toBe(0);
});
