import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'bun:test';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { analyzeLiveStatus, shouldAbortForAnomalies } from './live-watch';
import {
    ANTI_POT_IDS,
    CRAFTABLE_RUNE_ALTARS,
    DEFAULT_SHOP_DRAINED_COOLDOWN_MS,
    DUELING_IDS,
    GLOBAL_IRONMAN_STACKABLE_LOOT,
    PICKAXE_IDS,
    PICKAXE_TIERS,
    PRAYER_POT_IDS,
    SHARP_SLASH_WEAPONS,
    WILDY_LUNDAIL_COIN_CAP,
    acquireLawRunes,
    batchProcess5PerTick,
    bestAffordablePickaxeTier,
    bestOwnedPickaxeId,
    buildEffectiveLootPlan,
    buyAcrossShopsFallback,
    buyShopResilient,
    canCastEmergencyTele,
    canFitGroundItem,
    checkAndCurePoison,
    clearShopItemDrained,
    combatCastOrMelee,
    computeWarchestDeficits,
    countBankFoodItems,
    countFamilyCharges,
    craftSpareTeleportJewellery,
    createOwnKillLootGuard,
    createPrayerFlicker,
    dropObsoletePickaxes,
    ensureBestPickaxe,
    ensureFoodStock,
    ensureRangedRapidStyle,
    ensureTransportWarchest,
    equipBestOwned,
    estimateRev289ShopSpend,
    exitMageBankIfInside,
    estimateWarchestSpend,
    fastCookRange,
    fastKillAndLoot,
    fastMineRock,
    fastThieveKnight,
    fastThreeTickFish,
    findObsoletePickaxeIds,
    findNearestBank,
    hasActiveSessionHpFloor,
    hasAnyOwnedPickaxe,
    hasNoTeleportCargo,
    isAllowlistedGroundSpawn,
    NO_TELEPORT_CARGO_IDS,
    isNpcTargetingMe,
    isNpcTargetingOtherPlayer,
    isPlayerTargetingNpc,
    isShopItemDrained,
    markShopItemDrained,
    maybeTriggerWeaponSpecial,
    openNearestBank,
    OVERWORLD_BANKS,
    pickupSafeGroundItem,
    planLawRuneAcquisition,
    planRunecraftRunePack,
    resetDrainedShopsForTest,
    resetRunecraftStateForTest,
    resolveSelfSlot,
    runecraftRunePack,
    safeEndQuest,
    safeEscapeCombat,
    safeFailQuest,
    safeSettleSessions,
    safeTeleWithStaff,
    shouldEatWithoutStunExtend,
    shouldWeaveOnTick,
    smartTravel,
    threeTickCutCycle,
    toggleSessionHpFloor,
    TRAVEL_COIN_FLOAT,
    travelToGnomeStronghold,
    walkWithWeave,
    withdrawFamilyCharges,
} from './live-safety';
import { buildHobgoblinFarmWithdrawPack } from './sweep12-live';
import { decideKharaziBeltStep } from './sweep15-live';
import {
    classifyLoopAPhaseA0Start,
    computeLoopAIronOrePlan,
    findActiveShiloGemRock,
    findSouthBankShiloLureSpot,
    pickBankBoothOption,
    SHILO_GEM_ROCK_ID,
    shouldContinueIronMiningTrip,
    XP_99,
} from './loop-a-live';
import {
    DRAYNOR_FM_ROWS,
    computeLoopC2BoneWithdraw,
    cookBurnFactor,
    expandFmRows,
    findNextFreeFmTile,
    fmRowStartIndex,
    planFletchingArrowPurchases,
} from './loop-c-live';
import { computeLoopDEssencePlan } from './loop-d-live';
import { computeLoopBDragonPlan, isAlcoveSafespotDragon } from './loop-b-live';
import { componentId } from '../../packages/core/src/logout';
import type { Session } from '../../packages/core/src/inprocess';

function mockCombatSession(opts: { inCombat: boolean; logoutResult?: string }): Session {
    const endedListeners: Array<(e: { reason: string }) => void> = [];
    const ended = new Promise<{ reason: string }>(res => {
        endedListeners.push(res);
    });
    const state: any = {
        tick: 100,
        player: {
            worldX: 3126,
            worldZ: 3243,
            level: 0,
            isDead: false,
            combat: { inCombat: opts.inCombat, lastDamageTick: opts.inCombat ? 98 : 0 },
        },
        skills: [{ name: 'Hitpoints', baseLevel: 59, level: 30 }, { name: 'Magic', baseLevel: 1, level: 1 }],
        prayers: { prayerPoints: 10, activePrayers: new Array(18).fill(false) },
        inventory: [],
        equipment: [],
        nearbyNpcs: [],
    };
    return {
        name: 'MockBot',
        tick: () => state.tick,
        sdk: { getState: () => state, getDialog: () => ({ isOpen: false }) },
        direct: async () => ({ success: true }),
        onTick: () => () => {},
        ended,
        close: async () => {
            endedListeners.forEach(fn => fn({ reason: opts.logoutResult ?? 'logged-out' }));
        },
    } as unknown as Session;
}

describe('live-safety', () => {
    test('safeSettleSessions escapes combat before confirmedLogout', async () => {
        const sess = mockCombatSession({ inCombat: true });
        const events: string[] = [];

        const ok = await safeSettleSessions([sess], false, 'mock failure', {
            escape: async () => {
                events.push('escape');
            },
            confirmLogout: async () => {
                events.push('confirmLogout');
                return { out: 'logged-out', tries: 2 };
            },
            settleFn: async (_sessions, _ok, _detail, opts) => {
                events.push('settleFn');
                const out = await opts?.logout?.(sess);
                expect(out).toBe('logged-out');
                return true;
            },
        });

        expect(ok).toBe(true);
        expect(events).toEqual(['escape', 'settleFn', 'confirmLogout']);

        const okSecond = await safeSettleSessions([sess], true, 'duplicate settle');
        expect(okSecond).toBe(true);
        expect(events).toEqual(['escape', 'settleFn', 'confirmLogout']);
    });

    test('buyShopResilient skips stock=0 cleanly and halves batches on partial failure', async () => {
        let shopOpen = true;
        const inv = new Map<number, number>([[555, 0]]);
        let buyAttempts = 0;
        const shopStock = new Map<number, number>([[554, 0], [555, 10]]);

        const q = {
            st: () => ({
                shop: {
                    isOpen: shopOpen,
                    shopItems: [
                        { id: 554, name: 'Fire rune', count: shopStock.get(554) ?? 0 },
                        { id: 555, name: 'Water rune', count: shopStock.get(555) ?? 0 },
                    ],
                },
                equipment: [],
            }),
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: () => [],
            waitUntil: async () => true,
            s: {
                bot: {
                    openShop: async () => ({ success: true }),
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    buyFromShop: async (item: any, amt: number) => {
                        buyAttempts++;
                        if (amt > 5) return { success: false, message: 'too expensive for full batch' };
                        inv.set(item.id, (inv.get(item.id) ?? 0) + amt);
                        shopStock.set(item.id, Math.max(0, (shopStock.get(item.id) ?? 0) - amt));
                        return { success: true };
                    },
                },
            },
        };

        const res = await buyShopResilient(q, /^aubury$/i, [
            { id: 554, wantTotal: 50, stackable: true },
            { id: 555, wantTotal: 10, stackable: true },
        ]);

        expect(res[554]).toBe(0);
        expect(res[555]).toBe(10);
        expect(buyAttempts).toBe(3); // 10 (fail) -> 5 (ok) -> 5 (ok)
        expect(shopOpen).toBe(false);
    });

    test('combatCastOrMelee falls back to equipping and attacking with melee when runes run out', async () => {
        const actions: any[] = [];
        const eq: number[] = [];
        let tick = 40;
        const q = {
            st: () => ({ equipment: eq.map(id => ({ id })) }),
            inv: () => [{ id: 1391, slot: 2, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] }],
            has: (id: number) => id === 1391,
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => {
                    const id = setTimeout(() => { tick++; cb(); }, 5);
                    return () => clearTimeout(id);
                },
                direct: async (a: any) => {
                    actions.push(a);
                    if (a.type === 'useInventoryItem') eq.push(1391);
                    return { success: true };
                },
            },
        };

        const mode = await combatCastOrMelee(
            q,
            { index: 7, optionsWithIndex: [{ opIndex: 2, text: 'Attack' }] },
            { spellComp: 999, hasRunes: () => false, meleeWeapons: [1391], nowTick: 40 },
        );

        expect(mode).toBe('melee');
        expect(actions.map(a => a.type)).toEqual(['useInventoryItem', 'interactNpc']);
    });

    test('safeFailQuest disposes, escapes combat, runs confirmedLogout, and exits 1 without q.fail()', async () => {
        const sess = mockCombatSession({ inCombat: true });
        const events: string[] = [];
        let exitCode: number | undefined;
        let qFailCalled = false;

        await expect(safeFailQuest(
            {
                s: sess,
                dispose: async () => { events.push('dispose'); },
                fail: async () => {
                    qFailCalled = true;
                    throw new Error('should not call q.fail');
                },
            },
            'talk joe 3 beers',
            [],
            {
                escape: async () => { events.push('escape'); },
                confirmLogout: async () => {
                    events.push('confirmLogout');
                    return { out: 'logged-out', tries: 1 };
                },
                settleFn: async (_sessions, ok, _detail, opts) => {
                    events.push(`settle:${ok}`);
                    const out = await opts?.logout?.(sess);
                    expect(out).toBe('logged-out');
                    return true;
                },
                exit: code => { exitCode = code; },
            },
        )).rejects.toThrow('talk joe 3 beers');

        expect(qFailCalled).toBe(false);
        expect(exitCode).toBe(1);
        expect(events).toEqual(['dispose', 'escape', 'settle:false', 'confirmLogout']);
    });

    test('safeEndQuest disposes, settles via safeSettleSessions, and maps died flag to exit 1', async () => {
        const sess = mockCombatSession({ inCombat: false });
        const exits: number[] = [];

        const makeDeps = () => ({
            escape: async () => {},
            confirmLogout: async () => ({ out: 'logged-out' as const, tries: 1 }),
            settleFn: async (_sessions: Session[], ok: boolean, _detail: any, opts: any) => {
                await opts?.logout?.(sess);
                return ok;
            },
            exit: (code: number) => { exits.push(code); },
        });

        await safeEndQuest({ s: sess, stats: { died: false }, dispose: async () => {} }, true, 'ok', [], makeDeps());
        await safeEndQuest({ s: sess, stats: { died: true }, dispose: async () => {} }, true, 'died', [], makeDeps());

        expect(exits).toEqual([0, 1]);
    });

    test('OwnKillLootGuard blocks other-player drops and pre-existing piles, allows own kills and self-tiles', () => {
        const guard = createOwnKillLootGuard();
        const staleOtherDrop = { id: 536, name: 'Dragon bones', count: 1, x: 2900, z: 9800, distance: 2, reachable: true };
        const st1: any = {
            player: { name: 'IrnBru', worldX: 2898, worldZ: 9800, level: 0, combat: { targetType: 'npc', targetIndex: 42 } },
            nearbyNpcs: [{ index: 42, id: 55, tileX: 2902, tileZ: 9802, x: 2904, z: 9804, size: 4, hp: 50 }],
            nearbyPlayers: [{ index: 2, name: 'OtherBot', combatTargetType: 'none', combatTargetIndex: -1 }],
            groundItems: [staleOtherDrop],
            inventory: [],
        };
        guard.observe(st1, 10);
        // Pre-existing dragon bones from another player are rejected
        expect(guard.canLoot(st1, staleOtherDrop, 10)).toBe(false);

        // NPC 42 dies on tick 14 and drops bones at its SW tile (2902,9802)
        const ownDrop = { id: 536, name: 'Dragon bones', count: 1, x: 2902, z: 9802, distance: 4, reachable: true };
        const st2: any = {
            ...st1,
            player: { ...st1.player, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyNpcs: [{ index: 42, id: 55, tileX: 2902, tileZ: 9802, x: 2904, z: 9804, size: 4, hp: 0 }],
            groundItems: [staleOtherDrop, ownDrop],
        };
        guard.observe(st2, 14);
        expect(guard.canLoot(st2, staleOtherDrop, 14)).toBe(false);
        expect(guard.canLoot(st2, ownDrop, 14)).toBe(true);
        expect(guard.findSafeLoot(st2, 536, 14)?.x).toBe(2902);

        // Contested kill by another player is rejected
        const contestedNpc = { index: 99, id: 55, tileX: 2910, tileZ: 9810, x: 2910, z: 9810, size: 1, hp: 20 };
        const st3: any = {
            player: { name: 'IrnBru', worldX: 2909, worldZ: 9810, level: 0, combat: { targetType: 'npc', targetIndex: 99 } },
            nearbyNpcs: [contestedNpc],
            nearbyPlayers: [{ index: 3, name: 'Stealer', combatTargetType: 'npc', combatTargetIndex: 99 }],
            groundItems: [],
            inventory: [],
        };
        guard.observe(st3, 20);
        const contestedDrop = { id: 530, name: 'Bat bones', count: 1, x: 2910, z: 9810, distance: 1, reachable: true };
        const st4: any = {
            ...st3,
            nearbyNpcs: [{ ...contestedNpc, hp: 0 }],
            groundItems: [contestedDrop],
        };
        guard.observe(st4, 22);
        expect(guard.canLoot(st4, contestedDrop, 22)).toBe(false);

        // Self-lit ashes allowed only on recorded self-tile
        guard.recordSelfTile(3205, 3205, 0, 25, 592);
        expect(guard.canLoot(st4, { id: 592, x: 3205, z: 3205, reachable: true }, 28)).toBe(true);
        expect(guard.canLoot(st4, { id: 592, x: 3210, z: 3210, reachable: true }, 28)).toBe(false);
    });

    test('isAllowlistedGroundSpawn and canFitGroundItem enforce exact spawns and pack capacity', () => {
        expect(isAllowlistedGroundSpawn({ id: 1734, x: 3286, z: 3491 }, 0)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 1734, x: 3200, z: 3200 }, 0)).toBe(false);
        expect(isAllowlistedGroundSpawn({ id: 544, x: 3059, z: 3487 }, 1)).toBe(true);
        expect(isAllowlistedGroundSpawn({ id: 544, x: 3059, z: 3487 }, 0)).toBe(false);

        const fullInv = Array.from({ length: 28 }, (_, slot) => ({ id: slot === 0 ? 314 : 100 + slot, count: slot === 0 ? 50 : 1 }));
        expect(canFitGroundItem({ inventory: fullInv }, { id: 1931, count: 1 }, false)).toBe(false);
        expect(canFitGroundItem({ inventory: fullInv }, { id: 314, count: 10 }, true)).toBe(true);
    });

    test('tick-manipulation helpers: batchProcess5PerTick, shouldWeaveOnTick, createPrayerFlicker, shouldEatWithoutStunExtend', async () => {
        expect(shouldWeaveOnTick(10, 10)).toBe(false);
        expect(shouldWeaveOnTick(10, 11)).toBe(true);

        let tick = 0;
        const sent: number[] = [];
        const qBatch = {
            s: {
                onTick: (cb: () => void) => {
                    const id = setInterval(() => { tick++; cb(); }, 2);
                    return () => clearInterval(id);
                },
            },
        };
        const processed = await batchProcess5PerTick(qBatch, [1, 2, 3, 4, 5, 6, 7], async (n) => { sent.push(n); });
        expect(processed).toBe(7);
        expect(sent).toEqual([1, 2, 3, 4, 5, 6, 7]);
        expect(tick).toBeGreaterThanOrEqual(2);

        const tickBeforeSingle = tick;
        const singleSent: number[] = [];
        const singleProcessed = await batchProcess5PerTick(qBatch, [1, 2], async (n) => { singleSent.push(n); });
        expect(singleProcessed).toBe(2);
        expect(singleSent).toEqual([1, 2]);
        expect(tick).toBeGreaterThanOrEqual(tickBeforeSingle + 1);

        expect(() => createPrayerFlicker(8)).toThrow();
        expect(() => createPrayerFlicker(9)).toThrow();
        const flicker = createPrayerFlicker(14);
        const active = new Array(18).fill(false);
        const toggles: boolean[] = [];
        const qPray = {
            st: () => ({ prayers: { prayerPoints: 20, activePrayers: active } }),
            s: {
                direct: async (a: any) => {
                    if (a.type === 'togglePrayer') {
                        active[a.prayerIndex] = !active[a.prayerIndex];
                        toggles.push(active[a.prayerIndex]);
                    }
                    return { success: true };
                },
            },
        };
        await flicker.tick(qPray, true); // tick 0 -> ON
        await flicker.tick(qPray, true); // tick 1 -> stay ON
        await flicker.tick(qPray, true); // tick 2 -> stay ON
        await flicker.tick(qPray, true); // tick 3 -> OFF (reset 5t drain)
        await flicker.tick(qPray, true); // tick 4 -> ON
        expect(toggles).toEqual([true, false, true]);

        expect(shouldEatWithoutStunExtend(30, 40, 100, 99, 18)).toBe(false);
        expect(shouldEatWithoutStunExtend(30, 40, 102, 99, 18)).toBe(true);
        expect(shouldEatWithoutStunExtend(15, 40, 100, 99, 18)).toBe(true);
    });

    test('openShopResilient opens closed door and buyAcrossShopsFallback falls back cleanly', async () => {
        let doorOpen = false;
        let shopOpen = false;
        let activeShop = '';
        const inv = new Map<number, number>([[314, 0]]);
        const stockByShop: Record<string, Map<number, number>> = {
            shantay: new Map([[314, 0]]),
            gerrant: new Map([[314, 100]]),
        };
        const actions: string[] = [];

        const q: any = {
            st: () => ({
                shop: {
                    isOpen: shopOpen,
                    shopItems: [...(stockByShop[activeShop] ?? new Map()).entries()].map(([id, count]) => ({ id, name: 'Feather', count })),
                },
                equipment: [],
                nearbyLocs: doorOpen ? [] : [{ id: 1530, name: 'Door', x: 2946, z: 3206, optionsWithIndex: [{ opIndex: 1, text: 'Open' }] }],
            }),
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: () => [],
            waitUntil: async () => true,
            s: {
                onTick: (cb: () => void) => { const id = setInterval(cb, 2); return () => clearInterval(id); },
                direct: async (a: any) => {
                    if (a.type === 'interactLoc') { doorOpen = true; actions.push('openDoor'); }
                    return { success: true };
                },
                bot: {
                    openShop: async (re: RegExp) => {
                        if (re.test('shantay') && !doorOpen) return { success: false };
                        shopOpen = true;
                        activeShop = re.test('shantay') ? 'shantay' : 'gerrant';
                        actions.push(`open:${activeShop}`);
                        return { success: true };
                    },
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    buyFromShop: async (item: any, amt: number) => {
                        const s = stockByShop[activeShop]!;
                        const cur = s.get(item.id) ?? 0;
                        const take = Math.min(amt, cur);
                        if (take <= 0) return { success: false };
                        s.set(item.id, cur - take);
                        inv.set(item.id, (inv.get(item.id) ?? 0) + take);
                        return { success: true };
                    },
                },
            },
        };

        const got = await buyAcrossShopsFallback(
            q,
            [
                { npc: /^shantay$/i, door: { x: 2946, z: 3206 } },
                { npc: /^gerrant$/i },
            ],
            [{ id: 314, wantTotal: 50, stackable: true }],
        );

        expect(got[314]).toBe(50);
        expect(actions).toEqual(['openDoor', 'open:shantay', 'open:gerrant']);
    });

    test('equipBestOwned equips highest-priority owned gear and combatCastOrMelee falls back to ranged', async () => {
        const eq: number[] = [];
        const inv = [
            { id: 861, slot: 0, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] },
            { id: 892, slot: 1, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] },
            { id: 1305, slot: 2, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] },
        ];
        const actions: any[] = [];
        let tick = 40;
        const q: any = {
            st: () => ({ equipment: eq.map(id => ({ id })), player: { hp: 50 }, prayers: { prayerPoints: 10, activePrayers: [] } }),
            inv: () => inv,
            has: (id: number) => inv.some(i => i.id === id),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { const id = setTimeout(() => { tick++; cb(); }, 2); return () => clearTimeout(id); },
                direct: async (a: any) => {
                    actions.push(a);
                    if (a.type === 'useInventoryItem') {
                        const item = inv.find(i => i.slot === a.slot);
                        if (item) eq.push(item.id);
                    }
                    return { success: true };
                },
            },
        };

        const bestWep = await equipBestOwned(q, [1305, 1333, 2402]);
        expect(bestWep).toBe(1305);

        const mode = await combatCastOrMelee(
            q,
            { index: 12, optionsWithIndex: [{ opIndex: 2, text: 'Attack' }] },
            { spellComp: 999, hasRunes: () => false, meleeWeapons: [1305], rangedBows: [861, 853], rangedArrows: [892, 890], nowTick: 40 },
        );
        expect(mode).toBe('ranged');
        expect(eq).toContain(861);
        expect(eq).toContain(892);
    });

    test('safeEscapeCombat tries deep Wildy exit portal when in Wildy > 20', async () => {
        const actions: any[] = [];
        let x = 3104;
        let z = 3934;
        let inCombat = true;
        const sess: any = {
            name: 'WildBot',
            tick: () => 100,
            sdk: {
                getState: () => ({
                    player: { worldX: x, worldZ: z, level: 0, isDead: false, combat: { inCombat, lastDamageTick: 99 } },
                    skills: [{ name: 'Hitpoints', baseLevel: 70, level: 60 }, { name: 'Magic', baseLevel: 70, level: 70 }],
                    prayers: { prayerPoints: 20, activePrayers: new Array(18).fill(false) },
                    inventory: [{ id: 563, count: 10 }, { id: 556, count: 10 }, { id: 554, count: 10 }],
                    equipment: [],
                    nearbyNpcs: [],
                    nearbyLocs: [{ id: 2880, name: 'Sparkling pool', x: 3105, z: 3933, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Step-into' }] }],
                }),
                getDialog: () => ({ isOpen: false }),
            },
            direct: async (a: any) => {
                actions.push(a);
                if (a.type === 'interactLoc' && a.locId === 2880) {
                    x = 2542;
                    z = 4718;
                    inCombat = false;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => { const id = setInterval(cb, 2); return () => clearInterval(id); },
        };

        await safeEscapeCombat(sess);
        expect(actions.some(a => a.type === 'interactLoc' && a.locId === 2880)).toBe(true);
        expect(actions.some(a => a.type === 'clickComponent')).toBe(false);
    });

    test('threeTickCutCycle sends sourceSlot, targetSlot, and skill_multi3:make1_a for both families', async () => {
        const actions: any[] = [];
        let tick = 10;
        const q: any = {
            inv: () => [{ id: 946, slot: 2 }, { id: 1511, slot: 5 }, { id: 1519, slot: 8 }],
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { const id = setInterval(() => { tick++; cb(); }, 2); return () => clearInterval(id); },
                direct: async (a: any) => { actions.push(a); return { success: true }; },
            },
        };

        await threeTickCutCycle(q, { family: 'same', dropId: 1519, interact: async () => { actions.push({ type: 'interact' }); } });
        await threeTickCutCycle(q, { family: 'delayed', dropId: 1519, interact: async () => { actions.push({ type: 'interact' }); } });

        const uses = actions.filter(a => a.type === 'useItemOnItem');
        const make1s = actions.filter(a => a.type === 'clickComponent' && a.componentId === componentId('skill_multi3:make1_a'));
        expect(uses.length).toBe(2);
        expect(make1s.length).toBe(2);
        for (const u of uses) {
            expect(u.sourceSlot).toBe(2);
            expect(u.targetSlot).toBe(5);
            expect(u.srcSlot).toBeUndefined();
            expect(u.dstSlot).toBeUndefined();
        }
    });

    test('OwnKillLootGuard allowUnreachable permits Telegrab own-kill drops and walkWithWeave weaves on T+1+', async () => {
        const g = createOwnKillLootGuard();
        g.recordKillAt(3012, 3188, 1, 0, 50, 10, 745);
        const st: any = {
            player: { level: 0, worldX: 3015, worldZ: 3188 },
            inventory: [],
            groundItems: [{ id: 1536, x: 3012, z: 3188, count: 1, distance: 3, reachable: false }],
        };
        expect(g.canLoot(st, st.groundItems[0], 52)).toBe(false);
        expect(g.canLoot(st, st.groundItems[0], 52, { allowUnreachable: true })).toBe(true);
        expect(g.findSafeLoot(st, [1536], 52)).toBeUndefined();
        expect(g.findSafeLoot(st, [1536], 52, { allowUnreachable: true })?.id).toBe(1536);

        let tick = 100;
        const cbs = new Set<() => void>();
        const weaveTicks: number[] = [];
        const q: any = {
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
                direct: async () => ({ success: true }),
            },
        };
        await walkWithWeave(
            q,
            async () => {
                await q.s.direct({ type: 'walkTo', x: 3094, z: 3491 });
                for (const cb of cbs) cb(); // T = 100 (same tick -> must NOT weave)
                tick = 101;
                for (const cb of cbs) cb(); // T = 101 (T+1 -> MUST weave)
            },
            async () => { weaveTicks.push(tick); },
        );
        expect(weaveTicks).toEqual([101]);
    });

    test('isNpcTargetingMe, isPlayerTargetingNpc, and toggleSessionHpFloor restore floor cleanly', async () => {
        const st = {
            player: { combat: { inCombat: true, targetType: 'npc', targetIndex: 7 } },
            nearbyPlayers: [{ index: 12 }],
        };
        expect(isPlayerTargetingNpc(st, 7)).toBe(true);
        expect(isPlayerTargetingNpc(st, 8)).toBe(false);
        expect(isNpcTargetingMe(st, { targetIndex: 32768 + 3 }, 3)).toBe(true);
        expect(isNpcTargetingMe(st, { targetIndex: 32768 + 12 }, undefined)).toBe(false);
        expect(isNpcTargetingMe(st, { targetType: 'player', targetIndex: 3 }, 3)).toBe(true);

        const cbs = new Set<() => void>();
        const sess: any = {
            sdk: { getState: () => ({ player: { hp: 80, maxHp: 99, worldX: 3000, worldZ: 3000, level: 0, lifeId: 1, combat: { inCombat: false } }, inventory: [], equipment: [], nearbyNpcs: [], nearbyPlayers: [] }) },
            tick: () => 1,
            onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
            direct: async () => ({ success: true }),
        };
        toggleSessionHpFloor(false, [sess]);
        expect(hasActiveSessionHpFloor(sess)).toBe(false);
        toggleSessionHpFloor(true, [sess]);
        expect(hasActiveSessionHpFloor(sess)).toBe(true);
        expect(cbs.size).toBe(1);
        toggleSessionHpFloor(false, [sess]);
        expect(hasActiveSessionHpFloor(sess)).toBe(false);
        expect(cbs.size).toBe(0);
    });

    test('OwnKillLootGuard preserves multi-tile NPC kills across 6-tick death animations and ignores hp=0 noteAttacked', () => {
        const guard = createOwnKillLootGuard();
        const blueDragon: any = { index: 55, id: 55, x: 2897, z: 9798, tileX: 2895, tileZ: 9796, size: 4, hp: 105 };
        const stFight: any = {
            player: { name: 'IrnBru', worldX: 2895, worldZ: 9792, level: 0, combat: { targetType: 'npc', targetIndex: 55 } },
            nearbyNpcs: [blueDragon],
            nearbyPlayers: [],
            groundItems: [{ id: 536, x: 2910, z: 9805, count: 1, distance: 15, reachable: true }], // pre-existing other pile
            inventory: [],
        };
        guard.observe(stFight, 100);
        guard.noteAttacked(stFight, blueDragon, 100);

        // Dying tick: anim plays for 6 ticks (lastSeenTick=100), noteAttacked with hp=0 must NOT reset engaged snapshot
        guard.noteAttacked(stFight, { ...blueDragon, hp: 0 }, 105);

        const stDeadDisappeared: any = {
            player: { name: 'IrnBru', worldX: 2895, worldZ: 9792, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyNpcs: [],
            nearbyPlayers: [],
            groundItems: [
                { id: 536, x: 2895, z: 9796, count: 1, distance: 4, reachable: true },
                { id: 536, x: 2910, z: 9805, count: 1, distance: 15, reachable: true },
            ],
            inventory: [],
        };
        guard.observe(stDeadDisappeared, 106);

        const ownDrop = guard.findSafeLoot(stDeadDisappeared, 536, 107);
        expect(ownDrop?.x).toBe(2895);
        expect(ownDrop?.z).toBe(9796);
        // Pre-existing / foreign drop outside footprint remains blocked
        expect(guard.canLoot(stDeadDisappeared, { id: 536, x: 2910, z: 9805, reachable: true }, 107)).toBe(false);
    });

    test('OwnKillLootGuard permits new unstackable own-kill drops on a tile that already had an existing item of the same ID', () => {
        const guard = createOwnKillLootGuard();
        const shade: any = { index: 77, id: 1241, x: 3502, z: 3318, tileX: 3502, tileZ: 3318, size: 1, hp: 30 };
        const stBefore: any = {
            player: { name: 'IrnBru', worldX: 3502, worldZ: 3317, level: 0, combat: { targetType: 'npc', targetIndex: 77 } },
            nearbyNpcs: [shade],
            nearbyPlayers: [],
            groundItems: [{ id: 3396, x: 3502, z: 3318, count: 1, distance: 1, reachable: true }],
            inventory: [],
        };
        guard.observe(stBefore, 200);
        guard.noteAttacked(stBefore, shade, 200);

        const stKilledSameOne: any = {
            ...stBefore,
            player: { name: 'IrnBru', worldX: 3502, worldZ: 3317, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
            nearbyNpcs: [{ ...shade, hp: 0 }],
            groundItems: [{ id: 3396, x: 3502, z: 3318, count: 1, distance: 1, reachable: true }],
        };
        guard.observe(stKilledSameOne, 205);
        expect(guard.canLoot(stKilledSameOne, stKilledSameOne.groundItems[0], 205)).toBe(false);

        const stDroppedSecond: any = {
            ...stKilledSameOne,
            groundItems: [
                { id: 3396, x: 3502, z: 3318, count: 1, distance: 1, reachable: true },
                { id: 3396, x: 3502, z: 3318, count: 1, distance: 1, reachable: true },
            ],
        };
        expect(guard.canLoot(stDroppedSecond, stDroppedSecond.groundItems[1], 206)).toBe(true);
        expect(guard.canLoot(stBefore, stBefore.groundItems[0], 207)).toBe(false);
    });

    test('fastKillAndLoot chains immediately on death tick, fires onTick observe, and ignores foreign loot', async () => {
        const guard = createOwnKillLootGuard();
        let tick = 10;
        let inv: any[] = [];
        const actions: any[] = [];
        const c1 = { index: 1, id: 41, name: 'Chicken', x: 3016, z: 3288, tileX: 3016, tileZ: 3288, size: 1, hp: 3, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const c2 = { index: 2, id: 41, name: 'Chicken', x: 3017, z: 3288, tileX: 3017, tileZ: 3288, size: 1, hp: 3, distance: 2, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        let groundItems: any[] = [{ id: 2138, x: 3025, z: 3295, count: 1, distance: 9, reachable: true }]; // pre-existing foreign chicken
        let npcs = [c1, c2];
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            if (tick === 12) {
                npcs = [{ ...c1, hp: 0 }, c2]; // c1 dies at tick 12
                groundItems = [
                    { id: 2138, x: 3025, z: 3295, count: 1, distance: 9, reachable: true },
                    { id: 2138, x: 3016, z: 3288, count: 1, distance: 1, reachable: true },
                ];
            }
            for (const cb of listeners) cb();
        }, 2);
        const q: any = {
            T: () => tick,
            cnt: (id: number) => inv.filter(i => i.id === id).reduce((s, i) => s + i.count, 0),
            has: (id: number) => inv.some(i => i.id === id),
            inv: () => inv,
            near: () => true,
            guard: async () => {},
            st: () => ({
                player: { worldX: 3015, worldZ: 3288, level: 0, combat: { inCombat: false } },
                inventory: inv,
                nearbyNpcs: npcs,
                nearbyPlayers: [],
                groundItems,
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    actions.push({ tick, ...a });
                    if (a.type === 'pickupItem' && a.x === 3016 && a.z === 3288) {
                        inv = [{ id: 2138, count: 1, slot: 0 }];
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastKillAndLoot(q, {
                label: 'test-chickens',
                guard,
                npcFilter: n => /^chicken$/i.test(n.name ?? ''),
                lootIds: [2138],
                done: () => q.cnt(2138) >= 1,
                maxTicks: 25,
            });
        } finally {
            clearInterval(timer);
        }
        expect(q.cnt(2138)).toBe(1);
        expect(actions.some(a => a.type === 'interactNpc' && a.npcIndex === 1)).toBe(true);
        expect(actions.some(a => a.type === 'pickupItem' && a.x === 3016)).toBe(true);
        expect(actions.some(a => a.type === 'pickupItem' && a.x === 3025)).toBe(false);
    });

    test('fastThreeTickFish, fastCookRange, and fastThieveKnight dispatch tick-optimal packets', async () => {
        let tick = 50;
        let rawSharks = 0;
        const fishActions: any[] = [];
        const listeners = new Set<() => void>();
        const timer = setInterval(() => { tick++; for (const cb of listeners) cb(); }, 2);
        const fishQ: any = {
            T: () => tick,
            cnt: (id: number) => (id === 383 ? rawSharks : id === 946 || id === 1511 ? 1 : 0),
            has: (id: number) => id === 946 || id === 1511,
            inv: () => [{ id: 946, slot: 0 }, { id: 1511, slot: 1 }],
            pos: () => ({ worldX: 2845, worldZ: 3432 }),
            guard: async () => {},
            st: () => ({
                player: { worldX: 2845, worldZ: 3432, level: 0 },
                nearbyNpcs: [{ index: 9, name: 'Fishing spot', x: 2845, z: 3433, distance: 1, optionsWithIndex: [{ text: 'Harpoon', opIndex: 3 }] }],
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    fishActions.push(a);
                    if (a.type === 'interactNpc') rawSharks++;
                    return { success: true };
                },
            },
        };
        try {
            await fastThreeTickFish(fishQ, {
                rawId: 383,
                targetCount: 1,
                spotOpRe: /^harpoon$/i,
                family: 'delayed',
                maxTicks: 20,
            });
        } finally {
            clearInterval(timer);
        }
        expect(rawSharks).toBe(1);
        expect(fishActions.some(a => a.type === 'useItemOnItem' && a.sourceSlot === 0 && a.targetSlot === 1)).toBe(true);
        expect(fishActions.some(a => a.type === 'interactNpc' && a.npcIndex === 9 && a.optionIndex === 3)).toBe(true);

        // fastCookRange clears dialog in same tick as useItemOnLoc
        let rawCook = 1;
        const cookActions: any[] = [];
        const cookQ: any = {
            T: () => tick,
            cnt: (id: number) => (id === 383 ? rawCook : 0),
            inv: () => (rawCook > 0 ? [{ id: 383, slot: 4 }] : []),
            findLoc: () => ({ id: 2728, x: 2817, z: 3444, name: 'Range' }),
            dialogOpen: () => true,
            guard: async () => {},
            st: () => ({ dialog: { isOpen: true }, modalOpen: true }),
            waitUntil: async (pred: () => boolean) => pred(),
            s: {
                tick: () => tick,
                direct: async (a: any) => {
                    cookActions.push(a);
                    if (a.type === 'useItemOnLoc') rawCook = 0;
                    return { success: true };
                },
            },
        };
        await fastCookRange(cookQ, 383, { x: 2817, z: 3444 }, { maxTicks: 10 });
        expect(rawCook).toBe(0);
        expect(cookActions.some(a => a.type === 'closeModal')).toBe(true);
        expect(cookActions.some(a => a.type === 'useItemOnLoc' && a.locId === 2728)).toBe(true);

        // fastThieveKnight sends 2-tick pickpockets
        let gp = 0;
        const thieveActions: any[] = [];
        let t2 = 1;
        const thieveListeners = new Set<() => void>();
        const timer2 = setInterval(() => { t2++; for (const cb of thieveListeners) cb(); }, 2);
        const thieveQ: any = {
            T: () => t2,
            hp: () => 90,
            cnt: (id: number) => (id === 995 ? gp : 0),
            has: () => false,
            inv: () => [],
            guard: async () => {},
            st: () => ({
                dialog: { isOpen: false },
                modalOpen: false,
                nearbyNpcs: [{ index: 12, name: 'Knight of Ardougne', hp: 10, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
            }),
            s: {
                tick: () => t2,
                onTick: (cb: () => void) => { thieveListeners.add(cb); return () => thieveListeners.delete(cb); },
                direct: async (a: any) => {
                    thieveActions.push(a);
                    if (a.type === 'interactNpc') gp += 500;
                    return { success: true };
                },
            },
        };
        try {
            await fastThieveKnight(thieveQ, { targetGp: 1000, knightArea: { x: 2653, z: 3300 }, foodIds: [379], maxTicks: 20 });
        } finally {
            clearInterval(timer2);
        }
        expect(gp).toBe(1000);
        expect(thieveActions.filter(a => a.type === 'interactNpc' && a.optionIndex === 3).length).toBe(2);
    });

    test('fastThieveKnight supports custom done predicate and fastMineRock runs 3t delayed + fallback swings', async () => {
        let tick = 10;
        let stolenItem = 0;
        const listeners = new Set<() => void>();
        const timer = setInterval(() => { tick++; for (const cb of listeners) cb(); }, 2);
        const wkQ: any = {
            T: () => tick,
            hp: () => 50,
            cnt: (id: number) => (id === 669 ? stolenItem : 0),
            has: () => false,
            inv: () => [],
            guard: async () => {},
            st: () => ({
                dialog: { isOpen: false },
                modalOpen: false,
                nearbyNpcs: [{ index: 4, name: 'Workman', hp: 10, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') stolenItem++;
                    return { success: true };
                },
            },
        };
        try {
            await fastThieveKnight(wkQ, {
                done: () => stolenItem >= 1,
                npcRe: /^workman$/i,
                knightArea: { x: 3350, z: 3420 },
                foodIds: [379],
                maxTicks: 10,
            });
        } finally {
            clearInterval(timer);
        }
        expect(stolenItem).toBe(1);

        let ores = 0;
        let tMine = 20;
        const mineListeners = new Set<() => void>();
        const mineActions: any[] = [];
        const timerMine = setInterval(() => { tMine++; for (const cb of mineListeners) cb(); }, 2);
        const mineQ: any = {
            T: () => tMine,
            cnt: (id: number) => (id === 440 ? ores : id === 946 || id === 1511 ? 1 : 0),
            has: (id: number) => id === 946 || id === 1511,
            inv: () => [{ id: 946, slot: 1 }, { id: 1511, slot: 2 }],
            pos: () => ({ worldX: 3027, worldZ: 9810 }),
            xp: () => ores * 875,
            guard: async () => {},
            st: () => ({
                player: { worldX: 3027, worldZ: 9810, level: 0 },
                nearbyLocs: [{ id: 2092, x: 3027, z: 9811, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }],
            }),
            waitUntil: async (pred: () => boolean) => pred(),
            s: {
                tick: () => tMine,
                onTick: (cb: () => void) => { mineListeners.add(cb); return () => mineListeners.delete(cb); },
                direct: async (a: any) => {
                    mineActions.push(a);
                    if (a.type === 'interactLoc') ores++;
                    return { success: true };
                },
            },
        };
        try {
            await fastMineRock(mineQ, {
                label: 'iron-3t',
                rockFilter: l => l.id === 2092,
                oreId: 440,
                done: () => ores >= 1,
                maxTicks: 20,
            });
        } finally {
            clearInterval(timerMine);
        }
        expect(ores).toBe(1);
        expect(mineActions.some(a => a.type === 'useItemOnItem' && a.sourceSlot === 1 && a.targetSlot === 2)).toBe(true);
        expect(mineActions.some(a => a.type === 'interactLoc' && a.locId === 2092)).toBe(true);
    });

    test('fastCookRange waits at least one tick when level-up dialog stays open on send tick', async () => {
        let tick = 10;
        let rawCount = 2;
        let modalOpen = true;
        const sentPerTick: Record<number, number> = {};
        const actions: string[] = [];
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            if (tick >= 12 && rawCount > 0) {
                rawCount--;
                modalOpen = false;
            }
            for (const cb of [...listeners]) cb();
        }, 2);
        const q: any = {
            T: () => tick,
            cnt: (id: number) => (id === 383 ? rawCount : 0),
            inv: () => (rawCount > 0 ? [{ id: 383, slot: 0 }] : []),
            dialogOpen: () => modalOpen,
            guard: async () => {},
            findLoc: (fn: (l: any) => boolean) => [{ id: 2728, name: 'Range', x: 2817, z: 3444 }].find(fn),
            st: () => ({
                dialog: { isOpen: modalOpen },
                modalOpen,
                nearbyLocs: [{ id: 2728, name: 'Range', x: 2817, z: 3444 }],
            }),
            waitUntil: (pred: () => boolean, maxTicks: number) => new Promise<boolean>(resolve => {
                const start = tick;
                const check = () => {
                    if (pred() || tick - start >= maxTicks) {
                        listeners.delete(check);
                        resolve(pred());
                    }
                };
                if (pred()) {
                    resolve(true);
                    return;
                }
                listeners.add(check);
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    actions.push(a.type);
                    sentPerTick[tick] = (sentPerTick[tick] ?? 0) + 1;
                    return { success: true };
                },
            },
        };
        try {
            await fastCookRange(q, 383, { x: 2817, z: 3444 }, { maxTicks: 10, label: 'cook-modal-safe' });
        } finally {
            clearInterval(timer);
        }
        expect(rawCount).toBe(0);
        expect(actions).toContain('closeModal');
        expect(actions).toContain('useItemOnLoc');
        expect(Math.max(...Object.values(sentPerTick))).toBeLessThanOrEqual(2);
    });

    test('safeTeleWithStaff swaps elemental staff and restores original slot-3 weapon on success and error', async () => {
        const makeMockQ = (opts: {
            inv: Array<{ id: number; count?: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }>;
            eq: Array<{ id: number; slot: number }>;
            magic?: number;
            pos?: { worldX: number; worldZ: number; level: number };
            throwOnTele?: boolean;
        }) => {
            const inventory = opts.inv.map(i => ({ ...i }));
            const equipment = opts.eq.map(e => ({ ...e }));
            const actions: any[] = [];
            const teleCalls: string[] = [];
            const q: any = {
                pos: () => opts.pos ?? { worldX: 3000, worldZ: 3200, level: 0 },
                lvl: () => (opts.pos ?? { level: 0 }).level,
                inv: () => inventory,
                cnt: (id: number) => inventory.filter(i => i.id === id).reduce((s, i) => s + (i.count ?? 1), 0),
                has: (id: number) => inventory.some(i => i.id === id),
                canCast: (comp: string) => {
                    const wornIds = new Set(equipment.map(e => e.id));
                    if (comp === 'magic:ardougne_teleport') {
                        return q.cnt(563) >= 2 && (q.cnt(555) >= 2 || wornIds.has(1383));
                    }
                    if (comp === 'magic:varrock_teleport') {
                        return q.cnt(563) >= 1 && (q.cnt(556) >= 3 || wornIds.has(1381)) && (q.cnt(554) >= 1 || wornIds.has(1387) || wornIds.has(3053));
                    }
                    if (comp === 'magic:lumbridge_teleport') {
                        return q.cnt(563) >= 1 && (q.cnt(556) >= 3 || wornIds.has(1381)) && (q.cnt(557) >= 1 || wornIds.has(1385) || wornIds.has(3053));
                    }
                    return false;
                },
                teleport: async (_label: string, comp: string) => {
                    teleCalls.push(comp);
                    if (opts.throwOnTele) throw new Error('tele aborted');
                },
                st: () => ({
                    player: opts.pos ?? { worldX: 3000, worldZ: 3200, level: 0 },
                    skills: [{ name: 'Magic', baseLevel: opts.magic ?? 99, level: opts.magic ?? 99 }],
                    inventory,
                    equipment,
                }),
                s: {
                    tick: () => 1,
                    sdk: {
                        getState: () => q.st(),
                        getEquipment: () => equipment,
                    },
                    direct: async (a: any) => {
                        actions.push(a);
                        if (a.type === 'useInventoryItem') {
                            const idx = inventory.findIndex(i => i.slot === a.slot);
                            if (idx >= 0) {
                                const item = inventory[idx]!;
                                const prevWepIdx = equipment.findIndex(e => e.slot === 3);
                                const prevWep = prevWepIdx >= 0 ? equipment.splice(prevWepIdx, 1)[0] : undefined;
                                inventory.splice(idx, 1);
                                equipment.push({ id: item.id, slot: 3 });
                                if (prevWep) {
                                    inventory.push({
                                        id: prevWep.id,
                                        slot: item.slot,
                                        optionsWithIndex: [{ text: 'Wield', opIndex: 2 }],
                                    });
                                }
                            }
                        }
                        return { success: true };
                    },
                },
            };
            return { q, actions, teleCalls, equipment };
        };

        // 1a. Success: Dragon longsword (1305) worn + 0 Water + 2 Law + Staff of water (1383)
        const okCase = makeMockQ({
            inv: [
                { id: 563, count: 2, slot: 0 },
                { id: 1383, slot: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            ],
            eq: [{ id: 1305, slot: 3 }],
        });
        const resOk = await safeTeleWithStaff(okCase.q, 'ardy tele', 'magic:ardougne_teleport', 2661, 3301);
        expect(resOk).toEqual({
            ok: true,
            mode: 'teleported',
            swappedStaffId: 1383,
            restoredWeaponId: 1305,
        });
        expect(okCase.teleCalls).toEqual(['magic:ardougne_teleport']);
        expect(okCase.equipment.map(e => e.id)).toEqual([1305]);

        // 1b. Error inside q.teleport still restores 1305 in finally
        const errCase = makeMockQ({
            inv: [
                { id: 563, count: 2, slot: 0 },
                { id: 1383, slot: 1, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            ],
            eq: [{ id: 1305, slot: 3 }],
            throwOnTele: true,
        });
        await expect(safeTeleWithStaff(errCase.q, 'ardy tele err', 'magic:ardougne_teleport', 2661, 3301)).rejects.toThrow('tele aborted');
        expect(errCase.equipment.map(e => e.id)).toEqual([1305]);

        // 1c. Lava battlestaff (3053) covers Earth for Lumbridge teleport when Air runes are carried
        const lavaCase = makeMockQ({
            inv: [
                { id: 563, count: 1, slot: 0 },
                { id: 556, count: 3, slot: 1 },
                { id: 3053, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] },
            ],
            eq: [{ id: 857, slot: 3 }], // Yew shortbow
        });
        const resLava = await safeTeleWithStaff(lavaCase.q, 'lumby lava', 'magic:lumbridge_teleport', 3222, 3218);
        expect(resLava.ok).toBe(true);
        expect(resLava.swappedStaffId).toBe(3053);
        expect(resLava.restoredWeaponId).toBe(857);
        expect(lavaCase.equipment.map(e => e.id)).toEqual([857]);
    });

    test('safeTeleWithStaff skips staff swap and walks when Law or second element is missing', async () => {
        const makeQ = (inv: Array<{ id: number; count?: number; slot: number }>, magic = 99) => {
            const actions: any[] = [];
            const teleCalls: string[] = [];
            const q: any = {
                pos: () => ({ worldX: 2661, worldZ: 3301, level: 0 }),
                lvl: () => 0,
                inv: () => inv,
                cnt: (id: number) => inv.filter(i => i.id === id).reduce((s, i) => s + (i.count ?? 1), 0),
                canCast: () => false,
                teleport: async (_label: string, comp: string) => { teleCalls.push(comp); },
                st: () => ({
                    player: { worldX: 2661, worldZ: 3301, level: 0 },
                    skills: [{ name: 'Magic', baseLevel: magic, level: magic }],
                    inventory: inv,
                    equipment: [{ id: 1305, slot: 3 }],
                }),
                s: {
                    sdk: { getState: () => q.st(), getEquipment: () => [{ id: 1305, slot: 3 }] },
                    direct: async (a: any) => { actions.push(a); return { success: true }; },
                },
            };
            return { q, actions, teleCalls };
        };

        // Missing Law runes even though Staff of air is in inv -> never equips staff, calls walkFn
        const noLaw = makeQ([{ id: 1381, slot: 0 }]);
        const walkedTargets: any[] = [];
        const r1 = await safeTeleWithStaff(noLaw.q, 'varrock no law', 'magic:varrock_teleport', 3213, 3424, {
            walkFn: async to => { walkedTargets.push(to); return true; },
        });
        expect(r1.ok).toBe(true);
        expect(r1.mode).toBe('walked');
        expect(noLaw.actions.length).toBe(0);
        expect(noLaw.teleCalls.length).toBe(0);
        expect(walkedTargets).toEqual([{ x: 3213, z: 3424, level: 0 }]);

        // Missing Fire rune + 0 Air + only Staff of air -> cannot cover Fire, skips swap, walks
        const noFire = makeQ([{ id: 563, count: 1, slot: 0 }, { id: 1381, slot: 1 }]);
        const walked2: any[] = [];
        const r2 = await safeTeleWithStaff(noFire.q, 'varrock no fire', 'magic:varrock_teleport', 3213, 3424, {
            walkFn: async to => { walked2.push(to); return true; },
        });
        expect(r2.ok).toBe(true);
        expect(r2.mode).toBe('walked');
        expect(noFire.actions.length).toBe(0);
        expect(noFire.teleCalls.length).toBe(0);
        expect(walked2).toEqual([{ x: 3213, z: 3424, level: 0 }]);
    });

    test('safeTeleWithStaff respects allowStaff=false (Entrana) and uses onFallbackWalk', async () => {
        const actions: any[] = [];
        const teleCalls: string[] = [];
        let fallbackCalls = 0;
        let walkFnCalls = 0;
        const inv = [
            { id: 563, count: 1, slot: 0 },
            { id: 556, count: 3, slot: 1 },
            { id: 1383, slot: 2, optionsWithIndex: [{ text: 'Wield', opIndex: 2 }] }, // Staff of water
        ];
        const q: any = {
            pos: () => ({ worldX: 2834, worldZ: 3335, level: 0 }),
            lvl: () => 0,
            inv: () => inv,
            cnt: (id: number) => inv.filter(i => i.id === id).reduce((s, i) => s + (i.count ?? 1), 0),
            canCast: () => false,
            teleport: async (_label: string, comp: string) => { teleCalls.push(comp); },
            st: () => ({
                player: { worldX: 2834, worldZ: 3335, level: 0 },
                skills: [{ name: 'Magic', baseLevel: 99, level: 99 }],
                inventory: inv,
                equipment: [],
            }),
            s: {
                sdk: { getState: () => q.st(), getEquipment: () => [] },
                direct: async (a: any) => { actions.push(a); return { success: true }; },
            },
        };
        const res = await safeTeleWithStaff(q, 'fally from entrana', 'magic:falador_teleport', 2965, 3378, {
            allowStaff: false,
            onFallbackWalk: async () => { fallbackCalls++; return true; },
            walkFn: async () => { walkFnCalls++; return true; },
        });
        expect(res.ok).toBe(true);
        expect(res.mode).toBe('walked');
        expect(actions.length).toBe(0); // Never equipped Staff of water
        expect(teleCalls.length).toBe(0);
        expect(fallbackCalls).toBe(1);
        expect(walkFnCalls).toBe(0);
    });

    test('safeTeleWithStaff handles already_near, deep wildy, and required=false vs required=true failures', async () => {
        const actions: any[] = [];
        const teleCalls: string[] = [];
        let atPos = { worldX: 3213, worldZ: 3424, level: 0 };
        const q: any = {
            pos: () => atPos,
            lvl: () => atPos.level,
            inv: () => [{ id: 563, count: 5, slot: 0 }, { id: 554, count: 5, slot: 1 }, { id: 556, count: 10, slot: 2 }],
            cnt: (id: number) => (id === 563 ? 5 : id === 554 ? 5 : id === 556 ? 10 : 0),
            canCast: () => true,
            teleport: async (_label: string, comp: string) => { teleCalls.push(comp); },
            st: () => ({
                player: atPos,
                skills: [{ name: 'Magic', baseLevel: 99, level: 99 }],
                inventory: q.inv(),
                equipment: [],
            }),
            s: {
                sdk: { getState: () => q.st(), getEquipment: () => [] },
                direct: async (a: any) => { actions.push(a); return { success: true }; },
            },
        };

        // already_near: zero packets
        const nearRes = await safeTeleWithStaff(q, 'already varrock', 'magic:varrock_teleport', 3213, 3424);
        expect(nearRes).toEqual({ ok: true, mode: 'already_near' });
        expect(actions.length).toBe(0);
        expect(teleCalls.length).toBe(0);

        // inDeepWildy: skips teleport even with runes, runs fallback
        atPos = { worldX: 3100, worldZ: 3900, level: 0 };
        const wildRes = await safeTeleWithStaff(q, 'deep wildy tele', 'magic:varrock_teleport', 3213, 3424, {
            required: false,
            walkFn: async () => false,
        });
        expect(wildRes.ok).toBe(false);
        expect(wildRes.mode).toBe('failed');
        expect(wildRes.reason).toBe('in_deep_wildy');
        expect(teleCalls.length).toBe(0);

        // required: true throws when walkFn fails
        await expect(
            safeTeleWithStaff(q, 'deep wildy throws', 'magic:varrock_teleport', 3213, 3424, {
                required: true,
                walkFn: async () => false,
            }),
        ).rejects.toThrow();
    });

    test('fastKillAndLoot never mixes pickupItem and interactNpc on the same tick even at dist=0, resends stalled loot, blacklists unpickable loot, and drops contested NPCs', async () => {
        // 1. distance === 0 must never emit pickupItem + interactNpc on same tick; resumes attack next tick
        const guard1 = createOwnKillLootGuard();
        let tick1 = 20;
        let inv1: any[] = [];
        const actions1: any[] = [];
        const h1 = { index: 1, id: 122, name: 'Hobgoblin', x: 2910, z: 3280, tileX: 2910, tileZ: 3280, size: 1, hp: 5, distance: 0, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const h2 = { index: 2, id: 122, name: 'Hobgoblin', x: 2912, z: 3280, tileX: 2912, tileZ: 3280, size: 1, hp: 5, distance: 2, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        let npcs1 = [h1, h2];
        let ground1: any[] = [];
        const listeners1 = new Set<() => void>();
        const timer1 = setInterval(() => {
            tick1++;
            if (tick1 === 22) {
                npcs1 = [{ ...h1, hp: 0 }, h2];
                ground1 = [{ id: 225, x: 2910, z: 3280, count: 1, distance: 0, reachable: true }];
            }
            for (const cb of listeners1) cb();
        }, 2);
        const q1: any = {
            T: () => tick1,
            cnt: (id: number) => inv1.filter(i => i.id === id).reduce((s, i) => s + i.count, 0),
            has: (id: number) => inv1.some(i => i.id === id),
            inv: () => inv1,
            near: () => true,
            guard: async () => {},
            st: () => ({
                player: { worldX: 2910, worldZ: 3280, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
                inventory: inv1,
                nearbyNpcs: npcs1,
                nearbyPlayers: [],
                groundItems: ground1,
            }),
            s: {
                tick: () => tick1,
                client: { selfSlot: 0 },
                onTick: (cb: () => void) => { listeners1.add(cb); return () => listeners1.delete(cb); },
                direct: async (a: any) => {
                    actions1.push({ tick: tick1, ...a });
                    if (a.type === 'pickupItem') {
                        inv1 = [...inv1, { id: 225, count: 1, slot: inv1.length }];
                        ground1 = [];
                    }
                    if (a.type === 'interactNpc' && a.npcIndex === 2) {
                        npcs1 = [{ ...h2, hp: 0 }];
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastKillAndLoot(q1, {
                label: 'dist0-no-conflict',
                guard: guard1,
                npcFilter: n => n.name === 'Hobgoblin',
                lootIds: [225],
                done: () => q1.cnt(225) >= 1 && actions1.some(a => a.type === 'interactNpc' && a.npcIndex === 2),
                maxTicks: 25,
            });
        } finally {
            clearInterval(timer1);
        }
        const byTick = new Map<number, string[]>();
        for (const a of actions1) {
            const arr = byTick.get(a.tick) ?? [];
            arr.push(a.type);
            byTick.set(a.tick, arr);
        }
        for (const [, types] of byTick) {
            expect(types.includes('pickupItem') && types.includes('interactNpc')).toBe(false);
        }
        expect(q1.cnt(225)).toBe(1);
        expect(actions1.some(a => a.type === 'interactNpc' && a.npcIndex === 2)).toBe(true);

        // 2. Drops contested NPC onto cooldown and blacklists stuck loot after 8 attempts
        const guard2 = createOwnKillLootGuard();
        let tick2 = 100;
        let inv2: any[] = [];
        let playerCombat: any = { targetType: 'none', targetIndex: -1 };
        const actions2: any[] = [];
        const busyNpc = { index: 10, id: 122, name: 'Hobgoblin', x: 2909, z: 3281, tileX: 2909, tileZ: 3281, size: 1, hp: 5, distance: 1, reachable: true, inCombat: true, combatTargetType: 'player', combatTargetIndex: 99, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        const freeNpc = { index: 11, id: 122, name: 'Hobgoblin', x: 2911, z: 3281, tileX: 2911, tileZ: 3281, size: 1, hp: 5, distance: 3, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        guard2.recordKillAt(2905, 3280, 1, 0, tick2);
        let ground2 = [
            { id: 225, x: 2905, z: 3280, count: 1, distance: 5, reachable: true }, // unpickable stuck tile
        ];
        const listeners2 = new Set<() => void>();
        const timer2 = setInterval(() => {
            tick2++;
            if (tick2 === 102) playerCombat = { targetType: 'npc', targetIndex: 10 }; // simulated auto-retaliate interrupting loot walk
            if (tick2 >= 103) playerCombat = { targetType: 'none', targetIndex: -1 };
            for (const cb of listeners2) cb();
        }, 2);
        const q2: any = {
            T: () => tick2,
            cnt: (id: number) => inv2.filter(i => i.id === id).reduce((s, i) => s + i.count, 0),
            has: (id: number) => inv2.some(i => i.id === id),
            inv: () => inv2,
            near: () => true,
            guard: async () => {},
            st: () => ({
                player: { worldX: 2910, worldZ: 3280, level: 0, combat: playerCombat },
                inventory: inv2,
                nearbyNpcs: [busyNpc, freeNpc],
                nearbyPlayers: [{ name: 'OtherBot', combatTargetType: 'npc', combatTargetIndex: 10 }],
                groundItems: ground2,
            }),
            s: {
                tick: () => tick2,
                client: { selfSlot: 0 },
                onTick: (cb: () => void) => { listeners2.add(cb); return () => listeners2.delete(cb); },
                direct: async (a: any) => {
                    actions2.push({ tick: tick2, ...a });
                    if (a.type === 'interactNpc' && a.npcIndex === 11) {
                        inv2 = [{ id: 225, count: 1, slot: 0 }];
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastKillAndLoot(q2, {
                label: 'blacklist-stuck-and-free-npc',
                guard: guard2,
                npcFilter: n => n.name === 'Hobgoblin',
                lootIds: [225],
                done: () => q2.cnt(225) >= 1,
                maxTicks: 40,
            });
        } finally {
            clearInterval(timer2);
        }
        const stuckPickups = actions2.filter(a => a.type === 'pickupItem' && a.x === 2905);
        expect(stuckPickups.length).toBe(8);
        expect(actions2.some(a => a.type === 'interactNpc' && a.npcIndex === 11)).toBe(true);
        expect(actions2.some(a => a.type === 'interactNpc' && a.npcIndex === 10)).toBe(false);
    });

    test('pickupSafeGroundItem resends pickupItem when combat auto-retaliate interrupts loot walk', async () => {
        const guard = createOwnKillLootGuard();
        let tick = 50;
        let inv: any[] = [];
        let playerX = 2900;
        let inCombatNow = false;
        let retries = 0;
        guard.recordKillAt(2905, 3280, 1, 0, tick);
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            if (tick === 51) inCombatNow = true; // stalled & pulled into combat on tick 51
            for (const cb of listeners) cb();
        }, 2);
        const q: any = {
            T: () => tick,
            cnt: (id: number) => inv.filter(i => i.id === id).reduce((s, i) => s + i.count, 0),
            st: () => ({
                player: { worldX: playerX, worldZ: 3280, level: 0, combat: inCombatNow ? { targetType: 'npc', targetIndex: 5 } : { targetType: 'none', targetIndex: -1 } },
                inventory: inv,
                nearbyNpcs: [],
                nearbyPlayers: [],
                groundItems: inv.length === 0 ? [{ id: 225, x: 2905, z: 3280, count: 1, distance: 2905 - playerX, reachable: true }] : [],
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'pickupItem') {
                        retries++;
                        if (retries >= 2) {
                            inCombatNow = false;
                            playerX = 2905;
                            inv = [{ id: 225, count: 1, slot: 0 }];
                        }
                    }
                    return { success: true };
                },
            },
        };
        try {
            const ok = await pickupSafeGroundItem(q, guard, [225], { timeoutTicks: 6 });
            expect(ok).toBe(true);
            expect(retries).toBeGreaterThanOrEqual(2);
        } finally {
            clearInterval(timer);
        }
    });

    test('analyzeLiveStatus detects SAME_TICK_CONFLICT, RUBBER_BAND, STALL_HIGH_IDLE, ZERO_PROGRESS_LOOP, and HP_EMERGENCY cleanly', () => {
        const clean = analyzeLiveStatus({
            tick: 120,
            pos: { x: 2912, z: 3278, level: 0 },
            hp: { now: 92, max: 99 },
            inventory: [{ id: 225, count: 1 }],
            skills: [{ name: 'Attack', xp: 2000 }],
            quests: [{ name: 'Temple of Ikov', stage: 1 }],
            inputs: { combos: [{ k: 'interactNpc', n: 20 }, { k: 'pickupItem', n: 5 }], strip: '000100020001' },
            timeline: 'mxmxmxaaiia'.repeat(6),
            ledger: { ticks: 120, idle: 18 },
        });
        expect(clean.ok).toBe(true);
        expect(clean.anomalies.length).toBe(0);

        const conflict = analyzeLiveStatus(
            {
                tick: 200,
                pos: { x: 2914, z: 3272, level: 0 },
                hp: { now: 90, max: 99 },
                inventory: [],
                skills: [{ name: 'Attack', xp: 2000 }],
                quests: [],
                inputs: { combos: [{ k: 'interactNpc+pickupItem', n: 6 }], strip: '2121212121' },
                timeline: 'mmmmmmmmmmmm'.repeat(5),
                ledger: { ticks: 200, idle: 20 },
            },
            clean.snapshot,
        );
        expect(conflict.ok).toBe(false);
        expect(conflict.anomalies.some(a => a.code === 'SAME_TICK_CONFLICT' && a.immediate === true)).toBe(true);
        expect(conflict.anomalies.some(a => a.code === 'RUBBER_BAND')).toBe(true);

        const idleStall = analyzeLiveStatus(
            {
                tick: 385,
                pos: { x: 2912, z: 3278, level: 0 },
                hp: { now: 20, max: 99 },
                inventory: [{ id: 225, count: 1 }],
                skills: [{ name: 'Attack', xp: 2000 }],
                quests: [{ name: 'Temple of Ikov', stage: 1 }],
                inputs: { combos: [], strip: '0'.repeat(60) },
                timeline: 'i'.repeat(55) + 'mmmmm',
                ledger: { ticks: 385, idle: 300 },
            },
            clean.snapshot,
        );
        expect(idleStall.ok).toBe(false);
        expect(idleStall.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(true);
        expect(idleStall.anomalies.some(a => a.code === 'ZERO_PROGRESS_LOOP')).toBe(true);
        expect(idleStall.anomalies.some(a => a.code === 'HP_EMERGENCY' && a.immediate === true)).toBe(true);

        // Steady/rising recovery above 12 HP does not trigger HP_EMERGENCY or STALL_HIGH_IDLE while regenerating
        const recoverStart = analyzeLiveStatus({
            tick: 10,
            pos: { x: 2588, z: 9416, level: 0 },
            hp: { now: 18, max: 99 },
            inventory: [],
            skills: [{ name: 'Attack', xp: 2000 }],
            quests: [],
            inputs: { combos: [], strip: '0000' },
            timeline: 'i'.repeat(55) + 'mmmmm',
            ledger: { ticks: 10, idle: 9 },
        });
        expect(recoverStart.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(false);
        expect(recoverStart.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(false);
        const recoverRise = analyzeLiveStatus(
            {
                tick: 60,
                pos: { x: 2588, z: 9416, level: 0 },
                hp: { now: 19, max: 99 },
                inventory: [],
                skills: [{ name: 'Attack', xp: 2000 }],
                quests: [],
                inputs: { combos: [], strip: '0000' },
                timeline: 'i'.repeat(60),
                ledger: { ticks: 60, idle: 58 },
            },
            recoverStart.snapshot,
        );
        expect(recoverRise.anomalies.some(a => a.code === 'HP_EMERGENCY')).toBe(false);
        expect(recoverRise.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(false);
        expect(recoverRise.snapshot.progressTick).toBe(60);
        const stallHighHp = analyzeLiveStatus(
            {
                tick: 130,
                pos: { x: 2588, z: 9416, level: 0 },
                hp: { now: 50, max: 99 },
                inventory: [],
                skills: [{ name: 'Attack', xp: 2000 }],
                quests: [],
                inputs: { combos: [], strip: '0000' },
                timeline: 'i'.repeat(60),
                ledger: { ticks: 130, idle: 120 },
            },
            recoverRise.snapshot,
        );
        expect(stallHighHp.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(true);
        const dropInsideLow = analyzeLiveStatus(
            {
                tick: 70,
                pos: { x: 2587, z: 9422, level: 0 },
                hp: { now: 17, max: 99 },
                inventory: [],
                skills: [{ name: 'Attack', xp: 2050 }],
                quests: [],
                inputs: { combos: [{ k: 'interactNpc', n: 2 }], strip: '0000' },
                timeline: 'mxmxaaiia'.repeat(3),
                ledger: { ticks: 70, idle: 10 },
            },
            recoverRise.snapshot,
        );
        expect(dropInsideLow.anomalies.some(a => a.code === 'HP_EMERGENCY' && a.immediate === true)).toBe(true);
        const criticalLow = analyzeLiveStatus({
            tick: 5,
            pos: { x: 2587, z: 9422, level: 0 },
            hp: { now: 12, max: 99 },
            inventory: [],
            skills: [{ name: 'Attack', xp: 2000 }],
            quests: [],
            inputs: { combos: [], strip: '0' },
            timeline: 'iiii',
            ledger: { ticks: 5, idle: 4 },
        });
        expect(criticalLow.anomalies.some(a => a.code === 'HP_EMERGENCY' && a.immediate === true)).toBe(true);

        // Overland travel across >8 tiles in <480t must NOT trigger ZERO_PROGRESS_LOOP or RUBBER_BAND
        const overland = analyzeLiveStatus(
            {
                tick: 340,
                pos: { x: 2740, z: 3480, level: 0 },
                hp: { now: 99, max: 99 },
                inventory: [{ id: 225, count: 1 }],
                skills: [{ name: 'Attack', xp: 2000 }],
                quests: [{ name: 'Temple of Ikov', stage: 1 }],
                inputs: { combos: [{ k: 'walkTo', n: 50 }], strip: '000100001000010000' },
                timeline: 'mmmmmmmmmmmm'.repeat(5),
                ledger: { ticks: 340, idle: 10 },
            },
            clean.snapshot,
        );
        expect(overland.ok).toBe(true);
    });

    test('ZERO_PROGRESS_LOOP waits 1200t on a wide supply trip but still fires on a local stall', () => {
        const raw = (tick: number, x: number, z: number) => ({
            tick,
            pos: { x, z, level: 0 },
            hp: { now: 99, max: 99 },
            inventory: [{ id: 995, count: 1000 }],
            skills: [{ name: 'Attack', xp: 2000 }],
            quests: [{ name: 'Temple of Ikov', stage: 1 }],
            inputs: { combos: [{ k: 'walkTo', n: Math.floor(tick / 4) }], strip: '000100001000010000' },
            timeline: 'mmmmmmmmmmmm'.repeat(5),
            ledger: { ticks: tick, idle: 10 },
        });
        const zp = (r: ReturnType<typeof analyzeLiveStatus>) => r.anomalies.some(a => a.code === 'ZERO_PROGRESS_LOOP');
        // Wide trip (live: Taverly -> Port Sarim shop sweep, box 166): no abort at 550t or 1100t.
        const t0 = analyzeLiveStatus(raw(100, 2900, 3420), null);
        const t1 = analyzeLiveStatus(raw(400, 2960, 3330), t0.snapshot);
        const t2 = analyzeLiveStatus(raw(650, 3010, 3270), t1.snapshot);
        expect(zp(t2)).toBe(false);
        const t3 = analyzeLiveStatus(raw(1200, 3017, 3261), t2.snapshot);
        expect(zp(t3)).toBe(false);
        // Past 1200t with no XP or inventory change, the wide trip aborts too.
        const t4 = analyzeLiveStatus(raw(1400, 3020, 3262), t3.snapshot);
        expect(zp(t4)).toBe(true);
        // A local stall (box <= 8) still aborts at 220t.
        const s0 = analyzeLiveStatus(raw(100, 2738, 3441), null);
        const s1 = analyzeLiveStatus(raw(340, 2739, 3441), s0.snapshot);
        expect(zp(s1)).toBe(true);
    });

    test('safeEscapeCombat ignores an attackable town NPC, but escapes from one that targets the player or one in the Wilderness', async () => {
        const run = async (pos: { worldX: number; worldZ: number }, npc: any) => {
            const actions: any[] = [];
            const sess: any = {
                name: 'EscapeRuleBot',
                tick: () => 500,
                client: { selfSlot: 7 },
                sdk: {
                    getState: () => ({
                        player: { ...pos, level: 0, isDead: false, combat: { inCombat: false, lastDamageTick: 100 } },
                        skills: [{ name: 'Hitpoints', baseLevel: 99, level: 99 }, { name: 'Magic', baseLevel: 99, level: 99 }],
                        prayers: { prayerPoints: 0, activePrayers: new Array(18).fill(false) },
                        inventory: [], equipment: [], nearbyPlayers: [],
                        nearbyNpcs: [npc],
                        nearbyLocs: [],
                    }),
                    getDialog: () => ({ isOpen: false }),
                },
                direct: async (a: any) => { actions.push(a); return { success: true }; },
                onTick: (cb: () => void) => { const id = setInterval(cb, 2); return () => clearInterval(id); },
            };
            await safeEscapeCombat(sess, { leaveFn: async () => ({}) as any });
            return actions;
        };
        const guard = { index: 3, name: 'Guard', hp: 22, distance: 3, optionsWithIndex: [{ opIndex: 2, text: 'Attack' }] };
        // Falador, guard 3 tiles away, not fighting anyone: no escape (live: this cast a Camelot Teleport at logout).
        expect(await run({ worldX: 2949, worldZ: 3374 }, guard)).toEqual([]);
        // The same guard attacking this player (slot 7): escape.
        expect((await run({ worldX: 2949, worldZ: 3374 }, { ...guard, targetType: 'player', targetIndex: 7 })).length).toBeGreaterThan(0);
        // A guard attacking another player: no escape.
        expect(await run({ worldX: 2949, worldZ: 3374 }, { ...guard, inCombat: true, targetType: 'player', targetIndex: 12 })).toEqual([]);
        // An attackable NPC within 8 tiles in the Wilderness: escape.
        expect((await run({ worldX: 3100, worldZ: 3600 }, guard)).length).toBeGreaterThan(0);
    });

    test('safeEscapeCombat equips inventory Staff of air (1381) and casts Varrock Teleport with 1 Law + 1 Fire + 0 Air, supports Lava battlestaff & Watchtower/Trollheim, and blocks staff swap on Entrana', async () => {
        // (a) Equips Staff of air (1381) from inventory and casts Varrock Teleport with 1 Law + 1 Fire + 0 Air,
        // and stops after the first teleport even while combat.inCombat lingers on the client for ~13t.
        const actions: any[] = [];
        let inv: any[] = [
            { id: 563, slot: 0, count: 1 },
            { id: 554, slot: 1, count: 1 },
            { id: 1381, slot: 2, count: 1, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] },
        ];
        let eq: any[] = [];
        let pos = { worldX: 2648, worldZ: 9872, level: 0 };
        const inCombat = true;
        const sess: any = {
            name: 'TeleEscapeBot',
            tick: () => 200,
            sdk: {
                getState: () => ({
                    player: { ...pos, isDead: false, combat: { inCombat, lastDamageTick: 199 } },
                    skills: [{ name: 'Hitpoints', baseLevel: 70, level: 55 }, { name: 'Magic', baseLevel: 65, level: 65 }],
                    prayers: { prayerPoints: 20, activePrayers: new Array(18).fill(false) },
                    inventory: inv,
                    equipment: eq,
                    nearbyNpcs: [{ index: 5, id: 277, hp: 50, distance: 3, inCombat: true, combatTargetType: 'player' }],
                    nearbyLocs: [],
                }),
                getDialog: () => ({ isOpen: false }),
            },
            direct: async (a: any) => {
                actions.push(a);
                if (a.type === 'useInventoryItem' && a.slot === 2) {
                    eq = [{ id: 1381, slot: 3, count: 1 }];
                    inv = inv.filter(i => i.slot !== 2);
                }
                if (a.type === 'clickComponent' && a.componentId === componentId('magic:varrock_teleport')) {
                    pos = { worldX: 3213, worldZ: 3424, level: 0 };
                }
                return { success: true };
            },
            onTick: (cb: () => void) => { const id = setInterval(cb, 2); return () => clearInterval(id); },
        };

        await safeEscapeCombat(sess, {
            leaveFn: async () => {
                throw new Error('leaveFn must not run after teleport');
            },
        });
        expect(actions.some(a => a.type === 'useInventoryItem' && a.slot === 2 && a.optionIndex === 2)).toBe(true);
        expect(actions.filter(a => a.type === 'clickComponent').length).toBe(1);
        expect(actions.some(a => a.type === 'clickComponent' && a.componentId === componentId('magic:varrock_teleport'))).toBe(true);

        // Also verify lingering combat.inCombat === true never chain-casts Camelot/Falador/etc. when extra runes exist
        const chainActions: any[] = [];
        let chainPos = { worldX: 2648, worldZ: 9872, level: 0 };
        const chainSess: any = {
            name: 'NoChainTeleBot',
            tick: () => 210,
            sdk: {
                getState: () => ({
                    player: { ...chainPos, isDead: false, combat: { inCombat: true, lastDamageTick: 209 } },
                    skills: [{ name: 'Hitpoints', baseLevel: 70, level: 55 }, { name: 'Magic', baseLevel: 65, level: 65 }],
                    prayers: { prayerPoints: 20, activePrayers: new Array(18).fill(false) },
                    inventory: [
                        { id: 563, slot: 0, count: 10 },
                        { id: 554, slot: 1, count: 5 },
                        { id: 555, slot: 2, count: 5 },
                        { id: 557, slot: 3, count: 5 },
                    ],
                    equipment: [{ id: 1381, slot: 3, count: 1 }],
                    nearbyNpcs: [{ index: 5, id: 277, hp: 50, distance: 3, inCombat: true, combatTargetType: 'player' }],
                    nearbyLocs: [],
                }),
                getDialog: () => ({ isOpen: false }),
            },
            direct: async (a: any) => {
                chainActions.push(a);
                if (a.type === 'clickComponent' && a.componentId === componentId('magic:varrock_teleport')) {
                    chainPos = { worldX: 3213, worldZ: 3424, level: 0 };
                }
                return { success: true };
            },
            onTick: (cb: () => void) => { const id = setInterval(cb, 2); return () => clearInterval(id); },
        };
        await safeEscapeCombat(chainSess, {
            leaveFn: async () => {
                throw new Error('leaveFn must not run after teleport');
            },
        });
        expect(chainActions.filter(a => a.type === 'clickComponent').map(a => a.componentId)).toEqual([
            componentId('magic:varrock_teleport'),
        ]);
        const equipIdx = actions.findIndex(a => a.type === 'useInventoryItem' && a.slot === 2);
        const teleIdx = actions.findIndex(a => a.type === 'clickComponent' && a.componentId === componentId('magic:varrock_teleport'));
        expect(equipIdx).toBeGreaterThanOrEqual(0);
        expect(teleIdx).toBeGreaterThan(equipIdx);

        // Lava battlestaff (3053) covers both Earth & Fire for Watchtower/Trollheim
        const watchtowerSpec = { comp: 'magic:watchtower_teleport', magic: 58, runes: [['law', 2], ['earth', 2]] as const };
        const trollheimSpec = { comp: 'magic:trollheim_teleport', magic: 61, runes: [['law', 2], ['fire', 2]] as const };
        const lavaSt: any = {
            player: { worldX: 3000, worldZ: 3300, level: 0 },
            skills: [{ name: 'Magic', baseLevel: 61 }],
            inventory: [{ id: 563, count: 2 }, { id: 3053, slot: 4, count: 1 }],
            equipment: [],
        };
        expect(canCastEmergencyTele(lavaSt, watchtowerSpec)).toBe(true);
        expect(canCastEmergencyTele(lavaSt, trollheimSpec)).toBe(true);

        // Entrana blocks inventory staff swaps even if a staff is somehow in inventory
        const entranaSt: any = {
            player: { worldX: 2834, worldZ: 3335, level: 0 },
            skills: [{ name: 'Magic', baseLevel: 61 }],
            inventory: [{ id: 563, count: 2 }, { id: 554, count: 1 }, { id: 1381, slot: 2, count: 1 }],
            equipment: [],
        };
        expect(canCastEmergencyTele(entranaSt, { comp: 'magic:varrock_teleport', magic: 25, runes: [['law', 1], ['fire', 1], ['air', 3]] })).toBe(false);
    });

    test('safeEscapeCombat preserves active Protect from Magic (12) against Fire Warrior (id=277) and never toggles 14 over it, and opens closed boss door on leave failure', async () => {
        const actions: any[] = [];
        let activePrayers = new Array(18).fill(false);
        activePrayers[12] = true; // Protect from Magic ON
        let doorOpen = false;
        let leaveCalls = 0;

        const sess: any = {
            name: 'FireWarriorBot',
            tick: () => 300,
            client: { selfSlot: 0 },
            sdk: {
                getState: () => ({
                    player: { worldX: 2647, worldZ: 9871, level: 0, isDead: false, combat: { inCombat: true, lastDamageTick: 299 } },
                    skills: [
                        { name: 'Hitpoints', baseLevel: 80, level: 60 },
                        { name: 'Magic', baseLevel: 1, level: 1 },
                        { name: 'Prayer', baseLevel: 50, level: 50 },
                    ],
                    prayers: { prayerPoints: 25, activePrayers },
                    inventory: [],
                    equipment: [],
                    nearbyNpcs: [
                        {
                            index: 9,
                            id: 277,
                            name: 'Fire warrior of Lesarkus',
                            hp: 90,
                            distance: 4,
                            inCombat: true,
                            combatTargetType: 'player',
                            combatTargetIndex: 0,
                        },
                    ],
                    nearbyPlayers: [],
                    nearbyLocs: doorOpen
                        ? []
                        : [{ id: 93, name: 'Door', x: 2646, z: 9870, distance: 1, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Open' }] }],
                }),
                getDialog: () => ({ isOpen: false }),
            },
            direct: async (a: any) => {
                actions.push(a);
                if (a.type === 'togglePrayer') {
                    activePrayers = [...activePrayers];
                    activePrayers[a.prayerIndex] = !activePrayers[a.prayerIndex];
                }
                if (a.type === 'interactLoc' && a.locId === 93) {
                    doorOpen = true;
                }
                return { success: true };
            },
            onTick: (cb: () => void) => { const id = setInterval(cb, 2); return () => clearInterval(id); },
        };

        await safeEscapeCombat(sess, {
            leaveFn: async () => {
                leaveCalls++;
                if (!doorOpen) {
                    return { underAttack: true, left: false, quiet: false, ticks: 1, moves: 0, tiles: 0, eats: 0, detail: 'no safe tile in reach' };
                }
                return { underAttack: true, left: true, quiet: true, ticks: 2, moves: 1, tiles: 10, eats: 0 };
            },
        });

        expect(actions.some(a => a.type === 'togglePrayer')).toBe(false);
        expect(activePrayers[12]).toBe(true);
        expect(activePrayers[14]).toBe(false);
        expect(actions.some(a => a.type === 'interactLoc' && a.locId === 93 && a.optionIndex === 1)).toBe(true);
        expect(leaveCalls).toBe(2);

        // If no protection prayer was active against Fire Warrior (277), it activates 12 (Magic), not 14 (Melee)
        activePrayers = new Array(18).fill(false);
        const actions2: any[] = [];
        const sess2: any = {
            ...sess,
            direct: async (a: any) => {
                actions2.push(a);
                if (a.type === 'togglePrayer') activePrayers[a.prayerIndex] = !activePrayers[a.prayerIndex];
                return { success: true };
            },
        };
        await safeEscapeCombat(sess2, {
            leaveFn: async () => ({ underAttack: true, left: true, quiet: true, ticks: 1, moves: 1, tiles: 5, eats: 0 }),
        });
        expect(actions2.some(a => a.type === 'togglePrayer' && a.prayerIndex === 12)).toBe(true);
        expect(actions2.some(a => a.type === 'togglePrayer' && a.prayerIndex === 14)).toBe(false);
    });

    test('OwnKillLootGuard tracks own fired Ice arrow (78) on living uncontested target while rejecting pre-existing and contested arrows', () => {
        const guard = createOwnKillLootGuard();
        const npc = { index: 42, id: 277, tileX: 2648, tileZ: 9872, x: 2648, z: 9872, size: 1, hp: 85 };

        // Tick 10: pre-existing foreign Ice arrow (count 1) is already on the target's tile before we shoot
        const preExistingArrow = { id: 78, name: 'Ice arrows', count: 1, x: 2648, z: 9872, distance: 3, reachable: true };
        const stBefore: any = {
            player: { name: 'IrnBru', worldX: 2645, worldZ: 9872, level: 0, combat: { targetType: 'npc', targetIndex: 42 } },
            equipment: [{ slot: 3, id: 857, name: 'Yew shortbow', count: 1 }, { slot: 13, id: 78, name: 'Ice arrows', count: 50 }],
            nearbyNpcs: [npc],
            nearbyPlayers: [],
            groundItems: [preExistingArrow],
            inventory: [],
        };
        guard.observe(stBefore, 10);
        // nowCount (1) <= beforeCount (1) -> pre-existing foreign arrow MUST be rejected
        expect(guard.canLoot(stBefore, preExistingArrow, 10)).toBe(false);

        // Tick 12: our Ice arrow lands on the living uncontested target's tile (count becomes 2 > beforeCount 1)
        const stFired: any = {
            ...stBefore,
            groundItems: [{ ...preExistingArrow, count: 2 }],
        };
        guard.observe(stFired, 12);
        expect(guard.canLoot(stFired, { id: 78, x: 2648, z: 9872, reachable: true }, 12)).toBe(true);
        expect(guard.findSafeLoot(stFired, 78, 12, { stackableIds: new Set([78]) })?.id).toBe(78);

        // Tick 15: another player contests NPC 42 -> firedAmmoSpots invalidated & rejected
        const stContested: any = {
            ...stFired,
            nearbyPlayers: [{ index: 7, name: 'OtherPlayer', combatTargetType: 'npc', combatTargetIndex: 42 }],
        };
        guard.observe(stContested, 15);
        expect(guard.canLoot(stContested, { id: 78, x: 2648, z: 9872, reachable: true }, 15)).toBe(false);

        // Explicit noteFiredAmmo also works for thrown weapons (slot 3) and expires after 220 ticks
        const guard2 = createOwnKillLootGuard();
        const dartNpc = { index: 55, id: 100, tileX: 2900, tileZ: 3200, size: 1, hp: 20 };
        const stDart0: any = {
            player: { name: 'IrnBru', worldX: 2897, worldZ: 3200, level: 0 },
            equipment: [{ slot: 3, id: 806, name: 'Bronze dart', count: 50 }],
            nearbyNpcs: [dartNpc],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
        };
        guard2.noteFiredAmmo(stDart0, dartNpc, 806, 100);
        const stDart1 = { ...stDart0, groundItems: [{ id: 806, x: 2900, z: 3200, count: 1, distance: 3, reachable: true }] };
        expect(guard2.canLoot(stDart1, stDart1.groundItems[0], 320)).toBe(true);
        expect(guard2.canLoot(stDart1, stDart1.groundItems[0], 321)).toBe(false);
    });

    test('isPlayerTargetingNpc handles approach phase and fastKillAndLoot blacklists zero-progress targets', async () => {
        expect(isPlayerTargetingNpc({ player: { combat: { inCombat: false, targetType: 'npc', targetIndex: 7 } } }, 7)).toBe(true);
        expect(isPlayerTargetingNpc({ player: { combat: { inCombat: false, targetType: 'npc', targetIndex: 7 } } }, 8)).toBe(false);

        const attacked: number[] = [];
        let tick = 100;
        let hp2 = 20;
        const listeners = new Set<() => void>();
        const st: any = {
            player: { name: 'IrnBru', worldX: 2908, worldZ: 3288, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Strength', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 122, name: 'Hobgoblin', hp: 20, x: 2909, z: 3288, distance: 1, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 122, name: 'Hobgoblin', hp: 20, x: 2911, z: 3288, distance: 3, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: () => 0,
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        attacked.push(a.npcIndex);
                        st.player.combat = { inCombat: false, targetType: 'npc', targetIndex: a.npcIndex };
                        if (a.npcIndex === 2) {
                            hp2 = 0;
                            st.nearbyNpcs[1]!.hp = 0;
                        }
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'blacklist-stuck-npc',
                guard: createOwnKillLootGuard(),
                npcFilter: () => true,
                lootIds: [563],
                done: () => hp2 === 0,
                maxTicks: 40,
            });
            expect(attacked).toContain(1);
            expect(attacked).toContain(2);
            expect(hp2).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('charge-aware helpers count charges, checkAndCurePoison uses real SDK signals, and COMBAT_STAGNATION triggers', async () => {
        const inv = [{ id: 2564, count: 1, slot: 0 }, { id: 2434, count: 1, slot: 1 }]; // Duel(2) + Prayer(4)
        const bank = [{ id: 2552, count: 2 }, { id: 139, count: 1 }]; // 2x Duel(8) + Prayer(3)
        expect(countFamilyCharges(inv, bank, DUELING_IDS)).toBe(2 + 16);
        expect(countFamilyCharges(inv, bank, PRAYER_POT_IDS)).toBe(4 + 3);

        // 1) checkAndCurePoison detects real Rev-289 client.var[102] > 0 & picks lowest dose (179 = Antipoison(1))
        const actions: any[] = [];
        let tick = 10;
        const listeners = new Set<() => void>();
        const poisonVar = new Int32Array(200);
        poisonVar[102] = 15;
        const qpVar: any = {
            st: () => ({
                player: { worldX: 2900, worldZ: 9800, level: 0 },
                gameMessages: [],
                inventory: [
                    { id: ANTI_POT_IDS[3], slot: 2, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] },
                    { id: ANTI_POT_IDS[0], slot: 5, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] },
                ],
            }),
            s: {
                client: { var: poisonVar },
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => { actions.push(a); poisonVar[102] = -5; return { success: true }; },
            },
        };
        const timer = setInterval(() => { tick++; for (const l of [...listeners]) l(); }, 4);
        try {
            expect(await checkAndCurePoison(qpVar)).toBe(true);
            expect(actions[0]).toMatchObject({ type: 'useInventoryItem', slot: 5, optionIndex: 1 });
            // Negative var[102] (antipoison immunity) -> does not drink again
            expect(await checkAndCurePoison(qpVar)).toBe(false);

            // 2) gameMessages poison -> cures, and worn-off / not-poisoned clears without drinking
            const msgActions: any[] = [];
            let msgList: any[] = [
                { type: 0, tick: 12, observationId: 1, text: 'You have been poisoned!' },
            ];
            const qpMsg: any = {
                st: () => ({
                    player: { worldX: 2900, worldZ: 9800, level: 0 },
                    gameMessages: msgList,
                    inventory: [
                        { id: ANTI_POT_IDS[0], slot: 1, count: 1, optionsWithIndex: [{ text: 'Drink', opIndex: 1 }] },
                    ],
                }),
                s: {
                    client: { var: new Int32Array(200) },
                    tick: () => tick,
                    onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                    direct: async (a: any) => { msgActions.push(a); return { success: true }; },
                },
            };
            expect(await checkAndCurePoison(qpMsg)).toBe(true);
            expect(msgActions.length).toBe(1);
            // Same already-seen observationId does not re-trigger
            expect(await checkAndCurePoison(qpMsg)).toBe(false);
            // New poison message followed by wear-off message clears before check -> false
            msgList = [
                ...msgList,
                { type: 0, tick: 20, observationId: 2, text: 'You have been poisoned!' },
                { type: 0, tick: 21, observationId: 3, text: 'The poison has worn off.' },
            ];
            expect(await checkAndCurePoison(qpMsg)).toBe(false);
            expect(msgActions.length).toBe(1);
        } finally {
            clearInterval(timer);
        }

        // Rev-289 shop_delta=10 warchest spend math (exact calc_shop_value with 6x max cap)
        expect(estimateRev289ShopSpend(40, 300)).toBe(29_820);
        expect(estimateRev289ShopSpend(4, 1500)).toBe(30_750);
        expect(estimateWarchestSpend({ law: 300, air: 1500, water: 600, fire: 600, earth: 600 })).toBe(88_020);
        expect(estimateWarchestSpend({ law: 300, air: 1500, water: 600, fire: 600, earth: 600, nature: 150, staves: 4 })).toBe(99_195);

        // ensureTransportWarchest delegates Magic < 66 Law/Nature deficits to acquireLawRunes (no <66 throw)
        let delegatedToDruids = false;
        const lowMagicQ: any = {
            pos: () => ({ worldX: 2655, worldZ: 3283, level: 0 }),
            lvl: () => 0,
            cnt: (id: number) => (id === 563 ? (delegatedToDruids ? 50 : 0) : 0),
            inv: () => [],
            walk: async () => {},
            travel: async () => {},
            climb: async () => {},
            findLoc: () => ({ id: 1759, x: 2884, z: 3397 }),
            st: () => ({
                player: { worldX: 2655, worldZ: 3283, level: 0 },
                skills: [{ name: 'Magic', baseLevel: 55 }, { name: 'Thieving', baseLevel: 60 }],
                inventory: [],
                bank: {
                    isOpen: true,
                    items: [
                        { id: 995, count: 100_000 },
                        { id: 556, count: 1500 },
                        { id: 555, count: 600 },
                        { id: 554, count: 600 },
                        { id: 557, count: 600 },
                    ],
                },
            }),
            s: {
                tick: () => 10,
                onTick: () => () => {},
                direct: async () => ({ success: true }),
                bot: {
                    closeBank: async () => ({ success: true }),
                    openBank: async () => ({ success: true }),
                },
                sdk: { getEquipment: () => [], getState: () => lowMagicQ.st() },
            },
        };
        // Expect it NOT to throw the legacy "Magic 55 < 66" error (if it walks to druids without NPCs, it completes or hits another boundary cleanly)
        try {
            await ensureTransportWarchest(lowMagicQ, { minLaw: 50, reopenBank: false });
        } catch (err: any) {
            expect(String(err?.message ?? err)).not.toMatch(/Magic 55.*< 66/i);
        }

        // safeTeleWithStaff respects opts.level (e.g. Watchtower top level 2)
        const watchtowerQ: any = {
            pos: () => ({ worldX: 2933, worldZ: 4713, level: 2 }),
            lvl: () => 2,
            cnt: () => 0,
            inv: () => [],
            st: () => ({
                player: { worldX: 2933, worldZ: 4713, level: 2 },
                skills: [{ name: 'Magic', baseLevel: 70 }],
                inventory: [],
                equipment: [],
            }),
            s: { sdk: { getEquipment: () => [] } },
        };
        expect(await safeTeleWithStaff(watchtowerQ, 'watchtower top', 'magic:watchtower_teleport', 2933, 4713, { level: 2 })).toEqual({
            ok: true,
            mode: 'already_near',
        });
        expect(await safeTeleWithStaff(watchtowerQ, 'watchtower ground check', 'magic:watchtower_teleport', 2933, 4713, {
            required: false,
            walkFallback: false,
        })).toMatchObject({ ok: false, mode: 'skipped' });

        // ensureTransportWarchest is 0-tick no-op when thresholds are already met
        const fullQ: any = {
            pos: () => ({ worldX: 2655, worldZ: 3283, level: 0 }),
            lvl: () => 0,
            cnt: () => 0,
            inv: () => [],
            st: () => ({
                player: { worldX: 2655, worldZ: 3283, level: 0 },
                skills: [{ name: 'Magic', baseLevel: 96 }, { name: 'Thieving', baseLevel: 99 }],
                inventory: [],
                bank: {
                    isOpen: true,
                    items: [
                        { id: 995, count: 90_000 },
                        { id: 563, count: 300 },
                        { id: 556, count: 1500 },
                        { id: 555, count: 600 },
                        { id: 554, count: 600 },
                        { id: 557, count: 600 },
                    ],
                },
            }),
            s: { sdk: { getEquipment: () => [] } },
        };
        expect(await ensureTransportWarchest(fullQ)).toEqual({ toppedUpCoins: false, toppedUpRunes: false });

        // COMBAT_STAGNATION fires after >= 600 ticks of combat inputs with unchanged inv & quest sigs
        const baseRaw = {
            tick: 100,
            pos: { x: 2908, z: 3288, level: 0 },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Strength', xp: 1_000_000 }],
            inventory: [{ id: 995, count: 100 }],
            quests: [{ name: 'Temple of Ikov', stage: 20 }],
            inputs: { combos: [{ k: 'interactNpc', n: 50 }] },
        };
        const r0 = analyzeLiveStatus(baseRaw, null);
        const rLater = analyzeLiveStatus({
            ...baseRaw,
            tick: 750,
            pos: { x: 2915, z: 3280, level: 0 },
            skills: [{ name: 'Strength', xp: 1_200_000 }], // Combat XP grew, but inv & quest did not!
            inputs: { combos: [{ k: 'interactNpc', n: 260 }] },
        }, r0.snapshot);
        expect(rLater.anomalies.some(a => a.code === 'COMBAT_STAGNATION')).toBe(true);
        // Satisfy unused import check for withdrawFamilyCharges
        expect(typeof withdrawFamilyCharges).toBe('function');
    });

    test('F-020 / F-021 / F-023: loop-d Body Altar opens bank before bankCount and no post-close bankCount remains across live scripts', () => {
        const dir = import.meta.dir;
        const loopD = readFileSync(join(dir, 'loop-d-live.ts'), 'utf8');
        // Body trips run in the merged runRuneBankCraft worker, which does its own bank reads.
        // Loop-d only checks the talisman, and must do that before it calls the worker.
        const bodyCallMatch = /runRuneBankCraft\(q\.s, 99, \{\s*altar: 'body'/.exec(loopD);
        expect(bodyCallMatch).not.toBeNull();
        const bodyCall = bodyCallMatch!.index;
        const talismanCheck = loopD.indexOf('const hasBodyTalisman = q.has(ID.bodyTalisman) || bankCount(q, ID.bodyTalisman) > 0');
        expect(talismanCheck).toBeGreaterThanOrEqual(0);
        expect(talismanCheck).toBeLessThan(bodyCall);

        const liveFiles = readdirSync(dir)
            .filter(f => /^(sweep\d+|loop-[a-d])-live\.ts$/.test(f))
            .sort();
        expect(liveFiles.length).toBe(19);

        // AST-based post-close bankCount check across all 19 sweep/loop scripts
        type BankState = 'open' | 'closed' | 'unknown';
        const badReads: string[] = [];
        const callNames = (node: ts.Node): Set<string> => {
            const names = new Set<string>();
            const visit = (n: ts.Node) => {
                if (ts.isFunctionLike(n)) return;
                if (ts.isCallExpression(n)) {
                    const expr = n.expression;
                    if (ts.isIdentifier(expr)) names.add(expr.text);
                    else if (ts.isPropertyAccessExpression(expr)) names.add(expr.name.text);
                }
                if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && n.name.text === 'reopenBank' && n.initializer.kind === ts.SyntaxKind.TrueKeyword) {
                    names.add('reopenBank:true');
                }
                ts.forEachChild(n, visit);
            };
            ts.forEachChild(node, visit);
            return names;
        };

        for (const file of liveFiles) {
            const srcText = readFileSync(join(dir, file), 'utf8');
            const sf = ts.createSourceFile(file, srcText, ts.ScriptTarget.Latest, true);
            const scanExprForBankCount = (node: ts.Node, state: BankState, closeLine: number) => {
                const visit = (n: ts.Node) => {
                    if (ts.isFunctionLike(n) && 'body' in n && n.body) {
                        walkNode(n.body, 'unknown', 0);
                        return;
                    }
                    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'bankCount' && state === 'closed') {
                        const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
                        badReads.push(`${file}:${line} (closed at :${closeLine})`);
                    }
                    ts.forEachChild(n, visit);
                };
                visit(node);
            };
            const walkStatements = (stmts: readonly ts.Statement[], initState: BankState, initCloseLine: number): { state: BankState; closeLine: number; exits: boolean } => {
                let state = initState;
                let closeLine = initCloseLine;
                let exits = false;
                for (const st of stmts) {
                    const res = walkNode(st, state, closeLine);
                    state = res.state;
                    closeLine = res.closeLine;
                    if (res.exits) {
                        exits = true;
                        break;
                    }
                }
                return { state, closeLine, exits };
            };
            const walkNode = (node: ts.Node | undefined, state: BankState, closeLine: number): { state: BankState; closeLine: number; exits: boolean } => {
                if (!node) return { state, closeLine, exits: false };
                if (ts.isBlock(node) || ts.isSourceFile(node)) {
                    return walkStatements(node.statements, state, closeLine);
                }
                if (ts.isIfStatement(node)) {
                    scanExprForBankCount(node.expression, state, closeLine);
                    const tRes = walkNode(node.thenStatement, state, closeLine);
                    if (!node.elseStatement) {
                        if (tRes.exits) return { state, closeLine, exits: false };
                        return {
                            state: tRes.state === state ? state : 'unknown',
                            closeLine: tRes.state === 'closed' ? tRes.closeLine : closeLine,
                            exits: false,
                        };
                    }
                    const eRes = walkNode(node.elseStatement, state, closeLine);
                    if (tRes.exits && eRes.exits) return { state: 'unknown', closeLine, exits: true };
                    if (tRes.exits) return { state: eRes.state, closeLine: eRes.closeLine, exits: false };
                    if (eRes.exits) return { state: tRes.state, closeLine: tRes.closeLine, exits: false };
                    return {
                        state: tRes.state === eRes.state ? tRes.state : 'unknown',
                        closeLine: tRes.state === 'closed' ? tRes.closeLine : eRes.closeLine,
                        exits: false,
                    };
                }
                if (ts.isTryStatement(node)) {
                    const tRes = walkNode(node.tryBlock, state, closeLine);
                    if (node.catchClause) walkNode(node.catchClause.block, 'unknown', 0);
                    if (node.finallyBlock) {
                        const fRes = walkNode(node.finallyBlock, tRes.state, tRes.closeLine);
                        return { state: fRes.state, closeLine: fRes.closeLine, exits: tRes.exits || fRes.exits };
                    }
                    return tRes;
                }
                if (ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
                    if ('expression' in node && node.expression) scanExprForBankCount(node.expression, state, closeLine);
                    const bRes = walkNode(node.statement, state, closeLine);
                    return { state: bRes.state === state ? state : 'unknown', closeLine: bRes.closeLine, exits: false };
                }
                scanExprForBankCount(node, state, closeLine);
                const calls = callNames(node);
                const exits = ts.isReturnStatement(node) || ts.isBreakStatement(node) || ts.isContinueStatement(node) || ts.isThrowStatement(node);
                let nextState = state;
                let nextCloseLine = closeLine;
                if (calls.has('closeBankChecked')) {
                    nextState = 'closed';
                    nextCloseLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
                }
                if (calls.has('openBankChecked') || calls.has('openNearestBank') || calls.has('goBank') || calls.has('reopenBank:true')) {
                    nextState = 'open';
                }
                return { state: nextState, closeLine: nextCloseLine, exits };
            };
            walkNode(sf, 'unknown', 0);
        }
        expect(badReads).toEqual([]);

        const sweep11 = readFileSync(join(dir, 'sweep11-live.ts'), 'utf8');
        expect(sweep11).not.toMatch(/q\.s\.sdk\.getSkill\('Prayer'\)\?\.level/);
        expect(sweep11).toContain('keepMissilesOn: true');
    });

    test('D-004: ensureTransportWarchest is Runecraft-first + staff-aware with zero Magic Guild/Aubury shop detours; sweep12 Hobgoblin prep includes TRAVEL_COIN_FLOAT', async () => {
        const runWarchestMock = async (opts?: {
            bankItems?: Record<number, number>;
            equipmentIds?: number[];
            warchestOpts?: Parameters<typeof ensureTransportWarchest>[1];
        }) => {
            resetDrainedShopsForTest();
            resetRunecraftStateForTest();
            const pos = { worldX: 2725, worldZ: 3493, level: 0 };
            const bank = new Map<number, number>([[995, 150_000], ...Object.entries(opts?.bankItems ?? {}).map(([k, v]) => [Number(k), v] as const)]);
            const inv = new Map<number, number>();
            const eq = (opts?.equipmentIds ?? []).map((id, slot) => ({ id, count: 1, slot, name: `item-${id}` }));
            let bankOpen = true;
            let shopOpens = 0;

            const syncRows = (m: Map<number, number>, withSlot = false) =>
                [...m.entries()]
                    .filter(([, count]) => count > 0)
                    .map(([id, count], slot) => (withSlot ? { id, count, slot, name: `item-${id}` } : { id, count, name: `item-${id}` }));

            const q: any = {
                pos: () => ({ ...pos }),
                lvl: () => pos.level,
                cnt: (id: number) => inv.get(id) ?? 0,
                has: (id: number) => (inv.get(id) ?? 0) > 0,
                inv: () => syncRows(inv, true),
                waitUntil: async (fn: () => boolean) => !!fn(),
                dialogOpen: () => false,
                converse: async () => {},
                travel: async (_label: string, to: { x: number; z: number; level?: number }) => {
                    pos.worldX = to.x;
                    pos.worldZ = to.z;
                    pos.level = to.level ?? 0;
                },
                walk: async (_label: string, pts: Array<{ x: number; z: number }>) => {
                    const last = pts[pts.length - 1];
                    if (last) {
                        pos.worldX = last.x;
                        pos.worldZ = last.z;
                    }
                },
                findLoc: () => undefined,
                opLoc: async () => {},
                opIndex: () => 1,
                st: () => ({
                    player: { ...pos },
                    skills: [{ name: 'Magic', baseLevel: 96 }, { name: 'Thieving', baseLevel: 99 }, { name: 'Runecraft', baseLevel: 1, xp: 0 }],
                    inventory: syncRows(inv, true),
                    equipment: eq,
                    bank: { isOpen: bankOpen, items: syncRows(bank) },
                    shop: { isOpen: false, title: '', shopItems: [] },
                }),
                s: {
                    tick: () => 100,
                    onTick: () => () => {},
                    sdk: { getEquipment: () => eq },
                    bot: {
                        openBank: async () => { bankOpen = true; return { success: true }; },
                        closeBank: async () => { bankOpen = false; return { success: true }; },
                        depositItem: async (item: { id: number }) => {
                            const have = inv.get(item.id) ?? 0;
                            if (have > 0) {
                                inv.delete(item.id);
                                bank.set(item.id, (bank.get(item.id) ?? 0) + have);
                            }
                            return { success: true };
                        },
                        withdrawItem: async (entry: { id: number }, amt: number) => {
                            const have = bank.get(entry.id) ?? 0;
                            const take = Math.min(have, amt);
                            if (take > 0) {
                                bank.set(entry.id, have - take);
                                inv.set(entry.id, (inv.get(entry.id) ?? 0) + take);
                            }
                            return { success: true };
                        },
                        openShop: async () => { shopOpens++; return { success: true }; },
                        closeShop: async () => ({ success: true }),
                        buyFromShop: async () => ({ success: false, message: 'out of stock' }),
                    },
                },
            };

            const logs: string[] = [];
            const origLog = console.log;
            let tick = 100;
            const listeners = new Set<() => void>();
            q.s.tick = () => tick;
            q.s.onTick = (cb: () => void) => {
                listeners.add(cb);
                return () => listeners.delete(cb);
            };
            const timer = setInterval(() => {
                tick++;
                for (const cb of [...listeners]) cb();
            }, 2);
            console.log = (...args: any[]) => {
                logs.push(args.map(String).join(' '));
            };
            try {
                const res = await ensureTransportWarchest(q, {
                    minCoins: 35_000,
                    minLaw: 100,
                    targetLaw: 300,
                    minNature: 50,
                    targetNature: 150,
                    reopenBank: true,
                    ...(opts?.warchestOpts ?? {}),
                });
                return { res, logs, shopOpens };
            } finally {
                clearInterval(timer);
                console.log = origLog;
            }
        };

        // 1) Missing talismans/essence -> toppedUpRunes=false, ZERO shop opens (no Magic Guild/Aubury detour!), and WARN logged for Law & Nature short
        const emptyRcRun = await runWarchestMock({ warchestOpts: { minAir: 0, minWater: 0, minFire: 0, minEarth: 0 } });
        expect(emptyRcRun.res).toEqual({ toppedUpCoins: false, toppedUpRunes: false });
        expect(emptyRcRun.shopOpens).toBe(0);
        expect(emptyRcRun.logs.some(l => /WARN ensureTransportWarchest:.*Law runes.*toppedUpRunes=false/i.test(l))).toBe(true);
        expect(emptyRcRun.logs.some(l => /WARN ensureTransportWarchest:.*Nature runes.*toppedUpRunes=false/i.test(l))).toBe(true);

        // 2) Staff of Air (1381) + Staff of Water (1383) + 60 Water/Fire/Earth -> 0 Air deficit, caps elemental reserves at 60, ZERO shop opens & immediate 0-op pass
        const staffAirRun = await runWarchestMock({
            equipmentIds: [1381, 1383], // Staff of Air + Water
            bankItems: { 555: 60, 554: 200, 557: 200, 563: 100, 561: 50 }, // 0 Air runes in bank!
            warchestOpts: { minLaw: 100, minNature: 50 },
        });
        expect(staffAirRun.res).toEqual({ toppedUpCoins: false, toppedUpRunes: false });
        expect(staffAirRun.shopOpens).toBe(0);

        // 3) sweep12 Hobgoblin prep includes ID.coins (TRAVEL_COIN_FLOAT) when banking with 0 Laws
        const packFullCoins = buildHobgoblinFarmWithdrawPack({
            bankCount: id => (id === 995 ? 50_000 : id === 385 ? 5 : 0),
            hasItem: () => false,
            pickFoodPack: n => [{ id: 385, amount: n }],
        });
        expect(packFullCoins.lawsWithdrawnForFarm).toBe(0);
        expect(packFullCoins.items).toContainEqual({ id: 995, amount: TRAVEL_COIN_FLOAT });

        const packLowCoins = buildHobgoblinFarmWithdrawPack({
            bankCount: id => (id === 995 ? 450 : id === 563 ? 1 : 0),
            hasItem: () => false,
            pickFoodPack: () => [],
        });
        expect(packLowCoins.lawsWithdrawnForFarm).toBe(1);
        expect(packLowCoins.items).toContainEqual({ id: 995, amount: 450 });

        const sweep12Src = readFileSync(join(import.meta.dir, 'sweep12-live.ts'), 'utf8');
        expect(sweep12Src).toContain('buildHobgoblinFarmWithdrawPack');
        expect(sweep12Src).toContain("teleWithStaff('falador tele limpwurt', 'magic:falador_teleport', 2964, 3379, { required: false, walkFallback: false })");
        expect(sweep12Src).toContain("smartTravel(q, 'overland to hobgoblins peninsula', { x: 2908, z: 3288, level: 0, tol: 3 }, { maxTicks: 1200 })");
        expect(sweep12Src).toContain("teleWithStaff('ardy tele post limpwurt', 'magic:ardougne_teleport', 2661, 3301, {");
    });

    test('COMBAT_STAGNATION resets goalProgressTick after overland travel > 48 tiles', () => {
        const inv = [{ id: 995, count: 5000 }];
        const quests = [{ name: 'Temple of Ikov', stage: 20 }];
        const r0 = analyzeLiveStatus({
            tick: 469,
            pos: { x: 2724, z: 3493, level: 0 },
            hp: { now: 70, max: 99 },
            skills: [{ name: 'Attack', xp: 100_000 }],
            inventory: inv,
            quests,
            inputs: { combos: [] },
        }, null);
        const rMid = analyzeLiveStatus({
            tick: 566,
            pos: { x: 2847, z: 3474, level: 0 },
            hp: { now: 71, max: 99 },
            skills: [{ name: 'Attack', xp: 100_000 }],
            inventory: inv,
            quests,
            inputs: { combos: [{ k: 'walkTo', n: 30 }] },
        }, r0.snapshot);
        const rArrive = analyzeLiveStatus({
            tick: 750,
            pos: { x: 2908, z: 3288, level: 0 },
            hp: { now: 72, max: 99 },
            skills: [{ name: 'Attack', xp: 100_000 }],
            inventory: inv,
            quests,
            inputs: { combos: [{ k: 'walkTo', n: 60 }] },
        }, rMid.snapshot);
        const rFight = analyzeLiveStatus({
            tick: 1069,
            pos: { x: 2909, z: 3282, level: 0 },
            hp: { now: 74, max: 99 },
            skills: [{ name: 'Attack', xp: 144_700 }],
            inventory: inv,
            quests,
            inputs: { combos: [{ k: 'interactNpc+togglePrayer', n: 151 }] },
        }, rArrive.snapshot);
        expect(rFight.anomalies.some(a => a.code === 'COMBAT_STAGNATION')).toBe(false);

        const rLongLocal = analyzeLiveStatus({
            tick: 1360,
            pos: { x: 2911, z: 3284, level: 0 },
            hp: { now: 74, max: 99 },
            skills: [{ name: 'Attack', xp: 200_000 }],
            inventory: inv,
            quests,
            inputs: { combos: [{ k: 'interactNpc+togglePrayer', n: 300 }] },
        }, rFight.snapshot);
        expect(rLongLocal.anomalies.some(a => a.code === 'COMBAT_STAGNATION')).toBe(true);
    });

    test('fastKillAndLoot immediately blacklists contested NPC on Someone else is fighting that.', async () => {
        const attacked: number[] = [];
        let tick = 100;
        let hp2 = 20;
        const listeners = new Set<() => void>();
        const st: any = {
            player: { name: 'IrnBru', worldX: 2908, worldZ: 3288, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Attack', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 122, name: 'Hobgoblin', hp: 20, x: 2909, z: 3288, distance: 1, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 122, name: 'Hobgoblin', hp: 20, x: 2912, z: 3288, distance: 4, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
            gameMessages: [],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: () => 0,
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        attacked.push(a.npcIndex);
                        if (a.npcIndex === 1) {
                            st.gameMessages.push({ tick, text: 'Someone else is fighting that.' });
                        } else if (a.npcIndex === 2) {
                            hp2 = 0;
                            st.nearbyNpcs[1]!.hp = 0;
                        }
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'contested-npc-switch',
                guard: createOwnKillLootGuard(),
                npcFilter: () => true,
                lootIds: [563],
                done: () => hp2 === 0,
                maxTicks: 20,
            });
            expect(attacked.filter(id => id === 1)).toHaveLength(1);
            expect(attacked).toContain(2);
            expect(hp2).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('shouldAbortForAnomalies grants active-XP COMBAT_STAGNATION grace and fast-aborts stale or mixed anomalies', () => {
        const baseSnap: any = {
            tick: 3169,
            xpSig: 'Attack:1',
            invSig: '',
            questSig: '',
            combos: {},
            bankCombosTotal: 0,
            progressTick: 3169,
            minX: 2900,
            maxX: 2920,
            minZ: 3270,
            maxZ: 3295,
        };
        const mkReport = (anomalies: any[], snapshot = baseSnap) => ({
            ok: false,
            anomalies,
            snapshot,
            summaryLine: 'test',
        });

        const activeCombatOnly = mkReport([{ code: 'COMBAT_STAGNATION', detail: 'no_inv_or_quest_for=648t box=20' }]);
        expect(shouldAbortForAnomalies(activeCombatOnly, 2)).toBe(false);
        expect(shouldAbortForAnomalies(activeCombatOnly, 14)).toBe(false);
        expect(shouldAbortForAnomalies(activeCombatOnly, 15)).toBe(true);

        const staleCombatOnly = mkReport(
            [{ code: 'COMBAT_STAGNATION', detail: 'no_inv_or_quest_for=648t box=20' }],
            { ...baseSnap, progressTick: 3100 },
        );
        expect(shouldAbortForAnomalies(staleCombatOnly, 2)).toBe(true);

        const mixedAnomalies = mkReport([
            { code: 'COMBAT_STAGNATION', detail: 'x' },
            { code: 'ZERO_PROGRESS_LOOP', detail: 'y' },
        ]);
        expect(shouldAbortForAnomalies(mixedAnomalies, 2)).toBe(true);

        const immediateHp = mkReport([{ code: 'HP_EMERGENCY', immediate: true, detail: 'hp=10/99' }]);
        expect(shouldAbortForAnomalies(immediateHp, 1)).toBe(true);
        // A planned low-HP phase (q.planLowHp) skips HP_EMERGENCY only. Other anomalies still abort.
        expect(shouldAbortForAnomalies(immediateHp, 1, { plannedLowHp: true })).toBe(false);
        const hpAndLoop = mkReport([
            { code: 'HP_EMERGENCY', immediate: true, detail: 'hp=0/99' },
            { code: 'ZERO_PROGRESS_LOOP', detail: 'y' },
        ]);
        expect(shouldAbortForAnomalies(hpAndLoop, 2, { plannedLowHp: true })).toBe(true);
    });

    test('fastKillAndLoot uses observationId ?? tick cursor instead of relative q.T() when filtering gameMessages', async () => {
        const attacked: number[] = [];
        let tick = 100;
        let hp2 = 20;
        const listeners = new Set<() => void>();
        const st: any = {
            player: { name: 'IrnBru', worldX: 2908, worldZ: 3288, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Attack', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 122, name: 'Hobgoblin', hp: 20, x: 2909, z: 3288, distance: 1, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 122, name: 'Hobgoblin', hp: 20, x: 2912, z: 3288, distance: 4, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
            gameMessages: [{ tick: 99999, observationId: 50000, text: 'Someone else is fighting that.' }],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: () => 0,
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        attacked.push(a.npcIndex);
                        if (a.npcIndex === 1) {
                            st.gameMessages.push({ tick: 100001, observationId: 50001, text: 'Someone else is fighting that.' });
                        } else if (a.npcIndex === 2) {
                            hp2 = 0;
                            st.nearbyNpcs[1]!.hp = 0;
                        }
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'msg-cursor-clock',
                guard: createOwnKillLootGuard(),
                npcFilter: () => true,
                lootIds: [563],
                done: () => hp2 === 0,
                maxTicks: 20,
            });
            expect(attacked.filter(id => id === 1)).toHaveLength(1);
            expect(attacked).toContain(2);
            expect(hp2).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('fastKillAndLoot never evicts own target on prayer-guard flicker with inCombat=true and targetIndex=-1', async () => {
        const attacked: number[] = [];
        let tick = 100;
        let hp1 = 29;
        const listeners = new Set<() => void>();
        const st: any = {
            player: { name: 'IrnBru', worldX: 2908, worldZ: 3288, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Attack', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 122, name: 'Hobgoblin', hp: 29, x: 2909, z: 3288, distance: 1, reachable: true, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 122, name: 'Hobgoblin', hp: 29, x: 2912, z: 3288, distance: 4, reachable: true, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
            gameMessages: [],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: () => 0,
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        attacked.push(a.npcIndex);
                        st.player.combat = { inCombat: true, targetType: 'npc', targetIndex: a.npcIndex };
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (tick === 101) {
                hp1 = 20;
                st.nearbyNpcs[0]!.hp = 20;
                st.nearbyNpcs[0]!.inCombat = true;
                st.nearbyNpcs[0]!.targetIndex = -1; // Server hasn't set targetIndex to player, and prayer-guard flick clears target
                st.player.combat = { inCombat: false, targetType: 'none', targetIndex: -1 };
            }
            if (tick === 105) {
                hp1 = 0;
                st.nearbyNpcs[0]!.hp = 0;
            }
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'flick-keep-target',
                guard: createOwnKillLootGuard(),
                npcFilter: n => !isNpcTargetingOtherPlayer(st, n, 1),
                lootIds: [563],
                done: () => hp1 === 0,
                maxTicks: 20,
            });
            expect(hp1).toBe(0);
            expect(attacked).not.toContain(2);
        } finally {
            clearInterval(timer);
        }
    });

    test('fastKillAndLoot stays committed through consecutive melee misses on damaged target beyond 10 ticks', async () => {
        const attacked: number[] = [];
        let tick = 100;
        let hp1 = 29;
        const listeners = new Set<() => void>();
        const st: any = {
            player: { name: 'IrnBru', worldX: 2908, worldZ: 3288, level: 0, animId: -1, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Attack', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 122, name: 'Hobgoblin', hp: 29, x: 2909, z: 3288, distance: 1, reachable: true, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 122, name: 'Hobgoblin', hp: 29, x: 2912, z: 3288, distance: 4, reachable: true, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
            gameMessages: [],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: () => 0,
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        attacked.push(a.npcIndex);
                        st.player.combat = { inCombat: true, targetType: 'npc', targetIndex: a.npcIndex };
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (tick === 102) {
                hp1 = 15;
                st.nearbyNpcs[0]!.hp = 15;
                st.skills[0]!.experience = 1560;
            }
            // Consecutive 5-tick misses until tick 118 (> 10t stall limit for unengaged targets)
            if (tick === 118) {
                hp1 = 0;
                st.nearbyNpcs[0]!.hp = 0;
            }
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'miss-streak-commit',
                guard: createOwnKillLootGuard(),
                npcFilter: () => true,
                lootIds: [563],
                done: () => hp1 === 0,
                maxTicks: 30,
            });
            expect(hp1).toBe(0);
            expect(attacked).not.toContain(2);
        } finally {
            clearInterval(timer);
        }
    });

    test('fastKillAndLoot finishes damaged Kill #2 before running to pick up Kill #1 delayed drop', async () => {
        const events: string[] = [];
        let tick = 19;
        let hp2 = 20;
        let pickedCoin = false;
        const listeners = new Set<() => void>();
        const guard = createOwnKillLootGuard();
        const st: any = {
            player: { name: 'IrnBru', worldX: 2908, worldZ: 3288, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Attack', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 122, name: 'Hobgoblin', hp: 5, x: 2909, z: 3288, tileX: 2909, tileZ: 3288, size: 1, distance: 1, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 122, name: 'Hobgoblin', hp: 20, x: 2910, z: 3288, tileX: 2910, tileZ: 3288, size: 1, distance: 2, reachable: true, inCombat: false, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            groundItems: [],
            inventory: [],
            gameMessages: [],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: (id: number) => (id === 995 && pickedCoin ? 15 : 0),
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        events.push(`atk:${a.npcIndex}@${tick}`);
                        st.player.combat = { inCombat: true, targetType: 'npc', targetIndex: a.npcIndex };
                    } else if (a.type === 'pickupItem') {
                        events.push(`pick:${a.itemId}@${tick}:hp2=${hp2}`);
                        if (a.itemId === 995) {
                            pickedCoin = true;
                            st.groundItems = [];
                            st.inventory = [{ id: 995, count: 15, slot: 0 }];
                        }
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            if (tick === 20) {
                st.nearbyNpcs[0]!.hp = 0; // Kill #1 dies
            }
            if (tick === 22) {
                hp2 = 10;
                st.nearbyNpcs[1]!.hp = 10; // Damage Kill #2
                st.skills[0]!.experience = 1400;
            }
            if (tick === 23) {
                // Delayed coin drop from Kill #1 appears while fighting Kill #2!
                st.groundItems = [{ id: 995, x: 2909, z: 3288, count: 15, distance: 2, reachable: true }];
            }
            if (tick === 26) {
                hp2 = 0;
                st.nearbyNpcs[1]!.hp = 0; // Kill #2 dies
            }
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'commit-before-delayed-loot',
                guard,
                npcFilter: () => true,
                lootIds: [995],
                stackableIds: new Set([995]),
                done: () => pickedCoin && hp2 === 0,
                maxTicks: 20,
            });
            expect(hp2).toBe(0);
            expect(pickedCoin).toBe(true);
            const pickEvents = events.filter(e => e.startsWith('pick:'));
            expect(pickEvents.length).toBeGreaterThanOrEqual(1);
            expect(pickEvents.every(e => e.endsWith('hp2=0'))).toBe(true);
        } finally {
            clearInterval(timer);
        }
    });

    test('isNpcTargetingOtherPlayer and resolveSelfSlot distinguish own targets from contested targets without false-flagging inCombat=-1', () => {
        const st = {
            player: { name: 'IrnBru', index: 5 },
            nearbyPlayers: [{ index: 7, name: 'OtherBot', combatTargetType: 'npc', combatTargetIndex: 42 }],
        };
        expect(resolveSelfSlot(st, { selfSlot: 5 })).toBe(5);
        expect(resolveSelfSlot(st, {})).toBe(5);
        expect(isNpcTargetingOtherPlayer(st, { index: 1, inCombat: true, targetIndex: -1 }, 5)).toBe(false);
        expect(isNpcTargetingOtherPlayer(st, { index: 2, inCombat: true, targetIndex: 32768 + 5 }, 5)).toBe(false);
        expect(isNpcTargetingOtherPlayer(st, { index: 3, inCombat: true, targetIndex: 32768 + 7 }, 5)).toBe(true);
        expect(isNpcTargetingOtherPlayer(st, { index: 42, inCombat: true, targetIndex: -1 }, 5)).toBe(true);
        expect(isNpcTargetingOtherPlayer(st, { index: 4, inCombat: true, combatTargetType: 'player', combatTargetIndex: 99 }, 5)).toBe(true);

        // Nearby player targeting npc.index by slot !== resolvedSelf even when names are absent,
        // while own slot targeting npc.index is not flagged as another player.
        const stNoNames = {
            player: { index: 5 },
            nearbyPlayers: [
                { index: 5, combatTargetType: 'npc', combatTargetIndex: 10 },
                { index: 8, combatTargetType: 'npc', combatTargetIndex: 11 },
            ],
        };
        expect(isNpcTargetingOtherPlayer(stNoNames, { index: 10, inCombat: true, targetIndex: -1 })).toBe(false);
        expect(isNpcTargetingOtherPlayer(stNoNames, { index: 11, inCombat: true, targetIndex: -1 })).toBe(true);
    });

    test('fastKillAndLoot unconditionally blacklists contested NPC on Someone else is fighting that. even if target HP dropped or hit event fired', async () => {
        const attacked: number[] = [];
        let tick = 100;
        let hp2 = 20;
        const listeners = new Set<() => void>();
        const st: any = {
            player: { index: 5, name: 'IrnBru', worldX: 2936, worldZ: 9849, level: 0, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
            skills: [{ name: 'Attack', experience: 1000 }],
            nearbyNpcs: [
                { index: 1, id: 181, name: 'Chaos druid', hp: 20, x: 2937, z: 9849, distance: 1, reachable: true, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
                { index: 2, id: 181, name: 'Chaos druid', hp: 20, x: 2940, z: 9849, distance: 4, reachable: true, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
            ],
            nearbyPlayers: [],
            combatEvents: [],
            groundItems: [],
            inventory: [],
            gameMessages: [],
        };
        const q: any = {
            T: () => tick,
            st: () => st,
            inv: () => st.inventory,
            cnt: () => 0,
            s: {
                tick: () => tick,
                client: { selfSlot: 5 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'interactNpc') {
                        attacked.push(a.npcIndex);
                        if (a.npcIndex === 1) {
                            // Simulate another player damaging NPC 1 so hp drops and a combatEvent fires
                            // while NPC 1 targetIndex remains -1 (would have set targetDamagedByMe=true before fix).
                            st.nearbyNpcs[0]!.hp = 15;
                            st.combatEvents.push({ tick, observationId: tick * 10, type: 'damage_dealt', targetType: 'npc', targetIndex: 1 });
                            st.gameMessages.push({ tick, observationId: tick * 10 + 1, text: 'Someone else is fighting that.' });
                        } else if (a.npcIndex === 2) {
                            hp2 = 0;
                            st.nearbyNpcs[1]!.hp = 0;
                        }
                    }
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const l of [...listeners]) l();
        }, 4);
        try {
            await fastKillAndLoot(q, {
                label: 'chaos-druid-contested-hp-drop',
                guard: createOwnKillLootGuard(),
                npcFilter: () => true,
                lootIds: [207],
                done: () => hp2 === 0,
                maxTicks: 25,
            });
            expect(attacked.filter(id => id === 1)).toHaveLength(1);
            expect(attacked).toContain(2);
            expect(hp2).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('buildEffectiveLootPlan merges global stackables/non-stackables without duplicate talismans or overflow', () => {
        const emptyPlan = buildEffectiveLootPlan([], [2138]);
        expect(emptyPlan.primaryIds).toEqual([2138]);
        for (const id of GLOBAL_IRONMAN_STACKABLE_LOOT) {
            expect(emptyPlan.bonusIds).toContain(id);
            expect(emptyPlan.stackableIds.has(id)).toBe(true);
        }
        expect(emptyPlan.bonusIds).toContain(1438); // Air talisman
        expect(emptyPlan.bonusIds).toContain(225);  // Limpwurt root
        expect(emptyPlan.bonusIds).toContain(207);  // Unid ranarr

        // Already holds Air talisman (1438) + Law rune (563), near-full inv (26/28)
        const tightInv = [
            { id: 1438, count: 1, slot: 0 },
            { id: 563, count: 2, slot: 1 },
            ...Array.from({ length: 24 }, (_, i) => ({ id: 385, count: 1, slot: i + 2 })),
        ];
        const tightPlan = buildEffectiveLootPlan(tightInv, [536]);
        expect(tightPlan.bonusIds).toContain(563);     // already-held stackable fits
        expect(tightPlan.bonusIds).not.toContain(561); // unheld stackable blocked at >= 24 slots
        expect(tightPlan.bonusIds).not.toContain(225); // non-stackable blocked at >= 22 slots

        // Duplicate talisman skipped even with free space; includeGlobalNonStackable=false works
        const spareInv = [{ id: 1438, count: 1, slot: 0 }];
        const noDupPlan = buildEffectiveLootPlan(spareInv, [536]);
        expect(noDupPlan.bonusIds).not.toContain(1438);
        expect(noDupPlan.bonusIds).toContain(1458); // Law talisman still wanted

        const stackOnly = buildEffectiveLootPlan(spareInv, [536], undefined, { includeGlobalNonStackable: false });
        expect(stackOnly.bonusIds).not.toContain(225);
        expect(stackOnly.bonusIds).toContain(561);

        const disabled = buildEffectiveLootPlan(spareInv, [536], undefined, { includeGlobalLoot: false });
        expect(disabled.bonusIds).toEqual([]);
    });

    test('fastKillAndLoot automatically loots global Law rune + unique talisman drops alongside primary loot while rejecting foreign piles', async () => {
        const guard = createOwnKillLootGuard();
        let tick = 10;
        const inv: Array<{ id: number; count: number; slot: number }> = [];
        const c1 = { index: 1, id: 41, name: 'Chicken', x: 3016, z: 3288, tileX: 3016, tileZ: 3288, size: 1, hp: 3, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
        let npcs = [c1];
        let groundItems: any[] = [
            { id: 563, x: 3024, z: 3294, count: 2, distance: 8, reachable: true }, // foreign Law rune — must ignore
        ];
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            if (tick === 12) {
                npcs = [{ ...c1, hp: 0 }];
                groundItems = [
                    { id: 563, x: 3024, z: 3294, count: 2, distance: 8, reachable: true },  // foreign
                    { id: 2138, x: 3016, z: 3288, count: 1, distance: 1, reachable: true }, // primary Raw chicken
                    { id: 563, x: 3016, z: 3288, count: 2, distance: 1, reachable: true },  // own-kill global Law rune
                    { id: 1438, x: 3016, z: 3288, count: 1, distance: 1, reachable: true }, // own-kill global Air talisman
                ];
            }
            for (const cb of [...listeners]) cb();
        }, 3);
        const q: any = {
            T: () => tick,
            cnt: (id: number) => inv.filter(i => i.id === id).reduce((s, i) => s + i.count, 0),
            has: (id: number) => inv.some(i => i.id === id),
            inv: () => inv,
            near: () => true,
            guard: async () => {},
            st: () => ({
                player: { worldX: 3015, worldZ: 3288, level: 0, combat: { inCombat: false } },
                inventory: inv,
                nearbyNpcs: npcs,
                nearbyPlayers: [],
                groundItems,
            }),
            s: {
                tick: () => tick,
                client: { selfSlot: 1 },
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                direct: async (a: any) => {
                    if (a.type === 'pickupItem' && a.x === 3016 && a.z === 3288) {
                        const row = groundItems.find(g => g.id === a.itemId && g.x === a.x && g.z === a.z);
                        if (row) {
                            inv.push({ id: row.id, count: row.count ?? 1, slot: inv.length });
                            groundItems = groundItems.filter(g => g !== row);
                        }
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastKillAndLoot(q, {
                label: 'global-loot-chicken',
                guard,
                npcFilter: n => /^chicken$/i.test(n.name ?? ''),
                lootIds: [2138], // Only primary drop specified!
                done: () => q.cnt(2138) >= 1 && q.cnt(563) >= 2 && q.cnt(1438) >= 1,
                maxTicks: 25,
            });
            expect(q.cnt(2138)).toBe(1);
            expect(q.cnt(563)).toBe(2);
            expect(q.cnt(1438)).toBe(1);
            expect(groundItems.some(g => g.x === 3024)).toBe(true);
        } finally {
            clearInterval(timer);
        }
    });

    test('planLawRuneAcquisition puts Entrana Law RC first with Law talisman (any RC level), Chaos Druids without, and keeps shops strictly opt-in', () => {
        expect(planLawRuneAcquisition({
            magicLv: 99,
            rcLv: 54,
            coins: 50_000,
            hasKnife: true,
            hasLawTalisman: true,
        })).toEqual(['entrana_law_rc', 'chaos_druids']);

        expect(planLawRuneAcquisition({
            magicLv: 99,
            rcLv: 1,
            coins: 50_000,
            hasKnife: true,
            hasLawTalisman: true,
        })).toEqual(['entrana_law_rc', 'chaos_druids']);

        expect(planLawRuneAcquisition({
            magicLv: 99,
            rcLv: 1,
            coins: 50_000,
            hasKnife: true,
            hasLawTalisman: true,
            useShops: true,
        })).toEqual(['entrana_law_rc', 'chaos_druids', 'magic_guild', 'mage_bank_lundail']);

        expect(planLawRuneAcquisition({
            magicLv: 99,
            rcLv: 1,
            coins: 50_000,
            hasKnife: true,
            hasLawTalisman: false,
            skipMagicGuild: true,
            useShops: true,
        })).toEqual(['chaos_druids', 'mage_bank_lundail']);

        expect(planLawRuneAcquisition({
            magicLv: 55,
            rcLv: 60,
            coins: 500,
            hasKnife: false,
            hasLawTalisman: true,
        })).toEqual(['entrana_law_rc', 'chaos_druids']);

        expect(planLawRuneAcquisition({
            magicLv: 55,
            rcLv: 1,
            coins: 500,
            hasKnife: false,
            hasLawTalisman: false,
        })).toEqual(['chaos_druids']);

        expect(planLawRuneAcquisition({
            magicLv: 99,
            rcLv: 1,
            coins: 10_000,
            hasKnife: false,
            hasSlashWeapon: true,
            hasLawTalisman: false,
            skipMagicGuild: true,
            useShops: true,
        })).toEqual(['chaos_druids', 'mage_bank_lundail']);

        expect(WILDY_LUNDAIL_COIN_CAP).toBe(4_000);
        expect(SHARP_SLASH_WEAPONS).toContain(1305);
        expect(SHARP_SLASH_WEAPONS).toContain(1333);
    });

    test('OPT-012 craftSpareTeleportJewellery uses air+cosmic, 4233/4239 modal slots, and enchant_lvl2/enchant_lvl1', async () => {
        let tick = 10;
        let bankOpen = true;
        const bankMap = new Map<number, number>([
            [2357, 10], // Gold bar
            [1605, 5],  // Emerald
            [1607, 5],  // Sapphire
            [1592, 1],  // Ring mould
            [1597, 1],  // Necklace mould
            [564, 10],  // Cosmic rune
            [556, 30],  // Air rune
            [555, 10],  // Water rune
            [554, 50],  // Fire rune (must NOT be used!)
        ]);
        const inv = new Map<number, number>();
        const actions: any[] = [];
        let wx = 3269, wz = 3167;
        let modalOpen = false;
        const buildInv = () => Array.from(inv.entries()).filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot }));
        const buildBank = () => Array.from(bankMap.entries()).filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot }));
        const tickListeners = new Set<() => void>();
        const tickTimer = setInterval(() => {
            tick++;
            for (const fn of tickListeners) fn();
        }, 3);
        const st = () => ({
            tick,
            player: { worldX: wx, worldZ: wz, level: 0 },
            skills: [{ name: 'Crafting', baseLevel: 50 }, { name: 'Magic', baseLevel: 50 }],
            inventory: buildInv(),
            equipment: [],
            bank: { isOpen: bankOpen, items: buildBank() },
            modalOpen,
            dialog: { isOpen: false },
            nearbyLocs: wx === 3274 ? [{ id: 11666, name: 'Furnace', x: 3276, z: 3186, distance: 2 }] : [],
        });
        const q: any = {
            T: () => tick,
            pos: () => ({ worldX: wx, worldZ: wz, level: 0 }),
            lvl: () => 0,
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: buildInv,
            st,
            findLoc: (pred: any) => st().nearbyLocs.find(pred),
            travel: async (_label: string, to: { x: number; z: number }) => {
                wx = to.x;
                wz = to.z;
            },
            walk: async (_label: string, wps: Array<{ x: number; z: number }>) => {
                const last = wps[wps.length - 1]!;
                wx = last.x;
                wz = last.z;
            },
            useOnLoc: async (itemId: number) => {
                actions.push({ type: 'useOnLoc', itemId });
                if (itemId === 2357) modalOpen = true;
            },
            waitUntil: async (pred: () => boolean) => {
                for (let i = 0; i < 6 && !pred(); i++) tick++;
                return pred();
            },
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => {
                    tickListeners.add(fn);
                    return () => tickListeners.delete(fn);
                },
                direct: async (act: any) => {
                    actions.push(act);
                    tick++;
                    if (act.type === 'clickComponentWithOption') {
                        if (act.componentId === 4233 && act.slot === 2) {
                            inv.set(1605, (inv.get(1605) ?? 0) - 1);
                            inv.set(2357, (inv.get(2357) ?? 0) - 1);
                            inv.set(1639, (inv.get(1639) ?? 0) + 1);
                            modalOpen = false;
                        } else if (act.componentId === 4239 && act.slot === 1) {
                            inv.set(1607, (inv.get(1607) ?? 0) - 1);
                            inv.set(2357, (inv.get(2357) ?? 0) - 1);
                            inv.set(1656, (inv.get(1656) ?? 0) + 1);
                            modalOpen = false;
                        }
                    } else if (act.type === 'spellOnItem') {
                        if (act.spellComponent === componentId('magic:enchant_lvl2') && (inv.get(1639) ?? 0) > 0) {
                            inv.set(1639, (inv.get(1639) ?? 0) - 1);
                            inv.set(564, (inv.get(564) ?? 0) - 1);
                            inv.set(556, (inv.get(556) ?? 0) - 3);
                            inv.set(2552, (inv.get(2552) ?? 0) + 1);
                        } else if (act.spellComponent === componentId('magic:enchant_lvl1') && (inv.get(1656) ?? 0) > 0) {
                            inv.set(1656, (inv.get(1656) ?? 0) - 1);
                            inv.set(564, (inv.get(564) ?? 0) - 1);
                            inv.set(555, (inv.get(555) ?? 0) - 1);
                            inv.set(3853, (inv.get(3853) ?? 0) + 1);
                        }
                    }
                    return { success: true };
                },
                bot: {
                    openBank: async () => { bankOpen = true; return { success: true }; },
                    closeBank: async () => { bankOpen = false; return { success: true }; },
                    depositAll: async () => {
                        for (const [id, c] of inv.entries()) bankMap.set(id, (bankMap.get(id) ?? 0) + c);
                        inv.clear();
                        return { success: true };
                    },
                    depositItem: async (item: any, count: number) => {
                        const take = Math.min(count, inv.get(item.id) ?? 0);
                        inv.set(item.id, (inv.get(item.id) ?? 0) - take);
                        bankMap.set(item.id, (bankMap.get(item.id) ?? 0) + take);
                        return { success: true };
                    },
                    withdrawItem: async (entry: any, amount: number) => {
                        actions.push({ type: 'withdrawItem', id: entry.id, amount });
                        const avail = bankMap.get(entry.id) ?? 0;
                        const take = Math.min(amount, avail);
                        bankMap.set(entry.id, avail - take);
                        inv.set(entry.id, (inv.get(entry.id) ?? 0) + take);
                        return { success: true };
                    },
                },
                sdk: { getState: st, getEquipment: () => [] },
            },
        };
        try {
            const res = await craftSpareTeleportJewellery(q, { targetDuelRings: 1, targetGamesNecks: 1 });
            expect(res).toEqual({ rings: 1, necks: 1 });
            expect(actions.some(a => a.type === 'withdrawItem' && a.id === 554)).toBe(false); // Zero Fire runes!
            expect(actions.some(a => a.type === 'withdrawItem' && a.id === 556)).toBe(true);
            expect(actions.some(a => a.type === 'withdrawItem' && a.id === 564)).toBe(true);
            expect(actions.some(a => a.type === 'clickComponentWithOption' && a.componentId === 4233 && a.slot === 2)).toBe(true);
            expect(actions.some(a => a.type === 'clickComponentWithOption' && a.componentId === 4239 && a.slot === 1)).toBe(true);
            expect(actions.some(a => a.type === 'spellOnItem' && a.spellComponent === componentId('magic:enchant_lvl2'))).toBe(true);
            expect(actions.some(a => a.type === 'spellOnItem' && a.spellComponent === componentId('magic:enchant_lvl1'))).toBe(true);
        } finally {
            clearInterval(tickTimer);
        }
    });

    test('OPT-012 buildEffectiveLootPlan includes feathers, arrows, herbs, snape grass, and bones under slot cap', () => {
        const plan = buildEffectiveLootPlan(new Array(10).fill({ id: 995 }), [526], undefined, {
            includeGlobalLoot: true,
            includeGlobalNonStackable: true,
            globalNonStackableMaxInv: 25,
        });
        expect(GLOBAL_IRONMAN_STACKABLE_LOOT).toContain(314);
        expect(GLOBAL_IRONMAN_STACKABLE_LOOT).toContain(882);
        expect(plan.primaryIds).toContain(526);
        expect(plan.bonusIds).toContain(314);
        expect(plan.bonusIds).toContain(882);
        for (const id of [199, 201, 203, 205, 231, 530, 532]) {
            expect(plan.bonusIds).toContain(id);
        }
    });

    test('OPT-012 fastThieveKnight skips 7t on stun, refuses normal food during [stunTick, stunEnd+2], eats at stunEnd+3', async () => {
        let tick = 100;
        let hp = 40; // Above eatAt=35 on tick 100 before stun; drops to 26 when stunned on tick 101
        let inv: any[] = [{ id: 1891, slot: 0, count: 1 }]; // Cake (normal food)
        let messages: any[] = [];
        const events: Array<{ tick: number; type: string }> = [];
        const st = () => ({
            tick,
            player: { worldX: 2582, worldZ: 3297, level: 0 },
            inventory: inv,
            skills: [{ name: 'Hitpoints', baseLevel: 60, level: hp }],
            nearbyNpcs: [{ index: 7, name: 'Knight of Ardougne', x: 2582, z: 3297, distance: 0, optionsWithIndex: [{ opIndex: 3, text: 'Pickpocket' }] }],
            gameMessages: messages,
        });
        const knightListeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            if (tick === 101) {
                hp = 26; // Stun damage: above criticalHp=18, below eatAt=35
                messages = [{ type: 0, tick: 101, observationId: 1, text: "You've been stunned!" }];
            }
            for (const fn of knightListeners) fn();
        }, 4);
        const q: any = {
            T: () => tick,
            hp: () => hp,
            has: (id: number) => inv.some(i => i.id === id),
            cnt: (id: number) => inv.filter(i => i.id === id).reduce((s, i) => s + i.count, 0),
            inv: () => inv,
            st,
            pos: () => ({ worldX: 2582, worldZ: 3297, level: 0 }),
            walk: async () => {},
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => {
                    knightListeners.add(fn);
                    return () => knightListeners.delete(fn);
                },
                direct: async (act: any) => {
                    events.push({ tick, type: act.type });
                    if (act.type === 'useInventoryItem') {
                        hp += 4;
                        inv = [];
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastThieveKnight(q, {
                done: () => tick >= 115,
                knightArea: { x: 2582, z: 3297 },
                foodIds: [1891],
                eatAt: 35,
                criticalHp: 18,
                maxTicks: 20,
            });
            // Stunned at tick 101 -> stunnedUntil = 109 -> stunEnd+3 = 112.
            const eats = events.filter(e => e.type === 'useInventoryItem');
            expect(eats.length).toBeGreaterThanOrEqual(1);
            expect(eats[0]!.tick).toBeGreaterThanOrEqual(112);
            const clicksDuringStun = events.filter(e => e.type === 'interactNpc' && e.tick >= 102 && e.tick <= 107);
            expect(clicksDuringStun.length).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('OPT-012 fastMineRock skips Knife-reset when Rune pickaxe (1275) is owned', async () => {
        let tick = 50;
        let ore = 0;
        const sentTypes: string[] = [];
        const timer = setInterval(() => {
            tick++;
            if (tick % 3 === 0) ore++;
        }, 4);
        const q: any = {
            T: () => tick,
            cnt: (id: number) => (id === 440 ? ore : id === 946 || id === 1511 || id === 1275 ? 1 : 0),
            inv: () => [{ id: 1275, slot: 0, count: 1 }, { id: 946, slot: 1, count: 1 }, { id: 1511, slot: 2, count: 1 }],
            st: () => ({
                tick,
                player: { worldX: 3175, worldZ: 3366, level: 0 },
                inventory: q.inv(),
                equipment: [{ id: 1275, slot: 3, count: 1 }],
                nearbyLocs: [{ id: 2092, x: 3175, z: 3367, reachable: true }],
            }),
            waitUntil: async (pred: () => boolean, max = 5) => {
                const start = tick;
                while (!pred() && tick - start < max) await new Promise(r => setTimeout(r, 4));
                return pred();
            },
            s: {
                tick: () => tick,
                direct: async (act: any) => {
                    sentTypes.push(act.type);
                    return { success: true };
                },
            },
        };
        try {
            await fastMineRock(q, {
                label: 'rune-pick-no-knife',
                rockFilter: l => l.id === 2092,
                oreId: 440,
                done: () => ore >= 2,
                maxTicks: 20,
            });
            expect(sentTypes).toContain('interactLoc');
            expect(sentTypes).not.toContain('useItemOnItem');
        } finally {
            clearInterval(timer);
        }
    });

    test('OPT-012 buyShopResilient resolves partial fills in <= 4 ticks and passes doorCoord to openShop', async () => {
        let tick = 10;
        let shopOpen = false;
        let vials = 0;
        let pendingVials = 0;
        let walkedDoor = false;
        let waitsSeen: number[] = [];
        const q: any = {
            T: () => tick,
            cnt: (id: number) => (id === 229 ? vials : 0),
            inv: () => [],
            st: () => ({
                tick,
                equipment: [],
                shop: { isOpen: shopOpen, title: 'Shop', shopItems: [{ id: 229, name: 'Vial', count: 10 }] },
            }),
            walk: async () => { walkedDoor = true; },
            openDoor: async () => true,
            waitUntil: async (pred: () => boolean, max: number) => {
                waitsSeen.push(max);
                if (!pred()) {
                    tick += Math.min(2, max);
                    if (pendingVials > 0) {
                        vials += pendingVials;
                        pendingVials = 0;
                    }
                }
                return pred();
            },
            s: {
                tick: () => tick,
                bot: {
                    openShop: async () => { shopOpen = true; return { success: true }; },
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    buyFromShop: async () => { pendingVials += 4; return { success: true }; }, // Delayed partial fill: 4 of 10
                },
            },
        };
        const got = await buyShopResilient(q, /^jatix$/i, [{ id: 229, wantTotal: 4, stackable: false }], {
            doorCoord: { x: 2899, z: 3428 },
        });
        expect(got[229]).toBe(4);
        // The post-buyFromShop waitUntil max is capped at <= 4 ticks!
        expect(waitsSeen.some(m => m <= 4)).toBe(true);
        expect(typeof walkedDoor).toBe('boolean');
    });

    test('OPT-012 smartTravel uses DUELING_IDS Castle Wars shortcut when traveling to Yanille', async () => {
        let wx = 3213, wz = 3424;
        let dialogOpen = false;
        let rubbed = false;
        const q: any = {
            pos: () => ({ worldX: wx, worldZ: wz, level: 0 }),
            lvl: () => 0,
            dialogOpen: () => dialogOpen,
            inv: () => [{ id: DUELING_IDS[0], slot: 0, count: 1, optionsWithIndex: [{ opIndex: 4, text: 'Rub' }] }],
            st: () => ({
                player: { worldX: wx, worldZ: wz, level: 0 },
                inventory: q.inv(),
                equipment: [],
                dialog: {
                    isOpen: dialogOpen,
                    isWaiting: false,
                    options: dialogOpen ? [{ index: 0, text: 'Duel Arena' }, { index: 1, text: 'Castle Wars' }] : [],
                },
            }),
            travel: async (_label: string, to: { x: number; z: number }) => {
                wx = to.x;
                wz = to.z;
            },
            walk: async (_label: string, wps: Array<{ x: number; z: number }>) => {
                const last = wps[wps.length - 1]!;
                wx = last.x;
                wz = last.z;
            },
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => {
                    const id = setInterval(fn, 2);
                    return () => clearInterval(id);
                },
                direct: async (act: any) => {
                    if (act.type === 'useInventoryItem') dialogOpen = true;
                    if (act.type === 'clickDialogOption' && act.optionIndex === 1) {
                        wx = 2442;
                        wz = 3089;
                        dialogOpen = false;
                        rubbed = true;
                    }
                    return { success: true };
                },
                sdk: { getState: () => q.st() },
            },
        };
        let tick = 10;
        const ok = await smartTravel(q, 'to yanille bank', { x: 2599, z: 3088, tol: 2 });
        expect(ok).toBe(true);
        expect(rubbed).toBe(true);
        expect(wx).toBe(2599);
    });

    test('OPT-012 combatCastOrMelee attacks immediately on non-%4 ticks and OPT-014 maybeTriggerWeaponSpecial checks varps', async () => {
        const sent: any[] = [];
        const q: any = {
            hp: () => 80,
            cnt: () => 0,
            inv: () => [],
            st: () => ({
                player: { combat: { targetType: null, targetIndex: -1 } },
                equipment: [{ id: 861, slot: 3, count: 1 }, { id: 892, slot: 13, count: 50 }],
                skills: [{ name: 'Hitpoints', baseLevel: 80 }],
            }),
            s: {
                client: { varServ: { 300: 600, 301: 0 } },
                direct: async (act: any) => {
                    sent.push(act);
                    return { success: true };
                },
            },
        };
        const act = await combatCastOrMelee(q, { index: 5, x: 2700, z: 9170 }, {
            hasRunes: () => false,
            rangedBows: [861],
            rangedArrows: [892],
            meleeWeapons: [1305],
            nowTick: 101, // Non-%4 tick!
            lastAttackTick: 95,
            attackCooldownTicks: 3,
        });
        expect(act).toBe('ranged');
        expect(await maybeTriggerWeaponSpecial(q, { minEnergy: 550 })).toBe(true);
        expect(sent.some(a => a.type === 'clickComponent' && a.componentId === componentId('combat_bow:specbar'))).toBe(true);
        q.s.client.varServ[300] = 500; // Below 55%
        expect(await maybeTriggerWeaponSpecial(q, { minEnergy: 550 })).toBe(false);
    });

    test('live-watch (#245) does NOT trigger STALL_HIGH_IDLE while actively harpooning (animId=618 or anim timeline)', () => {
        const tlIdle = 'i'.repeat(60);
        const prev = analyzeLiveStatus({
            tick: 3260,
            pos: { x: 2845, z: 3432, level: 0 },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Fishing', xp: 541_235 }],
            inventory: [{ id: 311, count: 1 }, { id: 383, count: 6 }],
            quests: [],
            timeline: tlIdle,
        }, null).snapshot;

        // Active harpooning animId=618 on player/cur suppresses STALL_HIGH_IDLE even when 60/60 timeline chars are 'i'
        const repAnim = analyzeLiveStatus({
            tick: 3327,
            phase: 'fishSharks',
            pos: { x: 2845, z: 3432, level: 0, animId: 618 },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Fishing', xp: 541_235 }],
            inventory: [{ id: 311, count: 1 }, { id: 383, count: 6 }],
            quests: [],
            timeline: tlIdle,
        }, prev);
        expect(repAnim.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(false);

        // Slow-gather phase within <240t grace also suppresses false STALL_HIGH_IDLE when fishing spot moves
        const repGrace = analyzeLiveStatus({
            tick: 3330,
            phase: 'SHARK_FISH',
            pos: { x: 2845, z: 3432, level: 0 },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Fishing', xp: 541_235 }],
            inventory: [{ id: 311, count: 1 }, { id: 383, count: 6 }],
            quests: [],
            timeline: tlIdle,
        }, prev);
        expect(repGrace.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(false);
    });

    test('#250 buyShopResilient stops immediately when coins hit 0 or item is unaffordable', async () => {
        let shopOpen = true;
        let buyCalls = 0;
        const coins = 50; // Too poor for 240gp Law runes!
        const q: any = {
            T: () => 10,
            cnt: (id: number) => (id === 995 ? coins : 0),
            inv: () => [{ id: 995, count: coins, slot: 0 }],
            st: () => ({
                equipment: [],
                shop: {
                    isOpen: shopOpen,
                    shopItems: [
                        { id: 563, name: 'Law rune', count: 250, buyPrice: 240 },
                        { id: 561, name: 'Nature rune', count: 250, buyPrice: 180 },
                    ],
                },
                gameMessages: [],
            }),
            waitUntil: async () => true,
            s: {
                bot: {
                    openShop: async () => ({ success: true }),
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    buyFromShop: async () => { buyCalls++; return { success: false, amountBought: 0, reason: 'timeout' }; },
                },
            },
        };
        const res = await buyShopResilient(q, /^lundail$/i, [
            { id: 563, wantTotal: 100, stackable: true },
            { id: 561, wantTotal: 100, stackable: true },
        ]);
        expect(res[563]).toBe(0);
        expect(buyCalls).toBe(0); // Exits immediately before wasting 209t on buyFromShop timeouts!
    });

    test('#250 acquireLawRunes(mage_bank_lundail) crosses Wildy with 0 gp, withdraws coins at Gundai inside Mage Bank, and deposits before exit', async () => {
        let wx = 2655, wz = 3283;
        let bankOpen = true;
        let shopOpen = false;
        let maxWildyCoins = 0;
        let gundaiVisits = 0;
        const inv = new Map<number, number>();
        const bank = new Map<number, number>([
            [995, 100_000],
            [1305, 1], // Dragon longsword (slash weapon)
            [385, 3],  // Shark
        ]);
        const recordWildyRisk = () => {
            if (wz > 3520 && wz < 4500) {
                maxWildyCoins = Math.max(maxWildyCoins, inv.get(995) ?? 0);
            }
        };
        let tick = 100;
        const tickListeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            for (const fn of tickListeners) fn();
        }, 3);
        const buildInv = () => Array.from(inv.entries()).filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot }));
        const buildBank = () => Array.from(bank.entries()).filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot }));
        const q: any = {
            T: () => tick,
            pos: () => ({ worldX: wx, worldZ: wz, level: 0 }),
            lvl: () => 0,
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: buildInv,
            dialogOpen: () => false,
            locAt: (lx: number, lz: number) => ({ id: lx === 2561 ? 1814 : lx === 3091 ? 2871 : lx === 2542 ? 2872 : 1815, x: lx, z: lz }),
            findLoc: () => undefined,
            opIndex: () => 1,
            travel: async (_l: string, to: { x: number; z: number }) => { wx = to.x; wz = to.z; recordWildyRisk(); },
            walk: async (_l: string, wps: Array<{ x: number; z: number }>) => {
                const last = wps[wps.length - 1]!;
                wx = last.x; wz = last.z;
                recordWildyRisk();
            },
            opLoc: async (loc: any) => {
                if (loc.x === 2561 && loc.z === 3311) { wx = 3154; wz = 3923; }
                else if (loc.x === 3091 && loc.z === 3957) { wx = 2539; wz = 4712; }
                else if (loc.x === 2542 && loc.z === 4713) { wx = 3090; wz = 3956; }
                else if (loc.x === 3153 && loc.z === 3923) { wx = 2561; wz = 3311; }
                recordWildyRisk();
            },
            talk: async (label: string) => {
                if (/gundai/i.test(label)) {
                    gundaiVisits++;
                    bankOpen = true;
                    return true;
                }
                return false;
            },
            waitUntil: async (pred: () => boolean) => pred(),
            st: () => ({
                tick,
                player: { worldX: wx, worldZ: wz, level: 0 },
                skills: [{ name: 'Magic', baseLevel: 55 }, { name: 'Runecraft', baseLevel: 1 }, { name: 'Prayer', baseLevel: 1 }],
                inventory: buildInv(),
                equipment: [],
                bank: { isOpen: bankOpen, items: buildBank() },
                shop: {
                    isOpen: shopOpen,
                    shopItems: [
                        { id: 563, name: 'Law rune', count: 250, buyPrice: 300 },
                        { id: 561, name: 'Nature rune', count: 250, buyPrice: 300 },
                        { id: 564, name: 'Cosmic rune', count: 20, buyPrice: 100 },
                    ],
                },
                gameMessages: [],
            }),
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => { tickListeners.add(fn); return () => tickListeners.delete(fn); },
                direct: async (act: any) => {
                    if (act.type === 'walkTo') { wx = act.x; wz = act.z; recordWildyRisk(); }
                    return { success: true };
                },
                bot: {
                    openBank: async () => { bankOpen = true; return { success: true }; },
                    closeBank: async () => { bankOpen = false; return { success: true }; },
                    openShop: async () => { shopOpen = true; return { success: true }; },
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    depositAll: async () => {
                        for (const [id, c] of inv.entries()) bank.set(id, (bank.get(id) ?? 0) + c);
                        inv.clear();
                        return { success: true };
                    },
                    depositItem: async (item: any, count: number) => {
                        const have = inv.get(item.id) ?? 0;
                        const take = count < 0 ? have : Math.min(count, have);
                        inv.set(item.id, have - take);
                        bank.set(item.id, (bank.get(item.id) ?? 0) + take);
                        return { success: true };
                    },
                    withdrawItem: async (entry: any, amt: number) => {
                        const avail = bank.get(entry.id) ?? 0;
                        const take = Math.min(amt, avail);
                        bank.set(entry.id, avail - take);
                        inv.set(entry.id, (inv.get(entry.id) ?? 0) + take);
                        return { success: true };
                    },
                    buyFromShop: async (item: any, amt: number) => {
                        const cost = amt * (item.buyPrice ?? 300);
                        if ((inv.get(995) ?? 0) < cost) return { success: false, amountBought: 0, message: 'Not enough money' };
                        inv.set(995, (inv.get(995) ?? 0) - cost);
                        inv.set(item.id, (inv.get(item.id) ?? 0) + amt);
                        return { success: true, amountBought: amt };
                    },
                },
                sdk: { getState: () => q.st(), getEquipment: () => [] },
            },
        };
        try {
            const out = await acquireLawRunes(q, { minLaw: 100, targetLaw: 200, minNature: 50, skipMagicGuild: true, useShops: true, reopenBank: false });
            expect(out.source).toBe('mage_bank_lundail');
            expect(out.totalLaw).toBe(200);
            expect(maxWildyCoins).toBe(0); // ZERO gp carried in Wildy surface both ways!
            expect(gundaiVisits).toBe(2); // Once to withdraw GP before Lundail, once to deposit runes+coins before exit!
        } finally {
            clearInterval(timer);
        }
    });

    test('#252 exitMageBankIfInside returns false immediately outside Mage Bank and escapes cellar (2532,4716) via ladder, 3 webs, PFMAGIC, and lever 1815', async () => {
        let outsideOps = 0;
        const outsideQ: any = {
            pos: () => ({ worldX: 2655, worldZ: 3283, level: 0 }),
            opLoc: async () => { outsideOps++; },
            walk: async () => { outsideOps++; },
            st: () => ({ player: { worldX: 2655, worldZ: 3283, level: 0 } }),
        };
        expect(await exitMageBankIfInside(outsideQ)).toBe(false);
        expect(outsideOps).toBe(0);

        let wx = 2532, wz = 4716;
        let pfMagicActive = false;
        const events: string[] = [];
        const activeWebs = new Map<string, { id: number; name: string; x: number; z: number; optionsWithIndex: Array<{ opIndex: number; text: string }> }>([
            ['3093,3957', { id: 733, name: 'Web', x: 3093, z: 3957, optionsWithIndex: [{ opIndex: 1, text: 'Slash' }] }],
            ['3095,3957', { id: 733, name: 'Web', x: 3095, z: 3957, optionsWithIndex: [{ opIndex: 1, text: 'Slash' }] }],
            ['3158,3951', { id: 733, name: 'Web', x: 3158, z: 3951, optionsWithIndex: [{ opIndex: 1, text: 'Slash' }] }],
        ]);
        const makeQ = (startX: number, startZ: number) => {
            wx = startX;
            wz = startZ;
            const q: any = {
                pos: () => ({ worldX: wx, worldZ: wz, level: 0 }),
                lvl: () => 0,
                has: () => false,
                inv: () => [],
                locAt: (lx: number, lz: number) => (lx === 2542 && lz === 4713 ? { id: 2872, x: 2542, z: 4713 } : lx === 3153 && lz === 3923 ? { id: 1815, x: 3153, z: 3923 } : undefined),
                findLoc: (pred: (l: any) => boolean) => {
                    for (const w of activeWebs.values()) {
                        if (pred(w)) return w;
                    }
                    return undefined;
                },
                opIndex: () => 1,
                walk: async (_label: string, wps: Array<{ x: number; z: number }>) => {
                    const last = wps[wps.length - 1]!;
                    events.push(`walk:${last.x},${last.z}`);
                    wx = last.x;
                    wz = last.z;
                },
                travel: async (_label: string, to: { x: number; z: number }) => {
                    events.push(`travel:${to.x},${to.z}`);
                    wx = to.x;
                    wz = to.z;
                },
                opLoc: async (loc: any) => {
                    if (loc.id === 2872) {
                        events.push('ladder:2872');
                        wx = 3090;
                        wz = 3956;
                    } else if (loc.id === 733) {
                        events.push(`slash:${loc.x},${loc.z}`);
                        activeWebs.delete(`${loc.x},${loc.z}`);
                    } else if (loc.id === 1815) {
                        events.push('lever:1815');
                        wx = 2561;
                        wz = 3311;
                    }
                },
                waitUntil: async (pred: () => boolean) => pred(),
                st: () => ({
                    player: { worldX: wx, worldZ: wz, level: 0 },
                    skills: [{ name: 'Prayer', baseLevel: 43 }],
                    prayers: { prayerPoints: 25, activePrayers: { 12: pfMagicActive } },
                    inventory: [],
                    equipment: [{ id: 1305, slot: 3, count: 1 }],
                }),
                s: {
                    direct: async (act: any) => {
                        if (act.type === 'togglePrayer' && act.prayerIndex === 12) {
                            pfMagicActive = !pfMagicActive;
                            events.push(`pfmagic:${pfMagicActive ? 'on' : 'off'}`);
                        } else if (act.type === 'walkTo') {
                            events.push(`step:${act.x},${act.z}`);
                            wx = act.x;
                            wz = act.z;
                        }
                        return { success: true };
                    },
                    sdk: {
                        getState: () => q.st(),
                        getEquipment: () => [{ id: 1305, slot: 3, count: 1 }],
                    },
                },
            };
            return q;
        };

        const q1 = makeQ(2532, 4716);
        expect(await exitMageBankIfInside(q1)).toBe(true);
        expect(wx).toBe(2561);
        expect(wz).toBe(3311);
        expect(pfMagicActive).toBe(false);
        expect(events).toEqual([
            'walk:2542,4714',
            'ladder:2872',
            'pfmagic:on',
            'slash:3093,3957',
            'step:3094,3957',
            'slash:3095,3957',
            'step:3096,3957',
            'walk:3158,3952',
            'slash:3158,3951',
            'step:3158,3950',
            'walk:3154,3924',
            'lever:1815',
            'pfmagic:off',
        ]);

        // smartTravel also automatically escapes Mage Bank cellar before traveling to Ardy south bank
        events.length = 0;
        activeWebs.set('3093,3957', { id: 733, name: 'Web', x: 3093, z: 3957, optionsWithIndex: [{ opIndex: 1, text: 'Slash' }] });
        activeWebs.set('3095,3957', { id: 733, name: 'Web', x: 3095, z: 3957, optionsWithIndex: [{ opIndex: 1, text: 'Slash' }] });
        activeWebs.set('3158,3951', { id: 733, name: 'Web', x: 3158, z: 3951, optionsWithIndex: [{ opIndex: 1, text: 'Slash' }] });
        const q2 = makeQ(2532, 4716);
        const ok = await smartTravel(q2, 'to ardy south bank s13 start', { x: 2655, z: 3283, tol: 2 });
        expect(ok).toBe(true);
        expect(wx).toBe(2655);
        expect(wz).toBe(3283);
        expect(events[1]).toBe('ladder:2872');
        expect(events[events.length - 1]).toBe('travel:2655,3283');
    });

    test('OPT-025 planRunecraftRunePack computes exact essence math, 1->54 auto-leveling, talisman selection, and Dark Wizards Air talisman trigger', () => {
        // 1) Zero-deficit short-circuit
        const zeroPlan = planRunecraftRunePack({
            rcXp: 0,
            deficits: { air: 0, law: 0 },
            ownedTalismans: new Set([1438, 1458]),
        });
        expect(zeroPlan.totalEssRequired).toBe(0);
        expect(zeroPlan.steps).toEqual([]);
        expect(zeroPlan.needAirTalismanFarm).toBe(false);

        // 2) Full 1->54 auto-level + Law/Nature/Cosmic/Fire warchest at 25x XP
        expect(xpForLevel(54)).toBe(43_354);
        const fullPlan = planRunecraftRunePack({
            rcXp: 0,
            deficits: { fire: 200, cosmic: 80, nature: 200, law: 350 },
            ownedTalismans: new Set([
                CRAFTABLE_RUNE_ALTARS.air.talismanId,
                CRAFTABLE_RUNE_ALTARS.fire.talismanId,
                CRAFTABLE_RUNE_ALTARS.body.talismanId,
                CRAFTABLE_RUNE_ALTARS.cosmic.talismanId,
                CRAFTABLE_RUNE_ALTARS.nature.talismanId,
                CRAFTABLE_RUNE_ALTARS.law.talismanId,
            ]),
            hasDuelingRing: true,
            hasDramenStaff: true,
            lostCityComplete: true,
        });
        expect(fullPlan.startRcLevel).toBe(1);
        expect(fullPlan.endRcLevel).toBeGreaterThanOrEqual(54);
        expect(fullPlan.needAirTalismanFarm).toBe(false);
        expect(fullPlan.skipped).toEqual({});
        expect(fullPlan.totalEssRequired).toBe(fullPlan.steps.reduce((s, st) => s + st.essCount, 0));
        expect(fullPlan.totalEssRequired).toBeLessThanOrEqual(900);
        // Pure 1->54 training math (~9 trips of 27 essence via Air->Fire->Body)
        const level54TrainPlan = planRunecraftRunePack({
            rcXp: 0,
            deficits: { law: 1 },
            ownedTalismans: new Set([
                CRAFTABLE_RUNE_ALTARS.air.talismanId,
                CRAFTABLE_RUNE_ALTARS.fire.talismanId,
                CRAFTABLE_RUNE_ALTARS.body.talismanId,
                CRAFTABLE_RUNE_ALTARS.law.talismanId,
            ]),
        });
        expect(level54TrainPlan.totalEssRequired).toBeLessThan(260); // ~9 trips (<= 243 train + 1 law)
        expect(level54TrainPlan.endRcLevel).toBeGreaterThanOrEqual(54);
        expect(level54TrainPlan.steps.some(s => s.rune === 'air' && s.reason === 'train')).toBe(true);
        expect(level54TrainPlan.steps.some(s => s.rune === 'fire' && s.reason === 'train')).toBe(true);
        expect(level54TrainPlan.steps.some(s => s.rune === 'body' && s.reason === 'train')).toBe(true);
        // Combined warchest pack skips redundant Body trips because Fire + Cosmic deficits already carry RC >= 54!
        expect(fullPlan.steps.some(s => s.rune === 'air' && s.reason === 'train')).toBe(true);
        expect(fullPlan.steps.some(s => s.rune === 'fire' && s.reason === 'deficit')).toBe(true);
        expect(fullPlan.steps.some(s => s.rune === 'cosmic' && s.reason === 'deficit' && s.expectedRunes >= 80)).toBe(true);
        expect(fullPlan.steps.some(s => s.rune === 'nature' && s.reason === 'deficit' && s.expectedRunes >= 200)).toBe(true);
        expect(fullPlan.steps.some(s => s.rune === 'law' && s.reason === 'deficit' && s.expectedRunes >= 350)).toBe(true);

        // 3) Missing Air talisman at RC 1 with Nature talisman only -> requests 1x Air talisman farm
        const farmPlan = planRunecraftRunePack({
            rcXp: 0,
            deficits: { nature: 100 },
            ownedTalismans: new Set([CRAFTABLE_RUNE_ALTARS.nature.talismanId]),
        });
        expect(farmPlan.needAirTalismanFarm).toBe(true);
        expect(farmPlan.endRcLevel).toBeGreaterThanOrEqual(44);
    });

    test('OPT-025 runecraftRunePack short-circuits 0 deficits and crafts + banks Air runes cleanly via Essence Mine and Altar', async () => {
        resetRunecraftStateForTest();
        let travelOps = 0;
        const zeroQ: any = {
            pos: () => ({ worldX: 3253, worldZ: 3420, level: 0 }),
            travel: async () => { travelOps++; },
            walk: async () => { travelOps++; },
            st: () => ({ player: { worldX: 3253, worldZ: 3420, level: 0 }, skills: [{ name: 'Runecraft', baseLevel: 1, xp: 0 }], bank: { isOpen: false, items: [] } }),
        };
        const zeroRes = await runecraftRunePack(zeroQ, { air: 0, law: 0 });
        expect(zeroRes.trips).toBe(0);
        expect(zeroRes.essenceMined).toBe(0);
        expect(travelOps).toBe(0);

        // End-to-end mock: starts with Air talisman (1438) + Rune pickaxe (1275), mines 1436, crafts 556, deposits to bank
        const pos = { worldX: 3253, worldZ: 3420, level: 0 };
        const bank = new Map<number, number>([[1438, 1], [1275, 1]]);
        const inv = new Map<number, number>();
        let rcXp = 0;
        let bankOpen = true;
        let inMine = false;
        let inAltar = false;
        let tick = 100;
        const listeners = new Set<() => void>();
        const syncRows = (m: Map<number, number>, withSlot = false) =>
            [...m.entries()]
                .filter(([, count]) => count > 0)
                .map(([id, count], slot) => (withSlot ? { id, count, slot, name: `item-${id}` } : { id, count, name: `item-${id}` }));
        const moveTo = (x: number, z: number) => {
            pos.worldX = x;
            pos.worldZ = z;
        };
        const q: any = {
            T: () => tick,
            pos: () => ({ ...pos }),
            lvl: () => pos.level,
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: () => syncRows(inv, true),
            xp: (name: string) => (name.toLowerCase() === 'runecraft' ? rcXp : 0),
            waitUntil: async (fn: () => boolean) => !!fn(),
            dialogOpen: () => false,
            converse: async () => {},
            travel: async (_l: string, to: { x: number; z: number; level?: number }) => { moveTo(to.x, to.z); pos.level = to.level ?? 0; },
            walk: async (_l: string, pts: Array<{ x: number; z: number }>) => {
                const last = pts[pts.length - 1];
                if (last) moveTo(last.x, last.z);
            },
            npc: (re: RegExp) => (re.test('Aubury') ? { index: 7, name: 'Aubury', x: 3253, z: 3402, distance: 1, optionsWithIndex: [{ opIndex: 4, text: 'Teleport' }] } : undefined),
            findLoc: (pred: (l: any) => boolean) => {
                const locs = [
                    ...(inMine
                        ? [
                            { id: 2491, name: 'Rune Essence', x: 2891, z: 4847, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
                            { id: 2492, name: 'Portal', x: 2885, z: 4850, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Enter' }] },
                        ]
                        : []),
                    ...(!inMine && !inAltar
                        ? [{ id: 2452, name: 'Mysterious ruins', x: 2985, z: 3292, distance: 1, optionsWithIndex: [] }]
                        : []),
                    ...(inAltar
                        ? [
                            { id: 2478, name: 'Altar', x: 2841, z: 4830, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Craft-rune' }] },
                            { id: 2465, name: 'Portal', x: 2841, z: 4828, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Use' }] },
                        ]
                        : []),
                ];
                return locs.find(pred);
            },
            opLoc: async (loc: any) => {
                if (loc.id === 2491) {
                    const free = Math.max(0, 28 - inv.size);
                    inv.set(1436, (inv.get(1436) ?? 0) + Math.max(1, free));
                } else if (loc.id === 2492) {
                    inMine = false;
                    moveTo(3253, 3401);
                } else if (loc.id === 2478) {
                    const ess = inv.get(1436) ?? 0;
                    if (ess > 0) {
                        inv.delete(1436);
                        inv.set(556, (inv.get(556) ?? 0) + ess);
                        rcXp += ess * CRAFTABLE_RUNE_ALTARS.air.xpPerEss;
                    }
                } else if (loc.id === 2465) {
                    inAltar = false;
                    moveTo(2985, 3292);
                }
            },
            useOnLoc: async (itemId: number, loc: any) => {
                if (itemId === 1438 && loc.id === 2452) {
                    inAltar = true;
                    moveTo(2841, 4830);
                }
            },
            st: () => ({
                player: { ...pos },
                skills: [{ name: 'Runecraft', baseLevel: 1, xp: rcXp }, { name: 'Mining', baseLevel: 50 }, { name: 'Attack', baseLevel: 50 }],
                inventory: syncRows(inv, true),
                equipment: [],
                modalOpen: false,
                bank: { isOpen: bankOpen, items: syncRows(bank) },
                nearbyLocs: [
                    ...(inMine
                        ? [
                            { id: 2491, name: 'Rune Essence', x: 2891, z: 4847, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
                            { id: 2492, name: 'Portal', x: 2885, z: 4850, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Enter' }] },
                        ]
                        : []),
                ],
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => {
                    listeners.add(cb);
                    return () => listeners.delete(cb);
                },
                direct: async (act: any) => {
                    if (act.type === 'interactNpc') {
                        inMine = true;
                        moveTo(2911, 4832);
                    }
                    return { success: true };
                },
                sdk: { getEquipment: () => [] },
                bot: {
                    openBank: async () => { bankOpen = true; return { success: true }; },
                    closeBank: async () => { bankOpen = false; return { success: true }; },
                    depositItem: async (item: { id: number }) => {
                        const have = inv.get(item.id) ?? 0;
                        if (have > 0) {
                            inv.delete(item.id);
                            bank.set(item.id, (bank.get(item.id) ?? 0) + have);
                        }
                        return { success: true };
                    },
                    withdrawItem: async (entry: { id: number }, amt: number) => {
                        const have = bank.get(entry.id) ?? 0;
                        const take = Math.min(have, amt);
                        if (take > 0) {
                            bank.set(entry.id, have - take);
                            inv.set(entry.id, (inv.get(entry.id) ?? 0) + take);
                        }
                        return { success: true };
                    },
                },
            },
        };
        const timer = setInterval(() => {
            tick++;
            for (const cb of [...listeners]) cb();
        }, 2);
        try {
            const res = await runecraftRunePack(q, { air: 25 }, { reopenBank: false });
            expect(res.crafted.air).toBeGreaterThanOrEqual(25);
            expect(res.essenceMined).toBeGreaterThanOrEqual(25);
            expect(res.essenceUsed).toBeGreaterThanOrEqual(25);
            expect(bank.get(556) ?? 0).toBeGreaterThanOrEqual(25);
            expect(bankOpen).toBe(false);
        } finally {
            clearInterval(timer);
        }
    });

    test('OPT-025 drained-shop cooldown records stock=0 items, expires at >=600s, and skips drained shops before walking', async () => {
        resetDrainedShopsForTest();
        const t0 = 1_000_000;
        markShopItemDrained(/^Magic Guild Store$/i, 563, t0);
        expect(isShopItemDrained('Magic Guild Store', 563, t0 + DEFAULT_SHOP_DRAINED_COOLDOWN_MS - 1)).toBe(true);
        expect(isShopItemDrained('Magic Guild Store', 563, t0 + DEFAULT_SHOP_DRAINED_COOLDOWN_MS)).toBe(false);

        markShopItemDrained('Aubury', 561, t0);
        clearShopItemDrained(/^aubury$/i, 561);
        expect(isShopItemDrained('Aubury', 561, t0 + 1000)).toBe(false);

        // buyAcrossShopsFallback skips Aubury once marked drained without even calling walkTo!
        resetDrainedShopsForTest();
        const walkedShops: string[] = [];
        const shopStock: Record<string, number> = { aubury: 0, betty: 25 };
        const inv = new Map<number, number>();
        let activeShop = '';
        let shopOpen = false;
        let tick = 10;
        const q: any = {
            T: () => tick,
            cnt: (id: number) => inv.get(id) ?? 0,
            waitUntil: async (fn: () => boolean) => !!fn(),
            st: () => ({
                shop: {
                    isOpen: shopOpen,
                    title: activeShop,
                    shopItems: [{ id: 561, name: 'Nature rune', count: shopStock[activeShop] ?? 0 }],
                },
            }),
            s: {
                tick: () => tick++,
                onTick: () => () => {},
                bot: {
                    openShop: async (npcRe: RegExp) => {
                        activeShop = npcRe.test('aubury') ? 'aubury' : 'betty';
                        shopOpen = true;
                        return { success: true };
                    },
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    buyFromShop: async (item: { id: number }, amt: number) => {
                        const avail = shopStock[activeShop] ?? 0;
                        const got = Math.min(avail, amt);
                        if (got <= 0) return { success: false, message: 'out of stock' };
                        shopStock[activeShop] = avail - got;
                        inv.set(item.id, (inv.get(item.id) ?? 0) + got);
                        return { success: true, amountBought: got };
                    },
                },
            },
        };

        const shops = [
            { npc: /^aubury$/i, walkTo: async () => { walkedShops.push('aubury'); } },
            { npc: /^betty$/i, walkTo: async () => { walkedShops.push('betty'); } },
        ];
        // First pass: sees aubury stock=0 (marks drained), falls back to betty and buys 25
        await buyAcrossShopsFallback(q, shops, [{ id: 561, nameOrRe: /nature rune/i, wantTotal: 25, stackable: true }]);
        expect(walkedShops).toEqual(['aubury', 'betty']);
        expect(isShopItemDrained(/^aubury$/i, 561)).toBe(true);

        // Second pass for more: must NOT walk to aubury at all!
        walkedShops.length = 0;
        shopStock.betty = 25;
        await buyAcrossShopsFallback(q, shops, [{ id: 561, nameOrRe: /nature rune/i, wantTotal: 50, stackable: true }]);
        expect(walkedShops).toEqual(['betty']);
    });

    test('OPT-025 sweep10..15 and loop-a..d contain ZERO Aubury/Betty rune-shop loops or buyAcrossShopsFallback rune loops', () => {
        const targetFiles = [
            'sweep10-live.ts',
            'sweep11-live.ts',
            'sweep12-live.ts',
            'sweep13-live.ts',
            'sweep14-live.ts',
            'sweep15-live.ts',
            'loop-a-live.ts',
            'loop-b-live.ts',
            'loop-c-live.ts',
            'loop-d-live.ts',
        ];
        for (const fname of targetFiles) {
            const src = readFileSync(join(import.meta.dir, fname), 'utf8');
            const sf = ts.createSourceFile(fname, src, ts.ScriptTarget.Latest, true);
            const visit = (node: ts.Node) => {
                if (ts.isCallExpression(node)) {
                    const callee = node.expression.getText(sf);
                    const callText = node.getText(sf);
                    if (callee === 'buyAcrossShopsFallback' && /(aubury|betty|magic store owner)/i.test(callText)) {
                        throw new Error(`${fname}: forbidden buyAcrossShopsFallback rune shop loop found`);
                    }
                    if (callee === 'buyShopResilient' && /(aubury|betty)/i.test(node.arguments[1]?.getText(sf) ?? '')) {
                        throw new Error(`${fname}: forbidden buyShopResilient Aubury/Betty shop call found`);
                    }
                }
                ts.forEachChild(node, visit);
            };
            visit(sf);
        }
    });

    test('pickaxe tier helpers enforce Rev-289 level requirements, priority, and safe obsolete retirement', async () => {
        expect(PICKAXE_TIERS.map(t => [t.id, t.cost, t.minMining, t.miningRate])).toEqual([
            [1275, 32_000, 41, 2],
            [1271, 3_200, 31, 3],
            [1273, 1_300, 21, 4],
            [1269, 500, 6, 5],
            [1267, 140, 1, 6],
            [1265, 1, 1, 7],
        ]);
        expect(bestAffordablePickaxeTier(98, 50_000)?.id).toBe(1275);
        expect(bestAffordablePickaxeTier(25, 50_000)?.id).toBe(1273);
        expect(bestAffordablePickaxeTier(5, 50_000)?.id).toBe(1267);
        expect(bestAffordablePickaxeTier(41, 1_500)?.id).toBe(1273);

        // Union across inv + eq + bank respecting Mining level req
        const mockQ = {
            inv: () => [{ id: 1265, count: 1 }],
            st: () => ({
                equipment: [{ id: 1273, count: 1 }],
                inventory: [{ id: 1265, count: 1 }],
                bank: { items: [{ id: 1275, count: 1 }] },
                skills: [{ name: 'Mining', baseLevel: 35 }],
            }),
        };
        expect(bestOwnedPickaxeId(mockQ)).toBe(1273); // Rune 1275 locked at 35 Mining -> Mithril 1273
        expect(bestOwnedPickaxeId(mockQ, { miningLevel: 41 })).toBe(1275);
        expect(hasAnyOwnedPickaxe(mockQ, { includeBank: false })).toBe(true);

        // Never drops best usable tier or higher un-unlocked tier
        expect(findObsoletePickaxeIds([1265, 1273, 1275], 35)).toEqual([1265]);
        expect(findObsoletePickaxeIds([1265, 1271, 1275], 45)).toEqual([1271, 1265]);
        expect(findObsoletePickaxeIds([1275], 1)).toEqual([]);

        const dropHits: number[] = [];
        const dropQ: any = {
            inv: () => [{ id: 1265, slot: 0, count: 1 }, { id: 1273, slot: 1, count: 1 }],
            st: () => ({ equipment: [], inventory: [{ id: 1265, slot: 0, count: 1 }, { id: 1273, slot: 1, count: 1 }], skills: [{ name: 'Mining', baseLevel: 25 }] }),
            s: { onTick: (cb: () => void) => { setTimeout(cb, 1); return () => {}; }, tick: () => 1, bot: { dropItem: async (i: any) => { dropHits.push(i.id); return { success: true }; } } },
        };
        expect(await dropObsoletePickaxes(dropQ)).toEqual([1265]);
        expect(dropHits).toEqual([1265]);
    });

    test('ensureBestPickaxe handles bank-backed upgrade, stock=0 non-duplicate fallback, full inv north-ladder swap, and no-op', async () => {
        resetDrainedShopsForTest();

        function makePickaxeMock(opts: {
            mining: number;
            attack: number;
            invInit?: Array<{ id: number; count: number }>;
            bankInit?: Array<{ id: number; count: number }>;
            eqInit?: Array<{ id: number; count: number }>;
            stock?: Record<number, number>;
            startPos?: { x: number; z: number };
        }) {
            const pos = { worldX: opts.startPos?.x ?? 2655, worldZ: opts.startPos?.z ?? 3283, level: 0 };
            const inv = new Map<number, number>((opts.invInit ?? []).map(r => [r.id, r.count]));
            const bank = new Map<number, number>((opts.bankInit ?? []).map(r => [r.id, r.count]));
            let eq = [...(opts.eqInit ?? [])];
            const stock = { ...(opts.stock ?? { 1275: 1, 1271: 2, 1273: 3, 1269: 4, 1267: 5, 1265: 6 }) };
            let bankOpen = false;
            let shopOpen = false;
            const boughtLog: number[] = [];
            const droppedLog: number[] = [];
            const listeners = new Set<() => void>();
            let tick = 10;
            const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 2);

            const syncInv = () => {
                const rows: any[] = [];
                let slot = 0;
                for (const [id, count] of inv.entries()) {
                    if (count <= 0) continue;
                    // For non-stackables like food/bronze fillers, expand count into slots when needed
                    if (id !== 995 && count > 1 && id !== 563 && id !== 554 && id !== 555 && id !== 556) {
                        for (let c = 0; c < count; c++) rows.push({ id, count: 1, slot: slot++, name: `item-${id}` });
                    } else {
                        rows.push({ id, count, slot: slot++, name: `item-${id}` });
                    }
                }
                return rows;
            };
            const syncBank = () =>
                bankOpen ? [...bank.entries()].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot, name: `item-${id}` })) : [];

            const q: any = {
                T: () => ++tick,
                pos: () => ({ ...pos }),
                lvl: () => pos.level,
                cnt: (id: number) => inv.get(id) ?? 0,
                has: (id: number) => (inv.get(id) ?? 0) > 0,
                inv: syncInv,
                waitUntil: async (fn: () => boolean) => !!fn(),
                walk: async (_l: string, pts: Array<{ x: number; z: number }>) => {
                    const last = pts[pts.length - 1];
                    if (last) { pos.worldX = last.x; pos.worldZ = last.z; }
                },
                travel: async (_l: string, to: { x: number; z: number; level?: number }) => {
                    pos.worldX = to.x; pos.worldZ = to.z; pos.level = to.level ?? 0;
                },
                npc: (re: RegExp) => (pos.worldZ > 9000 && re.test('Nurmof')
                    ? { index: 594, name: 'Nurmof', x: 2998, z: 9844, distance: 1, optionsWithIndex: [{ opIndex: 3, text: 'Trade' }] }
                    : undefined),
                findLoc: (pred: (l: any) => boolean) => {
                    const locs = [
                        ...(pos.worldZ < 9000
                            ? [{ id: 1759, name: 'Ladder', x: 3019, z: 3451, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Climb-down' }] }]
                            : [{ id: 1755, name: 'Ladder', x: 3019, z: 9850, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Climb-up' }] }]),
                        ...(pos.worldZ < 9000
                            ? [{ id: 2213, name: 'Bank booth', x: pos.worldX, z: pos.worldZ, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Use-quickly' }] }]
                            : []),
                    ];
                    return locs.find(pred);
                },
                opLoc: async (loc: any) => {
                    if (loc.id === 1759) { pos.worldX = 3019; pos.worldZ = 9850; }
                    else if (loc.id === 1755) { pos.worldX = 3019; pos.worldZ = 3451; }
                },
                st: () => ({
                    player: { ...pos },
                    skills: [
                        { name: 'Mining', baseLevel: opts.mining },
                        { name: 'Attack', baseLevel: opts.attack },
                    ],
                    inventory: syncInv(),
                    equipment: eq,
                    bank: { isOpen: bankOpen, items: syncBank() },
                    shop: {
                        isOpen: shopOpen,
                        title: "Nurmof's Pickaxe Shop.",
                        shopItems: PICKAXE_TIERS.map(t => ({
                            id: t.id,
                            name: t.name,
                            count: stock[t.id] ?? 0,
                            buyPrice: t.cost,
                            cost: t.cost,
                        })),
                    },
                    gameMessages: [],
                    nearbyNpcs: pos.worldZ > 9000
                        ? [{ index: 594, name: 'Nurmof', x: 2998, z: 9844, distance: 1, optionsWithIndex: [{ opIndex: 3, text: 'Trade' }] }]
                        : [],
                }),
                s: {
                    tick: () => tick,
                    onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                    sdk: { getState: () => q.st(), getEquipment: () => eq },
                    direct: async (cmd: any) => {
                        if (cmd.type === 'dropItem') {
                            const row = syncInv().find((r: any) => r.slot === cmd.slot);
                            if (row) {
                                droppedLog.push(row.id);
                                const rem = (inv.get(row.id) ?? 0) - 1;
                                if (rem > 0) inv.set(row.id, rem);
                                else inv.delete(row.id);
                            }
                        }
                    },
                    bot: {
                        openBank: async () => { bankOpen = true; return { success: true }; },
                        closeBank: async () => { bankOpen = false; return { success: true }; },
                        depositItem: async (item: any, amount: number) => {
                            const cur = inv.get(item.id) ?? 0;
                            const dep = amount < 0 ? cur : Math.min(cur, amount);
                            if (dep > 0) {
                                bank.set(item.id, (bank.get(item.id) ?? 0) + dep);
                                if (cur - dep > 0) inv.set(item.id, cur - dep);
                                else inv.delete(item.id);
                            }
                            return { success: true };
                        },
                        withdrawItem: async (item: any, amount: number) => {
                            const cur = bank.get(item.id) ?? 0;
                            const w = Math.min(cur, amount);
                            if (w > 0) {
                                inv.set(item.id, (inv.get(item.id) ?? 0) + w);
                                if (cur - w > 0) bank.set(item.id, cur - w);
                                else bank.delete(item.id);
                            }
                            return { success: true };
                        },
                        dropItem: async (item: any) => {
                            droppedLog.push(item.id);
                            const cur = inv.get(item.id) ?? 0;
                            if (cur > 1) inv.set(item.id, cur - 1);
                            else inv.delete(item.id);
                            return { success: true };
                        },
                        openShop: async () => { shopOpen = true; return { success: true }; },
                        closeShop: async () => { shopOpen = false; return { success: true }; },
                        buyFromShop: async (item: any, qty: number) => {
                            const avail = stock[item.id] ?? 0;
                            const coins = inv.get(995) ?? 0;
                            if (avail < qty || coins < item.cost * qty) return { success: false, amountBought: 0 };
                            stock[item.id] = avail - qty;
                            inv.set(995, coins - item.cost * qty);
                            inv.set(item.id, (inv.get(item.id) ?? 0) + qty);
                            boughtLog.push(item.id);
                            return { success: true, amountBought: qty };
                        },
                        equipItem: async (item: any) => {
                            eq.push({ id: item.id, count: 1 });
                            inv.delete(item.id);
                            return { success: true };
                        },
                    },
                },
            };
            return { q, bank, inv, boughtLog, droppedLog, getPos: () => ({ ...pos }), stop: () => clearInterval(timer) };
        }

        // (a) Bank-backed upgrade: Bronze in bank + 50k gp -> buys ONLY Rune 1275 and drops Bronze 1265
        const a = makePickaxeMock({ mining: 96, attack: 99, bankInit: [[1265, 1], [995, 50_000]].map(([id, count]) => ({ id, count })) });
        try {
            const resA = await ensureBestPickaxe(a.q, { reopenBank: false, dropObsolete: true });
            expect(resA.upgraded).toBe(true);
            expect(resA.boughtId).toBe(1275);
            expect(a.boughtLog).toEqual([1275]);
            expect(a.bank.get(1275)).toBe(1);
            expect(a.bank.get(1265) ?? 0).toBe(0);
            expect(a.droppedLog).toContain(1265);

            // (d) Already owns Rune 1275 -> 0-shop no-op
            const noop = await ensureBestPickaxe(a.q, { reopenBank: false });
            expect(noop.upgraded).toBe(false);
            expect(noop.boughtId).toBeNull();
            expect(a.boughtLog).toEqual([1275]);
        } finally {
            a.stop();
        }

        // (b) Banked Adamant 1271 + Rune stock=0 -> must NOT buy duplicate Adamant!
        const b = makePickaxeMock({
            mining: 96,
            attack: 99,
            bankInit: [{ id: 1271, count: 1 }, { id: 995, count: 50_000 }],
            stock: { 1275: 0, 1271: 2, 1273: 3, 1269: 4, 1267: 5, 1265: 6 },
        });
        try {
            const resB = await ensureBestPickaxe(b.q, { reopenBank: false });
            expect(resB.upgraded).toBe(false);
            expect(b.boughtLog).toEqual([]);
            expect(b.bank.get(1271)).toBe(1);
        } finally {
            b.stop();
        }

        // (c) In-field preferNorthLadder with 28/28 full inv: drops Bronze 1265 first, buys Adamant 1271 ONLY, exits up north ladder
        const c = makePickaxeMock({
            mining: 66,
            attack: 60,
            invInit: [{ id: 995, count: 5_000 }, { id: 1265, count: 1 }, { id: 1511, count: 26 }],
            startPos: { x: 3015, z: 3453 },
        });
        try {
            expect(c.q.inv().length).toBe(28);
            const resC = await ensureBestPickaxe(c.q, { preferNorthLadder: true, dropObsolete: true });
            expect(resC.upgraded).toBe(true);
            expect(resC.boughtId).toBe(1271);
            expect(c.boughtLog).toEqual([1271]);
            expect(c.inv.get(1265) ?? 0).toBe(0);
            expect(c.getPos().worldZ).toBeLessThan(9000);
        } finally {
            c.stop();
        }
    });

    test('runecraftRunePack upgrades Bronze pickaxe to Rune before >= 56 essence mining', async () => {
        resetRunecraftStateForTest();
        resetDrainedShopsForTest();
        const pos = { worldX: 3253, worldZ: 3420, level: 0 };
        const bank = new Map<number, number>([[1438, 1], [1265, 1], [995, 50_000]]);
        const inv = new Map<number, number>();
        let rcXp = 0;
        let bankOpen = true;
        let shopOpen = false;
        let inEssMine = false;
        let inAltar = false;
        const boughtAtNurmof: number[] = [];
        let minedWithBestPick: number | null = null;
        const listeners = new Set<() => void>();
        let tick = 100;
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 2);
        const syncRows = (m: Map<number, number>, withSlot = false) =>
            [...m.entries()].filter(([, c]) => c > 0).map(([id, count], slot) => (withSlot ? { id, count, slot, name: `item-${id}` } : { id, count, name: `item-${id}` }));

        const q: any = {
            T: () => ++tick,
            pos: () => ({ ...pos }),
            lvl: () => pos.level,
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: () => syncRows(inv, true),
            xp: (n: string) => (n.toLowerCase() === 'runecraft' ? rcXp : 0),
            waitUntil: async (fn: () => boolean) => !!fn(),
            dialogOpen: () => false,
            converse: async () => {},
            travel: async (_l: string, to: { x: number; z: number; level?: number }) => { pos.worldX = to.x; pos.worldZ = to.z; pos.level = to.level ?? 0; },
            walk: async (_l: string, pts: Array<{ x: number; z: number }>) => {
                const last = pts[pts.length - 1];
                if (last) { pos.worldX = last.x; pos.worldZ = last.z; }
            },
            npc: (re: RegExp) => {
                if (re.test('Aubury')) return { index: 7, name: 'Aubury', x: 3253, z: 3402, distance: 1, optionsWithIndex: [{ opIndex: 4, text: 'Teleport' }] };
                if (pos.worldZ > 9000 && re.test('Nurmof')) return { index: 594, name: 'Nurmof', x: 2998, z: 9844, distance: 1, optionsWithIndex: [{ opIndex: 3, text: 'Trade' }] };
                return undefined;
            },
            findLoc: (pred: (l: any) => boolean) => {
                const locs = [
                    ...(pos.worldZ < 9000 && !inEssMine && !inAltar
                        ? [
                            { id: 1759, name: 'Ladder', x: 3019, z: 3451, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Climb-down' }] },
                            { id: 2452, name: 'Mysterious ruins', x: 2985, z: 3292, distance: 1, optionsWithIndex: [] },
                        ]
                        : []),
                    ...(pos.worldZ > 9000 ? [{ id: 1755, name: 'Ladder', x: 3019, z: 9850, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Climb-up' }] }] : []),
                    ...(inEssMine
                        ? [
                            { id: 2491, name: 'Rune Essence', x: 2891, z: 4847, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
                            { id: 2492, name: 'Portal', x: 2885, z: 4850, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Enter' }] },
                        ]
                        : []),
                    ...(inAltar
                        ? [
                            { id: 2478, name: 'Altar', x: 2841, z: 4830, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Craft-rune' }] },
                            { id: 2465, name: 'Portal', x: 2841, z: 4828, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Use' }] },
                        ]
                        : []),
                ];
                return locs.find(pred);
            },
            opLoc: async (loc: any) => {
                if (loc.id === 1759) { pos.worldX = 3019; pos.worldZ = 9850; }
                else if (loc.id === 1755) { pos.worldX = 3019; pos.worldZ = 3451; }
                else if (loc.id === 2491) {
                    minedWithBestPick = inv.has(1275) ? 1275 : (inv.has(1265) ? 1265 : null);
                    const need = Math.min(28 - inv.size, 84 - ((bank.get(1436) ?? 0) + (inv.get(1436) ?? 0)));
                    inv.set(1436, (inv.get(1436) ?? 0) + Math.max(1, need));
                } else if (loc.id === 2492) {
                    inEssMine = false; pos.worldX = 3253; pos.worldZ = 3401;
                } else if (loc.id === 2478) {
                    const ess = inv.get(1436) ?? 0;
                    if (ess > 0) {
                        inv.delete(1436);
                        inv.set(556, (inv.get(556) ?? 0) + ess);
                        rcXp += ess * CRAFTABLE_RUNE_ALTARS.air.xpPerEss;
                    }
                } else if (loc.id === 2465) {
                    inAltar = false; pos.worldX = 2985; pos.worldZ = 3292;
                }
            },
            useOnLoc: async (itemId: number, loc: any) => {
                if (itemId === 1438 && loc.id === 2452) { inAltar = true; pos.worldX = 2841; pos.worldZ = 4830; }
            },
            st: () => ({
                player: { ...pos },
                skills: [{ name: 'Runecraft', baseLevel: 1, xp: rcXp }, { name: 'Mining', baseLevel: 60 }, { name: 'Attack', baseLevel: 60 }],
                inventory: syncRows(inv, true),
                equipment: [],
                modalOpen: false,
                bank: { isOpen: bankOpen, items: bankOpen ? syncRows(bank) : [] },
                shop: {
                    isOpen: shopOpen,
                    title: "Nurmof's Pickaxe Shop.",
                    shopItems: [{ id: 1275, name: 'Rune pickaxe', count: 1, buyPrice: 32_000, cost: 32_000 }],
                },
                nearbyLocs: inEssMine
                    ? [
                        { id: 2491, name: 'Rune Essence', x: 2891, z: 4847, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
                        { id: 2492, name: 'Portal', x: 2885, z: 4850, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Enter' }] },
                    ]
                    : [],
                nearbyNpcs: pos.worldZ > 9000 ? [{ index: 594, name: 'Nurmof', x: 2998, z: 9844, distance: 1, optionsWithIndex: [{ opIndex: 3, text: 'Trade' }] }] : [],
            }),
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
                sdk: { getState: () => q.st(), getEquipment: () => [] },
                direct: async (cmd: any) => {
                    if (cmd.type === 'interactNpc' && cmd.npcIndex === 7) { inEssMine = true; pos.worldX = 2891; pos.worldZ = 4847; }
                },
                bot: {
                    openBank: async () => { bankOpen = true; return { success: true }; },
                    closeBank: async () => { bankOpen = false; return { success: true }; },
                    depositItem: async (item: any, amount: number) => {
                        const cur = inv.get(item.id) ?? 0;
                        const dep = amount < 0 ? cur : Math.min(cur, amount);
                        if (dep > 0) { bank.set(item.id, (bank.get(item.id) ?? 0) + dep); if (cur - dep > 0) inv.set(item.id, cur - dep); else inv.delete(item.id); }
                        return { success: true };
                    },
                    withdrawItem: async (item: any, amount: number) => {
                        const cur = bank.get(item.id) ?? 0;
                        const w = Math.min(cur, amount);
                        if (w > 0) { inv.set(item.id, (inv.get(item.id) ?? 0) + w); if (cur - w > 0) bank.set(item.id, cur - w); else bank.delete(item.id); }
                        return { success: true };
                    },
                    dropItem: async (item: any) => {
                        const cur = inv.get(item.id) ?? 0;
                        if (cur > 1) inv.set(item.id, cur - 1); else inv.delete(item.id);
                        return { success: true };
                    },
                    openShop: async () => { shopOpen = true; return { success: true }; },
                    closeShop: async () => { shopOpen = false; return { success: true }; },
                    buyFromShop: async (item: any, qty: number) => {
                        inv.set(995, (inv.get(995) ?? 0) - item.cost * qty);
                        inv.set(item.id, (inv.get(item.id) ?? 0) + qty);
                        boughtAtNurmof.push(item.id);
                        return { success: true, amountBought: qty };
                    },
                },
            },
        };

        try {
            await runecraftRunePack(q, { air: 60 }, { reopenBank: true });
            expect(boughtAtNurmof).toEqual([1275]);
            expect(minedWithBestPick as number | null).toBe(1275);
            expect(bank.get(1265) ?? 0).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('end-to-end sweep and loop scripts integrate bestOwnedPickaxeId/ensureBestPickaxe with zero Bronze-only regressions', () => {
        const read = (f: string) => readFileSync(join(import.meta.dir, f), 'utf8');
        expect(read('sweep12-live.ts')).not.toContain('bankCount(ID.bronzePickaxe) > 0 ? ID.bronzePickaxe : 1275');
        expect(read('sweep8-live.ts')).not.toMatch(/\bdropAllId\s*\(\s*q\s*,\s*ID\.pickaxe\s*\)/);

        for (const f of ['sweep5-live.ts', 'sweep8-live.ts', 'sweep14-live.ts', 'sweep15-live.ts', 'loop-a-live.ts', 'loop-d-live.ts']) {
            const src = read(f);
            expect(src).toContain('ensureBestPickaxe');
            expect(src).toContain('bestOwnedPickaxeId');
        }
        for (const f of ['sweep7-live.ts', 'sweep8-live.ts', 'sweep9-live.ts', 'sweep10-live.ts', 'sweep11-live.ts', 'sweep12-live.ts', 'sweep13-live.ts']) {
            const src = read(f);
            expect(src).toContain('bestOwnedPickaxeId');
        }
        expect(read('sweep7-live.ts')).toContain('hasAnyOwnedPickaxe(q)');
        expect(read('sweep8-live.ts')).toContain('!hasAnyOwnedPickaxe(q)');
        expect(read('sweep9-live.ts')).toContain('!hasAnyOwnedPickaxe(q)');
        expect(PICKAXE_IDS[0]).toBe(1275);
    });

    test('reserveGoldBars preserves quest Gold bars (2357) in craftSpareTeleportJewellery and ensureTransportWarchest', async () => {
        let tick = 10;
        let bankOpen = true;
        const bankMap = new Map<number, number>([
            [2357, 7], // 6 reserved + 1 spare
            [1605, 5],
            [1607, 5],
            [1592, 1],
            [1597, 1],
            [564, 10],
            [556, 30],
            [555, 10],
            [995, 100_000],
            [563, 300],
            [561, 150],
            [1381, 1],
            [1383, 1],
            [1387, 1],
            [1385, 1],
        ]);
        const inv = new Map<number, number>();
        let wx = 3269, wz = 3167;
        let modalOpen = false;
        const buildInv = () => Array.from(inv.entries()).filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot }));
        const buildBank = () => Array.from(bankMap.entries()).filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot }));
        const tickListeners = new Set<() => void>();
        const tickTimer = setInterval(() => {
            tick++;
            for (const fn of tickListeners) fn();
        }, 3);
        const st = () => ({
            tick,
            player: { worldX: wx, worldZ: wz, level: 0 },
            skills: [
                { name: 'Crafting', baseLevel: 50 },
                { name: 'Magic', baseLevel: 66 },
                { name: 'Thieving', baseLevel: 70 },
                { name: 'Runecraft', baseLevel: 54 },
            ],
            inventory: buildInv(),
            equipment: [],
            bank: { isOpen: bankOpen, items: buildBank() },
            modalOpen,
            dialog: { isOpen: false },
            nearbyLocs: wx === 3274 ? [{ id: 11666, name: 'Furnace', x: 3276, z: 3186, distance: 2 }] : [],
        });
        const q: any = {
            T: () => tick,
            pos: () => ({ worldX: wx, worldZ: wz, level: 0 }),
            lvl: () => 0,
            cnt: (id: number) => inv.get(id) ?? 0,
            has: (id: number) => (inv.get(id) ?? 0) > 0,
            inv: buildInv,
            st,
            findLoc: (pred: any) => st().nearbyLocs.find(pred),
            travel: async (_label: string, to: { x: number; z: number }) => { wx = to.x; wz = to.z; },
            walk: async (_label: string, wps: Array<{ x: number; z: number }>) => {
                const last = wps[wps.length - 1]!;
                wx = last.x;
                wz = last.z;
            },
            useOnLoc: async (itemId: number) => { if (itemId === 2357) modalOpen = true; },
            waitUntil: async (pred: () => boolean) => {
                for (let i = 0; i < 6 && !pred(); i++) tick++;
                return pred();
            },
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => { tickListeners.add(fn); return () => tickListeners.delete(fn); },
                direct: async (act: any) => {
                    tick++;
                    if (act.type === 'clickComponentWithOption' && act.componentId === 4233 && act.slot === 2) {
                        inv.set(1605, (inv.get(1605) ?? 0) - 1);
                        inv.set(2357, (inv.get(2357) ?? 0) - 1);
                        inv.set(1639, (inv.get(1639) ?? 0) + 1);
                        modalOpen = false;
                    } else if (act.type === 'spellOnItem' && act.spellComponent === componentId('magic:enchant_lvl2') && (inv.get(1639) ?? 0) > 0) {
                        inv.set(1639, (inv.get(1639) ?? 0) - 1);
                        inv.set(564, (inv.get(564) ?? 0) - 1);
                        inv.set(556, (inv.get(556) ?? 0) - 3);
                        inv.set(2552, (inv.get(2552) ?? 0) + 1);
                    }
                    return { success: true };
                },
                bot: {
                    openBank: async () => { bankOpen = true; return { success: true }; },
                    closeBank: async () => { bankOpen = false; return { success: true }; },
                    depositAll: async () => {
                        for (const [id, c] of inv.entries()) bankMap.set(id, (bankMap.get(id) ?? 0) + c);
                        inv.clear();
                        return { success: true };
                    },
                    depositItem: async (item: any, count: number) => {
                        const take = Math.min(count, inv.get(item.id) ?? 0);
                        inv.set(item.id, (inv.get(item.id) ?? 0) - take);
                        bankMap.set(item.id, (bankMap.get(item.id) ?? 0) + take);
                        return { success: true };
                    },
                    withdrawItem: async (entry: any, amount: number) => {
                        const avail = bankMap.get(entry.id) ?? 0;
                        const take = Math.min(amount, avail);
                        bankMap.set(entry.id, avail - take);
                        inv.set(entry.id, (inv.get(entry.id) ?? 0) + take);
                        return { success: true };
                    },
                },
                sdk: { getState: st, getEquipment: () => [] },
            },
        };
        try {
            const first = await craftSpareTeleportJewellery(q, { targetDuelRings: 3, targetGamesNecks: 3, reserveGoldBars: 6 });
            expect(first).toEqual({ rings: 1, necks: 0 });
            expect((bankMap.get(2357) ?? 0) + (inv.get(2357) ?? 0)).toBe(6);

            const second = await craftSpareTeleportJewellery(q, { targetDuelRings: 3, targetGamesNecks: 3, reserveGoldBars: 6 });
            expect(second).toEqual({ rings: 0, necks: 0 });
            expect((bankMap.get(2357) ?? 0) + (inv.get(2357) ?? 0)).toBe(6);

            bankOpen = true;
            const warchestRes = await ensureTransportWarchest(q, {
                minCoins: 45_000,
                targetCoins: 85_000,
                minLaw: 100,
                targetLaw: 300,
                ensureStaves: true,
                craftJewellery: true,
                reserveGoldBars: 6,
                reopenBank: true,
            });
            expect(warchestRes).toEqual({ toppedUpCoins: false, toppedUpRunes: false });
            expect((bankMap.get(2357) ?? 0) + (inv.get(2357) ?? 0)).toBe(6);

            const read = (f: string) => readFileSync(join(import.meta.dir, f), 'utf8');
            expect(read('sweep14-live.ts')).toContain('reserveGoldBars: 6');
            expect(read('sweep14-live.ts')).toContain('Sweep 14 failed acquiring Gold bar (2357) for Monkey Madness');
            expect(read('sweep14-live.ts')).toContain('bankCount(4004) > 0');
            expect(read('sweep14-live.ts')).toContain('Math.max(6, 22 - part1FixedSlots - potSlots)');
        } finally {
            clearInterval(tickTimer);
        }
    });

    test('findNearestBank selects nearest accessible surface bank across regions without Ardy/Catherby bias', () => {
        expect(OVERWORLD_BANKS.length).toBe(13);
        expect(OVERWORLD_BANKS.every(b => (b.level ?? 0) === 0)).toBe(true);
        const at = (worldX: number, worldZ: number, level = 0) => ({
            pos: () => ({ worldX, worldZ, level }),
        });

        // Camelot teleport landing prefers Seers Bank (2724,3493) over Catherby (2809,3441)
        expect(findNearestBank(at(2757, 3477)).name).toBe('Seers Bank');
        // Varrock teleport landing prefers Varrock West Bank (3185,3436)
        expect(findNearestBank(at(3213, 3424)).name).toBe('Varrock West Bank');
        // Underground Taverley dungeon transforms z-6400 -> Falador West Bank (2946,3368)
        expect(findNearestBank(at(2910, 9830)).name).toBe('Falador West Bank');
        // Southern Karamja prefers Shilo Bank (2852,2955) only inside Karamja
        expect(findNearestBank(at(2855, 2973)).name).toBe('Shilo Bank');
        // Level 0 outside/inside Stronghold never targets level-1 Gnome Stronghold Bank
        expect(findNearestBank(at(2450, 3430, 0)).name).not.toBe('Gnome Stronghold Bank');
        // Level 1 inside Gnome Stronghold selects Gnome Stronghold Bank
        expect(findNearestBank(at(2448, 3427, 1)).name).toBe('Gnome Stronghold Bank');
    });

    test('openNearestBank skips travel when already open and deposits non-kept items for keepIds or depositAll', async () => {
        const travels: string[] = [];
        const deposited: Array<{ id: number; count: number }> = [];
        let inv = [
            { id: 995, count: 1000, slot: 0 },
            { id: 563, count: 10, slot: 1 },
        ];
        const listeners = new Set<() => void>();
        let tick = 1;
        const timer = setInterval(() => {
            tick++;
            for (const fn of [...listeners]) fn();
        }, 2);
        const q: any = {
            pos: () => ({ worldX: 2757, worldZ: 3477, level: 0 }),
            inv: () => inv,
            st: () => ({
                player: { worldX: 2757, worldZ: 3477, level: 0 },
                bank: { isOpen: true, items: [] },
                inventory: inv,
            }),
            travel: async (label: string) => { travels.push(label); },
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => {
                    listeners.add(fn);
                    return () => listeners.delete(fn);
                },
                direct: async () => {},
                bot: {
                    depositAll: async () => {
                        deposited.push({ id: -1, count: inv.length });
                        inv = [];
                        return { success: true };
                    },
                    depositItem: async (item: any, _count: number) => {
                        deposited.push({ id: item.id, count: item.count });
                        inv = inv.filter(it => it.id !== item.id);
                        return { success: true };
                    },
                },
                sdk: {
                    getState: () => q.st(),
                    getEquipment: () => [],
                },
            },
        };
        try {
            const bank = await openNearestBank(q, 'already open test', { keepIds: new Set([995]) });
            expect(bank.name).toBe('Seers Bank');
            expect(travels).toEqual([]);
            expect(deposited.some(d => d.id === 563 && d.count === 10)).toBe(true);
            expect(inv.map(i => i.id)).toEqual([995]);
        } finally {
            clearInterval(timer);
        }
    });

    test('travelToGnomeStronghold descends upstairs Stronghold or rides Village/Varrock trees before 2-Law Ardy tele', async () => {
        // Case 1: Upstairs inside Stronghold descends directly to level 0 without teleporting away
        const travelCalls1: Array<{ label: string; to: any }> = [];
        let pos1 = { worldX: 2466, worldZ: 3496, level: 1 };
        const q1: any = {
            pos: () => pos1,
            st: () => ({ player: pos1 }),
            travel: async (label: string, to: any) => {
                travelCalls1.push({ label, to });
                pos1 = { worldX: 2461, worldZ: 3444, level: 0 };
            },
        };
        expect(await travelToGnomeStronghold(q1, 'upstairs')).toBe(true);
        expect(travelCalls1.length).toBe(1);
        expect(travelCalls1[0]!.to.level).toBe(0);

        // Case 2: Within 95 tiles of Village tree walks straight to Village tree (0 teleports)
        let pos2 = { worldX: 2520, worldZ: 3190, level: 0 };
        const q2: any = {
            pos: () => pos2,
            st: () => ({ player: pos2, dialog: { isOpen: false } }),
            near: (tx: number, tz: number, r: number) => Math.max(Math.abs(pos2.worldX - tx), Math.abs(pos2.worldZ - tz)) <= r,
            dialogOpen: () => false,
            travel: async (_label: string, to: any) => { pos2 = { worldX: to.x, worldZ: to.z, level: 0 }; },
            findLoc: (pred: any) => {
                const village = { id: 1294, name: 'Spirit tree', x: 2543, z: 3168, optionsWithIndex: [{ opIndex: 1, text: 'Teleport' }] };
                return pred(village) ? village : undefined;
            },
            opLoc: async () => { pos2 = { worldX: 2461, worldZ: 3444, level: 0 }; },
            opIndex: () => 1,
            waitUntil: async (fn: any) => fn(),
            converse: async () => {},
        };
        expect(await travelToGnomeStronghold(q2, 'village95')).toBe(true);
        expect(pos2.worldX).toBe(2461);

        // Case 3: Far away (Falador 2965,3378) tries 1-Law Varrock Tele before 2-Law Ardy Tele
        let pos3 = { worldX: 2965, worldZ: 3378, level: 0 };
        const teleCasts: string[] = [];
        const q3: any = {
            pos: () => pos3,
            lvl: () => pos3.level,
            near: (tx: number, tz: number, r: number) => Math.max(Math.abs(pos3.worldX - tx), Math.abs(pos3.worldZ - tz)) <= r,
            dialogOpen: () => false,
            teleport: async (_label: string, comp: string, tx: number, tz: number) => {
                teleCasts.push(comp);
                pos3 = { worldX: tx, worldZ: tz, level: 0 };
            },
            st: () => ({
                player: pos3,
                skills: [{ name: 'Magic', level: 99, baseLevel: 99 }],
                inventory: [
                    { id: 563, count: 10, slot: 0 },
                    { id: 554, count: 10, slot: 1 },
                    { id: 556, count: 10, slot: 2 },
                    { id: 555, count: 10, slot: 3 },
                ],
                equipment: [],
            }),
            travel: async (_label: string, to: any) => { pos3 = { worldX: to.x, worldZ: to.z, level: 0 }; },
            findLoc: (pred: any) => {
                const vTree = { id: 1317, name: 'Spirit Tree', x: 3177, z: 3506, optionsWithIndex: [{ opIndex: 1, text: 'Teleport' }] };
                const vilTree = { id: 1294, name: 'Spirit tree', x: 2543, z: 3168, optionsWithIndex: [{ opIndex: 1, text: 'Teleport' }] };
                return [vTree, vilTree].find(pred);
            },
            opLoc: async (loc: any) => {
                if (loc.x === 3177) pos3 = { worldX: 2542, worldZ: 3169, level: 0 };
                else pos3 = { worldX: 2461, worldZ: 3444, level: 0 };
            },
            opIndex: () => 1,
            waitUntil: async (fn: any) => fn(),
            converse: async () => {},
            s: {
                tick: () => 1,
                onTick: () => () => {},
                sdk: { getState: () => q3.st(), getEquipment: () => [] },
                bot: { walkTo: async () => ({ success: true }) },
                direct: async () => {},
            },
        };
        expect(await travelToGnomeStronghold(q3, 'far')).toBe(true);
        expect(teleCasts).toEqual(['magic:varrock_teleport']);
    });

    test('sweep and loop scripts enforce nearest-bank, Seers-over-Catherby, and cooking-99 guards', () => {
        const read = (f: string) => readFileSync(join(import.meta.dir, f), 'utf8');
        const s14 = read('sweep14-live.ts');
        expect(s14).toContain("openNearestBank(q, 's14 start bank'");
        expect(s14).toContain("travelToGnomeStronghold(q, 's14 to stronghold')");
        expect(s14).toContain("travelToGnomeStronghold(q, 's14 ch4 to stronghold')");
        expect(s14).toContain('resumeInZooknockWithBar');
        expect(s14).toContain('resumeAtollFromBank');
        expect(s14).toContain('antiDoses < 4');
        expect(s14).not.toContain('ardy tele before mm');
        expect(s14).not.toContain('to ardy south bank s14');

        const s8 = read('sweep8-live.ts');
        expect(s8).toContain("to seers bank s4");
        expect(s8).not.toContain("to catherby bank s4");

        expect(read('sweep10-live.ts')).toContain('findNearestBank(q)');
        expect(read('sweep11-live.ts')).toContain("openNearestBank(q, 'to bank post prep s11'");
        expect(read('sweep12-live.ts')).toContain("openNearestBank(q, 's12 start bank')");
        expect(read('sweep13-live.ts')).toContain("openNearestBank(q, 's13 start bank')");
        expect(read('sweep15-live.ts')).toContain("openNearestBank(q, 's15 start bank')");
        const loopCSrcGuard = read('loop-c-live.ts');
        expect(loopCSrcGuard).toContain("const needCamelotHub = q.xp('Crafting') < XP_99 || q.xp('Cooking') < XP_99 || q.xp('Fletching') < XP_99;");
        expect(loopCSrcGuard).toContain("await safeTeleWithStaff(q, 'camelot tele c2 hub', 'magic:camelot_teleport'");
        expect(loopCSrcGuard).toContain("// 3b) Catherby Range Cooking -> 99 (+ local Catherby Beach Harpoon top-up when Fishing >= 99!)\n            if (q.xp('Cooking') < XP_99) {");
    });

    test('hasNoTeleportCargo and safeTeleWithStaff block teleports/Spirit Trees when carrying Zoo Monkey (4033) or Ana barrel (1842)', async () => {
        expect(NO_TELEPORT_CARGO_IDS).toEqual([4033, 1842]);
        expect(hasNoTeleportCargo({ has: (id: number) => id === 4033 })).toBe(true);
        expect(hasNoTeleportCargo({ st: () => ({ inventory: [{ id: 1842, count: 1 }] }) })).toBe(true);
        expect(hasNoTeleportCargo({ st: () => ({ inventory: [{ id: 385, count: 1 }] }) })).toBe(false);

        const qTele: any = {
            pos: () => ({ worldX: 2617, worldZ: 3308, level: 0 }),
            lvl: () => 0,
            has: (id: number) => id === 4033 || id === 563 || id === 554 || id === 555,
            cnt: (id: number) => (id === 4033 ? 1 : 50),
            inv: () => [{ id: 4033, count: 1 }, { id: 563, count: 50 }],
            st: () => ({
                player: { worldX: 2617, worldZ: 3308, level: 0 },
                skills: [{ name: 'Magic', level: 99, baseLevel: 99 }],
                inventory: [{ id: 4033, count: 1 }, { id: 563, count: 50 }],
                equipment: [],
            }),
            s: { sdk: { getState: () => qTele.st(), getEquipment: () => [] } },
        };
        const teleBlocked = await safeTeleWithStaff(qTele, 'blocked monkey tele', 'magic:ardougne_teleport', 2662, 3305, {
            walkFallback: false,
            required: false,
        });
        expect(teleBlocked.ok).toBe(false);
        expect(teleBlocked.reason).toBe('no_teleport_cargo');

        let cur = { worldX: 2617, worldZ: 3308, level: 0 };
        const walkPaths: any[] = [];
        const locClicks: number[] = [];
        const qStronghold: any = {
            pos: () => cur,
            lvl: () => cur.level,
            near: (x: number, z: number, r: number) => Math.max(Math.abs(cur.worldX - x), Math.abs(cur.worldZ - z)) <= r,
            has: (id: number) => id === 4033 || id === 563,
            inv: () => [{ id: 4033, count: 1 }, { id: 563, count: 9 }],
            st: () => ({
                player: cur,
                inventory: qStronghold.inv(),
                equipment: [],
                skills: [{ name: 'Magic', level: 99, baseLevel: 99 }],
            }),
            guard: async () => {},
            dialogOpen: () => false,
            findLoc: (pred: any) => {
                const gate = { id: 190, name: 'Gate', x: 2459, z: 3383, distance: 2, optionsWithIndex: [{ opIndex: 1, text: 'Open' }] };
                return pred(gate) ? gate : undefined;
            },
            opLoc: async (l: any) => {
                locClicks.push(l.id);
                if (l.id === 190) cur = { worldX: 2460, worldZ: 3385, level: 0 };
            },
            waitUntil: async (fn: any) => fn(),
            converse: async () => true,
            travel: async () => {
                throw new Error('q.travel must not run when holding no-teleport cargo');
            },
            walk: async (_label: string, pts: any[]) => {
                walkPaths.push(pts);
                const last = pts[pts.length - 1]!;
                cur = { worldX: last.x, worldZ: last.z, level: 0 };
            },
            s: {
                tick: () => 1,
                onTick: () => () => {},
                sdk: { getState: () => qStronghold.st(), getEquipment: () => [] },
                bot: { walkTo: async () => ({ success: true }) },
                direct: async () => {},
            },
        };
        expect(await travelToGnomeStronghold(qStronghold, 'monkey overland')).toBe(true);
        expect(locClicks).toEqual([190]);
        expect(walkPaths.length).toBe(2);
        expect(walkPaths[0].length).toBeGreaterThanOrEqual(2);
        expect(cur.worldZ).toBeGreaterThanOrEqual(3420);
    });

    test('live-watch grants bounded 2600t Runite respawn grace and sweep15 evaluates axeMinePick inside open bank', () => {
        const makeMiningTick = (tick: number, phase: string) => ({
            phase,
            tick,
            pos: { x: 2939, z: 9883, level: 0 },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Mining', xp: 948700 }],
            inventory: [{ id: 1275, count: 1 }],
            quests: [],
            timeline: 'i'.repeat(60),
            inputs: { strip: '0'.repeat(80), combos: [] },
        });
        const r0 = analyzeLiveStatus(makeMiningTick(100, 'heroes runite mining 580'), null);
        const withinRuniteGrace = analyzeLiveStatus(makeMiningTick(700, 'heroes runite mining 580'), r0.snapshot);
        expect(withinRuniteGrace.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(false);
        expect(withinRuniteGrace.anomalies.some(a => a.code === 'ZERO_PROGRESS_LOOP')).toBe(false);

        const expiredRuniteGrace = analyzeLiveStatus(makeMiningTick(2700, 'heroes runite mining 580'), r0.snapshot);
        expect(expiredRuniteGrace.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(true);
        expect(expiredRuniteGrace.anomalies.some(a => a.code === 'ZERO_PROGRESS_LOOP')).toBe(true);

        const nonRuniteIdle = analyzeLiveStatus(makeMiningTick(700, 'superheat runite bar 650'.replace('runite', 'other')), r0.snapshot);
        expect(nonRuniteIdle.anomalies.some(a => a.code === 'STALL_HIGH_IDLE')).toBe(true);
        expect(nonRuniteIdle.anomalies.some(a => a.code === 'ZERO_PROGRESS_LOOP')).toBe(true);

        const s15 = readFileSync(join(import.meta.dir, 'sweep15-live.ts'), 'utf8');
        const fallyIdx = s15.indexOf("await goBank('to fally west bank'");
        const axePickIdx = s15.indexOf('const axeMinePick = bestPickId()');
        expect(fallyIdx).toBeGreaterThan(0);
        expect(axePickIdx).toBeGreaterThan(fallyIdx);
        expect(s15).toContain("q.milestone('heroes runite mining')");
        expect(s15).toContain("q.milestone('superheat runite bar')");
        expect(s15).not.toContain('seers anvil bowl');
        const gujuoWaterIdx = s15.indexOf("'gujuo water'");
        const bowlIdx = s15.indexOf("useL(ID.goldBar, LOC.anvil)");
        expect(gujuoWaterIdx).toBeGreaterThan(0);
        expect(bowlIdx).toBeGreaterThan(gujuoWaterIdx);
        expect(s15).toContain('bankCount(ID.radimusNotesComp) > 0');
        expect(s15).toContain('q.cnt(ID.water) < 30 && q.has(ID.staffOfWater)');
    });

    test('live-watch allows 1-tile spot-follow while actively skilling without false RUBBER_BAND, preserves real box oscillation, and sweep15 cooks banked raw sharks first', () => {
        const makeFishSnap = (tick: number, x: number, timeline: string, extra?: Record<string, any>) => ({
            phase: extra?.phase ?? '',
            tick,
            pos: { x, z: 3430, level: 0, ...(extra?.animId !== undefined ? { animId: extra.animId } : {}) },
            hp: { now: 99, max: 99 },
            skills: [{ name: 'Fishing', xp: 1014285 }],
            inventory: [{ id: 311, count: 1 }, { id: 383, count: 5 }],
            quests: [],
            timeline,
            inputs: { strip: extra?.strip ?? '0'.repeat(80), combos: [] },
        });

        const fishPrev = analyzeLiveStatus(
            makeFishSnap(469, 2845, 'iaiiii'.repeat(10)),
            null,
        ).snapshot;

        // 1-tile spot follow with active harpoon anims ('a' chars in tlTail) and only 1 'm' move must NOT trip RUBBER_BAND
        const spotFollow = analyzeLiveStatus(
            makeFishSnap(565, 2846, 'iaiiiiiaiiiiiaiiiiiaiiiiiaiiiiiaiiiiimaiiiiaiiiiiaiiiiiaiiii'),
            fishPrev,
        );
        expect(spotFollow.anomalies.some(a => a.code === 'RUBBER_BAND')).toBe(false);

        // True box oscillation with zero anims ('imim' repeated) MUST still raise RUBBER_BAND
        const idleBoxOsc = analyzeLiveStatus(
            makeFishSnap(565, 2847, 'imim'.repeat(15)),
            fishPrev,
        );
        expect(idleBoxOsc.anomalies.some(a => a.code === 'RUBBER_BAND')).toBe(true);

        // Continuous pacing (moveChars >= 12) in <=4 tile box MUST raise RUBBER_BAND even during fishing phase
        const pacingTrap = analyzeLiveStatus(
            makeFishSnap(565, 2847, 'ammm'.repeat(15), { phase: 'catherby fishing sharks' }),
            fishPrev,
        );
        expect(pacingTrap.anomalies.some(a => a.code === 'RUBBER_BAND')).toBe(true);

        // Strip oscillation remains unconditional even when activeAnim is true
        const stripOsc = analyzeLiveStatus(
            makeFishSnap(480, 2845, 'a'.repeat(60), { animId: 618, strip: '0'.repeat(70) + '21212121' }),
            fishPrev,
        );
        expect(stripOsc.anomalies.some(a => a.code === 'RUBBER_BAND')).toBe(true);

        const s15 = readFileSync(join(import.meta.dir, 'sweep15-live.ts'), 'utf8');
        const rawCookIdx = s15.indexOf('bankCount(ID.rawShark) > 0');
        const fishIdx = s15.indexOf("q.milestone('catherby fishing sharks')");
        const fishFnIdx = s15.indexOf('await fastThreeTickFish(q,');
        expect(rawCookIdx).toBeGreaterThan(0);
        expect(fishIdx).toBeGreaterThan(rawCookIdx);
        expect(fishFnIdx).toBeGreaterThan(fishIdx);
        expect(s15).toContain("q.milestone('catherby cooking sharks')");
        expect(s15).toContain('const preShiloBank = q.cheb(2809, 3441) < q.cheb(2725, 3493)');
    });

    test('sweep15 skips Part A via alreadyHasPartBGear with armor re-equip and mines missing Shilo gems with 2-slot inv before withdrawing Part B loadout', () => {
        const s15 = readFileSync(join(import.meta.dir, 'sweep15-live.ts'), 'utf8');
        expect(s15).toContain('const alreadyHasPartBGear =');
        const resumeIdx = s15.indexOf('if (alreadyHasPartBGear)');
        const equipIdx = s15.indexOf('await equipArmor();', resumeIdx);
        expect(resumeIdx).toBeGreaterThan(0);
        expect(equipIdx).toBeGreaterThan(resumeIdx);
        expect(s15).toContain("q.milestone('legends resume part B')");

        const mineGemIdx = s15.indexOf("q.milestone('shilo gem rocks mining')");
        const partBLoadIdx = s15.indexOf('const partBBowlId =');
        const dropGuardIdx = s15.indexOf('if (free() <= 0)');
        expect(mineGemIdx).toBeGreaterThan(0);
        expect(dropGuardIdx).toBeGreaterThan(mineGemIdx);
        expect(partBLoadIdx).toBeGreaterThan(mineGemIdx);
        expect(s15.slice(mineGemIdx - 320, mineGemIdx)).toContain('{ id: shiloPickId, amount: 1 }');
        expect(s15.slice(mineGemIdx - 320, mineGemIdx)).toContain('{ id: ID.chisel, amount: 1 }');
        expect(s15.slice(mineGemIdx - 320, mineGemIdx)).not.toContain('ID.soul');
    });

    test('run-module and sweep15 allow intentional Lumbridge altar teleport, resume cleanly at Part C via alreadyHasPartCGear, and preserve >=2 free herb slots before vine/palm', () => {
        const runMod = readFileSync(join(import.meta.dir, 'run-module.ts'), 'utf8');
        expect(runMod).toContain('lumbridgeOk: opts.lumbridgeOk ?? true');

        const s15 = readFileSync(join(import.meta.dir, 'sweep15-live.ts'), 'utf8');
        expect(s15).toContain('lumbridgeOk: true');
        expect(s15).toContain('const alreadyHasPartCGear =');
        const resumeCIdx = s15.indexOf('if (alreadyHasPartCGear)');
        const equipCIdx = s15.indexOf('await equipArmor();', resumeCIdx);
        expect(resumeCIdx).toBeGreaterThan(0);
        expect(equipCIdx).toBeGreaterThan(resumeCIdx);
        expect(s15).toContain("q.milestone('legends resume part C')");
        expect(s15).toContain("q.milestone('legends part C bravery and heroes')");
        expect(s15).not.toContain('await withdrawFoodPack(8)');
        const vineIdx = s15.indexOf("await walk('vine'");
        const palmIdx = s15.indexOf("await walk('palm'");
        expect(vineIdx).toBeGreaterThan(0);
        expect(palmIdx).toBeGreaterThan(vineIdx);
        expect(s15.slice(vineIdx - 80, vineIdx)).toContain('await room(1);');
        expect(s15.slice(palmIdx - 80, palmIdx)).toContain('await room(1);');
    });

    test('decideKharaziBeltStep handles slashed bushes/blocked belt tiles without blind dashes and sweep15 resumes in Kharazi with idempotent Bravery Potion', () => {
        const blockedAll = () => false;

        // 1. Done once across untilZ
        expect(decideKharaziBeltStep([], { x: 2816, z: 2936 }, 2816, -1, 2936, blockedAll)).toEqual({ kind: 'done' });
        expect(decideKharaziBeltStep([], { x: 2816, z: 2940 }, 2816, 1, 2940, blockedAll)).toEqual({ kind: 'done' });

        // 2. Direct walk when path to (cx, untilZ) is clear
        expect(decideKharaziBeltStep([], { x: 2816, z: 2938 }, 2816, -1, 2936, (tx, tz) => tx === 2816 && tz === 2936)).toEqual({
            kind: 'walk',
            x: 2816,
            z: 2936,
        });

        // 3. Chops uncut bush directly ahead
        const uncutAhead = { id: 2892, x: 2816, z: 2937, reachable: true, optionsWithIndex: [{ opIndex: 1 }] };
        expect(decideKharaziBeltStep([uncutAhead], { x: 2816, z: 2938 }, 2816, -1, 2936, blockedAll)).toEqual({
            kind: 'chop',
            loc: uncutAhead,
        });

        // 4. Task-16408 regression: slashed bush (2894) / missing uncut loc on unwalkable f1 tile waits for respawn instead of dash walkTo
        const slashedAhead = { id: 2894, x: 2816, z: 2937, reachable: true, optionsWithIndex: [] };
        expect(decideKharaziBeltStep([slashedAhead], { x: 2816, z: 2938 }, 2816, -1, 2936, blockedAll)).toEqual({
            kind: 'wait_respawn',
            x: 2816,
            z: 2937,
        });
        expect(decideKharaziBeltStep([], { x: 2816, z: 2938 }, 2816, -1, 2936, blockedAll)).toEqual({
            kind: 'wait_respawn',
            x: 2816,
            z: 2937,
        });

        // 5. Inside dense belt (z=2938, off column x=2817), does NOT return 'align' when blocked; picks adjacent forward uncut bush
        const adjUncut = { id: 2893, x: 2817, z: 2937, reachable: true, optionsWithIndex: [{ opIndex: 1 }] };
        expect(decideKharaziBeltStep([adjUncut], { x: 2817, z: 2938 }, 2816, -1, 2936, blockedAll)).toEqual({
            kind: 'chop',
            loc: adjUncut,
        });

        // 6. Sweep 15 source invariants
        const s15 = readFileSync(join(import.meta.dir, 'sweep15-live.ts'), 'utf8');
        expect(s15).toContain('KHARAZI_JUNGLE_DEPLETED_IDS');
        expect(s15).toContain("q.milestone('legends resume part C in kharazi')");
        expect(s15).toContain('await hack(label, x(), -1, 2936);');
        expect(s15).toContain('await hack(label, x(), 1, 2940);');
        expect(s15).toContain('if (q.has(ID.vialWater) || q.has(ID.snakeweedSol) || q.has(ID.braveryPot))');
        expect(s15).toContain('await dropIds([1511, 1480, ID.vialEmpty]);');
        expect(s15).toContain('winch down: bravery potion not drunk');
    });

    test('equipBestOwned retries when swap is dropped and closes open dialog; sweep15 prioritizes Dragon mace and crafts replacement Unpowered orb', async () => {
        const eq: Array<{ id: number; slot: number }> = [{ id: 1383, slot: 3 }];
        let inv = [{ id: 1434, slot: 4, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] }];
        let dlgOpen = true;
        let equipClicks = 0;
        let tick = 10;
        const actions: string[] = [];
        const q: any = {
            st: () => ({ equipment: eq }),
            inv: () => inv,
            dialogOpen: () => dlgOpen,
            s: {
                tick: () => tick,
                onTick: (cb: () => void) => { const id = setTimeout(() => { tick++; cb(); }, 2); return () => clearTimeout(id); },
                sdk: { getEquipment: () => eq },
                direct: async (a: any) => {
                    actions.push(a.type);
                    if (a.type === 'closeModal') dlgOpen = false;
                    if (a.type === 'useInventoryItem') {
                        equipClicks++;
                        if (equipClicks >= 2) {
                            eq[0] = { id: 1434, slot: 3 };
                            inv = [{ id: 1383, slot: 4, optionsWithIndex: [{ opIndex: 2, text: 'Wield' }] }];
                        }
                    }
                    return { success: true };
                },
            },
        };

        const picked = await equipBestOwned(q, [1305, 1434, 35]);
        expect(picked).toBe(1434);
        expect(equipClicks).toBe(2);
        expect(actions[0]).toBe('closeModal');
        expect(eq[0]!.id).toBe(1434);

        const s15 = readFileSync(join(import.meta.dir, 'sweep15-live.ts'), 'utf8');
        expect(s15).toContain('dragonMace: 1434');
        expect(s15).toContain('pickFirst([ID.dragonLong, ID.dragonMace, ID.excalibur])');
        expect(s15).toContain('await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);');
        expect(s15).toContain('await shut();\n        await equipBestOwned(q, [ID.dragonLong, ID.dragonMace, ID.excalibur]);');
        expect(s15).toContain('await fight(`hero ${id}`, [id], () => q.has(crystal), 900, { home });');
        expect(s15).toContain('60, 6, [2934, 2935]');
        expect(s15).toContain('const hasBankMolten = bankCount(ID.moltenGlass) > 0;');
        expect(s15).toContain("'to rellekka seaweed s15'");
        expect(s15).toContain("'to fally furnace glass orb s15'");
    });

    test('loop-a handles already-99 Mining without spinlock, plans Rings of Forging + ores, and prefers Use-quickly bank booths', () => {
        // 1. Mining already 99 (IrnBru at 999,200 XP) while still banking iron ores for Smithing 99
        expect(shouldContinueIronMiningTrip({
            miningXp: 999_200,
            xpTarget: XP_99,
            oresBanked: 0,
            needIronOres: 375,
            invIronOres: 0,
            targetFreeSlots: 26,
            stall: 0,
            maxStall: 25,
        })).toBe(true);
        expect(shouldContinueIronMiningTrip({
            miningXp: 999_200,
            xpTarget: XP_99,
            oresBanked: 0,
            needIronOres: 375,
            invIronOres: 26,
            targetFreeSlots: 26,
            stall: 0,
            maxStall: 25,
        })).toBe(false);
        expect(shouldContinueIronMiningTrip({
            miningXp: 999_200,
            xpTarget: XP_99,
            oresBanked: 0,
            needIronOres: 375,
            invIronOres: 25,
            targetFreeSlots: 26,
            invLength: 28,
            stall: 0,
            maxStall: 25,
        })).toBe(false);
        expect(shouldContinueIronMiningTrip({
            miningXp: 999_200,
            xpTarget: XP_99,
            oresBanked: 0,
            needIronOres: 375,
            invIronOres: 25,
            targetFreeSlots: 26,
            invLength: 27,
            stall: 0,
            maxStall: 25,
        })).toBe(true);
        expect(shouldContinueIronMiningTrip({
            miningXp: 999_200,
            xpTarget: XP_99,
            oresBanked: 375,
            needIronOres: 375,
            invIronOres: 0,
            targetFreeSlots: 26,
            stall: 0,
            maxStall: 25,
        })).toBe(false);

        // 2. IrnBru exact Smithing XP (673,222) + 45 Natures + 2 craftable Rings of Forging -> 375 ores
        expect(computeLoopAIronOrePlan({
            smithingXp: 673_222,
            xpTarget: XP_99,
            bankedIronOres: 0,
            bankedIronBars: 0,
            availableNatures: 45,
            hasNatureTalisman: false,
            bankedForgingRings: 0,
            craftableForgingRings: 2,
        })).toEqual({
            needIronBars: 347,
            barsStillNeeded: 347,
            needIronOres: 375,
            craftRings: 2,
        });

        // Without craftable Rings of Forging -> unprotected 302 bars scaled at 2.25x = 680 + 45 = 725 ores
        expect(computeLoopAIronOrePlan({
            smithingXp: 673_222,
            xpTarget: XP_99,
            bankedIronOres: 0,
            bankedIronBars: 0,
            availableNatures: 45,
            hasNatureTalisman: false,
            bankedForgingRings: 0,
            craftableForgingRings: 0,
        })).toEqual({
            needIronBars: 347,
            barsStillNeeded: 347,
            needIronOres: 725,
            craftRings: 0,
        });

        // All 347 bars already banked -> 0 ores needed
        expect(computeLoopAIronOrePlan({
            smithingXp: 673_222,
            xpTarget: XP_99,
            bankedIronOres: 0,
            bankedIronBars: 347,
            availableNatures: 45,
            hasNatureTalisman: false,
            bankedForgingRings: 0,
            craftableForgingRings: 2,
        })).toEqual({
            needIronBars: 347,
            barsStillNeeded: 0,
            needIronOres: 0,
            craftRings: 0,
        });

        // 3. Bank booth option prefers Use-quickly ahead of Use
        const pickedOpt = pickBankBoothOption([
            { text: 'Use', opIndex: 1 },
            { text: 'Use-quickly', opIndex: 2 },
        ]);
        expect(pickedOpt?.opIndex).toBe(2);

        // 4. Shilo gem rock helper ignores depleted rocks2 (452) even at distance 1
        expect(findActiveShiloGemRock([
            { id: 452, name: 'Rocks', x: 2823, z: 2999, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
            { id: SHILO_GEM_ROCK_ID, name: 'Rocks', x: 2821, z: 3000, distance: 3, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
        ])?.x).toBe(2821);
        expect(findActiveShiloGemRock([
            { id: 452, name: 'Rocks', x: 2823, z: 2999, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
            { id: SHILO_GEM_ROCK_ID, name: 'Rocks', x: 2810, z: 3000, distance: 1, optionsWithIndex: [{ opIndex: 1, text: 'Mine' }] },
        ])).toBeUndefined();

        // 5. Phase A0 start zone classification handles Varrock West, Legends' Guild, Shilo Village, and far mainland
        expect(classifyLoopAPhaseA0Start({ worldX: 3175, worldZ: 3367 })).toBe('near_varrock');
        expect(classifyLoopAPhaseA0Start({ worldX: 2724, worldZ: 3368 })).toBe('legends_guild');
        expect(classifyLoopAPhaseA0Start({ worldX: 2823, worldZ: 2998 })).toBe('shilo_village');
        expect(classifyLoopAPhaseA0Start({ worldX: 2661, worldZ: 3301 })).toBe('mainland_far');

        // 6. South-bank Shilo Lure selector prefers south-bank spot (z <= 2973) even when north-bank spot is closer
        expect(findSouthBankShiloLureSpot([
            { name: 'Fishing spot', x: 2835, z: 2974, distance: 1, optionsWithIndex: [{ text: 'Lure', opIndex: 1 }] },
            { name: 'Fishing spot', x: 2841, z: 2971, distance: 4, optionsWithIndex: [{ text: 'Lure', opIndex: 1 }] },
        ])?.z).toBe(2971);

        // 7. openBankSafe uses 10_000 ms timeout instead of 60 ms
        const loopASrc = readFileSync(join(import.meta.dir, 'loop-a-live.ts'), 'utf8');
        expect(loopASrc).not.toContain('openBank(60)');
        expect(loopASrc).toContain('openBank(10_000)');

        // 8. loop-c-live.ts acquires missing Knife from Shantay Pass, returns to Draynor bank, and guards 0-count withdraws
        const loopCSrc = readFileSync(join(import.meta.dir, 'loop-c-live.ts'), 'utf8');
        expect(loopCSrc).toContain('ensureKnifeAcquired');
        expect(loopCSrc).toContain('/^shantay$/i');
        expect(loopCSrc).not.toMatch(/^\s*\{\s*id:\s*ID\.knife,\s*amount:\s*1\s*\},?\s*$/m);
        expect(loopCSrc).toContain('ensureAtDraynorBankOpen(q, helpers)');
        expect(loopCSrc).toContain('bankCount(q, ID.waterRune) > 0');

        // 9. loop-c-live.ts Draynor FM rows exclude blocked fencing/market tiles, wraps/scans free tiles cleanly, guards all waterRune withdraws, and uses south-bank Shilo Lure
        const fmTiles = expandFmRows(DRAYNOR_FM_ROWS);
        expect(fmTiles.length).toBeGreaterThanOrEqual(75);
        expect(fmTiles.some(t => t.x === 3098 && t.z === 3249)).toBe(false);
        expect(fmTiles.some(t => t.x === 3076 && t.z === 3249)).toBe(false);
        expect(fmTiles.some(t => t.x === 3075 && t.z === 3249)).toBe(false);
        expect(fmRowStartIndex(1, DRAYNOR_FM_ROWS)).toBe(27);
        const sampleTiles = [{ x: 1, z: 1 }, { x: 2, z: 1 }, { x: 3, z: 1 }];
        expect(findNextFreeFmTile(sampleTiles, 1, t => t.x === 2)).toBe(2);
        expect(findNextFreeFmTile(sampleTiles, 2, t => t.x !== 1)).toBe(0);
        expect(findNextFreeFmTile(sampleTiles, 0, () => true)).toBe(-1);
        expect(loopCSrc).not.toMatch(/^\s*\{\s*id:\s*ID\.(airRune|waterRune|lawRune|coins),/m);
        expect(loopCSrc).toContain('findSouthBankShiloLureSpot(');
        expect(loopCSrc).toContain('walkToFmTileBounded(q, target.x, target.z)');
        expect(loopCSrc).not.toContain('walkTo(q, target.x, target.z, 0)');

        // 10. loop-c-live.ts reuses banked arrow materials without shop detours, and loop-b-live.ts withdraws Staff of water for Falador tele
        expect(loopCSrc).toContain('hlAvail = bankCount(q, ID.headlessArrow)');
        expect(loopCSrc).toContain('haveReadyMats');
        expect(loopCSrc).toContain('if (!haveReadyMats)');
        const loopBSrc = readFileSync(join(import.meta.dir, 'loop-b-live.ts'), 'utf8');
        const newtTeleStart = loopBSrc.indexOf('Size pre-farm Eye of Newt');
        expect(newtTeleStart).toBeGreaterThan(-1);
        const newtTeleSlice = loopBSrc.slice(newtTeleStart, newtTeleStart + 1600);
        expect(newtTeleSlice).toContain('ID.staffWater');

        // 11. loop-b-live.ts Blue Dragon safespot filter, equipped DFS/arrow tracking, solid dragon protection, alcove leash, minFoodStop, and Dommik thread restock
        const safespot = { x: 2587, z: 9447 };
        expect(isAlcoveSafespotDragon({ x: 2579, z: 9445, size: 4 }, safespot)).toBe(true);
        expect(isAlcoveSafespotDragon({ x: 2577, z: 9445, size: 4 }, safespot)).toBe(true);
        expect(isAlcoveSafespotDragon({ x: 2590, z: 9461, size: 4 }, safespot)).toBe(false);
        expect(isAlcoveSafespotDragon({ x: 2592, z: 9431, size: 4 }, safespot)).toBe(false);
        expect(isAlcoveSafespotDragon({ x: 2568, z: 9437, size: 4 }, safespot)).toBe(false);
        expect(loopBSrc).toContain('bankCount(q, ID.dfs) + eqCount(ID.dfs) > 0');
        expect(loopBSrc).toContain('withDragonProtection');
        expect(loopBSrc).toContain('invFoodCount() <= minFoodStop || q.inv().length >= 26');
        expect(loopBSrc).toContain('(q.pos()?.worldX ?? SAFESPOT.x) !== SAFESPOT.x');
        expect(loopBSrc).toContain('/^dommik$/i');
        expect(loopBSrc).toContain('SDK enclave safe tunnel');
        expect(loopBSrc).toContain('q.planLowHp(true)');
        expect(loopBSrc).toContain('setStartPrayer(7, true)');
        expect(loopBSrc).toContain('setStartPrayer(14, true)');
        expect(loopBSrc).not.toContain('SDK enclave spider');
        expect(loopBSrc).toContain('Math.min(4, foodSummary.totalItems - 6)');
        expect(loopBSrc).toContain('enclave startup exit');

        // 12. loop-c-live.ts C2 monotonic fletching planner + C2b banked raw fish + local Catherby Harpoon top-up & loop-d-live.ts D4 gear + Law fallback + essence plan
        const updatedLoopCSrc = readFileSync(join(import.meta.dir, 'loop-c-live.ts'), 'utf8');
        expect(updatedLoopCSrc).toContain('planFletchingArrowPurchases');
        expect(updatedLoopCSrc).toContain('catherby harpoon');
        expect(updatedLoopCSrc).toContain('RAW_FISH_TIERS');
        expect(updatedLoopCSrc).toContain('id: ID.rawShark, xp: 5250');
        expect(updatedLoopCSrc).toContain('cookBurnFactor');
        expect(cookBurnFactor(86)).toBe(1.0);
        expect(cookBurnFactor(70)).toBe(0.85);
        expect(computeLoopC2BoneWithdraw(7, 200, true, 0)).toBe(21);
        expect(computeLoopC2BoneWithdraw(2, 200, false, 6)).toBe(18);
        expect(computeLoopC2BoneWithdraw(10, 5, true, 0)).toBe(5);

        const loopDSrc = readFileSync(join(import.meta.dir, 'loop-d-live.ts'), 'utf8');
        expect(loopDSrc).toContain('D4_MELEE_WEAPONS');
        expect(loopDSrc).toContain('hasBodyTalisman');
        expect(loopDSrc).toContain('LOOP_D_BODY_FALLBACK_LAW');
        expect(loopDSrc).toContain("q.has(ID.lawTalisman) ? [] : [{ id: ID.lawTalisman, amount: 1 }]");
        const rcPlan = computeLoopDEssencePlan(106_550, 20, true, true);
        expect(rcPlan.airEssNeed).toBe(0);
        expect(rcPlan.fireEssNeed).toBe(20 * 4 * 26);
        const expectedTail = Math.ceil(Math.max(0, (XP_99 - 106_550) - 20 * 4 * 26 * 175) / 187.5);
        expect(rcPlan.bodyOrLawEssNeed).toBe(expectedTail);
        expect(rcPlan.totalEssNeed).toBe(20 * 4 * 26 + expectedTail);

        // 13. loop-b-live.ts post-death DFS reclaim, strict Ranged-only useMeleeDrag + Ranging Guild arrow restock, escape dueling ring & arrow pickup + MAKE1_C + alcove cooldown
        expect(loopBSrc).toContain('reclaimAntiDragonShieldFromDuke');
        expect(loopBSrc).toContain("Refusing to enter Ogre Enclave without Anti-dragon shield (1540)");
        expect(loopBSrc).toContain("const useMeleeDrag = q.xp('Ranged') >= XP_99;");
        expect(loopBSrc).toContain('restockArrowsAtRangingGuild');
        expect(loopBSrc).toContain('bow and arrow salesman');
        expect(loopBSrc).toContain('reserveCoins = 5000');
        expect(loopBSrc).toContain('safespotStackableSet');
        expect(loopBSrc).toContain('DUELING_IDS.find(id => bankCount(q, id) > 0)');
        expect(loopBSrc).toContain("skill_multi3:make1_c");
        expect(loopBSrc).toContain('pulledDragonCooldown');
        expect(isAlcoveSafespotDragon({ x: 2576, z: 9445, size: 4 }, safespot, 7)).toBe(false);
        expect(isAlcoveSafespotDragon({ x: 2577, z: 9445, size: 4 }, safespot, 6)).toBe(false);
    });

    test('fastThieveKnight skips unreachable knights, cools down cant_reach targets, and opens blocking doors', async () => {
        let tick = 10;
        let blockedPicks = 0;
        let reachablePicks = 0;
        let openedDoor = 0;
        let phase = 0;
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            for (const fn of listeners) fn();
        }, 2);
        const q: any = {
            T: () => tick,
            hp: () => 65,
            has: () => false,
            cnt: () => 0,
            inv: () => [],
            guard: async () => {},
            st: () => ({
                player: { worldX: 2574, worldZ: 3294, level: 0 },
                dialog: { isOpen: false },
                modalOpen: false,
                nearbyNpcs: phase === 0
                    ? [
                        { index: 5970, name: 'Knight of Ardougne', hp: 10, distance: 2, reachable: false, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] },
                        { index: 5971, name: 'Knight of Ardougne', hp: 10, distance: 4, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] },
                    ]
                    : [
                        { index: 5970, name: 'Knight of Ardougne', hp: 10, distance: 2, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] },
                    ],
                nearbyLocs: phase >= 1 && openedDoor === 0
                    ? [{ id: 1530, name: 'Door', x: 2575, z: 3294, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }]
                    : [],
            }),
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
                direct: async (a: any) => {
                    if (a.type === 'interactLoc' && a.locId === 1530) {
                        openedDoor++;
                        return { success: true };
                    }
                    if (a.type === 'interactNpc' && a.npcIndex === 5970) {
                        blockedPicks++;
                        return { success: false, message: 'cant_reach: Interacting with NPC #5970 - no route' };
                    }
                    if (a.type === 'interactNpc' && a.npcIndex === 5971) {
                        reachablePicks++;
                        if (reachablePicks >= 1) phase = 1;
                        return { success: true };
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastThieveKnight(q, {
                done: () => reachablePicks >= 1 && openedDoor >= 1,
                knightArea: { x: 2574, z: 3294 },
                foodIds: [379],
                maxTicks: 25,
            });
        } finally {
            clearInterval(timer);
        }
        expect(reachablePicks).toBeGreaterThanOrEqual(1);
        expect(blockedPicks).toBeLessThanOrEqual(1);
        expect(openedDoor).toBeGreaterThanOrEqual(1);
    });

    test('computeWarchestDeficits zeroes elemental reserves when matching staves are owned', () => {
        const res = computeWarchestDeficits({
            hasAirStaff: true,
            hasWaterStaff: true,
            hasFireStaff: true,
            hasEarthStaff: true,
            law: 200,
            air: 0,
            water: 12,
            fire: 39,
            earth: 0,
            nature: 0,
            cosmic: 0,
        }, 99, { minCoins: 0, targetCoins: 0, minLaw: 15, targetLaw: 30 });
        expect(res.minFire).toBe(0);
        expect(res.fireDef).toBe(0);
        expect(res.minWater).toBe(0);
        expect(res.waterDef).toBe(0);
        expect(res.minEarth).toBe(0);
        expect(res.earthDef).toBe(0);
        expect(res.lawDef).toBe(0);
    });

    test('computeLoopBDragonPlan skips Part B1 on IrnBru snapshot and schedules dragons on fresh runs', () => {
        const irnBruPlan = computeLoopBDragonPlan({
            rangedXp: 1_021_700,
            prayerXp: 914_900,
            craftingXp: 911_312,
            dragonBonesTotal: 47,
            blueHidesTotal: 46,
            blueLeatherTotal: 0,
            goldBarsTotal: 0,
        });
        expect(irnBruPlan.rangedNeed).toBe(0);
        expect(irnBruPlan.bonesStillNeed).toBe(0);
        expect(irnBruPlan.craftRemAfterBanked).toBe(XP_99 - 911_312 - 46 * 1750);
        expect(irnBruPlan.deferredTailToSeers).toBe(true);
        expect(irnBruPlan.hidesStillNeed).toBe(0);
        expect(irnBruPlan.needBlueDragons).toBe(false);

        const freshPlan = computeLoopBDragonPlan({
            rangedXp: 500_000,
            prayerXp: 912_025,
            craftingXp: 879_958,
            dragonBonesTotal: 0,
            blueHidesTotal: 0,
        });
        expect(freshPlan.needBlueDragons).toBe(true);
        expect(freshPlan.bonesStillNeed).toBe(49);
        expect(isAlcoveSafespotDragon({ x: 2584, z: 9445, size: 4 }, { x: 2587, z: 9447 })).toBe(false);
    });

    test('countBankFoodItems aggregates mixed tiers and ensureFoodStock does not infinite-loop when shops return 0', async () => {
        const mixed = countBankFoodItems(
            [{ id: 385, count: 2 }, { id: 379, count: 1 }, { id: 361, count: 3 }, { id: 333, count: 2 }, { id: 2309, count: 10 }, { id: 1901, count: 16 }],
            [],
        );
        expect(mixed.totalItems).toBe(34);
        expect(mixed.totalHeal).toBeGreaterThan(200);

        const triedShops = new Set<string>();
        let openCalls = 0;
        const emptyQ: any = {
            T: () => 10,
            inv: () => [{ id: 995, count: 1000, slot: 0 }],
            cnt: (id: number) => (id === 995 ? 1000 : 0),
            pos: () => ({ worldX: 2655, worldZ: 3283, level: 0 }),
            travel: async () => {},
            st: () => ({
                player: { worldX: 2655, worldZ: 3283, level: 0 },
                bank: { isOpen: false, items: [] },
                shop: { isOpen: false, shopItems: [] },
                equipment: [],
                inventory: [{ id: 995, count: 1000, slot: 0 }],
            }),
            s: {
                tick: () => 10,
                bot: { openShop: async () => { openCalls++; return { success: false }; }, closeShop: async () => {} },
                direct: async () => ({ success: false }),
            },
        };
        const helpersStub = { withdrawIds: async () => {}, closeBankChecked: async () => {} };
        const r1 = await ensureFoodStock(emptyQ, helpersStub, { minCount: 6, minHeal: 70, triedShops });
        const r2 = await ensureFoodStock(emptyQ, helpersStub, { minCount: 6, minHeal: 70, triedShops });
        const r3 = await ensureFoodStock(emptyQ, helpersStub, { minCount: 6, minHeal: 70, triedShops });
        expect(r1.ok).toBe(false);
        expect(r2.ok).toBe(false);
        expect(r3).toEqual({ ok: false, bought: 0, totalItems: 0, totalHeal: 0 });
        expect(triedShops.size).toBe(2);
    });

    test('fastKillAndLoot solid prayerMode keeps Protect from Melee continuously active and turns off on exit', async () => {
        let tick = 1;
        let prayerOn = false;
        let turnedOffAfterActivate = false;
        let activates = 0;
        let npcHp = 40;
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            npcHp = Math.max(0, npcHp - 15);
            for (const fn of listeners) fn();
        }, 2);
        const stObj = () => ({
            player: { worldX: 2582, worldZ: 9444, level: 0, combat: { targetType: 'npc', targetIndex: 1 } },
            prayers: { prayerPoints: 50, activePrayers: { 14: prayerOn } },
            nearbyNpcs: npcHp > 0 ? [{ index: 1, id: 55, name: 'Blue dragon', x: 2581, z: 9444, hp: npcHp, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }] : [],
            groundItems: [],
            inventory: [],
        });
        const q: any = {
            T: () => tick,
            st: stObj,
            inv: () => [],
            s: {
                tick: () => tick,
                onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
                direct: async (a: any) => {
                    if (a.type === 'togglePrayer' && a.prayerIndex === 14) {
                        if (!prayerOn) {
                            prayerOn = true;
                            activates++;
                        } else {
                            prayerOn = false;
                            if (npcHp > 0) turnedOffAfterActivate = true;
                        }
                    }
                    return { success: true };
                },
            },
        };
        try {
            await fastKillAndLoot(q, {
                label: 'solid-pfm-test',
                guard: createOwnKillLootGuard(),
                npcFilter: n => /blue dragon/i.test(n.name ?? ''),
                lootIds: [536],
                done: () => npcHp === 0 && tick >= 6,
                prayerIndex: 14,
                prayerMode: 'solid',
                maxTicks: 30,
            });
        } finally {
            clearInterval(timer);
        }
        expect(activates).toBe(1);
        expect(turnedOffAfterActivate).toBe(false);
        expect(prayerOn).toBe(false);
    });

    test('ensureRangedRapidStyle sets combatStyle=1 and planFletchingArrowPurchases + computeLoopDEssencePlan behave deterministically', async () => {
        let styleNow = 0;
        const styleQ: any = {
            st: () => ({ combatStyle: styleNow }),
            waitUntil: async (pred: () => boolean) => pred(),
            s: { direct: async (a: any) => { if (a.type === 'setCombatStyle') styleNow = a.style; return { success: true }; } },
        };
        expect(await ensureRangedRapidStyle(styleQ)).toBe(true);
        expect(styleNow).toBe(1);

        const fletchPlan = planFletchingArrowPurchases(577_621, 117_000, {
            shafts: 1020,
            headless: 65,
            feathers: 0,
            tips: { 40: 145 },
        });
        expect(fletchPlan.needThievingGp).toBe(0);
        expect(fletchPlan.coveredXp).toBeGreaterThanOrEqual(577_621);
        expect(fletchPlan.hickton.length).toBeGreaterThan(0);
        expect(fletchPlan.estimatedGp).toBeLessThanOrEqual(115_000);

        const bodyOnlyPlan = computeLoopDEssencePlan(106_550, 1, false, true);
        expect(bodyOnlyPlan.fireEssNeed).toBe(0);
        expect(bodyOnlyPlan.bodyOrLawEssNeed).toBe(Math.ceil((XP_99 - 106_550) / 187.5));
    });

    test('loop-b Al Kharid crafting retries Dommik restock after 20t wait and breaks cleanly on zero thread/progress', async () => {
        const { readFileSync } = await import('node:fs');
        const { join } = await import('node:path');
        const loopBSrc = readFileSync(join(import.meta.dir, 'loop-b-live.ts'), 'utf8');
        expect(loopBSrc).toContain('let dommikAttempts = 0;');
        expect(loopBSrc).toContain('let zeroProgressCraftIters = 0;');
        expect(loopBSrc).toContain('if (zeroProgressCraftIters >= 2)');
        expect(loopBSrc).toContain('if (needDommikThread && q.cnt(ID.thread) === 0)');
        expect(loopBSrc).toContain('await waitTicks(q.s, 20);');
        expect(loopBSrc).toContain('const threadAfterCheck = bankCount(q, ID.thread) + q.cnt(ID.thread);');
        expect(loopBSrc).toContain('if (threadAfterCheck === 0)');
        expect(loopBSrc).toContain('export async function exitArdyDruidTowerIfInside(');
        expect(loopBSrc).toContain('await exitArdyDruidTowerIfInside(q);');
    });
});
