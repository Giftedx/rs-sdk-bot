import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..', '..', '..');
const engineSrc = (rel: string) => readFileSync(resolve(root, 'vendor', 'rs-sdk', 'server', 'engine', 'src', rel), 'utf8');

test('engine web/index.ts disables perMessageDeflate under SIM_LOCKSTEP=1 to avoid main-thread zlib overhead', () => {
    const webIndex = engineSrc('web/index.ts');
    expect(webIndex).toContain("perMessageDeflate: (offThread || process.env.SIM_LOCKSTEP === '1') ? false : true");
});

test('engine World.ts uses flat active NPC loops for processWorld/processInfo/processCleanup and skips clean world shops', () => {
    const worldSrc = engineSrc('engine/World.ts');
    expect(worldSrc).toContain('const infoCache = this.npcs.prepareActiveCache();');
    expect(worldSrc).toContain('const cleanupCache = this.npcs.prepareActiveCache();');
    expect(worldSrc).toContain('if (!inv.needsRestock)');
    expect(worldSrc.match(/this\.npcs\.prepareActiveCache\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(4);

    const invSrc = engineSrc('engine/Inventory.ts');
    expect(invSrc).toContain('needsRestock = true;');
});

test('dirty-shop restock state machine matches naive full-shop restock on every tick including understock, overstock, and allstock decay', () => {
    type ShopType = { restock: boolean; stockcount: number[]; stockrate: number[]; allstock: boolean };
    type Slot = { id: number; count: number } | null;
    type Shop = { type: number; items: Slot[]; update: boolean; needsRestock: boolean };
    const INV_STOCKRATE = 100;
    const types: Record<number, ShopType> = {
        1: { restock: true, stockcount: [10, 5], stockrate: [3, 5], allstock: false },
        2: { restock: true, stockcount: [10], stockrate: [4], allstock: true },
        3: { restock: false, stockcount: [], stockrate: [], allstock: false },
    };

    const makeShops = (): Shop[] => [
        { type: 1, items: [{ id: 100, count: 10 }, { id: 101, count: 5 }], update: true, needsRestock: true },
        { type: 2, items: [{ id: 200, count: 10 }, null], update: true, needsRestock: true },
        { type: 3, items: [{ id: 300, count: 1 }], update: true, needsRestock: true },
    ];

    const naive = makeShops();
    const fast = makeShops();
    let fastScans = 0;

    const stepNaive = (tick: number) => {
        for (const inv of naive) {
            inv.update = false;
            const t = types[inv.type]!;
            if (!t.restock || !t.stockcount || !t.stockrate) continue;
            for (let i = 0; i < inv.items.length; i++) {
                const item = inv.items[i];
                if (!item) continue;
                if (item.count < t.stockcount[i]! && tick % t.stockrate[i]! === 0) {
                    item.count++;
                    inv.update = true;
                    continue;
                }
                if (item.count > t.stockcount[i]! && tick % t.stockrate[i]! === 0) {
                    item.count--;
                    if (item.count === 0) inv.items[i] = null;
                    inv.update = true;
                    continue;
                }
                if (t.allstock && !t.stockcount[i] && tick % INV_STOCKRATE === 0) {
                    item.count--;
                    if (item.count === 0) inv.items[i] = null;
                    inv.update = true;
                }
            }
        }
    };

    const stepFast = (tick: number) => {
        for (const inv of fast) {
            if (inv.update) {
                inv.update = false;
                inv.needsRestock = true;
            }
            if (!inv.needsRestock) continue;
            fastScans++;
            const t = types[inv.type]!;
            if (!t.restock || !t.stockcount || !t.stockrate) {
                inv.needsRestock = false;
                continue;
            }
            let offStock = false;
            for (let i = 0; i < inv.items.length; i++) {
                const item = inv.items[i];
                if (!item) continue;
                const target = t.stockcount[i];
                if (item.count < target!) {
                    if (tick % t.stockrate[i]! === 0) {
                        item.count++;
                        inv.update = true;
                    }
                    if ((inv.items[i]?.count ?? 0) !== target) offStock = true;
                    continue;
                }
                if (item.count > target!) {
                    if (tick % t.stockrate[i]! === 0) {
                        item.count--;
                        if (item.count === 0) inv.items[i] = null;
                        inv.update = true;
                    }
                    if ((inv.items[i]?.count ?? 0) !== target) offStock = true;
                    continue;
                }
                if (t.allstock && !target) {
                    if (tick % INV_STOCKRATE === 0) {
                        item.count--;
                        if (item.count === 0) inv.items[i] = null;
                        inv.update = true;
                    }
                    if (inv.items[i]) offStock = true;
                }
            }
            inv.needsRestock = offStock;
        }
    };

    for (let tick = 0; tick <= 450; tick++) {
        // Player buys from shop 1 on tick 10 (understock), sells to shop 1 on tick 50 (overstock),
        // and sells unlisted item to general store (shop 2) on tick 120 (allstock decay).
        if (tick === 10) {
            for (const s of [naive[0]!, fast[0]!]) { s.items[0]!.count = 7; s.update = true; }
        }
        if (tick === 50) {
            for (const s of [naive[0]!, fast[0]!]) { s.items[1]!.count = 8; s.update = true; }
        }
        if (tick === 120) {
            for (const s of [naive[1]!, fast[1]!]) { s.items[1] = { id: 999, count: 2 }; s.update = true; }
        }
        stepNaive(tick);
        stepFast(tick);
        expect(fast.map(s => s.items)).toEqual(naive.map(s => s.items));
        expect(fast.map(s => s.update)).toEqual(naive.map(s => s.update));
    }

    // Untouched ticks must skip clean shops: naive scans 3*451=1353 shop-ticks, fast scans far fewer.
    expect(fastScans).toBeLessThan(260);
    expect(fast.every(s => !s.needsRestock)).toBe(true);
});

test('GameMap.ts caches warm maps-server.zip entries behind PRACTICE_SAVE_PORT and reuses lands buffer', () => {
    const gm = engineSrc('engine/GameMap.ts');
    expect(gm).toContain('private static cachedMapZip:');
    expect(gm).toContain('const warmCache = Boolean(process.env.PRACTICE_SAVE_PORT);');
    expect(gm).toContain('lands.fill(0);');
});
