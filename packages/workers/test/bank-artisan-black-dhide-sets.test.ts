import { expect, spyOn, test } from 'bun:test';
import * as ticks from '../../core/src/ticks';
import { BLACK_HIDE, BLACK_LEATHER, SET_LEATHER, SET_LEVEL, SET_PIECES, SHOP_COINS, TAN_COST, TAN_TRIP, piecePlan, setPlan, inventoryRecipes } from '../src/bank-artisan';
import { buyNeedleAndThread, runBlackDhideSetsCli } from '../src/bank-artisan/crafting-production';

test('a set is a body, chaps and vambraces of six black dragon leather, and the recipes agree', () => {
    expect(SET_LEATHER).toBe(6);
    expect(SET_LEVEL).toBe(84);
    for (const piece of SET_PIECES) {
        const recipe = inventoryRecipes().find(r => r.name === piece.recipe)!;
        expect(recipe.inputs).toEqual([{ id: BLACK_LEATHER, units: piece.leather }]);
        expect(recipe.product).toBe(piece.product);
        expect(recipe.level).toBe(piece.level);
    }
    expect([BLACK_HIDE, BLACK_LEATHER, TAN_COST]).toEqual([1747, 2509, 20]);
    // A tanning trip is a pack of hides and the coins.
    expect(TAN_TRIP).toBe(27);
});

test('a run makes whole sets of the hides and leather the bank holds, as far as the coins tan them', () => {
    // 14 hides: two sets, 12 tanned, thread for six makes and a reel over.
    expect(setPlan(0, 14, 0, 0, 2000)).toEqual({ sets: 2, tan: 12, thread: 3, coins: 12 * TAN_COST + SHOP_COINS });
    // Leather already tanned is used first; thread already held is not bought.
    expect(setPlan(0, 4, 8, 5, 2000)).toEqual({ sets: 2, tan: 4, thread: 0, coins: 4 * TAN_COST });
    // SETS caps the run; coins cap it too (practice: 20 hides and 300 coins made one set).
    expect(setPlan(1, 20, 0, 0, 2000).sets).toBe(1);
    expect(setPlan(0, 20, 0, 0, 300).sets).toBe(1);
    expect(setPlan(0, 20, 0, 0, 100).sets).toBe(0);
    // Fewer than a set, or nonsense: nothing.
    expect(setPlan(0, 5, 0, 0, 2000).sets).toBe(0);
    expect(setPlan(0, Number.NaN, 0, 0, 2000).sets).toBe(0);
    expect(setPlan(-1, 12, 0, 0, 2000).sets).toBe(0);
});

test('piecePlan crafts single black dragonhide vambraces from 1 hide or leather at Crafting 79', () => {
    expect(piecePlan('vambraces', 0, 3, 0, 0, 200)).toEqual({ count: 3, tan: 3, thread: 2, coins: 3 * TAN_COST + SHOP_COINS });
    expect(piecePlan('vambraces', 2, 1, 2, 2, 200)).toEqual({ count: 2, tan: 0, thread: 0, coins: 0 });
    expect(piecePlan('vambraces', 0, 3, 0, 0, 120).count).toBe(1);
});

test('a missing needle keeps the shop coins out of the tanning budget', () => {
    // 6 hides and 10 thread: 120 coins tan one set, but a needle buy needs the shop coins too.
    expect(setPlan(0, 6, 0, 10, 120)).toEqual({ sets: 1, tan: 6, thread: 0, coins: 6 * TAN_COST });
    expect(setPlan(0, 6, 0, 10, 120, true).sets).toBe(0);
    expect(setPlan(0, 6, 0, 10, 6 * TAN_COST + SHOP_COINS, true)).toEqual({ sets: 1, tan: 6, thread: 0, coins: 6 * TAN_COST + SHOP_COINS });
});

test('runBlackDhideSetsCli batches pack deposits/tan withdrawals, skips fixed close waits, and keeps bank open into crafting', async () => {
    let tick = 0;
    let generation = 1;
    let open = false;
    let shopOpen = false;
    let tanInterfaceOpen = false;
    let craftInterfaceOpen = false;
    let pendingCraft = false;
    let ended: { ok: boolean; detail: string } | undefined;
    const bank = new Map<number, number>([
        [1747, 2], // Black dragonhide
        [995, 200], // Coins
    ]);
    const inv = new Map<number, number>([
        [1351, 1], // Bronze axe (unrelated leftover)
        [590, 1],  // Tinderbox (unrelated leftover)
    ]);
    let craftingXp = 2_000_000;
    const ops: string[] = [];
    const directActs: any[][] = [];
    const itemName = (id: number) =>
        id === 1747 ? 'Black dragonhide'
            : id === 2509 ? 'Black dragon leather'
                : id === 995 ? 'Coins'
                    : id === 1733 ? 'Needle'
                        : id === 1734 ? 'Thread'
                            : id === 2491 ? "Black d'hide vamb"
                                : `Item ${id}`;
    const mkRows = (m: Map<number, number>) =>
        [...m.entries()].map(([id, count], slot) => ({ id, count, slot, name: itemName(id) })).filter(r => r.count > 0);
    const moveToBank = (id: number, n: number) => {
        const have = inv.get(id) ?? 0;
        const take = n < 0 ? have : Math.min(have, n);
        if (take <= 0) return;
        inv.set(id, have - take);
        bank.set(id, (bank.get(id) ?? 0) + take);
        generation++;
    };
    const moveFromBank = (id: number, n: number) => {
        const stored = bank.get(id) ?? 0;
        const take = Math.min(stored, n);
        if (take <= 0) return;
        bank.set(id, stored - take);
        inv.set(id, (inv.get(id) ?? 0) + take);
        generation++;
    };
    const state = () => ({
        player: { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
        bank: { isOpen: open, noteMode: false, items: open ? mkRows(bank) : [] },
        shop: { isOpen: shopOpen, items: shopOpen ? [{ id: 1733, name: 'Needle', count: 10 }, { id: 1734, name: 'Thread', count: 100 }] : [] },
        inventory: mkRows(inv),
        equipment: [],
        skills: [{ name: 'Crafting', level: 79, baseLevel: 79, experience: craftingXp }],
        nearbyNpcs: shopOpen ? [] : [{ id: 2824, name: 'Tanner', index: 7, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
        interface: { isOpen: tanInterfaceOpen || craftInterfaceOpen, interfaceId: tanInterfaceOpen ? 14670 : craftInterfaceOpen ? 8880 : -1 },
        dialog: { isOpen: false, options: [] },
        gameMessages: [],
    });
    const s: any = {
        name: 'dhide-fixture',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: () => () => {},
        bankObservation: () => (open ? { generation, at: tick, items: mkRows(bank) } : null),
        client: { executeBotAction: async () => {}, collectBotState: () => ({}) },
        direct: async (act: any) => {
            directActs.push([act]);
            if (act.type === 'bankDeposit') {
                const row = mkRows(inv).find(r => r.slot === act.slot);
                if (row) moveToBank(row.id, act.amount ?? -1);
                tick++;
            } else if (act.type === 'bankWithdraw') {
                const row = mkRows(bank).find(r => r.slot === act.slot);
                if (row) moveFromBank(row.id, act.amount ?? 1);
                tick++;
            } else if (act.type === 'useItemOnItem') {
                open = false;
                craftInterfaceOpen = true;
                tick++;
            } else if (act.type === 'clickComponent') {
                if (craftInterfaceOpen) {
                    craftInterfaceOpen = false;
                    pendingCraft = true;
                }
                tick++;
            } else if (act.type === 'depositAll' || act.type === 'depositItem') {
                moveToBank(act.itemId ?? act.id ?? 0, -1);
            } else if (act.type === 'withdrawItem') {
                moveFromBank(act.itemId ?? act.id ?? 0, act.amount ?? 1);
            }
        },
        sdk: {
            getState: state,
            getInventory: () => mkRows(inv),
            getEquipment: () => [],
            getSkill: (n: string) => (n === 'Crafting' ? { level: 79, baseLevel: 79, experience: craftingXp } : { level: 99, baseLevel: 99, experience: 0 }),
            getSkillXp: (n: string) => (n === 'Crafting' ? craftingXp : 0),
            getDialog: () => ({ isOpen: false, options: [] }),
            getInterface: () => ({ isOpen: false, interfaceId: -1 }),
            sendTalkToNpc: async () => ({ success: true }),
            sendInteractNpc: async () => {
                tanInterfaceOpen = true;
                return { success: true };
            },
            sendInteractLoc: async () => ({ success: true }),
            sendUseItemOnItem: async () => {
                craftInterfaceOpen = true;
                return { success: true };
            },
            sendDropItem: async () => ({ success: true }),
            sendClickComponent: async () => {
                if (tanInterfaceOpen) {
                    const hides = inv.get(1747) ?? 0;
                    if (hides > 0) {
                        inv.delete(1747);
                        inv.set(2509, (inv.get(2509) ?? 0) + hides);
                        inv.set(995, Math.max(0, (inv.get(995) ?? 0) - hides * 20));
                    }
                    tanInterfaceOpen = false;
                } else if (craftInterfaceOpen) {
                    inv.set(2509, Math.max(0, (inv.get(2509) ?? 0) - 1));
                    inv.set(2491, (inv.get(2491) ?? 0) + 1);
                    craftingXp += 2150;
                    craftInterfaceOpen = false;
                }
                return { success: true };
            },
            sendClickDialog: async () => ({ success: true }),
        },
        bot: {
            openBank: async () => { ops.push('openBank'); open = true; generation++; return { success: true }; },
            closeBank: async () => { ops.push('closeBank'); open = false; tick++; return { success: true }; },
            depositItem: async (row: any, n: number) => { ops.push(`depositItem:${row.id}`); moveToBank(row.id, n); return { success: true }; },
            withdrawItem: async (row: any, n: number) => { ops.push(`withdrawItem:${row.id}:${n}`); moveFromBank(row.id, n); return { success: true }; },
            openShop: async () => { ops.push('openShop'); shopOpen = true; return { success: true }; },
            closeShop: async () => { ops.push('closeShop'); shopOpen = false; tick++; return { success: true }; },
            buyFromShop: async (re: RegExp, n: number) => {
                const id = re.test('needle') ? 1733 : 1734;
                inv.set(id, (inv.get(id) ?? 0) + n);
                inv.set(995, Math.max(0, (inv.get(995) ?? 0) - n));
                return { success: true };
            },
        },
    };
    const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => {
        ops.push(`waitTicks:${n}`);
        if (pendingCraft) {
            inv.set(2509, Math.max(0, (inv.get(2509) ?? 0) - 1));
            inv.set(2491, (inv.get(2491) ?? 0) + 1);
            craftingXp += 2150;
            pendingCraft = false;
        }
        tick += n;
    });
    const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => pred(undefined as any));
    try {
        const q: any = {
            s,
            st: state,
            waitUntil: async (pred: () => boolean) => pred(),
            waitTicks: async (n: number) => { ops.push(`qWaitTicks:${n}`); tick += n; },
            milestone: (m: string) => ops.push(`milestone:${m}`),
            end: async (ok: boolean, detail: string) => { ended = { ok, detail }; },
            fail: async (msg: string) => { throw Error(msg); },
        };
        await runBlackDhideSetsCli('dhide-fixture', ['PIECE=vambraces', 'SETS=1'], {}, {
            openQuest: async () => q,
            walkTargetPersist: async () => { open = false; return { ok: true }; },
        });
        expect(ended?.ok).toBe(true);
        expect(ops.filter(o => o === 'waitTicks:2' || o.startsWith('qWaitTicks:'))).toEqual([]);
        expect(directActs.flat().some(a => a.type === 'bankWithdraw')).toBe(true);
        expect(directActs.flat().some(a => a.type === 'bankDeposit')).toBe(true);
        // Walk-close avoids blocking closeBank before walking to Tanner/Dommik and OpHeldU closes bank when crafting starts.
        const bankTransitions = ops.filter(o => o === 'openBank' || o === 'closeBank');
        expect(bankTransitions).toEqual([
            'openBank',
            'openBank',
            'openBank',
            'openBank', 'closeBank',
            'openBank', 'closeBank',
        ]);
    } finally {
        waitTicksSpy.mockRestore();
        waitUntilSpy.mockRestore();
    }
});

// A shop fixture: each NPC's shelf stock; buys move stock into the pack.
function craftShops(shelves: Record<string, { needle: number; thread: number }>, pack: { needle: number; thread: number }) {
    const inv = new Map<number, number>([[995, 100], [1733, pack.needle], [1734, pack.thread]]);
    const walks: string[] = [];
    let open: string | null = null;
    const s: any = {
        sdk: {
            getInventory: () => [...inv].filter(([, n]) => n > 0).map(([id, count], slot) => ({ id, count, slot, name: String(id) })),
            getState: () => ({ shop: { isOpen: open !== null } }),
        },
        bot: {
            openShop: async (re: RegExp) => {
                open = Object.keys(shelves).find(k => re.test(k)) ?? null;
                return open ? { success: true } : { success: false, message: 'no npc' };
            },
            buyFromShop: async (re: RegExp, n: number) => {
                const key = re.test('needle') ? 'needle' : 'thread';
                const shelf = shelves[open!]!;
                const got = Math.min(n, shelf[key]);
                shelf[key] -= got;
                const id = key === 'needle' ? 1733 : 1734;
                inv.set(id, (inv.get(id) ?? 0) + got);
                inv.set(995, (inv.get(995) ?? 0) - got);
                return { success: got > 0 };
            },
            closeShop: async () => { open = null; return { success: true }; },
        },
    };
    const go = async (_to: unknown, label: string) => { walks.push(label); };
    const waitFor = async (pred: () => boolean) => pred();
    return { s, go, waitFor, walks, inv };
}

test('buyNeedleAndThread buys thread at the Varrock fancy dress shop when Dommik\'s shelf is empty', async () => {
    const f = craftShops({ Dommik: { needle: 3, thread: 0 }, 'Fancy dress shop owner': { needle: 0, thread: 100 } }, { needle: 1, thread: 0 });
    const r = await buyNeedleAndThread(f.s, { needle: false, thread: 2 }, f.go, f.waitFor);
    expect(r.ok).toBe(true);
    expect(f.walks).toEqual(["Dommik's store", 'the Varrock fancy dress shop']);
    expect(f.inv.get(1734)).toBe(2);
});

test('buyNeedleAndThread stops at Dommik when it fills the order, and goes no further for a missing needle', async () => {
    const full = craftShops({ Dommik: { needle: 3, thread: 100 }, 'Fancy dress shop owner': { needle: 0, thread: 100 } }, { needle: 0, thread: 0 });
    expect((await buyNeedleAndThread(full.s, { needle: true, thread: 2 }, full.go, full.waitFor)).ok).toBe(true);
    expect(full.walks).toEqual(["Dommik's store"]);
    // No needle at Dommik: the fancy dress shop sells none, so the leg ends there.
    const noNeedle = craftShops({ Dommik: { needle: 0, thread: 0 }, 'Fancy dress shop owner': { needle: 0, thread: 100 } }, { needle: 0, thread: 0 });
    const r = await buyNeedleAndThread(noNeedle.s, { needle: true, thread: 2 }, noNeedle.go, noNeedle.waitFor);
    expect(r.ok).toBe(false);
    expect(noNeedle.walks).toEqual(["Dommik's store"]);
});
