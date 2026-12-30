import { describe, expect, test } from 'bun:test';
import { QUEST_RESUME, resumeStart } from '../src/quest/resume';

const NAME = "The Knight's Sword";
const COINS = 995, DISH = 2313, SHELL = 2315, RAW_PIE = 2321, PIE = 2325, BURNT_PIE = 2329;
const BAR = 2351, PICKAXE = 1265, BLURITE = 668, PORTRAIT = 666, SWORD = 667;
const at = (x: number, z: number, level = 0) => ({ x, z, level });
// Tiles of maps/m46_52.jm2, m47_49.jm2, m47_50.jm2 and m47_149.jm2 where the script stands at each stage.
const LIBRARY = at(3211, 3497), ROAD = at(3063, 3339), WYDIN = at(3014, 3207), HUT = at(3001, 3143), ROCK = at(3049, 9567);
const COURT = at(2977, 3341), FIRST = at(2989, 3339, 1), ROOM = at(2984, 3335, 2);
const KARAMJA = at(2953, 3147), DWARVEN_MINE = at(3041, 9773), BANK_ROOF = at(3013, 3355, 1);

type Pack = readonly (number | readonly [number, number])[];
const count = (pack: Pack) => (id: number) => pack.reduce<number>((n, i) => n + (typeof i === 'number' ? Number(i === id) : i[0] === id ? i[1] : 0), 0);
const start = (stage: number, here: typeof HUT, pack: Pack) => {
    const r = resumeStart(QUEST_RESUME.squire!, NAME, stage, { here, held: count(pack) });
    return r.kind === 'refuse' ? 'refuse' : r.inPlace ? `in place ${r.from}` : `start tile ${r.from}`;
};
const KIT: Pack = [BAR, BAR, PICKAXE, [COINS, 99]];

describe("The Knight's Sword resume", () => {
    test('with the kit in the pack the quest goes on where the account stands', () => {
        for (const here of [LIBRARY, ROAD, COURT]) expect(start(1, here, [...KIT, DISH])).toBe('in place 1');
        for (const part of [DISH, SHELL, RAW_PIE, PIE, BURNT_PIE]) for (const here of [LIBRARY, ROAD, WYDIN, HUT]) expect(start(2, here, [...KIT, part])).toBe('in place 2');
        expect(start(3, HUT, KIT)).toBe('in place 3');
        for (const here of [HUT, ROCK, ROAD]) expect(start(4, here, KIT)).toBe('in place 4');
        for (const here of [ROCK, COURT]) expect(start(4, here, [BAR, BAR, BLURITE])).toBe('in place 4');
        for (const here of [COURT, FIRST, ROOM]) for (const got of [[], [PORTRAIT]]) expect(start(5, here, [BAR, BAR, BLURITE, ...got])).toBe('in place 5');
        for (const here of [HUT, ROCK]) expect(start(6, here, KIT)).toBe('in place 6');
    });

    test('the finished sword needs no bars and no ore', () => {
        for (const here of [HUT, ROAD, COURT]) expect(start(6, here, [SWORD])).toBe('in place 6');
        expect(start(6, HUT, [])).toBe('start tile 6');
    });

    test('a pack that lacks a part of the kit goes to the bank first', () => {
        expect(start(3, HUT, [BAR, PICKAXE])).toBe('start tile 3');
        expect(start(4, HUT, [BAR, BAR])).toBe('start tile 4');
        expect(start(2, WYDIN, KIT)).toBe('start tile 2');
        expect(start(2, WYDIN, [BAR, BAR, PICKAXE, DISH])).toBe('start tile 2');
        expect(start(2, WYDIN, [BAR, BAR, PICKAXE, RAW_PIE])).toBe('in place 2');
    });

    test('off the ways of the quest it goes on from the start tile', () => {
        for (const here of [KARAMJA, DWARVEN_MINE, BANK_ROOF]) expect(start(4, here, KIT)).toBe('start tile 4');
        expect(start(7, HUT, KIT)).toBe('refuse');
    });

    test('the sweep takes the banked portrait, ore and sword along', () => {
        const held = (stage: number) => {
            const r = resumeStart(QUEST_RESUME.squire!, NAME, stage, { here: BANK_ROOF, held: count([]) });
            return r.kind === 'resume' ? r.held : [];
        };
        expect([1, 4, 5, 6].map(held)).toEqual([[BLURITE], [BLURITE], [BLURITE, PORTRAIT], [BLURITE, SWORD]]);
    });

    test('Thurgo keeps the bars that the sword took', () => {
        const spent = QUEST_RESUME.squire!.spent!;
        expect(spent(6, count([SWORD]))).toEqual([PIE, BAR]);
        expect(spent(6, count(KIT))).toEqual([PIE]);
    });
});
