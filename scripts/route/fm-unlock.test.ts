import { expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { dangerTiles } from '../../packages/core/src/danger';
import { DRAYNOR_BURN_START, DRAYNOR_NORTH_BURN_ROUTE, LUMBRIDGE_WEST_TREES, NORMAL_LOG_XP, TREE_STAND, chop, chopGoal, fmUnlockKit, freeSlotsShort, kitMoves, kitTarget, logsFor, pickChopTree, selectChopZone, starterRoom, starterWear } from './fm-unlock';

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

test('a tree click that the server drops goes out again after 6 idle ticks', async () => {
    let tick = 0, logs = 0;
    const clicks: number[] = [], listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        if (clicks.length > 1 && tick - clicks[1]! >= 3) logs = 1;
        for (const cb of [...listeners]) cb();
    }, 1);
    const pack = () => (logs ? [{ id: 1511, count: logs, slot: 0 }] : []);
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => ({
                player: { worldX: TREE_STAND.x, worldZ: TREE_STAND.z, level: 0, animId: clicks.length > 1 ? 879 : -1 },
                inventory: pack(),
                nearbyLocs: [{ id: 1278, name: 'Tree', x: 3085, z: 3243, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] }],
                modalOpen: false,
            }),
            getInventory: pack,
            getDialog: () => ({ isOpen: false }),
            sendInteractLoc: async () => { clicks.push(tick); return { success: true }; },
        },
    } as any;
    try {
        await chop(s, 1);
        expect(clicks).toHaveLength(2);
        expect(clicks[1]! - clicks[0]!).toBeLessThanOrEqual(8);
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
    // North road waypoints clear Draynor jail guards (spawns z<=3249, reach 10) before dropping to the burn start.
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
    // Excludes bear-range (3176,3225 / 3179,3234) and spider-adjacent (3200,3238); prefers stepping west over east at equal distance.
    const pickedLumby = pickChopTree(
        [mk(3179, 3234, 1), mk(3200, 3238, 1), mk(3195, 3234, 3), mk(3189, 3234, 3)],
        lumby,
        { worldX: 3192, worldZ: 3234 },
    );
    expect(pickedLumby?.x).toBe(3189);
    // Falls back to broader safe band when primary box is momentarily empty.
    const fallbackLumby = pickChopTree([mk(3197, 3247, 5), mk(3170, 3230, 1)], lumby, { worldX: 3192, worldZ: 3234 });
    expect(fallbackLumby?.x).toBe(3197);

    const draynor = selectChopZone({ worldX: 3092, worldZ: 3243, level: 0 });
    // Rejects the trees inside the 3109,3237 jail guard's reach of 10 (3099,3242 and 3099,3247) and keeps 3101,3252.
    const pickedDraynor = pickChopTree(
        [mk(3104, 3242, 1), mk(3110, 3247, 1), mk(3099, 3242, 1), mk(3099, 3247, 2), mk(3077, 3273, 6), mk(3101, 3252, 5)],
        draynor,
        { worldX: 3092, worldZ: 3248 },
    );
    expect(pickedDraynor).toMatchObject({ x: 3101, z: 3252 });
    expect(pickChopTree([mk(3099, 3247, 1), mk(3086, 3243, 6)], draynor, { worldX: 3092, worldZ: 3248 })).toMatchObject({ x: 3086, z: 3243 });
});

test('every chop stand the zones allow and the north corridor lie outside the reach of the danger catalog hunters', () => {
    const acct = { skills: { hitpoints: 10 }, varps: {}, items: [] } as any;
    const box = { minX: 3060, maxX: 3210, minZ: 3215, maxZ: 3280 };
    const danger = new Set(dangerTiles(acct, 0, box).map(t => `${t.x},${t.z}`));
    // The 4 jail guards are in the catalog: the old Draynor tree band (3099,3247 chop stand 3100,3247) is in reach.
    expect(danger.has('3100,3247')).toBe(true);
    const stands = (t: { x: number; z: number }) => [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dz]) => `${t.x + dx!},${t.z + dz!}`);
    for (const [p, zone] of [[{ worldX: 3248, worldZ: 3193 }, 'lumbridge-west'], [{ worldX: 3092, worldZ: 3243 }, 'draynor']] as const) {
        const z = selectChopZone({ ...p, level: 0 });
        expect(z.name).toBe(zone);
        for (let x = box.minX; x <= box.maxX; x++) for (let zz = box.minZ; zz <= box.maxZ; zz++) {
            if (z.allowsTree({ x, z: zz }) && x >= 3076) expect(stands({ x, z: zz }).filter(s => danger.has(s))).toEqual([]);
        }
    }
    for (const w of DRAYNOR_NORTH_BURN_ROUTE) expect(danger.has(`${w.x},${w.z}`)).toBe(false);
});

test('a held knife keeps one log for the 3-tick mining of the next row', () => {
    expect(chopGoal(8, true)).toBe(9);
    expect(chopGoal(8, false)).toBe(8);
});

test('the spare logs of a later quest hold the log of the 3-tick mining', () => {
    expect(chopGoal(8, true, 6)).toBe(14);
    expect(chopGoal(8, false, 6)).toBe(14);
    expect(chopGoal(1, true, 6)).toBe(7);
    // The bank holds the six: only the log of the next row is cut.
    expect(chopGoal(8, true, 6 - 6)).toBe(9);
    expect(chopGoal(8, false, 6 - 9)).toBe(8);
});

test('the kit settings are off without the environment of the row', () => {
    expect(fmUnlockKit({})).toEqual({ spareLogs: 0, keep: null, waterfall: false, cheese: false });
    const kit = fmUnlockKit({ FM_UNLOCK_SPARE_LOGS: '6', FM_UNLOCK_KEEP: '946,1511,995' });
    expect(kit.spareLogs).toBe(6);
    expect(fmUnlockKit({ FM_UNLOCK_WATERFALL: '1' })).toMatchObject({ waterfall: true, cheese: false });
    expect(fmUnlockKit({ FM_UNLOCK_WATERFALL: '1', FM_UNLOCK_CHEESE: '1' }).cheese).toBe(true);
    expect([...kit.keep!.keys()]).toEqual([946, 1511, 995]);
    expect(() => fmUnlockKit({ FM_UNLOCK_SPARE_LOGS: '28' })).toThrow('invalid FM_UNLOCK_SPARE_LOGS');
});

test('a full pack wears the starter sword and shield for the logs', () => {
    const pack = [{ id: 1277 }, { id: 1171 }, { id: 1511 }];
    // 16 items after Cook's Assistant and 3 logs of the Wizards' Tower: 11 more logs are 2 slots short.
    expect(freeSlotsShort(19, 3, 14, true)).toBe(2);
    expect(starterWear(2, pack, [])).toEqual([1277, 1171]);
    expect(starterWear(1, pack, [])).toEqual([1277]);
    expect(starterWear(2, pack, [{ slot: 3 }])).toEqual([1171]);
    expect(starterWear(0, pack, [])).toEqual([]);
});

test('the kitchen pack stays on the Lumbridge route through a delayed shield or one lost equip click', async () => {
    for (const delay of [1, 3, 'lost', 'blocked'] as const) {
        let tick = 0;
        const clicks: number[] = [];
        const worn: { slot: number }[] = [];
        const pack = [{ id: 1277, slot: 0 }, { id: 1171, slot: 1 }];
        const listeners = new Set<() => void>();
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async ({ slot }: { slot: number }) => { clicks.push(slot); },
            sdk: { getInventory: () => pack, getEquipment: () => worn, getState: () => ({}) },
        };
        const timer = setInterval(() => {
            tick++;
            if (tick === 1) { pack.shift(); worn.push({ slot: 3 }); }
            if (tick === delay || (delay === 'lost' && clicks.length === 3)) { pack.pop(); worn.push({ slot: 5 }); }
            for (const cb of [...listeners]) cb();
        }, 1);
        try {
            await starterRoom(s as unknown as Parameters<typeof starterRoom>[0], () => pack.length);
            expect(pack.length).toBe(delay === 'blocked' ? 1 : 0);
            expect(clicks).toEqual(typeof delay === 'number' ? [0, 1] : [0, 1, 1]);
            expect(tick).toBeLessThanOrEqual(6);
        } finally { clearInterval(timer); }
    }
});

test('the bank stop takes out what the pack keeps and lacks', () => {
    expect(kitTarget(1511, 6, [])).toBe(6);
    // Runes and coins are stacks, the pickaxe is one item, and a worn sword needs no second one.
    expect(kitTarget(556, 6, [])).toBe(Infinity);
    expect(kitTarget(995, 6, [])).toBe(Infinity);
    expect(kitTarget(1265, 6, [])).toBe(1);
    expect(kitTarget(1277, 6, [{ id: 1277 }])).toBe(0);
});

test('an impossible fit goes to the bank without eating, and an unconfirmed bite is never repeated', async () => {
    const clicks: number[] = [];
    let tick = 0;
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => {
            const timer = setInterval(() => { tick++; cb(); }, 1);
            return () => clearInterval(timer);
        },
        direct: async ({ slot }: { slot: number }) => { clicks.push(slot); },
        sdk: { getInventory: () => [{ id: 315, slot: 7 }], getEquipment: () => [], getState: () => ({}) },
    } as unknown as Parameters<typeof starterRoom>[0];
    await starterRoom(s, () => 2);
    expect(clicks).toEqual([]);
    expect(tick).toBe(0);
    await starterRoom(s, () => 1);
    expect(clicks).toEqual([7]);
    expect(tick).toBe(3);
});

test("the pack brings the starter runes for Betty's shelf, and one mind rune stays in the bank for Legends' Quest", () => {
    const keep = new Map([946, 1511, 995].map(id => [id, 1])), purse = [{ id: 558, leave: 1 }, { id: 559, leave: 0 }];
    const of = (row: Record<number, number>) => (id: number) => row[id] ?? 0;
    const moves = (bank: Record<number, number>, pack: Record<number, number>, runes = purse) => kitMoves(keep, runes, 6, of(bank), of(pack), []);
    // The runes are in the pack: one mind rune goes in, and nothing of them comes out.
    expect(moves({ 995: 25 }, { 946: 1, 1511: 6, 558: 15, 559: 2 })).toEqual({ ids: new Set([946, 1511, 995, 558, 559]), take: [{ id: 995, amount: 25 }], give: [{ id: 558, amount: 1 }] });
    // The whole pack went to the bank before the chop.
    expect(moves({ 946: 1, 995: 25, 558: 15, 559: 2 }, { 1511: 6 })).toMatchObject({ take: [{ id: 946, amount: 1 }, { id: 995, amount: 25 }, { id: 558, amount: 14 }, { id: 559, amount: 2 }], give: [] });
    // A second start finds the one in the bank, and a single mind rune is not split.
    expect(moves({ 558: 1 }, { 946: 1, 1511: 6, 995: 25, 558: 14, 559: 2 })).toMatchObject({ take: [], give: [] });
    expect(moves({}, { 558: 1 }).give).toEqual([]);
    // Waterfall Quest lacks no earth rune, or its stop is off: the runes go to the bank with the rest.
    expect(moves({ 995: 25 }, { 558: 15, 559: 2 }, []).ids).toEqual(new Set([946, 1511, 995]));
});

test('starterRoom wears sword, shield, and bronze arrows and leaves room for pre-burn logs', async () => {
    const pack3 = [{ id: 1277, slot: 0 }, { id: 1171, slot: 1 }, { id: 882, slot: 2 }];
    expect(starterWear(3, pack3, [])).toEqual([1277, 1171, 882]);
    expect(starterWear(3, pack3, [{ slot: 13 }])).toEqual([1277, 1171]);

    const run = async (items: { id: number; slot: number }[], startShort: number, extraRoom: number) => {
        let tick = 0;
        let curShort = startShort;
        const actions: { slot: number; optionIndex: number }[] = [];
        const worn: { slot: number }[] = [];
        const pack = items.map(i => ({ ...i }));
        const listeners = new Set<() => void>();
        const slotById = new Map<number, number>([[1277, 3], [1171, 5], [882, 13]]);
        const s = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            direct: async ({ slot, optionIndex }: { slot: number; optionIndex: number }) => {
                actions.push({ slot, optionIndex });
                const idx = pack.findIndex(i => i.slot === slot);
                if (idx >= 0) {
                    const [item] = pack.splice(idx, 1);
                    curShort--;
                    const wornSlot = slotById.get(item!.id);
                    if (wornSlot !== undefined) worn.push({ slot: wornSlot });
                }
            },
            sdk: { getInventory: () => pack, getEquipment: () => worn, getState: () => ({}) },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...listeners]) cb();
        }, 1);
        try {
            await starterRoom(s as unknown as Parameters<typeof starterRoom>[0], () => curShort, extraRoom);
            return { curShort, actions, tick };
        } finally { clearInterval(timer); }
    };

    // short=4 with no shrimps and 3 burnable logs: wears all 3 starter pieces and returns with 1 slot left for pre-burn.
    const withPreburn = await run(pack3, 4, 3);
    expect(withPreburn.curShort).toBe(1);
    expect(withPreburn.actions).toEqual([
        { slot: 0, optionIndex: 2 },
        { slot: 1, optionIndex: 2 },
        { slot: 2, optionIndex: 2 },
    ]);

    // short=4 with no shrimps and no pre-burn room: bails out with 0 clicks.
    const noRoom = await run(pack3, 4, 0);
    expect(noRoom.curShort).toBe(4);
    expect(noRoom.actions).toEqual([]);

    // short=1 with nothing wearable and 1 burnable log: returns immediately with 0 clicks and 0 ticks.
    const onlyPreburn = await run([], 1, 1);
    expect(onlyPreburn.curShort).toBe(1);
    expect(onlyPreburn.actions).toEqual([]);
    expect(onlyPreburn.tick).toBe(0);
});
