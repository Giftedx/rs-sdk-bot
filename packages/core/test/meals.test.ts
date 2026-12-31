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
const OWN_LISTS: Readonly<Record<string, number>> = {
    // The food that a skill worker, a planner or the market makes, buys or counts.
    'packages/brain/src/preflight.ts': 1,
    'packages/core/src/bank-demand.ts': 2,
    'packages/workers/src/bank-artisan/cooking.ts': 1,
    'packages/workers/src/bank-artisan/foraging-qol.ts': 1,
    'packages/workers/src/gather/fishing.ts': 3,
    'packages/workers/src/gather/preflight.ts': 2,
    'packages/workers/src/market/ge-common.ts': 1,
    'packages/workers/src/quest/passing-stops.ts': 1,
    'scripts/aio.ts': 2,
    'scripts/route/morytania-prep.ts': 2,
    'scripts/aio-skiller.ts': 1,
    'tools/market-snapshot.ts': 3,
    'tools/tick-waste.ts': 1,
    // The loot of the baker stall.
    'packages/workers/src/gather/baker-tuck.ts': 1,
    'scripts/route/stall-cakes.ts': 1,
    // Items that a quest takes, and the kit of one fight with a tight pack (Elvarg).
    'packages/workers/src/quest/resume.ts': 1,
    'packages/workers/src/quest/sweep-needs.ts': 2,
    'packages/workers/src/quest/sweep-plan.ts': 2,
    'scripts/route/crest-prep.ts': 3,
    // The treats that the troll child of Desert Treasure takes (dt_ice.rs2). The script counts none as a meal.
    'scripts/generated/quest-treasure.ts': 1,
    // The food that the eat guard or the trip kit of this worker takes; the worker eats no other.
    'packages/core/src/eat-guard.ts': 1,
    'packages/workers/src/agility/preflight.ts': 1,
    'packages/workers/src/bank-artisan/goutweed.ts': 1,
    'packages/workers/src/bank-artisan/herblore-druids.ts': 2,
    'packages/workers/src/bank-artisan/magic.ts': 1,
    'packages/workers/src/combat/boss-minigame.ts': 1,
    'packages/workers/src/combat/cannon.ts': 1,
    'packages/workers/src/combat/melee-gather.ts': 1,
    'packages/workers/src/combat/preflight.ts': 1,
    'packages/workers/src/combat/ranged-dragons.ts': 1,
    'packages/workers/src/combat/ranged.ts': 1,
    'packages/workers/src/combat/slayer-training.ts': 4,
    'packages/workers/src/combat/special-mobs.ts': 1,
    'packages/workers/src/combat/survivability.ts': 1,
    'packages/workers/src/combat/trip-kit.ts': 2,
    'packages/workers/src/gather/mining.ts': 1,
    'packages/workers/src/gather/thieving.ts': 7,
    'packages/workers/src/gather/woodcutting.ts': 1,
    'packages/workers/src/pvp/fight.ts': 1,
    'packages/workers/src/pvp/module.ts': 1,
    'packages/workers/src/shared/specialist-common.ts': 1,
    'scripts/cow-stage.ts': 1,
    'scripts/pk-live/live-pilot.ts': 1,
    'scripts/ranged-specialist.ts': 1,
    'scripts/thieving-specialist.ts': 1,
    // The kits of the board runs. Each row belongs to another account.
    'packages/planner/src/specialists.ts': 1,
    'packages/workers/src/logistics/maxed-kit.ts': 1,
    'scripts/maxed-specialist.ts': 1,
    // The bank or pack of a practice case.
    'packages/practice/src/presets/quests.ts': 1,
    'packages/practice/src/quest-sweep-proof.ts': 3,
    'packages/practice/src/quest-sweep-proof/assets.ts': 1,
    'packages/practice/src/quest-sweep-proof/checks.ts': 1,
    'packages/practice/src/quest-sweep-proof/fixtures.ts': 1,
    'packages/practice/src/ranged-progression-case.ts': 1,
    'scripts/measure/desert-quest-cases.ts': 1,
    'scripts/measure/fleet-practice.ts': 1,
    'scripts/measure/quest-sweep-cases.ts': 15,
    'scripts/measure/skiller-bench-cases.ts': 5,
};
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
    expect(found).toEqual({ ...OWN_LISTS });
});
