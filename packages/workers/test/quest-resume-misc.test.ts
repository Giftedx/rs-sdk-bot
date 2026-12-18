import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { miscJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_misc';

// The journal page that misc_journal.rs2 builds for %misc_quest, Astrid's agreement and the approval (75 % or more),
// for a male player with Heroes' Quest and The Fremennik Trials done: a small evaluator of its if / else blocks up to
// a return, with the marriage_sub_quest proc read the same way.
function serverPage(quest: number, agreed: boolean, supported: boolean): string {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_misc.constant'), 'utf8').matchAll(/^\^(misc_\w+) = (\d+)$/gm)) constants.set(m[1]!, Number(m[2]));
    const atom = (c: string): boolean => {
        let m = c.match(/^%misc_quest (=|<) (\^\w+|\d+)$/);
        if (m) {
            const v = m[2]!.startsWith('^') ? (m[2] === '^misc_complete' ? 100 : constants.get(m[2]!.slice(1))!) : Number(m[2]);
            return m[1] === '=' ? quest === v : quest < v;
        }
        if ((m = c.match(/^%(heroquest|viking) < \^\w+$/))) return false;
        if (/^%misc_approval < \^MISC_APPROVAL_75_PERCENT$/.test(c)) return !supported;
        if (/^%misc_affection >= \^misc_affection_complete$/.test(c)) return agreed;
        if (/^gender = \^gender_male$/.test(c)) return true;
        throw new Error(`unknown condition ${c}`);
    };
    const run = (lines: string[]): string => {
        const stack: { active: boolean; taken: boolean }[] = [];
        const active = () => stack.every(f => f.active);
        let text = '';
        for (const line of lines) {
            let m: RegExpMatchArray | null;
            if (line === '} else {') {
                const top = stack.at(-1)!;
                top.active = !top.taken;
                top.taken = true;
            } else if ((m = line.match(/^if ?\((.*)\) \{$/))) {
                const ok = atom(m[1]!);
                stack.push({ active: ok, taken: ok });
            } else if (line === '}') {
                stack.pop();
            } else if (active() && /^return/.test(line)) {
                break;
            } else if (active() && line === '$x = ~marriage_sub_quest($x);') {
                text += run(proc);
            } else if (active() && (m = line.match(/^\$x = append\(\$x, "([^"]*)"\);/))) {
                text += m[1]!;
            }
        }
        return text;
    };
    const all = readFileSync(join(REPO_ROOT, DIR, 'scripts/misc_journal.rs2'), 'utf8').split(/\r?\n/).map(l => l.trim());
    const split = all.indexOf('[proc,marriage_sub_quest](string $x)(string)');
    const proc = all.slice(split + 1);
    return run(all.slice(0, split));
}

describe('Throne of Miscellania resume', () => {
    test('reads the stage, Astrid and the approval from every server journal page', () => {
        expect(miscJournalStage(serverPage(0, false, false))).toBe(0);
        for (const quest of [10, 20, 30, 40, 50, 60, 70, 80]) {
            expect(miscJournalStage(serverPage(quest, false, false))).toBe(quest);
            expect(miscJournalStage(serverPage(quest, true, false))).toBe(quest + 1);
            expect(miscJournalStage(serverPage(quest, true, true))).toBe(quest + 1);
        }
        expect(miscJournalStage(serverPage(90, true, false))).toBe(91);
        expect(miscJournalStage(serverPage(90, true, true))).toBe(93);
        expect(miscJournalStage(serverPage(100, true, true))).toBe(100);
    });

    test('a stage with Astrid agreed resumes; one inside her sets does not', () => {
        const resume = QUEST_RESUME.misc!;
        expect(questEntry('misc', 'Throne of Miscellania', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [11, 21, 41, 71, 81, 91, 93]) expect(resumeStart(resume, 'Throne of Miscellania', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Throne of Miscellania', 10).kind).toBe('refuse');
        expect(resumeStart(resume, 'Throne of Miscellania', 100).kind).toBe('refuse');
        expect(resume.spent!(10)).toEqual([]);
        expect(resume.spent!(41)).toEqual([2472, 841, 1635]);
        expect(resume.spent!(93)).toEqual([2472, 841, 1635, 2351, 1511]);
        expect(resume.held!(51)).toEqual([3894]);
        expect(resume.held!(71)).toEqual([3896]);
        expect(resume.held!(81)).toEqual([3897, 3898]);
    });
});
