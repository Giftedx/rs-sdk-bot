import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bankedStage } from '../src/quest/resume';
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

    test('a cooked chompy, a bow or the arrows that a death took come again', () => {
        const { spent, held, extra } = QUEST_RESUME.chompybird!, has = (...ids: number[]) => (id: number) => (ids.includes(id) ? (id === 2866 ? 4 : 1) : 0);
        // The hunt, the seasonings and the roast. With an ogre arrow left, no new arrows.
        expect([spent!(60, has()), spent!(60, has(2866)), spent!(60, has(2882)).length]).toEqual([[], [2862, 2859, 1351, 314], 13]);
        expect([spent!(50, has()), spent!(50, has(2866))]).toEqual([[], [2862, 2859, 1351, 314]]);
        expect([held!(60, has()), held!(60, has(2882))]).toEqual([[2882, 2871, 2872, 2873, 2874, 2883, 2876], [2882]]);
        // A death can leave one arrow of the stack. Fewer than the four that the hunt makes at a time ask for the kit, at 15 too.
        const arrows = (n: number, ...ids: number[]) => (id: number) => (id === 2866 ? n : Number(ids.includes(id)));
        for (const stage of [15, 40, 50]) expect([spent!(stage, arrows(1)), spent!(stage, arrows(3)), spent!(stage, arrows(4))]).toEqual([[], [], [2862, 2859, 1351, 314]]);
        expect(spent!(50, arrows(1, 2876))).toEqual([2862, 2859, 1351, 314]);
        // Rantz sells another bow.
        expect([extra!(50, has()), extra!(50, has(2883)), extra!(60, has(2882)), extra!(40, has())]).toEqual([[{ id: 995, count: 550 }], [], [], []]);
    });
    test('in the Feldip Hills with the kit of the stages left, the script goes on without a bank pass', () => {
        const resume = QUEST_RESUME.chompybird!;
        const start = (stage: number, here: { x: number; z: number }, pack: Record<number, number>) =>
            resumeStart(resume, 'Big Chompy Bird Hunting', stage, { here: { level: 0, ...here }, held: (id) => pack[id] ?? 0 });
        const season = { 1957: 1, 2128: 1, 1982: 1 };
        const tools = { 946: 1, 1755: 1, 1351: 1, 314: 58, 2865: 12, ...season };
        // The stop at 75% of qp-mid-skilling: 12 headless arrows made, 58 feathers left, beside the wolves.
        expect(start(5, { x: 2622, z: 2965 }, tools)).toMatchObject({ kind: 'resume', from: 5, inPlace: true });
        // Too few feathers for the nine arrows of Rantz and the hunt.
        expect(start(5, { x: 2622, z: 2965 }, { ...tools, 314: 8, 2865: 3 })).not.toHaveProperty('inPlace');
        expect(start(5, { x: 2622, z: 2965 }, { ...tools, 1351: 0 })).not.toHaveProperty('inPlace');
        // After Rantz took his six, the arrows left or the kit for new ones, on the grass and in his cave.
        expect(start(15, { x: 2637, z: 9397 }, { 2866: 6, ...season })).toMatchObject({ from: 15, inPlace: true });
        expect(start(40, { x: 2634, z: 2968 }, { ...tools, 2871: 1 })).toMatchObject({ from: 40, inPlace: true });
        expect(start(40, { x: 2634, z: 2968 }, { ...tools, 2873: 1 })).toMatchObject({ from: 40, inPlace: true });
        // One arrow and nothing to make more: the bank pass brings the kit.
        expect(start(15, { x: 2637, z: 9397 }, { 2866: 1, ...season })).not.toHaveProperty('inPlace');
        // The bank holds the bellows or the bow: the chest gives no second bellows, and Rantz sells a second bow only for coins.
        expect(start(40, { x: 2634, z: 2968 }, tools)).not.toHaveProperty('inPlace');
        expect(start(50, { x: 2634, z: 2968 }, { ...tools, 2871: 1 })).not.toHaveProperty('inPlace');
        expect(start(50, { x: 2634, z: 2968 }, { ...tools, 2871: 1, 2883: 1 })).toMatchObject({ from: 50, inPlace: true });
        expect(start(55, { x: 2632, z: 2982 }, { 2866: 50, ...season })).not.toHaveProperty('inPlace');
        expect(start(40, { x: 2634, z: 2968 }, { ...season })).not.toHaveProperty('inPlace');
        // The raw chompy needs the three seasonings, the cooked one needs nothing.
        expect(start(50, { x: 2630, z: 2981 }, { 2876: 1, ...season })).toMatchObject({ from: 50, inPlace: true });
        expect(start(55, { x: 2630, z: 2981 }, { 2876: 1, 1957: 1, 2128: 1 })).not.toHaveProperty('inPlace');
        expect(start(60, { x: 2630, z: 2989 }, { 2882: 1 })).toMatchObject({ from: 60, inPlace: true });
        expect(start(5, { x: 2613, z: 3092 }, tools)).not.toHaveProperty('inPlace');
    });
});

test('a banked chompy, bow or arrow asks for no new one, and the bank pass takes it', () => {
    const { spent } = QUEST_RESUME.chompybird!, none = () => 0;
    const banked = (stage: number, ...ids: number[]) => bankedStage(QUEST_RESUME.chompybird!, stage, none, ids.map(id => ({ id, count: id === 2866 ? 4 : 1 })));
    expect(banked(60, 2882)).toMatchObject({ spent: spent!(60, id => Number(id === 2882)), extra: [] });
    expect([banked(50, 2866).spent, banked(50, 995).spent]).toEqual([[2862, 2859, 1351, 314], []]);
    expect([banked(50, 2883).extra, banked(50, 995).extra]).toEqual([[], [{ id: 995, count: 550 }]]);
    expect([banked(60, 2882).held.includes(2882), banked(50, 2866).held.includes(2866), banked(50, 2883).held.includes(2883)]).toEqual([true, true, true]);
});
