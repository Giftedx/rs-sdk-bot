import { expect, test } from 'bun:test';
import { blackknightInPlace, blackknightJournalStage, fortressRoom, fortressWay, type FortressRoom } from '../src/quest/fortress';
import { questEntry, resumeStart } from '../src/quest/resume';

const ROOMS: [FortressRoom, number, number, number][] = [
    ['out', 3016, 3512, 0], ['out', 2960, 3336, 2], ['entry', 3016, 3515, 0], ['alcove', 3016, 3517, 0], ['loft', 3016, 3518, 1],
    ['west roof', 3016, 3518, 2], ['west', 3017, 3517, 1], ['west', 3023, 3514, 1], ['east roof', 3024, 3513, 2], ['east', 3026, 3513, 1],
    ['east', 3026, 3511, 1], ['gallery', 3025, 3511, 1], ['grill', 3022, 3510, 0], ['grill', 3025, 3508, 0], ['hall', 3022, 3517, 0],
    ['corridor', 3022, 3517, 1], ['corridor', 3030, 3511, 1], ['hole', 3030, 3509, 1],
];

test('fortressRoom names the room of each side of the ladders and doors', () => {
    expect(ROOMS.map(([, x, z, level]) => fortressRoom({ x, z, level }))).toEqual(ROOMS.map(r => r[0]));
});

test('fortressWay goes to the grill, to the hole and out as the quest does', () => {
    const rooms = (from: FortressRoom, to: FortressRoom) => fortressWay(from, to).map(s => s.to);
    expect(rooms('out', 'grill')).toEqual(['entry', 'alcove', 'loft', 'west roof', 'west', 'east roof', 'east', 'gallery', 'grill']);
    expect(rooms('grill', 'hole')).toEqual(['gallery', 'east', 'east roof', 'west', 'west roof', 'loft', 'alcove', 'entry', 'hall', 'corridor', 'hole']);
    expect(rooms('hole', 'out')).toEqual(['corridor', 'hall', 'entry', 'out']);
    expect(rooms('east', 'east')).toEqual([]);
});

test('the journal lines give %spy', () => {
    expect(blackknightJournalStage('@dre@Sir Amik Varze @dbl@asked me to investigate the @dre@Black|@dre@Knight\'s Fortress @dbl@which is located on')).toBe(1);
    expect(blackknightJournalStage('@str@Sir Amik Varze asked me to investigate the Black|@str@Knight\'s Fortress|@dbl@I eavesdropped on a Witch and the Black Knight Captain|')).toBe(2);
    expect(blackknightJournalStage("@str@I eavesdropped on a Witch and the Black Knight Captain|@dbl@Now that I have sabotaged the witch's potion, I can claim my|")).toBe(3);
    expect(blackknightJournalStage('@red@QUEST COMPLETE!|')).toBe(4);
    expect(blackknightJournalStage("@dbl@I can start this quest at the @dre@White Knight's Castle@dbl@ in|")).toBe(0);
});

test('a started quest goes on at its journal stage and does not go to Sir Amik early', () => {
    const entry = questEntry('blackknight', "Black Knight's Fortress", 'started', 93);
    if (entry.kind !== 'resume') throw Error(`entry ${entry.kind}`);
    const cabbage = (id: number) => (id === 1965 ? 1 : 0), start = (stage: number, x: number, z: number, level: number, held = cabbage) =>
        resumeStart(entry.resume, "Black Knight's Fortress", stage, { here: { x, z, level }, held });
    expect(start(1, 3024, 3510, 1)).toMatchObject({ kind: 'resume', from: 1, inPlace: true });
    expect(start(2, 3023, 3510, 0)).toMatchObject({ kind: 'resume', from: 2, inPlace: true });
    expect(start(2, 3023, 3484, 0)).toMatchObject({ kind: 'resume', from: 2, spent: [] });
    expect(start(2, 3023, 3510, 0, () => 0)).not.toHaveProperty('inPlace');
    expect(start(3, 3030, 3508, 1)).toMatchObject({ kind: 'resume', from: 3, spent: [1965, 1139, 1101] });
    expect(entry.resume.start?.(2, cabbage)).toEqual({ x: 3016, z: 3512, level: 0 });
    expect(blackknightInPlace(3, { x: 3030, z: 3508, level: 1 }, cabbage)).toBeUndefined();
});
