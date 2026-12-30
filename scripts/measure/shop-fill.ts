// The Iron Man shop guard against a player who sells to the shelf in the tick of the buy (practice only). The account
// buys 94 law runes from Lundail in one call. The seller stands beside it and logs in first, so the engine reads its
// packets first (World.ts playerLoop).
// Usage: bun scripts/measure/shop-fill.ts <bot> <seller> <alone|watched|fill>
//   alone: the seller never logs in. watched: it stands there. fill: it sells 200 law runes from the tick of the buy.
// `counted` is the shop saving that the server holds for the account (/api/ironman). Over 1,000 gp ends the status.
import { countById } from '../../packages/core/src/inventory-count';
import { accountServer, fetchIronmanStatus, ironmanStatusUrl } from '../../packages/core/src/ironman-status';

const [bot, sellerName, mode] = process.argv.slice(2);
if (!bot || !sellerName || !/^(alone|watched|fill)$/.test(mode ?? '')) {
    console.log('RESULT fail usage: bun scripts/measure/shop-fill.ts <bot> <seller> <alone|watched|fill>');
    process.exit(2);
}
process.env.STALL_TICKS = '0';
const { openBot } = await import('../../packages/core/src/bot');
const { waitTicks, waitUntil } = await import('../../packages/core/src/ticks');
const { attachIronmanShopGuard } = await import('../../packages/workers/src/market/ironman-shop-guard');
const LAW = 563, COINS = 995, WANT = 94;
type Bot = Awaited<ReturnType<typeof openBot>>;
const held = (s: Bot, id: number) => countById(s.sdk.getInventory(), id);
const open = async (s: Bot) => {
    await s.bot.openShop(/^lundail$/i);
    await waitUntil(s, st => (st?.shop?.shopItems ?? []).some((i: { id: number }) => i.id === LAW), { timeoutTicks: 10 });
};

const seller = mode === 'alone' ? undefined : await openBot(sellerName, { log: line => console.log(`MILESTONE seller ${line}`), onStop: async () => {}, onSessionEnd: async () => {} });
if (seller) await open(seller);
const s = await openBot(bot, { onStop: async () => {}, onSessionEnd: async () => {} });
attachIronmanShopGuard(s, { account: s.name });
await open(s);
await waitTicks(s, 2);
const start = s.tick(), coins = held(s, COINS);
let selling = seller && mode !== 'watched';
const sold = (async () => {
    for (let left = 200; seller && selling && left > 0; left -= 50) {
        const slot = seller.sdk.getInventory().find(i => i.id === LAW)?.slot;
        if (slot === undefined) break;
        await Promise.all(Array.from({ length: 5 }, () => seller.direct({ type: 'shopSell', slot, amount: 10, reason: 'SDK' })));
        await waitTicks(seller, 1);
    }
})();
const reply = await s.bot.buyFromShop(/^law rune$/i, WANT);
const ticks = s.tick() - start, got = held(s, LAW), paid = coins - held(s, COINS);
selling = false;
await sold;
const server = accountServer(bot);
const status = server ? await fetchIronmanStatus(ironmanStatusUrl(server, bot)) : null;
const counted = status?.shopAdvantageGp;
const ok = counted !== undefined && counted <= 1000 && (mode === 'fill' ? counted > 0 : got === WANT);
console.log(`RESULT ${ok ? 'ok' : 'fail'} shop-fill mode=${mode} bought=${got} paid=${paid} counted=${counted ?? 'unknown'} ticks=${ticks} players=${s.sdk.getState()?.nearbyPlayers.length} reply=${JSON.stringify(reply?.message)}`);
await seller?.close().catch(() => {});
await s.close().catch(() => {});
process.exit(ok ? 0 : 1);
