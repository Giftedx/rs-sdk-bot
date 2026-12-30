import { describe, expect, test } from 'bun:test';
import { bankMeals, nextMeal, reachMealBank, teleportsFrom } from './eat-to-full';
import { walkToFundingBank } from './ironman-live-run/plan-row-live';

test('the next meal is the cheapest that does not waste half its heal, else the cheapest held', () => {
    const pack = [{ id: 385 }, { id: 333 }];
    // 90 missing: a trout (7) wastes nothing and is cheapest.
    expect(nextMeal(pack, 90)).toBe(333);
    // Only sharks held: a shark, whatever is missing.
    expect(nextMeal([{ id: 385 }], 90)).toBe(385);
    expect(nextMeal([{ id: 385 }], 3)).toBe(385);
    expect(nextMeal([{ id: 1 }], 10)).toBeUndefined();
    // A cabbage is no meal: the step names it (EAT=1965), and a meal goes first.
    expect(nextMeal([{ id: 1965 }], 10)).toBeUndefined();
    expect(nextMeal([{ id: 1965 }], 10, 1965)).toBe(1965);
    expect(nextMeal([{ id: 1965 }, { id: 385 }], 10, 1965)).toBe(385);
    // Cake, bread and pizza are meals too.
    expect(nextMeal([{ id: 2293 }], 90)).toBe(2293);
    expect(bankMeals([{ id: 1891, count: 5 }], [], 1, 50)).toEqual([{ id: 1891, amount: 5 }]);
});

test('AT comes from an argument, else from the environment, and must be a level', async () => {
    const { parseAt } = await import('./eat-to-full');
    expect(parseAt(['AT=50'], undefined)).toBe(50);
    expect(parseAt([], '60')).toBe(60);
    expect(parseAt(['AT=50'], '60')).toBe(50);
    expect(parseAt([], undefined)).toBeUndefined();
    expect(() => parseAt([], '0')).toThrow('not a level');
});

test('the bank gives the meals that the pack lacks', () => {
    // Live WeeHaggis after a death by a player: 1 of 99 hitpoints, an empty pack, 14 trout and 16 salmon in the bank.
    const bank = [{ id: 333, count: 14 }, { id: 329, count: 16 }];
    expect(bankMeals(bank, [], 1, 50)).toEqual([{ id: 333, amount: 7 }]);
    expect(bankMeals([{ id: 333, count: 2 }, { id: 329, count: 16 }], [], 1, 50)).toEqual([{ id: 333, amount: 2 }, { id: 329, amount: 4 }]);
    expect(bankMeals(bank, [{ id: 385 }, { id: 385 }], 1, 50)).toEqual([{ id: 333, amount: 2 }]);
    expect(bankMeals(bank, [{ id: 385 }], 40, 50)).toEqual([]);
    expect(bankMeals([], [], 1, 50)).toEqual([]);
    // Each meal that the bank gives is one that the eater knows.
    expect(nextMeal(bankMeals([{ id: 365, count: 9 }], [], 1, 50), 49)).toBe(365);
});

test('the gnome meals of Monkey Madness in the pack need no bank', () => {
    // The dungeon of Ape Atoll at 18 of 75 hitpoints with 10 gnome meals: the row asked for a bank with no route to it.
    const pack = Array.from({ length: 10 }, (_, i) => ({ id: i < 5 ? 2229 : 2235 }));
    expect(bankMeals([{ id: 333, count: 28 }], pack, 18, 38)).toEqual([]);
    expect(nextMeal(pack, 20)).toBe(2235);
});

describe('the bank trip of a login where no route starts', () => {
    const CAVERN = { x: 2535, z: 4655, level: 0 }, BRIDGE = { x: 2599, z: 3608, level: 0 };
    const trip = (out: { ok: boolean; detail?: string }, moves = true) => {
        let at = CAVERN;
        const walks: string[] = [];
        return { walks, done: walkToFundingBank({
            here: () => at,
            bankOf: t => (t === CAVERN ? 'mage arena' : 'seers'),
            walk: async bank => { walks.push(bank); return at === CAVERN ? { ok: false, detail: 'no route to 2534,4714,0' } : { ok: true }; },
            wayOut: async () => { if (moves) at = BRIDGE; return out; },
        }) };
    };
    test('takes the way out, then the bank that is nearest from there', async () => {
        const { walks, done } = trip({ ok: true });
        await done;
        expect(walks).toEqual(['mage arena', 'seers']);
    });
    test('a teleport takes over when no route leads to the bank or the walk there is too dangerous', () => {
        expect(teleportsFrom('PLAN_ROW_BANK no route to 2534,4714,0')).toBe(true);
        expect(teleportsFrom('PLAN_ROW_BANK walk danger from 2599,3608,0: route danger to 2727,3493,0: Wolf 2647,3584 needs 13 heal of food')).toBe(true);
        expect(teleportsFrom('PLAN_ROW_BANK funding balance unobserved')).toBe(false);
    });
    test('with no route and no teleport the account goes on without the bank, and each other failure stays one', async () => {
        const fails = (text: string) => async () => { throw Error(text); };
        let opens = 0;
        expect(await reachMealBank(async () => { if (opens++ === 0) throw Error('PLAN_ROW_BANK no route to 3092,3243,0'); }, async () => true)).toBe(true);
        expect(opens).toBe(2);
        expect(await reachMealBank(fails('PLAN_ROW_BANK no route to 3092,3243,0'), async () => false)).toBe(false);
        await expect(reachMealBank(fails('PLAN_ROW_BANK walk danger from 2599,3608,0'), async () => false)).rejects.toThrow('walk danger');
        await expect(reachMealBank(fails('PLAN_ROW_BANK funding balance unobserved'), async () => true)).rejects.toThrow('unobserved');
    });
    test('keeps the text of the missing route when no way out is known or it fails', async () => {
        await expect(trip({ ok: true }, false).done).rejects.toThrow('PLAN_ROW_BANK no route to 2534,4714,0');
        await expect(trip({ ok: false, detail: 'Horror cavern ladder approach' }, false).done).rejects.toThrow('no route to 2534,4714,0; Horror cavern');
    });
});
