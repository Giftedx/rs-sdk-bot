// Consolidated unit tests for thieving gathering: blood chest, goldfarm knights, stable knights, pickpocketing, nature chest, and stalls.
import { fakeSession } from '../../core/test/fake';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, spyOn, test } from 'bun:test';
import { RELOG_LOGOUT, RELOG_REOPEN, setRelogHook, settle } from '../../core/src/bot';
import { installIronmanLossGate, SHOP_SHELF_INV } from '../../core/src/ironman-loss-gate';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { setEquipmentObserved } from '../../core/src/container-observation';
import type { Session } from '../../core/src/inprocess';
import * as walking from '../../core/src/walk';
import { walkPath, type PathDeps } from '../../core/src/walk';
import { isNoProgressFailure } from '../../practice/src/supervise';
import { classify } from '../../practice/src/supervise-host';
import { watchProductionLife } from '../../core/src/production-life';
import { runBankProfile } from '../../../scripts/microbot-bank-jobs';
import { stallSapphires } from '../src/gather/thieving';
import { monitoredPlayer } from '../src/pvp/monitor';
import { BotActions } from '../../../vendor/rs-sdk/sdk/actions';
import type { BotWorldState } from '../../../vendor/rs-sdk/sdk/types';
import {
    ARDOUGNE_RADIUS,
    BANK_SPOT,
    BLOOD_ARRIVAL,
    BLOOD_BANK,
    BLOOD_RUNE,
    BLOOD_STAGE,
    CHEST,
    CHESTS,
    COURIER_COOLDOWN,
    COURIER_WANT_BELOW,
    DOOR,
    EXIT_TICKS,
    FOOD_NAMES,
    FOOD_ORDER,
    FRAIL_FLOOR,
    FRAIL_HP,
    FRAIL_RESERVE,
    LADDER_DOWN,
    LADDER_FOOT,
    LADDER_UP,
    PICK_LIMIT,
    REFUGE_NONE,
    REFUGE_WINDOW,
    REGEN_TICKS,
    RESPAWN_TICKS,
    THIEVING_COINS_ID,
    TRAVEL_TICKS,
    WITHDRAW_FOOD,
    bloodChestEffect,
    bloodOptions,
    bloodRefusal,
    bloodZone,
    calcEatAt,
    canFreeEatBeforePick,
    hasLatePickAttempt,
    chestOptions,
    classifyPickpocketTick,
    courierCheckDue,
    courierFoodReady,
    createPickpocketTickTracker,
    failureResult,
    farmEatReceipt,
    farmErrorCheckpoint,
    farmFinishCheckpoint,
    farmPickCancellation,
    farmPickTarget,
    farmProgressTick,
    farmSettlePicks,
    farmStartProblem,
    foodBiteHeal,
    foodReserve,
    foodTripDue,
    thiefStarves,
    foodWaitLimit,
    guardHit,
    healOf,
    incomingCookedFood,
    isFoodItem,
    isSafePickpocketLowHp,
    natureChestEffect,
    noKnightReason,
    ownerSeesTile,
    pickFoodForLoss,
    pickpocketProfiles,
    pocketEffect,
    pocketOwnedActions,
    pocketTripStop,
    rankPickpocketSpawns,
    receiveFoodAtBank,
    refugeDue,
    replenishFarmFood,
    runBloodChest,
    runNatureChest,
    runPickpocketTrips,
    runPickpockets,
    selectFoodToEat,
    stallEffect,
    stallRecipes,
    stallWatched,
    stealStall,
    validatePickpocketTrip,
    validatePocketOptions,
    waitPickpocketCombatClear,
    walkBloodDungeon,
    withStallSightBlocker,
    withStallSightBlockers,
    type BloodDeps,
    type PickpocketTrip,
    type PocketOptions,
} from '../src/gather';
import {
    farmFood,
    keepFish,
    DMG,
    KNIGHT_HP_FLOOR,
    knightEatAt,
    knightGuardFloor,
    knightPickSafe,
    knightFoodNeed,
    knightShopBackoff,
    purchaseArrived,
    knightPackDepositDue,
    KNIGHT_FOOD_ROOM,
    KEEP_FREE,
    knightFoodRoom,
    knightPaceSlow,
    knightStallDue,
    BAKERY_WAIT_TICKS,
    knightBakeryWaitBeforeStall,
    knightStartsWithoutBank,
    knightRetryRest,
    knightEmptyTrips,
    knightSuccessesLeft,
    parseGoldfarmTargetLevel,
    stallStealXp,
    runGoldfarmKnights,
    runGoldfarmStableSession,
    BAKER_LOCK_TICKS,
    bakerLocked,
    bakerRefusedTrade,
} from '../src/gather/thieving';
import { joinPockets } from '../src/gather/thieving';
import { normalizeGatherConfig } from '../src/gather/types';

test('a single loaf that covers the last coin picks keeps the baker available for the next refill', () => {
    expect(knightShopBackoff(1, 5, 3)).toBe(false);
    expect(knightShopBackoff(1, 5, 5)).toBe(false);
    expect(knightShopBackoff(1, 5, 12)).toBe(true);
    expect(knightShopBackoff(1, 5)).toBe(true);
    expect(knightShopBackoff(0, 0, 3)).toBe(true);
    expect(knightShopBackoff(2, 10, 12)).toBe(false);
});

test('a pack with quest items gets banked so the shop can sell a full food trip', () => {
    // Route chain 50239380440 seed 8: 26 items held, one loaf bought a trip.
    expect(knightPackDepositDue(26)).toBe(true);
    expect(knightPackDepositDue(28 - KEEP_FREE - KNIGHT_FOOD_ROOM + 1)).toBe(true);
    expect(knightPackDepositDue(28 - KEEP_FREE - KNIGHT_FOOD_ROOM)).toBe(false);
    expect(knightPackDepositDue(1)).toBe(false);
});

test('the knight bank trip banks a crowded pack, not only a full one', () => {
    const src = readFileSync(resolve(import.meta.dir, '../src/gather/thieving.ts'), 'utf8');
    expect(src).toContain('if (knightPackDepositDue(inv().length)) {');
});

// --- Blood chest (formerly blood-chest.test.ts) ---
const bloodOpts = { maxLoots: 2, cap: 2000, idleTicks: 700, bankEvery: 50 };

test('stranded dungeon step 2574,9742 reaches the chest stage despite an empty SDK plan', async () => {
    const p = { x: 2574, z: 9742, level: 0 };
    const clicks: { x: number; z: number }[] = [];
    const listeners = new Set<() => void>();
    let tick = 0;
    let target = { ...p };
    const d: PathDeps = {
        tick: () => tick,
        pos: () => p,
        onTick: cb => {
            listeners.add(cb);
            return () => {
                listeners.delete(cb);
            };
        },
        plan: () => [],
        locs: () => [],
        walk: (x, z) => {
            clicks.push({ x, z });
            target = { x, z, level: 0 };
            return { success: true };
        },
        interactLoc: () => {
            throw Error('no door on dungeon leg');
        },
    };
    const travel = walkBloodDungeon(d, BLOOD_STAGE.x, BLOOD_STAGE.z, 1, () => false);
    expect(clicks.length).toBeGreaterThan(0);
    for (let i = 0; i < 160 && listeners.size; i++) {
        p.x += Math.sign(target.x - p.x);
        p.z += Math.sign(target.z - p.z);
        tick++;
        for (const cb of [...listeners]) cb();
    }
    expect(await travel).toBe(true);
    expect(Math.max(Math.abs(p.x - BLOOD_STAGE.x), Math.abs(p.z - BLOOD_STAGE.z))).toBeLessThanOrEqual(1);
    expect(listeners.size).toBe(0);
    p.x = 2574;
    p.z = 9742;
    tick = 0;
    const stuck = walkBloodDungeon(d, BLOOD_STAGE.x, BLOOD_STAGE.z, 1, () => false);
    for (let i = 0; i < 160 && listeners.size; i++) {
        tick++;
        for (const cb of [...listeners]) cb();
    }
    expect(await stuck).toBe(false);
    expect(tick).toBeLessThanOrEqual(151);
    expect(listeners.size).toBe(0);
});

function bloodWorld(
    p: { thieving?: number; x?: number; z?: number; pickAfter?: number; hp?: number; coins?: number; cake?: number; hitAt?: number; bankCake?: number; hitPerLoot?: number; base?: number; lobster?: number; bankLobster?: number; regen?: boolean } = {},
) {
    const w = {
        x: p.x ?? BLOOD_ARRIVAL.x,
        z: p.z ?? BLOOD_ARRIVAL.z,
        level: 0,
        tick: 0,
        xp: 1000,
        hp: p.hp ?? 56,
        base: p.base ?? 56,
        runes: 0,
        coins: p.coins ?? 0,
        cake: p.cake ?? 3,
        lobster: p.lobster ?? 0,
        bankCake: p.bankCake ?? 0,
        bankLobster: p.bankLobster ?? 0,
        lifeId: 1,
        bankRunes: 0,
        bankCoins: 0,
        bankCalls: 0,
        fails: p.pickAfter ?? 0,
        chestUntil: CHESTS.map(() => 0),
        acts: [] as { id: number; option: number; x: number; z: number; tick: number }[],
        messages: [] as { type: number; text: string; sender: string; tick: number }[],
        stopped: false,
        surfaceWalks: [] as string[],
        dungeonWalks: [] as string[],
        travels: [] as string[],
    };
    const state = () =>
        ({
            player: { worldX: w.x, worldZ: w.z, level: w.level, lifeId: w.lifeId, isDead: false },
            skills: [{ name: 'Thieving', level: p.thieving ?? 99, baseLevel: p.thieving ?? 99, experience: w.xp }, { name: 'Hitpoints', level: w.hp, baseLevel: w.base, experience: 1000 }],
            inventory: [
                ...(w.lobster ? [{ id: 379, count: w.lobster, slot: 3, name: 'Lobster', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }] : []),
                ...(w.cake ? [{ id: 1895, count: w.cake, slot: 0, name: 'Slice of cake', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }] : []),
                ...(w.coins ? [{ id: THIEVING_COINS_ID, count: w.coins, slot: 1, name: 'Coins', optionsWithIndex: [] }] : []),
                ...(w.runes ? [{ id: BLOOD_RUNE, count: w.runes, slot: 2, name: 'Blood rune', optionsWithIndex: [] }] : []),
            ],
            gameMessages: w.messages,
            nearbyNpcs: [],
            nearbyLocs: [
                { id: DOOR.id, x: DOOR.x, z: DOOR.z, level: 0, optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Pick Lock', opIndex: 2 }] },
                ...CHESTS.filter((_, i) => w.chestUntil[i]! <= w.tick).map(c => ({ id: CHEST, x: c.x, z: c.z, level: 0, optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Search for traps', opIndex: 2 }] })),
            ],
        }) as unknown as BotWorldState;
    const step = async () => {
        w.tick++;
        if (w.tick === p.hitAt) w.hp = 20;
        if (p.regen && w.tick % REGEN_TICKS === 0) w.hp = Math.min(w.base, w.hp + 1);
    };
    const d: BloodDeps = {
        state,
        tick: () => w.tick,
        stopped: () => w.stopped,
        walkSurface: async (x, z) => {
            w.surfaceWalks.push(`${x},${z}`);
            w.x = x;
            w.z = z;
            w.tick += 20;
            return true;
        },
        travel: async (x, z) => {
            w.travels.push(`${x},${z}`);
            w.x = x;
            w.z = z;
            w.tick += 600;
            return true;
        },
        walkDungeon: async (x, z) => {
            w.dungeonWalks.push(`${x},${z}`);
            w.x = x;
            w.z = z;
            w.tick += 15;
            return true;
        },
        act: async (x, z, id, option) => {
            w.acts.push({ id, option, x, z, tick: w.tick });
            if (id === DOOR.id && option === 2) {
                if (w.fails-- > 0) w.messages.push({ type: 0, text: 'You fail to pick the lock.', sender: '', tick: w.tick });
                else {
                    w.x = DOOR.x - 1;
                    w.z = DOOR.z;
                    w.xp += 375;
                }
            } else if (id === DOOR.id && option === 1) {
                w.x = DOOR.x;
                w.z = DOOR.z;
            } else if (id === LADDER_DOWN.id) {
                w.x = LADDER_FOOT.x;
                w.z = LADDER_FOOT.z;
            } else if (id === LADDER_UP.id) {
                w.x = LADDER_DOWN.x + 1;
                w.z = LADDER_DOWN.z;
            } else if (id === CHEST) {
                const i = CHESTS.findIndex(c => c.x === x && c.z === z);
                if (w.chestUntil[i]! > w.tick) return { success: true };
                w.runes += 2;
                w.coins += 500;
                w.xp += 2500;
                w.hp -= p.hitPerLoot ?? 0;
                w.chestUntil[i] = w.tick + 300;
                w.x = BLOOD_ARRIVAL.x;
                w.z = BLOOD_ARRIVAL.z;
            }
            return { success: true };
        },
        wait: async (check, ticks) => {
            for (let i = 0; i < ticks; i++) {
                if (check()) return true;
                await step();
            }
            return check();
        },
        step,
        bank: async food => {
            const cake = food ? w.bankCake : 0;
            const lobster = food ? w.bankLobster : 0;
            const r = { runes: w.runes, coins: w.coins, food: cake + lobster };
            w.bankCalls++;
            w.bankRunes += w.runes;
            w.bankCoins += w.coins;
            w.runes = 0;
            w.coins = 0;
            w.cake += cake;
            w.bankCake -= cake;
            w.lobster += lobster;
            w.bankLobster -= lobster;
            return r;
        },
        eat: async item => {
            if (item.id === 379) {
                w.lobster--;
                w.hp = Math.min(w.base, w.hp + 12);
            } else {
                w.cake--;
                w.hp = Math.min(w.base, w.hp + 20);
            }
            return { success: true };
        },
        log: () => {},
    };
    return { w, d, state };
}

test('options need a tick cap, take the lower cap and keep finite limits', () => {
    expect(() => bloodOptions(undefined, {})).toThrow('tickCap');
    expect(() => bloodOptions('nope', {})).toThrow('tickCap');
    expect(() => bloodOptions('24000', { MAX_LOOTS: '0' })).toThrow('MAX_LOOTS');
    expect(() => bloodOptions(String(EXIT_TICKS - 1), {})).toThrow('tickCap');
    expect(() => bloodOptions('24000', { IDLE_TICKS: '900' })).toThrow('IDLE_TICKS');
    expect(bloodOptions('24000', { MAX_LOOTS: '100', CAP: '24000' })).toEqual({ maxLoots: 100, cap: 24000, idleTicks: 700, bankEvery: 50 });
    expect(bloodOptions('24000', { CAP: '5000' }).cap).toBe(5000);
    expect(bloodOptions('5000', { CAP: '24000' }).cap).toBe(5000);
});

test('zones follow the native tiles on both sides of the door', () => {
    const at = (x: number, z: number, level = 0) => ({ player: { worldX: x, worldZ: z, level } } as unknown as BotWorldState);
    expect(bloodZone(at(DOOR.x, DOOR.z))).toBe('surface');
    expect(bloodZone(at(DOOR.x - 1, DOOR.z))).toBe('tower');
    expect(bloodZone(at(LADDER_FOOT.x, LADDER_FOOT.z))).toBe('dungeon');
    expect(bloodZone(at(BLOOD_ARRIVAL.x, BLOOD_ARRIVAL.z))).toBe('surface');
    expect(bloodZone(at(DOOR.x - 1, DOOR.z, 1))).toBe('other');
    expect(bloodZone(at(2900, 9800))).toBe('other');
});

test('chest effect needs both rewards, XP, kept assets and the teleport', () => {
    const { state, w } = bloodWorld({ x: BLOOD_STAGE.x, z: BLOOD_STAGE.z });
    const before = state();
    expect(bloodChestEffect(before, state())).toBe(false);
    w.runes = 2;
    w.coins = 500;
    w.xp += 2500;
    expect(bloodChestEffect(before, state())).toBe(false);
    w.x = BLOOD_ARRIVAL.x;
    w.z = BLOOD_ARRIVAL.z;
    expect(bloodChestEffect(before, state())).toBe(true);
    w.coins = 499;
    expect(() => bloodChestEffect(before, state())).toThrow('reconcile');
    w.coins = 500;
    w.xp -= 2500;
    expect(() => bloodChestEffect(before, state())).toThrow('reconcile');
    w.xp += 2500;
    w.cake = 2;
    expect(() => bloodChestEffect(before, state())).toThrow('assets');
});

test('the reward first observed at 2584,3340 counts as a loot and keeps the reward and kit checks', async () => {
    const { w, d, state } = bloodWorld({ coins: 100 });
    const act = d.act;
    d.act = async (...a) => {
        const r = await act(...a);
        if (a[2] === CHEST) w.z = 3340;
        return r;
    };
    const r = await runBloodChest(d, bloodOpts);
    expect(r).toMatchObject({ ok: true, stop: 'target', conserved: true, loots: 2, bankedRunes: 4, bankedCoins: 1100, entries: 2 });
    expect(w.acts.filter(a => a.id === CHEST)).toHaveLength(2);
    w.x = BLOOD_STAGE.x;
    w.z = BLOOD_STAGE.z;
    w.runes = 0;
    w.coins = 0;
    const before = state();
    w.x = 2584;
    w.z = 3340;
    w.runes = 2;
    w.coins = 500;
    w.xp += 2500;
    expect(bloodChestEffect(before, state())).toBe(true);
    w.coins = 499;
    expect(() => bloodChestEffect(before, state())).toThrow('reconcile');
    w.coins = 500;
    w.cake = 2;
    expect(() => bloodChestEffect(before, state())).toThrow('assets');
});

test('two loots use op2 on both chests, bank the exact reward and reconcile', async () => {
    const { w, d } = bloodWorld({ coins: 100, pickAfter: 3 });
    const r = await runBloodChest(d, bloodOpts);
    expect(r).toMatchObject({ ok: true, stop: 'target', targetMet: true, conserved: true, loots: 2, runes: 4, coins: 1000, bankedRunes: 4, bankedCoins: 1100, startCoins: 100, bankTrips: 1, entries: 2, died: false });
    expect(r.picks).toBeGreaterThanOrEqual(5);
    const chests = w.acts.filter(a => a.id === CHEST);
    expect(chests.map(a => a.option)).toEqual([2, 2]);
    expect(chests.map(a => a.z).sort()).toEqual(CHESTS.map(c => c.z).sort());
    expect(w.bankRunes).toBe(4);
    expect(w.runes).toBe(0);
    expect(w.coins).toBe(0);
    expect(w.cake).toBe(3);
    expect(w.surfaceWalks.at(-1)).toBe(`${BLOOD_BANK.x},${BLOOD_BANK.z}`);
});

test('100 successful entries reset the door bound and bank 200 runes within the consumer cap', async () => {
    const { w, d } = bloodWorld({ pickAfter: 1 });
    const act = d.act;
    d.act = async (...a) => {
        const r = await act(...a);
        if (a[2] === CHEST) w.fails = 1;
        return r;
    };
    const r = await runBloodChest(d, bloodOptions('24000', { MAX_LOOTS: '100', CAP: '24000' }));
    expect(r).toMatchObject({ ok: true, stop: 'target', targetMet: true, conserved: true, loots: 100, runes: 200, coins: 50000, bankedRunes: 200, bankedCoins: 50000, bankTrips: 2, picks: 200, entries: 100, died: false });
    expect(w.acts.filter(a => a.id === DOOR.id && a.option === 2)).toHaveLength(200);
    expect(w.acts.filter(a => a.id === CHEST)).toHaveLength(100);
    expect(w.bankRunes).toBe(200);
    expect(w.bankCoins).toBe(50000);
    expect(w.runes).toBe(0);
    expect(w.coins).toBe(0);
    expect(w.cake).toBe(3);
    expect(w.surfaceWalks.at(-1)).toBe(`${BLOOD_BANK.x},${BLOOD_BANK.z}`);
    expect(r.ticks).toBeLessThan(24000);
});

test('below Thieving 59 the run refuses before any action', async () => {
    const { w, d, state } = bloodWorld({ thieving: 58 });
    await expect(runBloodChest(d, bloodOpts)).rejects.toThrow('blood chest refused: Thieving 58 is below level 59');
    expect(w.acts).toEqual([]);
    expect(w.surfaceWalks).toEqual([]);
    expect(bloodRefusal(state(), bloodOpts)).toContain('Thieving 58');
    expect(failureResult(Error('blood chest refused: Thieving 58 is below level 59')).stop).toBe('refused');
    expect(failureResult(Error('blood chest walk failed: door')).stop).toBe('failed');
    const full = bloodWorld();
    full.w.cake = 0;
    const pack = full.state();
    pack.inventory = Array.from({ length: 28 }, (_, slot) => ({ id: 1895, count: 1, slot, name: 'Slice of cake' })) as BotWorldState['inventory'];
    expect(bloodRefusal(pack, bloodOpts)).toContain('no room');
});

test('the loop waits on the surface for the respawn and banks at the set interval', async () => {
    const { w, d } = bloodWorld();
    const r = await runBloodChest(d, { ...bloodOpts, maxLoots: 4, bankEvery: 2, cap: 5000 });
    expect(r).toMatchObject({ ok: true, loots: 4, bankedRunes: 8, bankedCoins: 2000, bankTrips: 2 });
    const loots = w.acts.filter(a => a.id === CHEST);
    expect(loots.length).toBe(4);
    expect(loots[2]!.tick - loots[0]!.tick).toBeGreaterThan(RESPAWN_TICKS - 80);
    expect(w.dungeonWalks.every(t => t === `${BLOOD_STAGE.x},${BLOOD_STAGE.z}`)).toBe(true);
});

test('Hitpoints below half with no food leave by the ladder and the door, then bank the loot', async () => {
    const { w, d } = bloodWorld({ hitAt: 3, x: BLOOD_STAGE.x, z: BLOOD_STAGE.z, coins: 40, cake: 0 });
    w.chestUntil = [100000, 100000];
    const r = await runBloodChest(d, bloodOpts);
    expect(r).toMatchObject({ ok: false, stop: 'hp', targetMet: false, conserved: true, loots: 0, bankedCoins: 40, bankTrips: 1, entries: 0, hpMin: 20 });
    expect(w.acts.map(a => [a.id, a.option])).toEqual([[LADDER_UP.id, 1], [DOOR.id, 1]]);
    expect(w.dungeonWalks.at(-1)).toBe(`${LADDER_FOOT.x},${LADDER_FOOT.z}`);
});

test('Hitpoints below half eat on the surface, restock at the bank and finish the target', async () => {
    const { w, d } = bloodWorld({ cake: 1, bankCake: 20, hitPerLoot: 10 });
    const r = await runBloodChest(d, { ...bloodOpts, maxLoots: 12, cap: 20000 });
    expect(r).toMatchObject({ ok: true, stop: 'target', conserved: true, loots: 12, bankedRunes: 24, bankedCoins: 6000 });
    expect(r.meals).toBeGreaterThan(1);
    expect(r.hpMin).toBeGreaterThanOrEqual(18);
    expect(w.bankCake).toBe(0);
    expect(w.cake).toBe(21 - r.meals);
});

test('a food stock that runs out ends the run at the hp stop with the loot banked', async () => {
    const { d } = bloodWorld({ cake: 1, hitPerLoot: 10 });
    const r = await runBloodChest(d, { ...bloodOpts, maxLoots: 12, cap: 20000 });
    expect(r).toMatchObject({ ok: false, stop: 'hp', targetMet: false, conserved: true, meals: 1 });
    expect(r.loots).toBeGreaterThan(0);
    expect(r.loots).toBeLessThan(12);
    expect(r.bankedRunes).toBe(r.loots * 2);
});

test('a 47 Hitpoints account eats before the door at 25 and leaves the dungeon at 27', async () => {
    const { w, d } = bloodWorld({ hp: 25, base: 47, cake: 0, lobster: 1 });
    const order: string[] = [];
    const act = d.act;
    const eat = d.eat;
    d.act = async (...a) => {
        order.push(a[2] === DOOR.id ? 'door' : 'act');
        return act(...a);
    };
    d.eat = async item => {
        order.push(`eat ${w.hp}`);
        return eat(item);
    };
    const r = await runBloodChest(d, bloodOpts);
    expect(order[0]).toBe('eat 25');
    expect(order.indexOf('door')).toBeGreaterThan(0);
    expect(r).toMatchObject({ ok: true, stop: 'target', conserved: true, loots: 2, meals: 1 });
    expect(w.lobster).toBe(0);
    const low = bloodWorld({ hp: 27, base: 47, cake: 0, x: BLOOD_STAGE.x, z: BLOOD_STAGE.z });
    const left = await runBloodChest(low.d, bloodOpts);
    expect(left).toMatchObject({ ok: false, stop: 'hp', loots: 0, hpMin: 27 });
    expect(low.w.acts.some(a => a.id === CHEST)).toBe(false);
    expect(low.w.acts.map(a => [a.id, a.option])).toEqual([[LADDER_UP.id, 1], [DOOR.id, 1]]);
});

test('a low Hitpoints surface start with no pack food banks for Lobster, eats and loots to the target', async () => {
    const { w, d, state } = bloodWorld({ hp: 15, base: 39, cake: 0, x: 2618, z: 3332, bankLobster: 80 });
    const order: string[] = [];
    const bank = d.bank;
    const eat = d.eat;
    expect(bloodRefusal(state(), bloodOpts)).toBeNull();
    d.bank = async food => {
        order.push(`bank ${food}`);
        return bank(food);
    };
    d.eat = async item => {
        order.push(`eat ${item.name}`);
        return eat(item);
    };
    const r = await runBloodChest(d, bloodOpts);
    expect(order.slice(0, 3)).toEqual(['bank true', 'eat Lobster', 'eat Lobster']);
    expect(r).toMatchObject({ ok: true, stop: 'target', targetMet: true, conserved: true, loots: 2, bankedRunes: 4, bankedCoins: 1000, meals: 2 });
    expect(w.acts.filter(a => a.id === CHEST)).toHaveLength(2);
    expect(w.lobster).toBe(78);
    expect(w.runes).toBe(0);
    expect(w.coins).toBe(0);
    const tower = bloodWorld({ hp: 15, base: 39, cake: 0, x: DOOR.x - 1, z: DOOR.z, bankLobster: 80 });
    await expect(runBloodChest(tower.d, bloodOpts)).rejects.toThrow('Hitpoints are below half');
    expect(tower.w.acts).toEqual([]);
});

test('a low Hitpoints surface start with no food in the bank ends at the hp stop and loses no loot', async () => {
    const { w, d } = bloodWorld({ hp: 15, base: 39, cake: 0, x: 2618, z: 3332, coins: 40 });
    w.runes = 6;
    const r = await runBloodChest(d, bloodOpts);
    expect(r).toMatchObject({ ok: false, stop: 'hp', targetMet: false, conserved: true, loots: 0, meals: 0, startRunes: 6, startCoins: 40, bankedRunes: 6, bankedCoins: 40 });
    expect(w.acts).toEqual([]);
    expect(w.runes).toBe(0);
    expect(w.coins).toBe(0);
    expect(w.bankRunes).toBe(6);
    expect(w.bankCoins).toBe(40);
});

test('a surface start below the fed level with no food waits for regeneration, then loots', async () => {
    const { w, d } = bloodWorld({ hp: 34, base: 47, cake: 0, x: 2618, z: 3332, regen: true });
    const r = await runBloodChest(d, { ...bloodOpts, cap: 4000 });
    expect(r).toMatchObject({ ok: true, stop: 'target', targetMet: true, conserved: true, loots: 2, meals: 0 });
    expect(w.hp).toBeGreaterThanOrEqual(Math.ceil(47 * 0.75) - 2);
    const short = bloodWorld({ hp: 15, base: 39, cake: 0, x: 2618, z: 3332, regen: true });
    expect(await runBloodChest(short.d, bloodOpts)).toMatchObject({ ok: false, stop: 'hp', loots: 0 });
    expect(short.w.tick).toBeLessThan(REGEN_TICKS);
});

test('food with no observed effect fails the run', async () => {
    const { d } = bloodWorld({ hp: 20 });
    d.eat = async () => ({ success: true });
    await expect(runBloodChest(d, bloodOpts)).rejects.toThrow('food effect unobserved');
    const refused = bloodWorld({ hp: 20 });
    refused.d.eat = async () => ({ success: false });
    await expect(runBloodChest(refused.d, bloodOpts)).rejects.toThrow('food refused');
});

test('the soft cap leaves the dungeon and keeps the hard cap for the exit', async () => {
    const { w, d } = bloodWorld({ x: BLOOD_STAGE.x, z: BLOOD_STAGE.z, coins: 7 });
    const r = await runBloodChest(d, { ...bloodOpts, cap: EXIT_TICKS });
    expect(r).toMatchObject({ ok: false, stop: 'cap', loots: 0, bankedCoins: 7, conserved: true });
    expect(w.acts.some(a => a.id === CHEST)).toBe(false);
    const late = bloodWorld({ x: BLOOD_STAGE.x, z: BLOOD_STAGE.z, coins: 7 });
    const walk = late.d.walkDungeon;
    late.d.walkDungeon = async (x, z, t) => {
        await walk(x, z, t);
        late.w.tick += EXIT_TICKS;
        return true;
    };
    await expect(runBloodChest(late.d, { ...bloodOpts, cap: EXIT_TICKS })).rejects.toThrow('tick cap');
});

test('a taken chest ends at the idle limit and still exits', async () => {
    const { d } = bloodWorld({ x: BLOOD_STAGE.x, z: BLOOD_STAGE.z, coins: 1 });
    const worldInstance = bloodWorld({ x: BLOOD_STAGE.x, z: BLOOD_STAGE.z, coins: 1 });
    worldInstance.w.chestUntil = [100000, 100000];
    expect(await runBloodChest(worldInstance.d, { ...bloodOpts, idleTicks: 20 })).toMatchObject({ ok: false, stop: 'idle', loots: 0, bankedCoins: 1 });
    expect(d).toBeDefined();
});

test('a stop request, a death and a stuck door end the run', async () => {
    const stopped = bloodWorld();
    stopped.w.stopped = true;
    await expect(runBloodChest(stopped.d, bloodOpts)).rejects.toThrow('stopped');
    expect(stopped.w.acts).toEqual([]);
    const dead = bloodWorld({ x: BLOOD_STAGE.x, z: BLOOD_STAGE.z });
    const act = dead.d.act;
    dead.d.act = async (...a) => {
        const r = await act(...a);
        dead.w.lifeId = 2;
        return r;
    };
    await expect(runBloodChest(dead.d, bloodOpts)).rejects.toThrow('died');
    const door = bloodWorld({ pickAfter: PICK_LIMIT + 5 });
    await expect(runBloodChest(door.d, { ...bloodOpts, cap: 100000, idleTicks: 850 })).rejects.toThrow('door not picked');
    expect(door.w.acts.filter(a => a.id === DOOR.id).length).toBe(PICK_LIMIT);
});

test('a failed walk stops after the bound', async () => {
    const { w, d } = bloodWorld();
    d.walkSurface = async () => false;
    await expect(runBloodChest(d, bloodOpts)).rejects.toThrow('walk failed: door');
    expect(w.travels).toEqual([]);
});

test('a start at the Varrock GE 3185,3436 travels to the Ardougne bank once before the first door walk', async () => {
    const { w, d } = bloodWorld({ x: 3185, z: 3436 });
    const order: string[] = [];
    const travel = d.travel;
    const walk = d.walkSurface;
    d.travel = async (x, z, t) => {
        order.push(`travel ${x},${z}`);
        expect(t).toBeLessThanOrEqual(TRAVEL_TICKS);
        return travel(x, z, t);
    };
    d.walkSurface = async (x, z) => {
        order.push(`walk ${x},${z}`);
        return walk(x, z);
    };
    const r = await runBloodChest(d, bloodOpts);
    expect(r).toMatchObject({ ok: true, stop: 'target', conserved: true, loots: 2, bankedRunes: 4 });
    expect(w.travels).toEqual([`${BLOOD_BANK.x},${BLOOD_BANK.z}`]);
    expect(order[0]).toBe(`travel ${BLOOD_BANK.x},${BLOOD_BANK.z}`);
    expect(order[1]).toBe(`walk ${DOOR.x},${DOOR.z}`);
    const failed = bloodWorld({ x: 3185, z: 3436 });
    failed.d.travel = async () => false;
    await expect(runBloodChest(failed.d, bloodOpts)).rejects.toThrow('blood chest travel failed: start 3185,3436,0');
    expect(failed.w.surfaceWalks).toEqual([]);
    expect(failed.w.acts).toEqual([]);
    const short = bloodWorld({ x: 3185, z: 3436 });
    short.d.travel = async () => {
        short.w.x = 2900;
        return true;
    };
    await expect(runBloodChest(short.d, bloodOpts)).rejects.toThrow('start 3185,3436,0');
});

// --- Goldfarm & stable knights (formerly goldfarm.test.ts + goldfarm-stable.test.ts) ---
test('an idle pass names the first thing that keeps every knight from a pick', () => {
    const k = (inRange: boolean, reachable = true, banned = false, avoided = false) => ({ inRange, reachable, banned, avoided });
    expect(noKnightReason([])).toBe('none');
    expect(noKnightReason([k(false), k(false)])).toBe('far');
    expect(noKnightReason([k(true, false), k(false)])).toBe('unreachable');
    expect(noKnightReason([k(true, true, true), k(true, false)])).toBe('banned');
    expect(noKnightReason([k(true, true, false, true), k(true, true, true)])).toBe('avoided');
});

test('incoming sharks and shark notes count as food, raw and burnt do not', () => {
    expect(incomingCookedFood([{ id: 385, count: 5 }], [{ id: 385, count: 8 }, { id: 386, count: 20 }, { id: 383, count: 30 }, { id: 387, count: 3 }])).toBe(23);
});

test('a thief with few Hitpoints restocks while it still holds a reserve, and any other thief at the floor', () => {
    expect(foodReserve(10)).toBe(FRAIL_RESERVE);
    expect(foodReserve(FRAIL_HP - 1)).toBe(FRAIL_RESERVE);
    expect(foodReserve(FRAIL_HP)).toBe(FRAIL_FLOOR);
    expect(foodReserve(99)).toBe(FRAIL_FLOOR);
    expect(FRAIL_RESERVE).toBeGreaterThan(FRAIL_FLOOR);
});

test('a frail thief without food ends the farm only when the shop and three stall trips gave nothing', () => {
    // Route chain 52940430384 seed 10: 300 coins, 1 food and an open bakery. 52940469333 seed 9: 1 food in the rest after a guard hit.
    const v = { tradeOnly: false, frail: true, shopOk: true, emptyTrips: 0 };
    expect(thiefStarves(v)).toBe(false);
    expect(thiefStarves({ ...v, shopOk: false })).toBe(false);
    expect(thiefStarves({ ...v, shopOk: false, emptyTrips: 3 })).toBe(true);
    expect(thiefStarves({ ...v, emptyTrips: 3 })).toBe(false);
    expect(thiefStarves({ ...v, frail: false, shopOk: false, emptyTrips: 3 })).toBe(false);
    expect(thiefStarves({ ...v, tradeOnly: true })).toBe(true);
});

test('a trade-only thief never goes to the shop or the stall, also while it is under a frail reserve', () => {
    const due = { low: true, bankEmpty: true, tradeOnly: false, rested: true, shopOk: false, emptyTrips: 0 };
    expect(foodTripDue(due)).toBe(true);
    expect(foodTripDue({ ...due, tradeOnly: true })).toBe(false);
    expect(foodTripDue({ ...due, tradeOnly: true, shopOk: true })).toBe(false);
    expect(foodTripDue({ ...due, low: false })).toBe(false);
    expect(foodTripDue({ ...due, bankEmpty: false })).toBe(false);
    expect(foodTripDue({ ...due, rested: false })).toBe(false);
    expect(foodTripDue({ ...due, emptyTrips: 3 })).toBe(false);
    expect(foodTripDue({ ...due, emptyTrips: 3, shopOk: true })).toBe(true);
});

test('the baker remains available after buying enough for another knight pass', () => {
    const low = { hp: 7, heldHeal: 0, maxHp: 48, need: 80 };
    expect(knightStallDue(low)).toBe(true);
    expect(knightStallDue({ ...low, heldHeal: 24, need: 56 })).toBe(false);
    expect(knightStallDue({ ...low, heldHeal: 1, need: 79 })).toBe(true);
});

test('a live knight farm steals at the stall when another account empties the bakery shop', () => {
    // Live MoreHaggis plan-09: Bread 0, Cake 0, Chocolate slice 0 on the first shop trip, then "RESULT fail bakery
    // depleted wait_offline=2400" at 21 of 50 Hitpoints with no food. Route chain 50277628255 seed 7: 38 bought, then
    // the wait, then 13 bought after it.
    expect(knightBakeryWaitBeforeStall(0)).toBe(false);
    expect(knightBakeryWaitBeforeStall(38)).toBe(true);
    // Route chain 52093861783 seed 8 bought 1 loaf before each of its waits: other players keep the shelf empty.
    expect(knightBakeryWaitBeforeStall(1)).toBe(false);
    const source = readFileSync(resolve(import.meta.dir, '../src/gather/thieving.ts'), 'utf8');
    const branch = source.slice(source.indexOf('const need = foodNeed();'), source.indexOf('await stallTrip(heldHeal() + need);'));
    expect(branch).toContain('if (!shopWaits && waitForBakery() && knightBakeryWaitBeforeStall(bought)) noSupply();');
    // A bench case sets the live stage with an IRONMAN_LIVE_STAGE=1 argument: bench 50287068533 read "next pick
    // requires HP > 6" with the argument, since the farm read the live stage from the process environment only.
    expect(source).toContain("const liveStage = resolveSetting(cfg, 'IRONMAN_LIVE_STAGE') === '1' || process.env.IRONMAN_LIVE_STAGE === '1';");
    expect(source).toContain('const waitForBakery = () => liveStage && ');
});

test('a thief that a guard drove from the stall goes back when it has no food and no safe pick', () => {
    // Route chain 52095431766 seed 8: "STALL left: guard combat, hp=19 food=0 t=160", a failed pick at 19 Hitpoints, and
    // "insufficient food for next knight stun" at t=199 with 161 ticks of the long rest left.
    const v = { clock: 199, restUntil: 360, fledAt: 160, emptyTrips: 1 };
    expect(knightRetryRest(v)).toBe(180);
    expect(knightRetryRest({ ...v, clock: 170, restUntil: 180 })).toBe(180);
    expect(knightRetryRest({ ...v, clock: 199, restUntil: 180 })).toBeNull();
    expect(knightRetryRest({ ...v, emptyTrips: 3 })).toBeNull();
    expect(knightRetryRest({ clock: 5, restUntil: 0, fledAt: -1_000_000, emptyTrips: 0 })).toBeNull();
});

test('a stall steal consumed while picking resets the count of empty trips', () => {
    expect(knightEmptyTrips(2, 2, 0)).toBe(0);
    expect(knightEmptyTrips(2, 1, -1)).toBe(0);
    expect(knightEmptyTrips(2, 0, 1)).toBe(0);
    expect(knightEmptyTrips(2, 0, 0)).toBe(3);
});

test('the knight farm eats one stun above its floor, not 12 under its maximum', () => {
    expect(KNIGHT_HP_FLOOR).toBe(2 * DMG);
    expect(knightEatAt(48)).toBe(KNIGHT_HP_FLOOR + DMG);
    expect(knightEatAt(99)).toBe(KNIGHT_HP_FLOOR + DMG);
    expect(knightEatAt(10)).toBe(2 * DMG);
    expect(knightEatAt(17)).toBe(2 * DMG);
});

test('stall and main picks must leave the guarded thief above flight and HP floor after the stun', () => {
    const floor = knightGuardFloor(44);
    expect(knightPickSafe(17, floor)).toBe(true);
    for (const hp of [16, 14, 11, 8, 6]) expect(knightPickSafe(hp, floor)).toBe(false);
    expect(knightPickSafe(7, undefined)).toBe(true);
    expect(knightPickSafe(6, undefined)).toBe(false);
});

test('a guarded knight trip buys food before a failed pick can trigger flight', () => {
    const floor = knightGuardFloor(47);
    expect(floor).toBe(14);
    expect(knightGuardFloor(35)).toBe(12);
    expect(knightStallDue({ hp: 18, maxHp: 47, floor, heldHeal: 0, need: 30 })).toBe(true);
    expect(knightStallDue({ hp: 18, maxHp: 47, floor, heldHeal: 12, need: 30 })).toBe(false);
    expect(knightFoodNeed({ floor, hp: 18, heldHeal: 0, attempts: 20, fails: 1,
        activeTicks: 60, remainingTicks: 10, remainingSuccesses: 1 })).toBeGreaterThan(0);
});

test('the knight farm goes to the stall only when the rest of its target needs food, and fills only that need', () => {
    // A coin run that starts at 48 of 48 Hitpoints with no food: food is needed later, but no trip yet.
    const start = { hp: 48, heldHeal: 0, attempts: 0, fails: 0, activeTicks: 0, remainingTicks: 2000, remainingSuccesses: 30 };
    expect(knightFoodNeed(start)).toBeGreaterThan(0);
    expect(knightStallDue({ hp: 48, heldHeal: 0, maxHp: 48, need: knightFoodNeed(start) })).toBe(false);
    // Late in the run at 12 Hitpoints, 9 successes left at the observed 13 fails in 34 attempts: about 6 fails left.
    const late = { hp: 12, heldHeal: 0, attempts: 34, fails: 13, activeTicks: 150, remainingTicks: 1400, remainingSuccesses: 9 };
    const need = knightFoodNeed(late);
    expect(knightStallDue({ hp: 12, heldHeal: 0, maxHp: 48, need })).toBe(true);
    expect(need).toBe(18); // 2 cakes (12 each), not STALL_FILL items
    // Enough Hitpoints above the floor for the rest of the target: no food at all.
    expect(knightFoodNeed({ ...late, hp: 40 })).toBe(0);
    expect(knightStallDue({ hp: 12, heldHeal: 0, maxHp: 48, need: 0 })).toBe(false);
    // Food held above the eat line delays the trip.
    expect(knightStallDue({ hp: 12, heldHeal: 12, maxHp: 48, need })).toBe(false);
    // A run with no coin or level target is bounded by its tick cap.
    expect(knightFoodNeed({ ...late, remainingSuccesses: Infinity, remainingTicks: 0 })).toBe(2 * DMG - (12 - KNIGHT_HP_FLOOR));
    // At the floor with nothing left to do, the margin of 2 stuns still asks for food.
    expect(knightFoodNeed({ ...late, hp: KNIGHT_HP_FLOOR + DMG, remainingSuccesses: 0 })).toBe(DMG);
});

test('knight picks made during a stall trip stay knight XP for the successes-left estimate', () => {
    // A trip of 2 cake steals (2 x 400 XP here) and 3 knight successes in the stall-blocked fallback (3 x 2,000 XP).
    const tripXp = 2 * 400 + 3 * 2000;
    const stealXp = stallStealXp(tripXp, 3 * 2000);
    expect(stealXp).toBe(800);
    // Every knight success so far came in that fallback: the XP bound stays finite and exact.
    expect(knightSuccessesLeft(3, tripXp - stealXp, 10_000)).toBe(5);
    // Counting the whole trip as stall XP leaves no knight XP, and the bound is lost.
    expect(knightSuccessesLeft(3, tripXp - stallStealXp(tripXp, 0), 10_000)).toBe(Infinity);
    expect(knightSuccessesLeft(0, 0, 10_000)).toBe(Infinity);
    expect(stallStealXp(100, 300)).toBe(0);
});

test('a fall in Hitpoints with no pick of its own is a guard hit', () => {
    expect(guardHit(10, 7, false)).toBe(true);
    expect(guardHit(10, 7, true)).toBe(false);
    expect(guardHit(7, 7, false)).toBe(false);
    expect(guardHit(6, 10, false)).toBe(false);
});

test('the frail floor and food regexes match the thieving worker bounds', () => {
    expect(FRAIL_HP).toBe(20);
    expect(FRAIL_FLOOR).toBe(2);
    expect(FRAIL_RESERVE).toBe(6);
    for (const food of ['Slice of cake', '2/3 cake', 'Cake', 'Chocolate slice', 'Bread', 'Trout', 'Salmon', 'Lobster', 'Shark']) {
        expect(FOOD_ORDER.filter(re => re.test(food))).toHaveLength(1);
    }
});

const courierNow = 100000;
const courierOwners = new Set(['courier']);
const courierLive = { name: 'Courier', server: 'rs-sdk-demo.fly.dev', at: courierNow - 1000, result: '', pos: { x: 2654, z: 3283, level: 0 }, inventory: [{ id: 330, name: 'Salmon', count: 50 }] };

test('only configured authenticated same-server fresh active bank-near courier with real cooked notes wakes healthy farm', () => {
    const ready = (status: any, owned = courierOwners, tick = 120, last = 0) => courierFoodReady(status, 'Courier', 'rs-sdk-demo.fly.dev', owned, courierNow, tick, last);
    expect(ready(courierLive)).toBe(true);
    for (const change of [
        { name: 'Foreign' },
        { server: 'localhost:8888' },
        { server: undefined },
        { at: courierNow - 30000 },
        { at: courierNow + 1 },
        { result: 'ok stopped' },
        { pos: { x: 2654, z: 3300, level: 0 } },
        { pos: { x: 2654, z: 3283, level: 1 } },
        { inventory: [{ id: 329, name: 'Salmon', count: 50 }] },
        { inventory: [{ id: 333, name: 'Trout', count: 2 }] },
        { inventory: [{ id: 331, name: 'Raw salmon', count: 50 }] },
        { inventory: [{ id: 330, name: 'Salmon', count: 0 }] },
    ]) {
        expect(ready({ ...courierLive, ...change })).toBe(false);
    }
    expect(ready(courierLive, new Set())).toBe(false);
    expect(ready(courierLive, courierOwners, 119, 0)).toBe(false);
    expect(ready(courierLive, courierOwners, 120, 0)).toBe(true);
});

test('trade accounting counts only new actual incoming food, never the existing healthy pack', () => {
    const pack = [{ id: 333, count: 26 }, { id: 330, count: 5 }];
    expect(incomingCookedFood(pack, pack)).toBe(0);
    expect(incomingCookedFood(pack, [{ id: 333, count: 26 }, { id: 330, count: 15 }])).toBe(10);
    expect(incomingCookedFood(pack, [{ id: 333, count: 26 }, { id: 330, count: 5 }, { id: 331, count: 100 }])).toBe(0);
});

test('receiver banks earned coins before accepting two cooked note stacks into a 26 food pack', async () => {
    let tick = 0;
    const pack: any[] = [...Array.from({ length: 26 }, () => ({ id: 333, count: 1 })), { id: 995, count: 100 }];
    const s: any = {
        tick: () => tick,
        sdk: { getInventory: () => pack },
        bot: {
            serveTrades: async () => {
                expect(28 - pack.length).toBeGreaterThanOrEqual(2);
                pack.push({ id: 330, count: 15 }, { id: 334, count: 11 });
                tick++;
                return { reason: 'complete', message: 'received' };
            },
        },
    };
    const r = await receiveFoodAtBank(
        s,
        'Courier',
        20000,
        async () => {
            const i = pack.findIndex(i => i.id === 995);
            if (i >= 0) pack.splice(i, 1);
        },
        () => true,
    );
    expect(r.incoming).toBe(26);
});

test('short rendezvous timeout preserves existing food and returns normal-work availability; legacy timeout remains selectable', async () => {
    for (const timeout of [20000, 180000]) {
        let tick = 0;
        let seen = 0;
        let refills = 0;
        const pack: any[] = [{ id: 333, name: 'Trout', count: 26 }];
        const s: any = {
            tick: () => tick,
            sdk: { getInventory: () => pack },
            bot: {
                serveTrades: async (o: any) => {
                    seen = o.timeout;
                    expect(o.from.test('Courier')).toBe(true);
                    tick++;
                    return { reason: 'timeout', message: 'no trade' };
                },
            },
        };
        const r = await receiveFoodAtBank(
            s as Session,
            'Courier',
            timeout,
            async () => {
                refills++;
            },
            () => pack[0].count >= 2,
        );
        expect(r.incoming).toBe(0);
        expect(r.available).toBe(true);
        expect(seen).toBe(timeout);
        expect(refills).toBe(2);
        expect(pack[0].count).toBe(26);
    }
});

test('food rendezvous yields to a pending cash request from its same partner', async () => {
    let tick = 0;
    let pending = false;
    let refills = 0;
    const s: any = {
        tick: () => tick,
        sdk: { getInventory: () => [] },
        bot: {
            serveTrades: async (o: any) => {
                expect(o.until()).toBe(false);
                pending = true;
                expect(o.until()).toBe(true);
                tick++;
                return { reason: 'until', message: 'funding pending' };
            },
        },
    };
    const r = await receiveFoodAtBank(
        s,
        'Courier',
        45000,
        async () => {
            refills++;
        },
        () => false,
        () => pending,
    );
    expect(r.incoming).toBe(0);
    expect(r.reason).toBe('until');
    expect(refills).toBe(2);
});

const FOOD_IDS: Readonly<Record<string, number>> = {
    'Slice of cake': 1895,
    '2/3 cake': 1893,
    Cake: 1891,
    'Chocolate slice': 1901,
    Bread: 2309,
    Trout: 333,
    Salmon: 329,
    Lobster: 379,
    Shark: 385,
    'Cooked meat': 2142,
    'Cooked chicken': 2140,
};
const makeFood = (name: string, count = 1) => ({ id: FOOD_IDS[name]!, name, count, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });

test('selectFoodToEat matches HP deficit to best food avoiding overheal waste', () => {
    const items = [makeFood('Lobster'), makeFood('Salmon'), makeFood('Trout'), makeFood('Bread'), makeFood('Cake'), makeFood('Chocolate slice')];
    expect(selectFoodToEat(items, 4)?.name).toBe('Cake');
    expect(selectFoodToEat([makeFood('Chocolate slice'), makeFood('Bread')], 4)?.name).toBe('Bread');
    expect(selectFoodToEat(items, 5)?.name).toBe('Chocolate slice');
    expect(selectFoodToEat(items, 6)?.name).toBe('Chocolate slice');
    expect(selectFoodToEat(items, 7)?.name).toBe('Trout');
    expect(selectFoodToEat(items, 10)?.name).toBe('Salmon');
    expect(selectFoodToEat(items, 12)?.name).toBe('Lobster');
    expect(selectFoodToEat(items, 1)?.name).toBe('Bread');
    expect(selectFoodToEat([makeFood('Chocolate slice'), makeFood('Bread')], 2)?.name).toBe('Bread');
    expect(selectFoodToEat([makeFood('Lobster')], 6)?.name).toBe('Lobster');
    expect(selectFoodToEat([{ name: 'Coins', count: 100 }], 6)).toBeUndefined();
});

test('the stall thief picks its food with the same content heals', () => {
    const pack = [makeFood('Chocolate slice'), makeFood('Bread'), makeFood('Slice of cake'), makeFood('Trout')];
    expect(pickFoodForLoss(pack, 4)?.name).toBe('Bread');
    expect(pickFoodForLoss(pack, 5)?.name).toBe('Chocolate slice');
    expect(pickFoodForLoss(pack, 2)?.name).toBe('Slice of cake');
    expect(pickFoodForLoss(pack, 9)?.name).toBe('Trout');
    expect(pickFoodForLoss([], 9)).toBeUndefined();
});

test('each goldfarm food heal is the value of the content consume table', async () => {
    const content = new URL('../../../vendor/rs-sdk/server/content/', import.meta.url);
    const rows = await Bun.file(new URL('scripts/player/configs/consumption/consume_normal.dbrow', content)).text();
    const heal = new Map<string, number>();
    for (const block of rows.split(/^\[/m)) {
        const hp = block.match(/^data=stat_heal,hitpoints,(\d+),0\s*$/m);
        if (!hp) continue;
        for (const m of block.matchAll(/^data=consumable,(\S+)\s*$/gm)) heal.set(m[1]!, Number(hp[1]));
    }
    const pack = await Bun.file(new URL('pack/obj.pack', content)).text();
    const debugname = new Map([...pack.matchAll(/^(\d+)=(\S+)\s*$/gm)].map(m => [Number(m[1]), m[2]!]));
    const display = new Map(((await Bun.file(new URL('../../../knowledge/items.json', import.meta.url)).json()) as { id: number; name: string }[]).map(i => [i.id, i.name]));

    expect(heal.get('bread')).toBe(4);
    expect(heal.get('chocolate_slice')).toBe(5);
    for (const [name, id] of Object.entries(FOOD_IDS)) {
        const want = heal.get(debugname.get(id)!);
        expect(display.get(id)).toBe(name);
        expect(want).toBeGreaterThan(0);
        expect(healOf({ id, name })).toBe(want!);
        expect(foodBiteHeal({ id })).toBe(want!);
    }
    const names = Object.keys(FOOD_IDS);
    for (const re of [...FOOD_ORDER, ...FOOD_NAMES]) expect(names.some(n => re.test(n))).toBe(true);
    const source = await Bun.file(new URL('../src/gather/thieving.ts', import.meta.url)).text();
    expect(source).not.toMatch(/\bHEAL\s*=\s*\[/);
    expect(source).not.toMatch(/\bheal\s*:\s*\d/);
});

test('calcEatAt guarantees never dying from Knight fail damage (DMG=3) while maximizing food efficiency', () => {
    expect(calcEatAt(10)).toBe(4);
    expect(calcEatAt(9)).toBe(4);
    expect(calcEatAt(20)).toBe(8);
    expect(calcEatAt(50)).toBe(20);
});

test('the Baker stops a steal only from a tile within 5 tiles that he sees; a guard is not his rule', () => {
    const recipe = { name: 'stealing_bakery_stall', loc: 1, level: 5, respawn: 8, loot: [1], questGate: false, owners: [50], guards: [60] };
    const baker = { id: 50, x: 10, z: 10, inCombat: false };
    const guard = { id: 60, x: 10, z: 10, inCombat: false };
    const open = () => true;
    const shut = () => false;
    expect(ownerSeesTile(recipe, { x: 13, z: 12 }, 0, [baker], open)).toBe(true);
    expect(ownerSeesTile(recipe, { x: 15, z: 10 }, 0, [baker], open)).toBe(true);
    expect(ownerSeesTile(recipe, { x: 16, z: 10 }, 0, [baker], open)).toBe(false);
    expect(ownerSeesTile(recipe, { x: 12, z: 10 }, 0, [baker], shut)).toBe(false);
    expect(ownerSeesTile(recipe, { x: 12, z: 10 }, 0, [guard], open)).toBe(false);
    const asked: number[][] = [];
    ownerSeesTile(recipe, { x: 12, z: 11 }, 0, [baker], (x, z, toX, toZ, level) => {
        asked.push([x, z, toX, toZ, level]);
        return true;
    });
    expect(asked).toEqual([[10, 10, 12, 11, 0]]);
});

test('a thief moves to the refuge spot once, after a full window in which its own spot showed no knight too often', () => {
    const full = { ticks: REFUGE_WINDOW, none: Math.ceil(REFUGE_NONE * REFUGE_WINDOW), moved: false, atRefuge: false };
    expect(refugeDue(full)).toBe(true);
    expect(refugeDue({ ...full, none: 32 })).toBe(true);
    expect(refugeDue({ ...full, none: Math.ceil(REFUGE_NONE * REFUGE_WINDOW) - 1 })).toBe(false);
    expect(refugeDue({ ...full, ticks: REFUGE_WINDOW - 1, none: REFUGE_WINDOW - 1 })).toBe(false);
    expect(refugeDue({ ...full, moved: true })).toBe(false);
    expect(refugeDue({ ...full, atRefuge: true })).toBe(false);
});

// --- Goldfarm-stable (formerly goldfarm-stable.test.ts) ---
const atTile = (worldX: number, worldZ: number, level = 0) => ({ worldX, worldZ, level });

test('actual lite cancellation sends MOVE_GAMECLICK while same-tile success sends no packet', async () => {
    const root = resolve(import.meta.dir, '../../../vendor/rs-sdk/server/webclient/src');
    await import(resolve(root, 'lite/dom-shim.ts'));
    const { findPathToTile } = await import(resolve(root, 'lite/movement.ts'));
    const { default: CollisionMap } = await import(resolve(root, 'dash3d/CollisionMap.ts'));
    const writes: number[] = [];
    const client: any = {
        ensureCollision() {},
        collision: [new CollisionMap()],
        minusedlevel: 0,
        localPlayer: { routeX: [50], routeZ: [50] },
        mapBuildBaseX: 2604,
        mapBuildBaseZ: 3233,
        out: {
            p1Enc(n: number) {
                writes.push(n);
            },
            p1() {},
            p2() {},
        },
    };
    expect(findPathToTile(client, 50, 50, false)).toBe(true);
    expect(writes).toEqual([]);
    const p = { worldX: 2654, worldZ: 3283, level: 0 };
    let pending: any;
    const s: any = {
        sdk: { getState: () => ({ player: p }) },
        direct: async (a: any) => {
            pending = a;
            return { success: findPathToTile(client, a.x - client.mapBuildBaseX, a.z - client.mapBuildBaseZ, false) };
        },
    };
    const cancel = farmPickCancellation(s, async () => ({ plan: (_l, _f, to) => [to] }));
    expect(await cancel()).toBe(false);
    expect(writes).toEqual([234]);
    p.worldX = pending.x;
    p.worldZ = pending.z;
    expect(await cancel()).toBe(true);
    expect(writes).toEqual([234]);
});

test('pick cancellation requires an observed adjacent step, never same-tile SDK success', async () => {
    const p = { worldX: 2654, worldZ: 3283, level: 0 };
    let calls = 0;
    let pending: any;
    const s: any = {
        sdk: { getState: () => ({ player: p }) },
        direct: async (a: any) => {
            calls++;
            expect(a.x !== p.worldX || a.z !== p.worldZ).toBe(true);
            expect(a.running).toBe(false);
            pending = a;
            return { success: true };
        },
    };
    const cancel = farmPickCancellation(s, async () => ({ plan: (_l, _f, to) => [to] }));
    expect(await cancel()).toBe(false);
    expect(await cancel()).toBe(false);
    expect(calls).toBe(2);
    p.worldX = pending.x;
    p.worldZ = pending.z;
    expect(await cancel()).toBe(true);
    expect(await cancel()).toBe(true);
    expect(calls).toBe(2);
    const blocked = farmPickCancellation(s, async () => ({ plan: () => [] }));
    expect(await blocked()).toBe(false);
    expect(calls).toBe(2);
});

test('error settlement observes a late pick credit before logout instead of reading a frozen cache', async () => {
    let tick = 600;
    let coins = 10300;
    let xp = 1000;
    let cancels = 0;
    let closed = false;
    const result = await farmSettlePicks({
        read: () => ({ tick, coins, xp, busy: tick < 608, inFlight: tick < 602, available: !closed }),
        cancel: async () => {
            cancels++;
            return true;
        },
        wait: async () => {
            tick++;
            if (tick === 603) {
                coins += 50;
                xp += 2107.5;
            }
            return true;
        },
    });
    closed = true;
    expect(result.exact).toBe(true);
    expect(result.coins).toBe(10350);
    expect(result.xp).toBe(3107.5);
    expect(tick).toBeGreaterThanOrEqual(618);
    expect(cancels).toBeGreaterThan(1);
    expect(tick).toBeLessThanOrEqual(632);
});

test('error settlement is bounded and never calls a stale or rejected observation exact', async () => {
    for (const mode of ['credits', 'xp', 'busy', 'cancel', 'ended', 'frozen', 'skipped', 'throw'] as const) {
        let tick = 0;
        let waits = 0;
        const result = await farmSettlePicks({
            read: () => ({ tick, coins: mode === 'credits' ? tick * 50 : 100, xp: mode === 'xp' ? tick : 1000, busy: mode === 'busy', inFlight: false, available: mode !== 'ended' }),
            cancel: async () => mode !== 'cancel',
            wait: async () => {
                waits++;
                if (mode === 'throw') throw Error('lost tick stream');
                if (mode !== 'frozen') tick += mode === 'skipped' ? 2 : 1;
                return mode !== 'ended';
            },
        });
        expect(result.exact).toBe(false);
        expect(waits).toBeLessThanOrEqual(32);
    }
});

test('the recorded bank path opens the north door although its next tile is equally near', async () => {
    const p = { x: 2650, z: 3304, level: 0 };
    let tick = 100;
    let callback: (() => void) | undefined;
    let opens = 0;
    const targets: string[] = [];
    const corners = [
        { x: 2650, z: 3305 },
        { x: 2648, z: 3305 },
        { x: 2648, z: 3304 },
        { x: 2646, z: 3304 },
        { x: 2644, z: 3302 },
        { x: 2644, z: 3296 },
        { x: 2645, z: 3296 },
        { x: 2645, z: 3290 },
        { x: 2644, z: 3289 },
        { x: 2644, z: 3284 },
        { x: 2653, z: 3284 },
        { x: 2654, z: 3283 },
    ];
    const done = walkPath(
        {
            tick: () => tick,
            pos: () => p,
            onTick: f => {
                callback = f;
                return () => {
                    callback = undefined;
                };
            },
            plan: () => corners,
            locs: () => [{ id: 1530, x: 2650, z: 3305, name: 'Door', optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }],
            interactLoc: () => {
                opens++;
            },
            walk: (x, z) => {
                targets.push(`${x},${z}`);
                return { success: false, phase: 'validation', reason: 'client_rejected', message: 'Failed to walk' };
            },
        },
        [{ ...BANK_SPOT, tol: 2 }],
        { maxTicks: 20 },
    );
    for (let i = 0; i < 20 && callback; i++) {
        tick++;
        callback();
    }
    const result = await done;
    expect(result.ok).toBe(false);
    expect(opens).toBeGreaterThan(0);
    expect(targets).toEqual([]);
    expect(result.detail).toContain('door 1530@2650,3305');
});

test('logout reports once but cannot refresh a frozen client cache, and failed logout stays false', async () => {
    for (const reason of ['logged-out', 'disconnected']) {
        let end!: (v: { reason: string }) => void;
        const coins = 10150;
        let serverCoins = 10150;
        let reports = 0;
        const lines: string[] = [];
        const s: any = {
            name: 'goldfarm-error',
            ended: new Promise(r => {
                end = r;
            }),
            direct: async () => {
                serverCoins += 50;
                end({ reason });
                return { success: true };
            },
            close: async () => {},
        };
        const done = settle(
            [s],
            reason === 'disconnected',
            ok => {
                reports++;
                expect(ok).toBe(false);
                expect(serverCoins).toBe(10200);
                expect(lines).toContain(`LOGOUT ${reason}`);
                return `original route error packCoins=${coins}`;
            },
            { log: l => lines.push(l) },
        );
        const duplicate = settle([s], true, () => {
            throw Error('second result');
        });
        expect(await done).toBe(false);
        expect(await duplicate).toBe(false);
        expect(reports).toBe(1);
        expect(lines.at(-1)).toBe('RESULT fail original route error packCoins=10150');
    }
});

test('installed farmWalk uses shared walkPath from both recorded house interiors to the bank', async () => {
    const code = `
import {mock,expect} from 'bun:test';
const module=${JSON.stringify(resolve(import.meta.dir, '../../core/src/walk.ts'))};
const real=await import(module);
let deps,adapted=0;
mock.module(module,()=>({...real,sessionWalker:async()=>{adapted++;return deps;}}));
const {farmWalk,BANK_SPOT}=await import(${JSON.stringify(resolve(import.meta.dir, '../src/gather/thieving.ts'))});
for(const startX of [2650,2651])for(const blocked of [false,true]){
 const p={x:startX,z:3304,level:0},listeners=new Set(),actions=[],plans=[];
 const door={id:1530,x:2650,z:3305,name:'Door',optionsWithIndex:[{text:'Open',opIndex:1}]};
 let tick=0,shut=true,pending=false,finished=false,result,error;
 const state=()=>({player:{worldX:p.x,worldZ:p.z,level:p.level},nearbyLocs:shut?[door]:[]});
 const s={sdk:{getState:state},bot:{interactLoc:async()=>{throw Error('worker bypassed shared walker');}}};
 deps={tick:()=>tick,pos:()=>p,onTick:f=>{listeners.add(f);return()=>listeners.delete(f);},
  locs:()=>state().nearbyLocs,
  plan:(_level,from,to)=>{
   plans.push({from:{...from},to:{...to}});
   return [...(from.x===2651?[{x:2650,z:3304}]:[]),
    {x:2650,z:3305},{x:2648,z:3305},{x:2648,z:3304},{x:2646,z:3304},
    {x:2644,z:3302},{x:2644,z:3296},{x:2645,z:3296},{x:2645,z:3290},
    {x:2644,z:3289},{x:2644,z:3284},{x:2653,z:3284},{...to}];
  },
  interactLoc:(loc,op)=>{expect(loc).toBe(door);expect(op).toBe(1);actions.push('open');pending=true;},
  walk:(x,z)=>{actions.push('walk');expect(shut).toBe(false);p.x=x;p.z=z;return {success:true};}
 };
 const before=adapted;
 const done=farmWalk(s,BANK_SPOT,2).then(r=>{result=r;},e=>{error=e;}).finally(()=>{finished=true;});
 for(let i=0;i<190&&!finished;i++){
  await Promise.resolve();tick++;
  if(pending&&!blocked){shut=false;pending=false;}
  for(const f of [...listeners])f();
  await Promise.resolve();
 }
 expect(finished).toBe(true);await done;
 expect(adapted-before).toBe(1);
 expect(plans[0]).toEqual({from:{x:startX,z:3304,level:0},to:{...BANK_SPOT,tol:2}});
 expect(plans.every(plan=>plan.to.x===BANK_SPOT.x&&plan.to.z===BANK_SPOT.z)).toBe(true);
 expect(actions[0]).toBe('open');expect(listeners.size).toBe(0);
 if(blocked){
  expect(String(error)).toContain('no farm route progress: no progress: door 1530@2650,3305');
  expect(result).toBeUndefined();expect(actions).toEqual(['open','open','open']);
  expect(p).toEqual({x:startX,z:3304,level:0});
 }else{
  expect(error).toBeUndefined();expect(result.ok).toBe(true);expect(result.doors).toBe(1);
  expect(Math.max(Math.abs(p.x-BANK_SPOT.x),Math.abs(p.z-BANK_SPOT.z))).toBeLessThanOrEqual(2);
 }
}
console.log('shared farm route checked');`;
    const child = Bun.spawn([process.execPath, '-e', code], { timeout: 8000, windowsHide: true, stdout: 'pipe', stderr: 'pipe' });
    const [exitCode, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(stderr).toBe('');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('shared farm route checked');
});

test('error cleanup preserves the original failure and attempts supported recovery only once', async () => {
    const original = Error('route rejected at 2650,3304');
    for (const supported of [true, false]) {
        for (const fail of [true, false]) {
            let calls = 0;
            let coins = 10150;
            let banked = 37;
            const outcome = await farmErrorCheckpoint(
                original,
                () => supported,
                async () => {
                    calls++;
                    if (fail) throw Error('bank refused');
                    banked += coins;
                    coins = 0;
                },
            );
            expect(outcome.reason).toBe(String(original));
            expect(calls).toBe(supported ? 1 : 0);
            expect(outcome.recovery).toBe(!supported ? 'unsupported' : fail ? 'failed: Error: bank refused' : 'banked');
            expect(banked + coins - 37).toBe(10150);
            if (!supported || fail) expect(coins).toBe(10150);
        }
    }
});

const foodItem = (name: string, id: number) => ({ id, name, count: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });

test('high HP shark eating has an exact food debit and the pinned 20 HP rule', async () => {
    const source = await Bun.file(new URL('../../../vendor/rs-sdk/server/content/scripts/player/configs/consumption/consume_normal.dbrow', import.meta.url)).text();
    expect(source).toMatch(/data=consumable,shark\r?\ndata=stat_heal,hitpoints,20,0/);
    const shark = foodItem('Shark', 385);
    let hp = 40;
    let held = 1;
    const rows: string[] = [];
    expect(selectFoodToEat([shark, foodItem('Trout', 333)], 35)).toBe(shark);
    expect(
        await farmEatReceipt({
            itemId: 385,
            count: () => held,
            hp: () => hp,
            tick: () => 1,
            eat: async () => {
                held--;
                hp += healOf(shark);
                return { success: true };
            },
            wait: async () => {},
            log: l => rows.push(l),
        }),
    ).toBe(true);
    expect(hp).toBe(60);
    expect(held).toBe(0);
    expect(rows[0]).toContain('"consumed":1');
});

test('owned sharks are edible food with the pinned 20 HP heal and are used after cheaper fish', () => {
    const shark = foodItem('Shark', 385);
    const trout = foodItem('Trout', 333);
    expect(isFoodItem(shark)).toBe(true);
    expect(isFoodItem({ ...shark, optionsWithIndex: [] })).toBe(false);
    expect(healOf(shark)).toBe(20);
    expect(selectFoodToEat([shark, trout], 6)).toBe(trout);
    expect(selectFoodToEat([shark], 6)).toBe(shark);
    expect(selectFoodToEat([shark, trout], 20)).toBe(shark);
    expect(WITHDRAW_FOOD.at(-1)!.test('Shark')).toBe(true);
    expect(WITHDRAW_FOOD.findIndex(re => re.test('Shark'))).toBe(WITHDRAW_FOOD.length - 1);
});

test('without a configured courier an exhausted supply exits at once and stays resumable', () => {
    expect(foodWaitLimit('', undefined, 100000)).toBe(0);
    expect(foodWaitLimit('', { name: '', server: 'rs-sdk-demo.fly.dev', role: 'courier', at: 100000, result: '' }, 100000)).toBe(0);
    expect(classify('RESULT fail no food supply: waited 0 ticks at bank ticks=40', false)).toBe('stopped');
});

test('eat receipts require item depletion, not an SDK success caused by HP regeneration', async () => {
    for (const scenario of ['regen', 'delayed', 'sdk-failure', 'multiple', 'cake']) {
        let count = 3;
        let hp = 4;
        const tick = 10;
        const logs: string[] = [];
        const result = await farmEatReceipt({
            itemId: 333,
            count: () => count,
            hp: () => hp,
            tick: () => tick,
            eat: async () => {
                hp++;
                if (scenario === 'sdk-failure' || scenario === 'cake') count--;
                if (scenario === 'multiple') count -= 2;
                return { success: scenario !== 'sdk-failure' };
            },
            wait: async () => {
                if (scenario === 'delayed') count--;
                else throw Error('timeout');
            },
            log: l => logs.push(l),
        });
        expect(result).toBe(['delayed', 'sdk-failure', 'cake'].includes(scenario));
        expect(logs).toHaveLength(1);
        const receipt = JSON.parse(logs[0]!.slice('EAT_RECEIPT '.length));
        expect(receipt.confirmed).toBe(result);
        expect(receipt.before - receipt.after).toBe(3 - count);
    }
});

test('nearby knights cannot lead a chain beyond the fixed market range', () => {
    const n = { index: 7, name: 'Knight of Ardougne', x: 2669, z: 3321, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] };
    expect(farmPickTarget([n], atTile(2669, 3320))).toEqual({ npc: undefined, recenter: true, tol: 3 });
    expect(farmPickTarget([{ ...n, x: 2654, z: 3303 }], atTile(2653, 3302)).npc?.index).toBe(7);
});

test('normal completion banks the last pending pickpocket before the final coin snapshot', async () => {
    let held = 1200;
    let banked = 22400;
    await farmFinishCheckpoint({
        ok: true,
        died: () => false,
        coins: () => held,
        bank: async () => {
            held += 50;
            banked += held;
            held = 0;
        },
    });
    expect(banked + held - 17350).toBe(6300);
    expect(held).toBe(0);
});

test('completion refuses unbanked coins and never adds a bank walk to a failed or dead farm', async () => {
    await expect(farmFinishCheckpoint({ ok: true, died: () => false, coins: () => 50, bank: async () => {} })).rejects.toThrow('final coin deposit');
    for (const [ok, died] of [[false, false], [true, true]]) {
        let calls = 0;
        await farmFinishCheckpoint({
            ok: ok!,
            died: () => died!,
            coins: () => 50,
            bank: async () => {
                calls++;
            },
        });
        expect(calls).toBe(0);
    }
});

test('a knight behind a wall does not keep beating an available reachable pickpocket target', () => {
    const blocked = { index: 3572, name: 'Knight of Ardougne', x: 2666, z: 3291, distance: 1, reachable: false, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] };
    const clear = { ...blocked, index: 3573, x: 2653, z: 3302, distance: 15, reachable: true };
    expect(farmPickTarget([blocked, clear], atTile(2665, 3291)).npc?.index).toBe(3573);
    expect(farmPickTarget([blocked], atTile(2665, 3291))).toEqual({ npc: undefined, recenter: true, tol: 3 });
    expect(farmPickTarget([blocked], atTile(2653, 3302)).recenter).toBe(false);
});

test('recorded 2651,3304 room restart walks onto the knight spot when every knight is unreachable', () => {
    const knight = { index: 3572, name: 'Knight of Ardougne', x: 2655, z: 3300, distance: 4, reachable: false, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] };
    for (const [x, z] of [[2651, 3304], [2650, 3304]]) expect(farmPickTarget([knight], atTile(x!, z!))).toEqual({ npc: undefined, recenter: true, tol: 0 });
    expect(farmPickTarget([], atTile(2651, 3304)).recenter).toBe(false);
    expect(farmPickTarget([{ ...knight, reachable: true }], atTile(2651, 3304)).npc?.index).toBe(3572);
});

test('farm target selection preserves random-event exclusion and requires the real pickpocket option', () => {
    const n = { index: 1, name: 'Knight of Ardougne', x: 2653, z: 3302, distance: 1, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] };
    expect(farmPickTarget([n], atTile(2653, 3302)).npc).toBe(n);
    expect(farmPickTarget([n], atTile(2653, 3302), new Set([1])).npc).toBeUndefined();
    expect(farmPickTarget([{ ...n, optionsWithIndex: [] }], atTile(2653, 3302)).npc).toBeUndefined();
});

test('the farm starts only in Ardougne market with Thieving 55 or more', () => {
    expect(farmStartProblem(atTile(BANK_SPOT.x, BANK_SPOT.z), 99)).toBeNull();
    expect(farmStartProblem(atTile(2653, 3302), 99)).toBeNull();
    expect(farmStartProblem(atTile(2655, 3310), 55)).toBeNull();
    expect(farmStartProblem(atTile(BANK_SPOT.x + ARDOUGNE_RADIUS, BANK_SPOT.z), 99)).toBeNull();
});

test('a completed farm can restart where its roaming knight left it', () => {
    expect(farmStartProblem(atTile(2656, 3325), 99)).toBeNull();
});

test('food recovery counts as work but walking, empty banks and failed attempts do not', () => {
    const before = { picks: 197, fails: 20, food: 1, banked: 20300 };
    expect(farmProgressTick(630, 921, before, { ...before, food: 9 })).toBe(921);
    expect(farmProgressTick(630, 921, before, { ...before, picks: 198 })).toBe(921);
    const bankMove = { ...before, banked: 25000 };
    expect(farmProgressTick(630, 921, before, bankMove)).toBe(630);
    expect(farmProgressTick(630, 921, before, before)).toBe(630);
    expect(farmProgressTick(630, 921, before, { ...before, food: 0 })).toBe(630);
});

test('repeated failed picks exhaust the useful-work window instead of renewing it', () => {
    let last = 10;
    let before = { picks: 0, fails: 0, food: 20 };
    for (let tick = 12; tick <= 310; tick += 2) {
        const after = { ...before, picks: before.picks + 1, fails: before.fails + 1 };
        last = farmProgressTick(last, tick, before, after);
        before = after;
    }
    expect(last).toBe(10);
    expect(310 - last).toBe(300);
    expect(farmProgressTick(last, 311, before, { ...before, picks: before.picks + 1 })).toBe(311);
    expect(farmProgressTick(last, 312, before, { ...before, food: 25 })).toBe(312);
});

test('starts that killed or idled live thieves are refused before any walk', () => {
    expect(farmStartProblem(atTile(3096, 3279), 99)).toMatch(/start in Ardougne market/);
    expect(farmStartProblem(atTile(3222, 3218), 99)).toMatch(/start in Ardougne market/);
    expect(farmStartProblem(atTile(3044, 3276), 99)).toMatch(/start in Ardougne market/);
    expect(farmStartProblem(atTile(BANK_SPOT.x, BANK_SPOT.z, 1), 99)).toMatch(/start in Ardougne market/);
    expect(farmStartProblem(undefined, 99)).toMatch(/position unknown/);
    expect(farmStartProblem(atTile(2654, 3312), 1)).toMatch(/below 55/);
});

test('a refused start blocks the account in both supervisors instead of logging it in again', () => {
    for (const why of [farmStartProblem(atTile(3096, 3279), 99)!, farmStartProblem(atTile(2654, 3312), 1)!, 'no goldfarm progress: idle 300 ticks with no pickpocket']) {
        const line = `RESULT fail ${why} ticks=1`;
        expect(isNoProgressFailure(line)).toBe(true);
        expect(classify(line, false)).toBe('blocked');
    }
});

test('an idle farm with no food stops (resumable); with food it is a stuck farm (blocked)', () => {
    expect(classify('RESULT fail no food: waited 300 ticks with no pickpocket and no food ticks=300', false)).toBe('stopped');
    expect(classify('RESULT fail no goldfarm progress: idle 300 ticks with no pickpocket ticks=300', false)).toBe('blocked');
});

test('a thief at the knights answers the courier only when it is in view, once per cooldown', () => {
    const here = [{ name: 'Knight' }, { name: 'bigpackage' }];
    expect(courierCheckDue(1000, -100_000, 'Bigpackage', here)).toBe(true);
    expect(courierCheckDue(1000, 1000 - COURIER_COOLDOWN + 1, 'Bigpackage', here)).toBe(false);
    expect(courierCheckDue(1000, 1000 - COURIER_COOLDOWN, 'Bigpackage', here)).toBe(true);
    expect(courierCheckDue(1000, -100_000, 'Bigpackage', [{ name: 'Bigpackage2' }, {}])).toBe(false);
    expect(courierCheckDue(1000, -100_000, '', here)).toBe(false);
    expect(COURIER_WANT_BELOW).toBeGreaterThan(2);
    expect(COURIER_WANT_BELOW).toBeLessThan(26);
});

test('the recorded zero-food and one-food recoveries use bank and courier only', async () => {
    for (const food of [0, 1]) {
        const actions: string[] = [];
        await replenishFarmFood(
            async () => {
                actions.push('bank');
            },
            () => food,
            async () => {
                actions.push('courier');
            },
        );
        expect(actions).toEqual(['bank', 'courier']);
    }
    let food = 1;
    const actions: string[] = [];
    await replenishFarmFood(
        async () => {
            food = 26;
            actions.push('bank');
        },
        () => food,
        async () => {
            actions.push('courier');
        },
    );
    expect(actions).toEqual(['bank']);
});

test('a real returning courier permits a bounded food wait; stale or wrong evidence does not', () => {
    const now = 100000;
    const courier = { name: 'Bigpackage', server: 'rs-sdk-demo.fly.dev', role: 'courier', at: now, result: '' };
    expect(foodWaitLimit('Bigpackage', courier, now)).toBe(1500);
    for (const s of [undefined, { ...courier, at: now - 30000 }, { ...courier, at: now + 1 }, { ...courier, name: 'Stranger' }, { ...courier, result: 'fail' }, { ...courier, role: 'bank' }, { ...courier, server: 'localhost:8888' }]) {
        expect(foodWaitLimit('Bigpackage', s, now)).toBe(300);
    }
});

test('the courier service may wait between trips for the next cooked pack without stranding a hungry thief', () => {
    const now = 100000;
    const service = { at: now, jobs: [{ account: 'Bigpackage', script: 'scripts/aio-logistics.ts', args: ['food-courier'], enabled: true, state: 'waiting offline: no fresh low-food farm or dated source food stock' }] };
    expect(foodWaitLimit('Bigpackage', undefined, now, service)).toBe(1500);
    expect(foodWaitLimit('Bigpackage', undefined, now, { ...service, at: now - 30000 })).toBe(300);
    for (const patch of [{ enabled: false }, { state: 'ended: died after 1 runs' }, { account: 'Stranger' }, { args: ['banker'] }]) {
        expect(foodWaitLimit('Bigpackage', undefined, now, { ...service, jobs: [{ ...service.jobs[0], ...patch }] })).toBe(300);
    }
});

test('a bank containing owned cake portions can replenish the same food the farm eats', () => {
    for (const name of ['2/3 cake', 'Slice of cake']) {
        const item = { id: name === '2/3 cake' ? 1893 : 1895, name, count: 3, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] };
        expect(isFoodItem(item)).toBe(true);
        const selected = WITHDRAW_FOOD.flatMap(pattern => [item].filter(row => pattern.test(row.name)));
        expect(selected).toHaveLength(1);
        expect(selected[0]!.count).toBeGreaterThanOrEqual(2);
    }
});

// --- Single pickpocket worker (formerly microbot-a-pickpocket.test.ts) ---
const pocketProfs = pickpocketProfiles();
const pocketOpts: PocketOptions = { successes: 1, attempts: 3, cap: 100, maxNoProgress: 3, hpFloor: 10, eatAt: 15, food: 0, foodReserve: 0, xpRate: 1, members: true };

test('all 13 native target rows have exact trigger-mapped NPCs and loot ranges', () => {
    expect(pocketProfs.length).toBe(13);
    // The Pollnivneach rows open with a blackjack (blackjack.rs2).
    expect(pocketProfs.some(p => p.name.startsWith('feud'))).toBe(false);
    expect(pocketProfs.every(p => p.npcs.length > 0 && p.loot.length > 0 && p.level > 0 && p.xp > 0 && p.damage > 0 && p.stunTicks >= 8)).toBe(true);
    expect(pocketProfs.find(p => p.name === 'hero')!.loot.length).toBe(7);
    expect(pocketProfs.find(p => p.name === 'viking')!.level).toBe(45);
});

test('native multi-row loot, item-free XP success and exact failure damage are distinct', () => {
    const p = pocketProfs.find(p => p.name === 'watchman')!;
    const b = { items: { 590: 1 }, xp: 100, hp: 30 };
    const a = { items: { 590: 1, 995: 60, 2309: 1 }, xp: 100 + p.xp, hp: 30 };
    expect(pocketEffect(p, b, a, 'success', 1)).toBe('success');
    expect(pocketEffect(p, b, { ...a, items: { 590: 1 } }, 'success', 1)).toBe('success');
    expect(pocketEffect(p, b, { ...b, hp: 27 }, 'failure', 1)).toBe('failure');
    expect(pocketEffect(p, b, { ...b, hp: 26 }, 'failure', 1)).toBe('invalid');
    expect(pocketEffect(p, b, { ...a, items: { 995: 60, 2309: 1 } }, 'success', 1)).toBe('invalid');
    expect(pocketEffect(p, b, a, 'none', 1)).toBe('invalid');
});

test('a natural Hitpoint in the tick of the pick changes no result', () => {
    // A man hits 1: the point came back at once, and the account stood at 10 of 10 with the failure message.
    const man = pocketProfs.find(p => p.name === 'man')!, b = { items: { 995: 5 }, xp: 0, hp: 10 };
    expect(man.damage).toBe(1);
    expect(pocketEffect(man, b, { ...b }, 'failure', 25)).toBe('failure');
    expect(pocketEffect(man, { ...b, hp: 8 }, { ...b, hp: 9 }, 'none', 25)).toBe('none');
    expect(pocketEffect(man, { ...b, hp: 8 }, { items: { 995: 8 }, xp: man.xp * 25, hp: 9 }, 'success', 25)).toBe('success');
    expect(pocketEffect(man, b, { ...b, hp: 8 }, 'failure', 25)).toBe('invalid');
});

test('a half-XP pickpocket at 25x matches the whole XP the client shows', () => {
    // pickpocket_rogue experience 365: 36.5 XP, 912.5 at 25x; the client shows a gain of 912 or 913.
    const p = pocketProfs.find(p => p.name === 'rogue')!;
    expect(p.xp).toBe(36.5);
    const b = { items: {}, xp: 1000, hp: 99 };
    expect(pocketEffect(p, b, { items: { 995: 30 }, xp: 1912, hp: 99 }, 'success', 25)).toBe('success');
    expect(pocketEffect(p, b, { items: { 1523: 1 }, xp: 1913, hp: 99 }, 'success', 25)).toBe('success');
    expect(pocketEffect(p, b, { items: { 995: 30 }, xp: 1911, hp: 99 }, 'success', 25)).toBe('invalid');
});

test('unsafe and unbounded pickpocket options fail before session actions', () => {
    expect(() => validatePocketOptions({ ...pocketOpts, members: false })).toThrow();
    expect(() => validatePocketOptions({ ...pocketOpts, attempts: 0 })).toThrow();
    expect(() => validatePocketOptions({ ...pocketOpts, food: 995 })).toThrow();
});

for (const [initialHp, attacked] of [[30, false], [12, false], [30, true]] as const) {
    test(`native failure damage is accounted; staged HP ${initialHp}${attacked ? ' and a hit from another attacker' : ''} bounds the next pocket`, async () => {
        const p = pocketProfs.find(p => p.name === 'man')!;
        let tick = 0;
        let xp = 0;
        let hp = initialHp;
        let coins = 0;
        let calls = 0;
        let lastAttempt = -100;
        // The client shows combat for longer than the stun after any damage. Route chain 52095974628 seed 8 ended on it at the end of its stun.
        const combat = { inCombat: false, targetType: 'none', lastDamageTick: -1 };
        let revision = 0;
        const messages: any[] = [];
        const listeners = new Set<() => void>();
        const pack = () => [{ id: 590, count: 1, slot: 0 }, { id: 995, count: coins, slot: 1 }].filter(i => i.count > 0);
        const s: any = {
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (f: () => void) => {
                listeners.add(f);
                return () => listeners.delete(f);
            },
            sdk: {
                getInventory: pack,
                getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp : 99 }),
                getSkillXp: () => xp,
                getState: () => ({
                    player: { lifeId: 1, worldX: 3200, worldZ: 3200, level: 0, combat },
                    inventory: pack(),
                    gameMessages: messages,
                    nearbyNpcs: [{ id: p.npcs[0], index: 4, distance: 1, inCombat: false, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
                }),
                sendInteractNpc: async (index: number, op: number) => {
                    expect(index).toBe(4);
                    expect(op).toBe(3);
                    calls++;
                    if (calls === 1) {
                        hp -= p.damage;
                        Object.assign(combat, { inCombat: true, lastDamageTick: tick });
                        messages.push({ text: `You fail to pick the ${p.pocket}.`, tick, observationId: ++revision });
                        lastAttempt = tick;
                    } else {
                        expect(tick - lastAttempt).toBeGreaterThanOrEqual(p.stunTicks - 1);
                        xp += p.xp;
                        coins += 3;
                        messages.push({ text: `You pick the ${p.pocket}.`, tick, observationId: ++revision });
                    }
                    return { success: true };
                },
            },
            bot: { dismissBlockingUI: async () => {} },
        };
        const timer = setInterval(() => {
            tick++;
            if (attacked && calls === 1 && tick === lastAttempt + 3) combat.lastDamageTick = tick;
            for (const f of listeners) f();
        }, 1);
        try {
            const result = await runPickpockets(s, p, pocketOpts);
            if (initialHp === 30 && !attacked) {
                expect(result).toMatchObject({ ok: true, successes: 1, failures: 1, attempts: 2, hp: 29, kitPreserved: true });
                expect(result.loot[995]).toBe(3);
                expect(calls).toBe(2);
            } else if (attacked) {
                expect(result).toMatchObject({ ok: false, failure: 'Error: pickpocket site/combat changed', failures: 1, attempts: 1 });
            } else {
                expect(result).toMatchObject({ ok: false, stop: 'health/food', successes: 0, failures: 1, attempts: 1, hp: 11, kitPreserved: true });
                expect(calls).toBe(1);
            }
        } finally {
            clearInterval(timer);
        }
    });
}

// A man walked behind a wall under the click. The client still names him as the target, with no new damage.
for (const [name, hit, stray] of [['goes on with another man', false, false], ['stops when something hits the thief', true, false], ['follows the men off its site', false, true]] as const) {
    test(`a pick that does not reach its man ${name}`, async () => {
        const p = pocketProfs.find(x => x.name === 'man')!;
        let tick = 0, xp = 0, coins = 0, revision = 0, x = 3200, walks = 0;
        const picks: number[] = [], messages: any[] = [], listeners = new Set<() => void>();
        const combat = { inCombat: false, targetType: 'none', targetIndex: -1, lastDamageTick: 0 };
        const pack = () => coins > 0 ? [{ id: 995, count: coins, slot: 1, optionsWithIndex: [] }] : [];
        const man = (index: number, distance: number) => ({ id: p.npcs[0], index, distance, inCombat: false, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] });
        const s: any = {
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
            sdk: {
                getInventory: pack,
                getSkill: (skill: string) => ({ level: skill === 'Hitpoints' ? 9 : 99, baseLevel: 99 }),
                getSkillXp: () => xp,
                getState: () => ({
                    player: { lifeId: 1, worldX: x, worldZ: 3200, level: 0, combat },
                    inventory: pack(),
                    gameMessages: messages,
                    nearbyNpcs: stray && picks.length === 1 && !walks ? [man(5, 9)] : [man(4, 1), man(5, 2)],
                }),
                sendInteractNpc: async (index: number) => {
                    picks.push(index);
                    if (picks.length === 1) {
                        Object.assign(combat, { inCombat: true, targetType: 'npc', targetIndex: index });
                        if (hit) setTimeout(() => { combat.lastDamageTick = tick; }, 5);
                        if (stray) x += 9;
                    } else {
                        xp += p.xp;
                        coins += 3;
                        messages.push({ text: `You pick the ${p.pocket}.`, tick, observationId: ++revision });
                    }
                    return { success: true };
                },
            },
            bot: { dismissBlockingUI: async () => {}, walkTo: async () => { walks++; return { success: true }; } },
        };
        const timer = setInterval(() => { tick++; for (const f of [...listeners]) f(); }, 1);
        try {
            const result = await runPickpockets(s, p, { ...pocketOpts, food: 0, eatAt: 3, hpFloor: 3, rest: true });
            if (hit) expect(result).toMatchObject({ ok: false, failure: 'Error: pickpocket site/combat changed', attempts: 1 });
            else {
                expect(result).toMatchObject({ ok: true, successes: 1, attempts: 2 });
                expect(picks).toEqual([4, 5]);
            }
            expect(walks).toBe(stray ? 1 : 0);
        } finally { clearInterval(timer); }
    });
}

test('a farm that goes on at another site reports the picks and coins of both', () => {
    const part = { ok: false, profile: 'man', stop: 'target missing', failure: '', successes: 43, failures: 12, attempts: 55, eaten: 0, hp: 6, xp: 8600, loot: { 995: 129 }, kitPreserved: true, ticks: 742 };
    expect(joinPockets(part, { ...part, ok: true, stop: 'target', successes: 45, failures: 3, attempts: 48, hp: 7, xp: 9000, loot: { 995: 135 }, ticks: 300 }, 1100))
        .toEqual({ ...part, ok: true, stop: 'target', successes: 88, failures: 15, attempts: 103, hp: 7, xp: 17_600, loot: { 995: 264 }, ticks: 1100 });
});

// --- Nature chest (formerly microbot-b-nature-chest.test.ts) ---
const natureState = (n = 0, coins = n * 3, xp = n * 25) =>
    ({
        player: { worldX: 2673, worldZ: 3301, level: 1, lifeId: 1 },
        skills: [{ name: 'Thieving', level: 28, experience: xp }, { name: 'Hitpoints', level: 10, experience: 1000 }],
        inventory: [{ id: 561, count: n, slot: 0 }, { id: 995, count: coins, slot: 1 }, { id: 1735, count: 1, slot: 2 }],
        nearbyLocs: [{ id: 2567, x: 2673, z: 3301, level: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Search for traps', opIndex: 2 }] }],
    }) as unknown as BotWorldState;
const natureOpts = { x: 2673, z: 3301, level: 1, maxLoots: 2, cap: 100, idleTicks: 40 };

test('options require explicit native location and finite limits', () => {
    expect(() => chestOptions({})).toThrow('CHEST_X');
    expect(() => chestOptions({ CHEST_X: '1', CHEST_Z: '2', CHEST_LEVEL: '1', MAX_LOOTS: 'NaN' })).toThrow('MAX_LOOTS');
    expect(chestOptions({ CHEST_X: '1', CHEST_Z: '2', CHEST_LEVEL: '1' }).maxLoots).toBe(10);
});

test('reward requires both items, XP and intact assets', () => {
    expect(natureChestEffect(natureState(), natureState())).toBe(false);
    expect(natureChestEffect(natureState(), natureState(1))).toBe(true);
    expect(() => natureChestEffect(natureState(), natureState(1, 2))).toThrow('reconcile');
    expect(() => natureChestEffect(natureState(), natureState(1, 3, 0))).toThrow('reconcile');
    const lost = natureState(1);
    lost.inventory.pop();
    expect(() => natureChestEffect(natureState(), lost)).toThrow('assets');
});

test('finite consumer uses traps option and exact output; stop prevents dispatch', async () => {
    let current = natureState();
    let tick = 0;
    const actions: number[] = [];
    const d = {
        state: () => current,
        tick: () => tick,
        stopped: () => false,
        act: async (_x: number, _z: number, id: number, op: number) => {
            expect(id).toBe(2567);
            actions.push(op);
            current = natureState(actions.length);
            return { success: true };
        },
        wait: async (p: () => boolean) => p(),
        step: async () => {
            tick++;
        },
    };
    expect(await runNatureChest(d, natureOpts)).toEqual({ loots: 2, natureRunes: 2, coins: 6, ticks: 1 });
    expect(actions).toEqual([2, 2]);
    await expect(runNatureChest({ ...d, stopped: () => true }, natureOpts)).rejects.toThrow('stopped');
    expect(actions.length).toBe(2);
});

test('wrong floor, no reward and idle chest terminate', async () => {
    let current = natureState();
    let tick = 0;
    const d = {
        state: () => current,
        tick: () => tick,
        stopped: () => false,
        act: async () => ({ success: true }),
        wait: async () => false,
        step: async () => {
            tick++;
        },
    };
    await expect(runNatureChest(d, { ...natureOpts, level: 0 })).rejects.toThrow('floor');
    await expect(runNatureChest(d, natureOpts)).rejects.toThrow('unobserved');
    current = { ...natureState(), nearbyLocs: [] };
    await expect(runNatureChest(d, { ...natureOpts, idleTicks: 2 })).rejects.toThrow('no progress');
});

// --- Thieving stalls (formerly microbot-c-stalls.test.ts) ---
test('all thirteen native stall rows resolve location and loot IDs', () => {
    const rows = stallRecipes();
    expect(rows).toHaveLength(13);
    expect(new Set(rows.map(r => r.loc)).size).toBe(13);
    expect(rows.find(r => r.name === 'stealing_silk_stall')).toMatchObject({ level: 20, respawn: 16 });
    expect(rows.filter(r => r.questGate)).toHaveLength(2);
});

test('stall progress requires one declared loot item and XP', () => {
    const r = stallRecipes().find(r => r.name === 'stealing_silk_stall')!;
    const before = [{ id: r.loot[0]!, count: 2 }];
    expect(stallEffect(r, before, [{ id: r.loot[0]!, count: 3 }], 20, 44)).toBe(true);
    expect(stallEffect(r, before, [{ id: r.loot[0]!, count: 3 }], 20, 20)).toBe(false);
    expect(stallEffect(r, before, [{ id: 995, count: 3 }], 20, 44)).toBe(false);
});

test('stall approach waits for the exact native owner and guard sight rules', () => {
    const tea = stallRecipes().find(r => r.name === 'stealing_tea_stall')!;
    expect(tea.owners).toContain(595);
    const player = { worldX: 3268, worldZ: 3410, level: 0 };
    expect(stallWatched(tea, player, [{ id: 595, x: 3271, z: 3411, inCombat: false }], () => true)).toBe(true);
    expect(stallWatched(tea, player, [{ id: 595, x: 3271, z: 3411, inCombat: false }], () => false)).toBe(false);
    expect(stallWatched(tea, player, [{ id: 595, x: 3274, z: 3411, inCombat: false }], () => true)).toBe(false);
    expect(stallWatched(tea, player, [{ id: 1, x: 3269, z: 3410, inCombat: false }], () => true)).toBe(false);
});

test('native stall projectile clipping is scoped to its sight query and restores walk flags on error', () => {
    let mask = 256;
    const grid = {
        isFlagged: (_x: number, _z: number, _l: number, bits: number) => (mask & bits) !== 0,
        __set: (_x: number, _z: number, _l: number, bits: number) => {
            mask = bits;
        },
    };
    expect(withStallSightBlocker(grid, { x: 1, z: 2, level: 0, width: 1, length: 1 }, () => mask)).toBe(256 | 131072);
    expect(mask).toBe(256);
    expect(() =>
        withStallSightBlocker(grid, { x: 1, z: 2, level: 0, width: 1, length: 1 }, () => {
            throw Error('query');
        }),
    ).toThrow('query');
    expect(mask).toBe(256);
});

test('each stall of the type blocks sight inside one query, and each tile gets its flags back', () => {
    const flags = new Map<string, number>([['5,5', 256], ['9,5', 0]]);
    const key = (x: number, z: number) => `${x},${z}`;
    const grid = {
        isFlagged: (x: number, z: number, _l: number, bits: number) => ((flags.get(key(x, z)) ?? 0) & bits) !== 0,
        __set: (x: number, z: number, _l: number, bits: number) => {
            flags.set(key(x, z), bits);
        },
    };
    const stalls = [{ x: 5, z: 5, level: 0, width: 1, length: 1 }, { x: 9, z: 5, level: 0, width: 1, length: 1 }];
    expect(withStallSightBlockers(grid, stalls, () => [flags.get('5,5'), flags.get('9,5')])).toEqual([256 | 131072, 131072]);
    expect([flags.get('5,5'), flags.get('9,5')]).toEqual([256, 0]);
    expect(() =>
        withStallSightBlockers(grid, stalls, () => {
            throw Error('query');
        }),
    ).toThrow('query');
    expect([flags.get('5,5'), flags.get('9,5')]).toEqual([256, 0]);
    expect(withStallSightBlockers(grid, [], () => flags.get('5,5'))).toBe(256);
});

test('finite silk worker retains declared loot and unrelated inventory', async () => {
    const r = stallRecipes().find(r => r.name === 'stealing_silk_stall')!;
    const items = [{ id: r.loot[0]!, count: 2 }, { id: 995, count: 9 }];
    let xp = 1;
    const s: any = {
        tick: () => 0,
        sdk: {
            getInventory: () => items,
            getSkill: () => ({ level: 99 }),
            getSkillXp: () => xp,
            getState: () => ({ player: { lifeId: 1 }, nearbyLocs: [{ id: r.loc, x: 1, z: 2 }] }),
            sendInteractLoc: async (_x: number, _z: number, id: number, op: number) => {
                expect([id, op]).toEqual([r.loc, 2]);
                items[0]!.count++;
                xp += 24;
                return { success: true };
            },
        },
    };
    expect(await stealStall(s, r.name, 1, 40)).toMatchObject({ ok: true, made: 1, preserved: true });
    expect(items[1]!.count).toBe(9);
});

test('life guard snapshots mutable respawn identity and latches death', () => {
    const state: any = { player: { lifeId: 7, respawnCount: 1 } };
    const s: any = { sdk: { getState: () => state, getSkill: () => ({ level: 10 }) } };
    const life = watchProductionLife(s);
    state.player.respawnCount = 2;
    expect(life.reason()).toBe('life changed');
    state.player.respawnCount = 1;
    expect(life.stopped()).toBe(true);
});

test('production life stops on damage, requested stop and ended session', async () => {
    let hp = 10;
    let stop = false;
    let end!: () => void;
    const s: any = {
        ended: new Promise<void>(r => {
            end = r;
        }),
        sdk: { getState: () => ({ player: { lifeId: 1 } }), getSkill: () => ({ level: hp }) },
    };
    const a = watchProductionLife(s);
    hp = 9;
    expect(a.reason()).toBe('damage observed');
    hp = 10;
    const b = watchProductionLife(s, () => stop);
    stop = true;
    expect(b.reason()).toBe('stop requested');
    stop = false;
    const c = watchProductionLife(s);
    end();
    await Promise.resolve();
    expect(c.reason()).toBe('session ended');
});

test('player monitor filters baseline, radius and explicitly ignored owners', () => {
    const players = [{ name: 'Owned', index: 1, distance: 2 }, { name: 'Old', index: 2, distance: 3 }, { name: 'New', index: 3, distance: 4 }];
    const p = { radius: 5, ignore: ['owned'], onlyNew: true, action: 'stop' as const };
    expect(monitoredPlayer(players, p, new Set(['old']))?.name).toBe('New');
    expect(monitoredPlayer(players, { ...p, radius: 1 }, new Set())).toBeUndefined();
});

// --- Bank-backed pickpocket trips (formerly microbot-pickpocket-trip.test.ts) ---
const tripJob: PickpocketTrip = {
    profile: 'man',
    bank: { x: 3185, z: 3436, level: 0 },
    site: { x: 3154, z: 3428, level: 0 },
    target: 4,
    batch: 2,
    cap: 2000,
    returnTicks: 300,
    members: true,
    reserve: 1,
    food: 379,
    foodPerSuccess: 7,
    attemptsPerSuccess: 6,
    hpFloor: 70,
    eatAt: 98,
    xpRate: 1,
};

function tripFixture(mode = 'normal') {
    let quietUntil = -1;
    let tick = 0;
    let hp = 99;
    let xp = 0;
    let generation = 1;
    let open = false;
    let calls = 0;
    let foods = 0;
    let withdrawals = 0;
    let returns = 0;
    let opens = 0;
    let stop = false;
    const messages: any[] = [];
    const inv: any[] = [];
    const gear: any[] = [];
    const bank: any[] = [{ id: 379, count: 29, name: 'Lobster', slot: 0 }, { id: 995, count: 37, name: 'Coins', slot: 1 }];
    const player = { name: 'Owned', worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false, combat: { inCombat: false, targetType: 'none', lastDamageTick: -1 } };
    const count = (a: any[], id: number) => a.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const add = (a: any[], id: number, n: number) => {
        const item = a.find(i => i.id === id);
        if (item) item.count += n;
        else a.push({ id, count: n, name: id === 379 ? 'Lobster' : 'Coins', slot: a.length, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
    };
    const eat = async () => {
        const row = inv.find(i => i.id === 379);
        if (!row) throw Error('no food');
        row.count--;
        if (row.count === 0) inv.splice(inv.indexOf(row), 1);
        foods++;
        hp = Math.min(99, hp + 12);
        return { success: true };
    };
    const s: any = {
        name: 'Owned',
        client: {
            localPlayer: { combatCycle: 0 },
            getClientCycle: () => tick * 25,
            membersAccount: 1,
            executeBotAction: () => ({ success: true }),
            objType: (id: number) => ({ certtemplate: -1, stackable: id === 995 }),
        },
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => {
            let active = true;
            const next = () =>
                queueMicrotask(() => {
                    if (active) {
                        tick++;
                        if (tick >= quietUntil) player.combat.inCombat = false;
                        cb();
                        next();
                    }
                });
            next();
            return () => {
                active = false;
            };
        },
        bankObservation: () => (open ? { generation, at: tick, items: bank } : null),
        sdk: {
            getStateAge: () => 0,
            getInventory: () => inv,
            getEquipment: () => gear,
            getSkill: (n: string) => ({ level: n === 'Hitpoints' ? hp : 99, baseLevel: 99 }),
            getSkillXp: () => xp,
            getState: () => ({
                player,
                inventory: inv,
                equipment: gear,
                bank: { isOpen: open, items: bank },
                interface: { isOpen: open },
                dialog: { isOpen: false },
                autoRetaliateEnabled: false,
                prayers: { activePrayers: Array(15).fill(false) },
                combatStyle: { known: true, currentStyle: 0 },
                skills: [{ name: 'Thieving', experience: xp }, { name: 'Hitpoints', experience: 100 }],
                nearbyPlayers: [],
                nearbyNpcs: [{ id: 1, index: 4, reachable: true, distance: 1, inCombat: false, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
                gameMessages: messages,
            }),
            sendCloseModal: async () => {
                open = false;
                return { success: true };
            },
            sendUseItem: eat,
            sendInteractNpc: async () => {
                calls++;
                if (mode === 'unknown') return { success: true };
                if (mode === 'life') {
                    player.lifeId++;
                    return { success: true };
                }
                const failure = (mode === 'normal' || mode === 'grace') && calls % 3 === 1;
                if (failure) {
                    hp--;
                    if (mode === 'grace') {
                        player.combat.inCombat = true;
                        player.combat.lastDamageTick = tick;
                        quietUntil = tick + 16;
                        s.client.localPlayer.combatCycle = s.client.getClientCycle() + 400;
                    }
                } else {
                    xp += 8;
                    add(inv, 995, 3);
                }
                messages.push({
                    type: mode === 'chat' ? 2 : 0,
                    sender: mode === 'chat' ? 'Other' : '',
                    fromSelf: false,
                    tick,
                    observationId: messages.length + 1,
                    text: failure ? "You fail to pick the man's pocket." : "You pick the man's pocket.",
                });
                if (mode === 'stop') stop = true;
                return { success: true };
            },
        },
        bot: {
            withdrawItem: async (item: any, n: number) => {
                withdrawals++;
                item.count -= n;
                add(inv, item.id, n);
                generation++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                const amount = count(inv, item.id);
                for (let i = inv.length - 1; i >= 0; i--) if (inv[i].id === item.id) inv.splice(i, 1);
                add(bank, item.id, amount);
                generation++;
                return { success: true };
            },
            openBank: async () => {
                opens++;
                open = true;
                generation++;
                return { success: true };
            },
            closeBank: async () => {
                open = false;
                return { success: true };
            },
            dismissBlockingUI: async () => {
                open = false;
            },
            eatFood: eat,
        },
    };
    const booth = { id: 2213, name: 'Bank booth', x: 3185, z: 3436, distance: 1, optionsWithIndex: [{ text: 'Bank', opIndex: 2 }] };
    s.sdk.getNearbyLocs = () => [booth];
    s.sdk.findNearbyNpc = () => null;
    s.sdk.sendInteractLoc = () => s.bot.openBank();
    s.sdk.sendBankWithdraw = (slot: number, n: number) => s.bot.withdrawItem(bank.find(i => i.slot === slot), n);
    s.sdk.sendBankDeposit = (slot: number, n: number) => s.bot.depositItem(inv.find(i => i.slot === slot), n);
    s.sdk.waitForCondition = async (predicate: any) => {
        const st = s.sdk.getState();
        if (!predicate(st)) throw Error('condition absent');
        return st;
    };
    s.sdk.findBankItem = (target: any) => bank.find(i => (typeof target === 'string' ? i.name.includes(target) : target.test(i.name)));
    const getState = s.sdk.getState;
    s.sdk.getState = () => {
        const st = getState();
        st.bank.noteMode = false;
        st.nearbyLocs = [booth];
        return st;
    };
    setEquipmentObserved(s.client, true);
    const bankRunner: any = async (_s: any, j: any, p: any, requestStop: () => boolean) => {
        let completed = 0;
        let trips = 0;
        let failure = '';
        let recoveryDeferred = false;
        try {
            while (completed < j.target) {
                if (requestStop()) throw Error('stopped');
                const n = Math.min(j.batch, j.target - completed);
                const amount = p.inputs[379] * n;
                expect(count(bank, 379) - amount).toBeGreaterThanOrEqual(j.reserve);
                bank.find(i => i.id === 379).count -= amount;
                add(inv, 379, amount);
                withdrawals++;
                open = false;
                player.worldX = p.site.x;
                player.worldZ = p.site.z;
                const made = await p.run(n, j.cap, () => hp < 99 || requestStop());
                completed += made;
                trips++;
                player.worldX = p.bank.x;
                player.worldZ = p.bank.z;
                for (const row of inv.splice(0)) add(bank, row.id, row.count);
                returns++;
            }
        } catch (e) {
            failure = String(e);
            recoveryDeferred = p.deferBankRecovery();
            if (!recoveryDeferred) {
                player.worldX = p.bank.x;
                player.worldZ = p.bank.z;
                for (const row of inv.splice(0)) add(bank, row.id, row.count);
                returns++;
            }
        }
        open = false;
        return { ok: !failure && completed >= j.target && !requestStop(), atBank: !recoveryDeferred, completed, trips, failure, recoveryDeferred };
    };
    return {
        s,
        bank,
        inv,
        player,
        bankRunner,
        regenerate: () => {
            hp = Math.min(99, hp + 1);
        },
        stop: () => stop,
        calls: () => calls,
        foods: () => foods,
        withdrawals: () => withdrawals,
        returns: () => returns,
        opens: () => opens,
        tick: () => tick,
    };
}

test('all 13 native profile contracts accept actual declared spawns and source foods', () => {
    const npcs = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../knowledge/npcs.json'), 'utf8')) as any[];
    for (const p of pickpocketProfiles()) {
        const n = npcs.find(n => p.npcs.includes(n.id) && n.spawns.length);
        const site = n.spawns[0];
        expect(validatePickpocketTrip({ ...tripJob, profile: p.name, site: { x: site.x, z: site.z, level: site.level }, hpFloor: 1, eatAt: 50 }).profile.name).toBe(p.name);
    }
    expect(() => validatePickpocketTrip({ ...tripJob, site: { x: 1, z: 1, level: 0 } })).toThrow('native profile spawn');
});

test('actual single-attempt worker plus shared-bank callback makes 2 trips with native failures, owned food and exact XP/stock', async () => {
    const f = tripFixture();
    const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
    expect(r).toMatchObject({ ok: true, trips: 2, verifiedSuccesses: 4, verifiedFailures: 2, eaten: 2, balanced: true, exactXp: true, paidXp: 32, recoveryDeferred: false });
    expect(f.foods()).toBe(2);
    expect(f.bank.find(i => i.id === 379).count).toBe(27);
    expect(f.bank.find(i => i.id === 995).count).toBe(49);
    expect(f.inv).toHaveLength(0);
    expect(f.s.bankObservation()).toBeNull();
    expect(f.opens()).toBe(2);
});

test('actual shared runBankProfile consumer allows native stun damage inside producer then requires healed bank handoff', async () => {
    const f = tripFixture();
    f.player.worldX = tripJob.site!.x;
    f.player.worldZ = tripJob.site!.z;
    const r = await runPickpocketTrips(f.s, { ...tripJob, bank: tripJob.site }, f.stop, { bank: runBankProfile });
    expect(r).toMatchObject({ ok: true, trips: 2, completed: 4, verifiedFailures: 2, eaten: 2, balanced: true, exactXp: true });
    expect(f.inv).toHaveLength(0);
    expect(f.bank.find(i => i.id === 995).count).toBe(49);
    expect(f.s.sdk.getSkill('Hitpoints').level).toBe(99);
    expect(f.s.bankObservation()).toBeNull();
});

test('unknown attempted pocket and player-chat effect never repeat or invoke bank recovery', async () => {
    for (const mode of ['unknown', 'chat']) {
        const f = tripFixture(mode);
        const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
        expect(r.ok).toBe(false);
        expect(r.recoveryDeferred).toBe(true);
        expect(f.calls()).toBe(1);
        expect(f.returns()).toBe(0);
        expect(r.verifiedSuccesses).toBe(0);
    }
});

test('stop immediately after a fresh paid success reconciles once then returns owned stock without another attempt', async () => {
    const f = tripFixture('stop');
    const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
    expect(r).toMatchObject({ ok: false, verifiedSuccesses: 1, balanced: true, recoveryDeferred: false, exactXp: true });
    expect(f.calls()).toBe(1);
    expect(f.returns()).toBe(1);
    expect(f.inv).toHaveLength(0);
});

test('missing total owned food or initial stop sends zero withdrawals and pockets', async () => {
    for (const mode of ['stock', 'stop']) {
        const f = tripFixture();
        if (mode === 'stock') f.bank[0].count = 1;
        const r = await runPickpocketTrips(f.s, tripJob, () => mode === 'stop', { bank: f.bankRunner });
        expect(r.ok).toBe(false);
        expect(f.calls()).toBe(0);
        expect(f.withdrawals()).toBe(0);
    }
});

test('original life and insufficient source-derived food budget reject without a repeated action', async () => {
    const f = tripFixture('life');
    const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
    expect(r.ok).toBe(false);
    expect(f.calls()).toBe(1);
    expect(f.returns()).toBe(0);
    const g = tripFixture();
    await expect(runPickpocketTrips(g.s, { ...tripJob, foodPerSuccess: 1 }, g.stop, { bank: f.bankRunner })).rejects.toThrow('native failure damage');
    expect(g.withdrawals()).toBe(0);
});

test('trip global/account/role stop detection uses injected files only', () => {
    expect(pocketTripStop('Owned', () => false, p => p === '.practice/stop-all')).toBe(true);
    expect(pocketTripStop('Owned', () => false, p => p === '.practice/stop-Owned')).toBe(true);
    expect(pocketTripStop('Owned', () => false, p => p === '.practice/stop-microbot-pickpocket-trip')).toBe(true);
});

test('modal close owner or original client handoff blocks subsequent bank input', async () => {
    for (const changed of ['owner', 'client']) {
        const f = tripFixture();
        f.s.sdk.sendCloseModal = async () => {
            await Promise.resolve();
            if (changed === 'owner') f.s.client.executeBotAction = () => ({ success: true });
            else f.s.client = { ...f.s.client };
            return { success: true };
        };
        await expect(runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner })).rejects.toThrow('owner lost');
        expect(f.opens()).toBe(0);
        expect(f.withdrawals()).toBe(0);
        expect(f.calls()).toBe(0);
    }
});

test('actual openBank door retry helper cannot walk or open a door after awaited owner handoff', async () => {
    for (const route of ['walk', 'door']) {
        const f = tripFixture();
        const client = f.s.client;
        const owner = client.executeBotAction;
        let walks = 0;
        let doors = 0;
        f.s.sdk.sendWalk = async () => {
            walks++;
            return { success: true };
        };
        f.s.sdk.sendInteractLoc = async () => {
            doors++;
            return { success: true };
        };
        if (route === 'door') f.s.sdk.getNearbyLocs = () => [{ id: 1, name: 'Door', x: 3186, z: 3436, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }];
        const view = pocketOwnedActions(f.s, () => f.s.client === client && client.executeBotAction === owner);
        (view.bot as any)._openBankOnce = async () => {
            await Promise.resolve();
            client.executeBotAction = () => ({ success: true });
            return { success: false, reason: 'cant_reach' };
        };
        await expect(view.bot.openBank()).rejects.toThrow('input owner absent');
        expect(walks).toBe(0);
        expect(doors).toBe(0);
    }
});

test('real BotActions food dismissal continuation refuses paid dispatch and Session.direct after ownership handoff', async () => {
    for (const changed of ['owner', 'client']) {
        const f = tripFixture();
        const client = f.s.client;
        const owner = client.executeBotAction;
        let paid = 0;
        let direct = 0;
        f.inv.push({ id: 379, count: 1, name: 'Lobster', slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
        f.s.sdk.sendUseItem = async () => {
            paid++;
            return { success: true };
        };
        f.s.direct = () => {
            direct++;
        };
        f.s.bot = new BotActions(f.s.sdk);
        f.s.bot.dismissBlockingUI = async () => {
            await Promise.resolve();
            if (changed === 'owner') client.executeBotAction = () => ({ success: true });
            else f.s.client = { ...client };
        };
        const view = pocketOwnedActions(f.s, () => f.s.client === client && client.executeBotAction === owner);
        view.bot.dismissBlockingUI = f.s.bot.dismissBlockingUI;
        await expect(view.bot.eatFood(f.inv[0])).rejects.toThrow('input owner absent');
        expect(() => view.direct({} as any)).toThrow('input owner absent');
        expect(paid).toBe(0);
        expect(direct).toBe(0);
        expect(f.inv[0].count).toBe(1);
    }
});

test('real lower worker known failed pocket waits native combat grace then heals before next paid attempt', async () => {
    const f = tripFixture('grace');
    const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
    expect(r).toMatchObject({ ok: true, trips: 2, verifiedSuccesses: 4, verifiedFailures: 2, eaten: 2, balanced: true, recoveryDeferred: false });
    expect(f.calls()).toBe(6);
    expect(f.foods()).toBe(2);
    expect(f.s.sdk.getSkill('Hitpoints').level).toBe(99);
});

test('known-failure quiet settlement rejects new target, peer or stock change after exactly one early food', async () => {
    for (const change of ['target', 'peer', 'stock']) {
        const f = tripFixture('grace');
        const get = f.s.sdk.getState;
        f.s.sdk.getState = () => {
            const st = get();
            if (f.tick() >= 12 && st.player.combat.inCombat) {
                if (change === 'target') st.player.combat.targetType = 'npc';
                if (change === 'peer') st.nearbyPlayers = [{ name: 'Visitor' }];
                if (change === 'stock' && !f.inv.some(i => i.id === 554)) f.inv.push({ id: 554, count: 1, slot: 27 });
            }
            return st;
        };
        const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
        expect(r.ok).toBe(false);
        expect(f.calls()).toBe(1);
        expect(f.foods()).toBe(1);
    }
});

test('known damage grace uses native 400 client cycles, not vanilla 16 game observations', async () => {
    const f = tripFixture('grace');
    let cycle = 0;
    const on = f.s.onTick;
    f.s.client.getClientCycle = () => cycle;
    f.s.onTick = (cb: () => void) =>
        on(() => {
            cycle += 2;
            if (f.s.client.localPlayer.combatCycle > cycle) f.player.combat.inCombat = true;
            cb();
        });
    const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
    expect(r).toMatchObject({ ok: true, verifiedFailures: 2, eaten: 2, trips: 2, recoveryDeferred: false });
    expect(f.tick()).toBeGreaterThan(200);
    expect(f.foods()).toBe(2);
});

test('exact early owned food precedes passive regeneration during accelerated native combat grace', async () => {
    const f = tripFixture('grace');
    const on = f.s.onTick;
    let cycle = 0;
    f.s.client.getClientCycle = () => cycle;
    f.s.onTick = (cb: () => void) =>
        on(() => {
            cycle += 2;
            if (f.s.client.localPlayer.combatCycle > cycle) f.player.combat.inCombat = true;
            if (f.tick() === 30) {
                f.regenerate();
                expect(f.foods()).toBe(1);
                expect(f.s.sdk.getSkill('Hitpoints').level).toBe(99);
            }
            cb();
        });
    const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
    expect(r).toMatchObject({ ok: true, verifiedFailures: 2, eaten: 2, trips: 2, balanced: true, recoveryDeferred: false });
    expect(f.foods()).toBe(2);
    expect(f.bank.find(i => i.id === 379).count).toBe(27);
});

test('new incoming hit during early food cannot be rebased even when food restores exact HP 99', async () => {
    for (const during of ['dispatch', 'settlement']) {
        const f = tripFixture('grace');
        const use = f.s.sdk.sendUseItem;
        const on = f.s.onTick;
        let changed = false;
        const incoming = () => {
            changed = true;
            f.player.combat.lastDamageTick = f.tick();
            f.s.client.localPlayer.combatCycle += 25;
        };
        if (during === 'dispatch') {
            f.s.sdk.sendUseItem = async (...a: any[]) => {
                const r = await use(...a);
                incoming();
                return r;
            };
        } else {
            f.s.onTick = (cb: () => void) =>
                on(() => {
                    if (!changed && f.foods() === 1) incoming();
                    cb();
                });
        }
        const r = await runPickpocketTrips(f.s, tripJob, f.stop, { bank: f.bankRunner });
        expect(r.ok).toBe(false);
        expect(r.recoveryDeferred).toBe(true);
        expect(f.calls()).toBe(1);
        expect(f.foods()).toBe(1);
        expect(f.returns()).toBe(0);
        expect(f.s.sdk.getSkill('Hitpoints').level).toBe(99);
    }
});

test('a stable knights farm started outside the market walks the world route to the market bank; a stop on it is a stop', async () => {
    // Live: "no goldfarm progress: start in Ardougne market, not ..." at ticks=0.
    const { goldfarmEntryTravel } = await import('../src/gather/thieving');
    const at = (worldX: number, worldZ: number, thieving = 60) => ({
        onTick: () => () => {},
        sdk: { getState: () => ({ player: atTile(worldX, worldZ) }), getSkill: () => ({ level: thieving, baseLevel: thieving }) },
    }) as any;
    const asked: unknown[] = [];
    const cfg = { deps: { walkTargetPersist: async (_s: unknown, to: unknown) => { asked.push(to); return { ok: false, reason: 'precondition', detail: 'test route end' }; } } } as any;
    const far = await goldfarmEntryTravel(at(3185, 3436), cfg, () => false);
    expect(asked).toEqual([{ x: BANK_SPOT.x, z: BANK_SPOT.z, level: 0 }]);
    expect(far).toEqual({ ok: false, stopped: false, detail: 'precondition test route end' });
    expect(await goldfarmEntryTravel(at(BANK_SPOT.x, BANK_SPOT.z), cfg, () => false)).toMatchObject({ ok: true });
    expect(await goldfarmEntryTravel(at(3185, 3436, 40), cfg, () => false)).toMatchObject({ ok: true });
    expect(asked).toHaveLength(1);
    expect(await goldfarmEntryTravel(at(3185, 3436), cfg, () => true)).toMatchObject({ ok: false, stopped: true });
});

test('isSafePickpocketLowHp defers HP floor only during non-combat target stuns and re-arms on any real combat threat', () => {
    const knightRe = /^knight of ardougne$/i;
    const baseState = {
        player: { isDead: false, combat: { targetType: 'none' } },
        nearbyNpcs: [{ name: 'Knight of Ardougne', targetIndex: 32768 + 7 }],
        nearbyPlayers: [],
    } as any;
    expect(isSafePickpocketLowHp(baseState, { hp: 7, maxStunDamage: 3, targetNpcRe: knightRe, active: true, recentCombatHit: false })).toBe(true);
    expect(isSafePickpocketLowHp(baseState, { hp: 3, maxStunDamage: 3, targetNpcRe: knightRe, active: true, recentCombatHit: false })).toBe(false);
    expect(isSafePickpocketLowHp(baseState, { hp: 7, maxStunDamage: 3, targetNpcRe: knightRe, active: false, recentCombatHit: false })).toBe(false);
    expect(isSafePickpocketLowHp(baseState, { hp: 7, maxStunDamage: 3, targetNpcRe: knightRe, active: true, recentCombatHit: true })).toBe(false);
    expect(
        isSafePickpocketLowHp(
            { ...baseState, nearbyNpcs: [{ name: 'Guard', targetIndex: 32768 + 7 }] } as any,
            { hp: 7, maxStunDamage: 3, targetNpcRe: knightRe, active: true, recentCombatHit: false },
        ),
    ).toBe(false);
    expect(
        isSafePickpocketLowHp(
            { ...baseState, player: { isDead: false, combat: { targetType: 'npc' } } } as any,
            { hp: 7, maxStunDamage: 3, targetNpcRe: knightRe, active: true, recentCombatHit: false },
        ),
    ).toBe(false);
    expect(
        isSafePickpocketLowHp(
            { ...baseState, nearbyPlayers: [{ index: 99, combatTargetType: 'player', combatTargetIndex: 7 }] } as any,
            { hp: 7, maxStunDamage: 3, targetNpcRe: knightRe, active: true, recentCombatHit: false },
        ),
    ).toBe(false);
});

test('classifyPickpocketTick and canFreeEatBeforePick model rev-289 fail/stun timing and zero-delay eats', () => {
    expect(
        classifyPickpocketTick({
            coinsBefore: 0,
            coinsAfter: 0,
            hpBefore: 10,
            hpAfter: 10,
            afterCursor: 10,
            messages: [
                { observationId: 10, text: "You've been stunned!" },
                { observationId: 11, text: "You fail to pick the knight's pocket." },
            ],
        }),
    ).toBe('failed');
    expect(
        classifyPickpocketTick({
            coinsBefore: 0,
            coinsAfter: 0,
            hpBefore: 10,
            hpAfter: 10,
            afterCursor: 10,
            messages: [
                { observationId: 11, text: "You fail to pick the knight's pocket." },
                { observationId: 12, text: "You've been stunned!" },
            ],
        }),
    ).toBe('stunned');
    expect(
        classifyPickpocketTick({
            coinsBefore: 0,
            coinsAfter: 50,
            hpBefore: 10,
            hpAfter: 10,
            afterCursor: 10,
            messages: [],
        }),
    ).toBe('success');

    expect(
        canFreeEatBeforePick({ hp: 7, maxHp: 10, healAmount: 7, minSafetyHp: 4, tick: 21, actionDelayEnd: 20, lastEatTick: 0 }),
    ).toBe(false);
    expect(
        canFreeEatBeforePick({ hp: 7, maxHp: 10, healAmount: 7, minSafetyHp: 4, tick: 22, actionDelayEnd: 20, lastEatTick: 0 }),
    ).toBe(true);
    expect(
        canFreeEatBeforePick({ hp: 7, maxHp: 10, healAmount: 7, minSafetyHp: 4, tick: 22, actionDelayEnd: 20, lastEatTick: 20 }),
    ).toBe(false);
    expect(
        canFreeEatBeforePick({ hp: 46, maxHp: 50, healAmount: 7, minSafetyHp: 4, tick: 25, actionDelayEnd: 20, lastEatTick: 0 }),
    ).toBe(false);
    expect(
        canFreeEatBeforePick({ hp: 43, maxHp: 50, healAmount: 7, minSafetyHp: 4, tick: 25, actionDelayEnd: 20, lastEatTick: 0 }),
    ).toBe(true);
    // Large fish with maxOverheal allow free-tick eats up to maxOverheal HP shy of full heal.
    expect(
        canFreeEatBeforePick({ hp: 41, maxHp: 50, healAmount: 12, minSafetyHp: 4, tick: 25, actionDelayEnd: 20, lastEatTick: 0 }),
    ).toBe(false);
    expect(
        canFreeEatBeforePick({ hp: 41, maxHp: 50, healAmount: 12, minSafetyHp: 4, tick: 25, actionDelayEnd: 20, lastEatTick: 0, maxOverheal: 3 }),
    ).toBe(true);
    expect(
        canFreeEatBeforePick({ hp: 42, maxHp: 50, healAmount: 12, minSafetyHp: 4, tick: 25, actionDelayEnd: 20, lastEatTick: 0, maxOverheal: 3 }),
    ).toBe(false);
    // Late-start pickpocket attempts land on sentTick + 2 or later.
    expect(hasLatePickAttempt([{ observationId: 11, tick: 21, text: "You attempt to pick the knight's pocket." }], 10, 20)).toBe(false);
    expect(hasLatePickAttempt([{ observationId: 11, tick: 22, text: "You attempt to pick the knight's pocket." }], 10, 20)).toBe(true);
    expect(hasLatePickAttempt([{ observationId: 10, tick: 22, text: "You attempt to pick the knight's pocket." }], 10, 20)).toBe(false);
});

test('createPickpocketTickTracker tracks stuns, multi-bite cake eats without double-counting, and combat threats', () => {
    let tick = 10;
    let hp = 10;
    let foodCount = 2; // Cake + 2/3 cake keep foodCount constant across bites 1 and 2
    let active = true;
    const gameMessages: { observationId: number; tick: number; text: string }[] = [];
    const state: any = {
        player: { isDead: false, combat: { targetType: 'none' } },
        nearbyNpcs: [{ name: 'Knight of Ardougne', targetIndex: 32768 + 1 }],
        nearbyPlayers: [],
        gameMessages,
    };
    const tracker = createPickpocketTickTracker(
        { tick: () => tick, sdk: { getState: () => state } as any },
        { dmg: 3, hp: () => hp, foodCount: () => foodCount, maxMsgCursor: () => -1, active: () => active, targetNpcRe: /^knight of ardougne$/i },
    );

    // Stun at tick 14 sets stunUntil=22, actionDelay=22, readyTick=21.
    tick = 14;
    hp = 7;
    gameMessages.push({ observationId: 1, tick: 14, text: "You've been stunned!" });
    tracker.stepTick();
    expect(tracker.stunUntil()).toBe(22);
    expect(tracker.actionDelay()).toBe(22);
    expect(tracker.readyTick()).toBe(21);
    expect(tracker.isPlannedLowHp()).toBe(true);

    // Eating bite 1 of a Cake (foodCount stays 2 as Cake becomes 2/3 cake): consume message updates actionDelay +3 without noteDirectEatConsumed double-count.
    tick = 24;
    hp = 10;
    const genBefore = tracker.eatGeneration();
    gameMessages.push({ observationId: 2, tick: 24, text: 'You eat the cake.' });
    tracker.stepTick();
    expect(tracker.actionDelay()).toBe(25);
    expect(tracker.lastEatTick()).toBe(24);
    expect(tracker.eatGeneration()).toBe(genBefore + 1);
    tracker.noteDirectEatConsumed(26, genBefore);
    expect(tracker.actionDelay()).toBe(25);

    // Non-stun hit breaks deferred HP floor for 16 ticks, and active=false drops deferral immediately.
    tick = 27;
    hp = 6;
    tracker.stepTick();
    expect(tracker.isPlannedLowHp()).toBe(false);
    active = false;
    tick = 50;
    expect(tracker.isPlannedLowHp()).toBe(false);

    // Same-tick eat + stun overwrites actionDelay to tick+8 (not tick+11) and noteDirectEatConsumed does not inflate after stun.
    active = true;
    tick = 55;
    hp = 10;
    const preSameTickGen = tracker.eatGeneration();
    gameMessages.push({ observationId: 3, tick: 55, text: 'You eat the cake.' });
    gameMessages.push({ observationId: 4, tick: 55, text: "You've been stunned!" });
    tracker.stepTick();
    expect(tracker.actionDelay()).toBe(63);
    tracker.noteDirectEatConsumed(55, preSameTickGen);
    expect(tracker.actionDelay()).toBe(63);

    // Unseen eat fallback followed by a stun at >= sentTick must not add +3 onto the stun delay.
    tick = 65;
    const preUnseenGen = tracker.eatGeneration();
    tick = 68;
    gameMessages.push({ observationId: 5, tick: 68, text: "You've been stunned!" });
    tracker.stepTick();
    expect(tracker.eatGeneration()).toBe(preUnseenGen);
    expect(tracker.actionDelay()).toBe(76);
    tracker.noteDirectEatConsumed(65, preUnseenGen);
    expect(tracker.eatGeneration()).toBe(preUnseenGen + 1);
    expect(tracker.actionDelay()).toBe(76);
});

test('runPickpockets wakes at D + stunTicks - 1 with zero-slip multiplex alignment', async () => {
    const p = pocketProfs.find(x => x.name === 'man')!;
    let tick = 0;
    let xp = 0;
    let hp = 30;
    let coins = 0;
    let revision = 0;
    let calls = 0;
    let failTick = -1;
    let nextPickTick = -1;
    let bones = 5;
    const buryTicks: number[] = [];
    const messages: any[] = [];
    const listeners = new Set<() => void>();
    const pack = () =>
        [
            { id: 526, count: bones, slot: 0, optionsWithIndex: [{ text: 'Bury', opIndex: 1 }] },
            ...(coins > 0 ? [{ id: 995, count: coins, slot: 1, optionsWithIndex: [] }] : []),
        ].filter(i => i.count > 0);
    const s: any = {
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        direct: async (a: any) => {
            if (a.type === 'useInventoryItem' && a.slot === 0 && bones > 0) {
                buryTicks.push(tick);
                bones--;
            }
            return { success: true };
        },
        sdk: {
            getInventory: pack,
            getEquipment: () => [],
            getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp : 99, baseLevel: name === 'Hitpoints' ? 30 : 99 }),
            getSkillXp: () => xp,
            getState: () => ({
                player: { lifeId: 1, worldX: 3200, worldZ: 3200, level: 0, combat: { inCombat: false } },
                inventory: pack(),
                gameMessages: messages,
                nearbyNpcs: [{ id: p.npcs[0], index: 4, distance: 1, inCombat: false, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
            }),
            sendInteractNpc: async () => {
                calls++;
                if (calls === 1) {
                    failTick = tick;
                    hp -= p.damage;
                    messages.push({ text: `You fail to pick the ${p.pocket}.`, tick, observationId: ++revision });
                } else {
                    nextPickTick = tick;
                    xp += p.xp;
                    coins += 3;
                    messages.push({ text: `You pick the ${p.pocket}.`, tick, observationId: ++revision });
                }
                return { success: true };
            },
        },
        bot: { dismissBlockingUI: async () => {} },
    };
    const timer = setInterval(() => {
        tick++;
        for (const f of [...listeners]) f();
    }, 1);
    try {
        const res = await runPickpockets(s, p, { ...pocketOpts, multiplex: true });
        expect(res.ok).toBe(true);
        // Wakes on exact D + p.stunTicks - 1 (7 ticks for 8t stun) and never slips past readyTick.
        expect(nextPickTick - failTick).toBe(p.stunTicks - 1);
        expect(buryTicks.length).toBeGreaterThanOrEqual(1);
        // No bury may start with < 2 ticks remaining before readyTick.
        for (const bt of buryTicks) {
            expect(failTick + p.stunTicks - 1 - bt).toBeGreaterThanOrEqual(2);
        }
    } finally {
        clearInterval(timer);
    }
});

test('runPickpockets eats without a 3-tick post-eat rest and dispatches pickpocket immediately', async () => {
    const p = pocketProfs.find(x => x.name === 'man')!;
    let tick = 0;
    let xp = 0;
    let hp = 15;
    let sharks = 2;
    let coins = 0;
    let revision = 0;
    let eatObservedTick = -1;
    let pickTick = -1;
    const messages: any[] = [];
    const listeners = new Set<() => void>();
    const pack = () =>
        [
            ...(sharks > 0 ? [{ id: 385, count: sharks, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }] : []),
            ...(coins > 0 ? [{ id: 995, count: coins, slot: 1, optionsWithIndex: [] }] : []),
        ];
    const s: any = {
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        sdk: {
            getInventory: pack,
            getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp : 99, baseLevel: 99 }),
            getSkillXp: () => xp,
            getState: () => ({
                player: { lifeId: 1, worldX: 3200, worldZ: 3200, level: 0, combat: { inCombat: false } },
                inventory: pack(),
                gameMessages: messages,
                nearbyNpcs: [{ id: p.npcs[0], index: 4, distance: 1, inCombat: false, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
            }),
            sendUseItem: async () => {
                sharks--;
                hp += 20;
                eatObservedTick = tick;
                return { success: true };
            },
            sendInteractNpc: async () => {
                pickTick = tick;
                xp += p.xp;
                coins += 3;
                messages.push({ text: `You pick the ${p.pocket}.`, tick, observationId: ++revision });
                return { success: true };
            },
        },
        bot: { dismissBlockingUI: async () => {} },
    };
    const timer = setInterval(() => {
        tick++;
        for (const f of [...listeners]) f();
    }, 1);
    try {
        const res = await runPickpockets(s, p, { ...pocketOpts, food: 385, eatAt: 20, hpFloor: 10 });
        expect(res).toMatchObject({ ok: true, eaten: 1, successes: 1 });
        // Same-tick free eat: pickpocket fires on the exact tick the eat heals with zero 3-tick rest.
        expect(pickTick - eatObservedTick).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('runPickpockets rests with no food when the caller asks for it, and stops when not', async () => {
    const p = pocketProfs.find(x => x.name === 'man')!;
    const run = async (rest: boolean) => {
        let tick = 0, xp = 0, coins = 0, revision = 0, pickTick = -1;
        const messages: any[] = [], listeners = new Set<() => void>();
        const pack = () => coins > 0 ? [{ id: 995, count: coins, slot: 1, optionsWithIndex: [] }] : [];
        const hp = () => tick < 50 ? 4 : 5;
        const s: any = {
            tick: () => tick,
            ended: new Promise(() => {}),
            onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
            sdk: {
                getInventory: pack,
                getSkill: (name: string) => ({ level: name === 'Hitpoints' ? hp() : 99, baseLevel: 99 }),
                getSkillXp: () => xp,
                getState: () => ({
                    player: { lifeId: 1, worldX: 3200, worldZ: 3200, level: 0, combat: { inCombat: false } },
                    inventory: pack(),
                    gameMessages: messages,
                    nearbyNpcs: [{ id: p.npcs[0], index: 4, distance: 1, inCombat: false, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }],
                }),
                sendInteractNpc: async () => {
                    pickTick = tick;
                    xp += p.xp;
                    coins += 3;
                    messages.push({ text: `You pick the ${p.pocket}.`, tick, observationId: ++revision });
                    return { success: true };
                },
            },
            bot: { dismissBlockingUI: async () => {} },
        };
        const timer = setInterval(() => { tick++; for (const f of [...listeners]) f(); }, 1);
        try {
            return { res: await runPickpockets(s, p, { ...pocketOpts, food: 0, eatAt: 3, hpFloor: 3, rest }), pickTick };
        } finally { clearInterval(timer); }
    };
    const rested = await run(true);
    expect(rested.res).toMatchObject({ ok: true, successes: 1 });
    expect(rested.pickTick).toBeGreaterThanOrEqual(50);
    await expect(run(false)).rejects.toThrow('pickpocket entry state/level/health missing');
});

// opts.bankCoins starts the bank with coins the run can withdraw; opts.noted adds a noted lobster, which sends the run
// to the bank first.
// opts.pace is the ticks between two answers of the server: a crowd that takes the knight.
function makeKnightSession(initialLevel: number, opts: { bankCoins?: number; noted?: boolean; noFood?: boolean; packCoins?: number; emptyReads?: number; pace?: number } = {}) {
    let tick = 0;
    let thievingLevel = initialLevel;
    let xp = 200_000;
    let bankOpen = false;
    let bankCoins = opts.bankCoins ?? 0;
    const canWithdraw = bankCoins > 0;
    let bankGen = 1;
    const player = { worldX: 2653, worldZ: 3302, level: 0, lifeId: 1, respawnCount: 0, isDead: false, animId: -1, spotanimId: -1, combat: { inCombat: false } };
    const inv: any[] = opts.noFood ? [] : [{ id: 379, name: 'Lobster', count: 5, slot: 0, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }];
    if (opts.noted) inv.push({ id: 380, name: 'Lobster', count: 10, slot: 1, optionsWithIndex: [] });
    if (opts.packCoins) inv.push({ id: 995, name: 'Coins', count: opts.packCoins, slot: inv.length, optionsWithIndex: [] });
    // The first reads of a fresh login can see an empty pack before the inventory arrives.
    let emptyReads = opts.emptyReads ?? 0;
    const invView = () => (emptyReads-- > 0 ? [] : inv.map(i => ({ ...i })));
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick += opts.pace ?? 1;
        for (const f of [...listeners]) f();
    }, 1);
    const depositCoins = () => {
        const noted = inv.findIndex(i => i.id === 380);
        if (noted >= 0) inv.splice(noted, 1);
        const idx = inv.findIndex(i => i.id === 995);
        if (idx >= 0) {
            bankCoins += inv[idx].count;
            inv.splice(idx, 1);
            bankGen++;
        }
        inv.forEach((it, i) => { it.slot = i; });
    };
    const bankItems = () => (bankCoins > 0 ? [{ id: 995, name: 'Coins', count: bankCoins, slot: 0 }] : []);
    const s: any = {
        name: 'TargetLvlBot',
        tick: () => tick,
        ended: new Promise(() => {}),
        bankObservation: () => ({ generation: bankGen, at: Date.now(), items: bankItems() }),
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        direct: async (a: any) => {
            if (a?.type === 'interactNpc') {
                const coinRow = inv.find(i => i.id === 995);
                if (coinRow) coinRow.count += 50;
                else inv.push({ id: 995, name: 'Coins', count: 50, slot: inv.length, optionsWithIndex: [] });
                xp += 2100;
                thievingLevel = 99;
            } else if (a?.type === 'bankDeposit') {
                depositCoins();
            } else if (a?.type === 'bankWithdraw' && canWithdraw) {
                const n = Number(a.amount) < 0 ? bankCoins : Math.min(Number(a.amount), bankCoins);
                bankCoins -= n;
                const coinRow = inv.find(i => i.id === 995);
                if (coinRow) coinRow.count += n;
                else inv.push({ id: 995, name: 'Coins', count: n, slot: inv.length, optionsWithIndex: [] });
                bankGen++;
            } else if (a?.type === 'interactLoc') {
                bankOpen = true;
                bankGen++;
            } else if (a?.type === 'walkTo') {
                player.worldX = a.x;
                player.worldZ = a.z;
            } else if (a?.type === 'closeModal') {
                bankOpen = false;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                inGame: true,
                player,
                inventory: invView(),
                bank: { isOpen: bankOpen, items: bankItems() },
                dialog: { isOpen: false },
                gameMessages: [],
                nearbyNpcs: [
                    { index: 2, id: 23, name: 'Knight of Ardougne', x: 2653, z: 3303, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] },
                ],
                nearbyLocs: [
                    { id: 2213, name: 'Bank booth', x: 2656, z: 3283, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
                ],
                nearbyPlayers: [],
            }),
            getInventory: invView,
            getEquipment: () => [],
            getSkill: (name: string) =>
                name === 'Thieving'
                    ? { level: thievingLevel, baseLevel: thievingLevel, experience: xp }
                    : { level: 99, baseLevel: 99, experience: 13_034_431 },
            getSkillXp: () => xp,
            findBankItem: (re: RegExp) => (canWithdraw && bankCoins > 0 && re.test('Coins') ? { id: 995, name: 'Coins', count: bankCoins, slot: 0 } : undefined),
            findPath: (x: number, z: number) => ({ success: true, reachedDestination: true, waypoints: [{ x, z }] }),
            sendWalk: async (x: number, z: number) => {
                player.worldX = x;
                player.worldZ = z;
                return { success: true };
            },
            sendInteractLoc: async () => {
                bankOpen = true;
                return { success: true };
            },
            sendInteractNpc: async () => {
                const coinRow = inv.find(i => i.id === 995);
                if (coinRow) coinRow.count += 50;
                else inv.push({ id: 995, name: 'Coins', count: 50, slot: inv.length, optionsWithIndex: [] });
                xp += 2100;
                thievingLevel = 99;
                return { success: true };
            },
        },
        bot: {
            walkTo: async (x: number, z: number) => {
                player.worldX = x;
                player.worldZ = z;
                return { success: true };
            },
            openBank: async () => { bankOpen = true; return { success: true }; },
            closeBank: async () => { bankOpen = false; return { success: true }; },
            depositItem: async () => {
                depositCoins();
                return { success: true };
            },
        },
    };
    return { s, player, stop: () => clearInterval(timer), getTicks: () => tick };
}

test('KNIGHT_SHOP_WAITS waits logged out for the bakery before the stall, and at no extra relog when a stun relogs anyway', () => {
    const source = readFileSync(resolve(import.meta.dir, '../src/gather/thieving.ts'), 'utf8');
    const farm = source.slice(source.indexOf('export async function runGoldfarmKnights('), source.indexOf('export async function runGoldfarmStableSession('));
    // Route chain 52682246344 seed 15: 3 pieces bought, an empty shelf, and then 704 ticks in four stall trips.
    const due = farm.slice(farm.indexOf('const need = foodNeed();'), farm.indexOf('await stallTrip(heldHeal() + need);'));
    expect(due.indexOf('nextWait(shopWaitKey, shopWaits)')).toBeGreaterThan(0);
    expect(due.indexOf('relogNow(BAKERY_WAIT_TICKS)')).toBeGreaterThan(due.indexOf('nextWait('));
    expect(farm).toContain('await relogNow(shelfWait ? BAKERY_WAIT_TICKS : 0)');
    // The baker does not trade after a steal, in any session shorter than the lock.
    expect(farm).toContain('const canWaitForShelf = () => shopWaits > 0 && canRelog(s) && coins() >= 12 && !bakerLock() && shelfClock() !== null;');
    // A single loaf leaves the count as it is: other players keep that shelf empty.
    expect(farm).toContain('shopRetryAt = clock() + 100;\n            else clearWaits(shopWaitKey);');
    expect(BAKERY_WAIT_TICKS).toBeGreaterThanOrEqual(10 * 100);
});

test('KNIGHT_BANK_FIRST=0 starts a thief at the market with no bank trip, and only when the trip has no use', async () => {
    const at = { bankFirst: '0', atMarket: true, packLength: 5, coins: 1_831, bankAt: 25_000, errand: false };
    expect(knightStartsWithoutBank(at)).toBe(true);
    for (const other of [{ bankFirst: undefined }, { atMarket: false }, { packLength: 26 }, { coins: 100 }, { coins: 25_000 }, { errand: true }]) {
        expect(knightStartsWithoutBank({ ...at, ...other })).toBe(false);
    }
    const trips = async (env: Record<string, string>) => {
        const k = makeKnightSession(98, { noFood: true, packCoins: 1_831 });
        try {
            const out = await runGoldfarmKnights(k.s, normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '300', TARGET_LEVEL: '99', ...env } }), () => false);
            expect(out.ok).toBe(true);
            return /bankTrips=(\d+)/.exec(out.detail ?? '')?.[1];
        } finally {
            k.stop();
        }
    };
    expect(await trips({})).toBe('1');
    expect(await trips({ KNIGHT_BANK_FIRST: '0' })).toBe('0');
});

test('parseGoldfarmTargetLevel validates bounds and stops both runGoldfarmKnights and runGoldfarmStableSession at TARGET_LEVEL', async () => {
    expect(parseGoldfarmTargetLevel(normalizeGatherConfig({ skill: 'thieving', method: 'knights' }))).toBeUndefined();
    expect(parseGoldfarmTargetLevel(normalizeGatherConfig({ skill: 'thieving', method: 'knights', target: { level: 99 } }))).toBe(99);
    expect(parseGoldfarmTargetLevel(normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TARGET_LEVEL: '85' } }))).toBe(85);
    expect(() => parseGoldfarmTargetLevel(normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TARGET_LEVEL: '100' } }))).toThrow('1..99');
    expect(() => parseGoldfarmTargetLevel(normalizeGatherConfig({ skill: 'thieving', method: 'knights', target: { level: 0 } }))).toThrow('1..99');

    // retry-safe-stop launches the knight worker outside the stage host. A normal bread
    // purchase still needs one exact approval, and the raw packet must stay blocked.
    const market = makeKnightSession(99);
    try {
        const written: number[] = [];
        const client = market.s.client = {
            writeOpcode(op: number) { written.push(op); },
            out: { p2(_v: number) {} },
            executeBotAction(a: { slot: number }) {
                this.writeOpcode(ClientProt.INV_BUTTON3);
                this.out.p2(2309);
                this.out.p2(a.slot);
                this.out.p2(SHOP_SHELF_INV);
                return { success: true };
            },
        };
        installIronmanLossGate(client, { account: market.s.name, log: () => {} });
        const raw = client.executeBotAction.bind(client);
        const state = market.s.sdk.getState;
        market.player.worldX = 2655;
        market.player.worldZ = 3310;
        market.s.sdk.getState = () => ({ ...state(), shop: { shopItems: [
            { id: 2309, slot: 0, count: 10 }, { id: 1891, slot: 1, count: 3 }, { id: 1901, slot: 2, count: 8 },
        ] } });
        const action = { type: 'shopBuy', slot: 0, amount: 5 };
        let checked = false;
        await runGoldfarmKnights(market.s, normalizeGatherConfig({ skill: 'thieving', method: 'knights', target: { level: 99 } }), () => {
            if (!checked) {
                expect(client.executeBotAction(action)).toEqual({ success: true });
                expect(() => raw(action)).toThrow('IRONMAN_LOSS_GATE');
                checked = true;
            }
            return false;
        });
        expect(checked).toBe(true);
        expect(written).toEqual([ClientProt.INV_BUTTON3]);
    } finally {
        market.stop();
    }

    // 1. runGoldfarmKnights stops immediately when TARGET_LEVEL is already reached without burning the 9000t budget.
    const k = makeKnightSession(99);
    try {
        const out = await runGoldfarmKnights(
            k.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '9000', TARGET_LEVEL: '99' } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(k.getTicks()).toBeLessThan(20);
    } finally {
        k.stop();
    }

    // A blocked market knight remains in sight. Patrol until a pick is possible instead of clicking through a wall.
    const blocked = makeKnightSession(98);
    try {
        blocked.player.worldX = 2649;
        blocked.player.worldZ = 3304;
        const state = blocked.s.sdk.getState;
        blocked.s.sdk.getState = () => {
            const st = state();
            st.nearbyNpcs[0].reachable = blocked.player.worldX !== 2649;
            return st;
        };
        const out = await runGoldfarmKnights(
            blocked.s, normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '50', TARGET_LEVEL: '99' } }),
            () => false,
        );
        expect(out.detail).toContain('thievingLevel=99');
        expect(blocked.player.worldX).not.toBe(2649);
    } finally {
        blocked.stop();
    }

    const short = makeKnightSession(98);
    try {
        const out = await runGoldfarmKnights(
            short.s, normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '50', TARGET_LEVEL: '99', STUN_SUPERHEAT_IRON: 'to80' } }),
            () => false,
        );
        expect(out.ok).toBe(false);
        expect(out.detail).toContain('stun iron needs');
        expect(out.detail).toContain('picks=0');
    } finally {
        short.stop();
    }

    // 2. runGoldfarmKnights stops cleanly after levelling 98 -> 99 mid-run.
    const kMid = makeKnightSession(98);
    try {
        const out = await runGoldfarmKnights(
            kMid.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '9000', TARGET_LEVEL: '99' } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(kMid.getTicks()).toBeLessThan(30);
    } finally {
        kMid.stop();
    }

    // 2b. TARGET_COINS counts picked coins only: the first refill withdraws 300 banked coins, which must not end a
    // 100-coin target before two 50-coin picks.
    const kCoins = makeKnightSession(98, { bankCoins: 300, noted: true });
    try {
        const out = await runGoldfarmKnights(
            kCoins.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '9000', TARGET_COINS: '100' } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(out.detail).toContain('picks=2 ');
        expect(out.detail).toContain('packCoins=400 ');
    } finally {
        kCoins.stop();
    }

    // 2c. A pack that reads empty before the login inventory arrives: its 60 coins are not picks (route chain
    // 50044053458 seed 9 stopped TARGET_COINS=5067 at 5,050 picked coins and hero-prep ran short).
    const kLate = makeKnightSession(98, { packCoins: 60, emptyReads: 2 });
    try {
        const out = await runGoldfarmKnights(
            kLate.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '9000', TARGET_COINS: '100' } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(out.detail).toContain('picks=2 ');
    } finally {
        kLate.stop();
    }

    // 3. runGoldfarmStableSession stops cleanly when cfg.target.level is reached instead of exhausting TICKS.
    const stSess = makeKnightSession(98);
    const walkerSpy = spyOn(walking, 'sessionWalker').mockResolvedValue({
        walk: () => {},
        plan: (_level: number, _from: { x: number; z: number }, to: { x: number; z: number }) => [to],
    } as unknown as PathDeps);
    const walkSpy = spyOn(walking, 'walkPath').mockImplementation(async (_deps, points) => {
        const end = points.at(-1)!;
        stSess.player.worldX = end.x;
        stSess.player.worldZ = end.z;
        return { ok: true, next: points.length, ticks: 1, still: 0, clicks: 1, repaths: 0, doors: 0, detail: 'mock' };
    });
    try {
        const out = await runGoldfarmStableSession(
            stSess.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights-stable', target: { level: 99, capTicks: 9000 } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(stSess.getTicks()).toBeLessThan(50);
    } finally {
        walkSpy.mockRestore();
        walkerSpy.mockRestore();
        stSess.stop();
    }
});

test('a baker lock counts the logged-in ticks of one session only, from the later of its login and the steal', () => {
    const lock = { stole: true, sessionStart: 0, lastSteal: -1_000_000, clock: BAKER_LOCK_TICKS - 1 };
    expect(bakerLocked(lock)).toBe(true);
    expect(bakerLocked({ ...lock, clock: BAKER_LOCK_TICKS })).toBe(false);
    // A relog (sessionStart moves) starts the lock again: an offline wait never clears it.
    expect(bakerLocked({ ...lock, sessionStart: 5000, clock: 5000 + 100 })).toBe(true);
    // A steal inside the session starts the lock at the steal.
    expect(bakerLocked({ ...lock, lastSteal: 2000, clock: 2000 + BAKER_LOCK_TICKS - 1 })).toBe(true);
    expect(bakerLocked({ ...lock, stole: false })).toBe(false);
});

test('a baker who does not open his shop locks him from this login, so the knight thief steals instead of waiting offline', () => {
    // SDK openShop text when the server's %marketthief_cake lock calls the guards (route chain 50231091788 seed 9).
    expect(bakerRefusedTrade('Timed out waiting for shop to open')).toBe(true);
    expect(bakerRefusedTrade('Shop keeper not found')).toBe(false);
    expect(bakerRefusedTrade(undefined)).toBe(false);
    // The refusal sets the lock with no steal of this session: it holds from the login for BAKER_LOCK_TICKS.
    const locked = (clock: number) => bakerLocked({ stole: true, sessionStart: 100, lastSteal: -1_000_000, clock });
    expect(locked(177)).toBe(true);
    expect(locked(100 + 1519)).toBe(true);
    expect(locked(100 + 1520)).toBe(false);
});

test('a purchase that reaches the pack after the shop closed still counts', async () => {
    // Live: the pack showed the 2 loaves one tick after the shop closed. The second case never gets its bread.
    const trip = async (arrivesAt: number) => {
        const s = fakeSession([{}]);
        const got = () => (s.tick() >= arrivesAt ? 2 : 0);
        const count = purchaseArrived(s as any, got, 2);
        await s.run(8);
        return { got: await count, tick: s.tick() };
    };
    expect((await trip(1)).got).toBe(2);
    expect((await trip(99)).got).toBe(0);
    const src = readFileSync(resolve(import.meta.dir, '../src/gather/thieving.ts'), 'utf8');
    const buy = src.slice(src.indexOf('const shopTrip = async'), src.indexOf("console.log(`SHOP trip="));
    expect(buy).toContain('await purchaseArrived(s, () => food() - before, ordered)');
});

test('each shop trip that counts after the close waits for the purchase first', () => {
    // A count of 0 ends the meal purchase of Monkey Madness, and the thief at the baker stays away for 100 ticks.
    for (const [file, wait, count] of [
        ['quest-mm.ts', 'await purchaseArrived(q.s, () => meals() - meals0, ordered)', 'NOTE meals bought'],
        ['thieving60.ts', 'await purchaseArrived(s, () => food() - before, ordered)', 'if (got === 0) shopRetryAt'],
    ] as const) {
        const src = readFileSync(resolve(import.meta.dir, '../../../scripts/generated', file), 'utf8');
        const close = src.indexOf("type: 'closeShop'", src.indexOf("type: 'shopBuy'"));
        expect(src.indexOf(wait, close)).toBeGreaterThan(close);
        expect(src.indexOf(count, close)).toBeGreaterThan(src.indexOf(wait, close));
    }
});

test('the knight shop trip marks the baker locked when he refuses to trade', () => {
    const src = readFileSync(resolve(import.meta.dir, '../src/gather/thieving.ts'), 'utf8');
    const trip = src.slice(src.indexOf('const shopTrip = async'), src.indexOf("console.log(`SHOP trip="));
    expect(trip).toContain('if (bakerRefusedTrade(o.message) && !stole) {');
    expect(trip).toContain('stole = true;');
    expect(trip).toContain('writeSteal();');
});

test('runGoldfarmKnights avoids OpNpc|delayed on diagonal steps and post-relog late pickpocket attempts', async () => {
    // Harness that models Rev 289 pickpocket timing: cardinal step + p_delay(0) means an attempt arriving at
    // sentSessionTick + 2 is delayed during sentSessionTick + 2 and pays out coins on sentSessionTick + 3.
    const makeStepSession = (opts: {
        knightX: number;
        knightZ: number;
        startTick?: number;
        script: (pickNum: number, sendTick: number, player: { worldX: number; worldZ: number }, msgs: any[], addCoins: () => void, state: { delayedUntil: number; obs: number }) => (t: number) => void;
    }) => {
        let tick = opts.startTick ?? 1;
        let ended = false;
        let resolveEnd!: (v: { reason: string }) => void;
        const endedPromise = new Promise<{ reason: string }>(r => { resolveEnd = r; });
        const listeners = new Set<() => void>();
        const player = { worldX: 2653, worldZ: 3302, level: 0, isDead: false, animId: -1, spotanimId: -1, combat: { targetType: 'none' } };
        const inv: any[] = [
            { id: 995, name: 'Coins', count: 100, slot: 0, optionsWithIndex: [] },
            { id: 385, name: 'Shark', count: 1, slot: 1, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
            { id: 385, name: 'Shark', count: 1, slot: 2, optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
        ];
        const msgs: { observationId: number; tick: number; text: string }[] = [];
        const simState = { delayedUntil: -1, obs: 0 };
        let refusedWhileDelayed = 0;
        let pickNum = 0;
        const pendingHandlers: ((t: number) => void)[] = [];
        const addCoins = () => { inv[0].count += 50; };
        const tickDriver = () => {
            if (ended) return;
            tick++;
            for (let i = pendingHandlers.length - 1; i >= 0; i--) pendingHandlers[i]!(tick);
            for (const fn of [...listeners]) fn();
            if (!ended) setImmediate(tickDriver);
        };
        setImmediate(tickDriver);
        const s: any = {
            name: 'knight_step_test',
            tick: () => tick,
            ended: endedPromise,
            onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
            close: async () => { ended = true; resolveEnd({ reason: 'closed' }); },
            direct: async (a: any) => {
                if (a.type === 'interactNpc') {
                    if (tick <= simState.delayedUntil) {
                        refusedWhileDelayed++;
                        return { success: true };
                    }
                    pickNum++;
                    pendingHandlers.push(opts.script(pickNum, tick, player, msgs, addCoins, simState));
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    tick,
                    inGame: true,
                    player,
                    inventory: inv,
                    nearbyNpcs: [{
                        index: 12,
                        id: 23,
                        name: 'Knight of Ardougne',
                        x: opts.knightX,
                        z: opts.knightZ,
                        distance: Math.max(Math.abs(opts.knightX - player.worldX), Math.abs(opts.knightZ - player.worldZ)),
                        reachable: true,
                        optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }],
                    }],
                    nearbyLocs: [],
                    nearbyPlayers: [],
                    gameMessages: msgs,
                    dialog: { isOpen: false },
                }),
                getInventory: () => inv,
                getEquipment: () => [],
                getSkill: (name: string) =>
                    name === 'Hitpoints'
                        ? { level: 99, baseLevel: 99, experience: 13_034_431 }
                        : { level: 98, baseLevel: 98, experience: 12_500_000 },
                getSkillXp: () => 12_500_000,
                findPath: (x: number, z: number) => ({ success: true, reachedDestination: true, waypoints: [{ x, z }] }),
            },
            bot: { walkTo: async () => ({ success: true }), openBank: async () => ({ success: true }), closeBank: async () => ({ success: true }) },
        };
        return { s, stop: () => { ended = true; resolveEnd({ reason: 'stop' }); }, refused: () => refusedWhileDelayed };
    };

    // Case 1: Diagonally adjacent knight (gap=1, manhattan=2) steps away 1 tile so player steps on sendTick+1 and
    // sendTick+2 (no attempt message yet at sendTick+2), p_delay(0) runs on sendTick+3, coins arrive at sendTick+4.
    const diag = makeStepSession({
        knightX: 2654,
        knightZ: 3303,
        script: (_n, sendTick, player, msgs, addCoins, st) => {
            st.delayedUntil = sendTick + 3;
            return t => {
                if (t === sendTick + 1) player.worldX = 2654; // stepped cardinal
                if (t === sendTick + 2) player.worldZ = 3303; // knight wandered, stepped again
                if (t === sendTick + 3) msgs.push({ observationId: ++st.obs, tick: t, text: "You attempt to pick the knight's pocket." });
                if (t === sendTick + 4) {
                    addCoins();
                    msgs.push({ observationId: ++st.obs, tick: t, text: "You pick the knight's pocket." });
                }
            };
        },
    });
    try {
        const out = await runGoldfarmKnights(
            diag.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '100', TARGET_COINS: '50', STUN_RELOG: '0' } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(diag.refused()).toBe(0);
        expect(out.detail).toContain('noops=0 ');
    } finally {
        diag.stop();
    }

    // Case 2: Post-relog late pickpocket (tickBase > 0, new session s.tick() starts at 1, knight steps so
    // player moves and "You attempt to pick..." arrives at m.tick = sendTick + 2 while clock() >> m.tick).
    const s2 = makeStepSession({
        knightX: 2654,
        knightZ: 3302, // cardinally adjacent
        startTick: 1,
        script: (_n, sendTick, player, msgs, addCoins, st) => {
            st.delayedUntil = sendTick + 2;
            return t => {
                if (t === sendTick + 2) {
                    player.worldZ = 3303;
                    msgs.push({ observationId: ++st.obs, tick: t, text: "You attempt to pick the knight's pocket." });
                }
                if (t === sendTick + 3) {
                    addCoins();
                    msgs.push({ observationId: ++st.obs, tick: t, text: "You pick the knight's pocket." });
                }
            };
        },
    });
    const s1 = makeStepSession({
        knightX: 2654,
        knightZ: 3302,
        startTick: 10,
        script: (_n, sendTick, _player, msgs, _addCoins, st) => t => {
            if (t === sendTick + 2) msgs.push({ observationId: ++st.obs, tick: t, text: "You fail to pick the knight's pocket." });
        },
    });
    setRelogHook(s1.s, RELOG_LOGOUT, async () => { s1.stop(); });
    setRelogHook(s1.s, RELOG_REOPEN, async () => s2.s);
    try {
        const out = await runGoldfarmKnights(
            s1.s,
            normalizeGatherConfig({ skill: 'thieving', method: 'knights', env: { TICKS: '100', TARGET_COINS: '50', STUN_RELOG: 'always' } }),
            () => false,
        );
        expect(out.ok).toBe(true);
        expect(s2.refused()).toBe(0);
        expect(out.detail).toContain('noops=0 ');
    } finally {
        s1.stop();
        s2.stop();
    }
});

test('rankPickpocketSpawns filters level/wilderness, deduplicates, and prefers lowest routeCost', () => {
    const profile = { npcs: [1, 2] };
    const here = { x: 2527, z: 3413, level: 0 };
    const npcs = [
        {
            id: 1,
            spawns: [
                { x: 2530, z: 3413, level: 1 }, // upper floor -> filtered
                { x: 3100, z: 3530, level: 0 }, // wilderness -> filtered
                { x: 2540, z: 3413, level: 0 }, // closer cheb, expensive route
                { x: 2540, z: 3413, level: 0 }, // duplicate
                { x: 2567, z: 3384, level: 0 }, // cheaper route
            ],
        },
        {
            id: 2,
            spawns: [
                { x: 2550, z: 3410, level: 0 }, // unreachable (routeCost null)
            ],
        },
        {
            id: 99,
            spawns: [{ x: 2528, z: 3413, level: 0 }], // wrong npc
        },
    ];
    const ranked = rankPickpocketSpawns(profile, here, npcs, to => {
        if (to.x === 2540 && to.z === 3413) return 220;
        if (to.x === 2567 && to.z === 3384) return 46;
        return null;
    });
    expect(ranked).toEqual([
        { x: 2567, z: 3384, level: 0 },
        { x: 2540, z: 3413, level: 0 },
    ]);
    const unrouted = rankPickpocketSpawns(profile, here, npcs);
    expect(unrouted).toEqual([
        { x: 2540, z: 3413, level: 0 },
        { x: 2550, z: 3410, level: 0 },
        { x: 2567, z: 3384, level: 0 },
    ]);
});

test('runPickpockets allows a full 28/28 pack when stackable coins are already held', async () => {
    const p = pickpocketProfiles().find(x => x.name === 'man')!;
    let tick = 1;
    let xp = 0;
    let coins = 2;
    let obs = 1;
    const msgs: { observationId: number; tick: number; text: string }[] = [];
    const listeners: (() => void)[] = [];
    const inv = () => [
        { slot: 0, id: THIEVING_COINS_ID, name: 'Coins', count: coins, optionsWithIndex: [] },
        ...Array.from({ length: 27 }, (_, idx) => ({ slot: idx + 1, id: 590 + idx, name: `Item ${idx}`, count: 1, optionsWithIndex: [] })),
    ];
    const state = (): any => ({
        player: { worldX: 2567, worldZ: 3384, level: 0, isDead: false, lifeId: 1, respawnCount: 0, combat: { targetType: 'none', inCombat: false } },
        inventory: inv(),
        gameMessages: msgs,
        nearbyPlayers: [],
        nearbyNpcs: [
            { index: 7, id: p.npcs[0]!, name: 'Man', distance: 1, reachable: true, inCombat: false, optionsWithIndex: [{ opIndex: 3, text: 'Pickpocket' }] },
        ],
    });
    const sdk: any = {
        getState: state,
        getInventory: inv,
        getSkill: (name: string) => (name === 'Hitpoints' ? { level: 10, baseLevel: 10 } : { level: 1, baseLevel: 1 }),
        getSkillXp: () => xp,
        sendInteractNpc: async () => {
            msgs.push({ observationId: ++obs, tick, text: `You pick the ${p.pocket}.` });
            coins += 3;
            xp += p.xp * 25;
            return { success: true };
        },
        sendCloseModal: async () => ({ success: true }),
    };
    const s = {
        name: 'Test',
        sdk,
        bot: { dismissBlockingUI: async () => undefined },
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.push(cb);
            return () => {
                const i = listeners.indexOf(cb);
                if (i >= 0) listeners.splice(i, 1);
            };
        },
        ended: new Promise(() => {}),
    } as unknown as Session;
    const timer = setInterval(() => {
        tick++;
        for (const f of [...listeners]) f();
    }, 1);
    try {
        const res = await runPickpockets(s, p, {
            successes: 1,
            attempts: 5,
            cap: 20,
            maxNoProgress: 5,
            hpFloor: 3,
            eatAt: 3,
            food: 0,
            foodReserve: 0,
            xpRate: 25,
            members: true,
        });
        expect(res).toMatchObject({ ok: true, successes: 1, failures: 0, kitPreserved: true });
        expect(res.loot[THIEVING_COINS_ID]).toBe(3);
    } finally {
        clearInterval(timer);
    }
});

test('waitPickpocketCombatClear returns immediately when safe, waits until clear, and false on timeout', async () => {
    const makeSession = (clearAtTick: number | null) => {
        let tick = 0;
        const listeners: (() => void)[] = [];
        const s = {
            sdk: {
                getState: () => ({
                    player: { combat: { inCombat: clearAtTick === null || tick < clearAtTick } },
                }),
            },
            tick: () => tick,
            onTick: (cb: () => void) => {
                listeners.push(cb);
                return () => {
                    const i = listeners.indexOf(cb);
                    if (i >= 0) listeners.splice(i, 1);
                };
            },
        } as unknown as Session;
        const timer = setInterval(() => {
            tick++;
            for (const f of [...listeners]) f();
        }, 1);
        return { s, getTick: () => tick, stop: () => clearInterval(timer) };
    };

    const safe = makeSession(0);
    try {
        expect(await waitPickpocketCombatClear(safe.s, () => false, 5)).toBe(true);
        expect(safe.getTick()).toBe(0);
    } finally {
        safe.stop();
    }

    const clearing = makeSession(3);
    try {
        expect(await waitPickpocketCombatClear(clearing.s, () => false, 8)).toBe(true);
        expect(clearing.getTick()).toBeGreaterThanOrEqual(3);
    } finally {
        clearing.stop();
    }

    const stuck = makeSession(null);
    try {
        expect(await waitPickpocketCombatClear(stuck.s, () => false, 3)).toBe(false);
        expect(stuck.getTick()).toBeGreaterThanOrEqual(3);
    } finally {
        stuck.stop();
    }
});

test('a coin farm at Thieving 99 leaves six cooked fish in the bank, the best ones first', () => {
    const kept = (bank: { id: number; name: string; count: number }[], keep: [number, number][] = []) =>
        [...keepFish(re => bank.find(i => re.test(i.name)), new Map(keep))];
    // Whole route 51817277049, seed 9: the farm before the Slayer row ate the last five fish.
    expect(kept([{ id: 329, name: 'Salmon', count: 3 }, { id: 333, name: 'Trout', count: 2 }])).toEqual([[329, 3], [333, 2]]);
    expect(kept([{ id: 385, name: 'Shark', count: 20 }, { id: 333, name: 'Trout', count: 9 }])).toEqual([[385, 6]]);
    // The trout of a quest stay too.
    expect(kept([{ id: 329, name: 'Salmon', count: 4 }, { id: 333, name: 'Trout', count: 12 }], [[333, 10]])).toEqual([[333, 10], [329, 4]]);
    expect(kept([])).toEqual([]);
});

test('the knight farm takes the weakest food first and leaves the food of a quest in the bank', () => {
    const bank = [{ id: 379, name: 'Lobster', count: 5 }, { id: 329, name: 'Salmon', count: 20 }, { id: 333, name: 'Trout', count: 12 }];
    const taken = (room: number, keep: [number, number][] = []) =>
        farmFood(re => bank.find(i => re.test(i.name)), room, new Map(keep)).map(f => [f.item.id, f.amount]);
    expect(taken(23)).toEqual([[333, 12], [329, 11]]);
    // Death Plateau: 10 cooked trout stay.
    expect(taken(23, [[333, 10]])).toEqual([[333, 2], [329, 20], [379, 1]]);
    expect(taken(Infinity, [[333, 12], [329, 30]])).toEqual([[379, 5]]);
    expect(taken(0)).toEqual([]);
    expect(taken(-1)).toEqual([]);
});

test('MIN_PACE ends a coin farm that a crowd keeps slow after its first 1,000 ticks, and no other', async () => {
    expect([knightPaceSlow(999, 0, 7), knightPaceSlow(1_000, 6_999, 7), knightPaceSlow(1_000, 7_000, 7)]).toEqual([false, true, false]);
    const farm = async (minPace: string) => {
        const k = makeKnightSession(98, { pace: 10 });
        try {
            const env = { TICKS: '9000', TARGET_COINS: '12000', MIN_PACE: minPace };
            const out = await runGoldfarmKnights(k.s, normalizeGatherConfig({ skill: 'thieving', method: 'knights', env }), () => false);
            return { ok: out.ok, ticks: Number(/ticks=(\d+)/.exec(out.detail)?.[1]), coins: Number(/coinsGained=(\d+)/.exec(out.detail)?.[1]) };
        } finally {
            k.stop();
        }
    };
    const slow = await farm('99'), fast = await farm('1');
    expect(slow).toMatchObject({ ok: true, ticks: 1_000 });
    expect(slow.coins).toBeLessThan(12_000);
    expect(fast).toMatchObject({ ok: true, coins: 12_000 });
    expect(fast.ticks).toBeGreaterThan(1_000);
});

test('the open gem stall gives the sapphires of the later rows, until Slayer 99, and never takes the last two slots', () => {
    expect(stallSapphires({ slayer: 1, owned: 0, shelf: 2, free: 4 })).toBe(2);
    expect([stallSapphires({ slayer: 60, owned: 1, shelf: 2, free: 4 }), stallSapphires({ slayer: 1, owned: 0, shelf: 2, free: 3 })]).toEqual([1, 1]);
    expect(stallSapphires({ slayer: 1, owned: 0, shelf: 2, free: 2 })).toBe(0);
    expect([stallSapphires({ slayer: 1, owned: 0, shelf: 0, free: 4 }), stallSapphires({ slayer: 1, owned: 3, shelf: 2, free: 4 }), stallSapphires({ slayer: 99, owned: 0, shelf: 2, free: 4 })]).toEqual([0, 0, 0]);
});

test('the food of the knight farm leaves room for the sapphires, and two slots free after them', () => {
    // Coins and two runes in the pack, one diamond to sell: the note leaves its slot again at the stall.
    const pack = 3, food = knightFoodRoom({ pack, coins: 950, diamonds: 1, sapphires: 2 });
    expect(28 - pack - food - 2).toBe(KEEP_FREE);
    // Without coins the sale adds their slot.
    expect(knightFoodRoom({ pack: 2, coins: 0, diamonds: 1, sapphires: 2 })).toBe(28 - 2 - 1 - 2 - KEEP_FREE);
    // No diamond, no visit to the stall: the full load.
    expect(knightFoodRoom({ pack, coins: 950, diamonds: 0, sapphires: 2 })).toBe(28 - pack - KEEP_FREE);
});
