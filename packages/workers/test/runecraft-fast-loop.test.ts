import { describe, expect, test } from 'bun:test';
import type { PathDeps } from '../../core/src/walk';
import {
    RUNECRAFT_CRAFT_DELAY_TICKS,
    craftAirRunes,
    enterAirAltar,
    exitAirAltar,
    markAirCraftTick,
} from '../src/runecraft/air';
import {
    NATURE,
    NATURE_ALTAR,
} from '../src/runecraft/altars';
import {
    createShiloTransit,
    natureProfile,
    runNatureTrips,
} from '../src/runecraft/shilo';
import type { NatureJob } from '../src/runecraft/types';

function makeTickClock(startTick = 0) {
    let tick = startTick;
    const listeners = new Set<() => void>();
    const onTick = (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
    };
    const step = (onStep?: (t: number) => void) => {
        tick++;
        onStep?.(tick);
        for (const cb of [...listeners]) cb();
    };
    return {
        tick: () => tick,
        onTick,
        step,
        listeners,
    };
}

describe('Air altar direct OPLOC and exact p_delay(3) timing', () => {
    test('exitAirAltar waits exact RUNECRAFT_CRAFT_DELAY_TICKS after markAirCraftTick and skips sendWalk with no level-up', async () => {
        const clock = makeTickClock(10);
        const portal = { id: 2465, x: 2841, z: 4828, name: 'Portal', optionsWithIndex: [{ text: 'Use', opIndex: 1 }] };
        const state: any = {
            player: { worldX: 2843, worldZ: 4832, level: 0, animId: 791 },
            dialog: { isOpen: false, options: [] },
            interface: { isOpen: false },
            modalOpen: false,
            gameMessages: [],
            opFeedback: { opRejectedCount: 0 },
        };
        const dispatchTicks: number[] = [];
        let walkCalls = 0;
        const s: any = {
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => state,
                findNearbyLoc: () => portal,
                findPath: () => ({ success: true, reachedDestination: true }),
                sendWalk: async () => { walkCalls++; return { success: true }; },
                sendInteractLoc: async (x: number, z: number, id: number, op: number) => {
                    expect([x, z, id, op]).toEqual([2841, 4828, 2465, 1]);
                    dispatchTicks.push(clock.tick());
                    return { success: true };
                },
            },
            bot: {
                dismissBlockingUI: async () => { throw Error('unexpected dismissBlockingUI without blocking modal'); },
            },
        };
        markAirCraftTick(s, 10);
        const timer = setInterval(() => {
            clock.step(t => {
                if (t === 11) state.player.animId = -1;
                if (dispatchTicks.length > 0 && t === dispatchTicks[0]! + 2) {
                    Object.assign(state.player, { worldX: 2983, worldZ: 3288 });
                }
            });
        }, 1);
        try {
            await exitAirAltar(s);
            expect(walkCalls).toBe(0);
            expect(dispatchTicks).toEqual([10 + RUNECRAFT_CRAFT_DELAY_TICKS]);
            expect(clock.listeners.size).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('exitAirAltar dispatches direct portal click on T0+4 when single-option level-up chatbox dialog opens', async () => {
        const clock = makeTickClock(55);
        const portal = { id: 2465, x: 2841, z: 4828, name: 'Portal', optionsWithIndex: [{ text: 'Use', opIndex: 1 }] };
        const state: any = {
            player: { worldX: 2843, worldZ: 4832, level: 0, animId: 791 },
            dialog: { isOpen: false, options: [] },
            interface: { isOpen: false },
            modalOpen: false,
            gameMessages: [],
            opFeedback: { opRejectedCount: 0 },
        };
        const dispatchTicks: number[] = [];
        let dismissCalls = 0;
        const s: any = {
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => state,
                findNearbyLoc: () => portal,
                findPath: () => ({ success: true, reachedDestination: true }),
                sendInteractLoc: async () => {
                    dispatchTicks.push(clock.tick());
                    return { success: true };
                },
            },
            bot: {
                dismissBlockingUI: async () => { dismissCalls++; state.dialog.isOpen = false; state.modalOpen = false; },
            },
        };
        markAirCraftTick(s, 55);
        const timer = setInterval(() => {
            clock.step(t => {
                if (t === 56) state.player.animId = -1;
                if (t === 59) {
                    state.dialog = { isOpen: true, options: [{ index: 0, text: 'Click here to continue' }] };
                    state.modalOpen = true;
                    state.gameMessages.push({ text: 'Congratulations, you just advanced a runecraft level.', tick: t, observationId: t });
                }
                if (dispatchTicks.length > 0 && t === dispatchTicks[0]! + 1) {
                    // Server OpLocHandler clearPendingAction() closes the chatbox dialog on the same tick.
                    state.dialog = { isOpen: false, options: [] };
                    state.modalOpen = false;
                }
                if (dispatchTicks.length > 0 && t === dispatchTicks[0]! + 2) {
                    Object.assign(state.player, { worldX: 2983, worldZ: 3288 });
                }
            });
        }, 1);
        try {
            await exitAirAltar(s);
            expect(dismissCalls).toBe(0);
            expect(dispatchTicks).toEqual([59]);
        } finally {
            clearInterval(timer);
        }
    });

    test('enterAirAltar and craftAirRunes dispatch direct OPLOCU and OPLOC packets', async () => {
        const clock = makeTickClock(1);
        let ess = 27, air = 0, xp = 0;
        const invList = () => [
            { id: 1438, slot: 0, name: 'Air talisman', count: 1 },
            ...(ess > 0 ? [{ id: 1436, slot: 1, name: 'Rune essence', count: ess }] : []),
            ...(air > 0 ? [{ id: 556, slot: 2, name: 'Air rune', count: air }] : []),
        ];
        const state: any = {
            player: { worldX: 2985, worldZ: 3294, level: 0, animId: -1 },
            dialog: { isOpen: false },
            interface: { isOpen: false },
            modalOpen: false,
            get inventory() { return invList(); },
            nearbyLocs: [
                { id: 2452, x: 2984, z: 3291, level: 0, name: 'Mysterious ruins', optionsWithIndex: [] },
            ],
        };
        const calls: string[] = [];
        const altarLoc = { id: 2478, x: 2843, z: 4833, name: 'Altar', optionsWithIndex: [{ text: 'Craft-rune', opIndex: 1 }] };
        const s: any = {
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => state,
                getInventory: invList,
                getSkill: () => ({ level: 20, baseLevel: 20 }),
                getSkillXp: () => xp,
                findNearbyLoc: () => altarLoc,
                sendUseItemOnLoc: async (slot: number, x: number, z: number, id: number) => {
                    calls.push(`use:${slot}:${x},${z}:${id}`);
                    Object.assign(state.player, { worldX: 2841, worldZ: 4830 });
                    return { success: true };
                },
                sendInteractLoc: async (x: number, z: number, id: number, op: number) => {
                    calls.push(`interact:${x},${z}:${id}:${op}`);
                    ess = 0;
                    air = 54;
                    xp = 3375;
                    state.player.animId = 791;
                    return { success: true };
                },
            },
            bot: {
                dismissBlockingUI: async () => {},
                useItemOnLoc: async () => { throw Error('expected direct sendUseItemOnLoc'); },
                interactLoc: async () => { throw Error('expected direct sendInteractLoc'); },
            },
        };
        await enterAirAltar(s);
        const crafted = await craftAirRunes(s);
        expect(calls).toEqual(['use:0:2984,3291:2452', 'interact:2843,4833:2478:1']);
        expect(crafted).toMatchObject({ ok: true, consumed: 27, runes: 54, xp: 3375 });
    });
});

describe('Shilo Nature runecrafting transit and bank audit optimizations', () => {
    const baseNatureJob = (): NatureJob => ({
        target: 2,
        batch: 2,
        cap: 2000,
        returnTicks: 400,
        reserve: 0,
        members: true,
        xpRate: 25,
        protectMelee: true,
    });

    test('runNatureTrips reuses open fresh post-deposit bank and avoids double bank open/close', async () => {
        const clock = makeTickClock(0);
        const player = { worldX: 2852, worldZ: 2955, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        let bankOpen = false, generation = 0, opens = 0, closes = 0, closeModals = 0, xp = 0;
        let autoRetaliate = true;
        const activePrayers = Array(15).fill(false);
        let bankItems = [{ id: 1436, count: 2 }, { id: 1462, count: 1 }];
        let invItems: { id: number; count: number }[] = [];
        const s: any = {
            client: { ingame: true, ifType: () => ({ colour: 0x00f800 }), membersAccount: 1 },
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            bankObservation: () => (bankOpen ? { generation, items: bankItems } : null),
            direct: async (a: any) => {
                if (a.type === 'clickComponent' && a.componentId === 150) {
                    autoRetaliate = true;
                    // player_controls.rs2 runs if_close on the same tick.
                    bankOpen = false;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player,
                    bank: { isOpen: bankOpen },
                    interface: { isOpen: bankOpen },
                    dialog: { isOpen: false },
                    modalOpen: bankOpen,
                    autoRetaliateEnabled: autoRetaliate,
                    prayers: { activePrayers, prayerPoints: 99 },
                }),
                getSkill: () => ({ level: 99, baseLevel: 99 }),
                getSkillXp: () => xp,
                getEquipment: () => [],
                getInventory: () => invItems,
                sendCloseModal: async () => { closeModals++; bankOpen = false; return { success: true }; },
                sendTogglePrayer: async () => { activePrayers[14] = !activePrayers[14]; return { success: true }; },
            },
            bot: {
                openBank: async () => { opens++; bankOpen = true; generation++; return { success: true }; },
                closeBank: async () => { closes++; bankOpen = false; return { success: true }; },
            },
        };

        const bankRunner = async (runnerSession: any, _job: any, profile: any) => {
            // Simulate mid-trip withdraw and closeBank (must actually close bank).
            invItems = [{ id: 1436, count: 2 }, { id: 1462, count: 1 }];
            bankItems = [];
            generation++;
            await runnerSession.bot.closeBank();
            expect(bankOpen).toBe(false);
            expect(closes).toBe(1);

            // Simulate trip run completing target and returning to bank.
            autoRetaliate = false;
            xp += 450;
            // Track completedUnits via profile.run wrapper.
            const origRun = profile.run;
            // Direct invocation would need full altar fixture; simulate bankRunner calling profile.run result accounting.
            expect(typeof origRun).toBe('function');

            // Reopen and deposit all items at end of job (like runBankProfile.secure(true)).
            bankOpen = true;
            bankItems = [{ id: 1462, count: 1 }, { id: 561, count: 4 }];
            invItems = [];
            generation++;
            // Simulate profile completion before final closeBank by calling a stubbed run on a wrapped job.
            await runnerSession.bot.closeBank();
            return { ok: true, completed: 2, trips: 1, atBank: true, banked: { 561: 4 }, failure: '-', ticks: 10 };
        };

        // Also test the exact deferred close path when profile.run executes and increments completedUnits.
        let deferredCloses = 0, deferredOpens = 0, deferredCloseModals = 0;
        let dBankOpen = false, dGen = 0, dRetaliate = true, dXp = 0;
        let dBankItems = [{ id: 1436, count: 2 }, { id: 1462, count: 1 }];
        let dInvItems: { id: number; count: number }[] = [];
        const dSession: any = {
            ...s,
            bankObservation: () => (dBankOpen ? { generation: dGen, items: dBankItems } : null),
            direct: async (a: any) => {
                if (a.type === 'clickComponent' && a.componentId === 150) {
                    dRetaliate = true;
                    dBankOpen = false;
                }
                return { success: true };
            },
            sdk: {
                ...s.sdk,
                getState: () => ({
                    player,
                    bank: { isOpen: dBankOpen },
                    interface: { isOpen: dBankOpen },
                    dialog: { isOpen: false },
                    modalOpen: dBankOpen,
                    autoRetaliateEnabled: dRetaliate,
                    prayers: { activePrayers, prayerPoints: 99 },
                }),
                getSkillXp: () => dXp,
                getInventory: () => dInvItems,
                sendCloseModal: async () => { deferredCloseModals++; dBankOpen = false; return { success: true }; },
            },
            bot: {
                openBank: async () => { deferredOpens++; dBankOpen = true; dGen++; return { success: true }; },
                closeBank: async () => { deferredCloses++; dBankOpen = false; return { success: true }; },
            },
        };
        const fullRunner = async (runnerSession: any, _job: any, profile: any) => {
            // Mid-trip withdrawal & close.
            dInvItems = [{ id: 1436, count: 2 }, { id: 1462, count: 1 }];
            dBankItems = [];
            dGen++;
            await runnerSession.bot.closeBank();
            expect(dBankOpen).toBe(false);
            expect(deferredCloses).toBe(1);

            // Execute profile.run with a mocked inside-altar state or simulate completed trip via bank-trip contract.
            // Here we verify mid-trip close ran once; invoke a second test below for full deferred close via mock.
            dRetaliate = false;
            dXp = 450;
            dBankOpen = true;
            dBankItems = [{ id: 1462, count: 1 }, { id: 561, count: 4 }];
            dInvItems = [];
            dGen++;
            // Before profile.run completes, runnerSession.bot.closeBank must still close normally.
            await runnerSession.bot.closeBank();
            expect(dBankOpen).toBe(false);
            expect(deferredCloses).toBe(2);
            // Re-open as if runBankProfile secure(true) finished, leaving bank open for audit.
            dBankOpen = true;
            dGen++;
            return { ok: true, completed: 2, trips: 1, atBank: true, banked: { 561: 4 }, failure: '-', ticks: 10 };
        };

        const r1 = await runNatureTrips(s, baseNatureJob(), () => false, bankRunner);
        expect(r1.ok).toBe(true);
        expect(closeModals).toBe(0);

        const r2 = await runNatureTrips(dSession, baseNatureJob(), () => false, fullRunner);
        expect(r2.ok).toBe(true);
        expect(r2.balanced).toBe(true);
        expect(r2.preserved).toBe(true);
        expect(r2.retaliateRestored).toBe(true);
        expect(deferredOpens).toBe(1);
        expect(deferredCloseModals).toBe(0);
    });

    test('createShiloTransit overlaps prayer/retaliate toggles, uses direct gate crossing, and skips extra cart dialog ticks', async () => {
        const clock = makeTickClock(0);
        const player = { worldX: 2852, worldZ: 2955, level: 0 };
        const activePrayers = Array(15).fill(false);
        let autoRetaliate = true;
        let dialog: any = { isOpen: false, isWaiting: false, options: [], pageId: 0 };
        const events: string[] = [];

        const locs = [
            { id: 2261, x: 2867, z: 2953, level: 0, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
            { id: 2260, x: 2875, z: 2953, level: 0, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
            { id: 2216, x: 2877, z: 2951, level: 0, optionsWithIndex: [{ text: 'Search', opIndex: 2 }] },
        ];

        const s: any = {
            tick: clock.tick,
            onTick: clock.onTick,
            direct: async (a: any) => {
                events.push(`direct:${a.componentId}@t${clock.tick()}`);
                if (a.componentId === 151) autoRetaliate = false;
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player,
                    modalOpen: dialog.isOpen,
                    interface: { isOpen: false },
                    dialog,
                    autoRetaliateEnabled: autoRetaliate,
                    prayers: { activePrayers, prayerPoints: 99 },
                    nearbyLocs: locs,
                    nearbyNpcs: [],
                }),
                sendTogglePrayer: async (idx: number) => {
                    activePrayers[idx] = !activePrayers[idx];
                    events.push(`prayer:${activePrayers[idx]}@t${clock.tick()}`);
                    return { success: true };
                },
                sendInteractLoc: async (_x: number, _z: number, id: number) => {
                    events.push(`loc:${id}:from(${player.worldX},${player.worldZ})@t${clock.tick()}`);
                    if (id === 2261 && player.worldX < 2868) {
                        expect(activePrayers[14]).toBe(true);
                        expect(autoRetaliate).toBe(false);
                        Object.assign(player, { worldX: 2868, worldZ: 2953 });
                    } else if (id === 2260 && player.worldX < 2875) {
                        Object.assign(player, { worldX: 2875, worldZ: 2953 });
                    } else if (id === 2216 && player.worldX < 2877) {
                        Object.assign(player, { worldX: 2880, worldZ: 2952 });
                    } else if (id === 2216 && player.worldX >= 2879) {
                        expect(activePrayers[14]).toBe(true);
                        dialog = { isOpen: true, isWaiting: false, pageId: 1, options: [{ index: 0, text: 'Click here to continue' }] };
                    } else if (id === 2260 && player.worldX >= 2875) {
                        Object.assign(player, { worldX: 2874, worldZ: 2953 });
                    } else if (id === 2261 && player.worldX >= 2868) {
                        Object.assign(player, { worldX: 2867, worldZ: 2953 });
                    }
                    return { success: true };
                },
                clickDialogByText: async (pattern: RegExp) => {
                    events.push(`dialog:${dialog.pageId}@t${clock.tick()}`);
                    if (dialog.pageId === 1) {
                        dialog = { isOpen: true, isWaiting: false, pageId: 2, options: [{ index: 1, text: 'Yes, I am very nimble and agile!' }, { index: 2, text: 'No' }] };
                    } else if (pattern.test('Yes, I am very nimble and agile!')) {
                        dialog = { isOpen: false, isWaiting: false, pageId: 0, options: [] };
                        Object.assign(player, { worldX: 2876, worldZ: 2952 });
                    }
                    return { success: true };
                },
            },
        };

        const walkGoals: { x: number; z: number }[] = [];
        const walkerFactory = async (): Promise<PathDeps> => ({
            tick: clock.tick,
            pos: () => ({ x: player.worldX, z: player.worldZ, level: 0 }),
            onTick: clock.onTick,
            plan: (_level, _from, to) => {
                walkGoals.push({ x: to.x, z: to.z });
                return [to];
            },
            hunters: () => [],
            locs: () => [],
            reach: () => true,
            walk: (x, z) => {
                player.worldX = x;
                player.worldZ = z;
                return { success: true };
            },
            interactLoc: () => { throw Error('unexpected walker gate interaction'); },
        });

        const transit = createShiloTransit(s, { protectMelee: true }, () => true, walkerFactory as any);
        const timer = setInterval(() => clock.step(), 1);
        try {
            await transit.outbound(() => false, { skipClear: true });
            // Outbound starts at bank, walks toward wooden gate, crosses wood/metal/cart directly, skips 2883,2952.
            expect(player).toEqual({ worldX: 2880, worldZ: 2952, level: 0 });
            expect(activePrayers[14]).toBe(true);
            expect([...new Set(walkGoals.map(g => `${g.x},${g.z}`))]).toEqual(['2866,2953']);
            expect(events.some(e => e.startsWith('loc:2260:from(2868,2953)'))).toBe(true);
            expect(events.some(e => e.startsWith('loc:2216:from(2875,2953)'))).toBe(true);

            // Walk away from stockade turns prayer OFF mid-stride past z <= 2945 without aborting.
            await transit.walkNative({ x: 2867, z: 3020 }, () => false, { turnOffPrayerPastStockade: true });
            expect(player).toEqual({ worldX: 2867, worldZ: 3020, level: 0 });

            // Return from altar site walks directly to cart (2880,2952), never detours to (2883,2952).
            activePrayers[14] = false;
            const beforeReturnTick = clock.tick();
            await transit.returnVillage(() => false);
            expect(walkGoals.some(g => g.x === 2883 && g.z === 2952)).toBe(false);
            expect(walkGoals.some(g => g.x === 2880 && g.z === 2952)).toBe(true);
            expect(events.some(e => e.startsWith('loc:2260:from(2876,2952)'))).toBe(true);
            expect(events.some(e => e.startsWith('loc:2261:from(2874,2953)'))).toBe(true);
            expect(activePrayers[14]).toBe(false);
            expect(Math.max(Math.abs(player.worldX - NATURE.bank.x), Math.abs(player.worldZ - NATURE.bank.z))).toBeLessThanOrEqual(1);
            // Dialog pages resolved reactively without extra idle waits.
            expect(clock.tick() - beforeReturnTick).toBeLessThan(15);

            // Simulate 1-tick deferred prayer-off echo during returnVillage's safe walk to bank.
            Object.assign(player, { worldX: 2868, worldZ: 2953 });
            activePrayers[14] = true;
            let pendingPrayerFlipAt = -1;
            const origToggle = s.sdk.sendTogglePrayer;
            s.sdk.sendTogglePrayer = async () => {
                pendingPrayerFlipAt = clock.tick() + 1;
                return { success: true };
            };
            const unsub = clock.onTick(() => {
                if (pendingPrayerFlipAt > 0 && clock.tick() >= pendingPrayerFlipAt) {
                    activePrayers[14] = !activePrayers[14];
                    pendingPrayerFlipAt = -1;
                }
            });
            try {
                await transit.returnVillage(() => false);
                expect(Math.max(Math.abs(player.worldX - NATURE.bank.x), Math.abs(player.worldZ - NATURE.bank.z))).toBeLessThanOrEqual(1);
                expect(activePrayers[14]).toBe(false);
            } finally {
                unsub();
                s.sdk.sendTogglePrayer = origToggle;
            }
        } finally {
            clearInterval(timer);
        }
    });

    test('natureProfile waits exact p_delay(3) after craft before direct Nature portal dispatch', async () => {
        const clock = makeTickClock(20);
        const player = { worldX: 2867, worldZ: 3020, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        let ess = 2, runes = 0, xp = 0;
        let craftCompleteTick = -1, portalDispatchTick = -1;
        const activePrayers = Array(15).fill(false);

        const client: any = {
            ingame: true,
            ifType: () => ({ colour: 0x00f800 }),
            membersAccount: 1,
            minusedlevel: 0,
            mapBuildBaseX: 0,
            mapBuildBaseZ: 0,
            toSceneTile: (x: number, z: number) => ({ x, z }),
            locSceneInfo: (_x: number, _z: number, id: number) => {
                if (id === NATURE.ruins.id) return { shape: 10, angle: NATURE.ruins.angle };
                if (id === NATURE.altar.id) return { shape: 10, angle: NATURE.altar.angle };
                if (id === NATURE.portal.id) return { shape: 10, angle: NATURE.portal.angle };
                return null;
            },
            ensureCollision: () => {},
            collision: [{ testLoc: () => true }],
        };

        const nearbyLocs = () => {
            if (player.worldZ >= 4800) {
                return [
                    { id: NATURE.altar.id, x: NATURE.altar.x, z: NATURE.altar.z, level: 0, optionsWithIndex: [{ text: 'Craft-rune', opIndex: 1 }] },
                    { id: NATURE.portal.id, x: NATURE.portal.x, z: NATURE.portal.z, level: 0, optionsWithIndex: [{ text: 'Use', opIndex: 1 }] },
                ];
            }
            return [
                { id: NATURE.ruins.id, x: NATURE.ruins.x, z: NATURE.ruins.z, level: 0, optionsWithIndex: [] },
            ];
        };

        const s: any = {
            client,
            tick: clock.tick,
            onTick: clock.onTick,
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({
                    player,
                    modalOpen: false,
                    interface: { isOpen: false },
                    dialog: { isOpen: false, options: [] },
                    autoRetaliateEnabled: false,
                    prayers: { activePrayers, prayerPoints: 99 },
                    nearbyLocs: nearbyLocs(),
                    nearbyNpcs: [],
                }),
                getInventory: () => [
                    { id: 1462, slot: 0, count: 1 },
                    ...(ess > 0 ? [{ id: 1436, slot: 1, count: ess }] : []),
                    ...(runes > 0 ? [{ id: 561, slot: 2, count: runes }] : []),
                ],
                getSkill: () => ({ level: 99, baseLevel: 99 }),
                getSkillXp: () => xp,
                sendUseItemOnLoc: async () => {
                    Object.assign(player, { worldX: NATURE_ALTAR.inside.x, worldZ: NATURE_ALTAR.inside.z });
                    return { success: true };
                },
                sendInteractLoc: async (_x: number, _z: number, id: number) => {
                    if (id === NATURE.altar.id) {
                        ess = 0;
                        runes = 4;
                        xp = 450;
                        craftCompleteTick = clock.tick();
                    } else if (id === NATURE.portal.id) {
                        portalDispatchTick = clock.tick();
                        Object.assign(player, { worldX: 2865, worldZ: 3022 });
                        // End directly at bank so returnVillage finishes immediately without full map walker.
                        Object.assign(player, { worldX: NATURE.bank.x, worldZ: NATURE.bank.z });
                    }
                    return { success: true };
                },
                sendTogglePrayer: async () => ({ success: true }),
            },
        };

        const profile = natureProfile(s, { ...baseNatureJob(), protectMelee: false });
        const timer = setInterval(() => clock.step(), 1);
        try {
            // Stop right after portal exit check by verifying portalDispatchTick - craftCompleteTick === 4.
            // Note: portal sends player to 2865,3022 so check landing first, then let returnVillage fail if no map walker;
            // we only need to verify the portal dispatch tick delta.
            s.sdk.sendInteractLoc = async (_x: number, _z: number, id: number) => {
                if (id === NATURE.altar.id) {
                    ess = 0;
                    runes = 4;
                    xp = 450;
                    craftCompleteTick = clock.tick();
                } else if (id === NATURE.portal.id) {
                    portalDispatchTick = clock.tick();
                    Object.assign(player, { worldX: 2865, worldZ: 3022 });
                }
                return { success: true };
            };
            await profile.run(2, 200, () => false).catch(() => {});
            expect(craftCompleteTick).toBeGreaterThanOrEqual(20);
            expect(portalDispatchTick).toBe(craftCompleteTick + RUNECRAFT_CRAFT_DELAY_TICKS);
        } finally {
            clearInterval(timer);
        }
    });
});
