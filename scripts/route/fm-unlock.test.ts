import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { DRAYNOR_BURN_START, DRAYNOR_NORTH_BURN_ROUTE, LUMBRIDGE_WEST_TREES, NORMAL_LOG_XP, TREE_STAND, chop, freeSlotsShort, logsFor, pickChopTree, selectChopZone } from './fm-unlock';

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

test('selectChopZone picks Lumbridge west road cluster east of Draynor and Draynor cluster locally', () => {
    expect(selectChopZone({ worldX: 3248, worldZ: 3193, level: 0 }).name).toBe('lumbridge-west');
    expect(selectChopZone({ worldX: 3248, worldZ: 3193, level: 0 }).stand).toEqual(LUMBRIDGE_WEST_TREES);
    expect(selectChopZone({ worldX: 3092, worldZ: 3243, level: 0 }).name).toBe('draynor');
    expect(selectChopZone({ worldX: 3092, worldZ: 3243, level: 0 }).stand).toEqual(TREE_STAND);
    expect(selectChopZone({ worldX: 3208, worldZ: 3220, level: 2 }).name).toBe('draynor');
    expect(DRAYNOR_BURN_START).toEqual({ x: 3094, z: 3248, level: 0 });
    // North road waypoints clear Draynor jail guards (z<=3249, aggro z<=3256) before dropping to the burn start.
    expect(DRAYNOR_NORTH_BURN_ROUTE.slice(0, -1).every(p => p.z >= 3262)).toBe(true);
    expect(DRAYNOR_NORTH_BURN_ROUTE.at(-1)).toMatchObject({ x: DRAYNOR_BURN_START.x, z: DRAYNOR_BURN_START.z });
});

test('pickChopTree filters unsafe NPC perimeter trees and steers west toward the Draynor burn line', () => {
    const mk = (x: number, z: number, distance: number) => ({
        id: 1278,
        name: 'Tree',
        x,
        z,
        distance,
        reachable: true,
        optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }],
    });
    const lumby = selectChopZone({ worldX: 3248, worldZ: 3193, level: 0 });
    // Excludes spider-adjacent (3170,3248 / 3176,3254) and bear-south (3182,3233); prefers stepping west over east at equal distance.
    const pickedLumby = pickChopTree(
        [mk(3176, 3254, 1), mk(3182, 3233, 1), mk(3190, 3255, 3), mk(3182, 3257, 3)],
        lumby,
        { worldX: 3185, worldZ: 3255 },
    );
    expect(pickedLumby?.x).toBe(3182);
    // Falls back to broader safe band when primary box is momentarily empty.
    const fallbackLumby = pickChopTree([mk(3197, 3250, 5), mk(3170, 3248, 1)], lumby, { worldX: 3184, worldZ: 3255 });
    expect(fallbackLumby?.x).toBe(3197);

    const draynor = selectChopZone({ worldX: 3092, worldZ: 3243, level: 0 });
    // Excludes jail-guard south/east pocket (3104,3242 and 3110,3247), keeps safe burn-adjacent 3099,3247 over far north 3077,3273.
    const pickedDraynor = pickChopTree(
        [mk(3104, 3242, 1), mk(3110, 3247, 1), mk(3077, 3273, 4), mk(3099, 3247, 5)],
        draynor,
        { worldX: 3092, worldZ: 3248 },
    );
    expect(pickedDraynor?.x).toBe(3099);
    expect(pickedDraynor?.z).toBe(3247);
});
