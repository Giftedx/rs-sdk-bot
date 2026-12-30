import { describe, expect, test } from 'bun:test';
import { searchGaugeFountain } from '../src/quest/helpers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HAUNTED_COMPLETE, HAUNTED_PART, hauntedJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_haunted';

// The raw journal page (colour tags kept) that haunted_journal.rs2 builds for %haunted and the parts in the inventory:
// a small evaluator of its if / else-if / else blocks.
function serverPage(stage: number, parts: readonly string[] = []): string {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_haunted.constant'), 'utf8').matchAll(/^\^(haunted_\w+) = (\d+)$/gm)) constants.set(m[1]!, Number(m[2]));
    const cond = (c: string): boolean => {
        let m = c.match(/^%haunted = \^(\w+)$/);
        if (m) return stage === constants.get(m[1]!)!;
        if ((m = c.match(/^inv_total\(inv, (\w+)\) > 0$/))) return parts.includes(m[1]!);
        throw new Error(`unknown condition ${c}`);
    };
    const stack: { active: boolean; taken: boolean }[] = [];
    const active = () => stack.every(f => f.active);
    let text = '';
    for (const raw of readFileSync(join(REPO_ROOT, DIR, 'scripts/haunted_journal.rs2'), 'utf8').split(/\r?\n/)) {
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

describe('Ernest the Chicken resume', () => {
    test('reads the stage and the parts held from every server journal page', () => {
        expect(hauntedJournalStage(serverPage(0))).toBe(0);
        expect(hauntedJournalStage(serverPage(1))).toBe(1);
        expect(hauntedJournalStage(serverPage(1, ['oil_can', 'pressure_gauge']))).toBe(1);
        expect(hauntedJournalStage(serverPage(2))).toBe(2);
        expect(hauntedJournalStage(serverPage(2, ['pressure_gauge']))).toBe(2 + HAUNTED_PART.gauge);
        expect(hauntedJournalStage(serverPage(2, ['oil_can', 'rubber_tube']))).toBe(2 + HAUNTED_PART.oil + HAUNTED_PART.tube);
        // The page as the client gets it: the engine's line split (FontType.split) puts @bla@ after a @str@ that follows
        // a coloured line (hosted run 50348843276 read stage 2 with the oil and the tube held).
        expect(hauntedJournalStage(serverPage(2, ['oil_can', 'rubber_tube']).replace(/@str@/g, '@str@@bla@'))).toBe(2 + HAUNTED_PART.oil + HAUNTED_PART.tube);
        expect(hauntedJournalStage(serverPage(3))).toBe(HAUNTED_COMPLETE);
    });

    test('every started stage resumes; the gauge and tube tools go once the part is held', () => {
        const resume = QUEST_RESUME.haunted!;
        expect(questEntry('haunted', 'Ernest the Chicken', 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [1, 2, 2 + HAUNTED_PART.oil, 2 + HAUNTED_PART.gauge + HAUNTED_PART.tube]) {
            expect(resumeStart(resume, 'Ernest the Chicken', stage)).toMatchObject({ kind: 'resume', from: stage });
        }
        expect(resumeStart(resume, 'Ernest the Chicken', HAUNTED_COMPLETE).kind).toBe('refuse');
        expect(resume.spent!(1)).toEqual([]);
        expect(resume.spent!(2 + HAUNTED_PART.oil)).toEqual([]);
        expect(resume.spent!(2 + HAUNTED_PART.gauge)).toEqual([272, 273, 274]);
        expect(resume.spent!(2 + HAUNTED_PART.tube)).toEqual([952]);
        expect(resume.held!(1)).toEqual([277, 271, 276, 275, 274]);
    });
});

/** The fountain of Draynor Manor: a search shows two pages, and with dead fish the gauge comes after the second one. */
function fountain(fishDead: () => boolean) {
    let open = false, gauge = false;
    const said: string[] = [];
    const q = {
        has: (id: number) => id === 271 && gauge,
        dialogOpen: () => open,
        sawText: (re: RegExp) => said.some(t => re.test(t)),
        opLoc: async () => { open = true; },
        step: async (_label: string, act: () => Promise<unknown>, ok: () => boolean) => { await act(); return ok(); },
        converse: async (_pats: RegExp[], ok: () => boolean, max: number) => {
            const pages = fishDead() ? ['There seems to be a pressure gauge in here...', '... and a lot of dead fish.'] : ['There seems to be a pressure gauge in here...', "I can't get the gauge out, those piranhas bite!"];
            for (let i = 0; i < max && !ok(); i++) {
                const page = pages.shift();
                if (page) { said.push(page); open = false; if (ok()) return true; open = pages.length > 0; if (!open && fishDead()) gauge = true; }
            }
            return ok();
        },
    };
    return q;
}

test('the search after the poisoned food goes on to the gauge, also when an earlier search met live piranhas', async () => {
    let dead = false;
    const q = fountain(() => dead), loc = { id: 153, x: 3087, z: 3334 };
    await searchGaugeFountain(q, loc, 271, false);
    expect(q.has(271)).toBe(false);
    dead = true;
    await searchGaugeFountain(q, loc, 271, true);
    expect(q.has(271)).toBe(true);
});
