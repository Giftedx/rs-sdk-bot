// Every shop open, with the whole shelf, from every login (packages/core/src/bot/open.ts). Shop stock is shared by all
// players on the world, so the record of past opens gives the chance that a shop has an item when an account gets
// there. A plan uses that chance to decide whether a shop visit pays (shouldLookInShop); with no record it plans the
// item as if the shelf is empty.
// The open.ts tick hook prints `SHOP_SEEN {...}` and appends the same record to <sim|live>/shop-seen/<shop>.jsonl, and in a
// practice chain to sim/shop-seen/worlds/<login>/<shop>.jsonl.
// A file over SHOP_SEEN_MAX_BYTES keeps its newest SHOP_SEEN_KEEP_LINES lines.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalServer } from './localserver';
import { liveRoot, repoRoot, simBotsDir, simRoot } from './practice-paths';
import { relogTicksPerBoard } from './relog-cost';
import { shelfClock, shelfWorlds, type ShelfWorld } from './shop-memory';

export type ShopSeenItem = { readonly id: number; readonly name: string; readonly count: number };
/** `at` is the shelf clock (shop-memory.ts shelfClock): each age of a look compares it with that clock. */
export type ShopSeen = { readonly at: number; readonly tick: number; readonly bot: string; readonly shop: string; readonly items: readonly ShopSeenItem[] };
type ShopView = { isOpen?: boolean; title?: string; shopItems?: readonly { id: number; name: string; count: number }[] } | null | undefined;

export const SHOP_SEEN_MAX_BYTES = 2_000_000;
export const SHOP_SEEN_KEEP_LINES = 2_000;

/** The file key of a shop title: "Aubury's Rune Shop." gives "auburys-rune-shop". */
export const shopSlug = (title: string): string =>
    title.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'shop';

export const shopSeenDir = (server: string, base = repoRoot): string =>
    join(isLocalServer(server) ? simRoot(base) : liveRoot(base), 'shop-seen');

/**
 * Reads the shop part of each tick's state. Returns a record on the first tick a shop shows its shelf, and again only
 * after it closes or another shop opens. The open interface can arrive a tick before its items, so a shelf with no
 * items waits for the next tick.
 */
export function shopSeenWatcher(bot: string, now: () => number = shelfClock) {
    let open: string | null = null;
    return (shop: ShopView, tick: number): ShopSeen | null => {
        const title = shop?.isOpen ? (shop.title ?? '') : null;
        if (title === null) { open = null; return null; }
        if (open === title) return null;
        const items = (shop?.shopItems ?? []).filter(Boolean);
        if (!items.length) return null;
        open = title;
        return { at: now(), tick, bot, shop: shopSlug(title), items: items.map(i => ({ id: i.id, name: i.name, count: i.count })) };
    };
}

/** The shelves that the steps of this process looked at: a row runs its steps, and each new try of one, in one process. */
interface ShelfLook { at: number; items: readonly ShopSeenItem[]; short: Map<number, number> }
const looks = new Map<string, Map<string, ShelfLook>>();
const lastShop = new Map<string, string>();
/** A shelf that holds fewer units than a step needs: `missing` units to buy, and the `left` that it still shows. */
export interface ShortShelf { shop: string; id: number; name: string; missing: number; left?: number }
/** The last failure of each bot that a short shelf caused, with its exact text (shelfStop). */
const stops = new Map<string, { at: number; text: string; shelf: ShortShelf }>();

/** One tick with a shop open. */
export function noteShelf(bot: string, shop: ShopView, now = Date.now()): void {
    if (!shop?.isOpen || !shop.shopItems?.length) return;
    bot = bot.toLowerCase();
    const slug = shopSlug(shop.title ?? ''), own = looks.get(bot) ?? new Map<string, ShelfLook>();
    own.set(slug, { at: now, items: shop.shopItems, short: own.get(slug)?.short ?? new Map() });
    looks.set(bot, own);
    lastShop.set(bot, slug);
}

/** The units of `id` that a buyer still wants from the shop it opened last; 0 when it has them all. */
export function noteShort(bot: string | undefined, id: number, missing: number): void {
    const own = bot?.toLowerCase() ?? '';
    const short = looks.get(own)?.get(lastShop.get(own) ?? '')?.short;
    if (missing > 0) short?.set(id, missing);
    else short?.delete(id);
}

const shortShelf = (shop: string, i: ShopSeenItem, missing: number): ShortShelf => ({ shop, id: i.id, name: i.name, missing, ...(i.count > 0 ? { left: i.count } : {}) });

/**
 * Marks a failure that a shelf caused: `throw Error(shelfStop(bot, id, missing, text))`. Returns `text`. The row then waits
 * logged out for the restock and plays the step again. No mark when no shop that the bot opened lists the item, or when the
 * newest look at it holds enough: the step then fails at once.
 */
export function shelfStop(bot: string | undefined, id: number, missing: number, text: string): string {
    const own = bot?.toLowerCase() ?? '';
    const [shop, look] = [...(looks.get(own) ?? [])].filter(([, l]) => l.items.some(i => i.id === id)).sort((a, b) => b[1].at - a[1].at)[0] ?? [];
    const item = look?.items.find(i => i.id === id);
    if (shop && look && item && item.count < missing) stops.set(own, { at: look.at, text, shelf: shortShelf(shop, item, missing) });
    else stops.delete(own);
    return text;
}

/** An item in a failure text, by its name ("failed to buy antipoison" is Antipoison(3)), as a short count ("missing 175:1") or by its id ("short for 175"). */
const names = (text: string, { id, name }: ShopSeenItem): boolean => {
    if (new RegExp(`(?:^|[\\s,])${id}:\\d|\\b(?:for|item|tool|refused|stock|not bought|purchase|unobserved) ${id}\\b`).test(text)) return true;
    const bare = name.toLowerCase().replace(/\s*\(\d+\)$/, '');
    return bare.length > 2 && new RegExp(`(?:^|[^a-z])${bare.replace(/[^a-z0-9]+/g, '[^a-z0-9]+')}s?(?:[^a-z]|$)`).test(text.toLowerCase());
};

/**
 * The short shelf that ended a step in a shop that it opened since `since`: the one that shelfStop marked, else an item that
 * the failure text names, with no unit left or with fewer than the units that a purchase did not get. The last shop comes
 * first. Null when no shelf explains the failure.
 */
export function emptyShelfOf(bot: string, text: string, since: number): ShortShelf | null {
    const stop = stops.get(bot.toLowerCase());
    if (stop && stop.at >= since && text.includes(stop.text)) return stop.shelf;
    const own = [...(looks.get(bot.toLowerCase()) ?? [])].filter(([, l]) => l.at >= since).sort((a, b) => b[1].at - a[1].at);
    for (const [shop, l] of own) for (const i of l.items) {
        const missing = l.short.get(i.id) ?? 1;
        if (i.count >= missing || !names(text, i)) continue;
        return shortShelf(shop, i, missing);
    }
    return null;
}

/**
 * The folders of the looks that a reader of `server` takes, the one that a new look goes to last. A practice chain plays a
 * world of its own, so each login of it has a folder, and no other chain on this host reads it or cuts its files short.
 */
function lookFolders(server: string, base: string): { dir: string; until: number }[] {
    const dir = shopSeenDir(server, base), worlds: readonly ShelfWorld[] | undefined = isLocalServer(server) ? shelfWorlds() : undefined;
    return worlds?.map(w => ({ dir: join(dir, 'worlds', w.id), until: w.until })) ?? [{ dir, until: Infinity }];
}

/** The looks of a practice login go this long after the last login that used them: the one that wrote them, or one that plays on from its save. */
const WORLD_KEEP_MS = 7 * 24 * 3_600_000;
function dropOldWorlds(worlds: string): void {
    for (const id of readdirSync(worlds)) {
        const dir = join(worlds, id);
        try { if (statSync(dir).mtimeMs < Date.now() - WORLD_KEEP_MS) rmSync(dir, { recursive: true, force: true }); } catch { /* another process took it */ }
    }
}

export function appendShopSeen(server: string, rec: ShopSeen, base = repoRoot): void {
    const folders = lookFolders(server, base), { dir } = folders.at(-1)!, first = !existsSync(dir);
    mkdirSync(dir, { recursive: true });
    if (first && dir !== shopSeenDir(server, base)) {
        const now = new Date();
        for (const used of folders) if (existsSync(used.dir)) utimesSync(used.dir, now, now);
        dropOldWorlds(join(dir, '..'));
    }
    const file = join(dir, `${rec.shop}.jsonl`);
    appendFileSync(file, `${JSON.stringify(rec)}\n`);
    if (statSync(file).size > SHOP_SEEN_MAX_BYTES) {
        const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
        writeFileSync(file, `${lines.slice(-SHOP_SEEN_KEEP_LINES).join('\n')}\n`);
    }
}

export function readShopSeen(server: string, shop: string, base = repoRoot): ShopSeen[] {
    return lookFolders(server, base).flatMap(({ dir, until }) => readLooks(join(dir, `${shopSlug(shop)}.jsonl`)).filter(r => r.at <= until));
}

function readLooks(file: string): ShopSeen[] {
    if (!existsSync(file)) return [];
    const out: ShopSeen[] = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue;
        try { out.push(JSON.parse(line) as ShopSeen); } catch { /* a torn last line */ }
    }
    return out;
}

/**
 * The chance that the shop has `itemId` in stock, from the opens since `since` (ms): the share of opens that listed
 * it with a count above 0. With no open on record the chance is 0, so the plan treats the shelf as empty.
 */
export function stockChance(seen: readonly ShopSeen[], itemId: number, since = -Infinity): { chance: number; opens: number } {
    const recent = seen.filter(r => r.at >= since);
    if (!recent.length) return { chance: 0, opens: 0 };
    const stocked = recent.filter(r => r.items.some(i => i.id === itemId && i.count > 0)).length;
    return { chance: stocked / recent.length, opens: recent.length };
}

/** A shop visit pays when the expected ticks it saves are more than the detour and the open cost. */
export function shouldLookInShop(o: { chance: number; ticksSaved: number; detourTicks: number; openTicks: number }): boolean {
    return o.chance * o.ticksSaved > o.detourTicks + o.openTicks;
}

/**
 * The opens on record for an account's world: a practice account (a .practice/sim/bots/<name>/bot.env, the rule of
 * bot/open.ts) reads the practice records, any other account the live ones.
 */
export function readShopSeenFor(account: string, shop: string, base = repoRoot): ShopSeen[] {
    const practice = existsSync(join(simBotsDir(base), account, 'bot.env'));
    return readShopSeen(practice ? 'localhost:8888' : 'live', shop, base);
}

/** Live ticks run up to this part slower than LIVE_TICK_MS, so a refill counts only this much later. */
const REFILL_DRIFT = 0.01;
/** A server restart moves the refills, so a rise older than this says nothing about them. */
const REFILL_RECORD_MS = 48 * 3_600_000;

/**
 * Whether the looks prove a refill of `itemId` after the newest look. The server refills on fixed world ticks
 * (World.ts: tick % stockrate === 0). A count that rose between two looks had a refill between them, and each later one
 * comes a whole number of periods after it.
 */
function refilledSince(seen: readonly ShopSeen[], itemId: number, last: number, now: number, periodMs: number): boolean {
    const looks = [...seen].filter(r => r.at >= now - REFILL_RECORD_MS).sort((a, b) => a.at - b.at)
        .map(r => ({ at: r.at, count: r.items.find(i => i.id === itemId)?.count ?? 0 }));
    return looks.some((b, i) => {
        const a = looks[i - 1];
        if (!a || b.count <= a.count) return false;
        const k = Math.floor((last - a.at) / periodMs) + 1;
        return b.at + k * periodMs * (1 + REFILL_DRIFT) <= now;
    });
}

/**
 * The units of `itemId` on the shelf now: the count of the newest look plus one unit for each `refillTicks` (the third
 * number of the item's stock line in the shop .inv) or one for a refill that older looks prove, at most `stock`. Null with
 * no look on record.
 */
export function shelfNow(seen: readonly ShopSeen[], itemId: number, o: { stock: number; refillTicks: number; now?: number; tickMs?: number }): number | null {
    const last = seen.reduce<ShopSeen | null>((a, r) => (!a || r.at >= a.at ? r : a), null);
    if (!last) return null;
    const count = last.items.find(i => i.id === itemId)?.count ?? 0;
    const now = o.now ?? shelfClock(), tickMs = o.tickMs ?? LIVE_TICK_MS;
    const refills = Math.floor(Math.max(0, now - last.at) / tickMs / o.refillTicks);
    return Math.min(o.stock, count + (refills || Number(refilledSince(seen, itemId, last.at, now, o.refillTicks * tickMs))));
}
const LIVE_TICK_MS = 400;

/** Fewer opens than this in the window give no chance: one lucky open is not a stocked shelf. */
export const SHOP_SEEN_MIN_OPENS = 3;
export const SHOP_SEEN_WINDOW_MS = 6 * 3_600_000;
export const SHOP_OPEN_TICKS = 3;
/**
 * The opens read when the window holds fewer than SHOP_SEEN_MIN_OPENS: the last ones of any age. A shelf that other
 * players camp stays camped. The live record of Jatix's vial (5 of 30 opens stocked) was all older than the window 13
 * hours after its last open, so the sweep read no record and took the nearest seller.
 */
export const SHOP_SEEN_RECENT_OPENS = 30;

/** stockChance over the window, or over the last SHOP_SEEN_RECENT_OPENS opens when the window holds too few. */
export function recentStockChance(seen: readonly ShopSeen[], itemId: number, now = shelfClock(), windowMs = SHOP_SEEN_WINDOW_MS): { chance: number; opens: number } {
    const inWindow = stockChance(seen, itemId, now - windowMs);
    if (inWindow.opens >= SHOP_SEEN_MIN_OPENS) return inWindow;
    return stockChance([...seen].filter(r => r.at <= now).sort((a, b) => a.at - b.at).slice(-SHOP_SEEN_RECENT_OPENS), itemId);
}

/**
 * The fewest ticks a gather must cost before a visit to this shop pays (shouldLookInShop at the detour and open cost):
 * a plan that compares source and shop distances takes the shop only past this reach. With no chance it is Infinity,
 * so the shop counts as empty.
 */
export function shopReach(o: { chance: number; detourTicks: number; openTicks?: number }): number {
    if (!(o.chance > 0) || !Number.isFinite(o.detourTicks)) return Infinity;
    return (o.detourTicks + (o.openTicks ?? SHOP_OPEN_TICKS)) / o.chance;
}

/**
 * The board ticks of one more look at an empty shelf from where the bot stands: the logged-out wait costs no board, then
 * a relog (relogTicksPerBoard) and an open. Live IronKilt plan-16-dig-site retried Jatix's empty vial shelf this way in
 * 6 and 4 logged-in ticks plus a relog.
 */
export const SHOP_RETRY_TICKS = relogTicksPerBoard() + SHOP_OPEN_TICKS;

/**
 * The expected cost of buying at a shop `travel` away whose shelf is stocked on a share `chance` of opens: the walk once,
 * then SHOP_RETRY_TICKS for each expected miss, (1 - chance) / chance. A shelf with no chance costs Infinity. At chance 1
 * it is the travel.
 */
export function shopVisitCost(o: { chance: number; travel: number }): number {
    if (!(o.chance > 0) || !Number.isFinite(o.travel)) return Infinity;
    const chance = Math.min(1, o.chance);
    return o.travel + ((1 - chance) / chance) * SHOP_RETRY_TICKS;
}

export function shopStockChanceFor(
    account: string,
    shop: string,
    itemId: number,
    opts?: { now?: number; windowMs?: number; minOpens?: number; base?: string },
): { chance: number; opens: number; knownEmpty: boolean } {
    const now = opts?.now ?? shelfClock();
    const windowMs = opts?.windowMs ?? SHOP_SEEN_WINDOW_MS;
    const minOpens = opts?.minOpens ?? SHOP_SEEN_MIN_OPENS;
    const seen = readShopSeenFor(account, shop, opts?.base);
    const { chance, opens } = recentStockChance(seen, itemId, now, windowMs);
    if (opens < minOpens) return { chance: 0, opens, knownEmpty: false };
    return { chance, opens, knownEmpty: chance <= 0 };
}

/** Consults SHOP_SEEN for opportunistic skilling/supply shop visits; unrecorded shops (< minOpens) allow visiting. */
export function opportunisticShopDecision(o: {
    account?: string;
    shop?: string;
    itemId: number;
    ticksSaved: number;
    detourTicks: number;
    openTicks?: number;
    now?: number;
    windowMs?: number;
    minOpens?: number;
    base?: string;
}): { visit: boolean; observed: boolean; chance: number; opens: number } {
    if (!o.account || !o.shop) return { visit: true, observed: false, chance: 1, opens: 0 };
    const minOpens = o.minOpens ?? SHOP_SEEN_MIN_OPENS;
    const { chance, opens } = shopStockChanceFor(o.account, o.shop, o.itemId, { ...o, minOpens });
    if (opens < minOpens) return { visit: true, observed: false, chance, opens };
    return {
        visit: shouldLookInShop({
            chance,
            ticksSaved: o.ticksSaved,
            detourTicks: o.detourTicks,
            openTicks: o.openTicks ?? SHOP_OPEN_TICKS,
        }),
        observed: true,
        chance,
        opens,
    };
}
