import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { morttonJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_mortton';
const STAGES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 47, 50, 55, 60, 65, 70, 75, 80, 85];

type Held = { book?: 'inv' | 'bank'; olive?: boolean; remains?: boolean; pyreLogs?: boolean };

// The journal page that mortton_journal.rs2 builds for %morttonquest and the items held: a small evaluator of its
// if / else-if / else blocks up to the first ~quest_journal call.
function serverPage(stage: number, held: Held = {}): string {
    const constants = new Map<string, number>([['mortton_quest_complete', 85]]);
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_mortton.constant'), 'utf8').matchAll(/^\^(mortton_\w+) = (\d+)$/gm)) constants.set(m[1]!, Number(m[2]));
    const value = (v: string) => (v.startsWith('^') ? constants.get(v.slice(1))! : Number(v));
    const count = (n: number, op: string, v: number) => (op === '=' ? n === v : op === '>' ? n > v : op === '>=' ? n >= v : n < v);
    const atom = (a: string): boolean => {
        let m = a.match(/^%morttonquest (=|>=|<) (\^\w+|\d+)$/);
        if (m) return count(stage, m[1]!, value(m[2]!));
        if (/^testbit\(%morttonmulti, \^\w+\) = \^true$/.test(a)) return false;
        if ((m = a.match(/^inv_total\((inv|bank), serum_book\) (=|>) 0$/))) return count(held.book === m[1] ? 1 : 0, m[2]!, 0);
        if ((m = a.match(/^inv_totalcat\(inv, category_110\) > 0$/))) return !!held.olive;
        if ((m = a.match(/^\$(shade_count|pyre_log_count) (=|>) 0$/))) return count((m[1] === 'shade_count' ? held.remains : held.pyreLogs) ? 1 : 0, m[2]!, 0);
        throw new Error(`unknown condition ${a}`);
    };
    const cond = (c: string) => c.split(/ \| /).some(or => or.split(/ & /).every(atom));
    const stack: { active: boolean; taken: boolean }[] = [];
    const active = () => stack.every(f => f.active);
    let text = '';
    for (const raw of readFileSync(join(REPO_ROOT, DIR, 'scripts/mortton_journal.rs2'), 'utf8').split(/\r?\n/)) {
        const line = raw.replace(/\/\/.*$/, '').trim();
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^\} else if ?\((.*)\) ?\{$/))) {
            const top = stack.at(-1)!;
            top.active = !top.taken && cond(m[1]!);
            top.taken ||= top.active;
        } else if (line === '} else {') {
            const top = stack.at(-1)!;
            top.active = !top.taken;
            top.taken = true;
        } else if ((m = line.match(/^if ?\((.*)\) ?\{$/))) {
            const ok = cond(m[1]!);
            stack.push({ active: ok, taken: ok });
        } else if (line === '}') {
            stack.pop();
        } else if (active() && /^~quest_journal\(/.test(line)) {
            return text;
        } else if (active() && (m = line.match(/^\$text = "([^"]*)";$/))) {
            text = m[1]!;
        } else if (active() && (m = line.match(/^\$text = append\(\$text, ?"([^"]*)"\);$/))) {
            text += m[1]!;
        }
    }
    return text;
}

describe("Shades of Mort'ton resume", () => {
    test('reads every stage from its server journal page', () => {
        for (const stage of STAGES) expect(morttonJournalStage(serverPage(stage))).toBe(stage);
        expect(morttonJournalStage(serverPage(5, { book: 'bank' }))).toBe(5);
        expect(morttonJournalStage(serverPage(5, { book: 'inv' }))).toBe(5);
        expect(morttonJournalStage(serverPage(55, { olive: true }))).toBe(55);
        for (const held of [{ remains: true }, { pyreLogs: true }, { remains: true, pyreLogs: true }]) expect(morttonJournalStage(serverPage(70, held))).toBe(70);
    });

    test('every started stage resumes; the kit parts go once their step is done', () => {
        const resume = QUEST_RESUME.mortton!;
        expect(questEntry('mortton', "Shades of Mort'ton", 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of STAGES.slice(1, -1)) expect(resumeStart(resume, "Shades of Mort'ton", stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, "Shades of Mort'ton", 85).kind).toBe('refuse');
        expect(resume.spent!(5)).toEqual([]);
        expect(resume.spent!(30)).toEqual([253, 227, 592]);
        expect(resume.spent!(75)).toEqual([253, 227, 592, 2347, 960, 3420, 1941, 3424]);
        expect(resume.spent!(80)).toEqual([253, 227, 592, 2347, 960, 3420, 1941, 3424, 1511, 590]);
        expect(resume.held!(5)).toEqual([3395]);
        const SERUM = [3414, 3412, 3410, 3408];
        expect(resume.held!(30)).toEqual([...SERUM, 3396]);
        expect(resume.held!(55)).toEqual([960, 3420, 1941, 3424, 3422, 3426, 3428, ...SERUM, 3396]);
        expect(resume.held!(75)).toEqual([...SERUM, 3396, 3432, 3430, 3434, 3436, 3438]);
        expect(resume.held!(80)).toEqual(SERUM);
    });
});
