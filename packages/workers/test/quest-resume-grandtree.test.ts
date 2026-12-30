import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grandtreeAway, grandtreeJournalStage, QUEST_RESUME, questEntry, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';
import { componentId } from '../../core/src/logout';
import { questSail } from '../src/quest/helpers';
import { grandTreeAttackTick, grandTreeMeleePrayerOps } from '../../../scripts/generated/quest-grandtree';

test('Glough locks the eight attack ticks after the spawn, with no extra delay on a resume', () => {
    const source = readFileSync(join(REPO_ROOT, DIR, 'scripts/glough.rs2'), 'utf8');
    const cutscene = source.split('npc_add($demon_spawn, grandtree_blackdemon,')[1]!.split('cam_reset;')[0]!;
    const delays = [...cutscene.matchAll(/p_delay\((\d+)\)/g)].map(m => Number(m[1]) + 1);
    expect(delays).toEqual([5, 3]);
    expect(grandTreeAttackTick(1352)).toBe(1352 + delays[0]! + delays[1]!);
    expect(grandTreeAttackTick(undefined)).toBeLessThanOrEqual(0);
});

test('grandTreeMeleePrayerOps keeps Protect from Melee active, <=4 toggles/tick, and clears prayer_drain', () => {
    // Re-enables Protect from Melee immediately if off.
    expect(grandTreeMeleePrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 43, needFlick: true }))
        .toEqual({ toggles: [14], flicked: false });
    // Flick with offence inactive clears prayer_drain and enables offence in one 4-toggle burst.
    expect(grandTreeMeleePrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 43, needFlick: true }))
        .toEqual({ toggles: [14, 14, 10, 11], flicked: true });
    // Flick with offence active turns offence off before PFM off->on so active prayers hit 0 (cleartimer).
    expect(grandTreeMeleePrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 43, needFlick: true }))
        .toEqual({ toggles: [10, 11, 14, 14], flicked: true });
    // Non-flick tick re-enables missing offence prayers while leaving PFM untouched.
    expect(grandTreeMeleePrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 43, needFlick: false }))
        .toEqual({ toggles: [10, 11], flicked: false });
    // All active on non-flick tick sends 0 toggles.
    expect(grandTreeMeleePrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 43, needFlick: false }))
        .toEqual({ toggles: [], flicked: false });
    // Below 5 prayer points skips offence prayers and drops active offence while keeping PFM flickable.
    expect(grandTreeMeleePrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 4, needFlick: false }))
        .toEqual({ toggles: [10, 11], flicked: false });
    expect(grandTreeMeleePrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 4, needFlick: true }))
        .toEqual({ toggles: [14, 14], flicked: true });
    // Zero prayer points sends no toggles.
    expect(grandTreeMeleePrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 0, needFlick: true }))
        .toEqual({ toggles: [], flicked: false });
});

test('Brimhaven customs accepts the journey interface once and waits for the Ardougne deck', async () => {
    const at = { x: 2772, z: 3230 }, deck = { x: 2683, z: 3268 };
    for (const correct of [true, false]) {
        let state = 0, level = 0, crossed = false;
        const sail = questSail({
            st: () => ({ modalInterface: state === 1 ? componentId('ship_journey') : -1 }),
            lvl: () => level, near: (x, z) => correct && x === deck.x && z === deck.z,
            async talk(_, _npc, _options, done) {
                expect(done()).toBe(false);
                state = 1;
                expect(done()).toBe(true);
            },
            async waitUntil(done) {
                expect(done()).toBe(false);
                state = 2; level = 1;
                return done();
            },
            async fail(reason) { throw Error(reason); },
            dialogOpen: () => false, async converse() { return true; },
            findLoc: match => match({ name: 'Gangplank', distance: 4, optionsWithIndex: [{ text: 'Cross' }] }),
            async climb(_, find, _option, done) {
                expect(find()).toBe(true);
                expect(done()).toBe(false);
                level = 0; crossed = true;
                expect(done()).toBe(true);
            },
        });
        const trip = sail('customs brimhaven', /customs officer/i, [], at, deck);
        if (correct) await trip;
        else await expect(trip).rejects.toThrow('missed the ship deck');
        expect(crossed).toBe(correct);
    }
});

const DIR = 'vendor/rs-sdk/server/content/scripts/quests/quest_grandtree';

// The journal page of each stage, built from the server's grandtree_journal.rs2: the lines appended before each
// `if (%grandtree = ^stage)` block, then that block's own lines (both arms of an inner if). Past every block: complete.
function serverPages(): Map<number, string> {
    const constants = new Map<string, number>();
    for (const m of readFileSync(join(REPO_ROOT, DIR, 'configs/quest_grandtree.constant'), 'utf8').matchAll(/^\^(grandtree_\w+) = (\d+)$/gm)) {
        constants.set(m[1]!, Number(m[2]));
    }
    const lines = readFileSync(join(REPO_ROOT, DIR, 'scripts/grandtree_journal.rs2'), 'utf8').split(/\r?\n/);
    const appended = (line: string) => line.match(/\$x = append\(\$x, "([^"]*)"\)/)?.[1];
    const pages = new Map<number, string>();
    let page = '';
    for (let i = 0; i < lines.length; i++) {
        const head = lines[i]!.match(/^if \(%grandtree = \^(\w+)\)/);
        if (!head) { page += appended(lines[i]!) ?? ''; continue; }
        let own = '';
        for (i++; lines[i] !== '}'; i++) own += appended(lines[i]!) ?? '';
        pages.set(constants.get(head[1]!)!, page + own);
    }
    pages.set(160, page);
    return pages;
}

describe('Grand Tree resume', () => {
    test('reads every server journal stage', () => {
        const pages = serverPages();
        expect([...pages.keys()].sort((a, b) => a - b)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160]);
        for (const [stage, page] of pages) expect(grandtreeJournalStage(page)).toBe(stage);
    });

    test('every started stage resumes from the start tile; the cell, Karamja and the roots go on in place', () => {
        const resume = QUEST_RESUME.grandtree!;
        expect(questEntry('grandtree', 'The Grand Tree', 'started')).toEqual({ kind: 'resume', resume });
        for (let stage = 10; stage < 160; stage += 10) expect(resumeStart(resume, 'The Grand Tree', stage)).toMatchObject({ kind: 'resume', from: stage });
        expect(resumeStart(resume, 'The Grand Tree', 160).kind).toBe('refuse');
        expect(resume.held!(10)).toEqual([783]);
        expect(resume.held!(110)).toEqual([794]);
        expect(resume.held!(120)).toEqual([789, 790, 791, 792]);
        expect(resume.held!(150)).toEqual([793]);
        expect(resume.held!(90)).toEqual([]);
        const none = () => 0;
        const jail = { x: 2464, z: 3496, level: 3 }, karamja = { x: 2997, z: 3043, level: 0 }, roots = { x: 2464, z: 9893, level: 0 };
        expect(grandtreeAway(jail)).toBe('jail');
        expect(grandtreeAway({ x: 2466, z: 3495, level: 3 })).toBeUndefined(); // outside the cell door
        expect(grandtreeAway(karamja)).toBe('karamja');
        expect(grandtreeAway(roots)).toBe('roots');
        expect(grandtreeAway({ x: 2466, z: 3494, level: 0 })).toBeUndefined();
        expect(resumeStart(resume, 'The Grand Tree', 70, { here: jail, held: none })).toMatchObject({ from: 70, inPlace: true });
        expect(resumeStart(resume, 'The Grand Tree', 80, { here: karamja, held: none })).toMatchObject({ from: 80, inPlace: true });
        expect(resumeStart(resume, 'The Grand Tree', 90, { here: karamja, held: none })).toMatchObject({ from: 90, inPlace: true });
        expect(resumeStart(resume, 'The Grand Tree', 150, { here: roots, held: none })).toMatchObject({ from: 150, inPlace: true });
        // Not in place: a stage that the place does not serve goes by the start tile.
        expect('inPlace' in resumeStart(resume, 'The Grand Tree', 100, { here: karamja, held: none })).toBe(false);
        expect('inPlace' in resumeStart(resume, 'The Grand Tree', 130, { here: roots, held: none })).toBe(false);
    });
});
