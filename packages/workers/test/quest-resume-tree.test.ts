import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUEST_RESUME, questEntry, resumeStart, TREE_ELKOY_START, TREE_MONTAI_START, treeJournalStage, treePlace } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';

const CONTENT = 'vendor/rs-sdk/server/content/scripts';
const NAME = 'Tree Gnome Village';
const LOGS = 1511, ORB = 587, ORBS = 588;

// The journal page of each stage: the branches of tree_journal.rs2 that hold for that %treequest.
function serverPages(): Map<number, string> {
    const stages = new Map<string, number>();
    for (const file of ['quests/quest_tree/configs/quest_tree.constant', 'general/configs/quest.constant']) {
        for (const m of readFileSync(join(REPO_ROOT, CONTENT, file), 'utf8').matchAll(/^\^(tree_\w+)\s*=\s*(\d+)/gm)) stages.set(m[1]!, Number(m[2]));
    }
    const lines = readFileSync(join(REPO_ROOT, CONTENT, 'quests/quest_tree/scripts/tree_journal.rs2'), 'utf8').split(/\r?\n/);
    const pages = new Map<number, string>();
    for (let stage = 0; stage <= 9; stage++) {
        let page = '', open = true;
        for (const line of lines) {
            const head = line.match(/if\s*\(%treequest (=|>) \^(\w+)\)/);
            if (head) open = head[1] === '=' ? stage === stages.get(head[2]!) : stage > stages.get(head[2]!)!;
            else if (/^\}/.test(line)) open = true;
            else if (open) {
                if (/^\s*return;/.test(line)) break;
                page += line.match(/\$text = (?:\s*append\(\$text, )?"([^"]*)"/)?.[1] ?? '';
            }
        }
        pages.set(stage, page);
    }
    return pages;
}

describe('Tree Gnome Village resume', () => {
    test('reads every server journal stage', () => {
        for (const [stage, page] of serverPages()) expect([stage, treeJournalStage(page)]).toEqual([stage, stage === 0 ? undefined : stage]);
    });

    test('every started stage resumes from its start tile, with the orb that the quest gave', () => {
        const resume = QUEST_RESUME.tree!, none = () => 0;
        const start = (stage: number, held: (id: number) => number) => resume.start!(stage, held);
        expect(questEntry('tree', NAME, 'started')).toEqual({ kind: 'resume', resume });
        for (let stage = 1; stage < 9; stage++) {
            expect(resumeStart(resume, NAME, stage)).toMatchObject({
                kind: 'resume', from: stage, spent: stage >= 3 ? [LOGS] : [], held: stage === 6 ? [ORB] : stage === 8 ? [ORBS] : [],
            });
            // Montai's camp for the wood, the trackers, the stronghold and the warlord, also for an orb that is lost.
            expect(start(stage, none)).toEqual(TREE_MONTAI_START);
        }
        expect(start(6, id => Number(id === ORB))).toEqual(TREE_ELKOY_START);
        expect(start(8, id => Number(id === ORBS))).toEqual(TREE_ELKOY_START);
        expect(resumeStart(resume, NAME, 9).kind).toBe('refuse');
    });

    test('the quest goes on where the account stands on its ground', () => {
        const resume = QUEST_RESUME.tree!, none = () => 0, logs = (id: number) => (id === LOGS ? 6 : 0);
        const loft = { x: 2506, z: 3258, level: 1 }, village = { x: 2529, z: 3162, level: 0 }, pocket = { x: 2515, z: 3159, level: 0 };
        const warlord = { x: 2443, z: 3303, level: 0 }, maze = { x: 2509, z: 3203, level: 0 }, bank = { x: 2615, z: 3332, level: 0 };
        const inPlace = (stage: number, here: typeof bank, held: (id: number) => number) => {
            const r = resumeStart(resume, NAME, stage, { here, held });
            return r.kind === 'resume' && r.inPlace === true && r.from === stage;
        };
        for (const [stage, here] of [[5, loft], [6, loft], [6, village], [6, pocket], [7, maze], [7, warlord], [8, warlord], [8, maze]] as const) {
            expect([stage, here, inPlace(stage, here, none)]).toEqual([stage, here, true]);
            expect(inPlace(stage, bank, none)).toBe(false);
        }
        // Montai's six logs come from the bank pass when the pack does not hold them.
        for (const stage of [1, 2]) {
            expect(inPlace(stage, maze, none)).toBe(false);
            expect(inPlace(stage, maze, logs)).toBe(true);
        }
    });

    test('a place is known where the usual way does not start', () => {
        const at = (x: number, z: number, level = 0) => treePlace({ x, z, level });
        // The stronghold (m39_50.jm2): the crumbled wall ends at 2509,3254 and moves the player to 2509,3255.
        expect(at(2509, 3255)).toBe('wall room');
        expect(at(2503, 3253)).toBe('ladder room');
        expect(at(2502, 3251)).toBe('ladder room');
        expect(at(2506, 3258, 1)).toBe('loft');
        // Outside its door and south of its wall.
        expect(at(2502, 3250)).toBe('battlefield');
        expect(at(2509, 3252)).toBe('battlefield');
        // Elkoy drops the player at 2515,3159; the squeeze ends at 2515,3161.
        expect(at(2515, 3159)).toBe('pocket');
        expect(at(2515, 3161)).toBe('village');
        expect(at(2542, 3169)).toBe('village');
        expect(at(2457, 3302)).toBe('battlefield');
        // Elkoy at the entrance, Montai and the ballista stand on open ground.
        for (const [x, z] of [[2504, 3191], [2523, 3211], [2508, 3210]] as const) expect(at(x, z)).toBeUndefined();
    });
});
