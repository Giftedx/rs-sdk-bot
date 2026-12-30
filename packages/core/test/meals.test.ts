import { describe, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isMeal, MEAL_HEAL, mealCount, mealForRoom, mealHeal, mealIds, mealIdsBySlot, mealsToTake, plainMealIds } from '../src/meals';
import { questFoodDefinitions } from '../src/sustain';

const SHARK = 385, LOBSTER = 379, SALMON = 329, TROUT = 333, SHRIMP = 315, CAKE = 1891, CUT_CAKE = 1893, BREAD = 2309, MEAT_PIZZA = 2293, MEAT_PIE = 2327, APPLE_PIE = 2323;

describe('the meals of the server content', () => {
    test('fish, cakes, bread, pies and pizzas are meals, cut ones too; a shrimp and the food items of a quest are not', () => {
        for (const id of [SHARK, LOBSTER, SALMON, TROUT, CAKE, CUT_CAKE, 1895, 1897, 1901, BREAD, MEAT_PIZZA, 2295, MEAT_PIE, 2331, APPLE_PIE]) expect(isMeal(id)).toBe(true);
        for (const id of [SHRIMP, 995, 3226]) expect(isMeal(id)).toBe(false);
        for (const id of mealIds()) expect(questFoodDefinitions().has(id)).toBe(true);
        expect(new Set(mealIds()).size).toBe(mealIds().length);
    });
    test('the best bite comes first, and the best slot first for a short pack', () => {
        const at = (ids: readonly number[], id: number) => ids.indexOf(id);
        expect(at(mealIds(), SHARK)).toBeLessThan(at(mealIds(), LOBSTER));
        expect(at(mealIds(), TROUT)).toBeLessThan(at(mealIds(), CAKE));
        expect(at(mealIdsBySlot(), CAKE)).toBeLessThan(at(mealIdsBySlot(), SALMON));
        expect(plainMealIds()).toContain(TROUT);
        expect(plainMealIds()).not.toContain(CAKE);
    });
    test('the Hitpoints of a pack count each bite, and only of meals', () => {
        const pack = [{ id: CAKE, count: 2 }, { id: SALMON, count: 1 }, { id: SHRIMP, count: 9 }, { id: 995, count: 500 }];
        expect(mealHeal(pack)).toBe(33);
        expect(mealCount(pack)).toBe(3);
        expect(MEAL_HEAL).toBe(4);
    });
    // The bank of hosted route run 52677289004 seed 13 before the last Legends fight. The account began that fight at 34 of 99.
    test('a bank without fish still feeds the account', () => {
        const bank = { [MEAT_PIZZA]: 1, [MEAT_PIE]: 1, [CUT_CAKE]: 6, [APPLE_PIE]: 3 };
        const taken = mealsToTake(bank, 65, 28);
        expect(mealHeal(taken.map(t => ({ id: t.id, count: t.amount })))).toBeGreaterThanOrEqual(65);
        expect(mealsToTake(bank, Infinity, 4).reduce((n, t) => n + t.amount, 0)).toBe(4);
        expect(mealsToTake(bank, Infinity, 28, { [CUT_CAKE]: 4 })).toContainEqual({ id: CUT_CAKE, amount: 2 });
        expect(mealsToTake(bank, 0, 28)).toEqual([]);
    });
    test('a free slot costs the meal with the fewest bites, and the last piece stays', () => {
        expect(mealForRoom([{ id: CAKE, count: 4 }, { id: MEAT_PIE, count: 1 }, { id: SALMON, count: 1 }])).toBe(SALMON);
        expect(mealForRoom([{ id: CAKE, count: 1 }])).toBeUndefined();
    });
});

/**
 * The lists that stay, with the reason. The number is the count of lists in the file, and it only falls. A new file needs
 * meals.ts, not a row here.
 */
const OWN_LISTS: Readonly<Record<string, readonly [number, string]>> = {};
const IDS = new Set([SHARK, 373, LOBSTER, 365, 361, SALMON, TROUT, CAKE, CUT_CAKE, 1895, 1897, 1901, BREAD, MEAT_PIZZA, MEAT_PIE]);
const NAMES = /\b(shark|swordfish|lobster|bass|tuna|salmon|trout|cake|bread)\b/gi;

/** The arrays of a source that name three foods or more, by id or by name. */
export function foodLists(source: string): number {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
    let lists = 0;
    for (const [text] of code.matchAll(/\[(?:[^[\]]|\[[^[\]]*\])*\]/g)) {
        const ids = new Set([...text.matchAll(/(?<![\w.])\d+(?![\w.])/g)].map(m => Number(m[0])).filter(id => IDS.has(id)));
        const names = new Set([...text.matchAll(NAMES)].map(m => m[0].toLowerCase()));
        if (ids.size >= 3 || names.size >= 3) lists++;
    }
    return lists;
}

test('foodLists finds a list of ids, of pairs and of names', () => {
    expect(foodLists('const FOOD = [385, 373, 379] as const;')).toBe(1);
    expect(foodLists('const F = [[385, 20], [379, 12],\n [333, 7]];')).toBe(1);
    expect(foodLists("const F = [/^shark$/i, /^lobster$/i, 'Trout'];")).toBe(1);
    expect(foodLists('// const FOOD = [385, 373, 379]\nconst x = [385, 1, 2];')).toBe(0);
});

test('no quest, guard or feeding helper keeps its own list of meals', () => {
    const root = resolve(import.meta.dir, '../../..');
    const found: Record<string, number> = {};
    for (const pattern of ['packages/*/src/**/*.ts', 'scripts/**/*.ts', 'tools/**/*.ts']) {
        for (const raw of new Glob(pattern).scanSync({ cwd: root })) {
            const file = raw.replaceAll('\\', '/');
            if (/\.test\.ts$|node_modules/.test(file)) continue;
            const n = foodLists(readFileSync(resolve(root, file), 'utf8'));
            if (n) found[file] = n;
        }
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(OWN_LISTS).map(([file, [n]]) => [file, n])));
});
