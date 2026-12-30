// Which shopkeeper sells an item, and where they stand. A shop is an .inv with stock lines (knowledge/shops.json); an
// NPC owns it through `param=owned_shop,<inv>` in its config block (content scripts/shop/scripts/shop.rs2 opens
// npc_param(owned_shop)); knowledge/npcs.json gives the NPC's spawn tiles and config line.
import { readFileSync, statSync } from 'node:fs';
import { LEVEL_STEP } from './spawn-index';
import { join, resolve } from 'node:path';
import { writeAtomicFile } from './atomic-file';
import type { Tile } from './world';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
const content = join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content');
export const DEFAULT_SHOP_CACHE = join(repoRoot, '.practice', 'cache', 'shop-sellers.json');
// `title` is the shop window's title (npc param shop_title), the key of the shop's open record (shop-seen.ts).
export type ShopSeller = { shop: string; npc: string; npcId: number; spawns: Tile[]; stock: number; restockTicks?: number; title?: string };

// Entrana's sellers (Frincos's herblore shop, 2808,3342), Mage Arena cellar sellers (Lundail, 2534,4714), Lighthouse
// sellers (Jossik, 2509,3639,1), Ape Atoll sellers (Tutab, 2757,2770) and Port Phasmatys sellers sit off ordinary surface routing and AcquireItem's offMap check excludes them.
export const ENTRANA = { minX: 2798, maxX: 2878, minZ: 3326, maxZ: 3394 };
export const MAGE_ARENA_CELLAR = { minX: 2500, maxX: 2580, minZ: 4650, maxZ: 4780 };
export const LIGHTHOUSE = { minX: 2500, maxX: 2520, minZ: 3625, maxZ: 3650 };
export const APE_ATOLL = { minX: 2685, maxX: 2820, minZ: 2685, maxZ: 2820 };
export const isEntrana = (t: Tile) => t.level === 0 && t.x >= ENTRANA.minX && t.x <= ENTRANA.maxX && t.z >= ENTRANA.minZ && t.z <= ENTRANA.maxZ;
export const isMageArenaCellar = (t: Tile) => t.level === 0 && t.x >= MAGE_ARENA_CELLAR.minX && t.x <= MAGE_ARENA_CELLAR.maxX && t.z >= MAGE_ARENA_CELLAR.minZ && t.z <= MAGE_ARENA_CELLAR.maxZ;
export const isLighthouse = (t: Tile) => t.x >= LIGHTHOUSE.minX && t.x <= LIGHTHOUSE.maxX && t.z >= LIGHTHOUSE.minZ && t.z <= LIGHTHOUSE.maxZ;
export const isApeAtoll = (t: Tile) => t.x >= APE_ATOLL.minX && t.x <= APE_ATOLL.maxX && t.z >= APE_ATOLL.minZ && t.z <= APE_ATOLL.maxZ;
// The barrier of Port Phasmatys opens for 2 ectotokens and an amulet of ghostspeak, or after Ghosts Ahoy (ghost_guard.rs2).
export const PORT_PHASMATYS = { minX: 3650, maxX: 3711, minZ: 3456, maxZ: 3510 };
export const isPortPhasmatys = (t: Tile) => t.x >= PORT_PHASMATYS.minX && t.x <= PORT_PHASMATYS.maxX && t.z >= PORT_PHASMATYS.minZ && t.z <= PORT_PHASMATYS.maxZ;
export const offMap = (t: Tile) => isEntrana(t) || isMageArenaCellar(t) || isLighthouse(t) || isApeAtoll(t) || isPortPhasmatys(t);
// The bartender of the desert Bandit Camp refuses a trade before Desert Treasure sends the player to him (dt_bandits.rs2).
const SHUT_SHOPS: ReadonlySet<string> = new Set(['fd_bandit_bar']);
// NPCs that call ~openshop(...) in their script without setting param=owned_shop in .npc.
const SCRIPT_SHOPS: Readonly<Record<number, { shop: string; title: string }>> = {
    545: { shop: 'craftingshop2', title: 'Dommiks Crafting Store.' },
    546: { shop: 'memberstaffshop', title: "Zaff's Superior Staffs!" },
    585: { shop: 'craftingshop', title: 'Rommiks Crafty Supplies.' },
};
type ShopCache = { v: 8; stamps: [string, string][]; entries: [string, ShopSeller[]][] };
const fileStamp = (file: string): string => {
    try { const st = statSync(file); return `${st.size}:${st.mtimeMs}`; } catch { return 'missing'; }
};
let index: Map<string, ShopSeller[]> | undefined;
export function shopSellers(cacheFile = DEFAULT_SHOP_CACHE, shopsFile = join(repoRoot, 'knowledge/shops.json'), npcsFile = join(repoRoot, 'knowledge/npcs.json'), contentDir = content): Map<string, ShopSeller[]> {
    const isDefault = cacheFile === DEFAULT_SHOP_CACHE && shopsFile === join(repoRoot, 'knowledge/shops.json') && npcsFile === join(repoRoot, 'knowledge/npcs.json') && contentDir === content;
    if (isDefault && index) return index;
    const shopsStamp = fileStamp(shopsFile), npcsStamp = fileStamp(npcsFile);
    if (cacheFile) {
        try {
            const parsed = JSON.parse(readFileSync(cacheFile, 'utf8')) as ShopCache;
            if (parsed?.v === 8 && Array.isArray(parsed.stamps) && Array.isArray(parsed.entries)
                && parsed.stamps.length >= 2 && parsed.stamps[0]![0] === 'shops' && parsed.stamps[0]![1] === shopsStamp
                && parsed.stamps[1]![0] === 'npcs' && parsed.stamps[1]![1] === npcsStamp) {
                let fresh = true;
                for (let i = 2; i < parsed.stamps.length; i++) {
                    const [rel, stamp] = parsed.stamps[i]!;
                    if (fileStamp(join(contentDir, rel)) !== stamp) { fresh = false; break; }
                }
                if (fresh) {
                    const loaded = new Map<string, ShopSeller[]>(parsed.entries);
                    if (isDefault) index = loaded;
                    return loaded;
                }
            }
        } catch { /* cache miss */ }
    }
    const shops = JSON.parse(readFileSync(shopsFile, 'utf8')) as { inv: string; stock: { item: string; count: number; restockTicks?: number | null }[] }[];
    const npcs = JSON.parse(readFileSync(npcsFile, 'utf8')) as { id: number; name: string; src: string; spawns?: Tile[] }[];
    const files = new Map<string, string[] | null>(), owners = new Map<string, { npc: string; npcId: number; spawns: Tile[]; title?: string }[]>();
    const stamps: [string, string][] = [['shops', shopsStamp], ['npcs', npcsStamp]];
    for (const n of npcs) {
        if (!n.spawns?.length || !n.src) continue;
        const colon = n.src.lastIndexOf(':');
        if (colon < 0) continue;
        const rel = n.src.slice(0, colon), lineIdx = Number(n.src.slice(colon + 1));
        if (!Number.isInteger(lineIdx)) continue;
        let lines = files.get(rel);
        if (lines === undefined) {
            const fullPath = join(contentDir, rel);
            stamps.push([rel, fileStamp(fullPath)]);
            try {
                const raw = readFileSync(fullPath, 'utf8');
                lines = raw.includes('owned_shop') ? raw.split(/\r?\n/) : null;
            } catch {
                lines = null;
            }
            files.set(rel, lines);
        }
        if (!lines) {
            const scriptShop = SCRIPT_SHOPS[n.id];
            if (scriptShop) {
                let list = owners.get(scriptShop.shop);
                if (!list) { list = []; owners.set(scriptShop.shop, list); }
                list.push({ npc: n.name, npcId: n.id, spawns: n.spawns, title: scriptShop.title });
            }
            continue;
        }
        let shop: string | undefined, title: string | undefined, talks = false, trades = false;
        for (let i = lineIdx; i < lines.length; i++) {
            const line = lines[i]!;
            if (line.startsWith('[')) break;
            // openShop clicks Trade (or Buy): a keeper whose shop opens from his talk alone, as Ali Morrisane, is no seller.
            if (/^op\d=/.test(line)) { if (/^op\d=(Trade|Buy)$/i.test(line.trim())) trades = true; else talks = true; }
            if (line.startsWith('param=shop_title,')) title = line.slice(17).trim();
            if (!line.startsWith('param=owned_shop,')) continue;
            shop = line.slice(17).match(/^[a-z0-9_]+/)?.[0] ?? shop;
        }
        if (!shop && SCRIPT_SHOPS[n.id]) {
            shop = SCRIPT_SHOPS[n.id]!.shop;
            title ??= SCRIPT_SHOPS[n.id]!.title;
        }
        if (shop && (trades || !talks) && !SHUT_SHOPS.has(shop)) {
            let list = owners.get(shop);
            if (!list) { list = []; owners.set(shop, list); }
            list.push({ npc: n.name, npcId: n.id, spawns: n.spawns, ...(title ? { title } : {}) });
        }
    }
    const built = new Map<string, ShopSeller[]>();
    for (const s of shops) for (const o of owners.get(s.inv) ?? []) {
        if (o.spawns.every(offMap)) continue;
        for (const st of s.stock) {
            let list = built.get(st.item);
            if (!list) { list = []; built.set(st.item, list); }
            list.push({ shop: s.inv, npc: o.npc, npcId: o.npcId, spawns: o.spawns, stock: st.count, ...(st.restockTicks ? { restockTicks: st.restockTicks } : {}), ...(o.title ? { title: o.title } : {}) });
        }
    }
    if (cacheFile) {
        try { writeAtomicFile(cacheFile, JSON.stringify({ v: 8, stamps, entries: [...built.entries()] }), { ensureDir: true }); }
        catch { /* optional cache */ }
    }
    if (isDefault) index = built;
    return built;
}

// Sellers nearest first by straight-line distance, a floor between counting LEVEL_STEP tiles (the route search judges
// the real walk, and the far walk takes the hubs toward the ground beneath an upstairs seller): Hudo's onions are on
// the Grand Tree's first floor.
const distance = (t: Tile, at: Tile) => Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z)) + LEVEL_STEP * Math.abs(t.level - at.level);
export function sellersByDistance(item: string, at: Tile): (ShopSeller & { tile: Tile })[] {
    const out: (ShopSeller & { tile: Tile; d: number })[] = [];
    for (const s of shopSellers().get(item) ?? []) for (const t of s.spawns)
        if (s.stock >= 1) out.push({ ...s, tile: t, d: distance(t, at) });
    return out.sort((a, b) => a.d - b.d).map(({ d: _d, ...s }) => s);
}

// The seller nearest `at` by the same measure.
export function nearestSeller(item: string, at: Tile): (ShopSeller & { tile: Tile }) | null {
    let best: (ShopSeller & { tile: Tile }) | null = null, d = Infinity;
    for (const s of shopSellers().get(item) ?? []) for (const t of s.spawns) {
        if (s.stock < 1) continue;
        const k = distance(t, at);
        if (k < d) { d = k; best = { ...s, tile: t }; }
    }
    return best;
}

/** The restock ticks of one unit in the shop of this SHOP_SEEN key, or the fastest shelf of the item when the index leaves the shop out (offMap). */
export function restockTicksAt(shopKey: string, itemId: number, slug: (title: string) => string): number | null {
    const items = JSON.parse(readFileSync(join(repoRoot, 'knowledge/items.json'), 'utf8')) as { id: number; debugname: string }[];
    const item = items.find(i => i.id === itemId)?.debugname;
    if (!item) return null;
    const at = shopSellers().get(item)?.find(s => s.title && slug(s.title) === shopKey);
    if (at) return at.restockTicks ?? null;
    const shops = JSON.parse(readFileSync(join(repoRoot, 'knowledge/shops.json'), 'utf8')) as { stock: { item: string; restockTicks?: number | null }[] }[];
    const rates = shops.flatMap(s => s.stock.filter(l => l.item === item && l.restockTicks).map(l => l.restockTicks!));
    return rates.length ? Math.min(...rates) : null;
}

/** The shelf of an item at one NPC's shop: its full stock and the ticks per restocked unit, or null when not sold there. */
export function sellerShelf(npcId: number, item: string): { stock: number; restockTicks: number | null } | null {
    const s = shopSellers().get(item)?.find(x => x.npcId === npcId);
    return s ? { stock: s.stock, restockTicks: s.restockTicks ?? null } : null;
}
