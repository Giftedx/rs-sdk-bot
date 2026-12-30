import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUEST_RESUME, questEntry, resumeStart, ROUTEQUEST_MET, routequestJournalStage } from '../src/quest/resume';
import { grottoRestock, grottoWork, POUCH_SPAWN, POUCH_WAIT_TICKS } from '../src/quest/prep-utils';
import { myrequeSickleNeeds } from '../src/quest/sweep-plan';
import { REPO_ROOT } from '../src/quest/types';

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_routequest';
const STAGES = [0, 5, 10, 15, 20, 25, 52, 55, 60, 65, 70, 80, 85, 90, 95, 97, 105];
const TITLE = 'In Search of the Myreque';

type Held = { pouch?: number; planks?: number; bits?: number; weapons?: boolean };

// The journal page that routequest_journal.rs2 builds for %routequest, the member bits and the items held: a small
// evaluator of its if / else-if / else blocks up to the first ~quest_journal call.
function serverPage(stage: number, held: Held = {}): string {
    const constants = new Map<string, number>([['routequest_complete', 105], ['druidspirit_complete', 110]]);
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_routequest.constant'), 'utf8').matchAll(/^\^(\w+) = (\d+)$/gm)) constants.set(m[1]!, Number(m[2]));
    const value = (v: string) => (v.startsWith('^') ? constants.get(v.slice(1))! : Number(v));
    const test = (n: number, op: string, v: number) => (op === '=' ? n === v : op === '>' ? n > v : op === '>=' ? n >= v : n < v);
    const weapons = held.weapons ?? true;
    const local: Record<string, number> = { longswords: weapons ? 1 : 0, swords: weapons ? 2 : 0, daggers: weapons ? 1 : 0, maces: weapons ? 1 : 0, warhammers: weapons ? 1 : 0 };
    const bits = held.bits ?? 0;
    const atom = (a: string): boolean => {
        let m = a.match(/^%routequest (=|>=|<) (\^\w+|\d+)$/);
        if (m) return test(stage, m[1]!, value(m[2]!));
        if (/^%druidspirit < \^druidspirit_complete$/.test(a)) return false;
        if ((m = a.match(/^\$(\w+) (=|>) (\d+)$/))) return test(local[m[1]!]!, m[2]!, Number(m[3]));
        if ((m = a.match(/^inv_total\(inv, (druid_pouch|woodplank)\) < (\d+)$/))) return (m[1] === 'druid_pouch' ? held.pouch ?? 6 : held.planks ?? 0) < Number(m[2]);
        if ((m = a.match(/^testbit\(%routequest_myreque_bits, \^(\w+)\) = 1$/))) return (bits & (1 << constants.get(m[1]!)!)) !== 0;
        if (/^bitcount\(%routequest_myreque_bits\) >= 5$/.test(a)) return (bits & 31) === 31;
        throw new Error(`unknown condition ${a}`);
    };
    const cond = (c: string) => c.split(/ \| /).some(or => or.split(/ & /).every(atom));
    const stack: { active: boolean; taken: boolean }[] = [];
    const active = () => stack.every(f => f.active);
    let text = '';
    for (const raw of readFileSync(join(REPO_ROOT, DIR, 'scripts/routequest_journal.rs2'), 'utf8').split(/\r?\n/)) {
        const line = raw.replace(/\/\/.*$/, '').trim();
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^\} else if ?\((.*)\) ?\{$/))) {
            const top = stack.at(-1)!;
            top.active = !top.taken && cond(m[1]!);
            top.taken ||= top.active;
        } else if (line === '} else {' || line === '} else  {') {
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

describe('In Search of the Myreque resume', () => {
    test('reads every stage from its server journal page', () => {
        for (const stage of STAGES) expect(routequestJournalStage(serverPage(stage))).toBe(stage);
        // The stranger's talk (100) shows the 97 page; the five members met show as 66.
        expect(routequestJournalStage(serverPage(100))).toBe(97);
        expect(routequestJournalStage(serverPage(65, { bits: 31 }))).toBe(ROUTEQUEST_MET);
        expect(routequestJournalStage(serverPage(65, { bits: 3 }))).toBe(65);
        for (const held of [{ pouch: 0 }, { pouch: 6, planks: 0 }, { pouch: 6, planks: 6 }]) expect(routequestJournalStage(serverPage(15, held))).toBe(15);
        expect(routequestJournalStage(serverPage(5, { weapons: false }))).toBe(5);
    });

    test('every started stage resumes; the kit parts go once their step is done', () => {
        const resume = QUEST_RESUME.routequest!;
        expect(questEntry('routequest', TITLE, 'started')).toEqual({ kind: 'resume', resume });
        for (const stage of [...STAGES.slice(1, -1), ROUTEQUEST_MET]) expect(resumeStart(resume, TITLE, stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, TITLE, 105).kind).toBe('refuse');
        expect(resume.spent!(15)).toEqual([]);
        expect(resume.spent!(25)).toEqual([2963]);
        expect(resume.spent!(55)).toEqual([2963, 960, 1539, 2347]);
        expect(resume.spent!(85)).toEqual([2963, 960, 1539, 2347, 1295, 1281, 1207, 1424, 1339]);
    });
});

test('the sweep takes a silver sickle for the grotto when the blessed one is gone', () => {
    const base = new Map([[2963, 1], [960, 6]]), silver = [{ id: 2961, count: 1 }], blessed = [{ id: 2963, count: 1 }];
    expect([...myrequeSickleNeeds(base, [], silver)]).toEqual([[960, 6], [2961, 1]]);
    expect([...myrequeSickleNeeds(base, silver, [])]).toEqual([[960, 6], [2961, 1]]);
    expect(myrequeSickleNeeds(base, blessed, silver)).toEqual(base);
    expect(myrequeSickleNeeds(base, [], blessed)).toEqual(base);
    // With neither, the sweep names the blessed sickle as missing. From stage 20 the quest needs none.
    expect(myrequeSickleNeeds(base, [], [])).toEqual(base);
    expect(myrequeSickleNeeds(new Map([[960, 3]]), [], silver)).toEqual(new Map([[960, 3]]));
});

test('the empty druid pouch lies in the grotto on both levels, and the quest takes it there', () => {
    const map = readFileSync(join(REPO_ROOT, 'vendor/rs-sdk/server/content/maps/m53_152.jm2'), 'utf8').split('==== OBJ ====')[1]!;
    const spawns = [...map.matchAll(/^(\d) (\d+) (\d+): 2957 1$/gm)].map(m => ({ level: Number(m[1]), x: 53 * 64 + Number(m[2]), z: 152 * 64 + Number(m[3]) }));
    expect(spawns).toEqual([0, 1].map(level => ({ level, ...POUCH_SPAWN })));
    expect(grottoWork({ blessed: false, silver: true, pouch: true })).toEqual({ bless: true, pouch: false });
    expect(grottoWork({ blessed: true, silver: false, pouch: false })).toEqual({ bless: false, pouch: true });
    expect(grottoWork({ blessed: false, silver: true, pouch: false })).toEqual({ bless: true, pouch: true });
    expect(grottoWork({ blessed: true, silver: true, pouch: true })).toBeNull();
});

test('the grotto gives a lost kit again, also when another player took the pouch a moment ago', async () => {
    const grotto = (kit: number[], pouchAt: number) => {
        const pack = new Set(kit), log: string[] = [];
        let tick = 0;
        const q = {
            has: (id: number) => pack.has(id), dialogOpen: () => false, converse: async () => true,
            st: () => ({ groundItems: tick >= pouchAt ? [{ id: 2957, ...POUCH_SPAWN }] : [] }),
            waitTicks: async (n: number) => { tick += n; },
            useOnLoc: () => { pack.delete(2961); pack.add(2963); },
            s: { direct: async (a: { type: string; itemId: number }) => { pack.add(a.itemId); } },
            step: async (label: string, act: () => unknown, done: () => boolean, _ticks: number, tries: number) => {
                for (let i = 0; i < tries && !done(); i++) await act();
                if (!done()) throw Error(label);
                log.push(label);
            },
        };
        return { q, log, pack, ticks: () => tick };
    };
    const lost = grotto([2961], 100);
    expect(await grottoRestock(lost.q, { id: 3520 })).toEqual({ bless: true, pouch: true });
    expect(lost.log).toEqual(['bless the sickle', 'take the druid pouch']);
    expect([[...lost.pack].sort(), lost.ticks()]).toEqual([[2957, 2963], 100]);
    const whole = grotto([2963, 2958], 0);
    expect(await grottoRestock(whole.q, { id: 3520 })).toBeNull();
    expect(whole.log).toEqual([]);
    // The respawn of the server: 100 ticks for an object that names no rate, fewer with more players.
    const engine = join(REPO_ROOT, 'vendor/rs-sdk/server');
    expect(readFileSync(join(engine, 'engine/src/cache/config/ObjType.ts'), 'utf8')).toMatch(/respawnrate = 100;/);
    expect(readFileSync(join(engine, 'content/scripts/quests/quest_druidspirit/configs/quest_druidspirit.obj'), 'utf8').split('[druid_pouch]')[0]).not.toMatch(/respawnrate/);
    expect(POUCH_WAIT_TICKS).toBeGreaterThan(100);
});
