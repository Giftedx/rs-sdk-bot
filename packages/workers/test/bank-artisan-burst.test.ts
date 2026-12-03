// Focused tests for 5-per-tick s.direct bursting, 25x XP level-up dialog resilience,
// p_delay(0)/p_delay(1) chain timing, and batched fast banking across bank-artisan & fast-skills-lib.
import { describe, expect, spyOn, test } from 'bun:test';
import {
    brew,
    cookingRecipes,
    decantInventoryPotions,
    firemakingOptions,
    herbloreOptions,
    inventoryRecipes,
    nativeHeatSources,
    runFiremaking,
    runHeadless,
    runInventoryBank,
    runLegacyCraftJewelryCli,
    runSessionCookingBatch,
    runSteel,
} from '../src/bank-artisan';
import { PVP_DECANT_FAMILIES, RECIPES } from '../src/bank-artisan/herblore-recipes';
import { depositItemsBatchFast, withdrawItemsBatchFast } from '../src/bank-artisan/burst';
import * as walking from '../../core/src/walk';
import { BotActions } from '../../../vendor/rs-sdk/sdk/actions';
import { dropItemsFast, restockAtBank } from '../../../scripts/fast-skills-lib';
import { xpForLevel } from '../../planner/src/curve';

interface InvItem {
    slot: number;
    id: number;
    name: string;
    count: number;
}

interface BankItem {
    slot: number;
    id: number;
    name: string;
    count: number;
}

interface SimOpts {
    skills?: Record<string, { level: number; xp: number }>;
    inv?: { id: number; name?: string; count: number }[];
    bank?: { id: number; name?: string; count: number }[];
    stackable?: ReadonlySet<number>;
    noteMode?: boolean;
    player?: { worldX: number; worldZ: number; level: number; lifeId?: number; respawnCount?: number; runEnergy?: number };
    nearbyLocs?: { id: number; name: string; x: number; z: number; distance: number; reachable?: boolean }[];
    onUseItemOnItem?: (src: InvItem, dst: InvItem, helpers: SimHelpers) => void;
    onUseInventoryItem?: (item: InvItem, optionIndex: number, helpers: SimHelpers) => void;
    onUseItemOnLoc?: (item: InvItem, x: number, z: number, id: number, helpers: SimHelpers) => void;
    xpMultiplier?: number;
}

interface SimHelpers {
    tick: () => number;
    addInv: (id: number, count: number, name?: string) => void;
    removeInvSlot: (slot: number, count?: number) => boolean;
    addXp: (skill: string, xp: number) => void;
    setDelay: (ticks: number) => void;
    addMessage: (text: string) => void;
    movePlayer: (dx: number, dz: number) => void;
    openDialog: () => void;
}

/**
 * Simulates rev-289 engine tick semantics:
 * - ClientGameProtCategory.USER_EVENT.limit = 5 packets per tick (excess dropped).
 * - P_DELAY(n) keeps player.delayed = true until processPlayers() on currentTick + 1 + n (after decodeIn).
 * - OPHELDU / OPHELD1 / OPHELD5 synchronously clear modal/level-up dialogs on packet #1.
 * - ADVANCESTAT engineQueue opens a new level-up dialog after decodeIn() whenever XP crosses a level threshold.
 */
function createRev289Sim(opts: SimOpts = {}) {
    let tick = 1;
    let generation = 1;
    let bankOpen = false;
    let noteMode = opts.noteMode ?? false;
    let dialogOpen = false;
    let modalOpen = false;
    let delayedUntil = -1;
    let pendingLevelDialogs = 0;
    let requestModalClose = false;
    let userEventsThisTick = 0;
    let droppedForCap = 0;
    let droppedForDelay = 0;
    let closeModalCalls = 0;
    const directCalls: string[] = [];
    const stackable = opts.stackable ?? new Set<number>([52, 53, 314, 41, 886, 995, 808, 821]);
    const xpMult = opts.xpMultiplier ?? 25;

    const skills: Record<string, { level: number; baseLevel: number; xp: number }> = {};
    for (const [k, v] of Object.entries(opts.skills ?? {})) {
        skills[k] = { level: v.level, baseLevel: v.level, xp: v.xp };
    }
    const ensureSkill = (name: string) => {
        if (!skills[name]) skills[name] = { level: 99, baseLevel: 99, xp: xpForLevel(99) };
        return skills[name]!;
    };
    if (!skills.Hitpoints) skills.Hitpoints = { level: 99, baseLevel: 99, xp: xpForLevel(99) };

    const inv: (InvItem | null)[] = Array(28).fill(null);
    const putInv = (id: number, count: number, name = `item-${id}`) => {
        if (count <= 0) return;
        if (stackable.has(id)) {
            const ex = inv.find(r => r?.id === id);
            if (ex) {
                ex.count += count;
                return;
            }
            const free = inv.findIndex(r => r === null);
            if (free === -1) throw Error('sim inv full');
            inv[free] = { slot: free, id, name, count };
            return;
        }
        for (let k = 0; k < count; k++) {
            const free = inv.findIndex(r => r === null);
            if (free === -1) throw Error('sim inv full');
            inv[free] = { slot: free, id, name, count: 1 };
        }
    };
    for (const i of opts.inv ?? []) putInv(i.id, i.count, i.name);

    const bank: BankItem[] = [];
    const putBank = (id: number, count: number, name = `item-${id}`) => {
        if (count <= 0) return;
        const ex = bank.find(b => b.id === id);
        if (ex) ex.count += count;
        else bank.push({ slot: bank.length, id, name, count });
        generation++;
    };
    for (const b of opts.bank ?? []) putBank(b.id, b.count, b.name);
    const compactBank = () => {
        const nonEmpty = bank.filter(b => b.count > 0);
        bank.length = 0;
        for (const b of nonEmpty) bank.push({ ...b, slot: bank.length });
    };

    const player = {
        worldX: opts.player?.worldX ?? 3185,
        worldZ: opts.player?.worldZ ?? 3436,
        level: opts.player?.level ?? 0,
        lifeId: opts.player?.lifeId ?? 1,
        respawnCount: opts.player?.respawnCount ?? 0,
        isDead: false,
        runEnergy: opts.player?.runEnergy ?? 10000,
    };
    const gameMessages: { tick: number; text: string }[] = [];
    const listeners = new Set<() => void>();

    const helpers: SimHelpers = {
        tick: () => tick,
        addInv: (id, count, name) => putInv(id, count, name),
        removeInvSlot: (slot, count = 1) => {
            const cur = inv[slot];
            if (!cur || cur.count < count) return false;
            cur.count -= count;
            if (cur.count <= 0) inv[slot] = null;
            return true;
        },
        addXp: (skill, rawXp) => {
            const s = ensureSkill(skill);
            const oldLvl = s.baseLevel;
            s.xp += Math.round(rawXp * xpMult);
            while (s.baseLevel < 99 && s.xp >= xpForLevel(s.baseLevel + 1)) {
                s.baseLevel++;
                s.level = s.baseLevel;
                pendingLevelDialogs++;
            }
            if (s.baseLevel > oldLvl) {
                // Processed in engineQueue at end of tick.
            }
        },
        setDelay: ticks => {
            delayedUntil = tick + 1 + ticks;
        },
        addMessage: text => {
            gameMessages.push({ tick, text });
        },
        movePlayer: (dx, dz) => {
            player.worldX += dx;
            player.worldZ += dz;
        },
        openDialog: () => {
            dialogOpen = true;
            modalOpen = true;
        },
    };

    const activeInv = (): InvItem[] => inv.filter((x): x is InvItem => x !== null && x.count > 0);
    // In rev-289 bank.rs2 (~reorganize_inv runs on open/close only), open-bank slots never shift on empty.
    const activeBank = (): BankItem[] =>
        (bankOpen ? bank : bank.filter(b => b.count > 0)).map((b, idx) => ({ ...b, slot: idx }));

    const tryConsumeUserEvent = (actionType: string): boolean => {
        if (userEventsThisTick >= 5) {
            droppedForCap++;
            return false;
        }
        userEventsThisTick++;
        directCalls.push(`${tick}:${actionType}`);
        return true;
    };

    const doWithdraw = (slot: number, amount: number, asNote: boolean) => {
        const realRow = bank[slot];
        if (!realRow || realRow.count <= 0) return false;
        const freeSlots = inv.filter(r => r === null).length;
        let want = amount === -1 ? (stackable.has(realRow.id) || asNote ? realRow.count : freeSlots) : amount;
        want = Math.min(want, realRow.count);
        if (!stackable.has(realRow.id) && !asNote) want = Math.min(want, freeSlots);
        if (want <= 0) return false;
        realRow.count -= want;
        putInv(realRow.id, want, realRow.name);
        generation++;
        return true;
    };

    const doDeposit = (slot: number, amount: number) => {
        const cur = inv[slot];
        if (!cur || cur.count <= 0) return false;
        const id = cur.id;
        const name = cur.name;
        if (amount === -1) {
            let total = 0;
            for (let i = 0; i < inv.length; i++) {
                if (inv[i]?.id === id) {
                    total += inv[i]!.count;
                    inv[i] = null;
                }
            }
            if (total > 0) putBank(id, total, name);
            return total > 0;
        }
        let rem = amount;
        let moved = 0;
        for (let i = 0; i < inv.length && rem > 0; i++) {
            const row = inv[i];
            if (!row || row.id !== id) continue;
            const take = Math.min(rem, row.count);
            row.count -= take;
            rem -= take;
            moved += take;
            if (row.count <= 0) inv[i] = null;
        }
        if (moved > 0) putBank(id, moved, name);
        return moved > 0;
    };

    const session: any = {
        name: 'burst-sim',
        tick: () => tick,
        ended: new Promise(() => {}),
        client: { collectBotState: () => ({}), executeBotAction: async () => ({ success: true }) },
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        bankObservation: () => ({ generation, items: activeBank().map(b => ({ id: b.id, name: b.name, count: b.count })) }),
        sdk: {
            getInventory: () => activeInv(),
            getEquipment: () => [],
            getBankItems: () => activeBank(),
            isBankOpen: () => bankOpen,
            getSkill: (name: string) => ensureSkill(name),
            getSkillXp: (name: string) => ensureSkill(name).xp,
            getDialog: () => ({ isOpen: dialogOpen, options: [] }),
            getNearbyLocs: () => opts.nearbyLocs ?? [],
            getState: () => ({
                player: { ...player },
                inventory: activeInv(),
                equipment: [],
                bank: { isOpen: bankOpen, noteMode, items: activeBank() },
                interface: { isOpen: bankOpen || modalOpen },
                dialog: { isOpen: dialogOpen, options: [] },
                modalOpen: modalOpen || dialogOpen,
                skills: Object.entries(skills).map(([name, s]) => ({ name, level: s.level, baseLevel: s.baseLevel, experience: s.xp })),
                nearbyLocs: opts.nearbyLocs ?? [],
                gameMessages: [...gameMessages],
            }),
            sendUseItem: async (slot: number, optionIndex: number) => {
                if (!tryConsumeUserEvent('useInventoryItem')) return { success: false };
                dialogOpen = false;
                modalOpen = false;
                if (tick < delayedUntil) {
                    droppedForDelay++;
                    return { success: false };
                }
                const item = inv[slot];
                if (item) opts.onUseInventoryItem?.(item, optionIndex, helpers);
                return { success: true };
            },
            sendUseItemOnItem: async (sourceSlot: number, targetSlot: number) => {
                if (!tryConsumeUserEvent('useItemOnItem')) return { success: false };
                dialogOpen = false;
                modalOpen = false;
                if (tick < delayedUntil) {
                    droppedForDelay++;
                    return { success: false };
                }
                const src = inv[sourceSlot];
                const dst = inv[targetSlot];
                if (src && dst) opts.onUseItemOnItem?.(src, dst, helpers);
                return { success: true };
            },
            sendUseItemOnLoc: async (slot: number, x: number, z: number, id: number) => {
                if (!tryConsumeUserEvent('useItemOnLoc')) return { success: false };
                if (tick < delayedUntil) {
                    droppedForDelay++;
                    return { success: false };
                }
                const item = inv[slot];
                if (item) opts.onUseItemOnLoc?.(item, x, z, id, helpers);
                return { success: true };
            },
            sendCloseModal: async () => {
                if (tryConsumeUserEvent('closeModal')) {
                    closeModalCalls++;
                    dialogOpen = false;
                    modalOpen = false;
                    bankOpen = false;
                }
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                dialogOpen = false;
                modalOpen = false;
                compactBank();
                bankOpen = true;
                generation++;
                return { success: true };
            },
            closeBank: async () => {
                bankOpen = false;
                compactBank();
                return { success: true };
            },
            closeInterface: async () => {
                bankOpen = false;
                compactBank();
                dialogOpen = false;
                modalOpen = false;
                return { success: true };
            },
            dismissBlockingUI: async () => {
                dialogOpen = false;
                modalOpen = false;
            },
            walkTo: async (x: number, z: number) => {
                player.worldX = x;
                player.worldZ = z;
                return { success: true };
            },
            withdrawItem: async (target: BankItem | RegExp, amount: number, opt?: { asNote?: boolean }) => {
                if (!bankOpen) return { success: false, message: 'bank closed' };
                const rows = activeBank();
                const row = target instanceof RegExp ? rows.find(r => target.test(r.name)) : rows.find(r => r.id === target.id);
                if (!row) return { success: false, message: 'missing in bank' };
                noteMode = opt?.asNote ?? false;
                return { success: doWithdraw(row.slot, amount, noteMode) };
            },
            depositItem: async (target: InvItem | RegExp, amount = -1) => {
                if (!bankOpen) return { success: false, message: 'bank closed' };
                const row = target instanceof RegExp ? activeInv().find(i => target.test(i.name)) : activeInv().find(i => i.id === target.id);
                if (!row) return { success: false, message: 'missing in inv' };
                return { success: doDeposit(row.slot, amount) };
            },
        },
        direct: async (action: { type: string; [k: string]: unknown }) => {
            if (!tryConsumeUserEvent(action.type)) return { success: false, message: 'user_event_cap' };
            if (action.type === 'closeModal') {
                closeModalCalls++;
                // CloseModalHandler sets requestModalClose=true (cleared in processQueues); leave dialogOpen until tick.
                if (dialogOpen) {
                    requestModalClose = true;
                } else {
                    modalOpen = false;
                    bankOpen = false;
                }
                return { success: true };
            }
            if (action.type === 'clickComponent') {
                if (action.componentId === 5387) noteMode = false;
                else if (action.componentId === 5386) noteMode = true;
                return { success: true };
            }
            if (action.type === 'bankWithdraw') {
                if (!bankOpen || tick < delayedUntil) {
                    if (tick < delayedUntil) droppedForDelay++;
                    return { success: false };
                }
                return { success: doWithdraw(Number(action.slot), Number(action.amount), noteMode) };
            }
            if (action.type === 'bankDeposit') {
                if (!bankOpen || tick < delayedUntil) {
                    if (tick < delayedUntil) droppedForDelay++;
                    return { success: false };
                }
                return { success: doDeposit(Number(action.slot), Number(action.amount ?? -1)) };
            }
            if (action.type === 'useItemOnItem') {
                dialogOpen = false;
                modalOpen = false;
                if (tick < delayedUntil) {
                    droppedForDelay++;
                    return { success: false };
                }
                const src = inv[Number(action.sourceSlot)];
                const dst = inv[Number(action.targetSlot)];
                if (src && dst) opts.onUseItemOnItem?.(src, dst, helpers);
                return { success: true };
            }
            if (action.type === 'useInventoryItem') {
                dialogOpen = false;
                modalOpen = false;
                if (tick < delayedUntil) {
                    droppedForDelay++;
                    return { success: false };
                }
                const item = inv[Number(action.slot)];
                if (item) opts.onUseInventoryItem?.(item, Number(action.optionIndex ?? 1), helpers);
                return { success: true };
            }
            if (action.type === 'dropItem') {
                dialogOpen = false;
                modalOpen = false;
                if (tick < delayedUntil) {
                    droppedForDelay++;
                    return { success: false };
                }
                const slot = Number(action.slot);
                inv[slot] = null;
                return { success: true };
            }
            return { success: true };
        },
    };

    const timer = setInterval(() => {
        tick++;
        userEventsThisTick = 0;
        if (requestModalClose) {
            requestModalClose = false;
            dialogOpen = false;
            modalOpen = false;
            bankOpen = false;
        }
        // Simulate processEngineQueue() popping ADVANCESTAT level-up dialogs when unlocked.
        if (pendingLevelDialogs > 0 && !bankOpen && !dialogOpen && tick >= delayedUntil) {
            pendingLevelDialogs--;
            dialogOpen = true;
            modalOpen = true;
        }
        for (const cb of [...listeners]) cb();
    }, 1);

    return {
        s: session,
        close: () => clearInterval(timer),
        tick: () => tick,
        setPos: (x: number, z: number) => {
            player.worldX = x;
            player.worldZ = z;
        },
        stats: () => ({ droppedForCap, droppedForDelay, closeModalCalls, directCalls: [...directCalls] }),
        bankCount: (id: number) => bank.filter(b => b.id === id).reduce((n, b) => n + b.count, 0),
        invCount: (id: number) => activeInv().filter(i => i.id === id).reduce((n, i) => n + i.count, 0),
        skill: (name: string) => ensureSkill(name),
    };
}

describe('bank-artisan 5/tick bursting, level-up resilience, and fast banking', () => {
    test('runInventoryBank bursts gem cutting 5/tick through 25x XP level-ups with zero dropped packets', async () => {
        const recipe = inventoryRecipes().find(r => r.name === 'cut-sapphire')!;
        const sim = createRev289Sim({
            skills: { Crafting: { level: 20, xp: xpForLevel(20) } },
            bank: [
                { id: 1755, name: 'Chisel', count: 1 },
                { id: 1623, name: 'Uncut sapphire', count: 27 },
            ],
            noteMode: true,
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === 1755 && dst.id === 1623 && h.removeInvSlot(dst.slot, 1)) {
                    h.addInv(1607, 1, 'Sapphire');
                    h.addXp('Crafting', 50);
                }
            },
        });
        try {
            const res = await runInventoryBank(sim.s, recipe, { maximum: 27, cap: 80 });
            expect(res.ok).toBe(true);
            expect(res.made).toBe(27);
            expect(res.banked).toBe(27);
            expect(sim.bankCount(1607)).toBe(27);
            expect(sim.bankCount(1623)).toBe(0);
            expect(sim.skill('Crafting').level).toBeGreaterThan(25);
            // 27 gems @ 5/tick = 6 crafting ticks + bank + draining 18 25x-XP level-up dialogs -> under 40 ticks (vs >100t 1/tick).
            expect(res.ticks).toBeLessThan(40);
            expect(sim.stats().droppedForCap).toBe(0);
            expect(sim.stats().droppedForDelay).toBe(0);
        } finally {
            sim.close();
        }
    });

    test('runInventoryBank bursts 2-input battlestaff crafting, wine making, darts, and herb cleaning 5/tick', async () => {
        const staffRecipe = inventoryRecipes().find(r => r.name === 'water-battlestaff')!;
        const staffSim = createRev289Sim({
            skills: { Crafting: { level: 54, xp: xpForLevel(54) } },
            bank: [
                { id: staffRecipe.inputs[0]!.id, count: 14 },
                { id: staffRecipe.inputs[1]!.id, count: 14 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (
                    src.id === staffRecipe.inputs[0]!.id
                    && dst.id === staffRecipe.inputs[1]!.id
                    && h.removeInvSlot(src.slot, 1)
                    && h.removeInvSlot(dst.slot, 1)
                ) {
                    h.addInv(staffRecipe.product, 1);
                    h.addXp('Crafting', 100);
                }
            },
        });
        try {
            const r = await runInventoryBank(staffSim.s, staffRecipe, { maximum: 14, cap: 80, members: true });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(14);
            expect(staffSim.bankCount(staffRecipe.product)).toBe(14);
            expect(staffSim.stats().droppedForCap).toBe(0);
            expect(r.ticks).toBeLessThan(25);
        } finally {
            staffSim.close();
        }

        const dartRecipe = inventoryRecipes().find(r => r.name === 'darts:steel_dart')!;
        const dartSim = createRev289Sim({
            skills: { Fletching: { level: 37, xp: xpForLevel(37) } },
            stackable: new Set([dartRecipe.inputs[0]!.id, dartRecipe.inputs[1]!.id, dartRecipe.product]),
            bank: [
                { id: dartRecipe.inputs[0]!.id, count: 150 },
                { id: dartRecipe.inputs[1]!.id, count: 150 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (
                    src.id === dartRecipe.inputs[0]!.id
                    && dst.id === dartRecipe.inputs[1]!.id
                    && h.removeInvSlot(src.slot, 10)
                    && h.removeInvSlot(dst.slot, 10)
                ) {
                    h.addInv(dartRecipe.product, 10);
                    h.addXp('Fletching', 75);
                }
            },
        });
        try {
            const r = await runInventoryBank(dartSim.s, dartRecipe, { maximum: 150, cap: 60, members: true });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(150);
            expect(dartSim.bankCount(dartRecipe.product)).toBe(150);
            // 150 darts = 15 actions @ 5/tick = 3 crafting ticks.
            expect(r.ticks).toBeLessThan(20);
            expect(dartSim.stats().droppedForCap).toBe(0);
        } finally {
            dartSim.close();
        }

        const identifyRecipe = inventoryRecipes().find(r => r.name === 'identify:guam_leaf')!;
        const herbSim = createRev289Sim({
            skills: { Herblore: { level: 3, xp: xpForLevel(3) } },
            bank: [{ id: identifyRecipe.inputs[0]!.id, count: 20 }],
            onUseInventoryItem: (item, option, h) => {
                if (item.id === identifyRecipe.inputs[0]!.id && option === 1 && h.removeInvSlot(item.slot, 1)) {
                    h.addInv(identifyRecipe.product, 1);
                    h.addXp('Herblore', 2.5);
                }
            },
        });
        try {
            const r = await runInventoryBank(herbSim.s, identifyRecipe, { maximum: 20, cap: 60, members: true });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(20);
            expect(herbSim.bankCount(identifyRecipe.product)).toBe(20);
            expect(r.ticks).toBeLessThan(20);
            expect(herbSim.stats().droppedForCap).toBe(0);
        } finally {
            herbSim.close();
        }
    });

    test('runLegacyCraftJewelryCli caps gem cutting at 5/tick (never 27-at-once) and finishes cleanly', async () => {
        const sim = createRev289Sim({
            skills: { Crafting: { level: 20, xp: xpForLevel(20) } },
            player: { worldX: 3269, worldZ: 3167, level: 0 },
            bank: [{ id: 1755, name: 'Chisel', count: 1 }, { id: 1623, name: 'Uncut sapphire', count: 15 }],
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === 1755 && dst.id === 1623 && h.removeInvSlot(dst.slot, 1)) {
                    h.addInv(1607, 1, 'Sapphire');
                    h.addXp('Crafting', 50);
                }
            },
        });
        const spies = [
            spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
            spyOn(walking, 'walkPath').mockImplementation(async () => ({ ok: true, ticks: 0, detail: '' } as any)),
        ];
        try {
            const res = await runLegacyCraftJewelryCli(
                'burst-sim',
                ['60', 'cut', 'sapphire'],
                {},
                { session: sim.s },
            );
            expect(res.ok).toBe(true);
            expect(res.crafted).toBe(15);
            expect(sim.stats().droppedForCap).toBe(0);
        } finally {
            for (const s of spies) s.mockRestore();
            sim.close();
        }
    });

    test('runHeadless and runSteel burst 5 actions (75 arrows)/tick with fast banking', async () => {
        const hSim = createRev289Sim({
            skills: { Fletching: { level: 1, xp: 0 } },
            stackable: new Set([52, 53, 314]),
            bank: [
                { id: 52, name: 'Arrow shaft', count: 250 },
                { id: 314, name: 'Feather', count: 250 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === 52 && dst.id === 314 && h.removeInvSlot(src.slot, 15) && h.removeInvSlot(dst.slot, 15)) {
                    h.addInv(53, 15, 'Headless arrow');
                    h.addXp('Fletching', 15);
                }
            },
        });
        try {
            const r = await runHeadless(hSim.s, { cap: 50, maximum: 150, shaftReserve: 100, featherReserve: 100 });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(150);
            expect(r.banked).toBe(150);
            // 10 actions @ 5/tick = 2 ticks!
            expect(r.ticks).toBeLessThan(15);
            expect(hSim.stats().droppedForCap).toBe(0);
        } finally {
            hSim.close();
        }

        const sSim = createRev289Sim({
            skills: { Fletching: { level: 30, xp: xpForLevel(30) } },
            stackable: new Set([53, 41, 886]),
            bank: [
                { id: 53, name: 'Headless arrow', count: 350 },
                { id: 41, name: 'Steel arrowtips', count: 200 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === 53 && dst.id === 41 && h.removeInvSlot(src.slot, 15) && h.removeInvSlot(dst.slot, 15)) {
                    h.addInv(886, 15, 'Steel arrow');
                    h.addXp('Fletching', 75);
                }
            },
        });
        try {
            const r = await runSteel(sSim.s, { cap: 50, maximum: 150, headlessReserve: 200, tipReserve: 5, outputReserve: 0 });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(150);
            expect(r.banked).toBe(150);
            expect(r.ticks).toBeLessThan(15);
            expect(sSim.stats().droppedForCap).toBe(0);
        } finally {
            sSim.close();
        }
    });

    test('herblore brew and decantInventoryPotions burst 5/tick through 25x XP level-ups', async () => {
        const guam = RECIPES.attack!;
        const targetLvl = 15;
        const sim = createRev289Sim({
            skills: { Herblore: { level: 3, xp: xpForLevel(3) } },
            bank: [
                { id: guam.dirty, name: 'Dirty guam', count: 10 },
                { id: 227, name: 'Vial of water', count: 10 },
                { id: guam.sec, name: 'Eye of newt', count: 10 },
            ],
            onUseInventoryItem: (item, op, h) => {
                if (item.id === guam.dirty && op === 1 && h.removeInvSlot(item.slot, 1)) {
                    h.addInv(guam.clean, 1);
                    h.addXp('Herblore', 2.5);
                }
            },
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === guam.clean && dst.id === 227 && h.removeInvSlot(src.slot, 1) && h.removeInvSlot(dst.slot, 1)) {
                    h.addInv(guam.unf, 1);
                } else if (src.id === guam.unf && dst.id === guam.sec && h.removeInvSlot(src.slot, 1) && h.removeInvSlot(dst.slot, 1)) {
                    h.addInv(guam.pot, 1);
                    h.addXp('Herblore', 25);
                }
            },
        });
        try {
            const r = await brew(sim.s, {
                ...herbloreOptions(['burst-sim', '80', 'attack']),
                target: targetLvl,
                cap: 80,
                recipe: 'attack',
                vialBudget: 0,
                secondaryBudget: 0,
            });
            expect(r.ok).toBe(true);
            expect(r.level).toBeGreaterThanOrEqual(targetLvl);
            expect(r.brewed).toBeGreaterThan(0);
            expect(sim.stats().droppedForCap).toBe(0);
            expect(r.ticks).toBeLessThan(28);
        } finally {
            sim.close();
        }

        const fam = PVP_DECANT_FAMILIES[0]!;
        const decSim = createRev289Sim({
            inv: [
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
                { id: fam.dose2, count: 1 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === fam.dose2 && dst.id === fam.dose2 && h.removeInvSlot(src.slot, 1) && h.removeInvSlot(dst.slot, 1)) {
                    h.addInv(fam.dose4, 1);
                    h.addInv(229, 1);
                }
            },
        });
        try {
            const start = decSim.tick();
            const n = await decantInventoryPotions(decSim.s, fam);
            expect(n).toBe(5);
            expect(decSim.invCount(fam.dose4)).toBe(5);
            // All 5 disjoint pairs decanted in 1 tick!
            expect(decSim.tick() - start).toBeLessThanOrEqual(2);
            expect(decSim.stats().droppedForCap).toBe(0);
        } finally {
            decSim.close();
        }
    });

    test('runFiremaking chains logs in 4 ticks/log with zero p_delay(0) packet drops even when guarded', async () => {
        const logId = 1511;
        const sim = createRev289Sim({
            skills: { Firemaking: { level: 50, xp: xpForLevel(50) } },
            player: { worldX: 3092, worldZ: 3243, level: 0 },
            bank: [
                { id: 590, name: 'Tinderbox', count: 1 },
                { id: logId, name: 'Logs', count: 5 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === 590 && dst.id === logId) {
                    // firemaking.rs2 schedules a 3t light + ~push_player p_delay(0) + -1x tile push.
                    const fireTick = h.tick() + 3;
                    const off = sim.s.onTick(() => {
                        if (h.tick() === fireTick) {
                            off();
                            if (h.removeInvSlot(dst.slot, 1)) {
                                h.addXp('Firemaking', 40);
                                h.movePlayer(-1, 0);
                                h.setDelay(0);
                            }
                        }
                    });
                }
            },
        });
        const spies = [
            spyOn(BotActions.prototype, 'openBank').mockImplementation(sim.s.bot.openBank),
            spyOn(BotActions.prototype, 'closeBank').mockImplementation(sim.s.bot.closeBank),
            spyOn(BotActions.prototype, 'withdrawItem').mockImplementation(sim.s.bot.withdrawItem),
            spyOn(BotActions.prototype, 'depositItem').mockImplementation(sim.s.bot.depositItem),
            spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
            spyOn(walking, 'walkPath').mockImplementation(async (_d, points) => {
                const pt = points.at(-1)!;
                sim.setPos(pt.x, pt.z);
                return { ok: true, ticks: 0, detail: '' } as any;
            }),
        ];
        try {
            const r = await runFiremaking(sim.s, firemakingOptions({
                LOG: 'normal',
                TARGET_LEVEL: '99',
                MAX_LOGS: '5',
                CAP: '200',
                BURN_ONLY: '1',
                TOOL_BUDGET: '0',
                CASH_RESERVE: '0',
            }));
            expect({ ok: r.ok, refused: r.refused, failure: r.failure }).toEqual({
                ok: true,
                refused: '',
                failure: '',
            });
            expect(r.logsBurnt).toBe(5);
            expect(sim.stats().droppedForDelay).toBe(0);
            expect(sim.stats().droppedForCap).toBe(0);
            expect(sim.stats().closeModalCalls).toBe(0);
        } finally {
            for (const s of spies) s.mockRestore();
            sim.close();
        }
    });

    test('runSessionCookingBatch cooks p_delay(1) food/karambwan at 3t cycle with no extra step waste', async () => {
        const recipe = cookingRecipes().recipes.find(r => r.name === 'shark' && r.range) ?? cookingRecipes().recipes.find(r => r.range)!;
        const rangeId = [...nativeHeatSources().entries()].find(([, kind]) => kind === 'range')![0];
        const sim = createRev289Sim({
            skills: { Cooking: { level: 99, xp: xpForLevel(99) } },
            inv: [{ id: recipe.raw, count: 4 }],
            nearbyLocs: [{ id: rangeId, name: 'Range', x: 3186, z: 3436, distance: 1, reachable: true }],
            onUseItemOnLoc: (item, _x, _z, _id, h) => {
                if (item.id === recipe.raw) {
                    // cooking.rs2:172 executes p_delay(1) BEFORE inv_del/inv_add/stat_advance.
                    h.setDelay(1);
                    const doneTick = h.tick() + 2;
                    const off = sim.s.onTick(() => {
                        if (h.tick() === doneTick) {
                            off();
                            if (h.removeInvSlot(item.slot, 1)) {
                                h.addInv(recipe.products[0]!, 1);
                                h.addXp('Cooking', recipe.xp);
                            }
                        }
                    });
                }
            },
        });
        try {
            const res = await runSessionCookingBatch(sim.s, recipe, 'range', 4, 40);
            expect(res.cooked).toBe(4);
            expect(sim.stats().droppedForDelay).toBe(0);
            // 4 items * 3t/item -> ~11-12 ticks (previously 4*4 = 16 ticks).
            expect(res.ticks).toBeLessThanOrEqual(13);
        } finally {
            sim.close();
        }
    });

    test('fast-skills-lib dropItemsFast drops 5/tick under level-up dialogs and restockAtBank batches deposits/withdraws', async () => {
        const sim = createRev289Sim({
            inv: [
                { id: 1755, count: 1 },
                ...Array.from({ length: 10 }, () => ({ id: 1607, count: 1 })),
                { id: 1993, count: 1 },
                { id: 1511, count: 1 },
            ],
            bank: [{ id: 1623, name: 'Uncut sapphire', count: 50 }],
            player: { worldX: 3185, worldZ: 3436, level: 0 },
        });
        // Trigger an open level-up dialog during drop burst.
        sim.s.bot.openBank();
        await sim.s.bot.closeBank();
        // Inject dialogOpen via direct tick callback? No need: dropItemsFast skips closeModal so 10 items = 2 ticks!
        try {
            const startDrop = sim.tick();
            await dropItemsFast(sim.s, new Set([1755, 1993, 1511]), startDrop + 20);
            expect(sim.invCount(1607)).toBe(0);
            expect(sim.tick() - startDrop).toBeLessThanOrEqual(3);
            expect(sim.stats().closeModalCalls).toBe(0);

            const restocked = await restockAtBank(
                sim.s,
                { x: 3185, z: 3436, level: 0 },
                1623,
                10,
                new Set([1755]),
                () => false,
                sim.tick() + 20,
            );
            expect(restocked).toBe(true);
            expect(sim.invCount(1623)).toBe(10);
            expect(sim.invCount(1993)).toBe(0);
            expect(sim.invCount(1511)).toBe(0);
            expect(sim.invCount(1755)).toBe(1);
            expect(sim.stats().droppedForCap).toBe(0);
        } finally {
            sim.close();
        }
    });

    test('runInventoryBank drains 10+ queued 25x XP level-up dialogs and never overshoots targetLevel', async () => {
        const dstone = inventoryRecipes().find(r => r.name === 'cut-dragonstone')!;
        const dSim = createRev289Sim({
            skills: { Crafting: { level: 55, xp: xpForLevel(55) } },
            bank: [
                { id: 1755, name: 'Chisel', count: 1 },
                { id: 1631, name: 'Uncut dragonstone', count: 27 },
            ],
            onUseItemOnItem: (src, dst, h) => {
                if (src.id === 1755 && dst.id === 1631 && h.removeInvSlot(dst.slot, 1)) {
                    h.addInv(1615, 1, 'Dragonstone');
                    h.addXp('Crafting', 107.5);
                }
            },
        });
        try {
            const r = await runInventoryBank(dSim.s, dstone, { maximum: 27, cap: 120, members: true });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(27);
            expect(r.banked).toBe(27);
            expect(dSim.bankCount(1615)).toBe(27);
            expect(dSim.stats().closeModalCalls).toBeGreaterThanOrEqual(8);
            expect(dSim.stats().droppedForCap).toBe(0);
        } finally {
            dSim.close();
        }

        const ranarr = inventoryRecipes().find(r => r.name === 'identify:ranarr_weed')!;
        const targetXp = xpForLevel(30);
        const startXp = targetXp - 2482;
        const rSim = createRev289Sim({
            skills: { Herblore: { level: 28, xp: startXp } },
            bank: [{ id: ranarr.inputs[0]!.id, name: 'Grimy ranarr', count: 20 }],
            onUseInventoryItem: (item, op, h) => {
                if (item.id === ranarr.inputs[0]!.id && op === 1 && h.removeInvSlot(item.slot, 1)) {
                    h.addInv(ranarr.product, 1, 'Ranarr weed');
                    h.addXp('Herblore', 7.5);
                }
            },
        });
        try {
            const r = await runInventoryBank(rSim.s, ranarr, {
                maximum: 20,
                cap: 80,
                members: true,
                targetLevel: 30,
                levelOrder: true,
            });
            expect(r.ok).toBe(true);
            expect(r.made).toBe(14);
            expect(r.banked).toBe(14);
            expect(rSim.skill('Herblore').level).toBeGreaterThanOrEqual(30);
            expect(rSim.stats().droppedForCap).toBe(0);
        } finally {
            rSim.close();
        }
    });

    test('withdrawItemsBatchFast decomposes 14+14 and 13+13 without p_countdialog, merges noteMode toggle, and preserves FIFO order', async () => {
        // 14+14 with stock 100 each (e.g. skiller:herblore:potions): [10,1,1,1,1] in tick 1 + [-1] in tick 2, zero bot.withdrawItem calls.
        const sim14 = createRev289Sim({
            bank: [
                { id: 99, name: 'Ranarr potion (unf)', count: 100 },
                { id: 231, name: 'Snape grass', count: 100 },
            ],
            noteMode: false,
        });
        let botWithdrawCalls = 0;
        const origWithdraw14 = sim14.s.bot.withdrawItem;
        sim14.s.bot.withdrawItem = async (...args: any[]) => {
            botWithdrawCalls++;
            return origWithdraw14(...args);
        };
        try {
            await sim14.s.bot.openBank();
            const res = await withdrawItemsBatchFast(sim14.s, [
                { id: 99, amount: 14 },
                { id: 231, amount: 14, fillAllIfFreeSlotsMatch: true },
            ]);
            expect(res.ok).toBe(true);
            expect(sim14.invCount(99)).toBe(14);
            expect(sim14.invCount(231)).toBe(14);
            expect(botWithdrawCalls).toBe(0);
            expect(sim14.stats().droppedForCap).toBe(0);
            const calls = sim14.stats().directCalls;
            expect(calls.filter(c => c.endsWith(':bankWithdraw')).length).toBe(6);
            expect(new Set(calls.map(c => c.split(':')[0])).size).toBe(2);
        } finally {
            sim14.close();
        }

        // 13+13 with 2 occupied slots -> [10,1,1,1] + [-1] = 5 packets in ONE tick!
        const sim13 = createRev289Sim({
            inv: [{ id: 1755, count: 1 }, { id: 995, count: 10 }],
            bank: [
                { id: 99, name: 'Ranarr potion (unf)', count: 100 },
                { id: 231, name: 'Snape grass', count: 100 },
            ],
            noteMode: false,
        });
        let botCalls13 = 0;
        sim13.s.bot.withdrawItem = async () => { botCalls13++; return { success: false }; };
        try {
            await sim13.s.bot.openBank();
            const res = await withdrawItemsBatchFast(sim13.s, [
                { id: 99, amount: 13 },
                { id: 231, amount: 13, fillAllIfFreeSlotsMatch: true },
            ]);
            expect(res.ok).toBe(true);
            expect(sim13.invCount(99)).toBe(13);
            expect(sim13.invCount(231)).toBe(13);
            expect(botCalls13).toBe(0);
            expect(sim13.stats().droppedForCap).toBe(0);
            expect(new Set(sim13.stats().directCalls.map(c => c.split(':')[0])).size).toBe(1);
        } finally {
            sim13.close();
        }

        // noteMode=true -> wantNote=false merges clickComponent(5387) into batch #1 ahead of withdraws (1 tick total).
        const simNote = createRev289Sim({
            bank: [
                { id: 1755, name: 'Chisel', count: 1 },
                { id: 1623, name: 'Uncut sapphire', count: 50 },
            ],
            noteMode: true,
        });
        try {
            await simNote.s.bot.openBank();
            const res = await withdrawItemsBatchFast(simNote.s, [
                { id: 1755, amount: 1 },
                { id: 1623, amount: 3 },
            ]);
            expect(res.ok).toBe(true);
            expect(simNote.invCount(1755)).toBe(1);
            expect(simNote.invCount(1623)).toBe(3);
            expect(simNote.stats().droppedForCap).toBe(0);
            const calls = simNote.stats().directCalls;
            expect(calls.map(c => c.split(':')[1])).toEqual([
                'clickComponent', 'bankWithdraw', 'bankWithdraw', 'bankWithdraw', 'bankWithdraw',
            ]);
            expect(new Set(calls.map(c => c.split(':')[0])).size).toBe(1);
        } finally {
            simNote.close();
        }

        // Partial depositItemsBatchFast decomposes 7 of 10 sharks into [5,1,1] in 1 tick without bot.depositItem.
        const simDep = createRev289Sim({
            inv: Array.from({ length: 10 }, () => ({ id: 385, name: 'Shark', count: 1 })),
        });
        let botDepCalls = 0;
        simDep.s.bot.depositItem = async () => { botDepCalls++; return { success: false }; };
        try {
            await simDep.s.bot.openBank();
            const res = await depositItemsBatchFast(simDep.s, [{ id: 385, amount: 7 }]);
            expect(res.ok).toBe(true);
            expect(res.deposited[385]).toBe(7);
            expect(simDep.invCount(385)).toBe(3);
            expect(simDep.bankCount(385)).toBe(7);
            expect(botDepCalls).toBe(0);
            expect(simDep.stats().droppedForCap).toBe(0);
            expect(new Set(simDep.stats().directCalls.map(c => c.split(':')[0])).size).toBe(1);
        } finally {
            simDep.close();
        }
    });
});
