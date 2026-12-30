import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
    AXES, inKendalCave, MDAUGHTER, MDAUGHTER_ITEM as I, mdaughterJournalStage, mdaughterKit, mdaughterMove, mdaughterNeeds, mdaughterResumeInPlace,
    mdaughterState, MDAUGHTER_VARP, onIsland, onIslet, PEACE, PICKAXES, rockPickaxe, STAVES, THORN_GLOVES, type MdaughterState,
} from '../src/quest/mdaughter';

const CONTENT = new URL('../../../vendor/rs-sdk/server/content/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, CONTENT), 'utf8').replaceAll('\r', '');
const pack = (...ids: (number | [number, number])[]) => {
    const m = new Map(ids.map(i => typeof i === 'number' ? [i, 1] : i) as [number, number][]);
    return (id: number) => m.get(id) ?? 0;
};
const none = pack();
const at = (o: Partial<MdaughterState>): MdaughterState => ({ ...mdaughterState(0), ...o });

describe('Mountain Daughter', () => {
    test('the Ancient Rock takes a pickaxe of the pack, and a pickaxe that is only worn comes off first', () => {
        const [best, , , , , poor] = PICKAXES as [number, number, number, number, number, number];
        expect(rockPickaxe(none, id => id === best)).toEqual({ id: best, takeOff: true });
        expect(rockPickaxe(pack(poor), id => id === best)).toEqual({ id: poor, takeOff: false });
        expect(rockPickaxe(none, () => false)).toBeUndefined();
    });

    test('the state reads the bits of quest_mdaughter.varbit', () => {
        const bits = new Map([...read('scripts/quests/quest_mdaughter/configs/quest_mdaughter.varbit')
            .matchAll(/\[(\w+)\]\nbasevar=(\w+)\nstartbit=(\d+)\nendbit=(\d+)/g)].map(m => [m[1]!, Number(m[3])]));
        const word = (values: Record<string, number>) => Object.entries(values).reduce((w, [name, value]) => { expect(bits.has(name)).toBe(true); return (w | (value << bits.get(name)!)) >>> 0; }, 0);
        expect(mdaughterState(word({
            mdaughter_quest_var: 50, mdaughter_mud_var: 1, mdaughter_relations_var: 60, mdaughter_food_var: 20, mdaughter_hamal_relations_done: 1,
            mdaughter_bear_mayattack: 1, mdaughter_burial_state: 2,
        }))).toMatchObject({ stage: 50, mud: true, peace: 60, food: 20, peaceTold: true, mayAttack: true, grave: 2 });
    });

    test('the items are those of the server', () => {
        const id = new Map(read('pack/obj.pack').split('\n').map(l => l.trim().split('=')).map(([n, name]) => [name!, Number(n)]));
        const names: Record<keyof typeof I, string> = {
            rope: 'rope', pole: 'mdaughter_stick', plank: 'woodplank', mud: 'mdaughter_mud', swampPaste: 'swamppaste', rock: 'mdaughter_rock',
            guarantee: 'mdaughter_safety_guarantee', fruit: 'mdaughter_white_pearl_fruit', seed: 'mdaughter_white_pearl_seed', halfRock: 'mdaughter_half_rock',
            corpse: 'mdaughter_daughter_corpse', necklace: 'mdaughter_necklace', helmet: 'mdaughter_bear_helmet',
        };
        for (const [key, name] of Object.entries(names)) expect([name, id.get(name)]).toEqual([name, I[key as keyof typeof I]]);
    });

    test('each errand of a run without a stop, in order', () => {
        const moves: string[] = [];
        const see = (s: Partial<MdaughterState>, held = none) => moves.push(mdaughterMove(at(s), held));
        see({}); see({ stage: 10 });
        const two = { stage: 20 };
        see(two); see({ ...two, peace: 10 });
        const food = { ...two, food: 10 };
        see({ ...food, peace: 10 }); see({ ...food, peace: 20 }); see({ ...food, peace: 30 });
        see({ ...food, peace: 40 }, pack(I.halfRock)); see({ ...food, peace: 40 }, pack(I.halfRock, I.fruit)); see({ ...food, peace: 40 }, pack(I.halfRock, I.seed));
        see({ ...food, peace: 50 }, pack(I.guarantee, I.seed)); see({ ...food, peace: 60 }, pack(I.seed)); see({ ...food, peace: 60, peaceTold: true }, pack(I.seed));
        see({ stage: 20, peace: 60, peaceTold: true, food: 20 });
        const end = { peace: 60, peaceTold: true, food: 20 };
        see({ ...end, stage: 30 }); see({ ...end, stage: 40 }); see({ ...end, stage: 50 }); see({ ...end, stage: 50 }, pack(I.corpse));
        see({ ...end, stage: 60 }, pack(I.corpse)); see({ ...end, stage: 60 }, pack(I.corpse, I.necklace, [I.rock, 3]));
        see({ ...end, stage: 60 }, pack(I.corpse, I.necklace, [I.rock, 5])); see({ ...end, stage: 60, grave: 1 }, pack([I.rock, 5])); see({ stage: 70 });
        expect(moves).toEqual([
            'hamal-start', 'asleif', 'hamal-peace', 'jokul', 'svidi', 'brundt', 'ancient-rock', 'fruit', 'eat-fruit', 'brundt', 'svidi', 'hamal-peace', 'hamal-food',
            'asleif', 'kendal', 'kendal', 'corpse', 'hamal-corpse', 'ragnar', 'rocks', 'bury', 'cairn', 'done',
        ]);
    });

    test('a lost guarantee or half rock is fetched again', () => {
        expect(mdaughterMove(at({ stage: 20, food: 20, peace: PEACE.guarantee }), none)).toBe('brundt');
        expect(mdaughterMove(at({ stage: 20, food: 20, peace: PEACE.rockSplit }), none)).toBe('ancient-rock');
    });

    test('the kit shrinks with the state', () => {
        const keys = (s: Partial<MdaughterState>, held = none, inCamp = false) => mdaughterKit(at(s), held, inCamp).map(n => n.key);
        expect(keys({})).toEqual(['rope', 'plank', 'gloves', 'pickaxe', 'axe']);
        expect(keys({ stage: 20 })).toEqual(['plank', 'gloves', 'pickaxe', 'axe']);
        expect(keys({ stage: 30, food: 20, peace: 60 })).toEqual(['plank', 'axe']);
        expect(keys({ stage: 60 })).toEqual(['plank']);
        expect(keys({ stage: 60, grave: 2 })).toEqual([]);
        expect(keys({}, pack(I.rope, I.plank, 1359, 1275, 2489))).toEqual([]);
    });

    test('the need of the sweep names the tools that the account owns', () => {
        const base = new Map([[I.rope, 1], [I.plank, 1], [1059, 1], [1275, 1], [385, 4]]);
        const own = (...ids: number[]) => ids.map(id => ({ id, count: 1 }));
        const need = mdaughterNeeds(base, undefined, own(1357, 1265, 2491, 1387));
        expect([...need].sort((a, b) => a[0] - b[0])).toEqual([[385, 4], [I.rope, 1], [I.plank, 1], [1265, 1], [1357, 1], [1387, 1], [2491, 1]].sort((a, b) => a[0]! - b[0]!) as [number, number][]);
        const vars = Array(MDAUGHTER_VARP + 1).fill(0) as number[];
        vars[MDAUGHTER_VARP] = MDAUGHTER.burial;
        // Gloves on the hands stay there, a worn staff is no pole, and an account without a tool gets the one that a shop sells.
        const bare = mdaughterNeeds(new Map(), undefined, own(1265), [776, 1387]);
        expect([...bare.keys()].sort((a, b) => a - b)).toEqual([954, 960, 1265, 1349]);
        expect(mdaughterNeeds(new Map(), undefined, []).get(1059)).toBe(1);
        const late = mdaughterNeeds(base, vars, [...own(I.corpse, I.necklace), { id: I.rock, count: 7 }]);
        expect([late.get(I.corpse), late.get(I.necklace), late.get(I.rock), late.has(I.rope), late.get(I.plank)]).toEqual([1, 1, 5, false, 1]);
    });

    test('the staves, axes, pickaxes and gloves are of the class that the server asks for', () => {
        const names = new Map(read('pack/obj.pack').split('\n').map(l => l.trim().split('=')).map(([n, name]) => [Number(n), name!]));
        const files = [...new Bun.Glob('scripts/**/*.obj').scanSync({ cwd: Bun.fileURLToPath(CONTENT) })].filter(f => !f.includes('_unpack')).map(read).join('\n');
        const category = (id: number) => new RegExp(`^\\[${names.get(id)}\\]\\n(?:(?!\\[)[^\\n]*\\n)*?category=(\\w+)`, 'm').exec(files)?.[1];
        expect(STAVES.map(category)).toEqual(STAVES.map(() => 'weapon_staff'));
        expect(PICKAXES.map(category)).toEqual(PICKAXES.map(() => 'weapon_pickaxe'));
        for (const id of AXES) expect(names.get(id)).toMatch(/_axe$/);
        for (const id of THORN_GLOVES) expect(names.get(id)).toMatch(/glove|vamb|gauntlet/);
    });

    test('the places of the pool and the cave, and the journal', () => {
        expect([{ x: 2778, z: 3691 }, { x: 2783, z: 3694 }].map(onIsland)).toEqual([true, true]);
        expect([{ x: 2772, z: 3684 }, { x: 2773, z: 3691 }, { x: 2772, z: 3678 }, { x: 2774, z: 3698 }].map(onIslet)).toEqual([true, true, false, false]);
        expect(inKendalCave({ x: 2807, z: 10105 })).toBe(true);
        expect(mdaughterResumeInPlace(20, { x: 2811, z: 3672, level: 0 })).toBe(20);
        expect(mdaughterResumeInPlace(20, { x: 3222, z: 3218, level: 0 })).toBeUndefined();
        const text = read('scripts/quests/quest_mdaughter/scripts/mdaughter_journal.rs2');
        const said = (part: string) => { expect(text.includes(part)).toBe(true); return mdaughterJournalStage(part); };
        expect([said('@dbl@I can start this quest by talking to the @dre@chieftain@dbl@ of the'), said('@dbl@I have been asked to help the @dre@spirit@dbl@ of the daughter of the'),
            said('@str@I have killed the man in the bearsuit.'), said('@red@QUEST COMPLETE!')]).toEqual([0, 20, 50, 70]);
    });
});
