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
