import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { NORMAL_LOG_XP, TREE_STAND, chop, freeSlotsShort, logsFor } from './fm-unlock';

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

test('chop does not spin on stale dialog.isOpen within the same tick as sendInteractLoc', async () => {
    let tick = 0;
    let logs = 0;
    let dialogOpen = true;
    let interacts = 0;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        if (tick === 1) {
            dialogOpen = false;
            logs = 1;
        }
        for (const cb of [...listeners]) cb();
    }, 1);
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => ({
                player: { worldX: TREE_STAND.x, worldZ: TREE_STAND.z, level: 0 },
                inventory: logs ? [{ id: 1511, count: logs, slot: 0 }] : [],
                nearbyLocs: [{ id: 1278, name: 'Tree', x: 3085, z: 3243, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] }],
                dialog: { isOpen: dialogOpen, isWaiting: false, options: [] },
                modalOpen: false,
            }),
            getInventory: () => (logs ? [{ id: 1511, count: logs, slot: 0 }] : []),
            getDialog: () => ({ isOpen: dialogOpen, isWaiting: false, options: [] }),
            sendInteractLoc: async () => {
                interacts++;
                return { success: true };
            },
        },
    } as any;
    try {
        await chop(s, 1);
        expect(interacts).toBe(1);
    } finally {
        clearInterval(timer);
    }
});
