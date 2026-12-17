// Writes practice shop-seen records for the next step of a bench chain, with no login: `opens` opens of one shop, a
// minute apart and the last one now, that list `count` of the item. The next step reads the shelf as the account's
// shop-seen record shows it (shelfCamped, shelfShortSinceSeen), as on the live server, where a crowd buys each
// restocked unit of a shelf that a practice world keeps stocked.
// Usage: bun scripts/measure/shop-seen-seed.ts <bot> <shop slug> <itemId> <count> <opens>
import { appendShopSeen, shopSlug } from '../../packages/core/src/shop-seen';

const [bot, shop, itemArg, countArg, opensArg] = process.argv.slice(2);
const itemId = Number(itemArg), count = Number(countArg), opens = Number(opensArg);
if (!bot || !shop || ![itemId, count, opens].every(n => Number.isSafeInteger(n) && n >= 0) || opens < 1) {
    console.log('RESULT fail usage: shop-seen-seed.ts <bot> <shop slug> <itemId> <count> <opens>');
    process.exit(2);
}
const now = Date.now();
for (let i = opens - 1; i >= 0; i--) {
    appendShopSeen('localhost:8888', { at: now - i * 60_000, tick: 0, bot, shop: shopSlug(shop), items: [{ id: itemId, name: `item ${itemId}`, count }] });
}
console.log(`RESULT ok shop-seen-seed shop=${shopSlug(shop)} item=${itemId} count=${count} opens=${opens}`);
