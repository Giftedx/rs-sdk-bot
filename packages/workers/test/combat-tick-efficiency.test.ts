import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { markGuardAttackSent, startPrayerGuard } from '../../core/src/prayer-guard';
import { attachOwnKillLootGuard } from '../../core/src/loot';
import {
    COOKED_KARAMBWAN_ID,
    TickInputBudget,
    USER_EVENT_CAP,
    attackNpcNonBlocking,
    canUseFastBankDirect,
    createCombatSwingTracker,
    createPvmPrayerFlicker,
    depositFastOrBot,
    hasOpenBotPrayerGuard,
    inferWeaponSpeedTicks,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    pickupFastOrBot,
    pollPotionsWithinBudget,
    rechargeCombatAltarIfLow,
    combatLootPriority,
    safeSharedLootTables,
    selectEligiblePvmPrayers,
    sustainCombatTick,
    weaveCooldownTick,
    withdrawFastOrBot,
} from '../src/combat/tick-combat';
import { bankCombatLoot, withdrawCombatFood } from '../src/combat/melee-gather';
import { isPrayerWrappedAttack, withCombatPrayer } from '../src/combat/prayer-flick';
import { eatBetweenCasts } from '../src/combat/survivability';
import type { CombatSession } from '../src/combat/types';

function makeDirectHarness(init: {
    tick?: number;
    hp?: number;
    maxHp?: number;
    prayerPoints?: number;
    prayerLevel?: number;
    activePrayers?: boolean[];
    selfSlot?: number;
    inventory?: Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }>;
    equipment?: Array<{ id: number; name: string; count: number; slot: number }>;
    skills?: Array<{ name: string; level: number; baseLevel: number; experience?: number }>;
    nearbyNpcs?: any[];
    groundItems?: any[];
    bankOpen?: boolean;
    bankItems?: Array<{ id: number; name: string; count: number; slot: number }>;
    combatEvents?: any[];
    gameMessages?: any[];
    playerCombat?: { inCombat: boolean; targetType: string; targetIndex: number };
} = {}) {
    let tick = init.tick ?? 100;
    const listeners = new Set<() => void>();
    const directActions: any[] = [];
    const activePrayers = init.activePrayers ?? Array(15).fill(false);

    const state: any = {
        tick,
        player: {
            worldX: 3200,
            worldZ: 3200,
            level: 0,
            lifeId: 1,
            respawnCount: 0,
            combat: init.playerCombat ?? { inCombat: false, targetType: 'none', targetIndex: -1 },
        },
        skills: init.skills ?? [
            { name: 'Hitpoints', level: init.hp ?? 50, baseLevel: init.maxHp ?? 70, experience: 1000 },
            { name: 'Attack', level: 60, baseLevel: 60, experience: 300000 },
            { name: 'Strength', level: 60, baseLevel: 60, experience: 300000 },
            { name: 'Defence', level: 60, baseLevel: 60, experience: 300000 },
            { name: 'Ranged', level: 60, baseLevel: 60, experience: 300000 },
            { name: 'Prayer', level: init.prayerPoints ?? 43, baseLevel: init.prayerLevel ?? 43, experience: 55000 },
        ],
        prayers: {
            prayerPoints: init.prayerPoints ?? 43,
            prayerLevel: init.prayerLevel ?? 43,
            activePrayers,
        },
        inventory: init.inventory ?? [],
        equipment: init.equipment ?? [{ id: 4587, name: 'Dragon scimitar', count: 1, slot: 3 }],
        nearbyNpcs: init.nearbyNpcs ?? [],
        nearbyPlayers: [],
        groundItems: init.groundItems ?? [],
        combatEvents: init.combatEvents ?? [],
        gameMessages: init.gameMessages ?? [],
        combatStyle: { currentStyle: 1 },
        bank: {
            isOpen: init.bankOpen ?? false,
            items: init.bankItems ?? [],
        },
        dialog: { isOpen: false },
        modalOpen: false,
    };

    const advanceTick = (steps = 1) => {
        for (let i = 0; i < steps; i++) {
            tick++;
            state.tick = tick;
            for (const fn of [...listeners]) fn();
        }
    };

    const s: any = {
        tick: () => tick,
        ended: new Promise(() => {}),
        client: init.selfSlot !== undefined ? { selfSlot: init.selfSlot } : {},
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async (action: any) => {
            directActions.push({ tick, ...action });
            if (action.type === 'togglePrayer') {
                activePrayers[action.prayerIndex] = !activePrayers[action.prayerIndex];
            } else if (action.type === 'bankWithdraw') {
                const row = state.bank.items.find((b: any) => b.slot === action.slot);
                if (row && row.count > 0) {
                    const take = action.amount === -1 ? row.count : Math.min(row.count, action.amount);
                    row.count -= take;
                    if (row.count <= 0) state.bank.items = state.bank.items.filter((b: any) => b !== row);
                    const nextSlot = state.inventory.length;
                    state.inventory.push({ id: row.id, name: row.name, count: take, slot: nextSlot });
                }
            } else if (action.type === 'bankDeposit') {
                const row = state.inventory.find((i: any) => i.slot === action.slot);
                if (row) {
                    const put = action.amount === -1 ? row.count : Math.min(row.count, action.amount);
                    row.count -= put;
                    if (row.count <= 0) state.inventory = state.inventory.filter((i: any) => i !== row);
                    state.bank.items.push({ id: row.id, name: row.name, count: put, slot: state.bank.items.length });
                }
            } else if (action.type === 'useInventoryItem') {
                const idx = state.inventory.findIndex((i: any) => i.slot === action.slot);
                if (idx >= 0) {
                    const [eaten] = state.inventory.splice(idx, 1);
                    const hpSkill = state.skills.find((k: any) => k.name === 'Hitpoints');
                    if (hpSkill && (eaten.id === 385 || eaten.id === COOKED_KARAMBWAN_ID)) {
                        const heal = eaten.id === 385 ? 20 : 18;
                        hpSkill.level = Math.min(hpSkill.baseLevel, hpSkill.level + heal);
                    }
                }
            } else if (action.type === 'pickupItem') {
                state.groundItems = state.groundItems.filter((g: any) => g.id !== action.itemId);
                state.inventory.push({ id: action.itemId, name: 'Loot', count: 1, slot: state.inventory.length });
            }
            return { success: true };
        },
        sdk: {
            getState: () => state,
            getInventory: () => state.inventory,
            getEquipment: () => state.equipment,
            getPrayerState: () => state.prayers,
            isPrayerActive: (i: number) => !!activePrayers[i],
            getSkill: (name: string) => state.skills.find((k: any) => k.name === name),
            sendCloseModal: async () => {
                state.bank.isOpen = false;
                return { success: true };
            },
        },
        bot: {},
    };

    return { s: s as CombatSession, state, directActions, advanceTick };
}

describe('tick-combat efficiency', () => {
    describe('attackNpcNonBlocking', () => {
        test('uses direct interactNpc and resolves immediately on engagement without calling s.bot.attack', async () => {
            const npc = {
                index: 12,
                id: 112,
                name: 'Moss giant',
                hp: 60,
                inCombat: false,
                targetIndex: -1,
                optionsWithIndex: [{ text: 'Attack', opIndex: 1 }],
            };
            const { s, state, directActions, advanceTick } = makeDirectHarness({ nearbyNpcs: [npc], selfSlot: 4 });
            let botAttackCalls = 0;
            (s.bot as any).attack = async () => {
                botAttackCalls++;
                return { success: true };
            };

            const promise = attackNpcNonBlocking(s, npc, { timeoutTicks: 2 });
            await Promise.resolve();
            state.player.combat = { inCombat: true, targetType: 'npc', targetIndex: 12 };
            advanceTick(1);
            const res = await promise;

            expect(botAttackCalls).toBe(0);
            expect(res.success).toBe(true);
            expect(res.engaged).toBe(true);
            expect(directActions.map(a => a.type)).toEqual(['interactNpc']);
            expect(directActions[0]).toMatchObject({ npcIndex: 12, optionIndex: 1 });
        });

        test('aborts in 1 tick on refusal message instead of stalling', async () => {
            const npc = {
                index: 19,
                id: 100,
                name: 'Goblin',
                hp: 5,
                inCombat: false,
                optionsWithIndex: [{ text: 'Attack', opIndex: 1 }],
            };
            const { s, state, advanceTick } = makeDirectHarness({ nearbyNpcs: [npc] });

            const start = s.tick();
            const promise = attackNpcNonBlocking(s, npc, { timeoutTicks: 5 });
            await Promise.resolve();
            state.gameMessages.push({ tick: s.tick() + 1, observationId: 10, text: 'Someone else is fighting that.' });
            advanceTick(1);
            const res = await promise;

            expect(res.success).toBe(false);
            expect(res.engaged).toBe(false);
            expect(res.reason).toBe('refused');
            expect(s.tick() - start).toBe(1);
        });

        test('aborts immediately when target is stolen by another player or dies without XP', async () => {
            const npc = {
                index: 21,
                id: 101,
                name: 'Hill giant',
                hp: 35,
                inCombat: false,
                targetIndex: -1,
                optionsWithIndex: [{ text: 'Attack', opIndex: 1 }],
            };
            const { s, state, advanceTick } = makeDirectHarness({ nearbyNpcs: [npc], selfSlot: 3 });

            const p1 = attackNpcNonBlocking(s, npc, { timeoutTicks: 4 });
            await Promise.resolve();
            npc.inCombat = true;
            npc.targetIndex = 32768 + 9;
            advanceTick(1);
            const r1 = await p1;
            expect(r1.success).toBe(false);
            expect(r1.reason).toBe('stolen');

            const p2 = attackNpcNonBlocking(s, { ...npc, inCombat: false, targetIndex: -1 }, { timeoutTicks: 4, xp: () => 500 });
            await Promise.resolve();
            state.nearbyNpcs = [];
            advanceTick(1);
            const r2 = await p2;
            expect(r2.success).toBe(false);
            expect(r2.reason).toBe('target_gone');
        });

        test('delegates to prayer-flick wrapped s.bot.attack when active', async () => {
            const npc = {
                index: 33,
                id: 81,
                name: 'Cow',
                hp: 8,
                inCombat: false,
                distance: 1,
                reachable: true,
                optionsWithIndex: [{ text: 'Attack', opIndex: 1 }],
            };
            const { s, state, directActions } = makeDirectHarness({
                selfSlot: 4,
                nearbyNpcs: [npc],
                skills: [
                    { name: 'Hitpoints', level: 50, baseLevel: 50, experience: 1000 },
                    { name: 'Prayer', level: 43, baseLevel: 43, experience: 55000 },
                ],
            });
            let innerCalls = 0;
            (s.bot as any).attack = async () => {
                innerCalls++;
                return { success: true };
            };
            (s.sdk as any).sendClickPrayer = async () => {};
            state.combatEvents = [];

            let stopped = false;
            const res = await withCombatPrayer(
                s,
                { prayer: 10, cap: 500, hpFloor: 10, mode: 'flick', stop: () => stopped },
                async () => {
                    expect(isPrayerWrappedAttack(s.bot.attack)).toBe(true);
                    const r = await attackNpcNonBlocking(s, npc);
                    stopped = true;
                    return r;
                },
            );

            expect(innerCalls).toBe(1);
            expect(res.result?.success).toBe(true);
            expect(directActions.length).toBe(0);
        });
    });

    describe('Karambwan combo-eating and cooldown sustain', () => {
        test('combo-eats shark + karambwan on tick T and fires re-attack on exact unlock tick T+4 (p_delay(2))', async () => {
            const { s, directActions, advanceTick } = makeDirectHarness({
                tick: 100,
                hp: 30,
                maxHp: 70,
                inventory: [
                    { id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                    {
                        id: COOKED_KARAMBWAN_ID,
                        name: 'Cooked karambwan',
                        count: 1,
                        slot: 1,
                        optionsWithIndex: [{ text: 'Eat', opIndex: 1 }],
                    },
                ],
                playerCombat: { inCombat: true, targetType: 'npc', targetIndex: 12 },
            });

            const res = await sustainCombatTick(s, {
                foodIds: [385],
                eatAt: 40,
                urgentAt: 32,
                reAttack: { npcIndex: 12, optionIndex: 1 },
            });

            expect(res.ate).toBe(true);
            expect(res.combo).toBe(true);
            expect(res.items).toEqual([385, COOKED_KARAMBWAN_ID]);
            expect(res.totalHeal).toBe(38);
            // Karambwan runs p_delay(2): only the 2 food packets fire on tick 100; interactNpc fires on unlock tick 104.
            expect(directActions.length).toBe(2);
            expect(new Set(directActions.map(a => a.tick)).size).toBe(1);
            advanceTick(3);
            expect(directActions.length).toBe(2);
            advanceTick(1); // tick 104 = T + 4
            expect(directActions.length).toBe(3);
            expect(directActions[2]).toMatchObject({ type: 'interactNpc', tick: 104 });
        });

        test('eats karambwan solo on moderate damage and schedules re-attack on unlock tick T+4', async () => {
            const { s, directActions, advanceTick } = makeDirectHarness({
                tick: 110,
                hp: 52,
                maxHp: 70,
                inventory: [
                    { id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                    {
                        id: COOKED_KARAMBWAN_ID,
                        name: 'Cooked karambwan',
                        count: 1,
                        slot: 1,
                        optionsWithIndex: [{ text: 'Eat', opIndex: 1 }],
                    },
                ],
                playerCombat: { inCombat: true, targetType: 'npc', targetIndex: 12 },
            });

            const res = await sustainCombatTick(s, {
                foodIds: [385],
                eatAt: 55,
                urgentAt: 30,
                reAttack: { npcIndex: 12, optionIndex: 1 },
            });

            expect(res.ate).toBe(true);
            expect(res.combo).toBe(false);
            expect(res.items).toEqual([COOKED_KARAMBWAN_ID]);
            expect(directActions.map(a => a.type)).toEqual(['useInventoryItem']);
            advanceTick(4);
            expect(directActions.map(a => a.type)).toEqual(['useInventoryItem', 'interactNpc']);
            expect(directActions[1].tick).toBe(114);
        });

        test('defers normal food by 1 tick when a swing is imminent and HP is above urgentAt, then eats on cooldown', async () => {
            const { s, directActions, advanceTick } = makeDirectHarness({
                tick: 100,
                hp: 40,
                maxHp: 70,
                inventory: [{ id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
                playerCombat: { inCombat: true, targetType: 'npc', targetIndex: 12 },
            });
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(97); // 4t scimitar -> next swing at 101 (cooldownRemaining = 1)

            const deferred = await sustainCombatTick(s, {
                foodIds: [385],
                eatAt: 45,
                urgentAt: 25,
                tracker,
                reAttack: { npcIndex: 12, optionIndex: 1 },
            });
            expect(deferred.deferred).toBe(true);
            expect(deferred.ate).toBe(false);
            expect(directActions.length).toBe(0);

            advanceTick(1); // tick 101: swing fires
            tracker.markSwing(101);
            const eaten = await sustainCombatTick(s, {
                foodIds: [385],
                eatAt: 45,
                urgentAt: 25,
                tracker,
                reAttack: { npcIndex: 12, optionIndex: 1 },
            });
            expect(eaten.ate).toBe(true);
            expect(eaten.deferred).toBe(false);
            expect(directActions.map(a => a.type)).toEqual(['useInventoryItem', 'interactNpc']);
            tracker.dispose();
        });

        test('reserves TickInputBudget synchronously across await comboEat and pollPotionsWithinBudget within 5/tick cap', async () => {
            const { s, directActions } = makeDirectHarness({
                tick: 150,
                hp: 30,
                maxHp: 70,
                prayerPoints: 43,
                prayerLevel: 43,
                inventory: [
                    { id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                    {
                        id: COOKED_KARAMBWAN_ID,
                        name: 'Cooked karambwan',
                        count: 1,
                        slot: 1,
                        optionsWithIndex: [{ text: 'Eat', opIndex: 1 }],
                    },
                ],
                groundItems: [{ id: 592, name: 'Ashes', count: 1, x: 3200, z: 3200, distance: 0 }],
            });
            const budget = new TickInputBudget(() => s.tick());
            const flicker = createPvmPrayerFlicker(s, { protectIndex: 14, style: 'melee', mode: '1t', allowWhenGuardDisabled: true });

            // Combo-eat reserves 2 inputs synchronously (reAttack deferred to T+4 due to karambwan p_delay(2)).
            const pEat = sustainCombatTick(s, {
                foodIds: [385],
                eatAt: 40,
                urgentAt: 32,
                reAttack: { npcIndex: 12, optionIndex: 1 },
                budget,
            });
            expect(budget.remaining()).toBe(3);
            // Prayer buttons (overlay, protect=false) remain active during p_delay: activates 2 prayers -> remaining = 1.
            await flicker.tick(true, undefined, budget);
            expect(budget.remaining()).toBe(1);
            // weaveCooldownTick skips OpObj/OpHeld while karambwan p_delay is active.
            const w = await weaveCooldownTick(s, { target: { npcIndex: 12, optionIndex: 1 }, budget, allowLoot: true, lootFilter: g => g.id === 592 });
            expect(w.acted).toBe(false);
            await pEat;
            expect(directActions.filter(a => a.tick === 150).length).toBeLessThanOrEqual(USER_EVENT_CAP);

            const potBudget = new TickInputBudget(() => 151);
            const mockPotions = {
                doses: 0,
                vials: 0,
                resumes: 0,
                async poll() {
                    this.doses += 1;
                    this.vials += 1;
                    this.resumes += 1;
                },
            };
            await pollPotionsWithinBudget(mockPotions, potBudget);
            expect(potBudget.remaining()).toBe(2);
        });

        test('weaveCooldownTick skips a pile the own-kill loot guard refuses, so no pickup or attack resend is spent', async () => {
            const { s, directActions } = makeDirectHarness({
                tick: 208,
                hp: 70,
                maxHp: 70,
                inventory: [],
                groundItems: [{ id: 592, name: 'Ashes', count: 1, x: 3200, z: 3200, distance: 0 }],
            });
            const refuse: any = { observe() {}, canLoot: () => false, noteAttacked() {}, recordSelfTile() {}, reset() {} };
            const attached = attachOwnKillLootGuard(s, { guard: refuse, log: () => {} });
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(208);
            const r = await weaveCooldownTick(s, { target: { npcIndex: 12, optionIndex: 1 }, tracker, allowLoot: true, lootFilter: g => g.id === 592 });
            expect(r).toEqual({ acted: false, reattacked: false });
            expect(directActions.filter(x => x.type === 'pickupItem')).toEqual([]);
            attached.stop();
            tracker.dispose();
        });

        test('eatBetweenCasts in survivability.ts uses comboEat when karambwan is carried and fires attack on T+4', async () => {
            const { s, directActions, advanceTick } = makeDirectHarness({
                tick: 160,
                hp: 30,
                maxHp: 70,
                inventory: [
                    { id: 385, name: 'Shark', count: 1, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
                    {
                        id: COOKED_KARAMBWAN_ID,
                        name: 'Cooked karambwan',
                        count: 1,
                        slot: 1,
                        optionsWithIndex: [{ text: 'Eat', opIndex: 1 }],
                    },
                ],
                playerCombat: { inCombat: true, targetType: 'npc', targetIndex: 12 },
            });

            const p = eatBetweenCasts(s as any, {
                food: [385],
                eatAt: 45,
                timeoutTicks: 4,
                attempts: 1,
                attack: { type: 'interactNpc', npcIndex: 12, optionIndex: 1 },
            });
            await Promise.resolve();
            advanceTick(1);
            const res = await p;
            expect(res).not.toBeNull();
            expect(res!.hpAfter - res!.hpBefore).toBe(38);
            expect(directActions.filter(a => a.type === 'useInventoryItem').length).toBe(2);
            // Advance remaining 3 ticks to T+4 (tick 164) for karambwan p_delay(2) unlock re-attack.
            advanceTick(3);
            expect(directActions[directActions.length - 1]).toMatchObject({ type: 'interactNpc', tick: 164 });
        });
    });

    describe('PvM prayer flicking & openBot prayer guard exclusion', () => {
        test('flicks eligible prayers at 1t and 4t cadence within 5 USER_EVENT/tick cap and disables off-combat', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                tick: 50,
                prayerPoints: 43,
                prayerLevel: 43,
                activePrayers: Array(15).fill(false),
            });
            const flicker = createPvmPrayerFlicker(s, {
                protectIndex: 14,
                style: 'melee',
                mode: '4t',
                allowWhenGuardDisabled: true,
            });
            expect(flicker.isManagedExternally()).toBe(false);

            // Tick 50: turns on Protect from Melee (14) + Superhuman Strength (10)
            await flicker.tick(true, { npcIndex: 12, optionIndex: 1 });
            expect(state.prayers.activePrayers[14]).toBe(true);
            expect(state.prayers.activePrayers[10]).toBe(true);
            expect(directActions.filter(a => a.tick === 50).length).toBe(3);

            // Ticks 51-53: waits for 4-tick cadence
            advanceTick(1);
            await flicker.tick(true);
            expect(directActions.filter(a => a.tick === 51).length).toBe(0);

            advanceTick(3); // Tick 54: 4 ticks elapsed -> same-tick off+on flick + re-attack = 5 inputs
            await flicker.tick(true, { npcIndex: 12, optionIndex: 1 });
            const tick54 = directActions.filter(a => a.tick === 54);
            expect(tick54.length).toBe(USER_EVENT_CAP);
            expect(tick54.filter(a => a.type === 'togglePrayer').length).toBe(4);
            expect(state.prayers.activePrayers[14]).toBe(true);
            expect(state.prayers.activePrayers[10]).toBe(true);
            expect(flicker.flickCount()).toBe(1);

            // Combat stops -> turns owned prayers back off
            advanceTick(1);
            await flicker.tick(false);
            expect(state.prayers.activePrayers[14]).toBe(false);
            expect(state.prayers.activePrayers[10]).toBe(false);
            expect(selectEligiblePvmPrayers({ prayerPoints: 0, prayerLevel: 43 }, { protectIndex: 14, style: 'melee' })).toEqual([]);
        });

        test('yields completely when openBot prayer guard is active across session prototypes', async () => {
            const { s, directActions } = makeDirectHarness({ prayerPoints: 43, prayerLevel: 43 });
            (s.client as any).executeBotAction = function executeBotAction() {
                return { success: true };
            };
            const guard = startPrayerGuard(s as any, {
                offence: false,
                melee: () => true,
            });
            const child = Object.create(s);
            try {
                expect(hasOpenBotPrayerGuard(child)).toBe(true);
                const flicker = createPvmPrayerFlicker(child, {
                    protectIndex: 14,
                    style: 'melee',
                    mode: '1t',
                    allowWhenGuardDisabled: true,
                });
                expect(flicker.isManagedExternally()).toBe(true);
                await flicker.tick(true, { npcIndex: 12, optionIndex: 1 });
                expect(directActions.length).toBe(0);
            } finally {
                await guard.release();
            }
            expect(hasOpenBotPrayerGuard(child)).toBe(false);
        });

        test('detects openBot prayer guard through plan-row-live RAW_TARGET session and sdk proxies', async () => {
            const { s } = makeDirectHarness({ prayerPoints: 43, prayerLevel: 43 });
            const RAW_TARGET = Symbol.for('rsbot.workerExecution.rawTarget');
            const guard = startPrayerGuard(s as any, { offence: false, melee: () => true });
            const sdkProxy = new Proxy(s.sdk, {
                get(target, prop) {
                    return prop === RAW_TARGET ? target : Reflect.get(target, prop, target);
                },
            });
            const sessionProxy = new Proxy(s, {
                get(target, prop) {
                    if (prop === RAW_TARGET) return target;
                    if (prop === 'sdk') return sdkProxy;
                    return Reflect.get(target, prop, target);
                },
            });
            try {
                expect(hasOpenBotPrayerGuard(sessionProxy)).toBe(true);
            } finally {
                await guard.release();
            }
        });
    });

    describe('Attack-cooldown tick weaving', () => {
        test('infers rev-289 weapon speeds accurately', () => {
            for (const [id, name, ticks] of [[4153, 'Granite maul', 7], [4158, 'Leaf-bladed spear', 5], [4170, "Slayer's staff", 4], [4151, 'Abyssal whip', 4]] as const) {
                expect(inferWeaponSpeedTicks(id, undefined, 1)).toBe(ticks);
                expect(inferWeaponSpeedTicks(undefined, name, 1)).toBe(ticks);
            }
            expect(inferWeaponSpeedTicks(2883, 'Ogre bow', 0)).toBe(7);
            expect(inferWeaponSpeedTicks(2883, 'Ogre bow', 1)).toBe(6);
            expect(inferWeaponSpeedTicks(4153, 'Shortbow', 1)).toBe(7);
            expect(inferWeaponSpeedTicks(806, 'Bronze dart', 1)).toBe(2);
            expect(inferWeaponSpeedTicks(841, 'Shortbow', 1)).toBe(3);
            expect(inferWeaponSpeedTicks(4587, 'Dragon scimitar', 1)).toBe(4);
            expect(inferWeaponSpeedTicks(undefined, 'Rune longsword', 0)).toBe(5);
            expect(inferWeaponSpeedTicks(undefined, 'Rune 2h sword', 0)).toBe(7);
        });

        test('weaves boost sip (T+3), bone bury (T+2), and non-overwriting loot (T+1) during cooldown within 5/tick cap', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                tick: 200,
                inventory: [
                    {
                        id: 2440,
                        name: 'Super strength(4)',
                        count: 1,
                        slot: 0,
                        optionsWithIndex: [{ text: 'Drink', opIndex: 1 }],
                    },
                    {
                        id: 526,
                        name: 'Bones',
                        count: 1,
                        slot: 1,
                        optionsWithIndex: [{ text: 'Bury', opIndex: 1 }],
                    },
                ],
                groundItems: [{ id: 592, name: 'Ashes', count: 1, x: 3200, z: 3200, distance: 0 }],
            });
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(200); // 4t scimitar: cooldownRemaining = 4 at tick 200
            const cooldownState = { lastPotTick: -10, lastBuryTick: -10 };

            // Tick 200 (cooldown=4): sips boost potion (p_delay(1) -> no same-tick OpNpc; schedules re-attack at T+3 = 203).
            const r1 = await weaveCooldownTick(s, {
                target: { index: 12, optionIndex: 1 },
                tracker,
                allowBoostPotions: true,
                allowBury: true,
                allowLoot: true,
                lootFilter: g => g.id === 592,
                cooldownState,
            });
            expect(r1).toEqual({ acted: true, kind: 'boost', reattacked: false });
            expect(directActions.filter(a => a.tick === 200).map(a => a.type)).toEqual(['useInventoryItem']);
            advanceTick(2); // ticks 201..202 still under potion p_delay(1)
            expect(directActions.filter(a => a.tick === 201 || a.tick === 202)).toEqual([]);
            advanceTick(1); // tick 203 = T+3 unlock fires re-attack automatically
            expect(directActions.filter(a => a.tick === 203).map(a => a.type)).toEqual(['interactNpc']);

            // Tick 204 (fresh swing, cooldown=4): buries bones (p_delay(0) -> schedules re-attack at T+2 = 206).
            advanceTick(1);
            tracker.markSwing(204);
            const r2 = await weaveCooldownTick(s, {
                target: { npcIndex: 12, optionIndex: 1 },
                tracker,
                allowBoostPotions: true,
                allowBury: true,
                allowLoot: true,
                lootFilter: g => g.id === 592,
                cooldownState,
            });
            expect(r2).toEqual({ acted: true, kind: 'bury', reattacked: false });
            expect(directActions.filter(a => a.tick === 204).map(a => a.type)).toEqual(['useInventoryItem']);
            advanceTick(1); // tick 205 still under bone bury p_delay(0)
            expect(directActions.filter(a => a.tick === 205)).toEqual([]);
            advanceTick(1); // tick 206 = T+2 unlock fires re-attack automatically
            expect(directActions.filter(a => a.tick === 206).map(a => a.type)).toEqual(['interactNpc']);

            // Tick 208 (fresh swing, cooldown=4): loots tile item ONLY on tick 208 (no same-tick OpNpc target overwrite), re-attacks on tick 209 (T+1).
            advanceTick(2);
            tracker.markSwing(208);
            const budget = new TickInputBudget(() => s.tick());
            const r3 = await weaveCooldownTick(s, {
                target: { npcIndex: 12, optionIndex: 1 },
                tracker,
                budget,
                allowLoot: true,
                lootFilter: g => g.id === 592,
                cooldownState,
            });
            expect(r3).toEqual({ acted: true, kind: 'loot', reattacked: false });
            expect(budget.remaining()).toBe(4);
            expect(directActions.filter(a => a.tick === 208).map(a => a.type)).toEqual(['pickupItem']);
            advanceTick(1); // tick 209 = T+1 fires re-attack before next swing at 212
            expect(directActions.filter(a => a.tick === 209).map(a => a.type)).toEqual(['interactNpc']);

            // Tick 211 (cooldown=1): outside cooldown window -> skips
            advanceTick(2);
            state.groundItems.push({ id: 592, name: 'Ashes', count: 1, x: 3200, z: 3200, distance: 0 });
            const r4 = await weaveCooldownTick(s, {
                target: { npcIndex: 12, optionIndex: 1 },
                tracker,
                allowLoot: true,
                lootFilter: g => g.id === 592,
            });
            expect(r4).toEqual({ acted: false, reattacked: false });
            expect(directActions.filter(a => a.tick === 211).length).toBe(0);
            tracker.dispose();
        });

        // The player walks one tile a tick to a pile off its tile. A re-attack before it stands on the pile replaces the
        // pickup, the pile stays, and a weave that tries it again sends OpObj and OpNpc in one tick (the server keeps one).
        test('a pile off the tile gets its re-attack one tick after the walk, and no second pickup or pickup beside an attack', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                tick: 300,
                groundItems: [
                    { id: 563, name: 'Law rune', count: 1, x: 3202, z: 3200, distance: 2 },
                    { id: 205, name: 'Grimy harralander', count: 1, x: 3201, z: 3200, distance: 1 },
                ],
            });
            const tracker = createCombatSwingTracker(s);
            const weave = () => weaveCooldownTick(s, {
                target: { npcIndex: 12, optionIndex: 1 },
                tracker,
                allowLoot: true,
                maxLootDistance: 2,
                lootFilter: g => g.id === 563 || g.id === 205,
            });
            tracker.markSwing(300);
            expect((await weave()).kind).toBe('loot');
            advanceTick(1); // 301: the player walks; the re-attack waits, and the second pile waits for it.
            expect(await weave()).toEqual({ acted: false, reattacked: false });
            advanceTick(1); // 302
            expect(directActions.filter(a => a.tick === 301 || a.tick === 302)).toEqual([]);
            advanceTick(1); // 303: the re-attack goes out; a pickup in the same tick would overwrite its target.
            tracker.markSwing(303);
            expect(await weave()).toEqual({ acted: false, reattacked: false });
            expect(directActions.filter(a => a.tick === 303).map(a => a.type)).toEqual(['interactNpc']);
            advanceTick(1); // 304: free again.
            expect((await weave()).kind).toBe('loot');
            expect(directActions.filter(a => a.tick === 304).map(a => a.type)).toEqual(['pickupItem']);
            tracker.dispose();
        });

        test('a full guard flick leaves burial for the next cooldown slot and the attack for its actual unlock', async () => {
            const { s, directActions, advanceTick } = makeDirectHarness({
                tick: 400,
                inventory: [{ id: 532, name: 'Big bones', count: 1, slot: 1, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] }],
            });
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(400);
            const weave = () => weaveCooldownTick(s, { target: { npcIndex: 12, optionIndex: 1 }, tracker, allowBury: true });
            markGuardAttackSent(s.sdk, 400);
            expect((await weave()).acted).toBe(false);
            advanceTick();
            expect((await weave()).kind).toBe('bury');
            advanceTick(2);
            expect(directActions.map(a => [a.tick, a.type])).toEqual([[401, 'useInventoryItem'], [403, 'interactNpc']]);
            tracker.dispose();
        });

        test('no weave pickup in a tick in which the prayer guard sent its re-attack', async () => {
            const { s, directActions } = makeDirectHarness({
                tick: 400,
                groundItems: [{ id: 592, name: 'Ashes', count: 1, x: 3200, z: 3200, distance: 0 }],
            });
            const tracker = createCombatSwingTracker(s);
            tracker.markSwing(400);
            markGuardAttackSent(s.sdk, 400);
            const r = await weaveCooldownTick(s, { target: { npcIndex: 12, optionIndex: 1 }, tracker, allowLoot: true, lootFilter: g => g.id === 592 });
            expect(r).toEqual({ acted: false, reattacked: false });
            expect(directActions.filter(a => a.type === 'pickupItem')).toEqual([]);
            tracker.dispose();
        });
    });

    describe('Fast batch banking (withdrawBatchFast / depositBatchFast)', () => {
        test('batches 5 bankWithdraw and bankDeposit actions in a single tick on direct sessions', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                tick: 10,
                bankOpen: true,
                bankItems: [
                    { id: 1001, name: 'Item A', count: 5, slot: 0 },
                    { id: 1002, name: 'Item B', count: 5, slot: 1 },
                    { id: 1003, name: 'Item C', count: 5, slot: 2 },
                    { id: 1004, name: 'Item D', count: 5, slot: 3 },
                    { id: 1005, name: 'Item E', count: 5, slot: 4 },
                ],
            });
            expect(canUseFastBankDirect(s)).toBe(true);

            const wPromise = withdrawFastOrBot(s, [
                { id: 1001, amount: 1 },
                { id: 1002, amount: 1 },
                { id: 1003, amount: 1 },
                { id: 1004, amount: 1 },
                { id: 1005, amount: 1 },
            ]);
            await Promise.resolve();
            advanceTick(1);
            const wRes = await wPromise;

            expect(wRes.ok).toBe(true);
            const withdrawActions = directActions.filter(a => a.type === 'bankWithdraw');
            expect(withdrawActions.length).toBe(5);
            expect(new Set(withdrawActions.map(a => a.tick)).size).toBe(1);
            expect(state.inventory.length).toBe(5);

            const dPromise = depositFastOrBot(s, [
                { id: 1001, amount: -1 },
                { id: 1002, amount: -1 },
                { id: 1003, amount: -1 },
                { id: 1004, amount: -1 },
                { id: 1005, amount: -1 },
            ]);
            await Promise.resolve();
            advanceTick(1);
            const dRes = await dPromise;

            expect(dRes.ok).toBe(true);
            const depositActions = directActions.filter(a => a.type === 'bankDeposit');
            expect(depositActions.length).toBe(5);
            expect(new Set(depositActions.map(a => a.tick)).size).toBe(1);
            expect(state.inventory.length).toBe(0);
        });

        test('withdrawCombatFood and bankCombatLoot in melee-gather.ts use fast batch banking when available', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                tick: 20,
                bankOpen: true,
                bankItems: [
                    { id: 385, name: 'Shark', count: 10, slot: 0 },
                    { id: 373, name: 'Swordfish', count: 10, slot: 1 },
                ],
            });
            let bankGen = 1;
            (s as any).bankObservation = () => ({ generation: bankGen, items: state.bank.items });
            (s.bot as any).openBank = async () => {
                state.bank.isOpen = true;
                bankGen++;
                return { success: true };
            };
            const driveTicks = async <T>(promise: Promise<T>, max = 12): Promise<T> => {
                let done = false;
                const wrapped = promise.finally(() => {
                    done = true;
                });
                for (let i = 0; i < max && !done; i++) {
                    await Promise.resolve();
                    await Promise.resolve();
                    if (!done) advanceTick(1);
                }
                return wrapped;
            };

            const withdrawnCount = await driveTicks(withdrawCombatFood(s, 4));
            expect(withdrawnCount).toBe(4);
            expect(directActions.some(a => a.type === 'bankWithdraw')).toBe(true);

            state.inventory.push(
                { id: 1739, name: 'Cowhide', count: 1, slot: state.inventory.length },
                { id: 526, name: 'Bones', count: 1, slot: state.inventory.length + 1 },
            );
            await driveTicks(bankCombatLoot(s, /cowhide|bones/i));
            expect(directActions.filter(a => a.type === 'bankDeposit').length).toBe(2);
        });

        test('falls back cleanly to s.bot.withdrawItem / depositItem when legacy mock overrides exist', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                bankOpen: true,
                bankItems: [{ id: 385, name: 'Shark', count: 3, slot: 0 }],
            });
            let botWithdrawCalls = 0;
            let botDepositCalls = 0;
            (s.bot as any).withdrawItem = async (row: any, amount: number) => {
                botWithdrawCalls++;
                state.inventory.push({ id: row.id, name: row.name, count: amount, slot: state.inventory.length });
                return { success: true };
            };
            (s.bot as any).depositItem = async (row: any) => {
                botDepositCalls++;
                state.inventory = state.inventory.filter((i: any) => i.id !== row.id);
                return { success: true };
            };
            expect(canUseFastBankDirect(s)).toBe(false);

            const wPromise = withdrawFastOrBot(s, [{ id: 385, amount: 2 }]);
            await Promise.resolve();
            advanceTick(1);
            const w = await wPromise;
            expect(w.ok).toBe(true);
            expect(botWithdrawCalls).toBe(1);

            const dPromise = depositFastOrBot(s, [{ id: 385, amount: -1 }]);
            await Promise.resolve();
            advanceTick(1);
            const d = await dPromise;
            expect(d.ok).toBe(true);
            expect(botDepositCalls).toBe(1);
            expect(directActions.length).toBe(0);
        });

        test('withdrawFastOrBot preserves amount: -1 (withdraw-all) on both fast and fallback paths', async () => {
            const fast = makeDirectHarness({
                bankOpen: true,
                bankItems: [
                    { id: 385, name: 'Shark', count: 13, slot: 0 },
                    { id: 329, name: 'Salmon', count: 20, slot: 1 },
                ],
            });
            const fwPromise = withdrawFastOrBot(fast.s, [
                { id: 385, amount: -1 },
                { id: 329, amount: 3 },
            ]);
            await Promise.resolve();
            fast.advanceTick(1);
            const fw = await fwPromise;
            expect(fw.ok).toBe(true);
            expect(fast.state.inventory.filter((i: any) => i.id === 385).reduce((n: number, i: any) => n + i.count, 0)).toBe(13);
            expect(fast.state.inventory.filter((i: any) => i.id === 329).reduce((n: number, i: any) => n + i.count, 0)).toBe(3);

            const legacy = makeDirectHarness({
                bankOpen: true,
                bankItems: [{ id: 385, name: 'Shark', count: 4, slot: 0 }],
            });
            let took = 0;
            (legacy.s.bot as any).withdrawItem = async (row: any, amount: number) => {
                took = amount;
                legacy.state.inventory.push({ id: row.id, name: row.name, count: amount, slot: 0 });
                return { success: true };
            };
            const lwPromise = withdrawFastOrBot(legacy.s, [{ id: 385, amount: -1 }]);
            await Promise.resolve();
            legacy.advanceTick(1);
            const lw = await lwPromise;
            expect(lw.ok).toBe(true);
            expect(took).toBe(4);
        });
    });

    describe('Wave 2B OPT-020 holdExternalGuard, Defence/swing-sync prayers, NPC targeting & global loot', () => {
        test('createPvmPrayerFlicker with holdExternalGuard holds openBot guard, caps flicked prayers at <=2 within 5/t budget, and releases cleanly', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                prayerLevel: 45,
                prayerPoints: 40,
            });
            (s.client as any).executeBotAction = () => ({ success: true });
            const guard = startPrayerGuard(s as any);
            expect(hasOpenBotPrayerGuard(s)).toBe(true);

            const tracker = createCombatSwingTracker(s);
            const flicker = createPvmPrayerFlicker(s, {
                protectIndex: 14,
                style: 'melee',
                mode: '4t',
                includeDefence: true,
                holdExternalGuard: true,
                tracker,
            });
            expect(flicker.isManagedExternally()).toBe(false);
            const wanted = selectEligiblePvmPrayers(state.prayers as any, { protectIndex: 14, style: 'melee', includeDefence: true, maxPrayers: 4 });
            expect(wanted).toEqual([14, 10, 11, 9]);

            // 4t flick with reAttack fits at most 2 prayers (2*2 + 1 = 5 <= USER_EVENT_CAP): selects [14, 10], never overflows with 3rd/4th prayer.
            await flicker.tick(true, { npcIndex: 5, optionIndex: 2 }, new TickInputBudget(() => s.tick()));
            expect(directActions.filter(a => a.type === 'togglePrayer').map(a => a.prayerIndex)).toEqual([14, 10]);
            advanceTick(1);
            await flicker.stop();
            guard.stop();
            tracker.dispose();
        });

        test('isNpcTargetingOtherPlayer allows unclaimed targetIndex:-1 even when inCombat:true and flags real competitors', () => {
            const st = { nearbyPlayers: [{ index: 9, combat: { targetType: 'npc', targetIndex: 50 } }] };
            const unclaimed = { index: 12, inCombat: true, targetIndex: -1 };
            const mine = { index: 13, inCombat: true, targetIndex: 32768 + 4 };
            const competing = { index: 14, inCombat: true, targetIndex: 32768 + 9 };
            expect(isNpcTargetingMe(st, mine, 4)).toBe(true);
            expect(isNpcTargetingOtherPlayer(st, unclaimed, 4)).toBe(false);
            expect(isNpcTargetingOtherPlayer(st, mine, 4)).toBe(false);
            expect(isNpcTargetingOtherPlayer(st, competing, 4)).toBe(true);
        });

        test('combatLootPriority prioritizes RDT drops over minor coins/feathers and rechargeCombatAltarIfLow skips >=70%', async () => {
            const tables = safeSharedLootTables();
            expect(combatLootPriority({ id: 2366, count: 1 }, [], tables)).toBe(3); // Shield left half (RDT)
            expect(combatLootPriority({ id: 995, count: 2 }, [], tables)).toBe(0); // Tiny coins skipped
            expect(combatLootPriority({ id: 563, count: 2 }, [], tables)).toBe(1); // Law runes accepted

            const { s } = makeDirectHarness({ prayerLevel: 50, prayerPoints: 40 });
            expect(await rechargeCombatAltarIfLow(s, { threshold: 0.7 })).toBe(false);
        });

        test('rechargeCombatAltarIfLow aborts the altar trip signal within one tick of a stop', async () => {
            const { s, advanceTick } = makeDirectHarness({ prayerLevel: 50, prayerPoints: 10 });
            const startTick = s.tick();
            let stopped = false;
            let abortedAt: number | undefined;
            let listeners = 0;
            const onTick = s.onTick!.bind(s);
            s.onTick = fn => {
                listeners++;
                const off = onTick(fn);
                return () => {
                    listeners--;
                    off();
                };
            };
            const recharge = (async (_s: unknown, _world: unknown, o: { signal?: AbortSignal }) => {
                for (let i = 0; i < 10 && !o.signal?.aborted; i++) {
                    if (s.tick() - startTick === 3) stopped = true;
                    advanceTick();
                    await Promise.resolve();
                }
                abortedAt = o.signal?.aborted ? s.tick() - startTick : undefined;
                return { ok: false, before: 10, after: 10 };
            }) as any;
            const result = await rechargeCombatAltarIfLow(s, { threshold: 0.7, stop: () => stopped }, { recharge, world: (async () => ({})) as any });
            expect(result).toBe(false);
            expect(abortedAt).toBe(4);
            expect(listeners).toBe(0);
        });

        test('rechargeCombatAltarIfLow asks the altar trip to end on the ground floor', async () => {
            const { s } = makeDirectHarness({ prayerLevel: 50, prayerPoints: 10 });
            let seen: { endLevel?: number; maxCost?: number; legTimeoutTicks?: number } | undefined;
            const recharge = (async (_s: unknown, _world: unknown, o: { endLevel?: number; maxCost?: number; legTimeoutTicks?: number }) => {
                seen = { endLevel: o.endLevel, maxCost: o.maxCost, legTimeoutTicks: o.legTimeoutTicks };
                return { ok: true, before: 10, after: 50, base: 50, ticks: 20 };
            }) as any;
            expect(await rechargeCombatAltarIfLow(s, { threshold: 0.7 }, { recharge, world: (async () => ({})) as any })).toBe(true);
            expect(seen).toEqual({ endLevel: 0, maxCost: 60, legTimeoutTicks: 80 });
        });

        test('rechargeCombatAltarIfLow with maxCost: Infinity and threshold: 1 removes the 60-cost cap, lets walk-leg scale legTimeoutTicks, and recharges above 70%', async () => {
            // Reproduces crawler/high-HP threshold (31/43 >= floor(43*0.7)=30) and long walk from Taverley/Edgeville (> 60 tiles).
            const { s } = makeDirectHarness({ prayerLevel: 43, prayerPoints: 31 });
            let seen: { maxCost?: number; legTimeoutTicks?: number; minMissing?: number; endLevel?: number } | undefined;
            const recharge = (async (_s: unknown, _world: unknown, o: { maxCost?: number; legTimeoutTicks?: number; minMissing?: number; endLevel?: number }) => {
                seen = { maxCost: o.maxCost, legTimeoutTicks: o.legTimeoutTicks, minMissing: o.minMissing, endLevel: o.endLevel };
                return { ok: true, before: 31, after: 43, base: 43, ticks: 45 };
            }) as any;
            expect(await rechargeCombatAltarIfLow(s, { threshold: 1, maxCost: Infinity }, { recharge, world: (async () => ({})) as any })).toBe(true);
            expect(seen).toEqual({ maxCost: undefined, legTimeoutTicks: undefined, minMissing: 12, endLevel: 0 });
        });
    });

    describe('Wave 2 1t melee prayer eligibility & zero-drain cadence', () => {
        test('selectEligiblePvmPrayers picks Ultimate Strength below Protect Melee (33/39) and pairs Protect+Ultimate at 43', () => {
            expect(selectEligiblePvmPrayers({ prayerLevel: 33, prayerPoints: 33 }, { protectIndex: 14, style: 'melee' })).toEqual([10, 5]);
            expect(selectEligiblePvmPrayers({ prayerLevel: 39, prayerPoints: 39 }, { protectIndex: 14, style: 'melee' })).toEqual([10, 11]);
            expect(selectEligiblePvmPrayers({ prayerLevel: 43, prayerPoints: 43 }, { protectIndex: 14, style: 'melee' })).toEqual([14, 10]);
        });

        test('createPvmPrayerFlicker in mode 1t resets active prayers every tick within 5/t cap', async () => {
            const { s, state, directActions, advanceTick } = makeDirectHarness({
                tick: 80,
                prayerLevel: 39,
                prayerPoints: 39,
                activePrayers: Array(15).fill(false),
            });
            const flicker = createPvmPrayerFlicker(s, {
                protectIndex: 14,
                style: 'melee',
                mode: '1t',
                holdExternalGuard: true,
                allowWhenGuardDisabled: true,
            });
            await flicker.tick(true);
            expect(state.prayers.activePrayers[10]).toBe(true);
            expect(state.prayers.activePrayers[11]).toBe(true);
            expect(directActions.filter(a => a.tick === 80).length).toBe(2);

            advanceTick(1);
            await flicker.tick(true);
            const tick81 = directActions.filter(a => a.tick === 81 && a.type === 'togglePrayer');
            expect(tick81.length).toBe(4);
            expect(tick81.length).toBeLessThanOrEqual(USER_EVENT_CAP);
            expect(state.prayers.activePrayers[10]).toBe(true);
            expect(state.prayers.activePrayers[11]).toBe(true);
            expect(flicker.flickCount()).toBe(1);

            advanceTick(1);
            await flicker.stop();
            expect(state.prayers.activePrayers[10]).toBe(false);
            expect(state.prayers.activePrayers[11]).toBe(false);
        });

        test('pickupFastOrBot marks blockedOwn when OwnKillLootGuard rejects a foreign drop', async () => {
            const s = {
                tick: () => 50,
                onTick: () => () => {},
                sdk: {
                    getInventory: () => [],
                    getState: () => ({ inventory: [], groundItems: [] }),
                },
                bot: {},
                direct: async () => ({
                    success: false,
                    reason: 'own_kill_loot_guard',
                    message: 'OwnKillLootGuard: blocked',
                }),
            } as unknown as CombatSession;
            const res = await pickupFastOrBot(s, { id: 225, x: 2908, z: 3294 });
            expect(res).toEqual({ success: false, gained: 0, blockedOwn: true });
        });

        test('melee-gather.ts and ranged.ts use zero-drain 1t prayer flickers instead of 4t', () => {
            const meleeSrc = readFileSync(resolve(import.meta.dir, '../src/combat/melee-gather.ts'), 'utf8');
            const rangedSrc = readFileSync(resolve(import.meta.dir, '../src/combat/ranged.ts'), 'utf8');
            expect(meleeSrc).not.toMatch(/createPvmPrayerFlicker\([^;]*mode:\s*'4t'/);
            expect(rangedSrc).not.toMatch(/createPvmPrayerFlicker\([^;]*mode:\s*'4t'/);
        });
    });
});
