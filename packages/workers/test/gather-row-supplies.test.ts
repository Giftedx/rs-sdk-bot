import { describe, expect, test } from 'bun:test';
import { spawnGatherHow } from '../src/gather/foraging';
import { foodShort, NO_FIGHT_QUESTS } from '../src/quest/sweep-plan';

const pack = (rows: [number, number][]) => rows.map(([id, count]) => ({ id, count }));
const LOBSTER = 379, SALMON = 329, PRAYER_POTION = 2434;

describe('foraging:spawn source kind', () => {
    test("garlic comes from Morgan's cupboard, an onion from its plant, a cheese from its spawn", () => {
        expect(spawnGatherHow(1550)).toBe('loc');
        expect(spawnGatherHow(1957)).toBe('pick');
        expect(spawnGatherHow(1985)).toBe('spawn');
    });
});

describe('a no-fight quest walks to no bank for optional meals alone', () => {
    test('Sheep Shearer is a no-fight quest; quests with a scripted fight are not', () => {
        expect(NO_FIGHT_QUESTS.has('sheep')).toBe(true);
        for (const q of ['dragon', 'biohazard', 'priestperil', 'troll', 'demon']) expect(NO_FIGHT_QUESTS.has(q)).toBe(false);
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
