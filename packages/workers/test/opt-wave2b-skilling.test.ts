import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'bun:test';
import { componentId } from '../../core/src/logout';
import {
    CHARGE_RUNES,
    inventoryRecipes,
    runCookFood,
    runInventoryBank,
    runMagicCharge,
    runSmeltBatch,
} from '../src/bank-artisan';
import { runFeathers } from '../src/gather';
import {
    carrierAltar,
    MEMBERS_CARRIER_ALTARS,
    membersCarrierAltar,
    RING_OF_DUELING_IDS,
    CASTLE_WARS_BANK,
} from '../src/runecraft';
import { FLETCHING_DART_TIERS, OBJ_FEATHER, pickNextFletchDartTier } from '../../../scripts/fletching-specialist';
import { MEMBERS_RC_ALTARS } from '../../../scripts/runecraft-specialist';
import { xpForLevel } from '../../planner/src/curve';

test('OPT-016 cooking deposits clutter items before withdrawing up to 28 raw food', async () => {
    const deposited: { id: number; amount: number }[] = [];
    const withdrawn: { id: number; amount: number }[] = [];
    let inv = [
        { slot: 0, id: 1511, name: 'Logs', count: 1 },
        { slot: 1, id: 1265, name: 'Bronze pickaxe', count: 1 },
    ];
    let bankItems = [
        { id: 317, name: 'Raw shrimps', count: 30 },
    ];
    let tick = 0;
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'CookClutter',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => ({ items: bankItems }),
        sdk: {
            getState: () => ({
                player: { worldX: 2809, worldZ: 3441, level: 0 },
                inventory: inv,
                bank: { isOpen: false, items: bankItems },
                dialog: { isOpen: false, options: [], isWaiting: false },
                gameMessages: [],
            }),
            getSkill: (name: string) => (name === 'Cooking' ? { level: 1, baseLevel: 1 } : undefined),
            getSkillXp: () => 0,
            getInventory: () => inv,
            getDialog: () => ({ isOpen: false, options: [], isWaiting: false }),
            findNearbyLoc: () => ({ id: 2728, x: 2817, z: 3444, optionsWithIndex: [{ opIndex: 1, text: 'Cook' }] }),
            sendUseItemOnLoc: async () => {
                return { success: false };
            },
        },
        bot: {
            openBank: async () => ({ success: true }),
            closeBank: async () => ({ success: true }),
            closeInterface: async () => ({ success: true }),
            dismissBlockingUI: async () => ({ success: true }),
            depositItem: async (item: { id: number }, amount: number) => {
                deposited.push({ id: item.id, amount });
                inv = inv.filter(i => i.id !== item.id);
                return { success: true };
            },
            withdrawItem: async (itemOrPattern: { id: number; name: string } | RegExp, amount: number) => {
                const resolved =
                    itemOrPattern instanceof RegExp
                        ? bankItems.find(b => itemOrPattern.test(b.name))!
                        : itemOrPattern;
                withdrawn.push({ id: resolved.id, amount });
                for (let k = 0; k < amount; k++) inv.push({ slot: inv.length, id: resolved.id, name: resolved.name, count: 1 });
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        await runCookFood(s, 'shrimp', 5, () => tick >= 2 || withdrawn.length > 0, 28);
    } finally {
        clearInterval(timer);
    }
    expect(deposited.map(d => d.id)).toEqual([1511, 1265]);
    expect(withdrawn[0]).toEqual({ id: 317, amount: 28 });
});

test('OPT-016 crafting/inventory withdraws full leather batch (14-27) instead of 1/trip even when r.menu is set', async () => {
    const withdrawn: number[] = [];
    const clicked: number[] = [];
    const leatherGloves = inventoryRecipes().find(r => r.name.startsWith('leather:') && r.menu)!;
    expect(leatherGloves.menu).toBeTruthy();
    let inv: { slot: number; id: number; name: string; count: number }[] = [
        { slot: 0, id: 1733, name: 'Needle', count: 1 },
        { slot: 1, id: 1734, name: 'Thread', count: 50 },
    ];
    let bankOpen = false;
    let interfaceOpen = false;
    let generation = 1;
    let tick = 0;
    let craftXp = 0;
    const listeners = new Set<() => void>();
    const bankItems = [{ slot: 0, id: 1741, name: 'Leather', count: 100 }];
    const s: any = {
        name: 'CraftLeatherBatch',
        tick: () => tick,
        ended: new Promise(() => {}),
        directBurst: true,
        client: { selfSlot: 1, executeBotAction: () => ({ success: true }) },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => (bankOpen ? { generation, at: Date.now(), items: bankItems.map(i => ({ ...i })) } : null),
        sdk: {
            getState: () => ({
                player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0 },
                inventory: inv,
                equipment: [],
                bank: { isOpen: bankOpen, items: bankItems },
                dialog: { isOpen: false, options: [], isWaiting: false },
                interface: { isOpen: interfaceOpen, interfaceId: 2311 },
                modalOpen: interfaceOpen,
                gameMessages: [],
            }),
            getSkill: (name: string) =>
                name === 'Hitpoints'
                    ? { level: 30, baseLevel: 30 }
                    : name === 'Crafting'
                      ? { level: 1, baseLevel: 1 }
                      : undefined,
            getSkillXp: () => craftXp,
            getInventory: () => inv,
            getEquipment: () => [],
            getDialog: () => ({ isOpen: false, options: [], isWaiting: false }),
            sendUseItemOnItem: async () => { interfaceOpen = true; return { success: true }; },
            sendClickComponent: async (comp: number) => {
                clicked.push(comp);
                interfaceOpen = false;
                for (const item of inv) {
                    if (item.id === 1741) {
                        item.id = leatherGloves.product;
                        item.name = 'Leather gloves';
                        craftXp += 345;
                    }
                }
                return { success: true };
            },
        },
        direct: async (act: any) => {
            if (act.type === 'bankWithdraw') {
                const n = act.amount === -1 ? bankItems[0]!.count : act.amount;
                let added = 0;
                for (let k = 0; k < n && inv.length < 28 && bankItems[0]!.count > 0; k++) {
                    bankItems[0]!.count--;
                    inv.push({ slot: inv.length, id: 1741, name: 'Leather', count: 1 });
                    added++;
                }
                withdrawn.push(added);
                generation++;
            } else if (act.type === 'closeModal') {
                bankOpen = false;
                interfaceOpen = false;
            } else if (act.type === 'useItemOnItem') {
                interfaceOpen = true;
            } else if (act.type === 'clickComponent') {
                clicked.push(act.componentId);
                interfaceOpen = false;
                for (const item of inv) {
                    if (item.id === 1741) {
                        item.id = leatherGloves.product;
                        item.name = 'Leather gloves';
                        craftXp += 345;
                    }
                }
            }
            return { success: true };
        },
        bot: {
            openBank: async () => { bankOpen = true; generation++; return { success: true }; },
            closeBank: async () => { bankOpen = false; return { success: true }; },
            closeInterface: async () => { bankOpen = false; return { success: true }; },
            dismissBlockingUI: async () => ({ success: true }),
            withdrawItem: async (_item: unknown, amount: number) => {
                withdrawn.push(amount);
                for (let k = 0; k < amount; k++) inv.push({ slot: inv.length, id: 1741, name: 'Leather', count: 1 });
                generation++;
                return { success: true };
            },
            depositItem: async () => ({ success: true }),
            useItemOnItem: async () => ({ success: true }),
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        await runInventoryBank(s, leatherGloves, { maximum: 26, cap: 30, reserve: 0, stop: () => clicked.length > 0 || tick >= 20 });
    } finally {
        clearInterval(timer);
    }
    const totalWithdrawn = withdrawn.reduce((a, b) => a + b, 0);
    expect(totalWithdrawn).toBe(26);
    expect(clicked.length).toBeGreaterThanOrEqual(1);
});

test('OPT-016 smithing/smelt opens smelting menu (oploc2) and clicks Smelt-10 when batch >= 10', async () => {
    let op2Calls = 0;
    const clicked: number[] = [];
    let tick = 0;
    let generation = 1;
    const listeners = new Set<() => void>();
    const player = { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0 };
    const bank = [
        { id: 438, name: 'Tin ore', count: 10 },
        { id: 436, name: 'Copper ore', count: 10 },
    ];
    let inv: { slot: number; id: number; name: string; count: number }[] = [];
    let bankOpen = false;
    let interfaceOpen = false;
    let xp = 0;
    let smeltTicksLeft = 0;
    const s: any = {
        name: 'SmeltBatch',
        tick: () => tick,
        ended: new Promise(() => {}),
        client: { selfSlot: 1, executeBotAction: () => ({ success: true }) },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => (bankOpen ? { generation, at: Date.now(), items: bank.map(i => ({ ...i })) } : null),
        sdk: {
            getState: () => ({
                player,
                inventory: inv,
                equipment: [],
                bank: { isOpen: bankOpen, items: bank },
                skills: [
                    { name: 'Hitpoints', level: 30, baseLevel: 30 },
                    { name: 'Smithing', level: 1, baseLevel: 1, experience: xp },
                ],
                interface: { isOpen: interfaceOpen, interfaceId: 2400 },
                dialog: { isOpen: false, options: [], isWaiting: false },
                modalOpen: interfaceOpen,
                gameMessages: [],
            }),
            getSkill: (name: string) =>
                name === 'Hitpoints'
                    ? { level: 30, baseLevel: 30 }
                    : name === 'Smithing'
                      ? { level: 1, baseLevel: 1, experience: xp }
                      : undefined,
            getSkillXp: () => xp,
            getInventory: () => inv,
            getEquipment: () => [],
            getDialog: () => ({ isOpen: false, options: [], isWaiting: false }),
            findNearbyLoc: () => ({
                id: 2781,
                x: 3274,
                z: 3186,
                optionsWithIndex: [{ opIndex: 1, text: 'Use' }, { opIndex: 2, text: 'Smelt' }],
            }),
            sendInteractLoc: async (_x: number, _z: number, _id: number, op: number) => {
                if (op === 2) {
                    op2Calls++;
                    interfaceOpen = true;
                }
                return { success: true };
            },
            sendClickComponent: async (comp: number) => {
                clicked.push(comp);
                interfaceOpen = false;
                smeltTicksLeft = 10;
                return { success: true };
            },
            sendUseItemOnLoc: async () => ({ success: true }),
        },
        bot: {
            openBank: async () => { bankOpen = true; generation++; return { success: true }; },
            closeBank: async () => { bankOpen = false; return { success: true }; },
            depositItem: async (item: { id: number; name?: string }) => {
                const count = inv.filter(i => i.id === item.id).reduce((n, i) => n + i.count, 0);
                inv = inv.filter(i => i.id !== item.id);
                const row = bank.find(b => b.id === item.id);
                if (row) row.count += count;
                else bank.push({ id: item.id, name: item.name ?? 'Bronze bar', count });
                generation++;
                return { success: true };
            },
            withdrawItem: async (item: { id: number; name: string }, n: number) => {
                const row = bank.find(i => i.id === item.id)!;
                row.count -= n;
                for (let k = 0; k < n; k++) inv.push({ slot: inv.length, id: item.id, name: item.name, count: 1 });
                generation++;
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => {
        tick++;
        if (smeltTicksLeft > 0) {
            smeltTicksLeft--;
            const tinIdx = inv.findIndex(i => i.id === 438);
            const copIdx = inv.findIndex(i => i.id === 436);
            if (tinIdx >= 0 && copIdx >= 0) {
                inv.splice(Math.max(tinIdx, copIdx), 1);
                inv.splice(Math.min(tinIdx, copIdx), 1);
                inv.push({ slot: inv.length, id: 2349, name: 'Bronze bar', count: 1 });
                inv.forEach((v, idx) => { v.slot = idx; });
                xp += 156;
            }
        }
        for (const cb of [...listeners]) cb();
    }, 1);
    const prevMakeX = process.env.SMELT_MAKEX;
    process.env.SMELT_MAKEX = '1';
    try {
        const res = await runSmeltBatch(
            s,
            { bar: 'bronze', maximum: 10, cap: 50, reserve: 0, mode: 'exact' },
            { walk: async (x, z) => { player.worldX = x; player.worldZ = z; return true; } },
        );
        expect(res).toMatchObject({ ok: true, made: 10 });
    } finally {
        clearInterval(timer);
        if (prevMakeX === undefined) delete process.env.SMELT_MAKEX;
        else process.env.SMELT_MAKEX = prevMakeX;
    }
    expect(op2Calls).toBe(1);
    expect(clicked).toEqual([componentId('smelting:com_13')]);
});

test('OPT-016 foraging/feathers routes to Gerrant shop when holding >= 500 coins', async () => {
    const calls: string[] = [];
    let inv = [{ slot: 0, id: 995, name: 'Coins', count: 1000 }];
    let shopOpen = false;
    let tick = 0;
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'FeatherShop',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({
                player: { worldX: 3014, worldZ: 3224, level: 0 },
                inventory: inv,
                shop: {
                    isOpen: shopOpen,
                    shopItems: [{ slot: 0, id: 314, name: 'Feather', count: 100, buyPrice: 2 }],
                },
                dialog: { isOpen: false, options: [], isWaiting: false },
                gameMessages: [],
            }),
            getInventory: () => inv,
        },
        bot: {
            openShop: async (pattern: RegExp) => {
                calls.push(`openShop:${pattern.source}`);
                shopOpen = true;
                return { success: true };
            },
            closeShop: async () => { shopOpen = false; return { success: true }; },
        },
        direct: async (act: any) => {
            calls.push(`direct:${act.type}:${act.amount ?? ''}`);
            if (act.type === 'shopBuy') {
                const f = inv.find(i => i.id === 314);
                if (f) f.count += act.amount;
                else inv.push({ slot: 1, id: 314, name: 'Feather', count: act.amount });
                inv[0]!.count -= act.amount * 2;
            }
            return { success: true };
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const res = await runFeathers(s, { target: 25, ticks: 20 });
        expect(res.ok).toBe(true);
        expect(res.feathers).toBeGreaterThanOrEqual(25);
    } finally {
        clearInterval(timer);
    }
    expect(calls[0]).toContain('openShop:');
    expect(calls.some(c => c === 'direct:shopBuy:10')).toBe(true);
});

test('OPT-016 the Gerrant buyer keeps buying when the server shows each burst two ticks late (live latency)', async () => {
    // Live HaggisIron plan-46: Gerrant's shelf held 1,000 feathers and FEATHER_SHOP bought 50, one burst of five clicks.
    let inv: { slot: number; id: number; name: string; count: number }[] = [{ slot: 0, id: 995, name: 'Coins', count: 5000 }];
    let shelf = 1000;
    let shopOpen = false;
    let tick = 0;
    const pending: { at: number; amount: number }[] = [];
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'FeatherLag',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({
                player: { worldX: 3014, worldZ: 3224, level: 0 },
                inventory: inv,
                shop: { isOpen: shopOpen, shopItems: [{ slot: 0, id: 314, name: 'Feather', count: shelf, buyPrice: 2 }] },
                dialog: { isOpen: false, options: [], isWaiting: false },
                gameMessages: [],
            }),
            getInventory: () => inv,
        },
        bot: {
            openShop: async () => { shopOpen = true; return { success: true }; },
            closeShop: async () => { shopOpen = false; return { success: true }; },
        },
        direct: async (act: any) => {
            if (act.type === 'shopBuy') pending.push({ at: tick + 2, amount: act.amount });
            return { success: true };
        },
    };
    const land = () => {
        for (const p of pending.filter(p => p.at <= tick)) {
            pending.splice(pending.indexOf(p), 1);
            shelf -= p.amount;
            const f = inv.find(i => i.id === 314);
            if (f) f.count += p.amount;
            else inv = [...inv, { slot: 1, id: 314, name: 'Feather', count: p.amount }];
            inv[0]!.count -= p.amount * 2;
        }
    };
    const timer = setInterval(() => { tick++; land(); for (const cb of [...listeners]) cb(); }, 1);
    try {
        const res = await runFeathers(s, { target: 300, ticks: 200 });
        expect(res.ok).toBe(true);
        expect(res.feathers).toBeGreaterThanOrEqual(300);
        expect(res.kills).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('OPT-017 magic:charge casts 5 per tick via clickComponent and verifies Charge runes', async () => {
    expect(CHARGE_RUNES).toEqual({ 554: 3, 565: 3, 556: 3 });
    let inv = [
        { slot: 0, id: 554, name: 'Fire rune', count: 30 },
        { slot: 1, id: 565, name: 'Blood rune', count: 30 },
        { slot: 2, id: 556, name: 'Air rune', count: 30 },
    ];
    let xp = xpForLevel(80);
    let clicks = 0;
    let tick = 0;
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'ChargeMage',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({ player: { worldX: 3094, worldZ: 3491, level: 0 }, inventory: inv, equipment: [], gameMessages: [] }),
            getSkill: (name: string) =>
                name === 'Hitpoints'
                    ? { level: 99, baseLevel: 99 }
                    : name === 'Magic'
                      ? { level: 80, baseLevel: 80 }
                      : undefined,
            getSkillXp: () => xp,
            getInventory: () => inv,
        },
        direct: async (act: any) => {
            if (act.type === 'clickComponent' && act.componentId === componentId('magic:charge')) {
                clicks++;
                inv[0]!.count -= 3;
                inv[1]!.count -= 3;
                inv[2]!.count -= 3;
                xp += 4500;
            }
            return { success: true };
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const res = await runMagicCharge(s, { count: 10, cap: 20, members: true });
        expect(res.ok).toBe(true);
        expect(res.casts).toBe(10);
        expect(res.magicXp).toBe(45000);
        expect(clicks).toBe(10);
    } finally {
        clearInterval(timer);
    }
});

test('OPT-017/018 runecraft Law/Nature members carriers and Ring of Dueling Fire altar constants match Rev-289', () => {
    expect(() => carrierAltar('law')).toThrow('Entrana');
    expect(MEMBERS_CARRIER_ALTARS.map(a => String(a.name))).toEqual(['nature', 'law']);
    expect(membersCarrierAltar('nature').altar).toEqual({ id: 2486, x: 2399, z: 4840 });
    expect(membersCarrierAltar('law').altar).toEqual({ id: 2485, x: 2463, z: 4831 });
    expect(MEMBERS_RC_ALTARS.law.altarId).toBe(2485);
    expect(MEMBERS_RC_ALTARS.nature.altarId).toBe(2486);
    expect(RING_OF_DUELING_IDS).toEqual([2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566]);
    expect(CASTLE_WARS_BANK).toEqual({ x: 2443, z: 3083, level: 0 });
});

test('OPT-018 fletching-specialist adds Rune dart tier at Lv 81 (4,700 XP/action) and thieving60 gates on delayEnd', () => {
    const counts = { [OBJ_FEATHER]: 1000, 824: 1000 };
    expect(pickNextFletchDartTier(xpForLevel(80), counts)).toBeNull();
    const rune = pickNextFletchDartTier(xpForLevel(81), counts);
    expect(rune?.tipId).toBe(824);
    expect(rune?.xpPerAction).toBe(4700);
    expect(FLETCHING_DART_TIERS.at(-1)?.reqLevel).toBe(81);

    const src = readFileSync(resolve(import.meta.dir, '../../../scripts/generated/thieving60.ts'), 'utf8');
    expect(src).toContain('await waitStunClear()');
    expect(src).toContain('delayEnd = Math.max(delayEnd, now()) + 3');
});
