import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { firstLook, firstLookLines, heldShelves, holdFirstLook, buyDown, fixedShelves, nextBuyer, shelfBuyers, shelfRandom, SHELVES_FILE, shelvesOn, type ShelfInventory, type Shelves } from '../src/live-shelves';
import { engineCommand } from '../src/stack';

const NATURE = 561, FIRE = 554, FULL = 1000;
/** A shop (type 7) with nature and fire runes, a player's pack (type 93), and an engine that restocks one nature rune each 10 ticks. */
const world = (every: number, seen: number[], seed = 'a') => {
    const inv = (type: number): ShelfInventory => {
        const items = [{ id: NATURE, count: FULL }, { id: FIRE, count: 3000 }] as ShelfInventory['items'];
        return { type, items, set(slot, item) { items[slot] = item; } };
    };
    const shop = inv(7), pack = inv(93), invs = new Set([shop, pack]);
    const buy = shelfBuyers({ shop: { [NATURE]: { every, seen } } }, type => type === 7 ? 'shop' : 'inv', () => FULL, shelfRandom(seed));
    let tick = 0;
    const run = (ticks: number) => Array.from({ length: ticks }, () => {
        buy(invs, tick++);
        const nature = shop.items[0]!;
        if (tick % 10 === 0 && nature.count < FULL) shop.set(0, { id: NATURE, count: nature.count + 1 });
        return shop.items[0]!.count;
    });
    return { shop, pack, invs, run, fresh: () => { invs.clear(); invs.add(inv(7)); return [...invs][0]!; }, tick: () => buy(invs, tick++) };
};

test('a shelf starts at a live count, refills at the shop rate and falls when a buyer comes', () => {
    const { shop, pack, run } = world(400, [0, 20, 40, 60]);
    const counts = run(20_000);
    expect([0, 20, 40, 60]).toContain(counts[0]!);
    expect(Math.max(...counts)).toBeLessThanOrEqual(61);
    const steps = counts.slice(1).map((c, i) => c - counts[i]!), falls = steps.filter(s => s < 0);
    expect(Math.max(...steps)).toBe(1);
    expect(falls.length).toBeGreaterThan(15);
    expect(new Set(counts).size).toBeGreaterThan(30);
    expect(shop.items[1]!.count).toBe(3000);
    expect(pack.items[0]!.count).toBe(FULL);
});

test('a camped shelf stays near empty, and a shelf with no buyer only refills', () => {
    const camped = world(5, [0, 0, 0, 0]).run(2_000);
    expect(camped.every(c => c <= 1)).toBe(true);
    const calm = world(0, [30, 30]).run(2_000);
    expect(calm[0]).toBe(30);
    expect(Math.max(...calm)).toBeLessThanOrEqual(31);
});

test('units that a player sells above the full count stay until a buyer comes', () => {
    const { shop, tick } = world(0, [30, 30]);
    tick();
    shop.set(0, { id: NATURE, count: FULL + 5 });
    tick();
    expect(shop.items[0]!.count).toBe(FULL + 5);
});

test('a repeat of a seed meets the same shelves, another seed other ones, and a content reload starts again', () => {
    const seen = [0, 20, 40, 60, 200, 500];
    expect(world(400, seen).run(3_000)).toEqual(world(400, seen).run(3_000));
    expect(world(400, seen, 'b').run(3_000)).not.toEqual(world(400, seen).run(3_000));
    const { fresh, tick } = world(0, [30, 30]);
    tick();
    const shop = fresh();
    tick();
    expect(shop.items[0]!.count).toBe(30);
});

test('a buyer leaves a lower live count, and comes at the mean gap', () => {
    const random = shelfRandom('buyers');
    const left = Array.from({ length: 300 }, () => buyDown([0, 5, 23, 97], 23, random));
    expect(new Set(left)).toEqual(new Set([0, 5]));
    expect(buyDown([10, 20], 10, random)).toBe(10);
    const gaps = Array.from({ length: 4_000 }, () => nextBuyer(500, random));
    expect(gaps.reduce((a, b) => a + b) / gaps.length).toBeWithin(460, 540);
    expect(nextBuyer(0, random)).toBe(Infinity);
});

test('the lockstep engine alone gets the buyers', () => {
    const start = (shelves: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, undefined, shelves);
    expect(start('1').cmd.join(' ')).toMatch(/--preload \S*live-shelves\.ts/);
    expect(start('1').env).toMatchObject({ SIM_ENGINE_LIVE_SHELVES: '1' });
    expect(start(undefined).cmd.join(' ')).not.toContain('live-shelves');
    expect(start('1', false).cmd.join(' ')).not.toContain('live-shelves');
    expect(() => shelvesOn('50')).toThrow('SIM_LIVE_SHELVES');
});

test('each shelf of the tracked file stands in the shop, with rising counts not above its full count', () => {
    const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
    const knowledge = resolve(import.meta.dir, '../../../knowledge');
    const shops = json(resolve(knowledge, 'shops.json')) as { inv: string; stock: { item: string; count: number }[] }[];
    const items = new Map((json(resolve(knowledge, 'items.json')) as { id: number; debugname: string }[]).map(i => [i.id, i.debugname]));
    const shelves = Object.entries(json(SHELVES_FILE) as Shelves).flatMap(([inv, rows]) => Object.entries(rows).map(([id, live]) => ({ inv, id, live })));
    expect(shelves.length).toBeGreaterThan(100);
    for (const { inv, id, live } of shelves) {
        const full = shops.find(s => s.inv === inv)?.stock.find(s => s.item === items.get(Number(id)))?.count;
        expect(full).toBeGreaterThanOrEqual(live.seen.at(-1)!);
        expect(live.seen).toEqual(live.seen.toSorted((a, b) => a - b));
        expect(live.every).toBeGreaterThanOrEqual(0);
    }
});

test('a bench case brings the other players with its engineEnv', () => {
    const start = (engineEnv: Record<string, string>) => engineCommand({ lockstep: { seed: 7 }, engineEnv }, 8888, 'linux');
    expect(start({ SIM_LIVE_CROWD: '1' }).env.SIM_ENGINE_LIVE_CROWD).toBe('1');
    expect(start({}).env.SIM_ENGINE_LIVE_CROWD).toBeUndefined();
});
test('a case can hold one shelf at a count, and an empty shelf stays empty', () => {
    const shelves = fixedShelves('mm_magic_shop:563=0,mm_magic_shop:556=30')!;
    expect(Object.keys(shelves.mm_magic_shop!)).toEqual(['556', '563']);
    expect(fixedShelves('1')).toBeNull();
    expect(shelvesOn('mm_magic_shop:563=0')).toBe(true);
    for (const bad of ['mm_magic_shop', 'mm_magic_shop:563', 'mm_magic_shop:563=0,']) expect(() => shelvesOn(bad)).toThrow('SIM_LIVE_SHELVES');
    const start = engineCommand({ lockstep: { seed: 7 }, engineEnv: { SIM_LIVE_SHELVES: 'mm_magic_shop:563=0' } }, 8888, 'linux', undefined, false);
    expect(start.cmd.join(' ')).toMatch(/--preload \S*live-shelves\.ts/);
    expect(start.env.SIM_ENGINE_LIVE_SHELVES).toBe('mm_magic_shop:563=0');
    const items: ({ id: number; count: number } | null)[] = [{ id: 563, count: 1000 }, { id: 556, count: 1000 }, { id: 554, count: 1000 }];
    const inv: ShelfInventory = { type: 1, items, set: (slot, item) => { items[slot] = item; } };
    const buy = shelfBuyers(shelves, () => 'mm_magic_shop', () => 1000, () => 0.5);
    for (let tick = 0; tick < 300; tick++) {
        buy(new Set([inv]), tick);
        expect(items.map(i => i!.count)).toEqual([0, 30, 1000]);
        items[0]!.count++;
    }
});

test('first1:0 empties the shelves of one-seller items until a player opens the shop, and then the shop fills them', () => {
    expect(firstLook('1,first1:0')).toEqual({ sellers: 1, count: 0 });
    expect(firstLook('mm_magic_shop:563=0')).toBeNull();
    expect(shelvesOn('1,first2:1')).toBe(true);
    const type = (debugname: string, ids: number[], restock = true) => ({ debugname, restock, allstock: false, stockobj: ids, stockcount: ids.map(() => 10), stockrate: ids.map(() => 100) });
    const types = [type('junglestore', [175, 954]), type('adventurershop', [954]), type('bank', [995], false)];
    const lines = firstLookLines(types, { sellers: 1, count: 0 });
    expect([...lines]).toEqual(['junglestore:175']);
    expect([...firstLookLines(types, { sellers: 2, count: 0 })]).toEqual(['junglestore:175', 'junglestore:954', 'adventurershop:954']);
    const items: ({ id: number; count: number } | null)[] = [{ id: 175, count: 10 }, { id: 954, count: 10 }];
    const inv: ShelfInventory = { type: 0, items, set: (slot, item) => { items[slot] = item; } };
    let open = false;
    expect(heldShelves('1,junglestore:175:0')).toEqual(new Map([['junglestore:175', 0]]));
    expect(fixedShelves('1,junglestore:175:0')).toEqual({});
    const hold = holdFirstLook(new Map([...lines].map(line => [line, 0])), i => types[i]!.debugname, () => open);
    hold(new Set([inv]));
    expect(items.map(i => i!.count)).toEqual([0, 10]);
    open = true;
    hold(new Set([inv]));
    items[0]!.count = 1;
    open = false;
    hold(new Set([inv]));
    expect(items[0]!.count).toBe(1);
});
