// Death Plateau takes 10 trout. No shop sells them, so an account whose fish are gone catches them: feathers from the nearest
// shop, and a rod if it has none, the river spots south-west of the Fishing Guild, and a fire on the bank. The salmon caught
// with them are meals for the quests after it, and `meals` asks for a number of them: a run without a meal came to Arrg at 65
// of 99. A trip for meals alone is left out when a tool or the feathers are missing. It ends at the river: eadgar-prep.ts, the
// next step, banks in Ardougne.
// Usage: bun scripts/route/river-trout.ts <account> [trout=10] [meals=0]
import { getWorld } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { componentId } from '../../packages/core/src/logout';
import { tileKnownBlocked } from '../../packages/core/src/world';
import { dropSlotsFast } from '../../packages/core/src/tick-burst';
import { runSessionCookingBatch } from '../../packages/workers/src/bank-artisan/cooking';
import { STAGING_FOODS } from '../../packages/workers/src/combat/trip-kit';
import { foodRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { createFishingDriver, runStagedFishing } from '../../packages/workers/src/gather/fishing';
import { lightRiverFire, litFires, planFireTile } from '../../packages/workers/src/gather/river-fire';
import { closeBankChecked, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { buyFromShops, sellerBuy } from '../../packages/workers/src/quest/sweep-travel';
import { openQuest } from '../generated/quest-lib';

const COINS = 995, ROD = 309, FEATHER = 314, KNIFE = 946, LOGS = 1511, TINDERBOX = 590, TROUT = 333, RAW_TROUT = 335, RAW_SALMON = 331;
const RIVER = { x: 2566, z: 3370 };
export const TROUT_FEATHERS = 60;
const TRIP_COINS = 600;

/** The bank withdrawals of the trip: one log for the fire and one for the knife's ticks. */
export function riverKit(own: (id: number) => number, stored: (id: number) => number): { id: number; amount: number }[] {
    const kit: [number, number][] = [[ROD, 1], [KNIFE, 1], [LOGS, 2], [TINDERBOX, 1], [FEATHER, TROUT_FEATHERS], [COINS, TRIP_COINS]];
    return kit.map(([id, count]) => ({ id, amount: Math.min(stored(id), Math.max(0, count - own(id))) })).filter((r) => r.amount > 0);
}

/** The raw salmon to drop, so that the pack has a free slot for each trout that is still short. */
export function salmonDrops(pack: readonly { id: number; slot: number }[], short: number): number[] {
    const over = short - (28 - pack.length);
    return over > 0 ? pack.filter((i) => i.id === RAW_SALMON).slice(0, over).map((i) => i.slot) : [];
}

const MEALS = [...STAGING_FOODS.map(([id]) => id), 1891];
/** The fish still to catch: the trout that are short, or the meals that the account lacks beside those trout. `own` counts pack and bank. */
export const fishShort = (own: (id: number) => number, trout: number, meals: number): number => Math.max(
    0, trout - own(TROUT) - own(RAW_TROUT),
    meals > 0 ? trout + meals - [...MEALS, RAW_TROUT, RAW_SALMON].reduce((n, id) => n + own(id), 0) : 0,
);

export async function runRiverTrout(account: string, want = 10, meals = 0): Promise<void> {
    const q = await openQuest({ name: account, cap: 1500, eatAt: 40 });
    try {
        const h = prepHandle(q);
        const bank = await openBankChecked(h, 'river trout kit');
        // A fire burns trout below Cooking 49 (cooking_generic.dbrow successchance 88,432): 2 of 10 on seed 8 of hosted run 52919535799.
        const spare = (q.s.sdk.getSkill('Cooking')?.baseLevel ?? 1) < 49 ? 6 : 0;
        const owned = () => (bank[TROUT] ?? 0) + q.cnt(TROUT);
        const short = () => (owned() >= want ? 0 : Math.max(0, want + spare - owned() - q.cnt(RAW_TROUT)));
        const more = () => Math.max(short(), fishShort((id) => q.cnt(id) + (id === RAW_TROUT || id === RAW_SALMON ? 0 : bank[id] ?? 0), want, meals));
        const tools = [ROD, TINDERBOX, LOGS].every((id) => q.has(id) || (bank[id] ?? 0) > 0);
        if (!short() && more() && !tools) console.log('RIVER_TROUT no tools for the meals');
        if (short() || (more() && tools)) {
            await depositAllExcept(h, new Set([COINS, ROD, FEATHER, KNIFE, LOGS, TINDERBOX, TROUT, RAW_TROUT, RAW_SALMON]));
            await withdrawIdsChecked(h, riverKit(q.cnt, (id) => bank[id] ?? 0));
            await closeBankChecked(h);
            for (const id of [TINDERBOX, LOGS]) if (!q.has(id)) await q.fail(`river trout: no item ${id}`);
            const feathers = TROUT_FEATHERS - q.cnt(FEATHER);
            const at = { x: q.pos()!.worldX, z: q.pos()!.worldZ, level: q.lvl() };
            const rod = q.has(ROD) ? null : sellerBuy(ROD, 1, at), buy = feathers > 0 ? sellerBuy(FEATHER, feathers, at) : null;
            // Each shop with a fly fishing rod sells feathers too.
            const buys = [...(rod ? [rod] : []), ...(buy ? [{ ...buy, atLeast: Math.min(want, feathers) }] : [])];
            const why = buys.length ? await buyFromShops(q.s, await getWorld(), buys) : null;
            if (why && short()) await q.fail(`river trout rod and feathers: ${why}`);
            if (why) console.log(`RIVER_TROUT no feathers for the meals: ${why}`);
            else await q.travel('to the river', { ...RIVER, level: 0, tol: 3 });
            const started = q.s.tick();
            const driver = createFishingDriver(q.s, () => false);
            while (!why && more()) {
                const drops = salmonDrops(q.inv(), short());
                if (drops.length) await dropSlotsFast(q.s, drops, { waitForSettle: true });
                if (q.inv().length >= 28 && !short()) break;
                if (q.inv().length >= 28) await q.fail('river trout: pack full');
                const knife = q.has(KNIFE) && q.cnt(LOGS) > 1 ? { make1: componentId('skill_multi3:make1_a'), drop: false } : undefined;
                await runStagedFishing(driver, { method: 'fly', amount: Math.min(more(), 28 - q.inv().length), cap: 600, maxAttempts: 100, progressTicks: 200, ...(knife ? { knife } : {}) });
            }
            console.log(`RIVER_TROUT ${JSON.stringify({ trout: q.cnt(RAW_TROUT), salmon: q.cnt(RAW_SALMON), ticks: q.s.tick() - started })}`);
        } else await closeBankChecked(h);
        const raw = () => q.cnt(RAW_TROUT) + q.cnt(RAW_SALMON);
        const locs = () => q.s.sdk.getState()?.nearbyLocs ?? [], refused = new Set<string>();
        const fireAt = (x: number, z: number) => litFires(locs()).find((l) => l.x === x && l.z === z);
        let lit: { x: number; z: number } | undefined;
        for (let tries = 0; raw() && tries < 4; tries++) {
            // The box of a Fishing level holds the light until it is closed, and lightRiverFire closes it.
            if (!lit || !fireAt(lit.x, lit.z)) lit = await lightRiverFire(q.s, {
                log: LOGS, over: () => false, fireAt, refused,
                tile: (me, level) => planFireTile({ me, spot: undefined, blocked: (x, z) => refused.has(`${x},${z}`) || tileKnownBlocked(level, x, z) || locs().some((l) => l.x === x && l.z === z) }),
            });
            if (!lit) break;
            try {
                for (const [food, id] of [['trout', RAW_TROUT], ['salmon', RAW_SALMON]] as const) {
                    const n = q.cnt(id);
                    if (n) await runSessionCookingBatch(q.s, foodRecipe(food)!, 'fire', n, 8 * n + 20);
                }
            } catch (e) {
                // A meal that the guard eats from the pack ends the count of the batch. The next try cooks the rest.
                if (!/does not reconcile/.test(String(e))) throw e;
                console.log(`RIVER_TROUT batch again: ${e}`);
            }
        }
        const have = countById(q.inv(), TROUT) + (bank[TROUT] ?? 0);
        if (have < want) await q.fail(`river trout ${have} of ${want}`);
        await q.end(true, `river-trout trout=${have} salmon=${q.cnt(329)}`);
    } catch (e) { await q.fail(String(e)); }
}

if (import.meta.main) {
    const [account, want = '10', meals = '0'] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/river-trout.ts <account> [trout] [meals]');
        process.exit(2);
    }
    await runRiverTrout(account, Number(want), Number(meals));
}
