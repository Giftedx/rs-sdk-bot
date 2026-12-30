// Eat to full: eats the meals in the pack, cheapest first, until the hitpoints reach the base level (or AT=<level>) or
// the pack holds no meal. The session eat guard eats only in a fight, so an account with few hitpoints stays at that
// level out of combat until it eats. Usage: bun scripts/eat-to-full.ts <account> [AT=<level>] [BANK=1] (an argument or an
// environment variable, which .practice/mock-run/run.ts sets from a KEY=value argument). With BANK=1 a pack with too
// little food first takes meals at the nearest bank: a death by a player respawns at 1 hitpoint with an empty pack
// (server pvp_death_mark.rs2), and the quest guard stops each step at that level (plan-row-live.ts healStep).
import { openBot, finish } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import { objIdByDebugName, questFoodDefinitions } from '../packages/core/src/sustain';
import { withdrawBatchFast } from '../packages/core/src/bank-trip';
import { stagingFoodPlan } from '../packages/workers/src/combat/trip-kit';
import { DRAGON_GNOME_MEALS } from '../packages/workers/src/quest/sweep-plan';

// Cooked fish meals by hitpoints healed, the least first. The heal of each comes from the content
// (consume_normal.dbrow, read by core/sustain.ts questFoodDefinitions).
export const MEALS_BY_HEAL: readonly { id: number; heal: number }[] = ['trout', 'salmon', 'tuna', 'lobster', 'bass', 'swordfish', 'shark']
    .map(n => objIdByDebugName(n)!).map(id => ({ id, heal: questFoodDefinitions().get(id)!.heal })).sort((a, b) => a.heal - b.heal);

/** The meals that a pack can hold: the fish, and the gnome meals of a quest such as Monkey Madness. No bank trip takes a
 *  gnome meal. An account in the dungeon of Ape Atoll has no way to a bank, but its pack is full of them. */
const PACK_MEALS: readonly { id: number; heal: number }[] = [...MEALS_BY_HEAL,
    ...DRAGON_GNOME_MEALS.flatMap(id => { const heal = questFoodDefinitions().get(id)?.heal; return heal ? [{ id, heal }] : []; })].sort((a, b) => a.heal - b.heal);

// The next meal to eat: the cheapest one in the pack whose heal does not waste more than half of itself, else the
// cheapest at all (the last bite to full).
export function nextMeal(pack: readonly { id: number }[], missing: number): number | undefined {
    const held = PACK_MEALS.filter(m => pack.some(i => i.id === m.id));
    return (held.find(m => m.heal <= missing * 2) ?? held[0])?.id;
}

// The AT level from an `AT=<level>` argument, else from the AT environment variable; undefined for none.
export function parseAt(args: readonly string[], env: string | undefined): number | undefined {
    const text = args.find(a => /^AT=\d+$/.test(a))?.slice(3) ?? env;
    if (text === undefined || text === '') return undefined;
    const n = Number(text);
    if (!Number.isSafeInteger(n) || n < 1 || n > 99) throw Error(`AT=${text} is not a level from 1 to 99`);
    return n;
}

/** The meals to take at a bank for `want` hitpoints, beyond the meals of the pack. */
export function bankMeals(bank: readonly { id: number; count: number }[], pack: readonly { id: number }[], hp: number, want: number): { id: number; amount: number }[] {
    const held = pack.reduce((sum, i) => sum + (PACK_MEALS.find(m => m.id === i.id)?.heal ?? 0), 0);
    return stagingFoodPlan(bank, hp + held, want, 28 - pack.length).map(({ id, n }) => ({ id, amount: n }));
}

export async function eatToFull(s: Session, target?: number): Promise<{ ok: boolean; eaten: number; hp: number; detail: string }> {
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0, base = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const want = Math.min(target ?? base(), base());
    let eaten = 0;
    // The server drops a bite inside the 3-tick eat delay: send it again after 2 quiet ticks (trip-kit.ts healForStaging).
    for (let i = 0; i < 28 * 4 && hp() < want; i++) {
        const id = nextMeal(s.sdk.getInventory(), want - hp());
        if (id === undefined) break;
        const item = s.sdk.getInventory().find(x => x.id === id)!;
        const held = () => s.sdk.getInventory().filter(x => x.id === id).length, count = held();
        const option = item.optionsWithIndex.find(o => /^eat$/i.test(o.text))?.opIndex ?? 1;
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: option, reason: 'eat to full' });
        if (await waitUntil(s, () => held() < count, { timeoutTicks: 2 })) eaten++;
    }
    return { ok: hp() >= want, eaten, hp: hp(), detail: `hp ${hp()} of ${want} after ${eaten} meals` };
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/eat-to-full.ts <account> [AT=<level>]'); process.exit(2); }
    let at: number | undefined;
    try { at = parseAt(process.argv.slice(3), process.env.AT); } catch (e) { console.log(`RESULT fail ${String(e)}`); process.exit(2); }
    const bank = process.argv.includes('BANK=1') || process.env.BANK === '1';
    const s = await openBot(account);
    try {
        if (bank) {
            const hp = s.sdk.getSkill('Hitpoints'), want = Math.min(at ?? 99, hp?.baseLevel ?? 10);
            if (bankMeals([{ id: MEALS_BY_HEAL[0]!.id, count: 28 }], s.sdk.getInventory(), hp?.level ?? want, want).length) {
                const { inspectFundingBank } = await import('./ironman-live-run/plan-row-live');
                await inspectFundingBank(s);
                const take = bankMeals(s.bankObservation?.()?.items ?? [], s.sdk.getInventory(), hp?.level ?? want, want);
                if (take.length) await withdrawBatchFast(s, take, (pred, ticks) => waitUntil(s, pred, { timeoutTicks: ticks }), { timeoutTicks: 10 });
                await s.direct({ type: 'closeModal', reason: 'SDK close bank' });
                await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 4 });
            }
        }
        const r = await eatToFull(s, at);
        // With BANK=1 every owned meal is eaten, so a shortfall is no fault of this step: the row after it decides.
        await finish([s], r.ok || bank, `eat-to-full ${r.detail}`);
    } catch (e) { await finish([s], false, String(e)); }
}
