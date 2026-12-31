// Sells spare goods of a young account at a store on its way, and buys what the next quest takes from the same store.
// Usage: bun scripts/route/sell-goods.ts <account> <aemad|betty> [rope [quick]]
//   aemad: the Waterfall Quest rewards (diamonds, gold bars) in East Ardougne, before the cake stall.
//   betty: the runes of a new account that Waterfall does not take, for the two boats to Ardougne. Buys the earth runes.
//   rope: buys Ned's rope between the Draynor bank and Betty, so the quest does not send the account back to Draynor (110 ticks).
//   quick: with coins for the rope and the boats no stop at the bank, Ned's talk in two ticks, and one tick for the trade with Betty. What
//   fails goes the slow way after it.
import { withdrawManyFast } from '../../packages/core/src/bank-fast';
import { ensureBankOpen, walkFromBank } from '../../packages/core/src/bank-trip';
import { sendTalkPlan } from '../../packages/core/src/boat';
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import { nedRopeStop, routeHandle } from '../../packages/workers/src/quest/passing-stops';
import { waitUntil } from '../../packages/core/src/ticks';
import { walk } from './smith-unlock';

const COINS = 995, ROPE = 954, DRAYNOR_BANK = { x: 3093, z: 3243, level: 0 };
interface Store { npc: RegExp; tile: { x: number; z: number; level: number }; keep: Readonly<Record<number, number>>; bank?: typeof DRAYNOR_BANK; buy?: { id: number; name: string; to: number }; seller?: { npcId: number; npc: string } }
/** `keep`: the goods to sell, each with the count that stays. */
const STORES: Readonly<Record<string, Store>> = {
    aemad: { npc: /^(aemad|kortan)$/i, tile: { x: 2614, z: 3293, level: 0 }, keep: { 1601: 0, 2357: 0 } },
    betty: { npc: /^betty$/i, tile: { x: 3012, z: 3259, level: 0 }, bank: DRAYNOR_BANK, keep: { 556: 6, 558: 0, 559: 0 },
        buy: { id: 557, name: 'Earth rune', to: 6 },
        seller: { npcId: 583, npc: 'Betty' },
    },
};

/** Ned's 15 coins and the two boats. The spare runes pay for the earth runes. */
export const QUICK_COINS = 60;
const BOAT_COINS = 60;
/** Ned's talk: R goes to the next page, a number is the component of a choice (multi2:com_1 2461, multi3:com_1 2471). */
const NED_TALK = ['R', 2461, 'R', 'R', 2471, 'R', 'R', 'R'] as const, NED = { x: 3099, z: 3258, level: 0 };
type Click = { type: 'shopSell' | 'shopBuy'; slot: number; amount: number };
/** The five clicks of one tick at a store: the largest sales first, and the last places for what the account buys. */
export function quickTrade(pack: readonly { id: number; slot: number; count: number }[], shelf: readonly { id: number; slot: number; count: number }[], store: Pick<Store, 'keep' | 'buy'>): Click[] {
    const buys: Click[] = [], sales: Click[] = [], ware = store.buy && shelf.find(i => i.id === store.buy!.id && i.count > 0);
    if (ware) for (let n = countById(pack, store.buy!.id); n < store.buy!.to; n++) buys.push({ type: 'shopBuy', slot: ware.slot, amount: 1 });
    for (const item of pack) for (let left = store.keep[item.id] === undefined ? 0 : item.count - store.keep[item.id]!; left > 0;) {
        const amount = left >= 10 ? 10 : left >= 5 ? 5 : 1;
        sales.push({ type: 'shopSell', slot: item.slot, amount });
        left -= amount;
    }
    return [...sales.sort((a, b) => b.amount - a.amount).slice(0, Math.max(0, 5 - buys.length)), ...buys].slice(0, 5);
}
async function quickRope(s: Session): Promise<void> {
    await walk(s, NED, 'Ned');
    const ned = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => /^ned$/i.test(n.name)), op = ned?.optionsWithIndex.find(o => /^talk-to$/i.test(o.text));
    if (!ned || !op) return;
    await s.direct({ type: 'interactNpc', npcIndex: ned.index, optionIndex: op.opIndex, reason: 'SDK' });
    if (!await waitUntil(s, () => !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 10 })) return;
    const drain = sendTalkPlan(s.client, NED_TALK);
    await waitUntil(s, () => countById(s.sdk.getInventory(), ROPE) > 0, { timeoutTicks: drain + 3 });
}

if (import.meta.main) {
    const store = STORES[process.argv[3] ?? ''];
    if (!store) throw Error(`no store ${process.argv[3]}`);
    const s = await openBot(process.argv[2]!);
    const start = s.tick(), held = (id: number) => countById(s.sdk.getInventory(), id);
    const quick = process.argv[5] === 'quick', atBank = async (bank: typeof DRAYNOR_BANK): Promise<void> => {
        await walk(s, bank, 'bank on the way');
        if (!(await ensureBankOpen(s, { targetBank: bank, boundsRadius: 6 })).ok) throw Error('bank unavailable');
        const amount = countById(s.sdk.getState()?.bank?.items ?? [], COINS);
        if (amount) await withdrawManyFast(s, [{ id: COINS, amount }]);
    };
    if (store.bank && !(quick && held(COINS) >= QUICK_COINS)) await atBank(store.bank);
    if (quick && !held(ROPE)) await quickRope(s);
    if (process.argv[4] === 'rope' && !held(ROPE)) await walkFromBank(s, () => nedRopeStop(routeHandle(s)));
    const coins = held(COINS);
    await walkFromBank(s, () => walk(s, store.tile, 'store'));
    const open = await s.bot.openShop(store.npc);
    if (open.success && quick) {
        const done = () => held(store.buy!.id) >= store.buy!.to;
        await Promise.all(quickTrade(s.sdk.getInventory(), s.sdk.getState()?.shop?.shopItems ?? [], store).map(click => s.direct({ ...click, reason: 'SDK' })));
        if (!await waitUntil(s, done, { timeoutTicks: 3 })) console.log('WARN the quick trade bought too few');
    }
    if (open.success && !(quick && held(store.buy!.id) >= store.buy!.to && held(COINS) >= BOAT_COINS)) {
        for (const [id, keep] of Object.entries(store.keep)) for (let left = held(Number(id)) - keep; left > 0;) {
            const amount = left >= 10 ? 10 : left >= 5 ? 5 : 1, before = held(Number(id));
            if (!(await s.bot.sellToShop(s.sdk.getInventory().find(i => i.id === Number(id))!, amount)).success || held(Number(id)) >= before) break;
            left = held(Number(id)) - keep;
        }
    }
    if (open.success) await s.bot.closeShop();
    const gained = held(COINS) - coins, short = store.buy && store.seller ? Math.max(0, store.buy.to - held(store.buy.id)) : 0;
    const error = short ? await buyFromShops(s, await getWorld(), [{ id: store.buy!.id, name: store.buy!.name, count: short, ...store.seller!, tile: store.tile }]) : undefined;
    if (quick && store.bank && held(COINS) < BOAT_COINS) await atBank(store.bank);
    await finish([s], gained > 0 && !error, `sell-goods ${JSON.stringify({ gained, coins: held(COINS), ticks: s.tick() - start, open: open.message, ...(error ? { error } : {}) })}`);
}
