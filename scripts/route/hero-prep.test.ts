import { expect, test } from 'bun:test';
import { buildHeroPrepPackRequests, HERO_PREP_ITEMS } from './hero-prep';

test('buildHeroPrepPackRequests keeps <=23 inventory slots while staging dusty key, runes, and 8 food', () => {
    const bank: Record<number, number> = {
        [HERO_PREP_ITEMS.coins]: 11_534,
        [HERO_PREP_ITEMS.harralanderUnf]: 1,
        [HERO_PREP_ITEMS.rod]: 1,
        [HERO_PREP_ITEMS.bait]: 25,
        [HERO_PREP_ITEMS.pickaxe]: 2,
        [HERO_PREP_ITEMS.logs]: 1,
        [HERO_PREP_ITEMS.tinderbox]: 1,
        [HERO_PREP_ITEMS.blackHelm]: 1,
        [HERO_PREP_ITEMS.blackBody]: 1,
        [HERO_PREP_ITEMS.blackLegs]: 1,
        [HERO_PREP_ITEMS.dustyKey]: 1,
        [HERO_PREP_ITEMS.lawRune]: 5,
        [HERO_PREP_ITEMS.airRune]: 50,
        [HERO_PREP_ITEMS.waterRune]: 15,
        [HERO_PREP_ITEMS.fireRune]: 15,
        329: 173,
    };
    const reqs = buildHeroPrepPackRequests(bank);
    const byId = new Map(reqs.map(r => [r.id, r.amount]));
    expect(byId.get(HERO_PREP_ITEMS.dustyKey)).toBe(1);
    expect(byId.get(HERO_PREP_ITEMS.lawRune)).toBe(5);
    expect(byId.get(HERO_PREP_ITEMS.airRune)).toBe(50);
    expect(byId.get(HERO_PREP_ITEMS.waterRune)).toBe(15);
    expect(byId.get(HERO_PREP_ITEMS.fireRune)).toBe(15);
    expect(byId.get(329)).toBe(8);
    const stackable = new Set<number>([
        HERO_PREP_ITEMS.coins,
        HERO_PREP_ITEMS.bait,
        HERO_PREP_ITEMS.lawRune,
        HERO_PREP_ITEMS.airRune,
        HERO_PREP_ITEMS.waterRune,
        HERO_PREP_ITEMS.fireRune,
    ]);
    const totalSlots = reqs.reduce((acc, r) => acc + (stackable.has(r.id) ? 1 : r.amount), 0);
    expect(totalSlots).toBe(23);
});

test('buildHeroPrepPackRequests omits absent dusty key and runes while capping rune stacks', () => {
    const reqs = buildHeroPrepPackRequests({
        [HERO_PREP_ITEMS.coins]: 5000,
        [HERO_PREP_ITEMS.lawRune]: 40,
        [HERO_PREP_ITEMS.airRune]: 500,
        385: 5,
        329: 10,
    });
    const byId = new Map(reqs.map(r => [r.id, r.amount]));
    expect(byId.has(HERO_PREP_ITEMS.dustyKey)).toBe(false);
    expect(byId.get(HERO_PREP_ITEMS.lawRune)).toBe(10);
    expect(byId.get(HERO_PREP_ITEMS.airRune)).toBe(60);
    expect(byId.has(HERO_PREP_ITEMS.waterRune)).toBe(false);
    expect(byId.get(385)).toBe(5);
    expect(byId.get(329)).toBe(3);
});
