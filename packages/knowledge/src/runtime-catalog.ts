// Shared lazy-singleton runtime readers and indexed maps over explicit per-file knowledge/*.json literals.
// Never reference the bare 'knowledge' directory here so worker-release closures stay scoped to used files.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BankRecord } from './banks';
import type { DoorKind, DoorNeed, OpenDoorVariant } from './doors';
import type { Gear } from './gear';
import type { Item } from './items';
import type { Npc } from './npcs';
import type { Shop } from './shops';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

export interface CatalogDoor {
    id: number;
    loc: string;
    x: number;
    z: number;
    level: number;
    angle?: number;
    shape?: number;
    open?: OpenDoorVariant;
    kind: DoorKind;
    need?: DoorNeed;
    trigger: string;
    src: string;
}

export interface SkillToolEntry {
    id: number;
    item?: string;
    rank?: number;
    wieldAttack?: number | null;
    paramLevelrequire?: number | null;
    woodcuttingLevel?: number | null;
    miningLevel?: number | null;
}

export interface SkillToolsCatalog {
    axes: SkillToolEntry[];
    pickaxes: SkillToolEntry[];
    records: unknown[];
}

let cachedItems: readonly Item[] | undefined;
let cachedGear: readonly Gear[] | undefined;
let cachedNpcs: readonly Npc[] | undefined;
let cachedShops: readonly Shop[] | undefined;
let cachedDoors: readonly CatalogDoor[] | undefined;
let cachedSkillTools: SkillToolsCatalog | undefined;
let cachedBanks: readonly BankRecord[] | undefined;

let cachedItemsById: ReadonlyMap<number, Item> | undefined;
let cachedItemsByDebug: ReadonlyMap<string, Item> | undefined;
let cachedGearById: ReadonlyMap<number, Gear> | undefined;
let cachedGearByDebug: ReadonlyMap<string, Gear> | undefined;
let cachedNpcsByDebug: ReadonlyMap<string, Npc> | undefined;
let cachedShopsByInv: ReadonlyMap<string, Shop> | undefined;
let cachedOpenBanks: readonly BankRecord[] | undefined;

export function clearRuntimeCatalogCache(): void {
    cachedItems = undefined;
    cachedGear = undefined;
    cachedNpcs = undefined;
    cachedShops = undefined;
    cachedDoors = undefined;
    cachedSkillTools = undefined;
    cachedBanks = undefined;
    cachedItemsById = undefined;
    cachedItemsByDebug = undefined;
    cachedGearById = undefined;
    cachedGearByDebug = undefined;
    cachedNpcsByDebug = undefined;
    cachedShopsByInv = undefined;
    cachedOpenBanks = undefined;
}

export function loadItems(): readonly Item[] {
    return cachedItems ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'items.json'), 'utf8')) as Item[];
}

export function loadGearCatalog(): readonly Gear[] {
    return cachedGear ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'gear.json'), 'utf8')) as Gear[];
}

export function loadNpcs(): readonly Npc[] {
    return cachedNpcs ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'npcs.json'), 'utf8')) as Npc[];
}

export function loadShops(): readonly Shop[] {
    return cachedShops ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'shops.json'), 'utf8')) as Shop[];
}

export function loadDoors(): readonly CatalogDoor[] {
    return cachedDoors ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'doors.json'), 'utf8')) as CatalogDoor[];
}

export function loadSkillTools(): SkillToolsCatalog {
    return cachedSkillTools ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'skill-tools.json'), 'utf8')) as SkillToolsCatalog;
}

export function loadBanks(): readonly BankRecord[] {
    return cachedBanks ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'banks.json'), 'utf8')) as BankRecord[];
}

export function openBanks(): readonly BankRecord[] {
    return cachedOpenBanks ??= loadBanks().filter(b => b.requires.some(r => r.length === 0));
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

export function npcsByDebugname(): ReadonlyMap<string, Npc> {
    if (!cachedNpcsByDebug) {
        const m = new Map<string, Npc>();
        for (const n of loadNpcs()) if (!m.has(n.debugname)) m.set(n.debugname, n);
        cachedNpcsByDebug = m;
    }
    return cachedNpcsByDebug;
}

export function shopsByInv(): ReadonlyMap<string, Shop> {
    if (!cachedShopsByInv) {
        const m = new Map<string, Shop>();
        for (const s of loadShops()) if (!m.has(s.inv)) m.set(s.inv, s);
        cachedShopsByInv = m;
    }
    return cachedShopsByInv;
}
