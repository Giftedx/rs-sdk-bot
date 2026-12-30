// Eadgar's Ruse needs vodka and a pineapple, and only Heckel Funch in the Grand Tree sells the vodka. Death Plateau, two
// quests earlier in the qp-troll-chain row, goes to the Blurberry bar one room away. This step makes that trip for both:
// Ardougne bank for coins, bread for Death Plateau, Heckel, the bar, then the Grand Tree bank, which takes both items and
// gives the rest of the Death Plateau kit. It ends with a Falador Teleport from the bank, so that the sweep
// goes straight to Burthorpe. With both items banked, Troll Stronghold ends with an Ardougne Teleport (quest-troll.ts), and
// Eadgar's Ruse stages beside the zoo in place of a trip Seers -> Grand Tree -> Ardougne (bench extra:troll-chain-row).
// Usage: bun scripts/route/eadgar-prep.ts <account>
import { getWorld, relogAllowed } from '../../packages/core/src/bot';
import { questFlags } from '../../packages/core/src/quest-status';
import { closeBankChecked, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { sweepReserveLaws } from '../../packages/workers/src/quest/sweep';
import { buyFromShops, sellerBuy } from '../../packages/workers/src/quest/sweep-travel';
import { countById } from '../../packages/core/src/inventory-count';
import { clearShopItemDrained } from '../../packages/core/src/shop-memory';
import { openQuest } from '../generated/quest-lib';
import { relogAfter } from './stall-cakes';

export const VODKA = 2015, PINEAPPLE = 2114;
const COINS = 995, BREAD = 2309, BLURBERRY_SPECIAL = 2028, LAW = 563, AIR = 556, WATER = 555, TROUT = 333, IRON_BAR = 2351;
const HECKEL = { x: 2493, z: 3488, level: 1 }, GRAND_TREE_BANK = { x: 2449, z: 3481, level: 1 };
/** Bread, the special and Heckel's two items cost under 150 coins at full shelves; the rest covers dear shelves. */
export const TRIP_COINS = 500;

/** The Baker of East Ardougne gets one loaf each 100 ticks (ardougne_east.inv [bakery] stock1=bread,10,100). */
const BAKER = 571, LOAF_TICKS = 100, WAIT_SLACK_TICKS = 10, BREAD_WAITS = 3;

/**
 * Buys `want` loaves at the Baker. A short shelf fills while the account is logged out: a wait costs a relog, about 9 ticks,
 * and the next shop, Chadwell in West Ardougne, costs about 175. `wait` gives false when the account cannot log out.
 */
export async function bakerBread(io: { held: () => number; buy: (count: number) => Promise<unknown>; wait: (ticks: number) => Promise<boolean> }, want: number): Promise<{ short: number; waits: number }> {
    const target = io.held() + want;
    const short = () => Math.max(0, target - io.held());
    let waits = 0;
    for (;;) {
        await io.buy(short());
        if (!short() || waits >= BREAD_WAITS || !(await io.wait(short() * LOAF_TICKS + WAIT_SLACK_TICKS))) return { short: short(), waits };
        waits++;
    }
}

/** What the trip buys, from what the account owns. No trip once Death Plateau is under way, or with too few coins. */
export function eadgarPrepBuys(own: (id: number) => number, death: string | undefined): { id: number; count: number }[] {
    if (death !== 'not started' || own(COINS) < TRIP_COINS) return [];
    const kit = [VODKA, PINEAPPLE].filter((id) => own(id) === 0).map((id) => ({ id, count: 1 }));
    if (!kit.length) return [];
    return [{ id: BREAD, count: Math.max(0, 10 - own(BREAD)) }, ...kit, { id: BLURBERRY_SPECIAL, count: own(BLURBERRY_SPECIAL) ? 0 : 1 }].filter((b) => b.count > 0);
}

/**
 * What the pack still needs from the bank for Death Plateau (quest-death.ts), cut to the bank's stock. The runes are the
 * Falador Teleports to Burthorpe and from it (QUEST_EXIT_RUNES.death), from Magic 37. `heldLaws` stay in the bank for
 * later quests and rows. The sweep banks for what is short.
 */
export function deathKit(pack: (id: number) => number, stored: (id: number) => number, magic: number, heldLaws = 0): { id: number; amount: number }[] {
    const kit: [number, number][] = [[BREAD, 10], [TROUT, 10], [IRON_BAR, 1], [COINS, 700], ...(magic >= 37 ? [[LAW, 2], [AIR, 6], [WATER, 2]] as [number, number][] : [])];
    const spare = (id: number) => Math.max(0, stored(id) - (id === LAW ? heldLaws : 0));
    return kit.map(([id, count]) => ({ id, amount: Math.min(spare(id), Math.max(0, count - pack(id))) })).filter((r) => r.amount > 0);
}

export async function runEadgarPrep(account: string): Promise<void> {
    let q = await openQuest({ name: account, cap: 1500, eatAt: 40 });
    try {
        let h = prepHandle(q);
        const flag = () => questFlags((q.s as { client?: unknown }).client)?.find((f) => f.name === 'Death Plateau')?.state;
        await q.waitUntil(() => !!flag() && flag() !== 'unknown', 20);
        const banked = await openBankChecked(h, 'eadgar kit coins');
        const buys = eadgarPrepBuys((id) => (banked[id] ?? 0) + q.cnt(id), flag());
        console.log(`EADGAR_PREP ${JSON.stringify({ death: flag(), buys })}`);
        if (buys.length) {
            const magic = q.s.sdk.getSkill('Magic')?.level ?? 0;
            const later = (process.env.QUEST_CHAIN_NEXT ?? '').split(',').map((k) => k.trim()).filter((k) => k && k !== 'death');
            const heldLaws = sweepReserveLaws(later, magic);
            await depositAllExcept(h, new Set([COINS, LAW, AIR]));
            const camelot = magic >= 45 && (banked[LAW] ?? 0) > heldLaws && (banked[AIR] ?? 0) >= 5;
            await withdrawIdsChecked(h, [
                { id: COINS, amount: Math.max(0, TRIP_COINS - q.cnt(COINS)) },
                ...(camelot ? [{ id: LAW, amount: Math.max(0, 1 - q.cnt(LAW)) }, { id: AIR, amount: Math.max(0, 5 - q.cnt(AIR)) }] : []),
            ]);
            await closeBankChecked(h);
            const world = await getWorld();
            const loaves = buys.find((b) => b.id === BREAD)?.count ?? 0;
            const baker = loaves ? sellerBuy(BREAD, loaves, { x: q.pos()!.worldX, z: q.pos()!.worldZ, level: q.lvl() }) : null;
            const stop = baker && [baker, ...(baker.alts ?? [])].find((c) => c.npcId === BAKER);
            if (baker && stop) {
                const bread = await bakerBread({
                    held: () => q.cnt(BREAD),
                    buy: (count) => buyFromShops(q.s, world, [{ id: BREAD, name: baker.name, count, atLeast: 0, npc: stop.npc, npcId: stop.npcId, tile: stop.tile }], false, undefined, undefined, HECKEL),
                    wait: async (ticks) => {
                        if (!(await relogAllowed(q.s))) return false;
                        const old = q.s, next = await relogAfter(old, ticks);
                        if (next === old) return false;
                        await q.dispose();
                        q = await openQuest({ session: next, ownsSession: true, cap: 1500, eatAt: 40 });
                        h = prepHandle(q);
                        clearShopItemDrained(BAKER, BREAD);
                        return true;
                    },
                }, loaves);
                console.log(`EADGAR_PREP_BREAD ${JSON.stringify({ want: loaves, ...bread })}`);
            }
            for (const b of buys) {
                if (b.id === BREAD) {
                    b.count = Math.max(0, loaves - q.cnt(BREAD));
                    if (!b.count) continue;
                }
                const at = b.id === BREAD ? { x: q.pos()!.worldX, z: q.pos()!.worldZ, level: q.lvl() } : HECKEL;
                const buy = sellerBuy(b.id, b.count, at);
                // The sweeps buy what this trip did not get.
                const why = buy ? await buyFromShops(q.s, world, [buy], false, undefined, undefined, HECKEL) : 'no seller';
                if (why) console.log(`WARN EADGAR_PREP_SHORT ${JSON.stringify({ ...b, why })}`);
            }
            const rows = await openBankChecked(h, 'eadgar kit', GRAND_TREE_BANK);
            await depositAllExcept(h, new Set([COINS, BREAD, BLURBERRY_SPECIAL, LAW, AIR, WATER]));
            await withdrawIdsChecked(h, deathKit(q.cnt, (id) => rows[id] ?? 0, magic, heldLaws));
            await closeBankChecked(h);
            // From here the sweep walks out of the Grand Tree gate before it casts the same teleport (226 staged ticks).
            if (q.cnt(BREAD) >= 10 && q.cnt(TROUT) >= 10 && q.cnt(LAW) >= 2 && q.canCast('magic:falador_teleport')) {
                await q.teleport('eadgar-prep falador', 'magic:falador_teleport', 2965, 3378, { noWalkFallback: true });
            }
        }
        const rows = (q.s as { bankView?: () => readonly { id: number; count: number }[] | undefined }).bankView?.() ?? [];
        const left = [VODKA, PINEAPPLE].map((id) => countById(rows, id));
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
