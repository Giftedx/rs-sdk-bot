import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import * as fs from 'node:fs';
import { mkdtempSync, mkdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { questDefinitions } from '../../core/src/quest-status';
import { createDefaultWorkerRegistry, resolveWorkerModule, UNIFIED_WORKER_IDS } from '../src/registry';
import { stageAtBank } from '../src/shared/bank-staging';
import { emitRunOutcome, formatRunOutcomeLine, runOutcomeToResultLine } from '../src/shared/run-outcome';
import { nativeArrowDetail } from '../src/bank-artisan/fletching';
import { inventoryRecipes, runInventoryBank } from '../src/bank-artisan/crafting-production';
import { artisanPreflight } from '../src/bank-artisan/preflight';
import { validateWorkerModule, type RunOutcome, type WorkerAccountView, type WorkerWorldView } from '../src/contracts';
import { DRAYNOR_FISH_BANK, runBankedKarambwanFishing } from '../src/gather/fishing';
import { runEssenceGatherer } from '../src/gather/mining';
import { normalizeGatherConfig } from '../src/gather/types';
import { performFleetTransfer } from '../src/logistics/trade-helpers';
import { resolveShopProfile } from '../src/market/preflight';
import { runShopBuy } from '../src/market/shop-buy';
import { clearStopFileCache, isStopFilePresent } from '../src/stop';

const tempDirs: string[] = [];
afterEach(() => {
    clearStopFileCache();
    while (tempDirs.length) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

describe('W-03: runBankedKarambwanFishing questFlags, knife+log preservation, and Draynor fare', () => {
    test('reads questFlags from s.client, preserves knife+log, and keeps/withdraws 60gp Draynor fare', async () => {
        let tick = 0;
        let bankOpen = false;
        let generation = 1;
        const listeners = new Set<() => void>();
        const deposited: number[] = [];
        const withdrawn: Array<{ id: number; amount: number }> = [];
        // Start at Draynor bank with full inventory including unrelated item (317 raw shrimps),
        // knife (946), 2 logs (1511 - should keep 1 log + deposit second), and 0 coins (bank has 200 coins).
        let inv = [
            { id: 946, name: 'Knife', count: 1, slot: 0 },
            { id: 1511, name: 'Logs', count: 1, slot: 1 },
            { id: 1511, name: 'Logs', count: 1, slot: 2 },
            { id: 317, name: 'Raw shrimps', count: 1, slot: 3 },
        ];
        let bank = [
            { id: 995, name: 'Coins', count: 200, slot: 0 },
            { id: 303, name: 'Small fishing net', count: 2, slot: 1 },
        ];
        // Client reports Shilo Village NOT complete via ifType (uses British spelling .colour), forcing Draynor Bank.
        const shiloId = questDefinitions().find(q => /shilo\s*village/i.test(q.name))?.id ?? 999;
        const client = {
            ingame: true,
            ifType: (id: number) => ({ id, text: 'Shilo Village', colour: 0xf80000 }),
        };
        void shiloId;
        const session: any = {
            name: 'KaraBot',
            client,
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            },
            bankObservation: () => (bankOpen ? { generation, items: bank } : null),
            sdk: {
                getState: () => ({
                    player: { worldX: DRAYNOR_FISH_BANK.x, worldZ: DRAYNOR_FISH_BANK.z, level: 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    bank: { isOpen: bankOpen, items: bank },
                    inventory: inv,
                    skill: { Fishing: { level: 65, baseLevel: 65 } },
                    nearbyNpcs: [],
                    nearbyLocs: [],
                    gameMessages: [],
                }),
                getInventory: () => inv,
                getSkill: (n: string) => (n === 'Fishing' ? { name: 'Fishing', level: 65, baseLevel: 65 } : { name: n, level: 1, baseLevel: 1 }),
                getSkillXp: () => 500_000,
                sendInteractNpc: async () => ({ success: true }),
            },
            bot: {
                openBank: async () => {
                    bankOpen = true;
                    generation++;
                    return { success: true };
                },
                closeBank: async () => {
                    bankOpen = false;
                    return { success: true };
                },
                depositItem: async (item: { id: number; name?: string; slot: number; count: number }, amount = -1) => {
                    const qty = amount < 0 ? item.count : Math.min(amount, item.count);
                    const name = item.name ?? String(item.id);
                    deposited.push(item.id);
                    inv = inv.filter(i => !(i.id === item.id && i.slot === item.slot));
                    const row = bank.find(b => b.id === item.id);
                    if (row) row.count += qty;
                    else bank.push({ id: item.id, name, count: qty, slot: bank.length });
                    generation++;
                    return { success: true };
                },
                withdrawItem: async (row: { id: number }, amount: number) => {
                    withdrawn.push({ id: row.id, amount });
                    const b = bank.find(x => x.id === row.id);
                    if (b) b.count -= amount;
                    const existing = inv.find(x => x.id === row.id);
                    if (existing) existing.count += amount;
                    else inv.push({ id: row.id, name: String(row.id), count: amount, slot: inv.length });
                    generation++;
                    return { success: true };
                },
            },
            direct: async () => ({ success: true }),
        };

        let stop = false;
        const cfg = normalizeGatherConfig({
            skill: 'fishing',
            method: 'karambwanji',
            target: { count: 10, capTicks: 100 },
            env: { FISH_KNIFE: '1' },
            deps: {
                walkTargetPersist: async () => {
                    // Stop right after initial staging/withdraw before boat travel so we inspect initial deposit/withdraw state.
                    stop = true;
                    return { ok: false, reason: 'stopped' };
                },
            },
        });
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...listeners]) cb();
        }, 1);
        try {
            const out = await runBankedKarambwanFishing(session, 'karambwanji', cfg, () => stop);
            expect(out.ok).toBe(false);
            // Kept knife (946) + 1 normal log (1511); deposited raw shrimp (317) and duplicate log (1511).
            expect(deposited).toEqual([1511, 317]);
            expect(inv.some(i => i.id === 946)).toBe(true);
            expect(inv.filter(i => i.id === 1511)).toHaveLength(1);
            // Withdrew 60 gp Draynor fare and small fishing net (303).
            expect(withdrawn).toEqual([
                { id: 995, amount: 60 },
                { id: 303, amount: 1 },
            ]);
        } finally {
            clearInterval(timer);
        }
    });
});

describe('W-05: crafting-production bank cleanup, distinct diagnostics, and 15-unit fletch reserve surplus', () => {
    const gemRecipe = () => inventoryRecipes().find(r => r.name === 'cut-sapphire')!;
    const stewRecipe = () => inventoryRecipes().find(r => r.name === 'prepare:chicken-stew')!;

    test('deposits unrelated pack items (occupiedOther) on bank entry before planning batch', async () => {
        let tick = 0;
        let bankOpen = false;
        let generation = 1;
        const listeners = new Set<() => void>();
        const r = stewRecipe();
        const [inpA, inpB] = r.inputs;
        let inv = [
            { id: 1511, name: 'Logs', count: 1, slot: 0 },
            { id: 317, name: 'Raw shrimps', count: 1, slot: 1 },
        ];
        const bank: Array<{ id: number; name: string; count: number; slot: number }> = [
            { id: inpA!.id, name: 'Cooked chicken', count: 1, slot: 0 },
            { id: inpB!.id, name: 'Bowl of water', count: 1, slot: 1 },
        ];
        const depositedIds: number[] = [];
        let xp = 0;
        const session: any = {
            name: 'DoughBot',
            directBurst: true,
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankObservation: () => (bankOpen ? { generation, items: bank } : null),
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    bank: { isOpen: bankOpen, items: bank },
                    inventory: inv,
                    skill: { [r.skill]: { level: 99, baseLevel: 99 }, Hitpoints: { level: 99, baseLevel: 99 } },
                    gameMessages: [],
                }),
                getInventory: () => inv,
                getDialog: () => ({ isOpen: false }),
                getSkill: (name: string) => ({ name, level: 99, baseLevel: 99 }),
                getSkillXp: () => xp,
                sendUseItemOnItem: async () => {
                    inv = inv.filter(i => i.id !== inpA!.id && i.id !== inpB!.id);
                    inv.push({ id: r.product, name: 'Chicken stew', count: 1, slot: 0 });
                    xp += 50;
                    tick++;
                    return { success: true };
                },
                sendClickDialog: async () => ({ success: true }),
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
                depositItem: async (item: { id: number; name?: string; slot: number; count: number }, amount = -1) => {
                    const qty = amount < 0 ? item.count : Math.min(amount, item.count);
                    depositedIds.push(item.id);
                    inv = inv.filter(i => i.slot !== item.slot);
                    const b = bank.find(x => x.id === item.id);
                    if (b) b.count += qty;
                    else bank.push({ id: item.id, name: item.name ?? String(item.id), count: qty, slot: bank.length });
                    generation++;
                    return { success: true };
                },
                withdrawItem: async (row: { id: number; name: string }, amount: number) => {
                    const b = bank.find(x => x.id === row.id);
                    if (!b || b.count < amount) return { success: false };
                    b.count -= amount;
                    for (let i = 0; i < amount; i++) inv.push({ id: row.id, name: row.name, count: 1, slot: inv.length });
                    generation++;
                    return { success: true };
                },
            },
            direct: async (action: any) => {
                if (action?.type === 'bankWithdraw') {
                    const row = bank.find(b => b.slot === action.slot);
                    const qty = action.amount < 0 ? (row?.count ?? 0) : Math.min(action.amount ?? 1, row?.count ?? 0);
                    if (row && qty > 0) {
                        row.count -= qty;
                        for (let k = 0; k < qty; k++) inv.push({ id: row.id, name: row.name, count: 1, slot: inv.length });
                        generation++;
                    }
                } else if (action?.type === 'bankDeposit') {
                    const item = inv.find(i => i.slot === action.slot);
                    if (item) {
                        const qty = action.amount < 0 ? item.count : Math.min(action.amount, item.count);
                        depositedIds.push(item.id);
                        inv = inv.filter(i => i.slot !== item.slot);
                        const b = bank.find(x => x.id === item.id);
                        if (b) b.count += qty;
                        else bank.push({ id: item.id, name: item.name, count: qty, slot: bank.length });
                        generation++;
                    }
                } else if (action?.type === 'useItemOnItem') {
                    inv = inv.filter(i => i.id !== inpA!.id && i.id !== inpB!.id);
                    inv.push({ id: r.product, name: 'Chicken stew', count: 1, slot: 0 });
                    xp += 50;
                    tick++;
                }
                return { success: true };
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const out = await runInventoryBank(session, r, {
                maximum: 1,
                cap: 50,
                reserve: 0,
            });
            expect(out.ok).toBe(true);
            expect(out.made).toBe(1);
            expect(depositedIds).toEqual(expect.arrayContaining([1511, 317]));
        } finally {
            clearInterval(timer);
        }
    });

    test('distinguishes failure reasons explicitly (pack full vs insufficient bank inputs vs missing retained tool)', async () => {
        const gem = gemRecipe();
        const stew = stewRecipe();
        const makeBankSess = (inv: Array<{ id: number; name: string; count: number; slot: number }>, bank: Array<{ id: number; name: string; count: number; slot: number }>) => ({
            name: 'FailDiag',
            directBurst: true,
            tick: () => 0,
            ended: new Promise(() => {}),
            onTick: () => () => {},
            bankObservation: () => ({ generation: 1, items: bank }),
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    bank: { isOpen: true, items: bank },
                    inventory: inv,
                    skill: { Cooking: { level: 99, baseLevel: 99 }, Crafting: { level: 99, baseLevel: 99 }, Hitpoints: { level: 99, baseLevel: 99 } },
                    gameMessages: [],
                }),
                getInventory: () => inv,
                getDialog: () => ({ isOpen: false }),
                getSkill: (name: string) => ({ name, level: 99, baseLevel: 99 }),
                getSkillXp: () => 0,
            },
            bot: {
                openBank: async () => ({ success: true }),
                closeBank: async () => ({ success: true }),
                withdrawItem: async () => ({ success: false }),
            },
            direct: async () => ({ success: true }),
        });
        // 1. Pack full when depositUnrelated: false
        const fullInv = Array.from({ length: 28 }, (_, slot) => ({ id: 1511, name: 'Logs', count: 1, slot }));
        const rFull = await runInventoryBank(makeBankSess(fullInv, []) as any, stew, { maximum: 1, cap: 20, reserve: 0, depositUnrelated: false });
        expect(rFull.ok).toBe(false);
        expect(rFull.failure).toContain('production inputs unavailable: pack full');

        // 2. Insufficient bank inputs (only one of the two inputs)
        const rShort = await runInventoryBank(makeBankSess([], [{ id: stew.inputs[0]!.id, name: 'Cooked chicken', count: 1, slot: 0 }]) as any, stew, { maximum: 1, cap: 20, reserve: 0 });
        expect(rShort.ok).toBe(false);
        expect(rShort.failure).toContain('production inputs unavailable: insufficient bank inputs');

        // 3. Missing retained tool (chisel for cut-sapphire when gems exist but no chisel)
        const rTool = await runInventoryBank(makeBankSess([], [{ id: gem.inputs[0]!.id, name: 'Uncut sapphire', count: 2, slot: 0 }]) as any, gem, { maximum: 1, cap: 20, reserve: 0 });
        expect(rTool.ok).toBe(false);
        expect(rTool.failure).toContain('production inputs unavailable: missing tool/retained item');
    });

    test('fletching arrow reserve surplus requires reserve + 15 in both nativeArrowDetail and preflight', () => {
        const msg = nativeArrowDetail({
            ok: false,
            targetMet: false,
            stop: 'input-insufficient',
            made: 0,
            actions: 0,
            crafted: 0,
            banked: 0,
            headlessBank: 20,
            tipBank: 10,
            profile: { tipName: 'Steel arrowtips' },
            failure: '',
        } as any, {
            maximum: 15,
            headlessReserve: 0,
            tipReserve: 5,
        });
        expect(msg).toContain('>= 20');
        const world = (items: Record<number, number>): [WorkerAccountView, WorkerWorldView] => {
            const acct: WorkerAccountView = {
                name: 'FletchBot',
                side: 'local',
                skills: { Fletching: { level: 50, xp: 101333 }, Hitpoints: { level: 50, xp: 101333 } },
                quests: {},
                inventory: {},
                equipment: {},
                bank: { trusted: true, observedAt: Date.now(), items },
                pos: { x: 3185, z: 3436, level: 0 },
                protectedClock: false,
            };
            const w: WorkerWorldView = {
                at: Date.now(),
                side: 'local',
                server: 'localhost:19081',
                accounts: { [acct.name]: acct },
                reserves: {},
                globalReserves: {},
            };
            return [acct, w];
        };
        const [aShort, wShort] = world({ 53: 29, 39: 29 }); // 14 over 15 reserve -> refused
        expect(
            artisanPreflight(
                aShort,
                { skill: 'fletching', method: 'arrows', args: ['15'], env: { MODE: 'native-arrows', TIP_TYPE: 'bronze', HEADLESS_RESERVE: '15', TIP_RESERVE: '15' } },
                wShort,
            ).ok,
        ).toBe(false);
        const [aOk, wOk] = world({ 53: 30, 39: 30 }); // 15 over 15 reserve -> allowed
        expect(
            artisanPreflight(
                aOk,
                { skill: 'fletching', method: 'arrows', args: ['15'], env: { MODE: 'native-arrows', TIP_TYPE: 'bronze', HEADLESS_RESERVE: '15', TIP_RESERVE: '15' } },
                wOk,
            ).ok,
        ).toBe(true);
    });
});

describe('W-06: essence questFlags entry guard & mine-exit short-circuit', () => {
    test('runEssenceGatherer refuses incomplete Rune Mysteries via s.client questFlags before walking', async () => {
        let walked = false;
        const rmId = questDefinitions().find(q => /rune\s*mysteries/i.test(q.name))!.id;
        const session: any = {
            name: 'EssBot',
            tick: () => 0,
            ended: new Promise(() => {}),
            onTick: () => () => {},
            client: {
                ingame: true,
                ifType: (id: number) => ({ id, text: id === rmId ? 'Rune Mysteries' : 'Other', colour: id === rmId ? 0xf8f800 : 0x00f800 }),
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3253, worldZ: 3420, level: 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    inventory: [{ id: 1265, name: 'Bronze pickaxe', count: 1, slot: 0 }],
                    equipment: [],
                    gameMessages: [],
                }),
                getInventory: () => [{ id: 1265, name: 'Bronze pickaxe', count: 1, slot: 0 }],
                getEquipment: () => [],
                getSkill: () => ({ name: 'Mining', level: 15, baseLevel: 15 }),
                getSkillXp: () => 2500,
                sendWalk: async () => { walked = true; return { success: true }; },
            },
            bot: {
                dismissBlockingUI: async () => ({ success: true }),
                openBank: async () => { walked = true; return { success: true }; },
            },
            direct: async () => ({ success: true }),
        };
        const out = await runEssenceGatherer(session, { cap: 20, bankAt: 28 });
        expect(out.ok).toBe(false);
        expect(out.failure).toContain('Rune Mysteries quest required');
        expect(walked).toBe(false);
    });
});

describe('W-07: partner arrival watchdog & shop-buy modal close / empty-shelf callback', () => {
    test('performFleetTransfer classifies missing partner as partner_no_show after arrivalTimeoutTicks', async () => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const s: any = {
            name: 'Buyer',
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    inventory: [],
                    trade: { isOpen: false },
                }),
                getInventory: () => [],
                findNearbyPlayer: () => undefined,
            },
            bot: {
                requestTrade: async () => ({ success: false }),
            },
            direct: async () => ({ success: true }),
        };
        const order: any = {
            id: 'ord-watchdog',
            from: 'Supplier',
            to: 'Buyer',
            itemId: 995,
            itemName: 'Coins',
            item: 'Coins',
            count: 100,
            end: Date.now() + 60_000,
            deadline: Date.now() + 60_000,
        };
        const timer = setInterval(() => {
            tick += 20;
            for (const cb of [...listeners]) cb();
        }, 2);
        try {
            await expect(
                performFleetTransfer(
                    s,
                    order,
                    'to',
                    { confirmed: false, uncertain: false, before: 0, after: 0 } as any,
                    { arrivalTimeoutTicks: 60 },
                ),
            ).rejects.toThrow(/partner_no_show/);
        } finally {
            clearInterval(timer);
        }
    });

    test('runShopBuy closes open shop during restock wait > 5 ticks and reports empty shelf [] to onShelf', async () => {
        let tick = 0;
        let shopOpen = false;
        let closedModalCount = 0;
        const reported: Array<Array<{ id: number; count: number }>> = [];
        const profile = resolveShopProfile('scimitarshop')!;
        const swordSpot = profile.npcSpot;
        let px = profile.bankSpot.x;
        let pz = profile.bankSpot.z;
        let bankOpen = false;
        const listeners = new Set<() => void>();
        const session: any = {
            name: 'ShopBot',
            lifecycle: { server: 'localhost:8888' },
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankObservation: () => (bankOpen ? { generation: 1, items: [] } : null),
            sdk: {
                getState: () => ({
                    player: { worldX: px, worldZ: pz, level: swordSpot.level ?? 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    inventory: [{ id: 995, name: 'Coins', count: 5000, slot: 0 }],
                    equipment: [],
                    bank: { isOpen: bankOpen, items: [] },
                    shop: {
                        isOpen: shopOpen,
                        title: "Zeke's Superior Scimitars",
                        shopItems: [],
                        sellMultiplier: 1000,
                        buyMultiplier: 600,
                        haggle: 10,
                    },
                    dialog: { isOpen: false },
                    interface: { isOpen: shopOpen },
                    modalOpen: shopOpen,
                    nearbyNpcs: [{ index: 1, name: 'Zeke', x: swordSpot.x, z: swordSpot.z, optionsWithIndex: [{ text: 'Trade', opIndex: 1 }] }],
                    nearbyLocs: [],
                    gameMessages: [],
                }),
                getInventory: () => [{ id: 995, name: 'Coins', count: 5000, slot: 0 }],
                getEquipment: () => [],
                getDialog: () => ({ isOpen: false }),
                findNearbyNpc: () => ({ index: 1, name: 'Zeke', x: swordSpot.x, z: swordSpot.z, optionsWithIndex: [{ text: 'Trade', opIndex: 1 }] }),
                findPath: (toX: number, toZ: number) => ({ success: true, reachedDestination: true, waypoints: [{ x: toX, z: toZ }] }),
                sendWalk: async (x: number, z: number) => {
                    px = x;
                    pz = z;
                    tick++;
                    return { success: true };
                },
                sendCloseModal: async () => {
                    if (shopOpen) closedModalCount++;
                    shopOpen = false;
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; tick++; return { success: true }; },
                closeBank: async () => { bankOpen = false; px = swordSpot.x; pz = swordSpot.z; tick++; return { success: true }; },
                walkTo: async (x: number, z: number) => { px = x; pz = z; tick++; return { success: true }; },
                openShop: async () => { shopOpen = true; tick++; return { success: true }; },
                closeInterface: async () => {
                    if (bankOpen) { bankOpen = false; px = swordSpot.x; pz = swordSpot.z; }
                    if (shopOpen) closedModalCount++;
                    shopOpen = false;
                    return { success: true };
                },
                dismissBlockingUI: async () => ({ success: true }),
            },
            direct: async (a: { type: string }) => {
                if (a.type === 'closeModal') {
                    if (shopOpen) closedModalCount++;
                    shopOpen = false;
                }
                tick++;
                return { success: true };
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const out = await runShopBuy(
                session,
                {
                    mode: 'shop-buy',
                    profile: 'scimitarshop',
                    cap: 250,
                    noBuyTicks: 12,
                    stockPollTicks: 10,
                    maxItems: 5,
                    coinReserve: 0,
                    onShelf: (_profile, rows) => {
                        reported.push([...rows]);
                    },
                },
                () => false,
            );
            expect(out.stop).toBe('stock-wait');
            expect(reported.length).toBeGreaterThanOrEqual(1);
            expect(reported[0]).toEqual([]);
            expect(closedModalCount).toBeGreaterThanOrEqual(1);
        } finally {
            clearInterval(timer);
        }
    });
});

describe('W-09 & W-13: WorkerRegistry, resolveWorkerModule, stageAtBank, and emitRunOutcome', () => {
    test('createDefaultWorkerRegistry and resolveWorkerModule cover all 9 unified families', () => {
        const reg = createDefaultWorkerRegistry();
        expect(reg.size()).toBe(9);
        for (const [family, id] of Object.entries(UNIFIED_WORKER_IDS)) {
            const byFamily = resolveWorkerModule(family);
            const byId = resolveWorkerModule(id);
            expect(byFamily).toBe(byId);
            expect(reg.require(id)).toBe(byId);
            expect(validateWorkerModule(byId)).toEqual([]);
        }
        expect(() => resolveWorkerModule('nonexistent-worker')).toThrow(/Unknown worker family or module id/);
    });

    test('stageAtBank opens bank, deposits unrelated items while keeping keepIds, withdraws missing stock, and closes', async () => {
        let tick = 0;
        let bankOpen = false;
        let generation = 1;
        const listeners = new Set<() => void>();
        let inv = [
            { id: 995, name: 'Coins', count: 100, slot: 0 },
            { id: 1511, name: 'Logs', count: 1, slot: 1 },
        ];
        const bank = [{ id: 385, name: 'Shark', count: 5, slot: 0 }];
        const session: any = {
            name: 'StageBot',
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            bankObservation: () => (bankOpen ? { generation, items: bank } : null),
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0 },
                    bank: { isOpen: bankOpen, items: bank },
                    inventory: inv,
                    dialog: { isOpen: false },
                    interface: { isOpen: false },
                }),
                getInventory: () => inv,
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
                depositItem: async (item: { id: number; name?: string; slot: number; count: number }, amount = -1) => {
                    const qty = amount < 0 ? item.count : Math.min(amount, item.count);
                    const name = item.name ?? String(item.id);
                    inv = inv.filter(i => i.slot !== item.slot);
                    const b = bank.find(x => x.id === item.id);
                    if (b) b.count += qty;
                    else bank.push({ id: item.id, name, count: qty, slot: bank.length });
                    generation++;
                    return { success: true };
                },
                withdrawItem: async (row: { id: number; name: string }, amount: number) => {
                    const b = bank.find(x => x.id === row.id)!;
                    b.count -= amount;
                    inv.push({ id: row.id, name: row.name, count: amount, slot: inv.length });
                    generation++;
                    return { success: true };
                },
            },
            direct: async () => ({ success: true }),
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const res = await stageAtBank(session, {
                keepIds: new Set([995]),
                depositUnrelated: true,
                requireItems: [{ id: 385, amount: 2 }],
                closeAfter: true,
            });
            expect(res.depositedCount).toBe(1);
            expect(res.withdrawn).toEqual({ 385: 2 });
            expect(inv.map(i => i.id)).toEqual([995, 385]);
            expect(bankOpen).toBe(false);
        } finally {
            clearInterval(timer);
        }
    });

    test('emitRunOutcome outputs structured RUN_OUTCOME line and optional backward-compatible RESULT line', () => {
        const lines: string[] = [];
        const okOutcome: RunOutcome = {
            kind: 'target_met',
            activityId: 'gather:mining:iron',
            account: 'UnitBot',
            ticksElapsed: 12,
            unitsCompleted: 5,
            summary: 'mined=5',
        };
        emitRunOutcome(okOutcome, { emitResult: true, write: line => lines.push(line) });
        expect(lines[0]).toBe(formatRunOutcomeLine(okOutcome));
        expect(JSON.parse(lines[0]!.slice('RUN_OUTCOME '.length))).toEqual(okOutcome);
        expect(lines[1]).toBe(runOutcomeToResultLine(okOutcome));
        expect(lines[1]).toBe('RESULT ok mined=5');

        const missingOutcome: RunOutcome = {
            kind: 'missing_supply',
            activityId: 'produce:cook:shark',
            account: 'UnitBot',
            ticksElapsed: 2,
            missing: [{ itemId: 383, required: 10, available: 0, itemName: 'Raw shark' }],
        };
        expect(runOutcomeToResultLine(missingOutcome)).toContain('RESULT fail next acquisition: Raw shark (383)');
    });
});

describe('W-12: stop.ts directory/mtime cache & stop-all precedence', () => {
    test('reuses cached directory snapshot within TTL when mtimeMs is unchanged, refreshes on change/clear, and honors stop-all', () => {
        const dir = makeTempDir('stop-cache-');
        const prevCwd = process.cwd();
        process.chdir(dir);
        const readdirSpy = spyOn(fs, 'readdirSync');
        try {
            const practiceDir = join(dir, '.practice');
            mkdirSync(practiceDir, { recursive: true });
            const past = new Date(Date.now() - 2000);
            utimesSync(practiceDir, past, past);
            clearStopFileCache();
            readdirSpy.mockClear();

            expect(isStopFilePresent('WorkerOne')).toBe(false);
            const firstReads = readdirSpy.mock.calls.length;
            expect(firstReads).toBeGreaterThanOrEqual(1);

            // Second lookup within TTL and identical mtimeMs serves from cache (0 extra readdirSync calls).
            expect(isStopFilePresent('WorkerOne')).toBe(false);
            expect(readdirSpy.mock.calls.length).toBe(firstReads);

            // Adding a stop file makes it visible immediately; same-tick unlink+recreate never serves stale absence.
            const stopOne = join(practiceDir, 'stop-workerone');
            writeFileSync(stopOne, '');
            expect(isStopFilePresent('WorkerOne')).toBe(true);
            unlinkSync(stopOne);
            writeFileSync(stopOne, '');
            expect(isStopFilePresent('WorkerOne')).toBe(true);
            expect(isStopFilePresent('WorkerTwo')).toBe(false);

            writeFileSync(join(dir, '.practice', 'stop-all'), '');
            clearStopFileCache();
            expect(isStopFilePresent('WorkerTwo')).toBe(true);
            expect(isStopFilePresent('WorkerTwo', [], p => p === '.practice/stop-all')).toBe(true);
        } finally {
            readdirSpy.mockRestore();
            process.chdir(prevCwd);
        }
    });
});
