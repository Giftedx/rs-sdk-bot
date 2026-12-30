// Practice-only: other players buy from the shop shelves, as on the live server. A practice world has one player, so its
// shelves are full: a route that needs a camped shelf passes there, and stops or takes a longer way live.
// stack.ts preloads this module into a local practice engine when SIM_LIVE_SHELVES=1.
//
// Each shelf of live-shelves.json starts at the count of a random live look at it. The engine restocks it at the shop's own
// rate. A buyer comes after `every` ticks on average and buys the shelf down to the count of a random lower live look.
// tools/live-shelves.ts fits `every`, so that the counts over a run match the live looks.
// No pinned source changes: the module wraps one method of the engine's World. The full count, and so the price of each
// unit, stay those of the shop.
//
// A probe or a whole route takes it as a setting: tools/hosted-route.ts --args "... --set SIM_LIVE_SHELVES=1".
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { countEvent } from './world-events';

export const SHELVES_ENV = 'SIM_LIVE_SHELVES';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_LIVE_SHELVES and may import this module. */
export const ENGINE_SHELVES_ENV = 'SIM_ENGINE_LIVE_SHELVES';
export const SHELVES_FILE = resolve(import.meta.dir, 'live-shelves.json');

/** `seen`: the counts of the live looks in rising order, at equal steps of their share. `every`: mean ticks between buyers, 0 for none. */
export interface LiveShelf { readonly every: number; readonly seen: readonly number[] }
/** For each shop (.inv name) and item id. */
export type Shelves = Readonly<Record<string, Readonly<Record<string, LiveShelf>>>>;

/** Shelves that a bench case or a probe (scripts/measure/route-probe.ts PROBE_SETS) holds at a count: `<inv>:<item id>=<count>`, with commas between them. No other shelf changes. */
const FIXED_SHELF = /^(\w+):(\d+)=(\d+)$/;
export function fixedShelves(value: string): Shelves | null {
    if (value === '1') return null;
    const shelves: Record<string, Record<string, LiveShelf>> = {};
    for (const part of value.split(',')) {
        if (part === '1' || firstLook(part) || HELD_SHELF.test(part)) continue;
        const m = FIXED_SHELF.exec(part);
        if (!m) throw Error(`${SHELVES_ENV} takes 1, <inv>:<item id>=<count>, <inv>:<item id>:<count> or first<sellers>:<count>, with commas between them`);
        (shelves[m[1]!] ??= {})[m[2]!] = { every: 0, seen: [Number(m[3])] };
    }
    return shelves;
}

/** `<inv>:<item id>:<count>`: that one line stands at the count until a player first opens the shop. */
const HELD_SHELF = /^(\w+):(\d+):(\d+)$/;
export const heldShelves = (value: string): Map<string, number> => new Map(value.split(',').flatMap(part => {
    const m = HELD_SHELF.exec(part);
    return m ? [[`${m[1]}:${m[2]}`, Number(m[3])] as const] : [];
}));

/**
 * `first1:0`: each item that only one shop sells stands at 0 until a player first opens that shop. Then the shop's own rate fills
 * the shelf. `first2` takes the items of up to two shops. The hard case for a purchase that a step cannot go on without.
 */
export function firstLook(value: string): { sellers: number; count: number } | null {
    const m = /(?:^|,)first([1-9]):(\d{1,3})(?=,|$)/.exec(value);
    return m && { sellers: Number(m[1]), count: Number(m[2]) };
}
interface StockType { debugname: string | null; restock: boolean; allstock: boolean; stockobj: ArrayLike<number> | null; stockcount: ArrayLike<number> | null; stockrate: ArrayLike<number> | null }
/** The stock lines that a first look finds at `count`: `<inv>:<item id>`. A line with no restock or no more units than that keeps its count. */
export function firstLookLines(types: readonly StockType[], first: { sellers: number; count: number }): Set<string> {
    const shops = types.filter(t => t.debugname && t.restock && t.stockobj), sellers = new Map<number, Set<string>>();
    for (const t of shops) for (const id of Array.from(t.stockobj!)) sellers.set(id, (sellers.get(id) ?? new Set()).add(t.debugname!));
    return new Set(shops.flatMap(t => Array.from(t.stockobj!).flatMap((id, i) =>
        sellers.get(id)!.size <= first.sellers && t.stockcount![i]! > first.count && t.stockrate![i]! > 0 ? [`${t.debugname}:${id}`] : [])));
}

/** One call for each world tick: holds each line at its count until `looked` says that a player has the shop open. */
export function holdFirstLook(lines: ReadonlyMap<string, number>, nameOf: (type: number) => string | null | undefined, looked: (type: number) => boolean) {
    const open = new Set<number>();
    return (invs: ReadonlySet<ShelfInventory>): void => {
        for (const inv of invs) {
            if (open.has(inv.type)) continue;
            if (looked(inv.type)) { open.add(inv.type); continue; }
            const name = nameOf(inv.type);
            inv.items.forEach((item, slot) => {
                const count = item ? lines.get(`${name}:${item.id}`) : undefined;
                if (count !== undefined && item!.count > count) inv.set(slot, { id: item!.id, count });
            });
        }
    };
}

export function shelvesOn(value: string | undefined): boolean {
    if (value) fixedShelves(value);
    return !!value;
}

/** A repeatable source of numbers from 0 to 1 (mulberry32). The engine's own Math.random must not move with the buyers. */
export function shelfRandom(text: string): () => number {
    let a = 2166136261;
    for (const c of text) a = Math.imul(a ^ c.charCodeAt(0), 16777619);
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The ticks until the next buyer: buyers come at random, at the mean gap `every`. */
export const nextBuyer = (every: number, random: () => number): number =>
    every > 0 ? Math.max(1, Math.round(-every * Math.log(1 - random()))) : Infinity;

/** What a buyer leaves of `count` units: the count of a random live look below it, or all of them when no look is lower. */
export function buyDown(seen: readonly number[], count: number, random: () => number): number {
    let lower = 0;
    while (lower < seen.length && seen[lower]! < count) lower++;
    return lower ? seen[Math.floor(random() * lower)]! : count;
}

interface Item { id: number; count: number }
export interface ShelfInventory { type: number; items: (Item | null)[]; set(slot: number, item: Item | null): void }

/** One call for each world tick, before the restock. A new set of inventories (a content reload) starts again. */
export function shelfBuyers(shelves: Shelves, nameOf: (type: number) => string | null | undefined, fullOf: (type: number, slot: number) => number, random: () => number) {
    let first: ShelfInventory | undefined;
    let camped: { inv: ShelfInventory; slot: number; id: number; full: number; live: LiveShelf; next: number }[] = [];
    return (invs: ReadonlySet<ShelfInventory>, tick: number): void => {
        if (!invs.size) return;
        if (!first || !invs.has(first)) {
            camped = [];
            for (const inv of invs) {
                const shop = shelves[nameOf(inv.type) ?? ''];
                if (shop) inv.items.forEach((item, slot) => {
                    const live = item && shop[item.id];
                    if (!live) return;
                    const start = live.seen[Math.floor(random() * live.seen.length)]!;
                    inv.set(slot, { id: item.id, count: Math.min(item.count, start) });
                    camped.push({ inv, slot, id: item.id, full: fullOf(inv.type, slot), live, next: tick + nextBuyer(live.every, random) });
                });
            }
            first = camped[0]?.inv ?? invs.values().next().value;
            return;
        }
        for (const s of camped) {
            const item = s.inv.items[s.slot];
            if (!item || item.id !== s.id) continue;
            let left = item.count;
            // No live look is above the highest one. Units that a player sold above the full count are not a restock.
            if (left <= s.full) left = Math.min(left, s.live.seen.at(-1)!);
            if (tick >= s.next) {
                left = buyDown(s.live.seen, left, random);
                s.next = tick + nextBuyer(s.live.every, random);
            }
            if (left !== item.count) s.inv.set(s.slot, { id: s.id, count: left });
        }
    };
}

interface ShopVisitor { username: string; invListeners: readonly { type: number }[] }

/** How many players opened a shop with live buyers since the last tick. A buyer in a shop that nobody opens is no event of the case. */
export function shopVisits(nameOf: (type: number) => string, shelves: Shelves): (players: Iterable<ShopVisitor>) => number {
    let open = new Set<string>();
    return players => {
        const now = new Set<string>();
        for (const p of players) for (const { type } of p.invListeners) if (shelves[nameOf(type)]) now.add(`${p.username} ${type}`);
        const fresh = [...now].filter(k => !open.has(k)).length;
        open = now;
        return fresh;
    };
}

async function install(engineRoot: string) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as { currentTick: number; invs: Set<ShelfInventory>; players: ({ invListeners: { type: number }[] } | null | undefined)[]; playerLoop: { all(): Iterable<ShopVisitor> }; processCleanup?: () => void };
    const InvType = (await load('src/cache/config/InvType.ts')).default as { configs: StockType[]; get(id: number): StockType };
    const cleanup = World.processCleanup;
    if (!cleanup) throw Error('the engine has no processCleanup to wrap');
    const value = process.env[ENGINE_SHELVES_ENV]!, first = firstLook(value);
    const live = value.split(',').includes('1') ? JSON.parse(readFileSync(SHELVES_FILE, 'utf8')) as Shelves : {};
    const shelves: Shelves = { ...live, ...fixedShelves(value.split(',').filter(p => p !== '1').join(',') || '1') };
    const lines = new Map([...(first ? [...firstLookLines(InvType.configs, first)].map(line => [line, first.count] as const) : []), ...heldShelves(value)]);
    const hold = lines.size > 0 && holdFirstLook(lines, type => InvType.get(type)?.debugname,
        type => World.players.some(p => p?.invListeners.some(l => l.type === type)));
    // Each seed and each bench case meets other shelves, and a repeat of the case meets the same ones.
    const random = shelfRandom(`${process.env.SIM_SEED ?? 0} ${basename(process.env.SIM_TRACE_FILE ?? '')}`);
    const buy = shelfBuyers(shelves, type => InvType.get(type)?.debugname, (type, slot) => InvType.get(type).stockcount?.[slot] ?? 0, random);
    const visits = shopVisits(type => InvType.get(type)?.debugname ?? '', shelves);
    World.processCleanup = function (this: typeof World) {
        buy(World.invs, World.currentTick);
        if (hold) hold(World.invs);
        for (let n = visits(World.playerLoop.all()); n > 0; n--) countEvent('shelves');
        cleanup.call(World);
    };
    console.log(`SIM_LIVE_SHELVES ${Object.keys(shelves).length} shops`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_SHELVES_ENV]) await install(process.cwd());
