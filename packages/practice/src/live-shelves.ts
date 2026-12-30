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
        const m = FIXED_SHELF.exec(part);
        if (!m) throw Error(`${SHELVES_ENV} takes 1, or <inv>:<item id>=<count> with commas between them`);
        (shelves[m[1]!] ??= {})[m[2]!] = { every: 0, seen: [Number(m[3])] };
    }
    return shelves;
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
    const World = (await load('src/engine/World.ts')).default as { currentTick: number; invs: Set<ShelfInventory>; playerLoop: { all(): Iterable<ShopVisitor> }; processCleanup?: () => void };
    const InvType = (await load('src/cache/config/InvType.ts')).default as { get(id: number): { debugname: string | null; stockcount: ArrayLike<number> | null } };
    const cleanup = World.processCleanup;
    if (!cleanup) throw Error('the engine has no processCleanup to wrap');
    const shelves = fixedShelves(process.env[ENGINE_SHELVES_ENV]!) ?? JSON.parse(readFileSync(SHELVES_FILE, 'utf8')) as Shelves;
    // Each seed and each bench case meets other shelves, and a repeat of the case meets the same ones.
    const random = shelfRandom(`${process.env.SIM_SEED ?? 0} ${basename(process.env.SIM_TRACE_FILE ?? '')}`);
    const buy = shelfBuyers(shelves, type => InvType.get(type)?.debugname, (type, slot) => InvType.get(type).stockcount?.[slot] ?? 0, random);
    const visits = shopVisits(type => InvType.get(type)?.debugname ?? '', shelves);
    World.processCleanup = function (this: typeof World) {
        buy(World.invs, World.currentTick);
        for (let n = visits(World.playerLoop.all()); n > 0; n--) countEvent('shelves');
        cleanup.call(World);
    };
    console.log(`SIM_LIVE_SHELVES ${Object.keys(shelves).length} shops`);
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_SHELVES_ENV]) await install(process.cwd());
