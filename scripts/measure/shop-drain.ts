// Empties shop shelves for the next step of a bench chain: buys the whole stock of each item from one seller
// (buyFromShops), then drops the items and the pack's coins. The next step starts at a shelf that reads 0, with none
// of the items held and only the bank's coins. The practice world keeps the shelves (scope=shared) between steps.
// Usage: bun scripts/measure/shop-drain.ts <bot> <npcId> <x> <z> <level> <itemId,...>
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { sellerShelf } from '../../packages/core/src/shop-index';
import { clearShopItemDrained } from '../../packages/core/src/shop-memory';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { COINS } from '../../packages/workers/src/quest/sweep-needs';
import { catalogItem } from '../../packages/workers/src/quest/sweep-plan';

const [bot, npcArg, xArg, zArg, levelArg, itemsArg] = process.argv.slice(2);
const npcId = Number(npcArg);
const seller = { npc: 'Seller', npcId, tile: { x: Number(xArg), z: Number(zArg), level: Number(levelArg ?? 0) } };
const ids = (itemsArg ?? '').split(',').filter(Boolean).map(Number);
const s = await openBot(bot!);
try {
    const world = await getWorld();
    const buys = ids.map((id) => {
        const it = catalogItem(id);
        const full = it ? sellerShelf(npcId, it.debugname) : null;
        if (!it || !full || full.stock < 1) throw Error(`npc ${npcId} does not stock item ${id}`);
        return { id, name: it.name, count: full.stock, ...seller };
    });
    const why = await buyFromShops(s, world, buys);
    if (why) throw Error(`shelf buy-out: ${why}`);
    const bought = Object.fromEntries(ids.map((id) => [id, countById(s.sdk.getInventory(), id)]));
    for (const id of [...ids, COINS]) {
        const item = s.sdk.getInventory().find((i) => i.id === id);
        if (item) await s.bot.dropItem(item, 'all');
        // The next step reads the shelf itself: no drained mark from this buy-out.
        clearShopItemDrained(npcId, id);
    }
    const left = [...ids, COINS].filter((id) => countById(s.sdk.getInventory(), id) > 0);
    console.log(`SHOP_DRAIN ${JSON.stringify({ npcId, bought, left })}`);
    await finish([s], left.length === 0, `shop-drain ${JSON.stringify(bought)}${left.length ? ` left ${left.join(',')}` : ''}`);
} catch (e) {
    await finish([s], false, String(e));
}
