import { describe, expect, test } from 'bun:test';
import { stageSupply } from '../../../scripts/ironman-live-run/stage-supply';
import { ELEMENTAL_STAFF_RUNES } from '../src/combat/gear';
import { questSweepCoins, questSweepNeeds, questSweepStaffRunes } from '../src/quest/bank-needs';
import { castStaffFor, castsWithStaff, STAFF_CAST_QUESTS, staffToWield, staffWieldable, withCastStaff } from '../src/quest/cast-staff';
import { elementalStaffRunes } from '../src/quest/teleport-runes';

const FIRE = 554, WATER = 555, AIR = 556, EARTH = 557;
const STAFF_OF_FIRE = 1387, STAFF_OF_AIR = 1381, FIRE_BATTLESTAFF = 1393, LAVA_BATTLESTAFF = 3053;
const counts = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
const XP_99 = 13_034_431;
const maxed = Object.fromEntries(['Attack', 'Strength', 'Defence', 'Hitpoints', 'Prayer', 'Magic', 'Ranged', 'Cooking', 'Mining', 'Woodcutting'].map((s) => [s, XP_99]));

describe('elemental staves from server data', () => {
    test('magic_staff.dbrow gives every staff and combination staff its runes', () => {
        const staves = elementalStaffRunes();
        expect(Object.fromEntries([...staves].map(([id, runes]) => [id, [...runes].sort()]))).toEqual(
            Object.fromEntries(Object.entries(ELEMENTAL_STAFF_RUNES).map(([id, runes]) => [id, [...runes].sort()])),
        );
        expect([...staves.get(LAVA_BATTLESTAFF)!].sort()).toEqual([FIRE, EARTH]);
    });
});

describe('castStaffFor and withCastStaff', () => {
    test('the owned staff that stands in for the most runes; one staff only', () => {
        const need = new Map([[FIRE, 100], [AIR, 200], [EARTH, 100]]);
        expect(castStaffFor(need, counts({ [STAFF_OF_FIRE]: 1 }))).toBe(STAFF_OF_FIRE);
        expect(castStaffFor(need, counts({ [STAFF_OF_FIRE]: 1, [STAFF_OF_AIR]: 1 }))).toBe(STAFF_OF_AIR);
        expect(castStaffFor(need, counts({ [STAFF_OF_FIRE]: 1, [LAVA_BATTLESTAFF]: 1 }))).toBe(LAVA_BATTLESTAFF);
        expect(castStaffFor(need, counts({}))).toBeUndefined();
        expect(castStaffFor(new Map([[WATER, 10]]), counts({ [STAFF_OF_FIRE]: 1 }))).toBeUndefined();
        // A battlestaff needs Attack and Magic 30: a level 1 account cannot wield it.
        expect(castStaffFor(need, counts({ [FIRE_BATTLESTAFF]: 1 }), (id) => staffWieldable(id, () => 1))).toBeUndefined();
        expect(castStaffFor(need, counts({ [FIRE_BATTLESTAFF]: 1 }), (id) => staffWieldable(id, () => 99))).toBe(FIRE_BATTLESTAFF);
    });

    test('every staff replaces spell runes but keeps physical offerings for the Horror wall', () => {
        const base = new Map([[FIRE, 100], [WATER, 100], [AIR, 200], [EARTH, 100], [565, 40]]);
        for (const [staff, runes] of elementalStaffRunes()) {
            const banked = withCastStaff('horror', base, counts({ [staff]: 1 }), () => false);
            expect(banked.staff).toBe(staff);
            const equipped = withCastStaff('horror', base, counts({ [staff]: 1 }), () => true);
            for (const r of [FIRE, WATER, AIR, EARTH]) {
                const expected = runes.includes(r) ? 1 : base.get(r);
                expect(banked.need.get(r)).toBe(expected);
                expect(equipped.need.get(r)).toBe(expected);
            }
            expect(banked.need.get(staff)).toBe(1);
            expect(banked.need.get(565)).toBe(40);
            const worn = withCastStaff('crest', base, counts({ [staff]: 1 }), (id) => id === staff);
            expect(worn.need.has(staff)).toBe(false);
            for (const r of runes) expect(worn.need.has(r)).toBe(false);
        }
    });

    test('a quest whose script wields no staff keeps its runes', () => {
        expect(STAFF_CAST_QUESTS.has('waterfall')).toBe(false);
        const base = new Map([[AIR, 6], [WATER, 6], [EARTH, 6]]);
        expect(withCastStaff('waterfall', base, counts({ [STAFF_OF_AIR]: 1 }), () => true).need).toEqual(base);
    });
});

describe('staffToWield and castsWithStaff', () => {
    const blast = [[FIRE, 5], [AIR, 4]] as const;
    test('a staff in the pack is wielded only for a rune the pack lacks', () => {
        expect(staffToWield(blast, counts({ [AIR]: 10 }), [], [STAFF_OF_FIRE])).toBe(STAFF_OF_FIRE);
        expect(castsWithStaff(blast, counts({ [AIR]: 10 }), [], [STAFF_OF_FIRE])).toBe(true);
        expect(staffToWield(blast, counts({ [AIR]: 10 }), [STAFF_OF_FIRE], [])).toBeUndefined();
        expect(castsWithStaff(blast, counts({ [AIR]: 10 }), [STAFF_OF_FIRE], [])).toBe(true);
        expect(staffToWield(blast, counts({ [AIR]: 10, [FIRE]: 5 }), [], [STAFF_OF_FIRE])).toBeUndefined();
        expect(castsWithStaff(blast, counts({ [AIR]: 10 }), [], [STAFF_OF_AIR])).toBe(false);
        expect(castsWithStaff(blast, counts({}), [], [STAFF_OF_FIRE])).toBe(false);
        expect(staffToWield([[FIRE, 5], [EARTH, 4]], counts({}), [], [STAFF_OF_FIRE, LAVA_BATTLESTAFF])).toBe(LAVA_BATTLESTAFF);
    });
});

describe('supply counts with an owned staff', () => {
    // HaggisIron plan-45 logged STAGE_SUPPLY Fire rune need 170, owned 4, short 166 for Horror (100) and Family Crest
    // (70) while it wore a Staff of fire.
    const quests = ['horror', 'viking', 'misc', 'ikov', 'crest'];
    test('the stage supply reserves the physical fire rune even with a fire staff', () => {
        const without = stageSupply(quests, maxed, counts({ [FIRE]: 4 }), 0, () => false);
        const fireWithout = without.items.find((i) => i.id === FIRE)!;
        expect(fireWithout).toMatchObject({ need: 170, owned: 4, short: 166 });
        const withStaff = stageSupply(quests, maxed, counts({ [FIRE]: 4, [STAFF_OF_FIRE]: 1 }), 0, () => false);
        expect(withStaff.items.find((i) => i.id === FIRE)).toMatchObject({ need: 1, owned: 4, short: 0 });
        const empty = stageSupply(quests, maxed, counts({ [STAFF_OF_FIRE]: 1 }), 0, () => false);
        expect(empty.items.find((i) => i.id === FIRE)).toMatchObject({ need: 1, owned: 0, short: 1 });
        expect(withStaff.coins.floor).toBeLessThan(without.coins.floor);
    });

    test('the sweep coins and the staff runes of one quest', () => {
        const need = questSweepNeeds('crest', () => 99);
        const owned = counts({ [STAFF_OF_FIRE]: 1 });
        expect([...questSweepStaffRunes(need, owned)]).toEqual([FIRE]);
        expect(questSweepCoins(need, owned)).toBeLessThan(questSweepCoins(need, counts({})));
    });
});
