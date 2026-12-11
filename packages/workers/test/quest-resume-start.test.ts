import { expect, test } from 'bun:test';
import { QUEST_RESUME, TBWT_HOBGOBLINS, tbwtStart } from '../src/quest/resume';

test('a Tai Bwo Wannai Trio resume at stage 3 with jogre bones and no spear starts at the peninsula hobgoblins', () => {
    const held = (items: Record<number, number>) => (id: number) => items[id] ?? 0;
    expect(QUEST_RESUME.tbwt!.start).toBe(tbwtStart);
    expect(tbwtStart(3, held({ 3125: 1, 995: 500 }))).toEqual(TBWT_HOBGOBLINS);
    // No jogre bones (the script fetches them on Karamja first), a spear held, under 60 coins (Holy Lake hobgoblins)
    // or another stage: the preset start.
    expect(tbwtStart(3, held({ 995: 500 }))).toBeUndefined();
    expect(tbwtStart(3, held({ 3125: 1, 995: 500, 1241: 1 }))).toBeUndefined();
    expect(tbwtStart(3, held({ 3125: 1, 995: 59 }))).toBeUndefined();
    expect(tbwtStart(4, held({ 3125: 1, 995: 500 }))).toBeUndefined();
});
