import { describe, expect, test } from 'bun:test';
import { RELOG_LOGIN_TICKS, RELOG_PENALTY_TICKS } from '../../core/src/relog-cost';
import { levelForXp } from '../../core/src/xp-curve';
import {
    BALL_OF_WOOL,
    boardClockTicks,
    BRONZE_SWORD,
    buyShearsAndChisel,
    CHISEL,
    chooseSpinAction,
    COINS,
    completeSheepShearer,
    crossAlKharidTollGate,
    earliestShornSheep,
    EXPECTED_CRAFTING_XP,
    expectedSpinTicks,
    FRED_COMPLETE_PLAN,
    FRED_GIVE_PLAN,
    FRED_START_PLAN,
    GEM_TRADER,
    isAtGemTraderReady,
    QUEST_WOOL,
    SHEARS,
    SHEEP_COMPLETE_STAGE,
    SHEEP_REGROW_TICKS,
    SHEEP_REWARD_XP,
    SHEEP_VARP,
    shearSheepSolo,
    SHORTBOW,
    shouldRelogForRegrowth,
    SPIN_MAKE10_WOOL,
    SPIN_MAKE1_WOOL,
    SPIN_MAKEX_WOOL,
    SPIN_WOOL_XP,
    spinWoolFast,
    starterDropSlots,
    TOLL_GATE_PLAN,
    WOOL,
    shutDoorBy,
} from '../src/gather/sheep-solo';

type InvItem = { slot: number; id: number; name: string; count: number };

function makeHarness(init: {
    x?: number;
    z?: number;
    level?: number;
    inv?: InvItem[];
    craftXp?: number;
    varps?: Record<number, number>;
    shopOpen?: boolean;
    shopItems?: { slot: number; id: number; count: number }[];
    locs?: { id: number; name: string; x: number; z: number; level?: number; distance: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] }[];
    npcs?: { id: number; name: string; index: number; x: number; z: number; distance: number; optionsWithIndex: { text: string; opIndex: number }[] }[];
}) {
    let tick = 0;
    const listeners = new Set<() => void>();
    const actions: { tick: number; type: string; payload: any }[] = [];
    const clientWrites: { tick: number; opcode: number; arg: number }[] = [];
    let pendingOpcode = -1;

    const varps: number[] = [];
    for (const [k, v] of Object.entries(init.varps ?? {})) varps[Number(k)] = v;

    const state = {
        player: { worldX: init.x ?? 3222, worldZ: init.z ?? 3222, level: init.level ?? 0, runEnergy: 100 },
        inventory: [...(init.inv ?? [])],
        craftXp: init.craftXp ?? 0,
        shopOpen: init.shopOpen ?? false,
        shopItems: [...(init.shopItems ?? [])],
        locs: [...(init.locs ?? [])],
        npcs: [...(init.npcs ?? [])],
        dialog: null as { isOpen: boolean; isWaiting?: boolean; text?: string; options: { index: number; text: string; componentId?: number }[] } | null,
        gameMessages: [] as { tick: number; text: string }[],
    };

    let onActionHook: ((type: string, payload: any) => void) | undefined;
    let onFlushHook: ((writes: { opcode: number; arg: number }[]) => void) | undefined;
    let flushBuf: { opcode: number; arg: number }[] = [];

    const client = {
        var: varps,
        chatModalId: 4882,
        writeOpcode(op: number) { pendingOpcode = op; },
        out: {
            p2(val: number) {
                const entry = { tick, opcode: pendingOpcode, arg: val };
                clientWrites.push(entry);
                flushBuf.push({ opcode: pendingOpcode, arg: val });
            },
        },
        flush() {
            const batch = flushBuf;
            flushBuf = [];
            onFlushHook?.(batch);
        },
    };

    const session: any = {
        client,
        tick: () => tick,
        onTick(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        direct: async (a: any) => {
            actions.push({ tick, type: a.type, payload: a });
            onActionHook?.(a.type, a);
            return { success: true };
        },
        sdk: {
            getState: () => ({
                tick,
                player: state.player,
                inventory: state.inventory,
                shop: { isOpen: state.shopOpen, shopItems: state.shopItems },
                nearbyLocs: state.locs,
                nearbyNpcs: state.npcs,
                dialog: state.dialog,
                gameMessages: state.gameMessages,
            }),
            getInventory: () => state.inventory,
            getDialog: () => state.dialog,
            getSkill: (name: string) => name === 'Crafting'
                ? { name, baseLevel: levelForXp(state.craftXp), level: levelForXp(state.craftXp), experience: state.craftXp }
                : { name, baseLevel: 1, level: 1, experience: 0 },
            getSkillXp: (name: string) => (name === 'Crafting' ? state.craftXp : 0),
            findNearbyLoc: (re: RegExp) => state.locs.find(l => re.test(l.name)),
            sendInteractLoc: async (x: number, z: number, locId: number, optionIndex: number) => {
                actions.push({ tick, type: 'interactLoc', payload: { x, z, locId, optionIndex } });
                onActionHook?.('interactLoc', { x, z, locId, optionIndex });
                return { success: true };
            },
            sendUseItemOnLoc: async (slot: number, x: number, z: number, locId: number) => {
                actions.push({ tick, type: 'useItemOnLoc', payload: { slot, x, z, locId } });
                onActionHook?.('useItemOnLoc', { slot, x, z, locId });
                return { success: true };
            },
            sendClickDialog: async (index: number) => {
                actions.push({ tick, type: 'clickDialogOption', payload: { index } });
                onActionHook?.('clickDialogOption', { index });
                return { success: true };
            },
            sendCountDialog: async (count: number) => {
                actions.push({ tick, type: 'countDialog', payload: { count } });
                onActionHook?.('countDialog', { count });
                return { success: true };
            },
            sendUseItemOnNpc: async (slot: number, npcIndex: number) => {
                actions.push({ tick, type: 'useItemOnNpc', payload: { slot, npcIndex } });
                onActionHook?.('useItemOnNpc', { slot, npcIndex });
                return { success: true };
            },
        },
        bot: {
            walkTo: async () => ({ success: true }),
        },
    };

    const step = (beforeNotify?: (t: number) => void) => {
        tick++;
        beforeNotify?.(tick);
        for (const l of [...listeners]) l();
    };

    async function drive<T>(promise: Promise<T>, maxTicks: number, onTickStep?: (t: number) => void): Promise<T> {
        let done = false;
        let result!: T;
        let err: unknown;
        const tracked = promise.then(v => { done = true; result = v; }, e => { done = true; err = e; });
        for (let i = 0; i < maxTicks && !done; i++) {
            await Promise.resolve();
            await Promise.resolve();
            if (done) break;
            step(onTickStep);
        }
        await Promise.resolve();
        if (!done) throw Error(`drive exceeded ${maxTicks} ticks`);
        await tracked;
        if (err !== undefined) throw err;
        return result;
    }

    return {
        session,
        state,
        actions,
        clientWrites,
        varps,
        tick: () => tick,
        setOnAction: (fn: (type: string, payload: any) => void) => { onActionHook = fn; },
        setOnFlush: (fn: (writes: { opcode: number; arg: number }[]) => void) => { onFlushHook = fn; },
        drive,
    };
}

describe('sheep-solo pure planning rules', () => {
    test('starterDropSlots keeps shortbow + backup sword and drops heavy junk first', () => {
        const inv = [
            { slot: 0, id: 1351 }, // bronze axe
            { slot: 1, id: 590 },  // tinderbox
            { slot: 2, id: 1171 }, // wooden shield (heaviest)
            { slot: 3, id: SHORTBOW },
            { slot: 4, id: BRONZE_SWORD },
            { slot: 5, id: 556 },  // air runes
        ];
        expect(starterDropSlots(inv)).toEqual([2, 0, 1, 5]);
    });

    test('chooseSpinAction + expectedSpinTicks prove the 79-tick hybrid minimum for 20 wool from Crafting 1', () => {
        expect(chooseSpinAction(20, 0)).toBe('make10');       // balls 1..2 -> L2 (80 XP)
        expect(chooseSpinAction(18, 125)).toBe('oplocu');     // ball 3 -> L3 (167 XP, k=1)
        expect(chooseSpinAction(17, 187.5)).toBe('make10');   // balls 4..5 -> L4 (260 XP)
        expect(chooseSpinAction(15, 312.5)).toBe('oplocu');   // ball 6 -> L5 (359 XP, k=1)
        expect(chooseSpinAction(1, 1187.5)).toBe('oplocu');   // final ball 20 (k=1)
        expect(expectedSpinTicks(QUEST_WOOL, 0, SPIN_WOOL_XP)).toBe(79);
        expect(EXPECTED_CRAFTING_XP).toBe(5000);
        expect(levelForXp(EXPECTED_CRAFTING_XP)).toBe(25);
    });

    test('shouldRelogForRegrowth enforces relogBeatsWait (6t penalty + login ticks)', () => {
        expect(shouldRelogForRegrowth(34, true)).toBe(true);
        expect(shouldRelogForRegrowth(RELOG_PENALTY_TICKS + RELOG_LOGIN_TICKS, true)).toBe(false);
        expect(shouldRelogForRegrowth(RELOG_PENALTY_TICKS + RELOG_LOGIN_TICKS + 1, true)).toBe(true);
        expect(shouldRelogForRegrowth(34, false)).toBe(false);
        expect(boardClockTicks(453, 1)).toBe(459);
    });

    test('earliestShornSheep prefers in-pen shorn sheep with oldest shear tick', () => {
        const shornAt = new Map([[10, 40], [11, 36], [12, 30]]);
        const npcs = [
            { id: 42, index: 12, distance: 3, x: 3220, z: 3260 }, // outside pen
            { id: 42, index: 10, distance: 2, x: 3200, z: 3265 }, // inside pen, shorn at 40
            { id: 42, index: 11, distance: 5, x: 3204, z: 3262 }, // inside pen, shorn at 36
        ];
        const res = earliestShornSheep(npcs, shornAt);
        expect(res.sheep?.index).toBe(11);
        expect(res.shornTick).toBe(36);
        expect(SHEEP_REGROW_TICKS).toBe(100);
    });

    test('packed dialogue plans match exact server page counts', () => {
        expect(FRED_START_PLAN.length).toBe(9);
        expect(FRED_GIVE_PLAN.length).toBe(3);
        expect(FRED_COMPLETE_PLAN.length).toBe(2);
        expect(TOLL_GATE_PLAN.length).toBe(4);
    });
});

describe('sheep-solo in-memory step execution', () => {
    test('buyShearsAndChisel sells shortbow and buys shears + chisel in one tick', async () => {
        const h = makeHarness({
            x: 3212, z: 3246,
            inv: [{ slot: 0, id: SHORTBOW, name: 'Shortbow', count: 1 }],
            shopOpen: true,
            shopItems: [
                { slot: 2, id: SHEARS, count: 2 },
                { slot: 5, id: CHISEL, count: 2 },
            ],
        });
        h.setOnAction((type, p) => {
            if (type === 'shopSell' && p.slot === 0) {
                h.state.inventory = [{ slot: 0, id: COINS, name: 'Coins', count: 20 }];
            } else if (type === 'shopBuy' && p.slot === 2) {
                const coins = h.state.inventory.find(i => i.id === COINS);
                if (coins && coins.count >= 1) {
                    coins.count -= 1;
                    h.state.inventory.push({ slot: 1, id: SHEARS, name: 'Shears', count: 1 });
                }
            } else if (type === 'shopBuy' && p.slot === 5) {
                const coins = h.state.inventory.find(i => i.id === COINS);
                if (coins && coins.count >= 1) {
                    coins.count -= 1;
                    h.state.inventory.push({ slot: 2, id: CHISEL, name: 'Chisel', count: 1 });
                }
            } else if (type === 'closeModal') {
                h.state.shopOpen = false;
            }
        });

        const res = await h.drive(buyShearsAndChisel(h.session, () => false), 10);
        expect(res).toEqual({ hasShears: true, hasChisel: true, coins: 18 });
        const shopTick = h.actions.filter(a => a.type === 'shopSell' || a.type === 'shopBuy');
        expect(shopTick.length).toBe(3);
        expect(new Set(shopTick.map(a => a.tick)).size).toBe(1);
    });

    test('spinWoolFast spins 20 wool from Crafting 1 in exact 79 ticks under server weakqueue + p_delay(2) rules', async () => {
        const inv: InvItem[] = Array.from({ length: QUEST_WOOL }, (_, slot) => ({ slot, id: WOOL, name: 'Wool', count: 1 }));
        const h = makeHarness({
            x: 3209, z: 3213, level: 1,
            inv,
            craftXp: 0,
            locs: [{
                id: 2644, name: 'Spinning wheel', x: 3209, z: 3212, level: 1, distance: 1, reachable: true,
                optionsWithIndex: [{ text: 'Spin', opIndex: 2 }],
            }],
        });

        // Simulate exact server spinning.rs2 + Player.ts tick rules (weakqueue(3)/(2), p_delay(2), advancestat modal).
        let delayedUntil = -1;
        let weakDue = -1;
        let weakRem = 0;
        let pendingOp: { kind: 'oploc2' | 'oplocu' } | null = null;

        const convertOne = () => {
            const w = h.state.inventory.find(i => i.id === WOOL);
            if (!w) return false;
            const prevLvl = levelForXp(h.state.craftXp);
            w.id = BALL_OF_WOOL;
            w.name = 'Ball of wool';
            h.state.craftXp += SPIN_WOOL_XP;
            if (levelForXp(h.state.craftXp) > prevLvl) {
                h.state.dialog = { isOpen: true, text: 'Congratulations!', options: [{ index: 0, text: 'Click here to continue' }] };
            }
            return true;
        };

        h.setOnAction((type, p) => {
            const t = h.tick() + 1; // arrives in processClientsIn of next server tick
            if (type === 'interactLoc') {
                if (t < delayedUntil) return;
                h.state.dialog = null;
                weakDue = -1;
                weakRem = 0;
                pendingOp = { kind: 'oploc2' };
            } else if (type === 'useItemOnLoc') {
                if (t < delayedUntil) return;
                h.state.dialog = null;
                weakDue = -1;
                weakRem = 0;
                pendingOp = { kind: 'oplocu' };
            } else if (type === 'clickDialogOption') {
                const chosen = h.state.dialog?.options.find(o => o.index === p.index);
                if (chosen?.componentId === SPIN_MAKE10_WOOL) {
                    h.state.dialog = null;
                    weakRem = 10;
                    weakDue = t + 3; // weakqueue(3): decremented on t (3->2), t+1 (2->1), t+2 (1->0), runs on t+3
                }
            }
        });

        const spun = await h.drive(spinWoolFast(h.session, () => false), 120, t => {
            if (weakDue === t && weakRem > 0 && !h.state.dialog?.isOpen) {
                if (convertOne()) {
                    weakRem--;
                    weakDue = weakRem > 0 ? t + 3 : -1; // weakqueue(2): runs on t+3
                }
            }
            if (pendingOp) {
                const op = pendingOp;
                pendingOp = null;
                if (op.kind === 'oploc2') {
                    h.state.dialog = {
                        isOpen: true,
                        options: [
                            { index: 0, text: 'Make 1 Wool', componentId: SPIN_MAKE1_WOOL },
                            { index: 1, text: 'Make 10', componentId: SPIN_MAKE10_WOOL },
                            { index: 2, text: 'Make X', componentId: SPIN_MAKEX_WOOL },
                        ],
                    };
                } else {
                    convertOne();
                    delayedUntil = t + 3; // p_delay(2)
                }
            }
        });

        expect(spun).toBe(QUEST_WOOL);
        expect(h.state.craftXp).toBe(1250);
        expect(h.tick()).toBe(79);
    });

    test('completeSheepShearer bursts start + give + complete and reaches QP + 5,000 Crafting XP', async () => {
        const inv: InvItem[] = [
            { slot: 0, id: CHISEL, name: 'Chisel', count: 1 },
            ...Array.from({ length: QUEST_WOOL }, (_, i) => ({ slot: i + 1, id: BALL_OF_WOOL, name: 'Ball of wool', count: 1 })),
        ];
        const h = makeHarness({
            x: 3189, z: 3273, level: 0,
            inv,
            craftXp: 1250,
            varps: { [SHEEP_VARP]: 0 },
            npcs: [{ id: 758, name: 'Fred the Farmer', index: 4, x: 3189, z: 3273, distance: 1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] }],
        });

        let giveNextAt = -1;
        let pendingStartCompleteAt = -1;
        let pendingTalkOnTick = -1;

        h.setOnFlush(writes => {
            if (writes.length === FRED_START_PLAN.length) {
                h.state.dialog = null;
                pendingStartCompleteAt = h.tick() + 2;
            } else if (writes.length === FRED_GIVE_PLAN.length) {
                h.state.dialog = null;
                // First ball delivered immediately on arrival tick, then every 2 ticks (p_delay(1)).
                giveNextAt = h.tick() + 1;
            } else if (writes.length === FRED_COMPLETE_PLAN.length) {
                h.state.dialog = null;
                const last = h.state.inventory.findIndex(i => i.id === BALL_OF_WOOL);
                if (last >= 0) h.state.inventory.splice(last, 1);
                h.state.inventory.push({ slot: 20, id: COINS, name: 'Coins', count: 60 });
                h.state.craftXp += SHEEP_REWARD_XP;
                h.varps[SHEEP_VARP] = SHEEP_COMPLETE_STAGE;
                h.state.gameMessages.push({ tick: h.tick() + 1, text: 'Quest complete: Sheep Shearer!' });
            }
        });

        h.setOnAction(type => {
            if (type === 'interactNpc') {
                pendingTalkOnTick = pendingStartCompleteAt >= h.tick() + 1 ? pendingStartCompleteAt : h.tick() + 1;
            }
        });

        const ok = await h.drive(completeSheepShearer(h.session, () => false), 80, t => {
            if (t === pendingStartCompleteAt) h.varps[SHEEP_VARP] = 1;
            if (t === pendingTalkOnTick) {
                pendingTalkOnTick = -1;
                h.state.dialog = h.varps[SHEEP_VARP] === 0
                    ? { isOpen: true, text: 'What are you doing on my land?', options: [{ index: 0, text: 'Continue' }] }
                    : { isOpen: true, text: 'How are you doing getting those balls of wool?', options: [{ index: 0, text: 'Continue' }] };
            }
            if (giveNextAt === t) {
                if ((h.varps[SHEEP_VARP] ?? 0) < 20) {
                    const idx = h.state.inventory.findIndex(i => i.id === BALL_OF_WOOL);
                    if (idx >= 0) h.state.inventory.splice(idx, 1);
                    h.varps[SHEEP_VARP] = (h.varps[SHEEP_VARP] ?? 1) + 1;
                    giveNextAt = t + 2;
                } else {
                    giveNextAt = -1;
                    h.state.dialog = { isOpen: true, text: 'I have your last ball of wool.', options: [{ index: 0, text: 'Continue' }] };
                }
            }
        });

        expect(ok).toBe(true);
        expect(h.varps[SHEEP_VARP]).toBe(SHEEP_COMPLETE_STAGE);
        expect(h.state.craftXp).toBe(EXPECTED_CRAFTING_XP);
        expect(h.tick()).toBeLessThanOrEqual(45);
        // Move to Gem Trader and verify final end-condition predicate.
        h.state.player.worldX = GEM_TRADER.x;
        h.state.player.worldZ = GEM_TRADER.z;
        expect(isAtGemTraderReady(h.session, 0)).toBe(true);
    });

    test('crossAlKharidTollGate opens gate and bursts 4-packet dialogue in 1 tick', async () => {
        const h = makeHarness({
            x: 3267, z: 3227, level: 0,
            inv: [{ slot: 0, id: COINS, name: 'Coins', count: 60 }],
            locs: [{ id: 2882, name: 'Gate', x: 3268, z: 3227, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }],
        });
        let teleportAt = -1;
        h.setOnAction(type => {
            if (type === 'interactLoc') {
                h.state.dialog = { isOpen: true, text: 'Can I come through this gate?', options: [{ index: 0, text: 'Continue' }] };
            }
        });
        h.setOnFlush(writes => {
            if (writes.length === TOLL_GATE_PLAN.length) {
                h.state.dialog = null;
                teleportAt = h.tick() + 2; // p_delay(1)
            }
        });

        const crossed = await h.drive(crossAlKharidTollGate(h.session, () => false), 20, t => {
            if (t === teleportAt) h.state.player.worldX = 3268;
        });

        expect(crossed).toBe(true);
        expect(h.state.player.worldX).toBe(3268);
        expect(h.tick()).toBeLessThanOrEqual(6);
    });

    test('shearSheepSolo relogs across the 16-sheep regrowth wall when relog is available', async () => {
        const sheepNpcs = Array.from({ length: 16 }, (_, i) => ({
            id: 43, name: 'Sheep', index: i + 1, x: 3200 + (i % 4), z: 3264 + Math.floor(i / 4), distance: 1,
            optionsWithIndex: [{ text: 'Shear', opIndex: 1 }],
        }));
        const h = makeHarness({
            x: 3202, z: 3266, level: 0,
            inv: [{ slot: 0, id: SHEARS, name: 'Shears', count: 1 }],
            varps: { 173: 1 },
            npcs: sheepNpcs,
        });
        let pendingShear: { idx: number; doneAt: number } | null = null;
        h.setOnAction((type, p) => {
            if (type === 'useItemOnNpc') {
                pendingShear = { idx: p.npcIndex, doneAt: h.tick() + 2 };
            }
        });
        const relogWaits: number[] = [];
        const res = await h.drive(
            shearSheepSolo(h.session, QUEST_WOOL, () => false, {
                relog: async wait => {
                    relogWaits.push(wait);
                    for (const n of h.state.npcs) n.id = 43; // regrown while offline
                    return h.session;
                },
            }),
            200,
            t => {
                if (pendingShear && t >= pendingShear.doneAt) {
                    const npc = h.state.npcs.find(n => n.index === pendingShear!.idx);
                    if (npc && npc.id === 43) {
                        npc.id = 42;
                        h.state.inventory.push({ slot: h.state.inventory.length, id: WOOL, name: 'Wool', count: 1 });
                    }
                    pendingShear = null;
                }
            },
        );
        expect(res.wool).toBe(QUEST_WOOL);
        expect(res.relogs).toBe(1);
        expect(relogWaits.length).toBe(1);
        expect(relogWaits[0]!).toBeGreaterThan(RELOG_PENALTY_TICKS + RELOG_LOGIN_TICKS);
    });
});

test('the door of the side room is the one to open when Fred stands behind it', () => {
    const door = (x: number, z: number, text: string) => ({ x, z, name: 'Door', optionsWithIndex: [{ text }] });
    const front = door(3189, 3275, 'Open'), side = door(3188, 3272, 'Open');
    expect(shutDoorBy([front, side], { x: 3187, z: 3273 })).toBe(side);
    expect(shutDoorBy([front, door(3188, 3272, 'Close')], { x: 3187, z: 3273 })).toBe(front);
    expect(shutDoorBy([door(3188, 3272, 'Close')], { x: 3187, z: 3273 })).toBeUndefined();
    expect(shutDoorBy([side], { x: 3187, z: 3280 })).toBeUndefined();
});
