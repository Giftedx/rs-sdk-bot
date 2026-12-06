import { expect, test } from 'bun:test';
import { isNoProgressFailure } from '../../practice/src/supervise';
import {
    cookedFoodPattern,
    cookLevelRefusal,
    cookLevelShortfall,
    foodDepositPattern,
    foodNames,
    foodRule,
    pickCatherbyBankerNpc,
    rawFoodPattern,
    resolveCookFoodTiers,
    runCookFood,
} from '../src/bank-artisan/cooking';

const REFUSAL = 'You need a Cooking level of 40 to cook lobsters.';

// A Catherby range fixture: three raw lobsters and a lobster pot in the pack. The server answers each cook with the
// level message box, as in the tick record of the Cooking 30 account that looped for 14,882 ticks.
function cookFixture(cooking: number) {
    let tick = 0;
    let sends = 0;
    const listeners = new Set<() => void>();
    const inventory = [
        ...[0, 1, 2].map(slot => ({ slot, id: 377, name: 'Raw lobster', count: 1 })),
        { slot: 3, id: 301, name: 'Lobster pot', count: 1 },
    ];
    let dialog: { isOpen: boolean; text?: string; options: []; isWaiting: boolean } = { isOpen: false, options: [], isWaiting: false };
    const state = () => ({ player: { worldX: 2816, worldZ: 3444, level: 0 }, inventory, dialog, gameMessages: [] });
    const s: any = {
        name: 'Fixture',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: state,
            getSkill: (name: string) => (name === 'Cooking' ? { level: cooking, baseLevel: cooking } : undefined),
            getInventory: () => inventory,
            getDialog: () => dialog,
            findNearbyLoc: () => ({ id: 2728, x: 2817, z: 3444 }),
            sendUseItemOnLoc: async () => { sends++; dialog = { isOpen: true, text: REFUSAL, options: [], isWaiting: false }; return { success: true }; },
        },
        bot: {},
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    return { s, sends: () => sends, stop: () => clearInterval(timer) };
}

test('food levels come from the server cook rows', () => {
    // vendor/rs-sdk/server/content/scripts/skill_cooking/configs/cooking_source/cooking_generic.dbrow data=levelrequired
    expect(Object.fromEntries(['trout', 'salmon', 'lobster', 'swordfish', 'shark'].map(f => [f, foodRule(f).level])))
        .toEqual({ trout: 15, salmon: 25, lobster: 40, swordfish: 45, shark: 80 });
    expect(foodRule('lobster')).toMatchObject({ rawId: 377, cookedId: 379 });
    expect(cookLevelShortfall('lobster', 40)).toBeNull();
    expect(cookLevelShortfall('lobster', 30)).toBe('no cooking progress: Cooking 30 is below level 40 for lobster');
});

test('a Cooking 30 account ends a lobster cook at once with a no-progress fail line', async () => {
    const f = cookFixture(30);
    try {
        const r = await runCookFood(f.s, 'lobster', 500);
        expect(r.ok).toBe(false);
        expect(r.failure).toBe('no cooking progress: Cooking 30 is below level 40 for lobster');
        expect(f.sends()).toBe(0);
        expect(r.ticks).toBeLessThan(5);
        expect(isNoProgressFailure(`RESULT fail ${r.summary}`)).toBe(true);
    } finally { f.stop(); }
});

test('the server level message during a cook ends the run after one use', async () => {
    const f = cookFixture(40);
    try {
        const r = await runCookFood(f.s, 'lobster', 500);
        expect(f.sends()).toBe(1);
        expect(r.ok).toBe(false);
        expect(r.total).toBe(0);
        expect(r.failure).toBe('no cooking progress: the server needs Cooking 40 for lobster and the account has 40');
        expect(isNoProgressFailure(`RESULT fail ${r.summary}`)).toBe(true);
    } finally { f.stop(); }
});

test('the level message counts only from an open dialog or a new game message', () => {
    expect(cookLevelRefusal({ dialog: { isOpen: true, text: REFUSAL } }, 10)).toBe(40);
    expect(cookLevelRefusal({ dialog: { isOpen: true, allComponents: [{ text: REFUSAL }] } }, 10)).toBe(40);
    expect(cookLevelRefusal({ dialog: { isOpen: false, text: REFUSAL } }, 10)).toBeNull();
    expect(cookLevelRefusal({ gameMessages: [{ text: REFUSAL, tick: 9 }] }, 10)).toBeNull();
    expect(cookLevelRefusal({ gameMessages: [{ text: REFUSAL, tick: 10 }] }, 10)).toBe(40);
    expect(cookLevelRefusal({ dialog: { isOpen: true, text: 'You cook the lobster.' } }, 10)).toBeNull();
});

test('a lobster pot is neither cooked food nor deposited with it', () => {
    expect(cookedFoodPattern('lobster').test('Lobster')).toBe(true);
    expect(cookedFoodPattern('lobster').test('Lobster pot')).toBe(false);
    const deposit = foodDepositPattern('lobster');
    expect(['Lobster', 'Burnt lobster', 'Burnt fish'].every(n => deposit.test(n))).toBe(true);
    expect(['Lobster pot', 'Raw lobster'].some(n => deposit.test(n))).toBe(false);
});

test('food patterns use the item names of the server row, not the food word', () => {
    expect(foodNames('shrimp')).toEqual({ raw: 'Raw shrimps', cooked: 'Shrimps' });
    expect(rawFoodPattern('shrimp').test('Raw shrimps')).toBe(true);
    expect(cookedFoodPattern('shrimp').test('Shrimps')).toBe(true);
    expect(foodDepositPattern('shrimp').test('Shrimps')).toBe(true);
    expect(foodNames('chicken')).toEqual({ raw: 'Raw chicken', cooked: 'Cooked chicken' });
    expect(cookedFoodPattern('chicken').test('Cooked chicken')).toBe(true);
    expect(rawFoodPattern('lobster').test('Raw lobster')).toBe(true);
    expect(rawFoodPattern('lobster').test('Lobster pot')).toBe(false);
});

test('cooked food still in the pack at the stop counts once', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const inventory: { slot: number; id: number; name: string; count: number }[] = [
        { slot: 0, id: 377, name: 'Raw lobster', count: 1 },
        { slot: 1, id: 377, name: 'Raw lobster', count: 1 },
    ];
    const dialog = { isOpen: false, options: [], isWaiting: false };
    const s: any = {
        name: 'Fixture',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({ player: { worldX: 2816, worldZ: 3444, level: 0 }, inventory, dialog, gameMessages: [] }),
            getSkill: (name: string) => (name === 'Cooking' ? { level: 40, baseLevel: 40 } : undefined),
            getInventory: () => inventory,
            getDialog: () => dialog,
            findNearbyLoc: () => ({ id: 2728, x: 2817, z: 3444 }),
            sendUseItemOnLoc: async (slot: number) => {
                const item = inventory.find(i => i.slot === slot)!;
                Object.assign(item, { id: 379, name: 'Lobster' });
                return { success: true };
            },
        },
        bot: {},
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const stop = () => inventory.some(i => i.name === 'Lobster');
        const r = await runCookFood(s, 'lobster', 500, stop);
        expect(r.cookedTotal).toBe(1);
        expect(r.total).toBe(1);
    } finally { clearInterval(timer); }
});

test('runCookFood opens eastern Catherby booth (2811,3442), walk-closes bank, clicks reachable range directly without sendCloseModal, and fast-deposits', async () => {
    const { cookSharks } = await import('../src/bank-artisan/cooking');
    let tick = 0;
    const listeners = new Set<() => void>();
    const player = { worldX: 2816, worldZ: 3443, level: 0 };
    const inventory: { slot: number; id: number; name: string; count: number }[] = [];
    const bankItems: { slot: number; id: number; name: string; count: number }[] = [
        { slot: 0, id: 335, name: 'Raw trout', count: 2 },
    ];
    let bankOpen = false;
    let openBankFallbackCalls = 0;
    let closeInterfaceCalls = 0;
    let closeModalCalls = 0;
    const locClicks: { x: number; z: number; id: number; op: number }[] = [];
    const directActions: any[] = [];
    const rangeUses: { slot: number; x: number; z: number; id: number }[] = [];

    const booths = [
        { id: 2213, name: 'Bank booth', x: 2807, z: 3442, distance: 9, reachable: true, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
        { id: 2213, name: 'Bank booth', x: 2811, z: 3442, distance: 5, reachable: true, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
    ];
    const rangeLoc = { id: 2728, name: 'Range', x: 2817, z: 3444, distance: 6, reachable: true, optionsWithIndex: [] };

    const s: any = {
        name: 'FastCookFixture',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        client: { collectBotState: () => ({}) },
        direct: async (a: any) => {
            directActions.push(a);
            if (a.type === 'bankWithdraw') {
                const row = bankItems.find(b => b.slot === a.slot);
                if (row && row.count > 0) {
                    const take = a.amount === -1 ? Math.min(row.count, 28 - inventory.length) : Math.min(row.count, a.amount);
                    row.count -= take;
                    for (let i = 0; i < take; i++) inventory.push({ slot: inventory.length, id: row.id, name: row.name, count: 1 });
                }
            } else if (a.type === 'bankDeposit') {
                const item = inventory.find(i => i.slot === a.slot);
                if (item) {
                    const id = item.id;
                    for (let i = inventory.length - 1; i >= 0; i--) {
                        if (inventory[i]!.id === id) inventory.splice(i, 1);
                    }
                }
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player,
                inventory,
                bank: { isOpen: bankOpen, items: bankOpen ? bankItems.filter(b => b.count > 0) : [] },
                dialog: { isOpen: false, options: [], isWaiting: false },
                interface: { isOpen: false },
                nearbyLocs: [...booths, rangeLoc],
                gameMessages: [],
            }),
            getSkill: (name: string) => (name === 'Cooking' ? { level: 99, baseLevel: 99 } : undefined),
            getInventory: () => inventory,
            getDialog: () => ({ isOpen: false, options: [], isWaiting: false }),
            findNearbyLoc: () => rangeLoc,
            sendCloseModal: async () => { closeModalCalls++; return { success: true }; },
            sendInteractLoc: async (x: number, z: number, id: number, op: number) => {
                locClicks.push({ x, z, id, op });
                player.worldX = x;
                player.worldZ = z - 1;
                bankOpen = true;
                return { success: true };
            },
            sendUseItemOnLoc: async (slot: number, x: number, z: number, id: number) => {
                // MoveClickHandler/OpLocUHandler closes bank on server synchronously.
                bankOpen = false;
                player.worldX = 2816;
                player.worldZ = 3443;
                rangeUses.push({ slot, x, z, id });
                const item = inventory.find(i => i.slot === slot);
                if (item) Object.assign(item, { id: 333, name: 'Trout' });
                return { success: true };
            },
        },
        bot: {
            openBank: async () => { openBankFallbackCalls++; bankOpen = true; return { success: true }; },
            closeInterface: async () => { closeInterfaceCalls++; bankOpen = false; return { success: true }; },
            depositItem: async () => ({ success: true }),
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const r = await runCookFood(s, 'trout', 500, () => false, 2);
        expect(r.ok).toBe(true);
        expect(r.cookedTotal).toBe(2);
        // Opened easternmost booth (2811, 3442) directly with Use-quickly (op 2), never fell back to bot.openBank().
        expect(openBankFallbackCalls).toBe(0);
        expect(locClicks.length).toBeGreaterThanOrEqual(2);
        expect(locClicks.every(c => c.x === 2811 && c.z === 3442 && c.op === 2)).toBe(true);
        // Never called sendCloseModal before cooking; only closed interface on final exit (not between bank and range).
        expect(closeModalCalls).toBe(0);
        expect(closeInterfaceCalls).toBe(1);
        expect(rangeUses).toHaveLength(2);
        expect(directActions.some(a => a.type === 'bankDeposit')).toBe(true);

        // cookSharks also skips sendCloseModal and waits for rawCount < last despite an open level-up dialog.
        const sharkInv: { slot: number; id: number; name: string; count: number }[] = [
            { slot: 0, id: 383, name: 'Raw shark', count: 1 },
        ];
        let sharkCloseCalls = 0;
        let sharkUses = 0;
        let sharkDialogOpen = true;
        const sharkSession: any = {
            name: 'SharkCookFixture',
            tick: () => tick,
            onTick: s.onTick,
            sdk: {
                getState: () => ({
                    player: { worldX: 2816, worldZ: 3443, level: 0 },
                    inventory: sharkInv,
                    dialog: { isOpen: sharkDialogOpen, options: [], isWaiting: false },
                    nearbyLocs: [rangeLoc],
                }),
                getInventory: () => sharkInv,
                getSkill: (name: string) => (name === 'Cooking' ? { level: 99, baseLevel: 99 } : undefined),
                sendCloseModal: async () => { sharkCloseCalls++; return { success: true }; },
                sendUseItemOnLoc: async (slot: number) => {
                    sharkUses++;
                    const target = sharkInv.find(i => i.slot === slot)!;
                    const finishAt = tick + 2;
                    const off = sharkSession.onTick(() => {
                        if (tick >= finishAt) {
                            Object.assign(target, { id: 385, name: 'Shark' });
                            sharkDialogOpen = false;
                            off();
                        }
                    });
                    return { success: true };
                },
            },
        };
        const sr = await cookSharks(sharkSession, () => false);
        expect(sr).toEqual({ raw: 1, cooked: 1, burnt: 0 });
        expect(sharkCloseCalls).toBe(0);
        expect(sharkUses).toBe(1);
    } finally { clearInterval(timer); }
});

test('resolveCookFoodTiers expands shilo/auto/comma lists cleanly', () => {
    expect(resolveCookFoodTiers('shilo')).toEqual(['trout', 'salmon']);
    expect(resolveCookFoodTiers('trout, salmon, trout')).toEqual(['trout', 'salmon']);
    expect(resolveCookFoodTiers('auto')).toEqual(['trout', 'salmon', 'tuna', 'lobster', 'swordfish', 'shark']);
});

test('pickCatherbyBankerNpc selects reachable front-row bankers (z <= 3443) and ignores z=3444', () => {
    const s: any = {
        sdk: {
            getState: () => ({
                player: { worldX: 2809, worldZ: 3441, level: 0 },
                nearbyNpcs: [
                    { index: 1, id: 494, name: 'Banker', x: 2808, z: 3444, distance: 3, reachable: false, optionsWithIndex: [{ opIndex: 3, text: 'Bank' }] },
                    { index: 2, id: 494, name: 'Banker', x: 2809, z: 3443, distance: 2, reachable: false, optionsWithIndex: [{ opIndex: 3, text: 'Bank' }] },
                ],
            }),
        },
    };
    const picked = pickCatherbyBankerNpc(s);
    expect(picked?.npc.index).toBe(2);
    expect(picked?.op.opIndex).toBe(3);

    // When only back-row z=3444 bankers exist, pickCatherbyBankerNpc returns undefined.
    const backOnly: any = {
        sdk: {
            getState: () => ({
                player: { worldX: 2809, worldZ: 3441, level: 0 },
                nearbyNpcs: [
                    { index: 1, id: 494, name: 'Banker', x: 2808, z: 3444, distance: 3, reachable: false, optionsWithIndex: [{ opIndex: 3, text: 'Bank' }] },
                ],
            }),
        },
    };
    expect(pickCatherbyBankerNpc(backOnly)).toBeUndefined();
});

test('runCookFood cooks multi-tier shilo trout->salmon via Catherby banker apnpc3 + 5/t turnaround to targetLevel', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const player = { worldX: 2809, worldZ: 3441, level: 0 };
    const inventory: Array<{ slot: number; id: number; name: string; count: number }> = [
        { slot: 0, id: 333, name: 'Trout', count: 1 },
    ];
    let bankOpen = false;
    let bankGen = 0;
    const bankItems = [
        { slot: 0, id: 335, name: 'Raw trout', count: 2 },
        { slot: 1, id: 331, name: 'Raw salmon', count: 2 },
    ];
    let cookingLevel = 98;
    const npcInteracts: Array<{ npcIndex: number; optionIndex: number }> = [];
    const batchActions: any[] = [];
    const bankerNpc = { index: 7, id: 494, name: 'Banker', x: 2809, z: 3443, distance: 2, reachable: false, optionsWithIndex: [{ opIndex: 3, text: 'Bank' }] };
    const rangeLoc = { id: 2728, name: 'Range', x: 2817, z: 3444, distance: 6, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Cook' }] };
    const applyBankOp = (a: any) => {
        batchActions.push(a);
        if (a.type === 'bankDeposit') {
            const targetItem = a.slot !== undefined ? inventory.find(i => i.slot === a.slot) : undefined;
            const depositId = (a.itemId as number | undefined) ?? targetItem?.id;
            for (let i = inventory.length - 1; i >= 0; i--) {
                if (inventory[i]!.id === depositId) {
                    const row = bankItems.find(b => b.id === depositId);
                    if (row) row.count += inventory[i]!.count;
                    else bankItems.push({ slot: bankItems.length, id: inventory[i]!.id, name: inventory[i]!.name, count: inventory[i]!.count });
                    inventory.splice(i, 1);
                }
            }
            bankGen++;
        } else if (a.type === 'bankWithdraw') {
            const row = a.slot !== undefined ? bankItems.find(b => b.slot === a.slot) : bankItems.find(b => b.id === a.itemId);
            if (row && row.count > 0) {
                const take = Math.min(row.count, a.amount < 0 ? 28 - inventory.length : a.amount);
                row.count -= take;
                for (let n = 0; n < take && inventory.length < 28; n++) {
                    const slot = Array.from({ length: 28 }, (_, k) => k).find(k => !inventory.some(r => r.slot === k))!;
                    inventory.push({ slot, id: row.id, name: row.name, count: 1 });
                }
                bankGen++;
            }
        }
    };
    const s: any = {
        name: 'ShiloCookFixture',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        bankObservation: () => (bankOpen ? { generation: bankGen, items: bankItems.filter(b => b.count > 0) } : undefined),
        direct: async (action: any) => {
            if (action.type === 'interactNpc') {
                npcInteracts.push({ npcIndex: action.npcIndex, optionIndex: action.optionIndex });
                bankOpen = true;
                bankGen++;
                return { success: true };
            }
            if (action.type === 'bankBatch') {
                for (const sub of action.actions ?? []) applyBankOp(sub);
                return { success: true };
            }
            applyBankOp(action);
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player,
                inventory,
                bank: { isOpen: bankOpen, items: bankOpen ? bankItems.filter(b => b.count > 0) : [] },
                dialog: { isOpen: false, options: [], isWaiting: false },
                interface: { isOpen: bankOpen },
                nearbyNpcs: [bankerNpc],
                nearbyLocs: [rangeLoc],
                gameMessages: [],
            }),
            getSkill: (name: string) => (name === 'Cooking' ? { level: cookingLevel, baseLevel: cookingLevel } : undefined),
            getInventory: () => inventory,
            getDialog: () => ({ isOpen: false, options: [], isWaiting: false }),
            findNearbyLoc: () => rangeLoc,
            sendUseItemOnLoc: async (slot: number) => {
                bankOpen = false;
                player.worldX = 2816;
                player.worldZ = 3443;
                const item = inventory.find(i => i.slot === slot);
                if (item) {
                    if (item.id === 335) Object.assign(item, { id: 333, name: 'Trout' });
                    else if (item.id === 331) Object.assign(item, { id: 329, name: 'Salmon' });
                }
                // Hit Cooking 99 after cooking all 4 fish (2 trout + 2 salmon).
                const cookedInInv = inventory.filter(i => i.id === 333 || i.id === 329).length;
                if (cookedInInv >= 4) cookingLevel = 99;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => ({ success: false }),
            closeInterface: async () => { bankOpen = false; return { success: true }; },
            depositItem: async () => ({ success: false }),
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const res = await runCookFood(s, 'shilo', 500, () => false, Infinity, { targetLevel: 99 });
        expect(res.ok).toBe(true);
        expect(res.cookedTotal).toBe(4);
        // Opened Catherby banker NPC via apnpc3 (optionIndex 3).
        expect(npcInteracts.some(c => c.npcIndex === bankerNpc.index && c.optionIndex === 3)).toBe(true);
        // Deposited cooked fish back to bank cleanly before stopping at targetLevel 99.
        expect(bankItems.find(b => b.id === 333)?.count).toBeGreaterThanOrEqual(3);
        expect(bankItems.find(b => b.id === 329)?.count).toBe(2);
    } finally {
        clearInterval(timer);
    }
});
