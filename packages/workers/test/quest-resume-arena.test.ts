import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { arenaFloor, arenaPlace, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const NAME = 'Fight Arena';
const COINS = 995, KEYS = 76, BREW = 77;
const at = (x: number, z: number, level = 0) => ({ x, z, level });
// Tiles of maps/m40_49.jm2 where the script stands at each stage.
const CHEST = at(2613, 3190), GUARD = at(2615, 3143), BARMAN = at(2567, 3141), CORRIDOR = at(2617, 3160);
const FLOOR = at(2598, 3160), CELL = at(2600, 3142), OUTSIDE_DOOR = at(2607, 3151), SERVIL = at(2566, 3197), BANK = at(2615, 3332);
const none = () => 0, coins = (id: number) => (id === COINS ? 20 : 0), only = (item: number) => (id: number) => Number(id === item);

const start = (stage: number, here: typeof FLOOR, held: (id: number) => number = coins) => {
    const r = resumeStart(QUEST_RESUME.arena!, NAME, stage, { here, held });
    return r.kind === 'refuse' ? 'refuse' : r.inPlace ? `in place ${r.from}` : `start tile ${r.from}`;
};

describe('Fight Arena resume', () => {
    test('a place of the building is the floor, the cells or the rest inside', () => {
        // general_khazard_belong_nobody moves the player over 2605,3141 and 2600,3141 to the cell at 2600,3142.
        for (const [p, place] of [
            [FLOOR, 'floor'], [at(2602, 3154), 'floor'], [at(2603, 3155), 'floor'],
            [CELL, 'cells'], [at(2600, 3141), 'cells'],
            [at(2605, 3141), 'inside'], [at(2585, 3141), 'inside'], [GUARD, 'inside'], [CORRIDOR, 'inside'], [at(2617, 3171), 'inside'], [OUTSIDE_DOOR, 'inside'], [at(2606, 3151), 'inside'], [at(2606, 3152), 'floor'],
            [at(2584, 3141), undefined], [at(2617, 3172), undefined], [CHEST, undefined], [BARMAN, undefined], [SERVIL, undefined],
            // The yard between the cells and the arena, and the strip north of the cages, are open ground.
            [at(2595, 3148), undefined], [at(2612, 3170), undefined], [at(2598, 3160, 1), undefined],
        ] as const) expect([p, arenaPlace(p)]).toEqual([p, place]);
        expect(arenaPlace(null)).toBeUndefined();
        expect(arenaFloor({ worldX: 2598, worldZ: 3160, level: 0 })).toBe(true);
        expect(arenaFloor({ worldX: 2607, worldZ: 3151, level: 0 })).toBe(false);
    });

    test('before the ogre fight the quest goes on where the account stands on its ground', () => {
        for (const [stage, here] of [[1, SERVIL], [1, CHEST], [2, CHEST], [2, GUARD], [3, GUARD], [3, BARMAN], [5, GUARD], [5, CORRIDOR]] as const) {
            expect([stage, here, start(stage, here)]).toEqual([stage, here, `in place ${stage}`]);
            expect(start(stage, BANK)).toBe(`start tile ${stage}`);
        }
    });

    test('the brew needs 5 coins in the pack until the pack holds it or the keys', () => {
        for (const stage of [1, 2, 3]) {
            expect(start(stage, GUARD, none)).toBe(`start tile ${stage}`);
            expect(start(stage, GUARD, id => (id === COINS ? 4 : 0))).toBe(`start tile ${stage}`);
            expect(start(stage, GUARD, only(BREW))).toBe(`in place ${stage}`);
            expect(start(stage, GUARD, only(KEYS))).toBe(`in place ${stage}`);
        }
        // The guard who drank it gives spare keys (khazard_guard.rs2:78-83).
        expect(start(5, GUARD, none)).toBe('in place 5');
    });

    test('the fights go on from the floor and from the cells, with no bank pass', () => {
        expect(start(9, CELL)).toBe('in place 9');
        for (const stage of [8, 9, 10, 11]) expect(start(stage, FLOOR)).toBe(`in place ${stage}`);
        // The ogre fight on the floor has its own check of the kit and the prayer points (canResumeArenaOgre).
        expect(start(6, FLOOR)).toBe('refuse');
        for (const stage of [6, 8, 9, 10, 11]) expect(start(stage, SERVIL)).toBe(`start tile ${stage}`);
        expect(start(10, CELL)).toBe('start tile 10');
    });

    test('the ogre fight finds Jeremy from the west side of the floor', () => {
        const text = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-arena.ts'), 'utf8').replaceAll('\r\n', '\n');
        expect(text).toContain("if (!seen() && inArena()) await q.dash('to Jeremy', JEREMY.x, JEREMY.z + 1, 2, 40);");
        expect(text.match(/await jeremyNear\(\)/g)).toHaveLength(2);
        expect(text).toContain('lowHpPlanned: arenaLockedNow(opts.session)');
    });

    test('with the Servils free the account walks out, and a complete quest is refused', () => {
        for (const stage of [12, 13]) {
            for (const here of [FLOOR, OUTSIDE_DOOR, CORRIDOR, SERVIL]) expect(start(stage, here, none)).toBe('in place 12');
            expect(start(stage, BANK, none)).toBe('start tile 12');
        }
        expect(start(14, SERVIL)).toBe('refuse');
        expect(questEntry('arena', NAME, 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.arena! });
    });

    test('the script holds the stop from the arena door to the way out, and gives way after each kill', () => {
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-arena.ts'), 'utf8');
        const order = ["stop = await q.holdStop();\n        await q.step('keys on cell'", 'q.milestone(9);\n        await stop?.safePoint();',
            'q.milestone(10);\n            await stop?.safePoint();', 'q.milestone(11);\n            await stop?.safePoint();',
            "await doorThrough('arena door', ARENA_DOOR, () => !inArena());", 'await stop?.safePoint();\n    stop?.release();'];
        const text = src.replaceAll('\r\n', '\n');
        const found = order.map(part => text.indexOf(part));
        expect(found.every(i => i > 0)).toBe(true);
        expect([...found].sort((a, b) => a - b)).toEqual(found);
    });
});
