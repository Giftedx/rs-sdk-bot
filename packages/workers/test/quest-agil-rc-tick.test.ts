import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BotAction } from '../../../vendor/rs-sdk/sdk/types';
import type { Session } from '../../core/src/inprocess';
import { weaveWhileRunning, type AgilityWeaveState } from '../src/agility/runner';
import { withdrawCarrier } from '../src/runecraft/carrier-bank';
import { exactCarrierOffer, transfer } from '../src/runecraft/carrier-trade';
import {
    CHOICE_ROOTS,
    CONTINUE_ROOTS,
    converseDialogue,
    openQuest,
} from '../../../scripts/generated/quest-lib';

type MockComponent = { id: number; layerId: number; text: string };

const cleanups: (() => void)[] = [];
afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
});

function parseInterfaceIds(): Map<string, number> {
    const raw = readFileSync(
        join(import.meta.dir, '..', '..', '..', 'vendor', 'rs-sdk', 'server', 'content', 'pack', 'interface.pack'),
        'utf8',
    );
    const out = new Map<string, number>();
    for (const line of raw.split(/\r?\n/)) {
        const [idStr, name] = line.split('=');
        if (idStr && name?.trim()) out.set(name.trim(), Number(idStr));
    }
    return out;
}

describe('quest-lib reactive dialogue and IF_SETTEXT hardening', () => {
    test('CONTINUE_ROOTS and CHOICE_ROOTS include objbox_special and multi_dupe roots without overlap', () => {
        const ids = parseInterfaceIds();
        for (const name of ['objbox1_special', 'objbox2_special', 'objbox3_special', 'objbox4_special']) {
            const id = ids.get(name);
            if (id !== undefined) {
                expect(CONTINUE_ROOTS.has(id)).toBe(true);
                expect(CHOICE_ROOTS.has(id)).toBe(false);
            }
        }
        for (const name of ['multi2dupe', 'multi3dupe', 'multi4dupe', 'multi5dupe']) {
            const id = ids.get(name);
            if (id !== undefined) {
                expect(CHOICE_ROOTS.has(id)).toBe(true);
                expect(CONTINUE_ROOTS.has(id)).toBe(false);
            }
        }
    });

    test('openQuest hooks ifMutable even when burst=false and clears pagePending immediately on chatModalId=-1', async () => {
        const ids = parseInterfaceIds();
        const objboxRoot = ids.get('objbox1') ?? ids.get('chat1')!;
        const comp: MockComponent = { id: objboxRoot + 1, layerId: objboxRoot, text: '' };
        let tick = 0;
        let planFlushed = false;
        const cbs = new Set<() => void>();
        const lite: any = {
            chatModalId: objboxRoot,
            ifMutable: () => comp,
            writeOpcode: () => {},
            out: { p1: () => {}, p2: () => {} },
            flush: () => { planFlushed = true; },
        };
        let dialogOpenFlag = false;
        const dialogState = () => ({
            isOpen: dialogOpenFlag,
            isWaiting: false,
            text: '',
            options: [{ text: 'Click here to continue', index: 0, componentId: comp.id, buttonType: 1 }],
            allComponents: [],
        });
        const session: any = {
            name: 'QuestMock',
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => {
                cbs.add(cb);
                return () => cbs.delete(cb);
            },
            client: lite,
            sdk: {
                getState: () => ({
                    player: { lifeId: 1, respawnCount: 0, worldX: 3222, worldZ: 3218, level: 0 },
                    inventory: [],
                    equipment: [],
                    recentDialogs: [],
                    gameMessages: [],
                    nearbyNpcs: [{ index: 7, name: 'Test Guide', x: 3222, z: 3219, distance: 1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
                    nearbyLocs: [],
                    dialog: dialogState(),
                }),
                getInventory: () => [],
                getEquipment: () => [],
                getDialog: dialogState,
                getSkill: (name: string) => ({ name, level: 10, baseLevel: 10 }),
                getSkillXp: () => 0,
                sendClickDialog: async () => ({ success: true }),
                clickDialogByText: async () => ({ success: true }),
                findPath: () => ({ success: true, reachedDestination: true, waypoints: [] }),
            },
            bot: {},
            direct: async (a: any) => {
                if (a?.type === 'interactNpc') dialogOpenFlag = true;
                return { success: true };
            },
        };

        const timer = setInterval(() => {
            tick++;
            for (const cb of cbs) cb();
        }, 2);
        cleanups.push(() => clearInterval(timer));

        const q = await openQuest({ session, burst: false, keepAlive: true });
        cleanups.push(() => { void q.dispose(); });

        // Reactive openQuest settles on the first post-login tick (1 tick instead of fixed 3 ticks).
        expect(q.T()).toBe(0);
        expect(tick).toBe(1);

        // Simulate a talk plan sent after talkTo opens the NPC dialog so the sendPlan IF_SETTEXT window is active.
        dialogOpenFlag = false;
        let finishedTalk = false;
        const talkPromise = q.talk(
            'test-plan',
            /Test Guide/,
            [/continue/i],
            () => finishedTalk,
            { x: 3222, z: 3218 },
            20,
            false,
            ['R'],
        );

        for (let i = 0; i < 5 && !planFlushed; i++) await Promise.resolve();
        expect(planFlushed).toBe(true);

        // While chatModalId stays valid, setting an IF_SETTEXT line records it and flags dialogOpen().
        const c = lite.ifMutable(comp.id);
        c.text = 'Hidden objbox line recorded under burst=false';
        expect(q.sawText(/Hidden objbox line recorded under burst=false/)).toBe(true);
        expect(q.dialogOpen()).toBe(true);

        // Closing the chat modal (IF_CLOSE -> chatModalId=-1) clears pagePending immediately without a 5-tick stall.
        dialogOpenFlag = false;
        lite.chatModalId = -1;
        expect(q.dialogOpen()).toBe(false);

        finishedTalk = true;
        await talkPromise;
    });

    test('converseDialogue skips click and preserves burster when planGrace sees a closed live page', async () => {
        let refused = 0;
        let clicks = 0;
        let waits = 0;
        let done = false;
        const res = await converseDialogue(
            {
                tick: () => waits,
                stopped: () => false,
                guard: async () => {},
                dialog: () => ({ isOpen: true, isWaiting: false, options: [{ text: 'Continue', index: 0, componentId: 100, buttonType: 1 }] }),
                live: () => ({ isOpen: false, isWaiting: false, options: [] }),
                click: async () => {
                    clicks++;
                    return { success: false, message: 'stale' };
                },
                planGrace: () => true,
                burstRefused: () => { refused++; },
                wait: async () => {
                    waits++;
                    if (waits >= 1) done = true;
                },
                log: () => {},
                fail: async msg => { throw Error(msg); },
            },
            [],
            () => done,
            10,
            { allowBurst: true },
        );
        expect(res).toBe(true);
        expect(clicks).toBe(0);
        expect(refused).toBe(0);
    });
});

describe('agility zero-tick-waste running weave', () => {
    function makeAgilitySession(opts: {
        tick: number;
        px: number;
        pz: number;
        magic?: number;
        fletch?: number;
        inv: { id: number; count: number; slot: number }[];
        equipment?: { id: number; count: number; slot: number }[];
        animId?: number;
        dialogOpen?: boolean;
        directSuccess?: boolean;
    }) {
        const actions: BotAction[] = [];
        const session = {
            sdk: {
                getState: () => ({
                    player: { worldX: opts.px, worldZ: opts.pz, level: 0, animId: opts.animId ?? -1 },
                    dialog: { isOpen: opts.dialogOpen ?? false },
                    equipment: opts.equipment ?? [],
                }),
                getInventory: () => opts.inv,
                getSkill: (name: string) => ({
                    level: name === 'Magic' ? (opts.magic ?? 1) : name === 'Fletching' ? (opts.fletch ?? 1) : 99,
                }),
            },
            tick: () => opts.tick,
            direct: async (action: BotAction) => {
                if (action.type === 'spellOnItem') {
                    const raw = action as Record<string, unknown>;
                    if ('itemSlot' in raw || typeof action.slot !== 'number' || typeof action.spellComponent !== 'number') {
                        throw new Error(`Invalid spellOnItem BotAction keys: ${JSON.stringify(raw)}`);
                    }
                }
                actions.push(action);
                return { success: opts.directSuccess ?? true, message: '' };
            },
        } as unknown as Session;
        return { session, actions };
    }

    test('fletches zero-delay supplies and re-asserts obstacle loc within 5 packets', async () => {
        const { session, actions } = makeAgilitySession({
            tick: 10,
            px: 3000,
            pz: 3930,
            inv: [
                { id: 52, count: 60, slot: 0 },
                { id: 314, count: 60, slot: 1 },
            ],
        });
        const weave: AgilityWeaveState = { alchReadyAt: 0, needsReclick: false, fletches: 0, alchs: 0 };
        const step = { id: 2288, x: 3004, z: 3937 };
        const did = await weaveWhileRunning(session, step, weave, { fletch: true, opIndex: 1 });
        expect(did).toBe(true);
        expect(weave.fletches).toBe(4);
        expect(actions.length).toBeLessThanOrEqual(5);
        expect(actions.filter((a: any) => a.type === 'useItemOnItem')).toHaveLength(4);
        expect(actions.at(-1)).toEqual({
            type: 'interactLoc',
            x: step.x,
            z: step.z,
            locId: step.id,
            optionIndex: 1,
            reason: 'SDK',
        });
    });

    test('skips weaving within dist <= 2 and enforces High Alch distance >= 9 and 5-tick cooldown', async () => {
        const step = { id: 2288, x: 3004, z: 3937 };
        const near = makeAgilitySession({
            tick: 10,
            px: 3002,
            pz: 3935,
            magic: 55,
            inv: [
                { id: 561, count: 10, slot: 0 },
                { id: 554, count: 50, slot: 1 },
                { id: 1319, count: 5, slot: 2 },
            ],
        });
        const weave: AgilityWeaveState = { alchReadyAt: 0, needsReclick: false, fletches: 0, alchs: 0 };
        expect(await weaveWhileRunning(near.session, step, weave, { alchIds: [1319], fletch: false })).toBe(false);
        expect(near.actions).toHaveLength(0);

        const rejected = makeAgilitySession({
            tick: 20,
            px: 2995,
            pz: 3937,
            magic: 55,
            inv: [
                { id: 561, count: 10, slot: 0 },
                { id: 554, count: 50, slot: 1 },
                { id: 1319, count: 5, slot: 2 },
            ],
            directSuccess: false,
        });
        expect(await weaveWhileRunning(rejected.session, step, weave, { alchIds: [1319], fletch: false })).toBe(false);
        expect(weave.alchs).toBe(0);
        expect(weave.alchReadyAt).toBe(0);

        const far = makeAgilitySession({
            tick: 20,
            px: 2995,
            pz: 3937,
            magic: 55,
            inv: [
                { id: 561, count: 10, slot: 0 },
                { id: 554, count: 50, slot: 1 },
                { id: 1319, count: 5, slot: 2 },
            ],
        });
        expect(await weaveWhileRunning(far.session, step, weave, { alchIds: [1319], fletch: false })).toBe(true);
        expect(weave.alchs).toBe(1);
        expect(weave.alchReadyAt).toBe(25);
        expect(weave.needsReclick).toBe(true);
        expect(far.actions).toHaveLength(1);
        expect(far.actions[0]!.type).toBe('spellOnItem');
        expect((far.actions[0] as Extract<BotAction, { type: 'spellOnItem' }>).slot).toBe(2);

        // Cooldown prevents re-casting before tick 25.
        expect(await weaveWhileRunning(far.session, step, weave, { alchIds: [1319], fletch: false })).toBe(false);
    });
});

describe('runecraft parameterized item transfer and batched carrier banking', () => {
    test('exactCarrierOffer validates arbitrary itemId values cleanly', () => {
        expect(
            exactCarrierOffer(
                { isOpen: true, screen: 'offer', partner: 'Donor', myOffer: [{ id: 536, count: 24 }], theirOffer: [], myAccepted: false, partnerAccepted: false } as any,
                true,
                'donor',
                24,
                536,
            ),
        ).toBe(true);
        expect(
            exactCarrierOffer(
                { isOpen: true, screen: 'offer', partner: 'Donor', myOffer: [{ id: 1436, count: 24 }], theirOffer: [], myAccepted: false, partnerAccepted: false } as any,
                true,
                'donor',
                24,
                536,
            ),
        ).toBe(false);
    });

    test('transfer completes handoff for parameterized non-1436 itemId', async () => {
        const BONES = 536;
        let tick = 100;
        const cbs = new Set<() => void>();
        const mkActor = (name: string, partnerName: string, initialInv: { id: number; count: number; slot: number }[]) => {
            const actorState: any = {
                tick,
                revision: 1,
                player: { worldX: 3095, worldZ: 3491, level: 0 },
                nearbyPlayers: [{ name: partnerName, index: name === 'Crafter' ? 2 : 1 }],
                inventory: initialInv,
                dialog: { isOpen: false, allComponents: [] },
                trade: { isOpen: false, screen: 'offer', partner: partnerName, myOffer: [], theirOffer: [], myAccepted: false, partnerAccepted: false },
                gameMessages: [],
            };
            const sess: any = {
                name,
                tick: () => tick,
                onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
                sdk: {
                    getState: () => actorState,
                    getInventory: () => actorState.inventory,
                    getTradeState: () => actorState.trade,
                    scanGroundItems: async () => [],
                    sendOfferItem: async () => {
                        helperState.trade.myOffer = [{ id: BONES, count: 24 }];
                        crafterState.trade.theirOffer = [{ id: BONES, count: 24 }];
                        return { success: true };
                    },
                    sendAcceptTrade: async () => {
                        actorState.trade.myAccepted = true;
                        if (crafterState.trade.myAccepted && helperState.trade.myAccepted) {
                            if (actorState.trade.screen === 'offer') {
                                crafterState.trade.screen = 'confirm';
                                helperState.trade.screen = 'confirm';
                                crafterState.trade.myAccepted = false;
                                helperState.trade.myAccepted = false;
                            } else {
                                helperState.inventory = [];
                                crafterState.inventory = [{ id: BONES, count: 24, slot: 0 }];
                                crafterState.trade.isOpen = false;
                                helperState.trade.isOpen = false;
                            }
                        }
                        return { success: true };
                    },
                },
                direct: async (action: any) => {
                    if (action.type === 'interactPlayer') {
                        crafterState.gameMessages.push({ type: 4, sender: helperState.name, text: 'wishes to trade with you.', observationId: 1, tick });
                        crafterState.trade.isOpen = true;
                        helperState.trade.isOpen = true;
                    }
                    return { success: true };
                },
            };
            return { sess, actorState };
        };

        const crafter = mkActor('Crafter', 'Helper', []);
        const helper = mkActor('Helper', 'Crafter', Array.from({ length: 24 }, (_, slot) => ({ id: BONES, count: 1, slot })));
        const crafterState = crafter.actorState;
        const helperState = helper.actorState;

        const timer = setInterval(() => {
            tick++;
            crafterState.tick = tick;
            helperState.tick = tick;
            for (const cb of cbs) cb();
        }, 2);
        cleanups.push(() => clearInterval(timer));

        const elapsed = await transfer(crafter.sess, helper.sess, () => false, 24, undefined, undefined, BONES);
        expect(elapsed).toBeGreaterThanOrEqual(0);
        expect(crafterState.inventory.reduce((n: number, i: any) => n + i.count, 0)).toBe(24);
        expect(crafterState.inventory[0].id).toBe(BONES);
        expect(helperState.inventory).toHaveLength(0);
    });

    test('carrier-bank uses batched direct packets for deposits and withdrawals when s.direct is present', async () => {
        const root = resolve(import.meta.dir, '..', '..', '..');
        const code = `
        import { mock } from 'bun:test';
        import { resolve } from 'node:path';
        let tick = 10, gen = 1;
        const cbs = new Set();
        const directActions = [];
        let invItems = [{ id: 1446, count: 1, slot: 0 }, { id: 559, count: 54, slot: 1 }];
        let bankItems = [{ id: 1436, count: 100, slot: 0 }];
        const stateObj = { tick, player: { worldX: 3094, worldZ: 3491, level: 0 }, nearbyLocs: [], bank: { isOpen: true, items: bankItems }, inventory: invItems };
        const session = {
            name: 'CarrierFastBank',
            tick: () => tick,
            onTick: cb => { cbs.add(cb); return () => cbs.delete(cb); },
            bankObservation: () => ({ generation: gen, items: bankItems }),
            direct: async action => {
                directActions.push(action);
                if (action.type === 'bankDeposit') {
                    const idx = invItems.findIndex(i => i.slot === action.slot);
                    if (idx >= 0) {
                        const [moved] = invItems.splice(idx, 1);
                        const existing = bankItems.find(b => b.id === moved.id);
                        if (existing) existing.count += moved.count;
                        else bankItems.push({ id: moved.id, count: moved.count, slot: bankItems.length });
                        stateObj.inventory = invItems;
                        stateObj.bank.items = bankItems;
                        gen++;
                    }
                } else if (action.type === 'bankWithdraw') {
                    const b = bankItems.find(i => i.slot === action.slot);
                    if (b && b.count >= action.amount) {
                        b.count -= action.amount;
                        invItems.push({ id: b.id, count: action.amount, slot: invItems.length });
                        stateObj.inventory = invItems;
                        gen++;
                    }
                }
                return { success: true };
            },
            bot: {
                openBank: async () => { gen++; return { success: true }; },
                withdrawItem: async () => { throw Error('sequential bot.withdrawItem should not run when s.direct exists'); },
            },
            sdk: {
                getState: () => stateObj,
                getInventory: () => invItems,
                getSkill: () => ({ level: 99, baseLevel: 99 }),
            },
        };
        const actualWalk = await import(resolve('packages/core/src/walk'));
        const actualWorld = await import(resolve('packages/core/src/world'));
        mock.module(resolve('packages/core/src/walk'), () => ({
            ...actualWalk,
            sessionWalker: async () => session,
            walkPath: async () => ({ ok: true }),
            walkRoute: async () => ({ ok: true }),
        }));
        mock.module(resolve('packages/core/src/world'), () => ({
            ...actualWorld,
            interactionApproach: async () => ({ x: 3094, z: 3491, level: 0 }),
        }));
        const { bankCarrier, withdrawCarrier } = await import('./packages/workers/src/runecraft/carrier-bank');
        const timer = setInterval(() => { tick++; stateObj.tick = tick; for (const cb of cbs) cb(); }, 2);
        try {
            const afterDeposit = await bankCarrier(session);
            await withdrawCarrier(session, 1436, 27);
            console.log(JSON.stringify({
                afterDeposit,
                invItems,
                depCount: directActions.filter(a => a.type === 'bankDeposit').length,
                wdCount: directActions.filter(a => a.type === 'bankWithdraw').length,
                wdAmounts: directActions.filter(a => a.type === 'bankWithdraw').map(a => a.amount),
            }));
        } finally { clearInterval(timer); }
        `;
        const child = Bun.spawnSync([process.execPath, '-e', code], { cwd: root, windowsHide: true, stdout: 'pipe', stderr: 'pipe', timeout: 10000 });
        if (child.exitCode !== 0) throw Error(child.stderr.toString() || child.stdout.toString());
        const out = JSON.parse(child.stdout.toString().trim().split(/\r?\n/).at(-1)!);
        expect(out.afterDeposit['1446']).toBe(1);
        expect(out.afterDeposit['559']).toBe(54);
        expect(out.depCount).toBe(2);
        expect(out.wdCount).toBe(5);
        expect(out.wdAmounts).toEqual([10, 10, 5, 1, 1]);
        expect(out.invItems.filter((i: any) => i.id === 1436).reduce((n: number, i: any) => n + i.count, 0)).toBe(27);
        expect(typeof withdrawCarrier).toBe('function');
    });
});
