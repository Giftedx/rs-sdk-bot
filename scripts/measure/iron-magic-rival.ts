// The Iron Man Magic route after two other players were at its shops. The first one buys the whole shelf of body and water
// runes in Port Sarim, the second one both staves of earth in Varrock. Both leave before the account logs in, because the
// logged-out wait of the route runs the practice world with nobody online. The route then has to wait for the shelves
// (extra:specialist-iron-magic-rival).
// Usage: bun scripts/measure/iron-magic-rival.ts <account> <rival at Betty> <rival at Zaff>
import { openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { hasIronmanLossGate } from '../../packages/core/src/ironman-loss-gate';
import { waitTicks } from '../../packages/core/src/ticks';
import { openShopNpc } from '../../packages/workers/src/bank-artisan/amulet-trip';
import { attachIronmanShopGuard } from '../../packages/workers/src/market/ironman-shop-guard';
import { logoutSession } from '../gathering-specialist-lib';
import { playIronMagic } from '../iron-magic-specialist';

const WATER = 555, BODY = 559, STAFF_OF_EARTH = 1385;

if (import.meta.main) {
    const [account, bettyName, zaffName] = process.argv.slice(2);
    if (!account || !bettyName || !zaffName) throw Error('usage: bun scripts/measure/iron-magic-rival.ts <account> <rival at Betty> <rival at Zaff>');
    // The end of a rival's login is no end of the route. The bench reads the first START line as the account's.
    const quiet = { onSessionEnd: async () => {}, log: (line: string) => console.log(`MILESTONE rival ${line}`) };
    /** Buys each line down to nothing. Returns the units that this player holds. */
    const empty = async (s: Session, npc: RegExp, ids: readonly number[]): Promise<number[]> => {
        // The practice has the Iron Man rules, so the loss gate of the rival wants the guard's approval too.
        if (hasIronmanLossGate(s.client)) attachIronmanShopGuard(s, { account: s.name });
        await openShopNpc(s, npc, 'rival');
        for (let clicks = 0; clicks < 900; clicks++) {
            const row = (s.sdk.getState()?.shop?.shopItems ?? []).find((i: { id: number; count: number }) => ids.includes(i.id) && i.count > 0);
            if (!row) break;
            await Promise.all([1, 2, 3, 4, 5].map(() => s.direct({ type: 'shopBuy', slot: row.slot, amount: row.count >= 10 ? 10 : 1, reason: 'SDK' })));
            await waitTicks(s, 1);
        }
        const held = ids.map(id => countById(s.sdk.getInventory(), id));
        await logoutSession(s);
        return held;
    };
    const betty = await openBot(bettyName, quiet);
    console.log(`IRON_MAGIC_RIVAL runes=${(await empty(betty, /^betty$/i, [WATER, BODY])).join('/')}`);
    const zaff = await openBot(zaffName, quiet);
    console.log(`IRON_MAGIC_RIVAL staves=${(await empty(zaff, /^zaff$/i, [STAFF_OF_EARTH])).join('/')}`);
    await playIronMagic(account);
}
