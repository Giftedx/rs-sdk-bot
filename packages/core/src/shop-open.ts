// A Trade click that the server drops is sent again while the SDK still waits for the shop.
//
// A keeper walks about. An NPC is reached from a side tile only, so a keeper that steps to a diagonal tile ends the
// player's walk and the server drops the click without a message. BotActions.openShop sends Trade once and waits 10 s:
// route chain 51583938254 seed 12 stood 23 ticks at 3013,3204 beside Wydin at 3012,3206 and the row failed. This
// wrapper serves every openShop caller, so no worker needs a retry of its own for it.
//
// The server can also answer "I can't reach that!": the keeper stepped behind a shut door while the player walked. The
// player of route run 52806509281 seed 79 stood at 3214,3415, the keeper of the Varrock general store at 3214,3414, and
// the door between them was shut. The wrapper clicks again (a new click plans a new walk), then tries the other seller.
import {
    classifyQuantity, MAX_SHOP_ACTION_QUANTITY, nextShopStep, shortestNameMatch, SHOP_ACTION_DEADLINE_MS, validateActionQuantity,
} from '../../../vendor/rs-sdk/sdk/action-quantity';
import { countById } from './inventory-count';
import type { NearbyNpc } from '../../../vendor/rs-sdk/sdk/types';
import type { SessionCore } from './session-types';
import { noteShort, shopSlug } from './shop-seen';

/** The Buy clicks that the server handles in one tick: a shop button is a user event, and it reads 5 of them a tick. */
export const SHOP_CLICKS_PER_TICK = 5;
/** Ticks after the first item of a batch in which the rest of the batch must come. */
export const SHOP_BATCH_TICKS = 2;
/** Ticks without an item, at a shelf that no longer holds the count of the clicks, after which another player had the items. */
export const SHOP_LOST_TICKS = 3;

/** The Buy 10, 5 and 1 clicks of one tick that buy the most of `want`. */
export function tickPackets(want: number, perTick = SHOP_CLICKS_PER_TICK): number[] {
    const out: number[] = [];
    for (let left = Math.floor(want); left > 0 && out.length < perTick;) {
        const n = nextShopStep(left);
        out.push(n);
        left -= n;
    }
    return out;
}

/** Ticks without a step, a shop or a dialog after which a Trade click counts as dropped. */
export const TRADE_DROPPED_TICKS = 4;
export const TRADE_RESENDS = 4;

/** The Trade clicks sent again after "I can't reach that!", before openShop fails. */
export const REACH_RETRIES = 3;
/** The farthest second seller of the same shop, in tiles from the player. */
export const OTHER_SELLER_REACH = 6;
/** The farthest door, in tiles, that can part the buyer from a shopkeeper it already sees. */
const SHOP_ROOM_DOOR_REACH = 5;

/**
 * Opens the nearest shut door when the shopkeeper is out of reach. Lowe wanders into the side room of his Varrock shop,
 * and its door at 3234,3426 stands shut on the map: live HaggisBTW stood one tile from him and sent six dead trades.
 */
export async function openShopRoomDoor(s: Pick<SessionCore, 'sdk' | 'bot'>, failure: string | undefined): Promise<boolean> {
    if (!/cannot reach|can'?t[ _]reach/i.test(failure ?? '')) return false;
    const door = (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => /door|gate/i.test(l.name) && l.distance <= SHOP_ROOM_DOOR_REACH && l.optionsWithIndex.some(o => /^open$/i.test(o.text)))
        .sort((a, b) => a.distance - b.distance)[0];
    if (!door) return false;
    const opened = await s.bot.openDoor(door);
    console.log(`SHOP_ROOM_DOOR ${JSON.stringify({ x: door.x, z: door.z, opened: opened.success })}`);
    return opened.success;
}

/**
 * The seller for the next Trade click after the server could not reach seller `last`. The first retry takes the same
 * seller, unless a wall shuts it off. Each later retry takes the other seller that the caller's pattern names, when one
 * is near and in reach.
 */
export function nextSeller(npcs: readonly NearbyNpc[], target: unknown, last: number, retry: number): NearbyNpc | undefined {
    const same = npcs.find(n => n.index === last);
    const other = target instanceof RegExp
        ? npcs.filter(n => n.index !== last && n.name.search(target) >= 0 && n.reachable !== false && n.distance <= OTHER_SELLER_REACH
            && n.optionsWithIndex.some(o => /trade/i.test(o.text))).sort((a, b) => a.distance - b.distance)[0]
        : undefined;
    return retry > 1 || !same || same.reachable === false ? other ?? same : same;
}

export interface TradeWait {
    /** Tick of the last Trade click. */
    sentAt: number;
    /** Tick of the last step of the player. */
    movedAt: number;
    resent: number;
}

/** True when the Trade click got no answer from the server and is due again. */
export function tradeClickDropped(tick: number, wait: TradeWait, busy: boolean): boolean {
    return !busy && wait.resent < TRADE_RESENDS && tick - Math.max(wait.sentAt, wait.movedAt) >= TRADE_DROPPED_TICKS;
}

export function installShopTradeResend(s: Pick<SessionCore, 'sdk' | 'bot' | 'tick' | 'onTick'>): void {
    const open = s.bot.openShop;
    const send = s.sdk.sendInteractNpc;
    if (typeof open !== 'function' || typeof send !== 'function') return;
    let lastSeller = -1;
    const openOnce = async (args: Parameters<typeof open>) => {
        let click: { npc: number; option: number } | null = null;
        let at = '';
        const wait: TradeWait = { sentAt: 0, movedAt: 0, resent: 0 };
        // openShop sends Trade with sendInteractNpc: the click to repeat is read there.
        const own = Object.getOwnPropertyDescriptor(s.sdk, 'sendInteractNpc');
        const recorder: typeof send = (npc, option = 1) => {
            click = { npc, option };
            lastSeller = npc;
            wait.sentAt = s.tick();
            return send.call(s.sdk, npc, option);
        };
        s.sdk.sendInteractNpc = recorder;
        const stop = s.onTick(() => {
            const state = s.sdk.getState();
            const me = state?.player;
            if (!click || !state || !me) return;
            const here = `${me.worldX},${me.worldZ},${me.level}`;
            if (here !== at) { at = here; wait.movedAt = s.tick(); }
            const { npc, option } = click;
            const busy = state.shop?.isOpen === true || state.dialog?.isOpen === true;
            if (!tradeClickDropped(s.tick(), wait, busy)) return;
            const keeper = state.nearbyNpcs.find(n => n.index === npc);
            if (!keeper || keeper.reachable === false) return;
            wait.sentAt = s.tick();
            wait.resent++;
            console.log(`SHOP_TRADE_RESENT ${JSON.stringify({ npc: keeper.name, keeper: [keeper.x, keeper.z], at: here, resent: wait.resent })}`);
            void send.call(s.sdk, npc, option).catch(() => {});
        });
        try {
            return await open.apply(s.bot, args);
        } finally {
            stop();
            if (s.sdk.sendInteractNpc === recorder) {
                if (own) Object.defineProperty(s.sdk, 'sendInteractNpc', own);
                else delete (s.sdk as { sendInteractNpc?: unknown }).sendInteractNpc;
            }
        }
    };
    s.bot.openShop = async function (this: unknown, ...args: Parameters<typeof open>) {
        let result = await openOnce(args);
        for (let retry = 1; retry <= REACH_RETRIES && !result.success && result.reason === 'cant_reach'; retry++) {
            const seller = nextSeller(s.sdk.getState()?.nearbyNpcs ?? [], args[0], lastSeller, retry);
            if (!seller || (seller.reachable === false && !(await openShopRoomDoor(s, result.message)))) break;
            console.log(`SHOP_REACH_RETRY ${JSON.stringify({ npc: seller.name, seller: [seller.x, seller.z], retry })}`);
            result = await openOnce([seller]);
        }
        return result;
    };
}

type BuyFromShop = SessionCore['bot']['buyFromShop'];

/**
 * Prints each purchase with its shelf, so a route log shows what a row needs from which shop:
 * `SHOP_BUY {"shop","id","name","want","got","stock"}`. The units that did not come go to the shelf memory (shop-seen.ts
 * emptyShelfOf), which lets a row wait for the restock.
 */
export function installShopBuyRecord(s: Pick<SessionCore, 'sdk' | 'bot'> & { name?: string }, log: (line: string) => void = console.log): void {
    const buy = s.bot.buyFromShop;
    if (typeof buy !== 'function') return;
    s.bot.buyFromShop = async function (this: unknown, ...args: Parameters<BuyFromShop>): ReturnType<BuyFromShop> {
        const [target, want = 1] = args, shop = s.sdk.getState()?.shop, lines = shop?.isOpen ? shop.shopItems : [];
        const line = typeof target === 'object' && 'id' in target ? lines.find(i => i.id === target.id) : shortestNameMatch(lines, target);
        const stock = line?.count, before = line ? countById(s.sdk.getInventory(), line.id) : 0;
        const result = await buy.apply(s.bot, args);
        if (shop && line) {
            const got = Math.max(0, countById(s.sdk.getInventory(), line.id) - before);
            log(`SHOP_BUY ${JSON.stringify({ shop: shopSlug(shop.title ?? ''), id: line.id, name: line.name, want, got, stock })}`);
            if (got < want) noteShort(s.name, line.id, want - got);
        }
        return result;
    };
}

/**
 * BotActions.buyFromShop sends one Buy click and waits for its items before the next one, so 1,000 arrows take 100
 * ticks. This wrapper sends the clicks of one tick together. A buy of one click, and each buy that cannot start, goes
 * to the SDK as before. The Iron Man shop guard judges every click of the batch, and holds a click back only when a
 * player in view could sell to the shelf first (workers/src/market/ironman-shop-guard.ts).
 */
export function installShopBuyBatch(s: Pick<SessionCore, 'sdk' | 'bot' | 'tick'>): void {
    const single = s.bot.buyFromShop;
    if (typeof single !== 'function' || typeof s.sdk.sendShopBuy !== 'function') return;
    s.bot.buyFromShop = async function (this: unknown, ...args: Parameters<BuyFromShop>): ReturnType<BuyFromShop> {
        const [target, amount = 1] = args;
        const asked = validateActionQuantity(amount, { max: MAX_SHOP_ACTION_QUANTITY });
        const shop = s.sdk.getState()?.shop;
        const lines = shop?.isOpen ? shop.shopItems : [];
        const line = typeof target === 'object' && 'id' in target ? lines.find(i => i.id === target.id) : shortestNameMatch(lines, target);
        const held = () => line ? countById(s.sdk.getInventory(), line.id) : 0;
        const before = held();
        if (!asked.valid || tickPackets(asked.amount).length < 2 || !line || line.count <= 0 || (before === 0 && s.sdk.getInventory().length >= 28)) {
            return single.apply(s.bot, args);
        }
        const want = asked.amount, deadline = Date.now() + SHOP_ACTION_DEADLINE_MS;
        let why = '';
        for (let left = want; left > 0 && Date.now() < deadline;) {
            const start = held();
            let sent = 0;
            for (const n of tickPackets(left)) {
                const r = await s.sdk.sendShopBuy(line.slot, n);
                if (!r.success) { why = r.message; break; }
                sent += n;
            }
            if (sent === 0) break;
            let since = 0;
            const sentAt = s.tick();
            const onShelf = () => s.sdk.getState()?.shop?.shopItems.find(i => i.id === line.id)?.count ?? 0;
            try {
                await s.sdk.waitForCondition(() => {
                    const got = held() - start;
                    if (got > 0 && !since) since = s.tick();
                    return got >= sent || (since > 0 ? s.tick() - since >= SHOP_BATCH_TICKS : s.tick() - sentAt >= SHOP_LOST_TICKS && onShelf() < sent);
                }, 5000);
            } catch { /* nothing came, or the session ended: the count below decides */ }
            const got = held() - start;
            left -= got;
            // A short batch: the shelf, the coins or the pack ended.
            if (why || got < sent) break;
        }
        const amountBought = Math.max(0, held() - before), quantity = classifyQuantity(want, amountBought);
        return {
            success: quantity.complete, item: s.sdk.getInventory().find(i => i.id === line.id), requestedAmount: want, amountBought, partial: quantity.partial,
            message: amountBought > 0 ? `Bought ${line.name} x${amountBought}${quantity.complete ? '' : ` of ${want} requested`}`
                : why || `Failed to buy ${line.name} (no coins, out of stock, or full inventory?)`,
            reason: quantity.complete ? undefined : quantity.partial ? 'partial_fill' : 'timeout',
        };
    };
}
