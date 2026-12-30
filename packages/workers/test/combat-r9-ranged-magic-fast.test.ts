import { describe, expect, test } from 'bun:test';
import { setEquipmentObserved } from '../../core/src/container-observation';
import { componentId } from '../../core/src/logout';
import {
    BONE_BURY_INPUT_DELAY,
    COOKED_KARAMBWAN_ID,
    KARAMBWAN_INPUT_DELAY,
    POTION_INPUT_DELAY,
    clearPendingPostDelayAction,
    getDelayedUntilInputTick,
    isInputDelayed,
    opHeldInputDelayTicks,
    recordOpHeldInputDelay,
    schedulePostDelayAction,
} from '../../core/src/sustain';
import {
    BLUE_DRAGON,
    ELEMENTAL_SHIELD_ID,
    TickInputBudget,
    attackNpcNonBlocking,
    combatMagicRecipe,
    createCombatAlch,
    createCombatLoot,
    createCombatSwingTracker,
    createPvmPrayerFlicker,
    equipBatchFastOrBot,
    nativeCombatTeleport,
    nativeNpcSpell,
    pickupFastOrBot,
    prepareCombatAlch,
    reconcileCombatLoadout,
    runBlackDragonCamp,
    runCombatOwnedLoadout,
    runCombatTeleport,
    runHighAlch,
    runNpcMagic,
    runRangedCamp,
    runVisibleGroundLoot,
    selectEligiblePvmPrayers,
    sustainCombatTick,
    weaveCooldownTick,
    withCombatPrayer,
} from '../src/combat';
import { nativeKitItem as nativeCombatKitItem } from '../src/logistics/stage';
import type { CombatSession } from '../src/combat/types';

function makeTickClock(startTick = 10) {
    let tick = startTick;
    const listeners = new Set<() => void>();
    const advance = (n = 1) => {
        for (let i = 0; i < n; i++) {
            tick++;
            for (const cb of [...listeners]) cb();
        }
    };
    const onTick = (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
    };
    return { tick: () => tick, advance, onTick };
}

describe('R9 Combat Ranged, Magic, Prayer & Batch Banking', () => {
    describe('Rank 1: runRangedCamp & runBlackDragonCamp', () => {
        test('runRangedCamp sets Rapid style, skips 8t blind stall, fires MSB Snapshot spec, and 1t-swaps Anti-dragon shield on loot dash', async () => {
            const clock = makeTickClock(0);
            const actions: { tick: number; type: string; detail?: any }[] = [];
            let style = 0;
            let autoRetaliate = true;
            let rangedXp = 1000;
            const player = { name: 'Ranger', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false };
            const dragon: any = {
                id: 55,
                index: 10,
                name: 'Blue dragon',
                x: 2895,
                z: 9796,
                tileX: 2895,
                tileZ: 9796,
                distance: 4,
                reachable: true,
                hp: 105,
                maxHp: 105,
                inCombat: false,
                targetIndex: -1,
                animId: -1,
                optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
            };
            const inv: any[] = [{ id: 1540, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }];
            const eq: any[] = [
                { id: 861, name: 'Magic shortbow', count: 1, slot: 3 },
                { id: 890, name: 'Adamant arrow', count: 200, slot: 13 },
            ];
            const ground: any[] = [];
            const vars: Record<number, number> = { 300: 1000, 301: 0 };
            let firstAttackTick = -1;
            let shieldWornDuringPickup = false;
            let stepCalls = 0;

            const s: any = {
                name: 'Ranger',
                client: {
                    selfSlot: 1,
                    var: vars,
                    objType: (id: number) => ({ cost: id === 536 ? 500 : 1000, stackable: false }),
                },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                direct: async (a: any) => {
                    actions.push({ tick: clock.tick(), type: a.type, detail: a });
                    if (a.type === 'clickComponent' && a.componentId === 151) autoRetaliate = false;
                    if (a.type === 'clickComponent' && a.componentId === 150) autoRetaliate = true;
                    if (a.type === 'useInventoryItem') {
                        const row = inv.find(i => i.slot === a.slot);
                        if (row?.id === 1540) {
                            inv.splice(inv.indexOf(row), 1);
                            const bow = eq.find(e => e.slot === 3);
                            if (bow) {
                                eq.splice(eq.indexOf(bow), 1);
                                inv.push({ id: 861, name: 'Magic shortbow', count: 1, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                            }
                            eq.push({ id: 1540, name: 'Anti-dragon shield', count: 1, slot: 5 });
                        } else if (row?.id === 861) {
                            inv.splice(inv.indexOf(row), 1);
                            const sh = eq.find(e => e.slot === 5);
                            if (sh) {
                                eq.splice(eq.indexOf(sh), 1);
                                inv.push({ id: 1540, name: 'Anti-dragon shield', count: 1, slot: 0, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                            }
                            eq.push({ id: 861, name: 'Magic shortbow', count: 1, slot: 3 });
                        }
                    }
                    return { success: true };
                },
                bot: {},
                sdk: {
                    getState: () => ({
                        player: { ...player },
                        skills: [{ name: 'Hitpoints', level: 60, baseLevel: 60 }, { name: 'Ranged', level: 70, baseLevel: 70 }],
                        inventory: inv.map(i => ({ ...i })),
                        equipment: eq.map(i => ({ ...i })),
                        nearbyNpcs: [dragon],
                        nearbyPlayers: [],
                        groundItems: ground.map(g => ({ ...g })),
                        gameMessages: [],
                        dialog: { isOpen: false },
                        modalOpen: false,
                        autoRetaliateEnabled: autoRetaliate,
                        combatStyle: { known: true, currentStyle: style, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }, { index: 2, name: 'Longrange', trainsSkills: ['Ranged', 'Defence'] }] },
                    }),
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getGroundItems: () => ground,
                    getSkill: (name: string) => ({ level: name === 'Hitpoints' ? 60 : 70, baseLevel: 70 }),
                    getSkillXp: (name: string) => (name === 'Ranged' ? rangedXp : 0),
                    sendSetCombatStyle: async (idx: number) => {
                        actions.push({ tick: clock.tick(), type: 'setStyle', detail: idx });
                        style = idx;
                        return { success: true };
                    },
                    sendClickComponent: async (cid: number) => {
                        actions.push({ tick: clock.tick(), type: 'spec', detail: cid });
                        if (cid === componentId('combat_bow:specbar')) {
                            vars[301] = 1;
                            vars[300] = Math.max(0, vars[300]! - 350);
                        }
                        return { success: true };
                    },
                    sendWalk: async () => ({ success: true }),
                    sendInteractNpc: async () => {
                        firstAttackTick = clock.tick();
                        actions.push({ tick: clock.tick(), type: 'attack' });
                        rangedXp += 420;
                        eq.find(e => e.slot === 13)!.count -= 2;
                        dragon.inCombat = true;
                        dragon.targetIndex = 32769;
                        dragon.hp = 0;
                        dragon.animId = BLUE_DRAGON.deathAnim;
                        ground.push(
                            { id: 536, name: 'Dragon bones', count: 1, x: 2895, z: 9796, distance: 0 },
                            { id: 1751, name: 'Blue dragonhide', count: 1, x: 2895, z: 9796, distance: 0 },
                        );
                        return { success: true };
                    },
                    sendPickup: async (x: number, z: number, id: number) => {
                        actions.push({ tick: clock.tick(), type: 'pickup', detail: id });
                        shieldWornDuringPickup = eq.some(e => e.slot === 5 && e.id === 1540);
                        player.worldX = x;
                        player.worldZ = z;
                        const idx = ground.findIndex(g => g.id === id && g.x === x && g.z === z);
                        if (idx >= 0) {
                            const [g] = ground.splice(idx, 1);
                            inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length });
                        }
                        return { success: true };
                    },
                    sendCloseModal: async () => ({ success: true }),
                },
            };

            const timer = setInterval(() => {
                stepCalls++;
                clock.advance(1);
            }, 1);
            try {
                const res = await runRangedCamp(s, BLUE_DRAGON, { cap: 200, returnSafe: false });
                expect(res.failure).toBe('');
                expect(res.ok).toBe(true);
                expect(res.credited).toBe(true);
                expect(style).toBe(1);
                // No 8-tick blind stall before first attack: fires immediately after auto-retaliate + Rapid style settle.
                expect(firstAttackTick).toBeLessThan(4);
                expect(actions.some(a => a.type === 'spec' && a.detail === componentId('combat_bow:specbar'))).toBe(true);
                expect(shieldWornDuringPickup).toBe(true);
                // MSB re-equipped in cleanup after loot dash.
                expect(eq.some(e => e.slot === 3 && e.id === 861)).toBe(true);
                expect(res.ammoUsed).toBe(2);
                expect(stepCalls).toBeGreaterThanOrEqual(0);
            } finally {
                clearInterval(timer);
            }
        });

        test('runBlackDragonCamp activates MSB Snapshot spec, pipelines 1t/item loot, direct-equips arrows, and skips trailing eat wait', async () => {
            const clock = makeTickClock(0);
            let hp = 50;
            let rangedXp = 5000;
            let prayOn = false;
            const vars: Record<number, number> = { 300: 1000, 301: 0 };
            const player = { name: 'BD', worldX: 2835, worldZ: 9820, level: 0, lifeId: 1, isDead: false };
            const dragon: any = {
                id: 54,
                index: 20,
                name: 'Black dragon',
                x: 2835,
                z: 9824,
                tileX: 2835,
                tileZ: 9824,
                distance: 4,
                reachable: true,
                hp: 190,
                maxHp: 190,
                inCombat: false,
                targetIndex: -1,
                optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
            };
            const inv: any[] = [{ id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
            const eq: any[] = [
                { id: 861, name: 'Magic shortbow', count: 1, slot: 3 },
                { id: 890, name: 'Adamant arrow', count: 100, slot: 13 },
            ];
            const ground: any[] = [];
            const directLog: { tick: number; type: string; itemId?: number; slot?: number }[] = [];
            let specClicked = false;
            let eatTick = -1;
            let attackTick = -1;

            const s: any = {
                name: 'BD',
                client: { selfSlot: 1, var: vars },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                direct: async (a: any) => {
                    directLog.push({ tick: clock.tick(), type: a.type, itemId: a.itemId, slot: a.slot });
                    if (a.type === 'pickupItem') {
                        player.worldX = a.x;
                        player.worldZ = a.z;
                        const idx = ground.findIndex(g => g.id === a.itemId && g.x === a.x && g.z === a.z);
                        if (idx >= 0) {
                            const [g] = ground.splice(idx, 1);
                            inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                    } else if (a.type === 'useInventoryItem') {
                        const row = inv.find(i => i.slot === a.slot);
                        if (row?.id === 890) {
                            inv.splice(inv.indexOf(row), 1);
                            eq.find(e => e.slot === 13)!.count += row.count;
                        }
                    }
                    return { success: true };
                },
                bot: {},
                sdk: Object.create({
                    getState: () => ({
                        player,
                        inventory: inv,
                        equipment: eq,
                        nearbyNpcs: dragon.hp > 0 ? [dragon] : [],
                        nearbyPlayers: [],
                        groundItems: ground,
                        prayers: { prayerPoints: 43, prayerLevel: 43, activePrayers: Object.assign(Array(15).fill(false), { 12: prayOn }) },
                        autoRetaliateEnabled: false,
                        combatStyle: { known: true, currentStyle: 1, styles: [{ index: 0, name: 'Accurate', trainsSkills: ['Ranged'] }, { index: 1, name: 'Rapid', trainsSkills: ['Ranged'] }] },
                    }),
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getGroundItems: () => ground,
                    getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp : 80, baseLevel: 80 }),
                    getSkillXp: (name: string) => (name === 'Ranged' ? rangedXp : 0),
                    sendUseItem: async (slot: number) => {
                        eatTick = clock.tick();
                        const row = inv.find(i => i.slot === slot);
                        if (row?.id === 385) {
                            inv.splice(inv.indexOf(row), 1);
                            hp = 75;
                        }
                        return { success: true };
                    },
                    sendTogglePrayer: async () => {
                        prayOn = !prayOn;
                        return { success: true };
                    },
                    sendClickComponent: async (cid: number) => {
                        if (cid === componentId('combat_bow:specbar')) {
                            specClicked = true;
                            vars[301] = 1;
                            vars[300] -= 350;
                        }
                        return { success: true };
                    },
                    sendInteractNpc: async () => {
                        attackTick = clock.tick();
                        rangedXp += 760;
                        dragon.hp = 0;
                        ground.push(
                            { id: 1747, name: 'Black dragonhide', count: 1, x: 2835, z: 9820, distance: 0 },
                            { id: 536, name: 'Dragon bones', count: 1, x: 2835, z: 9820, distance: 0 },
                            { id: 890, name: 'Adamant arrow', count: 10, x: 2835, z: 9820, distance: 0 },
                        );
                        return { success: true };
                    },
                    sendPickup: async (x: number, z: number, id: number) => {
                        player.worldX = x;
                        player.worldZ = z;
                        const idx = ground.findIndex(g => g.id === id && g.x === x && g.z === z);
                        if (idx >= 0) {
                            const [g] = ground.splice(idx, 1);
                            inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        }
                        return { success: true };
                    },
                }),
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await runBlackDragonCamp(s, { cap: 200, kills: 1 });
                expect(res.failure).toBe('');
                expect(res.ok).toBe(true);
                expect(res.kills).toBe(1);
                expect(res.hides).toBe(1);
                expect(res.bones).toBe(1);
                expect(specClicked).toBe(true);
                // Zero extra 2t wait after last eat: attacks on the exact tick hp crosses EAT_AT.
                expect(attackTick - eatTick).toBeLessThanOrEqual(1);
                // On-tile items pipelined directly via direct pickupItem, and arrows re-equipped with 1 direct OpHeld.
                expect(directLog.filter(d => d.type === 'pickupItem').map(d => d.itemId)).toEqual([1747, 536, 890]);
                expect(directLog.some(d => d.type === 'useInventoryItem')).toBe(true);
                expect(eq.find(e => e.slot === 13)!.count).toBe(110);
            } finally {
                clearInterval(timer);
            }
        });
    });

    describe('Rank 2 & 3: Rev 289 OpHeld p_delay unlock timing & non-overwriting loot weave', () => {
        test('opHeldInputDelayTicks maps fish/cakes=0, bones=2, potions=3, karambwan=4 and prayer flicking stays active during p_delay', async () => {
            expect(opHeldInputDelayTicks(385, 'food')).toBe(0);
            expect(opHeldInputDelayTicks(526, 'bury')).toBe(BONE_BURY_INPUT_DELAY);
            expect(opHeldInputDelayTicks(2440, 'potion')).toBe(POTION_INPUT_DELAY);
            expect(opHeldInputDelayTicks(COOKED_KARAMBWAN_ID, 'food')).toBe(KARAMBWAN_INPUT_DELAY);

            const clock = makeTickClock(50);
            const sent: { tick: number; type: string; prayerIndex?: number }[] = [];
            const prayers = { prayerPoints: 43, prayerLevel: 43, activePrayers: Array(15).fill(false) };
            const inv = [
                { id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                { id: COOKED_KARAMBWAN_ID, name: 'Cooked karambwan', count: 1, slot: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
            ];
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                direct: async (a: any) => {
                    sent.push({ tick: clock.tick(), type: a.type, prayerIndex: a.prayerIndex });
                    if (a.type === 'togglePrayer') prayers.activePrayers[a.prayerIndex] = !prayers.activePrayers[a.prayerIndex];
                    return { success: true };
                },
                bot: {},
                sdk: {
                    getState: () => ({
                        player: { worldX: 3200, worldZ: 3200, level: 0, combat: { inCombat: true, targetType: 'npc', targetIndex: 9 } },
                        skills: [{ name: 'Hitpoints', level: 25, baseLevel: 70 }],
                        inventory: inv,
                        equipment: [],
                        prayers,
                        groundItems: [],
                    }),
                    getInventory: () => inv,
                    getEquipment: () => [],
                    getPrayerState: () => prayers,
                    getSkill: () => ({ level: 25, baseLevel: 70 }),
                },
            };

            await sustainCombatTick(s, { foodIds: [385], eatAt: 40, urgentAt: 30, reAttack: { npcIndex: 9, optionIndex: 2 } });
            expect(isInputDelayed(s, 50)).toBe(true);
            expect(isInputDelayed(s, 53)).toBe(true);
            expect(isInputDelayed(s, 54)).toBe(false);

            // Overlay prayer buttons still activate during karambwan p_delay(2), while OpNpc reAttack is withheld.
            const flicker = createPvmPrayerFlicker(s, { protectIndex: 14, style: 'melee', mode: '4t', allowWhenGuardDisabled: true });
            clock.advance(1); // tick 51: still delayed
            await flicker.tick(true, { npcIndex: 9, optionIndex: 2 }, new TickInputBudget(clock.tick));
            expect(sent.filter(a => a.tick === 51).map(a => a.type)).toEqual(['togglePrayer', 'togglePrayer']);

            // Tick 54 (T+4) fires the scheduled re-attack automatically.
            clock.advance(3);
            expect(sent.filter(a => a.tick === 54).map(a => a.type)).toEqual(['interactNpc']);
        });

        test('weaveCooldownTick allowLoot dispatches only pickupItem on tick T and re-attacks on T+1', async () => {
            const clock = makeTickClock(100);
            const sent: { tick: number; type: string }[] = [];
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                direct: async (a: any) => {
                    sent.push({ tick: clock.tick(), type: a.type });
                    return { success: true };
                },
                bot: {},
                sdk: {
                    getState: () => ({
                        player: { worldX: 3200, worldZ: 3200, level: 0 },
                        inventory: [],
                        equipment: [],
                        groundItems: [{ id: 536, name: 'Dragon bones', count: 1, x: 3200, z: 3200, distance: 0 }],
                    }),
                    getInventory: () => [],
                    getEquipment: () => [],
                },
            };
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(100);
            const res = await weaveCooldownTick(s, {
                target: { npcIndex: 5, optionIndex: 2 },
                tracker,
                allowLoot: true,
                lootFilter: g => g.id === 536,
            });
            expect(res).toEqual({ acted: true, kind: 'loot', reattacked: false });
            expect(sent.filter(a => a.tick === 100).map(a => a.type)).toEqual(['pickupItem']);
            clock.advance(1);
            expect(sent.filter(a => a.tick === 101).map(a => a.type)).toEqual(['interactNpc']);
            tracker.dispose();
        });
    });

    describe('Rank 4: attackNpcNonBlocking 0-tick default & pipelined on-tile loot', () => {
        test('attackNpcNonBlocking defaults timeoutTicks=0 and omits redundant closeModal', async () => {
            const clock = makeTickClock(10);
            const sent: any[] = [];
            const npc: any = { index: 4, id: 81, name: 'Cow', hp: 8, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                direct: async (a: any) => {
                    sent.push(a);
                    return { success: true };
                },
                bot: {},
                sdk: {
                    getState: () => ({
                        modalOpen: true,
                        dialog: { isOpen: true },
                        player: { combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
                        nearbyNpcs: [npc],
                    }),
                },
            };
            const res = await attackNpcNonBlocking(s, npc);
            expect(res.success).toBe(true);
            expect(clock.tick()).toBe(10);
            expect(sent.map(a => a.type)).toEqual(['interactNpc']);
        });

        test('runVisibleGroundLoot skips d.step() when next drop is already on current tile (dist===0)', async () => {
            let tick = 0;
            let stepCount = 0;
            const ground = [
                { id: 536, name: 'Dragon bones', count: 1, x: 3200, z: 3200, distance: 0 },
                { id: 1751, name: 'Blue dragonhide', count: 1, x: 3200, z: 3200, distance: 0 },
                { id: 995, name: 'Coins', count: 50, x: 3200, z: 3200, distance: 0 },
            ];
            const inv: any[] = [];
            const res = await runVisibleGroundLoot(
                {
                    state: () => ({
                        player: { worldX: 3200, worldZ: 3200, level: 0, lifeId: 1, isDead: false },
                        inventory: inv.map(i => ({ ...i })),
                        equipment: [],
                        groundItems: ground.map(g => ({ ...g })),
                        nearbyPlayers: [],
                        skills: [{ name: 'Hitpoints', level: 50 }],
                        dialog: { isOpen: false },
                        modalOpen: false,
                    } as any),
                    tick: () => tick,
                    stop: () => false,
                    definition: id => ({ cost: id === 995 ? 1 : 500, stackable: id === 995 }),
                    pickup: async item => {
                        tick++;
                        const idx = ground.findIndex(g => g.id === item.id);
                        if (idx >= 0) {
                            const [g] = ground.splice(idx, 1);
                            inv.push({ id: g.id, name: g.name, count: g.count, slot: inv.length });
                        }
                        return true;
                    },
                    wait: async pred => pred(),
                    step: async () => {
                        stepCount++;
                        tick++;
                    },
                },
                { mode: 'list', ids: [536, 1751, 995], names: [], minimumValue: 0, maximumValue: 1e9, radius: 5, maximumUnits: 52, cap: 20, idleTicks: 5 },
            );
            expect(res.pickups).toBe(3);
            expect(stepCount).toBe(0);
            expect(res.ticks).toBe(3);
        });

        test('pickupFastOrBot dispatches direct pickupItem without s.bot.pickupItem waitForTicks(1) stall', async () => {
            const clock = makeTickClock(5);
            const inv: any[] = [];
            const ground = [{ id: 526, name: 'Bones', count: 1, x: 3200, z: 3200, distance: 0 }];
            let directPickups = 0;
            let botPickups = 0;
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                direct: async (a: any) => {
                    if (a.type === 'pickupItem') {
                        directPickups++;
                        ground.length = 0;
                        inv.push({ id: 526, count: 1, slot: 0 });
                    }
                    return { success: true };
                },
                bot: Object.create({
                    pickupItem: async () => {
                        botPickups++;
                        return { success: true };
                    },
                }),
                sdk: {
                    getState: () => ({ groundItems: ground }),
                    getInventory: () => inv,
                },
            };
            const r = await pickupFastOrBot(s, { id: 526, x: 3200, z: 3200 });
            expect(r).toEqual({ success: true, gained: 1 });
            expect(directPickups).toBe(1);
            expect(botPickups).toBe(0);
        });

        // The two hobgoblin rooms of the Asgarnian Ice Dungeon: 13 tiles apart, 26 tiles round the wall.
        test('pickupFastOrBot with walkTicks waits while the player walks and gives up when it stands', async () => {
            const run = async (steps: number, opts: { timeoutTicks: number; walkTicks?: number }, lostClicks = 0) => {
                let clicks = 0;
                const clock = makeTickClock(0);
                const inv: any[] = [];
                const ground = [{ id: 225, count: 1, x: 3010, z: 9593, distance: 13 }];
                const player = { worldX: 3036, worldZ: 9593 };
                clock.onTick(() => {
                    if (clicks > lostClicks && player.worldX > 3036 - 2 * steps) player.worldX -= 2;
                    if (player.worldX === 3010 && ground.length) { ground.length = 0; inv.push({ id: 225, count: 1, slot: 0 }); }
                });
                const s: any = {
                    tick: clock.tick, onTick: clock.onTick,
                    direct: async () => { clicks++; return { success: true }; },
                    bot: Object.create({ pickupItem: async () => ({ success: true }) }),
                    // The state lists ground items to 15 tiles.
                    sdk: { getState: () => ({ player, groundItems: ground.filter(g => Math.abs(g.x - player.worldX) <= 15) }), getInventory: () => inv },
                };
                let done: { success: boolean } | undefined;
                void pickupFastOrBot(s, { id: 225, x: 3010, z: 9593 }, opts).then(r => { done = r; });
                for (let i = 0; i < 40 && !done; i++) {
                    await new Promise(resolve => setTimeout(resolve, 0));
                    if (!done) clock.advance();
                }
                await new Promise(resolve => setTimeout(resolve, 0));
                return { success: done?.success, ticks: clock.tick() };
            };
            // Out of view at the start: without walkTicks the item counts as gone.
            expect(await run(13, { timeoutTicks: 10 })).toEqual({ success: false, ticks: 0 });
            expect(await run(13, { timeoutTicks: 4, walkTicks: 30 })).toEqual({ success: true, ticks: 13 });
            // The server lost the first click: the second one goes out after 3 still ticks.
            expect(await run(13, { timeoutTicks: 6, walkTicks: 30 }, 1)).toEqual({ success: true, ticks: 16 });
            const blocked = await run(5, { timeoutTicks: 6, walkTicks: 30 });
            expect(blocked.success).toBe(false);
            expect(blocked.ticks).toBeLessThanOrEqual(12);
        });
    });

    describe('Rank 5: Combat Magic 5t/cast, Teleport 4t/cast, Low Alch 3t/cast & High Alch 5t/cast', () => {
        test('runNpcMagic runs at exact 5t/cast and honors stop() during the 4t post-cast settle window', async () => {
            const clock = makeTickClock(0);
            let xp = 0;
            const inv = [{ id: 556, count: 10, slot: 0 }, { id: 558, count: 10, slot: 1 }];
            const castTicks: number[] = [];
            const s: any = {
                client: { selfSlot: 1, var: Object.assign([], { 108: 0 }) },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                bot: { dismissBlockingUI: async () => {} },
                direct: async () => {
                    const execTick = clock.tick() + 1;
                    castTicks.push(execTick);
                    const off = clock.onTick(() => {
                        if (clock.tick() >= execTick) {
                            inv[0]!.count--;
                            inv[1]!.count--;
                            xp += 55;
                            off();
                        }
                    });
                    return { success: true };
                },
                sdk: {
                    getState: () => ({
                        player: { worldX: 3200, worldZ: 3200, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                        nearbyNpcs: [{ id: 41, index: 3, hp: 10, reachable: true, inCombat: false, distance: 2, optionsWithIndex: [{ text: 'Attack' }] }],
                    }),
                    getInventory: () => inv,
                    getEquipment: () => [],
                    getSkill: () => ({ level: 50, baseLevel: 50 }),
                    getSkillXp: (n: string) => (n === 'Magic' ? xp : 0),
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const one = await runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 41, casts: 1, cap: 30 });
                expect(one.ok).toBe(true);
                expect(one.ticks).toBe(5);

                // Caller stop() raised during the 4t post-cast settle window must yield ok: false with blank failure (TBWT Monkey contract).
                let stopped = false;
                const stopBase = clock.tick();
                const offStop = clock.onTick(() => {
                    if (clock.tick() >= stopBase + 3) stopped = true;
                });
                const interrupted = await runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 41, casts: 1, cap: 30, stop: () => stopped });
                offStop();
                expect(interrupted).toMatchObject({ ok: false, casts: 1, failure: '' });

                castTicks.length = 0;
                const three = await runNpcMagic(s, nativeNpcSpell('wind_strike'), { npc: 41, casts: 3, cap: 50 });
                expect(three.ok).toBe(true);
                expect(castTicks.length).toBe(3);
                expect(castTicks[1]! - castTicks[0]!).toBe(5);
                expect(castTicks[2]! - castTicks[1]!).toBe(5);
            } finally {
                clearInterval(timer);
            }
        });

        test('runCombatTeleport finishes immediately upon landing without 6t post-teleport stall', async () => {
            const clock = makeTickClock(0);
            const tele = nativeCombatTeleport('varrock');
            let xp = 0;
            let pos = { worldX: 3100, worldZ: 3100, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
            const inv = [{ id: 556, count: 10, slot: 0 }, { id: 554, count: 10, slot: 1 }, { id: 563, count: 10, slot: 2 }];
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                bot: { dismissBlockingUI: async () => {} },
                direct: async () => {
                    const landTick = clock.tick() + 4;
                    const off = clock.onTick(() => {
                        if (clock.tick() >= landTick) {
                            inv[0]!.count -= 3;
                            inv[1]!.count -= 1;
                            inv[2]!.count -= 1;
                            xp += 350;
                            pos = { ...pos, worldX: tele.to.x, worldZ: tele.to.z };
                            off();
                        }
                    });
                    return { success: true };
                },
                sdk: {
                    getState: () => ({ player: pos }),
                    getInventory: () => inv,
                    getEquipment: () => [],
                    getSkill: () => ({ level: 55, baseLevel: 55 }),
                    getSkillXp: (n: string) => (n === 'Magic' ? xp : 0),
                },
            };
            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await runCombatTeleport(s, tele, { casts: 2, cap: 40 });
                expect(res.ok).toBe(true);
                // 2 teleports at 4t each = 8 ticks total (no 2*6 = 12t post-landed stall).
                expect(res.ticks).toBe(8);
            } finally {
                clearInterval(timer);
            }
        });

        test('runHighAlch runs Low Alch at 3t/cast and High Alch at 5t/cast, and createCombatAlch skips stacked trailing 4t wait on last item', async () => {
            const runAlchCase = async (kind: 'low-alch' | 'high-alch') => {
                const clock = makeTickClock(0);
                const recipe = combatMagicRecipe(kind, 'bronze_dagger');
                let xp = 0;
                const inv: any[] = [
                    { id: 561, count: 10, slot: 0 },
                    { id: 554, count: 50, slot: 1 },
                    { id: recipe.target, count: 1, slot: 2 },
                    { id: recipe.target, count: 1, slot: 3 },
                    { id: recipe.target, count: 1, slot: 4 },
                ];
                const execTicks: number[] = [];
                const s: any = {
                    tick: clock.tick,
                    onTick: clock.onTick,
                    ended: new Promise(() => {}),
                    bot: { dismissBlockingUI: async () => {} },
                    direct: async (a: any) => {
                        const tExec = clock.tick() + 1;
                        execTicks.push(tExec);
                        const off = clock.onTick(() => {
                            if (clock.tick() >= tExec) {
                                const row = inv.find(i => i.slot === a.slot);
                                if (row) inv.splice(inv.indexOf(row), 1);
                                inv.find(i => i.id === 561)!.count -= 1;
                                inv.find(i => i.id === 554)!.count -= recipe.inputs[554]!;
                                const coins = inv.find(i => i.id === 995);
                                if (coins) coins.count += recipe.output;
                                else inv.push({ id: 995, count: recipe.output, slot: 10 });
                                xp += kind === 'low-alch' ? 310 : 650;
                                off();
                            }
                        });
                        return { success: true };
                    },
                    sdk: {
                        getState: () => ({
                            player: { worldX: 3200, worldZ: 3200, level: 0, lifeId: 1, isDead: false },
                            equipment: [],
                            dialog: { isOpen: false },
                            interface: { isOpen: false },
                        }),
                        getInventory: () => inv,
                        getEquipment: () => [],
                        getSkill: () => ({ level: 55, baseLevel: 55 }),
                        getSkillXp: (n: string) => (n === 'Magic' ? xp : 0),
                    },
                };
                const timer = setInterval(() => clock.advance(1), 1);
                try {
                    const res = await runHighAlch(s, recipe, { count: 3, cap: 40 });
                    return { res, execTicks };
                } finally {
                    clearInterval(timer);
                }
            };

            const low = await runAlchCase('low-alch');
            expect(low.res.ok).toBe(true);
            expect(low.execTicks[1]! - low.execTicks[0]!).toBe(3);
            expect(low.execTicks[2]! - low.execTicks[1]!).toBe(3);

            const high = await runAlchCase('high-alch');
            expect(high.res.ok).toBe(true);
            expect(high.execTicks[1]! - high.execTicks[0]!).toBe(5);
            expect(high.execTicks[2]! - high.execTicks[1]!).toBe(5);

            // createCombatAlch skips stacked 4t wait on last cast while recording p_delay.
            const clock = makeTickClock(0);
            const pack: any[] = [{ id: 995, count: 10, slot: 0 }, { id: 561, count: 3, slot: 1 }, { id: 225, count: 1, slot: 2 }];
            const gear = [{ id: 1387, count: 1, slot: 3 }];
            const skills = [{ name: 'Magic', level: 55, baseLevel: 55, experience: 100 }, { name: 'Hitpoints', level: 80, baseLevel: 80, experience: 100 }];
            const client: any = { executeBotAction: () => ({ success: true }), membersAccount: 1, selfSlot: 1 };
            setEquipmentObserved(client, true);
            const s: any = {
                name: 'AlchFast',
                client,
                lifecycle: { account: 'AlchFast', server: 'localhost:19081' },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                bot: { dismissBlockingUI: async () => {} },
                direct: async (a: any) => {
                    const tExec = clock.tick() + 1;
                    const off = clock.onTick(() => {
                        if (clock.tick() >= tExec) {
                            const row = pack.find(r => r.slot === a.slot);
                            if (row) pack.splice(pack.indexOf(row), 1);
                            pack.find(r => r.id === 561)!.count--;
                            pack[0]!.count += 4;
                            skills[0]!.experience += 65;
                            off();
                        }
                    });
                    return { success: true };
                },
                sdk: {
                    config: { browserLaunchUrl: 'http://localhost:19083/client' },
                    getState: () => ({
                        player: { name: 'AlchFast', lifeId: 1, respawnCount: 0, isDead: false, worldX: 3185, worldZ: 3436, level: 0, combat: { targetType: 'none' } },
                        skills,
                        equipment: gear,
                        nearbyPlayers: [],
                        nearbyNpcs: [],
                    }),
                    getInventory: () => pack,
                    getEquipment: () => gear,
                    getStateAge: () => 0,
                    getSkill: (n: string) => skills.find(k => k.name === n),
                    getSkillXp: (n: string) => skills.find(k => k.name === n)?.experience ?? 0,
                },
            };
            const prepared = prepareCombatAlch({
                actor: 'AlchFast',
                server: 'localhost:19081',
                quotes: { origin: 'http://localhost:19083', observedAt: Date.now(), prices: { 225: { price: 1, lastTradeAt: 1 }, 561: { price: 1, lastTradeAt: 1 }, 554: { price: 1, lastTradeAt: 1 } } },
                ids: [225],
                blacklist: [],
                maximum: 2,
                cap: 100,
                hpFloor: 70,
                minimumProfit: 0,
                reserves: { 561: 1 },
                xpMultiplier: 1,
            });
            const alch = createCombatAlch(s, prepared);
            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const startTick = clock.tick();
                const made = await alch.afterPickup({ id: 225, count: 1 });
                expect(made).toBe(1);
                // Returns right after cast tick (1 tick), not 1 + 4 = 5 ticks.
                expect(clock.tick() - startTick).toBeLessThanOrEqual(2);
                expect(isInputDelayed(s, clock.tick())).toBe(true);
            } finally {
                clearInterval(timer);
            }
        });
    });

    describe('Rank 6: Same-tick 4t withCombatPrayer, <=2 prayer cap, continuous overhead, ranged Defence skip', () => {
        test('withCombatPrayer dispatches same-tick [off, on, interactNpc] every 4t on direct sessions with 0 drain and 100% coverage', async () => {
            const clock = makeTickClock(0);
            const prayers = { activePrayers: Array(15).fill(false), prayerPoints: 43, prayerLevel: 43 };
            const player: any = { worldX: 3200, worldZ: 3200, level: 0, lifeId: 1, respawnCount: 0, isDead: false, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } };
            const cow: any = { id: 81, index: 5, name: 'Cow', x: 3201, z: 3200, distance: 1, reachable: true, hp: 20, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
            const combatEvents: any[] = [];
            const directByTick = new Map<number, string[]>();
            let drainTimerClock = -1;
            const queued: any[] = [];

            const sdkProto = {
                getState: () => ({ player, prayers, nearbyNpcs: [cow], nearbyPlayers: [], combatEvents }),
                getPrayerState: () => prayers,
                isPrayerActive: (i: number) => prayers.activePrayers[i],
                getSkill: () => ({ level: 60, baseLevel: 60 }),
                sendTogglePrayer: async (i: number) => {
                    queued.push({ type: 'togglePrayer', prayerIndex: i });
                    return { success: true };
                },
                sendInteractNpc: async (idx: number, op: number) => {
                    queued.push({ type: 'interactNpc', npcIndex: idx, optionIndex: op });
                    return { success: true };
                },
            };
            const s: any = {
                client: { selfSlot: 1 },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                sdk: Object.create(sdkProto),
                bot: {
                    attack: async () => {
                        player.combat = { inCombat: true, targetType: 'npc', targetIndex: 5 };
                        cow.inCombat = true;
                        cow.targetIndex = 32769;
                        return { success: true };
                    },
                },
                direct: async (a: any) => {
                    const list = directByTick.get(clock.tick()) ?? [];
                    list.push(a.type);
                    directByTick.set(clock.tick(), list);
                    queued.push(a);
                    return { success: true };
                },
            };

            const stepServer = () => {
                // processClientsIn executes all queued packets in order BEFORE processTimers.
                const batch = queued.splice(0, queued.length);
                const nextTick = clock.tick() + 1;
                for (const act of batch) {
                    if (act.type === 'togglePrayer') {
                        prayers.activePrayers[act.prayerIndex] = !prayers.activePrayers[act.prayerIndex];
                        if (!prayers.activePrayers.some(Boolean)) drainTimerClock = -1;
                        else if (drainTimerClock < 0) drainTimerClock = nextTick;
                    } else if (act.type === 'interactNpc') {
                        player.combat = { inCombat: true, targetType: 'npc', targetIndex: act.npcIndex };
                        cow.targetIndex = 32769;
                    }
                }
                // Simulate Rev 289 prayer_drain timer (settimer 5).
                if (drainTimerClock >= 0 && nextTick >= drainTimerClock + 5) {
                    drainTimerClock = nextTick;
                    prayers.prayerPoints--;
                }
                if (cow.inCombat && nextTick % 4 === 0) {
                    combatEvents.push({ observationId: nextTick, tick: nextTick, type: 'damage_dealt', sourceType: 'player', targetType: 'npc', targetIndex: 5, damage: 3 });
                }
                clock.advance(1);
            };

            const timer = setInterval(stepServer, 1);
            try {
                const res = await withCombatPrayer(s, { prayer: 10, cap: 40, hpFloor: 40 }, async stop => {
                    await s.bot.attack(cow);
                    while (!stop() && clock.tick() < 16) await new Promise(r => setTimeout(r, 1));
                    return { ok: true };
                });
                expect(res.ok).toBe(true);
                expect(res.spent).toBe(0);
                expect(res.cycles).toBeGreaterThanOrEqual(2);
                expect(res.attacksWithPrayerObserved).toBe(res.attacksObserved);
                // Same-tick [togglePrayer, togglePrayer, interactNpc] occurred on reset ticks (3 <= 5 USER_EVENT/tick).
                expect([...directByTick.values()].some(v => v.join(',') === 'togglePrayer,togglePrayer,interactNpc')).toBe(true);
            } finally {
                clearInterval(timer);
            }
        });

        test('createPvmPrayerFlicker keeps offensive prayer on during cooldown when continuous overhead is ON and skips Defence for ranged', async () => {
            expect(selectEligiblePvmPrayers({ prayerLevel: 45, prayerPoints: 40 }, { style: 'ranged' })).toEqual([]);
            expect(selectEligiblePvmPrayers({ prayerLevel: 45, prayerPoints: 40 }, { style: 'ranged', protectIndex: 13 })).toEqual([13]);

            const clock = makeTickClock(20);
            const prayers = { prayerPoints: 43, prayerLevel: 45, activePrayers: Array(15).fill(false) };
            const sent: { tick: number; type: string; prayerIndex?: number }[] = [];
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                direct: async (a: any) => {
                    sent.push({ tick: clock.tick(), type: a.type, prayerIndex: a.prayerIndex });
                    if (a.type === 'togglePrayer') prayers.activePrayers[a.prayerIndex] = !prayers.activePrayers[a.prayerIndex];
                    return { success: true };
                },
                bot: {},
                sdk: {
                    getState: () => ({ prayers }),
                    getPrayerState: () => prayers,
                },
            };
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(20); // 4t cooldown: cooldownRemaining=3 on tick 21
            const flicker = createPvmPrayerFlicker(s, { protectIndex: 14, style: 'melee', mode: '4t', tracker, allowWhenGuardDisabled: true });
            await flicker.tick(true, { npcIndex: 1, optionIndex: 2 }, new TickInputBudget(clock.tick));
            expect(prayers.activePrayers[14]).toBe(true);
            expect(prayers.activePrayers[10]).toBe(true);

            // Tick 21 (cooldown=3, swing not imminent): does NOT drop Ultimate Strength (10) while Protect Melee (14) stays ON.
            clock.advance(1);
            await flicker.tick(true, { npcIndex: 1, optionIndex: 2 }, new TickInputBudget(clock.tick));
            expect(sent.filter(a => a.tick === 21)).toEqual([]);
            expect(prayers.activePrayers[10]).toBe(true);
            tracker.dispose();
        });
    });

    describe('Rank 7: 5/t batch equipping, elemental_shield p_delay split, and 1-close batch banking', () => {
        test('equipBatchFastOrBot equips 5 items in 1 tick and splits batch tick cleanly after elemental_shield (2890)', async () => {
            const clock = makeTickClock(0);
            const inv: any[] = [
                { id: 1153, slot: 0, count: 1, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] },
                { id: 1115, slot: 1, count: 1, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] },
                { id: ELEMENTAL_SHIELD_ID, slot: 2, count: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
                { id: 1067, slot: 3, count: 1, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] },
                { id: 1323, slot: 4, count: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            ];
            const eq: any[] = [];
            const dispatches: { tick: number; slot: number }[] = [];
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                direct: async (a: any) => {
                    dispatches.push({ tick: clock.tick(), slot: a.slot });
                    const row = inv.find(i => i.slot === a.slot);
                    if (row) {
                        inv.splice(inv.indexOf(row), 1);
                        eq.push({ id: row.id, count: 1, slot: row.slot });
                    }
                    return { success: true };
                },
                bot: Object.create({ equipItem: async () => ({ success: true }) }),
                sdk: {
                    getState: () => ({ inventory: inv, equipment: eq }),
                    getInventory: () => inv,
                    getEquipment: () => eq,
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await equipBatchFastOrBot(s, [1153, 1115, ELEMENTAL_SHIELD_ID, 1067, 1323]);
                expect(res.ok).toBe(true);
                expect(res.equipped).toEqual([1153, 1115, ELEMENTAL_SHIELD_ID, 1067, 1323]);
                // First 3 items (ending with elemental_shield 2890) fire on tick T; remaining 2 wait for p_delay(0) unlock at >= T+2.
                const firstTick = dispatches[0]!.tick;
                expect(dispatches.slice(0, 3).every(d => d.tick === firstTick)).toBe(true);
                expect(dispatches[3]!.tick).toBeGreaterThanOrEqual(firstTick + BONE_BURY_INPUT_DELAY);
                expect(dispatches[4]!.tick).toBe(dispatches[3]!.tick);
            } finally {
                clearInterval(timer);
            }
        });

        test('runCombatOwnedLoadout batches all worn+pack withdraws, closes bank once, and batch-equips 5/t on direct sessions', async () => {
            const clock = makeTickClock(0);
            let open = false;
            let bankCloses = 0;
            let bankOpens = 0;
            let generation = 1;
            const inv: any[] = [];
            const eq: any[] = [];
            const bank: any[] = [
                { id: 1323, count: 1, slot: 0, name: 'Iron scimitar' },
                { id: 1191, count: 1, slot: 1, name: 'Iron kiteshield' },
                { id: 1153, count: 1, slot: 2, name: 'Iron full helm' },
                { id: 1115, count: 1, slot: 3, name: 'Iron platebody' },
                { id: 1067, count: 1, slot: 4, name: 'Iron platelegs' },
                { id: 995, count: 100, slot: 5, name: 'Coins' },
            ];
            const wearSlotFor: Record<number, number> = { 1323: 3, 1191: 5, 1153: 0, 1115: 4, 1067: 7 };
            const client: any = {
                membersAccount: 1,
                executeBotAction: () => ({ success: true }),
                objType: (id: number) => ({ stackable: id === 995, certtemplate: -1, certlink: -1 }),
            };
            setEquipmentObserved(client, true);
            const equipTicks: number[] = [];

            const botProto = {
                openBank: async () => {
                    bankOpens++;
                    open = true;
                    generation++;
                    return { success: true };
                },
                depositItem: async () => ({ success: true }),
                withdrawItem: async () => ({ success: true }),
                equipItem: async () => ({ success: true }),
                unequipItem: async () => ({ success: true }),
            };
            const s: any = {
                name: 'ShadeFast',
                client,
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                bankObservation: () => (open ? { generation, items: bank.map(i => ({ ...i })), at: clock.tick() } : null),
                bot: Object.create(botProto),
                direct: async (a: any) => {
                    if (a.type === 'bankWithdraw') {
                        const row = bank.find(b => b.slot === a.slot);
                        if (row) {
                            const take = a.amount === -1 ? row.count : Math.min(row.count, a.amount);
                            row.count -= take;
                            if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                            inv.push({ id: row.id, count: take, slot: inv.length, name: row.name, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] });
                            generation++;
                        }
                    } else if (a.type === 'useInventoryItem') {
                        equipTicks.push(clock.tick());
                        const row = inv.find(i => i.slot === a.slot);
                        if (row) {
                            inv.splice(inv.indexOf(row), 1);
                            eq.push({ id: row.id, count: row.count, slot: wearSlotFor[row.id] ?? 3, name: row.name });
                        }
                    }
                    return { success: true };
                },
                sdk: {
                    getStateAge: () => 0,
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getSkill: () => ({ level: 60, baseLevel: 60 }),
                    getState: () => ({
                        player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                        inventory: inv,
                        equipment: eq,
                        skills: [{ name: 'Attack', level: 60, experience: 1000, baseLevel: 60 }],
                        autoRetaliateEnabled: false,
                        prayers: { activePrayers: Array(15).fill(false) },
                        combatStyle: {
                            known: true,
                            currentStyle: 0,
                            tabInterfaceId: eq.some(i => i.slot === 3) ? nativeCombatKitItem(eq.find(i => i.slot === 3)!.id).styleTab : componentId('combat_unarmed'),
                            styles: [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3 }],
                        },
                        bank: { isOpen: open, items: bank, noteMode: false },
                    }),
                    sendCloseModal: async () => {
                        bankCloses++;
                        open = false;
                        return { success: true };
                    },
                    sendClickComponent: async () => ({ success: true }),
                    sendSetCombatStyle: async () => ({ success: true }),
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await runCombatOwnedLoadout(s, {
                    bank: { x: 3185, z: 3436, level: 0 },
                    pack: [{ id: 995, count: 50 }],
                    wear: [
                        { id: 1323, count: 1, slot: 3 },
                        { id: 1191, count: 1, slot: 5 },
                        { id: 1153, count: 1, slot: 0 },
                        { id: 1115, count: 1, slot: 4 },
                        { id: 1067, count: 1, slot: 7 },
                    ],
                    cap: 200,
                    maximumMoves: 64,
                });
                expect(res).toMatchObject({ ok: true, balanced: true, exactPack: true, exactWear: true, bankModeRestored: true });
                // Opened once, closed once (zero close/reopen loops per worn item!), and all 5 items equipped in 1 tick.
                expect(bankOpens).toBe(1);
                expect(bankCloses).toBe(1);
                expect(new Set(equipTicks).size).toBe(1);
            } finally {
                clearInterval(timer);
            }
        });

        // equip.rs2 update_weight_equipment: boots of lightness go on as id 89 and come off as id 88.
        test('boots of lightness count as worn under the id that the server gives them', async () => {
            const clock = makeTickClock(0);
            const wearing = (rows: { id: number; slot: number }[]) => {
                const inv: any[] = [{ id: 88, slot: 0, count: 1, name: 'Boots of lightness', optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] }];
                const eq: any[] = rows.map(r => ({ ...r, count: 1 }));
                let sent = 0;
                const s: any = {
                    tick: clock.tick,
                    onTick: clock.onTick,
                    direct: async (a: any) => {
                        const row = inv.find(i => i.slot === a.slot);
                        if (a.type === 'useInventoryItem' && row) {
                            sent++;
                            inv.splice(inv.indexOf(row), 1);
                            eq.push({ id: 89, count: 1, slot: 10 });
                        }
                        return { success: true };
                    },
                    bot: Object.create({ equipItem: async () => ({ success: true }), closeBank: async () => ({ success: true }) }),
                    sdk: {
                        getInventory: () => inv,
                        getEquipment: () => eq,
                        getSkill: () => ({ level: 20, baseLevel: 20 }),
                        getState: () => ({ bank: { isOpen: false, items: [], noteMode: false }, inventory: inv, equipment: eq }),
                    },
                };
                return { s, sent: () => sent };
            };
            const timer = setInterval(() => clock.advance(1), 1);
            try {
                expect(await equipBatchFastOrBot(wearing([]).s, [88])).toEqual({ ok: true, equipped: [88], missing: [] });
                const on = wearing([]);
                const res = await reconcileCombatLoadout(on.s as CombatSession, { style: 'melee', strict: true, only: ['feet'] });
                expect(res.targets.map(t => t.id)).toEqual([88]);
                expect([res.worn, res.pending, on.sent()]).toEqual([[88], [], 1]);
                // Worn already: the pair in the pack stays there.
                const worn = wearing([{ id: 89, slot: 10 }]);
                expect((await reconcileCombatLoadout(worn.s as CombatSession, { style: 'melee', strict: true, only: ['feet'] })).pending).toEqual([]);
                expect(worn.sent()).toBe(0);
            } finally {
                clearInterval(timer);
            }
        });

        test('reconcileCombatLoadout batches withdrawals and 5/t equips in 1 pass on direct sessions', async () => {
            const clock = makeTickClock(0);
            let open = true;
            let closes = 0;
            const inv: any[] = [];
            const eq: any[] = [];
            const bank: any[] = [
                { id: 1323, count: 1, slot: 0, name: 'Iron scimitar' },
                { id: 1191, count: 1, slot: 1, name: 'Iron kiteshield' },
                { id: 1153, count: 1, slot: 2, name: 'Iron full helm' },
            ];
            const slotMap: Record<number, number> = { 1323: 3, 1191: 5, 1153: 0 };
            const withdrawTicks: number[] = [];
            const equipTicks: number[] = [];
            const botProto = {
                openBank: async () => {
                    open = true;
                    return { success: true };
                },
                closeBank: async () => {
                    closes++;
                    open = false;
                    return { success: true };
                },
                withdrawItem: async () => ({ success: true }),
                depositItem: async () => ({ success: true }),
                equipItem: async () => ({ success: true }),
            };
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                bot: Object.create(botProto),
                bankObservation: () => (open ? { generation: 1, items: bank } : null),
                direct: async (a: any) => {
                    if (a.type === 'bankWithdraw') {
                        withdrawTicks.push(clock.tick());
                        const row = bank.find(b => b.slot === a.slot);
                        if (row) {
                            bank.splice(bank.indexOf(row), 1);
                            inv.push({ id: row.id, count: 1, slot: inv.length, name: row.name, optionsWithIndex: [{ text: 'Wear', opIndex: 2 }] });
                        }
                    } else if (a.type === 'useInventoryItem') {
                        equipTicks.push(clock.tick());
                        const row = inv.find(i => i.slot === a.slot);
                        if (row) {
                            inv.splice(inv.indexOf(row), 1);
                            eq.push({ id: row.id, count: 1, slot: slotMap[row.id] ?? 3, name: row.name });
                        }
                    }
                    return { success: true };
                },
                sdk: {
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getSkill: () => ({ level: 20, baseLevel: 20 }),
                    getState: () => ({ bank: { isOpen: open, items: bank, noteMode: false }, inventory: inv, equipment: eq }),
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await reconcileCombatLoadout(s as CombatSession, { style: 'melee', bankOpen: true });
                expect(res.worn.sort((a, b) => a - b)).toEqual([1153, 1191, 1323]);
                expect(closes).toBe(1);
                expect(new Set(withdrawTicks).size).toBe(1);
                expect(new Set(equipTicks).size).toBe(1);
            } finally {
                clearInterval(timer);
            }
        });

        test('reconcileCombatLoadout reopens a bank chest through ensureBankOpen when bot.openBank fails', async () => {
            const clock = makeTickClock(0);
            let open = true;
            let gen = 1;
            let chestOpens = 0;
            const inv: any[] = [];
            const eq: any[] = [];
            const bank: any[] = [{ id: 1323, count: 1, slot: 0, name: 'Iron scimitar' }];
            const chestLoc = {
                id: 4483,
                name: 'Bank chest',
                x: 3308,
                z: 3120,
                distance: 1,
                reachable: true,
                optionsWithIndex: [{ text: 'Use', opIndex: 1 }],
            };
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                bankObservation: () => (open ? { generation: gen, items: bank } : null),
                bot: {
                    openBank: async () => ({ success: false, message: 'no booth' }),
                    closeBank: async () => {
                        open = false;
                        return { success: true };
                    },
                    withdrawItem: async (row: any) => {
                        bank.splice(bank.indexOf(row), 1);
                        inv.push({ id: row.id, count: 1, slot: 0, name: row.name, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                        return { success: true };
                    },
                    depositItem: async () => ({ success: true }),
                    equipItem: async (item: any) => {
                        inv.splice(inv.indexOf(item), 1);
                        eq.push({ id: item.id, count: 1, slot: 3, name: item.name });
                        return { success: true };
                    },
                },
                sdk: {
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getSkill: () => ({ level: 20, baseLevel: 20 }),
                    getNearbyLocs: () => [chestLoc],
                    sendInteractLoc: async (x: number, z: number, id: number, opIndex: number) => {
                        expect({ x, z, id, opIndex }).toEqual({ x: chestLoc.x, z: chestLoc.z, id: chestLoc.id, opIndex: 1 });
                        chestOpens++;
                        open = true;
                        gen++;
                        return { success: true };
                    },
                    getState: () => ({ bank: { isOpen: open, items: bank, noteMode: false }, inventory: inv, equipment: eq, nearbyLocs: [chestLoc] }),
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await reconcileCombatLoadout(s as CombatSession, { style: 'melee', bankOpen: true, leaveBankOpen: true, label: 'Slayer' });
                expect(res.worn).toEqual([1323]);
                expect(chestOpens).toBe(1);
                expect(open).toBe(true);
            } finally {
                clearInterval(timer);
            }
        });
    });

    describe('Regressions: Ranged Camp Single-Combat Admission, Retreat Re-Attack Cancellation & Post-Alch Delay Gating', () => {
        test('runRangedCamp retries campCombatRefusal across the 8-tick single-combat window and settles on the earliest legal tick', async () => {
            const clock = makeTickClock(0);
            let style = 0;
            let autoRetaliate = true;
            let rangedXp = 1000;
            let obsId = 0;
            const gameMessages: any[] = [];
            const attackTicks: number[] = [];
            const player = { name: 'BlueDrag', worldX: 2895, worldZ: 9792, level: 0, lifeId: 1, isDead: false };
            const dragon: any = {
                id: BLUE_DRAGON.npc,
                index: 12,
                name: 'Blue dragon',
                x: 2897,
                z: 9797,
                tileX: 2897,
                tileZ: 9797,
                distance: 5,
                reachable: true,
                inCombat: false,
                targetIndex: -1,
                hp: 105,
                maxHp: 105,
                animId: -1,
                optionsWithIndex: [{ text: 'Attack', opIndex: 2 }],
            };
            const eq: any[] = [
                { id: BLUE_DRAGON.weapon, count: 1, slot: 3 },
                { id: BLUE_DRAGON.shield, count: 1, slot: 5 },
                { id: BLUE_DRAGON.ammo, count: 500, slot: 13 },
            ];
            const inv: any[] = [];
            const ground: any[] = [];
            let acceptedAt = -1;

            const s: any = {
                client: {
                    selfSlot: 1,
                    objType: (id: number) => ({ cost: id === 536 ? 10 : 50, stackable: false }),
                },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                direct: async (a: any) => {
                    if (a.type === 'clickComponent' && (a.componentId === 150 || a.componentId === 151)) {
                        const nextVal = a.componentId === 150;
                        const t = clock.tick() + 1;
                        const off = clock.onTick(() => {
                            if (clock.tick() >= t) {
                                autoRetaliate = nextVal;
                                off();
                            }
                        });
                    }
                    return { success: true };
                },
                sdk: {
                    getState: () => ({
                        player: { ...player },
                        nearbyPlayers: [],
                        nearbyNpcs: [{ ...dragon }],
                        groundItems: ground.map(g => ({ ...g })),
                        gameMessages: [...gameMessages],
                        autoRetaliateEnabled: autoRetaliate,
                        combatStyle: { currentStyle: style, known: true, weaponName: 'Crossbow', styles: [] },
                        inventory: inv.map(i => ({ ...i })),
                        equipment: eq.map(e => ({ ...e })),
                        skills: [
                            { name: 'Hitpoints', level: 99, baseLevel: 99, experience: 13_034_431 },
                            { name: 'Ranged', level: 99, baseLevel: 99, experience: rangedXp },
                        ],
                    }),
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getGroundItems: () => ground,
                    getSkill: (n: string) => ({ level: 99, baseLevel: 99, experience: n === 'Ranged' ? rangedXp : 13_034_431 }),
                    getSkillXp: (n: string) => (n === 'Ranged' ? rangedXp : 0),
                    sendSetCombatStyle: async (idx: number) => {
                        const t = clock.tick() + 1;
                        const off = clock.onTick(() => {
                            if (clock.tick() >= t) {
                                style = idx;
                                off();
                            }
                        });
                        return { success: true };
                    },
                    sendWalk: async () => ({ success: true }),
                    sendInteractNpc: async () => {
                        const now = clock.tick();
                        attackTicks.push(now);
                        // Simulate player_combat.rs2:118 single-way lock (%lastcombat = 0 -> blocked while map_clock < 8).
                        if (now < 8) {
                            const refuseAt = now + 1;
                            const off = clock.onTick(() => {
                                if (clock.tick() >= refuseAt) {
                                    obsId++;
                                    gameMessages.push({
                                        type: 0,
                                        sender: '',
                                        fromSelf: false,
                                        observationId: obsId,
                                        tick: clock.tick(),
                                        text: "I'm already under attack!",
                                    });
                                    off();
                                }
                            });
                            return { success: true };
                        }
                        acceptedAt = now;
                        const hitAt = now + 1;
                        const off = clock.onTick(() => {
                            if (clock.tick() >= hitAt) {
                                eq.find(e => e.slot === 13)!.count -= 1;
                                rangedXp += 420;
                                dragon.hp = 0;
                                dragon.animId = BLUE_DRAGON.deathAnim;
                                ground.push(
                                    { id: 536, count: 1, x: dragon.tileX, z: dragon.tileZ, distance: 0 },
                                    { id: 1751, count: 1, x: dragon.tileX, z: dragon.tileZ, distance: 0 },
                                );
                                off();
                            }
                        });
                        return { success: true };
                    },
                    sendPickup: async (x: number, z: number, id: number) => {
                        player.worldX = x;
                        player.worldZ = z;
                        const idx = ground.findIndex(g => g.id === id && g.x === x && g.z === z);
                        if (idx >= 0) {
                            ground.splice(idx, 1);
                            inv.push({ id, count: 1, slot: inv.length });
                        }
                        return { success: true };
                    },
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await runRangedCamp(s, BLUE_DRAGON, { cap: 200, returnSafe: false });
                expect(res.failure).toBe('');
                expect(res.ok).toBe(true);
                expect(res.credited).toBe(true);
                expect(style).toBe(1);
                // Must have retried through the 8-tick single-combat refusal window instead of aborting after 2 attempts at tick 7.
                expect(attackTicks.length).toBeGreaterThanOrEqual(3);
                expect(acceptedAt).toBeGreaterThanOrEqual(8);
                expect(acceptedAt).toBeLessThanOrEqual(11);
            } finally {
                clearInterval(timer);
            }
        });

        test('deferred re-attacks cancel immediately on Wilderness retreat guard, prayerFlicker.tick(false), and explicit clear', async () => {
            const clock = makeTickClock(20);
            const dispatched: { tick: number; action: any }[] = [];
            let retreat = false;
            let dragonHp = 50;
            const s: any = {
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                direct: async (a: any) => {
                    dispatched.push({ tick: clock.tick(), action: a });
                    return { success: true };
                },
                sdk: {
                    getState: () => ({
                        player: { isDead: false, combat: { targetType: 'npc', targetIndex: 5 } },
                        skills: [
                            { name: 'Hitpoints', level: 25, baseLevel: 70 },
                            { name: 'Strength', level: 70, baseLevel: 70 },
                        ],
                        inventory: [
                            { id: COOKED_KARAMBWAN_ID, count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                            { id: 2440, count: 1, slot: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] },
                        ],
                        nearbyNpcs: [{ id: 941, index: 5, hp: dragonHp }],
                        prayers: { prayerPoints: 50, prayerLevel: 43, activePrayers: Array(15).fill(false) },
                    }),
                    getPrayerState: () => ({ prayerPoints: 50, prayerLevel: 43, activePrayers: Array(15).fill(false) }),
                },
                bot: {},
            };

            // 1. Karambwan bite schedules re-attack for T+4 (tick 24), then retreat triggers on tick 22 -> must NEVER fire.
            await sustainCombatTick(s, {
                foodIds: [COOKED_KARAMBWAN_ID],
                eatAt: 40,
                reAttack: { npcIndex: 5, optionIndex: 2 },
                canReAttack: () => !retreat,
                allowNormalFood: false,
            });
            expect(dispatched.filter(d => d.action.type === 'interactNpc').length).toBe(0);
            clock.advance(2); // tick 22
            retreat = true;
            clock.advance(3); // tick 25 (past T+4 = 24)
            expect(dispatched.filter(d => d.action.type === 'interactNpc').length).toBe(0);

            // 2. Boost potion schedules re-attack for T+3 (tick 28), then prayerFlicker.tick(false) cancels it even when externally managed.
            retreat = false;
            const prevGuard = process.env.PRAYER_GUARD;
            process.env.PRAYER_GUARD = '0';
            try {
                const flicker = createPvmPrayerFlicker(s, { style: 'melee', mode: '4t' });
                expect(flicker.isManagedExternally()).toBe(true);
                await weaveCooldownTick(s, {
                    target: { npcIndex: 5, optionIndex: 2 },
                    canReAttack: () => !retreat,
                    allowBoostPotions: true,
                });
                clock.advance(1); // tick 26
                await flicker.tick(false);
                clock.advance(3); // tick 29 (past T+3 = 28)
                expect(dispatched.filter(d => d.action.type === 'interactNpc').length).toBe(0);
            } finally {
                if (prevGuard === undefined) delete process.env.PRAYER_GUARD;
                else process.env.PRAYER_GUARD = prevGuard;
            }

            // 3. Explicit clearPendingPostDelayAction cancels a manually scheduled action before unlock tick.
            recordOpHeldInputDelay(s, clock.tick(), 3);
            schedulePostDelayAction(s, clock.tick() + 3, { type: 'interactNpc', npcIndex: 5, optionIndex: 2, reason: 'SDK' });
            clearPendingPostDelayAction(s);
            clock.advance(4);
            expect(dispatched.filter(d => d.action.type === 'interactNpc').length).toBe(0);

            // 4. Target dying (hp === 0) before unlock tick cancels deferred re-attack even without a custom callback.
            dragonHp = 50;
            await sustainCombatTick(s, {
                foodIds: [COOKED_KARAMBWAN_ID],
                eatAt: 40,
                reAttack: { npcIndex: 5, optionIndex: 2 },
                allowNormalFood: false,
            });
            clock.advance(1);
            dragonHp = 0;
            clock.advance(4);
            expect(dispatched.filter(d => d.action.type === 'interactNpc').length).toBe(0);
        });

        test('createCombatLoot waits out remaining alchemy p_delay before dispatching subsequent pickup or telegrab', async () => {
            const clock = makeTickClock(0);
            const pickupTicks: number[] = [];
            const telegrabTicks: number[] = [];
            const pack: any[] = [
                { id: 995, count: 50, slot: 0 },
                { id: 561, count: 5, slot: 1 },
                { id: 556, count: 5, slot: 2 },
                { id: 563, count: 5, slot: 3 },
            ];
            const gear = [{ id: 1387, count: 1, slot: 3 }];
            const skills = [
                { name: 'Magic', level: 99, baseLevel: 99, experience: 100 },
                { name: 'Hitpoints', level: 99, baseLevel: 99, experience: 100 },
            ];
            const drop1: any = { id: 225, name: 'Limpwurt root', count: 1, x: 3185, z: 3436, reachable: true };
            const drop2: any = { id: 526, name: 'Bones', count: 1, x: 3185, z: 3436, reachable: true };
            const drop3: any = { id: 526, name: 'Bones', count: 1, x: 3187, z: 3436, reachable: false };
            const ground: any[] = [drop1, drop2, drop3];
            const client: any = {
                executeBotAction: () => ({ success: true }),
                membersAccount: 1,
                selfSlot: 1,
                objType: (id: number) => ({ stackable: [556, 561, 563, 995].includes(id) }),
            };
            setEquipmentObserved(client, true);
            const s: any = {
                name: 'LootDelay',
                client,
                lifecycle: { account: 'LootDelay', server: 'localhost:19081' },
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                bot: {
                    dismissBlockingUI: async () => {},
                    pickupItem: async (item: any) => {
                        pickupTicks.push(clock.tick());
                        const idx = ground.findIndex(g => g === item);
                        if (idx >= 0) ground.splice(idx, 1);
                        pack.push({ id: item.id, count: item.count, slot: pack.length });
                        return { success: true };
                    },
                },
                direct: async (a: any) => {
                    const tExec = clock.tick() + 1;
                    const off = clock.onTick(() => {
                        if (clock.tick() >= tExec) {
                            const row = pack.find(r => r.slot === a.slot);
                            if (row) pack.splice(pack.indexOf(row), 1);
                            pack.find(r => r.id === 561)!.count--;
                            pack[0]!.count += 4;
                            skills[0]!.experience += 65;
                            off();
                        }
                    });
                    return { success: true };
                },
                sdk: {
                    config: { browserLaunchUrl: 'http://localhost:19083/client' },
                    getState: () => ({
                        player: { name: 'LootDelay', lifeId: 1, respawnCount: 0, isDead: false, worldX: 3185, worldZ: 3436, level: 0, combat: { targetType: 'none' } },
                        skills,
                        equipment: gear,
                        groundItems: ground,
                        nearbyPlayers: [],
                        nearbyNpcs: [],
                    }),
                    getInventory: () => pack,
                    getEquipment: () => gear,
                    getStateAge: () => 0,
                    getSkill: (n: string) => skills.find(k => k.name === n),
                    getSkillXp: (n: string) => skills.find(k => k.name === n)?.experience ?? 0,
                    sendSpellOnGroundItem: async (x: number, z: number, id: number) => {
                        telegrabTicks.push(clock.tick());
                        pack.find(r => r.id === 556)!.count--;
                        pack.find(r => r.id === 563)!.count--;
                        const idx = ground.findIndex(g => g.id === id && g.x === x && g.z === z);
                        if (idx >= 0) ground.splice(idx, 1);
                        pack.push({ id, count: 1, slot: pack.length });
                        skills[0]!.experience += 43;
                        return { success: true };
                    },
                },
            };

            const alchPolicy = prepareCombatAlch({
                actor: 'LootDelay',
                server: 'localhost:19081',
                quotes: { origin: 'http://localhost:19083', observedAt: Date.now(), prices: { 225: { price: 1, lastTradeAt: 1 }, 561: { price: 1, lastTradeAt: 1 }, 554: { price: 1, lastTradeAt: 1 } } },
                ids: [225],
                blacklist: [],
                maximum: 2,
                cap: 100,
                hpFloor: 70,
                minimumProfit: 0,
                reserves: { 561: 1 },
                xpMultiplier: 1,
            });
            const loot = createCombatLoot(s, { maximum: 2, cap: 100, xpMultiplier: 1 }, alchPolicy);
            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const r1 = await loot.pickup(drop1);
                expect(r1).toMatchObject({ success: true, alched: 1 });
                const unlockAfterAlch = getDelayedUntilInputTick(s);
                expect(isInputDelayed(s)).toBe(true);

                // Second pickup immediately after alch MUST wait until unlockAfterAlch before calling s.bot.pickupItem.
                const r2 = await loot.pickup(drop2);
                expect(r2.success).toBe(true);
                expect(pickupTicks.length).toBe(2);
                expect(pickupTicks[1]!).toBeGreaterThanOrEqual(unlockAfterAlch);

                // Unreachable telegrab immediately after an active p_delay MUST also wait until unlocked.
                const unlockBeforeTelegrab = recordOpHeldInputDelay(s, clock.tick(), 4);
                const r3 = await loot.pickup(drop3);
                expect(r3.success).toBe(true);
                expect(r3.telegrab).toBe(true);
                expect(telegrabTicks.length).toBe(1);
                expect(telegrabTicks[0]!).toBeGreaterThanOrEqual(unlockBeforeTelegrab);
            } finally {
                clearInterval(timer);
            }
        });

        test('runCombatOwnedLoadout equips worn stackable ammunition before withdrawing overlapping pack reserve', async () => {
            const clock = makeTickClock(0);
            let open = false;
            let generation = 1;
            const inv: any[] = [];
            const eq: any[] = [];
            const bank: any[] = [
                { id: 841, count: 1, slot: 0, name: 'Shortbow' },
                { id: 884, count: 200, slot: 1, name: 'Iron arrow' },
                { id: 379, count: 5, slot: 2, name: 'Lobster' },
            ];
            const wearSlotFor: Record<number, number> = { 841: 3, 884: 13 };
            const stackableIds = new Set([884]);
            const client: any = {
                membersAccount: 1,
                executeBotAction: () => ({ success: true }),
                objType: (id: number) => ({ stackable: stackableIds.has(id), certtemplate: -1, certlink: -1 }),
            };
            setEquipmentObserved(client, true);

            const botProto = {
                openBank: async () => {
                    open = true;
                    generation++;
                    return { success: true };
                },
                depositItem: async () => ({ success: true }),
                withdrawItem: async () => ({ success: true }),
                equipItem: async () => ({ success: true }),
                unequipItem: async () => ({ success: true }),
            };
            const s: any = {
                name: 'OverlapAmmo',
                client,
                tick: clock.tick,
                onTick: clock.onTick,
                ended: new Promise(() => {}),
                bankObservation: () => (open ? { generation, items: bank.map(i => ({ ...i })), at: clock.tick() } : null),
                bot: Object.create(botProto),
                direct: async (a: any) => {
                    if (a.type === 'bankWithdraw') {
                        const row = bank.find(b => b.slot === a.slot);
                        if (row) {
                            const take = a.amount === -1 ? row.count : Math.min(row.count, a.amount);
                            row.count -= take;
                            if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                            if (stackableIds.has(row.id)) {
                                // Real RS2 merges stackable withdrawals into a single inventory stack.
                                const existing = inv.find(i => i.id === row.id);
                                if (existing) existing.count += take;
                                else inv.push({ id: row.id, count: take, slot: inv.length, name: row.name, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                            } else {
                                for (let k = 0; k < take; k++) {
                                    inv.push({ id: row.id, count: 1, slot: inv.length, name: row.name, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] });
                                }
                            }
                            generation++;
                        }
                    } else if (a.type === 'useInventoryItem') {
                        const row = inv.find(i => i.slot === a.slot);
                        if (row) {
                            // Equipping a stackable inventory slot moves the ENTIRE stack into the quiver.
                            inv.splice(inv.indexOf(row), 1);
                            eq.push({ id: row.id, count: row.count, slot: wearSlotFor[row.id] ?? 3, name: row.name });
                        }
                    }
                    return { success: true };
                },
                sdk: {
                    getStateAge: () => 0,
                    getInventory: () => inv,
                    getEquipment: () => eq,
                    getSkill: () => ({ level: 60, baseLevel: 60 }),
                    getState: () => ({
                        player: { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                        inventory: inv,
                        equipment: eq,
                        skills: [{ name: 'Ranged', level: 60, experience: 1000, baseLevel: 60 }],
                        autoRetaliateEnabled: false,
                        prayers: { activePrayers: Array(15).fill(false) },
                        combatStyle: {
                            known: true,
                            currentStyle: 0,
                            tabInterfaceId: eq.some(i => i.slot === 3) ? nativeCombatKitItem(eq.find(i => i.slot === 3)!.id).styleTab : componentId('combat_unarmed'),
                            styles: [{ index: 0 }, { index: 1 }, { index: 2 }],
                        },
                        bank: { isOpen: open, items: bank, noteMode: false },
                    }),
                    sendCloseModal: async () => {
                        open = false;
                        return { success: true };
                    },
                    sendClickComponent: async () => ({ success: true }),
                    sendSetCombatStyle: async () => ({ success: true }),
                },
            };

            const timer = setInterval(() => clock.advance(1), 1);
            try {
                const res = await runCombatOwnedLoadout(s, {
                    bank: { x: 3185, z: 3436, level: 0 },
                    wear: [
                        { id: 841, count: 1, slot: 3 },
                        { id: 884, count: 100, slot: 13 },
                    ],
                    pack: [
                        { id: 884, count: 50 },
                        { id: 379, count: 1 },
                    ],
                    cap: 200,
                    maximumMoves: 64,
                });
                expect(res.failure).toBe('');
                expect(res.ok).toBe(true);
                expect(eq.find(e => e.slot === 13)).toMatchObject({ id: 884, count: 100 });
                expect(inv.find(i => i.id === 884)).toMatchObject({ id: 884, count: 50 });
                expect(inv.find(i => i.id === 379)).toMatchObject({ id: 379, count: 1 });
                expect(bank.find(b => b.id === 884)?.count).toBe(50);
            } finally {
                clearInterval(timer);
            }
        });
    });
});
