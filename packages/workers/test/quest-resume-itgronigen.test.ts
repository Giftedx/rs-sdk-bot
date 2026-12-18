import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { itgronigenJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_itgronigen';

// The journal page of each stage, built from the server's itgronigen_journal.rs2: the lines appended before each
// `if (%itgronigen = ^stage)` block, then that block's own lines (both arms of an inner if). Past every block: complete.
function serverPages(): Map<number, string> {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_itgronigen.constant'), 'utf8').matchAll(/^\^(itgronigen_\w+) = (\d+)$/gm)) {
        constants.set(m[1]!, Number(m[2]));
    }
    const lines = readFileSync(join(REPO_ROOT, DIR, 'scripts/itgronigen_journal.rs2'), 'utf8').split(/\r?\n/);
    const appended = (line: string) => line.match(/\$x = append\(\$x, "([^"]*)"\)/)?.[1];
    const pages = new Map<number, string>();
    let page = '';
    for (let i = 0; i < lines.length; i++) {
        const head = lines[i]!.match(/^if \(%itgronigen = \^(\w+)\)/);
        if (!head) {
            if (lines[i]!.startsWith('if (%itgronigen < ')) break; // the wine lines after QUEST COMPLETE!
            page += appended(lines[i]!) ?? '';
            continue;
        }
        let own = '';
        for (i++; lines[i] !== '}'; i++) own += appended(lines[i]!) ?? '';
        pages.set(constants.get(head[1]!)!, page + own);
    }
    pages.set(7, page);
    return pages;
}

describe('Observatory Quest resume', () => {
    test('reads every server journal stage', () => {
        const pages = serverPages();
        expect([...pages.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
        for (const [stage, page] of pages) expect(itgronigenJournalStage(page)).toBe(stage);
    });

    test('every started stage resumes at the professor, with the items of that stage', () => {
        const resume = QUEST_RESUME.itgronigen!;
        expect(questEntry('itgronigen', 'Observatory Quest', 'started')).toEqual({ kind: 'resume', resume });
        for (let stage = 1; stage < 7; stage++) expect(resumeStart(resume, 'Observatory Quest', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Observatory Quest', 7).kind).toBe('refuse');
        expect(resume.spent!(1)).toEqual([]);
        expect(resume.spent!(3)).toEqual([960, 2349]);
        expect(resume.spent!(4)).toEqual([960, 2349, 1775]);
        expect(resume.spent!(5)).toEqual([960, 2349]); // the professor gives the glass back at 4
        expect(resume.held!(4)).toEqual([601, 602]);
        expect(resume.held!(5)).toEqual([1775, 602, 603]);
        expect(resume.held!(6)).toEqual([]);
    });
});
