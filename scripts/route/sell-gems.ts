// Sells the Waterfall Quest rewards (diamonds, gold bars) at Aemad's store in East Ardougne, on the way to the cake stall.
// Usage: bun scripts/route/sell-gems.ts <account>
import { finish, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { walk } from './smith-unlock';

/** ardougne_east.npc aemad: shop_buy_multiplier 400, and the store takes every item (allstock). */
const STORE = { npc: /^(aemad|kortan)$/i, tile: { x: 2614, z: 3293, level: 0 } }, GOODS = [1601, 2357], COINS = 995;

if (import.meta.main) {
    const s = await openBot(process.argv[2]!);
    const start = s.tick(), held = (id: number) => countById(s.sdk.getInventory(), id), coins = held(COINS);
    await walk(s, STORE.tile, "Aemad's store");
    const open = await s.bot.openShop(STORE.npc);
    if (open.success) {
        for (const id of GOODS) for (let i = s.sdk.getInventory().find(r => r.id === id); i; i = s.sdk.getInventory().find(r => r.id === id)) if (!(await s.bot.sellToShop(i, 1)).success) break;
        await s.bot.closeShop();
    }
    await finish([s], held(COINS) > coins, `sell-gems ${JSON.stringify({ coins: held(COINS) - coins, left: GOODS.map(held), ticks: s.tick() - start, open: open.message })}`);
}
