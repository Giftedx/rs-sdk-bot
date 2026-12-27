// Empties shop shelves for the next step of a bench chain: buys the whole stock of each item from each seller in turn
// (buyFromShops), then drops the items and the pack's coins. The next step starts at shelves that read 0, with none
// of the items held and only the bank's coins. The practice world keeps the shelves (scope=shared) between steps.
// With --seen, the script opens each drained shop once more, so the account's shop-seen record shows the empty shelf
// (the live state of an account that read 0 at a seller before).
// With --as <account>, that account buys and keeps the items: the next step finds the shelf as another player left it, and
// the chain's account keeps its pack, its coins and its clock. --leave <count> leaves that many of each item on the shelf.
// Usage: bun scripts/measure/shop-drain.ts <bot> [--seen] [--as <account>] [--leave <count>] <npcId> <x> <z> <level> <itemId,...> [<npcId> <x> <z> <level> <itemId,...>]...
import { parseArgs } from 'node:util';
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { sellerShelf } from '../../packages/core/src/shop-index';
import { clearShopItemDrained } from '../../packages/core/src/shop-memory';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { COINS } from '../../packages/workers/src/quest/sweep-needs';
import { catalogItem } from '../../packages/workers/src/quest/sweep-plan';

const { values: { seen, as: buyer, leave }, positionals: [bot, ...args] } = parseArgs({ args: process.argv.slice(2), allowPositionals: true,
    options: { seen: { type: 'boolean', default: false }, as: { type: 'string' }, leave: { type: 'string', default: '0' } } });
if (!bot || args.length === 0 || args.length % 5 !== 0 || !/^\d+$/.test(leave)) throw Error('usage: shop-drain.ts <bot> [--seen] [--as <account>] [--leave <count>] (<npcId> <x> <z> <level> <itemId,...>)...');
const groups = Array.from({ length: args.length / 5 }, (_, g) => args.slice(g * 5, g * 5 + 5));
// The bench reads START and LEDGER lines as those of its own account.
const s = await openBot(buyer ?? bot, buyer ? { log: (line) => console.log(line.startsWith('RESULT ') ? line : `MILESTONE rival ${line}`) } : {});
try {
    const world = await getWorld();
    const bought: Record<string, Record<number, number>> = {};
    for (const [npcArg, xArg, zArg, levelArg, itemsArg] of groups) {
        const npcId = Number(npcArg);
        const seller = { npc: `Seller ${npcId}`, npcId, tile: { x: Number(xArg), z: Number(zArg), level: Number(levelArg) } };
        const ids = itemsArg!.split(',').filter(Boolean).map(Number);
        const buys = ids.map((id) => {
            const it = catalogItem(id);
            const full = it ? sellerShelf(npcId, it.debugname) : null;
            if (!it || !full || full.stock < 1) throw Error(`npc ${npcId} does not stock item ${id}`);
            return { id, name: it.name, count: full.stock - Number(leave), ...seller };
        });
        const why = await buyFromShops(s, world, buys);
        if (why) throw Error(`shelf buy-out at npc ${npcId}: ${why}`);
        bought[npcId] = Object.fromEntries(ids.map((id) => [id, countById(s.sdk.getInventory(), id)]));
        // The open of this buy prints the full shelf; one more open prints it empty. Its 0-stock result is expected.
        if (seen) await buyFromShops(s, world, buys.map((b) => ({ ...b, count: 1 })));
        for (const id of buyer ? [] : ids) {
            const item = s.sdk.getInventory().find((i) => i.id === id);
            if (item) await s.bot.dropItem(item, 'all');
        }
        // The next step reads the shelf itself: no drained mark from this buy-out.
        for (const id of ids) clearShopItemDrained(npcId, id);
    }
    const coins = s.sdk.getInventory().find((i) => i.id === COINS);
    if (coins && !buyer) await s.bot.dropItem(coins, 'all');
    const ids = buyer ? [] : [...new Set(groups.flatMap((g) => g[4]!.split(',').map(Number))), COINS];
    const left = ids.filter((id) => countById(s.sdk.getInventory(), id) > 0);
    console.log(`SHOP_DRAIN ${JSON.stringify({ bought, seen, left })}`);
    await finish([s], left.length === 0, `shop-drain ${JSON.stringify(bought)}${left.length ? ` left ${left.join(',')}` : ''}`);
} catch (e) {
    await finish([s], false, String(e));
}
