// The logged-in ticks of a live quest sweep buy (buyFromShops) at a shelf that reads empty. The bot first buys the
// whole shelf, then asks for one more unit as a live Ironman stage (IRONMAN_LIVE_STAGE=1) and logs the ticks of that
// buy and its result. Live IronKilt plan-50 stood 111 ticks at the Ardougne gem stall's empty ruby shelf.
// Usage: bun scripts/measure/shop-empty-wait.ts <bot> [itemId=1603] [npcId=570] [x=2669] [z=3303] [name=Ruby]
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { sellerShelf } from '../../packages/core/src/shop-index';
import { clearShopItemDrained } from '../../packages/core/src/shop-memory';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { catalogItem } from '../../packages/workers/src/quest/sweep-plan';

const [bot, itemArg, npcArg, xArg, zArg, nameArg] = process.argv.slice(2);
const item = Number(itemArg ?? 1603), npcId = Number(npcArg ?? 570), name = nameArg ?? 'Ruby';
const seller = { npc: 'Seller', npcId, tile: { x: Number(xArg ?? 2669), z: Number(zArg ?? 3303), level: 0 } };
const full = sellerShelf(npcId, catalogItem(item)?.debugname ?? '');
const s = await openBot(bot!);
try {
    if (!full || full.stock < 1) throw Error(`npc ${npcId} does not stock item ${item}`);
    const world = await getWorld();
    // Buy the whole shelf as practice does, then forget the drained mark so that the live buy opens the shop.
    delete process.env.IRONMAN_LIVE_STAGE;
    const drain = await buyFromShops(s, world, [{ id: item, name, count: full.stock, ...seller }]);
    if (drain) throw Error(`shelf buy-out: ${drain}`);
    clearShopItemDrained(npcId, item);
    process.env.IRONMAN_LIVE_STAGE = '1';
    const held0 = countById(s.sdk.getInventory(), item);
    const t0 = s.tick();
    const result = await buyFromShops(s, world, [{ id: item, name, count: 1, ...seller }]);
    const ticks = s.tick() - t0;
    console.log(`SHOP_EMPTY_WAIT ${JSON.stringify({ item, npcId, restockTicks: full.restockTicks, held0, held: countById(s.sdk.getInventory(), item), ticks, result })}`);
    await finish([s], true, `shop-empty-wait ticks=${ticks} result=${result ?? 'bought'}`);
} catch (e) {
    await finish([s], false, String(e));
}
