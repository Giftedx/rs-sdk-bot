import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MURDER_HELD, murderJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const JOURNAL = 'vendor/rs-sdk/server/content/scripts/quests/quest_murder/scripts/murder_journal.rs2';

describe('Murder Mystery resume', () => {
    test('reads the server journal: started with and without the poison proof, and complete', () => {
        const src = readFileSync(join(REPO_ROOT, JOURNAL), 'utf8');
        const lines = [...src.matchAll(/\$text = (?:append\(\$text, )?"([^"]*)"/g)].map(m => m[1]!);
        const from = (first: string, last: string) => lines.slice(lines.findIndex(l => l.includes(first)), lines.findIndex(l => l.includes(last)) + 1).join('');
        expect(murderJournalStage(from('I can start this quest', 'North of the'))).toBe(0);
        expect(murderJournalStage(from('Lord Sinclair, a prominent', 'investigate everybody'))).toBe(1);
        expect(murderJournalStage(from('Lord Sinclair, a prominent', 'murder. After careful') + from('interrogating all suspects, I worked out who was guilty.|', 'immediately'))).toBe(1);
        expect(murderJournalStage(lines.slice(lines.findLastIndex(l => l.includes('One of the guards asked me'))).join(''))).toBe(2);
    });

    test('a started journal runs the script again with the dagger and the suspect items out of the bank', () => {
        const resume = QUEST_RESUME.murder!;
        expect(questEntry('murder', 'Murder Mystery', 'started')).toEqual({ kind: 'resume', resume });
        expect(resumeStart(resume, 'Murder Mystery', 1)).toEqual({ kind: 'resume', from: 1, spent: [], held: MURDER_HELD, extra: [] });
        expect(resumeStart(resume, 'Murder Mystery', 2).kind).toBe('refuse');
    });
});
