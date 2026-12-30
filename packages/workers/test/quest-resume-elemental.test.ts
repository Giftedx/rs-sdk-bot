import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { optionalFinds, QUEST_FINDS } from '../src/quest/sweep-plan';
import { bankedStage, ELEMENTAL_BELLOWS, ELEMENTAL_INSIDE, ELEMENTAL_WATER, elementalJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const SCRIPTS = 'vendor/rs-sdk/server/content/scripts';
const DIR = `${SCRIPTS}/quests/quest_elemental_workshop`;

function constants(): Map<string, number> {
    const out = new Map<string, number>();
    for (const file of [`${DIR}/configs/quest_elemental_workshop.constant`, `${SCRIPTS}/general/configs/quest.constant`]) {
        for (const m of readFileSync(join(REPO_ROOT, file), 'utf8').matchAll(/^\^(elemental_workshop_\w+) = (\d+)$/gm)) out.set(m[1]!, Number(m[2]));
    }
    return out;
}

// The journal page that elemental_workshop_journal.rs2 builds for a set of %elemental_workshop_bits and a bar held or
// not: a small evaluator of its if / else if / else chain over testbit, inv_total and stat_base (every skill 99 here).
function serverPage(bits: readonly string[], bar = false): string {
    const named = constants();
    const set = new Set(bits.map(b => named.get(`elemental_workshop_${b}`)!));
    const cond = (c: string): boolean => {
        const bit = c.match(/testbit\(%elemental_workshop_bits, \^(\w+)\) = \^(true|false)/);
        if (bit) return set.has(named.get(bit[1]!)!) === (bit[2] === 'true');
        if (/inv_total\(inv, elemental_workshop_bar\) > 0/.test(c)) return bar;
        if (/stat_base\(\w+\) < 20/.test(c)) return false;
        throw new Error(`unknown condition ${c}`);
    };
    const stack: { active: boolean; taken: boolean }[] = [];
    const active = () => stack.every(f => f.active);
    let text = '';
    for (const line of readFileSync(join(REPO_ROOT, DIR, 'scripts/elemental_workshop_journal.rs2'), 'utf8').split(/\r?\n/).map(l => l.trim())) {
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^\} else if \((.*)\) \{$/))) {
            const top = stack.at(-1)!;
            const ok = !top.taken && cond(m[1]!);
            top.active = ok;
            top.taken ||= ok;
        } else if (line === '} else {') {
            const top = stack.at(-1)!;
            top.active = !top.taken;
            top.taken = true;
        } else if ((m = line.match(/^if \((.*)\) \{$/))) {
            const ok = cond(m[1]!);
            stack.push({ active: ok, taken: ok });
        } else if (line === '}') {
            stack.pop();
        } else if (active() && (m = line.match(/^\$text = "([^"]*)";/))) {
            text = m[1]!;
        } else if (active() && (m = line.match(/^\$text = append\(\$text, "([^"]*)"\);/))) {
            text += m[1]!;
        }
    }
    return text;
}

describe('Elemental Workshop resume', () => {
    test('reads the bits that the server journal shows', () => {
        const cases: [readonly string[], boolean, number][] = [
            [[], false, 0],
            [['read_book'], false, 1],
            [['read_book', 'slashed_book'], false, 2],
            [['read_book', 'slashed_book', 'entered'], false, 100],
            [['read_book', 'slashed_book', 'entered', 'water_controls_left', 'water_controls_right'], false, 100],
            [['read_book', 'slashed_book', 'entered', 'water_flowing'], false, 101],
            [['read_book', 'slashed_book', 'entered', 'bellows_repaired'], false, 102],
            [['read_book', 'slashed_book', 'entered', 'water_flowing', 'bellows_repaired', 'air_blowing'], false, 103],
            [['read_book', 'slashed_book', 'entered', 'water_flowing', 'bellows_repaired', 'furnace_lit'], false, 107],
            [['read_book', 'slashed_book', 'entered', 'water_flowing', 'bellows_repaired', 'furnace_lit'], true, 115],
            [['read_book', 'slashed_book', 'entered', 'complete'], false, 200],
        ];
        for (const [bits, bar, stage] of cases) expect(elementalJournalStage(serverPage(bits, bar))).toBe(stage);
    });

    test('every started stage resumes; the spent kit follows the flags', () => {
        const resume = QUEST_RESUME.elemental!;
        expect(resume.key).toBe('elemental_workshop');
        expect(questEntry('elemental', 'Elemental Workshop', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [1, 2, 100, 101, 103, 107, 115]) expect(resumeStart(resume, 'Elemental Workshop', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Elemental Workshop', 200).kind).toBe('refuse');
        expect(resume.spent!(101)).toEqual([]);
        expect(resume.spent!(103)).toEqual([1741, 1734, 1733]);
        expect(resume.spent!(115)).toEqual([1741, 1734, 1733, 1275, 453]);
        expect(resume.held!(1)).toEqual([2886]);
        expect(resume.held!(2)).toEqual([2886, 2887]);
        expect(resume.held!(103)).toEqual([2886, 2887, 2892, 2893, 2889]);
        expect(resume.held!(107)).toEqual([2886, 2887, 2892, 2893]);
    });

    test('inside the workshop and in the room behind the odd wall the script goes on in place', () => {
        const resume = QUEST_RESUME.elemental!;
        const start = (stage: number, x: number, z: number) => resumeStart(resume, 'Elemental Workshop', stage, { here: { x, z, level: 0 }, held: () => 0 });
        for (const [stage, x, z] of [[100, 2716, 9888], [107, 2711, 9891], [115, 2724, 9875], [103, 2708, 9906], [2, 2709, 3497], [107, 2710, 3498]] as const)
            expect(start(stage, x, z)).toEqual({ kind: 'resume', from: stage, spent: [], held: [], extra: [], inPlace: true });
        for (const [x, z] of [[2709, 3494], [2715, 3481], [2727, 3493]] as const) expect(start(107, x, z)).not.toHaveProperty('inPlace');
        const script = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-elemental.ts'), 'utf8');
        expect(script).toContain('elementalInPlace(ELEMENTAL_INSIDE');
    });
});

// Death play 52781591218 seed 7, row qp-mid-skilling: the death beside the elementals took the leather and the needle, and
// the box said "It's empty." at each new entry.
test('a workshop that was entered asks for the leather and the needle that a death took, until the bellows are fixed', () => {
    const { extra } = QUEST_RESUME.elemental!, none = () => 0, ask = [{ id: 1741, count: 1 }, { id: 1733, count: 1 }];
    expect(extra!(ELEMENTAL_INSIDE, none)).toEqual(ask);
    expect(extra!(ELEMENTAL_INSIDE + ELEMENTAL_WATER, none)).toEqual(ask);
    expect(extra!(ELEMENTAL_INSIDE, id => Number(id === 1733))).toEqual([ask[0]!]);
    expect(extra!(ELEMENTAL_INSIDE, () => 1)).toEqual([]);
    expect(extra!(ELEMENTAL_INSIDE + ELEMENTAL_BELLOWS, none)).toEqual([]);
    for (const stage of [0, 1, 2]) expect(extra!(stage, none)).toEqual([]);
    // Banked ones are withdrawn and not fetched.
    const banked = bankedStage(QUEST_RESUME.elemental!, ELEMENTAL_INSIDE, none, [{ id: 1741, count: 1 }, { id: 1733, count: 2 }]);
    expect(banked.extra).toEqual([]);
    expect(banked.held).toEqual(expect.arrayContaining([1741, 1733]));
});

// Run 52784829338: the kit of the quest holds one leather, the lost one made it two, and the find rule made both optional.
test('a find that the stage asks for stays a need of the bank pass', () => {
    const base = new Map([[1741, 2], [1733, 1], [2347, 1]]), food = new Map<number, number>();
    optionalFinds(base, food, QUEST_FINDS.elemental!, [{ id: 1741, count: 1 }]);
    expect([...base]).toEqual([[1741, 1], [2347, 1]]);
    expect([...food]).toEqual([[1733, 1]]);
});
