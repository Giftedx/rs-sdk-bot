// Eat to full: eats the meals in the pack, cheapest first, until the hitpoints reach the base level (or AT=<level>) or
// the pack holds no meal. The session eat guard eats only in a fight, so an account with few hitpoints stays at that
// level out of combat until it eats. Usage: bun scripts/eat-to-full.ts <account> [AT=<level>] [BANK=1] (an argument or an
// environment variable, which .practice/mock-run/run.ts sets from a KEY=value argument). With BANK=1 a pack with too
// little food first takes meals at the nearest bank, EAT=<item id> names a food that is no meal (a cabbage) to eat too, and with CARRY=<hitpoints> meals for so much more: a death by a player respawns at 1 hitpoint with an empty pack
// (server pvp_death_mark.rs2), and the quest guard stops each step at that level (plan-row-live.ts healStep).
import { openBot, finish } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import { mealHeal, mealIds } from '../packages/core/src/meals';
import { questFoodDefinitions } from '../packages/core/src/sustain';
import { withdrawBatchFast } from '../packages/core/src/bank-trip';
import { stagingFoodPlan } from '../packages/workers/src/combat/trip-kit';
import { entryMeals } from '../packages/workers/src/quest/entry-check';

// The next meal to eat: the cheapest one in the pack whose heal does not waste more than half of itself, else the
// cheapest at all (the last bite to full). `extra` is a food that is no meal (meals.ts MEAL_HEAL): it goes after the last meal.
export function nextMeal(pack: readonly { id: number }[], missing: number, extra?: number): number | undefined {
    const bite = (id: number) => questFoodDefinitions().get(id)!.heal;
    const held = [...mealIds()].reverse().filter(id => pack.some(i => i.id === id));
    return held.find(id => bite(id) <= missing * 2) ?? held[0] ?? pack.find(i => i.id === extra)?.id;
}

/** The hitpoints in meals that stay in the pack after the eat (CARRY=<hitpoints>), 0 for none. */
export function parseCarry(args: readonly string[], env: string | undefined): number {
    const text = args.find(a => /^CARRY=/.test(a))?.slice(6) ?? (env || '0');
    if (!/^\d{1,3}$/.test(text)) throw Error(`CARRY=${text} is not a number of hitpoints`);
    return Number(text);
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
    const held = mealHeal(pack.map(i => ({ id: i.id, count: 1 })));
    return stagingFoodPlan(bank, hp + held, want, 28 - pack.length, entryMeals()).map(({ id, n }) => ({ id, amount: n }));
}

/** True when the bank walk failed for want of a route, or refused a danger that the food of the pack does not cover. */
export const teleportsFrom = (detail: string): boolean => /no route|walk danger/.test(detail);

/**
 * Opens a bank for the meals. A lost fight can end where no way leads to a bank, as in the Kharazi Jungle, or with one
 * Hitpoint and no food on the wrong side of a pack of wolves: then a teleport goes first. False with no route and no
 * teleport. The account then eats what it holds, and the next step takes its own way out.
 */
export async function reachMealBank(open: () => Promise<unknown>, teleport: () => Promise<boolean>): Promise<boolean> {
    try { await open(); return true; } catch (e) {
        if (!teleportsFrom(String(e))) throw e;
        if (!(await teleport())) {
            if (!/no route/.test(String(e))) throw e;
            console.log(`EAT_TO_FULL_NO_BANK ${String(e).slice(0, 160)}`);
            return false;
        }
        await open();
        return true;
    }
}

export async function eatToFull(s: Session, target?: number, extra?: number): Promise<{ ok: boolean; eaten: number; hp: number; detail: string }> {
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0, base = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const want = Math.min(target ?? base(), base());
    let eaten = 0;
    // The server drops a bite inside the 3-tick eat delay: send it again after 2 quiet ticks (trip-kit.ts healForStaging).
    for (let i = 0; i < 28 * 4 && hp() < want; i++) {
        const id = nextMeal(s.sdk.getInventory(), want - hp(), extra);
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
    let carry = 0;
    try { at = parseAt(process.argv.slice(3), process.env.AT); carry = parseCarry(process.argv.slice(3), process.env.CARRY); } catch (e) { console.log(`RESULT fail ${String(e)}`); process.exit(2); }
    const bank = process.argv.includes('BANK=1') || process.env.BANK === '1';
    const s = await openBot(account);
    try {
        if (bank) {
            const hp = s.sdk.getSkill('Hitpoints'), want = Math.min(at ?? 99, hp?.baseLevel ?? 10);
            if (bankMeals([{ id: mealIds()[0]!, count: 28 }], s.sdk.getInventory(), hp?.level ?? want, want + carry).length) {
                const { inspectFundingBank } = await import('./ironman-live-run/plan-row-live');
                const { castAway } = await import('./ironman-live-run/session-safety');
                const atBank = await reachMealBank(() => inspectFundingBank(s), () => castAway(s));
                // A pack with little room holds too few meals for one trip: he eats beside the bank and takes the next ones.
                for (let trip = 0; atBank && trip < 8; trip++) {
                    const now = () => s.sdk.getSkill('Hitpoints')?.level ?? want;
                    const take = 28 - s.sdk.getInventory().length > 0 ? bankMeals(s.bankObservation?.()?.items ?? [], s.sdk.getInventory(), now(), want + carry) : [];
                    if (take.length) await withdrawBatchFast(s, take, (pred, ticks) => waitUntil(s, pred, { timeoutTicks: ticks }), { timeoutTicks: 10 });
                    await s.direct({ type: 'closeModal', reason: 'SDK close bank' });
                    await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 4 });
                    if (!take.length || now() >= want) break;
                    await eatToFull(s, at);
                    if (!bankMeals([{ id: mealIds()[0]!, count: 28 }], s.sdk.getInventory(), now(), want + carry).length) break;
                    await inspectFundingBank(s);
                }
            }
        }
        const extra = process.argv.find(a => /^EAT=\d+$/.test(a))?.slice(4) ?? process.env.EAT;
        const r = await eatToFull(s, at, extra ? Number(extra) : undefined);
        // With BANK=1 every owned meal is eaten, so a shortfall is no fault of this step: the row after it decides.
        await finish([s], r.ok || bank, `eat-to-full ${r.detail}`);
    } catch (e) { await finish([s], false, String(e)); }
}
