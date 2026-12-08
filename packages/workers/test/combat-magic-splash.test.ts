import { expect, test } from 'bun:test';
import { BODY, EARTH, WATER, runSplash, type CombatSession } from '../src/combat';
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
