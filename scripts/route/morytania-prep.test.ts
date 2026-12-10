import { expect, test } from 'bun:test';
import { parseWaitOffline } from '../../packages/core/src/wait-offline';
import { ensureVialsOfWater, planMorytaniaPrep, selectFallbackMealMethod } from './morytania-prep';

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

test('selectFallbackMealMethod selects sharks, lobsters, tuna, or net shrimp by Fishing/Cooking levels and tools', () => {
    const empty = () => 0;
    expect(selectFallbackMealMethod(76, 80, empty)?.kind).toBe('shark');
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

test('ensureVialsOfWater uses Jatix when stocked without visiting Aemad', async () => {
    const { s, counts } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (id === 229) counts.set(229, target);
        },
        closeShop: async () => {},
        fillAtPump: async (_sess, want) => {
            pumpCalls++;
            counts.set(229, 0);
            counts.set(227, want);
        },
    });
    expect(visited).toEqual(['Jatix vials']);
    expect(pumpCalls).toBe(1);
    expect(counts.get(227)).toBe(2);
});

test('ensureVialsOfWater falls back to Aemad when Jatix is out of stock and skips pump', async () => {
    const { s, counts } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (id === 227) counts.set(227, target);
        },
        closeShop: async () => {},
        fillAtPump: async () => { pumpCalls++; },
    });
    expect(visited).toEqual(['Jatix vials', 'Aemad vials of water']);
    expect(pumpCalls).toBe(0);
    expect(counts.get(227)).toBe(2);
});

test('ensureVialsOfWater combines partial Jatix stock with Aemad and fills remaining empty vial', async () => {
    const { s, counts } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (id === 229) counts.set(229, Math.min(1, target));
            if (id === 227) counts.set(227, target);
        },
        closeShop: async () => {},
        fillAtPump: async () => {
            pumpCalls++;
            const empty = counts.get(229) ?? 0;
            counts.set(229, 0);
            counts.set(227, (counts.get(227) ?? 0) + empty);
        },
    });
    expect(visited).toEqual(['Jatix vials', 'Aemad vials of water']);
    expect(pumpCalls).toBe(1);
    expect(counts.get(227)).toBe(2);
});

test('ensureVialsOfWater falls back to Jiminua when Jatix and Aemad are out of stock and skips pump', async () => {
    const { s, counts } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (visited.at(-1) === 'Jiminua vials' && id === 227) counts.set(227, target);
        },
        closeShop: async () => {},
        fillAtPump: async () => { pumpCalls++; },
    });
    expect(visited).toEqual(['Jatix vials', 'Aemad vials of water', 'Jiminua vials']);
    expect(pumpCalls).toBe(0);
    expect(counts.get(227)).toBe(2);
});

test('ensureVialsOfWater buys empty vials from Jiminua when filled vials are empty and fills at pump', async () => {
    const { s, counts } = fakeVialSession({});
    const visited: string[] = [];
    let pumpCalls = 0;
    await ensureVialsOfWater(s, 2, {
        walk: async (_sess, _to, what) => { visited.push(what); },
        openNearestShop: async () => true,
        buyExact: async (_sess, _pat, id, target) => {
            if (visited.at(-1) === 'Jiminua vials' && id === 229) counts.set(229, target);
        },
        closeShop: async () => {},
        fillAtPump: async () => {
            pumpCalls++;
            const empty = counts.get(229) ?? 0;
            counts.set(229, 0);
            counts.set(227, (counts.get(227) ?? 0) + empty);
        },
    });
    expect(visited).toEqual(['Jatix vials', 'Aemad vials of water', 'Jiminua vials']);
    expect(pumpCalls).toBe(1);
    expect(counts.get(227)).toBe(2);
});

test('ensureVialsOfWater emits wait_offline when Jatix, Aemad, and Jiminua are out of stock', async () => {
    const { s } = fakeVialSession({});
    await expect(ensureVialsOfWater(s, 2, {
        walk: async () => {},
        openNearestShop: async () => true,
        buyExact: async () => {},
        closeShop: async () => {},
        fillAtPump: async () => {},
    })).rejects.toThrow(/wait_offline=60/);
    let caught: Error | undefined;
    try {
        await ensureVialsOfWater(s, 2, {
            walk: async () => {},
            openNearestShop: async () => true,
            buyExact: async () => {},
            closeShop: async () => {},
            fillAtPump: async () => {},
        });
    } catch (err) {
        caught = err as Error;
    }
    expect(parseWaitOffline(caught?.message ?? '')).toBe(60);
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
