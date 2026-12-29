import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contentRoot } from '../../knowledge/src/paths';
import { ROVING, ROVING_ITEM as I, elfWait, rovingCasts, rovingKit, rovingPlace, rovingShort, rovingStage, tombWorn } from '../src/quest/roving';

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
        expect(rovingCasts(0, held(), 'outside')).toBe(4);
        expect(rovingCasts(ROVING.fetchSeed, held(), 'tirannwn')).toBe(4);
        expect(rovingCasts(ROVING.fetchSeed, held(I.oldSeed), 'tomb')).toBe(3);
        expect(rovingCasts(ROVING.seedEnchanted, held(I.seed), 'tirannwn')).toBe(3);
        expect(rovingCasts(ROVING.seedPlanted, held(), 'raised room')).toBe(2);
        expect(rovingCasts(ROVING.seedPlanted, held(), 'tirannwn')).toBe(1);
        expect(rovingCasts(ROVING.complete, held(), 'outside')).toBe(0);
    });

    test('a later stage asks only for what it still uses', () => {
        expect(rovingKit(0, held(), 'outside').map(n => n.id)).toEqual([I.pebble, I.rope, I.spade, I.law, I.water]);
        expect(rovingKit(ROVING.seedEnchanted, held(I.seed, I.amulet), 'outside').map(n => n.id)).toEqual([I.rope, I.spade, I.law, I.water]);
        expect(rovingKit(ROVING.seedEnchanted, held(I.seed), 'outside')[0]!.id).toBe(I.pebble);
        expect(rovingKit(ROVING.seedPlanted, held(), 'outside')).toEqual([{ id: I.law, count: 2 }, { id: I.water, count: 2 }]);
        expect(rovingShort([{ id: I.law, count: 8 }, { id: I.rope, count: 1 }], id => id === I.law ? 3 : 1)).toEqual([{ id: I.law, count: 5 }]);
    });

    test('the tomb takes an amulet, a ring and climbing boots, but no weapon, robe or boots', () => {
        expect([{ id: 1725, slot: 2 }, { id: 2550, slot: 12 }, { id: I.climbingBoots, slot: 10 }].every(tombWorn)).toBe(true);
        expect([{ id: 1231, slot: 3 }, { id: 426, slot: 4 }, { id: 1540, slot: 5 }, { id: 1061, slot: 10 }].some(tombWorn)).toBe(false);
    });

    test('the wait for the elves ends while they are in the first clearing', () => {
        // They left `gone` ticks ago, so they are back for the ticks 500 - gone to 1000 - gone.
        for (let gone = 20; gone < 500; gone++) {
            expect(elfWait()).toBeGreaterThanOrEqual(500 - gone);
            expect(elfWait()).toBeLessThanOrEqual(1000 - gone - 20);
        }
        expect(elfWait(10)).toBe(493);
    });
});
