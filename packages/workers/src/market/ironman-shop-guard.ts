// Shop buys that keep an account's Iron Man status.
//
// The server (rs-sdk shop.rs2 `ironman_shop_buy`, Player.ironmanShopBuy) ends Iron Man status for good when the account
// buys an item the shop does not stock by default, or when its total saving on heavily overstocked items passes
// 1,000 gp. A unit counts as a saving when its price is at most 90% of the price at default stock; the saving is the
// difference. This guard checks each buy click against the nearby shopkeeper's default stock and keeps a running
// total per account below a budget under that limit.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeAtomicFile } from '../../../core/src/atomic-file';
import type { Session } from '../../../core/src/inprocess';
import { approveShopBuy, clearShopApproval } from '../../../core/src/ironman-loss-gate';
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
    // The open shop is the nearby shop whose default stock holds the most of the shown items.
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
    const row = items.get(item.id);
    if (!rule || !row) return { ok: false, why: 'unknown-shop', detail: `no nearby shop stocks item ${item.id} or its shelf` };
    const base = rule.stock.get(row.debugname);
    if (base === undefined || base <= 0) return { ok: false, why: 'unstocked', detail: `${rule.inv} does not stock ${row.debugname} by default` };
    const saving = overstockAdvantage(row.cost, rule, base, item.count, amount);
    if (spent + saving > budget) {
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

/** Wrap the session's actions so a buy click that would end Iron Man status is refused before it reaches the server. */
export function attachIronmanShopGuard(
    s: Pick<Session, 'sdk'> & Partial<Pick<Session, 'client' | 'ended'>>,
    opts: { account: string; root?: string; log?: (line: string) => void },
): () => void {
    const log = opts.log ?? ((line: string) => console.log(line));
    const client = s.client as { executeBotAction?: (action: unknown) => unknown } | undefined;
    const orig = client?.executeBotAction;
    if (!client || typeof orig !== 'function' || guardedClients.has(client)) return () => {};
    const wrapped = function (this: unknown, action: unknown) {
        const a = action as { type?: string; slot?: number; amount?: number } | null;
        if (a?.type === 'shopBuy' && typeof a.slot === 'number') {
            const amount = a.amount === undefined ? 1 : a.amount;
            if (amount !== 1 && amount !== 5 && amount !== 10) {
                return { success: false, reason: 'ironman_shop_guard', message: 'unsupported shop quantity' };
            }
            const st = s.sdk?.getState?.() as any;
            const shelf: { slot: number; id: number; count: number }[] = st?.shop?.shopItems ?? [];
            const item = shelf.find(i => i.slot === a.slot);
            const pos = { x: st?.player?.worldX ?? 0, z: st?.player?.worldZ ?? 0, level: st?.player?.level ?? 0 };
            const spent = readIronmanShopSaving(opts.account, opts.root);
            const questComplete = (quest: string) => !!questFlags(client)?.some(f => f.name === quest && f.state === 'complete');
            const verdict = item
                ? judgeIronmanShopBuy(openShopRules(shopRules(/./, pos, opts.root), questComplete), shelf, item, amount, spent, itemCostMap())
                : { ok: false as const, why: 'unknown-shop' as const, detail: `no shop item in slot ${a.slot}` };
            if (!verdict.ok) {
                log(`IRONMAN_SHOP_BLOCKED ${JSON.stringify({ why: verdict.why, detail: verdict.detail, spent })}`);
                return { success: false, reason: 'ironman_shop_guard', message: `Iron Man shop guard: ${verdict.detail}` };
            }
            if (verdict.saving > 0) {
                const total = writeIronmanShopSaving(opts.account, spent + verdict.saving, opts.root);
                log(`IRONMAN_SHOP_SAVING ${JSON.stringify({ inv: verdict.inv, saving: verdict.saving, total })}`);
            }
            // The loss gate on a protected account lets out one shelf INV_BUTTON for exactly this item and slot.
            approveShopBuy(client, { slot: a.slot, id: item!.id, amount });
            try {
                return orig.call(this, action);
            } finally {
                clearShopApproval(client);
            }
        }
        return orig.call(this, action);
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
