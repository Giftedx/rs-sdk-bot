// Practice-only: holds the shop shelves that other players keep low on the live server at a count seen there.
// A practice world has one player, so its shelves are full: a route that needs a camped shelf passes there, and stops or
// takes a longer way live.
// stack.ts preloads this module into a local practice engine when SIM_LIVE_SHELVES holds a percentile of the live opens.
// It changes no pinned source: it wraps two functions of the engine's Inventory. The full count and so the price of each
// unit stay those of the shop.
//
// A probe or a whole route takes it as a setting: tools/hosted-route.ts --args "... --set SIM_LIVE_SHELVES=25".
// Read the counts again from the live record: bun packages/practice/src/live-shelves.ts --write
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';

export const SHELVES_ENV = 'SIM_LIVE_SHELVES';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_LIVE_SHELVES and may import this module. */
export const ENGINE_SHELVES_ENV = 'SIM_ENGINE_LIVE_SHELVES';
const PERCENTILES = [10, 25, 50, 75] as const;
export const SHELVES_FILE = resolve(import.meta.dir, 'live-shelves.json');

/** For each shop (.inv name) and item id: the counts at PERCENTILES of the live opens. */
export type Shelves = Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;

/** The percentile of SIM_LIVE_SHELVES, or 0 when it is not set. */
export function shelfPercentile(value: string | undefined): number {
    if (!value) return 0;
    const p = Number(value);
    if (!(PERCENTILES as readonly number[]).includes(p)) throw Error(`${SHELVES_ENV} needs a percentile: ${PERCENTILES.join(', ')}`);
    return p;
}

/** The most units of each item on each shelf at that percentile. */
export function shelfCaps(shelves: Shelves, percentile: number): Map<string, Map<number, number>> {
    const at = (PERCENTILES as readonly number[]).indexOf(percentile);
    return new Map(Object.entries(shelves).map(([inv, items]) => [inv, new Map(Object.entries(items).map(([id, counts]) => [Number(id), counts[at]!]))]));
}

interface Item { id: number; count: number }
export interface ShelfInventory { type: number; items: (Item | null)[]; add(id: number, count?: number, slot?: number): number }
export interface InventoryClass { fromType(inv: number): ShelfInventory; prototype: ShelfInventory }

/** No shelf with caps (`capsOf` its inventory type) starts above its cap or restocks above it: another player takes the unit. */
export function capShelves(Inventory: InventoryClass, capsOf: (type: number) => ReadonlyMap<number, number> | undefined): void {
    const hold = (inv: ShelfInventory) => {
        const shelf = capsOf(inv.type);
        if (shelf) for (const item of inv.items) if (item) item.count = Math.min(item.count, shelf.get(item.id) ?? item.count);
    };
    const fromType = Inventory.fromType, add = Inventory.prototype.add;
    Inventory.fromType = inv => {
        const made = fromType.call(Inventory, inv);
        hold(made);
        return made;
    };
    Inventory.prototype.add = function (this: ShelfInventory, id, count, slot) {
        const added = add.call(this, id, count, slot);
        hold(this);
        return added;
    };
}

type Open = { at: number; items: readonly { id: number; count: number }[] };
/** Opens closer together than this are one look at the shelf. */
const SAME_LOOK_MS = 10 * 60_000;
/** The items of a shop that the live opens find below half of the full count at the 25th percentile. */
export function shelfRows(opens: readonly Open[], full: ReadonlyMap<number, number>): Record<string, number[]> {
    const looks = opens.toSorted((a, b) => a.at - b.at).filter((o, i, all) => i === 0 || o.at - all[i - 1]!.at >= SAME_LOOK_MS);
    const rows: Record<string, number[]> = {};
    for (const [id, stock] of full) {
        const seen = looks.map(o => o.items.find(i => i.id === id)?.count ?? 0).sort((a, b) => a - b);
        const counts = PERCENTILES.map(p => Math.min(stock, seen[Math.floor((seen.length - 1) * p / 100)] ?? stock));
        if (counts[1]! * 2 < stock) rows[id] = counts;
    }
    return rows;
}

async function install(engineRoot: string, percentile: number) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then the engine.
    await load('tools/pack/PackAll.ts');
    const { Inventory } = await load('src/engine/Inventory.ts') as { Inventory: InventoryClass };
    const InvType = (await load('src/cache/config/InvType.ts')).default as { getId(name: string): number; get(id: number): { debugname: string | null } };
    const byName = shelfCaps(JSON.parse(readFileSync(SHELVES_FILE, 'utf8')) as Shelves, percentile);
    // The types are read when the world makes its first shelf: this module loads before the packed content.
    capShelves(Inventory, type => byName.get(InvType.get(type)?.debugname ?? ''));
    console.log(`SIM_LIVE_SHELVES ${percentile}: ${byName.size} shops`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_SHELVES_ENV])
    await install(process.cwd(), shelfPercentile(process.env[ENGINE_SHELVES_ENV]));

/** The shops where a route buys more than a few units, by the slug of their live record (shop-seen.ts shopSlug). */
const RECORDS: Readonly<Record<string, string>> = {
    magicguildshop: 'magic-guild-store', runeshop: 'auburys-rune-shop', magicshop: 'bettys-magic-emporium',
    herbloreshop: 'jatixs-herblore-shop', adventurershop: 'aemads-adventuring-supplies', bakery: 'ardougne-bakers-stall',
};

if (import.meta.main) {
    const { readShopSeen } = await import('../../core/src/shop-seen');
    const { mainCheckout } = await import('../../core/src/heavy-admission');
    const root = resolve(import.meta.dir, '..', '..', '..'), base = mainCheckout(root) ?? root;
    const shops = JSON.parse(readFileSync(join(root, 'knowledge', 'shops.json'), 'utf8')) as { inv: string; stock: { item: string; count: number }[] }[];
    const items = JSON.parse(readFileSync(join(root, 'knowledge', 'items.json'), 'utf8')) as { id: number; debugname: string }[];
    const ids = new Map(items.map(i => [i.debugname, i.id]));
    const out = Object.fromEntries(Object.entries(RECORDS).map(([inv, slug]) => {
        const stock = shops.find(s => s.inv === inv)!.stock;
        return [inv, shelfRows(readShopSeen('live', slug, base), new Map(stock.map(s => [ids.get(s.item)!, s.count])))];
    }));
    const text = JSON.stringify(out, null, 1).replace(/\[\s+([\d,\s]+?)\s+\]/g, (_, n: string) => `[${n.replace(/\s+/g, ' ')}]`) + '\n';
    if (process.argv.includes('--write')) writeFileSync(SHELVES_FILE, text);
    else console.log(existsSync(SHELVES_FILE) && readFileSync(SHELVES_FILE, 'utf8') === text ? 'live-shelves.json is current' : text);
}
