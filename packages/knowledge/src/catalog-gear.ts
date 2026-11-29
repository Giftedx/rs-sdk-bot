// Memoized reader and indexed maps over knowledge/gear.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Gear } from './gear';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

let cachedGear: readonly Gear[] | undefined;
let cachedGearById: ReadonlyMap<number, Gear> | undefined;
let cachedGearByDebug: ReadonlyMap<string, Gear> | undefined;

export function clearGearCatalogCache(): void {
    cachedGear = undefined;
    cachedGearById = undefined;
    cachedGearByDebug = undefined;
}

export function loadGearCatalog(): readonly Gear[] {
    return cachedGear ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'gear.json'), 'utf8')) as Gear[];
}

export function gearById(): ReadonlyMap<number, Gear> {
    if (!cachedGearById) {
        const m = new Map<number, Gear>();
        for (const g of loadGearCatalog()) m.set(g.id, g);
        cachedGearById = m;
    }
    return cachedGearById;
}

export function gearByDebugname(): ReadonlyMap<string, Gear> {
    if (!cachedGearByDebug) {
        const m = new Map<string, Gear>();
        for (const g of loadGearCatalog()) m.set(g.debugname, g);
        cachedGearByDebug = m;
    }
    return cachedGearByDebug;
}
