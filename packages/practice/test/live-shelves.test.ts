import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { capShelves, shelfCaps, shelfPercentile, shelfRows, SHELVES_FILE, type InventoryClass, type ShelfInventory, type Shelves } from '../src/live-shelves';
import { engineCommand } from '../src/stack';

const NATURE = 561, FIRE = 554;
/** One shop (type 7) with 1,000 nature runes and 3,000 fire runes, and a player's pack (type 93). */
const engine = () => {
    class Inventory implements ShelfInventory {
        constructor(readonly type: number, readonly items: ({ id: number; count: number } | null)[]) {}
        static fromType(type: number) {
            return new Inventory(type, type === 7 ? [{ id: NATURE, count: 1000 }, { id: FIRE, count: 3000 }] : [null]);
        }
        add(id: number, count = 1) {
            const item = this.items.find(i => i?.id === id);
            if (item) item.count += count; else this.items[0] = { id, count };
            return count;
        }
    }
    const made = Inventory as unknown as InventoryClass;
    capShelves(made, type => type === 7 ? shelfCaps({ shop: { [NATURE]: [0, 5, 23, 97] } }, 50).get('shop') : undefined);
    return made;
};

test('a camped shelf starts at the live count, restocks to it and never above it', () => {
    const shop = engine().fromType(7), nature = shop.items[0]!;
    expect(shop.items).toEqual([{ id: NATURE, count: 23 }, { id: FIRE, count: 3000 }]);
    nature.count = 21;
    for (let i = 0; i < 5; i++) shop.add(NATURE);
    expect(nature.count).toBe(23);
    shop.add(FIRE, 4);
    expect(shop.items[1]!.count).toBe(3004);
});

test('a pack holds more than the shelf', () => {
    const pack = engine().fromType(93);
    expect(pack.add(NATURE, 500)).toBe(500);
    expect(pack.items[0]!.count).toBe(500);
});

test('the rows hold the shelves that live opens find low, and opens of one visit count once', () => {
    const open = (at: number, nature: number) => ({ at: at * 60_000, items: [{ id: NATURE, count: nature }, { id: FIRE, count: 2900 }] });
    const opens = [open(0, 0), open(1, 900), open(2, 900), open(20, 40), open(40, 100), open(60, 1200), open(80, 60)];
    expect(shelfRows(opens, new Map([[NATURE, 1000], [FIRE, 3000]]))).toEqual({ [NATURE]: [0, 40, 60, 100] });
    // No live open: nothing is known of the shelf, so it stays full.
    expect(shelfRows([], new Map([[NATURE, 1000]]))).toEqual({});
});

test('the lockstep engine alone gets the shelves, and only with a known percentile', () => {
    const start = (shelves: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, undefined, shelves);
    expect(start('50').cmd.join(' ')).toMatch(/--preload \S*live-shelves\.ts/);
    expect(start('50').env).toMatchObject({ SIM_ENGINE_LIVE_SHELVES: '50' });
    expect(start(undefined).cmd.join(' ')).not.toContain('live-shelves');
    expect(start('50', false).cmd.join(' ')).not.toContain('live-shelves');
    for (const bad of ['5', 'x', '51']) expect(() => shelfPercentile(bad)).toThrow('SIM_LIVE_SHELVES');
    expect(shelfPercentile(undefined)).toBe(0);
});

test('each shelf of the tracked file stands in the shop, at rising counts not above its full count', () => {
    const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
    const knowledge = resolve(import.meta.dir, '../../../knowledge');
    const shops = json(resolve(knowledge, 'shops.json')) as { inv: string; stock: { item: string; count: number }[] }[];
    const items = new Map((json(resolve(knowledge, 'items.json')) as { id: number; debugname: string }[]).map(i => [i.id, i.debugname]));
    for (const [inv, rows] of Object.entries(json(SHELVES_FILE) as Shelves)) for (const [id, counts] of Object.entries(rows)) {
        const full = shops.find(s => s.inv === inv)?.stock.find(s => s.item === items.get(Number(id)))?.count;
        expect(full).toBeGreaterThanOrEqual(counts.at(-1)!);
        expect(counts).toEqual(counts.toSorted((a, b) => a - b));
        expect(counts).toHaveLength(4);
    }
});
