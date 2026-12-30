// Memoized reader and indexed map over knowledge/shops.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Shop } from './shops';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

let cachedShops: readonly Shop[] | undefined;
let cachedShopsByInv: ReadonlyMap<string, Shop> | undefined;

export function clearShopsCatalogCache(): void {
    cachedShops = undefined;
    cachedShopsByInv = undefined;
}

export function loadShops(): readonly Shop[] {
    return cachedShops ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'shops.json'), 'utf8')) as Shop[];
}

export function shopsByInv(): ReadonlyMap<string, Shop> {
    if (!cachedShopsByInv) {
        const m = new Map<string, Shop>();
        for (const s of loadShops()) if (!m.has(s.inv)) m.set(s.inv, s);
        cachedShopsByInv = m;
    }
    return cachedShopsByInv;
}

/**
 * The coins that a shop takes for one unit at `stock` units, `base` its normal stock and -1 for an item that it does not keep
 * (shop.rs2 calc_shop_value, price_mod).
 */
export function shopUnitPrice(cost: number, sell: number, delta: number, stock: number, base: number): number {
    const mod = Math.min(1000, Math.max(-5000, (base === -1 ? stock : stock - base) * delta));
    return Math.max(1, Math.floor(Math.max(100, sell - mod) * cost / 1000));
}

/** The most coins that a shop takes for one unit: a shelf far below its stock sells at 6 times the value (chaos runes 90, water runes 24). */
export const mostShopPrice = (cost: number): number => shopUnitPrice(cost, 1000, 5000, 0, 1);
