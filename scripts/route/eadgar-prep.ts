// Eadgar's Ruse needs vodka and a pineapple, and only Heckel Funch in the Grand Tree sells the vodka. Death Plateau, two
// quests earlier in the qp-troll-chain row, goes to the Blurberry bar one room away. This step makes that trip for both:
// Ardougne bank for coins, bread for Death Plateau, Heckel, the bar, then the Grand Tree bank, where the Death Plateau
// sweep stages its own kit. With both items banked, Troll Stronghold ends with an Ardougne Teleport (quest-troll.ts), and
// Eadgar's Ruse stages beside the zoo in place of a trip Seers -> Grand Tree -> Ardougne (bench extra:troll-chain-row).
// Usage: bun scripts/route/eadgar-prep.ts <account>
import { getWorld } from '../../packages/core/src/bot';
import { questFlags } from '../../packages/core/src/quest-status';
import { closeBankChecked, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { buyFromShops, sellerBuy } from '../../packages/workers/src/quest/sweep-travel';
import { countById } from '../../packages/core/src/inventory-count';
import { openQuest } from '../generated/quest-lib';

export const VODKA = 2015, PINEAPPLE = 2114;
const COINS = 995, BREAD = 2309, BLURBERRY_SPECIAL = 2028, LAW = 563, AIR = 556;
const HECKEL = { x: 2493, z: 3488, level: 1 }, GRAND_TREE_BANK = { x: 2449, z: 3481, level: 1 };
/** Bread, the special and Heckel's two items cost under 150 coins at full shelves; the rest covers dear shelves. */
export const TRIP_COINS = 500;

/** What the trip buys, from what the account owns. No trip once Death Plateau is under way, or with too few coins. */
export function eadgarPrepBuys(own: (id: number) => number, death: string | undefined): { id: number; count: number }[] {
    if (death !== 'not started' || own(COINS) < TRIP_COINS) return [];
    const kit = [VODKA, PINEAPPLE].filter((id) => own(id) === 0).map((id) => ({ id, count: 1 }));
    if (!kit.length) return [];
    return [{ id: BREAD, count: Math.max(0, 10 - own(BREAD)) }, ...kit, { id: BLURBERRY_SPECIAL, count: own(BLURBERRY_SPECIAL) ? 0 : 1 }].filter((b) => b.count > 0);
}

export async function runEadgarPrep(account: string): Promise<void> {
    const q = await openQuest({ name: account, cap: 1500, eatAt: 40 });
    try {
        const h = prepHandle(q);
        const flag = () => questFlags((q.s as { client?: unknown }).client)?.find((f) => f.name === 'Death Plateau')?.state;
        await q.waitUntil(() => !!flag() && flag() !== 'unknown', 20);
        const banked = await openBankChecked(h, 'eadgar kit coins');
        const buys = eadgarPrepBuys((id) => (banked[id] ?? 0) + q.cnt(id), flag());
        console.log(`EADGAR_PREP ${JSON.stringify({ death: flag(), buys })}`);
        if (buys.length) {
            await depositAllExcept(h, new Set([COINS, LAW, AIR]));
            const camelot = (q.s.sdk.getSkill('Magic')?.level ?? 0) >= 45 && (banked[LAW] ?? 0) >= 1 && (banked[AIR] ?? 0) >= 5;
            await withdrawIdsChecked(h, [
                { id: COINS, amount: Math.max(0, TRIP_COINS - q.cnt(COINS)) },
                ...(camelot ? [{ id: LAW, amount: Math.max(0, 1 - q.cnt(LAW)) }, { id: AIR, amount: Math.max(0, 5 - q.cnt(AIR)) }] : []),
            ]);
            await closeBankChecked(h);
            const world = await getWorld();
            for (const b of buys) {
                const at = b.id === BREAD ? { x: q.pos()!.worldX, z: q.pos()!.worldZ, level: q.lvl() } : HECKEL;
                const buy = sellerBuy(b.id, b.count, at);
                // The sweeps buy what this trip did not get.
                const why = buy ? await buyFromShops(q.s, world, [buy], false, undefined, undefined, HECKEL) : 'no seller';
                if (why) console.log(`WARN EADGAR_PREP_SHORT ${JSON.stringify({ ...b, why })}`);
            }
            await openBankChecked(h, 'eadgar kit', GRAND_TREE_BANK);
            await depositAllExcept(h, new Set([COINS, BREAD, BLURBERRY_SPECIAL]));
        }
        const left = [VODKA, PINEAPPLE].map((id) => countById(q.s.sdk.getState()?.bank?.items ?? [], id));
        await q.end(true, `eadgar-prep vodka=${left[0]} pineapple=${left[1]}`);
    } catch (e) { await q.fail(String(e)); }
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/eadgar-prep.ts <account>');
        process.exit(2);
    }
    await runEadgarPrep(account);
}
