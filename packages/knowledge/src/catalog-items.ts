// Memoized reader and indexed maps over knowledge/items.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item } from './items';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

let cachedItems: readonly Item[] | undefined;
let cachedItemsById: ReadonlyMap<number, Item> | undefined;
let cachedItemsByDebug: ReadonlyMap<string, Item> | undefined;

export function clearItemsCatalogCache(): void {
    cachedItems = undefined;
    cachedItemsById = undefined;
    cachedItemsByDebug = undefined;
}

export function loadItems(): readonly Item[] {
    return cachedItems ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'items.json'), 'utf8')) as Item[];
}

export function itemsById(): ReadonlyMap<number, Item> {
    if (!cachedItemsById) {
        const m = new Map<number, Item>();
        for (const item of loadItems()) m.set(item.id, item);
        cachedItemsById = m;
    }
    return cachedItemsById;
}

export function itemsByDebugname(): ReadonlyMap<string, Item> {
    if (!cachedItemsByDebug) {
        const m = new Map<string, Item>();
        for (const item of loadItems()) m.set(item.debugname, item);
        cachedItemsByDebug = m;
    }
    return cachedItemsByDebug;
}
