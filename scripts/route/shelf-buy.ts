// Buys the units that an empty shelf kept back, at the counter where a step ended. plan-row-live.ts (shelfWait) runs it
// after the logged-out wait for the restock and before it starts the step again.
// The row profile owns the key SHOP, so each key here starts with SHELF_.
// Usage: bun scripts/route/shelf-buy.ts <account> SHELF_SHOP=<SHOP_SEEN key> SHELF_ITEM=<id> SHELF_COUNT=<units>
import { finish, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { noteShort, shopSlug } from '../../packages/core/src/shop-seen';
import { waitUntil } from '../../packages/core/src/ticks';

/** A keeper farther than this is not at the counter where the step ended. */
const COUNTER_TILES = 12;

export async function shelfBuy(s: Session, shop: string, id: number, count: number): Promise<{ ok: boolean; detail: string }> {
    const view = () => s.sdk.getState(), held = () => countById(s.sdk.getInventory(), id);
    const at = () => { const v = view()?.shop; return v?.isOpen && shopSlug(v.title ?? '') === shop ? v : null; };
    const keepers = (view()?.nearbyNpcs ?? []).filter(n => n.distance <= COUNTER_TILES && n.optionsWithIndex.some(o => /^(?:trade|buy)$/i.test(o.text)))
        .sort((a, b) => a.distance - b.distance);
    for (const keeper of keepers.slice(0, 3)) {
        await s.bot.openShop(keeper);
        await waitUntil(s, () => !!at()?.shopItems.length, { timeoutTicks: 5 });
        if (at()) break;
        if (view()?.shop?.isOpen) await s.bot.closeShop();
    }
    if (!at()) return { ok: false, detail: `no keeper of ${shop} at the counter` };
    const start = held();
    const line = at()!.shopItems.find(i => i.id === id), name = line?.name ?? `item ${id}`;
    if (line && line.count > 0) {
        await s.bot.buyFromShop(line, Math.min(count, line.count));
        await waitUntil(s, () => held() > start, { timeoutTicks: 6 });
    }
    const got = held() - start;
    noteShort(s.name, id, count - got);
    // The shelf without the bought units shows a tick after them: the runner reads it for the next wait.
    if (got < count) await waitUntil(s, () => at()?.shopItems.find(i => i.id === id)?.count === 0, { timeoutTicks: 2 });
    await s.bot.closeShop();
    return { ok: got >= count, detail: `bought ${got} of ${count} ${name}` };
}

if (import.meta.main) {
    const account = process.argv[2], arg = (k: string) => process.argv.slice(3).find(a => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? process.env[k];
    const shop = arg('SHELF_SHOP'), id = Number(arg('SHELF_ITEM')), count = Number(arg('SHELF_COUNT') ?? 1);
    if (!account || !shop || !Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(count) || count < 1) {
        console.log('RESULT fail usage: bun scripts/route/shelf-buy.ts <account> SHELF_SHOP=<SHOP_SEEN key> SHELF_ITEM=<id> SHELF_COUNT=<units>');
        process.exit(2);
    }
    const s = await openBot(account);
    try {
        const r = await shelfBuy(s, shop, id, count);
        await finish([s], r.ok, `shelf-buy ${r.detail}`);
    } catch (e) { await finish([s], false, String(e)); }
}
