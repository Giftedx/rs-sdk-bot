import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnGatherHow } from '../src/gather/foraging';
import { foodShort, mealsOptional, NO_FIGHT_QUESTS, QUEST_FIGHT_DAMAGE } from '../src/quest/sweep-plan';
import { REPO_ROOT } from '../src/quest/types';

const pack = (rows: [number, number][]) => rows.map(([id, count]) => ({ id, count }));
const LOBSTER = 379, SALMON = 329, PRAYER_POTION = 2434;

describe('foraging:spawn source kind', () => {
    test("garlic comes from Morgan's cupboard, an onion from its plant, a cheese from its spawn", () => {
        expect(spawnGatherHow(1550)).toBe('loc');
        expect(spawnGatherHow(1957)).toBe('pick');
        expect(spawnGatherHow(1985)).toBe('spawn');
    });

    test('goblin mail has no ground spawn and comes from kills; bones keep their spawns', () => {
        expect(spawnGatherHow(288)).toBe('kill');
        expect(spawnGatherHow(526)).toBe('spawn');
        expect(spawnGatherHow(526, new Map())).toBe('kill');
    });
});

describe('a no-fight quest walks to no bank for optional meals alone', () => {
    test('Sheep Shearer is a no-fight quest; quests with a scripted fight are not', () => {
        expect(NO_FIGHT_QUESTS.has('sheep')).toBe(true);
        for (const q of ['dragon', 'biohazard', 'priestperil', 'troll', 'demon']) expect(NO_FIGHT_QUESTS.has(q)).toBe(false);
    });

    test("Doric's Quest, Imp Catcher, Romeo & Juliet and Plague City are no-fight quests; hostile paths are not", () => {
        expect([...NO_FIGHT_QUESTS].sort()).toEqual(['doric', 'elena', 'imp', 'rj', 'sheep']);
        for (const q of ['drunkmonk', 'arrav', 'priest', 'squire', 'druid', 'mortton', 'itgronigen', 'barcrawl']) expect(NO_FIGHT_QUESTS.has(q)).toBe(false);
    });

    test('a no-fight quest script has no fight call and no scripted damage', () => {
        for (const q of NO_FIGHT_QUESTS) {
            expect(QUEST_FIGHT_DAMAGE[q]).toBeUndefined();
            const src = readFileSync(resolve(REPO_ROOT, 'scripts', 'generated', `quest-${q}.ts`), 'utf8');
            expect(src).not.toMatch(/attackNpc|\.attack\(|\bkill\(|\bfight|['"]attack['"]|Attack-/i);
        }
    });

    test('99 hitpoints make the meals of a quest with little damage optional', () => {
        expect(mealsOptional('drunkmonk', 99, 99, 62)).toBe(true);
        expect(mealsOptional('hazeelcult', 99, 99, 208)).toBe(false);
        expect(mealsOptional('drunkmonk', 99, 60, 62)).toBe(false);
        expect(mealsOptional('drunkmonk', 50, 50, 62)).toBe(false);
        expect(mealsOptional('sheep', 10, 10, 400)).toBe(true);
        for (const q of ['demon', 'hauntedmine', 'fenk', 'tbwt']) expect(mealsOptional(q, 99, 99, 0)).toBe(false);
    });

    test('with meals optional, a pack with no meals is not short; a missing potion still is', () => {
        const meals = new Map([[LOBSTER, 4]]);
        expect(foodShort(meals, pack([]))).toBe(true);
        expect(foodShort(meals, pack([]), new Map(), true)).toBe(false);
        expect(foodShort(meals, pack([[SALMON, 4]]), new Map(), false)).toBe(false);
        const withPotion = new Map([[LOBSTER, 4], [PRAYER_POTION, 1]]);
        expect(foodShort(withPotion, pack([]), new Map(), true)).toBe(true);
        expect(foodShort(withPotion, pack([[PRAYER_POTION, 1]]), new Map(), true)).toBe(false);
    });
});
