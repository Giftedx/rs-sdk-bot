// Sells spare goods of a young account at a store on its way, and buys what the next quest takes from the same store.
// Usage: bun scripts/route/sell-goods.ts <account> <aemad|betty> [rope]
//   aemad: the Waterfall Quest rewards (diamonds, gold bars) in East Ardougne, before the cake stall.
//   betty: the runes of a new account that Waterfall does not take, for the two boats to Ardougne. Buys the earth runes.
//   rope: buys Ned's rope between the Draynor bank and Betty, so the quest does not send the account back to Draynor (110 ticks).
import { withdrawManyFast } from '../../packages/core/src/bank-fast';
import { ensureBankOpen, walkFromBank } from '../../packages/core/src/bank-trip';
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { nedRopeStop, routeHandle } from '../../packages/workers/src/quest/passing-stops';
import { walk } from './smith-unlock';

const COINS = 995, DRAYNOR_BANK = { x: 3093, z: 3243, level: 0 };
interface Store { npc: RegExp; tile: { x: number; z: number; level: number }; keep: Readonly<Record<number, number>>; bank?: typeof DRAYNOR_BANK; buy?: { id: number; name: string; to: number }; seller?: { npcId: number; npc: string } }
/** `keep`: the goods to sell, each with the count that stays. */
const STORES: Readonly<Record<string, Store>> = {
    aemad: { npc: /^(aemad|kortan)$/i, tile: { x: 2614, z: 3293, level: 0 }, keep: { 1601: 0, 2357: 0 } },
    betty: { npc: /^betty$/i, tile: { x: 3012, z: 3259, level: 0 }, bank: DRAYNOR_BANK, keep: { 556: 6, 558: 0, 559: 0 },
        buy: { id: 557, name: 'Earth rune', to: 6 },
        seller: { npcId: 583, npc: 'Betty' },
    },
};

if (import.meta.main) {
    const store = STORES[process.argv[3] ?? ''];
    if (!store) throw Error(`no store ${process.argv[3]}`);
    const s = await openBot(process.argv[2]!);
    const start = s.tick(), held = (id: number) => countById(s.sdk.getInventory(), id);
    if (store.bank) {
        await walk(s, store.bank, 'bank on the way');
        if (!(await ensureBankOpen(s, { targetBank: store.bank, boundsRadius: 6 })).ok) throw Error('bank unavailable');
        const amount = countById(s.sdk.getState()?.bank?.items ?? [], COINS);
        if (amount) await withdrawManyFast(s, [{ id: COINS, amount }]);
    }
    if (process.argv[4] === 'rope' && !held(954)) await walkFromBank(s, () => nedRopeStop(routeHandle(s)));
    const coins = held(COINS);
    await walkFromBank(s, () => walk(s, store.tile, 'store'));
    const open = await s.bot.openShop(store.npc);
    if (open.success) {
        for (const [id, keep] of Object.entries(store.keep)) for (let left = held(Number(id)) - keep; left > 0;) {
            const amount = left >= 10 ? 10 : left >= 5 ? 5 : 1, before = held(Number(id));
            if (!(await s.bot.sellToShop(s.sdk.getInventory().find(i => i.id === Number(id))!, amount)).success || held(Number(id)) >= before) break;
            left = held(Number(id)) - keep;
        }
        await s.bot.closeShop();
    }
    const gained = held(COINS) - coins, short = store.buy && store.seller ? Math.max(0, store.buy.to - held(store.buy.id)) : 0;
    const error = short ? await buyFromShops(s, await getWorld(), [{ id: store.buy!.id, name: store.buy!.name, count: short, ...store.seller!, tile: store.tile }]) : undefined;
    await finish([s], gained > 0 && !error, `sell-goods ${JSON.stringify({ gained, coins: held(COINS), ticks: s.tick() - start, open: open.message, ...(error ? { error } : {}) })}`);
}
