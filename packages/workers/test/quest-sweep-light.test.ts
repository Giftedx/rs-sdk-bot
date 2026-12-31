import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test';
import { inDimintheisEstate, templeWayEast, VARROCK_EAST_GATE } from '../src/quest/sweep-travel';
import { readFileSync } from 'node:fs';
import type { Session } from '../../core/src/inprocess';
import { spawnsByDistance } from '../../core/src/spawn-index';
import { CARRY_REACH, LIGHT_SOURCES, QUEST_PICKUP_SLOTS, MIN_PICKUP_SLOTS, bankPassWork, bulkGathersLast, withdrawMore, emptySteps, inputsLeaveFirst, missingAfterGather, carryGathers, spareCoins, shopFailedSpawns, netBankPass, questPickupSlots, gatherSlotRows, lightPlan, questGatherPlan, shopPlan, sweepBankView, sweepCarry } from '../src/quest/sweep-plan';
import { buyFromShops, drainedMarkMs, drainedSellersWait, emptyInPack, lightAtBank, RESTOCK_MARK_SLACK_TICKS, sellerInRange, sellerLocked } from '../src/quest/sweep-travel';
import { sellerShelf } from '../../core/src/shop-index';
import { markShopItemDrained, resetDrainedShopsForTest } from '../../core/src/shop-memory';

// A drained mark ends at a time of the real clock. The clock stands still here, so a slow machine takes no tick off a wait.
beforeEach(() => { setSystemTime(new Date(1_700_000_000_000)); });
afterEach(() => { setSystemTime(); });

const ARDOUGNE_NORTH_BANK = { x: 2618, z: 3332, level: 0 };
const TINDERBOX = 590, CANDLE = 36, LIT_CANDLE = 33;

test('the light sources are the light_source_unlit objs and their product', () => {
    const items = JSON.parse(readFileSync('knowledge/items.json', 'utf8')) as { id: number; debugname: string }[];
    const id = (debugname: string) => items.find((i) => i.debugname === debugname)!.id;
    const found: Record<number, number> = {};
    for (const file of new Bun.Glob('vendor/rs-sdk/server/content/scripts/**/configs/*.obj').scanSync('.')) {
        for (const block of readFileSync(file, 'utf8').split(/^(?=\[)/m)) {
            const name = /^\[([a-z0-9_]+)\]/.exec(block)?.[1];
            const product = /^param=product,([a-z0-9_]+)\s*$/m.exec(block)?.[1];
            if (name && product && /^category=light_source_unlit\s*$/m.test(block)) found[id(product)] = id(name);
        }
    }
    expect(found).toEqual({ ...LIGHT_SOURCES });
});

test('the light plan lights an owned unlit candle with an owned tinderbox', () => {
    const need = new Map([[LIT_CANDLE, 1]]);
    expect(lightPlan(need, [], [{ id: CANDLE, count: 1 }, { id: TINDERBOX, count: 1 }])).toEqual([{ lit: LIT_CANDLE, unlit: CANDLE, count: 1 }]);
    expect(lightPlan(need, [{ id: TINDERBOX, count: 1 }], [{ id: CANDLE, count: 3 }])).toEqual([{ lit: LIT_CANDLE, unlit: CANDLE, count: 1 }]);
    // No tinderbox, a lit candle already owned, or no unlit candle: nothing to light.
    expect(lightPlan(need, [], [{ id: CANDLE, count: 1 }])).toEqual([]);
    expect(lightPlan(need, [], [{ id: LIT_CANDLE, count: 1 }, { id: CANDLE, count: 1 }, { id: TINDERBOX, count: 1 }])).toEqual([]);
    expect(lightPlan(need, [], [{ id: TINDERBOX, count: 1 }])).toEqual([]);
    // An unlit candle that the pack itself needs is not lit.
    expect(lightPlan(new Map([[LIT_CANDLE, 1], [CANDLE, 1]]), [], [{ id: CANDLE, count: 1 }, { id: TINDERBOX, count: 1 }])).toEqual([]);
});

test('with no unlit candle the gather plan takes the lit candle in the Ardougne monastery', () => {
    expect(spawnsByDistance(LIT_CANDLE, ARDOUGNE_NORTH_BANK)[0]).toEqual({ x: 2598, z: 3211, level: 0 });
    expect(questGatherPlan('ikov', [{ id: LIT_CANDLE, count: 1 }], ARDOUGNE_NORTH_BANK, () => Infinity).gathers).toEqual([{ id: LIT_CANDLE, count: 1, how: 'spawn' }]);
});

function fakeBank(inventory: { id: number; count: number; slot: number }[], bank: { id: number; count: number }[]) {
    const state = { inventory, bank: { isOpen: true, items: bank }, interface: { isOpen: true } };
    const calls: string[] = [];
    const reslot = () => inventory.forEach((it, i) => (it.slot = i));
    const s = {
        sdk: { getState: () => state },
        bot: {
            withdrawItem: async (row: { id: number }, count: number) => {
                calls.push(`withdraw ${row.id}`);
                const b = bank.find((i) => i.id === row.id)!;
                b.count -= count;
                for (let i = 0; i < count; i++) inventory.push({ id: row.id, count: 1, slot: 0 });
                reslot();
                return { success: true };
            },
            closeBank: async () => { calls.push('close'); state.bank.isOpen = false; state.interface.isOpen = false; return { success: true, message: 'Bank closed' }; },
            openBank: async () => { calls.push('open'); state.bank.isOpen = true; state.interface.isOpen = true; return { success: true }; },
            depositItem: async (row: { id: number }) => {
                calls.push(`deposit ${row.id}`);
                const n = inventory.filter((i) => i.id === row.id).length;
                for (let i = inventory.length - 1; i >= 0; i--) if (inventory[i]!.id === row.id) inventory.splice(i, 1);
                reslot();
                const b = bank.find((i) => i.id === row.id);
                if (b) b.count += n; else bank.push({ id: row.id, count: n });
                return { success: true };
            },
        },
        direct: async (a: { type: string; sourceSlot: number; targetSlot: number }) => {
            calls.push(`use ${inventory[a.sourceSlot]!.id} on ${inventory[a.targetSlot]!.id}`);
            // [opheldu,tinderbox] with the bank shut: the unlit candle becomes the lit one in its slot.
            if (!state.bank.isOpen && inventory[a.targetSlot]!.id === TINDERBOX && inventory[a.sourceSlot]!.id === CANDLE) inventory[a.sourceSlot]!.id = LIT_CANDLE;
            return { success: true };
        },
    } as unknown as Session;
    return { s, calls, state };
}

test('the sweep lights the candle with the bank shut and banks the tinderbox again', async () => {
    const inventory: { id: number; count: number; slot: number }[] = [], bank = [{ id: CANDLE, count: 1 }, { id: TINDERBOX, count: 1 }];
    const { s, calls, state } = fakeBank(inventory, bank);
    expect(await lightAtBank(s, [{ lit: LIT_CANDLE, unlit: CANDLE, count: 1 }], false)).toBeNull();
    expect(calls).toEqual([`withdraw ${TINDERBOX}`, `withdraw ${CANDLE}`, 'close', `use ${CANDLE} on ${TINDERBOX}`, 'open', `deposit ${TINDERBOX}`]);
    expect(inventory.map((i) => i.id)).toEqual([LIT_CANDLE]);
    expect(bank).toEqual([{ id: CANDLE, count: 0 }, { id: TINDERBOX, count: 1 }]);
    expect(state.bank.isOpen).toBe(true);
});

test('a tinderbox that the quest needs stays in the pack, and a full pack skips the light', async () => {
    const kept = fakeBank([], [{ id: CANDLE, count: 1 }, { id: TINDERBOX, count: 1 }]);
    expect(await lightAtBank(kept.s, [{ lit: LIT_CANDLE, unlit: CANDLE, count: 1 }], true)).toBeNull();
    expect(kept.calls).not.toContain(`deposit ${TINDERBOX}`);
    expect(kept.state.inventory.map((i) => i.id).sort()).toEqual([LIT_CANDLE, TINDERBOX]);
    const full = fakeBank(Array.from({ length: 27 }, (_, slot) => ({ id: 225, count: 1, slot })), [{ id: CANDLE, count: 1 }, { id: TINDERBOX, count: 1 }]);
    expect(await lightAtBank(full.s, [{ lit: LIT_CANDLE, unlit: CANDLE, count: 1 }], false)).toBeNull();
    expect(full.calls).toEqual([]);
});

const VIAL = 229, VIAL_OF_WATER = 227;
test('an owned vial of water fills the need for an empty vial, but not one that the quest needs itself', () => {
    const need = new Map([[VIAL, 1], [233, 1]]);
    const one = emptySteps(need, [], [{ id: VIAL_OF_WATER, count: 2 }]);
    expect(one.steps).toEqual([{ id: VIAL, from: VIAL_OF_WATER, count: 1 }]);
    expect([...one.need]).toEqual([[233, 1], [VIAL_OF_WATER, 1]]);
    expect(need.get(VIAL)).toBe(1);
    // An empty vial at hand, no vial of water, or one that the quest needs itself: nothing to empty.
    expect(emptySteps(need, [{ id: VIAL, count: 1 }], [{ id: VIAL_OF_WATER, count: 2 }]).steps).toEqual([]);
    expect(emptySteps(need, [], []).steps).toEqual([]);
    expect(emptySteps(new Map([[VIAL, 1], [VIAL_OF_WATER, 1]]), [{ id: VIAL_OF_WATER, count: 1 }], []).steps).toEqual([]);
    // Two empty vials and one spare vial of water: one is emptied, and one stays to be bought.
    const part = emptySteps(new Map([[VIAL, 2], [VIAL_OF_WATER, 1]]), [], [{ id: VIAL_OF_WATER, count: 2 }]);
    expect(part.steps).toEqual([{ id: VIAL, from: VIAL_OF_WATER, count: 1 }]);
    expect([part.need.get(VIAL), part.need.get(VIAL_OF_WATER)]).toEqual([1, 2]);
});

test('the pack step clicks Empty on the vial of water, and again after a refused click', async () => {
    const inventory = [{ id: 954, count: 1, slot: 0 }, { id: VIAL_OF_WATER, count: 1, slot: 1 }];
    const clicks: string[] = [];
    let refuse = 1, tick = 0;
    const s = {
        onTick: (cb: () => void) => { const t = setInterval(() => { tick++; cb(); }, 2); return () => clearInterval(t); },
        sdk: {
            getState: () => ({ inventory, tick }),
            sendUseItem: async (slot: number, option: number) => {
                clicks.push(`${slot}:${option}`);
                if (refuse-- <= 0) inventory[slot]!.id = VIAL;
                return { success: true };
            },
        },
    } as unknown as Session;
    expect(await emptyInPack(s, [{ id: VIAL, from: VIAL_OF_WATER, count: 1 }])).toBeNull();
    expect(clicks).toEqual(['1:4', '1:4']);
    expect(await emptyInPack(s, [{ id: VIAL, from: VIAL_OF_WATER, count: 1 }])).toBe('empty: no 227 in the pack for 229');
});

test('a floor item that the gather could not reach goes to the shops when one sells it', () => {
    const why = 'gathered 0 of 1 item 229 (spawn)';
    const plan = { gathers: [{ id: VIAL, count: 1, how: 'spawn' as const }, { id: 1978, count: 1, how: 'spawn' as const }], still: [] as { id: number; count: number }[], tools: [], coins: 0 };
    expect(shopFailedSpawns(plan, why, () => true)).toEqual({ ...plan, gathers: [plan.gathers[1]!], still: [{ id: VIAL, count: 1 }] });
    expect(shopFailedSpawns(plan, why, () => false)).toBe(plan);
    expect(shopFailedSpawns(plan, 'gathered 0 of 1 item 229 (kill)', () => true)).toBe(plan);
});

test('shopPlan consolidates single-item purchases onto a shared shop already in the order', () => {
    const arhein = { npc: 'Arhein', npcId: 563, tile: { x: 2803, z: 3430, level: 0 }, stock: 10 };
    const sigmund = { npc: 'Sigmund The Merchant', npcId: 1282, tile: { x: 2641, z: 3680, level: 0 }, stock: 10 };
    const khazard = { npc: 'Shop keeper', npcId: 526, tile: { x: 2641, z: 3171, level: 0 }, stock: 2 };
    const item = (id: number) =>
        id === 1887 ? { debugname: 'cake_tin', name: 'Cake tin', cost: 10 }
            : id === 954 ? { debugname: 'rope', name: 'Rope', cost: 18 }
            : id === 1925 ? { debugname: 'bucket_empty', name: 'Bucket', cost: 2 }
            : undefined;
    const sellers: Record<string, typeof arhein[]> = {
        cake_tin: [arhein],
        rope: [sigmund, arhein],
        bucket_empty: [khazard, arhein],
    };
    const res = shopPlan(
        [{ id: 1887, count: 1 }, { id: 954, count: 1 }, { id: 1925, count: 1 }],
        { x: 2947, z: 3368, level: 0 },
        item,
        (d) => sellers[d]?.[0] ?? null,
        (d) => sellers[d] ?? [],
    );
    expect(res.buys.map((b) => b.npc)).toEqual(['Arhein', 'Arhein', 'Arhein']);
});

test('gatherSlotRows treats in-place herb identification as zero extra slots', () => {
    const rows = gatherSlotRows(
        [
            { id: 207, count: 1, how: 'kill' },
            { id: 257, count: 1, how: 'identify' },
            { id: 99, count: 1, how: 'combine' },
        ],
        [],
        [{ id: 227, count: 1 }],
    );
    expect(rows).toEqual([{ id: 207, count: 1, how: 'kill' }]);
    const banked = gatherSlotRows(
        [{ id: 257, count: 1, how: 'identify' }],
        [],
        [{ id: 207, count: 1 }],
    );
    expect(banked).toEqual([]);
});

test('gatherSlotRows gives a dye of Aggie the slot of its ingredients', () => {
    const dyes = [{ id: 1951, count: 6, how: 'spawn' as const }, { id: 1763, count: 2, how: 'npc' as const }];
    expect(gatherSlotRows(dyes, []).map((g) => g.id)).toEqual([1951]);
    // Only the coins are at hand: the dye takes a slot.
    expect(gatherSlotRows([dyes[1]!], [], [{ id: 995, count: 10 }]).map((g) => g.id)).toEqual([1763]);
});

test('buyFromShops stops immediately when a stocked shop yields zero items and spends zero coins', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    let shopOpen = false;
    let buyCalls = 0;
    const inv: { id: number; count: number }[] = [{ id: 995, count: 5500 }];
    const shopItems = [{ id: 560, count: 293, name: 'Death rune' }];
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const add = (id: number, delta: number) => {
        const cur = inv.find((x) => x.id === id);
        if (cur) cur.count += delta;
        else inv.push({ id, count: delta });
    };
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: 1, baseLevel: 1 }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: 3012, worldZ: 3259, level: 0 },
                skills: [],
                inventory: inv,
                nearbyNpcs: [{ id: 583, npcId: 583, name: 'Betty', x: 3012, z: 3259, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: shopOpen, shopItems },
            }),
        },
        bot: {
            openShop: async () => { shopOpen = true; return { success: true }; },
            closeShop: async () => { shopOpen = false; return { success: true }; },
            buyFromShop: async (row: { id: number; count: number }, _want: number) => {
                buyCalls++;
                if (buyCalls === 1) {
                    row.count -= 30;
                    add(995, -5400);
                    add(560, 30);
                    return { success: true };
                }
                return { success: false, reason: 'insufficient_coins' };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    const world: any = {
        route: () => ({ ok: true, cost: 0, legs: [] }),
        navigationGraph: () => ({ transports: [], travel: [] }),
    };

    try {
        const err = await buyFromShops(s, world, [
            { id: 560, name: 'Death rune', count: 60, npc: 'Betty', npcId: 583, tile: { x: 3012, z: 3259, level: 0 } },
        ]);
        // The shelf still holds runes that 100 coins do not pay, so the text names the coins for the other 30 at the highest price.
        expect(err).toBe('bought 30 of 60 Death rune from 1 sellers: out of coins (100 left), missing 995:5500');
        expect(buyCalls).toBe(2);
    } finally {
        clearInterval(timer);
    }
});

test('buyFromShops skips restock waits for slow-restock runes and stops after one timed-out wait', async () => {
    const runEmptyCase = async (item: { id: number; name: string; count: number; npc: string; npcId: number }) => {
        resetDrainedShopsForTest();
        let tick = 0;
        const listeners = new Set<() => void>();
        let shopOpen = false;
        const inv: { id: number; count: number }[] = [{ id: 995, count: 5000 }];
        const shopItems = [{ id: item.id, count: 0, name: item.name }];
        // The clock moves only while the code waits for a tick, so the ticks up to the end of the mark are exact on a slow machine.
        const timer = setInterval(() => {
            if (!listeners.size) return;
            tick++;
            for (const fn of [...listeners]) fn();
        }, 1);
        const s: any = {
            tick: () => tick,
            onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
            sdk: {
                getSkill: () => ({ level: 69, baseLevel: 69 }),
                getEquipment: () => [],
                getState: () => ({
                    player: { worldX: 2595, worldZ: 3087, level: 1 },
                    skills: [],
                    inventory: inv,
                    nearbyNpcs: [{ id: item.npcId, npcId: item.npcId, name: item.npc, x: 2595, z: 3087, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                    nearbyLocs: [],
                    shop: { isOpen: shopOpen, shopItems },
                }),
            },
            bot: {
                openShop: async () => { shopOpen = true; return { success: true }; },
                closeShop: async () => { shopOpen = false; return { success: true }; },
                buyFromShop: async () => ({ success: false, reason: 'out_of_stock' }),
                openDoor: async () => ({ success: false }),
            },
        };
        const world: any = {
            route: () => ({ ok: true, cost: 0, legs: [] }),
            navigationGraph: () => ({ transports: [], travel: [] }),
        };
        try {
            const err = await buyFromShops(s, world, [
                { ...item, tile: { x: 2595, z: 3087, level: 1 } },
            ]);
            return { err, tick };
        } finally {
            clearInterval(timer);
        }
    };

    const lawRes = await runEmptyCase({ id: 563, name: 'Law rune', count: 3, npc: 'Magic Store owner', npcId: 461 });
    // The empty shelf is marked drained until the 3 missing runes restock (magic store: 300 ticks a Law rune, plus
    // RESTOCK_MARK_SLACK_TICKS), so the logged-out wait lasts until the mark ends: a rerun before it would return at once.
    expect(lawRes.err).toBe('bought 0 of 3 Law rune from 1 sellers wait_offline=910');
    expect(lawRes.tick).toBeLessThan(20);

    const vialRes = await runEmptyCase({ id: 229, name: 'Vial', count: 3, npc: 'Jatix', npcId: 587 });
    expect(vialRes.err).toBe('bought 0 of 3 Vial from 1 sellers wait_offline=310');
    expect(vialRes.tick).toBeLessThan(150);
});

test('gatherSlotRows takes no slot for a combine or identify of a held item, and a slot for each missing item (Eadgar\'s Ruse)', () => {
    // The Eadgar's Ruse pack holds a pineapple, a grimy ranarr and a vial; logs, grain and raw chickens are still missing.
    const gathers = [
        { id: 2116, count: 1, how: 'combine' as const },
        { id: 1511, count: 1, how: 'spawn' as const },
        { id: 1947, count: 10, how: 'pick' as const },
        { id: 2138, count: 5, how: 'kill' as const },
        { id: 257, count: 1, how: 'identify' as const },
        { id: 99, count: 1, how: 'combine' as const },
    ];
    const held = [{ id: 1511, count: 1 }, { id: 2114, count: 1 }, { id: 207, count: 1 }, { id: 227, count: 1 }, { id: 946, count: 1 }];
    expect(gatherSlotRows(gathers, [], [], held).map((g) => g.id)).toEqual([1511, 1947, 2138]);
    // Without the pack, the pineapple chunks take a slot.
    expect(gatherSlotRows(gathers, [], []).map((g) => g.id)).toContain(2116);
});

test('only a complete fight kit can displace meals from another quest', async () => {
    const { fullFightWithdrawal } = await import('../src/quest/sweep-plan');
    const sharks = new Map([[385, 21]]);
    const take = [{ id: 385, count: 21 }];
    expect(fullFightWithdrawal(9, sharks, take, new Map())).toBe(true);
    expect(fullFightWithdrawal(9, sharks, take, new Map([[385, 1]]))).toBe(false);
    expect(fullFightWithdrawal(9, sharks, [{ id: 385, count: 20 }], new Map())).toBe(false);
    expect(fullFightWithdrawal(9, sharks, [{ id: 379, count: 21 }], new Map())).toBe(false);
    expect(fullFightWithdrawal(9, new Map([[379, 1]]), [{ id: 379, count: 1 }], new Map())).toBe(false);
    expect(fullFightWithdrawal(1, new Map([[379, 1]]), [{ id: 379, count: 1 }], new Map())).toBe(true);
    expect(fullFightWithdrawal(0, sharks, take, new Map())).toBe(false);
    expect(fullFightWithdrawal(9, new Map(), take, new Map())).toBe(false);
});

test('sturdyFoodTrim drops every non-quest meal row for a sturdy account with no scripted fight', async () => {
    const { sturdyFoodTrim } = await import('../src/quest/sweep-plan');
    // Eadgar's Ruse on IronHaggis: the meal plan withdrew 3 salmon (329), which is not the preset's food id.
    const withdraw = [{ id: 329, count: 3 }, { id: 563, count: 3 }];
    expect(sturdyFoodTrim(withdraw, new Map(), 0, 99, 99)).toEqual([{ id: 329, count: 3 }]);
    expect(sturdyFoodTrim(withdraw, new Map([[329, 3]]), 0, 99, 99)).toEqual([]);
    expect(sturdyFoodTrim(withdraw, new Map(), 2, 99, 99)).toEqual([]);
    expect(sturdyFoodTrim(withdraw, new Map(), 0, 99, 60)).toEqual([]);
});

test('Eadgar\'s Ruse needs no law rune: its Falador Teleport runes are optional, and the script walks without them', async () => {
    const { needs, presetFor } = await import('../src/quest/sweep-plan');
    expect(needs(presetFor('eadgar'), false, 'eadgar').has(563)).toBe(false);
    const script = await Bun.file(new URL('../../../scripts/generated/quest-eadgar.ts', import.meta.url)).text();
    expect(script).toContain("if (!q.has(563)) {\n            await q.walk('to taverley'");
});

// The death-rune sellers: Betty, the Magic Store owner and Aubury. A seller marked drained is not walked to.
const DEATH_BUY = {
    id: 560, name: 'Death rune', count: 9, npc: 'Betty', npcId: 583, tile: { x: 3012, z: 3259, level: 0 },
    alts: [
        { npc: 'Magic Store owner', npcId: 461, tile: { x: 2595, z: 3087, level: 1 } },
        { npc: 'Aubury', npcId: 553, tile: { x: 3253, z: 3402, level: 0 } },
    ],
};
function deathRuneShops(stock: Record<number, number>, magic = 99) {
    let tick = 0;
    const listeners = new Set<() => void>();
    let at = { x: 3012, z: 3259, level: 0 };
    let openNpc: number | null = null;
    const opened: number[] = [];
    const inv: { id: number; count: number }[] = [{ id: 995, count: 5000 }];
    const npcAt = new Map(DEATH_BUY.alts.map((a) => [a.npcId, a.tile] as const).concat([[583, DEATH_BUY.tile]]));
    const timer = setInterval(() => { tick++; for (const fn of [...listeners]) fn(); }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: magic, baseLevel: magic }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: at.x, worldZ: at.z, level: at.level },
                skills: [],
                inventory: inv,
                nearbyNpcs: [...npcAt].filter(([, t]) => t.x === at.x && t.z === at.z).map(([id]) => ({ id, npcId: id, name: 'shop', x: at.x, z: at.z, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] })),
                nearbyLocs: [],
                shop: { isOpen: openNpc !== null, shopItems: openNpc !== null ? [{ id: 560, count: stock[openNpc] ?? 0, name: 'Death rune' }] : [] },
            }),
        },
        bot: {
            openShop: async (n: { id: number }) => { openNpc = n.id; opened.push(n.id); return { success: true }; },
            closeShop: async () => { openNpc = null; return { success: true }; },
            buyFromShop: async (_row: unknown, want: number) => {
                const have = stock[openNpc!] ?? 0;
                const n = Math.min(have, want);
                if (n <= 0) return { success: false, reason: 'out_of_stock' };
                stock[openNpc!] = have - n;
                const cur = inv.find((x) => x.id === 560);
                if (cur) cur.count += n; else inv.push({ id: 560, count: n });
                return { success: true };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    const world: any = { route: () => ({ ok: true, cost: 0, legs: [] }), navigationGraph: () => ({ transports: [], travel: [] }) };
    const goTo = (t: { x: number; z: number; level: number }) => { at = t; };
    return { s, world, opened, goTo, stop: () => clearInterval(timer), death: () => inv.find((x) => x.id === 560)?.count ?? 0 };
}

test('an extra buy with no need behind it ends at drained sellers, and the sweep goes on to the next buy', async () => {
    resetDrainedShopsForTest();
    for (const npc of [583, 461]) markShopItemDrained(npc, 560, Date.now());
    const shops = deathRuneShops({ 553: 9 });
    shops.goTo({ x: 3253, z: 3402, level: 0 });
    try {
        const extra = { ...DEATH_BUY, atLeast: 0, alts: DEATH_BUY.alts.slice(0, 1) };
        const { alts: _, ...needed } = { ...DEATH_BUY, ...DEATH_BUY.alts[1]! };
        expect(await buyFromShops(shops.s, shops.world, [extra])).toBeNull();
        expect(shops.opened).toEqual([]);
        expect(await buyFromShops(shops.s, shops.world, [extra, needed])).toBeNull();
        expect(shops.opened).toEqual([553]);
        expect(shops.death()).toBe(9);
    } finally {
        shops.stop();
        resetDrainedShopsForTest();
    }
});

test('buyFromShops walks to no seller when every death-rune seller is marked drained, and asks for the wait left', async () => {
    resetDrainedShopsForTest();
    const now = Date.now();
    for (const npc of [583, 461, 553]) markShopItemDrained(npc, 560, now);
    expect(drainedSellersWait([{ npcId: 583 }, { npcId: 461 }, { npcId: 553 }], 560, now)).toBe(1500);
    const shops = deathRuneShops({ 583: 0, 461: 0, 553: 0 });
    try {
        const err = await buyFromShops(shops.s, shops.world, [DEATH_BUY]);
        expect(err).toBe('bought 0 of 9 Death rune: all 3 sellers drained wait_offline=1500');
        expect(shops.opened).toEqual([]);
    } finally {
        shops.stop();
        resetDrainedShopsForTest();
    }
});

test('buyFromShops skips a drained death-rune seller and buys from the seller whose mark has expired', async () => {
    resetDrainedShopsForTest();
    const now = Date.now();
    markShopItemDrained(583, 560, now);
    markShopItemDrained(461, 560, now);
    // Aubury's mark is older than the cooldown: the server has had time to restock, so the walk is kept.
    markShopItemDrained(553, 560, now - 600_001);
    expect(drainedSellersWait([{ npcId: 583 }, { npcId: 461 }, { npcId: 553 }], 560, now)).toBe(0);
    const shops = deathRuneShops({ 583: 50, 461: 50, 553: 50 });
    shops.goTo(DEATH_BUY.alts[1]!.tile);
    try {
        const err = await buyFromShops(shops.s, shops.world, [DEATH_BUY]);
        expect(err).toBeNull();
        expect(shops.opened).toEqual([553]);
        expect(shops.death()).toBe(9);
    } finally {
        shops.stop();
        resetDrainedShopsForTest();
    }
});

// Live vial shelves read 0 on most visits, so Shades of Mort'ton buys no vial and fills its own.
test('Shades of Mort\'ton buys no vial of water: a banked one is withdrawn, and the script fills vials from the Mort\'ton spawns', async () => {
    const { QUEST_ALT_PACK, QUEST_FINDS } = await import('../src/quest/sweep-plan');
    const { questSweepNeeds } = await import('../src/quest/bank-needs');
    expect(QUEST_FINDS.mortton).toContain(227);
    expect(QUEST_FINDS.mortton).toContain(253);
    expect(QUEST_ALT_PACK.mortton!.some((i) => i.id === 227)).toBe(false);
    const n = questSweepNeeds('mortton', () => 99);
    expect([...n.bank, ...n.shop].some((i) => i.id === 253 || i.for === 253)).toBe(false);
    expect(QUEST_ALT_PACK.mortton).toContainEqual({ id: 592, count: 2 });
    expect([...n.bank, ...n.shop].some((i) => i.id === 227 || i.for === 227)).toBe(false);
    const script = await Bun.file(new URL('../../../scripts/generated/quest-mortton.ts', import.meta.url)).text();
    expect(script).toContain('const SINK = { id: 4063, x: 3495, z: 3288 };');
    expect(script).toContain("await q.useOnLoc(VIAL_EMPTY, sink);");
});

test("Shades of Mort'ton takes coins for the highest paste price when the bank has them", async () => {
    const { morttonExtraCoins } = await import('../src/quest/sweep-plan');
    const { shopUnitPrice } = await import('../src/market/shop-price');
    const paste = (stock: number) => shopUnitPrice(30, 950, 40, stock, 1000);
    expect([paste(1000), paste(905), paste(460)]).toEqual([28, 142, 178]);
    // Two trips of six sets at the highest price fit in the purse.
    expect(2 * 30 * paste(460)).toBeLessThan(12_000);
    // Live HaggisNew: 4,000 withdrawn of 23,508. After the stop: 5 in the pack, 3,995 withdrawn of 19,508.
    expect(morttonExtraCoins(0, 4000, 23_508)).toBe(8000);
    expect(morttonExtraCoins(5, 3995, 19_508)).toBe(8000);
    // A small bank gives what it holds, and a full purse takes nothing.
    expect(morttonExtraCoins(0, 4000, 5000)).toBe(1000);
    expect(morttonExtraCoins(0, 4000, 4000)).toBe(0);
    expect(morttonExtraCoins(15_000, 0, 9000)).toBe(0);
});

test("a resumed Mort'ton quest brews once more when it holds too few doses", async () => {
    const { morttonBrewKit, morttonBrewParts, morttonDoses } = await import('../src/quest/sweep-plan');
    const held = (rows: Record<number, number>) => (id: number) => rows[id] ?? 0;
    expect(morttonDoses(held({ 3414: 1, 3412: 1, 3410: 2 }))).toBe(9);
    // Live HaggisNew: one dose and an empty vial in the pack, unidentified tarromin and ashes in the bank.
    const pack = held({ 3414: 1, 229: 1 }), bank = held({ 203: 3, 592: 1 });
    expect(morttonBrewKit(55, pack, bank)).toEqual([{ id: 203, count: 1 }, { id: 592, count: 1 }, { id: 229, count: 1 }]);
    // One dose is enough after the temple, two before it. A missing part means no brew.
    expect(morttonBrewKit(65, pack, bank)).toEqual([]);
    expect(morttonBrewKit(55, held({ 3412: 1 }), bank)).toEqual([]);
    expect(morttonBrewKit(55, pack, held({ 203: 3 }))).toEqual([]);
    expect(morttonBrewKit(5, pack, bank)).toEqual([]);
    expect([morttonBrewParts(55, pack, held({ 203: 3 })), morttonBrewParts(55, held({ 3410: 1 }), bank)]).toEqual([[{ id: 203, count: 1 }, { id: 229, count: 1 }], []]);
});

test("a Mort'ton store trip counts the pieces that the pack holds", async () => {
    const { morttonSets } = await import('../src/quest/sweep-plan');
    // A first trip with 14 free slots, and live HaggisNew after its stop: 6 free, 5 planks, 4 bricks, 4 pastes.
    expect(morttonSets(14, 0, 0, 0)).toBe(6);
    expect(morttonSets(6, 5, 4, 4)).toBe(7);
    expect(morttonSets(28, 0, 0, 0)).toBe(8);
    expect(morttonSets(1, 0, 0, 0)).toBe(1);
    // Eight planks of the next quest are held: their slots leave room for six bricks and the paste.
    expect(morttonSets(7, 8, 0, 0)).toBe(6);
});

test('Shades of Mortton brews a serum even when the pack holds two, since only a brew sets the serum stage', async () => {
    const script = await Bun.file(new URL('../../../scripts/generated/quest-mortton.ts', import.meta.url)).text();
    // Held serums from the preset or the bank left stage 5, and Razmire turned for one tick only: "razmire kept the remains".
    expect(script).toContain('(brewed === 0 || q.cnt(3410) < 2)');
    expect(script).toMatch(/brewed\+\+;\s*\}\s*q\.milestone\(10\);/);
});

test('Troll Romance needs no law rune: its Trollheim Teleport runes are optional, and trollheimTo walks without them', async () => {
    const { needs, presetFor } = await import('../src/quest/sweep-plan');
    const need = needs(presetFor('trolllove'), false, 'trolllove');
    expect(need.has(563)).toBe(false);
    const script = await Bun.file(new URL('../../../scripts/generated/quest-trolllove.ts', import.meta.url)).text();
    expect(script).toContain("await q.walk('to death rocks'");
});

test('the bank pass plans from the status bank view unless it must open the bank', () => {
    const view = [{ id: 995, count: 60 }, { id: 1265, count: 1 }];
    expect(sweepBankView(view, false)).toEqual(view);
    // No bank observed yet: the pass walks to the bank and plans from it, as before.
    expect(sweepBankView(null, false)).toBeNull();
    expect(sweepBankView(undefined, false)).toBeNull();
    // A bare quest or a banked ghost skull deposits in any case.
    expect(sweepBankView(view, true)).toBeNull();
});

test('a bank pass with nothing to deposit, withdraw or make room for skips the bank', () => {
    // A Waterfall pass with only a spawn and an NPC to gather: 15 slots free, 1 required.
    expect(bankPassWork({ deposits: [], withdraw: [], free: 15, required: 1 })).toBeNull();
    // A deposit for pickup slots keeps the bank.
    expect(bankPassWork({ deposits: [{ id: 303, count: -1 }], withdraw: [], free: 10, required: 6 })).toBe('deposit');
    // A coin withdrawal for fares keeps the bank.
    expect(bankPassWork({ deposits: [], withdraw: [{ id: 995, count: 5 }], free: 15, required: 12 })).toBe('withdraw');
    expect(bankPassWork({ deposits: [], withdraw: [], free: 3, required: 6 })).toBe('capacity');
});

test('a deposit that only makes room for a withdrawal of the same item nets out, so the bank view skips the bank', () => {
    const salmon = 329, feather = 314, pickaxe = 1265;
    // IronKilt's gobdip rerun after a Wydin shop wait: 5 salmon deposited, 5 withdrawn, 217 ticks to Draynor Bank.
    const pack = [...Array(5).fill({ id: salmon, count: 1 }), { id: pickaxe, count: 1 }];
    const gobdip = netBankPass([{ id: salmon, count: 5 }], [{ id: salmon, count: 5 }], pack);
    expect(gobdip).toEqual({ deposits: [], withdraw: [] });
    expect(bankPassWork({ ...gobdip, free: 13, required: 9 })).toBeNull();
    // The coal rerun of elemental: 2 salmon deposited and 1 withdrawn leave 1 to deposit; the feathers stay a withdrawal.
    expect(netBankPass([{ id: salmon, count: 2 }], [{ id: salmon, count: 1 }, { id: feather, count: 4 }], pack))
        .toEqual({ deposits: [{ id: salmon, count: 1 }], withdraw: [{ id: feather, count: 4 }] });
    // More withdrawn than deposited leaves the difference to withdraw, summed over split rows of one item.
    expect(netBankPass([{ id: salmon, count: 2 }], [{ id: salmon, count: 3 }, { id: salmon, count: 1 }], pack))
        .toEqual({ deposits: [], withdraw: [{ id: salmon, count: 2 }] });
    // A deposit of all counts the pack's holding: 5 salmon against 3 withdrawn leaves 2 to deposit.
    expect(netBankPass([{ id: salmon, count: -1 }], [{ id: salmon, count: 3 }], pack))
        .toEqual({ deposits: [{ id: salmon, count: 2 }], withdraw: [] });
    // Items on one side only pass through unchanged, a deposit of all included.
    expect(netBankPass([{ id: pickaxe, count: -1 }], [{ id: salmon, count: 4 }], pack))
        .toEqual({ deposits: [{ id: pickaxe, count: -1 }], withdraw: [{ id: salmon, count: 4 }] });
});

test('the bank view decides on the netted pass and keeps the planned pass when the bank has work', () => {
    const src = readFileSync('packages/workers/src/quest/sweep.ts', 'utf8');
    const net = src.indexOf('const net = netBankPass(planDeposits, p.withdraw, pack());');
    const decide = src.indexOf('const work = bankPassWork({ deposits: net.deposits, withdraw: p.withdraw');
    expect(net).toBeGreaterThan(0);
    expect(decide).toBeGreaterThan(net);
    // The capacity check reads the netted withdrawals through inputRows().
    const netted = src.indexOf('p.withdraw = net.withdraw;');
    expect(netted).toBeGreaterThan(net);
    expect(netted).toBeLessThan(decide);
    expect(src.indexOf('if (work) p.withdraw = planned;')).toBeGreaterThan(decide);
    // A skipped bank leaves no deposit for the pass to send away from a bank.
    expect(src.indexOf('else planDeposits.length = 0;')).toBeGreaterThan(decide);
});

test('a deposit that only makes room skips the bank when the pack holds the inputs and the quest pickup slots', () => {
    const tools = [{ id: 2357, count: -1 }, { id: 1059, count: -1 }, { id: 1265, count: -1 }, { id: 1205, count: -1 }];
    // HaggisIron's Tree Gnome Village pass (L712): pack 19, 9 free, 6 input slots, 3 slots of gives: 90 tiles to a bank.
    expect(bankPassWork({ deposits: tools, withdraw: [], free: 9, required: 6, pickupSlots: 3 })).toBeNull();
    // IronKilt's pass at the same quest (L776) had 8 free: one short, so it banks.
    expect(bankPassWork({ deposits: tools, withdraw: [], free: 8, required: 6, pickupSlots: 3 })).toBe('deposit');
    // With no pickup count (a deposit of its own, or no quest folder) the deposit keeps the bank.
    expect(bankPassWork({ deposits: tools, withdraw: [], free: 20, required: 0 })).toBe('deposit');
    // A withdrawal keeps the bank.
    expect(bankPassWork({ deposits: tools, withdraw: [{ id: 329, count: 4 }], free: 20, required: 6, pickupSlots: 2 })).toBe('deposit');
    // Room for the inputs but not for the pickups still banks; the capacity check still applies with no deposits.
    expect(bankPassWork({ deposits: [], withdraw: [], free: 3, required: 6, pickupSlots: 2 })).toBe('capacity');
});

test('a quest whose inputs leave before its first give needs room for the larger of the two, not their sum', () => {
    const logs = 1511, tools = [{ id: 2357, count: -1 }, { id: 1059, count: -1 }, { id: 1265, count: -1 }];
    // Route run 50062386793 and live IronKilt and HaggisIron: Tree Gnome Village from Fight Arena with 6 free, 6 logs and
    // 3 slots of gives walked 357 plan ticks by Ardougne South Bank to the log spawn, 103 tiles away direct.
    expect(inputsLeaveFirst('tree', [{ id: logs }])).toBe(true);
    expect(bankPassWork({ deposits: tools, withdraw: [], free: 6, required: 6, pickupSlots: 3, inputsFirst: true })).toBeNull();
    expect(bankPassWork({ deposits: tools, withdraw: [], free: 6, required: 6, pickupSlots: 3 })).toBe('deposit');
    // The gives alone can need more than the inputs: 3 slots of gives and 2 logs need 3 free.
    expect(bankPassWork({ deposits: tools, withdraw: [], free: 2, required: 2, pickupSlots: 3, inputsFirst: true })).toBe('deposit');
    // An input that stays in the pack (a shop buy, food) or another quest sums the two.
    expect(inputsLeaveFirst('tree', [{ id: logs }, { id: 379 }])).toBe(false);
    expect(inputsLeaveFirst('arena', [{ id: logs }])).toBe(false);
    expect(inputsLeaveFirst('tree', [])).toBe(false);
});

test('questPickupSlots keeps the hard minimum and the gives of the quest folder', () => {
    // Tree Gnome Village gives 3 slots, Fight Arena 5, Cook's Assistant none (the minimum of 2).
    expect(questPickupSlots('tree')).toBe(3);
    expect(questPickupSlots('arena')).toBe(5);
    expect(questPickupSlots('cook')).toBe(MIN_PICKUP_SLOTS);
    // The NPCs that give 2+ items at once: their quests keep a large reserve, so the soft deposit still banks.
    expect(questPickupSlots('itwatchtower')).toBeGreaterThanOrEqual(QUEST_PICKUP_SLOTS);
    expect(questPickupSlots('mcannon')).toBeGreaterThanOrEqual(QUEST_PICKUP_SLOTS);
    expect(questPickupSlots('legends')).toBeGreaterThanOrEqual(QUEST_PICKUP_SLOTS);
    expect(questPickupSlots('mm')).toBeGreaterThanOrEqual(QUEST_PICKUP_SLOTS);
    // A sweep key whose folder is not quest_<key>.
    expect(questPickupSlots('elemental')).toBe(8);
    expect(questPickupSlots('no-such-quest')).toBeUndefined();
    // Ground pickups that no inv_add counts: hunt gives 6 slots and lists 11 slots of pickups (QUEST_PICKUPS).
    expect(questPickupSlots('hunt')).toBe(17);
    // At most the whole pack.
    expect(questPickupSlots('chompybird')).toBe(28);
});

test('the bank view gives the pickup slots only when every deposit makes room: depositPlan and the meals above the next fight', () => {
    const src = readFileSync('packages/workers/src/quest/sweep.ts', 'utf8');
    const plan = src.indexOf('const planDeposits = [...chainMeals, ...depositPlan(pack(), slots - chainMealSlots, keep, leftover, quest === \'horror\')];');
    const room = src.indexOf('const roomDeposits = planDeposits.length;');
    const cakes = src.indexOf('const extraCakes = dragonCakeDeposit(quest, pack());');
    expect(plan).toBeGreaterThan(0);
    expect(room).toBeGreaterThan(plan);
    expect(room).toBeLessThan(cakes);
    const slots = src.indexOf('const pickupSlots = planDeposits.length === roomDeposits ? questPickupSlots(quest) : undefined;');
    expect(slots).toBeGreaterThan(cakes);
    expect(src.indexOf('required: inputSlots(s, inputRows()), pickupSlots, inputsFirst: inputsLeaveFirst(quest, inputRows()) })')).toBeGreaterThan(slots);
});

test('the sweep reads the bank view before its walk and decides before any bank deposit', () => {
    const src = readFileSync('packages/workers/src/quest/sweep.ts', 'utf8');
    const view = src.indexOf('sweepBankView(s.bankView?.()');
    const walk = src.indexOf('const findBank = async');
    const decide = src.indexOf('const work = bankPassWork(');
    const deposit = src.indexOf('if (planDeposits.length && hasFastBankDirect(s))');
    expect(view).toBeGreaterThan(0);
    expect(view).toBeLessThan(walk);
    expect(decide).toBeGreaterThan(walk);
    expect(decide).toBeLessThan(deposit);
});

// A seller at the quest start (Shantay for the Tourist Trap) is the last stop unless a gather uses its item.
test('buys from a seller at the quest start run after the gathers; a gather input or a far seller runs first', async () => {
    const { buysAtStart } = await import('../src/quest/sweep-plan');
    const start = { x: 3303, z: 3112, level: 0 };
    const shantay = { x: 3304, z: 3124, level: 0 };
    const buy = (id: number, tile: { x: number; z: number; level: number }) => ({ id, count: 1, name: String(id), npcId: 1, npc: 'n', tile });
    const buys = [buy(1823, shantay), buy(1854, shantay), buy(2347, { x: 2975, z: 3368, level: 0 }), buy(1925, shantay)];
    const order = buysAtStart(buys, start, new Set([1925]), 2);
    expect(order.late.map((b) => b.id)).toEqual([1823, 1854]);
    expect(order.early.map((b) => b.id)).toEqual([2347, 1925]);
    expect(buysAtStart(buys, start, new Set(), 0).late).toEqual([]);
    expect(buysAtStart([buy(1823, { ...shantay, level: 1 })], start, new Set(), 1).late).toEqual([]);
});

test('fish-shilo-kit-on-hand reuses torch, widens Jiminua reach, and caps zombiequeen meals by owned food heal', async () => {
    const { zombiequeenLightNeeds, zombiequeenMealCap, startShopReach, buysAtStart, dropSpareMeals, mealPlan, foodShort, fightMeals } = await import('../src/quest/sweep-plan');
    const items = (...ids: number[]) => ids.map((id) => ({ id, count: 1 }));
    // Owned torch (596) + tinderbox (590) replaces lit candle (33) with torch_lit (594).
    const needTorch = zombiequeenLightNeeds(new Map([[33, 1], [954, 1]]), [], items(596, 590));
    expect([...needTorch.entries()]).toEqual([[954, 1], [594, 1]]);
    // Already-lit torch (594) also replaces 33 even with no unlit torch or tinderbox.
    expect([...zombiequeenLightNeeds(new Map([[33, 1]]), items(594), []).entries()]).toEqual([[594, 1]]);
    // Owned lit candle (33) or unlit candle (36) keeps 33.
    expect([...zombiequeenLightNeeds(new Map([[33, 1]]), items(33), items(596, 590)).entries()]).toEqual([[33, 1]]);
    expect([...zombiequeenLightNeeds(new Map([[33, 1]]), [], items(36, 596, 590)).entries()]).toEqual([[33, 1]]);
    // Jiminua (43 tiles from Trufitus) is within junglepotion's start shop reach (50).
    expect(startShopReach('junglepotion')).toBe(50);
    expect(startShopReach('desertrescue')).toBe(20);
    const trufitus = { x: 2810, z: 3086, level: 0 };
    const jiminua = { x: 2767, z: 3122, level: 0 };
    const buy = (id: number) => ({ id, count: 1, name: String(id), npcId: 560, npc: 'Jiminua', tile: jiminua });
    expect(buysAtStart([buy(952), buy(1755)], trufitus, new Set(), 1, startShopReach('junglepotion')).late.map((b) => b.id)).toEqual([952, 1755]);
    // At 99 HP (need 40 heal, fightMeals = 4, and 2 spare meals that the account owns):
    expect(zombiequeenMealCap(99)).toBe(10);
    expect(zombiequeenMealCap(99, [], [{ id: 329, count: 24 }])).toBe(7);
    expect(zombiequeenMealCap(99, [], [{ id: 329, count: 5 }])).toBe(5);
    // A low account takes four spare meals, not two: 64 Hitpoints of heal are 8 salmon.
    expect(zombiequeenMealCap(50, [], [{ id: 329, count: 24 }])).toBe(12);
    expect(zombiequeenMealCap(99, [], [{ id: 385, count: 14 }])).toBe(6);
    expect(zombiequeenMealCap(99, [], [{ id: 385, count: 1 }, { id: 329, count: 24 }])).toBe(6);
    expect(zombiequeenMealCap(99, [], [{ id: 2309, count: 2 }])).toBe(10);
    expect(zombiequeenMealCap(99, [], [{ id: 2309, count: 10 }])).toBe(10);
    const food = new Map([[385, 14]]);
    dropSpareMeals(food, 'zombiequeen', 99, [], [{ id: 329, count: 24 }]);
    expect(food.get(385)).toBe(7);
    const twoMeals = new Map([[385, 14], [2309, 10]]);
    dropSpareMeals(twoMeals, 'zombiequeen', 99, [], [{ id: 329, count: 24 }]);
    // Two meal entries capped at 6 each ask mealPlan for 12 salmon.
    expect(twoMeals.get(385)).toBe(6);
    expect(twoMeals.get(2309)).toBe(6);

    // Mixed weaker pack food + stronger bank food: 4 bread (16 heal) + 3 salmon (27 heal) = 43 >= 40, and 2 spare salmon.
    const mixedFood = new Map([[385, 14]]);
    const mixedPack = [{ id: 2309, count: 4 }];
    const mixedBank = [{ id: 329, count: 24 }];
    expect(zombiequeenMealCap(99, mixedPack, mixedBank, mixedFood)).toBe(9);
    dropSpareMeals(mixedFood, 'zombiequeen', 99, mixedPack, mixedBank);
    expect(mixedFood.get(385)).toBe(9);
    expect(mealPlan(mixedFood, mixedPack, mixedBank)).toEqual([{ id: 329, count: 5 }]);

    // fullFightWithdrawal replaces weak pack food when the bank holds the requested meal type.
    const troutFood = new Map([[333, 14]]);
    expect(zombiequeenMealCap(99, [{ id: 2309, count: 5 }], [{ id: 333, count: 10 }], troutFood)).toBe(8);
    const sharkFood = new Map([[385, 14]]);
    expect(zombiequeenMealCap(99, [{ id: 2309, count: 5 }], [{ id: 385, count: 10 }], sharkFood)).toBe(6);

    // Entry check (bank=[]): 4 bread does not satisfy cap (10); 5 salmon satisfies the cap, which asks for no meal that the account lacks.
    const entryBread = new Map([[385, 14]]);
    dropSpareMeals(entryBread, 'zombiequeen', 99, [{ id: 2309, count: 4 }], []);
    expect(entryBread.get(385)).toBe(10);
    expect(foodShort(entryBread, [{ id: 2309, count: 4 }])).toBe(true);
    const entrySalmon = new Map([[385, 14]]);
    dropSpareMeals(entrySalmon, 'zombiequeen', 99, [{ id: 329, count: 5 }], []);
    expect(entrySalmon.get(385)).toBe(5);
    expect(foodShort(entrySalmon, [{ id: 329, count: 5 }])).toBe(false);
    expect(fightMeals('zombiequeen', 99)).toBe(4);

    // Quest-reserved edible item in need is excluded from usable meal healing.
    const needBread = new Map([[2309, 1]]);
    const reservedFood = new Map([[385, 14]]);
    expect(zombiequeenMealCap(99, mixedPack, mixedBank, reservedFood, needBread)).toBe(9);
    dropSpareMeals(reservedFood, 'zombiequeen', 99, mixedPack, mixedBank, needBread);
    expect(mealPlan(reservedFood, mixedPack, mixedBank, [], needBread)).toEqual([{ id: 329, count: 6 }]);

    // Retry / stale-view restoration: re-applying from raw counts raises cap from 6 (sharks) back to 9 or 10.
    const raw = new Map([[385, 14]]);
    const retryFood = new Map(raw);
    dropSpareMeals(retryFood, 'zombiequeen', 99, [], [{ id: 385, count: 10 }]);
    expect(retryFood.get(385)).toBe(6);
    for (const [id, count] of raw) retryFood.set(id, count);
    dropSpareMeals(retryFood, 'zombiequeen', 99, mixedPack, mixedBank);
    expect(retryFood.get(385)).toBe(9);
    for (const [id, count] of raw) retryFood.set(id, count);
    dropSpareMeals(retryFood, 'zombiequeen', 99, [{ id: 2309, count: 4 }], []);
    expect(retryFood.get(385)).toBe(10);
});

test('a late buy that a gather replan already bought is not bought again', async () => {
    const { lessBought } = await import('../src/quest/sweep-plan');
    const shantay = { x: 3304, z: 3124, level: 0 };
    const buy = (id: number, count: number) => ({ id, count, name: String(id), npcId: 1, npc: 'n', tile: shantay });
    const late = [buy(1823, 3), buy(1854, 1), buy(1833, 1)];
    // The replan bought all 3 waterskins and an item that is not a late buy: the late pass buys the other two.
    expect(lessBought(late, [{ id: 1823, count: 3 }, { id: 1925, count: 1 }]).map((b) => [b.id, b.count])).toEqual([[1854, 1], [1833, 1]]);
    // A part buy leaves the rest.
    expect(lessBought(late, [{ id: 1823, count: 1 }]).map((b) => [b.id, b.count])).toEqual([[1823, 2], [1854, 1], [1833, 1]]);
    expect(lessBought(late, [])).toEqual(late);
});

test('buyFromShops asks for the drained wait when the only unmarked seller is one the account cannot use', async () => {
    resetDrainedShopsForTest();
    const now = Date.now();
    markShopItemDrained(583, 560, now);
    markShopItemDrained(553, 560, now);
    // The Magic Store owner has no mark, but Magic 50 is refused at the Magic Guild door (Magic 66).
    const shops = deathRuneShops({ 583: 0, 461: 50, 553: 0 }, 50);
    try {
        const err = await buyFromShops(shops.s, shops.world, [DEATH_BUY]);
        expect(err).toBe('bought 0 of 9 Death rune: all 2 sellers drained wait_offline=1500');
        expect(shops.opened).toEqual([]);
    } finally {
        shops.stop();
        resetDrainedShopsForTest();
    }
});

// Live IronKilt plan-16-dig-site: Jatix sold out of vials, the vial buy went back on the tour for Obli in Shilo Village,
// and with Obli and Jiminua out of reach the stage failed "no seller within 800 tiles". The requeued buy keeps Jatix.
test('a requeued buy keeps the near seller that ran out and asks for the restock wait, not a walk out of reach', async () => {
    resetDrainedShopsForTest();
    const jatix = { x: 2899, z: 3427, level: 0 };
    const stock: Record<number, number> = { 229: 0, 233: 3 };
    let tick = 0, open = false;
    const listeners = new Set<() => void>();
    const inv: { id: number; count: number }[] = [{ id: 995, count: 949 }];
    const timer = setInterval(() => { tick++; for (const fn of [...listeners]) fn(); }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: 1, baseLevel: 1 }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: jatix.x, worldZ: jatix.z, level: 0 },
                skills: [],
                inventory: inv,
                nearbyNpcs: [{ id: 587, npcId: 587, name: 'Jatix', x: jatix.x, z: jatix.z, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: open, shopItems: open ? [{ id: 229, count: stock[229], name: 'Vial' }, { id: 233, count: stock[233], name: 'Pestle and mortar' }] : [] },
            }),
        },
        bot: {
            openShop: async () => { open = true; return { success: true }; },
            closeShop: async () => { open = false; return { success: true }; },
            buyFromShop: async (row: { id: number }, want: number) => {
                const n = Math.min(stock[row.id] ?? 0, want);
                if (n <= 0) return { success: false, reason: 'out_of_stock' };
                stock[row.id]! -= n;
                inv.push({ id: row.id, count: n });
                return { success: true };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    const world: any = { route: () => ({ ok: true, cost: 0, legs: [] }), navigationGraph: () => ({ transports: [], travel: [] }) };
    try {
        const err = await buyFromShops(s, world, [
            { id: 229, name: 'Vial', count: 1, npc: 'Jatix', npcId: 587, tile: jatix, alts: [
                { npc: 'Obli', npcId: 601, tile: { x: 2824, z: 2959, level: 0 } },
                { npc: 'Jiminua', npcId: 560, tile: { x: 2767, z: 3122, level: 0 } },
            ] },
            { id: 233, name: 'Pestle and mortar', count: 1, npc: 'Jatix', npcId: 587, tile: jatix },
        ]);
        // Jatix restocks a vial each 100 ticks (taverly.inv): the mark ends 10 ticks after that restock.
        expect(err).toBe('bought 0 of 1 Vial: all 1 sellers drained wait_offline=110');
        expect(inv.find(x => x.id === 233)?.count).toBe(1);
    } finally {
        clearInterval(timer);
        resetDrainedShopsForTest();
    }
});

test('QUEST_SPARE_COINS names the coins beside the plan', () => {
    expect(spareCoins({})).toBe(0);
    expect(spareCoins({ QUEST_SPARE_COINS: '60' })).toBe(60);
    expect(() => spareCoins({ QUEST_SPARE_COINS: '-60' })).toThrow(/QUEST_SPARE_COINS/);
});

test('a sweep carry takes a later quest\'s spawn item only when it is near, unowned and leaves the quest its pickup room', () => {
    const GLOVES = 1059, RUNES = 557;
    const none = () => 0;
    expect(sweepCarry({ QUEST_SWEEP_CARRY: `${GLOVES}:1,${RUNES}:2` })).toEqual([{ id: GLOVES, count: 1 }, { id: RUNES, count: 2 }]);
    expect(sweepCarry({})).toEqual([]);
    expect(() => sweepCarry({ QUEST_SWEEP_CARRY: '1059' })).toThrow(/QUEST_SWEEP_CARRY/);
    const carry = [{ id: GLOVES, count: 1 }];
    // The Waterfall gathers end at the earth rune spawn: the Edgeville gloves are the first spawn gatherItems walks to.
    const runes = { x: 3195, z: 3515, level: 0 };
    expect(spawnsByDistance(GLOVES, runes)[0]).toEqual({ x: 3097, z: 3486, level: 0 });
    expect(carryGathers(carry, none, runes, 14)).toEqual({ gathers: [{ id: GLOVES, count: 1, how: 'spawn' }], skipped: [] });
    // From Ned's tile the nearest gloves are in the Lumbridge swamp, 134 tiles away: no carry.
    expect(carryGathers(carry, none, { x: 3100, z: 3258, level: 0 }, 14)).toEqual({ gathers: [], skipped: [{ id: GLOVES, why: 'nearest spawn 134 tiles away' }] });
    // Owned in the pack, bank or worn: no carry.
    expect(carryGathers(carry, (id) => (id === GLOVES ? 1 : 0), runes, 14).gathers).toEqual([]);
    // The quest keeps QUEST_PICKUP_SLOTS free.
    expect(carryGathers(carry, none, runes, QUEST_PICKUP_SLOTS).skipped).toEqual([{ id: GLOVES, why: 'pack room 0' }]);
    expect(carryGathers(carry, none, runes, QUEST_PICKUP_SLOTS + 1).gathers).toHaveLength(1);
    // Imp Catcher from the Ardougne north bank (plan-stages.ts imp-catcher): two knives tie on the straight line, so the
    // row names the Musa Point one, which the boat route to the Wizards' Tower passes.
    const bank = { x: 2617, z: 3332, level: 0 }, tower = { x: 3104, z: 3163, level: 0 };
    const knife = sweepCarry({ QUEST_SWEEP_CARRY: '946:1@2903/3148' });
    expect(knife).toEqual([{ id: 946, count: 1, at: { x: 2903, z: 3148, level: 0 } }]);
    expect(carryGathers(knife, none, bank, 24, undefined, undefined, tower).gathers).toEqual([{ id: 946, count: 1, how: 'spawn' }]);
    expect(carryGathers(knife, (id) => (id === 946 ? 1 : 0), bank, 24, undefined, undefined, tower).gathers).toEqual([]);
    // From the Falador bank the tile is off the way, and with no known start it is never taken.
    expect(carryGathers(knife, none, { x: 2945, z: 3368, level: 0 }, 24, undefined, undefined, tower).skipped).toEqual([{ id: 946, why: '2903,3148 adds 216 tiles' }]);
    expect(carryGathers(knife, none, bank, 24).gathers).toEqual([]);
    expect(CARRY_REACH).toBeGreaterThanOrEqual(98);
});

test('a live stage stands at an empty shelf only for a restock due within the price of a relog', async () => {
    const { shelfWaits, shelfWaitTicks, LIVE_SHELF_WAITS } = await import('../src/quest/sweep-travel');
    const live = { timed: true, hasNextSeller: false, slowRune: false, want: 1 };
    // Relog price 9 ticks (relog-cost.ts: penalty 6 + login 3). Every restock within it: stand each time.
    expect(shelfWaits({ ...live, restockTicks: 1 })).toBe(LIVE_SHELF_WAITS);
    expect(shelfWaits({ ...live, restockTicks: 9 })).toBe(LIVE_SHELF_WAITS);
    // The first restock on average within it ((17 + 1) / 2 = 9): one stand; the next restock is 17 ticks away.
    expect(shelfWaits({ ...live, restockTicks: 17 })).toBe(1);
    // Jatix's vial (100 ticks), the Ardougne gem stall's ruby (60,000), no known restock: no stand.
    expect(shelfWaits({ ...live, restockTicks: 18 })).toBe(0);
    expect(shelfWaits({ ...live, restockTicks: 100 })).toBe(0);
    expect(shelfWaits({ ...live, restockTicks: 60_000 })).toBe(0);
    expect(shelfWaits({ ...live, restockTicks: null })).toBe(0);
    expect(shelfWaits({ ...live, want: 2, restockTicks: 5 })).toBe(0);
    expect(shelfWaits({ ...live, hasNextSeller: true, restockTicks: 5 })).toBe(0);
    expect(shelfWaits({ ...live, slowRune: true, restockTicks: 5 })).toBe(0);
    // Practice has no board clock: it waits for every unit.
    expect(shelfWaits({ ...live, timed: false, want: 3, restockTicks: 100 })).toBe(6);
    expect(shelfWaitTicks(5)).toBe(7);
    expect(shelfWaitTicks(100)).toBe(102);
    expect(shelfWaitTicks(800)).toBe(110);
    expect(shelfWaitTicks(null)).toBe(110);
});

// A live shop that opens with an empty shelf of `id`; the shelf restocks one unit `restockIn` ticks after the open.
function liveEmptyShelf(id: number, npcId: number, tile: { x: number; z: number; level: number }, restockIn: number) {
    const stock: Record<number, number> = { [id]: 0 };
    let tick = 0, open = false, restockAt = -1, openedAt = -1, buys = 0;
    const listeners = new Set<() => void>();
    const inv: { id: number; count: number }[] = [{ id: 995, count: 949 }];
    const timer = setInterval(() => { if (!listeners.size) return; tick++; if (tick === restockAt) stock[id] = 1; for (const fn of [...listeners]) fn(); }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: 1, baseLevel: 1 }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: tile.x, worldZ: tile.z, level: 0 },
                skills: [],
                inventory: inv,
                nearbyNpcs: [{ id: npcId, npcId, name: 'Shopkeeper', x: tile.x, z: tile.z, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: open, shopItems: open ? [{ id, count: stock[id], name: 'Item' }] : [] },
            }),
        },
        bot: {
            openShop: async () => { open = true; openedAt = tick; restockAt = tick + restockIn; return { success: true }; },
            closeShop: async () => { open = false; return { success: true }; },
            buyFromShop: async (row: { id: number }, want: number) => {
                buys++;
                const n = Math.min(stock[row.id] ?? 0, want);
                if (n <= 0) return { success: false, reason: 'out_of_stock' };
                stock[row.id]! -= n;
                inv.push({ id: row.id, count: n });
                return { success: true };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    const world: any = { route: () => ({ ok: true, cost: 0, legs: [] }), navigationGraph: () => ({ transports: [], travel: [] }) };
    return { s, world, inv, ticksSinceOpen: () => tick - openedAt, buys: () => buys, stop: () => clearInterval(timer) };
}

async function asLiveStage<T>(run: () => Promise<T>): Promise<T> {
    resetDrainedShopsForTest();
    const saved = process.env.IRONMAN_LIVE_STAGE;
    process.env.IRONMAN_LIVE_STAGE = '1';
    try {
        return await run();
    } finally {
        if (saved === undefined) delete process.env.IRONMAN_LIVE_STAGE; else process.env.IRONMAN_LIVE_STAGE = saved;
        resetDrainedShopsForTest();
    }
}

// Live HaggisIron plan-16-dig-site stood 111 and then 199 ticks at Jatix's empty vial shelf and bought none.
test('a live buy at an empty shelf that restocks after the relog break-even waits logged out at once', async () => {
    const jatix = { x: 2899, z: 3427, level: 0 };
    expect(sellerShelf(587, 'vial_empty')).toEqual({ stock: 800, restockTicks: 100 });
    // The vial restocks 30 ticks after the open: the bot does not stand for it.
    const shop = liveEmptyShelf(229, 587, jatix, 30);
    try {
        const err = await asLiveStage(() => buyFromShops(shop.s, shop.world, [{ id: 229, name: 'Vial', count: 1, npc: 'Jatix', npcId: 587, tile: jatix }]));
        expect(err).toBe('bought 0 of 1 Vial from 1 sellers wait_offline=110');
        expect(shop.ticksSinceOpen()).toBeLessThanOrEqual(1);
        expect(shop.buys()).toBe(0);
        expect(shop.inv.find(x => x.id === 229)).toBeUndefined();
    } finally {
        shop.stop();
    }
});

test('a live buy at an empty shelf that restocks within the relog break-even stands and buys the unit', async () => {
    const rommik = { x: 2946, z: 3205, level: 0 };
    expect(sellerShelf(585, 'thread')).toEqual({ stock: 100, restockTicks: 5 });
    const shop = liveEmptyShelf(1734, 585, rommik, 4);
    try {
        const err = await asLiveStage(() => buyFromShops(shop.s, shop.world, [{ id: 1734, name: 'Thread', count: 1, npc: 'Rommik', npcId: 585, tile: rommik }]));
        expect(err).toBeNull();
        expect(shop.inv.find(x => x.id === 1734)?.count).toBe(1);
        expect(shop.ticksSinceOpen()).toBeGreaterThanOrEqual(4);
        expect(shop.ticksSinceOpen()).toBeLessThan(20);
    } finally {
        shop.stop();
    }
});

test('a drained shelf is marked until the missing units restock, not the 600 s default', () => {
    const wydin = sellerShelf(557, 'redberries');
    expect(wydin).toEqual({ stock: 1, restockTicks: 100 });
    // Live HaggisIron plan-12 held 1 of 3 redberries: the shelf keeps 1, so the rerun comes back after one restock.
    expect(drainedMarkMs(wydin, 2)).toBe((100 + RESTOCK_MARK_SLACK_TICKS) * 400);
    expect(drainedMarkMs({ stock: 3, restockTicks: 100 }, 2)).toBe((200 + RESTOCK_MARK_SLACK_TICKS) * 400);
    expect(drainedMarkMs({ stock: 5, restockTicks: 3000 }, 5)).toBe(600_000);
    expect(drainedMarkMs(null, 2)).toBe(600_000);
    expect(drainedMarkMs({ stock: 1, restockTicks: null }, 1)).toBe(600_000);
});

const JATIX = { x: 2899, z: 3427, level: 0 };
const JIMINUA = { x: 2767, z: 3122, level: 0 };
const OBLI = { x: 2824, z: 2959, level: 0 };
// A Jatix shop whose vial shelf stays at 0 (a bot farm buys each restock). onOpen runs at each open with its count.
function campedJatix(onOpen: (opens: number) => void = () => {}) {
    const stock: Record<number, number> = { 229: 0, 233: 3 };
    let tick = 0, open = false, opens = 0;
    const listeners = new Set<() => void>();
    const inv: { id: number; count: number }[] = [{ id: 995, count: 949 }];
    const timer = setInterval(() => { tick++; for (const fn of [...listeners]) fn(); }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: 1, baseLevel: 1 }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: JATIX.x, worldZ: JATIX.z, level: 0 },
                skills: [],
                inventory: inv,
                nearbyNpcs: [{ id: 587, npcId: 587, name: 'Jatix', x: JATIX.x, z: JATIX.z, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: open, shopItems: open ? [{ id: 229, count: stock[229], name: 'Vial' }, { id: 233, count: stock[233], name: 'Pestle and mortar' }] : [] },
            }),
        },
        bot: {
            openShop: async () => { open = true; onOpen(++opens); return { success: true }; },
            closeShop: async () => { open = false; return { success: true }; },
            buyFromShop: async (row: { id: number }, want: number) => {
                const n = Math.min(stock[row.id] ?? 0, want);
                if (n <= 0) return { success: false, reason: 'out_of_stock' };
                stock[row.id]! -= n;
                inv.push({ id: row.id, count: n });
                return { success: true };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    // The walk reaches Jatix's own tile only; every walk target is recorded.
    const routed: { x: number; z: number }[] = [];
    const world: any = {
        route: (_from: unknown, to: { x: number; z: number }) => {
            routed.push({ x: to.x, z: to.z });
            return to.x === JATIX.x && to.z === JATIX.z ? { ok: true, cost: 0, legs: [] } : { ok: false, reason: 'no_route' };
        },
        navigationGraph: () => ({ transports: [], travel: [] }),
    };
    return { s, world, inv, routed, stop: () => clearInterval(timer) };
}

// Live HaggisIron plan-16-dig-site: the 110-tick vial mark (44 s at 400 ms a tick) ended during the 110-tick live shelf
// wait at Jatix. The requeued buy skipped Jatix as read empty, found Obli and Jiminua out of reach, and failed "shop walk
// to Obli at 2824,2959 and 2 more failed: no seller within 800 tiles" with no logged-out wait.
test('a live requeued buy whose near seller read empty and whose mark ended asks for a restock wait, not a hard failure', async () => {
    resetDrainedShopsForTest();
    const saved = process.env.IRONMAN_LIVE_STAGE;
    process.env.IRONMAN_LIVE_STAGE = '1';
    // The second open (the pestle buy) comes after the shelf wait: the vial mark has ended by then.
    const shop = campedJatix((opens) => { if (opens === 2) markShopItemDrained(587, 229, Date.now() - 600_001); });
    try {
        const err = await buyFromShops(shop.s, shop.world, [
            { id: 229, name: 'Vial', count: 1, npc: 'Jatix', npcId: 587, tile: JATIX, alts: [
                { npc: 'Obli', npcId: 516, tile: OBLI },
                { npc: 'Jiminua', npcId: 560, tile: JIMINUA },
            ] },
            { id: 233, name: 'Pestle and mortar', count: 1, npc: 'Jatix', npcId: 587, tile: JATIX },
        ], false, undefined, undefined, undefined, () => false);
        expect(err).toBe('bought 0 of 1 Vial: all 1 sellers drained wait_offline=110');
        expect(shop.inv.find(x => x.id === 233)?.count).toBe(1);
    } finally {
        shop.stop();
        if (saved === undefined) delete process.env.IRONMAN_LIVE_STAGE; else process.env.IRONMAN_LIVE_STAGE = saved;
        resetDrainedShopsForTest();
    }
});

test('a seller with no route takes no part in the wait for the restock of the empty ones', async () => {
    resetDrainedShopsForTest();
    const shop = campedJatix();
    try {
        markShopItemDrained(587, 229, Date.now() + 60_000);
        const near = { x: JATIX.x + 4, z: JATIX.z + 300, level: 0 };
        const err = await buyFromShops(shop.s, shop.world, [
            { id: 229, name: 'Vial', count: 1, npc: 'Quartermaster', npcId: 1208, tile: near, alts: [{ npc: 'Jatix', npcId: 587, tile: JATIX }] },
        ], false, undefined, undefined, undefined, () => false);
        expect(shop.routed).toContainEqual({ x: near.x, z: near.z });
        expect(err).toMatch(/^bought 0 of 1 Vial: all 1 sellers drained wait_offline=\d+$/);
    } finally {
        shop.stop();
        resetDrainedShopsForTest();
    }
});

test('a buy whose sellers in reach are all camped sails to the Karamja seller', async () => {
    const { campedForBuy, karamjaSellersOpen, sellerInRange } = await import('../src/quest/sweep-travel');
    const sellers = [{ npcId: 587, tile: JATIX }, { npcId: 560, tile: JIMINUA }];
    const digSite = { x: 3360, z: 3402, level: 0 };
    expect(sellerInRange(JATIX, JIMINUA, digSite)).toBe(false);
    expect(sellerInRange(JATIX, JIMINUA, digSite, true)).toBe(true);
    // Miscellania stays out of reach: its boat needs The Fremennik Trials.
    expect(sellerInRange({ x: 2650, z: 3680, level: 0 }, { x: 2516, z: 3864, level: 0 }, undefined, true)).toBe(false);
    expect(karamjaSellersOpen(sellers, JATIX, digSite, (id) => id === 587)).toBe(true);
    expect(karamjaSellersOpen(sellers, JATIX, digSite, () => false)).toBe(false);
    expect(karamjaSellersOpen(sellers, JATIX, digSite, () => true)).toBe(false);
    // One wait gave no unit: the shelf that was seen short counts as camped, and the first try still waits.
    const seenShort = (id: number) => id === 587, free = () => false;
    expect(karamjaSellersOpen(sellers, JATIX, digSite, campedForBuy({ camped: free, dry: true, seenShort }))).toBe(true);
    expect(karamjaSellersOpen(sellers, JATIX, digSite, campedForBuy({ camped: free, dry: false, seenShort }))).toBe(false);
    expect(karamjaSellersOpen([sellers[1]!], JATIX, digSite, () => false)).toBe(false);

    resetDrainedShopsForTest();
    const shop = campedJatix();
    try {
        const camped = (npcId: number) => npcId === 587;
        const err = await buyFromShops(shop.s, shop.world, [
            { id: 229, name: 'Vial', count: 1, npc: 'Jatix', npcId: 587, tile: JATIX, alts: [{ npc: 'Jiminua', npcId: 560, tile: JIMINUA }] },
        ], false, undefined, undefined, digSite, camped);
        // The fake world has no route to Karamja, so the walk to Jiminua fails after the sweep chose it.
        expect(shop.routed).toContainEqual({ x: JIMINUA.x, z: JIMINUA.z });
        expect(err).toBe('bought 0 of 1 Vial from 1 sellers');
    } finally {
        shop.stop();
        resetDrainedShopsForTest();
    }
});

// Live HaggisIron plan-16-dig-site: the camped-shelf buy chose Jiminua, and the live walk plan hit its 2 s limit
// ("route-service timeout (2002 ms)"). The buy then tried Obli, whose walk timed out too, and the stage failed "bought 0
// of 1 Vial from 1 sellers": no route-service text, so the runner planned no leg offline and gave up.
test('a seller walk that hits the live route-plan limit ends the short buy with that timeout and its own leg', async () => {
    const { coldTripScope } = await import('../../core/src/route-plan');
    resetDrainedShopsForTest();
    const shop = campedJatix();
    const leg = (key: string) => ({ key, prepare: async () => 'ok' as const });
    shop.world.route = (_from: unknown, to: { x: number; z: number }) => {
        shop.routed.push({ x: to.x, z: to.z });
        if (to.x === JATIX.x && to.z === JATIX.z) return { ok: true, cost: 0, legs: [] };
        coldTripScope.getStore()!.trip = leg(`${to.x},${to.z}`) as any;
        return { ok: false, reason: 'timeout', detail: 'route-service timeout (2002 ms)' };
    };
    const scope: { trip?: any } = {};
    try {
        const err = await coldTripScope.run(scope, () => buyFromShops(shop.s, shop.world, [
            { id: 229, name: 'Vial', count: 1, npc: 'Jatix', npcId: 587, tile: JATIX, alts: [
                { npc: 'Jiminua', npcId: 560, tile: JIMINUA },
                { npc: 'Obli', npcId: 516, tile: OBLI },
            ] },
        ], false, undefined, undefined, { x: 3360, z: 3402, level: 0 }, (npcId: number) => npcId === 587));
        expect(err).toMatch(/^shop walk to Jiminua at 2767,3122 failed: route-service timeout \(\d+ ms\)$/);
        expect(scope.trip?.key).toBe(`${JIMINUA.x},${JIMINUA.z}`);
    } finally {
        shop.stop();
        resetDrainedShopsForTest();
    }
});

// Live IronKilt plan-70: the Magic Guild door left the bot outside, then Betty and Aubury read 0 death, and the buy ended
// "bought 0 of 22 Death rune from 2 sellers wait_offline=150" with the guild not tried again.
test('a seller whose walk failed is tried once more before the buy ends with a logged-out wait', async () => {
    resetDrainedShopsForTest();
    const shops = deathRuneShops({ 583: 50, 461: 0, 553: 0 });
    shops.goTo(DEATH_BUY.alts[1]!.tile);
    // Every route to Betty fails until a walk toward the Magic Guild has started: the first Betty walk fails whole.
    let guildTried = false;
    const tries: string[] = [];
    shops.world.route = (_from: unknown, to: { x: number; z: number; level: number }) => {
        if (to.x < 2700) guildTried = true;
        const betty = to.x === DEATH_BUY.tile.x && to.z === DEATH_BUY.tile.z;
        if (betty) tries.push(guildTried ? 'ok' : 'fail');
        if (betty && !guildTried) return { ok: false, reason: 'no-route', detail: 'test: no route' };
        shops.goTo(to);
        return { ok: true, cost: 0, legs: [] };
    };
    try {
        const err = await buyFromShops(shops.s, shops.world, [DEATH_BUY], false, undefined, undefined, undefined, () => false, () => false);
        expect(tries[0]).toBe('fail');
        expect(tries.at(-1)).toBe('ok');
        expect(err).toBeNull();
        expect(shops.opened).toEqual([553, 583]);
        expect(shops.death()).toBe(9);
    } finally {
        shops.stop();
        resetDrainedShopsForTest();
    }
});

test('inDimintheisEstate gates Varrock East Bank and north fence through guidorgatelclosed (2050)', () => {
    expect(VARROCK_EAST_GATE).toEqual({ id: 2050, x: 3264, z: 3405 });
    expect(inDimintheisEstate({ x: 3280, z: 3403, level: 0 })).toBe(true);
    expect(inDimintheisEstate({ x: 3264, z: 3405, level: 0 })).toBe(true);
    expect(inDimintheisEstate({ x: 3263, z: 3405, level: 0 })).toBe(false);
    expect(inDimintheisEstate({ x: 3252, z: 3420, level: 0 })).toBe(false);
    expect(inDimintheisEstate({ x: 3280, z: 3408, level: 0 })).toBe(false);
    expect(inDimintheisEstate({ x: 3269, z: 3167, level: 0 })).toBe(false);
    expect(inDimintheisEstate({ x: 3280, z: 3403, level: 1 })).toBe(false);
});

test('Tai Bwo Wannai Trio takes no rune that the account lacks: the bow, the staff of fire and the tinderbox stand in', async () => {
    const { withTbwtMonkeyKit } = await import('../src/quest/sweep-plan');
    const item = (rows: [number, number][]) => rows.map(([id, count]) => ({ id, count }));
    const base = new Map<number, number>([[233, 1], [554, 31], [561, 1], [556, 18], [558, 9]]);
    const kit = (stock: [number, number][], worn: [number, number][] = [], ranged = 99, from = base) =>
        [...withTbwtMonkeyKit(from, item(stock), item(worn), ranged)].sort((a, b) => a[0] - b[0]);

    // Hosted run 51725882558 seed 8: 16 fire runes beside a staff of fire, a shortbow and 368 iron arrows. The kit asked for
    // 15 more fire runes on Karamja, where no shop sells one.
    const seed8: [number, number][] = [[554, 16], [556, 33], [558, 14], [1387, 1], [841, 1], [884, 368]];
    expect(kit(seed8)).toEqual([[233, 1], [841, 1], [884, 15], [1387, 1]]);
    // A nature rune heats the bones with the staff.
    expect(kit([...seed8, [561, 3]])).toEqual([[233, 1], [561, 1], [841, 1], [884, 15], [1387, 1]]);
    // What the account wears is not asked of the bank again, on this bank pass and on the next one.
    const armed = withTbwtMonkeyKit(base, item(seed8), [], 99);
    expect(kit([[884, 353]], [[1387, 1], [841, 1], [884, 15]], 99, armed)).toEqual([[233, 1]]);
    expect(kit([[884, 353]], [[841, 1], [884, 9]])).toEqual([[233, 1], [884, 6]]);

    // No bow, too few arrows or a low Ranged level: 12 Fire Strikes, and the staff gives their fire runes.
    const strikes: [number, number][] = [[233, 1], [556, 24], [558, 12], [1387, 1]];
    expect(kit([[558, 14], [556, 156], [554, 79], [1387, 1]])).toEqual(strikes);
    expect(kit([[558, 14], [556, 156], [1387, 1], [841, 1], [884, 5]])).toEqual(strikes);
    expect(kit(seed8, [], 39)).toEqual(strikes);
    // No staff: the fire runes of the strikes, and of the heat when a nature rune is owned.
    expect(kit([])).toEqual([[233, 1], [554, 36], [556, 24], [558, 12]]);
    expect(kit([[561, 1]])).toEqual([[233, 1], [554, 40], [556, 24], [558, 12], [561, 1]]);
    expect(kit([[561, 1], [841, 1], [884, 40]])).toEqual([[233, 1], [554, 4], [561, 1], [841, 1], [884, 15]]);
    expect(kit([[841, 1], [884, 40]])).toEqual([[233, 1], [841, 1], [884, 15]]);
});

// Live FastHaggis: 4 of 6 planks in the pack, the spawns 4 tiles away, and a sweep that left for Varrock first.
test('a bank pass takes the spawns beside the account before it leaves for a far bank', async () => {
    const { besideGathers } = await import('../src/quest/sweep-plan');
    const here = { x: 2552, z: 3574, level: 0 }, varrock = { x: 3185, z: 3440, level: 0 }, near = { x: 2580, z: 3560, level: 0 };
    const plank = { id: 960, count: 2, how: 'spawn' as const }, tar = { id: 1939, count: 1, how: 'spawn' as const };
    const sets = [[{ x: 2556, z: 3573, level: 0 }], [{ x: 3160, z: 3170, level: 0 }]];
    expect(besideGathers([plank, tar], sets, here, varrock, 6)).toEqual([plank]);
    expect(besideGathers([plank, tar], sets, here, varrock, 1)).toEqual([]);
    expect(besideGathers([plank], sets, here, near, 6)).toEqual([]);
    expect(besideGathers([plank], sets, here, undefined, 6)).toEqual([]);
});

test('leaveStronghold with stopOutsideTree exits the Grand Tree trunk without walking to the Stronghold gate', async () => {
    const { leaveStronghold } = await import('../src/quest/sweep-travel');
    let player = { worldX: 2466, worldZ: 3495, level: 0 };
    const walks: { x: number; z: number }[] = [];
    const s = {
        sdk: { getState: () => ({ player }) },
        direct: async (cmd: { type: string; locId?: number }) => {
            if (cmd.type === 'interactLoc' && cmd.locId === 1968) player = { worldX: 2466, worldZ: 3491, level: 0 };
            return { success: true };
        },
        waitTicks: async () => undefined,
        tick: () => 0,
    } as unknown as Session;
    const res = await leaveStronghold(s, async (to) => { walks.push(to); return { ok: true }; }, true);
    expect(res).toEqual({ ok: true });
    expect(player).toEqual({ worldX: 2466, worldZ: 3491, level: 0 });
    expect(walks).toEqual([]);
});

test('druid preset trims meals to four lobsters so knights-sword PACK_KEEP skips Falador West Bank', async () => {
    const { needs, presetFor, foodShort } = await import('../src/quest/sweep-plan');
    const food = needs(presetFor('druid'), true, 'druid');
    expect(food.get(379)).toBe(4);
    expect(foodShort(food, [{ id: 329, count: 4 }])).toBe(false);
    expect(foodShort(food, [{ id: 329, count: 3 }])).toBe(true);
});

test('buyFromShops asks no Fremennik seller before The Fremennik Trials is complete', async () => {
    resetDrainedShopsForTest();
    const shops = deathRuneShops({ 583: 9 });
    try {
        // Sigmund comes first in the order and stands nowhere near his tile here.
        const sigmund = { npc: 'Sigmund The Merchant', npcId: 1282, tile: DEATH_BUY.tile };
        const { npc, npcId, tile } = DEATH_BUY;
        expect(await buyFromShops(shops.s, shops.world, [{ ...DEATH_BUY, ...sigmund, alts: [{ npc, npcId, tile }] }])).toBeNull();
        expect(shops.opened).toEqual([583]);
        expect(shops.death()).toBe(9);
    } finally {
        shops.stop();
        resetDrainedShopsForTest();
    }
    const flags = (state: string) => [{ name: 'The Fremennik Trials', state }] as never;
    expect(sellerLocked(1282, flags('started'))).toBe(true);
    expect(sellerLocked(1282, flags('complete'))).toBe(false);
    expect(sellerLocked(873, flags('complete'))).toBe(true);
    expect(sellerLocked(571, null)).toBe(false);
});

test('with a full pack, the grain and the chickens of Eadgar\'s Ruse come after the potion, the chunks and the boots', () => {
    // The grown stock lost in a death: two slots short beside the runes and the weapon.
    const gathers = [
        { id: 2116, count: 1, how: 'combine' as const }, { id: 1947, count: 10, how: 'pick' as const }, { id: 2138, count: 5, how: 'kill' as const },
        { id: 590, count: 1, how: 'spawn' as const }, { id: 257, count: 1, how: 'identify' as const }, { id: 99, count: 1, how: 'combine' as const },
        { id: 3105, count: 1, how: 'npc' as const },
    ];
    const none = () => false;
    expect(bulkGathersLast(gathers, none).map((g) => g.id)).toEqual([1947, 2138]);
    // Feathers stack, and a pass with bulk gathers only gains nothing.
    expect(bulkGathersLast(gathers, (id) => id === 1947).map((g) => g.id)).toEqual([2138]);
    expect(bulkGathersLast(gathers.filter((g) => g.count > 1), none)).toEqual([]);
    // The boots are on before the grain, and the check after the gathers counts them.
    const need = new Map([[3105, 1]]), boots = [{ id: 3105, count: 1 }], kit = [{ id: 3105, required: true }];
    expect(missingAfterGather(need, [], boots, kit)).toEqual([{ id: 3105, count: 1 }]);
    expect(missingAfterGather(need, [], boots, kit, undefined, undefined, [3105])).toEqual([]);
    // The herb of the potion is an input of another gather.
    expect(bulkGathersLast([{ id: 227, count: 3, how: 'pick' }, { id: 99, count: 3, how: 'combine' }], none)).toEqual([]);
});

test('a walk from the mainland to a shop in Canifis goes through the temple once Priest in Peril is done', () => {
    const rufus = { x: 3507, z: 3496, level: 0 }, seers = { worldX: 2721, worldZ: 3493, level: 0 };
    expect(templeWayEast(seers, rufus, true)).toBe(true);
    expect(templeWayEast(seers, rufus, false)).toBe(false);
    expect(templeWayEast({ worldX: 3512, worldZ: 3480, level: 0 }, rufus, true)).toBe(false);
    // The trapdoor west of the temple, where enterMorytania itself walks to.
    expect(templeWayEast(seers, { x: 3405, z: 3506, level: 0 }, true)).toBe(false);
});

test('the coins of a stop on the way never ask for more than the bank holds', () => {
    expect(withdrawMore(9298, 1920, 9298)).toBe(9298);
    expect(withdrawMore(5000, 1920, 9298)).toBe(6920);
    expect(withdrawMore(9000, 1920, 9298)).toBe(9298);
});

test('the general store of Rimmington is in reach of Port Sarim, and Karamja is not', () => {
    const betty = { x: 3012, z: 3259, level: 0 };
    expect(sellerInRange(betty, { x: 2948, z: 3216, level: 0 })).toBe(true);
    expect(sellerInRange(betty, { x: 2906, z: 3147, level: 0 })).toBe(false);
});
