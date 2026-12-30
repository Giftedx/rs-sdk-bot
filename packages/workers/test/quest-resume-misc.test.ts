import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { miscCourted, miscJournalStage, miscNeeds, QUEST_RESUME, miscPeaceTalks, questEntry, resumeStart } from '../src/quest/resume';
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

    test('each started stage resumes', () => {
        const resume = QUEST_RESUME.misc!;
        expect(questEntry('misc', 'Throne of Miscellania', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [10, 11, 21, 41, 71, 81, 91, 93]) expect(resumeStart(resume, 'Throne of Miscellania', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Throne of Miscellania', 100).kind).toBe('refuse');
        expect(resume.spent!(10)).toEqual([]);
        expect(resume.spent!(41)).toEqual([2472, 841, 1635]);
        expect(resume.spent!(93)).toEqual([2472, 841, 1635, 2351, 1511]);
        expect(resume.held!(51)).toEqual([3894]);
        expect(resume.held!(71)).toEqual([3896]);
        expect(resume.held!(81)).toEqual([3897, 3898]);
    });

    test('a stop after Derrik asks for no item that the nib or the pen took', () => {
        const misc = readFileSync(join(REPO_ROOT, DIR, 'scripts/derrik.rs2'), 'utf8') + readFileSync(join(REPO_ROOT, DIR, 'scripts/misc_quest.rs2'), 'utf8');
        expect(misc).toMatch(/inv_del\(inv, iron_bar, 1\);\s+inv_add\(inv, misc_giant_nib, 1\);/);
        expect(misc).toMatch(/inv_del\(inv, misc_giant_nib, 1\);\s+inv_setslot\(inv, last_useslot, misc_giant_pen, 1\);/);
        const spent = (stage: number, ...held: number[]) => {
            const r = resumeStart(QUEST_RESUME.misc!, '', stage, { here: { x: 2517, z: 3864, level: 0 }, held: id => Number(held.includes(id)), varp: () => 0 });
            return r.kind === 'resume' ? r.spent : r;
        };
        expect(spent(81)).toEqual([2472, 841, 1635]);
        expect(spent(81, 3897)).toEqual([2472, 841, 1635, 2351]);
        expect(spent(81, 3898)).toEqual([2472, 841, 1635, 2351, 1511]);
        expect(spent(71, 3897)).toEqual([2472, 841, 1635]);
        // The coin farm of the row banks the pen, so the bank pass counts the pack and the bank.
        const base = new Map([[2351, 1], [1511, 1], [995, 2700]]);
        const needs = (stage: number | undefined, ...owned: number[]) => [...miscNeeds(base, stage, id => Number(owned.includes(id))).keys()];
        expect(needs(81)).toEqual([2351, 1511, 995]);
        expect(needs(81, 3897)).toEqual([1511, 995]);
        expect(needs(81, 3898)).toEqual([995]);
        expect(needs(undefined, 3898)).toEqual([2351, 1511, 995]);
    });

    test('a stop inside the courting goes on at the first step that the server did not count', () => {
        const varbits = new Map<string, { varp: number; bit: number }>();
        const varps = { misc_varbit_1: 361, misc_varbit_3: 363 } as Record<string, number>;
        for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_misc.varbit'), 'utf8').matchAll(/\[(\w+)\]\s+basevar=(\w+)\s+startbit=(\d+)/g)) {
            if (varps[m[2]!]) varbits.set(m[1]!, { varp: varps[m[2]!]!, bit: Number(m[3]) });
        }
        const client = (affection: number, ...done: string[]) => (id: number) => [['misc_affection', affection], ...done.map(d => [d, 1] as const)]
            .reduce((v, [name, n]) => { const b = varbits.get(name as string)!; return b.varp === id ? v | ((n as number) << b.bit) : v; }, 0);
        const steps = (affection: number, ...done: string[]) => {
            const v = client(affection, ...done);
            return [...(['set1', 'flowers', 'dance', 'set2', 'bow', 'set3', 'kiss'] as const).filter(s => miscCourted(s, v)),
                ...(['answers1', 'answers2', 'answers3'] as const).flatMap(s => [0, 1, 2].filter(n => miscCourted(s, v, n)).map(n => `${s}.${n}`))];
        };
        expect(steps(0)).toEqual([]);
        expect(steps(12, 'misc_s1_give', 'misc_s1_d1')).toEqual(['set1', 'flowers', 'answers1.0']);
        expect(steps(22, 'misc_s2_give', 'misc_s2_d1')).toEqual(['set1', 'flowers', 'dance', 'set2', 'bow', 'answers1.0', 'answers1.1', 'answers1.2', 'answers2.0']);
        expect(steps(32, 'misc_s3_emote', 'misc_s3_d1').slice(-8)).toEqual(['kiss', 'answers1.0', 'answers1.1', 'answers1.2', 'answers2.0', 'answers2.1', 'answers2.2', 'answers3.0']);
        const at = (...a: Parameters<typeof client>) => ({ here: { x: 2506, z: 3865, level: 1 }, held: () => 0, varp: client(...a) });
        const spent = (...a: Parameters<typeof client>) => { const r = resumeStart(QUEST_RESUME.misc!, '', 10, at(...a)); return r.kind === 'resume' ? r.spent : r; };
        expect(spent(11, 'misc_s1_emote')).toEqual([]);
        expect(spent(11, 'misc_s1_give')).toEqual([2472]);
        expect(spent(21, 'misc_s2_give')).toEqual([2472, 841]);
        expect(spent(34)).toEqual([2472, 841]);
    });
});

test('Throne of Miscellania asks again for the anthem and the treaty that a death took', () => {
    const talks = (stage: number, ...ids: number[]) => Object.entries(miscPeaceTalks(stage, id => (ids.includes(id) ? 1 : 0))).filter(([, on]) => on).map(([k]) => k).join();
    expect([talks(41), talks(51), talks(51, 3894), talks(61), talks(61, 3894), talks(61, 3895), talks(71), talks(71, 3896), talks(81), talks(91)])
        .toEqual(['brand,ghrim,treaty', 'brand,ghrim,treaty', 'ghrim,treaty', 'brand,ghrim,treaty', 'ghrim,treaty', 'treaty', 'treaty', '', '', '']);
});
