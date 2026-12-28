import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    junglepotionInPlace, junglepotionJournalStage, QUEST_RESUME, questEntry, resumeStart, SHILO_STAGE, shiloHeld, shiloInPlace,
    shiloJournalStage, shiloPlace, shiloSpent,
} from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const SCRIPTS = 'vendor/rs-sdk/server/content/scripts';
type Page = { varp: number; bits?: readonly string[]; held?: readonly string[]; bones?: number };

// The journal page that a <quest>_journal.rs2 builds for a quest varp, the named map bits, the items held and the bones in
// the tomb door: a small evaluator of its if / else if / else blocks, up to a return.
function serverPage(quest: 'junglepotion' | 'zombiequeen', page: Page): string {
    const dir = `${SCRIPTS}/quests/quest_${quest}`;
    const named = new Map<string, number>();
    for (const file of [`${dir}/configs/quest_${quest}.constant`, `${SCRIPTS}/general/configs/quest.constant`]) {
        for (const m of readFileSync(join(REPO_ROOT, file), 'utf8').matchAll(/^\^(\w+) = (\d+)$/gm)) named.set(m[1]!, Number(m[2]));
    }
    const value = (term: string): number => {
        const item = term.match(/^inv_total\((?:inv|worn), (\w+)\)$/);
        if (item) return page.held?.includes(item[1]!) ? 1 : 0;
        if (term === `%${quest}`) return page.varp;
        if (term === '$bones') return page.bones ?? 0;
        const n = /^\d+$/.test(term) ? Number(term) : named.get(term.replace('^', ''));
        if (n === undefined) throw new Error(`unknown term ${term}`);
        return n;
    };
    const atom = (c: string): boolean => {
        const bit = c.match(/^testbit\(%\w+, \^(\w+)\) = \^(true|false)$/);
        if (bit) return (page.bits?.includes(bit[1]!) ?? false) === (bit[2] === 'true');
        const m = c.match(/^(.+) (=|>=|<=|<|>) (.+)$/);
        if (!m) throw new Error(`unknown condition ${c}`);
        const a = value(m[1]!), b = value(m[3]!);
        return m[2] === '=' ? a === b : m[2] === '>=' ? a >= b : m[2] === '<=' ? a <= b : m[2] === '<' ? a < b : a > b;
    };
    const cond = (c: string): boolean => {
        const parts = c.split(/ [|&] /).map(p => p.replace(/^\((.*)\)$/, '$1'));
        return c.includes(' | ') ? parts.some(atom) : parts.every(atom);
    };
    const stack: { active: boolean; taken: boolean }[] = [];
    let text = '';
    for (const raw of readFileSync(join(REPO_ROOT, dir, `scripts/${quest}_journal.rs2`), 'utf8').split(/\r?\n/)) {
        const line = raw.replace(/\s*\/\/.*$/, '').trim();
        const active = stack.every(f => f.active);
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^\} else if \((.*)\) \{$/))) {
            const top = stack.at(-1)!, ok = !top.taken && cond(m[1]!);
            top.active = ok;
            top.taken ||= ok;
        } else if (line === '} else {') {
            const top = stack.at(-1)!;
            top.active = !top.taken;
            top.taken = true;
        } else if ((m = line.match(/^if \((.*)\) \{$/))) {
            const ok = active && cond(m[1]!);
            stack.push({ active: ok, taken: ok });
        } else if (line === '}') {
            stack.pop();
        } else if (active && line === 'return;') {
            break;
        } else if (active && (m = line.match(/^\$\w+ = "([^"]*)";/))) {
            text = m[1]!;
        } else if (active && (m = line.match(/^\$\w+ = append\(\$\w+, "([^"]*)"\);/))) {
            text += m[1]!;
        }
    }
    return text;
}

const pack = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const TRUFITUS = { x: 2809, z: 3086, level: 0 }, MOUND = { x: 2922, z: 2998, level: 0 };
const SHILO_BANK = { x: 2852, z: 2955, level: 0 }, CAMELOT = { x: 2760, z: 3478, level: 0 };

describe('Jungle Potion resume', () => {
    const herbs: [found: number, unid: string, clean: string][] = [
        [2, 'unidentified_snake_weed', 'snake_weed'], [4, 'unidentified_ardrigal', 'ardrigal'], [6, 'unidentified_sito_foil', 'sito_foil'],
        [8, 'unidentified_volencia_moss', 'volencia_moss'], [10, 'unidentified_rogues_purse', 'rogues_purse'],
    ];

    test('the journal names the herb to pick or to give', () => {
        const stage = (varp: number, ...held: string[]) => junglepotionJournalStage(serverPage('junglepotion', { varp, held }));
        expect(stage(0)).toBe(0);
        for (const [found, unid, clean] of herbs) {
            expect(stage(found - 1)).toBe(found - 1);
            // A picked herb that is lost is picked again, and an unidentified one shows as not picked.
            expect(stage(found)).toBe(found - 1);
            expect(stage(found, unid)).toBe(found - 1);
            expect(stage(found, clean)).toBe(found);
        }
        expect([stage(11), stage(12), stage(13)]).toEqual([11, 12, 12]);
        expect(junglepotionJournalStage('Jungle Potion')).toBeUndefined();
    });

    test('it goes on where it stands on Karamja and in the jogre cave, and stages again from any other place', () => {
        const resume = QUEST_RESUME.junglepotion!;
        expect(questEntry('junglepotion', 'Jungle Potion', 'started')).toEqual({ kind: 'resume', resume });
        for (const here of [TRUFITUS, MOUND, { x: 2869, z: 9518, level: 0 }]) expect(junglepotionInPlace(3, here)).toBe(3);
        for (const here of [SHILO_BANK, CAMELOT, { x: 2809, z: 3086, level: 1 }]) expect(junglepotionInPlace(3, here)).toBeUndefined();
        expect(resumeStart(resume, 'Jungle Potion', 9, { here: TRUFITUS, held: pack() })).toEqual({ kind: 'resume', from: 9, spent: [], held: [], extra: [], inPlace: true });
        expect(resumeStart(resume, 'Jungle Potion', 9, { here: CAMELOT, held: pack() })).toEqual({ kind: 'resume', from: 9, spent: [], held: [1533, 1534], extra: [] });
        expect(resumeStart(resume, 'Jungle Potion', 4, { here: CAMELOT, held: pack() })).toMatchObject({ from: 4, held: [1527, 1528] });
        expect(resumeStart(resume, 'Jungle Potion', 12)).toMatchObject({ kind: 'refuse' });
    });
});

describe('Shilo Village resume', () => {
    const S = SHILO_STAGE;
    const [SPADE, CANDLE, ROPE, CHISEL, WIRE, BONES] = [952, 33, 954, 1755, 1794, 526] as const;
    const [REMAINS, SHARD, KEY, POMMEL, IVORY, BEADS, CORPSE] = [610, 604, 605, 623, 618, 616, 609] as const;
    const KIT = [SPADE, CANDLE, ROPE, CHISEL, WIRE, BONES, BONES, BONES];

    test('reads every server journal page', () => {
        const stage = (page: Page) => shiloJournalStage(serverPage('zombiequeen', page));
        const dolmen = ['zq_used_dolmen_paper'], tattered = 'zq_read_tattered_scroll', crumpled = 'zq_read_crumpled_scroll';
        expect([0, 1, 2, 3, 4, 5, 6].map(varp => stage({ varp }))).toEqual([0, S.started, S.started, S.searchedMound, S.dugMound, S.litMound, S.ropedMound]);
        for (const varp of [7, 8, 9]) {
            expect(stage({ varp })).toBe(S.cave);
            expect(stage({ varp, held: ['zqberviriusscroll', 'zqrashiliyiascroll', 'zqzadimusbones'] })).toBe(S.cave);
            expect(stage({ varp, bits: [tattered] })).toBe(S.cave + 1);
            expect(stage({ varp, bits: [crumpled], held: ['zqboneshard'] })).toBe(S.cave + 2);
            expect(stage({ varp, bits: [tattered, crumpled] })).toBe(S.cave + 3);
        }
        expect(stage({ varp: 9, bits: dolmen })).toBe(S.dolmen);
        expect(stage({ varp: 9, bits: [...dolmen, 'zq_found_door'] })).toBe(S.doorFound);
        const late = [...dolmen, 'zq_found_door'];
        expect(stage({ varp: 10, bits: late })).toBe(S.tombOpen);
        expect(stage({ varp: 10, bits: late, held: ['zqdeadbeads'] })).toBe(S.tombOpen);
        for (const bones of [0, 1, 2]) expect(stage({ varp: 11, bits: late, bones })).toBe(S.tombOpen);
        const forms = ['zq_defeated_nazastarool1', 'zq_defeated_nazastarool2', 'zq_defeated_nazastarool3'];
        for (let n = 0; n <= 3; n++) expect(stage({ varp: 12, bits: [...late, ...forms.slice(0, n)] })).toBe(S.tombDoor);
        expect(stage({ varp: 14, bits: [...late, ...forms], held: ['zqcorpse'] })).toBe(S.remains);
        // Lost remains come from the dolmen again.
        expect(stage({ varp: 14, bits: [...late, ...forms] })).toBe(S.tombDoor);
        expect(stage({ varp: 15 })).toBe(S.complete);
        expect(shiloJournalStage('Shilo Village')).toBeUndefined();
    });

    test('the three closed places', () => {
        expect(shiloPlace({ x: 2898, z: 9401, level: 0 })).toBe('ahzarhoon');
        expect(shiloPlace({ x: 2934, z: 9320, level: 0 })).toBe('ahzarhoon');
        expect(shiloPlace({ x: 2760, z: 9389, level: 0 })).toBe('bervirius');
        expect(shiloPlace({ x: 2892, z: 9487, level: 0 })).toBe('rashiliyia');
        for (const here of [MOUND, { x: 2869, z: 9517, level: 0 }, { x: 2898, z: 9401, level: 1 }]) expect(shiloPlace(here)).toBeUndefined();
    });

    test('from a closed place the script goes on with any pack: no walk leaves it', () => {
        for (const here of [{ x: 2898, z: 9401, level: 0 }, { x: 2760, z: 9389, level: 0 }, { x: 2892, z: 9487, level: 0 }]) {
            for (const stage of [S.cave, S.dolmen, S.tombOpen, S.remains]) expect(shiloInPlace(stage, here, pack())).toBe(stage);
        }
    });

    test('on Karamja it goes on with what the rest of the quest takes, else the bank pass comes first', () => {
        const ok = (stage: number, ...ids: number[]) => shiloInPlace(stage, MOUND, pack(...ids)) === stage;
        const B3 = [BONES, BONES, BONES];
        expect(ok(S.started, ...KIT)).toBe(true);
        for (const missing of new Set(KIT)) expect(ok(S.started, ...KIT.filter(id => id !== missing))).toBe(false);
        expect(ok(S.dugMound, CANDLE, ROPE, CHISEL, WIRE, ...B3)).toBe(true);
        expect(ok(S.dugMound, ROPE, CHISEL, WIRE, ...B3)).toBe(false);
        expect(ok(S.litMound, ROPE, CHISEL, WIRE, ...B3)).toBe(true);
        expect(ok(S.ropedMound, CHISEL, WIRE, ...B3)).toBe(true);
        expect(ok(S.cave + 3, REMAINS, CHISEL, WIRE, ...B3)).toBe(true);
        expect(ok(S.cave + 3, REMAINS, CHISEL, WIRE, BONES, BONES)).toBe(false);
        expect(ok(S.dolmen, BEADS, SHARD, CHISEL, ...B3)).toBe(true);
        expect(ok(S.dolmen, BEADS, SHARD, ...B3)).toBe(false);
        expect(ok(S.dolmen, IVORY, WIRE, SHARD, CHISEL, ...B3)).toBe(true);
        expect(ok(S.dolmen, POMMEL, WIRE, SHARD, CHISEL, ...B3)).toBe(true);
        // The dolmen and the gallows give nothing again while the bank holds the pommel or the remains.
        expect(ok(S.dolmen, WIRE, SHARD, CHISEL, ...B3)).toBe(false);
        expect(ok(S.dolmen, BEADS, CHISEL, ...B3)).toBe(false);
        expect(ok(S.doorFound, BEADS, KEY, ...B3)).toBe(true);
        expect(ok(S.tombOpen, BEADS, ...B3)).toBe(true);
        expect(ok(S.tombOpen, ...B3)).toBe(false);
        expect(ok(S.tombDoor, BEADS)).toBe(true);
        expect(ok(S.remains, CORPSE)).toBe(true);
        expect(ok(S.remains)).toBe(false);
        expect(ok(S.started, SPADE, 594, ROPE, WIRE, CHISEL, ...B3)).toBe(true);
        for (const here of [SHILO_BANK, CAMELOT]) expect(shiloInPlace(S.started, here, pack(...KIT))).toBeUndefined();
    });

    test('a bank pass leaves out what the quest took and fetches the quest items', () => {
        const resume = QUEST_RESUME.zombiequeen!;
        expect(questEntry('zombiequeen', 'Shilo Village', 'started')).toEqual({ kind: 'resume', resume });
        const spent = (stage: number, ...ids: number[]) => [...shiloSpent(stage, pack(...ids))].sort((a, b) => a - b);
        expect(spent(S.started)).toEqual([]);
        expect(spent(S.searchedMound)).toEqual([]);
        expect(spent(S.dugMound)).toEqual([SPADE]);
        const LIGHTS = [32, CANDLE, 594];
        const sorted = (...ids: number[]) => ids.sort((a, b) => a - b);
        expect(spent(S.litMound)).toEqual(sorted(...LIGHTS, SPADE));
        expect(spent(S.ropedMound)).toEqual(sorted(...LIGHTS, SPADE, ROPE));
        expect(spent(S.dolmen, BEADS, SHARD)).toEqual(sorted(...LIGHTS, SPADE, ROPE, WIRE));
        expect(spent(S.doorFound, BEADS, KEY)).toEqual(sorted(...LIGHTS, SPADE, ROPE, CHISEL, WIRE));
        // Without the beads in the pack the chisel and the wire stay on the list: the beads can lie in the bank or be lost.
        expect(spent(S.doorFound, KEY)).toEqual(sorted(...LIGHTS, SPADE, ROPE));
        expect(spent(S.tombOpen, BEADS)).toEqual(sorted(...LIGHTS, SPADE, ROPE, CHISEL, WIRE));
        expect(spent(S.tombDoor, BEADS)).toEqual(sorted(...LIGHTS, BONES, SPADE, ROPE, CHISEL, WIRE));
        expect(spent(S.remains, CORPSE)).toEqual(sorted(...LIGHTS, BONES, SPADE, ROPE, CHISEL, WIRE));
        expect(shiloHeld(S.started)).toEqual([]);
        expect(shiloHeld(S.cave + 3)).toEqual([607, 608, REMAINS, SHARD, KEY, POMMEL, IVORY, BEADS]);
        expect(shiloHeld(S.tombOpen)).toEqual([KEY, BEADS]);
        // Remains in the bank read as not found: the bank pass brings them, or the dolmen finds nothing new.
        expect(shiloHeld(S.tombDoor)).toEqual([KEY, BEADS, CORPSE]);
        expect(shiloHeld(S.remains)).toEqual([KEY, CORPSE]);
        expect(resumeStart(resume, 'Shilo Village', S.dolmen, { here: CAMELOT, held: pack(BEADS, SHARD) })).toMatchObject({ kind: 'resume', from: S.dolmen, extra: [] });
        expect(resumeStart(resume, 'Shilo Village', S.complete)).toMatchObject({ kind: 'refuse' });
    });
});
