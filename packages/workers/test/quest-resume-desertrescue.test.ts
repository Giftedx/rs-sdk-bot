import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { desertrescueJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const CONTENT = 'vendor/rs-sdk/server/content/scripts';
const NAME = 'The Tourist Trap';
const DESERT_CLOTHES = [1833, 1835, 1837], SLAVE_CLOTHES = [1844, 1845, 1846], HAMMER = 2347, BAR = 2349, FEATHERS = [314, 20] as const;
const GATE_KEY = 1839, CHEST_KEY = 1852, PLANS = 1850, TIP = 1853, DART = 1849, PINEAPPLE = 1851, ANA = 1842;

// The journal page of each stage: the branches of desertrescue_journal.rs2 that hold for that %desertrescue. A page has
// the lines of both sides of an inner test of the pack.
function serverPages(): Map<number, string> {
    const stages = new Map<string, number>();
    for (const file of ['quests/quest_desertrescue/configs/desertrescue.constant', 'general/configs/quest.constant']) {
        for (const m of readFileSync(join(REPO_ROOT, CONTENT, file), 'utf8').matchAll(/^\^(desertrescue_\w+)\s*=\s*(\d+)/gm)) if (!stages.has(m[1]!)) stages.set(m[1]!, Number(m[2]));
    }
    const lines = readFileSync(join(REPO_ROOT, CONTENT, 'quests/quest_desertrescue/scripts/desertrescue_journal.rs2'), 'utf8').split(/\r?\n/);
    const pages = new Map<number, string>();
    for (const stage of [0, 1, ...Array.from({ length: 28 }, (_, i) => i + 3)]) {
        let page = '', open = true;
        for (const line of lines) {
            const tests = [...line.matchAll(/%desertrescue (=|>=|<=) \^(\w+)/g)];
            if (/^if/.test(line) && tests.length) {
                open = tests.every(([, op, name]) => { const at = stages.get(name!)!; return op === '=' ? stage === at : op === '>=' ? stage >= at : stage <= at; });
            } else if (/^\}/.test(line)) open = true;
            else if (open) {
                if (/^    return;/.test(line)) break;
                page += line.match(/append\(\$x, "([^"]*)"/)?.[1] ?? '';
            }
        }
        pages.set(stage, page);
    }
    return pages;
}

const at = (x: number, z: number, level = 0) => ({ x, z, level });
// Tiles of the script's way: maps/m49_47.jm2, m51_47.jm2, m51_48.jm2, m51_147.jm2 and m50_51.jm2.
const IRENA = at(3303, 3112), DUNES = at(3205, 3033), CAMP = at(3301, 3030), CART = at(3286, 3023), OFFICE = at(3291, 3032, 1);
const MINE = at(3278, 9440), BARRELS = at(3302, 9418), ANA_SIDE = at(3302, 9465), TENT = at(3169, 3046);
const PASS_NORTH = at(3304, 3121), CHICKENS = at(3229, 3298), DRAYNOR_BANK = at(3092, 3243);

type Pack = readonly (number | readonly [number, number])[];
const count = (pack: Pack) => (id: number) => pack.reduce<number>((n, i) => n + (typeof i === 'number' ? Number(i === id) : i[0] === id ? i[1] : 0), 0);
const goesOn = (stage: number, here: typeof CAMP, pack: Pack): boolean => {
    const r = resumeStart(QUEST_RESUME.desertrescue!, NAME, stage, { here, held: count(pack) });
    if (r.kind === 'refuse') throw Error(r.reason);
    expect(r.from).toBe(stage);
    return r.inPlace === true;
};
const FORGE: Pack = [HAMMER, BAR, FEATHERS];
const SLAVE: Pack = [GATE_KEY, ...SLAVE_CLOTHES];

describe('The Tourist Trap resume', () => {
    test('reads every server journal stage; one text covers Ana in the barrel and one the reward', () => {
        for (const [stage, page] of serverPages()) {
            const read = stage >= 19 && stage <= 26 ? 19 : stage >= 27 && stage <= 29 ? 27 : stage;
            expect([stage, desertrescueJournalStage(page)]).toEqual([stage, read]);
        }
    });

    test('with the kit in the pack the quest goes on where the account stands', () => {
        const before: Pack = [...FORGE, ...DESERT_CLOTHES], camp: Pack = [...before, GATE_KEY], mine: Pack = [...FORGE, ...SLAVE];
        for (const stage of [1, 3]) expect(goesOn(stage, DUNES, before)).toBe(true);
        expect(goesOn(4, DUNES, camp)).toBe(true);
        for (const stage of [5, 6, 7]) expect(goesOn(stage, CAMP, camp)).toBe(true);
        // The slave takes the desert clothes on the last page of his talk, after stage 8.
        for (const pack of [camp, mine]) expect(goesOn(8, CAMP, pack)).toBe(true);
        for (const here of [MINE, CAMP, DUNES]) expect(goesOn(10, here, mine)).toBe(true);
        for (const here of [DUNES, CAMP, OFFICE]) expect(goesOn(11, here, [...mine, CHEST_KEY])).toBe(true);
        for (const here of [OFFICE, DUNES]) expect(goesOn(12, here, [...mine, PLANS])).toBe(true);
        for (const here of [TENT, PASS_NORTH]) expect(goesOn(13, here, [...SLAVE, HAMMER, PLANS])).toBe(true);
        for (const here of [TENT, DUNES, PASS_NORTH, CHICKENS]) expect(goesOn(14, here, [...SLAVE, TIP])).toBe(true);
        for (const here of [TENT, CHICKENS]) expect(goesOn(15, here, [...SLAVE, DART])).toBe(true);
        for (const here of [DUNES, CAMP, MINE]) for (const got of [[], [PINEAPPLE]]) expect(goesOn(16, here, [...SLAVE, ...got])).toBe(true);
        for (const here of [MINE, BARRELS]) expect(goesOn(17, here, SLAVE)).toBe(true);
        expect(goesOn(18, ANA_SIDE, SLAVE)).toBe(true);
        for (const here of [ANA_SIDE, BARRELS, MINE, CAMP, CART]) for (const got of [[], [ANA]]) expect(goesOn(19, here, [...SLAVE, ...got])).toBe(true);
        expect(goesOn(19, DUNES, [ANA])).toBe(true);
        expect(goesOn(27, IRENA, [])).toBe(true);
    });

    test('off the ways of the quest, or without a part of the kit, the bank comes first', () => {
        expect(goesOn(10, DRAYNOR_BANK, [...FORGE, ...SLAVE])).toBe(false);
        expect(goesOn(10, PASS_NORTH, [...FORGE, ...SLAVE])).toBe(false);
        expect(goesOn(1, DUNES, FORGE)).toBe(false);
        expect(goesOn(1, DUNES, [HAMMER, BAR, [314, 9], ...DESERT_CLOTHES])).toBe(false);
        expect(goesOn(11, DUNES, [...FORGE, ...SLAVE])).toBe(false);
        expect(goesOn(15, DUNES, SLAVE)).toBe(false);
        expect(goesOn(19, DUNES, SLAVE)).toBe(false);
    });

    test('the bank pass brings the quest items of the stage and leaves out what the quest has taken', () => {
        const resume = QUEST_RESUME.desertrescue!;
        expect(questEntry('desertrescue', NAME, 'started')).toEqual({ kind: 'resume', resume });
        const plan = (stage: number) => { const r = resumeStart(resume, NAME, stage); return r.kind === 'resume' ? [r.spent, r.held] : r.reason; };
        expect(plan(1)).toEqual([[], []]);
        expect(plan(5)).toEqual([[], [GATE_KEY]]);
        expect(plan(11)).toEqual([DESERT_CLOTHES, [...SLAVE_CLOTHES, GATE_KEY, CHEST_KEY]]);
        expect(plan(14)).toEqual([[...DESERT_CLOTHES, HAMMER, BAR], [...SLAVE_CLOTHES, GATE_KEY, TIP]]);
        expect(plan(16)).toEqual([[...DESERT_CLOTHES, HAMMER, BAR, 314], [...SLAVE_CLOTHES, GATE_KEY, PINEAPPLE]]);
        expect(plan(19)).toEqual([[...DESERT_CLOTHES, HAMMER, BAR, 314], [...SLAVE_CLOTHES, GATE_KEY, ANA]]);
        expect(plan(27)).toEqual([[...DESERT_CLOTHES, HAMMER, BAR, 314], []]);
        expect(resumeStart(resume, NAME, 30).kind).toBe('refuse');
    });
});
