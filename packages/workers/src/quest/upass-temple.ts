// The temple of Iban (scripts/generated/quest-upass.ts): only the two Zamorak robes may be worn at the door, and the
// doll becomes the staff while the altar adds two rune stacks (upass-bow.ts templeSpace counts the slots).

// The drop order of food that a meal cannot free in time: pie dish, half meat pie, 1/2 meat pizza, meat pie, meat pizza.
// A first bite of a pie or pizza keeps the slot.
export const TEMPLE_JUNK = [2313, 2331, 2295, 2327, 2293] as const;

export type TempleSpaceStep =
    | { kind: 'done' } | { kind: 'eat'; id: number } | { kind: 'remove' } | { kind: 'drop'; id: number } | { kind: 'wait' } | { kind: 'fail' };

// The next action that frees temple reward space. A meal frees its slot when the eat delay allows; until then a worn
// item comes off (that does not change the space), else a pie or pizza is dropped, else the bot waits for the meal.
// It fails only with no meal and nothing to drop.
export function templeSpaceStep(s: {
    short: number; pack: readonly { id: number }[]; eatReady: boolean; canRemove: boolean; meals: readonly number[];
}): TempleSpaceStep {
    if (s.short <= 0) return { kind: 'done' };
    const meal = s.pack.find(i => s.meals.includes(i.id));
    if (meal && s.eatReady) return { kind: 'eat', id: meal.id };
    if (s.canRemove) return { kind: 'remove' };
    const junk = TEMPLE_JUNK.find(id => s.pack.some(i => i.id === id));
    if (junk !== undefined) return { kind: 'drop', id: junk };
    return meal ? { kind: 'wait' } : { kind: 'fail' };
}
