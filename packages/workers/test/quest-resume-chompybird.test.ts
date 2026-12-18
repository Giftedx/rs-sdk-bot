import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chompybirdJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const SCRIPTS = 'vendor/rs-sdk/server/content/scripts';
const DIR = `${SCRIPTS}/quests/quest_chompybird`;

function constants(): Map<string, number> {
    const out = new Map<string, number>();
    for (const file of [`${DIR}/configs/quest_chompybird.constant`, `${SCRIPTS}/general/configs/quest.constant`]) {
        for (const m of readFileSync(join(REPO_ROOT, file), 'utf8').matchAll(/^\^(chompybird_\w+) = (\d+)$/gm)) out.set(m[1]!, Number(m[2]));
    }
    return out;
}

// The journal page that chompybird_journal.rs2 builds at a %chompybird stage with some items held: a small evaluator of
// its if / else if / else blocks over %chompybird, inv_total and stat_base (every skill 99 here), up to a return.
function serverPage(stage: number, held: readonly string[] = []): string {
    const named = constants();
    const atom = (c: string): boolean => {
        let m = c.match(/^%chompybird (=|>=|<|>) \^(\w+)$/);
        if (m) {
            const v = named.get(m[2]!)!;
            return m[1] === '=' ? stage === v : m[1] === '>=' ? stage >= v : m[1] === '<' ? stage < v : stage > v;
        }
        if ((m = c.match(/^inv_total\(inv, (\w+)\) > 0$/))) return held.includes(m[1]!);
        if (/^stat_base\(\w+\) >= \d+$/.test(c)) return true;
        throw new Error(`unknown condition ${c}`);
    };
    const cond = (c: string): boolean => c.includes(' | ') ? c.split(' | ').some(atom) : c.split(' & ').every(atom);
    const stack: { active: boolean; taken: boolean }[] = [];
    const active = () => stack.every(f => f.active);
    let text = '';
    for (const line of readFileSync(join(REPO_ROOT, DIR, 'scripts/chompybird_journal.rs2'), 'utf8').split(/\r?\n/).map(l => l.trim())) {
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^\} else if \((.*)\) \{$/))) {
            const top = stack.at(-1)!;
            const ok = !top.taken && cond(m[1]!);
            top.active = ok;
            top.taken ||= ok;
        } else if (line === '} else {') {
            const top = stack.at(-1)!;
            top.active = !top.taken;
            top.taken = true;
        } else if ((m = line.match(/^if \((.*)\) \{$/))) {
            const ok = cond(m[1]!);
            stack.push({ active: ok, taken: ok });
        } else if (line === '}') {
            stack.pop();
        } else if (active() && line === 'return;') {
            break;
        } else if (active() && (m = line.match(/^\$text = "([^"]*)";/))) {
            text = m[1]!;
        } else if (active() && (m = line.match(/^\$text = append\(\$text, "([^"]*)"\);/))) {
            text += m[1]!;
        }
    }
    return text;
}

describe('Big Chompy Bird Hunting resume', () => {
    test('reads every server journal stage', () => {
        const cases: [number, readonly string[], number][] = [
            [0, [], 0], [5, [], 5], [10, [], 10], [15, [], 15], [20, [], 15], [25, [], 25], [30, [], 30], [35, [], 30],
            [40, [], 40], [45, [], 40], [45, ['ogre_bow'], 40], [50, [], 50], [50, ['raw_chompy'], 50], [55, [], 55],
            [60, [], 60], [65, [], 65],
        ];
        for (const [stage, held, read] of cases) expect(chompybirdJournalStage(serverPage(stage, held))).toBe(read);
    });

    test('every started stage resumes with the quest items of that stage', () => {
        const resume = QUEST_RESUME.chompybird!;
        expect(questEntry('chompybird', 'Big Chompy Bird Hunting', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [5, 10, 15, 25, 30, 40, 50, 55, 60]) expect(resumeStart(resume, 'Big Chompy Bird Hunting', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'Big Chompy Bird Hunting', 65).kind).toBe('refuse');
        expect(resume.spent!(5)).toEqual([]);
        expect(resume.spent!(15)).toEqual([2862, 2859, 1351, 314]);
        expect(resume.spent!(60)).toHaveLength(13);
        expect(resume.held!(10)).toEqual([]);
        expect(resume.held!(25)).toEqual([2871, 2872, 2873, 2874]);
        expect(resume.held!(55)).toEqual([2871, 2872, 2873, 2874, 2883, 2876]);
        expect(resume.held!(60)).toEqual([2882]);
    });
});
