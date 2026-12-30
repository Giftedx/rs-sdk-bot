import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '../../core/src/inprocess';
import { advancePracticeShops, resetDrainedShopsForTest, shelfClock, startPracticeShops } from '../../core/src/shop-memory';
import { appendShopSeen, shopSeenWatcher } from '../../core/src/shop-seen';
import { startQuestSustain } from '../../core/src/sustain';
import { offlineWaitMs } from '../../core/src/wait-offline';
import { PRINCE_HIGH_ATTACK_BEERS, PRINCE_SAFE_ATTACK_LEVEL, TBWT_SPEARS, castSwapAt, countItems, hopRouteLength, hopsTo, keepsItem, mealPlan, morttonBuildOf, morttonNextWall, plan, plannedWalkFirst, presetFor, tbwtOwnedSpear, withExitRunes, withOwnedTbwtSpear, wornKitPlan } from '../src/quest/sweep-plan';
import { needs } from '../src/quest/sweep-needs';
import { afterCrash, castShelfEmpty, castSwaps, coinSpawnShort, HAUNTED_CASTS, HAUNTED_EXIT_KEEP_LAWS, hauntedMineAirShort, hauntedMineCastRunes, hauntedMineExitTelePlan, hauntedMineOwnedCasts, horrorChaosCoins, leavePickupSlots, MAX_BANK_CLOSE_RETRIES, morytaniaExitRunes, resolveHorrorCastRunes, runSweepWithdrawBatch, settleClosedBankSustain, shouldRetryClosedBankPass, startStand, swapNeed, sweepEatPolicy } from '../src/quest/sweep';
import { buyCastSwap, hauntedMineBossDoorPath, hauntedMineLightStairs, seenShortForBuy, sellerOrder } from '../src/quest/sweep-travel';

const T = (x: number, z: number) => ({ x, z, level: 0 });

test('Regicide accepts both prepped and raw supplies for its two bridge crossings', () => {
    const base = needs(presetFor('regicide'), false, 'regicide');
    const plan = (pack: number, bank: number) => {
        const { need } = wornKitPlan('regicide', base, [{ id: 2532, count: pack }], [{ id: 2532, count: bank }], []);
        return [need.get(884), need.get(2532)];
    };
    expect(plan(0, 0)).toEqual([2, undefined]);
    expect(plan(0, 1)).toEqual([1, 1]);
    expect(plan(1, 3)).toEqual([undefined, 2]);
    expect(plan(0, 0)).toEqual([2, undefined]);
});

test('Prince Ali stages coins for Rusty Anchor beers and wornKitPlan trims explicit beer needs at Attack >= 60', () => {
    expect(countItems(presetFor('prince').inventory ?? [], 1917)).toBe(5);
    const staged = needs(presetFor('prince'), false, 'prince');
    expect(staged.has(1917)).toBe(false);
    expect(staged.get(995)).toBe((presetFor('prince').coins ?? 0) + 10);
    // Callers with an explicit 5-beer base still trim to 3 at Attack >= 60 and keep 5 below it.
    const explicit = new Map(staged);
    explicit.set(1917, 5);
    expect(wornKitPlan('prince', explicit, [], [], [], undefined, PRINCE_SAFE_ATTACK_LEVEL - 1).need.get(1917)).toBe(5);
    expect(wornKitPlan('prince', explicit, [], [], [], undefined, 1).need.get(1917)).toBe(5);
    expect(wornKitPlan('prince', explicit, [], [], [], undefined, PRINCE_SAFE_ATTACK_LEVEL).need.get(1917)).toBe(PRINCE_HIGH_ATTACK_BEERS);
    expect(wornKitPlan('prince', explicit, [], [], [], undefined, 99).need.get(1917)).toBe(3);
    // Resumed runs with beers already spent (0 in base) must not re-add beers.
    expect(wornKitPlan('prince', staged, [], [], [], undefined, 99).need.get(1917)).toBeUndefined();
});

test('a long walk follows its route plan in place of the bank-hub walk', () => {
    // plan-11 QUEST_SWEEP_HOP: Varrock palace range -> Edgeville Bank -> Falador castle.
    const from = T(3221, 3496), to = T(2978, 3342);
    const hops = hopsTo(from, to);
    expect(hops.map((h) => `${h.x},${h.z}`)).toEqual(['3094,3491']);
    expect(hopRouteLength(from, to, hops)).toBe(276);
    expect(plannedWalkFirst(260, false, from, to, hops)).toBe(true);
    // heroes-quest QUEST_SWEEP_SPELL cost 259, hopLength 239: the hub walk took 389 tiles (195 ticks) against the
    // plan's 259. The Chebyshev hub length is a lower bound, so a plan longer than it still wins.
    const varrock = T(3185, 3436), falador = T(2946, 3368);
    const viaEdgeville = hopsTo(varrock, falador);
    expect(viaEdgeville.map((h) => `${h.x},${h.z}`)).toEqual(['3094,3491']);
    expect(hopRouteLength(varrock, falador, viaEdgeville)).toBe(239);
    expect(plannedWalkFirst(259, false, varrock, falador, viaEdgeville)).toBe(true);
    // rune-mysteries: Varrock -> Draynor Bank -> Wizards' Tower, cost 343 against hopLength 237; the hub walk took 549
    // tiles.
    const tower = T(3109, 3167), east = T(3253, 3398);
    const viaDraynor = hopsTo(east, tower);
    expect(viaDraynor.map((h) => `${h.x},${h.z}`)).toEqual(['3092,3243']);
    expect(hopRouteLength(east, tower, viaDraynor)).toBe(237);
    expect(plannedWalkFirst(343, false, east, tower, viaDraynor)).toBe(true);
    // Under MAX_HOP there are no hops, and the straight-line rule stands.
    const near = T(3100, 3400);
    expect(hopsTo(near, to)).toEqual([]);
    expect(plannedWalkFirst(122, false, near, to, [])).toBe(false);
    expect(plannedWalkFirst(100, false, near, to, [])).toBe(true);
    expect(plannedWalkFirst(999, true, from, to, hops)).toBe(true);
});

test('Horror from the Deep switches to chaos runes when every death rune seller is drained', () => {
    // plan-45: 31 death runes owned of 40, Betty, the Magic Guild and Aubury at 0 death; 5,368 coins, Magic 69.
    const out = resolveHorrorCastRunes(new Map([[560, 40], [556, 200]]), [{ id: 560, count: 31 }], 69, {
        liveServer: true,
        reserveDeaths: 25,
        emptyShops: new Set([560]),
        coins: 5368,
    });
    expect(out.has(560)).toBe(false);
    expect(out.get(562)).toBe(50);
    // 50 chaos at the shopPlan budget: 3 x 15 x 50 + 100.
    expect(horrorChaosCoins(50)).toBe(2350);
    // Under that budget the cast rune is mind.
    const poor = resolveHorrorCastRunes(new Map([[560, 40], [556, 200]]), [{ id: 560, count: 31 }], 69, {
        liveServer: true,
        reserveDeaths: 25,
        emptyShops: new Set([560]),
        coins: 2000,
    });
    expect(poor.get(558)).toBe(80);
});

test('Haunted Mine stages 40 Fire Wave casts and 50 Fire Blast casts', () => {
    const owned = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // 40 blood runes owned at Magic 75: the preset's 40, with 200 air.
    expect(hauntedMineCastRunes(40, 75, owned({ 565: 40 }), 0)).toEqual({ rune: 565, count: 40, air: 200 });
    // Death runes: 50 casts (live Fire Blast spent 29 of 60, plan-32), 4 air a cast.
    expect(hauntedMineCastRunes(40, 69, owned({}), 11250)).toEqual({ rune: 560, count: 50, air: 200 });
    expect(hauntedMineCastRunes(40, 99, owned({ 560: 70, 556: 260 }), 0)).toEqual({ rune: 560, count: 65, air: 260 });
    // Under the death rune budget and none owned: chaos.
    expect(hauntedMineCastRunes(40, 69, owned({ 560: 49 }), 11249)).toEqual({ rune: 562, count: 75, air: 225 });
    expect(hauntedMineCastRunes(40, 20, owned({}), 0)).toEqual({ rune: 558, count: 100, air: 200 });
    // The death floor keeps the live margin: 29 casts used, 50 staged.
    expect(HAUNTED_CASTS[560]!.casts).toBeGreaterThan(29 * 1.5);
});

test('Haunted Mine goes with two owned rune stacks instead of a shop trip', () => {
    const owned = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // Live NotHaggis: 16 death, 37 chaos, 15 mind and 260 air runes. The third stack stays banked for the pack slots.
    expect(hauntedMineOwnedCasts(99, owned({ 560: 16, 562: 37, 558: 15, 556: 260 }))).toEqual({ runes: [{ id: 560, count: 16 }, { id: 562, count: 37 }], air: 175 });
    // Too few casts, by the runes or by the air runes that they need.
    expect(hauntedMineOwnedCasts(99, owned({ 560: 16, 562: 20, 556: 260 }))).toBeUndefined();
    expect(hauntedMineOwnedCasts(99, owned({ 560: 16, 562: 37, 556: 100 }))).toBeUndefined();
    // A rune above the Magic level gives no cast.
    expect(hauntedMineOwnedCasts(50, owned({ 560: 40, 562: 37, 556: 300 }))).toBeUndefined();
    expect(hauntedMineOwnedCasts(99, owned({ 562: 80, 556: 260 }))).toEqual({ runes: [{ id: 562, count: 75 }], air: 225 });
    // Haggisnt: 18 death and 36 chaos runes are enough, and 127 air runes are not. The trip buys 53 air runes alone.
    const short = owned({ 560: 18, 562: 36, 556: 127 });
    expect(hauntedMineOwnedCasts(99, short)).toBeUndefined();
    expect(hauntedMineAirShort(99, short)).toEqual({ runes: [{ id: 560, count: 18 }, { id: 562, count: 36 }], air: 180 });
    // Without enough cast runes the full kit stays.
    expect(hauntedMineAirShort(99, owned({ 560: 16, 562: 20, 556: 100 }))).toBeUndefined();
});

test('Haunted Mine buys a cast rune only from a shelf that can supply it', () => {
    const owned = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // IronKilt: Magic 99, about 49k coins, 24 death and 31 chaos runes, no blood. The guild's blood shelf and every
    // death shelf in reach are camped: chaos, which the guild stocks, in place of a logged-out wait for blood.
    const ironKilt = owned({ 560: 24, 562: 31, 556: 100 });
    expect(hauntedMineCastRunes(40, 99, ironKilt, 49_000).rune).toBe(565);
    expect(hauntedMineCastRunes(40, 99, ironKilt, 49_000, (id) => id === 565 || id === 560)).toEqual({ rune: 562, count: 75, air: 225 });
    // Blood with no shelf, death in stock: Fire Blast.
    expect(hauntedMineCastRunes(40, 99, ironKilt, 49_000, (id) => id === 565).rune).toBe(560);
    // Owned runes need no shelf.
    expect(hauntedMineCastRunes(40, 99, owned({ 565: 40 }), 0, () => true)).toEqual({ rune: 565, count: 40, air: 200 });
});

describe('a cast-rune swap at a shelf that another player also buys from', () => {
    // Replay 52697655284, seed 8, tick 2545: Horror from the Deep at Betty's shelf, chaos to mind.
    const mind = { id: 558, count: 80, name: 'Mind rune', with: [{ id: 554, count: 120 }, { id: 555, count: 100 }, { id: 557, count: 100 }, { id: 556, count: 200 }] };
    const at = (lose: (id: number) => number, buys = (_id: number) => true) => {
        const pack = new Map([[554, 19], [555, 100], [557, 100], [556, 200]]), shelf = new Map([[554, 187], [558, 129], [562, 1]]), bought: [number, number][] = [];
        return { pack, shelf, bought, io: {
            held: (id: number) => pack.get(id) ?? 0, shelf: (id: number) => shelf.get(id) ?? 0,
            buy: async (id: number, want: number) => {
                bought.push([id, want]);
                shelf.set(id, (shelf.get(id) ?? 0) - lose(id));
                const got = buys(id) ? Math.min(want, shelf.get(id)!) : 0;
                shelf.set(id, shelf.get(id)! - got); pack.set(id, (pack.get(id) ?? 0) + got);
            },
        } };
    };
    const b = { id: 562, swaps: [mind] };

    test('a lost shelf pays for no other rune, and the next seller comes', async () => {
        const run = at(id => (id === 558 ? 129 : 0));
        expect(await buyCastSwap(b, () => 50, run.io)).toEqual({ swap: null, short: [], lost: [mind] });
        expect(run.bought).toEqual([[558, 80]]);
        expect(run.pack.get(554)).toBe(19);
    });

    test('a full shelf gives each rune once', async () => {
        const run = at(() => 0);
        expect(await buyCastSwap(b, () => 50, run.io)).toEqual({ swap: mind, short: [], lost: [] });
        expect(run.bought).toEqual([[558, 80], [554, 101]]);
    });

    test('a buy that fails at a full shelf is not sent again', async () => {
        const run = at(() => 0, id => id !== 558);
        expect(await buyCastSwap(b, () => 50, run.io)).toEqual({ swap: mind, short: [mind, mind.with[0]].map(i => ({ id: i!.id, count: i!.count })), lost: [mind] });
        expect(run.bought).toEqual([[558, 80]]);
    });

    test('the next spell of the same shelf comes after a lost one', async () => {
        const death = { id: 560, count: 50, name: 'Death rune', with: [{ id: 556, count: 200 }] };
        const run = at(id => (id === 560 ? 60 : 0));
        run.shelf.set(560, 60);
        expect(await buyCastSwap({ id: 565, swaps: [death, mind] }, () => 40, run.io)).toEqual({ swap: mind, short: [], lost: [death] });
        expect(run.bought).toEqual([[560, 50], [558, 80], [554, 101]]);
    });
});

test('a cast-rune buy at a shelf without the rune takes the next spell that the same shelf sells', () => {
    const map = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // Live IronKilt plan-70: Magic 99, 200 air held, the Magic Guild shelf with 0 blood, 0 death and 1000 chaos.
    const need = new Map([[565, 40], [556, 200]]);
    const swaps = castSwaps('hauntedmine', 565, 40, 99, need);
    expect(swaps.map((w) => [w.id, w.count, w.with])).toEqual([
        [560, 50, [{ id: 556, count: 200 }]],
        [562, 75, [{ id: 556, count: 225 }]],
        [558, 100, [{ id: 556, count: 200 }]],
    ]);
    const guild = map({ 556: 3000, 558: 2805, 562: 1000, 565: 0, 560: 0 });
    const held = map({ 556: 200 });
    const swap = castSwapAt({ id: 565, swaps }, 40, guild, held);
    expect(swap?.id).toBe(562);
    swapNeed(need, 565, swap!);
    expect([...need]).toEqual([[556, 225], [562, 75]]);
    // A shelf that fills the rest of the buy takes no swap; a shelf with neither the rune nor its air takes none.
    expect(castSwapAt({ id: 565, swaps }, 40, map({ 565: 40, 562: 1000, 556: 3000 }), held)).toBeNull();
    expect(castSwapAt({ id: 565, swaps }, 40, map({ 562: 1000 }), map({ 556: 100 }))).toBeNull();
    // Fire Bolt's 75 casts keep the margin over the 29 Fire Blast casts that the live fight with a reset spent
    // (max hit 12 against 16): 29 x 16 / 12 = 39.
    expect(HAUNTED_CASTS[562]!.casts).toBeGreaterThan((29 * 16) / 12 * 1.5);
    // The Magic level gates each spell; Horror from the Deep swaps only to chaos or mind with its elemental runes.
    expect(castSwaps('hauntedmine', 565, 40, 58, new Map()).map((w) => w.id)).toEqual([562, 558]);
    expect(castSwaps('horror', 560, 60, 99, new Map([[556, 300]])).map((w) => [w.id, w.count, w.with.find((i) => i.id === 556)?.count])).toEqual([
        [562, 60, 300],
        [558, 80, 300],
    ]);
    expect(castSwaps('dragon', 565, 40, 99, new Map())).toEqual([]);
});

test('a cast rune that the last guild open showed at 0 has no shelf on the next entry', () => {
    const base = mkdtempSync(join(tmpdir(), 'cast-shelf-'));
    try {
        const varrock = { x: 3252, z: 3420, level: 0 };
        const at = 1_797_527_601_918;
        // No open on record: the blood shelf counts as open.
        expect(castShelfEmpty('IronKilt', 565, 40, varrock, at, base)).toBe(false);
        // Live IronKilt plan-70: the guild open showed 0 blood, 0 death and 1000 chaos.
        appendShopSeen('live', { at, tick: 424, bot: 'IronKilt', shop: 'magic-guild-store', items: [
            { id: 565, name: 'Blood rune', count: 0 }, { id: 560, name: 'Death rune', count: 0 }, { id: 562, name: 'Chaos rune', count: 1000 },
        ] }, base);
        // The next entry, 815 s later in a new process (no shop memory): blood has no shelf, chaos has one.
        expect(castShelfEmpty('IronKilt', 565, 40, varrock, at + 815_000, base)).toBe(true);
        expect(castShelfEmpty('IronKilt', 562, 75, varrock, at + 815_000, base)).toBe(false);
        // 40 units at 300 ticks a unit restock the shelf in 12,000 ticks.
        expect(castShelfEmpty('IronKilt', 565, 40, varrock, at + offlineWaitMs(12_000) - 1, base)).toBe(true);
        expect(castShelfEmpty('IronKilt', 565, 40, varrock, at + offlineWaitMs(12_000), base)).toBe(false);
        // The plan then takes the next spell down: death has three sellers, Betty and Aubury not seen, so Fire Blast.
        expect(hauntedMineCastRunes(40, 99, () => 0, 55_099, (id) => castShelfEmpty('IronKilt', id, HAUNTED_CASTS[id]!.casts, varrock, at + 815_000, base)).rune).toBe(560);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('in practice a look at a shelf ages by the ticks of the chain, and not by the host time', () => {
    const base = mkdtempSync(join(tmpdir(), 'cast-shelf-chain-')), old = process.env.SIM_LOCKSTEP;
    try {
        process.env.SIM_LOCKSTEP = '1';
        startPracticeShops({ remaining: {} });
        const varrock = { x: 3252, z: 3420, level: 0 }, items = [{ id: 565, name: 'Blood rune', count: 0 }];
        const look = shopSeenWatcher('chainbot')({ isOpen: true, title: 'Magic Guild Store', shopItems: items }, 424)!;
        expect(look.at).toBe(shelfClock());
        appendShopSeen('live', look, base);
        const empty = () => castShelfEmpty('chainbot', 565, 40, varrock, undefined, base);
        expect(empty()).toBe(true);
        for (let tick = 1; tick < 12_000; tick++) advancePracticeShops(400);
        expect(empty()).toBe(true);
        advancePracticeShops(400);
        expect(empty()).toBe(false);
    } finally {
        resetDrainedShopsForTest();
        if (old === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = old;
        rmSync(base, { recursive: true, force: true });
    }
});

test('a seller whose last seen shelf was short goes after the sellers not seen short', () => {
    // Live IronKilt plan-70 at Varrock east bank: 44 chaos runes. Aubury (0 chaos 103 s before) and Betty (0 chaos
    // 190 s before) were planned before the Magic Guild (1000 chaos).
    const aubury = { npc: 'Aubury', npcId: 553, tile: { x: 3253, z: 3402, level: 0 } };
    const betty = { npc: 'Betty', npcId: 583, tile: { x: 3012, z: 3259, level: 0 } };
    const guild = { npc: 'Magic Store owner', npcId: 461, tile: { x: 2595, z: 3087, level: 1 } };
    const here = { x: 3254, z: 3420, level: 0 };
    const none = () => false;
    const seen = new Set([553, 583]);
    const order = (o: Partial<Parameters<typeof sellerOrder>[1]>) => sellerOrder([aubury, betty, guild], { open: none, drained: none, seenShort: none, here, ...o }).map((c) => c.npc);
    expect(order({ seenShort: (id) => seen.has(id) })).toEqual(['Magic Store owner', 'Aubury', 'Betty']);
    // With no shelf seen short, the nearest seller in reach still comes first.
    expect(order({})).toEqual(['Aubury', 'Betty', 'Magic Store owner']);
    // The open shop and the drain marks still rank before a seen shelf.
    expect(order({ seenShort: (id) => seen.has(id), open: (id) => id === 553 })[0]).toBe('Aubury');
    expect(order({ seenShort: (id) => id === 553, drained: (id) => id === 461 })).toEqual(['Betty', 'Aubury', 'Magic Store owner']);
});

test('a seller seen short of the buy keeps its place when a swap rune is on its shelf', () => {
    // Haunted Mine chaos with the Fire Strike swap: 100 mind runes and 225 air runes.
    const b = { id: 562, count: 75, swaps: [{ id: 558, count: 100, name: 'Mind rune', with: [{ id: 556, count: 225 }] }] };
    const shelves: Record<number, Set<number>> = { 553: new Set([562]), 583: new Set([562, 558]), 461: new Set() };
    const short = (npcId: number, itemId: number) => shelves[npcId]!.has(itemId);
    // Aubury short of chaos, mind and air seen in stock: the swap serves the buy there.
    expect(seenShortForBuy(b, 553, short)).toBe(false);
    // Betty short of chaos and mind (live IronKilt plan-70): short.
    expect(seenShortForBuy(b, 583, short)).toBe(true);
    // The swap's air rune short too: short.
    expect(seenShortForBuy(b, 553, (npcId, itemId) => itemId === 562 || itemId === 556)).toBe(true);
    // Not short of the buy itself.
    expect(seenShortForBuy(b, 461, short)).toBe(false);
    expect(seenShortForBuy({ id: 562, count: 75 }, 553, short)).toBe(true);
});

// Hosted route chain 50686301666 seed 8 plan-37-qp-mid-skilling (sweep zanaris): poison ticked 16 -> 13 at Draynor Bank,
// startQuestSustain ate the held salmon (329: 1 -> 0) and closed the bank modal mid-withdraw, dropping 1351:1..329:9.
test('runSweepWithdrawBatch flags bankClosed=true when a mid-withdraw eat closes the bank, and retry is bounded', async () => {
    expect(shouldRetryClosedBankPass(false, 0)).toBe(true);
    expect(shouldRetryClosedBankPass(false, MAX_BANK_CLOSE_RETRIES - 1)).toBe(true);
    expect(shouldRetryClosedBankPass(false, MAX_BANK_CLOSE_RETRIES)).toBe(false);
    // An open bank whose withdrawal truly went unobserved must never be retried as a bank-close race.
    expect(shouldRetryClosedBankPass(true, 0)).toBe(false);

    let tick = 8220;
    const listeners = new Set<() => void>();
    const state = {
        player: { hp: 13 },
        inventory: [{ slot: 0, id: 329, count: 1, name: 'Salmon', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }],
        bank: {
            isOpen: true,
            noteMode: false,
            items: [
                { slot: 0, id: 1351, count: 1 },
                { slot: 1, id: 946, count: 2 },
                { slot: 2, id: 563, count: 109 },
                { slot: 3, id: 556, count: 145 },
                { slot: 4, id: 557, count: 7 },
                { slot: 5, id: 329, count: 194 },
            ],
        },
    };
    const fakeSession = {
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        sdk: { getState: () => state },
        direct: async () => {
            // Simulate sustain eating the held salmon on the same tick, closing the bank modal before withdrawals apply.
            state.inventory = [];
            state.player.hp = 22;
            state.bank.isOpen = false;
            return { success: true };
        },
        bot: { withdrawItem: async () => ({ success: false }) },
    } as unknown as Session;
    const waitBank = async (pred: () => boolean, timeoutTicks: number) => {
        for (let k = 0; k < timeoutTicks; k++) {
            tick++;
            for (const cb of [...listeners]) cb();
            if (pred()) return true;
        }
        return pred();
    };
    const logs: string[] = [];
    const closedRes = await runSweepWithdrawBatch(
        fakeSession,
        [{ id: 1351, count: 1 }, { id: 946, count: 1 }, { id: 563, count: 1 }, { id: 556, count: 2 }, { id: 557, count: 1 }, { id: 329, count: 9 }],
        waitBank,
        () => state.inventory.map((i) => ({ id: i.id, count: i.count })),
        () => state.bank.items.map((i) => ({ id: i.id, count: i.count })),
        (line) => logs.push(line),
    );
    expect(closedRes).toEqual({ ok: false, reason: 'withdraw credit unobserved 1351:1', bankClosed: true });
    expect(logs.some((l) => l.includes('"id":1351') && l.includes('"bankAfter":null'))).toBe(true);

    // When the bank is ALREADY closed before withdraw starts, it immediately signals bankClosed=true without waiting.
    const preClosedRes = await runSweepWithdrawBatch(
        fakeSession,
        [{ id: 1351, count: 1 }],
        waitBank,
        () => [],
        () => state.bank.items.map((i) => ({ id: i.id, count: i.count })),
        () => {},
    );
    expect(preClosedRes).toEqual({ ok: false, reason: 'bank closed before withdraw', bankClosed: true });

    // If the bank stays open and an item still fails to credit, bankClosed is false so the failure surfaces.
    state.bank.isOpen = true;
    (fakeSession as any).direct = async () => ({ success: true });
    const openFailRes = await runSweepWithdrawBatch(
        fakeSession,
        [{ id: 1351, count: 1 }],
        waitBank,
        () => [],
        () => state.bank.items.map((i) => ({ id: i.id, count: i.count })),
        () => {},
    );
    expect(openFailRes).toEqual({ ok: false, reason: 'withdraw credit unobserved 1351:1', bankClosed: false });
});

test('settleClosedBankSustain skips immediately with no unreserved food and waits only while sustain eats', async () => {
    let tick = 100;
    const listeners = new Set<() => void>();
    const state: { player: { hp: number }; skills: { name: string; level: number; baseLevel: number }[]; inventory: any[] } = {
        player: { hp: 22 },
        skills: [{ name: 'Hitpoints', level: 22, baseLevel: 99 }],
        inventory: [],
    };
    const fakeSession = {
        tick: () => tick,
        onTick: (cb: () => void) => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        sdk: { getState: () => state },
    };
    // Empty pack (like s8 after eating its 1 salmon): 0 ticks waited.
    expect(await settleClosedBankSustain(fakeSession, 49, [329], {})).toBe(0);

    // Pack holds 2 salmon and sustain eats on tick +1 and tick +4 (22 -> 31 -> 40, then stops because pack empties).
    state.inventory = [
        { slot: 0, id: 329, count: 1, name: 'Salmon', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
        { slot: 1, id: 329, count: 1, name: 'Salmon', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] },
    ];
    let step = 0;
    const timer = setInterval(() => {
        tick++;
        step++;
        if (step === 1 || step === 4) {
            state.inventory.pop();
            state.player.hp += 9;
            state.skills[0]!.level = state.player.hp;
        }
        for (const cb of [...listeners]) cb();
    }, 1);
    try {
        const waited = await settleClosedBankSustain(fakeSession, 49, [329], {}, 12, 4);
        expect(waited).toBe(4);
        expect(state.player.hp).toBe(40);
        expect(state.inventory.length).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('sweep bankPass wires retryClosedBank across bare, deposit, capacity, and withdraw failures', () => {
    const src = readFileSync('packages/workers/src/quest/sweep.ts', 'utf8');
    expect(src).toContain('if (await retryClosedBank(first)) continue bankPass;');
    expect(src).toContain('if (await retryClosedBank(roomErr)) continue bankPass;');
    expect(src).toContain('if (await retryClosedBank(second)) continue bankPass;');
    expect(src).toContain("if (await retryClosedBank('sweep deposit unobserved')) continue bankPass;");
    expect(src).toContain('if (await retryClosedBank(capacity)) continue bankPass;');
    expect(src).toContain('if (withdrawRes.bankClosed && (await retryClosedBank(withdrawRes.reason))) continue bankPass;');
});

test('hauntedMineExitTelePlan stages 1 Law rune with Staff of fire and deposits unneeded coins to preserve 2 pickup slots', () => {
    // Exact s8 Haunted Mine bank pass state: 9 pack slots (Coins, 200 Air, Druid pouch, 6 Sharks), 17 new withdraw slots.
    const pack = [
        { id: 995, count: 2374 },
        { id: 556, count: 200 },
        { id: 2958, count: 1 },
        ...Array.from({ length: 6 }, () => ({ id: 385, count: 1 })),
    ];
    const withdraw = [
        { id: 1755, count: 1 },
        { id: 556, count: 40 },
        { id: 560, count: 60 },
        { id: 385, count: 3 },
        { id: 329, count: 12 },
    ];
    const bank = [{ id: 563, count: 12 }, { id: 556, count: 40 }];
    const worn = [{ id: 1387, count: 1 }];
    const need = new Map([[1755, 1], [556, 240], [560, 60]]);

    expect(hauntedMineExitTelePlan({ magicLevel: 99, spendableLaws: 12, pack, bank, worn, withdraw, need, shopCoins: 0 }))
        .toEqual({ addLaw: true, depositCoins: true });

    // With shop coins the Coins stay, and 27 slots + 2 pickup slots = 29 > 28: one salmon gives its slot to the Law rune.
    expect(hauntedMineExitTelePlan({ magicLevel: 99, spendableLaws: 12, pack, bank, worn, withdraw, need, shopCoins: 1000 }))
        .toEqual({ addLaw: true, depositCoins: false, cutMeal: 329, cutCount: 1 });

    // Respects spendableLaws (reserveLaws) and Magic 25 gate.
    expect(hauntedMineExitTelePlan({ magicLevel: 99, spendableLaws: 0, pack, bank, worn, withdraw, need, shopCoins: 0 }))
        .toEqual({ addLaw: false, depositCoins: false });
    expect(hauntedMineExitTelePlan({ magicLevel: 24, spendableLaws: 12, pack, bank, worn, withdraw, need, shopCoins: 0 }))
        .toEqual({ addLaw: false, depositCoins: false });

    // Requires Staff of fire (or Fire rune).
    expect(hauntedMineExitTelePlan({ magicLevel: 99, spendableLaws: 12, pack, bank, worn: [], withdraw, need, shopCoins: 0 }))
        .toEqual({ addLaw: false, depositCoins: false });

    // Preserves HAUNTED_EXIT_KEEP_LAWS (8, covering Legends' Quest's 7 laws + margin) without being blocked by 28-law row float.
    expect(HAUNTED_EXIT_KEEP_LAWS).toBe(8);
    expect(hauntedMineExitTelePlan({
        magicLevel: 99,
        spendableLaws: Math.max(0, 12 - HAUNTED_EXIT_KEEP_LAWS),
        pack,
        bank: [{ id: 563, count: 12 }, { id: 556, count: 40 }],
        worn,
        withdraw,
        need,
        shopCoins: 0,
    })).toEqual({ addLaw: true, depositCoins: true });
    expect(hauntedMineExitTelePlan({
        magicLevel: 99,
        spendableLaws: Math.max(0, 8 - HAUNTED_EXIT_KEEP_LAWS),
        pack,
        bank: [{ id: 563, count: 8 }, { id: 556, count: 40 }],
        worn,
        withdraw,
        need,
        shopCoins: 0,
    })).toEqual({ addLaw: false, depositCoins: false });
});

test('morytaniaExitRunes takes one Varrock Teleport for the way out after Shades of Mort\'ton', () => {
    const staff = [{ id: 1387, count: 1 }], bank = [{ id: 563, count: 9 }, { id: 556, count: 34 }, { id: 554, count: 80 }];
    const plan = { magicLevel: 99, spendableLaws: 1, pack: [], bank, worn: staff, withdraw: [] };
    expect(morytaniaExitRunes(plan)).toEqual([{ id: 563, count: 1 }, { id: 556, count: 3 }]);
    expect(morytaniaExitRunes({ ...plan, worn: [] })).toEqual([{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }]);
    expect(morytaniaExitRunes({ ...plan, pack: [{ id: 563, count: 1 }], withdraw: [{ id: 556, count: 2 }] })).toEqual([{ id: 556, count: 1 }]);
    // The laws of a later row stay, and a short rune takes none.
    // The Ectofuntus step leaves the runes of one Varrock Teleport in the pack. A stop outside Morytania casts them on its way.
    const held = [{ id: 563, count: 1 }, { id: 556, count: 3 }, { id: 554, count: 1 }];
    expect(morytaniaExitRunes({ ...plan, worn: [], pack: held })).toEqual([]);
    expect(morytaniaExitRunes({ ...plan, worn: [], pack: held, leavesFirst: true })).toEqual(held);
    expect(morytaniaExitRunes({ ...plan, spendableLaws: 0 })).toEqual([]);
    expect(morytaniaExitRunes({ ...plan, magicLevel: 24 })).toEqual([]);
    expect(morytaniaExitRunes({ ...plan, bank: [{ id: 563, count: 9 }] })).toEqual([]);
});

describe('the wall of the Mort\'ton temple to repair next', () => {
    const at = (wall: number) => (i: number) => Math.abs(i - wall);

    test('the bot leaves a wall that the build total does not raise for the nearest that it raises', () => {
        expect(morttonNextWall([1, 0, 0], 350, at(0), 0)).toBe(1);
        expect(morttonNextWall([1, 0, 0], 750, at(0), 0)).toBe(0);
        expect(morttonNextWall([1, 1, 1], 350, at(0), 0)).toBe(0);
        expect(morttonNextWall([10, 3, 0, 10], 0, at(3), 3)).toBe(2);
        expect(morttonNextWall([10, 10], 5000, at(0), 0)).toBe(-1);
        expect(morttonNextWall([-1, 0], 0, at(0))).toBe(1);
    });

    test('150 builds that count raise all 15 walls once the total is past the first step', () => {
        const levels = Array<number>(15).fill(0);
        let build = 0, wall = -1, builds = 0;
        for (; builds < 400 && levels.some(l => l < 10); builds++) {
            wall = morttonNextWall(levels, build, at(Math.max(0, wall)), wall);
            build += 110;
            if (build > 300 + 400 * levels[wall]!) levels[wall]!++;
        }
        // One wall alone to level 10 takes 36, and the 14 others 140.
        expect(builds).toBeLessThanOrEqual(153);
    });

    test('Crafting XP gives the least total of the own builds', () => {
        // 28 resources: 14 XP at 25x, and 140 on the counter.
        expect(morttonBuildOf(350)).toBe(140);
        expect(morttonBuildOf(0)).toBe(0);
    });
});

test('Shades of Mort\'ton banks the Wolfbane of Nature Spirit', () => {
    expect(keepsItem('mortton', 2952, () => false)).toBe(false);
    expect(keepsItem('druidspirit', 2952, () => false)).toBe(true);
});

test('hauntedMineExitTelePlan swaps one salmon for the Law rune in the live bags that fill 28 slots', () => {
    // MoreHaggis and DeadHaggis at Canifis: 7 pack slots and 19 withdraw slots with the shop coins kept.
    const pack = [995, 2958, 556, 385, 385, 385, 385].map((id) => ({ id, count: id === 995 ? 2374 : id === 556 ? 200 : 1 }));
    const withdraw = [{ id: 1755, count: 1 }, { id: 560, count: 16 }, { id: 329, count: 17 }, { id: 995, count: 4866 }];
    const base = { magicLevel: 99, spendableLaws: 25, pack, bank: [{ id: 563, count: 33 }], worn: [{ id: 1387, count: 1 }],
        need: new Map([[1755, 1], [560, 16], [995, 7240]]), shopCoins: 4866 };
    expect(hauntedMineExitTelePlan({ ...base, withdraw })).toEqual({ addLaw: true, depositCoins: false, cutMeal: 329, cutCount: 1 });
    // A bag with few meals keeps them all, and a bag that is 6 slots over does too.
    const tools = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1000 + i, count: 1 }));
    expect(hauntedMineExitTelePlan({ ...base, withdraw: [{ id: 329, count: 9 }, ...tools(10)] })).toEqual({ addLaw: false, depositCoins: false });
    expect(hauntedMineExitTelePlan({ ...base, withdraw: [{ id: 329, count: 24 }] })).toEqual({ addLaw: false, depositCoins: false });
});

test('hauntedMineExitTelePlan banks meals of the pack when the withdrawal has too few for the slot of the Law rune', () => {
    // The second try of the row: the first one left 19 sharks in the pack, so the withdrawal adds only two.
    const pack = [1755, 1387, 556, 2958, 995, ...Array(19).fill(385)].map((id) => ({ id, count: id === 556 ? 205 : 1 }));
    const withdraw = [{ id: 560, count: 18 }, { id: 562, count: 36 }, { id: 385, count: 2 }];
    const base = { magicLevel: 99, spendableLaws: 3, pack, bank: [{ id: 563, count: 11 }], worn: [], withdraw, need: new Map([[995, 60]]), shopCoins: 60 };
    expect(hauntedMineExitTelePlan(base)).toEqual({ addLaw: true, depositCoins: false, cutMeal: 385, cutCount: 2, depositCount: 1 });
    // The meals that must stay keep their slots.
    expect(hauntedMineExitTelePlan({ ...base, pack: [...pack.slice(0, 12), ...Array.from({ length: 12 }, (_, i) => ({ id: 1000 + i, count: 1 }))] }))
        .toEqual({ addLaw: false, depositCoins: false });
});

test('the way out after Shades of Mort\'ton takes a law that the route holds for optional teleports', async () => {
    const { exitSpendableLaws } = await import('../src/quest/sweep');
    // 36 laws at a hold of 44: the walk out takes 350 ticks, more than a teleport of the hold saves.
    expect(exitSpendableLaws({ owned: 36, exitLaws: 0, legendsDone: false })).toBe(28);
    expect(exitSpendableLaws({ owned: 8, exitLaws: 0, legendsDone: false })).toBe(0);
    expect(exitSpendableLaws({ owned: 1, exitLaws: 0, legendsDone: true })).toBe(1);
    expect(exitSpendableLaws({ owned: 12, exitLaws: 10, legendsDone: false })).toBe(2);
});

test('the Observatory exit kit casts Varrock Teleport when the account owns no water rune', () => {
    const { food } = withExitRunes(new Map(), new Map(), 'itgronigen', 67);
    expect([...food]).toEqual([[563, 1], [556, 3], [555, 1], [554, 1]]);
    // The live bank: laws, airs and fires, no waters.
    const rows = [{ id: 563, count: 25 }, { id: 556, count: 61 }, { id: 554, count: 20 }];
    const taken = mealPlan(food, [], rows, [], new Map()).map((i) => [i.id, i.count]);
    expect(taken).toEqual([[563, 1], [556, 3], [554, 1]]);
});

test('withOwnedTbwtSpear stages any owned non-bronze spear for Tai Bwo Wannai Trio and stays safe across bankPass retries', () => {
    expect(TBWT_SPEARS).toEqual([1239, 1241, 1243, 1245, 1247]);
    const base0 = new Map([[233, 1], [3032, 1]]);
    const food0 = new Map([[1239, 1], [3125, 1]]);

    // Banked steel spear (1241) promoted from optional 1239 to required base so plan withdraws it and depositPlan keeps it.
    const steel = withOwnedTbwtSpear(base0, food0, [], [{ id: 1241, count: 1 }]);
    expect(steel.base.get(1241)).toBe(1);
    expect(steel.base.has(1239)).toBe(false);
    expect(steel.food.has(1239)).toBe(false);
    const steelPlan = plan(steel.base, [], [{ id: 233, count: 1 }, { id: 3032, count: 1 }, { id: 1241, count: 1 }]);
    expect(steelPlan.missing).toEqual([]);
    expect(steelPlan.withdraw).toContainEqual({ id: 1241, count: 1 });

    // Banked mithril spear (1243) from Blue Dragons works identically.
    const mith = withOwnedTbwtSpear(base0, food0, [], [{ id: 1243, count: 1 }]);
    expect(mith.base.get(1243)).toBe(1);
    expect(mith.food.has(1239)).toBe(false);

    // Prefers iron spear (1239) over higher tiers when multiple are owned.
    expect(tbwtOwnedSpear([{ id: 1243, count: 1 }, { id: 1241, count: 1 }, { id: 1239, count: 1 }])).toBe(1239);

    // Pack-held steel spear stays in base (so depositPlan keeps it) and needs no withdrawal.
    const inPack = withOwnedTbwtSpear(base0, food0, [{ id: 1241, count: 1 }], []);
    expect(inPack.base.get(1241)).toBe(1);
    expect(plan(inPack.base, [{ id: 1241, count: 1 }], [{ id: 233, count: 1 }, { id: 3032, count: 1 }]).withdraw).not.toContainEqual({ id: 1241, count: 1 });

    // Stale bank-view retry: pass 1 saw 1241, pass 2 sees empty real bank -> restores optional 1239 without stranding 1241 in base.
    const retry = withOwnedTbwtSpear(steel.base, steel.food, [], []);
    expect(retry.base.has(1241)).toBe(false);
    expect(retry.base.has(1239)).toBe(false);
    expect(retry.food.get(1239)).toBe(1);

    // Late resume where 1239 was spent and removed from food/base: never re-adds a spear.
    const late = withOwnedTbwtSpear(new Map([[1712, 1]]), new Map(), [], [{ id: 1241, count: 1 }]);
    expect(late.base.has(1241)).toBe(false);
    expect(late.food.has(1239)).toBe(false);
});

test('the way out of the Haunted Mine boss level takes the stairs on the side of the bot (live HaggisBTW at 2808,4453)', () => {
    expect(hauntedMineLightStairs(2808)).toEqual({ stand: { x: 2811, z: 4454, tol: 1 }, loc: { x: 2812, z: 4452 } });
    expect(hauntedMineLightStairs(2772).loc).toEqual({ x: 2755, z: 4452 });
});

test('the boss room of the Haunted Mine has no way west past the crane, so a stop inside it leaves by the boss door', () => {
    const path = (x: number, z: number) => hauntedMineBossDoorPath(x, z)?.map(p => `${p.x},${p.z}`).join(' ');
    // The stop of a crash in the fight room, and the tile where its walk to the west stairs ended.
    expect(path(2788, 4454)).toBe('2791,4454 2798,4453');
    expect(path(2775, 4459)).toBe('2781,4461 2781,4457 2791,4454 2798,4453');
    // North of the cart track, on both sides of the crane.
    expect(path(2794, 4460)).toBe('2794,4457 2794,4455 2791,4454 2798,4453');
    expect(path(2784, 4463)).toBe('2780,4461 2781,4461 2781,4457 2791,4454 2798,4453');
    // West of the crane, behind the door and on the other levels nothing changes.
    for (const [x, z] of [[2772, 4451], [2764, 4454], [2799, 4453], [2808, 4453], [2788, 4440], [2788, 4500]] as const) expect(path(x, z)).toBeUndefined();
});

// Stop test of the troll chain at 50%, seed 7: 25 kept items, three free slots and three Salmon to withdraw, with the thistle
// as the next pickup.
describe('the pack slots of a resumed quest', () => {
    const SALMON = 329, CAKE = 1891;
    const eadgar = [{ id: 563, count: 4 }, { id: 556, count: 6 }, { id: 555, count: 4 }, { id: SALMON, count: 3 }];
    const base = { resumed: true, fight: 0, free: 0, need: new Map([[563, 4]]) };
    const meals = (opts: Partial<typeof base>, rows = eadgar) => leavePickupSlots(rows, { ...base, ...opts }).filter((w) => w.id === SALMON || w.id === CAKE);

    test('a resumed pass leaves meals in the bank until two slots stay free, and takes one meal along', () => {
        expect(meals({ free: 0 })).toEqual([{ id: SALMON, count: 1 }]);
        expect(meals({ free: 1 })).toEqual([{ id: SALMON, count: 2 }]);
        expect(leavePickupSlots(eadgar, { ...base, free: 2 })).toBe(eadgar);
        expect(meals({ free: 0 }, [{ id: SALMON, count: 1 }])).toEqual([{ id: SALMON, count: 1 }]);
        // The meal that heals least stays in the bank.
        expect(meals({ free: 1 }, [{ id: CAKE, count: 1 }, { id: SALMON, count: 3 }])).toEqual([{ id: SALMON, count: 3 }]);
        expect(eadgar[3]).toEqual({ id: SALMON, count: 3 });
    });

    test('a first pass keeps the same withdrawal at each number of free slots, and so does a quest with a fight', () => {
        for (let free = 0; free <= 8; free++) {
            expect(leavePickupSlots(eadgar, { ...base, free, resumed: false })).toBe(eadgar);
            expect(leavePickupSlots(eadgar, { ...base, free, fight: 1 })).toBe(eadgar);
        }
        expect(leavePickupSlots(eadgar, { ...base, need: new Map([[SALMON, 3]]) })).toBe(eadgar);
    });

    // Regicide's prep step takes the letter that starts the quest, so its sweep finds an open journal in each clean run.
    test('only a row after a crash cuts meals: a quest that an earlier step of the plan started keeps them', () => {
        expect([{}, { QUEST_SWEEP_AFTER_CRASH: '0' }, { QUEST_SWEEP_AFTER_CRASH: '1' }].map((env) => afterCrash(env))).toEqual([false, false, true]);
        const src = readFileSync('packages/workers/src/quest/sweep.ts', 'utf8');
        expect(src.match(/leavePickupSlots\(planned, \{ resumed: resumed !== undefined && afterCrash\(\),/g)).toHaveLength(1);
        expect(src.match(/= leavePickupSlots\(/g)).toHaveLength(1);
    });
});

test('the walk through a door to a start tile with a table on it ends beside the table, inside the house', () => {
    const W_E = 0x8, W_W = 0x80, LOC = 0x100, flags = new Int32Array(104 * 104);
    // A wall between x 3004 and x 3005. The table stands on 3005,3010.
    for (let z = 0; z < 104; z++) { flags[4 * 104 + z] = W_E; flags[5 * 104 + z] = W_W; }
    const client = { collision: [{ flags }], minusedlevel: 0, mapBuildBaseX: 3000, mapBuildBaseZ: 3000 }, start = T(3005, 3010);
    expect(startStand(client, start)).toBe(start);
    flags[5 * 104 + 10]! |= LOC;
    expect(startStand(client, start)).toEqual(T(3005, 3009));
    // With the tiles north and south of it filled, the free side is the east one, and never the west one outside the wall.
    flags[5 * 104 + 9]! |= LOC;
    flags[5 * 104 + 11]! |= LOC;
    expect(startStand(client, start)).toEqual(T(3006, 3010));
    flags[6 * 104 + 10]! |= LOC;
    expect(startStand(client, start)).toBe(start);
    expect(startStand({}, start)).toBe(start);
});

test('the sweep eats again after the game drops an eat on a log balance', async () => {
    let tick = 0, sent = 0;
    const listeners = new Set<() => void>();
    const salmon = { slot: 0, id: 329, count: 1, name: 'Salmon', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] };
    const state = { player: { hp: 56 }, skills: [{ name: 'Hitpoints', level: 56, baseLevel: 99 }], inventory: [salmon] };
    const eater = startQuestSustain(
        {
            sdk: { getState: () => state },
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            // The first eat has no effect. The second one takes the salmon.
            direct: async () => {
                if (++sent === 2) { state.inventory = []; state.skills[0]!.level = 65; }
                return { success: true };
            },
        } as any,
        sweepEatPolicy(60, {}),
    );
    for (let n = 0; n < 12; n++) {
        tick++;
        for (const cb of [...listeners]) cb();
        await Promise.resolve();
    }
    expect([sent, state.inventory.length, eater.failure()]).toEqual([2, 0, null]);
    eater.stop();
});

test('a quest that lacks many coins names them all and collects none from the ground', () => {
    // The Fremennik Trials needs 5,302 coins. A round of the three reachable spawns gave three coins and cost a boat trip.
    const pick = { id: 1965, count: 1, how: 'pick' };
    expect(coinSpawnShort([{ id: 995, count: 999, how: 'spawn' }, pick], 4303, 0)).toStartWith('missing 995:5302 ');
    expect(coinSpawnShort([{ id: 995, count: 999, how: 'spawn' }], 4303, 60)).toStartWith('missing 995:5362 ');
    expect(coinSpawnShort([{ id: 995, count: 3, how: 'spawn' }], 0, 0)).toBeNull();
    expect(coinSpawnShort([pick], 0, 0)).toBeNull();
});

test('the Law rune for the way out of Haunted Mine takes the slots of three of 21 sharks', () => {
    // Beside Paterdomus with the goods of Nature Spirit in the pack and 24 slots to fill.
    const items = (...rows: [number, number][]) => rows.map(([id, count]) => ({ id, count }));
    const pack = items([2966, 1], [556, 160], [2958, 1], [995, 65], [1755, 1]);
    const plan = (sharks: number) => hauntedMineExitTelePlan({ magicLevel: 99, spendableLaws: 9, pack, bank: items([563, 9]), worn: [], need: new Map(), shopCoins: 0,
        withdraw: items([560, 21], [558, 51], [1387, 1], [385, sharks]) });
    expect(plan(21)).toEqual({ addLaw: true, depositCoins: true, cutMeal: 385, cutCount: 3 });
    expect(plan(16)).toEqual({ addLaw: true, depositCoins: true });
});
