import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bankedStage } from '../src/quest/resume';
import { PRINCE_HELD, princeJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { princeGoesOnOutside } from '../src/quest/sweep-needs';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_prince';

// The journal page that prince_journal.rs2 builds for %princequest and the items in the inventory: a small evaluator
// of its if / else-if / else blocks, with the block comments left out.
function serverPage(stage: number, items: readonly string[] = []): string {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_prince.constant'), 'utf8').matchAll(/^\^(prince_\w+) = (\d+)$/gm)) constants.set(m[1]!, Number(m[2]));
    const cond = (c: string): boolean => {
        let m = c.match(/^%princequest = \^(\w+)$/);
        if (m) return stage === constants.get(m[1]!)!;
        if ((m = c.match(/^inv_total\(inv, (\w+)\) > 0$/))) return items.includes(m[1]!);
        throw new Error(`unknown condition ${c}`);
    };
    const src = readFileSync(join(REPO_ROOT, DIR, 'scripts/prince_journal.rs2'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const stack: { active: boolean; taken: boolean }[] = [];
    const active = () => stack.every(f => f.active);
    let text = '';
    for (const raw of src.split(/\r?\n/)) {
        const line = raw.replace(/\/\/.*$/, '').trim();
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^\} else if ?\((.*)\) \{$/))) {
            const top = stack.at(-1)!;
            top.active = !top.taken && cond(m[1]!);
            top.taken ||= top.active;
        } else if (line === '} else {') {
            const top = stack.at(-1)!;
            top.active = !top.taken;
            top.taken = true;
        } else if ((m = line.match(/^if ?\((.*)\) \{$/))) {
            const ok = cond(m[1]!);
            stack.push({ active: ok, taken: ok });
        } else if (line === '}') {
            stack.pop();
        } else if (active() && (m = line.match(/^\$text = "([^"]*)";$/))) {
            text = m[1]!;
        } else if (active() && (m = line.match(/^\$text = append\(\$text, "([^"]*)"\);$/))) {
            text += m[1]!;
        }
    }
    return text;
}

describe('Prince Ali Rescue resume', () => {
    test('reads the stage and the parts held from every server journal page', () => {
        for (const stage of [0, 10, 20, 30, 40, 50, 100]) expect(princeJournalStage(serverPage(stage))).toBe(stage);
        expect(princeJournalStage(serverPage(110))).toBe(110);
        expect(princeJournalStage(serverPage(20, ['princeskey', 'rope', 'pink_skirt']))).toBe(20 + PRINCE_HELD.key);
        expect(princeJournalStage(serverPage(20, ['skinpaste', 'blondwig']))).toBe(20 + PRINCE_HELD.paste + PRINCE_HELD.wig);
        expect(princeJournalStage(serverPage(30, ['princeskey', 'skinpaste']))).toBe(30);
    });

    test('every started stage resumes; the kit parts go once their item is made', () => {
        const resume = QUEST_RESUME.prince!;
        expect(questEntry('prince', 'Prince Ali Rescue', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [10, 20, 27, 30, 40, 50, 100]) expect(resumeStart(resume, 'Prince Ali Rescue', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Prince Ali Rescue', 110).kind).toBe('refuse');
        expect(resume.spent!(10)).toEqual([]);
        expect(resume.spent!(20)).toEqual([]);
        expect(resume.spent!(20 + PRINCE_HELD.key)).toEqual([1761, 2349]);
        expect(resume.spent!(20 + PRINCE_HELD.wig)).toEqual([1759, 1765]);
        expect(resume.spent!(30)).toEqual([1761, 2349, 1759, 1765, 592, 1951, 1933, 1929]);
        // Keli is back 100 ticks after the rope and shuts the cell door again (quest_prince.rs2 [oplocu,alidoor]).
        expect(resume.spent!(50)).toEqual([1761, 2349, 1759, 1765, 592, 1951, 1933, 1929, 1917]);
        expect(resume.held!(20)).toEqual([2423, 2421, 2418, 2419, 2424]);
        expect(resume.held!(40)).toEqual([2418, 2419, 2424]);
        expect(resume.held!(100)).toEqual([]);
    });
});

test('a wig or a paste that a death took asks for its materials again, until the prince is out', () => {
    const wig = [1759, 1765], paste = [592, 1951, 1933, 1929], spent = QUEST_RESUME.prince!.spent!;
    const kept = (stage: number, ...ids: number[]) => [...wig, ...paste].filter(id => spent(stage, i => Number(ids.includes(i))).includes(id));
    expect([kept(40), kept(40, 2419), kept(40, 2424), kept(30, 2418, 2419, 2424), kept(100)]).toEqual([[], wig, paste, [...wig, ...paste], [...wig, ...paste]]);
});
test('the jail visit goes on with Lady Keli in front of the open door', () => {
    const keli = { inside: false, reachable: true }, joe = { inside: true, reachable: true };
    // The door shut and opened two times, 25 ticks with no move, while she stood on 3128,3247.
    expect(princeGoesOnOutside([keli], true, 0)).toBe(true);
    expect(princeGoesOnOutside([keli, joe], true, 0)).toBe(true);
    // An account that is slow with the guards waits for her one time.
    expect([0, 1].map(waited => princeGoesOnOutside([keli], false, waited))).toEqual([false, true]);
    // With all of them inside the door shuts. A shut door between the bot and one of them opens.
    expect(princeGoesOnOutside([joe], true, 1)).toBe(false);
    expect(princeGoesOnOutside([{ inside: false, reachable: false }], true, 1)).toBe(false);
    expect(princeGoesOnOutside([keli, { inside: true, reachable: false }], true, 1)).toBe(false);
    expect(princeGoesOnOutside([], true, 1)).toBe(false);
});

test('a banked disguise asks for no materials, and the bank pass takes it', () => {
    const banked = (...ids: number[]) => bankedStage(QUEST_RESUME.prince!, 40, () => 0, ids.map(id => ({ id, count: 1 })));
    expect(banked(2418, 2419, 2424)).toMatchObject({ spent: QUEST_RESUME.prince!.spent!(40, () => 1), held: [2418, 2419, 2424] });
    expect(banked().spent).not.toContain(1759);
});
