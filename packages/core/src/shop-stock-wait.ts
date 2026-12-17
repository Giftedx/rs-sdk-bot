// A wait at an open shop for a unit of one item that sends a buy of one unit on each tick while the shelf reads empty.
//
// The engine restocks a shop at the end of a tick (World.ts processCleanup: tick % stockrate === 0, after
// processClientsOut), so a client first sees the new unit in the next tick's state. A bot that buys when it sees the
// unit has its buy run one tick later still. A buy sent on each state with an empty shelf is read in the next tick's
// processClientsIn, after the restock, and takes the unit before any bot that waits to see it. A buy of an empty
// shelf costs nothing: shop.rs2 buy_item says "The shop has run out of stock." and returns, with no coins taken and
// no delay (an empty stock line keeps its slot: Inventory.ts remove keeps a stockobj at count 0).
import { waitUntil, type TickSource } from './ticks';

export type ShelfWaitEnd = 'held' | 'stock' | 'closed' | 'timeout';

export interface ShelfWaitSession extends TickSource {
    direct?: (action: { type: 'shopBuy'; slot: number; amount: number; reason: string }) => Promise<unknown>;
}

export interface ShelfWaitResult {
    // held: a buy sent here took a unit; stock: the shelf shows a unit for the caller to buy; closed: the shop closed.
    end: ShelfWaitEnd;
    // The buy requests sent, at most one a tick (within USER_EVENT_CAP, workers/src/gather/knife-reset.ts).
    sent: number;
    // The ticks the wait took.
    ticks: number;
}

/**
 * Waits up to `timeoutTicks` at the open shop until `held()` grows, the shelf shows `itemId`, or the shop closes.
 * While the shelf line of `itemId` reads 0 it sends one buy of one unit a tick. A session with no `direct`, or a
 * shelf with no line for the item, waits for the unit to show and sends nothing.
 */
export async function waitShelfBuying(
    s: ShelfWaitSession,
    o: { itemId: number; held: () => number; timeoutTicks: number; signal?: AbortSignal; reason?: string },
): Promise<ShelfWaitResult> {
    const start = s.tick();
    const held0 = o.held();
    let end: ShelfWaitEnd = 'timeout';
    let sent = 0;
    let lastSent = -1;
    let seen = -1;
    const done = (st: any): boolean => {
        seen++;
        const shop = st?.shop;
        if (!shop?.isOpen) { end = 'closed'; return true; }
        if (o.held() > held0) { end = 'held'; return true; }
        const row = (shop.shopItems ?? []).find((i: any) => i.id === o.itemId);
        if ((row?.count ?? 0) > 0) { end = 'stock'; return true; }
        // No send on the last tick of the wait: its answer would come after the wait ends.
        const tick = s.tick();
        if (row && typeof row.slot === 'number' && typeof s.direct === 'function' && tick !== lastSent && seen < o.timeoutTicks) {
            lastSent = tick;
            sent++;
            try {
                void Promise.resolve(s.direct({ type: 'shopBuy', slot: row.slot, amount: 1, reason: o.reason ?? 'shelf wait' })).catch(() => {});
            } catch { /* the session ended */ }
        }
        return false;
    };
    await waitUntil(s, done, { timeoutTicks: o.timeoutTicks, signal: o.signal });
    const result = { end, sent, ticks: s.tick() - start };
    console.log(`SHOP_SHELF_WAIT ${JSON.stringify({ item: o.itemId, tick: s.tick(), ...result })}`);
    return result;
}
