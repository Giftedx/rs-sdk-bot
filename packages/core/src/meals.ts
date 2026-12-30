// What counts as a meal, for every quest, guard and feeding helper. The server content is the source (sustain.ts
// questFoodDefinitions), so a new food needs no list. A script that must not eat an item names it as reserved.
import { PLAIN_FOOD } from './eat-guard';
import { foodStages, foodTotalHeal, questFoodDefinitions } from './sustain';

type Rows = readonly { readonly id: number; readonly count: number }[];

/** A food that heals less over all its bites is no meal: it takes a slot and an eat of 3 ticks for a hit that a fight does not notice. */
export const MEAL_HEAL = 4;

let ids: readonly number[] | undefined;
let set: ReadonlySet<number> | undefined;

/** Every meal, cut cakes and half pies too. The one that heals most in one bite comes first, then the one that heals most in one slot. */
export function mealIds(): readonly number[] {
    if (ids) return ids;
    const defs = questFoodDefinitions(), bite = (id: number) => defs.get(id)!.heal, slot = (id: number) => foodTotalHeal(id)!;
    return ids = [...defs.keys()].filter(id => slot(id) >= MEAL_HEAL).sort((a, b) => bite(b) - bite(a) || slot(b) - slot(a) || a - b);
}

/** The meals for a pack that is short of slots: the one that heals most over all bites comes first. */
export const mealIdsBySlot = (): readonly number[] => [...mealIds()].sort((a, b) => foodTotalHeal(b)! - foodTotalHeal(a)!);

/** The meals that the default eat guard of a combat worker takes. A quest eats every meal. */
export const plainMealIds = (): readonly number[] => mealIds().filter(id => PLAIN_FOOD.includes(id));

export const isMeal = (id: number): boolean => (set ??= new Set(mealIds())).has(id);

/** The meals in these rows of a pack or a bank, and the Hitpoints that they heal over all bites. */
export const mealCount = (rows: Rows): number => rows.reduce((n, r) => n + (isMeal(r.id) ? r.count : 0), 0);
export const mealHeal = (rows: Rows): number => rows.reduce((n, r) => n + (isMeal(r.id) ? foodTotalHeal(r.id)! * r.count : 0), 0);

/** What to take from a bank, the best meal first, until it heals `heal` or fills `slots`. `keep` names the count of an item that stays. */
export function mealsToTake(bank: Readonly<Record<number, number>>, heal: number, slots: number, keep: Readonly<Record<number, number>> = {}): { id: number; amount: number }[] {
    const out: { id: number; amount: number }[] = [];
    for (const id of mealIds()) {
        if (heal <= 0 || slots <= 0) break;
        const each = foodTotalHeal(id)!, amount = Math.min((bank[id] ?? 0) - (keep[id] ?? 0), slots, Math.ceil(heal / each));
        if (amount <= 0) continue;
        out.push({ id, amount });
        heal -= amount * each;
        slots -= amount;
    }
    return out;
}

/** The meal to eat for a free slot: the one with the fewest bites, the weakest first. The last piece stays. */
export function mealForRoom(rows: Rows): number | undefined {
    if (mealCount(rows) < 2) return undefined;
    return rows.filter(r => r.count > 0 && isMeal(r.id)).map(r => r.id)
        .sort((a, b) => foodStages(a).length - foodStages(b).length || foodTotalHeal(a)! - foodTotalHeal(b)!)[0];
}
