import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { lastUnitPrice, shopRules } from '../../packages/workers/src/market/shop-price';
import { fightMeals } from '../../packages/workers/src/quest/sweep-plan';
import { inMorytania, onMorytaniaSurface } from '../../packages/workers/src/quest/sweep-travel';
import { isShopItemDrained, markShopItemDrained, resetDrainedShopsForTest } from '../../packages/core/src/shop-memory';
import { PASSING_BUYS, LAST_ROW_KEEP_LAWS, bankAndWorn, catchMealSharks, mealsOwned, passingBuySkip, prepDone, varrockAirs, varrockGoods, varrockShort, silverByFalador, canCastMorytaniaTeleport, castMorytaniaTeleport, ensureVialsOfWater, planMorytaniaPrep, selectFallbackMealMethod, silverTrip, morttonTableAvailable, steelOreBatch, tarrominTrip, treusSharkShortfall, nextGuildSteelLeg, nextSteelLeg, morytaniaPrepTrip, prepCheckBank, MORYTANIA_KEEP_LAWS, morytaniaTeleRunes, coalMineTarget, varrockBankSide, varrockShopOrder } from './morytania-prep';

test('the conductor and sickle share one mine and furnace pass without spending a reserved bar', () => {
    const stock = (bars: number, ores: number) => (id: number) => id === 2355 ? bars : id === 442 ? ores : 0;
    expect(silverTrip(stock(0, 0), true, true)).toEqual({ rows: [], smelts: 2, mine: 2 });
    expect(silverTrip(stock(0, 1), true, true)).toEqual({ rows: [{ id: 442, amount: 1 }], smelts: 2, mine: 1 });
    expect(silverTrip(stock(1, 1), true, true)).toEqual({ rows: [{ id: 2355, amount: 1 }, { id: 442, amount: 1 }], smelts: 1, mine: 0 });
    expect(silverTrip(stock(2, 1), true, true)).toEqual({ rows: [{ id: 2355, amount: 1 }], smelts: 0, mine: 0 });
    expect(silverTrip(stock(1, 0), false, true)).toEqual({ rows: [], smelts: 0, mine: 0 });
    expect(silverTrip(stock(0, 2), false, true)).toEqual({ rows: [{ id: 442, amount: 1 }], smelts: 1, mine: 0 });
    expect(silverTrip(stock(0, 0), true, false)).toEqual({ rows: [], smelts: 1, mine: 1 });
    expect(silverTrip(stock(0, 0), false, false)).toEqual({ rows: [], smelts: 0, mine: 0 });
});

test('two gems in the second steel batch keep the 18-bar job at three trips without losing ore', () => {
    expect(steelOreBatch(18, 25, 0, 0)).toEqual({ ready: 0, bars: 8, ironNeeded: 8, coalNeeded: 16 });
    const full = steelOreBatch(8, 0, 8, 15);
    expect(full.ready).toBe(7);
    expect(steelOreBatch(18 - 8 - full.ready, 23, 1, 1)).toEqual({ ready: 0, bars: 3, ironNeeded: 2, coalNeeded: 5 });
    expect(steelOreBatch(8, 0, 8, 16).ready).toBe(8);
    expect(steelOreBatch(2, 0, 0, 4).ready).toBe(0);
});

test('banked iron lets the 18-bar steel job mine coal only: 2 mine visits instead of the 3 ore trips (8, 8, 2)', () => {
    // IronKilt live: three QUEST_SWEEP_GATHER coal trips of 16, 16 and 4 for SMITH_SMELT 8, 8 and 2 bars.
    const legs: string[] = [];
    let coal = 0, made = 0;
    for (let leg = nextSteelLeg(18, coal, 28, 2); leg; leg = nextSteelLeg(18 - made, coal, 28, 2)) {
        if (leg.kind === 'mine') { legs.push(`mine ${leg.coal - coal}`); coal = leg.coal; }
        else { legs.push(`smelt ${leg.bars}`); coal -= 2 * leg.bars; made += leg.bars; }
        if (legs.length > 10) break;
    }
    expect(legs).toEqual(['mine 26', 'smelt 9', 'mine 10', 'smelt 9']);
    expect(made).toBe(18);
    // A pickaxe that cannot be worn takes a slot: 9 bars still fit (27 slots).
    expect(nextSteelLeg(18, 26, 27, 2)).toEqual({ kind: 'smelt', bars: 9 });
    expect(nextSteelLeg(0, 10, 28, 2)).toBeNull();
});

test('the first Morytania visit can use the herb table and a resume keeps the druid fallback', () => {
    expect(morttonTableAvailable(new Set())).toBe(true);
    expect(morttonTableAvailable(undefined)).toBe(false);
    for (const quest of ['priest in peril', 'shades of mortton']) {
        expect(morttonTableAvailable(new Set([quest]))).toBe(false);
    }
    // A death after Priest in Peril: the journal still shows the quest as not started, so the supply takes no herbs along.
    expect(morttonTableAvailable(new Set(['priest in peril']), true)).toBe(true);
    expect(morttonTableAvailable(new Set(['priest in peril', 'shades of mortton']), true)).toBe(false);
    const after = new Set(['priest in peril', 'nature spirit', 'in search of the myreque', 'haunted mine']);
    const work = (started: boolean, unopened: boolean) => morytaniaPrepTrip(planMorytaniaPrep(() => 0, 99, 99, after, true, 99, started, unopened));
    expect(work(false, true)).not.toContain('tarromin');
    expect(work(true, false)).toContain('tarromin');
});
import { selectCombatLootCandidate } from '../../packages/workers/src/combat/melee-gather';

test('tarromin hunts match herb IDs, see internal deposits and reserve the bank return', () => {
    const items: {id:number;count:number}[] = [];
    let herblore = 99;
    const s:any = { sdk:{getInventory:()=>[{id:203,count:1}],getSkill:()=>({baseLevel:herblore})}, bankObservation:()=>({items}) };
    expect(tarrominTrip(s, 250, 1)).toBeUndefined();
    const trip = tarrominTrip(s, 1800, 0)!;
    const drops = [199,203].map((id,i)=>({id,name:'Unidentified herb',x:3100,z:9934,distance:i+1}));
    expect(selectCombatLootCandidate(drops, /herb/i, new Map(), 1, false, trip)?.id).toBe(203);
    herblore = 60;
    expect(selectCombatLootCandidate(drops, /herb/i, new Map(), 1, false, trip)?.id).toBe(199);
    expect(trip.onlyLoot(1623)).toBe(false);
    expect(trip.returnAfterLoot()).toBe(false);
    items.push({id:203,count:1});
    expect(trip.returnAfterLoot()).toBe(true);
});

test('a worn staff of fire counts as owned, so the prep buys no second staff at Zaff', () => {
    const bank = (id: number) => (id === 329 ? 163 : 0);
    expect(planMorytaniaPrep(bank, 99, 99, new Set(), true).needFireStaff).toBe(true);
    const owned = bankAndWorn(bank, [{ id: 1387, count: 1 }, { id: 1478 }]);
    expect(owned(1387)).toBe(1);
    expect(owned(329)).toBe(163);
    expect(planMorytaniaPrep(owned, 99, 99, new Set(), true).needFireStaff).toBe(false);
});

test('owned salmon covers the worst Treus fight, so the shark trip fishes only what a smaller stock lacks', () => {
    const stock = (sharks: number, salmon = 167, trout = 306) => (id: number) => id === 329 ? salmon : id === 385 ? sharks : id === 333 ? trout : 0;
    // 14 salmon heal 126: 99 + 126 - 165 leaves 60, the exit reserve. 13 leave 51.
    expect(treusSharkShortfall(stock(0), 99)).toBe(0);
    expect(treusSharkShortfall(stock(0, 14, 0), 99)).toBe(0);
    expect(treusSharkShortfall(stock(0, 13, 0), 99)).toBe(1);
    // Seven sharks heal enough, but the sweep refuses the mine with fewer meals than the nine of its fight plan.
    expect(fightMeals('hauntedmine', 99)).toBe(9);
    expect(treusSharkShortfall(stock(0, 0, 0), 99)).toBe(9);
    expect(treusSharkShortfall(id => (id === 373 ? 6 : 0), 99)).toBe(3);
    // The Treus script eats a cake too (openQuest resolveQuestFood), so cakes count at 12 a cake.
    expect(treusSharkShortfall(id => (id === 1891 ? 200 : 0), 99)).toBe(0);
    expect(planMorytaniaPrep(stock(0), 99, 99, new Set(), true).needFallbackSharks).toBe(false);
    // At 30 hitpoints the trip fishes the sharks of Treus and those of the Priest in Peril fight, not the 22 of the method's own target.
    const short = treusSharkShortfall(stock(0), 30);
    expect(short).toBeGreaterThan(0);
    expect(planMorytaniaPrep(stock(0), 99, 99, new Set(['priest in peril']), true, 30).fallbackMealTarget).toBe(short + 1);
    expect(planMorytaniaPrep(stock(0), 99, 99, new Set(), true, 30).fallbackMealTarget).toBeGreaterThan(short + 1);
});

test('owned pies and a pizza cover the Treus fight that 12 salmon alone leave short', () => {
    const stock = (spare: number) => (id: number) => id === 329 ? 12 : id === 2327 ? 3 * spare : id === 2293 ? spare : 0;
    expect(treusSharkShortfall(stock(0), 99)).toBe(1);
    expect(treusSharkShortfall(stock(1), 99)).toBe(0);
});

test('the Shilo route supplies high healing per slot for repeated Treus rounds only while Haunted Mine is open', () => {
    const stock = (sharks: number) => (id: number) => id === 329 ? 163 : id === 385 ? sharks : 0;
    expect(planMorytaniaPrep(stock(0), 99, 99, new Set(), true, 30).needFallbackSharks).toBe(true);
    expect(planMorytaniaPrep(stock(16), 99, 99, new Set(), true, 30).needFallbackSharks).toBe(false);
    expect(planMorytaniaPrep(stock(0), 99, 99, new Set(['haunted mine']), true, 30).needFallbackSharks).toBe(false);
});

test('an account that can fish sharks makes the trip for the Treus fight only, not for the quests that eat nothing', () => {
    const salmon = (n: number) => (id: number) => (id === 329 ? n : 0);
    const prep = (n: number, done: string[], canFish: boolean) => planMorytaniaPrep(salmon(n), 99, 99, new Set(done), canFish);
    // 15 salmon: the bank of the river order at Priest in Peril (hosted run 51783742925, seed 7).
    expect(prep(15, [], true).needFallbackSharks).toBe(false);
    expect(prep(15, [], false).needFallbackSharks).toBe(true);
    expect(prep(13, [], true).needFallbackSharks).toBe(true);
    // Shades of Mort'ton and In Search of the Myreque are open, the Haunted Mine is done.
    expect(prep(2, ['haunted mine'], true).needFallbackSharks).toBe(false);
    expect(prep(1, ['haunted mine'], true).needFallbackSharks).toBe(true);
});

test('trout and cakes are spare meals of an account that can fish sharks, because the sweep stages them', () => {
    const done = new Set(['haunted mine']);
    // The bank before Priest in Peril of the whole route 52664401271, seed 7, without its sharks: the trip took about 675 ticks.
    const bank = (stock: Record<number, number>) => (id: number) => stock[id] ?? 0;
    expect(planMorytaniaPrep(bank({ 1891: 11, 1895: 1 }), 99, 99, done, true).needFallbackSharks).toBe(false);
    expect(planMorytaniaPrep(bank({ 333: 1, 2309: 1 }), 99, 99, done, true).needFallbackSharks).toBe(false);
    expect(planMorytaniaPrep(bank({ 333: 1 }), 99, 99, done, true).needFallbackSharks).toBe(true);
    expect(planMorytaniaPrep(bank({ 333: 10, 1891: 3 }), 99, 99, done, false).needFallbackSharks).toBe(true);
});

test('the spare meals cover the fight of Priest in Peril at low Hitpoints, because the sweep refuses to start it short', () => {
    // With both tarromins banked no herb trip asks for food.
    const prep = (n: number, hitpoints: number, done: string[]) =>
        planMorytaniaPrep(id => (id === 329 ? n : id === 253 ? 2 : 0), 99, 99, new Set(['haunted mine', ...done]), true, hitpoints).needFallbackSharks;
    expect([prep(2, 60, []), prep(3, 60, [])]).toEqual([true, false]);
    expect([prep(3, 40, []), prep(4, 40, [])]).toEqual([true, false]);
    expect(prep(2, 85, [])).toBe(false);
    expect(prep(2, 60, ['priest in peril'])).toBe(false);
});

test('planMorytaniaPrep plans Varrock/Falador shop pre-buys, 4 logs for knife+Mortton, and skips sharks with banked salmon', () => {
    const bank = new Map<number, number>([
        [995, 16164],
        [560, 41],
        [556, 416],
        [590, 1],
        [946, 1],
        [329, 158],
    ]);
    const p = planMorytaniaPrep(id => bank.get(id) ?? 0, 79);
    expect(p.haveSickle).toBe(false);
    expect(p.needSickleMould).toBe(true);
    expect(p.needNails).toBe(true);
    expect(p.needFireStaff).toBe(true);
    expect(p.needChisel).toBe(true);
    expect(p.needTinder).toBe(1);
    expect(p.needLongsword).toBe(true);
    expect(p.needSwords).toBe(2);
    expect(p.needDagger).toBe(true);
    expect(p.needMace).toBe(true);
    expect(p.needWarhammer).toBe(true);
    expect(p.smithWarhammer).toBe(true);
    expect(p.needVials).toBe(2);
    expect(p.needAir).toBe(0);
    expect(p.deathBuyQty).toBe(29);
    expect(p.roadCoins).toBe(450);
    expect(p.logsToChop).toBe(4);
    expect(p.needFallbackSharks).toBe(false);
    // Downstream reserve (5800 + 250 + 50 = 6100) stays unwithdrawn in the bank.
    expect(p.coins - p.varrockWithdrawCoins).toBeGreaterThanOrEqual(1000);
});

// Seed 49 of run 52720899607 (Aubury's shelf held 730 of 2,000 air runes, 24 coins each): the runes took 2,544 of the 2,555 coins,
// the sword shop sold nothing, and a sweep walked back from Morytania for all four weapons. Seed 48 did the same at 289 runes.
test('the air runes of a low shelf leave the coins of the steel weapons, and the round names what is short', () => {
    for (const [coins, airs, shelf, bought] of [[4_773, 100, 730, 101], [4_100, 113, 289, 73]] as const) {
        const own: Record<number, number> = { 995: coins, 556: airs, 1387: 1, 1755: 1, 2961: 1 };
        const plan = planMorytaniaPrep(id => own[id] ?? 0, 99, 99, new Set(['nature spirit', 'shades of mortton']), true, 99);
        const goods = varrockGoods(plan), pack = { 995: plan.varrockWithdrawCoins } as Record<number, number>;
        expect(goods.map(g => [g.id, g.count])).toEqual([[590, 1], [1295, 1], [1281, 2], [1207, 1]]);
        expect(varrockAirs(plan, pack[995]!, shelf, id => pack[id] ?? 0)).toBe(bought);
        // The coins of the later shops of the row stay in the bank.
        expect(coins - pack[995]!).toBeGreaterThanOrEqual(800);
        expect(varrockShort(goods, id => ({ 590: 1, 1281: 1 } as Record<number, number>)[id] ?? 0)).toEqual([{ id: 1295, count: 1 }, { id: 1281, count: 1 }, { id: 1207, count: 1 }]);
        expect(varrockShort(goods, () => 2)).toEqual([]);
    }
    // A full shelf sells every rune, and a round that starts at the sword shop keeps no coins for owned weapons.
    const plan = planMorytaniaPrep(id => ({ 995: 4_167, 556: 86, 1387: 1, 1755: 1, 2961: 1 } as Record<number, number>)[id] ?? 0, 99, 99, new Set(['nature spirit', 'shades of mortton']), true, 99);
    expect(varrockAirs(plan, plan.varrockWithdrawCoins, 2_000, () => 0)).toBe(174);
    expect(varrockAirs(plan, 1_200, 730, () => 2)).toBe(50);
    expect(varrockAirs(plan, 1_200, 730, () => 0)).toBe(0);
});

test('planMorytaniaPrep requests fallback sharks only when both decent meals and high meals are low', () => {
    const lowFood = new Map<number, number>([[995, 10000], [560, 70], [556, 300], [592, 2], [1511, 2], [590, 1]]);
    const pLow = planMorytaniaPrep(id => lowFood.get(id) ?? 0, 79);
    expect(pLow.needFallbackSharks).toBe(true);
    expect(pLow.needTinder).toBe(0);
    expect(pLow.logsToChop).toBe(0);

    const sharkFood = new Map<number, number>([...lowFood, [385, 20]]);
    expect(planMorytaniaPrep(id => sharkFood.get(id) ?? 0, 79).needFallbackSharks).toBe(false);

    const lowSmith = planMorytaniaPrep(id => lowFood.get(id) ?? 0, 79, 30);
    expect(lowSmith.needWarhammer).toBe(true);
    expect(lowSmith.smithWarhammer).toBe(false);

    // Banked cakes (1891) count as neither QUEST_MEAL_IDS nor PLAIN_FOOD for edgeville_druid/hauntedmine.
    const cakeOnly = new Map<number, number>([...lowFood, [1891, 12], [253, 2]]);
    expect(planMorytaniaPrep(id => cakeOnly.get(id) ?? 0, 79).needFallbackSharks).toBe(true);

    // Even with 40 salmon if somehow PLAIN_FOOD < 5 while missing tarromin (guarded via PLAIN_FOOD sum).
    const needFoodOnlyForTarromin = new Map<number, number>([[995, 10000]]);
    expect(planMorytaniaPrep(id => needFoodOnlyForTarromin.get(id) ?? 0, 63).needFallbackSharks).toBe(true);
});

test('a completed smithing kit leaves vial collection to the two spawns at the diary', () => {
    const kit = new Map([[1539,30],[1339,1],[995,10000]]);
    const plan = planMorytaniaPrep(id => kit.get(id) ?? 0, 99, 99, new Set(), true);
    expect(plan.needVials).toBe(0);
    expect(plan.needFallbackSharks).toBe(true);
});

test('a shark catch that runs out of its tick budget goes on with the sharks in the pack', async () => {
    let sharks = 0, tick = 0;
    const late = () => tick >= 1200;
    const fish = (caught: number, end: number, error?: string) => async (count: number, stop: () => boolean) => {
        expect(count).toBe(24);
        sharks = caught; tick = end;
        if (error) throw Error(error);
        if (stop()) throw Error('shark fishing budget/health stop');
    };
    await catchMealSharks(24, () => sharks, late, fish(23, 1200));
    expect(sharks).toBe(23);
    await catchMealSharks(24, () => sharks, late, fish(24, 900));
    await expect(catchMealSharks(24, () => sharks, late, fish(0, 1200))).rejects.toThrow('budget/health stop');
    await expect(catchMealSharks(24, () => sharks, late, fish(5, 600, 'shark fishing no progress'))).rejects.toThrow('no progress');
});

test('selectFallbackMealMethod selects sharks, lobsters, tuna, or net shrimp by Fishing/Cooking levels and tools', () => {
    const empty = () => 0;
    expect(selectFallbackMealMethod(76, 80, empty)?.kind).toBe('shark');
    expect(selectFallbackMealMethod(76, 80, empty)?.targetMeals).toBe(22);
    expect(selectFallbackMealMethod(74, 55, empty)?.kind).toBe('lobster');
    expect(selectFallbackMealMethod(40, 40, empty)?.kind).toBe('lobster');
    expect(selectFallbackMealMethod(35, 30, empty)?.kind).toBe('tuna');
    expect(selectFallbackMealMethod(20, 15, empty)).toBeNull();
    expect(selectFallbackMealMethod(20, 15, id => (id === 303 ? 1 : 0))?.kind).toBe('shrimp');
});

function fakeVialSession(initial: Record<number, number>) {
    const counts = new Map<number, number>(Object.entries(initial).map(([k, v]) => [Number(k), v]));
    const s: any = {
        sdk: {
            getInventory: () => [...counts.entries()].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        },
        bot: { closeShop: async () => {} },
    };
    return { s, counts };
}

test('ensureVialsOfWater uses Jatix when stocked and fills at the pump', async () => {
    resetDrainedShopsForTest();
    const { s, counts } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    const water = await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (id === 229) counts.set(229, target);
        },
        closeShop: async () => {},
        shelfCount: () => 798,
        fillAtPump: async (_sess, want) => {
            pumpCalls++;
            counts.set(229, 0);
            counts.set(227, want);
        },
    });
    expect(visited).toEqual(['Jatix vials']);
    expect(pumpCalls).toBe(1);
    expect(water).toBe(2);
    expect(isShopItemDrained(587, 229)).toBe(false);
});

// A Jatix vial shelf at 0 makes the vials optional: Shades of Mort'ton fills its own.
test('ensureVialsOfWater returns short without a throw or a far shop when the Jatix shelf reads 0', async () => {
    resetDrainedShopsForTest();
    const { s } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    const water = await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async () => {},
        closeShop: async () => {},
        shelfCount: () => 0,
        fillAtPump: async () => { pumpCalls++; },
    });
    expect(water).toBe(0);
    expect(visited).toEqual(['Jatix vials']);
    expect(pumpCalls).toBe(0);
    expect(isShopItemDrained(587, 229)).toBe(true);
});

test('ensureVialsOfWater does not walk to a Jatix shelf marked drained (the stage rerun)', async () => {
    resetDrainedShopsForTest();
    markShopItemDrained(587, 229);
    const { s } = fakeVialSession({});
    const visited: string[] = [];
    const water = await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async () => {},
        closeShop: async () => {},
        shelfCount: () => 0,
        fillAtPump: async () => {},
    });
    expect(water).toBe(0);
    expect(visited).toEqual([]);
});

test('ensureVialsOfWater fills the partial Jatix stock at the pump and keeps the shelf drained', async () => {
    resetDrainedShopsForTest();
    const { s, counts } = fakeVialSession({});
    let pumpCalls = 0;
    const water = await ensureVialsOfWater(s, 2, {
        walk: async () => {},
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (id === 229) counts.set(229, Math.min(1, target));
        },
        closeShop: async () => {},
        shelfCount: () => 0,
        fillAtPump: async () => {
            pumpCalls++;
            const empty = counts.get(229) ?? 0;
            counts.set(229, 0);
            counts.set(227, (counts.get(227) ?? 0) + empty);
        },
    });
    expect(pumpCalls).toBe(1);
    expect(water).toBe(1);
    expect(isShopItemDrained(587, 229)).toBe(true);
});

test('ensureVialsOfWater returns short when the Jatix shop does not open', async () => {
    resetDrainedShopsForTest();
    const { s } = fakeVialSession({ 227: 1 });
    const water = await ensureVialsOfWater(s, 2, {
        walk: async () => {},
        openNearestShop: async () => false,
        buyExact: async () => { throw Error('no buy when the shop is shut'); },
        closeShop: async () => {},
        fillAtPump: async () => {},
    });
    expect(water).toBe(1);
    expect(isShopItemDrained(587, 229)).toBe(false);
});

test('planMorytaniaPrep skips items for completed Morytania quests while keeping Haunted Mine supplies', () => {
    const bank = new Map<number, number>([
        [995, 22736],
        [556, 252],
        [560, 30],
    ]);
    const done = new Set(['nature spirit', 'shades of mortton', 'in search of the myreque']);
    const p = planMorytaniaPrep(id => bank.get(id) ?? 0, 64, 99, done);
    expect(p.haveSickle).toBe(true);
    expect(p.needNails).toBe(false);
    expect(p.needVials).toBe(0);
    expect(p.logsToChop).toBe(0);
    expect(p.needLongsword).toBe(false);
    expect(p.needSwords).toBe(0);
    expect(p.needDagger).toBe(false);
    expect(p.needMace).toBe(false);
    expect(p.needWarhammer).toBe(false);
    expect(p.needFireStaff).toBe(true);
    expect(p.needChisel).toBe(true);
    expect(p.needAir).toBe(8);
    expect(p.deathBuyQty).toBe(40);
});

test('a restart in Morytania with the held kit and meals stays: the death rune top-up alone does not cross Paterdomus', () => {
    // IronKilt after In Search of the Myreque (status at the plan-70 restart): 19 sharks, 167 salmon, 28 death runes.
    const state = JSON.parse(readFileSync(new URL('../measure/ironkilt-morytania-resume.json', import.meta.url), 'utf8')) as
        { bank: { id: number; count: number }[]; inventory: { id: number; count: number }[]; equipment: { id: number; count: number }[] };
    const counts = new Map<number, number>();
    for (const i of [...state.bank, ...state.inventory, ...state.equipment]) counts.set(i.id, (counts.get(i.id) ?? 0) + i.count);
    const countOf = (id: number) => counts.get(id) ?? 0;
    const done = new Set(['priest in peril', 'nature spirit', 'shades of mortton', 'in search of the myreque']);
    expect(countOf(385)).toBe(19);
    expect(treusSharkShortfall(countOf, 99)).toBe(0);
    const plan = planMorytaniaPrep(countOf, 99, 99, done, true, 99);
    expect(plan.needFallbackSharks).toBe(false);
    expect(plan.deathBuyQty).toBe(42);
    expect(morytaniaPrepTrip(plan)).toEqual([]);
    // Kit that only the Varrock side supplies still sends the prep out of Morytania.
    const noChisel = (id: number) => id === 1755 ? 0 : countOf(id);
    expect(morytaniaPrepTrip(planMorytaniaPrep(noChisel, 99, 99, done, true, 99))).toEqual(['chisel']);
    const myrequeOpen = new Set(['priest in peril', 'nature spirit', 'shades of mortton']);
    expect(morytaniaPrepTrip(planMorytaniaPrep(id => id === 1539 ? 0 : countOf(id), 99, 99, myrequeOpen, true, 99))).toContain('nails');
});

test('a restart in Shades of Mort\'ton after the serums asks for no tarromin, logs or second tinderbox', () => {
    // Live FastHaggis, plan-59 restart at Razmire: 785 ticks went to Varrock, Draynor and Catherby.
    const own = new Map<number, number>([[590, 1], [1511, 2], [3410, 1], [3412, 1], [3396, 5], [592, 1], [227, 2], [385, 6], [1755, 1], [1387, 1], [1539, 100],
        [1295, 1], [1281, 2], [1207, 1], [1424, 1], [1339, 1], [995, 17_000], [2963, 1]]);
    const done = new Set(['priest in peril', 'nature spirit']);
    const plan = (started: boolean) => planMorytaniaPrep(id => own.get(id) ?? 0, 99, 99, done, true, 99, started);
    expect(morytaniaPrepTrip(plan(true))).toEqual(['meals']);
    expect(plan(false)).toMatchObject({ needTinder: 1, logsToChop: 1, needTarromin: true });
    // Live HaggisNew, plan-58 restart: one dose, a tarromin, the ashes and a vial sent it 230 ticks for logs and a tinderbox.
    own.delete(3410);
    own.set(3412, 0).set(3414, 1).set(203, 1);
    expect(morytaniaPrepTrip(plan(true))).toEqual(['meals']);
    own.delete(203);
    expect(plan(true).needTinder).toBe(1);
    own.delete(3414);
    expect(plan(true).needTarromin).toBe(true);
});

test('the Canifis restart reads the surface only; the cellar and the Haunted Mine leave by the scripted Paterdomus steps', () => {
    const at = (worldX: number, worldZ: number, level = 0) => ({ worldX, worldZ, level });
    expect(inMorytania(at(3502, 3477))).toBe(true);
    expect(onMorytaniaSurface(at(3502, 3477))).toBe(true);
    expect(inMorytania(at(3437, 9896))).toBe(true);
    expect(onMorytaniaSurface(at(3437, 9896))).toBe(false);
    expect(inMorytania(at(2788, 4429))).toBe(true);
    expect(inMorytania(at(3253, 3420))).toBe(false);
    expect(inMorytania(at(3405, 3507))).toBe(false);
});

test('a prep restart anywhere reads the nearest bank first, so the held IronKilt kit stays outside Morytania too', () => {
    const at = (worldX: number, worldZ: number, level = 0) => ({ worldX, worldZ, level });
    // IronKilt's restart after its Haunted Mine sweep waited for blood runes: the Magic Guild upstairs in Yanille.
    expect(prepCheckBank(at(2595, 3088, 1))).toEqual({ x: 2613, z: 3092, level: 0 });
    expect(prepCheckBank(at(3502, 3477))).toEqual({ x: 3512, z: 3480, level: 0 });
    expect(prepCheckBank(at(3253, 3420))).toEqual({ x: 3254, z: 3420, level: 0 });
    expect(prepCheckBank(at(3437, 9896))).toBeNull();
});

test('morytaniaTeleRunes plans Falador/Camelot/Varrock teleports while preserving MORYTANIA_KEEP_LAWS', () => {
    const stock = (laws: number, air = 50, water = 10, fire = 10) => (id: number) =>
        id === 563 ? laws : id === 556 ? air : id === 555 ? water : id === 554 ? fire : 0;
    expect(MORYTANIA_KEEP_LAWS).toBe(12);
    // Above law reserve: plans Falador (1 law, 3 air, 1 water) and Camelot (1 law, 5 air).
    expect(morytaniaTeleRunes(stock(20), 99, ['falador'])).toEqual([
        { id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 },
    ]);
    expect(morytaniaTeleRunes(stock(20), 99, ['camelot'])).toEqual([
        { id: 563, amount: 1 }, { id: 556, amount: 5 },
    ]);
    expect(morytaniaTeleRunes(stock(20), 99, ['varrock'])).toEqual([
        { id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 554, amount: 1 },
    ]);
    // At or below law reserve (<= 12): withdraws nothing so PLAN_ROW_RESERVE (8) stays intact.
    expect(morytaniaTeleRunes(stock(12), 99, ['falador', 'camelot'])).toEqual([]);
    // The last row keeps the laws of its own quests only.
    expect(morytaniaTeleRunes(stock(4), 99, ['falador'], LAST_ROW_KEEP_LAWS)).toHaveLength(3);
    expect(morytaniaTeleRunes(stock(3), 99, ['falador'], LAST_ROW_KEEP_LAWS)).toEqual([]);
    // Only 1 spare law (13 total): takes only the first affordable leg.
    expect(morytaniaTeleRunes(stock(13), 99, ['falador', 'camelot'])).toEqual([
        { id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 },
    ]);
    // Respects Magic level gates (Camelot requires 45, Falador requires 37, Varrock requires 25).
    expect(morytaniaTeleRunes(stock(20), 40, ['camelot'])).toEqual([]);
    expect(morytaniaTeleRunes(stock(20), 40, ['falador'])).toEqual([
        { id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 },
    ]);
    expect(morytaniaTeleRunes(stock(20), 30, ['falador', 'varrock'])).toEqual([
        { id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 554, amount: 1 },
    ]);
});

test('coalMineTarget routes Mining >= 60 coal gathering straight into the 37-rock Mining Guild field', () => {
    expect(coalMineTarget(59)).toBeUndefined();
    expect(coalMineTarget(60)).toEqual({ x: 3032, z: 9737, level: 0 });
    expect(coalMineTarget(99)).toEqual({ x: 3032, z: 9737, level: 0 });
});

test('nextGuildSteelLeg mines all 18 iron once then finishes coal via Mining Guild bank and smelts 9+9', () => {
    const legs: string[] = [];
    let iron = 0, coal = 0, made = 0;
    for (let leg = nextGuildSteelLeg(18, iron, coal, 28, 2); leg; leg = nextGuildSteelLeg(18 - made, iron, coal, 28, 2)) {
        if (leg.kind === 'mine') {
            legs.push(`mine ${leg.iron}i+${leg.coal}c`);
            iron += leg.iron;
            coal += leg.coal;
        } else {
            legs.push(`smelt ${leg.bars}`);
            iron -= leg.bars;
            coal -= 2 * leg.bars;
            made += leg.bars;
        }
        if (legs.length > 10) break;
    }
    expect(legs).toEqual(['mine 18i+8c', 'mine 0i+26c', 'mine 0i+2c', 'smelt 9', 'smelt 9']);
    expect(made).toBe(18);
    // An incidental gem on leg 1 leaves 7 coal instead of 8; leg 3 cleanly picks up the extra 1 coal.
    expect(nextGuildSteelLeg(18, 18, 7, 28, 2)).toEqual({ kind: 'mine', iron: 0, coal: 26 });
    expect(nextGuildSteelLeg(18, 18, 33, 28, 2)).toEqual({ kind: 'mine', iron: 0, coal: 3 });
    expect(nextGuildSteelLeg(0, 0, 0, 28, 2)).toBeNull();
});

test('canCastMorytaniaTeleport recognizes a worn Staff of fire for Varrock Teleport out of Haunted Mine', () => {
    const runes = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    // Haunted Mine end pack: 1 law + 176 air + worn Staff of fire (1387), 0 fire runes in pack.
    expect(canCastMorytaniaTeleport('varrock', 99, runes({ 563: 1, 556: 176 }), [1387])).toBe(true);
    expect(canCastMorytaniaTeleport('varrock', 99, runes({ 563: 1, 556: 176 }), [])).toBe(false);
    expect(canCastMorytaniaTeleport('varrock', 99, runes({ 563: 1, 556: 3, 554: 1 }), [])).toBe(true);
    expect(canCastMorytaniaTeleport('varrock', 24, runes({ 563: 1, 556: 3 }), [1387])).toBe(false);
    expect(canCastMorytaniaTeleport('varrock', 99, runes({ 556: 176 }), [1387])).toBe(false);
    expect(canCastMorytaniaTeleport('varrock', 99, runes({ 563: 1, 556: 2 }), [1387])).toBe(false);
});

test('the way out wields a staff of fire that a fight put back into the pack', async () => {
    const exit = async (pack: Record<number, number>) => {
        const wielded: number[] = [];
        const inventory = Object.entries(pack).map(([id, count], slot) => ({ id: Number(id), count, slot }));
        const s = {
            sdk: {
                getSkill: () => ({ baseLevel: 99 }), getEquipment: () => [{ id: 1329, slot: 3 }], getInventory: () => inventory,
                getState: () => ({ player: { worldX: 3488, worldZ: 3296, level: 0 }, inventory }),
            },
            // The answer of a refused wield: no cast follows it.
            bot: { equipItem: async (i: { id: number }) => { wielded.push(i.id); return { success: false }; } },
        } as unknown as Parameters<typeof castMorytaniaTeleport>[0];
        return { cast: await castMorytaniaTeleport(s, 'varrock'), wielded };
    };
    // Shades of Mort'ton after the serum fight with a scimitar: 1 law, 3 air and the staff. The walk out took 351 ticks.
    expect(await exit({ 563: 1, 556: 3, 1387: 1 })).toEqual({ cast: false, wielded: [1387] });
    expect(await exit({ 556: 3, 1387: 1 })).toEqual({ cast: false, wielded: [] });
});

test('varrockBankSide and varrockShopOrder reuse Varrock West Bank and sweep shops west-to-east without backtracking', () => {
    expect(varrockBankSide({ x: 3185, z: 3440, level: 0 })).toBe('west');
    expect(varrockBankSide({ x: 3253, z: 3420, level: 0 })).toBe('east');
    expect(varrockBankSide({ x: 3512, z: 3480, level: 0 })).toBeNull();
    expect(varrockBankSide({ x: 2613, z: 3092, level: 0 })).toBeNull();
    expect(varrockShopOrder('west')).toEqual(['zaff', 'sword', 'general', 'aubury']);
    expect(varrockShopOrder('east')).toEqual(['aubury', 'general', 'sword', 'zaff']);
});

test('a run at Canifis with only the Haunted Mine open fights with its salmon (live HaggisBTW: 91 salmon, 0 sharks)', async () => {
    const { treusMealsCarry, treusSharkShortfall } = await import('./morytania-prep');
    const owned = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;
    expect(treusSharkShortfall(owned({ 329: 91, 333: 129 }), 99)).toBe(0);
    expect(treusMealsCarry(owned({ 329: 91, 333: 129 }), 99)).toBe(true);
    expect(treusMealsCarry(owned({ 329: 2 }), 99)).toBe(false);
    // Eight meals at Canifis: six sharks, a stew and a chocolate cake. The fight counts nine, and the preparation goes on.
    const { fightMeals, fightMealsShort } = await import('../../packages/workers/src/quest/sweep-plan');
    const { treusMealsShort } = await import('../../packages/workers/src/quest/treus');
    for (const [rows, short] of [[{ 385: 6, 2003: 1, 1897: 1 }, 0], [{ 329: 2 }, 7]] as [Record<number, number>, number][]) {
        const pack = Object.entries(rows).map(([id, count]) => ({ id: Number(id), count }));
        expect([treusMealsCarry(owned(rows), 99), treusMealsShort(fightMealsShort(fightMeals('hauntedmine', 99), pack, []), 99, pack)]).toEqual([short === 0, short]);
    }
});

test('mode mortton makes no kit for the three quests that a later row plays, and keeps the free herb table', () => {
    const done = prepDone(new Set<string>(), 'mortton');
    const work = (quests: ReadonlySet<string>) => morytaniaPrepTrip(planMorytaniaPrep(() => 0, 99, 99, quests, true));
    expect(work(new Set())).toEqual(expect.arrayContaining(['sickle', 'nails', 'steel weapons']));
    for (const item of ['sickle', 'nails', 'steel weapons', 'tarromin', 'fire staff', 'chisel']) expect(work(done)).not.toContain(item);
    expect(work(done)).toContain('logs');
    expect(prepDone(new Set(['priest in peril']), 'fenk')).toEqual(new Set(['priest in peril']));
});

test('the silver comes from beside Varrock only with an owned mould and work in Falador', () => {
    expect(silverByFalador(false, true)).toBe(true);
    expect(silverByFalador(true, true)).toBe(false);
    expect(silverByFalador(false, false)).toBe(false);
});

test('a passing visit starts only beside its shop, with the coins in the pack', () => {
    const dock = { x: 2629, z: 3692, level: 0 };
    expect(passingBuySkip('warhammer', dock, 3_706, 0)).toBeNull();
    // Seed 49 of run 52720899607: 993 coins were refused for a hammer of 832 to 870 coins, and three more bars had to be made.
    expect(passingBuySkip('warhammer', dock, 993, 0)).toBeNull();
    expect(passingBuySkip('warhammer', dock, 869, 0)).toBe('coins');
    const smith = shopRules(PASSING_BUYS.warhammer.npc, PASSING_BUYS.warhammer.at).find(r => r.stock.has('steel_warhammer'))!;
    expect<number>(PASSING_BUYS.warhammer.coins).toBe(lastUnitPrice(640, smith, smith.stock.get('steel_warhammer')!));
    expect(passingBuySkip('warhammer', dock, 3_706, 1)).toBe('owned');
    expect(passingBuySkip('warhammer', { x: 2725, z: 3485, level: 0 }, 3_706, 0)).toBe('far');
    expect(passingBuySkip('warhammer', null, 3_706, 0)).toBe('far');
    expect(passingBuySkip('mould', { x: 3302, z: 3165, level: 0 }, 118, 0)).toBeNull();
});

// Probe 52357448900: 8 sharks went into the bank, the window shut, and the step counted 0 meals.
test('the Slayer meals count the last seen bank after its window shut', () => {
    const s = (bank: { id: number; count: number }[] | null, pack: { id: number; count: number }[] = []) =>
        ({ bankView: () => bank, sdk: { getInventory: () => pack } }) as unknown as Parameters<typeof mealsOwned>[0];
    expect(mealsOwned(s([{ id: 385, count: 8 }, { id: 311, count: 1 }]))).toBe(8);
    expect(mealsOwned(s([{ id: 385, count: 1 }], [{ id: 329, count: 1 }]))).toBe(2);
    expect(mealsOwned(s(null))).toBe(0);
});

test('a blessed sickle that a death took is made again while In Search of the Myreque can need it', () => {
    const sickle = (own: Record<number, number>, ...done: string[]) => {
        const p = planMorytaniaPrep(id => own[id] ?? 0, 99, 99, new Set(['priest in peril', ...done]), true, 99);
        return { made: !p.haveSickle, mould: p.needSickleMould };
    };
    // The death left neither sickle: Nature Spirit does not run again, so nothing else would make one.
    expect(sickle({}, 'nature spirit')).toEqual({ made: true, mould: true });
    expect(sickle({ 2976: 1 }, 'nature spirit')).toEqual({ made: true, mould: false });
    // The blessed one, or a silver one that waits for the grotto, is enough.
    expect(sickle({ 2963: 1 }, 'nature spirit')).toEqual({ made: false, mould: false });
    expect(sickle({ 2961: 1 }, 'nature spirit')).toEqual({ made: false, mould: false });
    expect(sickle({}, 'nature spirit', 'in search of the myreque')).toEqual({ made: false, mould: false });
    // Nature Spirit itself takes the silver one.
    expect(sickle({})).toEqual({ made: true, mould: true });
});
