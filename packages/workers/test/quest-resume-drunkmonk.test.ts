import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drunkmonkJournalStage, drunkmonkSpent, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const JOURNAL = 'vendor/rs-sdk/server/content/scripts/quests/quest_drunkmonk/scripts/drunkmonk_journal.rs2';

describe("Monk's Friend resume", () => {
    // The drunkmonk_journal.rs2 lines per stage, with the colour tags of the server text.
    const BLANKET = "@str@Brother Omad asked me to recover a child's blanket.|@str@I found the secret cave and gave back the blanket.";
    const CEDRIC = '@str@I found Brother Cedric in the forest south of Ardougne.|';
    const pages: [string, number][] = [
        ['@dbl@I can start this quest by speaking to @dre@Brother Omad@dbl@ in the|@dre@Monastery@dbl@ south of @dre@Ardougne', 0],
        ["@dre@Brother Omad@dbl@ asked me to recover a @dre@child's blanket@dbl@.|I need to find a @dre@secret cave@dbl@ that is hidden under a @dre@ring of", 10],
        [BLANKET, 20],
        [`${BLANKET}||@dbl@I agreed to find @dre@Brother Cedric@dbl@. He is somewhere in the|@dre@forest@dbl@ south of @dre@Ardougne`, 30],
        [`${BLANKET}||${CEDRIC}@dbl@I need to take him a @dre@jug of water`, 40],
        [`${BLANKET}||@str@I found Brother Cedric in the forest south of Ardougne. I|@str@sobered him up.|@dbl@He needs some @dre@wood@dbl@ for his cart`, 50],
        [`${BLANKET}||@str@I found Brother Cedric in the forest south of Ardougne. I|@str@sobered him up and I helped him fix his cart.|@dre@Brother Cedric@dbl@ said that I should tell @dre@Brother Omad@dbl@ that|he is on the way.`, 70],
        [`${BLANKET}||@str@I had a party with the Monks.||@red@QUEST COMPLETE!`, 80],
    ];

    test('reads each journal stage, and resumes every started stage', () => {
        for (const [page, stage] of pages) {
            expect(drunkmonkJournalStage(page)).toBe(stage);
            if (stage > 0 && stage < 80) expect(resumeStart(QUEST_RESUME.drunkmonk!, "Monk's Friend", stage).kind).toBe('resume');
        }
        expect(questEntry('drunkmonk', "Monk's Friend", 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.drunkmonk! });
        expect(drunkmonkSpent(40)).toEqual([]);
        expect(drunkmonkSpent(50)).toEqual([1937]);
        expect(drunkmonkSpent(70)).toEqual([1937, 1511]);
        expect(QUEST_RESUME.drunkmonk!.held!(10)).toEqual([90]);
    });

    test('matches the server journal lines', () => {
        const src = readFileSync(join(REPO_ROOT, JOURNAL), 'utf8');
        expect(src).toContain('[if_button,questlist:drunkmonk]');
        expect(src).toContain(`~quest_journal("Monk's Friend", $text);`);
        for (const [page] of pages.slice(0, 7)) expect(src).toContain(page.split('|').at(-1)!.replace(/^@[a-z]+@/, ''));
    });
});
