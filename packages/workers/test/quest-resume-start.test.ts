import { expect, test } from 'bun:test';
import { QUEST_RESUME, TBWT_BANANA, TBWT_HOBGOBLINS, tbwtStart } from '../src/quest/resume';

test('a Tai Bwo Wannai Trio resume at stage 3 with jogre bones and no spear starts at the peninsula hobgoblins', () => {
    const held = (items: Record<number, number>) => (id: number) => items[id] ?? 0;
    expect(QUEST_RESUME.tbwt!.start).toBe(tbwtStart);
    expect(tbwtStart(3, held({ 3125: 1, 995: 500 }))).toEqual(TBWT_HOBGOBLINS);
    // No jogre bones (the script fetches them on Karamja first), a spear held, under 60 coins (Holy Lake hobgoblins)
    // or another stage: the preset start.
    expect(tbwtStart(3, held({ 995: 500 }))).toBeUndefined();
    expect(tbwtStart(3, held({ 3125: 1, 995: 500, 1241: 1 }))).toBeUndefined();
    expect(tbwtStart(3, held({ 3125: 1, 995: 59 }))).toBeUndefined();
    expect(tbwtStart(3, held({ 3125: 1, 995: 89 }))).toBeUndefined();
    expect(tbwtStart(3, held({ 3125: 1, 995: 92 }))).toEqual(TBWT_HOBGOBLINS);
    expect(tbwtStart(4, held({ 3125: 1, 995: 500 }))).toBeUndefined();
    // Lubufu done on the potion walk (an empty vessel held): Musa Point first, until the banana rum is made.
    expect(tbwtStart(3, held({ 3157: 1, 3159: 1, 995: 130 }))).toEqual(TBWT_BANANA);
    expect(tbwtStart(3, held({ 3157: 1, 3164: 1 }))).toBeUndefined();
});

test("The Knight's Sword takes the squire talk before a prep that leaves Falador, then stages on the Reldo road", async () => {
    const { openerFirst, squireStart, SQUIRE_OPENER, SQUIRE_RELDO_ROAD } = await import('../src/quest/resume');
    // plan-11: the pie gathers ended at the Varrock range, the sweep staged at the squire, and the script walked back to Reldo.
    const opened = openerFirst('squire', 'not started', { buys: 1, gathers: 8 });
    expect(opened).toBe(QUEST_RESUME.squire);
    expect(opened!.opener).toBe(SQUIRE_OPENER);
    expect(opened!.start!(SQUIRE_OPENER.stage, () => 0)).toEqual(SQUIRE_RELDO_ROAD);
    expect(SQUIRE_OPENER.choices.at(-1)!.test("Ok, I'll give it a go.")).toBe(true);
    // A banked pie: nothing to fetch, so the sweep goes to the squire and the script talks there (extra:sweep-squire-bank).
    expect(openerFirst('squire', 'not started', { buys: 0, gathers: 0 })).toBeUndefined();
    // A started journal resumes from its stage; a quest with no opener never takes one.
    expect(openerFirst('squire', 'started', { buys: 1, gathers: 8 })).toBeUndefined();
    expect(openerFirst('cook', 'not started', { buys: 1, gathers: 3 })).toBeUndefined();
    // Only stage 1 stages on the Reldo road; a resume at 2 or later stages at the preset start.
    expect(squireStart(1)).toEqual(SQUIRE_RELDO_ROAD);
    expect(squireStart(2)).toBeUndefined();
});
