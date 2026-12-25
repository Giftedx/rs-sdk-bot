import { describe, expect, test } from 'bun:test';
import { ballPlace, QUEST_RESUME, resumeStart } from '../src/quest/resume';

const NAME = "Witch's House";
const BALL = 2407;
const at = (x: number, z: number, level = 0) => ({ x, z, level });
// Tiles of maps/m45_54.jm2 and m45_154.jm2 where the script stands at each stage.
const POT = at(2899, 3474), BOY = at(2928, 3455), CAUGHT = at(2929, 3456), BANK = at(2945, 3368);
const HALL = at(2901, 3473), LADDER_ROOM = at(2906, 3476), PORCH = at(2902, 3467);
const CUPBOARD = at(2899, 9873), GATE_EAST = at(2903, 9873), LADDER = at(2906, 9876);
const BACK_DOOR = at(2901, 3465), SOUTH = at(2915, 3460), EAST = at(2933, 3460), NORTH = at(2921, 3466), FOUNTAIN = at(2912, 3467), COURT = at(2910, 3470);
const SHED_DOOR = at(2933, 3463), SHED = at(2937, 3461);
const none = () => 0, ball = (id: number) => Number(id === BALL);

const start = (stage: number, here: typeof BOY, held: (id: number) => number = none) => {
    const r = resumeStart(QUEST_RESUME.ball!, NAME, stage, { here, held });
    return r.kind === 'refuse' ? 'refuse' : r.inPlace ? `in place ${r.from}` : `start tile ${r.from}`;
};

describe("Witch's House resume", () => {
    test('a place behind the front door is the basement, the house, the garden or the shed', () => {
        for (const [p, place] of [
            [HALL, 'house'], [LADDER_ROOM, 'house'], [PORCH, 'house'], [at(2901, 3466), 'house'],
            [CUPBOARD, 'basement'], [GATE_EAST, 'basement'], [LADDER, 'basement'],
            [BACK_DOOR, 'garden'], [SOUTH, 'garden'], [EAST, 'garden'], [NORTH, 'garden'], [FOUNTAIN, 'garden'], [COURT, 'garden'], [SHED_DOOR, 'garden'],
            [SHED, 'shed'], [at(2934, 3463), 'shed'],
            [POT, undefined], [BOY, undefined], [CAUGHT, undefined], [at(2900, 3473), undefined], [at(2914, 3470), undefined], [at(2938, 3463), undefined], [at(2906, 3472, 1), undefined],
        ] as const) expect([p, ballPlace(p)]).toEqual([p, place]);
        expect(ballPlace(null)).toBeUndefined();
    });

    test('behind the front door the quest goes on where the account stands', () => {
        for (const here of [HALL, LADDER_ROOM, CUPBOARD]) expect(start(1, here)).toBe('in place 1');
        for (const here of [CUPBOARD, GATE_EAST, LADDER_ROOM, PORCH]) expect(start(2, here)).toBe('in place 2');
        for (const here of [PORCH, BACK_DOOR, SOUTH, NORTH, COURT, SHED_DOOR, SHED]) expect(start(3, here)).toBe('in place 3');
        for (const here of [SHED, SHED_DOOR, SOUTH, PORCH, HALL]) expect(start(6, here, ball)).toBe('in place 6');
    });

    test('outside, the quest goes on from the start tile, and the ball in the pack goes straight to the boy', () => {
        for (const stage of [1, 2, 3, 6]) for (const here of [POT, BOY, CAUGHT, BANK]) expect(start(stage, here)).toBe(`start tile ${stage}`);
        for (const here of [at(2900, 3473), POT, BOY]) expect(start(6, here, ball)).toBe('in place 6');
        expect(start(6, BANK, ball)).toBe('start tile 6');
        expect(start(3, POT, ball)).toBe('start tile 3');
        expect(start(7, BOY, ball)).toBe('refuse');
    });
});
