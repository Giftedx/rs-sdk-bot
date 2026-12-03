import { expect, test } from 'bun:test';
import { selectRawStock, depositPlan } from '../src/bank-artisan';
const bank = [{ id: 335, name: 'Raw trout', count: 517 }, { id: 331, name: 'Raw salmon', count: 355 }];
test('raw selection retains50 each, enforces level, real slots and job cap', () => {
    expect(selectRawStock(bank, 99, 24)).toEqual([{ id: 331, name: 'Raw salmon', amount: 24 }]);
    expect(selectRawStock(bank, 15, 24)).toEqual([{ id: 335, name: 'Raw trout', amount: 24 }]);
    expect(selectRawStock(bank, 14, 24)).toEqual([]);
    expect(selectRawStock([{ id: 335, name: 'Raw trout', count: 55 }], 99, 28, 0)).toEqual([{ id: 335, name: 'Raw trout', amount: 5 }]);
    expect(selectRawStock(bank, 99, 24, 50, 3)[0]?.amount).toBe(3);
});
test('deposit dedup uses id, protects held food/tools/coins and banks actual new products', () => {
    const inventory = [{ id: 333, name: 'Trout', count: 1 }, { id: 333, name: 'Trout', count: 1 }, { id: 343, name: 'Burnt fish', count: 1 },
        { id: 343, name: 'Burnt fish', count: 1 }, { id: 946, name: 'Knife', count: 1 }, { id: 995, name: 'Coins', count: 500 }];
    const plan = depositPlan(inventory, new Map([[333, 1], [946, 1], [995, 500]]));
    expect(plan.map(i => [i.item.id, i.amount])).toEqual([[333, 1], [343, 2]]);
});

test('runCookStock skips closeBank before walking to fire, skips closeModal before useItemOnLoc, and sends one click per delayed fish', async () => {
    const { spyOn } = await import('bun:test');
    const walking = await import('../../core/src/walk');
    const { runCookStock } = await import('../src/bank-artisan/cooking');
    let tick = 0;
    const listeners = new Set<() => void>();
    const player = { worldX: 3092, worldZ: 3243, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
    const inv: { slot: number; id: number; name: string; count: number }[] = [];
    const bankItems: { slot: number; id: number; name: string; count: number }[] = [
        { slot: 0, id: 335, name: 'Raw trout', count: 52 },
    ];
    let bankOpen = false;
    let bankCloseBeforeFire = 0;
    let walkStartedWithBankOpen = false;
    let modalCloses = 0;
    let cookClicks = 0;
    const fireLoc = { id: 2724, name: 'Fire', x: 3100, z: 3256, distance: 1, reachable: true, optionsWithIndex: [] };

    const s: any = {
        name: 'CookStock',
        lifecycle: { server: 'localhost:19999' },
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            config: { host: 'localhost', port: 19999 },
            getState: () => ({
                player,
                inventory: inv,
                bank: { isOpen: bankOpen, items: bankOpen ? bankItems.filter(b => b.count > 0) : [] },
                dialog: { isOpen: false, options: [], isWaiting: false },
                nearbyLocs: Math.abs(player.worldX - fireLoc.x) <= 2 && Math.abs(player.worldZ - fireLoc.z) <= 2 ? [fireLoc] : [],
            }),
            getInventory: () => inv,
            getSkill: () => ({ level: 99, baseLevel: 99 }),
            sendCloseModal: async () => { modalCloses++; return { success: true }; },
        },
        direct: async (a: any) => {
            if (a.type === 'closeModal') modalCloses++;
            if (a.type === 'useItemOnLoc') {
                cookClicks++;
                const item = inv.find(i => i.slot === a.itemSlot);
                if (item && item.id === 335) {
                    const finishAt = tick + 3;
                    const off = s.onTick(() => {
                        if (tick >= finishAt) {
                            Object.assign(item, { id: 333, name: 'Trout' });
                            off();
                        }
                    });
                }
            }
            return { success: true };
        },
        bot: {
            openBank: async () => { bankOpen = true; return { success: true }; },
            closeBank: async () => {
                if (inv.some(i => i.id === 335)) bankCloseBeforeFire++;
                bankOpen = false;
                return { success: true };
            },
            withdrawItem: async (item: { id: number; name: string } | RegExp, amount: number) => {
                const row = bankItems.find(b => (item instanceof RegExp ? item.test(b.name) : b.id === item.id))!;
                row.count -= amount;
                for (let i = 0; i < amount; i++) inv.push({ slot: inv.length, id: row.id, name: row.name, count: 1 });
                return { success: true };
            },
            depositItem: async (item: { id: number; name: string }, amount: number) => {
                const matching = inv.filter(i => i.id === item.id);
                const take = amount === -1 ? matching.length : Math.min(amount, matching.length);
                for (let k = 0; k < take; k++) {
                    const idx = inv.findIndex(i => i.id === item.id);
                    if (idx >= 0) inv.splice(idx, 1);
                }
                const row = bankItems.find(b => b.id === item.id);
                if (row) row.count += take;
                else bankItems.push({ slot: bankItems.length, id: item.id, name: item.name, count: take });
                return { success: true };
            },
        },
    };
    const walkerSpy = spyOn(walking, 'sessionWalker').mockResolvedValue({
        tick: () => tick,
        onTick: s.onTick,
        pos: () => ({ x: player.worldX, z: player.worldZ, level: 0 }),
        walk: (x: number, z: number) => {
            if (bankOpen && inv.some(i => i.id === 335)) walkStartedWithBankOpen = true;
            bankOpen = false;
            player.worldX = x;
            player.worldZ = z;
        },
        interactLoc: () => {},
        locs: () => [],
        plan: (_l: number, _from: any, to: any) => [{ x: to.x, z: to.z }],
    });
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const res = await runCookStock(s, { cap: 200, route: 'near', reserve: 50, maximum: 2 });
        expect(res.failure).toBeUndefined();
        expect(res.ok).toBe(true);
        expect(res.processed).toBe(2);
        expect(res.banked).toBe(2);
        // Never called bot.closeBank() before walking to fire (walk-closed via MoveClickHandler), never called closeModal, 1 click per fish.
        expect(bankCloseBeforeFire).toBe(0);
        expect(walkStartedWithBankOpen).toBe(true);
        expect(modalCloses).toBe(0);
        expect(cookClicks).toBe(2);
    } finally {
        walkerSpy.mockRestore();
        clearInterval(timer);
    }
});
