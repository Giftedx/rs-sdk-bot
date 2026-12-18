// Places a cross-machine transfer order in fleet/orders for scripts/aio-logistics.ts (fleet-trade). Both accounts must be listed in
// fleet/owners.json on the same server; the window opens IN minutes from now and lasts MINUTES. The order is written
// with a FLEET_ORDER_WARN line for each party the sides' published plans (fleet/plans) show in an enabled job, since
// that side's fleet agent skips such an account until the job is off, and for a coin donor whose published snapshot
// holds fewer coins than the order: an order that no agent can run lapses at the end of its window unnoticed.
// Usage: bun scripts/fleet-order.ts <from> <to> <count> <item name...> [--id <itemId>] [--with "<count> <item name>"]... [--with-id <itemId> "<count> <item name>"]...
// Env: IN (default 15), MINUTES (default 40). Each --with adds a line that moves in the same trade (up to 28 lines).
// TAKER_WAITS=1 keeps the receiver offline until the giver is at the meet (both accounts on one side).
// MEET=<bank x>,<bank z> or MEET=<bank name> meets at that bank's tile pair (BANK_MEETS) instead
// of Varrock West: MEET=2619,3332 is the Ardougne north bank, where the PK army's accounts already stand; MEET=draynor.
// Withdraw: bun scripts/fleet-order.ts --withdraw <order id>... deletes each order file and publishes the deletion with
// a fleet sync (withdrawFleetOrders). It refuses an order that a held trade claim names (withdrawFleetOrder), and an
// order with a party on another side stays FLEET_ORDER_WITHDRAW_PENDING until the deletion is published.
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { FLEET_DIR, loadOwners, mySide, type Owner } from '../packages/core/src/fleet';
import type { FleetTradeClaim } from '../packages/core/src/fleet-trade-claim';
import { ironmanOrderRefusal } from '../packages/core/src/ironman-ground-gate';
import { BANK_MEETS, meetingTiles, orderLines, validOrder, type Order, type OrderLine } from '../packages/workers/src/logistics';

export function orderMeet(text: string | undefined): Order['meet'] {
    if (text === undefined || text === '') return undefined;
    const m = text.match(/^(\d+),(\d+)$/), named = BANK_MEETS.find(r => r.bank === text.toLowerCase());
    const pair = m ? meetingTiles({ x: Number(m[1]), z: Number(m[2]) }) : named ? meetingTiles({ x: named.tiles[0]![0], z: named.tiles[0]![1] }) : null;
    if (!pair) throw Error(`MEET must be a bank tile with a known meeting pair (3185,3436 or 2619,3332) or a bank name (${BANK_MEETS.map(r => r.bank).join(', ')}), not ${text}`);
    return pair;
}

// The item names that the server never lets a player trade: every item of that name has tradeable:false in
// knowledge/items.json (the ammo mould among them). A trade of one ends `reconcile 0/1` on both sides after both
// accounts walked to the meet. A name that one tradeable item shares stays allowed.
let untradeableNames: Set<string> | undefined;
let itemRows: { id: number; name?: string; tradeable?: boolean }[] | undefined;
const loadItemRows = (): { id: number; name?: string; tradeable?: boolean }[] => itemRows ??= JSON.parse(readFileSync(join(import.meta.dir, '..', 'knowledge', 'items.json'), 'utf8'));
export function untradeable(item: string): boolean {
    if (!untradeableNames) {
        const rows = loadItemRows();
        const tradeable = new Set(rows.filter(i => i.tradeable !== false && typeof i.name === 'string').map(i => i.name!.toLowerCase()));
        untradeableNames = new Set(rows.filter(i => i.tradeable === false && typeof i.name === 'string').map(i => i.name!.toLowerCase()).filter(n => !tradeable.has(n)));
    }
    return untradeableNames.has(item.toLowerCase());
}
export function untradeableId(itemId: number): boolean {
    const row = loadItemRows().find(r => r.id === itemId);
    return !!row && row.tradeable === false;
}

export function makeOrder(from: string, to: string, count: number, item: string, now: number, inMin: number, minutes: number, owners = loadOwners(), meet?: Order['meet'], extra?: OrderLine[], itemId?: number): Order {
    if (itemId !== undefined && (!Number.isSafeInteger(itemId) || itemId < 0)) throw Error(`invalid itemId: ${itemId}`);
    const refused = [
        ...(itemId !== undefined ? (untradeableId(itemId) ? [`${item}#${itemId}`] : []) : untradeable(item) ? [item] : []),
        ...(extra ?? []).flatMap(l => l.itemId !== undefined ? (untradeableId(l.itemId) ? [`${l.item}#${l.itemId}`] : []) : untradeable(l.item) ? [l.item] : []),
    ];
    if (refused.length) throw Error(`not tradeable: ${refused.join(', ')}`);
    const iron = ironmanOrderRefusal({ from, to });
    if (iron) throw Error(iron);
    const a = owners.get(from.toLowerCase()), b = owners.get(to.toLowerCase());
    if (!a || !b) throw Error(`both accounts must be listed in fleet/owners.json: ${!a ? from : to}`);
    if (a.server !== b.server) throw Error('both accounts must use one server');
    const start = now + inMin * 60_000, order: Order = { id: `${start}-${from}-${to}-${randomBytes(8).toString('hex')}`.toLowerCase(), server: a.server, from, to, item, count,
        ...(itemId !== undefined ? { itemId } : {}), start, end: start + minutes * 60_000,
        ...(meet ? { meet } : {}), ...(extra?.length ? { extra } : {}) };
    if (!validOrder(order)) throw Error('invalid order');
    return order;
}

// Publish a complete order once. Its id binds trade claims and receipts, so replacing its contents would change an
// existing attempt. A hard link exposes the flushed file atomically and refuses a destination that already exists.
export function writeFleetOrder(directory: string, order: Order): string {
    if (!validOrder(order)) throw Error('invalid order');
    mkdirSync(directory, { recursive: true });
    const file = join(directory, `${order.id}.json`), temporary = join(directory, `.${order.id}-${randomUUID()}.tmp`);
    const descriptor = openSync(temporary, 'wx');
    try {
        try { writeFileSync(descriptor, JSON.stringify(order, null, 1) + '\n'); fsyncSync(descriptor); }
        finally { closeSync(descriptor); }
        linkSync(temporary, file);
        return file;
    } finally { rmSync(temporary, { force: true }); }
}

// Withdraw one order: delete its file from `directory`. The next fleet sync publishes the deletion to every side.
// A held trade claim that names the order refuses it. Such a claim does not expire, and it keeps its account out of
// every login until the trade ends or the README hand procedure releases it. Fleet sync also puts the file back.
// The file moves aside before `readHeld` reads the held trade claims (readHeldFleetTradeClaims), and a trade worker
// checks for the file after it takes its claim (assertTradeAdmission). So a claim taken before the read refuses the
// withdrawal, and a claim taken after it finds no order. On a refusal the file goes back unchanged, with its own name
// whatever the case of the id typed. The id may end in .json.
const ORDER_ID = /^[A-Za-z0-9_-]{1,64}$/;
export function withdrawFleetOrder(directory: string, id: string, readHeld: () => readonly FleetTradeClaim[]): string {
    const name = id.replace(/\.json$/i, '');
    if (!ORDER_ID.test(name)) throw Error(`not an order id: ${id}`);
    const own = existsSync(directory) ? readdirSync(directory).find(f => f.toLowerCase() === `${name.toLowerCase()}.json`) : undefined;
    if (!own) throw Error(`no order ${name} in ${directory}`);
    const file = join(directory, own), aside = join(directory, `.${name}-withdraw-${randomUUID()}.tmp`);
    renameSync(file, aside);
    let holders: FleetTradeClaim[];
    try { holders = readHeld().filter(c => c.orderId.toLowerCase() === name.toLowerCase()); }
    catch (e) { renameSync(aside, file); throw Error(`the held trade claims are unreadable: ${String(e)}`); }
    if (holders.length) {
        renameSync(aside, file);
        throw Error(`a held trade claim names order ${name} (${holders.map(c => `${c.account} ${c.role}`).join(', ')}): the trade must end, or the README hand procedure must release the claim, before the order can go`);
    }
    rmSync(aside);
    return file;
}

// Withdraw several orders and publish the deletions. Another side's trade worker checks its own copy of fleet/orders,
// so an order with a party on another side is withdrawn only once `publish` (a fleet sync) has pushed the deletion and
// the held trade claims, read again after the push, name it nowhere. A claim taken during the withdrawal makes the
// sync put the file back from HEAD (keepClaimedOrders), or shows in that second read: either refuses the order. When
// the publish fails or keeps the deletions out of its commit, a same-side order is still withdrawn (only this side's
// workers read this copy), and a cross-side order is pending until a later sync publishes the deletion and the other
// side pulls it.
export type WithdrawOutcome = { id: string; status: 'withdrawn' | 'pending' | 'refused'; detail: string };
export function withdrawFleetOrders(ids: readonly string[], deps: { directory: string; readHeld: () => readonly FleetTradeClaim[];
    publish: () => string; owners: ReadonlyMap<string, Owner>; side: string }): WithdrawOutcome[] {
    const { directory, readHeld, publish, owners, side } = deps;
    const out: WithdrawOutcome[] = [], withdrawn: { at: number; name: string; remote: string[] }[] = [];
    const orderFile = (name: string) => existsSync(directory) ? readdirSync(directory).find(f => f.toLowerCase() === `${name.toLowerCase()}.json`) : undefined;
    for (const id of ids) {
        const name = id.replace(/\.json$/i, '');
        // The parties' sides, read before the file goes. An order whose parties are unreadable counts as cross-side.
        const own = ORDER_ID.test(name) ? orderFile(name) : undefined;
        const order = own ? (() => { try { return JSON.parse(readFileSync(join(directory, own), 'utf8')); } catch { return null; } })() : null;
        const parties = [order?.from, order?.to].filter((p): p is string => typeof p === 'string');
        const remote = parties.length === 2 ? [...new Set(parties.map(p => owners.get(p.toLowerCase())?.side ?? 'local'))].filter(s => s !== side) : ['unknown'];
        try { withdrawFleetOrder(directory, id, readHeld); }
        catch (e) { out.push({ id, status: 'refused', detail: (e as Error).message }); continue; }
        withdrawn.push({ at: out.length, name, remote });
        out.push({ id, status: 'withdrawn', detail: 'deletion published' });
    }
    if (!withdrawn.length) return out;
    let unpublished: string | null = null;
    try {
        const result = publish();
        // runSync reports kept-claimed-orders=N when keepClaimedOrders held N order deletions out of its commit. With
        // readable claims it puts each such order back from HEAD, which the loop below refuses; with unreadable claims
        // it only unstages every order deletion and the file stays gone here. So more kept deletions than withdrawn
        // orders put back means some deletion still missing here may not be on origin.
        const kept = Number(/\bkept-claimed-orders=(\d+)/.exec(result)?.[1] ?? 0);
        const putBack = withdrawn.filter(w => orderFile(w.name)).length;
        if (kept > putBack) unpublished = `the fleet sync kept ${kept} order deletion(s) out of its commit but put back ${putBack} withdrawn order(s), as when it cannot read the held trade claims`;
    } catch (e) { unpublished = String(e).replace(/\s+/g, ' ').slice(0, 240); }
    let held: readonly FleetTradeClaim[] | null;
    try { held = readHeld(); } catch { held = null; }
    for (const w of withdrawn) {
        const row = out[w.at]!;
        const holders = held?.filter(c => c.orderId.toLowerCase() === w.name.toLowerCase()) ?? [];
        if (orderFile(w.name)) Object.assign(row, { status: 'refused', detail: `the publish put order ${w.name} back: a held trade claim taken during the withdrawal names it` });
        else if (holders.length) Object.assign(row, { status: 'refused', detail: `a held trade claim names order ${w.name} after its deletion (${holders.map(c => `${c.account} ${c.role}`).join(', ')}): that side runs the trade from its own copy` });
        else if (unpublished !== null) Object.assign(row, w.remote.length
            ? { status: 'pending', detail: `deleted here but not published (${unpublished}): the ${w.remote.join(', ')} side can still run it until a fleet sync publishes the deletion and that side pulls it` }
            : { detail: `same-side order; the next fleet sync publishes the deletion (${unpublished})` });
        else if (held === null && w.remote.length) Object.assign(row, { status: 'pending', detail: `deletion published, but the held trade claims are unreadable: the ${w.remote.join(', ')} side may hold a claim on it` });
    }
    return out;
}

// Why the sides' fleet agents may not run this order, from their published plans and snapshots. Plans change, so these
// warn and never refuse. `plans` and `snapshots` are keyed by side.
export function orderWarnings(order: Order, plans: Readonly<Record<string, { jobs?: any[] } | null | undefined>>,
    snapshots: Readonly<Record<string, { accounts?: any[] } | null | undefined>>, owners = loadOwners()): string[] {
    const out: string[] = [], sideOf = (name: string) => owners.get(name.toLowerCase())?.side ?? 'local';
    for (const name of [order.from, order.to]) {
        const job = (plans[sideOf(name)]?.jobs ?? []).find((j: any) => j?.enabled && [j.account, ...(j.accounts ?? [])].some((a: unknown) => typeof a === 'string' && a.toLowerCase() === name.toLowerCase()));
        if (job) out.push(`${name} has an enabled job on the ${sideOf(name)} side (${job.script}): its fleet agent waits until that job is off`);
    }
    const coinLine = orderLines(order).find(l => /^coins?$/i.test(l.item));
    if (coinLine) {
        const row = (snapshots[sideOf(order.from)]?.accounts ?? []).find((a: any) => typeof a?.name === 'string' && a.name.toLowerCase() === order.from.toLowerCase());
        const coins = row ? [...(row.bank ?? []), ...(row.inventory ?? [])].filter((i: any) => /^coins$/i.test(i?.name ?? '')).reduce((n: number, i: any) => n + (Number(i?.count) || 0), 0) : null;
        if (coins !== null && coins < coinLine.count) out.push(`${order.from} held ${coins} coins at its last snapshot, fewer than the ${coinLine.count} ordered`);
    }
    return out;
}

// `--with "<count> <item name>"`, once for each extra line. Returns the other arguments and the lines.
export function parseWith(args: readonly string[]): { rest: string[]; extra: OrderLine[] } {
    const { rest, extra } = parseOrderArgs(args);
    return { rest, extra };
}
export function parseOrderArgs(args: readonly string[]): { rest: string[]; extra: OrderLine[]; itemId?: number } {
    const rest: string[] = [], extra: OrderLine[] = [];
    let itemId: number | undefined;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--id') {
            const raw = (args[++i] ?? '').trim();
            const parsed = Number(raw);
            if (!raw || !Number.isSafeInteger(parsed) || parsed < 0) throw Error(`--id takes a nonnegative integer, not ${args[i] ?? 'nothing'}`);
            itemId = parsed;
            continue;
        }
        if (args[i] === '--with-id') {
            const idRaw = (args[++i] ?? '').trim(), specRaw = (args[++i] ?? '').trim();
            const lineId = Number(idRaw), m = specRaw.match(/^(\d+)\s+(.+)$/);
            if (!idRaw || !Number.isSafeInteger(lineId) || lineId < 0 || !m) throw Error(`--with-id takes <itemId> "<count> <item name>", not ${args[i - 1] ?? ''} ${args[i] ?? ''}`);
            extra.push({ item: m[2]!.trim(), count: Number(m[1]), itemId: lineId });
            continue;
        }
        if (args[i] !== '--with') { rest.push(args[i]!); continue; }
        const m = (args[++i] ?? '').trim().match(/^(\d+)\s+(.+)$/);
        if (!m) throw Error(`--with takes "<count> <item name>", not ${args[i] ?? 'nothing'}`);
        extra.push({ item: m[2]!.trim(), count: Number(m[1]) });
    }
    return { rest, extra, ...(itemId !== undefined ? { itemId } : {}) };
}
const readJson = (f: string) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };

if (import.meta.main && process.argv[2] === '--withdraw') {
    const ids = process.argv.slice(3);
    if (ids.length === 0) {
        console.error('usage: bun scripts/fleet-order.ts --withdraw <order id>...');
        process.exit(2);
    }
    const root = resolve(import.meta.dir, '..'), directory = join(FLEET_DIR(), 'orders');
    const { readHeldFleetTradeClaims } = await import('../packages/core/src/fleet-trade-claim');
    const { withFleetDataWrite } = await import('../packages/core/src/fleet-owner-claim');
    const { runSync } = await import('../packages/fleet/src/fleet-sync');
    // Under the fleet-data write lock, so a sync that is pulling cannot put a deleted file back, and the publish is
    // this withdrawal's own sync.
    const refused = await withFleetDataWrite(root, () => {
        const outcomes = withdrawFleetOrders(ids, { directory, readHeld: () => readHeldFleetTradeClaims(root), publish: () => runSync(true), owners: loadOwners(), side: mySide() });
        for (const o of outcomes) {
            if (o.status === 'withdrawn') console.log(`FLEET_ORDER_WITHDRAWN ${o.id}${o.detail === 'deletion published' ? '' : `: ${o.detail}`}`);
            else console.error(`FLEET_ORDER_WITHDRAW_${o.status === 'pending' ? 'PENDING' : 'REFUSED'} ${o.id}: ${o.detail}`);
        }
        return outcomes.filter(o => o.status !== 'withdrawn').length;
    }).catch(e => { console.error(`FLEET_ORDER_WITHDRAW_REFUSED all: ${String(e)}`); return ids.length; });
    process.exit(refused ? 1 : 0);
}

if (import.meta.main) {
    const { rest, extra, itemId } = parseOrderArgs(process.argv.slice(2));
    const [from, to, countText, ...name] = rest;
    if (!from || !to || !countText || name.length === 0) {
        console.error('usage: bun scripts/fleet-order.ts <from> <to> <count> <item name...> [--id <itemId>] [--with "<count> <item name>"]... [--with-id <itemId> "<count> <item name>"]...');
        process.exit(2);
    }
    const inMin = Number(process.env.IN ?? 15);
    const minutes = Number(process.env.MINUTES ?? 40);
    if (!Number.isFinite(inMin) || inMin < 0 || !Number.isFinite(minutes) || minutes <= 0) {
        console.error('fleet-order: IN must be finite >= 0 and MINUTES must be finite > 0');
        process.exit(2);
    }
    const made = makeOrder(from, to, Number(countText), name.join(' '), Date.now(), inMin, minutes, undefined, orderMeet(process.env.MEET), extra, itemId);
    // TAKER_WAITS=1: the receiver stays offline until the giver is at the meet. The giver marks that on its own machine.
    const partySides = new Set([made.from, made.to].map(n => loadOwners().get(n.toLowerCase())?.side ?? 'local'));
    if (process.env.TAKER_WAITS === '1' && partySides.size !== 1) throw Error('TAKER_WAITS needs both accounts on one side');
    const order: Order = process.env.TAKER_WAITS === '1' ? { ...made, takerWaits: true } : made;
    writeFleetOrder(join(FLEET_DIR(), 'orders'), order);
    console.log(`FLEET_ORDER ${JSON.stringify(order)}`);
    const owners = loadOwners(), sides = [...new Set([order.from, order.to].map(n => owners.get(n.toLowerCase())?.side ?? 'local'))];
    const plans = Object.fromEntries(sides.map(s => [s, readJson(join(FLEET_DIR(), 'plans', `${s}.json`))])), snapshots = Object.fromEntries(sides.map(s => [s, readJson(join(FLEET_DIR(), 'snapshots', `${s}.json`))]));
    for (const w of orderWarnings(order, plans, snapshots, owners)) console.log(`FLEET_ORDER_WARN ${w}`);
}
