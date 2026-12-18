import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hauntedmineJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_hauntedmine';

// The journal page that hauntedmine_journal.rs2 builds for %hauntedmine: the appended lines of the switch_int case
// that names the stage (the requirement lines of the not-started case are left out).
function serverPage(stage: number): string {
    const constants = new Map<string, number>([['hauntedmine_complete', 11]]);
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/hauntedmine.constant'), 'utf8').matchAll(/^\^(hauntedmine_\w+) = (\d+)/gm)) constants.set(m[1]!, Number(m[2]));
    let text = '', inCase = false;
    for (const raw of readFileSync(join(REPO_ROOT, DIR, 'scripts/hauntedmine_journal.rs2'), 'utf8').split(/\r?\n/)) {
        const line = raw.replace(/\/\/.*$/, '').trim();
        const m = line.match(/^case (.+?) :$/);
        if (m) {
            inCase = m[1]!.split(/,\s*/).some(c => constants.get(c.replace(/^\^/, '')) === stage);
            continue;
        }
        const add = line.match(/^\$text = append\(\$text, "([^"]*)"\);$/);
        if (inCase && add) text += add[1]!;
    }
    return text;
}

describe('Haunted Mine resume', () => {
    test('reads every stage from its server journal page', () => {
        for (const stage of [0, 1, 3, 4, 5, 6, 7, 9, 10, 11]) expect(hauntedmineJournalStage(serverPage(stage))).toBe(stage);
        // 7 and 8 share one page; 7 still needs a fungus for the dark stairs.
        expect(hauntedmineJournalStage(serverPage(8))).toBe(7);
    });

    test('every started stage resumes and takes its keys and a kept fungus', () => {
        const resume = QUEST_RESUME.hauntedmine!;
        expect(questEntry('hauntedmine', 'Haunted Mine', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [1, 3, 4, 5, 6, 7, 9, 10]) expect(resumeStart(resume, 'Haunted Mine', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Haunted Mine', 11).kind).toBe('refuse');
        expect(resume.held!(1)).toEqual([4078]);
        expect(resume.held!(4)).toEqual([4078, 4075]);
        expect(resume.held!(5)).toEqual([4075]);
        expect(resume.held!(9)).toEqual([4077]);
    });
});
