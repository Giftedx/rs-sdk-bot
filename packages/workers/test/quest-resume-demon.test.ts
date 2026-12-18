import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMON_KEY, demonJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_demon';

// The journal page that demon_journal.rs2 builds for %demonstart and the keys in the inventory: a small evaluator of
// its if / else-if / else blocks, with the block comments left out.
function serverPage(stage: number, keys: readonly number[] = []): string {
    const constants = new Map<string, number>([['demon_complete', 30]]);
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/demon.constant'), 'utf8').matchAll(/^\^(demon_\w+) = (\d+)$/gm)) constants.set(m[1]!, Number(m[2]));
    const value = (v: string) => (v.startsWith('^') ? constants.get(v.slice(1))! : Number(v));
    const held = (key: string) => keys.includes({ silverlight_key_1: 2399, silverlight_key_2: 2400, silverlight_key_3: 2401 }[key]!);
    const cond = (c: string): boolean => c.split(/ \| /).some(or => or.replace(/^\(|\)$/g, '').split(/ & /).every(a => {
        let m = a.match(/^%demonstart (=|>=|<=) (\^\w+|\d+)$/);
        if (m) return m[1] === '=' ? stage === value(m[2]!) : m[1] === '>=' ? stage >= value(m[2]!) : stage <= value(m[2]!);
        if ((m = a.match(/^inv_total\(inv, (silverlight_key_\d)\) (>=|>) (\d)$/))) return held(m[1]!);
        throw new Error(`unknown condition ${a}`);
    }));
    const src = readFileSync(join(REPO_ROOT, DIR, 'scripts/demon_journal.rs2'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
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

describe('Demon Slayer resume', () => {
    test('reads the stage and the keys held from every server journal page', () => {
        expect(demonJournalStage(serverPage(0))).toBe(0);
        expect(demonJournalStage(serverPage(1))).toBe(1);
        for (const stage of [2, 3, 15, 27, 28]) expect(demonJournalStage(serverPage(stage))).toBe(2);
        expect(demonJournalStage(serverPage(2, [2401]))).toBe(2 + DEMON_KEY.drain);
        expect(demonJournalStage(serverPage(12, [2400, 2401]))).toBe(2 + DEMON_KEY.drain + DEMON_KEY.rovin);
        expect(demonJournalStage(serverPage(28, [2399]))).toBe(2 + DEMON_KEY.traiborn);
        expect(demonJournalStage(serverPage(28, [2399, 2400, 2401]))).toBe(9);
        expect(demonJournalStage(serverPage(29))).toBe(29);
        expect(demonJournalStage(serverPage(30))).toBe(30);
    });

    test('every started stage resumes; the bones go once Traiborn has given his key', () => {
        const resume = QUEST_RESUME.demon!;
        expect(questEntry('demon', 'Demon Slayer', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [1, 2, 3, 6, 9, 29]) expect(resumeStart(resume, 'Demon Slayer', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Demon Slayer', 30).kind).toBe('refuse');
        expect(resume.spent!(1)).toEqual([]);
        expect(resume.spent!(2 + DEMON_KEY.drain + DEMON_KEY.rovin)).toEqual([]);
        expect(resume.spent!(2 + DEMON_KEY.traiborn)).toEqual([526]);
        expect(resume.spent!(29)).toEqual([526]);
        expect(resume.held!(1)).toEqual([]);
        expect(resume.held!(2)).toEqual([2401, 2400, 2399]);
        expect(resume.held!(29)).toEqual([2402]);
    });
});
