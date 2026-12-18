import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUEST_RESUME, questEntry, resumeStart, seaslugAtSea, seaslugJournalStage } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_seaslug';

// The journal text of each stage, built from the server's seaslug_journal.rs2 and quest_seaslug.constant.
function serverPages(): Map<number, string> {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_seaslug.constant'), 'utf8').matchAll(/^\^(seaslug_\w+) = (\d+)$/gm)) {
        constants.set(m[1]!, Number(m[2]));
    }
    constants.set('seaslug_complete', 12); // general/configs/quest.constant
    const src = readFileSync(join(REPO_ROOT, DIR, 'scripts/seaslug_journal.rs2'), 'utf8');
    const pages = new Map<number, string>();
    for (const block of src.split(/^\s*case /m).slice(1)) {
        const head = block.slice(0, block.indexOf(':'));
        const text = [...block.matchAll(/\$text(?: = |, )"([^"]*)"/g)].map(m => m[1]).join('');
        for (const name of head.split(',').map(s => s.trim().replace(/^\^/, ''))) pages.set(constants.get(name)!, text);
    }
    return pages;
}

describe('Sea Slug resume', () => {
    test('reads every server journal stage, 4 for 4-5 and 8 for 8-9', () => {
        const pages = serverPages();
        expect([...pages.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        const want: Record<number, number> = { 5: 4, 9: 8 };
        for (const [stage, page] of pages) expect(seaslugJournalStage(page)).toBe(want[stage] ?? stage);
    });

    test('every started stage resumes from the start tile; a stop at sea goes on in place', () => {
        const resume = QUEST_RESUME.seaslug!;
        expect(questEntry('seaslug', 'Sea Slug', 'started')).toEqual({ kind: 'resume', resume });
        for (let stage = 1; stage < 12; stage++) expect(resumeStart(resume, 'Sea Slug', stage).kind).toBe('resume');
        expect(resumeStart(resume, 'Sea Slug', 12).kind).toBe('refuse');
        expect(resume.spent!(2)).toEqual([]);
        expect(resume.spent!(3)).toEqual([1941]);
        expect(resume.held!(3)).toEqual([]);
        expect(resume.held!(4)).toEqual([1468]);
        expect(resume.held!(10)).toEqual([1468, 596]);
        expect(resume.held!(11)).toEqual([]);
        const none = () => 0;
        const platform = { x: 2784, z: 3285, level: 1 }, island = { x: 2799, z: 3320, level: 0 }, land = { x: 2716, z: 3302, level: 0 };
        expect(seaslugAtSea(platform)).toBe('platform');
        expect(seaslugAtSea(island)).toBe('island');
        expect(seaslugAtSea(land)).toBeUndefined();
        expect(resumeStart(resume, 'Sea Slug', 8, { here: platform, held: none })).toMatchObject({ kind: 'resume', from: 8, inPlace: true });
        expect(resumeStart(resume, 'Sea Slug', 5, { here: island, held: none })).toMatchObject({ from: 5, inPlace: true });
        // Stage 5 lasts one crossing: on the platform the script goes from land.
        expect(resumeStart(resume, 'Sea Slug', 5, { here: { x: 2782, z: 3273, level: 0 }, held: none }).kind === 'resume'
            && !('inPlace' in resumeStart(resume, 'Sea Slug', 5, { here: { x: 2782, z: 3273, level: 0 }, held: none }))).toBe(true);
        expect('inPlace' in resumeStart(resume, 'Sea Slug', 7, { here: land, held: none })).toBe(false);
    });
});
