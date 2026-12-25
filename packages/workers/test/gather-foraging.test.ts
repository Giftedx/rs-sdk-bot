// Consolidated unit tests for foraging gathering: crystal chest, feathers, flax, and ground spawns.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'bun:test';
import { bankCargo } from '../../core/src/cargo';
import type { Session } from '../../core/src/inprocess';
import { installIronmanGroundGate } from '../../core/src/ironman-ground-gate';
import { canSessionLootGroundItem, ownKillLootGuardOf } from '../../core/src/loot';
import { wildernessLevel } from '../../core/src/prayer-guard';
import { BotActions } from '../../../vendor/rs-sdk/sdk/actions';
import { FALADOR_WEST_BANK } from '../src/logistics';
import {
    CHEST_CLOSED,
    CHEST_OPEN,
    CRYSTAL_KEY,
    KEY_LOOP,
    KEY_TOOTH,
    MIN_FREE_SLOTS,
    TAVERLEY_CHEST_STAND,
    TAVERLEY_CHEST_TILE,
    UNCUT_DRAGONSTONE,
    enterPen,
    featherRunOk,
    finishPenEntry,
    nonWildernessBanks,
    parsePen,
    penTiles,
    planCrystalChest,
    runCrystalChest,
    runFlax,
    safeSpawnWalk,
    tripSize,
} from '../src/gather';
import { chickenTakenByOther, chickenTargetingSelf, parseTileArg, runFeathers, runSpawn, selectFeatherChicken, shouldPreClearSpawnPack, spawnClearKeep, spawnDepositMiss, spawnNearWalk, spawnPackFullMiss, spawnWaitOffline } from '../src/gather/foraging';

// --- Crystal chest (formerly crystal-chest.test.ts) ---
test('planCrystalChest sizes key combination and bounded opens cleanly', () => {
    expect(planCrystalChest(0, 0, 0, 2, 3, 2, 0)).toEqual({ combinePairs: 2, keysToOpen: 4 });
    expect(planCrystalChest(0, 0, 0, 3, 2, 2, 2)).toEqual({ combinePairs: 0, keysToOpen: 2 });
    expect(planCrystalChest(0, 0, 0, 1, 2, 2, 3)).toEqual({ combinePairs: 2, keysToOpen: 3 });
    expect(planCrystalChest(0, 0, 0, 0, 5, 0, 0)).toEqual({ combinePairs: 0, keysToOpen: 0 });
    expect(planCrystalChest(0, 0, 0, -1, 1, 1, 0)).toEqual({ combinePairs: 0, keysToOpen: 0 });
});

test('crystal chest constants match pinned m45_53 map placement and loot slot bound', () => {
    const pack = readFileSync(new URL('../../../vendor/rs-sdk/server/content/pack/loc.pack', import.meta.url), 'utf8');
    const objPack = readFileSync(new URL('../../../vendor/rs-sdk/server/content/pack/obj.pack', import.meta.url), 'utf8');
    const jm2 = readFileSync(new URL('../../../vendor/rs-sdk/server/content/maps/m45_53.jm2', import.meta.url), 'utf8');
    expect(pack).toContain(`${CHEST_CLOSED}=crystal_chestclosed`);
    expect(pack).toContain(`${CHEST_OPEN}=crystal_chestopen`);
    expect(objPack).toContain(`${KEY_TOOTH}=keyhalf1`);
    expect(objPack).toContain(`${KEY_LOOP}=keyhalf2`);
    expect(objPack).toContain(`${CRYSTAL_KEY}=crystal_key`);
    expect(objPack).toContain(`${UNCUT_DRAGONSTONE}=uncut_dragonstone`);
    expect(jm2).toContain(`0 ${TAVERLEY_CHEST_TILE.x - 45 * 64} ${TAVERLEY_CHEST_TILE.z - 53 * 64}: ${CHEST_CLOSED} `);
    expect(TAVERLEY_CHEST_STAND).toEqual({ x: 2914, z: 3451, level: 0 });
    expect(MIN_FREE_SLOTS).toBe(12);
});

test('runCrystalChest combines key halves, opens chest, and deposits uncut dragonstones', async () => {
    let tick = 10;
    let gen = 1;
    let open = false;
    let px = FALADOR_WEST_BANK.x;
    let pz = FALADOR_WEST_BANK.z;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    const bank: { id: number; name: string; count: number; slot: number }[] = [
        { id: KEY_TOOTH, name: 'Half of a key', count: 1, slot: 0 },
        { id: KEY_LOOP, name: 'Half of a key', count: 1, slot: 1 },
    ];
    const reindex = () =>
        inv.forEach((r, idx) => {
            r.slot = idx;
        });
    const pushInv = (id: number, name: string, count: number) => {
        inv.push({ id, name, count, slot: inv.length });
    };
    const fake = {
        name: 'ChestTester',
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        ended: new Promise(() => {}),
        bankObservation: () => (open ? { generation: gen, at: tick, items: bank.map(i => ({ ...i })) } : null),
        sdk: {
            getInventory: () => inv,
            getState: () => ({
                player: { worldX: px, worldZ: pz, level: 0, lifeId: 1, respawnCount: 0, isDead: false },
                inventory: inv,
                bank: { isOpen: open, items: bank },
                nearbyLocs: px === TAVERLEY_CHEST_STAND.x ? [{ id: CHEST_CLOSED, name: 'Crystal chest', x: 2914, z: 3452, distance: 1 }] : [],
            }),
            sendUseItemOnItem: async (a: number, b: number) => {
                const i1 = inv[a];
                const i2 = inv[b];
                if (!i1 || !i2) return { success: false };
                inv.splice(Math.max(a, b), 1);
                inv.splice(Math.min(a, b), 1);
                pushInv(CRYSTAL_KEY, 'Crystal key', 1);
                reindex();
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                open = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                open = false;
                return { success: true };
            },
            walkTo: async (x: number, z: number) => {
                px = x;
                pz = z;
                return { success: true };
            },
            withdrawItem: async (item: { id: number; name: string }, n: number) => {
                const row = bank.find(r => r.id === item.id)!;
                row.count -= n;
                if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                for (let k = 0; k < n; k++) pushInv(item.id, item.name, 1);
                gen++;
                return { success: true };
            },
            depositItem: async (item: { id: number; name: string }) => {
                const matching = inv.filter(r => r.id === item.id);
                const total = matching.reduce((n, r) => n + r.count, 0);
                for (const m of matching) inv.splice(inv.indexOf(m), 1);
                reindex();
                const row = bank.find(r => r.id === item.id);
                if (row) row.count += total;
                else bank.push({ id: item.id, name: item.name, count: total, slot: bank.length });
                gen++;
                return { success: true };
            },
            useItemOnLoc: async () => {
                const key = inv.find(r => r.id === CRYSTAL_KEY)!;
                inv.splice(inv.indexOf(key), 1);
                pushInv(UNCUT_DRAGONSTONE, 'Uncut dragonstone', 1);
                pushInv(995, 'Coins', 2000);
                reindex();
                return { success: true };
            },
        },
    } as unknown as Session;
    try {
        const res = await runCrystalChest(fake, {
            cap: 200,
            walk: async to => {
                px = to.x;
                pz = to.z;
                return { ok: true };
            },
        });
        expect(res.ok).toBe(true);
        expect(res.combined).toBe(1);
        expect(res.opened).toBe(1);
        expect(res.dragonstones).toBe(1);
        expect(res.bankDragonstones).toBe(1);
    } finally {
        clearInterval(timer);
    }
});

// --- Chicken pen feathers (formerly gather-feathers.test.ts) ---
test('a run is good when it gained feathers or the pack holds the target', () => {
    expect(featherRunOk(220, 2005, 2000)).toBe(true);
    expect(featherRunOk(0, 2005, 2000)).toBe(true);
    expect(featherRunOk(0, 2000, 2000)).toBe(true);
    expect(featherRunOk(0, 1845, 2000)).toBe(false);
});

test('the chicken pen comes from PEN, Lumbridge by default', () => {
    expect(parsePen('3017,3288')).toEqual({ x: 3017, z: 3288 });
    expect(parsePen(undefined)).toEqual({ x: 3229, z: 3298 });
    expect(parsePen('bad')).toEqual({ x: 3229, z: 3298 });
});

test('pen tiles are the ground-floor chicken spawns within 15 tiles, nearest first', () => {
    expect(penTiles({ x: 2851, z: 3370 }, [{ x: 2855, z: 3372, level: 0 }, { x: 2852, z: 3369, level: 0 }, { x: 2852, z: 3369, level: 1 }, { x: 2900, z: 3370, level: 0 }]))
        .toEqual([{ x: 2852, z: 3369 }, { x: 2855, z: 3372 }]);
});

test('a successful route or walk reply outside a fence cannot admit the chicken worker', async () => {
    let player = { worldX: 3196, worldZ: 3351, level: 0 };
    const clicks: number[][] = [];
    const s = {
        sdk: { getState: () => ({ player }) },
        bot: {
            walkTo: async (x: number, z: number, tolerance?: number) => {
                clicks.push([x, z, tolerance!]);
                return { success: true };
            },
        },
    };
    expect(await finishPenEntry(s, { x: 3197, z: 3353 })).toBe(false);
    expect(clicks).toEqual([[3197, 3353, 0]]);
    s.bot.walkTo = async () => {
        player = { worldX: 3197, worldZ: 3353, level: 0 };
        return { success: true };
    };
    expect(await finishPenEntry(s, { x: 3197, z: 3353 })).toBe(true);
});

test('the pen walk ends at the first exact arrival, and a failed walk that ends no closer ends the travel with its cause', async () => {
    const pen = { x: 3017, z: 3288 };
    const tiles = [{ x: 3015, z: 3290 }, { x: 3018, z: 3287 }, pen];
    let player = { worldX: 2575, worldZ: 3269, level: 1 };
    const walks: string[] = [];
    const s = { sdk: { getState: () => ({ player }) }, bot: { walkTo: async () => ({ success: true }) } };
    expect(
        await enterPen(s, pen, tiles, async (to: { x: number; z: number; level: number }) => {
            walks.push(`${to.x},${to.z},${to.level}`);
            return { ok: false, reason: 'precondition', detail: 'no route to 3015,3290,0' };
        }),
    ).toBe('precondition no route to 3015,3290,0');
    expect(walks).toEqual(['3015,3290,0']);
    walks.length = 0;
    expect(
        await enterPen(s, pen, tiles, async (to: { x: number; z: number; level: number }) => {
            walks.push(`${to.x},${to.z},${to.level}`);
            if (walks.length === 1) {
                player = { worldX: 2772, worldZ: 3225, level: 0 };
                return { ok: false, reason: 'timeout', detail: 'walk stopped' };
            }
            player = { worldX: to.x, worldZ: to.z, level: 0 };
            return { ok: true };
        }),
    ).toBeNull();
    expect(walks).toEqual(['3015,3290,0', '3018,3287,0']);
    player = { worldX: 3016, worldZ: 3291, level: 0 };
    expect(await enterPen(s, pen, tiles, async () => ({ ok: true }))).toBe('exact pen entry unobserved');
});

test('standalone feather gathering installs the missing Iron Man guard and keeps it across calls', async () => {
    const player = { worldX: 3229, worldZ: 3298, level: 0, index: 1 };
    const foreign = { id: 314, x: 3228, z: 3298, reachable: true };
    const client = { executeBotAction: () => ({ success: true }) };
    installIronmanGroundGate(client, { account: 'Pen' });
    const s = {
        name: 'Pen', client, tick: () => 100, onTick: () => () => {}, ended: new Promise(() => {}),
        direct: async () => client.executeBotAction(),
        sdk: {
            getInventory: () => [],
            getState: () => ({ player, inventory: [], nearbyNpcs: [], nearbyPlayers: [], groundItems: [foreign] }),
        },
    } as unknown as Session;
    const enter = () => runFeathers(s, {
        pen: '3229,3298', ticks: 0,
        deps: { approach: async (_, to) => {
            player.worldX = to.x;
            player.worldZ = to.z;
            return { ok: true, ticks: 0 } as const;
        } },
    });
    expect(ownKillLootGuardOf(s)).toBeFalsy();
    await enter();
    const guard = ownKillLootGuardOf(s);
    expect(guard).toBeTruthy();
    expect(canSessionLootGroundItem(s, foreign)).toBe(false);
    await enter();
    expect(ownKillLootGuardOf(s)).toBe(guard);
});

// Without the guard, a session with the ground gate leaves the tomato on its spawn (extra:first-rows-plan with
// IRONMAN_LIVE_STAGE=1).
test('the ground spawn gather installs the missing Iron Man guard', async () => {
    const client = { executeBotAction: () => ({ success: true }) }, tomato = { id: 1982, x: 3209, z: 3210, reachable: true };
    installIronmanGroundGate(client, { account: 'Spawn' });
    const s = {
        name: 'Spawn', client, tick: () => 100, onTick: () => () => {}, ended: new Promise(() => {}), direct: async () => client.executeBotAction(),
        sdk: { getInventory: () => [], getState: () => ({ player: { worldX: 3209, worldZ: 3214, level: 0 }, inventory: [], nearbyNpcs: [], nearbyPlayers: [], groundItems: [tomato] }) },
    } as unknown as Session;
    expect(ownKillLootGuardOf(s)).toBeFalsy();
    expect(await runSpawn(s, { id: tomato.id, target: 1, stop: () => true })).toMatchObject({ ok: false, banked: 0 });
    expect(ownKillLootGuardOf(s)).toBeTruthy();
});

test('feather combat keeps the wounded chicken through boosted XP and respects the last hit cooldown', async () => {
    let tick = 0;
    const attacks: number[][] = [];
    const player = { worldX: 3229, worldZ: 3298, level: 0, index: 1 };
    const chicken = { name: 'Chicken', x: 3229, z: 3298, distance: 1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const s = {
        name: 'Pen',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick(cb: () => void) {
            let active = true;
            const advance = () => {
                if (!active) return;
                tick++;
                cb();
                if (active) setImmediate(advance);
            };
            setImmediate(advance);
            return () => { active = false; };
        },
        sdk: {
            getInventory: () => [],
            getSkillXp: () => tick < 1 ? 194037 : tick < 5 ? 194070 : tick < 9 ? 194102 : 194135,
            getState: () => ({
                player, inventory: [], nearbyNpcs: [
                    { ...chicken, index: 2933, inCombat: tick > 0, targetIndex: tick > 0 ? 32769 : -1,
                        hp: tick < 2 ? undefined : tick < 6 ? 2 : tick < 10 ? 1 : 0 },
                    { ...chicken, index: 2926, hp: 3 },
                ],
            }),
        },
        direct: async (a: { npcIndex: number }) => { attacks.push([tick, a.npcIndex]); },
    } as unknown as Session;
    const result = await runFeathers(s, {
        pen: '3229,3298', target: 110, ticks: 20, stop: () => attacks.length >= 2,
        deps: { approach: async (_, to) => {
            player.worldX = to.x;
            player.worldZ = to.z;
            return { ok: true, ticks: 0 } as const;
        } },
    });
    expect(attacks).toEqual([[0, 2933], [13, 2926]]);
    expect(result.kills).toBe(1);
});

test('after a combat timeout only our own living attacker takes priority over a free chicken', () => {
    const pen = { x: 3229, z: 3298 };
    const free = { ...pen, name: 'Chicken', distance: 1, index: 1 };
    const ours = { ...free, distance: 2, index: 2, inCombat: true, targetIndex: 32769, hp: 1 };
    const rival = { ...ours, index: 3, targetIndex: 32770 };
    expect(selectFeatherChicken([free, rival, ours], pen, [], 1)).toBe(ours);
    expect(selectFeatherChicken([free, rival, ours], pen)).toBe(free);
    expect(selectFeatherChicken([free, rival, { ...ours, hp: 0 }], pen, [], 1)).toBe(free);
    expect(selectFeatherChicken([free, rival, ours], pen, [{ ...pen, index: 1 }], 1)).toBe(free);
});

test('selectFeatherChicken skips chickens already in combat and outside pen radius', () => {
    const pen = { x: 3229, z: 3298 };
    const picked = selectFeatherChicken([
        { name: 'Chicken', x: 3229, z: 3298, distance: 1, reachable: true, hp: 3, inCombat: true },
        { name: 'Chicken', x: 3250, z: 3298, distance: 2, reachable: true, hp: 3, inCombat: false },
        { name: 'Chicken', x: 3231, z: 3297, distance: 3, reachable: true, hp: 3, inCombat: false },
    ], pen);
    expect(picked?.x).toBe(3231);
    expect(picked?.z).toBe(3297);
});

// --- Seers flax picking (formerly gather-flax.test.ts) ---
function flaxFixture(
    o: {
        visible?: boolean;
        walkFails?: boolean;
        firstWalkFails?: boolean;
        capOnFirstReturn?: boolean;
        depositFails?: boolean;
        stale?: boolean;
        stopOnReturn?: boolean;
        dieOnReturn?: boolean;
        endOnReturn?: boolean;
        exhaust?: boolean;
        cargoLeftover?: boolean;
        cargoTransfer?: boolean;
        stopOnCargoSend?: 'note-toggle' | 'withdraw';
    } = {},
) {
    let tick = 0;
    let x = o.visible ? 2735 : 2744;
    let z = o.visible ? 3483 : 3445;
    let open = false;
    let generation = 0;
    let banked = 10;
    let stopped = false;
    let dead = false;
    let noteMode = false;
    let openCalls = 0;
    let autoWalks = 0;
    let cargoCalls = 0;
    let withdrawals = 0;
    let trades = 0;
    let closeCalls = 0;
    const walks: { remaining: number; stopped: boolean }[] = [];
    const inv: any[] = [{ id: 995, name: 'Coins', count: 80, slot: 0 }, { id: 333, name: 'Trout', count: 2, slot: 1 }];
    const listeners = new Set<() => void>();
    let end!: () => void;
    const ended = new Promise<any>(r => {
        end = () => r({ reason: 'test ended' });
    });
    const state = () => ({
        inventory: inv,
        player: { worldX: x, worldZ: z, level: 0, lifeId: 1, respawnCount: 0, isDead: dead },
        interface: { isOpen: open },
        trade: { isOpen: false },
        bank: { isOpen: open, noteMode, items: [{ id: 1779, name: 'Flax', count: banked, slot: 0 }] },
        nearbyPlayers: [{ name: 'Courier', distance: 2, index: 1 }],
    });
    const timer = setInterval(() => {
        tick++;
        for (const f of [...listeners]) f();
    }, 1);
    const s: any = {
        name: 'fixture',
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        ended,
        bankObservation: () => (open && !o.stale ? { generation, at: Date.now(), items: state().bank.items } : null),
        client: { selfSlot: 1, executeBotAction: () => ({ success: true }) },
        sdk: {
            config: { host: 'fixture', port: 1 },
            getState: state,
            getStateAge: () => 0,
            getTradeState: () => state().trade,
            getSkill: () => ({ level: 10 }),
            getInventory: () => inv,
            findNearbyLoc: () => ({ id: 2646, name: 'Flax' }),
            findBankItem: (target: RegExp) => state().bank.items.find(i => target.test(i.name)),
            waitForCondition: async (predicate: (st: ReturnType<typeof state>) => boolean) => {
                if (!predicate(state())) throw Error('fixture condition not observed');
                return state();
            },
            send: async (message: { type: string; action: { type: string; amount?: number; slot?: number; componentId?: number } }) => {
                const action = message.action;
                const phase = action.type === 'clickComponent' ? 'note-toggle' : 'withdraw';
                if (phase === 'note-toggle') noteMode = true;
                if (phase === 'withdraw') {
                    const amount = action.amount! < 0 ? banked : action.amount!;
                    withdrawals++;
                    banked -= amount;
                    inv.push({ id: 1780, name: 'Flax', count: amount, slot: 2 });
                    generation++;
                }
                await Promise.resolve();
                if (phase === o.stopOnCargoSend) stopped = true;
                return { success: true };
            },
            sendClickComponent: function (componentId: number) {
                return this.send({ type: 'sdk_action', action: { type: 'clickComponent', componentId } });
            },
            sendBankWithdraw: function (slot: number, amount: number) {
                return this.send({ type: 'sdk_action', action: { type: 'bankWithdraw', slot, amount } });
            },
        },
        bot: {
            dismissBlockingUI: async () => {},
            interactLoc: async () => {
                await new Promise<void>(r => {
                    const once = () => {
                        listeners.delete(once);
                        r();
                    };
                    listeners.add(once);
                });
                inv.push({ id: 1779, name: 'Flax', count: 1, slot: 2 });
                return { success: true };
            },
            openBank: async () => {
                openCalls++;
                const distance = Math.max(Math.abs(x - 2727), Math.abs(z - 3492));
                if (distance > 15) return { success: false, message: 'No banker NPC or bank booth found nearby' };
                if (distance > 2) {
                    autoWalks++;
                    x = 2727;
                    z = 3492;
                }
                open = true;
                generation++;
                return { success: true };
            },
            depositItem: async (target: RegExp, amount = -1) => {
                if (o.depositFails) return { success: true };
                const i = inv.findIndex(i => target.test(i.name));
                if (i >= 0) {
                    const n = amount < 0 ? inv[i].count : Math.min(amount, inv[i].count);
                    banked += n;
                    inv[i].count -= n;
                    if (!inv[i].count) inv.splice(i, 1);
                }
                generation++;
                return { success: true };
            },
            closeBank: async () => {
                open = false;
                return { success: true };
            },
            serveTrades: async () => {
                trades++;
                throw Error('cargo trade reached after caller stop');
            },
            closeInterface: async () => {
                closeCalls++;
                open = false;
                return { success: true };
            },
        },
    };
    if (o.stopOnCargoSend) {
        const actions = new BotActions(s.sdk);
        s.bot.withdrawItem = actions.withdrawItem.bind(actions);
    }
    const walk = async (a: number, b: number, _tol: number, stop: () => boolean, remaining: number) => {
        if (a === 2744 && b === 3445) {
            x = 2744;
            z = 3445;
            return true;
        }
        walks.push({ remaining, stopped: stop() });
        if (o.capOnFirstReturn && walks.length === 1) {
            tick = 2;
            return false;
        }
        if (o.stopOnReturn) stopped = true;
        if (o.dieOnReturn) {
            dead = true;
            for (const f of [...listeners]) f();
        }
        if (o.endOnReturn) {
            end();
            await Promise.resolve();
        }
        if (o.exhaust) {
            tick += remaining;
            return false;
        }
        if (stop() || o.walkFails || (o.firstWalkFails && walks.length === 1)) return false;
        x = a;
        z = b;
        return true;
    };
    x = 2744;
    z = 3445;
    return {
        s: s as Session,
        inv,
        walk,
        stop: () => stopped,
        walks,
        cargo: async () => {
            cargoCalls++;
            if (o.cargoLeftover) inv.push({ id: 1780, name: 'Flax', count: 1, slot: 2 });
            if (o.cargoTransfer) {
                banked = 0;
                generation++;
            }
        },
        directSdkBankAtVisible: async () => {
            x = 2735;
            z = 3483;
            return s.bot.openBank();
        },
        stats: () => ({ banked, openCalls, autoWalks, cargoCalls, withdrawals, trades, closeCalls }),
        dispose: () => clearInterval(timer),
    };
}

test('CAP at field with no bank visible still returns within separate budget and proves deposit/held 0', async () => {
    const f = flaxFixture();
    try {
        const r = await runFlax(f.s, { cap: 1, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r).toMatchObject({ ok: true, picks: 1, banked: 1, held: 0, finalBankConfirmed: true });
        expect(r.ticks).toBeGreaterThanOrEqual(1);
        expect(f.walks).toEqual([{ remaining: 240, stopped: false }]);
        expect(f.stats()).toMatchObject({ banked: 11, openCalls: 1, autoWalks: 0, cargoCalls: 1 });
        expect(f.inv.map(i => [i.id, i.count])).toEqual([[995, 80], [333, 2]]);
    } finally {
        f.dispose();
    }
});

test('visible-bank SDK auto-walk remains available; bounded final return also proves nearby-bank case', async () => {
    const f = flaxFixture();
    try {
        expect((await f.directSdkBankAtVisible()).success).toBe(true);
        expect(f.stats().autoWalks).toBe(1);
        const r = await runFlax(f.s, { cap: 1, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r.ok).toBe(true);
        expect(r.held).toBe(0);
    } finally {
        f.dispose();
    }
});

test('failed return never opens distant SDK bank or reports held flax as successful', async () => {
    const f = flaxFixture({ walkFails: true });
    try {
        const r = await runFlax(f.s, { cap: 1, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r.ok).toBe(false);
        expect(r.held).toBe(1);
        expect(r.finalBankConfirmed).toBe(false);
        expect(f.stats().openCalls).toBe(0);
    } finally {
        f.dispose();
    }
});

test('first unconfirmed production bank stops gathering and allows only one final salvage attempt', async () => {
    const f = flaxFixture({ walkFails: true });
    try {
        const r = await runFlax(f.s, { cap: 15000, bankAt: 1, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r.ok).toBe(false);
        expect(r.failure).toBe('no flax progress: production bank unconfirmed');
        expect(r.picks).toBe(1);
        expect(r.held).toBe(1);
        expect(f.walks.length).toBe(2);
        expect(r.ticks).toBeLessThan(10);
    } finally {
        f.dispose();
    }
});

test('successful final salvage cannot turn an earlier production bank failure into success', async () => {
    const f = flaxFixture({ firstWalkFails: true });
    try {
        const r = await runFlax(f.s, { cap: 15000, bankAt: 1, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r.ok).toBe(false);
        expect(r.finalBankConfirmed).toBe(true);
        expect(r.held).toBe(0);
        expect(r.banked).toBe(1);
        expect(r.failure).toBe('no flax progress: production bank unconfirmed');
        expect(f.walks.length).toBe(2);
    } finally {
        f.dispose();
    }
});

test('production CAP reached during a bank return proceeds to final cleanup without inventing a bank error', async () => {
    const f = flaxFixture({ capOnFirstReturn: true });
    try {
        const r = await runFlax(f.s, { cap: 2, bankAt: 1, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r.ok).toBe(true);
        expect(r.failure).toBe('');
        expect(r.held).toBe(0);
        expect(r.finalBankConfirmed).toBe(true);
        expect(f.walks.length).toBe(2);
    } finally {
        f.dispose();
    }
});

test('confirmed owned courier transfer may lower final bank stock without invalidating deposited output', async () => {
    const f = flaxFixture({ cargoTransfer: true });
    try {
        const r = await runFlax(f.s, { cap: 1, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false });
        expect(r.ok).toBe(true);
        expect(r.banked).toBe(1);
        expect(r.held).toBe(0);
        expect(r.finalBankConfirmed).toBe(true);
        expect(f.stats().banked).toBe(0);
    } finally {
        f.dispose();
    }
});

test('dispatch success without real deposit, unknown bank data or leftover courier notes cannot claim completion', async () => {
    for (const option of [{ depositFails: true }, { stale: true }, { cargoLeftover: true }]) {
        const f = flaxFixture(option);
        try {
            const r = await runFlax(f.s, { cap: 1, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false });
            expect(r.ok).toBe(false);
            expect(r.finalBankConfirmed).toBe(false);
        } finally {
            f.dispose();
        }
    }
});

test('cleanup honors user stop, death, ended session and own deadline without opening bank', async () => {
    for (const option of [{ stopOnReturn: true }, { dieOnReturn: true }, { endOnReturn: true }, { exhaust: true }]) {
        const f = flaxFixture(option);
        try {
            const r = await runFlax(f.s, { cap: 1, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false, stop: f.stop });
            expect(r.ok).toBe(false);
            expect(r.held).toBe(1);
            expect(f.stats().openCalls).toBe(0);
            expect(r.ticks).toBeLessThanOrEqual(241);
        } finally {
            f.dispose();
        }
    }
});

test('flax passes its live stop into real cargo across SDK note and withdrawal awaits', async () => {
    for (const phase of ['note-toggle', 'withdraw'] as const) {
        const f = flaxFixture({ stopOnCargoSend: phase });
        const dir = mkdtempSync(join(tmpdir(), 'flax-cargo-stop-'));
        try {
            writeFileSync(join(dir, 'request-fixture.json'), JSON.stringify({ worker: 'fixture', courier: 'Courier', at: Date.now(), ready: true }));
            const r = await runFlax(f.s, {
                cap: 15000,
                bankAt: 1,
                walk: f.walk,
                waiting: () => false,
                stop: f.stop,
                cargo: (session, stopped) => bankCargo(session, [/^flax$/i], 0, { dir, owned: new Set(['courier']), stopped }),
            });
            expect(r).toMatchObject({ ok: false, picks: 1, stopped: true, finalBankConfirmed: false, held: 0 });
            expect(f.stats()).toMatchObject({ banked: 11, withdrawals: phase === 'withdraw' ? 1 : 0, trades: 0, closeCalls: 0 });
            expect(f.inv.map(i => [i.id, i.count])).toEqual([[995, 80], [333, 2]]);
            expect(JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8')).items).toEqual([]);
        } finally {
            f.dispose();
            rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('a start on another floor goes to the field with the shared walker first, and a failed approach ends with its cause', async () => {
    const upstairs = (f: ReturnType<typeof flaxFixture>, until: () => boolean) => {
        const real = f.s.sdk.getState.bind(f.s.sdk);
        (f.s.sdk as any).getState = () => {
            const st = real()!;
            return until() ? st : { ...st, player: { ...st.player, worldX: 2575, worldZ: 3269, level: 1 } };
        };
    };
    const f = flaxFixture();
    try {
        let arrived = false;
        let calls = 0;
        upstairs(f, () => arrived);
        const r = await runFlax(f.s, {
            cap: 1,
            bankAt: 28,
            walk: f.walk,
            cargo: f.cargo,
            waiting: () => false,
            approach: async () => {
                calls++;
                arrived = true;
                return true;
            },
        });
        expect(calls).toBe(1);
        expect(r.ok).toBe(true);
        expect(r.picks).toBe(1);
        expect(r.held).toBe(0);
    } finally {
        f.dispose();
    }
    const g = flaxFixture();
    try {
        upstairs(g, () => false);
        const r = await runFlax(g.s, { cap: 50, bankAt: 28, walk: f.walk, cargo: f.cargo, waiting: () => false, approach: async () => false });
        expect(r.ok).toBe(false);
        expect(r.picks).toBe(0);
        expect(r.failure).toBe('no flax progress: no route to the flax field');
    } finally {
        g.dispose();
    }
});

// --- Ground spawn gathering via unified aio-skiller CLI (formerly gather-spawn.test.ts) ---
test('a stack trip takes all that is left; other items fill the free slots', () => {
    expect(tripSize(176, false, 20)).toBe(20);
    expect(tripSize(5, false, 20)).toBe(5);
    expect(tripSize(2000, true, 2)).toBe(2000);
    expect(tripSize(-3, true, 9)).toBe(0);
    expect(tripSize(3, false, 0)).toBe(0);
    expect(tripSize(50, true, 0, false)).toBe(0);
    expect(tripSize(50, true, 0, true)).toBe(50);
});

async function runSpawnCli(
    mode:
        | 'complete'
        | 'partial'
        | 'error'
        | 'missing-credit'
        | 'world-error'
        | 'close-error'
        | 'slow-walk'
        | 'no-bank'
        | 'full-pack'
        | 'full-pack-no-bank'
        | 'full-pack-unbankable'
        | 'tight-pack',
    extraEnv: Record<string, string> = {},
    targetCount = 2,
) {
    const root = resolve(import.meta.dir, '../../..');
    const directory = resolve(root, '.practice/catalog-useful-gaps/unit-fixtures');
    mkdirSync(directory, { recursive: true });
    const preload = resolve(directory, `gather-${process.pid}-${mode}.ts`);
    writeFileSync(
        preload,
        `import {mock} from 'bun:test';
const mode=${JSON.stringify(mode)};
const initPack=()=>{
 if(mode==='full-pack'||mode==='full-pack-no-bank'){
  return [
   ...Array.from({length:27},(_,slot)=>({id:329,name:'Salmon',count:1,slot})),
   {id:995,name:'Coins',count:15042,slot:27},
  ];
 }
 if(mode==='full-pack-unbankable'){
  return Array.from({length:28},(_,slot)=>({id:2875,name:'Bloated toad',count:1,slot}));
 }
 if(mode==='tight-pack'){
  return [
   ...Array.from({length:26},(_,slot)=>({id:329,name:'Salmon',count:1,slot})),
   {id:995,name:'Coins',count:15042,slot:26},
  ];
 }
 return [];
};
let tick=0,pack=initPack(),bank=0,generation=0,opened=false,calls=0,dest=null,walked=[];
const bankByName=new Map();
const state=()=>({player:{worldX:3185,worldZ:3436,level:0},inventory:pack,bank:{isOpen:opened,items:[]}});
const session={name:'fixture',tick:()=>tick,onTick:()=>()=>{},ended:new Promise(()=>{}),client:{objType:()=>({stackable:false})},
 sdk:{getState:state,getInventory:()=>pack},bankObservation:()=>generation?{generation,items:[...bankByName.entries()].map(([name,count])=>({id:name==='Doogle leaves'?1573:329,name,count}))}:null,
 bot:{openBank:async()=>{opened=true;generation++;return{success:true};},closeBank:async()=>{opened=false;if(mode==='close-error')throw Error('bank close after credit failed');if(mode==='partial')tick=1000;},
 depositItem:async(target)=>{
  const match=target&&typeof target==='object'&&'id' in target?pack.filter(item=>item.id===target.id):pack;
  const n=match.reduce((total,item)=>total+item.count,0);
  const name=match[0]?.name??'Doogle leaves';
  const id=match[0]?.id??1573;
  pack=target&&typeof target==='object'&&'id' in target?pack.filter(item=>item.id!==target.id):[];
  if(mode!=='missing-credit'){
   bankByName.set(name,(bankByName.get(name)??0)+n);
   if(id===1573)bank+=n;
  }
  generation++;
  return{success:true};
 }}};
const botMod=${JSON.stringify(resolve(root, 'packages/core/src/bot.ts'))},gatherMod=${JSON.stringify(resolve(root, 'packages/core/src/gather.ts'))},walkMod=${JSON.stringify(resolve(root, 'packages/core/src/walk.ts'))},ticksMod=${JSON.stringify(resolve(root, 'packages/core/src/ticks.ts'))},qsMod=${JSON.stringify(resolve(root, 'packages/workers/src/quest/sweep.ts'))};
const [realBot,realGather,realWalk,realTicks,realQs]=await Promise.all([import(botMod),import(gatherMod),import(walkMod),import(ticksMod),import(qsMod)]);
mock.module(botMod,()=>({...realBot,openBot:async()=>session,getWorld:async()=>{if(mode==='world-error')throw Error('world unavailable');return{};},accountOf:()=>({}),countItems:()=>0,
 finish:async(_sessions,ok,detail)=>{console.log('TEST_FINAL '+JSON.stringify({ok,detail,bank,bankByName:Object.fromEntries(bankByName),packIds:pack.map(i=>i.id),calls,dest,walked}));process.exitCode=ok?0:1;}}));
mock.module(gatherMod,()=>({...realGather,gatherItems:async(_s,_w,gathers,_walk,o)=>{
 calls++;
 tick+=mode==='slow-walk'||mode==='no-bank'?150:1;
 dest=o?.destination??null;
 if(calls>1&&mode==='error')throw Error('collector fault after bank');
 if(mode==='full-pack'||mode==='tight-pack'){
  const want=gathers[0]?.count??1;
  const take=Math.min(want,28-pack.length);
  for(let i=0;i<take;i++)pack.push({id:1573,name:'Doogle leaves',count:1,slot:pack.length});
  return null;
 }
 pack=[{id:1573,name:'Doogle leaves',count:mode==='complete'||mode==='close-error'||mode==='slow-walk'||mode==='no-bank'?2:1,slot:0}];
 return null;
}}));
mock.module(walkMod,()=>({...realWalk,goTo:async(_s,_w,to)=>{walked.push({x:to.x,z:to.z});return mode==='no-bank'||mode==='full-pack-no-bank'?{ok:false,reason:'timeout'}:{ok:true};}}));
mock.module(ticksMod,()=>({...realTicks,waitUntil:async(_s,test,options)=>{for(let i=0;i<(options?.timeoutTicks??20);i++){if(test(state()))return true;tick++;}return test(state());}}));
mock.module(qsMod,()=>({...realQs,nearestBanks:()=>[{x:3185,z:3436,level:0}]}));
`,
    );
    const child = Bun.spawn([process.execPath, '--preload', preload, resolve(root, 'scripts/aio-skiller.ts'), 'fixture', 'gather', 'foraging', 'spawn', '1573', String(targetCount)], {
        cwd: root,
        env: { ...process.env, TICKS: '100', ...extraEnv },
        windowsHide: true,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const timer = setTimeout(() => child.kill(), 10000);
    try {
        const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
        const line = stdout.split(/\r?\n/).find(line => line.startsWith('TEST_FINAL '));
        if (!line) throw Error(`CLI result missing: code=${code} ${stdout} ${stderr}`);
        return { code, ...JSON.parse(line.slice('TEST_FINAL '.length)) };
    } finally {
        clearTimeout(timer);
    }
}

test('ground gather CLI succeeds only after the complete target has paired bank credits', async () => {
    const result = await runSpawnCli('complete');
    expect(result.code).toBe(0);
    expect(result.ok).toBe(true);
    expect(result.bank).toBe(2);
    expect(result.detail).toContain('banked=2');
});

test('ground gather CLI retains partial banked progress but fails an unmet target', async () => {
    const result = await runSpawnCli('partial');
    expect(result.ok).toBe(false);
    expect(result.code).toBe(1);
    expect(result.bank).toBe(1);
    expect(result.detail).toContain('targetMet=false');
    expect(result.detail).toContain('remaining=1');
});

test('ground gather CLI preserves a collector error after an earlier useful bank trip', async () => {
    const result = await runSpawnCli('error');
    expect(result.ok).toBe(false);
    expect(result.code).toBe(1);
    expect(result.bank).toBe(1);
    expect(result.detail).toContain('collector fault after bank');
    expect(result.detail).toContain('remaining=1');
});

test('ground gather CLI cannot count a pack debit without its bank credit', async () => {
    const result = await runSpawnCli('missing-credit');
    expect(result.ok).toBe(false);
    expect(result.bank).toBe(0);
    expect(result.detail).toContain('pack debit/bank credit unobserved');
});

test('ground gather CLI settles its owned session when world loading fails', async () => {
    const result = await runSpawnCli('world-error');
    expect(result.ok).toBe(false);
    expect(result.code).toBe(1);
    expect(result.calls).toBe(0);
    expect(result.detail).toContain('world unavailable');
    expect(result.detail).toContain('remaining=2');
});

test('ground gather CLI retains a confirmed credit when bank closing fails', async () => {
    const result = await runSpawnCli('close-error');
    expect(result.ok).toBe(false);
    expect(result.code).toBe(1);
    expect(result.bank).toBe(2);
    expect(result.detail).toContain('banked=2');
    expect(result.detail).toContain('remaining=0');
    expect(result.detail).toContain('bank close after credit failed');
});

// Live HaggisIron plan-33: the walk to the spawn spent the budget, the item was held, and the run stopped at the bank
// with `wait_offline=100 no bank in reach`, so a relog only banked it.
test('ground gather CLI banks a held item after the gather budget is spent, with no offline wait', async () => {
    const result = await runSpawnCli('slow-walk', { NEAR: '3152,3401,0' });
    expect(result.code).toBe(0);
    expect(result.ok).toBe(true);
    expect(result.bank).toBe(2);
    expect(result.detail).not.toContain('wait_offline');
    expect(result.dest).toEqual({ x: 3152, z: 3401, level: 0 });
    // The planned source is walked to first (35 tiles from the start), then the bank.
    expect(result.walked).toEqual([{ x: 3152, z: 3401 }, { x: 3185, z: 3436 }]);
});

test('ground gather CLI asks no respawn wait for a held item that no bank took', async () => {
    const result = await runSpawnCli('no-bank');
    expect(result.ok).toBe(false);
    expect(result.bank).toBe(0);
    expect(result.dest).toBeNull();
    expect(result.walked.every((w: { x: number }) => w.x !== 3152)).toBe(true);
    expect(result.detail).toContain('no bank in reach');
    expect(result.detail).not.toContain('wait_offline');
});

test('spawnWaitOffline asks a wait only for a spawn that was not there', () => {
    expect(spawnWaitOffline({ failed: false, targetMet: false, held: 0 })).toBe('wait_offline=100');
    expect(spawnWaitOffline({ failed: false, targetMet: false, held: 0, gathered: true })).toBe('wait_offline=100');
    expect(spawnWaitOffline({ failed: false, targetMet: false, held: 0, gathered: false })).toBeNull();
    expect(spawnWaitOffline({ failed: false, targetMet: false, held: 1 })).toBeNull();
    expect(spawnWaitOffline({ failed: false, targetMet: true, held: 0 })).toBeNull();
    expect(spawnWaitOffline({ failed: true, targetMet: false, held: 0 })).toBeNull();
});

test('spawnClearKeep and spawnPackFullMiss keep coins only when other bankable slots fit the trip', () => {
    const withSalmon = [{ id: 329 }, { id: 995 }];
    const keepFor3 = spawnClearKeep(withSalmon, 231, 3);
    expect(keepFor3({ id: 995 })).toBe(true);
    expect(keepFor3({ id: 231 })).toBe(true);
    expect(keepFor3({ id: 329 })).toBe(false);

    const keepFor28 = spawnClearKeep(withSalmon, 231, 28);
    expect(keepFor28({ id: 995 })).toBe(false);
    expect(keepFor28({ id: 231 })).toBe(true);

    const onlyCoinsAndUnbankable = [{ id: 2875 }, { id: 995 }];
    expect(spawnClearKeep(onlyCoinsAndUnbankable, 231, 3)({ id: 995 })).toBe(false);

    const mixedWithUnbankable = [{ id: 2875 }, { id: 329 }, { id: 995 }];
    expect(spawnClearKeep(mixedWithUnbankable, 231, 27)({ id: 995 })).toBe(false);
    expect(spawnClearKeep(mixedWithUnbankable, 231, 26)({ id: 995 })).toBe(true);

    expect(spawnPackFullMiss({ stopped: false, reachedBank: false, unbankableOnly: true })).toBe('pack full of unbankable items');
    expect(spawnPackFullMiss({ stopped: true, reachedBank: true })).toBe('pack full: stopped before banking');
    expect(spawnPackFullMiss({ stopped: false, reachedBank: true })).toBe('pack full: bank freed no slots');
    expect(spawnPackFullMiss({ stopped: false, reachedBank: false })).toBe('pack full: no bank in reach');
});

test('ground gather CLI clears a full pack at a bank before gathering and never emits wait_offline on pack-full failures', async () => {
    const [cleared, noBank, unbankable, tightPack] = await Promise.all([
        runSpawnCli('full-pack', {}, 3),
        runSpawnCli('full-pack-no-bank', {}, 3),
        runSpawnCli('full-pack-unbankable', {}, 3),
        runSpawnCli('tight-pack', {}, 3),
    ]);

    expect(cleared.code).toBe(0);
    expect(cleared.ok).toBe(true);
    expect(cleared.bank).toBe(3);
    expect(cleared.bankByName.Salmon).toBe(27);
    expect(cleared.packIds).toEqual([995]);
    expect(cleared.calls).toBe(1);
    expect(cleared.detail).not.toContain('wait_offline');

    expect(noBank.ok).toBe(false);
    expect(noBank.bank).toBe(0);
    expect(noBank.calls).toBe(0);
    expect(noBank.detail).toContain('pack full: no bank in reach');
    expect(noBank.detail).not.toContain('wait_offline');

    expect(unbankable.ok).toBe(false);
    expect(unbankable.bank).toBe(0);
    expect(unbankable.calls).toBe(0);
    expect(unbankable.walked).toEqual([]);
    expect(unbankable.detail).toContain('pack full of unbankable items');
    expect(unbankable.detail).not.toContain('wait_offline');

    expect(tightPack.code).toBe(0);
    expect(tightPack.ok).toBe(true);
    expect(tightPack.bank).toBe(3);
    expect(tightPack.bankByName.Salmon).toBe(26);
    expect(tightPack.calls).toBe(1);
    expect(tightPack.detail).toContain('trips=1');
}, 15000);

test('shouldPreClearSpawnPack pre-clears tight packs before small non-stackable gathers to save a round-trip', () => {
    const tight = [...Array.from({ length: 26 }, () => ({ id: 329 })), { id: 995 }];
    // 27/28 pack (1 free slot) needing 3 Snape grass: pre-clears at nearest bank so all 3 fit in 1 trip.
    expect(shouldPreClearSpawnPack({ left: 3, tripCount: 1, heldCount: 0, stackable: false, inv: tight, targetId: 231 })).toBe(true);
    // Already enough free slots for the whole target: no pre-clear needed.
    expect(shouldPreClearSpawnPack({ left: 1, tripCount: 1, heldCount: 0, stackable: false, inv: tight, targetId: 231 })).toBe(false);
    // Stackable items only need 1 slot, so tripCount === left already fits without pre-clearing.
    expect(shouldPreClearSpawnPack({ left: 50, tripCount: 50, heldCount: 0, stackable: true, inv: tight, targetId: 556 })).toBe(false);
    // Full pack always clears.
    expect(shouldPreClearSpawnPack({ left: 3, tripCount: 0, heldCount: 0, stackable: false, inv: [...tight, { id: 329 }], targetId: 231 })).toBe(true);
    // Unbankable-only clutter cannot free enough slots to fit all 3 in one trip.
    const unbankable = Array.from({ length: 27 }, () => ({ id: 2875 }));
    expect(shouldPreClearSpawnPack({ left: 3, tripCount: 1, heldCount: 0, stackable: false, inv: unbankable, targetId: 231 })).toBe(false);
});

test('spawnDepositMiss names the cause of an unbanked held item', () => {
    expect(spawnDepositMiss({ stopped: true, reachedBank: true })).toBe('stopped before the deposit');
    expect(spawnDepositMiss({ stopped: false, reachedBank: true })).toBe('no bank took the item');
    expect(spawnDepositMiss({ stopped: false, reachedBank: false })).toBe('no bank in reach');
});

test('spawnNearWalk walks to a planned source past SPAWN_NEAR_TILES or on another floor', () => {
    expect(spawnNearWalk({ x: 2617, z: 3299, level: 0 }, { x: 3152, z: 3401, level: 0 })).toBe(true);
    expect(spawnNearWalk({ x: 3150, z: 3410, level: 0 }, { x: 3152, z: 3401, level: 0 })).toBe(false);
    expect(spawnNearWalk({ x: 3152, z: 3401, level: 1 }, { x: 3152, z: 3401, level: 0 })).toBe(true);
});

test('parseTileArg reads x,z[,level]', () => {
    expect(parseTileArg('3152,3401,0')).toEqual({ x: 3152, z: 3401, level: 0 });
    expect(parseTileArg('2562,2973')).toEqual({ x: 2562, z: 2973, level: 0 });
    expect(parseTileArg(undefined)).toBeUndefined();
    expect(parseTileArg('near')).toBeUndefined();
});

test('safeSpawnWalk and nonWildernessBanks block Wilderness coordinates by default', async () => {
    const visited: { x: number; z: number; level: number }[] = [];
    const fakeSession = {
        sdk: { getState: () => ({ player: { worldX: 2552, worldZ: 3574, level: 0 }, skills: [], inventory: [], equipment: [] }), getInventory: () => [] },
        bankObservation: () => null,
    } as unknown as Parameters<typeof safeSpawnWalk>[0];
    const fakeWorld = {} as Parameters<typeof safeSpawnWalk>[1];
    const fakeMove = async (_s: unknown, _w: unknown, to: { x: number; z: number; level: number }) => {
        visited.push(to);
        return { ok: true };
    };
    const guarded = safeSpawnWalk(fakeSession, fakeWorld, false, fakeMove);
    expect(await guarded({ x: 3214, z: 3809, level: 0 })).toEqual({ ok: false, reason: 'wilderness', detail: 'refused Wilderness spawn 3214,3809,0' });
    expect(await guarded({ x: 3148, z: 3671, level: 0 })).toEqual({ ok: false, reason: 'wilderness', detail: 'refused Wilderness spawn 3148,3671,0' });
    expect(await guarded({ x: 3090, z: 9930, level: 0 })).toEqual({ ok: false, reason: 'wilderness', detail: 'refused Wilderness spawn 3090,9930,0' });
    expect(visited).toEqual([]);
    expect(await guarded({ x: 2262, z: 3168, level: 0 })).toEqual({ ok: true });
    expect(await guarded({ x: 2552, z: 3574, level: 0 })).toEqual({ ok: true });
    expect(visited).toEqual([{ x: 2262, z: 3168, level: 0 }, { x: 2552, z: 3574, level: 0 }]);
    const allowed = safeSpawnWalk(fakeSession, fakeWorld, true, fakeMove);
    expect(await allowed({ x: 3214, z: 3809, level: 0 })).toEqual({ ok: true });
    expect(nonWildernessBanks([{ x: 2618, z: 3332 }, { x: 3092, z: 3957 }, { x: 2727, z: 3493 }], false)).toEqual([{ x: 2618, z: 3332 }, { x: 2727, z: 3493 }]);
});

async function runRealGatherCli(id: number, start: { x: number; z: number; level: number }) {
    const root = resolve(import.meta.dir, '../../..');
    const directory = resolve(root, '.practice/catalog-useful-gaps/unit-fixtures');
    mkdirSync(directory, { recursive: true });
    const preload = resolve(directory, `gather-nowild-${process.pid}-${id}-${start.x}.ts`);
    writeFileSync(
        preload,
        `import {mock} from 'bun:test';
const walked=[];
const state=()=>({player:{worldX:${start.x},worldZ:${start.z},level:${start.level}},inventory:[],groundItems:[],nearbyLocs:[]});
const session={name:'fixture',tick:()=>0,onTick:()=>()=>{},ended:new Promise(()=>{}),client:{objType:()=>({stackable:false})},
 sdk:{getState:state,getInventory:()=>[]},bankObservation:()=>null,
 bot:{openBank:async()=>({success:true}),closeBank:async()=>({success:true})}};
const botMod=${JSON.stringify(resolve(root, 'packages/core/src/bot.ts'))},walkMod=${JSON.stringify(resolve(root, 'packages/core/src/walk.ts'))},ticksMod=${JSON.stringify(resolve(root, 'packages/core/src/ticks.ts'))},qsMod=${JSON.stringify(resolve(root, 'packages/workers/src/quest/sweep.ts'))};
const [realBot,realWalk,realTicks,realQs]=await Promise.all([import(botMod),import(walkMod),import(ticksMod),import(qsMod)]);
mock.module(botMod,()=>({...realBot,openBot:async()=>session,getWorld:async()=>({}),accountOf:()=>({skills:{},varps:{},items:[]}),countItems:()=>0,
 finish:async(_sessions,ok,detail)=>{console.log('TEST_WILD_GUARD '+JSON.stringify({ok,detail,walked}));process.exitCode=ok?0:1;}}));
mock.module(walkMod,()=>({...realWalk,goTo:async(_s,_w,to)=>{walked.push(to);return{ok:true};}}));
mock.module(ticksMod,()=>({...realTicks,waitUntil:async()=>false,waitTicks:async()=>{}}));
mock.module(qsMod,()=>({...realQs,nearestBanks:()=>[{x:2618,z:3332,level:0},{x:2727,z:3493,level:0}]}));
`,
    );
    const child = Bun.spawn([process.execPath, '--preload', preload, resolve(root, 'scripts/aio-skiller.ts'), 'fixture', 'gather', 'foraging', 'spawn', String(id), '27'], {
        cwd: root,
        env: { ...process.env, TICKS: '100' },
        windowsHide: true,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    const timer = setTimeout(() => child.kill(), 15000);
    try {
        const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
        const line = stdout.split(/\r?\n/).find(l => l.startsWith('TEST_WILD_GUARD '));
        if (!line) throw Error(`CLI guard result missing: code=${code} ${stdout} ${stderr}`);
        return { code, ...(JSON.parse(line.slice('TEST_WILD_GUARD '.length)) as { ok: boolean; detail: string; walked: { x: number; z: number; level: number }[] }) };
    } finally {
        clearTimeout(timer);
    }
}

test(
    'ground gather CLI never walks to Wilderness white-berry (239) or plank (960) spawns when mainland spawns stall',
    async () => {
        const [berries, planks, badStart] = await Promise.all([
            runRealGatherCli(239, { x: 2262, z: 3168, level: 0 }),
            runRealGatherCli(960, { x: 2552, z: 3574, level: 0 }),
            runRealGatherCli(239, { x: 3214, z: 3809, level: 0 }),
        ]);
        expect(berries.ok).toBe(false);
        expect(berries.walked.length).toBeGreaterThan(0);
        expect(berries.walked.every(t => wildernessLevel(t.x, t.z) === 0)).toBe(true);
        expect(berries.walked.some(t => t.x === 3214 || t.x === 3218)).toBe(false);

        expect(planks.ok).toBe(false);
        expect(planks.walked.length).toBeGreaterThan(0);
        expect(planks.walked.every(t => wildernessLevel(t.x, t.z) === 0)).toBe(true);
        expect(planks.walked.some(t => t.x === 3148 || t.x === 3154)).toBe(false);

        expect(badStart.ok).toBe(false);
        expect(badStart.walked).toEqual([]);
        expect(badStart.detail).toContain('refused Wilderness position');
    },
    15000,
);

test('selectFeatherChicken races other players: it skips a chicken that fights another player and prefers one it reaches first', () => {
    const pen = { x: 3230, z: 3298 };
    const near = { index: 1, name: 'Chicken', x: 3231, z: 3298, distance: 2, inCombat: false, hp: 3, targetIndex: -1 };
    const far = { index: 2, name: 'Chicken', x: 3225, z: 3298, distance: 5, inCombat: false, hp: 3, targetIndex: -1 };
    const fought = { index: 3, name: 'Chicken', x: 3230, z: 3299, distance: 1, inCombat: false, hp: 3, targetIndex: 32768 + 44 };
    // A rival stands on the near chicken: the far one is ours to win.
    expect(selectFeatherChicken([near, far, fought], pen, [{ index: 44, x: 3231, z: 3299 }])?.index).toBe(2);
    // Every free chicken contested: the nearest is still taken.
    expect(selectFeatherChicken([near, fought], pen, [{ index: 44, x: 3231, z: 3299 }])?.index).toBe(1);
    // A chicken that fights back at us targets a slot that is not in the players in view.
    expect(chickenTakenByOther({ ...fought, targetIndex: 32768 + 7 }, new Set([44]))).toBe(false);
    expect(chickenTakenByOther(fought, new Set([44]))).toBe(true);
});

test('selectFeatherChicken prioritizes a chicken actively attacking selfSlot over free chickens', () => {
    const pen = { x: 3229, z: 3298 };
    const attackingUs = { index: 10, name: 'Chicken', x: 3230, z: 3299, distance: 1, reachable: true, inCombat: true, hp: 2, targetIndex: 32768 + 7 };
    const attackingRival = { index: 11, name: 'Chicken', x: 3229, z: 3298, distance: 1, reachable: true, inCombat: true, hp: 3, targetIndex: 32768 + 44 };
    const free = { index: 12, name: 'Chicken', x: 3229, z: 3298, distance: 1, reachable: true, inCombat: false, hp: 3, targetIndex: -1 };
    expect(chickenTargetingSelf(attackingUs, 7)).toBe(true);
    expect(chickenTargetingSelf(attackingRival, 7)).toBe(false);
    // Must finish the chicken targeting our own slot so single-way combat does not refuse attacks with "I'm already under attack!".
    expect(selectFeatherChicken([free, attackingRival, attackingUs], pen, [{ index: 44, x: 3229, z: 3298 }], 7)?.index).toBe(10);
    // Without matching selfSlot, in-combat chickens remain skipped.
    expect(selectFeatherChicken([free, attackingRival, attackingUs], pen, [{ index: 44, x: 3229, z: 3298 }], 9)?.index).toBe(12);
});

test('runFeathers finishes 2-hit chickens on 25x XP instead of soft-locking on "I\'m already under attack!"', async () => {
    const selfSlot = 7;
    const pos = { x: 3229, z: 3298 };
    let tick = 100;
    let hpXp = 0;
    let inv: { slot: number; id: number; name: string; count: number }[] = [];
    let ground: { id: number; name: string; x: number; z: number; distance: number; count: number; reachable: boolean }[] = [];
    const msgs: { observationId: number; tick: number; type: number; text: string }[] = [];
    let obsId = 0;
    let underAttackRefusals = 0;
    let activeTarget: number | null = null;
    let nextAutoHit = 0;
    let attackerIndex: number | null = null;
    const chickens = [
        { index: 10, name: 'Chicken', x: 3229, z: 3298, distance: 1, reachable: true, hp: 3, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
        { index: 11, name: 'Chicken', x: 3230, z: 3298, distance: 1, reachable: true, hp: 3, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
    ];
    const listeners = new Set<() => void>();
    const hitChicken = (c: typeof chickens[number]) => {
        if (c.hp <= 0) return;
        if (c.hp === 3) {
            // Non-lethal 1-damage hit on 25x XP gives 33 Hitpoints XP (>= 4) while the chicken survives at 2 HP and retaliates.
            c.hp = 2;
            c.inCombat = true;
            c.targetIndex = 32768 + selfSlot;
            attackerIndex = c.index;
            hpXp += 33;
            nextAutoHit = tick + 4;
        } else {
            // Follow-up hit kills the chicken and drops 5 feathers.
            c.hp = 0;
            c.inCombat = false;
            c.targetIndex = -1;
            if (attackerIndex === c.index) attackerIndex = null;
            activeTarget = null;
            hpXp += 67;
            ground.push({ id: 314, name: 'Feather', x: c.x, z: c.z, distance: 1, count: 5, reachable: true });
        }
    };
    const s: any = {
        name: 'Feather25x',
        client: { selfSlot },
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bot: { walkTo: async (x: number, z: number) => { pos.x = x; pos.z = z; } },
        sdk: {
            getState: () => ({
                tick,
                player: { index: selfSlot, worldX: pos.x, worldZ: pos.z, level: 0, combat: { inCombat: attackerIndex !== null, targetIndex: activeTarget ?? -1 } },
                inventory: inv,
                nearbyNpcs: chickens.filter(c => c.hp > 0),
                nearbyPlayers: [],
                groundItems: ground,
                gameMessages: msgs,
            }),
            getInventory: () => inv,
            getEquipment: () => [],
            getSkillXp: (name: string) => name === 'Hitpoints' ? hpXp : 0,
        },
        direct: async (act: any) => {
            if (act.type === 'interactNpc') {
                if (attackerIndex !== null && attackerIndex !== act.npcIndex) {
                    underAttackRefusals++;
                    msgs.push({ observationId: ++obsId, tick, type: 0, text: "I'm already under attack!" });
                    return { success: true };
                }
                const c = chickens.find(n => n.index === act.npcIndex && n.hp > 0);
                if (c) {
                    activeTarget = c.index;
                    hitChicken(c);
                }
            } else if (act.type === 'pickupItem') {
                const idx = ground.findIndex(g => g.x === act.x && g.z === act.z && g.id === act.itemId);
                if (idx >= 0) {
                    const g = ground.splice(idx, 1)[0]!;
                    const existing = inv.find(i => i.id === 314);
                    if (existing) existing.count += g.count;
                    else inv.push({ slot: 0, id: 314, name: 'Feather', count: g.count });
                }
            }
            return { success: true };
        },
    };
    const timer = setInterval(() => {
        tick++;
        if (activeTarget !== null && tick >= nextAutoHit) {
            const c = chickens.find(n => n.index === activeTarget && n.hp > 0);
            if (c) hitChicken(c);
        }
        for (const cb of [...listeners]) cb();
    }, 1);
    try {
        const res = await runFeathers(s, {
            pen: '3229,3298',
            target: 10,
            ticks: 80,
            deps: { approach: async (_s, to) => { pos.x = to.x; pos.z = to.z; return { ok: true, ticks: 0 }; } },
        });
        expect(res.ok).toBe(true);
        expect(res.feathers).toBeGreaterThanOrEqual(10);
        expect(underAttackRefusals).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('runFeathers recovers when already under attack by a retaliating chicken and aborts refused clicks quickly', async () => {
    const selfSlot = 7;
    const pos = { x: 3229, z: 3298 };
    let tick = 100;
    let hpXp = 0;
    let inv: { slot: number; id: number; name: string; count: number }[] = [];
    let ground: { id: number; name: string; x: number; z: number; distance: number; count: number; reachable: boolean }[] = [];
    const msgs: { observationId: number; tick: number; type: number; text: string }[] = [];
    let obsId = 0;
    // Chicken 10 is already in combat with us at the start of the loop (e.g., retaliated before our turn).
    const chickens = [
        { index: 10, name: 'Chicken', x: 3230, z: 3299, distance: 1, reachable: true, hp: 2, inCombat: true, targetIndex: 32768 + selfSlot, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
        { index: 11, name: 'Chicken', x: 3229, z: 3298, distance: 1, reachable: true, hp: 3, inCombat: false, targetIndex: -1, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] },
    ];
    let attackerIndex: number | null = 10;
    let firstClickRefused = false;
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'FeatherRecover',
        client: { selfSlot },
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bot: { walkTo: async (x: number, z: number) => { pos.x = x; pos.z = z; } },
        sdk: {
            getState: () => ({
                tick,
                player: { index: selfSlot, worldX: pos.x, worldZ: pos.z, level: 0, combat: { inCombat: attackerIndex !== null, targetIndex: -1 } },
                inventory: inv,
                nearbyNpcs: chickens.filter(c => c.hp > 0),
                nearbyPlayers: [],
                groundItems: ground,
                gameMessages: msgs,
            }),
            getInventory: () => inv,
            getEquipment: () => [],
            getSkillXp: (name: string) => name === 'Hitpoints' ? hpXp : 0,
        },
        direct: async (act: any) => {
            if (act.type === 'interactNpc') {
                // Simulate one transient "I'm already under attack!" refusal before succeeding to prove early abort (< 16t).
                if (!firstClickRefused) {
                    firstClickRefused = true;
                    msgs.push({ observationId: ++obsId, tick, type: 0, text: "I'm already under attack!" });
                    return { success: true };
                }
                if (attackerIndex !== null && attackerIndex !== act.npcIndex) {
                    msgs.push({ observationId: ++obsId, tick, type: 0, text: "I'm already under attack!" });
                    return { success: true };
                }
                const c = chickens.find(n => n.index === act.npcIndex && n.hp > 0);
                if (c) {
                    c.hp = 0;
                    c.inCombat = false;
                    c.targetIndex = -1;
                    if (attackerIndex === c.index) attackerIndex = null;
                    hpXp += 67;
                    ground.push({ id: 314, name: 'Feather', x: c.x, z: c.z, distance: 1, count: 5, reachable: true });
                }
            } else if (act.type === 'pickupItem') {
                const idx = ground.findIndex(g => g.x === act.x && g.z === act.z && g.id === act.itemId);
                if (idx >= 0) {
                    const g = ground.splice(idx, 1)[0]!;
                    const existing = inv.find(i => i.id === 314);
                    if (existing) existing.count += g.count;
                    else inv.push({ slot: 0, id: 314, name: 'Feather', count: g.count });
                }
            }
            return { success: true };
        },
    };
    const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
    try {
        const res = await runFeathers(s, {
            pen: '3229,3298',
            target: 5,
            ticks: 40,
            deps: { approach: async (_s, to) => { pos.x = to.x; pos.z = to.z; return { ok: true, ticks: 0 }; } },
        });
        expect(res.ok).toBe(true);
        expect(res.feathers).toBeGreaterThanOrEqual(5);
        expect(res.ticks).toBeLessThan(15);
    } finally {
        clearInterval(timer);
    }
});

