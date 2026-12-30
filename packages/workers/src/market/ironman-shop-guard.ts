// Shop buys that keep an account's Iron Man status.
//
// The server (rs-sdk shop.rs2 `ironman_shop_buy`, Player.ironmanShopBuy) ends Iron Man status for good when the account
// buys an item the shop does not stock by default, or when its total saving on heavily overstocked items passes
// 1,000 gp. A unit counts as a saving when its price is at most 90% of the price at default stock; the saving is the
// difference. This guard checks each buy click against the nearby shopkeeper's default stock and keeps a running
// total per account below a budget under that limit.
//
// The shelf on screen can be old: another player can sell to it before our packet lands, and the server then counts a
// saving that the forecast does not show. A seller stands beside the keeper, so an empty player list proves the shelf
// (sellerPossible), and each click goes out at once. With a player in view the guard counts the worst price of every
// click whose coins it did not see yet. A click that does not fit under the server limit goes out in smaller amounts,
// and the next part waits until the coins of the last one show what the server charged. The caller's promise resolves
// when the whole amount is sent, so a worker needs no change.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeAtomicFile } from '../../../core/src/atomic-file';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { approveShopBuy, clearShopApproval } from '../../../core/src/ironman-loss-gate';
import { waitUntil } from '../../../core/src/ticks';
import { questFlags } from '../../../core/src/quest-status';
import { loadItems } from '../../../knowledge/src/runtime-catalog';
import { shopRules, shopUnitPrice } from './shop-price';
import type { ShopRule } from './types';

export const IRONMAN_SHOP_ADVANTAGE_LIMIT_GP = 1_000;
/** The guard stops below the server limit, because its price model can differ from the server by rounding. */
export const IRONMAN_SHOP_ADVANTAGE_BUDGET_GP = 600;
export const IRONMAN_SHOP_OVERSTOCK_PRICE = 0.9;

const REPO_ROOT = resolve(import.meta.dir, '../../../..');

/** The saving the server counts for `amount` units bought one by one from `stock` units on the shelf. */
export function overstockAdvantage(cost: number, rule: Pick<ShopRule, 'sell' | 'delta'>, base: number, stock: number, amount: number): number {
    const normal = shopUnitPrice(cost, rule.sell, rule.delta, base, base);
    let saving = 0;
    for (let k = 0; k < amount && stock - k > 0; k++) {
        const paid = shopUnitPrice(cost, rule.sell, rule.delta, stock - k, base);
        if (paid <= normal * IRONMAN_SHOP_OVERSTOCK_PRICE) saving += normal - paid;
    }
    return saving;
}

/** The most the server can count for `amount` units, however many units another player sold to the shelf first. */
export function worstShopSaving(cost: number, rule: Pick<ShopRule, 'sell' | 'delta'>, base: number, amount: number): number {
    const normal = shopUnitPrice(cost, rule.sell, rule.delta, base, base);
    const floor = shopUnitPrice(cost, rule.sell, rule.delta, base + 1_000_000, base);
    return floor <= normal * IRONMAN_SHOP_OVERSTOCK_PRICE ? amount * (normal - floor) : 0;
}

const shelfTotal = (cost: number, rule: Pick<ShopRule, 'sell' | 'delta'>, base: number, stock: number, amount: number): number => {
    let total = 0;
    for (let k = 0; k < amount; k++) total += shopUnitPrice(cost, rule.sell, rule.delta, stock - k, base);
    return total;
};

/**
 * The saving the server counted for `got` units that took `paid` coins off a shelf that showed `shown` units. It finds
 * the stock that gives this total. Undefined when no stock does, because other coins moved too.
 */
export function savingFromCoins(cost: number, rule: Pick<ShopRule, 'sell' | 'delta'>, base: number, shown: number, got: number, paid: number): number | undefined {
    if (paid >= shelfTotal(cost, rule, base, shown, got)) return overstockAdvantage(cost, rule, base, shown, got);
    const full = Math.max(shown, base) + Math.ceil(1000 / Math.max(1, rule.delta)) + got;
    let saving: number | undefined;
    for (let stock = shown + 1; stock <= full; stock++) {
        const total = shelfTotal(cost, rule, base, stock, got);
        if (total === paid) saving = Math.max(saving ?? 0, overstockAdvantage(cost, rule, base, stock, got));
        else if (total < paid) break;
    }
    return saving;
}

/** Shops with keepers out of view of each other: a player can sell to the shelf from a place that the buyer cannot see. */
export const SPREAD_SHOPS: ReadonlySet<string> = new Set(['slayershop', 'khazardshop', 'bakery', 'bedabincampshop', 'blurberrybar', 'death_pub']);

/** True when a player can sell to the open shelf before our packet lands: one is in view, or the shop has a far keeper. */
export function sellerPossible(st: { nearbyPlayers?: unknown } | null | undefined, inv: string): boolean {
    return SPREAD_SHOPS.has(inv) || !Array.isArray(st?.nearbyPlayers) || st.nearbyPlayers.length > 0;
}

/** The rules of the shelves that the keepers open to an account: the shelf of a quest only when the quest is complete. */
export function openShopRules(rules: readonly ShopRule[], complete: (quest: string) => boolean): ShopRule[] {
    const open = new Set(rules.filter(r => r.quest !== undefined && complete(r.quest)));
    return rules.filter(r => (r.quest !== undefined ? open.has(r) : ![...open].some(o => o.npc === r.npc)));
}

export type IronmanShopVerdict =
    | { ok: true; inv: string; saving: number }
    | { ok: false; why: 'unknown-shop' | 'unstocked' | 'saving-budget'; detail: string };

export interface ItemCost {
    debugname: string;
    cost: number;
}

/** The open shop: the nearby shop whose default stock holds the most of the shown items. */
export function openShopRule(rules: readonly ShopRule[], shown: readonly { id: number }[], items: ReadonlyMap<number, ItemCost>): ShopRule | undefined {
    let rule: ShopRule | undefined;
    let best = 0;
    for (const r of rules) {
        let hits = 0;
        for (const s of shown) {
            const name = items.get(s.id)?.debugname;
            if (name && r.stock.has(name)) hits++;
        }
        if (hits > best) {
            best = hits;
            rule = r;
        }
    }
    return rule;
}

/** Judge one buy click. `shown` is the open shop's shelf, `spent` the account's saving so far. */
export function judgeIronmanShopBuy(
    rules: readonly ShopRule[],
    shown: readonly { id: number; count: number }[],
    item: { id: number; count: number },
    amount: number,
    spent: number,
    items: ReadonlyMap<number, ItemCost>,
    budget = IRONMAN_SHOP_ADVANTAGE_BUDGET_GP,
): IronmanShopVerdict {
    const rule = openShopRule(rules, shown, items);
    const row = items.get(item.id);
    if (!rule || !row) return { ok: false, why: 'unknown-shop', detail: `no nearby shop stocks item ${item.id} or its shelf` };
    const base = rule.stock.get(row.debugname);
    if (base === undefined || base <= 0) return { ok: false, why: 'unstocked', detail: `${rule.inv} does not stock ${row.debugname} by default` };
    const saving = overstockAdvantage(row.cost, rule, base, item.count, amount);
    // A buy with no saving adds nothing to the server's count, so a ledger over the budget does not stop it.
    if (saving > 0 && spent + saving > budget) {
        return { ok: false, why: 'saving-budget', detail: `${row.debugname} at ${rule.inv}: saving ${saving} gp on ${spent} gp spent passes ${budget} gp` };
    }
    return { ok: true, inv: rule.inv, saving };
}

export function ironmanShopLedgerPath(account: string, root = REPO_ROOT): string {
    return join(root, '.practice', 'ironman-shop', `${account.toLowerCase()}.json`);
}

export function readIronmanShopSaving(account: string, root = REPO_ROOT): number {
    const path = ironmanShopLedgerPath(account, root);
    if (!existsSync(path)) return 0;
    const saving = Number((JSON.parse(readFileSync(path, 'utf8')) as { savingGp?: unknown }).savingGp);
    return Number.isFinite(saving) && saving > 0 ? saving : 0;
}

/** Keep the larger of the ledger and `savingGp`, for example the server's own count from /api/ironman. */
export function writeIronmanShopSaving(account: string, savingGp: number, root = REPO_ROOT): number {
    const next = Math.max(readIronmanShopSaving(account, root), Math.max(0, Math.floor(savingGp)));
    writeAtomicFile(ironmanShopLedgerPath(account, root), JSON.stringify({ savingGp: next }) + '\n', { ensureDir: true });
    return next;
}

let itemCosts: Map<number, ItemCost> | undefined;
function itemCostMap(): Map<number, ItemCost> {
    if (!itemCosts) {
        itemCosts = new Map();
        for (const i of loadItems() as readonly { id: number; debugname: string; cost?: number }[]) itemCosts.set(i.id, { debugname: i.debugname, cost: i.cost ?? 0 });
    }
    return itemCosts;
}

// Carried sessions can already have the stage host's guard. One click must debit its saving only once.
const guardedClients = new WeakSet<object>();

/** The buy clicks of one shelf line whose coins the guard did not read yet. */
interface OpenBuy {
    id: number;
    cost: number;
    rule: ShopRule;
    base: number;
    shown: number;
    sends: { tick: number; amount: number }[];
    /** The saving of the forecast, already in the ledger. */
    forecast: number;
    heldBefore: number;
}
const unitsOf = (b: OpenBuy): number => b.sends.reduce((sum, c) => sum + c.amount, 0);

const COINS = 995;
/** Ticks after a buy click in which its items and coins must show. */
const SETTLE_TICKS = 3;
/** Ticks a split click may take before the guard gives up on the rest. */
const SPLIT_TICKS = 40;

type ShopGuardSession = Pick<Session, 'sdk'> & Partial<Pick<Session, 'client' | 'ended' | 'tick' | 'onTick'>>;

/** Wrap the session's actions so a buy click that would end Iron Man status is refused before it reaches the server. */
export function attachIronmanShopGuard(
    s: ShopGuardSession,
    opts: { account: string; root?: string; log?: (line: string) => void },
): () => void {
    const log = opts.log ?? ((line: string) => console.log(line));
    const client = s.client as { executeBotAction?: (action: unknown) => unknown } | undefined;
    const orig = client?.executeBotAction;
    if (!client || typeof orig !== 'function' || guardedClients.has(client)) return () => {};
    const state = () => s.sdk?.getState?.() as any;
    const tickOf = (st: any): number => s.tick?.() ?? st?.tick ?? 0;
    const held = (st: any, id: number): number => countById(st?.inventory ?? [], id);

    let open: OpenBuy[] = [];
    let coinsBefore = 0;
    let ownSale = false;
    // The worst saving of buys whose coins could not be read. It narrows later clicks of this session only.
    let unread = 0;
    /** Compare the coins paid with the forecast once the bought items show, and put a hidden saving in the ledger. */
    const settle = (st: any): void => {
        if (!open.length || !st) return;
        const recent = (c: { tick: number }) => tickOf(st) - c.tick < SETTLE_TICKS;
        const gain = (b: OpenBuy) => Math.max(0, held(st, b.id) - b.heldBefore);
        // An old click that gave nothing met an empty shelf (shop-stock-wait.ts sends one a tick).
        open = open.filter(b => gain(b) > 0 || (b.sends = b.sends.filter(recent)).length > 0);
        if (!open.length || open.some(b => gain(b) < unitsOf(b) && b.sends.some(recent))) return;
        const got = open.map(gain);
        const paid = coinsBefore - held(st, COINS);
        const buys = open;
        open = [];
        const worst = buys.reduce((sum, b, i) => sum + worstShopSaving(b.cost, b.rule, b.base, got[i]!), 0);
        if (worst === 0) return;
        if (ownSale) { unread += worst; return; }
        const one = buys.length === 1 ? buys[0]! : undefined;
        if (!one) {
            // One purse paid for several lines. No missing coins means no hidden saving. Else each unit can hide the
            // missing coins and the tenth of its price that the server does not count at the shown stock.
            const missing = buys.reduce((sum, b, i) => sum + shelfTotal(b.cost, b.rule, b.base, b.shown, got[i]!), 0) - paid;
            const tenth = buys.reduce((sum, b, i) => sum + got[i]! * shopUnitPrice(b.cost, b.rule.sell, b.rule.delta, b.base, b.base), 0) / 10;
            if (missing > 0) unread += Math.min(worst, Math.ceil(missing + tenth));
            return;
        }
        const saving = savingFromCoins(one.cost, one.rule, one.base, one.shown, got[0]!, paid);
        if (saving === undefined) { unread += worst; return; }
        if (saving <= one.forecast) return;
        const total = writeIronmanShopSaving(opts.account, readIronmanShopSaving(opts.account, opts.root) + saving - one.forecast, opts.root);
        log(`IRONMAN_SHOP_HIDDEN_SAVING ${JSON.stringify({ inv: one.rule.inv, item: one.id, bought: got[0], paid, shown: one.shown, saving, total })}`);
    };

    const refused = (message: string) => ({ success: false, reason: 'ironman_shop_guard', message });
    /** Send up to `amount` units now. Zero sent and no reply: the units must wait for the coins of the open buys. */
    const sendPart = (self: unknown, action: { slot: number }, amount: number): { sent: number; reply?: any } => {
        const st = state();
        settle(st);
        const shelf: { slot: number; id: number; count: number }[] = st?.shop?.shopItems ?? [];
        const item = shelf.find(i => i.slot === action.slot);
        const pos = { x: st?.player?.worldX ?? 0, z: st?.player?.worldZ ?? 0, level: st?.player?.level ?? 0 };
        const items = itemCostMap();
        const questComplete = (quest: string) => !!questFlags(client)?.some(f => f.name === quest && f.state === 'complete');
        const rules = item ? openShopRules(shopRules(/./, pos, opts.root), questComplete) : [];
        const rule = openShopRule(rules, shelf, items);
        const row = item && items.get(item.id);
        const base = (row && rule?.stock.get(row.debugname)) ?? 0;
        const spent = readIronmanShopSaving(opts.account, opts.root);
        let part = amount;
        if (item && rule && row && base > 0 && sellerPossible(st, rule.inv)) {
            const exposed = unread + open.reduce((sum, b) => sum + worstShopSaving(b.cost, b.rule, b.base, unitsOf(b)), 0);
            const fits = (n: number) => spent + exposed + worstShopSaving(row.cost, rule, base, n) <= IRONMAN_SHOP_ADVANTAGE_LIMIT_GP;
            part = [10, 5, 1].find(n => n <= amount && fits(n)) ?? 0;
            // One unit is the smallest buy. Only coins paid for the same line can show a changed shelf, so it waits for
            // those. A click at an empty shelf must be in when the unit restocks, so it never waits.
            if (part === 0 && (item.count <= 0 || !open.some(b => b.id === item.id))) part = 1;
            if (part === 0) return { sent: 0 };
            // A ledger over the budget shows that a player filled a shelf before. A unit that can pass the limit is
            // then refused until no player is in view.
            if (spent > IRONMAN_SHOP_ADVANTAGE_BUDGET_GP && !fits(part)) {
                const detail = `${row.debugname} at ${rule.inv}: a player is in view and ${spent} gp of ${IRONMAN_SHOP_ADVANTAGE_LIMIT_GP} gp are spent`;
                log(`IRONMAN_SHOP_BLOCKED ${JSON.stringify({ why: 'saving-budget', detail, spent })}`);
                return { sent: 0, reply: refused(`Iron Man shop guard: ${detail}`) };
            }
        }
        const verdict = item
            ? judgeIronmanShopBuy(rules, shelf, item, part, spent, items)
            : { ok: false as const, why: 'unknown-shop' as const, detail: `no shop item in slot ${action.slot}` };
        if (!verdict.ok) {
            log(`IRONMAN_SHOP_BLOCKED ${JSON.stringify({ why: verdict.why, detail: verdict.detail, spent })}`);
            return { sent: 0, reply: refused(`Iron Man shop guard: ${verdict.detail}`) };
        }
        if (verdict.saving > 0) {
            const total = writeIronmanShopSaving(opts.account, spent + verdict.saving, opts.root);
            log(`IRONMAN_SHOP_SAVING ${JSON.stringify({ inv: verdict.inv, saving: verdict.saving, total })}`);
        }
        // The loss gate on a protected account lets out one shelf INV_BUTTON for exactly this item and slot.
        approveShopBuy(client, { slot: action.slot, id: item!.id, amount: part as 1 | 5 | 10 });
        let reply: any;
        try {
            reply = orig.call(self, { ...action, amount: part });
        } finally {
            clearShopApproval(client);
        }
        if (reply?.success !== false) {
            if (!open.length) { coinsBefore = held(st, COINS); ownSale = false; }
            const line = open.find(b => b.id === item!.id);
            const click = { tick: tickOf(st), amount: part };
            if (line) { line.sends.push(click); line.forecast += verdict.saving; }
            else open.push({ id: item!.id, cost: row!.cost, rule: rule!, base, shown: item!.count, sends: [click], forecast: verdict.saving, heldBefore: held(st, item!.id) });
        }
        return { sent: part, reply };
    };

    // A split click in progress. Later clicks go after it, in the order of the caller.
    let splitting: Promise<unknown> | null = null;
    const sendSplit = async (self: unknown, action: { slot: number }, amount: number, sent: number, id: number | undefined): Promise<unknown> => {
        const start = tickOf(state());
        let left = amount - sent;
        let reply: any;
        for (;;) {
            const st = state();
            const line = (st?.shop?.shopItems ?? []).find((i: any) => i.slot === action.slot);
            if (!line || line.id !== id || (left < amount && line.count <= 0)) break;
            const part = sendPart(self, action, left);
            if (part.reply) reply = part.reply;
            if (part.reply?.success === false) break;
            left -= part.sent;
            if (left <= 0) break;
            if (part.sent > 0) continue;
            if (tickOf(state()) - start >= SPLIT_TICKS || typeof s.onTick !== 'function') break;
            const seen = tickOf(state());
            if (!await waitUntil(s as Session, () => tickOf(state()) > seen, { timeoutTicks: 1 })) break;
        }
        log(`IRONMAN_SHOP_SPLIT ${JSON.stringify({ item: id, amount, sent: amount - left, ticks: tickOf(state()) - start })}`);
        return left < amount ? { success: true, message: `Buying ${amount - left}`, phase: 'dispatch' } : reply ?? refused('Iron Man shop guard: the coins of the last buy did not show');
    };

    const wrapped = function (this: unknown, action: unknown) {
        const a = action as { type?: string; slot?: number; amount?: number } | null;
        if (open.length && !splitting) settle(state());
        if (a?.type === 'shopSell') ownSale = true;
        if (a?.type === 'shopBuy' && typeof a.slot === 'number') {
            const amount = a.amount === undefined ? 1 : a.amount;
            if (amount !== 1 && amount !== 5 && amount !== 10) {
                return { success: false, reason: 'ironman_shop_guard', message: 'unsupported shop quantity' };
            }
            const click = a as { slot: number };
            const id = (state()?.shop?.shopItems ?? []).find((i: any) => i.slot === a.slot)?.id;
            if (!splitting) {
                const part = sendPart(this, click, amount);
                if (part.reply?.success === false || part.sent === amount) return part.reply;
                return queueSplit(this, click, amount, part.sent, id);
            }
            return queueSplit(this, click, amount, 0, id);
        }
        return orig.call(this, action);
    };
    const queueSplit = (self: unknown, action: { slot: number }, amount: number, sent: number, id: number | undefined): Promise<unknown> => {
        const run = (splitting ?? Promise.resolve()).catch(() => {}).then(() => sendSplit(self, action, amount, sent, id));
        splitting = run;
        const done = () => { if (splitting === run) splitting = null; };
        void run.then(done, done);
        return run;
    };
    client.executeBotAction = wrapped;
    guardedClients.add(client);
    const stop = () => {
        if (client.executeBotAction === wrapped) {
            client.executeBotAction = orig;
            guardedClients.delete(client);
        }
    };
    void s.ended?.then(stop, stop);
    return stop;
}
