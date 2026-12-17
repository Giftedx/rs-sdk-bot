import { expect, test } from 'bun:test';
import type { QuestSweepNeeds } from '../src/quest/bank-needs';
import { BANK_SLOTS, laterShelfBuys, laterShelfDemand, laterSupplyEnv, laterUnitCoins } from '../src/quest/later-supply';
import type { Buy } from '../src/quest/sweep-plan';
import { buyFromShops } from '../src/quest/sweep-travel';
import { clearShopItemDrained } from '../../core/src/shop-memory';

const AUBURY = { npc: 'Aubury', npcId: 553, tile: { x: 3253, z: 3402, level: 0 } };
const BETTY = { npc: 'Betty', npcId: 583, tile: { x: 3012, z: 3259, level: 0 } };
const ITEMS: Record<number, { name: string; cost: number }> = {
    554: { name: 'Fire rune', cost: 4 },
    560: { name: 'Death rune', cost: 30 },
    563: { name: 'Law rune', cost: 240 },
    565: { name: 'Blood rune', cost: 400 },
};
const item = (id: number) => ITEMS[id];
const fire = (count: number, extra: Partial<Buy> = {}): Buy => ({ id: 554, count, name: 'Fire rune', ...AUBURY, ...extra });
const base = {
    currentNeed: new Map<number, number>(),
    pack: [] as { id: number; count: number }[],
    bank: [] as { id: number; count: number }[],
    freeSlots: 20,
    coins: 100_000,
    contested: () => false,
    sellsAt: (npcId: number, id: number) => npcId === AUBURY.npcId && (id === 554 || id === 560),
    item,
};

test('the later supply needs both the later sweeps and a coin budget', () => {
    expect(laterSupplyEnv({ QUEST_PLAN_LATER: 'crest, upass', QUEST_PLAN_SPARE_COINS: '1500.7' })).toEqual({ later: ['crest', 'upass'], coins: 1500 });
    expect(laterSupplyEnv({ QUEST_PLAN_LATER: 'crest' })).toEqual({ later: [], coins: 0 });
    expect(laterSupplyEnv({ QUEST_PLAN_LATER: 'crest', QUEST_PLAN_SPARE_COINS: '0' })).toEqual({ later: [], coins: 0 });
    expect(laterSupplyEnv({ QUEST_PLAN_SPARE_COINS: '900' })).toEqual({ later: [], coins: 0 });
});

test('the later demand adds the stackable shop items of each later quest once, without the current quest', () => {
    const rows: Record<string, QuestSweepNeeds['shop']> = {
        crest: [{ id: 560, count: 24, for: 560, forCount: 24 }, { id: 554, count: 70, for: 554, forCount: 70 }, { id: 1603, count: 2, for: 1603, forCount: 2 }],
        hauntedmine: [{ id: 554, count: 30, for: 554, forCount: 30 }, { id: 995, count: 50, for: 995, forCount: 50 }],
        horror: [{ id: 554, count: 100, for: 554, forCount: 100 }],
        // A rune that serves a crafted item the account already holds is not needed.
        biohazard: [{ id: 565, count: 5, for: 1, forCount: 1 }],
    };
    const needsOf = ((q: string) => ({ quest: q, start: { x: 0, z: 0, level: 0 }, bank: [], shop: rows[q] ?? [], fees: [], coins: 0 })) as never;
    const stackable = (id: number) => id >= 554 && id <= 566 || id === 995;
    const demand = laterShelfDemand(['horror', 'crest', 'hauntedmine', 'crest', 'biohazard'], 'horror', () => 50, (id) => (id === 1 ? 1 : 0), stackable, needsOf);
    expect([...demand].sort((a, b) => a[0] - b[0])).toEqual([[554, 100], [560, 24]]);
    expect(laterShelfDemand(['biohazard'], 'horror', () => 50, () => 0, stackable, needsOf).get(565)).toBe(5);
});

test('a buy of the same item takes the later count as an extra that is never waited for', () => {
    const r = laterShelfBuys({ ...base, demand: new Map([[554, 70]]), buys: [fire(30)], currentNeed: new Map([[554, 40]]), bank: [{ id: 554, count: 10 }] });
    expect(r.buys).toEqual([{ ...fire(100), atLeast: 30, extra: 70 }]);
    expect(r.extraCoins).toBe(70 * laterUnitCoins(4));
    expect(r.added).toEqual([{ id: 554, count: 70, npc: 'Aubury', contested: false, kind: 'more' }]);
    // A buy that already accepts less keeps its own floor.
    expect(laterShelfBuys({ ...base, demand: new Map([[554, 5]]), buys: [fire(30, { atLeast: 27 })], currentNeed: new Map([[554, 30]]) }).buys[0]).toMatchObject({ count: 35, atLeast: 27, extra: 5 });
});

test('an item that only later quests need is a buy at a seller already visited, only while its shop is open', () => {
    const r = laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [fire(30)] });
    expect(r.buys[1]).toEqual({ id: 560, count: 24, name: 'Death rune', ...AUBURY, alts: [], atLeast: 0, extra: 24, onlyOpen: true });
    expect(r.added[0]).toMatchObject({ id: 560, kind: 'open' });
    // Betty is the only seller on the tour and does not stock it here: no buy.
    expect(laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [fire(30, BETTY)] }).added).toEqual([]);
    // An onlyOpen buy is never the visited seller of another.
    const chain = laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [{ ...fire(1), onlyOpen: true }] });
    expect(chain.added).toEqual([]);
});

test('the later count is what the account lacks after the current quest takes its share', () => {
    // 40 held, 30 for the current quest, 10 left toward 24.
    const r = laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [fire(30)], currentNeed: new Map([[560, 30]]), pack: [{ id: 560, count: 15 }], bank: [{ id: 560, count: 25 }] });
    expect(r.added).toEqual([{ id: 560, count: 14, npc: 'Aubury', contested: false, kind: 'open' }]);
    expect(laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [fire(30)], bank: [{ id: 560, count: 24 }] }).added).toEqual([]);
});

test('coins bound the later count, and a contested shelf takes the coins first', () => {
    const unit = laterUnitCoins(30);
    expect(laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [fire(30)], coins: 10 * unit + unit - 1 }).added[0]!.count).toBe(10);
    expect(laterShelfBuys({ ...base, demand: new Map([[560, 24]]), buys: [fire(30)], coins: unit - 1 }).added).toEqual([]);
    const both = { ...base, demand: new Map([[554, 100], [560, 24]]), buys: [fire(1)], coins: 24 * unit };
    expect(laterShelfBuys(both).added.map((a) => a.id)).toEqual([554, 560]);
    const contested = laterShelfBuys({ ...both, contested: (id: number) => id === 560 });
    expect(contested.added).toEqual([
        { id: 560, count: 24, npc: 'Aubury', contested: true, kind: 'open' },
    ]);
    expect(contested.extraCoins).toBe(24 * unit);
});

test('a new stack needs a pack slot beyond the spare slots, and a new item a bank slot', () => {
    const demand = new Map([[560, 24]]);
    expect(laterShelfBuys({ ...base, demand, buys: [fire(30)], freeSlots: 4 }).added).toEqual([]);
    expect(laterShelfBuys({ ...base, demand, buys: [fire(30)], freeSlots: 5 }).added).toHaveLength(1);
    // A stack already in the pack takes no slot.
    expect(laterShelfBuys({ ...base, demand: new Map([[560, 30]]), buys: [fire(30)], freeSlots: 0, pack: [{ id: 560, count: 6 }] }).added[0]!.count).toBe(24);
    // A grown buy takes no slot either.
    expect(laterShelfBuys({ ...base, demand: new Map([[554, 5]]), buys: [fire(30)], currentNeed: new Map([[554, 30]]), freeSlots: 0 }).added).toHaveLength(1);
    const full = Array.from({ length: BANK_SLOTS }, (_, i) => ({ id: 10_000 + i, count: 1 }));
    expect(laterShelfBuys({ ...base, demand, buys: [fire(30)], bank: full }).added).toEqual([]);
    expect(laterShelfBuys({ ...base, demand, buys: [fire(30)], bank: full.slice(1) }).added).toHaveLength(1);
    expect(laterShelfBuys({ ...base, demand, buys: [fire(30)], bank: [...full.slice(1), { id: 560, count: 1 }] }).added[0]!.count).toBe(23);
});

test('the Family Crest death runes ride on a fire rune buy at Aubury (real shop index and crest preset)', () => {
    const demand = laterShelfDemand(['crest'], 'horror', () => 70, () => 0);
    expect(demand.get(560)).toBe(24);
    const r = laterShelfBuys({ demand, buys: [fire(100)], currentNeed: new Map([[554, 100]]), pack: [], bank: [], freeSlots: 20, coins: 50_000, contested: () => false });
    expect(r.buys.find((b) => b.id === 560)).toMatchObject({ count: 24, npcId: 553, onlyOpen: true, atLeast: 0 });
    expect(r.buys.find((b) => b.id === 554)).toMatchObject({ count: 100 + demand.get(554)!, atLeast: 100 });
});

// A fake session at one shop: `stock` is the shelf, `route` counts walks by target x.
function shopSession(at: { x: number; z: number; level: number }, npcId: number, stock: { id: number; count: number }[]) {
    // Each test starts from a shelf that no earlier test marked drained (shop memory is per process).
    for (const s of stock) clearShopItemDrained(npcId, s.id);
    let tick = 0;
    const listeners = new Set<() => void>();
    let shopOpen = false;
    const log = { opens: 0, walksTo: [] as number[] };
    const inv: { id: number; count: number }[] = [{ id: 995, count: 50_000 }];
    const timer = setInterval(() => { tick++; for (const fn of [...listeners]) fn(); }, 1);
    const add = (id: number, delta: number) => {
        const cur = inv.find((x) => x.id === id);
        if (cur) cur.count += delta;
        else inv.push({ id, count: delta });
    };
    const s: any = {
        name: undefined,
        tick: () => tick,
        onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
        sdk: {
            getSkill: () => ({ level: 70, baseLevel: 70 }),
            getEquipment: () => [],
            getState: () => ({
                player: { worldX: at.x, worldZ: at.z, level: at.level },
                skills: [],
                inventory: inv,
                nearbyNpcs: [{ id: npcId, npcId, name: 'Aubury', x: at.x, z: at.z, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }],
                nearbyLocs: [],
                shop: { isOpen: shopOpen, shopItems: stock },
            }),
        },
        bot: {
            openShop: async () => { log.opens++; shopOpen = true; return { success: true }; },
            closeShop: async () => { shopOpen = false; return { success: true }; },
            buyFromShop: async (row: { id: number; count: number }, want: number) => {
                const n = Math.min(want, row.count);
                row.count -= n;
                add(row.id, n);
                add(995, -n);
                return { success: true };
            },
            openDoor: async () => ({ success: false }),
        },
    };
    const world: any = {
        route: (...args: unknown[]) => {
            const m = JSON.stringify(args).match(/"x":(\d+)/g) ?? [];
            for (const x of m) log.walksTo.push(Number(x.slice(4)));
            return { ok: true, cost: 0, legs: [] };
        },
        navigationGraph: () => ({ transports: [], travel: [] }),
    };
    return { s, world, inv, log, stop: () => clearInterval(timer) };
}

test('buyFromShops buys a later-stage item at the open shop and drops one whose shop it never opens', async () => {
    const f = shopSession(AUBURY.tile, AUBURY.npcId, [{ id: 554, count: 2000 }, { id: 560, count: 250 }]);
    try {
        const err = await buyFromShops(f.s, f.world, [
            fire(30),
            { id: 560, count: 24, name: 'Death rune', ...AUBURY, alts: [], atLeast: 0, extra: 24, onlyOpen: true },
            { id: 563, count: 6, name: 'Law rune', ...BETTY, alts: [], atLeast: 0, extra: 6, onlyOpen: true },
        ], false, undefined, undefined, AUBURY.tile, () => false);
        expect(err).toBeNull();
        expect(f.inv.find((i) => i.id === 554)?.count).toBe(30);
        expect(f.inv.find((i) => i.id === 560)?.count).toBe(24);
        expect(f.inv.find((i) => i.id === 563)).toBeUndefined();
        expect(f.log.opens).toBe(1);
        expect(f.log.walksTo).not.toContain(BETTY.tile.x);
    } finally {
        f.stop();
    }
});

test('buyFromShops walks to no other seller for the later count once the own count is held', async () => {
    const f = shopSession(AUBURY.tile, AUBURY.npcId, [{ id: 554, count: 30 }]);
    try {
        const err = await buyFromShops(f.s, f.world, [fire(54, { atLeast: 30, extra: 24, alts: [BETTY] })], false, undefined, undefined, AUBURY.tile, () => false);
        expect(err).toBeNull();
        expect(f.inv.find((i) => i.id === 554)?.count).toBe(30);
        expect(f.log.walksTo).not.toContain(BETTY.tile.x);
    } finally {
        f.stop();
    }
});

test('a count already planned beyond the current need (the next sweep of the row) counts toward the later need', () => {
    // 30 for the current quest and 20 more that prestageSharedHubItems added for the row's next sweep.
    const r = laterShelfBuys({ ...base, demand: new Map([[554, 70]]), buys: [fire(50, { atLeast: 30 })], currentNeed: new Map([[554, 30]]) });
    expect(r.added).toEqual([{ id: 554, count: 50, npc: 'Aubury', contested: false, kind: 'more' }]);
});

test('buyFromShops keeps the shop open for a later-stage item when only the later part of a buy is short', async () => {
    const f = shopSession(AUBURY.tile, AUBURY.npcId, [{ id: 554, count: 30 }, { id: 560, count: 250 }]);
    try {
        const err = await buyFromShops(f.s, f.world, [
            fire(54, { atLeast: 30, extra: 24 }),
            { id: 560, count: 24, name: 'Death rune', ...AUBURY, alts: [], atLeast: 0, extra: 24, onlyOpen: true },
        ], false, undefined, undefined, AUBURY.tile, () => false);
        expect(err).toBeNull();
        expect(f.inv.find((i) => i.id === 560)?.count).toBe(24);
        expect(f.log.opens).toBe(1);
    } finally {
        f.stop();
    }
});

test('the scarce runes take the coins before a plentiful rune (practice plan-44 spent them all on air runes)', () => {
    const unit = laterUnitCoins(30);
    const r = laterShelfBuys({ ...base, demand: new Map([[556, 88], [560, 24]]), buys: [fire(1)], coins: 24 * unit, item: (id: number) => (id === 556 ? { name: 'Air rune', cost: 4 } : item(id)), sellsAt: () => true });
    expect(r.added.map((a) => [a.id, a.count])).toEqual([[560, 24]]);
    // A contested plentiful rune still comes first.
    const c = laterShelfBuys({ ...base, demand: new Map([[560, 24], [556, 88]]), buys: [fire(1)], coins: 88 * laterUnitCoins(4), item: (id: number) => (id === 556 ? { name: 'Air rune', cost: 4 } : item(id)), sellsAt: () => true, contested: (id: number) => id === 556 });
    expect(c.added.map((a) => a.id)).toEqual([556]);
});
