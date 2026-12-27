// Fits packages/practice/src/live-shelves.json, the shelves of a practice world with live buyers (SIM_LIVE_SHELVES), to
// every live look at a shop shelf on record:
//   - each shop open of each account (packages/core/src/shop-seen.ts), and the SHOP_SEEN lines of the live logs
//   - each SHOP_NONE line of a shop buyer: the counts of a shelf where it bought nothing
// A shelf that no live look found below its full count stays out of the file, and full in practice.
// The file holds shop names, item ids and counts, and no account name.
// Usage: bun tools/live-shelves.ts [--write] [--base <checkout with the live records>]
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { shopSellers, type ShopSeller } from '../packages/core/src/shop-index';
import { shopSlug, type ShopSeen } from '../packages/core/src/shop-seen';
import { buyDown, nextBuyer, shelfRandom, SHELVES_FILE, type LiveShelf, type Shelves } from '../packages/practice/src/live-shelves';
import { resolveShopProfile } from '../packages/workers/src/market/preflight';

export interface Look { readonly at: number; readonly count: number }
/** Looks closer together than this are one visit. */
const VISIT_MS = 10 * 60_000;
const STEPS = 20;
/** The logged-in ticks of a whole Iron Man run. */
const RUN_TICKS = 240_000;

/** The counts at STEPS equal steps of their share. Each look counts, and the looks of one visit share one weight. */
export function seenCounts(looks: readonly Look[], full: number): number[] {
    const byTime = looks.toSorted((a, b) => a.at - b.at), visits: Look[][] = [];
    for (const look of byTime) {
        const visit = visits.at(-1);
        if (visit && look.at - visit[0]!.at < VISIT_MS) visit.push(look); else visits.push([look]);
    }
    const rows = visits.flatMap(v => v.map(l => ({ count: Math.min(full, l.count), weight: 1 / v.length }))).sort((a, b) => a.count - b.count);
    let i = 0, sum = rows[0]!.weight;
    return Array.from({ length: STEPS + 1 }, (_, step) => {
        while (i < rows.length - 1 && sum < visits.length * step / STEPS - 1e-9) sum += rows[++i]!.weight;
        return step === STEPS ? rows.at(-1)!.count : rows[i]!.count;
    });
}

/** The counts of one shelf at even times of a run, with the buyers of `every` and one unit restocked each `restock` ticks. */
export function playShelf(seen: readonly number[], every: number, restock: number, random: () => number, samples = 200): number[] {
    const top = seen.at(-1)!, run = Math.min(RUN_TICKS, Math.max(every, restock) * 4_000), out: number[] = [];
    let count = seen[Math.floor(random() * seen.length)]!, tick = 0, buyer = nextBuyer(every, random);
    const wait = (to: number) => {
        count = Math.min(top, count + Math.floor(to / restock) - Math.floor(tick / restock));
        tick = to;
    };
    for (let i = 0; i < samples; i++) {
        const look = Math.floor((i + random()) * run / samples);
        while (buyer <= look) {
            wait(buyer);
            count = buyDown(seen, count, random);
            buyer += nextBuyer(every, random);
        }
        wait(look);
        out.push(count);
    }
    return out;
}

/** The mean distance between the played counts and the live ones, as a share of the highest live count. */
export function shelfMiss(seen: readonly number[], played: readonly number[]): number {
    const sorted = played.toSorted((a, b) => a - b), top = seen.at(-1)! || 1;
    return seen.reduce((sum, count, i) => sum + Math.abs(count - sorted[Math.round((sorted.length - 1) * i / (seen.length - 1))]!), 0) / seen.length / top;
}

/** The mean gap between buyers whose shelf comes closest to the live looks. */
export function fitShelf(seen: readonly number[], restock: number, runs = 12): { every: number; miss: number } {
    const top = seen.at(-1)!;
    // One count at each look: the cap alone holds the shelf there.
    if (seen[0] === top) return { every: 0, miss: 0 };
    let best = { every: 0, miss: Infinity };
    for (let every = Math.max(2, restock / 16); every < RUN_TICKS * 4; every *= 1.5) {
        const random = shelfRandom(`fit ${seen.join()} ${restock}`);
        const miss = shelfMiss(seen, Array.from({ length: runs }, () => playShelf(seen, every, restock, random)).flat());
        if (miss < best.miss) best = { every: Math.round(every), miss };
    }
    return best;
}

type Shelf = { full: number; restock: number; looks: Look[] };
interface Stock { byTitle: Map<string, Set<string>>; shelves: Map<string, Map<number, Shelf>>; sellers: Map<string, ShopSeller[]>; ids: Map<string, number> }

function readStock(root: string): Stock {
    const json = (name: string) => JSON.parse(readFileSync(join(root, 'knowledge', name), 'utf8'));
    const items = json('items.json') as { id: number; debugname: string }[], ids = new Map(items.map(i => [i.debugname, i.id]));
    const sellers = shopSellers(), byTitle: Stock['byTitle'] = new Map(), shelves: Stock['shelves'] = new Map();
    for (const list of sellers.values()) for (const s of list) if (s.title) {
        const slug = shopSlug(s.title);
        byTitle.set(slug, (byTitle.get(slug) ?? new Set()).add(s.shop));
    }
    for (const shop of json('shops.json') as { inv: string; stock: { item: string; count: number; restockTicks?: number }[] }[])
        shelves.set(shop.inv, new Map(shop.stock.filter(s => s.count > 0 && s.restockTicks).map(s => [ids.get(s.item)!, { full: s.count, restock: s.restockTicks!, looks: [] }])));
    return { byTitle, shelves, sellers, ids };
}

/**
 * The shop of an open. Two shops can share a title, so it is the one with the most of the items on the shelf. shopSellers
 * holds no title of a shop that a script opens or that stands off the map (Lundail, Razmire): then the shelf must list
 * the whole stock of the shop, and no other shop may fit as well.
 */
function openShelves(stock: Stock, seen: ShopSeen): Map<number, Shelf> | undefined {
    const listed = (shop: string) => seen.items.filter(i => stock.shelves.get(shop)?.has(i.id)).length;
    const shop = [...stock.byTitle.get(seen.shop) ?? []].sort((a, b) => listed(b) - listed(a))[0];
    if (shop && listed(shop)) return stock.shelves.get(shop);
    const whole = [...stock.shelves].filter(([inv, items]) => items.size > 2 && listed(inv) === items.size).sort(([, a], [, b]) => b.size - a.size);
    return whole.length && whole[0]![1].size !== whole[1]?.[1].size ? whole[0]![1] : undefined;
}

/** The shop of a buyer's profile that stocks the item with this name, nearest to the profile's seller. */
function profileShelf(stock: Stock, names: ReadonlyMap<string, readonly string[]>, profile: string, item: string): Shelf | undefined {
    const conf = resolveShopProfile(profile);
    if (!conf) return undefined;
    const far = (s: ShopSeller) => Math.min(...s.spawns.map(t => Math.max(Math.abs(t.x - conf.npcSpot.x), Math.abs(t.z - conf.npcSpot.z))));
    const found = (names.get(item) ?? []).flatMap(name => (stock.sellers.get(name) ?? []).filter(s => conf.npc.test(s.npc)).map(s => ({ s, name })))
        .sort((a, b) => far(a.s) - far(b.s))[0];
    return found && stock.shelves.get(found.s.shop)?.get(stock.ids.get(found.name)!);
}

/** Calls `use` with each line of the file, 4 MB at a time: a live log can hold over 100 MB. */
function eachLine(file: string, use: (line: string) => void): void {
    const fd = openSync(file, 'r'), buf = Buffer.allocUnsafe(4 << 20);
    try {
        let rest = '';
        for (let n = readSync(fd, buf); n > 0; n = readSync(fd, buf)) {
            const lines = (rest + buf.toString('latin1', 0, n)).split('\n');
            rest = lines.pop()!;
            lines.forEach(use);
        }
        if (rest) use(rest);
    } finally { closeSync(fd); }
}

function readLooks(stock: Stock, base: string, names: ReadonlyMap<string, readonly string[]>) {
    const opens = new Set<string>(), told = { opens: 0, buyers: 0, unplaced: new Map<string, number>() };
    const miss = (what: string) => { told.unplaced.set(what, (told.unplaced.get(what) ?? 0) + 1); };
    const open = (text: string) => {
        let seen: ShopSeen;
        try { seen = JSON.parse(text) as ShopSeen; } catch { return; /* a torn line */ }
        const key = `${seen.at} ${seen.bot} ${seen.shop}`, shop = openShelves(stock, seen);
        if (opens.has(key)) return;
        opens.add(key);
        if (!shop) return miss(seen.shop);
        told.opens++;
        for (const [id, shelf] of shop) shelf.looks.push({ at: seen.at, count: seen.items.find(i => i.id === id)?.count ?? 0 });
    };
    const live = join(base, '.practice');
    const files = (dir: string, match: RegExp, deep = false) => !existsSync(dir) ? [] :
        (readdirSync(dir, { recursive: deep }) as string[]).filter(f => match.test(f)).map(f => join(dir, f));
    for (const file of files(join(live, 'live', 'shop-seen'), /\.jsonl$/)) eachLine(file, open);
    for (const file of [...files(join(live, 'swarm-logs'), /\.log(\.\d+)?$/), ...files(join(live, 'ironman-live-run'), /\.log(\.\d+)?$/, true)]) {
        let at = 0, profile = '';
        eachLine(file, line => {
            const seen = line.indexOf('SHOP_SEEN {');
            if (seen >= 0) return open(line.slice(seen + 10, line.lastIndexOf('}') + 1));
            const buyer = line.includes('START shop-buyer ') && /profile=(\S+)/.exec(line);
            if (buyer) { profile = buyer[1]!; return; }
            // A SHOP_NONE line has no time of its own: the last one in the log before it is close.
            const time = line.includes('"at":') && /"at":(1\d{12})\b/.exec(line);
            if (time) at = Number(time[1]);
            if (!line.startsWith('SHOP_NONE ') || !at || !profile) return;
            let shelf: { name: string; count: number }[];
            try { ({ shelf } = JSON.parse(line.slice(10))); } catch { return; }
            for (const { name, count } of shelf) {
                const found = profileShelf(stock, names, profile, name.toLowerCase());
                if (!found) { miss(`${profile}: ${name}`); continue; }
                found.looks.push({ at, count });
                told.buyers++;
            }
        });
    }
    return told;
}

if (import.meta.main) {
    const root = resolve(import.meta.dir, '..');
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, base: { type: 'string', default: mainCheckout(root) } } });
    const stock = readStock(root), names = new Map<string, string[]>();
    for (const i of JSON.parse(readFileSync(join(root, 'knowledge', 'items.json'), 'utf8')) as { name: string; debugname: string }[]) {
        const key = i.name.toLowerCase();
        names.set(key, [...(names.get(key) ?? []), i.debugname]);
    }
    const told = readLooks(stock, values.base, names);
    const out: Record<string, Record<string, LiveShelf>> = {}, misses: { shop: string; id: number; miss: number; every: number; seen: number[] }[] = [];
    for (const [shop, shelves] of [...stock.shelves].sort(([a], [b]) => a.localeCompare(b))) for (const [id, { full, restock, looks }] of shelves) {
        if (!looks.some(l => l.count < full)) continue;
        const seen = seenCounts(looks, full), { every, miss } = fitShelf(seen, restock);
        (out[shop] ??= {})[id] = { every, seen };
        misses.push({ shop, id, miss, every, seen });
    }
    const text = JSON.stringify(out satisfies Shelves, null, 1).replace(/\[\s+([\d,\s]+?)\s+\]/g, (_, n: string) => `[${n.replace(/\s+/g, '')}]`)
        .replace(/\{\s+"every": (\d+),\s+"seen": (\[[^\]]+\])\s+\}/g, '{ "every": $1, "seen": $2 }') + '\n';
    misses.sort((a, b) => b.miss - a.miss);
    console.log(`${told.opens} shop opens and ${told.buyers} buyer looks read: ${misses.length} shelves in ${Object.keys(out).length} shops.`);
    if (told.unplaced.size) console.log(`Not placed: ${[...told.unplaced].map(([what, n]) => `${what} ${n}`).join(', ')}`);
    console.log(`Miss: ${(100 * (misses[misses.length >> 1]?.miss ?? 0)).toFixed(1)}% in the middle. Worst: ${misses.slice(0, 6).map(m => `${m.shop} ${m.id} ${(100 * m.miss).toFixed(1)}%`).join(', ')}`);
    if (values.write) writeFileSync(SHELVES_FILE, text);
    else console.log(existsSync(SHELVES_FILE) && readFileSync(SHELVES_FILE, 'utf8') === text ? 'live-shelves.json is current' : 'live-shelves.json is stale: run with --write');
}
