import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GOLEM_ITEM as I, GOLEM_VARP, golemNeeds, golemPickaxe, golemState, golemStep, golemWord, turnsLeft, type GolemState } from '../src/quest/golem';

const at = (over: Partial<GolemState> = {}): GolemState => ({ a: 0, b: 0, clay: 0, turned: [0, 0, 0, 0], temple: false, taken: false, ...over });
const holds = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const content = (file: string) => readFileSync(resolve(import.meta.dir, '../../../vendor/rs-sdk/server/content', file), 'utf8');

test('the varp number and the item ids are those of the pack files', () => {
    expect(content('pack/varp.pack')).toMatch(new RegExp(`^${GOLEM_VARP}=golem_quest\r?$`, 'm'));
    const objs = content('pack/obj.pack');
    for (const [id, name] of [[I.letter, 'golem_letter'], [I.notes, 'golem_notes'], [I.key, 'golem_statuettekey'], [I.statuette, 'golem_statuette'], [I.implement, 'golem_golemkey'],
        [I.mushroom, 'golem_mushroom'], [I.feather, 'golem_phoenixfeather'], [I.ink, 'golem_ink'], [I.pen, 'golem_pen'], [I.program, 'golem_program'],
        [I.softClay, 'softclay'], [I.papyrus, 'papyrus'], [I.jugWater, 'jug_water'], [I.pass, 'shantay_pass'], [I.vial, 'vial_empty'], [I.pestle, 'pestle_and_mortar']] as const) {
        expect(objs).toMatch(new RegExp(`^${id}=${name}\r?$`, 'm'));
    }
});

test('a state goes to the word of the varp and back', () => {
    const s = at({ a: 4, b: 3, clay: 4, turned: [1, 0, 1, 2], temple: true, taken: true });
    expect(golemState(golemWord(s))).toEqual(s);
    expect(golemWord(s)).toBe(4 | (3 << 5) | (4 << 7) | (1 << 10) | (1 << 12) | (2 << 13) | (1 << 17) | (1 << 18));
});

test('the steps follow the server from a new quest to the program', () => {
    expect(golemStep(at(), holds())).toBe('offer');
    expect(golemStep(at({ a: 1, clay: 2 }), holds())).toBe('repair');
    expect(golemStep(at({ a: 2 }), holds())).toBe('letter');
    expect(golemStep(at({ a: 2 }), holds(I.letter))).toBe('read letter');
    expect(golemStep(at({ a: 2, b: 1 }), holds())).toBe('temple');
    expect(golemStep(at({ a: 2, b: 1, temple: true }), holds())).toBe('implement');
    expect(golemStep(at({ a: 2, b: 1, temple: true }), holds(I.implement))).toBe('elissa');
    expect(golemStep(at({ a: 2, b: 2, temple: true }), holds())).toBe('bookcase');
    expect(golemStep(at({ a: 2, b: 2, temple: true }), holds(I.notes))).toBe('read notes');
    expect(golemStep(at({ a: 2, b: 3, temple: true }), holds())).toBe('curator');
    expect(golemStep(at({ a: 3, b: 3 }), holds())).toBe('key');
    expect(golemStep(at({ a: 3, b: 3 }), holds(I.key))).toBe('case');
    expect(golemStep(at({ a: 3, b: 3 }), holds(I.key, I.statuette))).toBe('insert');
    expect(golemStep(at({ a: 4 }), holds())).toBe('turn');
    expect(golemStep(at({ a: 5 }), holds())).toBe('door');
    expect(golemStep(at({ a: 6 }), holds())).toBe('tell');
    expect(golemStep(at({ a: 7 }), holds())).toBe('implement');
    expect(golemStep(at({ a: 7 }), holds(I.implement))).toBe('write');
    expect(golemStep(at({ a: 7 }), holds(I.implement, I.program))).toBe('program');
    expect(golemStep(at({ a: 10 }), holds())).toBe('done');
});

test('a lost statuette comes from the empty case, which has no Open: the key goes on it', () => {
    const lost = at({ a: 3, b: 3, clay: 4, temple: true, taken: true });
    expect(golemStep(lost, holds())).toBe('key');
    expect(golemStep(lost, holds(I.key))).toBe('empty case');
    expect(golemStep(lost, holds(I.key, I.statuette))).toBe('insert');
    const locs = content('scripts/quests/quest_golem/configs/golem.loc');
    const block = (name: string) => locs.split(/\r?\n(?=\[)/).find(b => b.startsWith(`[${name}]`))!;
    expect(block('golem_displaycase')).toContain('multivar=golem_retrieved_statuette');
    expect(block('golem_displaycase_full')).toContain('op1=Open');
    expect(block('golem_displaycase_empty')).not.toContain('op1=');
    expect(content('scripts/quests/quest_golem/configs/golem.varbit')).toMatch(/\[golem_retrieved_statuette\]\s+basevar=golem_quest\s+startbit=17\s+endbit=17/);
});

test('each alcove takes at most one turn, and the inserted statuette always takes one', () => {
    expect(turnsLeft(at({ turned: [0, 0, 0, 1] }))).toEqual([0, 1, 3]);
    expect(turnsLeft(at({ turned: [1, 1, 1, 2] }))).toEqual([2]);
    expect(turnsLeft(at({ turned: [1, 1, 0, 2] }))).toEqual([]);
});

test('a new quest needs the whole kit and two passes', () => {
    expect(golemNeeds(at(), holds(), false)).toEqual({ clay: 4, feather: true, ink: true, papyrus: true, pestle: true, vial: true, passes: 2 });
    expect(golemNeeds(at({ a: 1, clay: 1 }), holds(I.softClay, I.pass), false)).toMatchObject({ clay: 2, passes: 1 });
    expect(golemNeeds(at(), holds(), true).passes).toBe(1);
});

test('the kit of a later state leaves out what was used, and no pass is bought twice', () => {
    const pen = golemNeeds(at({ a: 2, b: 1, clay: 4, temple: true }), holds(I.pen, I.papyrus, I.pass), false);
    expect(pen).toEqual({ clay: 0, feather: false, ink: false, papyrus: false, pestle: false, vial: false, passes: 0 });
    expect(golemNeeds(at({ a: 3, b: 3, clay: 4, temple: true }), holds(I.statuette), false).passes).toBe(1);
    expect(golemNeeds(at({ a: 7, clay: 4, temple: true }), holds(I.program), true)).toMatchObject({ papyrus: false, ink: false, feather: false, passes: 0 });
    expect(golemNeeds(at({ a: 2, b: 1, clay: 4, temple: true }), holds(I.ink), false)).toMatchObject({ feather: true, ink: false, pestle: false, vial: false });
    expect(golemNeeds(at({ a: 10 }), holds(), false)).toEqual({ clay: 0, feather: false, ink: false, papyrus: false, pestle: false, vial: false, passes: 0 });
});

test('the clay needs a pickaxe that the Mining level can use', () => {
    const owned = (...ids: number[]) => (id: number) => Number(ids.includes(id));
    const RUNE = 1275, BRONZE = 1265;
    expect(golemPickaxe(owned(RUNE, BRONZE), 40)).toBe(BRONZE);
    expect(golemPickaxe(owned(RUNE, BRONZE), 41)).toBe(RUNE);
    expect(golemPickaxe(owned(RUNE), 40)).toBeUndefined();
});
