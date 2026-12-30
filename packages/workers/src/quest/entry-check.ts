// The hitpoints, food and poison that the sweep checks before a quest. The prayer points are in sweep-plan.ts (prayerWanted).
// Practice: extra:sweep-chompybird-hurt, extra:sweep-chompybird-stocked, extra:sweep-chompybird-poisoned.
import { ANTIPOISON_IDS, questFoodDefinitions } from '../../../core/src/sustain';
import { countById } from '../../../core/src/inventory-count';
import { STAGING_FOODS, stagingFoodPlan } from '../combat/trip-kit';
import { eatAtFor, NO_FIGHT_QUESTS, type Item } from './sweep-plan';

/** The part of the hitpoints level that an account has before it starts a quest with danger. */
export const ENTRY_HP = 0.75;
/** The hitpoints of extra meals for an account that goes on with a poison and owns no dose. */
export const POISON_MEAL_HP = 30;

/**
 * Quests whose kit leaves no free slot, with the part of the hitpoints level to eat to before their bank pass puts the meals
 * away. Eadgar's Ruse takes 22 slots of kit: each recorded route run left the bank with no meal for it, and one lost
 * 68 hitpoints to the trolls that Protect from Melee lets through (extra:sweep-eadgar-hurt).
 */
export const NO_MEAL_SLOT: Readonly<Record<string, number>> = { eadgar: 0.9 };

/** The hitpoints to eat to from the pack on the way to the bank, or null for a quest that has room for its meals. */
export function eatBeforeBank(o: { quest: string; hp: number; maxHp: number; pack: readonly Item[]; reserved: Readonly<Record<number, number>> }): number | null {
    const part = NO_MEAL_SLOT[o.quest];
    if (part === undefined) return null;
    const want = Math.ceil(o.maxHp * part);
    return o.hp < want && o.pack.some((i) => questFoodDefinitions().has(i.id) && countById(o.pack, i.id) > (o.reserved[i.id] ?? 0)) ? want : null;
}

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
    const held = STAGING_FOODS.reduce((sum, [id, heal]) => sum + countById(o.pack, id) * heal, 0);
    const doseOf = (rows: readonly Item[]) => ANTIPOISON_IDS.find((id) => countById(rows, id) > 0);
    const packDose = doseOf(o.pack);
    const dose = o.poisoned && packDose === undefined && o.free > 0 ? doseOf(o.bank ?? []) : undefined;
    const bare = o.poisoned && packDose === undefined && dose === undefined;
    const goal = want + (bare ? POISON_MEAL_HP : 0);
    const meals = stagingFoodPlan(o.bank ?? [], o.hp + held, goal, o.free - (dose === undefined ? 0 : 1)).map(({ id, n }) => ({ id, count: n }));
    return {
        eatTo: o.hp < want ? want : null,
        take: [...meals, ...(dose === undefined ? [] : [{ id: dose, count: 1 }])],
        bankTrip: o.hp + held < want && (o.hp <= eatAtFor(o.maxHp) || o.poisoned) && (o.bank === null || STAGING_FOODS.some(([id]) => countById(o.bank!, id) > 0)),
    };
}
