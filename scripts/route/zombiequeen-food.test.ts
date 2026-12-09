import { expect, test } from 'bun:test';
import { questFoodDefinitions } from '../../packages/core/src/sustain';
import { ZQ_FOOD } from './zombiequeen-food';

test('Shilo Village eats the food the sweep stages from the bank, not only sharks and lobsters', () => {
    // Route run 48219508467 seed 8 staged swordfish, cakes, a slice of cake and bread, then retreated at 25 of 99 HP
    // with eats=0 under the old [shark, lobster] list.
    for (const id of [373, 1891, 1895, 2309]) expect(ZQ_FOOD).toContain(id);
    for (const id of [385, 379]) expect(ZQ_FOOD).toContain(id);
    // Every id is a food the quest sustain layer knows how to eat.
    const known = questFoodDefinitions();
    for (const id of ZQ_FOOD) expect(known.has(id)).toBe(true);
});
