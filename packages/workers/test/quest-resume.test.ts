import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUEST_NAMES } from '../src/quest/chain';
import { arenaFloor, canResumeArenaOgre, leavesFallsAfterQuest, tombWayOut, waterfallWayOn } from '../src/quest/resume';
import { resolveQuestScript } from '../src/quest/modes';
import { bankedStage, crestExtra, crestNeeds, withExtra, dragonLost, dragonNeedsKey, mournerHqRoom, arenaFrom, arenaJournalStage, ballJournalStage, cogJournalPlaced, biohazardFrom, biohazardHeld, biohazardInPlace, biohazardJournalStage, elenaFrom, elenaHeld, elenaJournalStage, elenaSpent, upassFrom, upassJournalStage, crestHeld, crestJournalStage, crestSpent, deathFrom, deathHeld, deathJournalStage, deathSpent, DRAGON_DUKE_STAIRS, DRAGON_NED_DOOR, dragonFrom, dragonInPlace, dragonStart, druidJournalStage, dragonHeld, dragonJournalStage, dragonSpent, grailFrom, grailInPlace, grailJournalStage, grailLaws, grailPlace, horrorFrom, horrorJournalStage, horrorSpent, ikovJournalStage, merlinJournalStage, resumeFrom, questEntry, hettyPotionWaits, questResumable, selfResumesHere, QUEST_RESUME, resumeStart, SELF_RESUME, squireJournalStage, TBWT_COMPLETE, TBWT_LATE, TBWT_MID, tbwtInPlace, tbwtFrom, tbwtHeld, tbwtJournalStage, tbwtLubufuStage, tbwtLateTools, tbwtLost, tbwtSpent, VIKING_ALL_PRESET_ITEMS, vikingFrom, vikingJournalStage, vikingSeerHouse, fluffsJournalStage } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';
import { UPASS_ENTRIES, UPASS_STAGES } from '../src/quest/upass-resume';

const QUESTS = 'vendor/rs-sdk/server/content/scripts/quests';

test('Lost City goes on inside the Entrana dungeon with the knife in the pack, and nowhere else', () => {
    const knife = (id: number) => Number(id === 946), tree = { x: 2860, z: 9737 };
    expect(selfResumesHere('zanaris', 'started', tree, knife)).toBe(true);
    expect(selfResumesHere('zanaris', 'started', tree, () => 0)).toBe(false);
    expect(selfResumesHere('zanaris', 'not started', tree, knife)).toBe(false);
    expect(selfResumesHere('zanaris', 'started', { x: 2834, z: 3335 }, knife)).toBe(false);
    expect(selfResumesHere('priestperil', 'started', tree, knife)).toBe(false);
});

test("Gertrude's Cat tells the crate search from the kitten given by the journal", () => {
    // Each case of fluffs_journal.rs2 with the $text lines that it sets, in the order of %fluffs.
    const src = readFileSync(join(REPO_ROOT, QUESTS, 'quest_fluffs/scripts/fluffs_journal.rs2'), 'utf8');
    const bodies = src.split(/case \^fluffs_\w+ :/).slice(1).map(c => [...c.matchAll(/"([^"]*)"\)?;/g)].map(m => m[1]).join(''));
    expect(bodies.map(fluffsJournalStage)).toEqual([undefined, 1, 2, 3, 4, 5, 6]);
});

test('Sheep Herder walks back to the pen before it dashes to a sheep', () => {
    const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-sheepherder.ts'), 'utf8');
    const back = src.indexOf("if (left.size && q.cheb(GATE.x, GATE.z) > 40) await q.walk('to pen gate'");
    expect(back).toBeGreaterThan(0);
    expect(back).toBeLessThan(src.indexOf('while (left.size) {'));
});

test('quest-ikov fights the next Fire Warrior when one leaves with no kill, and only his open door ends the fight', () => {
    const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-ikov.ts'), 'utf8');
    const fight = src.slice(src.indexOf('const fw = () =>'), src.indexOf('q.milestone(40)'));
    expect(fight).toContain('const through = () => z() >= 9871;');
    expect(fight).toContain('for (let round = 0; round < 6 && !through(); round++)');
    expect(fight).toContain("if (!through()) await q.fail('fire warrior door shut');");
});

test('the arena floor handoff requires the ogre journal and the entry kit, with any prayer points', () => {
    const at = { worldX: 2598, worldZ: 3160, level: 0 };
    const kit = [74, 75, 76].map(id => ({ id }));
    expect(canResumeArenaOgre(6, arenaFloor(at), kit)).toBe(true);
    for (const stage of [5, 8, 9, 10, 11, 12]) expect(canResumeArenaOgre(stage, true, kit)).toBe(false);
    for (const p of [null, { ...at, level: 1 }, { ...at, worldX: 2617 }, { ...at, worldZ: 3142 }]) {
        expect(canResumeArenaOgre(6, arenaFloor(p), kit)).toBe(false);
    }
    for (const item of kit) expect(canResumeArenaOgre(6, true, kit.filter(i => i !== item))).toBe(false);
});

test('Waterfall resumes at the player after reading the book and rejects later struck journal lines', () => {
    const r = QUEST_RESUME.waterfall!;
    const book = "From what I understand @dre@Glarial's pebble@dbl@ was hidden in a cave under the @dre@Tree Gnome Village@dbl@ by Golrie's ancestors.";
    expect(r.stage(book)).toBe(3);
    expect(r.stage('I found Hudon a short raft ride down the river.')).toBe(2);
    expect(r.stage(book + '|I have managed to enter the tomb of Glarial.')).toBe(4);
    expect(r.stage(book + '|QUEST COMPLETE!')).toBe(10);
    const at = { x: 2520, z: 3179, level: 0 };
    expect(r.start!(3, () => 0, at)).toEqual(at);
    expect(resumeStart(r, 'Waterfall Quest', 3)).toMatchObject({ kind: 'resume', from: 3 });
    expect(resumeStart(r, 'Waterfall Quest', 4)).toMatchObject({ kind: 'resume', from: 4, spent: [] });
    // The statue took the amulet and the pillars the runes.
    expect(resumeStart(r, 'Waterfall Quest', 8)).toMatchObject({ kind: 'resume', from: 8, spent: [556, 557, 555], held: [296, 294, 298] });
});

test('Waterfall goes on from each stage by the tile and the items', () => {
    const bag = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
    const bank = { x: 2655, z: 3283 }, room = { x: 2566, z: 9908 }, raised = { x: 2603, z: 9912 };
    expect(waterfallWayOn(undefined, bank, bag(295, 296))).toBeUndefined();
    // Almera's talk and the raft are done at 2: the bookcase gives the book at every stage from 2 on.
    expect([1, 2].map(stage => waterfallWayOn(stage, bank, bag(292)))).toEqual([undefined, 'book']);
    expect(waterfallWayOn(3, bank, bag())).toBe('golrie');
    expect([bag(), bag(294), bag(294, 296), bag(295, 296)].map(b => waterfallWayOn(4, bank, b))).toEqual(['golrie', 'tomb', 'tomb', 'ledge']);
    expect(waterfallWayOn(6, room, bag(295, 296, 298))).toBe('puzzle');
    expect(waterfallWayOn(6, bank, bag(295, 296, 298))).toBe('ledge');
    // The ledge door asks for an amulet again after the statue took it.
    expect(waterfallWayOn(8, raised, bag(296))).toBe('raised');
    expect(waterfallWayOn(8, bank, bag(296, 294))).toBe('tomb');
    const r = QUEST_RESUME.waterfall!;
    expect(resumeStart(r, 'Waterfall Quest', 6, { here: { ...room, level: 0 }, held: bag(295, 296, 298, 555) })).toMatchObject({ from: 6, inPlace: true });
    expect(resumeStart(r, 'Waterfall Quest', 8, { here: { ...raised, level: 0 }, held: bag(296, 298) })).toMatchObject({ from: 8, inPlace: true });
    expect(resumeStart(r, 'Waterfall Quest', 8, { here: { ...bank, level: 0 }, held: bag(296, 298) })).not.toHaveProperty('inPlace');
});

// Live MoreHaggis plan-05-waterfall: a login at 2527,3413 at stage 5 failed "waterfall stage unobserved within deadline".
test('Waterfall reads every journal stage and goes on in place at stage 5 with the ledge kit', () => {
    const k = constants(`${QUESTS}/quest_waterfall/configs/quest_waterfall.constant`, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
    const r = QUEST_RESUME.waterfall!;
    const expected: Record<number, number | undefined> = { 0: undefined, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 8: 8, 10: 10 };
    const cases = journalCases(`${QUESTS}/quest_waterfall/scripts/waterfall_journal.rs2`);
    expect(cases.length).toBe(9);
    for (const c of cases) {
        const stage = k[c.labels[0]!]!;
        expect([c.labels[0], r.stage(c.text)]).toEqual([c.labels[0], expected[stage]]);
    }
    const kit: Record<number, number> = { 295: 1, 296: 1, 954: 1, 556: 6, 557: 6, 555: 6 };
    const here = { x: 2527, z: 3413, level: 0 };
    const held = (id: number) => kit[id] ?? 0;
    expect(resumeStart(r, 'Waterfall Quest', 5, { here, held })).toEqual({ kind: 'resume', from: 5, spent: [], held: [], extra: [], inPlace: true });
    expect(resumeStart(r, 'Waterfall Quest', 5, { here, held: id => id === 296 ? 0 : held(id) })).toMatchObject({ kind: 'resume', from: 5, held: [295, 296, 294, 298] });
    expect(resumeStart(r, 'Waterfall Quest', 5, { here, held: id => id === 556 ? 5 : held(id) }).kind).toBe('resume');
    expect(resumeStart(r, 'Waterfall Quest', 5, { here, held: id => id === 556 ? 5 : held(id) })).not.toHaveProperty('inPlace');
});

// The `^name = value` constants of the given .constant files.
function constants(...files: string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const f of files) {
        for (const m of readFileSync(join(REPO_ROOT, f), 'utf8').matchAll(/^\^(\w+)\s*=\s*(-?\d+)\s*$/gm)) out[m[1]!] = Number(m[2]);
    }
    return out;
}

// The journal text of each `case` of a server journal's switch, as the client receives it: the string literals of its
// `$text = "..."` and `append($text, "...")` lines in order, colour tags and | line breaks included.
function journalCases(file: string): { labels: string[]; text: string }[] {
    const src = readFileSync(join(REPO_ROOT, file), 'utf8');
    return src.split(/\n\s*case /).slice(1).map((part) => ({
        labels: [...part.slice(0, part.indexOf(':')).matchAll(/\^(\w+)/g)].map((m) => m[1]!),
        text: [...part.matchAll(/(?:\$text = |append\(\$text, )"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!).join(''),
    }));
}

describe('arena journal stage', () => {
    test('the journal of each %arenaquest case names its stage', () => {
        const k = constants(`${QUESTS}/quest_arena/configs/quest_arena.constant`, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
        const cases = journalCases(`${QUESTS}/quest_arena/scripts/arena_journal.rs2`);
        expect(cases.length).toBe(14);
        for (const c of cases) {
            for (const label of c.labels) {
                const stage = k[label];
                expect(stage).toBeNumber();
                expect([label, arenaJournalStage(c.text)]).toEqual([label, Math.min(stage!, 14)]);
            }
        }
        expect(arenaJournalStage('Fight Arena')).toBeUndefined();
    });

    test('the script goes on from the start tile at each stage, and refuses a bank pass from the arena floor', () => {
        expect([0, 1, 2, 3, 5, 6, 8, 9, 10, 11].map(stage => arenaFrom(stage))).toEqual([0, 1, 2, 3, 5, 6, 8, 9, 10, 11]);
        expect([12, 13].map(stage => arenaFrom(stage))).toEqual([12, 12]);
        const arena = QUEST_RESUME.arena!, floor = { here: { x: 2598, z: 3160, level: 0 }, held: () => 0 };
        expect(resumeStart(arena, 'Fight Arena', 3)).toEqual({ kind: 'resume', from: 3, spent: [], held: [], extra: [] });
        expect(resumeStart(arena, 'Fight Arena', 6, floor)).toEqual({ kind: 'refuse', reason: 'refused: Fight Arena journal stage 6 has no resume from the start tile or from 2598,3160,0' });
        expect(resumeStart(arena, 'Fight Arena', 14)).toEqual({ kind: 'refuse', reason: 'refused: Fight Arena journal stage 14 is complete' });
    });
});

// The string literals of squire_journal.rs2 in the order they appear, as the client receives them: colour tags and |
// line breaks included.
function squireJournalLines(): string[] {
    const src = readFileSync(join(REPO_ROOT, 'vendor/rs-sdk/server/content/scripts/quests/quest_squire/scripts/squire_journal.rs2'), 'utf8');
    return [...src.matchAll(/append\(\$x, "([^"]*)"\)/g)].map((m) => m[1]!);
}

describe('squire journal stage', () => {
    test('each active line of the server journal names its %squire stage', () => {
        const lines = squireJournalLines();
        const has = (re: RegExp) => lines.filter((l) => re.test(l)).join('');
        // The journal of each stage: the struck lines before it and its own active lines (squire_journal.rs2).
        const start = has(/I can start this quest|in the\|$|courtyard of the|mining level|combat level/);
        const told = has(/I told the Squire|lost\. It could only be made/);
        const found = has(/I found an Imcando|information provided by Reldo|until I gave him a Redberry pie/);
        expect(squireJournalStage(start)).toBe(0);
        expect(squireJournalStage(told + has(/Reldo @dbl@in the|Library @dbl@for information/))).toBe(1);
        expect(squireJournalStage(told + has(/Reldo couldn't give me|southern peninsula|LOVE @dre@redberry pies/))).toBe(2);
        expect(squireJournalStage(told + found + has(/gained his trust through/))).toBe(3);
        expect(squireJournalStage(told + found + has(/needs a @dre@picture of the sword|about obtaining one/))).toBe(4);
        expect(squireJournalStage(told + found + has(/to replace\.\||told me about a @dre@portrait|picture of the sword @dbl@in/))).toBe(5);
        expect(squireJournalStage(told + found + has(/According to @dre@Thurgo|Iron Bars @dbl@and some|deep in the caves|fend off Ice giants/))).toBe(6);
        expect(squireJournalStage(told + found + has(/has now smithed me a replica|return it to the @dre@Squire/))).toBe(6);
        expect(squireJournalStage(told + found + has(/QUEST COMPLETE/))).toBe(7);
        expect(squireJournalStage('The Knight\'s Sword')).toBeUndefined();
    });

    test('the pie is staged only before Thurgo eats it', () => {
        const spent = QUEST_RESUME.squire!.spent!;
        expect(spent(2)).toEqual([]);
        expect(spent(3)).toEqual([2325]);
        expect(spent(6)).toEqual([2325]);
    });
});

describe('druid journal stage', () => {
    // The branches of druid_journal.rs2 in order: each `%druidquest = ^name` test, and the final else (complete).
    function druidBranches(): { label: string; text: string }[] {
        const src = readFileSync(join(REPO_ROOT, `${QUESTS}/quest_druid/scripts/druid_journal.rs2`), 'utf8');
        return src.split(/\n\s*(?:\}\s*else\s*)?if\s*\(|\n\s*\}\s*else\s*\{/).slice(1).map((part) => ({
            label: part.match(/^%druidquest = \^(\w+)\)/)?.[1] ?? 'druid_complete',
            text: [...part.matchAll(/(?:\$text = |append\(\$text, )"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!).join(''),
        }));
    }

    test('the journal of each %druidquest branch names its stage', () => {
        const k = constants(`${QUESTS}/quest_druid/configs/quest_druid.constant`, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
        const branches = druidBranches();
        expect(branches.map((b) => b.label)).toEqual(['druid_not_started', 'druid_started', 'druid_spoken_sanfew', 'druid_given_ingredients', 'druid_complete']);
        for (const b of branches) {
            expect(k[b.label]).toBeNumber();
            expect([b.label, druidJournalStage(b.text)]).toEqual([b.label, k[b.label]]);
        }
        expect(druidJournalStage('Druidic Ritual')).toBeUndefined();
    });

    // Live: Moneyshot and Shaftsinker failed "step dip 2132" in the cauldron room at stage 2, and each later login
    // failed "talk kaqemeex 1": Kaqemeex at 1-2 says only "speak to my fellow druid Sanfew" (kaqemeex.rs2:6-8).
    test('a started journal resumes at its stage; the meats are spent at 3', () => {
        expect(questEntry('druid', 'Druidic Ritual', 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.druid! });
        const druid = QUEST_RESUME.druid!;
        expect(resumeStart(druid, 'Druidic Ritual', 2)).toEqual({ kind: 'resume', from: 2, spent: [], held: [522, 523, 524, 525], extra: [] });
        expect(resumeStart(druid, 'Druidic Ritual', 3)).toEqual({ kind: 'resume', from: 3, spent: [2132, 2134, 2136, 2138], held: [], extra: [] });
        expect(resumeStart(druid, 'Druidic Ritual', 4)).toEqual({ kind: 'refuse', reason: 'refused: Druidic Ritual journal stage 4 is complete' });
    });

    // A stop between the cauldron and Sanfew. quest-druid.ts dips only the meats that are still raw.
    test('the raw form of a meat that was dipped before the stop is not hunted again', () => {
        const spent = (...pack: number[]) => {
            const r = resumeStart(QUEST_RESUME.druid!, 'Druidic Ritual', 2, { here: { x: 2890, z: 3416, level: 0 }, held: (id) => pack.filter((i) => i === id).length });
            return r.kind === 'resume' ? [r.from, r.spent] : r.reason;
        };
        expect(spent(522, 523, 524, 525)).toEqual([2, [2132, 2134, 2136, 2138]]);
        expect(spent(523, 2132, 2136, 2138)).toEqual([2, [2134]]);
        expect(spent(2132, 2134, 2136, 2138)).toEqual([2, []]);
    });

    test('quest-druid.ts starts at the stage and reads its own journal on a direct run', () => {
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-druid.ts'), 'utf8');
        expect(src).toContain("q.stageFrom('DRUID_FROM')");
        expect(src).toContain("readQuestJournalStage(q, 'druid', /Druidic Ritual/i, druidJournalStage)");
        for (const stage of [1, 2, 3]) expect(src).toContain(`FROM < ${stage}`);
    });
});

describe('quest sweep entry', () => {
    test('a started journal resumes, runs its own branch, or refuses by name', () => {
        expect(questEntry('squire', "The Knight's Sword", 'started').kind).toBe('resume');
        expect(questEntry('priestperil', 'Priest in Peril', 'started').kind).toBe('run');
        expect(questEntry('ball', "Witch's House", 'started').kind).toBe('resume');
        expect(questEntry('hero', "Heroes' Quest", 'started')).toEqual({
            kind: 'refuse',
            reason: "refused: Heroes' Quest journal is started and quest-hero.ts has no resume stage",
        });
        for (const [slug, name] of [['doric', "Doric's Quest"], ['imp', 'Imp Catcher'], ['legends', 'Legends Quest']] as const) {
            expect(questEntry(slug, name, 'started').kind).toBe('run');
        }
        expect(questEntry('imp', 'Imp Catcher', 'not started').kind).toBe('run');
        expect(questEntry('imp', 'Imp Catcher', 'unknown').kind).toBe('run');
        expect(questEntry('imp', 'Imp Catcher', 'complete')).toEqual({ kind: 'refuse', reason: 'refused: Imp Catcher is complete' });
    });

    test('a quest point gate refuses only a known total below it', () => {
        expect(questEntry('dragon', 'Dragon Slayer', 'not started', 12)).toEqual({
            kind: 'refuse',
            reason: 'refused: Dragon Slayer needs 32 quest points, the account has 12',
        });
        expect(questEntry('dragon', 'Dragon Slayer', 'not started', 32).kind).toBe('run');
        expect(questEntry('dragon', 'Dragon Slayer', 'not started', undefined).kind).toBe('run');
    });

    test('every resume and self-resume entry names a generated quest with a journal name', () => {
        for (const slug of SELF_RESUME) {
            const name = QUEST_NAMES[slug]!;
            expect(questEntry(slug, name, 'started')).toEqual({ kind: 'run' });
            expect(questEntry(slug, name, 'complete')).toEqual({ kind: 'refuse', reason: `refused: ${name} is complete` });
        }
        for (const slug of [...SELF_RESUME, ...Object.keys(QUEST_RESUME)]) {
            expect(QUEST_NAMES[slug]).toBeString();
            expect(questResumable(slug)).toBe(true);
            expect(readFileSync(join(REPO_ROOT, resolveQuestScript(slug)), 'utf8').length).toBeGreaterThan(0);
        }
        expect(questResumable('dwarfcannon')).toBe(true);
        expect(questResumable('hero')).toBe(false);
    });

    test("the journal of Witch's Potion says if the potion waits in the cauldron (hetty_journal.rs2)", () => {
        expect(hettyPotionWaits("@str@I spoke to Hetty in her house at Rimmington.||@dbl@Hetty needs me to bring her the following:|@dre@An onion|")).toBe(false);
        expect(hettyPotionWaits('@str@and an eye of newt which she used to make a potion.||@dbl@I should drink from the @dre@cauldron@dbl@ and improve my magic!')).toBe(true);
        expect(hettyPotionWaits('')).toBeUndefined();
        expect(hettyPotionWaits('@str@I drank from the cauldron and my magic power increased!||@red@QUEST COMPLETE!')).toBeUndefined();
    });
});

describe('ball journal stage', () => {
    test('the journal of each %ballquest case names its stage; 1 and 2, and 3 and 5, share one text', () => {
        const k = constants(`${QUESTS}/quest_ball/configs/quest_ball.constant`, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
        const cases = journalCases(`${QUESTS}/quest_ball/scripts/ball_journal.rs2`);
        expect(cases.map((c) => c.labels)).toEqual([
            ['ball_not_started'], ['ball_started', 'ball_found_magnet'], ['ball_unlocked_mousedoor', 'ball_read_diary_after_door'],
            ['ball_defeated_experiment'], ['ball_complete'],
        ]);
        expect(k.ball_read_diary_after_door).toBe(5);
        for (const c of cases) expect([c.labels[0], ballJournalStage(c.text)]).toEqual([c.labels[0], k[c.labels[0]!]]);
        expect(ballJournalStage("Witch's House")).toBeUndefined();
    });

    test('the cheese is spent from 3; the magnet and the shed key are withdrawn where the bank blocks them', () => {
        const ball = QUEST_RESUME.ball!;
        expect([1, 2, 3, 6].map((s) => ball.spent!(s))).toEqual([[], [], [1985], [1985]]);
        expect([1, 2, 3, 5, 6].map((s) => ball.held!(s))).toEqual([[2410], [2410], [2411], [2411], []]);
        expect(resumeStart(ball, "Witch's House", 2)).toEqual({ kind: 'resume', from: 2, spent: [], held: [2410], extra: [] });
    });
});

// The string literals of crest_journal.rs2 in the order they appear, as the client receives them: colour tags and |
// line breaks included. The first struck line is a plain assignment (`$text = "..."`), the rest are append() calls.
function crestJournalLines(): string[] {
    const src = readFileSync(join(REPO_ROOT, `${QUESTS}/quest_crest/scripts/crest_journal.rs2`), 'utf8');
    return [...src.matchAll(/(?:append\(\$text, |\$text = )"([^"]*)"/g)].map((m) => m[1]!);
}

// The journal of a %crestquest stage, built as crest_journal.rs2 builds it, from the literals the fragments pick.
// `pack` is what the inventory holds for the inv_total lines at 2 (fish) and 7 (jewellery).
function crestJournal(stage: number, pack: { fish?: boolean; jewellery?: boolean } = {}): string {
    const lines = crestJournalLines();
    const one = (re: RegExp): string => {
        const hits = lines.filter((l) => re.test(l));
        if (hits.length !== 1) throw Error(`${re} matched ${hits.length} literals`);
        return hits[0]!;
    };
    const all = (...res: RegExp[]) => res.map(one).join('');
    if (stage === 0) return all(/I can start this quest/, /^@dre@Varrock\|$/, /To complete this quest I need/, /Level 40 Mining/, /Level 40 Crafting/, /Level 40 Smithing/, /Level 59 Magic/, /level 170 Demon/);
    let t = one(/I have agreed to restore/);
    if (stage > 1) t += all(/I found Caleb working as a Chef/, /my Quest for his father/, /split into three/, /three sons taking a piece/);
    else t += all(/I need to find his son/, /White Wolf Mountain/);
    if (stage > 2) t += all(/I gave Caleb the Swordfish/, /needed for his salad/);
    else if (stage === 2) {
        t += one(/will let me have/);
        for (const fish of ['Tuna', 'Bass', 'Salmon', 'Shrimp', 'Swordfish']) t += one(pack.fish ? new RegExp(`I have cooked ${fish}`) : new RegExp(`one cooked ${fish}`));
    }
    if (stage === 3) t += one(/crest piece, I need to find the other/);
    if (stage === 4) t += all(/told me his brother/, /should search for him there/);
    if (stage === 5) t += all(/Gem Trader@dbl@ told me/, /yellow cape/);
    if (stage > 6) t += one(/I found Avan by some gold rocks/);
    else if (stage === 6) t += all(/find a dwarf named/, /knows where to find/);
    if (stage > 7) t += all(/Avan gave me his crest piece/, /ruby necklace made of high quality/);
    else if (stage === 7) {
        t += all(/will give me his @dre@crest piece/, /^@dre@ring@dbl@ and/, /can be found @dre@underground/, /difficult to get to/);
        t += one(pack.jewellery ? /I have a ruby ring made of/ : /I need to make a @dre@ruby ring/);
        t += one(pack.jewellery ? /I have a ruby necklace made of/ : /I need to make a @dre@ruby necklace/);
    }
    if (stage === 8) t += all(/final crest@dbl@ piece/, /magical demon hunter/);
    if (stage > 9) t += all(/I found Johnathan looking very ill/, /He soon recovered/, /^@str@him\.\|$/);
    else if (stage === 9) t += one(/I found @dre@Johnathon@dbl@ looking very ill/);
    if (stage > 10) t += all(/I took all three pieces/, /As a reward Dimintheis/, /could be enchanted by his sons/, /would always return/, /reclaim if I ever lost/, /QUEST COMPLETE/);
    else if (stage === 10) t += all(/lost his piece of the family crest/, /named @dre@Chronozon/, /is very powerful/, /four spells of death/);
    return t;
}

describe('crest journal stage', () => {
    test('each stage of the server journal names its %crestquest stage', () => {
        // 62 literals: 8 not-started lines and 54 started lines (crest_journal.rs2:7-101).
        expect(crestJournalLines()).toHaveLength(62);
        for (let stage = 0; stage <= 11; stage++) expect(crestJournalStage(crestJournal(stage))).toBe(stage);
        expect(crestJournalStage(crestJournal(2, { fish: true }))).toBe(2);
        expect(crestJournalStage(crestJournal(7, { jewellery: true }))).toBe(7);
        expect(crestJournalStage('Family Crest')).toBeUndefined();
    });

    test('the live client text: each line in its own component, joined by spaces', () => {
        // readQuestJournalStage joins the 50 component texts with spaces; a wrapped line breaks at a space.
        for (let stage = 0; stage <= 11; stage++) {
            const components = crestJournal(stage).split('|').map((l) => l.trim());
            expect(crestJournalStage(components.join(' '))).toBe(stage);
        }
    });
});

describe('crest resume start', () => {
    test('every started stage resumes from the start tile at its own stage; complete refuses', () => {
        for (let stage = 1; stage <= 10; stage++) {
            const start = resumeStart(QUEST_RESUME.crest!, 'Family Crest', stage);
            expect(start.kind).toBe('resume');
            if (start.kind === 'resume') expect(start.from).toBe(stage);
        }
        expect(resumeStart(QUEST_RESUME.crest!, 'Family Crest', 11)).toEqual({ kind: 'refuse', reason: 'refused: Family Crest journal stage 11 is complete' });
    });

    test('the fish are spent from 3, the bars and rubies from 6; the pieces are held', () => {
        expect(crestSpent(2)).toEqual([]);
        expect(crestSpent(3)).toEqual([373, 365, 361, 329, 315]);
        expect(crestSpent(5)).toEqual([373, 365, 361, 329, 315]);
        expect(crestSpent(6)).toEqual([373, 365, 361, 329, 315, 2365, 1603]);
        // At 5 the pack tells: both pieces of jewellery in it mean that the bars and rubies are spent.
        const holds = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        expect(crestSpent(5, holds(773, 774))).toEqual(crestSpent(6));
        expect(crestSpent(5, holds(773))).toEqual(crestSpent(3));
        const made = resumeStart(QUEST_RESUME.crest!, 'Family Crest', 5, { here: { x: 3278, z: 3404, level: 0 }, held: holds(773, 774) });
        expect(made).toMatchObject({ kind: 'resume', from: 5, spent: crestSpent(6), held: [779, 773, 774] });
        // A death at 6 or 7 takes the jewellery, which Avan takes at 7 -> 8: the bars and rubies are staged again.
        for (const stage of [6, 7]) {
            expect(crestSpent(stage, holds())).toEqual(crestSpent(3));
            expect(crestSpent(stage, holds(773, 774))).toEqual(crestSpent(6));
        }
        expect(crestSpent(8, holds())).toEqual(crestSpent(6));
        // The bank can hold the jewellery: the login sees only the pack, and the bank pass counts both.
        const kit = new Map([[2365, 2], [1603, 2], [563, 6]]);
        expect([...crestNeeds(kit, 6, holds(773, 774)).keys()]).toEqual([563]);
        expect(crestNeeds(kit, 6, holds(773))).toEqual(kit);
        expect(crestNeeds(kit, undefined, holds(773, 774))).toEqual(kit);
        // A piece in the bank is not lost: the runes of the way to its owner come off the list, once.
        const lost = crestExtra(8, holds()), airs = new Map([[556, 108], [557, 16], [563, 6]]);
        expect(withExtra(airs, lost, crestExtra(8, holds(779, 780)))).toEqual(new Map([[556, 100], [557, 15], [563, 6]]));
        expect(withExtra(airs, lost, crestExtra(8, holds(779)))).toEqual(new Map([[556, 103], [557, 16], [563, 6]]));
        expect(withExtra(airs, lost, lost)).toEqual(airs);
        expect(withExtra(new Map([[556, 5]]), [{ id: 556, count: 5 }], [])).toEqual(new Map());
        // The teleports to the brothers for the pieces that a death took. Avan has no second piece before 8.
        const extra = (stage: number, ...ids: number[]) => { const r = resumeStart(QUEST_RESUME.crest!, 'Family Crest', stage, { here: { x: 3278, z: 3404, level: 0 }, held: holds(...ids) }); return r.kind === 'resume' ? r.extra : undefined; };
        expect(extra(8)).toEqual([{ id: 556, count: 8 }, { id: 557, count: 1 }]);
        expect(extra(10, 779)).toEqual([{ id: 556, count: 3 }, { id: 557, count: 1 }]);
        expect(extra(6)).toEqual([{ id: 556, count: 5 }]);
        expect([extra(8, 779, 780), extra(10, 782), extra(2)]).toEqual([[], [], []]);
        expect(crestHeld(2)).toEqual([]);
        expect(crestHeld(4)).toEqual([779]);
        expect(crestHeld(7)).toEqual([779, 773, 774]);
        expect(crestHeld(8)).toEqual([779, 780]);
        expect(crestHeld(10)).toEqual([779, 780, 781, 782]);
    });
});

// The string literals of grail_journal.rs2 in the order they appear, as the client receives them.
function grailJournalLines(): string[] {
    const src = readFileSync(join(REPO_ROOT, `${QUESTS}/quest_grail/scripts/grail_journal.rs2`), 'utf8');
    return [...src.matchAll(/(?:\$text = |append\(\$text, )"([^"]*)"/g)].map((m) => m[1]!);
}

describe('grail journal stage', () => {
    const lines = grailJournalLines();
    const has = (re: RegExp) => lines.filter((l) => re.test(l)).join('');
    // The journal of each stage: the struck lines of the earlier stages and its own lines (grail_journal.rs2 branches).
    const notStarted = has(/I can start this quest|@dre@Camelot Castle@dbl@, just|must be able to defeat|120 Black Knight Titan/);
    const struckStart = has(/I started my Quest for the Holy Grail|sent me to Merlin for advice/);
    const struckRealm = has(/I spoke to Galahad|gave me a napkin|^@str@King\.\|$|used the napkin|me to the Realm of the Fisher King\.\||I blew the Whistle|teleported to the Realm|path to\|$|castle was blocked|called the Black Knight Titan/);
    const struckTitan = has(/defeated the Black Knight Titan|power\.Once past|couldn't give me the Grail|restores the land|^@str@Grail\.\|$/);
    const struckPercival = has(/I honoured the Fisher King|used a Magic Golden Feather|heard of his father's illness|Castle using a Magic Whistle/);
    const percival = has(/is very sick|son @dre@Sir Percival/);
    const done = struckStart + struckRealm + struckTitan + has(/I returned to the Grail Castle|been renewed|gratitude he allowed|prowess as a Knight|QUEST COMPLETE/);

    test('each stage of the server journal names its %grail stage', () => {
        expect(lines.length).toBe(46);
        expect(grailJournalStage(notStarted)).toBe(0);
        expect(grailJournalStage(has(/has sent me questing|legend\. I should start|study next to the Camelot library/))).toBe(2);
        expect(grailJournalStage(struckStart + has(/suggested two things|lives @dre@West|someone on a '/))).toBe(3);
        expect(grailJournalStage(struckStart + has(/According to a Crone|Six Heads' face|To get the @dre@Magic Whistle|to a @dre@Haunted House/))).toBe(4);
        expect(grailJournalStage(struckStart + struckRealm + has(/find a @dre@weapon/))).toBe(7);
        expect(grailJournalStage(struckStart + struckRealm + struckTitan + percival)).toBe(8);
        // With the feather in the pack (grail_journal.rs2:64-67).
        expect(grailJournalStage(struckStart + struckRealm + struckTitan + percival + has(/magic golden feather@dbl@ to help|I should use it to find him/))).toBe(8);
        // Without and with the grail in the pack (grail_journal.rs2:75-79).
        expect(grailJournalStage(struckStart + struckRealm + struckTitan + struckPercival + has(/I should follow him/))).toBe(9);
        expect(grailJournalStage(struckStart + struckRealm + struckTitan + struckPercival + has(/Now I have the @dre@Grail/))).toBe(9);
        expect(grailJournalStage(done)).toBe(10);
        // %grail 5 or 6: no server script sets them, and the journal holds only the struck start lines.
        expect(grailJournalStage(struckStart)).toBeUndefined();
        expect(grailJournalStage('Holy Grail')).toBeUndefined();
        expect(done.split('|').length).toBeLessThanOrEqual(49);
    });

    test('a resume before the titan gets Excalibur again if lost; after it, Excalibur is not staged', () => {
        expect([2, 3, 4, 7, 8, 9].map(grailFrom)).toEqual([1, 2, 3, 3, 7, 8]);
        expect([5, 6].map(grailFrom)).toEqual([undefined, undefined]);
        const grail = QUEST_RESUME.grail!;
        expect(resumeStart(grail, 'Holy Grail', 4)).toEqual({ kind: 'resume', from: 3, spent: [35, 1333], held: [15, 16, 35, 1333, 1331, 1329], extra: [{ id: 995, count: 500 }] });
        // The Lady of the Lake takes 500 coins from an account without the sword only.
        const bank = { x: 2946, z: 3368, level: 0 };
        expect(resumeStart(grail, 'Holy Grail', 4, { here: bank, held: id => (id === 35 ? 1 : 0) })).toEqual({ kind: 'resume', from: 3, spent: [35, 1333], held: [15, 16, 35, 1333, 1331, 1329], extra: [] });
        expect(resumeStart(grail, 'Holy Grail', 8)).toEqual({ kind: 'resume', from: 7, spent: [35, 1333], held: [15, 16], extra: [] });
        expect(resumeStart(grail, 'Holy Grail', 9)).toEqual({ kind: 'resume', from: 8, spent: [35, 1333], held: [15, 16, 19], extra: [] });
        expect(resumeStart(grail, 'Holy Grail', 6)).toEqual({ kind: 'refuse', reason: 'refused: Holy Grail journal stage 6 has no resume from the start tile' });
        // The script starts from any tile after Merlin: the bank pass does not go back to King Arthur.
        expect(grail.start!(2, () => 0, bank)).toBeUndefined();
        expect([3, 4, 8, 9].map(stage => grail.start!(stage, () => 0, bank))).toEqual([bank, bank, bank, bank]);
    });

    const pack = (...ids: [number, number][]) => (id: number) => new Map(ids).get(id) ?? 0;
    const at = (x: number, z: number, level = 0) => ({ x, z, level });

    test('the law runes of the rest of the route follow the stage, the items and the tile', () => {
        const none = pack(), napkin = pack([15, 1]), whistles = pack([15, 1], [16, 2]), whistle = pack([15, 1], [16, 1]);
        expect(grailLaws(2, at(2764, 3515), none)).toBe(8);
        expect(grailLaws(3, at(2767, 3500, 1), none)).toBe(8);
        // Entrana, the dock, Galahad's side, the napkin in hand, and Falador or the manor with it.
        expect(grailLaws(4, at(2829, 3373), none)).toBe(6);
        expect(grailLaws(4, at(3048, 3237), none)).toBe(6);
        expect(grailLaws(4, at(2700, 3476), none)).toBe(5);
        expect(grailLaws(4, at(2612, 3474), napkin)).toBe(5);
        expect(grailLaws(4, at(3106, 3362, 2), napkin)).toBe(4);
        // Both whistles: in the manor, on the way to the ship, and before the titan.
        expect(grailLaws(4, at(3106, 3359, 2), whistles)).toBe(4);
        expect(grailLaws(4, at(2700, 3400), whistles)).toBe(3);
        expect(grailLaws(4, at(2806, 4715), whistles)).toBe(3);
        // The Fisher King, the sacks, the restored realm, and the grail in the pack.
        expect(grailLaws(8, at(2762, 4688, 1), whistles)).toBe(3);
        expect(grailLaws(8, at(2960, 3507), whistles)).toBe(2);
        expect(grailLaws(9, at(2960, 3507), whistle)).toBe(2);
        expect(grailLaws(9, at(2648, 4684, 1), whistle)).toBe(1);
        expect(grailLaws(9, at(2965, 3378), pack([19, 1]))).toBe(1);
    });

    test('a stopped run goes on in place with the runes of the route and Excalibur; short of either it takes the bank pass', () => {
        const kit = (laws: number, ...more: [number, number][]) => pack([563, laws], [35, 1], ...more);
        expect(grailInPlace(2, at(2767, 3500, 1), kit(8))).toBe(1);
        expect(grailInPlace(2, at(2946, 3368), kit(8))).toBeUndefined();
        expect(grailInPlace(3, at(3045, 3240), kit(6))).toBe(2);
        // Entrana lets no weapon in: the sword lies on the dock.
        expect(grailInPlace(4, at(2829, 3373), pack([563, 6]))).toBe(3);
        expect(grailInPlace(4, at(3048, 3237), pack([563, 6]))).toBe(3);
        expect(grailInPlace(4, at(2965, 3378), pack([563, 6], [15, 1]))).toBeUndefined();
        // The escape from the manor's monsters takes a Falador teleport: one law short of the rest of the route.
        expect(grailInPlace(4, at(3108, 3364), kit(4, [15, 1]))).toBe(3);
        expect(grailInPlace(4, at(2965, 3378), kit(3, [15, 1]))).toBeUndefined();
        expect(grailInPlace(4, at(2761, 4703), kit(3, [15, 1], [16, 2]))).toBe(3);
        expect(grailInPlace(8, at(2762, 4688, 1), pack([563, 3], [16, 2]))).toBe(7);
        expect(grailInPlace(9, at(2649, 4684, 2), pack([563, 1], [16, 1]))).toBe(8);
        expect(grailInPlace(9, at(2965, 3378), pack([16, 1]))).toBeUndefined();
        expect(grailInPlace(6, at(2761, 4703), kit(8))).toBeUndefined();
    });

    test('the tiles of the route name their place', () => {
        // Entrana's priest, the dropped sword, the whistle room, the crossing, both realms, and Falador.
        expect([at(2851, 3349), at(3046, 3237), at(3107, 3359, 2), at(2742, 3235), at(2806, 4715), at(2649, 4684, 2), at(2965, 3378)].map(grailPlace))
            .toEqual(['entrana', 'dock', 'manor', 'brimhaven', 'realm', 'restored', undefined]);
    });
});

describe('merlin journal stage', () => {
    test('the journal of each %arthur case names its stage', () => {
        const k = constants(`${QUESTS}/quest_arthur/configs/quest_arthur.constant`, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
        const cases = journalCases(`${QUESTS}/quest_arthur/scripts/arthur_journal.rs2`);
        expect(cases.map((c) => c.labels[0])).toEqual([
            'arthur_not_started', 'arthur_started', 'arthur_spoken_gawain', 'arthur_spoken_lancelot', 'arthur_spoken_morgan_lefaye',
            'arthur_excalibur_bound', 'arthur_freed_merlin', 'arthur_complete',
        ]);
        // Stage 4 holds both lines of each if/else pair of arthur_journal.rs2:45-63 here; the parser reads neither.
        for (const c of cases) expect([c.labels[0], merlinJournalStage(c.text)]).toEqual([c.labels[0], k[c.labels[0]!]]);
        expect(merlinJournalStage("Merlin's Crystal")).toBeUndefined();
    });

    test('the varp stage maps to the script milestone, and the held and spent items follow the stage', () => {
        const merlin = QUEST_RESUME.merlin!;
        expect(merlin.key).toBe('arthur');
        expect([0, 1, 2, 3, 4, 5, 6].map((s) => resumeFrom(merlin, s))).toEqual([0, 1, 2, 3, 4, 8, 9]);
        expect(resumeStart(merlin, "Merlin's Crystal", 4)).toEqual({ kind: 'resume', from: 4, spent: [], held: [32, 38, 35], extra: [] });
        expect(resumeStart(merlin, "Merlin's Crystal", 5)).toEqual({ kind: 'resume', from: 8, spent: [30], held: [35], extra: [] });
        expect(resumeStart(merlin, "Merlin's Crystal", 6)).toEqual({ kind: 'resume', from: 9, spent: [30, 2309], held: [], extra: [] });
    });
});

// The string literals of ikov_journal.rs2 in the order they appear, as the client receives them.
function ikovJournalLines(): string[] {
    const src = readFileSync(join(REPO_ROOT, `${QUESTS}/quest_ikov/scripts/ikov_journal.rs2`), 'utf8');
    return [...src.matchAll(/append\(\$x, "([^"]*)"\)/g)].map((m) => m[1]!);
}

describe('ikov journal stage', () => {
    const lines = ikovJournalLines();
    // The nth literal that matches: the 20/30 block and the 40+ block both open with the same struck line.
    const pick = (re: RegExp, nth = 0): string => {
        const hit = lines.filter((l) => re.test(l))[nth];
        if (hit === undefined) throw Error(`no journal literal ${re} #${nth}`);
        return hit;
    };
    // The journal of each stage, as the branches of ikov_journal.rs2 build it.
    const start = pick(/I can start this quest/) + pick(/I must have/) + pick(/Level 42 thieving/) + pick(/Level 40 ranged/);
    const started = pick(/^@dre@Lucien@dbl@ has asked me/);
    const struck = pick(/^@str@Lucien has asked me/) + pick(/^@str@the Temple of Ikov/) + pick(/^@str@given me a pendant/);
    const trap = struck + pick(/chamber of fear\. I found a trap on a\|/, 0) + pick(/I pulled the lever\.\|/) + pick(/boots of lightness/) + pick(/Ice Cavern/);
    const fought = struck + pick(/chamber of fear\. I found a trap on a\|/, 1) + pick(/I pulled the lever; I went into/) + pick(/attacked by a Fire Warrior/) + pick(/my trusty bow/);
    const spoken = fought + pick(/My path is blocked by lava/);
    const paid = fought + pick(/My path was blocked by lava/) + pick(/after I got her twenty limpwurt roots/);
    const helping = fought + pick(/I will kill/);
    const armadyl = struck + pick(/I killed\|$/) + pick(/banished him/) + pick(/QUEST COMPLETE/);
    const lucienSide = struck + pick(/I recovered the Staff/) + pick(/staying at his house/) + pick(/made him more powerful/) + pick(/QUEST COMPLETE/);

    test('each branch of the server journal names its %ikov stage', () => {
        expect(lines.length).toBe(27);
        const want: [string, number][] = [[start, 0], [started, 10], [trap, 20], [fought, 40], [spoken, 50], [paid, 60], [helping, 70], [armadyl, 80], [lucienSide, 90]];
        for (const [j, stage] of want) {
            expect(ikovJournalStage(j)).toBe(stage);
            // The client's components, one line each, joined by spaces.
            expect(ikovJournalStage(j.split('|').join(' '))).toBe(stage);
        }
        expect(ikovJournalStage('Temple of Ikov')).toBeUndefined();
    });

    test('each started stage maps to a stage name of quest-ikov.ts; the lit candle is spent after the boots', () => {
        const ikov = QUEST_RESUME.ikov!;
        expect([10, 20, 30, 40, 50, 60, 70].map((s) => resumeFrom(ikov, s))).toEqual([1, 2, 2, 4, 5, 5, 6]);
        expect(resumeStart(ikov, 'Temple of Ikov', 10)).toEqual({ kind: 'resume', from: 1, spent: [], held: [86], extra: [] });
        expect(resumeStart(ikov, 'Temple of Ikov', 20)).toEqual({ kind: 'resume', from: 2, spent: [33, 946], held: [86, 78], extra: [] });
        expect(resumeStart(ikov, 'Temple of Ikov', 90)).toEqual({ kind: 'refuse', reason: 'refused: Temple of Ikov journal stage 90 is complete' });
        // A death at 70 took the pendant of Armadyl: the way to the guardian takes the pendant of Lucien again.
        expect([ikov.held!(70, () => 0), ikov.held!(70, id => Number(id === 87)), ikov.held!(70)]).toEqual([[87, 86], [87], [87]]);
        // Inside the temple with the whole kit (live NotHaggis plan-48: 2654,9767 behind the web) it goes on in place.
        const kit = (id: number) => ({ 86: 1, 946: 1, 33: 1, 225: 20 } as Record<number, number>)[id] ?? 0;
        const closet = { x: 2654, z: 9767, level: 0 };
        expect(resumeStart(ikov, 'Temple of Ikov', 10, { here: closet, held: kit })).toEqual({ kind: 'resume', from: 1, spent: [], held: [], extra: [], inPlace: true });
        expect(resumeStart(ikov, 'Temple of Ikov', 10, { here: closet, held: id => (id === 225 ? 19 : kit(id)) })).not.toHaveProperty('inPlace');
        expect(resumeStart(ikov, 'Temple of Ikov', 10, { here: { x: 2574, z: 3321, level: 0 }, held: kit })).not.toHaveProperty('inPlace');
        expect(resumeStart(ikov, 'Temple of Ikov', 20, { here: closet, held: kit })).not.toHaveProperty('inPlace');
        // quest-ikov.ts names its stages in this order.
        expect(readFileSync(join(REPO_ROOT, 'scripts/generated/quest-ikov.ts'), 'utf8')).toContain("const STAGES = ['start', 'low', 'arrows', 'warrior', 'winelda', 'teleport', 'lucien'] as const;");
    });
});

describe('dragon', () => {
    const DS_JOURNAL = `${QUESTS}/quest_dragon/scripts/dragon_journal.rs2`;

    // The string literals of dragon_journal.rs2 in file order, as the client receives them: colour tags and | line breaks
    // included. The journal is a chain of `if` blocks and procs, so each test below joins the literals that the blocks of
    // its varp values append, in the order the script appends them.
    const LITS = [...readFileSync(join(REPO_ROOT, DS_JOURNAL), 'utf8').matchAll(/(?:\$text = |append\(\$text, )"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
    const one = (re: RegExp): string => {
        const l = LITS.find((x) => re.test(x));
        if (l === undefined) throw Error(`no journal literal ${re}`);
        return l;
    };
    const span = (from: RegExp, to: RegExp): string => {
        const a = LITS.findIndex((x) => from.test(x));
        const b = LITS.findIndex((x, i) => i >= a && to.test(x));
        if (a < 0 || b < a) throw Error(`no journal span ${from} ${to}`);
        return LITS.slice(a, b + 1).join('');
    };

    const GUILD = one(/^@str@The Guildmaster of the Champions' Guild said his friend/);
    const OZIACH = one(/^@dre@Oziach@dbl@ will sell me/);
    const NEED = one(/^@dbl@To defeat the dragon I will need/) + one(/^@dbl@of @dre@protection@dbl@ against/);
    const PIECE = {
        melzar: { found: one(/I found the piece of the map that was hidden in Melzar's/), not: one(/One-third of the map is in @dre@Melzar's Maze/) },
        ice: { found: one(/hidden in beneath Ice/), rhyme: span(/I asked the @dre@Oracle/, /^Last, a bowl that's not seen heat/), not: one(/only the @dre@Oracle@dbl@ on @dre@Ice/) },
        goblin: { found: one(/the goblin, Wormbrain,/), not: one(/stolen by a @dre@goblin/) },
    };
    const SHIELD = { given: one(/The Duke of Lumbridge gave me/), ask: one(/I should ask the @dre@Duke of Lumbridge/) };
    const REPAIR = { need: one(/My ship will need some repairs/), done: one(/I have repaired my ship using/) };
    const BOUGHT = one(/^@str@I bought a ship in Port Sarim/);
    const CAPTAIN = one(/I still need to find a @dre@captain/);
    const NED = one(/^@str@Captain Ned from Draynor Village has agreed/);
    const ALL_FOUND = PIECE.melzar.found + PIECE.ice.found + PIECE.goblin.found;

    type Pieces = { melzar: 'found' | 'not'; ice: 'found' | 'rhyme' | 'not'; goblin: 'found' | 'not'; shield: 'given' | 'ask' };
    const pieces = (p: Pieces) => PIECE.melzar[p.melzar] + PIECE.ice[p.ice] + PIECE.goblin[p.goblin] + SHIELD[p.shield];

    // The journal of each varp state, as dragon_journal.rs2 builds it.
    const J = {
        start: (qp32: boolean) => span(/I can start this quest/, /level 83 dragon/) + one(qp32 ? /^@str@To enter the Champions' Guild/ : /^@dbl@To enter the Champions' Guild/),
        s1: () => GUILD + one(/I should speak to @dre@Oziach/),
        // %dragonquest 2 or 3 with a side varp unset (:26-27, :38-39).
        oziachAgain: () => GUILD + OZIACH + one(/I should return to @dre@Oziach/),
        s2: (p: Pieces) => GUILD + OZIACH + NEED + pieces(p) + one(/ship@dbl@ for sale in @dre@Port Sarim/),
        s3: (p: Pieces) => GUILD + OZIACH + NEED + pieces(p) + BOUGHT + REPAIR.need + CAPTAIN,
        s7: (p: Pieces) => GUILD + OZIACH + NEED + pieces(p) + BOUGHT + REPAIR.done + CAPTAIN,
        s8: (shield: 'given' | 'ask') => GUILD + OZIACH + ALL_FOUND + SHIELD[shield] + BOUGHT + REPAIR.done + NED + one(/Now I should go to my ship/),
        // After the crash %dragonquestvar is 0 (dragonslayer_ned.rs2:24), so the repairs line is the unrepaired one.
        s9: (wall: boolean, repaired = false) => GUILD + OZIACH + ALL_FOUND + SHIELD.given
            + (wall ? one(/secret passage leading from\|/) : NED + (repaired ? REPAIR.done : REPAIR.need)) + one(/Now all I need to do is kill/),
        complete: () => GUILD + span(/^@str@Oziach would sell me Rune Plate Mail/, /QUEST COMPLETE!/),
    };

    const P = (melzar: Pieces['melzar'], ice: Pieces['ice'], goblin: Pieces['goblin'], shield: Pieces['shield']): Pieces => ({ melzar, ice, goblin, shield });

    describe('dragon journal stage', () => {
        test('each varp state of the server journal names its stage', () => {
            expect(dragonJournalStage(J.start(false))).toBe(0);
            expect(dragonJournalStage(J.start(true))).toBe(0);
            expect(dragonJournalStage(J.s1())).toBe(10);
            expect(dragonJournalStage(J.oziachAgain())).toBe(20);
            // %dragonquest 2, side varps set: Oracle not asked (or piece 3 banked), the rhyme, piece 3 in the pack.
            expect(dragonJournalStage(J.s2(P('not', 'not', 'not', 'ask')))).toBe(21);
            expect(dragonJournalStage(J.s2(P('found', 'not', 'not', 'given')))).toBe(21);
            expect(dragonJournalStage(J.s2(P('not', 'rhyme', 'not', 'ask')))).toBe(22);
            expect(dragonJournalStage(J.s2(P('not', 'found', 'not', 'ask')))).toBe(23);
            expect(dragonJournalStage(J.s2(P('found', 'found', 'not', 'given')))).toBe(23);
            expect(dragonJournalStage(J.s3(P('found', 'found', 'not', 'given')))).toBe(30);
            expect(dragonJournalStage(J.s3(P('not', 'not', 'not', 'given')))).toBe(30);
            expect(dragonJournalStage(J.s7(P('found', 'found', 'not', 'given')))).toBe(70);
            expect(dragonJournalStage(J.s7(P('found', 'found', 'found', 'given')))).toBe(70);
            expect(dragonJournalStage(J.s8('given'))).toBe(80);
            expect(dragonJournalStage(J.s8('ask'))).toBe(80);
            expect(dragonJournalStage(J.s9(false))).toBe(90);
            expect(dragonJournalStage(J.s9(false, true))).toBe(90);
            expect(dragonJournalStage(J.s9(true))).toBe(90);
            expect(dragonJournalStage(J.complete())).toBe(100);
            expect(dragonJournalStage('Dragon Slayer')).toBeUndefined();
        });

        test('a journal split into components with the colour carried over still reads', () => {
            // The client joins up to 50 components (packages/core/src/quest-journal.ts): one line each, | removed.
            const lines = J.s2(P('not', 'rhyme', 'not', 'ask')).split('|');
            expect(dragonJournalStage(lines.map((l) => `@dbl@${l}`).join(' '))).toBe(22);
            expect(dragonJournalStage(J.s9(false).split('|').join('   '))).toBe(90);
        });

        // split_init(400, 49, q8_full) shows 49 lines (player/scripts/quest_journal.rs2:3). The engine's own split
        // (FontType.split, run in dragon-lines.ts) breaks no line of this journal at 400 px, so a journal has one line for
        // each | piece, less a trailing empty one: at most 27 (the rhyme with the ship bought, which quest-dragon.ts never
        // leaves), 24 at stage 22.
        test('every journal fits in the 49 lines of split_init, so no stage loses its last lines', () => {
            const lines = (t: string) => t.split('|').filter((l, i, a) => i < a.length - 1 || l !== '').length;
            const all = [J.start(false), J.s1(), J.oziachAgain(), J.s2(P('not', 'rhyme', 'not', 'ask')), J.s2(P('found', 'found', 'found', 'given')),
                J.s3(P('not', 'rhyme', 'not', 'ask')), J.s7(P('not', 'rhyme', 'not', 'ask')), J.s7(P('found', 'found', 'found', 'given')),
                J.s8('given'), J.s9(false), J.s9(true), J.complete()];
            expect(lines(J.s2(P('not', 'rhyme', 'not', 'ask')))).toBe(24);
            expect(Math.max(...all.map(lines))).toBe(27);
        });
    });

    describe('dragon resume', () => {
        test('each stage maps to a DS_FROM milestone, or none past the quest', () => {
            expect([0, 10, 20, 21, 22, 23, 30, 70, 80, 90].map(dragonFrom)).toEqual([0, 1, 1, 2, 3, 4, 11, 12, 14, 15]);
            expect([100, 2, 3, 7, 24].map(dragonFrom)).toEqual([undefined, undefined, undefined, undefined, undefined]);
        });

        test('held quest items and spent preset items follow the server scripts', () => {
            expect(dragonHeld(10)).toEqual([]);
            expect(dragonHeld(22)).toEqual([1542, 1537, 1535, 1540, 1538, 1536]);
            expect(dragonHeld(21)).toEqual([1542, 1537, 1535, 1540, 1538, 1536]);
            expect(dragonHeld(70)).toEqual([1535, 1536, 1537, 1538, 1542, 1540]);
            // A death on the ship: the journal shows stage 70, and the pack holds no piece, no map and no shield.
            expect(dragonLost(12, id => id === 1536)).toEqual([1535, 1537, 1540]);
            expect(dragonLost(12, id => id === 1538 || id === 1540)).toEqual([]);
            expect(dragonLost(14, () => false)).toEqual([1540]);
            expect(dragonLost(4, () => false)).toEqual([]);
            // The journal of a death in the maze reads 2, and the maze door takes only the key.
            for (const from of [2, 3, 4, 5, 13]) expect(dragonNeedsKey(from, () => false)).toBe(true);
            for (const from of [0, 1, 14, 15]) expect(dragonNeedsKey(from, () => false)).toBe(false);
            for (const has of [1542, 1535, 1538]) expect(dragonNeedsKey(2, id => id === has)).toBe(false);
            expect(dragonLost(15, () => false)).toEqual([]);
            expect(dragonHeld(90)).toEqual([1540]);
            expect(dragonSpent(22)).toEqual([]);
            expect(dragonSpent(23)).toEqual([1907, 1791, 301, 950]);
            expect(dragonSpent(80)).toEqual([1907, 1791, 301, 950, 960, 1539, 995]);
            // The second sail after the crash needs the planks and nails again.
            expect(dragonSpent(90)).not.toContain(960);
            expect(dragonSpent(90)).not.toContain(1539);
        });

        // A death beside the ship after the join: the nails step banked the map, and the journal counts the pack only.
        test('a banked map or piece comes back, and the account pays neither the door nor Wormbrain again', () => {
            const door = [1907, 1791, 301, 950], none = () => 0;
            const at = (stage: number, id: number) => bankedStage(QUEST_RESUME.dragon!, stage, none, [{ id, count: 1 }]);
            const map = at(21, 1538);
            expect(map.held).toContain(1538);
            expect(map.spent).toEqual([...door, 995]);
            expect(map.extra).toEqual([{ id: 995, count: 2000 }]);
            expect(at(22, 1537)).toMatchObject({ spent: door, extra: [] });
            expect(at(21, 1536)).toMatchObject({ spent: [995], extra: [{ id: 995, count: 2000 }] });
            expect(at(21, 1535)).toMatchObject({ spent: [], extra: [] });
            // The ship is bought at 30 and 70.
            for (const stage of [30, 70]) for (const id of [1536, 1538]) expect(at(stage, id)).toMatchObject({ extra: [] });
            for (const stage of [30, 70]) for (const id of [1536, 1538]) expect(at(stage, id).spent).toContain(995);
            for (const stage of [30, 70]) expect(at(stage, 1537).spent).not.toContain(995);
        });

        test('the sweep resumes at the stage that live runs left, and refuses a complete journal', () => {
            expect(resumeStart(QUEST_RESUME.dragon!, 'Dragon Slayer', 22)).toEqual({ kind: 'resume', from: 3, spent: [], held: [1542, 1537, 1535, 1540, 1538, 1536], extra: [] });
            expect(resumeStart(QUEST_RESUME.dragon!, 'Dragon Slayer', 90)).toEqual({ kind: 'resume', from: 15, spent: [1907, 1791, 301, 950, 995], held: [1540], extra: [] });
            const hasShield = (id: number) => (id === 1540 ? 1 : 0);
            const noShield = () => 0;
            for (const here of [
                { x: 2853, z: 9636, level: 0 }, // Elvarg's lair
                { x: 2833, z: 9658, level: 0 }, // Crandor dungeon entrance
                { x: 2851, z: 3235, level: 0 }, // Crandor surface
            ]) {
                expect(dragonInPlace(90, here, hasShield)).toBe(15);
                expect(resumeStart(QUEST_RESUME.dragon!, 'Dragon Slayer', 90, { here, held: hasShield })).toEqual({
                    kind: 'resume',
                    from: 15,
                    spent: [],
                    held: [],
                    extra: [],
                    inPlace: true,
                });
            }
            // Mainland, wrong stage, wrong floor, or missing anti-dragon shield fall back to normal bank/resail resume.
            // Melzar's Maze: the rat room behind the front door and the demon's room in the cellar.
            const kit: Record<number, number> = { 960: 3, 1539: 12, 2347: 1, 995: 12_150, 1537: 1 }, packed = (id: number) => kit[id] ?? 0;
            expect(dragonInPlace(23, { x: 2940, z: 3248, level: 0 }, packed)).toBe(4);
            expect(dragonInPlace(23, { x: 2934, z: 9654, level: 0 }, packed)).toBe(4);
            expect(dragonInPlace(23, { x: 2941, z: 3248, level: 0 }, packed)).toBeUndefined();
            expect(dragonInPlace(23, { x: 2940, z: 3248, level: 0 }, (id) => (id === 960 ? 0 : packed(id)))).toBeUndefined();
            expect(dragonInPlace(90, { x: 3191, z: 3362, level: 0 }, hasShield)).toBeUndefined();
            expect(dragonInPlace(80, { x: 2853, z: 9636, level: 0 }, hasShield)).toBeUndefined();
            expect(dragonInPlace(90, { x: 2853, z: 9636, level: 1 }, hasShield)).toBeUndefined();
            expect(dragonInPlace(90, { x: 2853, z: 9636, level: 0 }, noShield)).toBeUndefined();
            expect(resumeStart(QUEST_RESUME.dragon!, 'Dragon Slayer', 90, { here: { x: 3191, z: 3362, level: 0 }, held: hasShield })).toEqual({
                kind: 'resume',
                from: 15,
                spent: [1907, 1791, 301, 950, 995],
                held: [1540],
                extra: [],
            });
            expect(resumeStart(QUEST_RESUME.dragon!, 'Dragon Slayer', 100)).toEqual({ kind: 'refuse', reason: 'refused: Dragon Slayer journal stage 100 is complete' });
            expect(resumeStart(QUEST_RESUME.dragon!, 'Dragon Slayer', 24)).toEqual({ kind: 'refuse', reason: 'refused: Dragon Slayer journal stage 24 has no resume from the start tile' });
            expect(QUEST_RESUME.dragon!.key).toBe('dragon');
            expect(QUEST_RESUME.dragon!.title.test('@dre@Dragon Slayer')).toBe(true);
            expect(QUEST_RESUME.dragon!.start).toBe(dragonStart);
            expect(dragonStart(90, noShield)).toEqual(DRAGON_DUKE_STAIRS);
            expect(dragonStart(90, hasShield)).toEqual(DRAGON_NED_DOOR);
            expect(dragonStart(80, noShield)).toBeUndefined();
            expect(dragonStart(80, hasShield)).toBeUndefined();
            const dragonSrc = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-dragon.ts'), 'utf8');
            expect(dragonSrc).toContain('if ((FROM >= 10 && !resail && !lost.includes(ITEM.shield)) || holds(ITEM.shield)) return;');
            expect(dragonSrc).toContain('if (FROM < 10) await ms(10);');
        });

        test('the journal button and title are the server ones', () => {
            const src = readFileSync(join(REPO_ROOT, DS_JOURNAL), 'utf8');
            expect(src).toContain('[if_button,questlist:dragon]');
            expect(src).toContain('~quest_journal("Dragon Slayer", $text);');
        });
    });
});

describe('death plateau resume', () => {
    const DEATH_JOURNAL = `${QUESTS}/quest_death/scripts/death_journal.rs2`;

    // Builds journal body matching death_journal.rs2 for any (%death_equiproom, ~death_get_map) pair.
    function renderDeathJournal(equip: number, map: number, spikedHeld = false): string {
        if (equip === 80) {
            return '@str@I offered to help Denulth|@red@QUEST COMPLETE!';
        }
        if (equip === 0) {
            return '@dbl@I can start this quest by speaking to @dre@Denulth@dbl@ who is in his|tent at the @dre@Imperial Guard camp@dbl@ in @dre@Burthorpe';
        }
        let text = map === 8
            ? '@str@I have found another way up Death Plateau for Denulth.'
            : '@dbl@I have offered to help @dre@Denulth@dbl@ by finding @dre@another way@dbl@ up|@dre@Death Plateau.';
        text += equip < 70
            ? '@dbl@ I also need to find the @dre@combination@dbl@ to the|@dre@equipment room@dbl@ and @dre@unlock@dbl@ the door.|'
            : '|@str@I have found the combination to the equipment room and|@str@unlocked the door.|';
        if (equip >= 40) text += "|@str@The equipment room guard is staying at the local inn, the @str@Toad and Chicken. The guard wouldn't talk to me!|";
        if (equip === 40) text += '@dre@Eohric@dbl@ says to buy the @dre@guard@dbl@ a @dre@drink';
        else if (equip >= 50) text += '@str@I bought the guard a drink and he seemed more helpful.';
        if (equip === 30) text += "|@str@The equipment room guard is staying at the local inn, the Toad @str@and Chicken. The guard wouldn't talk to me!";
        else if (equip === 20) text += '|@dre@Eohric@dbl@ said that the @dre@equipment room guard@dbl@ is staying at @dbl@the local inn, the @dre@Toad and Chicken';
        if (equip >= 55) text += ' I @str@gambled with the guard until he ran out of money. He wrote @str@me an IOU.|';
        if (equip >= 60) text += '|@str@It turned out the IOU was written on the back of the|@str@combination!';
        if (equip >= 70) text += ' I put the stone balls in the right places on the|@str@stone mechanism and unlocked the door.';
        if (map >= 6) {
            text += '||@str@I found the sherpa\'s house. I gave Tenzing the ten loaves|@str@of bread, ten cooked trout and the Spiked boots.';
            if (map === 8) text += 'Tenzing|@str@has given me a map of the secret way. I checked the @str@secret way|@str@and it is safe for the Imperial Guard to use.';
            else if (map === 7) text += 'Tenzing|@str@has given me a map of the secret way.|@dbl@I need to @dre@check@dbl@ that the @dre@secret way@dbl@ is @dre@safe@dbl@ for the @dre@Imperial|Guard@dbl@ to use.';
            text += '||@str@I have given Dunstan the certificate to prove that his son|@str@has been signed up for the Imperial Guard. Dunstan|@str@made me the Spiked boots.';
            if (map === 8 && equip === 70) text += '||@dbl@I should go and tell @dre@Denulth@dbl@ I\'ve completed my mission.';
            return text;
        }
        if (map >= 2) {
            text += "||@str@I found the sherpa's house.||@dre@Tenzing@dbl@ will show me a @dre@secret way@dbl@ up Death Plateau if I get|him some items:";
            if (spikedHeld) {
                text += '|@str@I have given Dunstan the certificate to prove that his son|@str@has been signed up for the Imperial Guard. Dunstan|@str@made me the Spiked boots.';
                return text;
            }
            text += '||@dre@Tenzing@dbl@ gave me his @dre@climbing boots@dbl@, I need to take them to|@dre@Dunstan@dbl@ in @dre@Burthorpe@dbl@ for the @dre@spikes';
            if (map === 5) {
                text += '||@str@I have given Dunstan the certificate to prove that his son|@str@has been signed up for the Imperial Guard.|@dbl@I will need an @dre@Iron bar@dbl@ for the boots';
                return text;
            }
            if (map >= 3) text += '||@dre@Dunstan@dbl@ will help me if I get his @dre@son signed up@dbl@ for the @dre@Imperial Guard@dbl@. I will need an @dre@Iron bar@dbl@ for the boots';
            if (map === 4) text += "||@dre@Denulth@dbl@ gave me a @dre@certificate@dbl@ to prove that Dunstan's son|has been signed up for the Imperial Guard.";
        } else if (map === 1) {
            text += '||@dre@Saba@dbl@ says that there is a @dre@sherpa@dbl@ living @dre@nearby@dbl@ that may|know another way up Death Plateau.';
        }
        return text;
    }

    test('parses every (%death_equiproom, ~death_get_map) combination accurately', () => {
        expect(deathJournalStage(renderDeathJournal(0, 0))).toBe(0);
        expect(deathJournalStage(renderDeathJournal(80, 8))).toBe(800);
        for (const equip of [10, 20, 30, 40, 50, 55, 60, 70]) {
            for (const map of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
                expect(deathJournalStage(renderDeathJournal(equip, map))).toBe(equip * 10 + map);
            }
        }
        expect(deathJournalStage(renderDeathJournal(70, 5, true))).toBe(705);
        expect(deathJournalStage('Death Plateau')).toBeUndefined();
    });

    test('maps valid stages, spent items, held items, and sweep entry cleanly', () => {
        expect(deathFrom(100)).toBe(100);
        expect(deathFrom(708)).toBe(708);
        expect(deathFrom(800)).toBeUndefined();
        expect(deathFrom(15)).toBeUndefined();
        expect(deathFrom(109)).toBeUndefined();

        expect(deathSpent(100)).toEqual([]);
        expect(deathSpent(500)).toEqual([1905]);
        expect(deathSpent(550)).toEqual([1905, 2064, 2028, 995]);
        expect(deathSpent(706)).toEqual([1905, 2064, 2028, 995, 2351, 2309, 333]);

        expect(deathHeld(550)).toEqual([3103]);
        expect(deathHeld(704)).toEqual([3102, 3105, 3107, 3114]);
        expect(deathHeld(708)).toEqual([3102, 3104]);

        expect(questEntry('death', 'Death Plateau', 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.death! });
        expect(resumeStart(QUEST_RESUME.death!, 'Death Plateau', 400)).toEqual({ kind: 'resume', from: 400, spent: [], held: [], extra: [] });
        expect(resumeStart(QUEST_RESUME.death!, 'Death Plateau', 800)).toEqual({ kind: 'refuse', reason: 'refused: Death Plateau journal stage 800 is complete' });
    });

    test('matches the server journal button and title', () => {
        const src = readFileSync(join(REPO_ROOT, DEATH_JOURNAL), 'utf8');
        expect(src).toContain('[if_button,questlist:death]');
        expect(src).toContain('~quest_journal("Death Plateau", $text);');
    });
});

describe('tbwt resume', () => {
    const TBWT_JOURNAL = `${QUESTS}/quest_tbwt/scripts/tbwt_journal.rs2`;

    test('parses not-started, started at stage 3, mid-brother stage -1, stage 4, and complete stages', () => {
        expect(tbwtJournalStage('To start this quest I must deliver the news to Timfraku, Chief of the village.')).toBe(0);
        expect(tbwtJournalStage('I can start this quest by speaking to Timfraku, the Chief of Tai Bwo Wannai Village.')).toBe(0);
        expect(tbwtJournalStage('I need to find the three sons of Timfraku: Tamayu Tinsay Tiadeche I need to convince them to return to the village.')).toBe(3);
        for (const brother of ['Tiadeche:', 'Tinsay:']) {
            expect(tbwtJournalStage(`I need to find the three sons of Timfraku: I need to convince them to return to the village. ${brother} Nothing of interest.`)).toBe(-1);
        }
        // Lubufu done on the potion walk, before any brother: the quest goes on at stage 3, also inside his talks.
        const lubufu = 'I need to find the three sons of Timfraku: I need to convince them to return to the village. Lubufu: Lubufu is a crochety old fisherman just south of Brimhaven.';
        expect(tbwtJournalStage(`${lubufu} I have given Lubufu 20 Karambwanji. Lubufu has offered to train me as his apprentice. I have accepted Lubufu's offer.`)).toBe(3);
        const helps = `${lubufu} Lubufu has difficulty collecting bait, due to his age. I have offered to help collect bait.`;
        const has = `${helps} Lubufu has accepted. I have given Lubufu 20 Karambwanji.`;
        for (const [body, at] of [[lubufu.split(' Lubufu:')[0]!, 0], [lubufu, 2], [helps, 4], [`${helps} Lubufu has accepted. I need to give Lubufu 20 Karambwanji.`, 5], [has, 25],
            [`${has} Lubufu has offered to train me as his apprentice.`, 29], [`${has} Lubufu has offered to train me as his apprentice. I have accepted Lubufu's offer.`, 30]] as const) {
            expect(tbwtJournalStage(body)).toBe(3);
            expect(tbwtLubufuStage(body)).toBe(at);
        }
        const server = readFileSync(TBWT_JOURNAL, 'utf8').replace(/@\w+@|\|/g, ' ').replace(/ +/g, ' ');
        for (const line of ['I have offered to help collect bait', 'I need to give Lubufu 20 Karambwanji', 'I have given Lubufu 20 Karambwanji', 'Lubufu has offered to train me']) expect(server).toContain(line);
        // Tamayu before his watched hunt has taken nothing: the quest goes on at stage 3.
        expect(tbwtJournalStage(`${lubufu} I have accepted Lubufu's offer. Tamayu: Nothing of interest.`)).toBe(3);
        expect(readFileSync(TBWT_JOURNAL, 'utf8')).toContain("I have accepted Lubufu's offer.");
        expect(tbwtJournalStage('I have found the three sons of Timfraku: I have convinced them to return to the village. I must speak with Timfraku.')).toBe(4);
        expect(tbwtJournalStage('As a reward Timfraku gave me a stack of gold coins. QUEST COMPLETE!')).toBe(TBWT_COMPLETE);
        expect(tbwtJournalStage('Tai Bwo Wannai Trio')).toBeUndefined();
    });

    test('maps valid start tiles, stage 4 spent items, and sweep entry decisions', () => {
        expect([0, 3, 4].map(tbwtFrom)).toEqual([0, 3, 4]);
        expect([-1, 6, TBWT_COMPLETE].map(tbwtFrom)).toEqual([undefined, undefined, undefined]);
        expect(tbwtSpent(3)).toEqual([]);
        expect(tbwtHeld(3, () => 5)).toContain(3150);
        expect(tbwtHeld(3, () => 20)).toEqual(tbwtHeld(3).filter(id => id !== 3150));
        expect(tbwtSpent(4)).toEqual([233, 3032, 303, 401, 554, 556, 558]);

        expect(questEntry('tbwt', 'Tai Bwo Wannai Trio', 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.tbwt! });
        expect(resumeStart(QUEST_RESUME.tbwt!, 'Tai Bwo Wannai Trio', 3)).toEqual({ kind: 'resume', from: 3, spent: [], held: tbwtHeld(3), extra: [] });
        expect(resumeStart(QUEST_RESUME.tbwt!, 'Tai Bwo Wannai Trio', 4)).toEqual({
            kind: 'resume', from: 4, spent: [233, 3032, 303, 401, 554, 556, 558], held: [], extra: [],
        });
        expect(resumeStart(QUEST_RESUME.tbwt!, 'Tai Bwo Wannai Trio', -1)).toEqual({
            kind: 'refuse', reason: 'refused: Tai Bwo Wannai Trio journal stage -1 has no resume from the start tile',
        });
        expect(resumeStart(QUEST_RESUME.tbwt!, 'Tai Bwo Wannai Trio', TBWT_COMPLETE)).toEqual({
            kind: 'refuse', reason: 'refused: Tai Bwo Wannai Trio journal stage 100 is complete',
        });
    });

    // The journal lines of tbwt_journal.rs2 after the run that live HaggisIron plan-66 stopped at the Cairn Isle climb:
    // Tamayu slain, Lubufu's apprentice, Tiadeche asking for the manual, Tinsay not met.
    const MAIN = 'I have found the three sons of Timfraku: Tamayu Tinsay Tiadeche I need to convince them to return to the village.';
    const TIADECHE_ASKS = 'Tiadeche: He has successfully caught a Karambwan. I must take a Karambwan vessel to Tinsay and retrieve crafting instructions for Tiadeche.';
    const TIADECHE_HOLDS = 'Tiadeche: He has successfully caught a Karambwan. I have taken a Karambwan vessel to Tinsay and have retrieved crafting instructions for Tiadeche.';
    const TAMAYU_DONE = "Tamayu: He will only return to the village once he has slain Shaikahan. He appears to be having difficulty in the hunt. I have increased his agility to match the Shaikahan's. I have give him a stronger and Karambwan poisoned spear. Tamayu has slain the Shaikahan!";
    const LUBUFU = "Lubufu: Lubufu is a crochety old fisherman just south of Brimhaven. I have given Lubufu 20 Karambwanji. Lubufu has offered to train me as his apprentice. I have accepted Lubufu's offer. I have betrayed the secret of the Karambwan to Tiadeche!";
    const RUM = 'I have given him sliced banana in Karamja rum.';
    const SANDWICH = 'I have given him a seaweed in monkey skin sandwich.';
    const BONES = 'I have given him a burnt Jogre bones marinated in Karambwanji paste.';
    const tinsay = (...lines: string[]) => `Tinsay: ${lines.join(' ')}`;

    test('reads the late steps once Tamayu is done and Tiadeche wants the manual', () => {
        const late = (...parts: string[]) => tbwtJournalStage([MAIN, ...parts].join(' '));
        expect(late(TIADECHE_ASKS, TAMAYU_DONE, LUBUFU)).toBe(TBWT_LATE.tinsayIntro);
        expect(late(TIADECHE_ASKS, tinsay('Nothing of interest.'), TAMAYU_DONE, LUBUFU)).toBe(TBWT_LATE.tinsayIntro);
        expect(late(TIADECHE_ASKS, tinsay('He requires banana in Karamja rum to repair the tribal statue'), TAMAYU_DONE)).toBe(TBWT_LATE.tinsayRum);
        expect(late(TIADECHE_ASKS, tinsay(RUM), TAMAYU_DONE)).toBe(TBWT_LATE.tinsaySandwich);
        expect(late(TIADECHE_ASKS, tinsay(RUM, 'He requires a seaweed in monkey skin sandwich to repair the tribal statue with.'), TAMAYU_DONE)).toBe(TBWT_LATE.tinsaySandwich);
        expect(late(TIADECHE_ASKS, tinsay(RUM, SANDWICH), TAMAYU_DONE)).toBe(TBWT_LATE.tinsayBones);
        expect(late(TIADECHE_ASKS, tinsay(RUM, SANDWICH, 'He requires burnt Jogre bones marinated in Karambwanji to ... repair the tribal statue with?'), TAMAYU_DONE)).toBe(TBWT_LATE.tinsayBones);
        expect(late(TIADECHE_ASKS, tinsay(RUM, SANDWICH, BONES), TAMAYU_DONE)).toBe(TBWT_LATE.tinsayManual);
        expect(late(TIADECHE_HOLDS, tinsay(RUM, SANDWICH, BONES), TAMAYU_DONE)).toBe(TBWT_LATE.tiadecheManual);
        // Earlier brother progress has no late step: the script cannot skip a part it has not done.
        expect(late(TIADECHE_ASKS, 'Tamayu: He will only return to the village once he has slain Shaikahan.')).toBe(-1);
    });

    const TIADECHE_WAITS = 'Tiadeche: He will only return to the village once he has caught a Karambwan.';
    const TAMAYU_VOW = 'Tamayu: He will only return to the village once he has slain Shaikahan.';
    const TAMAYU_HUNT = `${TAMAYU_VOW} He appears to be having difficulty in the hunt.`;
    test('reads the middle steps from Tamayu to the request for the manual', () => {
        const mid = (...parts: string[]) => tbwtJournalStage([MAIN, ...parts].join(' '));
        expect(mid(TAMAYU_VOW, LUBUFU)).toBe(3);
        expect(mid(TAMAYU_HUNT, LUBUFU)).toBe(TBWT_MID.tamayuHunt);
        // Practice cut of qp-mid-late at 50%: Tamayu slain, Tiadeche not met, the run between the lake and the stones.
        expect(mid(TAMAYU_DONE, LUBUFU)).toBe(TBWT_MID.tiadeche);
        expect(mid('Tiadeche: Nothing of interest.', TAMAYU_DONE)).toBe(TBWT_MID.tiadeche);
        expect(mid(TIADECHE_WAITS, TAMAYU_DONE)).toBe(TBWT_MID.tiadecheVessel);
        expect(mid('Tiadeche: He has successfully caught a Karambwan.', TAMAYU_DONE)).toBe(TBWT_MID.tiadecheTalk);
        // The script has no entry for these: Tinsay before Tiadeche, Tiadeche before Tamayu, Lubufu half done.
        expect(mid(tinsay(RUM), TAMAYU_DONE)).toBe(-1);
        expect(mid(TIADECHE_WAITS, TAMAYU_HUNT)).toBe(-1);
        expect(mid(TAMAYU_DONE, 'Lubufu: I need to give Lubufu 20 Karambwanji.')).toBe(-1);
        const journal = readFileSync(TBWT_JOURNAL, 'utf8');
        for (const line of ['having difficulty in the hunt', 'He has successfully caught a Karambwan', 'Tamayu has slain the Shaikahan!']) expect(journal).toContain(line);
        for (const stage of Object.values(TBWT_MID)) expect(tbwtFrom(stage)).toBe(stage);
    });

    test('goes on in place on Karamja with the quest items in the pack, else takes the bank pass', () => {
        const held = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
        const stones = { x: 2930, z: 2999, level: 0 };
        const pack = [3130, 3164, 3157, 3159, 3168];
        expect(tbwtInPlace(TBWT_MID.tiadeche, stones, held(...pack))).toBe(TBWT_MID.tiadeche);
        expect(resumeStart(QUEST_RESUME.tbwt!, 'Tai Bwo Wannai Trio', TBWT_MID.tiadeche, { here: stones, held: held(...pack) }))
            .toEqual({ kind: 'resume', from: TBWT_MID.tiadeche, spent: [], held: [], extra: [], inPlace: true });
        // Falador, Shilo Village (its way out is the cart) and a missing vessel take the bank pass.
        for (const at of [{ x: 2965, z: 3380, level: 0 }, { x: 2852, z: 2955, level: 0 }]) expect(tbwtInPlace(TBWT_MID.tiadeche, at, held(...pack))).toBeUndefined();
        expect(tbwtInPlace(TBWT_MID.tiadecheVessel, stones, held(3130, 3164, 3157, 3168))).toBeUndefined();
        expect(tbwtInPlace(TBWT_MID.tiadecheTalk, stones, held(3130, 3164, 3157, 3168))).toBe(TBWT_MID.tiadecheTalk);
        expect(tbwtInPlace(TBWT_MID.tamayuArmed, stones, held(3130, 3164, 3157, 3159, 3166, 401))).toBe(TBWT_MID.tamayuArmed);
        expect(tbwtInPlace(TBWT_MID.tamayuHunt, stones, held(3130, 3164, 3157, 3159, 3166, 401, 3171))).toBe(TBWT_MID.tamayuHunt);
        expect(tbwtInPlace(TBWT_MID.tamayuHunt, stones, held(3130, 3164, 3157, 3159, 3166, 401))).toBeUndefined();
        // Stage 3 goes on in place only when the village fire is done: the raw kit still needs its bank pass.
        const kit = [3142, 233, 1239, 3032, 303, 3125, 401, 3159, 3157, 556, 558];
        expect(tbwtInPlace(3, stones, held(...kit))).toBeUndefined();
        expect(tbwtInPlace(3, stones, held(3130, 3164, 3157, 3159, 3171, 3032, 401, 556, 558))).toBe(3);
        for (const stage of [0, 4]) expect(tbwtInPlace(stage, stones, held(...pack, 3171, 3032, 401, 3166))).toBeUndefined();
        // Practice cut of qp-mid-late at 58%: next to Tinsay, who still takes the bones and the vessel.
        const tinsayTile = { x: 2764, z: 2977, level: 0 };
        expect(tbwtInPlace(TBWT_LATE.tinsayBones, tinsayTile, held(3130, 3157))).toBe(TBWT_LATE.tinsayBones);
        expect(tbwtInPlace(TBWT_LATE.tinsayBones, tinsayTile, held(3128, 3157))).toBeUndefined();
        expect(tbwtInPlace(TBWT_LATE.tinsayIntro, stones, held(3130, 3164, 3157, 3168))).toBe(TBWT_LATE.tinsayIntro);
        expect(tbwtInPlace(TBWT_LATE.tinsayIntro, stones, held(3130, 3157, 3168))).toBeUndefined();
        expect(tbwtInPlace(TBWT_LATE.tinsayManual, tinsayTile, held(3157))).toBe(TBWT_LATE.tinsayManual);
        expect(tbwtInPlace(TBWT_LATE.tiadecheManual, tinsayTile, held(3161))).toBe(TBWT_LATE.tiadecheManual);
        expect(tbwtInPlace(TBWT_LATE.tiadecheManual, tinsayTile, held(3157))).toBeUndefined();
    });

    test('a bank pass takes back what the steps made and does not ask for the kit that they used', () => {
        const held = (...ids: number[]) => (id: number) => Number(ids.includes(id));
        expect(tbwtSpent(3, held(3171, 3130))).toEqual([3142, 1239, 3125, 233, 303, 561]);
        expect(tbwtSpent(3, held(3125, 3142))).toEqual([]);
        expect(tbwtSpent(TBWT_MID.tiadeche, held(3166))).not.toContain(401);
        expect(tbwtSpent(TBWT_MID.tiadeche, held(3168))).toContain(401);
        expect(tbwtSpent(TBWT_MID.tiadeche)).not.toContain(3159);
        expect(tbwtSpent(TBWT_MID.tiadecheTalk)).toContain(3159);
        expect(tbwtHeld(TBWT_MID.tamayuHunt)).toEqual(expect.arrayContaining([3032, 3166, 3171]));
        expect(tbwtHeld(TBWT_MID.tiadeche)).toEqual(expect.arrayContaining([3168, 3164, 3130, 3157]));
        expect(tbwtLateTools(TBWT_MID.tiadeche, held(3164))).toEqual([]);
        expect(tbwtLateTools(TBWT_MID.tiadeche, held())).toEqual([946]);
    });

    test('resumes each late step with its kit and quest items', () => {
        for (const stage of Object.values(TBWT_LATE)) {
            const start = resumeStart(QUEST_RESUME.tbwt!, 'Tai Bwo Wannai Trio', stage);
            expect(start.kind === 'resume' && start.from).toBe(stage);
            // The glory takes the account to Karamja before Timfraku; the late steps use no other preset item.
            expect(tbwtSpent(stage)).not.toContain(1712);
            expect(tbwtSpent(stage)).toContain(3032);
        }
        expect(tbwtSpent(TBWT_LATE.tinsayIntro)).not.toContain(3162);
        expect(tbwtSpent(TBWT_LATE.tinsayRum)).not.toContain(3162);
        expect(tbwtSpent(TBWT_LATE.tinsaySandwich)).toContain(3162);
        // A stop while a lost item is made again leaves the corpse, the skin or the burnt bones.
        expect(tbwtHeld(TBWT_LATE.tinsayIntro)).toEqual([3164, 3168, 3166, 3167, 3130, 3128, 3127, 3157]);
        expect(tbwtHeld(TBWT_LATE.tinsayRum)).toEqual([3164, 3168, 3166, 3167, 3130, 3128, 3127, 3157]);
        expect(tbwtHeld(TBWT_LATE.tinsayBones)).toEqual([3130, 3128, 3127, 3157]);
        expect(tbwtHeld(TBWT_LATE.tiadecheManual, id => Number(id === 3161))).toEqual([3161]);
        expect(tbwtHeld(TBWT_LATE.tiadecheManual)).toEqual([3161, 3157]);
        expect(tbwtHeld(3)).toEqual(expect.arrayContaining([3142, 3159, 3157, 3150, 3130, 3164, 3166, 3171]));
    });

    test('a death after Tamayu\'s part leaves the kit that makes the lost items again', () => {
        const held = (...ids: number[]) => (id: number) => Number(ids.includes(id));
        const all = held(3168, 3130, 3157, 3159, 3161, 3171);
        for (const stage of [...Object.values(TBWT_MID), ...Object.values(TBWT_LATE)]) {
            expect([stage, tbwtLost(stage, all)]).toEqual([stage, { corpse: false, bones: false, loaded: false, vessel: false }]);
            expect(tbwtSpent(stage, all)).toEqual(expect.arrayContaining([233, 303, 401, 554, 556, 558, 561, 3125]));
        }
        // Practice deaths of qp-mid-late: at 83% Tiadeche is next, at 85% Tinsay takes the bones.
        expect(tbwtLost(TBWT_MID.tiadeche, held())).toEqual({ corpse: true, bones: true, loaded: true, vessel: true });
        for (const id of [233, 303, 401, 554, 556, 558, 561, 3125]) expect(tbwtSpent(TBWT_MID.tiadeche, held())).not.toContain(id);
        expect(tbwtLost(TBWT_LATE.tinsayBones, held())).toEqual({ corpse: false, bones: true, loaded: false, vessel: true });
        for (const id of [233, 303, 3125]) expect(tbwtSpent(TBWT_LATE.tinsayBones, held())).not.toContain(id);
        for (const id of [401, 554, 556, 558, 561]) expect(tbwtSpent(TBWT_LATE.tinsayBones, held())).toContain(id);
        // A corpse or a skin still needs the seaweed, and no other monkey.
        expect(tbwtSpent(TBWT_LATE.tinsayIntro, held(3167))).not.toContain(401);
        expect(tbwtSpent(TBWT_LATE.tinsayIntro, held(3167))).toContain(558);
        expect(tbwtLost(TBWT_LATE.tiadecheManual, held())).toEqual({ corpse: false, bones: false, loaded: false, vessel: true });
        // Tamayu waits for the spear and a death took it: the kit of stage 3, without the potion that its own row makes.
        expect(tbwtSpent(TBWT_MID.tamayuHunt, held(3130))).toEqual([3032, 3125, 233, 303, 561]);
        expect(tbwtHeld(TBWT_MID.tamayuHunt, held(3130))).toEqual([3032, ...tbwtHeld(3, held(3130))]);
        expect(tbwtLateTools(TBWT_MID.tamayuHunt, held())).toBeUndefined();
        expect(tbwtLateTools(TBWT_MID.tamayuArmed, held())).toEqual([946]);
        expect(tbwtLost(3, held())).toEqual({ corpse: false, bones: false, loaded: false, vessel: false });
    });

    test('takes a knife only when a step before the rum must slice a banana for a lost rum', () => {
        const held = (items: Record<number, number>) => (id: number) => items[id] ?? 0;
        expect(tbwtLateTools(3, held({}))).toBeUndefined();
        expect(tbwtLateTools(TBWT_LATE.tinsayIntro, held({ 1963: 1 }))).toEqual([946]);
        expect(tbwtLateTools(TBWT_LATE.tinsayRum, held({}))).toEqual([946]);
        expect(tbwtLateTools(TBWT_LATE.tinsayRum, held({ 3164: 1 }))).toEqual([]);
        expect(tbwtLateTools(TBWT_LATE.tinsayRum, held({ 3162: 1 }))).toEqual([]);
        expect(tbwtLateTools(TBWT_LATE.tinsaySandwich, held({}))).toEqual([]);
    });

    test('matches the server journal button and title', () => {
        const src = readFileSync(join(REPO_ROOT, TBWT_JOURNAL), 'utf8');
        // The late-step lines, as the server writes them (journalText drops the colour tags).
        for (const line of ['Tamayu has slain the Shaikahan!', 'retrieve @dre@crafting instructions@dbl@ for @dre@Tiadeche', 'retrieved crafting instructions for Tiadeche',
            'I have given him sliced banana in Karamja rum.', 'I have given him a seaweed in monkey skin sandwich.', 'I have given him a burnt Jogre bones marinated in']) {
            expect(src).toContain(line);
        }
        expect(src).toContain('[if_button,questlist:tbwt]');
        expect(src).toContain('~quest_journal("Tai Bwo Wannai Trio", $text);');
    });

    test('horror journal stages map cleanly to resume stages and spent items', () => {
        expect(horrorJournalStage('I can start this quest by speaking to Larrissa at the Lighthouse.')).toBe(0);
        expect(horrorJournalStage('Larrissa is very worried about her boyfriend Jossik.')).toBe(1);
        expect(horrorJournalStage('Now I need to find some way of fixing the lighthouse lamp.')).toBe(2);
        expect(horrorJournalStage("I must search this place and find out what has happened to Larrissa's boyfriend Jossik!")).toBe(4);
        expect(horrorJournalStage('I must defeat these sea monsters to save him!')).toBe(5);
        expect(horrorJournalStage('I found a strange casket. QUEST COMPLETE!')).toBe(10);
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-horror.ts'), 'utf8');
        const parts = /const STAGES = \[(.*?)\]/.exec(src)![1]!.split(', ').map((name) => name.slice(1, -1));
        expect([1, 2, 3, 4, 5].map((stage) => parts[horrorFrom(stage)!])).toEqual(['key', 'in', 'in', 'cave', 'mother']);
        expect(horrorSpent(5)).toEqual([960, 1539, 2347, 1939, 1775, 590, 1205, 882]);
        expect(questEntry('horror', 'Horror from the Deep', 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.horror! });
        expect(resumeStart(QUEST_RESUME.horror!, 'Horror from the Deep', 5)).toEqual({
            kind: 'resume',
            from: 5,
            spent: [960, 1539, 2347, 1939, 1775, 590, 1205, 882],
            held: [],
            extra: [],
        });
        expect(resumeStart(QUEST_RESUME.horror!, 'Horror from the Deep', 10)).toEqual({
            kind: 'refuse',
            reason: 'refused: Horror from the Deep journal stage 10 is complete',
        });
    });

    test('a stop at stage 1 of Horror goes on with Gunnjorn, or with the halves of the bridge that are left', () => {
        const pack = (items: Record<number, number>) => (id: number) => items[id] ?? 0;
        const horror = QUEST_RESUME.horror!, yard = { x: 2552, z: 3561, level: 0 }, course = { x: 2540, z: 3548, level: 0 };
        // Without the key: in the outpost from where the account stands, else in front of its gate.
        expect(horror.start!(1, pack({ 960: 2 }), yard)).toEqual(yard);
        expect(horror.start!(1, pack({ 960: 2 }), course)).toEqual(course);
        expect(horror.start!(1, pack({ 960: 2 }), { x: 2700, z: 3484, level: 0 })).toEqual({ x: 2544, z: 3569, level: 0 });
        expect([horror.held!(1, pack({ 960: 2 })), horror.spent!(1, pack({ 960: 2 }))]).toEqual([[], []]);
        // With the key: the lighthouse side, and only the planks and nails that the bridge still takes.
        expect(horror.start!(1, pack({ 3848: 1 }), yard)).toBeUndefined();
        expect([horror.held!(1, pack({ 3848: 1, 960: 2 })), horror.spent!(1, pack({ 3848: 1, 960: 2 }))]).toEqual([[3848], []]);
        expect([horror.held!(1, pack({ 3848: 1, 960: 1 })), horror.spent!(1, pack({ 3848: 1, 960: 1 }))]).toEqual([[3848, 960, 1539, 1539, 1539, 1539], [960, 1539]]);
        // No plank: a lost kit, unless the journal strikes the line of the bridge (horror_journal.rs2:37-41).
        expect([horror.held!(1, pack({ 3848: 1 })), horror.spent!(1, pack({ 3848: 1 }))]).toEqual([[3848], []]);
        const journal = (bridge: string, key = '') => horrorJournalStage(`@dbl@Larrissa is very worried about her boyfriend Jossik.|${bridge} leading to Rellekka.|${key}`)!;
        const open = journal('@dbl@I need to @dre@repair the bridge@dbl@'), stands = journal('@str@@bla@I need to repair the bridge');
        expect([open, horrorFrom(stands), stands > 1 && stands < 2]).toEqual([1, 1, true]);
        for (const planks of [0, 2]) expect([horror.held!(stands, pack({ 3848: 1, 960: planks })), horror.spent!(stands, pack({ 3848: 1, 960: planks }))]).toEqual([[3848], [960, 1539, 2347]]);
        // The journal says that Gunnjorn gave the key: without it the sweep looks in the bank first.
        const got = journal('@dbl@I need to @dre@repair the bridge@dbl@', '@dbl@I also need to use the key I got from Gunnjorn to enter @dbl@the lighthouse.|');
        expect([horrorFrom(got), horror.held!(got, pack({})), horror.held!(stands, pack({})), horror.held!(got, pack({ 3848: 1, 960: 1 })).length, horror.spent!(got, pack({ 3848: 1 }))]).toEqual([1, [3848], [3848], 6, []]);
        expect([horror.start!(stands, pack({}), yard), horror.start!(stands, pack({ 3848: 1 }), yard)]).toEqual([yard, undefined]);
        expect(horror.start!(2, pack({}), yard)).toBeUndefined();
    });

    test('viking journal stages map Koschei Form 4 / 7-votes resumes cleanly', () => {
        expect(vikingJournalStage('I can start this quest by speaking to Chieftain Brundt')).toBeUndefined();
        expect(vikingJournalStage(
            'I have six votes so far | I now have the Seer\'s vote at the council | I need to fight Koschei to the death in unarmed combat',
        )).toBe(8);
        expect(vikingJournalStage('I have seven votes! I should go speak to Brundt again')).toBe(9);
        expect(vikingJournalStage('An honorary member. QUEST COMPLETE!')).toBe(10);
        expect([8, 9, 5, 3, 0, 10].map(vikingFrom)).toEqual([8, 9, 5, 3, 0, undefined]);
        expect(questEntry('viking', 'The Fremennik Trials', 'started')).toEqual({ kind: 'resume', resume: QUEST_RESUME.viking! });
        expect(resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', 8)).toEqual({
            kind: 'resume',
            from: 8,
            spent: [...VIKING_ALL_PRESET_ITEMS],
            held: [],
            extra: [],
        });
        expect(resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', 10)).toEqual({
            kind: 'refuse',
            reason: 'refused: The Fremennik Trials journal stage 10 is complete',
        });
    });

    // The lines of viking_journal.rs2 for a stage, joined as readQuestJournalStage joins the journal components.
    const vikingJournal = (votes: string, ...lines: string[]) => [
        '@str@I spoke to Brundt the Fremennik chieftan, and he told me|@str@that I could join their tribe if I could pass some trials|',
        `@dbl@I have @dre@${votes}@dbl@ votes so far|`, ...lines,
    ].join(' ');
    const navigator = '@str@I now have the Navigator\'s vote at the council.|';
    const merchant = '@str@I now have the Merchant\'s vote at the council.|';
    const draugenOpen = '@dbl@The @dre@Hunter@dbl@ will vote for me if I can pass his trial.| @dbl@I need to @dre@track and defeat@dbl@ a creature called the @dre@Draugen|';
    test('viking journal: the Draugen stage needs two votes, the open Draugen trial and the enchanted lyre', () => {
        const lyre = '@dbl@Now I have an enchanted @dre@Lyre@dbl@ I should go play it at the @dre@long hall@dbl@ to pass the @dre@Bard\'s trial|';
        expect(vikingJournalStage(vikingJournal('two', navigator, merchant, draugenOpen, lyre))).toBe(4);
        // East2 has the same two votes and no enchanted lyre yet.
        expect(vikingJournalStage(vikingJournal('two', navigator, merchant, draugenOpen, '@dbl@I now have some @dre@golden wool@dbl@ to string my lyre|'))).toBe(3);
        expect(resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', 4)).toEqual({
            kind: 'resume', from: 4, spent: [995, 1917, 1965, 1942, 1957, 383], held: [3697, 3690, 3712, 3713], extra: [],
        });
        expect(QUEST_RESUME.viking!.start?.(4, () => 0)).toEqual({ x: 2626, z: 3600, level: 0 });
    });
    test('viking journal: before the Draugen the stage is the block of quest-viking.ts STAGES', () => {
        const merchantOpen = '@dbl@The @dre@Merchant@dbl@ will vote for me if I can pass his trial.| @dbl@Someone in this town has a @dre@rare flower@dbl@ that he wants.|';
        const none = '@str@I spoke to Brundt the Fremennik chieftan| @dbl@I don\'t have any votes yet| @dbl@I should try and find some of the @dre@council members|';
        expect(vikingJournalStage(none)).toBe(0);
        const one = (...lines: string[]) => ['@str@I spoke to Brundt the Fremennik chieftan|', '@dbl@I have @dre@one@dbl@ vote so far|', ...lines].join(' ');
        expect(vikingJournalStage(one(navigator))).toBe(1);
        expect(vikingJournalStage(one(navigator, merchantOpen))).toBe(2);
        // One vote that is not the Navigator's is not the bot's order: no resume.
        expect(vikingJournalStage(one(merchant))).toBeUndefined();
        expect(vikingJournalStage(vikingJournal('two', navigator, merchant))).toBe(3);
        // The sweep fetches the banked quest items of the stages before the Draugen.
        expect(resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', 2)).toMatchObject({ kind: 'resume', from: 2, spent: [] });
        expect(QUEST_RESUME.viking!.held!(2)).toContain(3709);
        expect(QUEST_RESUME.viking!.held!(0)).toContain(3697);
    });
    // Peer banks everything before his trial. A stop in his house left the sweep with no way to a bank.
    test('a stop in the house of the Seer goes on there, and any other tile takes the bank pass', () => {
        const start = (x: number, z: number, level = 0) => resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', 7, { here: { x, z, level }, held: () => 0 });
        expect(start(2629, 3661, 2)).toMatchObject({ kind: 'resume', from: 7, inPlace: true });
        expect([vikingSeerHouse({ x: 2631, z: 3665, level: 0 }), vikingSeerHouse({ x: 2636, z: 3662, level: 0 }), vikingSeerHouse({ x: 2636, z: 3664, level: 2 })])
            .toEqual(['west', 'east', 'up']);
        // The step in front of the first door, and the street.
        expect(vikingSeerHouse({ x: 2631, z: 3667, level: 0 })).toBeUndefined();
        expect(start(2631, 3667)).not.toHaveProperty('inPlace');
        expect(resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', 6, { here: { x: 2629, z: 3661, level: 2 }, held: () => 0 })).not.toHaveProperty('inPlace');
    });
    test('viking journal: each later trial won moves the stage by one', () => {
        const hunter = '@str@I now have the Hunter\'s vote at the council.|';
        const reveller = '@str@I now have the Reveller\'s vote at the council|';
        const bard = '@str@I now have the Bard\'s vote at the council.|';
        expect(vikingJournalStage(vikingJournal('three', navigator, merchant, hunter))).toBe(5);
        expect(vikingJournalStage(vikingJournal('four', navigator, merchant, hunter, reveller))).toBe(6);
        // The Hunter's vote comes on the way back of the trade chain: the chain goes on, then the lyre.
        const merchantOpen = '@dbl@The @dre@Merchant@dbl@ will vote for me if I can pass his trial.|';
        const wool = '@dbl@Next I need to get some @dre@Golden Wool@dbl@ from a local troll|', lyre = '@dbl@Now I have an enchanted @dre@Lyre@dbl@ I should go play it|';
        expect(vikingJournalStage(vikingJournal('two', navigator, hunter, merchantOpen, wool))).toBe(2);
        expect(vikingJournalStage(vikingJournal('three', navigator, merchant, hunter, wool))).toBe(3);
        expect(vikingJournalStage(vikingJournal('three', navigator, merchant, hunter, wool, lyre))).toBe(5);
        // The server prints the wool line for each open Bard trial, before the line of the lyre part that the account holds
        // (viking_journal.rs2, OLAF TRIAL). Each part without the enchanted lyre goes on at east2.
        const journal = readFileSync(join(REPO_ROOT, 'vendor/rs-sdk/server/content/scripts/quests/quest_viking/scripts/viking_journal.rs2'), 'utf8');
        const olaf = journal.slice(journal.indexOf('// OLAF TRIAL'), journal.indexOf('get_viking_olaf_progress = ^olaf_not_started'));
        const printed = (rs2: string) => [...rs2.matchAll(/append\(\$text, "([^"]*)"\)/g)].map(m => m[1]!);
        const open = printed(olaf.slice(olaf.indexOf('} else if'), olaf.indexOf('if(~obj_gettotal'))), held = printed(olaf.slice(olaf.indexOf('if(~obj_gettotal')));
        expect(open).toContain(wool);
        expect(held).toHaveLength(5);
        for (const part of ['', ...held]) expect([part, vikingJournalStage(vikingJournal('three', navigator, merchant, hunter, ...open, part))]).toEqual([part, part === held[0] ? 5 : 3]);
        expect(vikingJournalStage(vikingJournal('five', navigator, merchant, hunter, reveller, bard))).toBe(7);
        expect(vikingJournalStage(vikingJournal('three', navigator, merchant, draugenOpen, reveller))).toBeUndefined();
        expect([5, 6, 7].map(st => resumeStart(QUEST_RESUME.viking!, 'The Fremennik Trials', st))).toMatchObject([
            { kind: 'resume', from: 5, held: [3690, 3712, 3713, 3711, 3714] }, { kind: 'resume', from: 6, held: [3690] }, { kind: 'resume', from: 7, held: [] },
        ]);
    });
});

// Runs the [if_button,questlist:*] script of a server journal for one game state and returns the text it sends: the
// string literals of its `$x = "..."` and `append($x, "...")` lines on the taken branches of its if / else if / else
// chains, up to the first `return`. Conditions use =, !, <, >, <=, >=, & and |, over %varps, ^constants, $locals,
// testbit(%varp, ^bit), inv_total(inv, obj) and ~procs.
type JournalState = {
    readonly varps: Readonly<Record<string, number>>;
    readonly bits?: readonly string[];
    readonly inv?: Readonly<Record<string, number>>;
    readonly procs?: Readonly<Record<string, boolean>>;
};
function renderJournal(file: string, constFiles: readonly string[], state: JournalState): string {
    const k = constants(...constFiles, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
    const src = readFileSync(join(REPO_ROOT, file), 'utf8');
    const body = src.slice(src.indexOf('\n') + 1).split(/\n\[/)[0]!;
    const raw = body.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
    const isIf = (l: string) => /^(\}\s*else\s+)?if\b/.test(l);
    const lines: string[] = [];
    for (const l of raw) {
        const prev = lines[lines.length - 1];
        // A condition over several lines: join it up to its `{`.
        if (prev !== undefined && isIf(prev) && !prev.endsWith('{')) lines[lines.length - 1] = `${prev} ${l}`;
        else lines.push(isIf(l) ? l.replace(/\s\/\/.*$/, '') : l);
    }
    const locals: Record<string, number> = {};
    const K = (n: string): number => {
        if (k[n] === undefined) throw Error(`constant ^${n}`);
        return k[n]!;
    };
    const evalCond = (c: string): boolean => {
        const js = c
            .replace(/testbit\(%(\w+),\s*\^(\w+)\)/g, (_m, v, b) => `B(${JSON.stringify(v)},${JSON.stringify(b)})`)
            .replace(/inv_total\((\w+),\s*(\w+)\)/g, (_m, i, o) => `I(${JSON.stringify(i)},${JSON.stringify(o)})`)
            .replace(/~(\w+)/g, (_m, p) => `P(${JSON.stringify(p)})`)
            .replace(/%(\w+)/g, (_m, v) => `V(${JSON.stringify(v)})`)
            .replace(/\^true\b|\btrue\b/g, '1')
            .replace(/\^false\b|\bfalse\b/g, '0')
            .replace(/\^(\w+)/g, (_m, n) => `K(${JSON.stringify(n)})`)
            .replace(/\$(\w+)/g, (_m, n) => `L(${JSON.stringify(n)})`)
            .replace(/>=/g, '\u0001').replace(/<=/g, '\u0002').replace(/=/g, '===').replace(/!/g, '!==')
            .replace(/\u0001/g, '>=').replace(/\u0002/g, '<=').replace(/&/g, '&&').replace(/\|/g, '||');
        const fn = new Function('V', 'K', 'B', 'I', 'P', 'L', `return (${js});`);
        return !!fn(
            (v: string) => state.varps[v] ?? 0,
            K,
            (_v: string, b: string) => ((state.bits ?? []).includes(b) ? 1 : 0),
            (_i: string, o: string) => state.inv?.[o] ?? 0,
            (p: string) => (state.procs?.[p] ? 1 : 0),
            (n: string) => locals[n] ?? 0,
        );
    };
    let i = 0;
    let done = false;
    let text = '';
    const condOf = (l: string) => l.replace(/^\}?\s*(else\s+)?if\s*/, '').replace(/\{\s*$/, '').trim();
    const block = (run: boolean): void => {
        while (i < lines.length && !lines[i]!.startsWith('}')) {
            const l = lines[i]!;
            if (/^if\b/.test(l)) {
                chain(run);
                continue;
            }
            i++;
            if (!run || done) continue;
            if (/^return\b/.test(l)) {
                done = true;
                continue;
            }
            const def = /^def_int \$(\w+) = (.+);$/.exec(l);
            if (def) {
                locals[def[1]!] = evalCond(def[2]!) ? 1 : 0;
                continue;
            }
            if (l.startsWith('def_')) continue;
            const set = /^\$\w+ = "((?:[^"\\]|\\.)*)"/.exec(l);
            if (set) {
                text = set[1]!;
                continue;
            }
            const add = /^\$\w+ = append\(\$\w+, "((?:[^"\\]|\\.)*)"\)/.exec(l);
            if (add) text += add[1]!;
        }
    };
    const chain = (run: boolean): void => {
        const head = lines[i++]!;
        let taken = run && !done && evalCond(condOf(head));
        block(taken);
        for (;;) {
            const l = lines[i]!;
            if (/^\}\s*else\s+if\b/.test(l)) {
                i++;
                const active = run && !done && !taken && evalCond(condOf(l));
                taken ||= active;
                block(active);
            } else if (/^\}\s*else\s*\{/.test(l)) {
                i++;
                block(run && !done && !taken);
            } else {
                i++;
                return;
            }
        }
    };
    block(true);
    return text;
}

describe('plague city resume', () => {
    const JOURNAL = `${QUESTS}/quest_elena/scripts/elena_journal.rs2`;
    const CONST = [`${QUESTS}/quest_elena/configs/quest_elena.constant`];
    const render = (v: number) => renderJournal(JOURNAL, CONST, { varps: { elenaquest: v } });
    // Each varp value of quest_elena.constant and the journal stage that its text names (the lowest of a shared line).
    const STAGE: Record<number, number> = {
        0: 0, 1: 1, 2: 2, 3: 3, 4: 3, 5: 3, 6: 3, 7: 7, 8: 8, 9: 9, 10: 10, 20: 20, 21: 20, 22: 22, 23: 23, 24: 24, 25: 24,
        26: 26, 27: 27, 28: 28, 29: 29, 30: 29,
    };

    test('the journal of each %elenaquest value names its stage', () => {
        const k = constants(...CONST, 'vendor/rs-sdk/server/content/scripts/general/configs/quest.constant');
        const values = [...new Set([...Object.entries(k).filter(([n]) => /^quest_elena_|^elena_complete/.test(n)).map(([, v]) => v)])].sort((a, b) => a - b);
        expect(values).toEqual(Object.keys(STAGE).map(Number));
        for (const v of values) expect([v, elenaJournalStage(render(v))]).toEqual([v, STAGE[v]]);
        expect(render(5)).toContain('I need to use @dre@Water');
        expect(elenaJournalStage('Plague City')).toBeUndefined();
    });

    test('every journal stage goes on from itself; spent and held follow the server scripts', () => {
        const stages = [...new Set(Object.values(STAGE))].filter((s) => s < 29);
        expect(stages.map(elenaFrom)).toEqual(stages);
        expect([4, 5, 6, 21, 25, 29].map(elenaFrom)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
        expect(elenaSpent(1)).toEqual([]);
        expect(elenaSpent(3)).toEqual([2126]);
        expect(elenaSpent(7)).toEqual([2126, 1929]);
        expect(elenaSpent(9)).toEqual([2126, 1929, 954]);
        expect(elenaSpent(24)).toEqual([2126, 1929, 954]);
        expect(elenaSpent(27)).toEqual([2126, 1929, 954, 1975, 1927, 231]);
        expect(elenaHeld(1)).toEqual([1510]);
        for (const s of [2, 3, 7, 8, 9, 10]) expect(elenaHeld(s)).toEqual([1506, 1510]);
        expect(elenaHeld(20)).toEqual([1506, 1509]);
        expect(elenaHeld(22)).toEqual([1506]);
        expect(elenaHeld(23)).toEqual([1506]);
        expect(elenaHeld(24)).toEqual([1506, 1504, 1977, 1975, 1927, 231]);
        expect(elenaHeld(26)).toEqual(elenaHeld(24));
        expect(elenaHeld(27)).toEqual([1506, 1503]);
        expect(elenaHeld(28)).toEqual([]);
        const r = QUEST_RESUME.elena!;
        expect(questEntry('elena', 'Plague City', 'started')).toEqual({ kind: 'resume', resume: r });
        expect(resumeStart(r, 'Plague City', 20)).toEqual({ kind: 'resume', from: 20, spent: [2126, 1929, 954], held: [1506, 1509], extra: [] });
        expect(resumeStart(r, 'Plague City', 29)).toEqual({ kind: 'refuse', reason: 'refused: Plague City journal stage 29 is complete' });
    });

    test('quest-elena.ts reads EL_FROM and gates each block on it; the journal button and title are the server ones', () => {
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-elena.ts'), 'utf8');
        expect(src).toContain("const from = q.stageFrom('EL_FROM');");
        const gates = ['from <= 0', 'from <= 1', 'from <= 2', 'from <= 6', 'from <= 8', 'from <= 9', 'from <= 10', 'from <= 21', 'from <= 22',
            'from <= 23', 'from <= 25', 'from <= 26', 'from <= 27', 'from >= 20', 'from === 26'];
        for (const gate of gates) expect(src).toContain(gate);
        const j = readFileSync(join(REPO_ROOT, JOURNAL), 'utf8');
        expect(j).toContain('[if_button,questlist:elena]');
        expect(j).toContain('~quest_journal("Plague City", $text);');
        expect(QUEST_RESUME.elena!.title.test('Plague City')).toBe(true);
    });
});

describe('biohazard resume', () => {
    const JOURNAL = `${QUESTS}/quest_biohazard/scripts/biohazard_journal.rs2`;
    const CONST = [`${QUESTS}/quest_biohazard/configs/quest_biohazard.constant`];
    const render = (v: number, inv: Record<string, number> = {}) => renderJournal(JOURNAL, CONST, { varps: { biohazard: v }, inv });

    test('the journal of each %biohazard value names its stage, whatever the pack holds', () => {
        const kits: Record<string, number>[] = [{}, { distillator: 1 }, { plaguesample: 1, liquid_honey: 1, ethenea: 1, sulphuric_broline: 1 }];
        for (const v of [0, 1, 2, 3, 4, 5, 6, 7, 10, 12, 14, 15, 16]) {
            for (const inv of kits) expect([v, inv, biohazardJournalStage(render(v, inv))]).toEqual([v, inv, v]);
        }
        expect(render(7, { distillator: 1 })).toContain('Now I can return the');
        expect(render(7)).toContain('mislaid');
        expect(biohazardJournalStage('Biohazard')).toBeUndefined();
    });

    test('stages 0-7, 10, 12, 14 and 15 resume; held follows the cupboards, the crate and the touch paper', () => {
        expect([0, 1, 2, 3, 4, 5, 6, 7, 10, 12, 14, 15].map(biohazardFrom)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 10, 12, 14, 15]);
        expect([8, 9, 11, 13, 16].map(biohazardFrom)).toEqual([undefined, undefined, undefined, undefined, undefined]);
        expect([0, 1, 4, 10, 14, 15].map((s) => biohazardHeld(s))).toEqual([[], [], [], [], [], []]);
        expect(biohazardHeld(12)).toEqual([419]);
        expect(biohazardHeld(2)).toEqual([422, 424]);
        expect(biohazardHeld(3)).toEqual([424]);
        expect(biohazardHeld(5)).toEqual([1984]);
        expect(biohazardHeld(6)).toEqual([430, 423]);
        expect(biohazardHeld(7)).toEqual([420, 430, 423]);
        const r = QUEST_RESUME.biohazard!;
        expect(questEntry('biohazard', 'Biohazard', 'started')).toEqual({ kind: 'resume', resume: r });
        expect(resumeStart(r, 'Biohazard', 7)).toEqual({ kind: 'resume', from: 7, spent: [], held: [420, 430, 423], extra: [] });
        expect(resumeStart(r, 'Biohazard', 12)).toEqual({ kind: 'resume', from: 12, spent: [], held: [419], extra: [] });
        expect(resumeStart(r, 'Biohazard', 16)).toEqual({ kind: 'refuse', reason: 'refused: Biohazard journal stage 16 is complete' });
    });

    test("at 6 the doctors' gown inside the mourners' headquarters goes on in place", () => {
        const kit = (ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        const rooms = [[2551, 3321, 0, 'hall'], [2547, 3324, 0, 'hall'], [2547, 3325, 0, 'hall'], [2546, 3325, 0, 'stairs'], [2546, 3325, 1, 'landing'],
            [2547, 3325, 1, 'ward'], [2551, 3325, 1, 'ward'], [2552, 3325, 1, 'crate'], [2551, 3320, 0, undefined], [2544, 3322, 0, undefined], [2661, 3301, 0, undefined]] as const;
        for (const [x, z, level, room] of rooms) {
            expect(mournerHqRoom({ x, z, level })).toBe(room);
            expect(biohazardInPlace(6, { x, z, level }, kit([430]))).toBe(room ? 6 : undefined);
        }
        expect(biohazardInPlace(6, { x: 2547, z: 3325, level: 0 }, kit([]))).toBeUndefined();
        expect(biohazardInPlace(5, { x: 2547, z: 3325, level: 0 }, kit([430]))).toBeUndefined();
    });

    test('at 12 the sample, the gown and the robe on the land from Rimmington to Varrock go on in place', () => {
        const kit = (ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        const rimmington = { x: 2933, z: 3216, level: 0 };
        expect(biohazardInPlace(12, rimmington, kit([418, 426, 428]))).toBe(12);
        expect(biohazardInPlace(12, { x: 3271, z: 3390, level: 0 }, kit([418, 426, 428]))).toBe(12);
        // No sample (a teleport destroys it), no priest kit, Ardougne, Karamja, or another stage: the bank pass and from.
        expect(biohazardInPlace(12, rimmington, kit([426, 428]))).toBeUndefined();
        expect(biohazardInPlace(12, rimmington, kit([418, 426]))).toBeUndefined();
        expect(biohazardInPlace(12, { x: 2661, z: 3301, level: 0 }, kit([418, 426, 428]))).toBeUndefined();
        expect(biohazardInPlace(12, { x: 2953, z: 3148, level: 0 }, kit([418, 426, 428]))).toBeUndefined();
        expect(biohazardInPlace(10, rimmington, kit([418, 426, 428]))).toBeUndefined();
        expect(QUEST_RESUME.biohazard!.inPlace).toBe(biohazardInPlace);
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-biohazard.ts'), 'utf8');
        expect(src).toContain("const from = stageFrom === 12 && !onFoot12 ? 10 : stageFrom;");
        // Each boy's line when he holds his vial already, so a resumed give does not wait on a vial he refuses.
        for (const [boy, line] of [['hops', "I suppose I'd better get going."], ['chancy', "I'm not taking two."], ['devinci', 'contemplating the sublime.']]) {
            const rs = readFileSync(join(REPO_ROOT, `${QUESTS}/quest_biohazard/scripts/${boy}.rs2`), 'utf8');
            expect(rs).toContain(line);
        }
        expect(src).toContain('/i\'d better get going/i');
        expect(src).toContain('/i\'m not taking two/i');
        expect(src).toContain('/contemplating the sublime/i');
    });

    test('quest-biohazard.ts reads BH_FROM, and Elena replaces the kit at 10; the journal button and title are the server ones', () => {
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-biohazard.ts'), 'utf8');
        expect(src).toContain("const stageFrom = q.stageFrom('BH_FROM');");
        expect(src).toContain('if (!q.has(ITEM.distillator) && from <= 7) {');
        expect(src).toContain('} else if (from === 10) {');
        expect(src).toContain('/lost some of the stuff/i');
        const elena = readFileSync(join(REPO_ROOT, 'vendor/rs-sdk/server/content/scripts/areas/area_ardougne_east/scripts/elena.rs2'), 'utf8');
        expect(elena).toContain("I'm afraid I've lost some of the stuff that you gave me...");
        const j = readFileSync(join(REPO_ROOT, JOURNAL), 'utf8');
        expect(j).toContain('[if_button,questlist:biohazard]');
        expect(j).toContain('~quest_journal("Biohazard", $text);');
    });
});

describe('underground pass resume', () => {
    const JOURNAL = `${QUESTS}/quest_upass/scripts/upass_journal.rs2`;
    const CONST = [`${QUESTS}/quest_upass/configs/quest_upass.constant`];
    const render = (v: number, bits: string[] = [], procs: Record<string, boolean> = {}) =>
        renderJournal(JOURNAL, CONST, { varps: { upass: v }, bits, procs });

    test('the journal names every value of %upass; 8 reads as 7, because the doll parts name both', () => {
        expect(upassJournalStage(render(0))).toBeUndefined();
        expect(upassJournalStage(render(0, ['upass_started_bit']))).toBe(0);
        expect(upassJournalStage(render(1, ['upass_started_bit']))).toBe(1);
        expect(upassJournalStage(render(1, ['upass_started_bit'], { has_fire_arrow_parts: true }))).toBe(1);
        const bits = ['upass_started_bit', 'upass_blood_on_doll', 'upass_dove_on_doll', 'upass_ashes_on_doll', 'upass_shadow_on_doll',
            'upass_read_journal_of_randas', 'upass_read_well_inscription', 'upass_koftik_gone_insane', 'upass_read_history'];
        for (const v of [2, 3, 4, 5, 6, 7, 8, 9]) {
            const read = v === 8 ? 7 : v;
            expect([v, upassJournalStage(render(v, ['upass_started_bit']))]).toEqual([v, read]);
            expect([v, upassJournalStage(render(v, bits))]).toEqual([v, read]);
        }
        expect(upassJournalStage(render(10))).toBe(10);
    });

    test('stage 0 starts at koftik, stage 1 at cave, 2 to 7 cross the pass again and 9 goes to King Lathas', () => {
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-upass.ts'), 'utf8');
        const stages: readonly string[] = UPASS_STAGES;
        expect(upassFrom(0)).toBe(stages.indexOf('koftik'));
        expect(upassFrom(1)).toBe(stages.indexOf('cave'));
        expect(stages.slice(0, 4)).toEqual(['start', 'koftik', 'cave', 'bridge']);
        expect(src).toContain('UPASS_STAGES as STAGES');
        expect(src).toContain("const NAMED = q.stageName('UP_FROM', UPASS_ENTRIES);");
        const entries: readonly string[] = UPASS_ENTRIES;
        expect(entries.slice(0, stages.length)).toEqual([...stages]);
        expect([2, 3, 4, 5, 6, 7, 9].map(v => entries[upassFrom(v)!])).toEqual(['again 2', 'again 3', 'again 4', 'again 5', 'again 6', 'again 7', 'lathas']);
        expect(upassFrom(10)).toBeUndefined();
        const r = QUEST_RESUME.upass!;
        expect(questEntry('upass', 'Underground Pass', 'started')).toEqual({ kind: 'resume', resume: r });
        expect(resumeStart(r, 'Underground Pass', 1)).toEqual({ kind: 'resume', from: 2, spent: [], held: [], extra: [] });
        // No journal stage of a started quest ends the row at a tile outside the pass.
        for (const v of [0, 1, 2, 3, 4, 5, 6, 7, 9]) expect([v, resumeStart(r, 'Underground Pass', v).kind]).toEqual([v, 'resume']);
        // The bank pass keeps the quest items that a second crossing uses.
        expect(resumeStart(r, 'Underground Pass', 4)).toMatchObject({ held: [1487] });
        expect(resumeStart(r, 'Underground Pass', 7)).toMatchObject({ held: [1492, 1495, 1035, 1033] });
        const j = readFileSync(join(REPO_ROOT, JOURNAL), 'utf8');
        expect(j).toContain('[if_button,questlist:upass]');
        expect(j).toContain('def_string $n = "Underground Pass";');
    });
});

describe('Clock Tower resumes from a started journal', () => {
    // The lines of cog_journal.rs2 for %cogquest 1-4: one line per cog, struck once the cog is on its spindle.
    const line = (cog: string, placed: boolean) => placed
        ? `@str@I have successfully placed the ${cog} Cog on its spindle|`
        : `@dbl@I haven't placed the @dre@${cog} Cog@dbl@ on its @dre@spindle@dbl@ yet|`;
    const started = (placed: string[]) => '@str@I spoke to Brother Kojo at the Clock Tower South of|@str@Argougne and agreed to help him repair the clock.|'
        + '@dbl@To repair the clock I need to find the four coloured cogs|and place them on the four correctly coloured spindles.|'
        + ['Blue', 'Black', 'White', 'Red'].map(c => line(c, placed.includes(c))).join('');
    const r = QUEST_RESUME.cog!;

    test('the journal text names the stage and the placed cogs', () => {
        const src = readFileSync(join(REPO_ROOT, QUESTS, 'quest_cog/scripts/cog_journal.rs2'), 'utf8');
        for (const t of ['I have successfully placed the Black Cog on its spindle', 'find the four coloured cogs', 'placed all four cogs successfully', 'I can start this quest by talking to @dre@Brother Kojo']) expect(src).toContain(t);
        expect(questEntry('cog', 'Clock Tower', 'started')).toEqual({ kind: 'resume', resume: r });
        expect(r.stage(started([]))).toBe(1);
        expect([...cogJournalPlaced(started([]))!]).toEqual([]);
        expect(r.stage(started(['Black', 'Red']))).toBe(3);
        expect([...cogJournalPlaced(started(['Black', 'Red']))!].sort()).toEqual(['black', 'red']);
        expect(r.stage(started(['Blue', 'Black', 'White', 'Red']))).toBe(5);
        expect(r.stage('@str@I have placed all four cogs successfully on the spindles.|@dbl@I should speak to @dre@Brother Kojo')).toBe(5);
        expect(cogJournalPlaced('@str@I have placed all four cogs successfully on the spindles.')!.size).toBe(4);
        expect(r.stage('@red@QUEST COMPLETE!')).toBe(8);
        expect(r.stage('nothing here')).toBeUndefined();
        expect(cogJournalPlaced('nothing here')).toBeUndefined();
    });

    test('a run that stopped at the black cog goes on in the cellar; elsewhere from the start tile', () => {
        const water = (id: number) => id === 1929 ? 1 : 0;
        // Live HaggisIron: QUEST_RETRY water on cog at 2612,9639,0, then the session ended.
        expect(resumeStart(r, 'Clock Tower', 1, { here: { x: 2612, z: 9639, level: 0 }, held: water })).toEqual({ kind: 'resume', from: 1, spent: [], held: [], extra: [], inPlace: true });
        expect(resumeStart(r, 'Clock Tower', 2, { here: { x: 2566, z: 9643, level: 0 }, held: id => id === 23 ? 1 : 0 })).toMatchObject({ kind: 'resume', from: 2, inPlace: true });
        // No water and no cog, the blue tunnel, the rat area, the surface: the bank pass and the start tile.
        expect(resumeStart(r, 'Clock Tower', 1, { here: { x: 2612, z: 9639, level: 0 }, held: () => 0 })).toMatchObject({ kind: 'resume', from: 1, spent: [] });
        for (const here of [{ x: 2616, z: 9640, level: 0 }, { x: 2586, z: 9654, level: 0 }, { x: 2568, z: 3249, level: 0 }]) {
            const start = resumeStart(r, 'Clock Tower', 1, { here, held: water });
            expect(start).toMatchObject({ kind: 'resume', from: 1 });
            expect(start.kind === 'resume' && start.inPlace).toBeFalsy();
        }
        expect(resumeStart(r, 'Clock Tower', 5)).toMatchObject({ kind: 'resume', from: 5 });
        expect(resumeStart(r, 'Clock Tower', 8).kind).toBe('refuse');
    });
});

const tombState = (worldX: number, worldZ: number, points = 30, on = true) => ({ player: { worldX, worldZ }, prayers: { prayerPoints: points, activePrayers: Array.from({ length: 15 }, (_, i) => i === 14 && on) } });
test('the walk out of the tomb needs no prayer point, but no food either', () => {
    expect(tombWayOut(tombState(2543, 9818, 0, false), false)).toBe(true);
    expect(tombWayOut(tombState(2543, 9818, 0, false), true)).toBe(false);
    for (const [x, z] of [[2561, 9844], [2565, 3444], [2527, 3413], [2575, 9863]] as const) expect(tombWayOut(tombState(x, z), false)).toBe(false);
});

test('only a complete Waterfall account inside the falls still has its way out to play', () => {
    for (const [x, z] of [[2566, 9901], [2603, 9912], [2565, 9883], [2575, 9863]] as const) expect(leavesFallsAfterQuest('waterfall', true, { x, z })).toBe(true);
    expect(leavesFallsAfterQuest('waterfall', false, { x: 2566, z: 9901 })).toBe(false);
    expect(leavesFallsAfterQuest('arena', true, { x: 2566, z: 9901 })).toBe(false);
    expect(leavesFallsAfterQuest('waterfall', true, undefined)).toBe(false);
    for (const [x, z] of [[2511, 3463], [2527, 3413], [2543, 9818]] as const) expect(leavesFallsAfterQuest('waterfall', true, { x, z })).toBe(false);
});

test('the desert quests and Roving Elves go on from a started journal through the sweep', () => {
    for (const [slug, name] of [['golem', 'The Golem'], ['feud', 'The Feud'], ['roving', 'Roving Elves']] as const) {
        expect(questEntry(slug, name, 'started')).toEqual({ kind: 'run' });
    }
});

test('Holy Grail goes on in the Fisher realm without law runes', () => {
    const pack = (ids: readonly number[]) => (id: number) => ids.filter((i) => i === id).length;
    const titan = { x: 2793, z: 4722, level: 0 }, castle = { x: 2765, z: 4689, level: 1 }, restored = { x: 2649, z: 4684, level: 2 };
    expect(grailInPlace(4, titan, pack([15, 16, 35]))).toBe(3);
    expect(grailInPlace(8, castle, pack([16, 16]))).toBe(7);
    expect(grailInPlace(9, restored, pack([16, 19]))).toBe(8);
    // No Excalibur for the titan, no whistle for the way back, and a place with a road to the bank.
    expect(grailInPlace(4, titan, pack([15, 16]))).toBeUndefined();
    expect(grailInPlace(8, castle, pack([15]))).toBeUndefined();
    expect(grailInPlace(8, { x: 2742, z: 3235, level: 0 }, pack([16, 16]))).toBeUndefined();
});
