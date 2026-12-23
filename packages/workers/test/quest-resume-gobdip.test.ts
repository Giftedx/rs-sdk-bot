import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gobdipJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_gobdip';

// The journal page of each stage, built from the server's gobdip_journal.rs2: every string that a branch of the
// `if (%goblinquest = ^stage)` chain puts in $text. The last `else` is the complete page (stage 6).
function serverPages(): Map<number, string> {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_gobdip.constant'), 'utf8').matchAll(/^\^(gobdip_\w+) = (\d+)$/gm)) {
        constants.set(m[1]!, Number(m[2]));
    }
    const pages = new Map<number, string>();
    let stage: number | undefined;
    for (const line of readFileSync(join(REPO_ROOT, DIR, 'scripts/gobdip_journal.rs2'), 'utf8').split(/\r?\n/)) {
        const head = line.match(/if\s*\(%goblinquest = \^(\w+)\)/);
        if (head) stage = constants.get(head[1]!)!;
        else if (/^\} else \{/.test(line)) stage = 6;
        if (stage === undefined) continue;
        for (const m of line.matchAll(/"([^"]*)"/g)) pages.set(stage, (pages.get(stage) ?? '') + m[1]!);
    }
    return pages;
}

describe('Goblin Diplomacy resume', () => {
    test('reads every server journal stage', () => {
        const pages = serverPages();
        expect([...pages.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
        for (const [stage, page] of pages) expect(gobdipJournalStage(page)).toBe(stage);
    });

    test('every started stage resumes with the mails and dyes still owed', () => {
        const resume = QUEST_RESUME.gobdip!;
        expect(questEntry('gobdip', 'Goblin Diplomacy', 'started')).toEqual({ kind: 'resume', resume });
        for (let stage = 1; stage < 6; stage++) expect(resumeStart(resume, 'Goblin Diplomacy', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Goblin Diplomacy', 6).kind).toBe('refuse');
        // The bartender is done: the sweep stages at the generals' hut.
        expect(resume.start!(1, () => 0)).toEqual({ x: 2957, z: 3508, level: 0 });
        expect(resume.spent!(2)).toEqual([]);
        expect(resume.spent!(3)).toEqual([288, 1769]);
        expect(resume.extra!(3)).toEqual([{ id: 288, count: 2 }]);
        expect(resume.spent!(4)).toEqual([288, 1769, 1767]);
        expect(resume.extra!(4)).toEqual([{ id: 288, count: 1 }]);
        expect(resume.spent!(5)).toEqual([288, 1769, 1767]);
        expect(resume.extra!(5)).toEqual([]);
        expect(resume.held!(2)).toEqual([286, 287]);
        expect(resume.held!(3)).toEqual([287]);
    });
});
