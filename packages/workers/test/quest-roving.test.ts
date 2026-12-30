import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentRoot } from '../../knowledge/src/paths';
import { ROVING, ROVING_ITEM as I, ElfPhase, rovingCasts, rovingEatLine, rovingKit, rovingPlace, rovingRunes, rovingShort, rovingSpell, rovingStage, tombWorn } from '../src/quest/roving';

const held = (...ids: number[]) => (id: number): number => ids.filter(i => i === id).length;
const at = (x: number, z: number, level = 0) => ({ x, z, level });

describe('Roving Elves', () => {
    test('each journal text of the server gives its stage', () => {
        const src = readFileSync(join(contentRoot(), 'scripts/quests/quest_roving/scripts/roving_journal.rs2'), 'utf8').replace(/\/\/.*$/gm, '');
        // The text of a stage is every line up to its return, without the branches of the other stages.
        const line = (part: string): string => {
            const m = [...src.matchAll(/"((?:[^"])*)"/g)].map(g => g[1]!).filter(t => t.includes(part));
            expect(m.length).toBeGreaterThan(0);
            return m.at(-1)!;
        };
        const story = [
            line('told me that elven tombs need consecration'), line('she will tell me how'), line('must acquire'),
            line('told I must plant'), line('Planting the seed gave'), line('QUEST COMPLETE!'),
        ];
        expect(rovingStage(line('I can start this quest'))).toBe(ROVING.notStarted);
        expect(rovingStage(line('recently used fire pit'))).toBe(ROVING.notStarted);
        story.forEach((_, i) => expect(rovingStage(story.slice(0, i + 1).join(''))).toBe(i + 1));
        expect(rovingStage('')).toBeUndefined();
    });

    test('the walk to the wolves of Isafdar fills up first, and the walk inside keeps more than two of their attacks', () => {
        // With the seed in the pack no fight needs the meals.
        expect(rovingEatLine(99, 'outside', true, 96)).toBe(79);
        // Before the tomb the meals of its fight stay in the pack.
        expect(rovingEatLine(99, 'outside', true, 0)).toBe(59);
        expect(rovingEatLine(99, 'tirannwn', false, 0)).toBe(59);
        expect(rovingEatLine(99, 'tomb', false, 96)).toBe(45);
    });

    test('the place comes from the tile', () => {
        expect(rovingPlace(at(2290, 3146))).toBe('tirannwn');
        expect(rovingPlace(at(2385, 3333))).toBe('tirannwn');
        expect(rovingPlace(at(2385, 3335))).toBe('outside');
        expect(rovingPlace(at(2354, 9656))).toBe('tirannwn');
        expect(rovingPlace(at(2554, 9844))).toBe('tomb');
        expect(rovingPlace(at(2512, 3477))).toBe('raft island');
        expect(rovingPlace(at(2513, 3468))).toBe('tree island');
        expect(rovingPlace(at(2511, 3463))).toBe('ledge');
        expect(rovingPlace(at(2575, 9861))).toBe('falls');
        expect(rovingPlace(at(2566, 9896))).toBe('key room');
        expect(rovingPlace(at(2604, 9901))).toBe('raised room');
        expect(rovingPlace(at(2661, 3305))).toBe('outside');
    });

    test('the kit has a teleport for each visit that is left', () => {
        expect(rovingCasts(0, held(), 'outside')).toEqual({ legs: 2, exit: 1 });
        expect(rovingCasts(ROVING.fetchSeed, held(), 'tirannwn')).toEqual({ legs: 2, exit: 1 });
        expect(rovingCasts(ROVING.fetchSeed, held(I.oldSeed), 'tomb')).toEqual({ legs: 1, exit: 1 });
        expect(rovingCasts(ROVING.seedEnchanted, held(I.seed), 'tirannwn')).toEqual({ legs: 1, exit: 1 });
        expect(rovingCasts(ROVING.seedPlanted, held(), 'raised room')).toEqual({ legs: 0, exit: 1 });
        expect(rovingCasts(ROVING.seedPlanted, held(), 'tirannwn')).toEqual({ legs: 0, exit: 1 });
        expect(rovingCasts(ROVING.complete, held(), 'outside')).toEqual({ legs: 0, exit: 0 });
    });

    test('a later stage asks only for what it still uses', () => {
        expect(rovingKit(0, held()).map(n => n.id)).toEqual([I.pebble, I.rope, I.spade]);
        expect(rovingKit(ROVING.seedEnchanted, held(I.seed, I.amulet)).map(n => n.id)).toEqual([I.rope, I.spade]);
        expect(rovingKit(ROVING.seedEnchanted, held(I.seed))[0]!.id).toBe(I.pebble);
        expect(rovingKit(ROVING.seedPlanted, held())).toEqual([]);
        expect(rovingRunes(ROVING.seedPlanted, held(), 'outside')).toEqual([{ id: I.law, count: 1 }, { id: I.air, count: 3 }, { id: I.earth, count: 1 }]);
        expect(rovingRunes(0, held(), 'outside')).toEqual([{ id: I.law, count: 5 }, { id: I.water, count: 4 }, { id: I.air, count: 13 }, { id: I.earth, count: 1 }]);
        // No earth rune is owned: Camelot Teleport takes air runes alone. No air rune is owned: Ardougne Teleport takes two laws.
        expect(rovingRunes(ROVING.seedPlanted, held(), 'outside', id => id === I.earth ? 0 : 50)).toEqual([{ id: I.law, count: 1 }, { id: I.air, count: 5 }]);
        expect(rovingRunes(ROVING.seedPlanted, held(), 'outside', id => id === I.air ? 0 : 50)).toEqual([{ id: I.law, count: 2 }, { id: I.water, count: 2 }]);
        expect(rovingShort([{ id: I.law, count: 8 }, { id: I.rope, count: 1 }], id => id === I.law ? 3 : 1)).toEqual([{ id: I.law, count: 5 }]);
    });

    test('a teleport leaves a law rune for each later one, and the exit takes the cheap one', () => {
        const all = () => true, no = (...spells: string[]) => (spell: string) => !spells.includes(spell);
        expect(rovingSpell(false, 2, 5, all)).toBe('ardougne');
        expect(rovingSpell(false, 1, 3, all)).toBe('ardougne');
        expect([rovingSpell(false, 2, 4, all), rovingSpell(false, 1, 2, all)]).toEqual(['ardougne', 'camelot']);
        expect([rovingSpell(false, 2, 3, all), rovingSpell(false, 2, 3, no('camelot'))]).toEqual(['camelot', 'ardougne']);
        expect(rovingSpell(false, 1, 1, no('ardougne', 'camelot'))).toBeUndefined();
        expect([rovingSpell(true, 0, 1, all), rovingSpell(true, 0, 2, no('lumbridge')), rovingSpell(true, 0, 2, no('lumbridge', 'camelot'))]).toEqual(['lumbridge', 'camelot', 'ardougne']);
        expect(rovingSpell(true, 0, 0, () => false)).toBeUndefined();
    });

    test('the tomb takes an amulet, a ring and climbing boots, but no weapon, robe or boots', () => {
        expect([{ id: 1725, slot: 2 }, { id: 2550, slot: 12 }, { id: I.climbingBoots, slot: 10 }].every(tombWorn)).toBe(true);
        expect([{ id: 1231, slot: 3 }, { id: 426, slot: 4 }, { id: 1540, slot: 5 }, { id: 1061, slot: 10 }].some(tombWorn)).toBe(false);
    });

    /** The elves of the server: `gone` ticks after tick 0 they are away for 500 ticks, and then here for 500. */
    const elves = (gone: number) => (tick: number): boolean => (((tick - gone) % 1000) + 1000) % 1000 >= 500;

    test('an empty clearing gives a wait that meets the elves about 19 times in 20', () => {
        const phase = new ElfPhase();
        phase.see(400, false);
        const wait = phase.wait(400);
        const met = Array.from({ length: 1000 }, (_, i) => i).filter(gone => !elves(gone)(400)).map(gone => elves(gone)(400 + wait) && elves(gone)(415 + wait));
        expect(met.filter(Boolean).length / met.length).toBeGreaterThan(0.94);
        expect(wait).toBeLessThan(500);
    });

    test('a second sight of an empty clearing leaves a sure wait, also after a trip to the falls', () => {
        // Seen at the talk, away 640 ticks later: they left in the ticks 140 to 500 after the talk.
        for (let gone = 145; gone < 500; gone += 5) {
            const phase = new ElfPhase();
            phase.see(0, true);
            phase.see(640, false);
            const back = 640 + phase.wait(640);
            expect(elves(gone)(back) && elves(gone)(back + 15)).toBe(true);
        }
    });

    test('elves that leave in sight come back 500 ticks later', () => {
        const phase = new ElfPhase();
        phase.see(10, true);
        phase.see(13, false);
        expect(phase.wait(13)).toBeGreaterThanOrEqual(498);
        expect(phase.wait(13)).toBeLessThanOrEqual(515);
        expect(new ElfPhase().wait(0)).toBe(0);
    });
});
