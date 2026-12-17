import { describe, expect, spyOn, test } from 'bun:test';
import * as botMod from '../../core/src/bot';
import * as ticks from '../../core/src/ticks';
import { componentId } from '../../core/src/logout';
import {
    jewelleryMenu,
    jewelleryRecipes,
    runFurnaceGlass,
    runJewellery,
    runJewelleryOrder,
    runLegacyCraftJewelryCli,
    type JewelleryDriver,
    type JewelleryMenuChoice,
} from '../src/bank-artisan/crafting';
import {
    inventoryRecipes,
    menuBatchOption,
    runBankedTanning,
    runInventoryBank,
    selectTanChunk,
    tanningRecipes,
} from '../src/bank-artisan/crafting-production';
import {
    fletchLogMenuOption,
    runLegacyFletchArrowsOrBows,
    runOakBows,
    runShafts,
    runSteel,
} from '../src/bank-artisan/fletching';
import {
    itemMagicRecipe,
    nativeTeleport,
    orbRecipes,
    runAlch,
    runOrbTrips,
    runTeleportMagic,
    stageSpellInputs,
    walkCloseBank,
} from '../src/bank-artisan/magic';
import { BONE_XP, runPrayer } from '../src/bank-artisan/prayer';
import { brew } from '../src/bank-artisan/herblore';
import { runBronze, runSmeltBatch } from '../src/bank-artisan/smithing';
import { runArtisan } from '../src/bank-artisan/dispatch';
import type { BotWorldState } from '../../../vendor/rs-sdk/sdk/types';

function makeTickClock() {
    let tick = 0;
    const listeners = new Set<() => void>();
    const advance = (n = 1) => {
        for (let i = 0; i < n; i++) {
            tick++;
            for (const fn of [...listeners]) fn();
        }
    };
    const onTick = (fn: () => void) => {
        listeners.add(fn);
        return () => {
            listeners.delete(fn);
        };
    };
    return { get tick() { return tick; }, advance, onTick };
}

// Preserves stable bank slot numbers across mid-tick batched withdrawals so depleting slot 0 does not shift slot 1.
function makeStableBank(initial: readonly [number, number][], nameOf: (id: number) => string = id => `item_${id}`) {
    const map = new Map<number, number>(initial);
    const slotOrder: number[] = initial.map(([id]) => id);
    const ensureSlot = (id: number) => {
        if (!slotOrder.includes(id)) slotOrder.push(id);
    };
    const rows = () =>
        slotOrder
            .map((id, slot) => ({ id, count: map.get(id) ?? 0, slot, name: nameOf(id) }))
            .filter(r => r.count > 0);
    const findSlot = (slot: number) => {
        const id = slotOrder[slot];
        if (id === undefined) return undefined;
        const count = map.get(id) ?? 0;
        return count > 0 ? { id, count, slot, name: nameOf(id) } : undefined;
    };
    const add = (id: number, delta: number) => {
        ensureSlot(id);
        map.set(id, Math.max(0, (map.get(id) ?? 0) + delta));
    };
    return { map, rows, findSlot, add };
}

// Mirrors RS2 28-slot inventory where removing an item clears its slot without shifting higher slots mid-tick.
function makeStableInv(nameOf: (id: number) => string = id => `item_${id}`) {
    const slots: ({ id: number; count: number } | null)[] = Array(28).fill(null);
    const rows = () =>
        slots
            .map((v, slot) => (v && v.count > 0 ? { id: v.id, count: v.count, slot, name: nameOf(v.id) } : null))
            .filter((r): r is { id: number; count: number; slot: number; name: string } => r !== null);
    const addNonStackable = (id: number, count: number) => {
        for (let k = 0; k < count; k++) {
            const idx = slots.findIndex(v => v === null);
            if (idx < 0) break;
            slots[idx] = { id, count: 1 };
        }
    };
    const addStackable = (id: number, count: number) => {
        if (count <= 0) return;
        const existing = slots.findIndex(v => v?.id === id);
        if (existing >= 0) {
            slots[existing]!.count += count;
            return;
        }
        const idx = slots.findIndex(v => v === null);
        if (idx >= 0) slots[idx] = { id, count };
    };
    const clearAllOf = (id: number) => {
        let removed = 0;
        for (let i = 0; i < 28; i++) {
            if (slots[i]?.id === id) {
                removed += slots[i]!.count;
                slots[i] = null;
            }
        }
        return removed;
    };
    return { slots, rows, addNonStackable, addStackable, clearAllOf };
}

describe('R9 Pack A1: jewellery Make-10/5/X, legacy smelting, and audit dedup', () => {
    test('jewelleryMenu selects Make-10/5/1 for gold, keeps perfect gold single-craft, and uses Make-X for silver', () => {
        const all = jewelleryRecipes();
        const sapphRing = all.find(r => r.name === 'sapphire_ring')!;
        const perfectRing = all.find(r => r.name === 'perfect_ring')!;
        const symbol = all.find(r => r.name === 'unstrung_symbol')!;
        const sickle = all.find(r => r.name === 'silver_sickle')!;

        expect(jewelleryMenu(sapphRing, {}, true)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 1, option: 1 });
        expect(jewelleryMenu(sapphRing, { [sapphRing.bar]: 13, 1607: 13 }, true, 13)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 1, option: 3 });
        expect(jewelleryMenu(sapphRing, { [sapphRing.bar]: 7, 1607: 7 }, true, 7)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 1, option: 3 });
        expect(jewelleryMenu(sapphRing, { [sapphRing.bar]: 10, 1607: 10 }, true, 7)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 1, option: 2 });
        expect(jewelleryMenu(sapphRing, { [sapphRing.bar]: 3, 1607: 3 }, true, 3)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 1, option: 2 });
        expect(jewelleryMenu(sapphRing, { [sapphRing.bar]: 6, 1607: 6 }, true, 3)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: 1, option: 1 });

        expect(jewelleryMenu(perfectRing, { [perfectRing.bar]: 10 }, true, 10)).toEqual({ component: 'crafting_jewelry:rings_inv', slot: perfectRing.slot, option: 1 });

        expect(jewelleryMenu(symbol, { [symbol.bar]: 27 }, false, 27)).toEqual({ component: 'skill_multi2:makex_b', slot: undefined, option: undefined, count: 27 });
        expect(jewelleryMenu(symbol, { [symbol.bar]: 8 }, false, 8)).toEqual({ component: 'skill_multi2:make10_b', slot: undefined, option: undefined, count: 8 });
        expect(jewelleryMenu(symbol, { [symbol.bar]: 4 }, false, 4)).toEqual({ component: 'skill_multi2:make5_b', slot: undefined, option: undefined, count: 4 });
        expect(jewelleryMenu(sickle, { [sickle.tools[0]!]: 1, [sickle.bar]: 15 }, true, 15)).toEqual({
            component: 'skill_multi3:makex_c',
            slot: undefined,
            option: undefined,
            count: 15,
        });
    });

    test('runJewellery completes a 13-ring batch with Make-10 + Make-5, recovers from level-up mesbox, and skips idle step()', async () => {
        const r = jewelleryRecipes().find(x => x.name === 'sapphire_ring')!;
        let tick = 0;
        let stepCalls = 0;
        let closeCalls = 0;
        let pending = 0;
        let leveledUp = false;
        const chosen: JewelleryMenuChoice[] = [];
        const current = {
            player: { lifeId: 1, level: 0 },
            interface: { isOpen: false },
            dialog: { isOpen: false },
            skills: [{ name: 'Crafting', level: 99, experience: 100 }, { name: 'Hitpoints', level: 10 }],
            inventory: [
                { id: r.tools[0]!, count: 1, slot: 0 },
                ...r.inputs.map((inp, idx) => ({ id: inp.id, count: 13, slot: idx + 1 })),
            ],
        } as unknown as BotWorldState;

        const craftOne = () => {
            for (const inp of r.inputs) current.inventory.find(v => v.id === inp.id)!.count--;
            const prod = current.inventory.find(v => v.id === r.product);
            if (prod) prod.count++;
            else current.inventory.push({ id: r.product, count: 1, slot: 10 } as any);
            current.skills[0]!.experience += 400;
            pending--;
        };

        const d: JewelleryDriver = {
            state: () => current,
            tick: () => tick,
            stop: () => false,
            close: async () => {
                closeCalls++;
                current.dialog.isOpen = false;
                current.interface.isOpen = false;
            },
            open: async () => {
                current.interface.isOpen = true;
                return true;
            },
            choose: async menu => {
                chosen.push(menu);
                current.interface.isOpen = false;
                pending = menu.count ?? (menu.option === 3 ? 10 : menu.option === 2 ? 5 : 1);
                return true;
            },
            wait: async (pred, maxTicks) => {
                for (let i = 0; i < maxTicks; i++) {
                    if (pred()) return true;
                    tick++;
                    if (pending > 0) {
                        craftOne();
                        if (!leveledUp && (current.inventory.find(v => v.id === r.product)?.count ?? 0) === 4) {
                            leveledUp = true;
                            pending = 0;
                            current.dialog.isOpen = true;
                        }
                    }
                    if (pred()) return true;
                }
                return pred();
            },
            step: async () => {
                stepCalls++;
                tick++;
            },
        };

        const res = await runJewellery(d, r, { maximum: 13, cap: 200, members: true });
        expect(res).toEqual({ made: 13, product: r.product, ticks: 14 });
        expect(stepCalls).toBe(0);
        expect(closeCalls).toBeGreaterThanOrEqual(1);
        expect(chosen.map(c => c.option)).toEqual([3, 3]);
    });

    test('runJewellery completes 10+3 rings when queued ADVANCESTAT level-ups and trailing delay interrupt furnace reopen', async () => {
        const r = jewelleryRecipes().find(x => x.name === 'sapphire_ring')!;
        let tick = 0;
        let pending = 0;
        let queuedLevelUps = 0;
        let trailingDelayUntil = -1;
        let openAttempts = 0;
        let closeCalls = 0;
        const chosen: JewelleryMenuChoice[] = [];
        const current: any = {
            player: { lifeId: 1, level: 0, isDead: false },
            interface: { isOpen: false },
            dialog: { isOpen: false, options: [] },
            skills: [
                { name: 'Crafting', level: 20, baseLevel: 20, experience: 4500 },
                { name: 'Hitpoints', level: 10, baseLevel: 10 },
            ],
            inventory: [
                { id: r.tools[0]!, count: 1, slot: 0 },
                { id: r.inputs[0]!.id, count: 13, slot: 1 },
                { id: r.inputs[1]!.id, count: 13, slot: 2 },
            ],
        };
        const advanceServerTick = () => {
            tick++;
            if (pending > 0) {
                for (const inp of r.inputs) current.inventory.find((v: any) => v.id === inp.id)!.count -= inp.units;
                const prod = current.inventory.find((v: any) => v.id === r.product);
                if (prod) prod.count++;
                else current.inventory.push({ id: r.product, count: 1, slot: 3 });
                current.skills[0].experience += 1000;
                pending--;
                if (current.skills[0].baseLevel < 24) {
                    current.skills[0].baseLevel++;
                    current.skills[0].level++;
                    queuedLevelUps++;
                }
                if (pending === 0 && queuedLevelUps > 0) {
                    trailingDelayUntil = tick + 2;
                }
            } else if (!current.dialog.isOpen && queuedLevelUps > 0) {
                // Player.processQueue() pops the next ADVANCESTAT levelup mesbox on the next tick.
                queuedLevelUps--;
                current.dialog.isOpen = true;
                current.interface.isOpen = false;
            }
        };
        const d: JewelleryDriver = {
            state: () => current,
            tick: () => tick,
            stop: () => false,
            close: async () => {
                if (current.dialog.isOpen || current.interface.isOpen) {
                    closeCalls++;
                    current.dialog.isOpen = false;
                    current.interface.isOpen = false;
                }
            },
            open: async () => {
                openAttempts++;
                if (tick <= trailingDelayUntil || current.dialog.isOpen) {
                    return current.dialog.isOpen;
                }
                current.interface.isOpen = true;
                return true;
            },
            choose: async menu => {
                chosen.push(menu);
                current.interface.isOpen = false;
                pending = menu.count ?? (menu.option === 3 ? 10 : menu.option === 2 ? 5 : 1);
                return true;
            },
            wait: async (pred, maxTicks) => {
                for (let i = 0; i < maxTicks; i++) {
                    if (pred()) return true;
                    advanceServerTick();
                    if (pred()) return true;
                }
                return pred();
            },
            step: async () => {},
        };

        const res = await runJewellery(d, r, { maximum: 13, cap: 200, members: true });
        expect(res).toMatchObject({ made: 13, product: r.product });
        expect(queuedLevelUps).toBe(0);
        expect(closeCalls).toBeGreaterThanOrEqual(4);
        expect(openAttempts).toBeGreaterThanOrEqual(2);
        expect(chosen.map(c => c.option)).toEqual([3, 2]);
    });

    test('runJewelleryOrder reuses initial audit for stage 0 and post-stage audits for subsequent stages', async () => {
        const recipe = jewelleryRecipes().find(r => r.name === 'unstrung_sapphire_amulet')!;
        const stock: Record<number, number> = {
            995: 50,
            1755: 1,
            1623: 4,
            1607: 1,
            [recipe.bar]: 4,
            [recipe.tools[0]!]: 1,
            1759: 4,
        };
        let audits = 0;
        const s: any = {
            name: 'audit-dedup',
            tick: () => 0,
            ended: new Promise(() => {}),
            onTick: () => () => {},
            client: { executeBotAction: async () => {}, selfSlot: 1, membersAccount: 1 },
            direct: async () => ({ success: true }),
            sdk: {
                config: { gatewayUrl: 'mock', host: 'mock', port: 0 },
                getState: () => ({
                    player: { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    skills: [
                        { name: 'Crafting', level: 99, baseLevel: 99, experience: 1000 },
                        { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                    ],
                }),
                getStateAge: () => 0,
                getSkill: (n: string) =>
                    n === 'Hitpoints'
                        ? { level: 10, baseLevel: 10, experience: 1154 }
                        : { level: 99, baseLevel: 99, experience: 1000 },
            },
        };
        const audit = async () => {
            audits++;
            return {
                assets: { ...stock },
                bank: { ...stock },
                pack: {},
                gear: [],
                xp: { Crafting: 1000 + audits * 10 },
            };
        };
        const job = async (_sess: any, profile: any) => {
            let prod = 1607;
            if (profile.recipe === 'cut-sapphire') {
                stock[1623]! -= 3;
                stock[1607] = (stock[1607] ?? 0) + 3;
                prod = 1607;
            } else if (profile.recipe === recipe.name) {
                stock[1607]! -= 3;
                stock[recipe.bar]! -= 3;
                stock[recipe.product] = (stock[recipe.product] ?? 0) + 3;
                prod = recipe.product;
            } else if (profile.recipe === 'string-sapphire-amulet') {
                stock[recipe.product]! -= 3;
                stock[1759]! -= 3;
                stock[1694] = (stock[1694] ?? 0) + 3;
                prod = 1694;
            }
            return { ok: true, atBank: true, completed: 3, banked: { [prod]: 3 }, ticks: 5, failure: '-' };
        };
        const res = await runJewelleryOrder(
            s,
            {
                recipe: recipe.name,
                target: 3,
                batch: 10,
                cap: 500,
                returnTicks: 60,
                reserve: 1,
                members: true,
                stringAmulet: true,
                bank: { x: 3269, z: 3167, level: 0 },
                furnace: { x: 3274, z: 3186, level: 0 },
            },
            () => false,
            { audit, job },
        );
        expect(res).toMatchObject({ ok: true });
        // 3 stages -> 1 initial + 3 post-stage audits = 4 total.
        expect(audits).toBe(4);
    });

    test('runLegacyCraftJewelryCli uses direct Make-10/5/1 smelt interface without closeInterface', async () => {
        const inv = new Map<number, number>([[1592, 1]]);
        const itemName = (id: number) =>
            id === 1592 ? 'Ring mould' : id === 2357 ? 'Gold bar' : id === 1607 ? 'Sapphire' : id === 1637 ? 'Sapphire ring' : `item_${id}`;
        const bank = makeStableBank([[2357, 10], [1607, 10]], itemName);
        const pos = { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1 };
        let bankOpen = false;
        let ifaceOpen = false;
        let tick = 0;
        let craftJewelryCalled = 0;
        let closeInterfaceCalled = 0;
        const clickWithOptionCalls: { comp: number; opt: number; slot: number }[] = [];
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: itemName(id) });
            }
            return out;
        };
        const s: any = {
            name: 'legacy-jewel',
            tick: () => tick,
            directBurst: true,
            ended: new Promise(() => {}),
            onTick: () => () => {},
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                    }
                    tick++;
                } else if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                    }
                    tick++;
                }
            },
            sdk: {
                getState: () => ({
                    player: { ...pos },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: ifaceOpen, interfaceId: ifaceOpen ? 4161 : -1 },
                    dialog: { isOpen: false, options: [] },
                    nearbyLocs: [{ id: 2781, x: 3274, z: 3186, level: 0, distance: 1, reachable: true, name: 'Furnace' }],
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getSkill: () => ({ level: 99, experience: 10000 }),
                findNearbyLoc: () => ({ id: 2781, x: 3274, z: 3186, name: 'Furnace' }),
                sendUseItemOnLoc: async () => {
                    bankOpen = false;
                    ifaceOpen = true;
                    tick++;
                    return { success: true };
                },
                sendClickComponentWithOption: async (comp: number, opt: number, slot: number) => {
                    clickWithOptionCalls.push({ comp, opt, slot });
                    ifaceOpen = false;
                    const batch = opt === 3 ? 10 : opt === 2 ? 5 : 1;
                    const made = Math.min(batch, inv.get(2357) ?? 0, inv.get(1607) ?? 0);
                    inv.set(2357, (inv.get(2357) ?? 0) - made);
                    inv.set(1607, (inv.get(1607) ?? 0) - made);
                    inv.set(1637, (inv.get(1637) ?? 0) + made);
                    tick++;
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; tick++; return { success: true }; },
                closeInterface: async () => { closeInterfaceCalled++; bankOpen = false; return { success: true }; },
                craftJewelry: async () => { craftJewelryCalled++; return { success: true }; },
                depositItem: async () => ({ success: true }),
                withdrawItem: async () => ({ success: true }),
            },
        };
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => { tick += n; });
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => pred(undefined as any));
        try {
            const res = await runLegacyCraftJewelryCli(
                'legacy-jewel',
                ['200', 'smelt', 'sapphire'],
                { SHAPE: 'ring' },
                {
                    session: s,
                    finish: (async () => true) as any,
                    walkPath: async (_w, pts) => {
                        const dest = pts.at(-1)!;
                        pos.worldX = dest.x;
                        pos.worldZ = dest.z;
                        bankOpen = false;
                        return { ok: true, ticks: 1, detail: '', still: 0, clicks: 0, repaths: 0, doors: 0, next: 0 };
                    },
                    sessionWalker: async () => ({} as any),
                },
            );
            expect(res).toMatchObject({ ok: true, crafted: 10 });
            expect(craftJewelryCalled).toBe(0);
            expect(closeInterfaceCalled).toBeLessThanOrEqual(1);
            expect(clickWithOptionCalls).toEqual([{ comp: componentId('crafting_jewelry:rings_inv'), opt: 3, slot: 1 }]);
        } finally {
            waitTicksSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('dispatch.ts crafting/jewellery submits Make-X count via sendCountDialog for 27 silver holy symbols', async () => {
        const symbol = jewelleryRecipes().find(r => r.name === 'unstrung_symbol')!;
        const inv = makeStableInv();
        inv.addNonStackable(symbol.tools[0]!, 1);
        inv.addNonStackable(symbol.bar, 27);
        let xp = 10000;
        let dialogOpen = false;
        let chatBackOpen = false;
        let pending = 0;
        let closeModalCalls = 0;
        const clickedComponents: number[] = [];
        const submittedCounts: number[] = [];
        const clock = makeTickClock();
        const s: any = {
            name: 'dispatch-silver-makex',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            client: {
                isChatBackInputOpen: () => chatBackOpen,
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3274, worldZ: 3186, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    interface: { isOpen: false },
                    dialog: { isOpen: dialogOpen, options: [] },
                    modalOpen: false,
                    nearbyLocs: [{ id: 2781, x: 3275, z: 3186, level: 0, distance: 1, reachable: true, name: 'Furnace' }],
                    skills: [
                        { name: 'Crafting', level: 50, baseLevel: 50, experience: xp },
                        { name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 },
                    ],
                    inventory: inv.rows(),
                }),
                sendCloseModal: async () => {
                    closeModalCalls++;
                    dialogOpen = false;
                    chatBackOpen = false;
                    return { success: true };
                },
                sendUseItemOnLoc: async () => {
                    dialogOpen = true;
                    return { success: true };
                },
                sendClickComponent: async (comp: number) => {
                    clickedComponents.push(comp);
                    if (comp === componentId('skill_multi2:makex_b')) {
                        chatBackOpen = true;
                    }
                    return { success: true };
                },
                sendCountDialog: async (n: number) => {
                    submittedCounts.push(n);
                    chatBackOpen = false;
                    dialogOpen = false;
                    pending = n;
                    return { success: true };
                },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred, opts) => {
            const limit = opts?.timeoutTicks ?? 4;
            for (let i = 0; i < limit; i++) {
                if (pred(s.sdk.getState() as any)) return true;
                clock.advance(1);
                if (pending > 0) {
                    const barIdx = inv.slots.findIndex(v => v?.id === symbol.bar);
                    if (barIdx >= 0) {
                        inv.slots[barIdx] = { id: symbol.product, count: 1 };
                        xp += 50;
                        pending--;
                    } else {
                        pending = 0;
                    }
                }
                if (pred(s.sdk.getState() as any)) return true;
            }
            return pred(s.sdk.getState() as any);
        });
        try {
            const out = await runArtisan(s, {
                skill: 'crafting',
                method: 'jewellery',
                args: ['unstrung_symbol', '27', '200'],
                env: { MEMBERS: '0' },
            });
            expect(out).toMatchObject({ ok: true, produced: 27 });
            expect(clickedComponents).toEqual([componentId('skill_multi2:makex_b')]);
            expect(submittedCounts).toEqual([27]);
            expect(closeModalCalls).toBe(0);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });
});

describe('R9 Pack A2: fletching Make-X, exact-mode 5/t burst, and stackable Withdraw-All', () => {
    test('fletchLogMenuOption picks Make-X above 10 and single-click Make-10/5 for exact held counts', () => {
        expect(fletchLogMenuOption('skill_multi3', 'a', 27, 27)).toEqual({ component: 'skill_multi3:makex_a', count: 27, makeX: true });
        expect(fletchLogMenuOption('skill_multi3', 'a', 8, 8)).toEqual({ component: 'skill_multi3:make10_a', count: 8, makeX: false });
        expect(fletchLogMenuOption('skill_multi2', 'b', 4, 4)).toEqual({ component: 'skill_multi2:make5_b', count: 4, makeX: false });
        expect(fletchLogMenuOption('skill_multi2', 'b', 3, 10)).toEqual({ component: 'skill_multi2:makex_b', count: 3, makeX: true });
        expect(fletchLogMenuOption('skill_multi2', 'b', 1, 10)).toEqual({ component: 'skill_multi2:make1_b', count: 1, makeX: false });
    });

    test('runShafts uses skill_multi3 Make-X without mid-run closeBank and recovers from level-up mesbox', async () => {
        const bank = makeStableBank([[946, 1], [1511, 14]]);
        const inv = new Map<number, number>();
        let bankOpen = true;
        let dialogOpen = false;
        let chatBackOpen = false;
        let fletchXp = 0;
        let pending = 0;
        let levelUpFired = false;
        let closeBankCalls = 0;
        let legacyFletchCalls = 0;
        const countDialogs: number[] = [];
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                if (c <= 0) continue;
                if (id === 52) out.push({ id, slot: slot++, count: c, name: 'Arrow shaft' });
                else for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: id === 946 ? 'Knife' : 'Logs' });
            }
            return out;
        };
        let generation = 1;

        const s: any = {
            name: 'shafts-makex',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            client: { isChatBackInputOpen: () => chatBackOpen },
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                    clock.advance(1);
                } else if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                        generation++;
                    }
                    clock.advance(1);
                } else if (act.type === 'useItemOnItem') {
                    bankOpen = false;
                    dialogOpen = true;
                    clock.advance(1);
                } else if (act.type === 'clickComponent') {
                    if (act.componentId === componentId('skill_multi3:makex_a')) {
                        chatBackOpen = true;
                    } else if (act.componentId === componentId('skill_multi3:make10_a')) {
                        dialogOpen = false;
                        pending = 10;
                    }
                    clock.advance(1);
                } else if (act.type === 'closeModal') {
                    dialogOpen = false;
                    clock.advance(1);
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: dialogOpen, options: [] },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getEquipment: () => [],
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, baseLevel: 10, experience: 1154 } : { level: 1, baseLevel: 1, experience: fletchXp }),
                getSkillXp: () => fletchXp,
                sendCountDialog: async (v: number) => {
                    countDialogs.push(v);
                    chatBackOpen = false;
                    dialogOpen = false;
                    pending = v;
                    clock.advance(1);
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
                fletchLogs: async () => { legacyFletchCalls++; return { success: true }; },
            },
        };
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => {
            for (let i = 0; i < n; i++) {
                clock.advance(1);
                if (pending > 0 && (inv.get(1511) ?? 0) > 0) {
                    inv.set(1511, (inv.get(1511) ?? 0) - 1);
                    inv.set(52, (inv.get(52) ?? 0) + 15);
                    fletchXp += 50;
                    pending--;
                    if (!levelUpFired && (inv.get(52) ?? 0) === 75) {
                        levelUpFired = true;
                        pending = 0;
                        dialogOpen = true;
                    }
                }
            }
        });
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => pred(undefined as any));
        try {
            const res = await runShafts(s, { maximum: 14, cap: 500, reserve: 0 });
            expect(res.ok).toBe(true);
            expect(res.logsUsed).toBe(14);
            expect(res.made).toBe(210);
            expect(res.banked).toBe(210);
            expect(legacyFletchCalls).toBe(0);
            expect(closeBankCalls).toBe(1);
            expect(countDialogs).toEqual([14]);
        } finally {
            waitTicksSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('runOakBows uses skill_multi2 Make-X for oak longbows on direct channel', async () => {
        const bank = makeStableBank([[946, 1], [1521, 12], [1777, 12]]);
        const inv = makeStableInv();
        let bankOpen = false;
        let dialogOpen = false;
        let chatBackOpen = false;
        let fletchXp = 10000;
        let pending = 0;
        let legacyFletchCalls = 0;
        let generation = 1;
        const countDialogs: number[] = [];
        const clock = makeTickClock();
        const s: any = {
            name: 'oak-makex',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            client: { isChatBackInputOpen: () => chatBackOpen },
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - inv.rows().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.addNonStackable(row.id, take);
                        generation++;
                    }
                    clock.advance(1);
                } else if (act.type === 'bankDeposit') {
                    const item = inv.slots[act.slot];
                    if (item) {
                        const removed = inv.clearAllOf(item.id);
                        bank.add(item.id, removed);
                        generation++;
                    }
                    clock.advance(1);
                } else if (act.type === 'useItemOnItem') {
                    bankOpen = false;
                    const a = inv.slots[act.sourceSlot];
                    const b = inv.slots[act.targetSlot];
                    if (a && b && ((a.id === 946 && b.id === 1521) || (a.id === 1521 && b.id === 946))) {
                        dialogOpen = true;
                    } else if (a && b && ((a.id === 56 && b.id === 1777) || (a.id === 1777 && b.id === 56))) {
                        inv.slots[act.sourceSlot] = null;
                        inv.slots[act.targetSlot] = { id: 845, count: 1 };
                        fletchXp += 250;
                    }
                } else if (act.type === 'clickComponent') {
                    if (act.componentId === componentId('skill_multi2:makex_b')) chatBackOpen = true;
                    clock.advance(1);
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: dialogOpen, options: [] },
                    inventory: inv.rows(),
                }),
                getInventory: () => inv.rows(),
                getEquipment: () => [],
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, baseLevel: 10, experience: 1154 } : { level: 25, baseLevel: 25, experience: fletchXp }),
                getSkillXp: () => fletchXp,
                sendCountDialog: async (v: number) => {
                    countDialogs.push(v);
                    chatBackOpen = false;
                    dialogOpen = false;
                    pending = v;
                    clock.advance(1);
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { bankOpen = false; clock.advance(1); return { success: true }; },
                fletchLogs: async () => { legacyFletchCalls++; return { success: true }; },
            },
        };
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => {
            for (let i = 0; i < n; i++) {
                clock.advance(1);
                if (pending > 0) {
                    const idx = inv.slots.findIndex(v => v?.id === 1521);
                    if (idx >= 0) {
                        inv.slots[idx] = { id: 56, count: 1 };
                        fletchXp += 250;
                        pending--;
                    }
                }
            }
        });
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runOakBows(s, { maximum: 12, cap: 500, logReserve: 0, stringReserve: 0 });
            expect(res).toMatchObject({ ok: true, made: 12, banked: 12 });
            expect(legacyFletchCalls).toBe(0);
            expect(countDialogs).toEqual([12]);
        } finally {
            waitTicksSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('runSteel allows 5/t bursting and depositItemsBatchFast in exact mode', async () => {
        const bank = makeStableBank([[53, 75], [41, 75]]);
        const inv = new Map<number, number>();
        let bankOpen = false;
        let fletchXp = 10000;
        let generation = 1;
        let depositItemCalls = 0;
        const perTickUses = new Map<number, number>();
        const clock = makeTickClock();
        const mkInv = () => [...inv.entries()].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot, name: `item_${id}` }));

        const s: any = {
            name: 'steel-exact',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? row.count : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                    clock.advance(1);
                } else if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                        generation++;
                    }
                    clock.advance(1);
                } else if (act.type === 'useItemOnItem') {
                    bankOpen = false;
                    perTickUses.set(clock.tick, (perTickUses.get(clock.tick) ?? 0) + 1);
                    const rows = mkInv();
                    const a = rows.find(r => r.slot === act.sourceSlot);
                    const b = rows.find(r => r.slot === act.targetSlot);
                    if (a && b && ((a.id === 53 && b.id === 41) || (a.id === 41 && b.id === 53))) {
                        inv.set(53, (inv.get(53) ?? 0) - 15);
                        inv.set(41, (inv.get(41) ?? 0) - 15);
                        inv.set(886, (inv.get(886) ?? 0) + 15);
                        fletchXp += 75;
                    }
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: false, options: [] },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getEquipment: () => [],
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, baseLevel: 10, experience: 1154 } : { level: 30, baseLevel: 30, experience: fletchXp }),
                getSkillXp: () => fletchXp,
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { bankOpen = false; clock.advance(1); return { success: true }; },
                depositItem: async () => { depositItemCalls++; return { success: true }; },
            },
        };
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => { clock.advance(n); });
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runSteel(s, {
                maximum: 75,
                cap: 200,
                headlessReserve: 0,
                tipReserve: 0,
                outputReserve: 0,
                exact: { xpRate: 1 },
            });
            expect(res).toMatchObject({ ok: true, made: 75, banked: 75 });
            expect(depositItemCalls).toBe(0);
            expect(Math.max(...perTickUses.values())).toBe(5);
        } finally {
            waitTicksSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('runLegacyFletchArrowsOrBows withdraws -1 for stackable arrow materials and walk-closes with 4-op burst', async () => {
        const nameOf = (id: number) => (id === 53 ? 'Headless arrow' : id === 39 ? 'Bronze arrowtip' : 'Bronze arrow');
        const bank = makeStableBank([[53, 60], [39, 60]], nameOf);
        const inv = new Map<number, number>();
        let bankOpen = false;
        let closeIfaceCalls = 0;
        const withdrawAmounts: number[] = [];
        const tick1Acts: string[] = [];
        const clock = makeTickClock();
        const mkInv = () => [...inv.entries()].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot, name: nameOf(id) }));
        const s: any = {
            name: 'legacy-fletch',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    withdrawAmounts.push(act.amount);
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? row.count : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                    }
                } else if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                    }
                } else if (act.type === 'walkTo') {
                    tick1Acts.push('walkTo');
                    bankOpen = false;
                } else if (act.type === 'useItemOnItem') {
                    if (tick1Acts.length < 5) tick1Acts.push('useItemOnItem');
                    inv.set(53, (inv.get(53) ?? 0) - 15);
                    inv.set(39, (inv.get(39) ?? 0) - 15);
                    inv.set(882, (inv.get(882) ?? 0) + 15);
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1 },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getSkill: () => ({ level: 99, experience: 100000 }),
            },
            bot: {
                openBank: async () => { bankOpen = true; clock.advance(1); return { success: true }; },
                closeInterface: async () => { closeIfaceCalls++; bankOpen = false; return { success: true }; },
            },
        };
        const finishSpy = spyOn(botMod, 'finish').mockImplementation((async () => true) as any);
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            await runLegacyFletchArrowsOrBows(s, 'legacy-fletch', 'arrows', 'bronze', 200);
            expect(withdrawAmounts).toEqual([-1, -1]);
            expect(closeIfaceCalls).toBeLessThanOrEqual(1);
            expect(tick1Acts).toEqual(['walkTo', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem']);
            expect(bank.map.get(882)).toBe(60);
        } finally {
            finishSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });
});

describe('R9 Pack A3: crafting-production Make-X, walk-close burst, tanning buttonAll, and 0-delay glass', () => {
    test('menuBatchOption handles leather_crafting Make-10/5/1 and skill_multi Make-X vs exact-held Make-10', () => {
        expect(menuBatchOption('leather_crafting:com_113', 26, 26)).toEqual({ component: 'leather_crafting:com_111', count: 10 });
        expect(menuBatchOption('leather_crafting:com_113', 7, 7)).toEqual({ component: 'leather_crafting:com_111', count: 7 });
        expect(menuBatchOption('leather_crafting:com_113', 3, 3)).toEqual({ component: 'leather_crafting:com_112', count: 3 });
        expect(menuBatchOption('leather_crafting:com_113', 3, 10)).toEqual({ component: 'leather_crafting:com_113', count: 1 });

        expect(menuBatchOption('skill_multi3:make1_a', 27, 27)).toEqual({ component: 'skill_multi3:makex_a', count: 27, makeX: true });
        expect(menuBatchOption('skill_multi3:make1_a', 8, 8)).toEqual({ component: 'skill_multi3:make10_a', count: 8 });
        expect(menuBatchOption('skill_multi3:make1_a', 4, 4)).toEqual({ component: 'skill_multi3:make5_a', count: 4 });
        expect(menuBatchOption('skill_multi3:make1_a', 3, 10)).toEqual({ component: 'skill_multi3:makex_a', count: 3, makeX: true });
        expect(menuBatchOption('skill_multi3:make1_a', 27, 27, false)).toEqual({ component: 'skill_multi3:make10_a', count: 10 });
    });

    test('runInventoryBank walk-closes zero-delay recipes with 4 ops on tick 1 without closeBank()', async () => {
        const recipe = inventoryRecipes().find(r => r.product === 1607 && !r.menu)!;
        const bank = makeStableBank([[recipe.tools[0]!, 1], [recipe.inputs[0]!.id, 9]]);
        const inv = new Map<number, number>();
        let bankOpen = false;
        let xp = 10000;
        let generation = 1;
        let closeBankCalls = 0;
        const tickActs = new Map<number, string[]>();
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: `item_${id}` });
            }
            return out;
        };
        const s: any = {
            name: 'gem-walk-close',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                } else if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                        generation++;
                    }
                } else if (act.type === 'walkTo') {
                    bankOpen = false;
                    tickActs.set(clock.tick, [...(tickActs.get(clock.tick) ?? []), 'walkTo']);
                } else if (act.type === 'useItemOnItem') {
                    tickActs.set(clock.tick, [...(tickActs.get(clock.tick) ?? []), 'useItemOnItem']);
                    inv.set(recipe.inputs[0]!.id, (inv.get(recipe.inputs[0]!.id) ?? 0) - 1);
                    inv.set(recipe.product, (inv.get(recipe.product) ?? 0) + 1);
                    xp += 500;
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: false, options: [] },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, experience: 1154 } : { level: 99, experience: xp }),
                getSkillXp: () => xp,
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runInventoryBank(s, recipe, { maximum: 9, cap: 200 });
            expect(res.ok).toBe(true);
            expect(res.made).toBe(9);
            expect(res.banked).toBe(9);
            expect(closeBankCalls).toBe(1);
            const craftTicks = [...tickActs.values()];
            expect(craftTicks[0]).toEqual(['walkTo', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem']);
            expect(craftTicks[1]).toEqual(['useItemOnItem', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem']);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });

    test('runInventoryBank withdraws enough stackable thread in 1 packet for 8 blue dhide bodies via single Make-10 click', async () => {
        const recipe = inventoryRecipes().find(r => r.name === 'leather:blue_dragonhide_body')!;
        const bank = makeStableBank([[1733, 1], [1734, 10], [2505, 26]]);
        const inv = makeStableInv();
        let bankOpen = true;
        let dialogOpen = false;
        let xp = 5_902_831;
        let generation = 1;
        let pending = 0;
        let threadUsed = 0;
        let openBankCalls = 0;
        const clicked: number[] = [];
        const threadWithdraws: number[] = [];
        const clock = makeTickClock();
        const mkInv = () => inv.rows();
        const s: any = {
            name: 'blue-dhide-thread-batch',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        if (row.id === 1734) {
                            threadWithdraws.push(take);
                            inv.addStackable(row.id, take);
                        } else {
                            inv.addNonStackable(row.id, take);
                        }
                        generation++;
                    }
                } else if (act.type === 'bankDeposit') {
                    const item = inv.slots[act.slot];
                    if (item) {
                        const removed = inv.clearAllOf(item.id);
                        bank.add(item.id, removed);
                        generation++;
                    }
                } else if (act.type === 'useItemOnItem') {
                    bankOpen = false;
                    dialogOpen = true;
                } else if (act.type === 'clickComponent') {
                    clicked.push(act.componentId);
                    dialogOpen = false;
                    pending = act.componentId === componentId('skill_multi3:make10_a') ? 10 : 1;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen, interfaceId: bankOpen ? 5292 : -1 },
                    dialog: { isOpen: dialogOpen, options: [] },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getEquipment: () => [],
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 99, baseLevel: 99 } : { level: 91, baseLevel: 91, experience: xp }),
                getSkillXp: () => xp,
            },
            bot: {
                openBank: async () => { openBankCalls++; bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { bankOpen = false; clock.advance(1); return { success: true }; },
                withdrawItem: async (row: any, amount: number) => {
                    const take = Math.min(row.count, amount);
                    bank.add(row.id, -take);
                    if (row.id === 1734) {
                        threadWithdraws.push(take);
                        inv.addStackable(row.id, take);
                    } else {
                        inv.addNonStackable(row.id, take);
                    }
                    generation++;
                    clock.advance(1);
                    return { success: true };
                },
            },
        };
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => {
            for (let k = 0; k < n; k++) {
                clock.advance(1);
                if (pending > 0) {
                    const leatherSlots = inv.slots.map((v, idx) => (v?.id === 2505 ? idx : -1)).filter(idx => idx >= 0);
                    const threadSlot = inv.slots.findIndex(v => v?.id === 1734 && v.count > 0);
                    if (leatherSlots.length >= 3 && threadSlot >= 0) {
                        for (let j = 0; j < 3; j++) inv.slots[leatherSlots[j]!] = null;
                        inv.addNonStackable(2499, 1);
                        xp += 5250;
                        pending--;
                        threadUsed++;
                        if (threadUsed > 4) {
                            threadUsed = 0;
                            inv.slots[threadSlot]!.count--;
                            if (inv.slots[threadSlot]!.count <= 0) {
                                inv.slots[threadSlot] = null;
                                pending = 0;
                            }
                        }
                    } else {
                        pending = 0;
                    }
                }
            }
        });
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runInventoryBank(s, recipe, { maximum: 8, cap: 200, maxAttempts: 8, members: true });
            expect(res).toMatchObject({ ok: true, made: 8, banked: 8 });
            expect(threadWithdraws).toEqual([5]);
            expect(clicked).toEqual([componentId('skill_multi3:make10_a')]);
            // Only 1 bank reopen at the end to deposit the 8 finished bodies (zero mid-batch thread refill!).
            expect(openBankCalls).toBe(1);
        } finally {
            waitTicksSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('selectTanChunk uses buttonAll for exact-held >= 2, and runFurnaceGlass has 0 idle waitTicks', async () => {
        expect(selectTanChunk(2, 2, tanningRecipes.blue)).toEqual({ button: 'tanner:com_108', qty: 2 });
        expect(selectTanChunk(4, 4, tanningRecipes.blue)).toEqual({ button: 'tanner:com_108', qty: 4 });
        expect(selectTanChunk(1, 1, tanningRecipes.blue)).toEqual({ button: 'tanner:com_111', qty: 1 });

        const inv = new Map<number, number>([[1783, 3], [1781, 3]]);
        let xp = 1000;
        let waitTickCalls = 0;
        const s: any = {
            name: 'glass-zero-delay',
            tick: () => 0,
            ended: new Promise(() => {}),
            onTick: () => () => {},
            sdk: {
                getState: () => ({
                    player: { worldX: 3274, worldZ: 3186, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    nearbyLocs: [{ id: 2781, x: 3274, z: 3186, level: 0, distance: 1, reachable: true, name: 'Furnace', optionsWithIndex: [{ opIndex: 2, text: 'Smelt' }] }],
                    dialog: { isOpen: false, options: [] },
                    interface: { isOpen: false },
                }),
                getDialog: () => ({ isOpen: false, options: [] }),
                getInventory: () => {
                    const out: { id: number; slot: number; count: number; name: string }[] = [];
                    let slot = 0;
                    for (const [id, c] of inv) for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: `item_${id}` });
                    return out;
                },
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, experience: 1154 } : { level: 50, experience: xp }),
                getSkillXp: () => xp,
                sendUseItemOnLoc: async () => {
                    inv.set(1783, (inv.get(1783) ?? 0) - 1);
                    inv.set(1781, (inv.get(1781) ?? 0) - 1);
                    inv.set(1775, (inv.get(1775) ?? 0) + 1);
                    inv.set(1925, (inv.get(1925) ?? 0) + 1);
                    xp += 200;
                    return { success: true };
                },
            },
        };
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async () => { waitTickCalls++; });
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => pred(undefined as any));
        try {
            const res = await runFurnaceGlass(s, 3, 50);
            expect(res.ok).toBe(true);
            expect(res.made).toBe(3);
            expect(waitTickCalls).toBe(0);
        } finally {
            waitTicksSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('runBankedTanning withdraws coins before hides, uses Withdraw-All for 27 hides, and skips closeBank before walking', async () => {
        const bank = makeStableBank([[1751, 27], [995, 1000]]);
        const inv = new Map<number, number>();
        let bankOpen = false;
        let tanIface = false;
        let generation = 1;
        let closeBankCalls = 0;
        const withdrawPkts: { id: number; amount: number }[] = [];
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                if (c <= 0) continue;
                if (id === 995) out.push({ id, slot: slot++, count: c, name: 'Coins' });
                else for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: `item_${id}` });
            }
            return out;
        };
        const s: any = {
            name: 'tan-walk-close',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        withdrawPkts.push({ id: row.id, amount: act.amount });
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                } else if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                        generation++;
                    }
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: tanIface },
                    nearbyNpcs: [{ name: 'Tanner', index: 4 }],
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getSkill: () => ({ level: 99, experience: 10000 }),
                sendInteractNpc: async () => { tanIface = true; return { success: true }; },
                sendClickComponent: async () => {
                    const n = inv.get(1751) ?? 0;
                    inv.set(1751, 0);
                    inv.set(2505, (inv.get(2505) ?? 0) + n);
                    inv.set(995, (inv.get(995) ?? 0) - n * 20);
                    tanIface = false;
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
                withdrawItem: async (row: any, n: number) => {
                    bank.add(row.id, -n);
                    inv.set(row.id, (inv.get(row.id) ?? 0) + n);
                    generation++;
                    return { success: true };
                },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runBankedTanning(s, 'blue', 27, 500, () => false, {
                walkTargetPersist: async () => { bankOpen = false; return { ok: true }; },
            });
            expect(res.ok).toBe(true);
            expect(res.made).toBe(27);
            expect(bank.map.get(995)).toBe(460);
            expect(withdrawPkts).toContainEqual({ id: 1751, amount: -1 });
            expect(closeBankCalls).toBe(1);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });
});

describe('R9 Pack A4: magic walkCloseBank, teleport rest fix, stageSpellInputs, and runAlch', () => {
    test('walkCloseBank writes exact 5-byte MOVE_GAMECLICK (234) on LiteClient and falls back to walkTo on mocks', async () => {
        const bytes: number[] = [];
        let flushed = 0;
        const liteSession: any = {
            tick: () => 5,
            client: {
                writeOpcode: (op: number) => bytes.push(op),
                out: {
                    p1: (v: number) => bytes.push(v & 0xff),
                    p2: (v: number) => bytes.push((v >> 8) & 0xff, v & 0xff),
                },
                flush: () => { flushed++; },
            },
            sdk: { getState: () => ({ player: { worldX: 3185, worldZ: 3436, level: 0 } }) },
        };
        expect(await walkCloseBank(liteSession)).toBe(true);
        expect(flushed).toBe(1);
        expect(bytes).toEqual([234, 5, 1, (3185 >> 8) & 0xff, 3185 & 0xff, (3436 >> 8) & 0xff, 3436 & 0xff]);

        const walks: any[] = [];
        const mockSession: any = {
            tick: () => 5,
            directBurst: true,
            direct: async (a: any) => { walks.push(a); },
            sdk: { getState: () => ({ player: { worldX: 3185, worldZ: 3436, level: 0 } }) },
        };
        expect(await walkCloseBank(mockSession)).toBe(true);
        expect(walks).toEqual([{ type: 'walkTo', x: 3185, z: 3436, running: true, reason: 'SDK' }]);
    });

    test('runTeleportMagic removes rest(6) after teleport and uses exact spellDelay + 1 after combo alch', async () => {
        const tele = nativeTeleport('varrock');
        const highAlch = itemMagicRecipe('high-alch', 'feather');
        const lowAlch = itemMagicRecipe('low-alch', 'feather');

        const runCase = async (combo?: ReturnType<typeof itemMagicRecipe>) => {
            let tick = 0;
            let xp = 100000;
            const inv = new Map<number, number>([[554, 100], [556, 100], [563, 100], [561, 100], [314, 100]]);
            const pos = { worldX: 3200, worldZ: 3200, level: 0, lifeId: 1 };
            const restWaits: number[] = [];
            const s: any = {
                name: 'tele-timing',
                tick: () => tick,
                ended: new Promise(() => {}),
                onTick: () => () => {},
                direct: async (act: any) => {
                    if (act.type === 'clickComponent') {
                        pos.worldX = tele.to.x;
                        pos.worldZ = tele.to.z;
                        for (const [id, n] of Object.entries(tele.runes)) inv.set(Number(id), (inv.get(Number(id)) ?? 0) - n);
                        xp += 350;
                        tick++;
                    } else if (act.type === 'spellOnItem' && combo) {
                        inv.set(554, (inv.get(554) ?? 0) - (combo.name === 'high-alch' ? 5 : 3));
                        inv.set(561, (inv.get(561) ?? 0) - 1);
                        inv.set(314, (inv.get(314) ?? 0) - 1);
                        inv.set(995, (inv.get(995) ?? 0) + 1);
                        xp += 650;
                        tick++;
                    }
                    return { success: true };
                },
                sdk: {
                    getState: () => ({ player: { ...pos }, equipment: [], dialog: { isOpen: false }, interface: { isOpen: false } }),
                    getInventory: () => [...inv.entries()].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot, name: `item_${id}` })),
                    getEquipment: () => [],
                    getSkill: (n: string) => (n === 'Hitpoints' ? { level: 50 } : { level: 99, experience: xp }),
                    getSkillXp: () => xp,
                },
                bot: { dismissBlockingUI: async () => {} },
            };
            const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async (_s, n) => {
                restWaits.push(n);
                tick += n;
            });
            const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => pred(undefined as any));
            try {
                const res = await runTeleportMagic(s, tele, { casts: 2, cap: 100, combo });
                expect(res.ok).toBe(true);
                return restWaits.reduce((a, b) => a + b, 0);
            } finally {
                waitTicksSpy.mockRestore();
                waitUntilSpy.mockRestore();
            }
        };

        expect(await runCase(undefined)).toBe(0);
        // Each of the 2 combo alchs waits spellDelay + 1 inside runItemMagic, the last one too: an action sent in the
        // alch's p_delay is lost.
        expect(await runCase(highAlch)).toBe(8);
        expect(await runCase(lowAlch)).toBe(4);
    });

    test('stageSpellInputs uses depositItemsBatchFast, Withdraw-All when reqs.length===1, and walkCloseBank', async () => {
        const bank = makeStableBank([[1637, 50], [564, 100], [555, 100]]);
        const inv = new Map<number, number>([[564, 100], [555, 100], [2550, 26]]);
        let bankOpen = false;
        let generation = 1;
        let closeBankCalls = 0;
        let sendCloseModalCalls = 0;
        const directActions: any[] = [];
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                if (c <= 0) continue;
                if (id === 564 || id === 555) out.push({ id, slot: slot++, count: c, name: `rune_${id}` });
                else for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: `ring_${id}` });
            }
            return out;
        };
        const s: any = {
            name: 'magic-stage-fast',
            tick: () => clock.tick,
            onTick: clock.onTick,
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                directActions.push(act);
                if (act.type === 'bankDeposit') {
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                        generation++;
                    }
                } else if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                } else if (act.type === 'walkTo' || act.type === 'closeModal') {
                    bankOpen = false;
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1 },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    dialog: { isOpen: false },
                    interface: { isOpen: false },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                sendCloseModal: async () => { sendCloseModalCalls++; return { success: true }; },
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await stageSpellInputs(s, { 564: 1, 555: 1, 1637: 1 }, 50, { deposit: [2550] });
            expect(res).toEqual({ casts: 26, banked: true });
            expect(sendCloseModalCalls).toBe(0);
            expect(closeBankCalls).toBe(0);
            expect(directActions.some(a => a.type === 'bankDeposit' && a.amount === -1)).toBe(true);
            expect(directActions.filter(a => a.type === 'bankWithdraw')).toEqual([
                expect.objectContaining({ type: 'bankWithdraw', amount: -1 }),
            ]);
            // PR #1777 1-tick turnaround bundles [bankDeposit -1, bankWithdraw -1, closeModal] on one tick.
            expect(directActions.at(-1)).toEqual({ type: 'closeModal', reason: 'SDK' });
        } finally {
            waitUntilSpy.mockRestore();
        }
    });

    test('runOrbTrips batches deposits and withdrawals and walk-closes before leaving bank', async () => {
        const inv = new Map<number, number>([[385, 2]]);
        const bank = makeStableBank(
            [
                [567, 5],
                [564, 30],
                [556, 300],
                [563, 10],
                [554, 50],
                [385, 20],
                [2434, 5],
                [2448, 5],
            ],
            id => `item_${id}`,
        );
        let bankOpen = false;
        let generation = 1;
        let directDeposits = 0;
        let directWithdraws = 0;
        let walkCloseCalls = 0;
        let botWithdrawCalls = 0;
        let closeBankCalls = 0;
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                if (c <= 0) continue;
                if ([564, 556, 563, 554].includes(id)) out.push({ id, slot: slot++, count: c, name: `item_${id}` });
                else for (let k = 0; k < c; k++) out.push({ id, slot: slot++, count: 1, name: `item_${id}` });
            }
            return out;
        };
        const player = { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false, runEnergy: 100 };
        const client: any = { executeBotAction: () => ({ success: true }), selfSlot: 1 };
        const s: any = {
            name: 'orb-batch-fast',
            client,
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankDeposit') {
                    directDeposits++;
                    const row = mkInv().find(r => r.slot === act.slot);
                    if (row) {
                        const have = inv.get(row.id) ?? 0;
                        inv.set(row.id, 0);
                        bank.add(row.id, have);
                        generation++;
                    }
                } else if (act.type === 'bankWithdraw') {
                    directWithdraws++;
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                } else if (act.type === 'walkTo') {
                    walkCloseCalls++;
                    bankOpen = false;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    tick: clock.tick,
                    player,
                    autoRetaliateEnabled: false,
                    prayers: { prayerPoints: 99, activePrayers: Array(20).fill(false) },
                    interface: { isOpen: bankOpen },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    dialog: { isOpen: false, options: [] },
                    nearbyLocs: [],
                    nearbyNpcs: [{ index: 1, name: 'Banker', x: 3185, z: 3437, distance: 1, optionsWithIndex: [{ text: 'Bank', opIndex: 3 }] }],
                    gameMessages: [],
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getEquipment: () => [],
                getNearbyLocs: () => [],
                findNearbyNpc: () => ({ index: 1, name: 'Banker', x: 3185, z: 3437, distance: 1, optionsWithIndex: [{ text: 'Bank', opIndex: 3 }] }),
                getSkill: () => ({ level: 99, baseLevel: 99, experience: 14_000_000 }),
                sendInteractNpc: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                sendCloseModal: async () => { closeBankCalls++; bankOpen = false; return { success: true }; },
                sendBankDeposit: async () => ({ success: true }),
                sendBankWithdraw: async (slot: number, amount: number) => {
                    botWithdrawCalls++;
                    const row = bank.findSlot(slot);
                    if (row) {
                        const take = amount === -1 ? row.count : Math.min(row.count, amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                    return { success: true };
                },
                sendClickComponent: async () => ({ success: true }),
                waitForCondition: async (fn: (st: any) => boolean) => {
                    const st = s.sdk.getState();
                    if (!fn(st)) clock.advance(1);
                    return s.sdk.getState();
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
                withdrawItem: async () => { botWithdrawCalls++; return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            // Stop right after staging & walk-close so the unit test checks bank batching without full dungeon pathing.
            let stopAfterStage = false;
            const origDirect = s.direct;
            s.direct = async (act: any) => {
                const res = await origDirect(act);
                if (act.type === 'walkTo') stopAfterStage = true;
                return res;
            };
            await runOrbTrips(
                s,
                'air',
                orbRecipes.air,
                async () => ({ ok: true, made: 0, detail: '' }),
                { target: 1, batch: 1, cap: 100, stop: () => stopAfterStage },
            );
            expect(directDeposits).toBeGreaterThanOrEqual(1);
            expect(directWithdraws).toBeGreaterThanOrEqual(8);
            expect(walkCloseCalls).toBe(1);
            // Only the 33-air-rune Withdraw-X falls back to sendBankWithdraw; the other 7 items batch directly.
            expect(botWithdrawCalls).toBe(1);
            expect(closeBankCalls).toBeGreaterThanOrEqual(1);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });

    test('runAlch skips unconditional 2-tick dialog wait when no level-up dialog opened', async () => {
        let xp = 49000;
        let level = 55;
        let bankOpen = false;
        let generation = 1;
        let dialogWaitCalls = 0;
        const pos = { worldX: 3185, worldZ: 3440, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        const inv = new Map<number, number>([[554, 100], [561, 10], [314, 10]]);
        const bank = makeStableBank([]);
        const s: any = {
            name: 'alch-no-wait',
            tick: () => 0,
            ended: new Promise(() => {}),
            onTick: () => () => {},
            bankObservation: () => ({ generation, at: 0, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'spellOnItem') {
                    inv.set(554, (inv.get(554) ?? 0) - 5);
                    inv.set(561, (inv.get(561) ?? 0) - 1);
                    inv.set(314, (inv.get(314) ?? 0) - 1);
                    inv.set(995, (inv.get(995) ?? 0) + 1);
                    xp += 1625;
                    if (xp >= 49942) level = 56;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player: { ...pos },
                    equipment: [],
                    dialog: { isOpen: false, options: [] },
                    interface: { isOpen: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                }),
                getInventory: () => [...inv.entries()].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot, name: `item_${id}` })),
                getEquipment: () => [],
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 50, baseLevel: 50 } : { level, baseLevel: level, experience: xp }),
                getSkillXp: () => xp,
            },
            bot: {
                dismissBlockingUI: async () => {},
                openBank: async () => { bankOpen = true; generation++; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred, opts) => {
            if (opts?.timeoutTicks === 2 && !pred(undefined as any)) dialogWaitCalls++;
            return pred(undefined as any);
        });
        // The fake session's tick never moves: the wait for each alch's p_delay returns at once.
        const waitTicksSpy = spyOn(ticks, 'waitTicks').mockImplementation(async () => {});
        try {
            const res = await runAlch(s, {
                target: 56,
                cap: 100,
                item: 'feather',
                walk: async (x, z) => {
                    pos.worldX = x;
                    pos.worldZ = z;
                    return true;
                },
            });
            expect(res).toMatchObject({ ok: true });
            expect(dialogWaitCalls).toBe(0);
        } finally {
            waitUntilSpy.mockRestore();
            waitTicksSpy.mockRestore();
        }
    });
});

describe('R9 Pack A5: prayer walk-close, herblore 5-packet presets + tail packing, and smithing polish', () => {
    test('runPrayer writes raw MOVE_GAMECLICK packet on native LiteClient (where walkTo(self) is a no-op) ahead of bone 0 bury', async () => {
        const bank = makeStableBank([[526, 9]], () => 'Bones');
        const inv = new Map<number, number>();
        let bankOpen = false;
        let prayerXp = 0;
        let prayerLevel = 1;
        let generation = 1;
        let closeBankCalls = 0;
        const events: { tick: number; kind: string }[] = [];
        const rawBytes: { op: string; val: number }[] = [];
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string; optionsWithIndex: { opIndex: number; text: string }[] }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                for (let k = 0; k < c; k++) {
                    out.push({ id, slot: slot++, count: 1, name: 'Bones', optionsWithIndex: [{ opIndex: 1, text: 'Bury' }] });
                }
            }
            return out;
        };
        const s: any = {
            name: 'prayer-walk-close-native',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            client: {
                collectBotState: () => ({}),
                writeOpcode: (opcode: number) => {
                    rawBytes.push({ op: 'opcode', val: opcode });
                },
                out: {
                    p1: (v: number) => rawBytes.push({ op: 'p1', val: v }),
                    p2: (v: number) => rawBytes.push({ op: 'p2', val: v }),
                },
                flush: () => {
                    events.push({ tick: clock.tick, kind: 'raw_move_gameclick' });
                    // Raw 5-byte MOVE_GAMECLICK closes bank_main synchronously in processClientsIn().
                    bankOpen = false;
                },
            },
            direct: async (act: any) => {
                events.push({ tick: clock.tick, kind: act.type });
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                } else if (act.type === 'walkTo') {
                    // Simulate LiteClient.walkTo(self) eliding 0-tile paths: intentionally does NOT close bank!
                } else if (act.type === 'useInventoryItem') {
                    if (bankOpen) return;
                    inv.set(526, (inv.get(526) ?? 0) - 1);
                    const buriedCount = 3 - (inv.get(526) ?? 0);
                    prayerXp = Math.floor(BONE_XP[526]! * buriedCount);
                    if (prayerXp >= 83) prayerLevel = 2;
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3092, worldZ: 3245, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: false },
                    prayers: { activePrayers: Array(15).fill(false), prayerPoints: 10 },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getEquipment: () => [],
                getSkill: (n: string) =>
                    n === 'Hitpoints' ? { level: 10, baseLevel: 10 } : { level: prayerLevel, baseLevel: prayerLevel, experience: prayerXp },
                getSkillXp: () => prayerXp,
            },
            bot: {
                dismissBlockingUI: async () => {},
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runPrayer(s, { target: 43, cap: 200, maximum: 10, reserve: 6, held: true });
            expect(res).toMatchObject({ ok: true, buried: 3 });
            expect(closeBankCalls).toBe(0);
            expect(events.some(e => e.kind === 'walkTo')).toBe(false);
            expect(rawBytes).toEqual([
                { op: 'opcode', val: 234 },
                { op: 'p1', val: 5 },
                { op: 'p1', val: 1 },
                { op: 'p2', val: 3092 },
                { op: 'p2', val: 3245 },
            ]);
            const rawIdx = events.findIndex(e => e.kind === 'raw_move_gameclick');
            expect(rawIdx).toBeGreaterThanOrEqual(0);
            expect(events[rawIdx + 1]).toEqual({ tick: events[rawIdx]!.tick, kind: 'useInventoryItem' });
        } finally {
            waitUntilSpy.mockRestore();
        }
    });

    test('runPrayer falls back to observed closeBank and retries bone 0 if fast close leaves bank open', async () => {
        const bank = makeStableBank([[526, 9]], () => 'Bones');
        const inv = new Map<number, number>();
        let bankOpen = false;
        let prayerXp = 0;
        let prayerLevel = 1;
        let generation = 1;
        let closeBankCalls = 0;
        const clock = makeTickClock();
        const mkInv = () => {
            const out: { id: number; slot: number; count: number; name: string; optionsWithIndex: { opIndex: number; text: string }[] }[] = [];
            let slot = 0;
            for (const [id, c] of inv) {
                for (let k = 0; k < c; k++) {
                    out.push({ id, slot: slot++, count: 1, name: 'Bones', optionsWithIndex: [{ opIndex: 1, text: 'Bury' }] });
                }
            }
            return out;
        };
        const s: any = {
            name: 'prayer-walk-close-fallback',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - mkInv().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        generation++;
                    }
                } else if (act.type === 'walkTo') {
                    // No-op walkTo without raw packet writer: leaves bankOpen=true so first bury fails.
                } else if (act.type === 'useInventoryItem') {
                    if (bankOpen) return;
                    inv.set(526, (inv.get(526) ?? 0) - 1);
                    const buriedCount = 3 - (inv.get(526) ?? 0);
                    prayerXp = Math.floor(BONE_XP[526]! * buriedCount);
                    if (prayerXp >= 83) prayerLevel = 2;
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3092, worldZ: 3245, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: false },
                    prayers: { activePrayers: Array(15).fill(false), prayerPoints: 10 },
                    inventory: mkInv(),
                }),
                getInventory: mkInv,
                getEquipment: () => [],
                getSkill: (n: string) =>
                    n === 'Hitpoints' ? { level: 10, baseLevel: 10 } : { level: prayerLevel, baseLevel: prayerLevel, experience: prayerXp },
                getSkillXp: () => prayerXp,
            },
            bot: {
                dismissBlockingUI: async () => {},
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runPrayer(s, { target: 43, cap: 200, maximum: 10, reserve: 6, held: true });
            expect(res).toMatchObject({ ok: true, buried: 3 });
            expect(closeBankCalls).toBe(1);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });

    test('brew uses 5-packet presets without Withdraw-X and packs tail ticks across clean -> unf -> pot', async () => {
        const bank = makeStableBank([[199, 8], [227, 8], [221, 8]]);
        const inv = makeStableInv();
        let bankOpen = false;
        let herbXp = 0;
        let herbLevel = 3;
        let generation = 1;
        let botWithdrawCalls = 0;
        const tickMixLog = new Map<number, string[]>();
        const clock = makeTickClock();
        const s: any = {
            name: 'herblore-tail-pack',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            bankObservation: () => ({ generation, at: clock.tick, items: bank.rows() }),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        const take = act.amount === -1 ? Math.min(row.count, 28 - inv.rows().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.addNonStackable(row.id, take);
                        generation++;
                    }
                } else if (act.type === 'bankDeposit') {
                    const item = inv.slots[act.slot];
                    if (item) {
                        const removed = inv.clearAllOf(item.id);
                        bank.add(item.id, removed);
                        generation++;
                    }
                } else if (act.type === 'walkTo') {
                    bankOpen = false;
                    tickMixLog.set(clock.tick, [...(tickMixLog.get(clock.tick) ?? []), 'walk']);
                } else if (act.type === 'useInventoryItem') {
                    const item = inv.slots[act.slot];
                    if (item?.id === 199) {
                        inv.slots[act.slot] = { id: 249, count: 1 };
                        herbXp += 25;
                        tickMixLog.set(clock.tick, [...(tickMixLog.get(clock.tick) ?? []), 'clean']);
                    }
                } else if (act.type === 'useItemOnItem') {
                    const a = inv.slots[act.sourceSlot];
                    const b = inv.slots[act.targetSlot];
                    if (a && b && a.id === 249 && b.id === 227) {
                        inv.slots[act.sourceSlot] = null;
                        inv.slots[act.targetSlot] = { id: 91, count: 1 };
                        tickMixLog.set(clock.tick, [...(tickMixLog.get(clock.tick) ?? []), 'unf']);
                    } else if (a && b && a.id === 91 && b.id === 221) {
                        inv.slots[act.sourceSlot] = null;
                        inv.slots[act.targetSlot] = { id: 121, count: 1 };
                        herbXp += 250;
                        if (herbXp >= 2000) herbLevel = 4;
                        tickMixLog.set(clock.tick, [...(tickMixLog.get(clock.tick) ?? []), 'pot']);
                    }
                }
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: false },
                    equipment: [],
                    inventory: inv.rows(),
                }),
                isBankOpen: () => bankOpen,
                getInventory: () => inv.rows(),
                getBankItems: () => bank.rows(),
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, baseLevel: 10 } : { level: herbLevel, baseLevel: herbLevel, experience: herbXp }),
                getSkillXp: () => herbXp,
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { bankOpen = false; clock.advance(1); return { success: true }; },
                withdrawItem: async () => { botWithdrawCalls++; return { success: true }; },
            },
        };
        const worldSpy = spyOn(botMod, 'getWorld').mockResolvedValue({} as any);
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await brew(s, { name: 'herblore-tail-pack', target: 4, cap: 200, recipe: 'attack', vialBudget: 0, secondaryBudget: 0 });
            expect(res).toMatchObject({ ok: true, brewed: 8 });
            expect(botWithdrawCalls).toBe(0);
            const brewTicks = [...tickMixLog.values()];
            expect(brewTicks).toHaveLength(5);
            expect(brewTicks.some(ops => ops.includes('clean') && ops.includes('unf'))).toBe(true);
            expect(brewTicks.some(ops => ops.includes('unf') && ops.includes('pot'))).toBe(true);
        } finally {
            worldSpy.mockRestore();
            waitUntilSpy.mockRestore();
        }
    });

    test('runSmeltBatch enables Withdraw-All on last steel ingredient (coal) and keeps 4t oplocu default', async () => {
        const nameOf = (id: number) => (id === 440 ? 'Iron ore' : id === 453 ? 'Coal' : id === 2353 ? 'Steel bar' : 'Knife');
        const bank = makeStableBank([[440, 20], [453, 40]], nameOf);
        const inv = makeStableInv(nameOf);
        inv.addNonStackable(946, 1); // 27 free slots -> 9 iron + 18 coal fills all 27 slots
        const pos = { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        let bankOpen = false;
        let generation = 1;
        let xp = 0;
        let oplocuCalls = 0;
        const withdrawPkts: { id: number; amount: number }[] = [];
        const clock = makeTickClock();
        const s: any = {
            name: 'smelt-steel-fast',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            client: { selfSlot: 1, executeBotAction: () => ({ success: true }) },
            bankObservation: () => (bankOpen ? { generation, at: clock.tick, items: bank.rows() } : null),
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        withdrawPkts.push({ id: row.id, amount: act.amount });
                        const take = act.amount === -1 ? Math.min(row.count, 28 - inv.rows().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.addNonStackable(row.id, take);
                        generation++;
                    }
                } else if (act.type === 'bankDeposit') {
                    const item = inv.slots[act.slot];
                    if (item) {
                        const removed = inv.clearAllOf(item.id);
                        bank.add(item.id, removed);
                        generation++;
                    }
                } else if (act.type === 'closeModal') {
                    bankOpen = false;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player: { ...pos },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    inventory: inv.rows(),
                    equipment: [],
                    gameMessages: [],
                    skills: [
                        { name: 'Hitpoints', level: 30, baseLevel: 30 },
                        { name: 'Smithing', level: 99, baseLevel: 99, experience: xp },
                    ],
                }),
                getInventory: () => inv.rows(),
                getEquipment: () => [],
                getDialog: () => null,
                getSkill: (k: string) =>
                    k === 'Hitpoints' ? { name: 'Hitpoints', level: 30, baseLevel: 30 } : { name: 'Smithing', level: 99, baseLevel: 99, experience: xp },
                getSkillXp: () => xp,
                findNearbyLoc: () => ({ id: 2781, x: 3274, z: 3186, name: 'Furnace' }),
                sendUseItemOnLoc: async () => {
                    oplocuCalls++;
                    const iIdx = inv.slots.findIndex(v => v?.id === 440);
                    if (iIdx >= 0) {
                        inv.slots[iIdx] = null;
                        for (let k = 0; k < 2; k++) {
                            const cIdx = inv.slots.findIndex(v => v?.id === 453);
                            if (cIdx >= 0) inv.slots[cIdx] = null;
                        }
                        inv.addNonStackable(2353, 1);
                        xp += 175;
                    }
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; generation++; clock.advance(1); return { success: true }; },
                closeBank: async () => { bankOpen = false; clock.advance(1); return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runSmeltBatch(
                s,
                { bar: 'steel', cap: 200, maximum: 9, reserve: 0, mode: 'exact' },
                {
                    walk: async (x, z) => {
                        pos.worldX = x;
                        pos.worldZ = z;
                        return true;
                    },
                },
            );
            expect(res).toMatchObject({ ok: true, made: 9, banked: 9, conserved: true });
            expect(oplocuCalls).toBe(9);
            // 27 free slots: 9 Iron ore (18 free left) -> 18 Coal uses Withdraw-All (-1) in 1 packet!
            expect(withdrawPkts.filter(p => p.id === 453)).toEqual([{ id: 453, amount: -1 }]);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });

    test('runBronze uses Withdraw-All on Tin ore (last ingredient) and walk-closes before walking to furnace', async () => {
        const nameOf = (id: number) => (id === 436 ? 'Copper ore' : id === 438 ? 'Tin ore' : 'Bronze bar');
        const bank = makeStableBank([[436, 14], [438, 14]], nameOf);
        const inv = makeStableInv(nameOf);
        const pos = { worldX: 3269, worldZ: 3167, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        let bankOpen = false;
        let closeBankCalls = 0;
        let closeBankBeforeFurnace = -1;
        let closeModalBeforeFurnace = 0;
        let xp = 1000;
        const withdrawPkts: { id: number; amount: number }[] = [];
        const clock = makeTickClock();
        const s: any = {
            name: 'bronze-fast',
            tick: () => clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            directBurst: true,
            client: { executeBotAction: async () => {}, selfSlot: 1 },
            direct: async (act: any) => {
                if (act.type === 'bankWithdraw') {
                    const row = bank.findSlot(act.slot);
                    if (row) {
                        withdrawPkts.push({ id: row.id, amount: act.amount });
                        const take = act.amount === -1 ? Math.min(row.count, 28 - inv.rows().length) : Math.min(row.count, act.amount);
                        bank.add(row.id, -take);
                        inv.addNonStackable(row.id, take);
                    }
                } else if (act.type === 'bankDeposit') {
                    const item = inv.slots[act.slot];
                    if (item) {
                        const removed = inv.clearAllOf(item.id);
                        bank.add(item.id, removed);
                    }
                } else if (act.type === 'closeModal' && closeBankBeforeFurnace < 0) {
                    closeModalBeforeFurnace++;
                }
            },
            sdk: {
                config: { gatewayUrl: 'mock', host: 'mock', port: 0 },
                getState: () => ({
                    player: { ...pos },
                    bank: { isOpen: bankOpen, items: bankOpen ? bank.rows() : [] },
                    inventory: inv.rows(),
                }),
                getInventory: () => inv.rows(),
                getDialog: () => ({ isOpen: false, options: [] }),
                getSkill: (n: string) => (n === 'Hitpoints' ? { level: 10, baseLevel: 10 } : { level: 1, baseLevel: 1, experience: xp }),
                getSkillXp: () => xp,
                findNearbyLoc: () => ({ id: 2781, x: 3274, z: 3186, name: 'Furnace' }),
                sendUseItemOnLoc: async () => {
                    const cIdx = inv.slots.findIndex(v => v?.id === 436);
                    const tIdx = inv.slots.findIndex(v => v?.id === 438);
                    if (cIdx >= 0 && tIdx >= 0) {
                        inv.slots[cIdx] = null;
                        inv.slots[tIdx] = { id: 2349, count: 1 };
                        xp += 62;
                    }
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { bankOpen = true; clock.advance(1); return { success: true }; },
                closeBank: async () => { closeBankCalls++; bankOpen = false; clock.advance(1); return { success: true }; },
            },
        };
        const waitUntilSpy = spyOn(ticks, 'waitUntil').mockImplementation(async (_s, pred) => {
            if (pred(undefined as any)) return true;
            clock.advance(1);
            return pred(undefined as any);
        });
        try {
            const res = await runBronze(
                s,
                { cap: 200, maximum: 14, reserve: 0 },
                {
                    walk: async (x, z) => {
                        if (closeBankBeforeFurnace < 0 && x === 3274) closeBankBeforeFurnace = closeBankCalls;
                        pos.worldX = x;
                        pos.worldZ = z;
                        bankOpen = false;
                        return true;
                    },
                },
            );
            expect(res).toMatchObject({ ok: true, made: 14, banked: 14 });
            expect(closeBankBeforeFurnace).toBe(0);
            expect(closeModalBeforeFurnace).toBe(0);
            expect(withdrawPkts.filter(p => p.id === 438)).toEqual([{ id: 438, amount: -1 }]);
        } finally {
            waitUntilSpy.mockRestore();
        }
    });
});
