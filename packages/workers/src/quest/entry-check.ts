// The hitpoints, food and poison that the sweep checks before a quest. The prayer points are in sweep-plan.ts (prayerWanted).
// Practice: extra:sweep-chompybird-hurt, extra:sweep-chompybird-stocked, extra:sweep-chompybird-poisoned.
import { ANTIPOISON_IDS, foodStages, foodTotalHeal } from '../../../core/src/sustain';
import { isMeal, mealHeal, mealIds } from '../../../core/src/meals';
import { countById } from '../../../core/src/inventory-count';
import { STAGING_FOODS, stagingFoodPlan } from '../combat/trip-kit';
import { eatAtFor, NO_FIGHT_QUESTS, type Item } from './sweep-plan';

/** The part of the hitpoints level that an account has before it starts a quest with danger. */
export const ENTRY_HP = 0.75;
/** The hitpoints of extra meals for an account that goes on with a poison and owns no dose. */
export const POISON_MEAL_HP = 30;

/** The part of the hitpoints level that an account eats to when the kit of the quest leaves too few slots for its meals. */
export const NO_SLOT_HP = 0.9;
const SALMON_HP = 9;
/**
 * The meals of the check with their Hitpoints over all bites. What no fish worker takes goes first, as far as a bite heals 5
 * or more, then the fish, the cheapest first, then the rest: a whole cake costs three eats for 12.
 */
export const entryMeals = (): readonly (readonly [number, number])[] => {
    const fish = new Set(STAGING_FOODS.map(([id]) => id)), other = mealIds().filter(id => !fish.has(id));
    const strong = (id: number) => foodTotalHeal(id)! / foodStages(id).length >= 5;
    const row = (id: number) => [id, foodTotalHeal(id)!] as const;
    return [...other.filter(strong).map(row), ...STAGING_FOODS, ...other.filter(id => !strong(id)).map(row)];
};
/** The Hitpoints that the meals of these rows heal. */
export const mealHp = (rows: readonly Item[]): number => mealHeal(rows);

/** The pack slots that a bank pass leaves for meals: the slots free now and after the deposits, less those of the kit. */
export function mealSlots(o: { pack: readonly Item[]; deposits: readonly Item[]; required: number }): number {
    const left = o.deposits.reduce((sum, d) => {
        const rows = o.pack.filter((i) => i.id === d.id).length;
        return sum + (d.count < 0 ? rows : Math.min(rows, d.count));
    }, 0);
    return 28 - o.pack.length + left - o.required;
}

/**
 * The hitpoints to eat to before the kit goes into the pack, or null when salmon in the free slots lift the account to
 * ENTRY_HP. Eadgar's Ruse fills the pack: an account put ten salmon
 * into the bank at 66 of 99, left with none and lost 68 hitpoints to trolls that Protect from Melee lets through
 * (extra:sweep-eadgar-hurt). `below` is the part of the level under which the eat starts.
 */
export function eatFirst(o: { quest: string; hp: number; maxHp: number; slots: number; below: number }): number | null {
    const room = o.slots > 0 && o.hp + o.slots * SALMON_HP >= Math.ceil(o.maxHp * ENTRY_HP);
    return room || NO_FIGHT_QUESTS.has(o.quest) || o.hp >= Math.ceil(o.maxHp * o.below) ? null : Math.ceil(o.maxHp * NO_SLOT_HP);
}

/**
 * What the bank holds beside the withdrawal, without the foods that the quest hands in. The eater leaves such a food
 * (reservedEdible), and a deposit keeps it, so three trout for a meal took the slots of the runes for Death Plateau.
 */
export const spareRows = (bank: readonly Item[], withdraw: readonly Item[], need: ReadonlyMap<number, number>): Item[] =>
    bank.filter((r) => !(isMeal(r.id) && need.has(r.id))).map(({ id, count }) => ({ id, count: count - countById(withdraw, id) }));

/** The meals of the bank for that eat, in the order of entryMeals. */
export const firstMeals = (bank: readonly Item[], hp: number, goal: number, free: number): Item[] =>
    stagingFoodPlan(bank, hp, goal, free, entryMeals()).map(({ id, n }) => ({ id, count: n }));

export type EntryCheck = {
    /** The hitpoints to eat to on the way to the start, or null when the account has them. */
    eatTo: number | null;
    /** What to take from the bank beside the kit: the meals, then a dose. */
    take: Item[];
    /** The account is so low, or poisoned and low, that it goes to a bank for the meals. `bank` null is a bank not seen yet. */
    bankTrip: boolean;
};

export function entryCheck(o: { quest: string; hp: number; maxHp: number; poisoned: boolean; pack: readonly Item[]; bank: readonly Item[] | null; free: number }): EntryCheck {
    const want = Math.ceil(o.maxHp * ENTRY_HP);
    if (NO_FIGHT_QUESTS.has(o.quest) || (o.hp >= want && !o.poisoned)) return { eatTo: null, take: [], bankTrip: false };
    const held = mealHp(o.pack);
    const doseOf = (rows: readonly Item[]) => ANTIPOISON_IDS.find((id) => countById(rows, id) > 0);
    const packDose = doseOf(o.pack);
    const dose = o.poisoned && packDose === undefined && o.free > 0 ? doseOf(o.bank ?? []) : undefined;
    const bare = o.poisoned && packDose === undefined && dose === undefined;
    const goal = want + (bare ? POISON_MEAL_HP : 0);
    const meals = stagingFoodPlan(o.bank ?? [], o.hp + held, goal, o.free - (dose === undefined ? 0 : 1), entryMeals()).map(({ id, n }) => ({ id, count: n }));
    return {
        eatTo: o.hp < want ? want : null,
        take: [...meals, ...(dose === undefined ? [] : [{ id: dose, count: 1 }])],
        bankTrip: o.hp + held < want && (o.hp <= eatAtFor(o.maxHp) || o.poisoned) && (o.bank === null || mealHp(o.bank) > 0),
    };
}
