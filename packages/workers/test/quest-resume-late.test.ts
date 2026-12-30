import { bankedStage, caughtBeforeStart } from '../src/quest/resume';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    desertrescueStep, DIG_STAGES, digExtra, digFrom, digHeld, digInPlace, digJournalStage, digSpent, druidspiritFrom, druidspiritHeld, druidspiritJournalStage, druidspiritSpent,
    EADGAR_STAGES, eadgarFrom, eadgarHeld, eadgarJournalStage, eadgarSpent,
    fishingcompoFrom, fishingcompoJournalStage, itwatchtowerDirectFrom, itwatchtowerFrom, itwatchtowerJournalStage, itwatchtowerOgreTasks, QUEST_RESUME, REGICIDE_STAGES,
    regicideFrom, regicideHeld, regicideJournalStage, regicideMade, regicideSpent, resumeStart, sheepJournalStage, stageItemUsed, TROLL_STAGES, trollFrom,
    morttonOilLost, morttonSpent, SCORPION_OUTPOST_WEST, SCORPION_SEERS, trollHeld, trollJournalStage, TROLLLOVE_STAGES, trollloveFrom, trollloveHeld, trollloveJournalStage, trollloveSpent, vikingDrinksNext, vikingExtra, vikingHeld, vikingLost, vikingSpent, vikingStart, withoutSpent,
} from '../src/quest/resume';
import { morttonDosesNeeded, questLeftover } from '../src/quest/sweep-plan';
import { questPrepStage, type QuestPrepHandle } from '../src/quest/prep-utils';
import { eadgarGivesAgain } from '../src/quest/eadgar-store';
import { REPO_ROOT } from '../src/quest/types';

const QUESTS = 'vendor/rs-sdk/server/content/scripts/quests';

// A row asks a started quest whether it goes on where the account stands (QuestResume.inPlace) before its first walk to a
// bank, a shop or the coin farm. A quest with a closed place and no answer strands the row there: that walk finds no route.
// These quests give no answer. Whether each has a closed place is not checked. Remove a quest when it answers, and add none.
const NO_ANSWER = new Set(('blackknight crest death demon druid druidspirit drunkmonk eadgar gobdip hauntedmine horror itgronigen '
    + 'itwatchtower merlin misc murder prince routequest sheep troll trolllove').split(' '));

test('a quest that resumes says where it goes on in place', () => {
    const silent = Object.keys(QUEST_RESUME).filter((quest) => !QUEST_RESUME[quest]!.inPlace && !NO_ANSWER.has(quest));
    expect(silent).toEqual([]);
});

// Practice run 52693546069, seed 7: a lost connection at these tiles, then "kilron ladder unobserved at 2556,3267,0" and
// "manor fish food travel to 3111,3331 failed: precondition no route".
test('a login in West Ardougne, its sewer or the manor cellar goes on with the quest', () => {
    const start = (quest: 'elena' | 'haunted', name: string, stage: number, x: number, z: number, ids: number[], level = 0) => {
        const r = resumeStart(QUEST_RESUME[quest]!, name, stage, { here: { x, z, level }, held: id => (ids.includes(id) ? 1 : 0), varp: () => undefined });
        return r.kind === 'resume' && r.inPlace === true ? r.from : 'bank pass';
    };
    const cure = [1975, 1927, 231], elena = (stage: number, x: number, z: number, ids: number[], level = 0) => start('elena', 'Plague City', stage, x, z, ids, level);
    expect(elena(10, 2529, 3304, [1506, 1510, ...cure])).toBe(10);
    expect(elena(23, 2541, 3313, [1506, ...cure])).toBe(23);
    expect(elena(9, 2534, 9715, [1506, 1510, ...cure])).toBe(9);
    expect(elena(22, 2527, 3331, [1506, ...cure], 1)).toBe(22);
    expect(elena(27, 2538, 9671, [1506, 1503])).toBe(27);
    expect(elena(28, 2541, 9672, [])).toBe(28);
    // Outside, or without what the next stage takes, the sweep fetches it first.
    expect(elena(10, 2568, 3334, [1506, 1510, ...cure])).toBe('bank pass');
    expect(elena(23, 2541, 3313, [1506])).toBe('bank pass');
    expect(elena(9, 2534, 9715, [1510, ...cure])).toBe('bank pass');
    const ernest = (stage: number, x: number, z: number, ids: number[], level = 0) => start('haunted', 'Ernest the Chicken', stage, x, z, ids, level);
    expect(ernest(1, 3102, 9757, [271, 276])).toBe(1);
    expect(ernest(1, 3092, 3361, [271, 276, 277])).toBe(1);
    expect(ernest(1, 3107, 3360, [271, 275])).toBe(1);
    expect(ernest(30, 3104, 3361, [271, 276, 277], 1)).toBe(30);
    expect(ernest(1, 3107, 3360, [271])).toBe('bank pass');
    expect(ernest(1, 3110, 3331, [271, 276])).toBe('bank pass');
});

// The string literals of a server journal script in source order, as the client receives them: colour tags and |
// line breaks included.
function literals(file: string): string[] {
    const src = readFileSync(join(REPO_ROOT, QUESTS, file), 'utf8');
    return [...src.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
}

// A journal body made of the first literal that contains each part, in the order given.
function journal(file: string, ...parts: string[]): string {
    const all = literals(file);
    return parts.map((p) => {
        const hit = all.find((l) => l.includes(p));
        if (hit === undefined) throw Error(`${file}: no literal with ${p}`);
        return hit;
    }).join('');
}

// The STAGES (or ORDER) array literal of a generated quest script.
function scriptStages(slug: string, name = 'STAGES'): string[] {
    const src = readFileSync(join(REPO_ROOT, 'scripts/generated', `quest-${slug}.ts`), 'utf8');
    const m = src.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`));
    if (!m) throw Error(`quest-${slug}.ts has no ${name}`);
    return [...m[1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!);
}

test('the bank pass before the start keeps a parrot that is caught already', () => {
    const o = { journal: 'not started', wanted: () => false, tradeable: () => false };
    expect(questLeftover('eadgar', 3266, { ...o, held: [3266] })).toBe(false);
    expect(questLeftover('eadgar', 3266, { ...o, held: [] })).toBe(true);
});

test('a parrot that was caught before Eadgar\'s Ruse starts stays with the account', () => {
    // The server makes no alco-chunks while the pack or the bank holds the parrot (eadgar_zoo_keeper_aviary.rs2:49-53).
    const owns = (id: number) => (id === 3266 ? 1 : 0);
    expect(caughtBeforeStart('eadgar', owns)).toEqual({ held: [3266], spent: [2116, 2015], start: { x: 2899, z: 3429, level: 0 } });
    expect(caughtBeforeStart('eadgar', () => 0)).toBeUndefined();
    expect(caughtBeforeStart('troll', owns)).toBeUndefined();
});

describe('regicide resume', () => {
    const F = 'quest_regicide/scripts/regicide_journal.rs2';
    const struck = '@str@A courier has given me a message.||@str@King Lathas has asked me to re-enter the underground pass.||';

    test('the current paragraph names the stage; struck paragraphs and a truncated journal do not', () => {
        expect(regicideJournalStage(journal(F, '@dbl@A courier has given me'))).toBe(1);
        expect(regicideJournalStage(journal(F, '@dbl@King Lathas has asked me'))).toBe(2);
        expect(regicideJournalStage(struck + journal(F, '@dbl@I have met a elvish scout'))).toBe(3);
        expect(regicideJournalStage(struck + journal(F, '@dbl@Lord Iorwerth has offered the help'))).toBe(4);
        expect(regicideJournalStage(struck + journal(F, '@dbl@Lord Iorwerth has given me his pendant'))).toBe(5);
        expect(regicideJournalStage(struck + journal(F, "@dbl@The tracker didn't trust me"))).toBe(5);
        expect(regicideJournalStage(struck + journal(F, '@dbl@After proving that I was not'))).toBe(6);
        expect(regicideJournalStage(struck + journal(F, '@dbl@I have found some tracks'))).toBe(7);
        expect(regicideJournalStage(struck + journal(F, '@dbl@I asked the tracker about'))).toBe(8);
        expect(regicideJournalStage(struck + journal(F, '@dbl@Pushing my way through'))).toBe(9);
        expect(regicideJournalStage(struck + journal(F, '@dbl@I have found the camp of King Tyras'))).toBe(10);
        expect(regicideJournalStage(struck + journal(F, 'has given me a @dre@book'))).toBe(11);
        expect(regicideJournalStage(struck + journal(F, '@dbl@The bomb was quite hard'))).toBe(11);
        expect(regicideJournalStage(struck + journal(F, '@dbl@The chemist read the book'))).toBe(11);
        expect(regicideJournalStage(struck + journal(F, '@dbl@The catapult provided'))).toBe(12);
        expect(regicideJournalStage(struck + journal(F, 'has given me a @dre@message'))).toBe(13);
        expect(regicideJournalStage(struck + journal(F, '@dbl@When returning home I met an elf'))).toBe(14);
        expect(regicideJournalStage(journal(F, 'will send word'))).toBe(0);
        expect(regicideJournalStage(journal(F, 'I can start this quest by speaking to'))).toBe(0);
        expect(regicideJournalStage('@red@QUEST COMPLETE!')).toBe(15);
        expect(regicideJournalStage(struck)).toBeUndefined();
    });

    test('each stage maps to its start, spent and held items', () => {
        expect(scriptStages('regicide')).toEqual([...REGICIDE_STAGES]);
        expect([0, 1].map(regicideFrom)).toEqual([0, 0]);
        for (let s = 2; s <= 14; s++) expect(REGICIDE_STAGES[regicideFrom(s)!] as string).toBe(`j${s}`);
        expect(regicideFrom(15)).toBeUndefined();
        expect([0, 1, 11, 12, 13].map((s) => regicideSpent(s))).toEqual([[], [3206], [3206], [3206, 233, 1931, 3211, 1759],
            [3206, 233, 1931, 3211, 1759, 884, 841, 590, 952, 954]]);
        expect([3, 4, 5, 9, 11, 12, 13].map(regicideHeld)).toEqual([[], [3216, 3224], [3216, 3224, 3208],
            [3216, 3220, 3224, 3209, 3215], [3219, 3218, 3223, 3222, 3221, 3214, 3213, 3220, 3215, 3224, 3226, 3228], [], [3207]]);
        expect(resumeStart(QUEST_RESUME.regicide!, 'Regicide', 1)).toEqual({ kind: 'resume', from: 0, spent: [3206], held: [], extra: [] });
    });

    test('the held parts of the bomb show what the furnace, the still and the loom took', () => {
        const held = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        // Live MoreHaggis plan-54 started twice at 11 with the fused bomb (3219): each prep mined a second limestone.
        expect(regicideSpent(11, held(3219))).toEqual([3206, 233, 1931, 3211, 1759]);
        expect(regicideSpent(11, held(3214, 3224))).toEqual([3206, 233, 1931, 3211, 1759]);
        expect(regicideMade(11, held(3214, 3224))).toEqual({ lime: true, naphtha: false, cloth: true });
        // Quicklime still goes through the pestle into the pot, and naphtha alone shows no lime dust.
        expect(regicideSpent(11, held(3213))).toEqual([3206, 3211]);
        expect(regicideSpent(11, held(3221))).toEqual([3206]);
        expect(regicideSpent(5, held(3224))).toEqual([3206, 1759]);
        expect(regicideSpent(11, held())).toEqual([3206]);
        expect(regicideMade(12)).toEqual({ lime: true, naphtha: true, cloth: true });
    });

    test('a start at 11 stays where the bank pass ends: the script teleports to Falador first', () => {
        const here = { x: 2946, z: 3368, level: 0 };
        expect([10, 11, 12].map((s) => QUEST_RESUME.regicide!.start?.(s, () => 1, here))).toEqual([undefined, here, undefined]);
        // After a death with no part of the bomb left, the run crosses the pass first: it starts in Ardougne.
        expect(QUEST_RESUME.regicide!.start?.(11, () => 0, here)).toBeUndefined();
    });
});

describe('troll stronghold resume', () => {
    const F = 'quest_troll/scripts/troll_journal.rs2';
    test('each %troll_quest journal names its stage', () => {
        const promised = journal(F, 'I promised');
        expect(trollJournalStage(journal(F, 'I can start this quest by speaking to'))).toBe(0);
        expect(trollJournalStage(promised + journal(F, 'I have to defeat the'))).toBe(10);
        expect(trollJournalStage(promised + journal(F, 'I have defeated the Troll Champion', 'I have to find a way to get into the @dre@prison'))).toBe(20);
        expect(trollJournalStage(promised + journal(F, 'I have defeated the Troll Champion', 'I have found my way into the prison', "I've rescued Mad Eadgar"))).toBe(30);
        expect(trollJournalStage(journal(F, "I've rescued Godric", '.', 'I should return and tell'))).toBe(40);
        expect(trollJournalStage(journal(F, "I've rescued Godric", ' and Mad Eadgar', 'I should return and tell'))).toBe(41);
        expect(trollJournalStage(journal(F, 'QUEST COMPLETE!'))).toBe(50);
    });
    test('each stage maps to its start and held keys', () => {
        expect(scriptStages('troll')).toEqual([...TROLL_STAGES]);
        expect([0, 10, 20, 30, 40, 41, 50].map((s) => (trollFrom(s) === undefined ? undefined : TROLL_STAGES[trollFrom(s)!])))
            .toEqual([undefined, 'j10', 'j20', 'j30', 'j40', 'j41', undefined]);
        expect([10, 20, 30, 40, 41].map(trollHeld)).toEqual([[], [3135], [3136, 3137], [3137], []]);
    });
});

describe('nature spirit resume', () => {
    const F = 'quest_druidspirit/scripts/druidspirit_journal.rs2';
    test('each %druidspirit journal names its stage', () => {
        const cases: [string[], number][] = [
            [['I can start this quest by speaking to'], 0],
            [['I need to look for @dre@Filliman Tarlock'], 10],
            [["I can't really communicate with this"], 15],
            [['I think I need to convince this poor fellow'], 20],
            [['@dbl@Perhaps I should try to help'], 25],
            [["@dbl@I've found @dre@Filliman's journal"], 25],
            [['might need @dre@my help'], 30],
            [["spell but I need to be @dre@blessed"], 35],
            [["@str@I've been blessed at the temple", "@dbl@I need to collect '@dre@something of nature.@dbl@'"], 40],
            [["@str@I've been blessed at the temple", "@str@I've cast the bloom spell", "@dbl@I need to collect '@dre@something of nature.@dbl@'"], 45],
            [["@str@I've cast the bloom spell", '@str@I collected a Mort Myre Fungi', "I need to find '@dre@Something with faith"], 50],
            [['@str@I managed to get all the required', 'asked me to meet him in his'], 60],
            [['@str@I entered Fillimans grotto', 'asked me to meet him in his'], 65],
            [['@str@I entered Fillimans grotto', 'asked me to get a @dre@silver sickle'], 70],
            [['@str@I entered Fillimans grotto', 'I need to take this @dre@silver sickle'], 70],
            [['@str@Filliman has blessed the silver sickle', 'to make the swamp bloom'], 75],
            [['@str@I cast the bloom spell in the swamp', 'natures bounty'], 80],
            [['@str@I collected some bloomed items from the swamp.|', "perhaps this|will help"], 85],
            [['into a druid pouch', 'asked me to kill @dre@three ghasts@dbl@.'], 90],
            [['asked me to kill @dre@three ghasts@dbl@.|', "killed @dre@one@dbl@ ghast"], 95],
            [['asked me to kill @dre@three ghasts@dbl@.|', "killed @dre@two@dbl@ ghasts"], 100],
            [["@str@I've killed three ghasts now", 'that I\'ve killed the @dre@three ghasts'], 105],
        ];
        for (const [parts, stage] of cases) expect([parts[0], druidspiritJournalStage(journal(F, ...parts))]).toEqual([parts[0], stage]);
        expect(druidspiritJournalStage('@red@QUEST COMPLETE!')).toBe(110);
    });
    test('the script goes on from each started stage and the sweep fetches its quest items', () => {
        expect([0, 5, 10, 25, 55, 105, 110].map(druidspiritFrom)).toEqual([undefined, undefined, 10, 25, 55, 105, undefined]);
        expect(QUEST_RESUME.druidspirit?.from).toBe(druidspiritFrom);
        // The grotto turns the silver sickle into the blessed sickle at 75.
        expect([70, 75].map(stage => druidspiritSpent(stage))).toEqual([[], [2961]]);
        // A death took the blessed sickle: the quest needs a silver one again until the third ghast is dead.
        const none = () => 0, one = () => 1;
        expect([75, 90, 100, 105].map(stage => druidspiritSpent(stage, none))).toEqual([[], [], [], [2961]]);
        expect([75, 100].map(stage => druidspiritSpent(stage, one))).toEqual([[2961], [2961]]);
        // A banked one asks for no silver one, and the bank pass takes it.
        const banked = (id: number) => bankedStage(QUEST_RESUME.druidspirit!, 90, () => 0, [{ id, count: 1 }]);
        expect([banked(2963).spent, banked(995).spent]).toEqual([[2961], []]);
        expect(banked(2963).held).toContain(2963);
        expect([20, 25, 40, 55, 70, 80, 85, 95].map(stage => druidspiritHeld(stage))).toEqual([
            [], [2967], [2968, 2969], [2970, 2969, 2968], [], [2963, 2957], [2963, 2957, 2970, 2972, 2974], [2963, 2958, 2957],
        ]);
        // The last charge leaves the empty pouch, which the script fills again. A pouch in the pack needs no bank trip.
        expect([2958, 2957].map(pouch => druidspiritHeld(90, id => (id === pouch ? 1 : 0)))).toEqual([[2963, 2958], [2963, 2957]]);
        const script = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-druidspirit.ts'), 'utf8');
        // The pouch comes after the stage, so a planned stop waits from the Search to the pouch. A later run takes the one on the floor.
        const order = ['holdStop({ calm: true })', "'grotto search 2'", 'q.has(ITEM.pouchEmpty), 60', 'reach(75)', 'talk.safePoint()', 'await grottoRestock(q'].map(part => script.indexOf(part));
        expect(order).toEqual(order.toSorted((a, b) => a - b));
        expect(order[0]).toBeGreaterThan(0);
        expect(script).toMatch(/if \(!q\.has\(ITEM\.pouch\)\) \{\n\s+await fillPouch\(\);/);
        expect(script).toContain("const S = q.stageFrom('NS_FROM');");
    });
});

describe("eadgar's ruse resume", () => {
    const F = 'quest_eadgar/scripts/eadgar_journal.rs2';
    test('each %eadgar_quest journal names its stage', () => {
        const pre = journal(F, 'Sanfew asked me');
        const cases: [string[], number][] = [
            [['I need to find out where to get @dre@Goutweed - Mad'], 10], [['I should ask the'], 15], [['a tasty human@dbl@ for'], 20],
            [['I need to bring Eadgar'], 30], [['hide the parrot'], 50], [['rest of Mad Eadgar'], 60],
            [['I made the Troll potion. I should go'], 80], [['I need to make a troll truth potion'], 80],
            [['fetch the parrot back from the @dre@'], 85], [['I fetched the parrot back', '.|@dbl@I should go tell Eadgar.'], 86],
            [['I should give the fake man'], 87], [['key to the storeroom @dbl@'], 90], [['I should sneak in'], 100],
            [['I snuck into the storeroom'], 101],
        ];
        for (const [parts, stage] of cases) expect([parts[0], eadgarJournalStage(pre + journal(F, ...parts))]).toEqual([parts[0], stage]);
        const items = journal(F, 'fake human @dbl@to give') + '@dre@';
        expect(eadgarJournalStage(pre + items + '|Some Dirty Clothes')).toBe(70);
        expect(eadgarJournalStage(pre + items + '|Logs|3 raw chickens|Some Dirty Clothes')).toBe(71);
        expect(eadgarJournalStage(journal(F, 'I can start this quest by speaking to'))).toBe(0);
        expect(eadgarJournalStage('@red@QUEST COMPLETE!')).toBe(110);
    });
    test('each stage maps to its start, spent and held items', () => {
        expect(scriptStages('eadgar')).toEqual([...EADGAR_STAGES]);
        for (const s of [10, 15, 20, 30, 50, 60, 70, 71, 80, 85, 86, 87, 90, 100, 101]) expect(EADGAR_STAGES[eadgarFrom(s)!] as string).toBe(`j${s}`);
        expect([0, 110].map(eadgarFrom)).toEqual([undefined, undefined]);
        // At 71 Eadgar still owes part of the grain or the chickens, so the sweep stages them.
        expect([0, 10, 70, 71, 80].map(s => eadgarSpent(s))).toEqual([[], [2116, 2015], [2116, 2015, 1947, 2138], [2116, 2015], [2116, 2015, 1947, 2138]]);
        // A death took the parrot: the chunks and the vodka catch a new one, until Eadgar has seen it.
        expect([10, 20, 30, 50, 60].map(s => eadgarSpent(s, () => 0))).toEqual([[], [], [], [2116, 2015], [2116, 2015]]);
        expect([10, 20, 30].map(s => eadgarSpent(s, id => id === 3266 ? 1 : 0))).toEqual([[2116, 2015], [2116, 2015], [2116, 2015]]);
        // Eadgar has caught the lost parrot at 50, and he has another fake man at 87. Burntmeat takes only one in the pack.
        const none = () => 0, owned = () => 1;
        expect([10, 30, 50, 60, 86, 87, 90].map(s => eadgarGivesAgain(s, none))).toEqual([undefined, undefined, 3266, undefined, undefined, 3268, undefined]);
        expect([50, 87].map(s => eadgarGivesAgain(s, owned))).toEqual([undefined, undefined]);
        expect(eadgarHeld(71)).toEqual([3264, 3267]);
        expect([10, 60, 80, 86, 87, 90, 100, 101].map(eadgarHeld)).toEqual([[3266, 3264], [3264, 3267], [3264, 3265], [3266], [3268], [3269, 2146], [], [3261]]);
    });
});

describe('troll romance resume', () => {
    const F = 'quest_troll_love/scripts/troll_love_journal.rs2';
    test('each %troll_love journal names its stage', () => {
        const pre = journal(F, 'I have spoken to Ug', 'Aga.|');
        const cases: [string, number][] = [['I should speak to @dre@Aga', 5], ['I should ask someone about', 10], ['I should talk to @dre@Dunstan', 15],
            ['I need some @dre@yew', 20], ['I need to get @dre@wax', 22], ['I need to get the @dre@Trollweiss', 25], ['I should give the @dre@Trollweiss', 30],
            ['I have to defeat @dre@Arrg', 35], ['to get my reward', 40], ['QUEST COMPLETE!', 45]];
        for (const [part, stage] of cases) expect([part, trollloveJournalStage(pre + journal(F, part))]).toEqual([part, stage]);
        expect(trollloveJournalStage(journal(F, 'I can start this quest by speaking to'))).toBe(0);
    });
    test('each stage maps to its start, spent and held items', () => {
        expect(scriptStages('trolllove')).toEqual([...TROLLLOVE_STAGES]);
        expect([5, 10, 15, 20, 22, 25, 30, 35, 40].map((s) => TROLLLOVE_STAGES[trollloveFrom(s)!]))
            .toEqual(['aga', 'tenzing', 'dunstan', 'dunstan-back', 'wax', 'cave', 'flower', 'arrg', 'ugend']);
        expect([0, 45].map(trollloveFrom)).toEqual([undefined, undefined]);
        expect([20, 22, 25].map(s => trollloveSpent(s))).toEqual([[], [1517, 2351, 954], [1517, 2351, 954, 30, 1939]]);
        expect([20, 22, 25, 30].map(trollloveHeld)).toEqual([[], [4083, 4085], [4083, 4085, 4084], [4083, 4085, 4084, 4086]]);
    });
    test('a sled or a flower that a death took asks for the materials again, and a lost sled starts at Dunstan', () => {
        const has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        expect([22, 25, 30].map(s => trollloveSpent(s, has()))).toEqual([[], [], []]);
        expect(trollloveSpent(22, has(4083))).toEqual([1517, 2351, 954]);
        expect(trollloveSpent(25, has(4083))).toEqual([1517, 2351, 954]);
        expect(trollloveSpent(25, has(4083, 4085))).toEqual([1517, 2351, 954, 30, 1939]);
        expect([trollloveSpent(25, has(4084)), trollloveSpent(30, has(4086)), trollloveSpent(30, has(4084)), trollloveSpent(35, has())]).toEqual(Array(4).fill([1517, 2351, 954, 30, 1939]));
        const start = QUEST_RESUME.trolllove!.start!;
        expect([22, 25, 30].map(s => start(s, has()))).toEqual(Array(3).fill({ x: 2921, z: 3570, level: 0 }));
        expect([start(20, has()), start(25, has(4084)), start(30, has(4086)), start(35, has())]).toEqual([undefined, undefined, undefined, undefined]);
    });
    test('a plan, a dart tip or a dart that a death took is made again', () => {
        const has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        const { desertrescue } = QUEST_RESUME;
        // The slave clothes, the dart (1849), the tip (1853), the plans (1850) and the key (1852) of The Tourist Trap.
        const slave = [1844, 1845, 1846];
        expect([desertrescue!.spent!(14, has(...slave, 1853)), desertrescue!.spent!(14, has(...slave)), desertrescue!.spent!(10, has(1844, 1846)), desertrescue!.spent!(27, has())])
            .toEqual([[1833, 1835, 1837, 2347, 2349], [1833, 1835, 1837], [], desertrescue!.spent!(27)]);
        expect(([[15, 1849], [15, 1853], [15, 1850], [15, 1852], [14, 1850], [12, 1850], [12, 1852], [11, 1852], [16, 0], [13, 1850]] as const).map(([s, id]) => desertrescueStep(s, has(id))))
            .toEqual([15, 14, 13, 11, 13, 12, 11, 11, 16, 13]);
        expect([desertrescue!.held!(14, has(1853)).includes(1850), desertrescue!.held!(14, has()).includes(1850)]).toEqual([false, true]);
    });
    test('Shades of Mort\'ton keeps the hammer and a second dose while the sacred oil is lost', () => {
        const has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        for (const stage of [60, 65, 70, 75]) expect([stage, morttonSpent(stage, has()).includes(2347)]).toEqual([stage, false]);
        for (const oil of [3432, 3430, 3438]) expect(morttonSpent(70, has(oil))).toContain(2347);
        expect(morttonSpent(80, has())).toContain(2347);
        // The ashes stay a need while the serum is too little: 3410 holds three doses, 3414 one.
        const ashes = (stage: number, ...ids: number[]) => !morttonSpent(stage, has(3432, ...ids)).includes(592);
        expect([ashes(10), ashes(45), ashes(65), ashes(80), ashes(45, 3414), ashes(45, 3410), ashes(65, 3414), ashes(85)])
            .toEqual([true, true, true, true, true, false, false, false]);
        expect([[55, false], [65, false], [65, true], [80, true]].map(([s, lost]) => morttonDosesNeeded(s as number, lost as boolean))).toEqual([2, 1, 2, 1]);
    });
});

describe('fishing contest resume', () => {
    const F = 'quest_fishingcompo/scripts/fishingcompo_journal.rs2';
    test('a stop inside the contest goes on there with the rod and the worm or the carp', () => {
        const fc = QUEST_RESUME.fishingcompo!;
        const at = (x: number, z: number, ids: readonly number[]) => ({ here: { x, z, level: 0 }, held: (id: number) => (ids.includes(id) ? 1 : 0) });
        const inPlace = { kind: 'resume', spent: [], held: [], extra: [], inPlace: true } as const;
        expect(resumeStart(fc, 'Fishing Contest', 3, at(2638, 3446, [307, 313, 25]))).toEqual({ ...inPlace, from: 3 });
        expect(resumeStart(fc, 'Fishing Contest', 3, at(2638, 3446, [307, 313, 338]))).toEqual({ ...inPlace, from: 3 });
        expect(resumeStart(fc, 'Fishing Contest', 2, at(2641, 3440, [307, 313, 25, 1550]))).toEqual({ ...inPlace, from: 2 });
        // Behind the gate and not entered: the fee, the worm, the rod and the garlic are all that the contest asks for.
        const entered = { here: { x: 2642, z: 3442, level: 0 }, held: (id: number) => (id === 995 ? 5 : [307, 313, 25, 1550].includes(id) ? 1 : 0) };
        expect(resumeStart(fc, 'Fishing Contest', 1, entered)).toEqual({ ...inPlace, from: 1 });
        expect(resumeStart(fc, 'Fishing Contest', 1, at(2642, 3442, [307, 313, 25, 1550]))).toMatchObject({ kind: 'resume', from: 1, held: [27, 25] });
    });
    test('a stop outside the contest, or in it without the kit, goes back in through the gate', () => {
        const fc = QUEST_RESUME.fishingcompo!;
        const at = (x: number, z: number, ids: readonly number[]) => ({ here: { x, z, level: 0 }, held: (id: number) => (ids.includes(id) ? 1 : 0) });
        expect(resumeStart(fc, 'Fishing Contest', 3, at(3222, 3218, [307, 313, 25]))).toEqual({ kind: 'resume', from: 3, spent: [995, 952, 1550], held: [27, 25], extra: [] });
        expect(resumeStart(fc, 'Fishing Contest', 3, at(3222, 3218, [307, 313, 338]))).toEqual({ kind: 'resume', from: 3, spent: [995, 952, 1550], held: [27, 338], extra: [] });
        expect(resumeStart(fc, 'Fishing Contest', 2, at(3222, 3218, []))).toEqual({ kind: 'resume', from: 2, spent: [995], held: [27], extra: [] });
        expect(resumeStart(fc, 'Fishing Contest', 2, at(2641, 3440, [307, 313, 25]))).toMatchObject({ kind: 'resume', from: 2 });
        // Morris lets nobody in without the pass, and the dwarf has another one.
        expect([1, 2, 3].map(stage => fc.start!(stage, n => (n === 25 ? 1 : 0)))).toEqual(Array(3).fill({ x: 2820, z: 3487, level: 0 }));
        // With the worm or the carp the run goes to the gate, without them to the loose railing.
        expect([25, 338, 0].map(id => fc.start!(3, n => (n === id || n === 27 ? 1 : 0)))).toEqual([{ x: 2645, z: 3459, level: 0 }, { x: 2645, z: 3459, level: 0 }, { x: 2660, z: 3505, level: 0 }]);
        const src = readFileSync('scripts/generated/quest-fishingcompo.ts', 'utf8');
        const order = ['another competition pass', 'if (FROM < 4 && !inside() && !bait()) {', "q.talk('bonzo'", 'if (FROM < 3) {', "q.step('garlic'", 'if (FROM < 4) {', 'returnFishingContestTrophy(q)'];
        expect(order.map((text) => src.lastIndexOf(text)).every((at, i, all) => at > 0 && (i === 0 || at > all[i - 1]!))).toBe(true);
    });
    test('a stage item that the way to the bank used makes the sweep read the journal again', () => {
        const key = 3135;
        const has = (n: number) => (id: number) => (id === key ? n : 0);
        expect(stageItemUsed(QUEST_RESUME.troll!.held!(20), has(1), has(0))).toBe(true);
        expect(stageItemUsed(QUEST_RESUME.troll!.held!(20), has(1), has(1))).toBe(false);
        expect(stageItemUsed(QUEST_RESUME.troll!.held!(20), has(0), has(0))).toBe(false);
        const sweep = readFileSync('packages/workers/src/quest/sweep.ts', 'utf8');
        const moved = sweep.indexOf('if (resumed && stageItemUsed(held, heldAtEntry'), start = sweep.indexOf('const resumeTile = resumed?.resume.start');
        expect(moved).toBeGreaterThan(0);
        expect(start).toBeGreaterThan(moved);
    });
    test('each %fishingcompo journal names its stage, and each started stage has a way on', () => {
        const pre = journal(F, '@str@The Dwarves will let me');
        expect(fishingcompoJournalStage(journal(F, 'I can start this quest by speaking to'))).toBe(0);
        expect(fishingcompoJournalStage(pre + journal(F, 'Fishing Contest Pass@dbl@'))).toBe(1);
        expect(fishingcompoJournalStage(pre + journal(F, 'next to the willow'))).toBe(2);
        expect(fishingcompoJournalStage(pre + journal(F, 'next to the pipes'))).toBe(3);
        expect(fishingcompoJournalStage(pre + journal(F, '@str@I easily won', 'I should take the @dre@Trophy'))).toBe(4);
        expect(fishingcompoJournalStage(journal(F, 'I scared away a vampire', 'QUEST COMPLETE!'))).toBe(5);
        expect([1, 2, 3, 4].map(fishingcompoFrom)).toEqual([1, 2, 3, 4]);
        const fc = QUEST_RESUME.fishingcompo!;
        expect(resumeStart(fc, 'Fishing Contest', 1)).toEqual({ kind: 'resume', from: 1, spent: [], held: [27], extra: [] });
        // At 1 the run goes on outside the loose railing of McGrubor's Wood, with the worm that it dug.
        expect(fc.held!(1, (id) => (id === 25 ? 1 : 0))).toEqual([27, 25]);
        expect([fc.start!(1, (id) => (id === 27 ? 1 : 0)), fc.start!(4, () => 0)]).toEqual([{ x: 2660, z: 3505, level: 0 }, undefined]);
        // Without the trophy the run needs the pass once more, for the spare one of Bonzo.
        expect([fc.held!(4, () => 0), fc.held!(4, () => 1)]).toEqual([[26, 27], [26]]);
        expect(resumeStart(fc, 'Fishing Contest', 4)).toEqual({ kind: 'resume', from: 4, spent: [952, 307, 313, 1550, 995], held: [26], extra: [] });
    });
});

describe('sheep shearer resume', () => {
    test('the balls still owed name the stage; every started stage skips the quest offer', () => {
        const pre = '@str@I asked Farmer Fred, near Lumbridge, for a quest. Fred|@str@said he\'d pay me for shearing his sheep for him!||';
        expect(sheepJournalStage(`${pre}@dbl@I need to collect 20 more @dre@balls of wool.`)).toBe(1);
        expect(sheepJournalStage(`${pre}@dbl@I need to collect 1 more @dre@balls of wool.`)).toBe(20);
        expect(sheepJournalStage('@dbl@I can start this quest by speaking to @dre@Farmer Fred @dbl@at his|')).toBe(0);
        expect(sheepJournalStage('@red@QUEST COMPLETE!')).toBe(22);
        const sheep = QUEST_RESUME.sheep!;
        expect([0, 1, 7, 20].map((s) => sheep.from!(s))).toEqual([undefined, 1, 1, 1]);
        expect(resumeStart(sheep, 'Sheep Shearer', 7)).toEqual({ kind: 'resume', from: 1, spent: [], held: [], extra: [] });
    });
});

describe('dig site resume', () => {
    test('keep a cut opal or a spare uncut gem until the third exam handoff', () => {
        for (const stage of [2, 3, 4]) {
            expect(digHeld(stage)).toContain(1609);
            expect(digHeld(stage)).toContain(1625);
        }
        expect(digHeld(5)).not.toContain(1609);
    });
    const F = 'quest_itexam/scripts/itexam_journal.rs2';
    test('each %itexamlevel journal names its stage', () => {
        const pre = journal(F, '@str@I should speak to the Examiner');
        expect(digJournalStage(journal(F, 'I can start this quest by speaking to'))).toBe(0);
        expect(digJournalStage(pre + journal(F, '|@dbl@I should take the @dre@letter'))).toBe(1);
        expect(digJournalStage(pre + journal(F, '|@dbl@I need to return the @dre@letter'))).toBe(1);
        expect(digJournalStage(pre + journal(F, 'study for my first exam'))).toBe(2);
        expect(digJournalStage(pre + journal(F, 'study for my second exam'))).toBe(3);
        expect(digJournalStage(pre + journal(F, 'study for my third exam'))).toBe(4);
        expect(digJournalStage(pre + journal(F, '|@dbl@I need a find from the site'))).toBe(5);
        expect(digJournalStage(pre + journal(F, '|@str@I need a find from the site', '|@dbl@I need to @dre@investigate'))).toBe(6);
        expect(digJournalStage(pre + journal(F, '|@str@I need to investigate', '|@dbl@I need to ignite'))).toBe(7);
        expect(digJournalStage(pre + journal(F, '|@str@I need to ignite', '|@dbl@I should look for an interesting'))).toBe(8);
        expect(digJournalStage(pre + journal(F, '|@str@I need a find from the site'))).toBeUndefined();
    });
    test('each stage starts at its block (benches: extra:sweep-dig-resume-*)', () => {
        expect(scriptStages('dig', 'ORDER')).toEqual([...DIG_STAGES]);
        expect([1, 2, 3, 4, 5, 6, 7, 8].map((s) => DIG_STAGES[digFrom(s)!])).toEqual(['', 'errands', 'e2', 'e3', 'talisman', 'cave', 'ignite', 'tablet']);
        expect([0, 9].map(digFrom)).toEqual([undefined, undefined]);
        expect([1, 5, 8].map((s) => digHeld(s))).toEqual([[682, 683, 669], [669, 670, 676, 681, 696, 702, 703, 704, 973], [699]]);
    });
    const pack = (...ids: number[]) => (id: number) => ids.filter((i) => i === id).length;
    test('the caves need only the rope, the vial and the charcoal that the pack has not used', () => {
        const kit = [954, 954, 229, 973, 233, 590];
        // The kit has two ropes; `extra` names the one that a stage still needs.
        const need = (stage: number, ...ids: number[]) => [...kit.filter((id) => !digSpent(stage, pack(...ids)).includes(id)), ...digExtra(stage, pack(...ids)).map((i) => i.id)];
        expect(digSpent(5, pack())).toEqual([]);
        // A death took the pack: everything again.
        expect(need(6)).toEqual(kit);
        expect(need(6, 954, 703, 704, 590)).toEqual([590, 954]);
        expect(need(6, 954, 954, 702)).toEqual([954, 954, 973, 233, 590]);
        expect([need(7), need(8)]).toEqual([[590], []]);
    });
    test('a way to the bank leaves the rope of winch 1 and the charcoal with the account', () => {
        // Cut sweep 52781591218 seed 7: the bank pass stored the last rope, and the run with the compound took none.
        expect(digSpent(6, pack(954, 676, 709, 708, 973))).toContain(954);
        expect(digExtra(6, pack(954, 676, 709, 708, 973))).toEqual([{ id: 954, count: 1 }]);
        expect(digHeld(6, pack(954, 973))).toContain(973);
        expect(digExtra(6, pack(707))).toEqual([{ id: 954, count: 1 }]);
        expect(digExtra(6, pack(707, 954))).toEqual([{ id: 954, count: 1 }]);
        expect(digHeld(6, pack(704, 973))).not.toContain(973);
        // The specimen tray gives charcoal only to an account with the jar (area_digsite.rs2 [oploc2,specimen_tray]).
        expect([digHeld(6, pack()), digHeld(6, pack(973)), digHeld(6, pack(704))].map((ids) => ids.includes(669))).toEqual([true, false, false]);
        expect([5, 7, 8].map((s) => digExtra(s, pack(954)))).toEqual([[], [], []]);
        // The kit loses its two ropes, and the one that the stage still needs stays: the bank pass keeps it or takes it.
        const kit = new Map([[954, 2], [1978, 1], [590, 1]]);
        expect(withoutSpent(kit, digSpent(6, pack(707)), digExtra(6, pack(707)))).toEqual(new Map([[590, 1], [954, 1]]));
        // Goblin Diplomacy names its two mails in the same way.
        const { spent, extra } = QUEST_RESUME.gobdip!;
        expect([...withoutSpent(new Map([[288, 3], [1769, 1]]), spent!(3), extra!(3))]).toEqual([[288, 2]]);
        const banked = bankedStage(QUEST_RESUME.dig!, 6, pack(707), [{ id: 954, count: 5 }, { id: 707, count: 1 }]);
        expect(banked.extra).toEqual([{ id: 954, count: 1 }]);
    });
    test('a stop in a cave goes on there with what the rest of it takes', () => {
        const dug = { x: 3353, z: 9818 }, bricks = { x: 3379, z: 9826 }, blown = { x: 3368, z: 9767 }, examiner = { x: 3361, z: 3341 };
        expect(digInPlace(6, dug, pack(590, 703))).toBe(5);
        expect(digInPlace(6, dug, pack(590))).toBeUndefined();
        expect(digInPlace(7, bricks, pack(590))).toBe(6);
        expect(digInPlace(7, bricks, pack())).toBeUndefined();
        expect(digInPlace(8, blown, pack())).toBe(7);
        expect(digInPlace(5, dug, pack(590, 703))).toBeUndefined();
        expect(digInPlace(8, examiner, pack(699))).toBeUndefined();
    });
});

describe('watch tower resume', () => {
    const F = 'quest_itwatchtower/scripts/itwatchtower_journal.rs2';
    test('the current stage line names 1 and 11; a struck first line does not name 1', () => {
        const struck = journal(F, '@str@I accepted the challenge');
        expect(itwatchtowerJournalStage(journal(F, '@dbl@I accepted the challenge', 'I found some @dre@fingernails'))).toBe(1);
        expect(itwatchtowerJournalStage(struck + journal(F, 'deal with the tribal ogres'))).toBe(2);
        expect(itwatchtowerJournalStage(struck + journal(F, 'throw the @dre@lever'))).toBe(11);
        expect(itwatchtowerJournalStage(struck)).toBeUndefined();
        expect([1, 2, 5, 10, 11].map(itwatchtowerFrom)).toEqual([1, undefined, undefined, undefined, 11]);
        // The direct run after watchtower-prep goes on from every started stage; the complete journal (13) refuses.
        expect([0, 1, 2, 3, 6, 10, 11, 13].map(itwatchtowerDirectFrom)).toEqual([undefined, 1, 2, 3, 6, 10, 11, undefined]);
        expect(resumeStart(QUEST_RESUME.itwatchtower!, 'Watch Tower', 1)).toEqual({ kind: 'resume', from: 1, spent: [], held: [2384], extra: [] });
    });
    test('the stage-2 journal names each ogre task as open, asked or done', () => {
        const head = journal(F, '@str@I accepted the challenge', 'deal with the tribal ogres');
        expect(itwatchtowerOgreTasks(journal(F, '@str@I accepted the challenge'))).toBeUndefined();
        expect(itwatchtowerOgreTasks(head)).toEqual({ og: 'open', grew: 'open', toban: 'open' });
        // Live IronHaggis plan-63: all three asked, no bone held.
        const asked = head + journal(F, 'retrieve his stolen gold', 'one of Gorad\'s teeth.', 'bones of an adult dragon.');
        expect(itwatchtowerOgreTasks(asked)).toEqual({ og: 'asked', grew: 'asked', toban: 'asked' });
        const held = head + journal(F, 'I have Og\'s @dre@stolen gold', 'I have the @dre@dragon bones');
        expect(itwatchtowerOgreTasks(held)).toEqual({ og: 'asked', grew: 'open', toban: 'asked' });
        const done = head + journal(F, 'I returned Og\'s stolen gold.', 'I knocked out one of Gorad\'s teeth', 'I gave the bones to Toban.');
        expect(itwatchtowerOgreTasks(done)).toEqual({ og: 'done', grew: 'done', toban: 'done' });
    });
});

describe('the journal stage for a prep', () => {
    // The quest list shows a started quest in yellow, a complete one in green and any other in red (quest-status.ts).
    const handle = (colour: number) => ({
        s: { client: { ingame: true, ifType: () => ({ colour }) } },
        waitUntil: async (f: () => boolean) => f(),
    }) as unknown as QuestPrepHandle;
    const read = (async () => 11) as never;
    const unread = (async () => { throw Error('regicide stage unobserved within deadline'); }) as never;

    test('only a started quest opens its journal', async () => {
        expect(await questPrepStage(handle(0xf8f800), 'regicide', read)).toBe(11);
        expect(await questPrepStage(handle(0xf80000), 'regicide', read)).toBe(0);
        expect(await questPrepStage(handle(0x00f800), 'regicide', read)).toBe(15);
    });

    test('a started quest with no stage read counts as its first stage, so nothing is taken but the start item', async () => {
        expect(await questPrepStage(handle(0xf8f800), 'regicide', unread)).toBe(1);
        expect(await questPrepStage(handle(0xf80000), 'regicide', unread)).toBe(0);
    });
});

test('Troll Stronghold goes on in place from the first rocks to the arena', () => {
    const boots = (id: number) => (id === 3105 ? 1 : 0), resume = QUEST_RESUME.troll!;
    const start = (stage: number, x: number, z: number, held = boots) => resumeStart(resume, 'Troll Stronghold', stage, { here: { x, z, level: 0 }, held });
    // Before the first rocks, on the pass above them, and in the arena.
    for (const [x, z] of [[2880, 3596], [2856, 3611], [2856, 3613], [2877, 3622], [2864, 3621], [2896, 3618], [2912, 3618]] as const) {
        expect(start(10, x, z)).toMatchObject({ kind: 'resume', from: trollFrom(10)!, inPlace: true });
    }
    expect(start(41, 2877, 3622)).not.toHaveProperty('inPlace');
    expect(start(10, 2877, 3622, () => 0)).not.toHaveProperty('inPlace');
    expect(start(10, 2880, 3594)).not.toHaveProperty('inPlace');
});

test('Troll Stronghold goes on in place on the top floor until the prison door has taken its key', () => {
    const start = (stage: number, x: number, z: number, level: number, prayer = 83, held = (_id: number) => 0, hp = 83) => resumeStart(QUEST_RESUME.troll!, 'Troll Stronghold', stage, { here: { x, z, level }, held, vitals: { prayer, hp, maxHp: 83, magic: 45 } });
    expect(start(20, 2829, 10086, 2)).toMatchObject({ kind: 'resume', from: TROLL_STAGES.indexOf('inside'), inPlace: true });
    // With too few prayer points for the general the account leaves for an altar, unless it holds the key.
    expect(start(20, 2829, 10086, 2, 3)).not.toHaveProperty('inPlace');
    expect(start(20, 2829, 10086, 2, 3, (id) => Number(id === 3135))).toMatchObject({ inPlace: true });
    // Under half the hitpoints with no shark it leaves only when it can cast Falador Teleport.
    expect(start(20, 2829, 10086, 2, 83, (id) => ([563, 556, 555].includes(id) ? 3 : 0), 41)).not.toHaveProperty('inPlace');
    expect(start(20, 2829, 10086, 2, 83, () => 0, 41)).toMatchObject({ inPlace: true });
    expect(start(20, 2829, 10086, 2, 83, (id) => Number(id === 385), 41)).toMatchObject({ inPlace: true });
    // The prison door opens without a key from stage 30 on, so the usual way out works.
    expect(start(30, 2829, 10086, 2)).not.toHaveProperty('inPlace');
    expect(start(20, 2829, 10086, 1)).not.toHaveProperty('inPlace');
});

test("one dose of sacred oil makes no pyre logs, so the oil counts as lost (mortton_pyre.rs2 takes 2 doses)", () => {
    const has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
    expect(morttonOilLost(65, has(3436))).toBe(true);
    expect(morttonOilLost(65, has(3434))).toBe(false);
    expect(morttonOilLost(75, has(3438))).toBe(false);
});

test('a Scorpion Catcher resume without any cage goes to Thormac, and a banked cage comes along', () => {
    const r = QUEST_RESUME.scorpion!, none = () => 0, has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
    expect(r.held!(2, none)).toEqual([456, 457, 458, 459, 460, 461, 462, 463]);
    expect(r.held!(2, has(462))).toEqual([]);
    expect(r.held!(1, none)).toEqual([456]);
    expect(r.start!(2, none, undefined as never)).toEqual(SCORPION_SEERS);
    expect(r.start!(2, has(456), undefined as never)).toEqual(SCORPION_OUTPOST_WEST);
});

test('a Fremennik Trials resume keeps the goods for what a death took', () => {
    const has = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0), all = [995, 1917, 1965, 1942, 1957, 383];
    expect(vikingSpent(5, has(3690, 3712, 3713))).toEqual(all);
    expect(vikingSpent(5, has(3712, 3713))).toEqual([]);
    expect(vikingSpent(5, has(3690, 3712))).toEqual([995, 1965, 1942, 1957, 383]);
    expect(vikingSpent(5, has(3690, 3711))).toEqual(all);
    expect(vikingSpent(6, has(3690))).toEqual(all);
    expect(vikingSpent(6, has())).toEqual([]);
    // Peer's door is the start of 7, and he banks the pack: the tools stay in the bank. No walk leads to the stage of the longhall.
    expect(vikingSpent(7, has())).toEqual([...all, 590, 1359, 946]);
    expect(vikingHeld(7)).toEqual([]);
    expect(vikingStart(7)).toEqual({ x: 2634, z: 3668, level: 0 });
    expect(vikingLost(5, has(3690, 3712, 3714))).toEqual({ lyre: false, keg: false, cracker: false });
    // The Reveller's keg of beer comes after the cracker is in the pipe, and it can hold the low-alcohol beer already.
    expect(vikingLost(5, has(3690, 3711, 3712))).toEqual({ lyre: false, keg: false, cracker: false });
    expect(vikingLost(5, has(3690, 3711))).toEqual({ lyre: false, keg: false, cracker: false });
    expect(vikingLost(4, has(3690, 3711))).toEqual({ lyre: false, keg: true, cracker: true });
    expect([[3711, 3712], [3711], [3712], [3712, 3713], [3712, 3714], []].map(ids => vikingDrinksNext(5, has(...ids)))).toEqual([true, true, true, false, false, false]);
    // The server refuses a second keg of beer while the bank holds one ([opobj3,viking_beerkeg] in viking_reveller.rs2).
    expect(vikingHeld(5)).toEqual([3690, 3712, 3713, 3711, 3714]);
    // Coins for another keg (250) and the workman's beer, not the 5,000 of the start kit.
    expect(vikingExtra(5, has(3690, 3712))).toEqual([{ id: 995, count: 300 }]);
    expect(vikingExtra(5, has(3690, 3712, 3713))).toEqual([]);
    expect(vikingExtra(6, has())).toEqual([]);
});

test('a banked sled of Troll Romance asks for no materials, and the bank pass takes it', () => {
    const banked = (stage: number, id: number) => bankedStage(QUEST_RESUME.trolllove!, stage, () => 0, [{ id, count: 1 }]);
    expect([banked(22, 4083).spent, banked(25, 4084).spent, banked(30, 4086).spent, banked(25, 995).spent]).toEqual([[1517, 2351, 954], [1517, 2351, 954, 30, 1939], [1517, 2351, 954, 30, 1939], []]);
    expect([banked(22, 4083).held.includes(4083), banked(25, 4084).held.includes(4084), banked(30, 4086).held.includes(4086)]).toEqual([true, true, true]);
    // The start reads the pack after the bank pass: with the sled in it, the run starts beside Ug.
    expect(QUEST_RESUME.trolllove!.start!(25, id => Number(id === 4084))).toBeUndefined();
});
