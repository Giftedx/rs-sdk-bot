import { expect, test } from 'bun:test';
import { BODY, EARTH, WATER, runSplash, type CombatSession } from '../src/combat';
import { castHolds, castReaches, LoweredTargets, MISS_TICKS, REGEN_TICKS, SPLASH_SITES } from '../src/combat/magic';
import { xpForLevel } from '../src/combat/xp';

test('runSplash uses fast banker open, batched deposit/withdraw, and zero post-close wait when direct bank is available', async () => {
    let tick = 0;
    let bankOpen = false;
    let gen = 1;
    let closeCalls = 0;
    let closeTick = -1;
    let stopTick = -1;
    let invAtStart: { id: number; count: number }[] = [];
    const directTypes: string[] = [];
    const listeners = new Set<() => void>();

    const inv: { id: number; name: string; count: number; slot: number }[] = [
        { id: 995, name: 'Coins', count: 500, slot: 0 },
    ];
    const bank: { id: number; name: string; count: number; slot: number }[] = [
        { id: BODY, name: 'Body rune', count: 42, slot: 0 },
        { id: WATER, name: 'Water rune', count: 84, slot: 1 },
        { id: EARTH, name: 'Earth rune', count: 200, slot: 2 },
    ];
    const eq = [{ id: 1385, name: 'Staff of earth', count: 1, slot: 3 }];

    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);

    const s: any = {
        tick: () => tick,
        ended: new Promise<void>(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        direct: async (action: { type: string; slot?: number; amount?: number }) => {
            directTypes.push(action.type);
            if (action.type === 'interactNpc') {
                bankOpen = true;
                gen++;
                return { success: true };
            }
            if (action.type === 'bankDeposit') {
                const idx = inv.findIndex(r => r.slot === action.slot);
                if (idx >= 0) {
                    const row = inv[idx]!;
                    const amt = action.amount === -1 ? row.count : (action.amount ?? row.count);
                    row.count -= amt;
                    if (row.count <= 0) inv.splice(idx, 1);
                    const b = bank.find(r => r.id === row.id);
                    if (b) b.count += amt;
                    else bank.push({ id: row.id, name: row.name, count: amt, slot: bank.length });
                    gen++;
                }
                return { success: true };
            }
            if (action.type === 'bankWithdraw') {
                const row = bank.find(r => r.slot === action.slot);
                if (row) {
                    const amt = action.amount === -1 ? row.count : (action.amount ?? row.count);
                    row.count -= amt;
                    if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                    const inInv = inv.find(r => r.id === row.id);
                    if (inInv) inInv.count += amt;
                    else inv.push({ id: row.id, name: row.name, count: amt, slot: inv.length });
                    gen++;
                }
                return { success: true };
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                tick,
                player: { worldX: 2619, worldZ: 3332, level: 0, lifeId: 1, respawnCount: 0 },
                inventory: inv,
                equipment: eq,
                bank: { isOpen: bankOpen, items: bank },
                nearbyNpcs: [
                    {
                        index: 10,
                        id: 494,
                        name: 'Banker',
                        x: 2619,
                        z: 3330,
                        tileX: 2619,
                        tileZ: 3330,
                        distance: 2,
                        reachable: true,
                        optionsWithIndex: [{ text: 'Bank', opIndex: 3 }],
                    },
                ],
                nearbyLocs: [],
                nearbyPlayers: [],
                gameMessages: [],
            }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Magic' ? 61 : 10, baseLevel: n === 'Magic' ? 61 : 10 }),
            getSkillXp: (n: string) => (n === 'Magic' ? xpForLevel(61) : 1154),
        },
        bot: {
            openBank: async () => {
                throw Error('unexpected fallback openBank when banker NPC direct open is available');
            },
            closeBank: async () => {
                closeCalls++;
                if (closeCalls === 1) {
                    closeTick = tick;
                    invAtStart = inv.map(i => ({ id: i.id, count: i.count }));
                }
                bankOpen = false;
                return { success: true };
            },
        },
    };

    try {
        const res = await runSplash(s as CombatSession, {
            target: 66,
            cap: 500,
            allowZaffShop: false,
            stop: () => {
                if (closeCalls > 0) {
                    stopTick = tick;
                    return true;
                }
                return false;
            },
        });
        expect(res.stop).toBe('stopped');
        expect(directTypes).toContain('interactNpc');
        expect(directTypes).toContain('bankDeposit');
        expect(directTypes).toContain('bankWithdraw');
        expect(invAtStart.find(i => i.id === BODY)?.count).toBe(42);
        expect(invAtStart.find(i => i.id === WATER)?.count).toBe(84);
        expect(invAtStart.find(i => i.id === EARTH)).toBeUndefined();
        expect(bank.find(i => i.id === 995)?.count).toBe(500);
        expect(stopTick - closeTick).toBeLessThanOrEqual(1);
    } finally {
        clearInterval(timer);
    }
});

test('runSplash skips Ardougne north bank when player already wears covering staff and holds full rune plan', async () => {
    let tick = 0;
    const directTypes: string[] = [];
    const walks: { x: number; z: number }[] = [];
    const listeners = new Set<() => void>();
    const need = (() => {
        const xp61 = xpForLevel(61);
        const casts = Math.ceil((xpForLevel(66) - xp61) / 29);
        return { water: casts * 3, body: casts };
    })();
    const inv = [
        { id: BODY, name: 'Body rune', count: need.body, slot: 0 },
        { id: WATER, name: 'Water rune', count: need.water, slot: 1 },
    ];
    const eq = [{ id: 1385, name: 'Staff of earth', count: 1, slot: 3 }];
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const player = { worldX: 2443, worldZ: 3083, level: 0, lifeId: 1, respawnCount: 0 };
    let bankOpen = false;
    let gen = 1;
    const s: any = {
        tick: () => tick,
        ended: new Promise<void>(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: [] } : null),
        direct: async (action: { type: string }) => {
            directTypes.push(action.type);
            return { success: true };
        },
        sdk: {
            getState: () => ({
                tick,
                player,
                inventory: inv,
                equipment: eq,
                bank: { isOpen: bankOpen, items: [] },
                nearbyNpcs: [],
                nearbyLocs: [],
                nearbyPlayers: [],
                gameMessages: [],
            }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Magic' ? 61 : 50, baseLevel: n === 'Magic' ? 61 : 50 }),
            getSkillXp: (n: string) => (n === 'Magic' ? xpForLevel(61) : 10000),
        },
        bot: {
            openBank: async () => { bankOpen = true; gen++; return { success: true }; },
            closeBank: async () => { bankOpen = false; return { success: true }; },
            depositItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) inv.splice(idx, 1);
                return { success: true };
            },
        },
    };
    let polls = 0;
    let setupWalks: { x: number; z: number }[] = [];
    let setupDirects: string[] = [];
    try {
        const res = await runSplash(s as CombatSession, {
            target: 66,
            cap: 500,
            allowZaffShop: false,
            walkTo: async spot => {
                walks.push({ x: spot.x, z: spot.z });
                player.worldX = spot.x;
                player.worldZ = spot.z;
                return true;
            },
            stop: () => {
                if (++polls === 1) {
                    setupWalks = [...walks];
                    setupDirects = [...directTypes];
                    return true;
                }
                return true;
            },
        });
        expect(res.stop).toBe('stopped');
        expect(setupWalks).toEqual([{ x: 2664, z: 3339 }]);
        expect(setupDirects).not.toContain('interactNpc');
        expect(setupDirects).not.toContain('bankDeposit');
        expect(setupDirects).not.toContain('bankWithdraw');
    } finally {
        clearInterval(timer);
    }
});

test('runSplash reads the nearest bank for a covering staff before any walk to Varrock West for Zaff', async () => {
    let tick = 0;
    const walks: { x: number; z: number }[] = [];
    const listeners = new Set<() => void>();
    const inv: any[] = [];
    const eq: any[] = [];
    const bank = [
        { id: 1385, name: 'Staff of earth', count: 1 },
        { id: BODY, name: 'Body rune', count: 10 },
        { id: WATER, name: 'Water rune', count: 20 },
    ];
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    // The Wizards' Tower: east of x 3040, so the worker may walk to Zaff.
    const player = { worldX: 3109, worldZ: 3159, level: 0, lifeId: 1, respawnCount: 0 };
    let bankOpen = false;
    let gen = 1;
    const s: any = {
        tick: () => tick,
        ended: new Promise<void>(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ tick, player, inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank }, nearbyNpcs: [], nearbyLocs: [], nearbyPlayers: [], gameMessages: [] }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Magic' ? 98 : 99, baseLevel: n === 'Magic' ? 98 : 99 }),
            getSkillXp: (n: string) => (n === 'Magic' ? xpForLevel(99) - 700 : xpForLevel(99)),
        },
        bot: {
            openBank: async () => { bankOpen = true; gen++; return { success: true }; },
            closeBank: async () => { bankOpen = false; return { success: true }; },
            depositItem: async () => ({ success: true }),
            withdrawItem: async () => ({ success: true }),
        },
    };
    try {
        await runSplash(s as CombatSession, {
            target: 99,
            cap: 500,
            walkTo: async spot => {
                walks.push({ x: spot.x, z: spot.z });
                player.worldX = spot.x;
                player.worldZ = spot.z;
                return true;
            },
            stop: () => true,
        }).catch(() => undefined);
        expect(walks.length).toBeGreaterThan(0);
        // First stop: a bank nearer than Varrock West; never Varrock West, because the bank holds the staff.
        expect(Math.max(Math.abs(walks[0]!.x - 3109), Math.abs(walks[0]!.z - 3159))).toBeLessThan(277);
        expect(walks).not.toContainEqual({ x: 3185, z: 3436 });
    } finally {
        clearInterval(timer);
    }
});

test('a target whose stat needs two regen points is left alone for two periods once a refusal has shown it', () => {
    const held = new LoweredTargets();
    held.lowered(1, 'magic:curse', 0);
    expect(held.ready(1, 'magic:curse', REGEN_TICKS)).toBe(1);
    // Still lowered after a full period: the second point comes back in the next period.
    held.refused(1, 'magic:curse', 110);
    expect(held.ready(1, 'magic:curse', 111)).toBeLessThan(0.05);
    expect(held.ready(1, 'magic:curse', 2 * REGEN_TICKS)).toBe(1);
    held.lowered(1, 'magic:curse', 200);
    expect(held.ready(1, 'magic:curse', 300)).toBe(0);
    expect(held.ready(1, 'magic:curse', 400)).toBe(1);
    // The other spells and targets keep the one-point rule.
    held.lowered(1, 'magic:weaken', 200);
    expect(held.ready(1, 'magic:weaken', 300)).toBe(1);
});

test('a target that never answers rests longer each time, and an answer ends that', () => {
    const held = new LoweredTargets();
    held.missed(1, 0);
    expect([held.ready(1, 'magic:curse', MISS_TICKS - 1), held.ready(1, 'magic:curse', MISS_TICKS)]).toEqual([0, 1]);
    held.missed(1, 10);
    expect(held.ready(1, 'magic:curse', 10 + MISS_TICKS)).toBe(0);
    held.splashed(1);
    held.missed(1, 100);
    expect(held.ready(1, 'magic:curse', 100 + MISS_TICKS)).toBe(1);
});

test('a target at the edge of the range is in reach, but one step can take it out', () => {
    const { tile, hidden } = SPLASH_SITES.zoo!;
    const edge = { x: tile.x, z: tile.z + 9 };
    expect(castReaches(tile, edge, 9, 1)).toBe(true);
    expect(castHolds(tile, edge)).toBe(false);
    // The snakes, the monkeys and the scorpions near the middle stay in reach after each step.
    for (const [x, z] of [[2610, 3275], [2607, 3269], [2603, 3270]]) expect(castHolds(tile, { x: x!, z: z! })).toBe(true);
    expect(castHolds(tile, { x: tile.x, z: tile.z + 10 })).toBe(false);
    // A tree hides 2604,3277. The client's map does not know it, so the site names the tile and its neighbours fail too.
    expect(castReaches(tile, { x: 2604, z: 3277 }, 9, 1)).toBe(true);
    expect(castHolds(tile, { x: 2604, z: 3277 }, 9, hidden)).toBe(false);
    expect(castHolds(tile, { x: 2604, z: 3276 }, 9, hidden)).toBe(false);
});
